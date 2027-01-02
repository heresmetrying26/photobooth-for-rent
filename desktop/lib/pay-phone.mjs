// The attendant's phone confirms "own GCash QR" payments, so the cashier PIN is never typed where guests can see it
// (the laptop's guest monitor or the iPad guest screen).
//
// Setup shows a QR to <laptop>/pay/<token>. The phone opens it on the booth Wi-Fi, the attendant types the cashier PIN ONCE,
// and from then on a guest waiting to pay shows up on the phone with one "Payment received" button.
//
// The booth page stays the judge: it checks the PIN with its own salted hash and lockout (gcashCheckPin) and only it lets a
// guest through, and only the payment that is waiting right now (by id). This file only carries messages:
//   booth -> payPhoneStateSet({ waiting, count, total })      what the phone shows
//   phone -> POST /pay/<token>/act { do:'unlock', pin }        asked of the booth (handler), a phone key comes back on success
//   phone -> POST /pay/<token>/act { do:'confirm', id }        with the key; asked of the booth
// Phone keys last 12 hours and are kept on disk, so a laptop restart does not ask for the PIN again. A new PIN signs every phone out.
//
// Reprints (Setup > Display & lock > "Reprint from your phone"): the owner unlocks the same page with the Lock booth PIN (the booth
// says role 'owner'), and gets a Reprints tab: this event's prints, newest first, one tap to print more copies while the booth stays
// locked. The jobs go into the laptop's print-now queue (photos.mjs), which the booth page prints from. Every reprint is logged.
//   booth -> payPhoneStateSet({ ..., reprint: { on, slug } })
//   phone -> GET  /pay/<token>/reprints              owner key: the list + today's reprint log
//   phone -> GET  /pay/<token>/thumb?n=<name>&k=<key>  small picture of one print
//   phone -> POST /pay/<token>/act { do:'reprint', name, copies, size?, printer? }   size / printer left out = "Automatic": the paper and
//            printer that photo was made for (the booth page remembers them, see protected/src/ui/reprint-auto.js)
//   phone -> POST /pay/<token>/act { do:'qr', name }  owner key: the guest's own link for that session, shown as a QR on the phone
//   phone -> POST /pay/<token>/act { do:'printers', printer? }  owner key: prints waiting / what is wrong, for the booth's printers
//   phone -> GET  /pay/<token>/qrjs                   the QR drawing code
//   phone -> GET  /pay/<token>/job?id=<id>           how that print went
//
// Wi-Fi drops: the phone page gives up on a question after a few seconds and asks again on a new connection (`go` and `poll` below). Without that
// one lost answer kept the page on "Can't reach the booth" for about a minute, long after the Wi-Fi was back (client report 2027-01-02).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const KEY_LIFE_MS = 12 * 60 * 60 * 1000;
const SEEN_MS = 20000;               // a phone that asked for news within this time counts as "on"
let file = null;
let token = randomBytes(12).toString('base64url').replace(/[-_]/g, 'x');
let keys = {};                       // key -> expiresAt
let roles = {};                      // key -> 'owner' (Lock booth PIN: reprints too); missing = cashier (payments only)
let logFile = null, rlog = [];       // reprints sent from a phone: { id, n: file, s: session, c: copies, at, st, t: template, e: event folder, m: the booth's answer }
let prov = null;                     // { list(slug), thumb(slug,name), queue(slug,name,opts), status(id) } from photos.mjs
let seenAt = 0;
let handler = null;                  // (payload) => Promise<result>, answered by the booth page
let state = { waiting: null, count: 0, total: 0, ready: false, reprint: null, updatedAt: Date.now() };
const SESSION_MAX_MS = 20 * 60 * 1000;   // a booth page that says "a guest is busy" for longer than this is not believed (a screen left open)
let guestOn = false, guestOnAt = 0;      // a guest is choosing, paying, getting ready or taking photos (the booth page says so)
let logFn = () => {};

function save() { if (!file) return; try { writeFileSync(file, JSON.stringify({ token, keys, roles })); } catch { /* read-only: keep in memory */ } }
function prune() { const now = Date.now(); let changed = false; for (const k of Object.keys(keys)) if (!(keys[k] > now)) { delete keys[k]; delete roles[k]; changed = true; } if (changed) save(); }
function saveLog() { if (!logFile) return; try { writeFileSync(logFile, JSON.stringify(rlog.slice(-1000))); } catch { /* keep in memory */ } }

export function initPayPhone(dataDir) {
  file = join(dataDir, 'pay-phone.json');
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    if (j && /^[A-Za-z0-9]{12,40}$/.test(String(j.token || ''))) token = j.token;
    if (j && j.keys && typeof j.keys === 'object') for (const [k, v] of Object.entries(j.keys)) if (/^[A-Za-z0-9]{20,60}$/.test(k) && Number(v) > Date.now()) keys[k] = Number(v);
    if (j && j.roles && typeof j.roles === 'object') for (const [k, v] of Object.entries(j.roles)) if (keys[k] && v === 'owner') roles[k] = 'owner';
  } catch { /* first start */ }
  save();
  logFile = join(dataDir, 'reprint-log.json');
  try { const l = JSON.parse(readFileSync(logFile, 'utf8')); if (Array.isArray(l)) rlog = l.filter((x) => x && typeof x === 'object').slice(-1000); } catch { rlog = []; }
}
export function setPayPhoneProviders(p) { prov = p && typeof p === 'object' ? p : null; }
// True only for this phone page's own address (/pay/<token>[/state|/act|/reprints|/thumb|/job|/qrjs]). The share server asks this BEFORE the iPad-sharing
// handler, which forwards every other /pay/ path (the website's payment pages) and would answer the phone with "locked".
export function isPayPhonePath(pathname) {
  const m = /^\/pay\/([A-Za-z0-9]+)(?:\/(state|act|reprints|thumb|job|qrjs))?\/?$/.exec(String(pathname || ''));
  return !!(m && m[1] === token);
}
export function setPayPhoneLog(fn) { logFn = typeof fn === 'function' ? fn : () => {}; }
export function setPayPhoneHandler(fn) { handler = typeof fn === 'function' ? fn : null; }
export function payPhoneToken() { return token; }

const txt = (s, n) => String(s == null ? '' : s).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, n);
const int = (v, lo, hi) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : lo; };

