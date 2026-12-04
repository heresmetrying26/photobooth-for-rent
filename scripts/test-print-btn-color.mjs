// Setup > Session > Result & QR screen (and Setup > Printer) > "Print button colour":
//   '' (Auto): follows Welcome screen button colour when "Match Welcome screen" is on, or Booth Red (#C93D27) in Classic Dark
//   #RRGGBB:   custom Print button colour across Side-by-side + QR, Side panel No QR, LumaShare Pop-up (with/without QR),
//              Classic Dark & Match Welcome screen, Extended Guest Screen, Tablet Bridge, and Guest Copies modal.
//
// Runs the real getPrintBtnStyleTokens(), refreshPrintBtnColorUI(), and setPrintBtnColorUI() from protected/src/booth.src.html
// inside a stub context, and verifies HTML/CSS/bridge/persistence wiring in both booth.src.html and built protected/booth.html.
// Run: node scripts/test-print-btn-color.mjs   (exit 1 on a problem)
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

const fnHexToRgb = grabFunction(src, 'hexToRgb');
const fnLumOf = grabFunction(src, 'lumOf');
const fnIsHex = grabFunction(src, 'isHex');
const fnTokens = grabFunction(src, 'getPrintBtnStyleTokens');
const fnRefresh = grabFunction(src, 'refreshPrintBtnColorUI');
const fnSet = grabFunction(src, 'setPrintBtnColorUI');

ok(fnTokens && fnRefresh && fnSet, 'found getPrintBtnStyleTokens, refreshPrintBtnColorUI, and setPrintBtnColorUI in booth.src.html');

function makeEnv({ qrMatchWelcome = true, welcomeBtnColor = '#F28DA0', printBtnColor = '', guestBtn = true } = {}) {
  const chips = ['', '#C93D27', '#C5A059', '#1C1A1E', '#FFFFFF', '#1B4D3E', '#1E3A8A'].map((col) => {
    const cls = new Set();
    const attrs = {};
    return {
      dataset: { pcolor: col },
      classList: {
        toggle(k, f) { if (f) cls.add(k); else cls.delete(k); },
        contains(k) { return cls.has(k); }
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; }
    };
  });
  const els = {
    printBtnColorChips: { querySelectorAll: () => chips },
    printBtnAutoDot: { style: {} },
    printBtnColorVal: { textContent: '' },
    printBtnColorCustom: { value: '' },
    printBtnColorHint: { textContent: '' },
    ppPrintBtnColorVal: { textContent: '' },
    ppPrintBtnColorInput: { value: '' },
    ppPrintBtnColorReset: { hidden: true },
    ppPrintBtnColorRow: { style: {} }
  };
  const calls = { sync: 0, preview: 0, guest: 0, save: 0 };
  const ctx = {
    qrMatchWelcome,
    printBtnColor,
    printPrefs: { guestBtn },
    getWelcomeThemeTokens: () => ({ btnColor: welcomeBtnColor }),
    document: { getElementById: (id) => els[id] || null },
    syncResultTheme: () => { calls.sync++; },
    scheduleAfterPreview: () => { calls.preview++; },
    guestRender: () => { calls.guest++; },
    scheduleSetupSave: () => { calls.save++; }
  };
  vm.createContext(ctx);
  vm.runInContext([fnHexToRgb, fnLumOf, fnIsHex, fnTokens, fnRefresh, fnSet].join('\n'), ctx);
  return { ctx, els, chips, calls };
}

// 1. Auto mode in Match Welcome screen follows Welcome button colour
{
  const { ctx } = makeEnv({ qrMatchWelcome: true, welcomeBtnColor: '#F28DA0', printBtnColor: '' });
  const tok = vm.runInContext('getPrintBtnStyleTokens()', ctx);
  ok(!tok.custom && tok.bg === '#F28DA0' && tok.ink === '#1C1A1E' && !tok.isLight, 'Auto + Match Welcome screen follows Welcome button colour (#F28DA0 -> dark readable text)');
}

// 2. Auto mode in Classic Dark falls back to Booth Red (#C93D27)
{
  const { ctx } = makeEnv({ qrMatchWelcome: false, welcomeBtnColor: '#F28DA0', printBtnColor: '' });
  const tok = vm.runInContext('getPrintBtnStyleTokens()', ctx);
  ok(!tok.custom && tok.bg === '#C93D27' && tok.ink === '#ffffff' && !tok.isLight, 'Auto + Classic Dark uses Booth Red (#C93D27 -> white text)');
}

// 3. Custom dark colour overrides both Match Welcome screen and Classic Dark
{
  const { ctx } = makeEnv({ qrMatchWelcome: false, welcomeBtnColor: '#F28DA0', printBtnColor: '#1e3a8a' });
  const tok = vm.runInContext('getPrintBtnStyleTokens()', ctx);
  ok(tok.custom && tok.bg === '#1E3A8A' && tok.ink === '#ffffff' && !tok.isLight && tok.shadow.includes('30,58,138'), 'Custom dark colour (#1E3A8A) applies in Classic Dark with matching shadow and white text');
}

