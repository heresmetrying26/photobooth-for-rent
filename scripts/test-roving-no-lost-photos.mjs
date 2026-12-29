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
// iPhone / iPad
assert(/struct WaitingPhotos<Key: Hashable>/.test(iosWifi) && (iosWifi.match(/waiting\.failed\(/g) || []).length >= 3, 'iOS Wi-Fi: a failed download is tried again later');
assert(/let pollNow = !lvBusy \|\|/.test(iosAct), 'iOS: photos are also fetched during live view');
assert((icc.match(/if rovingMode \{ roveCanonLater\.append/g) || []).length === 2 && /rovingMode \{ roveNikonLater\.append/.test(icc), "iOS USB: the app's shutter does not wipe the photographer's own shots");
console.log('ALL PASS: roving photos are not forgotten');
