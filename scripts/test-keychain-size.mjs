// Keychain size guard: a standard acrylic photo-strip keychain has a 7.5 x 2.5 cm window (3 x 1 in),
// so the booth prints each strip at 2.5 x 7.5 cm (the code works in mm: 25 x 75). Earlier versions used
// 2.5 x 7.5 INCHES (63.5 x 190.5 mm), a cm / inch mix-up that made every keychain 2.54x too big for the blank.
//
//   node scripts/test-keychain-size.mjs      exit 1 on a problem
//
// What it guards:
//  - the REAL fit code from protected/booth.html (run in a small vm page) packs 25 x 75 mm strips:
//    21 per A4 / Letter / 8R, 3 upright or 5 sideways on 4R
//  - the '2.5x7.5' paper (saved id, kept so existing setups still load) is 25 x 75 mm (2.5 x 7.5 cm) in the
//    booth page, the Print Station overlay list and the desktop print-station list
//  - no site page, guide, mockup or booth text calls the keychain 2.5 x 7.5 in / 63.5 x 190.5 mm again
//  - the labels clients read say cm (2.5 x 7.5 cm), not mm (25 x 75 mm)
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(join(ROOT, rel), 'utf8');
const html = read('protected/booth.html');

// ---- 1. Real keychainFit() from the built booth page ----
const i0 = html.indexOf('const KEY_W_MM');
const i1 = html.indexOf('function keychainMode(', i0);
assert(i0 >= 0 && i1 > i0, 'Could not find the keychain fit code (KEY_W_MM ... keychainMode) in protected/booth.html');
const fitCode = html.slice(i0, i1);

// PAPER table lines: '4x6': { name: '...', w: 101.6, h: 152.4 },
const paper = {};
const pi = html.indexOf('const PAPER = {');
assert(pi >= 0, 'Could not find the PAPER table in protected/booth.html');
const pEnd = html.indexOf('};', pi);
for (const m of html.slice(pi, pEnd).matchAll(/'([^']+)':\s*\{\s*name:\s*'([^']*)',\s*w:\s*([\d.]+),\s*h:\s*([\d.]+)/g)) {
  paper[m[1]] = { name: JSON.parse('"' + m[2].replace(/\\u([0-9a-f]{4})/gi, '\\u$1') + '"'), w: Number(m[3]), h: Number(m[4]) };
}

let stripCount = 1;
const ctx = vm.createContext({
  paperFor: key => paper[key],
  Math
});
vm.runInContext(fitCode, ctx);                              // defines the constants and keychainFit()
ctx.keychainFrames = () => new Array(stripCount).fill(0);   // keychainFit() asks how many strips there are

{
  assert.equal(vm.runInContext('KEY_W_MM', ctx), 25, 'keychain strip width must be 25 mm (2.5 cm)');
  assert.equal(vm.runInContext('KEY_H_MM', ctx), 75, 'keychain strip height must be 75 mm (7.5 cm)');
  const fit = (key, n) => { stripCount = n; return vm.runInContext('keychainFit(' + JSON.stringify(key) + ')', ctx); };

  for (const key of ['A4', 'Letter', '8x10']) {
    const f = fit(key, 10);
    assert(f && !f.rotate && f.cols === 7 && f.rows === 3 && f.per === 21, key + ' should take 7 x 3 = 21 upright, got ' + JSON.stringify(f));
  }
  const r3 = fit('4x6', 3);
  assert(r3 && !r3.rotate && r3.cols === 3 && r3.rows === 1 && r3.per === 3, '4R should take 3 upright for 3 strips, got ' + JSON.stringify(r3));
  const r4 = fit('4x6', 4);
  assert(r4 && r4.rotate && r4.per === 5, '4R should turn 4 strips sideways (5 per page) to save a page, got ' + JSON.stringify(r4));
  const r10 = fit('4x6', 10);
  assert(r10 && r10.rotate && r10.per === 5, '4R: 10 strips need 2 sideways pages, got ' + JSON.stringify(r10));
  console.log('PASS: real keychainFit() packs 2.5 x 7.5 cm strips (A4/Letter/8R 21, 4R 3 upright or 5 sideways)');
}

// ---- 2. The saved paper id keeps its name but is 2.5 x 7.5 cm everywhere ----
{
  assert(paper['2.5x7.5'], "the '2.5x7.5' paper id must stay (it is saved in existing setups)");
  assert.equal(paper['2.5x7.5'].w, 25); assert.equal(paper['2.5x7.5'].h, 75);
  assert(/2\.5\u00d77\.5 cm/.test(paper['2.5x7.5'].name), 'paper name should say 2.5\u00d77.5 cm, got ' + paper['2.5x7.5'].name);
  assert(/\{ id: '2\.5x7\.5', label: 'Keychain 2\.5\\u00d77\.5 cm', widthMm: 25, heightMm: 75, twoUp: false \}/.test(html), 'Print Station overlay keychain size must be 2.5 x 7.5 cm (25 x 75 mm)');
  const lan = read('desktop/lib/lan-print-station.mjs');
  assert(/id: '2\.5x7\.5', label: 'Keychain 2\.5\\u00d77\.5 cm', widthMm: 25, heightMm: 75/.test(lan), 'desktop print-station keychain size must be 2.5 x 7.5 cm (25 x 75 mm)');
  assert(/'2\.5x7\.5': \['Keychain 2\.5\u00d77\.5 cm', 25, 75\]/.test(read('public/print-station/index.html')), 'print-station page keychain size must be 2.5 x 7.5 cm (25 x 75 mm)');
  assert(html.includes('Keychain strips at real size (2.5\u00d77.5 cm)'), 'the Print box switch should say 2.5\u00d77.5 cm');
  console.log("PASS: paper id '2.5x7.5' is 25 x 75 mm in the booth, Print Station overlay, desktop list and print-station page");
}

