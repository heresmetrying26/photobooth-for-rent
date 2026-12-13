// Gathers everything the app needs from the web app into desktop/build/:
//   booth.bin + meta.json   the booth page (protected/booth.html), scrambled
//   server/                 the web app's own setup / vouchers / prints code, storing on this laptop
//   public/                 background-AI files, the USB camera library, voucher tickets, fonts
//   camera-worker.ps1       the Windows camera part (same as the Print Helper's)
//   license-pubkey.txt      the PUBLIC key licences are checked with
// Run from desktop/:  node scripts/prepare.mjs
// The public key comes from (first found): env PB4U_LICENSE_PUB, env PB_LICENSE_KEY
// (derived), desktop/license-pubkey.txt, or https://photobooth4u.netlify.app/api/license?pub=1.
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync, readdirSync, chmodSync, openSync, readSync, closeSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCipheriv, createHash, randomBytes, createPrivateKey, createPublicKey } from 'node:crypto';

const DESK = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = join(DESK, '..');
const OUT = join(DESK, 'build');
const SERVER = (process.env.PB4U_SERVER || 'https://photobooth4u.netlify.app').replace(/\/+$/, '');
const KEY_A = 'pb4u·desk·7f3c1e9a';           // must match main.mjs
const log = (m) => console.log('[prepare] ' + m);
const must = (cond, msg) => { if (!cond) { console.error('[prepare] ' + msg); process.exit(1); } };

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'server', 'lib'), { recursive: true });
mkdirSync(join(OUT, 'server', 'functions'), { recursive: true });
mkdirSync(join(OUT, 'public', 'fonts', 'files'), { recursive: true });

// ---------- fonts (so text looks right with no internet) ----------
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
async function localFonts(cssUrl, outName) {
  try {
    const r = await fetch(cssUrl, { headers: { 'user-agent': UA } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    let css = await r.text();
    const urls = [...new Set([...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((m) => m[1]))];
    for (const u of urls) {
      const name = createHash('sha1').update(u).digest('hex').slice(0, 16) + '.woff2';
      const f = join(OUT, 'public', 'fonts', 'files', name);
      if (!existsSync(f)) {
        const fr = await fetch(u, { headers: { 'user-agent': UA } });
        if (!fr.ok) throw new Error('font HTTP ' + fr.status);
        writeFileSync(f, Buffer.from(await fr.arrayBuffer()));
      }
      css = css.split(u).join('/fonts/files/' + name);
    }
    writeFileSync(join(OUT, 'public', 'fonts', outName), css);
    return urls.length;
  } catch (e) {
    log('fonts: could not download (' + e.message + '); the app will use Google Fonts when online.');
    writeFileSync(join(OUT, 'public', 'fonts', outName), '@import url("' + cssUrl + '");\n');
    return 0;
  }
}

// ---------- the booth page ----------
// GitHub's Windows computers check files out with Windows line endings (\r\n); use plain \n everywhere.
const readText = (f) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
let booth = readText(join(ROOT, 'protected', 'booth.html'))
  .replace(/<script type="text\/plain" data-removed-feature="gifenc">[\s\S]*?<\/script>/, '');
must(/<\/script>\s*<\/body>\s*<\/html>\s*$/.test(booth), 'booth.html is truncated or missing closing </script></body></html>');
const headLink = /<link href="(https:\/\/fonts\.googleapis\.com\/css2\?[^"]+)" rel="stylesheet"/.exec(booth);
must(headLink, 'booth.html: Google Fonts <link> not found');
const guestLink = /<link href="(https:\/\/fonts\.googleapis\.com\/css2\?[^"]+)" rel="stylesheet">' \+/.exec(booth);
const nHead = await localFonts(headLink[1].replace(/&amp;/g, '&'), 'fonts.css');
const nGuest = guestLink ? await localFonts(guestLink[1].replace(/&amp;/g, '&'), 'guest.css') : 0;
if (nHead) {
  booth = booth.replace(headLink[1], '/fonts/fonts.css')
    .replace(/<link rel="preconnect" href="https:\/\/fonts\.(googleapis|gstatic)\.com"( crossorigin)?>\n?/g, '');
  log('fonts: ' + nHead + ' files');
}
if (nGuest && guestLink) booth = booth.replace(guestLink[1], 'app://booth/fonts/guest.css');

