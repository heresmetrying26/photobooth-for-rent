// The real website server (netlify/functions) and the real Google relay (apps-script/upload.gs) on this computer, with a pretend
// Google Drive behind them, for the 360 apps on a simulated phone. See .github/workflows/test-360-online.yml.
//   /state                     what arrived
//   /ctl?net=up|down|google    the phone's internet is fine | gone | fine, but Google refuses every upload
//   /ctl?mode=both|online|offline   Admin > 360 mode
import http from 'node:http';
import { createHash, createPublicKey, generateKeyPairSync, createPrivateKey } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { fakeDrive } from '../../scripts/lib/fake-drive.mjs';

const repo = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..'), url = (p) => pathToFileURL(join(repo, p)).href;
const PORT = Number(process.env.PB_PORT || 8131), KEY = process.env.PB_KEY || join(tmpdir(), 'pb-test-key.txt');
if (!existsSync(KEY)) writeFileSync(KEY, generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'));
const key = readFileSync(KEY, 'utf8').trim();
if (process.argv[2] === 'pubkey') {        // the app only trusts licences signed with this key
  console.log(createPublicKey(createPrivateKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'pkcs8' })).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'));
  process.exit(0);
}
const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const blobs = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), 'pb-phone-')), token: 't', port: 0, logger: () => {} }), { port } = await blobs.start();
Object.assign(process.env, {
  NETLIFY_BLOBS_CONTEXT: Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 't', siteID: 'x' })).toString('base64'),
  TOKEN_SECRET: 't'.repeat(40), UPLOAD_SECRET: 'u'.repeat(40), ADMIN_PASSWORD: 'test-admin-pw', URL: 'http://127.0.0.1:' + PORT, PB_LICENSE_KEY: key
});
const drive = fakeDrive(process.env.UPLOAD_SECRET), core = await import(url('netlify/lib/core.mjs'));
const driveFile = (f, range) => {
  if (!f) return new Response('', { status: 404 });
  const m = /^bytes=(\d*)-(\d*)$/.exec(range || ''), n = f.bytes.length; if (!m || process.env.PB_DRIVE_NO_RANGE) return new Response(f.bytes, { headers: { 'content-type': f.mime, 'content-length': String(n) } });
  const a = m[1] === '' ? Math.max(0, n - Number(m[2])) : Number(m[1]), b = m[1] === '' || m[2] === '' ? n - 1 : Math.min(n - 1, Number(m[2]));
  return a >= n ? new Response('', { status: 416, headers: { 'content-range': 'bytes */' + n } }) : new Response(f.bytes.subarray(a, b + 1), { status: 206, headers: { 'content-type': f.mime, 'content-range': `bytes ${a}-${b}/${n}`, 'content-length': String(b - a + 1) } });
};
// Netlify's limits: 6 MB for a normal reply, 20 MB for a streamed one
const PlainResponse = globalThis.Response;
globalThis.Response = class extends PlainResponse { constructor(b, i) { super(b, i); this.streamed = b instanceof ReadableStream; } };
const realFetch = globalThis.fetch;        // the server's own calls to Google go to the pretend Drive
globalThis.fetch = async (u, o) => {
  const s = String(u && u.url || u);
  if (s.startsWith(core.DRIVE_SCRIPT_URL)) return new Response(JSON.stringify(drive.list(new URL(s).searchParams.get('folder'))), { headers: { 'content-type': 'application/json' } });
  if (s.startsWith('https://drive.google.com/uc')) { return driveFile(drive.nodes.get(new URL(s).searchParams.get('id')), new Headers(o && o.headers).get('range')); }
  return realFetch(u, o);
};
const fns = {};
for (const n of ['license', 'ticket', 'guestview', 'gallery', 'events', 'station-mail', 'admin', 'updates', 'app']) { const m = await import(url('netlify/functions/' + n + '.mjs')); for (const p of [].concat(m.config.path)) fns[p.replace(/\/:id$/, '/')] = m.default; }
const CODE = 'PBAAAABBBBCCCC';
await core.licenses().setJSON(CODE, { key: CODE, code: core.displayCode(CODE), label: 'Rehearsal Booth', status: 'active', lifetime: true, expiresAt: core.LIFETIME_EXP, days: 1, createdAt: Date.now(), devices: [], extras: { spin360: true } });

