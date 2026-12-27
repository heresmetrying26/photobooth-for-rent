// Deleting photos: Browse & Reprint (Select, Delete) and Open gallery opened on the booth.
// Client request 2026-12-27. Runs the REAL code of:
//   1. the laptop app (desktop/lib/photos.mjs) on real files, with a pretend Recycle Bin and a real HTTP server
//   2. the online booth: netlify/functions/gallerydelete.mjs, ticket.mjs and guestview.mjs with apps-script/upload.gs on a pretend Google Drive
// and checks that the booth page, the gallery pages and the tablet apps are wired the same way.
// Run: node scripts/test-delete-photos.mjs   (exit 1 on a problem)
import { readFileSync, mkdtempSync, mkdirSync, existsSync, renameSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { fakeDrive } from './lib/fake-drive.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const url = (p) => pathToFileURL(join(ROOT, p)).href;
let bad = 0, good = 0;
const ok = (c, m, x) => { if (c) good++; else { bad++; console.error('FAIL: ' + m + (x === undefined ? '' : '  ' + JSON.stringify(x))); } };
const CODE = 'abcdefghijklmnopqrst';

// ---------- 1. the laptop app ----------
{
  const P = await import(url('desktop/lib/photos.mjs'));
  const tmp = mkdtempSync(join(tmpdir(), 'pb4u-del-')), bin = join(tmp, 'bin');
  mkdirSync(join(tmp, 'data')); mkdirSync(bin);
  P.initPhotos({ root: join(tmp, 'photos'), dataDir: join(tmp, 'data') });
  const save = async (filename, extra) => P.driveRequest({ folderKey: 'Ev', filename, buffer: Buffer.from('photo ' + filename), guestCode: CODE, ...extra });
  let slug = '';
  for (const f of ['1_grid.jpg', '1_solo_1.jpg', '1_gif.mp4', '1_grid_master.png', '2_grid.jpg', '3_grid.jpg']) slug = (await save(f)).folderUrl.slice(11);
  await save('4_grid.jpg', { photoman: true });
  const base = 'http://127.0.0.1:' + (await P.startShareServer());
  const del = async (files, headers = { 'x-pb4u-owner': '1' }) => { const r = await fetch(base + '/e/' + slug + '/delete', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ files }) }); return { s: r.status, ...(await r.json()) }; };

  ok((await del(['1_grid.jpg'])).ok === false && P.studioFiles(slug).includes('1_grid.jpg'), 'with no Recycle Bin nothing may be deleted');
  P.setTrash(async (f) => renameSync(f, join(bin, basename(f))));
  ok((await del(['1_grid.jpg'], {})).s === 403, 'a request without the page\'s own header is refused (another website)');
  const pre = await fetch(base + '/e/' + slug + '/delete', { method: 'OPTIONS', headers: { origin: 'http://evil.example', 'access-control-request-headers': 'x-pb4u-owner' } });
  ok(!pre.ok && !pre.headers.get('access-control-allow-origin'), 'another website may not send it');
  let r = await del(['../../data/folders.json', '1_grid_master.png', '.hidden.jpg', 'notes.txt']);
  ok(r.deleted.length === 0 && r.failed.length === 4 && existsSync(join(tmp, 'data', 'folders.json')), 'only photos of this event can be deleted', r);
  r = await del(['1_grid.jpg', '4_grid.jpg']);
  ok(r.ok && r.deleted.length === 2 && !r.failed.length, 'two photos deleted (one saved by Photoman)', r);
  ok(readdirSync(bin).sort().join() === '1_grid.jpg,1_grid_master.png,4_grid.jpg', 'they are in the Recycle Bin, with the lossless master of the same picture', readdirSync(bin));
  ok(P.studioFiles(slug).sort().join() === '1_gif.mp4,1_solo_1.jpg,2_grid.jpg,3_grid.jpg', 'the other files stay', P.studioFiles(slug));
  ok((await P.driveRequest({ folderKey: 'Ev', resolveOnly: true })).nextSessionNumber === 5, 'a deleted session\'s number is never used again');
  const guest = await (await fetch(base + '/o/' + CODE)).text();
  ok(!/[14]_grid/.test(guest) && /2_grid/.test(guest), 'the guest\'s own page no longer lists it');
  const own = await (await fetch(base + '/owner.js')).text();
  ok(/PB_OWNER_NOTE/.test(own) && /Recycle Bin|Trash/.test(own) && (await (await fetch(base + '/e/' + slug + '/')).text()).includes('/owner.js'), 'the gallery page has the Delete button on this laptop');
  P.setTrash(async () => { throw new Error('in use'); });
  r = await del(['2_grid.jpg']);
  ok(r.failed.join() === '2_grid.jpg' && /Recycle Bin|Trash/.test(r.error) && P.studioFiles(slug).includes('2_grid.jpg'), 'a file that cannot be moved stays, and says so', r);
  P.stopShareServer();
  const src = read('desktop', 'lib', 'photos.mjs');
  ok(/function ownerJs\(req\) \{\s*if \(!isLocalReq\(req\) \|\| !trashFn\) return '';/.test(src) && /async function handleDelete[\s\S]{0,260}if \(!isLocalReq\(req\)\) return reply\(403/.test(src), 'guests\' phones get no Delete button and are refused');
  ok(/setTrash\(\(f\) => shell\.trashItem\(f\)\)/.test(read('desktop', 'main.mjs')) && /'\/api\/gallery\/delete'/.test(read('desktop', 'main.mjs')) && /studioDelete:/.test(read('desktop', 'preload.cjs')), 'the laptop app is wired');
}

// ---------- 2. online ----------
{
  const SECRET = 'y'.repeat(40), drive = fakeDrive(SECRET);
  let oldRelay = false;
  const relay = createServer((req, res) => { let t = ''; req.on('data', (c) => (t += c)); req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(oldRelay ? { ok: false, error: 'Upload not allowed (missing or expired ticket). Reload the booth and try again.' } : drive.relay(t))); }); });
  await new Promise((r) => relay.listen(0, r));
  const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
  const server = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), 'pb-blobs-')), token: 'test-token', port: 0, logger: () => {} });
  const { port } = await server.start();
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
  Object.assign(process.env, { ADMIN_PASSWORD: 'test-admin-pw', TOKEN_SECRET: 'x'.repeat(40), UPLOAD_SECRET: SECRET, DRIVE_SCRIPT_URL: 'http://localhost:' + relay.address().port + '/exec' });
  const fn = async (n) => (await import(url('netlify/functions/' + n + '.mjs'))).default;
  const [admin, redeem, ticket, del, view] = [await fn('admin'), await fn('redeem'), await fn('ticket'), await fn('gallerydelete'), await fn('guestview')];
  const call = async (f, body, tok) => { const r = await f(new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify(body) }), { ip: '9.9.9.9' }); return { s: r.status, ...(await r.json()) }; };
  const T = (await call(admin, { action: 'login', password: 'test-admin-pw' })).token;
  const booth = async (folderName, dev) => {
    const c = (await call(admin, { action: 'create', days: 30, label: folderName, folderName, maxDevices: 2 }, T)).created[0];
    const auth = { token: (await call(redeem, { code: c.code, deviceId: dev })).token, deviceId: dev, folderKey: folderName };
    const t = (await call(ticket, auth)).ticket;
    const up = (filename) => drive.relay(JSON.stringify({ ticket: t, filename, mimeType: /mp4$/.test(filename) ? 'video/mp4' : 'image/jpeg', imageBase64: Buffer.from('x' + filename).toString('base64') }));
    return { auth, up };
  };
  const A = await booth('Santos Wedding', 'dev-a'), B = await booth('Cruz Debut', 'dev-b');
  const a1 = A.up('1_grid.jpg'), a2 = A.up('1_gif.mp4'), a3 = A.up('2_grid.jpg'), b1 = B.up('1_grid.jpg');
  const names = (up) => drive.list(up.folderUrl.split('/').pop()).files.map((f) => f.name).sort().join();
  ok(names(a1) === '1_gif.mp4,1_grid.jpg,2_grid.jpg', 'set up', names(a1));
  const fid = a1.folderUrl.split('/').pop();
  await call(view, { ...A.auth, action: 'link', folder: fid, code: CODE, name: 'x', files: [{ id: a1.fileId, name: '1_grid.jpg', mime: 'image/jpeg' }, { id: a2.fileId, name: '1_gif.mp4', mime: 'video/mp4' }] });

  ok((await call(del, { ids: [a1.fileId] })).s === 401, 'no sign-in: refused');
  let r = await call(del, { ...A.auth, ids: [b1.fileId, fid] });
  ok(r.ok && r.deleted.length === 0 && r.failed.length === 2 && names(b1) === '1_grid.jpg', 'a booth cannot delete another client\'s photo, or a whole folder', r);
  ok((await call(del, { ...A.auth, folderKey: 'Cruz Debut', ids: [b1.fileId] })).s === 403, 'or name another client\'s folder');
  r = await call(del, { ...A.auth, ids: [a1.fileId] });
  ok(r.ok && r.deleted.join() === a1.fileId && names(a1) === '1_gif.mp4,2_grid.jpg' && drive.nodes.get(a1.fileId).trashed, 'its own photo goes to the Drive Trash and leaves the gallery', r);
  const g = await (await view(new Request('http://x/api/guestview?c=' + CODE))).json();
  ok(g.files.map((f) => f.name).join() === '1_gif.mp4', 'the guest\'s own page no longer lists it', g.files);
  ok((await call(del, { ...A.auth, ids: [a1.fileId] })).deleted.length === 1, 'deleting it again is fine');

  const k = await call(del, { ...A.auth, action: 'key' });
  ok(k.ok && k.exp > Date.now() + 3600000 && k.exp <= Date.now() + 24 * 3600000 + 5000, 'the booth gets a key for its Open gallery link, good for a day');
  r = await call(del, { own: k.key, ids: [a3.fileId, b1.fileId] });
  ok(r.deleted.join() === a3.fileId && r.failed.join() === b1.fileId, 'the key deletes in its own event only', r);
  ok((await call(del, { own: k.key.slice(0, -2) + 'xx', ids: [a2.fileId] })).s === 403, 'a changed key is refused');
  const G = await import(url('netlify/functions/gallerydelete.mjs'));
  ok((await call(del, { own: G.makeOwnerKey('Santos Wedding', null, Date.now() - 1000), ids: [a2.fileId] })).expired === true, 'an old key is refused, and says to open the gallery again');
  ok((await call(del, { ...A.auth, ids: Array.from({ length: 21 }, (_, i) => 'x'.repeat(12) + i) })).s === 400, 'at most 20 at a time');
  const { signTicket } = await import(url('netlify/lib/core.mjs'));
  const tk = signTicket({ m: 'trashfiles', f: 'Santos Wedding', ids: [a2.fileId], exp: Date.now() + 60000 });
  ok(drive.relay(JSON.stringify({ ticket: tk, resolveOnly: true })).ok === false, 'a delete ticket is not an upload ticket');
  const up = (await call(ticket, A.auth)).ticket;
  ok(drive.relay(JSON.stringify({ trashFiles: up })).ok === false && names(a2) === '1_gif.mp4', 'an upload ticket cannot delete');
  ok(drive.relay(JSON.stringify({ trashFiles: tk })).ok === true && drive.relay(JSON.stringify({ trashFiles: tk })).ok === false, 'a delete ticket works once');
  const before = drive.nodes.size;
  ok(drive.relay(JSON.stringify({ trashFiles: signTicket({ m: 'trashfiles', f: 'No Such Event', ids: [b1.fileId], exp: Date.now() + 60000 }) })).error === 'not-found' && drive.nodes.size === before, 'an event with no folder: nothing is made');
  oldRelay = true;
  ok(/not switched on yet/.test((await call(del, { ...B.auth, ids: [b1.fileId] })).error), 'an older Drive relay: a plain message');
  relay.close(); await server.stop();
}

