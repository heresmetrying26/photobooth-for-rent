// ---- Video guestbook frames: a picture on top of the message, in the saved video itself ----
// off | ready (a design drawn here, with the event name) | own (the client's see-through PNGs; more than one = the next one for each guest).
// Three recorders, one frame:
//   browser, webcam, Android   the last thing drawn on the canvas that is recorded (vgFrame)
//   laptop, Canon / Nikon HD   shown over live view, put in by FFmpeg afterwards (desktop/lib/spin.mjs, framePng)
//   iPad / iPhone camera       shown by #vgFrameImg, put in by the app's recorder (NativeCameraBridge.swift, args.frame)
// An uploaded frame is never stretched: the video is cropped to the frame's shape. A ready-made one is drawn in the video's own shape.
// Pasted into the booth script. gbCleanFrame() runs before this file's `var`s are set, so it uses none of them.
var gbFr = { turn: 0, key: '', made: null };
function gbCleanFrame(f) {
  f = f && typeof f === 'object' ? f : {};
  var side = function (v) { return Math.max(16, Math.min(4096, Math.round(Number(v) || 0))); };
  return {
    mode: f.mode === 'ready' || f.mode === 'own' ? f.mode : 'off',
    design: ['classic', 'gold', 'garden', 'party', 'film', 'ribbon'].indexOf(f.design) >= 0 ? f.design : 'classic',
    items: (Array.isArray(f.items) ? f.items : []).filter(function (i) { return i && typeof i.id === 'string' && /^a[A-Za-z0-9]{8,32}$/.test(i.id); }).slice(0, 8)
      .map(function (i) { return { id: i.id, name: String(i.name || 'Frame').replace(/[<>]/g, '').slice(0, 60), w: side(i.w), h: side(i.h) }; })
  };
}
function gbFrameAssetIds() { return gbPrefs.frame.items.map(function (i) { return i.id; }); }
// Can this device put a frame in the video? An iPad app from before frames cannot (its recorder ignores them).
function gbFrameCan() {
  if (vgUseNative()) return window.__PBCam.videoFrame === true;
  return vgUseDslrMovie() || typeof HTMLCanvasElement.prototype.captureStream === 'function';
}
function gbFrameOn() { var f = gbPrefs.frame; return (f.mode === 'ready' || (f.mode === 'own' && f.items.length > 0)) && gbFrameCan(); }

