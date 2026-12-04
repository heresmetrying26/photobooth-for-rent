import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.TOKEN_SECRET = process.env.TOKEN_SECRET || 'test-secret-for-gallery-download-regression-123456';

const { hmac } = await import('../netlify/lib/core.mjs');
const galleryMod = await import('../netlify/functions/gallery.mjs');
const galleryHandler = galleryMod.default;
const galleryConfig = galleryMod.config;
const guestviewSrc = readFileSync(join(ROOT, 'netlify', 'functions', 'guestview.mjs'), 'utf8');
const galHtml = readFileSync(join(ROOT, 'public', 'gallery', 'index.html'), 'utf8');
const stHtml = readFileSync(join(ROOT, 'public', 'station', 'index.html'), 'utf8');

// Exact Netlify CDN cache + Netlify-Vary "first response wins per URL path" simulator.
// Reproduces the exact production bug when a single URL path emits conflicting Netlify-Vary headers.
function makeNetlifyCdnSimulator(handler) {
  const lockedVaryByPath = new Map();
  const cache = new Map();
  let originHits = 0;

  function cacheKeyFor(urlObj, varyHeader) {
    const pathname = urlObj.pathname;
    if (!varyHeader) return pathname + '?' + urlObj.searchParams.toString();
    const m = /(?:^|,\s*)query=([^,]+)/i.exec(varyHeader);
    if (!m) return pathname;
    const keys = m[1].split('|').map((s) => s.trim()).filter(Boolean).sort();
    const parts = keys.map((k) => k + '=' + (urlObj.searchParams.get(k) ?? ''));
    return pathname + '::' + parts.join('&');
  }

  async function request(rawUrl, init = {}) {
    const req = new Request(rawUrl, init);
    const u = new URL(req.url);
    const method = req.method.toUpperCase();
    const isRange = !!req.headers.get('range');
    const canCacheLookup = (method === 'GET' || method === 'HEAD') && !isRange && lockedVaryByPath.has(u.pathname);

    if (canCacheLookup) {
      const key = cacheKeyFor(u, lockedVaryByPath.get(u.pathname));
      const hit = cache.get(key);
      if (hit) {
        const hdrs = new Headers(hit.headers);
        hdrs.set('cache-status', '"Netlify Edge"; hit');
        return new Response(method === 'HEAD' ? null : hit.body.slice(), { status: hit.status, headers: hdrs });
      }
    }

    originHits++;
    const res = await handler(req);
    const cdnCc = res.headers.get('netlify-cdn-cache-control') || '';
    if (method === 'GET' && res.status === 200 && /\bpublic\b/i.test(cdnCc) && !isRange) {
      const respVary = res.headers.get('netlify-vary') || '';
      // Netlify consistency rule: first cached response's Netlify-Vary wins for this URL path.
      if (!lockedVaryByPath.has(u.pathname)) lockedVaryByPath.set(u.pathname, respVary);
      const effectiveVary = lockedVaryByPath.get(u.pathname);
      const key = cacheKeyFor(u, effectiveVary);
      const body = new Uint8Array(await res.arrayBuffer());
      const hdrs = new Headers(res.headers);
      hdrs.set('netlify-vary', effectiveVary);
      cache.set(key, { status: res.status, headers: hdrs, body });
      const outHdrs = new Headers(hdrs);
      outHdrs.set('cache-status', '"Netlify Edge"; fwd=miss');
      return new Response(body.slice(), { status: res.status, headers: outHdrs });
    }
    return res;
  }

  return { request, lockedVaryByPath, cache, getOriginHits: () => originHits };
}

// 1. Verify gallery.mjs exports isolated path routes for img & vid alongside /api/gallery.
{
  assert(Array.isArray(galleryConfig.path), 'gallery.mjs config.path must be an array of routes');
  assert(galleryConfig.path.includes('/api/gallery'), 'must keep /api/gallery');
  assert(galleryConfig.path.includes('/api/gallery/img/:id'), 'must expose /api/gallery/img/:id');
  assert(galleryConfig.path.includes('/api/gallery/vid/:id'), 'must expose /api/gallery/vid/:id');
  console.log('PASS: gallery.mjs exposes isolated media routes alongside /api/gallery');
}

