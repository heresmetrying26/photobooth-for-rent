// Roving: a photo the camera announced must reach the phone, or stay on a list and be asked for again. It used to be forgotten when one
// download failed, when the camera dropped off, or while live view was on (it then only existed on the camera's SD card).
// Source check, because the apps are not built here. Run from the repo root:  node scripts/test-roving-no-lost-photos.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const kt = 'android/app/src/main/java/com/photobooth4u/booth/';
const queue = read(kt + 'RovePhotoQueue.kt'), usb = read(kt + 'UsbCameraHelper.kt'), wifi = read(kt + 'WirelessCameraHelper.kt'), act = read(kt + 'RovingBridgeActivity.kt');
const iosWifi = read('ios/roving/WirelessCameraHelper.swift'), icc = read('ios/photobooth4u/IccCameraHelper.swift'), iosAct = read('ios/roving/RovingBridgeViewController.swift');
const part = (s, from, to) => { const i = s.indexOf(from); assert(i >= 0, 'found: ' + from); const j = s.indexOf(to, i + from.length); return s.slice(i, j < 0 ? undefined : j); };

// Android, the list
assert(/fun failed\(item: Item<K>\): Boolean/.test(queue) && /item\.dueAt = clock\(\)/.test(queue), 'a failed download is tried again later');
assert(/fun catchUp\(camera: String, onCard: List<K>\): Int/.test(queue), 'photos taken while the camera was away are found on its card');
// Android, USB
const poll = part(usb, 'fun pollNewPhoto(): ByteArray?', 'fun rovingNotice()');
assert(/roveTakeCanon\(\)/.test(poll) && /roveTakeNikon\(nikonEvents\(\)\)/.test(poll) && /rove\.next\(\)/.test(poll), 'USB: news goes on the list first, then photos are fetched from the list');
assert(/roveBad >= DEAD_AFTER/.test(poll), 'USB: a dead session (camera slept) is opened again');
assert(/if \(!roving\) \{ rove\.forget\(\)/.test(usb), 'USB: photos the booth itself took are never brought into roving');
const canonShot = part(usb, 'private fun canonCapture()', 'private fun sonyName(');
assert.equal((canonShot.match(/if \(rovingMode\) roveTakeCanon\(\)/g) || []).length, 2, "USB: the app's shutter does not wipe the photographer's own Canon shots");
assert(/if \(rovingMode\) roveTakeNikon\(old\)/.test(usb), "USB: the app's shutter does not wipe the photographer's own Nikon shots");
// Android, Wi-Fi
assert(!/seenUrls|seenMedia|knownHandles/.test(wifi), 'Wi-Fi: nothing is ticked off before it is downloaded');
assert(/fun reconnectIfDropped\(\)/.test(wifi) && /wirelessCamera\.reconnectIfDropped\(\)/.test(act), 'Wi-Fi: a camera that dropped off is connected again');
assert(/426 Connection closed/.test(wifi), 'FTP: a photo that was cut off is not confirmed');
// Android, screen
assert(/val pollNow = ingestWaiting\.get\(\) < 3 && \(!lvBusy \|\|/.test(act), 'Android: photos are also fetched during live view, and a burst waits in the camera');
// iPhone / iPad, the list
const iq = read('ios/photobooth4u/RovePhotoQueue.swift'), proj = read('ios/photobooth4u.xcodeproj/project.pbxproj');
assert(/func failed\(_ item: Item\) -> Bool/.test(iq) && /func catchUp\(camera: String, onCard: \[Key\]\) -> Int/.test(iq), 'iOS: failed downloads are tried again, and the card is compared after a reconnect');
assert.equal((proj.match(/RovePhotoQueue\.swift in Sources \*\/,/g) || []).length, 2, 'iOS: the list is built into both apps (booth and roving)');
// iPhone / iPad, USB
const look = part(icc, 'private func roveLook()', 'func rovingNotice()');
assert(/roveTakeCanon\(\)/.test(look) && /roveTakeNikon\(try nikonEvents\(\)\)/.test(look) && /rove\.next\(\)/.test(look), 'iOS USB: news goes on the list first, then photos are fetched from the list');
assert(/roveBad >= 24/.test(look) && /closeCamera\(dead: true\)/.test(look), 'iOS USB: a dead session (camera slept) is opened again');
assert(/if !roving \{\s+rove\.forget\(\)/.test(icc), 'iOS USB: photos the booth itself took are never brought into roving');
assert((icc.match(/if rovingMode \{ roveTakeCanon\(\) \}/g) || []).length === 2 && /rovingMode \{ roveTakeNikon\(seen\) \}/.test(icc), "iOS USB: the app's shutter does not wipe the photographer's own shots");
assert((icc.match(/passiveRetry\(file, key: key\)/g) || []).length === 2, 'iOS USB: a photo iPadOS reported is asked for again when its download fails');
// iPhone / iPad, Wi-Fi
assert(!/knownHandles|WaitingPhotos/.test(iosWifi), 'iOS Wi-Fi: nothing is ticked off before it is downloaded');
assert(/func reconnectIfDropped\(\)/.test(iosWifi) && /wirelessCamera\.reconnectIfDropped\(\)/.test(iosAct), 'iOS Wi-Fi: a camera that dropped off is connected again');
assert(/426 Connection closed/.test(iosWifi), 'iOS FTP: a photo that was cut off is not confirmed');
assert(/let pollNow = !busySaving && \(!lvBusy \|\|/.test(iosAct), 'iOS: photos are also fetched during live view, and a burst waits in the camera');

// Laptop: the watched folder and the roving inbox, run for real. A file that cannot be read at first must still arrive, once.
const src = read('protected/src/booth.src.html');
const code = part(src, '      var deskWait = {};', "      document.getElementById('deskWatchBtn')") + part(src, '      async function rovePollLaptop()', '      async function rovePollWeb()');
let clock = 1_000_000, locked = { 'a.jpg': 2, 'b.jpg': 0 }, throws = 1;
const got = [], files = ['b.jpg', 'a.jpg'].map((name) => ({ name, size: 5000, mtime: 7 }));
const take = async (n) => { if (locked[n] > 0) { locked[n]--; return null; } if (n === 'b.jpg' && throws-- > 0) throw new Error('EBUSY'); return new Uint8Array(5000); };
const lap = new Function('window', 'PBX', 'deskIsLeader', 'deskAdd', 'roveArrive', 'Date', 'var deskSeen = {}, deskPrev = {}, deskFirstScan = true, roveSeen = {};' + code + 'return { deskPoll, rovePollLaptop };')(
  { pb4u: { deskScan: async () => lap.first ? [] : files, deskRead: take } }, { roveScan: async () => files, roveTake: take }, () => true, (b, n) => got.push(n), (b, n) => got.push('rove ' + n), { now: () => clock });
lap.first = true; await lap.deskPoll(); lap.first = false;
for (let i = 0; i < 12; i++) { await Promise.all([lap.deskPoll(), lap.deskPoll()]); clock += 2500; }
assert.deepEqual([...got].sort(), ['a.jpg', 'b.jpg'], 'laptop: a photo in the watched folder that is still locked arrives later, once');
got.length = 0; locked = { 'a.jpg': 2 }; throws = 1;
for (let i = 0; i < 40; i++) { await lap.rovePollLaptop(); clock += 450; }
assert.deepEqual([...got].sort(), ['rove a.jpg', 'rove b.jpg'], 'laptop: a roving photo that cannot be read at first arrives later, once');
console.log('ALL PASS: roving photos are not forgotten');
