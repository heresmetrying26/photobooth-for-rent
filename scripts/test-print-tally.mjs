// The diagnostics log says how printing is set up and keeps per-day print totals (sheets, jobs, ribbon panels), so a client's
// "the ribbon ran out with half the paper left" can be checked against what the booth really handed to the printer.
// (Client 2026-12-19: iPad + Mitsubishi CPD80D. A 6x8 ribbon panel makes two 4x6 prints; a job with an odd number of 4x6 sheets can
// leave half a panel unused, and the log had no print counts and named the printer only as "here".)
// Runs the real black-box block from protected/booth.html in a sandbox, then the real email builder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { buildDiagMail } from '../netlify/functions/diagmail.mjs';

const ROOT = process.cwd();
const html = fs.readFileSync(path.join(ROOT, 'protected/booth.html'), 'utf8');
const start = html.indexOf('// ---- Opt-in Live Hang Flight Recorder');
const block = html.slice(start, html.indexOf('</script>', start));
assert(start > 0 && block.includes('function pbPrintTally('), 'booth.html has the print totals (run npm run build)');

let passed = 0;
async function test(name, fn) { await fn(); console.log('PASS:', name); passed++; }

const T0 = new Date(2026, 11, 19, 21, 0, 0).getTime();       // local time: the totals are per local day
const IMG = 'data:image/jpeg;base64,/9j/AAAA';
const pages = (n) => JSON.stringify(Array.from({ length: n }, () => IMG));

function makeIpad(opts = {}) {
  const store = new Map();
  const state = { now: T0, posts: [], copied: '', ippCalls: 0 };
  const FakeDate = class extends Date { constructor(...a) { super(...(a.length ? a : [state.now])); } static now() { return state.now; } };
  const els = {};
  const mkEl = (id) => (els[id] = els[id] || { id, textContent: '', disabled: false, style: {}, l: {}, addEventListener(n, f) { this.l[n] = f; }, setAttribute() { } });
  const printer = opts.printer || 'MITSUBISHI CPD80D';
  const win = {
    __PB: { ios: true, label: 'Cire', type: 'rental', desktop: { v: '1.1.119' } },
    __pbIosOnline: true, devicePixelRatio: 2,
    __pbDiagState: () => ({ printerName: printer, printVia: 'helper', printQuality: 'best', printCopies: 1, autoPrint: true, singleStrip: false, printSize: '4x6', layout: 'myframe' }),
    __pbIsDyeSub: (n) => /mitsubishi|dnp|hiti/i.test(String(n || '')),
    __PBPrint: { print: () => '{"ok":true}', savedAirPrint: () => '{}' },
    __PBNet: { printIpp: () => 'ok', printEscpr: () => 'ok' },
    pb4u: { copy: (t) => { state.copied = t; return Promise.resolve(); } },
    addEventListener() { },
    location: { hostname: 'localhost', protocol: 'http:', search: '', origin: 'http://localhost:17321' }
  };
  win.top = win;
  const doc = { hidden: false, visibilityState: 'visible', getElementById: mkEl, querySelectorAll: () => [], createElement: () => mkEl('x'), addEventListener() { }, body: { appendChild() { }, removeChild() { } } };
  const sb = {
    window: win, location: win.location, document: doc, screen: { width: 810, height: 1080 },
    navigator: { userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) PB4uIOS/1.1.119', maxTouchPoints: 5, onLine: true, hardwareConcurrency: 2 },
    performance: { now: () => state.now },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { if (opts.storageThrows && k === 'pb_print_tally') throw new Error('quota'); store.set(k, String(v)); },
      removeItem: (k) => store.delete(k)
    },
    URLSearchParams, setTimeout: () => 0, clearTimeout() { }, setInterval: () => 0, clearInterval() { }, Date: FakeDate, JSON, Math, console,
    fetch: async (u, o) => { state.posts.push({ u, body: JSON.parse(o.body) }); return { ok: true, status: 200, json: async () => ({ ok: true }) }; },
    AbortController
  };
  win.document = doc; win.navigator = sb.navigator; win.screen = sb.screen; win.localStorage = sb.localStorage; win.performance = sb.performance;
  vm.runInNewContext(block, sb);
  return {
    win, state, els,
    crumbs: () => JSON.parse(store.get('pb_blackbox') || '{"e":[]}').e,
    tally: () => JSON.parse(store.get('pb_print_tally') || '{"d":{}}'),
    send: async () => { win.pbSendDiagLog(); await new Promise((r) => setTimeout(r, 30)); return state.posts[state.posts.length - 1].body; }
  };
}

