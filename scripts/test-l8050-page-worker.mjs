// Windows laptop app, Epson L8050: the page is sharpened, coloured and made a PNG in a worker (printer/page-worker.js), so a print does not
// hold up the next guest. Run: node scripts/test-l8050-page-worker.mjs
// Runs the real worker source and the on-the-spot way on the same pixels (they must match byte for byte), then a worker that fails or is
// missing (the page is finished on the spot), and which pages are left for later at all.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL('../protected/' + p, import.meta.url), 'utf8');
const src = read('src/booth.src.html'), pq = read('src/camera/photo-quality.js'), natural = read('src/printer/natural-colour.js'), page = read('src/printer/page-worker.js'), sharpen = read('src/printer/print-sharpen.js');
const grab = (text, name) => { const i = text.indexOf('function ' + name + '('), ind = text.slice(text.lastIndexOf('\n', i) + 1, i), e = text.indexOf('\n' + ind + '}', i); assert.ok(i > 0 && e > i, name); return text.slice(i, e + ind.length + 2); };
const W = 90, H = 70;
const photo = () => { const d = new Uint8ClampedArray(W * H * 4); let r = 7; for (let i = 0; i < d.length; i++) { r = (r * 1103515245 + 12345) % 2147483648; d[i] = i % 4 === 3 ? 255 : 90 + 80 * Math.sin(i / 37) + (r % 40); } return d; };

function booth({ worker = 'ok', adj = null, sharp = 'normal', level = 'off', flags = {} } = {}) {
  const log = { made: 0 };
  const box = {
    Uint8ClampedArray, Uint8Array, Uint16Array, Float32Array, Math, Object, Array, Map, Promise, String, Number, console, setTimeout, clearTimeout, isFinite, URL: { createObjectURL: (b) => b.text }, Blob: class { constructor(p) { this.text = p.join(''); } },
    DESKTOP: true, LAPTOP_PRINT: true, helperOn: true, useStation: () => false, lanStationActive: () => false, printPrefs: { printSharp: sharp, sharpLevel: level }, printSize: '4x6', isReceiptPaper: () => false, isInstaxPrinter: () => false, activePrintTargetName: () => 'EPSON L8050 Series', colorAdj: adj || {}, hasColorAdj: () => !!adj,
    OffscreenCanvas: class { }, ...flags
  };
  box.OffscreenCanvas.prototype.convertToBlob = () => { };
  box.Worker = worker === 'none' ? undefined : class {
    constructor(code) {
      log.made++;
      const self = { Uint8ClampedArray, Uint8Array, Uint16Array, Float32Array, Math, Object, Array, String, Number, isFinite, ImageData: class { constructor(d, w, h) { if (!(w > 0)) throw new RangeError('size'); this.data = d; this.width = w; this.height = h; } }, FileReaderSync: class { readAsDataURL(b) { return 'data:image/png;base64,' + Buffer.from(b).toString('base64'); } } };
      self.self = self;
      self.OffscreenCanvas = class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return { putImageData: (id) => { this.px = id.data; } }; } convertToBlob() { return Promise.resolve(this.px); } };
      self.postMessage = (m) => setTimeout(() => this.onmessage && this.onmessage({ data: m }), 0);
      vm.createContext(self); vm.runInContext(code, self); this.scope = self;
    }
    postMessage(m) { if (worker === 'throws') throw new Error('no'); if (worker === 'crashes') { setTimeout(() => this.onerror(), 0); return; } if (worker === 'error') m = Object.assign({}, m, { w: -1 }); this.scope.onmessage({ data: m }); }
    terminate() { log.stopped = true; }
  };
  vm.createContext(box);
  vm.runInContext(/const PRINT600_AMT[^\n]*/.exec(pq)[0].replace('const', 'var') + '\n' + grab(pq, 'pbSharpenPage600') + '\n' + natural.replace("typeof window !== 'undefined' ? window : null", 'this') + '\n' + grab(src, 'cleanPrintSharp') + grab(src, 'printSharpAmount') + sharpen + page, box);
  return { box, log };
}
const sheet = (extra) => { const d = photo(); return Object.assign({ width: W, height: H, _pbWinL8050: true, px: d, getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(d) }), putImageData: (id) => { d.set(id.data); } }) }, extra); };
const vivid = { brightness: 12, green: -9, sat: 35, contrast: 30, engine: 'natural' };
const bytes = (url) => Buffer.from(url.split(',')[1], 'base64');

