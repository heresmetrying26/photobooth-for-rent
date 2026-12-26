// Setup > Extras > Decorations > Filter > "Buttons on the 'Are you ready?' screen": "Show filters" and "Show the Mirror button".
// Client report 2026-12-26: the filters stayed on the screen with every filter box unticked.
//
// Run: node scripts/test-ready-buttons.mjs   (exit 1 on a problem)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.error('FAIL: ' + m); } };

for (const [name, text] of [['source', read('protected', 'src', 'booth.src.html')], ['built page', read('protected', 'booth.html')]]) {
  ok(/id="filtersShowToggle"[^>]*\bchecked\b/.test(text), name + ': "Show filters" is ticked by default');
  ok(/id="mirrorShowToggle"[^>]*\bchecked\b/.test(text), name + ': "Show the Mirror button" is ticked by default');

  // The real preference functions, with a pretend device store.
  const fns = ['filtersShown', 'mirrorBtnShown', 'filtersStayOpen'].map((f) => (new RegExp('function ' + f + '\\(\\) \\{[\\s\\S]*?\\n      \\}').exec(text) || [''])[0]);
  const keys = (text.match(/var UI_(?:FILTERS_OPEN|FILTERS_SHOW|MIRROR_SHOW)_KEY = '[^']+';/g) || []).join('\n');
  const prefs = (store) => {
    const ctx = { localStorage: { getItem: (k) => (k in store ? store[k] : null) } };
    vm.createContext(ctx);
    vm.runInContext(keys + '\n' + fns.join('\n'), ctx);
    return vm.runInContext('[filtersShown(), mirrorBtnShown(), filtersStayOpen()].join()', ctx);
  };
  const same = (store, want, m) => { const got = prefs(store); ok(got === want, name + ': ' + m + ' (want ' + want + ', got ' + got + ')'); };
  same({}, 'true,true,true', 'a booth that never touched the switches keeps filters and Mirror');
  same({ pb_ui_filters_open: '0' }, 'true,true,false', '"Keep filters open" off still shows the Filters button');
  same({ pb_ui_filters_show: '0' }, 'false,true,false', '"Show filters" off leaves only Mirror, also when "Keep filters open" is on');
  same({ pb_ui_mirror_show: '0' }, 'true,false,true', '"Show the Mirror button" off leaves only the filters');
  same({ pb_ui_filters_show: '1', pb_ui_mirror_show: '1' }, 'true,true,true', 'both switched back on');

  // The styles that take each part away, and the whole box when nothing is left in it.
  for (const sel of ['.filters-off #stageLookBtn', '.filters-off #quickFilters', '.mirror-off #mirrorQuickBtn', '.filters-off.mirror-off']) {
    ok(text.includes('.app-shell.getting-ready .session-controls' + sel), name + ': style for ' + sel);
  }
  ok(!/:not\(\.look-open\) #mirrorQuickBtn/.test(text), name + ': Mirror does not fold away with the filters');

  // Second screen and tablet: no looks on "Are you ready?" when "Show filters" is off; the waiting screen is unchanged.
  const show = (/var show = (guestLooksOn && isTraditional\(\)[^;]*);/.exec(text) || [])[1];
  const tab = (/const looksShow = T\('looks', \(\) => (.*), false\);/.exec(name === 'source' ? read('protected', 'src', 'bridge', 'tablet-bridge.js') : text) || [])[1];
  for (const [where, expr] of [['second screen', show], ['tablet', tab]]) {
    if (!expr) { ok(false, name + ': ' + where + ' rule not found'); continue; }
    for (const on of [true, false]) for (const ready of [true, false]) {
      const got = !!vm.runInNewContext(expr, { guestLooksOn: true, isTraditional: () => true, pickOpen: false, ready, reviewing: false, state: 'idle', sess: null, filtersShown: () => on });
      ok(got === (on || !ready), name + ': ' + where + ', Show filters ' + (on ? 'on' : 'off') + ', ' + (ready ? 'Are you ready' : 'waiting') + ': got ' + got);
    }
  }
}

if (bad) { console.error(bad + ' check(s) failed.'); process.exit(1); }
console.log('OK: filters and the Mirror button can each be shown or hidden on "Are you ready?".');
