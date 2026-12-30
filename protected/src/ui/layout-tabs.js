/* ===========================================================================================
   Setup > Layout: two tabs, so the built-in layouts and the renter's own frames are not one long scroll.
     "Ready design layouts"  the built-in layouts (Strips, 4R sheet, Landscape, Receipt)
     "Customised frames"     the renter's own frames (uploaded, or made in the Frame Studio), their photo-spot tools and the collage
   buildLayoutPicker() still builds every group; this only shows the groups of the chosen tab (inline display, no extra DOM).
   This file is pasted into the booth script (scripts/assemble-booth.mjs): top-level names are var / function only.
   =========================================================================================== */
var layTab = 'ready';            // 'ready' | 'frames'
var layTabInited = false;        // false until the first picker build: it then opens on the tab of the layout in use
var layTabLastKey = '';          // the last main layout seen, so the tab only follows a real change of layout

function layTabSplit() { return typeof boothType === 'undefined' || boothType === 'photo'; }
function layTabKeyIsFrame(key) { return key === 'myframe' || key === 'framesheet' || /^(frame|sheet):/.test(String(key || '')); }

function layTabReadyCount() {
  var n = 0;
  try {
    if (typeof guestPickOn === 'undefined' || !guestPickOn || typeof LAYOUT_GROUPS === 'undefined' || typeof isGuestKey !== 'function') return 0;
    LAYOUT_GROUPS.forEach(function (g) { g.keys.forEach(function (k) { if (isGuestKey(k)) n++; }); });
  } catch (e) { n = 0; }
  return n;
}

function layTabLabels() {
  var frames = (typeof myFrames !== 'undefined' && myFrames && myFrames.length) || 0, ready = layTabReadyCount();
  var a = document.getElementById('layTabReadySum'), b = document.getElementById('layTabFramesSum');
  if (a) a.textContent = ready ? ' · ' + ready + ' ticked' : '';
  if (b) b.textContent = frames ? ' (' + frames + ')' : '';
  var note = document.getElementById('layTabNote');
  if (note) {
    note.textContent = layTab === 'frames'
      ? 'Your own frames: upload a Canva PNG or tap Create in app. Use Edit design to add text, auto date or #0001.'
      : 'Built-in layouts that work with every Ready design from Step 1.';
  }
}

// Shows the groups of the chosen tab and marks the tab button.
function layTabApply() {
  var grid = document.getElementById('layoutGrid'), bar = document.getElementById('layTabs');
  if (!grid) return;
  var split = layTabSplit();
  if (bar) bar.hidden = !split;
  var note = document.getElementById('layTabNote');
  if (note) note.hidden = !split;
  var kids = grid.children;
  for (var i = 0; i < kids.length; i++) {
    var g = kids[i];
    if (!g.classList || !g.classList.contains('lay-group')) continue;
    var isF = g.classList.contains('lay-group-frames');
    g.style.display = (!split || (layTab === 'frames') === isF) ? '' : 'none';
  }
  if (bar) {
    var btns = bar.querySelectorAll('[data-laytab]');
    for (var j = 0; j < btns.length; j++) {
      var on = btns[j].getAttribute('data-laytab') === layTab;
      btns[j].classList.toggle('on', on);
      btns[j].setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }
  layTabLabels();
  try { layPrintUi(); } catch (e) { }
  // "Guests see only my frames": offered once there is a frame of your own.
  var only = document.getElementById('framesOnlyRow');
  if (only) {
    only.hidden = !(split && typeof myFrames !== 'undefined' && myFrames && myFrames.length);
    var cb = document.getElementById('framesOnlyToggle');
    if (cb && typeof guestFramesOnly !== 'undefined') cb.checked = !!guestFramesOnly;
  }
}

function layTabSet(tab) {
  layTab = tab === 'frames' ? 'frames' : 'ready';
  layTabInited = true;
  layTabApply();
}

// Called at the end of buildLayoutPicker (which rebuilds the groups every time).
function layTabsRefresh() {
  if (!layTabInited) {
    layTab = (typeof currentLayout !== 'undefined' && layTabKeyIsFrame(currentLayout)) ? 'frames' : 'ready';
    layTabInited = true;
  }
  layTabApply();
  try { if (typeof fsDecorateFramesGrid === 'function') fsDecorateFramesGrid(); } catch (e) { }
}

// Called by setLayout: when the main layout really changes (a frame was added, the last frame was removed ...) show its tab.
function layTabFollow(key) {
  if (key === layTabLastKey) return;
  layTabLastKey = key;
  if (!layTabInited) return;
  var want = layTabKeyIsFrame(key) ? 'frames' : 'ready';
  if (want !== layTab) { layTab = want; layTabApply(); }
}

function layTabsInit() {
  var bar = document.getElementById('layTabs');
  if (!bar || bar._layBound) return;
  bar._layBound = true;
  bar.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-laytab]') : null;
    if (b) layTabSet(b.getAttribute('data-laytab'));
  });
}
try { layTabsInit(); } catch (e) { }
