/* ===========================================================================================
   Frame Studio: a small, light editor for "Customised frames" (Setup > Layout > Customised frames).
   Add text, move / resize / rotate, copy & paste (Ctrl+C / Ctrl+V), undo (Ctrl+Z), and find the photo spots by themselves.
   It saves an ordinary frame (a PNG whose photo windows are see-through + the spot list), so printing, sheets, GIFs and
   sync work exactly as for a frame uploaded from Canva. Text stays editable: the editable parts are kept on this device
   (localStorage "pb_fs:<frame id>"); on another device the frame still works and opens with its picture as the base.

   Kept light on purpose (small laptops, 2 GB tablets, old iPads):
   - nothing is built or run until the renter taps Create / Edit; closing removes the DOM and frees every canvas
   - one canvas on screen (at most ~1100 px long side, ~760 on a low-memory device) + one cached artwork canvas;
     no DOM node per element, no libraries
   - draws only when something changed (requestAnimationFrame): no idle loop, no timer runs while it sits idle
   - undo = small JSON snapshots of the element list (max 60), never pictures
   - overlay photos (stickers, logos, doodles, photos) are the frame's own "overlays" (the same ones as Setup's + Add overlay):
     small records on top of the frame, not baked into it. The studio draws a small cached copy of each big one; Close frees them
   - the full-size picture is made once, on Save, and freed straight after

   Parts: 1 model (pure, no DOM: tested in scripts/test-frame-studio.mjs)  2 drawing  3 the window  4 save.
   This file is pasted into the booth script (scripts/assemble-booth.mjs): top-level names are var / function only.
   =========================================================================================== */
var FS_LS = 'pb_fs:';
var FS_HIST_MAX = 60;
var FS_MAX_TEXTS = 30;
var FS_MAX_FIELDS = 12;            // live auto-text fields (Date, #0001, Time, Event name) saved on the frame itself, never baked into the PNG
var FS_MAX_PICS = 24;            // different overlay pictures added in one session (each stays decoded in memory until Save / Close)
var FS_DATE_FMTS = [
  ['mdy2', 'MM/DD/YY (12/16/26)'],
  ['mdy4', 'MM/DD/YYYY (12/16/2026)'],
  ['dmy4', 'DD/MM/YYYY (16/12/2026)'],
  ['ymd', 'YYYY.MM.DD (2026.12.16)'],
  ['mon', 'Dec 16, 2026'],
  ['MON', 'DEC 16, 2026']
];
var FS_NO_FMTS = [
  ['hash4', '#0001'],
  ['no4', 'NO. 0001'],
  ['pad4', '0001'],
  ['pad3', '001'],
  ['hash', '#1'],
  ['plain', '1']
];
var FS_TIME_FMTS = [
  ['12h', '2:34 PM'],
  ['24h', '14:34']
];
var FS_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var fsWarmedFonts = {};
var FS_PRESETS = [
  { id: '4r-p', name: '4R portrait (4×6)', w: 1200, h: 1800 },
  { id: '4r-l', name: '4R landscape (6×4)', w: 1800, h: 1200 },
  { id: 'strip', name: 'Strip (2×6)', w: 600, h: 1800 },
  { id: 'square', name: 'Square (5×5)', w: 1200, h: 1200 }
];
var FS_BG_SWATCHES = ['#ffffff', '#fbf6ef', '#f7e7eb', '#e6efe8', '#dbe8f7', '#1c1a1e', '#c93d27', '#d4a84b'];
var FS_TXT_SWATCHES = ['#1c1a1e', '#ffffff', '#c93d27', '#d4a84b', '#2f8f8f', '#1f3a68', '#7a1f3d', '#f4b6c2'];
var FS_FONT_FALLBACK = [["'Playfair Display', serif", 'Playfair Display'], ["'Montserrat', sans-serif", 'Montserrat'], ["'Dancing Script', cursive", 'Dancing Script'], ['Arial, sans-serif', 'Arial'], ["'Times New Roman', serif", 'Times New Roman']];
var fsClip = null;               // the copied element (kept between designs, so text can be copied from one frame into another)
var fsClipDoc = null;            // { w, h } of the design it was copied from
var fsClipN = 0;                 // how many times it was pasted in a row (each paste lands a little further along)
var fsSeq = 0;
var fsS = null;                  // the open studio, or null

/* ------------------------------------------------ 1. model (pure) ------------------------------------------------ */
function fsNext() { fsSeq++; return 'e' + fsSeq; }
function fsNum(v, d) { v = Number(v); return isFinite(v) ? v : d; }
function fsClamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function fsRnd(v, n) { var m = Math.pow(10, n); return Math.round(v * m) / m; }
function fsDeg(d) { d = ((d % 360) + 360) % 360; return d > 180 ? d - 360 : d; }          // (-180, 180]
function fsQ(v) { var d = ((Math.round((Number(v) || 0) / 90) * 90) % 360 + 360) % 360; return d === 90 || d === 180 || d === 270 ? d : 0; }
function fsMaxSpots() { return (typeof MAX_SPOTS === 'number' && MAX_SPOTS) || 40; }
function fsFonts() { return (typeof FONT_OPTIONS !== 'undefined' && FONT_OPTIONS && FONT_OPTIONS.length) ? FONT_OPTIONS : FS_FONT_FALLBACK; }
function fsDefaultFont() { return "'Playfair Display', serif"; }
function fsIsText(el) { return !!el && el.k === 't'; }
function fsIsSpot(el) { return !!el && el.k === 's'; }
function fsPlain(el) { var o = {}; for (var k in el) if (Object.prototype.hasOwnProperty.call(el, k) && k.charAt(0) !== '_') o[k] = el[k]; return o; }
function fsCopyEl(el) { return JSON.parse(JSON.stringify(fsPlain(el))); }
function fsSpotsOf(doc) { return doc.els.filter(fsIsSpot); }
function fsTextsOf(doc) { return doc.els.filter(fsIsText); }
function fsIsImg(el) { return !!el && el.k === 'i'; }
function fsMaxImgs() { return (typeof MAX_FRAME_OVS === 'number' && MAX_FRAME_OVS) || 30; }
function fsImgsOf(doc) { return doc.els.filter(fsIsImg); }

/* ---- live auto-text fields: {date}, {no}, {time}, {event} (drawn fresh on every photo, synced across devices) ---- */
function fsFieldHasToken(str) { return /\{(date|no|time|event)\}/i.test(String(str || '')); }
function fsFieldTokens(str) {
  var s = String(str || '');
  return { date: /\{date\}/i.test(s), no: /\{no\}/i.test(s), time: /\{time\}/i.test(s), event: /\{event\}/i.test(s) };
}
function fsFieldUsesSession(str) { return /\{(no|time)\}/i.test(String(str || '')); }
function fsIsLiveText(el) { return fsIsText(el) && fsFieldHasToken(el.text); }
function fsStaticTextsOf(doc) { return fsTextsOf(doc).filter(function (e) { return !fsIsLiveText(e); }); }
function fsLiveTextsOf(doc) { return fsTextsOf(doc).filter(fsIsLiveText); }
function fsLayerOf(el) { return fsIsSpot(el) ? 's' : (fsIsImg(el) ? 'i' : (fsIsLiveText(el) ? 'lt' : 't')); }
function fsPad(n, w) { var s = String(Math.max(0, Math.floor(Number(n) || 0))); while (s.length < w) s = '0' + s; return s; }
function fsValidOpt(list, v, dflt) {
  for (var i = 0; i < list.length; i++) if (list[i][0] === v) return v;
  return dflt;
}
function fsParseIsoDate(v) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
  if (!m) return null;
  var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d;
}
function fsFormatDate(d, fmt) {
  if (!(d instanceof Date) || isNaN(d.getTime())) d = new Date();
  var y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate();
  var mm = fsPad(m, 2), dd = fsPad(day, 2), yy = String(y).slice(-2), mon = FS_MONTHS[d.getMonth()] || 'Jan';
  if (fmt === 'mdy4') return mm + '/' + dd + '/' + y;
  if (fmt === 'dmy4') return dd + '/' + mm + '/' + y;
  if (fmt === 'ymd') return y + '.' + mm + '.' + dd;
  if (fmt === 'mon') return mon + ' ' + day + ', ' + y;
  if (fmt === 'MON') return mon.toUpperCase() + ' ' + day + ', ' + y;
  return mm + '/' + dd + '/' + yy;
}
function fsFormatNo(n, fmt) {
  var num = Math.max(1, Math.floor(Number(n) || 1));
  if (fmt === 'no4') return 'NO. ' + fsPad(num, 4);
  if (fmt === 'pad4') return fsPad(num, 4);
  if (fmt === 'pad3') return fsPad(num, 3);
  if (fmt === 'hash') return '#' + num;
  if (fmt === 'plain') return String(num);
  return '#' + fsPad(num, 4);
}
function fsFormatTime(d, fmt) {
  if (!(d instanceof Date) || isNaN(d.getTime())) d = new Date();
  var h = d.getHours(), m = fsPad(d.getMinutes(), 2);
  if (fmt === '24h') return fsPad(h, 2) + ':' + m;
  var ap = h >= 12 ? 'PM' : 'AM';
  return (h % 12 || 12) + ':' + m + ' ' + ap;
}
function fsFieldResolve(el, opts) {
  opts = opts || {};
  var raw = String((el && (el.text != null ? el.text : el.t)) || '');
  if (!fsFieldHasToken(raw)) return raw;
  var isPrev = !!opts.isPreview;
  var liveSess = (typeof sessionNumber === 'number' && sessionNumber > 0) ? sessionNumber : 0;
  var sessNo = opts.sessionNo != null ? opts.sessionNo : (typeof printedNo === 'function' ? printedNo(liveSess) : (liveSess || 1));
  var now = (opts.now instanceof Date && !isNaN(opts.now.getTime()))
    ? opts.now
    : ((!isPrev && liveSess && typeof receiptTime === 'function') ? receiptTime(liveSess) : new Date());
  var evDate = null;
  if (opts.eventDate != null) evDate = opts.eventDate instanceof Date ? opts.eventDate : fsParseIsoDate(opts.eventDate);
  else if (typeof dateOn !== 'undefined' && dateOn && typeof dateInput !== 'undefined' && dateInput && dateInput.value) evDate = fsParseIsoDate(dateInput.value);
  var dateObj = (el.ds === 'event' && evDate) ? evDate : now;
  var evName = opts.eventName != null
    ? String(opts.eventName).trim()
    : ((typeof labelInput !== 'undefined' && labelInput) ? String(labelInput.value || '').trim() : '');
  return raw.replace(/\{(date|no|time|event)\}/gi, function (_, tok) {
    var k = tok.toLowerCase();
    if (k === 'date') return fsFormatDate(dateObj, el.df || 'mdy2');
    if (k === 'no') return fsFormatNo(sessNo, el.nf || 'hash4');
    if (k === 'time') return fsFormatTime(now, el.tf || '12h');
    if (k === 'event') return evName || (isPrev ? 'Event Name' : '');
    return '';
  });
}
function fsCleanField(fd) {
  if (!fd || typeof fd !== 'object') return null;
  var t = String(fd.t == null ? '' : fd.t).slice(0, 200);
  if (!fsFieldHasToken(t)) return null;
  var tk = fsFieldTokens(t);
  var o = {
    t: t,
    x: fsRnd(fsClamp(fsNum(fd.x, 0.5), -0.1, 1.1), 4),
    y: fsRnd(fsClamp(fsNum(fd.y, 0.88), -0.1, 1.1), 4),
    size: fsRnd(fsClamp(fsNum(fd.size, 0.045), 0.008, 0.4), 4),
    font: String(fd.font || fsDefaultFont()).slice(0, 120),
    color: /^#[0-9a-f]{6}$/i.test(fd.color || '') ? fd.color : '#1c1a1e'
  };
  var rot = fsRnd(fsDeg(fsNum(fd.rot, 0)), 1);
  if (rot) o.rot = rot;
  if (fd.bold) o.bold = true;
  if (fd.italic) o.italic = true;
  if (fd.align === 'left' || fd.align === 'right') o.align = fd.align;
  if (tk.date) {
    var df = fsValidOpt(FS_DATE_FMTS, fd.df, 'mdy2');
    if (df !== 'mdy2') o.df = df;
    if (fd.ds === 'event') o.ds = 'event';
  }
  if (tk.no) {
    var nf = fsValidOpt(FS_NO_FMTS, fd.nf, 'hash4');
    if (nf !== 'hash4') o.nf = nf;
  }
  if (tk.time) {
    var tf = fsValidOpt(FS_TIME_FMTS, fd.tf, '12h');
    if (tf !== '12h') o.tf = tf;
  }
  return o;
}
function fsCleanFields(arr) {
  if (!Array.isArray(arr) || !arr.length) return [];
  var out = [];
  for (var i = 0; i < arr.length && out.length < FS_MAX_FIELDS; i++) {
    var c = fsCleanField(arr[i]);
    if (c) out.push(c);
  }
  return out;
}
function fsCloneFields(arr) { return fsCleanFields(arr).map(function (fd) { return JSON.parse(JSON.stringify(fd)); }); }
function fsFieldToFrame(el, W, H) {
  return fsCleanField({
    t: el.text, x: el.x / W, y: el.y / H, size: el.size / W, rot: el.rot || 0,
    font: el.font, color: el.color, bold: !!el.bold, italic: !!el.italic, align: el.align,
    df: el.df, ds: el.ds, nf: el.nf, tf: el.tf
  });
}
function fsFieldFromFrame(fd, W, H) {
  var c = fsCleanField(fd);
  if (!c) return null;
  var t = {
    k: 't', id: fsNext(), x: c.x * W, y: c.y * H, size: fsClamp(c.size * W, 8, W * 0.6), rot: c.rot || 0,
    text: c.t, font: c.font, color: c.color, bold: !!c.bold, italic: !!c.italic, align: c.align || 'center'
  };
  if (c.df) t.df = c.df;
  if (c.ds) t.ds = c.ds;
  if (c.nf) t.nf = c.nf;
  if (c.tf) t.tf = c.tf;
  return t;
}
function fsFieldsOut(doc) {
  var out = [];
  fsLiveTextsOf(doc).forEach(function (t) {
    if (out.length >= FS_MAX_FIELDS) return;
    var fd = fsFieldToFrame(t, doc.w, doc.h);
    if (fd) out.push(fd);
  });
  return out;
}
function fsFrameFieldsList(f) { return (f && Array.isArray(f.fields)) ? f.fields : []; }
function fsFrameUsesSessionNo(f) {
  var list = fsFrameFieldsList(f);
  for (var i = 0; i < list.length; i++) if (list[i] && fsFieldUsesSession(list[i].t)) return true;
  return false;
}
function fsLayoutUsesSessionNo(layoutKey) {
  var k = String(layoutKey || '');
  if (k === 'myframe') return typeof activeFrame === 'function' ? fsFrameUsesSessionNo(activeFrame()) : false;
  if (/^frame:/.test(k)) return typeof frameById === 'function' ? fsFrameUsesSessionNo(frameById(k.slice(6))) : false;
  if (k === 'framesheet') {
    var items = typeof liveSheetItems === 'function' ? liveSheetItems() : [];
    for (var i = 0; i < items.length; i++) {
      var pc = typeof sheetPieceById === 'function' ? sheetPieceById(items[i].f) : null;
      if (pc && !pc.isReady && fsFrameUsesSessionNo(pc)) return true;
    }
    return false;
  }
  if (/^sheet:/.test(k) && typeof sheetPresets !== 'undefined' && Array.isArray(sheetPresets)) {
    var pid = k.slice(6), pr = null;
    for (var j = 0; j < sheetPresets.length; j++) if (sheetPresets[j] && sheetPresets[j].id === pid) { pr = sheetPresets[j]; break; }
    var pItems = pr && Array.isArray(pr.items) ? pr.items : [];
    for (var m = 0; m < pItems.length; m++) {
      var f2 = typeof frameById === 'function' ? frameById(pItems[m].f) : null;
      if (f2 && fsFrameUsesSessionNo(f2)) return true;
    }
  }
  return false;
}
function fsFieldSummary(fields) {
  var has = { date: false, no: false, time: false, event: false };
  (Array.isArray(fields) ? fields : []).forEach(function (fd) {
    var tk = fsFieldTokens(fd && (fd.t != null ? fd.t : fd.text));
    if (tk.date) has.date = true;
    if (tk.no) has.no = true;
    if (tk.time) has.time = true;
    if (tk.event) has.event = true;
  });
  var parts = [];
  if (has.date) parts.push('Date');
  if (has.no) parts.push('#0001');
  if (has.time) parts.push('Time');
  if (has.event) parts.push('Event name');
  return parts.join(' · ');
}
function fsWarmFieldFonts(fields, onReady) {
  if (!document.fonts || !document.fonts.load || !Array.isArray(fields) || !fields.length) return;
  var need = [];
  fields.forEach(function (fd) {
    if (!fd || !fd.font) return;
    var css = fsFontCss(fd, 40);
    if (fsWarmedFonts[css]) return;
    fsWarmedFonts[css] = 1;
    need.push(document.fonts.load(css, '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ/:.#').catch(function () { }));
  });
  if (need.length && typeof onReady === 'function') {
    Promise.all(need).then(function () { try { onReady(); } catch (e) { } }, function () { });
  }
}
function fsWarmAllFrameFonts() {
  if (typeof myFrames === 'undefined' || !Array.isArray(myFrames)) return;
  var all = [];
  myFrames.forEach(function (f) { fsFrameFieldsList(f).forEach(function (fd) { all.push(fd); }); });
  if (all.length) fsWarmFieldFonts(all, function () { try { if (typeof renderSetupPreview === 'function') renderSetupPreview(); } catch (e) { } });
}

