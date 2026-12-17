// The diagnostics log says which iPad it is and WHY the booth page started, and a restart loop cannot fill the log.
// (Client 2026-12-17: an iPad 11th gen restarted its booth page ~80 times in 12 minutes; the log held 80 identical
// "Booth page started" lines and nothing else.) Runs the real black-box block from protected/booth.html in a sandbox, then the
// real email builder, so what is checked is what a client's "Send diagnostics log" produces.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { buildDiagMail } from '../netlify/functions/diagmail.mjs';

const ROOT = process.cwd();
const html = fs.readFileSync(path.join(ROOT, 'protected/booth.html'), 'utf8');
const start = html.indexOf('// ---- Opt-in Live Hang Flight Recorder');
const block = html.slice(start, html.indexOf('</script>', start));
assert(start > 0 && block.includes('function boxBoot('), 'booth.html has the restart logger (run npm run build)');

let passed = 0;
async function test(name, fn) { await fn(); console.log('PASS:', name); passed++; }

const T0 = Date.UTC(2026, 11, 17, 7, 34, 13);
const RUN = {
  model: 'iPad15,7', name: 'iPad (A16, 11th generation)', ramMB: 5700, run: 3, prev: 'last run ended on screen (crash or memory)',
  load: 1, why: 'app start', up: 2, avail: 2400, therm: 'nominal', lowPower: false, warn: 0, kills: 0
};

// One booth page start in a fresh sandbox that shares localStorage (and the clock) with the others, like one iPad.
function makeIpad() {
  const store = new Map();
  const state = { now: T0, posts: [] };
  const FakeDate = class extends Date { constructor(...a) { super(...(a.length ? a : [state.now])); } static now() { return state.now; } };
  const els = {};
  const mkEl = (id) => (els[id] = els[id] || { id, textContent: '', disabled: false, style: {}, addEventListener() { }, setAttribute() { } });
  function boot(pbExtra = {}, opts = {}) {
    const winL = {}, docL = {};
    const win = {
      __PB: Object.assign({ ios: true, label: 'Pia', type: 'rental', desktop: { v: '1.1.118' } }, pbExtra),
      __pbIosOnline: true, devicePixelRatio: 2,
      addEventListener(n, f) { (winL[n] = winL[n] || []).push(f); },
      location: { hostname: 'localhost', protocol: 'http:', search: '', origin: 'http://localhost:17321' }
    };
    win.top = opts.inFrame ? {} : win;
    const doc = {
      hidden: false, visibilityState: 'visible', getElementById: mkEl, querySelectorAll: () => [], createElement: () => mkEl('x'),
      addEventListener(n, f) { (docL[n] = docL[n] || []).push(f); }, body: { appendChild() { }, removeChild() { } }
    };
    const sb = {
      window: win, location: win.location, document: doc, screen: { width: 820, height: 1180 },
      navigator: { userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) PB4uIOS/1.1.118', maxTouchPoints: 5, onLine: true, hardwareConcurrency: 6 },
      performance: { now: () => state.now },
      localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
      URLSearchParams, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() { }, Date: FakeDate, JSON, Math, console,
      fetch: async (u, o) => { state.posts.push({ u, body: JSON.parse(o.body) }); return { ok: true, status: 200, json: async () => ({ ok: true }) }; },
      AbortController
    };
    win.document = doc; win.navigator = sb.navigator; win.screen = sb.screen; win.localStorage = sb.localStorage; win.performance = sb.performance;
    vm.runInNewContext(block, sb);
    return {
      win, doc, fire: (target, name, ev) => ((target === 'doc' ? docL : winL)[name] || []).forEach((f) => f(ev || {})),
      crumbs: () => JSON.parse(store.get('pb_blackbox') || '{"e":[]}').e,
      boots: () => JSON.parse(store.get('pb_blackbox') || '{"e":[]}').e.filter((c) => c.g === 'BOOT'),
      alive: () => (store.has('pb_page_alive') ? JSON.parse(store.get('pb_page_alive')) : null)
    };
  }
  return { boot, state, store };
}

await test('first start: the log line says why the page started and how the last app run ended', () => {
  const ipad = makeIpad();
  const p = ipad.boot({ iosRun: RUN });
  const b = p.boots();
  assert.equal(b.length, 1);
  assert.equal(b[0].d.why, 'app start');
  assert.equal(b[0].d.run, 3);
  assert.equal(b[0].d.load, 1);
  assert.equal(b[0].d.avail, 2400);
  assert.equal(b[0].d.prev, 'last run ended on screen (crash or memory)');
  assert.equal(b[0].d.last, undefined, 'no earlier page left a flag, so nothing to report');
  assert.equal(p.alive().v, 'visible', 'a flag is kept while this page is open');
});