// ---- 3. No place still calls the keychain 2.5 x 7.5 in / 63.5 x 190.5 mm ----
const files = [
  'protected/booth.html', 'protected/src/booth.src.html', 'desktop/lib/lan-print-station.mjs',
  'public/keychain-guide/index.html', 'docs/keychain-guide/keychain-photobooth-guide.html',
  'public/features/index.html', 'public/downloads/index.html', 'public/about-us/index.html',
  'public/admin.html', 'public/lifetime/index.html', 'public/print-station/index.html', 'public/how-to-360/index.html',
  'docs/360-guide/360-guide.html', 'docs/offline-guide/offline-guide.html', 'scripts/generate-vector-mockups.mjs',
  'public/keychain-guide/img/1-step3-layout-grid.svg', 'public/keychain-guide/img/2-step3-framesheet-panel.svg',
  'public/keychain-guide/img/3-step3-preview-sheet.svg', 'public/keychain-guide/img/4-print-settings-modal.svg',
  'public/keychain-guide/img/5-acrylic-assembly.svg', 'public/keychain-guide/img/6-step3-preview-sheet-4r.svg'
];
{
  const bad = [
    /2\.5\s*(?:\u00d7|x|&times;)\s*7\.5(?!\d)\s*(?:in\b|inch|\u2033|&Prime;|")/i,   // "2.5 x 7.5 in", 2.5x7.5"
    /Keychain 2\.5(?:\u00d7|&times;|\\u00d7)7\.5(?!\s*cm)/,                           // old button / paper labels (no unit)
    /fits 2\.5(?:\u00d7|x)7\.5(?!\s*cm)/,                                             // old "fits 2.5x7.5 keychain" badge (no unit)
    /63\.5[^0-9]{0,12}190\.5/, /190\.5/
  ];
  for (const rel of files) {
    if (!existsSync(join(ROOT, rel))) continue;
    // The guide's unit warning ("... not 2.5 x 7.5 inches") names the old size on purpose.
    const txt = read(rel).replace(/not 2\.5\s*(?:\u00d7|x|&times;)\s*7\.5 inches/gi, '');
    for (const re of bad) assert(!re.test(txt), rel + ' still has the old inch size (' + re + ')');
  }
  console.log('PASS: no booth text, site page, guide or mockup still says 2.5 x 7.5 in / 190.5 mm (' + files.length + ' files checked)');
}

// ---- 4. The labels clients read say cm, not mm ----
{
  // Labels use the multiplication sign (x, &times; or the \u00d7 escape); a plain "25 x 75 mm" in a code
  // comment is fine, so // comments are dropped first.
  const mmLabel = /25\s*(?:\u00d7|&times;|\\u00d7)\s*75\s*mm/i;
  const labelFiles = files;
  for (const rel of labelFiles) {
    if (!existsSync(join(ROOT, rel))) continue;
    const txt = read(rel).replace(/^[ \t]*\/\/.*$/gm, '');
    assert(!mmLabel.test(txt), rel + ' still shows the keychain size in mm (25\u00d775 mm); use 2.5\u00d77.5 cm');
  }
  console.log('PASS: keychain labels say cm (' + labelFiles.length + ' files checked)');
}

// ---- 5. The guide shows the layout for A4 (tab 1) and for 4R (tab 2), on the page and in the printable PDF ----
{
  const guide = read('public/keychain-guide/index.html');
  for (const id of ['tab-a4', 'tab-4r', 'panel-a4', 'panel-4r']) assert(guide.includes('id="' + id + '"'), 'guide page is missing #' + id);
  assert(guide.includes('img/3-step3-preview-sheet.svg') && guide.includes('img/6-step3-preview-sheet-4r.svg'), 'guide page must show both the A4 and the 4R drawing');
  assert(read('docs/keychain-guide/keychain-photobooth-guide.html').includes('img/6-step3-preview-sheet-4r.svg'), 'printable guide must show the 4R drawing too');
  for (const dir of ['docs/keychain-guide/img/', 'public/keychain-guide/img/']) {
    const svg = read(dir + '6-step3-preview-sheet-4r.svg');
    assert(svg.includes('3 per page') && svg.includes('5 per page'), dir + ' 4R drawing must say 3 per page and 5 per page');
    assert(((svg.match(/rotate\(90\)/g) || []).length) === 5, dir + ' 4R drawing must show 5 sideways strips');
  }
  console.log('PASS: guide has an A4 tab and a 4R tab (3 upright, 5 sideways), also in the printable PDF source');
}

console.log('\nAll keychain size checks passed.');
