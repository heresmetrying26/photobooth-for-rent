import { safe, sendMail, throttle, recordFail, clientIp } from '../lib/core.mjs';

// "Send diagnostics log" (Setup > Diagnostics) -> /api/diagmail
// Emails the booth's on-device black box (step names, timings, errors, memory warnings; never photos) to support.
// The recipient is fixed on the server, so this can never be used to mail anyone else. The mail goes out through
// the same Apps Script relay as every other photobooth4u email.
// Called from the website booth and from the iPad/Android offline apps (http://localhost), hence the CORS headers.

const DIAG_TO = process.env.DIAG_MAIL_TO || 'photoboothforyou26@gmail.com';
const MAX_BODY = 80000;
const MAX_CRUMBS = 120;
const MAX_APP_LOG_IN = 12000, MAX_APP_LINES = 60;       // the app's own log (camera.log), newest end only
const APP_LOG_TEXT_CHARS = 1800, APP_LOG_HTML_CHARS = 5500;
const PER_IP = 6, PER_IP_WINDOW = 30 * 60000;       // 6 sends / 30 min / address
const PER_DAY = 40, DAY_MS = 24 * 3600000;          // the Apps Script daily mail quota is shared with licence emails

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'Content-Type',
  'cache-control': 'no-store'
};
const reply = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', ...CORS }
});

const clean = (v, max = 160) => {
  const s = String(v == null ? '' : v)
    .replace(/data:[a-z]+\/[a-z0-9+.-]+;base64,[A-Za-z0-9+/=]+/gi, '[img-stripped]')
    .replace(/[A-Za-z0-9+/]{120,}={0,2}/g, '[b64-stripped]')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '[ip]')
    .replace(/\s+/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .trim();
  return s.length > max ? s.slice(0, max) + '…' : s;
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function cleanData(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return '';
  const parts = [];
  for (const k of Object.keys(d).slice(0, 9)) {
    const v = d[k];
    if (typeof v === 'number' && Number.isFinite(v)) parts.push(clean(k, 20) + '=' + Math.round(v * 100) / 100);
    else if (typeof v === 'boolean') parts.push(clean(k, 20) + '=' + v);
    else if (typeof v === 'string') parts.push(clean(k, 20) + '=' + clean(v, 48));
  }
  return parts.join(' ');
}

// The app's own log, one cleaned string per line (the newest MAX_APP_LINES). Anything but text gives no lines.
function cleanAppLog(v) {
  if (typeof v !== 'string') return [];
  return v.slice(-MAX_APP_LOG_IN).split(/\r?\n/).map((l) => clean(l, 240)).filter(Boolean).slice(-MAX_APP_LINES);
}
// The newest lines that fit in `budget` characters, oldest first.
function pickNewest(list, budget) {
  const out = [];
  let used = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    if (used + list[i].length + 1 > budget) break;
    out.push(list[i]);
    used += list[i].length + 1;
  }
  return out.reverse();
}

function stamp(ms) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: process.env.BOOTH_TZ || 'Asia/Manila', hour12: false,
      month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).format(new Date(ms));
  } catch { return new Date(ms).toISOString(); }
}

