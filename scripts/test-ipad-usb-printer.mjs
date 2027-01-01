// iPad app, USB printer build: a DNP RX1 on a cable (ios/usbprinter). Opens the real protected/booth.html with a stand-in iPad app
// and the real page script from DnpUsbPrinter.swift: finding the printer, printing, cutting strips, errors, and a pulled cable.
//   node scripts/test-ipad-usb-printer.mjs   (exit 1 on a problem)
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const swift = readFileSync(join(ROOT, 'ios', 'usbprinter', 'app', 'DnpUsbPrinter.swift'), 'utf8');
let bad = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error('FAIL: ' + m); } };
let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('SKIP: page checks need Playwright'); process.exit(0); }
const HOOK = 'setTimeout(wireGuestDecorInteractions, 0);';
ok(built.split(HOOK).length === 2, 'test hook not found in the page');

// From the app's source, so the test follows it.
const message = /static let message = "(\w+)"/.exec(swift)[1];
const pageScript = /static let pageScript = """\n([\s\S]*?)\n    """/.exec(swift)[1].replace('\\(message)', message);
const ids = /printerId = "([^"]+)", helpId = "([^"]+)"/.exec(swift);
const names = /here \? "([^"]+)" : "([^"]+)"/.exec(swift);
ok(ids && names && pageScript.includes('printDnp'), 'could not read DnpUsbPrinter.swift');

const PB = { ios: true, offline: true, type: 'rental', exp: Date.now() + 9e9, folderKey: 'test', extras: {}, print: { enabled: true, sizes: ['4x6', '2x6'] }, desktop: { v: '1.1.140', os: 'ios', appMode: 'offline', online: false } };
// The stand-in iPad app. window.__plug(true/false) = the cable; window.__sent = what the page asked the app to do.
const app = `window.__PB=${JSON.stringify(PB)};window.__sent=[];window.__here=false;window.__answer=null;
  window.webkit={messageHandlers:{${message}:{postMessage:function(m){window.__sent.push(m);
    if(m.op==='print')setTimeout(function(){window.__PBNetResult(Object.assign({job:m.job,ok:true},window.__answer||{}))},60)}}}};
  window.__entry=function(){var h=window.__here,id=h?${JSON.stringify(ids[1])}:${JSON.stringify(ids[2])};return{id:id,ip:id,usb:true,ipp:false,raw:false,escpr:false,epsonL:false,escp2:false,canon:false,selphy:false,
    noDriver:false,borderless:false,bcap:false,qualities:[],colorModes:[],mediaTypes:[],name:h?${JSON.stringify(names[1])}:${JSON.stringify(names[2])},dnp:h,dnpModel:h?'DS-RX1':'',needsPermission:!h,vid:h?4931:0,pid:h?5:0}};
  window.__plug=function(on){window.__here=on;window.dispatchEvent(new Event('pb-net-change'))};
  window.__PBNet={list:function(){return JSON.stringify({printers:[window.__entry()],scanning:false,addNote:''})},supportsScan:function(){return true},scan:function(){return 'ok'},addByIp:function(){return 'ok'},forgetIp:function(){}};
  window.__PBPrint={print:function(){window.__sent.push({op:'airprint'});return '{"ok":true}'},savedAirPrint:function(){return '{}'}};
  window.__PBLocal={drive:function(){return '{"ok":true}'},driveAsync:function(){return Promise.resolve('{"ok":true}')},saveImage:function(){return true},saveImageAsync:function(){return Promise.resolve('{"ok":true}')},
    lanBase:function(){return ''},localBase:function(){return ''},photosPath:function(){return 'Files'},isOnline:function(){return false},isCellular:function(){return false}};
  ${pageScript}`;
const html = built.replace('</head>', () => '<script>' + app + '</script></head>').replace(HOOK, () => HOOK + '\nwindow.__ev = function (s) { return eval(s); };');
const srv = http.createServer((q, r) => { if (q.url === '/') { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html); } else { r.statusCode = 404; r.end('{}'); } });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });

