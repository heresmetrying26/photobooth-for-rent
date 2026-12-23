// Points the 360 apps at the rehearsal server. Only for the copy that a test run checks out: never commit what this changes.
//   node tests/360-online-phone/patch.mjs android|ios <server address as the phone sees it> <public key, 64 hex digits>
import { readFileSync, writeFileSync } from 'node:fs';
const [, , os, server, pub] = process.argv, bytes = pub.match(/../g).map((h) => '0x' + h.toUpperCase());
if (bytes.length !== 32) throw new Error('bad key');
function edit(f, pairs) { let s = readFileSync(f, 'utf8'); for (const [a, b] of pairs) { if ((s.match(new RegExp(a.source, a.flags + 'g')) || []).length !== 1) throw new Error(f + ': ' + a); s = s.replace(a, () => b); } writeFileSync(f, s); console.log('patched ' + f); }
if (os === 'android') {
  const d = 'android/app/src/main/java/com/photobooth4u/booth/';
  edit(d + 'AppLicence.kt', [[/const val SERVER = "[^"]*"/, 'const val SERVER = "' + server + '"'], [/PUBKEY = byteArrayOf\([\s\S]*?\n\s*\)\n/, 'PUBKEY = byteArrayOf(' + bytes.map((b) => b + '.toByte()').join(', ') + ')\n']]);
  edit(d + 'SpinOnline.kt', [[/RELAY = "https:\/\/script\.google\.com[^"]*"/, 'RELAY = "' + server + '/relay"'], [/HOLD_MS = 60_000L/, 'HOLD_MS = 15_000L']]);
} else {
  edit('ios/photobooth4u/AppLicence.swift', [[/serverUrl = "[^"]*"/, 'serverUrl = "' + server + '"'], [/pubKeyBytes: \[UInt8\] = \[[\s\S]*?\]/, 'pubKeyBytes: [UInt8] = [' + bytes.join(', ') + ']']]);
  edit('ios/photobooth4u/SpinOnline.swift', [[/"https:\/\/script\.google\.com[^"]*"/, '"' + server + '/relay"'], [/holdSec: Double = 60/, 'holdSec: Double = 15']]);
}
