// Checks a built app (its app.asar) carries the Desk AI masks and Google's licence for them.
// CI runs it on both Mac apps: node scripts/check-app-masks.mjs <path to app.asar>
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const asar = require('@electron/asar');
const file = process.argv[2];
if (!file) { console.error('usage: node scripts/check-app-masks.mjs <app.asar>'); process.exit(2); }
const list = new Set(asar.listPackage(file).map((p) => p.replace(/\\/g, '/')));
const need = ['vision_bundle.mjs', 'selfie_segmenter.tflite', 'selfie_multiclass_256x256.tflite', 'NOTICE.txt', 'LICENSE-Apache-2.0.txt', 'wasm/vision_wasm_internal.wasm', 'wasm/vision_wasm_nosimd_internal.wasm']
  .map((f) => '/build/public/bg/' + f);
const missing = need.filter((p) => !list.has(p));
if (missing.length) { console.error('FAIL: ' + file + ' is missing ' + missing.join(', ')); process.exit(1); }
const notice = asar.extractFile(file, 'build/public/bg/NOTICE.txt').toString();
if (!/Apache License 2\.0/.test(notice) || !/selfie_multiclass_256x256/.test(notice)) { console.error('FAIL: NOTICE.txt does not name the masks model licence'); process.exit(1); }
console.log('OK: ' + file + ' has the AI masks (person, face, body, hair, clothes) and their Apache 2.0 licence.');
