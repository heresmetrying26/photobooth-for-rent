// Saved profiles: joins two copies of a customer's list (the server's and one device's).
// The newer save of each profile wins, and a delete beats an older save, so two tablets
// adding / renaming / deleting profiles never overwrite each other.
export const MAX_PROFILES = 12;
export const MAX_THEMES = 40;
export const MAX_FRAMES = 100;
export const MAX_SPIN_PRESETS = 30;
export const MAX_TOMBS = 60;
export const MAX_FRAME_TOMBS = 200;
export const MAX_SPIN_TOMBS = 100;

const ASSET_ID_RE = /^a[A-Za-z0-9]{8,32}$/;
const THUMB_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

// Keeps only well-formed profiles (and only the fields we know), so a bad client can't store junk.
// Vouchers and print counts stay separate per device (never copied across devices through synced profiles).
export function cleanProfiles(list) {
  return (Array.isArray(list) ? list : [])
    .filter((p) => p && typeof p === 'object' && typeof p.id === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(p.id)
      && typeof p.name === 'string' && p.settings && typeof p.settings === 'object' && !Array.isArray(p.settings))
    .map((p) => ({
      id: p.id,
      name: p.name.slice(0, 40),
      savedAt: Number(p.savedAt) || Date.now(),
      settings: p.settings,
      ...(ASSET_ID_RE.test(String(p.bgAssetId || '')) ? { bgAssetId: p.bgAssetId } : {}),
      ...(typeof p.bgSig === 'string' ? { bgSig: p.bgSig.slice(0, 40) } : {}),
      ...(typeof p.thumb === 'string' && p.thumb.length < 20000 && THUMB_RE.test(p.thumb) ? { thumb: p.thumb } : {}),
      ...(cleanDevice(p.device) ? { device: cleanDevice(p.device) } : {}),
    }));
}

// Voucher batches saved with a profile: [{ id, label, tier, price, prints, at, codes: ['12345678', '12345678u', '12345678v'] }]
export const MAX_VOUCHER_CODES = 1500;
const CODE_RE = /^\d{8}[uv]?$/;
export function cleanVouchers(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  let total = 0;
  for (const b of list.slice(0, 40)) {
    if (!b || typeof b !== 'object' || typeof b.id !== 'string' || b.id.length > 60 || !Array.isArray(b.codes)) continue;
    const codes = b.codes.filter((c) => typeof c === 'string' && CODE_RE.test(c));
    if (!codes.length || total + codes.length > MAX_VOUCHER_CODES) continue;
    total += codes.length;
    out.push({
      id: b.id,
      label: String(b.label || '').replace(/[<>]/g, '').slice(0, 40),
      tier: b.tier === 'receipt' || b.tier === 'photo' ? b.tier : 'all',
      price: Math.max(0, Math.min(20000, Math.floor(Number(b.price) || 0))),
      prints: Math.max(0, Math.min(10, Math.floor(Number(b.prints) || 0))),
      at: Number(b.at) || 0,
      codes,
    });
  }
  return out;
}

// Print choices kept on the device (paper size, own sizes, keychain printing, photographer's big print).
export function cleanDevice(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const out = {};
  if (typeof d.paper === 'string' && d.paper.length <= 24) out.paper = d.paper;
  if (Array.isArray(d.ownSizes)) out.ownSizes = d.ownSizes.filter((k) => typeof k === 'string' && k.length <= 24).slice(0, 6);
  if (typeof d.boothPaper === 'string' && d.boothPaper.length <= 24) out.boothPaper = d.boothPaper;
  // Setup, Layout: a layout's or frame's own paper size and printer.
  for (const [k, max] of [['layoutPaperMap', 24], ['layoutPrinterMap', 120]]) {
    const m = d[k];
    if (!m || typeof m !== 'object' || Array.isArray(m)) continue;
    const keep = Object.entries(m).filter(([lk, v]) => /^(?!__proto__$)[A-Za-z0-9:_-]{1,90}$/.test(lk) && typeof v === 'string' && v && v.length <= max).slice(0, 200);
    if (keep.length) out[k] = Object.fromEntries(keep);
  }
  if (typeof d.keychain === 'boolean') out.keychain = d.keychain;
  if (typeof d.deskSolo === 'boolean') out.deskSolo = d.deskSolo;
  if (typeof d.deskTpl === 'string' && /^[A-Za-z0-9:_-]{1,90}$/.test(d.deskTpl)) out.deskTpl = d.deskTpl;    // the Photographer desk's template (booth layout, built-in layout or "frame:<id>")
  if (d.deskFill === 'multi' || d.deskFill === 'repeat1') out.deskFill = d.deskFill;
  return Object.keys(out).length ? out : null;
}