export function payPhoneStateSet(st) {
  if (!st || typeof st !== 'object') return false;
  if (!!st.session !== guestOn) { guestOn = !!st.session; guestOnAt = Date.now(); }   // for the booth Wi-Fi only: not sent to the phone
  const w = st.waiting && typeof st.waiting === 'object' ? st.waiting : null;
  const next = {
    waiting: w && txt(w.id, 40) ? { id: txt(w.id, 40), amount: int(w.amount, 0, 1000000), label: txt(w.label, 60), at: int(w.at, 0, Number.MAX_SAFE_INTEGER) } : null,
    count: int(st.count, 0, 1000000), total: int(st.total, 0, 1000000000), ready: !!st.ready,
    pinEach: !!st.pinEach,             // Setup: "Ask for the PIN on every payment"
    reprint: st.reprint && typeof st.reprint === 'object' && st.reprint.on && /^[A-Za-z0-9]{6,20}$/.test(String(st.reprint.slug || ''))
      ? { on: true, slug: String(st.reprint.slug) } : null
  };
  const { updatedAt: _u, ...prev } = state;
  if (JSON.stringify(prev) !== JSON.stringify(next)) state = { ...next, updatedAt: Date.now() };
  return true;
}
// For Setup: is a phone on right now, and how many are signed in.
export function payPhoneInfo(base) {
  prune();
  return {
    url: base ? base + '/pay/' + token : null, on: Date.now() - seenAt < SEEN_MS, seenAt, phones: Object.keys(keys).length,
    owners: Object.keys(roles).length, ownerOn: Date.now() - ownerSeenAt < SEEN_MS, reprintsToday: reprintStats()
  };
}
// New cashier PIN, or "Sign out phones" in Setup.
export function payPhoneForget() { keys = {}; roles = {}; save(); return true; }

