// Laptop + guest screen (second monitor): a guest records a whole video message on the GUEST screen (protected/src/ui/guestbook-guest-screen.js).
// Before: the guestbook opened on the laptop only, a tap on the guest screen started photos behind it, and "Video Message" there started a photo session.
// Real protected/booth.html, a real guest window and real recordings (Chrome's test camera).  node scripts/test-guestbook-guest-screen.mjs   (exit 1 on a problem)
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const built = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'protected', 'booth.html'), 'utf8');
let bad = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error('FAIL: ' + m); } };
ok(built.includes('function vgGuestSync()'), 'the page is not built: npm run build');
ok(/function boothTrigger\(fromGuest\) \{[\s\S]{0,260}vgIsOpen\(\)\) return;/.test(built), 'nothing starts a photo session while the guestbook is open');

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('SKIP: page checks need Playwright'); process.exit(bad ? 1 : 0); }
const HOOK = 'setTimeout(wireGuestDecorInteractions, 0);';
ok(built.split(HOOK).length === 2, 'test hook not found in the page');
const args = ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const browser = await chromium.launch({ args, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });

async function booth(only) {
  const t = only ? 'guestbook only: ' : 'photo booth with a guestbook: ';
  const pb = { type: 'rental', exp: Date.now() + 9e9, folderKey: 'test', lockFolder: true, traditional: true, extras: { video: true }, print: { enabled: true, sizes: ['4x6'] }, ...(only ? { guestbookOnly: true } : {}) };
  const html = built.replace('</head>', () => '<script>window.__PB=' + JSON.stringify(pb) + ';</script></head>').replace(HOOK, () => HOOK + '\nwindow.__ev = function (s) { return eval(s); };');
  const srv = http.createServer((q, r) => { if (q.url === '/') { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html); } else { r.statusCode = 404; r.end('{}'); } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, permissions: ['camera', 'microphone'] });
  const p = await ctx.newPage(), errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto('http://127.0.0.1:' + srv.address().port + '/');
  await p.waitForFunction(() => window.__ev); await p.waitForTimeout(800);
  const ev = (s) => p.evaluate((x) => window.__ev(x), s), wait = (ms) => p.waitForTimeout(ms);
  const until = async (f, ms) => { for (let i = 0; i < ms; i += 100) { if (await f()) return true; await wait(100); } return false; };
  const st = (s, ms = 9000) => until(() => ev(`vg.state === '${s}'`), ms);
  const openGuest = async () => { const [w] = await Promise.all([ctx.waitForEvent('page'), ev('void openGuestScreen()')]); await w.setViewportSize({ width: 600, height: 1000 }); await wait(500); return w; };
  let g = await openGuest();
  const vis = (s) => g.evaluate((x) => { const e = document.querySelector(x); return !!(e && e.checkVisibility() && e.getBoundingClientRect().width); }, s);
  const pic = () => g.evaluate(() => { const o = document.getElementById('vgOverlay'), v = o.querySelector('video'), el = v.hidden ? o.querySelector('canvas') : v, c = document.createElement('canvas'); c.width = 40; c.height = 24; const x = c.getContext('2d'); x.drawImage(el, 0, 0, 40, 24); return { via: v.hidden ? 'drawn' : 'camera', sum: x.getImageData(0, 0, 40, 24).data.reduce((a, b, i) => (i % 4 === 3 ? a : a + b), 0) }; });
  const moving = async (via, m) => { const a = await pic(); let b = a; await until(async () => (b = await pic()).sum !== a.sum, 2500); ok(a.via === via && a.sum > 0 && b.sum !== a.sum, t + m + ' ' + JSON.stringify([a, b])); };

  await ev("leaveStartScreen(); driveReady = function () { return true; }; window.__up = []; quickUpload = async function (b, name) { window.__up.push({ name: name, size: b.size }); return { url: 'https://example.com/v', fileId: 'x' }; }; qrImageUrl = function () { return document.createElement('canvas').toDataURL(); }; gbPrefs.length = 15; gbPrefs.questions = ['First question?', 'Second question?']; 0");
  if (!only) await ev('welcomeConsentOn = true; syncConsentChip(); setWelcomeShortcutsUI({ vg: true, spin360: false, outPick: false }); refreshWelcome(); scheduleWelcomeRender(); 0');
  await ev('switchTab("session", { keepCam: true })');
  if (only) { await until(() => ev('G.welOn'), 8000); await wait(500); await g.mouse.click(300, 480); }
  else {
    const at = "(function () { var h = G.welOn && welHits.get(G.res.getAttribute('src')), r = G.res.getBoundingClientRect(), b = h && h.list.find(function (o) { return o.id === 'vg'; }); return b && Math.abs(h.a - r.width / r.height) < .05 ? { x: r.left + (b.x + b.w / 2) * r.width, y: r.top + (b.y + b.h / 2) * r.height } : null; })()";
    let xy = null; await until(async () => (xy = await ev(at)), 9000); ok(!!xy, t + 'Video Message is found in the Welcome picture');
    await g.click('#gCons'); if (xy) await g.mouse.click(xy.x, xy.y);
  }
  ok(await until(() => vis('#vgOverlay'), 10000), t + 'a tap opens the guestbook on the guest screen');
  ok(await ev('vgIsOpen()') && await ev('state') === 'idle' && !(await ev('flowBusy')), t + 'and no photo session');
  await wait(500); await moving('drawn', 'guests see themselves (mirrored recording)');
  await ev('gbPrefs.mirror = false; vgLookApply(); 0'); await wait(500); await moving('camera', 'guests see themselves (plain camera)');
  await ev('gbPrefs.mirror = true; vgLookApply(); 0');
  ok(await g.evaluate(() => document.querySelector('#vgOverlay video').muted), t + 'sound plays once'); ok(!(await vis('#vgFlip')) && !(await vis('#vgInfo')), t + 'no operator controls for guests');
  ok(await g.evaluate(() => document.getElementById('vgOverlay').classList.contains('fit')), t + 'a wide camera is shown whole on an upright monitor');
  await g.click('#vgQNext'); await wait(150); ok((await g.textContent('#vgQText')) === 'Second question?', t + 'Another question');
  await g.click('#vgLookBtn'); await wait(150); await g.click('#vgLooks .vg-look:nth-child(3)'); await wait(200); ok(await ev("vg.look === document.querySelectorAll('#vgLooks .vg-look')[2].dataset.k"), t + 'a look can be chosen'); await moving('drawn', 'with the look');
  await g.mouse.click(300, 330); await g.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))); await ev("boothTrigger(true); boothTrigger(false)"); await wait(300);
  ok(await ev('state') === 'idle' && !(await ev('flowBusy')) && await ev('vgIsOpen()'), t + 'a stray tap, Space or a clicker starts nothing');
  await g.click('#vgMain'); ok(await until(() => vis('#vgBig'), 5000), t + 'countdown'); ok(await st('recording'), t + 'Record'); await wait(1800);
  ok(/^REC \d+$/.test(await g.textContent('#vgBig')) && (await g.textContent('#vgMain')) === 'Stop', t + 'REC and Stop');
  await g.click('#vgMain'); ok(await st('review'), t + 'Stop'); await wait(600); await moving('drawn', 'the message plays there');
  await g.click('#vgSecond'); ok(await st('idle'), t + 'Retake'); await g.click('#vgMain'); await st('recording'); await wait(1300); await g.click('#vgMain'); await st('review'); await wait(200);
  await g.click('#vgMain'); ok(await st('done'), t + 'Save'); await wait(200); ok(await vis('#vgQr img'), t + 'QR code');
  const up = await ev('window.__up'); ok(up.length === 1 && up[0].size > 1000, t + 'one message is saved'); if (!only) ok(/_guestbook_OK-TO-POST\./.test(up[0].name), t + 'with this guest\'s own tick: ' + up[0].name);
  if (!only) { await g.click('#vgMain'); await wait(300); ok(await ev('deviceTag()') === '_PRIVATE', t + 'the next guest starts as private'); await ev("vg.state = 'done'; vgUi(); 0"); }
  await ev('GBO_QR_S = 1; GBO_THANKS_S = 1; 0'); ok(await until(async () => !(await vis('#vgOverlay')), 8000) && !(await ev('vgIsOpen()')), t + 'back to Welcome by itself'); ok(await ev('G.vgg.v.srcObject === null'), t + 'the camera is let go');
  await ev('void openVg()'); ok(await until(() => vis('#vgOverlay'), 9000), t + 'opened on the laptop: guests see it');
  await g.close(); await wait(1800); ok(await ev('vgIsOpen()'), t + 'guest window closed: the laptop goes on'); g = await openGuest(); ok(await vis('#vgOverlay'), t + 'opened again: it is there'); await g.click('#vgClose'); await wait(200); ok(!(await ev('vgIsOpen()')), t + 'Close');
  await ev('void openVg({ tune: true })'); await until(() => ev('vgIsOpen()'), 9000); await wait(300); ok(!(await vis('#vgOverlay')), t + 'the owner\'s test video is not shown to guests'); await ev('closeVg()');
  ok(!errs.length, t + errs.join(' / '));
  await ctx.close(); srv.close();
}
try { await booth(true); await booth(false); } finally { await browser.close(); }
if (bad) { console.error(bad + ' of ' + n + ' checks failed'); process.exit(1); }
console.log('OK: guests can record a video message on the guest screen (' + n + ' checks).');