function fsMakeText(doc, over) {
  var t = { k: 't', id: fsNext(), x: doc.w / 2, y: doc.h * 0.88, size: Math.round(doc.w * 0.075), rot: 0, text: 'Your text', font: fsDefaultFont(), color: '#1c1a1e', bold: false, italic: false, align: 'center' };
  if (over) for (var k in over) t[k] = over[k];
  return t;
}
function fsMakeSpot(doc, over) {
  var s = { k: 's', id: fsNext(), x: doc.w / 2, y: doc.h / 2, w: Math.round(doc.w * 0.5), h: Math.round(doc.h * 0.3), rot: 0, s: 0, round: false, z: 0 };
  if (over) for (var k in over) s[k] = over[k];
  return s;
}

// An overlay photo (a sticker, logo, doodle or photo). It is the frame's own "overlay" { id (the picture), x, y (centre, 0-1 of the page), s (width, 0-1 of the page
// width), r (degrees), knockoutWhite, full } and the booth draws it on top of the photos and the text. In the studio: aid = the picture (an asset id, or a "p1"
// token until it is saved), x / y = centre, w / h in design pixels (h = w * ar: a picture keeps its shape), rot = any angle, kw = the plain white background is
// taken off, full = covers the whole page and stays in place (it can only be deleted).
function fsMakeImg(doc, aid, ar, over) {
  ar = ar > 0 && isFinite(ar) ? ar : 1;
  var w = Math.round(doc.w * (doc.h / doc.w >= 1.8 ? 0.52 : 0.34));
  if (w * ar > doc.h * 0.8) w = Math.max(16, Math.round(doc.h * 0.8 / ar));
  var o = { k: 'i', id: fsNext(), aid: aid, x: doc.w / 2, y: doc.h * 0.46, w: w, h: w * ar, ar: ar, rot: 0, kw: false, full: false };
  if (over) for (var k in over) o[k] = over[k];
  return o;
}
function fsImgFromOverlay(ov, iw, ih, W, H) {              // iw / ih = the picture as the booth shows it (white taken off and trimmed, when that is on)
  var full = !!ov.full, w = full ? W : fsClamp(fsNum(ov.s, 0.24), 0.04, 1.6) * W, ar = full ? H / W : (ih > 0 && iw > 0 ? ih / iw : 1);
  return { k: 'i', id: fsNext(), aid: ov.id, x: full ? W / 2 : fsNum(ov.x, 0.5) * W, y: full ? H / 2 : fsNum(ov.y, 0.5) * H, w: w, h: full ? H : w * ar, ar: ar, rot: full ? 0 : fsDeg(fsNum(ov.r, 0)), kw: !!ov.knockoutWhite, full: full };
}
function fsImgToOverlay(el, W, H, id) {
  if (el.full) { var f = { id: id, x: 0.5, y: 0.5, s: 1, r: 0, full: true }; if (el.kw) f.knockoutWhite = true; return f; }
  var o = { id: id, x: fsRnd(fsClamp(el.x / W, -0.25, 1.25), 4), y: fsRnd(fsClamp(el.y / H, -0.25, 1.25), 4), s: fsRnd(fsClamp(el.w / W, 0.04, 1.6), 4), r: Math.round(fsDeg(el.rot || 0)) || 0 };
  if (el.kw) o.knockoutWhite = true;
  return o;
}

// A frame's spot (0-1 of the frame, tilt a, photo turn r) <-> a studio spot (centre + size in design pixels, one free rotation).
// The photo turn (0/90/180/270) is folded into the rotation and given back on save, so a box can simply be turned any amount.
function fsSpotFromFrame(sp, W, H) {
  var r = fsQ(sp.r), odd = r === 90 || r === 270, wpx = sp.w * W, hpx = sp.h * H;
  var o = { k: 's', id: fsNext(), x: (sp.x + sp.w / 2) * W, y: (sp.y + sp.h / 2) * H, w: odd ? hpx : wpx, h: odd ? wpx : hpx, rot: fsDeg((sp.a || 0) + r), s: sp.s >= 1 ? Math.round(sp.s) : 0, round: !!sp.round, z: Math.round(sp.z || 0) };
  if (sp.top) o.top = true;
  if (sp.k && sp.k.c) o.kc = { c: sp.k.c.slice(), t: sp.k.t };
  return o;
}
function fsSpotToFrame(el, W, H) {
  var th = fsDeg(el.rot || 0), k = Math.round(th / 90), a = fsRnd(th - 90 * k, 1), q = ((k % 4) + 4) % 4, odd = q % 2 === 1;
  var w = (odd ? el.h : el.w) / W, h = (odd ? el.w : el.h) / H;
  var o = { x: el.x / W - w / 2, y: el.y / H - h / 2, w: w, h: h };
  if (a) { o.a = a; o.x = fsClamp(o.x, -0.5, 1); o.y = fsClamp(o.y, -0.5, 1); o.w = fsClamp(o.w, 0.01, 1); o.h = fsClamp(o.h, 0.01, 1); }
  else { o.w = fsClamp(o.w, 0.01, 1); o.h = fsClamp(o.h, 0.01, 1); o.x = fsClamp(o.x, 0, 1 - o.w); o.y = fsClamp(o.y, 0, 1 - o.h); }
  o.x = fsRnd(o.x, 4); o.y = fsRnd(o.y, 4); o.w = fsRnd(o.w, 4); o.h = fsRnd(o.h, 4);
  if (q) o.r = q * 90;
  if (el.z) o.z = Math.round(el.z);
  if (el.top) o.top = true;
  if (el.s >= 1) o.s = Math.round(el.s);
  if (el.round) o.round = true;
  if (el.kc && el.kc.c) o.k = { c: el.kc.c.slice(), t: el.kc.t };
  return o;
}

// Photo numbers. 0 = "not numbered by hand" (the app works the shots out itself); once one box is numbered they all are.
function fsManual(doc) { return doc.els.some(function (e) { return fsIsSpot(e) && e.s >= 1; }); }
function fsManualize(doc) {
  var sp = fsSpotsOf(doc);
  if (!sp.length || fsManual(doc)) return;
  var done = false;
  try {
    if (typeof frameManualize === 'function') {            // the app's own rule (matching strips share their photos)
      var tmp = { w: doc.w, h: doc.h, spots: sp.map(function (e) { return fsSpotToFrame(e, doc.w, doc.h); }) };
      if (doc.rep) tmp.rep = doc.rep;
      frameManualize(tmp);
      if (tmp.spots.every(function (t) { return t.s >= 1; })) { sp.forEach(function (e, i) { e.s = tmp.spots[i].s; }); done = true; }
    }
  } catch (err) { done = false; }
  if (!done) sp.forEach(function (e, i) { e.s = i + 1; });
}
function fsCompact(doc) {                                  // no gaps: 1, 3, 5 becomes 1, 2, 3
  var vals = [];
  fsSpotsOf(doc).forEach(function (e) { if (e.s >= 1 && vals.indexOf(e.s) < 0) vals.push(e.s); });
  vals.sort(function (a, b) { return a - b; });
  fsSpotsOf(doc).forEach(function (e) { if (e.s >= 1) e.s = vals.indexOf(e.s) + 1; });
}
function fsNewShotNo(doc) {                                // a new box is a new photo when the frame is numbered by hand
  if (!fsManual(doc)) return 0;
  var mx = 0; fsSpotsOf(doc).forEach(function (e) { if (e.s > mx) mx = e.s; });
  return Math.min(fsMaxSpots(), mx + 1);
}
function fsSetShot(doc, el, n) {
  fsManualize(doc);
  el.s = fsClamp(Math.round(fsNum(n, 1)), 1, fsMaxSpots());
  fsCompact(doc);
}

// A fresh design: one photo box and a line of text, so it is never an empty page.
function fsStarter(doc) {
  var W = doc.w, H = doc.h, els = [];
  if (W / H <= 0.45) {                                     // a strip: three boxes in a column
    var bw = Math.round(W * 0.84), bh = Math.round(H * 0.27);
    [0.17, 0.46, 0.75].forEach(function (cy) { els.push(fsMakeSpot(doc, { x: W / 2, y: H * cy, w: bw, h: bh })); });
    els.push(fsMakeText(doc, { y: H * 0.94, size: Math.round(W * 0.1) }));
  } else if (W > H * 1.1) {                                // landscape
    els.push(fsMakeSpot(doc, { x: W / 2, y: H * 0.45, w: Math.round(W * 0.9), h: Math.round(H * 0.72) }));
    els.push(fsMakeText(doc, { y: H * 0.89, size: Math.round(H * 0.09) }));
  } else if (Math.abs(W - H) < W * 0.1) {                  // square
    els.push(fsMakeSpot(doc, { x: W / 2, y: H * 0.43, w: Math.round(W * 0.84), h: Math.round(H * 0.7) }));
    els.push(fsMakeText(doc, { y: H * 0.88, size: Math.round(W * 0.08) }));
  } else {                                                 // 4R portrait
    els.push(fsMakeSpot(doc, { x: W / 2, y: H * 0.42, w: Math.round(W * 0.84), h: Math.round(H * 0.7) }));
    els.push(fsMakeText(doc, { y: H * 0.88, size: Math.round(W * 0.085) }));
  }
  doc.els = els;
  doc.starter = true;
}
function fsNewDoc(preset) {
  var p = preset || FS_PRESETS[0], d = { w: p.w, h: p.h, bg: '#ffffff', key: null, artTok: '', els: [], preset: p.id, starter: false };
  fsStarter(d);
  return d;
}
function fsPresetById(id) { for (var i = 0; i < FS_PRESETS.length; i++) if (FS_PRESETS[i].id === id) return FS_PRESETS[i]; return null; }

// Changing a design's size keeps everything in the same place relative to the page.
function fsResizeDoc(doc, W, H) {
  var kx = W / doc.w, ky = H / doc.h, ks = Math.min(kx, ky);
  doc.els.forEach(function (e) {
    e.x *= kx; e.y *= ky;
    if (fsIsText(e)) e.size = Math.max(8, e.size * ks);
    else if (fsIsImg(e)) { if (e.full) { e.w = W; e.h = H; e.x = W / 2; e.y = H / 2; } else { e.w *= kx; e.h *= kx; } }   // a picture keeps its shape: its width is a share of the page width
    else { e.w *= kx; e.h *= ky; }
  });
  doc.w = W; doc.h = H;
}

/* ---- history: small JSON snapshots of what can change (never pictures) ---- */
function fsSnap(s) { return JSON.stringify({ els: s.doc.els.map(fsPlain), bg: s.doc.bg, art: s.doc.artTok, key: s.doc.key, w: s.doc.w, h: s.doc.h }); }
function fsHistInit(s) { s.hist = [fsSnap(s)]; s.hi = 0; s.dirty = false; }
function fsHistPush(s) {
  var j = fsSnap(s);
  if (j === s.hist[s.hi]) return false;
  s.hist.length = s.hi + 1;
  s.hist.push(j);
  if (s.hist.length > FS_HIST_MAX) s.hist.shift();
  s.hi = s.hist.length - 1;
  s.dirty = true;
  s.doc.starter = false;
  return true;
}
function fsRestore(s, j) {
  var o = JSON.parse(j), keep = s.sel;
  s.doc.els = o.els; s.doc.bg = o.bg; s.doc.key = o.key || null;
  s.doc.artTok = (o.art && s.arts && s.arts[o.art]) ? o.art : '';
  if (o.w && o.h && (o.w !== s.doc.w || o.h !== s.doc.h)) { s.doc.w = o.w; s.doc.h = o.h; s.needFit = true; }
  s.sel = s.doc.els.some(function (e) { return e.id === keep; }) ? keep : '';
  s.baseDirty = true;
}
function fsUndo(s) { if (s.hi <= 0) return false; s.hi--; fsRestore(s, s.hist[s.hi]); s.dirty = true; return true; }
function fsRedo(s) { if (s.hi >= s.hist.length - 1) return false; s.hi++; fsRestore(s, s.hist[s.hi]); s.dirty = true; return true; }

/* ---- selection, copy & paste, order ---- */
function fsSel(s) { if (!s || !s.sel) return null; for (var i = 0; i < s.doc.els.length; i++) if (s.doc.els[i].id === s.sel) return s.doc.els[i]; return null; }
function fsIndexOf(doc, el) { return doc.els.indexOf(el); }
function fsAddEl(doc, el) {            // order: photo boxes, static texts, overlay photos, live auto-texts (exact match with drawFrameInto)
  var i = 0, n = doc.els.length, lay = fsLayerOf(el);
  if (lay === 's') { while (i < n && fsLayerOf(doc.els[i]) === 's') i++; }
  else if (lay === 't') { while (i < n && (fsLayerOf(doc.els[i]) === 's' || fsLayerOf(doc.els[i]) === 't')) i++; }
  else if (lay === 'i') { while (i < n && fsLayerOf(doc.els[i]) !== 'lt') i++; }
  else i = n;
  doc.els.splice(i, 0, el);
  return el;
}
function fsSyncElLayer(doc, el) {        // if a static text becomes live (or vice versa), move it to its true layer
  if (!doc || !el || !fsIsText(el)) return;
  var i = doc.els.indexOf(el);
  if (i < 0) return;
  doc.els.splice(i, 1);
  fsAddEl(doc, el);
}
function fsRemoveEl(doc, el) { var i = doc.els.indexOf(el); if (i >= 0) doc.els.splice(i, 1); }
function fsCanAdd(doc, kind) {
  if (kind === 's') return fsSpotsOf(doc).length < fsMaxSpots();
  if (kind === 'i') return fsImgsOf(doc).length < fsMaxImgs();
  if (kind === 'lt') return fsLiveTextsOf(doc).length < FS_MAX_FIELDS && fsTextsOf(doc).length < FS_MAX_TEXTS;
  return fsTextsOf(doc).length < FS_MAX_TEXTS;
}
function fsCopySel(s) {
  var el = fsSel(s); if (!el || el.full) return false;      // a full-page picture stays single
  fsClip = fsCopyEl(el); fsClipDoc = { w: s.doc.w, h: s.doc.h }; fsClipN = 0;
  return true;
}
function fsPasteClip(s) {
  if (!fsClip) return null;
  var doc = s.doc, kind = fsLayerOf(fsClip);
  if (!fsCanAdd(doc, kind)) return null;
  fsClipN++;
  var el = JSON.parse(JSON.stringify(fsClip)), sx = fsClipDoc && fsClipDoc.w ? doc.w / fsClipDoc.w : 1, sy = fsClipDoc && fsClipDoc.h ? doc.h / fsClipDoc.h : 1;
  el.id = fsNext();
  el.x *= sx; el.y *= sy;
  if (fsIsText(el)) el.size = Math.max(8, el.size * Math.min(sx, sy));
  else if (fsIsImg(el)) { el.w *= sx; el.h *= sx; }
  else { el.w *= sx; el.h *= sy; }
  var off = Math.max(8, Math.round(Math.min(doc.w, doc.h) * 0.025)) * fsClipN;
  el.x = fsClamp(el.x + off, 0, doc.w); el.y = fsClamp(el.y + off, 0, doc.h);
  if (fsIsSpot(el)) el.s = fsNewShotNo(doc);                 // a pasted box is a new photo
  fsAddEl(doc, el);
  s.sel = el.id;
  return el;
}
function fsDuplicate(s, samePhoto) {
  var el = fsSel(s); if (!el || el.full) return null;
  var doc = s.doc;
  if (!fsCanAdd(doc, fsLayerOf(el))) return null;
  var c = fsCopyEl(el), off = Math.max(8, Math.round(Math.min(doc.w, doc.h) * 0.025));
  c.id = fsNext(); c.x = fsClamp(c.x + off, 0, doc.w); c.y = fsClamp(c.y + off, 0, doc.h);
  if (fsIsSpot(c)) {
    if (samePhoto) { fsManualize(doc); c.s = el.s >= 1 ? el.s : 1; } else c.s = fsNewShotNo(doc);
  }
  fsAddEl(doc, c);
  s.sel = c.id;
  return c;
}
function fsKindRange(doc, lay) { var a = -1, b = -1; doc.els.forEach(function (e, i) { if (fsLayerOf(e) === lay) { if (a < 0) a = i; b = i; } }); return [a, b]; }
function fsToFront(doc, el) {         // to the front of its own layer: static texts stay under overlay photos, live texts stay on top
  if (fsIsSpot(el)) return false;
  var i = doc.els.indexOf(el), r = fsKindRange(doc, fsLayerOf(el));
  if (i < 0 || i === r[1]) return false;
  doc.els.splice(i, 1); doc.els.splice(r[1], 0, el); return true;
}
function fsToBack(doc, el) {
  if (fsIsSpot(el)) return false;
  var i = doc.els.indexOf(el), r = fsKindRange(doc, fsLayerOf(el));
  if (i < 0 || i === r[0]) return false;
  doc.els.splice(i, 1); doc.els.splice(r[0], 0, el); return true;
}