export function cleanTombs(t) {
  const out = {};
  if (t && typeof t === 'object' && !Array.isArray(t)) {
    for (const k of Object.keys(t).slice(0, 200)) {
      if (/^[A-Za-z0-9-]{1,40}$/.test(k) && Number(t[k]) > 0) out[k] = Number(t[k]);
    }
  }
  return out;
}

export function mergeProfiles(a, ta, b, tb) {
  const tomb = {};
  for (const t of [cleanTombs(ta), cleanTombs(tb)]) for (const k of Object.keys(t)) tomb[k] = Math.max(tomb[k] || 0, t[k]);
  const keep = Object.keys(tomb).sort((x, y) => tomb[y] - tomb[x]).slice(0, MAX_TOMBS);
  const tombs = {};
  for (const k of keep) tombs[k] = tomb[k];
  const byId = {};
  for (const p of cleanProfiles(a).concat(cleanProfiles(b))) {
    const o = byId[p.id];
    if (!o || p.savedAt > o.savedAt) byId[p.id] = p;
  }
  const profiles = Object.values(byId)
    .filter((p) => !(tombs[p.id] >= p.savedAt))
    .sort((x, y) => y.savedAt - x.savedAt)
    .slice(0, MAX_PROFILES);
  return { profiles, deleted: tombs };
}

export function cleanThemes(list) {
  return (Array.isArray(list) ? list : [])
    .filter((t) => t && typeof t === 'object' && typeof t.id === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(t.id)
      && typeof t.name === 'string' && t.settings && typeof t.settings === 'object' && !Array.isArray(t.settings))
    .map((t) => ({
      id: t.id,
      name: t.name.slice(0, 40),
      mine: true,
      savedAt: Number(t.savedAt) || Date.now(),
      settings: t.settings,
      ...(typeof t.thumb === 'string' && t.thumb.length < 30000 && THUMB_RE.test(t.thumb) ? { thumb: t.thumb } : {}),
    }));
}

export function mergeThemes(a, ta, b, tb) {
  const tomb = {};
  for (const t of [cleanTombs(ta), cleanTombs(tb)]) for (const k of Object.keys(t)) tomb[k] = Math.max(tomb[k] || 0, t[k]);
  const keep = Object.keys(tomb).sort((x, y) => tomb[y] - tomb[x]).slice(0, MAX_TOMBS);
  const tombs = {};
  for (const k of keep) tombs[k] = tomb[k];
  const byId = {};
  for (const t of cleanThemes(a).concat(cleanThemes(b))) {
    const o = byId[t.id];
    if (!o || t.savedAt > o.savedAt) byId[t.id] = t;
  }
  const themes = Object.values(byId)
    .filter((t) => !(tombs[t.id] >= t.savedAt))
    .sort((x, y) => y.savedAt - x.savedAt)
    .slice(0, MAX_THEMES);
  return { themes, deleted: tombs };
}

export function cleanFrameTombs(t) {
  const out = {};
  if (t && typeof t === 'object' && !Array.isArray(t)) {
    for (const k of Object.keys(t).slice(0, 400)) {
      if (ASSET_ID_RE.test(k) && Number(t[k]) > 0) out[k] = Number(t[k]);
    }
  }
  return out;
}

