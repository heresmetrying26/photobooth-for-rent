// A photo the printer never confirmed may already be printing: the booth page must not put it on paper a second time.
// Runs the page's own functions with stand-ins. Run: node scripts/test-one-photo-one-sheet.mjs
// (The Android side, one photo = one sheet, is android/tests/ipp-send-once/run.sh.)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const page = rd('protected/src/booth.src.html');
const kt = rd('android/app/src/main/java/com/photobooth4u/booth/NetPrintBridge.kt');
let n = 0;
const check = (name, fn) => { fn(); n++; console.log('PASS: ' + name); };
const fn = (name) => {
  const i = page.indexOf('function ' + name + '(');
  assert.ok(i > 0, name + ' is in the page');
  let d = 0, j = page.indexOf('{', i);
  for (; j < page.length; j++) { if (page[j] === '{') d++; else if (page[j] === '}' && --d === 0) break; }
  return page.slice(i, j + 1);
};
const sent = /MAY_HAVE_PRINTED = "([^"]+)"/.exec(kt);
assert.ok(sent, 'NetPrintBridge.kt has the "may have printed" message');
const MAYBE = sent[1];

const load = (ios) => {
  const log = { toasts: [], dialogs: 0 };
  const run = new Function('IOS_APP', 'showToast', 'window', 'pbEncodePrintDataUrls', 'iosSkipAirPrintFallback',
    fn('printMayBeOut') + '\n' + fn('queuedPrintFailed') + '\nreturn { printMayBeOut, queuedPrintFailed };');
  const f = run(ios, (m) => log.toasts.push(m), { __PBPrint: { print: () => { log.dialogs++; return '{"ok":true}'; } } }, () => ['data:'], () => false);
  return { ...f, log };
};

check('Android: an unconfirmed photo shows the message and does not open the print screen', () => {
  const b = load(false);
  b.queuedPrintFailed('USB print failed: ' + MAYBE, [], { w: 101.6, h: 152.4, name: '4R' }, { usb: true });
  assert.equal(b.log.dialogs, 0);
  assert.match(b.log.toasts[0], /Look at the printer first/);
});
check('Android: the page giving up after two minutes counts as unconfirmed too', () => {
  const b = load(false);
  b.queuedPrintFailed('USB print failed: The printer took too long to answer.', [], { w: 101.6, h: 152.4 }, { usb: true });
  assert.equal(b.log.dialogs, 0);
});
check('Android: a photo that was turned away still goes to the print screen, so it is not lost', () => {
  for (const why of ['The printer refused the photo (code 0x40b).', 'The printer is still busy with the previous photo (code 0x507).', 'Could not reach printer at 192.168.1.9: it refused the connection on port 631.']) {
    const b = load(false);
    b.queuedPrintFailed('USB print failed: ' + why, [], { w: 101.6, h: 152.4 }, { usb: true });
    assert.equal(b.log.dialogs, 1, why);
  }
});
check('iPad: unchanged', () => {
  const b = load(true);
  b.queuedPrintFailed('Wi-Fi print failed: The printer took too long to answer.', [], { w: 101.6, h: 152.4 }, { usb: false });
  assert.equal(b.log.dialogs, 1);
});
check('an unconfirmed photo is not held for when the USB printer is back', () => {
  const holds = page.match(/^.*pwHoldUsb\(wp, label, w(?:Held)?Run, w(?:Held)?Fail\)\) return;.*$/gm) || [];
  assert.equal(holds.length, 2);
  for (const l of holds) assert.ok(l.includes('!printMayBeOut(wErr)'), l.trim());
});
check('without the print queue it is not sent to the print screen either', () => {
  const i = page.indexOf('if (printMayBeOut(wErr)) {');
  assert.ok(i > 0 && page.slice(i, i + 260).includes('return maybeSent();'));
  assert.ok(i < page.indexOf('Opening the print dialog instead.', i));
});
const auto = () => {
  const b = { prints: 0, timers: [] };
  const run = new Function('b', 'setTimeout', `let _pbAutoPrintPendingUntil = 0, shotCanvases = [1]; var _pbAutoPrintAskedFor = null;
    const autoPrint = true, printSize = '4x6', printSettings = () => ['4x6'], sizeFitsLayout = () => true, defaultSessionPrintCopies = () => 1;
    const printCurrentPhoto = async () => { _pbAutoPrintPendingUntil = 0; b.prints++; };
    ${fn('maybeAutoPrint')}
    return { ask: maybeAutoPrint, nextGuest: () => { _pbAutoPrintPendingUntil = 0; shotCanvases = [2]; } };`);
  return Object.assign(b, run(b, (f) => b.timers.push(f)), { wait() { b.timers.splice(0).forEach((f) => f()); } });
};
check('auto-print asked twice at the end of a session (Sharing Station): one print', () => {
  const b = auto(); b.ask(); b.ask(); b.wait();
  assert.equal(b.prints, 1);
});
check('auto-print: the next guest gets a print too', () => {
  const b = auto(); b.ask(); b.wait(); b.nextGuest(); b.ask(); b.wait();
  assert.equal(b.prints, 2);
  const c = auto(); c.ask(); c.nextGuest(); c.ask(); c.wait();          // also when the first is still waiting
  assert.equal(c.prints, 2);
});
check('the built page has it', () => assert.ok(rd('protected/booth.html').includes('function printMayBeOut(')));
console.log('OK: ' + n + ' checks passed');
