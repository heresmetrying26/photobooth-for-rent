// Verifies that Setup > Result & QR screen (custom background, portrait/landscape bg, QR-own bg,
// custom/match-welcome photo window, Live-Cam Card floating-top buttons, Icon Share tiles,
// on-demand QR sheet, logo, footer, delete button, reveal animation, and Setup pvScreenWH)
// flows end-to-end from protected/src/bridge/tablet-bridge.js into desktop/lib/guest-bridge.mjs.
// Run: node scripts/test-tablet-result-design.mjs
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { guestBridgeHtml } from '../desktop/lib/guest-bridge.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BOOTH_SRC = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
const BOOTH_BUILT = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const BRIDGE_SRC = readFileSync(join(ROOT, 'protected', 'src', 'bridge', 'tablet-bridge.js'), 'utf8');

function grabFunction(text, name) {
  const at = text.indexOf('function ' + name + '(');
  assert(at >= 0, 'expected function ' + name + ' in booth.src.html');
  let i = text.indexOf('{', at), depth = 0;
  for (; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1);
  }
  throw new Error('unterminated function ' + name);
}

// ---- Guest page harness (runs the real guestBridgeHtml script) ----
const GUEST_HTML = guestBridgeHtml('tok123');
const GUEST_SCRIPT = /<script>\n?([\s\S]*?)\n?<\/script>/.exec(GUEST_HTML)[1];

function makeGuestEl() {
  const classes = new Set();
  const props = {};
  return {
    offsetHeight: 200,
    offsetWidth: 200,
    style: {
      props,
      setProperty(k, v) { props[k] = String(v); },
      removeProperty(k) { delete props[k]; },
      getPropertyValue(k) { return props[k] || ''; },
      cssText: ''
    },
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, f) => { const on = f === undefined ? !classes.has(c) : !!f; if (on) classes.add(c); else classes.delete(c); return on; },
      contains: (c) => classes.has(c)
    },
    attrs: {}, children: [], textContent: '', innerHTML: '', disabled: false,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    appendChild(c) { this.children.push(c); return c; },
    append(...cs) { cs.forEach((c) => this.children.push(c)); },
    addEventListener() { },
    getBoundingClientRect: () => ({ left: 100, top: 100, width: 240, height: 80 }),
    querySelector() { return null; },
    has: (c) => classes.has(c)
  };
}

function makeGuestPage(width, height) {
  const els = {};
  const sockets = [];
  const timers = [];
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
    send(d) { this.sent.push(JSON.parse(d)); }
  }
  const win = { innerWidth: width, innerHeight: height, devicePixelRatio: 1, addEventListener() { } };
  const doc = {
    getElementById: (id) => els[id] || (els[id] = makeGuestEl()),
    createElement: (tag) => Object.assign(makeGuestEl(), { tagName: String(tag || '').toUpperCase() }),
    addEventListener() { },
    body: makeGuestEl(),
    documentElement: makeGuestEl()
  };
  const ctx = {
    console, JSON, Math, Number, String, Array, Object, Date, RegExp, parseFloat, parseInt, isNaN, isFinite,
    Promise, Uint8Array, atob,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() { },
    window: win, location: { protocol: 'http:', host: '127.0.0.1:47777' }, WebSocket: FakeSocket,
    Image: function () { },
    document: doc
  };
  vm.createContext(ctx);
  vm.runInContext(GUEST_SCRIPT, ctx);
  const ws = sockets[0];
  ws.onopen();
  return {
    els, body: doc.body, ws, timers,
    msg: (o) => ws.onmessage({ data: JSON.stringify(o) }),
    actions: () => ws.sent.filter((m) => m.type === 'action')
  };
}

