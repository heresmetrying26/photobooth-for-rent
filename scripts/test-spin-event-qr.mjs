// 360 Settings > Guest QR: "One per video" (default) or "Whole event" (one QR opens the event page with every video).
// Runs the station page's link picking for real (eventTarget / shareTargetFor extracted from station.html), and checks that the
// iOS and Android apps, and both station.html copies, carry the same feature. Swift and Kotlin are only compiled by CI.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
let failed = 0;
const check = (name, ok, extra) => {
  if (ok) console.log('PASS: ' + name);
  else { failed++; console.log('FAIL: ' + name + (extra ? ' -> ' + extra : '')); }
};

// ---- the station page (both copies must carry the identical feature) ----
const pages = {
  ios: read('ios/photobooth4u/station.html'),
  android: read('android/app/src/main/assets/share/station.html')
};
const grab = (html, name) => {
  const m = new RegExp('    function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n    \\}\\n').exec(html);
  return m ? m[0] : null;
};
for (const [label, html] of Object.entries(pages)) {
  const scripts = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  let ok = scripts.length > 0;
  try { for (const s of scripts) new vm.Script(s); } catch (e) { ok = false; }
  check(label + ' station.html script parses', ok);
}
check('both station.html copies have the same eventTarget / shareTargetFor',
  grab(pages.ios, 'eventTarget') && grab(pages.ios, 'eventTarget') === grab(pages.android, 'eventTarget') &&
  grab(pages.ios, 'shareTargetFor') && grab(pages.ios, 'shareTargetFor') === grab(pages.android, 'shareTargetFor'));

function pickerFor(html, state) {
  const sandbox = {
    eventQr: state.eventQr,
    activePageUrl: state.activePageUrl,
    navigator: { onLine: state.onLine },
    location: { origin: 'http://172.20.10.4:47777' },
    out: null
  };
  vm.createContext(sandbox);
  vm.runInContext(grab(html, 'eventTarget') + grab(html, 'shareTargetFor') + '\nout = shareTargetFor(item);', Object.assign(sandbox, { item: state.item }));
  return sandbox.out;
}
const video = { name: '1_360_spin.mp4', onlineUrl: 'https://photobooth4u.netlify.app/g/FOLDER#FILE' };
const page = 'http://172.20.10.4:47777/e/abc/p/1_360_spin.mp4';
const ev = { on: true, local: '/e/abc/', online: 'https://photobooth4u.netlify.app/g/FOLDER' };

for (const [label, html] of Object.entries(pages)) {
  let r = pickerFor(html, { eventQr: null, activePageUrl: page, onLine: true, item: video });
  check(label + ': default (no setting sent) = this video\'s cloud link', r.url === video.onlineUrl && r.online && !r.event, JSON.stringify(r));
  r = pickerFor(html, { eventQr: { ...ev, on: false }, activePageUrl: page, onLine: true, item: video });
  check(label + ': One per video = this video\'s cloud link', r.url === video.onlineUrl && !r.event, JSON.stringify(r));
  r = pickerFor(html, { eventQr: { ...ev, on: false }, activePageUrl: page, onLine: false, item: video });
  check(label + ': One per video, offline = this video\'s booth Wi-Fi page', r.url === page && !r.online, JSON.stringify(r));
  r = pickerFor(html, { eventQr: ev, activePageUrl: page, onLine: true, item: video });
  check(label + ': Whole event, online = the online event gallery', r.url === ev.online && r.online && r.event, JSON.stringify(r));
  r = pickerFor(html, { eventQr: ev, activePageUrl: page, onLine: false, item: video });
  check(label + ': Whole event, offline = the booth Wi-Fi event page', r.url === 'http://172.20.10.4:47777/e/abc/' && !r.online && r.event, JSON.stringify(r));
  r = pickerFor(html, { eventQr: { ...ev, online: '' }, activePageUrl: page, onLine: true, item: video });
  check(label + ': Whole event, no Drive folder = the booth Wi-Fi event page', r.url === 'http://172.20.10.4:47777/e/abc/' && r.event, JSON.stringify(r));
  r = pickerFor(html, { eventQr: { on: true, local: '', online: '' }, activePageUrl: page, onLine: true, item: video });
  check(label + ': Whole event with no link at all falls back to this video', r.url === video.onlineUrl && !r.event, JSON.stringify(r));
  r = pickerFor(html, { eventQr: ev, activePageUrl: page, onLine: true, item: { name: 'x.mp4' } });
  check(label + ': Whole event does not need this video\'s own cloud link', r.url === ev.online && r.event, JSON.stringify(r));
}

