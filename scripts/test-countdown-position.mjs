// Countdown position (Center by default; Top / Center / Bottom) & Countdown opacity (15%–100%):
//   - Controls in Setup > Session > Countdown & retakes (#cdPosChips, #cdOpacityRange),
//     Setup > Session > Screen & lock > Display & monitor size (#uiCdPosSelect, #uiCdOpacityRange),
//     and the On-Screen Live Layout & Resize Editor (#lebCdPosChips, #lebCdOp).
//   - Center (default): vertically centered on the live view, clear of tall guests' faces; .cd-top is off.
//   - Top: keeps existing big top-band cdTopPlan() behavior unchanged.
//   - Bottom: lowers countdown clear of the bottom Cancel button & pause shot bar.
//   - Opacity: 15%–100% synced across all 3 sliders, applied on boot, saved in localStorage + setup,
//     and pushed to Extended Guest Screen & Tablet Bridge. Starts at 60% so the countdown never hides a face;
//     a stored 100% that the operator never chose (the old default) reads as 60% too.
//   - The countdown is just the number in its ring: no "Shot 2 of 3" label, no pill around it.
//
// Run: node scripts/test-countdown-position.mjs   (exit 1 on a problem)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const bridgeSrc = readFileSync(join(ROOT, 'protected', 'src', 'bridge', 'tablet-bridge.js'), 'utf8');
const guestBridge = readFileSync(join(ROOT, 'desktop', 'lib', 'guest-bridge.mjs'), 'utf8');

let bad = 0;
const ok = (c, m) => {
  if (!c) { bad++; console.error('FAIL: ' + m); }
  else console.log('ok   ' + m);
};

function grabFunction(text, name) {
  const at = text.indexOf('function ' + name + '(');
  if (at < 0) return '';
  let i = text.indexOf('{', at), depth = 0;
  for (; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1);
  }
  return '';
}

const fnCdTopPlan = grabFunction(src, 'cdTopPlan');
const fnLayoutCdTop = grabFunction(src, 'layoutCountdownTop');
const fnGetCdPos = grabFunction(src, 'getUiCdPos');
const fnApplyCdPos = grabFunction(src, 'applyUiCdPos');
const fnGetOp = grabFunction(src, 'getUiOpacity');
const fnSyncOp = grabFunction(src, 'syncUiOpacityControls');
const fnApplyOp = grabFunction(src, 'applyUiOpacity');
const fnPosEditor = grabFunction(src, 'positionLayoutEditOverlays');
const fnUpdateLeb = grabFunction(src, 'updateLebLabels');

ok(fnCdTopPlan && fnLayoutCdTop && fnGetCdPos && fnApplyCdPos && fnGetOp && fnSyncOp && fnApplyOp && fnPosEditor && fnUpdateLeb, 'found countdown position, opacity, and editor functions in booth.src.html');

function makeClassList(initial = []) {
  const s = new Set(initial);
  return {
    toggle(k, f) {
      if (f === undefined) { if (s.has(k)) { s.delete(k); return false; } s.add(k); return true; }
      if (f) s.add(k); else s.delete(k);
      return !!f;
    },
    contains(k) { return s.has(k); },
    add(...a) { a.forEach((x) => s.add(x)); },
    remove(...a) { a.forEach((x) => s.delete(x)); }
  };
}

function makeChips() {
  return ['top', 'center', 'bottom'].map((p) => {
    const attrs = { 'aria-pressed': p === 'center' ? 'true' : 'false' };
    return {
      dataset: { cdPos: p },
      classList: makeClassList(p === 'center' ? ['active'] : []),
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; }
    };
  });
}

function makeSlider(val = '100') {
  const attrs = {};
  return {
    value: val,
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k]; }
  };
}