// ---- Laptop bridge harness (runs real tablet-bridge.js + real Result design helpers from booth.src.html) ----
const HELPER_CODE = [
  'resBrandAssetUrl', 'resBrandAssetImg', 'getResWelcomeLogoId', 'getResBrandLogoUrl', 'getResBrandLogoImg',
  'resShapeOf', 'resImgShape', 'resDesignShape', 'resLayoutAdapts', 'resBgIdPick', 'resBgIdFor', 'resCssUrl', 'resBgAdapts', 'resWinOnPicture',
  'resBrandBgCss', 'resBrandFooterCss', 'getResLogoBoxPct', 'clampResWin', 'getActiveResWin', 'rbHexContrast',
  'pvScreenWH'
].map((n) => grabFunction(BOOTH_SRC, n)).join('\n');

const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function makeBridgeHarness({ viewport = { vw: 800, vh: 1280 }, qrMatchWelcome = true, resBrand, resWin, resBtn, assets = {}, qrPopPhase = '' } = {}) {
  const pushed = [];
  const events = [];
  const uploads = [];
  let uploadSeq = 0;
  let resetCalls = 0;
  let toastMsg = '';
  let onActionCb = null;

  const qrSlot = {
    dataset: { kind: 'photo' },
    querySelector: (sel) => sel === '.qr-img' ? { src: PNG_1X1 } : (sel === '.qr-caption' ? { textContent: 'Your photo & GIF' } : null)
  };
  const fakeDoc = {
    body: { classList: { contains: () => false } },
    documentElement: { style: { getPropertyValue: () => '' } },
    getElementById: (id) => {
      if (id === 'qrSectionTitle') return { textContent: 'Your photo is ready' };
      if (id === 'paySheet') return { hidden: true };
      return null;
    }
  };
  const ctx = {
    console, JSON, Math, Number, String, Array, Object, Date, RegExp, Promise, Set, Map, Error, Event,
    parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    window: {
      innerWidth: 1366, innerHeight: 768,
      pb4u: {
        bridge: {
          info: () => Promise.resolve({ ok: true, port: 47777, connected: true, guestConnected: true }),
          onStatus: () => {},
          onAction: (cb) => { onActionCb = cb; },
          pushState: (st) => pushed.push(st),
          sendEvent: (ev) => events.push(ev),
          camCmd: () => {}
        }
      }
    },
    document: fakeDoc,
    fetch: async (url, opts) => {
      if (String(url).startsWith('data:')) {
        return { ok: true, blob: async () => ({ type: 'image/png', size: 10 }) };
      }
      if (String(url).includes('/media/')) {
        uploadSeq++;
        uploads.push({ url, contentType: opts && opts.headers && opts.headers['content-type'] });
        return { ok: true, json: async () => ({ ok: true, seq: uploadSeq }) };
      }
      return { ok: false };
    },
    DESKTOP: true,
    TABLET_LOCAL: false,
    LANREMOTE: false,
    isMobileOS: () => false,
    ASSETS: assets,
    state: 'result',
    shotCanvases: [{}, {}, {}],
    sess: null,
    pickOpen: false,
    pickIdx: 0,
    pickKeys: [],
    pickBackAllowed: false,
    pickTierMode: false,
    pickTierFilter: '',
    guestWelcomeStyle: 'full',
    welcomeOn: true,
    welcomeDataUrl: '',
    welcomeGeo: { W: 1280, H: 800 },
    attractMode: 'camera',
    attractPlaylist: [],
    attractPosterUrl: '',
    attractPosterType: 'image',
    attractPosterFit: 'cover',
    readyOverlay: { classList: { contains: () => false } },
    readySub: { textContent: '' },
    printSection: { classList: { contains: () => false } },
    printPrefs: { guestBtn: true, guestCopies: false, copies: 1, printFirst: false },
    printSize: '4x6',
    printing: false,
    printQueued: 0,
    maxCopies: () => 5,
    printLimits: () => ({ se: 0, ev: 0 }),
    printTxt: (k) => (k === 'txtPrinting' ? 'Printing…' : 'Print'),
    willAutoPrint: () => false,
    qrPopOn: !!qrPopPhase,
    qrPop: { phase: qrPopPhase },
    hideQrOn: false,
    shareStationOn: false,
    printFirstHolding: false,
    qrGuideSlotInfo: (el) => ({ label: (el.querySelector('.qr-caption') || {}).textContent || '', sub: [] }), qrNoteNow: () => '',
    qrResults: { querySelectorAll: () => [qrSlot] },
    filmTrack: { children: [{ classList: { contains: () => false } }, { classList: { contains: () => false } }, { classList: { contains: () => false } }] },
    previewCanvas: { width: 600, height: 1800, style: { display: 'block' }, toDataURL: () => PNG_1X1 },
    currentDeviceId: 'webcam1',
    guestLooksOn: false,
    guestLookOpen: false,
    filterKey: 'none',
    FILTER_LABELS: { none: 'Normal' },
    currentFolderLink: '',
    gvPrivate: () => true,
    mirrorPreview: () => true,
    currentDateLabel: () => 'Dec 5, 2026',
    labelInput: { value: 'Family Christmas Party' },
    countingDown: false,
    retakeBtn: { hidden: true, textContent: 'Retake' },
    doneBtn: { hidden: true, textContent: 'Done' },
    liveFilterCss: () => '',
    livePreviewCss: () => '',
    currentBoxAspect: () => 0.75,
    camAspect: () => 4 / 3,
    shotsNeeded: () => 3,
    layoutDef: () => ({ name: 'Strip' }),
    shotThumb: () => PNG_1X1,
    qrMatchWelcome,
    resultBgDataUrl: PNG_1X1,
    getWelcomeThemeTokens: () => ({
      fillCardColor: '#FAF7F2', ink: '#1C1A1E', soft: '#6B666C',
      cardBorder: 'rgba(28,26,30,.12)', radius: 28, btnColor: '#C93D27', btnInk: '#ffffff',
      decoStyle: 'none', decoSecondary: '#F28DA0', titleFont: 'Fraunces, serif'
    }),
    getPrintBtnStyleTokens: () => ({ bg: '#2B6CB0', ink: '#ffffff', border: '0 solid transparent' }),
    resBgSoftUrl: () => PNG_1X1,
    resBrand: Object.assign({
      bgId: '', bgName: '', bgFit: 'cover', bgColor: '',
      bgPortId: '', bgPortName: '', qrBgId: '', qrBgName: '', qrBgPortId: '', qrBgPortName: '',
      logoId: '', logoName: '', logoUseWelcome: false, logoW: 24, logoX: null, logoY: 3, logoAlign: 'center',
      footerId: '', footerName: '', footerH: 7, footerFit: 'tile', footerOn: 'result', madeFor: ''
    }, resBrand || {}),
    resWin: Object.assign({ mode: 'off', useWelcomeCard: true, x: 6, y: 14, w: 88, h: 44, r: 2, fit: 'contain' }, resWin || {}),
    resBtn: Object.assign({
      layout: 'default', scale: 100, radius: 22, font: '', tileInk: '', labelInk: '', hideCardBox: false, showDeleteBtn: false,
      posX: null, posY: null,
      scanBg: '', scanIcon: '', scanHeading: 'SCAN', scanCaption: 'SCAN TO DOWNLOAD YOUR PHOTOS',
      printIcon: '', printHeading: '', printCaption: '',
      doneBg: '', doneIcon: '', doneHeading: '', doneCaption: ''
    }, resBtn || {}),
    camWin: { x: 6, y: 12, w: 88, h: 42, r: 2 },
    localGuestOpen: () => false,
    qrGeneration: 1,
    lastSessionThumbUrl: 'data:image/jpeg;base64,abc',
    syncWelcomeLastThumb: () => {},
    resetForNextGuest: () => { resetCalls++; },
    showToast: (m) => { toastMsg = m; }
  };
  vm.createContext(ctx);
  vm.runInContext(HELPER_CODE + '\n' + BRIDGE_SRC, ctx);
  ctx.tabletBridge.port = 47777;
  ctx.tabletBridge.guestConnected = true;
  ctx.tabletBridge.viewport = viewport;
  return {
    ctx, pushed, events, uploads,
    getResetCalls: () => resetCalls,
    getToast: () => toastMsg,
    triggerAction: (act) => onActionCb && onActionCb(act)
  };
}

