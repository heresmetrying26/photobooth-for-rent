// Online mode on weak venue internet, the whole way of the files (see scripts/lib/slow-internet.mjs).
// Run: node scripts/test-online-slow-internet.mjs
import { strict as assert } from 'node:assert';
import { makeWorld, PRINT, SOLO } from './lib/slow-internet.mjs';
const guestFiles = { print: PRINT, solo: [SOLO, SOLO, SOLO, SOLO], gif: 13 };
const secs = (w, name, from) => { const a = w.arrived.get(name); return a == null ? Infinity : a / 1000 - from; };
let n = 0; const ok = (t) => { n++; console.log('PASS: ' + t); };

for (const pieces of [false, true]) {
  const how = pieces ? 'in pieces' : 'with the live relay';
  { // 15 guests, one every 3 minutes, DSLR solo shots and a 13 MB GIF each. Before: at 1 Mbps nearly nothing arrived, ever.
    const w = makeWorld({ mbps: 1, pieces }), at = (i) => 60 + i * 180;
    for (let i = 0; i < 15; i++) w.guest(i + 1, at(i), guestFiles);
    await w.run(4 * 3600, () => w.arrived.size === 90);
    assert.equal(w.arrived.size, 90, 'every file arrives');
    const t = Array.from({ length: 15 }, (_, i) => secs(w, (i + 1) + '_strip.jpg', at(i))).sort((a, b) => a - b);
    assert.ok(t[14] < 60, 'slowest print ' + t[14]); assert.ok(w.stat.wasted < 1e6, 'nothing is sent twice');
    ok(how + ': 1 Mbps, 15 guests: every print within ' + Math.ceil(t[14]) + ' s, all 90 files online, nothing sent twice');
  }
  { // a waiting GIF never holds up the next guest's print
    const w = makeWorld({ mbps: 1, pieces }); w.guest(1, 30, guestFiles); w.guest(2, 120, { print: PRINT, solo: [], gif: 0 });
    await w.run(3000, () => w.arrived.size === 7);
    assert.ok(w.arrived.get('2_strip.jpg') < w.arrived.get('1_gif.gif')); assert.ok(secs(w, '2_strip.jpg', 120) < 45);
    ok(how + ': the next guest\'s print goes before the GIF that is waiting');
  }
  { // internet gone for a while
    const w = makeWorld({ mbps: 1, pieces, cap: (t) => (t > 34 && t < 400 ? 0 : 1) }); w.guest(1, 30, { print: PRINT, solo: [SOLO], gif: 3 });
    await w.run(2000, () => w.arrived.size === 3); assert.equal(w.arrived.size, 3); assert.ok(secs(w, '1_strip.jpg', 400) < 60);
    ok(how + ': internet lost for 6 minutes: everything goes up by itself afterwards');
  }
  { // app closed in the middle of the upload
    const w = makeWorld({ mbps: .5, pieces }); w.guest(1, 30, { print: PRINT, solo: [SOLO], gif: 3 });
    await w.run(40); w.kill(); await w.run(160); assert.ok(w.store.size >= 2, 'print and solo shot are kept'); w.boot(); await w.run(2000, () => w.arrived.size === 3);
    assert.equal(w.arrived.size, 3); ok(how + ': app closed while uploading: print, solo shot and GIF go up after the next start');
  }
  { // photos waiting for the online gallery, a while in Offline Mode, then back
    let up = false; const w = makeWorld({ mbps: 2, pieces, cap: () => (up ? 2 : 0) });
    for (let i = 1; i <= 3; i++) w.guest(i, 30 + i * 40, { print: PRINT, solo: [], gif: 0 });
    await w.run(260); assert.equal(w.store.size, 3); w.mode.online = false; w.boot(); await w.run(860); assert.equal(w.store.size, 3, 'still waiting in Offline Mode');
    up = true; w.mode.online = true; w.boot(); await w.run(1500); assert.equal(w.arrived.size, 3); assert.equal(w.store.size, 0);
    ok(how + ': switching to Offline Mode and back loses no waiting photo');
  }
}
{ // good internet: solo shots still go up as the camera's own file
  const w = makeWorld({ mbps: 40 }); w.guest(1, 30, guestFiles); w.guest(2, 90, guestFiles); await w.run(600, () => w.arrived.size === 12);
  assert.ok(Math.abs([...w.drive.nodes.values()].find((x) => x.name === '2_solo_1.jpg').bytes.length / 1048576 - 6.7) < .1);
  ok('good internet: solo shots go up as the camera\'s own file, as before');
}
console.log('online slow internet: ' + n + ' checks passed');
