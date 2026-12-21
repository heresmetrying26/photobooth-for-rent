// Regression & behavioral tests for beginner-friendly Photographer Desk Template & Flow and Template Maker UX.
// Run: node scripts/test-photoman-flow-ux.mjs
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

let passed = 0;
const asyncQueue = [];
function test(name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') {
      asyncQueue.push(r.then(() => { passed++; console.log('PASS:', name); }, (e) => {
        console.error('FAIL:', name + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1;
      }));
      return;
    }
    passed++; console.log('PASS:', name);
  }
  catch (e) { console.error('FAIL:', name + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1; }
}

function plain(v) { return JSON.parse(JSON.stringify(v)); }

function slice(startMarker, endMarker) {
  const s = html.indexOf(startMarker);
  assert.ok(s >= 0, 'Missing: ' + startMarker);
  const e = html.indexOf(endMarker, s + startMarker.length);
  assert.ok(e > s, 'Missing: ' + endMarker);
  return html.slice(s, e);
}

function makeFakeEl(id, extra = {}) {
  const classes = new Set();
  return Object.assign({
    id, hidden: false, checked: false, value: '', textContent: '', innerHTML: '',
    dataset: {}, children: [],
    classList: {
      toggle(c, on) { if (on === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); } else if (on) classes.add(c); else classes.delete(c); },
      contains(c) { return classes.has(c); }
    },
    querySelectorAll() { return []; },
    appendChild(ch) { this.children.push(ch); }
  }, extra);
}

test('Template & Flow uses clear 2-step flow and hides single-template controls when Portrait/Landscape auto-match is on', () => {
  const sec = slice('id="deskSecTemplate"', 'id="deskSecConnect"');
  assert.match(sec, /id="deskOrientOffBtn"[\s\S]*?Same template for all/);
  assert.match(sec, /id="deskOrientOnBtn"[\s\S]*?Match Portrait \/ Landscape/);
  assert.match(sec, /id="deskSingleTplBox"/);
  assert.match(sec, /id="deskFillBtns"[\s\S]*?Different photos[\s\S]*?Repeat 1 photo/);
  assert.match(sec, /id="deskPortPrevBtn"[\s\S]*?id="deskLandPrevBtn"/);
  assert.match(sec, /id="deskAutoOffBtn"[\s\S]*?id="deskAutoOnBtn"/);
  assert.match(sec, /id="deskFlowQueueBtn"/);

  // Execute actual deskTplNoteUi + deskTplUi in VM sandbox
  const els = {};
  ['deskTplNote', 'deskTplEditBtn', 'deskSingleTplBox', 'deskFillWrap', 'deskFillTitle', 'deskFill',
    'deskOrientMode', 'deskOrientOffBtn', 'deskOrientOnBtn', 'deskOrientPanel', 'deskFillPort',
    'deskFillPortBtns', 'deskFillLand', 'deskFillLandBtns', 'deskPortEditBtn', 'deskLandEditBtn',
    'deskAuto', 'deskAutoOffBtn', 'deskAutoOnBtn', 'deskShowBooth', 'deskTplBadge',
    'deskQueueTplName', 'deskQueueAutoState', 'deskQueueAutoChip'
  ].forEach((id) => { els[id] = makeFakeEl(id); });

  const fnCode = slice('function deskTplNoteUi() {', '// ---- Live Preview Renderer');
  const sb = {
    document: {
      getElementById: (id) => els[id] || null,
      querySelectorAll: () => []
    },
    deskOrientMode: false, deskAutoOn: false, deskShowBooth: false, autoPrint: false,
    deskFill: 'multi', deskFillPort: 'multi', deskFillLand: 'multi',
    deskTplOptions: () => {}, deskFavUi: () => {}, deskStepCueUi: () => {},
    deskTplKey: () => 'pm:t1',
    deskTplForOrient: (o) => (o === 'portrait' ? 'solo' : 'pm:t2'),
    deskSpots: (k) => (k === 'solo' ? 1 : 2),
    deskNeed: () => 2,
    deskNeedFor: (k, f) => (f === 'repeat1' ? 1 : (k === 'solo' ? 1 : 2)),
    deskAutoFresh: () => [],
    deskTplShortName: (k) => (k === 'solo' ? 'Solo' : '4R 2-Shot Film'),
    deskPhotosText: (n) => n + (n === 1 ? ' photo' : ' photos')
  };
  vm.createContext(sb);
  vm.runInContext(fnCode, sb);

  // Single mode: single box visible, orientation panel hidden
  sb.deskTplUi();
  assert.equal(els.deskSingleTplBox.hidden, false);
  assert.equal(els.deskOrientPanel.hidden, true);
  assert.equal(els.deskOrientOffBtn.classList.contains('active'), true);
  assert.equal(els.deskOrientOnBtn.classList.contains('active'), false);
  assert.equal(els.deskFillWrap.hidden, false);
  assert.match(els.deskFillTitle.textContent, /2 photo spots/);
  assert.match(els.deskTplNote.textContent, /Ready:/);

  // Orientation mode: single box hidden (no duplicate pickers!), orientation panel visible
  sb.deskOrientMode = true;
  sb.deskAutoOn = true;
  sb.deskTplUi();
  assert.equal(els.deskSingleTplBox.hidden, true);
  assert.equal(els.deskOrientPanel.hidden, false);
  assert.equal(els.deskOrientOnBtn.classList.contains('active'), true);
  assert.equal(els.deskAutoOnBtn.classList.contains('active'), true);
  assert.equal(els.deskTplBadge.textContent, 'Portrait / Landscape');
  assert.equal(els.deskPortEditBtn.hidden, true);
  assert.equal(els.deskLandEditBtn.hidden, false);
  assert.equal(els.deskFillPortBtns.hidden, true);
  assert.equal(els.deskFillLandBtns.hidden, false);
  assert.equal(els.deskTplNote.classList.contains('is-auto'), true);
});