// ---- Test 1: Exact screenshot scenario (Portrait tablet + Live-Cam Card + Custom Photo Window 95%x32% + Custom BG + Logo + Thermal Feed) ----
{
  const h = makeBridgeHarness({
    viewport: { vw: 800, vh: 1280 },
    assets: {
      aBgPort123456: { url: PNG_1X1, img: { naturalWidth: 1080, naturalHeight: 1920 } },
      aLogo12345678: { url: PNG_1X1, img: { naturalWidth: 400, naturalHeight: 120 } }
    },
    resBrand: { bgId: 'aBgPort123456', bgFit: 'cover', logoId: 'aLogo12345678', logoW: 28, logoY: 2, madeFor: 'portrait' },
    resWin: { mode: 'custom', x: 2.5, y: 20, w: 95, h: 32, r: 2, fit: 'contain' },
    resBtn: { layout: 'floating-top', hideCardBox: true, radius: 50, doneBg: '#D4425C', scale: 100 }
  });
  await h.ctx.buildAndPushTabletState();
  assert.equal(h.pushed.length, 1, 'pushed state to tablet');
  const st = h.pushed[0];
  assert(st.resBg && st.resBg.hasCustom, 'sends custom result background');
  assert(st.resBg.url.startsWith('/media/resbg_custom'), 'uploads custom result background via bridge media');
  assert.equal(st.resBg.adapted, false, 'portrait background on portrait tablet is not blurred/adapted');
  assert.deepEqual(JSON.parse(JSON.stringify(st.resWin)), { x: 2.5, y: 20, w: 95, h: 32, r: 2, fit: 'contain' }, 'sends exact custom photo window');
  assert.equal(st.resBtn.layout, 'floating-top', 'sends Live-Cam Card floating-top button layout');
  assert.equal(st.resBtn.radius, 50);
  assert.equal(st.resBtn.doneBg, '#D4425C');
  assert(st.resLogo && st.resLogo.url.startsWith('/media/reslogo'), 'sends uploaded result logo');

  // Feed real payload into real guest-bridge.mjs page (portrait 800x1280)
  const pg = makeGuestPage(800, 1280);
  pg.msg({ type: 'state', state: st });
  assert.equal(pg.body.has('res-custom-bg'), true, 'tablet applies res-custom-bg');
  assert(pg.body.style.getPropertyValue('--res-bg-img').includes('/media/resbg_custom'), 'tablet --res-bg-img uses custom background');
  assert.equal(pg.body.has('res-win-on'), true, 'tablet activates res-win-on');
  assert.equal(pg.body.style.getPropertyValue('--rw-x'), '2.5%');
  assert.equal(pg.body.style.getPropertyValue('--rw-y'), '20%');
  assert.equal(pg.body.style.getPropertyValue('--rw-w'), '95%');
  assert.equal(pg.body.style.getPropertyValue('--rw-h'), '32%');
  assert.equal(pg.body.style.getPropertyValue('--rw-r'), '16px', '2% of 800px = 16px');
  assert.equal(pg.body.style.getPropertyValue('--rw-fit'), 'contain');
  assert.equal(pg.els.frame.style.getPropertyValue('width'), '', 'fitFrame does not clobber res-win-on width with inline px');
  assert.equal(pg.body.has('rb-top'), true, 'tablet activates floating-top buttons');
  assert.equal(pg.body.has('rb-nobox'), true, 'tablet hides classic QR card box');
  assert.equal(pg.body.has('rb-done-c'), true, 'tablet applies custom Done colour');
  assert.equal(pg.els.gScanBtn.has('hide'), false, 'Scan QR icon button is shown');
  assert.equal(pg.els.gScanBtn.has('rb-tilebtn'), true);
  assert.equal(pg.els.gPrintBtn.has('rb-tilebtn'), true);
  assert.equal(pg.els.gNextBtn.has('rb-tilebtn'), true);
  assert.equal(pg.els.gResBrandLogo.has('on'), true, 'Result logo is shown');

  // Tapping Scan opens on-demand QR modal; Close dismisses it
  pg.els.gScanBtn.onclick({ stopPropagation() {} });
  assert.equal(pg.body.has('g-qr-open'), true, 'tapping Scan opens on-demand QR sheet');
  pg.els.gQrClose.onclick({ stopPropagation() {} });
  assert.equal(pg.body.has('g-qr-open'), false, 'tapping Close dismisses QR sheet');

  // Thermal Printer Feed reveal animation forwarded over bridge
  h.ctx.tabletBridgePushEvent('reveal', 'receipt-feed');
  assert.deepEqual(JSON.parse(JSON.stringify(h.events[0])), { type: 'reveal', style: 'receipt-feed' });
  pg.msg(h.events[0]);
  assert.equal(pg.els.frame.has('pb-anim-receipt-feed'), true, 'tablet plays receipt-feed reveal animation');
  assert.equal(pg.els.gReceiptSlot.has('on'), true, 'tablet shows thermal printer slot lip');

  // pvScreenWH reports portrait tablet guest screen to Setup
  assert.deepEqual(JSON.parse(JSON.stringify(h.ctx.pvScreenWH())), { w: 800, h: 1280, guest: true }, 'pvScreenWH detects paired portrait tablet');
  console.log('PASS: Test 1 — Portrait tablet Live-Cam Card, Custom Photo Window, Custom BG, Logo, QR modal, Reveal & pvScreenWH');
}

