import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const encoderSrc = readFileSync(join(ROOT, 'protected', 'src', 'media', 'gif-mp4-encoder.js'), 'utf8');
const muxerSrc = readFileSync(join(ROOT, 'protected', 'src', 'media', 'mp4-muxer.js'), 'utf8');

// 1. Verify every inline <script> in protected/booth.html parses cleanly and gif-mp4-encoder.js obeys top-level var-only rule.
{
  const scriptRe = /<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m, count = 0;
  while ((m = scriptRe.exec(html)) !== null) {
    const code = m[1];
    if (!code.trim()) continue;
    new vm.Script(code, { filename: 'protected/booth.html#script-' + (++count) });
  }
  assert(count > 5, 'Expected multiple inline <script> blocks in protected/booth.html');
  assert(!/^(?:const|let)\s+/m.test(encoderSrc), 'gif-mp4-encoder.js must not have top-level const/let declarations (CLAUDE.md rule)');
  console.log('PASS: all ' + count + ' inline <script> blocks parse cleanly and gif-mp4-encoder.js uses top-level var/function only');
}

// 2. Verify GIF & Flipbook MP4 format controls, defaults, and setup persistence hooks exist in assembled booth.html.
{
  for (const id of ['gifFormatSelect', 'gifMp4RepeatsSelect', 'gifMp4RepeatsRow', 'gifFormatHint',
    'flipFormatSelect', 'flipMp4RepeatsSelect', 'flipMp4RepeatsRow', 'flipFormatHint']) {
    assert(html.includes('id="' + id + '"'), 'Missing control #' + id + ' in protected/booth.html');
  }
  assert(html.includes("var gifFormat = 'gif';"), 'gifFormat must default to classic gif');
  assert(html.includes("var gifMp4Repeats = 'auto';"), 'gifMp4Repeats must default to auto');
  assert(html.includes("var flipFormat = 'gif';"), 'flipFormat must default to classic gif');
  assert(html.includes("var flipMp4Repeats = 'auto';"), 'flipMp4Repeats must default to auto');
  assert(html.includes('gifFormat: gifFormat, gifMp4Repeats: gifMp4Repeats'), 'setupPayload must persist gifFormat & gifMp4Repeats');
  assert(html.includes('flipFormat: flipFormat, flipMp4Repeats: flipMp4Repeats'), 'setupPayload must persist flipFormat & flipMp4Repeats');
  assert(html.includes("gifFormat = (s.gifFormat === 'mp4') ? 'mp4' : 'gif';"), 'applySetup must restore gifFormat with gif default');
  assert(html.includes("flipFormat = (s.flipFormat === 'mp4') ? 'mp4' : 'gif';"), 'applySetup must restore flipFormat with gif default');
  assert(html.includes('/* mp4-muxer 5.2.2'), 'mp4-muxer must be inlined in protected/booth.html');
  assert(html.includes('async function encodeMp4('), 'encodeMp4 must be assembled into protected/booth.html');
  console.log('PASS: GIF & Flipbook format controls, classic .gif defaults, and setup persistence verified in booth.html');
}

// Helper: walk top-level ISO BMFF MP4 boxes and count video samples in stsz
function inspectMp4(buf) {
  const boxes = [];
  let pos = 0;
  while (pos + 8 <= buf.length) {
    const size = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString('ascii');
    assert(size >= 8 && pos + size <= buf.length, 'Invalid MP4 box ' + type + ' size ' + size + ' at ' + pos);
    boxes.push({ type, offset: pos, size });
    pos += size;
  }
  // Find stsz box inside moov to verify exact sample count
  const stszIdx = buf.indexOf(Buffer.from('stsz', 'ascii'));
  const sampleCount = stszIdx >= 4 ? buf.readUInt32BE(stszIdx + 12) : 0;
  return { boxes, types: boxes.map((b) => b.type), sampleCount };
}

