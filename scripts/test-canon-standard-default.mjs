// Canon inkjets (PIXMA, G-series ink tank, MAXIFY) print at the driver's Standard quality unless the operator picks one; every other
// printer keeps Best. A SELPHY is a dye-sub and is not touched. Also: Safe Graphics (Windows default) drops the blur behind panels.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { SAFE_GFX_CSS } from '../desktop/lib/stability.mjs';

const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
const grab = (name) => {
  const start = src.indexOf('      function ' + name + '(');
  assert.ok(start >= 0, name + ' not found');
  const end = src.indexOf('\n      }\n', start);
  const oneLine = src.indexOf('\n', start);
  const body = src.slice(start, oneLine).trim().endsWith('}') ? src.slice(start, oneLine) : src.slice(start, end + 8);
  return body;
};
const code = ['canonInkjetName', 'defaultHelperQuality', 'shownHelperQuality'].map(grab).join('\n');
const fns = new Function(code + '\nreturn { canonInkjetName, defaultHelperQuality, shownHelperQuality };')();

for (const n of ['Canon G500 series', 'Canon G570 series', 'Canon G3010 series', 'Canon PIXMA TS3370', 'Canon MAXIFY GX6070', 'Canon TS200 series']) {
  assert.equal(fns.shownHelperQuality('best', false, n), 'normal', n + ': never picked -> Standard');
  assert.equal(fns.shownHelperQuality('best', true, n), 'best', n + ': operator picked Best -> Best');
  assert.equal(fns.shownHelperQuality('draft', false, n), 'draft', n + ': Draft stays Draft');
}
for (const n of ['Canon SELPHY CP1500', 'Canon CP1300', 'EPSON L8050 Series', 'EPSON L3210 Series', 'DS-RX1', 'HiTi P525L', '']) {
  assert.equal(fns.shownHelperQuality('best', false, n), 'best', n + ': keeps Best');
}
assert.equal(fns.shownHelperQuality(undefined, false, 'EPSON L805 Series'), 'best');

// Every place that saves or loads the print settings carries the "picked" flag, or a reload would forget the operator's Best.
for (const needle of ['pqSet: !!o.pqSet', 'pqSet: !!p.pqSet', 'pqSet: !!printPrefs.pqSet', 'printPrefs.pqSet = !!o.pqSet', 'p1Save({ printerQuality: b.dataset.pq, pqSet: true })', "printerQuality: v, pqSet: true"]) {
  assert.ok(src.includes(needle), 'missing: ' + needle);
}

assert.match(SAFE_GFX_CSS, /backdrop-filter:none!important/);
const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8');
assert.match(main, /insertCSS\(SAFE_GFX_CSS, \{ cssOrigin: 'user' \}\)/);
assert.match(main, /if \(gfxCfg\.disableHardwareAcceleration\) \{\s*\/\/ No blur/);

console.log('OK: Canon inkjets default to Standard, other printers keep Best, Safe Graphics drops panel blur');