// ---- Test 2: Shape adaptation (Portrait design viewed on Landscape tablet 1280x800) ----
{
  const h = makeBridgeHarness({
    viewport: { vw: 1280, vh: 800 },
    assets: {
      aBgPort123456: { url: PNG_1X1, img: { naturalWidth: 1080, naturalHeight: 1920 } }
    },
    resBrand: { bgId: 'aBgPort123456', bgFit: 'cover', madeFor: 'portrait' },
    resWin: { mode: 'custom', x: 2.5, y: 20, w: 95, h: 32, r: 2, fit: 'contain' },
    resBtn: { layout: 'floating-top', posX: 50, posY: 88, radius: 50 }
  });
  await h.ctx.buildAndPushTabletState();
  const st = h.pushed[0];
  assert(st.resWin && Math.abs(st.resWin.x - 33.3) < 0.3 && Math.abs(st.resWin.w - 33.4) < 0.3 && Math.abs(st.resWin.y - 20) < 0.01 && Math.abs(st.resWin.h - 32) < 0.01, 'portrait photo window stays on the same spot of the whole picture on a landscape tablet');
  assert.equal(st.resBtn.hasPos, false, 'portrait dragged button position adapts away on landscape tablet');
  assert.equal(st.resBg.adapted, true, 'portrait bg adapts with soft blurred backdrop on landscape tablet');
  assert.equal(st.resBg.size, 'contain, cover');
  assert(st.resBg.soft.startsWith('data:image/'), 'includes soft blur image');

  const pg = makeGuestPage(1280, 800);
  pg.msg({ type: 'state', state: st });
  assert.equal(pg.body.has('res-win-on'), true);
  assert.equal(pg.body.has('rb-pos-custom'), false);
  assert.equal(pg.body.has('rb-top'), true, 'floating-top icon style still applies cleanly');
  assert(pg.body.style.getPropertyValue('--res-bg-img').includes(', url("data:image/'), 'soft blur layer rendered behind contain bg');
  console.log('PASS: Test 2 — Shape adaptation on mismatched landscape tablet');
}