function makeEnv({ initialPos = '', initialOp = '', bodyClasses = ['stage-full', 'stage-shoot'], editing = false } = {}) {
  const ls = new Map();
  if (initialPos) ls.set('pb_ui_cd_pos', initialPos);
  if (initialOp) ls.set('pb_ui_cd_opacity', initialOp);
  const cdChips = makeChips();
  const lebChips = makeChips();
  const bodyProps = {};
  const rootProps = {};
  const body = {
    classList: makeClassList(bodyClasses),
    style: {
      setProperty(k, v) { bodyProps[k] = String(v); },
      getPropertyValue(k) { return bodyProps[k] || ''; }
    }
  };
  const stageFrame = {
    parentElement: { getBoundingClientRect: () => ({ width: 1366, height: 768 }) },
    getBoundingClientRect: () => ({ left: 183, top: 0, width: 1000, height: 768, bottom: 768 })
  };
  const countdownOverlay = { offsetHeight: 88, style: {} };
  const sessionControls = { hidden: false, getBoundingClientRect: () => ({ top: 700, height: 50 }) };
  const filmTrack = { getBoundingClientRect: () => ({ top: 580, height: 100 }) };
  const layoutEditBar = { hidden: !editing, offsetWidth: 320, offsetHeight: 220, style: { left: '', top: '' } };
  const uiCdPosSelect = { value: 'center', _refreshed: 0, _pillRefresh() { this._refreshed++; } };
  const els = {
    cdPosChips: { querySelectorAll: () => cdChips },
    lebCdPosChips: { querySelectorAll: () => lebChips },
    uiCdPosSelect,
    cdOpacityRange: makeSlider('60'),
    cdOpacityVal: { textContent: '60%' },
    uiCdOpacityRange: makeSlider('60'),
    uiCdOpacityVal: { textContent: '60%' },
    lebCdOp: makeSlider('60'),
    lebCdOpVal: { textContent: '60%' },
    lebBtnOp: makeSlider('100'),
    lebBtnOpVal: { textContent: '100%' },
    lebFilmOp: makeSlider('100'),
    lebFilmOpVal: { textContent: '100%' },
    lebCdVal: { textContent: '100%' },
    lebBtnVal: { textContent: '100%' },
    lebFilmVal: { textContent: '100%' },
    stageFrame,
    countdownOverlay,
    sessionControls,
    filmTrack,
    layoutEditBar
  };
  const calls = { syncGuest: 0, stageAspect: 0, save: 0, raf: 0, lsWrites: 0 };
  const ctx = {
    UI_SCALE_KEY: 'pb_ui_scale_preset',
    UI_CD_SCALE_KEY: 'pb_ui_cd_scale',
    UI_BTN_SCALE_KEY: 'pb_ui_btn_scale',
    UI_FILM_SCALE_KEY: 'pb_ui_film_scale',
    UI_CD_POS_KEY: 'pb_ui_cd_pos',
    UI_CD_OP_KEY: 'pb_ui_cd_opacity',
    UI_CD_OP_DEFAULT: 0.6,
    UI_CD_OP_USER_KEY: 'pb_ui_cd_opacity_user',
    UI_BTN_OP_KEY: 'pb_ui_btn_opacity',
    UI_FILM_OP_KEY: 'pb_ui_film_opacity',
    _uiBooting: false,
    layoutEditorActive: editing,
    getUiFilmPos: () => 'bottom',
    localStorage: {
      getItem: (k) => (ls.has(k) ? ls.get(k) : null),
      setItem: (k, v) => { calls.lsWrites++; ls.set(k, String(v)); }
    },
    window: { innerWidth: 1366, innerHeight: 768 },
    document: {
      body,
      documentElement: {
        style: {
          setProperty(k, v) { rootProps[k] = String(v); },
          getPropertyValue(k) { return rootProps[k] || ''; }
        }
      },
      getElementById: (id) => els[id] || null,
      querySelectorAll: (sel) => (sel === '#lebCdPosChips [data-cd-pos]' ? lebChips : [])
    },
    getComputedStyle: () => ({ getPropertyValue: () => '1' }),
    cdSafeTop: () => 0,
    syncGuestUiScale: () => { calls.syncGuest++; },
    applyStageAspect: () => { calls.stageAspect++; },
    scheduleSetupSave: () => { calls.save++; },
    requestAnimationFrame: (fn) => { calls.raf++; fn(); }
  };
  vm.createContext(ctx);
  vm.runInContext([fnCdTopPlan, fnLayoutCdTop, fnGetCdPos, fnApplyCdPos, fnGetOp, fnSyncOp, fnApplyOp, fnPosEditor, fnUpdateLeb].join('\n'), ctx);
  return { ctx, body, bodyProps, rootProps, els, cdChips, lebChips, uiCdPosSelect, countdownOverlay, layoutEditBar, calls, ls };
}