// ---- The ready-made designs. u = 1/100 of the short side, so they look the same at every size ----
function gbFrameName(x, name, cx, cy, maxW, size, font, color) {
  if (!name) return;
  x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = color;
  for (var s = size; s > size * .4; s *= .93) { x.font = font.replace('$', Math.round(s) + 'px'); if (x.measureText(name).width <= maxW) break; }
  x.fillText(name, cx, cy, maxW);
}
function gbFrameRing(x, w, h, b, bottom, color) {      // a border with a see-through middle
  x.fillStyle = color; x.beginPath(); x.rect(0, 0, w, h); x.rect(b, b, w - 2 * b, h - b - bottom); x.fill('evenodd');
}
function gbFrameLeaf(x, cx, cy, len, ang, color) {
  x.save(); x.translate(cx, cy); x.rotate(ang); x.fillStyle = color; x.beginPath(); x.moveTo(0, 0);
  x.quadraticCurveTo(len * .5, -len * .28, len, 0); x.quadraticCurveTo(len * .5, len * .28, 0, 0); x.fill(); x.restore();
}
function gbFrameFlower(x, cx, cy, r, color, eye) {
  for (var i = 0; i < 6; i++) { var a = i * Math.PI / 3; x.fillStyle = color; x.beginPath(); x.arc(cx + Math.cos(a) * r * .62, cy + Math.sin(a) * r * .62, r * .48, 0, 7); x.fill(); }
  x.fillStyle = eye; x.beginPath(); x.arc(cx, cy, r * .34, 0, 7); x.fill();
}
function gbFrameDraw(design, x, w, h, name) {
  var u = Math.min(w, h) / 100, i, serif = "600 $ 'Fraunces', Georgia, serif", script = "$ 'Great Vibes', 'Dancing Script', cursive", sans = "800 $ 'Manrope', sans-serif";
  if (design === 'classic') {
    gbFrameRing(x, w, h, 4 * u, name ? 15 * u : 4 * u, '#fffdf8');
    x.strokeStyle = 'rgba(28,26,30,.25)'; x.lineWidth = Math.max(1, .25 * u); x.strokeRect(4 * u, 4 * u, w - 8 * u, h - (name ? 19 : 8) * u);
    gbFrameName(x, name, w / 2, h - 7.4 * u, w - 16 * u, 7.5 * u, serif, '#1c1a1e');
  } else if (design === 'gold') {
    var gd = x.createLinearGradient(0, 0, w, h); gd.addColorStop(0, '#f4dc97'); gd.addColorStop(.5, '#b8862f'); gd.addColorStop(1, '#f4dc97');
    if (name) { var sh = x.createLinearGradient(0, h - 30 * u, 0, h); sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,.65)'); x.fillStyle = sh; x.fillRect(0, h - 30 * u, w, 30 * u); }
    x.strokeStyle = gd; x.lineWidth = 1.1 * u; x.strokeRect(3 * u, 3 * u, w - 6 * u, h - 6 * u);
    x.lineWidth = .4 * u; x.strokeRect(5 * u, 5 * u, w - 10 * u, h - 10 * u);
    gbFrameName(x, name, w / 2, h - 13 * u, w - 24 * u, 13 * u, script, '#f7e3aa');
  } else if (design === 'garden') {
    if (name) { x.fillStyle = 'rgba(255,253,248,.9)'; x.fillRect(0, h - 13 * u, w, 13 * u); gbFrameName(x, name, w / 2, h - 6.2 * u, w - 70 * u, 9.5 * u, script, '#4b5a3c'); }
    [[0, 0, 1, 1], [w, 0, -1, 1], [0, h, 1, -1], [w, h, -1, -1]].forEach(function (c) {
      x.save(); x.translate(c[0], c[1]); x.scale(c[2], c[3]);
      for (var k = 0; k < 7; k++) gbFrameLeaf(x, 1 * u, 1 * u, (k % 2 ? 23 : 29) * u, k * Math.PI / 12, k % 2 ? '#8fa67a' : '#5f7a4d');
      gbFrameFlower(x, 8 * u, 7 * u, 7 * u, '#f3c6c4', '#e6a23c'); gbFrameFlower(x, 19 * u, 5 * u, 4.6 * u, '#fff6ee', '#e6a23c'); gbFrameFlower(x, 5 * u, 18 * u, 4.6 * u, '#e79a98', '#fff1cf');
      x.restore();
    });
  } else if (design === 'party') {
    var cols = ['#ff5a5f', '#ffb400', '#22b8a6', '#4f7cff', '#c65bff'], rnd = fxNoise(77), n = 150;
    for (i = 0; i < n; i++) {
      var t = (rnd() + 1) / 2, d = (rnd() + 1) / 2, e = d * d * 11 * u, edge = i % 4, px = edge === 0 ? e : edge === 1 ? w - e : t * w, py = edge === 2 ? e : edge === 3 ? h - e : t * h;
      x.save(); x.translate(px, py); x.rotate(rnd() * 3); x.fillStyle = cols[i % 5];
      if (i % 3) x.fillRect(-1.1 * u, -.55 * u, 2.2 * u, 1.1 * u); else { x.beginPath(); x.arc(0, 0, .9 * u, 0, 7); x.fill(); }
      x.restore();
    }
    if (name) {
      x.font = '800 ' + Math.round(6 * u) + "px 'Manrope', sans-serif"; var pw = Math.min(w - 16 * u, x.measureText(name).width + 12 * u);
      x.fillStyle = '#4f2bd9'; x.beginPath(); if (x.roundRect) x.roundRect((w - pw) / 2, h - 17 * u, pw, 11 * u, 5.5 * u); else x.rect((w - pw) / 2, h - 17 * u, pw, 11 * u); x.fill();
      gbFrameName(x, name, w / 2, h - 11.3 * u, pw - 8 * u, 6 * u, sans, '#fff');
    }
  } else if (design === 'film') {
    var tall = h > w, L = tall ? h : w, S = tall ? w : h;
    x.save(); if (tall) { x.translate(w, 0); x.rotate(Math.PI / 2); }
    x.fillStyle = '#121013'; x.fillRect(0, 0, L, 10 * u); x.fillRect(0, S - 10 * u, L, 10 * u);
    x.fillStyle = '#f6f1ea'; var holes = Math.round(L / (9 * u)), step = L / holes;
    for (i = 0; i < holes; i++) { x.fillRect((i + .5) * step - 2.2 * u, 3 * u, 4.4 * u, 4 * u); x.fillRect((i + .5) * step - 2.2 * u, S - 7 * u, 4.4 * u, 4 * u); }
    x.restore();
    if (name) { x.shadowColor = 'rgba(0,0,0,.8)'; x.shadowBlur = 2 * u; gbFrameName(x, name, w / 2, h - (tall ? 7 : 16) * u, w - 28 * u, 6.5 * u, serif, '#fff'); x.shadowBlur = 0; }
  } else {
    x.fillStyle = '#c93d27'; x.fillRect(0, h - 14 * u, w, 14 * u); x.fillStyle = '#1c1a1e'; x.fillRect(0, h - 15.4 * u, w, 1.4 * u);
    gbFrameName(x, name, w / 2, h - 6.7 * u, w - 12 * u, 7.5 * u, sans, '#fff');
  }
}

