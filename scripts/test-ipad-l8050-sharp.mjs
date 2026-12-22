// iPad + Epson L8050 driver job (720 dpi): the 4x6 page is built at 600 dpi and gets the light sharpen; other paths keep their size.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8').replace(/\r/g, '');
const fn = (n) => { const m = new RegExp('\\n      function ' + n + '\\([\\s\\S]*?\\n      \\}\\n').exec(src); assert.ok(m, n); return m[0]; };
const P = { w: 101.6, h: 152.4 };
const base = { IOS_APP: true, low: false, driver: true, sizes: false, quality: 'high', style: '', name: 'EPSON L8050 Series', escpr: true, ipp: false, dpi: 600 };
function env(over) {
  const e = Object.assign({}, base, over), p = { name: e.name, escpr: e.escpr, ipp: e.ipp };
  const win = { __PB: { iosLowRam: e.low }, __PBNet: e.driver ? (e.sizes ? { supportsEscprDriverJob() {}, supportsEscprDriverSizes() { return true; } } : { supportsEscprDriverJob() {} }) : {} };
  const args = {
    IOS_APP: e.IOS_APP, window: win, wifiPrinter: p, isEpsonL8050: (q) => /L8050/.test(q.name), epsonLNetPrinter: () => true,
    l8050HiResAvailable: () => true, wifiOpts: () => ({ quality: e.quality, escprStyle: e.style }),
    isPhotomanSave: () => false, activePrintTargetName: () => e.name, isSelphyName: () => false, isDyeSubPrinter: () => false,
    isInstaxPrinter: () => false, isReceiptPaper: () => false, printSize: '4x6'
  };
  let amount = 0; args.pbSharpenPage = (d, w, h, a) => { amount = a; };
  const run = new Function(...Object.keys(args), fn('iosEscprDriverJob') + fn('iosL8050DriverMode') + fn('iosEscprDriverSizes') + fn('l8050OtherDriverSheet') + fn('l8050DpiFor') + fn('pbPrintOutputSharpen') + 'return { l8050DpiFor, pbPrintOutputSharpen };')(...Object.values(args));
  return { dpi: (paper) => run.l8050DpiFor(paper || P), sharp: () => { run.pbPrintOutputSharpen({ width: 2400, height: 3600, _pbDpi: e.dpi, getContext: () => ({ getImageData: () => ({ data: [] }), putImageData() {} }) }); return amount; } };
}
assert.equal(env({}).dpi(), 600, 'High: 600 dpi');
assert.equal(env({ quality: 'normal' }).dpi(), 600, 'Normal: 600 dpi (was 300)');
assert.equal(env({}).dpi({ w: 152.4, h: 101.6 }), 600, 'landscape too');
assert.equal(env({ quality: 'draft' }).dpi(), 360, 'Draft: 360, as the job');
assert.equal(env({ low: true }).dpi(), 360, '3 GB iPad stays at 360');
assert.equal(env({ style: 'rgb' }).dpi(), 360, 'Simple mode unchanged');
assert.equal(env({ driver: false }).dpi(), 360, 'older iPad apps unchanged');
assert.equal(env({ IOS_APP: false }).dpi(), 360, 'Android unchanged');
assert.equal(env({}).dpi({ w: 127, h: 177.8 }), 0, '5x7 unchanged');
assert.equal(env({ name: 'EPSON L805' }).dpi(), 0, 'other Epsons unchanged');
// Other sheets (2026-12-22): only an iPad app that sends the driver job for them (supportsEscprDriverSizes) gets a bigger page.
const L = { w: 88.9, h: 127 }, X5 = { w: 127, h: 177.8 }, W = { w: 101.6, h: 180.6 }, T = { w: 203.2, h: 254 }, A4 = { w: 210, h: 297 };
assert.equal(env({ sizes: true }).dpi(L), 600, '3.5x5 High: 600 dpi');
assert.equal(env({ sizes: true }).dpi({ w: 127, h: 88.9 }), 600, '3.5x5 landscape too');
assert.equal(env({ sizes: true, quality: 'normal' }).dpi(L), 600, '3.5x5 Normal: 600 dpi');
assert.equal(env({ sizes: true, quality: 'draft' }).dpi(L), 360, '3.5x5 Draft: 360, as the job');
assert.equal(env({ sizes: true, low: true }).dpi(L), 360, '3.5x5 on a 3 GB iPad: 360');
assert.equal(env({ sizes: true }).dpi(X5), 600, '5x7: 600 dpi');
assert.equal(env({ sizes: true }).dpi(W), 600, '4x7 wide: 600 dpi');
assert.equal(env({ sizes: true }).dpi(T), 0, '8x10 stays at 300 dpi (too big for an iPad page at 600)');
assert.equal(env({ sizes: true }).dpi(A4), 0, 'A4 stays at 300 dpi');
assert.equal(env({ sizes: true }).dpi({ w: 152.4, h: 203.2 }), 0, '6x8 is not an L8050 sheet: unchanged');
assert.equal(env({ sizes: true, style: 'rgb' }).dpi(L), 0, '3.5x5 in Simple mode: unchanged');
assert.equal(env({ sizes: false }).dpi(L), 0, 'an iPad app without supportsEscprDriverSizes: 3.5x5 unchanged');
assert.equal(env({ sizes: true, driver: false }).dpi(L), 0, 'no driver job at all: unchanged');
assert.equal(env({ sizes: true, IOS_APP: false }).dpi(L), 0, 'Android: unchanged');
assert.equal(env({ sizes: true, name: 'EPSON L805' }).dpi(L), 0, 'other Epsons: unchanged');
assert.equal(env({ sizes: true }).dpi(), 600, '4x6 is the same with the new flag');
assert.equal(env({}).sharp(), 0.3, 'light sharpen on the 600 dpi page');
assert.equal(env({ dpi: 360 }).sharp(), 0, 'not on a 360 dpi page');
assert.equal(env({ IOS_APP: false }).sharp(), 0, 'Android not sharpened');
console.log('PASS: iPad L8050 page at 600 dpi with a light sharpen; other printers, modes and devices unchanged (29 checks)');