await test('a page that is not closed (killed) is reported on the next start: on screen vs in the background', () => {
  const ipad = makeIpad();
  ipad.boot({ iosRun: RUN });
  ipad.state.now += 5 * 60000;                       // later: the first page was never closed (no pagehide)
  const p2 = ipad.boot({ iosRun: Object.assign({}, RUN, { load: 2, why: 'iOS ended the booth page', kills: 1, prev: '' }) });
  const c = p2.boots();
  assert.equal(c.length, 2, 'five minutes apart: two separate lines');
  assert.equal(c[1].d.why, 'iOS ended the booth page');
  assert.equal(c[1].d.last, 'ended on screen, not closed');
  // The next page goes to the background and is then ended there.
  p2.doc.visibilityState = 'hidden'; p2.fire('doc', 'visibilitychange');
  assert.equal(p2.alive().v, 'hidden');
  ipad.state.now += 5 * 60000;
  const p3 = ipad.boot({ iosRun: Object.assign({}, RUN, { load: 3, why: 'reload after returning to the app', prev: '' }) });
  assert.equal(p3.boots()[2].d.last, 'ended in the background');
});

await test('a normal reload (pagehide) leaves no flag, so the next start is not blamed on iOS', () => {
  const ipad = makeIpad();
  const p1 = ipad.boot({ iosRun: RUN });
  p1.fire('win', 'pagehide');
  assert.equal(p1.alive(), null);
  p1.doc.visibilityState = 'hidden'; p1.fire('doc', 'visibilitychange');      // Safari may fire this after pagehide
  assert.equal(p1.alive(), null, 'a late visibility event does not bring the flag back');
  ipad.state.now += 5 * 60000;
  const p2 = ipad.boot({ iosRun: Object.assign({}, RUN, { load: 2, why: 'the booth page asked for a reload', prev: '' }) });
  assert.equal(p2.boots()[1].d.last, undefined);
});

await test('a restart loop (80 starts, 8.5 s apart) is ONE counted line, not 80', async () => {
  const ipad = makeIpad();
  let p;
  for (let i = 0; i < 80; i++) {
    p = ipad.boot({ iosRun: Object.assign({}, RUN, { load: i + 1, why: i === 0 ? 'app start' : 'iOS ended the booth page', kills: i, prev: '', up: 8 * i }) });
    ipad.state.now += 8500;
  }
  const b = p.boots();
  assert.equal(b.length, 1, 'one BOOT line');
  assert.equal(b[0].d.x, 80);
  assert.equal(b[0].d.since, '' + new Date(T0).getHours().toString().padStart(2, '0') + ':' + new Date(T0).getMinutes().toString().padStart(2, '0') + ':' + new Date(T0).getSeconds().toString().padStart(2, '0'));
  assert.equal(b[0].d.why, 'iOS ended the booth page');
  assert.equal(b[0].d.kills, 79);
  assert.equal(b[0].d.last, 'ended on screen, not closed');
  assert(p.crumbs().length <= 2, 'the log is not filled up');
  // Other steps in between are kept next to it, and a later start after a pause is a new line.
  p.win.pbDiag('STEP', 'startSession (layout=strip, printSize=4x6, autoPrint=true)', { state: 'start' }, false);
  await new Promise((r) => setTimeout(r, 750));      // the black box saves ordinary steps 0.6 s after they happen
  ipad.state.now += 8500;
  const q = ipad.boot({ iosRun: Object.assign({}, RUN, { load: 81, why: 'iOS ended the booth page', prev: '' }) });
  assert.equal(q.boots().length, 2, 'a step in between ends the fold');
});

await test('not the iPad app, or inside a frame: no flag is kept and nothing is blamed', () => {
  const web = makeIpad();
  web.boot({ ios: false });
  assert.equal(web.store.has('pb_page_alive'), false);
  const framed = makeIpad();
  framed.boot({ iosRun: RUN }, { inFrame: true });
  assert.equal(framed.store.has('pb_page_alive'), false);
  // An older iPad app has no iosRun: the line still says what the page itself can tell.
  const old = makeIpad();
  old.boot({});
  old.state.now += 5 * 60000;
  const p = old.boot({});
  assert.equal(p.boots()[1].d.last, 'ended on screen, not closed');
  assert.equal(p.boots()[1].d.why, undefined);
});

