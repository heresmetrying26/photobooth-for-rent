// /api/license — the Windows / Mac app's activation, check-in and deactivation.
//   POST { action: 'activate',   code, mid, name, os: 'win'|'mac', ver }  -> { ok, licence }
//   POST { action: 'checkin',    licence, mid, ver }                     -> { ok, licence } | { ok: false, revoked, reason, error }
//   POST { action: 'deactivate', licence, mid }                          -> { ok }   (frees this laptop's device slot)
//   GET  /api/license?pub=1                                              -> the public key the app checks licences with
import { safe, json, licenses, newCode, normCode, throttle, recordFail, clearFail, DAY, MIN, fmtWhen, LIFETIME_EXP, devicesOf, setDevices, putLicense, windowEnd, getShutdown, swapBlocked, logSwap, SWAP_MSG, alertDeviceFreed, getSettings, cleanDeviceLabel, extrasOf } from '../lib/core.mjs';
import { readLicence, licenceFor, activateOn, saveMap, readMap, dropMap, appDevice, publicKeyInfo, MID_RE, isTrialCode, trialLicence, upgradeTrialToDual, effectiveCodeMode, effectiveDeviceMode, deviceAllowsOffline, parseSpin360Code, spin360CompanionLicence, take360Slot, spin360Device, lost360Slot, boothDevice, phoneOf, over360Of, setOver360, KIND_360, rovingCompanionLicence, SELF_TRIAL_DAYS, FB_PAGE_URL, TRIAL_ALREADY_USED_MSG, TRIAL_ENDED_MSG, TRIAL_NAME_REQUIRED_MSG, isActiveSelfTrial, cleanTrialName, buildSelfTrialLabel, buildSelfTrialRecord, readTrialDevice, markTrialDevice } from '../lib/license.mjs';
import { liveApp } from '../lib/updates.mjs';

const NO_ADDON = 'The offline app isn’t included in your plan yet. Message us to add it to your code.';
const NO_SPIN360 = '360 Video Booth isn’t enabled on this code yet. Message us to add 360 Arm Cam to your code.';
const NO_ROVING = 'Roving DSLR Bridge isn’t enabled on this code yet. Message us to add Roving to your code.';
const SPIN360_CODE_WRONG_APP = 'Codes ending in -360 are for the standalone 360 Arm Cam app only. Enter your code without -360 here.';

async function freshKey(store) {
  let key;
  do { key = newCode(); } while (await store.get(key));
  return key;
}

// First use of a code from the app starts it, the same way /api/redeem does.
function startCode(rec, now) {
  if (rec.startsAt && now < rec.startsAt) return 'This code opens on ' + fmtWhen(rec.startsAt) + '. See you then!';
  let exp;
  if (rec.startsAt) exp = rec.lifetime ? LIFETIME_EXP : rec.startsAt + rec.days * DAY;
  else exp = rec.lifetime ? LIFETIME_EXP : now + rec.days * DAY;
  if (exp <= now) return 'This code has expired.';
  rec.status = 'active'; rec.redeemedAt = now; rec.expiresAt = exp;
  return null;
}

