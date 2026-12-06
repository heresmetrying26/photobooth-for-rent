// "Your setup is too big to sync to your other devices" (setup JSON over the server's size cap).
// Run from the repo root: node scripts/test-setup-size-limit.mjs   (uses a REAL local @netlify/blobs store, like test-upgrade-setup.mjs)
//
// A booth with many uploaded frames and many guest designs is a big setup: every design slot keeps its own copy of the frame
// choices, so 100 frames x 12 designs is ~190 KB and 24 designs ~280 KB. The old 350 KB cap stopped such accounts from syncing.
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repo = process.argv[2] || process.cwd();
const url = (p) => pathToFileURL(join(repo, p)).href;

const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const dir = mkdtempSync(join(tmpdir(), 'pb-blobs-'));
const server = new BlobsServer({ directory: dir, token: 'test-token', port: 0, logger: () => {} });
const { port } = await server.start();

process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
process.env.ADMIN_PASSWORD = 'test-admin-pw';
process.env.TOKEN_SECRET = 'x'.repeat(40);
process.env.UPLOAD_SECRET = 'y'.repeat(40);

const admin = (await import(url('netlify/functions/admin.mjs'))).default;
const redeem = (await import(url('netlify/functions/redeem.mjs'))).default;
const setup = (await import(url('netlify/functions/setup.mjs'))).default;
const ctx = { ip: '9.9.9.9' };
// Returns the status, the parsed body and the raw response text length (the 6 MB Netlify response ceiling is about that).
const post = async (fn, body, token) => {
  const r = await fn(new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }), ctx);
  const text = await r.text();
  return { status: r.status, bytes: text.length, ...JSON.parse(text) };
};
let fails = 0;
const check = (name, ok, extra) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) fails++; };

const T = (await post(admin, { action: 'login', password: 'test-admin-pw' })).token;
const made = await post(admin, { action: 'create', days: 2, label: 'Size Tester', folderName: 'Size Tester', maxDevices: 2 }, T);
const code = made.created && made.created[0];
const dev = 'device-BBBBBBBB';
const r1 = await post(redeem, { code: code.code, deviceId: dev });
const tok = r1.token;
check('tester code redeemed', !!tok, r1.error);
const S = (body) => post(setup, { token: tok, deviceId: dev, ...body });

// ---- Build setups the way the booth does (frames list + every design slot carrying the frame choices) ----
const AL = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const aid = () => { let o = 'a'; for (let i = 0; i < 18; i++) o += AL[Math.floor(Math.random() * AL.length)]; return o; };
function heavySetup(nFrames, nDesigns, spotsPerFrame) {
  const frames = [], ids = [];
  for (let i = 0; i < nFrames; i++) {
    const id = aid(); ids.push(id);
    const spots = [];
    for (let k = 0; k < spotsPerFrame; k++) spots.push({ x: 0.1234, y: 0.2345, w: 0.3, h: 0.2, a: 1.5, s: k + 1 });
    frames.push({ id, w: 1200, h: 1800, spots, name: 'Frame ' + i, copy: true, savedAt: 1796000000000 + i,
      sections: [0, 1, 2].map((q) => ({ id: 'sec_' + q, name: 'Section ' + q, kind: 'card', x: 0.1, y: 0.2, w: 0.4, h: 0.3, r: 0, spots: [q, q + 1] })),
      overlays: [{ id: aid(), x: 0.1, y: 0.2, s: 0.5, r: 0 }] });
  }
  const keys = ids.map((x) => 'frame:' + x);
  const guestDesigns = [];
  for (let d = 0; d < nDesigns; d++) {
    const decor = [];
    for (let j = 0; j < 30; j++) decor.push({ src: 'a:' + aid(), x: 0.5, y: 0.5, s: 0.2, r: 10 });
    guestDesigns.push({ id: 'gd-' + d, name: 'Design ' + (d + 1), settings: { themeId: 'x', decor, myProps: ids.slice(0, 20) }, layout: 'strip', guestPick: true, guestLayouts: keys.slice(), chooseIds: ids.slice(), activeFrameId: ids[0] });
  }
  return { v: 1, layout: 'strip', frames, guestDesigns, chooseIds: ids, guestLayouts: keys, label: 'Heavy' };
}
// A setup of exactly this many characters of JSON.
const padded = (chars) => { const base = { v: 1, label: 'Padded', pad: '' }; base.pad = 'x'.repeat(Math.max(0, chars - JSON.stringify(base).length)); return base; };

// ---- 1. A heavy but realistic setup (this is what the old 350 KB cap refused) ----
const heavy = heavySetup(100, 24, 30);
const heavyLen = JSON.stringify(heavy).length;
check('the heavy test setup really is over the old 350 KB cap', heavyLen > 350000, heavyLen + ' chars');
const h1 = await S({ action: 'save', settings: heavy });
check('100 frames x 24 guest designs now saves', h1.status === 200 && h1.ok === true, h1.error);
const hg = await S({ action: 'get' });
check('...and loads back whole', hg.ok === true && JSON.stringify(hg.settings).length === heavyLen && hg.settings.frames.length === 100 && hg.settings.guestDesigns.length === 24);

