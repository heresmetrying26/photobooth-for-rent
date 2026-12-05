// Comprehensive verification of the dslrBooth-style lively virtual host voice countdown:
// 1. Top-level var/function hygiene & full cross-platform wiring (booth.html, tablet-bridge, guest-bridge, Android, iOS)
// 2. Every phrase in VOICE_HOST_LINES fits its target duration window (zero dead or clipped phrases)
// 3. Shot-aware & timer-aware planning invariants across 1..6 shots, 2s..30s, EN/FIL, lively/hype/classic
// 4. Zero overlap / zero double-"in" invariant & standalone Setup sample greetings
// 5. Local-first smart voice ranking & anti-repeat variety
// 6. Live end-to-end simulation of the REAL built protected/booth.html script (Setup UI, persistence,
//    voiceTest cancellation, real runCountdown utterance timeline across 3s/4s/5s/7s/10s/15s, and mid-session cancel)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const voiceSrc = readFileSync(join(ROOT, 'protected', 'src', 'sound', 'voice-host.js'), 'utf8');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const bridgeSrc = readFileSync(join(ROOT, 'protected', 'src', 'bridge', 'tablet-bridge.js'), 'utf8');
const guestSrc = readFileSync(join(ROOT, 'desktop', 'lib', 'guest-bridge.mjs'), 'utf8');
const androidVoiceSrc = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'VoiceBridge.kt'), 'utf8');
const iosVoiceSrc = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'VoiceBridge.swift'), 'utf8');
const iosVcSrc = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'ViewController.swift'), 'utf8');

let bad = 0;
const fail = (m) => { bad++; console.error('FAIL:', m); };
const ok = (m) => console.log('PASS:', m);

// 1. Top-level var hygiene (part file included in middle of booth script)
voiceSrc.split(/\r?\n/).forEach((line, i) => {
  if (/^(const|let|class)\s/.test(line)) {
    fail('voice-host.js:' + (i + 1) + ' uses top-level ' + line.split(/\s/)[0] + ' (must use var)');
  }
});
ok('protected/src/sound/voice-host.js uses top-level var/function declarations only');

// 2. Built protected/booth.html & all platform bridges carry complete wiring
for (const token of ['id="fxVStyle"', 'Lively host', 'Party hype', 'voiceHostPlanShot', 'voiceHostSampleGreet', 'voiceBetween', 'voiceDone', 'voiceSampleGreet', 'voiceTestClear']) {
  if (!built.includes(token)) fail('protected/booth.html missing expected token: ' + token);
}
if (!bridgeSrc.includes('rate: rate, pitch: pitch')) fail('tablet-bridge.js missing rate/pitch payload');
if (!guestSrc.includes('nat.speakStyled') || !guestSrc.includes('u.pitch = pitch')) fail('guest-bridge.mjs missing styled rate/pitch support');
if (!androidVoiceSrc.includes('fun speakStyled(') || !androidVoiceSrc.includes('engine.setPitch(')) fail('Android VoiceBridge.kt missing speakStyled / setPitch');
if (!iosVoiceSrc.includes('rate.isFinite') || !iosVoiceSrc.includes('pitch.isFinite')) fail('iOS VoiceBridge.swift missing finite guards');
if (!iosVcSrc.includes('speakStyled:')) fail('iOS ViewController.swift missing speakStyled bridge');
ok('Built booth.html, tablet-bridge, guest-bridge, Android VoiceBridge.kt, and iOS VoiceBridge.swift verified');

// 3. Load voice-host.js in a clean VM context
const ctx = vm.createContext({ Math, Array, Number, String, RegExp });
vm.runInContext(voiceSrc, ctx, { filename: 'voice-host.js' });

// 4. Verify EVERY phrase in VOICE_HOST_LINES fits its tier duration limit (zero dead/clipped phrases)
{
  const L = ctx.VOICE_HOST_LINES, est = ctx.voiceHostEstimateMs, pr = ctx.voiceHostProsody;
  const vars = (s) => s.replace(/\{shot\}/g, '2').replace(/\{total\}/g, '4').replace(/\{left\}/g, '2').replace(/\{sec\}/g, '10');
  const limits = { snap: 780, quick: 1280, med: 1780, full: 2780, longIntro: 2150, extIntro: 4800 };
  let over = 0;
  for (const lang of ['en', 'fil']) {
    for (const st of ['lively', 'hype']) {
      const b = L[lang][st], rate = pr(st, 'intro').rate;
      for (const grp of Object.keys(limits)) {
        for (const role of Object.keys(b[grp] || {})) {
          for (const t of b[grp][role]) {
            const e = est(vars(t), rate);
            if (e > limits[grp]) { over++; fail(`Oversized phrase (${e}ms > ${limits[grp]}ms) in ${lang}/${st} ${grp}/${role}: "${t}"`); }
          }
        }
      }
      // Standalone sample greetings must never end on a dangling "in" / "sa"
      for (const s of b.sample || []) {
        if (/\b(in|sa)\s*$/i.test(s)) fail(`Sample greeting ends abruptly on "${s}" (${lang}/${st})`);
      }
    }
  }
  if (!over) ok('Every phrase in VOICE_HOST_LINES fits its target duration window with zero dead/clipped lines');
}

