// Turns the Android booth project into the separate "photobooth4u Photoman" app (camera + Photographer desk), in the CI checkout
// only (see .github/workflows/photoman-android.yml). The booth's own files are never changed in git.
// It uses the booth page bundled with the app (not the live website), so it always has the Photoman mode it was built with.
// Every edit must match the expected number of times, or the build stops.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(process.argv[2] || join(fileURLToPath(new URL('.', import.meta.url)), '..'));

function edit(rel, pairs) {
  const f = join(ROOT, rel);
  let s = readFileSync(f, 'utf8');
  const nl = s.includes('\r\n') ? '\r\n' : '\n';
  for (const [a, b, why, times = 1] of pairs) {
    const from = typeof a === 'string' ? a.replace(/\n/g, nl) : a;
    const hits = typeof from === 'string' ? s.split(from).length - 1 : (s.match(new RegExp(from.source, 'g')) || []).length;
    if (hits !== times) { console.error('Photoman variant: ' + rel + ' - expected ' + times + ' match(es) for ' + why + ', found ' + hits + '.'); process.exit(1); }
    const to = () => b.replace(/\n/g, nl);
    s = typeof from === 'string' ? s.split(from).join(to()) : s.replace(new RegExp(from.source, 'g'), to);
  }
  writeFileSync(f, s);
  console.log('patched ' + rel);
}

const code = Math.max(1, parseInt(process.env.PHOTOMAN_VERSION_CODE || '1', 10) || 1);
const raw = String(process.env.PHOTOMAN_VERSION_NAME || '').replace(/^photoman-v/, '');
const name = /^[0-9][0-9A-Za-z.\-]*$/.test(raw) ? raw : '1.0.0';

edit('app/build.gradle', [
  ['applicationId "com.photobooth4u.booth"', 'applicationId "com.photobooth4u.photoman"', 'the application id'],
  [/versionCode \d+/, 'versionCode ' + code, 'versionCode'],
  [/versionName "[^"]*"/, 'versionName "' + name + '"', 'versionName'],
]);
edit('app/src/main/res/values/strings.xml', [
  ['<string name="app_name">photobooth4u</string>', '<string name="app_name">Photoman</string>', 'the app name'],
]);
edit('app/src/main/java/com/photobooth4u/booth/MainActivity.kt', [
  ['if (useLiveUrl() && isNetworkAvailable()) {', 'if (false) {', 'the live-site choice'],
  ['append("window.__PB=window.__PB||{};")', 'append("window.__PB_PHOTOMAN=true;window.__PB=window.__PB||{};")', 'the page config'],
  // The booth's update feed offers the booth APK, so Photoman must not use it.
  ['optJSONObject("android")', 'optJSONObject("photoman")', 'the update feed entry'],
]);
console.log('Photoman Android variant ready: com.photobooth4u.photoman ' + name);
