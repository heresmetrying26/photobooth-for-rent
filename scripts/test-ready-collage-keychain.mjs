// Ready layouts in Frame collage (concern 2) & Keychain strip choices (2.5 x 7.5 cm) at session start.
//
//   node scripts/test-ready-collage-keychain.mjs      exit 1 on a problem
//
// Runs the REAL built protected/booth.html inside a lightweight DOM sandbox (like test-booth-startup.mjs)
// and verifies:
//   1. Ready layouts (Classic strip, Strip 4, Polaroid 4, Grid 4, Solo, Duo) can be placed onto a Frame
//      collage sheet, even with 0 uploaded frames, mixed with uploaded frames, arranged with patterns,
//      saved/restored in sheet & sheetPresets, and rendered on canvas.
//   2. Keychain strip (3 shots) and Keychain strip 4 (4 shots) live in Ready design layouts, can be
//      offered alongside normal layouts in Let guests choose, always print at real 2.5 x 7.5 cm size
//      (with configurable Keychains per print 1..5, default 2) while normal layouts stay normal size,
//      and set stripTwoUp() to false so dye-sub cutters never slice through a keychain sheet.
//   3. Frame collage has a per-sheet keychain switch (sheet.keychain, also saved per preset) so a
//      collage of Ready strips can be offered as a keychain option without affecting normal layouts.
//   4. Concern 1 guard: thumbOnly setLayout never flips the Layout tab, and pbKeepLayoutState /
//      pbPutLayoutState restores custom frames, collage items (incl. ready:strip), and keychainCount.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

function bootBooth() {
  const scripts = [];
  const sre = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let sm;
  while ((sm = sre.exec(html))) {
    if (!/src\s*=/.test(sm[0].slice(0, sm[0].indexOf('>')))) scripts.push(sm[1]);
  }
  const ls = {};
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
    const drawLog = [];
    const ctx2d = new Proxy({}, {
      get: (t, p) => p === 'canvas' ? el : p === 'measureText' ? () => ({ width: 10 })
        : (p === 'getImageData' || p === 'createImageData') ? (a, b, c, d) => { const w = c || a || 1, h = d || b || 1; return { data: new Uint8ClampedArray(Math.max(4, w * h * 4)), width: w, height: h }; }
        : (p === 'createLinearGradient' || p === 'createRadialGradient') ? () => ({ addColorStop() {} })
        : (...args) => { drawLog.push([p, ...args]); }
    });
    const el = {
      tagName: tag.toUpperCase(), id, value: '', textContent: '', innerHTML: '', hidden: false, checked: false, disabled: false,
      width: 300, height: 150, clientWidth: 810, clientHeight: 1080, offsetWidth: 810, offsetHeight: 1080, offsetParent: defaultParent,
      scrollWidth: 810, scrollHeight: 1080, style, classList, dataset: {}, children: [], childNodes: [], options: [], files: [],
      _drawLog: drawLog,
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
      removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }, remove() {}, replaceWith() {}, replaceChildren() { this.children = []; },
      cloneNode() { return makeEl(tag, '', defaultParent); }, focus() {}, blur() {}, click() {}, select() {}, scrollIntoView() {},
      closest() { return makeEl('div', '', defaultParent); }, matches() { return false; }, contains() { return false; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 810, bottom: 1080, width: 810, height: 1080 }; },
      getContext() { return ctx2d; }, toDataURL() { return 'data:image/png;base64,AA=='; }, toBlob(cb) { cb && cb(new Blob()); },
      play() { return Promise.resolve(); }, pause() {},
      querySelector() { return makeEl('div', '', defaultParent); }, querySelectorAll() { return []; }
    };
    return el;
  };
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
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; }, execCommand() { return false; }
  };
  const win = {
    document: doc,
    location: { protocol: 'http:', hostname: 'localhost', host: 'localhost:17321', port: '17321', origin: 'http://localhost:17321', pathname: '/booth', search: '', hash: '', href: 'http://localhost:17321/booth' },
    navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0', platform: 'Win32', maxTouchPoints: 0, hardwareConcurrency: 4, onLine: true, mediaDevices: { enumerateDevices: () => Promise.resolve([]), getUserMedia: () => Promise.reject(new Error('no')), addEventListener() {} }, sendBeacon: () => true, clipboard: { writeText: () => Promise.resolve() } },
    screen: { width: 1920, height: 1080 }, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; }, key: (i) => Object.keys(ls)[i] || null, get length() { return Object.keys(ls).length; } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    performance: { now: () => Date.now() }, matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    getComputedStyle: () => new Proxy({}, { get: () => '' }),
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    fetch: () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}), text: () => Promise.resolve('') }),
    AbortController, URL, URLSearchParams, Blob, FileReader: class { readAsDataURL() {} },
    Event: class Event { constructor(t) { this.type = t; } }, CustomEvent: class CustomEvent { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    Image: class Image { set src(_) {} }, Audio: class Audio { play() { return Promise.resolve(); } },
    MutationObserver: class { observe() {} disconnect() {} }, ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} },
    crypto: globalThis.crypto, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    __PB: { desktop: { v: '1.1.164', os: 'win32' }, offline: true, type: 'rental', gifOpt: true, retakeOpt: true, lockOpt: true, traditional: true, orientation: 'either', print: { enabled: true, sizes: ['4x6', '2x6', 'A4', '2.5x7.5'] }, extras: { vintage: true, roving: true, flipbook: true, video: true, spin360: false } },
    __PBLocal: { isOnline: () => true, lanBase: () => 'http://127.0.0.1:47777', localBase: () => 'http://127.0.0.1:47777', driveAsync: () => Promise.resolve('{}'), saveImageAsync: () => Promise.resolve('{}'), photosPath: () => 'Files', guestViewSet() {} },
    __PBVoice: { voices: () => '[]', speak: () => true, stop() {} }
  };
  win.window = win; win.self = win; win.top = win; win.globalThis = win; doc.defaultView = win;
  const ctx = vm.createContext(win);
  for (let i = 0; i < scripts.length; i++) {
    let code = scripts[i];
    if (code.includes('window.__pbMainBooted = true;')) {
      code = code.replace('window.__pbMainBooted = true;', 'window.__testEval = function (c) { return eval(c); }; window.__pbMainBooted = true;');
    }
    vm.runInContext(code, ctx, { filename: 'booth_script_' + i + '.js' });
  }
  if (typeof win.__testEval !== 'function') throw new Error('Main booth script did not attach __testEval');
  return { ctx, run: (code) => win.__testEval(code), byId };
}

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS:', name); }
  catch (e) { failed++; console.error('FAIL:', name, '-', e && e.stack || e); }
}