await test('"Send diagnostics log": the report carries the iPad model, and the email shows it and flags a restart loop', async () => {
  const ipad = makeIpad();
  let p;
  for (let i = 0; i < 80; i++) {
    p = ipad.boot({ iosRun: Object.assign({}, RUN, { load: i + 1, why: 'iOS ended the booth page', kills: i + 1, prev: '', lowPower: i === 79 }) });
    ipad.state.now += 8500;
  }
  p.win.pbSendDiagLog();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(ipad.state.posts.length, 1, 'the log was posted');
  const rep = ipad.state.posts[0].body;
  assert.equal(rep.device.model, 'iPad15,7');
  assert.equal(rep.device.modelName, 'iPad (A16, 11th generation)');
  assert.equal(rep.device.ramMB, 5700);
  assert.equal(rep.device.lowPower, true);
  const mail = buildDiagMail(rep);
  assert(mail.text.includes('Model: iPad15,7 (iPad (A16, 11th generation)) · 5.6 GB RAM · LOW POWER MODE'), mail.text.slice(0, 400));
  assert(/Summary: RESTART LOOP \(80 booth page starts in this log\)/.test(mail.text));
  assert(mail.subject.includes('RESTART LOOP'));
  assert(/BOOT\s+Booth page started again\s+\[x=80 since=\d\d:\d\d:\d\d why=iOS ended the booth page kills=80/.test(mail.text), 'the folded line shows the count and the reason');
  assert(mail.text.length <= 5000);
  // An older app sends no model: no empty Model line and no loop flag for a normal log.
  const old = buildDiagMail({ v: 1, sentAt: T0, device: { uaShort: 'iPad OS 18.7 (iPad App 1.1.116)' }, crumbs: [{ t: T0, g: 'BOOT', m: 'Booth page started' }] });
  assert(!old.text.includes('Model:'));
  assert(!old.text.includes('RESTART LOOP') && !old.subject.includes('RESTART LOOP'));
  // The "Copy log" text has the model line too.
  const txt = p.win.pbCopyDiagText ? p.win.pbCopyDiagText() : '';
  if (txt) assert(txt.includes('model: iPad15,7'));
});

await test('the iPad app source hands the page its run info and names the reason at every reload', () => {
  const vc = fs.readFileSync(path.join(ROOT, 'ios/photobooth4u/ViewController.swift'), 'utf8');
  const pl = fs.readFileSync(path.join(ROOT, 'ios/photobooth4u/PBLocal.swift'), 'utf8');
  assert(vc.includes('window.__PB.iosRun=\\(PBRunInfo.json());'), 'page config carries iosRun');
  assert(vc.includes('PBRunInfo.start()'), 'tracker started in viewDidLoad');
  assert(vc.includes('PBRunInfo.memoryWarning()'));
  assert(/func webViewWebContentProcessDidTerminate\(_ webView: WKWebView\) \{\n\s+PBRunInfo\.webProcessEnded\(\)/.test(vc), 'a killed page process is counted first');
  // Every place that reloads the booth page says why (loadBooth() itself and the first start are the only bare ones).
  const lines = vc.split('\n');
  const bare = [];
  // The reload after iOS ended the page takes its reason from webProcessEnded() at the top of that function.
  const tFrom = lines.findIndex((l) => l.includes('func webViewWebContentProcessDidTerminate'));
  const tTo = lines.findIndex((l, i) => i > tFrom && /^    func webView\(/.test(l));
  assert(tFrom > 0 && tTo > tFrom, 'found the page-process-ended handler');
  lines.forEach((l, i) => {
    if (!/^\s*(self\.)?loadBooth\(\)\s*$/.test(l)) return;
    if (i > tFrom && i < tTo) return;
    const near = lines.slice(Math.max(0, i - 6), i).join('\n');
    if (!/PBRunInfo\.willReload\(/.test(near) && !/boothLoadedOnce \{ PBRunInfo\.willReload/.test(near)) bare.push(i + 1);
  });
  assert.deepEqual(bare, [], 'loadBooth() calls with no reason before them: lines ' + bare.join(','));
  assert(pl.includes('enum PBRunInfo'));
  assert(pl.includes('os_proc_available_memory()') && /^import os$/m.test(pl), 'free memory is read');
  // The model table has no duplicate keys (a duplicate key in a Swift dictionary literal crashes the app at launch).
  const table = pl.slice(pl.indexOf('private static let names'), pl.indexOf('private static func setState'));
  const keys = [...table.matchAll(/"(iPad\d+,\d+)":/g)].map((m) => m[1]);
  assert(keys.length >= 20, 'model table read: ' + keys.length);
  assert.equal(new Set(keys).size, keys.length, 'duplicate model ids in the table');
  assert(keys.includes('iPad15,7') && keys.includes('iPad15,8'));
});

console.log(`${passed} passed`);
