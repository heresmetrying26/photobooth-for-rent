// ──────────────────────────────────────────────────────────────────
// GIF / FLIPBOOK -> MP4 (H.264) ENCODER (offline-first, 1:1 GIF speed)
//
// Converts the same `framesObj` contract produced for encodeGif() into a
// social-media-ready looping H.264 MP4 (yuv420p, even dimensions, +faststart):
//   • Exact 1:1 GIF playback pacing (never sped up).
//   • Default Auto repeats (2x–3x) so clips pass IG/TikTok's 3s minimum and
//     keep repeating smoothly even in players that don't auto-loop.
//   • Optimization pipeline:
//       1) Composes each unique frame ONCE (reusing cached canvases for reuseOf).
//       2) Encodes ONLY Loop #1 via WebCodecs VideoEncoder (Constrained Baseline,
//          zero B-frames) while pipelining composition + hardware encoding.
//       3) Clones Loop #1's compressed H.264 closed-GOP bitstream directly into
//          mp4-muxer for Loops #2 and #3 (< 5 ms, zero extra encoding!).
//       4) Tier 2 fallback: Desktop bundled FFmpeg IPC (pb4u:encodeGifMp4).
//       5) Tier 3 fallback: MediaRecorder strictly for video/mp4 (iOS 15.0–16.3).
//       6) Safety net: returns null so gifJobBody() gracefully falls back to .gif.
//
// NOTE: Included into booth.html via /*@include media/gif-mp4-encoder.js*/ —
// all top-level declarations MUST use `var` or `function` (never const/let).
// ──────────────────────────────────────────────────────────────────

var _gifMp4WebCodecsCache = null; // cached codec probe key -> supported VideoEncoderConfig | false

function gifMp4EvenDims(w, h, maxSide) {
  w = Math.max(2, Math.round(Number(w) || 2));
  h = Math.max(2, Math.round(Number(h) || 2));
  if (maxSide > 0 && Math.max(w, h) > maxSide) {
    var s = maxSide / Math.max(w, h);
    w = Math.max(2, Math.round(w * s));
    h = Math.max(2, Math.round(h * s));
  }
  w = Math.max(2, w & ~1);
  h = Math.max(2, h & ~1);
  return { width: w, height: h };
}

function gifMp4ResolveRepeats(cycleMs, repeatPref, stills) {
  var pref = String(repeatPref || 'auto').toLowerCase();
  if (pref === '1' || pref === '2' || pref === '3') return Number(pref);
  var ms = Math.max(100, Number(cycleMs) || 1000);
  // A slideshow of stills only needs to pass the 3 s social minimum (about 3.5 s), not play 6-8 s: fewer repeats = a smaller file to
  // store and upload (4 photos: 2 loops of 2 s = 4 s, was 3 loops = 6 s and a third more bytes).
  if (stills) return Math.max(1, Math.min(3, Math.ceil(3500 / ms)));
  // Default Auto: repeat short boomerangs 3x (~5-8s), medium clips 2x (~6-12s), very long clips 1x.
  if (ms <= 2800) return 3;
  if (ms <= 8000) return 2;
  return 1;
}

