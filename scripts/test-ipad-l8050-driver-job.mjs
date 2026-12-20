#!/usr/bin/env node
// iPad + Epson L8050 on Wi-Fi: a 4x6 sheet goes out laid out the way Epson's own Windows L8050 driver writes the job.
// Run: node scripts/test-ipad-l8050-driver-job.mjs      (no iPad or printer needed)
//
// Client 2026-12-18 (iPad only, L8050 on a home router, ports 515 and 9100 open): Test print sent, the printer then said "printing"
// (SNMP, no fault) and nothing came out, as with every earlier iPad build. The iPad's plain RGB job (dsnd rows, 360 dpi) reaches the
// printer whole (simulate-ipad-l8050-print.mjs). The one job known to print on an L8050 over the network is the one Epson's own driver
// writes, so the iPad now sends that layout: two-part remote set-up with 64 KB of padding, RHV2 bands, the driver's resolution for each
// quality, and the driver's job end.
//
// What this proves: the job start and job end built by ios/photobooth4u/EscprLpdPrint.swift (its lines turned into JavaScript at run
// time) are, command for command and byte for byte, the ones the Windows driver wrote for a 4x6 borderless glossy print at Draft,
// Standard and High (only the date and the 10 job-id bytes differ); the "Simple" mode still sends the 1.1.118 job; the RHV2 tables are
// Android's (which test-epson-l8050.mjs round-trips against a driver spool); the page and the app are wired together.
// What it can't prove: that the client's L8050 prints it (one real print), or that the Swift compiles (CI builds the iPad app).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SWIFT = read('ios/photobooth4u/EscprLpdPrint.swift');
const VC = read('ios/photobooth4u/ViewController.swift');
const ROVING = read('ios/roving/RovingPrinterManager.swift');
const KT = read('android/app/src/main/java/com/photobooth4u/booth/EscprJob.kt');
const HTML = read('protected/booth.html');
const SRC = read('protected/src/booth.src.html');

