// Paper printed (2026-12-18): the booth now counts sheets of paper for the event, not print presses, so 3 copies at once
// count 3 (client with a 120-print package). Runs the real counting code from the booth page against a fake clock and
// storage, and checks every print path feeds it. Run: node scripts/test-sheet-counter.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
const built = readFileSync(new URL('../protected/booth.html', import.meta.url), 'utf8');
const androidBuilt = readFileSync(new URL('../android/app/src/main/assets/booth.html', import.meta.url), 'utf8');
const iosBuilt = readFileSync(new URL('../ios/photobooth4u/booth.html', import.meta.url), 'utf8');
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; console.log('PASS: ' + msg); };
const fnBody = (s, head) => {
  const a = s.indexOf(head);
  assert.ok(a >= 0, 'missing ' + head);
  let i = s.indexOf('{', a), depth = 0;
  for (; i < s.length; i++) { if (s[i] === '{') depth++; else if (s[i] === '}' && --depth === 0) break; }
  return s.slice(a, i + 1);
};

// ---- The counting code itself, run for real ----
const START = '      // Every print asks here before it goes out';
const END = '      // ---- Guest-facing messages ----';
const a = src.indexOf(START), b = src.indexOf(END);
ok(a > 0 && b > a, 'the paper count sits right after the event print count (reservePrints)');
const block = src.slice(a, b);

const HOUR = 3600000;
let clock = Date.UTC(2026, 11, 18, 10, 0, 0);
class FakeDate extends Date {
  constructor(...args) { if (args.length) super(...args); else super(clock); }
  static now() { return clock; }
}
const store = new Map();
let eventKey = 'Booth A';
let serverAnswer = { ok: true };
let choiceAnswer = 'yes';
let choiceHook = null;
let choiceCalls = 0;
let toasts = [];
const ctx = {
  Date: FakeDate, JSON, Math, Number, String, Object, Array, console,
  localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
  document: { getElementById: () => null, addEventListener() { }, hidden: false },
  window: { addEventListener() { } },
  showToast(msg) { toasts.push(msg); },
  pbChoiceOpen: () => false,
  pbChoose: async (o) => { choiceCalls++; if (choiceHook) choiceHook(o); return choiceAnswer; },
  currentFolderKey: () => eventKey,
  reservePrintsOnServer: async () => serverAnswer
};
vm.createContext(ctx);
vm.runInContext(block + '\nglobalThis.__t = { reservePrints, sheetsNow, sheetsAdd, sheetsTake, sheetsReset, sheetsStartOver, sheetsShown, SHEETS_KEY };', ctx);
const t = ctx.__t;