// Turns the posted report into the lines of the email. Pure, so the test can call it.
export function buildDiagMail(raw) {
  const b = raw && typeof raw === 'object' ? raw : {};
  const dev = b.device && typeof b.device === 'object' ? b.device : {};
  const now = Number(b.sentAt) > 0 ? Number(b.sentAt) : Date.now();
  const crumbs = (Array.isArray(b.crumbs) ? b.crumbs : []).slice(-MAX_CRUMBS)
    .filter((c) => c && typeof c === 'object')
    .map((c) => ({
      t: Number(c.t) || now, g: clean(c.g, 12).toUpperCase(), m: clean(c.m, 150), d: cleanData(c.d),
      // A line the booth folded together from a restart loop says how many starts it stands for (data x).
      x: c.d && typeof c.d === 'object' && Number(c.d.x) > 0 ? Math.min(Math.round(Number(c.d.x)), 9999) : 1
    }));
  const restarted = crumbs.some((c) => c.g === 'RESTART');
  const memWarn = crumbs.filter((c) => c.g === 'MEM').length;
  const errs = crumbs.filter((c) => c.g === 'ERR').length;
  // Booth page starts in this log. Five or more is a restart loop: the page keeps being ended and started again (client 2026-12-17: ~80 in 12 minutes).
  const starts = crumbs.filter((c) => c.g === 'BOOT').reduce((n, c) => n + c.x, 0);
  const loop = starts >= 5;
  // Which iPad, how much memory, and whether it was in Low Power Mode or hot (the iPad app 1.1.118+ reports them).
  const ramGb = Number(dev.ramMB) > 0 ? Math.round(Number(dev.ramMB) / 102.4) / 10 : 0;
  const modelLine = dev.model
    ? 'Model: ' + clean(dev.model, 20) + (dev.modelName ? ' (' + clean(dev.modelName, 40) + ')' : '') + (ramGb ? ' · ' + ramGb + ' GB RAM' : '') +
      (dev.lowPower ? ' · LOW POWER MODE' : '') + (dev.thermal && dev.thermal !== 'nominal' ? ' · heat: ' + clean(dev.thermal, 12) : '')
    : '';

  // How printing is set up (booth 2026-12-21+; older apps send none of it) and the per-day print totals: sheets handed to the printer
  // and, for a dye-sub printer on 4x6, how many 6x8 ribbon panels that took if the printer pairs the jobs and if it does not.
  const copiesN = Math.round(Number(dev.printCopies));
  const printSetup = copiesN > 0
    ? 'Print setup: via ' + clean(dev.printVia || '-', 12) + ' · copies ' + Math.min(copiesN, 99) + ' · auto-print ' + (dev.autoPrint ? 'on' : 'off') +
      ' · 1 strip per sheet ' + (dev.singleStrip ? 'ON' : 'off') + (dev.printQuality ? ' · quality ' + clean(dev.printQuality, 10) : '')
    : '';
  const printDays = (Array.isArray(b.prints) ? b.prints : []).slice(-7).map((l) => clean(l, 200)).filter(Boolean);
  const printTotals = printDays.length ? 'Prints handed to the printer, per day:\n' + printDays.map((l) => '  ' + l).join('\n') : '';

  // How long the screen froze during countdowns, desk scrolling, camera start and taps (booth 2026-12-23+; older apps send none of it).
  const speedLines = (Array.isArray(b.speed) ? b.speed : []).slice(0, 6).map((l) => clean(l, 180)).filter(Boolean);
  const speed = speedLines.length ? 'Screen speed, this app version:\n' + speedLines.map((l) => '  ' + l).join('\n') : '';

  const head = [
    'Device: ' + clean(dev.uaShort || dev.ua || 'unknown', 90) + (dev.iosLowRam ? ' (low-RAM)' : ''),
    modelLine,
    'App version: ' + clean(dev.appVer || '?', 20) + ' · Screen: ' + clean(dev.screen || '?', 24) + ' · Online: ' + (b.online === false ? 'no' : 'yes'),
    'Printer: ' + clean(dev.printer || '-', 60) + ' · Paper: ' + clean(dev.printSize || '-', 20) + ' · Layout: ' + clean(dev.layout || '-', 30),
    printSetup,
    printTotals,
    speed,
    'Client label: ' + clean(b.label || '-', 80) + ' · Type: ' + clean(b.type || '-', 20) + (b.sid ? ' · Live trace code: ' + clean(b.sid, 24) : ''),
    'Canvases in memory: ' + (Number(b.mem && b.mem.canvases) || 0) + ' (' + (Number(b.mem && b.mem.canvasMp) || 0) + ' MP)',
    'Step running when the page last stopped: ' + clean(b.open || 'none', 150),
    'Summary: ' + (loop ? 'RESTART LOOP (' + starts + ' booth page starts in this log) · ' : '') + (restarted ? 'PAGE RESTARTED DURING A STEP · ' : '') + memWarn + ' memory warning(s) · ' + errs + ' error(s)',
    b.note ? 'Note: ' + clean(b.note, 300) : ''
  ].filter(Boolean);

  const lines = crumbs.map((c) => stamp(c.t) + '  ' + c.g.padEnd(7) + ' ' + c.m + (c.d ? '  [' + c.d + ']' : ''));
  const label = clean(b.label || '', 40);
  const subject = ('[diag] ' + (label ? label + ' · ' : '') + clean(dev.uaShort || 'device', 60) + (restarted ? ' · RESTARTED' : '') + (loop ? ' · RESTART LOOP' : '')).slice(0, 150);

  // The Windows / Mac app adds the end of its own log (camera.log: why the app closed, camera and printer messages).
  // Cleaned line by line like the steps (IP addresses and long encoded blobs removed); a tablet or the website has none.
  const appLines = cleanAppLog(b.appLog);

  const headTxt = head.join('\n');
  // sendMail() keeps the first 5000 characters of the plain text and 20000 of the html.
  const appText = appLines.length ? pickNewest(appLines, APP_LOG_TEXT_CHARS) : [];
  const appTxtSection = appText.length ? '\n\n--- app log, newest ' + appText.length + ' lines (oldest first) ---\n' + appText.join('\n') : '';
  const tail = lines.slice().reverse();
  const picked = [];
  let used = headTxt.length + appTxtSection.length + 40;
  for (const l of tail) { if (used + l.length + 1 > 4900) break; picked.push(l); used += l.length + 1; }
  const text = headTxt + appTxtSection + '\n\n--- newest ' + picked.length + ' steps (oldest first) ---\n' + picked.reverse().join('\n');

  const htmlPicked = [];
  let hu = 0;
  const stepsHtmlMax = appLines.length ? 9500 : 15500;
  for (const l of tail) { const e = esc(l); if (hu + e.length + 1 > stepsHtmlMax) break; htmlPicked.push(e); hu += e.length + 1; }
  const appHtmlPicked = appLines.length ? pickNewest(appLines.map(esc), APP_LOG_HTML_CHARS) : [];
  const appHtml = appHtmlPicked.length
    ? '<div style="margin:12px 0 4px;font:700 12px/1.4 -apple-system,Segoe UI,Roboto,sans-serif">App log, newest ' + appHtmlPicked.length + ' lines (oldest first)</div>' +
      '<pre style="white-space:pre-wrap;margin:0 0 12px;font:11px/1.45 ui-monospace,Menlo,Consolas,monospace">' + appHtmlPicked.join('\n') + '</pre>'
    : '';
  const html = '<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:13px;color:#1C1A1E">' +
    '<pre style="white-space:pre-wrap;margin:0 0 12px;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace">' + esc(headTxt) + '</pre>' +
    appHtml +
    '<pre style="white-space:pre-wrap;margin:0;font:11px/1.45 ui-monospace,Menlo,Consolas,monospace">' + htmlPicked.reverse().join('\n') + '</pre></div>';
  return { subject, text, html, restarted, steps: crumbs.length, appLogLines: appLines.length };
}

