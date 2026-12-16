// iPad: the saved Wi-Fi printer's address is on another Wi-Fi than the iPad (client 2026-12-16: Epson L8050 kept at its own Wi-Fi
// Direct address 192.168.223.1 while the iPad was on the venue router 192.168.254.x). Before a print, and after one that never reached
// the printer, the booth page looks for the same printer on the iPad's Wi-Fi, uses and saves that address, and never sends twice.
// Runs the real page functions (protected/src/booth.src.html) with a stand-in iPad app.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
function cut(from, to) {
  const a = src.indexOf(from), b = src.indexOf(to, a + 1);
  assert.ok(a > 0 && b > a, 'found in booth.src.html: ' + from.trim());
  return src.slice(a, b);
}
const jns = src.match(/function wifiJobNeverSent\(e\) \{[^\n]*\}/)[0];
const pageFns = jns + '\n' +
  cut('      function ipSubnet24(ip) {', '      // Add-by-address check.') +
  cut('      function isEpsonL8050(p) {', '      function isEpsonL3210(p) {') +
  cut('      function wifiNotReachedHint(p, e) {', '      // Pack pages') +
  cut('      async function printViaWifi(', '      // iPad: receipt data sent to an inkjet');

const PIA = { ip: '192.168.223.1', name: 'EPSON L8050 Series', escpr: true, lpd: true, ipp: false, raw: false, epsonModel: 'L8050' };
const ROUTER_L8050 = { ip: '192.168.254.37', name: 'EPSON L8050 Series', ipp: true, escpr: true, lpd: true, raw: false, epsonModel: 'L8050', qualities: ['high'], mediaTypes: ['photographic-glossy'] };
const timedOut = (ip) => 'Could not reach printer at ' + ip + ' on port 9100: Connection timed out.';

// rawOk(ip, env): true when a print to that address works, otherwise the error text the iPad app would give.
function stage({ ios = true, me = '192.168.254.120', saved = PIA, list = [PIA], scanAdds = [], scannable = true, printersAt = [], rawOk } = {}) {
  const env = { me, now: 1e12, toasts: [], scans: 0, sent: [], store: {}, list: list.map(x => Object.assign({}, x)), scanning: false };
  const p = Object.assign({}, saved);
  const otherSize = Object.assign({}, saved);        // the same printer stored for another paper size (a separate object)
  const wifiSizeMap = { '4R': p, 'strip:4R': p, 'A4': otherSize };
  const reach = rawOk || ((ip) => (printersAt.includes(ip) && ip.split('.').slice(0, 3).join('.') === env.me.split('.').slice(0, 3).join('.')) ? true : timedOut(ip));
  const params = {
    IOS_APP: ios,
    deviceWifiIpNow: () => env.me,
    wifiNetAvailable: () => true,
    iosCanScanPrinters: () => scannable,
    wifiList: () => ({ printers: env.list, scanning: env.scanning }),
    wifiScan: () => { env.scans++; env.scanning = true; setTimeout(() => { env.list.push(...scanAdds.map(x => Object.assign({}, x))); env.scanning = false; }, 40); },
    showToast: (m) => env.toasts.push(String(m)),
    wifiSizeMap, wifiDefault: p, wifiPrinter: p,
    WIFI_SIZE_MAP_KEY: 'pb_wifi_size_map', WIFI_PRINTER_KEY: 'pb_wifi_printer', wifiOptsMap: {}, WIFI_OPTS_MAP_KEY: 'pb_wifi_opts',
    localStorage: { getItem: k => (k in env.store ? env.store[k] : null), setItem: (k, v) => { env.store[k] = String(v); } },
    wifiRenderList: () => { }, refreshPrintUI: () => { },
    window: {}, document: {},
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    Date: { now: () => env.now },
    printViaWifiRaw: async (all, paper, printer) => { env.sent.push(printer.ip); const r = reach(printer.ip, env); if (r !== true) throw new Error(r); },
    printOkMark: () => { }, pdiagSend: () => { }, wifiOpts: () => ({})
  };
  const names = Object.keys(params);
  const fns = new Function(...names, pageFns + '\n; return { printViaWifi, wifiFollowOnThisWifi, wifiNotReachedHint };')(...names.map(k => params[k]));
  const print = async () => { try { await fns.printViaWifi([{}], { w: 101.6, h: 152.4, name: '4R' }, p, {}); return null; } catch (e) { return e; } };
  return Object.assign(env, fns, { p, otherSize, wifiSizeMap, print, params });
}