const env = bootBooth();

test('Ready sheet piece helpers identify valid Ready layouts and reject receipts/keychain/garbage', () => {
  const r = env.run(`({
    strip: isReadySheetId('ready:strip'),
    strip4: isReadySheetId('ready:strip4'),
    grid: isReadySheetId('ready:grid'),
    solo: isReadySheetId('ready:solo'),
    receipt: isReadySheetId('ready:receipt'),
    keychain: isReadySheetId('ready:keychain'),
    asset: isReadySheetId('aUploadFrame0001'),
    empty: isReadySheetId(''),
    pStrip: readySheetPiece('strip'),
    pStrip4: readySheetPiece('strip4'),
    pSolo: readySheetPiece('solo')
  })`);
  assert.equal(r.strip, true);
  assert.equal(r.strip4, true);
  assert.equal(r.grid, true);
  assert.equal(r.solo, true);
  assert.equal(r.receipt, false);
  assert.equal(r.keychain, false);
  assert.equal(r.asset, false);
  assert.equal(r.empty, false);
  assert.equal(r.pStrip.id, 'ready:strip');
  assert.equal(r.pStrip.w, 600);
  assert.equal(r.pStrip.h, 1800);
  assert.equal(r.pStrip.shots, 3);
  assert.equal(r.pStrip4.shots, 4);
  assert.equal(r.pSolo.shots, 1);
});

test('Frame collage works with 0 uploaded frames and places Ready Classic strip in patterns', () => {
  const r = env.run(`(function(){
    myFrames = [];
    sheet.items = [];
    setLayout('myframe');
    var afterMyFrame = currentLayout;
    setLayout('framesheet');
    var afterSheet = currentLayout;
    var defaultItems = liveSheetItems().map(function (it) { return it.f; });
    applyPattern('two-strips', ['ready:strip']);
    var twoIds = liveSheetItems().map(function (it) { return it.f; });
    applyPattern('three-strips', ['ready:strip']);
    var threeIds = liveSheetItems().map(function (it) { return it.f; });
    var strips = sheetStripItems().length;
    var shots3 = sheetShots();
    applyPattern('two-strips', ['ready:strip', 'ready:strip4']);
    var shotsMix = sheetShots();
    return { afterMyFrame: afterMyFrame, afterSheet: afterSheet, defaultItems: defaultItems, twoIds: twoIds, threeIds: threeIds, strips: strips, shots3: shots3, shotsMix: shotsMix };
  })()`);
  assert.equal(r.afterMyFrame, 'strip', 'myframe with 0 frames falls back to strip');
  assert.equal(r.afterSheet, 'framesheet', 'framesheet stays framesheet with 0 uploaded frames');
  assert.ok(r.defaultItems.length > 0 && r.defaultItems.every((f) => f === 'ready:strip'), 'defaults to Classic strip');
  assert.deepEqual([...r.twoIds], ['ready:strip', 'ready:strip']);
  assert.deepEqual([...r.threeIds], ['ready:strip', 'ready:strip', 'ready:strip']);
  assert.equal(r.strips, 3, '3 Ready strips count as 3 strip items');
  assert.equal(r.shots3, 3);
  assert.equal(r.shotsMix, 4, 'max shot count across Classic strip (3) + Strip 4 (4) = 4');
});

