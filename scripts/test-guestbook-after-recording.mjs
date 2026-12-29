// Video guestbook "After recording" switches (Setup > Extras > Video guestbook): guest watches the video, guest can retake, QR code.
// Runs the REAL functions from protected/booth.html in a mocked page.
//
//   node scripts/test-guestbook-after-recording.mjs      exit 1 on a problem
//
// What it guards:
//  - all three switches are in the built page, saved with the setup, and ON when an older setup has no value for them
//  - everything on: the guest watches the video, can retake and gets the QR code, as before
//  - preview off: the video is not played back; retake off: no Retake button and Retake does nothing; QR off: no QR code
//  - preview off AND retake off: the message saves by itself the moment recording ends
//  - "Use Live View instead" (DSLR fallback) is not a retake and stays
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

function extractRange(startMarker, endMarker) {
  const i0 = html.indexOf(startMarker);
  assert(i0 >= 0, 'Missing marker in protected/booth.html: ' + startMarker);
  const i1 = html.indexOf(endMarker, i0);
  assert(i1 > i0, 'Missing end marker in protected/booth.html: ' + endMarker);
  return html.slice(i0, i1);
}

// ---- 1. The built page carries the switches and saves / loads them ----
for (const needle of ['id="gbPreview"', 'id="gbRetake"', 'id="gbQr"', 'id="gbAfterCard"',
  "preview: p.preview !== false, retake: p.retake !== false, qr: p.qr !== false",
  "[['gbPreview', 'preview'], ['gbRetake', 'retake'], ['gbQr', 'qr']]"]) {
  assert(html.includes(needle), 'built page is missing: ' + needle);
}
assert(/guestbook: cleanGbPrefs\(gbPrefs\)/.test(html), 'the guestbook settings must still be saved with the setup');
console.log('PASS: built page has the three After recording switches and saves them with the setup');

// ---- 2. Real code in a mocked page ----
const prefsCode = ['camera/guestbook-picture.js', 'camera/guestbook-frame.js', 'sound/guestbook-prompts.js'].map((f) => readFileSync(new URL('../protected/src/' + f, import.meta.url), 'utf8')).join('\n') + '\n' + extractRange('var GB_LENGTHS = [15, 30, 60];', 'function gbCardRefresh()');
const uiCode = extractRange('function vgUi() {', '// The question for this guest');
const flowCode = extractRange('async function vgReview() {', 'async function vgMainClick()');
const retakeCode = extractRange('async function vgRetake() {', '// ---- Camera care for the guestbook screen ----');

function makePage(prefs, opts = {}) {
  const els = {};
  const el = (id) => els[id] || (els[id] = {
    id, hidden: false, textContent: '', disabled: false, _kids: [],
    get firstChild() { return this._kids[0] || null; },
    appendChild(k) { this._kids.push(k); },
    set innerHTML(v) { this._kids = []; }, get innerHTML() { return ''; }
  });
  const video = {
    played: 0, src: '', srcObject: { live: true }, controls: false, muted: true, loop: false, style: { transform: 'scaleX(-1)' },
    play() { this.played++; return Promise.resolve(); }, pause() { }, removeAttribute(a) { if (a === 'src') this.src = ''; }
  };
  const log = { uploads: 0, texts: [], live: 0, recorded: 0 };
  const ctx = {
    console, setTimeout, Blob, URL: { createObjectURL: () => 'blob:test', revokeObjectURL() { } },
    document: { createElement: () => ({ src: '', alt: '' }) },
    vgEl: el, vgVideo: video, vgText: (t, s) => { log.texts.push([t, s]); },
    vgQUi() { }, vgLooksUi() { }, vgLookApply() { }, vgBadgeUpdate() { }, syncNativeCamLayout() { },
    vgMaxBytes: () => 1e9, vgClearBlob() { ctx.vg.blob = null; ctx.vg.url = ''; },
    vgIdleTitle: () => 'Leave a video message', vgIdleSub: () => 'Up to 30 seconds',
    vgFx: { on: false, cv: null }, vgFrame() { }, performance: { now: () => 0 },
    vgLive: async () => { log.live++; }, vgRecord: async () => { log.recorded++; },
    qrImageUrl: (u) => 'qr:' + u, filePrefix: () => 'P_', nextSessionNumber: () => 7, deviceTag: () => '',
    quickUpload: async () => { log.uploads++; if (opts.failUpload) throw new Error('offline'); return { url: opts.noUrl ? '' : 'https://x/y', queued: false }; },
    vg: { state: 'recording', chunks: [new Blob(['abc'])], mime: 'video/mp4', blob: null, url: '', cut: false, cutSecs: 0 }
  };
  vm.createContext(ctx);
  vm.runInContext(prefsCode + '\n' + uiCode + '\n' + flowCode + '\n' + retakeCode, ctx);
  vm.runInContext('gbPrefs = cleanGbPrefs(' + JSON.stringify(prefs) + ');', ctx);
  return { ctx, el, video, log, texts: () => log.texts.map((t) => t.join(' | ')).join(' // ') };
}
const settle = () => new Promise((r) => setTimeout(r, 5));

