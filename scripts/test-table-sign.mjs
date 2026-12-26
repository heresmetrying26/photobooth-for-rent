// The printable table signs (protected/src/ui/table-sign.js): no photobooth4u logo, "My logo" only when picked, and the preview
// is made from the same drawing as the download.
// Runs the real part file in a vm sandbox with a stand-in canvas:   node scripts/test-table-sign.mjs   (exit 1 on a problem)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const PART = rd('protected/src/ui/table-sign.js'), SRC = rd('protected/src/booth.src.html'), BUILT = rd('protected/booth.html');
const ID = 'aBCDEFGHJKLMNPQRSTU', WEL = 'aZYXWVUTSRQPNMLKJHG';

function env({ pale = false, brandLogo = '' } = {}) {
  const log = [], saved = [], toasts = [];
  const canvas = () => {
    const cv = { width: 0, height: 0, toDataURL: () => 'data:image/png;base64,AAAA' };
    const ctx = new Proxy({ canvas: cv }, {
      get(t, k) {
        if (k in t) return t[k];
        return (...a) => {
          log.push([k, ...a]);
          if (k === 'measureText') return { width: String(a[0]).length * 20 };
          if (k === 'getImageData') {      // a logo in the middle half of a see-through picture
            const w = a[2], h = a[3], d = new Uint8ClampedArray(w * h * 4);
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x >= w / 4 && x < w * 3 / 4 && y >= h / 4 && y < h * 3 / 4) d.set(pale ? [255, 255, 255, 255] : [30, 60, 140, 255], (y * w + x) * 4);
            return { data: d };
          }
        };
      },
      set(t, k, v) { t[k] = v; return true; },
    });
    cv.getContext = () => ctx; return cv;
  };
  const img = { naturalWidth: 800, naturalHeight: 400, isLogo: true };
  const sb = {
    console, Math, JSON, Object, Array, Number, String, Promise, isFinite, clearTimeout() { }, setTimeout() { return 1; }, Uint8ClampedArray,
    document: { createElement: canvas, getElementById: () => null, querySelectorAll: () => [], addEventListener() { }, fonts: { ready: Promise.resolve() } },
    window: { innerWidth: 1280, innerHeight: 800 },
    qrcode: () => ({ addData(t) { sb.qrText = t; }, make() { }, getModuleCount: () => 29, isDark: () => true }),
    wifiInfo: () => sb.wifi, wifiQrText: (w) => 'WIFI:' + w.ssid, wifi: { ssid: 'BOOTH', pass: '12345678' },
    currentFolderLink: 'https://example.com/g/abc', labelInput: { value: 'Merry Christmas' },
    ASSETS: { [ID]: { url: 'data:x', img }, [WEL]: { url: 'data:y', img } }, assetImg: (id) => sb.ASSETS[id] && sb.ASSETS[id].img, ensureAssets: async () => { },
    brandId: () => brandLogo || null, pbReleaseCanvas() { }, showToast: (m) => toasts.push(m), scheduleSetupSave() { },
    saveSignPng: async (c, base, name, title) => { saved.push({ w: c.width, h: c.height, base, name, title }); },
  };
  vm.createContext(sb); vm.runInContext(PART, sb);
  return { sb, log, saved, toasts, texts: () => log.filter((l) => l[0] === 'fillText').map((l) => l[1]), logos: () => log.filter((l) => l[0] === 'drawImage' && l[1].isLogo && l.length > 7) };
}
let n = 0; const test = async (name, fn) => { try { await fn(); n++; console.log('PASS:', name); } catch (e) { console.error('FAIL:', name + ' - ' + (e && e.stack || e)); process.exitCode = 1; } };

