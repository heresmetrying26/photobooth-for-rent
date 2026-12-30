/* ===========================================================================================
   Setup > Layout: each layout or frame can have its own paper size and its own printer.
     layoutPaperMap  (pb_layout_paper_map)    card key -> paper size     (declared next to setLayout)
     layoutPrinterMap (pb_layout_printer_map) card key -> printer name   (this device's printers)
     pb_booth_paper                           the booth's paper: what a layout with no size of its own prints on
   Why the booth's paper is kept apart: printSize is also moved by a layout with its own size. Without this, one A4 newspaper
   turned every 4R frame that had no size of its own into A4 (client, 2026-12-29).
   This file is pasted into the booth script (scripts/assemble-booth.mjs): top-level names are var / function only, and
   start-up code may call these before the vars below are set.
   =========================================================================================== */
var LAYOUT_PRINTER_KEY = 'pb_layout_printer_map', BOOTH_PAPER_KEY = 'pb_booth_paper';
var layoutPrinterMap = null;
var layPaperLastKey = '';        // the card whose paper was applied last (two frames share the layout name 'myframe')
var layPrintUndo = null;         // what "Use for all" replaced, until another card is chosen
var layPrintUiSig = '';

function layPrinters() {
  if (!layoutPrinterMap) {
    try { layoutPrinterMap = JSON.parse(localStorage.getItem('pb_layout_printer_map') || '{}') || {}; } catch (e) { layoutPrinterMap = {}; }
  }
  return layoutPrinterMap;
}
function layPrintersSave() { try { localStorage.setItem('pb_layout_printer_map', JSON.stringify(layPrinters())); } catch (e) { } }

// ---- The booth's paper ----
function boothPaperGet() { try { return localStorage.getItem('pb_booth_paper') || ''; } catch (e) { return ''; } }
function boothPaperSet(k) { try { if (k) localStorage.setItem('pb_booth_paper', k); else localStorage.removeItem('pb_booth_paper'); } catch (e) { } }
// Is this size one that a layout asked for? Then it says nothing about the booth's own paper (settings saved by an older version).
function layPaperIsMapped(size) { return Object.keys(layoutPaperMap || {}).some(function (k) { return layoutPaperMap[k] === size; }); }
// A layout with its own size is about to take over: remember what the booth was on.
function layPaperEnter() {
  if (!boothPaperGet() && printSize && !layPaperIsMapped(printSize)) boothPaperSet(printSize);
}
// A layout with no size of its own: back to the booth's paper. Booths that never gave a layout its own size are left alone.
function layPaperLeave() {
  if (!Object.keys(layoutPaperMap || {}).length) return;
  var b = boothPaperGet();
  if (!b || b === printSize || !paperFor(b) || (printSettings() || []).indexOf(b) < 0) return;
  printSize = b;
  try { localStorage.setItem('pb_print_paper', b); } catch (e) { }
}
// The owner picked a paper size on the Printer step (or the Photoman desk): that is the booth's paper.
function boothPaperPicked(size) {
  boothPaperSet(size);
  try {
    var own = layoutPaperMap[layoutCardKey()];
    if (own && own !== size && paperFor(own)) showToast('Booth paper is now ' + paperFor(size).name + '. “' + layCardName(layoutCardKey()) + '” still has its own size, ' + paperFor(own).name + ' (Setup, Layout).', 6000);
  } catch (e) { }
}

// ---- The printer of the open layout, only when this device has it (else prints go the normal way, by paper size) ----
function layoutPrinterNow() {
  try {
    if (typeof soloPaper !== 'undefined' && soloPaper !== null) return '';      // Photoman's one big print
    if (window._deskActiveCtx || (typeof DESK_STANDALONE !== 'undefined' && DESK_STANDALONE)) return '';      // the desk has its own printer choice
    var n = layPrinters()[layoutCardKey()];
    if (!n) return '';
    if (helperOn && helper && Array.isArray(helper.printers) && helper.printers.indexOf(n) >= 0) return n;
    if (wifiByName(n)) return n;
    if (btThermalOn && n === btProfileName() && isReceiptPaper(printSize)) return n;      // a Bluetooth thermal printer has no photo paper
  } catch (e) { }
  return '';
}

