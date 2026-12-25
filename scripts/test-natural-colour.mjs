// Natural print colour (Lightness & Colour Correction, "Natural colour" switch).
//
//   node scripts/test-natural-colour.mjs      exit 1 on a problem
//
// What it guards:
//  1. Saved settings from before the switch keep the old formula (no client's prints change on update); empty ones start natural.
//  2. Black and paper white never move, and a backdrop colour (teal curtain) moves far less than skin for the same balance.
//  3. Face brightness / Skin warmth / Skin hue change skin only.
//  5. Contrast keeps black, middle grey and paper white; a colour look (Vivid ...) keeps the printer's own correction and faces natural.
//  4. The booth page applies it in printAdjust, and the tablet copies of the page carry it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const nc = require('../protected/src/printer/natural-colour.js');
let n = 0;
const ok = (c, m) => { assert(c, m); n++; };
const run = (rgb, a) => { const d = new Uint8ClampedArray([...rgb, 255]); nc.pbNaturalColour(d, a); return [d[0], d[1], d[2]]; };
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

// 1. Which formula
ok(nc.pbAdjEngine({ green: -18 }) === 'classic', 'old saved values keep the old formula');
ok(nc.pbAdjEngine({}) === 'natural' && nc.pbAdjEngine(null) === 'natural', 'empty settings start natural');
ok(nc.pbAdjEngine({ green: -18, engine: 'natural' }) === 'natural', 'switched-on setting is natural');
ok(nc.pbAdjEngine({ engine: 'classic' }) === 'classic', 'switched-off setting stays classic');

// 2. End points and backdrop protection (the L8050 client's values)
const client = { brightness: 5, red: 3, green: -18, blue: 7, hue: 0, sat: -5, engine: 'natural' };
ok(dist(run([0, 0, 0], client), [0, 0, 0]) <= 1, 'black stays black');
ok(dist(run([255, 255, 255], client), [255, 255, 255]) <= 1, 'paper white stays white');
const teal = [40, 140, 145], skin = [200, 150, 120];
const tealMove = dist(run(teal, client), teal), skinMove = dist(run(skin, client), skin);
ok(tealMove * 2.5 < skinMove, `teal backdrop moves far less than skin (${tealMove.toFixed(1)} vs ${skinMove.toFixed(1)})`);
const tealOut = run(teal, client);
ok(tealOut[1] >= tealOut[2] - 15, 'teal curtain does not turn blue: ' + tealOut);
const shirt = run([235, 238, 232], client);
ok(Math.max(...shirt) - Math.min(...shirt) <= 12, 'white shirt stays near neutral: ' + shirt);
ok(run(skin, client)[1] < skin[1], 'Green -18 still takes green out of skin');

// 3. Skin-only sliders
for (const k of ['face', 'warm', 'hue']) {
  const a = { engine: 'natural', [k]: 40 };
  ok(dist(run(teal, a), teal) <= 1, k + ' leaves the teal backdrop alone');
  ok(dist(run([235, 238, 232], a), [235, 238, 232]) <= 1, k + ' leaves a white shirt alone');
  ok(dist(run(skin, a), skin) >= 4, k + ' changes skin');
}
ok(run(skin, { engine: 'natural', face: 30 })[0] > skin[0] && run(skin, { engine: 'natural', face: 30 })[1] > skin[1], 'Face brightness lifts skin');

// Vibrance: + boosts a dull colour more than a strong one
const dull = [120, 140, 130], strong = [40, 140, 145];
const dv = dist(run(dull, { engine: 'natural', sat: 40 }), dull) / dist(dull, [131, 131, 131]);
const sv = dist(run(strong, { engine: 'natural', sat: 40 }), strong) / dist(strong, [107, 107, 107]);
ok(dv > sv, 'Saturation + is vibrance');

// 4. Wiring
const src = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
ok(src.includes('/*@include printer/natural-colour.js*/'), 'booth source includes the engine');
ok(/function printAdjust\(c\)[\s\S]{0,900}pbAdjEngine\(colorAdj\) === 'natural'[\s\S]{0,120}pbNaturalColour\(d, colorAdj\)/.test(html), 'printAdjust uses the engine');
for (const f of [['android', 'app', 'src', 'main', 'assets', 'booth.html'], ['ios', 'photobooth4u', 'booth.html']]) {
  ok(readFileSync(join(ROOT, ...f), 'utf8').includes('function pbNaturalColour('), f.join('/') + ' carries the engine (run npm run build)');
}
ok(html.includes('id="btnColorTest"') && html.includes('function colorTestSheet('), 'colour test print is in the page');

// 5. Contrast and the one-tap colour looks
const C = { engine: 'natural', contrast: 60 };
for (const v of [0, 128, 255]) ok(dist(run([v, v, v], C), [v, v, v]) <= 2, 'contrast leaves level ' + v + ' alone');
ok(run([90, 90, 90], C)[0] < 86 && run([170, 170, 170], C)[0] > 174, 'contrast + deepens shadows and lifts lights');
ok(run([90, 90, 90], { engine: 'natural', contrast: -60 })[0] > 94, 'contrast - softens');
let last = -1; for (let v = 0; v < 256; v++) { const o = run([v, v, v], { engine: 'natural', contrast: 100 })[0]; ok(o >= last, 'full contrast never reverses tones'); last = o; }
const grab = (name) => { const i = src.indexOf('function ' + name + '('), ind = src.slice(src.lastIndexOf('\n', i) + 1, i), e = src.indexOf('\n' + ind + '}', i); assert(i > 0, name); return src.slice(i, e + ind.length + 2); };
const looksSrc = src.slice(src.indexOf('function colorLooks()'), src.indexOf(']; }', src.indexOf('function colorLooks()')) + 4);
const L = new Function('pbAdjEngine', looksSrc + grab('zeroAdj') + grab('colorLookOf') + grab('withColorLook') + 'return { colorLooks, colorLookOf, withColorLook, zeroAdj };')(nc.pbAdjEngine);
const own = { brightness: 12, red: 3, green: -9, blue: 4, hue: -5, face: 10, engine: 'natural' };
for (const l of L.colorLooks()) {
  const a = L.withColorLook(own, l.k);
  for (const k of ['brightness', 'red', 'green', 'blue', 'hue', 'face']) ok(a[k] === own[k], l.n + ' keeps the printer\'s own ' + k);
  ok(L.colorLookOf(a) === l.k, l.n + ' shows as picked');
}
ok(L.colorLookOf(L.zeroAdj()) === 'natural' && L.colorLookOf({ sat: 7, engine: 'natural' }) === '' && L.colorLookOf({ green: -18 }) === '', 'Natural is the default; own values and the old formula are not a look');
const chroma = (c) => Math.max(...c) - Math.min(...c), vivid = L.withColorLook({}, 'vivid'), flower = [200, 120, 150];
ok(chroma(run(flower, vivid)) > chroma(flower) * 1.12, 'Vivid makes a flower clearly more colourful');
ok(chroma(run(skin, vivid)) < chroma(skin) * 1.12, 'Vivid leaves skin close to natural: ' + run(skin, vivid));
ok(dist(run([250, 250, 250], vivid), [250, 250, 250]) <= 3, 'Vivid keeps paper white');
for (const f of ['zeroAdj', 'adjIsSet', 'adjSummary', 'colorOfPrinter', 'saveColorForPrinter', 'printerDiffersFromP1', 'hasColorAdj', 'updateColorAdjUI']) ok(grab(f).includes('contrast'), f + ' knows contrast');

console.log(n + ' checks passed');