// ---- 2. The theoretical worst case (100 frames of 40 spots, 24 designs) is still inside the cap ----
const worst = heavySetup(100, 24, 40);
const worstLen = JSON.stringify(worst).length;
const w1 = await S({ action: 'save', settings: worst });
check('100 frames of 40 spots x 24 designs saves', w1.status === 200 && w1.ok === true, worstLen + ' chars ' + (w1.error || ''));

// ---- 3. Past the cap: refused, with a "too large" error older booths already understand, and the saved setup stays ----
// Between the first fix's 1.2 MB and the cap: must save now.
const mid = await S({ action: 'save', settings: padded(1900000) });
check('a 1.9 MB setup (past the earlier 1.2 MB cap) saves', mid.status === 200 && mid.ok === true, mid.error);

const tooBig = await S({ action: 'save', settings: padded(2100000) });
check('a 2.1 MB setup is refused with 413', tooBig.status === 413, 'status ' + tooBig.status);
check('the error still says "too large" (older booths match /too large/i)', /too large/i.test(String(tooBig.error)), tooBig.error);
check('the answer says how big it was and what the limit is', tooBig.size >= 2100000 && tooBig.limit >= 2000000 && tooBig.limit < tooBig.size, 'size ' + tooBig.size + ' limit ' + tooBig.limit);

// The cap counts BYTES: 1.2 M accented letters are only 1.2 M characters but 2.4 MB on the wire, which would blow the response ceiling.
const accents = await S({ action: 'save', settings: { v: 1, label: 'é'.repeat(1200000) } });
check('the cap counts bytes: 1.2 M two-byte characters (2.4 MB) are refused', accents.status === 413 && /too large/i.test(String(accents.error)) && accents.size > 2400000, accents.status + ' size ' + accents.size);
const after = await S({ action: 'get' });
check('a refused save leaves the last good setup untouched', after.settings && JSON.stringify(after.settings).length === JSON.stringify(padded(1900000)).length && after.settings.label === 'Padded');

// ---- 4. Biggest setup + biggest backdrop photo must still come back in ONE response under Netlify's 6 MB ceiling ----
const nearMax = padded(tooBig.limit - 10);
const photo = 'data:image/png;base64,' + 'A'.repeat(3500000 - 'data:image/png;base64,'.length);
const m1 = await S({ action: 'save', settings: nearMax, image: photo });
check('a setup at the cap with a 3.5 MB backdrop photo saves', m1.status === 200 && m1.ok === true, m1.error);
const m2 = await S({ action: 'get' });
// Netlify Functions refuse a reply over 6 MB (6,291,556 bytes); keep at least 0.5 MB spare.
check('...and the load response stays well under Netlify\'s 6 MB reply limit', m2.ok === true && m2.bytes < 5800000, m2.bytes + ' bytes');

// ---- 5. A backdrop photo over its own limit gets its own message (the booth must not blame stickers and frames) ----
const bigPhoto = 'data:image/png;base64,' + 'A'.repeat(3600000);
const p1 = await S({ action: 'save', settings: { v: 1, label: 'x' }, image: bigPhoto });
check('a backdrop photo over 3.5 MB is refused with 413', p1.status === 413, 'status ' + p1.status);
check('...and its error names the backdrop photo', /backdrop photo/i.test(String(p1.error)) && /too large/i.test(String(p1.error)), p1.error);

// ---- 6. Saved profiles are whole setups: the same per-item cap. Saved themes stay small. ----
const prof = (id, settings) => ({ id, name: 'Profile ' + id, savedAt: Date.now(), settings });
const pf1 = await S({ action: 'profiles-save', profiles: [prof('p1', heavy)], deleted: {} });
check('a profile holding the heavy setup saves', pf1.status === 200 && pf1.ok === true && pf1.profiles.length === 1, pf1.error);
const pf2 = await S({ action: 'profiles-save', profiles: [prof('p2', padded(2100000))], deleted: {} });
check('a profile over the setup cap is still refused', pf2.status === 413 && /too large/i.test(String(pf2.error)), pf2.error);
const th = await S({ action: 'themes-save', themes: [{ id: 't1', name: 'Big theme', savedAt: Date.now(), settings: padded(400000) }], deleted: {} });
check('a theme over 350 KB is still refused', th.status === 413 && /too large/i.test(String(th.error)), th.error);

// ---- 7. The booth: says what is really wrong, and shows how far over the setup is ----
const html = readFileSync(join(repo, 'protected/booth.html'), 'utf8');
const iBackdrop = html.indexOf("/backdrop photo/i.test(em)");
const iLarge = html.indexOf("/too large/i.test(em)");
check('booth: a too-big backdrop photo is checked before the generic "too large" branch', iBackdrop > 0 && iLarge > iBackdrop);
check('booth: the backdrop photo message tells them to pick a smaller photo', html.includes('the backdrop photo is too big to sync. Pick a smaller photo.'));
check('booth: the server\'s size and limit are read and shown', html.includes('saveErr.size = Number(j.size) || 0') && html.includes("', the limit is '"));
check('booth: the stickers / props / frames advice is kept for a too-big setup', html.includes('Remove some stickers, props or extra frames.'));

await server.stop();
console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
process.exit(fails ? 1 : 0);
