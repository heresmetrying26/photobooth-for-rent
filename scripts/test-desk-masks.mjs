// Photographer Desk masks (protected/src/ui/desk-masks.js): cleaning, presets keep only person / colour / brightness masks.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../protected/src/ui/desk-masks.js', import.meta.url), 'utf8');
// Client: "no changes with masking". The red overlay (on when a mask is added) hid the change; moving a mask slider must hide it.
{
  const ui = readFileSync(new URL('../protected/src/ui/desk-masks-ui.js', import.meta.url), 'utf8');
  const i = ui.indexOf("DESK_MASK_LOCAL_KEYS.forEach(function (k) {\n            adjBox"), j = ui.indexOf('panel.appendChild(adjBox)', i);
  if (i < 0 || j < 0 || !/deskEd\.mShow = false/.test(ui.slice(i, j))) { console.error('FAIL: moving a mask slider must hide the red overlay'); process.exit(1); }
}
const api = new Function('deskEd', src + '\nreturn { deskMaskClean, deskMasksClean, deskAdjNoHandMasks, deskAdjHasHandMasks, deskEdKeepMasks, deskMaskName };');
const deskEd = { adj: {} };
const M = api(deskEd);

// Top-level names must be var / function (the file is pasted into the middle of the booth script).
assert.ok(!/^ {6}(const|let) /m.test(src), 'desk-masks.js top level must use var, not const/let');
// A mask that changes nothing yet is kept while editing, dropped when the look is saved.
const radial = { t: 'r', x: 0.5, y: 0.4, rx: 0.2, ry: 0.3, f: 50, a: {} };
assert.ok(M.deskMaskClean(radial, false));
assert.equal(M.deskMaskClean(radial, true), null);
assert.deepEqual(M.deskMaskClean({ ...radial, a: { b: 999, junk: 3 } }, true), { t: 'r', a: { b: 60 }, x: 0.5, y: 0.4, rx: 0.2, ry: 0.3, f: 50 });
// Unknown kinds are dropped; at most 8 masks.
assert.equal(M.deskMaskClean({ t: 'zz', a: { b: 5 } }, true), null);
assert.equal(M.deskMasksClean(Array.from({ length: 12 }, () => ({ t: 'p', a: { b: 10 } })), true).length, 8);
// A brush with only erase strokes does nothing (unless inverted); points are kept inside the photo area.
assert.equal(M.deskMaskClean({ t: 'b', s: [[0.04, 50, 1, 0.1, 0.1]], a: { b: 10 } }, true), null);
const br = M.deskMaskClean({ t: 'b', s: [[0.04, 50, 0, 0.1, 0.1, 9, -9]], a: { b: 10 } }, true);
assert.deepEqual(br.s[0], [0.04, 50, 0, 0.1, 0.1, 1.2, -0.2]);
// Colour mask waits for a tapped colour; brightness lo / hi are put in order.
assert.equal(M.deskMaskClean({ t: 'c', col: null, a: { s: 20 } }, true), null);
assert.deepEqual(M.deskMaskClean({ t: 'y', lo: 90, hi: 30, a: { hi: -20 } }, true), { t: 'y', a: { hi: -20 }, lo: 30, hi: 90 });
// Presets / auto-apply: brush, radial and linear masks stay on one photo.
const look = { b: 10, mk: [{ t: 'p', i: 1, a: { b: -30 } }, { t: 'r', a: { b: 20 } }] };
assert.ok(M.deskAdjHasHandMasks(look));
assert.deepEqual(M.deskAdjNoHandMasks(look), { b: 10, mk: [{ t: 'p', i: 1, a: { b: -30 } }] });
assert.equal(M.deskAdjNoHandMasks({ mk: [{ t: 'l', a: { b: 5 } }] }), null);
// Picking a preset keeps this photo's masks; a preset with its own masks replaces the person/colour ones, hand ones stay.
deskEd.adj = { w: 5, mk: [{ t: 'b', s: [], a: { b: 5 } }, { t: 'p', a: { b: 5 } }] };
assert.deepEqual(M.deskEdKeepMasks({ c: 10 }).mk.map((m) => m.t), ['b', 'p']);
assert.deepEqual(M.deskEdKeepMasks({ c: 10, mk: [{ t: 'c', col: [1, 2, 3], a: { s: 5 } }] }).mk.map((m) => m.t), ['b', 'c']);
assert.equal(M.deskMaskName({ t: 'p', i: 1 }), 'Background');
console.log('OK: desk masks clean, save and keep correctly.');

// Roving phone looks: read from the JPEG comment, merged into the arriving photo's look.
{
  const api2 = new Function('deskEd', 'DESK_SKIN_KEYS', 'deskAdjClean', src + '\nreturn { deskPhoneLookRead, deskMergePhoneLook };');
  const SK = [['skr'], ['skh'], ['sksa'], ['skb'], ['sks'], ['skc'], ['skrd']];
  const clean = (a) => { const o = {}; for (const [k, v] of Object.entries(a || {})) if (k === 'mk' ? v.length : v) o[k] = v; return Object.keys(o).length ? o : null; };
  const P = api2({ adj: {} }, SK, clean);
  const look = { skb: 30, sks: 20, mk: [{ t: 'r', x: 0.5, y: 0.5, rx: 0.2, ry: 0.2, f: 40, a: { b: 15 } }] };
  const txt = 'PB4U-LOOK1:' + JSON.stringify(look);
  const com = Buffer.concat([Buffer.from([0xFF, 0xFE, (txt.length + 2) >> 8, (txt.length + 2) & 255]), Buffer.from(txt, 'latin1')]);
  const app0 = Buffer.from([0xFF, 0xE0, 0, 4, 1, 2]);
  const jpg = Buffer.concat([Buffer.from([0xFF, 0xD8]), app0, com, Buffer.from([0xFF, 0xDA, 0, 2, 0, 0])]);
  const got = await P.deskPhoneLookRead(new Blob([jpg]));
  assert.deepEqual(got, look);
  assert.equal(await P.deskPhoneLookRead(new Blob([Buffer.from([0xFF, 0xD8, 0xFF, 0xDA, 0, 2])])), null);
  const merged = P.deskMergePhoneLook({ b: 10, skb: 50, mk: [{ t: 'p', a: { b: 5 } }] }, look);
  assert.equal(merged.skb, 30); assert.equal(merged.b, 10); assert.equal(merged.mk.length, 2); assert.equal(merged.mk[1].t, 'r');
  console.log('OK: roving phone looks are read from the photo and added to the preset.');
}