let net = 'up', seq = 0; const answers = new Map(), log = { uploads: [], refused: 0, refusedAt: [], links: 0 }, pages = [];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const J = (r, o, s = 200) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
http.createServer(async (q, r) => {
  try {
    const u = new URL(q.url, 'http://' + (q.headers.host || '127.0.0.1')), p = u.pathname;
    if (p === '/ctl') {
      if (u.searchParams.has('net')) net = u.searchParams.get('net');
      if (u.searchParams.has('mode')) { const m = u.searchParams.get('mode'), rec = await core.licenses().get(CODE, { type: 'json' }); if (m === 'both') delete rec.spin360Mode; else rec.spin360Mode = m; await core.licenses().setJSON(CODE, rec); }
      return J(r, { ok: true, net });
    }
    if (p === '/state') return J(r, { net, ...log, pages, folders: [...drive.nodes.values()].filter((x) => x.kind === 'file').map((x) => { const w = []; for (let y = x.parent; y; y = y.parent) w.unshift(y.name); return w.join(' > ') + ' > ' + x.name + ' (' + x.bytes.length + ' bytes)'; }) });
    if (p.startsWith('/drive/')) { const f = drive.nodes.get(p.split('/')[2]); if (!f) return J(r, {}, 404); r.writeHead(200, { 'content-type': f.mime, 'content-length': f.bytes.length, ...(u.searchParams.has('dl') ? { 'content-disposition': 'attachment; filename="' + f.name + '"' } : {}) }); return r.end(f.bytes); }
    if (net === 'down' && !u.searchParams.has('test')) return q.socket.destroy();
    if (p.startsWith('/echo/')) return J(r, answers.get(p) || {});
    const parts = [];
    if (p === '/relay') {       // about 1.5 MB a second, then a second to save: an ordinary phone signal
      const small = Number(q.headers['content-length'] || 0) < 3000; let got = 0; const t0 = Date.now();
      for await (const d of q) { parts.push(d); got += d.length; const wait = small ? 0 : got / 1500 - (Date.now() - t0); if (wait > 5) await new Promise((k) => setTimeout(k, wait)); }
      await new Promise((k) => setTimeout(k, small ? 300 : 1000));
      if (net === 'google' && !small) { log.refused++; log.refusedAt.push(Math.round(Date.now() / 1000)); r.writeHead(500, { 'content-type': 'text/html' }); return r.end('<html>Sorry, unable to open the file at this time.</html>'); }
      const a = drive.relay(Buffer.concat(parts).toString()), at = '/echo/' + (++seq); answers.set(at, a);
      if (!small) log.uploads.push({ ok: a.ok, fileId: a.fileId, error: a.error, bytes: got, seconds: (Date.now() - t0) / 1000, sha: a.fileId ? createHash('sha256').update(drive.nodes.get(a.fileId).bytes).digest('hex') : '' });
      r.writeHead(302, { location: 'http://' + q.headers.host + at }); return r.end();
    }
    for await (const d of q) parts.push(d);
    const fn = fns[p] || fns[p.replace(/[^/]+$/, '')];
    if (fn) {
      const body = Buffer.concat(parts), h = Object.fromEntries(Object.entries(q.headers).filter(([k]) => !/^(host|connection|content-length|transfer-encoding)$/.test(k)));
      const x = await fn(new Request('http://127.0.0.1:' + PORT + q.url, { method: q.method, headers: h, ...(q.method === 'POST' ? { body } : {}) }), { ip: '127.0.0.1' });
      if (p === '/api/guestview' && q.method === 'POST') { const b = JSON.parse(body.toString()); if (b.action === 'link') { log.links++; if (x.status === 200 && !pages.includes(b.code)) pages.push(b.code); } }
      const out = Buffer.from(await x.arrayBuffer());
      if (out.length > (x.streamed ? 20 : 6) * 1024 * 1024) { log.tooBig = (log.tooBig || 0) + 1; console.log('TOO BIG for Netlify', p, out.length); return J(r, { error: 'Function response too large' }, 502); }
      if (/ticket|guestview|license/.test(p)) console.log(new Date().toISOString().slice(11, 19), q.method, p, x.status);
      r.writeHead(x.status, Object.fromEntries(x.headers)); return r.end(out);
    }
    let f = /^\/(p|g)\//.test(p) ? join(repo, 'public/gallery/index.html') : join(repo, 'public', decodeURIComponent(p));
    if (!f.startsWith(join(repo, 'public'))) return J(r, {}, 404);
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f)) return J(r, {}, 404);
    r.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream' }); r.end(readFileSync(f));
  } catch (e) { console.error(e); if (!r.headersSent) J(r, { error: String(e) }, 500); else r.end(); }
}).listen(PORT, '0.0.0.0', () => console.log('rehearsal server on ' + PORT));
