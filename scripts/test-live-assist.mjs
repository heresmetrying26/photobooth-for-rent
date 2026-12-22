// Behaviour tests for "Brighter live view from the camera (ISO)": Setup > Camera > Auto setup, the manual ISO choice,
// and the places the booth page calls the camera part.  Run: node scripts/test-live-assist.mjs   (no camera, browser or network)
//
// These RUN the real protected/src/camera/photo-quality.js in a sandbox against a stand-in camera that behaves like the Windows camera
// part (tools/print-helper/camera-worker.ps1): it snaps to the ISO values the camera lists, raises the ISO only above the photo ISO,
// refuses on Auto ISO / a locked mode, and its live picture gets brighter as the ISO goes up. The Canon side (raise, put back before the
// shutter, crash recovery) is tested in tools/print-helper/test-camera-worker-canon-capture.ps1.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const pq = read('protected', 'src', 'camera', 'photo-quality.js');
const src = read('protected', 'src', 'booth.src.html');
let passed = 0;
const testAsync = async (name, fn) => { try { await fn(); passed++; console.log('PASS: ' + name); } catch (e) { console.error('FAIL: ' + name + '\n  ' + (e && e.message)); process.exitCode = 1; } };

// A camera like the worker's: ISO list, photo ISO, what is raised for live view, and a picture that follows the live ISO.
function makeCamera(o) {
  const list = o.list || [100, 200, 400, 800, 1600, 3200, 6400];
  const cam = {
    shotIso: o.shotIso === undefined ? 400 : o.shotIso, liveIso: 0, boosted: false, boostIso: 0, supported: o.supported !== false, fault: false, calls: [],
    failOnCall: o.failOnCall || 0, faultOnCall: o.faultOnCall || 0, n: 0,
    async getExposure() { return { supported: true, iso: cam.shotIso, set: { iso: cam.supported }, liveAssist: cam.supported }; },
    async liveAssist(a) {
      cam.n++; cam.calls.push(a);
      if (cam.failOnCall && cam.n === cam.failOnCall) return null;
      if (cam.faultOnCall && cam.n === cam.faultOnCall) { cam.fault = true; }
      if (a && a.iso !== undefined) {
        cam.liveIso = a.iso; cam.boosted = false; cam.boostIso = 0;
        if (a.iso > 0 && cam.supported && cam.shotIso > 0 && a.iso > cam.shotIso * 1.05) {
          let best = 0, bd = Infinity;
          for (const v of list) { const d = Math.abs(Math.log(v) - Math.log(a.iso)); if (d < bd) { bd = d; best = v; } }
          if (best > cam.shotIso * 1.05) { cam.boosted = true; cam.boostIso = best; }
        }
      }
      return { supported: cam.supported, liveIso: cam.liveIso, boosted: cam.boosted, boostIso: cam.boostIso, shotIso: cam.shotIso, fault: cam.fault };
    },
    // the brightness of the raw live picture (liveAutoMeasure's gm): follows the ISO the camera is running at
    look() { const run = cam.boosted ? cam.boostIso : cam.shotIso; return Math.min(0.95, o.gm0 * Math.pow(Math.max(1, run) / Math.max(1, cam.shotIso || 1), o.slope || 1 / 2.2)); },
  };
  return cam;
}

