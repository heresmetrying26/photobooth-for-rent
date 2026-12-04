// Countdown position (Center by default; Top / Center / Bottom) & Countdown opacity (15%–100%):
//   - Controls in Setup > Session > Countdown & retakes (#cdPosChips, #cdOpacityRange),
//     Setup > Session > Screen & lock > Display & monitor size (#uiCdPosSelect, #uiCdOpacityRange),
//     and the On-Screen Live Layout & Resize Editor (#lebCdPosChips, #lebCdOp).
//   - Center (default): vertically centered on the live view, clear of tall guests' faces; .cd-top is off.
//   - Top: keeps existing big top-band cdTopPlan() behavior unchanged.
//   - Bottom: lowers countdown clear of the bottom Cancel button & pause shot bar.
//   - Opacity: 15%–100% synced across all 3 sliders, applied on boot, saved in localStorage + setup,
//     and pushed to Extended Guest Screen & Tablet Bridge.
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
const fnApplyOp = grabFunction(src, 'applyUiOpacity');
const fnPosEditor = grabFunction(src, 'positionLayoutEditOverlays');

ok(fnCdTopPlan && fnLayoutCdTop && fnGetCdPos && fnApplyCdPos && fnGetOp && fnApplyOp && fnPosEditor, 'found countdown position & opacity functions in booth.src.html');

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
  return ['top', 'center', 'bottom'].map((p) => ({
    dataset: { cdPos: p },
    classList: makeClassList(p === 'center' ? ['active'] : [])
  }));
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
  const uiCdPosSelect = { value: 'center', _refreshed: 0, _pillRefresh() { this._refreshed++; } };
  const els = {
    cdPosChips: { querySelectorAll: () => cdChips },
    lebCdPosChips: { querySelectorAll: () => lebChips },
    uiCdPosSelect,
    cdOpacityRange: { value: '100' },
    cdOpacityVal: { textContent: '100%' },
    uiCdOpacityRange: { value: '100' },
    uiCdOpacityVal: { textContent: '100%' },
    lebCdOp: { value: '100' },
    lebCdOpVal: { textContent: '100%' },
    stageFrame,
    countdownOverlay,
    sessionControls,
    filmTrack
  };
  const calls = { syncGuest: 0, stageAspect: 0, save: 0, raf: 0 };
  const ctx = {
    UI_CD_POS_KEY: 'pb_ui_cd_pos',
    UI_CD_OP_KEY: 'pb_ui_cd_opacity',
    UI_BTN_OP_KEY: 'pb_ui_btn_opacity',
    UI_FILM_OP_KEY: 'pb_ui_film_opacity',
    layoutEditorActive: editing,
    localStorage: {
      getItem: (k) => (ls.has(k) ? ls.get(k) : null),
      setItem: (k, v) => ls.set(k, String(v))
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
      getElementById: (id) => els[id] || null
    },
    getComputedStyle: () => ({ getPropertyValue: () => '1' }),
    cdSafeTop: () => 0,
    syncGuestUiScale: () => { calls.syncGuest++; },
    applyStageAspect: () => { calls.stageAspect++; },
    scheduleSetupSave: () => { calls.save++; },
    requestAnimationFrame: (fn) => { calls.raf++; fn(); }
  };
  vm.createContext(ctx);
  vm.runInContext([fnCdTopPlan, fnLayoutCdTop, fnGetCdPos, fnApplyCdPos, fnGetOp, fnApplyOp, fnPosEditor].join('\n'), ctx);
  return { ctx, body, bodyProps, rootProps, els, cdChips, lebChips, uiCdPosSelect, countdownOverlay, calls, ls };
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
  ok(cdChips[2].classList.contains('active') && !cdChips[1].classList.contains('active'), 'Countdown & retakes chips highlight Bottom');
  ok(lebChips[2].classList.contains('active') && !lebChips[1].classList.contains('active'), 'Live Layout Editor chips highlight Bottom');
  ok(uiCdPosSelect.value === 'bottom' && uiCdPosSelect._refreshed === 1, 'Display & monitor size dropdown syncs to Bottom');
  ok(calls.syncGuest === 1 && calls.stageAspect === 1 && calls.save === 1, 'bottom triggers guest sync, stage relayout, and setup save');

  vm.runInContext('applyUiCdPos("bogus", false);', ctx);
  ok(vm.runInContext('getUiCdPos()', ctx) === 'center' && body.classList.contains('cd-pos-center'), 'invalid position safely falls back to center');
}

