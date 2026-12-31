// Setup > Layout > Put layouts in folders (ui/layout-folders.js): guests pick a folder first, then only the layouts inside it.
// Opens the real protected/booth.html.  node scripts/test-layout-folders.mjs   (exit 1 on a problem; CHROME=<path> to use an installed Chrome)
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
let bad = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error('FAIL: ' + m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + '\n   got  ' + JSON.stringify(a) + '\n   want ' + JSON.stringify(b));
for (const s of ['id="lfToggle"', 'async function lfGuestFlow(']) ok(built.includes(s), s + ' is missing: run npm run build');

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('SKIP: page checks need Playwright'); process.exit(bad ? 1 : 0); }

const HOOK = 'setTimeout(wireGuestDecorInteractions, 0);';
ok(built.split(HOOK).length === 2, 'test hook not found in the page');
const PB = { type: 'rental', exp: Date.now() + 9e9, folderKey: 'test', lockFolder: true, traditional: true, print: { enabled: true, sizes: ['4x6', '2x6'] } };
const html = built.replace('</head>', () => '<script>window.__PB=' + JSON.stringify(PB) + ';</script></head>').replace(HOOK, () => HOOK + '\nwindow.__ev = function (s) { return eval(s); };');
const srv = http.createServer((q, r) => { if (q.url === '/') { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html); } else { r.statusCode = 404; r.end('{}'); } });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
// Five of the owner's own 4x6 frames. Kim's case: all cut by hand, so the paper is the same for every one.
const FRAMES = `(async () => {
  const mk = async (id, name, col, spots) => { const c = document.createElement('canvas'); c.width = 400; c.height = 600; const g = c.getContext('2d'); g.fillStyle = col; g.fillRect(0, 0, 400, 600);
    const u = c.toDataURL('image/png'), im = new Image(); im.src = u; await im.decode(); ASSETS[id] = { url: u, img: im }; myFrames.push({ id, name, w: 1200, h: 1800, size: '4r', spots: spots.map((s) => ({ x: s[0], y: s[1], w: s[2], h: s[3] })) }); };
  const four = [[.05,.05,.43,.4],[.52,.05,.43,.4],[.05,.5,.43,.4],[.52,.5,.43,.4]], one = [[.08,.06,.84,.7]];
  await mk('a1', 'Pink', '#f6c6d0', four); await mk('a2', 'Blue', '#c6d9f6', four); await mk('b1', 'Cream', '#f4ead2', four); await mk('b2', 'Green', '#cfe6cf', four); await mk('c1', 'Polaroid', '#fff', one);
  activeFrameId = 'a1'; setupLayout = 'myframe'; layoutPicked = true; guestPickOn = true; guestPickToggle.checked = true; guestLayoutSet = []; chooseIds = ['a1', 'a2', 'b1', 'b2', 'c1'];
  setLayout('myframe'); buildLayoutPicker(); syncActiveDesignSlot(); refreshGuestLayoutChoices(); })()`;
const errs = [];
async function open(size) {
  const ctx = await browser.newContext({ viewport: size || { width: 1366, height: 900 }, permissions: ['camera', 'microphone'] });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  await p.route((u) => /^https?:$/.test(u.protocol) && u.hostname !== '127.0.0.1', (r) => r.abort());
  await p.goto('http://127.0.0.1:' + srv.address().port + '/');
  await p.waitForFunction(() => window.__ev); await p.waitForTimeout(900);
  const ev = (s) => p.evaluate((x) => window.__ev(x), s), wait = (ms) => p.waitForTimeout(ms);
  const until = async (s, ms = 6000) => { for (let t = 0; t < ms; t += 100) { if (await ev(s)) return true; await wait(100); } return false; };
  const names = () => ev(`[...document.querySelectorAll('#pickGrid .pick-name')].map((b) => b.textContent)`), title = () => ev(`document.getElementById('pickTitle').textContent`);
  const guest = async () => { await ev(`switchTab('session', { keepCam: true }); 0`); await wait(300); await ev('void beginGuestFlow()'); await until('pickOpen || state !== "idle"'); await wait(150); };
  const tap = async (i) => { const was = await ev('_pickThumbGen'); await p.click(`#pickGrid .pick-btn:nth-child(${i})`); await until(`_pickThumbGen !== ${was}`); await until('pickOpen || state !== "idle"'); await wait(150); };
  const cancel = async () => { await ev('pickOpen && finishPick(null); 0'); await until('!flowBusy && state === "idle"'); };
  await ev(`leaveStartScreen(); switchTab('setup', { keepCam: true }); goStep(3); readyIntroOn = true; 0`); await wait(300);
  return { ctx, p, ev, wait, until, names, title, guest, tap, cancel };
}
const TWO = `layoutFolders = [{ id: 'fa', name: 'Package A', keys: ['frame:a1', 'frame:a2'] }, { id: 'fb', name: 'Package B', keys: ['frame:b1', 'frame:b2'] }]; lfOn = true; lfRefresh(true); 0`;
const shown = `!document.getElementById('lfBox').hidden`;

