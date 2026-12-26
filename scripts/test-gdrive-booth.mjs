// "Save photos to my own Google Drive": the booth side (Setup > Share card, the copy of every photo, Drive full / connection lost).
// Run from the repo root: node scripts/test-gdrive-booth.mjs
// The real booth code between GDV-BEGIN and GDV-END runs in a fake page. /api/gdrive and Google's Drive are stand-ins, so the real
// Google screens and a real Drive stay unchecked (see docs/google-oauth-setup.md for the owner's first real check).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const ROOT = process.argv[2] || process.cwd();
const srcHtml = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
const builtHtml = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const a = srcHtml.indexOf('// ---- GDV-BEGIN'), b = srcHtml.indexOf('// ---- GDV-END ----');
assert.ok(a > 0 && b > a, 'GDV block is in the booth source');
const BLOCK = srcHtml.slice(a, b);
let fails = 0;
const check = (name, ok, extra) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || extra === undefined ? '' : '  ' + JSON.stringify(extra).slice(0, 300))); if (!ok) fails++; };

check('the built booth page carries the same block', builtHtml.includes(BLOCK));
check('both pages have the Setup card, not hidden by web-only (the laptop app in Online mode must see it)', [srcHtml, builtHtml].every((h) => /<div class="sub-group" id="gdBox"/.test(h) && !/id="gdBox"[^>]*web-only/.test(h)));

// the sort rule must match the Drive script's (apps-script/upload.gs, fileCategory_) exactly
{
  const gs = readFileSync(join(ROOT, 'apps-script', 'upload.gs'), 'utf8');
  const m = /function fileCategory_\(name\) \{[\s\S]*?\n\}/.exec(gs);
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(m[0] + '\nthis.cat = fileCategory_;', sandbox);
  const ctx = {}; vm.createContext(ctx); vm.runInContext(BLOCK.slice(BLOCK.indexOf('function gdvCat'), BLOCK.indexOf('async function gdvApi')) + '\nthis.cat = gdvCat;', ctx);
  const names = ['1_strip.png', '12_strip_cam2.png', '3_solo_1.jpg', '3_solo_12_nofilter.jpg', '4_gif.gif', '4_gif_1.mp4', 'x.GIF', '360_abc.mp4', 'spin_360.mov', '5_master.png', '5_MASTER.PNG', 'clip.webm', 'a_360.m4v', 'weird name.png', 'photo-170000.png', 'BONUS_2_strip.png', 'rove_1.jpg'];
  check('same sort folders as the Drive script for ' + names.length + ' file names', names.every((n) => ctx.cat(n) === sandbox.cat(n)), names.filter((n) => ctx.cat(n) !== sandbox.cat(n)));
}

// ---------------- a fake page ----------------
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const resp = (obj, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => obj });

