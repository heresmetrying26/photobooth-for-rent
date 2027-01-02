// Checks for four client / owner requests (2026-12-03):
//   1. Voucher delete bug: the last deleted batch came back after switching Free <-> Vouchers.
//   2. Android: no operator menu (long press) and no Back-button Exit while the booth is locked.
//   3. New ESP32 status command "preview" (the guest is looking at the finished photo before Print).
//   4. Draw & Sign on the photo preview.
// 1 and 4 run the real page code (slices of protected/booth.html); 1 also runs a kept copy of the OLD code to prove it failed.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(repo, ...p), 'utf8');
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.error('FAIL: ' + m); } else console.log('ok   ' + m); };

const html = read('protected', 'booth.html');
const src = read('protected', 'src', 'booth.src.html');
function slice(text, from, to) {
  const a = text.indexOf(from); const b = a < 0 ? -1 : text.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('cannot find slice ' + from + ' .. ' + to);
  return text.slice(a, b + to.length);
}

// ---------------------------------------------------------------- 1. voucher delete
function makeStorage() {
  const m = new Map();
  return {
    get length() { return m.size; }, key: (i) => Array.from(m.keys())[i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); },
    dump: () => Object.fromEntries(m)
  };
}
function voucherCtx(code, online = true) {
  const localStorage = makeStorage(), posts = [];
  const ctx = {
    localStorage, navigator: { onLine: online }, console,
    vCacheKey: () => 'pb_vcache:|ev1',
    postApi: async (path, body) => { posts.push(body); return { status: 200, j: { ok: true, deleted: true } }; },
    setupScopeEvent: () => 'ev1', JSON, Date, Object, Array, Set, Promise
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { ctx, localStorage, posts };
}
const batch = (id, n) => ({ id, ev: 'ev1', total: n, codes: Array.from({ length: n }, (_, i) => ({ c: String(10000000 + i + (id === 'off_B' ? 500 : 0)), used: false, voided: false })) });
// The delete handler's local steps, as written in the page
function deleteBatch(ctx, id, withTombstone) {
  if (withTombstone) vm.runInContext(`vDeletedAdd(${JSON.stringify(id)}, 'ev1')`, ctx);
  vm.runInContext(`saveAllOfflineBatches(loadAllOfflineBatches().filter(function (ob) { return ob.id !== ${JSON.stringify(id)}; }))`, ctx);
}

const NEW_CODE = slice(html, 'var VDEL_KEY =', 'function loadOfflineBatches() { return loadAllOfflineBatches(); }');
{
  const { ctx, localStorage } = voucherCtx(NEW_CODE);
  vm.runInContext(`saveAllOfflineBatches([${JSON.stringify(batch('off_A', 10))}, ${JSON.stringify(batch('off_B', 20))}])`, ctx);
  const first = vm.runInContext('loadAllOfflineBatches().length', ctx);
  deleteBatch(ctx, 'off_A', true); deleteBatch(ctx, 'off_B', true);
  const left = vm.runInContext('loadAllOfflineBatches().map(function (b) { return b.id; })', ctx);
  const keys = Object.keys(localStorage.dump()).filter((k) => k.startsWith('pb_offline_batches_'));
  ok(first === 2 && left.length === 0, 'create 10 + 20 vouchers, delete both: the list is empty (' + JSON.stringify(left) + ')');
  ok(keys.length === 0, 'the emptied storage key is removed, so a switch Free <-> Vouchers has nothing to reload');
}
{
  // The same steps with the page code as it was BEFORE the fix must reproduce the bug.
  // That code is kept right here (copied from the page before 2026-12-03), so the check keeps working after the fix is committed.
  const old = `var vDeletedList = function () { return []; }; var vDeletedAdd = function () {};
      function offlineBatchStorageKey() { return 'pb_offline_batches_' + vCacheKey(); }
      function loadAllOfflineBatches() {
        var map = {};
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (k && k.indexOf('pb_offline_batches_') >= 0) {
            try {
              var list = JSON.parse(localStorage.getItem(k) || '[]');
              if (Array.isArray(list)) {
                list.forEach(function (b) { if (b && b.id) { b._storageKey = k; map[b.id] = b; } });
              }
            } catch (e) { }
          }
        }
        return Object.values(map);
      }
      function saveAllOfflineBatches(all) {
        var curKey = offlineBatchStorageKey();
        var byKey = {};
        all.forEach(function (b) {
          var k = b._storageKey || curKey;
          (byKey[k] = byKey[k] || []).push(b);
        });
        for (var k in byKey) {
          try { localStorage.setItem(k, JSON.stringify(byKey[k])); } catch (e) { }
        }
      }`;
  {
    const { ctx } = voucherCtx(old);
    vm.runInContext(`saveAllOfflineBatches([${JSON.stringify(batch('off_A', 10))}, ${JSON.stringify(batch('off_B', 20))}])`, ctx);
    deleteBatch(ctx, 'off_A', false); deleteBatch(ctx, 'off_B', false);
    const left = vm.runInContext('loadAllOfflineBatches().map(function (b) { return b.id; })', ctx);
    ok(left.length === 1, 'the old code brings back the last deleted batch (reproduced: ' + JSON.stringify(left) + ')');
  }
}
{
  // Deleted while offline: the batch stays hidden and the server is told on the next sync
  const { ctx, posts } = voucherCtx(NEW_CODE, false);
  vm.runInContext(`saveAllOfflineBatches([${JSON.stringify(batch('off_A', 5))}])`, ctx);
  deleteBatch(ctx, 'off_A', true);
  const hidden = vm.runInContext('vDeletedHas("off_A") && !vDeletedHas("off_Z")', ctx);
  await vm.runInContext('vDeletedFlush()', ctx);
  ok(hidden && posts.length === 0, 'delete while offline: remembered, no server call yet');
  ctx.navigator.onLine = true;
  await vm.runInContext('vDeletedFlush()', ctx);
  const sent = vm.runInContext('vDeletedList()[0].sent', ctx);
  ok(posts.length === 1 && posts[0].action === 'batch.delete' && posts[0].id === 'off_A' && posts[0].event === 'ev1' && sent === true, 'back online: the server gets batch.delete for that batch and the entry is marked sent');
  await vm.runInContext('vDeletedFlush()', ctx);
  ok(posts.length === 1, 'a confirmed delete is not sent again');
}
ok(
  src.includes('vDeletedHas(s.id)') && src.includes('vDeletedHas(x.id)') && src.includes('try { await vDeletedFlush(); } catch (_dErr)') && src.includes("vDeletedAdd(id, bt.ev || setupScopeEvent() || '')"),
  'page wiring: server list filtered, profile restore skips deleted batches, sync flushes deletes first, delete handler remembers the id'
);

// ---------------------------------------------------------------- 2. Android lock
{
  const kt = read('android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'MainActivity.kt');
  ok(
    kt.includes('@Volatile private var boothLocked = false') && kt.includes('inner class LockBridge') && kt.includes('addJavascriptInterface(LockBridge(), "__PBLock")') &&
    kt.includes('if (!boothLocked) showLongPressMenu()') && /if \(boothLocked\) \{\s*Toast\.makeText\(this@MainActivity, "Booth is locked/.test(kt),
    'MainActivity.kt: long press (operator menu) and Back-button Exit do nothing while the booth is locked; state comes from the page'
  );
  // Photo Session: the long press only offers Online / Offline (no laptop bridge, address box, kiosk or tablet settings)
  ok(
    kt.includes("classList.contains('in-session')") && kt.includes('if (inSession) showUrlConfigDialog(onlineOfflineOnly = true) else showOperatorMenu()') &&
    kt.includes('if (!onlineOfflineOnly) setView(wrap)') && src.includes("document.body.classList.toggle('in-session', toSession)"),
    'MainActivity.kt: in the Photo Session the long press only offers Online / Offline; the full menu is for Setup'
  );
  ok(src.includes("window.__PBLock.setLocked(!!on)") && html.includes("window.__PBLock.setLocked(!!on)"), 'booth page tells the Android app when it locks / unlocks (applyLock)');
}

// ---------------------------------------------------------------- 3. "preview" serial command
{
  const ino = read('public', 'cash-acceptor', 'esp32-cash-acceptor.ino');
  const docs = read('public', 'cash-acceptor', 'index.html');
  ok(ino.includes('ST_PREVIEW') && ino.includes('cmd == "preview"') && ino.includes('case ST_PREVIEW:'), 'ESP32 sketch handles "preview" (state, LED effect, command)');
  ok(docs.includes('<td><code>preview</code></td>') && docs.includes('RX: preview'), 'wiring page lists "preview" and shows it in the sample Serial Monitor log');
  const rv = slice(html, 'function reviewOnce() {', 'sess.reviewing = true;');
  ok(rv.includes("cashSend('preview')") || html.slice(html.indexOf('function reviewOnce() {'), html.indexOf('function reviewOnce() {') + 700).includes("cashSend('preview')"), 'the review screen sends "preview" when it opens');
  const gp = html.slice(html.indexOf('function guestStickersPhase('), html.indexOf('function guestStickersPhase(') + 900);
  ok(gp.includes("cashSend('preview')") && gp.includes('!fromResult'), 'the customise screen sends "preview" too (not when reopened from the finished screen)');
  ok(html.includes("['preview', balCmd] : 'preview'"), 'after a reconnect the app resends "preview" while the guest is still on the preview');
  ok(html.includes('data-esp-test="preview"'), 'Setup has a "Test Preview" button');
}

// ---------------------------------------------------------------- 4. Draw & Sign
{
  ok(
    html.includes('data-mode="draw"') && html.includes('id="gsoDrawPane"') && html.includes('id="gsoInkColors"') && html.includes('id="gsoInkClear"') &&
    html.includes("if (gsoMode === 'draw' && !gpinch) { inkMove(e); return; }") && html.includes('if (gInk && (!e || e.pointerId === gInk.id)) { inkEnd(); return; }') &&
    html.includes('if (guestDecor[i].ink) continue;') && html.includes('guestDecorCount() >= 30'),
    'customise screen has a Draw & Sign tab, pen colour / size / clear, pointer handling, and pen lines are never picked up like stickers'
  );
  const code = slice(html, 'function drawInkStroke(ctx, d, W, H, mono) {', '      function drawDecorItem(') .replace(/function drawDecorItem\($/, '');
  const calls = [];
  const mkCtx = () => {
    const c = { canvas: { id: 'out' }, strokeStyle: '', fillStyle: '', lineWidth: 0 };
    ['save', 'restore', 'beginPath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'stroke', 'fill', 'arc'].forEach((n) => { c[n] = (...a) => calls.push({ n, a, strokeStyle: c.strokeStyle, lineWidth: c.lineWidth }); });
    return c;
  };
  const ctx = { stickersInColour: () => false, Math };
  vm.createContext(ctx);
  vm.runInContext(code.replace(/\s*function drawDecorItem\([\s\S]*$/, ''), ctx);
  const line = { src: 'k:ink', ink: 1, c: '#e53935', w: 0.012, pts: [[0.1, 0.1], [0.2, 0.15], [0.3, 0.1], [0.4, 0.2]] };
  let c = mkCtx(); ctx.drawInkStroke(c, line, 1000, 500, '');
  const st = calls.find((x) => x.n === 'stroke');
  ok(!!st && st.strokeStyle === '#e53935' && st.lineWidth === 12 && calls.some((x) => x.n === 'moveTo' && x.a[0] === 100 && x.a[1] === 50) && calls.some((x) => x.n === 'quadraticCurveTo'), 'a pen line is drawn smooth, in its colour, 1.2% of the photo width');
  calls.length = 0; c = mkCtx(); ctx.drawInkStroke(c, line, 1000, 500, 'grey');
  ok(calls.find((x) => x.n === 'stroke').strokeStyle === '#111111', 'on a black & white receipt a pen line is drawn dark whatever its colour');
  calls.length = 0; c = mkCtx(); ctx.drawInkStroke(c, { ink: 1, c: '#43a047', w: 0.006, pts: [[0.5, 0.5]] }, 1000, 500, '');
  ok(calls.some((x) => x.n === 'arc') && calls.some((x) => x.n === 'fill') && !calls.some((x) => x.n === 'stroke'), 'a single tap leaves a dot');
  calls.length = 0; c = mkCtx(); ctx.stickersInColour = () => true; ctx.drawInkStroke(c, line, 1000, 500, 'grey');
  ok(calls.find((x) => x.n === 'stroke').strokeStyle === '#e53935', 'while the guest is drawing the receipt preview keeps the real colour');
}

if (fails) { console.error(fails + ' check(s) failed'); process.exit(1); }
console.log('OK: client fixes (voucher delete, locked Android menu, preview command, draw & sign)');
