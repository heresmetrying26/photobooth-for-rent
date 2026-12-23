// ---- Booth Animations Engine: Attract ambient effects, Floating sample strip,
//      "Look Up" camera arrow cue, Receipt thermal printer feed-out, Normal result reveals,
//      and stylized "Printing · Thank You!" beat (main stage, Setup preview, and 2nd monitor Guest Screen). ----
// Pasted into the booth script via /*@include ui/booth-animations.js*/ — top-level `var` and `function` only.
// Engineered for zero lag & zero Jetsam crashes on 2-3 GB iPads, Android tablets, and long-running laptops:
// - Strict GPU canvas backing-store release (width = 0, height = 0) whenever hidden or stopped.
// - Small offscreen backing canvas on tablets / low-RAM devices (<= 420px, < 0.7 MB VRAM), capped at 22 fps.
// - Pure transform/opacity CSS transitions (zero animated filter: blur / drop-shadow / backdrop-filter).
// - Zero ctx.shadowBlur in rAF loops, zero detached 2nd-monitor window references, live draw-time watchdog.

var welcomeAnimStyle = 'auto';        // auto | bokeh | confetti | aurora | coquette | y2k | film | spotlight | receipt-live | christmas | newyear | wedding | valentine | halloween | graduation | none
var welcomeFloatSample = true;        // animate the sample photo strip on Branded Card
var welcomeCornerSample = false;      // optional floating sample strip in bottom-right corner for Live Camera / Poster
var lookUpCueOn = true;               // animated upward arrows pointing to the camera right before shutter
var readyIntroOn = true;              // show animated "ARE YOU READY?" splash + pulsing "Tap to start" before 1st shot
var readyIntroStyle = 'pop';          // pop | curtain | minimal
var readyIntroTheme = 'auto';         // auto | classic | christmas | newyear | wedding | birthday | valentine | halloween | graduation | fiesta
var resultAnimStyle = 'auto';         // auto | receipt-feed | studio-slide | polaroid | flash-confetti | none
var printThankYouOn = true;           // stylized "Printing · Thank you!" visual beat when printing starts
var welcomeSampleFloatUrl = '';       // standalone lightweight JPEG data URL of the sample strip for floating overlay
var _pbAttractHosts = {};             // active canvas particle engines keyed by host id ('main' | 'pv' | 'guest')
var _pbRevealTimers = [];
var _pbReadyTimers = [];
var _pbReadyGoResolve = null;
var _pbPrintBeatTimer = null;
var _pbGuestPrintBeatTimer = null;
var _pbConfettiCanvases = [];         // tracks active confetti canvases so every rAF + VRAM buffer is cleaned up

// ---- Performance tiers: 'ultra-lite' (2-3 GB iPads / <=2 GB tablets), 'lite' (tablets / <=4 GB), 'full' (laptops) ----
var _pbPerfTier = '';
var _pbAnimKilled = false;
function pbPerfTier() {
  if (_pbPerfTier) return _pbPerfTier;
  var lowIos = false, isMob = false, isIosWeb = false, isAndWeb = false, mem = 8, cores = 8;
  try { if (typeof isLowRamIos === 'function' && isLowRamIos()) lowIos = true; } catch (e) { }
  try { if (typeof IS_IOS_APP !== 'undefined' && IS_IOS_APP) isMob = true; } catch (e) { }
  try { if (typeof IS_ANDROID_APP !== 'undefined' && IS_ANDROID_APP) isMob = true; } catch (e) { }
  try {
    var ua = (navigator && navigator.userAgent) ? String(navigator.userAgent) : '';
    var plat = (navigator && navigator.platform) ? String(navigator.platform) : '';
    var touchPts = (navigator && Number(navigator.maxTouchPoints)) || 0;
    if (/iPad|iPhone|iPod/i.test(ua) || (plat === 'MacIntel' && touchPts > 1)) isIosWeb = true;
    else if (/Android/i.test(ua)) isAndWeb = true;
  } catch (e) { }
  try { var m = Number(navigator.deviceMemory); if (m > 0) mem = m; } catch (e) { }
  try { var c = Number(navigator.hardwareConcurrency); if (c > 0) cores = c; } catch (e) { }
  // Safari on iOS/iPadOS never exposes navigator.deviceMemory and A12/A13 3 GB iPads report 6 cores.
  if (lowIos || mem <= 2 || (isIosWeb && cores <= 6)) _pbPerfTier = 'ultra-lite';
  else if (isMob || isIosWeb || isAndWeb || mem <= 4 || cores <= 4) _pbPerfTier = 'lite';
  else _pbPerfTier = 'full';
  return _pbPerfTier;
}

