// ---- Video guestbook microphone: noise removal, voice level, microphone volume ----
// Off: the microphone as it is. Standard: the browser's own noise removal (how the guestbook always worked). Strong: RNNoise, a small speech
// model, on top of it: it keeps the voice and takes out music, air-con and crowd. It runs on this device, nothing is sent anywhere.
// If any part cannot start, the plain microphone is recorded instead: a message is never lost to a setting.
// RNNoise: BSD-3, Jean-Marc Valin / Xiph.Org. Build: @jitsi/rnnoise-wasm 0.2.1, Apache-2.0 (rnnoise-wasm.js, licence text in docs/third-party).
// This file is pasted into the middle of the booth script: `var` and function declarations on purpose (see protected/src/bridge).
var GB_NOISE_MODES = ['off', 'std', 'strong'];

function gbMicConstraints(p, deviceId) {
  var c = { noiseSuppression: p.noise !== 'off', autoGainControl: p.level !== false, echoCancellation: p.noise !== 'off' };
  if (deviceId) c.deviceId = { exact: deviceId };
  return c;
}

// Runs in the audio thread. RNNoise takes 480 samples (10 ms at 48 kHz) at a time; the browser hands over 128.
function gbDenoiseWorklet() {
  class PbDenoise extends AudioWorkletProcessor {
    constructor(o) {
      super();
      this.inBuf = new Float32Array(480); this.inN = 0;
      this.out = new Float32Array(1920); this.r = 0; this.w = 0; this.have = 0;
      this.on = false; this.stopped = false;
      this.port.onmessage = (e) => { if (e.data === 'stop') this.free(); };
      try {
        var mem = null;
        var inst = new WebAssembly.Instance(new WebAssembly.Module(o.processorOptions.wasm), {
          a: {
            a: (n) => { try { mem.grow(Math.max(1, (n - mem.buffer.byteLength + 65535) >>> 16)); return 1; } catch (e) { return 0; } },
            b: (d, s, n) => { new Uint8Array(mem.buffer).copyWithin(d, s, s + n); }
          }
        });
        this.x = inst.exports; mem = this.mem = this.x.c;
        this.x.d();
        this.st = this.x.f(0); this.ptr = this.x.g(480 * 4);
        this.on = !!(this.st && this.ptr);
      } catch (e) { this.on = false; }
      this.port.postMessage(this.on ? 'ready' : 'failed');
    }
    free() { if (this.on) { try { this.x.h(this.st); this.x.i(this.ptr); } catch (e) { } } this.on = false; this.stopped = true; }
    frame() {
      var i, buf = this.inBuf;
      if (this.on) {
        var f = new Float32Array(this.mem.buffer, this.ptr, 480);
        for (i = 0; i < 480; i++) f[i] = buf[i] * 32768;
        this.x.j(this.st, this.ptr, this.ptr);
        if (f.buffer !== this.mem.buffer) f = new Float32Array(this.mem.buffer, this.ptr, 480);
        for (i = 0; i < 480; i++) buf[i] = f[i] / 32768;
      }
      for (i = 0; i < 480; i++) { this.out[this.w] = buf[i]; this.w = (this.w + 1) % 1920; }
      this.have += 480;
    }
    process(inputs, outputs) {
      if (this.stopped) return false;
      var ch = inputs[0], o = outputs[0][0], n = o.length, i, k;
      for (i = 0; i < n; i++) {
        var v = 0;
        if (ch && ch.length) { for (k = 0; k < ch.length; k++) v += ch[k][i]; v /= ch.length; }
        this.inBuf[this.inN++] = v;
        if (this.inN === 480) { this.inN = 0; this.frame(); }
      }
      if (this.have >= n) { for (i = 0; i < n; i++) { o[i] = this.out[this.r]; this.r = (this.r + 1) % 1920; } this.have -= n; }
      return true;
    }
  }
  registerProcessor('pb-denoise', PbDenoise);
}

function gbB64Bytes(b64) { var s = atob(b64), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }

// raw microphone stream -> { stream (what to record), meter() 0..1, setGain(pct), strong (is the speech model running), close() }.
// null when nothing has to be done to the sound (record the raw stream) or when it could not be set up.
async function gbAudioChain(raw, p, wantMeter) {
  var strong = p.noise === 'strong', gainPct = p.mic || 100;
  if (!strong && gainPct === 100 && !wantMeter) return null;
  var AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || !raw || !raw.getAudioTracks().length) return null;
  var ctx = null, url = '';
  try {
    try { ctx = new AC({ sampleRate: 48000, latencyHint: 'balanced' }); } catch (e) { ctx = new AC(); }
    var src = ctx.createMediaStreamSource(raw), last = src, den = null;
    if (p.noise !== 'off') {               // rumble (air-con, a bumped table) is below any voice
      var hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 80; last.connect(hp); last = hp;
    }
    if (strong && ctx.audioWorklet && ctx.sampleRate === 48000 && typeof PB_RNNOISE_B64 === 'string') {
      try {
        url = URL.createObjectURL(new Blob(['(' + gbDenoiseWorklet.toString() + ')();'], { type: 'text/javascript' }));
        await ctx.audioWorklet.addModule(url);
        den = new AudioWorkletNode(ctx, 'pb-denoise', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { wasm: gbB64Bytes(PB_RNNOISE_B64) } });
        var ready = await Promise.race([new Promise(function (r) { den.port.onmessage = function (e) { r(e.data === 'ready'); }; }), new Promise(function (r) { setTimeout(function () { r(false); }, 3000); })]);
        if (ready) { last.connect(den); last = den; } else den = null;
      } catch (e) { console.warn('Guestbook: strong noise removal is not available here', e); den = null; }
    }
    var gain = ctx.createGain(); gain.gain.value = gainPct / 100; last.connect(gain);
    var lim = ctx.createDynamicsCompressor();       // a shout or a raised microphone volume must not crackle
    lim.threshold.value = -6; lim.knee.value = 4; lim.ratio.value = 16; lim.attack.value = .003; lim.release.value = .2; gain.connect(lim);
    var an = ctx.createAnalyser(); an.fftSize = 1024; lim.connect(an);
    var dest = ctx.createMediaStreamDestination(); lim.connect(dest);
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise(function (r) { setTimeout(r, 1500); })]);
    if (ctx.state !== 'running') throw new Error('sound engine did not start');
    var buf = new Float32Array(an.fftSize);
    return {
      stream: dest.stream, strong: !!den,
      running: function () { return ctx.state === 'running'; },
      setGain: function (pct) { gain.gain.value = pct / 100; },
      meter: function () { an.getFloatTimeDomainData(buf); var s = 0; for (var i = 0; i < buf.length; i++) s += buf[i] * buf[i]; return Math.min(1, Math.sqrt(s / buf.length) * 5); },
      close: function () { try { if (den) den.port.postMessage('stop'); } catch (e) { } try { dest.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { } try { ctx.close(); } catch (e) { } }
    };
  } catch (e) {
    console.warn('Guestbook: the sound settings could not be used, recording the plain microphone', e);
    try { if (ctx) ctx.close(); } catch (e2) { }
    return null;
  } finally { if (url) URL.revokeObjectURL(url); }
}
