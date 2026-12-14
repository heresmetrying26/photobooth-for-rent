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

// 4. built page
for (const token of ['voiceClipSay', 'voiceClipsWanted', 'voiceDevicePick', 'voiceSayDevice', "o.value = '@natural'", 'Natural voice (', 'VOICE_HOST_MEASURE = voiceClipsMeasure']) {
  if (!built.includes(token)) fail('protected/booth.html is missing: ' + token + ' (run npm run build)');
}
ok('built protected/booth.html carries the natural-voice wiring');

if (bad) { console.error('\n' + bad + ' CHECK(S) FAILED'); process.exit(1); }
console.log('\nALL NATURAL VOICE CHECKS PASSED.');
process.exit(0);      // the player's retry timers (20 s) must not keep this process open
