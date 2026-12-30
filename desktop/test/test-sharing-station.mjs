import { strict as assert } from 'node:assert';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, rmSync, utimesSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { initPhotos, setPhotosRoot, driveRequest, resolveSlug, spinStatsFor, startShareServer, stopShareServer } from '../lib/photos.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');

console.log('--- Testing Sharing Station System (Desktop, Android & Online) ---');

// 1. Verify Desktop photos.mjs
const photosCode = readFileSync(join(ROOT, 'desktop', 'lib', 'photos.mjs'), 'utf8');
assert(photosCode.includes('function stationHtml('), 'stationHtml function exists in photos.mjs');
assert(photosCode.includes('playChime()'), 'Web Audio chime exists in photos.mjs');
assert(photosCode.includes('openModal(newest)'), 'Auto-pop logic exists in photos.mjs');
assert(photosCode.includes('privacyOnly'), 'Privacy mode support exists in photos.mjs');
console.log('PASS: Desktop lib/photos.mjs contains auto-pop, audio chime, and privacy mode');

// 2. Verify Android LocalShareServer, Assets & Standalone 360 files
const androidServer = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'LocalShareServer.kt'), 'utf8');
assert(androidServer.includes('/qr.js'), 'LocalShareServer.kt handles /qr.js');
assert(androidServer.includes('share/station.html'), 'LocalShareServer.kt loads share/station.html');
assert(androidServer.includes('"/station-mail"'), 'LocalShareServer.kt handles /station-mail proxy');
assert(androidServer.includes('"onlineUrl"'), 'LocalShareServer.kt includes onlineUrl in /station/list');
assert(existsSync(join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'share', 'station.html')), 'Android asset share/station.html exists');
assert(existsSync(join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'share', 'qr.js')), 'Android asset share/qr.js exists');
assert(existsSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'SpinArmActivity.kt')), 'Android SpinArmActivity.kt exists');
assert(existsSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'SpinQuickShareActivity.kt')), 'Android SpinQuickShareActivity.kt exists');
assert(existsSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'SpinRenderer.kt')), 'Android SpinRenderer.kt exists');

const androidManifest = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
assert(androidManifest.includes('.SpinArmActivity'), 'AndroidManifest registers .SpinArmActivity');
assert(androidManifest.includes('.SpinQuickShareActivity'), 'AndroidManifest registers .SpinQuickShareActivity');
assert(androidManifest.includes('android:scheme="whatsapp"'), 'AndroidManifest declares whatsapp scheme query');

const androidStationHtml = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'share', 'station.html'), 'utf8');
assert(androidStationHtml.includes('playChime()'), 'Android station.html has playChime');
assert(androidStationHtml.includes('openModal(newest)'), 'Android station.html has auto-pop');
assert(androidStationHtml.includes('privacyOnly'), 'Android station.html has privacy mode');
assert(androidStationHtml.includes('normalizeWhatsAppPhone'), 'Android station.html has WhatsApp redirect helper');
assert(androidStationHtml.includes('/station-mail'), 'Android station.html calls /station-mail');
console.log('PASS: Android LocalShareServer, Standalone 360 & WhatsApp/Email station verified');

// 3. Verify Online Sharing Station (public/station/index.html & netlify.toml)
assert(existsSync(join(ROOT, 'public', 'station', 'index.html')), 'public/station/index.html exists');
assert(existsSync(join(ROOT, 'public', 'qr.js')), 'public/qr.js exists');
const publicStationHtml = readFileSync(join(ROOT, 'public', 'station', 'index.html'), 'utf8');
assert(publicStationHtml.includes('/api/gallery?f='), 'Online station connects to /api/gallery');
assert(publicStationHtml.includes('playChime()'), 'Online station has playChime');
assert(publicStationHtml.includes('openModal(newest)'), 'Online station has auto-pop');
assert(publicStationHtml.includes('privacyOnly'), 'Online station has privacy mode');

const netlifyToml = readFileSync(join(ROOT, 'netlify.toml'), 'utf8');
assert(netlifyToml.includes('from = "/station/*"'), 'netlify.toml redirects /station/* to /station/index.html');
console.log('PASS: Online Sharing Station page and Netlify routing verified');

