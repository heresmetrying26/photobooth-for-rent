// Guards against the 1.1.73 laptop bug: "Tap to start" could not be clicked.
//
// The tablet bridge part (protected/src/bridge/tablet-bridge.js) is pasted into the middle of the booth script, but code
// ABOVE it (guestRender -> guestOpen -> tabletGuestOpen) runs during start-up on the laptop app, where DESKTOP is true.
// A top-level `const` / `let` / `class` in that part is not set yet at that moment, so reading it throws
// "Cannot access 'tabletBridge' before initialization". That error stops the whole booth script before it attaches the
// click handler on the start screen. `var` is hoisted (it reads as undefined), so the readers must use `var` and guard.
//
//   node scripts/test-booth-startup.mjs      exit 1 on a problem
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE_DIR = join(ROOT, 'protected', 'src', 'bridge');
let bad = 0;
const fail = (m) => { bad++; console.error('FAIL: ' + m); };

for (const f of readdirSync(BRIDGE_DIR).filter((n) => n.endsWith('.js'))) {
  const text = readFileSync(join(BRIDGE_DIR, f), 'utf8');
  text.split(/\r?\n/).forEach((line, i) => {
    // Only declarations at column 0 are top-level in these parts (everything nested is indented).
    if (/^(const|let|class)\s/.test(line)) fail('bridge/' + f + ':' + (i + 1) + ' top-level ' + line.split(/\s/)[0] + ' (use var): ' + line.slice(0, 80));
  });
}

const tb = readFileSync(join(BRIDGE_DIR, 'tablet-bridge.js'), 'utf8');
// The two functions the start-up code reaches must not throw while tabletBridge is still undefined.
for (const fn of ['tabletGuestOpen', 'tabletCamAvailable']) {
  const m = new RegExp('function ' + fn + '\\(\\)[^\\n]*').exec(tb);
  if (!m) fail(fn + ' not found in tablet-bridge.js');
  else if (!/tabletBridge\s*&&/.test(m[0])) fail(fn + ' must check `tabletBridge &&` before reading it: ' + m[0]);
}

