// Desktop app (offline) licences.
//
// The Windows / Mac app is activated once with the renter's normal PB code.
// The server then hands it a LICENCE: a small text signed with an Ed25519
// private key that only lives in Netlify (env PB_LICENSE_KEY). The app checks
// the signature with the matching public key built into it, so nobody can make
// or extend a licence without that private key.
//
//   PB4U-LIC1.<payload base64url>.<signature base64url>
//
// payload: { v, typ, lid, mid, os, name, code, lifetime, exp, iat, chk, hard, feat }
//   lid  = this activation's id (one per laptop)        mid = the laptop's machine id
//   exp  = when a rental / trial code ends (null = lifetime)
//   chk  = check in after this (when online)            hard = without a check-in, the app stops here
//   feat = the same add-ons the web booth gets (printing, vouchers, retakes, lock, mode…)
//
// Each activation also takes one of the code's device slots (kind "Windows app"
// / "Mac app"), so removing that device in Admin or My Events cancels it at the
// laptop's next check-in.
import { createPrivateKey, createPublicKey, sign as edSign, verify as edVerify, randomBytes } from 'node:crypto';
import { meta, licenses, normPrint, normExtras, extrasOf, isGuestbookOnly, LIFETIME_EXP, FINAL_EXP, maxDevicesOf, devicesOf, addDevice, setDevices, displayCode, cleanDeviceLabel, ALL_TEST_PRINT_SIZES } from './core.mjs';

export const LIC_PREFIX = 'PB4U-LIC1';
export const CHECK_DAYS = 75;          // a lifetime laptop checks in this often (when it has internet)
export const GRACE_DAYS = 30;          // …and keeps working this long past it without one
const DAY = 86400000;
export const SELF_TRIAL_DAYS = 5;
export const FB_PAGE_URL = 'https://www.facebook.com/profile.php?id=61580494106840';
export const TRIAL_ALREADY_USED_MSG = 'This device has already used its 5-day free trial. You can\u2019t use TRIAL multiple times on the same device. Please ask developer Rhoxette or message our Facebook page Photobooth4u: ' + FB_PAGE_URL;
export const TRIAL_ENDED_MSG = 'Your 5-day free trial has ended. Please ask developer Rhoxette or message our Facebook page Photobooth4u to get a code: ' + FB_PAGE_URL;
export const TRIAL_NAME_REQUIRED_MSG = 'Please enter your name to start your 5-day free trial. (If you don\u2019t see a name box, update the app at photobooth4u.netlify.app/downloads.)';
export const MID_RE = /^[A-Za-z0-9-]{8,64}$/;
export const APP_KINDS = { win: 'Windows app', mac: 'Mac app', android: 'Android app', ios: 'iPad app' };
export const DEVICE_MODES = ['offline', 'online', 'both'];

// Code-wide default booth mode: explicit rec.appMode ('offline' | 'online' | 'both') overrides legacy fallback.
// Defaults: Lifetime Online + Offline codes (lifetime + offlineOpt, not offlineOnly) default to 'both'
// (and the desktop app starts in Offline Mode by default); other offlineOpt/offlineOnly codes default to 'offline'.
export function effectiveCodeMode(rec) {
  if (rec && DEVICE_MODES.includes(rec.appMode)) return rec.appMode;
  if (rec && rec.offlineOnly) return 'offline';
  if (rec && rec.offlineOpt) return rec.lifetime ? 'both' : 'offline';
  return 'online';
}

// Per-device booth mode: dev.mode overrides the code default without affecting other devices on the same code.
// Online mode of the 360 camera (guests open their 360 video with their own data). Its own setting in Admin, apart from the
// booth's mode: 'both' (the default: the client switches it on or off in the app), 'online' (always on) or 'offline' (never).
export function spin360ModeOf(rec) {
  return rec && DEVICE_MODES.includes(rec.spin360Mode) ? rec.spin360Mode : 'both';
}
export function effectiveDeviceMode(rec, dev) {
  if (dev && DEVICE_MODES.includes(dev.mode)) return dev.mode;
  return effectiveCodeMode(rec);
}
export function deviceAllowsOnline(rec, dev) {
  const m = effectiveDeviceMode(rec, dev);
  return m === 'online' || m === 'both';
}
export function deviceAllowsOffline(rec, dev) {
  const m = effectiveDeviceMode(rec, dev);
  return m === 'offline' || m === 'both';
}

