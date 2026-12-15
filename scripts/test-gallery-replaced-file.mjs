// A video replaced in Drive (Drive's "Manage versions", same file id) must reach guests through the gallery's
// own media links right away, not after the 7-day CDN copy runs out. The listing signs each file's version
// (its size from the Drive relay) into the media URL, so a new version gets a new URL.
// Also checks: a made-up version can't be used to skip the cache, and URLs without a version still work.
// Run: node scripts/test-gallery-replaced-file.mjs
import assert from 'node:assert/strict';

process.env.TOKEN_SECRET = process.env.TOKEN_SECRET || 'test-secret-for-gallery-replaced-file-123456';
const { hmac } = await import('../netlify/lib/core.mjs');
const { default: gallery } = await import('../netlify/functions/gallery.mjs');

const FOLDER = 'FolderEventMonique01';
const VID = 'VideoFileId360abc01';
const IMG = 'PhotoFileIdPrint0001';
let vidBytes = new Uint8Array(4000).fill(1);          // the first upload (old names)
const imgBytes = new Uint8Array(900).fill(7);
let driveDownloads = 0;

const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('action=list')) {
    return new Response(JSON.stringify({ ok: true, name: 'Event', files: [
      { id: VID, name: '360_20261214_1.mp4', mime: 'video/mp4', size: vidBytes.byteLength, t: 1 },
      { id: IMG, name: 'print_1.jpg', mime: 'image/jpeg', size: imgBytes.byteLength, t: 2 }
    ] }), { headers: { 'content-type': 'application/json' } });
  }
  if (u.includes('uc?export=download')) {
    driveDownloads++;
    if (u.includes(VID)) return new Response(vidBytes.slice(), { headers: { 'content-type': 'video/mp4' } });
    if (u.includes(IMG)) return new Response(imgBytes.slice(), { headers: { 'content-type': 'image/jpeg' } });
  }
  return new Response('nope', { status: 404 });
};

// Netlify CDN stand-in: durable cache keyed by path + the query keys named in Netlify-Vary; the first
// Netlify-Vary seen on a path wins for that path (the rule the gallery code must respect).
const lockedVary = new Map(), cache = new Map();
const keyFor = (u, vary) => {
  const m = /query=([^,]+)/.exec(vary || '');
  const keys = m ? m[1].split('|').sort() : [];
  return u.pathname + '::' + keys.map((k) => k + '=' + (u.searchParams.get(k) ?? '')).join('&');
};
async function cdn(path, init) {
  const u = new URL('https://example.test' + path);
  const range = init && init.headers && init.headers.range;
  const locked = lockedVary.get(u.pathname);
  if (locked && !range) {
    const hit = cache.get(keyFor(u, locked));
    if (hit) return { status: 200, bytes: hit, hit: true };
  }
  const res = await gallery(new Request(u, init));
  const vary = res.headers.get('netlify-vary');
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (res.status === 200 && vary && /durable/.test(res.headers.get('netlify-cdn-cache-control') || '')) {
    if (!lockedVary.has(u.pathname)) lockedVary.set(u.pathname, vary);
    assert.equal(vary, lockedVary.get(u.pathname), 'one Netlify-Vary per media path');
    cache.set(keyFor(u, lockedVary.get(u.pathname)), bytes);
  }
  return { status: res.status, bytes, hit: false, vary, headers: res.headers };
}
const list = async () => (await (await gallery(new Request('https://example.test/api/gallery?f=' + FOLDER))).json()).files;
let passed = 0;
const ok = (msg) => { passed++; console.log('PASS: ' + msg); };

