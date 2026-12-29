// AirDrop button (protected/src/ui/airdrop.js): runs the real code in a mocked page.
//   node scripts/test-airdrop.mjs      exit 1 on a problem
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const code = read('protected/src/ui/airdrop.js'), built = read('protected/booth.html'), swift = read('ios/photobooth4u/ViewController.swift');

function page({ native = true, ua = 'iPad PB4uIOS', webShare = false } = {}) {
  const els = {}, log = { shares: [], closed: 0, resets: 0, toasts: [], timers: [], web: [] };
  const el = (id) => els[id] || (els[id] = { id, hidden: true, disabled: false, checked: false, innerHTML: '', on: {}, set: { hidden: true },
    classList: { toggle() { }, contains: () => false }, setAttribute() { }, addEventListener(e, f) { this.on[e] = f; }, closest() { return this.set; } });
  const ctx = {
    console: { error() { } }, Blob, File, Promise, JSON,
    navigator: { userAgent: ua, maxTouchPoints: 5, ...(webShare ? { canShare: () => true, share: (d) => { log.web.push(d); return new Promise((ok, no) => { log.webEnd = { ok, no }; }); } } : {}) },
    document: { getElementById: el, body: { classList: { contains: () => false } } },
    setTimeout: (f, ms) => log.timers.push({ f, ms }), clearTimeout() { },
    state: 'result', printFirstHolding: false, shareStationOn: false, hideQrOn: false, LOCALSHARE: true, resultTimer: 1,
    runResultTimerBar() { }, scheduleResultReset() { log.resets++; }, showToast: (t) => log.toasts.push(t), scheduleSetupSave() { log.saved = true; },
    blobToBase64: async () => 'QUJD'
  };
  ctx.window = ctx;
  if (native) ctx.__PBShare = { share: (i) => { log.shares.push(JSON.parse(JSON.stringify(i))); return new Promise((r) => { log.end = (o) => r(JSON.stringify(o)); }); }, close() { log.closed++; } };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  return { ctx, el, log, tap: () => el('resAirBtn').on.click({ stopPropagation() { } }) };
}
const tick = () => new Promise((r) => setTimeout(r, 5));
const jpg = () => new Blob(['a'], { type: 'image/jpeg' }), gif = () => new Blob(['g'], { type: 'image/gif' });

{ // off by default; Android and laptops never see it or its switch
  const p = page(); p.ctx.airWant('photo'); p.ctx.airPut('photo', jpg(), '1.jpg');
  assert.equal(p.el('resAirBtn').hidden, true, 'off by default');
  assert.equal(p.el('airdropToggle').set.hidden, false, 'the iPad shows the switch');
  const a = page({ native: false, ua: 'Android Chrome', webShare: true }); a.ctx.airdropOn = true; a.ctx.airWant('photo'); a.ctx.airPut('photo', jpg(), '1.jpg');
  assert.equal(a.el('resAirBtn').hidden, true); assert.equal(a.el('airdropToggle').set.hidden, true);
}
{ // photo first, GIF joins; saved files are shared by name and the page lets go of its copy; the timer waits for the panel
  const p = page(); p.ctx.airdropOn = true;
  p.ctx.airWant('photo'); p.ctx.airWant('gif');
  assert.deepEqual([p.el('resAirBtn').hidden, p.el('resAirBtn').disabled], [false, true], 'shown but waiting');
  p.ctx.airPut('photo', jpg(), '1.jpg'); assert.match(p.el('resAirBtn').innerHTML, /Photo · GIF coming/);
  p.ctx.airSaved(p.ctx.air.got.photo, 'ev/1.jpg'); assert.equal(p.ctx.air.got.photo.blob, null);
  p.ctx.airPut('gif', gif(), '1.gif'); assert.match(p.el('resAirBtn').innerHTML, /Photo \+ GIF</);
  const t = p.tap(); await tick();
  assert.deepEqual(p.log.shares, [[{ file: 'ev/1.jpg', name: '1.jpg' }, { b64: 'QUJD', name: '1.gif' }]]);
  assert.equal(p.ctx.airBusy(), true); assert.equal(p.log.resets, 0); assert.equal(p.el('airTip').hidden, false);
  p.log.end({ ok: true, sent: true }); await t;
  assert.equal(p.log.resets, 1); assert.match(p.log.toasts[0], /Sent/); assert.equal(p.el('airTip').hidden, true);
}
{ // a guest who walks away: the panel is closed after the longest wait and the booth goes on
  const p = page(); p.ctx.airdropOn = true; p.ctx.airWant('photo'); p.ctx.airPut('photo', jpg(), '1.jpg');
  const t = p.tap(); await tick(); p.log.timers.find((x) => x.ms === 180000).f(); await t;
  assert.deepEqual([p.log.closed, p.log.resets, p.ctx.airBusy()], [1, 1, false]);
}
{ // next guest: nothing of the last guest is left, and an open panel closes
  const p = page(); p.ctx.airdropOn = true; p.ctx.airWant('photo'); p.ctx.airPut('photo', jpg(), '1.jpg');
  const t = p.tap(); await tick(); p.ctx.state = 'idle'; p.ctx.airClear(); await t;
  assert.equal(p.log.closed, 1); assert.equal(p.log.resets, 0); assert.deepEqual(Object.keys(p.ctx.air.got), []);
}
{ // hidden while the print comes first, and with Sharing Station; a failed GIF does not leave the button waiting
  const p = page(); p.ctx.airdropOn = true; p.ctx.airWant('gif'); p.ctx.airBad('gif'); assert.equal(p.el('resAirBtn').hidden, true);
  p.ctx.airWant('photo'); p.ctx.airPut('photo', jpg(), '1.jpg'); p.ctx.printFirstHolding = true; p.ctx.airRefresh(); assert.equal(p.el('resAirBtn').hidden, true);
  p.ctx.printFirstHolding = false; p.ctx.shareStationOn = true; p.ctx.airRefresh(); assert.equal(p.el('resAirBtn').hidden, true);
}
{ // older iPad app or Safari: navigator.share, called inside the tap; keeps its own copy of the file
  const p = page({ native: false, webShare: true }); p.ctx.airdropOn = true; p.ctx.airWant('photo'); p.ctx.airPut('photo', jpg(), '1.jpg');
  p.ctx.airSaved(p.ctx.air.got.photo, 'ev/1.jpg'); assert(p.ctx.air.got.photo.blob);
  const t = p.tap(); assert.equal(p.log.web.length, 1, 'no wait before navigator.share');
  p.log.webEnd.no(Object.assign(new Error('x'), { name: 'AbortError' })); await t;
  assert.deepEqual(p.log.toasts, [], 'closing the panel is not an error'); assert.equal(p.log.resets, 1);
}
for (const s of ['id="resAirBtn"', 'id="vgAir"', 'id="airTip"', 'airdrop: airdropOn', "typeof s.airdrop === 'boolean'"]) assert(built.includes(s), 'built page: ' + s);
for (const s of ['name: "pbShare"', '__pbShareResolve', 'excludedActivityTypes']) assert(swift.includes(s), 'iPad app: ' + s);
console.log('OK: AirDrop button');