// Builds a normalized 1-cycle timeline at exact 1:1 GIF playback speed.
// Long holds (> 250 ms, e.g. Slideshow 500 ms hold) are subdivided into <= 250 ms
// steps referencing the SAME unique frame index so social players never glitch on sparse VFR
// while total duration remains 100% identical to the GIF and zero extra frames are drawn.
function gifMp4BuildTimeline(framesObj) {
  var frames = (framesObj && framesObj.frames) || [];
  if (!frames.length) return null;
  var speed = (framesObj && Number(framesObj.speed) > 0) ? Number(framesObj.speed) : 1;
  var durationMs = (framesObj && Number(framesObj.durationMs) > 0) ? Number(framesObj.durationMs) : (frames.length * 100);

  // Map every frame slot to its canonical unique source index (resolving reuseOf).
  var srcOf = new Int32Array(frames.length);
  var uniqueSet = {};
  var uniqueIndices = [];
  for (var i = 0; i < frames.length; i++) {
    var ref = frames[i] && frames[i].reuseOf;
    var canonical = (typeof ref === 'number' && ref >= 0 && ref < i && !(frames[ref] && typeof frames[ref].reuseOf === 'number')) ? ref : i;
    srcOf[i] = canonical;
    if (!uniqueSet[canonical]) {
      uniqueSet[canonical] = true;
      uniqueIndices.push(canonical);
    }
  }

  var MAX_STEP_MS = 250;
  var steps = [];
  var totalMs = 0;
  for (var k = 0; k < frames.length; k++) {
    var fr = frames[k];
    var nextTime = (k + 1 < frames.length) ? frames[k + 1].time : durationMs;
    var rawDelay = Math.max(20, Math.round((nextTime - (fr.time || 0)) / speed));
    var srcIdx = srcOf[k];
    if (rawDelay > MAX_STEP_MS) {
      var parts = Math.ceil(rawDelay / MAX_STEP_MS);
      var base = Math.floor(rawDelay / parts);
      var rem = rawDelay - base * parts;
      for (var p = 0; p < parts; p++) {
        var d = base + (p < rem ? 1 : 0);
        steps.push({ srcIdx: srcIdx, delayMs: d, timeMs: totalMs });
        totalMs += d;
      }
    } else {
      steps.push({ srcIdx: srcIdx, delayMs: rawDelay, timeMs: totalMs });
      totalMs += rawDelay;
    }
  }

  // Track how many times each unique srcIdx is consumed across the 1-cycle timeline.
  var useCount = {};
  for (var s = 0; s < steps.length; s++) {
    var u = steps[s].srcIdx;
    useCount[u] = (useCount[u] || 0) + 1;
  }

  return {
    steps: steps,
    uniqueIndices: uniqueIndices,
    useCount: useCount,
    cycleMs: Math.max(100, totalMs)
  };
}

function gifMp4ReleaseCanvas(c) {
  if (!c) return;
  try { c.width = 0; c.height = 0; } catch (e) { }
}

function gifMp4DrawIntoCanvas(src, dst, dstCtx, outW, outH) {
  dstCtx.clearRect(0, 0, outW, outH);
  dstCtx.drawImage(src, 0, 0, outW, outH);
}

// Applies the frame's luminance-only unsharp mask once per unique MP4 frame so GIF videos match classic GIF & print crispness.
function gifMp4MaybeSharpen(canvas, frame) {
  if (!canvas || !frame || !(typeof frame.sharpen === 'number' && frame.sharpen > 0)) return;
  if (typeof gifSharpenCanvas === 'function') {
    var thresh = (typeof frame.sharpenThresh === 'number' && frame.sharpenThresh > 0) ? frame.sharpenThresh : 2;
    gifSharpenCanvas(canvas, frame.sharpen, thresh);
  }
}

function gifMp4HasSharpen(framesObj) {
  return !!(framesObj && Array.isArray(framesObj.frames) && framesObj.frames.some(function (f) { return !!(f && typeof f.sharpen === 'number' && f.sharpen > 0); }));
}

// Clones an already-drawn canvas into its own standalone canvas (protects against
// make() functions that mutate a shared scratch canvas between frames).
function gifMp4CloneCanvas(srcCanvas, outW, outH) {
  var c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  var cx = c.getContext('2d');
  cx.imageSmoothingEnabled = true;
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(srcCanvas, 0, 0, outW, outH);
  return c;
}

// preferQuality (a slideshow of stills): ask for the encoder's quality mode first instead of real-time, which trades sharpness for speed.
async function gifMp4ProbeWebCodecs(width, height, bitrate, nominalFps, preferQuality) {
  if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') return null;
  if (typeof Mp4Muxer === 'undefined' || !Mp4Muxer || !Mp4Muxer.Muxer || !Mp4Muxer.ArrayBufferTarget) return null;

  var cacheKey = width + 'x' + height + '@' + Math.round(bitrate / 100000) + (preferQuality ? 'q' : '');
  if (_gifMp4WebCodecsCache && Object.prototype.hasOwnProperty.call(_gifMp4WebCodecsCache, cacheKey)) {
    return _gifMp4WebCodecsCache[cacheKey] || null;
  }
  if (!_gifMp4WebCodecsCache) _gifMp4WebCodecsCache = {};

  // Constrained Baseline (42E01E / 42E01F / 42001f / 42E028 / 420028) forbids B-frames
  // (DTS === PTS), plays on 100% of phones & social platforms, and guarantees clean closed-GOP
  // cloning. Pick level based on macroblocks so 900x900 / 960x720 never probes Level 3.0 first.
  var macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  var codecs = macroblocks <= 1620
    ? ['avc1.42E01E', 'avc1.42E01F', 'avc1.42001f', 'avc1.420028', 'avc1.4D001F', 'avc1.640028']
    : (macroblocks <= 3600
      ? ['avc1.42E01F', 'avc1.42001f', 'avc1.42E028', 'avc1.420028', 'avc1.4D001F', 'avc1.640028']
      : ['avc1.42E028', 'avc1.420028', 'avc1.4D0028', 'avc1.640028']);
  var accels = ['no-preference', 'prefer-software'];
  var modes = preferQuality ? [null, 'realtime'] : ['realtime', null];

  for (var mi = 0; mi < modes.length; mi++) {
    for (var ai = 0; ai < accels.length; ai++) {
      for (var ci = 0; ci < codecs.length; ci++) {
        var cfg = {
          codec: codecs[ci],
          width: width,
          height: height,
          bitrate: bitrate,
          framerate: nominalFps,
          avc: { format: 'avc' },
          hardwareAcceleration: accels[ai]
        };
        if (modes[mi]) cfg.latencyMode = modes[mi];
        try {
          var sup = await VideoEncoder.isConfigSupported(cfg);
          if (sup && sup.supported) {
            var chosen = Object.assign({}, cfg, sup.config || {}, { avc: { format: 'avc' } });
            _gifMp4WebCodecsCache[cacheKey] = chosen;
            return chosen;
          }
        } catch (e) { }
      }
    }
  }
  _gifMp4WebCodecsCache[cacheKey] = false;
  return null;
}

