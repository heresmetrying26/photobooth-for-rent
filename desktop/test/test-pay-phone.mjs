// The attendant's phone confirms own-GCash payments (desktop/lib/pay-phone.mjs). A fake booth answers like the booth page:
// it checks the PIN and only lets the payment waiting right now through.
//   node desktop/test/test-pay-phone.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'payphone-'));
const mod = await import('../lib/pay-phone.mjs?a');
mod.initPayPhone(dir);
const token = mod.payPhoneToken();

let paid = [];
mod.setPayPhoneHandler(async (p) => {
  if (p.do === 'unlock') return p.pin === '1234' ? { ok: true } : { ok: false, error: 'Wrong PIN. Try again.' };
  if (p.do === 'confirm') { if (p.id !== 'g1') return { ok: false, error: 'That payment is no longer waiting.' }; paid.push(p.id); return { ok: true }; }
  return { ok: false };
});
const send = (res, status, type, body) => { res.writeHead(status, { 'content-type': type }); res.end(body); };
const srv = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (!(await mod.handlePayPhoneHttp(req, res, url, send))) send(res, 404, 'text/plain', 'other');
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + srv.address().port;
const get = (p, key) => fetch(base + p, { headers: key ? { 'x-pay-key': key } : {} });
const post = (p, body, key) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { 'x-pay-key': key } : {}) }, body: JSON.stringify(body) });