try {
  { // 1. Hidden until it is useful, off by default, and off = the screens from before
    const b = await open();
    ok(!(await b.ev(shown)), 'one layout: the switch is not shown');
    await b.ev(FRAMES); await b.until(shown);
    ok(await b.ev(shown) && !(await b.ev('lfOn')) && !(await b.p.isChecked('#lfToggle')), 'five layouts: the switch shows, off');
    ok(await b.p.isHidden('#lfBody'), 'its settings stay hidden while it is off');
    ok(await b.ev('!("layoutFolders" in JSON.parse(JSON.stringify(snapshotSetup())))'), 'a setup that never used folders is saved as before');
    await b.guest(); eq(await b.names(), ['Pink', 'Blue', 'Cream', 'Green', 'Polaroid'], 'off: all layouts together'); await b.cancel();

    // 2. Set up by hand, in the page
    await b.ev(`switchTab('setup', { keepCam: true }); goStep(3); 0`); await b.wait(300);
    await b.p.click('#lfToggle'); await b.wait(200);
    eq(await b.ev('layoutFolders.map((f) => [f.name, f.keys])'), [['', []]], 'every layout has the same size: one empty folder to fill');
    await b.guest(); ok((await b.names()).length === 5, 'an empty folder changes nothing for guests'); await b.cancel();
    await b.ev(`switchTab('setup', { keepCam: true }); goStep(3); 0`); await b.wait(300);
    await b.p.fill('.lf-card:nth-child(1) .lf-name', 'Package A <b>');
    for (const k of ['a1', 'a2']) await b.p.click(`.lf-card:nth-child(1) [data-lf-key="frame:${k}"]`);
    await b.p.click('#lfAdd'); await b.wait(150); await b.p.keyboard.type('Package B');
    for (const k of ['b1', 'b2']) await b.p.click(`.lf-card:nth-child(2) [data-lf-key="frame:${k}"]`);
    eq(await b.ev('layoutFolders.map((f) => [f.name, f.keys])'), [['Package A b', ['frame:a1', 'frame:a2']], ['Package B', ['frame:b1', 'frame:b2']]], 'names and ticks are kept');
    ok(/Package A b \(2\), Package B \(2\), Other layouts \(1\)/.test(await b.ev(`document.getElementById('lfNote').textContent`)), 'Setup says what guests see');
    await b.p.click('.lf-card:nth-child(2) [data-lf-up]'); eq(await b.ev('layoutFolders.map((f) => f.name)'), ['Package B', 'Package A b'], 'a folder can move up');
    await b.p.click('.lf-card:nth-child(1) [data-lf-del]'); await b.wait(100); ok(await b.ev('layoutFolders.length') === 2, 'removing a folder with layouts asks once more');
    await b.p.click('.lf-card:nth-child(1) [data-lf-del]'); await b.wait(100); ok(await b.ev('layoutFolders.length') === 1, 'then it is removed');

    // 3. The guest
    await b.ev(TWO); await b.guest();
    eq([await b.title(), await b.names()], ['What would you like?', ['Package A', 'Package B', 'Other layouts']], 'the folders come first; what is in no folder is under Other layouts');
    ok(await b.p.isHidden('#pickBackBtn'), 'nothing to go back to on the folder screen');
    await b.tap(2); eq([await b.title(), await b.names()], ['Package B', ['Cream', 'Green']], 'then only the layouts of that folder');
    await b.p.click('#pickBackBtn'); await b.wait(400); eq(await b.title(), 'What would you like?', 'Back goes to the folders');
    await b.tap(1); await b.tap(2); await b.until('state !== "idle"');
    eq(await b.ev('[currentLayout, activeFrameId]'), ['myframe', 'a2'], 'the tapped layout is the one that is used');
    await b.ctx.close();
  }
  { // 4. One layout in the folder, everything in one folder, a layout guests may no longer pick, a deleted frame
    const b = await open(); await b.ev(FRAMES); await b.ev(TWO);
    await b.guest(); await b.tap(3); ok(await b.until('!pickOpen && activeFrameId === "c1"'), 'a folder with one layout starts with it right away'); await b.ctx.close();
    const c = await open(); await c.ev(FRAMES);
    await c.ev(`layoutFolders = [{ id: 'fa', name: 'All', keys: ['frame:a1','frame:a2','frame:b1','frame:b2','frame:c1'] }, { id: 'fb', name: 'Empty', keys: [] }]; lfOn = true; 0`);
    await c.guest(); ok((await c.names()).length === 5, 'only one folder has something in it: no folder screen'); await c.cancel();
    await c.ev(TWO); await c.ev(`chooseIds = ['a1', 'a2', 'b1']; syncActiveDesignSlot(); 0`);
    await c.guest(); eq(await c.names(), ['Package A', 'Package B'], 'unticked layouts are gone, and so is Other layouts'); await c.cancel();
    await c.ev(`myFrames = myFrames.filter((f) => f.id !== 'b1'); chooseIds = ['a1', 'a2', 'b2', 'c1']; syncActiveDesignSlot(); 0`);
    await c.guest(); await c.tap(2); ok(await c.until('!pickOpen && activeFrameId === "b2"'), 'a deleted frame drops out of its folder'); await c.ctx.close();
  }
  { // 5. Saved with the setup, and a damaged or old setup loads
    const b = await open(); await b.ev(FRAMES); await b.ev(TWO);
    const snap = await b.ev('JSON.parse(JSON.stringify(snapshotSetup()))');
    eq(snap.layoutFolders, { on: true, list: [{ id: 'fa', name: 'Package A', keys: ['frame:a1', 'frame:a2'] }, { id: 'fb', name: 'Package B', keys: ['frame:b1', 'frame:b2'] }] }, 'saved with the setup');
    await b.ev('window.__s = JSON.parse(JSON.stringify(snapshotSetup())); lfOn = false; layoutFolders = []; applySetup(window.__s); 0'); await b.wait(300);
    eq(await b.ev('lfSnapshot()'), snap.layoutFolders, 'and comes back');
    await b.ev('delete window.__s.layoutFolders; applySetup(window.__s); 0'); eq(await b.ev('[lfOn, layoutFolders]'), [false, []], 'a setup from before: off');
    eq(await b.ev(`[lfClean(null), lfClean({ on: true }), lfClean({ on: true, list: ['x', null, { id: 'a b', name: 5, keys: ['strip', 3, 'strip'] }] })].map((x) => [x.on, x.list.map((f) => [f.name, f.keys])])`),
      [[false, []], [false, []], [true, [['', ['strip']]]]], 'damaged settings are cleaned');
    await b.ctx.close();
  }
  { // Off again keeps the folders for next time
    const b = await open(); await b.ev(FRAMES); await b.ev(TWO); await b.ev(`switchTab('setup', { keepCam: true }); goStep(3); lfRefresh(true); 0`); await b.p.click('#lfToggle'); await b.wait(150);
    ok(await b.ev('!lfOn && layoutFolders.length === 2'), 'switched off: the folders are kept'); await b.guest(); ok((await b.names()).length === 5, 'and guests see everything again'); await b.cancel(); await b.ctx.close();
  }
  { // 6. Own frames next to built-in layouts, then with two Ready designs
    const b = await open(); await b.ev(FRAMES);
    await b.ev(`guestLayoutSet = ['strip', 'grid4']; setupLayout = 'strip'; setLayout('strip'); syncActiveDesignSlot(); layoutFolders = [{ id: 'f1', name: 'Mixed', keys: ['strip', 'frame:a1'] }]; lfOn = true; 0`);
    await b.guest(); eq(await b.names(), ['Mixed', 'Other layouts'], 'built-in layouts and own frames go in the same folders');
    await b.tap(1); ok((await b.names()).length === 2 && (await b.title()) === 'Mixed', 'both in one list, no third screen');
    const i = (await b.ev('pickKeys')).indexOf('strip') + 1; await b.tap(i); ok(await b.until('!pickOpen && currentLayout === "strip"'), 'the built-in layout is used'); await b.ctx.close();
    const d = await open(); await d.ev(FRAMES);
    await d.ev(`guestLayoutSet = []; setupLayout = 'strip'; setLayout('strip'); ensureGuestDesigns(); syncActiveDesignSlot();
      guestDesigns.push(Object.assign(JSON.parse(JSON.stringify(captureCurrentDesignSlot(guestDesigns[0]))), { id: 'gd-9', name: 'Gold', customNamed: true, layout: 'grid4', guestPick: true, guestLayouts: ['solo'] })); guestDesigns[0].name = 'Rose'; guestDesigns[0].customNamed = true;
      layoutFolders = [{ id: 'f1', name: 'Designs', keys: ['design:' + guestDesigns[0].id, 'design:gd-9'] }, { id: 'f2', name: 'Frames', keys: ['frame:a1', 'frame:b1'] }, { id: 'f3', name: 'Gold and Polaroid', keys: ['design:gd-9', 'frame:c1'] }]; lfOn = true; 0`);
    await d.guest(); eq(await d.names(), ['Designs', 'Frames', 'Gold and Polaroid', 'Other layouts'], 'Ready designs go in as a whole');
    await d.tap(1); eq(await d.names(), ['Rose', 'Gold'], 'the designs of the folder'); await d.p.click('#pickBackBtn'); await d.wait(400);
    await d.tap(3); eq(await d.names(), ['Gold', 'Polaroid'], 'a design and a frame together'); await d.tap(1);
    await d.until('pickOpen || state !== "idle"'); ok(await d.ev('activeDesignIdx') === 1, 'the tapped design is opened');
    if (await d.ev('pickOpen')) { ok((await d.ev('pickKeys')).includes('solo'), 'then its layouts'); await d.p.click('#pickBackBtn'); await d.wait(400); eq(await d.names(), ['Gold', 'Polaroid'], 'Back from there goes to the folder'); }
    await d.cancel(); await d.ctx.close();
  }
  { // 7. A guest who paid for a package only gets that package's layouts
    const b = await open(); await b.ev(FRAMES); await b.ev(TWO);
    await b.ev(`payActive = () => true; payGate = async () => true; payCfg.dual = true; payCfg.options = [{ id: 'o1', label: 'P1', price: 100, tier: 'all', layouts: ['frame:a1', 'frame:b1', 'frame:b2'] }, { id: 'o2', label: 'P2', price: 50, tier: 'all', layouts: ['frame:b1', 'frame:b2'] }];
      window.__pay = ''; payGate = async () => { sessionPayLabel = window.__pay; return true; }; 0`);
    await b.ev(`window.__pay = 'P1'; 0`); await b.guest(); eq(await b.names(), ['Package A', 'Package B'], 'only folders with something the guest paid for');
    await b.tap(1); ok(await b.until('!pickOpen && activeFrameId === "a1"'), 'and only the paid layout in it'); await b.ctx.close();
    const c = await open(); await c.ev(FRAMES); await c.ev(TWO);
    await c.ev(`payActive = () => true; payCfg.dual = true; payCfg.options = [{ id: 'o2', label: 'P2', price: 50, tier: 'all', layouts: ['frame:b1', 'frame:b2'] }]; payGate = async () => { sessionPayLabel = 'P2'; return true; }; 0`);
    await c.guest(); eq(await c.names(), ['Cream', 'Green'], 'paid for one folder: straight to its layouts'); await c.cancel(); await c.ctx.close();
  }
  { // 8. The guest monitor, and "See what guests see"
    const b = await open(); await b.ev(FRAMES); await b.ev(TWO);
    const [g] = await Promise.all([b.ctx.waitForEvent('page'), b.ev('void openGuestScreen()')]); await g.setViewportSize({ width: 600, height: 1000 }); await b.wait(500);
    await b.guest(); await b.wait(300);
    const gn = () => g.evaluate(() => [...document.querySelectorAll('.pkg .pkn')].map((x) => x.textContent));
    eq(await gn(), ['Package A', 'Package B', 'Other layouts'], 'the guest monitor shows the folders');
    await g.evaluate(() => document.querySelectorAll('.pkg .pkb')[1].click()); await b.wait(600); eq(await gn(), ['Cream', 'Green'], 'a tap there opens the folder');
    const cut = await g.evaluate(() => [...document.querySelectorAll('.pkg .pkb')].some((x) => { const r = x.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1; })); ok(!cut, 'no card runs off the guest monitor');
    await b.cancel(); await g.close(); await b.wait(300);
    await b.ev(`switchTab('setup', { keepCam: true }); goStep(3); lfRefresh(true); 0`); await b.p.click('#lfSee'); await b.until('pickOpen'); await b.wait(200);
    eq(await b.names(), ['Package A', 'Package B', 'Other layouts'], 'the preview shows the folders'); await b.p.click('#pickGrid .pick-btn:nth-child(1)'); await b.wait(200); ok(await b.ev('pickOpen && state === "idle" && !flowBusy'), 'and a tap in it starts nothing');
    await b.ctx.close();
  }
  { // 9. No card cut off on small and large screens; the Setup box fits a phone
    for (const [w, h] of [[390, 844], [800, 1280], [1280, 800], [1080, 1920]]) {
      const b = await open({ width: w, height: h }); await b.ev(FRAMES); await b.ev(TWO); await b.ev(`layoutFolders[0].name = 'Package A 4x6 with 2 prints'; lfRefresh(true); 0`);
      if (w === 390) { await b.ev(`document.getElementById('lfBox').scrollIntoView(); 0`); await b.wait(200); ok(await b.p.evaluate(() => { const r = document.getElementById('lfBox'); return r.scrollWidth <= r.clientWidth + 1 && r.getBoundingClientRect().right <= innerWidth; }), 'the folder settings fit a phone'); }
      await b.guest(); await b.wait(300);
      const out = await b.p.evaluate(() => [...document.querySelectorAll('#pickGrid .pick-btn')].filter((x) => { const n = x.querySelector('.pick-name'); return n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().bottom > x.getBoundingClientRect().bottom; }).length);
      ok(!out, `folder names fit their cards at ${w}x${h}`); await b.ctx.close();
    }
  }
  { // Names: a renamed frame and a renamed design show their new name in the folder and to guests. Designs are picked in the Design step.
    const b = await open(); await b.ev(FRAMES); await b.ev(`layTabSet('frames'); 0`); await b.ev(TWO); await b.ev(`lfOpen = { fa: true }; lfRefresh(true); 0`);
    await b.p.fill('.frame-name-input', 'Barkada'); await b.p.press('.frame-name-input', 'Tab'); await b.until(`[...document.querySelectorAll('.lf-nm')].some((x) => x.textContent === 'Barkada')`);
    ok(await b.ev(`document.querySelector('[data-lf="fa"] .lf-nm').textContent`) === 'Barkada', 'a renamed frame has its new name in the folder');
    await b.guest(); await b.tap(1); eq(await b.names(), ['Barkada', 'Blue'], 'and for guests'); await b.cancel(); await b.ctx.close();
    const d = await open(); await d.ev(`goStep(1); document.getElementById('gdMultiBtn').click(); 0`); await d.wait(400);
    for (const i of [1, 2]) { await d.ev(`document.querySelectorAll('#themeSection .theme-card')[${i}].querySelector('.theme-pick').click(); 0`); await d.until(`guestDesigns.length === ${i + 1}`); await d.wait(500); }
    await d.ev(`guestDesigns[2].name = 'Debut'; guestDesigns[2].customNamed = true; goStep(3); 0`); await d.until(shown);
    await d.ev(`layoutFolders = [{ id: 'fa', name: 'Package A', keys: ['design:' + guestDesigns[1].id, 'design:' + guestDesigns[2].id] }]; lfOn = true; lfOpen = { fa: true }; lfRefresh(true); 0`);
    await d.until(`document.querySelectorAll('.lf-row img').length >= 2`);
    ok(await d.ev(`document.querySelectorAll('.lf-row').length`) === 3 && await d.ev(`[...document.querySelectorAll('.lf-row')].slice(1).every((r) => r.querySelector('img'))`), 'Ready designs are listed with their picture');
    await d.guest(); await d.tap(1); ok((await d.names()).length === 2 && (await d.names())[1] === 'Debut', 'guests pick a Ready design inside the folder');
    await d.tap(2); await d.until('pickOpen || state !== "idle"'); ok(await d.ev('activeDesignIdx') === 2, 'and get that design'); await d.ctx.close();
  }
  { // 10. Every built-in layout on (30), in seven folders: all folders in sight at once, and pictures in the tick lists
    const ALL = `allLayoutsTicked() || document.getElementById('tickAllLayoutsBtn').click();
      layoutFolders = [['A', ['strip', 'strip4']], ['B', ['grid4', 'duo']], ['C', ['grid', 'solo']], ['D', ['keychain']], ['E', ['news1', 'news2']], ['F', ['receipt', 'receiptc']]].map((f, i) => ({ id: 'x' + i, name: 'Package ' + f[0], keys: f[1] })); lfOn = true; lfOpen = { x1: true }; lfRefresh(true); 0`;
    for (const [w, h] of [[800, 1280], [1280, 800], [1024, 768]]) {
      const b = await open({ width: w, height: h }); await b.ev(ALL); await b.guest(); await b.wait(500);
      ok((await b.names()).length === 7 && await b.p.evaluate(() => { const g = document.getElementById('pickGrid').getBoundingClientRect(); return [...document.querySelectorAll('#pickGrid .pick-btn')].every((x) => { const r = x.getBoundingClientRect(); return r.top >= g.top - 1 && r.bottom <= g.bottom + 1 && r.left >= 0 && r.right <= innerWidth; }); }), `seven folders fit without scrolling at ${w}x${h}`);
      await b.tap(2); ok(!(await b.p.evaluate(() => document.getElementById('pickOverlay').classList.contains('pick-wrap'))), 'the layouts inside keep the arrangement chosen in Setup');
      await b.cancel();
      if (w === 800) { await b.ev(`switchTab('setup', { keepCam: true }); goStep(3); 0`); const pics = `[...document.querySelectorAll('[data-lf="x1"] .lf-row')].filter((r) => r.querySelector('img')).length`; await b.until(pics + ' === 30', 12000); ok(await b.ev(pics) === 30 && await b.ev(`document.querySelectorAll('.lf-row').length`) === 30, 'every layout has its picture, and only the open list is drawn'); }
      await b.ctx.close();
    }
  }
  eq(errs, [], 'no page errors');
} catch (e) { bad++; console.error('FAIL: stopped: ' + ((e && e.stack) || e)); }
await browser.close(); srv.close();
console.log(bad ? bad + ' of ' + n + ' checks failed' : 'OK: layout folders (' + n + ' checks)');
process.exit(bad ? 1 : 0);