function boot({ local = false, mutate } = {}) {
  const els = new Map(), timers = [], opened = [], diag = [], clip = { text: '' };
  const mkEl = (id = '') => {
    const el = {
      id, style: {}, textContent: '', href: '', children: [], listeners: {}, parentNode: null, type: '',
      get firstChild() { return this.children[0] || null; },
      setAttribute() {}, addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
      appendChild(c) { c.parentNode = this; this.children.push(c); if (c.id) els.set(c.id, c); return c; },
      removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; if (c.id) els.delete(c.id); return c; },
      click() { (this.listeners.click || []).forEach((f) => f({ stopPropagation() {} })); }
    };
    return el;
  };
  for (const id of ['gdBox', 'gdLead', 'gdStatus', 'gdLinkRow', 'gdFolderLink', 'gdConnectBtn', 'gdCheckBtn', 'gdDisconnectBtn', 'gdWaitRow', 'gdWaitLink']) els.set(id, mkEl(id));
  els.get('gdConnectBtn').textContent = 'Connect Google account'; els.get('gdDisconnectBtn').textContent = 'Disconnect';
  els.get('gdBox').style.display = 'none';
  const body = mkEl('body');
  const S = {
    calls: [], uploads: [], existing: [], queries: [], n: 0, folderKey: 'Santos Wedding',
    state: { ok: true, available: true, connected: true, email: 'maria@gmail.com', needsReconnect: false },
    api(b) {
      if (b.action === 'status') return resp(this.state);
      if (b.action === 'start') return resp({ ok: true, url: 'https://accounts.google.com/o/oauth2/v2/auth?state=abc' });
      if (b.action === 'disconnect') return resp({ ok: true, was: true });
      if (b.action === 'prepare') return resp({ ok: true, token: 'AT-' + (++this.n), exp: Date.now() + 3600000, folderId: 'F1', folderUrl: 'https://drive.google.com/drive/folders/F1ABCDEFGHIJKL', folderName: b.folderKey, subs: { Prints: 'P1' } });
      if (b.action === 'sub') return resp({ ok: true, id: 'SUB-' + b.cat.replace(/\W/g, '') });
      return resp({ error: 'unknown' }, 400);
    },
    list(u) { this.queries.push(decodeURIComponent(u.searchParams.get('q'))); return resp({ files: this.existing }); },
    async upload(init) {
      const text = await init.body.text();
      const meta = JSON.parse(/\r\n\r\n(\{[^\r]*\})\r\n--/.exec(text)[1]);
      this.uploads.push({ meta, headers: init.headers, ctype: /Content-Type: ([^\r]*)\r\n\r\n(?!\{)/.exec(text.split('\r\n--')[2] || '') });
      return resp({ id: 'FILE' + this.uploads.length });
    },
    about() { return resp({ storageQuota: { limit: String(15 * 1073741824), usage: String(1 * 1073741824) } }); }
  };
  if (mutate) mutate(S);
  const fetch = async (u, init = {}) => {
    u = String(u); S.calls.push({ u, method: init.method || 'GET' });
    if (u === '/api/gdrive') return S.api(JSON.parse(init.body));
    if (u.startsWith('https://www.googleapis.com/drive/v3/about')) return S.about();
    if (u.startsWith('https://www.googleapis.com/drive/v3/files?')) return S.list(new URL(u));
    if (u.startsWith('https://www.googleapis.com/upload/drive/v3/files')) return S.upload(init);
    throw new TypeError('Failed to fetch');
  };
  const doc = {
    hidden: false, body, getElementById: (id) => els.get(id) || null, createElement: () => mkEl(''),
    addEventListener() {}, removeEventListener() {}
  };
  const ctx = {
    LOCALSHARE: local, document: doc, Blob, URL, JSON, Promise, Date, Math, Object, String, Number, Array, Error, TypeError, console,
    localStorage: { getItem: (k) => ({ pb_token: 'TOKEN', pb_device: 'DEV1' })[k] || null },
    fetch, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
    navigator: { clipboard: { writeText: async (t) => { clip.text = t; } } },
    window: { addEventListener() {}, open: (u) => { opened.push(u); return {}; }, pbDiag: (...x) => diag.push(x) },
    rawFolderKey: () => S.folderKey,
    getCachedFolderUrl: () => 'https://drive.google.com/drive/folders/OURFOLDER123456',
    galleryUrlFor: (u) => 'https://photobooth4u.netlify.app/g/' + /folders\/([A-Za-z0-9_-]+)/.exec(u)[1]
  };
  vm.createContext(ctx);
  vm.runInContext(BLOCK, ctx);
  const runTimers = async () => { const t = timers.splice(0); for (const x of t) { x.fn(); await tick(); } };
  const flush = async () => { await tick(); };
  return { ctx, S, els, timers, opened, diag, clip, runTimers, flush, gdv: () => vm.runInContext('gdv', ctx), say: () => els.get('gdStatus').textContent };
}
const blob = (n = 1000, type = 'image/jpeg') => new Blob([new Uint8Array(n)], { type });