await test('jobs through the iPad print bridges are counted per day: sheets, jobs, odd 4x6 jobs and ribbon panels', async () => {
  const p = makeIpad();
  p.win.__PBPrint.print('Photobooth 4x6', 101.6, 152.4, pages(1));       // AirPrint: 1 sheet
  p.win.__PBPrint.print('Photobooth 4x6', 101.6, 152.4, pages(1));
  p.win.__PBPrint.print('Photobooth 4x6', 101.6, 152.4, pages(1));
  p.win.__PBPrint.print('Photobooth 4x6', 101.6, 152.4, pages(2));       // 2 copies in one job: one whole 6x8 panel
  const d = p.tally().d['2026-12-19'];
  assert.deepEqual(d, { j: 4, s: 5, n: 4, s4: 5, o: 3, pw: 4 });
  const rep = await p.send();
  assert.equal(rep.prints.length, 1);
  assert.equal(rep.prints[0], '19 Dec: 5 sheets in 4 jobs · dye-sub 4x6: 5 sheets in 4 jobs, 3 odd · ribbon panels 3 (paired) to 4 (not paired)');
});

await test('IPP / ESC-P/R jobs count copies x pictures; a non-dye-sub printer counts sheets but no ribbon', async () => {
  const p = makeIpad({ printer: 'EPSON L8050' });
  p.win.__PBNet.printIpp('j1', '192.168.1.20', 101.6, 152.4, 3, pages(1), '{}');         // 3 copies of one picture
  p.win.__PBNet.printEscpr('j2', '192.168.1.20', 101.6, 152.4, 1, pages(2), '{}');       // two different pictures
  const d = p.tally().d['2026-12-19'];
  assert.deepEqual(d, { j: 2, s: 5, n: 0, s4: 0, o: 0, pw: 0 });
  const rep = await p.send();
  assert.equal(rep.prints[0], '19 Dec: 5 sheets in 2 jobs', 'no ribbon figures for an ink printer');
});

await test('a 6x8 or a calls without pages are not 4x6 ribbon jobs; window.print-style calls with no pages count nothing', async () => {
  const p = makeIpad();
  p.win.__PBPrint.print('Photobooth 6x8', 152.4, 203.2, pages(1));
  p.win.__PBPrint.print('Photobooth');                                                    // no pages
  p.win.__PBNet.printIpp('j3', '1.2.3.4', 101.6, 152.4, 2, '[]', '{}');                   // no pictures
  const d = p.tally().d['2026-12-19'];
  assert.deepEqual(d, { j: 1, s: 1, n: 0, s4: 0, o: 0, pw: 0 });
});

await test('each job leaves one line in the steps with the route, sheets and today\'s running total', async () => {
  const p = makeIpad();
  p.win.__PBPrint.print('Photobooth 4x6', 101.6, 152.4, pages(1));
  p.win.__PBPrint.print('Photobooth 4x6', 101.6, 152.4, pages(2));
  const jobs = p.crumbs().filter((c) => c.g === 'PRINT' && c.m.indexOf('job handed to printer') === 0);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].m, 'job handed to printer: 1 x 4x6 via AirPrint');
  assert.equal(jobs[0].d.sheets, 1); assert.equal(jobs[0].d.odd, true); assert.equal(jobs[0].d.dyeSub, true);
  assert.equal(jobs[1].d.today, 3); assert.equal(jobs[1].d.jobsToday, 2); assert.equal(jobs[1].d.odd, false);
});

