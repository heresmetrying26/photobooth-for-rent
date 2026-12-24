// Run: node desktop/test/test-selphy-windows-usb.mjs
// Canon SELPHY over USB on Windows without a Windows print driver: through usbprint.sys (mocked bridge), with libusb as the fallback.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setUsbBackend, setWinUsbPrintBridge, probeUsbPrinters, usbSelphyPrint } from '../lib/usbipp.mjs';
import { createWinPrintWorker, WIN_PRINT_WORKER_PS } from '../lib/winprint-worker.mjs';

const GUID = '#{28d78fad-5a12-11d1-ae5b-0000f803a8c2}';
const PATH0 = '\\\\?\\usb#vid_04a9&pid_3302&mi_00#6&1a2b&0&0000' + GUID;
const PATH1 = '\\\\?\\usb#vid_04a9&pid_3302&mi_01#6&1a2b&0&0001' + GUID;
const FAST = { pollMs: 0, idleTimeoutMs: 2000, printTimeoutMs: 3000, answerTimeoutMs: 30, startTimeoutMs: 40 };
const CYCLE = [0x02, 0x04, 0x08, 0x10, 0x20, 0x01];
const st = (status, err = 0) => { const b = Buffer.alloc(12); b[0] = status; b[2] = err; return b; };

// The CP1500's real USB layout: interface 0 = 7/1/2 + 7/1/4, interface 1 = vendor + 7/1/4. Windows holds it, so libusb cannot open it.
const eps = (o, i) => [{ bmAttributes: 2, bEndpointAddress: o }, { bmAttributes: 2, bEndpointAddress: i }];
const alt = (num, a, cls, sub, proto, e) => ({ bInterfaceNumber: num, bAlternateSetting: a, bInterfaceClass: cls, bInterfaceSubClass: sub, bInterfaceProtocol: proto, endpoints: e });
const cp1500 = () => ({
  busNumber: 1, deviceAddress: 8,
  deviceDescriptor: { idVendor: 0x04a9, idProduct: 0x3302, iProduct: 2, iManufacturer: 1 },
  configDescriptor: { interfaces: [
    [alt(0, 0, 7, 1, 2, eps(0x01, 0x82)), alt(0, 1, 7, 1, 4, eps(0x01, 0x82))],
    [alt(1, 0, 255, 0, 0, eps(0x05, 0x86)), alt(1, 1, 7, 1, 4, eps(0x05, 0x86))]
  ] },
  open() { throw new Error('LIBUSB_ERROR_NOT_FOUND'); },
  close() { }
});

function makeBridge({ paths = [PATH0], openError = '', busyOpens = 0, reads = () => st(0x01) } = {}) {
  const s = { opens: [], jobs: [], closed: 0, readsAfterJob: 0 };
  return {
    s,
    async usbPrintList() { return paths.map((path) => ({ path, vid: 0x04a9, pid: 0x3302, serial: '' })); },
    async usbRawOpen(o) {
      s.opens.push(o);
      if (s.opens.length <= busyOpens) throw new Error('Could not open Windows USB printer port (Win32 error 32).');
      if (openError) throw new Error('Exception calling "RawOpen" with "5" argument(s): "' + openError + '"');
      return { session: 7, devicePath: o.devicePath || PATH0, protocolBefore: 4, protocol: 2 };
    },
    async usbRawRead(id) { assert.equal(id, 7); return reads(s); },
    async usbRawWrite(id, file) { const b = readFileSync(file); s.jobs.push(b); s.readsAfterJob = 0; return b.length; },
    async usbRawClose(id) { assert.equal(id, 7); s.closed++; return true; }
  };
}
const printing = (s) => st(s.jobs.length ? CYCLE[Math.min(s.readsAfterJob++, CYCLE.length - 1)] : 0x01);

async function withBridge(opts, fn, devs = [cp1500()]) {
  const bridge = makeBridge(opts);
  setUsbBackend({ getDeviceList: () => devs });
  setWinUsbPrintBridge(bridge, { mock: true });
  try {
    const found = await probeUsbPrinters({ platform: 'win32' });
    await fn(found, bridge.s);
  } finally { setWinUsbPrintBridge(null); setUsbBackend(null); }
}
const jobs = [Buffer.from('page one'), Buffer.from('page two')];

await withBridge({ paths: [PATH1, PATH0], reads: printing }, async (found, s) => {
  assert.equal(found.length, 1);
  assert.equal(found[0].winUsbPrintPath, PATH0, 'the part with the normal printer channel (mi_00) is used, not mi_01');
  const lines = [];
  const r = await usbSelphyPrint(found[0], jobs, { ...FAST, log: (m) => lines.push(m) });
  assert.deepEqual(r, { ok: true, pages: 2 });
  assert.equal(s.opens.length, 1);
  assert.equal(s.opens[0].protocol, 2, 'asks Windows for the normal two-way mode, not IPP over USB');
  assert.equal(s.opens[0].mi, 0);
  assert.deepEqual(s.jobs.map(String), ['page one', 'page two']);
  assert.equal(s.closed, 1);
  assert.match(lines.join('\n'), /mode 4 -> 2/);
  console.log('PASS: a CP1500 that Windows has no print driver for prints through the Windows USB printer port');
});

