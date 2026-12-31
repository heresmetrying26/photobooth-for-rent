// Laptop + guest screen (second monitor): what guests must see or tap has to be on the GUEST screen, not only on the laptop.
// Client, 2026-12-30: the "OK to post" tick only showed on the laptop, and there it covered the design's words about the filters.
// Opens the real protected/booth.html with a real guest window.  node scripts/test-guest-screen-parts.mjs   (exit 1 on a problem)
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
let bad = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error('FAIL: ' + m); } };
for (const id of ['gCons', 'gRate', 'gHold', 'gHand']) ok(built.includes('id="' + id + '"') && built.includes("$g('" + id + "')"), id + ' is missing: run npm run build');

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('SKIP: page checks need Playwright'); process.exit(bad ? 1 : 0); }

const HOOK = 'setTimeout(wireGuestDecorInteractions, 0);';
ok(built.split(HOOK).length === 2, 'test hook not found in the page');
const PB = { type: 'rental', exp: Date.now() + 9e9, folderKey: 'test', lockFolder: true, traditional: true, print: { enabled: true, sizes: ['4x6', '2x6'] } };
const html = built.replace('</head>', () => '<script>window.__PB=' + JSON.stringify(PB) + ';</script></head>').replace(HOOK, () => HOOK + '\nwindow.__ev = function (s) { return eval(s); };');
const srv = http.createServer((q, r) => { if (q.url === '/') { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html); } else { r.statusCode = 404; r.end('{}'); } });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const args = ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
const browser = await chromium.launch({ args, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
try {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, permissions: ['camera', 'microphone'] });
  const p = await ctx.newPage();
  await p.goto('http://127.0.0.1:' + srv.address().port + '/');
  await p.waitForFunction(() => window.__ev);
  await p.waitForTimeout(800);
  const ev = (s) => p.evaluate((x) => window.__ev(x), s), wait = (ms) => p.waitForTimeout(ms);
  const until = async (s, ms) => { for (let t = 0; t < ms; t += 150) { if (await ev(s)) return true; await wait(150); } return false; };
  const TXT = 'Tap if okay to post your photos on our social media accounts';
  await ev('leaveStartScreen(); welcomeConsentOn = true; welcomeConsentText = ' + JSON.stringify(TXT) + '; syncConsentChip(); guestLooksOn = true; refreshGuestLooksUI(); resultRatingOn = true; guestStickersOn = false; switchTab("session", { keepCam: true }); 0');
  await wait(900);
  const laptopTick = () => ev('!document.getElementById("welcomeConsentChip").hidden');
  ok(await laptopTick(), 'one screen: the tick stays on the booth screen');
  const openGuest = async () => { const [w] = await Promise.all([ctx.waitForEvent('page'), ev('void openGuestScreen()')]); await w.setViewportSize({ width: 600, height: 1000 }); await wait(600); return w; };
  let g = await openGuest();
  const vis = (id) => g.evaluate((x) => { const e = document.getElementById(x); return !!(e && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && e.getBoundingClientRect().width); }, id);

  // 1. The "OK to post" tick
  ok(await vis('gCons'), 'the tick is on the guest screen');
  ok(!(await laptopTick()), 'the tick is not on the laptop too');
  ok(await g.evaluate(() => document.getElementById('gConsLbl').textContent) === TXT, 'the owner\'s own words');
  for (const [w, h] of [[600, 1000], [480, 800], [1080, 1920], [1366, 768], [1920, 1080], [1024, 768]]) for (const fs of [false, true]) for (const looks of [false, true]) {
    await g.setViewportSize({ width: w, height: h });
    await ev(`G.fs.classList.toggle('hide', ${fs}); guestLookOpen = ${looks}; guestRender()`);
    const out = await g.evaluate(() => {
      const box = (id) => { const e = document.getElementById(id); return e.checkVisibility() ? e.getBoundingClientRect() : null; }, c = box('gCons'), o = [];
      for (const id of ['fs', 'lkPill', 'lkRow']) { const b = box(id); if (b && Math.min(b.right, c.right) > Math.max(b.left, c.left) && Math.min(b.bottom, c.bottom) > Math.max(b.top, c.top)) o.push('over #' + id); }
      if (c.top > innerHeight * 0.2) o.push('not near the top'); if (c.left < 0 || c.right > innerWidth || c.top < 0) o.push('off the screen'); if (c.height < 44) o.push('too small to tap');
      return o;
    });
    ok(!out.length, `tick at ${w}x${h}${fs ? ', full screen' : ''}${looks ? ', looks open' : ''}: ${out.join('; ')}`);
  }
  // The owner can move it (Setup > 7 Session > Welcome > Button & text). It never covers the booth's own buttons and never leaves the screen.
  for (const [w, h] of [[600, 1000], [1080, 1920], [1366, 768]]) for (const looks of [false, true]) for (const [x, y] of [[50, 50], [50, 100], [50, 88], [0, 0], [100, 100]]) {
    await g.setViewportSize({ width: w, height: h });
    await ev(`guestLookOpen = ${looks}; guestRender(); setConsentPos(${x}, ${y}, false)`);
    const out = await g.evaluate(() => {
      const c = document.getElementById('gCons').getBoundingClientRect(), o = [];
      for (const id of ['fs', 'lkPill', 'lkRow']) { const e = document.getElementById(id); if (!e.checkVisibility()) continue; const b = e.getBoundingClientRect(); if (Math.min(b.right, c.right) > Math.max(b.left, c.left) && Math.min(b.bottom, c.bottom) > Math.max(b.top, c.top)) o.push('over #' + id); }
      if (c.left < 0 || c.right > innerWidth || c.top < 0 || c.bottom > innerHeight) o.push('off the screen');
      return o;
    });
    ok(!out.length, `moved to ${x},${y} at ${w}x${h}${looks ? ', looks open' : ''}: ${out.join('; ')}`);
  }
  await g.setViewportSize({ width: 600, height: 1000 }); await ev('guestLookOpen = false; guestRender(); setConsentPos(50, 50, false)');
  ok(Math.abs(await g.evaluate(() => { const c = document.getElementById('gCons').getBoundingClientRect(); return (c.top + c.bottom) / 2 / innerHeight; }) - 0.5) < 0.02, 'Middle is the middle of the guest screen');
  ok(await ev('JSON.stringify(consentPosClean({ x: 400, y: -5 }))') === '{"x":100,"y":0}' && await ev('consentPosClean({ x: "a", y: 1 })') === null, 'a damaged saved position cannot lose the tick');
  await ev('welcomeConsentPos = null; syncConsentChip(); 0');
  await g.setViewportSize({ width: 600, height: 1000 }); await ev('G.fs.classList.remove("hide"); guestLookOpen = false; guestRender()');
  await g.click('#gCons'); ok(await ev('consentChipOn') === true && await ev('state') === 'idle' && !(await ev('flowBusy')), 'a tap ticks it and does not start a session');
  await g.click('#gCons'); ok(await ev('consentChipOn') === false, 'a second tap unticks it');
  await g.click('#gCons');
  await ev('flowBusy = true; clearTimeout(consentChipTimer); consentChipIdle()'); ok(await ev('consentChipOn') === true, 'a guest who is still paying or choosing keeps the tick');
  await ev('flowBusy = false; 0'); await wait(3300); ok(await ev('consentChipOn') === false, 'a guest who walked away does not pass it on');
  await g.click('#gCons'); await g.mouse.click(300, 640);
  ok(await until("readyOverlay.classList.contains('ready-active')", 15000), 'a tap beside it starts the session');
  ok(!(await vis('gCons')), 'no tick on "Are you ready?"');
  await ev('readyStartBtn.click()'); ok(await until("state === 'capturing'", 9000), 'the countdown starts');
  ok(await ev('deviceTag()') === '_OK-TO-POST', 'the photos get _OK-TO-POST'); ok(await ev('consentChipOn') === false, 'cleared for the next guest');
  for (let i = 0; i < 200 && await ev('state') !== 'result'; i++) { if (await ev('!!(sess && sess.reviewing)')) await g.evaluate(() => document.getElementById('gDone').click()); await wait(300); }

  // 2. The rating, and the whole photo still on the screen
  ok(await until("state === 'result' && !document.getElementById('resRating').hidden", 6000), 'the photo is ready');
  await wait(900);
  ok(await vis('gRate'), 'the rating is on the guest screen');
  for (const [w, h] of [[600, 1000], [768, 1366], [1080, 1920], [1366, 768], [1920, 1080]]) {
    await g.setViewportSize({ width: w, height: h }); await wait(150);
    ok(await g.evaluate(() => document.getElementById('frame').getBoundingClientRect().top >= 0 && document.getElementById('gResActs').getBoundingClientRect().bottom <= innerHeight), `photo, stars and buttons fit at ${w}x${h}`);
  }
  await g.setViewportSize({ width: 600, height: 1000 });
  await g.click('#gRate button[data-r="4"]'); await wait(150);
  ok(await g.evaluate(() => document.querySelectorAll('#gRate .on').length) === 4, 'four stars light up');
  ok(await ev('(sessLogRead().slice(-1)[0] || {}).rating') === 4 && await ev('(sessLogRead().slice(-1)[0] || {}).consent') === 'yes', 'rating and tick are in the guest list');
  // The QR box follows the laptop's words (it stayed on "Saving your photo…" after a failed upload).
  await ev("var _b = document.createElement('div'); _b.className = 'qr-result'; _b.dataset.kind = 'photo'; _b.innerHTML = '<div class=\"qr-box\"><span class=\"qr-wait\">Saving</span></div>'; qrResults.innerHTML = ''; qrResults.appendChild(_b); guestRender(); failQrSlot('photo', 'Not uploaded.')");
  ok((await g.evaluate(() => document.getElementById('qrw').textContent)).includes('Not uploaded.'), 'the QR box shows that the upload failed');

  // 3. Print first, then the QR
  await ev('beginPrintFirstHold(false)'); await wait(250);
  ok(await vis('gHold'), '"Printing, your QR comes next" is on the guest screen');
  await g.evaluate(() => { const b = document.getElementById('gNext'); b.disabled = false; b.click(); }); ok(await ev('state') === 'result', 'Done waits for the QR');
  await ev('printFirstState.canSkip = true; setPrintFirstStatusUI("Still printing", "One moment", true)'); ok(await vis('gHoldSkip'), '"Show QR now" is offered');
  await g.click('#gHoldSkip'); await wait(200); ok(!(await ev('printFirstHolding')) && !(await vis('gHold')), '"Show QR now" works');

  // 4. The Sharing Station hand-off
  await ev("clearTimeout(resultTimer); shareStationHandoff = 'handoff2'; triggerShareStationHandoff()"); await wait(300);
  ok(await vis('gHand'), '"Photos Ready" is on the guest screen'); await wait(2800);
  ok(!(await vis('gHand')) && !(await vis('gRate')) && await vis('gCons'), 'then Welcome, with a fresh tick');

  // 5. Closing and opening the guest screen
  await g.close(); await wait(1900); ok(await laptopTick(), 'guest screen closed: the tick is back on the laptop');
  // One-screen booth: still at the bottom until the owner moves it, and clear of Tools / Lock on a phone.
  await ev('window.__PB.traditional = false; syncConsentChip(); 0'); await p.setViewportSize({ width: 390, height: 844 }); await wait(500);
  for (const y of ['null', '{ x: 50, y: 0 }', '{ x: 0, y: 100 }']) {
    await ev('welcomeConsentPos = ' + y + '; syncConsentChip(); 0'); await wait(200);
    const o = await p.evaluate(() => { const c = document.getElementById('welcomeConsentChip').getBoundingClientRect(); return { mid: (c.top + c.bottom) / 2 / innerHeight, hit: ['tabBar', 'opDock'].filter((id) => { const e = document.getElementById(id); if (!e.checkVisibility()) return false; const b = e.getBoundingClientRect(); return b.width && Math.min(b.right, c.right) > Math.max(b.left, c.left) && Math.min(b.bottom, c.bottom) > Math.max(b.top, c.top); }) }; });
    ok(!o.hit.length, 'one-screen phone, ' + y + ': over ' + o.hit); if (y === 'null') ok(o.mid > 0.75, 'one-screen booth: not moved for clients who did not ask');
  }
  await ev('window.__PB.traditional = true; welcomeConsentPos = null; syncConsentChip(); 0'); await p.setViewportSize({ width: 1366, height: 768 });
  g = await openGuest(); ok(await vis('gCons') && !(await laptopTick()), 'opened again: on the guest screen');
  await ev('welcomeConsentOn = false; syncConsentChip()'); ok(!(await vis('gCons')), 'switched off in Setup: gone');
} finally { await browser.close(); srv.close(); }
if (bad) { console.error(bad + ' of ' + n + ' checks failed'); process.exit(1); }
console.log('OK: guests see everything they need on the guest screen (' + n + ' checks).');
