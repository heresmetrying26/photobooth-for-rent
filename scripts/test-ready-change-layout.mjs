// Setup > Session > Timer & retake options > "Show 'Change layout' on 'Are you ready?'"
// When on (default): multi-layout sessions show the "← Change layout" button on "Are you ready?" (main + guest screen).
// When off: hides "← Change layout" on both screens so guests cannot go back to the layouts, while "Are you ready?"
// and the filter picker stay visible, and "Cancel photos" stays hidden until shooting starts.
//
// Run: node scripts/test-ready-change-layout.mjs   (exit 1 on a problem)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
let bad = 0;
const fail = (m) => { bad++; console.error('FAIL: ' + m); };
const ok = (c, m) => { if (!c) fail(m); };

function grabFunction(text, name) {
  const at = text.indexOf('function ' + name + '(');
  if (at < 0) return '';
  let i = text.indexOf('{', at), depth = 0, ins = false, q = '', esc = false;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (esc) { esc = false; continue; }
    if (ins) { if (ch === '\\') esc = true; else if (ch === q) ins = false; continue; }
    if (ch === '\'' || ch === '"' || ch === '`') { ins = true; q = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return text.slice(at, i + 1);
  }
  return '';
}

function mkEl(id) {
  const listeners = Object.create(null);
  const classes = new Set();
  return {
    id,
    hidden: false,
    textContent: '',
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      toggle(c, v) { const on = v === undefined ? !classes.has(c) : !!v; if (on) classes.add(c); else classes.delete(c); return on; },
      contains(c) { return classes.has(c); }
    },
    addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    removeEventListener(ev, fn) { if (!listeners[ev]) return; listeners[ev] = listeners[ev].filter((f) => f !== fn); },
    click(evObj) { (listeners.click || []).slice().forEach((fn) => fn(evObj || { preventDefault() {}, stopPropagation() {} })); }
  };
}

// 1. Setup UI, defaults, persistence, and thumbnail cache key checks.
ok(/id="guestReadyBackToggle"[^>]*\bchecked\b/.test(src), 'Setup needs #guestReadyBackToggle checked by default');
ok(/id="guestReadyBackHint"/.test(src), 'Setup needs #guestReadyBackHint');
ok(/var guestReadyBackOn = true\b/.test(src), 'guestReadyBackOn must default to true');
ok(/guestReadyBack:\s*typeof guestReadyBackOn !== 'undefined' \? !!guestReadyBackOn : true/.test(src), 'snapshotSetup must save guestReadyBack');
ok(/guestReadyBackOn = \(typeof s\.guestReadyBack === 'boolean'\) \? s\.guestReadyBack : true;/.test(src), 'applySetup must restore guestReadyBack and default old setups to true');
ok(/'guestReadyBack'/.test((/function layoutDesignSig[\s\S]{0,650}/.exec(src) || [''])[0]), 'layoutDesignSig must ignore guestReadyBack');