function makeSandbox(cam, opts = {}) {
  const store = new Map(), logs = [], toasts = [];
  const el = () => ({ style: {}, textContent: '', value: '0', disabled: false, listeners: {}, addEventListener(t, f) { this.listeners[t] = f; } });
  const els = { liveAssistBox: el(), liveAssistSel: el(), liveAssistAutoBtn: el(), liveAssistMsg: el() };
  const sb = {
    console, Math, Object, Array, Map, Uint8Array, Uint8ClampedArray, Promise, Date, String, Number, JSON, setTimeout, clearTimeout,
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({}) }), getElementById: id => els[id] || null },
    performance: { now: () => Date.now() },
    usbCam: { name: 'Canon EOS 2000D', camera: cam, frameSeq: 0 },
    usbLog: (k, i) => logs.push([k, i]),
    showToast: m => toasts.push(m),
    usbEnsureLive: async () => { },
    liveAutoMeasure: () => { const g = cam.look(); return g > 0 ? { gm: g, p90: Math.min(0.98, g * 1.4) } : null; },
  };
  vm.createContext(sb);
  vm.runInContext(pq, sb, { filename: 'photo-quality.js' });
  vm.runInContext("camGuideProbeState = 'available'; camGuideProps = " + JSON.stringify({ iso: cam.shotIso, liveAssist: cam.supported }) + ';', sb);
  // a live picture arrives every few ms (unless the test says there is none)
  const ticker = opts.noFrames ? null : setInterval(() => { sb.usbCam.frameSeq++; }, 4);
  sb.stop = () => { if (ticker) clearInterval(ticker); };
  sb.store = store; sb.logs = logs; sb.toasts = toasts; sb.els = els;
  sb.run = expr => vm.runInContext(expr, sb);
  return sb;
}
async function auto(cam, opts) {
  const sb = makeSandbox(cam, opts);
  try { await sb.run('liveAssistAuto()'); } finally { sb.stop(); }
  return sb;
}
const saved = sb => ({ iso: sb.store.get('pb_live_iso'), mode: sb.store.get('pb_live_iso_mode') });