/* ---- geometry: where is a point, what is under it, what do the handles do ---- */
function fsLocal(el, px, py) { var a = (el.rot || 0) * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a), dx = px - el.x, dy = py - el.y; return { x: dx * c + dy * sn, y: -dx * sn + dy * c }; }
function fsToDoc(el, lx, ly) { var a = (el.rot || 0) * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a); return { x: el.x + lx * c - ly * sn, y: el.y + lx * sn + ly * c }; }
function fsDisplayText(el) { return fsIsLiveText(el) ? fsFieldResolve(el, { isPreview: true }) : String(el.text || ''); }
function fsEstW(el) { var m = 0; fsDisplayText(el).split('\n').forEach(function (l) { if (l.length > m) m = l.length; }); return Math.max(8, m * el.size * 0.55); }
function fsEstH(el) { return Math.max(1, fsDisplayText(el).split('\n').length) * el.size * 1.2; }
function fsBox(el) {                                      // half the width / height, in design pixels
  if (fsIsSpot(el) || fsIsImg(el)) return { hw: el.w / 2, hh: el.h / 2 };
  return { hw: (el._w || fsEstW(el)) / 2, hh: (el._h || fsEstH(el)) / 2 };
}
function fsInside(el, px, py, pad) {
  var L = fsLocal(el, px, py), b = fsBox(el); pad = pad || 0;
  var rx = b.hw + pad, ry = b.hh + pad;
  if (fsIsSpot(el) && el.round) return rx > 0 && ry > 0 && (L.x * L.x) / (rx * rx) + (L.y * L.y) / (ry * ry) <= 1;
  return Math.abs(L.x) <= rx && Math.abs(L.y) <= ry;
}
function fsHitEl(doc, px, py, pad, skip) {                // topmost first; skip(el) = true passes over an element (the see-through part of a picture)
  for (var i = doc.els.length - 1; i >= 0; i--) {
    var el = doc.els[i];
    if (fsInside(el, px, py, fsIsText(el) ? pad : 0) && !(skip && skip(el))) return el;
  }
  return null;
}
function fsHandles(el, scale) {
  var b = fsBox(el), pad = fsIsText(el) ? 6 / scale : 0, hw = b.hw + pad, hh = b.hh + pad;
  var pts = { nw: [-hw, -hh], ne: [hw, -hh], se: [hw, hh], sw: [-hw, hh], rot: [0, -hh - 30 / scale] }, out = {};
  Object.keys(pts).forEach(function (k) { out[k] = fsToDoc(el, pts[k][0], pts[k][1]); });
  return out;
}
function fsHandleAt(el, px, py, scale, touch) {
  if (el.full) return null;                                // a full-page picture has no handles
  var r = (touch ? 22 : 12) / scale, h = fsHandles(el, scale), best = null, bd = r * r;
  ['rot', 'nw', 'ne', 'se', 'sw'].forEach(function (k) { var dx = px - h[k].x, dy = py - h[k].y, d = dx * dx + dy * dy; if (d <= bd) { bd = d; best = k; } });
  return best;
}
// The three drags. `start` is a copy of the element when the drag began.
function fsDragMove(el, start, dx, dy, doc, snap, scale) {
  if (el.full) return { gx: null, gy: null };
  var x = fsClamp(start.x + dx, 0, doc.w), y = fsClamp(start.y + dy, 0, doc.h), gx = null, gy = null, tol = 8 / scale;
  if (snap) {
    if (Math.abs(x - doc.w / 2) < tol) { x = doc.w / 2; gx = x; }
    if (Math.abs(y - doc.h / 2) < tol) { y = doc.h / 2; gy = y; }
  }
  el.x = x; el.y = y;
  return { gx: gx, gy: gy };
}
function fsDragResize(el, start, corner, px, py, keep, doc) {
  var sx = corner.indexOf('e') >= 0 ? 1 : -1, sy = corner.indexOf('s') >= 0 ? 1 : -1;
  var ref = { x: start.x, y: start.y, rot: start.rot }, P = fsLocal(ref, px, py);
  if (fsIsText(el)) {                                      // text: the corner scales the letters, the centre stays
    var f = fsClamp(Math.sqrt(P.x * P.x + P.y * P.y) / Math.max(1, start.d0), 0.1, 20);
    el.size = fsClamp(start.size * f, 8, (doc ? doc.w : 4000) * 0.6);
    return;
  }
  if (el.full) return;
  var img = fsIsImg(el);
  var Fx = -sx * start.w / 2, Fy = -sy * start.h / 2;      // the opposite corner stays where it is
  var nw = Math.max(16, Math.abs(P.x - Fx)), nh = Math.max(16, Math.abs(P.y - Fy));
  if (el.round) { var m = Math.max(nw, nh); nw = m; nh = m; }
  else if (keep || img) { var k = Math.max(nw / start.w, nh / start.h); nw = start.w * k; nh = start.h * k; }      // a picture always keeps its shape
  if (img) { var dw = doc ? doc.w : 1200, kk = fsClamp(nw, Math.max(16, dw * 0.04), dw * 1.6) / nw; nw *= kk; nh *= kk; }   // 4% to 160% of the page width, like the booth's overlays
  var Mx = Fx + sx * nw, My = Fy + sy * nh, c = fsToDoc(ref, (Fx + Mx) / 2, (Fy + My) / 2);
  el.w = nw; el.h = nh; el.x = c.x; el.y = c.y;
}
function fsDragRotate(el, px, py, snapAll) {
  if (el.full) return;
  var ang = fsDeg(Math.atan2(py - el.y, px - el.x) * 180 / Math.PI + 90), near = Math.round(ang / 15) * 15;
  if (snapAll || Math.abs(ang - near) <= 3.5) ang = near;
  el.rot = fsRnd(fsDeg(ang), 1);
}

// A straight photo box stays on the page (a saved frame cannot have one hanging over the edge); a tilted one may hang over a little.
function fsKeepInside(doc, el) {
  if (!fsIsSpot(el)) return;
  var th = fsDeg(el.rot || 0), k = Math.round(th / 90);
  if (Math.abs(th - 90 * k) > 0.05) return;
  var odd = (((k % 4) + 4) % 4) % 2 === 1, ew = Math.min(odd ? el.h : el.w, doc.w), eh = Math.min(odd ? el.w : el.h, doc.h);
  if (odd) { el.h = ew; el.w = eh; } else { el.w = ew; el.h = eh; }
  el.x = fsClamp(el.x, ew / 2, doc.w - ew / 2); el.y = fsClamp(el.y, eh / 2, doc.h - eh / 2);
}

/* ---- what is kept on this device so static text stays editable (positions as 0-1 of the page); live auto-texts live on the frame itself ---- */
function fsProjectOut(s, baseId) {
  var d = s.doc;
  return {
    v: 1, baseId: baseId || '', bg: d.bg || '', key: d.key || null, w: d.w, h: d.h,
    texts: fsStaticTextsOf(d).map(function (t) {
      return { t: t.text, x: fsRnd(t.x / d.w, 4), y: fsRnd(t.y / d.h, 4), size: fsRnd(t.size / d.w, 4), rot: t.rot || 0, font: t.font, color: t.color, bold: !!t.bold, italic: !!t.italic, align: t.align };
    })
  };
}
function fsTextsIn(arr, W, H) {
  return (Array.isArray(arr) ? arr : []).slice(0, FS_MAX_TEXTS).map(function (t) {
    t = t || {};
    return {
      k: 't', id: fsNext(), x: fsNum(t.x, 0.5) * W, y: fsNum(t.y, 0.5) * H, size: fsClamp(fsNum(t.size, 0.07) * W, 8, W * 0.6), rot: fsDeg(fsNum(t.rot, 0)),
      text: String(t.t == null ? '' : t.t).slice(0, 400), font: String(t.font || fsDefaultFont()).slice(0, 120),
      color: /^#[0-9a-f]{6}$/i.test(t.color || '') ? t.color : '#1c1a1e', bold: !!t.bold, italic: !!t.italic, align: t.align === 'left' || t.align === 'right' ? t.align : 'center'
    };
  });
}
function fsProjectGet(frameId) {
  try {
    var p = JSON.parse(localStorage.getItem(FS_LS + frameId) || 'null');
    return p && p.v === 1 && Array.isArray(p.texts) ? p : null;
  } catch (e) { return null; }
}
function fsProjectPut(frameId, p) { try { localStorage.setItem(FS_LS + frameId, JSON.stringify(p)); } catch (e) { } }
function fsProjectDrop(frameId) { try { localStorage.removeItem(FS_LS + frameId); } catch (e) { } }
function fsProjectsTidy() {                                // forget the editable parts of frames that no longer exist
  try {
    var dead = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf(FS_LS) === 0 && typeof frameById === 'function' && !frameById(k.slice(FS_LS.length))) dead.push(k);
    }
    dead.forEach(function (k) { localStorage.removeItem(k); });
  } catch (e) { }
}

/* ------------------------------------------------ 2. drawing ------------------------------------------------ */
function fsFontCss(el, px) { return (el.italic ? 'italic ' : '') + (el.bold ? '700 ' : '400 ') + (Math.round(px * 10) / 10) + 'px ' + (el.font || fsDefaultFont()); }
// Single text painter shared by Frame Studio AND drawFrameInto(), so live fields match pixel-for-pixel at any resolution.
function fsPaintText(ctx, textStr, cx, cy, size, rot, font, color, bold, italic, align) {
  var lines = String(textStr || '').split('\n'), lh = size * 1.2, i, maxW = 0;
  ctx.save();
  ctx.translate(cx, cy);
  if (rot) ctx.rotate(rot * Math.PI / 180);
  ctx.font = fsFontCss({ font: font, bold: bold, italic: italic }, size);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color || '#1c1a1e';
  for (i = 0; i < lines.length; i++) { var w = ctx.measureText(lines[i]).width; if (w > maxW) maxW = w; }
  ctx.textAlign = align === 'left' ? 'left' : (align === 'right' ? 'right' : 'center');
  var x0 = align === 'left' ? -maxW / 2 : (align === 'right' ? maxW / 2 : 0), top = -(lines.length * lh) / 2 + lh / 2;
  for (i = 0; i < lines.length; i++) if (lines[i]) ctx.fillText(lines[i], x0, top + i * lh);
  ctx.restore();
  return { w: maxW, h: lines.length * lh };
}
// Draws one text (centre el.x / el.y, turned el.rot) at scale k. Returns its size in design pixels, for picking.
function fsDrawText(ctx, el, k) {
  var disp = fsDisplayText(el);
  var m = fsPaintText(ctx, disp, el.x * k, el.y * k, el.size * k, el.rot || 0, el.font, el.color, !!el.bold, !!el.italic, el.align || 'center');
  return { w: Math.max(m.w / k, 1), h: Math.max(m.h / k, 1) };
}
// Draws a custom frame's live auto-text fields (Date, #0001, Time, Event name) at print / preview / sheet time.
function fsDrawFieldsList(ctx, f, x, y, w, h, opts) {
  var list = fsFrameFieldsList(f);
  if (!list.length) return;
  fsWarmFieldFonts(list, function () { try { if (typeof renderSetupPreview === 'function') renderSetupPreview(); } catch (e) { } });
  var isPrev = !!(opts && opts.preview) || !!(ctx && ctx.canvas && typeof setupPreviewCanvas !== 'undefined' && ctx.canvas === setupPreviewCanvas);
  for (var i = 0; i < list.length; i++) {
    var fd = list[i];
    if (!fd || !fd.t) continue;
    var txt = fsFieldResolve(fd, { isPreview: isPrev });
    if (!String(txt || '').trim()) continue;
    fsPaintText(ctx, txt, x + fd.x * w, y + fd.y * h, fd.size * w, fd.rot || 0, fd.font, fd.color, !!fd.bold, !!fd.italic, fd.align || 'center');
  }
}
function fsSpotPath(ctx, w, h, round) {
  ctx.beginPath();
  if (round) ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2); else ctx.rect(-w / 2, -h / 2, w, h);
}
function fsDrawSpot(ctx, el, k, sel, label, dpr) {
  ctx.save();
  ctx.translate(el.x * k, el.y * k);
  ctx.rotate((el.rot || 0) * Math.PI / 180);
  fsSpotPath(ctx, el.w * k, el.h * k, el.round);
  ctx.fillStyle = 'rgba(40,140,255,.28)'; ctx.fill();
  ctx.lineWidth = 1.5 * dpr; ctx.setLineDash([6 * dpr, 4 * dpr]);
  ctx.strokeStyle = sel ? '#c93d27' : 'rgba(25,100,210,.95)'; ctx.stroke();
  ctx.setLineDash([]);
  var fs = Math.max(11 * dpr, Math.min(el.w, el.h) * k * 0.12);
  ctx.font = '700 ' + fs + 'px Manrope, Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(15,60,150,.95)'; ctx.fillText(label, 0, 0);
  ctx.restore();
}
function fsDrawSelection(ctx, el, k, scale, dpr, badge) {
  if (el.full) { ctx.save(); ctx.lineWidth = 2 * dpr; ctx.strokeStyle = '#c93d27'; ctx.setLineDash([8 * dpr, 5 * dpr]); ctx.strokeRect(dpr, dpr, ctx.canvas.width - 2 * dpr, ctx.canvas.height - 2 * dpr); ctx.restore(); return; }
  var b = fsBox(el), pad = fsIsText(el) ? 6 / scale : 0, hw = (b.hw + pad) * k, hh = (b.hh + pad) * k, hs = 5 * dpr;
  ctx.save();
  ctx.translate(el.x * k, el.y * k);
  ctx.rotate((el.rot || 0) * Math.PI / 180);
  ctx.lineWidth = 1.5 * dpr; ctx.strokeStyle = '#c93d27';
  ctx.strokeRect(-hw, -hh, hw * 2, hh * 2);
  ctx.beginPath(); ctx.moveTo(0, -hh); ctx.lineTo(0, -hh - 30 / scale * k); ctx.stroke();
  ctx.fillStyle = '#fff';
  [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].forEach(function (p) { ctx.fillRect(p[0] - hs, p[1] - hs, hs * 2, hs * 2); ctx.strokeRect(p[0] - hs, p[1] - hs, hs * 2, hs * 2); });
  ctx.beginPath(); ctx.arc(0, -hh - 30 / scale * k, hs * 1.15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.restore();
  if (badge) {
    ctx.save(); ctx.font = '700 ' + 12 * dpr + 'px Manrope, Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    var tx = el.x * k, ty = Math.max(14 * dpr, el.y * k - hh - 46 * dpr), tw = ctx.measureText(badge).width + 12 * dpr;
    ctx.fillStyle = 'rgba(28,26,30,.88)'; ctx.fillRect(tx - tw / 2, ty - 10 * dpr, tw, 20 * dpr);
    ctx.fillStyle = '#fff'; ctx.fillText(badge, tx, ty);
    ctx.restore();
  }
}
// The picture an overlay shows: the booth's own white-background removal when that is on (the same pixels, the same trimmed shape).
function fsImgSrc(s, el) {
  var pic = s && s.pics && s.pics[el.aid];
  if (pic) {
    if (!el.kw || typeof knockoutOuterWhiteInfo !== 'function') return pic.img;
    if (!pic.ko) pic.ko = knockoutOuterWhiteInfo(pic.img);
    if (pic.ko.tooEmpty) return pic.img;
    return (!el.full && pic.ko.trimmed) ? pic.ko.trimmed : pic.ko.canvas;
  }
  return typeof frameOverlaySource === 'function' ? frameOverlaySource({ id: el.aid, knockoutWhite: !!el.kw, full: !!el.full }) : null;
}
function fsSrcSize(src) { return { w: src.naturalWidth || src.width || 0, h: src.naturalHeight || src.height || 0 }; }
// A small copy of a big picture to draw while editing, so a 2400 px sticker is not scaled down again on every drag. Freed on Close.
function fsImgPreview(s, el, k) {
  var src = fsImgSrc(s, el); if (!src) return null;
  var z = fsSrcSize(src), need = Math.max(el.w, el.h) * k, big = Math.max(z.w, z.h), cap = s.low ? 640 : 1024;
  if (!z.w || !z.h || big <= need * 2 || need > cap) return src;           // about the size it is shown at, or shown big: draw the picture itself
  var key = el.aid + (el.kw ? 'k' : ''), c = s.pv && s.pv[key];
  if (c && c.src === src && c.side >= need * 1.1) return c.cv;
  var side = Math.min(cap, Math.max(128, Math.ceil(need * 1.5 / 64) * 64)), sc = side / big;
  if (!s.pv) s.pv = {};
  if (!c) {
    var keys = Object.keys(s.pv);
    if (keys.length >= 8) { pbReleaseCanvasSafe(s.pv[keys[0]].cv); delete s.pv[keys[0]]; }       // a few at most
    c = s.pv[key] = { src: src, side: 0, cv: document.createElement('canvas') };
  }
  c.cv.width = Math.max(2, Math.round(z.w * sc)); c.cv.height = Math.max(2, Math.round(z.h * sc));
  var x = c.cv.getContext('2d'); x.clearRect(0, 0, c.cv.width, c.cv.height); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.cv.width, c.cv.height);
  c.src = src; c.side = side;
  return c.cv;
}
function fsDrawImg(ctx, s, el, k) {
  var w = el.w * k, h = el.h * k, src = fsImgPreview(s, el, k);
  ctx.save();
  ctx.translate(el.x * k, el.y * k);
  if (el.rot) ctx.rotate(el.rot * Math.PI / 180);
  if (src) { ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'medium'; ctx.drawImage(src, -w / 2, -h / 2, w, h); }
  else { ctx.fillStyle = 'rgba(120,110,100,.14)'; ctx.fillRect(-w / 2, -h / 2, w, h); }      // the picture is not on this device yet
  ctx.restore();
}
// Is there something to see at this point of a picture? So a click through the see-through middle of a border reaches what is under it.
function fsImgSolidAt(s, el, px, py) {
  if (el.full) return true;
  var src = fsImgSrc(s, el); if (!src) return true;
  try {
    var z = fsSrcSize(src), L = fsLocal(el, px, py);
    if (!z.w || !z.h || !el.w || !el.h) return true;
    var u = fsClamp((L.x + el.w / 2) / el.w, 0, 0.9999), v = fsClamp((L.y + el.h / 2) / el.h, 0, 0.9999);
    var r = Math.min(10, Math.max(1, Math.round(6 / Math.max(0.05, s.scale || 1) * z.w / el.w))), n = r * 2 + 1;
    if (!s.px) { s.px = document.createElement('canvas'); s.px.width = 21; s.px.height = 21; }
    var x = s.px.getContext('2d'); x.clearRect(0, 0, 21, 21);
    x.drawImage(src, Math.floor(u * z.w) - r, Math.floor(v * z.h) - r, n, n, 0, 0, n, n);
    var d = x.getImageData(0, 0, n, n).data;
    for (var i = 3; i < d.length; i += 4) if (d[i] > 24) return true;
    return false;
  } catch (e) { return true; }
}
function fsChecker() {
  var c = document.createElement('canvas'); c.width = 16; c.height = 16;
  var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 16, 16); x.fillStyle = '#e9e4dc'; x.fillRect(0, 0, 8, 8); x.fillRect(8, 8, 8, 8);
  return c;
}
function fsArtOf(s) { return s && s.doc.artTok && s.arts && s.arts[s.doc.artTok] ? s.arts[s.doc.artTok] : null; }

