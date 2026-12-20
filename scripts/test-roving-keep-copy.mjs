// The roving phone apps have a "Keep full-size copy on this phone" switch. Off = a photo that is only being sent to the laptop skips the
// Studio copy and goes straight to the upload queue. Off is the default. On = the old behaviour. Source check, because the apps are not built here.
// Run from the repo root:  node scripts/test-roving-keep-copy.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const ios = readFileSync(new URL('../ios/roving/RovingBridgeViewController.swift', import.meta.url), 'utf8');
const and = readFileSync(new URL('../android/app/src/main/java/com/photobooth4u/booth/RovingBridgeActivity.kt', import.meta.url), 'utf8');

// iPhone
assert(/keepStudioCopyEnabled: Bool = false/.test(ios), 'iOS: off by default');
assert(/Keys\.keepStudioCopy\) as\? Bool \?\? false/.test(ios), 'iOS: a missing saved value means off');
assert(/ud\.set\(keepCopy, forKey: Keys\.keepStudioCopy\)/.test(ios), 'iOS: the choice is saved');
assert(/keepCopySwitch\.addTarget\(self, action: #selector\(keepStudioCopyChanged/.test(ios), 'iOS: the switch is wired');
assert(/stack\.addArrangedSubview\(keepRow\)/.test(ios), 'iOS: the switch row is on screen');
const iosIngest = /let shotUrl: URL\? = needStudioCopy \? saveStudioShotFile\(bytes\) : nil/.test(ios);
assert(iosIngest, 'iOS: the Studio copy is only written when needed');
for (const need of ['currentKeepStudioCopy()', 'currentTarget.isEmpty', 'currentPickToSend()', 'directPrinterNow', 'studioShowingNow']) {
  assert(new RegExp('needStudioCopy[^\\n]*|if [^\\n]*' + need.replace(/[()]/g, '\\$&')).test(ios.slice(ios.indexOf('let directPrinterNow'), ios.indexOf('let shotUrl: URL?') + 80)), 'iOS: the copy is kept when ' + need);
}

// Android
assert(/keepStudioCopyEnabled: Boolean = false/.test(and), 'Android: off by default');
assert(/getBoolean\(KEY_KEEP_STUDIO_COPY, false\)/.test(and), 'Android: a missing saved value means off');
assert(/putBoolean\(KEY_KEEP_STUDIO_COPY, keepStudioCopyEnabled\)/.test(and), 'Android: the choice is saved');
assert(/modeCard\.addView\(keepRow\)/.test(and), 'Android: the switch row is on screen');
assert(/val needStudioCopy = keepStudioCopyEnabled \|\| currentTarget\.isEmpty\(\) \|\| isPickMode \|\| directPrinterNow \|\| studioOpenNow/.test(and), 'Android: the copy is kept when printing here, picking, Studio is open or no laptop is set');
assert(/val studioShotFile = if \(needStudioCopy\) saveStudioShotFile\(bytes\) else null/.test(and), 'Android: the Studio copy is only written when needed');

console.log('ALL PASS: Keep full-size copy switch is wired in both roving apps');