(async () => {
  ok(t.sheetsNow().n === 0 && t.sheetsNow().prev === null && !t.sheetsShown(t.sheetsNow()), 'a new booth starts at 0 sheets with nothing before, and shows nothing (no change for booths that do not print)');

  // The very first print of an event fails (no printer chosen): no count, nothing shown.
  eventKey = 'Not set up yet';
  await t.reservePrints(2);
  ok(t.sheetsShown(t.sheetsNow()), 'the count shows once a sheet goes out');
  t.sheetsTake(2);
  ok(t.sheetsNow().n === 0 && !t.sheetsShown(t.sheetsNow()), 'a first print that sends nothing leaves no count behind (no "0 sheets" button)');
  eventKey = 'Booth A';

  await t.reservePrints(3);                       // one guest, Print with 3 copies
  ok(t.sheetsNow().n === 3, '3 copies at once count 3 sheets (the client\'s ask)');
  ok(t.sheetsNow().since === clock && t.sheetsNow().last === clock, 'the count remembers when it started and the last sheet');
  const started = clock;

  clock += 10 * 60000;
  await t.reservePrints(2);                       // a 2-page print (or 2 copies)
  ok(t.sheetsNow().n === 5 && t.sheetsNow().since === started && t.sheetsNow().last === clock, 'every later print adds its sheets; the start time stays');

  serverAnswer = { ok: false, left: 0 };          // the event's print limit said no: nothing was printed
  await t.reservePrints(4);
  ok(t.sheetsNow().n === 5, 'a print the event limit refused is not counted');
  serverAnswer = { ok: true, offline: true };     // no internet: the guest still gets the print
  await t.reservePrints(1);
  ok(t.sheetsNow().n === 6, 'a print made offline is counted (the count lives on this device)');
  serverAnswer = { ok: true };

  t.sheetsTake(1);
  ok(t.sheetsNow().n === 5, 'a print that ends without sending anything gives its sheets back');
  t.sheetsTake(50);
  ok(t.sheetsNow().n === 0 && t.sheetsShown(t.sheetsNow()), 'giving back never goes below 0 (an event that printed keeps showing its count)');
  await t.reservePrints(5);

  // Another event name: its own count, like the session numbers. Going back finds the first one untouched.
  eventKey = 'Booth A / Santos Wedding';
  ok(t.sheetsNow().n === 0, 'a new event name starts its own count at 0');
  await t.reservePrints(2);
  ok(t.sheetsNow().n === 2, 'the new event counts on its own');
  eventKey = 'Booth A';
  ok(t.sheetsNow().n === 5, 'switching back to the first event shows its count again');

  // Idle time never resets the count: multi-day events (and reused event names) keep their total until manually restarted.
  clock += 8 * HOUR + 60000;
  ok(t.sheetsNow().n === 5 && t.sheetsNow().prev === null && t.sheetsShown(t.sheetsNow()), 'after 8 hours with no printing the count stays (no auto-reset)');
  clock += 24 * HOUR;
  ok(t.sheetsNow().n === 5 && t.sheetsNow().prev === null && t.sheetsShown(t.sheetsNow()), 'after 24+ hours with no printing the count stays (multi-day event keeps its total)');
  clock += 30 * 24 * HOUR;
  ok(t.sheetsNow().n === 5 && t.sheetsNow().since === started && t.sheetsShown(t.sheetsNow()), 'even 30 days later the count stays until the operator restarts it');
  await t.reservePrints(1);
  ok(t.sheetsNow().n === 6 && t.sheetsNow().since === started && t.sheetsNow().prev === null, 'printing on day 2+ adds onto the same running total');

  // Manual Restart count asks for confirmation via pbChoose; cancelling or switching events mid-prompt keeps the count.
  choiceAnswer = null;
  choiceCalls = 0;
  toasts = [];
  await t.sheetsStartOver();
  ok(choiceCalls === 1 && t.sheetsNow().n === 6 && t.sheetsNow().prev === null && toasts.length === 0, 'cancelling Restart count leaves the total untouched');

  choiceAnswer = 'yes';
  choiceHook = () => { eventKey = 'Booth A / Santos Wedding'; };
  await t.sheetsStartOver();
  choiceHook = null;
  ok(t.sheetsNow().n === 2, 'switching events while the Restart count confirmation is open does not reset the new event');
  eventKey = 'Booth A';
  ok(t.sheetsNow().n === 6, 'switching events while the Restart count confirmation is open leaves the original event untouched');

  await t.sheetsStartOver();
  const s3 = t.sheetsNow();
  ok(s3.n === 0 && s3.prev.n === 6 && s3.since === clock && t.sheetsShown(s3), 'confirming Restart count sets 0 counting from now, keeps the old total as Before, and stays shown as "0 sheets"');
  ok(toasts.some((m) => m.includes('Before: 6 sheets')), 'confirming Restart count announces the previous total in a toast');

  const callsBeforeZero = choiceCalls;
  await t.sheetsStartOver();
  ok(choiceCalls === callsBeforeZero && t.sheetsNow().prev.n === 6, 'Restart count does nothing when already at 0');
  t.sheetsReset();
  ok(t.sheetsNow().prev.n === 6, 'resetting twice in a row keeps the real Before count');

  // Failed print right after Restart count — even inside the exact same millisecond — keeps showing "0 sheets".
  await t.reservePrints(2);
  t.sheetsTake(2);
  ok(t.sheetsNow().n === 0 && t.sheetsShown(t.sheetsNow()) && t.sheetsNow().prev.n === 6, 'a same-ms failed print right after Restart count keeps showing "0 sheets"');

  clock += 60000;
  await t.reservePrints(2);
  ok(t.sheetsNow().n === 2 && t.sheetsNow().since === clock - 60000, 'after Restart count the next print counts from the moment of the restart');
  t.sheetsTake(2);
  ok(t.sheetsNow().n === 0 && t.sheetsShown(t.sheetsNow()), 'a failed print after Restart count keeps showing "0 sheets" (the operator restarted on purpose)');
  clock += 48 * HOUR;
  ok(t.sheetsShown(t.sheetsNow()) && t.sheetsNow().prev.n === 6, 'days later the restarted "0 sheets" state and Before remain intact');

  // Storage stays small: at most 40 events are kept, the oldest go first.
  for (let i = 0; i < 45; i++) { eventKey = 'Event ' + i; clock += 1000; t.sheetsAdd(1); }
  const kept = Object.keys(JSON.parse(store.get(t.SHEETS_KEY)));
  ok(kept.length === 40 && !kept.includes('Event 0') && kept.includes('Event 44'), 'only the 40 most recent events are kept on the device');
  store.set(t.SHEETS_KEY, 'not json');
  ok(t.sheetsNow().n === 0, 'a broken saved count never stops the booth (starts again at 0)');

  // ---- Every print path feeds the count; nothing sent = nothing counted ----
  ok(built === androidBuilt && built === iosBuilt, 'website, Android, and iPad copies of booth.html are byte-identical');
  for (const [label, html] of [['src', src], ['built', built]]) {
    ok(!html.includes('SHEETS_NEW_AFTER_MS') && !/8 hours with no printing/.test(html), label + ': no automatic idle-time reset constant or copy remains');
    ok(/async function reservePrints\(n\) \{\s*const r = await reservePrintsOnServer\(n\);\s*if \(r && r\.ok\) \{ try \{ sheetsAdd\(n\); \} catch \(e\) \{ \} \}/.test(html), label + ': every print that goes out adds its sheets (guest Print, auto-print, Photoman, reprints, Rush all reserve here)');
    const pr = fnBody(html, 'async function printCurrentPhoto(auto, copies)');
    const counted = pr.indexOf('sheetsOut = per * n;');
    ok(counted > pr.indexOf('let res = await reservePrints(per * n);'), label + ': the booth print remembers how many sheets it counted (copies x pages)');
    const afterCount = pr.slice(counted);
    ok(!/return false;/.test(afterCount), label + ': every way the booth print can fail after counting gives the sheets back (no bare return false)');
    ok((afterCount.match(/return notSent\(\);/g) || []).length === 6 && /setPendingPrints\(0\);\s*notSent\(\);/.test(afterCount), label + ': no printer, helper/station failure, Wi-Fi failure, Android print screen and errors all give the sheets back');
    const pn = fnBody(html, 'async function pnRun(cv, opts)');
    ok(/r = await pnRunSend\(cv, opts\)/.test(pn) && /if \(!\(r && r\.ok\) && pnSheetsOut > 0\)/.test(pn), label + ': a reprint that fails gives its sheets back');
    ok(/if \(!res\.ok\) \{ limitReached\(\); return \{ ok: false, error: 'No prints left for this event\.' \}; \}\s*pnSheetsOut = n;/.test(html), label + ': a reprint remembers the sheets it counted');
    // On screen: the dock (operator only, hidden when the booth is locked), its pop-up, the Print pop-up and the Photoman Prints tab.
    ok(/id="sheetsFab" hidden/.test(html) && /<span class="sheets-txt" id="sheetsFabTxt">/.test(html), label + ': the dock count is there and hidden until the first sheet of the event');
    ok(/id="sheetsPop"[^>]*hidden/.test(html) && /id="sheetsPopReset">Restart count</.test(html) && /Stays until you tap Restart count\./.test(html) && /Every copy counts: 3 copies = 3 sheets\./.test(html), label + ': its pop-up explains the count stays until restarted and has Restart count');
    ok(/span:not\(\.pstat-txt\):not\(\.sheets-txt\)/.test(html), label + ': the number stays visible when the dock is a narrow bar');
    ok(/\|\| \(document\.getElementById\('sheetsFab'\) && !document\.getElementById\('sheetsFab'\)\.hidden\) \|\|/.test(fnBody(html, 'function dockWanted()')), label + ': the dock shows when only the count is on it');
    ok(/\['input', 'change'\]\.forEach\(ev => driveFolderKeyInput\.addEventListener\(ev, \(\) => sheetsRefreshUI\(\)\)\)/.test(html), label + ': the count follows an event name change at once');
    ok(/resolveDriveFolder\(\);\s*\}\)\(\);\s*try \{ if \(typeof sheetsRefreshUI === 'function'\) sheetsRefreshUI\(\); \} catch \(e\) \{ \}/.test(html), label + ': startup restores the saved event count right after loading the event name');
    ok(/clearTimeout\(resolveTimer\); resolveDriveFolder\(\); \}\s*try \{ if \(typeof sheetsRefreshUI === 'function'\) sheetsRefreshUI\(\); \} catch \(e\) \{ \}/.test(html), label + ': server latestEvent update refreshes the count right away');
    ok(/id="sheetsPrintedHint" hidden/.test(html) && /data-sheets-reset>Restart count</.test(html) && /try \{ sheetsRefreshUI\(\); \} catch \(e\) \{ \}/.test(fnBody(html, 'function refreshPrintExtras()')) && /try \{ sheetsRefreshUI\(\); \} catch \(e\) \{ \}/.test(fnBody(html, 'function openPrintModal(o)')), label + ': the Print pop-up shows the count with Restart count and refreshes when opened');
    ok(/e\.key === 'Escape' && !printModal\.hidden && !\(typeof pbChoiceOpen === 'function' && pbChoiceOpen\(\)\)/.test(html), label + ': Escape cancels the Restart count confirmation without closing the Print pop-up behind it');
    ok(/id="deskSheetsResetBtn" hidden/.test(html) && /sheetsNow\(\)\.n/.test(fnBody(html, 'function deskPrintsSyncTabBadge()')) && /deskSheetsResetBtn/.test(fnBody(html, 'function deskPrintsSyncTabBadge()')), label + ': the Photoman Prints tab shows sheets of paper and its Restart count button');
  }
  console.log('\nOK: ' + passed + ' checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