// Uploaded frames belong to the account (never lost across events, profiles or devices).
// Keeps only well-formed frame definitions while preserving every layout / spot / section / overlay field.
export function cleanFrames(list) {
  return (Array.isArray(list) ? list : [])
    .filter((f) => f && typeof f === 'object' && typeof f.id === 'string' && ASSET_ID_RE.test(f.id)
      && Array.isArray(f.spots) && f.spots.length > 0)
    .map((f) => {
      const out = { ...f, id: f.id, savedAt: Math.max(0, Number(f.savedAt) || 0) };
      if (typeof out.name === 'string') out.name = out.name.trim().slice(0, 40) || undefined;
      if (Array.isArray(out.fields)) {
        const cleaned = out.fields
          .filter((fd) => fd && typeof fd === 'object' && typeof fd.t === 'string' && /\{(date|no|time|event)\}/i.test(fd.t))
          .slice(0, 12);
        if (cleaned.length) out.fields = cleaned;
        else delete out.fields;
      } else if ('fields' in out) {
        delete out.fields;
      }
      return out;
    });
}

// Two-way timestamp + tombstone merge for account-level uploaded frames.
// An empty device (frames: [], deleted: {}) NEVER wipes existing account frames.
// Explicit user removal records a tombstone timestamp; a newer edit or re-upload beats an older delete.
export function mergeFrames(a, ta, b, tb) {
  const tomb = {};
  for (const t of [cleanFrameTombs(ta), cleanFrameTombs(tb)]) {
    for (const k of Object.keys(t)) tomb[k] = Math.max(tomb[k] || 0, t[k]);
  }
  const keep = Object.keys(tomb).sort((x, y) => tomb[y] - tomb[x]).slice(0, MAX_FRAME_TOMBS);
  const tombs = {};
  for (const k of keep) tombs[k] = tomb[k];

  const order = [];
  const byId = {};
  for (const f of cleanFrames(a).concat(cleanFrames(b))) {
    const o = byId[f.id];
    if (!o) {
      order.push(f.id);
      byId[f.id] = f;
    } else if (f.savedAt > o.savedAt) {
      byId[f.id] = f;
    } else if (f.savedAt === o.savedAt && !o.name && f.name) {
      byId[f.id] = f;
    }
  }
  const frames = order
    .map((id) => byId[id])
    .filter((f) => f && !(tombs[f.id] && tombs[f.id] >= (f.savedAt || 0)))
    .slice(0, MAX_FRAMES);
  return { frames, deleted: tombs };
}

// Custom frame order (Setup > Layout > Customised frames > Arrange frames): one per licence code.
// { on, ids, savedAt }: the newer save wins as a whole. Frames not in ids keep upload order after the listed ones.
export const MAX_FRAME_ORDER = 300;
export function cleanFrameOrder(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const seen = new Set();
  const ids = (Array.isArray(o.ids) ? o.ids : [])
    .filter((id) => typeof id === 'string' && ASSET_ID_RE.test(id) && !seen.has(id) && seen.add(id))
    .slice(0, MAX_FRAME_ORDER);
  return { on: !!o.on, ids, savedAt: Math.max(0, Math.trunc(Number(o.savedAt) || 0)) };
}
export function mergeFrameOrder(a, b) {
  const x = cleanFrameOrder(a), y = cleanFrameOrder(b);
  if (!x) return y;
  if (!y) return x;
  return y.savedAt > x.savedAt ? y : x;
}