// the buttons and the poll use the helper, not the old per-video expressions
for (const [label, html] of Object.entries(pages)) {
  check(label + ': Copy / WhatsApp / Email use shareTargetFor',
    (html.match(/shareTargetFor\(activeItem\)/g) || []).length >= 3);
  check(label + ': poll reads eventQr from /station/list', /j\.eventQr/.test(html) && /var eventQr = null/.test(html));
  check(label + ': WhatsApp says "all the 360 videos" for the event link', /Here are all the 360 videos from/.test(html));
  check(label + ': event email goes through mailto, not the one-video server email',
    /var onlineUrl = \(!tgtM\.event && activeItem/.test(html));
}

// ---- iOS ----
const sPBL = read('ios/photobooth4u/PBLocal.swift');
const sLSS = read('ios/photobooth4u/LocalShareServer.swift');
const sArm = read('ios/photobooth4u/SpinArmViewController.swift');
const sQS = read('ios/photobooth4u/SpinQuickShareViewController.swift');
check('iOS: the setting is stored and defaults to one QR per video',
  /var spinQrWholeEvent: Bool \{\s*get \{ UserDefaults\.standard\.bool\(forKey: "pb4u_spin_qr_whole_event"\) \}/.test(sPBL));
check('iOS: event links are the event page and the online gallery',
  /"\\\(lan\)\/e\/\\\(slug\)\/"/.test(sPBL) && /return \(local, SpinOnline\.shared\.eventLink\(\)\)/.test(sPBL) && /\\\(AppLicence\.serverUrl\)\/g\/\\\(id\)/.test(read('ios/photobooth4u/SpinOnline.swift')));
check('iOS: station feed carries eventQr', /jsonObj\["eventQr"\]/.test(sLSS) && /"on": PBLocal\.shared\.spinQrWholeEvent/.test(sLSS));
check('iOS: QR screen gets the event link and wholeEvent in whole-event mode',
  /localPageURL: wholeEvent \? eventLinks\.local/.test(sArm) && /wholeEvent: wholeEvent\s*\n\s*\)/.test(sArm));
check('iOS: Settings has the Guest QR control wired to didChangeQrMode',
  /UISegmentedControl\(items: \["One per video", "Whole event"\]\)/.test(sArm) && /#selector\(didChangeQrMode\(_:\)\)/.test(sArm) && /qrModeStack, eventVideosBtn/.test(sArm));
check('iOS: the QR screen ignores this video\'s cloud link in whole-event mode', /if wholeEvent \{ return PBLocal\.shared\.spinEventLinks\(slug: share\.slug\) \}/.test(sArm) && /onlineShareURL = online\n/.test(sQS));

// ---- Android ----
const kPBL = read('android/app/src/main/java/com/photobooth4u/booth/PBLocal.kt');
const kLSS = read('android/app/src/main/java/com/photobooth4u/booth/LocalShareServer.kt');
const kArm = read('android/app/src/main/java/com/photobooth4u/booth/SpinArmActivity.kt');
const kQS = read('android/app/src/main/java/com/photobooth4u/booth/SpinQuickShareActivity.kt');
check('Android: the setting is stored and defaults to one QR per video',
  /var spinQrWholeEvent: Boolean/.test(kPBL) && /getBoolean\("whole_event", false\)/.test(kPBL));
check('Android: event links are the event page and the online gallery',
  /"\$lan\/e\/\$slug\/"/.test(kPBL) && /return local to SpinOnline\.eventLink\(\)/.test(kPBL) && /\$\{AppLicence\.SERVER\}\/g\/\$id/.test(read('android/app/src/main/java/com/photobooth4u/booth/SpinOnline.kt')));
check('Android: station feed carries eventQr', /put\("eventQr"/.test(kLSS) && /\.put\("on", store\.spinQrWholeEvent\)/.test(kLSS));
check('Android: QR screen gets the event link and the flag in whole-event mode',
  /EXTRA_WHOLE_EVENT, wholeEvent/.test(kArm) && /if \(wholeEvent\) eventLinks\.first/.test(kArm) && /if \(wholeEvent\) eventLinks\.second/.test(kArm));
check('Android: Settings has the Guest QR switch', /Guest QR: one for the whole event/.test(kArm) && /store\.spinQrWholeEvent = c/.test(kArm));
check('Android: this video\'s cloud link does not replace the event QR, and the clip is still uploaded',
  /val event = if \(wholeEvent\) store\.spinEventLinks\(slug\) else null/.test(kQS) && /SpinOnline\.add\(saved\.slug, saved\.filename, saved\.eventTitle\)/.test(kArm));

// ---- the same default and wording on both phones ----
check('both apps default to one QR per video and say the same thing in Settings',
  /"One per video", "Whole event"/.test(sArm) && /Off: each guest scans their own video\. On: one QR opens every video of this event/.test(kArm));

if (failed) { console.log('\n' + failed + ' check(s) FAILED'); process.exit(1); }
console.log('\nOK: 360 Guest QR (one per video / whole event) checks passed');
