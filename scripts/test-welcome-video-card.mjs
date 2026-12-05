// Verifies Idle video / Poster + movable Branded Card overlay, preset Top/Center/Bottom
// and fine X/Y sliders, "Welcome to" card layout sharing, transparent PNG layering over video,
// Setup preview / Live stage / Guest screen / Tablet bridge, and setup persistence.
//
//   node scripts/test-welcome-video-card.mjs      exit 1 on any failure
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

let bad = 0;
const fail = (m) => { bad++; console.error('FAIL:', m); };
const ok = (m) => console.log('PASS:', m);
const assert = (cond, msg) => { if (!cond) fail(msg); };

// 1. Static DOM & CSS structure verification in protected/booth.html
for (const token of [
  'id="attractPosterCardToggle"',
  'id="welcomeCardOverlay"',
  'id="welcomePvCardOverlay"',
  'id="wpvXYRow"',
  'id="wpvPosX"',
  'id="wpvPosXVal"',
  'id="wpvPosY"',
  'id="wpvPosYVal"',
  'id="gCard"'
]) {
  assert(built.includes(token), 'missing expected element ' + token + ' in protected/booth.html');
}
const posterRowPos = built.indexOf('id="attractPosterRow"');
const cardOptsPos = built.indexOf('id="welcomeCardOptions"');
assert(posterRowPos > 0 && cardOptsPos > posterRowPos, '#attractPosterRow must precede #welcomeCardOptions so card styling opens cleanly below the idle-video card');
assert(built.includes('.welcome-overlay.slide-fade img:not(.welcome-card-overlay)'), 'slide-fade must not fade .welcome-card-overlay');
assert(built.includes('body.welcome-fit-contain .welcome-overlay img:not(.welcome-card-overlay)'), 'welcome-fit-contain must not override .welcome-card-overlay object-fit');
assert(built.includes('body .welcome-overlay img.welcome-card-overlay'), 'missing live .welcome-card-overlay absolute layering CSS');
assert(built.includes('.welcome-pv-frame img.welcome-card-overlay'), 'missing Setup preview .welcome-card-overlay layering CSS');
ok('Built DOM elements, ordering, and CSS layering rules verified in protected/booth.html');

// 2. Functional VM runtime test on assembled protected/booth.html
const scripts = [];
const sre = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi;
let sm;
while ((sm = sre.exec(built))) {
  if (!/src\s*=/.test(sm[0].slice(0, sm[0].indexOf('>')))) scripts.push(sm[1]);
}

