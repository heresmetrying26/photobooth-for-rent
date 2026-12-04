// ---- Booth Animations Engine: Attract ambient effects, Floating sample strip,
//      "Look Up" camera arrow cue, Receipt thermal printer feed-out, Normal result reveals,
//      and stylized "Printing · Thank You!" beat (main stage, Setup preview, and 2nd monitor Guest Screen). ----
// Pasted into the booth script via /*@include ui/booth-animations.js*/ — top-level `var` and `function` only.
// Engineered for zero lag & zero Jetsam crashes on 2-3 GB iPads, Android tablets, and long-running laptops:
// - Strict GPU canvas backing-store release (width = 0, height = 0) whenever hidden or stopped.
// - Small offscreen backing canvas on tablets / low-RAM devices (<= 420px, < 0.7 MB VRAM), capped at 22 fps.
// - Pure transform/opacity CSS transitions (zero animated filter: blur / drop-shadow / backdrop-filter).
// - Zero ctx.shadowBlur in rAF loops, zero detached 2nd-monitor window references, live draw-time watchdog.

var welcomeAnimStyle = 'auto';        // auto | bokeh | confetti | aurora | coquette | y2k | film | spotlight | receipt-live | none
var welcomeFloatSample = true;        // animate the sample photo strip on Branded Card
var welcomeCornerSample = false;      // optional floating sample strip in bottom-right corner for Live Camera / Poster
var lookUpCueOn = true;               // animated upward arrows pointing to the camera right before shutter
var readyIntroOn = true;              // show animated "ARE YOU READY?" splash + pulsing "Tap to start" before 1st shot
var readyIntroStyle = 'pop';          // pop | curtain | minimal
var resultAnimStyle = 'auto';         // auto | receipt-feed | studio-slide | polaroid | flash-confetti | none
var printThankYouOn = true;           // stylized "Printing · Thank you!" visual beat when printing starts
var welcomeSampleFloatUrl = '';       // standalone lightweight JPEG data URL of the sample strip for floating overlay
var _pbAttractHosts = {};             // active canvas particle engines keyed by host id ('main' | 'pv' | 'guest')
var _pbRevealTimers = [];
var _pbReadyTimers = [];
var _pbPrintBeatTimer = null;
var _pbGuestPrintBeatTimer = null;
var _pbConfettiCanvases = [];         // tracks active confetti canvases so every rAF + VRAM buffer is cleaned up

// ---- Performance tiers: 'ultra-lite' (2-3 GB iPads / <=2 GB tablets), 'lite' (tablets / <=4 GB), 'full' (laptops) ----
var _pbPerfTier = '';
var _pbAnimKilled = false;
function pbPerfTier() {
  if (_pbPerfTier) return _pbPerfTier;
  var lowIos = false, isMob = false, mem = 8, cores = 8;
  try { if (typeof isLowRamIos === 'function' && isLowRamIos()) lowIos = true; } catch (e) { }
  try { if (typeof IS_IOS_APP !== 'undefined' && IS_IOS_APP) isMob = true; } catch (e) { }
  try { if (typeof IS_ANDROID_APP !== 'undefined' && IS_ANDROID_APP) isMob = true; } catch (e) { }
  try { var m = Number(navigator.deviceMemory); if (m > 0) mem = m; } catch (e) { }
  try { var c = Number(navigator.hardwareConcurrency); if (c > 0) cores = c; } catch (e) { }
  if (lowIos || mem <= 2) _pbPerfTier = 'ultra-lite';
  else if (isMob || mem <= 4 || cores <= 4) _pbPerfTier = 'lite';
  else _pbPerfTier = 'full';
  return _pbPerfTier;
}

function pbReleaseAnimCanvas(cv) {
  if (!cv) return;
  try {
    if (typeof pbReleaseCanvas === 'function') pbReleaseCanvas(cv);
    else { cv.width = 0; cv.height = 0; }
  } catch (e) {
    try { cv.width = 0; cv.height = 0; } catch (e2) { }
  }
}

function pbReducedMotion() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
}

function pbValidWelcomeAnim(v) {
  var list = ['auto', 'bokeh', 'confetti', 'aurora', 'coquette', 'y2k', 'film', 'spotlight', 'receipt-live', 'none'];
  return list.indexOf(v) !== -1 ? v : 'auto';
}

function pbValidResultAnim(v) {
  var list = ['auto', 'receipt-feed', 'studio-slide', 'polaroid', 'flash-confetti', 'none'];
  return list.indexOf(v) !== -1 ? v : 'auto';
}

function pbValidReadyStyle(v) {
  var list = ['pop', 'curtain', 'minimal'];
  return list.indexOf(v) !== -1 ? v : 'pop';
}

function pbResolveWelcomeAnim() {
  var s = pbValidWelcomeAnim(welcomeAnimStyle);
  if (s !== 'auto') return s;
  try {
    if (typeof isReceiptLayoutNow === 'function' && isReceiptLayoutNow()) return 'receipt-live';
  } catch (e) { }
  var deco = typeof welcomeDecoStyle === 'string' ? welcomeDecoStyle : 'none';
  var pal = typeof welcomePalette === 'string' ? welcomePalette : 'charm-pink';
  if (deco === 'coquette-stitch') return 'coquette';
  if (deco === 'aurora-sparkles') return 'aurora';
  if (deco === 'pop-retro') return 'confetti';
  if (deco === 'scrapbook-doodle') return 'film';
  if (deco === 'theatre-curtains') return 'spotlight';
  if (pal === 'midnight-gold') return 'bokeh';
  if (pal === 'lilac' || pal === 'peach') return 'aurora';
  if (pal === 'sweet-berry') return 'coquette';
  if (pal === 'matcha') return 'film';
  return 'bokeh';
}

function pbResolveResultAnim() {
  var s = pbValidResultAnim(resultAnimStyle);
  if (s !== 'auto') return s;
  try {
    if (typeof isReceiptLayoutNow === 'function' && isReceiptLayoutNow()) return 'receipt-feed';
  } catch (e) { }
  return 'studio-slide';
}

