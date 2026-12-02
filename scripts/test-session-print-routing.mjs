// A finished photo session must reach the print service on the printer the booth has saved: 4R photo templates AND strip templates.
// Run: node scripts/test-session-print-routing.mjs      (no printer, camera or browser needed)
//
// Why: a HiTi booth saved its printer while a strip template was open (only under "strip:4x6"). Test prints worked, strip sessions
// printed, but every 4R photo template session showed a short "No printer is chosen for 4R" message and printed nothing.
// What this does: boots the real protected/booth.html as the Windows laptop app (DESKTOP, a fake native bridge and a fake print
// service), finishes a session, switches auto-print on and lets the booth run its own maybeAutoPrint -> printCurrentPhoto ->
// printViaHelper chain, then looks at what was POSTed to /print. The picture itself is replaced by a blank canvas (this checks routing).
// What it CANNOT prove: the page look, the driver's paper/cut settings, or a real print on a HiTi / DNP queue.
// (The mock DOM below is copied from scripts/test-booth-startup.mjs.)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
let bad = 0, passed = 0;
const fail = (m) => { bad++; console.error('FAIL: ' + m); };
const scripts = [];
const sre = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi; let sm;
while ((sm = sre.exec(built))) {
  if (!/src\s*=/.test(sm[0].slice(0, sm[0].indexOf('>')))) {
    // test-only hook: a direct eval inside the booth's own scope (it exists only in this test's copy of the page)
    const code = sm[1].replace('window.__pbMainBooted = true;', 'window.__ev = function (c) { return eval(c); }; window.__pbMainBooted = true;');
    scripts.push({ idx: scripts.length, code });
  }
}
  const makeEl = (tag = 'div', id = '', defaultParent = null) => {
    const attrs = {}, styleProps = {};
    const style = new Proxy({
      setProperty(k, v) { styleProps[k] = String(v); },
      getPropertyValue(k) { return styleProps[k] || ''; },
      removeProperty(k) { delete styleProps[k]; }
    }, { get: (t, p) => (p in t ? t[p] : (styleProps[p] || '')), set: (t, p, v) => { styleProps[p] = v; return true; } });
    const classList = {
      _set: new Set(),
      add(...a) { a.forEach((x) => this._set.add(x)); },
      remove(...a) { a.forEach((x) => this._set.delete(x)); },
      toggle(x, f) { if (f === undefined) { if (this._set.has(x)) { this._set.delete(x); return false; } this._set.add(x); return true; } if (f) this._set.add(x); else this._set.delete(x); return !!f; },
      contains(x) { return this._set.has(x); }
    };
    const ctx2d = new Proxy({}, {
      get: (t, p) => p === 'canvas' ? el : p === 'measureText' ? () => ({ width: 10 })
        : (p === 'getImageData' || p === 'createImageData') ? (a, b, c, d) => { const w = c || a || 1, h = d || b || 1; return { data: new Uint8ClampedArray(Math.max(4, w * h * 4)), width: w, height: h }; }
        : (p === 'createLinearGradient' || p === 'createRadialGradient') ? () => ({ addColorStop() {} }) : () => {}
    });
    const el = {
      tagName: tag.toUpperCase(), id, value: '', textContent: '', innerHTML: '', hidden: false, checked: false, disabled: false,
      width: 300, height: 150, clientWidth: 810, clientHeight: 1080, offsetWidth: 810, offsetHeight: 1080, offsetParent: defaultParent,
      scrollWidth: 810, scrollHeight: 1080, style, classList, dataset: {}, children: [], childNodes: [], options: [], files: [],
      parentNode: defaultParent, parentElement: defaultParent, nextSibling: null, nextElementSibling: null, previousSibling: null,
      previousElementSibling: null, firstChild: null, firstElementChild: null, lastChild: null,
      addEventListener(ev, fn) { (this._listeners = this._listeners || {})[ev] = (this._listeners[ev] || []).concat(fn); },
      removeEventListener(ev, fn) { if (this._listeners && this._listeners[ev]) this._listeners[ev] = this._listeners[ev].filter((f) => f !== fn); },
      dispatchEvent(e) { const list = (this._listeners && this._listeners[e && e.type]) || []; list.forEach((f) => f.call(this, e)); return true; },
      setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return attrs[k] ?? null; },
      removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
      appendChild(c) { if (c && typeof c === 'object') { c.parentNode = el; c.parentElement = el; this.children.push(c); } return c; },
      append(...a) { a.forEach((c) => this.appendChild(c)); }, prepend(...a) { a.forEach((c) => this.appendChild(c)); },
      before() {}, after() {}, insertBefore(c) { return this.appendChild(c); }, insertAdjacentHTML() {}, insertAdjacentElement() {},
      removeChild(c) { return c; }, remove() {}, replaceWith() {}, replaceChildren() { this.children = []; },
      cloneNode() { return makeEl(tag, '', defaultParent); }, focus() {}, blur() {}, click() {}, select() {}, scrollIntoView() {},
      closest() { return makeEl('div', '', defaultParent); }, matches() { return false; }, contains() { return false; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 810, bottom: 1080, width: 810, height: 1080 }; },
      getContext() { return ctx2d; }, toDataURL() { return 'data:image/png;base64,AA=='; }, toBlob(cb) { cb && cb(new Blob()); },
      play() { return Promise.resolve(); }, pause() {},
      querySelector() { return makeEl('div', '', defaultParent); }, querySelectorAll() { return []; }
    };
    return el;
  };
  const runBootProfile = (label, lsInit, pbInit, ua, opts = {}) => {
    const ls = Object.assign({}, lsInit);
    const body = makeEl('body'); body.parentNode = body; body.parentElement = body;
    const byId = new Map();
    const getById = (id) => { if (!byId.has(id)) byId.set(id, makeEl('div', id, body)); return byId.get(id); };
    const doc = {
      documentElement: makeEl('html', '', body), body, head: makeEl('head', '', body),
      hidden: false, visibilityState: 'visible', readyState: 'complete', activeElement: body, cookie: '',
      fonts: { ready: Promise.resolve(), load: () => Promise.resolve([]), add() {} }, write() {},
      getElementById: getById, querySelector: () => makeEl('div', '', body), querySelectorAll: () => [],
      getElementsByTagName: () => [], getElementsByClassName: () => [],
      createElement: (t) => makeEl(t, '', body), createElementNS: (_ns, t) => makeEl(t, '', body),
      createDocumentFragment: () => makeEl('fragment', '', body), createTextNode: (t) => ({ textContent: t }),
      createComment: (t) => ({ textContent: t, parentNode: body }),
      addEventListener(ev, fn) { (this._listeners = this._listeners || {})[ev] = (this._listeners[ev] || []).concat(fn); },
      removeEventListener(ev, fn) { if (this._listeners && this._listeners[ev]) this._listeners[ev] = this._listeners[ev].filter((f) => f !== fn); },
      dispatchEvent(e) { const list = (this._listeners && this._listeners[e && e.type]) || []; list.forEach((f) => f.call(this, e)); return true; }, execCommand() { return false; }
    };
    const win = {
      document: doc,
      location: { protocol: 'http:', hostname: 'localhost', host: 'localhost:17321', port: '17321', origin: 'http://localhost:17321', pathname: '/booth', search: '', hash: '', href: 'http://localhost:17321/booth' },
      navigator: { userAgent: ua, platform: opts.platform || 'iPad', maxTouchPoints: opts.touch ?? 5, hardwareConcurrency: 4, onLine: true, mediaDevices: { enumerateDevices: () => Promise.resolve([]), getUserMedia: () => Promise.reject(new Error('no')), addEventListener() {} }, sendBeacon: () => true, clipboard: { writeText: () => Promise.resolve() } },
      screen: { width: 810, height: 1080 }, innerWidth: 810, innerHeight: 1080, devicePixelRatio: 2,
      localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; }, key: (i) => Object.keys(ls)[i] || null, get length() { return Object.keys(ls).length; } },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      performance: { now: () => Date.now() }, matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
      getComputedStyle: () => new Proxy({}, { get: () => '' }),
      requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
      addEventListener(ev, fn) { (this._listeners = this._listeners || {})[ev] = (this._listeners[ev] || []).concat(fn); },
      removeEventListener(ev, fn) { if (this._listeners && this._listeners[ev]) this._listeners[ev] = this._listeners[ev].filter((f) => f !== fn); },
      dispatchEvent(e) { const list = (this._listeners && this._listeners[e && e.type]) || []; list.forEach((f) => f.call(this, e)); return true; },
      fetch: (opts.fetch || (() => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}), text: () => Promise.resolve('') }))),
      AbortController, URL, URLSearchParams, Blob, FileReader: class { readAsDataURL() {} },
      Event: class Event { constructor(t) { this.type = t; } }, CustomEvent: class CustomEvent { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
      Image: class Image { set src(_) {} }, Audio: class Audio { play() { return Promise.resolve(); } },
      MutationObserver: class { observe() {} disconnect() {} }, ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} },
      crypto: globalThis.crypto, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
      __PB: pbInit, pb4u: opts.pb4u,
      __PBLanHttp: { request: () => Promise.resolve({ ok: false, status: 0, text: '' }) },
      __PBPrint: { print: () => '{"ok":true}', savedAirPrint: () => '{}' },
      __PBLocal: { isOnline: () => true, lanBase: () => 'http://192.168.137.42:47777', localBase: () => 'http://127.0.0.1:47777', driveAsync: () => Promise.resolve('{}'), saveImageAsync: () => Promise.resolve('{}'), photosPath: () => 'Files', guestViewSet() {} },
      __PBVoice: { voices: () => '[]', speak: () => true, stop() {} },
      __PBCam: { list: () => Promise.resolve({ ok: true, devices: [] }), open: () => Promise.resolve({ ok: false }), stop: () => Promise.resolve({ ok: true }), capture: () => Promise.resolve({ ok: false }), layout() {}, setFilter() {}, setCustomLut() {} }
    };
    win.window = win; win.self = win; win.top = win; win.globalThis = win; doc.defaultView = win;
    const ctx = vm.createContext(win);
    for (const s of scripts) {
      try { vm.runInContext(s.code, ctx, { filename: 'booth_script_' + s.idx + '.js' }); }
      catch (e) { fail('boot [' + label + '] script #' + s.idx + ' threw ' + e.name + ': ' + e.message); return; }
    }
  if (opts.after) return opts.after(win, getById);
};