// ---- the Setup card ----
{
  const t = boot({ mutate: (S) => { S.state = { ok: true, available: false, connected: false }; } });
  await t.runTimers();   // the 1.5 s start-up check
  check('card stays hidden until the owner has set Google up', t.els.get('gdBox').style.display === 'none');
}
{
  const t = boot({ mutate: (S) => { S.state = { ok: true, available: true, connected: false, email: '' }; } });
  await t.runTimers();
  check('start-up check: the card appears, with the Connect button', t.els.get('gdBox').style.display === '' && t.els.get('gdConnectBtn').style.display === '' && t.els.get('gdCheckBtn').style.display === 'none' && t.els.get('gdDisconnectBtn').style.display === 'none');
  check('...and while not connected the booth does not treat Drive as on', t.ctx.gdvOn() === false && t.gdv().connected === false);

  t.els.get('gdConnectBtn').click();
  await t.flush();
  check('Connect: the Google sign-in opens in the browser', t.opened.length === 1 && /^https:\/\/accounts\.google\.com\//.test(t.opened[0]), t.opened);
  check('Connect: says to finish in the window, with a link in case nothing opened', /Finish signing in/.test(t.say()) && t.els.get('gdWaitRow').style.display === '' && t.els.get('gdWaitLink').href === t.opened[0]);
  check('Connect: the button offers to open it again', t.els.get('gdConnectBtn').textContent === 'Open Google sign-in again');
  const sawStart = t.S.calls.filter((c) => c.u === '/api/gdrive').length;
  await t.runTimers();
  check('still waiting: asks again, stays waiting', t.gdv().waiting === true && /Finish signing in/.test(t.say()) && t.S.calls.filter((c) => c.u === '/api/gdrive').length > sawStart);
  t.S.state = { ok: true, available: true, connected: true, email: 'maria@gmail.com', needsReconnect: false };   // the renter finished in the browser
  await t.runTimers();
  check('signed in: the card says connected as that account', t.gdv().waiting === false && /Connected as maria@gmail\.com ✓/.test(t.say()), t.say());
  check('signed in: Check again and Disconnect show, Connect hides', t.els.get('gdConnectBtn').style.display === 'none' && t.els.get('gdCheckBtn').style.display === '' && t.els.get('gdDisconnectBtn').style.display === '');
  check('signed in: the event folder was made straight away, with a link to it', t.els.get('gdLinkRow').style.display === '' && /drive\.google\.com\/drive\/folders\/F1/.test(t.els.get('gdFolderLink').href) && t.S.calls.some((c) => c.u === '/api/gdrive'));
}
{
  const t = boot({ mutate: (S) => { S.state = { ok: false }; } });
  await t.runTimers();
  check('not unlocked yet / offline: no card, and it asks again later', t.els.get('gdBox').style.display === 'none' && t.timers.length > 0);
}

// ---- photos go to the renter's Drive, in the background ----
{
  const t = boot();
  await t.runTimers();                                   // connected from the start-up check
  const up = () => t.S.uploads;
  const before = t.S.calls.filter((c) => c.u === '/api/gdrive' && true).length;
  t.ctx.gdvMirror(blob(2000), '7_strip.png', 'Santos Wedding');
  t.ctx.gdvMirror(blob(2000), '8_strip.png', 'Santos Wedding');
  t.ctx.gdvMirror(blob(900), '8_solo_1.jpg', 'Santos Wedding');
  t.ctx.gdvMirror(blob(900), '8_gif.gif', 'Santos Wedding');
  await t.flush(); await t.flush();
  check('four photos: all reached Drive', up().length === 4, up().length);
  check('prints went into the Prints folder, solos and GIFs into their own', up().filter((u) => u.meta.parents[0] === 'P1').map((u) => u.meta.name).join() === '7_strip.png,8_strip.png' && up().some((u) => u.meta.name === '8_solo_1.jpg' && u.meta.parents[0] === 'SUB-SoloShots') && up().some((u) => u.meta.name === '8_gif.gif' && u.meta.parents[0] === 'SUB-GIFs'), up().map((u) => u.meta));
  check('the folder was asked for once, not once per photo', t.S.calls.filter((c) => c.u === '/api/gdrive').length - before <= 3);   // status + 1 prepare (+ the 2 sub-folders)
  check('each file is sent with the Google token and as one multipart upload', up().every((u) => /^Bearer AT-\d+$/.test(u.headers.Authorization) && /^multipart\/related; boundary=/.test(u.headers['Content-Type'])));
  check('a file whose name has a quote is looked up safely', await (async () => { await t.ctx.gdvMirror(blob(10), "it's_1_strip.png", 'Santos Wedding'); await t.flush(); return t.S.queries.some((q) => q.includes("name='it\\'s_1_strip.png'")); })(), t.S.queries.slice(-2));
}
{
  const t = boot({ mutate: (S) => { S.existing = [{ id: 'OLD', size: '2000' }]; } });
  await t.runTimers();
  t.ctx.gdvMirror(blob(2000), '7_strip.png', 'Santos Wedding');
  await t.flush(); await t.flush();
  check('a retry of a photo that already landed is not saved twice (same name and size)', t.S.uploads.length === 0);
  t.ctx.gdvMirror(blob(2500), '7_strip.png', 'Santos Wedding');
  await t.flush(); await t.flush();
  check('...but a different size under the same name is saved', t.S.uploads.length === 1);
}
{
  // the token ends while uploading: ask once more, then it goes through
  let first = true;
  const t = boot();
  const realUpload = t.S.upload.bind(t.S);
  t.S.upload = async (init) => { if (first) { first = false; return { ok: false, status: 401, json: async () => ({ error: { code: 401, message: 'Invalid Credentials' } }) }; } return realUpload(init); };
  await t.runTimers();
  t.ctx.gdvMirror(blob(500), '9_strip.png', 'Santos Wedding');
  await t.flush(); await t.flush(); await t.flush();
  check('token ended mid-way: a fresh one is asked for and the photo still lands', t.S.uploads.length === 1 && t.S.calls.filter((c) => c.u === '/api/gdrive').length >= 3 && t.gdv().lost === false);
}

// ---- Drive full: our gallery copy, the link, and no hammering ----
{
  const t = boot();
  t.S.upload = async () => ({ ok: false, status: 403, json: async () => ({ error: { code: 403, message: 'The user\'s Drive storage quota has been exceeded.', errors: [{ reason: 'storageQuotaExceeded' }] } }) });
  await t.runTimers();
  t.ctx.gdvMirror(blob(500), '9_strip.png', 'Santos Wedding');
  await t.flush(); await t.flush(); await t.flush();
  const alert = t.els.get('gdAlert');
  check('Drive full: a notice appears on screen', !!alert && /Your Google Drive is full/.test(alert.children[0].textContent), alert && alert.children.map((c) => c.textContent));
  check('...saying the photos are still in our gallery for 7 days', /still saved in our gallery, kept for 7 days/.test(alert.children[1].textContent));
  check('...with the link to that gallery', alert.children[2] && alert.children[2].textContent === 'https://photobooth4u.netlify.app/g/OURFOLDER123456', alert.children.map((c) => c.textContent));
  const buttons = alert.children[3].children;
  check('...and Copy link, Open gallery and OK buttons', buttons.length === 2 && buttons[0].textContent === 'Copy link' && buttons[1].textContent === 'Open gallery' && /OK/.test(alert.children[4].textContent));
  buttons[0].click(); await t.flush();
  check('Copy link puts the gallery link on the clipboard', t.clip.text === 'https://photobooth4u.netlify.app/g/OURFOLDER123456' && buttons[0].textContent === 'Copied ✓');
  buttons[1].click();
  check('Open gallery opens it', t.opened.includes('https://photobooth4u.netlify.app/g/OURFOLDER123456'));
  check('the Setup card says so and counts the photo', /Your Google Drive is full: 1 photo is only in our gallery for now/.test(t.say()) && t.gdv().state === 'full', t.say());
  const callsBefore = t.S.calls.length;
  t.ctx.gdvMirror(blob(500), '10_strip.png', 'Santos Wedding');
  t.ctx.gdvMirror(blob(500), '11_strip.png', 'Santos Wedding');
  await t.flush();
  check('for the next 5 minutes photos do not wait on a full Drive (no calls), and are counted', t.S.calls.length === callsBefore && t.gdv().missed === 3, t.gdv().missed);
  check('the notice is shown once, not again for every photo', t.els.get('gdAlert') === alert);
  alert.children[4].click();
  check('OK closes the notice', !t.els.get('gdAlert'));

  // the renter freed space and taps Check again
  t.S.upload = async function (init) { const text = await init.body.text(); this.uploads.push({ meta: JSON.parse(/\r\n\r\n(\{[^\r]*\})\r\n--/.exec(text)[1]) }); return resp({ id: 'OK1' }); };
  t.els.get('gdCheckBtn').click();
  await t.flush(); await t.flush(); await t.flush();
  check('Check again: no longer full, says how much space is free', t.gdv().state === '' && /Folder ready in your Google Drive\. 14 GB free\./.test(t.say()), t.say());
  t.ctx.gdvMirror(blob(500), '12_strip.png', 'Santos Wedding');
  await t.flush(); await t.flush();
  check('...and photos go to Drive again', t.S.uploads.length === 1 && t.S.uploads[0].meta.name === '12_strip.png');
}
{
  // Check again while still full (Google says so)
  const t = boot({ mutate: (S) => { S.about = () => resp({ storageQuota: { limit: String(15 * 1073741824), usage: String(15 * 1073741824 - 1000) } }); } });
  await t.runTimers();
  t.els.get('gdCheckBtn').click();
  await t.flush(); await t.flush(); await t.flush();
  check('Check again while still full: stays full', t.gdv().state === 'full' && /Your Google Drive is full/.test(t.say()));
}

// ---- the connection is lost ----
{
  const t = boot();
  await t.runTimers();
  // the renter removed the app in their Google account: Google answers 401 to the upload, and the website says the sign-in is gone
  t.S.upload = async () => ({ ok: false, status: 401, json: async () => ({ error: { code: 401, message: 'Invalid Credentials' } }) });
  t.S.api = function (b) { return b.action === 'prepare' ? resp({ ok: false, code: 'revoked', error: 'The Google connection was lost. Connect again.' }) : resp(this.state); };
  t.ctx.gdvMirror(blob(500), '9_strip.png', 'Santos Wedding');
  await t.flush(); await t.flush(); await t.flush();
  const alert = t.els.get('gdAlert');
  check('connection lost: a notice says so, with the gallery link', !!alert && /Google Drive connection lost/.test(alert.children[0].textContent) && /Reconnect Google account/.test(alert.children[1].textContent) && alert.children[2].textContent.includes('/g/OURFOLDER123456'));
  check('connection lost: the card asks to reconnect', t.els.get('gdConnectBtn').textContent === 'Reconnect Google account' && t.els.get('gdConnectBtn').style.display === '' && /connection was lost/.test(t.say()), t.say());
  const n = t.S.calls.length;
  t.ctx.gdvMirror(blob(500), '10_strip.png', 'Santos Wedding');
  await t.flush();
  check('...and no more photos are sent until it is reconnected', t.S.calls.length === n);
}
{
  // Google is unreachable: quiet, short pause, nothing on screen
  const t = boot();
  t.S.upload = async () => { throw new TypeError('Failed to fetch'); };
  await t.runTimers();
  t.ctx.gdvMirror(blob(500), '9_strip.png', 'Santos Wedding');
  await t.flush(); await t.flush();
  check('Google unreachable: no notice on the guests’ screen, the card says what happened', !t.els.get('gdAlert') && t.gdv().state === 'trouble' && /did not answer for 1 photo/.test(t.say()), t.say());
  check('...and it is written to the diagnostics log', t.diag.some((d) => d[0] === 'GDRIVE' && /net/.test(d[1])));
}
{
  const t = boot();
  await t.runTimers();
  let threw = false;
  try { t.ctx.gdvMirror(null, 'x.png', 'k'); t.ctx.gdvMirror({}, 'x.png', 'k'); t.ctx.gdvMirror(undefined); } catch { threw = true; }
  check('a bad call never throws into the upload', threw === false);
}

// ---- disconnect needs two taps ----
{
  const t = boot();
  await t.runTimers();
  t.els.get('gdDisconnectBtn').click(); await t.flush();
  const discCalls = () => t.S.calls.filter((c) => c.u === '/api/gdrive').length;
  const n0 = discCalls();
  check('Disconnect: the first tap only asks again (nothing sent)', t.els.get('gdDisconnectBtn').textContent === 'Tap again to disconnect' && t.gdv().connected === true && discCalls() === n0);
  t.els.get('gdDisconnectBtn').click(); await t.flush(); await t.flush();
  check('Disconnect: the second tap does it and says what stays', t.gdv().connected === false && /Disconnected\. New photos are no longer copied/.test(t.say()) && t.els.get('gdConnectBtn').style.display === '' && discCalls() === n0 + 1, t.say());
  check('...and from then on Drive is off for new photos', t.ctx.gdvOn() === false);
}

// ---- the offline apps never use any of this ----
{
  const t = boot({ local: true });
  await t.runTimers();
  check('offline app: no check is made and the card is never shown', t.S.calls.length === 0 && t.els.get('gdBox').style.display === 'none');
}

// ---- how the upload code calls it ----
for (const [label, html] of [['source', srcHtml], ['built page', builtHtml]]) {
  const u = html.indexOf('async function uploadToDriveNow(blob, filename, dest, job, how)');
  const body = html.slice(u, u + 6000);
  const hook = /if \(!LOCALSHARE && !subfolder && !isPhotoman && blob\) \{ try \{ if \(gdv\.connected && !gdv\.lost\) gdvMirror\(blob, filename, folderKey\); \} catch \(e\) \{ \} \}/.exec(body);
  check(label + ': the copy is started before our own upload, never awaited, and skipped for Bonus, desk and offline', !!hook && !/await gdvMirror/.test(body) && body.indexOf('gdvMirror') < body.indexOf('const base64Data = await blobToBase64'));
  check(label + ': setting an event up also makes the folder in the renter’s Drive', /try \{ gdvWarm\(\); \} catch \(e\) \{ \}[^\n]*\n\s*const cached = getCachedFolderUrl\(\);/.test(html));
}
console.log(fails ? '\n' + fails + ' CHECK(S) FAILED' : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