let fails = 0;
async function check(name, fn) { try { await fn(); console.log('PASS: ' + name); } catch (e) { fails++; console.log('FAIL: ' + name + '\n  ' + (e && e.stack || e)); } }

await check('Pia: L8050 saved at Wi-Fi Direct, iPad on the router, printer also on the router: found before the print, prints once there', async () => {
  const s = stage({ scanAdds: [ROUTER_L8050], printersAt: ['192.168.254.37'] });
  const err = await s.print();
  assert.equal(err, null, err && err.message);
  assert.deepEqual(s.sent, ['192.168.254.37'], 'one send, to the router address (no wasted 192.168.223.1 timeout)');
  assert.equal(s.scans, 1);
  assert.equal(s.p.ip, '192.168.254.37');
  assert.equal(s.p.ipp, true, 'takes what the printer answers with on the router');
  assert.equal(s.otherSize.ip, '192.168.254.37', 'every saved paper size moves with it');
  assert.ok(s.store.pb_wifi_size_map.includes('192.168.254.37') && !s.store.pb_wifi_size_map.includes('192.168.223.1'), 'saved for the next prints');
  assert.ok(JSON.parse(s.store.pb_wifi_printer).ip === '192.168.254.37');
  assert.ok(s.toasts.some(t => /Looking for EPSON L8050 Series/.test(t)), 'says it is looking');
  assert.ok(s.toasts.some(t => /Found EPSON L8050 Series on this Wi-Fi \(192\.168\.254\.37\)/.test(t)), 'says where it found it');
  // Next print: already on the iPad's Wi-Fi, no search.
  s.now += 600000;
  assert.equal(await s.print(), null);
  assert.equal(s.scans, 1, 'no second search');
});

await check('printer only on its own Wi-Fi Direct (not on the router): one search, one try, plain message with what to do', async () => {
  const s = stage({ scanAdds: [{ ip: '192.168.254.60', name: 'Canon G4010 series', ipp: true }] });
  const err = await s.print();
  assert.ok(err, 'fails');
  assert.deepEqual(s.sent, ['192.168.223.1'], 'tried the saved address once');
  assert.equal(s.scans, 1, 'searched once (not again after the failed send)');
  assert.equal(s.p.ip, '192.168.223.1', 'a different model on the router is never taken');
  assert.ok(/different Wi-Fi \(192\.168\.254\.120\) from the printer \(192\.168\.223\.1\)/.test(err.message), err.message);
  assert.ok(/looked for the printer on this Wi-Fi and did not find it/.test(err.message), err.message);
  assert.ok(/WPS/.test(err.message) && /DIRECT-/.test(err.message), err.message);
  assert.ok(err.message.endsWith('(' + timedOut('192.168.223.1') + ')'), 'original error kept in brackets');
});

await check('printer joined the router after a failed try: the next print (a minute later) finds it', async () => {
  const s = stage({ printersAt: ['192.168.254.37'] });
  assert.ok(await s.print(), 'first print fails: not on the router yet');
  s.now += 60000;
  s.list.push(Object.assign({}, ROUTER_L8050));      // what the next scan will see
  const err = await s.print();
  assert.equal(err, null, err && err.message);
  assert.equal(s.p.ip, '192.168.254.37');
  assert.deepEqual(s.sent, ['192.168.223.1', '192.168.254.37']);
});

await check('same router, the printer got a new address: found after the print never arrived, sent once more', async () => {
  const old = Object.assign({}, ROUTER_L8050, { ip: '192.168.254.20' });
  const s = stage({ saved: old, list: [old], scanAdds: [ROUTER_L8050], printersAt: ['192.168.254.37'] });
  const err = await s.print();
  assert.equal(err, null, err && err.message);
  assert.deepEqual(s.sent, ['192.168.254.20', '192.168.254.37'], 'no search before (same Wi-Fi), one resend after');
  assert.equal(s.scans, 1);
  assert.equal(s.p.ip, '192.168.254.37');
});

