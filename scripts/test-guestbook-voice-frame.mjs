// Video guestbook voice prompts and frames.
//
//   node scripts/test-guestbook-voice-frame.mjs      exit 1 on a problem
//
// What it guards:
//  - older setups get no voice and no frame; odd values are cleaned
//  - recording never starts while the welcome is still speaking, and a voice that fails never stops the guestbook
//  - ElevenLabs is asked only by Admin, once per line, and never from the public address
//  - a frame lands in the laptop's DSLR movie, in the right place, not mirrored, with sound (real FFmpeg, when it is installed)
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import * as GV from '../netlify/lib/guestbook-voice.mjs';
import { configure, buildGuestbookFfmpegArgs, finalizeGuestbookVideo } from '../desktop/lib/spin.mjs';

configure({ buildDir: fileURLToPath(new URL('../desktop/build', import.meta.url)) });
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const pass = (m) => console.log('PASS: ' + m);
const html = read('protected/booth.html'), voiceSrc = read('protected/src/sound/guestbook-prompts.js'), frameSrc = read('protected/src/camera/guestbook-frame.js');
for (const s of [voiceSrc, frameSrc]) {
  assert.ok(html.includes(s.trim().slice(0, 400)), 'run npm run build');
  assert.doesNotMatch(s, /^(const|let) /m, 'top-level names in a part file must be var or function');
}
assert.doesNotMatch(html, /api\.elevenlabs\.io/, 'the booth never talks to ElevenLabs');

// ---- 1. Settings ----
{
  const c = {}; vm.createContext(c); vm.runInContext('gbCleanVoice; gbCleanFrame;' + frameSrc + '\n' + voiceSrc, c);      // before their vars are set, as at start-up
  const J = (x) => JSON.parse(JSON.stringify(x));
  const v = J(c.gbCleanVoice(undefined)); assert.deepEqual([v.lang, v.who, v.vol, v.hi.mode, v.ty.mode], ['en', 'f', 100, 'off', 'off']);
  const f = J(c.gbCleanFrame(undefined)); assert.deepEqual(f, { mode: 'off', design: 'classic', items: [] });
  const odd = J(c.gbCleanVoice({ vol: 999, lang: 'xx', hi: { mode: 'boom', text: '<b>' + 'x'.repeat(400), own: { id: '../a' }, rec: { id: 'aGOOD12345', line: '../x' } } }));
  assert.deepEqual([odd.vol, odd.lang, odd.hi.mode, odd.hi.own, odd.hi.rec], [150, 'en', 'off', null, null]); assert.equal(odd.hi.text.length, 200);
  const keep = { mode: 'own', design: 'gold', items: [{ id: 'aFRAME12345', name: 'Mine', w: 1920, h: 1080 }] };
  assert.deepEqual(J(c.gbCleanFrame(keep)), keep); assert.equal(c.gbCleanFrame({ items: Array(20).fill(keep.items[0]) }).items.length, 8);
}
pass('older setups stay as they were; odd values are cleaned');

