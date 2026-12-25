// The small copy of a photo that a guest's phone shows (/v/), and the guest pages that use it. Save photo and Print photo
// must always use the full file. Run: node desktop/test/test-guest-phone-view.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, utimesSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { initPhotos, driveRequest, startShareServer, stopShareServer } from '../lib/photos.mjs';
import { jpegOrientation, withJpegOrientation, makePhoneView } from '../lib/pageshrink.mjs';

const root = mkdtempSync(join(tmpdir(), 'pb4u-view-')), dataDir = mkdtempSync(join(tmpdir(), 'pb4u-viewdata-'));
const jpg = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xdb]), randomBytes(n), Buffer.from([0xff, 0xd9])]);
const small = jpg(3000);
let made = [], failFor = '';
try {
  initPhotos({ root, dataDir, makeThumb: async () => null, makeView: async (f) => { made.push(f); return failFor && f.includes(failFor) ? null : small; } });
  const base = 'http://127.0.0.1:' + await startShareServer(), code = 'guest-code-abc1234567890xyz';
  const files = { '11_myframe.jpg': jpg(2_000_000), '11_gif.gif': jpg(900_000), '11_solo_1.jpg': jpg(1_500_000), '11_solo_2.jpg': jpg(200_000), '11_solo_3.png': jpg(1_000_000), '11_360.mp4': jpg(800_000) };
  let slug, dir;
  for (const [filename, buffer] of Object.entries(files)) {
    const r = await driveRequest({ folderKey: 'Phone view', filename, buffer, guestCode: code });
    assert.ok(r.ok, 'save ' + filename); slug = r.folderUrl.replace('pb4u-local:', ''); dir = r.folderPath;
  }
  const get = async (p) => { const r = await fetch(base + p); return { status: r.status, type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), body: Buffer.from(await r.arrayBuffer()) }; };

  for (const b of ['/o/' + code, '/e/' + slug]) {
    const many = await Promise.all(Array.from({ length: 12 }, () => get(b + '/v/11_myframe.jpg')));
    for (const r of many) { assert.equal(r.status, 200); assert.equal(r.type, 'image/jpeg'); assert.ok(r.body.equals(small), 'a big photo is shown as its phone copy'); }
    const dl = await get(b + '/f/11_myframe.jpg?dl=1');
    assert.ok(dl.body.equals(files['11_myframe.jpg']), 'Save photo sends the full file'); assert.match(dl.disp, /^attachment/);
    assert.ok((await get(b + '/v/11_solo_2.jpg')).body.equals(files['11_solo_2.jpg']), 'a small photo is shown as it is');
    assert.ok((await get(b + '/v/11_gif.gif')).body.equals(files['11_gif.gif']), 'a GIF keeps moving');
  }
  assert.equal(made.length, 1, '24 phones, one copy made');
  console.log('PASS: phone copy on both addresses, made once; Save photo and GIF use the full file');

  failFor = '11_solo_3'; made = [];
  for (let i = 0; i < 3; i++) assert.ok((await get('/o/' + code + '/v/11_solo_3.png')).body.equals(files['11_solo_3.png']), 'no copy possible: the full file');
  assert.equal(made.length, 1, 'a photo with no copy is not decoded again for every guest');
  made = []; const onDisk = join(dir, 'Prints', '11_myframe.jpg'); assert.ok(existsSync(onDisk));
  const later = new Date(Date.now() + 60_000); utimesSync(onDisk, later, later);
  await get('/e/' + slug + '/v/11_myframe.jpg'); assert.equal(made.length, 1, 'an edited photo gets a new copy');
  assert.equal((await get('/o/' + code + '/v/nope.jpg')).status, 404);
  assert.equal((await get('/o/guest-code-somebody-else-1/v/11_myframe.jpg')).status, 404, 'only the guest\'s own files');
  assert.ok(readdirSync(dir).includes('.thumbs') && !(await get('/e/' + slug + '/')).body.includes('view_'), 'copies stay out of the gallery');
  console.log('PASS: fallback, edited photo, not found, gallery');

  for (const p of ['/o/' + code, '/e/' + slug + '/s/11_myframe.jpg']) {
    const h = (await get(p)).body.toString();
    assert.match(h, /<img src="[^"]*\/v\/11_myframe\.jpg" data-full="[^"]*\/f\/11_myframe\.jpg"/, p + ': the first photo loads at once');
    assert.match(h, /href="[^"]*\/f\/11_myframe\.jpg\?dl=1"/);
    assert.match(h, /<img data-late="[^"]*\/f\/11_gif\.gif"/); assert.match(h, /<video data-late="[^"]*\/f\/11_360\.mp4"/); assert.match(h, /<img data-late="[^"]*\/v\/11_solo_1\.jpg"/);
    assert.ok(!/<(img|video) src="[^"]*\/f\//.test(h), p + ': no full file is loaded just to show it');
  }
  assert.match((await get('/e/' + slug + '/p/11_360.mp4')).body.toString(), /<video src="/, 'a page with only a video starts it at once');
  console.log('PASS: guest pages');

  assert.equal(jpegOrientation(small), 1);
  for (const o of [3, 6, 8]) { const t = withJpegOrientation(small, o); assert.equal(t.length, small.length + 36); assert.equal(jpegOrientation(t), o); }
  assert.equal(withJpegOrientation(small, 1), small);
  const fake = (w, h, alpha, out) => { const im = { asked: null, isEmpty: () => false, getSize: () => ({ width: w, height: h }), resize: (o) => { im.asked = o; return im; }, toBitmap: () => Buffer.from([1, 2, 3, alpha]), toJPEG: () => out }; return im; };
  const run = (im, file) => makePhoneView({ createFromBuffer: () => im })(file);
  let im = fake(2400, 3600, 255, small); assert.ok(run(im, files['11_myframe.jpg']).equals(small)); assert.deepEqual([im.asked.width, im.asked.height], [1200, 1800]);
  im = fake(6000, 4000, 255, small); run(im, files['11_myframe.jpg']); assert.deepEqual([im.asked.width, im.asked.height], [1800, 1200]);
  im = fake(600, 1800, 255, small); run(im, files['11_myframe.jpg']); assert.equal(im.asked, null, 'never made bigger');
  assert.equal(run(fake(1600, 2400, 0, small), Buffer.concat([Buffer.from([0x89]), randomBytes(9000)])), null, 'see-through PNG: no copy');
  assert.equal(run(fake(1200, 1800, 255, small), jpg(3100)), null, 'not really smaller: no copy');
  console.log('PASS: size, turned photos, see-through pictures');
  console.log('All guest phone view checks passed.');
} finally { stopShareServer(); rmSync(root, { recursive: true, force: true }); rmSync(dataDir, { recursive: true, force: true }); }
