// Photographer Desk "My presets" and custom frame order: two devices on one licence code never undo each other.
import assert from 'node:assert/strict';
import { mergeEditPresets, cleanEditAdj, mergeFrameOrder } from '../netlify/lib/profiles-merge.mjs';

// Slider values are kept inside their ranges; unknown keys are dropped.
assert.deepEqual(cleanEditAdj({ b: 999, skb: 35, sks: '40', junk: 5, c: 0 }), { b: 60, skb: 35, sks: 40 });
// Masks: Person / Colour / Brightness are kept (cleaned); hand-drawn Brush / Radial / Linear masks never ride in a preset.
assert.deepEqual(cleanEditAdj({ b: 5, mk: [
  { t: 'p', i: 1, a: { b: -30, junk: 4 } },
  { t: 'r', x: 0.5, y: 0.5, rx: 0.2, ry: 0.2, a: { b: 20 } },
  { t: 'c', col: [300, 20, 40], tol: 40, a: { s: 30 } },
  { t: 'y', lo: 90, hi: 40, a: { hi: -50 } },
  { t: 'p', a: {} },
] }), { b: 5, mk: [{ t: 'p', i: 1, a: { b: -30 } }, { t: 'c', a: { s: 30 }, col: [255, 20, 40], tol: 40 }, { t: 'y', a: { hi: -50 }, lo: 40, hi: 90 }] });
// Lightroom-style skin keys are kept too (a darker Skin luminance is allowed).
assert.deepEqual(cleanEditAdj({ skr: 80, skh: -20, sksa: -150, skb: -70, skc: 30, skrd: 45 }), { skr: 50, skh: -20, sksa: -100, skb: -50, skc: 30, skrd: 45 });

const p1 = { id: 'pAAAAAAA1', name: 'Wedding warm', savedAt: 100, adj: { w: 20 } };
const p2 = { id: 'pBBBBBBB2', name: 'Bright skin', savedAt: 200, adj: { skb: 40 } };
// Laptop A has p1, laptop B adds p2: both kept.
let m = mergeEditPresets([p1], {}, [p2], {});
assert.equal(m.presets.length, 2);
// B renames p1 later: newer save wins.
m = mergeEditPresets(m.presets, m.deleted, [{ ...p1, name: 'Wedding gold', savedAt: 300 }], {});
assert.equal(m.presets.find((p) => p.id === p1.id).name, 'Wedding gold');
// A deletes p2: a delete beats the older save, and an old device sending p2 again does not bring it back.
m = mergeEditPresets(m.presets, m.deleted, [], { [p2.id]: 400 });
assert.ok(!m.presets.find((p) => p.id === p2.id));
m = mergeEditPresets(m.presets, m.deleted, [p2], {});
assert.ok(!m.presets.find((p) => p.id === p2.id));
// An empty device never wipes the list.
m = mergeEditPresets(m.presets, m.deleted, [], {});
assert.equal(m.presets.length, 1);
// Bad ids and empty names are refused.
m = mergeEditPresets([], {}, [{ id: 'x', name: 'Bad', adj: {} }, { id: 'pCCCCCCC3', name: '  ', adj: {} }], {});
assert.equal(m.presets.length, 0);

// Frame order: the newer save wins as a whole; bad ids are dropped.
const o = mergeFrameOrder({ on: true, ids: ['aAAAAAAAA1', 'aBBBBBBBB2'], savedAt: 10 }, { on: false, ids: ['bad'], savedAt: 5 });
assert.deepEqual(o, { on: true, ids: ['aAAAAAAAA1', 'aBBBBBBBB2'], savedAt: 10 });
assert.deepEqual(mergeFrameOrder(null, { on: true, ids: ['aAAAAAAAA1', 'aAAAAAAAA1'], savedAt: 1 }).ids, ['aAAAAAAAA1']);

// Masks in presets: new sliders, strength, AI parts (All skin 's', multi-part, subject focus, bokeh, skin sliders) and Add / Subtract areas survive; hand-drawn areas never do.
{
  const out = cleanEditAdj({ tex: 22, ske: 40, sksh: 30, skm: 1, mk: [
    { t: 'f', pt: 'h', a: { vib: 30, tmp: 999 }, amt: 40, pa: [{ o: 's', t: 'f', pt: 'f' }, { o: 'a', t: 'r', x: 0.5 }, { o: 'a', t: 'c', col: [1, 2, 3] }] },
    { t: 'f', pt: 'fk', sub: 1, a: { skb: 28, ske: 35, sks: 30, tex: -10 } },
    { t: 'p', i: 1, a: { blr: 50, dhz: 24 } },
    { t: 'f', pt: 'h', a: { b: 5 }, amt: 0 },
    { t: 'r', x: 0.5, a: { b: 5 } },
  ], hl: [[0.5, 0.5, 0.01]] });
  assert.deepEqual(out, {
    tex: 22, ske: 40, sksh: 30, skm: 1,
    mk: [
      { t: 'f', pt: 'h', a: { tmp: 100, vib: 30 }, amt: 40, pa: [{ t: 'f', pt: 'f', o: 's' }, { t: 'c', col: [1, 2, 3], tol: 30, o: 'a' }] },
      { t: 'f', pt: 's', sub: 1, a: { tex: -10, skb: 28, sks: 30, ske: 35 } },
      { t: 'p', i: 1, a: { dhz: 24, blr: 50 } },
    ]
  });
}
console.log('OK: My presets and frame order merge safely across devices.');
