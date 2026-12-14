// ---- Natural voice: recorded clips of the host's fixed lines (ElevenLabs), played instead of the device's voice ----
// The clips are made by scripts/gen-voice-clips.mjs and published to /voice/natural/ on the website
// (manifest.json + the MP3 files). Why clips and not live speech: the countdown word has to land on the beat, the booth
// must keep working on venue Wi-Fi that drops, and nothing may cost credits per guest or carry an API key.
//
// Switched OFF until a complete set exists: the manifest's "sets" says which language + style sets are complete
// ("en|lively": true). Anything missing (no pack published, offline and not downloaded yet, a line without a clip)
// falls back to the device's own voice, exactly as before.
//
// manifest.json: { v: 1, voice: 'Jessica', sets: { 'en|lively': true }, clips: { 'en|lively|Three': ['en/lively/ab12.mp3', 512] } }
//                                                                                    key: lang|style|text -> [file, length in ms]
//
// Pasted into the booth script via /*@include sound/voice-clips.js*/ — top-level `var` and `function` only
// (a top-level const/let here is read too early by start-up code and stops the whole booth script).
// It uses audioCtx / soundOk / decodeAudio / fx / voiceLang / voiceStyle from the booth script, only when called.

var VOICE_CLIP_BASE = 'https://photobooth4u.netlify.app/voice/natural/';
var VOICE_CLIP_CACHE = 'pb-voice-natural-v1';
var VOICE_CLIP_MAX_DECODED = 48;      // decoded clips kept ready (the rest are decoded again when needed)
var VOICE_NATURAL = { name: '@natural', lang: 'en-US', localService: true, natural: true };   // what voicePick() hands back
var _vcMan = null;            // the manifest once it is here
var _vcLoading = false;
var _vcTried = 0;             // manifest attempts so far (99 = the website has no pack, stop asking)
var _vcBytes = {};            // file -> ArrayBuffer, kept in memory only where the Cache API is not available
var _vcDecoded = {};          // file -> { buf, lead }
var _vcPending = {};          // file -> promise while it is being fetched + decoded
var _vcOrder = [];            // decoded files, oldest first
var _vcPinned = {};           // files that are never dropped (3, 2, 1 and the smile cue)
var _vcActive = [];           // sources playing right now
var _vcGen = 0;               // bumped on every new line / stop: a clip still loading then stays silent
var _vcPrefetched = {};       // 'en|lively' -> true once the whole set has been asked for

function voiceClipTimeout(ms) {
  try { return typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined; } catch (e) { return undefined; }
}
function voiceClipCaches() {
  try { return typeof caches !== 'undefined' && caches && caches.open ? caches.open(VOICE_CLIP_CACHE).catch(function () { return null; }) : Promise.resolve(null); }
  catch (e) { return Promise.resolve(null); }
}

