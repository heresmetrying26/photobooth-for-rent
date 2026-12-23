#!/usr/bin/env node
// Simulates guests spinning one after another on the iPhone 360 app (ios/photobooth4u/SpinArmViewController.swift)
// and reports which guests end up with a saved video.
//
// Client report (2026-12-13, iPhone 360 booth, offline, iPad Sharing Station): "Meron din instances na hindi nassave
// un mga videos pag tuloy tuloy ung mga kuha sa 360" (some videos are not saved when 360 shots are back-to-back).
//
// The phone's decisions (when a spin starts or stops a recording, the pause after each video, the render queue, the
// Quick Share screen, closing the screen) are ported line by line from the Swift file, and the timing numbers are read
// from it, so a change there changes this model too. The camera, renderer and arm are stand-ins with stated timings.
//
// 2026-12-13 result on the old code: back-to-back guests lost (the phone ignored spins for up to ~7.5 s after each
// saved file, a Quick Share screen blocked spins, a desk Start right after a Stop was ignored or left the camera
// recording, and closing the screen lost queued clips). The fix in the same file is what this models now.
//
//   node scripts/simulate-360-back-to-back.mjs          all scenarios; exit 1 if a guest the fix covers is not saved
//   node scripts/simulate-360-back-to-back.mjs --trace  also print each phone event

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SWIFT = path.join(root, 'ios/photobooth4u/SpinArmViewController.swift');
const SRC = fs.readFileSync(SWIFT, 'utf8');
const TRACE = process.argv.includes('--trace');


