// iPad booth app: the Photographer desk takes photos straight from the Roving DSLR Bridge over the phone's hotspot or the same Wi-Fi.
// Opens the real protected/booth.html with a stand-in iPad app.  node scripts/test-ipad-desk-receive.mjs   (exit 1 on a problem)
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
let bad = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error('FAIL: ' + m); } };
let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('SKIP: page checks need Playwright'); process.exit(0); }
const HOOK = 'setTimeout(wireGuestDecorInteractions, 0);';
ok(built.split(HOOK).length === 2, 'test hook not found in the page');

function page({ roving = true, online = false, oldApp = false } = {}) {
  const PB = { ios: true, offline: true, type: 'rental', exp: Date.now() + 9e9, folderKey: 'test', selfTrial: online, extras: { roving }, desktop: { v: '1.1.140', os: 'ios', appMode: online ? 'online' : 'offline', online }, print: { enabled: true, sizes: ['4x6'] } };
  // What ios/photobooth4u gives the page. window.__ip = the iPad's address ('' = not on a Wi-Fi), window.__inbox = photos the phone sent.
  const app = `window.__PB=${JSON.stringify(PB)};window.__ip='';window.__inbox=[];window.__scans=0;window.__PBLocal={
    drive:function(){return '{"ok":true}'},driveAsync:function(){return Promise.resolve('{"ok":true}')},saveImage:function(){return true},saveImageAsync:function(){return Promise.resolve('{"ok":true}')},
    lanBase:function(){return window.__ip?'http://'+window.__ip+':47777':''},localBase:function(){return ''},photosPath:function(){return 'Files'},isOnline:function(){return false},isCellular:function(){return false}
    ${oldApp ? '' : `,roveInfo:function(){return window.__ip?'http://'+window.__ip+':47777/send/abcdefgh1234/photos':''},
    roveScan:function(){window.__scans++;return JSON.stringify(window.__inbox.map(function(f){return{name:f.name,size:9,mtime:f.mtime}}))},
    roveTake:function(nm){var i=window.__inbox.findIndex(function(f){return f.name===nm});if(i<0)return '';return window.__inbox.splice(i,1)[0].b64}`}};`;
  return built.replace('</head>', () => '<script>' + app + '</script></head>').replace(HOOK, () => HOOK + '\nwindow.__ev = function (s) { return eval(s); };');
}
let html = '';
const srv = http.createServer((q, r) => { if (q.url === '/') { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html); } else { r.statusCode = 404; r.end('{}'); } });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
async function open(o) {
  html = page(o);
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, permissions: ['camera', 'microphone'] });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => ok(false, 'page error: ' + String(e).slice(0, 200)));
  await p.route((u) => /^https?:$/.test(u.protocol) && u.hostname !== '127.0.0.1', (r) => r.abort());
  await p.goto('http://127.0.0.1:' + srv.address().port + '/');
  await p.waitForFunction(() => window.__ev); await p.waitForTimeout(900);
  const ev = (s) => p.evaluate((x) => window.__ev(x), s);
  const until = async (s, ms = 6000) => { for (let t = 0; t < ms; t += 100) { if (await ev(s)) return true; await p.waitForTimeout(100); } return false; };
  const send = (name) => p.evaluate((nm) => { const c = document.createElement('canvas'); c.width = 300; c.height = 200; c.getContext('2d').fillRect(0, 0, 150, 200); window.__inbox.push({ name: nm, mtime: Date.now(), b64: c.toDataURL('image/jpeg').split(',')[1] }); }, name);
  const join_ = (ip) => p.evaluate((i) => { window.__ip = i; window.dispatchEvent(new Event('pb-lan-change')); }, ip);
  await ev('leaveStartScreen(); 0');
  return { ctx, p, ev, until, send, join: join_ };
}
const LINK = `document.getElementById('deskPhoneLink').textContent`, NOTE = `document.getElementById('deskPhoneNote').textContent`, PILL = `document.getElementById('deskConnectPill').textContent`;