// 5. Verify shot roles across 1..6 shots and retakes
const roleChecks = [
  [[0, 1, false], 'solo'],
  [[0, 2, false], 'first'],
  [[1, 2, false], 'last'],
  [[0, 3, false], 'first'],
  [[1, 3, false], 'middle'],
  [[2, 3, false], 'last'],
  [[0, 4, false], 'first'],
  [[1, 4, false], 'middle'],       // Shot 2 of 4 MUST be 'middle' ("Another one!"), NOT 'halfway'
  [[2, 4, false], 'penultimate'],  // Shot 3 of 4 = 2 left
  [[3, 4, false], 'last'],
  [[0, 6, false], 'first'],
  [[1, 6, false], 'middle'],
  [[2, 6, false], 'middle'],
  [[3, 6, false], 'halfway'],      // Shot 4 of 6 = 3 done, 3 left
  [[4, 6, false], 'penultimate'],
  [[5, 6, false], 'last'],
  [[2, 4, true], 'retake']
];
for (const [[idx, tot, ret], want] of roleChecks) {
  const got = vm.runInContext(`voiceHostShotRole(${idx}, ${tot}, ${ret})`, ctx);
  if (got !== want) fail(`voiceHostShotRole(${idx}, ${tot}, ${ret}) = ${got}, expected ${want}`);
}
ok('Shot role mapping verified across 1..6 shots (incl. Shot 2 of 4 -> middle) and retakes');

// 6. Verify timer-aware planning & zero-overlap invariants across 2..30s, 1..6 shots, EN/FIL, lively/hype/classic
for (const lang of ['en', 'fil']) {
  for (const style of ['lively', 'hype', 'classic']) {
    for (const totalShots of [1, 2, 3, 4, 6]) {
      for (const totalSec of [2, 3, 3.5, 4, 4.5, 5, 5.5, 6, 7, 8, 10, 15, 20, 30]) {
        for (let idx = 0; idx < totalShots; idx++) {
          const plan = vm.runInContext(
            `voiceHostPlanShot({ index: ${idx}, totalShots: ${totalShots}, totalSec: ${totalSec}, retake: false, lang: '${lang}', style: '${style}', countMode: '3' })`,
            ctx
          );
          if (!plan || !plan.smile || !plan.smile.text) {
            fail(`Missing smile cue for ${lang}/${style} shots=${totalShots} idx=${idx} sec=${totalSec}`);
            continue;
          }
          for (const part of [plan.intro, plan.mid, plan.preThree, plan.smile]) {
            if (part && /\{[a-z]+\}/i.test(part.text)) {
              fail(`Unresolved placeholder in "${part.text}" (${lang}/${style} sec=${totalSec})`);
            }
          }
          if (style === 'classic') {
            if (totalSec < 5 && plan.intro) fail(`Classic should not speak intro under 5s`);
            if (totalSec >= 5 && !plan.intro) fail(`Classic should speak intro at ${totalSec}s`);
            if (plan.preThree || plan.mid) fail(`Classic should not schedule preThree/mid`);
            continue;
          }
          const t3 = Math.max(0, totalSec * 1000 - 3150);
          if (totalSec <= 3.5) {
            if (plan.intro || plan.preThree || plan.mid) fail(`Short ${totalSec}s timer must not collide with 3-2-1 (${lang}/${style})`);
          } else if (totalSec <= 6.5) {
            if (!plan.intro || !plan.intro.text) fail(`Expected intro at ${totalSec}s (${lang}/${style})`);
            if (plan.preThree) fail(`Unexpected preThree at ${totalSec}s (${lang}/${style})`);
            if (plan.intro) {
              const est = ctx.voiceHostEstimateMs(plan.intro.text, plan.intro.prosody.rate);
              if (plan.intro.delayMs + est > t3) {
                fail(`Intro clips into "Three!" at ${totalSec}s (${lang}/${style}): delay=${plan.intro.delayMs} + est=${est} > t3=${t3} ("${plan.intro.text}")`);
              }
            }
          } else {
            if (!plan.intro || !plan.intro.text) fail(`Expected Beat 1 intro at ${totalSec}s (${lang}/${style})`);
            if (!plan.preThree || !plan.preThree.text) fail(`Expected Beat 2 preThree at ${totalSec}s (${lang}/${style})`);
            if (plan.intro && plan.preThree) {
              // Beat 1 must NEVER end in "in" or "sa" when followed by preThree (no double-"in"!)
              if (/\b(in|sa)\s*$/i.test(plan.intro.text)) {
                fail(`Double-"in" bug at ${totalSec}s (${lang}/${style}): "${plan.intro.text}" + "${plan.preThree.text}"`);
              }
              const est1 = ctx.voiceHostEstimateMs(plan.intro.text, plan.intro.prosody.rate);
              const beat2Start = totalSec * 1000 - plan.preThree.atLeftMs;
              if (est1 > beat2Start) {
                fail(`Beat 1 clips into Beat 2 at ${totalSec}s (${lang}/${style}): est1=${est1} > beat2Start=${beat2Start} ("${plan.intro.text}")`);
              }
              const est2 = ctx.voiceHostEstimateMs(plan.preThree.text, plan.preThree.prosody.rate);
              if (beat2Start + est2 > t3) {
                fail(`Beat 2 clips into "Three!" at ${totalSec}s (${lang}/${style}): beat2End=${beat2Start + est2} > t3=${t3}`);
              }
            }
            if (totalSec >= 10 && plan.intro && !plan.intro.text.includes(String(Math.round(totalSec)))) {
              fail(`Extended ${totalSec}s intro should mention seconds ("${plan.intro.text}")`);
            }
            if (totalSec >= 15 && !plan.mid) fail(`Expected mid nudge for ${totalSec}s timer (${lang}/${style})`);
            if (plan.mid && plan.preThree && plan.mid.atLeftMs <= plan.preThree.atLeftMs + 2000) fail(`mid cue too close to preThree at ${totalSec}s`);
          }
        }
      }
    }
  }
}
ok('Zero-clipping & zero-double-"in" timing invariants verified across all 2s..30s, 1..6 shots, EN/FIL, lively/hype/classic');