// 3b. Verify iOS LocalShareServer, station.html, & Standalone 360 files
const iosServer = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'LocalShareServer.swift'), 'utf8');
assert(iosServer.includes('components == ["qr.js"]'), 'LocalShareServer.swift handles /qr.js');
assert(iosServer.includes('components[0] == "station"'), 'LocalShareServer.swift handles /station');
assert(iosServer.includes('/station-mail'), 'LocalShareServer.swift handles /station-mail proxy');
assert(existsSync(join(ROOT, 'ios', 'photobooth4u', 'station.html')), 'ios/photobooth4u/station.html exists');
assert(existsSync(join(ROOT, 'ios', 'photobooth4u', 'qr.js')), 'ios/photobooth4u/qr.js exists');
assert(existsSync(join(ROOT, 'ios', 'photobooth4u', 'SpinRenderer.swift')), 'ios/photobooth4u/SpinRenderer.swift exists');
assert(existsSync(join(ROOT, 'ios', 'photobooth4u', 'SpinQuickShareViewController.swift')), 'ios/photobooth4u/SpinQuickShareViewController.swift exists');

const iosStationHtml = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'station.html'), 'utf8');
assert(iosStationHtml.includes('playChime()'), 'iOS station.html has playChime');
assert(iosStationHtml.includes('openModal(newest)'), 'iOS station.html has auto-pop');
assert(iosStationHtml.includes('privacyOnly'), 'iOS station.html has privacy mode');

const pbxproj = readFileSync(join(ROOT, 'ios', 'photobooth4u.xcodeproj', 'project.pbxproj'), 'utf8');
['SpinRenderer.swift', 'SpinQuickShareViewController.swift', 'SpinArmViewController.swift', 'station.html', 'qr.js'].forEach(f => {
  assert(pbxproj.includes(f), `project.pbxproj registers ${f}`);
});

const iosView = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'ViewController.swift'), 'utf8');
assert(iosView.includes('hasSpin360Entitlement()'), 'iOS ViewController gates Standalone 360 on spin360 licence extra');
assert(iosView.includes('pb-extras-change'), 'iOS ViewController pushes live pb-extras-change updates on check-in');
const iosArm = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'SpinArmViewController.swift'), 'utf8');
assert(iosArm.includes('standaloneAllowed'), 'SpinArmViewController enforces standaloneAllowed lock when 360 is off');
assert(iosArm.includes('startAccessingSecurityScopedResource'), 'SpinArmViewController handles iOS/iPadOS scoped file URLs');
const iosQuick = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'SpinQuickShareViewController.swift'), 'utf8');
assert(iosQuick.includes('popoverPresentationController'), 'SpinQuickShareViewController sets iPad popover anchor for UIActivityViewController');

const coreMjs = readFileSync(join(ROOT, 'netlify', 'lib', 'core.mjs'), 'utf8');
assert(coreMjs.includes("k === 'spin360'"), 'normExtras defaults spin360 off unless explicitly enabled');

assert(existsSync(join(ROOT, 'netlify', 'functions', 'station-mail.mjs')), 'netlify/functions/station-mail.mjs exists');
assert(publicStationHtml.includes('/api/station-mail'), 'Online station calls /api/station-mail');
assert(publicStationHtml.includes('normalizeWhatsAppPhone'), 'Online station includes WhatsApp redirect helper');
console.log('PASS: iOS/iPadOS Sharing Station, 360 Standalone files, Admin OFF default, and Online Email/WhatsApp verified');

// 4. Verify Booth Engine (protected/booth.html)
const boothHtml = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
assert(boothHtml.includes('id="shareStationToggle"'), 'shareStationToggle exists in booth.html');
assert(boothHtml.includes('id="shareStationHandoffSelect"'), 'shareStationHandoffSelect exists in booth.html');
assert(boothHtml.includes('id="shareStationPrivacySelect"'), 'shareStationPrivacySelect exists in booth.html');
assert(boothHtml.includes('id="shareStationPairBtn"'), 'shareStationPairBtn exists in booth.html');
assert(boothHtml.includes('id="shareStationHandoffOverlay"'), 'shareStationHandoffOverlay exists in booth.html');
assert(boothHtml.includes('id="shareStationModal"'), 'shareStationModal exists in booth.html');
assert(boothHtml.includes('triggerShareStationHandoff()'), 'triggerShareStationHandoff exists in booth.html');
assert(boothHtml.includes('shareStation: shareStationOn'), 'snapshotSetup includes shareStation');
assert(boothHtml.includes('IS_IOS_APP || IS_ANDROID_APP'), 'booth.html enables 360 Arm Cam on both iOS and Android');
assert(boothHtml.includes("extraOn('spin360') && window.__PBLocal"), 'booth.html gates 360 Arm Cam on extraOn(spin360)');
assert(boothHtml.includes('JSON.stringify(spinPayload)'), 'booth.html serializes spinPayload for Android @JavascriptInterface');

