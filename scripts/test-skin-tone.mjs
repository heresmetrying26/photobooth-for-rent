// Skin tone enhance (Photographer Desk > Edit photo): checks which colours count as skin.
// Skin from fair to deep should be picked up; tan rattan / bamboo walls, white, grey, green and blue should not.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
const m = src.match(/function deskSkinWeight\(r, g, b, rng\) \{[\s\S]*?\n      \}/);
if (!m) { console.error('FAIL: deskSkinWeight not found'); process.exit(1); }
const ctx = {};
vm.runInNewContext(m[0] + '\nthis.deskSkinWeight = deskSkinWeight;', ctx);
const w = ctx.deskSkinWeight;

const skin = { 'fair skin': [236, 196, 172], 'light skin': [224, 172, 140], 'morena skin': [198, 140, 104], 'tan skin': [176, 120, 88], 'deep skin': [120, 78, 58], 'flash-lit skin': [240, 205, 185] };
const notSkin = {
  'tan rattan wall': [190, 160, 100], 'bamboo / straw': [205, 180, 120], 'white wall': [240, 240, 236],
  'warm white wall': [235, 224, 210], 'warm white shirt': [238, 228, 215], 'cream bag strap': [226, 214, 194], 'warm beige wall': [215, 198, 178],
  'grey': [128, 128, 128], 'green': [60, 150, 70], 'blue': [50, 90, 200], 'black': [20, 16, 14], 'bright orange': [250, 120, 10]
};
let fail = 0;
for (const [k, c] of Object.entries(skin)) { const v = w(...c); if (v < 0.6) { console.error('FAIL: ' + k + ' ' + c + ' -> ' + v.toFixed(2)); fail++; } }
for (const [k, c] of Object.entries(notSkin)) { const v = w(...c); if (v > 0.15) { console.error('FAIL: ' + k + ' ' + c + ' -> ' + v.toFixed(2)); fail++; } }
// Skin range: wider takes in more (golden-lit skin), narrower drops the edge tones; walls stay out at the default.
const golden = [214, 170, 112];   // skin under warm tungsten light, hue about 34
if (!(w(...golden, 50) > w(...golden, 0) + 0.2)) { console.error('FAIL: wide Skin range should pick up golden-lit skin'); fail++; }
if (!(w(...skin['tan skin'], -50) <= w(...skin['tan skin'], 0))) { console.error('FAIL: narrow Skin range should not add tones'); fail++; }
if (!(w(...notSkin['tan rattan wall'], -50) === 0)) { console.error('FAIL: narrow Skin range must leave rattan alone'); fail++; }
for (const [k, c] of Object.entries(skin)) { if (w(...c, 50) + 1e-9 < w(...c, 0)) { console.error('FAIL: wide range lost ' + k); fail++; } }
if (fail) process.exit(1);
console.log('OK: skin tones picked up, rattan walls and other colours left alone (' + (Object.keys(skin).length + Object.keys(notSkin).length) + ' colours).');