// 7. countMode = 'all', between-shot handoffs, wrap-up, and sample greetings
const allPlan = vm.runInContext(`voiceHostPlanShot({ index: 1, totalShots: 4, totalSec: 8, lang: 'en', style: 'lively', countMode: 'all' })`, ctx);
if (allPlan.intro || allPlan.preThree || allPlan.mid) fail('countMode=all must skip pre-3 dialogue');
if (!allPlan.smile || !allPlan.smile.text) fail('countMode=all must still return smile cue');
const bClassic = vm.runInContext(`voiceHostPlanBetween({ index: 0, totalShots: 4, nextTimerSec: 5, pauseMs: 4000, tapMode: false, lang: 'en', style: 'classic' })`, ctx);
if (bClassic !== null) fail('Classic mode should not speak between shots');
const bShortLast = vm.runInContext(`voiceHostPlanBetween({ index: 2, totalShots: 4, nextTimerSec: 3, pauseMs: 4000, tapMode: false, lang: 'en', style: 'lively' })`, ctx);
if (!bShortLast || !/last|final/i.test(bShortLast.text)) fail('Short-timer handoff before last shot should cue last shot');
const bTap = vm.runInContext(`voiceHostPlanBetween({ index: 0, totalShots: 4, nextTimerSec: 5, pauseMs: 0, tapMode: true, lang: 'en', style: 'lively' })`, ctx);
if (!bTap || !/tap/i.test(bTap.text)) fail('Tap mode between-shot prompt should mention tapping');
const bNormal = vm.runInContext(`voiceHostPlanBetween({ index: 0, totalShots: 4, nextTimerSec: 5, pauseMs: 4000, tapMode: false, lang: 'en', style: 'lively' })`, ctx);
if (!bNormal || !bNormal.text) fail('Expected punchy reaction between 5s shots');
const bTooShort = vm.runInContext(`voiceHostPlanBetween({ index: 0, totalShots: 4, nextTimerSec: 3, pauseMs: 850, tapMode: false, lang: 'en', style: 'lively' })`, ctx);
if (bTooShort !== null) fail('Very short remaining pause (850ms) must stay silent to avoid cutoff: ' + JSON.stringify(bTooShort));
for (const remMs of [1100, 1500, 2000, 2600, 3500]) {
  for (const nxtSec of [3, 5]) {
    const bFit = vm.runInContext(`voiceHostPlanBetween({ index: 0, totalShots: 4, nextTimerSec: ${nxtSec}, pauseMs: ${remMs}, tapMode: false, lang: 'en', style: 'lively' })`, ctx);
    if (bFit) {
      const bEst = ctx.voiceHostEstimateMs(bFit.text, bFit.prosody.rate);
      if (bEst > remMs - 240) fail(`Between-shot cue "${bFit.text}" (${bEst}ms) exceeds remaining pause budget (${remMs - 240}ms)`);
    }
  }
}
// Zero-pause back-to-back shot: minStartDelayMs shifts intro past previous Smile cue and still fits before Three!
const backToBack = ctx.voiceHostPlanShot({ index: 1, totalShots: 4, totalSec: 5, lang: 'en', style: 'lively', countMode: '3', minStartDelayMs: 300, tightAfter: true });
if (!backToBack.intro || backToBack.intro.delayMs < 300) fail('minStartDelayMs not respected on back-to-back shot: ' + JSON.stringify(backToBack.intro));
if (backToBack.intro && backToBack.intro.delayMs + ctx.voiceHostEstimateMs(backToBack.intro.text, backToBack.intro.prosody.rate) > 1850) {
  fail('Back-to-back delayed intro clipped into Three!: ' + JSON.stringify(backToBack.intro));
}
if (!['Smile!', 'Cheese!', 'Pose!'].includes(backToBack.smile.text)) {
  fail('tightAfter should pick ultra-short smileFast cue, got: ' + backToBack.smile.text);
}
const dLively = vm.runInContext(`voiceHostPlanDone({ totalShots: 4, skippedReview: false, lang: 'en', style: 'lively' })`, ctx);
if (!dLively || !dLively.text) fail('Expected session done cue for lively mode');
if (vm.runInContext(`voiceHostPlanDone({ totalShots: 4, skippedReview: false, lang: 'en', style: 'classic' })`, ctx) !== null) fail('Classic should return null for done');
for (const lang of ['en', 'fil']) for (const st of ['lively', 'hype', 'classic']) {
  const g = vm.runInContext(`voiceHostSampleGreet('${lang}', '${st}')`, ctx);
  if (!g || !g.text || /\b(in|sa)\s*$/i.test(g.text)) fail(`Invalid sample greeting for ${lang}/${st}: ${JSON.stringify(g)}`);
}
ok('Between-shot handoffs, countMode="all", session wrap-up, and standalone sample greetings verified');