for (const kind of ['wifi', 'photos']) await test(kind + ': no logo at all by default', async () => {
  const e = env({ brandLogo: WEL }); await e.sb.downloadSign(kind);
  assert.equal(e.log.filter((l) => l[0] === 'drawImage').length, 0);
  assert.equal(e.saved.length, 1); assert.deepEqual([e.saved[0].w, e.saved[0].h], [1748, 2480]);
  assert.ok(e.texts().includes('Merry Christmas')); assert.ok(!e.texts().some((t) => /photobooth4?u?$/i.test(t)));
});
await test('My logo: drawn once, inside the card, without its empty border', async () => {
  const e = env(); e.sb.signLogo = { on: true, id: ID }; await e.sb.downloadSign('wifi');
  assert.equal(e.logos().length, 1);
  const [, , sx, sy, sw, sh, x, y, w, h] = e.logos()[0];
  assert.ok(sx > 150 && sy > 75 && sw < 450 && sh < 230, 'cropped to the logo');
  assert.ok(x >= 110 && x + w <= 1748 - 110 && y > 2042 && y + h < 2370, 'under the text, on the white card');
  assert.ok(Math.abs(w / h - sw / sh) < 0.01, 'not stretched');
});
await test('a white logo gets a dark plate, a dark one does not', async () => {
  for (const pale of [true, false]) { const e = env({ pale }); e.sb.signLogo = { on: true, id: ID }; await e.sb.downloadSign('wifi'); assert.equal(e.log.some((l) => l[0] === 'arcTo'), pale); }
});
await test('My logo with nothing uploaded for the sign uses the Welcome logo', async () => {
  const e = env({ brandLogo: WEL }); e.sb.signLogo = { on: true, id: '' }; assert.equal(e.sb.signLogoId(), WEL); await e.sb.downloadSign('wifi'); assert.equal(e.logos().length, 1);
});
await test('a logo that did not load is said, not saved without it', async () => {
  const e = env(); e.sb.ASSETS = {}; e.sb.signLogo = { on: true, id: ID }; await e.sb.downloadSign('wifi'); assert.equal(e.saved.length, 0); assert.match(e.toasts[0], /did not load/);
});
await test('no Wi-Fi name yet: a message, no file', async () => {
  const e = env(); e.sb.wifi = null; await e.sb.downloadSign('wifi'); assert.equal(e.saved.length, 0); assert.match(e.toasts[0], /Wi-Fi name/);
});
await test('the preview is drawn again only when the sign changes', async () => {
  const e = env(), draws = () => e.texts().filter((t) => t === 'JOIN OUR WI-FI').length;
  assert.ok(await e.sb.signPreviewUrl('wifi')); await e.sb.signPreviewUrl('wifi'); assert.equal(draws(), 1);
  e.sb.wifi = { ssid: 'NEW', pass: '' }; await e.sb.signPreviewUrl('wifi'); assert.equal(draws(), 2);
  e.sb.signLogo = { on: true, id: ID }; await e.sb.signPreviewUrl('wifi'); assert.equal(draws(), 3);
});
await test('saved values are checked', () => {
  const e = env(), J = (v) => JSON.parse(JSON.stringify(e.sb.cleanSignLogo(v)));
  assert.deepEqual(J(undefined), { on: false, id: '' }); assert.deepEqual(J({ on: true, id: ID }), { on: true, id: ID }); assert.deepEqual(J({ on: 'yes', id: '../x' }), { on: false, id: '' });
});
await test('wired into the page: saved, restored, kept with the pictures, and built', () => {
  assert.ok(/signLogo: \{ on: !!signLogo\.on, id: signLogo\.id \|\| '' \}/.test(SRC), 'saved'); assert.ok(/signLogo = cleanSignLogo\(s\.signLogo\)/.test(SRC), 'restored');
  assert.ok(/if \(signLogo\.id\) ids\.push\(signLogo\.id\)/.test(SRC), 'picture kept');
  for (const id of ['wifiSignBtn', 'wifiSignPvBtn', 'qrSignBtn', 'qrSignPvBtn', 'qrSignTools', 'signLogoFile', 'signPeek', 'signPvModal', 'signPvImg', 'signPvClose', 'signPvSave']) assert.equal(BUILT.split('id="' + id + '"').length - 1, 1, id);
  assert.ok(BUILT.includes('function drawSign(kind)'), 'npm run build'); assert.ok(!/^(const|let|class)\s/m.test(PART.replace(/^ {6}/gm, '')), 'var / function only');
  assert.ok(!/brandMarkCanvas/.test(PART), 'the photobooth4u mark is never on a sign');
});
console.log(process.exitCode ? 'FAILED' : 'OK: ' + n + ' checks passed');