await withBridge({ reads: printing }, async (found) => {
  assert.equal(found.length, 1);
  assert.equal(found[0].name, 'Canon SELPHY CP1500');
  assert.equal(found[0].hasSelphyUsb, true);
  console.log('PASS: the SELPHY is still found when libusb sees no printers at all');
}, []);

await withBridge({ reads: () => st(0x01, 0x06) }, async (found, s) => {
  await assert.rejects(usbSelphyPrint(found[0], jobs, FAST), /Ink cassette empty/);
  assert.equal(s.jobs.length, 0);
  assert.equal(s.closed, 1, 'the port is closed after an error');
});
await withBridge({ reads: () => null }, async (found, s) => {
  await assert.rejects(usbSelphyPrint(found[0], jobs, FAST), /does not answer/);
  assert.equal(s.jobs.length, 0, 'no photo is sent to a printer that does not answer');
  assert.equal(s.closed, 1);
});
await withBridge({ reads: () => st(0x01) }, async (found, s) => {
  await assert.rejects(usbSelphyPrint(found[0], jobs, FAST), /did not start printing/);
  assert.equal(s.jobs.length, 1, 'the next page is not sent');
});
await withBridge({ reads: () => st(0x10) }, async (found, s) => {
  await assert.rejects(usbSelphyPrint(found[0], jobs, { ...FAST, idleTimeoutMs: 1000 }), /stayed busy/);
  assert.equal(s.jobs.length, 0);
});
{
  // Another printer keeps the Windows worker busy while this photo prints: the booth must not call a finished print a failure.
  let held = false;
  await withBridge({ reads: async (s) => { if (s.jobs.length && !held) { held = true; await new Promise((r) => setTimeout(r, 80)); } return st(0x01); } }, async (found) => {
    const r = await usbSelphyPrint(found[0], [jobs[0]], { ...FAST, printTimeoutMs: 2000, maxGapMs: 50 });
    assert.equal(r.ok, true);
  });
}
console.log('PASS: empty ink, no answer, no start and a busy printer each give their own message, and the port is closed');

{
  let bad = 0;
  await withBridge({ reads: (s) => { if (s.jobs.length && bad++ === 1) throw new Error('USBPRINT_READ_FAILED'); return printing(s); } }, async (found) => {
    assert.equal((await usbSelphyPrint(found[0], [jobs[0]], FAST)).ok, true, 'one failed status question does not fail the print');
  });
  await withBridge({ reads: (s) => { if (s.jobs.length) throw new Error('USBPRINT_READ_FAILED'); return st(0x01); } }, async (found, s) => {
    await assert.rejects(usbSelphyPrint(found[0], [jobs[0]], FAST), /USB connection to the Canon SELPHY stopped/);
    assert.equal(s.jobs.length, 1);
    assert.equal(s.closed, 1);
  });
  console.log('PASS: one USB hiccup is forgiven, a pulled cable is reported');
}

await withBridge({ busyOpens: 3, reads: printing }, async (found, s) => {
  assert.equal((await usbSelphyPrint(found[0], [jobs[0]], { ...FAST, openRetryMs: 1 })).ok, true);
  assert.equal(s.opens.length, 4);
});
await withBridge({ busyOpens: 99 }, async (found, s) => {
  await assert.rejects(usbSelphyPrint(found[0], [jobs[0]], { ...FAST, openRetryMs: 1 }), /Close other photo or printer programs/);
  assert.equal(s.opens.length, 5);
  assert.equal(s.jobs.length, 0);
});
console.log('PASS: waits for a port that is busy for a moment, and gives up with a clear message when it stays busy');

await withBridge({ openError: 'USBPRINT_NOT_FOUND' }, async (found) => {
  await assert.rejects(usbSelphyPrint(found[0], jobs, FAST), (e) => /LIBUSB_ERROR_NOT_FOUND/.test(e.message) && /another USB port/.test(e.message) && /Wi-Fi/.test(e.message) && !/system printer/.test(e.message));
});
await withBridge({ openError: 'USBPRINT_PROTOCOL:4>4' }, async (found, s) => {
  await assert.rejects(usbSelphyPrint(found[0], jobs, FAST), /another USB mode/);
  assert.equal(s.jobs.length, 0);
});
console.log('PASS: without a Windows port it tries libusb, and the advice fits Windows 11');

assert.match(WIN_PRINT_WORKER_PS, /IOCTL_USBPRINT_GET_PROTOCOL = 0x00220044/);
assert.match(WIN_PRINT_WORKER_PS, /IOCTL_USBPRINT_SET_PROTOCOL = 0x00220048/);
if (process.platform === 'win32') {
  // The real worker and its C# on this Windows computer (no printer needed).
  const worker = createWinPrintWorker();
  try {
    await assert.rejects(worker.usbRawOpen({ vid: 0x04a9, pid: 0x0001, mi: 0 }), /USBPRINT_NOT_FOUND/);
    await assert.rejects(worker.usbRawRead(999), /USBPRINT_SESSION_GONE/);
    assert.equal(await worker.usbRawClose(999), true);
    console.log('PASS: the real Windows worker compiles and answers');
  } finally { worker.stop(); }
}
console.log('OK');