// 2. Full Netlify CDN Simulator: replay exact production sequence (listing first, then downloads, then legacy, AND reverse order).
{
  const folderA = '1FolderAlpha000000001';
  const folderB = '1FolderBravo000000002';
  const photoA1 = '1PhotoAlphaOne0000001';
  const photoA2 = '1PhotoAlphaTwo0000002';
  const photoB1 = '1PhotoBravoOne0000003';
  const videoA2 = '1VideoAlphaTwo0000004';
  const sigA1 = hmac('gallery|' + photoA1).slice(0, 22);
  const sigA2 = hmac('gallery|' + photoA2).slice(0, 22);
  const sigB1 = hmac('gallery|' + photoB1).slice(0, 22);
  const sigV2 = hmac('gallery|' + videoA2).slice(0, 22);

  const bytesA1 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x11, 0x11, 0x11, 0xff, 0xd9]);
  const bytesA2 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x22, 0x22, 0x22, 0x22, 0xff, 0xd9]);
  const bytesB1 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x33, 0x33, 0x33, 0x33, 0x33, 0xff, 0xd9]);
  const bytesV2 = new Uint8Array(512);
  for (let i = 0; i < bytesV2.length; i++) bytesV2[i] = (i * 3 + 7) & 0xff;

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('action=list') && u.includes(folderA)) {
      return new Response(JSON.stringify({
        ok: true,
        name: 'Event Alpha',
        folderUrl: 'https://drive.google.com/drive/folders/' + folderA,
        files: [
          { id: photoA2, name: '2_strip.jpg', mime: 'image/jpeg', t: 1700000002000 },
          { id: videoA2, name: '2_gif.mp4', mime: 'video/mp4', t: 1700000002500 },
          { id: photoA1, name: '1_strip.jpg', mime: 'image/jpeg', t: 1700000001000 }
        ]
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('action=list') && u.includes(folderB)) {
      return new Response(JSON.stringify({
        ok: true,
        name: 'Event Bravo',
        folderUrl: 'https://drive.google.com/drive/folders/' + folderB,
        files: [
          { id: photoB1, name: '1_strip.jpg', mime: 'image/jpeg', t: 1700000005000 }
        ]
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes(photoA1)) return new Response(bytesA1, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    if (u.includes(photoA2)) return new Response(bytesA2, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    if (u.includes(photoB1)) return new Response(bytesB1, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    if (u.includes(videoA2)) return new Response(bytesV2, { status: 200, headers: { 'content-type': 'video/mp4' } });
    return new Response('not found', { status: 404 });
  };

  try {
    // --- Scenario A: Listing cached FIRST (exact production sequence that caused the outage) ---
    const cdnA = makeNetlifyCdnSimulator(galleryHandler);

    const listARes = await cdnA.request('https://example.test/api/gallery?f=' + folderA + '&v=' + photoA1);
    assert.equal(listARes.status, 200);
    const listA = await listARes.json();
    assert.equal(listA.name, 'Event Alpha');
    assert.equal(listA.files.length, 3);
    const fA1 = listA.files.find((x) => x.id === photoA1);
    const fA2 = listA.files.find((x) => x.id === photoA2);
    const fV2 = listA.files.find((x) => x.id === videoA2);
    assert.equal(fA1.src, '/api/gallery/img/' + photoA1 + '?s=' + sigA1);
    assert.equal(fA2.src, '/api/gallery/img/' + photoA2 + '?s=' + sigA2);
    assert.equal(fV2.vsrc, '/api/gallery/vid/' + videoA2 + '?s=' + sigV2);

    const listBRes = await cdnA.request('https://example.test/api/gallery?f=' + folderB);
    assert.equal(listBRes.status, 200);
    const listB = await listBRes.json();
    assert.equal(listB.name, 'Event Bravo');
    const fB1 = listB.files[0];
    assert.equal(fB1.src, '/api/gallery/img/' + photoB1 + '?s=' + sigB1);

    // Download Photo A1, Photo A2, Photo B1, Video A2 through simulated Netlify CDN
    const dlA1 = await cdnA.request('https://example.test' + fA1.src);
    const dlA2 = await cdnA.request('https://example.test' + fA2.src);
    const dlB1 = await cdnA.request('https://example.test' + fB1.src);
    const dlV2 = await cdnA.request('https://example.test' + fV2.vsrc);
    assert.deepEqual([...new Uint8Array(await dlA1.arrayBuffer())], [...bytesA1], 'Photo A1 must match bytesA1');
    assert.deepEqual([...new Uint8Array(await dlA2.arrayBuffer())], [...bytesA2], 'Photo A2 must match bytesA2');
    assert.deepEqual([...new Uint8Array(await dlB1.arrayBuffer())], [...bytesB1], 'Photo B1 must match bytesB1');
    assert.deepEqual([...new Uint8Array(await dlV2.arrayBuffer())], [...bytesV2], 'Video A2 must match bytesV2');

    // Repeat request for Photo A1 MUST be a CDN HIT (caching still works!)
    const hitsBefore = cdnA.getOriginHits();
    const dlA1Hit = await cdnA.request('https://example.test' + fA1.src);
    assert.equal(dlA1Hit.headers.get('cache-status'), '"Netlify Edge"; hit');
    assert.equal(cdnA.getOriginHits(), hitsBefore, 'Cached photo must be served from CDN without re-hitting origin');
    assert.deepEqual([...new Uint8Array(await dlA1Hit.arrayBuffer())], [...bytesA1]);

    // Wrong signature on ALREADY-CACHED Photo A1 MUST miss CDN and return 404 (not leak cached photo!)
    const badSigRes = await cdnA.request('https://example.test/api/gallery/img/' + photoA1 + '?s=0000000000000000000000');
    assert.equal(badSigRes.status, 404, 'Bad signature must NEVER hit cached photo');

    // HEAD request on uncached/cached media must not pollute cache
    const headImg = await galleryHandler(new Request('https://example.test/api/gallery/img/' + photoA1 + '?s=' + sigA1, { method: 'HEAD' }));
    assert.equal(headImg.status, 200);
    assert.equal(headImg.headers.get('netlify-cdn-cache-control'), null);
    assert.equal((await headImg.arrayBuffer()).byteLength, 0);

    // HTTP 206 Range request on new video path works even AFTER full 200 video was cached
    const r206 = await cdnA.request('https://example.test' + fV2.vsrc, { headers: { Range: 'bytes=0-3' } });
    assert.equal(r206.status, 206);
    assert.equal(r206.headers.get('content-range'), 'bytes 0-3/512');
    assert.deepEqual([...new Uint8Array(await r206.arrayBuffer())], [...bytesV2.slice(0, 4)]);

    // Legacy ?img= / ?vid= requests on /api/gallery AFTER ?f= ALREADY locked /api/gallery's Netlify-Vary
    const legA1 = await cdnA.request('https://example.test/api/gallery?img=' + photoA1 + '&s=' + sigA1);
    const legA2 = await cdnA.request('https://example.test/api/gallery?img=' + photoA2 + '&s=' + sigA2);
    const legV2 = await cdnA.request('https://example.test/api/gallery?vid=' + videoA2 + '&s=' + sigV2);
    const legBad = await cdnA.request('https://example.test/api/gallery?img=' + photoA1 + '&s=invalid000000000000000');
    assert.equal(legA1.status, 200);
    assert.equal(legA2.status, 200);
    assert.equal(legV2.status, 200);
    assert.equal(legBad.status, 404, 'Legacy bogus signature must return 404 even after valid image cached');
    assert.deepEqual([...new Uint8Array(await legA1.arrayBuffer())], [...bytesA1], 'Legacy Photo A1 must match bytesA1');
    assert.deepEqual([...new Uint8Array(await legA2.arrayBuffer())], [...bytesA2], 'Legacy Photo A2 must NOT collide with A1');
    assert.deepEqual([...new Uint8Array(await legV2.arrayBuffer())], [...bytesV2], 'Legacy Video A2 must NOT collide with A1');

    // --- Scenario B: Reverse order — legacy ?img= cached FIRST before any ?f= listing ---
    const cdnB = makeNetlifyCdnSimulator(galleryHandler);
    const revImg = await cdnB.request('https://example.test/api/gallery?img=' + photoA1 + '&s=' + sigA1);
    assert.equal(revImg.status, 200);
    assert.deepEqual([...new Uint8Array(await revImg.arrayBuffer())], [...bytesA1]);

    const revListA = await (await cdnB.request('https://example.test/api/gallery?f=' + folderA)).json();
    const revListB = await (await cdnB.request('https://example.test/api/gallery?f=' + folderB)).json();
    assert.equal(revListA.name, 'Event Alpha', 'Folder A listing must not collide with cached ?img=');
    assert.equal(revListB.name, 'Event Bravo', 'Folder B listing must not collide with Folder A');

    // Unknown subpath under /api/gallery/... returns 404
    const rUnknown = await galleryHandler(new Request('https://example.test/api/gallery/img/short?s=x'));
    assert.equal(rUnknown.status, 404);

    // Static invariants on gallery.mjs and guestview.mjs
    const galFnSrc = readFileSync(join(ROOT, 'netlify', 'functions', 'gallery.mjs'), 'utf8');
    assert(galFnSrc.includes("const LEGACY_VARY = 'query=f|v|rove|spin|k|img|vid|s';"));
    assert(!galFnSrc.includes("'query=img'") && !galFnSrc.includes("'query=vid'") && !galFnSrc.includes("'query=f|v|rove|spin|k'"));
    assert(guestviewSrc.includes("'/api/gallery/img/' + encodeURIComponent(x.id) + '?s=' + sigOf(x.id)"));
    assert(guestviewSrc.includes("'/api/gallery/vid/' + encodeURIComponent(x.id) + '?s=' + sigOf(x.id)"));
    assert(guestviewSrc.includes('/\\.(mp4|mov|m4v|webm)$/i.test(x.name'));

    console.log('PASS: Full Netlify CDN simulator (forward, reverse, legacy, bad-sig, HEAD, Range) verified');
  } finally {
    globalThis.fetch = origFetch;
  }
}

// 3. Real local HTTP server end-to-end test: fetch gallery listing -> download each file -> buildZip -> inspect ZIP entries!
{
  const photo1 = '1HttpPhotoOne00000001';
  const photo2 = '1HttpPhotoTwo00000002';
  const folder = '1HttpFolder0000000003';
  const b1 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xaa, 0xbb, 0xcc, 0xdd, 0xff, 0xd9]);
  const b2 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x10, 0x20, 0x30, 0x40, 0x50, 0xff, 0xd9]);

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1:')) return origFetch(url, init);
    if (u.includes('action=list')) {
      return new Response(JSON.stringify({
        ok: true,
        name: 'HTTP Test Event',
        folderUrl: 'https://drive.google.com/drive/folders/' + folder,
        files: [
          { id: photo2, name: '2_strip.jpg', mime: 'image/jpeg', t: 1700000002000 },
          { id: photo1, name: '1_strip.jpg', mime: 'image/jpeg', t: 1700000001000 }
        ]
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes(photo1)) return new Response(b1, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    if (u.includes(photo2)) return new Response(b2, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    return new Response('not found', { status: 404 });
  };

  const cdn = makeNetlifyCdnSimulator(galleryHandler);
  const server = http.createServer(async (req, res) => {
    const fullUrl = 'http://127.0.0.1:' + server.address().port + req.url;
    const webRes = await cdn.request(fullUrl, { method: req.method, headers: req.headers });
    res.writeHead(webRes.status, Object.fromEntries(webRes.headers.entries()));
    res.end(Buffer.from(await webRes.arrayBuffer()));
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;

  try {
    // Extract real helper functions (isVideoFile, isGif, fileName, fetchPhoto, CRC, crc32, buildZip) from public/gallery/index.html
    const helpersMatch = galHtml.match(/function isVideoFile\(f\)\{[\s\S]*?function isGuestbook\(f\)\{[^\n]+\}/);
    const dlHelpersMatch = galHtml.match(/function fileName\(f, i\)\{[\s\S]*?return new Blob\(parts\.concat\(central, \[end\.buffer\]\), \{ type: 'application\/zip' \}\);\n  \}/);
    assert(helpersMatch && dlHelpersMatch, 'Could not extract gallery download/zip helpers');

    const box = {
      fetch: (url, init) => origFetch(String(url).startsWith('/') ? base + url : url, init),
      Blob, Uint8Array, Uint32Array, ArrayBuffer, DataView, TextEncoder, Date, Error, String
    };
    vm.runInNewContext(
      helpersMatch[0] + '\n' + dlHelpersMatch[0] + '\nthis.api = { fileName, fetchPhoto, crc32, buildZip };',
      box
    );

    const listRes = await origFetch(base + '/api/gallery?f=' + folder);
    const listing = await listRes.json();
    assert.equal(listing.files.length, 2);

    // Download each photo via the real fetchPhoto() and pack with real buildZip()
    const entries = [];
    for (let i = 0; i < listing.files.length; i++) {
      const f = listing.files[i];
      const blob = await box.api.fetchPhoto(f);
      const u8 = new Uint8Array(await blob.arrayBuffer());
      entries.push({ name: box.api.fileName(f, i), blob, size: u8.length, crc: box.api.crc32(u8) });
    }
    const zipBlob = box.api.buildZip(entries);
    const zipBuf = Buffer.from(await zipBlob.arrayBuffer());

    // Parse local file headers inside the generated ZIP and verify exact distinct photo bytes!
    const parsed = {};
    let off = 0;
    while (off + 30 <= zipBuf.length && zipBuf.readUInt32LE(off) === 0x04034b50) {
      const compSize = zipBuf.readUInt32LE(off + 18);
      const nameLen = zipBuf.readUInt16LE(off + 26);
      const extraLen = zipBuf.readUInt16LE(off + 28);
      const name = zipBuf.subarray(off + 30, off + 30 + nameLen).toString('utf8');
      const dataStart = off + 30 + nameLen + extraLen;
      parsed[name] = [...zipBuf.subarray(dataStart, dataStart + compSize)];
      off = dataStart + compSize;
    }
    assert.deepEqual(parsed['1_strip.jpg'], [...b1], 'ZIP entry 1_strip.jpg must contain exact photo 1 bytes');
    assert.deepEqual(parsed['2_strip.jpg'], [...b2], 'ZIP entry 2_strip.jpg must contain exact photo 2 bytes');

    // Verify fetchPhoto() rejects mismatched MIME type (e.g., JSON or wrong media kind)
    await assert.rejects(
      () => box.api.fetchPhoto({ id: photo1, name: '1_strip.jpg', mime: 'image/jpeg', src: '/api/gallery?f=' + folder }),
      /Unexpected type/,
      'fetchPhoto must reject non-image responses when downloading an image'
    );

    console.log('PASS: End-to-end HTTP + fetchPhoto() + buildZip() produced exact distinct files in ZIP');
  } finally {
    await new Promise((r) => server.close(r));
    globalThis.fetch = origFetch;
  }
}

// 4. Verify public/gallery/index.html & public/station/index.html script syntax + session filter + live-refresh viewer pin.
{
  for (const [name, html] of [['public/gallery/index.html', galHtml], ['public/station/index.html', stHtml]]) {
    const re = /<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi;
    let m, c = 0;
    while ((m = re.exec(html)) !== null) {
      if (!m[1].trim()) continue;
      new vm.Script(m[1], { filename: name + '#script-' + (++c) });
    }
    assert(c >= 1, 'Expected executable script in ' + name);
  }

  // 4a. Session prefix filter must NOT leak session 10, 11, 100 into ?session=1 (or BONUS_10 into BONUS_1)
  const prefMatch = galHtml.match(/function getSessionPrefix\(filename\) \{[\s\S]*?\n      \}/);
  assert(prefMatch, 'Missing getSessionPrefix in public/gallery/index.html');
  const filterMatch = galHtml.match(/var targetPrefix = getSessionPrefix\(SESSION\);[\s\S]*?\}\);/);
  assert(filterMatch, 'Missing session filter block in public/gallery/index.html');

  function runSessionFilter(session, names) {
    const box = { SESSION: session, j: { files: names.map((n, i) => ({ id: 'id' + i, name: n })) } };
    vm.runInNewContext(prefMatch[0] + '\n' + filterMatch[0], box);
    return box.j.files.map((f) => f.name);
  }

  const allFiles = [
    '1_strip.jpg', '1_solo_1.jpg', '1_gif.mp4', '1_myframe.jpg', '1_cut_1_left.jpg',
    '10_strip.jpg', '11_strip.jpg', '19_solo_1.jpg', '100_strip.jpg',
    '2_strip.jpg', '20_strip.jpg',
    'BONUS_1_strip.jpg', 'BONUS_1_myframe.jpg', 'BONUS_10_strip.jpg'
  ];
  assert.deepEqual(
    runSessionFilter('1', allFiles),
    ['1_strip.jpg', '1_solo_1.jpg', '1_gif.mp4', '1_myframe.jpg', '1_cut_1_left.jpg'],
    '?session=1 must match ONLY session 1 files (never 10, 11, 19, 100)'
  );
  assert.deepEqual(
    runSessionFilter('2', allFiles),
    ['2_strip.jpg'],
    '?session=2 must match ONLY session 2 files (never 20)'
  );
  assert.deepEqual(
    runSessionFilter('BONUS_1', allFiles),
    ['BONUS_1_strip.jpg', 'BONUS_1_myframe.jpg'],
    '?session=BONUS_1 must match ONLY BONUS_1 files (never BONUS_10)'
  );

  // Also test station/index.html getSessionPrefix matches identically
  const stPrefMatch = stHtml.match(/function getSessionPrefix\(filename\) \{[\s\S]*?\n\}/);
  assert(stPrefMatch, 'Missing getSessionPrefix in public/station/index.html');
  const stBox = {};
  vm.runInNewContext(stPrefMatch[0] + '\nthis.fn = getSessionPrefix;', stBox);
  assert.equal(stBox.fn('1_strip.jpg'), '1');
  assert.equal(stBox.fn('10_strip.jpg'), '10');
  assert.equal(stBox.fn('1_myframe.jpg'), '1');
  assert.equal(stBox.fn('BONUS_1_myframe.jpg'), 'BONUS_1');
  assert.equal(stBox.fn('BONUS_10_strip.jpg'), 'BONUS_10');
  console.log('PASS: ?session= filter & station getSessionPrefix isolate sessions cleanly');

  // 4b. Viewer pin: when background refresh prepends a newer guest's photo, cur shifts to keep the viewed photo pinned!
  const syncMatch = galHtml.match(/function syncOpenViewerAfterRender\(\)\{[\s\S]*?\n  \}/);
  assert(syncMatch, 'Missing syncOpenViewerAfterRender in public/gallery/index.html');
  assert(galHtml.includes('var f = curFile || view[cur];'), 'Download/print handlers must use pinned curFile');
  assert(galHtml.includes("cache: 'default'"), 'fetchPhoto must not use force-cache');

  const els = {
    vCount: { textContent: '' },
    vDownload: { href: '' },
    vPrev: { style: { visibility: '' } },
    vNext: { style: { visibility: '' } }
  };
  const photoMine = { id: '1MyPhotoId000000001', name: '5_strip.jpg' };
  const photoNextGuest = { id: '1NextGuestId0000002', name: '6_strip.jpg' };
  const pinBox = {
    $: (id) => els[id],
    downloadUrl: (f) => 'https://drive.google.com/uc?export=download&id=' + f.id,
    viewerLabel: 'Your photo',
    cur: 0,
    curFile: photoMine,
    view: [photoNextGuest, photoMine] // new photo prepended at index 0 during auto-refresh!
  };
  vm.runInNewContext(syncMatch[0] + '\nsyncOpenViewerAfterRender();', pinBox);
  assert.equal(pinBox.cur, 1, 'cur must shift from 0 to 1 so viewer stays pinned to the viewed photo');
  assert.equal(pinBox.curFile.id, photoMine.id, 'curFile must remain pinned to the guest photo');
  assert.equal(els.vCount.textContent, 'Your photo · 2 of 2');
  assert(els.vDownload.href.includes(photoMine.id), 'vDownload.href must keep pointing to the guest photo');
  assert.equal(els.vPrev.style.visibility, '');
  assert.equal(els.vNext.style.visibility, 'hidden');
  console.log('PASS: Viewer stays pinned to the viewed photo when new event photos arrive during refresh');
}
