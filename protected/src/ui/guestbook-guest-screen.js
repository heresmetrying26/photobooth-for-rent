// ---- Video guestbook on the guest screen (laptop + second monitor) ----
// The guest window is its own page, so the guestbook opened on the laptop only: guests tapped "Leave a video message" and nothing changed in front of them.
// Recording, saving and every rule stay where they are (vgOverlay on the laptop). The guest window gets a live copy of it: the same words, question, countdown,
// looks and QR code, and a tap there presses the laptop's own button. So the operator can still do everything from the laptop (a monitor without touch).
//   picture, plain camera        the same camera stream in a second <video>
//   picture, look / frame / clip drawn from what the laptop shows, so both are always at the same moment (the sound comes from the laptop once)
// Not shown there: Flip camera, the video size, and "Record a test video" (the owner adjusting the picture).
//
// Pasted into the middle of the booth script: top-level names are var or function only (see CLAUDE.md, "Editing the booth page").
var VGG_PARTS = { big: '#vgBig', q: '#vgQ', panel: '.vg-panel' };
var VGG_CSS = '#vgOverlay.g-vg{font-family:Manrope,system-ui,sans-serif;cursor:default;}#vgOverlay.g-vg[hidden]{display:none;}' +
  '#vgOverlay.g-vg button{font-family:inherit;touch-action:manipulation;-webkit-tap-highlight-color:transparent;}' +
  '#vgOverlay.g-vg.fit #vgVideo,#vgOverlay.g-vg.fit #vgCanvas{object-fit:contain;}' +            // the camera lies down and the monitor stands up: show all of what is recorded
  '#vgOverlay.g-vg .qs-btn{min-height:44px;font-size:clamp(15px,1.7vmin,26px);}' +
  '#vgOverlay.g-vg .vg-panel{gap:clamp(6px,1vmin,16px);padding-bottom:max(18px,2.6vh);}' +
  '#vgOverlay.g-vg .vg-title{font-size:clamp(20px,3.6vmin,58px);line-height:1.15;}#vgOverlay.g-vg .vg-sub{font-size:clamp(14px,1.9vmin,30px);}#vgOverlay.g-vg .vg-event{font-size:clamp(12px,1.5vmin,24px);}' +
  '#vgOverlay.g-vg .cap-go{min-height:clamp(52px,6.4vmin,104px);padding:0 clamp(22px,3vmin,48px);font-size:clamp(17px,2.2vmin,34px);}' +
  '#vgOverlay.g-vg .vg-look{min-height:44px;padding:7px clamp(14px,1.8vmin,28px);font-size:clamp(14px,1.6vmin,24px);}' +
  '#vgOverlay.g-vg .vg-q{width:min(92vw,900px);}#vgOverlay.g-vg .vg-q-text{font-size:clamp(20px,3.8vmin,60px);}#vgOverlay.g-vg .vg-q-next{min-height:44px;font-size:clamp(14px,1.6vmin,24px);}' +
  '#vgOverlay.g-vg .cap-big.rec{font-size:clamp(28px,5.4vmin,84px);top:auto;bottom:66%;}#vgOverlay.g-vg.fit .cap-big.rec{bottom:calc(50% + 28.2vw + 1vmin);}' +      // upright monitor: just above a wide picture
  '#vgOverlay.g-vg .vg-qr img{width:clamp(170px,34vmin,460px);}';

function vgGuestWanted() { try { return !!(localGuestOpen() && vgIsOpen() && !vg.tune); } catch (e) { return false; } }

