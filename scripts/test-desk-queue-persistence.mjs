// The Photographer desk saves each photo once under its own key; only the small record is rewritten per arrival.
// Run from the repo root:  node scripts/test-desk-queue-persistence.mjs
import { readFileSync } from 'fs';
import vm from 'vm';
import assert from 'assert';
const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
const a = src.indexOf('      var deskIdbBlobSaved = {};');
const b = src.indexOf('      function deskScheduleIdbSave(silentBroadcast) {');
const c = src.indexOf('      async function deskIdbLoad() {');
const d = src.indexOf('      // ---- Cross-window Setup Snapshot Sync');
const code = src.slice(a, b) + '\n' + src.slice(c, d);

// mock IndexedDB store
const data = new Map(); let puts = [];
function mkTx() {
  const tx = {};
  const store = {
    put(v, k) { puts.push(k); setTimeout(() => data.set(k, v), 0); },
    delete(k) { setTimeout(() => data.delete(k), 0); },
    get(k) { const r = {}; setTimeout(() => { r.result = data.get(k); r.onsuccess && r.onsuccess(); }, 1); return r; }
  };
  tx.objectStore = () => store;
  setTimeout(() => tx.oncomplete && tx.oncomplete(), 20);
  return tx;
}
const db = { transaction: () => mkTx() };
const ctx = {
  deskQueue: [], deskSeq: 0, deskAutoFrom: 0, deskSel: [], deskSyncHold: false,
  deskIdbSaveTimer: null, _deskIdbDb: db, setTimeout, clearTimeout, console, JSON, Object, Date, Number, Array, Promise, Set,
  window: { addEventListener() {} },
  deskIdbOpen: async () => db,
  deskBroadcast() {}, deskCleanCrop: (x) => x || null, deskDetectOrient: () => 'portrait', deskThumb() {}, deskRender() {},
};
vm.createContext(ctx);
vm.runInContext(code + '\nthis.save=deskIdbSaveNow; this.load=deskIdbLoad; this.saved=()=>deskIdbBlobSaved;', ctx);
const mk = (id, n) => ({ id, name: 'p' + id, blob: { size: n, tag: 'blob' + id }, used: false, w: 6000, h: 4000, orient: 'landscape' });

ctx.deskQueue = [mk(1, 10), mk(2, 10)];
await ctx.save(true);
assert.deepEqual(puts.filter(k => k.startsWith('blob:')), ['blob:1', 'blob:2']);
puts = [];
ctx.deskQueue.push(mk(3, 10));
await ctx.save(true);
assert.deepEqual(puts.filter(k => k.startsWith('blob:')), ['blob:3'], 'only the new photo is written');
assert(puts.includes('active'));
assert.equal(data.get('active').items[0].blob, undefined, 'record holds no photo data');
// removal
puts = [];
ctx.deskQueue = ctx.deskQueue.filter(x => x.id !== 1);
await ctx.save(true);
assert.equal(data.has('blob:1'), false, 'removed photo is deleted');
assert.equal(puts.filter(k => k.startsWith('blob:')).length, 0);
// load in fresh window (other window): reads blobs
ctx.deskQueue = [];
for (const k of Object.keys(ctx.saved())) delete ctx.saved()[k];
await ctx.load();
assert.deepEqual(ctx.deskQueue.map(x => x.id), [2, 3]);
assert.equal(ctx.deskQueue[0].blob.tag, 'blob2');
// load again with blobs in memory: no blob reads needed, still same
await ctx.load();
assert.deepEqual(ctx.deskQueue.map(x => x.id), [2, 3]);
// legacy v1 record with inline blobs
data.clear(); data.set('active', { seq: 5, items: [{ id: 9, name: 'old', blob: { tag: 'legacy' }, w: 1, h: 1 }] });
ctx.deskQueue = [];
await ctx.load();
assert.equal(ctx.deskQueue.length, 1); assert.equal(ctx.deskQueue[0].blob.tag, 'legacy');
puts = []; await ctx.save(true);
assert(puts.includes('blob:9'), 'legacy photo is migrated to its own key on next save');
// missing blob dropped
data.set('active', { v: 2, seq: 5, items: [{ id: 11, name: 'x' }, { id: 12, name: 'y' }] }); data.set('blob:12', { tag: 'b12' });
ctx.deskQueue = []; await ctx.load();
assert.deepEqual(ctx.deskQueue.map(x => x.id), [12]);
console.log('ALL PASS: desk queue persistence');