// Photographer Desk "My presets": the photographer's own Edit photo looks, one list per licence code.
// Each preset only holds slider values, so a list is tiny. Same merge as 360 presets: newest save per id wins,
// a delete beats an older save.
export const MAX_EDIT_PRESETS = 30;
export const MAX_EDIT_TOMBS = 100;
const EDIT_ID_RE = /^p[A-Za-z0-9]{6,24}$/;
const EDIT_ADJ_RANGES = {
  b: [-60, 60], c: [-50, 50], n: [0, 100], w: [-50, 50], s: [-100, 60],
  sh: [-40, 100], hi: [-100, 40], cn: [0, 100], sp: [0, 100],
  // Lightroom-style Light / Color (camera/develop-engine.js): whites, blacks, temp, tint, vibrance.
  wh: [-100, 100], bk: [-100, 100], tmp: [-100, 100], tnt: [-100, 100], vib: [-100, 100],
  // Presence & Effects: texture, clarity, dehaze, vignette, grain.
  tex: [-100, 100], cla: [-100, 100], dhz: [-100, 100], vig: [-100, 100], grn: [0, 100],
  // Colour mixer: m + red/orange/yellow/green/aqua/blue/purple/magenta + hue/saturation/luminance.
  ...Object.fromEntries(['r', 'o', 'y', 'g', 'a', 'b', 'p', 'm'].flatMap((c) => ['h', 's', 'l'].map((t) => ['m' + c + t, [-100, 100]]))),
  // Skin tone enhance (Lightroom-style + AI subject focus): range, hue, saturation, luminance, smooth, glow, redness, even tone, tame shine, focus mode.
  skr: [-50, 50], skh: [-50, 50], sksa: [-100, 50], skb: [-50, 100], sks: [0, 100], skc: [0, 100], skrd: [0, 100], ske: [0, 100], sksh: [0, 100], skm: [0, 2],
};
export function cleanEditAdj(a) {
  const out = {};
  if (!a || typeof a !== 'object') return out;
  for (const k of Object.keys(EDIT_ADJ_RANGES)) {
    const v = Math.round(Number(a[k]) || 0);
    if (v) out[k] = Math.max(EDIT_ADJ_RANGES[k][0], Math.min(EDIT_ADJ_RANGES[k][1], v));
  }
  const mk = cleanEditMasks(a.mk);
  if (mk.length) out.mk = mk;
  return out;
}
// Masks a preset may carry (booth ui/desk-masks.js): Person/Background (p), Colour range (c), Brightness range (y),
// Face skin / Body skin / Hair / Clothes (f, pt = f k h c). Brush / radial / linear masks belong to one photo and are never
// saved in a preset (nor as Add / Subtract areas). amt = mask strength 0..100 (left out = 100); pa = up to 4 Add / Subtract areas.
const MASK_LOCAL_RANGES = {
  b: [-60, 60], c: [-50, 50], hi: [-100, 40], sh: [-40, 100], w: [-50, 50], s: [-100, 60], sp: [0, 100], n: [0, 100],
  wh: [-100, 100], bk: [-100, 100], tmp: [-100, 100], tnt: [-100, 100], vib: [-100, 100], tex: [-100, 100], cla: [-100, 100], dhz: [-100, 100], blr: [0, 100],
  skb: [-50, 100], sks: [0, 100], ske: [0, 100], skrd: [0, 100], sksh: [0, 100], skh: [-50, 50], sksa: [-100, 50],
};
const MASK_AUTO = ['p', 'c', 'y', 'f'];
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
function cleanMaskPt(pt) {
  if (typeof pt !== 'string' || !pt.length || pt.length > 4) return 'f';
  if (pt === 's') return 's';
  const has = { f: false, k: false, h: false, c: false };
  for (let i = 0; i < pt.length; i++) {
    const ch = pt[i];
    if (ch === 's') { has.f = true; has.k = true; }
    else if (ch in has) has[ch] = true;
    else return 'f';
  }
  if (has.f && has.k && !has.h && !has.c) return 's';
  return (has.f ? 'f' : '') + (has.k ? 'k' : '') + (has.h ? 'h' : '') + (has.c ? 'c' : '') || 'f';
}
function cleanMaskShape(m) {
  if (!m || typeof m !== 'object' || !MASK_AUTO.includes(m.t)) return null;
  const o = { t: m.t };
  if (m.i) o.i = 1;
  if (m.t === 'c') {
    if (!Array.isArray(m.col) || m.col.length !== 3) return null;
    o.col = m.col.map((v) => clampN(v, 0, 255)); o.tol = clampN(m.tol == null ? 30 : m.tol, 0, 100);
  }
  if (m.t === 'y') { const lo = clampN(m.lo, 0, 100), hi = clampN(m.hi == null ? 100 : m.hi, 0, 100); o.lo = Math.min(lo, hi); o.hi = Math.max(lo, hi); }
  if (m.t === 'f') { o.pt = cleanMaskPt(m.pt); if (m.sub) o.sub = 1; }
  return o;
}
export function cleanEditMasks(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const m of list.slice(0, 8)) {
    const o = cleanMaskShape(m);
    if (!o) continue;
    const a = {};
    for (const k of Object.keys(MASK_LOCAL_RANGES)) {
      const v = clampN(m.a && m.a[k], MASK_LOCAL_RANGES[k][0], MASK_LOCAL_RANGES[k][1]);
      if (v) a[k] = v;
    }
    if (!Object.keys(a).length) continue;
    o.a = a;
    if (m.amt != null && Number(m.amt) < 100) { o.amt = clampN(m.amt, 0, 100); if (!o.amt) continue; }
    if (Array.isArray(m.pa)) {
      const pa = [];
      for (const q of m.pa.slice(0, 4)) {
        const qo = cleanMaskShape(q);
        if (qo) { qo.o = q.o === 's' ? 's' : 'a'; pa.push(qo); }
      }
      if (pa.length) o.pa = pa;
    }
    out.push(o);
  }
  return out;
}
export function cleanEditTombs(t) {
  const out = {};
  if (t && typeof t === 'object' && !Array.isArray(t)) {
    for (const k of Object.keys(t).slice(0, 300)) {
      if (EDIT_ID_RE.test(k) && Number(t[k]) > 0) out[k] = Number(t[k]);
    }
  }
  return out;
}
export function cleanEditPresets(list) {
  return (Array.isArray(list) ? list : [])
    .filter((p) => p && typeof p === 'object' && typeof p.id === 'string' && EDIT_ID_RE.test(p.id)
      && typeof p.name === 'string' && p.name.trim().length > 0)
    .map((p) => ({
      id: p.id,
      name: p.name.replace(/\s+/g, ' ').trim().slice(0, 30),
      savedAt: Math.max(1, Math.trunc(Number(p.savedAt) || Date.now())),
      adj: cleanEditAdj(p.adj),
    }));
}
export function mergeEditPresets(a, ta, b, tb) {
  const tomb = {};
  for (const t of [cleanEditTombs(ta), cleanEditTombs(tb)]) {
    for (const k of Object.keys(t)) tomb[k] = Math.max(tomb[k] || 0, t[k]);
  }
  const tombs = {};
  for (const k of Object.keys(tomb).sort((x, y) => tomb[y] - tomb[x]).slice(0, MAX_EDIT_TOMBS)) tombs[k] = tomb[k];
  const byId = {};
  for (const p of cleanEditPresets(a).concat(cleanEditPresets(b))) {
    const o = byId[p.id];
    if (!o || p.savedAt > o.savedAt) byId[p.id] = p;
  }
  const presets = Object.values(byId)
    .filter((p) => !(tombs[p.id] && tombs[p.id] >= p.savedAt))
    .sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' }))
    .slice(0, MAX_EDIT_PRESETS);
  return { presets, deleted: tombs };
}