test('Template Maker has a single desktop Use CTA, Auto-saved pill, and clean 3-step labels', () => {
  const mk = slice('id="deskSecMaker"', 'id="deskStudioPreview"');
  assert.match(mk, /id="pmSavedPill"[^>]*>✓ Auto-saved<\/span>/);
  assert.ok(!/id="pmUseBtn"/.test(mk), 'redundant header pmUseBtn should not compete with the canvas Use button');
  assert.match(mk, /pm-mobile-only-use" id="pmLayerDoneUseBtn"/);
  assert.match(mk, /1\. Layout &amp; Size/);
  assert.match(mk, /2\. Background/);
  assert.match(mk, /3\. Text, Photos &amp; Logo/);
  const pv = slice('id="deskMakerPreviewCard"', 'id="pmPresetHoverPop"');
  assert.match(pv, /id="pmUseBtn2"[^>]*>✓ Use This Template<\/button>/);
});

test('Template Maker tucks advanced options inside collapsible accordions and hides Photo # selector on 1-spot templates', () => {
  const mk = slice('id="deskSecMaker"', 'id="deskStudioPreview"');
  assert.match(mk, /<details class="pm-adv-box" id="pmDesignAdv">/);
  assert.match(mk, /<details class="pm-adv-box" id="pmSpotAdv">/);
  assert.match(mk, /<details class="pm-adv-box" id="pmTextAdv">/);
  assert.match(mk, /<details class="pm-adv-box" id="pmStickerAdv">/);
  const insp = slice('function pmRefreshInspector(', 'function pmRefreshAllUi(');
  assert.match(insp, /shotWrap\.hidden = \(t\.spots \|\| \[\]\)\.length <= 1;/);
});

test('2-up twin text sync updates both halves together when enabled and leaves other half alone when unchecked', () => {
  const code = slice('function pmIsTwoUp(t) {', 'function pmUpdateDesignAdvBadge(t) {');
  const wrap = makeFakeEl('pmTxSyncPairWrap', { hidden: false });
  const chk = makeFakeEl('pmTxSyncPairChk', { checked: true });
  const sb = {
    Math,
    document: { getElementById: (id) => (id === 'pmTxSyncPairWrap' ? wrap : id === 'pmTxSyncPairChk' ? chk : null) }
  };
  vm.createContext(sb);
  vm.runInContext(code, sb);

  const twoUp = {
    w: 1800, h: 1200, splitHalf: true,
    spots: [{ x: 0.045, y: 0.045 }, { x: 0.545, y: 0.045 }],
    texts: [
      { id: 't1', text: 'Memories Made Today', x: 0.25, y: 0.855, rot: 0, color: '#1C1A1E', size: 62 },
      { id: 't2', text: 'EVENT · 2026', x: 0.25, y: 0.935, rot: 0, color: '#6B666C', size: 30 },
      { id: 't3', text: 'Memories Made Today', x: 0.75, y: 0.855, rot: 0, color: '#1C1A1E', size: 62 },
      { id: 't4', text: 'EVENT · 2026', x: 0.75, y: 0.935, rot: 0, color: '#6B666C', size: 30 }
    ]
  };
  assert.equal(sb.pmIsTwoUp(twoUp), true);
  assert.equal(sb.pmFindTwinText(twoUp, 0).id, 't3');

  // Edit left text with sync checked -> right half updates too
  twoUp.texts[0].text = 'Anna & Mark';
  twoUp.texts[0].color = '#8a2be2';
  sb.pmSyncTwinTextProps(twoUp, 0, ['text', 'color']);
  assert.equal(twoUp.texts[2].text, 'Anna & Mark');
  assert.equal(twoUp.texts[2].color, '#8a2be2');

  // Uncheck sync -> right half stays untouched
  chk.checked = false;
  twoUp.texts[0].text = 'Left Only';
  sb.pmSyncTwinTextProps(twoUp, 0, ['text']);
  assert.equal(twoUp.texts[2].text, 'Anna & Mark');

  const single = { w: 1200, h: 1800, splitHalf: false, spots: [{ x: 0.08, y: 0.06 }], texts: [{ id: 't1', x: 0.5, y: 0.85, rot: 0 }] };
  assert.equal(sb.pmIsTwoUp(single), false);
  assert.equal(sb.pmFindTwinText(single, 0), null);
});

test('Starter preset draft reuse replaces an unedited draft in place and protects edited templates', () => {
  const presetBlock = slice('function pmMakeId() {', 'function pmMakeMatchingPair() {');
  const savedPill = makeFakeEl('pmSavedPill');
  const sb = {
    Math, Date, Object, Array, Number, String, JSON,
    setTimeout, clearTimeout,
    localStorage: { setItem: () => {} },
    PM_TPL_KEY: 'pb_pm_tpls',
    pmTpls: [], pmActiveId: '', pmFreshDraftId: '', pmFreshPresetKind: '', pmHoverPreset: '',
    pmHistoryMap: Object.create(null),
    pmSel: { kind: 'spot', idx: 0 }, pmOvImportAsNew: false,
    deskTpl: 'solo', deskTplPort: 'solo', deskTplLand: 'solo',
    deskOverlay: makeFakeEl('deskOverlay'),
    document: { getElementById: (id) => (id === 'pmSavedPill' ? savedPill : null) },
    pmTplById: (id) => sb.pmTpls.find((x) => x.id === id) || null,
    deskValidFavs: () => [],
    pmHidePresetHoverPop: () => {},
    pmCollectAssetsMap: () => ({}),
    deskBroadcast: () => {},
    deskTplUi: () => {},
    deskSchedulePreview: () => {},
    deskRemoteMark: () => {},
    pmRefreshAllUi: () => {},
    pmRenderPresetsUi: () => {},
    showToast: () => {}
  };
  vm.createContext(sb);
  vm.runInContext(presetBlock, sb);

  // Click 3 presets in a row without editing -> still only 1 template (no "Polaroid 2/3" spam!)
  sb.pmCreateFromPreset('polaroid2up');
  assert.equal(sb.pmTpls.length, 1);
  assert.equal(sb.pmTpls[0].name, '4R 2-up Polaroid');

  sb.pmCreateFromPreset('polaroid');
  assert.equal(sb.pmTpls.length, 1);
  assert.equal(sb.pmTpls[0].name, '4R Polaroid Classic');

  sb.pmCreateFromPreset('film2');
  assert.equal(sb.pmTpls.length, 1);
  assert.equal(sb.pmTpls[0].name, '4R 2-Shot Film');

  // Now user customizes it (pmSaveAll without keepDraft) -> next preset click creates a 2nd template safely!
  sb.pmTpls[0].name = 'My Wedding Film';
  sb.pmSaveAll();
  assert.equal(sb.pmFreshDraftId, '');

  sb.pmCreateFromPreset('land4r');
  assert.equal(sb.pmTpls.length, 2);
  assert.equal(sb.pmTpls[0].name, 'My Wedding Film');
  assert.equal(sb.pmTpls[1].name, '4R Landscape 1-Spot');
});

test('Canva-style Template Maker has left icon rail, contextual top toolbar, floating bar, inline text edit, and Undo/Redo', () => {
  const mk = slice('id="deskSecMaker"', 'id="deskStudioPreview"');
  assert.match(mk, /class="pm-canva-shell"/);
  assert.match(mk, /class="pm-canva-rail"[^>]*id="pmStepTabs"/);
  ['design', 'bg', 'photos', 'text', 'elements'].forEach((r) => {
    assert.ok(mk.includes('data-pmrail="' + r + '"'), 'Missing Canva rail button: ' + r);
  });
  assert.match(mk, /id="pmQuickTextBox"[\s\S]*?data-pm-txpreset="heading"[\s\S]*?data-pm-txpreset="sub"[\s\S]*?data-pm-txpreset="date"/);

  const pv = slice('id="deskMakerPreviewCard"', 'id="pmPresetHoverPop"');
  assert.match(pv, /id="pmUndoBtn"[\s\S]*?id="pmRedoBtn"/);
  assert.match(pv, /id="pmCanvaBar"[\s\S]*?id="pmCbBg"[\s\S]*?id="pmCbSpot"[\s\S]*?id="pmCbText"[\s\S]*?id="pmCbSticker"[\s\S]*?id="pmCbLogo"/);
  assert.match(pv, /id="pmFloatBar"[\s\S]*?id="pmFloatEdit"[\s\S]*?id="pmFloatFlip"[\s\S]*?id="pmFloatDup"[\s\S]*?id="pmFloatDel"/);
  assert.match(pv, /<textarea class="pm-inline-edit" id="pmInlineText"/);

  // Execute Undo/Redo stack in VM sandbox
  const histCode = slice('function pmHistoryBucket(id) {', 'function pmSaveAll(opts) {');
  const undoBtn = makeFakeEl('pmUndoBtn', { disabled: true });
  const redoBtn = makeFakeEl('pmRedoBtn', { disabled: true });
  const tpl = {
    id: 't_canva', name: 'Test', w: 1200, h: 1800,
    spots: [{ id: 's1', x: 0.1, y: 0.1, w: 0.8, h: 0.6 }],
    texts: [{ id: 'tx1', text: 'Original Title', x: 0.5, y: 0.85, size: 60 }]
  };
  let savedFromUndo = 0;
  const sb = {
    Math, Object, Array, JSON, clearTimeout,
    pmSaveTimer: null,
    pmHistoryMap: Object.create(null),
    pmTpls: [tpl],
    pmActiveId: 't_canva',
    pmSel: { kind: 'text', idx: 0 },
    document: { getElementById: (id) => (id === 'pmUndoBtn' ? undoBtn : id === 'pmRedoBtn' ? redoBtn : null) },
    pmActive: () => sb.pmTpls[0],
    pmCloseInlineText: () => {},
    pmSaveAll: (opts) => { if (opts && opts.fromUndo) savedFromUndo++; },
    pmRefreshAllUi: () => {},
    showToast: () => {}
  };
  vm.createContext(sb);
  vm.runInContext(histCode, sb);

  // Snapshot 1 (initial)
  sb.pmRecordHistory(sb.pmTpls[0]);
  assert.equal(undoBtn.disabled, true);
  assert.equal(redoBtn.disabled, true);

  // Edit 1 -> Snapshot 2
  sb.pmTpls[0].texts[0].text = 'Anna & Mark';
  sb.pmRecordHistory(sb.pmTpls[0]);
  assert.equal(undoBtn.disabled, false);
  assert.equal(redoBtn.disabled, true);

  // Edit 2 -> Snapshot 3
  sb.pmTpls[0].texts[0].text = 'Wedding 2026';
  sb.pmRecordHistory(sb.pmTpls[0]);

  // Undo twice -> restores Original Title
  sb.pmApplyHistoryStep(-1);
  assert.equal(sb.pmTpls[0].texts[0].text, 'Anna & Mark');
  assert.equal(redoBtn.disabled, false);
  sb.pmApplyHistoryStep(-1);
  assert.equal(sb.pmTpls[0].texts[0].text, 'Original Title');
  assert.equal(undoBtn.disabled, true);

  // Redo once -> back to Anna & Mark
  sb.pmApplyHistoryStep(1);
  assert.equal(sb.pmTpls[0].texts[0].text, 'Anna & Mark');
  assert.equal(savedFromUndo, 3);

  // New edit truncates future redo history
  sb.pmTpls[0].texts[0].text = 'Branch Edit';
  sb.pmRecordHistory(sb.pmTpls[0]);
  assert.equal(redoBtn.disabled, true);

  // Pending debounced edit (mutated live before pmRecordHistory fires) -> Undo restores last snapshot AND Redo brings live edit back!
  sb.pmTpls[0].texts[0].text = 'Unsaved Debounced Typing';
  sb.pmApplyHistoryStep(-1);
  assert.equal(sb.pmTpls[0].texts[0].text, 'Branch Edit');
  assert.equal(redoBtn.disabled, false);
  sb.pmApplyHistoryStep(1);
  assert.equal(sb.pmTpls[0].texts[0].text, 'Unsaved Debounced Typing');
});

test('Bulk Select batching chunks photos accurately across 1-spot, 2-spot, Orientation Auto-Match, and Original modes', () => {
  const batchCode = slice('function deskBuildBulkBatches(items, isOriginal) {', 'function deskBulkSyncUi() {');
  const sb = {
    Math, Array,
    deskOrientMode: false,
    deskFill: 'multi',
    deskTplKey: () => 'pm:two_spot',
    deskNeedFor: (tpl, fill) => (fill === 'repeat1' ? 1 : (tpl === 'solo' ? 1 : 2)),
    deskTplForOrient: (o) => (o === 'landscape' ? 'pm:land_2' : 'solo'),
    deskFillForOrient: (o) => (o === 'landscape' ? 'multi' : 'multi')
  };
  vm.createContext(sb);
  vm.runInContext(batchCode, sb);

  const photos = [
    { id: 1, orient: 'portrait' },
    { id: 2, orient: 'landscape' },
    { id: 3, orient: 'portrait' },
    { id: 4, orient: 'landscape' },
    { id: 5, orient: 'portrait' }
  ];

  // 2-spot multi -> 3 prints: [1,2], [3,4], [5]
  let b = sb.deskBuildBulkBatches(photos, false);
  assert.equal(b.length, 3);
  assert.deepEqual(plain(b.map((x) => x.picks.map((p) => p.id))), [[1, 2], [3, 4], [5]]);
  assert.equal(b[0].tpl, 'pm:two_spot');

  // 2-spot repeat1 -> 5 prints of 1
  sb.deskFill = 'repeat1';
  b = sb.deskBuildBulkBatches(photos, false);
  assert.equal(b.length, 5);
  assert.deepEqual(plain(b.map((x) => x.picks.map((p) => p.id))), [[1], [2], [3], [4], [5]]);

  // Original mode -> 5 solo original prints regardless of template
  sb.deskFill = 'multi';
  b = sb.deskBuildBulkBatches(photos, true);
  assert.equal(b.length, 5);
  assert.ok(b.every((x) => x.original === true && x.tpl === 'solo' && x.picks.length === 1));

  // Portrait/Landscape Auto-Match -> 3 portrait 1-spot prints + 1 landscape 2-spot print
  sb.deskOrientMode = true;
  b = sb.deskBuildBulkBatches(photos, false);
  assert.equal(b.length, 4);
  assert.deepEqual(plain(b.map((x) => ({ tpl: x.tpl, ids: x.picks.map((p) => p.id) }))), [
    { tpl: 'solo', ids: [1] },
    { tpl: 'solo', ids: [3] },
    { tpl: 'solo', ids: [5] },
    { tpl: 'pm:land_2', ids: [2, 4] }
  ]);
});

test('Edit Photo Apply & Add to Print Queue queues single photo, multi-spot selection, and bulk-selected photos cleanly', () => {
  const edCode = slice('function deskEdApply(applyAll, thenQueue) {', "document.getElementById('deskEdit').addEventListener");
  const q1 = { id: 10, adj: null, canvas: {}, used: false };
  const q2 = { id: 11, adj: null, canvas: {}, used: false };
  const q3 = { id: 12, adj: null, canvas: {}, used: false };
  const queuedCalls = [];
  const sb = {
    Object, Array, Promise, setTimeout,
    deskQueue: [q1, q2, q3],
    deskSel: [10, 11],
    deskBulkMode: false,
    deskBulkFormat: 'framed',
    deskBulkCopies: 2,
    deskPreviewMode: 'framed',
    deskEd: { it: q1, adj: { exp: 18 }, batchItems: null },
    deskEdAutoDefault: { checked: false },
    deskAdjClean: (a) => (a && Object.keys(a).length ? a : null),
    deskSaveDefaultAdj: () => {},
    deskEdClose: () => { sb.deskEd.it = null; sb.deskEd.batchItems = null; },
    deskRender: () => {},
    deskSchedulePreview: () => {},
    deskScheduleIdbSave: () => {},
    deskThumb: async () => {},
    showToast: () => {},
    deskQueueBatchesToPrints: (list, opts) => { queuedCalls.push({ ids: list.map((x) => x.id), opts }); }
  };
  vm.createContext(sb);
  vm.runInContext(edCode, sb);

  // Case 1: Single-photo edit inside 2-spot selection -> keeps both spots in one print batch!
  sb.deskEdApply(false, true);
  assert.deepEqual(plain(q1.adj), { exp: 18 });
  assert.equal(queuedCalls.length, 1);
  assert.deepEqual(plain(queuedCalls[0].ids), [10, 11]);
  assert.equal(queuedCalls[0].opts.singleBatch, true);
  assert.equal(queuedCalls[0].opts.original, false);

  // Case 2: Bulk edit of 3 selected photos -> applies look to all 3 & queues as multi-batch with bulk copies/format!
  sb.deskBulkMode = true;
  sb.deskBulkFormat = 'original';
  sb.deskBulkCopies = 3;
  sb.deskEd = { it: q3, adj: { warm: 12 }, batchItems: [q1, q2, q3] };
  sb.deskEdApply(false, true);
  assert.deepEqual(plain(q1.adj), { warm: 12 });
  assert.deepEqual(plain(q2.adj), { warm: 12 });
  assert.deepEqual(plain(q3.adj), { warm: 12 });
  assert.equal(queuedCalls.length, 2);
  assert.deepEqual(plain(queuedCalls[1].ids), [10, 11, 12]);
  assert.equal(queuedCalls[1].opts.singleBatch, false);
  assert.equal(queuedCalls[1].opts.original, true);
  assert.equal(queuedCalls[1].opts.copies, 3);
});

test('Bulk Print All prints queued items sequentially in order, releases canvases, and handles Stop and printer errors safely', async () => {
  const resolveCode = slice('function deskPrFilteredList() {', 'function deskPrSyncBulkBar(filtered) {');
  const runCode = slice('async function deskPrRunBulkPrint() {', 'async function deskPrLoadIntoCard(itemId) {');
  const els = {
    deskPrSize: makeFakeEl('deskPrSize', { value: '4x6' }),
    deskPrPrinter: makeFakeEl('deskPrPrinter', { value: 'helper:DNP-DS620' }),
    deskPrBulkProg: makeFakeEl('deskPrBulkProg', { hidden: true }),
    deskPrBulkProgFill: makeFakeEl('deskPrBulkProgFill', { style: { width: '0%' } }),
    deskPrBulkInfo: makeFakeEl('deskPrBulkInfo')
  };
  const printedLog = [];
  let releasedCanvases = 0;
  let printMode = 'ok';
  const qItem1 = { id: 101, printed: false };
  const qItem2 = { id: 102, printed: false };
  const qItem3 = { id: 103, printed: false };

  const sb = {
    Math, Number, String, Array, Object, Promise, setTimeout,
    document: { getElementById: (id) => els[id] || null },
    deskQueue: [qItem1, qItem2, qItem3],
    // deskPrints is newest-first: #3 (queued, 2 copies), #2 (queued, 1 copy), #1 (already printed)
    deskPrints: [
      { id: 'p3', sessionNum: 3, tpl: 'solo', tplLabel: 'Solo', itemIds: [103], printedCopies: 0, queued: true, copies: 2 },
      { id: 'p2', sessionNum: 2, tpl: 'solo', tplLabel: 'Solo', itemIds: [102], printedCopies: 0, queued: true, copies: 1 },
      { id: 'p1', sessionNum: 1, tpl: 'solo', tplLabel: 'Solo', itemIds: [101], printedCopies: 1, queued: false, copies: 1 }
    ],
    deskPrBulkSel: Object.create(null),
    deskPrBulkRunning: false,
    deskPrBulkStop: false,
    deskPrBusy: false,
    deskPrintBusy: false,
    printing: false,
    deskPrSelId: '',
    deskPrCopies: 1,
    deskPrTplFilterVal: 'all',
    deskPrSearchVal: '',
    deskLastCtx: null,
    deskLast: null,
    deskMaxCopies: () => 10,
    deskPrSetStatus: () => {},
    deskPrintsRender: () => {},
    deskPrintsScheduleSave: () => {},
    deskPrintsIdbSaveNow: () => {},
    deskRender: () => {},
    deskScheduleIdbSave: () => {},
    deskRenderResultCard: () => {},
    showToast: () => {},
    pbReleaseCanvas: () => { releasedCanvases++; },
    deskPrCanvasForItem: async (item) => ({ width: 1200, height: 1800, _id: item.id }),
    deskWithPrintLock: async (fn) => await fn(),
    printSavedNow: async (cv, opts) => {
      printedLog.push({ id: cv._id, copies: opts.copies, size: opts.size, printer: opts.printer });
      if (printMode === 'stop-after-first') {
        sb.deskPrBulkStop = true;
        return { ok: true };
      }
      if (printMode === 'fail-second' && printedLog.length === 2) {
        return { ok: false, error: 'Out of paper' };
      }
      return { ok: true };
    }
  };
  vm.createContext(sb);
  vm.runInContext(resolveCode + '\n' + runCode, sb);

  // Target resolution: picks ONLY the 2 unprinted queued prints in chronological order (#2 then #3)
  const targets = sb.deskPrResolveBulkTargets();
  assert.deepEqual(targets.map((x) => x.id), ['p2', 'p3']);

  // Run bulk print all -> prints #2 (1 copy) then #3 (2 copies), releases both canvases, marks printed
  const ok1 = await sb.deskPrRunBulkPrint();
  assert.equal(ok1, true);
  assert.deepEqual(printedLog, [
    { id: 'p2', copies: 1, size: '4x6', printer: 'helper:DNP-DS620' },
    { id: 'p3', copies: 2, size: '4x6', printer: 'helper:DNP-DS620' }
  ]);
  assert.equal(releasedCanvases, 2);
  assert.equal(sb.deskPrints[0].printedCopies, 2);
  assert.equal(sb.deskPrints[0].queued, false);
  assert.equal(sb.deskPrints[1].printedCopies, 1);
  assert.equal(sb.deskPrints[1].queued, false);
  assert.equal(qItem2.printed, true);
  assert.equal(qItem3.printed, true);
  assert.equal(sb.deskPrBulkRunning, false);

  // Mid-batch Stop test: re-queue p2 & p3 and stop after first print
  printedLog.length = 0;
  releasedCanvases = 0;
  sb.deskPrints[0].printedCopies = 0; sb.deskPrints[0].queued = true;
  sb.deskPrints[1].printedCopies = 0; sb.deskPrints[1].queued = true;
  printMode = 'stop-after-first';
  await sb.deskPrRunBulkPrint();
  assert.equal(printedLog.length, 1);
  assert.equal(printedLog[0].id, 'p2');
  assert.equal(releasedCanvases, 1);
  assert.equal(sb.deskPrints[1].queued, false); // p2 printed
  assert.equal(sb.deskPrints[0].queued, true);  // p3 remains queued!

  // Printer error on 2nd item leaves failed item queued & releases canvas
  printedLog.length = 0;
  releasedCanvases = 0;
  sb.deskPrints[0].printedCopies = 0; sb.deskPrints[0].queued = true;
  sb.deskPrints[1].printedCopies = 0; sb.deskPrints[1].queued = true;
  printMode = 'fail-second';
  const okErr = await sb.deskPrRunBulkPrint();
  assert.equal(okErr, false);
  assert.equal(printedLog.length, 2);
  assert.equal(releasedCanvases, 2);
  assert.equal(sb.deskPrints[1].printedCopies, 1);
  assert.equal(sb.deskPrints[0].printedCopies, 0);
  assert.equal(sb.deskPrints[0].queued, true);
});

test('End-to-end deskQueueBatchesToPrints queues multiple prints sequentially, preserves copies, and frees shot canvases to protect RAM', async () => {
  const queueCode = slice('function deskBulkSelectedItems() {', '// ---- Queue Rendering & Thumbnails ----');
  const recorded = [];
  let releasedShots = 0;
  let releasedCanvases = 0;
  let sessSeq = 40;
  const p1 = { id: 1, orient: 'portrait', blob: 'b1', adj: null, used: false, canvas: null };
  const p2 = { id: 2, orient: 'portrait', blob: 'b2', adj: null, used: false, canvas: null };
  const p3 = { id: 3, orient: 'portrait', blob: 'b3', adj: null, used: false, canvas: null };
  const p4 = { id: 4, orient: 'portrait', blob: 'b4', adj: null, used: false, canvas: null };
  const sb = {
    Math, Number, String, Array, Object, Date, Promise, console,
    DESK_STANDALONE: false,
    printSize: '4x6',
    deskQueue: [p1, p2, p3, p4],
    deskSel: [],
    deskBulkMode: true,
    deskBulkIds: [1, 2, 3, 4],
    deskBulkFormat: 'framed',
    deskBulkCopies: 2,
    deskBulkBusy: false,
    deskExecBusy: false,
    deskOrientMode: false,
    deskFill: 'multi',
    deskPreviewMode: 'framed',
    deskPrints: [],
    document: {
      getElementById: () => null,
      createElement: () => ({ width: 1200, height: 1800, getContext: () => ({ drawImage: () => {} }) })
    },
    deskMaxCopies: () => 10,
    deskTplKey: () => 'pm:two_spot',
    deskTplValid: () => true,
    deskTplLabel: () => '4R 2-Shot Film',
    deskSpots: () => 2,
    deskNeedFor: () => 2,
    deskCropsForPicks: () => ({}),
    deskCanvas: async (pick) => { const c = { width: 2400, height: 1600 }; pick.canvas = c; return c; },
    withDeskTemplateContext: (tpl, fn) => fn(tpl),
    composeCanvas: () => {},
    nextSessionNumber: () => ++sessSeq,
    deskPrintsRecord: (ctx, cv, rel, cb) => {
      recorded.push({ sessionNum: ctx.sessionNum, itemIds: plain(ctx.itemIds), queued: ctx.queued, copies: ctx.copies });
      if (rel) releasedCanvases++;
      if (cb) cb('fake-blob');
    },
    pbReleaseCanvas: () => { releasedCanvases++; },
    pbReleaseShotCanvas: () => { releasedShots++; },
    deskScheduleIdbSave: () => {},
    deskPrintsIdbSaveNow: () => {},
    deskRender: () => {},
    deskPrintsRender: () => {},
    showToast: () => {}
  };
  vm.createContext(sb);
  vm.runInContext(queueCode, sb);

  // Queue 3 of the 4 photos in a 2-spot template -> 2 prints ([1,2] and [3]), 2 copies each!
  const added = await sb.deskQueueBatchesToPrints([p1, p2, p3], { original: false, copies: 2 });
  assert.equal(added, 2);
  assert.deepEqual(recorded, [
    { sessionNum: 41, itemIds: [1, 2], queued: true, copies: 2 },
    { sessionNum: 42, itemIds: [3], queued: true, copies: 2 }
  ]);
  assert.equal(releasedCanvases, 2, 'each composed print canvas must be released after toBlob');
  assert.equal(releasedShots, 3, 'multi-batch queuing must release temporary shot canvases to cap RAM');
  assert.equal(p1.canvas, null);
  assert.equal(p2.canvas, null);
  assert.equal(p3.canvas, null);
  assert.equal(p1.used, true);
  assert.equal(p4.used, false);
  // Only non-queued photo #4 stays checked in deskBulkIds!
  assert.deepEqual(plain(sb.deskBulkIds), [4]);
  assert.equal(sb.deskBulkBusy, false);
  assert.equal(sb.deskExecBusy, false);
});

test('Zero duplicate IDs and zero dangling getElementById references across Desk, Maker, and Prints', () => {
  const deskStart = html.indexOf('id="deskOverlay"');
  const deskEnd = html.indexOf('id="deskViewOverlay"') + 8000;
  const deskHtml = html.slice(deskStart, deskEnd);
  const idMatches = [...deskHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const seen = new Set();
  const dups = [];
  for (const id of idMatches) {
    if (seen.has(id)) dups.push(id);
    seen.add(id);
  }
  assert.deepEqual(dups, [], 'Duplicate HTML IDs found in Photographer Desk: ' + dups.join(', '));

  const jsStart = html.indexOf('function deskStepCueUi()');
  const jsEnd = html.indexOf('async function quickUpload(');
  const deskJs = html.slice(jsStart, jsEnd);
  const getIds = [...new Set([...deskJs.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]))];
  // An element can also be made by the page's own code: `el.id = 'x'` (the mask editor and the version tag), or a slider row whose value label is
  // `<b id="' + id + 'V">` (deskEdMaskSlider('base', ...) makes both 'base' and 'baseV'). Those count as present; a reference with neither still fails.
  const madeInJs = (id) => new RegExp("\\.id\\s*=\\s*'" + id + "'").test(html) || (/V$/.test(id) && html.includes("deskEdMaskSlider('" + id.slice(0, -1) + "'"));
  const missing = getIds.filter((id) => !html.includes('id="' + id + '"') && !madeInJs(id));
  assert.deepEqual(missing, [], 'Missing getElementById targets in booth.html: ' + missing.join(', '));
});

test('Every new UI element ID wired in JS exists in protected/booth.html', () => {
  const requiredIds = [
    'deskOrientOffBtn', 'deskOrientOnBtn', 'deskSingleTplBox', 'deskFillTitle', 'deskFillBtns',
    'deskFillPortBtns', 'deskFillLandBtns', 'deskPortEditBtn', 'deskPortPrevBtn',
    'deskLandEditBtn', 'deskLandPrevBtn', 'deskOrientNewBtn', 'deskAutoOffBtn', 'deskAutoOnBtn',
    'deskFlowMakerBtn', 'deskFlowQueueBtn', 'pmSavedPill', 'pmDesignAdv', 'pmDesignAdvBadge',
    'pmSpShotWrap', 'pmSpotAdv', 'pmSpotAdvBadge', 'pmTxTitle', 'pmTxSyncPairWrap',
    'pmTxSyncPairChk', 'pmTextAdv', 'pmTextAdvBadge', 'pmStickerAdv', 'pmStickerAdvBadge',
    // Canva-style Template Maker IDs
    'pmStepTabs', 'pmQuickTextBox', 'pmUndoBtn', 'pmRedoBtn', 'pmCanvaBar',
    'pmCbBg', 'pmCbSpot', 'pmCbText', 'pmCbSticker', 'pmCbLogo', 'pmCbBgColor', 'pmCbBgSwatches',
    'pmCbShapeRect', 'pmCbShapeCircle', 'pmCbSpShot', 'pmCbSpCenter', 'pmCbSpDup', 'pmCbSpDel',
    'pmCbFont', 'pmCbSizeDown', 'pmCbSizeVal', 'pmCbSizeUp', 'pmCbColor', 'pmCbBold', 'pmCbItalic',
    'pmCbAlign', 'pmCbTxCenter', 'pmCbTxDup', 'pmCbTxDel',
    'pmCbStDown', 'pmCbStVal', 'pmCbStUp', 'pmCbStFlip', 'pmCbStDup', 'pmCbStDel',
    'pmCbLgDown', 'pmCbLgVal', 'pmCbLgUp', 'pmCbLgCenter', 'pmCbLgReplace', 'pmCbLgDel',
    'pmFloatBar', 'pmFloatEdit', 'pmFloatFlip', 'pmFloatDup', 'pmFloatDel', 'pmInlineText',
    // Bulk Select & Bulk Print Queue IDs
    'deskQueueBulkChip', 'deskBulkBar', 'deskBulkCount', 'deskBulkAllBtn', 'deskBulkUnprintedBtn',
    'deskBulkClearBtn', 'deskBulkDoneBtn', 'deskBulkModeFramed', 'deskBulkModeOrig',
    'deskBulkCopiesMinus', 'deskBulkCopiesVal', 'deskBulkCopiesPlus', 'deskBulkEditBtn',
    'deskBulkAddBtn', 'deskBulkOpenPrintsBtn', 'deskQueuePrintBtn', 'deskEdTitle', 'deskEdApplyQueue',
    'deskPrBulkBar', 'deskPrBulkInfo', 'deskPrSelQueuedBtn', 'deskPrSelAllBtn', 'deskPrSelNoneBtn',
    'deskPrStopBulkBtn', 'deskPrPrintAllBtn', 'deskPrBulkProg', 'deskPrBulkProgFill'
  ];
  requiredIds.forEach((id) => {
    assert.ok(html.includes('id="' + id + '"'), 'Missing element id="' + id + '" in booth.html');
  });
});

await Promise.all(asyncQueue);
console.log('\nTotal passed:', passed);
if (process.exitCode) console.log('SOME TESTS FAILED');