// The built page must carry the same thing (it is what the laptop app, Android and iPad load).
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
if (!/<\/script>\s*<\/body>\s*<\/html>\s*$/.test(built)) fail('protected/booth.html is truncated or missing closing </script></body></html> (run npm run build)');
if (!/\nvar tabletBridge = \{/.test(built)) fail('protected/booth.html has no `var tabletBridge` (run npm run build)');
if (/\n(const|let) tabletBridge\b/.test(built)) fail('protected/booth.html still declares tabletBridge with const/let (run npm run build)');

// The bridge may only read names the booth page declares. (From 1.1.73 to 1.1.79 it called layoutBoxAspect, which never existed, so
// the tablet never got a screen state and nothing said why. See scripts/test-bridge-names.mjs.)
try { execFileSync(process.execPath, [join(ROOT, 'scripts', 'test-bridge-names.mjs')], { stdio: 'pipe' }); }
catch (e) { fail('bridge names: ' + String(e.stderr || e.stdout || e.message).trim().split('\n')[0]); }

// Print Station TDZ guard: lanStationActive() runs at boot (when pb_lan_station_cfg is enabled) and calls useStation(),
// which reads printRoute. printRoute must be a hoisted `var` declared BEFORE the boot-time call (the ZRVZLC iPad hang).
{
  const bootHtml = built;
  const iVar = bootHtml.indexOf("var printRoute = 'here'");
  const iCall = bootHtml.indexOf('if (LAPTOP_PRINT || lanStationActive()) helperOn = true;');
  if (iVar < 0) fail('printRoute must be declared with var');
  if (/\n\s*let printRoute\b/.test(bootHtml)) fail('printRoute must not be let (TDZ crash on boot with Print Station enabled)');
  if (iCall < 0) fail('boot-time lanStationActive() call not found');
  else if (iVar > iCall) fail('printRoute must be declared before the boot-time lanStationActive() call');

  // Execute all inline <script> blocks of protected/booth.html inside a lightweight DOM mock across
  // iPad + Offline Laptop Print Station, Android + Print Station, iPad + all saved printer flags, and Desktop
  // so any top-level TDZ ReferenceError or startup crash fails CI immediately.
  const scripts = [];
  const sre = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let sm;
  while ((sm = sre.exec(bootHtml))) {
    if (!/src\s*=/.test(sm[0].slice(0, sm[0].indexOf('>')))) scripts.push({ idx: scripts.length, code: sm[1] });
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
      fetch: () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}), text: () => Promise.resolve('') }),
      AbortController, URL, URLSearchParams, Blob, FileReader: class { readAsDataURL() {} },
      Event: class Event { constructor(t) { this.type = t; } }, CustomEvent: class CustomEvent { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
      Image: class Image { set src(_) {} }, Audio: class Audio { play() { return Promise.resolve(); } },
      MutationObserver: class { observe() {} disconnect() {} }, ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} },
      crypto: globalThis.crypto, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
      __PB: pbInit,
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
    if (typeof win.__pbDiagState !== 'function') fail('boot [' + label + '] did not reach end of main script (__pbDiagState missing)');
    if (win.__pbMainBooted !== true || win.__pbStartBound !== true) fail('boot [' + label + '] missing __pbMainBooted / __pbStartBound flags');
    const ss = getById('startScreen');
    ss.dispatchEvent({ type: 'pointerdown', clientX: 200, clientY: 300, isPrimary: true });
    ss.dispatchEvent({ type: 'pointerup', clientX: 214, clientY: 312, isPrimary: true });
    if (!ss.classList.contains('gone')) fail('boot [' + label + '] tapping "Tap to start" (#startScreen) with slight finger drift did not dismiss startScreen');
  };

  const ipadUA = 'Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 PB4uIOS/1.1.50';
  const ipadPB = { desktop: { v: '1.1.50', os: 'ios' }, ios: true, iosLowRam: true, offline: true, type: 'rental', gifOpt: true, retakeOpt: true, lockOpt: true, traditional: true, orientation: 'either', print: { enabled: true, sizes: ['4x6', '2x6', 'receipt80'] }, extras: { vintage: true, roving: true, flipbook: true, video: true, spin360: false } };
  const lanCfg = JSON.stringify({ enabled: true, host: '192.168.137.1', port: 47777, pin: '123456', hostName: 'LAPTOP', stationMode: 'auto' });

  runBootProfile('iPad + Offline Print Station', { pb_lan_station_cfg: lanCfg }, JSON.parse(JSON.stringify(ipadPB)), ipadUA);
  runBootProfile('Android + Offline Print Station', { pb_lan_station_cfg: lanCfg }, Object.assign({}, ipadPB, { ios: false, android: true, desktop: { v: '1.2.36', os: 'android' } }), 'Mozilla/5.0 (Linux; Android 13; Tablet) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36');
  runBootProfile('iPad + all saved printer flags', {
    pb_lan_station_cfg: lanCfg, pb_bt_thermal_on: '1', pb_print_helper: '1', pb_print_route: 'station',
    pb_wifi_printer: JSON.stringify({ ip: '192.168.1.50', name: 'Epson L8050', ipp: true }),
    pb_keychain_print: '1', pb_print_size: '4x6', pb_printer_map: JSON.stringify({ '4x6': 'HiTi P525L' })
  }, JSON.parse(JSON.stringify(ipadPB)), ipadUA);
  runBootProfile('Desktop baseline', {}, { desktop: { v: '1.1.126', os: 'win32' }, offline: true, type: 'rental', gifOpt: true, retakeOpt: true, lockOpt: true, traditional: true, orientation: 'either', print: { enabled: true, sizes: ['4x6', '2x6'] }, extras: { vintage: true, roving: true, flipbook: true, video: true, spin360: false } }, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0', { platform: 'Win32', touch: 0 });

  // Verify the isolated boot-recovery watchdog handles an aborted main script without leaving "Tap to start" dead.
  const watchdogScript = scripts.find((s) => s.code.includes('pb_boot_rec_v1'));
  if (!watchdogScript) {
    fail('isolated boot-recovery watchdog <script> missing from protected/booth.html');
  } else {
    const runWatchdog = (ssInit, withNativeReload = false) => {
      const ls = { pb_lan_station_cfg: lanCfg, pb_printer_map: '{bad-json', pb_print_route: 'bogus', pb_print_helper: '1' };
      const ssStore = Object.assign({}, ssInit);
      let reloads = 0;
      let nativeReloads = [];
      const ctaEl = makeEl('p', '');
      const stEl = makeEl('p', 'ssStatus');
      const startEl = makeEl('div', 'startScreen');
      startEl.querySelector = (sel) => (sel === '.ss-cta' ? ctaEl : null);
      const wCtx = vm.createContext({
        window: null,
        document: { getElementById: (id) => (id === 'startScreen' ? startEl : id === 'ssStatus' ? stEl : null) },
        localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; } },
        sessionStorage: { getItem: (k) => (k in ssStore ? ssStore[k] : null), setItem: (k, v) => { ssStore[k] = String(v); }, removeItem: (k) => { delete ssStore[k]; } },
        location: { reload() { reloads++; } },
        __PBLocal: withNativeReload ? { reloadBooth(clearOta) { nativeReloads.push(!!clearOta); } } : undefined
      });
      wCtx.window = wCtx;
      vm.runInContext(watchdogScript.code, wCtx, { filename: 'boot_watchdog.js' });
      return { ls, ssStore, getReloads: () => reloads, nativeReloads, startEl, stEl, ctaEl, wCtx };
    };
    const pass1 = runWatchdog({});
    if (pass1.getReloads() !== 1) fail('boot watchdog first failure should auto-reload once (got ' + pass1.getReloads() + ')');
    if ('pb_printer_map' in pass1.ls) fail('boot watchdog should strip malformed pb_printer_map JSON');
    if (pass1.ls.pb_lan_station_cfg !== lanCfg) fail('boot watchdog must preserve valid pb_lan_station_cfg on first auto-retry');
    if ('pb_print_route' in pass1.ls) fail('boot watchdog should strip invalid pb_print_route');
    const passNative = runWatchdog({}, true);
    if (passNative.nativeReloads.length !== 1 || passNative.nativeReloads[0] !== true) fail('boot watchdog on iOS should prefer __PBLocal.reloadBooth(true)');
    const pass2 = runWatchdog({ pb_boot_rec_v1: '1' });
    if (pass2.getReloads() !== 0) fail('boot watchdog second failure must not reload-loop');
    if (!/recover/i.test(pass2.ctaEl.textContent)) fail('boot watchdog should update Tap-to-start CTA on persistent boot failure');
    pass2.startEl.dispatchEvent({ type: 'pointerup' });
    pass2.startEl.dispatchEvent({ type: 'click' });
    if (pass2.getReloads() !== 1) fail('boot watchdog Tap-to-start fallback pointerup+click must trigger recovery reload exactly once');
  }
}

if (bad) { console.error(bad + ' problem(s).'); process.exit(1); }
console.log('OK: bridge parts use var, guard early reads, and full booth boot succeeds across iPad/Android Print Station & Desktop.');