// Finds every asset id (aXXXXXXXX...) referenced inside a setup, profile or theme object.
export function collectAssetIds(root) {
  const found = new Set();
  const walk = (v, depth) => {
    if (!v || depth > 7) return;
    if (typeof v === 'string') {
      const s = v.startsWith('a:') ? v.slice(2) : v;
      if (ASSET_ID_RE.test(s) && s.length >= 14) found.add(s);
      return;
    }
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) walk(v[i], depth + 1);
      return;
    }
    if (typeof v === 'object') {
      const keys = Object.keys(v);
      for (let i = 0; i < keys.length; i++) walk(v[keys[i]], depth + 1);
    }
  };
  walk(root, 0);
  return Array.from(found);
}

// ---------- 360 Studio & Arm Cam synced templates / custom presets ----------
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const SPIN_ID_RE = /^[A-Za-z0-9_-]{1,50}$/;
const SPIN_STYLE_ENUM = new Set(['classic', 'super', 'ramp', 'fsf', 'fastslow', 'roller', 'boomerang', 'plain', 'custom']);
const SPIN_SPEED_ENUM = new Set(['slow', 'ramp', 'boomerang', 'normal', 'custom']);
const SPIN_ORIENT_ENUM = new Set(['portrait', 'landscape', 'square']);
const SPIN_FRAME_ENUM = new Set(['floral_gold', 'gilded_art_deco', 'neon_cyberpunk', 'classic_box', 'custom', 'none']);
const SPIN_LUT_ENUM = new Set(['none', 'glam_bw', 'teal_orange', 'golden_hour', 'vibrant', 'vintage']);
const SPIN_FONT_ENUM = new Set(['cursive', 'dancing', 'serif', 'playfair', 'sans', 'impact', 'oswald', 'typewriter']);
const SPIN_MOVE_ENUM = new Set(['vortex', 'fall', 'rise', 'burst', 'beat_pulse', 'drift', 'none']);
const SPIN_LOC_ENUM = new Set(['full', 'center', 'edges', 'top', 'bottom']);
const SPIN_ALIGN_ENUM = new Set(['left', 'center', 'right']);
const SPIN_TIMING_ENUM = new Set(['always', 'fade']);
const SPIN_AUDIO_ENUM = new Set(['music', 'original', 'none']);
const SPIN_FX_ID_RE = /^[a-z0-9_]{1,40}$/;