const makeEl = (tag = 'div', id = '', defaultParent = null, datasetInit = {}) => {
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
    toggle(x, f) {
      if (f === undefined) { if (this._set.has(x)) { this._set.delete(x); return false; } this._set.add(x); return true; }
      if (f) this._set.add(x); else this._set.delete(x);
      return !!f;
    },
    contains(x) { return this._set.has(x); }
  };
  let cleared = false;
  let fillRectCalls = [];
  let textCalls = [];
  const ctx2d = new Proxy({}, {
    get: (t, p) => {
      if (p === 'canvas') return el;
      if (p === 'clearRect') return (...args) => { cleared = true; el._ops.push(['clearRect', ...args]); };
      if (p === 'fillRect') return (...args) => { fillRectCalls.push({ style: ctx2d.fillStyle, args }); el._ops.push(['fillRect', ctx2d.fillStyle, ...args]); };
      if (p === 'fillText') return (txt, x, y) => { textCalls.push({ txt: String(txt), x, y }); };
      if (p === 'measureText') return (txt) => ({
        width: String(txt || '').length * 14,
        actualBoundingBoxAscent: 24,
        actualBoundingBoxDescent: 6
      });
      if (p === 'getImageData' || p === 'createImageData') {
        return (a, b, c, d) => {
          const w = c || a || 1, h = d || b || 1;
          return { data: new Uint8ClampedArray(Math.max(4, w * h * 4)), width: w, height: h };
        };
      }
      if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => ({ addColorStop() {} });
      return () => {};
    }
  });
  const el = {
    tagName: tag.toUpperCase(), id, value: '', textContent: '', innerHTML: '',
    hidden: false, checked: false, disabled: false, complete: true,
    width: 300, height: 150, clientWidth: 810, clientHeight: 1440,
    offsetWidth: 810, offsetHeight: 1440, offsetParent: defaultParent,
    scrollWidth: 810, scrollHeight: 1440, style, classList,
    dataset: Object.assign({}, datasetInit), children: [], childNodes: [], options: [], files: [],
    parentNode: defaultParent, parentElement: defaultParent,
    nextSibling: null, nextElementSibling: null, previousSibling: null, previousElementSibling: null,
    firstChild: null, firstElementChild: null, lastChild: null,
    _ops: [],
    get _cleared() { return cleared; },
    get _fillRects() { return fillRectCalls; },
    get _texts() { return textCalls; },
    get src() { return attrs.src || ''; },
    set src(v) { attrs.src = String(v); },
    addEventListener(ev, fn) { (this._listeners = this._listeners || {})[ev] = (this._listeners[ev] || []).concat(fn); },
    removeEventListener(ev, fn) { if (this._listeners && this._listeners[ev]) this._listeners[ev] = this._listeners[ev].filter((f) => f !== fn); },
    dispatchEvent(e) {
      const ev = Object.assign({ target: el, preventDefault() {}, stopPropagation() {} }, e);
      const list = (this._listeners && this._listeners[ev.type]) || [];
      list.forEach((f) => f.call(el, ev));
      return true;
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k] ?? null; },
    removeAttribute(k) { delete attrs[k]; },
    hasAttribute(k) { return k in attrs; },
    appendChild(c) { if (c && typeof c === 'object') { c.parentNode = el; c.parentElement = el; this.children.push(c); } return c; },
    append(...a) { a.forEach((c) => this.appendChild(c)); },
    prepend(...a) { a.forEach((c) => this.appendChild(c)); },
    before() {}, after() {}, insertBefore(c) { return this.appendChild(c); },
    insertAdjacentHTML() {}, insertAdjacentElement() {},
    removeChild(c) { return c; }, remove() {}, replaceWith() {}, replaceChildren() { this.children = []; },
    cloneNode() { return makeEl(tag, '', defaultParent); },
    focus() {}, blur() {}, click() {}, select() {}, scrollIntoView() {},
    closest(sel) {
      if (sel === '[data-wpv-pos]' && el.dataset.wpvPos) return el;
      if (sel === '[data-attract]' && el.dataset.attract) return el;
      return null;
    },
    matches() { return false; }, contains() { return false; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 810, bottom: 1440, width: 810, height: 1440 }; },
    getContext() { return ctx2d; },
    toDataURL(mime) {
      const m = mime || 'image/png';
      return 'data:' + m + ';base64,' + Buffer.from(JSON.stringify({
        w: el.width, h: el.height, cleared, fillCount: fillRectCalls.length,
        texts: textCalls.map((t) => ({ txt: t.txt, y: Math.round(t.y) }))
      })).toString('base64');
    },
    toBlob(cb) { cb && cb(new Blob()); },
    play() { return Promise.resolve(); }, pause() {}, load() {},
    querySelector(sel) {
      if (sel === '[data-wpv-pos]') return el.children.find((c) => c.dataset.wpvPos) || null;
      return el.children[0] || makeEl('div', '', el);
    },
    querySelectorAll(sel) {
      if (sel === '[data-wpv-pos]') return el.children.filter((c) => c.dataset.wpvPos);
      if (sel === '.chip') return el.children.filter((c) => c.classList.contains('chip'));
      if (sel === '[data-wpv-target]') return el.children.filter((c) => c.dataset.wpvTarget);
      return el.children;
    }
  };
  return el;
};

const ls = {};
const body = makeEl('body'); body.parentNode = body; body.parentElement = body;
const byId = new Map();
const getById = (id) => {
  if (!byId.has(id)) {
    const tag = /Canvas/i.test(id) ? 'canvas' : /Video/i.test(id) ? 'video' : /Img|Preview|Overlay/i.test(id) ? 'img' : 'div';
    byId.set(id, makeEl(tag, id, body));
  }
  return byId.get(id);
};

