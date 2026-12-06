// Own GCash QR + cashier PIN (protected/src/cash/gcash-manual.js): the PIN check, its lock-out, the payment list, and the
// hash that must give the same answer with and without crypto.subtle. Run from the repo root: node scripts/test-gcash-manual.mjs
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, webcrypto } from 'node:crypto';
import vm from 'node:vm';

const repo = process.argv[2] || process.cwd();
const src = readFileSync(join(repo, 'protected', 'src', 'cash', 'gcash-manual.js'), 'utf8');

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.error('FAIL: ' + m); } else console.log('ok   ' + m); };

function sandbox(withSubtle, store = {}) {
  const ctx = {
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    crypto: withSubtle ? webcrypto : { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) },
    TextEncoder, unescape, encodeURIComponent, Date, Math, JSON, Number, String, Array, Uint8Array, parseInt
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return { ctx, store, run: (code) => vm.runInContext(code, ctx) };
}

// 1. the plain-JS SHA-256 is the real SHA-256 (it is used where crypto.subtle is missing)
{
  const { run } = sandbox(false);
  for (const s of ['', 'abc', 'pb4u-cashier:0a1b2c3d:1234', 'ñandú ₱100 ✓', 'x'.repeat(200)]) {
    const want = createHash('sha256').update(s, 'utf8').digest('hex');
    ok(run('gcashSha256(' + JSON.stringify(s) + ')') === want, 'sha256 matches for ' + JSON.stringify(s.slice(0, 20)) + ' (' + s.length + ' chars)');
  }
}