const clampNum = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};
const cleanStr = (v, maxLen) => String(v || '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, maxLen);

export function cleanSpinLook(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  if (typeof raw.activeDesignPreset === 'string') out.activeDesignPreset = cleanStr(raw.activeDesignPreset, 60);
  if (typeof raw.templateName === 'string') out.templateName = cleanStr(raw.templateName, 50);

  const rawPreset = String(raw.preset || raw.style || '').toLowerCase();
  const presetAlias = rawPreset === 'slow' ? 'classic' : (rawPreset === 'original' ? 'plain' : rawPreset);
  if (SPIN_STYLE_ENUM.has(presetAlias)) out.preset = presetAlias;

  const rawSpeed = String(raw.speed || '').toLowerCase();
  if (SPIN_SPEED_ENUM.has(rawSpeed)) out.speed = rawSpeed;

  if (Array.isArray(raw.rates)) {
    out.rates = raw.rates.map(Number).filter((r) => Number.isFinite(r) && r >= 0.25 && r <= 4.0).slice(0, 6);
  }
  if (typeof raw.reverse === 'boolean') out.reverse = raw.reverse;
  if (typeof raw.smooth === 'boolean') out.smooth = raw.smooth;
  if (typeof raw.zoom === 'boolean') out.zoom = raw.zoom;
  if (typeof raw.flash === 'boolean') out.flash = raw.flash;

  const orient = String(raw.orient || '').toLowerCase();
  if (SPIN_ORIENT_ENUM.has(orient)) out.orient = orient;

  const qual = Number(raw.quality);
  if (qual === 1080 || qual === 720 || qual === 540) out.quality = qual;
  if (raw.targetDuration !== undefined) {
    const td = Math.round(Number(raw.targetDuration));
    if (Number.isFinite(td)) out.targetDuration = td <= 0 ? 0 : Math.max(12, Math.min(45, td));
  }

  const rawLut = String(raw.lut || '').toLowerCase();
  const lutAlias = rawLut === 'natural' ? 'none' : (rawLut === 'warm_glow' ? 'golden_hour' : rawLut);
  if (SPIN_LUT_ENUM.has(lutAlias)) out.lut = lutAlias;

  if (typeof raw.overlay === 'boolean') out.overlay = raw.overlay;
  const fs = String(raw.frameStyle || '').toLowerCase();
  if (SPIN_FRAME_ENUM.has(fs)) out.frameStyle = fs;
  if (typeof raw.classicBorderColor === 'string' && HEX_RE.test(raw.classicBorderColor)) out.classicBorderColor = raw.classicBorderColor;
  if (typeof raw.classicBandOn === 'boolean') out.classicBandOn = raw.classicBandOn;
  if (typeof raw.classicBandColor === 'string' && HEX_RE.test(raw.classicBandColor)) out.classicBandColor = raw.classicBandColor;
  if (raw.classicBandAlpha !== undefined) out.classicBandAlpha = Math.round(clampNum(raw.classicBandAlpha, 0, 100, 85));

  if (typeof raw.customFrameAssetId === 'string') {
    out.customFrameAssetId = ASSET_ID_RE.test(raw.customFrameAssetId) ? raw.customFrameAssetId : '';
  }

  const fx = String(raw.fx || '').toLowerCase().trim();
  if (fx && SPIN_FX_ID_RE.test(fx)) out.fx = fx;
  const fm = String(raw.fxMovement || '').toLowerCase();
  if (SPIN_MOVE_ENUM.has(fm)) out.fxMovement = fm;
  const fl = String(raw.fxLocation || '').toLowerCase();
  if (SPIN_LOC_ENUM.has(fl)) out.fxLocation = fl;
  if (raw.fxSpeed !== undefined) out.fxSpeed = Math.round(clampNum(raw.fxSpeed, 20, 300, 100));
  if (raw.fxOpacity !== undefined) out.fxOpacity = Math.round(clampNum(raw.fxOpacity, 0, 100, 85));
  if (raw.fxScale !== undefined) out.fxScale = Math.round(clampNum(raw.fxScale, 40, 250, 100));
  if (raw.fxWobble !== undefined) out.fxWobble = Math.round(clampNum(raw.fxWobble, 0, 100, 50));

  if (typeof raw.textOn === 'boolean') out.textOn = raw.textOn;
  if (typeof raw.text1 === 'string') out.text1 = cleanStr(raw.text1, 80);
  if (typeof raw.text1Font === 'string' && SPIN_FONT_ENUM.has(raw.text1Font)) out.text1Font = raw.text1Font;
  if (typeof raw.text1Color === 'string' && HEX_RE.test(raw.text1Color)) out.text1Color = raw.text1Color;
  if (raw.text1Size !== undefined) out.text1Size = Math.round(clampNum(raw.text1Size, 14, 140, 52));
  if (raw.text1X !== undefined) out.text1X = Math.round(clampNum(raw.text1X, 0, 100, 50) * 10) / 10;
  if (raw.text1Y !== undefined) out.text1Y = Math.round(clampNum(raw.text1Y, 0, 100, 18) * 10) / 10;

  if (typeof raw.text2 === 'string') out.text2 = cleanStr(raw.text2, 80);
  if (typeof raw.text2Font === 'string' && SPIN_FONT_ENUM.has(raw.text2Font)) out.text2Font = raw.text2Font;
  if (typeof raw.text2Color === 'string' && HEX_RE.test(raw.text2Color)) out.text2Color = raw.text2Color;
  if (raw.text2Size !== undefined) out.text2Size = Math.round(clampNum(raw.text2Size, 12, 120, 34));
  if (raw.text2X !== undefined) out.text2X = Math.round(clampNum(raw.text2X, 0, 100, 50) * 10) / 10;
  if (raw.text2Y !== undefined) out.text2Y = Math.round(clampNum(raw.text2Y, 0, 100, 26) * 10) / 10;

  const ta = String(raw.textAlign || '').toLowerCase();
  if (SPIN_ALIGN_ENUM.has(ta)) out.textAlign = ta;
  const tt = String(raw.textTiming || '').toLowerCase();
  if (SPIN_TIMING_ENUM.has(tt)) out.textTiming = tt;

  const aud = String(raw.audio || '').toLowerCase();
  if (SPIN_AUDIO_ENUM.has(aud)) out.audio = aud;
  if (raw.volume !== undefined) out.volume = Math.round(clampNum(raw.volume, 0, 100, 80));
  if (typeof raw.musicAssetId === 'string') {
    out.musicAssetId = ASSET_ID_RE.test(raw.musicAssetId) ? raw.musicAssetId : '';
  }
  if (typeof raw.musicName === 'string') out.musicName = cleanStr(raw.musicName, 80);

  if (raw.updatedAt !== undefined) out.updatedAt = Math.max(0, Math.trunc(Number(raw.updatedAt) || 0));
  if (typeof raw.source === 'string') out.source = cleanStr(raw.source, 20);
  return Object.keys(out).length ? out : null;
}

export function cleanSpinTombs(t) {
  const out = {};
  if (t && typeof t === 'object' && !Array.isArray(t)) {
    for (const k of Object.keys(t).slice(0, 200)) {
      if (SPIN_ID_RE.test(k) && Number(t[k]) > 0) out[k] = Number(t[k]);
    }
  }
  return out;
}

export function cleanSpinPresets(list) {
  return (Array.isArray(list) ? list : [])
    .filter((p) => p && typeof p === 'object' && typeof p.id === 'string' && SPIN_ID_RE.test(p.id)
      && typeof p.name === 'string' && p.name.trim().length > 0)
    .map((p) => {
      const look = cleanSpinLook(p.look || p);
      if (!look) return null;
      return {
        id: p.id,
        name: cleanStr(p.name, 40),
        savedAt: Math.max(1, Math.trunc(Number(p.savedAt) || Date.now())),
        look,
      };
    })
    .filter(Boolean);
}

export function mergeSpinPresets(a, ta, b, tb) {
  const tomb = {};
  for (const t of [cleanSpinTombs(ta), cleanSpinTombs(tb)]) {
    for (const k of Object.keys(t)) tomb[k] = Math.max(tomb[k] || 0, t[k]);
  }
  const keep = Object.keys(tomb).sort((x, y) => tomb[y] - tomb[x]).slice(0, MAX_SPIN_TOMBS);
  const tombs = {};
  for (const k of keep) tombs[k] = tomb[k];

  const byId = {};
  for (const p of cleanSpinPresets(a).concat(cleanSpinPresets(b))) {
    const o = byId[p.id];
    if (!o || p.savedAt > o.savedAt) byId[p.id] = p;
  }
  const presets = Object.values(byId)
    .filter((p) => !(tombs[p.id] && tombs[p.id] >= p.savedAt))
    .sort((x, y) => y.savedAt - x.savedAt)
    .slice(0, MAX_SPIN_PRESETS);
  return { presets, deleted: tombs };
}

export function mergeSpinActiveLook(existing, incoming, forceIncoming = false) {
  const a = cleanSpinLook(existing);
  const b = cleanSpinLook(incoming);
  if (!b) return a;
  if (!a || forceIncoming) {
    return { ...b, updatedAt: Math.max(Date.now(), (a && a.updatedAt ? a.updatedAt + 1 : 0), b.updatedAt || 0) };
  }
  const ta = Number(a.updatedAt) || 0;
  const tb = Number(b.updatedAt) || 0;
  return tb >= ta ? b : a;
}

// ---- Events picker: the events a code has a saved setup for ----
// { events: { '<lower-case name>': { name, at } }, del: { '<lower-case name>': at } }
// The newest save of a name wins; removing it from the list beats an older save but not a newer one
// (typing the name again and changing the setup brings it back).
export const MAX_EVENT_LIST = 200;
function cleanEvName(v) {
  return String(v || '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
}
export function cleanEventIndex(raw) {
  const out = { events: {}, del: {} };
  const ev = raw && typeof raw === 'object' && raw.events && typeof raw.events === 'object' ? raw.events : {};
  const del = raw && typeof raw === 'object' && raw.del && typeof raw.del === 'object' ? raw.del : {};
  for (const k of Object.keys(ev).slice(0, MAX_EVENT_LIST * 2)) {
    const e = ev[k];
    const name = cleanEvName(e && e.name);
    const at = Number(e && e.at) || 0;
    if (!name || at <= 0) continue;
    out.events[name.toLowerCase()] = { name, at };
  }
  for (const k of Object.keys(del).slice(0, MAX_EVENT_LIST * 2)) {
    const key = cleanEvName(k).toLowerCase();
    const at = Number(del[k]) || 0;
    if (key && at > 0) out.del[key] = at;
  }
  return out;
}
export function mergeEventIndex(a, b) {
  const A = cleanEventIndex(a), B = cleanEventIndex(b);
  const del = {};
  for (const src of [A.del, B.del]) for (const k of Object.keys(src)) del[k] = Math.max(del[k] || 0, src[k]);
  const events = {};
  for (const src of [A.events, B.events]) {
    for (const k of Object.keys(src)) {
      if (!events[k] || src[k].at > events[k].at) events[k] = src[k];
    }
  }
  const keep = Object.keys(events).filter((k) => !(del[k] >= events[k].at))
    .sort((x, y) => events[y].at - events[x].at).slice(0, MAX_EVENT_LIST);
  const outEv = {};
  for (const k of keep) outEv[k] = events[k];
  const outDel = {};
  for (const k of Object.keys(del).filter((k) => !outEv[k]).sort((x, y) => del[y] - del[x]).slice(0, MAX_EVENT_LIST)) outDel[k] = del[k];
  return { events: outEv, del: outDel };
}
