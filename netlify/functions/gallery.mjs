import { safe, json, hmac, DRIVE_SCRIPT_URL, getSettings, printReqOn, guestViewMode, opKeyOf } from '../lib/core.mjs';

// Backs the online gallery (/g/<Drive folder id>).
//   GET /api/gallery?f=<folder id>              -> the folder's photos (via the Apps Script relay)
//   GET /api/gallery/img/<file id>?s=<sig>      -> one listed photo's bytes (isolated path per file)
//   GET /api/gallery/vid/<file id>?s=<sig>      -> one listed video's bytes (with HTTP 206 Range)
//   GET /api/gallery?img=<id>&s=<sig> (legacy)  -> kept for already-open tabs / backwards compatibility
//   GET /api/gallery?vid=<id>&s=<sig> (legacy)  -> kept for already-open tabs / backwards compatibility
// Only files listed by the relay get a signature, so this can't be used to fetch any other
// Drive file. Listings are cached on Netlify's CDN for a few seconds, so a crowd scanning the
// same QR at once costs one Drive lookup.
// IMPORTANT (Netlify CDN Netlify-Vary consistency rule):
// Every cached response from the SAME URL path MUST return the exact same Netlify-Vary header;
// otherwise the first cached response's Netlify-Vary wins and later differing ones are ignored,
// causing different ?img= / ?vid= requests to collide on one cached file.
const ID_RE = /^[A-Za-z0-9_-]{10,80}$/;
const MEDIA_PATH_RE = /^\/api\/gallery\/(img|vid)\/([A-Za-z0-9_-]{10,80})\/?$/;
const MAX_BYTES = 30 * 1024 * 1024;
const LEGACY_VARY = 'query=f|v|rove|spin|k|img|vid|s';
const MEDIA_VARY = 'query=s|v';
// A file's version ("v"): its size from the Drive relay (an upload with Drive's "Manage versions" changes it), or
// its last-updated time if the relay sends one (m). It is part of the signed media URL, so a replaced file gets a
// new URL and skips every old cached copy (Netlify's CDN keeps one for up to 7 days, the guest's browser 1 day).
// Signed with the file id, so a made-up v cannot be used to skip the cache and fetch from Drive again and again.
// URLs without v (older listings, guestview.mjs) keep working with the plain id signature.
const VER_RE = /^[A-Za-z0-9_-]{1,40}$/;
const verOf = (x) => { const v = String((x && (x.m || x.size)) || ''); return VER_RE.test(v) ? v : ''; };
const sigOf = (id, v) => hmac('gallery|' + id + (v ? '|' + v : '')).slice(0, 22);
const mediaQs = (id, v) => (v ? 'v=' + v + '&' : '') + 's=' + sigOf(id, v);
const imgUrl = (id, v) => '/api/gallery/img/' + encodeURIComponent(id) + '?' + mediaQs(id, v);
const vidUrl = (id, v) => '/api/gallery/vid/' + encodeURIComponent(id) + '?' + mediaQs(id, v);
const sigOk = (id, sig, v) => ID_RE.test(id) && (!v || VER_RE.test(v)) && sig === sigOf(id, v);

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

async function serveImage(id, sig, req, vary, v = '') {
  if (!sigOk(id, sig, v)) return notFound();
  let r;
  try { r = await fetch('https://drive.google.com/uc?export=download&id=' + encodeURIComponent(id), { redirect: 'follow' }); }
  catch { return notFound(); }
  const type = (r.headers.get('content-type') || '').split(';')[0].trim();
  if (!r.ok || !/^image\/(png|jpeg|webp|gif)$/.test(type)) return notFound();
  const buf = await r.arrayBuffer();
  if (buf.byteLength > MAX_BYTES) return notFound();
  const isHead = req && req.method === 'HEAD';
  const headers = {
    'content-type': type,
    'content-length': String(buf.byteLength),
    'x-content-type-options': 'nosniff',
    'cache-control': isHead ? 'no-store' : 'public, max-age=86400'
  };
  if (!isHead) {
    headers['netlify-cdn-cache-control'] = 'public, durable, max-age=604800';
    headers['netlify-vary'] = vary;
  }
  return new Response(isHead ? null : buf, { status: 200, headers });
}

// A session's short video for the moving-picture page (/ar/<code>) and native MP4 GIF / guestbook
// playback in the online gallery: same signature rule as images, so only listed files can be fetched.
// Supports HTTP Range requests (206 Partial Content) so iOS Safari plays <video> inline immediately.
async function serveVideo(id, sig, req, vary, v = '') {
  if (!sigOk(id, sig, v)) return notFound();
  let r;
  try { r = await fetch('https://drive.google.com/uc?export=download&id=' + encodeURIComponent(id), { redirect: 'follow' }); }
  catch { return notFound(); }
  const type = (r.headers.get('content-type') || '').split(';')[0].trim();
  if (!r.ok || !/^video\/(mp4|webm|quicktime|x-m4v)$/.test(type)) return notFound();
  const buf = await r.arrayBuffer();
  const total = buf.byteLength;
  if (!total || total > MAX_BYTES) return notFound();
  const isHead = req && req.method === 'HEAD';
  const range = req && req.headers ? req.headers.get('range') : null;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
    if (!m || (m[1] === '' && m[2] === '')) {
      return new Response(null, { status: 416, headers: { 'content-range': 'bytes */' + total, 'accept-ranges': 'bytes' } });
    }
    let start, end;
    if (m[1] === '') {
      const suffix = Math.min(total, Number(m[2]));
      if (!Number.isFinite(suffix) || suffix <= 0) {
        return new Response(null, { status: 416, headers: { 'content-range': 'bytes */' + total, 'accept-ranges': 'bytes' } });
      }
      start = total - suffix;
      end = total - 1;
    } else {
      start = Number(m[1]);
      end = m[2] === '' ? total - 1 : Math.min(total - 1, Number(m[2]));
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
      return new Response(null, { status: 416, headers: { 'content-range': 'bytes */' + total, 'accept-ranges': 'bytes' } });
    }
    const slice = isHead ? null : buf.slice(start, end + 1);
    return new Response(slice, {
      status: 206,
      headers: {
        'content-type': type,
        'accept-ranges': 'bytes',
        'content-range': 'bytes ' + start + '-' + end + '/' + total,
        'content-length': String(end - start + 1),
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, max-age=3600',
        'vary': 'Range'
      }
    });
  }
  const headers = {
    'content-type': type,
    'accept-ranges': 'bytes',
    'content-length': String(total),
    'x-content-type-options': 'nosniff',
    'cache-control': isHead ? 'no-store' : 'public, max-age=86400'
  };
  if (!isHead) {
    headers['netlify-cdn-cache-control'] = 'public, durable, max-age=604800';
    headers['netlify-vary'] = vary;
  }
  return new Response(isHead ? null : buf, { status: 200, headers });
}