function privateKey() {
  const s = process.env.PB_LICENSE_KEY;
  if (!s) throw new Error('PB_LICENSE_KEY env var is not set in Netlify (run scripts/make-license-key.mjs once).');
  return createPrivateKey({ key: Buffer.from(s.trim(), 'base64'), format: 'der', type: 'pkcs8' });
}
export function licenceReady() { try { privateKey(); return true; } catch { return false; } }
// The public key the app has built in (base64 SPKI DER, and raw 32 bytes in hex).
export function publicKeyInfo() {
  const pub = createPublicKey(privateKey());
  const der = pub.export({ format: 'der', type: 'spki' });
  return { spki: der.toString('base64'), raw: der.subarray(der.length - 32).toString('hex') };
}

export function signLicence(payload) {
  const body = LIC_PREFIX + '.' + Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = edSign(null, Buffer.from(body), privateKey()).toString('base64url');
  return body + '.' + sig;
}
// Returns the payload when the licence was signed by our key, else null.
export function readLicence(lic) {
  if (typeof lic !== 'string' || lic.length > 8000) return null;
  const parts = lic.trim().split('.');
  if (parts.length !== 3 || parts[0] !== LIC_PREFIX) return null;
  try {
    const pub = createPublicKey(privateKey());
    if (!edVerify(null, Buffer.from(parts[0] + '.' + parts[1]), pub, Buffer.from(parts[2], 'base64url'))) return null;
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  } catch { return null; }
}

export const isActiveSelfTrial = (rec) => !!(rec && rec.selfTrial && !rec.lifetime && !rec.upgrade);
// Self-trials started before Online mode was included: switch Offline -> Both once, at the next check-in.
// Android / iPad only from an app version that has the Offline / Online switch (it sends boothModes: true).
// trialDual marks it done, so an Admin who sets one back to Offline later isn't overridden.
export function upgradeTrialToDual(rec, os, boothModes) {
  if (!isActiveSelfTrial(rec) || rec.trialDual || (os !== 'win' && os !== 'mac' && boothModes !== true)) return false;
  if (rec.appMode === 'offline') rec.appMode = 'both';
  rec.trialDual = true;
  return true;
}

// Same add-ons the web booth gets from checkLicense().
export function featuresOf(rec, deviceNo, dev) {
  const devLabel = dev ? cleanDeviceLabel(dev.label || (dev.app && dev.app.name) || '') : '';
  const selfTrial = isActiveSelfTrial(rec);
  return {
    ...(selfTrial ? { trial: true, selfTrial: true, watermark: false, trialDays: rec.days || SELF_TRIAL_DAYS, trialContactUrl: FB_PAGE_URL } : {}),
    print: normPrint(rec.print && rec.print.enabled, rec.print && rec.print.sizes, rec.print),
    traditional: rec.traditional !== false, retakeOpt: !!rec.retakeOpt, typesOpt: !!rec.typesOpt, lockOpt: !!rec.lockOpt, debugOpt: !!rec.debugOpt,
    orientation: (rec.orientation && rec.orientation !== 'landscape') ? rec.orientation : 'either',
    gifOpt: rec.gifOpt !== false,
    ipadOpt: !!rec.ipadOpt,                      // an iPad may use this laptop's camera over Wi-Fi (off by default unless Admin turns it on)
    printStationOpt: !!rec.printStationOpt,      // built-in Tools -> Print Station in Desktop App (off by default unless Admin turns it on)
    arrangePrintOpt: !!rec.arrangePrintOpt,      // Arrange & Print tool in Setup ⋯ & Photo Session Tools (off by default unless Admin turns it on)
    guestbookOnly: isGuestbookOnly(rec),         // special activation: the app is a video guestbook only, no photo sessions
    extras: extrasOf(rec),
    vouchers: !!rec.payOpt,                       // offline: vouchers only; online mode also enables PayMongo QR
    folderKey: rec.lifetime ? null : ((rec.folderName || rec.label || '').trim() || null),
    folderPrefix: rec.lifetime ? ((rec.folderName || rec.label || rec.code || '').trim() || null) : null,
    defaultTheme: rec.defaultTheme || null,
    deviceNo: deviceNo || 1, multiDevice: maxDevicesOf(rec) > 1, pinResetAt: rec.pinResetAt || 0,
    appMode: effectiveDeviceMode(rec, dev),
    spin360Mode: spin360ModeOf(rec),
    deviceLabel: devLabel
  };
}
const maskCode = (key) => { const c = displayCode(key); return c.slice(0, 3) + '••••-••••-' + c.slice(-4); };

