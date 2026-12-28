// ---- Tablet Guest Screen + Camera Bridge (Android / Huawei MatePad Pro) ----
// These are `var` on purpose, not const/let. This file is pasted in the middle of the booth script, but guestRender() and
// the camera-list code run earlier, during start-up, and they call tabletGuestOpen() / tabletCamAvailable() and use
// `typeof TABLET_CAM_ID`. A const/let that is not set yet throws "Cannot access ... before initialization" on the laptop
// app (DESKTOP is true there), which stops the whole booth script and leaves "Tap to start" with no click handler (1.1.73).
var TABLET_CAM_ID = 'tablet-bridge';
var HELPER_BRIDGE_BASE = 'http://127.0.0.1:17321/bridge-ctrl';
var tabletBridge = {
  mode: '',          // 'desktop' (Electron IPC) or 'helper' (online Web Booth via Print Helper)
  api: null,
  webLaptop: false,
  helperState: '',   // '', 'ready', 'missing', 'outdated'
  info: null,
  port: 0,
  connected: false,
  camConnected: false,
  guestConnected: false,
  deviceName: '',
  facing: 'front',
  width: 0,
  height: 0,
  voiceOk: false,   // the tablet said it can speak the countdown (its voice list came in as the "voiceCaps" action)
  voices: { en: [], fil: [] },   // the tablet's own voices: [{ name, lang, localService }]
  soundOk: false,   // the tablet has the sounds decoded and its audio is running (the "soundCaps" action)
  soundSig: '',     // which own sound files the tablet was last sent
  soundOwn: { shut: false, tick: false },   // does the tablet's shutter / beep come from the operator's own file (a little louder)
  stream: null,
  pumpStop: null,
  bgTimer: null,
  bgSending: false,
  bgGen: 0,
  mediaSigs: Object.create(null),
  mediaUrls: Object.create(null),
  mediaUploading: Object.create(null),
  syncQueued: false,
  syncInFlight: false,
  syncDirty: false,
  syncStartedAt: 0,
  syncGen: 0,
  lastError: '',    // why the last screen update could not be built (shown in Setup), '' when it worked
  lastPushAt: 0,
  aspKey: '',
  buildSeq: 0,      // each picture of the screen that is built gets the next number...
  pushedSeq: 0,     // ...and an older one is never sent after a newer one went out
  reviewSrc: '',    // the photo just taken, shown between shots (Setup: show each photo after it is taken)
  wasUsingCam: false, // remembers tablet camera across a brief Wi-Fi drop so it auto-reclaims on reconnect
  viewport: null,    // guest tablet WebView size { vw, vh } reported by viewportCaps
  welCache: null     // cached welcome card rendered at tablet aspect { key, url, wa }
};

function activeBridgeApi() { return (window.pb4u && window.pb4u.bridge) || (tabletBridge && tabletBridge.api) || null; }
function tabletBridgeReady() { return !!(DESKTOP || (tabletBridge && tabletBridge.mode === 'helper')); }
function tabletBridgeLocalBase() {
  if (tabletBridge && tabletBridge.mode === 'helper') return HELPER_BRIDGE_BASE;
  return (tabletBridge && tabletBridge.port) ? ('http://127.0.0.1:' + tabletBridge.port + '/bridge-local') : '';
}
function tabletGuestOpen() { return !!(tabletBridgeReady() && tabletBridge && tabletBridge.guestConnected); }
function tabletCamAvailable() { return !!(tabletBridgeReady() && tabletBridge && tabletBridge.camConnected && tabletBridge.port); }
function tabletCamOptionLabel() {
  const nm = tabletBridge.deviceName || 'Tablet';
  const side = tabletBridge.facing === 'back' ? 'Rear' : 'Front';
  return 'Tablet Camera · ' + nm + ' (' + side + ')';
}
// ---- The spoken countdown on the tablet ----
// When the tablet's guest screen is connected and the tablet can speak (the guest page sends its voice list as the "voiceCaps" action),
// the tablet says "Get ready... Three, Two, One... Smile!" and the laptop stays quiet. The booth's voice code (voiceEngine, voicesFor,
// voiceSay, voiceStop in the sound section) asks the functions below. No guest screen, or a tablet with no voice = the laptop's own voice.
function tabletVoiceOn() { return !!(tabletGuestOpen() && tabletBridge.voiceOk); }
function tabletVoiceList(lang) {
  const l = tabletBridge.voices && tabletBridge.voices[lang === 'fil' ? 'fil' : 'en'];
  return Array.isArray(l) ? l : [];
}
function tabletVoiceCaps(act) {
  const clean = (arr) => (Array.isArray(arr) ? arr : []).slice(0, 100).filter((v) => v && v.name)
    .map((v) => ({ name: String(v.name), lang: String(v.lang || ''), localService: !!v.localService }));
  const v = (act && act.voices) || {};
  tabletBridge.voices = { en: clean(v.en), fil: clean(v.fil) };
  tabletBridge.voiceOk = tabletBridge.voices.en.length > 0;
  try { if (typeof refreshFxUI === 'function') refreshFxUI(); } catch (e) { }
}
function tabletVoiceSend(text, lang, name, vol, opts) {
  const api = activeBridgeApi();
  if (!tabletVoiceOn() || !api) return false;
  var rate = opts && Number(opts.rate) > 0 ? Math.max(0.8, Math.min(1.25, Number(opts.rate))) : 1;
  var pitch = opts && Number(opts.pitch) > 0 ? Math.max(0.8, Math.min(1.35, Number(opts.pitch))) : 1;
  try {
    api.sendEvent({ type: 'voice', text: String(text), lang: lang === 'fil' ? 'fil' : 'en', name: name || '', vol: vol, rate: rate, pitch: pitch });
    return true;
  } catch (e) { return false; }
}
function tabletVoiceStop() {
  const api = activeBridgeApi();
  if (!tabletGuestOpen() || !api) return;
  try { api.sendEvent({ type: 'voiceStop' }); } catch (e) { }
}

// ---- Beeps, "Pose" chime, start chime and the shutter click on the tablet ----
// The booth's built-in sounds (sound/fx-sounds.js) and the operator's own sound files go to the tablet's guest page once as small WAV files
// (a "sounds" message). When the tablet has decoded them and its audio is running it reports "soundCaps"; from then on the booth's sound
// functions (fxBeep, fxPose, fxShutter, fxStartChime) send a "sound" message for each one and the laptop stays quiet. No guest screen, or a
// tablet whose audio is still locked (a browser that wants a tap first): the laptop plays them as before.
function tabletSoundOn() { return !!(tabletGuestOpen() && tabletBridge.soundOk); }
function tabletSoundPlay(kind) {
  const api = activeBridgeApi();
  if (!tabletSoundOn() || !api) return false;
  const own = kind === 'shut' ? tabletBridge.soundOwn.shut : (kind === 'b1' || kind === 'b2') ? tabletBridge.soundOwn.tick : false;
  try {
    api.sendEvent({ type: 'sound', kind: kind, vol: Number((fx.vol * (own ? 1.1 : 1)).toFixed(3)) });
    return true;
  } catch (e) { return false; }
}
function tabletSoundPack() {
  const own = (o) => { const rec = o && typeof ASSETS !== 'undefined' && ASSETS[o.id]; return rec && rec.url ? rec.url : ''; };
  const sh = own(fx.sShut), tk = own(fx.sTick);
  return {
    sig: (sh ? fx.sShut.id : '') + '|' + (tk ? fx.sTick.id : ''),
    own: { shut: !!sh, tick: !!tk },
    sounds: { shut: sh || fxWavUrl('shut'), b1: tk || fxWavUrl('b1'), b2: tk || fxWavUrl('b2'), pose: fxWavUrl('pose'), chime: fxWavUrl('chime') }
  };
}
function tabletSoundSync(force) {
  const api = activeBridgeApi();
  if (!tabletGuestOpen() || !api) return;
  try {
    const p = tabletSoundPack();
    if (!force && p.sig === tabletBridge.soundSig) return;
    tabletBridge.soundSig = p.sig;
    tabletBridge.soundOwn = p.own;
    api.sendEvent({ type: 'sounds', sig: p.sig, sounds: p.sounds });
  } catch (e) { }
}
function tabletSoundCaps(act) { tabletBridge.soundOk = !!(act && act.ok); }

// Makes sure the camera menu has the tablet in it without waiting for the system's camera list (see renderTabletBridgeSetup).
function tabletEnsureOption() {
  if (!tabletCamAvailable()) return;
  if (Array.from(cameraSelect.options).some(o => o.value === TABLET_CAM_ID)) return;
  Array.from(cameraSelect.options).filter(o => !o.value).forEach(o => o.remove());   // the "Loading cameras…" placeholder
  const opt = document.createElement('option');
  opt.value = TABLET_CAM_ID;
  opt.textContent = tabletCamOptionLabel();
  cameraSelect.appendChild(opt);
}