export default safe(async (req) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return json({ error: 'Method not allowed' }, 405);
  const u = new URL(req.url);
  const mediaMatch = MEDIA_PATH_RE.exec(u.pathname);
  if (mediaMatch) {
    const kind = mediaMatch[1], id = mediaMatch[2], sig = u.searchParams.get('s') || '', v = u.searchParams.get('v') || '';
    return kind === 'img'
      ? serveImage(id, sig, req, MEDIA_VARY, v)
      : serveVideo(id, sig, req, MEDIA_VARY, v);
  }
  if (u.pathname !== '/api/gallery' && u.pathname !== '/api/gallery/') return notFound();
  const img = u.searchParams.get('img');
  if (img) return serveImage(img, u.searchParams.get('s') || '', req, LEGACY_VARY);
  const vid = u.searchParams.get('vid');
  if (vid) return serveVideo(vid, u.searchParams.get('s') || '', req, LEGACY_VARY);
  if (req.method === 'HEAD') return json({ error: 'Method not allowed' }, 405);

  const f = u.searchParams.get('f') || '';
  if (!ID_RE.test(f)) return json({ ok: false, error: 'not-found' }, 404);
  // An event set to "guests see only their own photos" lists nothing without the booth's own key (the booth's
  // phone-photo lookup, rove=1, is not a guest list and stays open).
  if (u.searchParams.get('rove') !== '1' && u.searchParams.get('spin') !== '1' && (await guestViewMode(f)) === 'only' && u.searchParams.get('k') !== opKeyOf(f)) {
    return json({ ok: false, error: 'private' }, 403);
  }
  let data = null;
  try {
    const r = await fetch(DRIVE_SCRIPT_URL + '?action=list&folder=' + encodeURIComponent(f), { redirect: 'follow' });
    data = await r.json();
  } catch {
    return json({ ok: false, error: 'busy' }, 502);
  }
  // An Apps Script without the gallery code answers {ok:true, message} with no files.
  if (!data || !data.ok || !Array.isArray(data.files)) {
    return json({ ok: false, error: data && data.ok ? 'not-ready' : 'not-found' }, data && data.ok ? 503 : 404);
  }
  // Photos a roving photographer's phone sent (named rove_…) are the booth's raw material, not the guests' pictures:
  // the booth asks for just those with &rove=1, and the guests' gallery never lists them.
  const wantRove = u.searchParams.get('rove') === '1';
  const isRove = (n) => /^rove_/i.test(String(n || ''));
  // 360 videos a phone sent to the booth's 360 desk (named spin_…): the booth asks for just those with &spin=1.
  const wantSpin = u.searchParams.get('spin') === '1';
  const isSpin = (n) => /^spin_/i.test(String(n || ''));
  // Videos are listed too, but never relayed here (too big): the page plays them with Drive's own player.
  const files = data.files.filter((x) => x && ID_RE.test(x.id) && /^(image\/(png|jpeg|webp|gif)|video\/(mp4|quicktime|webm|x-m4v))$/.test(x.mime || '') && (wantSpin ? isSpin(x.name) && /^video\//.test(x.mime) : wantRove ? isRove(x.name) && /^image\//.test(x.mime) : !isRove(x.name))).slice(0, 2000).map((x) => ({
    id: x.id,
    name: String(x.name || '').slice(0, 120),
    mime: x.mime,
    t: Number(x.t) || 0,
    src: /^video\//.test(x.mime) ? '' : imgUrl(x.id, verOf(x)),
    vsrc: /^video\//.test(x.mime) ? vidUrl(x.id, verOf(x)) : undefined
  }));
  return new Response(JSON.stringify({
    ok: true,
    name: String(data.name || 'Photos').slice(0, 120),
    folderUrl: /^https:\/\/drive\.google\.com\//.test(data.folderUrl || '') ? data.folderUrl : 'https://drive.google.com/drive/folders/' + f,
    until: Number(data.until) || null,
    qr: (await getSettings().catch(() => ({}))).galleryQr !== false,   // Admin → Guest QR codes
    printReq: await printReqOn(f),                                      // the booth lets guests ask for a print
    files
  }), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'netlify-cdn-cache-control': 'public, max-age=15, stale-while-revalidate=45',
      'netlify-vary': LEGACY_VARY
    }
  });
});

export const config = { path: ['/api/gallery', '/api/gallery/img/:id', '/api/gallery/vid/:id'] };
