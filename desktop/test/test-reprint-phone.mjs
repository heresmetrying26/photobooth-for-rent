// Reprint from your phone (desktop/lib/pay-phone.mjs): the owner unlocks the booth phone page with the Lock booth PIN and can
// list this event's prints, see small pictures and send reprints into the print-now queue. A cashier key cannot.
//   node desktop/test/test-reprint-phone.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rpphone-'));
const mod = await import('../lib/pay-phone.mjs?rp');
mod.initPayPhone(dir);
const token = mod.payPhoneToken();

const files = [
  { name: '0003_strip.jpg', t: 3000 },
  { name: '0003_solo_1.jpg', t: 2990 },
  { name: '0002_strip_nofilter.jpg', t: 2000 },
  { name: '0002_strip.jpg', t: 2000 },
  { name: '0001_gif.mp4', t: 1000 },
  { name: '0001_strip.png', t: 1000 }
];
const queued = [];
const jobs = new Map();
// what the booth page says about its papers and printers (photos.mjs setPrintNowConfig)
let boothCfg = null;
const asked = [];
mod.setPayPhoneProviders({
  list: (slug) => (slug === 'evSlug1' ? files : []),
  thumb: async (slug, n) => (slug === 'evSlug1' && files.some((f) => f.name === n) ? Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]) : null),
  queue: (slug, n, opts) => {
    if (!files.some((f) => f.name === n)) return { ok: false, error: 'Photo not found' };
    const id = 'job' + (queued.length + 1); queued.push({ slug, n, opts }); jobs.set(id, { state: 'wait', msg: '' }); return { ok: true, id };
  },
  status: (id) => jobs.get(id) || null,
  config: () => boothCfg, qrJs: () => 'var qrcode=function(){};'
});
mod.setPayPhoneHandler(async (p) => {
  if (p.do === 'unlock') return p.pin === '4321' ? { ok: true, role: 'owner' } : p.pin === '1111' ? { ok: true } : { ok: false, error: 'Wrong PIN. Try again.' };
  asked.push(p);
  if (p.do === 'qr') return p.name === '0003_strip.jpg' ? { ok: true, url: 'http://192.168.137.1:47777/o/abcDEF1234567890', session: 3, wifi: 'Booth <b>Wi-Fi' } : { ok: false, error: 'No link for this photo yet.' };
  if (p.do === 'printers') return { ok: true, printers: [{ p: 'HiTi P525', w: 2, e: '' }, { p: 'HiTi Secondary', w: 0, e: 'Out of <b>paper' }, { p: 'Epson', w: 'x', e: '' }] };
  return { ok: false };
});
const send = (res, status, type, body) => { res.writeHead(status, { 'content-type': type }); res.end(body); };
const srv = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (!(await mod.handlePayPhoneHttp(req, res, url, send))) send(res, 404, 'text/plain', 'other');
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + srv.address().port, P = '/pay/' + token;
const get = (p, key) => fetch(base + p, { headers: key ? { 'x-pay-key': key } : {} });
const post = (p, body, key) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { 'x-pay-key': key } : {}) }, body: JSON.stringify(body) });