// Pre-populate snap buttons so Top / Center / Bottom clicks work in the mock
const snapGroup = getById('wpvSnapGroup');
const btnTop = makeEl('button', '', snapGroup, { wpvPos: 'top' });
const btnCenter = makeEl('button', '', snapGroup, { wpvPos: 'center' });
const btnBottom = makeEl('button', '', snapGroup, { wpvPos: 'bottom' });
snapGroup.append(btnTop, btnCenter, btnBottom);

const posX = getById('wpvPosX'); posX.value = '50';
const posY = getById('wpvPosY'); posY.value = '50';
const tabSetup = getById('tabSetup'); // visible in Setup
const tabSession = getById('tabSession');
const startScreen = getById('startScreen'); startScreen.classList.add('gone');

const rafQueue = [];
const doc = {
  documentElement: makeEl('html', '', body), body, head: makeEl('head', '', body),
  hidden: false, visibilityState: 'visible', readyState: 'complete', activeElement: body, cookie: '',
  fonts: { ready: Promise.resolve(), load: () => Promise.resolve([]), add() {} }, write() {},
  getElementById: getById, querySelector: () => makeEl('div', '', body), querySelectorAll: () => [],
  getElementsByTagName: () => [], getElementsByClassName: () => [],
  createElement: (tag) => makeEl(tag, '', body),
  createElementNS: (_ns, tag) => makeEl(tag, '', body),
  createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
  createComment: (t) => ({ nodeType: 8, textContent: String(t), parentNode: body }),
  createDocumentFragment: () => makeEl('frag', '', body),
  addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
  execCommand() { return false; }
};

const win = {
  document: doc, location: { href: 'http://127.0.0.1:4123/', origin: 'http://127.0.0.1:4123', pathname: '/', search: '', hash: '', protocol: 'http:', host: '127.0.0.1:4123', hostname: '127.0.0.1', port: '4123' },
  navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0', platform: 'Win32', maxTouchPoints: 0, language: 'en-US', languages: ['en-US'], onLine: true, mediaDevices: { enumerateDevices: () => Promise.resolve([]), getUserMedia: () => Promise.reject(new Error('no cam')), addEventListener() {} }, sendBeacon: () => true, clipboard: { writeText: () => Promise.resolve() } },
  localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; }, clear: () => { for (const k in ls) delete ls[k]; }, key: (i) => Object.keys(ls)[i] || null, get length() { return Object.keys(ls).length; } },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {}, clear() {} },
  innerWidth: 810, innerHeight: 1440, devicePixelRatio: 2, screen: { width: 810, height: 1440 },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
  getComputedStyle: () => new Proxy({}, { get: () => '' }),
  requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
  cancelAnimationFrame: () => {},
  setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
  addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
  scrollTo() {}, open: () => null, focus() {}, postMessage() {},
  fetch: () => Promise.resolve({ ok: false, status: 503, text: () => Promise.resolve(''), json: () => Promise.resolve({}) }),
  Image: class { constructor() { this.naturalWidth = 0; this.naturalHeight = 0; } set src(v) { this._src = v; } get src() { return this._src || ''; } },
  Audio: class { play() { return Promise.resolve(); } pause() {} },
  Blob: globalThis.Blob, File: globalThis.File || class {}, FileReader: class { readAsDataURL() {} },
  URL: globalThis.URL, URLSearchParams: globalThis.URLSearchParams, AbortController: globalThis.AbortController, AbortSignal: globalThis.AbortSignal,
  Event: globalThis.Event, CustomEvent: globalThis.CustomEvent || class extends globalThis.Event {},
  ResizeObserver: class { observe() {} disconnect() {} },
  IntersectionObserver: class { observe() {} disconnect() {} },
  MutationObserver: class { observe() {} disconnect() {} },
  performance: { now: () => Date.now() },
  crypto: globalThis.crypto, btoa: globalThis.btoa, atob: globalThis.atob,
  TextEncoder: globalThis.TextEncoder, TextDecoder: globalThis.TextDecoder,
  console,
  __PB: { desktop: { v: '1.1.151', os: 'win32' }, offline: true, type: 'rental', label: 'Birthday Booth', extras: { vintage: true, video: true } }
};
win.window = win; win.self = win; win.top = win; win.parent = win; win.globalThis = win; doc.defaultView = win;