// The frame for a picture of w0 x h0: { el, a (shape), sig }, or null. An upload is used only for its own direction (landscape / portrait).
function gbFramePick(w0, h0) {
  if (!gbFrameOn() || !w0 || !h0) return null;
  var f = gbPrefs.frame, wide = w0 >= h0;
  if (f.mode === 'own') {
    var fit = f.items.filter(function (i) { return (i.w >= i.h) === wide; }), it = fit.length ? fit[gbFr.turn % fit.length] : null, im = it && assetImg(it.id);
    return im ? { el: im, a: it.w / it.h, sig: it.id } : null;
  }
  // The camera's own movie is 16:9, whatever shape its live view has.
  var a = vgUseDslrMovie() ? (wide ? 16 / 9 : 9 / 16) : w0 / h0, H = wide ? 1080 : Math.round(1080 / a), W = wide ? Math.round(1080 * a) : 1080;
  var key = [f.design, W, H, gbPrefs.event, gbFr.fonts || 0].join('|');
  if (gbFr.key !== key) {
    var c = gbFr.made || (gbFr.made = document.createElement('canvas')); c.width = W; c.height = H;
    gbFrameDraw(f.design, c.getContext('2d'), W, H, gbPrefs.event);
    gbFr.key = key; gbFrameFonts();
  }
  return { el: gbFr.made, a: a, sig: key };
}
// The lettering may still be loading the first time: draw again once it is here (once).
function gbFrameFonts() {
  if (gbFr.fonts || gbFr.asked || !document.fonts || !document.fonts.load) return;
  gbFr.asked = true;
  Promise.all(["600 40px 'Fraunces'", "40px 'Great Vibes'", "800 40px 'Manrope'"].map(function (f) { return document.fonts.load(f); }))
    .then(function () { if (vg.state !== 'recording') { gbFr.fonts = 1; gbFrameSample(); try { if (vgIsOpen()) vgLookApply(); } catch (e) { } } }, function () { });
}
// The part of a w0 x h0 picture that is kept: the middle, in the frame's shape.
function gbFrameCrop(w0, h0, a) { var w = Math.min(w0, h0 * a), h = w / a; return { x: (w0 - w) / 2, y: (h0 - h) / 2, w: w, h: h }; }
// The frame as a PNG for the recorders outside the page, no bigger than the video will be.
function gbFramePng(w0, h0, maxSide) {
  var fr = gbFramePick(w0, h0); if (!fr) return '';
  var L = Math.min(1920, maxSide || 1920), w = fr.a >= 1 ? L : L * fr.a, h = w / fr.a, sig = fr.sig + '@' + L;
  if (gbFr.pngSig === sig) return gbFr.png;
  var c = document.createElement('canvas'); c.width = Math.round(w / 2) * 2; c.height = Math.round(h / 2) * 2;
  c.getContext('2d').drawImage(fr.el, 0, 0, c.width, c.height);
  gbFr.png = c.toDataURL('image/png'); gbFr.pngSig = sig; c.width = c.height = 0;
  return gbFr.png;
}
// iPad / iPhone app: the camera picture is behind the page, so the frame is a picture on the page. Answers where the camera goes.
function gbFrameNativeBox(live) {
  var im = document.getElementById('vgFrameImg'), W = Math.round(window.innerWidth || 0), H = Math.round(window.innerHeight || 0), box = { x: 0, y: 0, w: W, h: H };
  var nw = (nativeCam && nativeCam.w) || (W >= H ? 1280 : 720), nh = (nativeCam && nativeCam.h) || (W >= H ? 720 : 1280), fr = live ? gbFramePick(nw, nh) : null;
  im.hidden = !fr;
  if (!fr) return box;
  box.w = Math.round(Math.min(W, H * fr.a)); box.h = Math.round(box.w / fr.a); box.x = Math.round((W - box.w) / 2); box.y = Math.round((H - box.h) / 2);
  if (im.dataset.sig !== fr.sig) { im.dataset.sig = fr.sig; im.src = gbFramePng(nw, nh, 1920); }
  im.style.left = box.x + 'px'; im.style.top = box.y + 'px'; im.style.width = box.w + 'px'; im.style.height = box.h + 'px';
  return box;
}