// 1. Defaults to 'center' (middle) and disables cd-top by default
{
  const { ctx, body } = makeEnv();
  ok(vm.runInContext('getUiCdPos()', ctx) === 'center', 'getUiCdPos defaults to center (middle) when unset');
  vm.runInContext('applyUiCdPos(getUiCdPos(), false); layoutCountdownTop(1.333);', ctx);
  ok(body.classList.contains('cd-pos-center') && !body.classList.contains('cd-pos-top') && !body.classList.contains('cd-pos-bottom'), 'default sets cd-pos-center only');
  ok(!body.classList.contains('cd-top'), 'default center mode leaves cd-top off');
}

// 2. Selecting 'top' activates cd-top for the big top-band countdown
{
  const { ctx, body } = makeEnv();
  vm.runInContext('applyUiCdPos("top", false); layoutCountdownTop(1.333);', ctx);
  ok(body.classList.contains('cd-pos-top') && body.classList.contains('cd-top'), 'explicit top mode activates cd-top');
}

// 3. Switching to 'bottom' persists, syncs all 3 controls, and saves setup; invalid falls back to 'center'
{
  const { ctx, body, cdChips, lebChips, uiCdPosSelect, calls, ls } = makeEnv();
  vm.runInContext('applyUiCdPos("bottom", true); layoutCountdownTop(1.333);', ctx);
  ok(ls.get('pb_ui_cd_pos') === 'bottom', 'bottom persists to localStorage');
  ok(body.classList.contains('cd-pos-bottom') && !body.classList.contains('cd-top'), 'bottom sets cd-pos-bottom and keeps cd-top off');
  ok(cdChips[2].classList.contains('active') && !cdChips[1].classList.contains('active') && cdChips[2].getAttribute('aria-pressed') === 'true' && cdChips[1].getAttribute('aria-pressed') === 'false', 'Countdown & retakes chips highlight Bottom and update aria-pressed');
  ok(lebChips[2].classList.contains('active') && !lebChips[1].classList.contains('active') && lebChips[2].getAttribute('aria-pressed') === 'true', 'Live Layout Editor chips highlight Bottom and update aria-pressed');
  ok(uiCdPosSelect.value === 'bottom' && uiCdPosSelect._refreshed === 1, 'Display & monitor size dropdown syncs to Bottom');
  ok(calls.syncGuest === 1 && calls.stageAspect === 1 && calls.save === 1, 'bottom triggers guest sync, stage relayout, and setup save');

  // Efficiency: repeating the same position skips redundant localStorage write
  const writesBefore = calls.lsWrites;
  vm.runInContext('applyUiCdPos("bottom", false);', ctx);
  ok(calls.lsWrites === writesBefore, 'applyUiCdPos skips redundant localStorage write when value is unchanged');

  vm.runInContext('applyUiCdPos("bogus", false);', ctx);
  ok(vm.runInContext('getUiCdPos()', ctx) === 'center' && body.classList.contains('cd-pos-center'), 'invalid position safely falls back to center');
}

