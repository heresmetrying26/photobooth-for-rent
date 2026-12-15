// Natural countdown voice (protected/src/sound/voice-clips.js): the recorded-clip player.
// 1. Part-file hygiene (it is pasted into the middle of the booth script: top-level var / function only).
// 2. Off until a complete set exists: no pack on the website, an unfinished set, a device voice picked on purpose and a tablet
//    guest screen all keep the device voice exactly as before.
// 3. With a complete set: timing uses the recording's real length, lines without a recording are never picked, the
//    leading silence is skipped, a new line / stop cuts the old one, a clip that can't load falls back to the device voice.
// 4. The built booth page carries the wiring.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const hostSrc = readFileSync(join(ROOT, 'protected', 'src', 'sound', 'voice-host.js'), 'utf8');
const clipSrc = readFileSync(join(ROOT, 'protected', 'src', 'sound', 'voice-clips.js'), 'utf8');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const boothSrc = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');

let bad = 0;
const fail = (m) => { bad++; console.error('FAIL:', m); };
const ok = (m) => console.log('PASS:', m);
const check = (cond, m) => { if (!cond) fail(m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. hygiene
clipSrc.split(/\r?\n/).forEach((line, i) => {
  if (/^(const|let|class)\s/.test(line)) fail('voice-clips.js:' + (i + 1) + ' uses top-level ' + line.split(/\s/)[0] + ' (must use var)');
});
check(boothSrc.includes('/*@include sound/voice-clips.js*/'), 'booth.src.html does not include sound/voice-clips.js');
check(boothSrc.indexOf('/*@include sound/voice-host.js*/') < boothSrc.indexOf('/*@include sound/voice-clips.js*/'), 'voice-clips.js must be included after voice-host.js');
ok('voice-clips.js uses top-level var/function only and is included after voice-host.js');

// A fresh page-like context: voice-host.js + voice-clips.js with the few booth functions they call stubbed.
const THREE = 'en|lively|Three', TWO = 'en|lively|Two', ONE = 'en|lively|One';
function makeCtx({ manifest, status = 200, fx = {}, tablet = false, failClips = false }) {
  const started = [], sources = [], fetched = [];
  const sb = {
    console, Promise, setTimeout, clearTimeout, Math, Number, String, Object, Array, JSON, Float32Array, Error,
    navigator: { onLine: true },
    fx: Object.assign({ sound: true, vOn: true, vLang: 'en', vName: '', vStyle: 'lively' }, fx),
    refreshed: 0, refreshFxUI() { sb.refreshed++; },
    voiceLang() { return 'en'; }, voiceStyle() { return sb.fx.vStyle; }, voiceViaTablet() { return tablet; },
    audioCtx() { return sb.ctx; }, soundOk() { return sb.ctx; },
    decodeAudio() {
      return Promise.resolve({
        sampleRate: 1000, duration: 0.5,
        getChannelData() { const a = new Float32Array(500); for (let i = 100; i < 500; i++) a[i] = 0.5; return a; }      // 100 ms of silence, then the voice
      });
    },
    fetch(url) {
      fetched.push(String(url));
      if (/manifest\.json$/.test(url)) {
        return Promise.resolve({ status, ok: status === 200, clone() { return this; }, json: () => Promise.resolve(manifest) });
      }
      if (failClips) return Promise.resolve({ status: 500, ok: false });
      return Promise.resolve({ status: 200, ok: true, clone() { return this; }, arrayBuffer: () => Promise.resolve(new ArrayBuffer(16)) });
    },
    started, sources, fetched
  };
  sb.ctx = {
    state: 'running', currentTime: 5, destination: {},
    createBufferSource() { const s = { buffer: null, onended: null, stopped: false, connect() { }, start(when, off) { started.push({ when, off, buffer: s.buffer }); }, stop() { s.stopped = true; } }; sources.push(s); return s; },
    createGain() { return { gain: { value: 1 }, connect() { } }; }
  };
  vm.createContext(sb);
  vm.runInContext(hostSrc, sb);
  vm.runInContext(clipSrc, sb);
  return sb;
}
const PACK = { v: 1, voice: 'Jessica', sets: { 'en|lively': true }, clips: { [THREE]: ['en/lively/three.mp3', 761], [TWO]: ['en/lively/two.mp3', 709], [ONE]: ['en/lively/one.mp3', 631], 'en|lively|Smile!': ['en/lively/smile.mp3', 761], 'en|lively|Get ready to smile in': ['en/lively/in.mp3', 1545] } };
const loaded = async (sb) => { sb.voiceClipsReadyFor('en', 'lively'); await wait(30); return sb; };

// 2. off until complete
{
  const a = await loaded(makeCtx({ manifest: null, status: 404 }));
  check(a.voiceClipsWanted() === false, 'a website with no pack must keep the device voice');
  check(a.VOICE_HOST_MEASURE('Three') === 0, 'with no pack the host must use its normal estimates (measure 0)');
  check(a.fetched.length === 1, 'a missing pack must be asked for once, not again and again (asked ' + a.fetched.length + ' times)');
  const est = a.voiceHostEstimateMs('Get ready to smile in', 1);
  const plain = vm.runInContext(hostSrc + '\nvoiceHostEstimateMs("Get ready to smile in", 1);', vm.createContext({}));
  check(est === plain, 'no pack: the estimate must be exactly the old one (' + est + ' vs ' + plain + ')');

  const b = await loaded(makeCtx({ manifest: Object.assign({}, PACK, { sets: {} }) }));
  check(b.voiceClipsWanted() === false, 'a pack with no complete set must keep the device voice');

  const c = await loaded(makeCtx({ manifest: PACK, fx: { vName: 'Microsoft Zira' } }));
  check(c.voiceClipsWanted() === false, 'a device voice picked on purpose must be kept');
  const d = await loaded(makeCtx({ manifest: PACK, fx: { vName: '@natural' } }));
  check(d.voiceClipsWanted() === true, '"Natural voice" in the list must turn the clips on');
  const e = await loaded(makeCtx({ manifest: PACK, tablet: true }));
  check(e.voiceClipsWanted() === false, 'with a tablet guest screen the tablet keeps saying the countdown');
  const f = await loaded(makeCtx({ manifest: PACK, fx: { vStyle: 'hype' } }));
  check(f.voiceClipsWanted() === false, 'a style with no complete set (hype) must keep the device voice');
  const g = await loaded(makeCtx({ manifest: { oops: 1 } }));
  check(g.voiceClipsWanted() === false, 'a broken manifest must not turn anything on');
  ok('natural voice stays off for: no pack, unfinished set, other style, device voice picked, tablet, broken manifest');
}

// 3. on with a complete set
{
  const s = await loaded(makeCtx({ manifest: PACK }));
  check(s.voiceClipsWanted() === true, 'a complete set must turn the clips on');
  check(s.refreshed >= 1, 'the Setup voice list must be refreshed when the pack arrives');
  check(s.voiceClipsName() === 'Jessica', 'the voice name for the Setup list');
  check(s.voiceHostEstimateMs('Three', 1) === 761 + 60, 'timing must use the recording\'s real length (got ' + s.voiceHostEstimateMs('Three', 1) + ')');
  check(s.VOICE_HOST_MEASURE('A line nobody recorded') === -1, 'a line with no recording must report -1');
  const heard = s.voiceHostPickFit('k', ['Get ready to smile in', 'A line nobody recorded {sec}'], { sec: 12 }, 99999, 1);
  check(heard === 'Get ready to smile in', 'the host must only pick lines that have a recording (picked "' + heard + '")');
  check(s.voiceHostPickFit('k2', ['Nothing recorded here {sec}'], { sec: 12 }, 99999, 1) === '', 'no recorded line fits: the host stays quiet, never switches voice');

  // pinned countdown clips are fetched + decoded without being asked
  await wait(30);
  check(['en/lively/three.mp3', 'en/lively/two.mp3', 'en/lively/one.mp3', 'en/lively/smile.mp3'].every((f) => s.fetched.some((u) => u.endsWith(f))), '3, 2, 1 and the smile cue must be fetched ahead of time');

  // playing: leading silence skipped, a new line cuts the old one
  const ms = s.voiceClipSay('en', 'lively', 'Three', 0.85, null);
  check(ms > 0 && ms <= 761, 'voiceClipSay must report a length (got ' + ms + ')');
  await wait(20);
  check(s.started.length >= 1, 'the clip must start playing once it is ready');
  const first = s.started[s.started.length - 1];
  check(Math.abs(first.off - 0.094) < 0.002, 'playback must skip the leading silence (offset ' + first.off + ', wanted 0.094)');
  check(first.when === 5, 'the clip must start now (ctx.currentTime)');
  check(s.sources[0].stopped === false, 'the first clip must still be playing before the next line');
  s.voiceClipSay('en', 'lively', 'Two', 0.85, null);
  check(s.sources[0].stopped === true, 'a new line must cut off the one still playing');
  await wait(20);
  check(s.started.length === 2, 'the new line must start (started ' + s.started.length + ')');
  s.voiceClipStop();
  check(s.sources[1].stopped === true, 'stop must cut off what is playing');
  check(s.voiceClipSay('en', 'lively', 'A line nobody recorded', 1, null) === 0, 'a line with no clip must return 0 so the device voice takes over');

  // stop while still loading: stays silent
  const t = await loaded(makeCtx({ manifest: PACK }));
  const startedBefore = t.started.length;
  t.voiceClipSay('en', 'lively', 'Get ready to smile in', 1, null);
  t.voiceClipStop();
  await wait(30);
  check(t.started.length === startedBefore, 'a clip cancelled while it was still loading must stay silent');

  // a clip that cannot load: the device voice is used
  const u = await loaded(makeCtx({ manifest: PACK, failClips: true }));
  let failed = 0;
  u.voiceClipSay('en', 'lively', 'Get ready to smile in', 1, () => { failed++; });
  await wait(40);
  check(failed === 1, 'a clip that cannot be loaded must hand the line to the device voice (onFail ran ' + failed + ' times)');
  ok('natural voice: real timing, only recorded lines, leading silence skipped, cut-off, cancel while loading, fallback on a failed download');
}

// 3b. a second voice (the pack's "extra"): picked in Setup, a default for Automatic, old booths ignore it
{
  const LIAM = {
    id: 'liam', label: 'Liam', gender: 'male', sets: { 'en|lively': true, 'en|hype': true },
    clips: { [THREE]: ['en/lively/L-three.mp3', 700], [TWO]: ['en/lively/L-two.mp3', 650], [ONE]: ['en/lively/L-one.mp3', 600], 'en|lively|Smile!': ['en/lively/L-smile.mp3', 640], 'en|hype|Three': ['en/hype/L-three.mp3', 700] }
  };
  const PACK2 = Object.assign({}, PACK, { gender: 'female', extra: [LIAM] });
  const file = (sb) => { const e = sb.voiceClipEntry('en', 'lively', 'Three'); return e && e.file; };

  const auto = await loaded(makeCtx({ manifest: PACK2 }));
  check(auto.voiceClipsWanted() === true && file(auto) === 'en/lively/three.mp3', 'Automatic must use the main voice when the pack names no default (got ' + file(auto) + ')');
  const opts = auto.voiceClipsOptions('en', 'lively');
  check(opts.length === 2 && opts[0].value === '@natural' && opts[1].value === '@natural:liam', 'the Setup list must offer both voices for a set both have: ' + JSON.stringify(opts));
  check(opts[0].label === 'Natural voice (Jessica, female)' && opts[1].label === 'Natural voice (Liam, male)', 'the labels name the voice and say male / female: ' + JSON.stringify(opts.map((o) => o.label)));
  const optsHype = auto.voiceClipsOptions('en', 'hype');
  check(optsHype.length === 1 && optsHype[0].value === '@natural:liam', 'a style only the second voice has must list only that voice: ' + JSON.stringify(optsHype));

  const liam = await loaded(makeCtx({ manifest: PACK2, fx: { vName: '@natural:liam' } }));
  check(liam.voiceClipsWanted() === true && file(liam) === 'en/lively/L-three.mp3', 'picking Liam in Setup must play Liam\'s clips (got ' + file(liam) + ')');
  check(liam.voiceClipsName() === 'Liam', 'the hint must name the voice in use');
  check(liam.voiceHostEstimateMs('Three', 1) === 700 + 60, 'timing must use Liam\'s clip length (got ' + liam.voiceHostEstimateMs('Three', 1) + ')');
  liam.voiceClipSay('en', 'lively', 'Three', 1, null);
  await wait(40);
  check(liam.fetched.some((u) => u.endsWith('en/lively/L-three.mp3')) && !liam.fetched.some((u) => u.endsWith('en/lively/three.mp3')), 'only the voice in use may be downloaded (fetched: ' + liam.fetched.map((u) => u.split('/').pop()).join(', ') + ')');

  const dflt = await loaded(makeCtx({ manifest: Object.assign({}, PACK2, { default: 'liam' }) }));
  check(file(dflt) === 'en/lively/L-three.mp3', 'a pack default must decide what Automatic uses (got ' + file(dflt) + ')');
  const dfltJ = await loaded(makeCtx({ manifest: Object.assign({}, PACK2, { default: 'liam' }), fx: { vName: '@natural' } }));
  check(file(dfltJ) === 'en/lively/three.mp3', 'picking "Natural voice (Jessica)" on purpose must still give Jessica when the default is Liam (got ' + file(dfltJ) + ')');

  const hypeAuto = await loaded(makeCtx({ manifest: PACK2, fx: { vStyle: 'hype' } }));
  check(hypeAuto.voiceClipsWanted() === true && hypeAuto.voiceClipEntry('en', 'hype', 'Three').file === 'en/hype/L-three.mp3', 'Automatic must use whichever voice has the set (Hype: only Liam)');
  const hypeJ = await loaded(makeCtx({ manifest: PACK2, fx: { vStyle: 'hype', vName: '@natural' } }));
  check(hypeJ.voiceClipsWanted() === false, 'Jessica picked on purpose, with no Hype set: the device voice, not another recorded voice');
  const nobody = await loaded(makeCtx({ manifest: PACK2, fx: { vName: '@natural:nobody' } }));
  check(nobody.voiceClipsWanted() === false, 'a voice the pack no longer has must fall back to the device voice');
  const dev = await loaded(makeCtx({ manifest: PACK2, fx: { vName: 'Microsoft Zira' } }));
  check(dev.voiceClipsWanted() === false && dev.voiceClipsOptions('en', 'lively').length === 2, 'a device voice picked on purpose stays, and the natural voices are still listed');
  const badPack = await loaded(makeCtx({ manifest: Object.assign({}, PACK, { extra: [{ id: 'Bad Id!', label: 'x', sets: { 'en|lively': true }, clips: {} }, null, { id: 'ok-one', sets: {}, clips: {} }] }) }));
  check(badPack.voiceClipsOptions('en', 'lively').length === 1, 'a broken or empty extra voice must be ignored');
  const old = await loaded(makeCtx({ manifest: PACK }));
  check(old.voiceClipsOptions('en', 'lively').length === 1 && old.voiceClipsOptions('en', 'lively')[0].label === 'Natural voice (Jessica)', 'a pack with one voice and no gender keeps the old label');
  ok('second voice: Setup list, picking it, the pack default, Automatic fallback, only the voice in use is downloaded, bad extras ignored');
}

// 4. built page
for (const token of ['voiceClipSay', 'voiceClipsWanted', 'voiceDevicePick', 'voiceSayDevice', 'voiceClipsOptions', 'Automatic (natural voice)', 'VOICE_HOST_MEASURE = voiceClipsMeasure']) {
  if (!built.includes(token)) fail('protected/booth.html is missing: ' + token + ' (run npm run build)');
}
ok('built protected/booth.html carries the natural-voice wiring');

if (bad) { console.error('\n' + bad + ' CHECK(S) FAILED'); process.exit(1); }
console.log('\nALL NATURAL VOICE CHECKS PASSED.');
process.exit(0);      // the player's retry timers (20 s) must not keep this process open
