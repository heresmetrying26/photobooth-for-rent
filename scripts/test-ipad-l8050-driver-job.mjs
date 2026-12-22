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
    if (/let setmSizeId: Int\? =/.test(l)) return '';   // the page-size id comes in from the test (setmSizeId), see sheetGeo()
    l = l.replace(/^(\s*)if let (\w+) = (\w+) \{\s*$/, '$1if ($3 !== null) { const $2 = $3;');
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
  return { useDpi, is4x6: true, setmSizeId: 0x0a, paperW: G.paperW * s, paperH: G.paperH * s, areaW: G.areaW * s, areaH: G.areaH * s, marginTop: -G.blTop * s, marginLeft: -G.blLeft * s, useBleed: true };
}

// EscprNet.l8050EscprConfig, for a 4x6 sheet (its lines are pinned below so this copy can't drift).
const MEDIA = { plain: num(/static let mediaPlain = (0x[0-9A-F]+|\d+)/), matte: num(/static let mediaMatte = (0x[0-9A-F]+|\d+)/), photopg: num(/static let mediaPremiumGlossy = (0x[0-9A-F]+|\d+)/), photosg: num(/static let mediaSemiGloss = (0x[0-9A-F]+|\d+)/), photo: num(/static let mediaEpsonGlossy = (0x[0-9A-F]+|\d+)/) };
function l8050Cfg({ quality = 'high', media = 'photo', escprStyle = '', is4x6 = true, epsonSheet = false, borderless = true } = {}) {
  const q = quality.toLowerCase();
  const qualityCode = q === 'draft' ? 0 : q === 'normal' ? 1 : 2;
  const driverJob = (is4x6 || epsonSheet) && escprStyle.toLowerCase() !== 'rgb';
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
  const cfgOdd = l8050Cfg({ is4x6: false });
  check('A sheet Epson has no size id for (6x8...) keeps the Simple job', !cfgOdd.driverJob && !cfgOdd.rhv2 && cfgOdd.dpi === 360);
  const cfgSimple5x7 = l8050Cfg({ is4x6: false, epsonSheet: true, escprStyle: 'rgb' });
  check('Other sheets in "Simple" mode keep the Simple job too', !cfgSimple5x7.driverJob && !cfgSimple5x7.rhv2 && cfgSimple5x7.dpi === 360);
  const bordered = jobCommands({ hdr: runBlock(hdrJs, 'hdr', { ...helpers, useDpi: 720, is4x6: true, setmSizeId: 0x0a, paperW: 2880, paperH: 4320, areaW: 2796, areaH: 4236, marginTop: 42, marginLeft: 42, useBleed: false, cfg: { ...l8050Cfg({ borderless: false }) } }), trl: Buffer.alloc(0) });
  check('Borderless off: the driver job says "with margins" (US 00 00 01, setm 0a 00)', bordered.includes('US 00 00 01') && bordered.includes('setm/m 0a 00 00 63 00 00 00') && !bordered.includes('US 00 00 02'));
}