// The artwork + background, drawn once into a cache canvas (the same size as the screen canvas), not on every move.
function fsRebuildBase(s) {
  var cv = s.cv, W = cv.width, H = cv.height;
  if (!s.baseCv) s.baseCv = document.createElement('canvas');
  if (s.baseCv.width !== W || s.baseCv.height !== H) { s.baseCv.width = W; s.baseCv.height = H; }
  var x = s.baseCv.getContext('2d');
  x.clearRect(0, 0, W, H);
  if (s.doc.bg) { x.fillStyle = s.doc.bg; x.fillRect(0, 0, W, H); }
  else { if (!s.checker) s.checker = fsChecker(); x.fillStyle = x.createPattern(s.checker, 'repeat'); x.fillRect(0, 0, W, H); }
  var art = fsArtOf(s);
  if (art && art.img) { x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(art.img, 0, 0, W, H); }
  s.baseDirty = false;
}
function fsDraw(s) {
  s.raf = 0;
  if (!s.cv || !s.cv.width) return;
  if (s.baseDirty || !s.baseCv) fsRebuildBase(s);
  var ctx = s.ctx, cv = s.cv, k = cv.width / s.doc.w, dpr = s.dpr, i, spotN = 0;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.drawImage(s.baseCv, 0, 0);
  var manual = fsManual(s.doc);
  for (i = 0; i < s.doc.els.length; i++) {
    var el = s.doc.els[i];
    if (fsIsSpot(el)) { spotN++; fsDrawSpot(ctx, el, k, el.id === s.sel, 'Photo ' + (manual && el.s >= 1 ? el.s : spotN), dpr); }
    else if (fsIsImg(el)) fsDrawImg(ctx, s, el, k);
    else { var m = fsDrawText(ctx, el, k); el._w = m.w; el._h = m.h; }
  }
  if (s.guides) {
    ctx.save(); ctx.strokeStyle = 'rgba(201,61,39,.8)'; ctx.lineWidth = dpr; ctx.setLineDash([4 * dpr, 4 * dpr]);
    if (s.guides.gx != null) { ctx.beginPath(); ctx.moveTo(s.guides.gx * k, 0); ctx.lineTo(s.guides.gx * k, cv.height); ctx.stroke(); }
    if (s.guides.gy != null) { ctx.beginPath(); ctx.moveTo(0, s.guides.gy * k); ctx.lineTo(cv.width, s.guides.gy * k); ctx.stroke(); }
    ctx.restore();
  }
  var sel = fsSel(s);
  if (sel) {
    var bdg = (s.drag && s.drag.type === 'rot') ? (Math.round(sel.rot) + '°') : (fsIsLiveText(sel) ? '⚡ Auto' : '');
    fsDrawSelection(ctx, sel, k, s.scale, dpr, bdg);
  }
}
function fsRedraw(s) { if (!s || s.raf) return; s.raf = (window.requestAnimationFrame || function (f) { return setTimeout(f, 16); })(function () { if (fsS === s) fsDraw(s); }); }

// Fonts come from the page (Google Fonts, or the system when offline): ask for the one a text uses, redraw when it arrives.
function fsEnsureFont(s, el) {
  if (!document.fonts || !document.fonts.load || !el) return;
  var css = fsFontCss(el, 40);
  s.fontReq = s.fontReq || {};
  if (s.fontReq[css]) return;
  s.fontReq[css] = 1;
  try { document.fonts.load(css, el.text || 'Aa').then(function () { if (fsS === s) fsRedraw(s); }, function () { }); } catch (e) { }
}
function fsLoadFonts(els) {                                // before a save: wait (at most 2.5 s) for the fonts the texts use
  if (!document.fonts || !document.fonts.load) return Promise.resolve();
  var jobs = els.filter(fsIsText).map(function (el) { return document.fonts.load(fsFontCss(el, 40), el.text || 'Aa').catch(function () { }); });
  return Promise.race([Promise.all(jobs), new Promise(function (r) { setTimeout(r, 2500); })]);
}

/* ------------------------------------------------ 3. the window ------------------------------------------------ */
var FS_HTML = '' +
  '<div class="fs-top">' +
  '<button type="button" class="fs-btn" data-fs="close" title="Close (Esc)">✕ <span>Close</span></button>' +
  '<input type="text" class="fs-name" maxlength="40" aria-label="Frame name" placeholder="Frame name">' +
  '<span class="fs-gap"></span>' +
  '<button type="button" class="fs-btn" data-fs="undo" title="Undo (Ctrl+Z)">↶ <span>Undo</span></button>' +
  '<button type="button" class="fs-btn" data-fs="redo" title="Redo (Ctrl+Y or Ctrl+Shift+Z)">↷ <span>Redo</span></button>' +
  '<button type="button" class="fs-btn" data-fs="savecopy" title="Keep the original and save this as a new frame">Save as copy</button>' +
  '<button type="button" class="fs-btn fs-primary" data-fs="save">✓ Save frame</button>' +
  '</div>' +
  '<div class="fs-body">' +
  '<div class="fs-tools" role="toolbar" aria-label="Add and edit">' +
  '<button type="button" data-fs="addtext" title="Add a text">T<span>Text</span></button>' +
  '<button type="button" data-fs="addauto" title="Add automatic Date, Print No. (#0001), Time or Event name that updates on every photo">⚡<span>Auto text</span></button>' +
  '<button type="button" data-fs="addbox" title="Add a photo box">▭<span>Photo box</span></button>' +
  '<button type="button" data-fs="addcircle" title="Add a round photo spot">●<span>Circle</span></button>' +
  '<button type="button" data-fs="addimg" title="Add an overlay photo on top of the frame: a sticker, logo, doodle or photo (a PNG with a see-through background looks best)">🧩<span>Overlay photo</span></button>' +
  '<button type="button" data-fs="detect" title="Find the white or see-through photo windows in the artwork">✨<span>Find photo spots</span></button>' +
  '<button type="button" data-fs="pick" title="Tap a coloured photo window in the artwork to find all windows of that colour">🎯<span>Pick window colour</span></button>' +
  '<button type="button" data-fs="art" title="Use a PNG or JPG (made in Canva) as the design">🖼<span>Artwork…</span></button>' +
  '<i class="fs-sep"></i>' +
  '<button type="button" data-fs="copy" title="Copy (Ctrl+C)">⧉<span>Copy</span></button>' +
  '<button type="button" data-fs="paste" title="Paste (Ctrl+V)">📋<span>Paste</span></button>' +
  '<button type="button" data-fs="dup" title="Duplicate (Ctrl+D)">❐<span>Duplicate</span></button>' +
  '<button type="button" data-fs="del" title="Delete (Del)">🗑<span>Delete</span></button>' +
  '</div>' +
  '<div class="fs-stage"><canvas class="fs-cv" tabindex="0" aria-label="Frame design: tap to select, drag to move"></canvas></div>' +
  '<div class="fs-insp">' +
  '<div class="fs-p" data-p="doc">' +
  '<p class="fs-h">Design</p>' +
  '<p class="fs-sub">Tap anything on the page to edit it. Blue boxes are where the guests’ photos go. Overlay photos sit on top, like stickers.</p>' +
  '<label class="fs-lbl">Background colour</label>' +
  '<div class="fs-row fs-bgsw"></div>' +
  '<div class="fs-row"><input type="color" class="fs-bgcol" value="#ffffff" aria-label="Any background colour"><button type="button" class="fs-mini" data-fs="bgnone" title="No colour: only the artwork shows">None (see-through)</button></div>' +
  '<label class="fs-lbl fs-sizerow">Size</label>' +
  '<select class="fs-size fs-sizerow" aria-label="Frame size"></select>' +
  '<label class="fs-lbl">Artwork</label>' +
  '<div class="fs-row"><span class="fs-artname">None</span><button type="button" class="fs-mini" data-fs="art">Upload…</button><button type="button" class="fs-mini" data-fs="artoff">Remove</button></div>' +
  '<p class="fs-sub fs-keys">Ctrl+Z undo · Ctrl+C / Ctrl+V copy &amp; paste · Ctrl+D duplicate · Del delete · arrows nudge (Shift = 10×)</p>' +
  '</div>' +
  '<div class="fs-p" data-p="text" hidden>' +
  '<p class="fs-h">Text <span class="fs-live-badge" hidden>⚡ Auto</span></p>' +
  '<textarea class="fs-txt" rows="2" maxlength="400" aria-label="The text"></textarea>' +
  '<div class="fs-auto-box">' +
  '<div class="fs-auto-head"><span>Auto fields (update every photo)</span></div>' +
  '<div class="fs-auto-chips">' +
  '<button type="button" class="fs-mini" data-tok="date" title="Auto-updating date">📅 Date</button>' +
  '<button type="button" class="fs-mini" data-tok="no" title="Auto-incrementing print/session number (#0001, #0002…)"># No.</button>' +
  '<button type="button" class="fs-mini" data-tok="time" title="Auto capture time">🕒 Time</button>' +
  '<button type="button" class="fs-mini" data-tok="event" title="Event name from Step 1">🏷 Event</button>' +
  '</div>' +
  '<p class="fs-auto-preview" hidden></p>' +
  '<div class="fs-auto-opt fs-opt-date" hidden>' +
  '<label class="fs-lbl">Date source</label>' +
  '<select class="fs-ds" aria-label="Date source"><option value="today">Today (updates automatically)</option><option value="event">Event date (from Step 1)</option></select>' +
  '<label class="fs-lbl">Date style</label>' +
  '<select class="fs-df" aria-label="Date style"></select>' +
  '</div>' +
  '<div class="fs-auto-opt fs-opt-no" hidden>' +
  '<label class="fs-lbl">Number style</label>' +
  '<select class="fs-nf" aria-label="Number style"></select>' +
  '</div>' +
  '<div class="fs-auto-opt fs-opt-time" hidden>' +
  '<label class="fs-lbl">Time style</label>' +
  '<select class="fs-tf" aria-label="Time style"></select>' +
  '</div>' +
  '<p class="fs-sub fs-opt-event" style="margin:6px 0 0;" hidden>Shows the Event name from Step 1 (Text tab).</p>' +
  '</div>' +
  '<label class="fs-lbl">Font</label><select class="fs-font" aria-label="Font"></select>' +
  '<div class="fs-row"><span class="fs-lbl">Size</span><button type="button" class="fs-mini" data-fs="sizedown">−</button><input type="number" class="fs-num fs-tsize" min="8" max="900" step="1" aria-label="Text size"><button type="button" class="fs-mini" data-fs="sizeup">+</button></div>' +
  '<label class="fs-lbl">Colour</label><div class="fs-row fs-txsw"></div>' +
  '<div class="fs-row"><input type="color" class="fs-tcol" value="#1c1a1e" aria-label="Any text colour">' +
  '<button type="button" class="fs-mini fs-tb" data-fs="bold" title="Bold"><b>B</b></button><button type="button" class="fs-mini fs-ti" data-fs="italic" title="Italic"><i>I</i></button>' +
  '<button type="button" class="fs-mini" data-al="left" title="Left">⯇</button><button type="button" class="fs-mini" data-al="center" title="Centre">≡</button><button type="button" class="fs-mini" data-al="right" title="Right">⯈</button></div>' +
  '<div class="fs-row"><span class="fs-lbl">Rotate</span><button type="button" class="fs-mini" data-fs="rotl">−15°</button><input type="number" class="fs-num fs-rot" min="-180" max="180" step="1" aria-label="Rotation in degrees"><button type="button" class="fs-mini" data-fs="rotr">+15°</button><button type="button" class="fs-mini" data-fs="rot0">0°</button></div>' +
  '<div class="fs-row"><button type="button" class="fs-mini" data-fs="front">⬆ Front</button><button type="button" class="fs-mini" data-fs="back">⬇ Back</button><button type="button" class="fs-mini" data-fs="ctr">Centre</button></div>' +
  '</div>' +
  '<div class="fs-p" data-p="img" hidden>' +
  '<p class="fs-h">Overlay photo</p>' +
  '<div class="fs-img-free">' +
  '<div class="fs-row"><span class="fs-lbl">Size %</span><input type="number" class="fs-num fs-iw" min="4" max="160" step="1" aria-label="Width in percent of the page"></div>' +
  '<div class="fs-row"><span class="fs-lbl">Rotate</span><button type="button" class="fs-mini" data-fs="rotl">−15°</button><input type="number" class="fs-num fs-rot" min="-180" max="180" step="1" aria-label="Rotation in degrees"><button type="button" class="fs-mini" data-fs="rotr">+15°</button><button type="button" class="fs-mini" data-fs="rot0">0°</button></div>' +
  '<div class="fs-row"><button type="button" class="fs-mini fs-kw" data-fs="kw" title="Make the plain white background around the picture see-through">Remove white background</button></div>' +
  '<div class="fs-row"><button type="button" class="fs-mini" data-fs="front">⬆ Front</button><button type="button" class="fs-mini" data-fs="back">⬇ Back</button><button type="button" class="fs-mini" data-fs="ctr">Centre</button></div>' +
  '<div class="fs-row"><button type="button" class="fs-mini" data-fs="dup">Duplicate</button></div>' +
  '</div>' +
  '<p class="fs-sub"></p>' +
  '</div>' +
  '<div class="fs-p" data-p="spot" hidden>' +
  '<p class="fs-h">Photo box</p>' +
  '<div class="fs-row"><span class="fs-lbl">Photo #</span><button type="button" class="fs-mini" data-fs="shotdown">−</button><input type="number" class="fs-num fs-shot" min="1" max="40" step="1" aria-label="Photo number"><button type="button" class="fs-mini" data-fs="shotup">+</button></div>' +
  '<p class="fs-sub">Boxes with the same number show the same photo.</p>' +
  '<div class="fs-row"><span class="fs-lbl">Shape</span><button type="button" class="fs-mini" data-shape="box">▭ Box</button><button type="button" class="fs-mini" data-shape="circle">● Circle</button></div>' +
  '<div class="fs-row"><span class="fs-lbl">Rotate</span><button type="button" class="fs-mini" data-fs="rotl">−15°</button><input type="number" class="fs-num fs-rot" min="-180" max="180" step="1" aria-label="Rotation in degrees"><button type="button" class="fs-mini" data-fs="rotr">+15°</button><button type="button" class="fs-mini" data-fs="rot0">0°</button></div>' +
  '<div class="fs-row"><span class="fs-lbl">W %</span><input type="number" class="fs-num fs-spw" min="2" max="100" step="0.5" aria-label="Width in percent"><span class="fs-lbl">H %</span><input type="number" class="fs-num fs-sph" min="2" max="100" step="0.5" aria-label="Height in percent"></div>' +
  '<div class="fs-row"><button type="button" class="fs-mini" data-fs="dup" title="A copy that shows its own new photo">Duplicate (new photo)</button><button type="button" class="fs-mini" data-fs="dupsame" title="A copy that shows the same photo">Duplicate (same photo)</button></div>' +
  '<div class="fs-row"><button type="button" class="fs-mini" data-fs="ctr">Centre</button></div>' +
  '</div>' +
  '</div>' +
  '</div>' +
  '<div class="fs-foot"><span class="fs-msg" role="status" aria-live="polite"></span><span class="fs-foot-keys">Ctrl+Z undo · Ctrl+C / Ctrl+V copy &amp; paste · Del delete</span></div>' +
  '<input type="file" class="fs-file" accept="image/png,image/webp,image/jpeg,image/*" hidden>' +
  '<input type="file" class="fs-imgfile" accept="image/png,image/webp,image/jpeg,image/*" multiple hidden>';