// Build a deterministic browser-like VM sandbox with real vendored Mp4Muxer + real gif-mp4-encoder.js
function makeMp4Env(overrides = {}) {
  const stats = {
    encodeCalls: 0,
    keyFrameCalls: 0,
    keyRequests: 0,
    probes: [],
    lastCfg: null,
    openVideoFrames: 0,
    canvasesCreated: 0,
    canvasesReleased: 0,
    ffmpegCalls: 0,
    lastFfmpegReq: null,
    mrMimesChecked: []
  };

  class MockCanvas {
    constructor(w = 300, h = 150) {
      this._w = w;
      this._h = h;
      stats.canvasesCreated++;
    }
    get width() { return this._w; }
    set width(v) {
      if (v === 0 && this._w > 0) stats.canvasesReleased++;
      this._w = v;
    }
    get height() { return this._h; }
    set height(v) { this._h = v; }
    getContext() {
      return {
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        clearRect() {},
        drawImage() {}
      };
    }
    toBlob(cb, mime) {
      cb(new MockBlob([Buffer.from([0xFF, 0xD8, 0xFF, 0xD9])], { type: mime || 'image/jpeg' }));
    }
    captureStream() {
      return { getTracks() { return [{ stop() {} }]; } };
    }
  }

  class MockBlob {
    constructor(parts, opts) {
      this._buf = Buffer.concat(parts.map((p) => {
        if (p instanceof MockBlob) return p._buf;
        if (p instanceof ArrayBuffer) return Buffer.from(new Uint8Array(p));
        if (ArrayBuffer.isView(p)) return Buffer.from(p.buffer, p.byteOffset, p.byteLength);
        return Buffer.from(p);
      }));
      this.type = (opts && opts.type) || '';
      this.size = this._buf.length;
    }
    async arrayBuffer() { return this._buf.buffer.slice(this._buf.byteOffset, this._buf.byteOffset + this._buf.byteLength); }
  }

  // Minimal valid AVCDecoderConfigurationRecord (avcC) for H.264 Baseline 42E01E
  const FAKE_AVCC = new Uint8Array([
    0x01, 0x42, 0xE0, 0x1E, 0xFF, 0xE1, 0x00, 0x04, 0x67, 0x42, 0xE0, 0x1E,
    0x01, 0x00, 0x04, 0x68, 0xCE, 0x3C, 0x80
  ]);

  class MockVideoFrame {
    constructor(src, init) {
      this.src = src;
      this.timestamp = init.timestamp;
      this.duration = init.duration;
      this._closed = false;
      stats.openVideoFrames++;
    }
    close() {
      if (!this._closed) {
        this._closed = true;
        stats.openVideoFrames--;
      }
    }
  }

  class MockVideoEncoder {
    constructor({ output, error }) {
      this._output = output;
      this._error = error;
      this.encodeQueueSize = 0;
      this._pending = [];
      this._closed = false;
    }
    static async isConfigSupported(cfg) {
      stats.probes.push(cfg);
      if (overrides.webCodecsSupported === false) return { supported: false };
      return { supported: /^avc1\./.test(cfg.codec), config: cfg };
    }
    configure(cfg) { this._cfg = cfg; stats.lastCfg = cfg; }
    encode(frame, opts) {
      stats.encodeCalls++;
      if (opts && opts.keyFrame) stats.keyRequests++;
      const isKey = overrides.forceNoKeyframe ? false : !!(opts && opts.keyFrame);
      if (isKey) stats.keyFrameCalls++;
      // Fake length-prefixed AVCC NALU payload
      const payload = new Uint8Array([0x00, 0x00, 0x00, 0x04, isKey ? 0x65 : 0x41, 0x9A, 0x01, stats.encodeCalls & 0xFF]);
      this._pending.push({
        type: isKey ? 'key' : 'delta',
        timestamp: frame.timestamp,
        duration: frame.duration,
        byteLength: payload.byteLength,
        copyTo(dst) { dst.set(payload); }
      });
    }
    async flush() {
      let first = true;
      for (const ch of this._pending) {
        const meta = first ? {
          decoderConfig: {
            codec: this._cfg.codec,
            codedWidth: this._cfg.width,
            codedHeight: this._cfg.height,
            description: FAKE_AVCC
          }
        } : undefined;
        first = false;
        this._output(ch, meta);
      }
      this._pending = [];
    }
    close() { this._closed = true; }
  }

  class MockMediaRecorder {
    constructor(stream, opts) {
      this.mimeType = (opts && opts.mimeType) || '';
      this.ondataavailable = null;
      this.onstop = null;
    }
    static isTypeSupported(mime) {
      stats.mrMimesChecked.push(mime);
      if (overrides.mrSupportedMimes) return overrides.mrSupportedMimes.includes(mime);
      return false;
    }
    start() {}
    stop() {
      if (this.ondataavailable) {
        this.ondataavailable({ data: new MockBlob([Buffer.from('00000018667479706d703432', 'hex')], { type: 'video/mp4' }) });
      }
      if (this.onstop) this.onstop();
    }
  }

  const sandbox = {
    console, Math, Array, Object, Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array, Float64Array, DataView, ArrayBuffer,
    Promise, Error, TypeError, RangeError, Set, Map, JSON, String, Number, Boolean, RegExp, Date, performance,
    setTimeout, clearTimeout, TextEncoder, TextDecoder,
    HTMLCanvasElement: MockCanvas,
    Blob: MockBlob,
    VideoEncoder: overrides.noWebCodecsGlobal ? undefined : MockVideoEncoder,
    VideoFrame: overrides.noWebCodecsGlobal ? undefined : MockVideoFrame,
    MediaRecorder: overrides.noMediaRecorderGlobal ? undefined : MockMediaRecorder,
    isLowRamIos: () => !!overrides.lowRamIos,
    gifFrameSource: (fr) => fr.make ? fr.make() : Promise.resolve(fr.blob),
    PBX: overrides.withDesktopFfmpeg ? {
      async encodeGifMp4(req) {
        stats.ffmpegCalls++;
        stats.lastFfmpegReq = req;
        // Return minimal mock MP4 bytes
        return { ok: true, bytes: new Uint8Array([0, 0, 0, 12, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6F, 0x6D]) };
      }
    } : undefined,
    document: {
      createElement(tag) {
        if (tag === 'canvas') return new MockCanvas();
        throw new Error('Unexpected tag: ' + tag);
      }
    },
    window: {}
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(muxerSrc + '\n' + encoderSrc, ctx);
  return { ctx, MockCanvas, stats };
}

// 3. Test gifMp4EvenDims & gifMp4ResolveRepeats
{
  const { ctx } = makeMp4Env();
  const d1 = ctx.gifMp4EvenDims(840, 473, 960);
  assert.deepEqual({ width: d1.width, height: d1.height }, { width: 840, height: 472 }, 'Odd height must round to even');
  const d2 = ctx.gifMp4EvenDims(1920, 1081, 960);
  assert.deepEqual({ width: d2.width, height: d2.height }, { width: 960, height: 540 }, 'Must scale to maxSide with even dims');
  const lowDims = ctx.gifMp4EvenDims(1001, 1501, 640);
  assert.equal(lowDims.width % 2, 0);
  assert.equal(lowDims.height % 2, 0);
  assert(Math.max(lowDims.width, lowDims.height) <= 640);

  assert.equal(ctx.gifMp4ResolveRepeats(1800, 'auto'), 3, 'Short boomerang <= 2.8s repeats 3x in auto');
  assert.equal(ctx.gifMp4ResolveRepeats(4200, 'auto'), 2, 'Medium clip 2.8-8s repeats 2x in auto');
  assert.equal(ctx.gifMp4ResolveRepeats(9500, 'auto'), 1, 'Long clip > 8s plays 1x in auto');
  assert.equal(ctx.gifMp4ResolveRepeats(1800, '1'), 1);
  assert.equal(ctx.gifMp4ResolveRepeats(1800, '2'), 2);
  assert.equal(ctx.gifMp4ResolveRepeats(9500, '3'), 3);
  console.log('PASS: gifMp4EvenDims & gifMp4ResolveRepeats verified');
}

// 4. Test gifMp4BuildTimeline: exact 1:1 GIF timing, reuseOf, and Slideshow hold subdivision
{
  const { ctx } = makeMp4Env();
  // Slideshow: 2 photos with 1300ms holds + 2x 70ms fade steps each = 2880ms total
  const slideFrames = [
    { time: 0, make: async () => null },
    { time: 1300, make: async () => null },
    { time: 1370, make: async () => null },
    { time: 1440, make: async () => null },
    { time: 2740, make: async () => null },
    { time: 2810, make: async () => null }
  ];
  const tl = ctx.gifMp4BuildTimeline({ frames: slideFrames, width: 760, height: 648, durationMs: 2880, speed: 1 });
  assert.equal(tl.cycleMs, 2880, 'Total duration must match GIF 1:1 (no speedup)');
  assert.equal(tl.uniqueIndices.length, 6, 'Subdivided holds must reuse the exact same unique frame indices');
  assert(tl.steps.every((s) => s.delayMs <= 250 && s.delayMs >= 20), 'Every step delay must stay within 20..250ms');
  const hold0Steps = tl.steps.filter((s) => s.srcIdx === 0);
  assert.equal(hold0Steps.reduce((a, b) => a + b.delayMs, 0), 1300, 'Subdivided hold must sum to exact 1300ms');
  console.log('PASS: gifMp4BuildTimeline preserves exact 1:1 timing and subdivides long holds without extra frame renders');
}

// 5. Test Tier 1: WebCodecs + REAL Mp4Muxer + Closed-GOP Bitstream Cloning (3x repeats with 0 extra encodes!)
{
  const { ctx, MockCanvas, stats } = makeMp4Env();
  const makeCalls = [];
  const sharedScratch = new MockCanvas(840, 473); // simulates make() returning a single mutated canvas!
  const frames = [
    { time: 0,   make: async () => { makeCalls.push(0); return sharedScratch; } },
    { time: 100, make: async () => { makeCalls.push(1); return sharedScratch; } },
    { time: 200, make: async () => { makeCalls.push(2); return sharedScratch; } },
    { time: 300, make: async () => { makeCalls.push(3); return sharedScratch; } },
    { time: 400, reuseOf: 2 },
    { time: 500, reuseOf: 1 }
  ];
  const blob = await ctx.encodeMp4({ frames, width: 840, height: 473, durationMs: 600, speed: 1 }, { repeats: 'auto' });
  assert(blob && blob.type === 'video/mp4', 'Must return video/mp4 Blob');
  assert.deepEqual(makeCalls, [0, 1, 2, 3], 'Must compose each unique frame ONLY ONCE across boomerang & 3x repeats');
  assert.equal(stats.encodeCalls, 6, 'Closed-GOP cloning must H.264-encode ONLY Loop #1 (6 frames, not 18!)');
  assert.equal(stats.keyFrameCalls, 1, 'Loop #1 must start with 1 IDR keyframe');
  assert.equal(stats.openVideoFrames, 0, 'Every VideoFrame must be closed immediately');

  const mp4Buf = Buffer.from(await blob.arrayBuffer());
  const info = inspectMp4(mp4Buf);
  assert.equal(info.types[0], 'ftyp', 'MP4 must begin with ftyp box');
  assert(info.types.indexOf('moov') > 0 && info.types.indexOf('moov') < info.types.indexOf('mdat'),
    'MP4 must have faststart (moov before mdat), got boxes: ' + info.types.join(','));
  assert.equal(info.sampleCount, 18, '3x repeated 6-frame boomerang must contain 18 muxed samples, got ' + info.sampleCount);
  console.log('PASS: Tier 1 WebCodecs + real Mp4Muxer + Closed-GOP cloning verified (' + mp4Buf.length + ' B, ' + info.types.join('->') + ', 18 samples from 6 encodes & 4 draws)');
}

// 5b. A slideshow of stills (framesObj.stills / video): a sharp keyframe at every photo, quality mode, up to 1920 px and 3.5 Mbit/s;
//     everything else (boomerangs, flipbooks, GIFs as video) keeps the old size cap, one keyframe and real-time mode.
{
  const mk = (extra, n = 3) => {
    const sc = null;
    const frames = Array.from({ length: n }, (_, i) => ({ time: i * 500, make: async () => new (makeMp4Env.__Canvas)(1920, 1080) }));
    return Object.assign({ frames, width: 1920, height: 1080, durationMs: n * 500, speed: 1 }, extra || {});
  };
  // stills + video: 3 photos x 2 steps of 250 ms; keyframes at photos 1, 2 and 3
  let env = makeMp4Env(); makeMp4Env.__Canvas = env.MockCanvas;
  let blob = await env.ctx.encodeMp4(mk({ video: true, stills: true }), { repeats: '2' });
  assert(blob && blob.type === 'video/mp4');
  assert.equal(env.stats.encodeCalls, 6, 'loop #1 only: 3 photos x 2 steps');
  assert.equal(env.stats.keyRequests, 3, 'a keyframe at the first step of every photo');
  assert.equal(env.stats.keyFrameCalls, 3);
  assert.equal(env.stats.lastCfg.width, 1920); assert.equal(env.stats.lastCfg.height, 1080, 'a slideshow video keeps its 1080p picture');
  assert.equal(env.stats.lastCfg.bitrate, 3500000, '1080p stills get 3.5 Mbit/s (measured 45-48 dB; a motion clip would get 4.5)');
  assert.equal(env.stats.lastCfg.latencyMode, undefined, 'stills ask for the encoder\'s quality mode, not real-time');
  assert.equal(env.stats.lastCfg.codec, 'avc1.42E028', '1080p needs level 4.0');
  assert.equal(env.stats.probes[0].latencyMode, undefined, 'the quality mode is probed first');
  const info = inspectMp4(Buffer.from(await blob.arrayBuffer()));
  assert.equal(info.sampleCount, 12, '2 loops x 6 steps');
  // the keyframes are cloned into the repeated loops (the cloned loop starts on a keyframe)
  assert(env.stats.openVideoFrames === 0);

  // stills without the video flag: keyframes per photo, but the GIF-size cap (1200 px since 2026-12-07) and bitrate rules
  env = makeMp4Env(); makeMp4Env.__Canvas = env.MockCanvas;
  await env.ctx.encodeMp4(mk({ stills: true }), { repeats: '1' });
  assert.equal(env.stats.lastCfg.width, 1200); assert.equal(env.stats.lastCfg.height, 674, 'no video flag: the 1200 px cap stays');
  assert.equal(env.stats.keyRequests, 3, 'stills still get a keyframe per photo');
  assert.equal(env.stats.lastCfg.bitrate, 1500000, 'a small 1200x674 slideshow of stills needs only the 1.5 Mbit/s floor, got ' + env.stats.lastCfg.bitrate);

  // a motion clip (no stills flag) is unchanged: ONE keyframe, real-time mode, 1200 px cap
  env = makeMp4Env(); makeMp4Env.__Canvas = env.MockCanvas;
  await env.ctx.encodeMp4(mk({}), { repeats: '1' });
  assert.equal(env.stats.keyRequests, 1, 'a motion clip must not get a keyframe at every change');
  assert.equal(env.stats.lastCfg.width, 1200); assert.equal(env.stats.lastCfg.latencyMode, 'realtime', 'motion clips stay real-time');
  assert.equal(env.stats.lastCfg.bitrate, Math.round(1200 * 674 * 4.5));

  // low-RAM iPads: no smaller cap any more (640 px looked blurry), a video slideshow stays 1080p
  env = makeMp4Env({ lowRamIos: true }); makeMp4Env.__Canvas = env.MockCanvas;
  await env.ctx.encodeMp4(mk({ video: true, stills: true }), { repeats: '1' });
  assert.equal(env.stats.lastCfg.width, 1920); assert.equal(env.stats.lastCfg.height, 1080, 'low-RAM iPads: same 1080p as other devices');

  // portrait 1080x1920: even dims, level 4.0, no resize
  env = makeMp4Env(); makeMp4Env.__Canvas = env.MockCanvas;
  await env.ctx.encodeMp4(Object.assign(mk({ video: true, stills: true }), { width: 1080, height: 1920 }), { repeats: '1' });
  assert.equal(env.stats.lastCfg.width, 1080); assert.equal(env.stats.lastCfg.height, 1920);

  // the multi-pass fallback (encoder with no usable keyframe metadata) also cuts a keyframe per photo, in every repeat
  env = makeMp4Env({ forceNoKeyframe: true }); makeMp4Env.__Canvas = env.MockCanvas;
  blob = await env.ctx.encodeMp4(mk({ video: true, stills: true }), { repeats: '2' });
  assert(blob && blob.type === 'video/mp4');
  assert.equal(env.stats.keyRequests, 3 + 6, 'loop #1 asked for 3 keyframes, then the multi-pass redo asked for 3 photos x 2 loops = 6 more');

  // the Desktop FFmpeg tier gets the full-size picture too (x264 puts its own keyframe at each hard cut)
  env = makeMp4Env({ withDesktopFfmpeg: true, webCodecsSupported: false }); makeMp4Env.__Canvas = env.MockCanvas;
  await env.ctx.encodeMp4(mk({ video: true, stills: true }), { repeats: '2' });
  assert.equal(env.stats.lastFfmpegReq.width, 1920); assert.equal(env.stats.lastFfmpegReq.height, 1080);
  assert.equal(env.stats.lastFfmpegReq.frames.length, 3, 'three unique photos sent once');

  // LAG / SIZE: a slideshow of stills only has to pass the ~3 s minimum, so Auto repeats it fewer times (smaller file to upload)
  const rr = env.ctx.gifMp4ResolveRepeats;
  assert.equal(rr(1000, 'auto', true), 3, '1.0 s slideshow: 3 loops');
  assert.equal(rr(1500, 'auto', true), 3, '3 photos (1.5 s): 3 loops = 4.5 s');
  assert.equal(rr(2000, 'auto', true), 2, '4 photos (2.0 s): 2 loops = 4 s (was 3 loops = 6 s)');
  assert.equal(rr(2500, 'auto', true), 2, '5 photos (2.5 s): 2 loops = 5 s');
  assert.equal(rr(3000, 'auto', true), 2, '6 photos (3.0 s): 2 loops = 6 s');
  assert.equal(rr(4000, 'auto', true), 1, '8 photos (4.0 s): already over 3.5 s, one loop');
  assert.equal(rr(2000, 'auto', false), 3, 'a boomerang of the same length is unchanged: 3 loops');
  assert.equal(rr(2000, 'auto'), 3, 'no third argument = unchanged');
  assert.equal(rr(2000, '3', true), 3, 'an explicit pick still wins for stills');
  assert.equal(rr(2000, '1', true), 1, 'an explicit pick still wins for stills');
  // and encodeMp4 passes the stills flag: 4 photos x 2 steps = 8 steps per loop
  env = makeMp4Env(); makeMp4Env.__Canvas = env.MockCanvas;
  blob = await env.ctx.encodeMp4(mk({ video: true, stills: true }, 4), { repeats: 'auto' });
  assert.equal(inspectMp4(Buffer.from(await blob.arrayBuffer())).sampleCount, 16, 'Auto slideshow of 4 photos: 2 loops x 8 steps');
  env = makeMp4Env(); makeMp4Env.__Canvas = env.MockCanvas;
  blob = await env.ctx.encodeMp4(mk({}, 4), { repeats: 'auto' });
  assert.equal(inspectMp4(Buffer.from(await blob.arrayBuffer())).sampleCount, 24, 'Auto clip of 4 changes without the stills flag: still 3 loops x 8 steps');
  console.log('PASS: slideshow video = 1080p, a keyframe per photo, quality mode, 3.5 Mbit/s; motion clips unchanged, GIF-as-video at 1200 px');
}

// 6. Test Tier 1 fallback when encoder emits non-cloneable GOP -> multi-pass still renders unique frames ONCE
{
  const { ctx, MockCanvas, stats } = makeMp4Env({ forceNoKeyframe: true });
  let draws = 0;
  const frames = [
    { time: 0, make: async () => { draws++; return new MockCanvas(400, 400); } },
    { time: 100, make: async () => { draws++; return new MockCanvas(400, 400); } },
    { time: 200, reuseOf: 0 }
  ];
  const blob = await ctx.encodeMp4({ frames, width: 400, height: 400, durationMs: 300, speed: 1 }, { repeats: '2' });
  assert(blob && blob.type === 'video/mp4');
  // Pass 1 drew 2 unique frames; fallback multi-pass drew 2 unique frames once across both repeats (4 total, not 6)
  assert(draws <= 4, 'Multi-pass fallback must cache unique frames across repeats, got ' + draws);
  assert.equal(stats.openVideoFrames, 0);
  const info = inspectMp4(Buffer.from(await blob.arrayBuffer()));
  assert.equal(info.sampleCount, 6, '2x repeated 3-frame clip must mux 6 samples');
  console.log('PASS: Tier 1 non-cloneable GOP multi-pass fallback verified');
}

// 7. Test Tier 2: Desktop FFmpeg IPC fallback sends ONLY unique JPEGs + 1-cycle schedule + repeats
{
  const { ctx, MockCanvas, stats } = makeMp4Env({ webCodecsSupported: false, withDesktopFfmpeg: true });
  let draws = 0;
  const frames = [
    { time: 0, make: async () => { draws++; return new MockCanvas(601, 801); } },
    { time: 90, make: async () => { draws++; return new MockCanvas(601, 801); } },
    { time: 180, make: async () => { draws++; return new MockCanvas(601, 801); } },
    { time: 270, reuseOf: 1 }
  ];
  const blob = await ctx.encodeMp4({ frames, width: 601, height: 801, durationMs: 360, speed: 1 }, { repeats: 'auto' });
  assert(blob && blob.type === 'video/mp4');
  assert.equal(stats.ffmpegCalls, 1);
  assert.equal(draws, 3, 'FFmpeg IPC must draw only 3 unique frames');
  assert.equal(stats.lastFfmpegReq.frames.length, 3, 'FFmpeg IPC must send only 3 unique JPEG buffers');
  assert.equal(stats.lastFfmpegReq.schedule.length, 4, 'FFmpeg IPC schedule has 1 full cycle (4 steps)');
  assert.equal(stats.lastFfmpegReq.repeats, 3, 'Short clip requests 3 repeats from FFmpeg');
  assert.equal(stats.lastFfmpegReq.width, 600);
  assert.equal(stats.lastFfmpegReq.height, 800);
  console.log('PASS: Tier 2 Desktop FFmpeg IPC fallback verified (3 unique JPEGs, even dims 600x800, 3x repeats)');
}

// 8. Test Tier 3: MediaRecorder MP4-only fallback (NEVER falls back to WebM!)
{
  // Browser supporting only WebM -> must return null so caller falls back to .gif
  const envWebmOnly = makeMp4Env({ webCodecsSupported: false, mrSupportedMimes: ['video/webm;codecs=vp9', 'video/webm'] });
  const framesA = [{ time: 0, make: async () => new envWebmOnly.MockCanvas(320, 240) }];
  const resNull = await envWebmOnly.ctx.encodeMp4({ frames: framesA, width: 320, height: 240, durationMs: 100, speed: 1 }, { repeats: '1' });
  assert.equal(resNull, null, 'Must never accept WebM; must return null to fall back to .gif');
  assert(envWebmOnly.stats.mrMimesChecked.every((m) => /^video\/mp4/.test(m)), 'Must probe ONLY video/mp4 MIME types');

  // iOS 15 Safari supporting video/mp4 -> succeeds and returns video/mp4 Blob
  const envIos15 = makeMp4Env({ webCodecsSupported: false, mrSupportedMimes: ['video/mp4;codecs=avc1.42E01E'] });
  const framesB = [
    { time: 0, make: async () => new envIos15.MockCanvas(320, 240) },
    { time: 20, make: async () => new envIos15.MockCanvas(320, 240) }
  ];
  const resMp4 = await envIos15.ctx.encodeMp4({ frames: framesB, width: 320, height: 240, durationMs: 40, speed: 1 }, { repeats: '1' });
  assert(resMp4 && resMp4.type === 'video/mp4', 'iOS 15 MediaRecorder MP4 fallback must return video/mp4 Blob');
  console.log('PASS: Tier 3 MediaRecorder MP4-only fallback & WebM rejection verified');
}

// 9. Test Cancellation safety
{
  const { ctx, MockCanvas, stats } = makeMp4Env();
  let calls = 0;
  const frames = Array.from({ length: 5 }, (_, i) => ({
    time: i * 100,
    make: async () => new MockCanvas(320, 240)
  }));
  const cancelled = await ctx.encodeMp4(
    { frames, width: 320, height: 240, durationMs: 500, speed: 1 },
    { isCancelled: () => ++calls >= 3 }
  );
  assert.equal(cancelled, null, 'Cancelled encodeMp4 must return null');
  assert.equal(stats.openVideoFrames, 0, 'Cancelled encodeMp4 must close all VideoFrames');
  console.log('PASS: encodeMp4 cancellation & resource cleanup verified');
}

// 10. Test Stage 2: REAL Desktop FFmpeg encodeGifMp4 end-to-end (1-cycle encode + stream_loop -c copy + faststart + clean decode)
{
  const SPIN = await import('../desktop/lib/spin.mjs');
  SPIN.configure({ buildDir: join(ROOT, 'desktop', 'build') });
  const bin = await SPIN.findFfmpeg();
  if (bin) {
    const tmp = join(os.tmpdir(), 'pb4u-test-gifmp4-' + Date.now());
    mkdirSync(tmp, { recursive: true });
    try {
      const colors = ['red', 'green', 'blue'];
      const jpgFrames = colors.map((col, i) => {
        const p = join(tmp, 'c' + i + '.jpg');
        const r = spawnSync(bin, ['-hide_banner', '-y', '-f', 'lavfi', '-i', 'color=c=' + col + ':s=320x240:d=0.1', '-vframes', '1', '-q:v', '4', p], { encoding: 'utf8' });
        assert.equal(r.status, 0, 'Failed generating synthetic JPEG ' + col + ': ' + (r.stderr || ''));
        return new Uint8Array(readFileSync(p));
      });
      // 4-step boomerang cycle = 800ms -> repeated 3x = ~2.4s
      const res = await SPIN.encodeGifMp4({
        frames: jpgFrames,
        schedule: [
          { idx: 0, delayMs: 200 },
          { idx: 1, delayMs: 200 },
          { idx: 2, delayMs: 200 },
          { idx: 1, delayMs: 200 }
        ],
        width: 321,   // odd input -> must round to even 320x240 cleanly
        height: 241,
        repeats: 3
      });
      assert.equal(res.ok, true, 'Real FFmpeg encodeGifMp4 failed: ' + (res.error || ''));
      assert(res.bytes && res.bytes.length > 500, 'Expected non-empty MP4 output');
      const mp4Buf = Buffer.from(res.bytes);
      const info = inspectMp4(mp4Buf);
      assert.equal(info.types[0], 'ftyp', 'FFmpeg MP4 must start with ftyp');
      assert(info.types.indexOf('moov') > 0 && info.types.indexOf('moov') < info.types.indexOf('mdat'),
        'FFmpeg MP4 must have faststart (moov before mdat), got ' + info.types.join(','));

      const outMp4 = join(tmp, 'out.mp4');
      writeFileSync(outMp4, mp4Buf);
      const dec = spawnSync(bin, ['-v', 'error', '-i', outMp4, '-f', 'null', '-'], { encoding: 'utf8' });
      assert.equal(dec.status, 0, 'FFmpeg decode verification failed: ' + (dec.stderr || ''));
      assert.equal((dec.stderr || '').trim(), '', 'FFmpeg decode must report zero errors: ' + dec.stderr);

      const probe = spawnSync(bin, ['-hide_banner', '-i', outMp4], { encoding: 'utf8' });
      const dm = /Duration:\s*00:00:(\d+\.\d+)/.exec(probe.stderr || '');
      assert(dm, 'Could not parse duration from FFmpeg probe: ' + (probe.stderr || '').slice(0, 300));
      const durSec = Number(dm[1]);
      assert(durSec >= 1.9 && durSec <= 3.1, 'Expected 3x repeat of 0.8s cycle (~2.4s), got ' + durSec + 's');
      assert(/yuv420p/.test(probe.stderr || ''), 'MP4 pixel format must be yuv420p for iOS/social media');
      assert(/320x240/.test(probe.stderr || ''), 'Odd dims 321x241 must normalize to 320x240');
      console.log('PASS: Stage 2 real FFmpeg encodeGifMp4 verified (' + mp4Buf.length + ' B, ' + durSec.toFixed(2) + 's, yuv420p, faststart, zero decode errors)');
    } finally {
      try { rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  } else {
    console.log('SKIP: real FFmpeg test (no ffmpeg binary found)');
  }
}

// 11. Test Stage 3: REAL Netlify /api/gallery?vid=... HTTP 206 Partial Content Range relay (required for iOS Safari <video>)
{
  process.env.TOKEN_SECRET = process.env.TOKEN_SECRET || 'test-secret-for-gif-mp4-range-unit-test-123456';
  const { hmac } = await import('../netlify/lib/core.mjs');
  const { default: galleryHandler } = await import('../netlify/functions/gallery.mjs');
  const fakeId = '1AbCdEfGhIjKlMnOpQrSt';
  const sig = hmac('gallery|' + fakeId).slice(0, 22);
  const payload = new Uint8Array(1024);
  for (let i = 0; i < payload.length; i++) payload[i] = i & 0xff;

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert(String(url).includes(fakeId));
    return new Response(payload, { status: 200, headers: { 'content-type': 'video/mp4' } });
  };
  try {
    // Full 200 response advertises Accept-Ranges: bytes
    const r200 = await galleryHandler(new Request('https://example.test/api/gallery?vid=' + fakeId + '&s=' + sig));
    assert.equal(r200.status, 200);
    assert.equal(r200.headers.get('accept-ranges'), 'bytes');
    assert.equal(r200.headers.get('content-length'), '1024');
    assert.equal((await r200.arrayBuffer()).byteLength, 1024);

    // iOS Safari initial probe: Range: bytes=0-1 -> 206 Partial Content
    const rProbe = await galleryHandler(new Request('https://example.test/api/gallery?vid=' + fakeId + '&s=' + sig, {
      headers: { Range: 'bytes=0-1' }
    }));
    assert.equal(rProbe.status, 206, 'Range probe must return 206 Partial Content');
    assert.equal(rProbe.headers.get('content-range'), 'bytes 0-1/1024');
    assert.equal(rProbe.headers.get('content-length'), '2');
    assert.equal(rProbe.headers.get('netlify-cdn-cache-control'), null, '206 slice must not set durable CDN cache header');
    const bProbe = new Uint8Array(await rProbe.arrayBuffer());
    assert.deepEqual([...bProbe], [0, 1]);

    // Mid-stream slice: Range: bytes=100-199 -> 206
    const rMid = await galleryHandler(new Request('https://example.test/api/gallery?vid=' + fakeId + '&s=' + sig, {
      headers: { Range: 'bytes=100-199' }
    }));
    assert.equal(rMid.status, 206);
    assert.equal(rMid.headers.get('content-range'), 'bytes 100-199/1024');
    const bMid = new Uint8Array(await rMid.arrayBuffer());
    assert.equal(bMid.length, 100);
    assert.equal(bMid[0], 100);
    assert.equal(bMid[99], 199);

    // Out-of-bounds range -> 416
    const r416 = await galleryHandler(new Request('https://example.test/api/gallery?vid=' + fakeId + '&s=' + sig, {
      headers: { Range: 'bytes=5000-6000' }
    }));
    assert.equal(r416.status, 416);
    assert.equal(r416.headers.get('content-range'), 'bytes */1024');
    console.log('PASS: Stage 3 Netlify /api/gallery video HTTP 206 Range relay verified (200, 206 probe, 206 slice, 416)');
  } finally {
    globalThis.fetch = origFetch;
  }
}

// 12. Test Stages 2–6 cross-platform classification, playback & wiring invariants
{
  // Desktop preload, main, photos.mjs
  const preloadSrc = readFileSync(join(ROOT, 'desktop', 'preload.cjs'), 'utf8');
  const mainSrc = readFileSync(join(ROOT, 'desktop', 'main.mjs'), 'utf8');
  const photosSrc = readFileSync(join(ROOT, 'desktop', 'lib', 'photos.mjs'), 'utf8');
  assert(preloadSrc.includes("ipcRenderer.invoke('pb4u:encodeGifMp4'"), 'desktop/preload.cjs must expose encodeGifMp4');
  assert(mainSrc.includes("ipcMain.handle('pb4u:encodeGifMp4'"), 'desktop/main.mjs must handle pb4u:encodeGifMp4');
  const catBlock = photosSrc.slice(photosSrc.indexOf('function categoryOf('), photosSrc.indexOf('function findInBaseDir('));
  assert(catBlock.indexOf("'GIFs'") < catBlock.indexOf("'360 Videos'"), 'desktop photos.mjs categoryOf must classify GIFs before 360 Videos');
  assert(photosSrc.includes('.grid img,.grid video'), 'desktop photos.mjs must style .grid video');
  assert(photosSrc.includes('!/_guestbook/i.test(n) && !isGifFile(n)'), 'desktop 360 Live Wall must exclude MP4 GIFs');
  assert(photosSrc.includes('Your GIF is on its way'), 'desktop waiting page must not label MP4 GIFs as 360 videos');

  // Online gallery classification & AR exclusion
  const galHtml = readFileSync(join(ROOT, 'public', 'gallery', 'index.html'), 'utf8');
  assert(galHtml.includes('id="vVid"'), 'online gallery must include native <video id="vVid"> player');
  assert(galHtml.includes('function isVideoFile('), 'online gallery must decouple isVideoFile from isVideo');
  const galCls = {};
  const galMatch = galHtml.match(/function isVideoFile[\s\S]*?function catOf\(f\)\{[^\n]+\}/);
  assert(galMatch, 'Could not extract gallery classification helpers');
  vm.runInNewContext(galMatch[0] + '; this.out = { isVideoFile, isGif, isVideo, isSolo, isGuestbook, catOf };', galCls);
  const gFns = galCls.out;
  const mp4Gif = { name: '1_gif.mp4', mime: 'video/mp4', vsrc: '/api/gallery?vid=1&s=a' };
  const mp4GifCam2 = { name: '1_gif_cam2.mp4', mime: 'video/mp4', vsrc: '/api/gallery?vid=1b&s=a' };
  const classicGif = { name: '1_gif.gif', mime: 'image/gif', src: '/api/gallery?img=2&s=b' };
  const spin360 = { name: '1_360.mp4', mime: 'video/mp4', vsrc: '/api/gallery?vid=3&s=c' };
  const guestbook = { name: '1_guestbook.mp4', mime: 'video/mp4', vsrc: '/api/gallery?vid=4&s=d' };
  const printPhoto = { name: '1_strip.jpg', mime: 'image/jpeg', src: '/api/gallery?img=5&s=e' };
  assert.equal(gFns.catOf(mp4Gif), 'gifs', 'MP4 GIF must stay in gifs tab');
  assert.equal(gFns.catOf(mp4GifCam2), 'gifs', 'Multi-device MP4 GIF must stay in gifs tab');
  assert.equal(gFns.isGif(mp4Gif), true);
  assert.equal(gFns.isGif(mp4GifCam2), true);
  assert.equal(gFns.isVideoFile(mp4Gif), true);
  assert.equal(gFns.isVideo(mp4Gif), false, 'MP4 GIF must NOT trigger isVideo (AR banner / 360 count)');
  assert.equal(gFns.isVideo(mp4GifCam2), false, 'Multi-device MP4 GIF must NOT trigger isVideo');
  assert.equal(gFns.catOf(classicGif), 'gifs');
  assert.equal(gFns.catOf(spin360), 'videos');
  assert.equal(gFns.isVideo(spin360), true);
  assert.equal(gFns.catOf(guestbook), 'guestbook');
  assert.equal(gFns.catOf(printPhoto), 'photos');
  // Verify disjoint counts (no double subtraction)
  const sample = [mp4Gif, classicGif, spin360, printPhoto];
  const vc = sample.filter(gFns.isVideo).length;
  const gc = sample.filter(gFns.isGif).length;
  const sc = sample.filter(gFns.isSolo).length;
  assert.equal(sample.length - vc - gc - sc, 1, 'photoCount must equal 1 without double-subtracting MP4 GIF');

  // Event sorters (public & tools)
  for (const rel of [['public', 'sort-photos', 'index.html'], ['tools', 'sort-event-photos', 'index.html']]) {
    const src = readFileSync(join(ROOT, ...rel), 'utf8');
    const fnMatch = src.match(/function categoryOf\(name\)[\s\S]*?\n  \}/);
    assert(fnMatch, 'Missing categoryOf in ' + rel.join('/'));
    const box = {};
    vm.runInNewContext(fnMatch[0] + '; this.categoryOf = categoryOf;', box);
    assert.equal(box.categoryOf('1_gif.mp4'), 'GIFs', rel.join('/') + ' must sort 1_gif.mp4 into GIFs');
    assert.equal(box.categoryOf('1_gif_cam2.mp4'), 'GIFs', rel.join('/') + ' must sort 1_gif_cam2.mp4 into GIFs');
    assert.equal(box.categoryOf('1_360.mp4'), '360 Videos');
    assert.equal(box.categoryOf('1_gif.gif'), 'GIFs');
  }

  // Online station
  const stHtml = readFileSync(join(ROOT, 'public', 'station', 'index.html'), 'utf8');
  assert(stHtml.includes('(isVid && f.vsrc) ? f.vsrc'), 'public/station must use f.vsrc for MP4 playback');
  assert(stHtml.includes('function isVideoItem('), 'public/station must render MP4 GIFs with <video>');

  // Android
  const ktLocal = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'PBLocal.kt'), 'utf8');
  const ktSrv = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'LocalShareServer.kt'), 'utf8');
  const andGal = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'share', 'gallery.html'), 'utf8');
  const andSt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'share', 'station.html'), 'utf8');
  const ktCat = ktLocal.slice(ktLocal.indexOf('fun categoryOf('), ktLocal.indexOf('private val SESSION_RE'));
  assert(ktCat.indexOf('"GIFs"') < ktCat.indexOf('"360 Videos"'), 'Android PBLocal.categoryOf must check GIFs before 360 Videos');
  assert(ktLocal.includes('MediaStore.Video.Media.EXTERNAL_CONTENT_URI') && ktLocal.includes('val isVideo = ext == "mp4"'), 'Android copyToGallery must copy MP4 GIFs to MediaStore.Video');
  assert(ktSrv.includes('PBLocal.isGifFile(') && ktSrv.includes('.put("isVideo", isVid)'), 'Android LocalShareServer must classify MP4 GIFs as gif + isVideo');
  assert(andGal.includes('.grid img,.grid video') && andGal.includes('if(isVideo(f.n))'), 'Android gallery.html must render MP4 GIFs with <video>');
  assert(andSt.includes('function isVideoItem('), 'Android station.html must render MP4 GIFs with <video>');

  // iOS
  const swLocal = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'PBLocal.swift'), 'utf8');
  const swSrv = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'LocalShareServer.swift'), 'utf8');
  const iosSt = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'station.html'), 'utf8');
  const swCat = swLocal.slice(swLocal.indexOf('private func categoryOf('), swLocal.indexOf('private let subdirs'));
  assert(swCat.indexOf('"GIFs"') < swCat.indexOf('"360 Videos"'), 'iOS PBLocal.categoryOf must check GIFs before 360 Videos');
  assert(swSrv.includes('"isVideo": isVid') && swSrv.includes('controls autoplay muted playsinline loop'), 'iOS LocalShareServer must emit isVideo and muted autoplay loop');
  assert(iosSt.includes('function isVideoItem('), 'iOS station.html must render MP4 GIFs with <video>');

  // AR page excludes MP4 GIFs
  const arHtml = readFileSync(join(ROOT, 'public', 'ar', 'index.html'), 'utf8');
  const arMatch = arHtml.match(/function isVideo\(f\)[\s\S]*?function isPhoto\(f\)[^\n]+/);
  assert(arMatch, 'Could not extract AR classification helpers');
  const arBox = {};
  vm.runInNewContext(arMatch[0] + '; this.out = { isVideo, isGif, isPhoto };', arBox);
  assert.equal(arBox.out.isGif(mp4Gif), true, 'AR page must classify 1_gif.mp4 as GIF');
  assert.equal(arBox.out.isGif(mp4GifCam2), true, 'AR page must classify 1_gif_cam2.mp4 as GIF');
  assert.equal(arBox.out.isPhoto(mp4Gif), false, 'AR page must not classify MP4 GIF as photo');
  assert(arHtml.includes('isVideo(f) && !isGif(f) && f.vsrc'), 'AR page must exclude MP4 GIFs from videos list');

  // Verify H.264 Level selection in gif-mp4-encoder.js prefers Level 3.1+ above 720x576 (1620 macroblocks)
  const probedCodecs = [];
  const levelEnv = makeMp4Env();
  const origSup = levelEnv.ctx.VideoEncoder.isConfigSupported;
  levelEnv.ctx.VideoEncoder.isConfigSupported = async (cfg) => {
    probedCodecs.push(cfg.codec);
    return origSup(cfg);
  };
  await levelEnv.ctx.gifMp4ProbeWebCodecs(900, 676, 2500000, 12);
  assert.equal(probedCodecs[0], 'avc1.42E01F', '900x676 (>1620 MBs) must probe Level 3.1 (avc1.42E01F) first, got ' + probedCodecs[0]);

  // Verify every modified HTML page's inline <script> blocks parse with zero JS syntax errors
  const htmlFiles = [
    ['public', 'gallery', 'index.html'],
    ['public', 'station', 'index.html'],
    ['public', 'ar', 'index.html'],
    ['public', 'sort-photos', 'index.html'],
    ['tools', 'sort-event-photos', 'index.html'],
    ['android', 'app', 'src', 'main', 'assets', 'share', 'gallery.html'],
    ['android', 'app', 'src', 'main', 'assets', 'share', 'station.html'],
    ['ios', 'photobooth4u', 'station.html']
  ];
  for (const rel of htmlFiles) {
    const src = readFileSync(join(ROOT, ...rel), 'utf8');
    const re = /<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi;
    let mm, sc = 0;
    while ((mm = re.exec(src)) !== null) {
      if (!mm[1].trim()) continue;
      new vm.Script(mm[1], { filename: rel.join('/') + '#script-' + (++sc) });
    }
    assert(sc >= 1, 'Expected inline script in ' + rel.join('/'));
  }

  console.log('PASS: Stages 2–6 cross-platform classification, AR exclusion, H.264 level & HTML script syntax verified');
}