// A cheap fingerprint of a picture address: its length and a hash of about 64 characters spread over all of it. (The start of
// two different JPEGs is the same, so the old start-and-length check could show the previous guest's photo.)
function tabletPicSig(src) {
  const t = String(src);
  const step = Math.max(1, Math.floor(t.length / 64));
  let h = 0;
  for (let i = 0; i < t.length; i += step) h = (h * 31 + t.charCodeAt(i)) | 0;
  return t.length + ':' + h;
}
// The shape of the guest picture (ga) and of one photo in the side strip (film), worked out the way applyStageAspect() does it for the
// laptop's own guest window: the finished strip's shape, the camera shape (with a highlight box) when "Show the whole camera picture"
// is on while shooting, otherwise the shot's box while shooting, and the camera's shape between guests.
// (This used to call a function called layoutBoxAspect that the booth does not have, so building the screen state threw every
// time and the tablet never got a screen state: no shot preview, no QR code, no sizes. The error was swallowed.)
function tabletGuestAspects() {
  let film = 0.8, ga = 1.3333, box = 0.8, full = false;
  try { film = currentBoxAspect(); box = film; } catch (e) { }
  try {
    const cam = camAspect();
    try { if (state === 'capturing') box = shotBoxAspect(stageShot); } catch (e) { }
    let strip = false;
    try { strip = (state === 'result' || !!(sess && sess.reviewing)) && previewCanvas.width > 0 && previewCanvas.style.display !== 'none'; } catch (e) { }
    const fullView = typeof liveFullOn !== 'undefined' && !!liveFullOn && state === 'capturing';
    const camV = fullView && typeof camViewAspect === 'function' ? camViewAspect() : cam;
    full = !!(fullView && !strip);
    ga = strip ? previewCanvas.width / previewCanvas.height : (state === 'capturing' ? (fullView ? camV : box) : cam);
  } catch (e) { }
  return { ga: ga > 0 ? ga : 1.3333, film: film > 0 ? film : 0.8, box: box > 0 ? box : 0.8, full };
}
// Called by applyStageAspect(): send the screen again when the shapes or the photo-area highlight changed.
function tabletBridgeAspect() {
  if (!tabletGuestOpen()) return;
  const a = tabletGuestAspects();
  const key = a.ga.toFixed(4) + '|' + a.film.toFixed(4) + '|' + (a.full ? a.box.toFixed(4) : '0');
  if (tabletBridge.aspKey !== key) { tabletBridge.aspKey = key; tabletBridgeSync(); }
}
// The booth's size and opacity settings for the countdown, the buttons and the photo strip (Setup: Display & monitor size,
// Resize on the guest screen). They are CSS variables on the booth page; the guest screen reads the same ones.
function tabletUiVars() {
  const rs = document.documentElement.style, o = {};
  ['cd', 'btn', 'film'].forEach((k) => {
    const sc = parseFloat(rs.getPropertyValue('--ui-' + k + '-scale')), op = parseFloat(rs.getPropertyValue('--ui-' + k + '-opacity'));
    o[k] = sc > 0 ? sc : 1;
    o[k + 'Op'] = op > 0 ? op : (k === 'cd' ? 0.6 : 1);   // the countdown starts at 60%
  });
  o.filter = typeof getUiFilterScale === 'function' ? getUiFilterScale() : 1;
  o.pick = typeof getUiPickScale === 'function' ? getUiPickScale() : 1;
  o.filmPos = typeof getUiFilmPos === 'function' ? getUiFilmPos() : 'bottom';
  o.cdPos = typeof getUiCdPos === 'function' ? getUiCdPos() : 'center';
  return o;
}
// True when a picture has no see-through parts (checked on a small copy), so it can be sent as a JPEG.
function tabletPicOpaque(bmp) {
  let c = null;
  try {
    c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(bmp, 0, 0, 64, 64);
    const d = x.getImageData(0, 0, 64, 64).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return false;
    return true;
  } catch (e) { return false; }
  finally { if (c) { try { c.width = 0; c.height = 0; } catch (e) { } } }
}
// Encodes a live canvas directly into a scaled JPEG Blob (<= maxDim on its longest side) without first building a
// full-resolution data URL or decoding a full-size ImageBitmap. Always frees its temporary scratch canvas.
async function tabletCanvasToScaledJpegBlob(canvas, maxDim, quality) {
  const w = Number(canvas && canvas.width) || 0, h = Number(canvas && canvas.height) || 0;
  if (!w || !h) return null;
  const s = (maxDim && Math.max(w, h) > maxDim) ? (maxDim / Math.max(w, h)) : 1;
  const c = document.createElement('canvas');
  try {
    c.width = Math.max(1, Math.round(w * s));
    c.height = Math.max(1, Math.round(h * s));
    const ctx = c.getContext('2d', { alpha: false }) || c.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, c.width, c.height);
    return await new Promise((res) => {
      try { c.toBlob((b) => res(b || null), 'image/jpeg', quality); } catch (e) { res(null); }
    });
  } catch (e) {
    return null;
  } finally {
    try { c.width = 0; c.height = 0; } catch (e) { }
  }
}
async function tabletPostMediaBlob(slot, blob, mime, sig) {
  try {
    const base = tabletBridgeLocalBase();
    if (!base || !blob) return '';
    const reqInit = {
      method: 'POST',
      headers: { 'content-type': (blob && blob.type) || mime || 'image/jpeg' },
      body: blob
    };
    if (typeof AbortSignal !== 'undefined' && AbortSignal && typeof AbortSignal.timeout === 'function') {
      reqInit.signal = AbortSignal.timeout(8000);
    }
    const resp = await fetch(base + '/media/' + encodeURIComponent(slot), reqInit);
    if (resp.ok) {
      const j = await resp.json();
      const out = '/media/' + encodeURIComponent(slot) + '?v=' + (j.seq || Date.now());
      tabletBridge.mediaSigs[slot] = sig;
      tabletBridge.mediaUrls[slot] = out;
      return out;
    }
  } catch (e) { /* ignore upload error */ }
  return '';
}
// Sends a live canvas (such as the 4500x3000 result picture) to the bridge at tablet display size (<= maxDim).
// When the canvas carries a draw revision (_pbRev, bumped on every redraw of previewCanvas), repeat screen updates on the
// result screen (QR updates, print status, pop-up phase, GIF caption) skip encoding completely. Falls back to
// tabletBridgeUploadMedia() in test sandboxes whose stand-in canvas has no 2D context / toBlob.
async function tabletBridgeUploadCanvas(slot, canvas, maxDim, quality) {
  if (!tabletBridgeLocalBase() || !canvas) return '';
  const w = Number(canvas.width) || 0, h = Number(canvas.height) || 0;
  const q = (typeof quality === 'number' && quality > 0 && quality <= 1) ? quality : 0.85;
  const lim = Number(maxDim) > 0 ? Number(maxDim) : 1800;
  let canScaleDirect = false;
  if (w > 0 && h > 0 && typeof document !== 'undefined' && document && typeof document.createElement === 'function') {
    try {
      const probe = document.createElement('canvas');
      canScaleDirect = !!(probe && typeof probe.getContext === 'function' && typeof probe.toBlob === 'function');
    } catch (e) { canScaleDirect = false; }
  }
  if (!canScaleDirect) {
    if (typeof canvas.toDataURL !== 'function') return '';
    return tabletBridgeUploadMedia(slot, canvas.toDataURL('image/jpeg', q), 'image/jpeg', lim);
  }
  const rev = Number(canvas._pbRev) || 0;
  if (rev > 0) {
    const sig = 'cv:' + rev + ':' + w + 'x' + h + ':' + lim + ':' + q;
    if (tabletBridge.mediaSigs[slot] === sig && tabletBridge.mediaUrls[slot]) return tabletBridge.mediaUrls[slot];
    const cur = tabletBridge.mediaUploading[slot];
    if (cur && cur.sig === sig) return cur.p;
    const after = cur ? cur.p.catch(() => { }) : Promise.resolve();
    const p = (async () => {
      // Scale & encode now while previewCanvas still holds this revision, then serialize POST behind any older upload for this slot.
      const blob = await tabletCanvasToScaledJpegBlob(canvas, lim, q);
      await after;
      if (!blob) return '';
      return tabletPostMediaBlob(slot, blob, 'image/jpeg', sig);
    })().finally(() => {
      const now = tabletBridge.mediaUploading[slot];
      if (now && now.p === p) delete tabletBridge.mediaUploading[slot];
    });
    tabletBridge.mediaUploading[slot] = { sig, p };
    return p;
  }
  // Real canvas without _pbRev: still shrink directly to maxDim before encoding so we never build a full-res data URL.
  const blob = await tabletCanvasToScaledJpegBlob(canvas, lim, q);
  if (!blob) return '';
  let bSig = 'cb:' + blob.size + ':' + w + 'x' + h + ':' + lim + ':' + q;
  try {
    const U8 = typeof window !== 'undefined' && window && window.Uint8Array;
    if (typeof U8 === 'function' && typeof blob.arrayBuffer === 'function') {
      const bytes = new U8(await blob.arrayBuffer());
      const step = Math.max(1, Math.floor(bytes.length / 64));
      let h0 = 0;
      for (let i = 0; i < bytes.length; i += step) h0 = (h0 * 31 + bytes[i]) | 0;
      bSig = 'cb:' + bytes.length + ':' + h0;
    }
  } catch (e) { }
  if (tabletBridge.mediaSigs[slot] === bSig && tabletBridge.mediaUrls[slot]) return tabletBridge.mediaUrls[slot];
  const cur = tabletBridge.mediaUploading[slot];
  if (cur && cur.sig === bSig) return cur.p;
  const after = cur ? cur.p.catch(() => { }) : Promise.resolve();
  const p = after.then(() => tabletPostMediaBlob(slot, blob, 'image/jpeg', bSig)).finally(() => {
    const now = tabletBridge.mediaUploading[slot];
    if (now && now.p === p) delete tabletBridge.mediaUploading[slot];
  });
  tabletBridge.mediaUploading[slot] = { sig: bSig, p };
  return p;
}
// Sends a picture to the laptop's bridge so the tablet can load it. A second request for the same picture waits for the one that is
// already on its way (the old code answered with the previous guest's picture, or none), and a new picture for a slot goes after the
// older one, so the bridge never ends up holding the older picture.
async function tabletBridgeUploadMedia(slot, srcUrl, mime, maxDim) {
  if (!tabletBridgeLocalBase() || !srcUrl) return '';
  const sig = tabletPicSig(srcUrl);
  if (tabletBridge.mediaSigs[slot] === sig && tabletBridge.mediaUrls[slot]) return tabletBridge.mediaUrls[slot];
  const cur = tabletBridge.mediaUploading[slot];
  if (cur && cur.sig === sig) return cur.p;
  const after = cur ? cur.p.catch(() => { }) : Promise.resolve();
  const p = after.then(() => tabletUploadMediaNow(slot, srcUrl, mime, maxDim, sig)).finally(() => {
    const now = tabletBridge.mediaUploading[slot];
    if (now && now.p === p) delete tabletBridge.mediaUploading[slot];
  });
  tabletBridge.mediaUploading[slot] = { sig, p };
  return p;
}
async function tabletUploadMediaNow(slot, srcUrl, mime, maxDim, sig) {
  try {
    let blob;
    if (String(srcUrl).startsWith('data:') || String(srcUrl).startsWith('blob:') || String(srcUrl).startsWith('app:')) {
      const r = await fetch(srcUrl);
      blob = await r.blob();
    } else {
      return srcUrl;
    }
    if (maxDim && typeof createImageBitmap === 'function' && /^image\/(png|jpeg|webp)/i.test(blob.type || '')) {
      const bmp = await createImageBitmap(blob);
      try {
        // A big PNG background (3 MB is common) takes seconds to reach the tablet over Wi-Fi: send it as a JPEG when nothing
        // in it is see-through.
        const heavy = /^resbg/.test(slot) && blob.size > 500000 && !/jpe?g/i.test(blob.type) && tabletPicOpaque(bmp);
        const s = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
        if (s < 1 || heavy) {
          const c = document.createElement('canvas');
          try {
            c.width = Math.max(1, Math.round(bmp.width * s));
            c.height = Math.max(1, Math.round(bmp.height * s));
            const cx = c.getContext('2d');
            cx.imageSmoothingEnabled = true;
            cx.imageSmoothingQuality = 'high';
            cx.drawImage(bmp, 0, 0, c.width, c.height);
            const type = heavy ? 'image/jpeg' : (mime || blob.type || 'image/jpeg');
            const out = await new Promise((res) => c.toBlob(res, type, heavy ? 0.9 : 0.85));
            if (out && (s < 1 || out.size < blob.size)) blob = out;   // same size picture: only when the JPEG really is smaller
          } finally { try { c.width = 0; c.height = 0; } catch (e) { } }
        }
      } finally { try { bmp.close(); } catch (e) { } }
    }
    const base = tabletBridgeLocalBase();
    if (!base) return '';
    const reqInit = {
      method: 'POST',
      headers: { 'content-type': (blob && blob.type) || mime || 'image/jpeg' },
      body: blob
    };
    if (typeof AbortSignal !== 'undefined' && AbortSignal && typeof AbortSignal.timeout === 'function') {
      reqInit.signal = AbortSignal.timeout(String(slot).indexOf('welvid_') === 0 ? 45000 : 8000);
    }
    const resp = await fetch(base + '/media/' + encodeURIComponent(slot), reqInit);
    if (resp.ok) {
      const j = await resp.json();
      const out = '/media/' + encodeURIComponent(slot) + '?v=' + (j.seq || Date.now());
      tabletBridge.mediaSigs[slot] = sig;
      tabletBridge.mediaUrls[slot] = out;
      return out;
    }
  } catch (e) { /* ignore upload error */ }
  return '';   // not sent: show nothing rather than the picture of an earlier guest that is still in this slot
}

function openTabletCameraStream() {
  if (!tabletCamAvailable()) throw new Error('Tablet camera is not connected');
  if (tabletBridge.pumpStop) { try { tabletBridge.pumpStop(); } catch (e) { } tabletBridge.pumpStop = null; }
  const localBase = tabletBridgeLocalBase();
  if (!localBase) throw new Error('Tablet camera bridge is not ready');
  const canvas = document.createElement('canvas');
  canvas.width = (tabletBridge.info && tabletBridge.info.width) || 1280;
  canvas.height = (tabletBridge.info && tabletBridge.info.height) || 960;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(24);
  const track = stream.getVideoTracks()[0];
  let alive = true, seq = 0, fails = 0, dropAt = 0;
  const origStop = track.stop.bind(track);
  const stopAll = () => {
    if (!alive) return;
    alive = false;
    try { origStop(); } catch (e) { }
    try { canvas.width = 0; canvas.height = 0; } catch (e) { }
    if (tabletBridge.stream === stream) tabletBridge.stream = null;
  };
  track.stop = stopAll;
  tabletBridge.pumpStop = stopAll;
  tabletBridge.stream = stream;
  tabletBridge.wasUsingCam = true;
  try { const a0 = activeBridgeApi(); if (a0) a0.camCmd({ type: 'live', on: true }); } catch (e) { }

  (async function pump() {
    while (alive) {
      if (!tabletBridge.camConnected) {
        if (!dropAt) dropAt = Date.now();
        // Survive brief 1–4s Wi-Fi/Huawei reconnect blips without kicking the booth back to the laptop webcam.
        if (Date.now() - dropAt < 4500) {
          await wait(200);
          continue;
        }
        tabletBridge.wasUsingCam = true;
        stopAll();
        try { track.dispatchEvent(new Event('ended')); } catch (e) { }
        return;
      }
      if (dropAt) {
        dropAt = 0;
        seq = 0; // fetch the latest frame immediately after a brief reconnect
        try { const a1 = activeBridgeApi(); if (a1) a1.camCmd({ type: 'live', on: true }); } catch (e) { }
      }
      try {
        const r = await fetch(localBase + '/frame?after=' + seq + '&wait=900', {
          cache: 'no-store',
          signal: AbortSignal.timeout(4000)
        });
        if (r.status === 200) {
          const nextSeq = Number(r.headers.get('x-pb-seq') || 0);
          if (nextSeq) seq = nextSeq;
          const bmp = await createImageBitmap(await r.blob());
          try {
            if (!alive) return;
            if (bmp.width !== canvas.width || bmp.height !== canvas.height) {
              canvas.width = bmp.width; canvas.height = bmp.height;
            }
            ctx.drawImage(bmp, 0, 0);
          } finally {
            try { bmp.close(); } catch (e) { }
          }
          fails = 0;
        } else {
          await wait(25);
        }
      } catch (e) {
        if (!alive) return;
        if (++fails > 25) {
          tabletBridge.wasUsingCam = true;
          stopAll();
          try { track.dispatchEvent(new Event('ended')); } catch (e2) { }
          return;
        }
        await wait(120);
      }
    }
  })();

  return stream;
}

