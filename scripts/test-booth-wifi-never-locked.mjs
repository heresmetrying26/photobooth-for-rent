// The booth Wi-Fi switch is never greyed out for good, and the app sets up Windows Firewall by itself:
//  1. crashes only stop auto-start; a lock saved by an older version is removed
//  2. no Wi-Fi adapter / "adapter can't host" no longer disable the switch (it is looked at again when tapped)
//  3. firewall: key per version + laptop, "needs fix" decision, asking limits, a "No" is asked again
//  4. wiring: no Fix Firewall button in Setup > Share, start-up check, check before the booth Wi-Fi starts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
let passed = 0;
let failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('PASS:', name); }
  catch (e) { failed++; console.error('FAIL:', name, '\n  ', e && e.stack ? e.stack : e); }
}

const hs = await import('../desktop/lib/hotspot.mjs');

await check('a crash counts and stops auto-start, but never locks anything', () => {
  const c = { auto: true, autoRecycle: true, crashes: 0 };
  assert.equal(hs.noteStartCrash(c), 1);
  assert.equal(c.auto, false);
  assert.equal(c.autoRecycle, false);
  assert.equal(hs.noteStartCrash(c), 2);
  assert.equal(hs.noteStartCrash(c), 3);
  assert.equal(c.unsafe, undefined, 'no lock flag is ever set any more');
  assert.match(hs.crashMessage(1), /try again with the switch/);
  assert.match(hs.crashMessage(2), /twice/);
  assert.match(hs.crashMessage(2), /try again with the switch/);
  assert.doesNotMatch(hs.crashMessage(2), /switched off on this laptop/, 'the old permanent-lock wording is gone');
});

await check('a lock saved by an older version is removed and the counters start fresh', () => {
  const c = { unsafe: true, unsafeSig: 'abc123', crashes: 2, auto: false, ssid: 'x', pass: 'y' };
  assert.equal(hs.dropLegacyLock(c), true);
  assert.equal(c.unsafe, false);
  assert.equal(c.unsafeSig, '');
  assert.equal(c.crashes, 0);
  assert.equal(c.ssid, 'x', 'name and password kept');
  assert.equal(hs.dropLegacyLock(c), false, 'nothing to remove the second time');
  assert.equal(hs.dropLegacyLock({ crashes: 1 }), false, 'a plain crash count is not a lock');
});