// ---------- Numbers and rules taken from the Swift file ----------
function num(re, what) {
  const m = SRC.match(re);
  if (!m) throw new Error(`Model out of date: could not find ${what} in SpinArmViewController.swift`);
  return parseFloat(m[1]);
}
const C = {
  motionDt: num(/deviceMotionUpdateInterval = ([\d.]+)/, 'motion sample interval'),
  keep: num(/smoothedDps = smoothedDps \* ([\d.]+) \+ rawDps \* [\d.]+/, 'motion smoothing'),
  take: num(/smoothedDps = smoothedDps \* [\d.]+ \+ rawDps \* ([\d.]+)/, 'motion smoothing'),
  startHold: num(/now - \(aboveThresholdSince \?\? now\) >= ([\d.]+)/, 'start hold time'),
  startReset: num(/smoothedDps < startThresholdDps \* ([\d.]+)/, 'start reset factor'),
  followMin: num(/guard elapsed >= ([\d.]+) else \{ return \}/, 'follow-mode minimum length'),
  belowStop: num(/now - \(belowStopSince \?\? now\) >= ([\d.]+)/, 'still time before tail'),
  tailBump: num(/smoothedDps >= stopThresholdDps \+ ([\d.]+)\)/, 'tail restart margin'),
  coolStill: num(/elapsed >= armConfig\.cooldownSec && stillElapsed >= ([\d.]+)\)/, 'cooldown stillness'),
  coolMaxExtra: num(/elapsed >= armConfig\.cooldownSec \+ ([\d.]+) \{/, 'cooldown upper limit'),
  cooldownSec: num(/var cooldownSec: Double = ([\d.]+)/, 'cooldownSec'),
  tailSec: num(/var tailSec: Double = ([\d.]+)/, 'tailSec'),
  maxSec: num(/var maxSec: Double = ([\d.]+)/, 'maxSec'),
  fixedSec: num(/var fixedSec: Double = ([\d.]+)/, 'fixedSec'),
  startThr: num(/var startThresholdDps: Double = ([\d.]+)/, 'start threshold'),
  stopThr: num(/var stopThresholdDps: Double = ([\d.]+)/, 'stop threshold'),
  queueCap: num(/skipQuickSharePopup && bgRenderQueue\.count < (\d+)/, 'queue cap'),
  exitFallback: num(/asyncAfter\(deadline: \.now\(\) \+ (\d+), execute: work\)/, 'exit safety timer'),
  trimStart: num(/opts\.trimStartSec = ([\d.]+)/, 'render trim'),
  maxSource: num(/opts\.maxSourceSec = ([\d.]+)/, 'render max length'),
};
// The model runs with Final Video Length on Auto. With a length chosen, planRecordingLength() makes a shorter fixed time longer.
// The rules the model copies. If one of these lines changes, the model must be re-checked.
// (Rules up to 2026-12-13 modelled the old pause: the next spin waited 4 s + 1.2 s of stillness after each saved file.
// That model is kept in git history; it reproduced the client's lost videos.)
const count = (re) => (SRC.match(new RegExp(re.source, 'g')) || []).length;
const RULES = [
  ['a spin or Start may begin a recording from idle, cooldown or an on-screen render', /guard phase == \.idle \|\| phase == \.cooldown \|\| phase == \.rendering else \{ return \}/],
  ['a Start pressed while the camera finishes the last file is remembered, a spin is not', /if movieOutput\.isRecording \{[\s\S]{0,260}if reason != "motion" \{\s*pendingStartReason = reason/],
  ['the idle tick waits for the camera, not for Quick Share', () => /guard isThresholdCalibrated,[^\n]*!movieOutput\.isRecording, !exitAfterSave else/.test(SRC) && !/guard isThresholdCalibrated,[^\n]*isQuickSharePresented/.test(SRC)],
  ['cooldown lets the next spin start', /case \.cooldown:\s*handleCooldownMotionTick\(now: now\)\s*if phase == \.cooldown \{ handleNextSpinTick\(now: now\) \}/],
  ['an on-screen render lets the next spin start', /case \.rendering:\s*handleNextSpinTick\(now: now\)/],
  ['the next spin needs the camera free, the arm slowed once since the stop, and the minimum gap', /armConfig\.trigger == "arm", !movieOutput\.isRecording, !exitAfterSave,\s*armSlowedSinceStop, now - lastStopAt >= Self\.minGapAfterStopSec else/],
  ['the arm counts as slowed once it drops under the start reset level', /private func handleNextSpinTick\(now: CFTimeInterval\) \{\s*if smoothedDps < startThresholdDps \* 0\.85 \{ armSlowedSinceStop = true \}/],
  ['stop sets cooldown at once and notes when and how fast the arm was', /recordingStopRequested = true\s*phase = \.cooldown\s*cooldownStartedAt = CACurrentMediaTime\(\)\s*lastStopAt = cooldownStartedAt\s*armSlowedSinceStop = smoothedDps < startThresholdDps \* 0\.85[\s\S]{0,400}self\.movieOutput\.stopRecording\(\)/],
  ['start checks the camera on the camera queue, after phase is already .recording', /phase = \.recording[\s\S]{0,700}guard self\.session\.isRunning, !self\.movieOutput\.isRecording else/],
  ['a camera-not-ready reply only touches its own recording', /self\.phase == \.recording, self\.currentRecordingURL == outURL else \{ return \}/],
  ['only the clip being recorded may change the phase when its file finishes', /private func noteRecordingFileFinished\(_ url: URL\) \{\s*guard url == currentRecordingURL else \{ return \}\s*currentRecordingURL = nil\s*guard phase == \.recording else \{ return \}/],
  ['a finished file starts a remembered Start first, then renders', /guard let self = self else \{ return \}\s*self\.noteRecordingFileFinished\(outputFileURL\)\s*\/\/[^\n]*\n\s*self\.startPendingRecordingIfNeeded\(\)\s*if self\.isStandaloneMode \{\s*self\.renderAndSaveStandaloneClip/],
  ['a remembered Start is retried on each motion sample', /healRecordingStateIfNeeded\(\)\s*if pendingStartReason != nil \{ startPendingRecordingIfNeeded\(\) \}/],
  ['a clip finishing while the next guest records renders in the background without touching the phase', /let nextGuestRecording = phase == \.recording \|\| movieOutput\.isRecording\s*if \(skipQuickSharePopup && bgRenderQueue\.count < \d+\) \|\| isBgRendering \|\| nextGuestRecording \{\s*bgRenderQueue\.append\(\(rawURL, opts\)\)\s*publishPendingVideos\(\)\s*(\/\/[^\n]*\s*)*updateUIState\(\)\s*processNextBgRenderIfNeeded\(\)\s*return/],
  ['Quick Share mode renders on screen (phase .rendering)', /phase = \.rendering\s*renderProgress = 0\.0/],
  ['a new recording moves the on-screen render to the background and closes Quick Share', /if phase == \.rendering \{ moveOnScreenRenderToBackground\(\) \}\s*closeQuickShareForNextSpin\(\)/],
  ['a moved render finishes as a background render', /if self\.onScreenRenderMovedToBackground \{[\s\S]{0,200}self\.isBgRendering = false\s*self\.finishRenderedStandaloneClip\([^)]*isBackground: true\)\s*self\.processNextBgRenderIfNeeded\(\)/],
  ['a render finishing after the screen closed is still saved (both render paths)', () => count(/guard let self = self else \{\s*(\/\/[^\n]*\s*)?SpinArmViewController\.saveRenderWithoutScreen\(/) === 2],
  ['Quick Share Done never cancels a recording', /if self\.phase != \.recording \{ self\.phase = \.idle \}/],
  ['the desk Start also works during an on-screen render', /if phase == \.idle \|\| phase == \.cooldown \|\| phase == \.rendering \{\s*if phase == \.cooldown \{ phase = \.idle \}\s*beginRecording\(reason: "desk"\)/],
  ['the camera is never left recording unseen', /guard phase != \.recording, phase != \.calibrating, !recordingStopRequested, currentRecordingURL != nil, movieOutput\.isRecording else \{ return \}/],
  ['closing waits for renders, with a safety timer', /if phase == \.rendering \|\| isBgRendering \|\| !bgRenderQueue\.isEmpty \|\| movieOutput\.isRecording(?: \|\| goproBusy)? \{\s*requestExitAfterSave\(\)/],
  ['closing keeps unrendered clips on disk for the next open', /bgRenderQueue\.removeAll\(\)\s*publishPendingVideos\(\)\s*let done = onDismiss/],
  ['a clip finishing after the screen closed stays in its pending folder', /Screen already closed: a standalone raw clip stays[^\n]*\n\s*guard let self = self else \{ return \}/],
  ['standalone raw clips have their own pending folder', /let dir = isStandaloneMode \? standalonePendingDirectory\(\) : pendingDirectory\(\)/],
  ['the phone applies its own stop delay (Normal or Quick) in standalone mode', /armConfig\.fixedSec = saFixedSec\s*armConfig\.tailSec = saTailSec/],
  ['the stop delay is only ever Normal or Quick', /saTailSec = ud\.double\(forKey: Keys\.saTailSec\) == [\d.]+ \? [\d.]+ : [\d.]+/],
  ['leftover clips are skipped while recording, queued or rendering', /url != currentRecordingURL\s*&& !Self\.rawClipsInFlight\.contains\(url\.path\)\s*&& !bgRenderQueue\.contains/],
];
const ruleMisses = RULES.filter(([, r]) => !(typeof r === 'function' ? r() : r.test(SRC))).map(([d]) => d);
if (ruleMisses.length) {
  console.error('Model out of date. These rules were not found in SpinArmViewController.swift:\n - ' + ruleMisses.join('\n - '));
  process.exit(2);
}
C.quickTail = num(/saTailSec = saTailSeg\.selectedSegmentIndex == 1 \? ([\d.]+) :/, 'quick stop delay');
C.minGap = num(/minGapAfterStopSec: CFTimeInterval = ([\d.]+)/, 'minimum gap after a stop');
C.leftoverDelay = num(/asyncAfter\(deadline: \.now\(\) \+ ([\d.]+)\) \{ \[weak self\] in self\?\.queueLeftoverStandaloneClips\(\) \}/, 'leftover clip delay');
if (count(/now - \(aboveThresholdSince \?\? now\) >= 0\.32/) !== 2) { console.error('Model out of date: idle and next-spin start holds differ'); process.exit(2); }

// ---------- Stand-in timings (not from the code) ----------
const DEF = {
  skipQuickShare: true,          // "Send straight to Sharing Station" (off by default in the app)
  trigger: 'arm',                // 'arm' (motion) | 'desk'
  stopMode: 'follow',            // 'follow' | 'fixed'
  spinDps: 72,                   // about one turn every 5 s
  renderSecPerClipSec: 1.5,      // effects render: 1.5 s of work per second of clip (assumed)
  renderFixedSec: 2.0,
  finalizeSec: 0.35,             // camera finishing the .mov after stop (assumed)
  captureStartSec: 0.15,         // first frame after startRecording (assumed)
  camLagSec: 0.01,
  mainHopSec: 0.004,
  saveCopySec: 0.25,             // saveVideoFile copies the mp4 on the main thread (assumed)
  popupSec: 20,                  // Quick Share screen open until Done (assumed)
  hiccupAtFinishSec: 0,          // main thread busy when the file finishes (Monte Carlo only)
  seed: 7,
};

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

class Sim {
  constructor(opts, segments, actions = []) {
    this.o = { ...DEF, ...opts };
    this.cfg = { cooldownSec: C.cooldownSec, tailSec: this.o.tailSec ?? C.tailSec, maxSec: C.maxSec, fixedSec: this.o.fixedSec ?? C.fixedSec };
    this.rand = rng(this.o.seed);
    this.q = []; this.seq = 0; this.t = 0; this.mainBusyUntil = 0; this.camFreeAt = 0;
    // phone state (names follow the Swift file)
    this.screen = 1; this.alive = true; this.sessionRunning = true;
    this.smoothed = 0; this.inFlight = new Set();          // rawClipsInFlight is static: it outlives a screen
    this.resetScreenState();
    this.movie = { isRecording: false, cur: null };
    this.clips = []; this.saved = []; this.timeline = [{ t: 0, phase: 'idle' }]; this.notes = []; this.stuckSince = null;
    this.healed = 0; this.pendingUsed = 0; this.closedAt = [];
    // arm
    this.segments = []; let t = 0; this.guests = [];
    for (const s of segments) {
      this.segments.push({ from: t, to: t + s.dur, dps: s.dps });
      if (s.guest) this.guests.push({ n: this.guests.length + 1, from: t, to: t + s.dur });
      t += s.dur;
    }
    this.armEnd = t;
    for (const a of actions) this.push(a.t, () => this.action(a), 'main');
    this.push(0, () => this.gyroTick(), 'gyro');
  }
  resetScreenState() {
    this.phase = 'idle'; this.aboveSince = null; this.recordingStartedAt = 0;
    this.belowStopSince = null; this.tailStartAt = null; this.cooldownStartedAt = 0; this.stillSince = null;
    this.bgQueue = []; this.isBgRendering = false; this.quickShare = null; this.exitAfterSave = false;
    this.lastStopAt = -Infinity; this.armSlowed = true; this.pending = null; this.currentRec = null;
    this.stopRequested = false; this.moved = false;
  }
  live(scr) { return this.alive && this.screen === scr; }
  log(msg) { if (TRACE) console.log(`   ${this.t.toFixed(2).padStart(7)}s  ${msg}`); }
  note(msg) { this.notes.push({ t: this.t, msg }); this.log('!! ' + msg); }
  push(t, fn, kind = 'bg', seq = this.seq++) {
    const ev = { t, seq, fn, kind };
    let lo = 0, hi = this.q.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; const e = this.q[mid]; if (e.t < t || (e.t === t && e.seq < seq)) lo = mid + 1; else hi = mid; }
    this.q.splice(lo, 0, ev);
  }
  main(delay, fn) { this.push(this.t + delay, fn, 'main'); }
  camQueue(fn) { const t = Math.max(this.t + this.o.camLagSec, this.camFreeAt); this.camFreeAt = t; this.push(t, fn, 'cam'); }
  run(until) {
    while (this.q.length) {
      const ev = this.q.shift();
      if (ev.t > until) break;
      if (ev.kind === 'main' && ev.t < this.mainBusyUntil) { this.push(this.mainBusyUntil, ev.fn, 'main', ev.seq); continue; }
      this.t = ev.t; ev.fn();
    }
    this.t = until;
    return this;
  }
  setPhase(p, why) {
    if (p === this.phase) return;
    this.phase = p; this.timeline.push({ t: this.t, phase: p }); this.log(`phase -> ${p}${why ? ' (' + why + ')' : ''}`);
  }
  // The camera is recording, the phone is not in "recording" and has not asked it to stop: only the recording tick
  // (phase .recording) or a Stop can end it. Checked after the phone's own repair step on every motion sample.
  checkStuck() {
    if (this.stuckSince != null || !this.movie.isRecording || !this.movie.cur || this.movie.cur.to != null) return;
    if (this.phase === 'recording' || this.stopRequested || this.movie.cur.scr !== this.screen) return;
    this.stuckSince = this.t;
    this.note(`camera is recording clip #${this.movie.cur.id} but the phone shows "${this.phase}": nothing will ever stop it`);
  }
  phaseAt(t) { let p = 'idle'; for (const e of this.timeline) { if (e.t <= t) p = e.phase; else break; } return p; }

  // ---------- arm (stand-in) ----------
  armLevel(t) {
    let prev = 0;
    for (const s of this.segments) {
      if (t < s.to) { const r = Math.min(1, (t - s.from) / 0.5); return prev + (s.dps - prev) * r; }
      prev = s.dps;
    }
    return 0;
  }
  gyroTick() {
    if (this.t > this.armEnd + 400) return;
    const lvl = this.armLevel(this.t);
    const raw = Math.max(0, lvl + (this.rand() - 0.5) * (lvl > 5 ? 10 : 1.6));
    this.main(this.o.mainHopSec, () => this.onMotionSample(raw));
    this.push(this.t + C.motionDt, () => this.gyroTick(), 'gyro');
  }

  // ---------- ported from SpinArmViewController.swift ----------
  onMotionSample(raw) {
    if (!this.alive) return;
    this.smoothed = this.smoothed * C.keep + raw * C.take;
    const now = this.t;
    this.heal();
    if (this.pending != null) this.startPending();
    this.checkStuck();
    if (this.phase === 'idle') this.idleTick(now);
    else if (this.phase === 'recording') this.recordingTick(now);
    else if (this.phase === 'cooldown') { this.cooldownTick(now); if (this.phase === 'cooldown') this.nextSpinTick(now); }
    else if (this.phase === 'rendering') this.nextSpinTick(now);
  }
  holdThenStart(now) {
    if (this.smoothed >= C.startThr) {
      if (this.aboveSince == null) this.aboveSince = now;
      else if (now - this.aboveSince >= C.startHold) { this.aboveSince = null; this.beginRecording('motion'); }
    } else if (this.smoothed < C.startThr * C.startReset) this.aboveSince = null;
  }
  idleTick(now) {
    if (this.o.trigger !== 'arm' || this.movie.isRecording || this.exitAfterSave) { this.aboveSince = null; return; }
    this.holdThenStart(now);
  }
  nextSpinTick(now) {
    if (this.smoothed < C.startThr * C.startReset) this.armSlowed = true;
    if (this.o.trigger !== 'arm' || this.movie.isRecording || this.exitAfterSave || !this.armSlowed || now - this.lastStopAt < C.minGap) {
      this.aboveSince = null; return;
    }
    this.holdThenStart(now);
  }
  heal() {
    if (this.phase === 'recording' || this.stopRequested || this.currentRec == null || !this.movie.isRecording) return;
    if (this.phase === 'rendering') this.moveToBackground();
    this.healed++;
    this.note(`repair: camera was recording while the phone showed "${this.phase}", handed back to the recording tick`);
    this.setPhase('recording', 'repair'); this.belowStopSince = null; this.tailStartAt = null;
  }
  recordingTick(now) {
    const elapsed = now - this.recordingStartedAt;
    if (elapsed >= this.cfg.maxSec) { this.stopRecording('max'); return; }
    if (this.o.stopMode === 'fixed') { if (elapsed >= this.cfg.fixedSec) this.stopRecording('fixed'); return; }
    if (elapsed < C.followMin) return;
    if (this.smoothed < C.stopThr) {
      if (this.belowStopSince == null) this.belowStopSince = now;
      else if (now - this.belowStopSince >= C.belowStop) {
        if (this.tailStartAt == null) this.tailStartAt = now;
        else if (now - this.tailStartAt >= this.cfg.tailSec) this.stopRecording('armStopped');
      }
    } else if (this.smoothed >= C.startThr || (this.tailStartAt != null && this.smoothed >= C.stopThr + C.tailBump)) {
      this.belowStopSince = null; this.tailStartAt = null;
    } else if (this.tailStartAt == null) this.belowStopSince = null;
  }
  cooldownTick(now) {
    if (this.smoothed < C.stopThr) { if (this.stillSince == null) this.stillSince = now; } else this.stillSince = null;
    const elapsed = now - this.cooldownStartedAt;
    const still = this.stillSince == null ? 0 : now - this.stillSince;
    if ((elapsed >= this.cfg.cooldownSec && still >= C.coolStill) || elapsed >= this.cfg.cooldownSec + C.coolMaxExtra) {
      this.setPhase('idle', 'cooldown over'); this.stillSince = null;
    }
  }
  beginRecording(reason) {
    if (!(this.phase === 'idle' || this.phase === 'cooldown' || this.phase === 'rendering')) return;
    if (this.exitAfterSave) return;
    if (this.movie.isRecording) {
      if (reason !== 'motion') { this.pending = reason; this.log('toast "Starting the next video…" (Start remembered)'); }
      return;
    }
    if (this.phase === 'rendering') this.moveToBackground();
    this.closeQuickShare();
    this.setPhase('recording', 'start: ' + reason);
    const token = {}; const scr = this.screen;
    this.pending = null; this.currentRec = token; this.stopRequested = false;
    this.recordingStartedAt = this.t; this.belowStopSince = null; this.tailStartAt = null; this.aboveSince = null;
    this.camQueue(() => {
      if (!this.sessionRunning || this.movie.isRecording) {
        this.main(this.o.mainHopSec, () => {
          if (!this.live(scr) || this.phase !== 'recording' || this.currentRec !== token) return;
          this.currentRec = null;
          this.setPhase('idle', 'camera not ready');
          this.note('toast "Camera not ready yet — try again." (this spin is not recorded)');
          this.notReady = (this.notReady || 0) + 1;
        });
        return;
      }
      const clip = { id: this.clips.length + 1, from: this.t + this.o.captureStartSec, to: null, fate: 'recording', token, scr };
      this.clips.push(clip); this.movie.isRecording = true; this.movie.cur = clip;
      this.log(`camera records clip #${clip.id}`);
    });
  }
  stopRecording(reason) {
    if (this.phase !== 'recording') return;
    this.setPhase('cooldown', 'stop: ' + reason);
    this.cooldownStartedAt = this.t; this.stopRequested = true;
    this.lastStopAt = this.t; this.armSlowed = this.smoothed < C.startThr * C.startReset; this.stillSince = null;
    this.camQueue(() => { if (this.movie.isRecording) this.movieStop(); });
  }
  movieStop() {
    const clip = this.movie.cur; if (!clip || clip.to != null) return;
    clip.to = this.t; this.log(`camera stops clip #${clip.id} (${(clip.to - clip.from).toFixed(1)} s)`);
    this.push(this.t + this.o.finalizeSec, () => {
      this.movie.isRecording = false; this.movie.cur = null;
      if (this.o.hiccupAtFinishSec > 0) this.mainBusyUntil = Math.max(this.mainBusyUntil, this.t + this.o.hiccupAtFinishSec);
      this.main(this.o.mainHopSec, () => this.didFinishRecording(clip));
    }, 'cam');
  }
  didFinishRecording(clip) {
    const scr = clip.scr;
    if (clip.to - clip.from <= 0.1) {
      clip.fate = 'too short, deleted';
      if (this.live(scr)) { this.noteFinished(clip); this.startPending(); this.finishExit(); }
      return;
    }
    if (!this.live(scr)) { clip.fate = 'kept'; this.log(`clip #${clip.id} finished after the screen closed: raw kept for the next open`); return; }
    this.noteFinished(clip);
    this.startPending();
    this.renderAndSave(clip);
  }
  noteFinished(clip) {
    if (clip.token !== this.currentRec) return;
    this.currentRec = null;
    if (this.phase !== 'recording') return;
    this.setPhase('cooldown', 'camera ended the clip'); this.cooldownStartedAt = this.t;
    this.lastStopAt = this.t; this.armSlowed = this.smoothed < C.startThr * C.startReset; this.stillSince = null;
  }
  startPending() {
    if (this.pending == null || this.movie.isRecording) return;
    const r = this.pending; this.pending = null; this.pendingUsed++;
    this.beginRecording(r);
  }
  renderAndSave(clip) {
    const nextGuestRecording = this.phase === 'recording' || this.movie.isRecording;
    if ((this.o.skipQuickShare && this.bgQueue.length < C.queueCap) || this.isBgRendering || nextGuestRecording) {
      this.bgQueue.push(clip); clip.fate = 'queued'; this.log(`clip #${clip.id} queued for background render`);
      this.processNextBg();
      return;
    }
    this.setPhase('rendering', `clip #${clip.id} renders on screen`);
    this.moved = false; clip.fate = 'rendering'; this.inFlight.add(clip);
    this.render(clip, false);
  }
  moveToBackground() {
    if (this.phase !== 'rendering' || this.moved) return;
    this.moved = true; this.isBgRendering = true; this.log('on-screen render moves to the background');
  }
  closeQuickShare() {
    if (!this.quickShare) return;
    this.quickShare.to = this.t; this.quickShare.closedBySpin = true; this.quickShare = null;
    this.log('Quick Share screen closes for the next guest');
  }
  processNextBg() {
    if (this.isBgRendering || !this.bgQueue.length) {
      if (!this.isBgRendering && !this.bgQueue.length && this.exitAfterSave) this.finishExit();
      return;
    }
    const clip = this.bgQueue.shift(); this.isBgRendering = true; clip.fate = 'rendering'; this.inFlight.add(clip);
    this.render(clip, true);
  }
  render(clip, bg) {
    const scr = this.screen;
    const len = Math.min(clip.to - clip.from - C.trimStart, C.maxSource);
    const dur = this.o.renderFixedSec + this.o.renderSecPerClipSec * Math.max(0, len);
    this.log(`render clip #${clip.id} (${bg ? 'background' : 'on screen'}, ${dur.toFixed(0)} s)`);
    this.push(this.t + dur, () => this.main(this.o.mainHopSec, () => {
      if (!this.live(scr)) { this.saveWithoutScreen(clip); return; }
      if (bg) { this.isBgRendering = false; this.finishRendered(clip, true); this.processNextBg(); }
      else if (this.moved) { this.moved = false; this.isBgRendering = false; this.finishRendered(clip, true); this.processNextBg(); }
      else this.finishRendered(clip, false);
    }), 'render');
  }
  markSaved(clip) {
    this.inFlight.delete(clip);
    this.mainBusyUntil = Math.max(this.mainBusyUntil, this.t + this.o.saveCopySec);
    clip.fate = 'saved'; clip.readyAt = this.t + this.o.saveCopySec;
    const from = clip.from + C.trimStart; clip.content = [from, Math.min(clip.to, from + C.maxSource)];
    this.saved.push(clip);
  }
  saveWithoutScreen(clip) {
    this.markSaved(clip); clip.screenless = true;
    this.log(`clip #${clip.id} saved to the Sharing Station after its screen closed`);
  }
  finishRendered(clip, bg) {
    this.markSaved(clip); this.log(`clip #${clip.id} saved to the Sharing Station`);
    if (!bg) { this.setPhase('cooldown', 'on-screen render done'); this.cooldownStartedAt = this.t; this.stillSince = null; }
    if (this.exitAfterSave && !this.isBgRendering && !this.bgQueue.length) { this.finishExit(); return; }
    if (this.o.skipQuickShare || bg) return;
    const qs = { from: this.t, to: Infinity }; this.quickShare = qs; (this.qsOpen ||= []).push(qs);
    this.log('Quick Share screen opens');
    const scr = this.screen;
    this.push(this.t + this.o.popupSec, () => this.main(0, () => {
      if (!this.live(scr) || qs.closedBySpin) return;      // closed for the next guest: onDone was cleared
      qs.to = this.t; this.quickShare = null;
      if (this.phase !== 'recording') this.setPhase('idle', 'Quick Share Done');
    }), 'ui');
  }
  deskCommand(cmd) {
    if (cmd === 'start' && (this.phase === 'idle' || this.phase === 'cooldown' || this.phase === 'rendering')) {
      if (this.phase === 'cooldown') this.setPhase('idle');
      this.beginRecording('desk');
    }
    if (cmd === 'stop') { this.pending = null; if (this.phase === 'recording') this.stopRecording('desk'); }
  }
  didTapClose() {
    if (!this.alive || this.exitAfterSave) return;
    if (this.phase === 'recording') { this.requestExit(); this.stopRecording('exit'); return; }
    if (this.phase === 'rendering' || this.isBgRendering || this.bgQueue.length || this.movie.isRecording) { this.requestExit(); return; }
    this.dismiss();
  }
  requestExit() {
    if (this.exitAfterSave) return;
    this.exitAfterSave = true; this.note('operator closes the 360 screen: "Saving your 360 clip before closing…"');
    const scr = this.screen;
    this.push(this.t + C.exitFallback, () => this.main(0, () => { if (this.live(scr)) this.finishExit(); }), 'ui');
  }
  finishExit() { if (!this.exitAfterSave) return; this.exitAfterSave = false; this.dismiss(); }
  dismiss() {
    if (!this.alive) return;
    this.alive = false; this.closedAt.push(this.t); this.note('360 screen closed');
    for (const c of this.bgQueue) c.fate = 'kept';
    this.bgQueue = []; this.quickShare = null;
    this.camQueue(() => { if (this.movie.isRecording) this.movieStop(); this.sessionRunning = false; });
  }
  reopen() {
    if (this.alive) return;
    this.screen++; this.alive = true; this.resetScreenState(); this.setPhase('idle', 'screen opened');
    this.note('360 screen opened again');
    this.push(this.t + 1, () => this.camQueue(() => { this.sessionRunning = true; }), 'cam');
    const scr = this.screen;
    this.push(this.t + C.leftoverDelay, () => this.main(0, () => this.queueLeftovers(scr)), 'ui');
  }
  queueLeftovers(scr) {
    if (!this.live(scr)) return;
    const left = this.clips.filter(c => c.fate === 'kept' && !this.inFlight.has(c) && !this.bgQueue.includes(c) && c.token !== this.currentRec);
    if (!left.length) return;
    for (const c of left) { c.fate = 'queued'; c.fromEarlier = true; this.bgQueue.push(c); }
    this.note(`toast "Finishing ${left.length} 360 video${left.length === 1 ? '' : 's'} from earlier…"`);
    this.processNextBg();
  }
  action(a) {
    if (a.do === 'desk') this.deskCommand(a.cmd);
    if (a.do === 'close') this.didTapClose();
    if (a.do === 'open') this.reopen();
  }

  // ---------- results ----------
  report() {
    const rows = [];
    for (const g of this.guests) {
      const len = g.to - g.from;
      let best = null, bestCov = 0;
      for (const c of this.saved) {
        const ov = Math.max(0, Math.min(g.to, c.content[1]) - Math.max(g.from, c.content[0]));
        if (ov / len > bestCov) { bestCov = ov / len; best = c; }
      }
      let status, why = '';
      const sharedWith = best ? this.guests.filter(o => o !== g && Math.max(0, Math.min(o.to, best.content[1]) - Math.max(o.from, best.content[0])) / (o.to - o.from) > 0.3).map(o => o.n) : [];
      if (bestCov >= 0.8) {
        status = 'saved';
        why = `on the station ${Math.max(0, best.readyAt - g.to).toFixed(0)} s after the spin ended`;
        if (best.fromEarlier) why += ' (rendered when the 360 screen was opened again)';
        else if (best.screenless) why += ' (render finished after the screen closed)';
        if (sharedWith.length) why += `; same video as guest ${sharedWith.join(', ')}`;
      } else {
        status = bestCov > 0.2 ? 'PART ONLY' : 'NOT SAVED';
        why = this.missReason(g, best, bestCov);
      }
      rows.push({ guest: g.n, spin: `${g.from.toFixed(0)}-${g.to.toFixed(0)} s`, status, why, cov: bestCov });
    }
    return rows;
  }
  missReason(g, best, cov) {
    const mine = this.clips.filter(c => c.fate !== 'saved' && c.to != null && Math.min(g.to, c.to) - Math.max(g.from, c.from) > 0.5 * (g.to - g.from));
    if (mine.length && mine[0].fate === 'kept') return `recorded as clip #${mine[0].id}; raw clip kept on the phone, it renders when the 360 screen is opened again`;
    if (mine.length) return `clip #${mine[0].id}: ${mine[0].fate}`;
    if (this.stuckSince != null && g.from >= this.stuckSince) return `camera stuck recording since ${this.stuckSince.toFixed(1)} s, the app looks ready but starts nothing`;
    const at = g.from + 0.6;
    if (!this.alive && this.closedAt.length && at > this.closedAt[this.closedAt.length - 1]) return '360 screen was closed';
    const p = this.phaseAt(at);
    const late = this.clips.find(c => c.fate === 'saved' && c.from > g.from && c.from < g.to);
    const lateNote = late ? ` (recording only began ${(late.from - g.from).toFixed(1)} s into the spin)` : '';
    if (p === 'recording' && best) return `joined the previous guest's video (clip #${best.id}): the arm did not stop long enough for the phone to end it`;
    if (p === 'cooldown') return `phone was in its after-video pause${lateNote}`;
    if (p === 'rendering') return `previous video was still rendering on screen${lateNote}`;
    return `phase was "${p}"${lateNote}`;
  }
}

// ---------- scenarios ----------
function guests(n, spin, gap, gapDps = 0, lead = 2) {
  const s = [{ dur: lead, dps: 0 }];
  for (let i = 0; i < n; i++) { s.push({ dur: spin, dps: DEF.spinDps, guest: true }); s.push({ dur: gap, dps: gapDps }); }
  s.push({ dur: 5, dps: 0 });
  return s;
}
function printScenario(title, setup, sim) {
  console.log(`\n=== ${title}`);
  console.log(`    ${setup}`);
  const rows = sim.report();
  for (const r of rows) console.log(`    guest ${String(r.guest).padStart(2)}  spin ${r.spin.padEnd(10)} ${r.status.padEnd(10)} ${r.why}`);
  const extra = sim.clips.filter(c => c.fate === 'saved' && !rows.some(r => r.status === 'saved'));
  const junk = sim.saved.filter(c => !sim.guests.some(g => Math.min(g.to, c.content[1]) - Math.max(g.from, c.content[0]) > 0.5));
  const ok = rows.filter(r => r.status === 'saved').length;
  console.log(`    -> ${ok} of ${rows.length} guests have their video` + (junk.length ? `; ${junk.length} extra short video(s) of the arm slowing down` : '') + (sim.notReady ? `; ${sim.notReady} "Camera not ready" toast(s)` : ''));
  return { ok, total: rows.length };
}

console.log('360 back-to-back simulation, iPhone 360 app (rules read from ios/photobooth4u/SpinArmViewController.swift)');
console.log(`Phone rules: start after ${C.startHold} s above ${C.startThr}°/s; follow-stop after ${C.belowStop} s below ${C.stopThr}°/s + ${C.tailSec} s tail (min ${C.followMin} s); ` +
  `after-video pause ${C.cooldownSec} s + arm still ${C.coolStill} s (max ${C.cooldownSec + C.coolMaxExtra} s); max clip ${C.maxSec} s.`);
console.log(`Stand-in timings: arm ${DEF.spinDps}°/s, render ${DEF.renderFixedSec} s + ${DEF.renderSecPerClipSec} s per clip second, camera file finish ${DEF.finalizeSec} s, Quick Share open ${DEF.popupSec} s.`);
const END = s => s.reduce((a, x) => a + x.dur, 0) + 200;

// One custom run with a step-by-step trace: --gap=7 [--spin=12] [--guests=3] [--fixed=10] [--quickshare]
const argv = Object.fromEntries(process.argv.slice(2).filter(x => x.startsWith('--') && x.includes('=')).map(x => x.slice(2).split('=')));
if (argv.gap) {
  const n = +(argv.guests || 3), spin = +(argv.spin || 12), gap = +argv.gap;
  const o = { skipQuickShare: !process.argv.includes('--quickshare') };
  if (argv.fixed) Object.assign(o, { stopMode: 'fixed', fixedSec: +argv.fixed });
  const seg = guests(n, spin, gap);
  printScenario(`Custom: ${n} guests, ${spin} s spins, ${gap} s still between guests`, JSON.stringify(o), new Sim(o, seg).run(END(seg)));
  process.exit(0);
}
const must = [];   // scenarios the fix must get fully right
function expectAll(name, r) { must.push({ name, ...r }); return r; }
{
  const seg = guests(8, 12, 8);
  expectAll('A', printScenario('A. Control: Sharing Station mode, arm stands still 8 s between guests',
    'Send straight to Sharing Station ON, stop = follow the arm, 8 guests x 12 s spins', new Sim({}, seg).run(END(seg))));
}
{
  const seg = guests(8, 12, 4);
  expectAll('B', printScenario('B. Back-to-back: same, but the next guest spins 4 s after the arm stops',
    'Send straight to Sharing Station ON, stop = follow the arm, 8 guests x 12 s spins, 4 s gaps', new Sim({}, seg).run(END(seg))));
}
{
  const seg = guests(8, 12, 2);
  printScenario('C. Very quick turnover: 2 s between guests (shorter than the follow-the-arm stop needs)',
    'Send straight to Sharing Station ON, follow the arm, 2 s gaps', new Sim({}, seg).run(END(seg)));
}
{
  const seg = guests(8, 12, 4, 18);
  printScenario('D. Arm never fully stops (keeps turning slowly, 18°/s, between guests)',
    'Send straight to Sharing Station ON, follow the arm, 4 s slow turning between guests', new Sim({}, seg).run(END(seg)));
}
{
  const seg = guests(8, 10, 4);
  expectAll('E', printScenario('E. Fixed-length videos (10 s), 4 s gaps',
    'Send straight to Sharing Station ON, stop = fixed 10 s', new Sim({ stopMode: 'fixed', fixedSec: 10 }, seg).run(END(seg))));
}
{
  const seg = guests(6, 12, 8);
  expectAll('F', printScenario('F. Quick Share screen mode (app default): QR screen after every video, Done after 20 s',
    'Send straight to Sharing Station OFF, follow the arm, 8 s gaps', new Sim({ skipQuickShare: false }, seg).run(END(seg))));
}
{
  const seg = guests(6, 12, 4);
  expectAll('F2', printScenario('F2. Quick Share screen mode, back-to-back (4 s gaps): next guest spins during the render or the QR screen',
    'Send straight to Sharing Station OFF, follow the arm, 4 s gaps', new Sim({ skipQuickShare: false }, seg).run(END(seg))));
}
{
  const seg = guests(5, 12, 8);
  const lastEnd = 2 + 5 * 20;
  const close = lastEnd - 8 + 3;
  expectAll('G', printScenario('G. Closing the 360 screen right after the last guest (renders still waiting), opened again 2 min later',
    'Sharing Station mode, slower render (3 s per clip second), Close tapped 3 s after the last spin, screen reopened at +120 s',
    new Sim({ renderSecPerClipSec: 3 }, seg, [{ t: close, do: 'close' }, { t: close + 120, do: 'open' }]).run(END(seg) + 200)));
  printScenario('G2. Same, but the 360 screen is not opened again',
    'Clips still waiting stay on the phone until the 360 screen is next opened',
    new Sim({ renderSecPerClipSec: 3 }, seg, [{ t: close, do: 'close' }]).run(END(seg) + 200));
}
{
  // H. Desk / manual Start pressed right after the previous video stops, phone busy for a moment.
  const N = 3000;
  console.log('\n=== H. Desk / manual trigger: Start pressed 0.05-1.55 s after the previous Stop (3000 runs each)');
  console.log('    camera file finish 0.2-1.0 s (assumed range)');
  for (const hicMax of [0, 0.4]) {
    const r = rng(99); const out = { recorded: 0, remembered: 0, ignored: 0, notReady: 0, stuck: 0, healed: 0 };
    for (let i = 0; i < N; i++) {
      const press = 0.05 + r() * 1.5, fin = 0.2 + r() * 0.8, hic = r() * hicMax;
      const seg = [{ dur: 2, dps: 0 }, { dur: 12, dps: 72, guest: true }, { dur: 0.3, dps: 0 }, { dur: 12, dps: 72, guest: true }, { dur: 8, dps: 0 }];
      const tStop = 2 + 12; const tStart = tStop + press;
      const sim = new Sim({ trigger: 'desk', finalizeSec: fin, hiccupAtFinishSec: hic, seed: i },
        seg, [{ t: 2.2, do: 'desk', cmd: 'start' }, { t: tStop, do: 'desk', cmd: 'stop' }, { t: tStart, do: 'desk', cmd: 'start' }, { t: tStart + 12, do: 'desk', cmd: 'stop' }]);
      sim.run(120);
      const g2 = sim.report()[1];
      if (sim.healed) out.healed++;
      if (g2.status === 'saved') { out.recorded++; if (sim.pendingUsed) out.remembered++; }
      else if (sim.stuckSince != null) out.stuck++;
      else if (sim.notReady) out.notReady++;
      else out.ignored++;
    }
    const pc = k => `${(100 * out[k] / N).toFixed(1)}%`.padStart(6);
    console.log(`    phone busy for ${hicMax ? '0-' + hicMax + ' s' : 'no time'} when the file finishes:`);
    console.log(`      next guest recorded                       ${pc('recorded')}  (Start remembered until the camera was free in ${pc('remembered').trim()} of runs)`);
    console.log(`      Start ignored, no message (camera busy)   ${pc('ignored')}`);
    console.log(`      "Camera not ready yet" message            ${pc('notReady')}`);
    console.log(`      camera stuck recording, all later lost    ${pc('stuck')}`);
    if (out.healed) console.log(`      runs where the repair step had to act     ${pc('healed')}`);
    must.push({ name: `H (busy 0-${hicMax} s)`, ok: out.recorded, total: N });
  }
}
{
  console.log('\n=== I. How long must the arm stand still between guests? (8 guests)');
  for (const [label, o, spin] of [['follow the arm', {}, 12], ['fixed 10 s', { stopMode: 'fixed', fixedSec: 10 }, 10], ['Quick Share on', { skipQuickShare: false }, 12]]) {
    const line = [];
    for (let gap = 2; gap <= 9; gap += 0.5) {
      const seg = guests(8, spin, gap);
      const rows = new Sim(o, seg).run(END(seg)).report();
      const ok = rows.filter(x => x.status === 'saved').length;
      line.push(`${gap}s:${ok}`);
      if (gap >= 3) must.push({ name: `I ${label} ${gap}s`, ok, total: 8 });
    }
    console.log(`    ${label.padEnd(15)} saved of 8 by gap -> ${line.join('  ')}`);
  }
}
{
  console.log(`\n=== J. Stop delay "Quick (${C.quickTail} s)" instead of "Normal (${C.tailSec} s)", follow the arm, 8 guests`);
  const own = rows => rows.filter(r => r.status === 'saved' && !r.why.includes('same video')).length;
  for (const [label, o] of [['Normal', {}], ['Quick', { tailSec: C.quickTail }]]) {
    const line = [];
    for (const gap of [1.5, 2, 2.5, 3]) {
      const seg = guests(8, 12, gap);
      const ok = own(new Sim(o, seg).run(END(seg)).report());
      line.push(`${gap}s:${ok}`);
      if (label === 'Quick' && gap >= 2) must.push({ name: `J quick ${gap}s`, ok, total: 8 });
    }
    let pause = 0;   // the longest mid-spin stop that still leaves one guest with one video
    for (let p = 0.25; p <= 5; p += 0.25) {
      const seg = [{ dur: 2, dps: 0 }, { dur: 6, dps: DEF.spinDps, guest: true }, { dur: p, dps: 0 }, { dur: 6, dps: DEF.spinDps }, { dur: 8, dps: 0 }];
      if (new Sim(o, seg).run(END(seg)).saved.length !== 1) break;
      pause = p;
    }
    console.log(`    ${label.padEnd(7)} own video of 8, by gap -> ${line.join('  ')}   |  one guest may pause mid-spin up to ${pause} s`);
  }
}
const failed = must.filter(m => m.ok !== m.total);
console.log(`\nCovered by the fix (gaps of 3 s or more): ${must.length - failed.length} of ${must.length} checks have every guest saved` +
  (failed.length ? `. NOT all saved: ${failed.map(f => `${f.name} (${f.ok}/${f.total})`).join(', ')}` : '.'));
console.log('Not modelled: phone storage, the phone getting hot, iOS closing the app mid-render (its raw clip stays and renders on the next open), or a failed render.');
process.exit(failed.length ? 1 : 0);
