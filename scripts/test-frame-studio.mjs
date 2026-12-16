// Frame Studio (protected/src/ui/frame-studio.js) and the Layout tabs (protected/src/ui/layout-tabs.js).
// Runs the real part files in a vm sandbox with stand-in canvases (no browser needed):
//   node scripts/test-frame-studio.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const SRC = rd('protected/src/booth.src.html');
const STUDIO = rd('protected/src/ui/frame-studio.js');
const TABS = rd('protected/src/ui/layout-tabs.js');

let passed = 0, failed = 0;
const queue = [];
function test(name, fn) { queue.push([name, fn]); }       // run in order at the end, so async tests are awaited and their failures counted
async function runAll() {
  for (const [name, fn] of queue) {
    try { await fn(); passed++; console.log('PASS:', name); }
    catch (e) { failed++; console.error('FAIL:', name + ' - ' + (e && e.stack || e)); }
  }
  console.log(failed ? `FAILED: ${failed} of ${passed + failed} checks` : `OK: ${passed} checks passed`);
  process.exit(failed ? 1 : 0);
}
const J = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const near = (a, b, eps = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= eps, (msg ? msg + ': ' : '') + a + ' vs ' + b);

// ---- stand-in page: a canvas that records what is drawn on it ----
function makeEnv(extra = {}) {
  const calls = { timers: 0, raf: 0, listeners: 0 };
  const store = new Map();
  const log = [];
  function ctxFor(cv) {
    const base = { canvas: cv };
    return new Proxy(base, {
      get(t, k) {
        if (k in t) return t[k];
        return (...a) => { log.push([k, ...a]); if (k === 'measureText') return { width: String(a[0]).length * 10 }; if (k === 'createPattern') return {}; if (k === 'getImageData') return { data: new Uint8ClampedArray(4) }; return undefined; };
      },
      set(t, k, v) { log.push(['set:' + k, v]); t[k] = v; return true; },
    });
  }
  const canvases = [];
  const doc = {
    createElement(tag) {
      if (tag === 'canvas') {
        const cv = { width: 0, height: 0, _ctx: null, getContext() { return this._ctx || (this._ctx = ctxFor(this)); }, toDataURL() { return 'data:image/png;base64,' + 'A'.repeat(this._len || 100); } };
        canvases.push(cv); return cv;
      }
      return {};
    },
    documentElement: { classList: { add() { }, remove() { } } },
    addEventListener() { calls.listeners++; }, removeEventListener() { },
    getElementById() { return null; }, querySelector() { return null; },
  };
  const toasts = [];
  const sandbox = {
    console, document: doc, Math, JSON, Object, Array, Number, String, Date, isFinite, Promise,
    window: { addEventListener() { calls.listeners++; }, removeEventListener() { }, devicePixelRatio: 1 },
    navigator: {}, screen: { width: 1920, height: 1080 },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); }, key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } },
    setTimeout: (...a) => { calls.timers++; return 1; }, clearTimeout() { },
    showToast: (m) => toasts.push(m),
    pbReleaseCanvas(c) { c.width = 0; c.height = 0; },
    MAX_SPOTS: 40, MAX_FRAMES: 100, LOCALSHARE: false,
    ...extra,
  };
  sandbox.window.requestAnimationFrame = () => { calls.raf++; return 1; };
  const ctx = vm.createContext(sandbox);
  return { ctx, calls, log, toasts, store, canvases, run: (code) => vm.runInContext(code, ctx), doc };
}
function load(env, ...codes) { for (const c of codes) vm.runInContext(c, env.ctx); return env; }
const E = () => load(makeEnv(), STUDIO, TABS);
const newStudio = (env, preset) => env.run(`(function(){ var s = { doc: fsNewDoc(${preset ? 'fsPresetById("' + preset + '")' : ''}), arts: {}, sel: '', isNew: true, scale: 0.5, dpr: 1 }; fsHistInit(s); return s; })()`);