// A fresh licence for one activation (device entry with .app).
// final = shutdown mode is on: a Lifetime licence never asks to check in again.
export function licenceFor(key, rec, dev, now, final) {
  const isFinal = !!final && !!rec.lifetime;
  const exp = rec.lifetime || rec.expiresAt >= LIFETIME_EXP ? null : rec.expiresAt;
  const chk = isFinal ? FINAL_EXP : now + CHECK_DAYS * DAY;
  // Lifetime: must check in now and then. A code with an end date (event, 6-Month
  // Pass) works offline right up to that date; Admin changes reach it if it goes online.
  const hard = isFinal ? FINAL_EXP : (exp || chk + GRACE_DAYS * DAY);
  const feat = { ...featuresOf(rec, dev.no, dev), final: isFinal };
  if (isFinal) feat.appMode = 'offline';
  return signLicence({
    v: 1, typ: 'pb4u-desktop', lid: dev.app.lid, mid: dev.app.mid, os: dev.app.os, name: dev.app.name || '',
    label: dev.label || '',
    renter: rec.label || rec.folderName || '', code: maskCode(key), lifetime: !!rec.lifetime,
    exp, iat: now, chk, hard, feat
  });
}

// ---------- standalone 360 Arm Cam licence ----------
// The standalone 360 Arm Cam app (iOS / Android) asks for the customer's normal code ("-360" at the end is still
// accepted) and takes one of the code's device slots: see take360Slot. deviceNo is that device's number. It is 0 only on a
// phone that was activated when the app used no slot and found none free (rec.over360).
// Only accepted when the standalone 360 Arm Cam app sends spin360Companion: true and the
// parent code has extras.spin360 enabled. Regular booth apps reject spin360Only licences.
export function parseSpin360Code(raw) {
  const s = String(raw || '').trim();
  const dash = /^(.*?)\s*-\s*360$/i.exec(s);
  if (dash) return { isSpin360Suffix: true, baseCode: dash[1].trim() };
  // Standard PB codes are 14 chars (PB + 12 chars without '0'), so 17+ chars ending in 360 is also unambiguous.
  const norm = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (norm.length >= 17 && norm.startsWith('PB') && norm.endsWith('360')) {
    return { isSpin360Suffix: true, baseCode: norm.slice(0, -3) };
  }
  return { isSpin360Suffix: false, baseCode: s };
}