// 2. beginGuestFlow: the "Show animated 'Are you ready?' screen" switch decides. On: Ready shows after a pick whatever
// guestReadyBackOn says. Off: Ready never shows, also after a layout / design pick (client report 2026-12-21).
const readyBlock = (text) => (/var hadPick = didPickTop[\s\S]*?var sessRes = await startSession\([^\n]*/.exec(text) || [''])[0];
async function skipReadyFor(text, c) {
  const block = readyBlock(text);
  if (!block) return 'block not found';
  const ctx = { didPickTop: false, keys: ['a'], guestReadyBackOn: true, readyIntroOn: true, boothType: 'photo', skipReady: true, sessRestartPending: false,
    got: 'not called', startSession(skip) { ctx.got = skip; return null; }, ...c };
  vm.createContext(ctx);
  await vm.runInContext('(async function () {' + block + '\n})()', ctx);
  return ctx.got;
}
for (const [name, text] of [['source', src], ['built page', built]]) {
  for (const boothType of ['photo', 'card']) for (const skipReady of [true, false]) for (const didPickTop of [true, false]) for (const keys of [['a'], ['a', 'b']]) {
    const c = { boothType, skipReady, didPickTop, keys };
    const off = await skipReadyFor(text, { ...c, readyIntroOn: false });
    ok(off === true, name + ': switch OFF must skip Ready ' + JSON.stringify(c) + ', got ' + off);
    const on = await skipReadyFor(text, { ...c, readyIntroOn: true, guestReadyBackOn: false });
    const want = (didPickTop || keys.length > 1 || boothType === 'photo') ? false : skipReady;
    ok(on === want, name + ': switch ON ' + JSON.stringify(c) + ' expected ' + want + ', got ' + on);
  }
}
ok(/if \(sessRes === '__back__' && canBackToPick\) continue;/.test(src), 'beginGuestFlow must still loop on __back__ when canBackToPick');

// 3. Guest window mirrors guestReadyBackOn on #gReadyBack and keeps filter picker independent.
ok(/const showGBack = !!\(guestReadyBackOn && ready && !pickOpen && rbMain && !rbMain\.hidden\);/.test(src),
  'guest window #gReadyBack must respect guestReadyBackOn');
ok(/var show = guestLooksOn && isTraditional\(\) && !pickOpen && \(ready \|\| reviewing \|\| state === 'idle'\) && !\(ready && !filtersShown\(\)\);/.test(src),
  'guest window filter picker (#lk) on Ready follows only "Show filters" (Setup > Filter), never guestReadyBackOn');

// 4. Executable VM checks against the real ready/restart functions from booth.src.html.
const fnReadyActive = grabFunction(src, 'readyScreenActive');
const fnSyncBack = grabFunction(src, 'syncReadyBackBtn');
const fnSyncRestart = grabFunction(src, 'syncRestartBtns');
const fnWaitReady = grabFunction(src, 'waitForReadyTap');
ok(fnReadyActive && fnSyncBack && fnSyncRestart && fnWaitReady, 'could not extract ready/restart functions from booth.src.html');

async function makeHarness(init) {
  const readyOverlay = mkEl('readyOverlay');
  const readyBackBtn = mkEl('readyBackBtn');
  readyBackBtn.hidden = true;
  const readyStartBtn = mkEl('readyStartBtn');
  const readyCueTxt = mkEl('readyCueTxt');
  const cancelSessionBtn = mkEl('cancelSessionBtn');
  const restartSessionBtn = mkEl('restartSessionBtn');
  restartSessionBtn.hidden = true;
  const gRestart = mkEl('gRestart');
  gRestart.classList.add('hide');

  const els = { readyOverlay, readyBackBtn, readyStartBtn, readyCueTxt, cancelSessionBtn, restartSessionBtn };
  let restartAskHid = 0, guestRenders = 0;

  const ctx = {
    Date,
    readyOverlay,
    readyStartBtn,
    cancelSessionBtn,
    restartSessionBtn,
    state: 'capturing',
    sess: { cancelled: false },
    guestRestartOn: !!init.guestRestartOn,
    guestReadyBackOn: init.guestReadyBackOn !== undefined ? !!init.guestReadyBackOn : true,
    _readyCanBackOpts: false,
    _readyOpenedAt: 0,
    hf: {},
    G: { gRestart },
    document: { getElementById: (id) => els[id] || null },
    localGuestOpen: () => true,
    readyHandsMode: () => '',
    restartAskHide: () => { restartAskHid++; },
    updateReadySub: () => {},
    setGettingReady: () => {},
    updateGuestFlowSteps: () => {},
    guestRender: () => { guestRenders++; },
    pbPlayReadySplash: () => {},
    pbClearReadySplash: () => {}
  };
  vm.createContext(ctx);
  vm.runInContext([fnReadyActive, fnSyncBack, fnSyncRestart, fnWaitReady].join('\n'), ctx);
  return { ctx, readyOverlay, readyBackBtn, readyStartBtn, restartSessionBtn, gRestart, getGuestRenders: () => guestRenders, getRestartAskHid: () => restartAskHid };
}

if (fnReadyActive && fnSyncBack && fnSyncRestart && fnWaitReady) {
  // Case A: Switch ON, multi-layout -> Change layout shows, Cancel photos hides, clicking Change layout resolves '__back__'.
  {
    const h = await makeHarness({ guestReadyBackOn: true, guestRestartOn: true });
    const p = h.ctx.waitForReadyTap({ canBack: true });
    ok(h.readyBackBtn.hidden === false, 'switch ON + multi-layout: #readyBackBtn should be visible');
    ok(h.restartSessionBtn.hidden === true && h.gRestart.classList.contains('hide'), 'switch ON on Ready: Cancel photos must stay hidden');
    h.readyBackBtn.click();
    const res = await p;
    ok(res === '__back__' && h.ctx.sess.readyBack === true, 'switch ON: clicking #readyBackBtn must resolve __back__');
    ok(h.readyBackBtn.hidden === true, 'cleanup must re-hide #readyBackBtn');
  }

  // Case B: Switch OFF, multi-layout -> Change layout hides, Cancel photos STILL stays hidden on Ready,
  // clicking #readyBackBtn programmatically is ignored, and tapping Start transitions to capture where Cancel photos appears.
  {
    const h = await makeHarness({ guestReadyBackOn: false, guestRestartOn: true });
    const p = h.ctx.waitForReadyTap({ canBack: true });
    ok(h.readyBackBtn.hidden === true, 'switch OFF + multi-layout: #readyBackBtn must be hidden');
    ok(h.restartSessionBtn.hidden === true && h.gRestart.classList.contains('hide'),
      'switch OFF on Ready: Cancel photos must stay hidden (no bypass back to layouts)');
    h.readyBackBtn.click(); // must be ignored when guestReadyBackOn is false
    ok(h.readyOverlay.classList.contains('ready-active'), 'switch OFF: #readyBackBtn click must not close Ready');
    h.readyStartBtn.click({ isTrusted: false });
    const res = await p;
    ok(res === null && !h.ctx.sess.readyBack, 'switch OFF: Tap to start proceeds into session');
    ok(h.restartSessionBtn.hidden === false && !h.gRestart.classList.contains('hide'),
      'after leaving Ready with guestRestartOn=true: Cancel photos must show during capture');
  }

  // Case C: Live toggle OFF while on Ready immediately hides #readyBackBtn and blocks click.
  {
    const h = await makeHarness({ guestReadyBackOn: true, guestRestartOn: false });
    const p = h.ctx.waitForReadyTap({ canBack: true });
    ok(h.readyBackBtn.hidden === false, 'live toggle: starts visible');
    h.ctx.guestReadyBackOn = false;
    h.ctx.syncReadyBackBtn();
    ok(h.readyBackBtn.hidden === true, 'live toggle OFF: immediately hides #readyBackBtn');
    h.readyBackBtn.click();
    ok(h.readyOverlay.classList.contains('ready-active'), 'live toggle OFF: click must not go back');
    h.readyStartBtn.click({ isTrusted: false });
    await p;
  }

  // Case D: Single-layout (canBack: false) with switch ON -> button stays hidden.
  {
    const h = await makeHarness({ guestReadyBackOn: true, guestRestartOn: false });
    const p = h.ctx.waitForReadyTap({ canBack: false });
    ok(h.readyBackBtn.hidden === true, 'single layout: #readyBackBtn stays hidden even when switch is ON');
    h.readyStartBtn.click({ isTrusted: false });
    await p;
  }
}

// 5. Built protected/booth.html & Tablet Bridge (iPad/Android guest screen) parity checks.
ok(built.includes('id="guestReadyBackToggle"') && built.includes('var guestReadyBackOn = true'),
  'built protected/booth.html is missing the Change layout switch (run npm run build)');
const bridgeSrc = readFileSync(join(ROOT, 'protected', 'src', 'bridge', 'tablet-bridge.js'), 'utf8');
const guestBridgeSrc = readFileSync(join(ROOT, 'desktop', 'lib', 'guest-bridge.mjs'), 'utf8');
ok(/readyBackShow:\s*!!\(typeof guestReadyBackOn !== 'undefined' && guestReadyBackOn/.test(bridgeSrc),
  'tablet-bridge.js must expose readyBackShow gated by guestReadyBackOn');
ok(/if \(a === 'readyBack'\)/.test(bridgeSrc), 'tablet-bridge.js must handle readyBack action');
ok(/<div class="gready hide" id="gReady">[\s\S]{0,300}id="gReadyBack"/.test(guestBridgeSrc),
  'guest-bridge.mjs must place #gReadyBack inside #gReady (away from iPad/Android top-left menuCorner)');
ok(/if \(els\.gReadyBack\) els\.gReadyBack\.classList\.toggle\('hide', !\(st\.showReady && st\.readyBackShow\)\);/.test(guestBridgeSrc),
  'guest-bridge.mjs must toggle #gReadyBack from st.readyBackShow');
ok(/if \(els\.gReadyBack\) els\.gReadyBack\.onclick = function\(e\)\{ e\.stopPropagation\(\); sendAction\('readyBack'\); \};/.test(guestBridgeSrc),
  'guest-bridge.mjs #gReadyBack click must stopPropagation and send readyBack');

if (bad) {
  console.error(bad + ' check(s) failed.');
  process.exit(1);
}
console.log('OK: ready Change layout switch, guest screen mirror, filter preservation, and setup sync verified.');
