// The attendant's phone page must reach pay-phone.mjs through the REAL share server, with the iPad-sharing handler (lan.mjs)
// in front of it as the app sets it up. In Desktop 1.1.175-1.1.178 lan.mjs took every /pay/ path (it forwards the website's
// payment pages to the iPad) and answered the phone with {"error":"locked"} on any Wi-Fi, even with iPad sharing off.
//   node desktop/test/test-pay-phone-route.mjs
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as P from '../lib/photos.mjs';
import { createLanHandler } from '../lib/lan.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'pb-payroute-'));
P.initPhotos({ root: join(tmp, 'photos'), dataDir: tmp, makeThumb: null });
const lanState = { on: false, pin: '123456' };
const webSeen = [];
P.setLanHandler(createLanHandler({
  state: () => lanState,
  boothPage: () => '<html></html>',
  handleWeb: async (r) => { webSeen.push(r && r.url); return { status: 200, headers: { 'content-type': 'text/plain' }, body: 'website page' }; },
  setGuestView: () => ''
}));
// 1234 = cashier PIN, 4321 = the owner's Lock booth PIN (reprints, Desktop 1.1.179: the phone showed "locked" there too).
P.setPayPhoneHandler(async (p) => (p.do === 'unlock' ? (p.pin === '4321' ? { ok: true, role: 'owner' } : p.pin === '1234' ? { ok: true } : { ok: false, error: 'Wrong PIN. Try again.' }) : { ok: false }));
P.payPhoneStateSet({ reprint: { on: true, slug: 'Event' } });
const port = await P.startShareServer();
assert(port, 'the share server started');
const base = 'http://127.0.0.1:' + port;
const info = P.payPhoneInfoNow();
const path = info.url ? new URL(info.url).pathname : null;

try {
  assert(path && /^\/pay\/[A-Za-z0-9]+$/.test(path), 'Setup QR points at /pay/<token>: ' + info.url);
  for (const ipadOn of [false, true]) {
    lanState.on = ipadOn;
    const tag = ' (iPad sharing ' + (ipadOn ? 'on' : 'off') + ')';
    let r = await fetch(base + path);
    assert.equal(r.status, 200, 'phone page opens' + tag);
    assert((await r.text()).includes('cashier PIN'), 'it is the PIN page, not "locked"' + tag);
    r = await fetch(base + path + '/state');
    assert.equal(r.status, 401, 'state still needs the PIN' + tag);
    assert.equal((await r.json()).locked, true);
    r = await fetch(base + path + '/act', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ do: 'unlock', pin: '1234' }) });
    const j = await r.json();
    assert.equal(j.ok, true, 'PIN unlock reaches the booth' + tag);
    r = await fetch(base + path + '/state', { headers: { 'x-pay-key': j.key } });
    assert.equal(r.status, 200, 'unlocked phone gets the state' + tag);
    r = await fetch(base + path + '/act', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ do: 'unlock', pin: '4321' }) });
    const o = await r.json();
    assert.equal(o.role, 'owner', 'Lock booth PIN signs in as owner' + tag);
    r = await fetch(base + path + '/reprints', { headers: { 'x-pay-key': o.key } });
    assert.equal(r.status, 200, 'owner phone gets the Reprints list' + tag);
    r = await fetch(base + path + '/thumb?n=a.jpg&k=' + o.key);
    assert.notEqual(r.status, 401, 'photo thumbnails reach the phone page, not iPad sharing' + tag);
    r = await fetch(base + path + '/job?id=x', { headers: { 'x-pay-key': o.key } });
    assert.notEqual(r.status, 401, 'print status reaches the phone page' + tag);
  }
  // Other /pay/ paths still belong to iPad sharing (the website's payment pages for the iPad), unchanged.
  lanState.on = false;
  let r = await fetch(base + '/pay/qr.js');
  assert.equal(r.status, 401, 'website /pay/ files still go to iPad sharing (locked while off)');
  r = await fetch(base + '/pay/WrongToken12345');
  assert.equal(r.status, 401, 'a guessed phone address is not the phone page');
  console.log('OK: attendant phone page opens through the real share server, with iPad sharing on or off; other /pay/ paths unchanged');
} finally {
  try { P.stopShareServer(); } catch { /* ignore */ }
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(0);