const k = randomBytes(24).toString('base64url');
const key = createHash('sha256').update(KEY_A + '|' + k).digest();
const iv = randomBytes(12);
const c = createCipheriv('aes-256-gcm', key, iv);
const enc = Buffer.concat([c.update(Buffer.from(booth, 'utf8')), c.final()]);
writeFileSync(join(OUT, 'booth.bin'), Buffer.concat([iv, c.getAuthTag(), enc]));
writeFileSync(join(OUT, 'meta.json'), JSON.stringify({ k, built: new Date().toISOString(), chars: booth.length }));
log('booth page: ' + booth.length + ' chars');

// ---------- the web app's server code, storing on this laptop ----------
const BLOBS = /from '@netlify\/blobs';/;
function copyServer(rel, outRel, edits) {
  let s = readText(join(ROOT, 'netlify', rel));
  for (const [a, b] of edits) {
    const before = s;
    s = typeof a === 'string' ? s.split(a).join(b) : s.replace(a, b);
    must(s !== before, rel + ': expected text not found (' + String(a).slice(0, 60) + ')');
  }
  writeFileSync(join(OUT, 'server', outRel), s);
}
copyServer('lib/core.mjs', 'lib/core.mjs', [[BLOBS, "from '../../../lib/store.mjs';"]]);
copyServer('lib/pay.mjs', 'lib/pay.mjs', [[BLOBS, "from '../../../lib/store.mjs';"]]);
copyServer('functions/app.mjs', 'functions/app.mjs', [
  ["import booth from '../lib/booth.mjs';\n", ''],
  ['let html = booth;', "let html = globalThis.__pb4uBooth || '';"]
]);
copyServer('lib/profiles-merge.mjs', 'lib/profiles-merge.mjs', []);
copyServer('lib/device-sync.mjs', 'lib/device-sync.mjs', []);
copyServer('lib/license.mjs', 'lib/license.mjs', []);
for (const f of ['verify', 'setup', 'pay', 'prints']) copyServer('functions/' + f + '.mjs', 'functions/' + f + '.mjs', []);
// A server file importing a lib that wasn't copied above stops the app from opening (desktop v1.0.90-1.0.91), so check every import.
for (const sub of ['lib', 'functions']) {
  for (const f of readdirSync(join(OUT, 'server', sub)).filter((n) => n.endsWith('.mjs'))) {
    for (const m of readText(join(OUT, 'server', sub, f)).matchAll(/from\s+'(\.{1,2}\/[^']+)'/g)) {
      must(existsSync(join(OUT, 'server', sub, m[1])), 'server/' + sub + '/' + f + ' imports ' + m[1] + ', which is not copied into the app. Add it to copyServer in scripts/prepare.mjs.');
    }
  }
}

// ---------- files the booth loads ----------
const pub = (p) => join(ROOT, 'public', p);
for (const p of ['bg', 'camera-test/build', 'pay', 'photobooth4u-roving-dslr-guide.pdf']) {
  if (existsSync(pub(p))) cpSync(pub(p), join(OUT, 'public', p), { recursive: true });
  else log('warning: public/' + p + ' is missing (' + (p === 'camera-test/build' ? 'USB camera on Mac won’t work' : 'part of the booth won’t work') + ')');
}
// The Desk's AI masks (Person / Background / Face skin / Body skin / Hair / Clothes) and Google's licence for them must ship
// inside every Mac and Windows app: they run on the laptop with no internet. Fail the build if any is missing.
for (const f of ['vision_bundle.mjs', 'selfie_segmenter.tflite', 'selfie_multiclass_256x256.tflite', 'NOTICE.txt', 'LICENSE-Apache-2.0.txt', 'wasm/vision_wasm_internal.wasm', 'wasm/vision_wasm_nosimd_internal.wasm']) {
  must(existsSync(join(OUT, 'public', 'bg', f)), 'public/bg/' + f + ' is missing from the app (Desk AI masks / their licence).');
}
// Voucher tickets page: same local fonts as the booth.
const tickets = join(OUT, 'public', 'pay', 'tickets.html');
if (nHead && existsSync(tickets)) {
  writeFileSync(tickets, readText(tickets)
    .replace(/<link href="https:\/\/fonts\.googleapis\.com\/css2\?[^"]+" rel="stylesheet">/, '<link href="/fonts/fonts.css" rel="stylesheet">')
    .replace(/<link rel="preconnect" href="https:\/\/fonts\.(googleapis|gstatic)\.com"( crossorigin)?>\n?/g, ''));
}
cpSync(join(ROOT, 'tools', 'print-helper', 'camera-worker.ps1'), join(OUT, 'camera-worker.ps1'));

