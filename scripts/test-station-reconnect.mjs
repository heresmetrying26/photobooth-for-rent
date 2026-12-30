// 360: the Sharing Station and the TV wall come back by themselves after the booth device was away (asleep, Wi-Fi lost).
// Runs the real pages in a browser against a small server that is closed and opened again.  node scripts/test-station-reconnect.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const A = 'android/app/src/main/java/com/photobooth4u/booth/';

// ---- the apps (wiring only: Swift and Kotlin do not run here) ----
const scene = read('ios/spinarm/SpinArmSceneDelegate.swift');
assert.match(scene, /func sceneDidEnterBackground[\s\S]{0,80}wasBackgrounded = true/);
assert.match(scene, /ensureListening\(forceRestart: true\)/, '360 Arm Cam opens its server again after the background');
const kt = read(A + 'SpinArmActivity.kt');
assert.equal((kt.match(/LanRoute\.open\(/g) || []).length, 3, 'all three laptop calls use the booth Wi-Fi, not mobile data');
assert.doesNotMatch(kt, /openConnection\(/);
assert.match(kt, /if \(store\.sharePort <= 0\) PBLocal\.ensureShareServer/);
console.log('PASS: 360 apps: server opened again, laptop reached over the booth Wi-Fi');

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('SKIP: page checks need Playwright'); process.exit(0); }

// ---- the pages ----
const src = read('desktop/lib/photos.mjs');
const page = (name) => {      // the page function, taken out of the file and run with the event's name
  const i = src.indexOf(`function ${name}(`), e = src.indexOf('\n}\n', src.indexOf('</html>`;', i));
  return new Function('esc', 'QR_JS_CODE', `${src.slice(i, e + 2)}; return ${name}('event-1234', 'Test event', false);`)((s) => s, '');
};
const PAGES = {
  'laptop station': page('stationHtml'),
  'laptop wall': page('wallHtml'),
  'Android station': read('android/app/src/main/assets/share/station.html').replaceAll('__TITLE__', 'Test event'),
  'iPhone / iPad station': read('ios/photobooth4u/station.html').replaceAll('__TITLE__', 'Test event')
};

let html = '', files = [], port = 0, server, mode = 'up';
const clip = (n) => ({ name: n, kind: 'video', url: '/f/' + n, thumb: '/f/' + n, pageUrl: '/p/' + n, mtime: Date.now() - 600000 + files.length });
const socks = new Set();
const up = () => new Promise((ok) => {
  server = http.createServer((q, r) => {
    if (mode === 'hang') return;                         // a request lost on the Wi-Fi: no answer at all
    const u = q.url;
    if (u === '/') { r.setHeader('content-type', 'text/html; charset=utf-8'); return r.end(html); }
    if (/(list|feed)$/.test(u)) { r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify({ ok: true, slug: 'event-1234', name: 'Test event', files, videos: files })); }
    if (/cue$/.test(u)) return r.end('{"ok":true}');
    if (u.endsWith('qr.js')) return r.end('');
    r.statusCode = 404; r.end();
  });
  server.on('connection', (s) => { socks.add(s); s.on('close', () => socks.delete(s)); });
  server.listen(port, '127.0.0.1', () => { port = server.address().port; ok(); });
});
const down = () => new Promise((ok) => { server.close(ok); for (const s of socks) s.destroy(); });

const browser = await chromium.launch();
try {
  for (const [name, body] of Object.entries(PAGES)) {
    html = body; files = []; files = [clip('360_001.mp4')]; mode = 'up';
    await up();
    const p = await browser.newPage({ viewport: { width: 1180, height: 820 } });
    const errors = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.goto(`http://127.0.0.1:${port}/`);
    if (name === 'laptop wall') {
      const srcNow = () => p.evaluate(() => document.getElementById('wallVid').getAttribute('src'));
      files = [clip('360_001.mp4'), clip('360_002.mp4')];
      await p.waitForFunction(() => document.getElementById('wallVid').getAttribute('src'));
      const first = await srcNow();
      await p.waitForFunction((f) => document.getElementById('wallVid').getAttribute('src') !== f, first, { timeout: 12000 });
      await down(); await p.waitForTimeout(4000); const at = await srcNow(); await up();
      await p.waitForFunction((f) => document.getElementById('wallVid').getAttribute('src') !== f, at, { timeout: 12000 });
    } else {
      const lost = p.locator('#stLost');
      await p.waitForFunction(() => /item/.test(document.getElementById('stCount').textContent));
      assert.equal(await lost.isVisible(), false);
      await down();
      await lost.waitFor({ state: 'visible', timeout: 15000 });
      assert.equal(await p.textContent('#stCount'), 'Reconnecting…');
      if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, name.replace(/\W+/g, '-') + '.png') });
      files = [...files, clip('360_002.mp4')].reverse();
      await up();
      await lost.waitFor({ state: 'hidden', timeout: 15000 });
      await p.waitForFunction(() => document.getElementById('modal').classList.contains('open') || getComputedStyle(document.getElementById('modal')).display !== 'none', null, { timeout: 8000 });
      assert.equal(await p.textContent('#stCount'), '2 items', 'the video made while it was away is there');
      mode = 'hang'; await p.waitForTimeout(2500); mode = 'up';      // one lost request, then the Wi-Fi is fine again
      files = [clip('360_003.mp4'), ...files];
      await p.waitForFunction(() => document.getElementById('stCount').textContent === '3 items', null, { timeout: 12000 });
    }
    assert.deepEqual(errors, [], name);
    await p.close(); await down();
    console.log('PASS:', name, 'comes back by itself');
  }
} finally { await browser.close(); }
process.exit(0);