// 4. Pins: the JavaScript copy of l8050EscprConfig above still matches the Swift.
{
  const pins = [
    [/case "draft": qualityCode = 0/, 'Draft = quality 0'],
    [/case "normal": qualityCode = 1/, 'Normal = quality 1'],
    [/default: qualityCode = 2/, 'anything else (High) = quality 2'],
    [/let style = \(\(opts\["escprStyle"\] as\? String\) \?\? ""\)\.lowercased\(\)/, 'escprStyle read from the booth\'s options'],
    [/let driverJob = \(is4x6 \|\| EscprJob\.epsonMediaSizeId\(widthMm: widthMm, heightMm: heightMm\) != nil\) && style != "rgb"/, 'driver job on 4x6 and on every sheet with an Epson size id, unless "rgb"'],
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

// ───────────── 7. The L8050's other sheets (3.5x5, 5x7, 8x10, A4 ...): same job, Epson's size id, the 4x6 print-area margins ─────────────
// Client 2026-12-22 (iPad, L8050 on Wi-Fi): 4x6 printed once it went out as the driver job, 3R (3.5x5) did not: every size but 4x6 was
// still sent as the plain RGB job, which the printer takes and never prints. What Epson's own files say (libescpr2 1.2.24
// epson-escpr-media.h, and the L8050's PPD) and what is carried over from the 4x6 capture:
//   from Epson: the media-size id (first byte of "setm"; its fourth byte 0x63 is EPS_MSID_USER, the same for every size), the sheet
//   sizes (PPD page sizes in points), the 3 mm margins of a bordered print, and which sheets the L8050 prints borderless.
//   NOT published for any sheet but 4x6 (the printer reports them): the borderless print area. The 4x6 numbers (76 dots wider and
//   40 higher at 360 dpi, sheet 38 in from the left and 11 down) are used for every sheet.
const SHEETS = [
  // name, size in mm as the booth sends it, Epson size id (EPS_MSID_*), PPD borderless page size in points
  { name: '3.5x5 (3R)', mm: [88.9, 127.0], id: 0x0f, ppd: [252.20, 360.00] },
  { name: 'Postcard 100x148', mm: [100, 148], id: 0x10, ppd: [283.40, 419.60] },
  { name: '4x6', mm: [101.6, 152.4], id: 0x0a, ppd: [288.00, 432.00] },
  { name: '4x7 wide', mm: [101.6, 180.6], id: 0x2b, ppd: [288.00, 512.00] },
  { name: '5x7', mm: [127.0, 177.8], id: 0x1c, ppd: [360.00, 504.40] },
  { name: '8x10', mm: [203.2, 254.0], id: 0x0c, ppd: [576.00, 720.00] },
  { name: 'A4', mm: [210, 297], id: 0x00, ppd: [595.20, 841.80] },
  { name: 'Letter', mm: [215.9, 279.4], id: 0x01, ppd: [612.00, 792.00] },
];
{
  // Epson's own numbers, when the driver source is on this computer (it is not part of this repository).
  const hdrPath = '/home/claude/mark-nicholson/epson-inkjet-printer-escpr2/escprlib/include/epson-escpr-media.h';
  if (fs.existsSync(hdrPath)) {
    const h = fs.readFileSync(hdrPath, 'utf8');
    const bad = [];
    for (const sh of SHEETS) {
      const m = h.match(new RegExp(`EPS_MSID_\\w+\\s*(?:=\\s*\\d+)?\\s*,?\\s*/\\*\\s*\\d+\\s+0x${sh.id.toString(16).toUpperCase().padStart(2, '0')}\\s+\\[\\s*([\\d.]+)\\s*,\\s*([\\d.]+)\\]`));
      if (!m) { bad.push(`${sh.name}: id 0x${sh.id.toString(16)} not found`); continue; }
      if (sh.name !== '8x10' && (Math.abs(Number(m[1]) - sh.mm[0]) > 1 || Math.abs(Number(m[2]) - sh.mm[1]) > 1)) bad.push(`${sh.name}: Epson says ${m[1]} x ${m[2]} mm`);
    }
    check('Epson\'s media header (epson-escpr-media.h) has each id with the same size', !bad.length, bad.join('; '));
    check('0x63 in "setm" is EPS_MSID_USER (user defined size)', /EPS_MSID_USER\s*=99,\s*\/\*\s*99\s+0x63/.test(h));
  }
  // The Swift tables against the list above.
  const idTable = [...SWIFT.matchAll(/if near\(([\d.]+), ([\d.]+)\) \{ return (0x[0-9A-Fa-f]+) \}/g)].map((m) => ({ w: Number(m[1]), h: Number(m[2]), id: Number(m[3]) }));
  const sizeTable = [...SWIFT.matchAll(/if near\(([\d.]+), ([\d.]+)\) \{ return \((\d+), (\d+)\) \}/g)].map((m) => ({ w: Number(m[1]), h: Number(m[2]), pw: Number(m[3]), ph: Number(m[4]) }));
  const idMiss = SHEETS.filter((sh) => !idTable.some((t) => t.w === sh.mm[0] && t.h === sh.mm[1] && t.id === sh.id)).map((sh) => sh.name);
  check('Swift epsonMediaSizeId gives each sheet Epson\'s id', !idMiss.length, 'wrong or missing: ' + idMiss.join(', '));
  check('Swift epsonMediaSizeId also has A5 (0x03, with margins only)', idTable.some((t) => t.w === 148 && t.h === 210 && t.id === 3));
  const sizeMiss = SHEETS.filter((sh) => {
    const t = sizeTable.find((x) => x.w === sh.mm[0] && x.h === sh.mm[1]);
    return !t || t.pw !== Math.round(sh.ppd[0] / 72 * 360) || t.ph !== Math.round(sh.ppd[1] / 72 * 360);
  }).map((sh) => sh.name);
  check('Swift sheet sizes (1/360 inch) = the L8050 PPD page sizes (points / 72 x 360)', !sizeMiss.length, 'differ: ' + sizeMiss.join(', '));
}

// Print area of the other sheets, read from the Swift branch itself.
const OB = (() => {
  const i = SWIFT.indexOf('cfg.borderless && cfg.l8050Geo && cfg.driverJob, let e = ep {');
  if (i < 0) throw new Error('Swift: other-sheet borderless branch not found');
  const blk = SWIFT.slice(i, SWIFT.indexOf('} else if cfg.borderless && (!cfg.l8050Geo', i));
  const n = (re) => { const m = blk.match(re); if (!m) throw new Error('not found in the other-sheet branch: ' + re); return Number(m[1]); };
  return { left: n(/blLeftPx = (\d+) \* scale/), top: n(/blTopPx = (\d+) \* scale/), extraW: n(/areaW = \(e\.0 \+ (\d+)\) \* scale/), extraH: n(/areaH = \(e\.1 \+ (\d+)\) \* scale/), paper: /paperW = e\.0 \* scale/.test(blk) && /paperH = e\.1 \* scale/.test(blk) };
})();
check('Other sheets use the 4x6 print area: 76 wider, 40 higher, 38 in from the left, 11 down (360 dpi)',
  OB.left === G.blLeft && OB.top === G.blTop && OB.extraW === G.areaW - G.paperW && OB.extraH === G.areaH - G.paperH && OB.paper,
  JSON.stringify({ OB, G }));

const be32s = (v) => [(v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
const be16s = (v) => [(v >> 8) & 0xff, v & 0xff];
function sheetGeo(sh, dpi, borderless) {
  const useDpi = dpi >= 720 ? 720 : 360, sc = useDpi / 360;
  const pw = Math.round(sh.ppd[0] / 72 * 360), ph = Math.round(sh.ppd[1] / 72 * 360);
  if (borderless) return { useDpi, is4x6: sh.id === 0x0a, setmSizeId: sh.id, paperW: pw * sc, paperH: ph * sc, areaW: (pw + OB.extraW) * sc, areaH: (ph + OB.extraH) * sc, marginTop: -OB.top * sc, marginLeft: -OB.left * sc, useBleed: true };
  return { useDpi, is4x6: sh.id === 0x0a, setmSizeId: sh.id, paperW: pw * sc, paperH: ph * sc, areaW: pw * sc - 84 * sc, areaH: ph * sc - 84 * sc, marginTop: 42 * sc, marginLeft: 42 * sc, useBleed: false };
}
const setjOf = (g) => hx([...be32s(g.paperW), ...be32s(g.paperH), ...be16s(g.marginTop & 0xffff), ...be16s(g.marginLeft & 0xffff), ...be32s(g.areaW), ...be32s(g.areaH), g.useDpi >= 720 ? 1 : 0, 0]);
function sheetJob(sh, cfg, borderless) {
  const g = sheetGeo(sh, cfg.dpi, borderless);
  return { hdr: runBlock(hdrJs, 'hdr', { ...helpers, ...g, cfg }), trl: runBlock(trlJs, 'trl', { ...helpers, cfg }) };
}
// What the driver job of a 4x6 sheet reads like, with the two size-dependent commands (setm, setj) swapped for the sheet's.
function expectFor(sh, quality, setj, bl) {
  return driverJob(quality, setj).map((c) => (c.startsWith('setm/m') ? `setm/m ${sh.id.toString(16).padStart(2, '0')} ${bl ? '01' : '00'} 00 63 00 00 00` : c))
    .map((c) => (bl ? c : c.replace('US 00 00 02', 'US 00 00 01')));
}
for (const sh of SHEETS) {
  const bad = [];
  for (const [qn, q, qc] of [['draft', 'Draft', '00'], ['normal', 'Normal', '01'], ['high', 'High', '02']]) {
    for (const bl of [true, false]) {
      const cfg = l8050Cfg({ quality: qn, is4x6: sh.id === 0x0a, epsonSheet: true, borderless: bl });
      const job = sheetJob(sh, cfg, bl);
      const g = sheetGeo(sh, cfg.dpi, bl);
      const diff = firstDiff(jobCommands(job), expectFor(sh, qc, setjOf(g), bl));
      if (diff) bad.push(`${q} ${bl ? 'borderless' : 'with margins'}: ${diff}`);
      if (cfg.dpi !== (qn === 'draft' ? 360 : 720) || !cfg.driverJob || !cfg.rhv2) bad.push(`${q}: dpi ${cfg.dpi} driverJob ${cfg.driverJob}`);
    }
  }
  check(`${sh.name}: driver job (Draft / Normal / High, borderless and with margins) = the 4x6 driver job with this sheet's setm and setj`, !bad.length, bad.join('\n      '));
}
// Hand-worked numbers for 3.5x5 (3R), so the formulas above are not only compared with themselves.
{
  const L = SHEETS[0];
  const hi = jobCommands(sheetJob(L, l8050Cfg({ quality: 'high', is4x6: false, epsonSheet: true }), true));
  const dr = jobCommands(sheetJob(L, l8050Cfg({ quality: 'draft', is4x6: false, epsonSheet: true }), true));
  check('3.5x5 High: sheet 2522 x 3600, area 2674 x 3680, margins -22 / -76 at 720 dpi; setm 0f 01 00 63',
    hi.includes('setj/j 00 00 09 da 00 00 0e 10 ff ea ff b4 00 00 0a 72 00 00 0e 60 01 00') && hi.includes('setm/m 0f 01 00 63 00 00 00'));
  check('3.5x5 Draft: sheet 1261 x 1800, area 1337 x 1840, margins -11 / -38 at 360 dpi',
    dr.includes('setj/j 00 00 04 ed 00 00 07 08 ff f5 ff da 00 00 05 39 00 00 07 30 00 00') && dr.includes('setm/m 0f 01 00 63 00 00 00'));
  const pl = jobCommands(sheetJob(L, l8050Cfg({ quality: 'high', media: 'plain', is4x6: false, epsonSheet: true }), false));
  check('3.5x5 on plain paper (with margins): sheet 2522 x 3600, area 2354 x 3432 at origin 84, setm 0f 00 00 63, paper byte 00',
    pl.includes('setj/j 00 00 09 da 00 00 0e 10 00 54 00 54 00 00 09 32 00 00 0d 68 01 00') && pl.includes('setm/m 0f 00 00 63 00 00 00') && pl.includes('setq/q 00 02 00 00 00 00 03 00 00') && pl.includes('US 00 00 01'));
}
// A5 has no borderless print on the L8050: with margins, Epson's A5 id, size from millimetres (the PPD's A5 is 419.6 x 595.2 pt).
{
  const a5 = { name: 'A5', id: 0x03, mm: [148, 210], ppd: [419.60, 595.20] };
  const cfg = l8050Cfg({ quality: 'high', is4x6: false, epsonSheet: true, borderless: false });
  const job = jobCommands({ hdr: runBlock(hdrJs, 'hdr', { ...helpers, useDpi: 720, is4x6: false, setmSizeId: 0x03, paperW: 4195, paperH: 5953, areaW: 4027, areaH: 5785, marginTop: 84, marginLeft: 84, useBleed: false, cfg }), trl: Buffer.alloc(0) });
  check('A5 with margins: setm 03 00 00 63 and "with margins" in the job', job.includes('setm/m 03 00 00 63 00 00 00') && job.includes('US 00 00 01') && !job.includes('US 00 00 02') && a5.ppd[0] > 0);
}
// 4x6 did not change: its bytes are the ones section 1 compares with the Windows driver (all three qualities pass above).
// The Swift lines that make the numbers above.
{
  const pins = [
    [/\} else if cfg\.borderless && cfg\.l8050Geo && cfg\.driverJob, let e = ep \{/, 'borderless driver job on a sheet from Epson\'s table'],
    [/if cfg\.driverJob, let e = epAny \{\s*\n\s*paperW = e\.0 \* scale/, 'driver job with margins uses Epson\'s sheet size when it has one'],
    [/let setmSizeId: Int\? = is4x6 \? 0x0A : \(cfg\.driverJob \? epsonMediaSizeId\(widthMm: widthMm, heightMm: heightMm\) : nil\)/, 'setm size id: 4x6 always, others only in the driver job'],
    [/hdr\.append\(contentsOf: \[UInt8\(sizeId\), useBleed \? 0x01 : 0x00, 0x00, 0x63, 0x00, 0x00, 0x00\]\)/, 'setm = size id, borderless, 00, 63 (user size), 00 00 00'],
  ];
  const miss = pins.filter(([re]) => !re.test(SWIFT)).map(([, n]) => n);
  check('Swift lines for the other sheets are as this test reads them', !miss.length, 'changed: ' + miss.join('; '));
  check('iPad app tells the page it sends the driver job for the other sheets too', /supportsEscprDriverSizes: function\(\) \{ return true; \}/.test(VC));
  for (const [label, page] of [['source', SRC], ['built booth.html', HTML]]) {
    check(`Page (${label}): bigger page for the other sheets only from an app that says so`,
      /function iosEscprDriverSizes\(\) \{\s*try \{ return !!\(window\.__PBNet && typeof window\.__PBNet\.supportsEscprDriverSizes === 'function' && window\.__PBNet\.supportsEscprDriverSizes\(\)\);/.test(page) &&
      page.includes('if (!l8050OtherDriverSheet(paper) || Math.max(paper.w, paper.h) > 181) return 0;') &&
      page.includes('const drvJob = iosEscprDriverJob(wifiPrinter) && o.escprStyle !== \'rgb\' && (is4x6 || l8050OtherDriverSheet(paper));'));
  }
}

console.log(`\n${count - fails}/${count} checks passed.`);
if (fails) process.exit(1);
console.log('OK');
