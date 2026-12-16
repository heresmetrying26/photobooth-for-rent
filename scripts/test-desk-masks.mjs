// Photographer Desk masks (protected/src/ui/desk-masks.js): cleaning, presets keep only person / colour / brightness masks.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../protected/src/ui/desk-masks.js', import.meta.url), 'utf8');
// Client: "no changes with masking". The red overlay (on when a mask is added) hid the change; moving a mask slider must hide it.
{
  const ui = readFileSync(new URL('../protected/src/ui/desk-masks-ui.js', import.meta.url), 'utf8');
  const i = ui.indexOf('function addMaskKeySlider('), j = ui.indexOf('panel.appendChild(adjBox)', i);
  if (i < 0 || j < 0 || !/deskEd\.mShow = false/.test(ui.slice(i, j))) { console.error('FAIL: moving a mask slider must hide the red overlay'); process.exit(1); }
}
const api = new Function('deskEd', src + '\nreturn { deskMaskReusable, deskMaskKindOf, deskMaskQuick, DESK_MASK_QUICK, DESK_MASK_LOCAL_KEYS, deskMaskClean, deskMasksClean, deskAdjNoHandMasks, deskAdjHasHandMasks, deskEdKeepMasks, deskMaskName, deskHealClean, deskHealOne, deskMaskPtClean, deskMaskPtParts, deskMaskIsSkinPt, deskMaskGuidedRefine, deskMaskSkinFeatureGate, deskMaskSubjectFilter };');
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
// New mask sliders (Whites, Temp, Clarity ...) and the mask's strength.
assert.deepEqual(M.deskMaskClean({ t: 'p', a: { tmp: 40, cla: 500, dhz: -20 }, amt: 55.4 }, true), { t: 'p', a: { tmp: 40, cla: 100, dhz: -20 }, amt: 55 });
assert.equal(M.deskMaskClean({ t: 'p', a: { b: 10 }, amt: 100 }, true).amt, undefined);
assert.equal(M.deskMaskClean({ t: 'p', a: { b: 10 }, amt: 0 }, true), null);
// Face skin / body skin / hair / clothes (AI parts).
assert.deepEqual(M.deskMaskClean({ t: 'f', pt: 'h', a: { b: 10 } }, true), { t: 'f', pt: 'h', a: { b: 10 } });
assert.equal(M.deskMaskClean({ t: 'f', pt: 'zz', a: { b: 10 } }, true).pt, 'f');
assert.equal(M.deskMaskName({ t: 'f', pt: 'c' }), 'Clothes');
// Add / Subtract areas: kept apart from a radial mask's own x (its centre); at most 4; hand areas never go in a preset.
const comb = M.deskMaskClean({ t: 'r', x: 0.3, y: 0.4, rx: 0.2, ry: 0.2, f: 0, a: { b: 10 }, pa: [{ o: 's', t: 'f', pt: 'f' }, { o: 'a', t: 'l', x0: 0, y0: 0, x1: 0, y1: 0.5 }, { o: 'q', t: 'zz' }, 1, 2, 3] }, true);
assert.equal(comb.x, 0.3);
assert.deepEqual(comb.pa.map((q) => q.o + q.t), ['sf', 'al']);
assert.equal(M.deskMaskClean({ t: 'p', a: { b: 1 }, pa: Array.from({ length: 9 }, () => ({ t: 'p' })) }, true).pa.length, 4);
const pl = { mk: [{ t: 'p', a: { b: 5 }, pa: [{ o: 's', t: 'b', s: [] }, { o: 'a', t: 'f', pt: 'h' }] }] };
assert.ok(M.deskAdjHasHandMasks(pl));
assert.deepEqual(M.deskAdjNoHandMasks(pl).mk[0].pa, [{ o: 'a', t: 'f', pt: 'h' }]);
// Blemish spots belong to one photo: kept on this photo when a preset is picked, never in a preset.
assert.ok(M.deskAdjHasHandMasks({ hl: [[0.5, 0.5, 0.01]] }));
assert.equal(M.deskAdjNoHandMasks({ hl: [[0.5, 0.5, 0.01]] }), null);
assert.deepEqual(M.deskAdjNoHandMasks({ b: 3, hl: [[0.5, 0.5, 0.01]] }), { b: 3 });
deskEd.adj = { hl: [[0.2, 0.2, 0.01]] };
assert.deepEqual(M.deskEdKeepMasks({ c: 10, hl: [[0.9, 0.9, 0.01]] }).hl, [[0.2, 0.2, 0.01]]);
deskEd.adj = {};
assert.equal(M.deskEdKeepMasks({ c: 10, hl: [[0.9, 0.9, 0.01]] }).hl, undefined);
assert.deepEqual(M.deskHealClean([[2, -1, 1], 'x', [0.5, 0.5, 0.01], [NaN, 0, 0]]), [[1, 0, 0.08], [0.5, 0.5, 0.01]]);
assert.equal(M.deskHealClean(Array.from({ length: 99 }, () => [0.5, 0.5, 0.01])).length, 60);
// Healing: a dark spot on even skin is covered (pixel maths, no browser needed).
{
  const W = 120, H = 120, d = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { d[i * 4] = 210; d[i * 4 + 1] = 160; d[i * 4 + 2] = 140; d[i * 4 + 3] = 255; }
  for (let y = 56; y < 64; y++) for (let x = 56; x < 64; x++) { const i = (y * W + x) * 4; d[i] = 90; d[i + 1] = 40; d[i + 2] = 40; }
  // A tiny stand-in for a canvas context over d.
  const ctx = {};
  ctx.getImageData = (x0, y0, w, h) => { const o = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) o.set(d.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + w) * 4), y * w * 4); return { data: o, w }; };
  ctx.putImageData = (img, x0, y0) => { const w = img.w, h = img.data.length / 4 / w; for (let y = 0; y < h; y++) d.set(img.data.subarray(y * w * 4, (y + 1) * w * 4), ((y0 + y) * W + x0) * 4); };
  M.deskHealOne(ctx, W, H, 60, 60, 7);
  const c = (60 * W + 60) * 4;
  assert.ok(Math.abs(d[c] - 210) < 6 && Math.abs(d[c + 1] - 160) < 6, 'heal covers the spot: ' + d[c] + ',' + d[c + 1]);
}
// Tapping a mask button twice picks the unused one instead of stacking empty masks (client on Mac had 7 "no change yet").
{
  const list = [{ t: 'p', a: { b: 10 } }, { t: 'p', a: {} }, { t: 'p', i: 1, a: {} }, { t: 'f', pt: 'h', a: {} }, { t: 'b', s: [[0.04, 50, 0, 0.1, 0.1]], a: {} }, { t: 'c', col: null, a: {} }];
  assert.equal(M.deskMaskReusable(list, 'p0'), 1);
  assert.equal(M.deskMaskReusable(list, 'p1'), 2);
  assert.equal(M.deskMaskReusable(list, 'fh'), 3);
  assert.equal(M.deskMaskReusable(list, 'ff'), -1);
  assert.equal(M.deskMaskReusable(list, 'b'), -1, 'a painted brush is kept, a new brush is added');
  assert.equal(M.deskMaskReusable(list, 'c'), 5);
  assert.equal(M.deskMaskReusable([{ t: 'p', a: {}, pa: [{ o: 's', t: 'r' }] }], 'p0'), -1);
  assert.equal(M.deskMaskReusable([{ t: 'p', a: { b: 5 } }], 'p0'), -1);
  assert.equal(M.deskMaskKindOf({ t: 'f', pt: 'c' }), 'fc');
  // Quick changes: only real mask sliders, inside their ranges; every kind has some.
  const R = Object.fromEntries(M.DESK_MASK_LOCAL_KEYS.map((k) => [k[0], [k[2], k[3]]]));
  for (const [kind, list2] of Object.entries(M.DESK_MASK_QUICK)) for (const [label, vals] of list2) for (const [k, v] of Object.entries(vals)) {
    assert.ok(R[k] && v >= R[k][0] && v <= R[k][1] && v !== 0, kind + ' ' + label + ' ' + k + '=' + v);
  }
  for (const k of ['p0', 'p1', 'fs', 'ff', 'fk', 'fh', 'fc', 'b', 'r', 'l', 'c', 'y']) assert.ok(M.deskMaskQuick(k.length > 1 ? (k[0] === 'p' ? { t: 'p', i: k[1] === '1' ? 1 : 0 } : { t: 'f', pt: k[1] }) : { t: k }).length >= 2, k);
  // A quick change makes the mask count (not "not used yet").
  assert.ok(M.deskMaskClean({ t: 'f', pt: 'f', a: Object.assign({}, M.DESK_MASK_QUICK.ff[0][1]) }, true));
  assert.ok(M.deskMaskClean({ t: 'f', pt: 's', sub: 1, a: Object.assign({}, M.DESK_MASK_QUICK.fs[0][1]) }, true));
}
// All skin (Face + Neck), multi-part toggles, subject focus, bokeh & skin sliders inside masks.
{
  assert.equal(M.deskMaskPtClean('s'), 's');
  assert.equal(M.deskMaskPtClean('fk'), 's');
  assert.equal(M.deskMaskPtClean('kf'), 's');
  assert.equal(M.deskMaskPtClean('fkh'), 'fkh');
  assert.equal(M.deskMaskPtClean('zz'), 'f');
  assert.deepEqual(M.deskMaskPtParts('s'), ['f', 'k']);
  assert.equal(M.deskMaskName({ t: 'f', pt: 's' }), 'All skin (Face + Neck)');
  assert.equal(M.deskMaskName({ t: 'f', pt: 'fkh' }), 'Skin + Hair');
  assert.ok(M.deskMaskIsSkinPt('s') && M.deskMaskIsSkinPt('f') && M.deskMaskIsSkinPt('k') && !M.deskMaskIsSkinPt('h'));
  const skMask = M.deskMaskClean({ t: 'f', pt: 'fk', sub: 1, a: { skb: 30, ske: 45, sksh: 25, tex: 20 } }, true);
  assert.deepEqual(skMask, { t: 'f', pt: 's', sub: 1, a: { tex: 20, skb: 30, ske: 45, sksh: 25 } });
  const bgBokeh = M.deskMaskClean({ t: 'p', i: 1, a: { blr: 55, dhz: 25 } }, true);
  assert.deepEqual(bgBokeh, { t: 'p', i: 1, a: { dhz: 25, blr: 55 } });
}
// Guided edge refinement snaps blurry AI mask transition to a sharp subject/backdrop luminance boundary (zero halo).
{
  const W = 40, H = 20, lum = new Float32Array(W * H), prob = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    lum[y * W + x] = x < 20 ? 0.35 : 0.95;                           // sharp dark subject on left, bright white wall on right
    prob[y * W + x] = x < 16 ? 1 : x > 24 ? 0 : (24 - x) / 8;        // blurry 8px AI ramp spilling onto white wall
  }
  const ref = M.deskMaskGuidedRefine(prob, lum, W, H, 3, 0.006);
  const inside = ref[10 * W + 18], outside = ref[10 * W + 22];       // 2px inside vs 2px outside the true edge
  assert.ok(inside > 0.85 && outside < 0.15, 'guided filter snaps mask tightly to edge: inside=' + inside.toFixed(2) + ' outside=' + outside.toFixed(2));
}
// Adaptive eye / eyebrow / sclera / lip / non-skin protection works for both fair and deep skin tones.
{
  for (const [label, skinRgb, eyeRgb] of [['fair', [230, 188, 162], [30, 24, 22]], ['deep', [120, 78, 58], [18, 14, 12]]]) {
    const W = 24, H = 24, rgba = new Uint8ClampedArray(W * H * 4), prob = new Float32Array(W * H).fill(1), rawF = new Uint8Array(W * H).fill(240);
    for (let i = 0; i < W * H; i++) { rgba[i * 4] = skinRgb[0]; rgba[i * 4 + 1] = skinRgb[1]; rgba[i * 4 + 2] = skinRgb[2]; rgba[i * 4 + 3] = 255; }
    // Plant dark eye/brow patch, white sclera patch, vivid red lip patch, and blue collar spillover patch
    const paint = (x0, y0, col) => { for (let y = y0; y < y0 + 3; y++) for (let x = x0; x < x0 + 3; x++) { const p = (y * W + x) * 4; rgba[p] = col[0]; rgba[p + 1] = col[1]; rgba[p + 2] = col[2]; } };
    paint(4, 4, eyeRgb); paint(10, 4, [242, 242, 244]); paint(16, 4, [215, 45, 70]); paint(4, 16, [55, 95, 190]);
    const g = M.deskMaskSkinFeatureGate(prob, rgba, rawF, W, H);
    const cheek = g[12 * W + 12], eye = g[5 * W + 5], sclera = g[5 * W + 11], lip = g[5 * W + 17], collar = g[17 * W + 5];
    assert.ok(cheek > 0.85, label + ' cheek skin stays high: ' + cheek.toFixed(2));
    assert.ok(eye < 0.2, label + ' eye/brow protected: ' + eye.toFixed(2));
    assert.ok(sclera < 0.35, label + ' eye white protected: ' + sclera.toFixed(2));
    assert.ok(lip < 0.7, label + ' vivid lip attenuated: ' + lip.toFixed(2));
    assert.ok(collar < 0.15, label + ' blue collar excluded: ' + collar.toFixed(2));
  }
}
// Main-subject filter keeps foreground subject (face + neck + below-sleeve arm) and drops distant bystanders; keeps couples/groups.
{
  const W = 80, H = 80, rawF = new Uint8Array(W * H), rawK = new Uint8Array(W * H);
  const fill = (arr, x0, y0, x1, y1, v) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) arr[y * W + x] = v; };
  fill(rawF, 30, 12, 48, 32, 240);   // big center subject face (19x21 = 399 px)
  fill(rawK, 34, 33, 44, 42, 240);   // connected neck
  fill(rawK, 26, 56, 33, 72, 240);   // main subject's forearm below shirt sleeve
  fill(rawF, 66, 28, 72, 36, 240);   // small distant bystander face on right (7x9 = 63 px < 30% of 399)
  fill(rawK, 66, 37, 72, 46, 240);   // bystander neck/arm
  fill(rawK, 2, 34, 8, 46, 240);     // faceless turned-away bystander on far left
  const sub = M.deskMaskSubjectFilter(rawF, rawK, W, H);
  assert.ok(sub, 'subject filter returned mask');
  assert.ok(sub[22 * W + 39] > 0.9, 'center face kept');
  assert.ok(sub[37 * W + 39] > 0.9, 'connected neck kept');
  assert.ok(sub[64 * W + 29] > 0.85, 'subject forearm kept');
  assert.ok(sub[32 * W + 69] < 0.1, 'small distant bystander dropped: ' + sub[32 * W + 69].toFixed(2));
  assert.ok(sub[40 * W + 5] < 0.1, 'far-left turned-away bystander dropped: ' + sub[40 * W + 5].toFixed(2));
  // Group/couple shot: second equally large foreground face is kept too!
  fill(rawF, 8, 14, 24, 32, 240);
  const grp = M.deskMaskSubjectFilter(rawF, rawK, W, H);
  assert.ok(grp[22 * W + 39] > 0.9 && grp[22 * W + 16] > 0.9, 'both people in a foreground couple/group kept');
}
// Regression: partsPackRaw must never store height in .h (which collides with the 'h' Hair canvas!).
// Regression: proxy resize (840 <-> 680) must never reuse an old-size gCacheP / nrCache canvas (caused 1.235x zoom + mask shift).
{
  const boothSrc = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
  assert.ok(boothSrc.includes('const out = { _raw: raw, _w: mw, _h: mh, _built: {} };'), 'partsPackRaw must use _raw/_w/_h so hair key "h" never overwrites height');
  assert.ok(src.includes('var raw = parts._raw, w = parts._w, h = parts._h;'), 'deskMaskBuildPartCanvas must read _raw/_w/_h');
  assert.ok(boothSrc.includes('gc.cv.width === b.width && gc.cv.height === b.height'), 'gCache / gCacheP must verify cached canvas dimensions match b');
  assert.ok(boothSrc.includes('nc.cv.width === b.width && nc.cv.height === b.height'), 'nrCache must verify cached canvas dimensions match b');
  assert.ok(boothSrc.includes('var oldP = deskEd.pBase;'), 'deskEdProxyBase must allocate fresh canvas when proxy size changes');
  assert.ok(src.includes('hit.M.width === w && hit.M.height === h'), 'deskApplyMasks cache hit must check mask dimensions');
}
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
