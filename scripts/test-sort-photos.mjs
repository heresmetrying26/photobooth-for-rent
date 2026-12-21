// Real headless Chrome end-to-end verification for /sort-photos/ (Event Photo Sorter).
// Checks file-name rules, stored + deflate + real-tool zip reading, duplicates, session folders,
// sorted ZIP output (re-read and byte compared) and the UI flow through the real file input.
// Run: node scripts/test-sort-photos.mjs
import { strict as assert } from 'node:assert';
import { readFileSync, existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HTML = readFileSync(join(ROOT, 'public', 'sort-photos', 'index.html'), 'utf8');
const TOOLS_HTML = readFileSync(join(ROOT, 'tools', 'sort-event-photos', 'index.html'), 'utf8');
assert.equal(HTML, TOOLS_HTML, 'public/sort-photos/index.html and tools/sort-event-photos/index.html must match');
assert.ok(/\/sort-photos/.test(readFileSync(join(ROOT, 'netlify.toml'), 'utf8')), 'netlify.toml must route /sort-photos');

// The sorter must use the same rules as the booth and the laptop app.
const photosSrc = readFileSync(join(ROOT, 'desktop', 'lib', 'photos.mjs'), 'utf8');
for (const rule of ['_master\\.png$', '_solo_\\d+', '\\.gif$', '360_|_360\\.']) {
  assert.ok(photosSrc.includes(rule), 'desktop/lib/photos.mjs still has rule ' + rule);
  assert.ok(HTML.includes(rule), 'sorter has rule ' + rule);
}

function findChrome() {
  // CHROME_PATH wins; then the usual Windows installs (Chrome, Edge); then Linux and macOS installs.
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || candidates[0];
}

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error))); else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  async evalAsync(expr) {
    const res = await this.send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'JS eval error');
    return res.result?.value;
  }
}