// ---- Setup > Layout ----
function layCardName(key) {
  if (/^frame:/.test(key)) { var f = frameById(key.slice(6)); return f ? (f.name || 'Frame ' + (myFrames.indexOf(f) + 1)) : 'My frame'; }
  if (/^sheet:/.test(key)) { var p = presetById(key.slice(6)); return p ? p.name : 'Frame collage'; }
  return layoutName(key);
}
// The cards "Use for all" covers: every frame of the renter's own, or the built-in layouts of the same group.
function layPrintGroup(key) {
  if (/^frame:/.test(key)) return { label: 'my frames', keys: (myFrames || []).map(function (f) { return 'frame:' + f.id; }) };
  var g = LAYOUT_GROUPS.find(function (x) { return x.keys.indexOf(key) >= 0; });
  return g ? { label: g.t + ' layouts', keys: g.keys.filter(function (k) { return LAYOUT_DEFS[k] && layoutAllowedForActiveDesign(k); }) } : null;
}
function layPaperFits(key, size) {      // narrow strip paper only suits strips
  var p = size && paperFor(size);
  if (!p || isReceiptPaper(size) || p.w / p.h >= 0.45) return true;
  if (/^frame:/.test(key)) return isStripFrame(frameById(key.slice(6)));
  return isStripLayout(key) || layoutDef(key).kind === 'receipt';
}
function layPrintBadges() {
  var cards = document.querySelectorAll('#layoutGrid .layout-btn[data-layout]');
  for (var i = 0; i < cards.length; i++) {
    var k = cards[i].dataset.layout, size = layoutPaperMap[k], pr = layPrinters()[k], el = cards[i].querySelector('.lt-own');
    var txt = [size && paperFor(size) ? 'Paper: ' + paperFor(size).name : '', pr ? 'Printer: ' + pr : ''].filter(Boolean).join(' · ');
    if (!txt) { if (el) el.remove(); continue; }
    if (!el) { el = document.createElement('span'); el.className = 'lt-own'; cards[i].appendChild(el); }
    if (el.textContent !== txt) { el.textContent = txt; el.title = txt; }
  }
}
function layPrintUi() {
  var row = document.getElementById('layoutPaperRow'), sel = document.getElementById('layoutPaperSelect');
  if (!row || !sel || typeof layoutCardKey !== 'function') return;
  var key = layoutCardKey(), name = layCardName(key);
  // The other tab is open: the chosen card is not on screen, so the choices would look like they belong to the cards shown there.
  var away = typeof layTab !== 'undefined' && layTabInited && layTabSplit() && (layTab === 'frames') !== layTabKeyIsFrame(key);
  var what = /^frame:/.test(key) ? 'frame' : 'layout';
  document.getElementById('layPrintName').textContent = name;
  document.getElementById('layPrintHead').hidden = away;
  document.getElementById('layPaperLbl').textContent = 'Paper size for this ' + what;
  document.getElementById('layPrinterLbl').textContent = 'Printer for this ' + what;
  var awayEl = document.getElementById('layPrintAway');
  awayEl.hidden = !away;
  if (away) awayEl.textContent = 'Tap a ' + (layTab === 'frames' ? 'frame' : 'layout') + ' above to set its own paper size and printer. Selected now: ' + name + '.';
  document.getElementById('layPrintFields').hidden = away;
  // Printer: only where the booth can choose one. On the iPad's own print screen, or a Print Station, it is chosen there.
  var ps = document.getElementById('layoutPrinterSelect'), cur = layPrinters()[key] || '';
  var can = !useStation() && (voucherPrinterChoices().length > 0 || !!cur);
  document.getElementById('layPrinterField').hidden = !can;
  var html = can ? voucherPrinterOptionsHtml(cur) : '';
  if (html !== layPrintUiSig) { layPrintUiSig = html; ps.innerHTML = html; }
  ps.value = cur;
  var g = layPrintGroup(key), all = document.getElementById('layPrintAll');
  if (layPrintUndo && layPrintUndo.key !== key) layPrintUndo = null;
  all.hidden = !(g && g.keys.length > 1);
  if (g) all.textContent = layPrintUndo ? 'Undo' : 'Use for all ' + g.label + ' (' + g.keys.length + ')';
  layPrintBadges();
}
function layPrintUseForAll() {
  var key = layoutCardKey(), g = layPrintGroup(key);
  if (!g) return;
  if (layPrintUndo) {
    layoutPaperMap = layPrintUndo.paper; layoutPrinterMap = layPrintUndo.printer; layPrintUndo = null;
    showToast('Put back.', 2500);
  } else {
    var size = layoutPaperMap[key] || '', pr = layPrinters()[key] || '', skipped = 0;
    layPrintUndo = { key: key, paper: Object.assign({}, layoutPaperMap), printer: Object.assign({}, layPrinters()) };
    g.keys.forEach(function (k) {
      if (!layPaperFits(k, size)) { skipped++; return; }
      if (size) layoutPaperMap[k] = size; else delete layoutPaperMap[k];
      if (pr) layoutPrinterMap[k] = pr; else delete layoutPrinterMap[k];
    });
    showToast((g.keys.length - skipped) + ' ' + g.label + ' now print on ' + (size ? paperFor(size).name : 'the booth paper') + (pr ? ', on ' + pr : '') + '.' +
      (skipped ? ' ' + skipped + ' do not fit that paper and were left as they were.' : ''), 5000);
  }
  saveLayoutPaperMap(); layPrintersSave();
  refreshPrintUI();
}
function layPrintInit() {
  var ps = document.getElementById('layoutPrinterSelect'), all = document.getElementById('layPrintAll');
  if (!ps || ps._layBound) return;
  ps._layBound = true;
  ps.addEventListener('change', function () {
    var k = layoutCardKey();
    layPrintUndo = null;
    if (ps.value) { layPrinters()[k] = ps.value; warnIfNoPaper(ps.value); } else delete layPrinters()[k];
    layPrintersSave();
    refreshPrintUI();
  });
  all.addEventListener('click', layPrintUseForAll);
}
try { layPrintInit(); } catch (e) { }