await testAsync('Auto setup: a moderately dark picture (400 -> 1600): lowest ISO that is bright enough is saved, photo ISO untouched', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.25 });
  const sb = await auto(cam);
  assert.equal(saved(sb).iso, '1600'); assert.equal(saved(sb).mode, 'auto');
  assert.equal(cam.boostIso, 1600); assert.equal(cam.shotIso, 400);
  assert.match(sb.els.liveAssistMsg.textContent, /ISO 1600/); assert.match(sb.els.liveAssistMsg.textContent, /taken at ISO 400/);
});
await testAsync('Auto setup: a picture that is already bright raises nothing and stays in Auto mode (iso 0)', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.5 });
  const sb = await auto(cam);
  assert.equal(saved(sb).iso, '0'); assert.equal(saved(sb).mode, 'auto'); assert.equal(cam.boosted, false);
  assert.match(sb.els.liveAssistMsg.textContent, /already looks bright/);
});
await testAsync('Auto setup: a very dark picture stops at the Auto setup limit (6400), says it is still dim', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.04, list: [100, 200, 400, 800, 1600, 3200, 6400, 12800] });
  const sb = await auto(cam);
  assert.equal(saved(sb).iso, '6400'); assert.equal(cam.boostIso, 6400);
  assert.match(sb.els.liveAssistMsg.textContent, /still a little dim/);
});
await testAsync('Auto setup: a big jump that overshoots steps back one ISO when that is still bright enough', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.30, slope: 0.7 });   // steep picture: 1600 is too bright (0.79), 800 is right (0.49)
  const sb = await auto(cam);
  assert.equal(saved(sb).iso, '800'); assert.equal(cam.boostIso, 800);
});
await testAsync('Auto setup: the camera mode locks the ISO -> says so, saves nothing, camera part keeps what was saved', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.2, supported: false });
  const sb = await auto(cam);
  assert.equal(saved(sb).iso, undefined);
  assert.match(sb.els.liveAssistMsg.textContent, /mode dial/);
  assert.equal(cam.boosted, false);
});
await testAsync('Auto setup: Auto ISO on the camera -> asks for a fixed ISO, saves nothing', async () => {
  const cam = makeCamera({ shotIso: 0, gm0: 0.2 });
  const sb = await auto(cam);
  assert.equal(saved(sb).iso, undefined);
  assert.match(sb.els.liveAssistMsg.textContent, /Auto ISO/);
});
await testAsync('Auto setup: no live picture -> says so and does not touch the camera', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.2 });
  const sb = await auto(cam, { noFrames: true });
  assert.equal(cam.calls.length, 0); assert.equal(saved(sb).iso, undefined);
  assert.match(sb.els.liveAssistMsg.textContent, /no live picture/i);
});
await testAsync('Auto setup: the camera stops answering halfway -> nothing saved and the camera part is put back to what was saved', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.1, failOnCall: 2 });   // call 1 = off, call 2 = first raise
  const sb = await auto(cam);
  assert.equal(saved(sb).iso, undefined);
  assert.equal(JSON.stringify(cam.calls[cam.calls.length - 1]), '{"iso":0}', 'last thing sent is the saved value (off)');   // JSON: objects made inside the sandbox have another prototype
  assert.equal(cam.boosted, false);
});
await testAsync('Auto setup: stopping halfway with an ISO saved earlier puts that earlier ISO back, not the half-tried one', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.1, failOnCall: 2 });   // call 1 = off (to look at the camera's own picture), call 2 = first raise
  const sb = makeSandbox(cam);
  try {
    sb.store.set('pb_live_iso', '800'); sb.store.set('pb_live_iso_mode', 'manual');
    await sb.run('liveAssistAuto()');
  } finally { sb.stop(); }
  assert.equal(saved(sb).iso, '800');
  assert.equal(JSON.stringify(cam.calls[cam.calls.length - 1]), '{"iso":800}');
});
await testAsync('a camera that would not give the photo ISO back: Auto setup switches itself off permanently and warns', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.1, faultOnCall: 2 });
  const sb = await auto(cam);
  assert.equal(saved(sb).iso, '0'); assert.equal(saved(sb).mode, 'off'); assert.ok(sb.toasts.length >= 1); assert.match(sb.els.liveAssistMsg.textContent, /would not take its photo ISO back/);
});
await testAsync('manual: picking an ISO saves it as "manual" and sets the camera part; Off saves "off" and disables Auto', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.2 });
  const sb = makeSandbox(cam);
  try {
    await sb.run('liveAssistManual(3200)');
    assert.equal(saved(sb).iso, '3200'); assert.equal(saved(sb).mode, 'manual'); assert.equal(cam.boostIso, 3200);
    assert.match(sb.els.liveAssistMsg.textContent, /ISO 3200/);
    await sb.run('liveAssistManual(0)');
    assert.equal(saved(sb).iso, '0'); assert.equal(saved(sb).mode, 'off'); assert.equal(cam.boosted, false);
  } finally { sb.stop(); }
});
await testAsync('manual: an ISO at or below the photo ISO is saved but nothing is raised, and the panel says so', async () => {
  const cam = makeCamera({ shotIso: 800, gm0: 0.2 });
  const sb = makeSandbox(cam);
  try { await sb.run('liveAssistManual(400)'); } finally { sb.stop(); }
  assert.equal(cam.boosted, false); assert.match(sb.els.liveAssistMsg.textContent, /nothing is raised/);
});
await testAsync('the panel is shown only for a camera that offers it, and Auto is OFF by default', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.2 });
  const sb = makeSandbox(cam);
  try {
    sb.run('liveAssistRender()');
    assert.equal(sb.els.liveAssistBox.style.display, 'block');
    assert.equal(sb.run('liveAssistMode()'), 'off');
    assert.equal(sb.els.liveAssistSel.value, '0');
    assert.equal(sb.run('liveAssistIso()'), 0);
    assert.match(sb.els.liveAssistMsg.textContent, /^Off:/);
    sb.run("camGuideProps = { iso: 400 }; liveAssistRender()");   // a camera connection that does not report it (e.g. the Android camera part)
    assert.equal(sb.els.liveAssistBox.style.display, 'none');
  } finally { sb.stop(); }
});
const chooseAuto = sb => { sb.store.set('pb_live_iso_off_once', '1'); sb.store.set('pb_live_iso', '0'); sb.store.set('pb_live_iso_mode', 'auto'); };
await testAsync('after the update: Auto that switched itself on goes off once; a set ISO stays; Auto chosen later stays', async () => {
  for (const [mode, iso, want, wantIso] of [['auto', '1600', 'off', 0], [null, null, 'off', 0], ['manual', '800', 'manual', 800], ['off', '0', 'off', 0]]) {
    const cam = makeCamera({ shotIso: 400, gm0: 0.15 }), sb = makeSandbox(cam);
    try {
      if (mode) { sb.store.set('pb_live_iso_mode', mode); sb.store.set('pb_live_iso', iso); }
      assert.equal(sb.run('liveAssistIso()'), wantIso); assert.equal(sb.run('liveAssistMode()'), want);
      sb.usbCam.hasFrame = true; sb.usbCam.frameSeq = 5;
      await sb.run('liveAssistOnFrame()'); assert.equal(cam.calls.length, 0, 'the camera is left alone');
      await sb.run('liveAssistAuto()'); assert.equal(sb.run('liveAssistMode()'), 'auto', 'chosen by the operator: stays on');
    } finally { sb.stop(); }
  }
});
await testAsync('Auto turned on, on connect: dark Canon 2000D auto-tunes ISO without clicking anything once live frames arrive', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.25 });
  const sb = makeSandbox(cam);
  try {
    chooseAuto(sb);
    sb.usbCam.hasFrame = true; sb.usbCam.frameSeq = 5;
    await sb.run('liveAssistOnFrame()');
    assert.equal(saved(sb).iso, '1600'); assert.equal(saved(sb).mode, 'auto');
    assert.equal(cam.boostIso, 1600); assert.equal(cam.shotIso, 400);
    const nCalls = cam.calls.length;
    await sb.run('liveAssistOnFrame()');   // already checked for this connection: no-op
    assert.equal(cam.calls.length, nCalls);
  } finally { sb.stop(); }
});
await testAsync('Auto turned on, on connect: already-bright Canon makes ZERO liveAssist calls and stays at iso 0', async () => {
  const cam = makeCamera({ shotIso: 400, gm0: 0.55 });
  const sb = makeSandbox(cam);
  try {
    chooseAuto(sb);
    sb.usbCam.hasFrame = true; sb.usbCam.frameSeq = 5;
    await sb.run('liveAssistOnFrame()');
    assert.equal(cam.calls.length, 0);
    assert.equal(saved(sb).iso, '0'); assert.equal(saved(sb).mode, 'auto');
  } finally { sb.stop(); }
});
await testAsync('Auto turned on, on connect: respects explicit Off, manual ISO, Auto ISO, and skips during countdown/shooting', async () => {
  // Explicit Off
  const camOff = makeCamera({ shotIso: 400, gm0: 0.15 });
  const sbOff = makeSandbox(camOff);
  try {
    sbOff.store.set('pb_live_iso', '0'); sbOff.store.set('pb_live_iso_mode', 'off');
    sbOff.usbCam.hasFrame = true; sbOff.usbCam.frameSeq = 5;
    await sbOff.run('liveAssistOnFrame()');
    assert.equal(camOff.calls.length, 0);
  } finally { sbOff.stop(); }
  // Countdown active
  const camCd = makeCamera({ shotIso: 400, gm0: 0.15 });
  const sbCd = makeSandbox(camCd);
  try {
    sbCd.countingDown = true;
    sbCd.usbCam.hasFrame = true; sbCd.usbCam.frameSeq = 5;
    await sbCd.run('liveAssistOnFrame()');
    assert.equal(camCd.calls.length, 0);
  } finally { sbCd.stop(); }
  // Camera on Auto ISO
  const camAutoIso = makeCamera({ shotIso: 0, gm0: 0.15 });
  const sbAutoIso = makeSandbox(camAutoIso);
  try {
    sbAutoIso.usbCam.hasFrame = true; sbAutoIso.usbCam.frameSeq = 5;
    await sbAutoIso.run('liveAssistOnFrame()');
    assert.equal(camAutoIso.calls.length, 0);
  } finally { sbAutoIso.stop(); }
});