// ---- Setup > Extras > Video guestbook > Video frame ----
// A small picture of the frame with a person behind it, landscape and portrait.
function gbFrameSample() {
  var f = gbPrefs.frame;
  [['gbFrameWide', 320, 180], ['gbFrameTall', 135, 240]].forEach(function (s) {
    var c = document.getElementById(s[0]), wide = s[1] > s[2], x, im = null, w = s[1] * 2, h = s[2] * 2;
    if (f.mode === 'own') { var it = f.items.filter(function (i) { return (i.w >= i.h) === wide; })[0]; im = it && assetImg(it.id); if (it) { if (wide) h = Math.round(w * it.h / it.w); else w = Math.round(h * it.w / it.h); } }
    c.hidden = f.mode === 'off' || (f.mode === 'own' && !im); if (c.hidden) return;
    c.width = w; c.height = h; x = c.getContext('2d');
    var g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#b9c7d3'); g.addColorStop(1, '#8b9aa8'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    var r = Math.min(w, h) * .17, cy = h * .42; x.fillStyle = '#5c6975'; x.beginPath(); x.arc(w / 2, cy, r, 0, 7); x.fill();
    x.beginPath(); x.ellipse(w / 2, h, r * 2.2, h - cy - r * 1.15, 0, Math.PI, 0); x.fill();
    if (im) x.drawImage(im, 0, 0, w, h); else gbFrameDraw(f.design, x, w, h, gbPrefs.event || 'Event name');
  });
  gbFrameFonts();
}
function gbFrameUi() {
  var f = gbPrefs.frame, el = function (id) { return document.getElementById(id); }, note = '';
  el('gbFrameMode').value = f.mode; el('gbFrameDesign').value = f.design;
  el('gbFrameDesignRow').hidden = f.mode !== 'ready'; el('gbFrameOwn').hidden = f.mode !== 'own'; el('gbFrameTry').hidden = f.mode === 'off';
  var list = el('gbFrameList'); list.replaceChildren();
  f.items.forEach(function (it) {
    var row = document.createElement('div'), n = document.createElement('span'), b = document.createElement('button');
    row.className = 'snd-row'; n.className = 'snd-name'; n.textContent = it.name + ' (' + (it.w >= it.h ? 'landscape' : 'portrait') + ', ' + it.w + ' × ' + it.h + ')';
    b.type = 'button'; b.className = 'link-btn'; b.textContent = 'Remove'; b.addEventListener('click', function () { gbPrefs.frame.items = gbPrefs.frame.items.filter(function (i) { return i.id !== it.id; }); gbFrameSave(); });
    row.append(n, b); list.appendChild(row);
  });
  if (f.mode !== 'off') {
    var can = true; try { can = gbFrameCan(); } catch (e) { }
    if (!can) note = hasNativeCamBridge() ? 'Update the iPad app to save frames in videos. Until then this iPad records without the frame.' : 'This browser cannot add a frame to a video. Use Chrome, Edge or the app.';
    else if (f.mode === 'ready') note = gbPrefs.event ? 'Shows the event name from Screen wording below.' : 'Type the event name in Screen wording below to show it on the frame.';
    else if (f.items.length) {
      var wide = f.items.some(function (i) { return i.w >= i.h; }), tall = f.items.some(function (i) { return i.w < i.h; });
      note = !tall ? 'Only for landscape videos. If this device stands upright, add a portrait frame too.' : !wide ? 'Only for portrait videos. If this device lies sideways, add a landscape frame too.' : 'The booth uses the one that fits how the device is standing.';
    }
  }
  el('gbFrameNote').textContent = note; el('gbFrameNote').hidden = !note;
  gbFrameSample();
}
function gbFrameSave() { gbChanged(); gbFrameUi(); }
// Is the middle see-through? A solid picture would hide the guest.
function gbFrameClear(im) {
  var c = document.createElement('canvas'); c.width = c.height = 30; var x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, 30, 30);
  var d = x.getImageData(9, 9, 12, 12).data, n = 0; for (var i = 3; i < d.length; i += 4) if (d[i] < 60) n++;
  return n / 144 > .4;
}
function gbFrameInit() {
  var file = document.getElementById('gbFrameFile');
  document.getElementById('gbFrameMode').addEventListener('change', function () { gbPrefs.frame.mode = this.value; gbFrameSave(); });
  document.getElementById('gbFrameDesign').addEventListener('change', function () { gbPrefs.frame.design = this.value; gbFrameSave(); });
  document.getElementById('gbFrameTry').addEventListener('click', function () { document.getElementById('gbTuneBtn').click(); });
  document.getElementById('gbFrameUp').addEventListener('click', function () { file.click(); });
  file.addEventListener('change', async function () {
    var fs = Array.prototype.slice.call(file.files || []); file.value = '';
    for (var f of fs) {
      if (gbPrefs.frame.items.length >= 8) { showToast('Up to 8 frames. Remove one first.', 4000); break; }
      try {
        if (!/png|webp/i.test((f.type || '') + ' ' + f.name)) throw new Error('Please choose a PNG with a see-through middle.');
        var url = await readImageFile(f, 1920), im = new Image();
        await new Promise(function (ok, no) { im.onload = ok; im.onerror = function () { no(new Error('That image could not be opened.')); }; im.src = url; });
        var a = im.naturalWidth / im.naturalHeight;
        if (a > 2.6 || a < .38) throw new Error('That picture is too long and thin for a video. Use 1920 × 1080 or 1080 × 1920.');
        if (!gbFrameClear(im)) throw new Error('The middle of “' + f.name + '” is not see-through, so it would hide your guests. Save it as a PNG with an empty middle.');
        var id = await addAsset(url, null, im);
        gbPrefs.frame.items.push({ id: id, name: f.name.replace(/\.[a-z0-9]+$/i, ''), w: im.naturalWidth, h: im.naturalHeight });
        gbFrameSave();
      } catch (e) { showToast(e && e.message || 'That picture could not be used.', 6000); }
    }
  });
}