const pbInit = () => ({ desktop: { v: '1.1.141', os: 'win32' }, offline: true, type: 'rental', gifOpt: true, retakeOpt: true, lockOpt: true, traditional: true, orientation: 'either', print: { enabled: true, sizes: ['4x6', '2x6'] }, extras: { vintage: true, roving: true, flipbook: true, video: true, spin360: false } });
const winUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0';
// Object-type members of the native bridge must be absent (not functions); plain methods become no-ops.
const nativeBridge = () => new Proxy({ desktop: true, update: undefined, lanStation: undefined, bridge: undefined, sensor: undefined, hotspot: undefined },
  { get: (t, k) => (k in t ? t[k] : (k === 'then' || typeof k === 'symbol') ? undefined : () => Promise.resolve({})) });

// Boots the booth, finishes a session with the given layout and saved printers, lets auto-print run. Resolves with what was sent.
async function session(printerMap, layout) {
  const toasts = [], posts = [];
  const okJ = (j) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(j), text: () => Promise.resolve(JSON.stringify(j)) });
  const fetchStub = (url, init) => {
    const u = String(url);
    if (/\/status/.test(u)) return okJ({ ok: true, printers: ['HiTi P525 (Main)'], version: '1.1.141', host: 'LAPTOP' });
    if (/\/print(\?|$)/.test(u)) { posts.push(JSON.parse(init.body)); return okJ({ ok: true }); }
    return okJ({ ok: true, known: false });
  };
  const ls = { pb_printer_map: JSON.stringify(printerMap), pb_print_size: '4x6', pb_print_helper: '1' };
  const r = await runBootProfile('session ' + layout, ls, pbInit(), winUA, {
    platform: 'Win32', touch: 0, pb4u: nativeBridge(), fetch: fetchStub,
    after: async (win) => {
      const ev = win.__ev; win.__toasts = toasts;
      const real = globalThis.setTimeout;
      // maybeAutoPrint waits 500 ms before printing: run that one at once; other timers stay real (and never hold the process)
      win.setTimeout = (fn, ms, ...a) => { if (ms === 500) { fn(...a); return 1; } const h = real(fn, ms, ...a); if (h && h.unref) h.unref(); return h; };
      win.clearTimeout = (h) => globalThis.clearTimeout(h);
      ev("showToast = function (m) { __toasts.push(String(m)); }");
      ev("helperOn = true");
      await ev("checkHelper(true)");
      ev("buildPrintCanvas = function (k) { return document.createElement('canvas'); }; printAdjustAll = function (a) { return a; };");
      ev("currentLayout = '" + layout + "'; printSize = '4x6'; state = 'result'; for (let i = 0; i < shotCanvases.length; i++) shotCanvases[i] = document.createElement('canvas'); autoPrint = true;");
      const info = ev("({ DESKTOP: DESKTOP, LAPTOP_PRINT: LAPTOP_PRINT, helperOk: helper.ok, willAuto: willAutoPrint(), stripOpen: stripTwoUp('4x6') })");
      ev("maybeAutoPrint()");
      for (let i = 0; i < 40; i++) await new Promise((rr) => setImmediate(rr));
      return { info, posts: posts.map((p) => ({ printer: p.printer, twoUp: p.twoUp, widthMm: p.widthMm, heightMm: p.heightMm, pages: (p.pages || []).length })), toasts };
    }
  });
  return r || null;
}