async function captureTabletShot(index) {
  captureFrame(index);
  const localBase = tabletBridgeLocalBase();
  if (!tabletCamAvailable() || !localBase) return;
  const shots = shotCanvases;
  try {
    const r = await fetch(localBase + '/capture', {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(16000)
    });
    if (!r.ok) return;
    const blob = await r.blob();
    if (shotCanvases !== shots || (sess && sess.cancelled)) return;
    const bmp = await createImageBitmap(blob);
    try {
      const sw = bmp.width, sh = bmp.height;
      if (!sw || !sh) return;
      const k = Math.min(1, USB_SHOT_MAX / Math.max(sw, sh));
      const c = document.createElement('canvas');
      c.width = Math.round(sw * k);
      c.height = Math.round(sh * k);
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      if (typeof mirrorOutput === 'function' ? mirrorOutput() : mirrorPreview()) { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
      ctx.drawImage(bmp, 0, 0, sw, sh, 0, 0, c.width, c.height);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      finalizeShotCanvas(c, index);
    } finally { try { bmp.close(); } catch (e) { } }
  } catch (e) {
    console.warn('Tablet full-res shot failed, live frame kept:', e);
  }
}

function tabletGuestPrintState() {
  const result = state === 'result' && shotCanvases.every(Boolean);
  if (!result) return { printShow: false, nextShow: false, printBusy: false };
  const printedFirst = qrPopOn && !hideQrOn && printPrefs.printFirst && willAutoPrint();
  const canPrint = !printSection.classList.contains('hidden') && printPrefs.guestBtn && !!printSize &&
    !(typeof noPrintSession === 'function' && noPrintSession()) && !printedFirst;
  const left = printSize ? maxCopies(printSize) : 0;
  const out = left < 1;
  const lim = printLimits();
  let sub = '';
  if (out) sub = 'Limit reached';
  else if (printQueued > 0) sub = printQueued + (printQueued === 1 ? ' print' : ' prints') + ' in queue';
  else if (lim.se || lim.ev) sub = (left >= MAX_COPIES ? MAX_COPIES + '+' : left) + (left === 1 ? ' print left' : ' prints left');
  return {
    printShow: canPrint,
    printDisabled: !!printing || out,
    printBusy: !!printing,   // "Printing, please hold…" is a long label: the tablet shows it in a smaller size
    printLabel: printing ? printTxt('txtPrinting') : printTxt('txtPrint'),
    printSub: sub,
    printGuestCopies: !!(printPrefs.guestCopies && left > 1),
    printDefaultCopies: Math.max(1, Math.min(Math.max(1, left), printPrefs.copies || 1)),
    printMaxCopies: Math.max(1, left),
    printCopiesTitle: printTxt('txtCopies'),
    printLimitText: (lim.se || lim.ev) ? ('Up to ' + left + (left === 1 ? ' copy' : ' copies') + ' left') : '',
    nextShow: true,
    nextLabel: 'Done'
  };
}

var bridgeRemoteCanvas = null;
function syncRemoteFrameToBridge(active, bgActive) {
  if (active && tabletGuestOpen() && tabletBridge.port) {
    if (!tabletBridge.bgTimer) {
      const myGen = ((tabletBridge.bgGen || 0) + 1) | 0;
      tabletBridge.bgGen = myGen;
      tabletBridge.bgTimer = setInterval(() => {
        if (tabletBridge.bgGen !== myGen || !tabletGuestOpen() || !tabletBridge.port || tabletBridge.bgSending) return;
        const lutCv = (typeof lutLive !== 'undefined' && lutLive && lutLive.canvas && lutLive.canvas.style.display !== 'none') ? lutLive.canvas : null;
        const bgCv = (bgActive && typeof bgLive !== 'undefined' && bgLive && bgLive.canvas && bgLive.canvas.style.display !== 'none') ? bgLive.canvas : null;
        const src = lutCv || bgCv || (typeof camFrameSource === 'function' ? camFrameSource() : null);
        if (!src) return;
        const sw = src.videoWidth || src.width || 0;
        const sh = src.videoHeight || src.height || 0;
        if (!sw || !sh) return;
        let outCanvas = src;
        if ((src !== bgCv && src !== lutCv) || Math.max(sw, sh) > 720) {
          if (!bridgeRemoteCanvas) bridgeRemoteCanvas = document.createElement('canvas');
          const scale = Math.min(1, 720 / Math.max(sw, sh));
          const tw = Math.max(1, Math.round(sw * scale));
          const th = Math.max(1, Math.round(sh * scale));
          if (bridgeRemoteCanvas.width !== tw || bridgeRemoteCanvas.height !== th) {
            bridgeRemoteCanvas.width = tw;
            bridgeRemoteCanvas.height = th;
          }
          const rctx = bridgeRemoteCanvas.getContext('2d', { alpha: false }) || bridgeRemoteCanvas.getContext('2d');
          if (!rctx) return;
          rctx.drawImage(src, 0, 0, tw, th);
          outCanvas = bridgeRemoteCanvas;
        }
        tabletBridge.bgSending = true;
        try {
          outCanvas.toBlob((b) => {
            if (tabletBridge.bgGen !== myGen || !tabletBridge.bgTimer) {
              if (tabletBridge.bgGen === myGen) tabletBridge.bgSending = false;
              return;
            }
            const base = tabletBridgeLocalBase();
            if (!b || !base) { tabletBridge.bgSending = false; return; }
            const reqInit = { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: b };
            if (typeof AbortSignal !== 'undefined' && AbortSignal && typeof AbortSignal.timeout === 'function') {
              reqInit.signal = AbortSignal.timeout(5000);
            }
            fetch(base + '/media/remoteFrame', reqInit)
              .catch(() => { })
              .finally(() => { if (tabletBridge.bgGen === myGen) tabletBridge.bgSending = false; });
          }, 'image/jpeg', 0.72);
        } catch (e) { if (tabletBridge.bgGen === myGen) tabletBridge.bgSending = false; }
      }, 75);
    }
  } else {
    if (tabletBridge.bgTimer || tabletBridge.bgSending) {
      if (tabletBridge.bgTimer) {
        clearInterval(tabletBridge.bgTimer);
        tabletBridge.bgTimer = null;
      }
      tabletBridge.bgGen = ((tabletBridge.bgGen || 0) + 1) | 0;
      tabletBridge.bgSending = false;
    }
    if (bridgeRemoteCanvas) {
      try { bridgeRemoteCanvas.width = 0; bridgeRemoteCanvas.height = 0; } catch (e) { }
      bridgeRemoteCanvas = null;
    }
  }
}

async function buildAndPushTabletState() {
  const api = activeBridgeApi();
  if (!tabletGuestOpen() || !api) return;
  const buildSeq = ++tabletBridge.buildSeq;
  // One part of the screen that fails (a helper that throws) is left out and reported in Setup; the rest still goes to the tablet.
  const soft = [];
  const T = (tag, fn, fallback) => {
    try { return fn(); } catch (e) {
      soft.push(tag + ': ' + String((e && e.message) || e));
      try { console.error('Tablet guest screen, ' + tag + ' failed:', e); } catch (e2) { }
      return fallback;
    }
  };
  const psMode = guestWelcomeStyle !== 'panel';
  const ready = readyOverlay.classList.contains('ready-active');
  // Setup > Resize on the guest screen: the guest screen shows a sample countdown, sample photos and the buttons instead.
  const ed = typeof layoutEditorActive !== 'undefined' && !!layoutEditorActive && !lebChoices;   // its Layout choices view shows the real choice screen
  const result = !ed && state === 'result' && shotCanvases.every(Boolean);
  const reviewing = !ed && !!(sess && (sess.reviewing || sess.decorating));
  if (tabletBridge.reviewSrc && (!sess || result || ed)) tabletBridge.reviewSrc = '';
  const shotReview = !!tabletBridge.reviewSrc && !reviewing && !result;
  const preActive = typeof isPreWelcomeActive === 'function' && isPreWelcomeActive();
  const liveCamShowing = typeof isLiveCamWelcomeShowing === 'function' ? isLiveCamWelcomeShowing() : (attractMode === 'camera');
  const activeSlides = typeof getActiveWelcomeSlideList === 'function'
    ? getActiveWelcomeSlideList()
    : (attractPlaylist.length ? attractPlaylist : (attractPosterUrl ? [{ url: attractPosterUrl, type: attractPosterType }] : []));
  const welcome = !ed && welcomeOn && state === 'idle' && !pickOpen && !ready &&
    (!!welcomeDataUrl || ((attractMode === 'poster' || preActive) && activeSlides.length > 0));
  const bgActive = !!(typeof bgGuestStream === 'function' && bgGuestStream());
  const filterCss = T('live filter', () => liveFilterCss(), '');
  const customLutOn = T('custom lut', () => typeof isCustomLutKey === 'function' && isCustomLutKey(filterKey), false);
  const lutStreamOn = T('lut live', () => typeof lutLiveActive === 'function' && lutLiveActive(), false);
  const useRemoteStream = (bgActive || ((!!filterCss || customLutOn || lutStreamOn) && currentDeviceId === TABLET_CAM_ID) || (currentDeviceId !== TABLET_CAM_ID)) && !pickOpen && !result && !reviewing && !shotReview && (!welcome || liveCamShowing);

  syncRemoteFrameToBridge(useRemoteStream, bgActive);

  let resSrc = '', resFit = 'contain';
  // Start-screen idle video (Poster mode, or the video before the live camera): the tablet plays the video itself; resSrc then only
  // carries the see-through "Welcome" card layer when one is drawn on top. Before, the tablet got a still picture of the video.
  let welVid = '', welVidFit = 'cover';
  let welWa = welcomeGeo ? Number((welcomeGeo.W / welcomeGeo.H).toFixed(4)) : 1.3333;
  const tVw = (tabletBridge.viewport && tabletBridge.viewport.vw > 0) ? tabletBridge.viewport.vw : 0;
  const tVh = (tabletBridge.viewport && tabletBridge.viewport.vh > 0) ? tabletBridge.viewport.vh : 0;
  const resBgCssInfo = result ? T('result background', () => (typeof resBrandBgCss === 'function' ? resBrandBgCss(tVw, tVh, 'res') : null), null) : null;
  const qrBgCssInfo = result ? T('qr background', () => (typeof resBrandBgCss === 'function' ? resBrandBgCss(tVw, tVh, 'qr') : null), null) : null;
  const resLogoRaw = result ? T('result logo', () => (typeof getResBrandLogoUrl === 'function' ? getResBrandLogoUrl() : ''), '') : '';
  const resFootInfo = (result || welcome) ? T('result footer', () => (typeof resBrandFooterCss === 'function' ? resBrandFooterCss() : null), null) : null;
  const needFootUpload = !!(resFootInfo && resFootInfo.url && ((result && resFootInfo.onRes) || (welcome && resFootInfo.onWel)));

  let resBgPromise = Promise.resolve('');
  let resCustomBgPromise = Promise.resolve('');
  let qrOwnBgPromise = Promise.resolve('');
  let resLogoPromise = Promise.resolve('');
  let resFooterPromise = Promise.resolve('');
  let rbScanIconPromise = Promise.resolve('');
  let rbPrintIconPromise = Promise.resolve('');
  let rbDoneIconPromise = Promise.resolve('');

  if (result && resBgCssInfo && resBgCssInfo.hasCustom) {
    if (resBgCssInfo.url) {
      resCustomBgPromise = tabletBridgeUploadMedia('resbg_custom', resBgCssInfo.url, '', 1920).catch(() => '');
    }
  } else if (result && typeof qrMatchWelcome !== 'undefined' && qrMatchWelcome && typeof getWelcomeThemeTokens === 'function' && typeof resultBgDataUrl === 'string' && resultBgDataUrl) {
    resBgPromise = tabletBridgeUploadMedia('resbg', resultBgDataUrl, 'image/jpeg', 1400).catch(() => '');
  }
  if (result && qrBgCssInfo && qrBgCssInfo.qrOwn && qrBgCssInfo.url) {
    qrOwnBgPromise = tabletBridgeUploadMedia('resbg_qr', qrBgCssInfo.url, '', 1920).catch(() => '');
  }
  if (resLogoRaw) {
    resLogoPromise = tabletBridgeUploadMedia('reslogo', resLogoRaw, 'image/png', 900).catch(() => '');
  }
  if (needFootUpload) {
    resFooterPromise = tabletBridgeUploadMedia('resfooter', resFootInfo.url, 'image/png', 1600).catch(() => '');
  }
  if (result && typeof resBtn !== 'undefined' && resBtn) {
    if (String(resBtn.scanIcon || '').indexOf('data:image/') === 0) rbScanIconPromise = tabletBridgeUploadMedia('rb_scan', resBtn.scanIcon, 'image/png', 256).catch(() => '');
    if (String(resBtn.printIcon || '').indexOf('data:image/') === 0) rbPrintIconPromise = tabletBridgeUploadMedia('rb_print', resBtn.printIcon, 'image/png', 256).catch(() => '');
    if (String(resBtn.doneIcon || '').indexOf('data:image/') === 0) rbDoneIconPromise = tabletBridgeUploadMedia('rb_done', resBtn.doneIcon, 'image/png', 256).catch(() => '');
  }
  // Send the Result background ahead of time (between guests and at the review), so the tablet already has it when the
  // result shows. Not awaited: the screen the guest is on now must not wait for it.
  let warm = [];
  if (!result && state !== 'capturing') {
    const next = T('next result background', () => (typeof resBrandBgCss === 'function' ? resBrandBgCss(tVw, tVh, 'res') : null), null);
    const own = !!(next && next.hasCustom && next.url);
    const src = own ? next.url : ((typeof qrMatchWelcome !== 'undefined' && qrMatchWelcome && typeof resultBgDataUrl === 'string') ? resultBgDataUrl : '');
    const slot = own ? 'resbg_custom' : 'resbg';
    if (/^(data|blob|app):/.test(src)) {
      const have = tabletBridge.mediaSigs[slot] === tabletPicSig(src) && tabletBridge.mediaUrls[slot];
      if (have) warm = [have];
      else tabletBridgeUploadMedia(slot, src, own ? '' : 'image/jpeg', own ? 1920 : 1400).then((u) => { if (u) tabletBridgeSync(); }).catch(() => { });
    }
  }
  try {
  if (sess && sess.decorating) {
    resSrc = await tabletBridgeUploadCanvas('result', previewCanvas, 1600, 0.85);
  } else if (result) {
    resSrc = await tabletBridgeUploadCanvas('result', previewCanvas, 1800, 0.88);
  } else if (reviewing) {
    resSrc = await tabletBridgeUploadCanvas('result', previewCanvas, 1600, 0.85);
  } else if (shotReview) {
    resSrc = await tabletBridgeUploadMedia('review', tabletBridge.reviewSrc, 'image/jpeg', 1600);
    resFit = 'contain';
  } else if (welcome && attractMode !== 'video') {
    const curSlide = ((attractMode === 'poster' || preActive) && activeSlides.length) ? (activeSlides[attractPlayIndex] || activeSlides[0]) : null;
    const posterCardT = !preActive && typeof isPosterCardOverlayOn === 'function' && isPosterCardOverlayOn();
    const welSrc = posterCardT
      ? ((typeof welcomeCardOverlayGuestUrl === 'string' && welcomeCardOverlayGuestUrl) ? welcomeCardOverlayGuestUrl : ((typeof welcomeCardOverlayUrl === 'string' && welcomeCardOverlayUrl) ? welcomeCardOverlayUrl : welcomeDataUrl))
      : ((typeof welcomeGuestDataUrl === 'string' && welcomeGuestDataUrl) ? welcomeGuestDataUrl : welcomeDataUrl);
    let rawWel = welSrc;
    const fitRawV = typeof getActiveWelcomeMediaFit === 'function' ? getActiveWelcomeMediaFit() : attractPosterFit;
    if (curSlide && curSlide.type === 'video' && curSlide.url && !liveCamShowing) {
      // A long video can take a few seconds to reach the bridge: show the still picture meanwhile and send the screen again once it is there.
      const vSlot = 'welvid_' + String(curSlide.id || attractPlayIndex).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60);
      const vP = tabletBridgeUploadMedia(vSlot, curSlide.url, 'video/mp4', 0);
      const vUrl = await Promise.race([vP, new Promise((r) => setTimeout(() => r(null), 400))]);
      if (vUrl) {
        welVid = vUrl;
        welVidFit = fitRawV === 'contain' ? 'contain' : (fitRawV === 'stretch' ? 'fill' : 'cover');
      } else if (vUrl === null) {
        vP.then((u) => { if (u) tabletBridgeSync(); }).catch(() => { });
      }
    }
    if (welVid) {
      rawWel = '';
      if (posterCardT && !preActive && typeof renderWelcomeForViewport === 'function') {
        // The card alone on a see-through background, laid over the playing video.
        const vpV = (tabletBridge.viewport && tabletBridge.viewport.vw > 0 && tabletBridge.viewport.vh > 0)
          ? tabletBridge.viewport
          : { vw: (welcomeGeo && welcomeGeo.W) || 1280, vh: (welcomeGeo && welcomeGeo.H) || 720 };
        const wKeyV = 'pcardov:' + tabletPicSig(welSrc) + ':' + vpV.vw + 'x' + vpV.vh;
        if (!tabletBridge.welCache || tabletBridge.welCache.key !== wKeyV) {
          const renderedV = renderWelcomeForViewport(vpV.vw, vpV.vh);
          if (renderedV && renderedV.dataUrl) {
            tabletBridge.welCache = { key: wKeyV, url: renderedV.dataUrl, wa: renderedV.wa || Number((vpV.vw / vpV.vh).toFixed(4)) };
          }
        }
        if (tabletBridge.welCache && tabletBridge.welCache.key === wKeyV && tabletBridge.welCache.url) {
          rawWel = tabletBridge.welCache.url;
          welWa = tabletBridge.welCache.wa;
        }
      }
    } else if (preActive && curSlide) {
      rawWel = curSlide.type === 'video' ? (curSlide.thumb || '') : curSlide.url;
    } else if (posterCardT && typeof renderWelcomeForViewport === 'function') {
      const vpT = (tabletBridge.viewport && tabletBridge.viewport.vw > 0 && tabletBridge.viewport.vh > 0)
        ? tabletBridge.viewport
        : { vw: (welcomeGeo && welcomeGeo.W) || 1280, vh: (welcomeGeo && welcomeGeo.H) || 720 };
      const bgSig = curSlide ? ((curSlide.id || '') + '|' + (curSlide.thumb ? curSlide.thumb.length : 0) + '|' + (curSlide.url ? curSlide.url.length : 0)) : 'none';
      const wKeyP = 'pcard:' + tabletPicSig(welSrc) + ':' + bgSig + ':' + vpT.vw + 'x' + vpT.vh;
      if (!tabletBridge.welCache || tabletBridge.welCache.key !== wKeyP) {
        let bgImg = null;
        const bgSrc = curSlide ? (curSlide.type === 'video' ? (curSlide.thumb || '') : (curSlide.url || '')) : '';
        if (bgSrc) {
          bgImg = await new Promise((resolve) => {
            const im = new Image();
            im.onload = () => resolve(im);
            im.onerror = () => resolve(null);
            im.src = bgSrc;
          });
        }
        const renderedP = renderWelcomeForViewport(vpT.vw, vpT.vh, { compositeBackdrop: true, backdropImg: bgImg });
        if (renderedP && renderedP.dataUrl) {
          tabletBridge.welCache = { key: wKeyP, url: renderedP.dataUrl, wa: renderedP.wa || Number((vpT.vw / vpT.vh).toFixed(4)) };
        }
      }
      if (tabletBridge.welCache && tabletBridge.welCache.key === wKeyP && tabletBridge.welCache.url) {
        rawWel = tabletBridge.welCache.url;
        welWa = tabletBridge.welCache.wa;
      }
    } else if (curSlide && !welcomeBtnOn && !(typeof brandImgFor === 'function' && brandImgFor('w')) && !(typeof shouldUseWelcomeIconDock === 'function' && shouldUseWelcomeIconDock(false))) {
      rawWel = curSlide.type === 'video' ? (curSlide.thumb || welSrc) : curSlide.url;
    }
    const directCamOv = !!(liveCamShowing && typeof _camOverlayDirect !== 'undefined' && _camOverlayDirect && typeof camOverlayUrl === 'string' && camOverlayUrl);
    if (directCamOv) {
      rawWel = camOverlayUrl;
    } else if (!welVid && !posterCardT && (attractMode === 'card' || liveCamShowing) && tabletBridge.viewport && tabletBridge.viewport.vw > 0 && tabletBridge.viewport.vh > 0 && typeof renderWelcomeForViewport === 'function') {
      const vp = tabletBridge.viewport;
      const vpAr = vp.vw / vp.vh;
      if (Math.abs(vpAr - welWa) / Math.max(0.2, welWa) > 0.04) {
        const wKey = attractMode + ':' + tabletPicSig(welSrc) + ':' + vp.vw + 'x' + vp.vh;
        if (!tabletBridge.welCache || tabletBridge.welCache.key !== wKey) {
          const rendered = renderWelcomeForViewport(vp.vw, vp.vh);
          if (rendered && rendered.dataUrl) {
            tabletBridge.welCache = { key: wKey, url: rendered.dataUrl, wa: rendered.wa || Number(vpAr.toFixed(4)) };
          }
        }
        if (tabletBridge.welCache && tabletBridge.welCache.key === wKey && tabletBridge.welCache.url) {
          rawWel = tabletBridge.welCache.url;
          welWa = tabletBridge.welCache.wa;
        }
      }
    }
    if (rawWel) {
      const fitRawT = typeof getActiveWelcomeMediaFit === 'function' ? getActiveWelcomeMediaFit() : attractPosterFit;
      resSrc = await tabletBridgeUploadMedia('welcome', rawWel, (liveCamShowing || welVid) ? 'image/png' : 'image/jpeg', 1920);
      resFit = directCamOv
        ? (typeof camOverlayObjectFitCss === 'function' ? camOverlayObjectFitCss() : 'cover')
        : (((attractMode === 'poster' && !posterCardT) || preActive) ? (fitRawT === 'contain' ? 'contain' : (fitRawT === 'stretch' ? 'fill' : 'cover')) : 'cover');
    }
  }
  } catch (e) {
    soft.push('photo: ' + String((e && e.message) || e));
    try { console.error('Tablet guest screen, photo failed:', e); } catch (e2) { }
    resSrc = '';
  }

  let layouts = [];
  try {
  if (pickOpen) {
    const pickOut = new Array(pickKeys.length);
    let pickNext = 0;
    const pickWorker = async () => {
      while (pickNext < pickKeys.length) {
        const i = pickNext++;
        const k = pickKeys[i];
        let rawThumb = '';
        let nm = '';
        let sh = '';
        let tag = '';
        let tagCls = '';
        if (pickDesignMode) {
          const srcBtn = pickGrid.children[i];
          const nmEl = srcBtn && srcBtn.querySelector('.pick-name');
          const shEl = srcBtn && srcBtn.querySelector('.pick-shots');
          const tagEl = srcBtn && srcBtn.querySelector('.pick-tier-tag');
          rawThumb = (srcBtn && srcBtn.querySelector('img') && srcBtn.querySelector('img').src) || '';
          nm = (nmEl && nmEl.textContent) || (pickDesignsList[i] && pickDesignsList[i].name) || ('Design ' + (i + 1));
          sh = (shEl && shEl.textContent) || 'Ready';
          if (tagEl && tagEl.textContent) {
            tag = tagEl.textContent;
            tagCls = tagEl.classList.contains('thermal') ? 'thermal' : (tagEl.classList.contains('color') ? 'color' : '');
          }
        } else {
          rawThumb = layoutThumbUrl(k);
          nm = pickName(k);
          const isFr = /^frame:/.test(k);
          const isPr = /^sheet:/.test(k);
          const fObj = isFr && typeof frameById === 'function' ? frameById(k.slice(6)) : null;
          const prObj = isPr && typeof presetById === 'function' ? presetById(k.slice(6)) : null;
          const nShots = isFr ? frameShotCount(fObj) : (isPr ? presetShotCount(prObj) : (LAYOUT_DEFS[k] ? LAYOUT_DEFS[k].shots : 4));
          sh = nShots + (nShots === 1 ? ' shot' : ' shots');
        }
        const isJpeg = /^data:image\/jpe?g/i.test(rawThumb);
        const thumb = rawThumb ? await tabletBridgeUploadMedia('lay_' + i + '_' + k.replace(/[^A-Za-z0-9_-]/g, '_'), rawThumb, isJpeg ? 'image/jpeg' : 'image/png', isJpeg ? 0 : 480) : '';
        pickOut[i] = { k, name: nm, shots: sh, thumb, tag, tagCls };
      }
    };
    const workers = [];
    const pickConc = Math.min(3, pickKeys.length);
    for (let wi = 0; wi < pickConc; wi++) workers.push(pickWorker());
    await Promise.all(workers);
    layouts = pickOut;
  }
  } catch (e) {
    soft.push('layout picker: ' + String((e && e.message) || e));
    try { console.error('Tablet guest screen, layout picker failed:', e); } catch (e2) { }
    layouts = [];
  }

  // Setup > Step 7 "Show the QR code in a pop-up": the finished photo is on its own for a few seconds ('wait'), then a card with a
  // big QR code, Print and Done ('show'). The tablet follows the same two phases as the booth screen.
  const qrPopPhase = (!ed && result && qrPopOn && !shareStationOn && typeof qrPop !== 'undefined' && qrPop) ? (qrPop.phase || '') : '';
  const slots = T('QR codes', () => [...qrResults.querySelectorAll('.qr-result')], []);
  const showQr = result && slots.length > 0 && !printFirstHolding && !hideQrOn && qrPopPhase !== 'wait';   // Setup "No QR" covers the tablet too
  const qrs = showQr ? T('QR codes', () => slots.map(sl => {
    const im = sl.querySelector('.qr-img');
    const info = qrGuideSlotInfo(sl);   // numbered when the booth Wi-Fi is step 1; sub = the Wi-Fi name and password
    return {
      kind: sl.dataset.kind || '',
      src: im ? im.src : '',
      wait: (sl.querySelector('.qr-wait') || {}).textContent || 'One moment…',
      label: info.label,
      sub: info.sub
    };
  }), []) : [];
  const qrNote = showQr ? T('QR instructions', () => qrNoteNow(), '') : '';

  let shots = T('photo strip', () => shotCanvases.map((shot, i) => {
    const mf = filmTrack.children[i];
    return {
      src: shot ? shotThumb(shot) : '',
      pick: !!(mf && mf.classList.contains('pickable')),
      sel: !!(mf && mf.classList.contains('picked'))
    };
  }), []);
  if (ed && !shots.some((x) => x.src) && typeof SAMPLE_PORTRAITS !== 'undefined') {
    const n = typeof shotsNeeded === 'function' ? shotsNeeded() : 4;
    shots = Array.from({ length: n }, (_, i) => ({ src: 'data:image/svg+xml;utf8,' + encodeURIComponent(SAMPLE_PORTRAITS[i % SAMPLE_PORTRAITS.length]), pick: false, sel: false }));
  }

  let msg = 'Tap to start', sub = '', chip = 'Ready';
  T('captions', () => {
  if (pickOpen) { msg = pickTitleText(); sub = 'Tap one to start'; chip = 'Pick one'; }
  else if (sess && sess.decorating) { msg = 'Customising photo…'; sub = 'Finish on booth screen'; chip = 'Decorate'; }
  else if (sess && sess.reviewing) {
    msg = 'Check your photos';
    sub = !retakesAllowed() ? 'Tap Done to save' : shotCanvases.length > 1 ? 'Tap a photo to retake it' : 'Retake it, or tap Done';
    chip = 'Review';
  } else if (result) {
    const pfDc = !!(typeof printFirstState !== 'undefined' && printFirstState && printFirstState.doubleChecked);
    const pfSub = (typeof printFirstState !== 'undefined' && printFirstState && printFirstState.guestSub) ? printFirstState.guestSub : '';
    msg = printFirstHolding ? (pfDc ? 'Still printing…' : 'Printing your photos…') : 'Looking good!';
    sub = printFirstHolding ? (pfSub || 'Your QR code will appear once printing is done') : (showQr ? 'Scan to get your photo' : (autoPrint ? 'Printing…' : 'Your photo is ready'));
    chip = printFirstHolding ? 'Printing' : 'Done';
  } else if (state === 'capturing' && countingDown) {
    msg = 'Look at the camera';
    sub = shotsNeeded() + (shotsNeeded() === 1 ? ' shot' : ' shots');
    chip = 'Smile!';
  } else if (ready) {
    msg = 'Get ready!';
    sub = readyOverlay.classList.contains('hands') ? (fx.hands === 'smile' ? 'Smile to start' : 'Wave to start') + ' · or tap the screen' : 'Tap to start';
    chip = shotsNeeded() + (shotsNeeded() === 1 ? ' shot' : ' shots');
  } else if (welcome) {
    msg = 'Welcome!'; sub = 'Tap the screen to start';
  } else {
    sub = layoutDef().name + ' · ' + shotsNeeded() + (shotsNeeded() === 1 ? ' shot' : ' shots');
  }
  });

  const asp = tabletGuestAspects();

  const looksShow = T('looks', () => !!(guestLooksOn && isTraditional() && !pickOpen && (ready || state === 'idle') && !(ready && typeof filtersShown === 'function' && !filtersShown()) && !(sess && sess.reviewing)), false);
  const looks = looksShow ? T('looks', () => guestLookKeys().map(k => ({ k, label: typeof filterLabel === 'function' ? filterLabel(k) : (FILTER_LABELS[k] || k) })), []) : [];
  const galleryIdle = T('event gallery', () => !psMode && state === 'idle' && !pickOpen && !ready && !!currentFolderLink && !gvPrivate(), false);
  const printState = T('print buttons', () => tabletGuestPrintState(), { printShow: false, nextShow: false });
  const mirror = T('mirror', () => !!mirrorPreview(), true);
  const dateLabel = T('date', () => currentDateLabel(), '');
  const eventName = T('event name', () => (labelInput.value || '').trim(), '');
  const uiVars = T('sizes', () => tabletUiVars(), {});
  if (qrPopPhase === 'wait') { printState.printShow = false; printState.nextShow = false; }
  const qrTitleEl = document.getElementById('qrSectionTitle');
  let printBtnTheme = null;
  if (result && typeof getPrintBtnStyleTokens === 'function') {
    try {
      const ptok = getPrintBtnStyleTokens();
      printBtnTheme = { bg: ptok.bg, ink: ptok.ink, border: ptok.border };
    } catch (e) { }
  }
  let resTheme = null;
  if (result && typeof qrMatchWelcome !== 'undefined' && qrMatchWelcome && typeof getWelcomeThemeTokens === 'function') {
    try {
      const rtok = getWelcomeThemeTokens();
      const bgUrl = await resBgPromise;
      resTheme = {
        on: true,
        bg: bgUrl,
        cardBg: rtok.fillCardColor,
        ink: rtok.ink,
        soft: rtok.soft,
        border: rtok.cardBorder,
        radius: Math.min(rtok.radius, 36),
        btnBg: (printBtnTheme && printBtnTheme.bg) || rtok.btnColor,
        btnInk: (printBtnTheme && printBtnTheme.ink) || rtok.btnInk,
        decoStyle: rtok.decoStyle || 'none',
        decoSecondary: rtok.decoSecondary || '#F28DA0',
        titleFont: rtok.titleFont || ''
      };
    } catch (e) { }
  }

  let resBg = null;
  if (result && resBgCssInfo && resBgCssInfo.hasCustom) {
    const customUrl = await resCustomBgPromise;
    const softUrl = (resBgCssInfo.adapted && typeof resBgSoftUrl === 'function') ? T('result soft bg', () => resBgSoftUrl(resBgCssInfo.id), '') : '';
    if (customUrl || !resBgCssInfo.hasImg) {
      resBg = {
        hasCustom: true,
        color: resBgCssInfo.color || '#1C1A1E',
        url: customUrl || '',
        soft: (resBgCssInfo.adapted && customUrl && softUrl) ? softUrl : '',
        size: resBgCssInfo.size || 'cover',
        repeat: resBgCssInfo.repeat || 'no-repeat',
        pos: resBgCssInfo.pos || 'center',
        adapted: !!resBgCssInfo.adapted
      };
    }
  }
  let qrOwnBg = null;
  if (result && qrBgCssInfo && qrBgCssInfo.qrOwn) {
    const qrCustomUrl = await qrOwnBgPromise;
    const qrSoftUrl = (qrBgCssInfo.adapted && typeof resBgSoftUrl === 'function') ? T('qr soft bg', () => resBgSoftUrl(qrBgCssInfo.id), '') : '';
    if (qrCustomUrl) {
      qrOwnBg = {
        color: qrBgCssInfo.color || '#1C1A1E',
        url: qrCustomUrl,
        soft: (qrBgCssInfo.adapted && qrSoftUrl) ? qrSoftUrl : '',
        size: qrBgCssInfo.size || 'cover',
        repeat: qrBgCssInfo.repeat || 'no-repeat',
        pos: qrBgCssInfo.pos || 'center'
      };
    }
  }
  let resLogo = null;
  if (result && resLogoRaw && typeof resBrand !== 'undefined' && resBrand) {
    const logoUrl = await resLogoPromise;
    if (logoUrl) {
      const hasCustomX = resBrand.logoX != null && isFinite(Number(resBrand.logoX));
      resLogo = {
        url: logoUrl,
        w: Math.max(6, Math.min(85, Number(resBrand.logoW) || 24)),
        x: hasCustomX ? Math.max(0, Math.min(94, Number(resBrand.logoX))) : null,
        y: Math.max(0, Math.min(85, Number(resBrand.logoY) || 0)),
        align: (resBrand.logoAlign === 'left' || resBrand.logoAlign === 'right') ? resBrand.logoAlign : 'center'
      };
    }
  }
  let resFooter = null;
  if (needFootUpload) {
    const footUrl = await resFooterPromise;
    if (footUrl) {
      resFooter = {
        url: footUrl,
        h: resFootInfo.h,
        size: resFootInfo.size,
        repeat: resFootInfo.repeat,
        pos: resFootInfo.pos,
        onRes: !!resFootInfo.onRes,
        onWel: !!resFootInfo.onWel
      };
    }
  }
  const activeResWin = result ? T('result photo window', () => (typeof getActiveResWin === 'function' ? getActiveResWin(tVw, tVh) : null), null) : null;
  const resWinPayload = activeResWin ? {
    x: activeResWin.x,
    y: activeResWin.y,
    w: activeResWin.w,
    h: activeResWin.h,
    r: Number(activeResWin.r) || 0,
    fit: activeResWin.fit === 'cover' ? 'cover' : 'contain'
  } : null;
  let resBtnPayload = null;
  if (result && typeof resBtn !== 'undefined' && resBtn) {
    const scanIconUrl = await rbScanIconPromise;
    const printIconUrl = await rbPrintIconPromise;
    const doneIconUrl = await rbDoneIconPromise;
    resBtnPayload = T('result buttons', () => {
      const lay = (resBtn.layout === 'icon' || resBtn.layout === 'floating-top') ? resBtn.layout : 'default';
      const isIcon = lay === 'icon';
      const isTop = lay === 'floating-top';
      const hexRe = new RegExp('^#[0-9a-f]{6}$', 'i');
      const hexOk = (v) => hexRe.test(v || '');
      const contrast = (hex) => (typeof rbHexContrast === 'function' ? rbHexContrast(hex) : '#ffffff');
      const hasTileInk = hexOk(resBtn.tileInk);
      const hasLblInk = hexOk(resBtn.labelInk);
      const hasScanBg = hexOk(resBtn.scanBg);
      const hasDoneBg = hexOk(resBtn.doneBg);
      const hasPos = (isIcon || isTop) && resBtn.posX != null && isFinite(Number(resBtn.posX)) && resBtn.posY != null && isFinite(Number(resBtn.posY))
        && !(tVw > 0 && tVh > 0 && typeof resLayoutAdapts === 'function' && resLayoutAdapts(tVw, tVh));
      let autoTop = null;
      if (isTop && !hasPos && typeof getResLogoBoxPct === 'function') {
        const topLb = getResLogoBoxPct(tVw || 1600, tVh || 900);
        if (topLb && topLb.yPct < 22 && topLb.xPct < 70 && (topLb.xPct + topLb.wPct) > 30) {
          autoTop = Math.min(48, Math.round((topLb.yPct + topLb.hPct + 2.4) * 10) / 10);
        }
      }
      return {
        layout: lay,
        scale: Math.max(0.6, Math.min(1.6, (Number(resBtn.scale) || 100) / 100)),
        radius: Math.max(0, Math.min(50, Number(resBtn.radius) || 0)),
        font: resBtn.font || '',
        tileInk: hasTileInk ? resBtn.tileInk : '',
        labelInk: hasLblInk ? resBtn.labelInk : '',
        hideCardBox: !!resBtn.hideCardBox,
        showDeleteBtn: !!(isTop && resBtn.showDeleteBtn),
        hasPos,
        posX: hasPos ? Math.max(4, Math.min(96, Number(resBtn.posX))) : null,
        posY: hasPos ? Math.max(4, Math.min(96, Number(resBtn.posY))) : null,
        autoTop,
        scanBg: hasScanBg ? resBtn.scanBg : '',
        scanInk: hasScanBg ? (hasTileInk ? resBtn.tileInk : contrast(resBtn.scanBg)) : '',
        scanIcon: scanIconUrl || '',
        scanHeading: resBtn.scanHeading || 'SCAN',
        scanCaption: resBtn.scanCaption || '',
        printIcon: printIconUrl || '',
        printHeading: resBtn.printHeading || '',
        printCaption: resBtn.printCaption || '',
        doneBg: hasDoneBg ? resBtn.doneBg : '',
        doneInk: hasDoneBg ? (hasTileInk ? resBtn.tileInk : contrast(resBtn.doneBg)) : '',
        doneIcon: doneIconUrl || '',
        doneHeading: resBtn.doneHeading || '',
        doneCaption: resBtn.doneCaption || ''
      };
    }, null);
  }

  let clogo = null;
  if (!psMode) {
    try {
      if (typeof brand !== 'undefined' && typeof brandImgFor === 'function' && typeof brandId === 'function' && typeof brandFit === 'function' && typeof ASSETS !== 'undefined') {
        const b = brand && brand.c, im = brandImgFor('c'), id = brandId('c');
        if (b && im && id && ASSETS[id] && ASSETS[id].url) {
          const f = brandFit(im.naturalWidth / im.naturalHeight, (b.s || BRAND_DEF_S.c) * 100, (b.s || BRAND_DEF_S.c) * 100 * BRAND_MAXR);
          const cUrl = await tabletBridgeUploadMedia('clogo', ASSETS[id].url, 'image/png', 800);
          if (cUrl) clogo = { url: cUrl, x: b.x == null ? null : Number(b.x), y: b.y == null ? null : Number(b.y), w: Number(f.w.toFixed(2)), h: Number(f.h.toFixed(2)) };
        }
      }
    } catch (e) { }
  }

  const hideCam = !!(result || reviewing || shotReview || (welcome && !liveCamShowing));
  let guide = null;
  if (asp.full && !ed && !hideCam && !pickOpen && !ready && asp.ga > 0 && asp.box > 0) {
    const r = typeof guideRect === 'function'
      ? guideRect(asp.ga, asp.box)
      : (asp.box < asp.ga
        ? { l: (100 - asp.box / asp.ga * 100) / 2, t: 0, w: asp.box / asp.ga * 100, h: 100 }
        : { l: 0, t: (100 - asp.ga / asp.box * 100) / 2, w: 100, h: asp.ga / asp.box * 100 });
    if (!(r.w > 97 && r.h > 97)) {
      guide = { l: Number(r.l.toFixed(3)), t: Number(r.t.toFixed(3)), w: Number(r.w.toFixed(3)), h: Number(r.h.toFixed(3)) };
    }
  }

  const payload = Object.assign({
    psMode,
    isWelcome: !!welcome,
    welCard: !!(welcome && (attractMode === 'card' || (typeof isPosterCardOverlayOn === 'function' && isPosterCardOverlayOn()))),
    clogo,
    isResult: result,
    resTheme,
    resBg,
    qrOwnBg,
    resLogo,
    resFooter,
    resWin: resWinPayload,
    resBtn: resBtnPayload,
    printBtnTheme,
    showQr,
    qrs,
    qrNote,
    qrPop: qrPopPhase,
    qrTitle: (qrTitleEl && qrTitleEl.textContent || '').trim(),
    ga: Number(asp.ga.toFixed(4)),
    wa: welWa,
    boxAspect: Number(asp.film.toFixed(4)),
    guide,
    welFull: !!(welcome && !psMode && welcomeGeo && guestWelcomeStyle !== 'panel'),
    welFullPs: !!(psMode && welcome),
    hideCam,
    useRemoteStream: !!useRemoteStream,
    remoteMirror: !!(mirror && !bgActive),
    mirror,
    // What the tablet shows: the look plus Live view brightness (screen only; skip duplicate colour CSS when lutLive already graded the remote stream).
    filterCss: T('live preview', () => (lutStreamOn && useRemoteStream && typeof liveLutPreviewCss === 'function')
      ? liveLutPreviewCss()
      : (typeof livePreviewCss === 'function' ? livePreviewCss() : filterCss), filterCss) || '',
    resSrc,
    resFit,
    welVid,
    welVidFit,
    ev: eventName,
    dt: dateLabel,
    msg, sub, chip,
    countingDown: !!(state === 'capturing' && countingDown),
    isShooting: state === 'capturing',
    inPause: document.body.classList.contains('stage-pause'),
    inReview: !!(sess && sess.reviewing),
    showReady: !!(psMode && ready && !pickOpen),
    readyBackShow: !!(typeof guestReadyBackOn !== 'undefined' && guestReadyBackOn && psMode && ready && !pickOpen && (function () { const rb = document.getElementById('readyBackBtn'); return !!(rb && !rb.hidden); })()),
    readySub: readySub ? readySub.textContent : '',
    readyBtn: readyOverlay.classList.contains('hands') ? (fx.hands === 'smile' ? 'Smile to start' : 'Wave to start') : 'Start',
    pickOpen: !!pickOpen && !ed,
    pickIdx,
    pickTitle: pickOpen ? T('layout picker', () => pickTitleText(), '') : '',
    pickSub: pickOpen ? T('layout picker', () => pickSubText(), '') : '',
    pickCanBack: !!(pickOpen && !ed && pickBackAllowed),
    pickTier: !!(pickOpen && !ed && pickTierMode),
    pickBwStep: !!(pickOpen && !ed && !pickTierMode && pickTierFilter === 'receipt'),
    layouts,
    looksShow,
    looksOpen: !!guestLookOpen || (typeof guestLooksPinned === 'function' && guestLooksPinned()),
    looksPinned: typeof guestLooksPinned === 'function' && guestLooksPinned(),
    lookKey: filterKey,
    lookLabel: T('looks', () => typeof filterLabel === 'function' ? filterLabel(filterKey) : (FILTER_LABELS[filterKey] || filterKey), ''),
    looks,
    shots,
    warm,
    retakeShow: ed || !!(sess && !retakeBtn.hidden),
    retakeText: ed ? '\u21BA Retake photo 1' : (retakeBtn.textContent || 'Retake'),
    doneShow: ed || !!(sess && !doneBtn.hidden && sess.shotWait !== 'camera'),   // the photographer presses the camera: no button for guests
    doneText: ed ? '\u2713 Done \u2014 save my photo' : (doneBtn.textContent || 'Done'),
    ui: uiVars,
    editPreview: ed,
    galleryShow: galleryIdle,
    galleryQr: galleryIdle ? T('event gallery', () => (document.getElementById('galleryPopQr').src || ''), '') : ''
  }, printState, await tabletPayState(soft));

  if (buildSeq < tabletBridge.pushedSeq || buildSeq !== tabletBridge.buildSeq) return;   // a newer picture of the screen is already pending or went out
  tabletBridge.pushedSeq = buildSeq;
  try {
    api.pushState(payload);
    tabletBridge.lastError = soft.length ? 'part of the screen was left out (' + soft.join('; ') + ')' : '';
    tabletBridge.lastPushAt = Date.now();
  } catch (e) {
    tabletBridge.lastError = 'could not send the screen: ' + String((e && e.message) || e);
    try { console.error('Tablet guest screen could not be sent:', e); } catch (e2) { }
  }
}