try {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, permissions: ['camera', 'microphone'] });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => ok(false, 'page error: ' + String(e).slice(0, 200)));
  await p.route((u) => /^https?:$/.test(u.protocol) && u.hostname !== '127.0.0.1', (r) => r.abort());
  await p.goto('http://127.0.0.1:' + srv.address().port + '/');
  await p.waitForFunction(() => window.__ev); await p.waitForTimeout(900);
  const ev = (s) => p.evaluate((x) => window.__ev(x), s);
  const until = async (s, ms = 6000) => { for (let t = 0; t < ms; t += 100) { if (await ev(s)) return true; await p.waitForTimeout(100); } return false; };
  const sent = () => p.evaluate(() => window.__sent.splice(0));
  const line = (name) => `[...document.querySelectorAll('#wifiPrinterList button')].find(function (b) { return b.textContent.includes(${JSON.stringify(name)}); })`;
  const size = (m) => p.evaluate(async (d) => { const i = new Image(); i.src = d; await i.decode(); return [i.width, i.height]; }, JSON.parse(m.pagesJson)[0]);
  await ev('leaveStartScreen(); 0');
  ok(await ev('IOS_APP') === true, 'the page knows it is the iPad app');
  // Before the driver is on or the cable is in: one line that explains what to do.
  await ev(`printSize = '4x6'; wifiRenderList(wifiList()); 0`);
  ok(await ev(line(names[2]) + `?.textContent.includes('Tap to allow USB access')`), 'without a printer the list shows the help line');
  await ev(line(names[2]) + '.click(); 0');
  ok(JSON.stringify(await sent()) === '[{"op":"help"}]', 'tapping it asks the app for its help');
  ok(await ev('!wifiPrinter'), 'the help line is not picked as a printer');

  // Plugged in: the line becomes the printer by itself, and can be picked.
  await p.evaluate(() => window.__plug(true));
  ok(await until('!!' + line(names[1]) + ' && !' + line(names[2])), 'plugged in: the list shows the printer');
  await ev(line(names[1]) + '.click(); 0');
  ok(await ev('wifiPrinter && wifiPrinter.dnp && wifiPrinter.usb && wifiPrinter.ip === ' + JSON.stringify(ids[1])), 'the printer is picked');

  // A test page.
  await sent(); await ev('wifiTestPrint(); 0');
  ok(await until('window.__sent.some(function (m) { return m.op === "print"; })'), 'a test page reaches the app');
  let m = (await sent()).find((x) => x.op === 'print') || {};
  ok(Math.round(m.widthMm) === 102 && Math.round(m.heightMm) === 152 && m.copies === 1, 'test page: 4x6 paper, got ' + m.widthMm + ' x ' + m.heightMm);
  ok(m.pagesJson && String(await size(m)) === '1200,1800', 'test page: a 1200 x 1800 picture');

  // A 4R photo is not cut, a sheet of two strips is.
  const print = async (mark) => {
    await ev(`(function () { var c = document.createElement('canvas'); c.width = 1200; c.height = 1800; c.getContext('2d').fillRect(0, 0, 600, 1800); ${mark}
      window.__done = null; printViaWifi([c], paperFor('4x6')).then(function () { window.__done = 'ok'; }, function (e) { window.__done = e.message; }); })(); 0`);
    await until('window.__done');
    return { done: await ev('window.__done'), all: await sent() };
  };
  await ev(`setLayout('grid4'); printSize = '4x6'; 0`); await p.waitForTimeout(300);
  ok(await ev(`currentLayout === 'grid4' && !stripTwoUp('4x6')`), 'a 4R template is open');
  let r = await print('');
  ok(r.done === 'ok' && r.all.length === 1 && !JSON.parse(r.all[0].optionsJson).stripCut, 'a 4R photo: one print, not cut');
  r = await print('c._pbAutoTwoUp4x6 = true;');
  ok(r.done === 'ok' && r.all.length === 1 && JSON.parse(r.all[0].optionsJson).stripCut === true, 'two strips: one print, cut');

  // The printer's own message reaches the booth, and Apple's print sheet stays shut: it can't reach a printer on a cable.
  await p.evaluate(() => { window.__answer = { ok: false, error: 'DNP printer: Paper end. Load a new paper roll.' }; });
  r = await print('');
  ok(/Paper end/.test(r.done) && !r.all.some((x) => x.op === 'airprint'), 'paper end: the booth gets the message, got ' + r.done);
  ok(await ev('iosSkipAirPrintFallback(wifiPrinter)') === true, 'no AirPrint sheet after a failed DNP print');
  ok(await ev(`iosSkipAirPrintFallback({ ip: '192.168.1.9', ipp: true, name: 'Canon SELPHY CP1500' })`) === false, 'other printers keep the AirPrint sheet as before');
  await p.evaluate(() => { window.__answer = null; });

  // Cable out: prints wait, and go out once when it is back.
  await p.evaluate(() => window.__plug(false));
  ok(await ev('pwUsbHere(wifiPrinter)') === false, 'cable out: the page knows the printer is gone');
  ok(await ev(`(function () { window.__runs = 0; return pwHoldUsb(wifiPrinter, 'test', function () { window.__runs++; return Promise.resolve(); }, function () {}); })()`) === true, 'cable out: the print is kept');
  await p.waitForTimeout(700);
  ok(await ev('window.__runs') === 0, 'cable out: nothing is sent');
  await p.evaluate(() => window.__plug(true));
  await until('pwUsbHere(wifiPrinter) && window.__runs > 0', 9000); await p.waitForTimeout(1500);
  ok(await ev('window.__runs') === 1, 'cable back: the kept print goes out once, got ' + await ev('window.__runs'));
  await ctx.close();
} finally { await browser.close(); srv.close(); }
console.log(bad ? bad + ' of ' + n + ' checks failed' : 'OK: ' + n + ' checks passed');
process.exit(bad ? 1 : 0);