// 2a. older setups (no value saved) behave as before: everything on
{
  const p = makePage({});
  assert.deepEqual([p.ctx.gbPrefs.preview, p.ctx.gbPrefs.retake, p.ctx.gbPrefs.qr], [true, true, true], 'a setup without the new values keeps all three on');
  const q = makePage({ preview: false, retake: false, qr: false });
  assert.deepEqual([q.ctx.gbPrefs.preview, q.ctx.gbPrefs.retake, q.ctx.gbPrefs.qr], [false, false, false], 'saved "off" must stay off');
  console.log('PASS: older setups keep preview, retake and QR on; saved "off" stays off');
}

// 2b. everything on: unchanged behaviour
{
  const p = makePage({});
  await p.ctx.vgReview();
  assert.equal(p.ctx.vg.state, 'review');
  assert.equal(p.video.played, 1, 'the guest watches the video');
  assert.equal(p.video.src, 'blob:test');
  assert.equal(p.el('vgSecond').hidden, false, 'Retake is shown');
  assert.equal(p.el('vgMain').textContent, 'Save my message');
  assert.match(p.texts(), /Happy with it\?/);
  await p.ctx.vgSave();
  assert.equal(p.ctx.vg.state, 'done');
  assert.equal(p.el('vgQr').hidden, false, 'QR is shown');
  assert.equal(p.el('vgQr')._kids.length, 1);
  assert.match(p.texts(), /Scan to watch/);
  console.log('PASS: everything on = preview, Retake and QR exactly as before');
}

// 2c. preview off, retake on: nothing is played, the guest still chooses
{
  const p = makePage({ preview: false });
  await p.ctx.vgReview();
  assert.equal(p.ctx.vg.state, 'review', 'the guest still decides (retake is on)');
  assert.equal(p.video.played, 0, 'the video is not played back');
  assert.equal(p.video.src, '');
  assert.equal(p.video.srcObject, null);
  assert.equal(p.video.controls, false);
  assert.equal(p.log.uploads, 0, 'nothing is saved until the guest taps Save');
  assert.equal(p.el('vgSecond').hidden, false, 'Retake is shown');
  assert.match(p.texts(), /Message recorded/);
  console.log('PASS: preview off = no playback, guest can still save or retake');
}

// 2d. retake off, preview on: watch and save only; Retake cannot be reached
{
  const p = makePage({ retake: false });
  await p.ctx.vgReview();
  assert.equal(p.video.played, 1);
  assert.equal(p.el('vgSecond').hidden, true, 'no Retake button');
  assert.match(p.texts(), /Watch your message, then save it\./);
  await p.ctx.vgRetake();
  assert.equal(p.ctx.vg.state, 'review', 'Retake does nothing');
  assert.ok(p.ctx.vg.blob, 'the recording is kept');
  assert.equal(p.log.live, 0);
  console.log('PASS: retake off = no Retake button, and Retake does nothing');
}

// 2e. preview off AND retake off: saved by itself
{
  const p = makePage({ preview: false, retake: false });
  await p.ctx.vgReview();
  await settle();
  assert.equal(p.log.uploads, 1, 'the message is saved the moment recording ends');
  assert.equal(p.ctx.vg.state, 'done');
  assert.equal(p.video.played, 0);
  assert.equal(p.el('vgSecond').hidden, true);
  assert.equal(p.el('vgQr').hidden, false);
  console.log('PASS: preview off + retake off = saves by itself');
}

// 2f. QR off: thank-you only, no white box, still saved
{
  const p = makePage({ qr: false });
  await p.ctx.vgReview(); await p.ctx.vgSave();
  assert.equal(p.log.uploads, 1);
  assert.equal(p.ctx.vg.state, 'done');
  assert.equal(p.el('vgQr').hidden, true, 'no QR box');
  assert.equal(p.el('vgQr')._kids.length, 0);
  assert.match(p.texts(), /Your message is saved\./);
  assert.doesNotMatch(p.texts(), /Scan/);
  console.log('PASS: QR off = thank-you only, the video is still saved');
}

// 2g. a failed save with retake off: only "Try saving again"
{
  const p = makePage({ preview: false, retake: false }, { failUpload: true });
  const err = console.error; console.error = () => { };
  await p.ctx.vgReview(); await settle();
  console.error = err;
  assert.equal(p.ctx.vg.state, 'failed');
  assert.equal(p.el('vgSecond').hidden, true, 'no "Record again" when retake is off');
  assert.equal(p.el('vgMain').textContent, 'Try saving again');
  console.log('PASS: failed save with retake off keeps only Try saving again');
}

// 2h. the DSLR fallback button is not a retake and stays; with retake on a failed save still offers Record again
{
  const p = makePage({ retake: false });
  p.ctx.vg.state = 'dslr-fallback'; p.ctx.vgUi();
  assert.equal(p.el('vgSecond').hidden, false, '"Use Live View instead" must stay');
  await p.ctx.vgRetake();
  assert.equal(p.log.recorded, 1, 'Use Live View instead still starts the live recording');
  const q = makePage({});
  q.ctx.vg.state = 'failed'; q.ctx.vgUi();
  assert.equal(q.el('vgSecond').hidden, false); assert.equal(q.el('vgSecond').textContent, 'Record again');
  console.log('PASS: Use Live View instead stays; Record again stays while retake is on');
}

console.log('OK');
