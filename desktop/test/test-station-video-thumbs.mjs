// Sharing Station / event gallery: a 360 video's grid tile is a small still JPEG (/t/<video>), not a <video> that downloads
// part of the whole MP4 (iPad Safari left later tiles black and the tapped video loaded slowly). Needs desktop/build/ffmpeg.
// Run from desktop/: node test/test-station-video-thumbs.mjs   (optional: KEEP=1 leaves the server running for a browser check)
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as SPIN from '../lib/spin.mjs';
import { initPhotos, driveRequest, startShareServer, stopShareServer } from '../lib/photos.mjs';

const DESKTOP = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = join(DESKTOP, '..');
const tmp = mkdtempSync(join(tmpdir(), 'pb4u-vthumb-test-'));
SPIN.configure({ buildDir: join(DESKTOP, 'build'), temp: join(tmp, 'spin-temp') });
const ff = await SPIN.findFfmpeg();
if (!ff) { console.log('SKIP: no ffmpeg (run npm run prepare in desktop/ first)'); process.exit(0); }

function makeClip(out, seconds) {
  const r = spawnSync(ff, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=30', '-t', String(seconds),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { windowsHide: true });
  assert.equal(r.status, 0, 'ffmpeg test clip: ' + String(r.stderr || ''));
  return readFileSync(out);
}

let port = 0;
try {
  mkdirSync(join(tmp, 'data'), { recursive: true });
  initPhotos({
    root: join(tmp, 'photos'), dataDir: join(tmp, 'data'),
    // same shape as desktop/main.mjs (photos would use nativeImage there)
    makeThumb: async (f) => (/\.(mp4|m4v|mov|webm)$/i.test(f) ? SPIN.videoPoster(f, 360) : null)
  });
  port = await startShareServer();
  const base = 'http://127.0.0.1:' + port;

  const clips = [];
  for (let i = 1; i <= 6; i++) {
    const buf = makeClip(join(tmp, 'c' + i + '.mp4'), i === 6 ? 0.5 : 4);   // last one shorter than the 1 s mark
    const saved = await driveRequest({ folderKey: '360 Thumb Test', filename: 'spin' + i + '_360.mp4', buffer: buf });
    assert.equal(saved.ok, true, 'save clip ' + i);
    clips.push({ name: 'spin' + i + '_360.mp4', slug: saved.folderUrl.replace('pb4u-local:', ''), size: buf.length });
  }
  const slug = clips[0].slug;

  // 1. /t/<video> is a small JPEG (both normal and sub-1 s clips)
  for (const c of clips) {
    const r = await fetch(base + '/e/' + slug + '/t/' + encodeURIComponent(c.name));
    assert.equal(r.status, 200, 'thumb status for ' + c.name);
    assert.equal(r.headers.get('content-type'), 'image/jpeg', 'thumb type for ' + c.name);
    const b = Buffer.from(await r.arrayBuffer());
    assert.equal(b[0], 0xff); assert.equal(b[1], 0xd8);
    assert.ok(b.length < 60000, 'thumb should be small, got ' + b.length);
    // portrait clip -> portrait still, shortest side 360 (same as photo previews)
    const w = b.readUInt16BE(b.indexOf(Buffer.from([0xff, 0xc0])) + 7), h = b.readUInt16BE(b.indexOf(Buffer.from([0xff, 0xc0])) + 5);
    assert.equal(w, 360, 'still width'); assert.ok(w < h, 'still stays portrait');
  }
  // cached in .thumbs, made once
  const tf = join(tmp, 'photos');
  const thumbsDir = spawnSync('cmd', ['/c', 'dir', '/s', '/b', tf + '\\*.jpg'], { encoding: 'utf8' }).stdout || '';
  assert.ok(/\.thumbs/i.test(thumbsDir), 'stills kept in .thumbs');

  // 2. A video whose still cannot be made answers 404, never the whole video
  const bad = await driveRequest({ folderKey: '360 Thumb Test', filename: 'broken_360.mp4', buffer: Buffer.from('not a video at all') });
  assert.equal(bad.ok, true);
  const rb = await fetch(base + '/e/' + slug + '/t/broken_360.mp4');
  assert.equal(rb.status, 404, 'broken video thumb must be 404');

  // 3. The station page and event gallery use still <img> tiles with a <video> fallback, and the modal video has a poster
  const st = await (await fetch(base + '/station/' + slug)).text();
  assert.ok(st.includes('<img class="vthumb" src="\' + f.thumbUrl'), 'station grid uses still images for videos');
  assert.ok(!st.includes('#t=0.1" preload="metadata" muted playsinline></video><div class="play-pill">'), 'no <video> grid tiles left');
  assert.ok(st.includes("img.vthumb") && st.includes("addEventListener('error'"), 'station has the <video> fallback');
  assert.ok(st.includes("' poster=\"' + it.thumbUrl"), 'modal video shows the still while it loads');
  const list = await (await fetch(base + '/station/' + slug + '/list')).json();
  assert.ok(list.files.every((f) => f.thumbUrl && f.thumbUrl.includes('/t/')), 'every item has a thumbUrl');
  const gal = await (await fetch(base + '/e/' + slug + '/')).text();
  assert.ok(gal.includes('/t/spin1_360.mp4" data-v="/e/' + slug + '/f/spin1_360.mp4" onerror="'), 'event gallery uses still images for videos');
  assert.ok(!/<video[^>]+\/f\/spin1_360\.mp4/.test(gal), 'event gallery has no <video> tiles');

  // 4. Android + iPhone station copies match
  for (const p of ['android/app/src/main/assets/share/station.html', 'ios/photobooth4u/station.html']) {
    const s = readFileSync(join(ROOT, p), 'utf8');
    assert.ok(s.includes('<img class="vthumb" src="\' + f.thumbUrl') && s.includes("img.vthumb") && s.includes("' poster=\"' + it.thumbUrl"), p + ' updated');
  }
  const kt = readFileSync(join(ROOT, 'android/app/src/main/java/com/photobooth4u/booth/LocalShareServer.kt'), 'utf8');
  assert.ok(kt.includes('videoThumbFor') && kt.includes('MediaMetadataRetriever'), 'Android server makes video stills');
  const sw = readFileSync(join(ROOT, 'ios/photobooth4u/LocalShareServer.swift'), 'utf8');
  assert.ok(sw.includes('videoThumbJpeg') && sw.includes('AVAssetImageGenerator'), 'iOS server makes video stills');

  console.log('PASS: 360 video stills for Sharing Station + event gallery (' + clips.length + ' clips, slug ' + slug + ', port ' + port + ')');
  if (process.env.KEEP) { console.log('KEEP: ' + base + '/station/' + slug); await new Promise(() => {}); }
} finally {
  if (!process.env.KEEP) {
    try { await stopShareServer(); } catch { /* ignore */ }
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