// 4. Countdown opacity: adjustable 15%–100%, clamps safely, syncs all 3 sliders, labels & aria-valuetext, persists & saves
{
  const { ctx, rootProps, els, calls, ls } = makeEnv();
  ok(vm.runInContext('getUiOpacity("cd")', ctx) === 0.6, 'countdown opacity defaults to 0.6 (60%) when unset');
  ok(vm.runInContext('getUiOpacity("btn")', ctx) === 1 && vm.runInContext('getUiOpacity("film")', ctx) === 1, 'buttons and photo strip opacity still default to 100%');
  vm.runInContext('applyUiOpacity("cd", 0.55, true);', ctx);
  ok(rootProps['--ui-cd-opacity'] === '0.55' && ls.get('pb_ui_cd_opacity') === '0.55', 'applyUiOpacity updates --ui-cd-opacity and localStorage to 0.55');
  ok(els.cdOpacityRange.value === '55' && els.cdOpacityVal.textContent === '55%' && els.cdOpacityRange.getAttribute('aria-valuetext') === '55%', 'Countdown & retakes opacity slider/label/aria-valuetext sync to 55%');
  ok(els.uiCdOpacityRange.value === '55' && els.uiCdOpacityVal.textContent === '55%' && els.uiCdOpacityRange.getAttribute('aria-valuetext') === '55%', 'Display & monitor size opacity slider/label/aria-valuetext sync to 55%');
  ok(els.lebCdOp.value === '55' && els.lebCdOpVal.textContent === '55%' && els.lebCdOp.getAttribute('aria-valuetext') === '55%', 'Live Layout Editor opacity slider/label/aria-valuetext sync to 55%');
  ok(calls.syncGuest === 1 && calls.save === 1, 'countdown opacity triggers guest sync and setup save');

  // Efficiency: updateLebLabels during corner drag updates slider DOM without redundant storage writes or guest syncs
  const syncBefore = calls.syncGuest, writesBefore = calls.lsWrites;
  vm.runInContext('updateLebLabels();', ctx);
  ok(calls.syncGuest === syncBefore && calls.lsWrites === writesBefore, 'updateLebLabels avoids redundant localStorage writes and guest syncs');

  // Efficiency: _uiBooting suppresses redundant intermediate syncs during startup restore
  vm.runInContext('_uiBooting = true; applyUiCdPos("center", false); applyUiOpacity("cd", 0.55, false); _uiBooting = false;', ctx);
  ok(calls.syncGuest === syncBefore && calls.stageAspect === 0, '_uiBooting suppresses redundant intermediate syncs and stage relayouts on boot');

  vm.runInContext('applyUiOpacity("cd", 0.05, false);', ctx);
  ok(rootProps['--ui-cd-opacity'] === '0.15' && els.cdOpacityVal.textContent === '15%', 'countdown opacity clamps at minimum 15% (0.15)');
}

// 4b. The 60% default and booths that already stored 100%: only a slider move makes 100% "chosen"
{
  const old = makeEnv({ initialOp: '1' });
  ok(vm.runInContext('getUiOpacity("cd")', old.ctx) === 0.6, 'a stored 100% that was never chosen (the old default) reads as the 60% default');
  vm.runInContext('applyUiOpacity("cd", getUiOpacity("cd"), false);', old.ctx);
  ok(old.rootProps['--ui-cd-opacity'] === '0.6' && !old.ls.has('pb_ui_cd_opacity_user'), 'boot restore applies 60% and does not mark it as chosen');

  const moved = makeEnv({ initialOp: '1' });
  vm.runInContext('applyUiOpacity("cd", 1, true);', moved.ctx);
  ok(moved.ls.get('pb_ui_cd_opacity_user') === '1' && vm.runInContext('getUiOpacity("cd")', moved.ctx) === 1, 'moving the slider to 100% is remembered as the operator\'s choice');

  const chosen = makeEnv({ initialOp: '1' });
  chosen.ls.set('pb_ui_cd_opacity_user', '1');
  ok(vm.runInContext('getUiOpacity("cd")', chosen.ctx) === 1, 'a chosen 100% (flag set, e.g. restored from the saved setup) stays 100%');

  const less = makeEnv({ initialOp: '0.45' });
  ok(vm.runInContext('getUiOpacity("cd")', less.ctx) === 0.45, 'a stored value under 100% is always the operator\'s own choice and is kept');
}

