// What the guest does: reads the QR on a picture of the phone's screen, opens it in Chrome at phone size, waits for the video and
// downloads it.   node guest.mjs <screenshot.png> <name for the pictures> [online|wifi]
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const req = createRequire(process.cwd() + '/'), { PNG } = req('pngjs'), jsQR = req('jsqr'), { chromium } = req('playwright-core');
const [, , shot, name, want = 'online'] = process.argv, BASE = 'http://127.0.0.1:' + (process.env.PB_PORT || 8131);
const say = (ok, t, x = '') => { console.log((ok ? 'PASS: ' : 'FAIL: ') + name + ': ' + t + (ok ? '' : '  -> ' + x)); if (!ok) process.exitCode = 1; return ok; };
const png = PNG.sync.read(readFileSync(shot)); let qr = null;
for (const f of [1, 2, 3]) {        // big screens: also try smaller copies of the picture
  const w = Math.floor(png.width / f), h = Math.floor(png.height / f), d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) d[(y * w + x) * 4 + c] = png.data[(y * f * png.width + x * f) * 4 + c];
  qr = jsQR(d, w, h); if (qr) break;
}
if (!say(!!qr, 'the QR on the screen can be read', shot)) process.exit(1);
console.log('  QR says: ' + qr.data);
if (want === 'wifi') { say(/^http:\/\/(10|172|192)\.[\d.]+:\d+\/e\//.test(qr.data) && !/8131/.test(qr.data), 'it is the booth Wi-Fi link', qr.data); process.exit(); }
const m = /^http:\/\/[^/]+(\/p\/[A-Za-z0-9_-]{16,40}\?v=1)$/.exec(qr.data);
if (!say(!!m, "it is the guest's own online page", qr.data)) process.exit(1);
const b = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] }), c = await b.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' }), p = await c.newPage();
const drive = async (r) => { const u = r.request().url(), id = (/\/d\/([^/]+)/.exec(u) || /[?&]id=([^&]+)/.exec(u) || [])[1]; const x = await fetch(BASE + '/drive/' + id + '?test=1' + (/export=download/.test(u) ? '&dl=1' : '')); await r.fulfill({ status: x.status, headers: Object.fromEntries(x.headers), body: Buffer.from(await x.arrayBuffer()) }); };
await c.route(/drive\.google\.com|drive\.usercontent/, drive);
const pend = () => p.locator('text=Your video is on its way').isVisible().catch(() => false), dl = p.locator('#vDownload');
await p.goto(BASE + m[1]); await p.waitForTimeout(1500);
const early = await pend(); await p.screenshot({ path: name + '-guest-1.png' });
console.log('  opened while still sending: ' + early);
await dl.waitFor({ state: 'visible', timeout: Number(process.env.PB_WAIT || 150) * 1000 }).then(() => say(true, 'the video comes up by itself on the page'), (e) => say(false, 'the video comes up by itself on the page', e.message.split('\n')[0]));
const playing = await p.waitForFunction(() => { const v = document.getElementById('vVid'); return !v.classList.contains('hidden') && v.readyState >= 3 && v.currentTime > 0.3; }, null, { timeout: 30000 }).then(() => true, () => false);
say(playing, 'and plays at once'); await p.screenshot({ path: name + '-guest-2.png' });
if (process.exitCode) { await b.close(); process.exit(); }
const [file] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), dl.click()]), bytes = readFileSync(await file.path()), sha = createHash('sha256').update(bytes).digest('hex');
const st = await (await fetch(BASE + '/state?test=1')).json(), up = st.uploads.find((x) => x.sha === sha);
writeFileSync(name + '-video.mp4', bytes);
say(!st.tooBig, 'no reply was too big for Netlify', st.tooBig);
say(!!up && bytes.length > 20000, 'Download saves the whole video, exactly as the phone sent it', bytes.length + ' bytes');
console.log('  ' + (bytes.length / 1e6).toFixed(1) + ' MB, ' + (up ? up.seconds.toFixed(0) + ' s to send' : ''));
await p.keyboard.press('Escape'); await p.locator('#vClose').click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(500); await p.screenshot({ path: name + '-guest-3.png' });
say(!(await p.locator('#othersBtn').isVisible()), "no button to the other guests' videos");
await b.close();