// ---- the manifest ----
function voiceClipsFetchManifest() {
  var url = VOICE_CLIP_BASE + 'manifest.json';
  return fetch(url, { cache: 'no-cache', signal: voiceClipTimeout(8000) }).then(function (r) {
    if (r.status === 404) { _vcTried = 99; return null; }      // no pack on the website (yet): nothing to do
    if (!r.ok) throw new Error('HTTP ' + r.status);
    var copy = r.clone();
    voiceClipCaches().then(function (c) { if (c) c.put(url, copy).catch(function () { }); });
    return r.json();
  }).catch(function (e) {
    // no internet: the copy kept from last time
    return voiceClipCaches().then(function (c) { return c ? c.match(url) : null; }).then(function (r) { if (!r) throw e; return r.json(); });
  });
}
function voiceClipsLoad() {
  if (_vcMan || _vcLoading || _vcTried >= 3) return;
  if (typeof fetch !== 'function') { _vcTried = 99; return; }
  _vcLoading = true; _vcTried++;
  var done = function (m) {
    _vcLoading = false;
    if (m && m.sets && m.clips) {
      _vcMan = m;
      try { if (typeof refreshFxUI === 'function') refreshFxUI(); } catch (e) { }       // the Voice list gains "Natural voice"
    } else if (_vcTried < 3) {
      setTimeout(voiceClipsLoad, 20000 * _vcTried);             // the booth may only get online after start-up
    }
  };
  try { voiceClipsFetchManifest().then(done, function () { done(null); }); } catch (e) { done(null); }
}
function voiceClipsName() { return _vcMan && _vcMan.voice ? String(_vcMan.voice).slice(0, 30) : ''; }
// Is there a complete natural-voice set for this language + style? (The first call starts loading the manifest.)
function voiceClipsReadyFor(lang, style) {
  if (!_vcMan) {
    try { if (typeof fx === 'undefined' || fx.vOn !== false) voiceClipsLoad(); } catch (e) { }
    return false;
  }
  return !!(_vcMan.sets && _vcMan.sets[lang + '|' + style]);
}
// "Automatic" and "Natural voice" use the clips; a device voice picked on purpose does not.
function voiceClipsNameOk() { return fx.vName === '' || fx.vName === '@natural'; }
// Should the natural voice say the countdown right now?
function voiceClipsWanted() {
  try {
    if (!voiceClipsNameOk()) return false;
    if (typeof voiceViaTablet === 'function' && voiceViaTablet()) return false;      // the tablet's own voice says it there
    if (typeof audioCtx !== 'function' || !audioCtx()) return false;
    var lang = voiceLang(), st = voiceStyle();
    if (!voiceClipsReadyFor(lang, st)) return false;
    voiceClipsPrefetch(lang, st);
    return true;
  } catch (e) { return false; }
}
function voiceClipEntry(lang, style, text) {
  var e = _vcMan && _vcMan.clips && _vcMan.clips[lang + '|' + style + '|' + text];
  return e ? { file: String(e[0]), ms: Number(e[1]) || 0 } : null;
}
// For voice-host.js: the real length of a recorded line (its timing needs no guessing), 0 when the natural voice is not in
// use, -1 when it is but this line has no recording (the host then picks another line).
function voiceClipsMeasure(text) {
  if (!_vcMan || !voiceClipsWanted()) return 0;
  var e = voiceClipEntry(voiceLang(), voiceStyle(), text);
  return e ? Math.max(1, e.ms) : -1;
}
VOICE_HOST_MEASURE = voiceClipsMeasure;       // voice-host.js is included just before this file

