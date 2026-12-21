// Windows laptop app, Epson L8050 through its Windows driver queue (2026-12-20): the 4x6 page is built at 600 dpi (not 300),
// goes to the helper as lossless PNG and gets a light sharpen. Reads the booth source and runs the decision function.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
const gen = readFileSync(new URL('../protected/booth.html', import.meta.url), 'utf8');

const m = /function winL8050DpiFor\(paper, printerName\) \{[\s\S]*?\n      \}\n/.exec(src);
assert.ok(m, 'winL8050DpiFor is in booth.src.html');
const run = (ctx) => vm.runInNewContext(m[0] + '\nwinL8050DpiFor(paper, name)', Object.assign({
  DESKTOP: true, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron' },
  isEpsonL8050: (p) => /(?:^|[^A-Za-z0-9])L8050(?![0-9])/i.test(String((p && p.name) || '')),
  lanStationActive: () => false,
}, ctx));
const p4x6 = { w: 101.6, h: 152.4 };

assert.equal(run({ paper: p4x6, name: 'EPSON L8050 Series' }), 600, 'Windows app, L8050 driver queue, 4x6: 600 dpi');
assert.equal(run({ paper: { w: 152.4, h: 101.6 }, name: 'EPSON L8050 Series' }), 600, 'landscape 4x6 too');
assert.equal(run({ paper: p4x6, name: 'EPSON L3210 Series' }), 0, 'other printers unchanged');
assert.equal(run({ paper: p4x6, name: 'DNP DP-QW410' }), 0, 'dye-sub unchanged');
assert.equal(run({ paper: { w: 127, h: 177.8 }, name: 'EPSON L8050 Series' }), 0, '5x7 unchanged');
assert.equal(run({ paper: { w: 80, h: 200, receipt: true }, name: 'EPSON L8050 Series' }), 0, 'receipt unchanged');
assert.equal(run({ paper: p4x6, name: '' }), 0, 'no printer name');
assert.equal(run({ paper: p4x6, name: 'EPSON L8050 Series', DESKTOP: false }), 0, 'website / tablets unchanged');
assert.equal(run({ paper: p4x6, name: 'EPSON L8050 Series', navigator: { userAgent: 'Macintosh; Intel Mac OS X' } }), 0, 'Mac unchanged');
assert.equal(run({ paper: p4x6, name: 'EPSON L8050 Series', lanStationActive: () => true }), 0, 'Print Station over Wi-Fi unchanged');

assert.ok(/winL8050Dpi = \(!useFastPoster && !_wpDirect && typeof winL8050DpiFor === 'function'\) \? winL8050DpiFor\(sheetPaper, _hp2x6\) : 0/.test(src), 'only the driver-queue path (not a direct USB / Wi-Fi printer)');
assert.ok(/winL8050Dpi \|\| canonDpiFor\(sheetPaper\) \|\| l8050DpiFor\(sheetPaper\) \|\| l3210DpiFor\(sheetPaper\) \|\| PRINT_DPI/.test(src), 'the existing dpi chain is untouched');
assert.ok(/\(c && c\._pbWinL8050\) \? c\.toDataURL\('image\/png'\) : \(\(paper\.receipt \|\| selphyLossless \|\| dyeSubLossless\) \? c\.toDataURL\('image\/png'\)/.test(src), 'sent as PNG');
assert.ok(/var isWinL8050 = !!c\._pbWinL8050 \|\| /.test(src) && /isDyeSub \? 0\.25 : 0\.3/.test(src), 'light sharpen: dye-sub stays 0.25, L8050 0.3');
for (const k of ['winL8050DpiFor', '_pbWinL8050']) assert.ok(gen.includes(k), k + ' is in the generated protected/booth.html (run npm run build)');
console.log('PASS: Windows L8050 page at 600 dpi, PNG, light sharpen; other printers and platforms unchanged');