let ownerSeenAt = 0;
function dayStart(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
function refreshLog() {
  if (!prov || !prov.status) return;
  let changed = false;
  for (const e of rlog) {
    if (e.st !== 'wait' && e.st !== 'taken') continue;
    const s = prov.status(e.id);
    const st = s ? s.state : (Date.now() - e.at > 130000 ? 'gone' : e.st);
    if (st !== e.st) { e.st = st; if (st === 'ok' || st === 'fail') e.m = txt(s && s.msg, 140); else if (st === 'gone') e.m = 'No answer from the booth'; changed = true; }
  }
  if (changed) saveLog();
}
// Today's phone reprints: how many times Print was tapped and how many copies went out (failed ones left out).
export function reprintStats() {
  refreshLog();
  const from = dayStart(Date.now());
  let count = 0, copies = 0;
  for (const e of rlog) if (e.at >= from && e.st !== 'fail') { count++; copies += e.c || 1; }
  return { count, copies };
}
// A phone is in the middle of something: a guest is waiting to pay, or a tap (payment, reprint, QR) came in the last minute. The booth Wi-Fi
// is not restarted then to clear idle phones (hotspot.mjs).
let actedAt = 0;
export function payPhoneBusy(now = Date.now()) { return !!state.waiting || now - actedAt < 60000 || rlog.some((e) => (e.st === 'wait' || e.st === 'taken') && now - e.at < 130000); }
// The booth Wi-Fi is never restarted in the middle of a session while the operator's phone is on it (hotspot.mjs).
export function payPhoneGuestInSession(now = Date.now()) { return guestOn && now - guestOnAt < SESSION_MAX_MS; }
export function payPhoneSignedIn(now = Date.now()) { return Object.values(keys).some((t) => t > now); }
export function reprintLog() { refreshLog(); return rlog.map((e) => ({ ...e })); }
// What the booth page last said about its papers and printers (photos.mjs keeps it). Never the computer's print window: nobody is at the laptop.
function printChoices() {
  let c = null;
  try { c = prov && prov.config ? prov.config() : null; } catch { c = null; }
  c = c || {};
  return {
    sizes: (Array.isArray(c.sizes) ? c.sizes : []).map((s) => ({ key: s.key, name: s.name })),
    printers: (Array.isArray(c.printers) ? c.printers : []).filter((p) => p.kind !== 'dialog').map((p) => ({ id: p.id, label: p.label })),
    photos: c.photos || {}, auto: c.auto || {}
  };
}
const SESSION_RE = /^(?:BONUS_)?(\d+)_(?!guestbook|360)/;
function isOwner(req, k) { const key = k != null ? k : String(req.headers['x-pay-key'] || ''); prune(); return !!(key && keys[key] > Date.now() && roles[key] === 'owner'); }

function keyOk(req) {
  prune();
  const k = String(req.headers['x-pay-key'] || '');
  return !!(k && keys[k] > Date.now());
}
function readJson(req, max) {
  return new Promise((resolve) => {
    let got = 0; const parts = [];
    req.on('data', (c) => { got += c.length; if (got > max) { req.destroy(); resolve(null); } else parts.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}
function ask(payload) {
  if (!handler) return Promise.resolve({ ok: false, error: 'The booth is still starting. Try again in a moment.' });
  return Promise.race([
    Promise.resolve(handler(payload)).catch(() => ({ ok: false, error: 'The booth did not answer. Try again.' })),
    new Promise((r) => setTimeout(() => r({ ok: false, error: 'The booth did not answer. Try again.' }), 8000))
  ]);
}

// /pay/<token>[/state|/act]
export async function handlePayPhoneHttp(req, res, url, send) {
  const m = /^\/pay\/([A-Za-z0-9]+)(?:\/(state|act|reprints|thumb|job|qrjs))?\/?$/.exec(url.pathname);
  if (!m) return false;
  if (m[1] !== token) { send(res, 404, 'text/plain', 'Not found'); return true; }
  const json = (code, o) => send(res, code, 'application/json', JSON.stringify(o));
  if (!m[2]) { send(res, 200, 'text/html; charset=utf-8', PAGE); return true; }
  if (m[2] === 'state') {
    if (req.method !== 'GET') { send(res, 405, 'text/plain', 'Method not allowed'); return true; }
    if (!keyOk(req)) { json(401, { ok: false, locked: true }); return true; }
    seenAt = Date.now();
    const off = int(url.searchParams.get('off'), 0, 86400);   // the page was open but got no answer for this many seconds
    if (off >= 8) logFn('the operator phone could not reach the booth for ' + off + ' s');
    const owner = isOwner(req); if (owner) ownerSeenAt = Date.now();
    const role = owner ? 'owner' : 'cashier';
    if (url.searchParams.get('since') === String(state.updatedAt)) { json(200, { ok: true, same: true, updatedAt: state.updatedAt, role }); return true; }
    const { reprint, ...pub } = state;
    json(200, { ok: true, ...pub, reprintOn: !!(reprint && owner), role });
    return true;
  }
  if (m[2] === 'qrjs') {
    const code = prov && prov.qrJs ? prov.qrJs() : '';
    if (req.method !== 'GET' || !code) { send(res, 404, 'text/plain', 'Not found'); return true; }
    res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'private, max-age=86400' });
    res.end(code);
    return true;
  }
  if (m[2] === 'reprints' || m[2] === 'thumb' || m[2] === 'job') {
    if (req.method !== 'GET') { send(res, 405, 'text/plain', 'Method not allowed'); return true; }
    const k = m[2] === 'thumb' ? String(url.searchParams.get('k') || '') : null;
    if (!isOwner(req, k)) {
      const kk = k != null ? k : String(req.headers['x-pay-key'] || '');
      if (kk && keys[kk] > Date.now()) json(403, { ok: false, error: 'Reprints need the Lock booth PIN.' }); else json(401, { ok: false, locked: true });
      return true;
    }
    seenAt = ownerSeenAt = Date.now();
    const rp = state.reprint;
    if (m[2] === 'job') {
      refreshLog();
      const e = rlog.find((x) => x.id === String(url.searchParams.get('id') || ''));
      const s = e && prov && prov.status ? prov.status(e.id) : null;
      json(200, e ? { ok: true, state: s ? s.state : e.st, msg: s ? s.msg : '' } : { ok: false, state: 'gone' });
      return true;
    }
    if (!rp || !prov) { json(200, { ok: false, off: true, error: 'Reprint from phone is turned off on the booth.' }); return true; }
    if (m[2] === 'thumb') {
      const n = String(url.searchParams.get('n') || '');
      const buf = n ? await prov.thumb(rp.slug, n) : null;
      if (!buf) { send(res, 404, 'text/plain', 'Not found'); return true; }
      const png = buf[0] === 0x89 && buf[1] === 0x50;
      res.writeHead(200, { 'content-type': png ? 'image/png' : 'image/jpeg', 'cache-control': 'private, max-age=3600' });
      res.end(buf);
      return true;
    }
    let list = [];
    try { list = (await prov.list(rp.slug)) || []; } catch { list = []; }
    const items = list
      .filter((f) => f && /\.(jpe?g|png|webp)$/i.test(f.name) && !/_solo_\d+|_nofilter/i.test(f.name))
      .sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, 80)
      .map((f) => { const sm = SESSION_RE.exec(f.name); return { n: f.name, t: f.t || 0, s: sm ? Number(sm[1]) : 0 }; });
    // The booth's own paper sizes and printers, so the phone can choose; `to` = what each photo was made for.
    const cfg = printChoices();
    for (const it of items) { const to = cfg.photos[it.n]; if (to) it.to = to; }
    const from = dayStart(Date.now()), log = reprintLog(), re = {};      // re = copies already reprinted from a phone, per photo of this event
    for (const e of log) if (e.e === rp.slug && e.st !== 'fail' && e.st !== 'gone') { const o = re[e.n] || (re[e.n] = { c: 0, at: 0 }); o.c += e.c || 1; o.at = Math.max(o.at, e.at); }
    for (const it of items) if (Object.hasOwn(re, it.n)) it.re = re[it.n];
    json(200, { ok: true, items, sizes: cfg.sizes, printers: cfg.printers, auto: cfg.auto, today: reprintStats(), log: log.filter((e) => e.at >= from).slice(-30).reverse().map(({ e: _event, ...rest }) => rest) });
    return true;
  }
  if (req.method !== 'POST') { send(res, 405, 'text/plain', 'Method not allowed'); return true; }
  const body = await readJson(req, 4096);
  if (!body) { json(400, { ok: false, error: 'Bad request' }); return true; }
  if (body.do === 'unlock') {
    const pin = String(body.pin || '');
    if (!/^\d{4}$/.test(pin)) { json(400, { ok: false, error: 'Type the 4-digit cashier PIN.' }); return true; }
    const r = await ask({ do: 'unlock', pin });
    if (!r || r.ok !== true) { json(200, { ok: false, error: (r && r.error) || 'Wrong PIN. Try again.' }); return true; }
    const k = randomBytes(24).toString('base64url').replace(/[-_]/g, 'x');
    keys[k] = Date.now() + KEY_LIFE_MS; if (r.role === 'owner') roles[k] = 'owner'; save(); seenAt = Date.now();
    json(200, { ok: true, key: k, role: r.role === 'owner' ? 'owner' : 'cashier' });
    return true;
  }
  if (!keyOk(req)) { json(401, { ok: false, locked: true }); return true; }
  seenAt = actedAt = Date.now();
  if (body.do === 'confirm') {
    const id = txt(body.id, 40);
    if (!id) { json(400, { ok: false, error: 'Bad request' }); return true; }
    const pin = String(body.pin || '');
    if (pin && !/^\d{4}$/.test(pin)) { json(400, { ok: false, error: 'Type the 4-digit cashier PIN.' }); return true; }
    const r = await ask(pin ? { do: 'confirm', id, pin } : { do: 'confirm', id });
    json(200, r && r.ok === true ? { ok: true } : { ok: false, error: (r && r.error) || 'That payment is no longer waiting.', needPin: !!(r && r.needPin) });
    return true;
  }
  if (body.do === 'reprint') {
    if (!isOwner(req)) { json(403, { ok: false, error: 'Reprints need the Lock booth PIN. Tap Lock, then connect again with that PIN.' }); return true; }
    const rp = state.reprint;
    if (!rp || !prov) { json(200, { ok: false, error: 'Reprint from phone is turned off on the booth.' }); return true; }
    const name = String(body.name || '');
    const copies = int(body.copies, 1, 10) || 1;
    const opts = { copies }, cfg = printChoices();
    const size = String(body.size || ''), printer = String(body.printer || '');
    if (size) { if (!cfg.sizes.some((s) => s.key === size)) { json(200, { ok: false, error: 'That paper size is no longer set up on the booth. Choose again.' }); return true; } opts.size = size; }
    if (printer) { if (!cfg.printers.some((p) => p.id === printer)) { json(200, { ok: false, error: 'That printer is no longer on the laptop. Choose again.' }); return true; } opts.printer = printer; }
    const q = prov.queue(rp.slug, name, opts);
    if (!q || !q.ok) { json(200, { ok: false, error: (q && q.error) || 'Could not print that photo.' }); return true; }
    const sm = SESSION_RE.exec(name);
    rlog.push({ id: q.id, n: name, s: sm ? Number(sm[1]) : 0, c: copies, at: Date.now(), st: 'wait', t: (cfg.photos[name] && cfg.photos[name].t) || '', e: rp.slug });
    if (rlog.length > 1000) rlog = rlog.slice(-1000);
    saveLog();
    json(200, { ok: true, id: q.id });
    return true;
  }
  if (body.do === 'qr') {
    if (!isOwner(req)) { json(403, { ok: false, error: 'This needs the Lock booth PIN. Tap Lock, then connect again with that PIN.' }); return true; }
    if (!state.reprint) { json(200, { ok: false, error: 'Reprint from phone is turned off on the booth.' }); return true; }
    const r = await ask({ do: 'qr', name: String(body.name || '').slice(0, 200) });
    json(200, r && r.ok === true && /^https?:\/\//.test(String(r.url || ''))
      ? { ok: true, url: String(r.url).slice(0, 600), session: int(r.session, 0, 1000000), wifi: txt(r.wifi, 32) }
      : { ok: false, error: (r && r.error) || 'No QR for that photo yet. Try again in a moment.' });
    return true;
  }
  if (body.do === 'printers') {
    if (!isOwner(req)) { json(403, { ok: false, error: 'This needs the Lock booth PIN.' }); return true; }
    const r = state.reprint ? await ask({ do: 'printers', printer: String(body.printer || '').replace(/^helper:/, '').slice(0, 160) }) : null;
    json(200, { ok: true, printers: (r && r.ok === true && Array.isArray(r.printers) ? r.printers : []).slice(0, 8).map((p) => ({ p: String(p.p || '').slice(0, 160), w: Number.isFinite(Number(p.w)) ? Math.max(-1, Math.min(999, Math.floor(Number(p.w)))) : -1, e: txt(p.e, 80) })) });
    return true;
  }
  if (body.do === 'lock') {
    const lk = String(req.headers['x-pay-key'] || ''); delete keys[lk]; delete roles[lk]; save();
    json(200, { ok: true });
    return true;
  }
  json(400, { ok: false, error: 'Bad request' });
  return true;
}

// The phone page. Plain http on the booth Wi-Fi, no outside files. Big buttons, one job.
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#1C1A1E"><title>Booth phone</title>
<style>*{box-sizing:border-box}html,body{margin:0;height:100%}body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,system-ui,sans-serif;background:#F5F1EA;color:#1C1A1E;-webkit-tap-highlight-color:transparent}
.wrap{max-width:440px;margin:0 auto;padding:22px 18px 40px;min-height:100%;display:flex;flex-direction:column}
.top{display:flex;align-items:center;justify-content:space-between;font-weight:800;font-size:15px}.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#2E9E5B;margin-right:7px;vertical-align:1px}.dot.off{background:#C93D27}.dot.try{background:#D99A2B}
.lockb{border:0;background:transparent;color:#6B666C;font-family:inherit;font-size:14px;font-weight:600;padding:8px 4px;cursor:pointer}
h1{font-size:24px;margin:26px 0 6px;letter-spacing:-.02em}.sub{color:#6B666C;font-size:15px;line-height:1.45;margin:0 0 18px}
.dots{display:flex;gap:14px;justify-content:center;margin:20px 0 8px}.dots i{width:16px;height:16px;border-radius:50%;border:2px solid #1C1A1E}.dots i.on{background:#1C1A1E}
.dots.bad{animation:sh .3s}@keyframes sh{25%{transform:translateX(-8px)}75%{transform:translateX(8px)}}
.msg{text-align:center;min-height:22px;color:#C93D27;font-weight:700;font-size:14px}
.pad{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:10px}.pad button{height:64px;border-radius:16px;border:0;background:#fff;font-family:inherit;font-size:26px;font-weight:700;color:#1C1A1E;box-shadow:0 2px 6px rgba(60,40,20,.08);cursor:pointer}.pad button:active{background:#EAE4D9}.pad .ghost{background:transparent;box-shadow:none;font-size:16px;color:#6B666C}
.card{background:#fff;border-radius:22px;padding:22px 20px;box-shadow:0 10px 30px rgba(60,40,20,.12);margin-top:22px;text-align:center}
.amt{font-size:46px;font-weight:800;letter-spacing:-.03em;margin:4px 0}.lbl{color:#6B666C;font-size:15px}.ago{color:#6B666C;font-size:13px;margin-top:6px}
.go{display:block;width:100%;margin-top:18px;padding:20px;border:0;border-radius:16px;background:#2E9E5B;color:#fff;font-family:inherit;font-size:19px;font-weight:800;cursor:pointer}.go:disabled{opacity:.55}
.idle{text-align:center;color:#6B666C;margin-top:40px;font-size:16px;line-height:1.5}.big{font-size:44px;margin-bottom:6px}
.done{background:#E3F4EA;color:#1F7A45;border-radius:14px;padding:12px;margin-top:14px;font-weight:700;text-align:center}
.err{background:#FDEEEB;color:#B32D1B;border-radius:14px;padding:12px;margin-top:14px;font-weight:700;text-align:center}
.foot{margin-top:auto;padding-top:24px;color:#6B666C;font-size:13px;text-align:center}
.tabs{display:flex;gap:6px;background:#EAE4D9;border-radius:14px;padding:4px;margin-top:16px}.tabs button{flex:1;border:0;border-radius:11px;padding:10px;font-family:inherit;font-size:15px;font-weight:800;background:transparent;color:#6B666C;cursor:pointer}.tabs button.on{background:#fff;color:#1C1A1E;box-shadow:0 1px 4px rgba(60,40,20,.1)}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:6px}.tile{border:0;padding:0;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 2px 8px rgba(60,40,20,.1);cursor:pointer;font-family:inherit;text-align:left}.tile img{display:block;width:100%;height:150px;object-fit:contain;background:#EDE7DC}.tile span{display:block;padding:7px 9px;font-size:13px;font-weight:700;color:#1C1A1E}
.sheet{position:fixed;inset:0;background:rgba(28,26,30,.66);display:flex;align-items:flex-end;justify-content:center;z-index:9}.sheet>div{background:#F5F1EA;width:100%;max-width:440px;border-radius:22px 22px 0 0;padding:16px 18px calc(18px + env(safe-area-inset-bottom));max-height:94%;overflow:auto}
.sheet img{display:block;width:100%;max-height:23vh;object-fit:contain;background:#EDE7DC;border-radius:12px}.cp{display:flex;align-items:center;justify-content:center;gap:16px;margin:8px 0 0}.cp span{margin-right:auto;font-size:15px;font-weight:700;color:#4A4549}.cp button{width:48px;height:48px;border-radius:14px;border:0;background:#fff;font-family:inherit;font-size:26px;font-weight:800;box-shadow:0 2px 6px rgba(60,40,20,.08);cursor:pointer}.cp b{font-size:30px;min-width:40px;text-align:center}
.opt{display:block;margin-top:12px;font-size:13px;font-weight:800;color:#6B666C}.opt select{display:block;width:100%;margin-top:5px;padding:13px 12px;border:1px solid #DDD4C6;border-radius:12px;background:#fff;color:#1C1A1E;font-family:inherit;font-size:16px;font-weight:700}
.inf{background:#fff;border-radius:14px;margin-top:10px;padding:2px 13px;font-size:14px}.inf div{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid #EFE8DC}.inf div:last-child{border:0}.inf span{color:#6B666C;flex:none}.inf b{text-align:right;overflow-wrap:anywhere}
.pst{font-size:13.5px;font-weight:700;margin-top:7px;color:#1F7A45}.pst.w{color:#8A5A00}.pst.x{color:#B32D1B}.tile small{display:block;font-size:12px;font-weight:600;color:#6B666C;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.alt{display:block;width:100%;margin-top:10px;padding:16px;border:0;border-radius:16px;background:#1C1A1E;color:#fff;font-family:inherit;font-size:17px;font-weight:800;cursor:pointer}.alt:disabled{opacity:.55}
.sheet img.qr{width:min(76vw,300px);max-height:none;margin:0 auto;background:#fff;padding:10px;image-rendering:pixelated}.lg{margin-top:18px;font-size:13.5px;color:#4A4549}.lg div{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid #E4DCCF}.lg div>span:last-child{flex:none}.lg small{display:block;color:#6B666C;font-size:12.5px;margin-top:2px}.lg small.x{color:#B32D1B}</style></head><body><div class="wrap" id="app"></div>
<script>(function(){
var T=location.pathname.replace(/\\/(state|act)?\\/?$/,""),K="pb_pay_key_"+T.split("/").pop(),key="";try{key=localStorage.getItem(K)||""}catch(e){}
var role="",tab="",rp=null,rpSig="",rpSel=-1,rpCopies=1,rpMsg="",rpErr=false,rpBusy=false,rpLoadT=0,rpDone=false,rpSz="",rpPr="",rpStrip={},rpQr=null,rpQrBusy=false,rpStat={},rpOpen="";try{role=localStorage.getItem(K+"_r")||""}catch(e){}
var app=document.getElementById("app"),buf="",st=null,since="",okLast=0,timer=0,busy=false,flash="",flashErr=false,flashT=0,lastW="",pinFor="",pmsg="",wokeAt=Date.now(),pollN=0,fails=0,offAt=0,offSec=0;
function peso(n){return "\\u20B1"+Number(n||0).toLocaleString("en-PH")}
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function showFlash(m,isErr){clearTimeout(flashT);flash=m||"";flashErr=!!isErr;if(flash)flashT=setTimeout(function(){flash="";flashErr=false;render()},5000)}
function go(u,o,ms){var c=null;try{c=new AbortController();o.signal=c.signal}catch(e){}return new Promise(function(ok,no){
 var t=setTimeout(function(){no(new Error("slow"));if(c)try{c.abort()}catch(e){}},ms);
 fetch(u,o).then(function(r){return r.text().then(function(b){clearTimeout(t);ok({status:r.status,json:function(){return Promise.resolve().then(function(){return JSON.parse(b)})}})})}).catch(function(e){clearTimeout(t);no(e)})})}
function act(o){return go(T+"/act",{method:"POST",headers:{"content-type":"application/json","x-pay-key":key},body:JSON.stringify(o)},o.do==="reprint"?40000:12000).then(function(r){if(r.status===401){lockOut();throw 0}return r.json()})}
function lockOut(){key="";role="";rp=null;rpSel=-1;tab="";try{localStorage.removeItem(K);localStorage.removeItem(K+"_r")}catch(e){}st=null;since="";pinFor="";buf="";pmsg="";clearTimeout(flashT);flash="";flashErr=false;render()}
function trying(){return Date.now()-wokeAt<6000}
function head(on){var c=!on&&trying();return '<div class="top"><span><span class="dot'+(on?"":c?" try":" off")+'"></span>'+(on?"Connected to the booth":c?"Connecting\\u2026":"Can\\u2019t reach the booth")+'</span>'+(key?'<button class="lockb" id="lk">Lock</button>':"")+"</div>"}
function padHtml(){return '<div class="dots" id="dots"><i></i><i></i><i></i><i></i></div><div class="msg" id="msg">'+esc(pmsg)+'</div><div class="pad" id="pad">'+[1,2,3,4,5,6,7,8,9].map(function(n){return"<button data-k="+n+">"+n+"</button>"}).join("")+'<span></span><button data-k=0>0</button><button class="ghost" data-k=b>Delete</button></div>'}
function render(){
 if(!key){
  app.innerHTML='<div class="top"><span>Booth phone</span></div><h1>Connect this phone</h1><p class="sub"><b>Owner:</b> type your <b>Lock booth PIN</b> to reprint photos from here.<br><b>Attendant:</b> type the <b>cashier PIN</b> to confirm GCash payments then tap <b>Payment received</b> for each guest.</p>'+padHtml();
  drawDots();return}
 var on=Date.now()-okLast<9000,w=st&&st.waiting,h=head(on);
 var canRp=!!(st&&st.reprintOn),canPay=!(st&&st.ready===false&&canRp);
 if(!canRp&&tab==="rp")tab="";if(!tab)tab=canRp&&!(st&&st.ready)?"rp":"pay";if(!canPay)tab="rp";
 if(canRp&&canPay)h+='<div class="tabs"><button data-tab="pay" class="'+(tab==="pay"?"on":"")+'">Payments'+(w?" \u2022":"")+'</button><button data-tab="rp" class="'+(tab==="rp"?"on":"")+'">Reprints</button></div>';
 if(tab==="rp"){renderRp(h);return}
 if(pinFor&&!(w&&w.id===pinFor)){pinFor="";buf="";pmsg=""}
 if(w&&pinFor){
  h+='<div class="card" style="padding-bottom:14px"><div class="lbl">Type the cashier PIN to confirm</div><div class="amt">'+peso(w.amount)+'</div><div class="lbl">'+esc(w.label&&w.label!=="1 photo session"?w.label:"Photo session")+'</div>'+padHtml()+'<button class="lockb" id="cx" style="margin-top:8px">Cancel</button></div>';
  app.innerHTML=h;drawDots();
  document.getElementById("cx").onclick=function(){pinFor="";buf="";pmsg="";render()};
  var l0=document.getElementById("lk");if(l0)l0.onclick=function(){act({do:"lock"}).catch(function(){});lockOut()};
  return}
 if(w){var mins=Math.max(0,Math.round((Date.now()-w.at)/60000));
  h+='<div class="card"><div class="lbl">A guest is waiting to pay</div><div class="amt">'+peso(w.amount)+'</div><div class="lbl">'+esc(w.label&&w.label!=="1 photo session"?w.label:"Photo session")+'</div><div class="ago">'+(mins<1?"Just now":mins+" min ago")+'</div><button class="go" id="ok">Payment received</button></div><p class="sub" style="margin-top:14px;text-align:center">Check your GCash first. If it didn\\u2019t arrive, just talk to the guest. Nothing happens until you tap.</p>'}
 else if(!on&&trying())h+='<div class="idle"><div class="big">\\u{1F4F6}</div>Connecting to the booth\\u2026</div>';
 else if(!on)h+='<div class="idle"><div class="big">\\u{1F4F6}</div><b>Reconnecting to the booth\\u2026</b><br>It comes back by itself. Keep this page open.<br><br>Still not back after a minute? Check that this phone is on the <b>booth Wi-Fi</b> and that <b>mobile data is off</b>.</div>';
 else if(st&&st.ready===false){h+='<div class="idle"><div class="big">\\u23F8\\uFE0F</div>Own GCash QR is turned off on the booth.<br>Turn it on in Setup \\u2192 Payment when ready.</div>'}
 else h+='<div class="idle"><div class="big">\\u2615</div>No guest is waiting to pay.<br>Keep this page open. It updates by itself.</div>';
 if(flash)h+='<div class="'+(flashErr?"err":"done")+'">'+esc(flash)+"</div>";
 if(st&&st.count)h+='<div class="foot">Confirmed so far: '+st.count+" \\u00B7 "+peso(st.total)+"</div>";
 app.innerHTML=h;
 var b=document.getElementById("ok");if(b)b.onclick=function(){if(busy)return;if(st&&st.pinEach){pinFor=w.id;buf="";pmsg="";render();return}busy=true;b.disabled=true;b.textContent="Confirming\\u2026";
  act({do:"confirm",id:w.id}).then(function(j){busy=false;okLast=Date.now();
   if(j.needPin){pinFor=w.id;buf="";pmsg=j.error||"Type the cashier PIN.";render();return}
   if(j.ok){showFlash("\\u2713 "+peso(w.amount)+" confirmed. The guest can start.",false);if(st)st.waiting=null;since="";poll();render();return}
   showFlash(j.error||"Try again.",true);since="";poll();render()})
  .catch(function(){busy=false;showFlash("Can\\u2019t reach the booth. Try again.",true);render()})};
 var l=document.getElementById("lk");if(l)l.onclick=function(){act({do:"lock"}).catch(function(){});lockOut()};
}
function timeOf(t){try{return new Date(t).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})}catch(e){return""}}
function thumbUrl(n){return T+"/thumb?n="+encodeURIComponent(n)+"&k="+encodeURIComponent(key)}
function sessLbl(it){return it.s?"Session #"+it.s:"Photo"}
function sizeName(k){var s=((rp&&rp.sizes)||[]).filter(function(x){return x.key===k})[0];return s?s.name:k}
function printerName(id){var p=((rp&&rp.printers)||[]).filter(function(x){return x.id===id})[0];return p?p.label:String(id||"").replace(/^helper:/,"")}
function autoFor(it){var a=(rp&&rp.auto)||{};return it.to||(rpStrip[it.n]===undefined?null:(rpStrip[it.n]?a.strip:a.whole))||null}
function choose(id,label,auto,list,cur){return '<label class="opt">'+label+'<select id="'+id+'"'+(rpBusy?" disabled":"")+'><option value="">Automatic'+(auto?" \u00B7 "+esc(auto):"")+'</option>'+list.map(function(o){return '<option value="'+esc(o[0])+'"'+(o[0]===cur?" selected":"")+'>'+esc(o[1])+'</option>'}).join("")+'</select></label>'}
function withQr(cb){if(typeof qrcode==="function")return cb();var s=document.createElement("script");s.src=T+"/qrjs";s.onload=cb;s.onerror=function(){rpQrBusy=false;rpErr=true;rpMsg="Could not draw the QR. Try again.";render()};document.head.appendChild(s)}
function askQr(it){if(rpQrBusy||rpBusy)return;rpQrBusy=true;rpMsg="";rpErr=false;render();
 act({do:"qr",name:it.n}).then(function(j){if(!j.ok){rpQrBusy=false;rpErr=true;rpMsg=j.error||"No QR yet.";render();return}
  withQr(function(){rpQrBusy=false;try{var q=qrcode(0,"M");q.addData(j.url);q.make();rpQr={n:it.n,img:q.createDataURL(8,16),wifi:j.wifi||""}}catch(e){rpErr=true;rpMsg="Could not draw the QR. Try again."}render()})})
 .catch(function(){rpQrBusy=false;rpErr=true;rpMsg="Can\u2019t reach the booth. Try again.";render()})}
function whenOf(t){var d=new Date(t);if(d.toDateString()===new Date().toDateString())return timeOf(t);try{return d.toLocaleDateString([],{month:"short",day:"numeric"})+", "+timeOf(t)}catch(e){return timeOf(t)}}
function cops(n){return n+" cop"+(n===1?"y":"ies")}
// The printer this photo goes to with what is chosen now ("" = not known yet).
function goesTo(it){if(rpPr)return rpPr.replace(/^helper:/,"");var a=autoFor(it);return a&&a.p&&!rpSz?a.p:""}
function askStat(it){if(!it||!key)return;act({do:"printers",printer:goesTo(it)}).then(function(j){if(!j.ok)return;var o={};(j.printers||[]).forEach(function(p){o[p.p]=p});if(JSON.stringify(o)===JSON.stringify(rpStat))return;rpStat=o;var el=document.getElementById("rpSt"),cur=rpSel>=0&&rp&&rp.items?rp.items[rpSel]:null;if(el&&cur)el.outerHTML=statHtml(cur)}).catch(function(){})}
function statHtml(it){var p=rpStat[goesTo(it)],c="",t="";if(p){if(p.e){c=" x";t="\u26A0 "+p.e+(p.w>0?" \u00B7 "+p.w+" waiting":"")}else if(p.w>0){c=" w";t=p.w+" print"+(p.w===1?"":"s")+" waiting"}else if(p.w===0)t="\u25CF Ready"}
 return '<div class="pst'+c+'" id="rpSt">'+esc(t)+'</div>'}
function infoHtml(it){var a=it.to||{},r=[],g=goesTo(it),re=it.re;
 if(a.t)r.push(["Template",a.t]);if(a.f!==undefined)r.push(["Filter",a.f||"None"]);
 if(a.s)r.push(["Paper",sizeName(a.s)+(a.kc?", "+a.kc+" keychain"+(a.kc===1?"":"s"):"")]);
 if((rp.printers||[]).length<2&&g)r.push(["Printer",g]);
 if(a.c)r.push(["Printed",cops(a.c)+(a.p?" \u00B7 "+a.p:"")+(a.at?" \u00B7 "+whenOf(a.at):"")]);else if(it.to&&a.t!==undefined)r.push(["Printed","Not in the session"]);
 r.push(["Reprinted by phone",re?cops(re.c)+" \u00B7 last "+whenOf(re.at):"Not yet"]);r.push(["File",it.n]);
 return '<div class="inf">'+r.map(function(x){return '<div><span>'+esc(x[0])+'</span><b>'+esc(x[1])+'</b></div>'}).join("")+'</div>'}
function closeRp(){if(rpBusy)return;rpSel=-1;rpMsg="";rpQr=null;render()}
function loadRp(force){clearTimeout(rpLoadT);if(!key||role!=="owner")return;
 go(T+"/reprints",{cache:"no-store",headers:{"x-pay-key":key}},15000).then(function(r){if(r.status===401){lockOut();throw 0}return r.json()}).then(function(j){okLast=Date.now();
  var sig=JSON.stringify(j);if(force||sig!==rpSig){rpSig=sig;rp=j;keepSel();if(!busy&&tab==="rp")render()}var o=rp&&rp.items&&rpSel>=0?rp.items[rpSel]:null;if(o&&!rpBusy)askStat(o)}).catch(function(){}).then(function(){if(key&&tab==="rp")rpLoadT=setTimeout(loadRp,10000)})}
// A new photo came in while one is open: the list moves, the open photo stays the same one.
function keepSel(){if(rpSel<0||!rpOpen)return;var i=((rp&&rp.items)||[]).findIndex(function(x){return x.n===rpOpen});rpSel=i}
function renderRp(h){var y=window.scrollY||0;
 if(!rp){h+='<div class="idle"><div class="big">\u23F3</div>Loading this event\u2019s photos\u2026</div>';app.innerHTML=h;bindCommon();loadRp(true);return}
 if(!rp.ok){h+='<div class="idle"><div class="big">\u23F8\uFE0F</div>'+esc(rp.error||"Reprint from phone is turned off on the booth.")+'<br>Turn it on in Setup \u2192 Display &amp; lock.</div>';app.innerHTML=h;bindCommon();return}
 var td=rp.today||{count:0,copies:0},items=rp.items||[];
 h+='<h1 style="margin-top:18px">Reprints</h1><p class="sub">Tap a photo to print it again. The booth stays locked.<br><b>Today: '+td.count+' reprint'+(td.count===1?"":"s")+' \u00B7 '+td.copies+' cop'+(td.copies===1?"y":"ies")+'</b></p>';
 if(!items.length)h+='<div class="idle"><div class="big">\uD83D\uDCF7</div>No prints in this event yet.<br>They show up here after each session.</div>';
 else{var dn={};(rp.log||[]).forEach(function(e){if(e.st!=="fail")dn[e.n]=(dn[e.n]||0)+e.c});
 h+='<div class="grid">'+items.map(function(it,i){return '<button class="tile" data-rp="'+i+'" style="position:relative"><img loading="lazy" alt="" src="'+esc(thumbUrl(it.n))+'">'+(dn[it.n]?'<em style="position:absolute;top:6px;right:6px;background:#2E9E5B;color:#fff;font-style:normal;font-size:12px;font-weight:800;padding:3px 8px;border-radius:999px">\u2713 '+dn[it.n]+' reprinted</em>':"")+'<span>'+esc(sessLbl(it))+' \u00B7 '+esc(timeOf(it.t))+(it.to?'<small>'+esc([it.to.t,sizeName(it.to.s)].filter(Boolean).join(" \u00B7 "))+'</small>':"")+'</span></button>'}).join("")+'</div>'}
 var lg=rp.log||[];
 if(lg.length)h+='<div class="lg"><b>Sent from this phone today</b>'+lg.map(function(e){var bad=e.st==="fail"||e.st==="gone",m=String(e.m||"").replace(/^\u2713\\s*/,"").replace(/^Printing on (.+?) \\((.+)\\)\\.?$/,"$1 \u00B7 $2");
  return '<div><span>'+esc(e.s?"#"+e.s:"Photo")+(e.t?" \u00B7 "+esc(e.t):"")+' \u00B7 '+cops(e.c)+(m?'<small'+(bad?' class="x"':"")+'>'+esc(m)+'</small>':"")+'</span><span>'+esc(timeOf(e.at))+' '+(bad?"\u2717":e.st==="ok"?"\u2713":"\u2026")+'</span></div>'}).join("")+'</div>';
 var it=rpSel>=0?items[rpSel]:null;
 if(it&&rpQr&&rpQr.n===it.n)h+='<div class="sheet" id="sh"><div><img class="qr" alt="Guest QR" src="'+esc(rpQr.img)+'"><div style="text-align:center;font-weight:800;margin-top:12px;font-size:17px">'+esc(sessLbl(it))+' \u00B7 scan to save your photos</div>'+(rpQr.wifi?'<p class="sub" style="text-align:center;margin:8px 0 0">The guest joins the booth Wi-Fi first: <b>'+esc(rpQr.wifi)+'</b></p>':"")+'<button class="alt" id="rpBack">Back to the photo</button><button class="lockb" id="rpX" style="display:block;margin:10px auto 0">Close</button></div></div>';
 else if(it){var au=autoFor(it),pr=rp.printers||[],sz=rp.sizes||[];
  h+='<div class="sheet" id="sh"><div><img id="rpBig" alt="" src="'+esc(thumbUrl(it.n))+'"><div style="text-align:center;font-weight:800;margin-top:10px">'+esc(sessLbl(it))+' \u00B7 '+esc(timeOf(it.t))+'</div>'+infoHtml(it)
  +(sz.length>1?choose("rpSzS","Paper",au?sizeName(au.s):"",sz.map(function(s){return[s.key,s.name]}),rpSz):"")
  +(pr.length>1?choose("rpPrS","Printer",au&&au.p&&!rpSz?printerName("helper:"+au.p):"",pr.map(function(p){return[p.id,p.label]}),rpPr):"")+statHtml(it)
  +'<div class="cp"><span>Copies</span><button data-cp="-1">\u2212</button><b>'+rpCopies+'</b><button data-cp="1">+</button></div>'+(rpMsg?'<div class="'+(rpErr?"err":"done")+'">'+esc(rpMsg)+'</div>':"")+'<button class="go" id="rpGo"'+(rpBusy?" disabled":"")+'>'+(rpBusy?"Sending\u2026":(rpDone?"Print again (":"Print ")+rpCopies+" cop"+(rpCopies===1?"y":"ies")+(rpDone?")":""))+'</button><button class="alt" id="rpQrB"'+(rpBusy||rpQrBusy?" disabled":"")+'>'+(rpQrBusy?"Getting the QR\u2026":"Show guest QR")+'</button>'+'<button class="lockb" id="rpX" style="display:block;margin:10px auto 0">Close</button></div></div>'}
 app.innerHTML=h;bindCommon();window.scrollTo(0,y);
 var g=document.getElementById("rpGo");if(g)g.onclick=function(){doReprint(it)};
 var x=document.getElementById("rpX");if(x)x.onclick=closeRp;
 var sh=document.getElementById("sh");if(sh)sh.onclick=function(e){if(e.target===sh)closeRp()};
 var qb=document.getElementById("rpQrB");if(qb)qb.onclick=function(){askQr(it)};
 var bk=document.getElementById("rpBack");if(bk)bk.onclick=function(){rpQr=null;render()};
 var s1=document.getElementById("rpSzS");if(s1)s1.onchange=function(){rpSz=s1.value;rpMsg="";render();askStat(it)};
 var s2=document.getElementById("rpPrS");if(s2)s2.onchange=function(){rpPr=s2.value;rpMsg="";render();askStat(it)};
 var bg=document.getElementById("rpBig");if(bg&&rpStrip[it.n]===undefined){var see=function(){var w=bg.naturalWidth,q=bg.naturalHeight;if(!w||!q||rpStrip[it.n]!==undefined)return;rpStrip[it.n]=Math.min(w,q)/Math.max(w,q)<0.45;if(!it.to)render()};if(bg.complete)see();else bg.onload=see}
}
function bindCommon(){var l=document.getElementById("lk");if(l)l.onclick=function(){act({do:"lock"}).catch(function(){});lockOut()}}
function doReprint(it){if(rpBusy||!it)return;rpBusy=true;rpMsg="";render();
 act({do:"reprint",name:it.n,copies:rpCopies,size:rpSz,printer:rpPr}).then(function(j){
  if(!j.ok){rpBusy=false;rpErr=true;rpMsg=j.error||"Could not print.";render();return}
  rpMsg="Sent to the booth\u2026";rpErr=false;render();var n=0;
  (function chk(){go(T+"/job?id="+encodeURIComponent(j.id),{cache:"no-store",headers:{"x-pay-key":key}},8000).then(function(r){return r.json()}).then(function(s){
   if(s.state==="ok"){rpBusy=false;rpErr=false;rpDone=true;rpMsg=(s.msg||"Printing").indexOf("\u2713")>=0?s.msg:"\u2713 "+(s.msg||"Printing");loadRp(true);render();askStat(it);return}
   if(s.state==="fail"||s.state==="gone"){rpBusy=false;rpErr=true;rpMsg=s.msg||"The booth could not print it. Check the printer.";loadRp(true);render();return}
   if(++n>60){rpBusy=false;rpErr=true;rpMsg="The booth hasn\u2019t printed it yet. Is the app open on the laptop?";render();return}
   setTimeout(chk,1200)}).catch(function(){if(++n>60){rpBusy=false;render();return}setTimeout(chk,1500)})})()})
 .catch(function(){rpBusy=false;rpErr=true;rpMsg="Can\u2019t reach the booth. Try again.";render()})}
app.addEventListener("click",function(e){var t=e.target.closest("[data-tab]");if(t){tab=t.getAttribute("data-tab");window.scrollTo(0,0);render();if(tab==="rp")loadRp(true);return}
 var r=e.target.closest("[data-rp]");if(r&&rp&&rp.items){rpSel=Number(r.getAttribute("data-rp"));rpOpen=(rp.items[rpSel]||{}).n||"";rpCopies=1;rpMsg="";rpErr=false;rpDone=false;rpSz="";rpPr="";rpQr=null;render();askStat(rp.items[rpSel]);return}
 var c=e.target.closest("[data-cp]");if(c&&!rpBusy){rpCopies=Math.max(1,Math.min(10,rpCopies+Number(c.getAttribute("data-cp"))));rpMsg="";render()}});
function drawDots(){var d=document.getElementById("dots");if(d)[].forEach.call(d.children,function(x,i){x.classList.toggle("on",i<buf.length)})}
function confirmWithPin(){var id=pinFor,amt=(st&&st.waiting&&st.waiting.amount)||0,pin=buf;busy=true;
 act({do:"confirm",id:id,pin:pin}).then(function(j){busy=false;buf="";okLast=Date.now();
  if(j.ok){pinFor="";pmsg="";showFlash("\\u2713 "+peso(amt)+" confirmed. The guest can start.",false);if(st)st.waiting=null;since="";poll();render();return}
  if(j.needPin){pmsg=j.error||"Wrong PIN. Try again.";render();var d=document.getElementById("dots");if(d){d.classList.remove("bad");void d.offsetWidth;d.classList.add("bad")}return}
  pinFor="";pmsg="";showFlash(j.error||"Try again.",true);since="";poll();render()})
 .catch(function(){busy=false;buf="";pmsg="Can\\u2019t reach the booth. Try again.";render()})}
app.addEventListener("click",function(e){var b=e.target.closest("[data-k]");if(!b||busy||(key&&!pinFor))return;var k=b.getAttribute("data-k");
 if(k==="b"){buf=buf.slice(0,-1);drawDots();return}if(buf.length>=4)return;buf+=k;drawDots();if(buf.length<4)return;
 if(key){confirmWithPin();return}busy=true;
 act({do:"unlock",pin:buf}).then(function(j){busy=false;buf="";if(j.ok&&j.key){key=j.key;okLast=Date.now();role=j.role||"";tab="";try{localStorage.setItem(K,key);localStorage.setItem(K+"_r",role)}catch(e){}since="";poll();render();return}
  var m=document.getElementById("msg");if(m)m.textContent=j.error||"Wrong PIN. Try again.";var d=document.getElementById("dots");if(d){d.classList.remove("bad");void d.offsetWidth;d.classList.add("bad")}drawDots()})
 .catch(function(){busy=false;buf="";var m=document.getElementById("msg");if(m)m.textContent="Can\\u2019t reach the booth. Is this phone on the booth\\u2019s Wi-Fi?";drawDots()})});
// One question at a time. No answer in 5 s (10 s after three misses, for a very slow laptop): drop it and ask again on a new connection.
function poll(){clearTimeout(timer);if(!key){return}
 var n=++pollN,q=[],off=offSec;if(since)q.push("since="+encodeURIComponent(since));if(off)q.push("off="+off);
 go(T+"/state"+(q.length?"?"+q.join("&"):""),{cache:"no-store",headers:{"x-pay-key":key}},fails>2?10000:5000).then(function(r){if(n!==pollN)return null;if(r.status===401){lockOut();throw 0}return r.json()}).then(function(j){if(n!==pollN||!j)return;
  var was=Date.now()-okLast<9000;okLast=Date.now();fails=0;if(off)offSec=0;if(offAt){offSec=Math.round((okLast-offAt)/1000);offAt=0;if(offSec<8)offSec=0}
  if(j.role&&j.role!==role){role=j.role;try{localStorage.setItem(K+"_r",role)}catch(e){}}if(!j.same){var nw=j.waiting&&j.waiting.id;if(nw&&nw!==lastW){try{navigator.vibrate&&navigator.vibrate([180,80,180])}catch(e){}}lastW=nw||"";st=j;since=String(j.updatedAt||"");if(!busy)render()}else if(!busy&&(!was||document.querySelector(".dot.off,.dot.try")))render()
 }).catch(function(){if(n!==pollN||!key)return;fails++;if(!offAt&&!document.hidden)offAt=okLast||Date.now();if(!busy)render()}).then(function(){if(n===pollN&&key)timer=setTimeout(poll,fails?1000:1500)})}
function wake(){if(document.hidden||!key)return;offAt=0;fails=0;if(Date.now()-okLast>=9000)wokeAt=Date.now();poll()}
document.addEventListener("visibilitychange",wake);window.addEventListener("online",wake);window.addEventListener("pageshow",function(e){if(e.persisted)wake()});
render();poll();setInterval(function(){if(key&&!busy&&!flash&&tab!=="rp")render()},15000);
})();</script></body></html>`;
