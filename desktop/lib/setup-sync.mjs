// Offline-first cloud sync for the Desktop app (Windows / Mac).
//
// The laptop always reads and writes its own local store first (so everything works
// instantly at venues with no Wi-Fi). Whenever internet is available, setups, saved
// profiles, custom themes and uploaded assets (frames, logos, stickers, backdrops,
// sounds) sync and merge with photobooth4u.netlify.app/api/setup using this laptop's
// signed PB4U-LIC1 licence + machine ID.
//
// The setup itself is this laptop's own (perDevice): it is backed up online but only reaches other devices
// when "Sync with other devices" (Setup > Share) links them.
//
// Stays separate on this laptop (never synced across devices):
//  - Lock booth PIN (pin-get / pin-set)
//  - Vouchers (/api/pay) and print counts (/api/prints)
//  - Camera, printer, Wi-Fi / hotspot choices and guest photos
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { getStore } from './store.mjs';
import * as L from './licence.mjs';
import { handleApi } from './server.mjs';

const LOCAL_KEY = 'LOCAL';
const ASSET_ID_RE = /^a[A-Za-z0-9]{8,32}$/;
const keyFor = (scope) => 'k' + createHash('sha256').update(scope).digest('hex').slice(0, 40);
const LOCAL_OWNER_ID = keyFor('own|' + LOCAL_KEY);

