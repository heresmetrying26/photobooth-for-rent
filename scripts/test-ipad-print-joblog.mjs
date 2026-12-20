// iPad Epson Wi-Fi print log: the job details (paper, quality, dpi, sizes, rows, printer reply) reach the diagnostics log
// as short lines that survive the ~150-character cut, and the Swift side records every field the booth reads.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

let passed = 0;
function test(name, fn) { fn(); console.log('PASS:', name); passed++; }

const booth = fs.readFileSync('protected/booth.html', 'utf8');
const a = booth.indexOf('window.__PBNetResult = function (r) {');
assert(a > 0, '__PBNetResult not found in protected/booth.html');
const b = booth.indexOf('if (r.ok) j.res(r); else j.rej(', a);
const fnSrc = booth.slice(a, b) + 'if (r.ok) j.res(r); else j.rej(new Error(r.error || "x")); };';

function run(r) {
  const lines = [];
  const ctx = {
    window: { pbDiag: (tag, msg, data) => lines.push({ tag, msg, data }) },
    wifiJobs: { j1: { t0: Date.now() - 1000, res() {}, rej() {} } },
    deviceWifiIpNow: () => '192.168.1.20',
    showToast() {}, Date, Math, String, Number, Error, Object
  };
  vm.createContext(ctx);
  vm.runInContext(fnSrc, ctx);
  ctx.window.__PBNetResult(Object.assign({ job: 'j1' }, r));
  return lines;
}

const full = {
  ok: true, route: 'Raw 9100', host: '192.168.1.50', sentMs: 8200, before: 'idle', after: 'printing',
  printerModel: 'EPSON L8050 Series', printerReply: 'none',
  jobInfo: { media: 'photo glossy 0x34', quality: 'high', dpi: 360, format: 'rgb rows', borderless: true, mono: false,
    picture: '1200x1800', decoded: '1200x1800', printArea: '1516x2200', paper: '1440x2160', rotated: false, enlarged: true,
    rows: 2150, whiteRows: 50, packedRows: 2100, bytes: 5242880,
    darkPct: 18.5, blackPct: 6.2, sendMs: 42000, firstDataMs: 300, writes: 80, writeWaitMs: 30000, maxWriteMs: 4000,
    maxGapMs: 2600, gapsOver500ms: 3, gapsOver2s: 1, kbPerSec: 122 },
  jobFileKb: 5120
};

test('OK job: result line plus short route, printer, job, sizes, data and reply lines', () => {
  const L = run(full);
  assert.equal(L[0].msg, 'Wi-Fi print job finished OK (' + L[0].data.ms + 'ms)');
  const all = L.map((l) => l.msg).join('\n');
  for (const s of ['Raw 9100', '192.168.1.50', 'idle', 'printing', 'photo glossy 0x34', 'high', '360 dpi', 'rgb rows', 'borderless yes',
    '1200x1800', '1516x2200', '1440x2160', 'ENLARGED', '2150 rows', '50 white', '2100 packed', '5120 KB', 'EPSON L8050 Series', 'Printer reply: none',
    '42000ms', '122 KB/s', '80 chunks', 'printer wait 30000ms', 'longest 2600ms with no data', '3 over 0.5s', '1 over 2s', '18.5% dark', '6.2% pure black',
    'Share last print file',
    'Hint: the data paused 3 time(s) mid-page (longest 2.6s)', 'Hint: the picture was smaller']) {
    assert(all.includes(s), 'missing ' + s + ' in\n' + all);
  }
  L.forEach((l) => assert(l.msg.length <= 150, 'line too long: ' + l.msg));
});

test('hints: Normal quality and Plain paper are named; no pause hint on the LPD route (built to a file first)', () => {
  const r = JSON.parse(JSON.stringify(full));
  r.route = 'LPD 515'; r.jobInfo.quality = 'normal'; r.jobInfo.media = 'plain 0x00'; r.jobInfo.enlarged = false;
  const all = run(r).map((l) => l.msg).join('\n');
  assert(/Hint: quality was normal/.test(all) && /Hint: paper setting was Plain/.test(all), all);
  assert(!/Hint: the data paused/.test(all) && /LPD: built to a file first/.test(all), all);
});

test('printer model and ink arrive after the result and are logged with a low-ink hint', () => {
  const lines = [];
  const ctx = { window: { pbDiag: (tag, msg) => lines.push(msg) }, String, Number };
  vm.createContext(ctx);
  const a2 = booth.indexOf('window.__PBNetDiag = function (d) {');
  const b2 = booth.indexOf('\n      };', a2) + 9;
  vm.runInContext(booth.slice(a2, b2), ctx);
  ctx.window.__PBNetDiag({ job: 'j1', printerModel: 'EPSON L8050 Series', ink: 'Black 62%, Cyan 8%, Magenta 40%, Yellow some left' });
  assert.deepEqual(lines, ['Printer model: EPSON L8050 Series', 'Ink: Black 62%, Cyan 8%, Magenta 40%, Yellow some left', 'Hint: low ink: Cyan 8%']);
  lines.length = 0;
  ctx.window.__PBNetDiag({ job: 'j1', printerModel: '', ink: '' });
  assert.deepEqual(lines, ['Ink: the printer did not report ink levels']);
});