// 13. LIVE Desktop Share Server (desktop/lib/photos.mjs) end-to-end HTTP integration test
{
  const PHOTOS = await import('../desktop/lib/photos.mjs');
  const tmpBase = join(os.tmpdir(), 'pb4u-live-photos-' + Date.now());
  const tmpData = join(tmpBase, 'data');
  const tmpRoot = join(tmpBase, 'photos');
  mkdirSync(tmpData, { recursive: true });
  mkdirSync(tmpRoot, { recursive: true });

  PHOTOS.initPhotos({ root: tmpRoot, dataDir: tmpData });
  PHOTOS.setGuestPrint(true);
  const port = await PHOTOS.startShareServer();
  assert(port > 0, 'Desktop share server failed to bind a local port');
  const base = 'http://127.0.0.1:' + port;
  const gcode = 'TestGuestCode12345678';
  const mp4Bytes = Buffer.alloc(2048);
  mp4Bytes.write('ftypisom', 4);
  const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
  const gifBytes = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'binary');

  try {
    const fk = 'Test Event MP4';
    const rStrip = await PHOTOS.driveRequest({ folderKey: fk, filename: '1_strip.jpg', buffer: jpgBytes, guestCode: gcode });
    const rGifMp4 = await PHOTOS.driveRequest({ folderKey: fk, filename: '1_gif.mp4', buffer: mp4Bytes, guestCode: gcode });
    const rGifCam2 = await PHOTOS.driveRequest({ folderKey: fk, filename: '1_gif_cam2.mp4', buffer: mp4Bytes });
    const rSpin = await PHOTOS.driveRequest({ folderKey: fk, filename: '1_360.mp4', buffer: mp4Bytes });
    const rClassicGif = await PHOTOS.driveRequest({ folderKey: fk, filename: '2_gif.gif', buffer: gifBytes });
    const rGuestbook = await PHOTOS.driveRequest({ folderKey: fk, filename: '3_guestbook.mp4', buffer: mp4Bytes });
    assert(rStrip.ok && rGifMp4.ok && rGifCam2.ok && rSpin.ok && rClassicGif.ok && rGuestbook.ok);

    // Check subfolder placement on disk
    const evDir = rStrip.folderPath;
    assert(existsSync(join(evDir, 'Prints', '1_strip.jpg')), '1_strip.jpg must be in Prints/');
    assert(existsSync(join(evDir, 'GIFs', '1_gif.mp4')), '1_gif.mp4 must be in GIFs/');
    assert(existsSync(join(evDir, 'GIFs', '1_gif_cam2.mp4')), '1_gif_cam2.mp4 must be in GIFs/');
    assert(existsSync(join(evDir, 'GIFs', '2_gif.gif')), '2_gif.gif must be in GIFs/');
    assert(existsSync(join(evDir, '360 Videos', '1_360.mp4')), '1_360.mp4 must be in 360 Videos/');
    assert(existsSync(join(evDir, '360 Videos', '3_guestbook.mp4')), '3_guestbook.mp4 must be in 360 Videos/');

    const slug = rStrip.fileId.split('/')[0];

    // 13a. Gallery grid (/e/<slug>/)
    const galRes = await fetch(base + '/e/' + slug + '/');
    assert.equal(galRes.status, 200);
    const galHtml = await galRes.text();
    assert(galHtml.includes('GIFs (3)'), 'Gallery must count all 3 GIFs (classic + mp4 + cam2 mp4)');
    assert(galHtml.includes('Videos (1)'), 'Gallery must count only 1 360 video (not MP4 GIFs)');
    assert(galHtml.includes('Guestbook (1)'), 'Gallery must count 1 guestbook video');
    // A video tile shows a still preview (/t/<name>) and swaps in a muted <video> only when no still can be made (the test files are
    // not real videos, so this also proves that fallback is wired). A GIF video never carries the play circle; a 360 video does.
    const tileOf = (name) => {
      const mt = galHtml.match(new RegExp('<a href="/e/' + slug + '/p/' + name.replace(/\./g, '\\.') + '"[^>]*>[\\s\\S]*?</a>'));
      assert(mt, name + ' must have a gallery tile');
      return mt[0];
    };
    const gifTile = tileOf('1_gif.mp4');
    assert(gifTile.includes('data-kind="gif" style="position:relative"'), '1_gif.mp4 tile must be data-kind="gif"');
    assert(gifTile.includes('<img loading="lazy" alt="" src="/e/' + slug + '/t/1_gif.mp4" data-v="/e/' + slug + '/f/1_gif.mp4" onerror="'),
      '1_gif.mp4 tile must show a still preview that knows its video');
    assert(gifTile.includes("createElement('video')") && gifTile.includes("'#t=0.1'") && gifTile.includes('muted=true'),
      '1_gif.mp4 tile must fall back to a muted <video> when no still can be made');
    assert(!gifTile.includes('&#9654;'), '1_gif.mp4 tile must not overlap a play circle');
    assert(tileOf('1_360.mp4').includes('&#9654;'), '360 video tile keeps its play circle');

    // 13b. Single item page (/e/<slug>/p/1_gif.mp4)
    const pRes = await fetch(base + '/e/' + slug + '/p/1_gif.mp4');
    const pHtml = await pRes.text();
    assert(pHtml.includes('<h1>Your GIF</h1>'), 'MP4 GIF single page title must be Your GIF');
    assert(pHtml.includes('<video src="/e/' + slug + '/f/1_gif.mp4" controls playsinline autoplay muted loop></video>'));
    assert(pHtml.includes('>Save video</a>'), 'MP4 GIF download button must say Save video');
    assert(!pHtml.includes('Print photo') && !pHtml.includes('Ask for a print'), 'MP4 GIF must hide Print and Ask-for-print buttons');

    // 13c. Waiting page (/e/<slug>/p/99_gif.mp4)
    const wRes = await fetch(base + '/e/' + slug + '/p/99_gif.mp4');
    const wHtml = await wRes.text();
    assert(wHtml.includes('Your GIF is on its way') && !wHtml.includes('360 video'), 'Pending MP4 GIF must show GIF waiting copy');

    // 13d. HTTP 206 Range request on /e/<slug>/f/1_gif.mp4
    const rngRes = await fetch(base + '/e/' + slug + '/f/1_gif.mp4', { headers: { Range: 'bytes=0-11' } });
    assert.equal(rngRes.status, 206, 'Desktop share server must return 206 Partial Content');
    assert.equal(rngRes.headers.get('content-type'), 'video/mp4');
    assert.equal(rngRes.headers.get('content-range'), 'bytes 0-11/2048');
    const rngBuf = Buffer.from(await rngRes.arrayBuffer());
    assert.equal(rngBuf.slice(4, 12).toString(), 'ftypisom');

    // 13e. Session page (/e/<slug>/s/1) & Guest-only page (/o/<code>)
    const sHtml = await (await fetch(base + '/e/' + slug + '/s/1')).text();
    assert(sHtml.includes('>GIF</span>') && sHtml.includes('/f/1_gif.mp4') && sHtml.includes('>Save video</a>'));
    const oHtml = await (await fetch(base + '/o/' + gcode)).text();
    assert(oHtml.includes('>GIF</span>') && oHtml.includes('/o/' + gcode + '/f/1_gif.mp4') && oHtml.includes('>Save video</a>'));

    // 13f. Sharing Station list & live HTML script parse (/station/<slug>/list & /station/<slug>)
    const stJson = await (await fetch(base + '/station/' + slug + '/list')).json();
    const byName = Object.fromEntries(stJson.files.map((x) => [x.name, x]));
    assert.equal(byName['1_gif.mp4'].kind, 'gif');
    assert.equal(byName['1_gif.mp4'].isVideo, true);
    assert.equal(byName['1_gif_cam2.mp4'].kind, 'gif');
    assert.equal(byName['1_gif_cam2.mp4'].isVideo, true);
    assert.equal(byName['2_gif.gif'].kind, 'gif');
    assert.equal(byName['2_gif.gif'].isVideo, false);
    assert.equal(byName['1_360.mp4'].kind, 'video');
    assert.equal(byName['3_guestbook.mp4'].kind, 'guestbook');

    const stPageHtml = await (await fetch(base + '/station/' + slug)).text();
    const stRe = /<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi;
    let stm, stScripts = 0;
    while ((stm = stRe.exec(stPageHtml)) !== null) {
      if (!stm[1].trim()) continue;
      new vm.Script(stm[1], { filename: 'desktop/stationHtml#script-' + (++stScripts) });
    }
    assert(stScripts >= 1, 'Served stationHtml must contain valid executable inline JS');

    // 13g. 360 Live Wall feed (/wall/<slug>/feed) must exclude MP4 GIFs & guestbook
    const wallJson = await (await fetch(base + '/wall/' + slug + '/feed')).json();
    const wallNames = wallJson.videos.map((v) => v.name);
    assert.deepEqual(wallNames, ['1_360.mp4'], '360 Live Wall must only include 360 videos, got ' + JSON.stringify(wallNames));

    console.log('PASS: Stage 7 live Desktop Share Server HTTP integration test verified (disk folders, 206 Range, /e/, /p/, /s/, /o/, /station/, /wall/)');
  } finally {
    PHOTOS.stopShareServer();
    try { rmSync(tmpBase, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