function pbFreeAnimationsForMemoryPressure() {
  _pbAnimKilled = true;
  try { pbStopAttractHost('main', false); } catch (e) { }
  try { pbStopAttractHost('pv', false); } catch (e) { }
  try { pbStopAttractHost('guest', true); } catch (e) { }
  try { pbClearBokehSprites(); } catch (e) { }
  try { pbStopAllConfetti(); } catch (e) { }
  try { pbClearReadySplash(); } catch (e) { }
  try {
    var demo = document.getElementById('pbReadyDemoOv');
    if (demo && demo.parentNode) demo.parentNode.removeChild(demo);
  } catch (e) { }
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
  var list = ['auto', 'bokeh', 'confetti', 'aurora', 'coquette', 'y2k', 'film', 'spotlight', 'receipt-live', 'christmas', 'newyear', 'wedding', 'valentine', 'halloween', 'graduation', 'none'];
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

function pbValidReadyTheme(v) {
  var list = ['auto', 'classic', 'christmas', 'newyear', 'wedding', 'birthday', 'valentine', 'halloween', 'graduation', 'fiesta'];
  return list.indexOf(v) !== -1 ? v : 'auto';
}

function pbResolveReadyTheme() {
  var t = pbValidReadyTheme(readyIntroTheme);
  if (t !== 'auto') return t;
  var wa = pbResolveWelcomeAnim();
  if (wa === 'christmas' || wa === 'newyear' || wa === 'wedding' || wa === 'valentine' || wa === 'halloween' || wa === 'graduation') return wa;
  if (wa === 'confetti') return 'birthday';
  if (wa === 'coquette') return 'valentine';
  if (wa === 'spotlight') return 'wedding';
  return 'classic';
}

function pbReadyThemeMeta(theme, shots, isRc) {
  var t = pbValidReadyTheme(theme);
  if (t === 'auto') t = pbResolveReadyTheme();
  var defAcc = (typeof welcomeBtnColor === 'string' && welcomeBtnColor) ? welcomeBtnColor : '#C93D27';
  var shotLbl = isRc ? 'RECEIPT PHOTOBOOTH' : ((shots || 4) + ((shots || 4) === 1 ? ' SHOT READY' : ' SHOTS READY'));
  var map = {
    'christmas': {
      kicker: '🎄 MERRY & BRIGHT', title: 'ARE YOU READY?', sub: 'Festive pose · Tap to start',
      goKicker: '❄️ 1ST PHOTO', goTitle: 'HO HO POSE!', goSub: 'Big holiday smiles!',
      readyTitle: 'Merry & Ready?', accent: '#C81E2B',
      confetti: ['#DC2626', '#15803D', '#FBBF24', '#FFFFFF', '#FCA5A5']
    },
    'newyear': {
      kicker: '✨ HAPPY NEW YEAR', title: 'ARE YOU READY?', sub: 'Countdown to shine · Tap to start',
      goKicker: '🥂 1ST PHOTO', goTitle: 'CHEERS & POSE!', goSub: 'Bring on the new year!',
      readyTitle: 'Ready to Celebrate?', accent: '#EAB308',
      confetti: ['#FDE047', '#D4AF37', '#FFFFFF', '#F59E0B', '#E5E7EB']
    },
    'wedding': {
      kicker: '💍 FOREVER BEGINS', title: 'ARE YOU READY?', sub: 'Capture the magic · Tap to start',
      goKicker: '✨ 1ST PHOTO', goTitle: 'SMILE & SHINE!', goSub: 'Picture perfect!',
      readyTitle: 'Are you ready?', accent: '#C5A059',
      confetti: ['#D4AF37', '#FFF8E7', '#F6C978', '#FBCFE8', '#FFFFFF']
    },
    'birthday': {
      kicker: "🎂 IT'S PARTY TIME", title: 'ARE YOU READY?', sub: 'Make a wish · Tap to start',
      goKicker: '🎉 1ST PHOTO', goTitle: 'PARTY POSE!', goSub: 'Show your biggest smile!',
      readyTitle: 'Ready to Party?', accent: '#EC4899',
      confetti: ['#EC4899', '#FBBF24', '#60A5FA', '#A78BFA', '#34D399']
    },
    'valentine': {
      kicker: '💘 FEEL THE LOVE', title: 'ARE YOU READY?', sub: 'Sweet moments · Tap to start',
      goKicker: '💖 1ST PHOTO', goTitle: 'LOVE & POSE!', goSub: 'Give a sweet smile!',
      readyTitle: 'Ready for Love?', accent: '#E11D48',
      confetti: ['#F43F5E', '#FDA4AF', '#FFF1F2', '#FB7185', '#FDE68A']
    },
    'halloween': {
      kicker: '🎃 SPOOKY SNAPSHOT', title: 'ARE YOU READY?', sub: 'Show your costume · Tap to start',
      goKicker: '👻 1ST PHOTO', goTitle: 'BOO! POSE!', goSub: 'Spooky smiles!',
      readyTitle: 'Dare to Pose?', accent: '#F97316',
      confetti: ['#F97316', '#A855F7', '#84CC16', '#FBBF24', '#FFFFFF']
    },
    'graduation': {
      kicker: '🎓 CONGRATS GRAD', title: 'ARE YOU READY?', sub: 'Celebrate the milestone · Tap to start',
      goKicker: '🌟 1ST PHOTO', goTitle: 'HATS OFF! POSE!', goSub: 'You made it!',
      readyTitle: 'Ready, Grad?', accent: '#D97706',
      confetti: ['#FBBF24', '#1D4ED8', '#FFFFFF', '#F59E0B', '#93C5FD']
    },
    'fiesta': {
      kicker: '🌺 FIESTA TIME', title: 'ARE YOU READY?', sub: 'Bring the energy · Tap to start',
      goKicker: '🌴 1ST PHOTO', goTitle: 'VAMOS! POSE!', goSub: 'Fun poses only!',
      readyTitle: 'Fiesta Ready?', accent: '#EA580C',
      confetti: ['#F97316', '#14B8A6', '#FACC15', '#EC4899', '#84CC16']
    }
  };
  var m = map[t] || {
    kicker: shotLbl, title: 'ARE YOU READY?', sub: 'Check your pose · Tap to start',
    goKicker: '1ST PHOTO', goTitle: "LET'S GO!", goSub: 'Strike a pose!',
    readyTitle: 'Are you ready?', accent: defAcc, confetti: null
  };
  return {
    theme: map[t] ? t : 'classic',
    kicker: m.kicker,
    title: m.title,
    sub: m.sub,
    goKicker: m.goKicker,
    goTitle: m.goTitle,
    goSub: m.goSub,
    readyTitle: m.readyTitle,
    accent: m.accent,
    ink: pbReadyInkFor(m.accent),
    confetti: m.confetti
  };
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
  } else if (style === 'christmas') {
    var bulbN = ultra ? 7 : (lite ? 9 : 12);
    var bulbCols = ['#EF4444', '#FBBF24', '#22C55E', '#60A5FA'];
    for (i = 0; i < bulbN; i++) {
      var bx = (i + 0.5) / bulbN;
      items.push({
        kind: 'bulb',
        x: bx,
        y: 0.036 + Math.sin(bx * Math.PI) * 0.042,
        r: 0.026 + (i % 2) * 0.006,
        ph: i * 0.9,
        sp: 2.1 + (i % 3) * 0.45,
        color: bulbCols[i % bulbCols.length]
      });
    }
    var snowN = ultra ? 12 : (lite ? 18 : 28);
    for (i = 0; i < snowN; i++) {
      items.push({
        kind: 'flake',
        crystal: i % 4 === 0,
        x: Math.random(),
        y: Math.random(),
        r: i % 4 === 0 ? (0.011 + Math.random() * 0.011) : (0.004 + Math.random() * 0.006),
        vy: 0.032 + Math.random() * 0.042,
        ph: Math.random() * Math.PI * 2,
        sway: 0.012 + Math.random() * 0.018,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 1.1,
        alpha: 0.5 + Math.random() * 0.45
      });
    }
  } else if (style === 'newyear') {
    var fwN = ultra ? 2 : (lite ? 2 : 3);
    var fwCols = ['#FDE047', '#F59E0B', '#FFFFFF', '#F472B6', '#38BDF8'];
    var rayN = ultra ? 10 : (lite ? 12 : 16);
    for (i = 0; i < fwN; i++) {
      var rays = [];
      for (var ry = 0; ry < rayN; ry++) {
        var ang = (ry / rayN) * Math.PI * 2 + (Math.random() - 0.5) * 0.14;
        rays.push({ c: Math.cos(ang), s: Math.sin(ang), spd: 0.72 + Math.random() * 0.42 });
      }
      items.push({
        kind: 'fw',
        x: 0.16 + Math.random() * 0.68,
        y: 0.14 + Math.random() * 0.36,
        r: 0.11 + Math.random() * 0.07,
        age: (i / fwN) * 1.9,
        dur: 1.75 + Math.random() * 0.55,
        color: fwCols[i % fwCols.length],
        color2: fwCols[(i + 2) % fwCols.length],
        rays: rays
      });
    }
    var bubN = ultra ? 10 : (lite ? 14 : 22);
    for (i = 0; i < bubN; i++) {
      items.push({
        kind: 'bubble',
        x: Math.random(),
        y: Math.random(),
        r: 0.005 + Math.random() * 0.010,
        vy: -(0.032 + Math.random() * 0.044),
        ph: Math.random() * Math.PI * 2,
        color: i % 3 === 0 ? '#FFFFFF' : '#FDE68A'
      });
    }
  } else if (style === 'wedding') {
    var petN = ultra ? 10 : (lite ? 14 : 22);
    var petCols = ['#FFF5F5', '#FBCFE8', '#FDA4AF', '#FDE68A', '#FFFFFF'];
    for (i = 0; i < petN; i++) {
      items.push({
        kind: 'petal',
        x: Math.random(),
        y: Math.random(),
        r: 0.012 + Math.random() * 0.013,
        vy: 0.022 + Math.random() * 0.028,
        ph: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 1.8,
        color: petCols[i % petCols.length]
      });
    }
    var mN = ultra ? 8 : (lite ? 12 : 18);
    for (i = 0; i < mN; i++) {
      items.push({
        kind: 'mote',
        x: Math.random(),
        y: Math.random(),
        r: 0.004 + Math.random() * 0.007,
        vy: -(0.008 + Math.random() * 0.014),
        ph: Math.random() * Math.PI * 2,
        sp: 1.3 + Math.random() * 1.8,
        color: i % 2 === 0 ? '#F6C978' : '#FFF8E7'
      });
    }
  } else if (style === 'valentine') {
    var hN = ultra ? 12 : (lite ? 16 : 24);
    var vCols = ['#E11D48', '#FB7185', '#FDA4AF', '#F43F5E', '#FBCFE8'];
    for (i = 0; i < hN; i++) {
      items.push({
        kind: 'heart',
        x: Math.random(),
        y: Math.random(),
        r: 0.011 + Math.random() * 0.016,
        vy: -(0.020 + Math.random() * 0.030),
        ph: Math.random() * Math.PI * 2,
        alpha: 0.45 + Math.random() * 0.4,
        color: vCols[i % vCols.length]
      });
    }
    var spN = ultra ? 6 : (lite ? 8 : 14);
    for (i = 0; i < spN; i++) {
      items.push({
        kind: 'glint',
        x: Math.random(),
        y: Math.random(),
        r: 0.007 + Math.random() * 0.010,
        ph: Math.random() * Math.PI * 2,
        sp: 1.8 + Math.random() * 2.2,
        color: i % 2 === 0 ? '#FFFFFF' : '#FDE68A'
      });
    }
  } else if (style === 'halloween') {
    var batN = ultra ? 4 : (lite ? 5 : 7);
    for (i = 0; i < batN; i++) {
      items.push({
        kind: 'bat',
        x: Math.random(),
        y: 0.08 + Math.random() * 0.56,
        s: 0.022 + Math.random() * 0.014,
        vx: (i % 2 === 0 ? 1 : -1) * (0.032 + Math.random() * 0.026),
        ph: Math.random() * Math.PI * 2
      });
    }
    var embN = ultra ? 10 : (lite ? 14 : 22);
    for (i = 0; i < embN; i++) {
      items.push({
        kind: 'ember',
        x: Math.random(),
        y: Math.random(),
        r: 0.014 + Math.random() * 0.026,
        vy: -(0.016 + Math.random() * 0.024),
        ph: Math.random() * Math.PI * 2,
        sp: 1.2 + Math.random() * 1.8,
        color: i % 3 === 0 ? '#A855F7' : '#F97316'
      });
    }
  } else if (style === 'graduation') {
    var capN = ultra ? 4 : (lite ? 5 : 7);
    for (i = 0; i < capN; i++) {
      items.push({
        kind: 'cap',
        x: 0.08 + Math.random() * 0.84,
        y: Math.random(),
        s: 0.024 + Math.random() * 0.014,
        vy: -(0.024 + Math.random() * 0.022),
        ph: Math.random() * Math.PI * 2,
        rot: (Math.random() - 0.5) * 0.4
      });
    }
    var gN = ultra ? 12 : (lite ? 16 : 24);
    var gCols = ['#FBBF24', '#F59E0B', '#FFFFFF', '#60A5FA', '#FDE68A'];
    for (i = 0; i < gN; i++) {
      items.push({
        kind: i % 3 === 0 ? 'star' : 'piece',
        x: Math.random(),
        y: Math.random(),
        r: 0.008 + Math.random() * 0.010,
        vy: i % 3 === 0 ? -(0.010 + Math.random() * 0.012) : (0.036 + Math.random() * 0.044),
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 4,
        ph: Math.random() * Math.PI * 2,
        sp: 1.5 + Math.random() * 2.0,
        color: gCols[i % gCols.length]
      });
    }
  }
  return items;
}