export async function handleDiagMail(req, deps = {}) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return reply({ ok: false, error: 'Method not allowed' }, 405);

  const raw = await req.text().catch(() => '');
  if (!raw || raw.length > MAX_BODY) return reply({ ok: false, error: 'Log is empty or too large' }, 400);
  let b;
  try { b = JSON.parse(raw); } catch { b = null; }
  if (!b || typeof b !== 'object' || !Array.isArray(b.crumbs)) return reply({ ok: false, error: 'Invalid log' }, 400);

  const send = deps.sendMail || sendMail;
  const thr = deps.throttle || throttle;
  const rec = deps.recordFail || recordFail;
  const ip = (deps.clientIp || clientIp)(req);

  const lim = await thr('diagmail', ip, PER_IP, PER_IP_WINDOW);
  const all = await thr('diagmail-all', 'all', PER_DAY, DAY_MS);
  if (lim.blocked || all.blocked) return reply({ ok: false, error: 'Too many logs sent recently. Please wait and try again.' }, 429);

  const mail = buildDiagMail(b);
  try {
    await send({ to: DIAG_TO, subject: mail.subject, text: mail.text, html: mail.html });
  } catch (e) {
    const msg = (e && e.message) || 'Could not send email.';
    return reply({ ok: false, error: /daily email limit/i.test(msg) ? 'Email limit reached for today. Use Copy log instead.' : 'Email could not be sent.' }, 502);
  }
  await rec(lim);
  await rec(all);
  return reply({ ok: true, steps: mail.steps, restarted: mail.restarted, appLogLines: mail.appLogLines });
}

export default safe(async (req) => handleDiagMail(req));

export const config = { path: '/api/diagmail' };
