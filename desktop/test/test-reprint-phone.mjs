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
mod.setPayPhoneProviders({
  list: (slug) => (slug === 'evSlug1' ? files : []),
  thumb: async (slug, n) => (slug === 'evSlug1' && files.some((f) => f.name === n) ? Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]) : null),
  queue: (slug, n, opts) => {
    if (!files.some((f) => f.name === n)) return { ok: false, error: 'Photo not found' };
    const id = 'job' + (queued.length + 1); queued.push({ slug, n, opts }); jobs.set(id, { state: 'wait', msg: '' }); return { ok: true, id };
  },
  status: (id) => jobs.get(id) || null
});
mod.setPayPhoneHandler(async (p) => {
  if (p.do === 'unlock') return p.pin === '4321' ? { ok: true, role: 'owner' } : p.pin === '1111' ? { ok: true } : { ok: false, error: 'Wrong PIN. Try again.' };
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

  // the owner role survives a laptop restart; signing out removes it
  const mod2 = await import('../lib/pay-phone.mjs?rp2');
  mod2.initPayPhone(dir);
  assert.equal(mod2.payPhoneInfo('http://lan:1').owners, 1);
  assert.equal(mod2.reprintLog().length, 2);
  mod.payPhoneForget();
  assert.equal((await get(P + '/reprints', oKey)).status, 401);

  // switch off again: the tab goes away
  mod.payPhoneStateSet({ ready: false, reprint: null });
  console.log('reprint phone: OK');
} finally {
  srv.close();
}