// ---- Test 3: Icon Share preset + custom dragged position + custom icon + footer + delete button ----
{
  const h = makeBridgeHarness({
    viewport: { vw: 800, vh: 1280 },
    assets: {
      aFoot12345678: { url: PNG_1X1, img: { naturalWidth: 1200, naturalHeight: 100 } }
    },
    resBrand: { bgColor: '#1E293B', footerId: 'aFoot12345678', footerH: 9, footerFit: 'tile', footerOn: 'both', madeFor: 'portrait' },
    resBtn: { layout: 'icon', hideCardBox: true, posX: 50, posY: 78, scanBg: '#0EA5E9', scanIcon: PNG_1X1, doneHeading: 'FINISH', scale: 110 }
  });
  await h.ctx.buildAndPushTabletState();
  const st = h.pushed[0];
  assert.equal(st.resBg.color, '#1E293B');
  assert.equal(st.resBtn.layout, 'icon');
  assert.equal(st.resBtn.hasPos, true);
  assert(st.resBtn.scanIcon.startsWith('/media/rb_scan'), 'custom scan icon uploaded');
  assert(st.resFooter && st.resFooter.url.startsWith('/media/resfooter') && st.resFooter.onRes && st.resFooter.onWel);

  const pg = makeGuestPage(800, 1280);
  pg.msg({ type: 'state', state: st });
  assert.equal(pg.body.has('rb-icon'), true);
  assert.equal(pg.body.has('rb-pos-custom'), true);
  assert.equal(pg.body.style.getPropertyValue('--rb-x'), '50');
  assert.equal(pg.body.style.getPropertyValue('--rb-y'), '78');
  assert(pg.els.gScanBtn.innerHTML.includes('/media/rb_scan'), 'Scan button renders custom uploaded PNG icon');
  assert.equal(pg.els.gNextBtn.textContent, 'FINISH', 'Done pill uses custom doneHeading');
  assert.equal(pg.els.gTileBrk.has('on'), true, 'line break puts Done pill below icon tiles');
  assert.equal(pg.els.gResBrandFooter.has('on-res'), true);
  assert.equal(pg.els.gResBrandFooter.has('on-wel'), true);
  assert.equal(pg.body.has('has-res-footer'), true);

  // Separate Delete button + Done pill in floating-top mode
  const hDel = makeBridgeHarness({
    viewport: { vw: 800, vh: 1280 },
    resBtn: { layout: 'floating-top', showDeleteBtn: true, doneHeading: 'All Done' }
  });
  await hDel.ctx.buildAndPushTabletState();
  const pgDel = makeGuestPage(800, 1280);
  pgDel.msg({ type: 'state', state: hDel.pushed[0] });
  assert.equal(pgDel.body.has('rb-has-del'), true);
  assert.equal(pgDel.els.gDelBtn.has('hide'), false);
  assert.equal(pgDel.els.gNextBtn.has('rb-tilebtn'), false, 'Done stays a corner pill when Delete button is separate');
  assert.equal(pgDel.els.gNextBtn.textContent, 'All Done');
  pgDel.els.gDelBtn.onclick({ stopPropagation() {} });
  assert.equal(pgDel.els.delModal.has('hide'), false, 'tapping Delete opens confirmation modal');
  pgDel.els.delConfirm.onclick({ stopPropagation() {} });
  const delAct = pgDel.actions().find((a) => a.action === 'deleteSession');
  assert(delAct, 'confirming Delete sends deleteSession action to laptop');
  hDel.triggerAction(delAct);
  assert.equal(hDel.getResetCalls(), 1, 'laptop resets for next guest on deleteSession');
  assert.equal(hDel.ctx.shotCanvases.length, 0, 'laptop clears shotCanvases on deleteSession');
  console.log('PASS: Test 3 — Icon Share, custom position, custom icon, footer, and separate Delete button');
}