// ---- clip files: fetched once, then kept on the device so the countdown also works without internet ----
function voiceClipGetBytes(file) {
  if (_vcBytes[file]) return Promise.resolve(_vcBytes[file]);
  var url = VOICE_CLIP_BASE + file;
  return voiceClipCaches().then(function (c) {
    var fromNet = function () {
      return fetch(url, { signal: voiceClipTimeout(15000) }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        if (c) { try { c.put(url, r.clone()).catch(function () { }); } catch (e) { } }
        return r.arrayBuffer();
      }).then(function (ab) { if (!c) _vcBytes[file] = ab; return ab; });
    };
    return c ? c.match(url).then(function (m) { return m ? m.arrayBuffer() : fromNet(); }) : fromNet();
  });
}
function voiceClipTrim() {
  while (_vcOrder.length > VOICE_CLIP_MAX_DECODED) {
    var drop = -1;
    for (var i = 0; i < _vcOrder.length; i++) { if (!_vcPinned[_vcOrder[i]]) { drop = i; break; } }
    if (drop < 0) return;
    delete _vcDecoded[_vcOrder.splice(drop, 1)[0]];
  }
}
// Fetches + decodes one clip. "lead" is the silence before the voice starts, so the word can start on time.
function voiceClipDecode(file) {
  if (_vcDecoded[file]) return Promise.resolve(_vcDecoded[file]);
  if (_vcPending[file]) return _vcPending[file];
  var c = audioCtx();
  if (!c) return Promise.reject(new Error('no audio'));
  _vcPending[file] = voiceClipGetBytes(file).then(function (ab) {
    return decodeAudio(c, ab.slice(0));          // decoding hands the bytes over: decode a copy
  }).then(function (buf) {
    var ch = buf.getChannelData(0), n = ch.length, i = 0;
    while (i < n && Math.abs(ch[i]) < 0.02) i++;
    var rec = { buf: buf, lead: i >= n ? 0 : Math.max(0, (i - Math.round(buf.sampleRate * 0.006)) / buf.sampleRate) };
    _vcDecoded[file] = rec; _vcOrder.push(file); voiceClipTrim();
    delete _vcPending[file];
    return rec;
  }, function (e) { delete _vcPending[file]; throw e; });
  return _vcPending[file];
}
// Quietly downloads this language + style (a few MB) and keeps 3, 2, 1 and the smile cue ready to play at once.
function voiceClipsPrefetch(lang, style) {
  var key = lang + '|' + style;
  if (_vcPrefetched[key] || !_vcMan || !_vcMan.sets || !_vcMan.sets[key]) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  _vcPrefetched[key] = true;
  try {
    var seen = {}, rest = [], first = [], nums = (typeof VOICE_HOST_NUMS !== 'undefined' && VOICE_HOST_NUMS[lang]) || [];
    var banks = (typeof VOICE_HOST_LINES !== 'undefined' && VOICE_HOST_LINES[lang] && VOICE_HOST_LINES[lang][style]) || {};
    [nums[3], nums[2], nums[1]].concat(banks.smile || []).forEach(function (t) {
      var e = t && voiceClipEntry(lang, style, t);
      if (e && !seen[e.file]) { seen[e.file] = 1; _vcPinned[e.file] = true; first.push(e.file); }
    });
    for (var k in _vcMan.clips) {
      if (k.indexOf(key + '|') !== 0) continue;
      var f = String(_vcMan.clips[k][0]);
      if (!seen[f]) { seen[f] = 1; rest.push(f); }
    }
    first.forEach(function (f2) { voiceClipDecode(f2).catch(function () { }); });
    var i = 0, running = 0;
    var next = function () {
      while (running < 2 && i < rest.length) {
        running++;
        voiceClipGetBytes(rest[i++]).catch(function () { }).then(function () { running--; setTimeout(next, 80); });
      }
    };
    setTimeout(next, 1500);          // after the first clips, so the countdown never waits behind the download
  } catch (e) { }
}

// ---- playing ----
function voiceClipStop() {
  _vcGen++;
  while (_vcActive.length) { var s = _vcActive.pop(); try { s.onended = null; s.stop(); } catch (e) { } }
}
// Plays the recording of this exact line. Returns how long it takes in ms, or 0 when there is no clip (the caller then
// uses the device voice). onFail runs if the clip then turns out to be unplayable (not downloaded and no internet).
function voiceClipSay(lang, style, text, vol, onFail) {
  var e = voiceClipEntry(lang, style, text);
  if (!e) return 0;
  var c = typeof soundOk === 'function' ? soundOk() : null;
  if (!c) return 0;
  voiceClipStop();                    // never let a late word pile up behind the next one
  var gen = _vcGen;
  var play = function (rec) {
    if (gen !== _vcGen) return;       // cancelled (next line, Done, Cancel) while it was still loading
    var s = c.createBufferSource(), g = c.createGain();
    s.buffer = rec.buf; g.gain.value = Math.max(0, Math.min(1.5, Number(vol) || 1));
    s.connect(g); g.connect(c.destination);
    s.onended = function () { var i = _vcActive.indexOf(s); if (i >= 0) _vcActive.splice(i, 1); };
    _vcActive.push(s);
    s.start(c.currentTime, rec.lead);
  };
  var ready = _vcDecoded[e.file];
  if (ready) { play(ready); return Math.max(1, Math.round((ready.buf.duration - ready.lead) * 1000)); }
  voiceClipDecode(e.file).then(play, function () { if (gen === _vcGen && onFail) { try { onFail(); } catch (x) { } } });
  return e.ms;
}