export default safe(async (req, context) => {
  if (req.method === 'GET') {
    const u = new URL(req.url);
    if (u.searchParams.get('pub')) return json({ ok: true, ...publicKeyInfo() });
    return json({ error: 'Not found' }, 404);
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const b = await req.json().catch(() => null);
  if (!b) return json({ error: 'Bad request' }, 400);
  const now = Date.now();
  const store = licenses();

  if (b.action === 'activate') {
    const mid = String(b.mid || '').trim().toUpperCase();
    if (!MID_RE.test(mid)) return json({ error: 'This computer’s ID is missing. Please reinstall the app.' }, 400);
    const { isSpin360Suffix, baseCode } = parseSpin360Code(b.code);
    const isSpin360App = b.spin360Companion === true;
    const isRovingApp = b.rovingCompanion === true;
    if (isRovingApp && isSpin360Suffix) {
      return json({ error: 'Codes ending in -360 are for the 360 Arm Cam app. Enter your normal code here.', code: 'spin360-only-code' }, 403);
    }
    if (isSpin360Suffix && !isSpin360App) {
      return json({ error: SPIN360_CODE_WRONG_APP, code: 'spin360-only-code' }, 403);
    }
    // Self-serve 5-day free trial for downloadable apps (Desktop / Android / iPad):
    // Requires the user's name, enforces one trial per device permanently, creates a real
    // Test_<Name> record in licenses() (immediately visible in Admin → Codes → Test), and
    // unlocks the same full test-account features (5 days, 1 device, offline mode, no watermark).
    const tset = await getSettings();
    if (!isSpin360Suffix && isTrialCode(tset, baseCode)) {
      if (isRovingApp) {
        return json({ error: 'Roving DSLR Bridge needs a rental or lifetime code with Roving enabled. The free trial password isn’t accepted here.', code: 'no-roving' }, 403);
      }
      if (isSpin360App) {
        return json({ error: 'Standalone 360 requires a code with 360 Video Booth enabled. You can still tap “Pair to Laptop 360 Desk” below without a code.', code: 'no-spin360' }, 403);
      }
      const priorMid = String(b.priorTrialMid || '').trim().toUpperCase();
      const prevTrial = (await readTrialDevice(mid)) || (MID_RE.test(priorMid) ? await readTrialDevice(priorMid) : null);
      if (prevTrial) {
        if (priorMid && priorMid !== mid && !(await readTrialDevice(mid))) {
          await markTrialDevice(mid, { ...prevTrial, linkedFromMid: priorMid });
        }
        return json({
          error: TRIAL_ALREADY_USED_MSG,
          code: 'trial-already-used',
          contactUrl: FB_PAGE_URL,
          usedAt: prevTrial.startedAt || null,
          usedLabel: prevTrial.label || null
        }, 403);
      }
      const rawTrialName = b.trialName !== undefined ? b.trialName : b.label;
      const cleanName = cleanTrialName(rawTrialName);
      const trialLabel = buildSelfTrialLabel(cleanName);
      if (!cleanName || !trialLabel) {
        return json({ error: TRIAL_NAME_REQUIRED_MSG, code: 'trial-name-required' }, 400);
      }
      const trialKey = await freshKey(store);
      const trialRec = buildSelfTrialRecord(trialKey, cleanName, mid, now, b.os);
      const act = activateOn(trialRec, { mid, name: b.name, os: b.os, ver: b.ver, label: cleanName }, now);
      if (act.error) return json({ error: act.error }, act.status || 400);
      trialRec.trialOs = act.dev.app.os;
      if (b.boothModes === true) upgradeTrialToDual(trialRec, act.dev.app.os, true);
      await putLicense(store, trialKey, trialRec);
      await saveMap(act.dev.app.lid, trialKey, mid);
      await markTrialDevice(mid, {
        key: trialKey,
        code: trialRec.code,
        label: trialRec.label,
        name: cleanName,
        os: act.dev.app.os,
        startedAt: now,
        expiresAt: trialRec.expiresAt
      });
      return json({
        ok: true,
        trial: true,
        selfTrial: true,
        days: SELF_TRIAL_DAYS,
        exp: trialRec.expiresAt,
        label: trialRec.label,
        code: trialRec.code,
        contactUrl: FB_PAGE_URL,
        licence: licenceFor(trialKey, trialRec, act.dev, now, false),
        deviceNo: act.dev.no,
        deviceLabel: act.dev.label || cleanName,
        appMode: effectiveDeviceMode(trialRec, act.dev),
        app: await liveApp()
      });
    }
    const t = await throttle('appact', context.ip, 10);
    if (t.blocked) return json({ error: 'Too many wrong attempts. Please wait a few minutes and try again.' }, 429);
    const key = normCode(baseCode);
    const rec = key ? await store.get(key, { type: 'json' }) : null;
    if (!rec) { await recordFail(t); return json({ error: 'That code is not valid.' }, 401); }
    await clearFail(t);
    if (rec.status === 'revoked') return json({ error: 'This code has been disabled. Please contact us.' }, 403);
    if (rec.kind === 'bonus') return json({ error: 'Bonus codes work in the web booth only. Use your main booking code.' }, 400);
    const sd = await getShutdown();
    // The standalone 360 Arm Cam app (plain code or optional -360 suffix): needs extras.spin360 on the code, takes one
    // device slot, and gets a 360-only licence.
    if (isSpin360App) {
      if (!extrasOf(rec).spin360) return json({ error: NO_SPIN360, code: 'no-spin360' }, 403);
      if (rec.status !== 'active') {
        const why = startCode(rec, now);
        if (why) return json({ error: why }, 403);
      } else if (rec.expiresAt <= now) {
        return json({ error: 'This code has expired.' }, 403);
      }
      const r = take360Slot(rec, { mid, name: b.name, os: b.os, ver: b.ver, model: b.model }, now);
      if (r.error) return json({ error: r.error, code: 'slots-full' }, r.status);
      await putLicense(store, key, rec);
      const issued = spin360CompanionLicence(key, rec, { lid: r.dev.app.spin.lid, mid, name: r.dev.app.name, os: b.os, ver: b.ver, deviceNo: r.dev.no }, now, sd.on);
      await saveMap(issued.lid, key, mid);
      return json({ ok: true, licence: issued.licence, spin360Only: true, slotFree: false, deviceNo: r.dev.no, appMode: 'offline', app: await liveApp() });
    }
    // Slot-free Roving DSLR Bridge activation from the standalone phone app: validates the parent code and
    // extras.roving, then issues a roving-only licence WITHOUT occupying any device slot.
    if (isRovingApp) {
      if (!extrasOf(rec).roving) return json({ error: NO_ROVING, code: 'no-roving' }, 403);
      if (rec.status !== 'active') {
        const why = startCode(rec, now);
        if (why) return json({ error: why }, 403);
        await putLicense(store, key, rec);
      } else if (rec.expiresAt <= now) {
        return json({ error: 'This code has expired.' }, 403);
      }
      const issued = rovingCompanionLicence(key, rec, { mid, name: b.name, os: b.os, ver: b.ver }, now, sd.on);
      await saveMap(issued.lid, key, mid);
      return json({ ok: true, licence: issued.licence, rovingOnly: true, slotFree: true, appMode: 'offline', app: await liveApp() });
    }
    // In shutdown mode every Lifetime code gets the Offline App (agreement s.6).
    // Online-capable Windows / Mac Desktop apps (onlineCapable: true) can also activate Online-only codes
    // (running in Online Mode with Google Drive & PayMongo). Older offline-only desktop builds and Android / iPad
    // apps still require offlineOpt (or an Admin per-device Offline/Both override on this device).
    const isDesktopOs = b.os === 'win' || b.os === 'mac';
    const existingDev = appDevice(rec, (a) => a.mid === mid);
    const codeMode = effectiveCodeMode(rec);
    const allowsOff = !!(rec.offlineOpt || codeMode === 'offline' || codeMode === 'both' || (existingDev && deviceAllowsOffline(rec, existingDev)));
    const canOnlineDesktop = isDesktopOs && b.onlineCapable === true;
    if (!allowsOff && !(sd.on && rec.lifetime) && !canOnlineDesktop) return json({ error: NO_ADDON, code: 'no-addon' }, 403);
    if (rec.status !== 'active') {
      const why = startCode(rec, now);
      if (why) return json({ error: why }, 403);
    } else if (rec.expiresAt <= now) return json({ error: 'This code has expired.' }, 403);
    if (rec.traditional !== true) rec.traditional = true;
    if (!rec.orientation || rec.orientation === 'landscape') rec.orientation = 'either';
    const r = activateOn(rec, { mid, name: b.name, os: b.os, ver: b.ver, label: b.label }, now);
    if (r.error) return json({ error: r.error }, r.status || 400);
    await putLicense(store, key, rec);
    if (r.isNew) await saveMap(r.dev.app.lid, key, mid);
    const appMode = (sd.on && rec.lifetime) ? 'offline' : effectiveDeviceMode(rec, r.dev);
    return json({ ok: true, licence: licenceFor(key, rec, r.dev, now, sd.on), deviceNo: r.dev.no, deviceLabel: r.dev.label || '', appMode, app: await liveApp() });
  }

  if (b.action === 'checkin' || b.action === 'deactivate' || b.action === 'rename') {
    const p = readLicence(b.licence);
    const mid = String(b.mid || '').trim().toUpperCase();
    if (!p || p.typ !== 'pb4u-desktop' || p.mid !== mid) return json({ ok: false, revoked: true, reason: 'invalid', error: 'This licence isn’t valid on this computer.' }, 403);
    // Legacy short free-trial licence (no code record): runs to its own end date (and stops if the trial is switched off).
    // Self-serve 5-day trials (feat.selfTrial) have a real code record in licenses() and fall through to the main path below.
    if (p.feat && p.feat.trial && !p.feat.selfTrial) {
      if (b.action === 'deactivate') return json({ ok: true });
      if (b.action === 'rename') return json({ ok: false, error: 'Device labels work with rental and lifetime codes.' }, 400);
      const ts = await getSettings();
      if (!ts.trialEnabled) return json({ ok: false, revoked: true, reason: 'disabled', error: 'The free trial has been switched off. Message us for a rental code.' });
      if (!p.exp || p.exp <= now) return json({ ok: false, revoked: true, reason: 'expired', error: 'Your free trial has ended. Message us to book.' });
      return json({ ok: true, licence: b.licence, app: await liveApp() });
    }
    // 360 Arm Cam licence: one device slot, plus the code's own state (disabled, expired, 360 add-on).
    if (p.feat && p.feat.spin360Only) {
      const map = await readMap(p.lid);
      const rec = (map && map.mid === mid) ? await store.get(map.key, { type: 'json' }) : null;
      let dev = rec && spin360Device(rec, p.lid, mid);
      if (b.action === 'deactivate') {
        if (dev && dev.app.only360) {
          if (swapBlocked(rec, now)) return json({ ok: false, error: SWAP_MSG, code: 'swap-limit' }, 429);
          setDevices(rec, devicesOf(rec).filter((d) => d.id !== dev.id));
          logSwap(rec, now);
          await putLicense(store, map.key, rec);
          await alertDeviceFreed(rec, dev, 'deactivated', now);
        } else if (dev) {                         // the booth app on this phone keeps the slot
          delete dev.app.spin;
          await putLicense(store, map.key, rec);
        } else if (rec && over360Of(rec).some((o) => o.lid === p.lid)) {
          setOver360(rec, over360Of(rec).filter((o) => o.lid !== p.lid));
          await putLicense(store, map.key, rec);
        }
        if (!dev || dev.app.lid !== p.lid || dev.app.only360) await dropMap(p.lid);
        return json({ ok: true, slotFree: !dev });
      }
      if (b.action === 'rename') {
        return json({ ok: false, error: 'Rename this phone in My Account.' }, 400);
      }
      if (!rec || lost360Slot(rec, p, mid)) return json({ ok: false, revoked: true, reason: 'removed', error: 'This 360 Arm Cam activation is no longer valid. Activate it again with your code.' });
      if (rec.status === 'revoked') return json({ ok: false, revoked: true, reason: 'disabled', error: 'This code has been disabled. Please contact us.' });
      if (rec.status !== 'active' || rec.expiresAt <= now) return json({ ok: false, revoked: true, reason: 'expired', error: 'This code has expired.' });
      if (!extrasOf(rec).spin360) return json({ ok: false, revoked: true, reason: 'no-spin360', error: NO_SPIN360 });
      const sd = await getShutdown();
      const phone = { lid: p.lid, mid, name: p.name, os: p.os, ver: b.ver || p.ver, model: b.model };
      // Activated before the 360 app used a slot: it takes a free one now. With none free it keeps working without a slot
      // (never locked in the middle of an event), and stays that way so it can't take a slot the client frees for something else.
      const over = over360Of(rec).find((o) => o.lid === p.lid);
      if (dev || !over) {
        const before = dev ? JSON.stringify({ ...dev, seen: 0, app: { ...dev.app, seen: 0, spin: { ...dev.app.spin, seen: 0 } } }) : '';
        const last = dev ? dev.app.spin.seen || 0 : 0;
        const r = take360Slot(rec, phone, now);
        dev = r.dev || null;
        const after = dev ? JSON.stringify({ ...dev, seen: 0, app: { ...dev.app, seen: 0, spin: { ...dev.app.spin, seen: 0 } } }) : '';
        if (dev && (before !== after || now - last > 60 * MIN)) await putLicense(store, map.key, rec);
      }
      if (!dev && (!over || now - (over.seen || 0) > 60 * MIN || (b.ver && over.ver !== b.ver))) {
        const ph = phoneOf(phone);
        const mine = { lid: p.lid, mid, name: ph.name, model: ph.model || (over && over.model) || '', os: p.os, ver: String(phone.ver || '').slice(0, 20), at: (over && over.at) || now, seen: now };
        setOver360(rec, [...over360Of(rec).filter((o) => o.mid !== mid), mine].slice(-30));
        await putLicense(store, map.key, rec);
      }
      const issued = spin360CompanionLicence(map.key, rec, { ...phone, lid: dev ? dev.app.spin.lid : p.lid, deviceNo: dev ? dev.no : 0 }, now, sd.on);
      return json({ ok: true, licence: issued.licence, spin360Only: true, slotFree: !dev, deviceNo: dev ? dev.no : 0, appMode: 'offline', app: await liveApp() });
    }
    // Slot-free Roving DSLR Bridge licence: never occupies rec.devices, but still enforces live
    // parent code validity, revocation, expiry, and the roving entitlement.
    if (p.feat && p.feat.rovingOnly) {
      if (b.action === 'deactivate') {
        await dropMap(p.lid);
        return json({ ok: true, slotFree: true });
      }
      if (b.action === 'rename') {
        return json({ ok: false, error: 'Roving DSLR Bridge activations don’t occupy a device slot.' }, 400);
      }
      const rmap = await readMap(p.lid);
      const rrec = (rmap && rmap.mid === mid) ? await store.get(rmap.key, { type: 'json' }) : null;
      if (!rrec) return json({ ok: false, revoked: true, reason: 'removed', error: 'This Roving DSLR Bridge activation is no longer valid. Activate it again with your code.' });
      if (rrec.status === 'revoked') return json({ ok: false, revoked: true, reason: 'disabled', error: 'This code has been disabled. Please contact us.' });
      if (rrec.status !== 'active' || rrec.expiresAt <= now) return json({ ok: false, revoked: true, reason: 'expired', error: 'This code has expired.' });
      if (!extrasOf(rrec).roving) return json({ ok: false, revoked: true, reason: 'no-roving', error: NO_ROVING });
      const rsd = await getShutdown();
      const rissued = rovingCompanionLicence(rmap.key, rrec, { lid: p.lid, mid, name: p.name, os: p.os, ver: b.ver || p.ver }, now, rsd.on);
      return json({ ok: true, licence: rissued.licence, rovingOnly: true, slotFree: true, appMode: 'offline', app: await liveApp() });
    }
    const map = await readMap(p.lid);
    const rec = map ? await store.get(map.key, { type: 'json' }) : null;
    const dev = rec && boothDevice(rec, p.lid, mid);
    if (b.action === 'deactivate') {
      if (rec && dev && dev.app.spin) {           // the 360 app on this phone keeps the slot
        const spinLid = dev.app.spin.lid;
        dev.app = { ...dev.app, lid: spinLid, ver: dev.app.spin.ver || '', only360: true };
        dev.kind = KIND_360;
        delete dev.mode;
        await putLicense(store, map.key, rec);
        if (spinLid !== p.lid) await dropMap(p.lid);
        return json({ ok: true });
      }
      if (rec && dev) {
        if (swapBlocked(rec, now)) return json({ ok: false, error: SWAP_MSG, code: 'swap-limit' }, 429);
        setDevices(rec, devicesOf(rec).filter((d) => d.id !== dev.id));
        logSwap(rec, now);
        await putLicense(store, map.key, rec);
        await alertDeviceFreed(rec, dev, 'deactivated', now);   // email to the owner (ALERT_EMAIL); never blocks or suspends
      }
      await dropMap(p.lid);
      return json({ ok: true });
    }
    if (!rec || !dev) return json({ ok: false, revoked: true, reason: 'removed', error: 'This computer was removed from your code. Activate it again with your code.' });
    if (rec.status === 'revoked') return json({ ok: false, revoked: true, reason: 'disabled', error: 'This code has been disabled. Please contact us.' });
    const sd = await getShutdown();
    const isDesktopOs = p.os === 'win' || p.os === 'mac';
    const allowsOff = !!(rec.offlineOpt || deviceAllowsOffline(rec, dev));
    const canOnlineDesktop = isDesktopOs && b.onlineCapable === true;
    if (!allowsOff && !(sd.on && rec.lifetime) && !canOnlineDesktop) return json({ ok: false, revoked: true, reason: 'no-addon', error: NO_ADDON });
    if (rec.expiresAt <= now) {
      if (isActiveSelfTrial(rec)) {
        return json({ ok: false, revoked: true, reason: 'expired', code: 'trial-ended', contactUrl: FB_PAGE_URL, error: TRIAL_ENDED_MSG });
      }
      return json({ ok: false, revoked: true, reason: 'expired', error: 'This code has expired.' });
    }
    upgradeTrialToDual(rec, p.os, b.boothModes);
    dev.app.seen = now; dev.seen = now;
    if (b.ver) dev.app.ver = String(b.ver).slice(0, 20);
    if (b.action === 'rename' || typeof b.label === 'string') {
      const cleanLbl = cleanDeviceLabel(b.label);
      if (cleanLbl) dev.label = cleanLbl;
      else if (b.action === 'rename') delete dev.label;
    }
    if (rec.traditional !== true) rec.traditional = true;
    if (!rec.orientation || rec.orientation === 'landscape') rec.orientation = 'either';
    setDevices(rec, devicesOf(rec).map((d) => (d.id === dev.id ? dev : d)));
    await putLicense(store, map.key, rec);
    const appMode = (sd.on && rec.lifetime) ? 'offline' : effectiveDeviceMode(rec, dev);
    return json({ ok: true, licence: licenceFor(map.key, rec, dev, now, sd.on), deviceNo: dev.no, deviceLabel: dev.label || '', appMode, app: await liveApp() });
  }

  return json({ error: 'Unknown action' }, 400);
});

export const config = { path: '/api/license' };
