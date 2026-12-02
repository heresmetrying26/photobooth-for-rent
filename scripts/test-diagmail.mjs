import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { handleDiagMail, buildDiagMail } from '../netlify/functions/diagmail.mjs';

const ROOT = process.cwd();
let passed = 0;
async function test(name, fn) { await fn(); console.log('PASS:', name); passed++; }

const URL_ = 'https://photobooth4u.netlify.app/api/diagmail';
const post = (obj) => new Request(URL_, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: typeof obj === 'string' ? obj : JSON.stringify(obj) });

function report(extra = {}) {
  const t = Date.now();
  return {
    v: 1, sentAt: t, label: 'Andrea Events', type: 'rental', online: true, sid: '',
    device: { uaShort: 'iPad OS 15.8 (iPad App 1.1.60)', iosLowRam: true, appVer: '1.1.60', screen: '1024x768@2x', printer: 'AirPrint:Brother DCP-T520W', printSize: '4x6', layout: 'strip' },
    mem: { canvases: 6, canvasMp: 31.4 }, open: 'PRINT: printCurrentPhoto start (size=4x6, copies=1, auto=false)',
    crumbs: [
      { t: t - 9000, g: 'BOOT', m: 'Booth page started (iPad OS 15.8 (iPad App 1.1.60), low-RAM iPad)' },
      { t: t - 6000, g: 'RESTART', m: 'Page restarted while this was running: PRINT: printCurrentPhoto start', d: { state: 'end' } },
      { t: t - 3000, g: 'MEM', m: 'iOS memory pressure warning', d: { canvases: 6, canvasMp: 31.4 } },
      { t: t - 1000, g: 'PRINT', m: 'calling print with data:image/jpeg;base64,' + 'A'.repeat(300) + ' to 192.168.1.50', d: { kb: 812 } },
      { t: t - 500, g: 'ERR', m: '<script>alert(1)</script>' }
    ],
    ...extra
  };
}

await test('buildDiagMail: summary, stripped images/IPs, escaped html, size limits', () => {
  const m = buildDiagMail(report());
  assert(m.restarted);
  assert(m.subject.startsWith('[diag] Andrea Events'));
  assert(m.subject.includes('RESTARTED'));
  assert(m.text.includes('PAGE RESTARTED DURING A STEP'));
  assert(m.text.includes('1 memory warning'));
  assert(!m.text.includes('AAAAAAAA') && !m.html.includes('AAAAAAAA'), 'base64 stripped');
  assert(!m.text.includes('192.168.1.50'), 'IP stripped');
  assert(!m.html.includes('<script>'), 'html escaped');
  assert(m.text.length <= 5000, 'text fits sendMail 5000 limit, got ' + m.text.length);
  assert(m.html.length <= 20000, 'html fits sendMail 20000 limit, got ' + m.html.length);
  const big = report({ crumbs: Array.from({ length: 400 }, (_, i) => ({ t: Date.now() + i, g: 'PRINT', m: 'step ' + i + ' ' + 'x'.repeat(140) })) });
  const mb = buildDiagMail(big);
  assert(mb.text.length <= 5000 && mb.html.length <= 20000, 'long logs are cut to the newest steps');
  assert(mb.text.includes('step 399'), 'newest step kept');
});

await test('/api/diagmail sends to the fixed support address only, with CORS', async () => {
  const sent = [];
  const deps = {
    sendMail: async (o) => { sent.push(o); return true; },
    throttle: async () => ({ blocked: false, rec: { count: 0 }, key: 'k' }),
    recordFail: async () => { },
    clientIp: () => '1.2.3.4'
  };
  const opt = await handleDiagMail(new Request(URL_, { method: 'OPTIONS' }), deps);
  assert.equal(opt.status, 204);
  assert.equal(opt.headers.get('access-control-allow-origin'), '*');
  const res = await handleDiagMail(post(Object.assign(report(), { to: 'someone-else@example.com' })), deps);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'photoboothforyou26@gmail.com');
  assert((await handleDiagMail(post('not json'), deps)).status === 400);
  assert((await handleDiagMail(post({ crumbs: 'x' }), deps)).status === 400);
  assert((await handleDiagMail(new Request(URL_, { method: 'GET' }), deps)).status === 405);
});