await check('real start-up: an old lock plus another crash still leaves the switch usable', async () => {
  if (process.platform !== 'win32') return;   // the booth Wi-Fi guard is Windows only
  const { mkdtempSync, writeFileSync, rmSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'pb4u-hs-test-'));
  try {
    const cfg = { unsafe: true, unsafeSig: 'old', crashes: 2, auto: true, autoRecycle: true, ssid: 'x', pass: 'y' };
    writeFileSync(join(dir, 'hotspot-starting'), String(Date.now()));   // the last start never finished
    hs.initHotspot({ get: () => cfg, save() { }, logger() { }, dir, onChange() { }, skipAuto: true, version: '9.9.9' });
    assert.equal(cfg.unsafe, false, 'the old lock is gone');
    assert.equal(cfg.unsafeSig, '');
    assert.equal(cfg.crashes, 1, 'only the crash that just happened is counted');
    assert.equal(cfg.auto, false, 'it no longer starts by itself');
    assert.equal(existsSync(join(dir, 'hotspot-starting')), false, 'the marker was used up');
    const info = hs.hotspotInfo();
    assert.equal(info.driverUnsupported, false);
    assert.equal(cfg.ssid, 'x');
    // Let the driver check finish: whatever it finds, the info never says "unsupported".
    await new Promise((r) => setTimeout(r, 9000));
    assert.equal(hs.hotspotInfo().driverUnsupported, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

await check('the info the page gets never greys the switch out', () => {
  const info = hs.hotspotInfo();
  assert.equal(info.driverUnsupported, false);
  assert.ok(info.firewall && typeof info.firewall.state === 'string', 'firewall status is part of the info');
});

await check('firewall key is per app version and per laptop copy of the app', () => {
  assert.equal(hs.firewallKey('1.1.146', 'C:\\Program Files\\photobooth4u\\photobooth4u.exe'), '1.1.146|c:\\program files\\photobooth4u\\photobooth4u.exe');
  assert.notEqual(hs.firewallKey('1.1.146', 'C:\\a.exe'), hs.firewallKey('1.1.147', 'C:\\a.exe'), 'a new version checks again');
  assert.notEqual(hs.firewallKey('1.1.146', 'C:\\a.exe'), hs.firewallKey('1.1.146', 'D:\\a.exe'), 'another install path checks again');
});

await check('firewall needs a fix only when something blocks phones', () => {
  assert.equal(hs.firewallNeedsFix(null), false, 'a check that could not run never asks');
  assert.equal(hs.firewallNeedsFix({ blocks: 0, missing: [], blockAll: [] }), false);
  assert.equal(hs.firewallNeedsFix({ blocks: 1, missing: [], blockAll: [] }), true, 'a Block rule beats every Allow rule');
  assert.equal(hs.firewallNeedsFix({ blocks: 0, missing: ['photobooth4u local booth'], blockAll: [] }), true);
  assert.equal(hs.firewallNeedsFix({ blocks: 0, missing: [], blockAll: ['Public'] }), true);
});

await check('at start-up the app stops asking after three tries for one version; the switch always may', () => {
  const key = hs.firewallKey('1.1.146', 'C:\\a.exe');
  assert.equal(hs.firewallMayPrompt({}, key, 'start-up'), true);
  assert.equal(hs.firewallMayPrompt({ fwTries: 2, fwTriesKey: key }, key, 'start-up'), true);
  assert.equal(hs.firewallMayPrompt({ fwTries: 3, fwTriesKey: key }, key, 'start-up'), false, 'no nagging at every start');
  assert.equal(hs.firewallMayPrompt({ fwTries: 9, fwTriesKey: key }, key, 'booth-wifi'), true, 'turning the booth Wi-Fi on always retries');
  assert.equal(hs.firewallMayPrompt({ fwTries: 3, fwTriesKey: 'older|key' }, key, 'start-up'), true, 'a new version starts counting again');
});

await check('a laptop that passed the check is trusted for a week, for that version and copy only', () => {
  const key = hs.firewallKey('1.1.146', 'C:\\a.exe');
  const c = {};
  assert.equal(hs.firewallTrusted(c, key, 1000), false, 'never checked');
  hs.trustFirewall(c, key, 1000);
  assert.equal(c.fwTries, 0);
  assert.equal(hs.firewallTrusted(c, key, 1000 + 6 * 24 * 3600 * 1000), true, 'still trusted after 6 days');
  assert.equal(hs.firewallTrusted(c, key, 1000 + 8 * 24 * 3600 * 1000), false, 'checked again after a week');
  assert.equal(hs.firewallTrusted(c, hs.firewallKey('1.1.147', 'C:\\a.exe'), 2000), false, 'a new version is checked again');
});

await check('the "asked but not answered" count starts again for a new version (it must not inherit the old count)', () => {
  const k1 = hs.firewallKey('1.1.146', 'C:\\a.exe');
  const k2 = hs.firewallKey('1.1.147', 'C:\\a.exe');
  const c = {};
  assert.equal(hs.noteFirewallTry(c, k1), 1);
  assert.equal(hs.noteFirewallTry(c, k1), 2);
  assert.equal(hs.noteFirewallTry(c, k1), 3);
  assert.equal(hs.firewallMayPrompt(c, k1, 'start-up'), false);
  assert.equal(hs.noteFirewallTry(c, k2), 1, 'new version: counting from 1, not 4');
  assert.equal(hs.firewallMayPrompt(c, k2, 'start-up'), true);
  hs.trustFirewall(c, k2, 5000);
  assert.equal(c.fwTries, 0, 'a good result clears the count');
});

await check('the firewall check script is read-only and the fix script still repairs', () => {
  const src = read('desktop', 'lib', 'hotspot.mjs');
  const probe = /const FW_PROBE_PS = String\.raw`([\s\S]*?)\n`;/.exec(src);
  assert.ok(probe, 'probe script exists');
  assert.doesNotMatch(probe[1], /Remove-NetFirewallRule|netsh advfirewall firewall (add|delete)|Set-NetFirewallProfile|Set-ItemProperty/, 'the check changes nothing');
  assert.match(probe[1], /Get-NetFirewallApplicationFilter/);
  assert.match(probe[1], /AllowInboundRules/);
  assert.doesNotMatch(probe[1], /\$\{|`/, 'nothing in the script that a JS template would swallow');
  assert.match(src, /const FIX_FIREWALL_PS = String\.raw`/);
});

await check('Setup > Share: no Fix Firewall button, the status line is fed by the app', () => {
  const page = read('protected', 'src', 'booth.src.html');
  assert.doesNotMatch(page, /id="deskHotspotFw"/);
  assert.doesNotMatch(page, /api\.hotspotFixFirewall/);
  assert.match(page, /function renderFirewall\(i\)/);
  assert.match(page, /renderFirewall\(i\);/);
  assert.match(page, /id="deskHotspotFwHint"/);
  assert.doesNotMatch(page, /Click <b>Fix Firewall<\/b> below/, 'the guide no longer tells people to press a button that is gone');
  assert.match(page, /sets up Windows Firewall by itself/);
  assert.match(page, /id="stationDeskFwBtn"/, 'the Print Station screen keeps its own button');
});

await check('app wiring: start-up check, check before the booth Wi-Fi starts, version passed in', () => {
  const main = read('desktop', 'main.mjs');
  assert.match(main, /hotspotResume, ensureFirewall \} from '\.\/lib\/hotspot\.mjs'/);
  assert.match(main, /version: VERSION,/);
  assert.match(main, /if \(!isOnlineMode\(\)(?: && !IS_WIN_STORE)?\) ensureFirewall\(\{ reason: 'start-up' \}\)/);   // the Store build skips it (it cannot change the firewall)
  const hot = read('desktop', 'lib', 'hotspot.mjs');
  const start = /export async function hotspotStart\(\{ ask = false \} = \{\}\) \{[\s\S]*?\n\}\n/.exec(hot);
  assert.ok(start, 'hotspotStart found');
  const iFw = start[0].indexOf("await ensureFirewall({ reason: 'booth-wifi' })");
  const iMark = start[0].indexOf('markStart();');
  assert.ok(iFw > 0 && iMark > iFw, 'the firewall comes first, before the start is marked and attempted');
  assert.doesNotMatch(hot, /driverUnsupported = true/, 'nothing sets the old sticky grey-out flag');
  assert.doesNotMatch(hot, /CRASH_LOCK/);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
console.log('OK');
process.exit(0);   // initHotspot keeps a keep-alive timer running