// 5. Live Layout Editor positions countdown cleanly for Top, Center, and Bottom & clamps dragged toolbar on window resize
{
  const { ctx, countdownOverlay, layoutEditBar } = makeEnv({ editing: true });
  vm.runInContext('applyUiCdPos("top", false);', ctx);
  const topY = parseInt(countdownOverlay.style.top, 10);
  vm.runInContext('applyUiCdPos("center", false);', ctx);
  const centerY = parseInt(countdownOverlay.style.top, 10);
  vm.runInContext('applyUiCdPos("bottom", false);', ctx);
  const bottomY = parseInt(countdownOverlay.style.top, 10);
  ok(topY === 14, 'editor top placement puts countdown at top of stage (' + topY + 'px)');
  ok(centerY === 384, 'editor center placement puts countdown at vertical center (' + centerY + 'px)');
  ok(bottomY === 478 && bottomY > centerY && bottomY + 88 < 580, 'editor bottom placement lowers countdown below center and clear of bottom shot bar (' + bottomY + 'px)');

  // Toolbar dragged far right gets clamped back inside viewport when window narrows
  layoutEditBar.style.left = '1100px';
  layoutEditBar.style.top = '650px';
  ctx.window.innerWidth = 800;
  ctx.window.innerHeight = 600;
  vm.runInContext('positionLayoutEditOverlays();', ctx);
  ok(parseInt(layoutEditBar.style.left, 10) === 472 && parseInt(layoutEditBar.style.top, 10) === 372, 'dragged layout editor toolbar clamps inside resized viewport');
}

// 6. Tablet Bridge guest page applyUi() runtime check (verifies actual guest-bridge.mjs script behavior)
{
  const applyUiSrc = grabFunction(guestBridge, 'applyUi');
  ok(!!applyUiSrc, 'found applyUi() in desktop/lib/guest-bridge.mjs');
  const gbRoot = {};
  const gbBody = { classList: makeClassList(['ps']) };
  const gbCtx = {
    document: {
      body: gbBody,
      documentElement: { style: { setProperty(k, v) { gbRoot[k] = String(v); } } }
    }
  };
  vm.createContext(gbCtx);
  vm.runInContext(applyUiSrc, gbCtx);
  vm.runInContext('applyUi({ cd: 1.25, cdOp: 0.45, filmPos: "side" });', gbCtx);
  ok(gbRoot['--ui-cd-scale'] === '1.25' && gbRoot['--ui-cd-opacity'] === '0.45' && gbBody.classList.contains('cd-pos-center') && !gbBody.classList.contains('cd-pos-bottom') && gbBody.classList.contains('film-side'), 'Tablet Bridge applyUi defaults to center and applies opacity & side film strip');
  vm.runInContext('applyUi({ cdPos: "bottom", cdOp: 0.7 });', gbCtx);
  ok(gbRoot['--ui-cd-opacity'] === '0.7' && gbBody.classList.contains('cd-pos-bottom') && !gbBody.classList.contains('cd-pos-center'), 'Tablet Bridge applyUi switches to bottom and updates opacity');
  vm.runInContext('applyUi({ cdPos: "top" });', gbCtx);
  ok(!gbBody.classList.contains('cd-pos-center') && !gbBody.classList.contains('cd-pos-bottom'), 'Tablet Bridge applyUi clears center/bottom classes for top');
}

