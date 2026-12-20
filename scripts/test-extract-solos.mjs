// Real headless Chrome end-to-end verification for /extract-solos/
// Tests filename parsing, built-in layout & custom-frame CV detection,
// 1:1 lossless pixel equality, 90-deg rotation, duplicate detection,
// orange date-stamp removal, 300 DPI headers, Store ZIP output, and UI batch flow.
// Run: node scripts/test-extract-solos.mjs
import { strict as assert } from 'node:assert';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HTML = readFileSync(join(ROOT, 'public', 'extract-solos', 'index.html'), 'utf8');
const TOOLS_HTML = readFileSync(join(ROOT, 'tools', 'extract-solo-shots', 'index.html'), 'utf8');

assert.equal(HTML, TOOLS_HTML, 'public/extract-solos/index.html and tools/extract-solo-shots/index.html must match');

function findChrome() {
  // CHROME_PATH wins; then the usual Windows installs (Chrome, Edge); then Linux and macOS installs.
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || candidates[0];
}

async function startServer() {
  const srv = createServer((req, res) => {
    const u = (req.url || '/').split('?')[0];
    if (u === '/extract-solos/' || u === '/extract-solos' || u === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(HTML);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { srv, port: srv.address().port };
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evalAsync(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { ${expr} })()`,
      awaitPromise: true,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      const txt = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'JS eval error';
      throw new Error(txt);
    }
    return res.result?.value;
  }
}

async function main() {
  const { srv, port } = await startServer();
  const userDataDir = mkdtempSync(join(tmpdir(), 'pb-extract-test-'));
  const chromePath = findChrome();
  const chrome = spawn(chromePath, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank'
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let cdp = null;
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Chrome DevTools startup timeout')), 15000);
      let buf = '';
      const onData = (chunk) => {
        buf += chunk.toString();
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timeout);
          chrome.stderr.off('data', onData);
          resolve(m[1]);
        }
      };
      chrome.stderr.on('data', onData);
      chrome.on('exit', (code) => { clearTimeout(timeout); reject(new Error('Chrome exited early: ' + code)); });
    });

    const targets = await (await fetch(wsUrl.replace('ws://', 'http://').replace(/\/devtools\/browser\/.*/, '/json/list'))).json();
    const pageWsUrl = targets.find((t) => t.type === 'page')?.webSocketDebuggerUrl;
    assert.ok(pageWsUrl, 'Found page WebSocket target');

    const ws = new WebSocket(pageWsUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    cdp = new CDP(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/extract-solos/` });
    await new Promise((r) => setTimeout(r, 400));

    const results = await cdp.evalAsync(`
      const API = window.__PBSoloExtractor;
      if (!API) throw new Error('__PBSoloExtractor missing');

      const out = {};

      // 1. Filename parsing
      const p1 = API.parseMasterName('BONUS_12_grid4_cam2_master.png');
      out.parse1 = p1;
      out.solo1 = API.buildSoloFilename(p1, 2, 'png');
      const p2 = API.parseMasterName('3_strip_master.png');
      out.solo2 = API.buildSoloFilename(p2, 1, 'jpg100');
      const ps = API.parseSoloName('BONUS_12_solo_2_cam2.jpg');
      out.parseSolo = ps;

      // Helper: create deterministic photographic canvas with distinct colors/textures
      function makePhoto(w, h, seed) {
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, 'hsl(' + ((seed * 67) % 360) + ', 55%, 48%)');
        g.addColorStop(0.5, 'hsl(' + ((seed * 67 + 45) % 360) + ', 60%, 36%)');
        g.addColorStop(1, 'hsl(' + ((seed * 67 + 110) % 360) + ', 50%, 62%)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        // Add photographic shapes & texture so CV/edges clearly differentiate photo vs solid border
        for (let k = 0; k < 28; k++) {
          ctx.fillStyle = 'hsla(' + ((seed * 97 + k * 29) % 360) + ', 75%, ' + (35 + (k % 4) * 12) + '%, 0.75)';
          const cx = ((k * 73 + seed * 31) % 90 + 5) / 100 * w;
          const cy = ((k * 47 + seed * 53) % 90 + 5) / 100 * h;
          const r = (4 + (k % 6) * 3) / 100 * Math.min(w, h);
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
        }
        return cv;
      }

      async function canvasToFile(cv, name) {
        const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
        return new File([blob], name, { type: 'image/png' });
      }

      async function bitmapFromFile(file) {
        return await createImageBitmap(file);
      }

      function maxPixelDiff(cvA, cvB) {
        if (!cvA || !cvB) return { err: 'missing canvas' };
        if (cvA.width !== cvB.width || cvA.height !== cvB.height) {
          return { err: 'dim mismatch ' + cvA.width + 'x' + cvA.height + ' vs ' + cvB.width + 'x' + cvB.height };
        }
        const a = cvA.getContext('2d').getImageData(0, 0, cvA.width, cvA.height).data;
        const b = cvB.getContext('2d').getImageData(0, 0, cvB.width, cvB.height).data;
        let maxD = 0, diffCnt = 0;
        for (let i = 0; i < a.length; i += 4) {
          const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
          if (d > maxD) maxD = d;
          if (d > 0) diffCnt++;
        }
        return { maxD, diffCnt, w: cvA.width, h: cvA.height };
      }

      // 2. Classic Strip (3 shots) at 3x (1800x5400) -> exact 1350x1350 lossless extraction
      {
        const W = 1800, H = 5400, k = W / 600;
        const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#E8D5C4'; ctx.fillRect(0, 0, W, H);
        const photos = [makePhoto(1350, 1350, 1), makePhoto(1350, 1350, 2), makePhoto(1350, 1350, 3)];
        const size = 500 * k, margin = 42 * k, gap = 6 * k, p = size * 0.9;
        for (let i = 0; i < 3; i++) {
          const cy = margin + size / 2 + i * (size + gap);
          const bs = size * 0.06, bb = size * 0.14;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(W / 2 - p / 2 - bs, cy - p / 2 - bs, p + bs * 2, p + bs + bb);
          ctx.drawImage(photos[i], W / 2 - p / 2, cy - p / 2, p, p);
        }
        ctx.fillStyle = '#1C1A1E'; ctx.font = 'bold 90px serif'; ctx.textAlign = 'center';
        ctx.fillText('SOFIA & CALEB', W / 2, H - 240);

        const f = await canvasToFile(cv, '1_strip_master.png');
        const bmp = await bitmapFromFile(f);
        const slots = API.detectMasterSlots(bmp, 'auto', true, API.parseMasterName(f.name));
        const diffs = slots.map((s, idx) => maxPixelDiff(API.extractExactSlotCanvas(bmp, s, 0), photos[idx]));
        bmp.close();
        out.classicStrip = { count: slots.length, diffs };
      }

      // 3. Grid 4 (2x2 on 2400x3600) -> exact lossless extraction
      {
        const W = 2400, H = 3600;
        const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#1E1B24'; ctx.fillRect(0, 0, W, H);
        const bandH = Math.round(W * 0.16);
        const contentH = H - bandH;
        const m = W * 0.05, g = W * 0.025, iw = W - 2 * m, ih = contentH - m * 1.5;
        const rh = (ih - g) / 2, cw = (iw - g) / 2;
        const pad = Math.round(Math.min(cw, rh) * 0.035);
        const pw = Math.round(cw - 2 * pad), ph = Math.round(rh - 2 * pad);
        const photos = [];
        for (let r = 0; r < 2; r++) {
          for (let c = 0; c < 2; c++) {
            const x = m + c * (cw + g), y = m + r * (rh + g);
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(x, y, cw, rh);
            const phCv = makePhoto(pw, ph, 10 + r * 2 + c);
            photos.push(phCv);
            ctx.drawImage(phCv, Math.round(x + pad), Math.round(y + pad));
          }
        }
        const f = await canvasToFile(cv, '2_grid4_master.png');
        const bmp = await bitmapFromFile(f);
        const slots = API.detectMasterSlots(bmp, 'auto', true, API.parseMasterName(f.name));
        const diffs = slots.map((s, idx) => maxPixelDiff(API.extractExactSlotCanvas(bmp, s, 0), photos[idx]));
        bmp.close();
        out.grid4 = { count: slots.length, diffs };
      }

      // 4. Hero 1+3 (2400x3600)
      {
        const W = 2400, H = 3600;
        const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#FAF5EC'; ctx.fillRect(0, 0, W, H);
        const contentH = H - Math.round(W * 0.16);
        const m = W * 0.05, g = W * 0.025, iw = W - 2 * m, ih = contentH - m * 1.5;
        const rowsH = ih - g;
        const topH = rowsH * 1.55 / 2.55, botH = rowsH * 1 / 2.55;
        const botW = (iw - g * 2) / 3;
        const cells = [
          { x: m, y: m, w: iw, h: topH },
          { x: m, y: m + topH + g, w: botW, h: botH },
          { x: m + botW + g, y: m + topH + g, w: botW, h: botH },
          { x: m + 2 * (botW + g), y: m + topH + g, w: botW, h: botH }
        ];
        const photos = cells.map((c, idx) => {
          const pad = Math.round(Math.min(c.w, c.h) * 0.035);
          ctx.fillStyle = '#FFFFFF'; ctx.fillRect(c.x, c.y, c.w, c.h);
          const p = makePhoto(Math.round(c.w - 2 * pad), Math.round(c.h - 2 * pad), 20 + idx);
          ctx.drawImage(p, Math.round(c.x + pad), Math.round(c.y + pad));
          return p;
        });
        const f = await canvasToFile(cv, '3_hero_master.png');
        const bmp = await bitmapFromFile(f);
        const slots = API.detectMasterSlots(bmp, 'auto', true, API.parseMasterName(f.name));
        const diffs = slots.map((s, idx) => maxPixelDiff(API.extractExactSlotCanvas(bmp, s, 0), photos[idx]));
        bmp.close();
        out.hero = { count: slots.length, diffs };
      }

      // 5. Film 6 (2400x3600) & Landscape 2 (3600x2400)
      {
        const W = 2400, H = 3600;
        const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#141414'; ctx.fillRect(0, 0, W, H);
        const contentH = H - Math.round(W * 0.16);
        const m = W * 0.05, g = W * 0.025, iw = W - 2 * m, ih = contentH - m * 1.5;
        const rh = (ih - 2 * g) / 3, cw = (iw - g) / 2;
        const photos = [];
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 2; c++) {
            const x = m + c * (cw + g), y = m + r * (rh + g);
            const pad = Math.round(Math.min(cw, rh) * 0.035);
            ctx.fillStyle = '#FFFFFF'; ctx.fillRect(x, y, cw, rh);
            const p = makePhoto(Math.round(cw - 2 * pad), Math.round(rh - 2 * pad), 30 + r * 2 + c);
            photos.push(p);
            ctx.drawImage(p, Math.round(x + pad), Math.round(y + pad));
          }
        }
        const f = await canvasToFile(cv, '4_film6_master.png');
        const bmp = await bitmapFromFile(f);
        const slots = API.detectMasterSlots(bmp, 'auto', true, API.parseMasterName(f.name));
        const diffs = slots.map((s, idx) => maxPixelDiff(API.extractExactSlotCanvas(bmp, s, 0), photos[idx]));
        bmp.close();
        out.film6 = { count: slots.length, diffs };
      }
      {
        const W = 3600, H = 2400;
        const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#F7F1E5'; ctx.fillRect(0, 0, W, H);
        const m = H * 0.035, g = H * 0.025, iw = W - 2 * m, ih = H - 2 * m;
        const nameH = ih * 0.2, picH = ih - g - nameH, pw2 = (iw - g) / 2;
        const photos = [0, 1].map((i) => {
          const x = m + i * (pw2 + g), y = m;
          const pad = Math.round(Math.min(pw2, picH) * 0.03);
          ctx.fillStyle = '#FFFFFF'; ctx.fillRect(x, y, pw2, picH);
          const p = makePhoto(Math.round(pw2 - 2 * pad), Math.round(picH - 2 * pad), 40 + i);
          ctx.drawImage(p, Math.round(x + pad), Math.round(y + pad));
          return p;
        });
        const f = await canvasToFile(cv, '5_land2_master.png');
        const bmp = await bitmapFromFile(f);
        const slots = API.detectMasterSlots(bmp, 'auto', true, API.parseMasterName(f.name));
        const diffs = slots.map((s, idx) => maxPixelDiff(API.extractExactSlotCanvas(bmp, s, 0), photos[idx]));
        bmp.close();
        out.land2 = { count: slots.length, diffs };
      }

      // 6. Custom Frame (myframe) with non-standard asymmetric spots
      {
        const W = 1800, H = 2700;
        const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#2B4257'; ctx.fillRect(0, 0, W, H);
        const boxes = [
          { x: 160, y: 180, w: 1480, h: 860 },
          { x: 160, y: 1140, w: 700, h: 980 },
          { x: 940, y: 1140, w: 700, h: 980 }
        ];
        const photos = boxes.map((b, idx) => {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(b.x - 16, b.y - 16, b.w + 32, b.h + 32);
          const p = makePhoto(b.w, b.h, 50 + idx);
          ctx.drawImage(p, b.x, b.y);
          return p;
        });
        ctx.fillStyle = '#F5E6C8'; ctx.font = 'bold 72px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('CUSTOM EVENT 2026', W / 2, 2450);

        const f = await canvasToFile(cv, '6_myframe_master.png');
        const bmp = await bitmapFromFile(f);
        const slots = API.detectMasterSlots(bmp, 'auto', true, API.parseMasterName(f.name));
        const diffs = slots.map((s, idx) => maxPixelDiff(API.extractExactSlotCanvas(bmp, s, 0), photos[idx]));
        bmp.close();
        out.myframe = { count: slots.length, slots, diffs };
      }

      // 7. 2-Up Identical Strips on 4R -> 6 slots detected, 3 marked duplicate!
      {
        const W = 2400, H = 3600;
        const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#EFE8DC'; ctx.fillRect(0, 0, W, H);
        const hw = W / 2, k = hw / 600;
        const photos = [makePhoto(900, 900, 61), makePhoto(900, 900, 62), makePhoto(900, 900, 63)];
        const size = 500 * k, margin = 42 * k, gap = 6 * k, p = size * 0.9;
        for (let half = 0; half < 2; half++) {
          const xOff = half * hw;
          for (let i = 0; i < 3; i++) {
            const cy = margin + size / 2 + i * (size + gap);
            const bs = size * 0.06, bb = size * 0.14;
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(xOff + hw / 2 - p / 2 - bs, cy - p / 2 - bs, p + bs * 2, p + bs + bb);
            ctx.drawImage(photos[i], xOff + hw / 2 - p / 2, cy - p / 2, p, p);
          }
        }
        const f = await canvasToFile(cv, '7_framesheet_master.png');
        const bmp = await bitmapFromFile(f);
        const slots = API.detectMasterSlots(bmp, 'auto', true, API.parseMasterName(f.name));
        bmp.close();
        out.strip2up = {
          total: slots.length,
          dups: slots.filter((s) => s.isDup).length,
          unique: slots.filter((s) => !s.isDup).length
        };
      }

      // 8. 90-degree exact lossless rotation check
      {
        const orig = makePhoto(640, 480, 77);
        const masterCv = document.createElement('canvas'); masterCv.width = 480; masterCv.height = 640;
        const mctx = masterCv.getContext('2d');
        mctx.translate(480, 0); mctx.rotate(Math.PI / 2);
        mctx.drawImage(orig, 0, 0);
        const f = await canvasToFile(masterCv, '8_solo_master.png');
        const bmp = await bitmapFromFile(f);
        // Rotate 270 deg back to upright
        const extracted = API.extractExactSlotCanvas(bmp, { nx: 0, ny: 0, nw: 1, nh: 1, rot: 270 }, 0);
        bmp.close();
        out.rot270 = maxPixelDiff(extracted, orig);
      }

      // 9. Date stamp auto-removal on extracted solo + 300 DPI PNG/JPG + ZIP
      {
        const soloW = 1000, soloH = 1000;
        const cleanSolo = makePhoto(soloW, soloH, 88);
        const stampedSolo = document.createElement('canvas'); stampedSolo.width = soloW; stampedSolo.height = soloH;
        const sctx = stampedSolo.getContext('2d');
        sctx.drawImage(cleanSolo, 0, 0);
        // Exact photobooth4u stamp rendering
        const fs = Math.max(14, Math.round(Math.min(soloW, soloH) * 0.04));
        sctx.font = 'bold ' + fs + 'px "Courier New", monospace';
        sctx.textAlign = 'right'; sctx.textBaseline = 'bottom';
        sctx.shadowColor = 'rgba(255,90,0,.75)'; sctx.shadowBlur = fs * 0.35;
        sctx.fillStyle = '#ff9a2e';
        sctx.fillText("'26 11 30", soloW - fs * 0.9, soloH - fs * 0.7);

        const f = await canvasToFile(stampedSolo, '9_solo_master.png');
        const bmp = await bitmapFromFile(f);
        const resPng = await API.renderSlotBlob(bmp, { nx: 0, ny: 0, nw: 1, nh: 1, rot: 0 }, { trimPx: 0, exportFmt: 'png', cleanDate: true });
        const resJpg = await API.renderSlotBlob(bmp, { nx: 0, ny: 0, nw: 1, nh: 1, rot: 0 }, { trimPx: 0, exportFmt: 'jpg100', cleanDate: false });
        bmp.close();

        // Check top-left 75% of cleaned PNG is bit-for-bit untouched
        const cleanedBmp = await createImageBitmap(resPng.blob);
        const cleanedCv = document.createElement('canvas'); cleanedCv.width = soloW; cleanedCv.height = soloH;
        cleanedCv.getContext('2d').drawImage(cleanedBmp, 0, 0);
        cleanedBmp.close();
        const aTop = cleanSolo.getContext('2d').getImageData(0, 0, 700, 700).data;
        const bTop = cleanedCv.getContext('2d').getImageData(0, 0, 700, 700).data;
        let topDiff = 0;
        for (let i = 0; i < aTop.length; i += 4) {
          topDiff = Math.max(topDiff, Math.abs(aTop[i] - bTop[i]), Math.abs(aTop[i + 1] - bTop[i + 1]), Math.abs(aTop[i + 2] - bTop[i + 2]));
        }

        // Check PNG pHYs 300 DPI chunk (11811 ppm = 0x00002E23) & JPEG 300 DPI JFIF
        const pngBytes = new Uint8Array(await resPng.blob.arrayBuffer());
        let hasPhys300 = false;
        for (let i = 8; i + 16 < Math.min(pngBytes.length, 400); i++) {
          if (pngBytes[i] === 0x70 && pngBytes[i + 1] === 0x48 && pngBytes[i + 2] === 0x59 && pngBytes[i + 3] === 0x73) {
            const ppm = (pngBytes[i + 4] << 24) | (pngBytes[i + 5] << 16) | (pngBytes[i + 6] << 8) | pngBytes[i + 7];
            if (ppm === 11811) hasPhys300 = true;
          }
        }
        const jpgBytes = new Uint8Array(await resJpg.blob.arrayBuffer());
        const jpgDpiX = (jpgBytes[14] << 8) | jpgBytes[15];

        const zipBlob = API.buildZipBlob([
          { name: '9_solo_1.png', bytes: pngBytes },
          { name: '9_solo_1.jpg', bytes: jpgBytes }
        ]);
        const zipBytes = new Uint8Array(await zipBlob.arrayBuffer());
        const zipSigOk = zipBytes[0] === 0x50 && zipBytes[1] === 0x4B && zipBytes[2] === 0x03 && zipBytes[3] === 0x04;

        out.stampAndExport = {
          stampCleaned: resPng.stampCleaned,
          topDiff,
          hasPhys300,
          jpgDpiX,
          zipSigOk,
          zipSize: zipBytes.length
        };
      }

      // 10. UI batch flow + existing solos detection + Apply Boxes to Matching
      {
        const m1 = await canvasToFile(makePhoto(600, 1800, 101), '10_strip_master.png');
        const m2 = await canvasToFile(makePhoto(600, 1800, 102), '11_strip_master.png');
        API.addMasterFiles([m1, m2]);
        await new Promise((r) => setTimeout(r, 150));
        API.registerExistingSolos([new File([new Uint8Array([1])], '10_solo_1.jpg', { type: 'image/jpeg' })]);
        const it10 = API.getItems().find((x) => x.name === '10_strip_master.png');
        // Force 3 slots on 10_strip_master to verify existing-solo filtering & Apply Matching
        it10.slots = [
          { nx: 0.1, ny: 0.05, nw: 0.8, nh: 0.25, rot: 0, skip: false, isDup: false },
          { nx: 0.1, ny: 0.35, nw: 0.8, nh: 0.25, rot: 0, skip: false, isDup: false },
          { nx: 0.1, ny: 0.65, nw: 0.8, nh: 0.25, rot: 0, skip: false, isDup: false }
        ];
        document.getElementById('applyMatchingBtn').disabled = false;
        document.getElementById('applyMatchingBtn').click();
        const it11 = API.getItems().find((x) => x.name === '11_strip_master.png');
        const exp10 = API.activeSlotExportsFor(it10, API.currentOpts(), false);
        const exp11 = API.activeSlotExportsFor(it11, API.currentOpts(), false);
        out.uiBatch = {
          itemCount: API.getItems().length,
          exp10Names: exp10.map((e) => e.filename),
          exp11Count: exp11.length,
          statsText: document.getElementById('countStats').textContent
        };
      }

      return out;
    `);

    // Assert every single scenario
    console.log('Browser test output:', JSON.stringify(results, null, 2));

    assert.equal(results.solo1, 'BONUS_12_solo_2_cam2.png');
    assert.equal(results.solo2, '3_solo_1.jpg');
    assert.deepEqual(results.parseSolo, { prefix: 'BONUS_', num: '12', slotNum: 2, cam: '_cam2' });

    assert.equal(results.classicStrip.count, 3, 'Classic strip detects 3 shots');
    for (const d of results.classicStrip.diffs) {
      assert.equal(d.maxD, 0, 'Classic strip lossless 1:1 crop has 0 pixel diff');
      assert.equal(d.w, 1350); assert.equal(d.h, 1350);
    }

    assert.equal(results.grid4.count, 4, 'Grid 4 detects 4 shots');
    for (const d of results.grid4.diffs) assert.equal(d.maxD, 0, 'Grid 4 lossless 1:1 crop has 0 pixel diff');

    assert.equal(results.hero.count, 4, 'Hero 1+3 detects 4 shots');
    for (const d of results.hero.diffs) assert.equal(d.maxD, 0, 'Hero 1+3 lossless 1:1 crop has 0 pixel diff');

    assert.equal(results.film6.count, 6, 'Film 6 detects 6 shots');
    for (const d of results.film6.diffs) assert.equal(d.maxD, 0, 'Film 6 lossless 1:1 crop has 0 pixel diff');

    assert.equal(results.land2.count, 2, 'Landscape 2 detects 2 shots');
    for (const d of results.land2.diffs) assert.equal(d.maxD, 0, 'Landscape 2 lossless 1:1 crop has 0 pixel diff');

    assert.equal(results.myframe.count, 3, 'Custom frame CV detects all 3 slots');
    for (const d of results.myframe.diffs) assert.equal(d.maxD, 0, 'Custom frame CV lossless 1:1 crop has 0 pixel diff');

    assert.equal(results.strip2up.total, 6, '2-up strip detects 6 slots');
    assert.equal(results.strip2up.dups, 3, '2-up strip flags 3 duplicate slots');
    assert.equal(results.strip2up.unique, 3, '2-up strip keeps 3 unique shots');

    assert.equal(results.rot270.maxD, 0, '270-deg lossless rotation restores exact pixels');

    assert.equal(results.stampAndExport.stampCleaned, true, 'Orange date stamp detected & cleaned');
    assert.equal(results.stampAndExport.topDiff, 0, 'Pixels outside corner stamp remain 100% untouched');
    assert.equal(results.stampAndExport.hasPhys300, true, 'PNG export includes 300 DPI pHYs chunk');
    assert.equal(results.stampAndExport.jpgDpiX, 300, 'JPEG export includes 300 DPI APP0 header');
    assert.equal(results.stampAndExport.zipSigOk, true, 'ZIP export has valid PK header');

    assert.equal(results.uiBatch.itemCount, 2);
    assert.deepEqual(results.uiBatch.exp10Names, ['10_solo_2.png', '10_solo_3.png'], 'Only missing shots queued for export');
    assert.equal(results.uiBatch.exp11Count, 3, 'Apply Boxes to Matching copied 3 slots to 11_strip_master');

    console.log('\nALL CHROME END-TO-END TESTS PASSED');
  } finally {
    try { cdp?.ws?.close(); } catch { }
    try { chrome.kill('SIGKILL'); } catch { }
    try { srv.close(); } catch { }
    try { rmSync(userDataDir, { recursive: true, force: true }); } catch { }
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