try {
  { // Offline booth, desk opened before the iPad is on the phone's hotspot
    const b = await open();
    await b.ev('openDesk(); deskSetTab("deskSecConnect"); 0');
    ok(await b.until(NOTE + `.includes('hotspot of the phone')`), 'no Wi-Fi: says to join the phone hotspot, got: ' + await b.ev(NOTE));
    ok(await b.p.isVisible('#deskPhone') && await b.ev(LINK) === '', 'no Wi-Fi: the panel shows, without a dead QR');
    await b.join('172.20.10.3');
    ok(await b.until(LINK + ` === 'http://172.20.10.3:47777/send/abcdefgh1234/photos'`), 'joined the hotspot: the QR appears by itself');
    ok(await b.ev(`document.querySelectorAll('#deskPhoneQr img').length`) === 1, 'one QR');
    ok(await b.until(`${PILL} === 'Ready'`), 'Connect says Ready, got ' + await b.ev(PILL));
    ok(await b.p.isHidden('#deskPhoneVia'), 'offline: no internet button');
    if (process.env.SHOT) await b.p.screenshot({ path: process.env.SHOT });
    await b.join('192.168.43.20');
    ok(await b.until(LINK + `.includes('192.168.43.20')`), 'another network: the QR follows');
    await b.send('a.jpg'); await b.send('b.jpg');
    ok(await b.until('deskQueue.length === 2'), 'two photos reach the desk');
    ok(await b.until('deskQueue.every(function (x) { return x.phone && x.thumb; })'), 'they are real pictures');
    // Desk closed: still received; never during a guest's countdown.
    await b.ev('closeDesk(); state = "capturing"; 0'); await b.p.waitForTimeout(300);
    const scans = await b.p.evaluate(() => window.__scans);
    await b.send('c.jpg'); await b.p.waitForTimeout(2600);
    ok(await b.ev('deskQueue.length') === 2 && await b.p.evaluate(() => window.__scans) === scans, 'not read during a session');
    await b.ev('state = "idle"; 0');
    ok(await b.until('deskQueue.length === 3 && roveUnseen === 1'), 'taken right after the session');
    await b.ctx.close();
  }
  { // Online Mode: both ways
    const b = await open({ online: true });
    await b.join('192.168.1.8'); await b.ev('openDesk(); deskSetTab("deskSecConnect"); 0');
    ok(await b.until(LINK + `.includes('192.168.1.8')`), 'online: the Wi-Fi QR first');
    ok(await b.p.isVisible('#deskPhoneVia'), 'online: the internet button shows');
    await b.ev('driveReady = function () { return true; }; getUploadTicket = function () { return Promise.resolve("TICKET"); }; 0');
    await b.ev(`document.getElementById('deskPhoneVia').click(); 0`);   // (the trial pop-up lies over it here)
    ok(await b.until(LINK + `.includes('/rove/#t=TICKET')`), 'online: the internet link, got ' + await b.ev(LINK));
    await b.send('d.jpg');
    ok(await b.until('deskQueue.length === 1'), 'Wi-Fi photos still arrive while the internet QR shows');
    await b.ev(`document.getElementById('deskPhoneVia').click(); 0`);   // (the trial pop-up lies over it here)
    ok(await b.until(LINK + `.includes('192.168.1.8')`), 'and back');
    await b.ctx.close();
  }
  for (const [o, why] of [[{ roving: false }, 'without the extra'], [{ oldApp: true }, 'an iPad app without the receiver']]) {
    const b = await open(o);
    await b.join('192.168.1.8'); await b.ev('openDesk(); deskPhoneUi(); 0'); await b.p.waitForTimeout(1200);
    ok(await b.ev(`document.getElementById('deskPhone').hidden`) && await b.p.evaluate(() => window.__scans) === 0, why + ': no QR, no polling');
    await b.ctx.close();
  }
} finally { await browser.close(); srv.close(); }
console.log(bad ? bad + ' of ' + n + ' checks failed' : 'OK: iPad desk receives over Wi-Fi / hotspot (' + n + ' checks)');
process.exit(bad ? 1 : 0);
