// Verifies TSPL2 / CPCL Bluetooth thermal encoding, Qirui QR-368BT auto-detection,
// BLE characteristic preference, and iOS/Android bridge wiring.
// Run from repo root:
//   node scripts/test-bt-thermal-tspl.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const booth = readFileSync('protected/booth.html', 'utf8');
const btMjs = readFileSync('protected/src/bt-thermal.mjs', 'utf8');
const btPub = readFileSync('public/src/bt-thermal.mjs', 'utf8');
const swiftBridge = readFileSync('ios/photobooth4u/BtPrinterBridge.swift', 'utf8');
const swiftRoving = readFileSync('ios/roving/RovingPrinterManager.swift', 'utf8');
const ktBridge = readFileSync('android/app/src/main/java/com/photobooth4u/booth/BTBridge.kt', 'utf8');

assert.equal(btMjs, btPub, 'protected/src/bt-thermal.mjs and public/src/bt-thermal.mjs must stay identical');

// Extract inline bt-thermal IIFE from generated protected/booth.html
const btStart = booth.indexOf('<!-- Bluetooth thermal receipt printer (tablet path) -->');
assert.ok(btStart > 0, 'could not locate inline bt-thermal block in protected/booth.html');
const scriptOpen = booth.indexOf('<script>', btStart) + '<script>'.length;
const scriptClose = booth.indexOf('</script>', scriptOpen);
const btInline = booth.slice(scriptOpen, scriptClose);

function makeCanvas(w, h, paintFn) {
  const data = new Uint8ClampedArray(w * h * 4);
  data.fill(255);
  if (paintFn) paintFn(data, w, h);
  return {
    width: w,
    height: h,
    _data: data,
    getContext() {
      return {
        fillStyle: '#fff',
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        fillRect(x, y, rw, rh) {
          const v = this.fillStyle === '#000000' ? 0 : 255;
          for (let yy = Math.max(0, y); yy < Math.min(h, y + rh); yy++) {
            for (let xx = Math.max(0, x); xx < Math.min(w, x + rw); xx++) {
              const i = (yy * w + xx) * 4;
              data[i] = data[i + 1] = data[i + 2] = v;
              data[i + 3] = 255;
            }
          }
        },
        drawImage(src) {
          if (src._data && src.width === w && src.height === h) data.set(src._data);
        },
        getImageData() { return { data }; },
        putImageData(id) { data.set(id.data); }
      };
    }
  };
}

function loadBt(source) {
  const store = new Map();
  const writes = [];
  const sandbox = {
    Math, Array, Object, Number, String, JSON, Date, Promise, Error, RegExp, Uint8Array, Uint8ClampedArray, Float32Array,
    setTimeout, clearTimeout,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); }
    },
    document: { createElement: () => makeCanvas(576, 16) },
    __BTBridge: {
      connect: () => JSON.stringify({ ok: true, name: 'QR-368BT_1A2B', proto: 'tspl', service: '0000ff00-0000-1000-8000-00805f9b34fb' }),
      write: (b64) => { writes.push({ kind: 'write', buf: Buffer.from(b64, 'base64') }); return '{"ok":true}'; },
      writePaced: (b64, chunk, delay) => { writes.push({ kind: 'writePaced', buf: Buffer.from(b64, 'base64'), chunk, delay }); return '{"ok":true}'; },
      disconnect: () => '{"ok":true}'
    }
  };
  sandbox.document.createElement = () => {
    const c = makeCanvas(1, 1);
    let _w = 1, _h = 1, _d = new Uint8ClampedArray(4).fill(255);
    const resize = () => { _d = new Uint8ClampedArray(_w * _h * 4).fill(255); c._data = _d; };
    Object.defineProperty(c, 'width', { get: () => _w, set: (v) => { _w = v; resize(); } });
    Object.defineProperty(c, 'height', { get: () => _h, set: (v) => { _h = v; resize(); } });
    c.getContext = () => ({
      fillStyle: '#fff',
      fillRect(x, y, rw, rh) {
        const v = this.fillStyle === '#000000' ? 0 : 255;
        for (let yy = Math.max(0, y); yy < Math.min(_h, y + rh); yy++) {
          for (let xx = Math.max(0, x); xx < Math.min(_w, x + rw); xx++) {
            const i = (yy * _w + xx) * 4;
            _d[i] = _d[i + 1] = _d[i + 2] = v; _d[i + 3] = 255;
          }
        }
      },
      drawImage(src) {
        if (src._data) {
          for (let yy = 0; yy < Math.min(_h, src.height); yy++) {
            for (let xx = 0; xx < Math.min(_w, src.width); xx++) {
              const si = (yy * src.width + xx) * 4, di = (yy * _w + xx) * 4;
              _d[di] = src._data[si]; _d[di + 1] = src._data[si + 1]; _d[di + 2] = src._data[si + 2]; _d[di + 3] = 255;
            }
          }
        }
      },
      getImageData: () => ({ data: _d }),
      putImageData: (id) => { _d.set(id.data); }
    });
    return c;
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return { api: sandbox._btThermal, store, writes, sandbox };
}