// ---- 2. Countdown ----
function booth(opt) {
  let now = 0; const log = [];
  const c = { console: { ...console, error() { } }, Date: { now: () => now }, Math, Promise, setTimeout, navigator: {}, log,
    vg: { state: 'counting', heardAt: opt.heardAt == null ? 0 : opt.heardAt }, gbPrefs: { title: '', voice: null }, ASSETS: { aVOICE12345: { url: 'data:' } },
    vgBig: (n) => log.push([n, now]), vgText() { }, wait: async (ms) => { now += ms; if (opt.closeAt && now >= opt.closeAt) c.vg.state = 'idle'; if (c.src && now >= c.src.at + opt.secs * 1000) { const s = c.src; c.src = null; if (s.onended) s.onended(); } },
    voiceNative: () => null, voiceSynth: () => null, dataUrlBytes: () => 0, decodeAudio: async () => { if (opt.broken) throw new Error('bad file'); return { duration: opt.says || opt.secs }; },
    audioCtx: () => ({ state: 'running', destination: 0, createGain: () => ({ gain: {}, connect() { } }), createBufferSource: () => (c.src = { connect() { }, start() { this.at = now; log.push(['voice', now]); }, stop() { log.push(['stop', now]); } }) }) };
  vm.createContext(c); vm.runInContext(voiceSrc, c);
  c.gbPrefs.voice = c.gbCleanVoice({ hi: { mode: opt.off ? 'off' : 'own', own: { id: 'aVOICE12345' } } });
  return { c, log, now: () => now };
}
{
  let b = booth({ secs: 5 }); assert.equal(await b.c.vgCountIn(), true);
  assert.ok(b.now() >= 5000 && b.now() < 6200, 'starts just after a 5 s welcome, not on top of it: ' + b.now()); assert.deepEqual(b.log.map((l) => l[0]), ['voice', '3', '2', '1']);
  b = booth({ secs: 9, says: 5 }); await b.c.vgCountIn(); assert.ok(b.now() >= 9000, 'a voice slower than expected is waited for');
  b = booth({ secs: 1 }); await b.c.vgCountIn(); assert.ok(b.now() >= 3000 && b.now() < 3400, 'a short one: still a full 3, 2, 1');
  b = booth({ secs: 5, off: true }); await b.c.vgCountIn(); assert.equal(b.now(), 3000, 'off: exactly as before');
  b = booth({ secs: 5, broken: true }); assert.equal(await b.c.vgCountIn(), true); assert.equal(b.now(), 3000, 'a broken file: goes on without a voice');
  b = booth({ secs: 5, heardAt: -1000 }); await b.c.vgCountIn(); assert.equal(b.now(), 3000, 'retake: not again');
  b = booth({ secs: 9, closeAt: 2000 }); assert.equal(await b.c.vgCountIn(), false, 'closed while it speaks: no recording');
}
pass('recording starts after the welcome, and always starts');

// ---- 3. Ready-made lines ----
{
  const m = new Map(), store = {
    get: async (k, o) => (!m.has(k) ? null : o && o.type === 'json' ? JSON.parse(m.get(k)) : m.get(k)), set: async (k, v) => { m.set(k, v); }, setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); }, list: async ({ prefix }) => ({ blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) })
  };
  let l = await GV.voiceList(store); assert.equal(l.lines.length, 9); assert.equal(l.missing.length, 36); assert.deepEqual(l.clips, {});
  const chars = l.missing.reduce((n, x) => n + x.chars, 0); assert.ok(chars < 3000, 'fits easily in the free 10,000 credits: ' + chars);
  const asked = [], speak = async (r) => { asked.push(r); return { audio: Buffer.from('mp3'), chars: r.text.length }; }, opt = { store, speak, config: { apiKey: 'k' } };
  const one = { id: 'hi-any', lang: 'fil', who: 'm' }, r = await GV.recordLine(one, opt);
  assert.equal(asked[0].voiceId, GV.VOICES.m.id); assert.match(asked[0].text, /^Welcome po!/); assert.equal(asked[0].modelId, 'eleven_multilingual_v2');
  await GV.recordLine(one, opt); assert.equal(asked.length, 1, 'the same words are never paid twice');
  assert.equal((await GV.voiceList(store)).clips['hi-any-fil-m'], r.key); assert.equal(String(await GV.loadClip(r.key, store)), 'mp3');
  assert.equal(await GV.loadClip('../lines', store), null); assert.equal(await GV.loadClip('lines', store), null);
  await assert.rejects(GV.recordLine({ id: 'nope', lang: 'en', who: 'f' }, opt)); await assert.rejects(GV.recordLine({ ...one, who: 'f' }, { ...opt, config: { apiKey: '' } }), /No ElevenLabs API key/);
  const lines = l.lines.map((x) => ({ ...x })); lines[0].fil = 'Mabuhay po!'; l = await GV.saveLines(lines, store);
  assert.equal(l.clips['hi-any-fil-m'], undefined, 'new words need a new recording'); assert.equal(await GV.loadClip(r.key, store), null, 'and the old one is gone');
  await assert.rejects(GV.saveLines([], store));
}
{
  const pub = read('netlify/functions/guestbook-voice.mjs'); assert.doesNotMatch(pub, /recordLine|saveLines|synthesize/, 'the public address can only read');
  const admin = read('netlify/functions/admin.mjs'); assert.ok(admin.indexOf("case 'gbvoicerecord'") > admin.indexOf("p.t !== 'admin'"), 'recording needs the Admin password');
}
pass('ElevenLabs: only from Admin, once per line');

