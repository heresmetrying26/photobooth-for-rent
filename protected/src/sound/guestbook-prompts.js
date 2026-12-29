// ---- Video guestbook voice prompts: a welcome when the guest taps Record, a thank-you when they tap Save ----
// Each prompt is one of:
//   off     nothing is said (the default, and what older setups get)
//   ready   a ready-made line, recorded once with ElevenLabs by photobooth4u (Admin > Guestbook voice lines). The booth never talks
//           to ElevenLabs: it copies the finished MP3 into the setup, so it plays with no internet and follows the setup to every device
//   text    the client's own words, said by the voice built into this device. Never sent anywhere
//   own     the client's own recording (up to GB_SAY_MAX_S seconds)
// The welcome always ends BEFORE recording starts, so it is never in the guest's video.
// This file is pasted into the middle of the booth script, and cleanGbPrefs() runs before its `var`s are set: the functions called from
// there (gbCleanVoice and what it calls) use no variable of this file.
var GB_SAY_BASE = 'https://photobooth4u.netlify.app/api/guestbook-voice';
var GB_SAY_MAX_S = 15;
var GB_SAY_LEAD_MS = 2700;        // 3, 2, 1 starts this long before the voice ends
var gbSay = { gen: 0, src: null, live: false, est: 0, buf: {}, list: null, loading: null, tried: 0 };

function gbCleanSay(s) {
  s = s && typeof s === 'object' ? s : {};
  var id = function (v) { return typeof v === 'string' && /^a[A-Za-z0-9]{8,32}$/.test(v) ? v : ''; };
  var word = function (v) { return typeof v === 'string' && /^[a-z0-9-]{1,40}$/.test(v) ? v : ''; };
  var o = s.own && id(s.own.id) ? { id: id(s.own.id), name: String(s.own.name || 'My recording').replace(/[<>]/g, '').slice(0, 60) } : null;
  var r = s.rec && id(s.rec.id) && word(s.rec.line) ? { id: id(s.rec.id), line: word(s.rec.line), key: word(s.rec.key) } : null;
  return {
    mode: ['ready', 'text', 'own'].indexOf(s.mode) >= 0 ? s.mode : 'off',
    text: typeof s.text === 'string' ? s.text.replace(/[<>]/g, '').replace(/\s+/g, ' ').slice(0, 200) : '',
    line: word(s.line), rec: r, own: o
  };
}
function gbCleanVoice(v) {
  v = v && typeof v === 'object' ? v : {};
  return {
    lang: v.lang === 'fil' ? 'fil' : 'en', who: v.who === 'm' ? 'm' : 'f',
    vol: Math.max(20, Math.min(150, Math.round(Number(v.vol) || 100))), hi: gbCleanSay(v.hi), ty: gbCleanSay(v.ty)
  };
}
// The sound files the setup needs (for the sync to other devices).
function gbSayAssetIds() {
  var v = gbPrefs.voice, out = [];
  [v.hi, v.ty].forEach(function (s) { if (s.own) out.push(s.own.id); if (s.rec) out.push(s.rec.id); });
  return out;
}
function gbSaySound(kind) { var s = gbPrefs.voice[kind]; return s.mode === 'own' && s.own ? s.own.id : s.mode === 'ready' && s.rec ? s.rec.id : ''; }
function gbSayOn(kind) { var s = gbPrefs.voice[kind]; return s.mode === 'text' ? !!s.text.trim() : !!gbSaySound(kind); }