test('Frame collage mixes uploaded frames with Ready strips and only counts strip pieces for keychain', () => {
  const r = env.run(`(function(){
    myFrames = [
      { id: 'aFrameFourR00001', name: '4R Card', w: 1200, h: 1800, spots: [{ x: 0.1, y: 0.1, w: 0.8, h: 0.8 }] },
      { id: 'aFrameStrip00002', name: 'Custom Strip', w: 600, h: 1800, spots: [{ x: 0.1, y: 0.1, w: 0.8, h: 0.2 }, { x: 0.1, y: 0.4, w: 0.8, h: 0.2 }] }
    ];
    applyPattern('tall-two', ['aFrameFourR00001', 'ready:strip', 'ready:solo']);
    var ids = liveSheetItems().map(function (it) { return it.f; });
    var stripIds = sheetStripItems().map(function (it) { return it.f; });
    var shots = sheetShots();
    var cv = document.createElement('canvas');
    composeFrameCanvas('framesheet', cv, buildPlaceholderShots(200, shots));
    return { ids: ids, stripIds: stripIds, shots: shots, w: cv.width, h: cv.height };
  })()`);
  assert.equal(r.ids.length, 3);
  assert.ok(r.ids.includes('aFrameFourR00001') && r.ids.includes('ready:strip') && r.ids.includes('ready:solo'));
  assert.deepEqual([...r.stripIds], ['ready:strip'], 'only the 1:3 Ready strip counts as a keychain strip');
  assert.equal(r.shots, 3);
  assert.ok(r.w > 0 && r.h > 0, 'collage canvas renders cleanly');
});

test('Keychain strip & Keychain strip 4: stub-guest choice always prints at 2.5 x 7.5 cm while normal layouts print normally', () => {
  const r = env.run(`(function(){
    keychainOn = false;
    keychainCount = 2;
    setLayout('strip');
    var normKc = keychainMode('4x6'), normTwoUp = stripTwoUp('4x6');

    setLayout('keychain');
    var kc3Mode = keychainMode('4x6'), kc3TwoUp = stripTwoUp('4x6'), kc3Count = keychainFrames().length, kc3Fit = keychainFit('4x6');
    var kc3Shots = shotsNeeded('keychain');
    var cv3 = document.createElement('canvas');
    shotCanvases = buildPlaceholderShots(200, 3);
    titleStyle = 'classic';
    composeCanvas('keychain', cv3, shotCanvases);
    var pages3 = buildKeychainSheets('4x6');

    keychainCount = 5;
    var kc5Fit = keychainFit('4x6'), pages5 = buildKeychainSheets('4x6');

    setLayout('keychain4');
    keychainCount = 3;
    var kc4Shots = shotsNeeded('keychain4'), kc4Mode = keychainMode('A4'), kc4FitA4 = keychainFit('A4');
    shotCanvases = buildPlaceholderShots(200, 4);
    var pages4 = buildKeychainSheets('A4');

    // Global keychainOn switch also works on Classic strip
    setLayout('strip');
    keychainOn = true;
    var stripWithGlobal = keychainMode('4x6'), stripWithGlobalTwoUp = stripTwoUp('4x6');
    keychainOn = false;

    return {
      normKc, normTwoUp,
      kc3Mode, kc3TwoUp, kc3Count, kc3Fit, kc3Shots, cv3W: cv3.width, cv3H: cv3.height, pages3Len: pages3.length, p3W: pages3[0].width, p3H: pages3[0].height,
      kc5Fit, pages5Len: pages5.length,
      kc4Shots, kc4Mode, kc4FitA4, pages4Len: pages4.length,
      stripWithGlobal, stripWithGlobalTwoUp
    };
  })()`);
  assert.equal(r.normKc, false, 'Classic strip is NOT keychain when global switch is off');
  assert.equal(r.normTwoUp, true, 'Classic strip uses normal 2-up on 4R');
  assert.equal(r.kc3Mode, true, 'Keychain strip ALWAYS enters keychain mode on 4R');
  assert.equal(r.kc3TwoUp, false, 'Keychain strip disables 2-up cut so dye-sub cutters never slice a keychain sheet');
  assert.equal(r.kc3Count, 2, 'default Keychains per print is 2');
  assert.equal(r.kc3Fit.rotate, false);
  assert.equal(r.kc3Fit.per, 3);
  assert.equal(r.kc3Shots, 3);
  assert.equal(r.pages3Len, 1);
  assert.equal(r.p3W, 1200);
  assert.equal(r.p3H, 1800);
  assert.equal(r.kc5Fit.rotate, true, '5 keychains on 4R rotate sideways to fit on 1 sheet');
  assert.equal(r.kc5Fit.per, 5);
  assert.equal(r.pages5Len, 1);
  assert.equal(r.kc4Shots, 4);
  assert.equal(r.kc4Mode, true);
  assert.equal(r.kc4FitA4.per, 21);
  assert.equal(r.pages4Len, 1);
  assert.equal(r.stripWithGlobal, true, 'global keychainOn switch also supports Ready Classic strip');
  assert.equal(r.stripWithGlobalTwoUp, false, 'global keychainOn also suppresses 2-up cut');
});