// ---- 4. Frame in the laptop DSLR movie ----
{
  const base = { inputPath: 'a.mov', outPath: 'b.mp4' };
  assert.ok(!buildGuestbookFfmpegArgs(base).includes('-filter_complex'), 'no frame: as before');
  assert.match(buildGuestbookFfmpegArgs({ ...base, audioPath: 'm.webm', framePath: 'f.png', frameW: 1920, frameH: 1080 }).join(' '), /\[2:v:0\]/, 'with the laptop microphone the frame is the third input');
}
let ff = true; try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { ff = false; }
if (!ff) console.log('SKIP: no ffmpeg here, the real movie check did not run');
else {
  const dir = mkdtempSync(join(tmpdir(), 'gbframe-'));
  try {
    // A frame: 40 px green border at the left, red everywhere else on the edge, see-through middle.
    const png = (w, h) => {
      const raw = Buffer.alloc((w * 4 + 1) * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4, L = x < 40, E = L || x >= w - 40 || y < 40 || y >= h - 40; if (E) { raw[o] = L ? 0 : 255; raw[o + 1] = L ? 255 : 0; raw[o + 3] = 255; } }
      const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(d.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([n, b, c]); };
      const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
      return 'data:image/png;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
    };
    const film = (n) => { const p = join(dir, n); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=blue:s=1280x720:r=30:d=1', '-f', 'lavfi', '-i', 'sine=440:d=1', '-shortest', '-pix_fmt', 'yuv420p', p]); return p; };
    for (const [w, h] of [[1280, 720], [960, 720]]) {
      const r = await finalizeGuestbookVideo({ moviePath: film(`m${w}.mov`), mirror: true, framePng: png(w, h) }); assert.ok(r.ok, r.error);
      const out = join(dir, 'o.mp4'); writeFileSync(out, r.bytes);
      const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_streams', '-show_format', out])), vs = info.streams.find((s) => s.codec_type === 'video');
      assert.deepEqual([vs.width, vs.height, vs.pix_fmt], [w, h, 'yuv420p']); assert.ok(info.streams.some((s) => s.codec_type === 'audio'), 'sound kept'); assert.ok(Math.abs(info.format.duration - 1) < .3, 'same length');
      const px = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.5', '-i', out, '-vf', 'scale=in_color_matrix=bt709:out_range=pc,format=rgb24', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e7 });
      const at = (x, y) => { const o = (y * w + x) * 3, c = [...px.subarray(o, o + 3)]; const i = c.indexOf(Math.max(...c)); if (x < 40 || x > w - 40 || y < 40) assert.ok(c[i] > 235 && c.every((v, k) => k === i || v < 25), 'the frame keeps its colours: ' + c); return 'RGB'[i]; };
      assert.deepEqual([at(15, h / 2), at(w - 15, h / 2), at(w / 2, 15), at(w / 2, h / 2)], ['G', 'R', 'R', 'B'], 'the frame is on top, not mirrored, and the middle is the guest');
    }
    pass('real FFmpeg: frame in the DSLR movie, own shape, sound kept');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
console.log('OK: video guestbook voice prompts and frames');