for (const [name, opt] of [['Normal', {}], ['Extra + Vivid', { sharp: 'extra', adj: vivid }], ['Soft', { sharp: 'soft' }], ['Sharpen before printing: Medium', { level: 'medium' }], ['Sharpen before printing: High + Vivid', { level: 'high', adj: vivid }]]) {
  const now = booth(opt), a = sheet(); now.box.pbLaterOn = 1; assert.equal(now.box.pbLeaveForLater(a), true); now.box.pbFinishPageNow(a);
  assert.ok(!Buffer.from(a.px).equals(Buffer.from(photo())), name + ': the page is changed'); assert.equal(a._pbLater, null, 'and only once');
  const w = booth(opt), b = sheet(); w.box.pbPagesForHelper(() => w.box.pbLeaveForLater(b));
  assert.ok(Buffer.from(b.px).equals(Buffer.from(photo())), name + ': nothing is done on the screen\'s thread');
  const url = await w.box.pbPageUrl(b);
  assert.ok(bytes(url).equals(Buffer.from(a.px)), name + ': the worker makes exactly the same picture');
  assert.ok(bytes(await w.box.pbPageUrl(b)).equals(Buffer.from(a.px)), name + ': a second printer or copy gets the same page');
  for (const worker of ['error', 'throws', 'crashes']) {
    const f = booth({ ...opt, worker }), c = sheet(); f.box.pbPagesForHelper(() => f.box.pbLeaveForLater(c));
    assert.ok(await f.box.pbPageUrl(c) === '', name + ', worker ' + worker + ': the caller encodes the page'); assert.ok(Buffer.from(c.px).equals(Buffer.from(a.px)), name + ', worker ' + worker + ': finished on the spot, same picture');
  }
}
// "Sharpen before printing" takes the place of Print sharpness: Soft or Extra makes no difference then, and it is stronger.
{ const px = (opt) => { const n = booth(opt), a = sheet(); n.box.pbLaterOn = 1; n.box.pbLeaveForLater(a); n.box.pbFinishPageNow(a); return Buffer.from(a.px); };
  assert.ok(px({ level: 'medium', sharp: 'soft' }).equals(px({ level: 'medium', sharp: 'extra' })) && !px({ level: 'medium' }).equals(px({}))); }
// The settings are the ones in force when the page was built, not when it is sent.
{ const w = booth({ adj: vivid }), c = sheet(), same = booth({ adj: vivid }), d = sheet(); w.box.pbPagesForHelper(() => w.box.pbLeaveForLater(c)); w.box.colorAdj = {}; w.box.printPrefs = { printSharp: 'extra' };
  same.box.pbLaterOn = 1; same.box.pbLeaveForLater(d); same.box.pbFinishPageNow(d); assert.ok(bytes(await w.box.pbPageUrl(c)).equals(Buffer.from(d.px)), 'settings copied at build time'); }
// Not left for later: the preview (no pbPagesForHelper), other printers, tablets, a print station, the old colour formula, no worker.
const left = (o, c = sheet()) => { const w = booth(o); return w.box.pbPagesForHelper(() => w.box.pbLeaveForLater(c)); };
assert.equal(left({}), true); assert.equal(booth().box.pbLeaveForLater(sheet()), false, 'preview');
assert.equal(left({}, sheet({ _pbWinL8050: false })), false); assert.equal(left({ worker: 'none' }), false); assert.equal(left({ adj: { green: -18, engine: 'classic' } }), false);
for (const flags of [{ DESKTOP: false }, { LAPTOP_PRINT: false }, { helperOn: false }, { useStation: () => true }, { lanStationActive: () => true }]) assert.equal(left({ flags }), false, JSON.stringify(Object.keys(flags)));
{ const w = booth(); assert.throws(() => w.box.pbPagesForHelper(() => { throw new Error('x'); })); assert.equal(w.box.pbLaterOn, 0, 'switched off again after an error'); }
// Wiring
assert.equal((src.match(/pbPagesForHelper\(/g) || []).length, 2, 'the live print and the reprint');
assert.ok(/if \(typeof pbLeaveForLater === 'function' && pbLeaveForLater\(c\)\) return c;/.test(grab(src, 'printAdjust')) && /await pbPageUrl\(c\)/.test(src) && /pages\.forEach\(pbFinishPageNow\)/.test(src));
assert.ok(/if \(LAPTOP_PRINT \|\| lanStationActive\(\)\) \{\s*\/\/ Desktop & Laptop Print Station never fall back/.test(src), 'on the laptop app a page never leaves by another way than printViaHelper');
assert.ok(read('booth.html').includes('function pbPageWorker('), 'generated page is up to date');
console.log('PASS: Windows L8050 pages are finished in a worker, byte for byte the same, with the on-the-spot way behind it');
