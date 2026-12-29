import { randomBytes } from 'node:crypto';
import { safe, json, checkLicense, verifyToken, licenses, setupsStore, cleanEventName, setupKeyFor as keyFor, extrasOf, devicesOf, cleanDeviceLabel } from '../lib/core.mjs';
import { cleanLinks, peersOf, setPeers, pickSetup } from '../lib/device-sync.mjs';
import { mergeProfiles, mergeThemes, mergeFrames, mergeFrameOrder, mergeEditPresets, cleanSpinLook, mergeSpinPresets, mergeSpinActiveLook, mergeEventIndex, cleanEventIndex } from '../lib/profiles-merge.mjs';
import { readLicence, readMap, boothDevice, lost360Slot, is360Only } from '../lib/license.mjs';

// Saves and loads the booth's Setup (layout, theme, backdrop, event name,
// fonts, timers, filters...) on the server, so it survives refreshes, restarts
// and Safari clearing the iPad.
//   rental / bonus code -> one setup per booking (a bonus code shares its booking's)
//   lifetime code       -> one setup per event name
// Booths that send perDevice keep their OWN copy of each of those, so changing one device doesn't change the
// others. They only share when "Sync with other devices" (Setup > Share, off by default) links them; see
// lib/device-sync.mjs. Older apps don't send it and still share the one setup between themselves.
// Also keeps, per customer (booking / lifetime code):
//   assets  -> uploaded frame overlays, logos and props (images), own shutter sounds (WAV), and trimmed 360 music clips (M4A/MP3)
//   frames  -> uploaded frames library (spots, names, tiers, overlays), shared across all events & devices
//   themes  -> "My themes" saved from the booth
//   frameorder -> custom order of the uploaded frames (Setup and the guest choice screen)
//   editpresets -> Photographer Desk "My presets" (Edit photo slider looks)
//   spin360 -> 360 Studio active template & custom presets synced between Laptop 360 Desk and Phone 360 Arm Cam
// Trials keep everything on the device only.
const MAX_SETTINGS = 350000;         // bytes of ONE saved theme (a theme is only a handful of look settings, never the frames list)
// The booth's own setup also carries every uploaded frame (up to 100, each up to 40 photo spots) and every guest design's own
// copy of the frame choices (up to 24 designs). 100 frames x 12 designs already weigh ~190 KB and 24 designs ~280 KB, so 350 KB
// stopped heavy accounts from syncing ("Your setup is too big to sync"). The theoretical worst case is ~1.1 MB.
// The cap is counted in BYTES (a frame name with accents or an emoji is 2-4 bytes a character).
// Why 2 MB and not more: loading a setup sends the setup AND its backdrop photo (up to MAX_IMAGE) back in ONE reply, and
// Netlify Functions refuse a reply over 6 MB (6,291,556 bytes). 2.0 + 3.5 = 5.5 MB leaves ~0.8 MB spare. Going past ~2.2 MB
// would first need the photo to be fetched on its own request (every installed app would have to learn that).
const MAX_SETUP_JSON = 2000000;      // bytes of the whole setup JSON on a save
const byteLen = (s) => Buffer.byteLength(s, 'utf8');
const MAX_IMAGE = 3500000;           // characters of one image (data URL)
const MAX_THEMES_JSON = 400000;      // all of a customer's saved themes (incl. small thumbnails)
const MAX_THEMES = 40;
const MAX_FRAMES_JSON = 1500000;     // all of a customer's uploaded frames metadata (up to 100 frames)
const MAX_PROFILES_JSON = 3000000;   // all of a customer's saved profiles (each is a copy of one whole setup plus a small thumbnail)
const MAX_SPIN_JSON = 500000;        // 360 active look + up to 30 custom presets
const MAX_ASSET_BATCH_BYTES = 4400000; // safely below Netlify Functions' 6 MB HTTP response limit
const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const ASSET_IMAGE_RE = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;   // uploaded pictures may also be small animated GIFs
// Own shutter / countdown sounds (WAV) and trimmed 360 booth music loops (M4A / AAC / MP3).
const MAX_SOUND = 960000;            // 15 s of a guestbook voice recording (mono 22 kHz WAV) is ~882,000
const SOUND_RE = /^data:audio\/wav;base64,[A-Za-z0-9+/=]+$/;
const MAX_MUSIC = 3900000;           // ~2.9 MB binary (~45s 128kbps AAC M4A is ~700 KB; stays well below Netlify's 6 MB payload cap)
const MUSIC_RE = /^data:audio\/(mp4|x-m4a|m4a|aac|mpeg|mp3);base64,[A-Za-z0-9+/=]+$/;
const ASSET_ID_RE = /^a[A-Za-z0-9]{8,32}$/;
const SPIN360_ACTIONS = new Set(['spin-get', 'spin-save', 'asset-get', 'asset-put', 'asset-delete']);