function cleanEventName(v) {
  return String(v || '').replace(/[^\p{L}\p{N} '\u2019&().,!_-]/gu, '').replace(/[\p{L}\p{N}_.-]{20,}/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60);
}

function isLifetime() {
  const s = L.status();
  return !!(s && s.p && s.p.lifetime);
}

// Must match the scope netlify/functions/setup.mjs uses for the laptop's own copy (code key LOCAL).
function localDocId(eventName, perEvent) {
  const ev = cleanEventName(eventName || '').toLowerCase();
  let scope = LOCAL_KEY;
  if (isLifetime()) scope += '|' + (ev || '_');
  else if (perEvent && ev) scope += '|ev|' + ev;
  return keyFor(scope);
}

// Finds every asset id (aXXXXXXXX...) referenced inside a setup, profile or theme object.
function collectAssetIds(root) {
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

let DATA_DIR = null;
let FETCH_FN = null;
let ON_SYNCED = null;
let syncState = {
  syncedAssets: {},
  dirtyAssets: {},
  dirtySetups: {},
  dirtyProfiles: false,
  dirtyThemes: false,
  dirtyFrames: false,
  dirtySpin: false,
  currentEvent: '',
  lastSyncAt: 0
};

const stateFile = () => (DATA_DIR ? join(DATA_DIR, 'setup-sync.json') : null);

function loadSyncState() {
  const f = stateFile();
  if (!f || !existsSync(f)) return;
  try {
    const raw = JSON.parse(readFileSync(f, 'utf8'));
    if (raw && typeof raw === 'object') {
      syncState = {
        syncedAssets: (raw.syncedAssets && typeof raw.syncedAssets === 'object') ? raw.syncedAssets : {},
        dirtyAssets: (raw.dirtyAssets && typeof raw.dirtyAssets === 'object') ? raw.dirtyAssets : {},
        dirtySetups: (raw.dirtySetups && typeof raw.dirtySetups === 'object') ? raw.dirtySetups : {},
        dirtyProfiles: !!raw.dirtyProfiles,
        dirtyThemes: !!raw.dirtyThemes,
        dirtyFrames: !!raw.dirtyFrames,
        dirtySpin: !!raw.dirtySpin,
        currentEvent: typeof raw.currentEvent === 'string' ? raw.currentEvent : '',
        lastSyncAt: Number(raw.lastSyncAt) || 0
      };
    }
  } catch { /* start fresh */ }
}

function saveSyncState() {
  const f = stateFile();
  if (!f) return;
  try { writeFileSync(f, JSON.stringify(syncState)); } catch { /* ignore */ }
}

export function initSetupSync({ dataDir, fetchFn, onSynced }) {
  DATA_DIR = dataDir;
  FETCH_FN = fetchFn;
  ON_SYNCED = onSynced || null;
  loadSyncState();
}

const jsonRes = (o, s) => new Response(JSON.stringify(o), {
  status: s || 200,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

async function localCall(bodyObj) {
  const req = new Request('app://booth/api/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(bodyObj)
  });
  const res = await handleApi(req, '/api/setup');
  let j = {};
  try { j = await res.clone().json(); } catch { j = {}; }
  return { ok: res.status === 200 && j && j.ok, status: res.status, j, res };
}

async function remotePost(payload, timeoutMs = 10000) {
  if (!FETCH_FN) return null;
  const st = L.status();
  const licence = L.currentLicence();
  if (!st.ok || !licence) return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await FETCH_FN(L.SERVER + '/api/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload, licence, mid: L.machineId() }),
      signal: ctl.signal
    });
    const j = await r.json().catch(() => ({}));
    return { ok: r.status === 200 && !!(j && j.ok), status: r.status, j };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

// Uploads any locally stored assets in `ids` that haven't been pushed to Netlify yet.
async function pushLocalAssets(ids) {
  const list = (Array.isArray(ids) ? ids : []).filter((id) => ASSET_ID_RE.test(String(id || '')) && !syncState.syncedAssets[id]);
  if (!list.length) return true;
  const store = getStore({ name: 'setups' });
  let allOk = true;
  for (const aid of list) {
    const data = await store.get(LOCAL_OWNER_ID + '_a_' + aid);
    if (!data) continue;
    const r = await remotePost({ action: 'asset-put', id: aid, data }, 15000);
    if (r && r.ok) {
      syncState.syncedAssets[aid] = 1;
      delete syncState.dirtyAssets[aid];
    } else {
      syncState.dirtyAssets[aid] = 'put';
      allOk = false;
      if (!r) break; // offline: stop trying more right now
    }
  }
  saveSyncState();
  return allOk;
}

// Downloads any assets in `ids` that aren't in the laptop's local store yet, so synced profiles/setups/frames work offline later.
// Fetches 1 asset per request (3 concurrent) so large PNG frames never exceed Netlify Functions' 6 MB response cap.
async function pullRemoteAssets(ids) {
  const unique = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => ASSET_ID_RE.test(String(id || ''))))];
  if (!unique.length) return;
  const store = getStore({ name: 'setups' });
  const missing = [];
  for (const aid of unique) {
    const v = await store.get(LOCAL_OWNER_ID + '_a_' + aid);
    if (!v) missing.push(aid);
    else syncState.syncedAssets[aid] = 1;
  }
  if (!missing.length) { saveSyncState(); return; }
  let cursor = 0;
  let offline = false;
  const worker = async () => {
    while (!offline) {
      const idx = cursor++;
      if (idx >= missing.length) return;
      const aid = missing[idx];
      const r = await remotePost({ action: 'asset-get', ids: [aid] }, 18000);
      if (!r) { offline = true; return; }
      if (r.ok && r.j && r.j.assets && r.j.assets[aid]) {
        await store.set(LOCAL_OWNER_ID + '_a_' + aid, r.j.assets[aid]);
        syncState.syncedAssets[aid] = 1;
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  saveSyncState();
}

// Small account docs: the server merges them (newest frame order wins; presets merge by id + delete markers).
const SMALL_DOCS = [
  { kind: 'frameorder', key: '_frameorder', dirty: 'dirtyFrameOrder', body: (d) => ({ order: d || null }), doc: (j) => j.order || null },
  {
    kind: 'editpresets', key: '_editpresets', dirty: 'dirtyEditPresets',
    body: (d) => ({ presets: (d && Array.isArray(d.presets)) ? d.presets : [], deleted: (d && d.deleted) || {} }),
    doc: (j) => (Array.isArray(j.presets) ? { presets: j.presets, deleted: j.deleted || {}, updatedAt: j.updatedAt || Date.now() } : null)
  }
];

export async function handleSetupRequest(req) {
  let b = null;
  try { b = JSON.parse(await req.text()); } catch { b = null; }
  if (!b || typeof b !== 'object') return jsonRes({ error: 'Bad request' }, 400);

  // 1. Lock booth PIN is per-device only (never synced to or from other devices).
  if (b.action === 'pin-get' || b.action === 'pin-set') {
    const loc = await localCall(b);
    return loc.res;
  }

  const store = getStore({ name: 'setups' });

  // 2. Uploaded assets (frames, logos, stickers, custom backdrops, sounds)
  if (b.action === 'asset-put') {
    const loc = await localCall(b);
    if (!loc.ok) return loc.res;
    const aid = String(b.id || '');
    const r = await remotePost({ action: 'asset-put', id: aid, data: b.data }, 12000);
    if (r && r.ok) {
      syncState.syncedAssets[aid] = 1;
      delete syncState.dirtyAssets[aid];
    } else {
      syncState.dirtyAssets[aid] = 'put';
    }
    saveSyncState();
    return jsonRes({ ok: true, id: aid, synced: !!(r && r.ok) });
  }

  if (b.action === 'asset-delete') {
    const loc = await localCall(b);
    if (!loc.ok) return loc.res;
    const aid = String(b.id || '');
    const r = await remotePost({ action: 'asset-delete', id: aid }, 8000);
    if (r && r.ok) {
      delete syncState.syncedAssets[aid];
      delete syncState.dirtyAssets[aid];
    } else {
      syncState.dirtyAssets[aid] = 'del';
    }
    saveSyncState();
    return loc.res;
  }

  if (b.action === 'asset-get') {
    const loc = await localCall(b);
    const assets = (loc.ok && loc.j && loc.j.assets) ? { ...loc.j.assets } : {};
    const wanted = (Array.isArray(b.ids) ? b.ids : []).map(String).filter((x) => ASSET_ID_RE.test(x)).slice(0, 12);
    const missing = wanted.filter((id) => !assets[id]);
    if (missing.length) {
      let cursor = 0;
      let offline = false;
      const worker = async () => {
        while (!offline) {
          const idx = cursor++;
          if (idx >= missing.length) return;
          const aid = missing[idx];
          const r = await remotePost({ action: 'asset-get', ids: [aid] }, 18000);
          if (!r) { offline = true; return; }
          if (r.ok && r.j && r.j.assets && r.j.assets[aid]) {
            assets[aid] = r.j.assets[aid];
            await store.set(LOCAL_OWNER_ID + '_a_' + aid, r.j.assets[aid]);
            syncState.syncedAssets[aid] = 1;
          }
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      saveSyncState();
    }
    return jsonRes({ ok: true, assets });
  }

  // 2b. Account-level uploaded frames library (two-way timestamp + tombstone merge across all devices & events)
  if (b.action === 'frames-get' || b.action === 'frames-save') {
    const loc = await localCall(b);
    if (!loc.ok) return loc.res;
    const localDoc = (await store.get(LOCAL_OWNER_ID + '_frames', { type: 'json' })) || {};
    const localFrames = Array.isArray(localDoc.frames) ? localDoc.frames : (Array.isArray(loc.j.frames) ? loc.j.frames : []);
    const localDeleted = (localDoc.deleted && typeof localDoc.deleted === 'object') ? localDoc.deleted : (loc.j.deleted || {});

    await pushLocalAssets(collectAssetIds(localFrames));
    const r = await remotePost({ action: 'frames-save', frames: localFrames, deleted: localDeleted }, 15000);
    if (r && r.ok && Array.isArray(r.j.frames)) {
      const merged = { frames: r.j.frames, deleted: r.j.deleted || {}, updatedAt: r.j.updatedAt || Date.now(), rescued: true };
      await store.setJSON(LOCAL_OWNER_ID + '_frames', merged);
      syncState.dirtyFrames = false;
      syncState.lastSyncAt = Date.now();
      saveSyncState();
      pullRemoteAssets(collectAssetIds(merged.frames)).catch(() => { });
      return jsonRes({ ok: true, frames: merged.frames, deleted: merged.deleted, updatedAt: merged.updatedAt, synced: true });
    }
    if (b.action === 'frames-save') {
      syncState.dirtyFrames = true;
      saveSyncState();
    }
    return jsonRes({ ok: true, frames: localFrames, deleted: localDeleted, updatedAt: localDoc.updatedAt || 0, synced: false });
  }

  // 3. Saved profiles (two-way timestamp + tombstone merge across all devices on the code)
  if (b.action === 'profiles-get' || b.action === 'profiles-save') {
    const loc = await localCall(b);
    if (!loc.ok) return loc.res;
    const localDoc = (await store.get(LOCAL_OWNER_ID + '_profiles', { type: 'json' })) || {};
    const localProfiles = Array.isArray(localDoc.profiles) ? localDoc.profiles : (Array.isArray(loc.j.profiles) ? loc.j.profiles : []);
    const localDeleted = (localDoc.deleted && typeof localDoc.deleted === 'object') ? localDoc.deleted : (loc.j.deleted || {});

    await pushLocalAssets(collectAssetIds(localProfiles));
    const r = await remotePost({ action: 'profiles-save', profiles: localProfiles, deleted: localDeleted }, 10000);
    if (r && r.ok && Array.isArray(r.j.profiles)) {
      const merged = { profiles: r.j.profiles, deleted: r.j.deleted || {}, updatedAt: Date.now() };
      await store.setJSON(LOCAL_OWNER_ID + '_profiles', merged);
      syncState.dirtyProfiles = false;
      syncState.lastSyncAt = Date.now();
      saveSyncState();
      pullRemoteAssets(collectAssetIds(merged.profiles)).catch(() => { });
      return jsonRes({ ok: true, profiles: merged.profiles, deleted: merged.deleted, synced: true });
    }
    if (b.action === 'profiles-save') {
      syncState.dirtyProfiles = true;
      saveSyncState();
    }
    return jsonRes({ ok: true, profiles: localProfiles, deleted: localDeleted, synced: false });
  }

  // 4. "My themes" (two-way timestamp + tombstone merge across all devices on the code)
  if (b.action === 'themes-get' || b.action === 'themes-save') {
    const loc = await localCall(b);
    if (!loc.ok) return loc.res;
    const localDoc = (await store.get(LOCAL_OWNER_ID + '_themes', { type: 'json' })) || {};
    const localThemes = Array.isArray(localDoc.themes) ? localDoc.themes : (Array.isArray(loc.j.themes) ? loc.j.themes : []);
    const localDeleted = (localDoc.deleted && typeof localDoc.deleted === 'object') ? localDoc.deleted : (loc.j.deleted || {});

    await pushLocalAssets(collectAssetIds(localThemes));
    const r = await remotePost({ action: 'themes-save', themes: localThemes, deleted: localDeleted }, 10000);
    if (r && r.ok && Array.isArray(r.j.themes)) {
      const merged = { themes: r.j.themes, deleted: r.j.deleted || {}, updatedAt: Date.now() };
      await store.setJSON(LOCAL_OWNER_ID + '_themes', merged);
      syncState.dirtyThemes = false;
      syncState.lastSyncAt = Date.now();
      saveSyncState();
      pullRemoteAssets(collectAssetIds(merged.themes)).catch(() => { });
      return jsonRes({ ok: true, themes: merged.themes, deleted: merged.deleted, synced: true });
    }
    if (b.action === 'themes-save') {
      syncState.dirtyThemes = true;
      saveSyncState();
    }
    return jsonRes({ ok: true, themes: localThemes, deleted: localDeleted, synced: false });
  }

  // 4a. Small account docs merged on the server: custom frame order, Photographer Desk "My presets".
  const small = SMALL_DOCS.find((d) => b.action === d.kind + '-get' || b.action === d.kind + '-save');
  if (small) {
    const loc = await localCall(b);
    if (!loc.ok) return loc.res;
    const localDoc = (await store.get(LOCAL_OWNER_ID + small.key, { type: 'json' })) || null;
    const r = await remotePost({ action: small.kind + '-save', ...small.body(localDoc) }, 10000);
    if (r && r.ok && r.j && r.j.ok) {
      const merged = small.doc(r.j);
      if (merged) await store.setJSON(LOCAL_OWNER_ID + small.key, merged);
      syncState[small.dirty] = false;
      syncState.lastSyncAt = Date.now();
      saveSyncState();
      return jsonRes({ ...r.j, synced: true });
    }
    if (b.action === small.kind + '-save') {
      syncState[small.dirty] = true;
      saveSyncState();
    }
    return jsonRes({ ...loc.j, synced: false });
  }

  // 4b. 360 Studio & Arm Cam synced template + custom presets (Laptop <-> Phone)
  if (b.action === 'spin-get' || b.action === 'spin-save') {
    const loc = await localCall(b);
    if (!loc.ok) return loc.res;
    const localDoc = (await store.get(LOCAL_OWNER_ID + '_spin360', { type: 'json' })) || {};
    const localPresets = Array.isArray(localDoc.presets) ? localDoc.presets : (Array.isArray(loc.j.presets) ? loc.j.presets : []);
    const localDeleted = (localDoc.deleted && typeof localDoc.deleted === 'object') ? localDoc.deleted : (loc.j.deleted || {});
    const localActive = localDoc.activeLook || loc.j.activeLook || null;

    await pushLocalAssets(collectAssetIds({ activeLook: localActive, presets: localPresets }));
    const r = await remotePost({
      action: 'spin-save',
      activeLook: localActive,
      presets: localPresets,
      deleted: localDeleted,
      forceActiveLook: b.action === 'spin-save' && b.forceActiveLook === true
    }, 15000);
    if (r && r.ok && r.j) {
      const merged = {
        activeLook: r.j.activeLook || null,
        presets: Array.isArray(r.j.presets) ? r.j.presets : [],
        deleted: r.j.deleted || {},
        updatedAt: r.j.updatedAt || Date.now()
      };
      await store.setJSON(LOCAL_OWNER_ID + '_spin360', merged);
      syncState.dirtySpin = false;
      syncState.lastSyncAt = Date.now();
      saveSyncState();
      pullRemoteAssets(collectAssetIds(merged)).catch(() => { });
      return jsonRes({ ok: true, ...merged, synced: true });
    }
    if (b.action === 'spin-save') {
      syncState.dirtySpin = true;
      saveSyncState();
    }
    return jsonRes({
      ok: true,
      activeLook: localActive,
      presets: localPresets,
      deleted: localDeleted,
      updatedAt: localDoc.updatedAt || 0,
      synced: false
    });
  }

  // 5. "Sync with other devices" (which devices share this laptop's setup): needs the internet.
  if (b.action === 'sync-get' || b.action === 'sync-set') {
    const r = await remotePost({ action: b.action, event: cleanEventName(b.event || ''), peers: b.peers, ...cloudFlags(b) }, 15000);
    if (!r) return jsonRes({ ok: false, offline: true, error: 'Connect to the internet to choose which devices to sync.' }, 503);
    return jsonRes(r.j, r.status);
  }

  // 6. Current event setup (save / get)
  if (b.action === 'get' || b.action === 'save') {
    const fromIpad = req.headers.get('x-pb-lan') === '1';
    if (!fromIpad) {
      // Remember the event the laptop is on: the iPad page it serves follows it.
      const now = b.perEvent === true ? cleanEventName(b.event || '') : '';
      if (now !== syncState.currentEvent) { syncState.currentEvent = now; saveSyncState(); }
    } else if (b.perEvent !== true && !isLifetime() && syncState.currentEvent) {
      b = { ...b, perEvent: true, event: syncState.currentEvent };
    }
  }
  const cleanEv = cleanEventName(b.event || '');
  const perEvent = b.perEvent === true;
  const evKey = cleanEv.toLowerCase() || '_';
  const docId = localDocId(cleanEv, perEvent);

  if (b.action === 'save') {
    const loc = await localCall(b);
    if (!loc.ok || loc.j.outdated) return loc.res;   // outdated: the laptop's own copy is newer than what the booth showed
    await pushLocalAssets(collectAssetIds(b.settings));
    const payload = { action: 'save', event: cleanEv, settings: b.settings, seenAt: Number(b.seenAt) || 0, ...cloudFlags(b) };
    if (b.ifNewer) { payload.ifNewer = true; payload.updatedAt = b.updatedAt; }
    if ('image' in b) {
      payload.image = b.image;
    } else if (syncState.dirtySetups[evKey] && syncState.dirtySetups[evKey].imageChanged) {
      const savedDoc = await store.get(docId, { type: 'json' });
      payload.image = (savedDoc && savedDoc.hasImage) ? (await store.get(docId + '_img')) : null;
    }
    const r = await remotePost(payload, 10000);
    if (r && r.ok && r.j && r.j.ok) {
      delete syncState.dirtySetups[evKey];
      syncState.lastSyncAt = Date.now();
      saveSyncState();
      if (r.j.outdated && r.j.settings) {   // a linked device saved a newer one
        await cacheSetup(docId, r.j.settings, r.j.updatedAt, r.j.image);
        return jsonRes({ ...r.j, synced: true });
      }
      const updatedAt = r.j.updatedAt || loc.j.updatedAt || Date.now();
      const curDoc = await store.get(docId, { type: 'json' });
      if (curDoc) await store.setJSON(docId, { ...curDoc, updatedAt });
      return jsonRes({ ok: true, updatedAt, synced: true, ...('shared' in r.j ? { shared: r.j.shared } : {}) });
    }
    syncState.dirtySetups[evKey] = {
      event: cleanEv,
      perEvent,
      at: loc.j.updatedAt || Date.now(),
      imageChanged: ('image' in b) || !!(syncState.dirtySetups[evKey] && syncState.dirtySetups[evKey].imageChanged)
    };
    saveSyncState();
    return jsonRes({ ok: true, updatedAt: loc.j.updatedAt || Date.now(), synced: false });
  }

  if (b.action === 'get') {
    // peek (the welcome preset check) and have (the 30 s check: the version on screen) leave the setup out of the
    // answer when the booth doesn't need it, and keep the laptop from downloading what it already has.
    const { have, peek, ...whole } = b;
    if (peek === true) {
      const rem = await remotePost({ action: 'get', event: cleanEv, peek: true, ...cloudFlags(b) }, 8000);
      return (rem && rem.ok) ? jsonRes(rem.j) : (await localCall(b)).res;
    }
    const loc = await localCall(whole);
    // "carried" is only a starting point (another event's or another device's setup), never this event's own.
    const locAny = loc.ok && loc.j && loc.j.settings ? loc.j : null;
    const locOwn = locAny && !locAny.carried ? locAny : null;
    const locTs = (locOwn && locOwn.updatedAt) || 0;
    const locImg = (locOwn && locOwn.image) || null;
    const ask = Number(have) > 0 && locTs > 0 ? { have: locTs } : {};
    const rem = await remotePost({ action: 'get', event: cleanEv, ...ask, ...cloudFlags(b) }, 8000);
    if (!rem || !rem.ok || !rem.j || !rem.j.ok) {
      return loc.ok ? reply(loc.j, have) : loc.res;
    }
    const remSettings = rem.j.carried ? null : rem.j.settings || null;
    const remTs = (!rem.j.carried && (remSettings || rem.j.same) && rem.j.updatedAt) || 0;
    const remImg = rem.j.image || null;
    const answer = { ...rem.j };
    delete answer.carried;
    delete answer.same;
    const isDirty = !!syncState.dirtySetups[evKey];

    // Local copy is newer or was edited while offline: push it to Netlify (and so to any linked devices).
    if (locOwn && (isDirty || locTs > remTs)) {
      await pushLocalAssets(collectAssetIds(locOwn.settings));
      const sr = await remotePost({
        action: 'save',
        event: cleanEv,
        settings: locOwn.settings,
        image: locImg,
        updatedAt: locTs,
        seenAt: locTs,
        ifNewer: true,
        ...cloudFlags(b)
      }, 10000);
      if (sr && sr.ok && sr.j) {
        delete syncState.dirtySetups[evKey];
        syncState.lastSyncAt = Date.now();
        saveSyncState();
        if (sr.j.outdated && sr.j.settings) {
          await cacheSetup(docId, sr.j.settings, sr.j.updatedAt, sr.j.image);
          return reply({ ...answer, settings: sr.j.settings, updatedAt: sr.j.updatedAt, image: sr.j.image || null, synced: true }, have);
        }
      }
      const finalTs = (sr && sr.ok && sr.j && sr.j.updatedAt) ? sr.j.updatedAt : locTs;
      if (sr && sr.ok) await cacheSetup(docId, locOwn.settings, finalTs, locImg);
      return reply({
        ...answer,
        settings: locOwn.settings,
        updatedAt: finalTs,
        image: locImg,
        synced: !!(sr && sr.ok)
      }, have);
    }

    // The website has nothing newer than the laptop's own copy: answer from the laptop.
    if (rem.j.same && locOwn && !rem.j.carried) {
      return reply({ ...answer, settings: locOwn.settings, updatedAt: locTs, image: locImg, synced: true }, have);
    }

    // Remote copy is newer: cache it in the laptop's local store and return it. When it is the same one the laptop
    // already has, write nothing: the booth asks every 30 seconds, and rewriting it each time stutters a slower laptop.
    if (remSettings && remTs >= locTs) {
      if (remTs > locTs) {
        const targetDocId = (rem.j.latestEvent && !cleanEv) ? localDocId(rem.j.latestEvent, perEvent) : docId;
        await cacheSetup(targetDocId, remSettings, remTs, remImg);
        if (targetDocId !== docId) await cacheSetup(docId, remSettings, remTs, remImg);
        syncState.lastSyncAt = Date.now();
        saveSyncState();
        pullRemoteAssets(collectAssetIds(remSettings)).catch(() => { });
      }
      return reply({ ...rem.j, synced: true }, have);
    }

    // Neither has its own: this laptop's starting point wins over another device's.
    if (locAny) return reply({ ...rem.j, settings: locAny.settings, updatedAt: locAny.updatedAt || 0, image: locAny.image || null, carried: true, synced: true }, have);
    return reply({ ...rem.j, synced: true }, have);
  }

  const loc = await localCall(b);
  return loc.res;
}

// An answer to 'get': without the setup and backdrop photo when the booth already shows that version (have).
function reply(body, have) {
  if (body.settings && Number(have) > 0 && (body.updatedAt || 0) <= Number(have)) {
    return jsonRes({ ...body, settings: null, image: null, same: true });
  }
  return jsonRes(body);
}

// Which kind of booth is asking, passed on to the cloud (which otherwise treats it as an older app).
function cloudFlags(b) {
  return { ...(b.perDevice === true ? { perDevice: true } : {}), ...(b.perEvent === true ? { perEvent: true } : {}) };
}

async function cacheSetup(docId, settings, updatedAt, image) {
  const store = getStore({ name: 'setups' });
  if (image) await store.set(docId + '_img', image);
  else await store.delete(docId + '_img');
  await store.setJSON(docId, { settings, updatedAt, hasImage: !!image });
}

// Background sync (runs on app start, after check-in, periodically while online, or when the operator clicks "Sync now").
let syncingNow = false;
export async function syncAllNow() {
  if (syncingNow || !FETCH_FN) return { ok: false, busy: true };
  const st = L.status();
  if (!st.ok || !L.currentLicence()) return { ok: false, reason: 'locked' };
  syncingNow = true;
  let changed = false;
  try {
    const store = getStore({ name: 'setups' });

    // 1. Flush any dirty assets (uploads / deletes queued while offline)
    const dirtyAssetIds = Object.keys(syncState.dirtyAssets || {});
    for (const aid of dirtyAssetIds) {
      const op = syncState.dirtyAssets[aid];
      if (op === 'del') {
        const r = await remotePost({ action: 'asset-delete', id: aid }, 8000);
        if (!r) return { ok: false, offline: true };
        if (r.ok) { delete syncState.dirtyAssets[aid]; delete syncState.syncedAssets[aid]; }
      } else {
        const data = await store.get(LOCAL_OWNER_ID + '_a_' + aid);
        if (!data) { delete syncState.dirtyAssets[aid]; continue; }
        const r = await remotePost({ action: 'asset-put', id: aid, data }, 15000);
        if (!r) return { ok: false, offline: true };
        if (r.ok) { syncState.syncedAssets[aid] = 1; delete syncState.dirtyAssets[aid]; }
      }
    }

    // Also scan all local asset blobs in the setups store so assets created before this update get uploaded too.
    const listed = await store.list({ prefix: LOCAL_OWNER_ID + '_a_' });
    const allLocalAssetIds = (listed && Array.isArray(listed.blobs) ? listed.blobs : [])
      .map((b) => String(b.key || '').slice((LOCAL_OWNER_ID + '_a_').length))
      .filter((id) => ASSET_ID_RE.test(id));
    if (allLocalAssetIds.length) {
      const ok = await pushLocalAssets(allLocalAssetIds);
      if (!ok) return { ok: false, offline: true };
    }

    // 2. Flush any dirty event setups queued while offline
    const dirtyEvKeys = Object.keys(syncState.dirtySetups || {});
    for (const evKey of dirtyEvKeys) {
      const info = syncState.dirtySetups[evKey];
      const evName = (info && info.event) || '';
      const perEvent = !!(info && info.perEvent);
      const dId = localDocId(evName, perEvent);
      const localDoc = await store.get(dId, { type: 'json' });
      if (!localDoc || !localDoc.settings) { delete syncState.dirtySetups[evKey]; continue; }
      await pushLocalAssets(collectAssetIds(localDoc.settings));
      const payload = {
        action: 'save',
        event: evName,
        settings: localDoc.settings,
        updatedAt: localDoc.updatedAt || (info && info.at) || Date.now(),
        seenAt: localDoc.updatedAt || 0,
        ifNewer: true,
        ...cloudFlags({ perDevice: true, perEvent })
      };
      if (info && info.imageChanged) {
        payload.image = localDoc.hasImage ? (await store.get(dId + '_img')) : null;
      }
      const r = await remotePost(payload, 10000);
      if (!r) return { ok: false, offline: true };
      if (r.ok && r.j) {
        if (r.j.outdated && r.j.settings) {
          if (r.j.image) await store.set(dId + '_img', r.j.image);
          else await store.delete(dId + '_img');
          await store.setJSON(dId, { settings: r.j.settings, updatedAt: r.j.updatedAt, hasImage: !!r.j.image });
          pullRemoteAssets(collectAssetIds(r.j.settings)).catch(() => { });
          changed = true;
        } else if (r.j.updatedAt) {
          await store.setJSON(dId, { ...localDoc, updatedAt: r.j.updatedAt });
        }
        delete syncState.dirtySetups[evKey];
      }
    }

    // 3. Two-way merge Saved Profiles
    const profDoc = (await store.get(LOCAL_OWNER_ID + '_profiles', { type: 'json' })) || {};
    const localProfiles = Array.isArray(profDoc.profiles) ? profDoc.profiles : [];
    const localProfDel = (profDoc.deleted && typeof profDoc.deleted === 'object') ? profDoc.deleted : {};
    await pushLocalAssets(collectAssetIds(localProfiles));
    const pr = await remotePost({ action: 'profiles-save', profiles: localProfiles, deleted: localProfDel }, 10000);
    if (!pr) return { ok: false, offline: true };
    if (pr.ok && Array.isArray(pr.j.profiles)) {
      const sig = (arr) => (arr || []).map((p) => p.id + '@' + (p.savedAt || 0)).sort().join('|');
      if (sig(pr.j.profiles) !== sig(localProfiles)) changed = true;
      await store.setJSON(LOCAL_OWNER_ID + '_profiles', { profiles: pr.j.profiles, deleted: pr.j.deleted || {}, updatedAt: Date.now() });
      syncState.dirtyProfiles = false;
      await pullRemoteAssets(collectAssetIds(pr.j.profiles));
    }

    // 4. Two-way merge My Themes
    const thmDoc = (await store.get(LOCAL_OWNER_ID + '_themes', { type: 'json' })) || {};
    const localThemes = Array.isArray(thmDoc.themes) ? thmDoc.themes : [];
    const localThmDel = (thmDoc.deleted && typeof thmDoc.deleted === 'object') ? thmDoc.deleted : {};
    await pushLocalAssets(collectAssetIds(localThemes));
    const tr = await remotePost({ action: 'themes-save', themes: localThemes, deleted: localThmDel }, 10000);
    if (tr && tr.ok && Array.isArray(tr.j.themes)) {
      const sig = (arr) => (arr || []).map((t) => t.id + '@' + (t.savedAt || 0)).sort().join('|');
      if (sig(tr.j.themes) !== sig(localThemes)) changed = true;
      await store.setJSON(LOCAL_OWNER_ID + '_themes', { themes: tr.j.themes, deleted: tr.j.deleted || {}, updatedAt: Date.now() });
      syncState.dirtyThemes = false;
      await pullRemoteAssets(collectAssetIds(tr.j.themes));
    }

    // 5. Two-way merge Account Uploaded Frames
    const frLoc = await localCall({ action: 'frames-get' });
    const frDoc = (await store.get(LOCAL_OWNER_ID + '_frames', { type: 'json' })) || {};
    const localFrames = Array.isArray(frDoc.frames) ? frDoc.frames : (Array.isArray(frLoc.j && frLoc.j.frames) ? frLoc.j.frames : []);
    const localFrDel = (frDoc.deleted && typeof frDoc.deleted === 'object') ? frDoc.deleted : ((frLoc.j && frLoc.j.deleted) || {});
    await pushLocalAssets(collectAssetIds(localFrames));
    const fr = await remotePost({ action: 'frames-save', frames: localFrames, deleted: localFrDel }, 15000);
    if (fr && fr.ok && Array.isArray(fr.j.frames)) {
      const sig = (arr) => (arr || []).map((f) => f.id + '@' + (f.savedAt || 0)).sort().join('|');
      if (sig(fr.j.frames) !== sig(localFrames)) changed = true;
      await store.setJSON(LOCAL_OWNER_ID + '_frames', { frames: fr.j.frames, deleted: fr.j.deleted || {}, updatedAt: fr.j.updatedAt || Date.now(), rescued: true });
      syncState.dirtyFrames = false;
      await pullRemoteAssets(collectAssetIds(fr.j.frames));
    }

    // 6. Two-way merge 360 Studio & Arm Cam Templates / Presets
    const spDoc = (await store.get(LOCAL_OWNER_ID + '_spin360', { type: 'json' })) || {};
    const localSpinPresets = Array.isArray(spDoc.presets) ? spDoc.presets : [];
    const localSpinDel = (spDoc.deleted && typeof spDoc.deleted === 'object') ? spDoc.deleted : {};
    const localSpinActive = spDoc.activeLook || null;
    await pushLocalAssets(collectAssetIds({ activeLook: localSpinActive, presets: localSpinPresets }));
    const sr = await remotePost({
      action: 'spin-save',
      activeLook: localSpinActive,
      presets: localSpinPresets,
      deleted: localSpinDel
    }, 15000);
    if (sr && sr.ok && sr.j) {
      const mergedSpin = {
        activeLook: sr.j.activeLook || null,
        presets: Array.isArray(sr.j.presets) ? sr.j.presets : [],
        deleted: sr.j.deleted || {},
        updatedAt: sr.j.updatedAt || Date.now()
      };
      const prevSig = JSON.stringify({ a: localSpinActive && localSpinActive.updatedAt, p: localSpinPresets.map((x) => x.id + '@' + x.savedAt).sort() });
      const nextSig = JSON.stringify({ a: mergedSpin.activeLook && mergedSpin.activeLook.updatedAt, p: mergedSpin.presets.map((x) => x.id + '@' + x.savedAt).sort() });
      if (prevSig !== nextSig) changed = true;
      await store.setJSON(LOCAL_OWNER_ID + '_spin360', mergedSpin);
      syncState.dirtySpin = false;
      await pullRemoteAssets(collectAssetIds(mergedSpin));
    }

    // 7. Small account docs (custom frame order, desk "My presets")
    for (const d of SMALL_DOCS) {
      const localDoc = (await store.get(LOCAL_OWNER_ID + d.key, { type: 'json' })) || null;
      const r = await remotePost({ action: d.kind + '-save', ...d.body(localDoc) }, 10000);
      if (r && r.ok && r.j && r.j.ok) {
        const merged = d.doc(r.j);
        if (merged) {
          if (JSON.stringify(d.body(merged)) !== JSON.stringify(d.body(localDoc))) changed = true;
          await store.setJSON(LOCAL_OWNER_ID + d.key, merged);
        }
        syncState[d.dirty] = false;
      }
    }

    syncState.lastSyncAt = Date.now();
    saveSyncState();
    if (changed && ON_SYNCED) {
      try { ON_SYNCED({ lastSyncAt: syncState.lastSyncAt }); } catch { /* ignore */ }
    }
    return { ok: true, changed, lastSyncAt: syncState.lastSyncAt };
  } finally {
    syncingNow = false;
  }
}
