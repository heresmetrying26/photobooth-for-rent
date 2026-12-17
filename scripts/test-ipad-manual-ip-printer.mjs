// iPad: a printer typed in by IP (Print settings, Manual IP & troubleshooting) must not start life as a receipt printer,
// an open IPP port (631) means a photo printer, and ESC/P-R / LPD photo data must not be cut off after 30 s while an
// Epson L8050 is busy (head cleaning / ink charge). Static checks on the Swift and booth sources.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const vc = readFileSync(new URL('../ios/photobooth4u/ViewController.swift', import.meta.url), 'utf8');
const lpd = readFileSync(new URL('../ios/photobooth4u/EscprLpdPrint.swift', import.meta.url), 'utf8');
const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
let fails = 0;
function check(name, fn) { try { fn(); console.log('PASS: ' + name); } catch (e) { fails++; console.log('FAIL: ' + name + '\n  ' + e.message); } }

const addFn = vc.slice(vc.indexOf('private func addTcpPrinterByIp'), vc.indexOf('private func forgetTcpPrinter'));
check('manual IP entry starts as "Wi-Fi printer (IP)" with probing, not "Receipt (IP)"', () => {
  assert.ok(addFn.includes('"Wi-Fi printer (\\(trimmed))"'), 'placeholder name');
  assert.ok(addFn.includes('setNetProbing(trimmed, true)'), 'probing on while checked');
  assert.ok(!addFn.includes('"probing"'), 'probing is never saved with the printer (a closed app must not leave it stuck)');
  assert.ok(vc.includes('private var netProbingIps = Set<String>()'), 'kept in memory only');
  assert.ok(/c\["probing"\] = true/.test(vc), 'list JSON marks printers being checked');
  assert.ok(!addFn.includes('"Receipt (\\(trimmed))"'), 'no Receipt placeholder');
});
const probeFn = vc.slice(vc.indexOf('private func probeNetworkPrinter'), vc.indexOf('private func applyIppCaps'));
check('IPP probe retries a sleeping printer and an open 631 is never dropped', () => {
  assert.ok(/IppNet\.reach\(ip: host, port: 631, tries: 3\)/.test(probeFn), 'reach with 3 tries');
  assert.ok(probeFn.includes('ports.lpdPort > 0 || ports.rawPort > 0 || ports.ippPort > 0'), '631-only goes to classification');
  assert.ok(probeFn.includes('self.setNetProbing(ipPort, false)'), 'probing cleared when nothing answers');
});
const applyFn = vc.slice(vc.indexOf('private func applyEscprOrRawProbe'), vc.indexOf('private func ippTarget'));
check('classification: IPP port means photo printer; Epson TM stays receipt; Wi-Fi Direct LPD kept', () => {
  assert.ok(applyFn.includes('let ippPortOpen = ports.ippPort > 0'));
  assert.ok(applyFn.includes('isEpsonReceipt'));
  assert.ok(applyFn.includes('let ippOnly = !escprNet && ippPortOpen && !isEpsonReceipt'));
  assert.ok(applyFn.includes('"Epson Wi-Fi Direct (\\(host))"'), 'Wi-Fi Direct 192.168.223.1 name kept');
  assert.ok(applyFn.includes('(lpdOnly && model.isEmpty && vendorHint.isEmpty)'), 'LPD-only unknown still ESC/P-R');
  assert.ok(applyFn.includes('(isEpson && (ippPortOpen || lpdOnly))'), 'Epson with 9100 + 515 but no IPP stays as before (TM receipt printers, Wi-Fi Direct)');
  assert.ok(applyFn.includes('setNetProbing(ipPort, false)'));
  const ippFn = vc.slice(vc.indexOf('private func applyIppCaps'), vc.indexOf('private func applyEscprOrRawProbe'));
  assert.ok(ippFn.includes('setNetProbing(ipPort, false)'));
});
check('ESC/P-R data over 9100 and LPD 515 waits up to 300 s per piece, with a plain hint', () => {
  assert.ok(lpd.includes('static let dataStallTimeout: TimeInterval = 300.0'));
  assert.ok(lpd.includes('try conn.sendBytes(buf, count: len, timeout: EscprNet.dataStallTimeout)'));
  assert.ok(lpd.includes('try conn.send(slice, timeout: EscprNet.dataStallTimeout)'));
  assert.ok(!/conn\.send\(slice, timeout: 30\.0\)/.test(lpd), 'old 30 s slice timeout gone');
  assert.ok((lpd.match(/EscprNet\.stallHint|\\\(EscprNet\.stallHint\)/g) || []).length >= 3, 'hint on failures');
});
check('LPD data header waits 120 s; booth waits 6 min on iPad only (Android unchanged)', () => {
  assert.ok(lpd.includes('try conn.send(dfHdr, timeout: 120.0)'));
  assert.ok(src.includes('var ESCPR_NET_WAIT_MS = IOS_APP ? 360000 : 0;'));
  assert.equal((src.match(/Math\.max\(pack(E)?\.ms, ESCPR_NET_WAIT_MS\)/g) || []).length, 2);
});
check('booth list shows "Checking…" while the iPad probes, and keeps refreshing for ~30 s', () => {
  assert.ok(src.includes("(p.probing && !p.usb) ? ' · Checking…'"));
  assert.ok(src.includes('[1500, 3500, 6500, 9500, 14000, 20000, 28000]'));
});
check('iPad keeps sending a Wi-Fi photo when the app is left for a moment (background task)', () => {
  for (const fn of ['sendIppPrint', 'sendEscprPrint']) {
    const body = vc.slice(vc.indexOf('private func ' + fn), vc.indexOf('private func ' + fn) + 900);
    assert.ok(/PBBackgroundTask\(name: "pb4u-(ipp|escpr)-print"\)/.test(body), fn + ' starts a background task');
    assert.ok(body.includes('defer { bg.end() }'), fn + ' ends it');
  }
});
check('ready check flags a printer stuck "busy" while the booth is not printing; Epson mode asks to keep the app open', () => {
  assert.ok(src.includes("res.snmpState === 'printing' && !(res.snmpFaults && res.snmpFaults.length) && !printing"));
  assert.ok(src.includes('function escprStayInAppHint()'));
  assert.equal((src.match(/escprStayInAppHint\(\);/g) || []).length, 2);
});
check('iPad Wi-Fi Epson prints through AirPrint first (adoptAirPrint), own modes stay as fallback', () => {
  assert.ok(vc.includes('userContent.add(self, name: "pbAdoptAirPrint")'));
  assert.ok(vc.includes('adoptAirPrint: function(ip, name)'));
  assert.ok(vc.includes('message.name == "pbAdoptAirPrint"'));
  assert.ok(vc.includes('URL(string: "ipp://\\(host):631/ipp/print")'), 'AirPrint URL from the address');
  assert.ok(vc.includes('reply(false, "", "other-saved")'), 'never replaces a different saved AirPrint printer');
  assert.ok(src.includes('function iosAirPrintFor(p, wo)'));
  assert.ok(src.includes("(wo && wo.quality === 'high720')"), 'High 720 dpi keeps Epson mode');
  assert.ok(src.includes('p.usb || p.dialog || !p.ipp || !epsonLNetPrinter(p)'), 'only printers that answered IPP 631 (the L8050 has no AirPrint)');
  assert.ok(src.includes("if (!p.dialog && !paper.receipt && (await iosAirPrintFor(p, wo)))"));
  assert.ok(src.indexOf('await iosAirPrintFor(p, wo)') < src.indexOf('if (p.escpr) {', src.indexOf('async function printViaWifiRaw')), 'before Epson mode');
});
check('iPad L8050 job ends like Epson drivers (LD before JE) and uses port 9100 before LPD on a router', () => {
  assert.ok(/0x4C, 0x44, 0x00, 0x00\]\)\s*\n\s*trl\.append\(contentsOf: \[0x4A, 0x45, 0x01, 0x00, 0x00\]\)/.test(lpd), 'LD then JE in the trailer');
  assert.ok(vc.includes('let useLpdFirst = (isL8050 && rawOpenNow) ? false : (wantLpd ||'), 'L8050 with 9100 open skips LPD first');
});
if (fails) { console.log(fails + ' FAILED'); process.exit(1); }
console.log('OK');
