// The Photographer desk shrinks a photo while opening it for the on-screen preview, so a tap does not freeze a 2-core laptop.
// Prints must still be made from the full photo. Run: node scripts/test-desk-preview-decode.mjs   (no browser or network)
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8').replace(/\r\n/g, '\n');
const between = (from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a + from.length);
  assert.ok(a > 0 && b > a, from + ' is in the booth page');
  return src.slice(a, b);
};
const code = between('async function deskPreviewBitmap(it)', 'async function deskPreviewShot(');

const open = async (it, refuse = () => false) => {
  const calls = [];
  const world = { it, createImageBitmap: async (blob, opts) => { calls.push(opts || null); if (refuse(opts)) throw new Error('no'); return { blob }; } };
  const bmp = await vm.runInNewContext(code + '\ndeskPreviewBitmap(it);', world);
  assert.equal(bmp.blob, it.blob);
  return JSON.parse(JSON.stringify(calls));   // plain objects from this realm, so they compare
};

const small = (side) => ({ imageOrientation: 'from-image', resizeQuality: 'high', [side]: 760 });
const full = { imageOrientation: 'from-image' };
const cases = [
  ['landscape camera photo', { w: 6000, h: 4000 }, [small('resizeWidth')]],
  ['portrait camera photo', { w: 4000, h: 6000 }, [small('resizeHeight')]],
  ['square photo', { w: 3000, h: 3000 }, [small('resizeWidth')]],
  ['already small: never enlarged', { w: 640, h: 480 }, [full]],
  ['size not known yet', { w: 0, h: 0 }, [full]]
];
for (const [name, size, want] of cases) {
  assert.deepEqual(await open({ blob: 'photo', ...size }), want, name);
  console.log('ok ' + name);
}
assert.deepEqual(await open({ blob: 'photo', w: 6000, h: 4000 }, (o) => !!(o && o.resizeQuality)), [small('resizeWidth'), full]);
console.log('ok a browser that cannot shrink while opening still shows the preview');
assert.deepEqual(await open({ blob: 'photo', w: 6000, h: 4000 }, (o) => !!o), [small('resizeWidth'), full, null]);
console.log('ok and one that takes no options at all');

assert.ok(between('async function deskPreviewShot(', 'function deskSchedulePreview').includes('deskPreviewBitmap(it)'), 'the preview uses it');
const print = between('async function deskCanvas(it, tplOverride)', 'it._canvasSig = fSig');
assert.ok(!/deskPreviewBitmap|resizeWidth|resizeHeight/.test(print), 'prints open the photo at full size');
console.log('ok prints open the photo at full size');
