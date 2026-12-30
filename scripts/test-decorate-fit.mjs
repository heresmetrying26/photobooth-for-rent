// "Decorate your photo" must fit every screen: phone, tablet, laptop, TV, upright or on its side, also when the tablet's own Font size is large.
// Client, 2026-12-30: on an Android tablet (960 x 600, large font) the words were over each other and Preview / Finish & Save were cut off.
// Opens the real screen of protected/booth.html in a browser with stand-in photos.  node scripts/test-decorate-fit.mjs   (exit 1 on a problem)
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
let bad = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error('FAIL: ' + m); } };

// gsoFit() measures right after it sets a size: an animated size would give it the old one.
for (const sel of ['.gso-mode-tab {', '.gso-slot-btn {', '.gso-trend-chip {']) {
  const at = built.indexOf('    ' + sel), rule = built.slice(at, built.indexOf('}', at));
  ok(at > 0 && !/transition: all/.test(rule), sel + ' must not animate its size');
}
ok(built.includes('function gsoFit('), 'protected/booth.html is stale: run npm run build');

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('SKIP: page checks need Playwright'); process.exit(bad ? 1 : 0); }

const HOOK = 'setTimeout(wireGuestDecorInteractions, 0);';
const PROBE = 'visibility:hidden;font-size:100px;line-height:1';
ok(built.split(HOOK).length === 2 && built.includes(PROBE), 'test hooks not found in the page');
const pageFor = (zoom) => built
  // what Android does with a larger system font: every text size is multiplied, boxes are not
  .replaceAll('var(--gt, 1)', 'var(--gt, 1) * ' + zoom).replace(PROBE, PROBE.replace('100px', 100 * zoom + 'px'))
  .replace(HOOK, () => HOOK + `
    window.__t = { open: function () {
      sess = sess || {}; guestStickerRetakeOn = true; guestStickerSec = 600; retakesAllowed = function () { return true; };
      shotCanvases = [0, 1, 2].map(function () { var c = document.createElement('canvas'); c.width = 64; c.height = 48; return c; });
      renderComposite = function () { }; gsoRedraw = function () { gsoPlaceTools(); };
      guestStickersPhase({ mode: 'stickers' }); }, mode: gsoSetMode };`);

const SIZES = [[960, 600], [600, 960], [800, 480], [480, 800], [1024, 768], [768, 1024], [1366, 768], [1920, 1080], [1080, 1920], [3840, 2160], [360, 640], [390, 844], [844, 390], [800, 800]];
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME, args: ['--no-sandbox'] } : {});
try {
  for (const zoom of [1, 1.3, 2]) {
    const html = pageFor(zoom);
    const srv = http.createServer((q, r) => { if (q.url === '/') { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html); } else { r.statusCode = 404; r.end('{}'); } });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const p = await browser.newPage({ viewport: { width: 960, height: 600 } });
    await p.goto('http://127.0.0.1:' + srv.address().port + '/');
    await p.waitForFunction(() => window.__t);
    await p.waitForTimeout(500);
    await p.evaluate(() => window.__t.open());
    for (const strip of [true, false]) for (const retake of [true, false]) for (const [w, h] of SIZES) {
      await p.evaluate(([s, r]) => { const c = document.getElementById('previewCanvas'); c.width = s ? 600 : 1800; c.height = s ? 1800 : 1200; document.getElementById('gsoRetakeTab').hidden = !r; }, [strip, retake]);
      await p.setViewportSize({ width: w, height: h });      // the screen turns: nothing else tells the page to measure again
      await p.waitForTimeout(120);
      for (const mode of ['stickers', 'text', 'draw', 'crop'].concat(retake ? ['retake'] : [])) {
        const out = await p.evaluate((mode) => {
          window.__t.mode(mode);
          const $ = (s) => document.querySelector(s), P = $('#gsoPanel'), pr = P.getBoundingClientRect(), out = [], rg = document.createRange();
          const els = [...P.querySelectorAll('.gso-mode-tab, .gso-actions-row button, .gso-timer-pill, .gso-title')].filter((e) => e.offsetParent !== null);
          const box = els.map((e) => e.getBoundingClientRect());
          els.forEach((e, i) => {
            const r = box[i], nm = e.textContent.trim(); rg.selectNodeContents(e); const t = rg.getBoundingClientRect();
            if (r.left < pr.left - 1 || r.right > pr.right + 1 || r.bottom > innerHeight + 1) out.push(nm + ' is off the screen');
            if (t.left < r.left - 1 || t.right > r.right + 1) out.push(nm + ' is cut off');
            for (let j = i + 1; j < els.length; j++) { const c = box[j]; if (Math.min(r.right, c.right) - Math.max(r.left, c.left) > 1 && Math.min(r.bottom, c.bottom) - Math.max(r.top, c.top) > 1) out.push(nm + ' is over ' + els[j].textContent.trim()); }
          });
          const pane = P.querySelector('.gso-mode-pane:not(.hidden)'), st = $('#gsoStage').getBoundingClientRect();
          if (pane.offsetHeight < Math.min(110, innerHeight * 0.22)) out.push('only ' + pane.offsetHeight + 'px for the tools');
          if (mode === 'retake' && $('#gsoRetakeBtn').getBoundingClientRect().bottom > pane.getBoundingClientRect().bottom + 1) out.push('the Retake button needs scrolling');
          if (innerWidth > innerHeight ? st.width < innerWidth * 0.5 : st.height < innerHeight * 0.38) out.push('the photo got too little room');
          return out;
        }, mode);
        ok(!out.length, `${w}x${h}, font x${zoom}, ${strip ? 'strip' : 'wide photo'}, ${mode}: ${out.join('; ')}`);
      }
    }
    // Keyboard open while typing a caption: the text box stays in view, and everything is back afterwards.
    await p.setViewportSize({ width: 960, height: 600 }); await p.waitForTimeout(120);
    await p.evaluate(() => { window.__t.mode('text'); document.getElementById('gsoCustomTextInput').focus(); });
    await p.setViewportSize({ width: 960, height: 270 }); await p.waitForTimeout(150);
    ok(await p.evaluate(() => { const r = document.getElementById('gsoAddTextBtn').getBoundingClientRect(); return r.top >= 0 && r.bottom < innerHeight && r.height > 20; }), 'keyboard open: the text box must stay in view');
    await p.setViewportSize({ width: 960, height: 600 }); await p.waitForTimeout(150);
    ok(await p.evaluate(() => document.getElementById('gsoDoneBtn').offsetParent !== null), 'keyboard closed: Finish & Save must be back');
    await p.close(); srv.close();
  }
} finally { await browser.close(); }
if (bad) { console.error(bad + ' of ' + n + ' checks failed'); process.exit(1); }
console.log('OK: Decorate your photo fits (' + n + ' checks).');