try {
  // page only on the secret address
  let r = await get('/pay/' + token);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert(html.includes('confirm GCash payments') && html.includes('cashier PIN') && html.includes('Payment received'), 'phone page has the PIN step and the one button');
  assert.equal((await get('/pay/wrongtoken123')).status, 404, 'a guessed address gets nothing');
  assert.equal((await get('/other')).status, 404, 'other paths are left to the share server');

  // nothing without the PIN
  assert.equal((await get('/pay/' + token + '/state')).status, 401);
  assert.equal((await post('/pay/' + token + '/act', { do: 'confirm', id: 'g1' })).status, 401, 'no confirm without unlocking');
  let j = await (await post('/pay/' + token + '/act', { do: 'unlock', pin: '9999' })).json();
  assert.equal(j.ok, false); assert.match(j.error, /Wrong PIN/);
  assert.equal((await post('/pay/' + token + '/act', { do: 'unlock', pin: '12' })).status, 400);
  assert.equal(mod.payPhoneInfo('http://lan:1').phones, 0);

  // PIN once, then the waiting payment shows and one tap confirms it
  j = await (await post('/pay/' + token + '/act', { do: 'unlock', pin: '1234' })).json();
  assert.equal(j.ok, true); const key = j.key; assert(key && key.length >= 20);
  mod.payPhoneStateSet({ ready: true, waiting: { id: 'g1', amount: 150, label: '4R <b>', at: 1 }, count: 2, total: 300 });
  j = await (await get('/pay/' + token + '/state', key)).json();
  assert.deepEqual(j.waiting, { id: 'g1', amount: 150, label: '4R b', at: 1 }, 'waiting payment reaches the phone, cleaned');
  assert.equal(j.count, 2);
  const since = j.updatedAt;
  j = await (await get('/pay/' + token + '/state?since=' + since, key)).json();
  assert.equal(j.same, true, 'nothing new: tiny answer');
  const info = mod.payPhoneInfo('http://lan:1');
  assert.equal(info.on, true); assert.equal(info.phones, 1); assert.equal(info.url, 'http://lan:1/pay/' + token);

  j = await (await post('/pay/' + token + '/act', { do: 'confirm', id: 'g0' }, key)).json();
  assert.equal(j.ok, false, 'an old / other guest cannot be confirmed');
  j = await (await post('/pay/' + token + '/act', { do: 'confirm', id: 'g1' }, key)).json();
  assert.equal(j.ok, true); assert.deepEqual(paid, ['g1']);

  // "Ask for the PIN on every payment": the switch reaches the phone, the PIN goes to the booth with the confirm
  mod.payPhoneStateSet({ ready: true, pinEach: true, waiting: { id: 'g1', amount: 150, label: '', at: 1 } });
  j = await (await get('/pay/' + token + '/state', key)).json();
  assert.equal(j.pinEach, true, 'phone knows to ask for the PIN each time');
  const seenPins = [];
  mod.setPayPhoneHandler(async (p) => {
    if (p.do !== 'confirm') return { ok: false };
    seenPins.push(p.pin);
    if (p.pin !== '1234') return { ok: false, needPin: true, error: 'Wrong PIN. Try again.' };
    return { ok: true };
  });
  j = await (await post('/pay/' + token + '/act', { do: 'confirm', id: 'g1' }, key)).json();
  assert.equal(j.ok, false); assert.equal(j.needPin, true, 'no PIN: the phone is told to ask for it');
  assert.equal((await post('/pay/' + token + '/act', { do: 'confirm', id: 'g1', pin: '12a4' }, key)).status, 400);
  j = await (await post('/pay/' + token + '/act', { do: 'confirm', id: 'g1', pin: '0000' }, key)).json();
  assert.equal(j.ok, false); assert.equal(j.needPin, true); assert.match(j.error, /Wrong PIN/);
  j = await (await post('/pay/' + token + '/act', { do: 'confirm', id: 'g1', pin: '1234' }, key)).json();
  assert.equal(j.ok, true);
  assert.deepEqual(seenPins, [undefined, '0000', '1234'], 'the PIN is passed to the booth, which decides');
  mod.setPayPhoneHandler(async (p) => p.do === 'unlock' ? (p.pin === '1234' ? { ok: true } : { ok: false }) : { ok: false });

  // survives a laptop restart: same address, phone still signed in
  const saved = JSON.parse(readFileSync(join(dir, 'pay-phone.json'), 'utf8'));
  assert.equal(saved.token, token); assert(saved.keys[key] > Date.now());
  const mod2 = await import('../lib/pay-phone.mjs?b');
  mod2.initPayPhone(dir);
  assert.equal(mod2.payPhoneToken(), token, 'QR address stays the same after a restart');
  assert.equal(mod2.payPhoneInfo('x').phones, 1, 'phone stays signed in after a restart');

  // Lock on the phone, and "Sign out all phones" / new PIN
  j = await (await post('/pay/' + token + '/act', { do: 'lock' }, key)).json();
  assert.equal(j.ok, true);
  assert.equal((await get('/pay/' + token + '/state', key)).status, 401, 'locked phone needs the PIN again');
  j = await (await post('/pay/' + token + '/act', { do: 'unlock', pin: '1234' })).json();
  mod.payPhoneForget();
  assert.equal((await get('/pay/' + token + '/state', j.key)).status, 401, 'signed out after a new PIN');

  // booth not answering: the phone gets a message, never a confirm
  mod.setPayPhoneHandler(null);
  j = await (await post('/pay/' + token + '/act', { do: 'unlock', pin: '1234' })).json();
  assert.equal(j.ok, false);

  // Phone UI/UX checks: red error banner, needPin on one-tap, okLast on unlock, ready===false note, visibilitychange refresh
  assert(html.includes('.err{background:#FDEEEB'), 'phone page styles errors distinctly from green confirmations');
  assert(html.includes('if(j.needPin){pinFor=w.id;'), 'one-tap confirm opens PIN pad if pinEach was just enabled');
  assert(html.includes('key=j.key;okLast=Date.now();'), 'unlock marks booth connected immediately (no red flash)');
  assert(html.includes('Own GCash QR is turned off on the booth'), 'phone explains when GCash is turned off in Setup');
  assert(html.includes('visibilitychange'), 'phone re-polls immediately when returning to the browser tab');

  // Booth + iPad guest bridge checks: push not blocked by payPhoneBusy, awaited before payPhoneRes, inline hidden guard on iPad
  const boothHtml = readFileSync(new URL('../../protected/booth.html', import.meta.url), 'utf8');
  const bridgeJs = readFileSync(new URL('../lib/guest-bridge.mjs', import.meta.url), 'utf8');
  assert(boothHtml.includes('function payPhonePush()') && boothHtml.includes('await payPhonePush();'),
    'booth pushes cleared waiting state before answering phone confirm (no stale card race)');
  assert(/function payStartGcash[\s\S]{0,2200}payPhoneSyncBtn\(\)/.test(boothHtml), 'payStartGcash syncs phone note/button state');
  assert(bridgeJs.includes('.pay-sheet [hidden]{display:none !important;}'),
    'iPad/Android guest bridge has inline .pay-sheet [hidden] rule so hidden views and Confirm button never flash before ovCss loads');

  // Simulate iPad guest bridge serving its guest page & verifying #gPay + hidden rule
  const bridgeMod = await import('../lib/guest-bridge.mjs');
  bridgeMod.initBridge({ getPort: () => srv.address().port });
  const bTok = bridgeMod.getBridgeInfo().token;
  let bGuestHtml = '';
  const fakeRes = {
    writeHead() {},
    end(body) { bGuestHtml = String(body || ''); }
  };
  await bridgeMod.handleBridgeHttp({ method: 'GET', headers: {} }, fakeRes, new URL('http://127.0.0.1/bridge/' + bTok + '/guest'));
  assert(bGuestHtml.includes('id="gPay"') && bGuestHtml.includes('.pay-sheet [hidden]{display:none !important;}'),
    'served iPad guest bridge page includes #gPay and inline [hidden] guard');
  assert(bGuestHtml.includes('id="gReadyBack"'), 'served iPad guest bridge page includes Change layout button');

  console.log('OK: attendant phone page, race-free booth push, and iPad guest bridge pay/ready checks passed');
} finally {
  srv.close();
}