// The styles the tablet needs for the screens it copies from the laptop: the payment screen (Setup > Pay), the "Are you ready?"
// splash and the "Printing your photo…" beat. Taken from the booth page's own style sheets (like guestPayCss() for the guest
// monitor) and sent once as a style sheet the tablet loads.
function tabletOverlayCssText() {
  if (tabletOverlayCssText._c) return tabletOverlayCssText._c;
  // (Built from strings: the start-up check reads regex literals as code.)
  const wantRe = new RegExp('[.]pay-|#pay[A-Z]|[.]pb-ready-splash|[.]pb-rs-|[.]pb-print-beat|[.]pb-pb-');
  const kfRe = new RegExp('^(pay|pbRs|pbReadySplashIn|pbLedPulse|pbMiniEject)');
  const want = (t) => wantRe.test(t || '');
  const wantKf = (n) => kfRe.test(n || '');
  const out = [];
  for (const sh of Array.from(document.styleSheets || [])) {
    let rules; try { rules = sh.cssRules; } catch (e) { continue; }
    if (!rules) continue;
    for (const r of Array.from(rules)) {
      if (r.type === 1) { if (want(r.selectorText)) out.push(r.cssText); }
      else if (r.type === 4 && r.cssRules) {
        const inner = Array.from(r.cssRules).filter((x) => x.type === 1 && want(x.selectorText)).map((x) => x.cssText);
        if (inner.length) out.push('@media ' + r.conditionText + '{' + inner.join('') + '}');
      } else if (r.type === 7 && wantKf(r.name)) out.push(r.cssText);
    }
  }
  const css = out.join('\n');
  const vars = {};
  css.replace(/var\((--[\w-]+)/g, (m, v) => { vars[v] = 1; return m; });
  let decl = '';
  try {
    const cs = getComputedStyle(document.body);
    Object.keys(vars).forEach((v) => { const val = cs.getPropertyValue(v).trim(); if (val) decl += v + ':' + val + ';'; });
  } catch (e) { }
  // On the tablet the splash and the pay screen cover the whole page, above the photo.
  tabletOverlayCssText._c = ':root{' + decl + '}' + css +
    '.pb-ready-splash{position:fixed !important;inset:0;z-index:60;}.pb-ready-splash.hide,.pb-print-beat.hide{display:none !important;}' +
    '#gPay{position:fixed;inset:0;z-index:300;}#gPay .panel-hint{font:700 14px Manrope,system-ui,sans-serif;}';
  return tabletOverlayCssText._c;
}
async function tabletOverlayCssUrl() {
  const css = tabletOverlayCssText();
  if (!css) return '';
  return tabletBridgeUploadMedia('ovcss', 'data:text/css;charset=utf-8,' + encodeURIComponent(css), 'text/css', 0);
}
// The payment screen (Setup > Pay): guests pay where they tap START, so the tablet gets a copy of the laptop's pay screen, as the
// guest monitor does (guestPayRender). A tap there presses the same button on the laptop ('payTap').
async function tabletPayState(soft) {
  try {
    const src = document.getElementById('paySheet');
    if (!src || src.hidden) return { payOn: false, payHtml: '' };
    let html = src.innerHTML;
    // Pictures only the laptop can open (blob: / app:) go through the bridge.
    const imgs = src.querySelectorAll ? src.querySelectorAll('img') : [];
    for (let i = 0; i < imgs.length; i++) {
      const u = imgs[i].getAttribute('src') || '';
      if (/^(blob:|app:)/.test(u)) {
        const up = await tabletBridgeUploadMedia('payimg_' + i, u, 'image/png', 0);
        html = html.split(u).join(up || '');
      }
    }
    return { payOn: true, payHtml: html, ovCss: await tabletOverlayCssUrl() };
  } catch (e) {
    if (soft) soft.push('payment: ' + String((e && e.message) || e));
    return { payOn: false, payHtml: '' };
  }
}
// Send the screen again whenever the pay screen changes (opens, shows the QR, counts down, closes).
function tabletWatchPaySheet() {
  const MO = typeof window !== 'undefined' && window.MutationObserver;
  if (tabletBridge.payObs || typeof MO !== 'function') return;
  const ps = document.getElementById('paySheet');
  if (!ps) return;
  tabletBridge.payObs = new MO(() => tabletBridgeSync());
  tabletBridge.payObs.observe(ps, { attributes: true, childList: true, characterData: true, subtree: true });
}

function tabletBridgeSync() {
  if (!tabletGuestOpen()) return;
  try { tabletWatchPaySheet(); } catch (e) { }
  if (tabletBridge.syncInFlight && Date.now() - (tabletBridge.syncStartedAt || 0) < 10000) {
    tabletBridge.syncDirty = true;
    return;
  }
  if (tabletBridge.syncQueued) return;
  tabletBridge.syncQueued = true;
  setTimeout(() => {
    tabletBridge.syncQueued = false;
    if (!tabletGuestOpen()) return;
    const myGen = ++tabletBridge.syncGen;
    tabletBridge.syncInFlight = true;
    tabletBridge.syncStartedAt = Date.now();
    tabletBridge.syncDirty = false;
    buildAndPushTabletState().catch((e) => {
      tabletBridge.lastError = String((e && e.message) || e);
      try { console.error('Tablet guest screen update failed:', e); } catch (e2) { }
      try { renderTabletBridgeSetup(tabletBridge.info); } catch (e3) { }
    }).finally(() => {
      if (tabletBridge.syncGen !== myGen) return;
      tabletBridge.syncInFlight = false;
      tabletBridge.syncStartedAt = 0;
      if (tabletBridge.syncDirty) {
        tabletBridge.syncDirty = false;
        tabletBridgeSync();
      }
    });
  }, 16);
}

function tabletBridgePushEvent(what, a, b, c, d) {
  const api = activeBridgeApi();
  if (!tabletGuestOpen() || !api) return;
  try {
    if (what === 'tick') {
      api.sendEvent({ type: 'tick', num: a, word: !!b, progress: c, chip: d || 'Smile!', wait: !!(sess && sess.shotWait) });
    } else if (what === 'flash') {
      api.sendEvent({ type: 'flash' });
    } else if (what === 'screenflash') {
      api.sendEvent({ type: 'screenflash', on: !!a });
    } else if (what === 'camera') {
      tabletBridgeSync();
    } else if (what === 'review') {
      // The photo just taken (or the whole strip) is shown on the booth screen: show it on the tablet too.
      tabletBridge.reviewSrc = typeof a === 'string' ? a : '';
      tabletBridgeSync();
    } else if (what === 'reviewEnd') {
      tabletBridge.reviewSrc = '';
      tabletBridgeSync();
    } else if (what === 'readysplash') {
      // "Are you ready?" / "Let's go!" splash (same words, colours and theme as the guest monitor).
      const p = (b && typeof b === 'object') ? b : null;
      api.sendEvent({ type: 'readysplash', mode: String(a || ''), kicker: (p && p.kicker) || (typeof b === 'string' ? b : ''), title: (p && p.title) || '', sub: (p && p.sub) || '',
        theme: (p && p.theme) || '', accent: (p && p.accent) || c || (typeof welcomeBtnColor === 'string' && welcomeBtnColor) || '#C93D27', ink: (p && p.ink) || '' });
      if (a !== 'hide' && a !== 'leave') tabletOverlayCssUrl().then((u) => { if (u) api.sendEvent({ type: 'ovcss', url: u }); }).catch(() => { });
    } else if (what === 'printbeat') {
      api.sendEvent({ type: 'printbeat', receipt: !!a, sub: b || '', accent: (typeof welcomeBtnColor === 'string' && welcomeBtnColor) || '#C93D27' });
      tabletOverlayCssUrl().then((u) => { if (u) api.sendEvent({ type: 'ovcss', url: u }); }).catch(() => { });
    } else if (what === 'printbeatEnd') {
      api.sendEvent({ type: 'printbeatEnd' });
    } else if (what === 'reveal') {
      api.sendEvent({ type: 'reveal', style: String(a || '') });
    } else if (what === 'lookup') {
      api.sendEvent({ type: 'lookup', on: !!a });   // "Look up!" arrows over the camera
    }
  } catch (e) { }
}

function renderTabletBridgeHelperNote(stateKey) {
  const box = document.getElementById('tabletBridgeBox');
  const stEl = document.getElementById('tabletBridgeStatus');
  const qrRow = document.getElementById('tabletBridgeQrRow');
  const actsRow = document.getElementById('tabletBridgeActionsRow');
  const note = document.getElementById('tabletBridgeHelperNote');
  const noteTxt = document.getElementById('tabletBridgeHelperText');
  if (box) box.style.display = (DESKTOP || tabletBridge.webLaptop) ? '' : 'none';
  if (qrRow) qrRow.style.display = 'none';
  if (actsRow) actsRow.style.display = 'none';
  if (note) note.hidden = false;
  if (stEl) {
    stEl.classList.remove('on');
    const txt = stEl.querySelector('span');
    if (txt) {
      txt.textContent = stateKey === 'outdated'
        ? 'Print Helper needs update (v1.1.21+) to pair with the Android tablet'
        : 'Online Web Booth — start Print Helper (or open Desktop App) to show the pairing QR';
    }
  }
  if (noteTxt) {
    noteTxt.innerHTML = stateKey === 'outdated'
      ? 'Your running <b>photobooth4u Print Helper</b> is an older version without Tablet Bridge. Download the latest <b>Print Helper (v1.1.21+)</b> or open the <b>Desktop App</b>, then keep the laptop &amp; tablet on the same Wi-Fi.'
      : 'To connect an Android / Huawei tablet while using the <b>online website</b>, start <b>photobooth4u Print Helper (v1.1.21+)</b> on this laptop (same Wi-Fi as the tablet) — or use the <b>photobooth4u Desktop App</b>. Tap <b>?</b> above for the step-by-step guide.';
  }
}

function renderTabletBridgeSetup(info) {
  if (!info) return;
  const wasCam = tabletBridge.camConnected;
  const wasGuest = tabletBridge.guestConnected;
  const wasFacing = tabletBridge.facing;
  const wasW = tabletBridge.width || 0;
  const wasH = tabletBridge.height || 0;
  tabletBridge.info = info;
  tabletBridge.port = info.port || 0;
  tabletBridge.connected = !!info.connected;
  tabletBridge.camConnected = !!info.camConnected;
  tabletBridge.guestConnected = !!info.guestConnected;
  tabletBridge.deviceName = info.deviceName || '';
  tabletBridge.facing = info.facing || 'front';
  tabletBridge.width = Number(info.width) || 0;
  tabletBridge.height = Number(info.height) || 0;

  const box = document.getElementById('tabletBridgeBox');
  const stEl = document.getElementById('tabletBridgeStatus');
  const qrEl = document.getElementById('tabletBridgeQr');
  const qrRow = document.getElementById('tabletBridgeQrRow');
  const actsRow = document.getElementById('tabletBridgeActionsRow');
  const note = document.getElementById('tabletBridgeHelperNote');
  const urlEl = document.getElementById('tabletBridgeUrl');
  const flipBtn = document.getElementById('tabletBridgeFlipBtn');
  if (box) box.style.display = (DESKTOP || tabletBridge.webLaptop) ? '' : 'none';
  if (qrRow) qrRow.style.display = 'flex';
  if (actsRow) actsRow.style.display = 'flex';
  if (note) note.hidden = true;
  if (stEl) {
    stEl.classList.toggle('on', !!info.connected);
    const txt = stEl.querySelector('span');
    if (txt) {
      const modeTag = tabletBridge.mode === 'helper' ? ' · via Print Helper' : '';
      if (info.camConnected && info.guestConnected) txt.textContent = 'Connected: ' + (info.deviceName || 'Tablet') + ' (Guest Screen + Camera ready)' + (info.via ? ' \u00b7 over ' + info.via.kind + ' (' + info.via.ip + ')' : '') + modeTag;
      else if (info.guestConnected) txt.textContent = 'Guest Screen connected (waiting for camera…)' + modeTag;
      else if (info.camConnected) txt.textContent = 'Camera connected: ' + (info.deviceName || 'Tablet') + modeTag;
      else txt.textContent = 'Not paired yet — scan QR inside the tablet app' + modeTag;
      // Say so when the booth could not build the tablet's screen, instead of leaving it to look like a tablet that is simply slow.
      if (tabletBridge.lastError && info.guestConnected) txt.textContent += ' \u00b7 the tablet screen could not be updated: ' + tabletBridge.lastError;
    }
  }
  if (urlEl) {
    const lines = [];
    if (info.primaryUrl) lines.push(info.primaryUrl);
    if (info.addresses && info.addresses.length > 1) {
      lines.push('Other addresses: ' + info.addresses.slice(1, 3).map(a => a.kind + ': ' + a.url).join(' · '));
    }
    if (info.adbUrl) lines.push('USB ADB: ' + info.adbUrl);
    urlEl.textContent = lines.join('\n') || 'Starting local server…';
  }
  if (qrEl && info.primaryUrl && typeof qrcode === 'function') {
    const extras = (info.addresses || []).map(a => a.url)
      .concat(info.adbUrl ? [info.adbUrl] : [])
      .filter((u, idx, arr) => u && u !== info.primaryUrl && arr.indexOf(u) === idx);
    const qrPayload = JSON.stringify({
      app: 'pb4u-bridge',
      url: info.primaryUrl,
      urls: extras
    });
    if (qrEl.dataset.sig !== qrPayload) {
      qrEl.dataset.sig = qrPayload;
      try {
        const q = qrcode(0, 'M');
        q.addData(qrPayload);
        q.make();
        qrEl.src = q.createDataURL(5, 2);
      } catch (e) { }
    }
  }
  if (flipBtn) {
    flipBtn.disabled = !info.camConnected;
    flipBtn.textContent = 'Flip tablet camera (' + (info.facing === 'back' ? 'Rear' : 'Front') + ')';
  }
  const useCamBtn = document.getElementById('tabletBridgeUseCamBtn');
  if (useCamBtn) useCamBtn.disabled = !info.camConnected;

  if (wasCam !== tabletBridge.camConnected) {
    if (tabletBridge.camConnected) {
      // Do not wait for the system's camera list first: on some laptops it never answers (a virtual camera such as Camo or
      // EOS Webcam Utility), and the tablet camera never started. Put the tablet in the menu and start it right away.
      try {
        tabletEnsureOption();
        if (currentDeviceId !== TABLET_CAM_ID) {
          const saved = savedCamera();
          if ((saved && saved.id === TABLET_CAM_ID) || !streamActive || tabletBridge.wasUsingCam) {
            tabletBridge.wasUsingCam = true;
            cameraSelect.value = TABLET_CAM_ID;
            initCamera(TABLET_CAM_ID);
          }
        }
      } catch (e) { }
    } else if (currentDeviceId === TABLET_CAM_ID) {
      // Remember that the tablet camera was active so a brief Wi-Fi drop auto-reclaims it on reconnect.
      tabletBridge.wasUsingCam = true;
    }
    // Then fill in the rest of the list (and drop the tablet from it when it goes away) once the system answers.
    enumerateCameras().catch(() => { });
  }
  if (wasGuest !== tabletBridge.guestConnected) {
    try { updateGuestStatus(); } catch (e) { }
    try { if (typeof pvGuestShapeChanged === 'function') pvGuestShapeChanged(); } catch (e) { }
    try { if (typeof applyStageAspect === 'function') applyStageAspect(); else if (typeof updateFullStage === 'function') updateFullStage(); } catch (e) { }
    if (tabletBridge.guestConnected) {
      tabletBridgeSync();
      tabletSoundSync(true);      // a tablet that just connected gets the sound files
    } else {
      syncRemoteFrameToBridge(false, false);
      tabletBridge.soundOk = false;
      tabletBridge.soundSig = '';
      // The tablet is gone: the laptop speaks again until a tablet reports its voices.
      tabletBridge.voiceOk = false;
      tabletBridge.voices = { en: [], fil: [] };
      try { if (typeof refreshFxUI === 'function') refreshFxUI(); } catch (e) { }
    }
  }
  if (wasFacing !== tabletBridge.facing) {
    // The tablet camera was flipped (front <-> rear): the menu name and Mirror "Auto" follow it, and the tablet's screen hears about it.
    try {
      const opt = Array.from(cameraSelect.options).find((o) => o.value === TABLET_CAM_ID);
      if (opt) opt.textContent = tabletCamOptionLabel();
      if (currentDeviceId === TABLET_CAM_ID) applyMirror();
    } catch (e) { }
  }
  if (tabletBridge.camConnected && tabletBridge.width > 0 && tabletBridge.height > 0 && ((wasW > 0 && wasH > 0 && (wasW > wasH) !== (tabletBridge.width > tabletBridge.height)) || wasW === 0)) {
    try { if (typeof applyStageAspect === 'function') applyStageAspect(); } catch (e) { }
  }
}

(function initTabletBridgeClient() {
  const guideBtn = document.getElementById('tabletBridgeGuideBtn');
  const guideBox = document.getElementById('tabletBridgeGuide');
  if (guideBtn && guideBox) {
    guideBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const open = guideBox.hidden;
      guideBox.hidden = !open;
      guideBtn.classList.toggle('open', open);
      guideBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // iPad app: this iPad can itself become a laptop's guest screen + camera (GuestBridgeViewController.swift).
  // Only iPad apps that have the native screen expose pbGuestBridge, so older installs never show a dead button.
  try {
    const ipadBox = document.getElementById('ipadBridgeBox');
    const ipadBtn = document.getElementById('ipadBridgeOpenBtn');
    const mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.pbGuestBridge;
    if (ipadBox && ipadBtn && mh) {
      ipadBox.classList.remove('hidden');
      ipadBtn.addEventListener('click', (e) => {
        e.preventDefault();
        try { window.webkit.messageHandlers.pbGuestBridge.postMessage({}); } catch (err) { }
      });
    }
  } catch (e) { }

  const isDesktop = !!(DESKTOP && window.pb4u && window.pb4u.bridge);
  const isTabletOrRemote = (typeof TABLET_LOCAL !== 'undefined' && TABLET_LOCAL) || (typeof LANREMOTE !== 'undefined' && LANREMOTE);
  const isMobile = typeof isMobileOS === 'function' && isMobileOS();
  const isWebLaptop = !isDesktop && !isTabletOrRemote && !isMobile;
  if (!isDesktop && !isWebLaptop) return;

  function handleAction(act) {
    if (!act || !act.action) return;
    const api = activeBridgeApi();
    const a = act.action;
    if (a === 'voiceCaps') { tabletVoiceCaps(act); return; }
    if (a === 'soundCaps') { tabletSoundCaps(act); return; }
    if (a === 'viewportCaps') {
      const vw = Math.round(Number(act.vw) || 0), vh = Math.round(Number(act.vh) || 0);
      if (vw > 0 && vh > 0) {
        const prev = tabletBridge.viewport;
        const prevAr = prev && prev.vh ? (prev.vw / prev.vh) : 0;
        const nextAr = vw / vh;
        tabletBridge.viewport = { vw, vh };
        try { if (typeof pvGuestShapeChanged === 'function') pvGuestShapeChanged(); } catch (e) { }
        if (act.init) {
          tabletSoundSync(true);
          tabletBridgeSync();
        } else if (!prev || Math.abs(prevAr - nextAr) > 0.015) {
          tabletBridgeSync();
        }
      } else if (act.init) {
        tabletSoundSync(true);
        tabletBridgeSync();
      }
      return;
    }
    if (a === 'payDown') { const ps = document.getElementById('paySheet'); if (ps && !ps.hidden) ps.dispatchEvent(new Event('pointerdown')); return; }
    if (a === 'payTap' && Array.isArray(act.path) && act.path.length && act.path.length <= 30) {
      // The same button on the laptop's pay screen (the tablet's copy has the same layout).
      let m = document.getElementById('paySheet');
      if (!m || m.hidden) return;
      for (const i of act.path) { m = m && m.children ? m.children[Number(i)] : null; }
      if (m && typeof m.click === 'function') m.click();
      return;
    }
    if (a === 'trigger') { if (!(document.getElementById('paySheet') && !document.getElementById('paySheet').hidden)) boothTrigger(true); return; }
    if (a === 'readyBack') { const rb = document.getElementById('readyBackBtn'); if (rb && !rb.hidden && (typeof guestReadyBackOn === 'undefined' || guestReadyBackOn)) rb.click(); return; }
    if (a === 'readyStart') { if (readyStartBtn) readyStartBtn.click(); return; }
    if (a === 'pickLayout' && act.key) { if (pickOpen) finishPick(act.key); return; }
    if (a === 'pickBack') { if (pickOpen && pickBackAllowed) finishPick('__back__'); return; }
    if (a === 'pickLook' && act.key) { guestPickLook(act.key); return; }
    if (a === 'toggleLooks') { guestLookOpen = !guestLookOpen; guestRender(); return; }
    if (a === 'retake') { if (retakeBtn && !retakeBtn.hidden) retakeBtn.click(); return; }
    if (a === 'done') { if (doneBtn && !doneBtn.hidden) doneBtn.click(); return; }
    if (a === 'retakeIndex') {
      const fr = filmTrack && filmTrack.querySelector('.film-frame[data-i="' + Number(act.index) + '"]');
      if (fr) fr.click();
      return;
    }
    if (a === 'nextGuest') {
      if (state === 'result' && typeof resetForNextGuest === 'function') resetForNextGuest();
      return;
    }
    if (a === 'deleteSession') {
      if (state !== 'result') return;
      try { qrGeneration++; } catch (e) { }
      try { if (typeof lastSessionThumbUrl !== 'undefined') lastSessionThumbUrl = ''; } catch (e) { }
      try { if (typeof syncWelcomeLastThumb === 'function') syncWelcomeLastThumb(); } catch (e) { }
      try {
        if (Array.isArray(shotCanvases)) {
          if (typeof pbReleaseShotList === 'function') pbReleaseShotList(shotCanvases);
          shotCanvases = [];
        }
      } catch (e) { }
      if (typeof resetForNextGuest === 'function') resetForNextGuest();
      if (typeof showToast === 'function') showToast('Session deleted.', 2600);
      return;
    }
    if (a === 'print') {
      if (state !== 'result' || printing) return;
      if (typeof noPrintSession === 'function' && noPrintSession()) {
        if (api) api.sendEvent({ type: 'toast', msg: 'Softcopy only — scan QR to save.' });
        return;
      }
      const max = printSize ? maxCopies(printSize) : 0;
      if (max < 1) {
        if (api) api.sendEvent({ type: 'toast', msg: 'Print limit reached.' });
        return;
      }
      const copies = Math.max(1, Math.min(max, Number(act.copies) || printPrefs.copies || 1));
      printCurrentPhoto(false, copies);
      return;
    }
    if (a === 'switchCam') {
      if (api) api.camCmd({ type: 'switchCam' });
    }
  }

  if (isDesktop) {
    tabletBridge.mode = 'desktop';
    tabletBridge.api = window.pb4u.bridge;
    const api = window.pb4u.bridge;
    const refreshInfo = () => api.info().then(renderTabletBridgeSetup).catch(() => { });
    refreshInfo();
    setInterval(refreshInfo, 10000);
    api.onStatus(renderTabletBridgeSetup);
    api.onAction(handleAction);
  } else {
    // Online Web Booth on a laptop: connect to the local Tablet Bridge inside photobooth4u Print Helper (127.0.0.1:17321).
    tabletBridge.webLaptop = true;
    let pollActive = false;
    let pollSeq = 0;

    const helperApi = {
      info: () => fetch(HELPER_BRIDGE_BASE + '/info', { cache: 'no-store', signal: AbortSignal.timeout(3000) }).then((r) => (r.ok ? r.json() : null)),
      renew: () => fetch(HELPER_BRIDGE_BASE + '/renew', { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(3000) }).then((r) => r.json()),
      pushState: (st) => fetch(HELPER_BRIDGE_BASE + '/state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(st || {}) }).catch(() => { }),
      sendEvent: (ev) => fetch(HELPER_BRIDGE_BASE + '/event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ev || {}) }).catch(() => { }),
      camCmd: (cmd) => fetch(HELPER_BRIDGE_BASE + '/cam-cmd', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cmd || {}) }).catch(() => { })
    };

    function markHelperDown(stateKey) {
      const wasActive = tabletBridge.mode === 'helper';
      pollActive = false;
      tabletBridge.mode = '';
      tabletBridge.api = null;
      tabletBridge.helperState = stateKey;
      if (wasActive) {
        renderTabletBridgeSetup({ port: 0, connected: false, camConnected: false, guestConnected: false, addresses: [] });
      }
      renderTabletBridgeHelperNote(stateKey);
    }

    async function runHelperPoll() {
      if (pollActive) return;
      pollActive = true;
      let fails = 0;
      while (pollActive && tabletBridge.mode === 'helper') {
        try {
          const r = await fetch(HELPER_BRIDGE_BASE + '/poll?after=' + pollSeq + '&wait=15000', {
            cache: 'no-store',
            signal: AbortSignal.timeout(20000)
          });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const j = await r.json();
          fails = 0;
          if (typeof j.seq === 'number') pollSeq = j.seq;
          if (j.info) renderTabletBridgeSetup(j.info);
          if (Array.isArray(j.actions)) {
            j.actions.forEach((act) => { try { handleAction(act); } catch (e) { } });
          }
        } catch (e) {
          if (++fails >= 3) {
            markHelperDown('missing');
            return;
          }
          await wait(1200);
        }
      }
    }

    async function probeHelperBridge(manual) {
      let r = null, j = null;
      try {
        r = await fetch(HELPER_BRIDGE_BASE + '/info', { cache: 'no-store', signal: AbortSignal.timeout(2500) });
        if (r.ok) j = await r.json();
      } catch (e) { r = null; }
      if (j && j.ok && j.port) {
        tabletBridge.mode = 'helper';
        tabletBridge.api = helperApi;
        tabletBridge.helperState = 'ready';
        if (typeof j.seq === 'number') pollSeq = j.seq;
        try { renderTabletBridgeSetup(j); } catch (e) { }
        runHelperPoll();
        if (manual) showToast('Tablet Bridge ready via Print Helper ✓', 3000);
        return;
      }
      if (r && r.status === 404) {
        markHelperDown('outdated');
        if (manual) showToast('Update Print Helper to v1.1.21+ for Tablet Bridge.', 4500);
        return;
      }
      markHelperDown('missing');
      if (manual) showToast('Print Helper not detected on this laptop yet.', 3500);
    }

    renderTabletBridgeHelperNote('missing');
    probeHelperBridge(false);
    setInterval(() => {
      if (tabletBridge.mode === 'helper') {
        helperApi.info().then((j) => { if (j && j.ok) renderTabletBridgeSetup(j); }).catch(() => { });
      } else {
        probeHelperBridge(false);
      }
    }, 10000);

    const retryBtn = document.getElementById('tabletBridgeRetryBtn');
    if (retryBtn) retryBtn.addEventListener('click', () => {
      retryBtn.disabled = true;
      probeHelperBridge(true).finally(() => { retryBtn.disabled = false; });
    });
  }

  const copyBtn = document.getElementById('tabletBridgeCopyBtn');
  const renewBtn = document.getElementById('tabletBridgeRenewBtn');
  const flipBtn = document.getElementById('tabletBridgeFlipBtn');
  if (copyBtn) copyBtn.addEventListener('click', () => {
    const u = tabletBridge.info && tabletBridge.info.primaryUrl;
    if (!u) return;
    if (window.pb4u && window.pb4u.copy) { window.pb4u.copy(u); showToast('Tablet bridge address copied.'); }
    else if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(u).then(() => showToast('Tablet bridge address copied.')).catch(() => { });
    } else {
      try {
        const ta = document.createElement('textarea');
        ta.value = u;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        showToast('Tablet bridge address copied.');
      } catch (e) { }
    }
  });
  if (renewBtn) renewBtn.addEventListener('click', () => {
    const api = activeBridgeApi();
    if (api && api.renew) api.renew().then((i) => { renderTabletBridgeSetup(i); showToast('New tablet pairing QR created.'); }).catch(() => { });
  });
  if (flipBtn) flipBtn.addEventListener('click', () => {
    const api = activeBridgeApi();
    if (api && api.camCmd) api.camCmd({ type: 'switchCam' });
  });

  // A way to pick the tablet camera by hand. The Camera menu hides itself when there is only one choice (a laptop with no
  // webcam), so if the automatic pick in renderTabletBridgeSetup() did not happen there was no way to choose it.
  if (flipBtn && flipBtn.parentNode && !document.getElementById('tabletBridgeUseCamBtn')) {
    const useBtn = document.createElement('button');
    useBtn.type = 'button';
    useBtn.className = 'action-btn';
    useBtn.id = 'tabletBridgeUseCamBtn';
    useBtn.style.cssText = 'width:auto; margin:0;';
    useBtn.textContent = 'Use tablet camera';
    useBtn.disabled = !tabletBridge.camConnected;
    flipBtn.parentNode.insertBefore(useBtn, flipBtn);
    useBtn.addEventListener('click', async () => {
      if (!tabletCamAvailable()) { showToast('The tablet camera is not connected yet. Open the bridge on the tablet first.', 5000); return; }
      useBtn.disabled = true;
      try {
        // No waiting for the system's camera list: it can hang on some laptops, and the tablet camera does not need it.
        tabletEnsureOption();
        cameraSelect.value = TABLET_CAM_ID;
        const ok = await Promise.race([initCamera(TABLET_CAM_ID), new Promise(res => setTimeout(() => res('slow'), 15000))]);
        try { saveCamera(); } catch (e) { }
        showToast(ok === 'slow' ? 'The tablet camera is taking a long time to start. Check the tablet is still on the bridge screen.'
          : ok ? 'Using the tablet camera.' : 'The tablet camera did not start. Check the tablet is still on the bridge screen.', 5000);
        try { enumerateCameras().catch(() => { }); } catch (e) { }
      } catch (e) {
        showToast('Tablet camera error: ' + ((e && e.message) || e), 6000);
      } finally {
        useBtn.disabled = !tabletBridge.camConnected;
      }
    });
  }
})();
