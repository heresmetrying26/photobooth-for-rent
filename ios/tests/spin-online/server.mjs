// Stand-in for the website and Google's upload relay. Like the real relay, an upload is answered with a redirect to another address.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.env.PB_TEST_ROOT, port = Number(process.env.PB_TEST_PORT || 8099);
const base = 'http://127.0.0.1:' + port, sha = (b) => createHash('sha256').update(b).digest('hex');
let mode = 'up', files = new Map(), pages = new Map(), answers = new Map(), n = 0, sending = 0, mostSending = 0, saving = 0, overlapped = 0, good = 0;
const J = (r, o, s = 200) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
const FOLDER = 'https://drive.google.com/drive/folders/FOLDER1234567890';

http.createServer((q, r) => {
  const u = new URL(q.url, base);
  if (u.pathname === '/ctl') { mode = u.searchParams.get('mode'); return J(r, { ok: true }); }
  if (u.pathname === '/log') return J(r, { good, pages: pages.size, mostSending, overlapped });
  if (mode === 'down') return q.socket.destroy();
  if (u.pathname.startsWith('/echo/')) return J(r, answers.get(u.pathname) || { ok: false });
  const parts = [];
  if (u.pathname !== '/relay') {
    q.on('data', (d) => parts.push(d)).on('end', () => {
      const b = JSON.parse(Buffer.concat(parts).toString() || '{}');
      if (b.licence !== 'LICENCE' || !b.mid) return J(r, { error: 'locked' }, 401);
      if (u.pathname === '/api/ticket') {
        if (mode === 'refuse') return J(r, { error: 'Online mode isn\u2019t enabled for this code. Ask photobooth4u to switch it on.', reason: 'offline-only' }, 403);
        return /^Santos Wedding [A-Z][a-z]{2} \d{1,2} \d{4}$/.test(b.event) ? J(r, { ok: true, ticket: 'TICKET', exp: Date.now() + 43200000, folderKey: 'Test360App · ' + b.event }) : J(r, { error: 'bad event ' + b.event }, 400);
      }
      if (u.pathname === '/api/guestview') {
        if (mode === 'nolink1') { mode = 'up'; return J(r, { error: 'Server error' }, 500); }
        const f = b.files && b.files[0];
        if (b.action !== 'link' || b.folder !== 'FOLDER1234567890' || !/^[A-Za-z0-9_-]{16,40}$/.test(b.code) || !files.has(f.id) || files.get(f.id) !== f.name) return J(r, { error: 'Bad request', b }, 400);
        pages.set(b.code, f.id); return J(r, { ok: true });
      }
      J(r, {}, 404);
    });
    return;
  }
  // the relay: read slowly (about 5 MB a second), then "save" for a second and a half
  const small = Number(q.headers['content-length'] || 0) < 2000;
  if (!small) { sending++; mostSending = Math.max(mostSending, sending); if (saving) overlapped++; }
  q.on('data', (d) => { parts.push(d); if (!small) { q.pause(); setTimeout(() => q.resume(), d.length / 5000); } });
  q.on('close', () => { if (!q.complete && !small) sending--; });
  q.on('end', () => {
    if (!small) { sending--; saving++; }
    setTimeout(() => {
      if (!small) saving--;
      if (mode === 'html1' && !small) { mode = 'up'; r.writeHead(500, { 'content-type': 'text/html' }); return r.end('<html>Sorry, unable to open the file at this time.</html>'); }
      const b = JSON.parse(Buffer.concat(parts).toString()); let a;
      if (b.ticket !== 'TICKET') a = { ok: false, error: 'Upload not allowed (missing or expired ticket).' };
      else if (b.resolveOnly) a = { ok: true, folderUrl: FOLDER };
      else {
        const m = /^(\d+_360_spin)_[A-Za-z0-9]{1,6}\.mp4$/.exec(b.filename);
        const same = m && sha(Buffer.from(b.imageBase64, 'base64')) === sha(readFileSync(join(root, 'ev', m[1] + '.mp4')));
        if (same) good++;
        const id = 'FILE' + String(++n).padStart(12, '0'); files.set(id, b.filename);
        a = { ok: true, fileId: id, folderUrl: FOLDER };
      }
      const at = '/echo/' + (++n); answers.set(at, a);
      r.writeHead(302, { location: base + at }); r.end();
    }, small ? 50 : 1500);
  });
}).listen(port, '127.0.0.1', () => console.log('stand-in server on ' + base));