// ---------- ffmpeg for the 360 desk (optional locally, required in CI via PB4U_REQUIRE_FFMPEG=1) ----------
// A separate program that edits the 360 videos. Without it the app still shares the original videos.
// CI installs it with: npm install --no-save ffmpeg-static (per target arch on macOS). Its licence notice ships beside it.
function machOArches(filePath) {
  let fd = -1;
  try {
    fd = openSync(filePath, 'r');
    const hdr = Buffer.alloc(4096);
    const n = readSync(fd, hdr, 0, hdr.length, 0);
    if (n < 8) return [];
    const magicLE = hdr.readUInt32LE(0);
    const magicBE = hdr.readUInt32BE(0);
    const mapCpu = (c) => (c === 0x0100000c ? 'arm64' : (c === 0x01000007 ? 'x64' : null));
    if (magicLE === 0xfeedfacf) {
      const a = mapCpu(hdr.readUInt32LE(4));
      return a ? [a] : [];
    }
    if (magicBE === 0xfeedfacf) {
      const a = mapCpu(hdr.readUInt32BE(4));
      return a ? [a] : [];
    }
    if (magicBE === 0xcafebabe || magicBE === 0xcafebabf) {
      const is64 = magicBE === 0xcafebabf;
      const stride = is64 ? 32 : 20;
      const count = Math.min(hdr.readUInt32BE(4), Math.floor((n - 8) / stride));
      const out = [];
      for (let i = 0; i < count; i++) {
        const a = mapCpu(hdr.readUInt32BE(8 + i * stride));
        if (a && !out.includes(a)) out.push(a);
      }
      return out;
    }
    return [];
  } catch { return []; }
  finally { if (fd >= 0) try { closeSync(fd); } catch { /* ignore */ } }
}