// 6b. Live Layout Editor open/close round-trip navigation runtime test
{
  const fnOpenLeb = grabFunction(src, 'openLayoutEditor');
  const fnCloseLeb = grabFunction(src, 'closeLayoutEditor');
  ok(!!fnOpenLeb && !!fnCloseLeb, 'found openLayoutEditor() and closeLayoutEditor() in booth.src.html');
  const makeNode = (cls = [], extra = {}) => Object.assign({
    hidden: false,
    textContent: '',
    innerHTML: '',
    style: { top: '', left: '', display: '' },
    classList: makeClassList(cls),
    querySelector: () => null,
    querySelectorAll: () => [],
    appendChild() {},
    remove() {}
  }, extra);
  const setupEl = makeNode([]);
  const barEl = makeNode([], { hidden: true, offsetWidth: 320, offsetHeight: 200 });
  const cdEl = makeNode([], { style: { top: '384px', left: '683px', display: 'none' } });
  const switched = [];
  const scrolled = [];
  const toasts = [];
  const navEls = { tabSetup: setupEl, layoutEditBar: barEl, countdownOverlay: cdEl };
  const navCtx = {
    layoutEditorActive: false,
    _lebReturnTab: '',
    _lebReturnScrollY: 0,
    state: 'idle',
    shotCanvases: [],
    SAMPLE_PORTRAITS: ['<svg/>'],
    window: { scrollY: 420, innerWidth: 1366, innerHeight: 768, scrollTo: (x, y) => scrolled.push([x, y]) },
    document: {
      body: { classList: makeClassList([]) },
      getElementById: (id) => navEls[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => makeNode()
    },
    switchTab: (t) => { switched.push(t); setupEl.classList.toggle('hidden', t === 'session'); },
    attachCornerResize: () => {},
    updateLebLabels: () => {},
    syncGuestEditorPreview: () => {},
    applyStageAspect: () => {},
    positionLayoutEditOverlays: () => {},
    requestAnimationFrame: (fn) => fn(),
    lebChoices: false,   // ui/pick-size.js: the tool's second view (tested in test-layout-choice-size.mjs)
    lebSetView: () => {},
    closePickPreview: () => {},
    syncPickSizeUi: () => {},
    showToast: (m) => toasts.push(m)
  };
  vm.createContext(navCtx);
  vm.runInContext([fnOpenLeb, fnCloseLeb].join('\n'), navCtx);

  // Round-trip from Setup -> Live Editor -> Done returns to Setup and restores scroll
  vm.runInContext('openLayoutEditor();', navCtx);
  ok(navCtx.layoutEditorActive === true && switched[0] === 'session' && !barEl.hidden, 'openLayoutEditor from Setup switches to session and shows toolbar');
  vm.runInContext('closeLayoutEditor();', navCtx);
  ok(navCtx.layoutEditorActive === false && barEl.hidden && cdEl.style.top === '' && cdEl.style.left === '' && switched[1] === 'setup' && scrolled[0] && scrolled[0][1] === 420 && toasts.length === 1, 'closeLayoutEditor returns to Setup, restores scrollY, clears inline countdown coords, and shows toast');

  // Round-trip from Session stays on Session
  setupEl.classList.add('hidden');
  switched.length = 0; scrolled.length = 0; toasts.length = 0;
  vm.runInContext('openLayoutEditor(); closeLayoutEditor();', navCtx);
  ok(switched.length === 1 && switched[0] === 'session' && scrolled.length === 0 && toasts.length === 1, 'openLayoutEditor from Session stays on Session when Done is clicked');

  // Closing via switchTab('setup') uses skipReturn + silent without recursive switchTab or toast
  setupEl.classList.remove('hidden');
  switched.length = 0; toasts.length = 0;
  vm.runInContext('openLayoutEditor(); closeLayoutEditor({ skipReturn: true, silent: true });', navCtx);
  ok(navCtx.layoutEditorActive === false && switched.length === 1 && toasts.length === 0, 'closeLayoutEditor({ skipReturn, silent }) closes cleanly without bouncing tabs or firing toast');
}

// 7. Built page, navigation round-trip, visual collision guards, Extended Guest Screen, and Tablet Bridge checks
ok(built.includes('id="cdPosChips"') && built.includes('id="uiCdPosSelect"') && built.includes('id="lebCdPosChips"'), 'built protected/booth.html includes all 3 countdown position controls');
ok(built.includes('id="cdOpacityRange"') && built.includes('id="uiCdOpacityRange"') && built.includes('id="lebCdOp"'), 'built protected/booth.html includes all 3 countdown opacity sliders');
ok(built.includes('id="cdLivePreviewBtn"'), 'Countdown & retakes includes direct Preview & adjust live on camera shortcut');
ok(built.includes('Center (Default)'), 'Center is labeled as default in Setup UI');
ok(built.includes("applyUiOpacity('cd', getUiOpacity('cd'), false)"), 'initUiScale restores saved countdown opacity on boot');
ok(built.includes('var(--film-bar-h, 136px)') && built.includes("setProperty('--film-bar-h'"), 'bottom pause countdown clears exact measured --film-bar-h on document.body');
ok(built.includes('body.layout-editing.cd-pos-center .ready-overlay.edit-preview'), 'Live Layout Editor moves Get Ready buttons clear of Center/Bottom countdown');
ok(built.includes('_lebReturnTab') && built.includes("closeLayoutEditor({ skipReturn: true, silent: true })"), 'Live Layout Editor returns to Setup on Done and closes cleanly if switching tabs');
ok(built.includes('.cd.pausing,.cd.pausing .cdw{display:none !important;}') && guestBridge.includes('.cd.pausing,.cd.pausing .cdw{display:none !important;}'), 'Extended Guest Screen and Tablet Bridge hide empty pausing pill between shots');
ok(built.includes("cdOpacity: typeof getUiOpacity === 'function'") && built.includes("'cdPos', 'cdOpacity', 'qrPop'"), 'snapshotSetup, applySetup, and layoutDesignSig handle cdPos and cdOpacity');
ok(bridgeSrc.includes("o.cdPos = typeof getUiCdPos === 'function' ? getUiCdPos() : 'center'"), 'tablet-bridge.js sends cdPos (default center) in uiVars');
ok(guestBridge.includes("var cdPos = (ui.cdPos === 'top' || ui.cdPos === 'bottom') ? ui.cdPos : 'center'"), 'desktop/lib/guest-bridge.mjs defaults tablet guest countdown to center');

// 8. Number only, 60% by default, centred (source + built page + guest screens)
for (const [name, text] of [['booth.src.html', src], ['protected/booth.html', built]]) {
  ok(!/'Shot '\s*\+\s*\(index \+ 1\)/.test(text), name + ' no longer writes "Shot N of M" next to the countdown number');
  ok(text.includes('--ui-cd-opacity: 0.6;') && text.includes('opacity: var(--ui-cd-opacity, 0.6);'), name + ' countdown opacity CSS defaults to 60%');
  ok(['cdOpacityRange', 'uiCdOpacityRange', 'lebCdOp'].every((id) => text.includes('id="' + id + '" min="15" max="100" step="5" value="60"')), name + ' all 3 countdown opacity sliders start at 60');
  ok(text.includes('body.stage-full .countdown-overlay:not(.pausing):not(.has-cue)') && /\.countdown-overlay:not\(\.pausing\):not\(\.has-cue\)\s*\{[^}]*padding: 0 !important;[^}]*background: transparent !important;[^}]*backdrop-filter: none !important;/.test(text), name + ' full-screen countdown has no pill (padding, background, blur) unless it carries text');
  ok(text.includes("classList.toggle('has-cue', cdShot.textContent !== '')"), name + ' flags .has-cue when text sits beside the number');
  ok(/body\.cd-pos-center:not\(\.layout-editing\) \.countdown-overlay\.pausing\s*\{[^}]*top: 18px !important;[^}]*transform: translateX\(-50%\) !important;/.test(text)
    && /body\.stage-full\.cd-pos-center:not\(\.layout-editing\) \.countdown-overlay\.pausing\s*\{[^}]*top: max\(20px, env\(safe-area-inset-top\)\) !important;/.test(text), name + ' the between-shots message goes to the top even when the countdown is centred');
  ok(!/body\.cd-pos-bottom[^{]*\.countdown-overlay\.pausing\s*\{[^}]*top:\s*(18px|max\()/.test(text), name + ' a countdown set to Bottom keeps the message at the bottom');
  ok(text.includes('cdOpacityUser') && text.includes("(s.cdOpacityUser === true || s.cdOpacity < 1)"), name + ' saves and restores whether the operator chose the countdown opacity');
}
ok(src.includes('--ui-cd-opacity:.6;') && src.includes('opacity:var(--ui-cd-opacity,.6);'), 'Extended Guest Screen countdown defaults to 60% opacity');
ok(guestBridge.includes('--ui-cd-opacity:.6;') && guestBridge.includes('opacity:var(--ui-cd-opacity,.6);'), 'Tablet Bridge guest screen countdown defaults to 60% opacity');
ok(!/body\.ps \.cd\{[^}]*(backdrop-filter|rgba\(0,0,0,\.5\))/.test(src) && !/body\.ps \.cd\{[^}]*(backdrop-filter|rgba\(0,0,0,\.5\))/.test(guestBridge), 'guest screens draw the countdown without a pill or blur behind it');
ok(bridgeSrc.includes("op > 0 ? op : (k === 'cd' ? 0.6 : 1)"), 'tablet-bridge.js sends 60% for the countdown when no opacity is set');

if (bad) {
  console.error(bad + ' check(s) failed.');
  process.exit(1);
}
console.log('ALL countdown position & opacity checks passed.');