function fsLowMem() {
  try {
    var m = Number(navigator.deviceMemory); if (m > 0 && m <= 2) return true;
    if (window.__PB && window.__PB.iosLowRam) return true;
    if (window.matchMedia && window.matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) < 900) return true;
  } catch (e) { }
  return false;
}
function fsQ1(s, sel) { return s.root.querySelector(sel); }
function fsMsg(s, text) { var m = s && s.root && fsQ1(s, '.fs-msg'); if (m) m.textContent = text || ''; }
function fsToast(msg, ms) { try { if (typeof showToast === 'function') showToast(msg, ms || 3500); } catch (e) { } }
function fsSwatches(list, cls) { return list.map(function (c) { return '<button type="button" class="fs-sw ' + cls + '" data-c="' + c + '" style="background:' + c + '" aria-label="Colour ' + c + '"></button>'; }).join(''); }

// Size the screen canvas to fit the stage. Its pixels are capped (memory), its CSS size just fills the room.
function fsFit(s) {
  var st = fsQ1(s, '.fs-stage'), cv = s.cv, d = s.doc;
  var aw = Math.max(120, st.clientWidth - 24), ah = Math.max(120, st.clientHeight - 24);
  var scale = Math.min(aw / d.w, ah / d.h);
  var ratio = Math.min(window.devicePixelRatio || 1, s.low ? 1 : 1.5), maxPx = s.low ? 760 : 1100;
  var px = Math.min(scale * ratio, maxPx / Math.max(d.w, d.h));
  cv.style.width = Math.round(d.w * scale) + 'px'; cv.style.height = Math.round(d.h * scale) + 'px';
  cv.width = Math.max(2, Math.round(d.w * px)); cv.height = Math.max(2, Math.round(d.h * px));
  s.scale = scale;
  s.dpr = Math.max(1, Math.min(2, cv.width / Math.max(1, Math.round(d.w * scale))));   // canvas pixels per screen pixel: keeps lines and handles the same size on screen
  s.ctx = cv.getContext('2d');
  s.baseDirty = true; s.needFit = false;
  fsRedraw(s);
}
function fsPoint(s, e) {
  var r = s.cv.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width * s.doc.w, y: (e.clientY - r.top) / r.height * s.doc.h };
}
function fsChanged(s, opts) {                              // something moved: redraw, refresh the side panel, remember it for undo
  if (opts && opts.base) s.baseDirty = true;
  var el = fsSel(s); if (el && fsIsText(el)) fsEnsureFont(s, el);
  fsRedraw(s);
  fsSyncUi(s);
}
function fsCommit(s) { clearTimeout(s.commitT); s.commitT = 0; if (fsHistPush(s)) fsSyncUi(s); }
function fsCommitSoon(s) { clearTimeout(s.commitT); s.commitT = setTimeout(function () { s.commitT = 0; if (fsS === s) fsCommit(s); }, 450); }
function fsFlush(s) { if (s.commitT) fsCommit(s); }