await test('/api/diagmail is rate limited and reports a failed email', async () => {
  const base = { recordFail: async () => { }, clientIp: () => '1.2.3.4', sendMail: async () => true };
  const blocked = await handleDiagMail(post(report()), { ...base, throttle: async () => ({ blocked: true, rec: { count: 9 }, key: 'k' }) });
  assert.equal(blocked.status, 429);
  const failed = await handleDiagMail(post(report()), { ...base, throttle: async () => ({ blocked: false, rec: { count: 0 }, key: 'k' }), sendMail: async () => { throw new Error('boom'); } });
  assert.equal(failed.status, 502);
  const quota = await handleDiagMail(post(report()), { ...base, throttle: async () => ({ blocked: false, rec: { count: 0 }, key: 'k' }), sendMail: async () => { throw new Error('Daily email limit reached'); } });
  assert((await quota.json()).error.includes('Copy log'));
});

await test('booth.html has the Send diagnostics log button and the always-on black box', () => {
  const html = fs.readFileSync(path.join(ROOT, 'protected/booth.html'), 'utf8');
  for (const s of ['id="diagMailSend"', 'id="diagMailCopy"', 'id="diagMailStatus"', "var BOX_KEY = 'pb_blackbox'", 'function boxInit()', 'function sendDiagLog()', '/api/diagmail', 'wrapPrintBridgesLite()', 'Page restarted while this was running']) {
    assert(html.includes(s), 'missing ' + s);
  }
  assert(!html.includes("window.addEventListener('pb-memory-pressure', function () { if (activeSid)"), 'old trace-only listener removed (boxInit has the shared one)');
});

