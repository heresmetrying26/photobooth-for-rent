// An empty template must never be saved or printed as a guest's photo (client report 2026-12-27, two HiTi printers, a new 4R template).
// Runs the booth page's own functions: a guest taps Done at the worst moments, and the photos must still be the ones that are saved and
// printed. Also: the copy without filters is always finished, and a reprint uses the printer the photo was made for.
//   node scripts/test-result-keep.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const page = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const KEEP = readFileSync(join(ROOT, 'protected', 'src', 'ui', 'result-keep.js'), 'utf8');
const AUTO = readFileSync(join(ROOT, 'protected', 'src', 'ui', 'reprint-auto.js'), 'utf8');
const fn = (head) => { const i = page.indexOf('      ' + head); assert(i >= 0, 'not found: ' + head); const e = page.indexOf('\n      }', i); return page.slice(i, e + 8); };
const line = (head) => { const i = page.indexOf('      ' + head); assert(i >= 0, 'not found: ' + head); return page.slice(i, page.indexOf('\n', i)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0; const ok = (t) => { n++; console.log('PASS: ' + t); };

assert(page.includes('var PB_KEEP_MAX_MS') && page.includes("var RP_INFO_KEY = 'pb_reprint_info'"), 'the built page carries both parts (npm run build)');

// A booth with a guest on the result screen. `guest` is their template, `setup` the one in Setup (what a cleared screen goes back to).
function booth(over = {}) {
  const log = [];
  const shot = (k) => ({ width: 9, height: 9, k, _raw: { width: 9, height: 9, k: k + '-raw' } });
  const canvas = () => ({ width: 1, height: 1, getContext: () => ({ fillRect() { }, drawImage() { } }) });
  const el = () => ({ innerHTML: '', querySelector: () => null });
  const c = {
    console, performance, setTimeout, clearTimeout, Promise, Math, Date, JSON, Object, Array, String, Number, navigator: { onLine: true }, log, window: {},
    requestAnimationFrame: (f) => setTimeout(f, 0), document: { createElement: canvas, getElementById: () => null },
    state: 'result', currentLayout: 'guest', activeFrameId: 'guest', shotCanvases: [shot('a'), shot('b')], sessionNumber: 7, qrGeneration: 0,
    outputMode: 'photo', LOCALSHARE: true, DESKTOP: true, saveSoloPhotos: true, saveNoFilterCopy: false, filterKey: 'none', softSkin: false,
    plainResult: null, flipbookResult: null, _pbActiveSavePromise: null, printFirstHolding: false, lastRenderedFolderUrl: null, GIF_SOON_NOTE: '', qrResults: el(),
    pbDrawableReady: (x) => !!(x && x.width > 0), pbReleaseCanvas() { }, pbClearShotTileCache() { }, wait, pbLowMemDevice: () => false,
    isPhotomanSave: () => false, pbOpenGuestFilesGate: () => null, qrSlot() { }, getCachedFolderUrl: () => null, gvActive: () => false, guestRender() { }, failQrSlot() { },
    fillQrSlot() { }, airWant() { }, airPut() { }, airSaved() { }, airBad() { }, air: { got: {} }, showToast: (m) => log.push('toast: ' + m), driveErrorText: (e) => e.message, usbLog() { }, fileShareUrl: () => '', isPermanentUploadError: () => false,
    filePrefix: () => '', deviceTag: () => '', rawFolderKey: () => 'Event', driveSubfolder: () => '', pbCanvasBlob: async () => ({}), offlineJpegQuality: () => 1,
    stampTrialMark() { }, applyFilterToCanvas() { }, composeCanvas: (k, cv, shots) => log.push('drawn again ' + k + ' ' + shots.map((s) => s.k).join('+')),
    saveSoloBlob: async (b, name) => log.push('saved ' + name), saveSoloPhotosAsync: async () => { log.push('solo shots looked after'); },
    ...over
  };
  c.window.pbDiag = () => { };
  c.uploadLayoutForQR = async () => { log.push('save ' + c.currentLayout + ' ' + JSON.stringify(c.shotCanvases.map((s) => s && s.k))); await wait(30); return { url: 'x' }; };
  c.resetForNextGuest = () => {
    if (c.pbKeepHolds()) return;
    c.pbNoFilterFlush();
    log.push('cleared'); c.state = 'idle'; c.currentLayout = c.activeFrameId = 'setup'; c.shotCanvases = [null, null];
  };
  vm.createContext(c);
  vm.runInContext([KEEP, fn('async function showQRForCurrentPhoto()'), fn('async function saveNoFilterStripAsync(job)')].join('\n'), c);
  return c;
}

{ // the report itself
  const c = booth(), p = c.showQRForCurrentPhoto();
  c.resetForNextGuest();                      // Done, before the save has drawn the file
  assert.equal(c.state, 'result', 'Done waits');
  await p; await wait(20);
  assert.deepEqual(c.log.slice(0, 3), ['save guest ["a","b"]', 'solo shots looked after', 'cleared'], c.log.join(' | '));
  assert.equal(c.state, 'idle', 'and is carried out by itself');
  ok('Done the moment the result appears: the guest\'s own template and photos are saved, then the booth clears');
}
{ // several Dones are one Done; the next guest waits too
  const c = booth(), p = c.showQRForCurrentPhoto(); let next = false;
  c.resetForNextGuest(); c.resetForNextGuest(); c.pbKeepWait().then(() => { next = c.state; });
  await p; await wait(20);
  assert.equal(c.log.filter((x) => x === 'cleared').length, 1); assert.equal(next, 'idle');
  await c.pbKeepWait();                       // nothing to wait for: at once
  ok('tapping Done twice clears once, and the next guest starts after that');
}
{ // cleared anyway (longest wait passed, or the session was deleted): nothing is saved under this guest's number
  const c = booth(), p = c.showQRForCurrentPhoto();
  c.pbKeepCancel(); c.resetForNextGuest(); await p; await wait(20);
  assert.deepEqual(c.log, ['cleared']);
  ok('a session that is gone is never saved as the empty Setup template');
}
{ // a printer that never answers cannot lock the booth
  const c = booth(); vm.runInContext('PB_KEEP_MAX_MS = 40;', c);
  c.pbKeepStart('print'); c.resetForNextGuest(); assert.equal(c.state, 'result'); await wait(80); assert.equal(c.state, 'idle');
  assert(/PB_KEEP_MAX_MS = 12000;/.test(KEEP));
  ok('Done never waits longer than the limit');
}
{ // save and print both hold, and an old token cannot end a newer hold
  const c = booth(), a = c.pbKeepStart('print'), b = c.pbKeepStart('print'), s = c.pbKeepStart('save');
  c.resetForNextGuest(); c.pbKeepEnd(a); c.pbKeepEnd(s); await wait(5); assert.equal(c.state, 'result'); c.pbKeepEnd(b); await wait(5); assert.equal(c.state, 'idle');
  c.state = 'result'; c.window._deskActiveCtx = {}; assert.equal(c.pbKeepStart('print'), null, 'the Photographer desk is not held');
  ok('Done waits for the save and for every print page');
}
{ // copy without filters
  for (const early of [false, true]) {
    const c = booth({ saveNoFilterCopy: true, filterKey: 'bw' }), p = c.showQRForCurrentPhoto();
    if (early) c.resetForNextGuest();
    await p; await wait(220);
    assert(c.log.includes('drawn again guest a-raw+b-raw'), c.log.join(' | ')); assert(c.log.includes('saved 7_guest_nofilter.jpg'));
    if (early) assert(c.log.indexOf('drawn again guest a-raw+b-raw') < c.log.indexOf('cleared'), 'drawn before the photos go');
  }
  const none = booth({ saveNoFilterCopy: true }); await none.showQRForCurrentPhoto(); await wait(200); assert(!none.log.some((x) => /nofilter/.test(x)));
  ok('the copy without filters is saved when the guest stays and when the guest taps Done at once; not when there was no filter');
}
{ // the print page: drawn before the server is asked, kept until the second printer has its page
  const pr = fn('async function printCurrentPhoto(auto, copies)');
  const built = pr.indexOf('pages = pbRealPrintRun('), asked = pr.indexOf('await reservePrints(per * n)'), gone = pr.indexOf('shotCanvases !== shotsToPrint');
  assert(gone > 0 && gone < built && built < asked, 'checked, drawn, then the print count');
  assert(/finally \{\s*if \(keepPhotos\) pbKeepEnd\(keepPhotos\);/.test(pr), 'the hold always ends');
  assert(/drawn: photosDone, shots: shotsToPrint/.test(pr));
  const sheets = async (leaves) => {
    const sent = [], c = {
      Promise, Object, Array, Math, state: 'result', shotCanvases: ['p1', 'p2'], printSize: '4x6', poolTurn: 0, activeExtraPrinters: () => [{ name: 'Second', mode: 'share' }],
      lapQueueRefresh: async () => { await wait(5); if (leaves) { c.state = 'idle'; c.shotCanvases = [null, null]; } }, lapQueueWaiting: () => -1, printerDiffersFromP1: () => true, stripTwoUp: () => false, sizedPhoto: () => false,
      withPrinterContext: (a, b, f) => f(), renderPrinterPagesForIndices: (nm, p, ix) => ix.map(() => nm + ' page of ' + c.shotCanvases[0]), printChunks: async (s, p, nm) => { sent.push(nm + ': ' + s.join()); return true; }
    };
    vm.createContext(c); vm.runInContext(fn('async function printSheets(all, paper, pname, opt)'), c);
    let drawn = 0; await c.printSheets(['first page', 'first page'], {}, 'First', { drawn: () => drawn++, shots: c.shotCanvases }); assert.equal(drawn, 1); return sent;
  };
  assert.deepEqual(await sheets(false), ['First: first page', 'Second: Second page of p1']);
  assert.deepEqual(await sheets(true), ['First: first page', 'Second: first page'], 'never a page drawn from cleared photos');
  const vh = fn('async function printViaHelper(pages, paper, name, opt)');
  assert(vh.indexOf('const explicitPaper') < vh.indexOf('await checkHelper('), 'the cut / whole choice is made before the first wait');
  ok('two printers sharing the work: the second one never prints the empty Setup template');
}
{ // the look before a save or a print
  const probe = (p2) => { const c = booth(); let i = 0; c.pbProbePhotos = () => (i++ ? p2 : { empty: [0, 1], blank: false }); c.pbTrimFrameMemory = () => { }; c.btViewBack = false; c.activeFrame = () => null; let redrawn = 0; return [c.pbEnsurePhotos('guest', {}, () => redrawn++, 'print'), redrawn]; };
  assert.deepEqual(probe({ empty: [], blank: false }), ['', 1], 'drawn again: fine'); assert.deepEqual(probe({ empty: [1], blank: false }), ['some', 1]); assert.deepEqual(probe({ empty: [0, 1], blank: false }), ['all', 1]); assert.deepEqual(probe(null), ['', 1]);
  const c = booth(); c.pbProbePhotos = () => null; assert.equal(c.pbEnsurePhotos('guest', {}, () => assert.fail(), 'save'), '', 'a check that cannot run never stops a print');
  c.shotCanvases = [null, null]; assert.equal(c.pbEnsurePhotos('guest', {}, () => { }, 'print'), 'all');
  assert(/pbEnsurePhotos\(layoutKey, srcCanvas, redrawSrc, 'save'\) === 'all'/.test(fn('async function uploadLayoutForQR(layoutKey, onRetry, opts)')) && /pbEnsurePhotos\(currentLayout, src,/.test(fn('function buildPrintCanvas(key)')));
  ok('empty photo boxes are drawn again once, and an empty template is not saved or printed');
}
{ // a guest's own print waits for a print that is still going out: it is not skipped, and it cannot lock the booth
  assert(/if \(auto === true && printing && state === 'result'[^\n]*\n\s*const turn = await pbPrintTurn\(\)/.test(fn('async function printCurrentPhoto(auto, copies)')), 'the automatic print asks for its turn before it gives up');
  assert(/\(printing \|\| pbGuestPrintNext\(\)\) && w < 100/.test(fn('async function pnRunSend(cv, opts)')), 'a reprint lets a guest\'s print go first');
  let c = booth({ printing: true, _pbAutoPrintPendingUntil: 0 }), t = c.pbPrintTurn(); await wait(10);
  assert.equal(c.pbGuestPrintNext(), true); c.resetForNextGuest(); assert.equal(c.state, 'result', 'Done waits for the print too');
  setTimeout(() => { c.printing = false; }, 150); const hold = await t; assert(hold, 'its turn'); assert.equal(c.pbGuestPrintNext(), false); assert.equal(c.state, 'result', 'the photos are still there');
  c.pbKeepEnd(hold); await wait(10); assert.equal(c.state, 'idle', 'then Done is carried out');
  c = booth({ printing: true, _pbAutoPrintPendingUntil: 0 }); vm.runInContext('PB_TURN_MAX_MS = 200', c); t = c.pbPrintTurn(); c.resetForNextGuest(); assert.equal(await t, null); await wait(10);
  assert.equal(c.state, 'idle'); assert(c.log.some((x) => /Session #7 was not printed/.test(x)), 'a print that could not be made is told');
  c = booth({ printing: true, _pbAutoPrintPendingUntil: 0 }); t = c.pbPrintTurn(); c.pbKeepCancel(); c.state = 'idle'; assert.equal(await t, null); assert(!c.log.some((x) => /not printed/.test(x)), 'a deleted session is not reported');
  // asked for twice (Sharing Station hand-over): one print, also when the first is still waiting
  c = booth({ printing: true, _pbAutoPrintPendingUntil: 0 }); assert.equal(c.pbPrintAskedTwice(), false); t = c.pbPrintTurn(); assert.equal(c.pbPrintAskedTwice(), true, 'the first one is waiting'); c.printing = false; c.pbKeepEnd(await t);
  assert.equal(c.pbPrintAskedTwice(), false); c.pbPrintedShots = c.shotCanvases; assert.equal(c.pbPrintAskedTwice(), true, 'it is being printed'); c.shotCanvases = [{}, {}]; assert.equal(c.pbPrintAskedTwice(), false, 'the next guest');
  assert(/state === 'result'[^\n]*!pbPrintAskedTwice\(\)/.test(fn('async function printCurrentPhoto(auto, copies)')) && /printing = true;\s*pbPrintedShots = shotCanvases;/.test(fn('async function printCurrentPhoto(auto, copies)')));
  // the reprint gives the booth's paper size back before it sends
  const send = fn('async function pnRunSend(cv, opts)'), back = send.indexOf('if (isHelperRoute) { printSize = oldSize; sizeBorrowed = false; }'), go = send.indexOf('await printChunks('); assert(back > 0 && go > back); assert(!/await/.test(send.slice(send.indexOf('printSize = sizeKey;'), back)), 'nothing waits while the size is borrowed');
  ok('a guest\'s own print waits its turn behind a reprint or a slow print, and a print that could not be made is told');
}
{ // reprints: the photo's own printer, whatever template is open
  const store = {}, c = {
    Object, Array, JSON, String, Math, DESKTOP: true, localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }, rawFolderKey: () => 'Event', reprintSyncExternalConfig() { },
    printSize: '4x6', printerMap: { '4x6': 'HiTi P525', 'strip:4x6': 'HiTi Secondary' }, helper: { ok: true, printers: ['HiTi P525', 'HiTi Secondary', 'Epson'] }, lanStationActive: () => false, isReceiptPaper: (k) => /receipt/.test(k),
    printSettings: () => ['4x6', '2x6', 'receipt80'], paperFor: (k) => ({ '4x6': { w: 101.6, h: 152.4 }, '2x6': { w: 50.8, h: 152.4 }, receipt80: { w: 72, h: 200, receipt: true } })[k], open: 'strip', forcedPrinterName: () => '',
    printerFor: (k) => c.printerMap[(c.open === 'strip' ? 'strip:' : '') + k], isDoubleStripDesign: () => c.open === 'sheet', currentLayout: 'myframe', keychainMode: () => c.open === 'keychain', keychainFrames: () => [{}, {}]
  };
  vm.createContext(c); vm.runInContext([line('function isCutQueueName(n)'), fn('function wholePrinterFor(key)'), AUTO].join('\n'), c);
  const plain = (o) => JSON.parse(JSON.stringify(o));
  c.open = '4r'; let t = c.rpLiveTarget(); c.rpInfoPut('1_myframe.jpg', t.s, t.p); c.open = 'strip'; t = c.rpLiveTarget(); c.rpInfoPut('2_strip.jpg', t.s, t.p); c.rpInfoPut('3_myframe.jpg', '4x6', 'HiTi Secondary');
  assert.equal(c.printerFor('4x6'), 'HiTi Secondary', 'a strip template is open on the booth');
  assert.deepEqual(plain(c.rpFillOpts({ copies: 2 }, '1_myframe.jpg', 3000, 4500, true)), { copies: 2, size: '4x6', printer: 'helper:HiTi P525' }, 'the 4R is not cut');
  assert.equal(c.rpFillOpts({}, '2_strip.jpg', 1000, 3000, true).printer, 'helper:HiTi Secondary');
  assert.equal(c.rpFillOpts({}, '3_myframe.jpg', 3000, 4500, true).printer, 'helper:HiTi Secondary', 'a 4x6 sheet of two strips goes back to the printer that cuts it');
  assert.equal(c.rpFillOpts({}, 'old.jpg', 4500, 3000, true).printer, 'helper:HiTi P525', 'an older landscape 4R, by its shape'); assert.equal(c.rpFillOpts({}, 'old.jpg', 1000, 3000, true).printer, 'helper:HiTi Secondary');
  assert.equal(c.rpFillOpts({}, '3_myframe.jpg', 3000, 4500, false).printer, 'helper:HiTi P525', 'another event\'s file with the same name does not use this event\'s memory');
  assert.deepEqual(plain(c.rpFillOpts({ printer: 'helper:Epson' }, '1_myframe.jpg', 3000, 4500, true)), { printer: 'helper:Epson', size: '4x6' }, 'the operator\'s choice stays');
  assert.equal(c.rpFillOpts({}, 'x_receipt.jpg', 576, 1700, true).size, 'receipt80');
  c.helper.printers = ['HiTi Secondary']; assert.equal(c.rpResolve('1_myframe.jpg', 3000, 4500, true).printer, '', 'a printer that is no longer there is not used');
  for (let i = 0; i < 700; i++) c.rpInfoPut('f' + i + '.jpg', '4x6', 'A'); assert.equal(Object.keys(JSON.parse(store.pb_reprint_info).Event).length, 600); assert.equal(Object.keys(c.rpInfoRecent(120)).length, 120);
  assert(/rpFillOpts\(j\.opts, j\.file/.test(fn('async function pnPoll()')));
  // two strips saved as one 4x6 sheet are cut again; a 4R never is, and not on another paper
  c.helper.printers = ['HiTi P525', 'HiTi Secondary', 'Epson']; c.open = 'sheet'; assert.equal(c.rpLiveTarget().k, 1); c.open = '4r'; assert.equal(c.rpLiveTarget().k, 0);
  c.rpInfoPut('7_myframe.jpg', '4x6', 'HiTi Secondary', { k: 1 });
  assert.equal(c.rpFillOpts({}, '7_myframe.jpg', 3000, 4500, true).cut, true); assert.equal(c.rpFillOpts({ size: '4x6', printer: 'helper:Epson' }, '7_myframe.jpg', 3000, 4500, true).cut, true);
  assert.equal(c.rpFillOpts({ size: '2x6' }, '7_myframe.jpg', 3000, 4500, true).cut, undefined); assert.equal(c.rpFillOpts({}, '7_myframe.jpg', 3000, 4500, false).cut, undefined); c.rpInfoPut('8_myframe.jpg', '4x6', 'HiTi P525', { k: 0 }); assert.equal(c.rpFillOpts({}, '8_myframe.jpg', 3000, 4500, true).cut, undefined);
  // what the phone shows about a photo
  Object.assign(c, { filterKey: 'bw', softSkin: true, filterLabel: (k) => ({ bw: 'Black & white' })[k], activeFrame: () => ({ name: 'Christmas' }), layoutDef: () => ({ name: 'Strip' }), lapQ: {}, lapQueueNames: () => [] });
  assert.deepEqual(plain(c.rpLiveLook('myframe')), { t: 'Christmas', f: 'Black & white + soft skin' }); c.filterKey = 'none'; c.softSkin = false; assert.deepEqual(plain(c.rpLiveLook('strip')), { t: 'Strip', f: '' });
  c.rpInfoPut('9_myframe.jpg', '4x6', '', c.rpLiveLook('myframe')); c.rpSessionFile(9, '9_myframe.jpg'); c.rpSessionFile(10, '10_myframe.jpg');
  c.rpNotePrinted(9, '4x6', 'HiTi P525', 2); c.rpNotePrinted(9, '4x6', 'HiTi P525', 1); c.rpNotePrinted(8, '2x6', 'Other', 5);
  t = plain(c.rpInfoGet('9_myframe.jpg')); assert(t.at > 0); delete t.at; assert.deepEqual(t, { s: '4x6', p: 'HiTi P525', t: 'Christmas', f: '', c: 3 }, 'copies add up; another session\'s print does not count');
  c.helper.printers = ['HiTi P525', 'Epson']; c.lapQueueRefresh = async (n) => { c.asked = plain(n); c.lapQ['HiTi P525'] = { waiting: 2, state: 'printing', error: '', at: Date.now() }; c.lapQ.Epson = { waiting: 0, state: 'offline', error: '', at: Date.now() }; };
  assert.deepEqual(plain(await c.rpPhonePrinters('Epson')), { ok: true, printers: [{ p: 'Epson', w: 0, e: 'Offline' }, { p: 'HiTi P525', w: 2, e: '' }, { p: 'HiTi Secondary', w: -1, e: 'Not found on the laptop' }] });
  assert.deepEqual(c.asked, ['Epson', 'HiTi P525'], 'only printers that are there are asked'); c.helper = null; assert.equal((await c.rpPhonePrinters('')).printers[0].w, -1, 'no answer = nothing is claimed');
  ok('a reprint goes to the printer the photo was made for, older photos by their shape, and the operator\'s own choice wins');
}
console.log('OK: result keep & reprint printer (' + n + ' groups).');
