// 360 videos of one event got different text: some the event's names, some an old template's names.
// Three causes, each checked here against the real source:
//  1. iPhone/iPad: the Settings "Overlay Title" boxes changed the words in memory only (not saved in the look,
//     no new edit time), so reopening the 360 screen or the next cloud sync brought the old template back.
//  2. Phones: a cloud pull loaded the cloud look again whenever its time was later than the phone's look, which is
//     also true for the echo of the phone's own Save & Sync (the server stamps it with its own time) and when the
//     phone clock is behind. Now a pull only loads a cloud look the phone has not seen yet.
//  3. Laptop: a look chosen by itself (a different look each time, the guest's or the phone's choice) applied a saved
//     preset's words, i.e. the names typed when that preset was saved.
// Run: node scripts/test-360-text-stays.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('..', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('PASS: ' + msg); } else { fail++; console.log('FAIL: ' + msg); } };

// ---------- 1. iOS Settings title boxes ----------
const swift = read('ios/photobooth4u/SpinArmViewController.swift');
const commit = (swift.match(/@objc private func commitTextFields\(\) \{[\s\S]*?\n    \}\n/) || [''])[0];
ok(commit.includes('handleStudioLookChanged(next)'), 'iOS Settings title boxes go through handleStudioLookChanged');
ok(/next\.text1 = title/.test(commit) && /next\.text2 = sub/.test(commit), 'iOS Settings title boxes set text1 and text2 of the look');
ok(/guard title != saTextShown\.0 \|\| sub != saTextShown\.1 else \{ return \}/.test(commit), 'iOS writes only words the operator changed');
const handler = (swift.match(/private func handleStudioLookChanged\(_ next: SpinStudioLook\) \{[\s\S]*?\n    \}\n/) || [''])[0];
ok(/updated\.updatedAt = Int64\(Date\(\)/.test(handler) && /saveLocalLook\(studioLook\)/.test(handler), 'handleStudioLookChanged stamps a new edit time and saves the look');
ok(/saTitleField\.text = saTitleText\n\s*saSubField\.text = saSubText\n\s*saTextShown = /.test(swift), 'refreshSettingsUI remembers what the boxes showed');

// ---------- 2. Phone cloud pull rule ----------
const iosSync = read('ios/photobooth4u/SpinCloudSync.swift');
const kt = read('android/app/src/main/java/com/photobooth4u/booth/SpinCloudSync.kt');
ok(/let isNewCloudLook = cloudAt > self\.seenCloudLookAt/.test(iosSync) && /forceApplyRemote \|\| \(isNewCloudLook && parsed\.updatedAt > currentLook\.updatedAt\)/.test(iosSync), 'iOS pull applies only a cloud look not seen yet');
ok(/if forceActiveLook \{[\s\S]{0,200}seenCloudLookAt = cloudAt/.test(iosSync), 'iOS Save & Sync marks its own cloud look as seen');
ok(/val isNewCloudLook = cloudAt > seenCloudLookAt\(appCtx\)/.test(kt) && /forceApplyRemote \|\| \(isNewCloudLook && parsed\.updatedAt > currentLook\.updatedAt\)/.test(kt), 'Android pull applies only a cloud look not seen yet');
ok(/if \(forceActiveLook\) markCloudLookSeen\(appCtx, resp\.optJSONObject\("activeLook"\)/.test(kt), 'Android Save & Sync marks its own cloud look as seen');

// A small model of one phone + the cloud, with the server stamping forced saves with its own clock
// (netlify/lib/profiles-merge.mjs mergeSpinActiveLook) and the phone stamping edits with its clock.
function phoneModel({ newRule, phoneSkewMs = 0 }) {
  let server = 1_000_000, cloud = null;
  const phone = { look: { text1: '', updatedAt: 0 }, seen: 0, saved: null };
  const tick = (ms) => { server += ms; };
  const phoneNow = () => server + phoneSkewMs;
  return {
    tick,
    phone,
    cloudPush(look, force = true) { // laptop or phone Save & Sync
      const at = Math.max(server, cloud ? cloud.updatedAt + 1 : 0, look.updatedAt || 0);
      if (force || !cloud || look.updatedAt >= cloud.updatedAt) cloud = { ...look, updatedAt: force ? at : look.updatedAt };
      return cloud;
    },
    phoneEdit(text1) { phone.look = { ...phone.look, text1, updatedAt: phoneNow() }; phone.saved = { ...phone.look }; },
    phoneSaveAndSync() {
      phone.look = { ...phone.look, updatedAt: phoneNow() }; phone.saved = { ...phone.look };
      tick(400); // the request (and any frame upload) reaches the server a moment later; the server stamps its own time
      const c = this.cloudPush(phone.look, true);
      if (newRule && c.updatedAt > phone.seen) phone.seen = c.updatedAt;
    },
    phonePull() {
      if (!cloud) return false;
      const isNew = cloud.updatedAt > phone.seen;
      const apply = newRule ? (isNew && cloud.updatedAt > phone.look.updatedAt) : cloud.updatedAt > phone.look.updatedAt;
      if (newRule && isNew) phone.seen = cloud.updatedAt;
      if (apply) { phone.look = { ...cloud }; phone.saved = { ...cloud }; }
      return apply;
    }
  };
}
// a) The phone saved last event's preset (Save & Sync). Today the operator types the new names; the echo must not come back.
for (const newRule of [false, true]) {
  const m = phoneModel({ newRule });
  m.phoneEdit('Ana & Ben'); m.tick(50); m.phoneSaveAndSync(); m.tick(60_000);
  // iOS Settings boxes before this fix: words in memory only, the look kept its old time
  m.phone.look = { ...m.phone.look, text1: 'Carlo & Dana' };
  m.tick(5_000); m.phonePull();
  const got = m.phone.look.text1;
  if (newRule) ok(got === 'Carlo & Dana', 'echo of the phone\'s own Save & Sync no longer puts the old names back (got ' + got + ')');
  else ok(got === 'Ana & Ben', 'model reproduces the bug with the old rule (old names came back: ' + got + ')');
}
// b) Phone clock 3 minutes behind: laptop syncs, phone pulls it, operator types new names, next pull must keep them.
for (const newRule of [false, true]) {
  const m = phoneModel({ newRule, phoneSkewMs: -180_000 });
  m.cloudPush({ text1: 'Old Template', updatedAt: 0 }, true); m.tick(1_000); m.phonePull();
  m.tick(30_000); m.phoneEdit('Carlo & Dana'); m.tick(20_000); m.phonePull();
  const got = m.phone.look.text1;
  if (newRule) ok(got === 'Carlo & Dana', 'a phone clock behind the server no longer loses the typed names (got ' + got + ')');
  else ok(got === 'Old Template', 'model reproduces the slow-clock bug with the old rule (got ' + got + ')');
}
// c) A real new push from the laptop after the phone's edits still arrives.
{
  const m = phoneModel({ newRule: true });
  m.phoneEdit('Phone text'); m.tick(60_000);
  m.cloudPush({ text1: 'Laptop text', updatedAt: 0 }, true); m.tick(1_000);
  ok(m.phonePull() && m.phone.look.text1 === 'Laptop text', 'a new "Sync to 360 Arm Cam" from the laptop still loads on the phone');
}
// d) Phone edits made after a laptop push win, as before.
{
  const m = phoneModel({ newRule: true });
  m.cloudPush({ text1: 'Laptop text', updatedAt: 0 }, true); m.tick(60_000);
  m.phoneEdit('Phone text'); m.tick(1_000);
  ok(!m.phonePull() && m.phone.look.text1 === 'Phone text', 'phone edits newer than the laptop push are kept');
}

// ---------- 3. Laptop: a look chosen by itself keeps the event's words ----------
const src = read('protected/src/booth.src.html');
function fnSource(name) {
  const at = src.indexOf('function ' + name + '(');
  if (at < 0) throw new Error('missing ' + name);
  let i = src.indexOf('{', at), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(at, i + 1); }
  }
  throw new Error('unbalanced ' + name);
}
const keysLine = (name) => { const m = src.match(new RegExp('var ' + name + ' = \\[[\\s\\S]*?\\];')); if (!m) throw new Error('missing ' + name); return m[0]; };
const store = {
  'pb4u_spin_custom_presets': JSON.stringify({
    'Ana & Ben Wedding': { id: 'sp_ana', name: 'Ana & Ben Wedding', savedAt: 1, frameStyle: 'classic_box', textOn: true, text1: 'Ana & Ben', text2: 'June 2026', text1Color: '#FF0000' }
  })
};
const ctx = {
  localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } },
  spinLook: { activeDesignPreset: 'wedding_floral', frameStyle: 'floral_gold', textOn: true, text1: 'Carlo & Dana', text2: 'Dec 15', text1Color: '#FFFFFF', presetMotion: false, fx: 'none' },
  SPIN_BUILTIN_PRESETS: { wedding_floral: { name: '💐 Wedding', frameStyle: 'floral_gold', text1Color: '#FFF2A8' } },
  SPIN_PRESETS: {}, spinFxCatalog: [], spinQueue: [], spinCur: null, spinFxBakeCache: null,
  spinFxNorm: (x) => x, spinLookToUI() { }, renderSpinModalPreview() { }, spinRenderPresetGallery() { }, showToast() { }, spinFxName: (x) => x, spinHydrateCustomFrameAsset() { }
};
vm.createContext(ctx);
const ckey = (src.match(/var SPIN_CUSTOM_PRESETS_KEY = '([^']+)'/) || [])[1];
if (ckey && ckey !== 'pb4u_spin_custom_presets') { store[ckey] = store['pb4u_spin_custom_presets']; }
vm.runInContext([
  "var SPIN_CUSTOM_PRESETS_KEY = '" + (ckey || 'pb4u_spin_custom_presets') + "';",
  keysLine('SPIN_PRESET_DESIGN_KEYS'), keysLine('SPIN_PRESET_MOTION_KEYS'),
  fnSource('spinGetCustomPresets'), fnSource('spinPresetGet'), fnSource('spinPresetResolve'), fnSource('spinApplyDesignPreset'),
  'this.apply = spinApplyDesignPreset;'
].join('\n'), ctx);
const fresh = () => Object.assign(ctx.spinLook, { activeDesignPreset: 'wedding_floral', frameStyle: 'floral_gold', textOn: true, text1: 'Carlo & Dana', text2: 'Dec 15', text1Color: '#FFFFFF' });
fresh(); ctx.apply('custom:Ana & Ben Wedding', { quiet: true, keepText: true });
ok(ctx.spinLook.text1 === 'Carlo & Dana' && ctx.spinLook.text2 === 'Dec 15', 'automatic look change keeps the event names (got "' + ctx.spinLook.text1 + '" / "' + ctx.spinLook.text2 + '")');
ok(ctx.spinLook.frameStyle === 'classic_box' && ctx.spinLook.text1Color === '#FF0000', 'automatic look change still takes the look\'s frame and text colours');
fresh(); ctx.spinLook.textOn = true; store[ckey || 'pb4u_spin_custom_presets'] = JSON.stringify({ NoText: { name: 'NoText', savedAt: 1, frameStyle: 'none', textOn: false, text1: '' } });
ctx.apply('custom:NoText', { quiet: true, keepText: true });
ok(ctx.spinLook.textOn === true && ctx.spinLook.text1 === 'Carlo & Dana', 'automatic change to a saved look with no text does not drop the event text');
store[ckey || 'pb4u_spin_custom_presets'] = JSON.stringify({ 'Ana & Ben Wedding': { name: 'Ana & Ben Wedding', savedAt: 1, frameStyle: 'classic_box', textOn: true, text1: 'Ana & Ben', text2: 'June 2026' } });
fresh(); ctx.apply('custom:Ana & Ben Wedding', { quiet: true });
ok(ctx.spinLook.text1 === 'Ana & Ben', 'picking a saved preset by hand still loads its words (unchanged)');

const autoCalls = [
  /if \(spinLook\.rotate\) \{ var k = spinNextRotateKey\(\); if \(k\) spinApplyDesignPreset\(k, \{ quiet: true, keepText: true \}\); \}/,
  /if \(spinLook\.rotate\) \{ var rk = spinNextRotateKey\(\); if \(rk\) spinApplyDesignPreset\(rk, \{ quiet: true, keepText: true \}\); \}/,
  /if \(pk\.look\) \{ try \{ spinApplyDesignPreset\(pk\.look, \{ quiet: true, keepText: true \}\); \}/,
  /if \(key\) spinApplyDesignPreset\(key, \{ quiet: true, keepText: true \}\); return spinAuto\(it\);/
];
ok(autoCalls.every((re) => re.test(src)), 'all 4 automatic look changes (rotate x2, phone pick, guest pick) keep the event words');
const builtBooth = read('protected/booth.html');
ok(builtBooth.includes('if (opts.keepText) { delete out.text1; delete out.text2; delete out.textOn; }'), 'protected/booth.html is rebuilt with the fix');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