// 4. Countdown opacity: adjustable 15%–100%, clamps safely, syncs all 3 sliders & labels, persists & saves
{
  const { ctx, rootProps, els, calls, ls } = makeEnv();
  ok(vm.runInContext('getUiOpacity("cd")', ctx) === 1, 'countdown opacity defaults to 1 (100%) when unset');
  vm.runInContext('applyUiOpacity("cd", 0.55, true);', ctx);
  ok(rootProps['--ui-cd-opacity'] === '0.55' && ls.get('pb_ui_cd_opacity') === '0.55', 'applyUiOpacity updates --ui-cd-opacity and localStorage to 0.55');
  ok(els.cdOpacityRange.value === '55' && els.cdOpacityVal.textContent === '55%', 'Countdown & retakes opacity slider/label sync to 55%');
  ok(els.uiCdOpacityRange.value === '55' && els.uiCdOpacityVal.textContent === '55%', 'Display & monitor size opacity slider/label sync to 55%');
  ok(els.lebCdOp.value === '55' && els.lebCdOpVal.textContent === '55%', 'Live Layout Editor opacity slider/label sync to 55%');
  ok(calls.syncGuest === 1 && calls.save === 1, 'countdown opacity triggers guest sync and setup save');

  vm.runInContext('applyUiOpacity("cd", 0.05, false);', ctx);
  ok(rootProps['--ui-cd-opacity'] === '0.15' && els.cdOpacityVal.textContent === '15%', 'countdown opacity clamps at minimum 15% (0.15)');
}

// 5. Live Layout Editor positions countdown cleanly for Top, Center, and Bottom (clear of bottom bar)
{
  const { ctx, countdownOverlay } = makeEnv({ editing: true });
  vm.runInContext('applyUiCdPos("top", false);', ctx);
  const topY = parseInt(countdownOverlay.style.top, 10);
  vm.runInContext('applyUiCdPos("center", false);', ctx);
  const centerY = parseInt(countdownOverlay.style.top, 10);
  vm.runInContext('applyUiCdPos("bottom", false);', ctx);
  const bottomY = parseInt(countdownOverlay.style.top, 10);
  ok(topY === 14, 'editor top placement puts countdown at top of stage (' + topY + 'px)');
  ok(centerY === 384, 'editor center placement puts countdown at vertical center (' + centerY + 'px)');
  ok(bottomY === 478 && bottomY > centerY && bottomY + 88 < 580, 'editor bottom placement lowers countdown below center and clear of bottom shot bar (' + bottomY + 'px)');
}

// 6. Built page, Extended Guest Screen, and Tablet Bridge wiring checks
ok(built.includes('id="cdPosChips"') && built.includes('id="uiCdPosSelect"') && built.includes('id="lebCdPosChips"'), 'built protected/booth.html includes all 3 countdown position controls');
ok(built.includes('id="cdOpacityRange"') && built.includes('id="uiCdOpacityRange"') && built.includes('id="lebCdOp"'), 'built protected/booth.html includes all 3 countdown opacity sliders');
ok(built.includes('Center (Default)'), 'Center is labeled as default in Setup UI');
ok(built.includes("applyUiOpacity('cd', getUiOpacity('cd'), false)"), 'initUiScale restores saved countdown opacity on boot');
ok(built.includes("cdOpacity: typeof getUiOpacity === 'function'") && built.includes("'cdPos', 'cdOpacity', 'qrPop'"), 'snapshotSetup, applySetup, and layoutDesignSig handle cdPos and cdOpacity');
ok(bridgeSrc.includes("o.cdPos = typeof getUiCdPos === 'function' ? getUiCdPos() : 'center'"), 'tablet-bridge.js sends cdPos (default center) in uiVars');
ok(guestBridge.includes("var cdPos = (ui.cdPos === 'top' || ui.cdPos === 'bottom') ? ui.cdPos : 'center'"), 'desktop/lib/guest-bridge.mjs defaults tablet guest countdown to center');

if (bad) {
  console.error(bad + ' check(s) failed.');
  process.exit(1);
}
console.log('ALL countdown position & opacity checks passed.');