for (const [label, src] of [['booth.html', btInline], ['bt-thermal.mjs', btMjs]]) {
  const { api, store, writes, sandbox } = loadBt(src);

  // 1. Model detection
  for (const name of ['QR-368BT', 'QR-368BT_9A8D', 'QR-368BT_EA12', 'QR368BT', 'QR-368', 'IP-368BT', 'QIRUI-368', 'QRPRT', 'AiYin_1234', 'BY-368BT', 'BY-480BT_7B05', 'BEEPRT-368']) {
    assert.equal(api.isTsplDevice(name), true, `${label}: ${name} must be TSPL`);
    assert.equal(api.isCatDevice(name, '0000ae30-0000-1000-8000-00805f9b34fb', 'cat'), false, `${label}: ${name} must never be misclassified as cat`);
    assert.equal(api.isKnown58mmPrinter(name), false, `${label}: ${name} must not be forced to 58mm`);
  }
  for (const name of ['XP-80C', 'VOZY G80', 'VOZY P50', 'C19', 'LIOTOG', 'Qsprinter', 'QR-380A', 'QR-386C', 'QR-365', 'QR-888XBT_E', 'QR-348BT_E', 'TM-T82X']) {
    assert.equal(api.isTsplDevice(name), false, `${label}: ${name} must NOT be auto-TSPL`);
  }
  assert.equal(api.isCatDevice('C19', '', ''), true, `${label}: C19 stays cat`);

  // 2. effectiveCmd precedence & backwards compatibility
  const p = new api.BtThermal({ paperWidth: 576 });
  p._name = 'QR-368BT_99AA';
  p._serviceUuid = '0000ae30-0000-1000-8000-00805f9b34fb';
  p._proto = 'cat';
  assert.equal(p.effectiveCmd(), 'cpcl', `${label}: QR-368BT defaults to CPCL even on ae30`);
  // CPCL is automatic for the QR-368(BT) only; every other label printer keeps TSPL.
  for (const name of ['QR-368BT', 'QR-368BT_2B8A-BLE', 'QR-368BT_EA12', 'QR368BT', 'QR_368BT', 'QR-368']) {
    p._name = name; p._proto = 'tspl';
    assert.equal(api.isCpclLabelDevice(name), true, `${label}: ${name} must be CPCL`);
    assert.equal(p.effectiveCmd(), 'cpcl', `${label}: ${name} must print CPCL by itself, also when the app says tspl`);
  }
  for (const name of ['QR-368C', 'QR-3680', 'QR-368BT_E', 'IP-368BT', 'BY-368BT', 'BY-480BT_7B05', 'BEEPRT-368', 'AiYin_1234', 'QIRUI-368', 'QR-488BT', 'XP-80C', 'C19', '', null]) {
    assert.equal(api.isCpclLabelDevice(name), false, `${label}: ${name} must not change to CPCL`);
  }
  p._name = 'BY-480BT_7B05'; p._proto = '';
  assert.equal(p.effectiveCmd(), 'tspl', `${label}: BY-480BT stays TSPL`);
  p._name = 'QR-368BT_99AA';
  // TSPL saved by an older version (we told QR-368BT owners to pick it) is not a choice; TSPL picked now is.
  store.set('pb_bt_profile', JSON.stringify({ speed: 'auto', cmd: 'tspl' }));
  assert.equal(p.effectiveCmd(), 'cpcl', `${label}: old saved tspl on a QR-368BT must become CPCL`);
  p._name = 'AiYin_1234';
  assert.equal(p.effectiveCmd(), 'tspl', `${label}: saved tspl on another label printer stays`);
  p._name = 'QR-368BT_99AA';
  store.set('pb_bt_profile', JSON.stringify({ speed: 'auto', cmd: 'tspl', pick: true }));
  assert.equal(p.effectiveCmd(), 'tspl', `${label}: TSPL picked by hand now is kept`);
  store.set('pb_bt_profile', JSON.stringify({ speed: 'auto', cmd: 'cpcl' }));
  assert.equal(p.effectiveCmd(), 'cpcl', `${label}: explicit cpcl overrides auto-TSPL`);
  store.set('pb_bt_profile', JSON.stringify({ speed: 'auto', cmd: 'escpos' }));
  assert.equal(p.effectiveCmd(), 'raster', `${label}: explicit escpos forces ESC/POS`);
  store.set('pb_bt_profile', JSON.stringify({ speed: 'safe', cmd: 'raster' }));
  p._name = 'C19';
  assert.equal(p.effectiveCmd(), 'cat', `${label}: legacy saved cmd=raster preserves C19 cat auto-detect`);
  p._name = 'XP-80C'; p._serviceUuid = ''; p._proto = '';
  assert.equal(p.effectiveCmd(), 'raster', `${label}: XP-80C stays ESC/POS raster`);
  store.clear();

  // 3. TSPL2 BITMAP polarity, padding, and exact framing
  const c1 = makeCanvas(10, 8, (d, w) => {
    // pixel (0,0) black; rest white (including padding bits 10..15)
    d[0] = d[1] = d[2] = 0;
    // pixel (9,0) black -> second byte bit 1 cleared -> 0xBF
    const i9 = 9 * 4;
    d[i9] = d[i9 + 1] = d[i9 + 2] = 0;
    // pixel (0,7) black
    const iLast = 7 * w * 4;
    d[iLast] = d[iLast + 1] = d[iLast + 2] = 0;
  });
  const tBuf = Buffer.from(new api.TsplEncoder(576).encode(c1, 5).getBuffer());
  const expectedHdr = Buffer.from('SIZE 2 mm,16 mm\r\nREFERENCE 0,0\r\nGAP 0 mm,0 mm\r\nOFFSET 0 mm\r\nSET REPRINT OFF\r\nCLS\r\nBITMAP 0,0,2,8,0,');
  const expectedTail = Buffer.from('\r\nPRINT 1,1\r\nCLS\r\n');
  assert.ok(tBuf.subarray(0, expectedHdr.length).equals(expectedHdr), `${label}: TSPL header mismatch: ${tBuf.subarray(0, 80).toString('latin1')}`);
  const px = tBuf.subarray(expectedHdr.length, expectedHdr.length + 16);
  assert.equal(px[0], 0x7F, `${label}: TSPL (0,0) black must be 0x7F (0=black, 1=white)`);
  assert.equal(px[1], 0xBF, `${label}: TSPL (9,0) black with white padding bits must be 0xBF`);
  assert.equal(px[2], 0xFF, `${label}: TSPL white row must be 0xFF`);
  assert.equal(px[14], 0x7F, `${label}: TSPL (0,7) black must be 0x7F`);
  assert.ok(tBuf.subarray(expectedHdr.length + 16).equals(expectedTail), `${label}: TSPL trailer mismatch`);

  // 4. TSPL2 multi-page split on blank rows for tall receipt (2000 dots)
  const tall = makeCanvas(576, 2000, (d, w) => {
    for (let y = 0; y < 2000; y++) {
      if (y >= 1000 && y < 1020) continue; // blank gap between photos
      const i = y * w * 4;
      d[i] = d[i + 1] = d[i + 2] = 0;
    }
  });
  const tallStr = Buffer.from(new api.TsplEncoder(576).encode(tall, 0).getBuffer()).toString('latin1');
  assert.equal((tallStr.match(/PRINT 1,1\r\n/g) || []).length, 2, `${label}: 2000-dot receipt must split into 2 TSPL pages`);
  assert.ok(tallStr.includes('BITMAP 0,0,72,1016,0,') && tallStr.includes('BITMAP 0,0,72,984,0,'), `${label}: split must land inside blank gap aligned to 8 dots`);
  assert.ok(tallStr.includes('SIZE 72 mm,127 mm') && tallStr.includes('SIZE 72 mm,123 mm'), `${label}: feed=0 must add no tear room`);
  // No FEED, ever: on a continuous roll the QR-368BT rolled out blank paper after the photo. Tear room = a longer last page only.
  const tallFeed = Buffer.from(new api.TsplEncoder(576).encode(tall, 5).getBuffer()).toString('latin1');
  assert.ok(tallFeed.includes('SIZE 72 mm,127 mm') && tallFeed.includes('SIZE 72 mm,138 mm'), `${label}: 15 mm tear room must be on the last page only`);
  for (const s of [tBuf.toString('latin1'), tallStr, tallFeed]) assert.ok(!/(^|\n)(FEED|FORMFEED|HOME)\b/.test(s), `${label}: TSPL job must never feed by command`);

  // 4b. The printer must never print the last picture again by itself when new paper is put in (client, QR-368BT, 2027-01-02):
  // every page of a job turns auto-reprint off before its PRINT, and clears the picture from memory right after it.
  for (const [what, str] of [['one page', tBuf.toString('latin1')], ['two pages', tallStr]]) {
    const pages = str.split('PRINT 1,1\r\n');
    const after = pages.pop();
    assert.ok(pages.length >= 1, `${label}: ${what}: no PRINT found`);
    for (const pg of pages) assert.ok(pg.includes('\r\nSET REPRINT OFF\r\nCLS\r\nBITMAP '), `${label}: ${what}: a page is printed without SET REPRINT OFF`);
    assert.equal((str.match(/PRINT 1,1\r\nCLS\r\n/g) || []).length, pages.length, `${label}: ${what}: CLS must follow every PRINT`);
    assert.ok(after.startsWith('CLS\r\n'), `${label}: ${what}: the job must not end with the picture still in memory`);
    assert.ok(!/SET REPRINT ON/.test(str), `${label}: ${what}: auto-reprint must never be turned on`);
  }

  // 5. CPCL polarity & framing (1=black, 0=white)
  const cpBuf = Buffer.from(new api.CpclEncoder(576).encode(c1, 2).getBuffer());
  const cpHdr = Buffer.from('! 0 200 200 56 1\r\nPAGE-WIDTH 16\r\nCG 2 8 0 0 ');
  assert.ok(cpBuf.subarray(0, cpHdr.length).equals(cpHdr), `${label}: CPCL header mismatch`);
  const cpPx = cpBuf.subarray(cpHdr.length, cpHdr.length + 16);
  assert.equal(cpPx[0], 0x80, `${label}: CPCL (0,0) black must be 0x80`);
  assert.equal(cpPx[1], 0x40, `${label}: CPCL (9,0) black must be 0x40`);
  assert.ok(cpBuf.subarray(cpHdr.length + 16).equals(Buffer.from('\r\nPRINT\r\n')), `${label}: CPCL trailer mismatch`);

  // 6. BLE characteristic preference (skip 1800, prefer ISSC 8841 over 1e4d, demote ae30 for QR-368BT)
  const mkChar = (uuid, props) => ({ uuid, properties: props, startNotifications: async () => {} });
  const mkSvc = (uuid, chars) => ({ uuid, getCharacteristics: async () => chars });
  const services = [
    mkSvc('00001800-0000-1000-8000-00805f9b34fb', [mkChar('00002a00-0000-1000-8000-00805f9b34fb', { write: true })]),
    mkSvc('0000ae30-0000-1000-8000-00805f9b34fb', [mkChar('0000ae01-0000-1000-8000-00805f9b34fb', { writeWithoutResponse: true })]),
    mkSvc('49535343-fe7d-4ae5-8fa9-9fafd205e455', [
      mkChar('49535343-1e4d-4bd9-ba61-23c647249616', { notify: true, write: true }),
      mkChar('49535343-8841-43f4-a8d4-ecbe34729bb3', { writeWithoutResponse: true })
    ])
  ];
  const fakeServer = {
    getPrimaryService: async (u) => {
      const s = services.find((x) => x.uuid === u);
      if (!s) throw new Error('missing');
      return s;
    },
    getPrimaryServices: async () => services
  };
  const qr = new api.BtThermal();
  qr._name = 'QR-368BT';
  const ch = await qr._findWritableChar(fakeServer);
  assert.equal(ch.uuid, '49535343-8841-43f4-a8d4-ecbe34729bb3', `${label}: QR-368BT must prefer ISSC 8841 over 1e4d and ae30`);

  // Ensure Generic Access 1800 is skipped even when only 1800 + unknown custom service exist
  const customOnly = [
    mkSvc('00001800-0000-1000-8000-00805f9b34fb', [mkChar('00002a00-0000-1000-8000-00805f9b34fb', { write: true })]),
    mkSvc('0000abf0-0000-1000-8000-00805f9b34fb', [mkChar('0000abf1-0000-1000-8000-00805f9b34fb', { writeWithoutResponse: true })])
  ];
  const ch2 = await qr._findWritableChar({
    getPrimaryService: async () => { throw new Error('missing'); },
    getPrimaryServices: async () => customOnly
  });
  assert.equal(ch2.uuid, '0000abf1-0000-1000-8000-00805f9b34fb', `${label}: must skip 0x1800 Generic Access`);

  // 7. printViaBluetooth on inline booth.html uses TSPL + safe 128B/12ms pacing + 576-dot (72mm) width
  if (label === 'booth.html') {
    // QR-368BT: one CPCL page, nothing added (the printer feeds about 1 cm by itself), no FORM (feed to next label), and the
    // design's own white bottom margin left out except 2 mm. Nothing that is printed may be cut.
    const ink = (h, from, to) => makeCanvas(576, h, (d, w) => { for (let y = from; y <= to; y++) { const i = (y * w + 100) * 4; d[i] = d[i + 1] = d[i + 2] = 0; } });
    const head = (h) => `! 0 200 200 ${h} 1\r\nPAGE-WIDTH 576\r\nCG 72 ${h} 0 0 `;
    for (const [what, cv, rows] of [
      ['white margin of 44 rows is cut to 16', ink(997, 10, 952), 969],
      ['no white margin: nothing is cut', ink(997, 10, 996), 997],
      ['margin under 2 mm stays as it is', ink(997, 10, 990), 997],
      ['white parts inside the design stay', ink(997, 900, 900), 917],
      ['an empty page is not shortened', makeCanvas(576, 80), 80]
    ]) {
      writes.length = 0;
      await api.printViaBluetooth(cv, '80mm', { quality: 'draft' });
      assert.equal(writes.length, 1); assert.equal(writes[0].chunk, 128);
      const cj = writes[0].buf.toString('latin1');
      assert.ok(cj.startsWith(head(rows)), `QR-368BT: ${what}: ${JSON.stringify(cj.slice(0, 56))}`);
      assert.ok(cj.endsWith('\r\nPRINT\r\n') && !/(^|\n)(FORM|FEED|SIZE|GAP)\b/.test(cj), `QR-368BT: ${what}: must end with PRINT and never feed to a label gap`);
      assert.equal(writes[0].buf.length, head(rows).length + 72 * rows + '\r\nPRINT\r\n'.length, `QR-368BT: ${what}: every row must be sent`);
      const body = writes[0].buf.subarray(head(rows).length, head(rows).length + 72 * rows);
      let dots = 0, want = 0;
      for (const v of body) for (let k = v; k; k &= k - 1) dots++;
      for (let i = 0; i < cv._data.length; i += 4) if (cv._data[i] < 128) want++;
      assert.equal(dots, want, `QR-368BT: ${what}: every printed dot must be in the job`);
    }
    // Another CPCL printer keeps its 15 mm.
    writes.length = 0;
    const qrName = api.btPrinter._name;
    api.btPrinter._name = 'QR-380A'; store.set('pb_bt_profile', JSON.stringify({ speed: 'auto', cmd: 'cpcl', pick: true }));
    await api.printViaBluetooth(makeCanvas(576, 80), '80mm', { quality: 'draft' });
    assert.ok(writes[0].buf.toString('latin1').startsWith('! 0 200 200 200 1\r\n'), 'other CPCL printers must not change');
    api.btPrinter._name = qrName; writes.length = 0;

    // The TSPL checks below: TSPL picked by hand.
    store.set('pb_bt_profile', JSON.stringify({ speed: 'auto', cmd: 'tspl', pick: true }));
    await api.printViaBluetooth(makeCanvas(576, 80), '80mm', { quality: 'draft' });
    assert.equal(writes.length, 1);
    assert.equal(writes[0].chunk, 128);
    assert.equal(writes[0].delay, 12);
    assert.ok(writes[0].buf.toString('latin1').startsWith('SIZE 72 mm,25 mm\r\nREFERENCE 0,0\r\nGAP 0 mm,0 mm\r\nOFFSET 0 mm\r\n'));

    writes.length = 0;
    await api.btPrinter.testText();
    const txt = writes[0].buf.toString('latin1');
    assert.ok(txt.includes('TSPL TEST OK') && txt.includes('PRINT 1,1'), 'testText must send TSPL TEXT label');
    assert.ok(txt.includes('SET REPRINT OFF\r\nCLS\r\nTEXT ') && txt.includes('PRINT 1,1\r\nCLS\r\n'), 'testText must turn auto-reprint off too');
    assert.ok(!txt.includes('FEED') && txt.startsWith('SIZE 72 mm,39 mm'), 'testText must not feed by command');

    const badName = new api.TsplEncoder(576).textLabel('QR"368\r\nBT\u00e9').getBuffer();
    const badStr = Buffer.from(badName).toString('latin1');
    assert.ok(badStr.includes('"QR 368  BT?"'), 'TSPL textLabel must sanitize quotes/newlines/non-ASCII');

    // 7b. Paper length check: three short strips, one per print language, in the order TSPL -> CPCL -> ESC/POS (A, B, C),
    // each one a normal print job, and the saved Picture mode is not changed by it.
    sandbox.setTimeout = (fn) => setTimeout(fn, 0);           // skip the 9 s wait between strips
    const mkCreate = sandbox.document.createElement;
    sandbox.document.createElement = (t) => {
      const c = mkCreate(t), g = c.getContext;
      c.getContext = () => Object.assign(g(), { strokeRect() { }, fillText() { }, beginPath() { }, moveTo() { }, lineTo() { }, fill() { }, stroke() { } });
      return c;
    };
    writes.length = 0;
    const before = api.btPrinter.effectiveCmd();
    const steps = [];
    await api.btPrinter.testPaperLength((l, i, n) => steps.push(l.tag + ':' + l.name + ':' + i + '/' + n));
    assert.deepEqual(steps, ['A:TSPL:1/3', 'B:CPCL:2/3', 'C:ESC/POS:3/3'], 'paper length check must run A (TSPL), B (CPCL), C (ESC/POS)');
    assert.equal(writes.length, 3, 'paper length check must send exactly three jobs');
    const w = writes.map((x) => x.buf);
    assert.ok(w[0].toString('latin1').startsWith('SIZE 72 mm,55 mm\r\n') && w[0].toString('latin1').includes('GAP 0 mm,0 mm') && w[0].toString('latin1').includes('PRINT 1,1'), 'strip A must be a TSPL job of 72 x 40 mm + 15 mm tear room');
    assert.ok(w[1].toString('latin1').startsWith('! 0 200 200 '), 'strip B must be a CPCL job');
    assert.ok(w[2][0] === 0x1B && w[2][1] === 0x40 && !w[2].toString('latin1').includes('SIZE '), 'strip C must be a plain ESC/POS job');
    assert.equal(api.btPrinter.effectiveCmd(), before, 'paper length check must not change the saved Picture mode');
    sandbox.document.createElement = mkCreate;
  }
}