// 2. a PIN set where crypto.subtle exists is accepted where it does not (and the other way round)
{
  const a = sandbox(true);
  ok(a.run('gcashPinSet()') === false && a.run('gcashMissing()') === 'qr', 'a fresh device has no PIN and no QR');
  ok((await a.run('gcashSavePin("12")')) === false && (await a.run('gcashSavePin("12a4")')) === false && (await a.run('gcashSavePin("12345")')) === false, 'only exactly 4 digits are accepted as a PIN');
  ok((await a.run('gcashSavePin("4821")')) === true && a.run('gcashPinSet()') === true, 'a 4-digit PIN saves');
  const saved = a.store.pb_gcash_pin;
  ok(!saved.includes('4821') && /"h":"[0-9a-f]{64}"/.test(saved) && /"s":"/.test(saved), 'only a salted hash is stored, never the digits');
  const b = sandbox(false, a.store);
  ok((await b.run('gcashCheckPin("4821")')) === true, 'a PIN set with crypto.subtle still works on a plain-http page');
  ok((await b.run('gcashCheckPin("0000")')) === false, 'a wrong PIN is refused');
  const c = sandbox(false);
  await c.run('gcashSavePin("7777")');
  const d = sandbox(true, c.store);
  ok((await d.run('gcashCheckPin("7777")')) === true, 'a PIN set on a plain-http page works where crypto.subtle exists');
  const e1 = sandbox(true), e2 = sandbox(true);
  await e1.run('gcashSavePin("1111")'); await e2.run('gcashSavePin("1111")');
  ok(JSON.parse(e1.store.pb_gcash_pin).h !== JSON.parse(e2.store.pb_gcash_pin).h, 'the same PIN on two devices gives a different hash (random salt)');
}

// 3. lock-out after wrong PINs, kept across a reload, cleared by the right PIN
{
  const a = sandbox(true);
  await a.run('gcashSavePin("2468")');
  for (let i = 0; i < 4; i++) await a.run('gcashCheckPin("0000")');
  ok(a.run('gcashPinWaitMs()') === 0, '4 wrong PINs do not lock yet');
  ok((await a.run('gcashCheckPin("0000")')) === false && a.run('gcashPinWaitMs()') > 25000, 'the 5th wrong PIN locks the pad for about 30 s');
  ok((await a.run('gcashCheckPin("2468")')) === null, 'while locked even the right PIN is not tried');
  const reloaded = sandbox(true, a.store);
  ok(reloaded.run('gcashPinWaitMs()') > 25000 && (await reloaded.run('gcashCheckPin("2468")')) === null, 'a page reload does not clear the lock-out');
  reloaded.store.pb_gcash_fail = JSON.stringify({ n: 0, r: 1, until: Date.now() - 1 });
  ok((await reloaded.run('gcashCheckPin("2468")')) === true && !reloaded.store.pb_gcash_fail, 'after the wait the right PIN works and clears the counters');
  const w = sandbox(true); await w.run('gcashSavePin("2468")');
  w.store.pb_gcash_fail = JSON.stringify({ n: 4, r: 3, until: 0 });
  await w.run('gcashCheckPin("0000")');
  const wait = w.run('gcashPinWaitMs()');
  ok(wait > 235000 && wait <= 240000, 'each new lock-out is longer (30 s, 1, 2, 4 min ... max 10 min): got ' + wait);
  w.store.pb_gcash_fail = JSON.stringify({ n: 4, r: 9, until: 0 });
  await w.run('gcashCheckPin("0000")');
  ok(w.run('gcashPinWaitMs()') <= 600000, 'a lock-out never lasts more than 10 minutes');
}

// 4. the QR picture and the name
{
  const a = sandbox(true);
  ok(a.run('gcashQr()') === '', 'no QR saved yet');
  ok(a.run('gcashSetQr("javascript:alert(1)")') === false && a.run('gcashSetQr("data:text/html;base64,AAAA")') === false && a.run('gcashQr()') === '', 'only a png / jpeg / webp picture is accepted as the QR');
  ok(a.run('gcashSetQr("data:image/png;base64,iVBORw0KGgo=")') === true && a.run('gcashQr()') === 'data:image/png;base64,iVBORw0KGgo=', 'a picture saves and comes back');
  a.store.pb_gcash_qr = 'data:image/png;base64,AAAA" onerror="alert(1)';
  ok(a.run('gcashQr()') === '', 'a tampered saved QR reads as no QR (it is shown in an img tag)');
  ok(a.run('gcashSetName("  Maria <b>Santos</b> ")') === 'Maria bSantos/b', 'the name loses angle brackets and edge spaces');
  ok(a.run('gcashSetName("x".repeat(80))').length === 40, 'the name is cut at 40 characters');
  ok(a.run('gcashSetName("")') === '' && a.run('gcashName()') === '', 'an empty name clears it');
}

// 5. the cashier's list
{
  const a = sandbox(true);
  ok(a.run('gcashLogAdd({ amount: 0 })') === null && a.run('gcashLogAdd({ amount: -5 })') === null && a.run('gcashLog().length') === 0, 'zero and negative amounts are not logged');
  a.run('gcashLogAdd({ amount: 100, label: "Coloured", tier: "photo", at: 1000 })');
  a.run('gcashLogAdd({ amount: 50.9, label: "Thermal <b>", tier: "weird", at: 500 })');
  const s = a.run('gcashLogStats()');
  ok(s.count === 2 && s.total === 150 && s.since === 500, 'count 2, total ₱150, since the oldest (amounts are whole pesos)');
  ok(a.run('gcashLog()[1].tier') === 'all' && a.run('gcashLog()[1].label') === 'Thermal b', 'an unknown tier becomes "all" and the label is cleaned');
  for (let i = 0; i < 520; i++) a.run('gcashLogAdd({ amount: 20 })');
  ok(a.run('gcashLog().length') === 500, 'the list keeps the latest 500');
  a.run('gcashLogClear()');
  ok(a.run('gcashLogStats().count') === 0, 'start the count again empties the list');
}

// 6. remove everything (forgot the PIN)
{
  const a = sandbox(true);
  a.run('gcashSetQr("data:image/png;base64,iVBORw0KGgo="); gcashSetName("Maria")'); await a.run('gcashSavePin("1357")');
  ok(a.run('gcashMissing()') === '', 'QR + PIN saved: nothing missing');
  a.run('gcashLogAdd({ amount: 100 })');
  a.run('gcashRemoveAll()');
  ok(a.run('gcashQr()') === '' && a.run('gcashName()') === '' && a.run('gcashPinSet()') === false && a.run('gcashMissing()') === 'qr', 'remove clears the QR, the name and the PIN');
  ok(a.run('gcashLog().length') === 1, 'but keeps the list of confirmed payments');
  a.run('gcashSetQr("data:image/png;base64,iVBORw0KGgo=")');
  ok(a.run('gcashMissing()') === 'pin', 'a QR without a PIN is reported as missing the PIN');
}

if (fails) { console.error('\n' + fails + ' check(s) failed.'); process.exit(1); }
console.log('\nOK: own GCash QR + cashier PIN logic.');