await test('black box: records steps, survives a restart, flags the unfinished step, sends only when online', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'protected/booth.html'), 'utf8');
  const start = html.indexOf('// ---- Opt-in Live Hang Flight Recorder');
  const block = html.slice(start, html.indexOf('</script>', start));
  const store = new Map();
  const els = {};
  const mkEl = (id) => (els[id] = els[id] || { id, textContent: '', disabled: false, style: {}, addEventListener() { }, setAttribute() { } });
  const listeners = {};
  const posts = [];
  const mkSandbox = (online) => {
    const win = {
      __PB: { ios: true, label: 'Andrea Events', type: 'rental', iosLowRam: true, desktop: { v: '1.1.60' } },
      __pbIosOnline: online,
      devicePixelRatio: 2,
      addEventListener(n, f) { (listeners[n] = listeners[n] || []).push(f); },
      location: { hostname: 'localhost', protocol: 'http:', search: '', origin: 'http://localhost:17321' }
    };
    const sb = {
      window: win, location: win.location, navigator: { userAgent: 'Mozilla/5.0 (iPad; CPU OS 15_8 like Mac OS X) PB4uIOS', maxTouchPoints: 5, onLine: online, hardwareConcurrency: 2 },
      screen: { width: 1024, height: 768 },
      performance: { now: () => Date.now() },
      localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
      document: { hidden: false, visibilityState: 'visible', getElementById: mkEl, querySelectorAll: () => [], createElement: () => mkEl('x'), addEventListener() { }, body: { appendChild() { }, removeChild() { } } },
      URLSearchParams, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() { }, Date, JSON, Math, console,
      fetch: async (u, o) => { posts.push({ u, body: JSON.parse(o.body) }); return { ok: true, status: 200, json: async () => ({ ok: true }) }; },
      AbortController
    };
    win.document = sb.document; win.navigator = sb.navigator; win.screen = sb.screen; win.localStorage = sb.localStorage; win.performance = sb.performance;
    return sb;
  };
  // Run 1: a print starts and the page dies before it finishes.
  const s1 = mkSandbox(true);
  vm.runInNewContext(block, s1);
  s1.window.pbDiag('PRINT', 'printCurrentPhoto start (size=4x6)', { state: 'start', size: '4x6' }, true);
  assert(store.get('pb_blackbox'), 'black box written to storage right away for print steps');
  // Run 2: the page loads again (the "app jumped back").
  const s2 = mkSandbox(true);
  vm.runInNewContext(block, s2);
  const saved = JSON.parse(store.get('pb_blackbox'));
  assert(saved.e.some((c) => c.g === 'RESTART' && /printCurrentPhoto start/.test(c.m)), 'unfinished print step reported as a restart');
  assert.equal(saved.open, '', 'open step cleared after reporting');
  // A finished print is not reported as a restart on the next load.
  s2.window.pbDiag('PRINT', 'printCurrentPhoto start (size=4x6)', { state: 'start' }, true);
  s2.window.pbDiag('PRINT', 'printCurrentPhoto finished (900ms)', { state: 'done' }, true);
  const s3 = mkSandbox(true);
  vm.runInNewContext(block, s3);
  const restarts = JSON.parse(store.get('pb_blackbox')).e.filter((c) => c.g === 'RESTART');
  assert.equal(restarts.length, 1, 'only the first (real) restart is listed');
  // Steps that are not prints (photo capture, session start) may end without a closing line: a reload then is not a "restart".
  s3.window.pbDiag('CAM', 'captureShot #1 (web)', { state: 'start' }, true);
  s3.window.pbDiag('STEP', 'startSession (layout=strip)', { state: 'start' }, true);
  const s3b = mkSandbox(true);
  vm.runInNewContext(block, s3b);
  assert.equal(JSON.parse(store.get('pb_blackbox')).e.filter((c) => c.g === 'RESTART').length, 1, 'non-print starts are not blamed for a reload');
  // Repeated identical errors are stored once; repeated memory warnings are all kept.
  s3b.window.pbDiag('ERR', 'Error: boom', null, true);
  s3b.window.pbDiag('ERR', 'Error: boom', null, true);
  s3b.window.pbDiag('MEM', 'iOS memory pressure warning', { canvases: 2 }, true);
  s3b.window.pbDiag('MEM', 'iOS memory pressure warning', { canvases: 2 }, true);
  const ring = JSON.parse(store.get('pb_blackbox')).e;
  assert.equal(ring.filter((c) => c.m === 'Error: boom').length, 1);
  assert.equal(ring.filter((c) => c.g === 'MEM').length, 2);
  // The ring never grows past 90 entries.
  for (let i = 0; i < 200; i++) s3b.window.pbDiag('PRINT', 'step ' + i, { state: 'end' }, true);
  assert(JSON.parse(store.get('pb_blackbox')).e.length <= 90, 'ring capped at 90');
  // A print that fails (ERR with state error) closes the open step too.
  s3b.window.pbDiag('PRINT', 'printCurrentPhoto start', { state: 'start' }, true);
  s3b.window.pbDiag('ERR', 'printViaHelper failed (500): x', { state: 'error' }, true);
  assert.equal(JSON.parse(store.get('pb_blackbox')).open, '');
  // Send while online posts the log; offline posts nothing and keeps it.
  s3b.window.pbSendDiagLog();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(posts.length, 1);
  assert(posts[0].u.endsWith('/api/diagmail'));
  assert(posts[0].body.crumbs.length >= 3 && posts[0].body.label === 'Andrea Events');
  assert(!JSON.stringify(posts[0].body).includes('base64,'), 'no photo data in the report');
  const s4 = mkSandbox(false);
  vm.runInNewContext(block, s4);
  s4.window.pbSendDiagLog();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(posts.length, 1, 'nothing is sent while offline');
  assert(/No internet/.test(els.diagMailStatus.textContent), 'offline message shown');
});

console.log(`${passed} passed`);
