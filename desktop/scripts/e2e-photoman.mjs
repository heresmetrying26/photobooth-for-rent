// Runs a TEST build of Photoman like a person would: opens it, activates it with a test licence, takes photos with a
// pretend camera and sends one the way the Roving DSLR Bridge does. Fails on any step that does not happen.
//
//   node scripts/e2e-photoman.mjs keys <dir>          makes a throwaway key pair; build with PB4U_LICENSE_PUB=<dir>/pub.txt
//   node scripts/e2e-photoman.mjs run <exe> <dir>     runs that build (never a release build: it cannot accept this key)
//   node scripts/e2e-photoman.mjs android <apk> <dir> the same on a running Android emulator (android/scripts/make-test-build.mjs)
import { generateKeyPairSync, createPrivateKey, sign } from 'node:crypto';
import { writeFileSync, readFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const [cmd, a, b] = process.argv.slice(2);
if (cmd === 'keys') {
  mkdirSync(a, { recursive: true });
  const k = generateKeyPairSync('ed25519');
  writeFileSync(join(a, 'key.der'), k.privateKey.export({ format: 'der', type: 'pkcs8' }));
  writeFileSync(join(a, 'pub.txt'), k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'));
  process.exit(0);
}

const PORT = 9333, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ANDROID = cmd === 'android', PKG = 'com.photobooth4u.photoman';
const adb = (...x) => execFileSync('adb', x, { encoding: 'utf8' }).trim();
const errors = [];
let app = null, log = '';
function signLicence(mid) {
  const now = Date.now(), day = 86400000;
  const payload = { typ: 'pb4u-desktop', mid, iat: now, chk: now + 30 * day, hard: now + 60 * day, lifetime: true, exp: null, renter: 'Test run', code: 'TEST', feat: {} };
  const head = 'PB4U-LIC1.' + Buffer.from(JSON.stringify(payload)).toString('base64url');
  const key = createPrivateKey({ key: readFileSync(join(b, 'key.der')), format: 'der', type: 'pkcs8' });
  return head + '.' + sign(null, Buffer.from(head), key).toString('base64url');
}
if (!ANDROID) {
  const env = { ...process.env, PB4U_SERVER: 'http://127.0.0.1:1', ELECTRON_ENABLE_LOGGING: '1' };   // no talking to the real server
  const args = ['--remote-debugging-port=' + PORT, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'pm-e2e-'))];
  if (process.platform === 'linux') args.push('--no-sandbox');
  app = spawn(a, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  app.stdout.on('data', (d) => { log += d; }); app.stderr.on('data', (d) => { log += d; });
}
const stop = () => { if (app) app.kill(); else { try { log = adb('logcat', '-d', '-s', 'PBBooth:E', 'AndroidRuntime:E', 'PBTEST:I'); } catch { /* emulator gone */ } } };
// The test app's debugging socket carries its process number, so it is forwarded again after every start.
function forward() {
  try { adb('forward', 'tcp:' + PORT, 'localabstract:webview_devtools_remote_' + adb('shell', 'pidof', PKG)); } catch { /* not started yet */ }
}
let ws = null, seq = 0;
const waiting = new Map();

async function connect() {
  for (let i = 0; i < 90; i++) {
    try {
      if (ANDROID) forward();
      const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
      const page = list.find((t) => t.type === 'page' && (ANDROID || t.url.startsWith('app://booth')));
      if (page) {
        if (ws) ws.close();
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
        ws.onmessage = (m) => {
          const j = JSON.parse(m.data);
          if (j.method === 'Runtime.exceptionThrown') errors.push(String(j.params.exceptionDetails.exception?.description || j.params.exceptionDetails.text).slice(0, 300));
          const w = waiting.get(j.id);
          if (w) { waiting.delete(j.id); w(j); }
        };
        await send('Runtime.enable');
        return;
      }
    } catch { /* not up yet */ }
    await sleep(1000);
  }
  throw new Error('the app did not open a window');
}
function send(method, params) {
  return new Promise((ok, no) => {
    const id = ++seq, t = setTimeout(() => no(new Error(method + ' got no answer')), 20000);
    waiting.set(id, (j) => { clearTimeout(t); ok(j.result); });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}
async function js(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description || r.exceptionDetails.text).slice(0, 300));
  return r.result.value;
}
async function until(expression, what, seconds = 45) {
  for (let i = 0; i < seconds * 2; i++) {
    try { if (await js(expression)) { console.log('ok   ' + what); return; } } catch { await connect(); }   // the page reloaded
    await sleep(500);
  }
  throw new Error(what + ' did not happen');
}
async function shot(name) {
  try { writeFileSync(join(b, name), Buffer.from((await send('Page.captureScreenshot')).data, 'base64')); } catch { /* picture only */ }
}

const count = "parseInt(((document.getElementById('deskQfAll')||{}).textContent||'').replace(/\\D/g,''),10)||0";
try {
  if (ANDROID) {
    adb('install', '-g', '-r', a);          // -g: camera permission already allowed
    adb('logcat', '-c');
    adb('shell', 'am', 'start', '-n', PKG + '/com.photobooth4u.booth.MainActivity');
    let mid = '';
    for (let i = 0; i < 90 && !mid; i++) { await sleep(1000); mid = (adb('logcat', '-d', '-s', 'PBTEST:I').match(/mid=(AND-[A-Z0-9-]+)/) || [])[1] || ''; }
    if (!mid) throw new Error('the app did not start');
    console.log('ok   the app started and asks for activation');
    adb('shell', 'am', 'force-stop', PKG);
    adb('shell', 'am', 'start', '-n', PKG + '/com.photobooth4u.booth.MainActivity', '--es', 'pbtest', signLicence(mid));
    await connect();
    console.log('ok   activated with the test licence');
  } else {
    await connect();
    await until('!!(window.pb4u && window.pb4u.activateOffline)', 'the activation screen opened');
    await shot('1-activation.png');
    const res = await js('window.pb4u.activateOffline(' + JSON.stringify(signLicence((await js('window.pb4u.info()')).licence.mid)) + ')');
    if (!res.ok) throw new Error('activation: ' + res.error);
    console.log('ok   activated with the test licence');
    await js("setTimeout(function(){ location.href = 'app://booth/?app=photoman'; }, 50), true");
    await sleep(3000); await connect();
  }
  await until("!!document.getElementById('pmCam') && !document.getElementById('pmCam').hidden && !document.getElementById('deskOverlay').hidden", 'the desk and camera opened');
  await until("(function(){var c=document.getElementById('pmCamView');if(!c.width)return false;var d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;for(var i=0;i<d.length;i+=4000)if(d[i]+d[i+1]+d[i+2]>60)return true;return false})()", 'the camera shows a picture');
  let n = await js(count);
  await js("document.getElementById('pmCamShoot').click(), true");
  await until(count + ' > ' + n, 'Take photo adds it to the Queue', 30);
  n = await js(count); await sleep(1500);
  if (ANDROID) adb('shell', 'input', 'keyevent', '62');
  else {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  }
  await until(count + ' > ' + n, 'the Space key (a clicker) takes a photo', 30);

  // The same requests the Roving DSLR Bridge makes, over the network address the app shows in its QR code.
  let base;
  if (ANDROID) {
    const url = await js('window.__PBLocal.roveInfo()');
    if (!url) throw new Error('the app shows no address for the Bridge');
    const u = new URL(url);
    adb('forward', 'tcp:47999', 'tcp:' + u.port);        // the emulator's network is private to it
    base = 'http://127.0.0.1:47999' + u.pathname.replace(/\/photos$/, '');
  } else {
    const info = await js('window.pb4u.roveInfo()');
    if (!info.sendUrl) console.log('skip this machine has no network address for phones; using this computer instead');
    base = info.previewBase.replace(/\/photos$/, '');
  }
  const jpg = Buffer.from((await js("(function(){var c=document.createElement('canvas');c.width=900;c.height=600;var x=c.getContext('2d');x.fillStyle='#2a7';x.fillRect(0,0,900,600);return c.toDataURL('image/jpeg')})()")).split(',')[1], 'base64');
  const hello = await (await fetch(base + '/hello')).json();
  if (!hello.ok) throw new Error('the Bridge check-in failed');
  n = await js(count);
  const sent = await (await fetch(base + '/photo?name=bridge.jpg&id=e2e1', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: jpg })).json();
  if (!sent.ok) throw new Error('the Bridge photo was refused: ' + JSON.stringify(sent));
  await until(count + ' > ' + n, 'a photo from the Roving Bridge reaches the Queue', 30);
  await shot('2-desk.png');
  if (errors.length) throw new Error('errors on the page: ' + errors.join(' | '));
  if (/ERR_MODULE_NOT_FOUND|Cannot find module|UnhandledPromiseRejection/.test(log)) throw new Error('errors in the start-up log');
  console.log('PASS');
  stop(); process.exit(0);
} catch (e) {
  await shot('fail.png');
  stop();
  console.log('FAIL: ' + e.message + '\nPage errors: ' + errors.join(' | ') + '\n--- app log ---\n' + log.slice(-3000));
  process.exit(1);
}