const adminHtml = readFileSync(join(ROOT, 'public', 'admin.html'), 'utf8');
assert(adminHtml.includes('id="newXSpin">'), 'admin.html keeps 360 Video Desk unchecked by default');
assert(!adminHtml.includes('id="newXSpin" checked'), 'admin.html does not pre-check #newXSpin');
assert(!adminHtml.includes('spin: true'), 'admin.html presets keep 360 mode off by default');
console.log('PASS: Booth engine (booth.html) UI controls, modal, and handoff logic verified');

// 5. Verify QR Code generation across all platforms (classic script safe, no ESM syntax error)
['desktop/lib/qr.js', 'android/app/src/main/assets/share/qr.js', 'ios/photobooth4u/qr.js', 'public/qr.js'].forEach(rel => {
  const code = readFileSync(join(ROOT, rel), 'utf8');
  assert(!code.includes('export default'), `${rel} must not contain "export default" (breaks classic <script> tags)`);
  assert(!code.includes('export {'), `${rel} must not contain "export {" (breaks classic <script> tags)`);
  
  // Test evaluation
  const ctx = {};
  const fn = new Function('window', 'globalThis', code + '; return window.qrcode || globalThis.qrcode;');
  const qrcodeFn = fn(ctx, ctx);
  assert(typeof qrcodeFn === 'function', `${rel} should define qrcode function`);
  const q = qrcodeFn(0, 'M');
  q.addData('http://192.168.1.100:47777/e/test/p/1_strip.jpg');
  q.make();
  const dataUrl = q.createDataURL(6, 2);
  assert(dataUrl.startsWith('data:image/gif;base64,'), `${rel} generates valid data:image/gif;base64 URL`);
  assert(dataUrl.length > 500, `${rel} generated data URL is non-empty`);
});
console.log('PASS: QR code library verified across Desktop, Android, and Online (syntax & generation tested)');

// 6. Verify active-event tracking & unpinned auto-follow across Android, iOS, and booth UI
const androidLocal = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'PBLocal.kt'), 'utf8');
assert(androidLocal.includes('private var activeSlug: String = ""'), 'Android PBLocal tracks activeSlug');
assert(androidLocal.includes('f.at = now'), 'Android PBLocal updates existing folder timestamp on switch');
assert(androidLocal.includes('activeSlug = f.slug'), 'Android PBLocal updates activeSlug on folderFor');
assert(androidLocal.includes('.put("activeSlug", activeSlug)'), 'Android PBLocal persists activeSlug in folders.json');
assert(androidServer.includes('.replace("__PINNED__"'), 'Android LocalShareServer passes pinned flag to station.html');
assert(androidStationHtml.includes('var PINNED = "__PINNED__" === "true"'), 'Android station.html parses PINNED flag');
assert(androidStationHtml.includes('!PINNED && j.slug && j.slug !== SLUG'), 'Android station.html switches events live when unpinned');

const iosLocal = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'PBLocal.swift'), 'utf8');
assert(iosLocal.includes('private var activeSlug: String = ""'), 'iOS PBLocal tracks activeSlug');
assert(iosLocal.includes('activeSlug = existing.slug'), 'iOS PBLocal updates activeSlug for existing folders');
assert(iosServer.includes('replacingOccurrences(of: "__PINNED__"'), 'iOS LocalShareServer passes pinned flag to station.html');
assert(iosStationHtml.includes('var PINNED = "__PINNED__" === "true"'), 'iOS station.html parses PINNED flag');
assert(iosStationHtml.includes('!PINNED && j.slug && j.slug !== SLUG'), 'iOS station.html switches events live when unpinned');

assert(boothHtml.includes('function openShareStationModal()') && boothHtml.includes('clearTimeout(resolveTimer);\n          resolveDriveFolder();'), 'booth.html flushes folder resolution before pairing/switching');
console.log('PASS: Active-event tracking and live unpinned station follow verified across Android, iOS, and booth UI');