await test('the laptop-helper route is counted with its quality mode, and the booth page calls the tally after the helper accepts a job', async () => {
  const p = makeIpad();
  p.win.pbPrintTally('helper', 1, 101.6, 152.4, 'MITSUBISHI CPD80D', 'best');
  p.win.pbPrintTally('helper/LAN', 2, 152.4, 101.6, 'MITSUBISHI CPD80D', 'fast');   // landscape 4x6 is still 4x6
  assert.deepEqual(p.tally().d['2026-12-19'], { j: 2, s: 3, n: 2, s4: 3, o: 1, pw: 2 });
  const jobs = p.crumbs().filter((c) => c.g === 'PRINT' && c.m.indexOf('job handed') === 0);
  assert.equal(jobs[0].d.route, 'helper'); assert.equal(jobs[0].d.quality, 'best'); assert.equal(jobs[1].d.route, 'helper/LAN');
  assert.equal(jobs[0].m, 'job handed to printer: 1 x 4x6 via helper');
  // The call sits inside printViaHelper, in the branch where the helper said ok, and cannot throw into printing.
  const i = html.indexOf('async function printViaHelper(');
  const j = html.indexOf('if (r.ok && j.ok) {', i);
  assert(i > 0 && j > i, 'printViaHelper success branch found');
  const seg = html.slice(j, j + 900);
  assert(/try \{\s*if \(typeof window\.pbPrintTally === 'function'\) \{[\s\S]*window\.pbPrintTally\('helper'[\s\S]*\} catch \(e\) \{ \}/.test(seg), 'guarded call after the helper accepts the job');
  assert(j - i < 9000, 'it is the success branch of the same function');
});

await test('only the newest 14 days are kept, and the report carries the newest 7', async () => {
  const p = makeIpad();
  for (let i = 0; i < 20; i++) { p.win.__PBPrint.print('Photobooth 4x6', 101.6, 152.4, pages(2)); p.state.now += 24 * 3600000; }
  assert.equal(Object.keys(p.tally().d).length, 14);
  const rep = await p.send();
  assert.equal(rep.prints.length, 7);
});

await test('printing is never blocked by the totals: storage that throws still lets the job through', async () => {
  const p = makeIpad({ storageThrows: true });
  const out = p.win.__PBPrint.print('Photobooth 4x6', 101.6, 152.4, pages(1));
  assert.equal(out, '{"ok":true}');
  assert.equal(p.win.__PBNet.printIpp('j', '1.2.3.4', 101.6, 152.4, 1, pages(1), '{}'), 'ok');
});

await test('the report says which printer, how it is reached and the print settings; the email shows them with the totals', async () => {
  const p = makeIpad();
  p.win.__PBPrint.print('Photobooth 4x6', 101.6, 152.4, pages(1));
  const rep = await p.send();
  assert.equal(rep.device.printCopies, 1);
  assert.equal(rep.device.autoPrint, true);
  assert.equal(rep.device.singleStrip, false);
  assert.equal(rep.device.printVia, 'helper');
  assert.equal(rep.device.printQuality, 'best');
  const mail = buildDiagMail(rep);
  assert(mail.text.includes('Print setup: via helper · copies 1 · auto-print on · 1 strip per sheet off · quality best'), mail.text.slice(0, 600));
  assert(mail.text.includes('Prints handed to the printer, per day:\n  19 Dec: 1 sheet in 1 job · dye-sub 4x6: 1 sheets in 1 jobs, 1 odd'), mail.text.slice(0, 700));
  assert(mail.html.includes('Print setup:') && mail.html.includes('Prints handed to the printer'));
  assert(mail.text.length <= 5000, 'the plain text stays inside the 5000 characters the mail keeps');
  // An older booth sends neither: the email has no empty print lines.
  const old = buildDiagMail({ v: 1, sentAt: T0, device: { uaShort: 'iPad OS 18.7 (iPad App 1.1.118)', printer: 'here' }, crumbs: [{ t: T0, g: 'BOOT', m: 'Booth page started' }] });
  assert(!old.text.includes('Print setup') && !old.text.includes('Prints handed'));
});

await test('"Copy log" carries the same print setup and totals', async () => {
  const p = makeIpad();
  p.win.__PBPrint.print('Photobooth 4x6', 101.6, 152.4, pages(1));
  p.els.diagMailCopy.l.click();
  await new Promise((r) => setTimeout(r, 30));
  assert(p.state.copied.includes('print setup: via helper · copies 1 · auto-print on · 1 strip per sheet off · quality best'), p.state.copied.slice(0, 500));
  assert(p.state.copied.includes('prints (handed to the printer, per day):\n  19 Dec: 1 sheet in 1 job'));
});

console.log(`${passed} passed`);
