// The other devices of a 360 booth, for the 360 app on a simulated phone (see .github/workflows/test-360-reconnect.yml):
//  - a Sharing Station: the phone's own page in Chrome, reached through a link that can be cut      :8142 -> the phone's server
//  - the laptop's 360 desk: the real desktop/lib/photos.mjs, also behind a link that can be cut      :8141 -> the laptop's server
// Control on :8140   /open  /station  /shot?name=  /laptop?start=1  /desk  /cmd?c=start  /cut?link=station|laptop  /join?link=...
import http from 'node:http';
import net from 'node:net';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const req = createRequire(process.cwd() + '/');
const cut = { station: false, laptop: false }, open = { station: new Set(), laptop: new Set() };
let laptopPort = 0, photos, page, browser; const inbox = mkdtempSync(join(tmpdir(), 'inbox-'));
const link = (name, port, target) => net.createServer((a) => {
  if (cut[name] || !target()) return a.destroy();
  const b = net.connect(target(), '127.0.0.1');
  for (const s of [a, b]) { open[name].add(s); s.on('error', () => {}); s.on('close', () => { open[name].delete(s); a.destroy(); b.destroy(); }); }
  a.pipe(b); b.pipe(a);
}).listen(port, '0.0.0.0');
link('station', 8142, () => Number(process.env.PHONE_PORT || 47777));
link('laptop', 8141, () => laptopPort);
const clips = () => readdirSync(inbox).filter((f) => /\.(mp4|mov)$/i.test(f)).map((f) => f + ' ' + statSync(join(inbox, f)).size);
const does = {
  async open() {
    browser ||= await req('playwright-core').chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });
    page ||= await browser.newPage({ viewport: { width: 1180, height: 820 } });
    await page.goto('http://127.0.0.1:8142/station', { timeout: 15000 }); return { ok: true };
  },
  station: () => page.evaluate(() => { const l = document.getElementById('stLost'); return { count: document.getElementById('stCount').textContent, lost: !!l && l.style.display === 'block', files: files.length }; }),
  async shot(q) { await page.screenshot({ path: 'shots/' + q.get('name') + '.png' }); return { ok: true }; },
  // A guest: reads a QR (?from=station, or ?from=<picture of the phone's screen>), opens it at phone size, plays the video and saves it.
  // The phone's own Wi-Fi address cannot be reached from this machine, so ?via=<origin> stands in for it.
  async scan(q) {
    const jsQR = req('jsqr'), from = q.get('from'); let code = null;
    if (from === 'station') {
      const i = await page.evaluate(async () => {
        openModal(files[0]); const m = document.getElementById('mQr'); await m.decode();
        const c = document.createElement('canvas'); c.width = m.naturalWidth; c.height = m.naturalHeight; const x = c.getContext('2d'); x.drawImage(m, 0, 0);
        return { w: c.width, h: c.height, d: [...x.getImageData(0, 0, c.width, c.height).data] };
      });
      code = jsQR(new Uint8ClampedArray(i.d), i.w, i.h);
    } else {
      const p = req('pngjs').PNG.sync.read(readFileSync('shots/' + from + '.png'));
      for (const f of [1, 2, 3]) {
        const w = Math.floor(p.width / f), h = Math.floor(p.height / f), d = new Uint8ClampedArray(w * h * 4);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 4; k++) d[(y * w + x) * 4 + k] = p.data[(y * f * p.width + x * f) * 4 + k];
        if ((code = jsQR(d, w, h))) break;
      }
    }
    if (!code) return { qr: '' };
    const u = new URL(code.data), out = { qr: code.data, host: u.hostname, opens: false, plays: false, saved: 0 };
    if (q.get('read')) return out;
    const c = await browser.newContext({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true, acceptDownloads: true });
    try {
      const g = await c.newPage(), r = await g.goto((q.get('via') || u.origin) + u.pathname + u.search, { timeout: 15000 }); out.opens = r.status() === 200;
      out.plays = await g.waitForFunction(() => { const v = document.querySelector('video'); return v && v.currentTime > 0.2; }, null, { timeout: 20000 }).then(() => true, () => false);
      const [f] = await Promise.all([g.waitForEvent('download', { timeout: 20000 }), g.locator('a[href*="dl=1"]').first().click()]);
      const b = readFileSync(await f.path()); out.saved = b.toString('latin1', 4, 8) === 'ftyp' ? b.length : 0;
    } catch (e) { out.error = String(e).split('\n')[0]; } finally { await c.close(); }
    return out;
  },
  async laptop() {
    photos = await import('../../desktop/lib/photos.mjs');
    const d = mkdtempSync(join(tmpdir(), 'laptop-')); mkdirSync(join(d, 'photos'));
    photos.initPhotos({ root: join(d, 'photos'), dataDir: d }); photos.setSpinDir(inbox);
    photos.spinSendCfgSet({ laptop: 'Test laptop', arm: { trigger: 'manual', stopMode: 'fixed', fixedSec: 4, maxSec: 6, fps: 30 } });
    await photos.startShareServer();
    const u = new URL(photos.spinPreviewBase()); laptopPort = Number(u.port); return { path: u.pathname, laptopPort };
  },
  desk: () => ({ ...photos.spinArmStateNow(), clips: clips() }),
  cmd: (q) => photos.spinArmCmdPush(q.get('c')),
  cut(q) { const n = q.get('link'); cut[n] = true; for (const s of open[n]) s.destroy(); return cut; },
  join(q) { cut[q.get('link')] = false; return cut; }
};
http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x');
  let o; try { o = await does[u.pathname.slice(1)](u.searchParams); } catch (e) { o = { error: String(e).split('\n')[0] }; }
  r.end(JSON.stringify(o ?? null));
}).listen(8140, '127.0.0.1', () => console.log('rig ready'));