// Zero ctx.save/restore overhead (no matrix/clip changes — avoids 24 stack push/pops per frame on mobile WebKit/Skia)
function pbDraw4Star(ctx, x, y, r, color, alpha) {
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

// Lightweight 6-spoke crystal snowflake (3 strokes, zero shadowBlur)
function pbDrawSnowflake(ctx, x, y, r, rot, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = Math.max(1, r * 0.16);
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (var a = 0; a < 3; a++) {
    var ang = a * (Math.PI / 3);
    var dx = Math.cos(ang) * r, dy = Math.sin(ang) * r;
    ctx.moveTo(-dx, -dy);
    ctx.lineTo(dx, dy);
  }
  ctx.stroke();
  ctx.restore();
}

// Lightweight drifting rose/ivory petal (2 beziers)
function pbDrawPetal(ctx, x, y, r, rot, flip, color, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(1, Math.max(0.35, Math.abs(Math.cos(flip))));
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.bezierCurveTo(r * 0.9, -r * 0.45, r * 0.75, r * 0.65, 0, r);
  ctx.bezierCurveTo(-r * 0.75, r * 0.65, -r * 0.9, -r * 0.45, 0, -r);
  ctx.fill();
  ctx.restore();
}

// Lightweight flapping Halloween bat silhouette (1 path)
function pbDrawBat(ctx, x, y, s, flap, alpha) {
  var wy = Math.sin(flap) * s * 0.45;
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#181024';
  ctx.strokeStyle = 'rgba(249,115,22,0.55)';
  ctx.lineWidth = Math.max(1, s * 0.06);
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.25);
  ctx.quadraticCurveTo(s * 0.65, -s * 0.65 + wy, s * 1.2, wy);
  ctx.quadraticCurveTo(s * 0.65, s * 0.25 + wy * 0.4, 0, s * 0.35);
  ctx.quadraticCurveTo(-s * 0.65, s * 0.25 + wy * 0.4, -s * 1.2, wy);
  ctx.quadraticCurveTo(-s * 0.65, -s * 0.65 + wy, 0, -s * 0.25);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// Lightweight Graduation mortarboard cap + gold tassel
function pbDrawGradCap(ctx, x, y, s, rot, sway, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#1E293B';
  ctx.strokeStyle = 'rgba(251,191,36,0.75)';
  ctx.lineWidth = Math.max(1, s * 0.06);
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.48);
  ctx.lineTo(s * 0.95, 0);
  ctx.lineTo(0, s * 0.48);
  ctx.lineTo(-s * 0.95, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillRect(-s * 0.44, s * 0.14, s * 0.88, s * 0.34);
  ctx.strokeStyle = '#FBBF24';
  ctx.lineWidth = Math.max(1.2, s * 0.09);
  ctx.beginPath();
  ctx.moveTo(s * 0.45, s * 0.04);
  ctx.lineTo(s * 0.62 + sway * s * 0.18, s * 0.65);
  ctx.stroke();
  ctx.fillStyle = '#FBBF24';
  ctx.beginPath();
  ctx.arc(s * 0.62 + sway * s * 0.18, s * 0.68, s * 0.13, 0, Math.PI * 2);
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
    var aKey = W + 'x' + H + '|' + (host.sig || '');
    if (!host.auroraGrads || host.auroraKey !== aKey) {
      host.auroraKey = aKey;
      host.auroraGrads = [];
      for (var wg = 0; wg < 2; wg++) {
        var yb = wg === 0 ? H * 0.16 : H * 0.84;
        var grA = ctx.createLinearGradient(0, yb - H * 0.18, W, yb + H * 0.18);
        grA.addColorStop(0, pbHexRgba(pal.colors[wg % pal.colors.length], 0));
        grA.addColorStop(0.28, pbHexRgba(pal.colors[wg % pal.colors.length], 0.24));
        grA.addColorStop(0.68, pbHexRgba(pal.colors[(wg + 1) % pal.colors.length], 0.22));
        grA.addColorStop(1, pbHexRgba(pal.colors[(wg + 2) % pal.colors.length], 0));
        host.auroraGrads.push(grA);
      }
    }
    for (var w = 0; w < 2; w++) {
      var yBase = w === 0 ? H * 0.16 : H * 0.84;
      ctx.globalAlpha = 1;
      ctx.fillStyle = host.auroraGrads[w];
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
    }
    for (var a = 0; a < items.length; a++) {
      var st = items[a];
      st.y += st.vy * dt;
      if (st.y < -0.05) { st.y = 1.05; st.x = Math.random(); }
      var tw = Math.pow(0.5 + 0.5 * Math.sin(t * st.sp + st.ph), 2);
      pbDraw4Star(ctx, st.x * W, st.y * H, st.r * minD * (0.65 + 0.55 * tw), st.color, 0.25 + 0.7 * tw);
    }
    ctx.globalAlpha = 1;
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
    // Batched film dust motes (1 path flush instead of 12-30 individual fills)
    ctx.globalAlpha = 0.42;
    ctx.fillStyle = '#FFF4D6';
    ctx.beginPath();
    for (var f = 0; f < items.length; f++) {
      var fp = items[f];
      fp.y += fp.vy * dt; fp.x += fp.vx * dt;
      if (fp.y < -0.05) { fp.y = 1.05; fp.x = Math.random(); }
      if (fp.kind !== 'scratch') {
        var fr = fp.r * minD, fpx = fp.x * W, fpy = fp.y * H;
        ctx.moveTo(fpx + fr, fpy);
        ctx.arc(fpx, fpy, fr, 0, Math.PI * 2);
      }
    }
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(255,244,214,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var fs = 0; fs < items.length; fs++) {
      var fps = items[fs];
      if (fps.kind === 'scratch' && Math.sin(t * 4.5 + fps.ph) > 0.75) {
        var sx = fps.x * W;
        ctx.moveTo(sx, fps.y * H); ctx.lineTo(sx + 1, fps.y * H + H * 0.14);
      }
    }
    ctx.stroke();
  } else if (style === 'spotlight') {
    var spKey = W + 'x' + H;
    var len = Math.max(W, H) * 1.15;
    if (!host.spotGrads || host.spotKey !== spKey) {
      host.spotKey = spKey;
      host.spotGrads = [];
      for (var sg = 0; sg < 2; sg++) {
        var sox = sg === 0 ? W * 0.12 : W * 0.88;
        var sG = ctx.createRadialGradient(sox, -H * 0.05, 10, sox, -H * 0.05, len);
        sG.addColorStop(0, 'rgba(255,243,196,0.22)');
        sG.addColorStop(0.55, 'rgba(246,201,120,0.08)');
        sG.addColorStop(1, 'rgba(246,201,120,0)');
        host.spotGrads.push(sG);
      }
    }
    for (var sl = 0; sl < 2; sl++) {
      var ox = sl === 0 ? W * 0.12 : W * 0.88;
      var sweepA = (sl === 0 ? 0.42 : Math.PI - 0.42) + Math.sin(t * (0.45 + sl * 0.12) + sl * 1.8) * 0.22;
      var spread = 0.24;
      ctx.fillStyle = host.spotGrads[sl];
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
  } else if (style === 'christmas') {
    // Festive string wire along top edge (1 stroke)
    ctx.save();
    ctx.strokeStyle = 'rgba(20,62,40,0.65)';
    ctx.lineWidth = Math.max(1.5, minD * 0.004);
    ctx.beginPath();
    ctx.moveTo(0, H * 0.032);
    ctx.quadraticCurveTo(W * 0.5, H * 0.105, W, H * 0.032);
    ctx.stroke();
    ctx.restore();
    var hasRoundSnow = false;
    for (var ci = 0; ci < items.length; ci++) {
      var xm = items[ci];
      if (xm.kind === 'bulb') {
        var twB = 0.52 + 0.48 * Math.sin(t * xm.sp + xm.ph);
        var brX = xm.x * W, brY = xm.y * H, bRad = xm.r * minD;
        var bSp = pbGetBokehSprite(xm.color, false);
        if (bSp) {
          ctx.globalAlpha = 0.52 * twB;
          ctx.drawImage(bSp, brX - bRad, brY - bRad, bRad * 2, bRad * 2);
        }
        ctx.globalAlpha = 0.75 + 0.25 * twB;
        ctx.fillStyle = xm.color;
        ctx.beginPath(); ctx.arc(brX, brY, Math.max(2.5, bRad * 0.26), 0, Math.PI * 2); ctx.fill();
      } else {
        xm.y += xm.vy * dt;
        xm.rot += xm.vrot * dt;
        if (xm.y > 1.06) { xm.y = -0.05; xm.x = Math.random(); }
        if (xm.crystal) {
          var fxX = (xm.x + Math.sin(t * 1.2 + xm.ph) * xm.sway) * W;
          pbDrawSnowflake(ctx, fxX, xm.y * H, xm.r * minD, xm.rot, xm.alpha);
        } else {
          hasRoundSnow = true;
        }
      }
    }
    if (hasRoundSnow) {
      // Batched round snow dots (1 path flush instead of 10-21 per frame)
      ctx.globalAlpha = 0.82;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      for (var cs = 0; cs < items.length; cs++) {
        var xs = items[cs];
        if (xs.kind !== 'flake' || xs.crystal) continue;
        var sxX = (xs.x + Math.sin(t * 1.2 + xs.ph) * xs.sway) * W;
        var sxY = xs.y * H;
        var sR = xs.r * minD;
        ctx.moveTo(sxX + sR, sxY);
        ctx.arc(sxX, sxY, sR, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else if (style === 'newyear') {
    var nyCols = ['#FDE047', '#F59E0B', '#FFFFFF', '#F472B6', '#38BDF8'];
    var tipR = Math.max(1.2, minD * 0.0035);
    var hasBub = false;
    for (var ni = 0; ni < items.length; ni++) {
      var ny = items[ni];
      if (ny.kind === 'fw') {
        ny.age += dt;
        if (ny.age >= ny.dur) {
          ny.age = 0;
          ny.x = 0.14 + Math.random() * 0.72;
          ny.y = 0.14 + Math.random() * 0.38;
          ny.color = nyCols[Math.floor(Math.random() * nyCols.length)];
          ny.color2 = nyCols[Math.floor(Math.random() * nyCols.length)];
        }
        var pr = ny.age / ny.dur;
        var ease = 1 - Math.pow(1 - pr, 3);
        var al = pr < 0.15 ? (pr / 0.15) : Math.max(0, 1 - (pr - 0.15) / 0.85);
        var cxN = ny.x * W, cyN = ny.y * H, maxR = ny.r * minD;
        var tail = Math.max(0.08, ease - 0.24);
        var grav = pr * pr * maxR * 0.22;
        var grav0 = grav * 0.4;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(1.2, minD * 0.003);
        ctx.globalAlpha = al * 0.85;
        // Batched strokes (2 paths per firework instead of 24-32 individual path flushes)
        ctx.strokeStyle = ny.color;
        ctx.beginPath();
        for (var rk = 0; rk < ny.rays.length; rk += 2) {
          var ray0 = ny.rays[rk];
          ctx.moveTo(cxN + ray0.c * maxR * tail * ray0.spd, cyN + ray0.s * maxR * tail * ray0.spd + grav0);
          ctx.lineTo(cxN + ray0.c * maxR * ease * ray0.spd, cyN + ray0.s * maxR * ease * ray0.spd + grav);
        }
        ctx.stroke();
        ctx.strokeStyle = ny.color2;
        ctx.beginPath();
        for (var rk2 = 1; rk2 < ny.rays.length; rk2 += 2) {
          var ray1 = ny.rays[rk2];
          ctx.moveTo(cxN + ray1.c * maxR * tail * ray1.spd, cyN + ray1.s * maxR * tail * ray1.spd + grav0);
          ctx.lineTo(cxN + ray1.c * maxR * ease * ray1.spd, cyN + ray1.s * maxR * ease * ray1.spd + grav);
        }
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        for (var rk3 = 0; rk3 < ny.rays.length; rk3++) {
          var ray2 = ny.rays[rk3];
          var tx = cxN + ray2.c * maxR * ease * ray2.spd;
          var ty = cyN + ray2.s * maxR * ease * ray2.spd + grav;
          ctx.moveTo(tx + tipR, ty);
          ctx.arc(tx, ty, tipR, 0, Math.PI * 2);
        }
        ctx.fill();
        ctx.restore();
      } else {
        hasBub = true;
        ny.y += ny.vy * dt;
        if (ny.y < -0.06) { ny.y = 1.06; ny.x = Math.random(); }
      }
    }
    if (hasBub) {
      // Batched champagne bubbles (2 paths total instead of 20-44 per frame)
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = '#FDE68A';
      ctx.lineWidth = Math.max(1, minD * 0.0018);
      ctx.beginPath();
      for (var bi = 0; bi < items.length; bi++) {
        var nb = items[bi];
        if (nb.kind === 'fw') continue;
        var bxN = (nb.x + Math.sin(t * 1.6 + nb.ph) * 0.012) * W;
        var byN = nb.y * H;
        var bR = nb.r * minD;
        ctx.moveTo(bxN + bR, byN);
        ctx.arc(bxN, byN, bR, 0, Math.PI * 2);
      }
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      for (var bi2 = 0; bi2 < items.length; bi2++) {
        var nb2 = items[bi2];
        if (nb2.kind === 'fw') continue;
        var bxH = (nb2.x + Math.sin(t * 1.6 + nb2.ph) * 0.012) * W - nb2.r * minD * 0.3;
        var byH = nb2.y * H - nb2.r * minD * 0.3;
        var hR = Math.max(1, nb2.r * minD * 0.25);
        ctx.moveTo(bxH + hR, byH);
        ctx.arc(bxH, byH, hR, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else if (style === 'wedding') {
    for (var wi = 0; wi < items.length; wi++) {
      var wd = items[wi];
      if (wd.kind === 'petal') {
        wd.y += wd.vy * dt;
        wd.rot += wd.vrot * dt;
        if (wd.y > 1.08) { wd.y = -0.08; wd.x = Math.random(); }
        var wx = (wd.x + Math.sin(t * 1.1 + wd.ph) * 0.022) * W;
        pbDrawPetal(ctx, wx, wd.y * H, wd.r * minD, wd.rot, t * 1.5 + wd.ph, wd.color, 0.72);
      } else {
        wd.y += wd.vy * dt;
        if (wd.y < -0.05) { wd.y = 1.05; wd.x = Math.random(); }
        var mTw = 0.4 + 0.6 * Math.pow(0.5 + 0.5 * Math.sin(t * wd.sp + wd.ph), 2);
        pbDraw4Star(ctx, wd.x * W, wd.y * H, wd.r * minD * (0.7 + 0.5 * mTw), wd.color, 0.35 + 0.6 * mTw);
      }
    }
  } else if (style === 'valentine') {
    for (var vi = 0; vi < items.length; vi++) {
      var vl = items[vi];
      if (vl.kind === 'heart') {
        vl.y += vl.vy * dt;
        if (vl.y < -0.08) { vl.y = 1.08; vl.x = Math.random(); }
        var vx = (vl.x + Math.sin(t * 1.4 + vl.ph) * 0.018) * W;
        pbDrawHeart(ctx, vx, vl.y * H, vl.r * minD, vl.color, vl.alpha * (0.75 + 0.25 * Math.sin(t * 2 + vl.ph)));
      } else {
        var vTw = Math.pow(0.5 + 0.5 * Math.sin(t * vl.sp + vl.ph), 2);
        pbDraw4Star(ctx, vl.x * W, vl.y * H, vl.r * minD * (0.6 + 0.6 * vTw), vl.color, 0.25 + 0.7 * vTw);
      }
    }
  } else if (style === 'halloween') {
    for (var hi = 0; hi < items.length; hi++) {
      var hw = items[hi];
      if (hw.kind === 'bat') {
        hw.x += hw.vx * dt;
        if (hw.vx > 0 && hw.x > 1.12) hw.x = -0.12;
        if (hw.vx < 0 && hw.x < -0.12) hw.x = 1.12;
        var hy = (hw.y + Math.sin(t * 2.2 + hw.ph) * 0.026) * H;
        pbDrawBat(ctx, hw.x * W, hy, hw.s * minD, t * 7.5 + hw.ph, 0.78);
      } else {
        hw.y += hw.vy * dt;
        if (hw.y < -0.08) { hw.y = 1.08; hw.x = Math.random(); }
        var eRad = hw.r * minD;
        var eSp = pbGetBokehSprite(hw.color, true);
        if (eSp) {
          ctx.globalAlpha = 0.42 + 0.35 * Math.sin(t * hw.sp + hw.ph);
          ctx.drawImage(eSp, (hw.x + Math.sin(t + hw.ph) * 0.012) * W - eRad, hw.y * H - eRad, eRad * 2, eRad * 2);
        }
      }
    }
    ctx.globalAlpha = 1;
  } else if (style === 'graduation') {
    for (var gi2 = 0; gi2 < items.length; gi2++) {
      var gr = items[gi2];
      if (gr.kind === 'cap') {
        gr.y += gr.vy * dt;
        if (gr.y < -0.10) { gr.y = 1.10; gr.x = 0.08 + Math.random() * 0.84; }
        var gx = (gr.x + Math.sin(t * 1.1 + gr.ph) * 0.018) * W;
        pbDrawGradCap(ctx, gx, gr.y * H, gr.s * minD, gr.rot + Math.sin(t * 1.3 + gr.ph) * 0.14, Math.sin(t * 2.4 + gr.ph), 0.72);
      } else if (gr.kind === 'star') {
        gr.y += gr.vy * dt;
        if (gr.y < -0.06) { gr.y = 1.06; gr.x = Math.random(); }
        var gTw = Math.pow(0.5 + 0.5 * Math.sin(t * gr.sp + gr.ph), 2);
        pbDraw4Star(ctx, gr.x * W, gr.y * H, gr.r * minD * (0.65 + 0.55 * gTw), gr.color, 0.3 + 0.68 * gTw);
      } else {
        gr.y += gr.vy * dt;
        gr.rot += gr.vrot * dt;
        if (gr.y > 1.06) { gr.y = -0.05; gr.x = Math.random(); }
        ctx.save();
        ctx.translate((gr.x + Math.sin(t * 1.8 + gr.ph) * 0.012) * W, gr.y * H);
        ctx.rotate(gr.rot);
        ctx.globalAlpha = 0.78;
        ctx.fillStyle = gr.color;
        var gsz = gr.r * minD;
        ctx.fillRect(-gsz * 0.55, -gsz * 0.32, gsz * 1.1, gsz * 0.64);
        ctx.restore();
      }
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

// The Photographer desk fills the whole window and is solid: whatever the welcome screen animates behind it is never seen.
function pbDeskCoversBooth() {
  var ov = document.getElementById('deskOverlay');
  return !!(ov && !ov.hidden);
}

// 2-core laptops (a Surface Pro 5, say): the moving welcome decorations alone can keep a whole core busy, so there the welcome screen
// holds still unless the operator turns that off (Setup > Welcome screen). Kept per laptop: '1' on, '0' off, not set = by laptop.
function pbStillWelcome() {
  if (typeof DESKTOP === 'undefined' || !DESKTOP) return false;
  try {
    var v = localStorage.getItem('pb_still_welcome');
    if (v === '1') return true;
    if (v === '0') return false;
  } catch (e) { }
  return navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4;
}

function pbSetStillWelcome(on) {
  try { localStorage.setItem('pb_still_welcome', on ? '1' : '0'); } catch (e) { }
  var cb = document.getElementById('welcomeStillToggle');
  if (cb) cb.checked = !!on;
  syncBoothAttractAnimations();
}

// Asking for movement (the float switch, or Auto) while the screen is held still lets it move again.
function pbAllowWelcomeMotion() {
  if (!pbStillWelcome()) return;
  pbSetStillWelcome(false);
  if (typeof showToast === 'function') showToast('Still welcome screen turned off, so it can move again.', 4000);
}

function pbRunAttractHost(id, container, win, small, shouldRun) {
  var style = pbResolveWelcomeAnim();
  var tier = pbPerfTier();
  // On 2-3 GB iPads & Android tablets, skip Auto canvas particles while Live Camera mirror is active so the camera stays 30fps cool
  var liveCamSave = (tier !== 'full' && welcomeAnimStyle === 'auto' && typeof isLiveCamWelcomeShowing === 'function' && isLiveCamWelcomeShowing());
  var heldStill = welcomeAnimStyle === 'auto' && pbStillWelcome();
  var active = !!(shouldRun && container && style !== 'none' && !heldStill && !liveCamSave && !_pbAnimKilled && !pbReducedMotion() && !document.hidden);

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
  // Soft ambient particles look identical stretched from a small canvas and keep VRAM under ~0.3 MB on 2-3 GB iPads.
  var maxSide = ultra ? (small ? 220 : 300) : (lite ? (small ? 280 : 420) : (small ? 360 : 640));
  var scl = Math.min(1, maxSide / Math.max(rectW, rectH));
  var cw = Math.max(80, Math.round(rectW * scl));
  var ch = Math.max(80, Math.round(rectH * scl));
  h.lite = lite;
  h.ultra = ultra;
  h.small = !!small;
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
      // Frame cap: 14-18 fps on 2-3 GB iPads / <=2 GB tablets, 16-22 fps on 4 GB tablets, 24-30 fps on laptops.
      // (h.raf is 0 inside step, so pbAttractActiveCount() > 0 means at least one other host is active concurrently.)
      var dualActive = !h.ultra && !h.lite && pbAttractActiveCount() > 0;
      var liveCamNow = h.ultra && !h.small && typeof isLiveCamWelcomeShowing === 'function' && isLiveCamWelcomeShowing();
      var targetFps = h.ultra ? ((h.small || liveCamNow) ? 14 : 18) : (h.lite ? (h.small ? 16 : 22) : (dualActive ? 24 : 30));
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
        var demoOpen = !!document.getElementById('pbReadyDemoOv');
        if (pvTabHidden || pvCollapsed || demoOpen || !h.container) { pbStopAttractHost(id, false); return; }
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
      // Draw-time watchdog (measures real CPU/canvas work, immune to tab switches / fps cap; stricter on low-RAM iPads)
      var tDraw0 = performance.now();
      try { pbRenderAttractFrame(h, now); } catch (e) { }
      var drawMs = performance.now() - tDraw0;
      var slowLimit = h.ultra ? 12 : 18;
      var checkWindow = h.ultra ? 24 : 36;
      var slowQuota = h.ultra ? 8 : 12;
      h.slowN = (h.slowN || 0) + (drawMs > slowLimit ? 1 : 0);
      h.frameN = (h.frameN || 0) + 1;
      if (h.frameN >= checkWindow) {
        if (h.slowN >= slowQuota) {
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
  // Held still: the strip stays where it is, at its usual tilt, without floating or shimmering.
  var still = pbStillWelcome();
  var inner = wrap.querySelector('.pb-sample-float-in'), sheen = wrap.querySelector('.pb-sample-sheen');
  if (inner) {
    inner.style.animation = still ? 'none' : '';
    inner.style.transform = still ? ('rotate(' + (opts.corner ? 3 : opts.land ? -3.4 : -1.2) + 'deg)') : '';
  }
  if (sheen) sheen.style.display = still ? 'none' : '';
  wrap.style.display = 'block';
}

function pbCanFloatCardSample() {
  var isCardAct = (typeof isWelcomeCardActive === 'function') ? isWelcomeCardActive() : (typeof attractMode !== 'undefined' && attractMode === 'card');
  return !!(welcomeFloatSample && isCardAct && typeof welcomeSampleOn !== 'undefined' && welcomeSampleOn && !pbReducedMotion());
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
    var deskOver = pbDeskCoversBooth();
    var mainActive = !!(!deskOver && mainWel && mainWel.classList.contains('on') && typeof isMainWelcomeActive === 'function' && isMainWelcomeActive());
    pbRunAttractHost('main', mainWel, window, false, mainActive);

    var pvFrame = document.getElementById('welcomePvFrame');
    var pvCard = document.getElementById('welcomePvCard');
    // Check cheap non-layout flags BEFORE offsetParent so booth sessions never force synchronous layout reflow.
    var pvSetupOpen = (typeof tabSetup === 'undefined' || !tabSetup || !tabSetup.classList.contains('hidden'));
    var pvVisible = !!(!deskOver && pvSetupOpen && (typeof welcomeOn === 'undefined' || welcomeOn) && pvFrame && (!pvCard || !pvCard.classList.contains('pv-collapsed')) && pvFrame.offsetParent !== null);
    pbRunAttractHost('pv', pvFrame, window, true, pvVisible);

    // Floating sample strip sync
    var isDragging = (typeof wpvDrag !== 'undefined' && !!wpvDrag) || (typeof wpvSliderActive !== 'undefined' && !!wpvSliderActive);
    var isCardActAnim = (typeof isWelcomeCardActive === 'function') ? isWelcomeCardActive() : (typeof attractMode !== 'undefined' && attractMode === 'card');
    var cardFloat = pbCanFloatCardSample() && !!welcomeSampleRect && !!welcomeSampleFloatUrl;
    var cornerFloat = !!(welcomeCornerSample && !isCardActAnim && !!welcomeSampleFloatUrl);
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
  if (typeof _pbReadyGoResolve === 'function') {
    var r = _pbReadyGoResolve;
    _pbReadyGoResolve = null;
    try { r(); } catch (e) { }
  }
  try {
    var sp = document.getElementById('pbReadySplash');
    if (sp) {
      sp.classList.remove('on', 'leaving', 'is-curtain', 'is-go');
      sp.removeAttribute('data-rtheme');
      sp.hidden = true;
    }
    var ro = document.getElementById('readyOverlay');
    if (ro) {
      ro.classList.remove('pb-ready-pop', 'pb-ready-curtain', 'pb-ready-minimal', 'pb-splash-up');
      ro.removeAttribute('data-rtheme');
    }
    var rKick = document.getElementById('readyKicker');
    if (rKick) { rKick.textContent = ''; rKick.hidden = true; }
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
  var style = (!readyIntroOn && !(opts && opts.style)) ? 'minimal' : pbValidReadyStyle((opts && opts.style) || readyIntroStyle);
  var shots = (typeof shotsNeeded === 'function') ? shotsNeeded() : 4;
  // Mall mode extra photos: the guest is about to take every round, so count them all ("6 SHOTS READY" for a 3-photo strip at Double).
  try { if (typeof mallPickOn === 'function' && mallPickOn() && typeof mallExtraRounds !== 'undefined') shots = shots * (typeof mallRoundsNow === 'function' ? mallRoundsNow() : 1); } catch (e) { }
  var isRc = (typeof isReceiptLayoutNow === 'function') && isReceiptLayoutNow();
  var meta = pbReadyThemeMeta((opts && opts.theme) || readyIntroTheme, shots, isRc);
  var ro = document.getElementById('readyOverlay');
  if (ro) {
    ro.classList.add('pb-ready-' + style);
    ro.setAttribute('data-rtheme', meta.theme);
    ro.style.setProperty('--pb-ready-accent', meta.accent);
    ro.style.setProperty('--pb-ready-ink', meta.ink);
    var rTitle = document.getElementById('readyTitle');
    if (rTitle) rTitle.textContent = meta.readyTitle;
    // "Are you ready?" is the title and the buttons only: no "4 SHOTS READY" / theme tag above it.
    var rKick = document.getElementById('readyKicker');
    if (rKick) { rKick.textContent = ''; rKick.hidden = true; }
  }
  if (style === 'minimal' || pbReducedMotion()) return;
  try {
    var sp = document.getElementById('pbReadySplash');
    if (!sp) return;
    // The splash says only "ARE YOU READY?" (no tag above it, no "Check your pose · Tap to start" under it).
    var kick = sp.querySelector('.pb-rs-kicker');
    var title = sp.querySelector('.pb-rs-title');
    var sub = sp.querySelector('.pb-rs-sub');
    if (kick) kick.textContent = '';
    if (title) title.textContent = meta.title;
    if (sub) sub.textContent = '';
    sp.setAttribute('data-rtheme', meta.theme);
    sp.style.setProperty('--pb-ready-accent', meta.accent);
    sp.style.setProperty('--pb-ready-ink', meta.ink);
    sp.classList.remove('on', 'leaving', 'is-curtain', 'is-go');
    if (style === 'curtain') sp.classList.add('is-curtain');
    sp.hidden = false;
    void sp.offsetWidth;
    sp.classList.add('on');
    // One "ARE YOU READY?" at a time: the title at the top waits under the splash and fades in as the splash lifts.
    if (ro) ro.classList.add('pb-splash-up');
    if (typeof guestCall === 'function') {
      guestCall('readysplash', style, {
        kicker: '', title: meta.title, sub: '',
        accent: meta.accent, ink: meta.ink, theme: meta.theme
      });
    }
    // Hold long enough to clearly read "ARE YOU READY?" and admire the theme before unveiling the live mirror
    // (guests can still tap early at any moment because #pbReadySplash is pointer-events: none).
    var holdMs = style === 'curtain' ? 1650 : 1550;
    var exitMs = style === 'curtain' ? 540 : 440;
    _pbReadyTimers.push(setTimeout(function () {
      if (sp) sp.classList.add('leaving');
      if (ro) ro.classList.remove('pb-splash-up');
      if (typeof guestCall === 'function') guestCall('readysplash', 'leave');
    }, holdMs));
    _pbReadyTimers.push(setTimeout(function () {
      if (sp) { sp.classList.remove('on', 'leaving', 'is-curtain'); sp.hidden = true; }
      if (typeof guestCall === 'function') guestCall('readysplash', 'hide');
    }, holdMs + exitMs));
  } catch (e) { }
}

// Guest tapped Start: clear the splash and play the start chime. Resolves at once, so the countdown follows straight away
// (the "LET'S GO!" / "LOVE & POSE!" card that used to hold the countdown back 1.5 s is gone: the session runs without a stop).
function pbPlayReadyGo() {
  try {
    pbClearReadySplash();
    if (typeof fxStartChime === 'function') { try { fxStartChime(); } catch (e) { } }
  } catch (e) { }
  return Promise.resolve();
}

// Interactive tap-to-advance simulator inside Setup so operators can step through
// Intro Splash -> Live Mirror ("Tap to start") -> Countdown & Look Up ▲▲, as the guest sees it
// at their own pace (each stage waits for a tap, just like a real booth).
function pbPreviewReadyIntro() {
  try {
    var existing = document.getElementById('pbReadyDemoOv');
    if (existing) existing.remove();
    var style = pbValidReadyStyle(readyIntroStyle);
    var meta = pbReadyThemeMeta(readyIntroTheme, 4, false);
    var ov = document.createElement('div');
    ov.id = 'pbReadyDemoOv';
    ov.className = 'pb-ready-demo-ov';
    ov.style.setProperty('--pb-ready-accent', meta.accent);
    ov.style.setProperty('--pb-ready-ink', meta.ink);
    var fxHtml = '<div class="pb-rs-fx" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>';
    var roFxHtml = '<div class="pb-ro-fx" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>';
    ov.innerHTML =
      '<div class="pb-ready-demo-bar">' +
        '<span class="pb-ready-demo-step" id="pbDemoStepBadge">Step 1 / 3</span>' +
        '<div class="pb-ready-demo-btns">' +
          '<button type="button" class="pb-ready-demo-act" id="pbDemoReplayBtn">↺ Replay</button>' +
          '<button type="button" class="pb-ready-demo-act close" id="pbDemoCloseBtn">✕ Close</button>' +
        '</div>' +
      '</div>' +
      '<div class="pb-ready-demo-stage" data-rtheme="' + meta.theme + '">' +
        '<div class="pb-ready-demo-cam"><span>Live camera mirror</span></div>' +
        '<div class="pb-ready-demo-ui pb-ready-' + style + '" data-rtheme="' + meta.theme + '">' +
          roFxHtml +
          '<div class="pb-demo-head">' +
            '<p class="ready-title"></p>' +
          '</div>' +
          '<button type="button" class="pb-demo-tap-btn"><span class="pb-start-halo"></span><span class="pb-start-halo h2"></span><span class="pb-btn-sheen"></span>Tap to start</button>' +
        '</div>' +
        '<div class="pb-ready-splash" data-rtheme="' + meta.theme + '" hidden>' +
          '<div class="pb-rs-curtain-l"></div><div class="pb-rs-curtain-r"></div>' +
          fxHtml +
          '<div class="pb-rs-inner"><span class="pb-rs-kicker"></span><strong class="pb-rs-title"></strong><span class="pb-rs-sub"></span></div>' +
        '</div>' +
        '<div class="pb-demo-cd" hidden>' +
          '<strong class="pb-demo-cd-num">3</strong>' +
        '</div>' +
        '<div class="pb-demo-lookup" hidden>' +
          '<svg viewBox="0 0 64 64" fill="none" stroke-linecap="round" stroke-linejoin="round">' +
            '<g class="ch1"><path d="M12 34L32 14L52 34" stroke="rgba(0,0,0,0.55)" stroke-width="11"/><path d="M12 34L32 14L52 34" stroke="#FFFFFF" stroke-width="7"/></g>' +
            '<g class="ch2"><path d="M12 52L32 32L52 52" stroke="rgba(0,0,0,0.55)" stroke-width="11"/><path d="M12 52L32 32L52 52" stroke="#FFFFFF" stroke-width="7"/></g>' +
          '</svg>' +
          '<span class="pb-lookup-pill">Look Up!</span>' +
        '</div>' +
        '<div class="pb-demo-flash"></div>' +
      '</div>' +
      '<p class="pb-ready-demo-cap" id="pbDemoCap">Tap the preview screen to advance</p>';
    document.body.appendChild(ov);

    var stage = ov.querySelector('.pb-ready-demo-stage');
    var ui = ov.querySelector('.pb-ready-demo-ui');
    var sp = ov.querySelector('.pb-ready-splash');
    var cdEl = ov.querySelector('.pb-demo-cd');
    var cdNum = ov.querySelector('.pb-demo-cd-num');
    var luEl = ov.querySelector('.pb-demo-lookup');
    var flEl = ov.querySelector('.pb-demo-flash');
    var stepBadge = ov.querySelector('#pbDemoStepBadge');
    var capEl = ov.querySelector('#pbDemoCap');
    var roTitle = ui ? ui.querySelector('.ready-title') : null;
    if (roTitle) roTitle.textContent = meta.readyTitle;

    var timers = [];
    var phase = 'intro';   // intro -> mirror -> countdown -> done
    var busy = false;
    var clearT = function () { while (timers.length) clearTimeout(timers.pop()); };
    var closeAll = function () {
      clearT();
      document.removeEventListener('keydown', onKey);
      if (ov.parentNode) ov.remove();
      try { if (typeof syncBoothAttractAnimations === 'function') syncBoothAttractAnimations(); } catch (e) { }
    };
    var onKey = function (ev) { if (ev.key === 'Escape') closeAll(); };
    document.addEventListener('keydown', onKey);

    var showIntro = function () {
      clearT();
      busy = false;
      if (cdEl) cdEl.hidden = true;
      if (luEl) { luEl.hidden = true; luEl.classList.remove('on'); }
      if (flEl) flEl.classList.remove('on');
      if (ui) ui.hidden = false;
      if (style === 'minimal') {
        if (sp) { sp.classList.remove('on', 'leaving', 'is-curtain', 'is-go'); sp.hidden = true; }
        phase = 'mirror';
        if (stepBadge) stepBadge.textContent = 'Step 1 / 2 · Live Mirror';
        if (capEl) capEl.textContent = 'Tap "Tap to start" (or screen) to preview countdown →';
        return;
      }
      phase = 'intro';
      if (sp) {
        var st = sp.querySelector('.pb-rs-title'); if (st) st.textContent = meta.title;
        sp.classList.remove('on', 'leaving', 'is-curtain', 'is-go');
        if (style === 'curtain') sp.classList.add('is-curtain');
        sp.hidden = false;
        void sp.offsetWidth;
        sp.classList.add('on');
      }
      if (stepBadge) stepBadge.textContent = 'Step 1 / 3 · Intro Splash';
      if (capEl) capEl.textContent = 'Waiting for tap — tap screen to reveal live mirror →';
    };

    var revealMirror = function () {
      if (busy) return;
      busy = true;
      clearT();
      var exitMs = style === 'curtain' ? 540 : 420;
      if (sp) sp.classList.add('leaving');
      timers.push(setTimeout(function () {
        if (sp) { sp.classList.remove('on', 'leaving', 'is-curtain'); sp.hidden = true; }
        phase = 'mirror';
        busy = false;
        if (stepBadge) stepBadge.textContent = 'Step 2 / 3 · Live Mirror Ready';
        if (capEl) capEl.textContent = 'Waiting for tap — tap "Tap to start" (or screen) →';
      }, exitMs));
    };

    // "Tap to start": chime, then straight into the countdown (as in a real session).
    var startCountdown = function () {
      if (busy) return;
      if (typeof fxStartChime === 'function') { try { fxStartChime(); } catch (e2) { } }
      runCountdownDemo();
    };

    var runCountdownDemo = function () {
      if (busy) return;
      busy = true;
      clearT();
      if (ui) ui.hidden = true;
      if (sp && !sp.hidden) {
        sp.classList.add('leaving');
        timers.push(setTimeout(function () { sp.classList.remove('on', 'leaving', 'is-go'); sp.hidden = true; }, 380));
      }
      phase = 'countdown';
      if (stepBadge) stepBadge.textContent = (style === 'minimal' ? 'Step 2 / 2' : 'Step 3 / 3') + ' · Countdown & Look Up';
      if (capEl) capEl.textContent = 'Playing countdown preview…';
      var showTick = function (val, delay) {
        timers.push(setTimeout(function () {
          if (cdEl && cdNum) {
            cdEl.hidden = false;
            cdNum.textContent = String(val);
            cdNum.classList.remove('pop');
            void cdNum.offsetWidth;
            cdNum.classList.add('pop');
          }
        }, delay));
      };
      showTick(3, 360);
      showTick(2, 1160);
      showTick(1, 1960);
      timers.push(setTimeout(function () {
        if (cdEl) cdEl.hidden = true;
        if (luEl) { luEl.hidden = false; luEl.classList.remove('on'); void luEl.offsetWidth; luEl.classList.add('on'); }
      }, 2760));
      timers.push(setTimeout(function () {
        if (luEl) { luEl.classList.remove('on'); luEl.hidden = true; }
        if (flEl) flEl.classList.add('on');
        if (typeof fxShutter === 'function') { try { fxShutter(); } catch (e3) { } }
      }, 3650));
      timers.push(setTimeout(function () {
        if (flEl) flEl.classList.remove('on');
        phase = 'done';
        busy = false;
        if (stepBadge) stepBadge.textContent = 'Preview complete ✓';
        if (capEl) capEl.textContent = 'Tap screen to replay from Step 1 · or press ✕ Close';
      }, 4100));
    };

    var advance = function (e) {
      if (e) e.stopPropagation();
      if (busy) return;
      if (phase === 'intro') revealMirror();
      else if (phase === 'mirror') startCountdown();
      else if (phase === 'done') showIntro();
    };

    if (stage) stage.addEventListener('click', advance);
    var replayBtn = ov.querySelector('#pbDemoReplayBtn');
    if (replayBtn) replayBtn.addEventListener('click', function (e) { e.stopPropagation(); showIntro(); });
    var closeBtn = ov.querySelector('#pbDemoCloseBtn');
    if (closeBtn) closeBtn.addEventListener('click', function (e) { e.stopPropagation(); closeAll(); });
    ov.addEventListener('click', function (e) { if (e.target === ov) closeAll(); });

    showIntro();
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

function pbBurstConfetti(container, win, opts) {
  if (!container || (pbReducedMotion() && !(opts && opts.force))) return;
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
    cv.classList.toggle('pb-force-show', !!(opts && opts.force));
    cv.style.display = 'block';
    var ctx = cv.getContext('2d');
    if (!ctx) { pbReleaseAnimCanvas(cv); return; }
    var themeMeta = pbReadyThemeMeta(readyIntroTheme, 4, false);
    var vivid = ['#FF3366', '#FFB800', '#2563EB', '#10B981', '#9333EA', '#F97316'];
    var pal = themeMeta.confetti ? themeMeta.confetti.concat(vivid) : vivid.concat(pbAnimPalette().colors);
    var hasOrigin = !!(opts && isFinite(opts.ox) && isFinite(opts.oy));
    var ox = hasOrigin ? W * Math.max(0.08, Math.min(0.92, Number(opts.ox))) : 0;
    var oy = hasOrigin ? H * Math.max(0.15, Math.min(0.85, Number(opts.oy))) : 0;
    var parts = [];
    var burstN = tier === 'ultra-lite' ? 22 : (tier === 'lite' ? 32 : 48);
    var baseMin = Math.min(W, H);
    for (var i = 0; i < burstN; i++) {
      var px, py, vx, vy;
      if (hasOrigin) {
        var fan = -Math.PI * 0.92 + Math.random() * Math.PI * 0.84; // upward & outward fountain from photo center
        var fSpd = (0.42 + Math.random() * 0.72) * baseMin;
        px = ox + (Math.random() - 0.5) * W * 0.12;
        py = oy + (Math.random() - 0.5) * H * 0.14;
        vx = Math.cos(fan) * fSpd * 1.15;
        vy = Math.sin(fan) * fSpd - baseMin * 0.16;
      } else {
        var left = i % 2 === 0;
        var ang = left ? (-0.28 - Math.random() * 0.72) : (Math.PI + 0.28 + Math.random() * 0.72);
        var spd = (0.42 + Math.random() * 0.58) * baseMin;
        px = left ? W * 0.08 : W * 0.92;
        py = H * 0.40 + Math.random() * H * 0.16;
        vx = Math.cos(ang) * spd;
        vy = Math.sin(ang) * spd - baseMin * 0.12;
      }
      parts.push({
        x: px,
        y: py,
        vx: vx,
        vy: vy,
        w: 7 + Math.random() * 6,
        h: 4.5 + Math.random() * 4,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 10,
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
      if (el > 2.2) {
        pbStopConfettiCanvas(cv);
        return;
      }
      var dt = Math.min(0.05, Math.max(0.008, (now - lastT) / 1000));
      lastT = now;
      ctx.clearRect(0, 0, W, H);
      var fade = el > 1.6 ? Math.max(0, 1 - (el - 1.6) / 0.6) : 1;
      for (var k = 0; k < parts.length; k++) {
        var p = parts[k];
        p.vy += baseMin * 1.05 * dt;
        p.vx *= 0.986;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;
        p.flip += 7.5 * dt;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(Math.max(0.22, Math.abs(Math.cos(p.flip))), 1);
        ctx.globalAlpha = fade * 0.95;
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
var _pbPvRevealTimers = [];
function pbClearPreviewReveal() {
  window._pbPvRevealUntil = 0;
  while (_pbPvRevealTimers.length) {
    try { clearTimeout(_pbPvRevealTimers.pop()); } catch (e) { }
  }
  try {
    var frame = document.getElementById('afterPvFrame');
    if (frame) {
      frame.classList.remove('pb-reveal-playing', 'pb-anim-receipt-feed', 'pb-anim-studio-slide', 'pb-anim-polaroid', 'pb-anim-flash-confetti', 'pb-receipt-done');
      var ov = frame.querySelector('#pbAfterRevealOv');
      if (ov) {
        var cv = ov.querySelector('.pb-confetti-cv');
        if (cv) pbStopConfettiCanvas(cv);
        if (ov.parentNode) ov.parentNode.removeChild(ov);
      }
    }
  } catch (e) { }
}
window.pbClearPreviewReveal = pbClearPreviewReveal;

function pbClearResultAnimations() {
  while (_pbRevealTimers.length) {
    try { clearTimeout(_pbRevealTimers.pop()); } catch (e) { }
  }
  pbClearPreviewReveal();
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

function pbApplyRevealToTarget(frameEl, slotEl, sheenEl, style, win, withSound, force) {
  if (!frameEl || style === 'none' || (pbReducedMotion() && !force)) return;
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
    }, 2150));
    _pbRevealTimers.push(setTimeout(function () {
      if (slotEl) slotEl.classList.remove('on', 'retract');
      frameEl.classList.remove(cls, 'pb-receipt-done');
    }, 2750));
  } else if (style === 'studio-slide') {
    if (sheenEl) {
      sheenEl.classList.add('on');
      _pbRevealTimers.push(setTimeout(function () { sheenEl.classList.remove('on'); }, 1750));
    }
    _pbRevealTimers.push(setTimeout(function () { frameEl.classList.remove(cls); }, 1850));
  } else if (style === 'polaroid') {
    if (sheenEl) {
      sheenEl.classList.add('is-develop');
      _pbRevealTimers.push(setTimeout(function () { sheenEl.classList.remove('is-develop'); }, 2050));
    }
    _pbRevealTimers.push(setTimeout(function () { frameEl.classList.remove(cls); }, 2150));
  } else if (style === 'flash-confetti') {
    if (sheenEl) {
      sheenEl.classList.add('is-flash');
      _pbRevealTimers.push(setTimeout(function () { sheenEl.classList.remove('is-flash'); }, 720));
    }
    pbBurstConfetti(frameEl, win || window, { force: !!force });
    _pbRevealTimers.push(setTimeout(function () { frameEl.classList.remove(cls); }, 2250));
  }
}

function pbPlayResultReveal(opts) {
  var style = (opts && opts.style) ? pbValidResultAnim(opts.style) : pbResolveResultAnim();
  if (style === 'none' || pbReducedMotion()) return;
  pbClearResultAnimations();
  var sf = document.getElementById('stageFrame');
  var slot = document.getElementById('pbReceiptSlot');
  var sheen = document.getElementById('pbPrintSheen');
  pbApplyRevealToTarget(sf, slot, sheen, style, window, !(opts && opts.silent), false);

  var qov = document.getElementById('qrPopOv');
  var qSlot = document.getElementById('pbQrReceiptSlot');
  if (qov && !qov.hidden) {
    pbApplyRevealToTarget(qov, qSlot, null, style, window, false, false);
  }
  if (typeof guestCall === 'function') guestCall('reveal', style);
}

// Live preview test button inside Setup -> Result & QR screen (animates ONLY the finished photo layout in place!)
function pbPreviewResultReveal() {
  var frame = document.getElementById('afterPvFrame');
  if (!frame) return;
  var style = pbResolveResultAnim();
  if (style === 'none') {
    pbClearPreviewReveal();
    if (typeof showToast === 'function') showToast('Result animation is set to Off — pick a style above to preview.', 2600);
    return;
  }
  pbClearPreviewReveal();
  try { if (typeof afterPreviewTimer !== 'undefined') clearTimeout(afterPreviewTimer); } catch (e) { }

  var assets = null, errMsg = '';
  try {
    if (typeof renderAfterPreview === 'function') assets = renderAfterPreview({ skipSample: true, returnAssets: true });
    else if (typeof window.pbGetAfterRevealAssets === 'function') assets = window.pbGetAfterRevealAssets();
  } catch (e) { assets = null; errMsg = String(e && e.message || e); }
  window._pbLastRevealDiag = { style: style, hasAssets: !!assets, hasBg: !!(assets && assets.bgUrl), hasPhoto: !!(assets && assets.photoUrl), hasRect: !!(assets && assets.rect), err: errMsg };

  if (!assets || !assets.bgUrl || !assets.photoUrl || !assets.rect) {
    // Fallback if assets unavailable — force=true so explicit operator preview always plays
    var fbSlot = frame.querySelector('.pb-receipt-slot');
    if (!fbSlot) {
      fbSlot = document.createElement('div');
      fbSlot.className = 'pb-receipt-slot is-preview';
      fbSlot.setAttribute('role', 'presentation');
      fbSlot.innerHTML = '<div class="pb-rs-lip"><i></i><span>THERMAL FEED</span></div>';
      frame.appendChild(fbSlot);
    }
    var fbSheen = frame.querySelector('.pb-print-sheen');
    if (!fbSheen) {
      fbSheen = document.createElement('div');
      fbSheen.className = 'pb-print-sheen';
      fbSheen.setAttribute('role', 'presentation');
      frame.appendChild(fbSheen);
    }
    pbApplyRevealToTarget(frame, fbSlot, fbSheen, style, window, true, true);
    return;
  }

  var r = assets.rect;
  var ov = document.createElement('div');
  ov.id = 'pbAfterRevealOv';
  ov.className = 'pb-ar-ov';
  ov.setAttribute('role', 'presentation');

  var bgImg = document.createElement('img');
  bgImg.className = 'pb-ar-bg';
  bgImg.alt = '';
  bgImg.src = assets.bgUrl;
  ov.appendChild(bgImg);

  var stage = document.createElement('div');
  stage.className = 'pb-ar-stage';
  stage.style.left = r.xPct.toFixed(2) + '%';
  stage.style.top = r.yPct.toFixed(2) + '%';
  stage.style.width = r.wPct.toFixed(2) + '%';
  stage.style.height = r.hPct.toFixed(2) + '%';

  var wrap = document.createElement('div');
  wrap.className = 'pb-ar-photo-wrap';
  if (r.brPct > 0.1) wrap.style.borderRadius = (r.brPct * (frame.clientWidth || 400) / 100).toFixed(1) + 'px';

  var phImg = document.createElement('img');
  phImg.className = 'pb-ar-photo' + (r.fit === 'cover' ? ' is-cover' : '');
  phImg.alt = '';
  phImg.src = assets.photoUrl;
  wrap.appendChild(phImg);

  var sheen = document.createElement('div');
  sheen.className = 'pb-print-sheen';
  wrap.appendChild(sheen);

  stage.appendChild(wrap);
  ov.appendChild(stage);

  var slot = null;
  if (style === 'receipt-feed') {
    slot = document.createElement('div');
    slot.className = 'pb-receipt-slot is-preview';
    slot.setAttribute('role', 'presentation');
    slot.innerHTML = '<div class="pb-rs-lip"><i></i><span>THERMAL FEED</span></div>';
    var cxPct = r.xPct + r.wPct / 2;
    var slotW = Math.min(90, Math.max(24, r.wPct + 10));
    var halfW = slotW / 2;
    var clampedCx = Math.max(halfW + 1, Math.min(99 - halfW, cxPct));
    slot.style.left = clampedCx.toFixed(2) + '%';
    slot.style.top = Math.max(0, r.yPct - 1.5).toFixed(2) + '%';
    slot.style.width = slotW.toFixed(2) + '%';
    ov.appendChild(slot);
  }

  frame.classList.add('pb-reveal-playing');
  frame.appendChild(ov);

  void stage.offsetWidth;
  stage.classList.add('pb-anim-' + style);

  var endMs = 1950;
  if (style === 'receipt-feed') {
    if (slot) slot.classList.add('on');
    if (typeof fxReceiptFeed === 'function') {
      try { fxReceiptFeed(); } catch (e) { }
    }
    _pbPvRevealTimers.push(setTimeout(function () {
      if (slot) slot.classList.add('retract');
      stage.classList.add('pb-receipt-done');
    }, 2120));
    endMs = 2620;
  } else if (style === 'studio-slide') {
    sheen.classList.add('on');
    endMs = 1850;
  } else if (style === 'polaroid') {
    sheen.classList.add('is-develop');
    endMs = 2150;
  } else if (style === 'flash-confetti') {
    sheen.classList.add('is-flash');
    pbBurstConfetti(ov, window, { ox: (r.xPct + r.wPct / 2) / 100, oy: (r.yPct + r.hPct / 2) / 100, force: true });
    endMs = 2250;
  }

  window._pbPvRevealUntil = Date.now() + endMs + 260;
  _pbPvRevealTimers.push(setTimeout(function () {
    ov.classList.add('pb-ar-out');
  }, endMs));
  _pbPvRevealTimers.push(setTimeout(function () {
    pbClearPreviewReveal();
  }, endMs + 240));
}
window.pbPreviewResultReveal = pbPreviewResultReveal;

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
      _pbPrintBeatTimer = setTimeout(pbHidePrintBeat, 3400);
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
  var sumEl = document.getElementById('welcomeAnimSummary');
  if (hint || sumEl) {
    var names = {
      'bokeh': 'Golden Bokeh', 'confetti': 'Balloons & Confetti', 'aurora': 'Liquid Aurora',
      'coquette': 'Coquette Bows', 'y2k': 'Y2K Chrome Holo', 'film': '35mm Film Leaks',
      'spotlight': 'Red Carpet Glam', 'receipt-live': 'Receipt Ticker',
      'christmas': 'Christmas Snow & Lights', 'newyear': 'New Year Fireworks',
      'wedding': 'Wedding Petals & Gold', 'valentine': 'Valentine Hearts',
      'halloween': 'Halloween Spooky Glow', 'graduation': 'Graduation Caps & Gold', 'none': 'Off'
    };
    var resolved = pbResolveWelcomeAnim();
    if (sumEl) {
      sumEl.textContent = welcomeAnimStyle === 'auto'
        ? ('✨ Auto (' + (names[resolved] || resolved) + ')')
        : (welcomeAnimStyle === 'none' ? 'Off (Static)' : (names[welcomeAnimStyle] || welcomeAnimStyle));
    }
    if (hint) {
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
        'christmas': 'Twinkling Christmas fairy lights across the top with softly drifting snowflakes.',
        'newyear': 'Festive champagne bubbles and golden midnight fireworks bursts.',
        'wedding': 'Romantic drifting rose-ivory petals and warm champagne gold shimmer.',
        'valentine': 'Floating ruby and blush hearts with twinkling romantic sparkles.',
        'halloween': 'Gliding spooky bat silhouettes with rising pumpkin-amber and violet embers.',
        'graduation': 'Floating graduation mortarboard caps with celebratory gold confetti and stars.',
        'none': 'Static welcome screen with no ambient motion.'
      };
      hint.textContent = labels[welcomeAnimStyle] || labels.auto;
    }
  }
  setReadyIntroThemeUI(readyIntroTheme);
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

function setReadyIntroThemeUI(val) {
  readyIntroTheme = pbValidReadyTheme(val);
  var chips = document.getElementById('readyIntroThemeChips');
  if (chips) {
    [].forEach.call(chips.querySelectorAll('.chip'), function (c) {
      c.classList.toggle('active', c.dataset.readyTheme === readyIntroTheme);
    });
  }
  var hint = document.getElementById('readyIntroThemeHint');
  if (hint) {
    var tNames = {
      'classic': 'Studio Pop', 'christmas': 'Christmas', 'newyear': 'New Year',
      'wedding': 'Wedding & Gala', 'birthday': 'Birthday Party', 'valentine': 'Valentine / Love',
      'halloween': 'Halloween', 'graduation': 'Graduation', 'fiesta': 'Tropical / Fiesta'
    };
    var res = pbResolveReadyTheme();
    hint.textContent = readyIntroTheme === 'auto'
      ? ('Auto (currently: ' + (tNames[res] || 'Studio Pop') + ') — automatically matches your Welcome screen animation & colors.')
      : ('Active theme: ' + (tNames[readyIntroTheme] || readyIntroTheme) + ' — styles the "ARE YOU READY?" intro and the "Tap to start" button.');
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
      if (b.dataset.anim === 'auto') pbAllowWelcomeMotion();
      if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
    });
  }
  var floatCb = document.getElementById('welcomeFloatSampleToggle');
  if (floatCb) {
    floatCb.addEventListener('change', function () {
      setWelcomeFloatSampleUI(floatCb.checked);
      if (floatCb.checked) pbAllowWelcomeMotion();
      if (typeof scheduleWelcomeRender === 'function') scheduleWelcomeRender();
      if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
    });
  }
  var stillCb = document.getElementById('welcomeStillToggle'), stillRow = document.getElementById('welcomeStillRow');
  if (stillCb && stillRow && typeof DESKTOP !== 'undefined' && DESKTOP) {
    stillRow.style.display = '';
    stillCb.checked = pbStillWelcome();
    stillCb.addEventListener('change', function () { pbSetStillWelcome(stillCb.checked); });
  }
  // Hide the welcome screen while the Photographer desk covers it (nothing of it can be seen), and bring it back after.
  var deskOv = document.getElementById('deskOverlay');
  if (deskOv && typeof MutationObserver === 'function') {
    var deskOverApply = function () {
      document.body.classList.toggle('pb-desk-over', !deskOv.hidden);
      syncBoothAttractAnimations();
    };
    new MutationObserver(deskOverApply).observe(deskOv, { attributes: true, attributeFilter: ['hidden'] });
    deskOverApply();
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
  var riThemeChips = document.getElementById('readyIntroThemeChips');
  if (riThemeChips) {
    riThemeChips.addEventListener('click', function (e) {
      var b = e.target.closest('[data-ready-theme]'); if (!b) return;
      setReadyIntroThemeUI(b.dataset.readyTheme);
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
      if (b.dataset.resAnim === 'none') pbClearPreviewReveal();
      else pbPreviewResultReveal();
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
  try {
    if (document.documentElement && document.documentElement.classList) {
      document.documentElement.classList.toggle('pb-low-ram', pbPerfTier() === 'ultra-lite');
    }
  } catch (e) { }
  window.addEventListener('pb-memory-pressure', pbFreeAnimationsForMemoryPressure);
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
  setReadyIntroThemeUI(readyIntroTheme);
  setResultAnimStyleUI(resultAnimStyle);
  setPrintThankYouUI(printThankYouOn);
}