// 8. Rising prosody & local-first voice ranking & anti-repeat
for (const style of ['lively', 'hype']) {
  const p3 = ctx.voiceHostProsody(style, 'num', 3);
  const p2 = ctx.voiceHostProsody(style, 'num', 2);
  const p1 = ctx.voiceHostProsody(style, 'num', 1);
  const ps = ctx.voiceHostProsody(style, 'smile');
  if (!(p3.pitch < p2.pitch && p2.pitch < p1.pitch)) fail(`${style} countdown pitch should rise 3 -> 2 -> 1`);
  if (p1.rate > 1.25 || p1.pitch > 1.35 || ps.pitch > 1.35) fail(`${style} prosody exceeded natural bounds`);
}
const pCl = ctx.voiceHostProsody('classic', 'num', 1);
if (pCl.rate !== 1 || pCl.pitch !== 1) fail('Classic prosody must stay flat 1.0/1.0');

// Local Zira must beat both local David AND online Aria (zero venue Wi-Fi latency!)
const winLocalPick = ctx.voiceHostPickBest([
  { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true },
  { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true },
  { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US', localService: false }
], '', 'en', 'lively');
if (!winLocalPick || !/Zira/i.test(winLocalPick.name)) fail('Local-first Windows ranking should pick Zira over David & network Aria, got: ' + (winLocalPick && winLocalPick.name));

// When ONLY network voices exist, Natural/Aria wins
const netOnlyPick = ctx.voiceHostPickBest([
  { name: 'Generic Network Voice', lang: 'en-GB', localService: false },
  { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US', localService: false }
], '', 'en', 'lively');
if (!netOnlyPick || !/Aria/i.test(netOnlyPick.name)) fail('Network-only ranking should pick Aria Natural, got: ' + (netOnlyPick && netOnlyPick.name));

// macOS: Samantha beats Albert/Bells
const macPick = ctx.voiceHostPickBest([
  { name: 'Albert', lang: 'en-US', localService: true },
  { name: 'Bells', lang: 'en-US', localService: true },
  { name: 'Samantha', lang: 'en-US', localService: true }
], '', 'en', 'lively');
if (!macPick || macPick.name !== 'Samantha') fail('macOS ranking should prefer Samantha over Albert/Bells');

// Manual choice ALWAYS wins (even online or David)
const manualPick = ctx.voiceHostPickBest([
  { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true },
  { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US', localService: false }
], 'Microsoft Aria Online (Natural) - English (United States)', 'en', 'lively');
if (!manualPick || !/Aria/i.test(manualPick.name)) fail('Manual voice override must always be respected');

let prev = '';
for (let k = 0; k < 20; k++) {
  const cur = ctx.voiceHostPick('test:anti', ['A', 'B', 'C', 'D']);
  if (cur === prev) { fail('voiceHostPick repeated back-to-back: ' + cur); break; }
  prev = cur;
}
ok('Rising prosody, local-first smart voice ranking, manual override, and anti-repeat verified');

// 9. END-TO-END SIMULATION OF THE REAL BUILT protected/booth.html SCRIPT!
{
  const scripts = [];
  const sre = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let sm;
  while ((sm = sre.exec(built))) {
    if (!/src\s*=/.test(sm[0].slice(0, sm[0].indexOf('>')))) scripts.push({ idx: scripts.length, code: sm[1] });
  }

  let nowMs = 10000;
  let nextTimerId = 1;
  const timers = new Map();
  const clearT = (id) => { timers.delete(id); };
  const setT = (fn, ms) => {
    const id = nextTimerId++;
    timers.set(id, { id, fn, at: nowMs + Math.max(0, Number(ms) || 0), interval: 0 });
    return id;
  };
  const setI = (fn, ms) => {
    const id = nextTimerId++;
    const step = Math.max(10, Number(ms) || 40);
    timers.set(id, { id, fn, at: nowMs + step, interval: step });
    return id;
  };
  const advanceMs = (delta) => {
    const target = nowMs + delta;
    let guard = 0;
    while (guard++ < 5000) {
      let earliest = null;
      for (const t of timers.values()) {
        if (t.at <= target && (!earliest || t.at < earliest.at)) earliest = t;
      }
      if (!earliest) break;
      nowMs = earliest.at;
      if (earliest.interval) earliest.at = nowMs + earliest.interval;
      else timers.delete(earliest.id);
      earliest.fn();
    }
    nowMs = target;
  };

  const makeEl = (tag = 'div', id = '', defaultParent = null) => {
    const attrs = {}, styleProps = {};
    const style = new Proxy({
      setProperty(k, v) { styleProps[k] = String(v); },
      getPropertyValue(k) { return styleProps[k] || ''; },
      removeProperty(k) { delete styleProps[k]; }
    }, { get: (t, p) => (p in t ? t[p] : (styleProps[p] || '')), set: (t, p, v) => { styleProps[p] = v; return true; } });
    const classList = {
      _set: new Set(),
      add(...a) { a.forEach((x) => this._set.add(x)); },
      remove(...a) { a.forEach((x) => this._set.delete(x)); },
      toggle(x, f) { if (f === undefined) { if (this._set.has(x)) { this._set.delete(x); return false; } this._set.add(x); return true; } if (f) this._set.add(x); else this._set.delete(x); return !!f; },
      contains(x) { return this._set.has(x); }
    };
    const ctx2d = new Proxy({}, {
      get: (t, p) => p === 'canvas' ? el : p === 'measureText' ? () => ({ width: 10 })
        : (p === 'getImageData' || p === 'createImageData') ? (a, b, c, d) => { const w = c || a || 1, h = d || b || 1; return { data: new Uint8ClampedArray(Math.max(4, w * h * 4)), width: w, height: h }; }
        : (p === 'createLinearGradient' || p === 'createRadialGradient') ? () => ({ addColorStop() {} }) : () => {}
    });
    const el = {
      tagName: tag.toUpperCase(), id, value: '', textContent: '', innerHTML: '', hidden: false, checked: false, disabled: false,
      width: 300, height: 150, clientWidth: 810, clientHeight: 1080, offsetWidth: 810, offsetHeight: 1080, offsetParent: defaultParent,
      scrollWidth: 810, scrollHeight: 1080, style, classList, dataset: {}, children: [], childNodes: [], options: [], files: [],
      parentNode: defaultParent, parentElement: defaultParent, nextSibling: null, nextElementSibling: null, previousSibling: null,
      previousElementSibling: null, firstChild: null, firstElementChild: null, lastChild: null,
      addEventListener(ev, fn) { (this._listeners = this._listeners || {})[ev] = (this._listeners[ev] || []).concat(fn); },
      removeEventListener(ev, fn) { if (this._listeners && this._listeners[ev]) this._listeners[ev] = this._listeners[ev].filter((f) => f !== fn); },
      dispatchEvent(e) { const list = (this._listeners && this._listeners[e && e.type]) || []; list.forEach((f) => f.call(this, e)); return true; },
      setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return attrs[k] ?? null; },
      removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
      appendChild(c) { if (c && typeof c === 'object') { c.parentNode = el; c.parentElement = el; this.children.push(c); if (c.tagName === 'OPTION') this.options.push(c); } return c; },
      append(...a) { a.forEach((c) => this.appendChild(c)); }, prepend(...a) { a.forEach((c) => this.appendChild(c)); },
      before() {}, after() {}, insertBefore(c) { return this.appendChild(c); }, insertAdjacentHTML() {}, insertAdjacentElement() {},
      removeChild(c) { return c; }, remove() {}, replaceWith() {}, replaceChildren() { this.children = []; this.options = []; },
      cloneNode() { return makeEl(tag, '', defaultParent); }, focus() {}, blur() {}, click() { this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} }); },
      select() {}, scrollIntoView() {}, closest() { return makeEl('div', '', defaultParent); }, matches() { return false; }, contains() { return false; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 810, bottom: 1080, width: 810, height: 1080 }; },
      getContext() { return ctx2d; }, toDataURL() { return 'data:image/png;base64,AA=='; }, toBlob(cb) { cb && cb(new Blob()); },
      play() { return Promise.resolve(); }, pause() {},
      querySelector() { return makeEl('div', '', defaultParent); }, querySelectorAll() { return []; }
    };
    return el;
  };

  const spoken = [];
  let cancelCount = 0;
  const mockVoices = [
    { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true },
    { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true },
    { name: 'Filipino Voice', lang: 'fil-PH', localService: true }
  ];
  class FakeUtt {
    constructor(text) { this.text = text; this.rate = 1; this.pitch = 1; this.volume = 1; this.voice = null; this.lang = ''; }
  }
  const mockSynth = {
    speaking: false, pending: false, paused: false,
    getVoices: () => mockVoices,
    addEventListener() {},
    cancel() { cancelCount++; this.speaking = false; },
    resume() { this.paused = false; },
    speak(u) {
      this.speaking = true;
      if (String(u.text || '').trim()) {
        spoken.push({ t: nowMs, text: u.text, rate: u.rate, pitch: u.pitch, vol: u.volume, voice: u.voice && u.voice.name });
      }
    }
  };

  const ls = {};
  const body = makeEl('body'); body.parentNode = body; body.parentElement = body;
  const byId = new Map();
  const getById = (id) => {
    if (!byId.has(id)) {
      const el = makeEl(id === 'fxVStyle' || id === 'fxVLang' || id === 'fxVCount' || id === 'fxVName' ? 'select' : 'div', id, body);
      if (id === 'fxVStyle') ['lively', 'hype', 'classic'].forEach((v) => { const o = makeEl('option', '', el); o.value = v; el.appendChild(o); });
      if (id === 'fxVLang') ['en', 'fil'].forEach((v) => { const o = makeEl('option', '', el); o.value = v; el.appendChild(o); });
      if (id === 'fxVCount') ['3', 'all'].forEach((v) => { const o = makeEl('option', '', el); o.value = v; el.appendChild(o); });
      byId.set(id, el);
    }
    return byId.get(id);
  };
  const doc = {
    documentElement: makeEl('html', '', body), body, head: makeEl('head', '', body),
    hidden: false, visibilityState: 'visible', readyState: 'complete', activeElement: body, cookie: '',
    fonts: { ready: Promise.resolve(), load: () => Promise.resolve([]), add() {} }, write() {},
    getElementById: getById, querySelector: () => makeEl('div', '', body), querySelectorAll: () => [],
    getElementsByTagName: () => [], getElementsByClassName: () => [],
    createElement: (t) => makeEl(t, '', body), createElementNS: (_ns, t) => makeEl(t, '', body),
    createDocumentFragment: () => makeEl('fragment', '', body), createTextNode: (t) => ({ textContent: t }),
    createComment: (t) => ({ textContent: t, parentNode: body }),
    addEventListener(ev, fn) { (this._listeners = this._listeners || {})[ev] = (this._listeners[ev] || []).concat(fn); },
    removeEventListener() {}, dispatchEvent() { return true; }, execCommand() { return false; }
  };
  const win = {
    document: doc,
    location: { protocol: 'http:', hostname: 'localhost', host: 'localhost:17321', port: '17321', origin: 'http://localhost:17321', pathname: '/booth', search: '', hash: '', href: 'http://localhost:17321/booth' },
    navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron/30', platform: 'Win32', maxTouchPoints: 0, hardwareConcurrency: 4, onLine: true, mediaDevices: { enumerateDevices: () => Promise.resolve([]), getUserMedia: () => Promise.reject(new Error('no')), addEventListener() {} }, sendBeacon: () => true, clipboard: { writeText: () => Promise.resolve() } },
    screen: { width: 1920, height: 1080 }, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
    localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; }, key: (i) => Object.keys(ls)[i] || null, get length() { return Object.keys(ls).length; } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    performance: { now: () => nowMs }, matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    getComputedStyle: () => new Proxy({}, { get: () => '' }),
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    setTimeout: setT, clearTimeout: clearT, setInterval: setI, clearInterval: clearT,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    fetch: () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}), text: () => Promise.resolve('') }),
    AbortController, URL, URLSearchParams, Blob, FileReader: class { readAsDataURL() {} },
    Event: class Event { constructor(t) { this.type = t; } }, CustomEvent: class CustomEvent { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    Image: class Image { set src(_) {} }, Audio: class Audio { play() { return Promise.resolve(); } },
    MutationObserver: class { observe() {} disconnect() {} }, ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} },
    speechSynthesis: mockSynth, SpeechSynthesisUtterance: FakeUtt,
    crypto: globalThis.crypto, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    __PB: { type: 'rental', gifOpt: true, retakeOpt: true, lockOpt: true, traditional: true, orientation: 'either', print: { enabled: true, sizes: ['4x6', '2x6'] } }
  };
  win.window = win; win.self = win; win.top = win; win.globalThis = win; doc.defaultView = win;
  const boothCtx = vm.createContext(win);
  for (const s of scripts) {
    let code = s.code;
    // Expose internal IIFE functions on our in-memory copy ONLY so the test drives the real booth functions directly
    if (code.includes('function runCountdown(') && code.includes('function cleanFx(')) {
      const idx = code.lastIndexOf('})();');
      if (idx > 0) {
        code = code.slice(0, idx) + '\nwindow.__testVoice = { cleanFx, applyFxSetup, voiceReady, voiceSmile, voiceDone, voiceRemainingMs, runCountdown, cancelSession, getFx: function(){ return fx; }, setSess: function(x){ sess = x; } };\n' + code.slice(idx);
      }
    }
    vm.runInContext(code, boothCtx, { filename: 'booth_e2e_' + s.idx + '.js' });
  }
  if (!win.__testVoice) fail('Could not hook booth main script IIFE for end-to-end voice test');

  // Clear boot timers (hfLoop, etc.) so our fake clock controls only voice/countdown timers cleanly
  timers.clear();
  spoken.length = 0;

  // Test A: Legacy setup without vStyle defaults to 'lively', and explicit 'hype' / 'classic' round-trip cleanly
  const legacyFx = win.__testVoice.cleanFx({ vOn: true, vLang: 'en', vCount: '3' });
  if (legacyFx.vStyle !== 'lively') fail('Legacy setup without vStyle should default to lively, got: ' + legacyFx.vStyle);
  win.__testVoice.applyFxSetup({ vOn: true, vLang: 'en', vCount: '3', vStyle: 'hype' });
  if (getById('fxVStyle').value !== 'hype') fail('applyFxSetup did not sync #fxVStyle to hype');
  if (!/Party hype/i.test(getById('fxVHint').textContent)) fail('#fxVHint did not update for Party hype: ' + getById('fxVHint').textContent);

  // Test B: Changing #fxVStyle clears any active voiceTest timers and speaks a complete standalone greeting using Zira (not David)
  getById('fxVTest').click();
  advanceMs(100); // fires Beat 1 of voiceTest, leaves 3, 2, 1, Smile timers pending
  const beforeSwitchCount = spoken.length;
  getById('fxVStyle').value = 'lively';
  getById('fxVStyle').dispatchEvent({ type: 'change', target: getById('fxVStyle') });
  advanceMs(6000); // if voiceTest timers leaked, we would see 4+ extra utterances!
  const afterSwitchSpoken = spoken.slice(beforeSwitchCount);
  if (afterSwitchSpoken.length !== 1) fail('Switching #fxVStyle during voiceTest leaked pending test timers: ' + JSON.stringify(afterSwitchSpoken));
  if (!afterSwitchSpoken[0] || !/Zira/i.test(afterSwitchSpoken[0].voice || '')) fail('Automatic voice should pick Microsoft Zira over David, got: ' + JSON.stringify(afterSwitchSpoken[0]));
  if (/\b(in|sa)\s*$/i.test(afterSwitchSpoken[0].text)) fail('Style toggle greeting ended abruptly: ' + afterSwitchSpoken[0].text);

  // Test C: Real runCountdown timeline on 5s (default) Shot 2 of 4 -> intro + Three + Two + One with rising pitch
  const runRealCountdown = (sec, idx, totalShots, retake) => {
    spoken.length = 0;
    const t0 = nowMs;
    win.__testVoice.setSess({ cancelled: false });
    const plan = win.__testVoice.voiceReady(idx, !!retake, sec, totalShots);
    win.__testVoice.runCountdown(sec, idx, 0, null, null, plan);
    advanceMs(sec * 1000 + 200);
    return spoken.map((x) => ({ dt: x.t - t0, text: x.text, rate: x.rate, pitch: x.pitch }));
  };

  const log5 = runRealCountdown(5, 1, 4, false);
  if (log5.length !== 4) fail('5s lively countdown should speak 4 utterances (intro, 3, 2, 1), got: ' + JSON.stringify(log5));
  else {
    if (log5[1].text !== 'Three' || log5[2].text !== 'Two' || log5[3].text !== 'One') fail('5s countdown numbers wrong: ' + JSON.stringify(log5));
    if (!(log5[1].pitch < log5[2].pitch && log5[2].pitch < log5[3].pitch)) fail('5s countdown pitch did not rise 3 -> 2 -> 1: ' + JSON.stringify(log5));
    if (log5[0].dt + ctx.voiceHostEstimateMs(log5[0].text, log5[0].rate) > log5[1].dt) {
      fail('5s real runCountdown intro collided with Three: ' + JSON.stringify(log5));
    }
  }

  // Test D: Real runCountdown on 7s -> Beat 1 + Beat 2 (preThree) + Three + Two + One (5 utterances, no double-"in")
  const log7 = runRealCountdown(7, 1, 4, false);
  if (log7.length !== 5) fail('7s lively countdown should speak 5 utterances (Beat 1, Beat 2, 3, 2, 1), got: ' + JSON.stringify(log7));
  else if (/\bin\s*$/i.test(log7[0].text)) fail('7s Beat 1 ended with "in" before Beat 2: ' + JSON.stringify(log7));

  // Test E: Real runCountdown on 15s -> Beat 1 (mentions "15") + Mid nudge + Beat 2 + Three + Two + One (6 utterances!)
  const log15 = runRealCountdown(15, 0, 4, false);
  if (log15.length !== 6) fail('15s lively countdown should speak 6 utterances (Beat 1, Mid, Beat 2, 3, 2, 1), got: ' + JSON.stringify(log15));
  else if (!log15[0].text.includes('15')) fail('15s Beat 1 should mention 15 seconds: ' + JSON.stringify(log15[0]));

  // Test F: Real runCountdown on 4s -> snap intro + Three + Two + One (4 utterances)
  const log4 = runRealCountdown(4, 3, 4, false);
  if (log4.length !== 4 || log4[1].text !== 'Three') fail('4s lively countdown should speak snap intro + 3, 2, 1, got: ' + JSON.stringify(log4));

  // Test G: Real runCountdown on 3s -> Three + Two + One only (3 utterances, zero collision)
  const log3 = runRealCountdown(3, 0, 4, false);
  if (log3.length !== 3 || log3[0].text !== 'Three') fail('3s lively countdown should speak 3, 2, 1 only, got: ' + JSON.stringify(log3));

  // Test H: Mid-countdown cancelSession() immediately cancels speech and stops remaining utterances!
  spoken.length = 0;
  const cancelsBefore = cancelCount;
  win.__testVoice.setSess({ cancelled: false });
  const plan8 = win.__testVoice.voiceReady(0, false, 8, 4);
  win.__testVoice.runCountdown(8, 0, 0, null, null, plan8);
  advanceMs(1200); // Beat 1 spoke, Beat 2 & 3-2-1 not yet fired
  const countAtCancel = spoken.length;
  win.__testVoice.cancelSession();
  advanceMs(9000);
  if (cancelCount <= cancelsBefore) fail('cancelSession() did not call speechSynthesis.cancel()');
  if (spoken.length !== countAtCancel) fail('Utterances still fired after cancelSession(): ' + JSON.stringify(spoken.slice(countAtCancel)));

  // Test I: Tagalog mode speaks Filipino dialogue cleanly in real runCountdown
  getById('fxVLang').value = 'fil';
  getById('fxVLang').dispatchEvent({ type: 'change', target: getById('fxVLang') });
  advanceMs(200);
  const logFil = runRealCountdown(5, 1, 4, false);
  if (logFil.length !== 4 || logFil[1].text !== 'Tatlo' || logFil[2].text !== 'Dalawa' || logFil[3].text !== 'Isa') {
    fail('Tagalog 5s countdown wrong: ' + JSON.stringify(logFil));
  }

  // Test J: Pose "Big smile!" is NEVER cut off by voiceDone on a fast webcam (780ms after Pose)!
  getById('fxVLang').value = 'en';
  getById('fxVLang').dispatchEvent({ type: 'change', target: getById('fxVLang') });
  advanceMs(200);
  spoken.length = 0;
  win.__testVoice.setSess({ cancelled: false });
  const tPose = nowMs;
  win.__testVoice.voiceSmile({ smile: { text: 'Big smile!', prosody: { rate: 1.08, pitch: 1.19 } } });
  const smileEst = ctx.voiceHostEstimateMs('Big smile!', 1.08);
  advanceMs(780); // fast webcam shutter + flash finishes 780ms after Pose!
  win.__testVoice.voiceDone(4, false);
  if (spoken.length !== 1) fail('voiceDone fired immediately at 780ms and cut off "Big smile!": ' + JSON.stringify(spoken));
  advanceMs(600);
  if (spoken.length !== 2) fail('voiceDone did not fire after "Big smile!" finished: ' + JSON.stringify(spoken));
  else if (spoken[1].t - tPose < smileEst) {
    fail(`voiceDone fired too early (${spoken[1].t - tPose}ms < ${smileEst}ms) and would cut off "Big smile!"`);
  }

  ok('End-to-end built booth.html simulation verified (Setup UI, persistence, test cancel, 3s/4s/5s/7s/15s timelines, cancelSession, Tagalog, Big smile cutoff protection)');
}

if (bad) { console.error(bad + ' failure(s).'); process.exit(1); }
console.log('ALL VOICE HOST CHECKS PASSED.');