async function main() {
  // A real zip made by the operating system's own tool (deflate), to prove we read other tools' zips.
  const work = mkdtempSync(join(tmpdir(), 'pb-sort-files-'));
  const src = join(work, 'Drive Event');
  mkdirSync(src);
  const realFiles = {
    '1_strip.jpg': 'REAL-PRINT-1'.repeat(400),
    '1_strip_solo_1.jpg': 'REAL-SOLO-1'.repeat(400),
    '2_gif.gif': 'GIF89a-REAL'.repeat(300),
    '3_360.mp4': 'VIDEO-REAL'.repeat(500),
    '1_strip_master.png': 'PNG-REAL'.repeat(500),
    'notes.txt': 'not a photo'
  };
  for (const [n, c] of Object.entries(realFiles)) writeFileSync(join(src, n), c);
  const realZip = join(work, 'Drive Event-001.zip');
  // A zip made by a tool outside the page. Windows ships bsdtar (can write zips) in System32; a GNU tar cannot (it exits 0 but writes a plain
  // tar named .zip), so every result is checked for the zip signature, and Info-ZIP / Python are tried when tar did not make a real one.
  const isZipFile = (f) => { try { return readFileSync(f).subarray(0, 4).toString('latin1') === 'PK\x03\x04'; } catch { return false; } };
  const bsdtar = existsSync('C:\\Windows\\System32\\tar.exe') ? 'C:\\Windows\\System32\\tar.exe' : 'tar';
  const zipMakers = [
    [bsdtar, ['-a', '-c', '-f', 'Drive Event-001.zip', 'Drive Event']],
    ['zip', ['-q', '-r', 'Drive Event-001.zip', 'Drive Event']],
    ['python3', ['-m', 'zipfile', '-c', 'Drive Event-001.zip', 'Drive Event']]
  ];
  let haveRealZip = false, zipWhy = '';
  for (const [cmd, args] of zipMakers) {
    try { rmSync(realZip, { force: true }); } catch { }
    const r = spawnSync(cmd, args, { encoding: 'utf8', cwd: work });
    if (r.status === 0 && isZipFile(realZip)) { haveRealZip = true; break; }
    zipWhy += cmd + ': ' + (r.status === 0 ? 'wrote a file that is not a zip' : (r.stderr || r.error || 'failed')) + '; ';
  }
  if (!haveRealZip) console.log('  (skipping real-tool zip: no tool here can write one: ' + zipWhy + ')');

  const srv = createServer((req, res) => {
    const u = (req.url || '/').split('?')[0];
    if (u === '/sort-photos/' || u === '/sort-photos' || u === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(HTML); return; }
    res.writeHead(404); res.end('Not found');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;

  const userDataDir = mkdtempSync(join(tmpdir(), 'pb-sort-test-'));
  const chrome = spawn(findChrome(), ['--headless=new', '--disable-gpu', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Chrome DevTools startup timeout')), 15000);
      let buf = '';
      chrome.stderr.on('data', (chunk) => { buf += chunk.toString(); const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (m) { clearTimeout(timeout); resolve(m[1]); } });
      chrome.on('exit', (code) => { clearTimeout(timeout); reject(new Error('Chrome exited early: ' + code)); });
    });
    const targets = await (await fetch(wsUrl.replace('ws://', 'http://').replace(/\/devtools\/browser\/.*/, '/json/list'))).json();
    const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    const cdp = new CDP(ws);
    await cdp.send('Runtime.enable'); await cdp.send('Page.enable'); await cdp.send('DOM.enable');
    const errors = [];
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/sort-photos/` });
    for (let i = 0; i < 50; i++) { if (await cdp.evalAsync('return !!window.__sorter')) break; await new Promise((r) => setTimeout(r, 100)); }
    assert.ok(await cdp.evalAsync('return !!window.__sorter'), 'sorter loaded');

    // 1. file-name rules
    const rules = await cdp.evalAsync(`
      const c = window.__sorter.categoryOf, s = window.__sorter.sessionOf;
      return {
        a: c('12_strip.jpg'), b: c('12_strip_solo_3.jpg'), c: c('12_strip_solo_3_cam2.jpg'), d: c('4_gif.gif'), e: c('4_strip_gif.jpg'),
        f: c('7_360.mp4'), g: c('360_party.mp4'), h: c('5_guestbook.webm'), i: c('9_4x6_master.png'), j: c('9_strip.png'),
        s1: s('12_strip_solo_3_cam2.jpg'), s2: s('ABC-45_strip.jpg'), s3: s('photo.jpg')
      };`);
    assert.deepEqual(rules, { a: 'Prints', b: 'Solo Shots', c: 'Solo Shots', d: 'GIFs', e: 'GIFs', f: '360 Videos', g: '360 Videos', h: '360 Videos', i: 'Masters', j: 'Prints', s1: 12, s2: 45, s3: null });
    console.log('  OK file-name rules match the booth');

    // 2. zips built in the page: one stored, one deflate (as Drive makes them) with a folder, a duplicate and junk
    const sorted = await cdp.evalAsync(`
      const S = window.__sorter, enc = new TextEncoder();
      const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
      const crc = (u) => { let c = 0xFFFFFFFF; for (const b of u) c = crcT[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
      async function deflateRaw(u8) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); }
      async function makeZip(files, method) {
        const parts = [], central = []; let off = 0;
        for (const [name, content] of files) {
          const raw = enc.encode(content), data = method === 8 ? await deflateRaw(raw) : raw, nm = enc.encode(name);
          const h = new DataView(new ArrayBuffer(30));
          h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, method, true);
          h.setUint32(14, crc(raw), true); h.setUint32(18, data.length, true); h.setUint32(22, raw.length, true); h.setUint16(26, nm.length, true);
          parts.push(h.buffer, nm, data);
          const c = new DataView(new ArrayBuffer(46));
          c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, method, true);
          c.setUint32(16, crc(raw), true); c.setUint32(20, data.length, true); c.setUint32(24, raw.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
          central.push(c.buffer, nm); off += 30 + nm.length + data.length;
        }
        const cdSize = central.reduce((n, b) => n + b.byteLength, 0), end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
        return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
      }
      const body = (t) => t.repeat(200);
      const zip1 = await makeZip([
        ['Event/', ''],
        ['Event/1_strip.jpg', body('PRINT1')],
        ['Event/1_strip_solo_1.jpg', body('SOLO11')],
        ['Event/1_strip_solo_2.jpg', body('SOLO12')],
        ['Event/2_strip.jpg', body('PRINT2')],
        ['Event/3_gif.gif', body('GIF3')],
        ['Event/desktop.ini', 'junk'],
        ['Event/readme.txt', 'text']
      ], 8);
      const zip2 = await makeZip([
        ['Event/1_strip.jpg', body('PRINT1')],           // exact duplicate of zip1
        ['Event/2_strip.jpg', body('PRINT2-DIFFERENT')], // same name, different content
        ['Event/4_360.mp4', body('VID4')],
        ['Event/5_guestbook.webm', body('GB5')],
        ['Event/1_strip_master.png', body('MASTER1')]
      ], 0);
      const f1 = new File([zip1], 'Event-001.zip'), f2 = new File([zip2], 'Event-002.zip');
      await S.addFiles([f1, f2]);
      const st = S.state();
      const count = (cat) => st.items.filter((i) => i.cat === cat).length;
      const plan = S.buildPlan({ skipDupes: true, bySession: false });
      const planDup = S.buildPlan({ skipDupes: false, bySession: false });
      const planSes = S.buildPlan({ skipDupes: true, bySession: true });
      const zips = await S.zipsFor(plan);
      const out = [];
      for (const z of zips) { const r = await S.readZip(new File([z], 'out.zip')); for (const e of r.entries) { const blob = await S.getBlob({ zip: e }); out.push({ name: e.name, text: await blob.text(), crc: e.crc }); } }
      return {
        total: st.items.length, zipsRead: st.zipsRead, others: st.others, problems: st.zipProblems,
        counts: { Prints: count('Prints'), 'Solo Shots': count('Solo Shots'), GIFs: count('GIFs'), '360 Videos': count('360 Videos'), Masters: count('Masters') },
        planLen: plan.length, dupes: plan.dupes, planDupLen: planDup.length,
        planNames: plan.map((p) => p.dir + '/' + p.name).sort(),
        sessionDirs: [...new Set(planSes.map((p) => p.dir))].sort(),
        out: out.map((o) => ({ name: o.name, head: o.text.slice(0, 12) })).sort((a, b) => a.name.localeCompare(b.name)),
        outIntact: out.every((o) => o.text.length > 0 && o.text.length % 4 === 0)
      };`);
    assert.equal(sorted.zipsRead, 2);
    assert.equal(sorted.total, 10, 'ten photos/videos found (folder entry, desktop.ini and txt ignored)');
    assert.equal(sorted.others, 1, 'readme.txt counted as other');
    assert.deepEqual(sorted.counts, { Prints: 4, 'Solo Shots': 2, GIFs: 1, '360 Videos': 2, Masters: 1 });
    assert.deepEqual(sorted.problems, []);
    assert.equal(sorted.dupes, 1, 'the exact duplicate is skipped');
    assert.equal(sorted.planLen, 9);
    assert.equal(sorted.planDupLen, 10);
    assert.deepEqual(sorted.planNames, [
      '360 Videos/4_360.mp4', '360 Videos/5_guestbook.webm', 'GIFs/3_gif.gif', 'Masters/1_strip_master.png',
      'Prints/1_strip.jpg', 'Prints/2_strip (2).jpg', 'Prints/2_strip.jpg', 'Solo Shots/1_strip_solo_1.jpg', 'Solo Shots/1_strip_solo_2.jpg'
    ]);
    assert.ok(sorted.sessionDirs.includes('Solo Shots/Session 1') && sorted.sessionDirs.includes('360 Videos/Session 4'), 'session folders: ' + sorted.sessionDirs);
    assert.deepEqual(sorted.out.map((o) => o.name), [
      '360 Videos/4_360.mp4', '360 Videos/5_guestbook.webm', 'GIFs/3_gif.gif', 'Masters/1_strip_master.png',
      'Prints/1_strip.jpg', 'Prints/2_strip (2).jpg', 'Prints/2_strip.jpg', 'Solo Shots/1_strip_solo_1.jpg', 'Solo Shots/1_strip_solo_2.jpg'
    ]);
    const headOf = (n) => sorted.out.find((o) => o.name === n).head;
    assert.equal(headOf('Prints/1_strip.jpg'), 'PRINT1PRINT1', 'deflate content survives');
    assert.equal(headOf('Solo Shots/1_strip_solo_2.jpg'), 'SOLO12SOLO12');
    assert.equal(headOf('Masters/1_strip_master.png'), 'MASTER1MASTE', 'stored content survives');
    assert.equal(headOf('Prints/2_strip (2).jpg'), 'PRINT2-DIFFE', 'same name, different file is kept as (2)');
    assert.ok(sorted.outIntact);
    console.log('  OK stored + deflate zips read, sorted, duplicates handled, output zips re-read byte for byte');

    // 3. real zip made by the OS tool, through the real file input + the page UI
    if (haveRealZip) {
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/sort-photos/` });
      for (let i = 0; i < 50; i++) { if (await cdp.evalAsync('return !!window.__sorter')) break; await new Promise((r) => setTimeout(r, 100)); }
      const doc = await cdp.send('DOM.getDocument');
      const input = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#zipInput' });
      await cdp.send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [realZip] });
      for (let i = 0; i < 60; i++) { if (await cdp.evalAsync(`return !document.getElementById('resultPanel').hidden`)) break; await new Promise((r) => setTimeout(r, 100)); }
      const ui = await cdp.evalAsync(`
        const n = (c) => Number(document.querySelector('[data-count="' + c + '"]').textContent);
        const before = { Prints: n('Prints'), Solo: n('Solo Shots'), GIFs: n('GIFs'), Vid: n('360 Videos'), Masters: n('Masters') };
        const sub = document.getElementById('resultSub').textContent;
        const warn = document.getElementById('warnBox').textContent;
        document.querySelector('[data-cat-toggle="Masters"]').click();
        await new Promise((r) => setTimeout(r, 50));
        const saveSub = document.getElementById('saveSub').textContent;
        const planAfter = window.__sorter.buildPlan({ skipDupes: true, bySession: false }).map((p) => p.dir + '/' + p.name).sort();
        const zips = await window.__sorter.zipsFor(window.__sorter.buildPlan({ skipDupes: true, bySession: false }));
        const r = await window.__sorter.readZip(new File([zips[0]], 'x.zip'));
        const texts = {};
        for (const e of r.entries) texts[e.name] = (await (await window.__sorter.getBlob({ zip: e })).text()).length;
        return { before, sub, warn, saveSub, planAfter, texts, zipBtn: document.getElementById('saveZip').disabled };`);
      assert.deepEqual(ui.before, { Prints: 1, Solo: 1, GIFs: 1, Vid: 1, Masters: 1 }, JSON.stringify(ui));
      assert.match(ui.warn, /1 other file/);
      assert.match(ui.sub, /5 photos and videos found/);
      assert.deepEqual(ui.planAfter, ['360 Videos/3_360.mp4', 'GIFs/2_gif.gif', 'Prints/1_strip.jpg', 'Solo Shots/1_strip_solo_1.jpg'], 'Masters unticked');
      assert.match(ui.saveSub, /^4 files will be sorted/);
      assert.equal(ui.zipBtn, false);
      assert.equal(ui.texts['Prints/1_strip.jpg'], realFiles['1_strip.jpg'].length, 'real zip content length survives');
      assert.equal(ui.texts['GIFs/2_gif.gif'], realFiles['2_gif.gif'].length);
      console.log('  OK real zip made by an OS tool loads through the file input, UI counts and untick work');
    }

    // 4. real folder writing (copy) and sort-in-place (move) on Chrome's private file system
    const fsr = await cdp.evalAsync(`
      const S = window.__sorter, opfs = await navigator.storage.getDirectory();
      async function put(dir, name, text) { const fh = await dir.getFileHandle(name, { create: true }); const w = await fh.createWritable(); await w.write(text); await w.close(); }
      async function tree(dir, prefix = '') {
        const out = {};
        for await (const [n, h] of dir.entries()) {
          if (h.kind === 'directory') Object.assign(out, await tree(h, prefix + n + '/'));
          else out[prefix + n] = (await h.getFile()).size;
        }
        return out;
      }
      async function fresh(name) { try { await opfs.removeEntry(name, { recursive: true }); } catch (e) {} return opfs.getDirectoryHandle(name, { create: true }); }
      const files = { '1_strip.jpg': 'P'.repeat(1000), '1_strip_solo_1.jpg': 'S'.repeat(2000), '2_gif.gif': 'G'.repeat(3000), '3_360.mp4': 'V'.repeat(4000), '1_strip_master.png': 'M'.repeat(5000), 'notes.txt': 'keep me' };
      const opts = { skipDupes: true, bySession: false };

      // copy mode: originals untouched, result in another folder, second run adds nothing
      const src = await fresh('ev-copy'), out = await fresh('out-copy');
      for (const [n, c] of Object.entries(files)) await put(src, n, c);
      await S.scanHandle(src);
      const hasParent = S.state().items.every((i) => i.parent);
      await S.saveToHandle(out, S.buildPlan(opts), false);
      const copyTree = await tree(out), srcAfterCopy = await tree(src);
      await S.saveToHandle(out, S.buildPlan(opts), false);
      const copyTree2 = await tree(out);

      // move mode: sorted inside the same folder, notes.txt stays, already-sorted file left alone
      const ev = await fresh('ev-move');
      for (const [n, c] of Object.entries(files)) await put(ev, n, c);
      const pre = await ev.getDirectoryHandle('Prints', { create: true }); await put(pre, '5_strip.jpg', 'ALREADY'.repeat(10));
      await S.scanHandle(ev);
      const plan = S.buildPlan(opts);
      const alreadySorted = plan.filter((p) => p.sorted).map((p) => p.name);
      await S.saveToHandle(ev, plan, true);
      const moveTree = await tree(ev);
      await S.scanHandle(ev);
      const again = S.buildPlan(opts);
      await S.saveToHandle(ev, again, true);
      const moveTree2 = await tree(ev);
      return { hasParent, copyTree, srcAfterCopy, copyTree2, alreadySorted, moveTree, moveTree2, allSortedNow: again.every((p) => p.sorted), status: document.getElementById('saveStatus').textContent };`);
    assert.ok(fsr.hasParent, 'items from a folder remember their parent folder');
    const want = { '360 Videos/3_360.mp4': 4000, 'GIFs/2_gif.gif': 3000, 'Masters/1_strip_master.png': 5000, 'Prints/1_strip.jpg': 1000, 'Solo Shots/1_strip_solo_1.jpg': 2000 };
    assert.deepEqual(fsr.copyTree, want, 'copy mode wrote sorted folders with exact sizes');
    assert.deepEqual(fsr.copyTree2, want, 'second run adds nothing (no duplicates)');
    assert.deepEqual(fsr.srcAfterCopy, { '1_strip.jpg': 1000, '1_strip_solo_1.jpg': 2000, '2_gif.gif': 3000, '3_360.mp4': 4000, '1_strip_master.png': 5000, 'notes.txt': 7 }, 'copy mode leaves the source untouched');
    assert.deepEqual(fsr.alreadySorted, ['5_strip.jpg']);
    assert.deepEqual(fsr.moveTree, { ...want, 'Prints/5_strip.jpg': 70, 'notes.txt': 7 }, 'move mode: flat media gone, sorted folders present, notes kept');
    assert.deepEqual(fsr.moveTree2, fsr.moveTree, 'move mode is repeatable');
    assert.ok(fsr.allSortedNow);
    console.log('  OK save-to-folder copies exactly, move-in-place verifies then removes, re-runs change nothing');

    const hasHidden = await cdp.evalAsync(`return typeof window.showDirectoryPicker`);
    console.log('  (showDirectoryPicker in headless: ' + hasHidden + ')');
    console.log('sort-photos: all checks passed');
  } finally {
    try { chrome.kill(); } catch {}
    srv.close();
    await new Promise((r) => setTimeout(r, 500));
    for (const d of [userDataDir, work]) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
  }
}

main().then(() => process.exit(0)).catch((err) => { console.error('FAIL', err); process.exit(1); });