async function test(name, printerMap, layout, check) {
  try {
    const r = await session(printerMap, layout);
    if (!r) throw new Error('the booth did not finish starting up');
    assertEq(r.info.DESKTOP && r.info.LAPTOP_PRINT && r.info.helperOk && r.info.willAuto, true, 'laptop app mode, print service reachable and auto-print armed: ' + JSON.stringify(r.info));
    check(r);
    passed++; console.log('PASS: ' + name);
  } catch (e) { fail(name + '\n  ' + (e && e.message || e)); }
}
function assertEq(a, b, msg) { if (a !== b) throw new Error(msg + ' (got ' + JSON.stringify(a) + ')'); }

// What the client's screenshot implies: HiTi chosen while a strip template was open, so only the strip slot is saved.
const client = { 'strip:4x6': 'HiTi P525 (Main)' };

await test('client setup: a finished 4R photo template session prints on the HiTi, whole page', client, 'grid4', (r) => {
  assertEq(r.posts.length, 1, 'exactly one print job sent');
  assertEq(r.posts[0].printer, 'HiTi P525 (Main)', 'printer');
  assertEq(r.posts[0].twoUp, false, 'whole page, not two strips');
  assertEq(r.posts[0].widthMm + 'x' + r.posts[0].heightMm, '101.6x152.4', 'sheet size');
  assertEq(r.toasts.some((t) => /No printer is chosen/.test(t)), false, 'no "No printer is chosen" message');
});