function vgGuestBuild() {
  var d = G.d, st = d.createElement('style');
  st.textContent = guestHostCssText(/\.qs-(ov|top|btn)|\.cap-(big|go)|\.vg-|#vg/, '#vgOverlay') + VGG_CSS;
  d.head.appendChild(st);
  try { for (var ff of document.fonts) if (ff.status === 'loaded') d.fonts.add(ff); } catch (e) { }
  var ov = d.createElement('div'); ov.id = 'vgOverlay'; ov.hidden = true;
  ov.innerHTML = '<video id="vgVideo" autoplay playsinline></video><canvas id="vgCanvas" hidden></canvas><div class="qs-top"><button type="button" class="qs-btn" id="vgClose">Close</button></div>' +
    Object.keys(VGG_PARTS).map(function (k) { return '<div data-part="' + k + '"></div>'; }).join('');
  var g = { ov: ov, v: ov.querySelector('video'), c: ov.querySelector('canvas'), part: {}, html: {}, mode: '', raf: 0, last: 0, at: -1 };
  Object.keys(VGG_PARTS).forEach(function (k) { g.part[k] = ov.querySelector('[data-part="' + k + '"]'); });
  g.v.muted = true;                                      // the sound comes from the laptop, once
  g.v.addEventListener('loadedmetadata', vgGuestFit);
  ov.addEventListener('pointerdown', function () { vgOverlay.dispatchEvent(new Event('pointerdown')); });      // "somebody is there": the wait before it goes back to Welcome starts again
  ov.addEventListener('click', function (e) {
    e.stopPropagation();                                 // never a photo session behind the guestbook
    var b = e.target.closest('button'); if (!b || b.disabled) return;
    var own = b.id ? vgEl(b.id) : b.dataset.k ? vgEl('vgLooks').querySelector('.vg-look[data-k="' + b.dataset.k + '"]') : null;
    if (own && !own.disabled) own.click();
  });
  d.body.appendChild(ov);
  G.vgg = g;
}
function vgGuestSync() {
  if (!vgGuestWanted()) { vgGuestHide(); return; }
  try {
    if (!G.vgg) vgGuestBuild();
    var g = G.vgg;
    g.ov.hidden = false;
    Object.keys(VGG_PARTS).forEach(function (k) {
      var src = vgOverlay.querySelector(VGG_PARTS[k]), html = src.outerHTML;
      if (g.html[k] === html) return;
      g.html[k] = html;
      var el = G.d.importNode(src, true); g.part[k].replaceWith(el); g.part[k] = el;
    });
    vgGuestMedia();
  } catch (e) { console.warn('Guest screen: video guestbook', e); }
}
function vgGuestHide() {
  try {
    var g = G && G.vgg; if (!g || g.ov.hidden) return;
    g.ov.hidden = true; g.v.srcObject = null; g.mode = ''; g.html = {};
    if (g.raf) { guestWin.cancelAnimationFrame(g.raf); g.raf = 0; }
    g.c.width = g.c.height = 1;
  } catch (e) { /* guest window closed */ }
}
// What the laptop shows right now: the plain camera, the camera with a look or frame (vgCanvas), or the recorded message.
function vgGuestMedia() {
  var g = G.vgg, cv = vgEl('vgCanvas'), cam = vgVideo.srcObject;
  var mode = !cv.hidden ? 'look' : cam ? 'live' : vgVideo.getAttribute('src') ? 'clip' : '';
  g.v.hidden = mode !== 'live'; g.c.hidden = mode !== 'look' && mode !== 'clip';
  if (mode === 'live') {
    if (g.v.srcObject !== cam) g.v.srcObject = cam;
    g.v.style.transform = vgVideo.style.transform;
    if (g.v.paused) { var p = g.v.play(); if (p && p.catch) p.catch(function () { }); }
  } else {
    if (g.v.srcObject) g.v.srcObject = null;
    g.c.style.transform = mode === 'look' ? cv.style.transform : vgVideo.style.transform;
  }
  if (g.mode !== mode) { g.mode = mode; g.at = -1; }
  g.ov.className = 'qs-ov vg-ov g-vg' + (vgOverlay.classList.contains('framed') ? ' framed' : '');
  vgGuestFit();
  if (!g.c.hidden && !g.raf) g.raf = guestWin.requestAnimationFrame(vgGuestPaint);
}
function vgGuestFit() {
  try {
    var g = G.vgg, el = g.mode === 'live' ? g.v : g.c, w = el.videoWidth || el.width, h = el.videoHeight || el.height, sw = guestWin.innerWidth, sh = guestWin.innerHeight;
    g.ov.classList.toggle('fit', w > 1 && h > 1 && (w > h) !== (sw > sh));
  } catch (e) { /* guest window closed */ }
}
function vgGuestPaint(ts) {
  try {
    var g = G && G.vgg; if (!g) return;
    g.raf = 0;
    if (!vgGuestWanted() || g.c.hidden) return;
    g.raf = guestWin.requestAnimationFrame(vgGuestPaint);
    if (ts - g.last < 28) return;                        // about 30 pictures a second, like the laptop
    var clip = g.mode === 'clip', src = clip ? vgVideo : vgEl('vgCanvas'), w = clip ? src.videoWidth : src.width, h = clip ? src.videoHeight : src.height;
    if (!w || !h || (clip && (src.readyState < 2 || src.currentTime === g.at))) return;      // paused: that picture is already there
    g.last = ts; if (clip) g.at = src.currentTime;
    var most = Math.min(vgLowPower() ? 1280 : 1920, Math.max(guestWin.innerWidth, guestWin.innerHeight) * (guestWin.devicePixelRatio || 1)), k = Math.min(1, most / Math.max(w, h));
    var cw = Math.max(2, Math.round(w * k)), ch = Math.max(2, Math.round(h * k));
    if (g.c.width !== cw || g.c.height !== ch) { g.c.width = cw; g.c.height = ch; vgGuestFit(); }
    g.c.getContext('2d').drawImage(src, 0, 0, cw, ch);
  } catch (e) { /* guest window closed */ }
}
// The camera can take a few seconds to open: say so in front of the guest who tapped.
function vgGuestOpening(wait) {
  var t = setTimeout(function () { try { if (localGuestOpen() && !vgIsOpen()) { G.gToast.textContent = 'Getting the camera ready…'; G.gToast.classList.remove('hide'); } } catch (e) { } }, 250);
  return Promise.resolve(wait).finally(function () { clearTimeout(t); try { if (localGuestOpen() && G.gToast.textContent === 'Getting the camera ready…') G.gToast.classList.add('hide'); } catch (e) { } });
}
new MutationObserver(vgGuestSync).observe(vgOverlay, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class', 'style', 'disabled', 'src', 'aria-expanded'] });
['loadedmetadata', 'playing', 'emptied'].forEach(function (n) { vgVideo.addEventListener(n, vgGuestSync); });      // a new camera stream is not a change the observer sees

// ---- "Video Message" in the guest screen's Welcome picture (a photo booth that has the guestbook too) ----
// The buttons are part of the picture there, so a tap on it started a photo session. Where each one is drawn is kept with the picture (shares of its size).
var welHits = new Map(), welHitsDrawn = null;
function welHitsStart(W, H) { welHitsDrawn = { a: W / H, W: W, H: H, list: [] }; }
function welHitsAdd(id, x, y, w, h) { if (welHitsDrawn) welHitsDrawn.list.push({ id: id, x: x / welHitsDrawn.W, y: y / welHitsDrawn.H, w: w / welHitsDrawn.W, h: h / welHitsDrawn.H }); }
function welHitsKeep(url) {
  if (!url || !welHitsDrawn) return;
  welHits.delete(url); welHits.set(url, welHitsDrawn); welHitsDrawn = null;
  if (welHits.size > 6) welHits.delete(welHits.keys().next().value);
}
function welHitAt(img, px, py) {
  var hits = img && welHits.get(img.getAttribute('src')); if (!hits) return '';
  var r = img.getBoundingClientRect(), fit = img.ownerDocument.defaultView.getComputedStyle(img).objectFit; if (!r.width || !r.height) return '';
  var w = r.width, h = r.height, wide = r.width / r.height > hits.a;
  if (fit === 'contain') { if (wide) w = h * hits.a; else h = w / hits.a; }
  else if (fit === 'cover') { if (wide) h = w / hits.a; else w = h * hits.a; }
  var x = px - (r.left + (r.width - w) / 2), y = py - (r.top + (r.height - h) / 2);
  for (var pad = 0; pad <= 10; pad += 10) {              // first the button itself, then a little around it for a finger
    var b = hits.list.find(function (o) { return x >= o.x * w - pad && x <= (o.x + o.w) * w + pad && y >= o.y * h - pad && y <= (o.y + o.h) * h + pad; });
    if (b) return b.id;
  }
  return '';
}
// true: the tap was on Video Message and has been handled.
function guestShortcutTap(e) {
  try {
    if (!G.welOn || state !== 'idle' || flowBusy || gbOnly() || vgIsOpen()) return false;
    if (readyOverlay.classList.contains('ready-active')) return false;
    var card = G.gCard && !G.gCard.classList.contains('hide') ? G.gCard : null;
    var id = welHitAt(card || G.res, e.clientX, e.clientY);
    if (id !== 'vg' || !welcomeShortcutItems(false).some(function (i) { return i.id === id; })) return false;      // the others start a photo session, as before
    gbOnlyStart(true); return true;
  } catch (err) { console.warn('Guest screen: Welcome button', err); }
  return false;
}