const ctx = vm.createContext(win);
const hookSnippet = `
  window.__testApi = {
    get: (expr) => eval(expr),
    set: (k, v) => { eval(k + ' = v'); },
    setAttractModeUI: (...a) => setAttractModeUI(...a),
    renderWelcome: (...a) => renderWelcome(...a),
    renderWelcomeForViewport: (...a) => renderWelcomeForViewport(...a),
    refreshWelcome: (...a) => refreshWelcome(...a),
    snapshotSetup: (...a) => snapshotSetup(...a),
    applySetup: (...a) => applySetup(...a)
  };
`;
for (const code of scripts) {
  const patched = code.includes('function renderWelcomeSurface(')
    ? code.replace(/window\.__pbMainBooted\s*=\s*true;/, 'window.__pbMainBooted = true;\n' + hookSnippet)
    : code;
  vm.runInContext(patched, ctx);
}
const api = win.__testApi;
assert(!!api, 'test harness should mount __testApi inside booth main IIFE');

const decodeCanvasMeta = (dataUrl) => {
  const b64 = String(dataUrl || '').split(',')[1] || '';
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
};

// --- Test A: Branded card mode + Top/Center/Bottom + X/Y sliders + "Welcome to" spacing ---
api.set('welcomeSampleOn', false);
api.setAttractModeUI('card');
api.renderWelcome();
const cardRectInit = api.get('welcomeCardRect');
assert(cardRectInit && cardRectInit.w > 0 && cardRectInit.h > 0, 'card mode should compute welcomeCardRect');
assert(getById('welcomeCardArrangeBar').hidden === false, 'card mode should show #welcomeCardArrangeBar');
assert(getById('welcomeCardOverlay').style.display === 'none', 'card mode must keep #welcomeCardOverlay hidden');
assert(getById('welcomePvCardOverlay').style.display === 'none', 'card mode must keep #welcomePvCardOverlay hidden');

// Check "Welcome to" spacing on rendered card canvas
const cardMeta = decodeCanvasMeta(api.get('welcomeDataUrl'));
const welcomeToTxt = cardMeta.texts.find((t) => t.txt === 'Welcome to');
const titleTxt = cardMeta.texts.find((t) => t.txt === 'Photobooth');
assert(welcomeToTxt && titleTxt && (titleTxt.y - welcomeToTxt.y) >= 30,
  'Welcome to and Photobooth should have clean vertical separation (got ' + JSON.stringify({ welcomeToTxt, titleTxt }) + ')');
ok('Branded card mode renders with adjusted "Welcome to" spacing and visible arrange bar');

// --- Test B: Idle video / Poster WITHOUT branded card (default off) ---
api.set('attractPlaylist', [{ id: 'vid1', url: 'blob:idle-birthday.mp4', type: 'video', name: 'LEONCIA.mp4' }]);
api.set('attractPosterUrl', 'blob:idle-birthday.mp4');
api.set('attractPosterType', 'video');
api.set('attractPosterCardOn', false);
api.setAttractModeUI('poster');
api.renderWelcome();
api.refreshWelcome();
assert(getById('welcomeCardOptions').style.display === 'none', 'poster-only mode hides #welcomeCardOptions');
assert(getById('welcomeCardArrangeBar').hidden === true, 'poster-only mode hides #welcomeCardArrangeBar');
assert(getById('welcomeCardOverlay').style.display === 'none', 'poster-only mode hides #welcomeCardOverlay');
assert(getById('welcomePvCardOverlay').style.display === 'none', 'poster-only mode hides #welcomePvCardOverlay');
assert(getById('welcomeVideoPreview').style.display === '', 'poster-only mode plays #welcomeVideoPreview in Setup');
assert(getById('welcomePreview').style.display === 'none', 'poster-only mode hides #welcomePreview while video plays');
ok('Idle video / Poster mode (without branded card) preserves existing behavior cleanly');