function pbAnimPalette() {
  var pal = typeof welcomePalette === 'string' ? welcomePalette : 'charm-pink';
  var btn = (typeof welcomeBtnColor === 'string' && /^#[0-9a-f]{6}$/i.test(welcomeBtnColor)) ? welcomeBtnColor : '#F28DA0';
  var dark = false;
  try {
    var bg = typeof welcomeCardBg === 'string' ? welcomeCardBg : '#ffffff';
    if (bg && bg !== 'glass' && typeof lumOf === 'function') dark = lumOf(bg) < 0.38;
  } catch (e) { }
  var sets = {
    'charm-pink':    ['#F6C978', '#F28DA0', '#FFD8E2', '#FFF4D6', '#E5989B'],
    'sweet-berry':   ['#F43F5E', '#FDA4AF', '#FDE68A', '#FFF1F2', '#FB7185'],
    'matcha':        ['#A3B18A', '#E9C46A', '#DAD7CD', '#F4F1DE', '#588157'],
    'midnight-gold': ['#F6D365', '#D4AF37', '#FFF3C4', '#EAB308', '#FDE68A'],
    'lilac':         ['#C084FC', '#F0ABFC', '#DDD6FE', '#FDE68A', '#A855F7'],
    'peach':         ['#FB923C', '#FDBA74', '#FDA4AF', '#FEF08A', '#F97316'],
    'monochrome':    ['#F6D365', '#E5E7EB', '#FFFFFF', '#D1D5DB', btn]
  };
  var colors = sets[pal] || sets['charm-pink'];
  return { colors: colors, accent: btn, isDark: dark || pal === 'midnight-gold' };
}

function pbHexRgba(hex, a) {
  var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
  if (!m) return 'rgba(246,201,120,' + a + ')';
  return 'rgba(' + parseInt(m[1], 16) + ',' + parseInt(m[2], 16) + ',' + parseInt(m[3], 16) + ',' + a + ')';
}

// ---- Offscreen bokeh orb cache (always created on main `document` — never pins detached guestWin DOMs; capped to 12) ----
var _pbBokehSprites = {};
var _pbBokehKeys = [];
function pbClearBokehSprites() {
  for (var i = 0; i < _pbBokehKeys.length; i++) {
    pbReleaseAnimCanvas(_pbBokehSprites[_pbBokehKeys[i]]);
  }
  _pbBokehSprites = {};
  _pbBokehKeys = [];
}

function pbGetBokehSprite(color, soft) {
  var key = color + '|' + (soft ? 's' : 'c');
  if (_pbBokehSprites[key]) return _pbBokehSprites[key];
  try {
    if (_pbBokehKeys.length >= 12) {
      var oldKey = _pbBokehKeys.shift();
      pbReleaseAnimCanvas(_pbBokehSprites[oldKey]);
      delete _pbBokehSprites[oldKey];
    }
    var sz = pbPerfTier() === 'full' ? 72 : 48;
    var off = document.createElement('canvas');
    off.width = sz; off.height = sz;
    var g = off.getContext('2d');
    if (!g) return null;
    var cx = sz / 2, r = sz / 2;
    var gr = g.createRadialGradient(cx, cx, 0, cx, cx, r);
    if (soft) {
      gr.addColorStop(0, pbHexRgba(color, 0.72));
      gr.addColorStop(0.45, pbHexRgba(color, 0.36));
      gr.addColorStop(0.78, pbHexRgba(color, 0.10));
      gr.addColorStop(1, pbHexRgba(color, 0));
    } else {
      gr.addColorStop(0, pbHexRgba('#ffffff', 0.85));
      gr.addColorStop(0.32, pbHexRgba(color, 0.58));
      gr.addColorStop(0.74, pbHexRgba(color, 0.24));
      gr.addColorStop(0.88, pbHexRgba(color, 0.38));
      gr.addColorStop(1, pbHexRgba(color, 0));
    }
    g.fillStyle = gr;
    g.beginPath(); g.arc(cx, cx, r, 0, Math.PI * 2); g.fill();
    _pbBokehSprites[key] = off;
    _pbBokehKeys.push(key);
    return off;
  } catch (e) { return null; }
}

function pbSeedParticles(style, W, H, small) {
  var tier = pbPerfTier();
  var ultra = tier === 'ultra-lite';
  var lite = !!small || tier !== 'full';
  var pal = pbAnimPalette();
  var cols = pal.colors;
  var items = [];
  var i, n;
  if (style === 'bokeh') {
    n = ultra ? 12 : (lite ? 16 : 26);
    for (i = 0; i < n; i++) {
      var depth = i < n * 0.35 ? 0 : (i < n * 0.75 ? 1 : 2);
      var baseR = depth === 0 ? (0.065 + Math.random() * 0.06) : (depth === 1 ? (0.028 + Math.random() * 0.034) : (0.010 + Math.random() * 0.015));
      items.push({
        x: Math.random(), y: Math.random(),
        r: baseR,
        vy: -(0.008 + depth * 0.009 + Math.random() * 0.008),
        vx: (Math.random() - 0.5) * 0.012,
        ph: Math.random() * Math.PI * 2,
        sp: 0.6 + Math.random() * 1.1,
        alpha: depth === 0 ? 0.34 : (depth === 1 ? 0.52 : 0.78),
        soft: depth !== 2,
        color: cols[i % cols.length]
      });
    }
  } else if (style === 'confetti') {
    var bn = ultra ? 4 : (lite ? 5 : 8);
    var balloonCols = ['#FF6B8B', '#FBBF24', '#60A5FA', '#A78BFA', '#34D399', '#FB923C', cols[0], cols[1]];
    for (i = 0; i < bn; i++) {
      items.push({
        kind: 'balloon',
        x: 0.06 + (i / bn) * 0.88 + (Math.random() - 0.5) * 0.06,
        y: Math.random() * 1.25,
        r: 0.032 + Math.random() * 0.022,
        vy: -(0.032 + Math.random() * 0.022),
        ph: Math.random() * Math.PI * 2,
        sway: 0.012 + Math.random() * 0.014,
        color: balloonCols[i % balloonCols.length]
      });
    }
    var cn = ultra ? 12 : (lite ? 16 : 26);
    for (i = 0; i < cn; i++) {
      items.push({
        kind: 'piece',
        x: Math.random(), y: Math.random(),
        w: 0.009 + Math.random() * 0.009,
        h: 0.005 + Math.random() * 0.007,
        vy: 0.045 + Math.random() * 0.055,
        vx: (Math.random() - 0.5) * 0.025,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 4.5,
        flip: Math.random() * Math.PI * 2,
        vflip: 2.2 + Math.random() * 3.8,
        shape: i % 3,
        color: balloonCols[i % balloonCols.length]
      });
    }
  } else if (style === 'aurora') {
    n = ultra ? 10 : (lite ? 14 : 24);
    for (i = 0; i < n; i++) {
      items.push({
        x: Math.random(), y: Math.random(),
        r: 0.006 + Math.random() * 0.012,
        ph: Math.random() * Math.PI * 2,
        sp: 1.4 + Math.random() * 2.2,
        vy: -(0.005 + Math.random() * 0.008),
        color: i % 3 === 0 ? '#FFFFFF' : cols[i % cols.length]
      });
    }
  } else if (style === 'coquette') {
    var bows = ultra ? 4 : (lite ? 5 : 8);
    var cqCols = ['#F472B6', '#FBCFE8', '#FDA4AF', '#FFF1F2', cols[1] || '#F28DA0'];
    for (i = 0; i < bows; i++) {
      items.push({
        kind: 'bow',
        x: 0.06 + Math.random() * 0.88,
        y: Math.random(),
        s: 0.024 + Math.random() * 0.016,
        vy: 0.014 + Math.random() * 0.014,
        ph: Math.random() * Math.PI * 2,
        rot: (Math.random() - 0.5) * 0.45,
        color: cqCols[i % cqCols.length]
      });
    }
    var pearls = ultra ? 10 : (lite ? 14 : 22);
    for (i = 0; i < pearls; i++) {
      items.push({
        kind: i % 3 === 0 ? 'heart' : 'pearl',
        x: Math.random(), y: Math.random(),
        r: 0.006 + Math.random() * 0.009,
        vy: -(0.012 + Math.random() * 0.016),
        ph: Math.random() * Math.PI * 2,
        color: cqCols[i % cqCols.length]
      });
    }
  } else if (style === 'y2k') {
    n = ultra ? 10 : (lite ? 14 : 22);
    var yCols = ['#FFFFFF', '#E0F2FE', '#F0ABFC', '#A5F3FC', '#FDE68A'];
    for (i = 0; i < n; i++) {
      items.push({
        kind: i % 4 === 0 ? 'ring' : 'star',
        x: Math.random(), y: Math.random(),
        r: 0.010 + Math.random() * 0.022,
        ph: Math.random() * Math.PI * 2,
        sp: 1.5 + Math.random() * 2.4,
        vy: -(0.006 + Math.random() * 0.010),
        color: yCols[i % yCols.length]
      });
    }
  } else if (style === 'film') {
    n = ultra ? 12 : (lite ? 18 : 30);
    for (i = 0; i < n; i++) {
      items.push({
        kind: i % 7 === 0 ? 'scratch' : 'dust',
        x: Math.random(), y: Math.random(),
        r: 0.002 + Math.random() * 0.005,
        vy: -(0.006 + Math.random() * 0.012),
        vx: (Math.random() - 0.5) * 0.008,
        ph: Math.random() * Math.PI * 2,
        alpha: 0.22 + Math.random() * 0.36
      });
    }
  } else if (style === 'spotlight') {
    n = ultra ? 12 : (lite ? 18 : 30);
    for (i = 0; i < n; i++) {
      items.push({
        kind: i < 4 ? 'flash' : 'dust',
        x: Math.random(), y: Math.random(),
        r: i < 4 ? (0.045 + Math.random() * 0.05) : (0.003 + Math.random() * 0.006),
        vy: -(0.007 + Math.random() * 0.012),
        ph: Math.random() * Math.PI * 2,
        sp: i < 4 ? (0.35 + Math.random() * 0.45) : (1.1 + Math.random() * 1.8),
        color: i % 2 === 0 ? '#FFF7D6' : '#F6C978'
      });
    }
  } else if (style === 'receipt-live') {
    var rn = ultra ? 3 : (lite ? 4 : 6);
    for (i = 0; i < rn; i++) {
      var side = i % 2 === 0 ? (0.04 + Math.random() * 0.14) : (0.82 + Math.random() * 0.14);
      items.push({
        kind: 'mini-rc',
        x: side,
        y: (i / rn) + Math.random() * 0.15,
        w: 0.055 + Math.random() * 0.025,
        vy: 0.022 + Math.random() * 0.016,
        rot: (Math.random() - 0.5) * 0.24,
        ph: Math.random() * Math.PI * 2
      });
    }
  }
  return items;
}

function pbDraw4Star(ctx, x, y, r, color, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  var inner = r * 0.24;
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + inner * 0.4, y - inner * 0.4, x + r, y);
  ctx.quadraticCurveTo(x + inner * 0.4, y + inner * 0.4, x, y + r);
  ctx.quadraticCurveTo(x - inner * 0.4, y + inner * 0.4, x - r, y);
  ctx.quadraticCurveTo(x - inner * 0.4, y - inner * 0.4, x, y - r);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function pbDrawBow(ctx, x, y, s, rot, color, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = Math.max(1, s * 0.07);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-s * 0.9, -s * 0.72, -s * 1.15, s * 0.42, 0, s * 0.12);
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(s * 0.9, -s * 0.72, s * 1.15, s * 0.42, 0, s * 0.12);
  ctx.fill(); ctx.stroke();
  ctx.lineWidth = Math.max(1.5, s * 0.16);
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-s * 0.08, s * 0.1); ctx.quadraticCurveTo(-s * 0.42, s * 0.65, -s * 0.56, s * 1.05);
  ctx.moveTo(s * 0.08, s * 0.1); ctx.quadraticCurveTo(s * 0.42, s * 0.65, s * 0.56, s * 1.05);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, s * 0.04, s * 0.20, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(0, s * 0.04, s * 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function pbDrawHeart(ctx, x, y, r, color, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, r * 0.4);
  ctx.bezierCurveTo(-r * 1.1, -r * 0.5, -r * 0.6, -r * 1.35, 0, -r * 0.45);
  ctx.bezierCurveTo(r * 0.6, -r * 1.35, r * 1.1, -r * 0.5, 0, r * 0.4);
  ctx.fill();
  ctx.restore();
}