// ---- Test 4: Classic Dark (qrMatchWelcome=false) with Custom BG + QR own background ----
{
  const h = makeBridgeHarness({
    viewport: { vw: 800, vh: 1280 },
    qrMatchWelcome: false,
    qrPopPhase: 'show',
    assets: {
      aBgMain123456: { url: PNG_1X1, img: { naturalWidth: 1080, naturalHeight: 1920 } },
      aQrOwn1234567: { url: PNG_1X1, img: { naturalWidth: 1080, naturalHeight: 1920 } }
    },
    resBrand: { bgId: 'aBgMain123456', qrBgId: 'aQrOwn1234567' }
  });
  await h.ctx.buildAndPushTabletState();
  const st = h.pushed[0];
  assert.equal(st.resTheme, null, 'resTheme off when qrMatchWelcome is false');
  assert(st.resBg && st.resBg.hasCustom, 'custom background still sent when qrMatchWelcome is false');
  // The separate QR picture was taken out of Setup: an old qrBgId is ignored and the QR screen follows the Result picture.
  assert.equal(st.qrOwnBg, null, 'old separate QR picture is ignored');

  const pg = makeGuestPage(800, 1280);
  pg.msg({ type: 'state', state: st });
  assert.equal(pg.body.has('res-themed'), false);
  assert.equal(pg.body.has('res-custom-bg'), true);
  assert.equal(pg.body.has('qr-own-bg'), false);
  console.log('PASS: Test 4 — Custom background with Match Welcome off; old separate QR picture ignored');
}