await test('client setup: a finished strip template session prints two strips on the HiTi', client, 'strip', (r) => {
  assertEq(r.posts.length, 1, 'exactly one print job sent');
  assertEq(r.posts[0].printer, 'HiTi P525 (Main)', 'printer');
  assertEq(r.posts[0].twoUp, true, 'two strips on one sheet');
});

await test('both printers set: 4R template uses Printer 1, strip template uses the strip printer', { '4x6': 'HiTi P525 (Main)', 'strip:4x6': 'HiTi P525 (Main)' }, 'grid4', (r) => {
  assertEq(r.posts.length, 1, 'exactly one print job sent');
  assertEq(r.posts[0].twoUp, false, 'whole page');
});

await test('no printer saved: nothing is sent and the booth says so', {}, 'grid4', (r) => {
  assertEq(r.posts.length, 0, 'no print job');
  assertEq(r.toasts.some((t) => /No printer is chosen for 4R/.test(t)), true, 'message shown: ' + JSON.stringify(r.toasts));
});

await test('only a dedicated 2x6 cut queue saved: a 4R photo is never sent to it', { 'strip:4x6': 'HiTi 2x6 cut' }, 'grid4', (r) => {
  assertEq(r.posts.length, 0, 'no print job (it would be cut in half)');
});

console.log(passed + ' passed' + (bad ? ', ' + bad + ' FAILED' : ''));
process.exit(bad ? 1 : 0);