// --- Test C: Turn ON "Show branded card over video / poster" ---
const cardToggle = getById('attractPosterCardToggle');
cardToggle.checked = true;
cardToggle.dispatchEvent({ type: 'change' });

const ovUrl = api.get('welcomeCardOverlayUrl');
assert(ovUrl.startsWith('data:image/png;base64,'), 'poster+card overlay must export transparent PNG (got ' + ovUrl.slice(0, 32) + ')');
const ovMeta = decodeCanvasMeta(ovUrl);
assert(ovMeta.cleared === true, 'poster+card overlay canvas must clearRect to transparent (no opaque backdrop)');
const ovWelcomeTo = ovMeta.texts.find((t) => t.txt === 'Welcome to');
const ovTitle = ovMeta.texts.find((t) => t.txt === 'Photobooth');
assert(ovWelcomeTo && ovTitle && (ovTitle.y - ovWelcomeTo.y) === (titleTxt.y - welcomeToTxt.y),
  'poster+card overlay must preserve the exact adjusted "Welcome to" distance (' + (ovTitle.y - ovWelcomeTo.y) + ' vs ' + (titleTxt.y - welcomeToTxt.y) + ')');

assert(getById('welcomeCardOptions').style.display === '', 'poster+card mode shows #welcomeCardOptions');
assert(getById('welcomeCardCustomBlock').style.display === '', 'poster+card mode shows #welcomeCardCustomBlock');
assert(getById('welcomeCardArrangeBar').hidden === false, 'poster+card mode shows #welcomeCardArrangeBar');
assert(getById('welcomePvInteract').hidden === false, 'poster+card mode enables #welcomePvInteract drag boxes');
assert(getById('welcomeVideoPreview').style.display === '', 'Setup preview keeps #welcomeVideoPreview playing underneath');
assert(getById('welcomePvCardOverlay').style.display === '', 'Setup preview displays #welcomePvCardOverlay over the video');
assert(getById('welcomePvCardOverlay').src === ovUrl, 'Setup #welcomePvCardOverlay carries the transparent PNG');

// Live Photo Session check: video plays, card overlay sits on top, duplicate standalone CTA is hidden!
tabSetup.classList.add('hidden');
tabSession.classList.remove('hidden');
api.refreshWelcome();
assert(getById('welcomeVideo').style.display === 'block', 'Live session plays #welcomeVideo');
assert(getById('welcomeCardOverlay').style.display === 'block', 'Live session shows #welcomeCardOverlay over #welcomeVideo');
assert(getById('welcomeCardOverlay').src === ovUrl, 'Live #welcomeCardOverlay carries the transparent PNG');
assert(getById('welcomeCtaOverlay').style.display === 'none', 'Live session hides standalone #welcomeCtaOverlay so CTA is not duplicated');
assert(getById('welcomePulse').style.display === '', 'Live session positions #welcomePulse on the card CTA button');
ok('Idle video + Branded card renders transparent PNG with identical "Welcome to" spacing over looping video with zero duplicate CTA');

// --- Test D: Preset positions (Top / Center / Bottom) + Fine X/Y sliders over video ---
tabSetup.classList.remove('hidden');
snapGroup.dispatchEvent({ type: 'click', target: btnBottom });
const yAfterBottom = api.get('welcomeCardY');
assert(yAfterBottom > 0.65, 'Bottom preset should place card in lower region (got ' + yAfterBottom + ')');
assert(btnBottom.classList.contains('on'), 'Bottom preset pill should be highlighted active');
assert(Number(posY.value) >= 82, 'Y slider should sync to bottom position (got ' + posY.value + ')');

snapGroup.dispatchEvent({ type: 'click', target: btnTop });
const yAfterTop = api.get('welcomeCardY');
assert(yAfterTop < 0.35, 'Top preset should place card in upper region (got ' + yAfterTop + ')');
assert(btnTop.classList.contains('on'), 'Top preset pill should be highlighted active');
assert(Number(posY.value) <= 18, 'Y slider should sync to top position (got ' + posY.value + ')');