// ---- Test 6: background sent ahead, reveal waits for the photo, photo area stays on the picture ----
{
  const h = makeBridgeHarness({
    viewport: { vw: 1280, vh: 800 },
    qrMatchWelcome: false,
    assets: { aPoster123456: { url: PNG_1X1, img: { naturalWidth: 941, naturalHeight: 1672 } } },
    resBrand: { bgId: 'aPoster123456', madeFor: 'portrait' },
    resWin: { mode: 'custom', x: 6, y: 16.5, w: 88, h: 32 }
  });
  h.ctx.state = 'idle';
  await h.ctx.buildAndPushTabletState();
  await new Promise((r) => setTimeout(r, 30));
  await h.ctx.buildAndPushTabletState();
  const idle = h.pushed[h.pushed.length - 1];
  assert(idle.warm.length === 1 && idle.warm[0].startsWith('/media/resbg_custom'), 'Result background is sent ahead of the result');

  // Landscape screen: the area stays on the same spot of the whole picture shown in the middle.
  const land = h.ctx.getActiveResWin(1280, 800);
  const near = (a, b) => Math.abs(a - b) < 0.3;
  assert(near(land.x, 34.5) && near(land.w, 30.9) && near(land.y, 16.5) && near(land.h, 32), 'landscape photo area follows the picture: ' + JSON.stringify(land));
  const port = h.ctx.getActiveResWin(800, 1280);
  assert(port.x === 6 && port.w === 88, 'the shape it was placed on is unchanged');

  const pg = makeGuestPage(1280, 800);
  pg.msg({ type: 'reveal', style: 'studio-slide' });
  assert.equal(pg.body.has('pb-reveal-wait'), true, 'reveal is held until the result screen arrives');
  assert.equal(pg.els.frame ? pg.els.frame.has('pb-anim-studio-slide') : false, false);
  pg.msg({ type: 'state', state: { psMode: true, isResult: false } });
  assert.equal(pg.body.has('pb-reveal-wait'), true, 'a late screen from before does not drop the reveal');
  pg.msg({ type: 'state', state: { psMode: true, isResult: true, resSrc: '/media/result?v=2' } });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(pg.els.frame.has('pb-anim-studio-slide'), true, 'reveal plays once the photo is there');
  assert.equal(pg.body.has('pb-reveal-wait'), false);
  console.log('PASS: Test 6 — background sent ahead, reveal waits for the photo, photo area follows the picture');
}

// ---- Test 5: Built booth.html includes all updated wiring ----
assert(BOOTH_BUILT.includes('tabletBridge.viewport.vw'), 'built booth.html includes tablet viewport in pvScreenWH');
assert(BOOTH_BUILT.includes('resbg_custom'), 'built booth.html includes tablet custom result background upload');
assert(BOOTH_BUILT.includes('resWin: resWinPayload'), 'built booth.html includes tablet resWin payload');
assert(BOOTH_BUILT.includes('resBtn: resBtnPayload'), 'built booth.html includes tablet resBtn payload');
assert(BOOTH_BUILT.includes('body.in-session.res-custom-bg .app-shell.result .stage-frame'), 'built booth.html includes res-custom-bg frameless stage');
console.log('PASS: Test 5 — Built protected/booth.html verified');
console.log('ALL tablet Result screen setup tests passed!');
