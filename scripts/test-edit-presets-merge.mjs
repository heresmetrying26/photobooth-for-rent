// Photographer Desk "My presets" and custom frame order: two devices on one licence code never undo each other.
import assert from 'node:assert/strict';
import { mergeEditPresets, cleanEditAdj, mergeFrameOrder } from '../netlify/lib/profiles-merge.mjs';

// Slider values are kept inside their ranges; unknown keys are dropped.
assert.deepEqual(cleanEditAdj({ b: 999, skb: 35, sks: '40', junk: 5, c: 0 }), { b: 60, skb: 35, sks: 40 });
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

console.log('OK: My presets and frame order merge safely across devices.');