// 8. Booth UI & native bridges static wiring checks
assert.ok(booth.includes('value="tspl">Label — TSPL (AiYin, Beeprt, other Qirui)'), 'btProfCmd must list TSPL option');
assert.ok(booth.includes('value="cpcl">Label — CPCL (Qirui QR-368BT)'), 'btProfCmd must list CPCL option');
assert.ok(booth.includes('value="escpos">Force ESC/POS (receipt mode)'), 'btProfCmd must list Force ESC/POS option');
assert.ok(booth.includes("'TSPL Label'") && booth.includes("'CPCL Label'"), 'status line must label TSPL/CPCL');
assert.ok(swiftBridge.includes('"QR-368"') && swiftBridge.includes('"49535343-8841-"') && swiftBridge.includes('00001800-0000-1000-8000-00805f9b34fb') && swiftBridge.includes('proto = isTspl ? "tspl"'), 'BtPrinterBridge.swift missing QR-368BT/TSPL wiring');
assert.ok(swiftRoving.includes('encodeTspl') && swiftRoving.includes('bits[i] ^ 0xFF'), 'RovingPrinterManager.swift missing TSPL encoder');
assert.ok(swiftRoving.includes('SET REPRINT OFF\\r\\nCLS\\r\\nBITMAP') && swiftRoving.includes('PRINT 1,1\\r\\nCLS\\r\\n'), 'RovingPrinterManager.swift must turn auto-reprint off');
assert.ok(!/"FEED \d/.test(swiftRoving), 'RovingPrinterManager.swift must not feed a label printer by command');
assert.ok(ktBridge.includes('"QR-368"') && ktBridge.includes('isTsplPrinterName') && ktBridge.includes('49535343-8841-'), 'BTBridge.kt missing QR-368BT/TSPL wiring');

console.log('OK: all TSPL/CPCL & Qirui QR-368BT tests passed.');
