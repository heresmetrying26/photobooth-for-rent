// TEST BUILD ONLY (CI checkout, never released): lets desktop/scripts/e2e-photoman.mjs run the app on an emulator.
// It swaps in a throwaway licence key, so this build cannot accept real licences and release builds cannot accept test ones.
//   node android/scripts/make-test-build.mjs <pub.txt>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'app/src/main/java/com/photobooth4u/booth');
const raw = Buffer.from(readFileSync(process.argv[2], 'utf8').trim(), 'base64').subarray(-32);
const bytes = [...raw].map((n) => '0x' + n.toString(16).padStart(2, '0') + '.toByte()').join(', ');

function edit(file, pairs) {
  const f = join(DIR, file);
  let s = readFileSync(f, 'utf8');
  for (const [from, to, why] of pairs) {
    const hits = (s.match(new RegExp(from.source, 'g')) || []).length;
    if (hits !== 1) { console.error('Test build: ' + file + ' - expected 1 match for ' + why + ', found ' + hits + '.'); process.exit(1); }
    s = s.replace(from, () => to);
  }
  writeFileSync(f, s);
}

edit('AppLicence.kt', [
  [/private val PUBKEY = byteArrayOf\([\s\S]*?\r?\n        \)/, 'private val PUBKEY = byteArrayOf(' + bytes + ')', 'the licence key'],
  [/const val SERVER = "https:\/\/photobooth4u\.netlify\.app"/, 'const val SERVER = "http://127.0.0.1:1"', 'the server'],
  [/private fun store\(licText: String\) \{/, 'fun testStore(t: String) = store(t)\n\n    private fun store(licText: String) {', 'the licence store'],
]);
edit('MainActivity.kt', [
  [/\r?\n        bootWithLicence\(\)\r?\n/, `
        WebView.setWebContentsDebuggingEnabled(true)
        android.util.Log.i("PBTEST", "mid=" + licence.machineId())
        intent.getStringExtra("pbtest")?.let { licence.testStore(it) }
        bootWithLicence()
`, 'the start'],
]);
console.log('Android test build ready');