// ---- the places the page, the helpers and the camera part meet ----
await testAsync('the booth page asks for the photo ISO back at "Pose", right after the live view is held', async () => {
  const i = src.indexOf('holdCam();\n          // Live view brightness (Canon): the photo');
  assert.ok(i > 0, 'the release call sits directly after holdCam() in countdownThenCapture');
  assert.ok(src.indexOf('usbLiveAssistRelease();', i) > i && src.indexOf('usbLiveAssistRelease();', i) - i < 300);
  assert.match(src, /async liveAssist\(o\)[\s\S]{0,700}\/camera\/liveassist/);
});
await testAsync('the page hooks liveAssistOnFrame into usbLiveLoop and skips connect/Pose calls when liveAssistIso() is 0', async () => {
  assert.match(src, /const li = typeof liveAssistIso === 'function' \? liveAssistIso\(\) : 0;\s*\n\s*if \(li > 0\)/);
  assert.match(src, /typeof usbCam\.camera\.liveAssist === 'function' && liveAssistIso\(\) > 0\)\) return;/);
  assert.ok(src.includes('liveAssistOnFrame()'), 'usbLiveLoop triggers quiet auto-check on incoming live frames');
});
await testAsync('both helpers (laptop app, Print Helper) pass /camera/liveassist to the camera part, whole numbers 0-12800 only', async () => {
  for (const f of [['desktop', 'lib', 'helper.mjs'], ['tools', 'print-helper', 'print-helper.js']]) {
    const t = read(...f);
    assert.ok(t.includes("'/camera/liveassist'"), f.join('/') + ' has the route');
    assert.ok(/v >= 0 && v <= 12800/.test(t) && /Math\.round\(v\)/.test(t), f.join('/') + ' clamps the ISO');
    assert.ok(t.includes("camCall('liveassist'"), f.join('/') + ' sends the command');
  }
  assert.ok(read('tools', 'print-helper', 'camera-worker.ps1').includes('case "liveassist"'), 'the camera part has the command');
});
await testAsync('whole-camera live view is lightly shaded, not dark (the live picture stays bright)', async () => {
  const m = /\.box-guide \{[^}]*box-shadow: 0 0 0 9999px rgba\(0, 0, 0, \.(\d+)\)/.exec(src);
  assert.ok(m && Number(m[1]) <= 45, 'box-guide shade is at most 45%');
  const s = /\.stage-surround::after \{[^}]*background: rgba\(0, 0, 0, \.(\d+)\)/.exec(src);
  assert.ok(s && Number(s[1]) <= 45, 'surround shade is at most 45%');
});
await testAsync('a Canon is woken while the guest chooses a layout; other cameras stay asleep there', async () => {
  assert.match(src, /return currentDeviceId === USB_CAM_ID && camIsCanon\(\) && Date\.now\(\) - usbTouchAt < usbPickerLiveMs\(\);/);
  assert.match(src, /const USB_PICKER_LIVE_MS = 90 \* 1000;/);
  // Camera power: balanced keeps the 90 s, Save battery does not wake a Canon early at all.
  assert.match(src, /function usbPickerLiveMs\(\) \{ return camPowerMode\(\) === 'saver' \? 0 : USB_PICKER_LIVE_MS; \}/);
});
await testAsync('camera power: Always on never rests, Balanced is the default, Save battery rests sooner', async () => {
  assert.match(src, /function camPowerMode\(\) \{ try \{ var m = localStorage\.getItem\('pb_cam_power'\); return \(m === 'continuous' \|\| m === 'saver'\) \? m : 'balanced'; \} catch \(e\) \{ return 'balanced'; \} \}/);
  assert.match(src, /function usbSaveOn\(\) \{ return camPowerMode\(\) !== 'continuous'; \}/);
  // Always on = camWantLive says yes (live view stays on), and nothing puts the camera to sleep.
  assert.match(src, /function camWantLiveCore\(\) \{[\s\S]{0,400}if \(!usbSaveOn\(\)\) return true;/);
  assert.match(src, /function camSleepNow\(\) \{\s*try \{ if \(usbSaveOn\(\) && !camBusyHold\(\)\) camLiveSleep\(\); \}/);
  // Save battery: shorter holds on every screen that keeps the camera awake.
  for (const f of ['usbSetupLiveMs', 'usbScreenLiveMs', 'sonyDeepMs']) assert.match(src, new RegExp('function ' + f + "\\(\\) \\{ return camPowerMode\\(\\) === 'saver'"), f + ' has a Save battery value');
  assert.ok(!/Date\.now\(\) - usbTouchAt < USB_(SETUP|SCREEN)_LIVE_MS/.test(src), 'no screen still reads the fixed Balanced timers');
  // The Setup menu has the three choices.
  assert.match(src, /<select class="cam-select" id="camPowerSel"[\s\S]{0,400}value="balanced"[\s\S]{0,200}value="continuous"[\s\S]{0,200}value="saver"/);
});
// The real camWantLive wrapper + camBusyHold from the page, run against stand-in globals (camWantLiveCore is the screen-by-screen logic).
await testAsync('back-to-back guests: the camera (USB or webcam) stays on between guests for 3 minutes, then rests; Save battery, Setup and the spin arm do not wait', async () => {
  const line = n => { const m = new RegExp('^ *(function ' + n + '\\(\\) \\{.*\\})$', 'm').exec(src); assert.ok(m, n + ' found'); return m[1]; };
  const wrapA = src.indexOf('      function camWantLive() {'), wrapB = src.indexOf('      function camWantLiveCore() {');
  assert.ok(wrapA > 0 && wrapB > wrapA, 'camWantLive wrapper found');
  const code = ['var camGuestAt = 0;', line('camPowerMode'), line('camBusyHoldMs'), line('camBusyHold'), src.slice(wrapA, wrapB)].join('\n');
  const mk = (mode, extra) => {
    const t = { now: 1e9 };
    const ctx = Object.assign({
      DESK_STANDALONE: false, spinArmOpen: false, lanQrOpen: false, USB_CAM_ID: 'usb', currentDeviceId: 'usb', flowBusy: false, coreWants: false,
      usbCam: { shooting: false }, document: { hidden: false }, tabSetup: { classList: { contains: () => true } },
      localStorage: { getItem: () => (mode === 'balanced' ? null : mode) }, camWantLiveCore() { return ctx.coreWants; }, Date: { now: () => t.now }
    }, extra || {});
    vm.createContext(ctx); vm.runInContext(code, ctx);
    return { ctx, t };
  };
  const guestShoots = ctx => { ctx.coreWants = true; ctx.flowBusy = true; const w = ctx.camWantLive(); ctx.coreWants = false; ctx.flowBusy = false; return w; };
  // Five guests straight after each other: never off in between.
  { const { ctx, t } = mk('balanced');
    for (let g = 1; g <= 5; g++) {
      assert.equal(guestShoots(ctx), true, 'guest ' + g + ' shooting');
      t.now += 40000; assert.equal(ctx.camWantLive(), true, 'guest ' + g + ' looks at the result: camera still on');
      t.now += 60000; assert.equal(ctx.camWantLive(), true, 'a minute later, before guest ' + (g + 1) + ': camera still on');
    }
    t.now += 79000; assert.equal(ctx.camWantLive(), true, 'just under 3 minutes after the last shot');
    t.now += 2000; assert.equal(ctx.camWantLive(), false, 'after 3 quiet minutes the camera rests');
    assert.equal(guestShoots(ctx), true, 'the next guest after a rest still gets the picture');
  }
  { const { ctx } = mk('balanced'); assert.equal(ctx.camWantLive(), false, 'nobody has shot yet: no stay-on'); }
  { const { ctx, t } = mk('saver'); guestShoots(ctx); t.now += 1000; assert.equal(ctx.camWantLive(), false, 'Save battery rests right after the guest'); }
  { const { ctx, t } = mk('balanced', { currentDeviceId: 'webcam-1' }); guestShoots(ctx);
    t.now += 1000; assert.equal(ctx.camWantLive(), true, 'a webcam stays on between guests too');
    t.now += 180000; assert.equal(ctx.camWantLive(), false, 'and rests after 3 quiet minutes'); }
  { const { ctx, t } = mk('balanced'); guestShoots(ctx); t.now += 1000; ctx.spinArmOpen = true; assert.equal(ctx.camWantLive(), false, 'the spin arm gets the camera'); ctx.spinArmOpen = false; ctx.lanQrOpen = true; assert.equal(ctx.camWantLive(), false, 'the LAN QR screen gets the camera'); }
  { const { ctx, t } = mk('balanced'); guestShoots(ctx); t.now += 1000; ctx.document.hidden = true; assert.equal(ctx.camWantLive(), false, 'page in the background: rests'); }
  { const { ctx, t } = mk('balanced', { tabSetup: { classList: { contains: () => false } } }); guestShoots(ctx); t.now += 1000; assert.equal(ctx.camWantLive(), false, 'Setup open: no stay-on'); }
});

console.log('\n' + passed + ' checks passed' + (process.exitCode ? ', with failures' : ''));