// Flat offset drop shadow (zero ctx.shadowBlur — avoids expensive Gaussian blur every frame on mobile GPUs)
function pbDrawMiniReceipt(ctx, x, y, w, rot, alpha) {
  var h = w * 2.15;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.globalAlpha = alpha * 0.42;
  ctx.fillStyle = '#000000';
  ctx.fillRect(-w / 2 + 2, -h / 2 + 3, w, h - 2);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath();
  ctx.moveTo(-w / 2, -h / 2);
  ctx.lineTo(w / 2, -h / 2);
  ctx.lineTo(w / 2, h / 2 - 4);
  var teeth = 7, tw = w / teeth;
  for (var t = teeth; t >= 0; t--) {
    ctx.lineTo(-w / 2 + t * tw, h / 2 - (t % 2 === 0 ? 4 : 0));
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(28,26,30,0.72)';
  ctx.fillRect(-w * 0.36, -h * 0.36, w * 0.72, h * 0.24);
  ctx.fillRect(-w * 0.36, -h * 0.06, w * 0.72, h * 0.24);
  for (var b = 0; b < 9; b++) {
    ctx.fillRect(-w * 0.34 + b * (w * 0.075), h * 0.26, (b % 2 === 0 ? 2 : 1), h * 0.12);
  }
  ctx.restore();
}

function pbRenderAttractFrame(host, now) {
  var cv = host.canvas;
  if (!cv) return;
  var ctx = host.ctx;
  if (!ctx) return;
  var W = cv.width, H = cv.height;
  if (!W || !H) return;
  var minD = Math.min(W, H);
  var dt = Math.min(0.06, Math.max(0.008, (now - (host.lastT || now)) / 1000));
  host.lastT = now;
  var t = now * 0.001;
  var style = host.style;
  var items = host.items || [];
  var pal = host.pal || pbAnimPalette();

  ctx.clearRect(0, 0, W, H);

  if (style === 'bokeh') {
    for (var i = 0; i < items.length; i++) {
      var p = items[i];
      p.y += p.vy * dt;
      p.x += (p.vx + Math.sin(t * p.sp + p.ph) * 0.008) * dt;
      if (p.y < -0.15) { p.y = 1.15; p.x = Math.random(); }
      if (p.x < -0.15) p.x = 1.15;
      if (p.x > 1.15) p.x = -0.15;
      var pulse = 0.55 + 0.45 * Math.sin(t * p.sp + p.ph);
      var rad = p.r * minD;
      var sp = pbGetBokehSprite(p.color, p.soft);
      if (sp) {
        ctx.globalAlpha = p.alpha * pulse;
        ctx.drawImage(sp, p.x * W - rad, p.y * H - rad, rad * 2, rad * 2);
      }
    }
    ctx.globalAlpha = 1;
  } else if (style === 'confetti') {
    for (var c = 0; c < items.length; c++) {
      var it = items[c];
      if (it.kind === 'balloon') {
        it.y += it.vy * dt;
        if (it.y < -0.22) { it.y = 1.22; it.x = 0.06 + Math.random() * 0.88; }
        var bx = (it.x + Math.sin(t * 1.1 + it.ph) * it.sway) * W;
        var by = it.y * H;
        var br = it.r * minD;
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = Math.max(1, br * 0.05);
        ctx.beginPath();
        ctx.moveTo(bx, by + br * 1.18);
        ctx.quadraticCurveTo(bx + Math.sin(t * 2 + it.ph) * br * 0.35, by + br * 1.85, bx, by + br * 2.45);
        ctx.stroke();
        ctx.fillStyle = it.color;
        ctx.beginPath();
        ctx.ellipse(bx, by, br * 0.88, br * 1.12, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath();
        ctx.ellipse(bx - br * 0.28, by - br * 0.36, br * 0.16, br * 0.34, -0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        it.y += it.vy * dt;
        it.x += (it.vx + Math.sin(t * 2.1 + it.flip) * 0.015) * dt;
        it.rot += it.vrot * dt;
        it.flip += it.vflip * dt;
        if (it.y > 1.08) { it.y = -0.06; it.x = Math.random(); }
        ctx.save();
        ctx.translate(it.x * W, it.y * H);
        ctx.rotate(it.rot);
        ctx.scale(Math.max(0.15, Math.abs(Math.cos(it.flip))), 1);
        ctx.globalAlpha = 0.72;
        ctx.fillStyle = it.color;
        var cw = it.w * minD, ch = it.h * minD;
        if (it.shape === 0) {
          ctx.fillRect(-cw / 2, -ch / 2, cw, ch);
        } else if (it.shape === 1) {
          ctx.beginPath(); ctx.arc(0, 0, cw * 0.38, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.beginPath(); ctx.moveTo(0, -cw * 0.5); ctx.lineTo(cw * 0.45, cw * 0.4); ctx.lineTo(-cw * 0.45, cw * 0.4); ctx.closePath(); ctx.fill();
        }
        ctx.restore();
      }
    }
  } else if (style === 'aurora') {
    for (var w = 0; w < 2; w++) {
      var yBase = w === 0 ? H * 0.16 : H * 0.84;
      var grad = ctx.createLinearGradient(0, yBase - H * 0.18, W, yBase + H * 0.18);
      grad.addColorStop(0, pbHexRgba(pal.colors[w % pal.colors.length], 0));
      grad.addColorStop(0.28, pbHexRgba(pal.colors[w % pal.colors.length], 0.24));
      grad.addColorStop(0.68, pbHexRgba(pal.colors[(w + 1) % pal.colors.length], 0.22));
      grad.addColorStop(1, pbHexRgba(pal.colors[(w + 2) % pal.colors.length], 0));
      ctx.save();
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, w === 0 ? 0 : H);
      for (var sx = 0; sx <= 8; sx++) {
        var fx = sx / 8;
        var wy = yBase + Math.sin(fx * 4.2 + t * (0.65 + w * 0.2) + w * 2.1) * H * 0.08;
        ctx.lineTo(fx * W, wy);
      }
      ctx.lineTo(W, w === 0 ? 0 : H);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    for (var a = 0; a < items.length; a++) {
      var st = items[a];
      st.y += st.vy * dt;
      if (st.y < -0.05) { st.y = 1.05; st.x = Math.random(); }
      var tw = Math.pow(0.5 + 0.5 * Math.sin(t * st.sp + st.ph), 2);
      pbDraw4Star(ctx, st.x * W, st.y * H, st.r * minD * (0.65 + 0.55 * tw), st.color, 0.25 + 0.7 * tw);
    }
  } else if (style === 'coquette') {
    for (var q = 0; q < items.length; q++) {
      var cq = items[q];
      if (cq.kind === 'bow') {
        cq.y += cq.vy * dt;
        if (cq.y > 1.12) { cq.y = -0.10; cq.x = 0.06 + Math.random() * 0.88; }
        var qx = (cq.x + Math.sin(t * 1.1 + cq.ph) * 0.018) * W;
        pbDrawBow(ctx, qx, cq.y * H, cq.s * minD, cq.rot + Math.sin(t + cq.ph) * 0.14, cq.color, 0.68);
      } else if (cq.kind === 'heart') {
        cq.y += cq.vy * dt;
        if (cq.y < -0.08) { cq.y = 1.08; cq.x = Math.random(); }
        pbDrawHeart(ctx, (cq.x + Math.sin(t * 1.5 + cq.ph) * 0.012) * W, cq.y * H, cq.r * minD * 1.25, cq.color, 0.48 + 0.25 * Math.sin(t * 2 + cq.ph));
      } else {
        cq.y += cq.vy * dt;
        if (cq.y < -0.06) { cq.y = 1.06; cq.x = Math.random(); }
        var pr = cq.r * minD;
        var px = (cq.x + Math.sin(t * 1.2 + cq.ph) * 0.01) * W, py = cq.y * H;
        ctx.globalAlpha = 0.62;
        ctx.fillStyle = '#FFF8F9';
        ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath(); ctx.arc(px - pr * 0.3, py - pr * 0.3, pr * 0.32, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  } else if (style === 'y2k') {
    var sweep = ((t * 0.24) % 1.6) - 0.3;
    var swX = sweep * (W + H);
    var hGrad = ctx.createLinearGradient(swX - minD * 0.35, 0, swX + minD * 0.35, H);
    hGrad.addColorStop(0, 'rgba(255,255,255,0)');
    hGrad.addColorStop(0.28, 'rgba(125,211,252,0.16)');
    hGrad.addColorStop(0.50, 'rgba(240,171,252,0.22)');
    hGrad.addColorStop(0.72, 'rgba(254,240,138,0.16)');
    hGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hGrad;
    ctx.fillRect(0, 0, W, H);
    for (var y = 0; y < items.length; y++) {
      var yk = items[y];
      yk.y += yk.vy * dt;
      if (yk.y < -0.06) { yk.y = 1.06; yk.x = Math.random(); }
      var yTw = Math.pow(0.5 + 0.5 * Math.sin(t * yk.sp + yk.ph), 2);
      if (yk.kind === 'ring') {
        ctx.save();
        ctx.globalAlpha = 0.28 + 0.32 * yTw;
        ctx.strokeStyle = yk.color;
        ctx.lineWidth = Math.max(1.2, minD * 0.0025);
        ctx.beginPath(); ctx.arc(yk.x * W, yk.y * H, yk.r * minD * 0.85, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      } else {
        pbDraw4Star(ctx, yk.x * W, yk.y * H, yk.r * minD * (0.6 + 0.65 * yTw), yk.color, 0.25 + 0.72 * yTw);
      }
    }
  } else if (style === 'film') {
    var lk1 = 0.14 + 0.10 * Math.sin(t * 0.55);
    var lk2 = 0.12 + 0.09 * Math.sin(t * 0.42 + 2.2);
    var g1 = ctx.createRadialGradient(0, H * 0.15, 0, 0, H * 0.15, minD * 0.75);
    g1.addColorStop(0, 'rgba(251,146,60,' + lk1.toFixed(3) + ')');
    g1.addColorStop(0.55, 'rgba(245,158,11,' + (lk1 * 0.35).toFixed(3) + ')');
    g1.addColorStop(1, 'rgba(245,158,11,0)');
    ctx.fillStyle = g1; ctx.fillRect(0, 0, W, H);
    var g2 = ctx.createRadialGradient(W, H * 0.86, 0, W, H * 0.86, minD * 0.68);
    g2.addColorStop(0, 'rgba(244,63,94,' + lk2.toFixed(3) + ')');
    g2.addColorStop(0.55, 'rgba(251,191,36,' + (lk2 * 0.35).toFixed(3) + ')');
    g2.addColorStop(1, 'rgba(251,191,36,0)');
    ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H);
    for (var f = 0; f < items.length; f++) {
      var fp = items[f];
      fp.y += fp.vy * dt; fp.x += fp.vx * dt;
      if (fp.y < -0.05) { fp.y = 1.05; fp.x = Math.random(); }
      if (fp.kind === 'scratch') {
        if (Math.sin(t * 4.5 + fp.ph) > 0.75) {
          ctx.strokeStyle = 'rgba(255,244,214,0.22)';
          ctx.lineWidth = 1;
          var sx = fp.x * W;
          ctx.beginPath(); ctx.moveTo(sx, fp.y * H); ctx.lineTo(sx + 1, fp.y * H + H * 0.14); ctx.stroke();
        }
      } else {
        ctx.globalAlpha = fp.alpha * (0.55 + 0.45 * Math.sin(t * 1.8 + fp.ph));
        ctx.fillStyle = '#FFF4D6';
        ctx.beginPath(); ctx.arc(fp.x * W, fp.y * H, fp.r * minD, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  } else if (style === 'spotlight') {
    for (var sl = 0; sl < 2; sl++) {
      var ox = sl === 0 ? W * 0.12 : W * 0.88;
      var sweepA = (sl === 0 ? 0.42 : Math.PI - 0.42) + Math.sin(t * (0.45 + sl * 0.12) + sl * 1.8) * 0.22;
      var len = Math.max(W, H) * 1.15;
      var spread = 0.24;
      var sGrad = ctx.createRadialGradient(ox, -H * 0.05, 10, ox, -H * 0.05, len);
      sGrad.addColorStop(0, 'rgba(255,243,196,0.22)');
      sGrad.addColorStop(0.55, 'rgba(246,201,120,0.08)');
      sGrad.addColorStop(1, 'rgba(246,201,120,0)');
      ctx.fillStyle = sGrad;
      ctx.beginPath();
      ctx.moveTo(ox, -H * 0.05);
      ctx.lineTo(ox + Math.cos(sweepA - spread) * len, Math.sin(sweepA - spread) * len);
      ctx.lineTo(ox + Math.cos(sweepA + spread) * len, Math.sin(sweepA + spread) * len);
      ctx.closePath();
      ctx.fill();
    }
    for (var sp2 = 0; sp2 < items.length; sp2++) {
      var gi = items[sp2];
      if (gi.kind === 'flash') {
        var fl = Math.sin(t * gi.sp + gi.ph);
        if (fl > 0.92) {
          var fi = (fl - 0.92) / 0.08;
          pbDraw4Star(ctx, gi.x * W, gi.y * H, gi.r * minD * (0.4 + 0.8 * fi), '#FFFFFF', fi * 0.72);
        }
      } else {
        gi.y += gi.vy * dt;
        if (gi.y < -0.05) { gi.y = 1.05; gi.x = Math.random(); }
        ctx.globalAlpha = 0.35 + 0.4 * Math.sin(t * gi.sp + gi.ph);
        ctx.fillStyle = gi.color;
        ctx.beginPath(); ctx.arc(gi.x * W, gi.y * H, gi.r * minD, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  } else if (style === 'receipt-live') {
    for (var ri = 0; ri < items.length; ri++) {
      var rp = items[ri];
      rp.y += rp.vy * dt;
      if (rp.y > 1.18) rp.y = -0.18;
      var rx = (rp.x + Math.sin(t * 0.9 + rp.ph) * 0.015) * W;
      pbDrawMiniReceipt(ctx, rx, rp.y * H, rp.w * minD, rp.rot + Math.sin(t * 0.7 + rp.ph) * 0.06, 0.34);
    }
  }
}

function pbStopAttractHost(id, dropHost) {
  var h = _pbAttractHosts[id];
  if (!h) return;
  if (h.raf) {
    try { (h.win || window).cancelAnimationFrame(h.raf); } catch (e) { }
    h.raf = 0;
  }
  if (h.canvas) {
    try { h.canvas.style.display = 'none'; } catch (e) { }
    // Immediately release GPU canvas backing store (critical for 2-3 GB iPad WebKit VRAM budget)
    pbReleaseAnimCanvas(h.canvas);
  }
  h.lastDraw = 0;
  if (dropHost) delete _pbAttractHosts[id];
}

function pbAttractActiveCount() {
  var n = 0;
  for (var k in _pbAttractHosts) {
    if (_pbAttractHosts[k] && _pbAttractHosts[k].raf) n++;
  }
  return n;
}

function pbAnyAttractRunning() {
  return pbAttractActiveCount() > 0;
}

function pbEnsureAttractHost(id, container, win, small) {
  if (!container) return null;
  var doc = container.ownerDocument || document;
  var h = _pbAttractHosts[id];
  if (h && h.container === container && h.canvas && h.canvas.parentNode === container) {
    return h;
  }
  pbStopAttractHost(id, true);
  var cv = container.querySelector('.pb-anim-canvas');
  if (!cv) {
    cv = doc.createElement('canvas');
    cv.className = 'pb-anim-canvas';
    cv.setAttribute('aria-hidden', 'true');
    container.appendChild(cv);
  }
  var ctx = null;
  try { ctx = cv.getContext('2d'); } catch (e) { }
  h = { id: id, container: container, doc: doc, win: win || window, canvas: cv, ctx: ctx, small: !!small, raf: 0, style: '', items: [], lastT: 0, lastDraw: 0, sig: '', pal: null };
  _pbAttractHosts[id] = h;
  return h;
}

function pbRunAttractHost(id, container, win, small, shouldRun) {
  var style = pbResolveWelcomeAnim();
  var tier = pbPerfTier();
  // On 2-3 GB iPads & Android tablets, skip Auto canvas particles while Live Camera mirror is active so the camera stays 30fps cool
  var liveCamSave = (tier !== 'full' && welcomeAnimStyle === 'auto' && typeof isLiveCamWelcomeShowing === 'function' && isLiveCamWelcomeShowing());
  var active = !!(shouldRun && container && style !== 'none' && !liveCamSave && !_pbAnimKilled && !pbReducedMotion() && !document.hidden);

  if (!active) {
    if (_pbAttractHosts[id]) pbStopAttractHost(id, id === 'guest');
    if (container && container.dataset && container.dataset.pbHasRcBadge) {
      try {
        var bOff = container.querySelector('.pb-rc-live-badge');
        if (bOff) bOff.style.display = 'none';
      } catch (e) { }
    }
    if (!pbAnyAttractRunning() && _pbBokehKeys.length) pbClearBokehSprites();
    return;
  }

  var h = pbEnsureAttractHost(id, container, win, small);
  if (!h) return;
  if (h.canvas) {
    h.canvas.style.display = 'block';
    h.canvas.dataset.anim = style;
  }
  // Optional thermal status pill on receipt-live mode
  try {
    var showBadge = style === 'receipt-live';
    if (showBadge || (container.dataset && container.dataset.pbHasRcBadge)) {
      var badge = container.querySelector('.pb-rc-live-badge');
      if (showBadge && !badge) {
        badge = (container.ownerDocument || document).createElement('div');
        badge.className = 'pb-rc-live-badge';
        badge.setAttribute('aria-hidden', 'true');
        badge.innerHTML = '<i></i><span>THERMAL READY</span>';
        container.appendChild(badge);
        if (container.dataset) container.dataset.pbHasRcBadge = '1';
      }
      if (badge) badge.style.display = showBadge ? 'inline-flex' : 'none';
    }
  } catch (e) { }

  var rectW = Math.max(120, container.clientWidth || 320);
  var rectH = Math.max(120, container.clientHeight || 240);
  var ultra = tier === 'ultra-lite';
  var lite = tier !== 'full' || small;
  // Soft ambient particles look identical stretched from a modest canvas and keep GPU RAM + fill-rate low across iPads & laptops.
  var maxSide = ultra ? 360 : (lite ? 480 : 640);
  var scl = Math.min(1, maxSide / Math.max(rectW, rectH));
  var cw = Math.max(80, Math.round(rectW * scl));
  var ch = Math.max(80, Math.round(rectH * scl));
  h.lite = lite;
  h.ultra = ultra;
  var palSig = (typeof welcomePalette === 'string' ? welcomePalette : '') + '|' + (typeof welcomeBtnColor === 'string' ? welcomeBtnColor : '');
  if (h.canvas.width !== cw || h.canvas.height !== ch) {
    h.canvas.width = cw;
    h.canvas.height = ch;
  }
  if (h.style !== style || h.sig !== palSig || !h.items.length) {
    h.style = style;
    h.sig = palSig;
    h.pal = pbAnimPalette();
    h.thinned = false;
    h.items = pbSeedParticles(style, cw, ch, small);
  }
  if (!h.raf) {
    h.lastT = performance.now();
    h.lastDraw = 0;
    h.pvVisTick = 0;
    var targetWin = h.win || window;
    var step = function (now) {
      h.raf = 0;
      if (targetWin.closed || !h.canvas || !h.canvas.parentNode || h.canvas.style.display === 'none' || document.hidden || _pbAnimKilled) {
        pbStopAttractHost(id, id === 'guest');
        return;
      }
      now = now || performance.now();
      // Yield CPU/GPU completely while a background GIF or GIF video is encoding so encoding never stutters.
      if (typeof window !== 'undefined' && window._pbGifBuildBusy > 0) {
        if (!h.lastDraw || now - h.lastDraw >= 220) {
          h.lastDraw = now;
          h.lastT = now;
        }
        try { h.raf = targetWin.requestAnimationFrame(step); } catch (e) { h.raf = 0; }
        return;
      }
      // Frame cap: 20 fps on 2-3 GB iPads, 24 fps on tablets or dual-monitor simultaneous hosts, 30 fps on single laptop host.
      // (h.raf is 0 inside step, so pbAttractActiveCount() > 0 means at least one other host is active concurrently.)
      var dualActive = !h.ultra && !h.lite && pbAttractActiveCount() > 0;
      var targetFps = h.ultra ? 20 : ((h.lite || dualActive) ? 24 : 30);
      var minGap = (1000 / targetFps) - 2;
      if (h.lastDraw && now - h.lastDraw < minGap) {
        try { h.raf = targetWin.requestAnimationFrame(step); } catch (e) { h.raf = 0; }
        return;
      }
      h.lastDraw = now;
      if (id === 'main' && typeof isMainWelcomeActive === 'function' && !isMainWelcomeActive()) {
        pbStopAttractHost(id, false);
        return;
      }
      if (id === 'pv') {
        var pvTabHidden = typeof tabSetup !== 'undefined' && tabSetup && tabSetup.classList.contains('hidden');
        var pvCardEl = h.pvCard || (h.pvCard = document.getElementById('welcomePvCard'));
        var pvCollapsed = !!(pvCardEl && pvCardEl.classList.contains('pv-collapsed'));
        if (pvTabHidden || pvCollapsed || !h.container) { pbStopAttractHost(id, false); return; }
        // Avoid forcing synchronous layout reflow on every rAF tick; check offsetParent periodically.
        h.pvVisTick = (h.pvVisTick || 0) + 1;
        if (h.pvVisTick >= 30) {
          h.pvVisTick = 0;
          if (h.container.offsetParent === null) { pbStopAttractHost(id, false); return; }
        }
      }
      if (id === 'guest' && (typeof localGuestOpen !== 'function' || !localGuestOpen())) {
        pbStopAttractHost(id, true);
        return;
      }
      // Draw-time watchdog (measures real CPU/canvas work, immune to tab switches / 20fps cap)
      var tDraw0 = performance.now();
      try { pbRenderAttractFrame(h, now); } catch (e) { }
      var drawMs = performance.now() - tDraw0;
      h.slowN = (h.slowN || 0) + (drawMs > 18 ? 1 : 0);
      h.frameN = (h.frameN || 0) + 1;
      if (h.frameN >= 36) {
        if (h.slowN >= 12) {
          if (!h.thinned) { h.thinned = true; h.items = h.items.slice(0, Math.max(4, Math.floor(h.items.length / 2))); }
          else { _pbAnimKilled = true; pbStopAttractHost(id, id === 'guest'); return; }
        }
        h.slowN = 0; h.frameN = 0;
      }
      try { h.raf = targetWin.requestAnimationFrame(step); } catch (e) { h.raf = 0; }
    };
    try { h.raf = targetWin.requestAnimationFrame(step); } catch (e) { h.raf = 0; }
  }
}

// ---- Floating Sample Photo Strip (Main Welcome, Setup Preview, 2nd Monitor Guest Screen) ----
function pbPlaceSampleFloat(container, opts) {
  if (!container) return;
  var doc = container.ownerDocument || document;
  var wrap = container.querySelector('.pb-sample-float');
  var show = !!(opts && opts.show && welcomeSampleFloatUrl && !pbReducedMotion());
  if (!show) {
    if (wrap) wrap.style.display = 'none';
    return;
  }
  if (!wrap) {
    wrap = doc.createElement('div');
    wrap.className = 'pb-sample-float';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML = '<div class="pb-sample-float-in"><img alt=""><i class="pb-sample-sheen"></i></div>';
    container.appendChild(wrap);
  }
  var img = wrap.querySelector('img');
  if (img && img.getAttribute('src') !== welcomeSampleFloatUrl) img.src = welcomeSampleFloatUrl;
  wrap.classList.toggle('is-corner', !!opts.corner);
  wrap.classList.toggle('is-land', !!opts.land);
  if (opts.corner) {
    wrap.style.left = '';
    wrap.style.top = '';
    wrap.style.width = '';
    wrap.style.height = '';
  } else if (opts.rect) {
    wrap.style.left = (opts.rect.x * 100).toFixed(3) + '%';
    wrap.style.top = (opts.rect.y * 100).toFixed(3) + '%';
    wrap.style.width = (opts.rect.w * 100).toFixed(3) + '%';
    wrap.style.height = (opts.rect.h * 100).toFixed(3) + '%';
  }
  wrap.style.display = 'block';
}

function pbCanFloatCardSample() {
  return !!(welcomeFloatSample && typeof attractMode !== 'undefined' && attractMode === 'card' && typeof welcomeSampleOn !== 'undefined' && welcomeSampleOn && !pbReducedMotion());
}

// Compact JPEG thumbnail for floating sample strip (~25-40 KB instead of ~1 MB full PNG)
function pbEncodeSampleFloatUrl(srcCanvas) {
  if (!srcCanvas || !srcCanvas.width || !srcCanvas.height) return '';
  try {
    var maxDim = pbPerfTier() === 'full' ? 420 : 320;
    var scl = Math.min(1, maxDim / Math.max(srcCanvas.width, srcCanvas.height));
    var w = Math.max(40, Math.round(srcCanvas.width * scl));
    var h = Math.max(40, Math.round(srcCanvas.height * scl));
    var tmp = document.createElement('canvas');
    tmp.width = w; tmp.height = h;
    var g = tmp.getContext('2d');
    if (g) {
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, w, h);
      g.drawImage(srcCanvas, 0, 0, w, h);
    }
    var url = tmp.toDataURL('image/jpeg', 0.84);
    pbReleaseAnimCanvas(tmp);
    return url;
  } catch (e) {
    try { return srcCanvas.toDataURL('image/jpeg', 0.8); } catch (e2) { return ''; }
  }
}

function syncBoothAttractAnimations() {
  try {
    var mainWel = document.getElementById('welcomeOverlay');
    var mainActive = !!(mainWel && mainWel.classList.contains('on') && typeof isMainWelcomeActive === 'function' && isMainWelcomeActive());
    pbRunAttractHost('main', mainWel, window, false, mainActive);

    var pvFrame = document.getElementById('welcomePvFrame');
    var pvCard = document.getElementById('welcomePvCard');
    // Check cheap non-layout flags BEFORE offsetParent so booth sessions never force synchronous layout reflow.
    var pvSetupOpen = (typeof tabSetup === 'undefined' || !tabSetup || !tabSetup.classList.contains('hidden'));
    var pvVisible = !!(pvSetupOpen && (typeof welcomeOn === 'undefined' || welcomeOn) && pvFrame && (!pvCard || !pvCard.classList.contains('pv-collapsed')) && pvFrame.offsetParent !== null);
    pbRunAttractHost('pv', pvFrame, window, true, pvVisible);

    // Floating sample strip sync
    var isDragging = typeof wpvDrag !== 'undefined' && !!wpvDrag;
    var cardFloat = pbCanFloatCardSample() && !!welcomeSampleRect && !!welcomeSampleFloatUrl;
    var cornerFloat = !!(welcomeCornerSample && typeof attractMode !== 'undefined' && attractMode !== 'card' && !!welcomeSampleFloatUrl);
    var isLand = !!(typeof welcomeGeo !== 'undefined' && welcomeGeo && welcomeGeo.land);
    pbPlaceSampleFloat(mainWel, {
      show: mainActive && (cardFloat || cornerFloat),
      corner: cornerFloat,
      rect: cardFloat ? welcomeSampleRect : null,
      land: isLand
    });
    pbPlaceSampleFloat(pvFrame, {
      show: pvVisible && !isDragging && (cardFloat || cornerFloat),
      corner: cornerFloat,
      rect: cardFloat ? welcomeSampleRect : null,
      land: isLand
    });

    // 2nd Monitor Guest Screen sync (drop host cleanly on close so closed windows are never retained in memory)
    if (typeof localGuestOpen === 'function' && localGuestOpen() && typeof G !== 'undefined' && G && G.d) {
      var gFrame = G.d.getElementById('frame');
      var gWel = !!(G.d.body && (G.d.body.classList.contains('wel-full') || G.d.body.classList.contains('wel')));
      pbRunAttractHost('guest', gFrame, guestWin, false, gWel);
      var gRect = (G._welCache && G._welCache.sampleRect) ? G._welCache.sampleRect : welcomeSampleRect;
      var gLand = (G._welCache && typeof G._welCache.land === 'boolean') ? G._welCache.land : isLand;
      pbPlaceSampleFloat(gFrame, {
        show: gWel && (cardFloat || cornerFloat),
        corner: cornerFloat,
        rect: cardFloat ? gRect : null,
        land: gLand
      });
    } else {
      pbStopAttractHost('guest', true);
      clearTimeout(_pbGuestPrintBeatTimer);
      _pbGuestPrintBeatTimer = null;
    }
  } catch (e) { }
}

// ---- Animated "ARE YOU READY?" Intro Splash & Tap-to-Start Beat ----
function pbClearReadySplash() {
  while (_pbReadyTimers.length) {
    try { clearTimeout(_pbReadyTimers.pop()); } catch (e) { }
  }
  try {
    var sp = document.getElementById('pbReadySplash');
    if (sp) {
      sp.classList.remove('on', 'leaving', 'is-curtain', 'is-go');
      sp.hidden = true;
    }
    var ro = document.getElementById('readyOverlay');
    if (ro) ro.classList.remove('pb-ready-pop', 'pb-ready-curtain', 'pb-ready-minimal');
    if (typeof guestCall === 'function') guestCall('readysplash', 'hide');
  } catch (e) { }
}

function pbReadyInkFor(col) {
  try {
    if (typeof lumOf === 'function' && lumOf(col) > 0.62) return '#1C1A1E';
  } catch (e) { }
  return '#FFFFFF';
}

function pbPlayReadySplash(opts) {
  pbClearReadySplash();
  var style = pbValidReadyStyle((opts && opts.style) || readyIntroStyle);
  var acc = (typeof welcomeBtnColor === 'string' && welcomeBtnColor) ? welcomeBtnColor : '#C93D27';
  var ink = pbReadyInkFor(acc);
  var ro = document.getElementById('readyOverlay');
  if (ro) {
    ro.classList.add('pb-ready-' + style);
    ro.style.setProperty('--pb-ready-accent', acc);
    ro.style.setProperty('--pb-ready-ink', ink);
  }
  if (style === 'minimal' || pbReducedMotion()) return;
  try {
    var sp = document.getElementById('pbReadySplash');
    if (!sp) return;
    var shots = (typeof shotsNeeded === 'function') ? shotsNeeded() : 4;
    var isRc = (typeof isReceiptLayoutNow === 'function') && isReceiptLayoutNow();
    var kick = sp.querySelector('.pb-rs-kicker');
    var title = sp.querySelector('.pb-rs-title');
    var sub = sp.querySelector('.pb-rs-sub');
    if (kick) kick.textContent = isRc ? 'RECEIPT PHOTOBOOTH' : (shots + (shots === 1 ? ' SHOT READY' : ' SHOTS READY'));
    if (title) title.textContent = 'ARE YOU READY?';
    if (sub) sub.textContent = 'Check your pose · Tap to start';
    sp.style.setProperty('--pb-ready-accent', acc);
    sp.style.setProperty('--pb-ready-ink', ink);
    sp.classList.remove('on', 'leaving', 'is-curtain', 'is-go');
    if (style === 'curtain') sp.classList.add('is-curtain');
    sp.hidden = false;
    void sp.offsetWidth;
    sp.classList.add('on');
    if (typeof guestCall === 'function') guestCall('readysplash', style, kick ? kick.textContent : '', acc);
    var holdMs = style === 'curtain' ? 620 : 580;
    _pbReadyTimers.push(setTimeout(function () {
      if (sp) sp.classList.add('leaving');
      if (typeof guestCall === 'function') guestCall('readysplash', 'leave');
    }, holdMs));
    _pbReadyTimers.push(setTimeout(function () {
      if (sp) { sp.classList.remove('on', 'leaving', 'is-curtain'); sp.hidden = true; }
      if (typeof guestCall === 'function') guestCall('readysplash', 'hide');
    }, holdMs + 360));
  } catch (e) { }
}

function pbPlayReadyGo() {
  try {
    pbClearReadySplash();
    if (typeof fxStartChime === 'function') { try { fxStartChime(); } catch (e) { } }
    if (pbReducedMotion() || readyIntroStyle === 'minimal') return;
    var sp = document.getElementById('pbReadySplash');
    if (!sp) return;
    var kick = sp.querySelector('.pb-rs-kicker');
    var title = sp.querySelector('.pb-rs-title');
    var sub = sp.querySelector('.pb-rs-sub');
    if (kick) kick.textContent = '1ST PHOTO';
    if (title) title.textContent = "LET'S GO!";
    if (sub) sub.textContent = 'Strike a pose!';
    var acc = (typeof welcomeBtnColor === 'string' && welcomeBtnColor) ? welcomeBtnColor : '#C93D27';
    sp.style.setProperty('--pb-ready-accent', acc);
    sp.style.setProperty('--pb-ready-ink', pbReadyInkFor(acc));
    sp.classList.remove('on', 'leaving', 'is-curtain', 'is-go');
    sp.hidden = false;
    void sp.offsetWidth;
    sp.classList.add('on', 'is-go');
    if (typeof guestCall === 'function') guestCall('readysplash', 'go', '1ST PHOTO', acc);
    _pbReadyTimers.push(setTimeout(function () {
      if (sp) sp.classList.add('leaving');
      if (typeof guestCall === 'function') guestCall('readysplash', 'leave');
    }, 260));
    _pbReadyTimers.push(setTimeout(function () {
      if (sp) { sp.classList.remove('on', 'leaving', 'is-go'); sp.hidden = true; }
      if (typeof guestCall === 'function') guestCall('readysplash', 'hide');
    }, 560));
  } catch (e) { }
}

// Live preview modal inside Setup so operators can preview the "ARE YOU READY?" animation in 1 tap
function pbPreviewReadyIntro() {
  try {
    var existing = document.getElementById('pbReadyDemoOv');
    if (existing) existing.remove();
    var style = pbValidReadyStyle(readyIntroStyle);
    var acc = (typeof welcomeBtnColor === 'string' && welcomeBtnColor) ? welcomeBtnColor : '#C93D27';
    var ink = pbReadyInkFor(acc);
    var ov = document.createElement('div');
    ov.id = 'pbReadyDemoOv';
    ov.className = 'pb-ready-demo-ov';
    ov.style.setProperty('--pb-ready-accent', acc);
    ov.style.setProperty('--pb-ready-ink', ink);
    ov.innerHTML =
      '<div class="pb-ready-demo-stage">' +
        '<div class="pb-ready-demo-cam"><span>Live camera mirror</span></div>' +
        '<div class="pb-ready-demo-ui pb-ready-' + style + '">' +
          '<p class="ready-title">ARE YOU READY?</p>' +
          '<p class="ready-sub">4 shots · 5,4,3,2,1,Pose</p>' +
          '<button type="button" class="pb-demo-tap-btn"><span class="pb-start-halo"></span><span class="pb-start-halo h2"></span><span class="pb-btn-sheen"></span>Tap to start</button>' +
        '</div>' +
        '<div class="pb-ready-splash' + (style !== 'minimal' ? ' on' : '') + (style === 'curtain' ? ' is-curtain' : '') + '"' + (style === 'minimal' ? ' hidden' : '') + '>' +
          '<div class="pb-rs-curtain-l"></div><div class="pb-rs-curtain-r"></div>' +
          '<div class="pb-rs-inner"><span class="pb-rs-kicker">4 SHOTS READY</span><strong class="pb-rs-title">ARE YOU READY?</strong><span class="pb-rs-sub">Check your pose · Tap to start</span></div>' +
        '</div>' +
      '</div>' +
      '<p class="pb-ready-demo-cap">Tap &ldquo;Tap to start&rdquo; to preview launch · tap outside to close</p>';
    document.body.appendChild(ov);
    var sp = ov.querySelector('.pb-ready-splash');
    var tapBtn = ov.querySelector('.pb-demo-tap-btn');
    var timers = [];
    if (style !== 'minimal' && sp) {
      var hold = style === 'curtain' ? 620 : 580;
      timers.push(setTimeout(function () { sp.classList.add('leaving'); }, hold));
      timers.push(setTimeout(function () { sp.classList.remove('on', 'leaving', 'is-curtain'); sp.hidden = true; }, hold + 360));
    }
    timers.push(setTimeout(function () { if (ov.parentNode) ov.remove(); }, 5500));
    var closeAll = function () {
      while (timers.length) clearTimeout(timers.pop());
      if (ov.parentNode) ov.remove();
    };
    if (tapBtn) {
      tapBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        while (timers.length) clearTimeout(timers.pop());
        if (typeof fxStartChime === 'function') { try { fxStartChime(); } catch (e2) { } }
        if (sp && style !== 'minimal') {
          var k = sp.querySelector('.pb-rs-kicker');
          var t = sp.querySelector('.pb-rs-title');
          var s = sp.querySelector('.pb-rs-sub');
          if (k) k.textContent = '1ST PHOTO';
          if (t) t.textContent = "LET'S GO!";
          if (s) s.textContent = '3 · 2 · 1 · Pose!';
          sp.classList.remove('on', 'leaving', 'is-curtain', 'is-go');
          sp.hidden = false;
          void sp.offsetWidth;
          sp.classList.add('on', 'is-go');
          timers.push(setTimeout(function () { sp.classList.add('leaving'); }, 320));
          timers.push(setTimeout(closeAll, 720));
        } else {
          closeAll();
        }
      });
    }
    ov.addEventListener('click', closeAll);
  } catch (e) { }
}

// ---- Animated "Look Up ▲▲" Camera Cue ----
function pbShowLookUpCue() {
  if (!lookUpCueOn) return;
  try {
    var el = document.getElementById('pbLookUpCue');
    if (el) {
      el.classList.remove('on');
      void el.offsetWidth;
      el.classList.add('on');
    }
    if (typeof guestCall === 'function') guestCall('lookup', true);
  } catch (e) { }
}

function pbHideLookUpCue() {
  try {
    var el = document.getElementById('pbLookUpCue');
    if (el) el.classList.remove('on');
    if (typeof guestCall === 'function') guestCall('lookup', false);
  } catch (e) { }
}

// ---- Celebratory Confetti Burst (deduplicated rAF + immediate VRAM release on finish) ----
function pbStopConfettiCanvas(cv) {
  if (!cv) return;
  if (cv._pbConfRaf) {
    try { (cv._pbConfWin || window).cancelAnimationFrame(cv._pbConfRaf); } catch (e) { }
    cv._pbConfRaf = 0;
  }
  cv._pbConfWin = null;
  try { cv.style.display = 'none'; } catch (e) { }
  pbReleaseAnimCanvas(cv);
  var idx = _pbConfettiCanvases.indexOf(cv);
  if (idx !== -1) _pbConfettiCanvases.splice(idx, 1);
}

function pbStopAllConfetti() {
  while (_pbConfettiCanvases.length) {
    pbStopConfettiCanvas(_pbConfettiCanvases.pop());
  }
}

function pbBurstConfetti(container, win) {
  if (!container || pbReducedMotion()) return;
  try {
    var doc = container.ownerDocument || document;
    var cv = container.querySelector('.pb-confetti-cv');
    if (!cv) {
      cv = doc.createElement('canvas');
      cv.className = 'pb-confetti-cv';
      cv.setAttribute('aria-hidden', 'true');
      container.appendChild(cv);
    }
    pbStopConfettiCanvas(cv);
    var tier = pbPerfTier();
    var maxC = tier === 'ultra-lite' ? 360 : (tier === 'lite' ? 480 : 640);
    var cs = Math.min(1, maxC / Math.max(container.clientWidth || 640, container.clientHeight || 480));
    var W = Math.max(200, Math.round((container.clientWidth || 640) * cs));
    var H = Math.max(200, Math.round((container.clientHeight || 480) * cs));
    cv.width = W; cv.height = H;
    cv.style.display = 'block';
    var ctx = cv.getContext('2d');
    if (!ctx) { pbReleaseAnimCanvas(cv); return; }
    var pal = pbAnimPalette().colors.concat(['#FF6B8B', '#FBBF24', '#60A5FA', '#34D399', '#FFFFFF']);
    var parts = [];
    var burstN = tier === 'ultra-lite' ? 16 : (tier === 'lite' ? 22 : 38);
    for (var i = 0; i < burstN; i++) {
      var left = i % 2 === 0;
      var ang = left ? (-0.25 - Math.random() * 0.9) : (Math.PI + 0.25 + Math.random() * 0.9);
      var spd = (0.45 + Math.random() * 0.65) * Math.min(W, H);
      parts.push({
        x: left ? W * 0.08 : W * 0.92,
        y: H * 0.22 + Math.random() * H * 0.16,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - Math.min(W, H) * 0.18,
        w: 6 + Math.random() * 6,
        h: 4 + Math.random() * 4,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 9,
        flip: Math.random() * Math.PI * 2,
        color: pal[i % pal.length]
      });
    }
    var t0 = performance.now(), lastT = t0;
    var targetWin = win || window;
    cv._pbConfWin = targetWin;
    if (_pbConfettiCanvases.indexOf(cv) === -1) _pbConfettiCanvases.push(cv);
    var loop = function (now) {
      cv._pbConfRaf = 0;
      if (targetWin.closed || !cv.parentNode) { pbStopConfettiCanvas(cv); return; }
      now = now || performance.now();
      var el = (now - t0) / 1000;
      if (el > 1.45) {
        pbStopConfettiCanvas(cv);
        return;
      }
      var dt = Math.min(0.05, Math.max(0.008, (now - lastT) / 1000));
      lastT = now;
      ctx.clearRect(0, 0, W, H);
      var fade = el > 0.95 ? Math.max(0, 1 - (el - 0.95) / 0.5) : 1;
      for (var k = 0; k < parts.length; k++) {
        var p = parts[k];
        p.vy += Math.min(W, H) * 1.15 * dt;
        p.vx *= 0.985;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;
        p.flip += 7 * dt;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(Math.max(0.2, Math.abs(Math.cos(p.flip))), 1);
        ctx.globalAlpha = fade * 0.92;
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      try { cv._pbConfRaf = targetWin.requestAnimationFrame(loop); } catch (e) { pbStopConfettiCanvas(cv); }
    };
    try { cv._pbConfRaf = targetWin.requestAnimationFrame(loop); } catch (e) { pbStopConfettiCanvas(cv); }
  } catch (e) { }
}

// ---- Result Photo Reveal (Receipt Thermal Printer Feed-Out + Normal Photobooth Transitions) ----
function pbClearResultAnimations() {
  while (_pbRevealTimers.length) {
    try { clearTimeout(_pbRevealTimers.pop()); } catch (e) { }
  }
  pbStopAllConfetti();
  try {
    var sf = document.getElementById('stageFrame');
    if (sf) sf.classList.remove('pb-anim-receipt-feed', 'pb-anim-studio-slide', 'pb-anim-polaroid', 'pb-anim-flash-confetti', 'pb-receipt-done');
    var slot = document.getElementById('pbReceiptSlot');
    if (slot) slot.classList.remove('on', 'retract');
    var sheen = document.getElementById('pbPrintSheen');
    if (sheen) sheen.classList.remove('on', 'is-develop', 'is-flash');
    var qov = document.getElementById('qrPopOv');
    if (qov) qov.classList.remove('pb-anim-receipt-feed', 'pb-anim-studio-slide', 'pb-anim-polaroid', 'pb-anim-flash-confetti', 'pb-receipt-done');
    var qSlot = document.getElementById('pbQrReceiptSlot');
    if (qSlot) qSlot.classList.remove('on', 'retract');
    if (typeof localGuestOpen === 'function' && localGuestOpen() && typeof G !== 'undefined' && G && G.d) {
      var gf = G.d.getElementById('frame');
      if (gf) gf.classList.remove('pb-anim-receipt-feed', 'pb-anim-studio-slide', 'pb-anim-polaroid', 'pb-anim-flash-confetti', 'pb-receipt-done');
      var gSlot = G.d.getElementById('gReceiptSlot');
      if (gSlot) gSlot.classList.remove('on', 'retract');
      var gSheen = G.d.getElementById('gPrintSheen');
      if (gSheen) gSheen.classList.remove('on', 'is-develop', 'is-flash');
    }
  } catch (e) { }
}

function pbApplyRevealToTarget(frameEl, slotEl, sheenEl, style, win, withSound) {
  if (!frameEl || style === 'none' || pbReducedMotion()) return;
  var cls = 'pb-anim-' + style;
  frameEl.classList.remove('pb-anim-receipt-feed', 'pb-anim-studio-slide', 'pb-anim-polaroid', 'pb-anim-flash-confetti', 'pb-receipt-done');
  if (slotEl) slotEl.classList.remove('on', 'retract');
  if (sheenEl) sheenEl.classList.remove('on', 'is-develop', 'is-flash');
  void frameEl.offsetWidth;
  frameEl.classList.add(cls);
  if (style === 'receipt-feed') {
    if (slotEl) slotEl.classList.add('on');
    if (withSound && typeof fxReceiptFeed === 'function') {
      try { fxReceiptFeed(); } catch (e) { }
    }
    _pbRevealTimers.push(setTimeout(function () {
      if (slotEl) slotEl.classList.add('retract');
      frameEl.classList.add('pb-receipt-done');
    }, 1680));
    _pbRevealTimers.push(setTimeout(function () {
      if (slotEl) slotEl.classList.remove('on', 'retract');
      frameEl.classList.remove(cls, 'pb-receipt-done');
    }, 2250));
  } else if (style === 'studio-slide') {
    if (sheenEl) {
      sheenEl.classList.add('on');
      _pbRevealTimers.push(setTimeout(function () { sheenEl.classList.remove('on'); }, 1350));
    }
    _pbRevealTimers.push(setTimeout(function () { frameEl.classList.remove(cls); }, 1350));
  } else if (style === 'polaroid') {
    if (sheenEl) {
      sheenEl.classList.add('is-develop');
      _pbRevealTimers.push(setTimeout(function () { sheenEl.classList.remove('is-develop'); }, 1150));
    }
    _pbRevealTimers.push(setTimeout(function () { frameEl.classList.remove(cls); }, 1150));
  } else if (style === 'flash-confetti') {
    if (sheenEl) {
      sheenEl.classList.add('is-flash');
      _pbRevealTimers.push(setTimeout(function () { sheenEl.classList.remove('is-flash'); }, 550));
    }
    pbBurstConfetti(frameEl, win || window);
    _pbRevealTimers.push(setTimeout(function () { frameEl.classList.remove(cls); }, 1450));
  }
}

function pbPlayResultReveal(opts) {
  var style = (opts && opts.style) ? pbValidResultAnim(opts.style) : pbResolveResultAnim();
  if (style === 'none' || pbReducedMotion()) return;
  pbClearResultAnimations();
  var sf = document.getElementById('stageFrame');
  var slot = document.getElementById('pbReceiptSlot');
  var sheen = document.getElementById('pbPrintSheen');
  pbApplyRevealToTarget(sf, slot, sheen, style, window, !(opts && opts.silent));

  var qov = document.getElementById('qrPopOv');
  var qSlot = document.getElementById('pbQrReceiptSlot');
  if (qov && !qov.hidden) {
    pbApplyRevealToTarget(qov, qSlot, null, style, window, false);
  }
  if (typeof guestCall === 'function') guestCall('reveal', style);
}

// Live preview test button inside Setup -> Result & QR screen
function pbPreviewResultReveal() {
  var frame = document.getElementById('afterPvFrame');
  if (!frame) return;
  var style = pbResolveResultAnim();
  if (style === 'none') {
    if (typeof showToast === 'function') showToast('Result animation is set to Off — pick a style above to preview.', 2600);
    return;
  }
  var slot = frame.querySelector('.pb-receipt-slot');
  if (!slot) {
    slot = document.createElement('div');
    slot.className = 'pb-receipt-slot is-preview';
    slot.setAttribute('aria-hidden', 'true');
    slot.innerHTML = '<div class="pb-rs-lip"><i></i><span>THERMAL FEED</span></div>';
    frame.appendChild(slot);
  }
  var sheen = frame.querySelector('.pb-print-sheen');
  if (!sheen) {
    sheen = document.createElement('div');
    sheen.className = 'pb-print-sheen';
    sheen.setAttribute('aria-hidden', 'true');
    frame.appendChild(sheen);
  }
  pbApplyRevealToTarget(frame, slot, sheen, style, window, true);
}

// ---- Stylized "Printing · Thank You!" Beat ----
function pbShowPrintBeat(isRc, customSub) {
  if (!printThankYouOn || pbReducedMotion()) return;
  try {
    var beat = document.getElementById('pbPrintBeat');
    if (beat) {
      beat.classList.toggle('is-receipt', !!isRc);
      var tEl = beat.querySelector('.pb-pb-title');
      var sEl = beat.querySelector('.pb-pb-sub');
      if (tEl) tEl.textContent = 'Thank you!';
      if (sEl) sEl.textContent = customSub || (isRc ? 'Printing your receipt…' : 'Printing your photo…');
      var accent = (typeof welcomeBtnColor === 'string' && welcomeBtnColor) ? welcomeBtnColor : '#C93D27';
      beat.style.setProperty('--pb-beat-accent', accent);
      beat.hidden = false;
      beat.classList.remove('on');
      void beat.offsetWidth;
      beat.classList.add('on');
      clearTimeout(_pbPrintBeatTimer);
      _pbPrintBeatTimer = setTimeout(pbHidePrintBeat, 2900);
    }
    if (typeof guestCall === 'function') guestCall('printbeat', !!isRc, customSub || '');
  } catch (e) { }
}

function pbHidePrintBeat() {
  clearTimeout(_pbPrintBeatTimer);
  _pbPrintBeatTimer = null;
  try {
    var beat = document.getElementById('pbPrintBeat');
    if (beat) {
      beat.classList.remove('on');
      setTimeout(function () { if (beat && !beat.classList.contains('on')) beat.hidden = true; }, 260);
    }
    if (typeof guestCall === 'function') guestCall('printbeatEnd');
  } catch (e) { }
}

// ---- Setup UI Wiring for Animation Presets ----
function setWelcomeAnimStyleUI(val) {
  _pbAnimKilled = false;   // explicit operator selection resets any earlier watchdog stop
  welcomeAnimStyle = pbValidWelcomeAnim(val);
  var chips = document.getElementById('welcomeAnimChips');
  if (chips) {
    [].forEach.call(chips.querySelectorAll('.chip'), function (c) {
      c.classList.toggle('active', c.dataset.anim === welcomeAnimStyle);
    });
  }
  var hint = document.getElementById('welcomeAnimHint');
  if (hint) {
    var names = {
      'bokeh': 'Golden Bokeh', 'confetti': 'Balloons & Confetti', 'aurora': 'Liquid Aurora',
      'coquette': 'Coquette Bows', 'y2k': 'Y2K Chrome Holo', 'film': '35mm Film Leaks',
      'spotlight': 'Red Carpet Glam', 'receipt-live': 'Receipt Ticker', 'none': 'Off'
    };
    var resolved = pbResolveWelcomeAnim();
    var labels = {
      'auto': 'Auto (currently: ' + (names[resolved] || resolved) + ') — matches your active theme or Receipt Photobooth mode automatically.',
      'bokeh': 'Warm drifting gold & theme bokeh light orbs — ideal for weddings, galas, and year-end parties.',
      'confetti': 'Floating glossy party balloons and tumbling metallic confetti ribbons.',
      'aurora': 'Slow-breathing iridescent aurora waves with twinkling 4-point diamond stars.',
      'coquette': 'Delicate drifting satin bows, soft hearts, and shimmering pearls.',
      'y2k': 'Diagonal holographic rainbow foil sweep with popping chrome starbursts.',
      'film': 'Warm 35mm analog light-leak washes with drifting vintage film dust motes.',
      'spotlight': 'Sweeping luxury red-carpet spotlights with champagne stardust and soft flash glints.',
      'receipt-live': 'Floating mini receipt strips and a pulsing green THERMAL READY status badge.',
      'none': 'Static welcome screen with no ambient motion.'
    };
    hint.textContent = labels[welcomeAnimStyle] || labels.auto;
  }
  syncBoothAttractAnimations();
}

function setWelcomeFloatSampleUI(on) {
  welcomeFloatSample = !!on;
  var cb = document.getElementById('welcomeFloatSampleToggle');
  if (cb) cb.checked = welcomeFloatSample;
}

function setWelcomeCornerSampleUI(on) {
  welcomeCornerSample = !!on;
  var cb = document.getElementById('welcomeCornerSampleToggle');
  if (cb) cb.checked = welcomeCornerSample;
}

function setLookUpCueUI(on) {
  lookUpCueOn = !!on;
  var cb = document.getElementById('lookUpCueToggle');
  if (cb) cb.checked = lookUpCueOn;
}

function setReadyIntroUI(on) {
  readyIntroOn = !!on;
  var cb = document.getElementById('readyIntroToggle');
  if (cb) cb.checked = readyIntroOn;
  var opts = document.getElementById('readyIntroStyleRow');
  if (opts) opts.style.display = readyIntroOn ? '' : 'none';
}

function setReadyIntroStyleUI(val) {
  readyIntroStyle = pbValidReadyStyle(val);
  var chips = document.getElementById('readyIntroStyleChips');
  if (chips) {
    [].forEach.call(chips.querySelectorAll('.chip'), function (c) {
      c.classList.toggle('active', c.dataset.readyStyle === readyIntroStyle);
    });
  }
}

function setResultAnimStyleUI(val) {
  resultAnimStyle = pbValidResultAnim(val);
  var chips = document.getElementById('resultAnimChips');
  if (chips) {
    [].forEach.call(chips.querySelectorAll('.chip'), function (c) {
      c.classList.toggle('active', c.dataset.resAnim === resultAnimStyle);
    });
  }
  var hint = document.getElementById('resultAnimHint');
  if (hint) {
    var rNames = {
      'receipt-feed': 'Thermal Printer Feed', 'studio-slide': 'Studio Glossy Slide',
      'polaroid': 'Polaroid Develop', 'flash-confetti': 'Flash Pop & Confetti', 'none': 'Off'
    };
    var rResolved = pbResolveResultAnim();
    var labels = {
      'auto': 'Auto (currently: ' + (rNames[rResolved] || rResolved) + ') — plays a realistic Thermal Printer Feed for Receipt Photobooth layouts and a glossy Studio Slide for normal photo layouts.',
      'receipt-feed': 'Feeds the finished print smoothly out of a realistic dark thermal printer slot with stepper motion and serrated tear-off edge.',
      'studio-slide': 'Finished photo glides smoothly into view with a diagonal glossy sheen sweep.',
      'polaroid': 'Drops in with a gentle tilt and develops from bright white into vivid full color.',
      'flash-confetti': 'Crisp spring pop-in accompanied by a brief celebratory confetti shower.',
      'none': 'Displays the final result immediately without reveal motion.'
    };
    hint.textContent = labels[resultAnimStyle] || labels.auto;
  }
}

function setPrintThankYouUI(on) {
  printThankYouOn = !!on;
  var cb = document.getElementById('printThankYouToggle');
  if (cb) cb.checked = printThankYouOn;
}

function initBoothAnimationsUI() {
  var wChips = document.getElementById('welcomeAnimChips');
  if (wChips) {
    wChips.addEventListener('click', function (e) {
      var b = e.target.closest('[data-anim]'); if (!b) return;
      setWelcomeAnimStyleUI(b.dataset.anim);
      if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
    });
  }
  var floatCb = document.getElementById('welcomeFloatSampleToggle');
  if (floatCb) {
    floatCb.addEventListener('change', function () {
      setWelcomeFloatSampleUI(floatCb.checked);
      if (typeof scheduleWelcomeRender === 'function') scheduleWelcomeRender();
      if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
    });
  }
  var cornerCb = document.getElementById('welcomeCornerSampleToggle');
  if (cornerCb) {
    cornerCb.addEventListener('change', function () {
      setWelcomeCornerSampleUI(cornerCb.checked);
      if (typeof scheduleWelcomeRender === 'function') scheduleWelcomeRender();
      if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
    });
  }
  var lookCb = document.getElementById('lookUpCueToggle');
  if (lookCb) {
    lookCb.addEventListener('change', function () {
      setLookUpCueUI(lookCb.checked);
      if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
    });
  }
  var riCb = document.getElementById('readyIntroToggle');
  if (riCb) {
    riCb.addEventListener('change', function () {
      setReadyIntroUI(riCb.checked);
      if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
    });
  }
  var riChips = document.getElementById('readyIntroStyleChips');
  if (riChips) {
    riChips.addEventListener('click', function (e) {
      var b = e.target.closest('[data-ready-style]'); if (!b) return;
      setReadyIntroStyleUI(b.dataset.readyStyle);
      if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
    });
  }
  var riPvBtn = document.getElementById('readyIntroPreviewBtn');
  if (riPvBtn) {
    riPvBtn.addEventListener('click', function () { pbPreviewReadyIntro(); });
  }
  var rChips = document.getElementById('resultAnimChips');
  if (rChips) {
    rChips.addEventListener('click', function (e) {
      var b = e.target.closest('[data-res-anim]'); if (!b) return;
      setResultAnimStyleUI(b.dataset.resAnim);
      if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
    });
  }
  var pvBtn = document.getElementById('resultAnimPreviewBtn');
  if (pvBtn) {
    pvBtn.addEventListener('click', function () { pbPreviewResultReveal(); });
  }
  var tyCb = document.getElementById('printThankYouToggle');
  if (tyCb) {
    tyCb.addEventListener('change', function () {
      setPrintThankYouUI(tyCb.checked);
      if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
    });
  }
  var beatEl = document.getElementById('pbPrintBeat');
  if (beatEl) {
    beatEl.addEventListener('click', function (e) { e.stopPropagation(); pbHidePrintBeat(); });
  }
  document.addEventListener('visibilitychange', function () { syncBoothAttractAnimations(); });
  var _pbResizeT = 0;
  window.addEventListener('resize', function () {
    clearTimeout(_pbResizeT);
    _pbResizeT = setTimeout(syncBoothAttractAnimations, 250);
  });
  setWelcomeAnimStyleUI(welcomeAnimStyle);
  setWelcomeFloatSampleUI(welcomeFloatSample);
  setWelcomeCornerSampleUI(welcomeCornerSample);
  setLookUpCueUI(lookUpCueOn);
  setReadyIntroUI(readyIntroOn);
  setReadyIntroStyleUI(readyIntroStyle);
  setResultAnimStyleUI(resultAnimStyle);
  setPrintThankYouUI(printThankYouOn);
}