export function spin360CompanionLicence(key, rec, { lid, mid, name, os, ver, deviceNo }, now, final) {
  const clean = (v, n) => String(v || '').replace(/[<>"\u0000-\u001f]/g, '').trim().slice(0, n);
  const osKey = os === 'mac' ? 'mac' : os === 'android' ? 'android' : os === 'ios' ? 'ios' : 'win';
  const isFinal = !!final && !!rec.lifetime;
  const exp = rec.lifetime || rec.expiresAt >= LIFETIME_EXP ? null : rec.expiresAt;
  const chk = isFinal ? FINAL_EXP : now + CHECK_DAYS * DAY;
  const hard = isFinal ? FINAL_EXP : (exp || chk + GRACE_DAYS * DAY);
  const licId = lid || randomBytes(10).toString('hex');
  const label = clean(name, 40);
  const feat = {
    spin360Only: true,
    extras: { vintage: false, roving: false, flipbook: false, video: false, spin360: true },
    folderKey: rec.lifetime ? null : ((rec.folderName || rec.label || '').trim() || null),
    folderPrefix: rec.lifetime ? ((rec.folderName || rec.label || rec.code || '').trim() || null) : null,
    deviceNo: deviceNo || 0,
    multiDevice: false,
    pinResetAt: rec.pinResetAt || 0,
    appMode: 'offline',
    spin360Mode: spin360ModeOf(rec),
    deviceLabel: label,
    final: isFinal
  };
  return {
    lid: licId,
    licence: signLicence({
      v: 1, typ: 'pb4u-desktop', lid: licId, mid, os: osKey, name: clean(name, 60), ver: clean(ver, 20),
      label,
      renter: rec.label || rec.folderName || '',
      code: maskCode(key) + '-360',
      lifetime: !!rec.lifetime,
      exp, iat: now, chk, hard, feat
    })
  };
}

// ---------- standalone Roving DSLR Bridge companion (slot-free) ----------
// The Roving DSLR Bridge phone app (Android / iOS) asks for the customer's normal code, but
// never occupies a booth device slot. Only issued when the Roving app sends rovingCompanion: true
// and the code has extras.roving enabled. Booth / desktop apps reject rovingOnly licences.
export function rovingCompanionLicence(key, rec, { lid, mid, name, os, ver }, now, final) {
  const clean = (v, n) => String(v || '').replace(/[<>"\u0000-\u001f]/g, '').trim().slice(0, n);
  const osKey = os === 'mac' ? 'mac' : os === 'android' ? 'android' : os === 'ios' ? 'ios' : 'win';
  const isFinal = !!final && !!rec.lifetime;
  const exp = rec.lifetime || rec.expiresAt >= LIFETIME_EXP ? null : rec.expiresAt;
  const chk = isFinal ? FINAL_EXP : now + CHECK_DAYS * DAY;
  const hard = isFinal ? FINAL_EXP : (exp || chk + GRACE_DAYS * DAY);
  const licId = lid || randomBytes(10).toString('hex');
  const label = clean(name, 40);
  const feat = {
    rovingOnly: true,
    extras: { vintage: false, roving: true, flipbook: false, video: false, spin360: false },
    folderKey: rec.lifetime ? null : ((rec.folderName || rec.label || '').trim() || null),
    folderPrefix: rec.lifetime ? ((rec.folderName || rec.label || rec.code || '').trim() || null) : null,
    deviceNo: 0,
    multiDevice: false,
    pinResetAt: rec.pinResetAt || 0,
    appMode: 'offline',
    deviceLabel: label,
    final: isFinal
  };
  return {
    lid: licId,
    licence: signLicence({
      v: 1, typ: 'pb4u-desktop', lid: licId, mid, os: osKey, name: clean(name, 60), ver: clean(ver, 20),
      label,
      renter: rec.label || rec.folderName || '',
      code: maskCode(key) + '-ROVING',
      lifetime: !!rec.lifetime,
      exp, iat: now, chk, hard, feat
    })
  };
}

// ---------- self-serve 5-day free trial for the downloadable apps (Desktop / Android / iPad) ----------
// Entering TRIAL (settings.trialPassword) + the user's name creates a real 5-day Test_<Name>
// code record in licenses() with full test-account features (no watermark), bound to this device
// (1 device, Offline Mode by default), and immediately visible under Admin → Codes → Test.
// Each device (mid) is recorded permanently under meta('trialdev-<mid>') so TRIAL cannot be
// repeated on the same device unless Admin explicitly resets it.
export const isTrialCode = (settings, code) => {
  if (!settings || !settings.trialEnabled) return false;
  const c = String(code || '').trim().toLowerCase();
  if (!c) return false;
  const pw = String(settings.trialPassword || '').trim().toLowerCase();
  return c === 'trial' || (!!pw && c === pw);
};
export function cleanTrialName(raw) {
  const s = String(raw || '').replace(/[<>"'\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 70);
  if (s.length < 2 || /^(test|trial)$/i.test(s)) return '';
  return s;
}
export function buildSelfTrialLabel(raw) {
  const s = cleanTrialName(raw);
  if (!s) return '';
  const m = /^test[_\s-]+(.+)$/i.exec(s);
  const body = (m ? m[1] : s).trim();
  if (body.length < 2 || /^(test|trial)$/i.test(body)) return '';
  return ('Test_' + body).slice(0, 80);
}
export function buildSelfTrialRecord(key, rawName, mid, now, os) {
  const cleanName = cleanTrialName(rawName);
  const label = buildSelfTrialLabel(cleanName);
  const code = displayCode(key);
  const exp = now + SELF_TRIAL_DAYS * DAY;
  const midUp = String(mid || '').trim().toUpperCase();
  const osRaw = String(os || '').trim().toLowerCase();
  const trialOs = (osRaw === 'win' || osRaw === 'mac' || osRaw === 'android' || osRaw === 'ios')
    ? osRaw
    : (midUp.startsWith('AND-') ? 'android' : midUp.startsWith('IOS-') ? 'ios' : midUp.startsWith('MAC-') ? 'mac' : 'win');
  return {
    key,
    code,
    kind: 'rental',
    selfTrial: true,
    trialName: cleanName,
    trialMid: midUp,
    trialOs,
    label,
    folderName: label,
    days: SELF_TRIAL_DAYS,
    lifetime: false,
    maxDevices: 1,
    defaultTheme: null,
    startName: null,
    startCardOnly: true,
    startSampleLayout: 'strip',
    startDeco: 'none',
    startDecoLabel: 'None',
    startPalette: 'monochrome',
    startPaletteLabel: 'Monochrome',
    startsAt: null,
    print: normPrint(true, ALL_TEST_PRINT_SIZES, { eventLimit: 0, sessionLimit: 0 }),
    traditional: true,
    gifOpt: true,
    rushOpt: false,
    printStationOpt: false,
    arrangePrintOpt: false,
    extras: normExtras({ vintage: true, roving: true, flipbook: true, video: true, spin360: false }),
    retakeOpt: true,
    typesOpt: false,
    lockOpt: true,
    payOpt: true,
    offlineOpt: true,
    offlineOnly: true,
    appMode: 'offline',
    orientation: 'either',
    status: 'active',
    createdAt: now,
    redeemedAt: now,
    expiresAt: exp,
    deviceId: null,
    email: null
  };
}
const trialDevKey = (mid) => 'trialdev-' + String(mid || '').trim().toUpperCase();
export async function readTrialDevice(mid) {
  const m = String(mid || '').trim().toUpperCase();
  return MID_RE.test(m) ? meta().get(trialDevKey(m), { type: 'json' }) : null;
}
export async function markTrialDevice(mid, info) {
  const m = String(mid || '').trim().toUpperCase();
  if (!MID_RE.test(m)) return;
  await meta().setJSON(trialDevKey(m), { ...info, mid: m });
}
export async function clearTrialDevice(mid) {
  const m = String(mid || '').trim().toUpperCase();
  if (!MID_RE.test(m)) return;
  try { await meta().delete(trialDevKey(m)); } catch { /* gone */ }
}
export function trialLicence(settings, { mid, name, os, ver }, now) {
  const clean = (v, n) => String(v || '').replace(/[<>"\u0000-\u001f]/g, '').trim().slice(0, n);
  const osKey = os === 'mac' ? 'mac' : os === 'android' ? 'android' : os === 'ios' ? 'ios' : 'win';
  const minutes = Math.max(1, Math.min(240, Math.floor(Number(settings.trialMinutes) || 15)));
  const exp = now + minutes * 60000;
  const folder = String(settings.trialFolderPrefix || 'Trial test shots').trim() || 'Trial test shots';
  return signLicence({
    v: 1, typ: 'pb4u-desktop', lid: randomBytes(10).toString('hex'), mid, os: osKey, name: clean(name, 60), ver: clean(ver, 20),
    renter: 'Free trial', code: 'TRIAL', lifetime: false, exp, iat: now, chk: exp, hard: exp,
    feat: {
      trial: true, watermark: settings.trialWatermark !== false, minutes,
      print: normPrint(settings.trialPrintEnabled, settings.trialPrintSizes, { eventLimit: settings.trialPrintEventLimit, sessionLimit: settings.trialPrintSessionLimit }),
      traditional: !!settings.trialTraditional, retakeOpt: !!settings.trialRetakeOpt, typesOpt: !!settings.trialTypesOpt, lockOpt: !!settings.trialLockOpt, debugOpt: false,
      orientation: 'either', gifOpt: settings.trialGifOpt !== false, ipadOpt: false, printStationOpt: false, arrangePrintOpt: !!settings.trialArrangePrintOpt,
      extras: extrasOf({}), vouchers: true,
      folderKey: folder, folderPrefix: null, defaultTheme: null, deviceNo: 1, multiDevice: false, pinResetAt: 0, final: false,
      appMode: 'offline', deviceLabel: clean(name, 40)
    }
  });
}

const mapKey = (lid) => 'applic-' + lid;
export async function saveMap(lid, key, mid) { await meta().setJSON(mapKey(lid), { key, mid, at: Date.now() }); }
export async function readMap(lid) { return /^[a-f0-9]{16,40}$/.test(String(lid || '')) ? meta().get(mapKey(lid), { type: 'json' }) : null; }
export async function dropMap(lid) { try { await meta().delete(mapKey(lid)); } catch { /* gone */ } }

export const appDevice = (rec, pred) => devicesOf(rec).find((d) => d.app && pred(d.app));

// ---------- the 360 phone's device slot ----------
// One phone is one device, whatever is installed on it: the booth app and the 360 app on one phone share a slot.
//   dev.app.spin    = { lid, at, ver, seen }  the 360 app runs on this device (lid = its own activation id)
//   dev.app.only360 = true                    the 360 app is the only one: a booth licence is not valid for this device
//   rec.over360     = [{ lid, mid, name, model, os, ver, at, seen }]  phones from before the 360 app used a slot, when all
//                     slots were taken. They keep working, without a slot, until they are deactivated or removed.
export const KIND_360 = '360 Arm Cam';
export const is360Only = (d) => !!(d && d.app && d.app.only360);
export const boothDevice = (rec, lid, mid) => appDevice(rec, (a) => a.lid === lid && a.mid === mid && !a.only360);
export const spin360Device = (rec, lid, mid) => appDevice(rec, (a) => a.mid === mid && !!a.spin && a.spin.lid === lid);
export const over360Of = (rec) => (rec && Array.isArray(rec.over360) ? rec.over360 : []);
export const setOver360 = (rec, list) => { if (list.length) rec.over360 = list; else delete rec.over360; };
const cleanText = (v, n) => String(v || '').replace(/[<>"\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);

// The name people know for an iPhone / iPad, from the hardware id the app sends (utsname.machine, e.g. "iPhone16,2").
// iOS only tells an app "iPhone", so without this Admin could not tell two phones apart.
// A model that is not listed is shown as its id: add it here, no app update is needed.
const IPHONES = {
  '8,1': '6s', '8,2': '6s Plus', '8,4': 'SE (1st gen)',
  '9,1': '7', '9,3': '7', '9,2': '7 Plus', '9,4': '7 Plus',
  '10,1': '8', '10,4': '8', '10,2': '8 Plus', '10,5': '8 Plus', '10,3': 'X', '10,6': 'X',
  '11,2': 'XS', '11,4': 'XS Max', '11,6': 'XS Max', '11,8': 'XR',
  '12,1': '11', '12,3': '11 Pro', '12,5': '11 Pro Max', '12,8': 'SE (2nd gen)',
  '13,1': '12 mini', '13,2': '12', '13,3': '12 Pro', '13,4': '12 Pro Max',
  '14,4': '13 mini', '14,5': '13', '14,2': '13 Pro', '14,3': '13 Pro Max', '14,6': 'SE (3rd gen)',
  '14,7': '14', '14,8': '14 Plus', '15,2': '14 Pro', '15,3': '14 Pro Max',
  '15,4': '15', '15,5': '15 Plus', '16,1': '15 Pro', '16,2': '15 Pro Max',
  '17,3': '16', '17,4': '16 Plus', '17,1': '16 Pro', '17,2': '16 Pro Max', '17,5': '16e',
  '18,3': '17', '18,1': '17 Pro', '18,2': '17 Pro Max', '18,4': 'Air'
};
const APPLE_ID = /^(iPhone|iPad|iPod)\d{1,2},\d{1,2}$/;
export function appleModelName(id) {
  const s = String(id || '').trim();
  if (!APPLE_ID.test(s)) return '';
  const known = s.startsWith('iPhone') ? IPHONES[s.slice(6)] : '';
  return known ? 'iPhone ' + known : s.replace(/^(iPhone|iPad|iPod)/, '$1 ($1') + ')';
}

// What the phone is: { name, model }. An iPhone sends its hardware id (from the app version that has it); an Android phone
// puts brand + model in its name, after the name shown in its settings ("Galaxy S23 - Samsung SM-S918B").
export function phoneOf({ name, model, os }) {
  const n = cleanText(name, 60);
  const m = os === 'android' ? cleanText(model, 60) || n.split(' - ').pop().trim() : appleModelName(model);
  return { name: m && (!n || /^(iphone|ipad|ipod touch)$/i.test(n)) ? m : n, model: m };
}

// true when this 360 licence was given a device slot and that device is no longer on the code.
export const lost360Slot = (rec, lp, mid) => !!(lp.feat && lp.feat.deviceNo > 0) && !spin360Device(rec, lp.lid, mid);

// Gives the 360 app on this phone a device slot (or refreshes the one it has). Returns { dev } or { error, status }.
// The caller saves rec.
export function take360Slot(rec, { lid, mid, name, os, ver, model }, now) {
  const osKey = os === 'android' ? 'android' : 'ios';
  const ph = phoneOf({ name, model, os: osKey });
  const v = cleanText(ver, 20);
  let dev = appDevice(rec, (a) => a.mid === mid);
  if (dev) {
    const had = dev.app.spin;
    dev.app.spin = { lid: (had && had.lid) || lid || randomBytes(10).toString('hex'), at: (had && had.at) || now, ver: v, seen: now };
  } else {
    const devs = devicesOf(rec);
    const max = maxDevicesOf(rec);
    if (devs.length >= max) {
      return { status: 403, error: 'The 360 phone uses one device slot, and ' + (max === 1 ? 'the 1 slot' : 'all ' + max + ' slots') + ' on this code ' + (max === 1 ? 'is' : 'are') + ' in use. Remove a device in My Account or ask us to add one, then activate again. You can also tap \u201cPair to Laptop 360 Desk\u201d, which needs no slot.' };
    }
    const id = lid || randomBytes(10).toString('hex');
    addDevice(rec, 'app:' + id, now, KIND_360);
    dev = devicesOf(rec)[devicesOf(rec).length - 1];
    dev.app = { lid: id, mid, os: osKey, only360: true, spin: { lid: id, at: now, ver: v, seen: now } };
  }
  if (dev.app.only360) {
    dev.seen = now;
    dev.app = { ...dev.app, name: ph.name || dev.app.name || '', os: osKey, ver: v, seen: now };
  }
  if (ph.model) dev.app.model = ph.model;
  setOver360(rec, over360Of(rec).filter((o) => o.mid !== mid));
  return { dev };
}

// Verifies a Desktop / App cloud request carrying { licence, mid }.
// Returns null when no Desktop licence was provided (caller falls back to web token auth).
// allowSpin360: this service also takes the 360 camera's videos (Online mode of the 360, see spin360ModeOf). It then accepts the
// 360 Arm Cam licence, and a booth licence whose request says spin360: true, whatever the booth's own mode is.
// Only the upload ticket and the guest's own page pass it; every other service keeps refusing the 360 Arm Cam licence.
export async function verifyDesktopAppAuth(b, { requireOnline = false, allowSpin360 = false } = {}) {
  if (!(b && b.licence && b.mid && process.env.PB_LICENSE_KEY)) return null;
  const lp = readLicence(b.licence);
  const mid = String(b.mid || '').trim().toUpperCase();
  if (allowSpin360 && lp && lp.typ === 'pb4u-desktop' && lp.mid === mid && lp.feat && lp.feat.spin360Only) return verifySpin360Online(lp, mid);
  if (!lp || lp.typ !== 'pb4u-desktop' || lp.mid !== mid || (lp.feat && (lp.feat.spin360Only || lp.feat.rovingOnly))) {
    return { ok: false, status: 401, error: 'locked', reason: 'invalid' };
  }
  const map = await readMap(lp.lid);
  const rec = map ? await licenses().get(map.key, { type: 'json' }) : null;
  const dev = rec && boothDevice(rec, lp.lid, mid);
  if (!rec || !dev) return { ok: false, status: 401, error: 'locked', reason: 'device-removed' };
  if (rec.status === 'revoked') return { ok: false, status: 401, error: 'locked', reason: 'revoked' };
  if (rec.status !== 'active' || rec.expiresAt <= Date.now()) return { ok: false, status: 401, error: 'locked', reason: 'expired' };
  const mode = effectiveDeviceMode(rec, dev);
  const spin360 = allowSpin360 && b.spin360 === true;
  const no360 = spin360 ? spin360Refusal(rec) : null;
  if (no360) return no360;
  if (requireOnline && !spin360 && !deviceAllowsOnline(rec, dev)) {
    return { ok: false, status: 403, error: 'Online mode isn’t enabled for this device. Ask Admin to switch this device to Online or Both.', reason: 'offline-only' };
  }
  const parentRec = (rec.kind === 'bonus' && rec.parent) ? ((await licenses().get(rec.parent, { type: 'json' })) || rec) : rec;
  const owner = (rec.kind === 'bonus' && rec.parent) ? rec.parent : map.key;
  return {
    ok: true,
    spin360,
    key: map.key,
    owner,
    rec,
    parentRec,
    dev,
    mode,
    allowsOnline: deviceAllowsOnline(rec, dev),
    allowsOffline: deviceAllowsOffline(rec, dev),
    deviceNo: dev.no || 1,
    folderKey: rec.lifetime ? null : ((rec.folderName || rec.label || '').trim() || null),
    folderPrefix: rec.lifetime ? ((rec.folderName || rec.label || rec.code || '').trim() || null) : null,
    subfolder: rec.kind === 'bonus' ? (rec.subfolder || 'Bonus') : null,
    exp: rec.expiresAt
  };
}

// null when the 360 camera of this code may use Online mode, else the answer to send back.
function spin360Refusal(rec) {
  if (!extrasOf(rec).spin360) return { ok: false, status: 403, error: 'The 360 add-on isn\u2019t enabled on this code.', reason: 'no-spin360' };
  if (spin360ModeOf(rec) === 'offline') return { ok: false, status: 403, error: 'Online mode isn\u2019t enabled for this code. Ask photobooth4u to switch it on.', reason: 'spin360-offline' };
  return null;
}

// The 360 Arm Cam licence: the code must be running, have the 360 add-on, and Admin must not have set its 360 mode to Offline.
// A phone that has a device slot must still be on the code. Same shape as verifyDesktopAppAuth.
async function verifySpin360Online(lp, mid) {
  const map = await readMap(lp.lid);
  const rec = map && map.mid === mid ? await licenses().get(map.key, { type: 'json' }) : null;
  if (!rec || lost360Slot(rec, lp, mid)) return { ok: false, status: 401, error: 'locked', reason: 'device-removed' };
  if (rec.status === 'revoked') return { ok: false, status: 401, error: 'locked', reason: 'revoked' };
  if (rec.status !== 'active' || rec.expiresAt <= Date.now()) return { ok: false, status: 401, error: 'locked', reason: 'expired' };
  const no360 = spin360Refusal(rec);
  if (no360) return no360;
  const bonus = rec.kind === 'bonus';
  return {
    ok: true, spin360: true, key: map.key, owner: bonus && rec.parent ? rec.parent : map.key, rec, dev: null, mode: spin360ModeOf(rec),
    allowsOnline: true, allowsOffline: true, deviceNo: 0,
    folderKey: rec.lifetime ? null : ((rec.folderName || rec.label || '').trim() || null),
    folderPrefix: rec.lifetime ? ((rec.folderName || rec.label || rec.code || '').trim() || null) : null,
    subfolder: bonus ? (rec.subfolder || 'Bonus') : null,
    exp: rec.expiresAt
  };
}

// Adds (or refreshes) this laptop's activation on the code. Returns
// { dev } or { error, status }. The caller saves rec.
export function activateOn(rec, { mid, name, os, ver, label }, now) {
  const osKey = os === 'mac' ? 'mac' : os === 'android' ? 'android' : os === 'ios' ? 'ios' : 'win';
  const clean = (v, n) => String(v || '').replace(/[<>"\u0000-\u001f]/g, '').trim().slice(0, n);
  const cleanLbl = cleanDeviceLabel(label);
  let dev = appDevice(rec, (a) => a.mid === mid);
  if (dev) {
    dev.app = { ...dev.app, name: clean(name, 60) || dev.app.name, os: osKey, ver: clean(ver, 20), seen: now };
    delete dev.app.only360;                       // the phone had the 360 app only: the booth joins it on the same slot
    dev.kind = APP_KINDS[osKey];
    if (cleanLbl) dev.label = cleanLbl;
    setDevices(rec, devicesOf(rec).map((d) => (d.id === dev.id ? dev : d)));
    return { dev };
  }
  const devs = devicesOf(rec);
  if (devs.length >= maxDevicesOf(rec)) {
    const max = maxDevicesOf(rec);
    return { status: 403, error: 'All ' + max + ' device slot' + (max === 1 ? ' is' : 's are') + ' in use on this code. Remove a device in My Events (or ask us), then activate again.' };
  }
  const lid = randomBytes(10).toString('hex');
  addDevice(rec, 'app:' + lid, now, APP_KINDS[osKey], cleanLbl);
  const list = devicesOf(rec);
  dev = list[list.length - 1];
  dev.app = { lid, mid, name: clean(name, 60), os: osKey, ver: clean(ver, 20), seen: now };
  setDevices(rec, list.map((d) => (d.id === dev.id ? dev : d)));
  return { dev, isNew: true };
}