const archArg = (process.argv.find((a) => a.startsWith('--arch=')) || '').slice(7).trim();
const targetArch = (archArg || process.env.PB4U_TARGET_ARCH || process.env.npm_config_arch || process.arch || '').trim();
const requireFfmpeg = process.env.PB4U_REQUIRE_FFMPEG === '1';
const existingFfmpeg = join(OUT, 'ffmpeg', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
if (existsSync(existingFfmpeg)) {
  log('ffmpeg: already bundled in build/ffmpeg');
} else {
  try {
    let ff = null;
    if (process.env.PB4U_FFMPEG && existsSync(process.env.PB4U_FFMPEG)) {
      ff = process.env.PB4U_FFMPEG;
    }
    if (!ff) {
      try { const mod = (await import('ffmpeg-static')).default; if (mod && existsSync(mod)) ff = mod; } catch {}
    }
    if (!ff && process.platform === 'win32') {
      const winInstalled = 'C:\\Program Files\\photobooth4u\\resources\\app.asar.unpacked\\build\\ffmpeg\\ffmpeg.exe';
      if (existsSync(winInstalled)) ff = winInstalled;
    }
    if (ff && existsSync(ff)) {
      if (process.platform === 'darwin' && (targetArch === 'arm64' || targetArch === 'x64')) {
        const arches = machOArches(ff);
        const okArch = arches.includes(targetArch);
        if (!okArch) {
          const msg = 'ffmpeg architecture mismatch: need ' + targetArch + ', got [' + (arches.join(', ') || 'unknown') + '] from ' + ff;
          must(!requireFfmpeg && !archArg && !process.env.PB4U_TARGET_ARCH, msg);
          log('warning: ' + msg + '; skipping incompatible ffmpeg binary');
          ff = null;
        }
      }
    }
    if (ff && existsSync(ff)) {
      mkdirSync(join(OUT, 'ffmpeg'), { recursive: true });
      cpSync(ff, existingFfmpeg);
      if (process.platform !== 'win32') {
        try { chmodSync(existingFfmpeg, 0o755); } catch { /* ignore */ }
      }
      const ffDir = dirname(ff), ffBase = basename(ff);
      for (const [srcName, dstName] of [
        ['LICENSE', 'ffmpeg-static-LICENSE'],
        ['README.md', 'ffmpeg-static-README.md'],
        [ffBase + '.LICENSE', 'ffmpeg-static-LICENSE'],
        [ffBase + '.README', 'ffmpeg-static-README.md']
      ]) {
        const f = join(ffDir, srcName);
        if (existsSync(f)) cpSync(f, join(OUT, 'ffmpeg', dstName));
      }
      const notice = join(DESK, 'resources', 'ffmpeg-NOTICE.txt');
      if (existsSync(notice)) cpSync(notice, join(OUT, 'ffmpeg', 'ffmpeg-NOTICE.txt'));
      log('ffmpeg: bundled for the 360 desk' + (targetArch ? ' (' + process.platform + '-' + targetArch + ')' : ''));
    } else {
      must(!requireFfmpeg, 'ffmpeg is required (PB4U_REQUIRE_FFMPEG=1) but was not found.');
      log('ffmpeg: not found; the 360 desk will share videos as they are');
    }
  } catch (err) {
    must(!requireFfmpeg, 'ffmpeg bundling failed: ' + (err && err.message || err));
    log('ffmpeg: ffmpeg-static is not installed; the 360 desk will share videos as they are');
  }
}

// ---------- animated video overlays for 360 desk (spin-fx) ----------
const fxSource = join(DESK, 'resources', 'spin-fx');
if (existsSync(fxSource)) {
  mkdirSync(join(OUT, 'spin-fx'), { recursive: true });
  cpSync(fxSource, join(OUT, 'spin-fx'), { recursive: true });
  log('spin-fx: bundled animated overlay library');
}

// ---------- the licence public key ----------
async function publicKey() {
  if (process.env.PB4U_LICENSE_PUB) return process.env.PB4U_LICENSE_PUB.trim();
  if (process.env.PB_LICENSE_KEY) {
    const priv = createPrivateKey({ key: Buffer.from(process.env.PB_LICENSE_KEY.trim(), 'base64'), format: 'der', type: 'pkcs8' });
    return createPublicKey(priv).export({ format: 'der', type: 'spki' }).toString('base64');
  }
  const saved = join(DESK, 'license-pubkey.txt');
  if (existsSync(saved)) { const t = readFileSync(saved, 'utf8').trim(); if (t) return t; }
  try {
    const r = await fetch(SERVER + '/api/license?pub=1');
    const j = await r.json();
    if (j && j.spki) { writeFileSync(saved, j.spki + '\n'); return j.spki; }
  } catch { /* below */ }
  return '';
}
const spki = await publicKey();
if (!spki) {
  must(process.argv.includes('--no-key'), 'No licence public key. Set PB_LICENSE_KEY in Netlify and deploy first (so ' + SERVER + '/api/license?pub=1 works), or put the key in desktop/license-pubkey.txt.');
  log('warning: building WITHOUT a licence key (--no-key): the app will refuse to activate.');
} else {
  const raw = Buffer.from(spki, 'base64');
  must(raw.length === 44, 'license-pubkey.txt does not look like an Ed25519 public key');
  writeFileSync(join(OUT, 'license-pubkey.txt'), spki + '\n');
  log('licence key: ' + raw.subarray(12).toString('hex').slice(0, 16) + '…');
}
log('done -> ' + OUT);