export default safe(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'content-type'
      }
    });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const b = await req.json().catch(() => null);
  if (!b) return json({ error: 'Bad request' }, 400);

  let codeKey = null;
  let rec = null;
  let folderPrefix = null;
  let isSpin360Only = false;
  let deviceId = '';   // which device on the code is asking

  // Offline apps (Windows, Mac, Android, iPad) and standalone 360 Arm Cam (-360) authenticate
  // with their signed PB4U-LIC1 licence + machine id.
  if (b.licence && b.mid && process.env.PB_LICENSE_KEY) {
    const lp = readLicence(b.licence);
    const mid = String(b.mid || '').trim().toUpperCase();
    if (!lp || lp.typ !== 'pb4u-desktop' || lp.mid !== mid) {
      return json({ error: 'locked', reason: 'invalid' }, 401);
    }
    const map = await readMap(lp.lid);
    rec = map ? await licenses().get(map.key, { type: 'json' }) : null;
    if (lp.feat && lp.feat.spin360Only) {
      if (!map || map.mid !== mid || !rec || lost360Slot(rec, lp, mid)) return json({ error: 'locked', reason: 'device-removed' }, 401);
      if (rec.status === 'revoked') return json({ error: 'locked', reason: 'revoked' }, 401);
      if (rec.status !== 'active' || rec.expiresAt <= Date.now()) return json({ error: 'locked', reason: 'expired' }, 401);
      if (!extrasOf(rec).spin360) return json({ error: 'locked', reason: 'no-spin360' }, 403);
      isSpin360Only = true;
    } else {
      const dev = rec && boothDevice(rec, lp.lid, mid);
      if (!rec || !dev) return json({ error: 'locked', reason: 'device-removed' }, 401);
      if (rec.status === 'revoked') return json({ error: 'locked', reason: 'revoked' }, 401);
      if (rec.status !== 'active' || rec.expiresAt <= Date.now()) return json({ error: 'locked', reason: 'expired' }, 401);
      deviceId = dev.id;
    }
    codeKey = map.key;
    folderPrefix = rec.lifetime ? ((rec.folderName || rec.label || rec.code || '').trim() || null) : null;
  } else {
    const lic = await checkLicense(b.token, String(b.deviceId || ''));
    if (!lic.valid) return json({ error: 'locked', reason: lic.reason }, 401);
    if (lic.type !== 'rental') return json({ error: 'Trials keep their setup on this device only.' }, 403);
    const p = verifyToken(b.token);
    codeKey = p.k;
    deviceId = String(p.d || '');
    rec = await licenses().get(codeKey, { type: 'json' });
    folderPrefix = lic.folderPrefix;
  }

  if (isSpin360Only && !SPIN360_ACTIONS.has(b.action)) {
    return json({ error: '360 Arm Cam licences can only sync 360 templates and assets.' }, 403);
  }

  const owner = rec && rec.kind === 'bonus' && rec.parent ? rec.parent : codeKey;
  const cleanEv = cleanEventName(b.event || '');
  // Laptop / tablet apps on a non-Lifetime licence also keep one setup per event name when the booth asks for it
  // (perEvent), so next week's events can be set up ahead and two booths on different events keep their own design.
  // Their old single setup stays at the code's own key: it is what a blank event name uses, and what a new event starts from.
  // 'LOCAL' is the laptop app's own copy of this function, storing on the laptop.
  const appPerEvent = !folderPrefix && b.perEvent === true && (!!(b.licence && b.mid) || codeKey === 'LOCAL');
  let scope = owner;
  if (folderPrefix) scope += '|' + (cleanEv.toLowerCase() || '_');
  else if (appPerEvent && cleanEv) scope += '|ev|' + cleanEv.toLowerCase();
  const id = keyFor(scope);
  const ownerId = keyFor('own|' + owner);
  const store = setupsStore();
  const eventScoped = !!(cleanEv && (folderPrefix || appPerEvent));

  // ---- Per-device setups (booths that send perDevice). The laptop's own copy has one device, so it skips this. ----
  const perDevice = b.perDevice === true && !!deviceId && codeKey !== 'LOCAL';
  const myId = perDevice ? keyFor(scope + '|dev|' + deviceId) : id;
  const blankLifetime = !!folderPrefix && scope === owner + '|_';
  const linksKey = ownerId + '_sync';
  // Apps (and every device on a Lifetime code) keep a setup per event; a browser on a day code keeps just one.
  const keepsEvents = !!folderPrefix || appPerEvent;
  const latestOf = (dev) => ownerId + '_latest_' + keyFor(dev);     // the setup a device saved or received last
  async function noteLatest(updatedAt) {
    await store.setJSON(latestOf(deviceId), { docId: myId, event: cleanEv, updatedAt, perEvent: keepsEvents });
  }
  async function readLinks() {
    const d = await store.get(linksKey, { type: 'json' }).catch(() => null);
    return cleanLinks(d && d.links);
  }
  // Reads run side by side, so saving and switching events stay as quick as with one shared setup.
  const readState = () => Promise.all([readLinks(), store.get(myId, { type: 'json' })]);
  // This device's setup, or a linked device's newer change.
  async function currentSetup([links, own]) {
    const linked = peersOf(links, deviceId);
    const mine = linked.length ? store.get(latestOf(deviceId), { type: 'json' }) : null;
    const peers = await Promise.all(linked.map(async (p) => {
      let key = keyFor(scope + '|dev|' + p.id), since = p.since, strict = false;
      const theirs = await store.get(latestOf(p.id), { type: 'json' });
      // One keeps a setup per event and the other just one: there is no matching event, so what either saved last
      // goes to whatever is open on the other.
      if (theirs && theirs.docId && theirs.perEvent !== keepsEvents) {
        key = theirs.docId; since = Math.max(since, ((await mine) || {}).updatedAt || 0); strict = true;
      }
      return { key, since, strict, doc: await store.get(key, { type: 'json' }) };
    }));
    const best = pickSetup(own, peers);
    return { shared: peers.length > 0, doc: best ? best.doc : null, from: best && best.peer ? best.peer.key : null };
  }
  // Copies a linked device's setup (with its backdrop photo) into this device's own, so it keeps it if sync is turned off.
  async function adopt(fromKey, doc) {
    const img = doc.hasImage ? await store.get(fromKey + '_img') : null;
    if (img) await store.set(myId + '_img', img);
    else await store.delete(myId + '_img');
    await store.setJSON(myId, { settings: doc.settings, updatedAt: doc.updatedAt, hasImage: !!img });
    await noteLatest(doc.updatedAt);
    return img;
  }
  // A device with nothing saved yet may start from the newest setup on the code: a one-time copy, not sync.
  async function seedSetup() {
    let latest = await store.get(blankLifetime ? ownerId + '_latestdev' : keyFor(scope + '|latestdev'), { type: 'json' });
    if (!latest && blankLifetime) latest = await store.get(ownerId + '_latest', { type: 'json' });
    const tries = [];
    if (latest && latest.docId) tries.push({ docId: latest.docId, event: blankLifetime ? latest.event || '' : '' });
    tries.push({ docId: id, event: '' });                                  // the one shared setup from before per-device setups
    if (appPerEvent || blankLifetime) tries.push({ docId: keyFor(owner), event: '' });
    for (const t of tries) {
      const doc = await store.get(t.docId, { type: 'json' });
      if (doc) return { ...t, doc };
    }
    return null;
  }
  async function deviceGet() {
    const cur = await currentSetup(await readState());
    let doc = cur.doc, docId = myId, latestEvent = '', carried = false;
    if (cur.from) await adopt(cur.from, doc);
    // A Lifetime booth with no event name typed yet opens the event this device saved last.
    if (blankLifetime) {
      const mine = await store.get(latestOf(deviceId), { type: 'json' });
      if (mine && mine.docId && (!doc || (mine.updatedAt || 0) > (doc.updatedAt || 0))) {
        const d = await store.get(mine.docId, { type: 'json' });
        if (d) { doc = d; docId = mine.docId; latestEvent = mine.event || ''; }
      }
    }
    // carried: it isn't this device's own, so a booth that already has its own copy keeps that instead.
    if (!doc) {
      const seed = await seedSetup();
      if (seed) { doc = seed.doc; docId = seed.docId; latestEvent = seed.event; carried = true; }
    }
    return { doc, docId, latestEvent, carried, shared: cur.shared };
  }
  // Only devices running a booth that knows about per-device setups can be ticked: one that has saved (latestOf)
  // or has opened the Share list (this mark).
  async function markReady() {
    const k = ownerId + '_ready_' + keyFor(deviceId);
    if (!(await store.get(k))) await store.set(k, '1');
  }
  // The list of events this code has a saved setup for (setups are stored under hashed keys, so they can't be listed).
  async function readEventIndex() {
    const d = await store.get(ownerId + '_events', { type: 'json' }).catch(() => null);
    return { events: (d && d.events) || {}, del: (d && d.del) || {} };
  }

  // Ensures the account-level frames store (`ownerId + '_frames'`) exists and rescues any legacy
  // frames stored inside event setups or saved profiles so previously uploaded frames reappear automatically.
  async function loadAccountFramesDoc() {
    const existing = await store.get(ownerId + '_frames', { type: 'json' });
    if (existing && existing.rescued) {
      return {
        frames: Array.isArray(existing.frames) ? existing.frames : [],
        deleted: existing.deleted && typeof existing.deleted === 'object' ? existing.deleted : {},
        updatedAt: existing.updatedAt || 0,
        rescued: true
      };
    }
    const rescued = [];
    const seenDocIds = new Set();
    const pushFromSetup = (doc) => {
      const list = doc && doc.settings && Array.isArray(doc.settings.frames) ? doc.settings.frames : [];
      for (const f of list) {
        if (f && typeof f === 'object') rescued.push({ ...f, savedAt: Number(f.savedAt) || Number(doc.updatedAt) || 1 });
      }
    };
    const trySetupDoc = async (docId) => {
      if (!docId || seenDocIds.has(docId)) return;
      seenDocIds.add(docId);
      const d = await store.get(docId, { type: 'json' }).catch(() => null);
      if (d) pushFromSetup(d);
    };
    await trySetupDoc(id);
    if (folderPrefix) {
      const latest = await store.get(ownerId + '_latest', { type: 'json' }).catch(() => null);
      if (latest && latest.docId) await trySetupDoc(latest.docId);
      await trySetupDoc(keyFor(owner + '|_'));
    }
    await trySetupDoc(keyFor(owner));
    const profDoc = await store.get(ownerId + '_profiles', { type: 'json' }).catch(() => null);
    if (profDoc && Array.isArray(profDoc.profiles)) {
      for (const p of profDoc.profiles) {
        if (p && p.settings && Array.isArray(p.settings.frames)) {
          for (const f of p.settings.frames) {
            if (f && typeof f === 'object') rescued.push({ ...f, savedAt: Number(f.savedAt) || Number(p.savedAt) || 1 });
          }
        }
      }
    }
    const merged = mergeFrames(existing && existing.frames, existing && existing.deleted, rescued, {});
    const out = { frames: merged.frames, deleted: merged.deleted, updatedAt: (existing && existing.updatedAt) || Date.now(), rescued: true };
    if (merged.frames.length || (existing && existing.frames)) {
      await store.setJSON(ownerId + '_frames', out).catch(() => {});
    }
    return out;
  }

  switch (b.action) {
    case 'get': {
      const own = perDevice ? await deviceGet() : null;
      let doc = own ? own.doc : await store.get(id, { type: 'json' });
      let docId = own ? own.docId : id;
      let latestEvent = own ? own.latestEvent : '';
      // If a Lifetime device opens without an event folder typed yet, load the latest saved event setup across this code's devices
      // (or fall back to a pre-upgrade rental setup if none exists yet).
      if (!own && blankLifetime) {
        const latest = await store.get(ownerId + '_latest', { type: 'json' });
        if (latest && latest.docId && (!doc || (latest.updatedAt || 0) > (doc.updatedAt || 0))) {
          const latestDoc = await store.get(latest.docId, { type: 'json' });
          if (latestDoc) { doc = latestDoc; docId = latest.docId; latestEvent = latest.event || ''; }
        }
        if (!doc) {
          const legacyId = keyFor(owner);
          const legacy = await store.get(legacyId, { type: 'json' });
          if (legacy) { doc = legacy; docId = legacyId; }
        }
      }
      // An app event with nothing saved yet starts from the code's single (pre-events) setup; carried tells the booth
      // it may keep the design it already shows instead.
      let carried = own ? own.carried : false;
      if (!own && !doc && appPerEvent && cleanEv) {
        const legacyId = keyFor(owner);
        const legacy = await store.get(legacyId, { type: 'json' });
        if (legacy) { doc = legacy; docId = legacyId; carried = true; }
      }
      // The booth's background checks only need the setup when it is new to them (have: the version it already shows;
      // peek: it never wants it). Sending it every 30 s, backdrop photo and all, costs a slow tablet work and data.
      const same = !!doc && (b.peek === true || (Number(b.have) > 0 && (doc.updatedAt || 0) <= Number(b.have)));
      const image = doc && doc.hasImage && !same ? await store.get(docId + '_img') : null;
      const ownerRec = owner === codeKey ? rec : await licenses().get(owner, { type: 'json' });   // a frame Admin made for this renter
      const sf = ownerRec && ownerRec.startFrame;
      const sl = ownerRec && ownerRec.startLogo;
      const sn = ownerRec && (ownerRec.startName || null);
      const isCharm = /charm/i.test((sn || '') + ' ' + ((ownerRec && ownerRec.label) || ''));
      return json({
        ok: true,
        settings: doc && !same ? doc.settings : null,
        updatedAt: doc ? doc.updatedAt : 0,
        image: image || null,
        ...(same ? { same: true } : {}),
        ...(latestEvent ? { latestEvent } : {}),
        ...(carried ? { carried: true } : {}),
        ...(own ? { shared: own.shared } : {}),
        startFrame: sf ? { id: sf.id, name: sf.name } : null,
        startLogo: sl ? { id: sl.id, name: sl.name } : null,
        startName: sn,
        startCardOnly: ownerRec && ownerRec.startCardOnly !== undefined ? !!ownerRec.startCardOnly : true,
        startSampleLayout: (ownerRec && ownerRec.startSampleLayout) || 'strip',
        startDeco: (ownerRec && ownerRec.startDeco) || (isCharm ? 'ribbon-waves' : 'none'),
        startDecoLabel: (ownerRec && ownerRec.startDecoLabel) || (isCharm ? 'Waves' : 'None'),
        startPalette: (ownerRec && ownerRec.startPalette) || (isCharm ? 'charm-pink' : 'monochrome'),
        startPaletteLabel: (ownerRec && ownerRec.startPaletteLabel) || (isCharm ? 'Charm Blush' : 'Monochrome'),
        adminPresetUpdatedAt: (ownerRec && ownerRec.adminPresetUpdatedAt) || 0
      });
    }

    case 'save': {
      if (!b.settings || typeof b.settings !== 'object' || Array.isArray(b.settings)) return json({ error: 'Bad settings' }, 400);
      const raw = JSON.stringify(b.settings);
      // size / limit let the booth say how far over the setup is (older booths just read the error text).
      const rawBytes = byteLen(raw);
      if (rawBytes > MAX_SETUP_JSON) return json({ error: 'Settings too large', size: rawBytes, limit: MAX_SETUP_JSON }, 413);
      const state = perDevice ? await readState() : null;
      const links = state ? state[0] : null;
      const cur = state ? await currentSetup(state) : null;
      const old = cur ? cur.doc : await store.get(id, { type: 'json' });
      const from = cur ? cur.from : null;                 // set when a linked device's copy is the newest
      const sharedFlag = cur ? { shared: cur.shared } : {};
      const now = Date.now();
      const clientTs = Number(b.updatedAt) > 0 && Number(b.updatedAt) <= now + 60000 ? Math.min(now, Math.trunc(Number(b.updatedAt))) : now;
      // Another device linked this one since it last loaded: it gets the shared setup before it may save over it.
      const joined = links && links[deviceId] ? links[deviceId].since : 0;
      const unseen = !!(from && joined && (Number(b.seenAt) || 0) < joined);
      if (old && (unseen || (b.ifNewer && (old.updatedAt || 0) > clientTs))) {
        const image = from ? await adopt(from, old) : (old.hasImage ? await store.get(myId + '_img') : null);
        return json({ ok: true, outdated: true, settings: old.settings, updatedAt: old.updatedAt, image: image || null, ...sharedFlag });
      }
      if (from && !('image' in b)) await adopt(from, old);   // keeps the linked device's backdrop photo
      let hasImage = !!(old && old.hasImage);
      if ('image' in b) {
        if (b.image === null) {
          await store.delete(myId + '_img');
          hasImage = false;
        } else {
          const img = String(b.image);
          if (img.length > MAX_IMAGE || !IMAGE_RE.test(img)) return json({ error: 'Backdrop photo is too large or not an image.' }, 413);
          await store.set(myId + '_img', img);
          hasImage = true;
        }
      }
      const updatedAt = Math.max(now, (old && old.updatedAt ? old.updatedAt + 1 : 0));
      const parsedSettings = JSON.parse(raw);
      await store.setJSON(myId, { settings: parsedSettings, updatedAt, hasImage });
      if (perDevice) {
        const mark = { docId: myId, event: cleanEv, updatedAt };
        await Promise.all([
          store.setJSON(keyFor(scope + '|latestdev'), mark),
          folderPrefix ? store.setJSON(ownerId + '_latestdev', mark) : null,
          noteLatest(updatedAt)
        ]);
      } else if (folderPrefix) {
        await store.setJSON(ownerId + '_latest', { docId: id, event: cleanEv, updatedAt });
      }
      if (eventScoped) {
        try {
          const idx = await readEventIndex();
          const merged = mergeEventIndex(idx, { events: { [cleanEv.toLowerCase()]: { name: cleanEv, at: updatedAt } }, del: {} });
          await store.setJSON(ownerId + '_events', merged);
        } catch { /* the list is only a convenience */ }
      }
      // Passively preserve any uploaded frames inside the account-level library (merge-only, never deletes).
      if (Array.isArray(parsedSettings.frames) && parsedSettings.frames.length) {
        try {
          const curFrames = await loadAccountFramesDoc();
          // Keep explicit savedAt when present; default to 1 (not Date.now()) so an older client saving an
          // outdated event setup can preserve never-deleted frames without resurrecting newly deleted ones.
          const incoming = parsedSettings.frames.map((f) => ({ ...f, savedAt: Number(f && f.savedAt) || 1 }));
          const mergedF = mergeFrames(curFrames.frames, curFrames.deleted, incoming, {});
          if (JSON.stringify(mergedF).length <= MAX_FRAMES_JSON) {
            await store.setJSON(ownerId + '_frames', { frames: mergedF.frames, deleted: mergedF.deleted, updatedAt: Date.now(), rescued: true });
          }
        } catch { /* non-fatal */ }
      }
      return json({ ok: true, updatedAt, ...sharedFlag });
    }

    // ---- "Sync with other devices" (Setup > Share): which devices on the code share their setup ----
    case 'sync-get':
    case 'sync-set': {
      if (!perDevice) return json({ error: 'Sign in on this device to choose which devices to sync.' }, 400);
      await markReady();
      const booking = owner === codeKey ? null : await licenses().get(owner, { type: 'json' });
      const seen = new Set([deviceId]);
      const list = [...devicesOf(rec), ...(booking ? devicesOf(booking) : [])]
        .filter((d) => d && d.id && !is360Only(d) && !seen.has(d.id) && seen.add(d.id));   // a 360 phone has no booth setup to share
      const others = await Promise.all(list.map(async (d) => {
        const [mark, latest] = await Promise.all([store.get(ownerId + '_ready_' + keyFor(d.id)), store.get(latestOf(d.id))]);
        // ref stands in for the device id, which the booth never needs to see.
        return { d, ref: keyFor('ref|' + d.id).slice(0, 17), ready: !!(mark || latest) };
      }));
      let links = await readLinks();
      let stamped = 0;   // the new time on this device's unchanged setup, so it doesn't fetch and redraw its own
      if (b.action === 'sync-set') {
        const asked = new Set((Array.isArray(b.peers) ? b.peers : []).map(String));
        const want = others.filter((o) => o.ready && asked.has(o.ref)).map((o) => o.d.id);
        const before = new Set(peersOf(links, deviceId).map((p) => p.id));
        const now = Date.now();
        const next = setPeers(links, deviceId, want, now, randomBytes(8).toString('hex'));
        // Newly ticked devices get the setup on this one: stamp it as saved just after the link.
        if (want.some((x) => !before.has(x))) {
          const cur = await currentSetup([links, await store.get(myId, { type: 'json' })]);
          if (cur.from) await adopt(cur.from, cur.doc);
          const mine = await store.get(myId, { type: 'json' });
          if (mine) {
            const stamp = Math.max(now, mine.updatedAt || 0) + 1;
            await store.setJSON(myId, { ...mine, updatedAt: stamp });
            await noteLatest(stamp);
            if (!cur.from) stamped = stamp;
          }
        }
        await store.setJSON(linksKey, { links: next });
        links = next;
      }
      const linked = new Set(peersOf(links, deviceId).map((p) => p.id));
      return json({
        ok: true,
        shared: linked.size > 0,
        ...(stamped ? { updatedAt: stamped } : {}),
        devices: others.map(({ d, ref, ready }) => ({
          ref,
          name: cleanDeviceLabel(d.label || (d.app && d.app.name) || d.model) || d.kind || 'Device',
          kind: d.kind || '',
          no: d.no || 1,
          seen: (d.app && d.app.seen) || d.seen || d.at || 0,
          ready,
          linked: linked.has(d.id)
        }))
      });
    }

    // ---- Events picker: the events this code has a saved setup for ----
    // The device sends the events it knows (and the ones it removed); the merged list comes back.
    case 'events-list': {
      const idx = await readEventIndex();
      const incoming = cleanEventIndex(b.index);
      const merged = mergeEventIndex(idx, incoming);
      if (JSON.stringify(merged) !== JSON.stringify(idx)) await store.setJSON(ownerId + '_events', merged).catch(() => {});
      return json({ ok: true, ...merged });
    }

    // ---- Uploaded images (frame overlay, logo, props), shutter WAVs, and trimmed 360 music loops ----
    case 'asset-put': {
      const aid = String(b.id || '');
      const data = String(b.data || '');
      if (!ASSET_ID_RE.test(aid)) return json({ error: 'Bad image id' }, 400);
      const isSound = SOUND_RE.test(data);
      const isMusic = !isSound && MUSIC_RE.test(data);
      if (isSound) {
        if (data.length > MAX_SOUND) return json({ error: 'That sound is too long.' }, 413);
      } else if (isMusic) {
        if (data.length > MAX_MUSIC) return json({ error: 'That music clip is too large to sync (max ~2.8 MB).' }, 413);
      } else if (data.length > MAX_IMAGE || !ASSET_IMAGE_RE.test(data)) {
        return json({ error: 'That image is too large or not a PNG/JPEG/GIF/M4A.' }, 413);
      }
      await store.set(ownerId + '_a_' + aid, data);
      return json({ ok: true, id: aid });
    }
    // Only used for a profile's own backdrop picture, once no profile uses it any more.
    case 'asset-delete': {
      const aid = String(b.id || '');
      if (!ASSET_ID_RE.test(aid)) return json({ error: 'Bad image id' }, 400);
      await store.delete(ownerId + '_a_' + aid);
      return json({ ok: true });
    }
    case 'asset-get': {
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter((x) => ASSET_ID_RE.test(x)).slice(0, 12);
      const assets = {};
      const fetched = await Promise.all(ids.map(async (aid) => [aid, await store.get(ownerId + '_a_' + aid)]));
      let totalBytes = 0;
      let truncated = false;
      for (const [aid, v] of fetched) {
        if (!v) continue;
        // Keep response safely under Netlify Functions' 6 MB HTTP response ceiling.
        if (totalBytes > 0 && totalBytes + v.length > MAX_ASSET_BATCH_BYTES) {
          truncated = true;
          break;
        }
        assets[aid] = v;
        totalBytes += v.length;
      }
      return json({ ok: true, assets, ...(truncated ? { truncated: true } : {}) });
    }

    // Which of these pictures the code has (a tablet asks this when a new code came in under the same folder name).
    case 'asset-have': {
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter((x) => ASSET_ID_RE.test(x)).slice(0, 2000);
      const prefix = ownerId + '_a_';
      const listing = ids.length ? await store.list({ prefix }) : null;
      const has = new Set(((listing && listing.blobs) || []).map((x) => x.key.slice(prefix.length)));
      return json({ ok: true, have: ids.filter((x) => has.has(x)) });
    }

    // ---- Account-level uploaded frames library (persists across all events, devices & updates) ----
    case 'frames-get': {
      const doc = await loadAccountFramesDoc();
      return json({ ok: true, frames: doc.frames, deleted: doc.deleted, updatedAt: doc.updatedAt });
    }
    case 'frames-save': {
      if (!Array.isArray(b.frames)) return json({ error: 'Bad frames' }, 400);
      const old = await loadAccountFramesDoc();
      const merged = mergeFrames(old.frames, old.deleted, b.frames, b.deleted);
      const raw = JSON.stringify(merged);
      if (raw.length > MAX_FRAMES_JSON) return json({ error: 'Too many uploaded frames — remove a few first.' }, 413);
      const updatedAt = Date.now();
      await store.setJSON(ownerId + '_frames', { frames: merged.frames, deleted: merged.deleted, updatedAt, rescued: true });
      return json({ ok: true, frames: merged.frames, deleted: merged.deleted, updatedAt });
    }

    // ---- Custom frame order: one per code, the newer save wins ----
    case 'frameorder-get': {
      const doc = await store.get(ownerId + '_frameorder', { type: 'json' }).catch(() => null);
      return json({ ok: true, order: mergeFrameOrder(doc, null) });
    }
    case 'frameorder-save': {
      const old = await store.get(ownerId + '_frameorder', { type: 'json' }).catch(() => null);
      const order = mergeFrameOrder(old, b.order);
      if (!order) return json({ error: 'Bad frame order' }, 400);
      await store.setJSON(ownerId + '_frameorder', order);
      return json({ ok: true, order });
    }

    // ---- Photographer Desk "My presets": one list per code ----
    case 'editpresets-get': {
      const doc = await store.get(ownerId + '_editpresets', { type: 'json' }).catch(() => null);
      const m = mergeEditPresets(doc && doc.presets, doc && doc.deleted, [], {});
      return json({ ok: true, presets: m.presets, deleted: m.deleted, updatedAt: (doc && doc.updatedAt) || 0 });
    }
    case 'editpresets-save': {
      if (!Array.isArray(b.presets)) return json({ error: 'Bad presets' }, 400);
      const old = await store.get(ownerId + '_editpresets', { type: 'json' }).catch(() => null);
      const m = mergeEditPresets(old && old.presets, old && old.deleted, b.presets, b.deleted);
      const updatedAt = Date.now();
      await store.setJSON(ownerId + '_editpresets', { presets: m.presets, deleted: m.deleted, updatedAt });
      return json({ ok: true, presets: m.presets, deleted: m.deleted, updatedAt });
    }

    // ---- Lock booth PIN: one per code (bonus codes share their booking's) ----
    case 'pin-get': {
      const doc = await store.get(ownerId + '_pin', { type: 'json' });
      return json({ ok: true, pin: doc && doc.h ? { h: doc.h, at: doc.at || 0 } : null });
    }
    case 'pin-set': {
      const h = String(b.h || '');
      if (!/^[0-9a-f]{64}$/.test(h)) return json({ error: 'Bad PIN' }, 400);
      const at = Date.now();
      await store.setJSON(ownerId + '_pin', { h, at });
      return json({ ok: true, at });
    }

    // ---- "My themes" ----
    case 'themes-get': {
      const doc = await store.get(ownerId + '_themes', { type: 'json' });
      return json({ ok: true, themes: doc && Array.isArray(doc.themes) ? doc.themes : [], deleted: doc && doc.deleted ? doc.deleted : {} });
    }
    case 'themes-save': {
      if (!Array.isArray(b.themes)) return json({ error: 'Bad themes' }, 400);
      for (const t of b.themes) {
        if (t && t.settings && JSON.stringify(t.settings).length > MAX_SETTINGS) return json({ error: 'A theme is too large to save.' }, 413);
      }
      const old = await store.get(ownerId + '_themes', { type: 'json' });
      const merged = mergeThemes(old && old.themes, old && old.deleted, b.themes, b.deleted);
      const raw = JSON.stringify(merged);
      if (raw.length > MAX_THEMES_JSON) return json({ error: 'Too many saved themes — delete a few first.' }, 413);
      await store.setJSON(ownerId + '_themes', { themes: merged.themes, deleted: merged.deleted, updatedAt: Date.now() });
      return json({ ok: true, themes: merged.themes, deleted: merged.deleted });
    }

    // ---- Saved profiles: whole setups saved under a name, shared by all of this customer's events ----
    case 'profiles-get': {
      const doc = await store.get(ownerId + '_profiles', { type: 'json' });
      return json({ ok: true, profiles: doc && Array.isArray(doc.profiles) ? doc.profiles : [], deleted: doc && doc.deleted ? doc.deleted : {} });
    }
    // The device sends its list; it is merged with the server's (newer save wins, a delete beats an older save)
    // and the merged list is sent back, so two tablets never overwrite each other.
    case 'profiles-save': {
      if (!Array.isArray(b.profiles)) return json({ error: 'Bad profiles' }, 400);
      for (const p of b.profiles) {
        // A profile is a copy of the booth's whole setup (frames and guest designs included), so it gets the same per-item cap as the setup.
        if (p && p.settings && byteLen(JSON.stringify(p.settings)) > MAX_SETUP_JSON) return json({ error: 'A profile is too large to save.' }, 413);
      }
      const old = await store.get(ownerId + '_profiles', { type: 'json' });
      const merged = mergeProfiles(old && old.profiles, old && old.deleted, b.profiles, b.deleted);
      const raw = JSON.stringify(merged);
      if (raw.length > MAX_PROFILES_JSON) return json({ error: 'Too many saved profiles — delete a few first.' }, 413);
      await store.setJSON(ownerId + '_profiles', { profiles: merged.profiles, deleted: merged.deleted, updatedAt: Date.now() });
      return json({ ok: true, profiles: merged.profiles, deleted: merged.deleted });
    }

    // ---- 360 Studio & Arm Cam synced template + custom presets (Laptop <-> Phone) ----
    case 'spin-get': {
      const doc = await store.get(ownerId + '_spin360', { type: 'json' });
      return json({
        ok: true,
        activeLook: doc && doc.activeLook ? cleanSpinLook(doc.activeLook) : null,
        presets: doc && Array.isArray(doc.presets) ? doc.presets : [],
        deleted: doc && doc.deleted && typeof doc.deleted === 'object' ? doc.deleted : {},
        updatedAt: (doc && Number(doc.updatedAt)) || 0
      });
    }
    case 'spin-save': {
      const old = await store.get(ownerId + '_spin360', { type: 'json' });
      const mergedPresets = mergeSpinPresets(
        old && old.presets,
        old && old.deleted,
        Array.isArray(b.presets) ? b.presets : [],
        b.deleted && typeof b.deleted === 'object' ? b.deleted : {}
      );
      const activeLook = mergeSpinActiveLook(
        old && old.activeLook,
        b.activeLook,
        b.forceActiveLook === true
      );
      const updatedAt = Math.max(Date.now(), (old && Number(old.updatedAt) ? Number(old.updatedAt) + 1 : 0));
      const nextDoc = {
        activeLook: activeLook || null,
        presets: mergedPresets.presets,
        deleted: mergedPresets.deleted,
        updatedAt
      };
      if (JSON.stringify(nextDoc).length > MAX_SPIN_JSON) {
        return json({ error: 'Too many saved 360 presets — remove a few first.' }, 413);
      }
      await store.setJSON(ownerId + '_spin360', nextDoc);
      return json({
        ok: true,
        activeLook: nextDoc.activeLook,
        presets: nextDoc.presets,
        deleted: nextDoc.deleted,
        updatedAt
      });
    }

    default:
      return json({ error: 'Unknown action' }, 400);
  }
});

export const config = { path: '/api/setup' };