// ---------- 3. wiring ----------
{
  const js = read('desktop', 'lib', 'owner.js');
  ok(js === read('android', 'app', 'src', 'main', 'assets', 'share', 'owner.js') && js === read('ios', 'photobooth4u', 'owner.js'), 'the 3 copies of owner.js must be the same');
  for (const [n, t] of [['source', read('protected', 'src', 'booth.src.html')], ['built page', read('protected', 'booth.html')]]) {
    ok(/if \(RG\.guest \|\| LANREMOTE \|\| document\.body\.classList\.contains\('booth-locked'\)\) return '';/.test(t), n + ': no Delete while the booth is locked or when a guest opened the gallery');
    ok(/openReprintGallery\(true\);/.test(t) && /RG\.guest = fromGuestScreen === true;/.test(t), n + ': the Welcome screen\'s corner photo opens it as a guest');
    ok((t.match(/#own=/g) || []).length === 1 && /getElementById\('driveFolderOpen'\)[\s\S]{0,240}#own=/.test(t), n + ': only Open gallery carries the delete key');
  }
  const gal = read('public', 'gallery', 'index.html');
  ok(/history\.replaceState\(null, '', location\.pathname \+ location\.search\)/.test(gal) && /var on = !!OWN && !CODE;/.test(gal), 'the online gallery takes the key out of its address, and guests\' pages never show Delete');
  const kt = read('android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'LocalShareServer.kt'), sw = read('ios', 'photobooth4u', 'LocalShareServer.swift');
  ok(/private fun deleteRoute[\s\S]{0,320}if \(!store\.isOwnAddress\(ip\)\)/.test(kt) && /if \(store\.isOwnAddress\(ip\)\) store\.readAsset\("share\/owner\.js"\)/.test(kt), 'Android: only the tablet itself');
  ok(/guard isThisDevice\(sock\) else \{ return deny/.test(sw) && /if isThisDevice\(sock\), let url = Bundle\.main\.url\(forResource: "owner"/.test(sw), 'iPad: only the iPad itself');
  ok((read('ios', 'photobooth4u.xcodeproj', 'project.pbxproj').match(/owner\.js in Resources \*\/,/g) || []).length === 1, 'owner.js is in the iPad app');
}

if (bad) { console.error(bad + ' problem(s)'); process.exit(1); }
console.log('OK: deleting photos (' + good + ' checks).');
process.exit(0);