// ---- Playing ----
function gbSayStop() {
  gbSay.gen++; gbSay.live = false;
  var s = gbSay.src; gbSay.src = null;
  if (s) { try { s.onended = null; s.stop(); } catch (e) { } }
  if (gbSay.spoke) {
    gbSay.spoke = false;
    try { var V = voiceNative(); if (V) V.stop(); else { var ss = voiceSynth(); if (ss) ss.cancel(); } } catch (e) { }
  }
}
// The device's own voices for a language. Not voicesFor(): that one can answer with the voices of a tablet guest screen.
function gbTextVoice(lang) {
  var all = [], V = voiceNative(), ss = V ? null : voiceSynth(), re = lang === 'fil' ? /^(fil|tl)([-_]|$)/i : /^en([-_]|$)/i;
  try {
    if (V) all = JSON.parse(V.voices(lang) || '[]').map(function (v) { return { name: String(v.name), lang: String(v.lang || ''), localService: !!v.local }; });
    else if (ss) all = ss.getVoices() || [];
  } catch (e) { }
  all = Array.prototype.filter.call(all, function (v) { return re.test(v.lang || '') && (v.localService || navigator.onLine !== false); });
  return all.length ? voiceHostPickBest(all, '', lang, 'lively') : null;
}
async function gbSayBuffer(id) {
  if (gbSay.buf[id]) return gbSay.buf[id];
  if (!ASSETS[id]) await Promise.race([ensureAssets([id]), wait(3000)]);
  if (!ASSETS[id]) return null;
  return (gbSay.buf[id] = await decodeAudio(audioCtx(), dataUrlBytes(ASSETS[id].url)));
}
// Read the files while the guest is still looking at the screen, so the voice starts the moment they tap.
function gbSayPrep() { ['hi', 'ty'].forEach(function (k) { var id = gbSaySound(k); if (id) gbSayBuffer(id).catch(function () { }); }); }
// Starts a prompt. Answers how long it takes in ms, or 0 when nothing is said: the guestbook then simply goes on.
async function gbSayPlay(kind) {
  gbSayStop();
  if (!gbSayOn(kind)) return 0;
  var gen = gbSay.gen, v = gbPrefs.voice, s = v[kind], vol = v.vol / 100;
  var over = function () { if (gen === gbSay.gen) { gbSay.live = false; gbSay.src = null; } };
  try {
    if (s.mode === 'text') {
      var tv = gbTextVoice(v.lang) || gbTextVoice('en'), V = voiceNative(), ss = V ? null : voiceSynth(), text = s.text.trim();
      if (!tv) return 0;
      // How long it will take is a guess. On the generous side: a second of quiet is better than the voice in the guest's video.
      var est = Math.min(25000, Math.round(voiceHostEstimateMs(text, 1) * 1.25) + 700);
      if (V) {
        if (!(typeof V.speakStyled === 'function' ? V.speakStyled(text, tv.name, Math.min(1, vol), 1, 1) : V.speak(text, tv.name, Math.min(1, vol)))) return 0;
        setTimeout(over, est);                     // the app does not say when it has finished
      } else {
        if (ss.speaking || ss.pending) ss.cancel();
        if (ss.paused) ss.resume();
        var u = gbSay.utter = new SpeechSynthesisUtterance(text);      // kept: Chrome forgets onend when the object is thrown away
        u.voice = tv; u.lang = tv.lang; u.volume = Math.min(1, vol); u.onend = u.onerror = over;
        ss.speak(u);
      }
      gbSay.live = true; gbSay.spoke = true;
      return est;
    }
    var c = audioCtx(); if (!c) return 0;
    if (c.state !== 'running') await Promise.race([c.resume(), wait(700)]);      // iPad: "interrupted" after the microphone opened
    if (c.state !== 'running') return 0;
    var b = await gbSayBuffer(gbSaySound(kind));
    if (!b || gen !== gbSay.gen) return 0;
    var src = c.createBufferSource(), g = c.createGain();
    src.buffer = b; g.gain.value = vol; src.connect(g); g.connect(c.destination); src.onended = over;
    gbSay.src = src; gbSay.live = true;
    src.start(0, 0, GB_SAY_MAX_S);
    return Math.round(Math.min(GB_SAY_MAX_S, b.duration) * 1000);
  } catch (e) { console.error('Video guestbook voice:', e); over(); return 0; }
}
// Welcome (when it is on) and 3, 2, 1. False = the guest closed the screen meanwhile.
async function vgCountIn() {
  var on = function () { return vg.state === 'counting'; };
  var skip = vg.heardAt && Date.now() - vg.heardAt < 60000;       // the same guest again (Retake): they have heard it
  vg.heardAt = 0;
  var ms = skip ? 0 : await gbSayPlay('hi');
  if (!on()) { gbSayStop(); return false; }
  if (ms) {
    vgText(gbPrefs.title || 'Welcome!', 'Recording starts after 3, 2, 1.');
    for (var until = Date.now() + ms - GB_SAY_LEAD_MS; Date.now() < until && gbSay.live;) { await wait(80); if (!on()) return false; }
    vgText('Get ready…', '');
  }
  for (var n = 3; n >= 1; n--) { vgBig(String(n)); await wait(1000); if (!on()) return false; }
  if (ms) {
    for (var end = Date.now() + 12000; gbSay.live && Date.now() < end;) { await wait(80); if (!on()) return false; }      // a voice that is slower than guessed
    gbSayStop();
    await wait(250);                               // the sound in the room dies away
  }
  return on();
}