// 7. Live Desktop HTTP & event-switch regression test (switching back to an older-created event)
const tmp = mkdtempSync(join(tmpdir(), 'pb4u-station-switch-'));
const rootA = join(tmp, 'photos-a');
const rootB = join(tmp, 'photos-b');
const dataDir = join(tmp, 'data');
mkdirSync(dataDir, { recursive: true });
try {
  initPhotos({ root: rootA, dataDir });
  const ev1 = await driveRequest({ folderKey: 'Cherry Ann Osorio · Baby 60_ 12.15.2026', resolveOnly: true });
  assert.equal(ev1.ok, true);
  const slug1 = ev1.folderUrl.replace('pb4u-local:', '');

  // Create a second event later (higher initial creation timestamp)
  const ev2 = await driveRequest({ folderKey: 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26', resolveOnly: true });
  assert.equal(ev2.ok, true);
  const slug2 = ev2.folderUrl.replace('pb4u-local:', '');
  assert.notEqual(slug1, slug2);
  assert.equal(resolveSlug(), slug2, 'Newly opened event 2 is initially active');

  // Re-open the earlier-created event 1 (same-ms switch included): must become active
  const reopen1 = await driveRequest({ folderKey: 'Cherry Ann Osorio · Baby 60_ 12.15.2026', resolveOnly: true });
  assert.equal(reopen1.ok, true);
  assert.equal(reopen1.folderUrl, 'pb4u-local:' + slug1);
  assert.equal(resolveSlug(), slug1, 'Re-opening earlier-created event 1 updates resolveSlug()');

  // Read-only spinStatsFor must never create folders or hijack the active event
  const statsRes = spinStatsFor('Unopened Other Event', '');
  assert.equal(statsRes.event.rendered, 0);
  assert.equal(resolveSlug(), slug1, 'spinStatsFor does not hijack active event');

  // Persists across restart (initPhotos reload)
  initPhotos({ root: rootA, dataDir });
  assert.equal(resolveSlug(), slug1, 'Active event persists across app restart');

  // Start live HTTP server and test /station, /station/list, pinned /station/<slug>, and /wall
  const port = await startShareServer();
  const base = 'http://127.0.0.1:' + port;

  const html1 = await (await fetch(base + '/station')).text();
  assert(html1.includes('Baby 60_ 12.15.2026'), '/station renders active event 1 title');
  assert(html1.includes('var PINNED = false;'), 'Unpinned /station sets PINNED = false');

  const list1 = await (await fetch(base + '/station/list')).json();
  assert.equal(list1.ok, true);
  assert.equal(list1.slug, slug1, '/station/list returns event 1');
  assert(list1.name.includes('Baby 60_ 12.15.2026'));

  // Switch active event to event 2 while station tab is already open: /station/list must follow immediately
  await driveRequest({ folderKey: 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26', resolveOnly: true });
  const list2 = await (await fetch(base + '/station/list')).json();
  assert.equal(list2.ok, true);
  assert.equal(list2.slug, slug2, '/station/list follows switch to event 2');
  assert(list2.name.includes('godfrey & desiree wedding 12.18.26'));

  // Pinned /station/<slug1> stays pinned to event 1
  const pinnedHtml = await (await fetch(base + '/station/' + slug1)).text();
  assert(pinnedHtml.includes('Baby 60_ 12.15.2026'), 'Pinned /station/<slug1> renders event 1');
  assert(pinnedHtml.includes('var PINNED = true;'), 'Pinned /station/<slug1> sets PINNED = true');
  const pinnedList = await (await fetch(base + '/station/' + slug1 + '/list')).json();
  assert.equal(pinnedList.slug, slug1, 'Pinned /station/<slug1>/list stays on event 1');

  // Unpinned /wall also follows event switches, while pinned /wall/<slug1> stays pinned
  const wallHtmlUnpinned = await (await fetch(base + '/wall')).text();
  assert(wallHtmlUnpinned.includes('godfrey &amp; desiree wedding 12.18.26') || wallHtmlUnpinned.includes('godfrey & desiree wedding 12.18.26'), '/wall renders active event 2');
  assert(wallHtmlUnpinned.includes('var PINNED = false;'), 'Unpinned /wall sets PINNED = false');
  const wallFeed2 = await (await fetch(base + '/wall/feed')).json();
  assert.equal(wallFeed2.slug, slug2, '/wall/feed returns active event 2');
  const wallPinned = await (await fetch(base + '/wall/' + slug1)).text();
  assert(wallPinned.includes('var PINNED = true;'), 'Pinned /wall/<slug1> sets PINNED = true');

  // Custom photos ROOT isolation: folders under active ROOT win over folders from another root
  setPhotosRoot(rootB);
  const evRootB = await driveRequest({ folderKey: 'Root B Event', resolveOnly: true });
  const slugB = evRootB.folderUrl.replace('pb4u-local:', '');
  assert.equal(resolveSlug(), slugB, 'Active event in new ROOT resolves to Root B Event');
  setPhotosRoot(rootA);
  assert.equal(resolveSlug(), slug2, 'Switching back to rootA prefers folders under rootA over rootB');

  // Stale / deleted slug in URL must fall back to active event AND stay unpinned (PINNED = false)
  const staleHtml = await (await fetch(base + '/station/DeletedOldSlug99')).text();
  assert(staleHtml.includes('var PINNED = false;'), 'Stale/unknown slug falls back to unpinned mode');
  assert(staleHtml.includes('godfrey &amp; desiree wedding 12.18.26') || staleHtml.includes('godfrey & desiree wedding 12.18.26'), 'Stale slug falls back to active event');

  // 8. Live browser-JS simulation: execute actual <script> from Desktop, Android, iOS station HTML & Desktop wall HTML
  function extractLastScript(html) {
    const matches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
    assert(matches.length > 0, 'Expected inline <script> block in HTML');
    return matches[matches.length - 1][1];
  }
  function createStationDom(initialTitle, baseUrl, search = '') {
    const makeEl = (id = '', initialText = '') => {
      const classes = new Set();
      const attrs = new Map();
      const el = {
        id,
        textContent: initialText,
        innerHTML: '',
        value: '',
        href: '',
        src: '',
        disabled: false,
        dataset: {},
        style: {},
        className: '',
        classList: {
          add: (c) => classes.add(c),
          remove: (c) => classes.delete(c),
          contains: (c) => classes.has(c),
          toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); }
        },
        setAttribute: (k, v) => { attrs.set(k, String(v)); },
        getAttribute: (k) => attrs.get(k) || null,
        removeAttribute: (k) => { attrs.delete(k); if (k === 'src') el.src = ''; },
        addEventListener: () => {},
        querySelectorAll: () => [],
        focus: () => {},
        select: () => {},
        remove: () => {},
        pause: () => {},
        play: () => Promise.resolve(),
        parentNode: { insertBefore: () => {}, replaceChild: () => {} }
      };
      return el;
    };
    const els = new Map();
    const getEl = (id) => {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    };
    // Pre-populate station & wall elements
    ['stModeBtn', 'stControls', 'stGrid', 'standbyView', 'wrongEventBar', 'stCount',
     'modal', 'mMedia', 'mQr', 'mQrNote', 'mDl', 'mShareTitle', 'mShareDescription',
     'mSessionPills', 'mLinkInput', 'mLinkBox', 'mShareMsg', 'mWaInput', 'mMailInput',
     'mCopyLink', 'mWaBtn', 'mMailBtn', 'mClose', 'mDone', 'mBar', 'mSec', 'mShareFile', 'mReady', 'stLost',
     'wallVid', 'waitMsg', 'newBadge', 'topBar', 'muteBtn', 'fsBtn', 'cueOverlay',
     'cueText', 'cueSub', 'wallQr', 'wallEvName'].forEach(getEl);
    const h1 = makeEl('h1', initialTitle);
    getEl('wallEvName').textContent = initialTitle;
    const fetchedUrls = [];
    let chimeCount = 0;
    let renderGridWrites = 0;
    const gridEl = getEl('stGrid');
    let _gridHtml = '';
    Object.defineProperty(gridEl, 'innerHTML', {
      get() { return _gridHtml; },
      set(v) { _gridHtml = String(v); renderGridWrites++; }
    });
    const FakeAudioContext = function () {
      chimeCount++;
      return {
        state: 'running',
        currentTime: 0,
        destination: {},
        resume: () => {},
        createOscillator: () => ({ type: '', frequency: { setValueAtTime: () => {} }, connect: () => {}, start: () => {}, stop: () => {} }),
        createGain: () => ({ gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: () => {} })
      };
    };
    const qrFn = new Function('window', 'globalThis', readFileSync(join(ROOT, 'desktop/lib/qr.js'), 'utf8') + '; return window.qrcode || globalThis.qrcode;')({}, {});
    const ctx = {
      console,
      Date,
      Math,
      JSON,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      Set,
      Map,
      Promise,
      encodeURIComponent,
      decodeURIComponent,
      setTimeout: () => 1,
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      qrcode: qrFn,
      AudioContext: FakeAudioContext,
      navigator: { userAgent: 'TestBrowser', onLine: true },
      location: { origin: baseUrl, search, href: baseUrl + '/station' + search, reload: () => {} },
      document: {
        title: initialTitle + ' - Sharing Station',
        activeElement: null,
        getElementById: (id) => (els.has(id) ? els.get(id) : null),
        querySelector: (sel) => (sel === 'header h1' ? h1 : null),
        querySelectorAll: () => [],
        createElement: (tag) => makeEl(tag),
        addEventListener: () => {},
        body: makeEl('body'),
        execCommand: () => false
      },
      fetch: (u, opts) => {
        const s = String(u);
        fetchedUrls.push(s);
        const full = s.startsWith('http') ? s : (baseUrl + s);
        return globalThis.fetch(full, opts);
      }
    };
    ctx.window = ctx;
    ctx.window.addEventListener = () => {};
    ctx.globalThis = ctx;
    return { ctx, els, h1, fetchedUrls, getChimeCount: () => chimeCount, getRenderWrites: () => renderGridWrites, resetRenderWrites: () => { renderGridWrites = 0; } };
  }

  async function runLiveStationClientSuite(label, html, initialTitle, search = '') {
    const dom = createStationDom(initialTitle, base, search);
    vm.createContext(dom.ctx);
    vm.runInContext(extractLastScript(html), dom.ctx);
    return dom;
  }

  // Re-activate event 1 (0 photos)
  await driveRequest({ folderKey: 'Cherry Ann Osorio · Baby 60_ 12.15.2026', resolveOnly: true });
  const liveStationHtml = await (await fetch(base + '/station')).text();
  const deskDom = await runLiveStationClientSuite('Desktop', liveStationHtml, 'Cherry Ann Osorio · Baby 60_ 12.15.2026');
  // Wait for initial auto-poll (fired at script bottom) to finish
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(deskDom.fetchedUrls[0], '/station/list', 'Desktop unpinned station polls /station/list');
  assert.equal(deskDom.h1.textContent, 'Cherry Ann Osorio · Baby 60_ 12.15.2026');

  // Trigger 5 empty polls so wrongEventBar appears
  for (let i = 0; i < 5; i++) await deskDom.ctx.poll();
  assert.equal(deskDom.els.get('wrongEventBar').style.display, 'block', 'wrongEventBar shows after 5 empty polls');

  // Switch booth to event 2 (still 0 photos): station must switch live and hide wrongEventBar
  await driveRequest({ folderKey: 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26', resolveOnly: true });
  await deskDom.ctx.poll();
  assert.equal(deskDom.ctx.SLUG, slug2, 'Desktop live client switched SLUG to event 2');
  assert.equal(deskDom.h1.textContent, 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26', 'Header updated live to event 2');
  assert.equal(deskDom.ctx.document.title, 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26 - Sharing Station');
  assert.equal(deskDom.els.get('wrongEventBar').style.display, 'none', 'wrongEventBar hides immediately on event switch');
  assert.equal(deskDom.getChimeCount(), 0, 'No chime on empty switch');

  // Save a fresh JPEG into event 2 -> poll() must chime, auto-pop modal, and point QR/link to slug2
  const fakeJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
  const savedEv2 = await driveRequest({ folderKey: 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26', filename: '1_strip.jpg', buffer: fakeJpg });
  assert.equal(savedEv2.ok, true);
  await deskDom.ctx.poll();
  assert.equal(deskDom.getChimeCount(), 1, 'Chime fired for new arrival in event 2');
  assert.equal(deskDom.els.get('modal').classList.contains('open'), true, 'Modal auto-opened for new photo in event 2');
  assert(deskDom.els.get('mLinkInput').value.includes('/e/' + slug2 + '/'), 'Share link belongs to event 2');
  assert.equal(deskDom.els.get('stCount').textContent, '1 item');

  // While event 2's modal is open, switch booth back to event 1 (empty) -> modal must close & title switch back
  await driveRequest({ folderKey: 'Cherry Ann Osorio · Baby 60_ 12.15.2026', resolveOnly: true });
  await deskDom.ctx.poll();
  assert.equal(deskDom.ctx.SLUG, slug1, 'Switched back to event 1 live');
  assert.equal(deskDom.els.get('modal').classList.contains('open'), false, 'Old event modal closed on event switch');
  assert.equal(deskDom.h1.textContent, 'Cherry Ann Osorio · Baby 60_ 12.15.2026');
  assert.equal(deskDom.els.get('stCount').textContent, 'Live');
  assert.equal(deskDom.getChimeCount(), 1, 'No false chime when switching back to empty event');

  // Save an OLD photo (>10 min ago) in event 1 and switch in Gallery Mode -> renders once, no flicker, no false chime/modal
  const savedEv1Old = await driveRequest({ folderKey: 'Cherry Ann Osorio · Baby 60_ 12.15.2026', filename: '1_strip.jpg', buffer: fakeJpg });
  assert.equal(savedEv1Old.ok, true);
  const oldFilePath = join(savedEv1Old.folderPath, 'Prints', '1_strip.jpg');
  const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000);
  utimesSync(oldFilePath, tenMinAgo, tenMinAgo);
  // Reload index/cache so mtime change is read cleanly
  initPhotos({ root: rootA, dataDir });
  // Open Gallery Mode station on event 2 first, then switch to event 1
  await driveRequest({ folderKey: 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26', resolveOnly: true });
  const galHtml = await (await fetch(base + '/station?gallery=1')).text();
  const galDom = await runLiveStationClientSuite('DesktopGallery', galHtml, 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26', '?gallery=1');
  await new Promise((r) => setTimeout(r, 150));
  if (galDom.ctx.pollBusy) await new Promise((r) => setTimeout(r, 200));
  assert(galDom.els.get('stGrid').innerHTML.includes('/e/' + slug2 + '/t/1_strip.jpg'), 'Gallery starts on event 2 photo; got=' + galDom.els.get('stGrid').innerHTML + ' files=' + JSON.stringify(galDom.ctx.files) + ' isGallery=' + galDom.ctx.isGalleryMode + ' slug2=' + slug2);
  galDom.resetRenderWrites();
  await driveRequest({ folderKey: 'Cherry Ann Osorio · Baby 60_ 12.15.2026', resolveOnly: true });
  await galDom.ctx.poll();
  assert.equal(galDom.ctx.SLUG, slug1, 'Gallery mode switched to event 1');
  assert.equal(galDom.getRenderWrites(), 1, 'Gallery mode renders once on switch (no empty flicker)');
  assert(galDom.els.get('stGrid').innerHTML.includes('/e/' + slug1 + '/t/1_strip.jpg'), 'Gallery shows event 1 photo');
  assert.equal(galDom.els.get('modal').classList.contains('open'), false, 'Old photo (>2 min) does not auto-pop on switch');
  assert.equal(galDom.getChimeCount(), 0, 'No chime for old photo on event switch');

  // Now take a brand-new photo in event 1 -> MUST chime & auto-pop with slug1
  await driveRequest({ folderKey: 'Cherry Ann Osorio · Baby 60_ 12.15.2026', filename: '2_strip.jpg', buffer: fakeJpg });
  await galDom.ctx.poll();
  assert.equal(galDom.getChimeCount(), 1, 'Chime fires for brand-new photo after event switch');
  assert.equal(galDom.els.get('modal').classList.contains('open'), true, 'Modal opens for brand-new photo');
  assert(galDom.els.get('mLinkInput').value.includes('/e/' + slug1 + '/'), 'New photo link points to event 1');

  // Overlapping poll() guard: concurrent calls only issue 1 fetch
  const beforeCount = galDom.fetchedUrls.length;
  await Promise.all([galDom.ctx.poll(), galDom.ctx.poll(), galDom.ctx.poll()]);
  assert.equal(galDom.fetchedUrls.length - beforeCount, 1, 'pollBusy prevents overlapping concurrent polls');

  // Pinned client stays pinned to slug2 even while active event is slug1
  const pinHtml = await (await fetch(base + '/station/' + slug2)).text();
  const pinDom = await runLiveStationClientSuite('DesktopPinned', pinHtml, 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(pinDom.fetchedUrls[0], '/station/' + slug2 + '/list', 'Pinned station polls /station/<slug>/list');
  await pinDom.ctx.poll();
  assert.equal(pinDom.ctx.SLUG, slug2, 'Pinned station stays on event 2 while booth is on event 1');

  // Android & iOS station.html live client JS execution against real server
  for (const [platform, tpl] of [['Android', androidStationHtml], ['iOS', iosStationHtml]]) {
    await driveRequest({ folderKey: 'Cherry Ann Osorio · Baby 60_ 12.15.2026', resolveOnly: true });
    const renderedUnpinned = tpl
      .replace('__SLUG__', slug1)
      .replace('__TITLE__', 'Cherry Ann Osorio · Baby 60_ 12.15.2026')
      .replace('__PINNED__', 'false');
    const mDom = await runLiveStationClientSuite(platform, renderedUnpinned, 'Cherry Ann Osorio · Baby 60_ 12.15.2026');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(mDom.fetchedUrls[0], '/station/list', `${platform} unpinned station polls /station/list`);
    await driveRequest({ folderKey: 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26', resolveOnly: true });
    await mDom.ctx.poll();
    assert.equal(mDom.ctx.SLUG, slug2, `${platform} unpinned station follows event switch to event 2`);
    assert.equal(mDom.h1.textContent, 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26', `${platform} header updates live`);

    const renderedPinned = tpl
      .replace('__SLUG__', slug1)
      .replace('__TITLE__', 'Cherry Ann Osorio · Baby 60_ 12.15.2026')
      .replace('__PINNED__', 'true');
    const mpDom = await runLiveStationClientSuite(platform + 'Pinned', renderedPinned, 'Cherry Ann Osorio · Baby 60_ 12.15.2026');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(mpDom.fetchedUrls[0], '/station/' + slug1 + '/list', `${platform} pinned station polls /station/<slug>/list`);
    assert.equal(mpDom.ctx.SLUG, slug1, `${platform} pinned station stays on event 1`);
  }

  // Desktop Live Wall (/wall) live JS execution: follows event switch and updates QR & title
  await driveRequest({ folderKey: 'Cherry Ann Osorio · Baby 60_ 12.15.2026', resolveOnly: true });
  const wallLiveHtml = await (await fetch(base + '/wall')).text();
  const wallDom = await runLiveStationClientSuite('DesktopWall', wallLiveHtml, 'Cherry Ann Osorio · Baby 60_ 12.15.2026');
  await new Promise((r) => setTimeout(r, 80));
  assert(wallDom.fetchedUrls.includes('/wall/feed'), 'Unpinned /wall polls /wall/feed');
  await driveRequest({ folderKey: 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26', resolveOnly: true });
  await wallDom.ctx.pollFeed();
  assert.equal(wallDom.ctx.SLUG, slug2, 'Live Wall switched SLUG to event 2');
  assert.equal(wallDom.els.get('wallEvName').textContent, 'Cherry Ann Osorio · godfrey & desiree wedding 12.18.26', 'Live Wall header updated');

  // 9. Online vs Offline getShareStationUrl() unit verification from actual built booth.html
  const gsMatch = /function getShareStationUrl\(\) \{[\s\S]*?\n      \}/.exec(boothHtml);
  assert(gsMatch, 'getShareStationUrl function found in built booth.html');
  function evalStationUrl(env) {
    const fn = new Function(
      'LOCALSHARE', 'shareStationPrivacy', 'lanBaseNow', 'PUBLIC_ORIGIN', 'rawFolderKey', 'getCachedFolderUrl', 'gvFolderId', 'localStorage', 'location',
      gsMatch[0] + '\nreturn getShareStationUrl();'
    );
    return fn(
      env.LOCALSHARE, env.privacy || 'only', () => env.lanBase || '', env.publicOrigin || 'https://photobooth4u.com',
      () => env.rawKey || '', () => env.cachedUrl || '',
      (u) => { const m = /\/folders\/([A-Za-z0-9_-]{10,80})/.exec(String(u || '')); return m ? m[1] : ''; },
      { getItem: (k) => (env.ls && env.ls[k]) || '' },
      { origin: env.origin || 'http://127.0.0.1:47777' }
    );
  }
  assert.equal(
    evalStationUrl({ LOCALSHARE: true, lanBase: 'http://192.168.137.1:47777', rawKey: 'Cherry Ann Osorio · Baby 60_ 12.15.2026' }),
    'http://192.168.137.1:47777/station',
    'Offline mode emits unpinned /station URL'
  );
  assert.equal(
    evalStationUrl({ LOCALSHARE: true, privacy: 'all', lanBase: 'http://192.168.137.1:47777' }),
    'http://192.168.137.1:47777/station?gallery=1',
    'Offline gallery mode appends ?gallery=1'
  );
  assert.equal(
    evalStationUrl({
      LOCALSHARE: false,
      rawKey: 'Cherry Ann Osorio · Baby 60_ 12.15.2026',
      cachedUrl: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz',
      ls: { 'pb_gvk:1AbCdEfGhIjKlMnOpQrStUvWxYz': 'secretOpKey123' }
    }),
    'https://photobooth4u.com/station/?f=1AbCdEfGhIjKlMnOpQrStUvWxYz&k=secretOpKey123',
    'Online mode uses Drive folder ID from current event cache, never raw human event name'
  );
  assert.equal(
    evalStationUrl({
      LOCALSHARE: false,
      rawKey: 'https://drive.google.com/drive/folders/1ZyXwVuTsRqPoNmLkJiHgFeDcBa',
      cachedUrl: ''
    }),
    'https://photobooth4u.com/station/?f=1ZyXwVuTsRqPoNmLkJiHgFeDcBa',
    'Online mode extracts Drive ID from pasted Drive folder URL when uncached'
  );
  assert.equal(
    evalStationUrl({ LOCALSHARE: false, rawKey: 'Baby60_Dec15', cachedUrl: '' }),
    'https://photobooth4u.com/station/',
    'Online mode does not leak raw human event name as ?f= before Drive resolves'
  );

  console.log('PASS: Live Desktop/Android/iOS client JS, Live Wall, concurrency & Online URL simulations passed');
} finally {
  try { await stopShareServer(); } catch { /* ignore */ }
  rmSync(tmp, { recursive: true, force: true });
}

console.log('All Sharing Station tests passed successfully!');