// ================================================================================ wiring in booth.src.html
test('the part files are included and the page has the two tabs', () => {
  assert.ok(/\/\*@include ui\/layout-tabs\.js\*\//.test(SRC), 'layout-tabs.js include');
  assert.ok(/\/\*@include ui\/frame-studio\.js\*\//.test(SRC), 'frame-studio.js include');
  assert.ok(/\/\*@include ui\/frame-studio\.css\*\//.test(SRC), 'frame-studio.css include');
  assert.ok(/id="layTabs"/.test(SRC) && /data-laytab="ready"/.test(SRC) && /data-laytab="frames"/.test(SRC), 'tab bar');
  assert.ok(/Ready design layouts/.test(SRC) && /Customised frames<small id="layTabFramesSum"/.test(SRC), 'tab labels');
  assert.ok(/layTabsRefresh\(\)/.test(SRC), 'buildLayoutPicker calls layTabsRefresh');
  assert.ok(/layTabFollow\(key\)/.test(SRC), 'setLayout calls layTabFollow');
  assert.ok(/fsAddEditButton\(btns, f, ed\)/.test(SRC), 'frame button row has Edit design');
});
test('the tab bar sits above the layout grid, and the grid is still after it', () => {
  const a = SRC.indexOf('id="layTabs"'), b = SRC.indexOf('id="layoutGrid"');
  assert.ok(a > 0 && b > a, 'layTabs before layoutGrid');
});
test('part files only declare var / function at the top level (they are pasted into the booth script)', () => {
  for (const [name, code] of [['frame-studio.js', STUDIO], ['layout-tabs.js', TABS]]) {
    const bad = code.split('\n').filter((l) => /^(const|let|class)\s/.test(l));
    assert.deepEqual(bad, [], name + ' has top-level const/let/class: ' + bad.join(' | '));
  }
});
test('part files have LF line endings', () => {
  assert.ok(!/\r/.test(STUDIO) && !/\r/.test(TABS));
});

// ================================================================================ idle cost
test('loading the part files starts nothing: no timer, no frame loop, no listener', () => {
  const env = E();
  assert.equal(env.calls.timers, 0);
  assert.equal(env.calls.raf, 0);
  assert.equal(env.calls.listeners, 0);
  assert.equal(env.canvases.length, 0, 'no canvas is made until the studio opens');
  assert.equal(env.run('fsS'), null);
});

// ================================================================================ spots: frame <-> studio
test('a frame spot survives frame -> studio -> frame (tilt, photo turn, round, number, layer)', () => {
  const env = E();
  const cases = [
    { x: 0.1, y: 0.2, w: 0.5, h: 0.3 },
    { x: 0.1, y: 0.2, w: 0.5, h: 0.3, a: 12.5 },
    { x: 0.2, y: 0.1, w: 0.4, h: 0.2, a: -30, s: 2, z: 1 },
    { x: 0.05, y: 0.1, w: 0.3, h: 0.5, r: 90 },
    { x: 0.05, y: 0.1, w: 0.3, h: 0.5, r: 270, a: 7 },
    { x: 0.3, y: 0.3, w: 0.4, h: 0.4, r: 180, round: true, s: 3 },
    { x: 0.3, y: 0.3, w: 0.4, h: 0.2, k: { c: [0, 255, 0], t: 26 } },
  ];
  for (const c of cases) {
    const back = env.run(`(function(){ var e = fsSpotFromFrame(${JSON.stringify(c)}, 1200, 1800); return fsSpotToFrame(e, 1200, 1800); })()`);
    for (const k of ['x', 'y', 'w', 'h']) near(back[k], c[k], 1e-3, JSON.stringify(c) + ' ' + k);
    near(back.a || 0, c.a || 0, 0.05, 'a'); assert.equal(back.r || 0, c.r || 0, 'r');
    assert.equal(!!back.round, !!c.round); assert.equal(back.s || 0, c.s || 0); assert.equal(back.z || 0, c.z || 0);
    assert.deepEqual(J(back.k || null), c.k || null);
  }
});
test('turning a studio box any amount becomes a tilt (-45..45) plus a quarter turn of the photo', () => {
  const env = E();
  const r = env.run(`fsSpotToFrame({ x: 600, y: 900, w: 600, h: 300, rot: 100, s: 0, round: false }, 1200, 1800)`);
  near(r.a, 10, 0.05); assert.equal(r.r, 90);
  near(r.w * 1200, 300, 0.1); near(r.h * 1800, 600, 0.1);                // the window itself is the other way round
  const r2 = env.run(`fsSpotToFrame({ x: 600, y: 900, w: 600, h: 300, rot: -135, s: 0 }, 1200, 1800)`);
  assert.ok(Math.abs(r2.a) <= 45 && [0, 90, 180, 270].includes(r2.r || 0));
  const back = env.run(`fsSpotFromFrame(${JSON.stringify(r)}, 1200, 1800).rot`);
  near(back, 100, 0.1);
});
test('a straight box is kept on the page on save; a tilted one may hang over a little', () => {
  const env = E();
  const s = env.run(`fsSpotToFrame({ x: 1190, y: 900, w: 600, h: 300, rot: 0 }, 1200, 1800)`);
  assert.ok(s.x + s.w <= 1.0001 && s.x >= 0, 'straight box inside');
  const t = env.run(`fsSpotToFrame({ x: 1190, y: 900, w: 600, h: 300, rot: 20 }, 1200, 1800)`);
  assert.ok(t.x + t.w > 1, 'tilted box keeps its place');
});
test('fsKeepInside pulls a straight box back on the page (also when turned 90 degrees)', () => {
  const env = E();
  const r = env.run(`(function(){ var d = { w: 1200, h: 1800 }, a = { k: 's', x: 1190, y: 5, w: 600, h: 300, rot: 0 }, b = { k: 's', x: 600, y: 900, w: 3000, h: 300, rot: 90 }, c = { k: 's', x: 1190, y: 5, w: 600, h: 300, rot: 20 };
    fsKeepInside(d, a); fsKeepInside(d, b); fsKeepInside(d, c); return { a: a, b: b, c: c }; })()`);
  assert.equal(r.a.x, 900); assert.equal(r.a.y, 150);
  assert.ok(r.b.h <= 1200 && r.b.w <= 1800, 'a box turned 90 cannot be wider than the page is tall');
  assert.equal(r.c.x, 1190, 'a tilted box is left alone');
});

// ================================================================================ photo numbers
test('photo numbers: unnumbered boxes stay automatic until one is numbered; no gaps', () => {
  const env = E(); const s = newStudio(env);
  env.ctx.__s = s;
  const r2 = env.run(`(function(s){
    var d = s.doc; d.els = [fsMakeSpot(d), fsMakeSpot(d), fsMakeSpot(d)];
    var before = fsManual(d), no0 = fsNewShotNo(d);
    fsSetShot(d, d.els[1], 5);
    return { before: before, no0: no0, nums: d.els.map(function (e) { return e.s; }), no1: fsNewShotNo(d) };
  })(__s)`);
  assert.equal(r2.before, false); assert.equal(r2.no0, 0);
  assert.deepEqual(J(r2.nums), [1, 3, 2], 'box 2 numbered 5 -> compacted: the others take 1 and 2 by order, box 2 is 3rd');
  assert.equal(r2.no1, 4, 'a new box in a numbered frame is the next photo');
});

// ================================================================================ history
test('undo / redo walk the snapshots; a no-change push is ignored; a new change drops the redo steps', () => {
  const env = E(); env.ctx.__s = newStudio(env);
  const r = env.run(`(function(s){
    var d = s.doc, t = fsAddEl(d, fsMakeText(d, { text: 'one' })); s.sel = t.id;
    var same = fsHistPush(s);                          // text added -> 1 step
    t.text = 'two'; var p2 = fsHistPush(s); var p2b = fsHistPush(s);
    t.text = 'three'; fsHistPush(s);
    fsUndo(s); var afterUndo1 = fsSel(s).text;
    fsUndo(s); var afterUndo2 = fsSel(s).text;
    fsRedo(s); var afterRedo = fsSel(s).text;
    fsSel(s).text = 'four'; fsHistPush(s);
    var canRedo = s.hi < s.hist.length - 1;
    return { same: same, p2: p2, p2b: p2b, afterUndo1: afterUndo1, afterUndo2: afterUndo2, afterRedo: afterRedo, canRedo: canRedo, len: s.hist.length };
  })(__s)`);
  assert.equal(r.same, true); assert.equal(r.p2, true); assert.equal(r.p2b, false);
  assert.equal(r.afterUndo1, 'two'); assert.equal(r.afterUndo2, 'one'); assert.equal(r.afterRedo, 'two');
  assert.equal(r.canRedo, false, 'redo steps are dropped by a new change');
});
test('undo stops at the start, redo at the end', () => {
  const env = E(); env.ctx.__s = newStudio(env);
  const r = env.run(`(function(s){ var a = fsUndo(s); var d = s.doc; fsAddEl(d, fsMakeText(d)); fsHistPush(s); var b = fsRedo(s); return [a, b]; })(__s)`);
  assert.deepEqual(J(r), [false, false]);
});
test('history is capped (60) and holds only small JSON, never pictures', () => {
  const env = E(); env.ctx.__s = newStudio(env);
  const r = env.run(`(function(s){ var d = s.doc, t = fsAddEl(d, fsMakeText(d)); for (var i = 0; i < 150; i++) { t.x = i; fsHistPush(s); } var big = 0; s.hist.forEach(function (j) { if (j.length > big) big = j.length; }); return { n: s.hist.length, hi: s.hi, big: big }; })(__s)`);
  assert.equal(r.n, 60); assert.equal(r.hi, 59); assert.ok(r.big < 4000, 'a snapshot is ' + r.big + ' chars');
});
test('undo brings back a deleted element and keeps the selection when it still exists', () => {
  const env = E(); env.ctx.__s = newStudio(env);
  const r = env.run(`(function(s){ var d = s.doc; d.els = []; var t = fsAddEl(d, fsMakeText(d, { text: 'keep me' })); s.sel = t.id; fsHistPush(s);
    fsRemoveEl(d, t); s.sel = ''; fsHistPush(s); var gone = fsTextsOf(d).length; fsUndo(s); return { gone: gone, back: fsTextsOf(d).length, text: fsTextsOf(d)[0].text }; })(__s)`);
  assert.equal(r.gone, 0); assert.equal(r.back, 1); assert.equal(r.text, 'keep me');
});
test('undoing to a picture that was dropped from memory falls back to no artwork, not a crash', () => {
  const env = E(); env.ctx.__s = newStudio(env);
  const r = env.run(`(function(s){ s.arts = { a1: { img: {}, id: '', url: '', name: 'x' } }; s.doc.artTok = 'a1'; fsHistPush(s); s.doc.artTok = ''; fsHistPush(s); delete s.arts.a1; fsUndo(s); return s.doc.artTok; })(__s)`);
  assert.equal(r, '');
});

// ================================================================================ copy & paste, duplicate, order
test('Ctrl+C / Ctrl+V: a pasted text is a new element a little further along each time', () => {
  const env = E(); env.ctx.__s = newStudio(env);
  const r = env.run(`(function(s){ var d = s.doc, t = fsAddEl(d, fsMakeText(d, { text: 'Hello', x: 300, y: 300, rot: 15, color: '#c93d27' })); s.sel = t.id;
    fsCopySel(s); var p1 = fsPasteClip(s), p2 = fsPasteClip(s);
    return { ids: [t.id, p1.id, p2.id], x: [t.x, p1.x, p2.x], rot: p1.rot, color: p1.color, text: p1.text, sel: s.sel === p2.id }; })(__s)`);
  assert.equal(new Set(r.ids).size, 3, 'new ids');
  assert.ok(r.x[1] > r.x[0] && r.x[2] > r.x[1], 'each paste lands further along');
  assert.equal(r.rot, 15); assert.equal(r.color, '#c93d27'); assert.equal(r.text, 'Hello'); assert.equal(r.sel, true);
});
test('pasting into another design (clipboard survives) scales the element to that page', () => {
  const env = E(); env.ctx.__s = newStudio(env, '4r-p');
  env.run(`(function(s){ var d = s.doc, t = fsAddEl(d, fsMakeText(d, { x: 600, y: 900, size: 100 })); s.sel = t.id; fsCopySel(s); })(__s)`);
  env.ctx.__s2 = newStudio(env, 'strip');
  const r = env.run(`(function(s){ var p = fsPasteClip(s); return { x: p.x, size: p.size, w: s.doc.w }; })(__s2)`);
  assert.ok(r.x < 400 && r.size <= 60, 'positions and size were scaled for the 600 px wide strip: x=' + r.x + ' size=' + r.size);
});
test('a pasted photo box is a new photo (numbered frames) or stays automatic', () => {
  const env = E(); env.ctx.__s = newStudio(env);
  const r = env.run(`(function(s){ var d = s.doc; d.els = [fsMakeSpot(d), fsMakeSpot(d)]; s.sel = d.els[0].id; fsCopySel(s); var a = fsPasteClip(s), autoNo = a.s;
    fsSetShot(d, d.els[0], 1); s.sel = d.els[0].id; fsCopySel(s); var b = fsPasteClip(s); return { auto: autoNo, numbered: b.s, n: fsSpotsOf(d).length }; })(__s)`);
  assert.equal(r.auto, 0); assert.equal(r.numbered, 4); assert.equal(r.n, 4);
});
test('Duplicate (same photo) shares the number; Duplicate (new photo) takes the next one', () => {
  const env = E(); env.ctx.__s = newStudio(env);
  const r = env.run(`(function(s){ var d = s.doc; d.els = [fsMakeSpot(d), fsMakeSpot(d)]; s.sel = d.els[1].id;
    var same = fsDuplicate(s, true); var same_s = same.s, first = d.els[0].s; s.sel = d.els[0].id; var fresh = fsDuplicate(s, false);
    return { same_s: same_s, orig: d.els[1].s, first: first, fresh: fresh.s }; })(__s)`);
  assert.equal(r.same_s, r.orig, 'same photo number as the box it was copied from');
  assert.ok(r.fresh > r.same_s, 'a new photo number');
});
test('copy & paste respect the limits (40 photo boxes, 30 texts)', () => {
  const env = E(); env.ctx.__s = newStudio(env);
  const r = env.run(`(function(s){ var d = s.doc; d.els = []; for (var i = 0; i < 40; i++) fsAddEl(d, fsMakeSpot(d)); s.sel = d.els[0].id; fsCopySel(s);
    var spot = fsPasteClip(s); d.els = []; for (i = 0; i < 30; i++) fsAddEl(d, fsMakeText(d)); s.sel = d.els[0].id; fsCopySel(s); var text = fsPasteClip(s);
    return { spot: spot, text: text, canSpot: fsCanAdd({ els: [] }, 's') }; })(__s)`);
  assert.equal(r.spot, null); assert.equal(r.text, null); assert.equal(r.canSpot, true);
});
test('photo boxes stay under the texts (so a text over a box can be picked); front / back move texts only', () => {
  const env = E(); env.ctx.__s = newStudio(env);
  const r = env.run(`(function(s){ var d = s.doc; d.els = []; var t1 = fsAddEl(d, fsMakeText(d, { text: 'a' })), sp = fsAddEl(d, fsMakeSpot(d)), t2 = fsAddEl(d, fsMakeText(d, { text: 'b' })), sp2 = fsAddEl(d, fsMakeSpot(d));
    var kinds = d.els.map(function (e) { return e.k; }).join('');
    fsToBack(d, t2); var afterBack = d.els.map(function (e) { return e.k === 't' ? e.text : 's'; }).join('');
    fsToFront(d, t2); var afterFront = d.els.map(function (e) { return e.k === 't' ? e.text : 's'; }).join('');
    return { kinds: kinds, afterBack: afterBack, afterFront: afterFront, spotFront: fsToFront(d, sp) }; })(__s)`);
  assert.equal(r.kinds, 'sstt'); assert.equal(r.afterBack, 'ssba'); assert.equal(r.afterFront, 'ssab'); assert.equal(r.spotFront, false);
});

// ================================================================================ picking and handles
test('hit test: topmost first, rotated boxes, round spots ignore their corners, text gets a little padding', () => {
  const env = E(); env.ctx.__s = newStudio(env);
  const r = env.run(`(function(s){ var d = s.doc; d.els = [];
    var box = fsAddEl(d, fsMakeSpot(d, { x: 300, y: 300, w: 200, h: 100, rot: 90 }));        // looks 100 wide, 200 tall
    var rnd = fsAddEl(d, fsMakeSpot(d, { x: 800, y: 300, w: 200, h: 200, round: true }));
    var tx = fsAddEl(d, fsMakeText(d, { x: 300, y: 300, size: 40, text: 'Hi' }));
    return { tall: !!fsInside(box, 300, 380), wide: !!fsInside(box, 380, 300), corner: !!fsInside(rnd, 895, 205), centre: !!fsInside(rnd, 800, 300),
      topIsText: fsHitEl(d, 300, 300, 0).id === tx.id, spotWhenNoText: fsHitEl(d, 300, 380, 0).id === box.id, none: fsHitEl(d, 1100, 1700, 0) }; })(__s)`);
  assert.equal(r.tall, true); assert.equal(r.wide, false); assert.equal(r.corner, false); assert.equal(r.centre, true);
  assert.equal(r.topIsText, true); assert.equal(r.spotWhenNoText, true); assert.equal(r.none, null);
});
test('handles: corners resize, the round handle above the box turns it; a touch finger reaches further', () => {
  const env = E();
  const r = env.run(`(function(){ var el = { k: 's', x: 600, y: 900, w: 400, h: 200, rot: 0 }, sc = 0.5, h = fsHandles(el, sc);
    return { se: fsHandleAt(el, 800, 1000, sc, false), nw: fsHandleAt(el, 400, 800, sc, false), rot: fsHandleAt(el, h.rot.x, h.rot.y, sc, false), none: fsHandleAt(el, 600, 900, sc, false),
      mouseMiss: fsHandleAt(el, 800 + 30, 1000, sc, false), touchHit: fsHandleAt(el, 800 + 30, 1000, sc, true), rotY: h.rot.y }; })()`);
  assert.equal(r.se, 'se'); assert.equal(r.nw, 'nw'); assert.equal(r.rot, 'rot'); assert.equal(r.none, null);
  assert.equal(r.mouseMiss, null); assert.equal(r.touchHit, 'se');
  assert.ok(r.rotY < 800, 'the turn handle is above the box');
});
test('drag: move stays on the page and snaps to the middle (not with Alt); a text moves with its centre', () => {
  const env = E();
  const r = env.run(`(function(){ var d = { w: 1200, h: 1800 }, el = { k: 's', x: 500, y: 500, w: 100, h: 100, rot: 0 }, st = { x: 500, y: 500 };
    var g = fsDragMove(el, st, 97, 0, d, true, 0.5);         // 597 is within 8/0.5 = 16 of 600
    var snapped = { x: el.x, gx: g.gx };
    fsDragMove(el, st, 97, 0, d, false, 0.5); var free = el.x;
    fsDragMove(el, st, -9999, 9999, d, false, 0.5); return { snapped: snapped, free: free, x: el.x, y: el.y }; })()`);
  assert.equal(r.snapped.x, 600); assert.equal(r.snapped.gx, 600); assert.equal(r.free, 597); assert.equal(r.x, 0); assert.equal(r.y, 1800);
});
test('drag: resizing a turned box keeps the opposite corner where it was', () => {
  const env = E();
  const r = env.run(`(function(){ var el = { k: 's', x: 600, y: 900, w: 400, h: 200, rot: 30, round: false }, st = fsPlain(el);
    var fixedBefore = fsToDoc(st, -200, -100);                  // the nw corner, which stays while se is dragged
    var target = fsToDoc(st, 300, 180);                         // drag se outwards
    fsDragResize(el, st, 'se', target.x, target.y, false, { w: 1200 });
    var fixedAfter = fsToDoc(el, -el.w / 2, -el.h / 2); return { b: fixedBefore, a: fixedAfter, w: el.w, h: el.h }; })()`);
  near(r.a.x, r.b.x, 1e-6); near(r.a.y, r.b.y, 1e-6); near(r.w, 500, 1e-6); near(r.h, 280, 1e-6);
});
test('drag: a circle stays a circle, Shift keeps a box in proportion, text corners scale the letters', () => {
  const env = E();
  const r = env.run(`(function(){ var c = { k: 's', x: 600, y: 900, w: 200, h: 200, rot: 0, round: true }, cs = fsPlain(c); fsDragResize(c, cs, 'se', 900, 1000, false, { w: 1200 });
    var b = { k: 's', x: 600, y: 900, w: 400, h: 200, rot: 0, round: false }, bs = fsPlain(b); fsDragResize(b, bs, 'se', 900, 1100, true, { w: 1200 });
    var t = { k: 't', x: 600, y: 900, size: 50, rot: 0, text: 'Hi' }, ts = fsPlain(t); ts.d0 = 100; ts.docW = 1200; fsDragResize(t, ts, 'se', 600 + 200, 900, false, { w: 1200 });
    return { cw: c.w, ch: c.h, ratio: b.w / b.h, size: t.size }; })()`);
  assert.equal(r.cw, r.ch); near(r.ratio, 2, 1e-6); near(r.size, 100, 1e-6);
});
test('drag: the round handle turns the element and snaps to 15 degrees (any angle with Shift)', () => {
  const env = E();
  const r = env.run(`(function(){ var el = { k: 's', x: 600, y: 900, w: 200, h: 100, rot: 0 }, out = {};
    fsDragRotate(el, 600, 700, false); out.up = el.rot;                      // straight up = 0
    fsDragRotate(el, 800, 900, false); out.right = el.rot;                   // to the right = 90
    var a = 31 * Math.PI / 180; fsDragRotate(el, 600 + 200 * Math.sin(a), 900 - 200 * Math.cos(a), false); out.near30 = el.rot;
    var b = 38 * Math.PI / 180; fsDragRotate(el, 600 + 200 * Math.sin(b), 900 - 200 * Math.cos(b), false); out.free = el.rot;
    fsDragRotate(el, 600 + 200 * Math.sin(b), 900 - 200 * Math.cos(b), true); out.shift = el.rot; return out; })()`);
  assert.equal(r.up, 0); assert.equal(r.right, 90); assert.equal(r.near30, 30); near(r.free, 38, 0.1); assert.equal(r.shift, 45);
});

// ================================================================================ the new design and the saved parts
test('a new design starts with a photo box and a text (strip: three boxes); size change keeps the layout', () => {
  const env = E();
  const r = env.run(`(function(){ var out = {}; FS_PRESETS.forEach(function (p) { var d = fsNewDoc(p); out[p.id] = [fsSpotsOf(d).length, fsTextsOf(d).length, d.starter]; });
    var d = fsNewDoc(fsPresetById('4r-p')), sp = fsSpotsOf(d)[0], fx = sp.x / d.w, fy = sp.y / d.h; fsResizeDoc(d, 1800, 1200); var sp2 = fsSpotsOf(d)[0];
    return { out: out, same: [fx, fy, sp2.x / d.w, sp2.y / d.h] }; })()`);
  assert.deepEqual(J(r.out['strip']), [3, 1, true]); assert.deepEqual(J(r.out['4r-p']), [1, 1, true]); assert.deepEqual(J(r.out['4r-l']), [1, 1, true]); assert.deepEqual(J(r.out['square']), [1, 1, true]);
  near(r.same[0], r.same[2], 1e-9); near(r.same[1], r.same[3], 1e-9);
});
test('the editable parts: text is stored as 0-1 of the page and comes back at any page size', () => {
  const env = E(); env.ctx.__s = newStudio(env, '4r-p');
  const r = env.run(`(function(s){ var d = s.doc; d.els = [fsMakeSpot(d)]; fsAddEl(d, fsMakeText(d, { text: 'Anna & Ben\\n6 June', x: 600, y: 1500, size: 120, rot: -8, color: '#c93d27', bold: true, italic: true, align: 'left' })); d.bg = '#fbf6ef';
    var p = fsProjectOut(s, 'aBASEBASEBASE1'); fsProjectPut('aFRAMEFRAME12', p); var got = fsProjectGet('aFRAMEFRAME12'); var texts = fsTextsIn(got.texts, 600, 900);
    return { p: p, got: !!got, t: texts[0] }; })(__s)`);
  assert.equal(r.p.baseId, 'aBASEBASEBASE1'); assert.equal(r.p.bg, '#fbf6ef'); near(r.p.texts[0].x, 0.5, 1e-4); near(r.p.texts[0].size, 0.1, 1e-4);
  assert.equal(r.t.text, 'Anna & Ben\n6 June'); near(r.t.x, 300, 0.1); near(r.t.size, 60, 0.1); assert.equal(r.t.rot, -8); assert.equal(r.t.bold, true); assert.equal(r.t.align, 'left');
});
test('loading saved text is defensive: bad colour / align / size / too many texts are cleaned up', () => {
  const env = E();
  const r = env.run(`(function(){ var many = []; for (var i = 0; i < 80; i++) many.push({ t: 'x' });
    var one = fsTextsIn([{ t: 'a', x: 'nope', y: 9, size: 99, color: 'red', align: 'justify', rot: 725 }], 1000, 1000)[0];
    return { n: fsTextsIn(many, 1000, 1000).length, one: one, notArray: fsTextsIn('x', 10, 10).length }; })()`);
  assert.equal(r.n, 30); assert.equal(r.one.color, '#1c1a1e'); assert.equal(r.one.align, 'center'); assert.ok(r.one.size <= 600); assert.equal(r.one.x, 500); assert.equal(r.one.rot, 5); assert.equal(r.notArray, 0);
});
test('forgotten frames lose their saved text parts (nothing piles up in localStorage)', () => {
  const env = makeEnv({ frameById: (id) => (id === 'aKEEPKEEPKEEP1' ? {} : null) });
  load(env, STUDIO);
  env.store.set('pb_fs:aKEEPKEEPKEEP1', '{}'); env.store.set('pb_fs:aGONEGONEGONE1', '{}'); env.store.set('other', '1');
  env.run('fsProjectsTidy()');
  assert.deepEqual([...env.store.keys()].sort(), ['other', 'pb_fs:aKEEPKEEPKEEP1']);
});

// ================================================================================ the picture made on Save
function exportEnv(art) {
  const env = makeEnv({
    punchFrame: (img, spots, key) => { const c = { width: img.width, height: img.height, tag: 'punched', _spots: spots, _key: key, getContext() { return { }; } }; return c; },
  });
  load(env, STUDIO);
  env.ctx.__art = art;
  return env;
}
test('Save order: colour, windows cut out of the colour, the artwork (windows cut), then the texts on top', () => {
  const env = exportEnv({ img: { width: 600, height: 900 }, id: '', url: '', name: 'a' });
  const out = env.run(`(function(){ var s = { doc: fsNewDoc(fsPresetById('4r-p')), arts: { a1: __art }, sel: '' }; s.doc.artTok = 'a1'; s.doc.bg = '#ffeedd';
    s.doc.els = [fsMakeSpot(s.doc, { x: 600, y: 600, w: 500, h: 500 }), fsMakeText(s.doc, { text: 'Hello' }), fsMakeText(s.doc, { text: '   ' })];
    return fsRenderExport(s).then(function (r) { return { w: r.w, h: r.h, spots: r.spots.length }; }); })()`);
  return out.then((r) => {
    assert.equal(r.w, 1200); assert.equal(r.h, 1800); assert.equal(r.spots, 1);
    const names = env.log.map((c) => c[0] + (c[0] === 'set:globalCompositeOperation' ? ':' + c[1] : ''));
    const iFill = names.indexOf('fillRect'), iCut = names.indexOf('set:globalCompositeOperation:destination-out'), iArt = names.lastIndexOf('drawImage'), iText = names.indexOf('fillText');
    assert.ok(iFill >= 0 && iCut > iFill && iArt > iCut && iText > iArt, 'order: ' + [iFill, iCut, iArt, iText]);
    assert.equal(names.filter((n) => n === 'fillText').length, 1, 'an empty text is not drawn');
  });
});
test('Save: no colour = no fill and no cut (the artwork alone, windows cut); no artwork = colour with its windows cut', () => {
  const env = exportEnv({ img: { width: 600, height: 900 }, id: '', url: '', name: 'a' });
  return env.run(`(function(){ var s = { doc: fsNewDoc(fsPresetById('4r-p')), arts: { a1: __art }, sel: '' }; s.doc.artTok = 'a1'; s.doc.bg = ''; s.doc.key = { c: [0, 255, 0], t: 30 };
    return fsRenderExport(s).then(function (r) { return r.spots.length; }); })()`).then(() => {
    const names = env.log.map((c) => c[0] + (c[0] === 'set:globalCompositeOperation' ? ':' + c[1] : ''));
    assert.ok(!names.includes('set:globalCompositeOperation:destination-out'), 'no cut when there is no colour');
    assert.equal(names.indexOf('fillRect'), -1, 'no colour fill');
    const env2 = exportEnv(null);
    return env2.run(`(function(){ var s = { doc: fsNewDoc(fsPresetById('square')), arts: {}, sel: '' }; return fsRenderExport(s).then(function (r) { return r.spots.length; }); })()`).then(() => {
      const n2 = env2.log.map((c) => c[0] + (c[0] === 'set:globalCompositeOperation' ? ':' + c[1] : ''));
      assert.ok(n2.indexOf('fillRect') >= 0 && n2.includes('set:globalCompositeOperation:destination-out'), 'colour then cut');
    });
  });
});
test('Save: the window colour (key) goes to the booth\'s own cutter, and a big page is capped for memory', () => {
  const env = exportEnv({ img: { width: 4000, height: 6000 }, id: '', url: '', name: 'a' });
  return env.run(`(function(){ var s = { doc: fsNewDoc({ id: 'x', w: 4000, h: 6000 }), arts: { a1: __art }, sel: '' }; s.doc.artTok = 'a1'; s.doc.bg = ''; s.doc.key = { c: [0, 255, 0], t: 30 };
    return fsRenderExport(s).then(function (r) { return { w: r.w, h: r.h }; }); })()`).then((r) => {
    assert.ok(Math.max(r.w, r.h) <= 2400, 'capped: ' + r.w + 'x' + r.h);
    near(r.w / r.h, 4000 / 6000, 0.001);
  });
});
test('Save: a picture over the server limit is shrunk a little at a time until it fits', () => {
  const env = makeEnv(); load(env, STUDIO);
  let tries = 0;
  env.ctx.__cv = { width: 1000, height: 1500, toDataURL() { return 'data:image/png;base64,' + 'A'.repeat(3500000); }, getContext() { return { }; } };
  env.doc.createElement = (tag) => { const c = { width: 0, height: 0, getContext() { return { drawImage() { }, set imageSmoothingEnabled(v) { }, set imageSmoothingQuality(v) { } }; }, toDataURL() { tries++; return 'data:image/png;base64,' + 'A'.repeat(tries >= 2 ? 1000 : 3500000); } }; return c; };
  const r = env.run('fsPng(__cv)');
  assert.ok(r.url.length < 3400000 && r.w < 1000 && r.w > 700, 'shrunk to ' + r.w);
});

// ================================================================================ Layout tabs
class FakeEl {
  constructor(cls = []) { this._c = new Set(cls); this.style = {}; this.children = []; this.hidden = false; this.textContent = ''; this._a = {}; const self = this; this.classList = { contains: (c) => self._c.has(c), toggle: (c, on) => { if (on) self._c.add(c); else self._c.delete(c); }, add: (c) => self._c.add(c), remove: (c) => self._c.delete(c) }; }
  getAttribute(k) { return this._a[k] ?? null; } setAttribute(k, v) { this._a[k] = String(v); }
  addEventListener() { }
}
function tabsEnv(extra = {}) {
  const grp = (isF) => new FakeEl(isF ? ['lay-group', 'lay-group-frames'] : ['lay-group']);
  const grid = new FakeEl(); const ready1 = grp(false), ready2 = grp(false), frames = grp(true), fdw = new FakeEl(); grid.children = [frames, ready1, ready2];
  const bar = new FakeEl(); const bReady = new FakeEl(['on']), bFrames = new FakeEl(); bReady.setAttribute('data-laytab', 'ready'); bFrames.setAttribute('data-laytab', 'frames');
  bar.querySelectorAll = () => [bReady, bFrames];
  const els = { layoutGrid: grid, layTabs: bar, layTabNote: new FakeEl(), layTabReadySum: new FakeEl(), layTabFramesSum: new FakeEl() };
  const env = makeEnv({ boothType: 'photo', currentLayout: 'strip', myFrames: [{}, {}, {}], ...extra });
  env.doc.getElementById = (id) => els[id] || null;
  load(env, TABS);
  return { env, grid, ready1, ready2, frames, bar, bReady, bFrames, els };
}
test('tabs: the Ready tab shows the built-in groups and hides the frames group (and the other way round)', () => {
  const t = tabsEnv();
  t.env.run('layTabsRefresh()');
  assert.equal(t.env.run('layTab'), 'ready');
  assert.equal(t.ready1.style.display, ''); assert.equal(t.ready2.style.display, ''); assert.equal(t.frames.style.display, 'none');
  assert.ok(t.bReady.classList.contains('on') && !t.bFrames.classList.contains('on'));
  assert.equal(t.bFrames.getAttribute('aria-selected'), 'false');
  t.env.run("layTabSet('frames')");
  assert.equal(t.ready1.style.display, 'none'); assert.equal(t.frames.style.display, '');
  assert.ok(t.bFrames.classList.contains('on') && !t.bReady.classList.contains('on'));
  assert.equal(t.els.layTabFramesSum.textContent, ' (3)');
  assert.ok(/Create in app/.test(t.els.layTabNote.textContent));
});
test('tabs: the first build opens on the tab of the layout in use', () => {
  const t = tabsEnv({ currentLayout: 'myframe' });
  t.env.run('layTabsRefresh()');
  assert.equal(t.env.run('layTab'), 'frames');
  assert.equal(t.frames.style.display, ''); assert.equal(t.ready1.style.display, 'none');
});
test('tabs: they follow a real change of layout only, so browsing the other tab is not undone', () => {
  const t = tabsEnv();
  t.env.run('layTabsRefresh()');                       // ready
  t.env.run("layTabFollow('myframe')"); assert.equal(t.env.run('layTab'), 'frames');      // a frame was added: show it
  t.env.run("layTabSet('ready')");                                                       // the renter looks at the built-in layouts
  t.env.run("layTabFollow('myframe')"); assert.equal(t.env.run('layTab'), 'ready', 'same layout again: stay');
  t.env.run("layTabFollow('grid')"); assert.equal(t.env.run('layTab'), 'ready');
  t.env.run("layTabFollow('framesheet')"); assert.equal(t.env.run('layTab'), 'frames', 'the collage lives with the frames');
});
test('tabs: trading card / certificate booths have no frames, so no tabs and nothing hidden', () => {
  const t = tabsEnv({ boothType: 'card' });
  t.env.run('layTabsRefresh()');
  assert.equal(t.bar.hidden, true); assert.equal(t.ready1.style.display, ''); assert.equal(t.frames.style.display, '');
});
test('tabs: the Ready tab counts the ticked built-in layouts when guests can choose', () => {
  const t = tabsEnv({ guestPickOn: true, LAYOUT_GROUPS: [{ keys: ['strip', 'grid'] }, { keys: ['land2'] }], isGuestKey: (k) => k !== 'grid' });
  t.env.run('layTabsRefresh()');
  assert.equal(t.els.layTabReadySum.textContent, ' · 2 ticked');
});

// ================================================================================ overlay photos
// An overlay photo is the frame's own overlay { id, x, y, s, r, knockoutWhite, full } shown in the studio as a movable picture.
const AID = 'aOverlayPic0001';
function ovEnv(extra = {}) {
  const FRAME_OV_CACHE = {};
  const env = makeEnv({
    MAX_FRAME_OVS: 30, FRAME_OV_CACHE,
    cleanFrameOverlays: (list) => (list || []).filter((o) => o && /^a[A-Za-z0-9]{8,32}$/.test(o.id)),
    ...extra,
  });
  return load(env, STUDIO);
}
const newStudio2 = (env, preset) => {
  env.run(`__s = (function(){ var s = { doc: fsNewDoc(${preset ? 'fsPresetById("' + preset + '")' : ''}), arts: {}, sel: '', isNew: true, scale: 0.5, dpr: 1, pics: {}, picSeq: 0, pv: null, px: null, keepOv: [], low: false }; fsHistInit(s); s.doc.els = []; return s; })()`);
};
const stubUi = (env) => env.run('fsSyncUi = function () {}; fsChanged = function () {}; fsFit = function () {};');

test('wiring: the toolbar button, side panel and file input for overlay photos exist', () => {
  assert.ok(/data-fs="addimg"/.test(STUDIO) && /data-p="img"/.test(STUDIO) && /class="fs-imgfile"/.test(STUDIO) && /fsOverlaysOut\(s\)/.test(STUDIO));
});

test('overlay <-> studio picture: position, size, tilt, white removal and full-page all survive', () => {
  const env = ovEnv();
  const cases = [
    { id: AID, x: 0.3, y: 0.6, s: 0.4, r: 15 },
    { id: AID, x: 0.5, y: 0.5, s: 0.24, r: -30, knockoutWhite: true },
    { id: AID, x: 1.2, y: -0.2, s: 1.5, r: 90 },
    { id: AID, x: 0.5, y: 0.5, s: 1, r: 0, full: true },
  ];
  for (const ov of cases) {
    const back = env.run(`(function(){ var e = fsImgFromOverlay(${JSON.stringify(ov)}, 400, 200, 1200, 1800); return fsImgToOverlay(e, 1200, 1800, e.aid); })()`);
    assert.deepEqual(J(back), J({ ...ov }), JSON.stringify(ov));
  }
  const el = J(env.run(`fsImgFromOverlay(${JSON.stringify(cases[0])}, 400, 200, 1200, 1800)`));
  near(el.w, 480); near(el.h, 240); near(el.x, 360); near(el.y, 1080); assert.equal(el.rot, 15); assert.equal(el.kw, false);
});
test('overlay photos: size and place are cleaned the way the booth cleans them (4% to 160% wide, centre within 25% of the page)', () => {
  const env = ovEnv();
  const e = J(env.run(`fsImgFromOverlay({ id: '${AID}', x: 9, y: -9, s: 9, r: 725 }, 100, 100, 1000, 1000)`));
  near(e.w, 1600);
  const o = J(env.run(`fsImgToOverlay({ x: 99999, y: -99999, w: 99999, rot: 725 }, 1000, 1000, '${AID}')`));
  assert.equal(o.x, 1.25); assert.equal(o.y, -0.25); assert.equal(o.s, 1.6); assert.equal(o.r, 5);
  const t = J(env.run(`fsImgToOverlay({ x: 5, y: 5, w: 1 }, 1000, 1000, '${AID}')`));
  assert.equal(t.s, 0.04); assert.ok(!('knockoutWhite' in t) && !('full' in t));
});
test('a new overlay photo gets a sensible size: a third of the page (half on a strip), and never taller than the page', () => {
  const env = ovEnv();
  const r = J(env.run(`(function(){ var a = fsMakeImg(fsNewDoc(fsPresetById('4r-p')), 'p1', 1), b = fsMakeImg(fsNewDoc(fsPresetById('strip')), 'p1', 1), c = fsMakeImg(fsNewDoc(fsPresetById('4r-l')), 'p1', 1), d = fsMakeImg(fsNewDoc(fsPresetById('4r-p')), 'p1', 5);
    return { a: a.w, b: b.w, c: c.w, dh: d.h, dH: 1800, ar: d.ar }; })()`));
  assert.equal(r.a, 408); assert.equal(r.b, 312); assert.equal(r.c, 612); assert.ok(r.dh <= 1800 * 0.8 + 1, 'tall picture fits: ' + r.dh); near(r.ar, 5);
});

test('order: photo boxes, then texts, then overlay photos (as the booth draws them); front / back stay inside their own kind', () => {
  const env = ovEnv(); newStudio2(env);
  const r = J(env.run(`(function(s){ var d = s.doc; d.els = [];
    var i1 = fsAddEl(d, fsMakeImg(d, 'p1', 1)), t1 = fsAddEl(d, fsMakeText(d, { text: 'a' })), sp = fsAddEl(d, fsMakeSpot(d)), i2 = fsAddEl(d, fsMakeImg(d, 'p2', 1)), t2 = fsAddEl(d, fsMakeText(d, { text: 'b' }));
    function kinds() { return d.els.map(function (e) { return e.k === 't' ? e.text : (e.k === 'i' ? e.aid : 's'); }).join(','); }
    var start = kinds();
    fsToBack(d, i2); var a = kinds(); fsToFront(d, i2); var b = kinds();
    fsToFront(d, t1); var c = kinds(); fsToBack(d, t2); var e2 = kinds();
    return { start: start, a: a, b: b, c: c, e: e2, spot: fsToFront(d, sp) }; })(__s)`));
  assert.equal(r.start, 's,a,b,p1,p2'); assert.equal(r.a, 's,a,b,p2,p1'); assert.equal(r.b, 's,a,b,p1,p2');
  assert.equal(r.c, 's,b,a,p1,p2', 'a text moved to the front stays under the pictures'); assert.equal(r.e, 's,b,a,p1,p2'); assert.equal(r.spot, false);
});

test('copy & paste an overlay photo: same picture, new element, scaled to the page, limited to 30; a full-page one stays single', () => {
  const env = ovEnv(); newStudio2(env, '4r-p');
  env.run(`(function(s){ var d = s.doc, e = fsAddEl(d, fsMakeImg(d, 'p1', 0.5, { x: 600, y: 900 })); s.sel = e.id; fsCopySel(s); })(__s)`);
  const r = J(env.run(`(function(s){ var p1 = fsPasteClip(s), p2 = fsPasteClip(s); return { same: p1.aid, ids: [p1.id, p2.id], ar: p2.h / p2.w, x: [p1.x, p2.x] }; })(__s)`));
  assert.equal(r.same, 'p1'); assert.notEqual(r.ids[0], r.ids[1]); near(r.ar, 0.5, 1e-9); assert.ok(r.x[1] > r.x[0]);
  newStudio2(env, 'strip'); env.ctx.__s2 = env.ctx.__s;
  const w = J(env.run(`(function(s){ var p = fsPasteClip(s); return { w: p.w, h: p.h }; })(__s2)`));
  near(w.w, 408 * 0.5, 0.5); near(w.h, w.w * 0.5, 1e-6);        // a 1200 wide page -> a 600 wide page: half as wide, same shape
  newStudio2(env);
  const lim = J(env.run(`(function(s){ var d = s.doc; for (var i = 0; i < 30; i++) fsAddEl(d, fsMakeImg(d, 'p1', 1)); s.sel = d.els[0].id; fsCopySel(s); var over = fsPasteClip(s), dup = fsDuplicate(s, false);
    d.els = []; var full = fsAddEl(d, fsMakeImg(d, 'p1', 1, { full: true })); s.sel = full.id; return { over: over, dup: dup, copyFull: fsCopySel(s), dupFull: fsDuplicate(s, false) }; })(__s)`));
  assert.equal(lim.over, null); assert.equal(lim.dup, null); assert.equal(lim.copyFull, false); assert.equal(lim.dupFull, null);
});

test('hit test: an overlay photo is on top; the see-through part of one can be passed over (skip) so what is under it can be picked', () => {
  const env = ovEnv(); newStudio2(env);
  const r = J(env.run(`(function(s){ var d = s.doc; d.els = [];
    var sp = fsAddEl(d, fsMakeSpot(d, { x: 600, y: 900, w: 400, h: 400 })), tx = fsAddEl(d, fsMakeText(d, { x: 600, y: 900, size: 60 })), im = fsAddEl(d, fsMakeImg(d, 'p1', 1, { x: 600, y: 900, w: 800, h: 800 }));
    var top = fsHitEl(d, 600, 900, 8).id === im.id, skipped = fsHitEl(d, 600, 900, 8, function (e) { return e.k === 'i'; }).id === tx.id;
    var skipAll = fsHitEl(d, 600, 900, 8, function (e) { return e.k !== 's'; }).id === sp.id, none = fsHitEl(d, 5, 5, 8);
    var turned = fsAddEl(d, fsMakeImg(d, 'p1', 0.25, { x: 300, y: 300, w: 400, h: 100, rot: 90 }));
    return { top: top, skipped: skipped, skipAll: skipAll, none: none, tall: !!fsInside(turned, 300, 450, 0), wide: !!fsInside(turned, 450, 300, 0) }; })(__s)`));
  assert.equal(r.top, true); assert.equal(r.skipped, true); assert.equal(r.skipAll, true); assert.equal(r.none, null); assert.equal(r.tall, true); assert.equal(r.wide, false);
});

test('drag: an overlay photo keeps its shape when resized, between 4% and 160% of the page, with the opposite corner fixed', () => {
  const env = ovEnv();
  const r = J(env.run(`(function(){ var doc = { w: 1200, h: 1800 }, el = { k: 'i', x: 600, y: 900, w: 400, h: 200, ar: 0.5, rot: 0 }, st = fsPlain(el);
    fsDragResize(el, st, 'se', 1000, 1300, false, doc); var a = { w: el.w, h: el.h, left: el.x - el.w / 2, top: el.y - el.h / 2 };
    el = { k: 'i', x: 600, y: 900, w: 400, h: 200, ar: 0.5, rot: 0 }; st = fsPlain(el); fsDragResize(el, st, 'se', 5000, 5000, false, doc); var big = el.w;
    el = { k: 'i', x: 600, y: 900, w: 400, h: 200, ar: 0.5, rot: 0 }; st = fsPlain(el); fsDragResize(el, st, 'se', 400, 800, false, doc); var small = el.w, smallH = el.h;
    return { a: a, ratio: a.w / a.h, big: big, small: small, smallH: smallH }; })()`));
  near(r.ratio, 2, 1e-6); near(r.a.left, 400, 1e-6); near(r.a.top, 800, 1e-6);       // nw corner (400, 800) did not move
  near(r.big, 1920, 1e-6); near(r.small, 48, 1e-6); near(r.smallH, 24, 1e-6);
});
test('a full-page picture has no handles and cannot be moved, resized or turned', () => {
  const env = ovEnv();
  const r = J(env.run(`(function(){ var doc = { w: 1200, h: 1800 }, el = { k: 'i', full: true, x: 600, y: 900, w: 1200, h: 1800, ar: 1.5, rot: 0 }, st = fsPlain(el);
    fsDragMove(el, st, 300, 300, doc, true, 0.5); fsDragResize(el, st, 'se', 5000, 5000, false, doc); fsDragRotate(el, 900, 100, false);
    return { x: el.x, y: el.y, w: el.w, h: el.h, rot: el.rot, handle: fsHandleAt(el, 1200, 1800, 0.5, true) }; })()`));
  assert.equal(r.x, 600); assert.equal(r.y, 900); assert.equal(r.w, 1200); assert.equal(r.h, 1800); assert.equal(r.rot, 0); assert.equal(r.handle, null);
});

test('changing the page size keeps overlay photos in place and in shape; a full-page one keeps covering the page', () => {
  const env = ovEnv();
  const r = J(env.run(`(function(){ var d = fsNewDoc(fsPresetById('4r-p')); d.els = [];
    var a = fsAddEl(d, fsMakeImg(d, 'p1', 0.5, { x: 300, y: 450, w: 600, h: 300 })), f = fsAddEl(d, fsMakeImg(d, 'p2', 1, { full: true, x: 600, y: 900, w: 1200, h: 1800 }));
    fsResizeDoc(d, 600, 1800); return { x: a.x, y: a.y, w: a.w, h: a.h, f: [f.x, f.y, f.w, f.h] }; })()`));
  near(r.x, 150); near(r.y, 450); near(r.w, 300); near(r.h, 150); assert.deepEqual(r.f, [300, 900, 600, 1800]);
});
test('Find photo spots keeps the overlay photos (it only replaces the photo boxes)', () => {
  const env = ovEnv(); newStudio2(env);
  const r = J(env.run(`(function(s){ var d = s.doc; d.els = [fsMakeSpot(d)]; fsAddEl(d, fsMakeText(d)); fsAddEl(d, fsMakeImg(d, 'p1', 1));
    fsSetSpots(s, [{ x: 0.1, y: 0.1, w: 0.3, h: 0.2 }, { x: 0.1, y: 0.5, w: 0.3, h: 0.2 }], null); return d.els.map(function (e) { return e.k; }).join(''); })(__s)`));
  assert.equal(r, 'ssti', 'two boxes, then the text, then the picture');
});
test('undo / redo bring an overlay photo back (and its place) without storing any picture', () => {
  const env = ovEnv(); newStudio2(env);
  const r = J(env.run(`(function(s){ var d = s.doc, e = fsAddEl(d, fsMakeImg(d, 'p1', 0.5)); s.sel = e.id; fsHistPush(s);
    e.x = 111; fsHistPush(s); fsRemoveEl(d, e); s.sel = ''; fsHistPush(s); var gone = fsImgsOf(d).length;
    fsUndo(s); var back = fsImgsOf(d).length, x = fsImgsOf(d)[0].x; fsUndo(s); var x0 = fsImgsOf(d)[0].x; var big = 0; s.hist.forEach(function (j) { if (j.length > big) big = j.length; });
    return { gone: gone, back: back, x: x, x0: x0, big: big }; })(__s)`));
  assert.equal(r.gone, 0); assert.equal(r.back, 1); assert.equal(r.x, 111); assert.notEqual(r.x0, 111); assert.ok(r.big < 2000, 'snapshot ' + r.big);
});

test('Save: overlay photos are NOT baked into the frame picture (the booth draws them on top as overlays)', () => {
  const env = exportEnv({ img: { width: 600, height: 900 }, id: '', url: '', name: 'a' });
  return env.run(`(function(){ var s = { doc: fsNewDoc(fsPresetById('4r-p')), arts: { a1: __art }, sel: '', pics: {} }; s.doc.artTok = 'a1';
    s.doc.els = [fsMakeSpot(s.doc), fsMakeText(s.doc, { text: 'Hello' }), fsMakeImg(s.doc, 'p1', 1)];
    return fsRenderExport(s).then(function (r) { return r.spots.length; }); })()`).then(() => {
    const draws = env.log.filter((c) => c[0] === 'drawImage').length;
    assert.equal(draws, 2, 'only the artwork (scaled, then the punched copy) is drawn: ' + draws);
    assert.equal(env.log.filter((c) => c[0] === 'fillText').length, 1, 'the text is still baked in');
  });
});

test('Save: pictures become assets once each; overlays come out in layer order, with the unloaded ones kept in front', async () => {
  const added = [];
  const env = ovEnv({ addAsset: async (url) => { added.push(url); return 'aNewAsset' + added.length + 'XXXX'; } });
  newStudio2(env);
  env.ctx.__ko = { canvas: { width: 10, height: 10 }, trimmed: null, removedRatio: 0.2, tooEmpty: false };
  const r = J(await env.run(`(function(s){ var d = s.doc;
    s.pics = { p1: { img: { width: 400, height: 200 }, url: 'data:one', id: '', ko: __ko }, p2: { img: { width: 100, height: 100 }, url: 'data:two', id: '', ko: null } };
    s.keepOv = [{ id: 'aKeptOverlay001', x: 0.1, y: 0.9, s: 0.2, r: 0 }];
    fsAddEl(d, fsMakeImg(d, 'p1', 0.5, { x: 300, y: 450, w: 600, h: 300, rot: 20, kw: true }));
    fsAddEl(d, fsMakeImg(d, 'aOldAssetPic001', 1, { x: 900, y: 1350 }));
    fsAddEl(d, fsMakeImg(d, 'p1', 0.5, { x: 600, y: 900 }));
    fsAddEl(d, fsMakeImg(d, 'p2', 1, { x: 100, y: 100 }));
    return fsOverlaysOut(s).then(function (o) { return { o: o, cache: Object.keys(FRAME_OV_CACHE), p1: s.pics.p1.id }; }); })(__s)`));
  assert.equal(added.length, 2, 'two different pictures uploaded, not four: ' + added.join());
  assert.deepEqual(r.o.map((o) => o.id), ['aKeptOverlay001', 'aNewAsset1XXXX', 'aOldAssetPic001', 'aNewAsset1XXXX', 'aNewAsset2XXXX']);
  assert.equal(r.o[1].knockoutWhite, true); near(r.o[1].x, 0.25); near(r.o[1].s, 0.5); assert.equal(r.o[1].r, 20);
  assert.deepEqual(r.cache, ['aNewAsset1XXXX'], 'the white-removal work is handed to the booth cache');
});

test('adding pictures: size, place, white background off for a plain-white picture, limits, a bad file does not stop the rest', async () => {
  const toasts = [];
  const env = ovEnv({
    showToast: (m) => toasts.push(m),
    readImageFile: async (f) => { if (f.bad) throw new Error('That picture could not be read.'); return 'data:image/png;base64,' + f.name; },
    loadImageUrl: async (u) => ({ width: u.endsWith('wide') ? 400 : 200, height: 200 }),
    seeThroughShare: (img) => (img.width === 200 ? 0 : 0.5),
    knockoutOuterWhiteInfo: () => ({ canvas: { width: 200, height: 200 }, trimmed: { width: 100, height: 100 }, removedRatio: 0.3, tooEmpty: false }),
  });
  newStudio2(env, '4r-p'); stubUi(env);
  env.ctx.fsS = env.ctx.__s;
  const mk = (name, bad) => ({ name, type: 'image/png', bad: !!bad });
  env.ctx.__files = [mk('sq'), mk('wide'), mk('broken', true), { name: 'notes.txt', type: 'text/plain' }];
  await env.run('fsAddPictures(__s, __files, null)');
  const r = J(env.run(`(function(s){ var imgs = fsImgsOf(s.doc); return { n: imgs.length, busy: s.busy, sel: s.sel === imgs[imgs.length - 1].id, kw: imgs.map(function (e) { return e.kw; }), ar: imgs.map(function (e) { return e.ar; }), w: imgs.map(function (e) { return e.w; }), toks: Object.keys(s.pics), hist: s.hist.length }; })(__s)`));
  assert.equal(r.n, 2); assert.equal(r.busy, false); assert.equal(r.sel, true); assert.deepEqual(r.toks, ['p1', 'p2']);
  assert.deepEqual(r.kw, [true, false], 'the square one (opaque) lost its white, the wide one (see-through share 0.5) did not');
  near(r.ar[0], 1); near(r.ar[1], 0.5); assert.equal(r.w[0], 408); assert.ok(r.hist >= 2);
  assert.ok(toasts.some((t) => /could not be read/.test(t)), 'a bad file is reported');
  assert.ok(toasts.some((t) => /2 overlays added/.test(t)));
  // the limit: one more picture over the cap is refused with a plain message
  env.run(`__s.pics = {}; __s.doc.els = []; for (var i = 0; i < 30; i++) fsAddEl(__s.doc, fsMakeImg(__s.doc, 'p' + (i + 1), 1));`);
  toasts.length = 0; await env.run('fsAddPictures(__s, [__files[0]], null)');
  assert.ok(toasts.some((t) => /plenty|limit/i.test(t)));
});
test('adding pictures: dropped at a point they land there (kept on the page); a closed studio is left alone', async () => {
  const env = ovEnv({
    showToast: () => { }, readImageFile: async () => 'data:image/png;base64,x', loadImageUrl: async () => ({ width: 100, height: 100 }),
  });
  newStudio2(env, '4r-p'); stubUi(env); env.ctx.fsS = env.ctx.__s;
  await env.run(`fsAddPictures(__s, [{ name: 'a', type: 'image/png' }], { x: 5000, y: -40 })`);
  const e = J(env.run('fsImgsOf(__s.doc)[0]'));
  assert.equal(e.x, 1200); assert.equal(e.y, 0);
  env.ctx.fsS = null;
  const before = env.run('fsImgsOf(__s.doc).length');
  await env.run(`fsAddPictures(__s, [{ name: 'a', type: 'image/png' }], null)`);
  assert.equal(env.run('fsImgsOf(__s.doc).length'), before);
});

test('white background button: switches the shape to the trimmed picture and back; nothing left = stays off', () => {
  const toasts = [];
  let empty = false;
  const env = ovEnv({
    showToast: (m) => toasts.push(m),
    knockoutOuterWhiteInfo: () => ({ canvas: { width: 200, height: 200 }, trimmed: empty ? null : { width: 200, height: 100 }, removedRatio: 0.3, tooEmpty: empty }),
  });
  newStudio2(env); stubUi(env);
  env.run(`(function(s){ s.pics.p1 = { img: { width: 200, height: 200 }, url: '', id: '', ko: null }; var e = fsAddEl(s.doc, fsMakeImg(s.doc, 'p1', 1)); s.sel = e.id; })(__s)`);
  env.run('fsToggleKw(__s)');
  let r = J(env.run('(function(s){ var e = fsSel(s); return { kw: e.kw, ar: e.ar, h: e.h, w: e.w }; })(__s)'));
  assert.equal(r.kw, true); near(r.ar, 0.5); near(r.h, r.w * 0.5);
  env.run('fsToggleKw(__s)');
  r = J(env.run('(function(s){ var e = fsSel(s); return { kw: e.kw, ar: e.ar }; })(__s)'));
  assert.equal(r.kw, false); near(r.ar, 1);
  empty = true; env.run(`(function(s){ s.pics.p1.ko = null; })(__s)`);
  env.run('fsToggleKw(__s)');
  assert.equal(J(env.run('fsSel(__s).kw')), false); assert.ok(toasts.some((t) => /nothing left/i.test(t)));
});

test('loading a frame: its overlays become pictures (the booth\'s own white removal and shape); one whose picture is missing is kept as it was', () => {
  const frame = { id: 'aFrameFrame0001', w: 1200, h: 1800, spots: [], overlays: [
    { id: 'aHaveOverlay001', x: 0.5, y: 0.4, s: 0.5, r: 10 },
    { id: 'aMissingOvl0001', x: 0.2, y: 0.2, s: 0.3, r: 0 },
    { id: 'aFullOverlay001', x: 0.5, y: 0.5, s: 1, r: 0, full: true },
  ] };
  const env = ovEnv({
    frameOverlayList: (f) => f.overlays,
    frameOverlaySource: (ov) => (ov.id === 'aMissingOvl0001' ? null : { width: 400, height: ov.knockoutWhite ? 100 : 200 }),
  });
  newStudio2(env, '4r-p'); env.ctx.__f = frame;
  env.run('fsLoadOverlays(__s, __f)');
  const r = J(env.run('(function(s){ return { imgs: fsImgsOf(s.doc).map(function (e) { return { aid: e.aid, w: e.w, h: e.h, full: e.full, rot: e.rot }; }), keep: s.keepOv }; })(__s)'));
  assert.equal(r.imgs.length, 2); assert.equal(r.imgs[0].aid, 'aHaveOverlay001'); near(r.imgs[0].w, 600); near(r.imgs[0].h, 300); assert.equal(r.imgs[0].rot, 10);
  assert.equal(r.imgs[1].full, true); assert.equal(r.imgs[1].w, 1200); assert.equal(r.imgs[1].h, 1800);
  assert.deepEqual(r.keep.map((o) => o.id), ['aMissingOvl0001']);
});

test('the preview: a small picture is drawn as it is, a big one from one small cached copy that is reused, at most 8 copies, all freed on Close', () => {
  const env = ovEnv(); newStudio2(env);
  const big = { width: 2400, height: 1800 }, small = { width: 300, height: 200 };
  env.ctx.__big = big; env.ctx.__small = small;
  const r = J(env.run(`(function(s){ var out = {};
    s.pics.b = { img: __big, url: '', id: '', ko: null }; s.pics.s = { img: __small, url: '', id: '', ko: null };
    var eb = fsMakeImg(s.doc, 'b', 0.75, { w: 300, h: 225 }), es = fsMakeImg(s.doc, 's', 0.667, { w: 300, h: 200 });
    out.small = fsImgPreview(s, es, 0.5) === __small; var c1 = fsImgPreview(s, eb, 0.5); out.cached = c1 !== __big && c1.width < 2400; out.w1 = c1.width;
    var c2 = fsImgPreview(s, eb, 0.5); out.reused = c1 === c2;
    var huge = fsMakeImg(s.doc, 'b', 0.75, { w: 2400, h: 1800 }); out.huge = fsImgPreview(s, huge, 0.5) === __big;   // shown big: the picture itself, not a blurry copy
    for (var i = 0; i < 12; i++) { s.pics['x' + i] = { img: { width: 2400, height: 1800 }, url: '', id: '', ko: null }; fsImgPreview(s, fsMakeImg(s.doc, 'x' + i, 0.75, { w: 300, h: 225 }), 0.5); }
    out.n = Object.keys(s.pv).length; out.scaleFor = null; return out; })(__s)`));
  assert.equal(r.small, true); assert.equal(r.cached, true); assert.ok(r.w1 <= 1024 && r.w1 >= 128, 'cache ' + r.w1); assert.equal(r.reused, true); assert.equal(r.huge, true); assert.ok(r.n <= 8, 'copies ' + r.n);
  const cvs = env.run('(function(s){ return Object.keys(s.pv).map(function (k) { return s.pv[k].cv; }); })(__s)');
  env.ctx.fsS = env.ctx.__s; env.run('fsFree(__s)');
  assert.ok([...cvs].every((c) => c.width === 0 && c.height === 0), 'every cached copy was released');
});
test('the preview is smaller still on a low-memory device', () => {
  const env = ovEnv(); newStudio2(env); env.run('__s.low = true');
  const r = J(env.run(`(function(s){ s.pics.b = { img: { width: 2400, height: 1800 }, url: '', id: '', ko: null }; var e = fsMakeImg(s.doc, 'b', 0.75, { w: 240, h: 180 }); var c = fsImgPreview(s, e, 0.5); return c.width; })(__s)`));
  assert.ok(r <= 640, 'copy ' + r);
});

test('clicking through: a see-through part of a picture is not "solid"; a solid part, a full-page picture and a missing picture are', () => {
  let alpha = 0;
  const env = ovEnv();
  env.doc.createElement = (tag) => {
    if (tag !== 'canvas') return {};
    return { width: 0, height: 0, getContext() { return { clearRect() { }, drawImage() { }, getImageData(x, y, w, h) { const d = new Uint8ClampedArray(w * h * 4); for (let i = 3; i < d.length; i += 4) d[i] = alpha; return { data: d }; } }; } };
  };
  newStudio2(env);
  env.run(`__s.pics.p1 = { img: { width: 400, height: 400 }, url: '', id: '', ko: null }; __el = fsMakeImg(__s.doc, 'p1', 1, { x: 600, y: 900, w: 400, h: 400 });`);
  alpha = 0; assert.equal(env.run('fsImgSolidAt(__s, __el, 600, 900)'), false);
  alpha = 255; assert.equal(env.run('fsImgSolidAt(__s, __el, 600, 900)'), true);
  alpha = 0; assert.equal(env.run('fsImgSolidAt(__s, Object.assign({}, __el, { full: true }), 600, 900)'), true);
  assert.equal(env.run('fsImgSolidAt(__s, Object.assign({}, __el, { aid: "pMissing" }), 600, 900)'), true, 'no picture to look at: treat as solid');
});

test('a copied picture follows its saved id when the studio closes; an unsaved one is forgotten', () => {
  const env = ovEnv(); newStudio2(env); env.ctx.fsS = env.ctx.__s;
  env.run(`__s.pics.p1 = { img: {}, url: '', id: 'aSavedPicture001', ko: null }; fsClip = { k: 'i', aid: 'p1' };`);
  env.run('fsFree(__s)');
  assert.equal(env.run('fsClip.aid'), 'aSavedPicture001');
  newStudio2(env); env.ctx.fsS = env.ctx.__s;
  env.run(`__s.pics.p9 = { img: {}, url: '', id: '', ko: null }; fsClip = { k: 'i', aid: 'p9' };`);
  env.run('fsFree(__s)');
  assert.equal(env.run('fsClip'), null);
  newStudio2(env); env.ctx.fsS = env.ctx.__s;
  env.run(`fsClip = { k: 'i', aid: 'aSomeOtherAsset1' };`); env.run('fsFree(__s)');
  assert.equal(env.run('fsClip.aid'), 'aSomeOtherAsset1', 'a picture that is already an asset stays copyable');
});

// ================================================================================ live auto-text fields (Date, #0001, Time, Event name)
test('live auto-text wiring: toolbar, inspector, drawFrameInto, session cache guard, persistence, summary bar', () => {
  assert.ok(/data-fs="addauto"/.test(STUDIO), 'Auto text toolbar button');
  assert.ok(/data-tok="date"/.test(STUDIO) && /data-tok="no"/.test(STUDIO) && /data-tok="time"/.test(STUDIO) && /data-tok="event"/.test(STUDIO), 'token chips');
  assert.ok(/fsDrawFieldsList\(ctx, f, x, y, w, h, opts\)/.test(SRC), 'drawFrameInto draws live fields');
  assert.ok(/fsLayoutUsesSessionNo\(layoutKey\)/.test(SRC), 'layoutUsesSessionNumber checks custom frame fields');
  assert.ok(/fsAddLiveSummaryRow\(ctx, f\)/.test(SRC), 'refreshFrameUI renders live summary bar');
  assert.ok(/fsCleanFields\(f\.fields\)/.test(SRC), 'serialize/sanitize clean f.fields');
});

test('live field formatting: all date, number, time, event and combined tokens resolve accurately', () => {
  const env = E();
  const r = J(env.run(`(function(){
    var d = new Date(2026, 11, 16, 14, 5, 0);
    var dMid = new Date(2026, 0, 5, 0, 9, 0);
    var dNoon = new Date(2026, 0, 5, 12, 30, 0);
    return {
      mdy2: fsFormatDate(d, 'mdy2'), mdy4: fsFormatDate(d, 'mdy4'), dmy4: fsFormatDate(d, 'dmy4'),
      ymd: fsFormatDate(d, 'ymd'), mon: fsFormatDate(d, 'mon'), MON: fsFormatDate(d, 'MON'),
      hash4: fsFormatNo(7, 'hash4'), no4: fsFormatNo(42, 'no4'), pad4: fsFormatNo(7, 'pad4'),
      pad3: fsFormatNo(7, 'pad3'), hash: fsFormatNo(7, 'hash'), plain: fsFormatNo(7, 'plain'),
      t12: fsFormatTime(d, '12h'), t24: fsFormatTime(d, '24h'), tMid: fsFormatTime(dMid, '12h'), tNoon: fsFormatTime(dNoon, '12h'),
      combo: fsFieldResolve({ text: 'VOL. 01 · {no} · {date} · {time} · {event}', df: 'ymd', nf: 'no4', tf: '24h' }, { now: d, sessionNo: 12, eventName: 'Ana & Ben' }),
      evDate: fsFieldResolve({ text: '{date}', ds: 'event', df: 'mon' }, { now: d, eventDate: '2027-02-14' }),
      evFallback: fsFieldResolve({ text: '{date}', ds: 'event', df: 'ymd' }, { now: d, eventDate: '' }),
      evPrevBlank: fsFieldResolve({ text: '{event}' }, { eventName: '', isPreview: true }),
      evLiveBlank: fsFieldResolve({ text: '{event}' }, { eventName: '', isPreview: false }),
    };
  })()`));
  assert.equal(r.mdy2, '12/16/26'); assert.equal(r.mdy4, '12/16/2026'); assert.equal(r.dmy4, '16/12/2026');
  assert.equal(r.ymd, '2026.12.16'); assert.equal(r.mon, 'Dec 16, 2026'); assert.equal(r.MON, 'DEC 16, 2026');
  assert.equal(r.hash4, '#0007'); assert.equal(r.no4, 'NO. 0042'); assert.equal(r.pad4, '0007');
  assert.equal(r.pad3, '007'); assert.equal(r.hash, '#7'); assert.equal(r.plain, '7');
  assert.equal(r.t12, '2:05 PM'); assert.equal(r.t24, '14:05'); assert.equal(r.tMid, '12:09 AM'); assert.equal(r.tNoon, '12:30 PM');
  assert.equal(r.combo, 'VOL. 01 · NO. 0012 · 2026.12.16 · 14:05 · Ana & Ben');
  assert.equal(r.evDate, 'Feb 14, 2027'); assert.equal(r.evFallback, '2026.12.16');
  assert.equal(r.evPrevBlank, 'Event Name'); assert.equal(r.evLiveBlank, '');
});

test('live field round-trip & sanitization: compact JSON, drops non-tokens, caps at 12', () => {
  const env = E();
  const r = J(env.run(`(function(){
    var el = fsMakeText({ w: 1200, h: 1800 }, { x: 300, y: 1620, size: 60, rot: -5, text: 'ISSUE {no} · {date}', font: "'Courier New', monospace", color: '#111111', bold: true, align: 'left', df: 'MON', ds: 'event', nf: 'no4' });
    var saved = fsFieldToFrame(el, 1200, 1800);
    var back = fsFieldFromFrame(saved, 600, 900);
    var many = []; for (var i = 0; i < 20; i++) many.push({ t: '{no}', x: 0.5, y: 0.5, size: 0.05 });
    var cleaned = fsCleanFields([{ t: 'plain static text' }, { t: '{date}', x: 9, y: -9, size: 9, color: 'bad', df: 'bad', ds: 'bad' }]);
    return { saved: saved, back: back, cap: fsCleanFields(many).length, cleaned: cleaned, sum: fsFieldSummary([saved]) };
  })()`));
  assert.equal(r.saved.x, 0.25); assert.equal(r.saved.y, 0.9); assert.equal(r.saved.size, 0.05);
  assert.equal(r.saved.rot, -5); assert.equal(r.saved.bold, true); assert.equal(r.saved.align, 'left');
  assert.equal(r.saved.df, 'MON'); assert.equal(r.saved.ds, 'event'); assert.equal(r.saved.nf, 'no4');
  assert.ok(!('tf' in r.saved), 'unused time format is omitted');
  near(r.back.x, 150); near(r.back.y, 810); near(r.back.size, 30); assert.equal(r.back.ds, 'event');
  assert.equal(r.cap, 12);
  assert.equal(r.cleaned.length, 1, 'non-token item dropped');
  assert.equal(r.cleaned[0].x, 1.1); assert.equal(r.cleaned[0].y, -0.1); assert.equal(r.cleaned[0].size, 0.4); assert.equal(r.cleaned[0].color, '#1c1a1e');
  assert.equal(r.sum, 'Date · #0001');
});

test('Save: live auto-text fields are NOT baked into the PNG (only static texts are baked)', () => {
  const env = exportEnv({ img: { width: 600, height: 900 }, id: '', url: '', name: 'a' });
  return env.run(`(function(){ var s = { doc: fsNewDoc(fsPresetById('4r-p')), arts: { a1: __art }, sel: '', pics: {} }; s.doc.artTok = 'a1'; s.doc.bg = '';
    s.doc.els = [fsMakeSpot(s.doc), fsMakeText(s.doc, { text: 'Static Title' }), fsMakeText(s.doc, { text: '{date}' }), fsMakeText(s.doc, { text: 'NO. {no}' })];
    return fsRenderExport(s).then(function () { return fsFieldsOut(s.doc); }); })()`).then((fields) => {
    const fills = env.log.filter((c) => c[0] === 'fillText').map((c) => c[1]);
    assert.deepEqual(fills, ['Static Title'], 'only static text was baked into PNG: ' + JSON.stringify(fills));
    assert.equal(fields.length, 2);
    assert.equal(fields[0].t, '{date}');
    assert.equal(fields[1].t, 'NO. {no}');
  });
});

test('in-place save: uploaded Canva PNG with only live fields / overlays / spots saves in place; static text or bg forces a PNG export', () => {
  const env = E();
  const r = J(env.run(`(function(){
    var src = { id: 'aCanvaFrame0001', w: 1200, h: 1800, spots: [{ x: 0.1, y: 0.1, w: 0.8, h: 0.6 }] };
    var s = { studioMade: false, arts: { art0: { id: 'aCanvaFrame0001', img: {} } }, doc: { w: 1200, h: 1800, bg: '', artTok: 'art0', els: [fsMakeSpot({ w: 1200, h: 1800 }), fsMakeText({ w: 1200, h: 1800 }, { text: '{no}' })] } };
    var okLiveOnly = fsCanSaveInPlace(s, src);
    s.doc.els.push(fsMakeText({ w: 1200, h: 1800 }, { text: 'Baked Hello' }));
    var withStatic = fsCanSaveInPlace(s, src);
    s.doc.els.pop();
    s.doc.bg = '#ffffff';
    var withBg = fsCanSaveInPlace(s, src);
    s.doc.bg = '';
    s.studioMade = true;
    var studioFrame = fsCanSaveInPlace(s, src);
    return { okLiveOnly: okLiveOnly, withStatic: withStatic, withBg: withBg, studioFrame: studioFrame };
  })()`));
  assert.equal(r.okLiveOnly, true);
  assert.equal(r.withStatic, false);
  assert.equal(r.withBg, false);
  assert.equal(r.studioFrame, false);
});

test('fsDrawFieldsList draws resolved live fields onto custom frames and fsLayoutUsesSessionNo detects {no}/{time}', () => {
  const f1 = { id: 'aFrameNo0000001', fields: [{ t: '{no}', x: 0.2, y: 0.1, size: 0.05, font: 'Arial', color: '#000000' }, { t: '{event}', x: 0.5, y: 0.9, size: 0.05, font: 'Arial', color: '#000000' }] };
  const f2 = { id: 'aFrameDateOnly1', fields: [{ t: '{date}', x: 0.5, y: 0.9, size: 0.05, font: 'Arial', color: '#000000' }] };
  const env = makeEnv({
    sessionNumber: 9,
    labelInput: { value: '' },
    activeFrame: () => f1,
    frameById: (id) => (id === f1.id ? f1 : (id === f2.id ? f2 : null)),
    liveSheetItems: () => [{ f: f1.id }],
    sheetPieceById: (id) => (id === f1.id ? f1 : null),
  });
  load(env, STUDIO);
  env.ctx.__f1 = f1;
  env.ctx.__f2 = f2;
  const r = J(env.run(`(function(){
    var c = document.createElement('canvas'); c.width = 600; c.height = 900;
    fsDrawFieldsList(c.getContext('2d'), __f1, 0, 0, 600, 900, null);
    return {
      myframe: fsLayoutUsesSessionNo('myframe'),
      byIdNo: fsLayoutUsesSessionNo('frame:' + __f1.id),
      byIdDate: fsLayoutUsesSessionNo('frame:' + __f2.id),
      sheet: fsLayoutUsesSessionNo('framesheet'),
      strip: fsLayoutUsesSessionNo('strip'),
    };
  })()`));
  const fills = env.log.filter((c) => c[0] === 'fillText').map((c) => c[1]);
  assert.deepEqual(fills, ['#0009'], 'live capture draws #0009 and skips blank {event}: ' + JSON.stringify(fills));
  assert.equal(r.myframe, true); assert.equal(r.byIdNo, true); assert.equal(r.byIdDate, false); assert.equal(r.sheet, true); assert.equal(r.strip, false);
});

test('Auto text helper cycles Date -> # No. -> Time -> Event, sits on top of overlays, and token chips switch or combine cleanly', () => {
  const env = ovEnv(); newStudio2(env, '4r-p'); stubUi(env);
  const r = J(env.run(`(function(s){
    fsAddEl(s.doc, fsMakeSpot(s.doc));
    fsAddEl(s.doc, fsMakeImg(s.doc, 'p1', 1));
    fsAddAutoField(s, ''); var first = fsSel(s).text;
    fsApplyTokenChip(s, fsSel(s), 'no'); var switched = fsSel(s).text;
    fsSel(s)._freshAuto = false;
    fsApplyTokenChip(s, fsSel(s), 'date'); var combined = fsSel(s).text;
    fsAddAutoField(s, ''); var second = fsSel(s).text;
    var layers = s.doc.els.map(fsLayerOf).join(',');
    return { first: first, switched: switched, combined: combined, second: second, layers: layers };
  })(__s)`));
  assert.equal(r.first, '{date}');
  assert.equal(r.switched, '{no}');
  assert.equal(r.combined, '{no} · {date}');
  assert.equal(r.second, '{time}', 'date and no are already used, so next auto field picks time');
  assert.equal(r.layers, 's,i,lt,lt', 'live auto-texts sit on top of overlay photos');
});

test('profiles-merge.mjs cleanFrames preserves valid live fields and drops invalid ones', async () => {
  const mod = await import('../netlify/lib/profiles-merge.mjs');
  const out = mod.cleanFrames([
    { id: 'aFrameSync00001', w: 1200, h: 1800, spots: [{ x: 0.1, y: 0.1, w: 0.8, h: 0.6 }], fields: [{ t: '{no}', x: 0.5, y: 0.9, size: 0.05 }, { t: 'not a token' }], savedAt: 100 },
    { id: 'aFrameSync00002', w: 1200, h: 1800, spots: [{ x: 0.1, y: 0.1, w: 0.8, h: 0.6 }], fields: [{ t: 'bad' }], savedAt: 100 },
  ]);
  assert.equal(out[0].fields.length, 1);
  assert.equal(out[0].fields[0].t, '{no}');
  assert.equal('fields' in out[1], false, 'empty/invalid fields array is stripped cleanly');
});

await runAll();