await check('a photo that started to go out is never sent again', async () => {
  const old = Object.assign({}, ROUTER_L8050, { ip: '192.168.254.20' });
  const s = stage({ saved: old, list: [old], scanAdds: [ROUTER_L8050], rawOk: () => 'Printer at 192.168.254.20 stopped answering while receiving LPD photo (Timed out sending print data.)' });
  const err = await s.print();
  assert.ok(err && /stopped answering/.test(err.message));
  assert.deepEqual(s.sent, ['192.168.254.20']);
  assert.equal(s.scans, 0, 'no search');
  assert.equal(s.p.ip, '192.168.254.20');
});

await check('two L8050s on the router: does not guess', async () => {
  const s = stage({ scanAdds: [ROUTER_L8050, Object.assign({}, ROUTER_L8050, { ip: '192.168.254.38' })], printersAt: ['192.168.254.37', '192.168.254.38'] });
  const err = await s.print();
  assert.ok(err);
  assert.equal(s.p.ip, '192.168.223.1');
  assert.ok(s.toasts.some(t => /More than one EPSON L8050 Series/.test(t)));
});

await check('a placeholder Wi-Fi Direct name becomes the real name; the app’s own Epson mode keeps its print mode', async () => {
  const wd = { ip: '192.168.223.1', name: 'Epson Wi-Fi Direct (192.168.223.1)', escpr: true, lpd: true, epsonModel: 'L8050', epsonLForced: true };
  const s = stage({ saved: wd, list: [wd], scanAdds: [ROUTER_L8050], printersAt: ['192.168.254.37'] });
  assert.equal(await s.print(), null);
  assert.equal(s.p.name, 'EPSON L8050 Series');
  assert.equal(s.p.ipp, undefined, 'Epson mode picked by hand: only the address and name change');
  assert.equal(s.p.escpr, true);
});

await check('routed setup (prints work across two networks): no search before every print', async () => {
  const lan = { ip: '192.168.1.50', name: 'EPSON L8050 Series', ipp: true, escpr: true, epsonModel: 'L8050' };
  const s = stage({ me: '10.0.0.5', saved: lan, list: [lan], rawOk: () => true });
  assert.equal(await s.print(), null);
  assert.equal(s.scans, 1, 'first print: looked once');
  s.now += 600000;
  assert.equal(await s.print(), null);
  assert.equal(s.scans, 1, 'after a print worked from this Wi-Fi: no more searches');
});

await check('left alone: Android, USB, AirPrint, receipt printers, unknown iPad address, app without Find Wi-Fi printers', async () => {
  for (const [o, why] of [
    [{ ios: false }, 'Android'],
    [{ saved: { ip: 'usb:1', name: 'EPSON L8050 Series', usb: true, escpr: true } }, 'USB'],
    [{ saved: { ip: 'ios:airprint', name: 'AirPrint', dialog: true } }, 'AirPrint'],
    [{ saved: { ip: '192.168.223.1', name: 'Receipt (192.168.223.1)', raw: true } }, 'receipt'],
    [{ me: '' }, 'iPad address unknown'],
    [{ scannable: false }, 'app before Find Wi-Fi printers']
  ]) {
    const s = stage(Object.assign({ scanAdds: [ROUTER_L8050], printersAt: ['192.168.254.37'] }, o));
    await s.print();
    assert.equal(s.scans, 0, why + ': no search');
    assert.notEqual(s.p.ip, '192.168.254.37', why + ': not moved');
  }
});

await check('Setup list: two rows with one name show their address; a row on another Wi-Fi says so', () => {
  const row = cut("          var connTag = (p.name && p.name.indexOf('(USB)')", '          b.addEventListener(');
  assert.ok(row.includes("netTag += ' · ' + h"), 'address on same-name rows');
  assert.ok(row.includes("netTag += ' · other Wi-Fi'"), 'other Wi-Fi tag');
  assert.ok(row.includes("b.textContent = (sel ? '✓ ' : '') + p.name + connTag + netTag + tag;"));
});

if (fails) { console.log(fails + ' FAILED'); process.exit(1); }
console.log('OK');