try {
  // 1. The listing signs the version into both media links.
  let files = await list();
  const v1 = files.find((f) => f.id === VID).vsrc, i1 = files.find((f) => f.id === IMG).src;
  assert.match(v1, new RegExp('^/api/gallery/vid/' + VID + '\\?v=4000&s=[A-Za-z0-9_-]{22}$'));
  assert.match(i1, new RegExp('^/api/gallery/img/' + IMG + '\\?v=900&s=[A-Za-z0-9_-]{22}$'));
  ok('listing links carry the file version (size) and a signature over id + version');

  // 2. First guest fetches the old video; the next one gets the CDN copy.
  let r = await cdn(v1);
  assert.equal(r.status, 200); assert.equal(r.bytes[0], 1); assert.equal(r.vary, 'query=s|v');
  const before = driveDownloads;
  r = await cdn(v1);
  assert.equal(r.hit, true); assert.equal(driveDownloads, before);
  ok('the video is cached by the CDN under its versioned link');

  // 3. The owner uploads a new version in Drive (same id, new size).
  vidBytes = new Uint8Array(5200).fill(2);
  r = await cdn(v1);
  assert.equal(r.hit, true); assert.equal(r.bytes[0], 1);   // the old link is the old version; nobody is sent there any more
  files = await list();
  const v2 = files.find((f) => f.id === VID).vsrc;
  assert.notEqual(v2, v1); assert.match(v2, /\?v=5200&s=/);
  r = await cdn(v2);
  assert.equal(r.status, 200); assert.equal(r.hit, false); assert.equal(r.bytes[0], 2); assert.equal(r.bytes.byteLength, 5200);
  ok('after a Drive replacement the listing gives a new link and guests get the new video at once');
  r = await cdn(v2, { headers: { range: 'bytes=0-9' } });
  assert.equal(r.status, 206); assert.equal(r.bytes.byteLength, 10); assert.equal(r.bytes[0], 2);
  ok('range requests (phones playing the video) on the new link get the new video');

  // 4. A made-up version can't skip the cache: wrong signature -> 404 without a Drive download.
  const sigV1 = new URL('https://x' + v1).searchParams.get('s');
  const d0 = driveDownloads;
  for (const bad of ['?v=1234&s=' + sigV1, '?v=99999&s=' + sigV1, '?v=a%7Cb&s=' + sigV1, '?v=' + 'x'.repeat(41) + '&s=' + sigV1]) {
    r = await cdn('/api/gallery/vid/' + VID + bad);
    assert.equal(r.status, 404, 'made-up version ' + bad);
  }
  assert.equal(driveDownloads, d0, 'no Drive downloads for made-up versions');
  ok('made-up versions get 404 and never reach Drive');

  // 5. Links without a version (older listings, per-guest pages from guestview.mjs) still work.
  const plain = '/api/gallery/vid/' + VID + '?s=' + hmac('gallery|' + VID).slice(0, 22);
  r = await cdn(plain);
  assert.equal(r.status, 200); assert.equal(r.vary, 'query=s|v');
  const plainImg = '/api/gallery/img/' + IMG + '?s=' + hmac('gallery|' + IMG).slice(0, 22);
  r = await cdn(plainImg);
  assert.equal(r.status, 200); assert.equal(r.bytes.byteLength, 900);
  ok('links without a version keep working, with the same Netlify-Vary on the path');

  // 6. A plain-id signature can't be reused with a version (or the other way round).
  r = await cdn('/api/gallery/vid/' + VID + '?v=5200&s=' + hmac('gallery|' + VID).slice(0, 22));
  assert.equal(r.status, 404);
  r = await cdn('/api/gallery/vid/' + VID + '?s=' + new URL('https://x' + v2).searchParams.get('s'));
  assert.equal(r.status, 404);
  ok('signatures with and without a version are not interchangeable');

  // 7. The Drive relay may later send a last-updated time (m); it wins over the size.
  const fx = globalThis.fetch;
  globalThis.fetch = async (url) => String(url).includes('action=list')
    ? new Response(JSON.stringify({ ok: true, name: 'E', files: [{ id: VID, name: 'a.mp4', mime: 'video/mp4', size: 5200, m: 1765800000000 }] }))
    : fx(url);
  files = await list();
  assert.match(files[0].vsrc, /\?v=1765800000000&s=/);
  globalThis.fetch = fx;
  ok('a last-updated time from the relay is used as the version when present');

  console.log('\nOK: ' + passed + ' checks passed');
} finally {
  globalThis.fetch = realFetch;
}