// 4. Custom white colour automatically picks dark text + visible border
{
  const { ctx } = makeEnv({ qrMatchWelcome: true, welcomeBtnColor: '#C93D27', printBtnColor: '#ffffff' });
  const tok = vm.runInContext('getPrintBtnStyleTokens()', ctx);
  ok(tok.custom && tok.bg === '#FFFFFF' && tok.ink === '#1C1A1E' && tok.isLight && tok.border.includes('1.5px solid'), 'Custom white colour (#FFFFFF) gets dark ink and visible border');
}

// 5. setPrintBtnColorUI syncs Result & QR controls, Printer quick control, and triggers preview/save
{
  const { ctx, els, chips, calls } = makeEnv({ qrMatchWelcome: true, welcomeBtnColor: '#F28DA0', printBtnColor: '' });
  vm.runInContext('setPrintBtnColorUI("#1b4d3e", true)', ctx);
  ok(ctx.printBtnColor === '#1B4D3E', 'setPrintBtnColorUI normalizes custom hex to #1B4D3E');
  ok(els.printBtnColorVal.textContent === '#1B4D3E' && els.ppPrintBtnColorVal.textContent === '#1B4D3E', 'both Result & QR and Printer labels show #1B4D3E');
  ok(els.printBtnColorCustom.value === '#1b4d3e' && els.ppPrintBtnColorInput.value === '#1b4d3e', 'both color pickers sync to #1b4d3e');
  ok(els.ppPrintBtnColorReset.hidden === false, 'Printer Auto reset button shows when custom colour is active');
  ok(chips.find((c) => c.dataset.pcolor === '#1B4D3E').classList.contains('active') && chips.find((c) => c.dataset.pcolor === '#1B4D3E').getAttribute('aria-pressed') === 'true' && !chips[0].classList.contains('active') && chips[0].getAttribute('aria-pressed') === 'false', 'Emerald chip active with aria-pressed, Auto chip inactive');
  ok(calls.sync === 1 && calls.preview === 1 && calls.guest === 1 && calls.save === 1, 'triggers syncResultTheme, scheduleAfterPreview, guestRender, and scheduleSetupSave');

  // Efficiency: repeating the exact same hex skips redundant redraws/guest syncs/saves
  vm.runInContext('setPrintBtnColorUI("#1B4D3E", true)', ctx);
  ok(calls.sync === 1 && calls.preview === 1 && calls.guest === 1 && calls.save === 1, 'repeating the same colour skips redundant theme/preview/guest/save work');

  // Resetting back to Auto (empty or invalid hex)
  vm.runInContext('setPrintBtnColorUI("", true)', ctx);
  ok(ctx.printBtnColor === '' && els.printBtnColorVal.textContent === 'Auto' && els.ppPrintBtnColorReset.hidden === true && chips[0].classList.contains('active'), 'resetting to Auto restores Auto chip, hides reset button, and shows Auto dot colour');
  ok(els.printBtnAutoDot.style.background === '#F28DA0', 'Auto dot mirrors Welcome button colour in Match Welcome mode');
}

// 6. Wiring checks in booth.src.html, built booth.html, tablet-bridge.js, and guest-bridge.mjs
ok(built.includes('id="printBtnColorChips"') && built.includes('id="printBtnColorCustom"') && built.includes('id="ppPrintBtnColorInput"'), 'built protected/booth.html contains Result & QR and Printer Print button colour controls');
ok(built.includes('id="welcomeBtnColorCustom"'), 'built protected/booth.html contains Welcome custom button colour picker');
ok(built.includes('var(--print-btn-bg') && built.includes('#copiesSheet #copiesSheetGo'), 'CSS styles #printQuickBtn and #copiesSheetGo via --print-btn-bg');
ok(built.includes('.res-acts #gPrint') && built.includes("gps.setProperty('--print-btn-bg', ptok.bg)"), 'Extended monitor GUEST_HTML styles #gPrint and #gCopiesGo via --print-btn-bg');
ok(built.includes("printBtnColor: isHex(printBtnColor) ? printBtnColor : ''") && built.includes("printBtnColor = isHex(s.printBtnColor) ? s.printBtnColor.toUpperCase() : ''"), 'snapshotSetup and applySetup persist and restore printBtnColor');
ok(built.includes("'qrMatchWelcome', 'printBtnColor'"), 'layoutDesignSig excludes printBtnColor from layout thumbnail invalidation');
ok(bridgeSrc.includes('printBtnTheme') && bridgeSrc.includes('getPrintBtnStyleTokens'), 'tablet-bridge.js sends printBtnTheme to tablet guest screen');
ok(guestBridge.includes('--print-btn-bg') && guestBridge.includes('st.printBtnTheme') && guestBridge.includes('#gPrintBtn'), 'desktop/lib/guest-bridge.mjs applies printBtnTheme to #gPrintBtn and #copiesGo');

if (bad) {
  console.error(bad + ' check(s) failed.');
  process.exit(1);
}
console.log('ALL print button colour checks passed.');