try {
  // the phone page still parses as JavaScript, and asks for both PINs
  const html = await (await get(P)).text();
  assert(html.includes('Lock booth PIN') && html.includes('cashier PIN'), 'page explains the owner and attendant PINs');
  const js = /<script>([\s\S]*)<\/script>/.exec(html)[1];
  new Function(js);   // throws on a syntax error

  // nothing without a key
  assert.equal((await get(P + '/reprints')).status, 401);
  assert.equal((await get(P + '/thumb?n=0003_strip.jpg&k=nope')).status, 401);
  assert.equal((await post(P + '/act', { do: 'reprint', name: '0003_strip.jpg' })).status, 401);

  // cashier: payments only
  let j = await (await post(P + '/act', { do: 'unlock', pin: '1111' })).json();
  assert.equal(j.ok, true); assert.equal(j.role, 'cashier');
  const cKey = j.key;
  assert.equal((await get(P + '/reprints', cKey)).status, 403, 'cashier cannot list prints (and is not signed out)');
  assert.equal((await post(P + '/act', { do: 'reprint', name: '0003_strip.jpg' }, cKey)).status, 403);
  j = await (await get(P + '/state', cKey)).json();
  assert.equal(j.role, 'cashier'); assert.equal(j.reprintOn, false);

  // owner, but the switch is off on the booth
  j = await (await post(P + '/act', { do: 'unlock', pin: '4321' })).json();
  assert.equal(j.ok, true); assert.equal(j.role, 'owner');
  const oKey = j.key;
  j = await (await get(P + '/reprints', oKey)).json();
  assert.equal(j.ok, false); assert.equal(j.off, true);
  j = await (await post(P + '/act', { do: 'reprint', name: '0003_strip.jpg' }, oKey)).json();
  assert.equal(j.ok, false); assert.equal(queued.length, 0);

  // switch on: the booth says which event folder
  mod.payPhoneStateSet({ ready: false, reprint: { on: true, slug: 'evSlug1' } });
  j = await (await get(P + '/state', oKey)).json();
  assert.equal(j.reprintOn, true); assert.equal(j.role, 'owner'); assert.equal(j.reprint, undefined, 'the folder id is not sent to phones');
  j = await (await get(P + '/state', cKey)).json();
  assert.equal(j.reprintOn, false, 'cashier phones never see the Reprints tab');

  j = await (await get(P + '/reprints', oKey)).json();
  assert.equal(j.ok, true);
  assert.deepEqual(j.items.map((x) => x.n), ['0003_strip.jpg', '0002_strip.jpg', '0001_strip.png'], 'prints only, newest first: no solo shots, no unfiltered copies, no videos');
  assert.deepEqual(j.items.map((x) => x.s), [3, 2, 1], 'session numbers');
  assert.deepEqual(j.today, { count: 0, copies: 0 });

  // small pictures: key in the address (img tags send no headers), only files of this event
  let r = await get(P + '/thumb?n=0003_strip.jpg&k=' + oKey);
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.equal((await get(P + '/thumb?n=../secret.jpg&k=' + oKey)).status, 404);
  assert.equal((await get(P + '/thumb?n=0003_strip.jpg&k=' + cKey)).status, 403);

  // print 2 copies, follow the job, it lands in the log and today's count
  j = await (await post(P + '/act', { do: 'reprint', name: '0002_strip.jpg', copies: 2 }, oKey)).json();
  assert.equal(j.ok, true);
  assert.deepEqual(queued[0], { slug: 'evSlug1', n: '0002_strip.jpg', opts: { copies: 2 } });
  j = await (await get(P + '/job?id=' + j.id, oKey)).json();
  assert.equal(j.state, 'wait');
  jobs.get('job1').state = 'ok'; jobs.get('job1').msg = 'Printing ✓';
  j = await (await get(P + '/job?id=job1', oKey)).json();
  assert.equal(j.state, 'ok');
  j = await (await post(P + '/act', { do: 'reprint', name: '0003_strip.jpg', copies: 99 }, oKey)).json();
  assert.equal(queued[1].opts.copies, 10, 'copies capped at 10');
  jobs.get('job2').state = 'fail';
  j = await (await post(P + '/act', { do: 'reprint', name: 'nope.jpg' }, oKey)).json();
  assert.equal(j.ok, false);
  j = await (await get(P + '/reprints', oKey)).json();
  assert.deepEqual(j.today, { count: 1, copies: 2 }, 'failed reprints are not counted');
  assert.equal(j.log.length, 2); assert.equal(j.log[0].s, 3); assert.equal(j.log[0].st, 'fail'); assert.equal(j.log[1].st, 'ok');
  const info = mod.payPhoneInfo('http://lan:1');
  assert.equal(info.owners, 1); assert.equal(info.ownerOn, true); assert.deepEqual(info.reprintsToday, { count: 1, copies: 2 });
  assert.equal(JSON.parse(readFileSync(join(dir, 'reprint-log.json'), 'utf8')).length, 2, 'log kept on disk');

  // the paper and printer can be chosen; left out = automatic (the booth page picks what the photo was made for)
  j = await (await get(P + '/reprints', oKey)).json();
  assert.deepEqual([j.sizes, j.printers], [[], []], 'nothing to choose until the booth page has said what it has');
  boothCfg = {
    sizes: [{ key: '4x6', name: '4R (4x6)', w: 101.6, h: 152.4 }, { key: '2x6', name: '2x6 strip', w: 50.8, h: 152.4 }],
    printers: [{ id: 'helper:HiTi P525', label: 'HiTi P525', kind: 'helper' }, { id: 'helper:HiTi Secondary', label: 'HiTi Secondary', kind: 'helper' }, { id: 'dialog', label: 'Browser print', kind: 'dialog' }],
    photos: { '0003_strip.jpg': { s: '4x6', p: 'HiTi Secondary' } }, auto: { strip: { s: '4x6', p: 'HiTi Secondary' }, whole: { s: '4x6', p: 'HiTi P525' } }
  };
  j = await (await get(P + '/reprints', oKey)).json();
  assert.deepEqual(j.sizes.map((s) => s.key), ['4x6', '2x6']);
  assert.deepEqual(j.printers.map((x) => x.id), ['helper:HiTi P525', 'helper:HiTi Secondary'], 'never the computer\'s own print window');
  assert.deepEqual(j.items[0].to, { s: '4x6', p: 'HiTi Secondary' }, 'the photo\'s own printer'); assert.equal(j.items[1].to, undefined);
  assert.deepEqual(j.auto.whole, { s: '4x6', p: 'HiTi P525' });
  let before = queued.length;
  j = await (await post(P + '/act', { do: 'reprint', name: '0002_strip.jpg', copies: 1, size: '4x6', printer: 'helper:HiTi P525' }, oKey)).json();
  assert.equal(j.ok, true); assert.deepEqual(queued.at(-1).opts, { copies: 1, size: '4x6', printer: 'helper:HiTi P525' });
  await post(P + '/act', { do: 'reprint', name: '0002_strip.jpg', copies: 1, size: '', printer: '' }, oKey);
  assert.deepEqual(queued.at(-1).opts, { copies: 1 }, 'Automatic sends no choice');
  before = queued.length;
  for (const bad of [{ printer: 'helper:Gone' }, { printer: 'dialog' }, { size: '9x9' }]) {
    j = await (await post(P + '/act', { do: 'reprint', name: '0002_strip.jpg', ...bad }, oKey)).json();
    assert.equal(j.ok, false, JSON.stringify(bad)); assert(/Choose again/.test(j.error));
  }
  assert.equal(queued.length, before, 'nothing is printed for a printer or paper that is not there');

  // more about each photo: what the booth page kept, how often it went out from a phone, and how the printers are doing
  boothCfg.photos['0003_strip.jpg'] = { s: '4x6', p: 'HiTi Secondary', t: 'Christmas', f: 'Soft skin', c: 2, at: 5000 };
  j = await (await get(P + '/reprints', oKey)).json();
  assert.deepEqual(j.items[0].to, { s: '4x6', p: 'HiTi Secondary', t: 'Christmas', f: 'Soft skin', c: 2, at: 5000 });
  assert.equal(j.items[0].re, undefined, 'its only reprint failed'); assert.equal(j.items[1].re.c, 4, '2 copies + 1 + 1'); assert(Date.now() - j.items[1].re.at < 60000);
  assert.equal(j.log.at(-1).m, 'Printing ✓', 'the booth\'s answer stays in the list'); assert(j.log.every((e) => e.e === undefined), 'the folder id is not sent to phones');
  await post(P + '/act', { do: 'reprint', name: '0003_strip.jpg' }, oKey); jobs.get('job' + queued.length).state = 'fail'; jobs.get('job' + queued.length).msg = 'Out of paper';
  j = await (await get(P + '/reprints', oKey)).json();
  assert.deepEqual([j.log[0].t, j.log[0].st, j.log[0].m], ['Christmas', 'fail', 'Out of paper']);
  assert.equal((await post(P + '/act', { do: 'printers' }, cKey)).status, 403);
  j = await (await post(P + '/act', { do: 'printers', printer: 'helper:HiTi P525' }, oKey)).json();
  assert.deepEqual(j.printers, [{ p: 'HiTi P525', w: 2, e: '' }, { p: 'HiTi Secondary', w: 0, e: 'Out of bpaper' }, { p: 'Epson', w: -1, e: '' }]);
  assert.equal(asked.at(-1).printer, 'HiTi P525');

  // the guest's QR: owner only, the link comes from the booth page
  assert.equal((await post(P + '/act', { do: 'qr', name: '0003_strip.jpg' })).status, 401);
  assert.equal((await post(P + '/act', { do: 'qr', name: '0003_strip.jpg' }, cKey)).status, 403);
  j = await (await post(P + '/act', { do: 'qr', name: '0003_strip.jpg' }, oKey)).json();
  assert.equal(j.ok, true); assert.equal(j.url, 'http://192.168.137.1:47777/o/abcDEF1234567890'); assert.equal(j.session, 3); assert.equal(j.wifi, 'Booth bWi-Fi', 'no markup reaches the page');
  j = await (await post(P + '/act', { do: 'qr', name: '0001_strip.png' }, oKey)).json();
  assert.equal(j.ok, false); assert.equal(j.error, 'No link for this photo yet.');
  assert.deepEqual(asked.filter((x) => x.do === 'qr').map((x) => x.name), ['0003_strip.jpg', '0001_strip.png'], 'the booth is only asked for a signed-in owner');
  r = await get(P + '/qrjs');
  assert.equal(r.status, 200); assert(/javascript/.test(r.headers.get('content-type')));
  assert.equal(mod.isPayPhonePath('/pay/' + token + '/qrjs'), true); assert.equal(mod.isPayPhonePath('/pay/qr.js'), false, 'iPad sharing keeps its own address');

  // the booth Wi-Fi is not restarted while the phone is in the middle of something
  assert.equal(mod.payPhoneBusy(), true); assert.equal(mod.payPhoneBusy(Date.now() + 200000), false);
  mod.payPhoneStateSet({ ready: true, waiting: { id: 'w1', amount: 220, label: 'Classic', at: Date.now() }, reprint: { on: true, slug: 'evSlug1' } });
  assert.equal(mod.payPhoneBusy(Date.now() + 200000), true, 'a guest is waiting to pay');
  mod.payPhoneStateSet({ ready: false, reprint: { on: true, slug: 'evSlug1' } });

  // the owner role survives a laptop restart; signing out removes it
  const mod2 = await import('../lib/pay-phone.mjs?rp2');
  mod2.initPayPhone(dir);
  assert.equal(mod2.payPhoneInfo('http://lan:1').owners, 1);
  assert.equal(mod2.reprintLog().length, 5);
  mod.payPhoneForget();
  assert.equal((await get(P + '/reprints', oKey)).status, 401);

  // switch off again: the tab goes away
  mod.payPhoneStateSet({ ready: false, reprint: null });
  console.log('reprint phone: OK');
} finally {
  srv.close();
}