// Fine Y slider input (fastDrag) -> should draw to welcomePvDragCanvas and temporarily hide welcomePvCardOverlay
posY.value = '80';
posY.dispatchEvent({ type: 'input' });
rafQueue.splice(0, rafQueue.length).forEach((fn) => fn());
assert(getById('welcomePvDragCanvas').hidden === false, 'fastDrag via Y slider should show #welcomePvDragCanvas');
assert(getById('welcomePvCardOverlay').style.visibility === 'hidden', 'fastDrag over video must hide #welcomePvCardOverlay to avoid ghost card');
assert(getById('wpvPosYVal').textContent === '80%', 'Y slider readout updates live to 80%');

// Fine Y slider commit (change) -> renders full PNG and restores #welcomePvCardOverlay visibility
posY.dispatchEvent({ type: 'change' });
assert(getById('welcomePvDragCanvas').hidden === true, 'committing Y slider hides #welcomePvDragCanvas');
assert(getById('welcomePvCardOverlay').style.visibility === '', 'committing Y slider restores #welcomePvCardOverlay visibility');

// Fine X slider with scaled-down card so X has wide horizontal range
api.set('welcomeCardScale', 0.7);
api.renderWelcome();
posX.value = '15';
posX.dispatchEvent({ type: 'change' });
const xAfterLeft = api.get('welcomeCardX');
posX.value = '85';
posX.dispatchEvent({ type: 'change' });
const xAfterRight = api.get('welcomeCardX');
assert(xAfterLeft < 0.45 && xAfterRight > 0.55, 'Fine X slider should smoothly move card left/right (got ' + xAfterLeft + ' -> ' + xAfterRight + ')');
ok('Top / Center / Bottom presets and fine X / Y sliders move card smoothly over idle video without ghosting');

// --- Test E: Snapshot & Apply Setup persistence ---
const saved = api.snapshotSetup();
assert(saved.attractMode === 'poster', 'snapshotSetup saves attractMode=poster');
assert(saved.attractPosterCardOn === true, 'snapshotSetup saves attractPosterCardOn=true');
assert(typeof saved.welcomeCardX === 'number' && typeof saved.welcomeCardY === 'number', 'snapshotSetup saves custom X/Y card position');

api.set('attractPosterCardOn', false);
api.setAttractModeUI('card');
api.set('welcomeCardX', null);
api.set('welcomeCardY', null);
api.set('welcomeCardScale', 1);
api.applySetup(saved, null);
assert(api.get('attractMode') === 'poster', 'applySetup restores attractMode=poster');
assert(api.get('attractPosterCardOn') === true, 'applySetup restores attractPosterCardOn=true');
assert(getById('attractPosterCardToggle').checked === true, 'applySetup syncs #attractPosterCardToggle checkbox');
assert(Math.abs(api.get('welcomeCardX') - saved.welcomeCardX) < 0.001, 'applySetup restores welcomeCardX');
assert(Math.abs(api.get('welcomeCardY') - saved.welcomeCardY) < 0.001, 'applySetup restores welcomeCardY');
ok('snapshotSetup() and applySetup() persist and restore attractPosterCardOn and custom card position');

// --- Test F: renderWelcomeForViewport transparent (2nd monitor) vs compositeBackdrop (Tablet Bridge) ---
const guestOv = api.renderWelcomeForViewport(1080, 1920);
assert(guestOv && guestOv.dataUrl.startsWith('data:image/png;base64,'), 'renderWelcomeForViewport returns transparent PNG for 2nd monitor guest screen');
const tabletFlat = api.renderWelcomeForViewport(1080, 1920, { compositeBackdrop: true });
assert(tabletFlat && tabletFlat.dataUrl.startsWith('data:image/jpeg;base64,'), 'renderWelcomeForViewport({ compositeBackdrop: true }) returns flat JPEG for tablet bridge');
ok('Viewport-fitted transparent overlay (2nd monitor) and composited fallback (tablet bridge) verified');

if (bad) {
  console.error('\nFAILED: ' + bad + ' assertion(s) failed.');
  process.exit(1);
}
console.log('\nALL WELCOME IDLE-VIDEO + BRANDED CARD CHECKS PASSED.');