function fsSelect(s, id) {
  var prev = fsSel(s);
  if (prev && prev.id !== id && fsIsText(prev) && !String(prev.text || '').trim()) { fsRemoveEl(s.doc, prev); fsHistPush(s); }   // an empty text goes away
  s.sel = id || '';
  fsChanged(s);
}
function fsSyncUi(s) {
  if (!s || !s.root) return;
  var el = fsSel(s), mode = !el ? 'doc' : (fsIsText(el) ? 'text' : (fsIsImg(el) ? 'img' : 'spot')), i;
  var ps = s.root.querySelectorAll('.fs-p');
  for (i = 0; i < ps.length; i++) ps[i].hidden = ps[i].getAttribute('data-p') !== mode;
  var u = fsQ1(s, '[data-fs=undo]'), r = fsQ1(s, '[data-fs=redo]');
  u.disabled = s.hi <= 0; r.disabled = s.hi >= s.hist.length - 1;
  [['copy', !el || !!el.full], ['dup', !el || !!el.full], ['del', !el], ['paste', !fsClip]].forEach(function (p) {
    var bs = s.root.querySelectorAll('.fs-tools [data-fs=' + p[0] + ']'); for (var j = 0; j < bs.length; j++) bs[j].disabled = p[1];
  });
  var pk = fsQ1(s, '.fs-tools [data-fs=pick]'); pk.classList.toggle('on', !!s.pick); pk.disabled = !fsArtOf(s);
  fsQ1(s, '.fs-tools [data-fs=detect]').disabled = !fsArtOf(s);
  var ae = document.activeElement;
  function setv(sel, v) { var n = fsQ1(s, '[data-p=' + mode + '] ' + sel); if (n && ae !== n) n.value = v; }
  if (mode === 'text') {
    setv('.fs-txt', el.text); setv('.fs-font', el.font); setv('.fs-tsize', Math.round(el.size)); setv('.fs-rot', Math.round(el.rot || 0)); setv('.fs-tcol', el.color);
    fsQ1(s, '.fs-tb').classList.toggle('on', !!el.bold); fsQ1(s, '.fs-ti').classList.toggle('on', !!el.italic);
    var als = s.root.querySelectorAll('[data-al]'); for (i = 0; i < als.length; i++) als[i].classList.toggle('on', als[i].getAttribute('data-al') === (el.align || 'center'));
    var fo = fsQ1(s, '.fs-font'); if (fo && !fo.value) { var op = document.createElement('option'); op.value = el.font; op.textContent = String(el.font).split(',')[0].replace(/['"]/g, ''); fo.appendChild(op); fo.value = el.font; }
    var isLive = fsIsLiveText(el), tk = fsFieldTokens(el.text);
    var lb = fsQ1(s, '.fs-live-badge'); if (lb) lb.hidden = !isLive;
    var pv = fsQ1(s, '.fs-auto-preview');
    if (pv) { pv.hidden = !isLive; if (isLive) pv.textContent = 'Shows as: ' + fsFieldResolve(el, { isPreview: true }); }
    var tks = s.root.querySelectorAll('[data-tok]');
    for (i = 0; i < tks.length; i++) tks[i].classList.toggle('on', !!tk[tks[i].getAttribute('data-tok')]);
    var od = fsQ1(s, '.fs-opt-date'); if (od) od.hidden = !tk.date;
    var on = fsQ1(s, '.fs-opt-no'); if (on) on.hidden = !tk.no;
    var ot = fsQ1(s, '.fs-opt-time'); if (ot) ot.hidden = !tk.time;
    var oe = fsQ1(s, '.fs-opt-event'); if (oe) oe.hidden = !tk.event;
    if (tk.date) { setv('.fs-ds', el.ds === 'event' ? 'event' : 'today'); setv('.fs-df', fsValidOpt(FS_DATE_FMTS, el.df, 'mdy2')); }
    if (tk.no) setv('.fs-nf', fsValidOpt(FS_NO_FMTS, el.nf, 'hash4'));
    if (tk.time) setv('.fs-tf', fsValidOpt(FS_TIME_FMTS, el.tf, '12h'));
  } else if (mode === 'spot') {
    var manual = fsManual(s.doc), idx = fsSpotsOf(s.doc).indexOf(el) + 1;
    setv('.fs-shot', el.s >= 1 ? el.s : idx); setv('.fs-rot', Math.round(el.rot || 0)); setv('.fs-spw', fsRnd(el.w / s.doc.w * 100, 1)); setv('.fs-sph', fsRnd(el.h / s.doc.h * 100, 1));
    var sh = s.root.querySelectorAll('[data-shape]'); for (i = 0; i < sh.length; i++) sh[i].classList.toggle('on', (sh[i].getAttribute('data-shape') === 'circle') === !!el.round);
    fsQ1(s, '[data-p=spot] .fs-sub').textContent = manual ? 'Boxes with the same number show the same photo.' : 'Each box shows its own photo, in order. Change a number to share photos between boxes.';
  } else if (mode === 'img') {
    var full = !!el.full, fr = fsQ1(s, '.fs-img-free'); if (fr) fr.hidden = full;
    setv('.fs-rot', Math.round(el.rot || 0)); setv('.fs-iw', fsRnd(el.w / s.doc.w * 100, 1));
    var kwb = fsQ1(s, '.fs-kw'); kwb.classList.toggle('on', !!el.kw);
    kwb.textContent = el.kw ? '✓ White background removed' : 'Remove white background';
    kwb.title = el.kw ? 'The plain white around the picture is see-through. Tap to bring the white back.' : 'Make the plain white background around the picture see-through';
    fsQ1(s, '[data-p=img] .fs-sub').textContent = full ? 'A full-page picture: it covers the whole page and stays in place. Press Delete to remove it.' : 'Overlay photos sit on top of the photos and the text, like stickers. Drag a corner to resize, the round handle to turn it.';
  } else {
    fsQ1(s, '.fs-bgcol').value = /^#[0-9a-f]{6}$/i.test(s.doc.bg || '') ? s.doc.bg : '#ffffff';
    var art = fsArtOf(s); fsQ1(s, '.fs-artname').textContent = art ? art.name : 'None';
    var sz = fsQ1(s, '.fs-size'); if (sz) { var rows = s.root.querySelectorAll('.fs-sizerow'); for (i = 0; i < rows.length; i++) rows[i].hidden = !!art || !s.isNew; if (!art && s.isNew) sz.value = s.doc.preset || ''; }
    var nm = fsQ1(s, '[data-fs=artoff]'); if (nm) nm.disabled = !art;
  }
  var nSp = fsSpotsOf(s.doc).length, nImg = fsImgsOf(s.doc).length, nLive = fsLiveTextsOf(s.doc).length, nStat = fsStaticTextsOf(s.doc).length;
  fsMsg(s, s.pick ? 'Tap one photo window in the picture to pick its colour.' : (nSp + ' photo box' + (nSp === 1 ? '' : 'es') + ' · ' + nStat + ' text' + (nStat === 1 ? '' : 's') + (nLive ? ' · ' + nLive + ' auto text' + (nLive === 1 ? '' : 's') : '') + (nImg ? ' · ' + nImg + ' overlay photo' + (nImg === 1 ? '' : 's') : '')));
}

function fsAddText(s) {
  if (!fsCanAdd(s.doc, 't')) { fsToast('Up to ' + FS_MAX_TEXTS + ' texts.'); return; }
  var t = fsAddEl(s.doc, fsMakeText(s.doc, { y: s.doc.h * 0.5 }));
  s.sel = t.id; fsEnsureFont(s, t); fsCommit(s); fsChanged(s);
  var ta = fsQ1(s, '.fs-txt'); if (ta) { try { ta.focus(); ta.select(); } catch (e) { } }
}
function fsAddAutoField(s, kind) {
  var d = s.doc;
  if (!fsCanAdd(d, 'lt')) { fsToast('Up to ' + FS_MAX_FIELDS + ' auto text fields per frame.'); return; }
  var existing = fsLiveTextsOf(d);
  if (!kind) {
    var hasD = existing.some(function (e) { return /\{date\}/i.test(e.text); });
    var hasN = existing.some(function (e) { return /\{no\}/i.test(e.text); });
    var hasT = existing.some(function (e) { return /\{time\}/i.test(e.text); });
    kind = !hasD ? 'date' : (!hasN ? 'no' : (!hasT ? 'time' : 'event'));
  }
  var ys = [0.88, 0.10, 0.93, 0.16, 0.50, 0.82];
  var yFrac = ys[existing.length % ys.length];
  var mono = "'Courier New', monospace";
  var sans = "'Montserrat', sans-serif";
  var sz = Math.max(12, Math.round(d.w * (d.w / d.h <= 0.45 ? 0.062 : 0.042)));
  var el = fsMakeText(d, {
    x: d.w / 2,
    y: d.h * yFrac,
    size: sz,
    text: '{' + kind + '}',
    font: (kind === 'no' || kind === 'time') ? mono : sans,
    bold: true
  });
  el._freshAuto = true;
  fsAddEl(d, el);
  s.sel = el.id;
  fsEnsureFont(s, el);
  fsCommit(s);
  fsChanged(s);
  fsToast('Auto text added — drag it into place, or tap Date / # No. / Time / Event on the right.', 4500);
}
function fsApplyTokenChip(s, el, tok) {
  if (!el || !fsIsText(el)) return;
  var tag = '{' + tok + '}';
  var cur = String(el.text || '').trim();
  if (!fsIsLiveText(el) && fsLiveTextsOf(s.doc).length >= FS_MAX_FIELDS) {
    fsToast('Up to ' + FS_MAX_FIELDS + ' auto text fields per frame.');
    return;
  }
  if (el._freshAuto || !cur || cur === 'Your text') {
    el.text = tag;
    if (el._freshAuto) el._freshAuto = true;
  } else if (new RegExp('\\{' + tok + '\\}', 'i').test(cur)) {
    return;
  } else {
    el.text = cur + ' · ' + tag;
    el._freshAuto = false;
  }
  fsSyncElLayer(s.doc, el);
  fsEnsureFont(s, el);
  fsCommit(s);
  fsChanged(s);
}
function fsAddBox(s, round) {
  var d = s.doc;
  if (!fsCanAdd(d, 's')) { fsToast('Up to ' + fsMaxSpots() + ' photo boxes.'); return; }
  var side = Math.round(Math.min(d.w, d.h) * 0.4);
  var sp = fsAddEl(d, round ? fsMakeSpot(d, { w: side, h: side, round: true, s: fsNewShotNo(d) }) : fsMakeSpot(d, { w: Math.round(d.w * 0.5), h: Math.round(d.h * 0.3), s: fsNewShotNo(d) }));
  s.sel = sp.id; fsCommit(s); fsChanged(s);
  fsToast(round ? 'Round photo spot added. Drag it onto a round window.' : 'Photo box added. Drag it, resize it by a corner, turn it by the round handle.', 3500);
}
function fsDeleteSel(s) {
  var el = fsSel(s); if (!el) return;
  if (fsIsSpot(el) && fsSpotsOf(s.doc).length <= 1) { fsToast('A frame needs at least one photo box.'); return; }
  fsRemoveEl(s.doc, el); s.sel = '';
  if (fsIsSpot(el)) fsCompact(s.doc);
  fsCommit(s); fsChanged(s);
}
function fsDoCopy(s) { if (fsCopySel(s)) { fsMsg(s, 'Copied. Press Ctrl+V (or Paste) to place a copy.'); fsSyncUi(s); } }
function fsDoPaste(s) {
  var el = fsPasteClip(s);
  if (!el) { if (fsClip) fsToast('No room for another ' + (fsClip.k === 's' ? 'photo box' : 'text') + '.'); return; }
  if (fsIsText(el)) fsEnsureFont(s, el);
  if (fsIsImg(el) && !s.pics[el.aid] && !(typeof assetImg === 'function' && assetImg(el.aid))) { fsRemoveEl(s.doc, el); s.sel = ''; fsToast('That picture is gone (its design was closed without saving).', 4500); fsChanged(s); return; }
  fsCommit(s); fsChanged(s);
}
function fsDoDup(s, same) { var c = fsDuplicate(s, same); if (!c) { if (fsSel(s)) fsToast('No room for another one.'); return; } fsCommit(s); fsChanged(s); }
function fsDoUndo(s) { fsFlush(s); if (fsUndo(s)) { if (s.needFit) fsFit(s); fsChanged(s); } }
function fsDoRedo(s) { fsFlush(s); if (fsRedo(s)) { if (s.needFit) fsFit(s); fsChanged(s); } }
function fsRotateBy(s, d) { var el = fsSel(s); if (!el || el.full) return; el.rot = fsRnd(fsDeg((el.rot || 0) + d), 1); fsKeepInside(s.doc, el); fsCommit(s); fsChanged(s); }
function fsCentre(s) { var el = fsSel(s); if (!el) return; el.x = s.doc.w / 2; fsCommit(s); fsChanged(s); }

// Overlay photos: a sticker, logo, doodle or photo from a file. Decoded once, kept until Save / Close; it becomes one of the frame's own overlays on Save.
async function fsAddPictures(s, files, at) {
  if (!s || s.busy || fsS !== s) return;
  var list = [].slice.call(files || []).filter(function (f) { return f && (!f.type || /^image\//.test(f.type)); });
  if (!list.length) { if (files && files.length) fsToast('That is not a picture. Use a PNG, JPG or WebP.', 4000); return; }
  var d = s.doc, room = Math.min(fsMaxImgs() - fsImgsOf(d).length, FS_MAX_PICS - Object.keys(s.pics).length);
  if (room <= 0) { fsToast('That is plenty of pictures for one go. Save the frame first, then add more.', 5000); return; }
  var cut = list.length > room; list = list.slice(0, room);
  s.busy = true; if (s.root) s.root.classList.add('fs-busy'); fsMsg(s, 'Adding picture…');
  var added = 0, last = null, koAny = false, cap = s.low ? 1600 : ((typeof LOCALSHARE !== 'undefined' && LOCALSHARE) ? 3600 : 2400);
  var offs = [[0, 0], [0.1, 0.08], [-0.1, 0.08], [0.1, -0.08], [-0.1, -0.08], [0, 0.14], [0, -0.14]];
  try {
    for (var i = 0; i < list.length; i++) {
      try {
        var url = await readImageFile(list[i], cap), img = await loadImageUrl(url);
        if (fsS !== s) return;
        var tok = 'p' + (++s.picSeq), pic = { img: img, url: url, id: '', ko: null }, kw = false;
        s.pics[tok] = pic;
        try {
          if (typeof seeThroughShare === 'function' && typeof knockoutOuterWhiteInfo === 'function' && seeThroughShare(img) < 0.03) {   // a plain white background comes off by itself, like the booth does
            pic.ko = knockoutOuterWhiteInfo(img);
            kw = !pic.ko.tooEmpty && pic.ko.removedRatio >= 0.01;
          }
        } catch (e) { pic.ko = null; kw = false; }
        var src = fsImgSrc(s, { aid: tok, kw: kw, full: false }) || img, z = fsSrcSize(src);
        var el = fsMakeImg(d, tok, z.w > 0 && z.h > 0 ? z.h / z.w : 1, { kw: kw }), off = offs[fsImgsOf(d).length % offs.length];
        el.x = at ? fsClamp(at.x, 0, d.w) : d.w * fsClamp(0.5 + off[0], 0.14, 0.86);
        el.y = at ? fsClamp(at.y, 0, d.h) : d.h * fsClamp(0.46 + off[1], 0.14, 0.86);
        fsAddEl(d, el); last = el; added++; if (kw) koAny = true;
      } catch (e) { fsToast((e && e.message) || 'That picture could not be opened.', 4500); }
    }
  } finally {
    if (fsS === s) { s.busy = false; if (s.root) s.root.classList.remove('fs-busy'); }
  }
  if (fsS !== s) return;
  if (!added) { fsSyncUi(s); return; }
  s.sel = last.id; fsCommit(s); fsChanged(s);
  fsToast((added === 1 ? 'Overlay added' : added + ' overlays added') + (koAny ? ', plain white background taken off' : '') + '. Drag to move, corners to resize, the round handle to turn.' + (cut ? ' Some were left out: that is the limit.' : ''), 6000);
}
function fsImgReshape(s, el) {                              // the shape changes when the white background comes off (the picture is trimmed to what is left)
  var src = fsImgSrc(s, el), z = src ? fsSrcSize(src) : null;
  if (!z || !z.w || !z.h) return;
  el.ar = z.h / z.w; el.h = el.w * el.ar;
}
function fsToggleKw(s) {
  var el = fsSel(s); if (!el || !fsIsImg(el) || el.full || typeof knockoutOuterWhiteInfo !== 'function') return;
  el.kw = !el.kw;
  if (el.kw) {
    var empty = false;
    try {
      var pic = s.pics[el.aid];
      if (pic) { if (!pic.ko) pic.ko = knockoutOuterWhiteInfo(pic.img); empty = !!pic.ko.tooEmpty; }
      else { fsImgSrc(s, el); var rec = typeof FRAME_OV_CACHE !== 'undefined' ? FRAME_OV_CACHE[el.aid] : null; empty = !!(rec && rec.info && rec.info.tooEmpty); }
    } catch (e) { empty = true; }
    if (empty) { el.kw = false; fsToast('There is nothing left once the white is taken off, so it stays as it is.', 4500); fsSyncUi(s); return; }
  }
  fsImgReshape(s, el);
  fsCommit(s); fsChanged(s);
}

// New spots from the artwork: the white / see-through windows, or the windows of one picked colour.
function fsSetSpots(s, list, key) {
  var d = s.doc, keepStat = fsStaticTextsOf(d), keepImgs = fsImgsOf(d), keepLive = fsLiveTextsOf(d);
  var spots = list.slice(0, fsMaxSpots()).map(function (sp) { return fsSpotFromFrame(sp, d.w, d.h); });
  d.els = spots.concat(keepStat, keepImgs, keepLive);
  d.key = key || null;
  s.sel = '';
}
function fsDetect(s, quiet) {
  var art = fsArtOf(s);
  if (!art || !art.img) { if (!quiet) fsToast('Add artwork first (🖼 Artwork…): a PNG or JPG with white or see-through photo windows.', 5000); return 0; }
  var au;
  try { au = detectSpotsAuto(art.img); } catch (e) { au = { spots: [] }; }
  var list = au.spots || [];
  if (list.length === 1 && list[0].w * list[0].h > 0.75) list = [];            // one huge see-through middle is a border, not a photo window
  if (!list.length) { if (!quiet) fsToast('No white or see-through boxes found. Try 🎯 Pick window colour, or add boxes by hand.', 6000); return 0; }
  fsSetSpots(s, list, au.key || null);
  fsCommit(s); s.baseDirty = true; fsChanged(s, { base: true });
  var turned = list.filter(function (p) { return p.a; }).length;
  fsToast('Found ' + list.length + ' photo spot' + (list.length === 1 ? '' : 's') + (au.key ? ' by their colour' : '') + (turned ? ' (' + turned + ' tilted)' : '') + '. You can undo this.', 4500);
  return list.length;
}
function fsPickColourAt(s, p) {
  var art = fsArtOf(s); s.pick = false;
  if (!art || !art.img) { fsSyncUi(s); return; }
  var iw = art.img.naturalWidth || art.img.width, ih = art.img.naturalHeight || art.img.height, c = document.createElement('canvas'), rgb;
  c.width = 1; c.height = 1;
  try {
    c.getContext('2d').drawImage(art.img, Math.floor(fsClamp(p.x / s.doc.w, 0, 0.9999) * iw), Math.floor(fsClamp(p.y / s.doc.h, 0, 0.9999) * ih), 1, 1, 0, 0, 1, 1);
    var px = c.getContext('2d').getImageData(0, 0, 1, 1).data; rgb = [px[0], px[1], px[2]];
  } catch (e) { rgb = null; }
  pbReleaseCanvasSafe(c);
  if (!rgb) { fsToast('That picture can’t be read here.'); fsSyncUi(s); return; }
  var key = { c: rgb, t: 30 }, list = [];
  try { list = detectSpots(art.img, key) || []; if (typeof keepSolidWindows === 'function') list = keepSolidWindows(art.img, list, key); } catch (e) { list = []; }
  if (!list.length) { fsToast('No photo windows of that colour found. Tap a window again.', 4500); fsSyncUi(s); return; }
  fsSetSpots(s, list, key);
  fsCommit(s); fsChanged(s, { base: true });
  fsToast('Found ' + list.length + ' photo spot' + (list.length === 1 ? '' : 's') + ' of that colour. You can undo this.', 4000);
}
function pbReleaseCanvasSafe(c) { try { if (typeof pbReleaseCanvas === 'function') pbReleaseCanvas(c); else { c.width = 0; c.height = 0; } } catch (e) { } }

// Artwork: a picture made elsewhere (Canva ...). A new picture stays in memory until Save; then it becomes a normal asset.
async function fsLoadArtFile(s, file) {
  try {
    var url = await readImageFile(file, (typeof LOCALSHARE !== 'undefined' && LOCALSHARE) ? 3600 : 2400);
    var img = await loadImageUrl(url);
    if (fsS !== s) return;
    var samplesCleared = false;
    if ((s.doc.starter || !fsSpotsOf(s.doc).length) && typeof detectSpotsAuto === 'function' && typeof clearSamplePictureWindows === 'function') {
      try {                                                    // sample pictures in the windows (Canva ...): clear them so the photo fills the whole window
        var pa = detectSpotsAuto(img, { pictures: true });
        if (pa.picture) { var sm = await clearSamplePictureWindows(url, img, pa); if (sm) { url = sm.url; img = sm.img; samplesCleared = true; } }
      } catch (e2) { }
      if (fsS !== s) return;
    }
    var tok = 'art' + (++s.artSeq);
    s.arts[tok] = { img: img, id: '', url: url, name: String(file.name || 'Artwork').slice(0, 40) };
    fsEvictArts(s, tok);
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, d = s.doc, wasStarter = d.starter;
    if (Math.abs(iw / ih - d.w / d.h) > 0.01) { fsResizeDoc(d, iw, ih); d.preset = ''; fsFit(s); }
    d.artTok = tok;
    if (d.bg === '#ffffff' && wasStarter) d.bg = '';
    s.baseDirty = true;
    var found = 0;
    if (wasStarter || !fsSpotsOf(d).length) found = fsDetect(s, true);
    fsCommit(s); fsChanged(s, { base: true });
    fsToast(found ? ('Artwork added. Found ' + found + ' photo spot' + (found === 1 ? '' : 's') + '.' + (samplesCleared ? ' The sample pictures in the windows were cleared.' : '')) : 'Artwork added. Use ✨ Find photo spots, or place the boxes yourself.', 5000);
  } catch (e) { fsToast((e && e.message) || 'That picture could not be opened.', 4500); }
}
function fsEvictArts(s, keep) {                           // keep memory small: at most the 3 most recent pictures can be undone back to
  var keys = Object.keys(s.arts);
  for (var i = 0; i < keys.length && Object.keys(s.arts).length > 3; i++) {
    if (keys[i] !== keep && keys[i] !== s.doc.artTok) delete s.arts[keys[i]];
  }
}

function fsPointerDown(s, e) {
  if (e.button != null && e.button > 0) return;
  var p = fsPoint(s, e), touch = e.pointerType === 'touch' || e.pointerType === 'pen';
  try { s.cv.focus({ preventScroll: true }); } catch (x) { }
  if (s.pick) { fsPickColourAt(s, p); e.preventDefault(); return; }
  var sel = fsSel(s), hit = null, handle = sel ? fsHandleAt(sel, p.x, p.y, s.scale, touch) : null;
  if (!handle) hit = fsHitEl(s.doc, p.x, p.y, 8 / s.scale, function (e2) { return fsIsImg(e2) && e2.id !== s.sel && !fsImgSolidAt(s, e2, p.x, p.y); });    // clicks go through the see-through parts of a picture
  if (!handle && !hit) { fsSelect(s, ''); return; }
  var now = Date.now();
  if (hit && hit.id !== s.sel) fsSelect(s, hit.id);
  var el = handle ? sel : hit;
  if (fsIsImg(el) && el.full) { e.preventDefault(); return; }         // a full-page picture can be selected (to delete it) but not moved
  var st = fsPlain(el); st.docW = s.doc.w;
  if (handle && fsIsText(el)) { var L = fsLocal(el, p.x, p.y); st.d0 = Math.sqrt(L.x * L.x + L.y * L.y); }
  s.drag = { type: handle ? (handle === 'rot' ? 'rot' : 'size') : 'move', corner: handle, el: el, start: st, px: p.x, py: p.y, moved: false };
  if (hit && fsIsText(hit) && s.lastTapId === hit.id && now - s.lastTapAt < 380) { var ta = fsQ1(s, '.fs-txt'); if (ta) { try { ta.focus(); ta.select(); } catch (x) { } } }
  s.lastTapId = el.id; s.lastTapAt = now;
  try { s.cv.setPointerCapture(e.pointerId); } catch (x) { }
  e.preventDefault();
}
function fsPointerMove(s, e) {
  var p = fsPoint(s, e), d = s.drag;
  if (!d) {                                                // just hovering: the cursor says what a drag would do
    if (e.pointerType === 'touch') return;
    var sel = fsSel(s), h = sel ? fsHandleAt(sel, p.x, p.y, s.scale, false) : null, over = !h && fsHitEl(s.doc, p.x, p.y, 8 / s.scale);
    s.cv.style.cursor = s.pick ? 'crosshair' : (h === 'rot' ? 'grab' : (h ? (h === 'nw' || h === 'se' ? 'nwse-resize' : 'nesw-resize') : (over ? 'move' : 'default')));
    return;
  }
  d.moved = true;
  if (d.type === 'move') s.guides = fsDragMove(d.el, d.start, p.x - d.px, p.y - d.py, s.doc, !e.altKey, s.scale);
  else if (d.type === 'size') fsDragResize(d.el, d.start, d.corner, p.x, p.y, e.shiftKey, s.doc);
  else fsDragRotate(d.el, p.x, p.y, e.shiftKey);
  fsKeepInside(s.doc, d.el);
  fsRedraw(s);
  if (!d.syncT) d.syncT = setTimeout(function () { d.syncT = 0; if (fsS === s) fsSyncUi(s); }, 80);
}
function fsPointerUp(s, e) {
  var d = s.drag; if (!d) return;
  clearTimeout(d.syncT); s.drag = null; s.guides = null;
  try { s.cv.releasePointerCapture(e.pointerId); } catch (x) { }
  if (d.moved) fsCommit(s);
  fsChanged(s);
}

function fsKey(e) {
  var s = fsS; if (!s || s.busy) return;
  var t = e.target, tag = t && t.tagName ? t.tagName.toLowerCase() : '';
  var typing = tag === 'textarea' || tag === 'select' || (tag === 'input' && !/^(checkbox|radio|button|color|range|file)$/.test(t.type || ''));
  var mod = e.ctrlKey || e.metaKey, key = String(e.key || '').toLowerCase(), done = true;
  if (key === 'escape') {
    if (s.pick) { s.pick = false; fsSyncUi(s); }
    else if (typing) { try { t.blur(); } catch (x) { } }
    else if (s.sel) fsSelect(s, '');
    else fsClose(s, false);
  } else if (typing) { return; }                           // typing keeps its own undo / copy
  else if (mod && key === 'z') { if (e.shiftKey) fsDoRedo(s); else fsDoUndo(s); }
  else if (mod && key === 'y') fsDoRedo(s);
  else if (mod && key === 'c') fsDoCopy(s);
  else if (mod && key === 'x') { if (fsSel(s)) { fsDoCopy(s); fsDeleteSel(s); } }
  else if (mod && key === 'v') fsDoPaste(s);
  else if (mod && key === 'd') fsDoDup(s, false);
  else if (mod && key === 's') fsSave(s, false);
  else if (!mod && (key === 'delete' || key === 'backspace')) fsDeleteSel(s);
  else if (!mod && key === 'enter' && fsIsText(fsSel(s))) { var ta = fsQ1(s, '.fs-txt'); if (ta) { ta.focus(); ta.select(); } }
  else if (!mod && /^arrow(left|right|up|down)$/.test(key) && fsSel(s)) {
    var el = fsSel(s), st = e.shiftKey ? 10 : 1, k = key.slice(5);
    if (el.full) { e.preventDefault(); return; }
    el.x = fsClamp(el.x + (k === 'left' ? -st : k === 'right' ? st : 0), 0, s.doc.w);
    el.y = fsClamp(el.y + (k === 'up' ? -st : k === 'down' ? st : 0), 0, s.doc.h);
    fsKeepInside(s.doc, el);
    fsChanged(s); fsCommitSoon(s);
  } else done = false;
  if (done) { e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); }
}

function fsBindUi(s) {
  var root = s.root;
  root.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('button') : null; if (!b || b.disabled || s.busy) return;
    var a = b.getAttribute('data-fs'), el = fsSel(s);
    if (b.hasAttribute('data-al')) { if (el && fsIsText(el)) { el.align = b.getAttribute('data-al'); fsCommit(s); fsChanged(s); } return; }
    if (b.hasAttribute('data-tok')) { if (el && fsIsText(el)) fsApplyTokenChip(s, el, b.getAttribute('data-tok')); return; }
    if (b.hasAttribute('data-shape')) {
      if (el && fsIsSpot(el)) {
        if (b.getAttribute('data-shape') === 'circle') { var m = Math.min(el.w, el.h); el.w = m; el.h = m; el.round = true; } else el.round = false;
        fsCommit(s); fsChanged(s);
      }
      return;
    }
    if (b.classList.contains('fs-sw')) {
      var c = b.getAttribute('data-c');
      if (b.classList.contains('fs-sw-bg')) { s.doc.bg = c; fsCommit(s); fsChanged(s, { base: true }); }
      else if (el && fsIsText(el)) { el.color = c; fsCommit(s); fsChanged(s); }
      return;
    }
    switch (a) {
      case 'close': fsClose(s, false); break;
      case 'undo': fsDoUndo(s); break;
      case 'redo': fsDoRedo(s); break;
      case 'save': fsSave(s, false); break;
      case 'savecopy': fsSave(s, true); break;
      case 'addtext': fsAddText(s); break;
      case 'addauto': fsAddAutoField(s, ''); break;
      case 'addbox': fsAddBox(s, false); break;
      case 'addcircle': fsAddBox(s, true); break;
      case 'addimg': fsQ1(s, '.fs-imgfile').click(); break;
      case 'kw': fsToggleKw(s); break;
      case 'detect': fsDetect(s, false); break;
      case 'pick': s.pick = !s.pick; fsSyncUi(s); fsRedraw(s); s.cv.style.cursor = s.pick ? 'crosshair' : 'default'; break;
      case 'art': fsQ1(s, '.fs-file').click(); break;
      case 'artoff': if (fsArtOf(s)) { s.doc.artTok = ''; s.doc.key = null; if (!s.doc.bg) s.doc.bg = '#ffffff'; fsCommit(s); fsChanged(s, { base: true }); } break;
      case 'bgnone': if (fsArtOf(s)) { s.doc.bg = ''; fsCommit(s); fsChanged(s, { base: true }); } else fsToast('No artwork yet, so the background has to stay a colour.'); break;
      case 'copy': fsDoCopy(s); break;
      case 'paste': fsDoPaste(s); break;
      case 'dup': fsDoDup(s, false); break;
      case 'dupsame': fsDoDup(s, true); break;
      case 'del': fsDeleteSel(s); break;
      case 'bold': if (el && fsIsText(el)) { el.bold = !el.bold; fsCommit(s); fsChanged(s); } break;
      case 'italic': if (el && fsIsText(el)) { el.italic = !el.italic; fsCommit(s); fsChanged(s); } break;
      case 'sizeup': if (el && fsIsText(el)) { el.size = fsClamp(Math.round(el.size * 1.1 + 1), 8, s.doc.w * 0.6); fsCommit(s); fsChanged(s); } break;
      case 'sizedown': if (el && fsIsText(el)) { el.size = fsClamp(Math.round(el.size / 1.1 - 1), 8, s.doc.w * 0.6); fsCommit(s); fsChanged(s); } break;
      case 'rotl': fsRotateBy(s, -15); break;
      case 'rotr': fsRotateBy(s, 15); break;
      case 'rot0': if (el) { el.rot = 0; fsCommit(s); fsChanged(s); } break;
      case 'front': if (el && fsToFront(s.doc, el)) { fsCommit(s); fsChanged(s); } break;
      case 'back': if (el && fsToBack(s.doc, el)) { fsCommit(s); fsChanged(s); } break;
      case 'ctr': fsCentre(s); break;
      case 'shotup': if (el && fsIsSpot(el)) { fsSetShot(s.doc, el, (el.s >= 1 ? el.s : fsSpotsOf(s.doc).indexOf(el) + 1) + 1); fsCommit(s); fsChanged(s); } break;
      case 'shotdown': if (el && fsIsSpot(el)) { fsSetShot(s.doc, el, (el.s >= 1 ? el.s : fsSpotsOf(s.doc).indexOf(el) + 1) - 1); fsCommit(s); fsChanged(s); } break;
    }
  });
  function onInput(sel, fn, commitNow) {
    var n = fsQ1(s, sel); if (!n) return;
    var handler = function () { var el = fsSel(s); if (!el) return; fn(el, n); fsChanged(s); if (commitNow) fsCommit(s); else fsCommitSoon(s); };
    n.addEventListener('input', handler);
    if (n.tagName && n.tagName.toLowerCase() === 'select') n.addEventListener('change', handler);
  }
  onInput('.fs-txt', function (el, n) {
    var wasLive = fsIsLiveText(el);
    el.text = n.value;
    el._freshAuto = false;
    var nowLive = fsIsLiveText(el);
    if (nowLive && !wasLive && fsLiveTextsOf(s.doc).length > FS_MAX_FIELDS) {
      fsToast('Up to ' + FS_MAX_FIELDS + ' auto text fields per frame.');
    }
    if (wasLive !== nowLive) fsSyncElLayer(s.doc, el);
  });
  onInput('.fs-ds', function (el, n) { el.ds = n.value === 'event' ? 'event' : 'today'; }, true);
  onInput('.fs-df', function (el, n) { el.df = fsValidOpt(FS_DATE_FMTS, n.value, 'mdy2'); }, true);
  onInput('.fs-nf', function (el, n) { el.nf = fsValidOpt(FS_NO_FMTS, n.value, 'hash4'); }, true);
  onInput('.fs-tf', function (el, n) { el.tf = fsValidOpt(FS_TIME_FMTS, n.value, '12h'); }, true);
  onInput('.fs-font', function (el, n) { el.font = n.value; }, true);
  onInput('.fs-tsize', function (el, n) { var v = fsNum(n.value, el.size); if (v >= 8) el.size = fsClamp(v, 8, s.doc.w * 0.6); });
  onInput('.fs-tcol', function (el, n) { el.color = n.value; });
  s.root.querySelectorAll('.fs-rot').forEach(function (n) {
    n.addEventListener('input', function () { var el = fsSel(s); if (!el || n.value === '' || n.value === '-') return; el.rot = fsDeg(fsNum(n.value, el.rot)); fsKeepInside(s.doc, el); fsChanged(s); fsCommitSoon(s); });
  });
  onInput('.fs-shot', function (el, n) { var v = Math.round(fsNum(n.value, 0)); if (v >= 1 && fsIsSpot(el)) fsSetShot(s.doc, el, v); });
  onInput('.fs-spw', function (el, n) { var v = fsNum(n.value, 0); if (v >= 2 && fsIsSpot(el)) { el.w = Math.min(s.doc.w, v / 100 * s.doc.w); if (el.round) el.h = el.w; fsKeepInside(s.doc, el); } });
  onInput('.fs-sph', function (el, n) { var v = fsNum(n.value, 0); if (v >= 2 && fsIsSpot(el)) { el.h = Math.min(s.doc.h, v / 100 * s.doc.h); if (el.round) el.w = el.h; fsKeepInside(s.doc, el); } });
  onInput('.fs-iw', function (el, n) { var v = fsNum(n.value, 0); if (v >= 4 && fsIsImg(el) && !el.full) { el.w = fsClamp(v / 100 * s.doc.w, s.doc.w * 0.04, s.doc.w * 1.6); el.h = el.w * (el.ar || 1); } });
  var bg = fsQ1(s, '.fs-bgcol');
  bg.addEventListener('input', function () { s.doc.bg = bg.value; fsChanged(s, { base: true }); fsCommitSoon(s); });
  var nm = fsQ1(s, '.fs-name');
  nm.addEventListener('input', function () { s.name = nm.value; s.dirty = true; });
  var sz = fsQ1(s, '.fs-size');
  sz.addEventListener('change', function () {
    var p = fsPresetById(sz.value); if (!p || fsArtOf(s)) return;
    fsResizeDoc(s.doc, p.w, p.h); s.doc.preset = p.id; fsFit(s); fsCommit(s); fsChanged(s, { base: true });
  });
  var file = fsQ1(s, '.fs-file');
  file.addEventListener('change', function () { var f = file.files && file.files[0]; file.value = ''; if (f) fsLoadArtFile(s, f); });
  var imgfile = fsQ1(s, '.fs-imgfile');
  imgfile.addEventListener('change', function () { var fl = [].slice.call(imgfile.files || []); imgfile.value = ''; if (fl.length) fsAddPictures(s, fl, null); });
  var stage = fsQ1(s, '.fs-stage');                          // drop a picture file on the page to add it where it lands
  stage.addEventListener('dragover', function (e) { if (e.dataTransfer && [].indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) e.preventDefault(); });
  stage.addEventListener('drop', function (e) { var fl = e.dataTransfer && e.dataTransfer.files; if (!fl || !fl.length) return; e.preventDefault(); fsAddPictures(s, fl, fsPoint(s, e)); });
  s.cv.addEventListener('pointerdown', function (e) { fsPointerDown(s, e); });
  s.cv.addEventListener('pointermove', function (e) { fsPointerMove(s, e); });
  s.cv.addEventListener('pointerup', function (e) { fsPointerUp(s, e); });
  s.cv.addEventListener('pointercancel', function (e) { fsPointerUp(s, e); });
}

function fsBuildDom(s) {
  var root = document.createElement('div');
  root.className = 'fs-overlay'; root.id = 'fsOverlay';
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Frame studio');
  root.innerHTML = FS_HTML;
  document.body.appendChild(root);
  s.root = root; s.cv = fsQ1(s, '.fs-cv');
  fsQ1(s, '.fs-bgsw').innerHTML = fsSwatches(FS_BG_SWATCHES, 'fs-sw-bg');
  fsQ1(s, '.fs-txsw').innerHTML = fsSwatches(FS_TXT_SWATCHES, 'fs-sw-tx');
  var fo = fsQ1(s, '.fs-font'), fl = fsFonts();
  fl.forEach(function (o) { var op = document.createElement('option'); op.value = o[0]; op.textContent = o[1]; op.style.fontFamily = o[0]; fo.appendChild(op); });
  var fillOpts = function (sel, list) {
    var el = fsQ1(s, sel); if (!el) return;
    list.forEach(function (p) { var op = document.createElement('option'); op.value = p[0]; op.textContent = p[1]; el.appendChild(op); });
  };
  fillOpts('.fs-df', FS_DATE_FMTS);
  fillOpts('.fs-nf', FS_NO_FMTS);
  fillOpts('.fs-tf', FS_TIME_FMTS);
  var sz = fsQ1(s, '.fs-size');
  FS_PRESETS.forEach(function (p) { var op = document.createElement('option'); op.value = p.id; op.textContent = p.name; sz.appendChild(op); });
  fsQ1(s, '.fs-name').value = s.name || '';
  fsBindUi(s);
}

// Opens the studio: for a frame (opts.frameId) or a new design (opts.size = a preset id).
async function fsOpen(opts) {
  if (fsS) return;
  opts = opts || {};
  var s = { doc: null, arts: {}, artSeq: 0, hist: [], hi: 0, sel: '', drag: null, guides: null, pick: false, dirty: false, busy: false, baseDirty: true, name: '', srcId: '', studioMade: false, isNew: !opts.frameId, low: fsLowMem(), scale: 1, dpr: 1, raf: 0, commitT: 0, lastTapId: '', lastTapAt: 0, pics: {}, picSeq: 0, pv: null, px: null, keepOv: [] };
  fsS = s;
  try {
    try { if (typeof spotEdit !== 'undefined') spotEdit = null; if (typeof layoutEdit !== 'undefined') layoutEdit = null; } catch (e) { }
    if (opts.frameId) {
      var f = frameById(opts.frameId);
      if (!f) { fsS = null; return; }
      if (Array.isArray(f.sections) && f.sections.length > 1) {
        fsS = null;
        fsToast('This frame is cut into sections (4-in-1 / strips), so the studio can’t edit it yet. Use Edit photo spots or Edit layout for it.', 7000);
        return;
      }
      fsToast('Opening the studio…', 1500);
      var proj = fsProjectGet(f.id), baseId = proj && /^a[A-Za-z0-9]{8,32}$/.test(proj.baseId || '') ? proj.baseId : '';
      var ovIds = []; try { frameOverlayList(f).forEach(function (o) { if (o && o.id) ovIds.push(o.id); }); } catch (e) { }
      try { await ensureAssets([f.id].concat(baseId ? [baseId] : [], ovIds)); } catch (e) { }
      var own = assetImg(f.id), baseImg = baseId ? assetImg(baseId) : null;
      if (!own) { fsS = null; fsToast('This frame’s picture is not on this device yet. Wait a moment and try again.', 5000); return; }
      var doc = { w: f.w, h: f.h, bg: '', key: null, artTok: '', els: [], preset: '', starter: false, rep: f.rep || 0 };
      s.srcId = f.id; s.name = f.name || '';
      if (proj && (baseImg || !baseId)) {                  // made in the studio: the text is still text
        s.studioMade = true;
        doc.bg = proj.bg || ''; doc.key = proj.key || null;
        if (baseImg) { s.arts.art0 = { img: baseImg, id: baseId, url: '', name: 'Original artwork' }; doc.artTok = 'art0'; }
        doc.els = f.spots.map(function (sp) { return fsSpotFromFrame(sp, doc.w, doc.h); }).concat(fsTextsIn(proj.texts, doc.w, doc.h));
      } else {                                             // an uploaded frame (or a studio frame whose artwork is not on this device): its picture is the base
        if (proj && baseId) fsToast('The original artwork is not on this device, so the text is part of the picture now.', 6000);
        s.arts.art0 = { img: own, id: f.id, url: '', name: f.name || 'Frame picture' }; doc.artTok = 'art0';
        doc.key = f.key || null;
        doc.els = f.spots.map(function (sp) { return fsSpotFromFrame(sp, doc.w, doc.h); });
      }
      s.doc = doc; s.artSeq = 0;
      fsLoadOverlays(s, f);
      fsFrameFieldsList(f).forEach(function (fd) {
        var fe = fsFieldFromFrame(fd, doc.w, doc.h);
        if (fe) fsAddEl(doc, fe);
      });
    } else {
      var preset = fsPresetById(opts.size) || FS_PRESETS[0];
      s.doc = fsNewDoc(preset);
      s.name = 'My frame';
    }
    fsProjectsTidy();
    fsHistInit(s);
    fsBuildDom(s);
    document.addEventListener('keydown', fsKey, true);
    s.onResize = function () { clearTimeout(s.resizeT); s.resizeT = setTimeout(function () { if (fsS === s) fsFit(s); }, 120); };
    window.addEventListener('resize', s.onResize);
    document.documentElement.classList.add('fs-open');
    fsFit(s);
    fsTextsOf(s.doc).forEach(function (t) { fsEnsureFont(s, t); });
    fsSyncUi(s);
    var first = fsQ1(s, '.fs-btn[data-fs=close]'); if (first) { try { first.focus({ preventScroll: true }); } catch (e) { } }
  } catch (err) {
    fsFree(s);
    fsToast('The studio could not open: ' + ((err && err.message) || err), 6000);
  }
}
// The frame's own overlays become overlay photos you can move; one whose picture is not on this device is kept exactly as it is.
function fsLoadOverlays(s, f) {
  var d = s.doc, list = [];
  try { list = typeof frameOverlayList === 'function' ? frameOverlayList(f) : []; } catch (e) { list = []; }
  list.forEach(function (ov) {
    if (!ov || !ov.id) return;
    var src = null; try { src = typeof frameOverlaySource === 'function' ? frameOverlaySource(ov) : null; } catch (e) { src = null; }
    var z = src ? fsSrcSize(src) : null;
    if (!z || !z.w || !z.h || fsImgsOf(d).length >= fsMaxImgs()) { s.keepOv.push(JSON.parse(JSON.stringify(ov))); return; }
    d.els.push(fsImgFromOverlay(ov, z.w, z.h, d.w, d.h));
  });
}
function fsFree(s) {                                       // remove the window and let go of every canvas
  if (!s) return;
  if (fsClip && fsClip.k === 'i' && s.pics && s.pics[fsClip.aid]) { if (s.pics[fsClip.aid].id) fsClip.aid = s.pics[fsClip.aid].id; else fsClip = null; }   // a copied picture follows its saved id; an unsaved one is gone
  try { Object.keys(s.pv || {}).forEach(function (k) { pbReleaseCanvasSafe(s.pv[k].cv); }); } catch (e) { }
  try { Object.keys(s.pics || {}).forEach(function (k) { var p = s.pics[k]; if (p && !p.id && p.ko) { pbReleaseCanvasSafe(p.ko.canvas); pbReleaseCanvasSafe(p.ko.trimmed); } }); } catch (e) { }
  pbReleaseCanvasSafe(s.px);
  try { clearTimeout(s.commitT); clearTimeout(s.resizeT); if (s.raf && window.cancelAnimationFrame) window.cancelAnimationFrame(s.raf); } catch (e) { }
  document.removeEventListener('keydown', fsKey, true);
  if (s.onResize) window.removeEventListener('resize', s.onResize);
  document.documentElement.classList.remove('fs-open');
  pbReleaseCanvasSafe(s.cv); pbReleaseCanvasSafe(s.baseCv); pbReleaseCanvasSafe(s.checker);
  if (s.root && s.root.parentNode) s.root.parentNode.removeChild(s.root);
  s.arts = null; s.pics = null; s.pv = null; s.px = null; s.hist = []; s.root = null; s.cv = null; s.baseCv = null; s.ctx = null;
  if (fsS === s) fsS = null;
}
function fsClose(s, force) {
  if (!s || s.busy) return;
  fsFlush(s);
  if (!force && s.dirty && !confirm('Close the studio without saving your changes?')) return;
  fsFree(s);
}

/* ------------------------------------------------ 4. save ------------------------------------------------ */
// The full-size picture: background, then the artwork with its photo windows cut out, then the texts on top.
async function fsRenderExport(s) {
  var d = s.doc, cap = (typeof LOCALSHARE !== 'undefined' && LOCALSHARE) ? 3600 : 2400, k = Math.min(1, cap / Math.max(d.w, d.h));
  var EW = Math.max(2, Math.round(d.w * k)), EH = Math.max(2, Math.round(d.h * k));
  await fsLoadFonts(d.els);
  var spots = fsSpotsOf(d).map(function (e) { return fsSpotToFrame(e, d.w, d.h); });
  var out = document.createElement('canvas'); out.width = EW; out.height = EH;
  var x = out.getContext('2d'), art = fsArtOf(s), punched = null;
  if (art && art.img) {
    var sc = document.createElement('canvas'); sc.width = EW; sc.height = EH;
    var sx = sc.getContext('2d'); sx.imageSmoothingEnabled = true; sx.imageSmoothingQuality = 'high'; sx.drawImage(art.img, 0, 0, EW, EH);
    punched = punchFrame(sc, spots, d.key || null, null);  // the same cutting the booth does: white / see-through / colour windows become see-through
    if (punched !== sc) pbReleaseCanvasSafe(sc);
  }
  if (d.bg) {
    x.fillStyle = d.bg; x.fillRect(0, 0, EW, EH);
    x.save(); x.globalCompositeOperation = 'destination-out'; x.fillStyle = '#000';
    spots.forEach(function (sp) {                          // the colour must not fill the photo windows
      x.save(); x.translate((sp.x + sp.w / 2) * EW, (sp.y + sp.h / 2) * EH); x.rotate((sp.a || 0) * Math.PI / 180);
      fsSpotPath(x, sp.w * EW, sp.h * EH, sp.round); x.fill(); x.restore();
    });
    x.restore();
  }
  if (punched) { x.imageSmoothingEnabled = true; x.drawImage(punched, 0, 0); pbReleaseCanvasSafe(punched); }
  fsStaticTextsOf(d).forEach(function (t) { if (String(t.text || '').trim()) fsDrawText(x, t, k); });
  return { canvas: out, w: EW, h: EH, spots: spots };
}
// Uploaded Canva PNG where only live auto-texts, overlays, photo spots or window colour changed: update in place (no duplicate, no PNG re-encode).
function fsCanSaveInPlace(s, src) {
  if (!s || !src || s.studioMade) return false;
  var d = s.doc;
  if (!d || d.bg || d.w !== src.w || d.h !== src.h) return false;
  if (d.artTok !== 'art0' || !s.arts || !s.arts.art0 || s.arts.art0.id !== src.id) return false;
  return !fsStaticTextsOf(d).some(function (t) { return !!String(t.text || '').trim(); });
}
function fsPng(cv) {                                       // PNG, shrunk a little at a time if it is over the server's limit
  var url = cv.toDataURL('image/png'), c = cv, tries = 0;
  while (url.length > 3400000 && tries < 8) {
    tries++;
    var n = document.createElement('canvas'); n.width = Math.max(2, Math.round(c.width * 0.88)); n.height = Math.max(2, Math.round(c.height * 0.88));
    var nx = n.getContext('2d'); nx.imageSmoothingEnabled = true; nx.imageSmoothingQuality = 'high'; nx.drawImage(c, 0, 0, n.width, n.height);
    if (c !== cv) pbReleaseCanvasSafe(c);
    c = n; url = c.toDataURL('image/png');
  }
  var r = { url: url, w: c.width, h: c.height };
  if (c !== cv) pbReleaseCanvasSafe(c);
  return r;
}
function fsRemapId(o, n) {                                  // every place that remembers the old frame now points at the new one
  try {
    if (activeFrameId === o) activeFrameId = n;
    if (typeof setupActiveFrameId !== 'undefined' && setupActiveFrameId === o) setupActiveFrameId = n;
    chooseIds = chooseIds.map(function (id) { return id === o ? n : id; });
    (sheet && sheet.items || []).forEach(function (it) { if (it && it.f === o) it.f = n; });
    (sheetPresets || []).forEach(function (p) { (p && p.items || []).forEach(function (it) { if (it && it.f === o) it.f = n; }); });
    if (typeof guestDesigns !== 'undefined' && Array.isArray(guestDesigns)) {
      guestDesigns.forEach(function (sl) {
        if (!sl) return;
        if (sl.activeFrameId === o) sl.activeFrameId = n;
        if (Array.isArray(sl.chooseIds)) sl.chooseIds = sl.chooseIds.map(function (id) { return id === o ? n : id; });
        var st = sl.settings;
        if (st) { if (st.activeFrame === o) st.activeFrame = n; if (Array.isArray(st.chooseIds)) st.chooseIds = st.chooseIds.map(function (id) { return id === o ? n : id; }); }
      });
    }
    if (typeof layoutPaperMap !== 'undefined' && layoutPaperMap && layoutPaperMap['frame:' + o]) { layoutPaperMap['frame:' + n] = layoutPaperMap['frame:' + o]; delete layoutPaperMap['frame:' + o]; if (typeof saveLayoutPaperMap === 'function') saveLayoutPaperMap(); }
  } catch (e) { }
}
// The overlay photos as the frame's own overlays: new pictures become assets first (once each), the ones that could not be loaded are kept as they were.
async function fsOverlaysOut(s) {
  var d = s.doc, list = [];
  var imgs = fsImgsOf(d);
  for (var i = 0; i < imgs.length; i++) {
    var e = imgs[i], pic = s.pics && s.pics[e.aid], id = e.aid;
    if (pic) {
      if (!pic.id) pic.id = await addAsset(pic.url, null, pic.img);
      id = pic.id;
      if (pic.ko && typeof FRAME_OV_CACHE !== 'undefined' && !FRAME_OV_CACHE[id]) FRAME_OV_CACHE[id] = { img: pic.img, info: pic.ko };    // the booth need not work the white out again
    }
    list.push(fsImgToOverlay(e, d.w, d.h, id));
  }
  var all = (s.keepOv || []).map(function (o) { return JSON.parse(JSON.stringify(o)); }).concat(list);
  return typeof cleanFrameOverlays === 'function' ? cleanFrameOverlays(all) : all;
}
async function fsSave(s, asCopy) {
  if (!s || s.busy || fsS !== s) return;
  fsFlush(s);
  var d = s.doc;
  if (!fsSpotsOf(d).length) { fsToast('Add at least one photo box first (▭ Photo box).', 4500); return; }
  var src = s.srcId ? frameById(s.srcId) : null;
  var inPlace = !!(src && !asCopy && fsCanSaveInPlace(s, src));
  var replace = !!(src && s.studioMade && !asCopy);
  if (!inPlace && !replace && myFrames.length >= MAX_FRAMES) { fsToast('Up to ' + MAX_FRAMES + ' frames: remove one first.', 5000); return; }
  s.busy = true; s.root.classList.add('fs-busy'); fsMsg(s, 'Saving…');
  var out = null;
  try {
    fsCompact(d);
    var fields = fsFieldsOut(d);
    var name = String(s.name || '').trim().slice(0, 40) || 'My frame';
    if (inPlace) {
      var spots = fsSpotsOf(d).map(function (e) { return fsSpotToFrame(e, d.w, d.h); });
      var ovs = await fsOverlaysOut(s);
      var spotsChanged = JSON.stringify(src.spots || []) !== JSON.stringify(spots) || JSON.stringify(src.key || null) !== JSON.stringify(d.key || null);
      src.name = name;
      src.spots = spots;
      if (d.key && d.key.c) src.key = { c: d.key.c.slice(), t: d.key.t }; else delete src.key;
      src.overlays = ovs;
      if (fields.length) src.fields = fields; else delete src.fields;
      try {
        if (!src.color && fsImgsOf(d).some(function (e) { var im = fsImgSrc(s, e); return !!im && frameHasColour(im); })) {
          src.color = true;
          if (typeof tierSplitOn === 'function' && tierSplitOn() && src.tier !== 'receipt') src.tier = 'photo';
        }
      } catch (e) { }
      src.savedAt = Math.max(Date.now(), (src.savedAt || 0) + 1);
      if (spotsChanged) { try { if (typeof dropFrameCache === 'function') dropFrameCache(src.id); } catch (e) { } }
      activeFrameId = src.id; setupActiveFrameId = src.id; setupLayout = 'myframe'; layoutPicked = true;
      try { spotEdit = null; layoutEdit = null; selFrameOv = -1; } catch (e) { }
      if (typeof layTabSet === 'function') layTabSet('frames');
      framesChanged({ layout: 'myframe' });
      fsFree(s);
      fsToast('“' + name + '” saved.', 4000);
      return;
    }
    if (!replace && !asCopy && src && !s.studioMade && name === (src.name || '') && !/\(edited\)$/i.test(name)) {
      name = (name + ' (edited)').slice(0, 40);
    }
    out = await fsRenderExport(s);
    var hasCol = false; try { hasCol = frameHasColour(out.canvas); } catch (e) { }
    var ovs = await fsOverlaysOut(s);
    try { if (!hasCol) hasCol = fsImgsOf(d).some(function (e) { var im = fsImgSrc(s, e); return !!im && frameHasColour(im); }); } catch (e) { }
    var png = fsPng(out.canvas);
    var art = fsArtOf(s), baseId = '';
    if (art) { if (!art.id) art.id = await addAsset(art.url, null, art.img); baseId = art.id; }
    var id = await addAsset(png.url, null, null);
    var nf = { id: id, name: name, w: png.w, h: png.h, spots: out.spots, overlays: ovs, savedAt: Date.now(), color: hasCol };
    if (fields.length) nf.fields = fields;
    nf.tier = src && src.tier ? src.tier : 'all';
    if (hasCol && typeof tierSplitOn === 'function' && tierSplitOn() && nf.tier !== 'receipt') nf.tier = 'photo';
    if (src) {
      ['copy', 'one', 'tl', 'tr', 'tb', 'saveCuts'].forEach(function (p) { if (src[p] != null) nf[p] = src[p]; });
      if (src.rep && src.rep < nf.spots.length) nf.rep = src.rep;
    }
    fsProjectPut(id, fsProjectOut(s, baseId));
    var idx = src ? myFrames.indexOf(src) : -1, prevActive = activeFrameId;
    delete frameTomb[id];
    if (replace && idx >= 0) {
      myFrames[idx] = nf;
      frameTomb[src.id] = Date.now();
      fsRemapId(src.id, id);
      try { if (typeof dropFrameCache === 'function') dropFrameCache(src.id); } catch (e) { }
      fsProjectDrop(src.id);
    } else {
      if (idx >= 0) myFrames.splice(idx + 1, 0, nf); else myFrames.push(nf);
      if (prevActive && frameById(prevActive) && !nothingTicked() && chooseIds.indexOf(prevActive) < 0 && myFrames.length > 1) chooseIds.push(prevActive);
      if (chooseIds.indexOf(id) < 0) chooseIds.push(id);
      if (myFrames.length > 1 && chooseIds.length > 1 && typeof guestPickOn !== 'undefined' && !guestPickOn) {
        guestPickOn = true;
        try { if (typeof guestPickToggle !== 'undefined' && guestPickToggle) guestPickToggle.checked = true; } catch (e) { }
      }
    }
    activeFrameId = id; setupActiveFrameId = id; setupLayout = 'myframe'; layoutPicked = true;
    try { spotEdit = null; layoutEdit = null; selFrameOv = -1; } catch (e) { }
    if (typeof layTabSet === 'function') layTabSet('frames');
    framesChanged({ layout: 'myframe' });
    fsFree(s);
    fsToast(replace ? '“' + name + '” saved.' : '“' + name + '” added to Customised frames.', 4000);
  } catch (err) {
    s.busy = false;
    if (s.root) { s.root.classList.remove('fs-busy'); fsMsg(s, 'Could not save.'); }
    fsToast('Could not save the frame: ' + ((err && err.message) || err), 6000);
  } finally {
    if (out && out.canvas) pbReleaseCanvasSafe(out.canvas);
  }
}

/* ---- the doors into the studio + subtle live-field summary chip on Setup > Layout ---- */
function fsDecorateFramesGrid() {                          // the "Create in app" card next to "Add frame"
  var grid = document.querySelector('#layoutGrid .lay-group-frames .layout-grid');
  if (!grid || grid.querySelector('.fs-create-card')) return;
  var b = document.createElement('button');
  b.type = 'button'; b.className = 'layout-btn lt-add lt-empty fs-create-card'; b.dataset.layout = 'add'; b.dataset.fs = 'create';
  b.innerHTML = '<span class="lt-box"><span class="lt-plus">✎</span></span><span class="ln">Create in app</span><span class="ls">Text &amp; boxes</span><span class="lpaper">No Canva needed</span>';
  b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); fsOpen({}); });
  var add = grid.querySelector('label.lt-add');
  if (add && add.nextSibling) grid.insertBefore(b, add.nextSibling); else grid.appendChild(b);
}
function fsAddEditButton(btns, f, before) {                // "Edit design" in the selected frame's button row
  if (!btns || !f) return;
  var b = document.createElement('button');
  b.type = 'button'; b.className = 'action-btn mini primary'; b.textContent = '🎨 Edit design';
  b.title = 'Add text, auto date or print number (#0001), overlays, and photo spots on this frame';
  b.addEventListener('click', function () { fsOpen({ frameId: f.id }); });
  if (before && before.parentNode === btns) btns.insertBefore(b, before); else btns.appendChild(b);
}
function fsAddLiveSummaryRow(ctxEl, f) {                   // shown ONLY when this frame already uses live auto-text (zero clutter otherwise)
  if (!ctxEl || !f) return;
  var fields = fsFrameFieldsList(f);
  if (!fields.length) return;
  var bar = document.createElement('div');
  bar.className = 'frame-live-bar';
  var info = document.createElement('span');
  info.className = 'frame-live-info';
  info.textContent = '⚡ Auto text: ' + (fsFieldSummary(fields) || (fields.length + ' field' + (fields.length === 1 ? '' : 's')));
  var acts = document.createElement('span');
  acts.className = 'frame-live-acts';
  var ed = document.createElement('button');
  ed.type = 'button'; ed.className = 'link-btn'; ed.textContent = 'Edit';
  ed.addEventListener('click', function () { fsOpen({ frameId: f.id }); });
  acts.appendChild(ed);
  if (typeof myFrames !== 'undefined' && Array.isArray(myFrames) && myFrames.length > 1) {
    var cp = document.createElement('button');
    cp.type = 'button'; cp.className = 'link-btn'; cp.textContent = 'Copy to all frames';
    cp.title = 'Place the same auto date / print number fields onto all ' + myFrames.length + ' custom frames';
    cp.addEventListener('click', function () {
      var sum = fsFieldSummary(fields) || 'auto text';
      if (!confirm('Copy these auto text fields (' + sum + ') to all ' + myFrames.length + ' custom frames?')) return;
      myFrames.forEach(function (fr) {
        if (!fr || fr.id === f.id) return;
        fr.fields = fsCloneFields(fields);
      });
      framesChanged({ layout: 'myframe', touchAll: true });
      fsToast('Auto text copied to all ' + myFrames.length + ' frames ✓', 3500);
    });
    acts.appendChild(cp);
  }
  bar.append(info, acts);
  ctxEl.appendChild(bar);
}