// ---- Ready-made lines: { lines: [{ id, kind, name, en, fil }], clips: { "<line>-<lang>-<f|m>": "<file key>" } } ----
function gbSayUrl() { return /(^|--)photobooth4u\.netlify\.app$/.test(location.hostname) ? '/api/guestbook-voice' : GB_SAY_BASE; }
function gbSayList() {
  if (gbSay.list) return Promise.resolve(gbSay.list);
  if (!gbSay.loading) {
    gbSay.loading = fetch(gbSayUrl(), { signal: voiceClipTimeout(10000) }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { gbSay.list = { lines: Array.isArray(j.lines) ? j.lines : [], clips: j.clips || {} }; return gbSay.list; })
      .catch(function () { return null; }).then(function (l) { gbSay.loading = null; return l; });
  }
  return gbSay.loading;
}
function gbSayLines(kind) {
  var v = gbPrefs.voice;
  return gbSay.list ? gbSay.list.lines.filter(function (l) { return l.kind === kind && gbSay.list.clips[l.id + '-' + v.lang + '-' + v.who]; }) : [];
}
function gbBytesB64(ab) { var u = new Uint8Array(ab), s = ''; for (var i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
// Copies the chosen line's recording into the setup.
async function gbSayTake(kind) {
  var v = gbPrefs.voice, s = v[kind], want = s.line + '-' + v.lang + '-' + v.who;
  if (s.mode !== 'ready' || !s.line || (s.rec && s.rec.key === want)) return true;
  var key = gbSay.list && gbSay.list.clips[want];
  if (!key) return false;
  var r = await fetch(gbSayUrl() + '?c=' + encodeURIComponent(key), { signal: voiceClipTimeout(20000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  var id = await addAsset('data:audio/mpeg;base64,' + gbBytesB64(await r.arrayBuffer()));
  v = gbPrefs.voice; s = v[kind];
  if (s.line + '-' + v.lang + '-' + v.who !== want) return false;      // changed again while it was loading
  s.rec = { id: id, line: s.line, key: want };
  return true;
}

// ---- Setup > Extras > Video guestbook > Voice prompts ----
function gbSayEl(kind, what) { return document.getElementById('gbSay' + (kind === 'hi' ? 'Hi' : 'Ty') + what); }
function gbSaySave() { gbChanged(); gbSayUi(); }
function gbSayUi() {
  var v = gbPrefs.voice, any = false, ready = false, text = false;
  ['hi', 'ty'].forEach(function (k) {
    var s = v[k], el = function (w) { return gbSayEl(k, w); };
    any = any || s.mode !== 'off'; ready = ready || s.mode === 'ready'; text = text || s.mode === 'text';
    el('Mode').value = s.mode;
    el('Line').hidden = s.mode !== 'ready'; el('Text').hidden = s.mode !== 'text'; el('Own').hidden = s.mode !== 'own';
    if (document.activeElement !== el('Text')) el('Text').value = s.text;
    el('Name').textContent = s.own ? s.own.name : 'No recording yet';
    el('Play').hidden = !gbSayOn(k);
    var note = '';
    if (s.mode === 'ready') {
      var lines = gbSayLines(k), sel = el('Line'), sig = lines.map(function (l) { return l.id + l[v.lang]; }).join('|');
      if (sel.dataset.sig !== sig || !sel.options.length) {
        sel.dataset.sig = sig; sel.replaceChildren();
        [{ id: '', name: 'Choose a line' }].concat(lines).forEach(function (l) {
          var o = document.createElement('option'); o.value = l.id; o.textContent = l.id ? l.name + ': ' + l[v.lang] : l.name; sel.appendChild(o);
        });
      }
      sel.value = s.line; if (sel.selectedIndex < 0) sel.value = '';
      var now = lines.filter(function (l) { return l.id === s.line; })[0];
      note = now ? '“' + now[v.lang] + '”' : gbSay.loading ? 'Loading the lines…'
        : !gbSay.list ? (s.rec ? 'Your chosen line is saved. Connect to the internet to pick another.' : 'Connect to the internet once to choose a line.')
          : lines.length ? 'Choose what guests hear.' : 'No ready-made lines in this language and voice yet. Try another one, type your own words, or upload a recording.';
    } else if (s.mode === 'text') {
      note = (s.text.length > 160 ? 200 - s.text.length + ' letters left. ' : '') + 'Read by the voice built into this device.';
    } else if (s.mode === 'own') note = 'MP3, WAV or M4A, up to ' + GB_SAY_MAX_S + ' seconds. Longer ones are cut.';
    el('Note').textContent = note; el('Note').hidden = !note;
  });
  if (ready && !gbSay.list && !gbSay.loading && Date.now() - gbSay.tried > 60000) { gbSay.tried = Date.now(); gbSayList().then(function (l) { if (l) gbSayUi(); }); }
  document.getElementById('gbSayOpts').hidden = !any;
  document.getElementById('gbSayLang').value = v.lang; document.getElementById('gbSayWho').value = v.who;
  document.getElementById('gbSayLangRow').hidden = !ready && !text; document.getElementById('gbSayWhoRow').hidden = !ready;
  document.getElementById('gbSayCredit').hidden = !ready;
  gbSlider('gbSayVol', v.vol, v.vol + '%');
  var w = '';
  if (text) {
    if (!gbTextVoice(v.lang)) w = gbTextVoice('en') ? 'This device has no Filipino voice, so your words will be read by an English voice. Uploading a recording will sound better.' : 'This device has no built-in voice. Choose a ready-made line or upload a recording instead.';
  }
  document.getElementById('gbSayWarn').textContent = w; document.getElementById('gbSayWarn').hidden = !w;
}
async function gbSayReady() {
  if (gbPrefs.voice.hi.mode !== 'ready' && gbPrefs.voice.ty.mode !== 'ready') return;
  var p = gbSayList(); gbSayUi(); await p;
  var bad = false;
  for (var k of ['hi', 'ty']) { try { if (!(await gbSayTake(k)) && gbSay.list && gbPrefs.voice[k].line && !gbSayLines(k).length) gbPrefs.voice[k].rec = null; } catch (e) { bad = true; } }
  if (bad) showToast('Could not download that line. Check the internet and choose it again.', 4500);
  gbSaySave(); gbSayPrep();
}
function gbSayInit() {
  var fileFor = 'hi', file = document.getElementById('gbSayFile');
  ['hi', 'ty'].forEach(function (k) {
    var on = function (w, ev, f) { gbSayEl(k, w).addEventListener(ev, f); };
    on('Mode', 'change', function () { gbSayStop(); gbPrefs.voice[k].mode = this.value; gbSaySave(); gbSayReady(); });
    on('Line', 'change', function () { gbSayStop(); gbPrefs.voice[k].line = this.value; if (!this.value) gbPrefs.voice[k].rec = null; gbSaySave(); gbSayReady(); });
    on('Text', 'input', function () { gbPrefs.voice[k].text = this.value; gbSaySave(); });
    on('Up', 'click', function () { unlockAudio(); fileFor = k; file.click(); });
    on('Play', 'click', async function () { unlockAudio(); if (gbSay.live) return gbSayStop(); if (!(await gbSayPlay(k))) showToast('This device could not play it. Tap Play again.', 3500); });
  });
  file.addEventListener('change', async function () {
    var f = file.files && file.files[0], k = fileFor; file.value = '';
    if (!f) return;
    try {
      var id = await addAsset(await soundFileToWav(f, GB_SAY_MAX_S));
      gbPrefs.voice[k].own = { id: id, name: f.name.replace(/\.[a-z0-9]+$/i, '') };
      gbSaySave(); gbSayPlay(k);
    } catch (e) { showToast(e && e.message || 'That sound could not be used.', 5000); }
  });
  document.getElementById('gbSayLang').addEventListener('change', function () { gbPrefs.voice.lang = this.value; gbSaySave(); gbSayReady(); });
  document.getElementById('gbSayWho').addEventListener('change', function () { gbPrefs.voice.who = this.value; gbSaySave(); gbSayReady(); });
  document.getElementById('gbSayVol').addEventListener('input', function () { gbPrefs.voice.vol = Number(this.value); gbSaySave(); });
}