test('Guest choice picker offers normal layout + Keychain strip together, and per-collage sheet.keychain isolates keychain printing', () => {
  const r = env.run(`(function(){
    myFrames = [];
    guestDesigns = [];
    keychainOn = false;
    setupLayout = 'strip';
    setLayout('strip');
    guestPickOn = true;
    guestLayoutSet = ['strip', 'keychain'];
    var choices = guestChoiceKeys();

    // Per-collage keychain toggle
    applyPattern('three-strips', ['ready:strip']);
    sheet.keychain = false;
    setLayout('framesheet');
    var sheetNorm = keychainMode('4x6');
    sheet.keychain = true;
    var sheetKc = keychainMode('4x6');
    var sheetKcTwoUp = stripTwoUp('4x6');
    var sheetKcCount = keychainFrames().length;
    shotCanvases = buildPlaceholderShots(200, 3);
    var sheetPages = buildKeychainSheets('4x6');

    // Snapshot and restore round-trip
    var snap = snapshotSetup();
    sheet = { pattern: 'one', orient: 'portrait', bleed: false, keychain: false, items: [], overlays: [] };
    keychainCount = 1;
    applySetup(snap, null, { skipDesignSync: true });
    var restoredItems = liveSheetItems().map(function (it) { return it.f; });
    var restoredKc = sheet.keychain;
    var restoredCount = keychainCount;

    return { choices, sheetNorm, sheetKc, sheetKcTwoUp, sheetKcCount, sheetPagesLen: sheetPages.length, restoredItems, restoredKc, restoredCount };
  })()`);
  assert.deepEqual([...r.choices], ['strip', 'keychain']);
  assert.equal(r.sheetNorm, false);
  assert.equal(r.sheetKc, true);
  assert.equal(r.sheetKcTwoUp, false);
  assert.equal(r.sheetKcCount, 3);
  assert.equal(r.sheetPagesLen, 1);
  assert.deepEqual([...r.restoredItems], ['ready:strip', 'ready:strip', 'ready:strip']);
  assert.equal(r.restoredKc, true);
  assert.equal(r.restoredCount, 3);
});

test('Concern 1 regression guard: thumbOnly never moves Layout tab and pbKeepLayoutState restores Ready collage & keychainCount', () => {
  const r = env.run(`(function(){
    layTabSet('frames');
    setupLayout = 'framesheet';
    applyPattern('two-strips', ['ready:strip']);
    sheet.keychain = true;
    keychainCount = 4;
    setLayout('framesheet');
    var keep = pbKeepLayoutState();
    setLayout('strip', { thumbOnly: true });
    var tabAfterThumb = layTab;
    sheet = { pattern: 'one', orient: 'portrait', bleed: false, keychain: false, items: [], overlays: [] };
    keychainCount = 1;
    pbPutLayoutState(keep);
    return {
      tabAfterThumb: tabAfterThumb,
      cur: currentLayout,
      setup: setupLayout,
      pat: sheet.pattern,
      items: liveSheetItems().map(function (it) { return it.f; }),
      sheetKc: sheet.keychain,
      kcCount: keychainCount
    };
  })()`);
  assert.equal(r.tabAfterThumb, 'frames', 'thumbOnly must never flip Layout tab to ready');
  assert.equal(r.cur, 'framesheet');
  assert.equal(r.setup, 'framesheet');
  assert.equal(r.pat, 'two-strips');
  assert.deepEqual([...r.items], ['ready:strip', 'ready:strip']);
  assert.equal(r.sheetKc, true);
  assert.equal(r.kcCount, 4);
});

if (failed) { console.error(failed + ' failed, ' + passed + ' passed'); process.exit(1); }
console.log('OK: all ' + passed + ' Ready-in-collage & Keychain strip checks passed.');