// Sanity-checks Loop #1 chunks for zero-re-encode H.264 closed-GOP bitstream cloning.
function gifMp4CanCloneGop(chunks) {
  if (!chunks || !chunks.length) return false;
  if (chunks[0].type !== 'key') return false;
  var prevTs = -1;
  for (var i = 0; i < chunks.length; i++) {
    var ts = chunks[i].timestamp;
    if (!Number.isFinite(ts) || ts < 0 || ts < prevTs) return false;
    prevTs = ts;
  }
  return true;
}

// Tier 1: Hardware-accelerated WebCodecs VideoEncoder + Mp4Muxer + Closed-GOP Bitstream Cloning.
async function gifMp4EncodeWebCodecs(framesObj, timeline, outW, outH, repeatCount, opts) {
  var isCancelled = opts && typeof opts.isCancelled === 'function' ? opts.isCancelled : null;
  var nominalFps = Math.max(8, Math.min(30, Math.round(timeline.steps.length / Math.max(0.1, timeline.cycleMs / 1000))));
  var bitrate = Math.max(1500000, Math.min(4500000, Math.round(outW * outH * 4.5)));
  // A slideshow of stills (framesObj.stills): every photo gets its own sharp keyframe and then nothing moves, so it needs far fewer bits than
  // motion (measured on a 1080p slideshow: 3.5 Mbit/s = 45-48 dB, 2.7 MB for 4.5 s; 6 Mbit/s was 4.2 MB for no visible gain). Quality mode too.
  var stills = !!(framesObj && framesObj.stills);
  if (stills) bitrate = Math.max(1500000, Math.min(3500000, Math.round(outW * outH * 1.7)));

  var encCfg = await gifMp4ProbeWebCodecs(outW, outH, bitrate, nominalFps, stills);
  if (!encCfg) return null;

  var workCanvas = document.createElement('canvas');
  workCanvas.width = outW;
  workCanvas.height = outH;
  var workCtx = workCanvas.getContext('2d', gifMp4HasSharpen(framesObj) ? { willReadFrequently: true } : undefined);
  workCtx.imageSmoothingEnabled = true;
  workCtx.imageSmoothingQuality = 'high';

  // Stream through Loop #1 keeping ONLY frames still needed by later steps in Loop #1.
  var remainingUses = {};
  for (var uKey in timeline.useCount) {
    if (Object.prototype.hasOwnProperty.call(timeline.useCount, uKey)) {
      remainingUses[uKey] = timeline.useCount[uKey];
    }
  }
  var frameCache = {};
  var frameUrlCache = {};
  var frameCacheOrder = [];
  var maxCachedFrames = stills ? 16 : ((typeof pbSerializeHeavyJobs === 'function' && pbSerializeHeavyJobs()) ? 4 : 6);
  var canUrlCache = !stills && typeof workCanvas.toDataURL === 'function' && typeof fetch === 'function' && typeof createImageBitmap === 'function';
  // Also track whether we need to retain unique frames for multi-loop fallback if GOP cloning is rejected.
  var keepAllForFallback = false;
  var encoder = null;

  function dropCachedFrame(idx) {
    if (frameCache[idx]) {
      gifMp4ReleaseCanvas(frameCache[idx]);
      delete frameCache[idx];
    }
    if (frameUrlCache[idx]) {
      delete frameUrlCache[idx];
    }
    var pos = frameCacheOrder.indexOf(idx);
    if (pos >= 0) frameCacheOrder.splice(pos, 1);
  }

  function cleanupCanvases() {
    for (var k in frameCache) {
      if (Object.prototype.hasOwnProperty.call(frameCache, k)) {
        gifMp4ReleaseCanvas(frameCache[k]);
        delete frameCache[k];
      }
    }
    for (var bk in frameUrlCache) {
      if (Object.prototype.hasOwnProperty.call(frameUrlCache, bk)) {
        delete frameUrlCache[bk];
      }
    }
    frameCacheOrder.length = 0;
    gifMp4ReleaseCanvas(workCanvas);
  }

  async function encodeCycleWithEncoder(enc, startTimeUs, forceFullCache) {
    var tUs = startTimeUs;
    var steps = timeline.steps;
    for (var i = 0; i < steps.length; i++) {
      if (opts && opts.hold) await opts.hold();
      if (isCancelled && isCancelled()) return { cancelled: true, endUs: tUs };
      var st = steps[i];
      var srcIdx = st.srcIdx;
      var drawSrc = null;

      if (frameCache[srcIdx]) {
        drawSrc = frameCache[srcIdx];
      } else if (frameUrlCache[srcIdx]) {
        var cachedResp = await fetch(frameUrlCache[srcIdx]);
        var cachedBlob = await cachedResp.blob();
        var cachedBmp = await createImageBitmap(cachedBlob);
        try {
          if (isCancelled && isCancelled()) return { cancelled: true, endUs: tUs };
          gifMp4DrawIntoCanvas(cachedBmp, workCanvas, workCtx, outW, outH);
        } finally {
          try { cachedBmp.close(); } catch (e) { }
        }
        drawSrc = workCanvas;
      } else {
        var bmp = await gifFrameSource(framesObj.frames[srcIdx]);
        if (isCancelled && isCancelled()) {
          if (bmp && bmp.close && !(typeof HTMLCanvasElement !== 'undefined' && bmp instanceof HTMLCanvasElement)) {
            try { bmp.close(); } catch (e) { }
          }
          return { cancelled: true, endUs: tUs };
        }
        gifMp4DrawIntoCanvas(bmp, workCanvas, workCtx, outW, outH);
        if (bmp && bmp.close && !(typeof HTMLCanvasElement !== 'undefined' && bmp instanceof HTMLCanvasElement)) {
          try { bmp.close(); } catch (e) { }
        }
        gifMp4MaybeSharpen(workCanvas, framesObj.frames[srcIdx]);
        if (!forceFullCache && remainingUses[srcIdx] > 1 && canUrlCache) {
          // Cache boomerang repeat frames as ~65 KB JPEG data URLs (~1.2 MB total for 18 frames)
          // instead of 18 uncompressed 1200x800 canvases (69 MB). Uses toDataURL (~22 ms) rather than
          // canvas.toBlob / convertToBlob, which Chromium delays ~1 s per call on Blink's IdleTask queue.
          var spillUrl = '';
          try { spillUrl = workCanvas.toDataURL('image/jpeg', 0.95); } catch (e) { spillUrl = ''; }
          if (spillUrl && spillUrl.indexOf('data:image/') === 0) {
            frameUrlCache[srcIdx] = spillUrl;
            drawSrc = workCanvas;
          } else {
            while (frameCacheOrder.length >= maxCachedFrames) {
              dropCachedFrame(frameCacheOrder[0]);
            }
            frameCache[srcIdx] = gifMp4CloneCanvas(workCanvas, outW, outH);
            frameCacheOrder.push(srcIdx);
            drawSrc = frameCache[srcIdx];
          }
        } else if (forceFullCache || remainingUses[srcIdx] > 1) {
          if (!forceFullCache) {
            while (frameCacheOrder.length >= maxCachedFrames) {
              dropCachedFrame(frameCacheOrder[0]);
            }
          }
          frameCache[srcIdx] = gifMp4CloneCanvas(workCanvas, outW, outH);
          frameCacheOrder.push(srcIdx);
          drawSrc = frameCache[srcIdx];
        } else {
          drawSrc = workCanvas;
        }
      }

      if (!forceFullCache) {
        remainingUses[srcIdx]--;
      }

      // Backpressure so hardware encoder queues never spike RAM on 3 GB iPads.
      var spins = 0;
      while (enc.encodeQueueSize > 4 && spins < 250) {
        await new Promise(function (r) { setTimeout(r, 8); });
        spins++;
        if (isCancelled && isCancelled()) return { cancelled: true, endUs: tUs };
      }

      var durUs = Math.max(1000, Math.round(st.delayMs * 1000));
      var vf = new VideoFrame(drawSrc, { timestamp: tUs, duration: durUs });
      try {
        // Slideshow of stills: a keyframe at every new photo, so each photo is sharp from its first frame (not softly refined a step later).
        enc.encode(vf, { keyFrame: i === 0 || (stills && srcIdx !== steps[i - 1].srcIdx) });
      } finally {
        try { vf.close(); } catch (e) { }
      }
      tUs += durUs;

      // Release cached frame immediately once no later step in Loop #1 needs it.
      if (!forceFullCache && (frameCache[srcIdx] || frameUrlCache[srcIdx]) && remainingUses[srcIdx] <= 0) {
        dropCachedFrame(srcIdx);
      }
    }
    return { cancelled: false, endUs: tUs };
  }

  try {
    var cycleChunks = [];
    var firstMeta = null;
    var encError = null;

    encoder = new VideoEncoder({
      output: function (chunk, meta) {
        var bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        if (!firstMeta && meta && meta.decoderConfig) {
          firstMeta = meta;
        }
        cycleChunks.push({
          data: bytes,
          type: chunk.type === 'key' ? 'key' : 'delta',
          timestamp: chunk.timestamp,
          duration: chunk.duration
        });
      },
      error: function (err) {
        encError = err || new Error('VideoEncoder error');
      }
    });
    encoder.configure(encCfg);

    var pass1 = await encodeCycleWithEncoder(encoder, 0, keepAllForFallback);
    if (pass1.cancelled) {
      try { encoder.close(); } catch (e) { }
      return null;
    }
    await encoder.flush();
    try { encoder.close(); } catch (e) { }
    encoder = null;
    if (encError) throw encError;

    // If the encoder didn't emit a valid closed GOP starting with a keyframe, fall back
    // cleanly to encoding all cycles sequentially directly into Mp4Muxer.
    if (!firstMeta || !firstMeta.decoderConfig || !gifMp4CanCloneGop(cycleChunks)) {
      if (repeatCount <= 1 && firstMeta && firstMeta.decoderConfig && cycleChunks.length > 0) {
        // Single cycle still muxable directly below.
      } else {
        return await gifMp4EncodeWebCodecsMultiPass(framesObj, timeline, outW, outH, repeatCount, encCfg, opts);
      }
    }

    // Normalize relative timestamps & per-chunk durations so repeated cycles stitch seamlessly.
    var firstTs = cycleChunks[0].timestamp;
    var cycleDurUs = Math.max(pass1.endUs, timeline.cycleMs * 1000);
    var norm = [];
    for (var ci = 0; ci < cycleChunks.length; ci++) {
      var cur = cycleChunks[ci];
      var relTs = Math.max(0, Math.round(cur.timestamp - firstTs));
      var durUs = (Number.isFinite(cur.duration) && cur.duration > 0)
        ? Math.round(cur.duration)
        : (ci + 1 < cycleChunks.length
          ? Math.max(1000, Math.round(cycleChunks[ci + 1].timestamp - cur.timestamp))
          : Math.max(1000, Math.round(cycleDurUs - relTs)));
      norm.push({ data: cur.data, type: cur.type, relTs: relTs, durUs: durUs });
    }
    var lastN = norm[norm.length - 1];
    cycleDurUs = Math.max(cycleDurUs, lastN.relTs + lastN.durUs);

    // Zero-re-encode muxing: write Loop #1's closed GOP `repeatCount` times (< 5 ms total!).
    var target = new Mp4Muxer.ArrayBufferTarget();
    var muxer = new Mp4Muxer.Muxer({
      target: target,
      video: { codec: 'avc', width: outW, height: outH },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset'
    });
    for (var rep = 0; rep < repeatCount; rep++) {
      var offsetUs = rep * cycleDurUs;
      for (var j = 0; j < norm.length; j++) {
        var ch = norm[j];
        muxer.addVideoChunkRaw(
          ch.data,
          ch.type,
          ch.relTs + offsetUs,
          ch.durUs,
          (rep === 0 && j === 0) ? firstMeta : undefined
        );
      }
    }
    muxer.finalize();
    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally {
    if (encoder) { try { encoder.close(); } catch (e) { } }
    cleanupCanvases();
  }
}

// Fallback WebCodecs path used ONLY if a GPU/browser emits non-cloneable GOP metadata.
// Still composes each unique frame only ONCE across all repeats!
async function gifMp4EncodeWebCodecsMultiPass(framesObj, timeline, outW, outH, repeatCount, encCfg, opts) {
  var isCancelled = opts && typeof opts.isCancelled === 'function' ? opts.isCancelled : null;
  var target = new Mp4Muxer.ArrayBufferTarget();
  var muxer = new Mp4Muxer.Muxer({
    target: target,
    video: { codec: 'avc', width: outW, height: outH },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset'
  });
  var encError = null;
  var sentMeta = false;
  var encoder = new VideoEncoder({
    output: function (chunk, meta) {
      var bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      var durUs = (Number.isFinite(chunk.duration) && chunk.duration > 0) ? Math.round(chunk.duration) : 40000;
      var useMeta = (!sentMeta && meta && meta.decoderConfig) ? meta : undefined;
      if (useMeta) sentMeta = true;
      muxer.addVideoChunkRaw(bytes, chunk.type === 'key' ? 'key' : 'delta', Math.max(0, Math.round(chunk.timestamp || 0)), durUs, useMeta);
    },
    error: function (err) { encError = err || new Error('VideoEncoder multi-pass error'); }
  });
  encoder.configure(encCfg);

  var workCanvas = document.createElement('canvas');
  workCanvas.width = outW; workCanvas.height = outH;
  var workCtx = workCanvas.getContext('2d', gifMp4HasSharpen(framesObj) ? { willReadFrequently: true } : undefined);
  workCtx.imageSmoothingEnabled = true; workCtx.imageSmoothingQuality = 'high';
  var cache = {};

  try {
    var tUs = 0;
    for (var rep = 0; rep < repeatCount; rep++) {
      for (var i = 0; i < timeline.steps.length; i++) {
        if (opts && opts.hold) await opts.hold();
        if (isCancelled && isCancelled()) return null;
        var st = timeline.steps[i];
        var c = cache[st.srcIdx];
        if (!c) {
          var bmp = await gifFrameSource(framesObj.frames[st.srcIdx]);
          gifMp4DrawIntoCanvas(bmp, workCanvas, workCtx, outW, outH);
          if (bmp && bmp.close && !(typeof HTMLCanvasElement !== 'undefined' && bmp instanceof HTMLCanvasElement)) {
            try { bmp.close(); } catch (e) { }
          }
          gifMp4MaybeSharpen(workCanvas, framesObj.frames[st.srcIdx]);
          c = cache[st.srcIdx] = gifMp4CloneCanvas(workCanvas, outW, outH);
        }
        var spins = 0;
        while (encoder.encodeQueueSize > 4 && spins < 250) {
          await new Promise(function (r) { setTimeout(r, 8); });
          spins++;
          if (isCancelled && isCancelled()) return null;
        }
        var durUs = Math.max(1000, Math.round(st.delayMs * 1000));
        var vf = new VideoFrame(c, { timestamp: tUs, duration: durUs });
        try { encoder.encode(vf, { keyFrame: i === 0 || (framesObj.stills && st.srcIdx !== timeline.steps[i - 1].srcIdx) }); }
        finally { try { vf.close(); } catch (e) { } }
        tUs += durUs;
      }
    }
    await encoder.flush();
    if (encError) throw encError;
    muxer.finalize();
    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally {
    try { encoder.close(); } catch (e) { }
    for (var k in cache) {
      if (Object.prototype.hasOwnProperty.call(cache, k)) gifMp4ReleaseCanvas(cache[k]);
    }
    gifMp4ReleaseCanvas(workCanvas);
  }
}

// Tier 2: Desktop bundled FFmpeg IPC fallback (pb4u:encodeGifMp4).
// Sends ONLY the unique JPEG frames + 1-cycle schedule + repeatCount so FFmpeg encodes
// 1 cycle and clones repeats instantaneously via `-stream_loop -c copy`.
async function gifMp4EncodeDesktopFfmpeg(framesObj, timeline, outW, outH, repeatCount, opts) {
  var pbx = (typeof PBX !== 'undefined' && PBX) ? PBX : (typeof window !== 'undefined' && window.pb4u);
  if (!pbx || typeof pbx.encodeGifMp4 !== 'function') return null;
  var isCancelled = opts && typeof opts.isCancelled === 'function' ? opts.isCancelled : null;

  var workCanvas = document.createElement('canvas');
  workCanvas.width = outW; workCanvas.height = outH;
  var workCtx = workCanvas.getContext('2d', gifMp4HasSharpen(framesObj) ? { willReadFrequently: true } : undefined);
  workCtx.imageSmoothingEnabled = true; workCtx.imageSmoothingQuality = 'high';

  try {
    var idxToCompact = {};
    var uniqueJpegs = [];
    for (var ui = 0; ui < timeline.uniqueIndices.length; ui++) {
      if (opts && opts.hold) await opts.hold();
      if (isCancelled && isCancelled()) return null;
      var srcIdx = timeline.uniqueIndices[ui];
      var bmp = await gifFrameSource(framesObj.frames[srcIdx]);
      gifMp4DrawIntoCanvas(bmp, workCanvas, workCtx, outW, outH);
      if (bmp && bmp.close && !(typeof HTMLCanvasElement !== 'undefined' && bmp instanceof HTMLCanvasElement)) {
        try { bmp.close(); } catch (e) { }
      }
      gifMp4MaybeSharpen(workCanvas, framesObj.frames[srcIdx]);
      var jpgBlob = await new Promise(function (resolve) {
        if (typeof workCanvas.toBlob === 'function') {
          workCanvas.toBlob(function (b) { resolve(b); }, 'image/jpeg', 0.95);
        } else {
          resolve(null);
        }
      });
      if (!jpgBlob) return null;
      idxToCompact[srcIdx] = uniqueJpegs.length;
      uniqueJpegs.push(new Uint8Array(await jpgBlob.arrayBuffer()));
    }
    if (isCancelled && isCancelled()) return null;

    var schedule = timeline.steps.map(function (st) {
      return { idx: idxToCompact[st.srcIdx], delayMs: st.delayMs };
    });
    var res = await pbx.encodeGifMp4({
      frames: uniqueJpegs,
      schedule: schedule,
      width: outW,
      height: outH,
      repeats: repeatCount
    });
    if (!res || !res.ok || !res.bytes) return null;
    return new Blob([res.bytes], { type: 'video/mp4' });
  } finally {
    gifMp4ReleaseCanvas(workCanvas);
  }
}

// Tier 3: Real-time MediaRecorder MP4-only fallback (covers iOS 15.0–16.3 WKWebView / Safari
// without WebCodecs). Strictly checks video/mp4 H.264 — never falls back to WebM.
async function gifMp4EncodeMediaRecorder(framesObj, timeline, outW, outH, repeatCount, opts) {
  if (typeof MediaRecorder !== 'function' || typeof MediaRecorder.isTypeSupported !== 'function') return null;
  var mimes = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1.42001f', 'video/mp4'];
  var mime = '';
  for (var mi = 0; mi < mimes.length; mi++) {
    try { if (MediaRecorder.isTypeSupported(mimes[mi])) { mime = mimes[mi]; break; } } catch (e) { }
  }
  if (!mime) return null;

  var isCancelled = opts && typeof opts.isCancelled === 'function' ? opts.isCancelled : null;
  var canvas = document.createElement('canvas');
  canvas.width = outW; canvas.height = outH;
  if (typeof canvas.captureStream !== 'function') return null;
  var ctx = canvas.getContext('2d', gifMp4HasSharpen(framesObj) ? { willReadFrequently: true } : undefined);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';

  var cache = {};
  var stream = null, rec = null;
  try {
    // Pre-compose unique frames once BEFORE starting the real-time recorder so timing stays exact.
    for (var ui = 0; ui < timeline.uniqueIndices.length; ui++) {
      if (isCancelled && isCancelled()) return null;
      var srcIdx = timeline.uniqueIndices[ui];
      var bmp = await gifFrameSource(framesObj.frames[srcIdx]);
      gifMp4DrawIntoCanvas(bmp, canvas, ctx, outW, outH);
      if (bmp && bmp.close && !(typeof HTMLCanvasElement !== 'undefined' && bmp instanceof HTMLCanvasElement)) {
        try { bmp.close(); } catch (e) { }
      }
      gifMp4MaybeSharpen(canvas, framesObj.frames[srcIdx]);
      cache[srcIdx] = gifMp4CloneCanvas(canvas, outW, outH);
    }

    var bitrate = Math.max(1500000, Math.min(4000000, Math.round(outW * outH * 4.5)));
    stream = canvas.captureStream(24);
    var chunks = [];
    rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
    rec.ondataavailable = function (ev) { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };
    var stoppedP = new Promise(function (resolve, reject) {
      rec.onstop = function () { resolve(); };
      rec.onerror = function (ev) { reject((ev && ev.error) || new Error('MediaRecorder error')); };
    });

    // Draw frame 0 before starting so the first video frame is never blank.
    if (timeline.steps.length && cache[timeline.steps[0].srcIdx]) {
      ctx.drawImage(cache[timeline.steps[0].srcIdx], 0, 0, outW, outH);
    }
    rec.start();
    var startT = performance.now();
    var elapsedTarget = 0;
    for (var rep = 0; rep < repeatCount; rep++) {
      for (var i = 0; i < timeline.steps.length; i++) {
        if (isCancelled && isCancelled()) {
          try { rec.stop(); } catch (e) { }
          return null;
        }
        var st = timeline.steps[i];
        var frCanvas = cache[st.srcIdx];
        if (frCanvas) ctx.drawImage(frCanvas, 0, 0, outW, outH);
        elapsedTarget += st.delayMs;
        var waitMs = Math.max(0, Math.round(elapsedTarget - (performance.now() - startT)));
        if (waitMs > 0) await new Promise(function (r) { setTimeout(r, waitMs); });
      }
    }
    try { rec.stop(); } catch (e) { }
    await stoppedP;
    if (!chunks.length) return null;
    return new Blob(chunks, { type: 'video/mp4' });
  } finally {
    if (stream && typeof stream.getTracks === 'function') {
      stream.getTracks().forEach(function (tr) { try { tr.stop(); } catch (e) { } });
    }
    for (var k in cache) {
      if (Object.prototype.hasOwnProperty.call(cache, k)) gifMp4ReleaseCanvas(cache[k]);
    }
    gifMp4ReleaseCanvas(canvas);
  }
}

// Public entry point: mirrors encodeGif(framesObj, opts), returning a video/mp4 Blob,
// or null when cancelled / unsupported (caller falls back to encodeGif cleanly).
async function encodeMp4(framesObj, opts) {
  opts = opts || {};
  var timeline = gifMp4BuildTimeline(framesObj);
  if (!timeline || !timeline.steps.length) throw new Error('No frames to encode');

  // framesObj.video: a slideshow of stills built big on purpose (up to 1080p, see slideVideoDims in the booth page).
  // Low-RAM iPads get the same size as every other device (they used 640 px, which looked blurry); a motion GIF video follows the GIF (1200 px).
  var maxSide = opts.maxSide || (framesObj.video ? 1920 : 1200);
  var dims = gifMp4EvenDims(framesObj.width, framesObj.height, maxSide);
  var repeatCount = gifMp4ResolveRepeats(timeline.cycleMs, opts.repeats, !!framesObj.stills);

  // Tier 1: WebCodecs VideoEncoder + Mp4Muxer + Closed-GOP Cloning
  if (!opts._noWebCodecs) {
    try {
      var wcBlob = await gifMp4EncodeWebCodecs(framesObj, timeline, dims.width, dims.height, repeatCount, opts);
      if (opts.isCancelled && opts.isCancelled()) return null;
      if (wcBlob && wcBlob.size > 0) return wcBlob;
    } catch (wcErr) {
      console.warn('WebCodecs MP4 encode failed, trying fallback:', wcErr);
    }
  }

  // Tier 2: Desktop bundled FFmpeg IPC
  if (!opts._noDesktopFfmpeg) {
    try {
      var ffBlob = await gifMp4EncodeDesktopFfmpeg(framesObj, timeline, dims.width, dims.height, repeatCount, opts);
      if (opts.isCancelled && opts.isCancelled()) return null;
      if (ffBlob && ffBlob.size > 0) return ffBlob;
    } catch (ffErr) {
      console.warn('Desktop FFmpeg MP4 encode failed, trying fallback:', ffErr);
    }
  }

  // Tier 3: MediaRecorder MP4-only fallback (iOS 15.0-16.3 / Safari without WebCodecs)
  if (!opts._noMediaRecorder) {
    try {
      var mrBlob = await gifMp4EncodeMediaRecorder(framesObj, timeline, dims.width, dims.height, repeatCount, opts);
      if (opts.isCancelled && opts.isCancelled()) return null;
      if (mrBlob && mrBlob.size > 0) return mrBlob;
    } catch (mrErr) {
      console.warn('MediaRecorder MP4 encode failed:', mrErr);
    }
  }

  return null;
}