let fails = 0, count = 0;
function check(name, ok, detail) {
  count++;
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail && !ok ? `\n      ${detail}` : ''}`);
}

// ───────────── The job start / end bytes, from the Swift source ─────────────
// Same translation as simulate-ipad-l8050-print.mjs: the Swift lines that build `hdr` and `trl` run as JavaScript.
function swiftBlock(src, startRe, endStr) {
  const s = src.search(startRe);
  if (s < 0) throw new Error('Swift block not found: ' + startRe);
  return src.slice(s, src.indexOf(endStr, s));
}
function swiftToJs(block) {
  return block.split('\n').map((ln) => {
    let l = ln;
    if (/reserveCapacity/.test(l)) return '';
    if (/let dc = Calendar/.test(l)) return 'const dc = {year: 2026, month: 12, day: 18, hour: 12, minute: 0, second: 0};';
    l = l.replace(/var (\w+): \[UInt8\] = \[\]/, 'const $1 = []');
    l = l.replace(/let (\w+): \w+ =/, 'let $1 =');
    l = l.replace(/\[UInt8\]\(repeating: (\w+), count: (\w+)\)/g, 'Array($2).fill($1)');
    l = l.replace(/(\w+)\.append\(contentsOf: /g, '$1.push(...');
    l = l.replace(/(\w+)\.append\(/g, '$1.push(');
    l = l.replace(/UInt8\(/g, 'u8(');
    l = l.replace(/^(\s*)(\} else )?if (.+) \{\s*$/, '$1$2if ($3) {');
    return l;
  }).join('\n');
}
const hdrJs = swiftToJs(swiftBlock(SWIFT, /var hdr: \[UInt8\] = \[\]/, 'try emit(hdr)'));
const trlJs = swiftToJs(swiftBlock(SWIFT, /var trl: \[UInt8\] = \[\]/, 'try emit(trl)'));
const helpers = {
  u8: (v) => Number(v) & 0xff,
  max: Math.max, min: Math.min,
  ascii: (s) => [...Buffer.from(s, 'utf8')],
  be16: (v) => [(v >> 8) & 0xff, v & 0xff],
  be32: (v) => [(v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff],
  driverJobId: () => { const b = [0x00, 0x01]; for (let i = 0; i < 10; i++) b.push((Math.random() * 256) | 0); return b; },
};
function runBlock(js, outName, ctx) {
  const names = Object.keys(ctx);
  // eslint-disable-next-line no-new-func
  return Buffer.from(new Function(...names, `${js}\nreturn ${outName};`)(...names.map((k) => ctx[k])));
}

// Page geometry of streamWithConfig's L8050 4x6 branch, read from the Swift (paperW = 1440 * scale, ...).
const num = (re) => { const m = SWIFT.match(re); if (!m) throw new Error('not found in Swift: ' + re); return Number(m[1]); };
const G = {
  paperW: num(/paperW = (\d+) \* scale/), paperH: num(/paperH = (\d+) \* scale/),
  blLeft: num(/blLeftPx = (\d+) \* scale/), blTop: num(/blTopPx = (\d+) \* scale/),
  areaW: num(/areaW = (\d+) \* scale/), areaH: num(/areaH = (\d+) \* scale/),
};
function geo(dpi, borderless = true) {
  const useDpi = dpi >= 720 ? 720 : 360, s = useDpi / 360;
  if (!borderless) return null;
  return { useDpi, is4x6: true, paperW: G.paperW * s, paperH: G.paperH * s, areaW: G.areaW * s, areaH: G.areaH * s, marginTop: -G.blTop * s, marginLeft: -G.blLeft * s, useBleed: true };
}

// EscprNet.l8050EscprConfig, for a 4x6 sheet (its lines are pinned below so this copy can't drift).
const MEDIA = { plain: num(/static let mediaPlain = (0x[0-9A-F]+|\d+)/), matte: num(/static let mediaMatte = (0x[0-9A-F]+|\d+)/), photopg: num(/static let mediaPremiumGlossy = (0x[0-9A-F]+|\d+)/), photosg: num(/static let mediaSemiGloss = (0x[0-9A-F]+|\d+)/), photo: num(/static let mediaEpsonGlossy = (0x[0-9A-F]+|\d+)/) };
function l8050Cfg({ quality = 'high', media = 'photo', escprStyle = '', is4x6 = true, borderless = true } = {}) {
  const q = quality.toLowerCase();
  const qualityCode = q === 'draft' ? 0 : q === 'normal' ? 1 : 2;
  const driverJob = is4x6 && escprStyle.toLowerCase() !== 'rgb';
  const dpi = driverJob ? (qualityCode === 0 ? 360 : 720) : ((q === 'high720' && is4x6) ? 720 : 360);
  return { dpi, mediaCode: MEDIA[media] ?? MEDIA.photo, qualityCode, borderless, l8050Geo: true, sendSetiChku: true, mono: false, sendSetm: false, rhv2: driverJob, driverJob };
}
function swiftJob(cfg) {
  const g = geo(cfg.dpi, cfg.borderless);
  return { hdr: runBlock(hdrJs, 'hdr', { ...helpers, ...g, cfg }), trl: runBlock(trlJs, 'trl', { ...helpers, cfg }) };
}

// ───────────── Reading a job as a list of commands ─────────────
// Every command with its full bytes, except the remote TI date and the 10 driver job-id bytes of JH; ESC ( d padding as one line;
// the photo (bsnd / dsnd) as one "BANDS" line.
const EXIT = Buffer.concat([Buffer.from([0, 0, 0, 0x1b, 1]), Buffer.from('@EJL 1284.4\n@EJL     \n', 'latin1')]);
const hx = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
function commands(buf) {
  const out = []; let i = 0, mode = 'cmd';
  const push = (s) => { if (s === 'BANDS' && out[out.length - 1] === 'BANDS') return; out.push(s); };
  while (i < buf.length) {
    if (buf.subarray(i, i + EXIT.length).equals(EXIT)) { push('exit-packet'); i += EXIT.length; mode = 'cmd'; continue; }
    if (buf[i] === 0x1b && buf[i + 1] === 0 && buf[i + 2] === 0 && buf[i + 3] === 0) { push('remote-end'); i += 4; mode = 'cmd'; continue; }
    if (mode === 'remote') {
      const name = buf.toString('latin1', i, i + 2), len = buf.readUInt16LE(i + 2), p = buf.subarray(i + 4, i + 4 + len);
      if (!/^[A-Z]{2}$/.test(name)) { push('?? remote byte ' + i); break; }
      if (name === 'TI' && len === 8) push('TI <date>');
      else if (name === 'JH' && len === 12 && p[0] === 0 && p[1] === 1) push('JH 00 01 <job id>');
      else push((name + ' ' + hx(p)).trim());
      i += 4 + len; continue;
    }
    if (buf[i] !== 0x1b) { push('?? byte ' + i); break; }
    if (buf[i + 1] === 0x40) { push('ESC @'); i += 2; continue; }
    if (buf[i + 1] === 0x28) {
      const c = String.fromCharCode(buf[i + 2]), len = buf.readUInt16LE(i + 3), p = buf.subarray(i + 5, i + 5 + len);
      if (c === 'R') { const nm = p.toString('latin1', 1); push(nm); if (nm === 'REMOTE1') mode = 'remote'; }
      else if (c === 'd') push(p.every((x) => x === 0) ? `ESC ( d ${len} zero bytes` : 'ESC ( d with data');
      else push(`ESC ( ${c} ${hx(p)}`);
      i += 5 + len; continue;
    }
    const cls = String.fromCharCode(buf[i + 1]), len = buf.readUInt32LE(i + 2), name = buf.toString('latin1', i + 6, i + 10);
    if (name === 'bsnd' || name === 'dsnd') push('BANDS');
    else push((`${name}/${cls} ${hx(buf.subarray(i + 10, i + 10 + len))}`).trim());
    i += 10 + len;
  }
  return out;
}
const jobCommands = (j) => [...commands(j.hdr), 'BANDS', ...commands(j.trl)];

// ───────────── What Epson's Windows L8050 driver wrote ─────────────
// File-port captures of the "EPSON L8050 Series" driver, 4x6 borderless, Epson glossy photo paper (C:\temp\sim_4r_Draft.prn,
// sim_4r_Standard.prn, sim_4r_HighQuality.prn, 2026-11-29; tools/epson-l8050/README.md). Draft is 360 dpi, Standard and High 720 dpi.
const SETJ_360 = '00 00 05 a0 00 00 08 70 ff f5 ff da 00 00 05 ec 00 00 08 98 00 00';
const SETJ_720 = '00 00 0b 40 00 00 10 e0 ff ea ff b4 00 00 0b d8 00 00 11 30 01 00';
function driverJob(quality, setj) {
  return [
    'exit-packet', 'ESC @', 'ESC @', 'REMOTE1', 'TI <date>', 'US 00 08 00', 'JS 00 00 00 00', 'JH 00 01 <job id>', 'HD 00 03 02', 'remote-end',
    'ESC ( d 32767 zero bytes', 'ESC ( d 32767 zero bytes',
    'exit-packet', 'ESC @', 'ESC @', 'REMOTE1', 'TI <date>', 'DP 00 00', 'SN 00',
    'US 00 00 02', 'US 00 01 00', 'US 00 02 00', 'US 00 07 00', 'US 00 08 00', 'US 00 0a 00', 'DR 00 42 00 00', 'PP 00 01 00', 'remote-end',
    'ESC ( A 00 00 00 00 00 00 00 00 00', 'ESCPR',
    `setq/q 34 ${quality} 00 00 00 00 03 00 00`, 'seti/q 01 00 00 00 00 00 00 00 00 00', 'seti/m 00', 'setm/m 0a 01 00 63 00 00 00', 'chku/u 01 00',
    `setj/j ${setj}`, 'sttp/p', 'setq/p 00 03 06 00 dc 00 00 00 00 00 00 00', 'setn/p 00',
    'BANDS',
    'endp/p 00', 'endj/j', 'ESC @', 'REMOTE1', 'LD', 'remote-end', 'ESC @', 'REMOTE1', 'LD', 'JE 00', 'remote-end',
  ];
}
const DRIVER = [
  { label: 'Draft', file: 'sim_4r_Draft.prn', quality: 'draft', expect: driverJob('00', SETJ_360) },
  { label: 'Standard', file: 'sim_4r_Standard.prn', quality: 'normal', expect: driverJob('01', SETJ_720) },
  { label: 'High', file: 'sim_4r_HighQuality.prn', quality: 'high', expect: driverJob('02', SETJ_720) },
];
function firstDiff(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return `command ${i + 1}: iPad "${a[i] ?? '(none)'}", driver "${b[i] ?? '(none)'}"`;
  return '';
}

// 1. The iPad's 4x6 job against the driver's, for each quality.
for (const d of DRIVER) {
  const got = jobCommands(swiftJob(l8050Cfg({ quality: d.quality })));
  const diff = firstDiff(got, d.expect);
  check(`4x6 borderless ${d.label}: iPad job = Epson driver job, command for command`, !diff, diff);
  const cap = `C:/temp/${d.file}`;
  if (fs.existsSync(cap)) {
    const capCmds = commands(fs.readFileSync(cap));
    const diff2 = firstDiff(got, capCmds);
    check(`4x6 borderless ${d.label}: also equal to the driver capture file on this computer (${d.file})`, !diff2, diff2);
  }
}
// "High 720 dpi" saved from before prints the same as High.
check('A saved "High 720 dpi" choice sends the driver\'s High job', firstDiff(jobCommands(swiftJob(l8050Cfg({ quality: 'high720' }))), DRIVER[2].expect) === '');

// 2. The parts that change with the operator's settings.
{
  const plain = jobCommands(swiftJob(l8050Cfg({ media: 'plain' })));
  check('Plain paper: paper byte 00 and the driver\'s plain-paper page setting (13)', plain.includes('setq/q 00 02 00 00 00 00 03 00 00') && plain.includes('setq/p 00 03 13 00 dc 00 00 00 00 00 00 00'));
  const matte = jobCommands(swiftJob(l8050Cfg({ media: 'matte' })));
  check('Matte paper: paper byte 05, photo page setting (06)', matte.includes('setq/q 05 02 00 00 00 00 03 00 00') && matte.includes('setq/p 00 03 06 00 dc 00 00 00 00 00 00 00'));
  const a = swiftJob(l8050Cfg({ quality: 'high' })), b = swiftJob(l8050Cfg({ quality: 'high' }));
  const idA = a.hdr.indexOf(Buffer.from('JH')), idB = b.hdr.indexOf(Buffer.from('JH'));
  check('Each job has its own 10-byte job id (as the driver\'s do)', idA > 0 && !a.hdr.subarray(idA + 6, idA + 16).equals(b.hdr.subarray(idB + 6, idB + 16)));
  check('Job start is about 64 KB (the driver\'s two 32767-byte padding blocks)', a.hdr.length > 65534 && a.hdr.length < 66500, `${a.hdr.length} bytes`);
}

// 3. "Simple" Epson print mode ({"escprStyle":"rgb"}) and sizes other than 4x6: the job iPad apps up to 1.1.118 sent (+ LD at the end).
{
  const simple = jobCommands(swiftJob(l8050Cfg({ escprStyle: 'rgb' })));
  const expect = [
    'exit-packet', 'ESC @', 'REMOTE1', 'TI <date>', 'JS 00 00 00 00', 'JH 00 00 00 00 00 00 45 53 43 50 52 4c 69 62', 'HD 00 03 04', 'PP 00 01 ff', 'remote-end',
    'ESCPR', 'setq/q 34 02 00 00 00 00 00 00 00', 'seti/q 00 00 00 00 00 00 00 00 00 00', 'chku/u 01 01', `setj/j ${SETJ_360}`, 'sttp/p', 'setn/p 01',
    'BANDS', 'endp/p 00', 'endj/j', 'ESC @', 'REMOTE1', 'LD', 'JE 00', 'remote-end',
  ];
  const diff = firstDiff(simple, expect);
  check('"Simple" mode still sends the 1.1.118 job (RGB rows, 360 dpi High)', !diff, diff);
  const cfgA4 = l8050Cfg({ is4x6: false });
  check('Other paper sizes (A4, 5x7...) keep the Simple job', !cfgA4.driverJob && !cfgA4.rhv2 && cfgA4.dpi === 360);
  const bordered = jobCommands({ hdr: runBlock(hdrJs, 'hdr', { ...helpers, useDpi: 720, is4x6: true, paperW: 2880, paperH: 4320, areaW: 2796, areaH: 4236, marginTop: 42, marginLeft: 42, useBleed: false, cfg: { ...l8050Cfg({ borderless: false }) } }), trl: Buffer.alloc(0) });
  check('Borderless off: the driver job says "with margins" (US 00 00 01, setm 0a 00)', bordered.includes('US 00 00 01') && bordered.includes('setm/m 0a 00 00 63 00 00 00') && !bordered.includes('US 00 00 02'));
}

// 4. Pins: the JavaScript copy of l8050EscprConfig above still matches the Swift.
{
  const pins = [
    [/case "draft": qualityCode = 0/, 'Draft = quality 0'],
    [/case "normal": qualityCode = 1/, 'Normal = quality 1'],
    [/default: qualityCode = 2/, 'anything else (High) = quality 2'],
    [/let style = \(\(opts\["escprStyle"\] as\? String\) \?\? ""\)\.lowercased\(\)/, 'escprStyle read from the booth\'s options'],
    [/let driverJob = is4x6 && style != "rgb"/, 'driver job on 4x6 unless "rgb"'],
    [/let useDpi = driverJob \? \(qualityCode == 0 \? 360 : 720\) : \(\(qStr == "high720" && is4x6\) \? 720 : 360\)/, 'driver resolutions: Draft 360, Normal/High 720'],
    [/rhv2: driverJob \? true : \(\(opts\["rhv2"\] as\? Bool\) \?\? false\),\s*\n\s*driverJob: driverJob/, 'driver job always RHV2 bands'],
    [/default: mediaCode = EscprJob\.mediaEpsonGlossy/, 'default paper Epson glossy'],
    [/let useDpi = cfg\.dpi >= 720 \? 720 : 360/, 'streamWithConfig resolution'],
  ];
  const miss = pins.filter(([re]) => !re.test(SWIFT)).map(([, n]) => n);
  check('l8050EscprConfig in Swift matches this test\'s copy', !miss.length, 'changed: ' + miss.join('; '));
}

// 5. RHV2 bands: Swift tables = Android's (Android's round-trip bit-exact against a driver spool in test-epson-l8050.mjs).
{
  const arr = (src, re) => { const m = re.exec(src); return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean).map(Number) : null; };
  const sL = arr(SWIFT, /private static let rhv2Leng: \[Int\] = \[([\s\S]*?)\]/), sC = arr(SWIFT, /private static let rhv2Code: \[Int\] = \[([\s\S]*?)\]/);
  const kL = arr(KT, /private val RHV2_LENG = intArrayOf\(([\s\S]*?)\)/), kC = arr(KT, /private val RHV2_CODE = intArrayOf\(([\s\S]*?)\)/);
  check('RHV2 tables in Swift are Android\'s (256 + 256 entries)', sL && sC && kL && kC && sL.length === 256 && sC.length === 256 && sL.join() === kL.join() && sC.join() === kC.join());
  const band = [
    /bsndHdr\[6\] = 0x62/, /bsndHdr\[11\] = UInt8\(\(areaW >> 8\) & 0xFF\)/, /bsndHdr\[17\] = 0x01/, /let alignedW = \(areaW \+ 7\) & ~7/,
    /let totalLen = 18 \+ 16 \+ pR \+ pG \+ pB \+ pX/, /putBe32\(28, lenR\); putBe32\(32, lenG\); putBe32\(36, lenB\); putBe32\(40, lenX\)/,
    /if bandRow == 16 \|\| y == areaH - 1 \{ try flushRhv2Band\(\) \}/,
  ];
  check('RHV2 band header is the driver\'s layout (16 rows, width, row, 4 channel lengths, 8-byte padding)', band.every((re) => re.test(SWIFT)));
}

// 6. The app and the page.
check('iPad app tells the page it can send the driver job', /supportsEscprDriverJob: function\(\) \{ return true; \}/.test(VC));
check('iPad app reports how each print went out (port, job, bytes, how the printer ended)',
  // Sent as "routeNote" next to the short route / host diagnostics (merge 2026-12-21).
  /if let r = route, !r\.isEmpty \{ obj\["routeNote"\] = r \}/.test(VC) && /routes\.append\(try EscprNet\.netRawStream\(ip: host, port: rawPort/.test(VC) &&
  /self\.emitNetResult\(job: job, ok: true, route: route, extra: diagExtra\(\)\)/.test(VC) &&
  /@discardableResult\s*\n\s*static func netRawStream\([^)]*\) throws -> String/.test(SWIFT) && /@discardableResult\s*\n\s*func drainQuietly/.test(SWIFT));
check('LPD log says whether the printer answered "received" or just closed', /printer answered OK" : "queue \\\(queue\), printer closed without an answer"/.test(SWIFT));
check('Roving app still calls the senders as before (results may be ignored)', /try EscprNet\.netRawStream\(ip: ip, port: 9100/.test(ROVING) && /@discardableResult\s*\n\s*static func netLpdStream\(/.test(SWIFT));
for (const [label, page] of [['source', SRC], ['built booth.html', HTML]]) {
  check(`Page (${label}): Epson print mode choice for iPad + L8050`, page.includes('id="wifiOptEpsonMode"') && page.includes("['', 'Like Epson\\u2019s own driver (recommended)'], ['rgb', 'Simple (older iPad app way)']") &&
    /function iosEscprDriverJob\(p\) \{\s*return !!\(IOS_APP && p && p\.escpr && isEpsonL8050\(p\) && window\.__PBNet && typeof window\.__PBNet\.supportsEscprDriverJob === 'function'\);/.test(page));
  check(`Page (${label}): the choice is saved per printer and sent with the photo`, page.includes("['wifiOptEpsonMode', 'escprStyle']") && page.includes("if (iosEscprDriverJob(p)) o.escprStyle = st.escprStyle === 'rgb' ? 'rgb' : '';"));
  // The log keeps ~150 characters a line, so the route note goes on its own "Job sent:" lines (1.1.119's long route too).
  check(`Page (${label}): print log shows the route`, page.includes("const sentNote = String(r.routeNote || (r.route && !r.host ? r.route : '') || '');") && page.includes("extraLines.push('Job sent: ' + sentNote.slice(0, 136));"));
}

console.log(`\n${count - fails}/${count} checks passed.`);
if (fails) process.exit(1);
console.log('OK');
