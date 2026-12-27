// /ipad-camera-check/: the decisions behind the guided check, the live check (inside the iPad app) and the log reader.
// Run: node scripts/test-ipad-camera-check.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const html = read('public/ipad-camera-check/index.html');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const C = new Function(scripts[0] + '\nreturn PBCheck;')();
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('PASS:', name); };

test('page scripts parse', () => { assert.equal(scripts.length, 2); scripts.forEach(s => new Function(s)); });

test('guided: every path ends in a verdict that exists, and asks each step once', () => {
  let ends = 0;
  (function walk(a, depth) {
    assert(depth < 8);
    const r = C.next(a);
    if (r.verdict) { ends++; assert(C.V[r.verdict], r.verdict); return; }
    assert(C.STEPS[r.step] && !(r.step in a), r.step);
    for (const v of ['yes', 'no'].concat(C.STEPS[r.step].skip ? ['skip'] : [])) walk({ ...a, [r.step]: v }, depth + 1);
  })({}, 0);
  assert.equal(ends, 8);
});
test('guided: who is at fault', () => {
  const v = a => C.next(a).verdict, base = { direct: 'yes', hub: 'no', flash: 'yes' };
  assert.equal(v({ direct: 'yes', hub: 'yes' }), 'app');
  assert.equal(v({ ...base, flash: 'no' }), 'hub');
  assert.equal(v({ ...base, laptop: 'no' }), 'cable');
  assert.equal(v({ ...base, laptop: 'skip' }), 'cableMaybe');
  assert.equal(v({ ...base, laptop: 'yes', port: 'no', power: 'no' }), 'combo');
});
test('live: the app is only blamed when the camera was listed and the booth\'s own search missed it', () => {
  const direct = { found: true }, hub = { found: true, open: true };
  assert.equal(C.live({ direct, hub: { found: false }, access: 'allowed' }), 'liveHub');
  assert.equal(C.live({ direct: null, hub: { found: false } }), 'liveHubOnly');
  assert.equal(C.live({ direct: { found: false }, hub: { found: false } }), 'liveNone');
  assert.equal(C.live({ direct, hub, retry: { found: false, after: true } }), 'liveApp');
  assert.equal(C.live({ direct, hub, retry: { found: false, after: false } }), 'liveFlaky');
  assert.equal(C.live({ direct, hub, retry: { found: true } }), 'liveOk');
  assert.equal(C.live({ direct, hub: { found: true, open: false } }), 'liveOpen');
  assert.equal(C.live({ direct, hub: { found: false }, access: 'denied' }), 'livePerm');
});

const fail = (t, tries, charging, seen = '[]', access = 'allowed') => `cam ${t} open-fail {"code":"NOCAMERA","tries":${tries},"ipadCharging":${charging},"seen":${seen},"access":"${access}","error":"The iPad\nhas power but can't see the camera"}`;
const okLine = (t, charging) => `cam ${t} save-mode {"camera":"Canon EOS R50","saveTo":"host","sdBackupOn":false,"\n sdBackupMode":"auto","battery":"50%","ipadCharging":${charging},"failsBefore":169}`;
test('log: worked straight in, then not through the hub (lines broken by the PDF)', () => {
  const r = C.readLog(['App version: 1.1.131 · Screen', okLine('02:33:49', false), 'cam 02:34:53 drop {"reason":"critical","camera":"Canon EOS R50"}', 'cam 02:34:53 drop-usb {"listed":null}', fail('02:35:10', 1, true), fail('02:36:19', 20, true), fail('02:39:11', 60, true)].join('\n'));
  assert.equal(r.key, 'hub-direct'); assert.equal(r.app, '1.1.131');
  assert.deepEqual(r.rows.map(x => [x.kind, x.at, x.to, x.tries]), [['save-mode', '02:33:49', undefined, undefined], ['drop', '02:34:53', undefined, undefined], ['fail', '02:35:10', '02:39:11', 60]]);
});
test('log: other cases', () => {
  assert.equal(C.readLog('').key, 'nothing');
  assert.equal(C.readLog(fail('1:00:00'.padStart(8, '0'), 1, true)).key, 'hub');
  assert.equal(C.readLog(fail('01:00:00', 1, false)).key, 'off');
  assert.equal(C.readLog(fail('01:00:00', 1, true, '["Canon EOS R50"]')).key, 'open');
  assert.equal(C.readLog(fail('01:00:00', 1, true, '[]', 'denied')).key, 'access');
  assert.equal(C.readLog(fail('01:00:00', 1, true) + '\n' + okLine('01:05:00', true)).key, 'hubok');
  assert.equal(C.readLog(okLine('01:05:00', true)).key, 'hubok');
  const chk = C.readLog(fail('01:00:00', 1, true) + '\ncam 01:09:00 cam-check {"verdict":"liveApp","hub":2988}');
  assert.equal(chk.key, 'check'); assert.equal(chk.verdict, 'liveApp');
  assert.equal(C.readLog('{"t":"2026-12-27T03:51:59.374Z","kind":"open-fail","code":"NOCAMERA","tries":1,"ipadCharging":true,"seen":[],"access":"allowed"}').key, 'hub', '"Copy camera log" format');
});
test('website: the page is readable from the iPad app\'s own address', () => {
  assert(/for = "\/ipad-camera-check\/\*"[\s\S]{0,200}Access-Control-Allow-Origin = "\*"/.test(read('netlify.toml')));
});
console.log(n + ' checks passed');