test('failed job keeps the error and still logs the job lines', () => {
  const L = run(Object.assign({}, full, { ok: false, error: 'Printer stopped answering' }));
  assert.equal(L[0].tag, 'ERR');
  assert(L[0].msg.includes('Printer stopped answering'));
  assert(L.some((l) => l.msg.startsWith('Epson job: ')));
});

test('older iPad app (no job info) logs only the result and route lines', () => {
  const L = run({ ok: true, route: 'LPD 515', host: '192.168.223.1', sentMs: 1, before: 'idle', after: 'idle' });
  assert(!L.some((l) => /^Epson job/.test(l.msg)));
  assert(L.some((l) => l.msg.startsWith('Wi-Fi print route: LPD 515')));
});

test('route note: "Job sent:" lines from the new app (routeNote) and from 1.1.119 (long route, no host); result line stays short', () => {
  const note = 'L8050 at 192.168.1.50: port 9100, Epson driver job, 720 dpi, q2, media 52, borderless, 6815744 bytes, printer closed (+1 more)';
  let L = run(Object.assign({}, full, { routeNote: note }));
  assert(L.some((l) => l.msg === 'Job sent: ' + note.slice(0, 136)));
  assert(/^Wi-Fi print job finished OK \(\d+ms\)$/.test(L[0].msg), L[0].msg);
  L = run({ ok: true, route: note });
  assert.equal(L.length, 2);
  assert.equal(L[1].msg, 'Job sent: ' + note.slice(0, 136));
  assert(!L.some((l) => /Wi-Fi print route/.test(l.msg)));
});

test('non-Epson result (no route) logs one line', () => {
  assert.equal(run({ ok: true }).length, 1);
});

test('Swift records every field the booth reads, and does not change the job bytes', () => {
  const sw = fs.readFileSync('ios/photobooth4u/EscprLpdPrint.swift', 'utf8');
  const vc = fs.readFileSync('ios/photobooth4u/ViewController.swift', 'utf8');
  for (const k of ['media', 'quality', 'dpi', 'format', 'borderless', 'mono', 'picture', 'decoded', 'printArea', 'paper', 'rotated', 'enlarged', 'rows', 'whiteRows', 'packedRows', 'bands', 'bytes', 'colourAdj',
    'darkPct', 'blackPct', 'sendMs', 'firstDataMs', 'writes', 'writeWaitMs', 'maxWriteMs', 'maxGapMs', 'gapsOver500ms', 'gapsOver2s', 'kbPerSec']) {
    assert(new RegExp('"' + k + '"').test(sw), 'Swift job info lacks ' + k);
  }
  assert(/setJobInfo\(info\)\s*\n\s*return totalBytes/.test(sw), 'job info must be stored after the trailer is sent');
  assert(/d\["jobInfo"\] = info/.test(vc) && /d\["printerReply"\]/.test(vc));
  assert(/EscprJob\.resetJobInfo\(\)/.test(vc), 'stale job info from an earlier print must be cleared');
  assert(/"ink": ink/.test(vc) && /d\["jobFileKb"\]/.test(vc) && /__PBNet_shareLastJob_sync__/.test(vc) && /shareLastJob: function/.test(vc));
  // The copy of the job is written after each chunk is sent and never stops a print (errors are swallowed).
  assert(/try conn\.sendBytes\(buf, count: len[^\n]*\n\s*copy\.write\(buf, len\)/.test(sw));
  assert(/copyItem\(at: tmpUrl, to: lastJobFileUrl\)/.test(sw), 'LPD route keeps its spool as the last job file');
  // Model and ink are read after the result has gone to the booth, never before sending or before the result.
  const de2 = vc.slice(vc.indexOf('func diagExtra()'), vc.indexOf('EscprJob.resetJobInfo()'));
  assert(!/snmpInkLevels|fetchWebModel/.test(de2), 'diagExtra must stay fast');
  assert.equal((vc.match(/self\.emitPrinterExtras\(job: job/g) || []).length, 3, 'extras after every result (OK and both failures)');
  const ex = vc.slice(vc.indexOf('private func emitPrinterExtras'), vc.indexOf('private func emitPrinterExtras') + 900);
  assert(/snmpInkLevels/.test(ex) && /fetchWebModel/.test(ex) && /__PBNetDiag/.test(ex));

});

console.log(passed + ' passed');
