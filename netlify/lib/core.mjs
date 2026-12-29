import { createHmac, createHash, timingSafeEqual, randomInt, randomBytes } from 'node:crypto';
import { getStore } from '@netlify/blobs';

export const DAY = 86400000;
export const MIN = 60000;

// ---------- bonus codes ----------
// A booking can come with a short bonus code (e.g. 1 hour to test the booth
// before the event). Its photos go into a subfolder of the event's Drive
// folder, and every file name starts with BONUS_ so they never mix with the
// event-day photos.
export const BONUS_SUBFOLDER = 'Bonus';
export const BONUS_PREFIX = 'BONUS_';

// Dates shown to renters/admin are written in the business's time zone
// (Netlify servers run on UTC). Override with the BOOTH_TZ env var.
export function fmtWhen(ms) {
  try {
    return new Intl.DateTimeFormat('en-PH', {
      timeZone: process.env.BOOTH_TZ || 'Asia/Manila',
      dateStyle: 'medium', timeStyle: 'short'
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

// ---------- lifetime + multi-device ----------
// Lifetime codes never expire (stored as 31 Dec 9999 so every "expiresAt <= now"
// check keeps working). They ask for an event name in the booth, and each event
// gets its own Drive folder: "<Drive folder name> · <event name>".
export const LIFETIME_EXP = 253402300799000;
export const MAX_DEVICES = 50;
// Devices at once an upgraded code gets (Admin: Upgrade to monthly / yearly, Make lifetime). Raised to this, never lowered.
export const PLAN_DEVICES = { monthly: 2, yearly: 3, lifetime: 5 };

// Devices a code is bound to: [{ id, no, at }]. "no" is the device number shown
// in admin and added to file names (…_cam2.png) when a code allows several
// devices. Older records only have a single deviceId.
export function devicesOf(rec) {
  if (Array.isArray(rec.devices)) return rec.devices;
  return rec.deviceId ? [{ id: rec.deviceId, no: 1, at: rec.redeemedAt || null }] : [];
}
export function maxDevicesOf(rec) {
  const n = Math.floor(Number(rec.maxDevices) || 1);
  return Math.max(1, Math.min(MAX_DEVICES, n));
}
// Numbers only ever go up, so a replaced device never reuses an old number
// (its photos already in Drive keep a unique name).
// What kind of device it is, for the renter's device list ("iPad", "Windows computer"…).
export const DEVICE_KINDS = ['iPad', 'iPhone', 'Android tablet', 'Android phone', 'Mac', 'Windows computer', 'Chromebook', 'Linux computer'];
// The Windows / Mac offline app takes a slot as "Windows app" / "Mac app" (set by /api/license, never by a hint).
export function deviceKindOf(hint, ua) {
  if (DEVICE_KINDS.includes(hint)) return hint;
  const u = String(ua || '');
  if (/iPad/.test(u)) return 'iPad';
  if (/iPhone/.test(u)) return 'iPhone';
  if (/Android/.test(u)) return /Mobile/.test(u) ? 'Android phone' : 'Android tablet';
  if (/CrOS/.test(u)) return 'Chromebook';
  if (/Windows/.test(u)) return 'Windows computer';
  if (/Macintosh/.test(u)) return 'Mac';
  if (/Linux/.test(u)) return 'Linux computer';
  return null;
}
export function cleanDeviceLabel(v) {
  return String(v || '').replace(/[<>"\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
}
export function addDevice(rec, id, now, kind, label) {
  const list = devicesOf(rec).slice();
  const used = list.reduce((m, d) => Math.max(m, d.no || 0), 0);
  const no = Math.max(rec.nextDeviceNo || 1, used + 1);
  const dev = kind ? { id, no, at: now, kind } : { id, no, at: now };
  const cleanLbl = cleanDeviceLabel(label);
  if (cleanLbl) dev.label = cleanLbl;
  list.push(dev);
  rec.devices = list;
  rec.nextDeviceNo = no + 1;
  rec.deviceId = list[0].id; // kept for older code paths / display
  return no;
}
export function setDevices(rec, list) {
  rec.devices = list;
  rec.deviceId = list.length ? list[0].id : null;
}

// ---------- device slot swaps (Lifetime Access Agreement s.3) ----------
// A renter may free up to SWAP_LIMIT device slots per calendar month (Manila time).
// Only codes bought under the agreement (rec.agreement) are limited; older codes and
// Admin actions are never counted. rec.freed holds the timestamps of recent swaps.
export const SWAP_LIMIT = 3;
export const SWAP_MSG = 'You have freed ' + SWAP_LIMIT + ' devices this month (the monthly limit). If a device was lost, stolen or broken, message us and we will free it for you.';
const MANILA_OFFSET = 8 * 3600000;
export const swapsLimited = (rec) => !!(rec && rec.lifetime && rec.agreement);
function monthStart(now) {
  const d = new Date(now + MANILA_OFFSET);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - MANILA_OFFSET;
}
export function swapsThisMonth(rec, now) {
  const from = monthStart(now);
  return (rec.freed || []).filter((t) => t >= from).length;
}
export const swapBlocked = (rec, now) => swapsLimited(rec) && swapsThisMonth(rec, now) >= SWAP_LIMIT;
// ---------- shutdown mode (Lifetime Access Agreement s.6) ----------
// When photobooth4u ends the service, every Lifetime code gets the Offline App and its licences stop
// asking to check in: chk and hard are set to FINAL_EXP, so a laptop or tablet that checks in once
// (or is given an offline activation key) keeps working with no photobooth4u servers.
export const FINAL_EXP = Date.UTC(2100, 0, 1);
export async function getShutdown() { return (await meta().get('shutdown', { type: 'json' })) || { on: false }; }
export async function setShutdown(on, now) {
  const v = on ? { on: true, at: now } : { on: false, endedAt: now };
  await meta().setJSON('shutdown', v);
  return v;
}

// ---------- disabling a code (Lifetime Access Agreement s.7) ----------
export const REVOKE_REASONS = ['leak', 'sharing', 'abuse', 'security', 'payment', 'other'];
// PayMongo events about payments to photobooth4u itself that functions/subhook.mjs watches (refunds, failures).
export const SUBHOOK_EVENTS = ['payment.refunded', 'payment.refund.updated', 'payment.failed'];
// The Lifetime Access Agreement version new Lifetime buyers accept (checkout, or recorded by Admin for hand-made codes).
export const AGREEMENT_VERSION = '3.3';
// How the setups store names a customer's data (shared by setup.mjs and the Replace code action).
export const setupKeyFor = (scope) => 'k' + createHash('sha256').update(scope).digest('hex').slice(0, 40);

// ---------- email lock (Lifetime Access Agreement s.3 and s.7) ----------
// The email on a Lifetime code is also its "Forgot your code?" address, so changing it can quietly hand
// the code to someone else. Once a Lifetime code has an email, the renter can never change or clear it
// (the first email can still be added if the code has none). Only Admin can change it: fixing a typo, or
// "Transfer code" after a business sale. rec.emailHistory keeps every change.
export const EMAIL_LOCKED_MSG = 'The email on a Lifetime code can’t be changed here. If it needs fixing, or you sold your business, please message us.';
export const emailLocked = (rec) => !!(rec && rec.lifetime && rec.email);
export function emailsOf(rec) {
  if (!rec) return [];
  const list = [];
  const seen = new Set();
  const add = (v) => {
    const e = String(v || '').trim().toLowerCase();
    if (e && !seen.has(e)) { seen.add(e); list.push(e); }
  };
  add(rec.email);
  if (Array.isArray(rec.emails)) rec.emails.forEach(add);
  return list;
}
export function setEmails(rec, list) {
  const clean = [];
  const seen = new Set();
  for (const raw of (Array.isArray(list) ? list : [list])) {
    const e = String(raw || '').trim().toLowerCase();
    if (e && !seen.has(e)) { seen.add(e); clean.push(e); }
  }
  rec.email = clean[0] || null;
  if (clean.length > 1) rec.emails = clean;
  else delete rec.emails;
  return clean;
}
export function parseEmailEntries(raw) {
  const chunks = Array.isArray(raw)
    ? raw.map((x) => (x && typeof x === 'object' ? (x.name ? `${x.name} <${x.email || ''}>` : String(x.email || '')) : String(x == null ? '' : x)))
    : String(raw || '').split(/[\r\n,;]+/);
  const entries = [];
  const byEmail = new Map();
  const push = (emailRaw, nameRaw) => {
    const email = String(emailRaw || '').trim().toLowerCase();
    if (!email) return null;
    if (!EMAIL_RE.test(email)) return emailRaw;
    const name = String(nameRaw || '').replace(/[<>"'\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (byEmail.has(email)) {
      const existing = byEmail.get(email);
      if (!existing.name && name) existing.name = name;
    } else {
      const item = { email, name };
      byEmail.set(email, item);
      entries.push(item);
    }
    return null;
  };
  for (const rawChunk of chunks) {
    const c = String(rawChunk || '').trim();
    if (!c) continue;
    const angle = /^(.+?)\s*<([^<>]+)>$/.exec(c);
    if (angle) {
      const bad = push(angle[2], angle[1].replace(/^["']|["']$/g, ''));
      if (bad) return { ok: false, error: 'That email address doesn\u2019t look right: ' + bad, invalid: bad };
      continue;
    }
    if (/\s/.test(c)) {
      const parts = c.split(/\s+/).filter(Boolean);
      if (parts.length > 1 && parts.every((p) => p.includes('@'))) {
        for (const p of parts) {
          const bad = push(p, '');
          if (bad) return { ok: false, error: 'That email address doesn\u2019t look right: ' + bad, invalid: bad };
        }
        continue;
      }
      if (parts.length > 1 && parts[parts.length - 1].includes('@') && !parts.slice(0, -1).some((p) => p.includes('@'))) {
        const bad = push(parts[parts.length - 1], parts.slice(0, -1).join(' '));
        if (bad) return { ok: false, error: 'That email address doesn\u2019t look right: ' + bad, invalid: bad };
        continue;
      }
    }
    const bad = push(c, '');
    if (bad) return { ok: false, error: 'That email address doesn\u2019t look right: ' + bad, invalid: bad };
  }
  return { ok: true, entries };
}
export function logEmailChange(rec, to, now, by) {
  const fromList = emailsOf(rec);
  const from = fromList.length > 1 ? fromList.join(', ') : (fromList[0] || null);
  const toList = Array.isArray(to) ? to.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean) : (to ? [String(to).trim().toLowerCase()] : []);
  const next = toList.length > 1 ? toList.join(', ') : (toList[0] || null);
  if ((from || '') === (next || '')) return;
  const first = !from && !(rec.emailHistory || []).length;   // setting the first email is not a "change"
  rec.emailHistory = [...(rec.emailHistory || []), { from, to: next, at: now, by: first ? 'first' : by }].slice(-20);
}

export function logSwap(rec, now) {
  if (!swapsLimited(rec)) return;
  rec.freed = [...(rec.freed || []).filter((t) => t >= now - 65 * 86400000), now];
}

// ---------- alert to the owner when a Lifetime renter frees a device slot ----------
// Sends an email to ALERT_EMAIL (a Netlify environment variable; nothing is sent when it is not set).
// It only tells you: it never blocks the renter, suspends the code or changes anything.
//   how: 'removed' (My Events), 'deactivated' (Offline App) or 'replaced' (unused 7+ days, taken over by a new device)
const FREED_HOW = {
  removed: 'removed it on My Events',
  deactivated: 'deactivated it in the Offline App',
  replaced: 'had it replaced automatically (it was unused for 7+ days and a new device entered the code)'
};
// Emails the owner (ALERT_EMAIL). Returns false, never throws, when it is not set or the mail relay fails.
export async function notifyOwner(subject, text) {
  const to = String(process.env.ALERT_EMAIL || '').trim();
  if (!to) return false;
  try {
    // Never let a slow mail relay hold up a renter's request for long.
    await Promise.race([
      sendMail({ to, subject, text, html: '' }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('alert mail timed out')), 7000))
    ]);
    return true;
  } catch (e) {
    console.error('owner alert mail', e.message);
    return false;
  }
}
export async function alertDeviceFreed(rec, dev, how, now) {
  if (!String(process.env.ALERT_EMAIL || '').trim() || !rec || !rec.lifetime || rec.kind === 'bonus') return false;
  try {
    const when = (t) => (t ? new Date(t).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }) : 'never');
    const used = swapsThisMonth(rec, now);
    const text = [
      'A Lifetime renter freed a device slot.',
      '',
      'Renter: ' + (rec.label || rec.folderName || '(no name)'),
      'Code: ' + (rec.code || displayCode(rec.key)),
      'Renter email: ' + (rec.email || '(none)'),
      '',
      'They ' + (FREED_HOW[how] || how) + '.',
      'Device ' + ((dev && dev.no) || '?') + ': ' + ((dev && (dev.kind || (dev.app && dev.app.name))) || 'unknown type') + (dev && dev.app && dev.app.name ? ' (' + dev.app.name + ')' : ''),
      'Added: ' + when(dev && dev.at) + ' · last seen: ' + when(dev && (dev.seen || (dev.app && dev.app.seen))),
      '',
      'Devices now in use: ' + devicesOf(rec).length + ' of ' + maxDevicesOf(rec),
      'Slots freed this month: ' + used + ' of ' + SWAP_LIMIT + (swapsLimited(rec) ? '' : ' (this older code has no monthly limit)'),
      'Time: ' + when(now),
      '',
      'Nothing was suspended or blocked. Open Admin to look at this code if you want to.'
    ].join('\n');
    return await notifyOwner('Device freed on Lifetime code ' + (rec.code || '') + ' (' + (rec.label || rec.folderName || 'renter') + ')', text);
  } catch (e) {
    console.error('device alert mail', e.message);
    return false;
  }
}

// ---------- event folders (for the /lifetime customer page) ----------
// The booth reports every Drive folder it uses, so customers can find their
// event links again later from any device. Stored per code:
// { events: [{ folderKey, name, folderUrl, bonus, firstAt, lastAt, sessions }] }
export const eventsStore = () => getStore({ name: 'events', consistency: 'strong' });
// Saved booth setups (layout, backdrop, event name, fonts, filters, ...), one
// per booking — and per event name for lifetime codes.
export const setupsStore = () => getStore({ name: 'setups', consistency: 'strong' });
export const EVENT_KEEP_DAYS = 7;   // must match EVENT_DAYS in apps-script/cleanup.gs
export const BONUS_KEEP_DAYS = 1;   // must match BONUS_DAYS
export const MAX_EVENTS = 300;
// The Drive upload relay (apps-script/upload.gs). Same URL as DRIVE_SCRIPT_URL in protected/booth.html.
export const DRIVE_SCRIPT_URL = process.env.DRIVE_SCRIPT_URL || 'https://script.google.com/macros/s/AKfycbxv0WfF9rxFY9QlseCoSjrA7vePwHE-Uc8QTURZYyN6yIzcTj4SIlktEWT6Xnaw6Pv9OA/exec';
export const isDriveUrl = (u) => typeof u === 'string' && u.length < 300 && /^https:\/\/drive\.google\.com\/[A-Za-z0-9_\-\/?=&.%]+$/.test(u);

// ---------- signed Drive upload tickets ----------
// The Apps Script that writes to Google Drive only accepts uploads carrying a
// ticket signed with UPLOAD_SECRET (the same value is saved in the script's
// Script Properties). The ticket names the ONE folder (and optional subfolder)
// this booth may use, so nobody can point the script at another folder.
function uploadSecret() {
  const s = process.env.UPLOAD_SECRET;
  if (!s || s.length < 16) throw new Error('UPLOAD_SECRET env var is missing or too short (use 32+ random characters).');
  return s;
}
export function signTicket(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + createHmac('sha256', uploadSecret()).update(body).digest('base64url');
}
export const TICKET_MS = 12 * 3600000;

// ---------- email (sent by the Apps Script relay with MailApp, from the photobooth4u Google account) ----------
export const EMAIL_RE = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[A-Za-z]{2,24}$/;
// lowPriority (guest emails): the relay refuses it once the account's daily quota is down to its reserve (MAIL_RESERVE in
// apps-script/upload.gs), so licence and account emails still go out. The flag is inside the signed ticket.
export async function sendMail({ to, subject, text, html, lowPriority = false }) {
  if (!EMAIL_RE.test(String(to || ''))) throw new Error('Bad email address');
  const t = { m: 'mail', to: String(to), s: String(subject).slice(0, 150), b: String(text).slice(0, 5000), h: String(html || '').slice(0, 20000), exp: Date.now() + 2 * 60000, n: randomBytes(4).toString('hex') };
  if (lowPriority) t.lo = 1;
  const ticket = signTicket(t);
  const r = await fetch(DRIVE_SCRIPT_URL, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ mail: ticket }), redirect: 'follow', signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(j.error || 'The email could not be sent (update the Apps Script relay?)');
  return true;
}
// ---------- delete one event's photos early (Lifetime Access Agreement s.4) ----------
// Asks the Apps Script relay to move an event's Drive folder to the Trash (what the 7-day cleanup does).
// Needs the relay version with the "trash" ticket; an older relay answers with an upload error.
export const driveFolderId = (url) => ((/\/folders\/([A-Za-z0-9_-]{10,80})/.exec(String(url || '')) || [])[1]) || null;
export async function trashDriveFolder(folderUrl) {
  const id = driveFolderId(folderUrl);
  if (!id) throw new Error('That event has no Drive folder link.');
  const ticket = signTicket({ m: 'trash', id, exp: Date.now() + 2 * 60000 });
  const r = await fetch(DRIVE_SCRIPT_URL, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ trash: ticket }), redirect: 'follow', signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(/ticket|Upload not allowed/i.test(j.error || '') ? 'The Google Apps Script relay needs the newest apps-script/upload.gs (Deploy → New version) before photos can be deleted.' : (j.error || 'Drive could not delete the folder.'));
  return { already: !!j.already };
}

const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const PLAN_NAME_ALT = '(?:Monthly|Yearly|Lifetime)\\s+(?:Offline\\s+—\\s+(?:Single Device|Multi-Device)|Online Only|Online \\+ Offline Combo\\s+—\\s+(?:Single Device|Multi-Device)|Online \\+ Offline|Online|Offline \\(Laptop \\+ Android\\)|Offline)|Event Pass \\(Per Event\\)';
const PLAN_NAME_SUFFIX_RE = new RegExp('\\s*·\\s*(?:' + PLAN_NAME_ALT + ')$', 'i');
const PLAN_NAME_PREFIX_RE = new RegExp('^(?:' + PLAN_NAME_ALT + ')\\s*·\\s*PB-', 'i');
function cleanCustomerName(r) {
  const code = (r && r.code) || '';
  let raw = (r && r.label && r.label !== code) ? r.label : ((r && r.startName) || '');
  if (!raw || raw === code || PLAN_NAME_PREFIX_RE.test(raw)) return '';
  return raw.replace(PLAN_NAME_SUFFIX_RE, '').trim();
}
function fmtEmailDate(ms) {
  try {
    return new Date(ms).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric', timeZone: process.env.BOOTH_TZ || 'Asia/Manila' });
  } catch { return new Date(ms).toISOString().slice(0, 10); }
}
function codeFacts(rec) {
  // A guestbook-only code has no photos, so its email lists no photo features and no printer or photo guides.
  const guestbookOnly = isGuestbookOnly(rec);
  const r = !guestbookOnly ? rec : {
    ...rec, print: null, gifOpt: false, retakeOpt: false, payOpt: false, rushOpt: false, printStationOpt: false, arrangePrintOpt: false, typesOpt: false,
    extras: { vintage: false, roving: false, flipbook: false, video: true, spin360: false }
  };
  const code = (r && r.code) || (r && r.key ? displayCode(r.key) : '');
  const lifetime = !!(r && r.lifetime);
  const days = (r && r.days) || 1;
  const devices = maxDevicesOf(r || {});
  const offlineOpt = !!(r && (r.offlineOpt || r.offlineOnly || r.appMode === 'offline' || r.appMode === 'both'));
  const offlineOnly = !!(r && r.offlineOnly);
  const online = !offlineOnly;
  const traditional = !r || r.traditional !== false;
  const android = offlineOnly && !traditional;
  const print = !!(r && r.print && r.print.enabled);
  const sizesCount = (r && r.print && Array.isArray(r.print.sizes)) ? r.print.sizes.length : (print ? 1 : 0);
  const gif = !r || r.gifOpt !== false;
  const retake = !!(r && r.retakeOpt);
  const lock = !!(r && r.lockOpt);
  const pay = !!(r && r.payOpt);
  const rush = !!(r && r.rushOpt);
  const printStation = !!(r && r.printStationOpt);
  const arrangePrint = !!(r && r.arrangePrintOpt);
  const types = !!(r && r.typesOpt);
  const ex = extrasOf(r);
  const appBoth = (r && r.appMode === 'both') || (online && offlineOpt);
  const modeLabel = appBoth
    ? 'Online + Offline Combo'
    : offlineOnly
      ? (traditional ? 'Offline App' : 'Offline (Android Tablet App)')
      : (traditional ? 'Online Only' : 'Online (Tablet)');
  const daysSpan = days === 365 ? '365 days (1 year)' : days === 30 ? '30 days (1 month)' : days === 1 ? '1 day' : (days + ' days');
  const validity = lifetime
    ? 'Lifetime (never expires)'
    : (r && r.status === 'active' && r.expiresAt)
      ? 'Valid until ' + fmtEmailDate(r.expiresAt)
      : (r && r.startsAt)
        ? daysSpan + ' starting ' + fmtWhen(r.startsAt)
        : daysSpan + ' from first use';
  const features = [guestbookOnly ? 'Video guestbook only' : traditional ? 'Laptop + guest screen' : 'Tablet booth'];
  if (retake) features.push('Retake');
  if (lock) features.push('Lock booth');
  if (gif) features.push('GIF mode');
  if (pay) features.push(online ? 'Guest payments' : 'Guest vouchers');
  if (ex.vintage) features.push('Vintage looks');
  if (ex.roving) features.push('Photographer desk');
  if (ex.flipbook) features.push('Flipbook');
  if (ex.video && !guestbookOnly) features.push('Video guestbook');
  if (ex.spin360) features.push('360 video desk');
  if (types) features.push('Card & certificate booths');
  if (rush) features.push('Rush ID station');
  if (printStation) features.push('Print Station');
  if (arrangePrint) features.push('Arrange & Print');
  if (print) features.push('Printing' + (sizesCount > 1 ? ' (' + sizesCount + ' paper sizes' + (lifetime ? ' + custom' : '') + ')' : ''));
  return { code, name: cleanCustomerName(r), lifetime, days, devices, offlineOpt, offlineOnly, online, traditional, android, print, sizesCount, rush, printStation, types, ex, guestbookOnly, modeLabel, validity, features };
}
// "Your photobooth4u credentials & setup guides" email; recs = the booking(s) registered to that address.
export function codeEmail(recs, origin, opts = {}) {
  const site = String(origin || 'https://photobooth4u.netlify.app').replace(/\/+$/, '');
  const list = (Array.isArray(recs) ? recs : [recs]).filter(Boolean);
  const facts = list.map(codeFacts);
  const first = facts[0] || {};
  const name = String(opts.recipientName || first.name || '').trim();

  const anyOnline = facts.some((f) => f.online);
  const anyOffline = facts.some((f) => f.offlineOpt);
  const anyPrint = facts.some((f) => f.print);
  const anyLifetime = facts.some((f) => f.lifetime);
  const anyExtras = facts.some((f) => f.ex.vintage || f.ex.roving || f.ex.flipbook);
  const anyRoving = facts.some((f) => f.ex.roving);
  const anySpin = facts.some((f) => f.ex.spin360);
  const anyTypes = facts.some((f) => f.types);
  const anyPrintStation = facts.some((f) => f.printStation);
  const anyRush = facts.some((f) => f.rush);

  // Tailored guides matching the enabled features (same links & PDFs as Customer Handout).
  const guides = [];
  const addGuide = (label, path, desc) => {
    const url = site + path;
    if (!guides.some((g) => g.url === url)) guides.push({ label, url, desc });
  };
  if (anyOnline) {
    addGuide('Laptop Setup Guide (PDF)', '/lifetime/photobooth4u-setup-guide.pdf', 'Camera, lighting, gallery & printing');
    addGuide('Tablet Guide (PDF)', '/lifetime/photobooth4u-tablet-guide.pdf', 'iPad & Android tablet setup');
  }
  if (anyOffline) {
    addGuide('Offline App Guide (PDF)', '/lifetime/photobooth4u-offline-app-guide.pdf', 'Windows, Mac & Android install, activation & offline Wi-Fi sharing');
    addGuide('Offline QR Sharing Guide', '/how-to-offline-qr/', 'Guest phone downloads over Wi-Fi with no internet');
  }
  if (anyPrint) {
    addGuide('Photo Printer Guide (PDF)', '/lifetime/photobooth4u-hiti-printing-guide.pdf', 'HiTi, DNP & Canon Selphy setup');
    addGuide('Which Printers Work', '/printers/', 'DNP, HiTi, Citizen, Mitsubishi, Sinfonia, Selphy, Epson & thermal');
    addGuide('DNP Printer Guide', '/how-to-print-dnp/', 'RX1HS, DS620, DS40 with 2x6 strip auto-cut');
    addGuide('Citizen Printer Guide', '/how-to-print-citizen/', 'CX-02, CX-02W, CY-02, CZ-01');
    addGuide('Thermal Printer Guide', '/how-to-print-thermal/', '80 / 58 mm receipt printers');
  }
  if (facts.some((f) => f.guestbookOnly)) addGuide('Video Guestbook Guide', '/how-to-video-guestbook/', 'Set-up, video quality, sound & running it at the event');
  if (anyExtras) addGuide('Booth Extras Guide', '/how-to-extras/', 'Vintage looks, photographer desk, print preview & flipbook');
  if (anyRoving) addGuide('Roving DSLR Guide (PDF)', '/lifetime/photobooth4u-roving-dslr-guide.pdf', 'Send camera shots straight to booth, print & QR');
  if (anySpin) addGuide('360 Video Guide', '/how-to-360/', 'Record, edit & share 360 videos');
  if (anyTypes) addGuide('Card & Certificate Guide (PDF)', '/lifetime/photobooth4u-card-certificate-guide.pdf', 'Trading card & certificate booth modes');
  if (anyPrintStation) addGuide('Offline Print Station Guide', '/how-to-print-station/', 'Print from iPad / Android over Wi-Fi');
  if (anyRush) addGuide('Rush ID & Photo Print Station', '/rush', 'Open /rush with your access code');
  addGuide('Camera Compatibility Guide', '/cameras/', 'Canon, Nikon, Sony, Fujifilm & webcams');
  if (anyLifetime) {
    addGuide('Lifetime Access Agreement', '/agreement/', 'Terms & device-swap policy');
    addGuide('Lifetime FAQ', '/faq/', 'Common questions answered');
  }

  // Quick setup steps for single-code welcome emails.
  const steps = [];
  if (facts.length === 1) {
    const f = first;
    if (f.online) steps.push('Open the booth at ' + site + '/?code=' + encodeURIComponent(f.code) + ' (or tap "Enter code" and paste your Access Code).');
    if (f.offlineOpt) steps.push(f.android ? 'Download and open the Android APK from ' + site + '/downloads/ and enter your Access Code.' : 'Download the Windows / Mac app at ' + site + '/app/#' + encodeURIComponent(f.code) + ' and enter your Access Code to activate.');
    steps.push('Connect your camera in Setup -> Camera (webcam works right away; plug in a DSLR / mirrorless via USB in the Laptop App or Print Helper).');
    steps.push('Customize your frame, layout & theme in Setup -> Design.' + (f.lifetime ? ' Enter an event name each time so every event gets its own folder.' : ''));
    if (f.print) steps.push('Pick a paper size in the Print panel' + (f.lifetime ? ' (or add a custom size)' : '') + ' and follow the printer guide below.');
  }

  const textBlocks = facts.map((f, i) => {
    const rec = list[i];
    const regEmails = emailsOf(rec);
    const lines = [
      (f.name ? f.name + ' (' + f.modeLabel + ')' : f.modeLabel),
      'Access Code: ' + f.code,
      'Valid: ' + f.validity + ' | Devices: ' + (f.devices === 1 ? '1 device' : 'up to ' + f.devices + ' devices'),
      'Includes: ' + f.features.join(', ')
    ];
    if (opts.recipientEmail) lines.push('Registered email: ' + opts.recipientEmail);
    else if (regEmails.length > 1) lines.push('Registered emails: ' + regEmails.join(', '));
    if (f.online) {
      lines.push('Launch Booth: ' + site + '/?code=' + encodeURIComponent(f.code));
    }
    lines.push('My Account (manage/remove devices & events): ' + site + '/myaccount/' + encodeURIComponent(f.code));
    if (f.offlineOpt) {
      lines.push('Laptop App Downloads (Win/Mac): ' + site + '/app/#' + encodeURIComponent(f.code));
      lines.push('Android App & Print Helper: ' + site + '/downloads/');
    }
    return lines.join('\n');
  });

  const text = 'Hi' + (name ? ' ' + name : '') + ',\n\n' +
    'Here ' + (facts.length > 1 ? 'are your photobooth4u access codes and tailored setup guides' : 'are your photobooth4u credentials and setup guides') + ':\n\n' +
    textBlocks.join('\n\n---\n\n') +
    (steps.length ? '\n\nQuick Setup:\n' + steps.map((s, i) => (i + 1) + '. ' + s).join('\n') : '') +
    '\n\nSetup & Feature Guides:\n' + guides.map((g) => '- ' + g.label + ': ' + g.url).join('\n') +
    '\n\nKeep your access code private. If you didn\u2019t ask for this email, you can ignore it.\n\nphotobooth4u';

  const cardHtml = facts.map((f, i) => {
    const rec = list[i];
    const regEmails = emailsOf(rec);
    const actions = [];
    if (f.online) {
      actions.push('<a href="' + site + '/?code=' + encodeURIComponent(f.code) + '" style="color:#c93d27;font-weight:bold">Launch Booth</a>');
    }
    actions.push('<a href="' + site + '/myaccount/' + encodeURIComponent(f.code) + '" style="color:#c93d27;font-weight:bold">My Account &amp; Devices</a>');
    if (f.offlineOpt) {
      actions.push('<a href="' + site + '/app/#' + encodeURIComponent(f.code) + '" style="color:#c93d27;font-weight:bold">Laptop App (Win/Mac)</a>');
      actions.push('<a href="' + site + '/downloads/" style="color:#c93d27;font-weight:bold">Android App &amp; Downloads</a>');
    }
    const emailLine = opts.recipientEmail
      ? '<div style="font-size:12px;color:#6b666c;margin-top:4px">Registered email: <b>' + escHtml(opts.recipientEmail) + '</b></div>'
      : (regEmails.length > 1 ? '<div style="font-size:12px;color:#6b666c;margin-top:4px">Shared across ' + regEmails.length + ' emails</div>' : '');
    return '<div style="margin:10px 0;padding:14px 16px;background:#f5f1ea;border:1px solid #e4dccf;border-radius:10px">' +
      (f.name ? '<div style="font-weight:bold;font-size:15px;margin-bottom:4px">' + escHtml(f.name) + '</div>' : '') +
      '<div style="font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:.6px;color:#c93d27">Access Code</div>' +
      '<div style="font-family:monospace;font-size:21px;font-weight:bold;letter-spacing:1px;margin:2px 0 6px">' + escHtml(f.code) + '</div>' +
      '<div style="font-size:13px;color:#1c1a1e"><b>' + escHtml(f.modeLabel) + '</b> &middot; ' + escHtml(f.validity) + ' &middot; ' + (f.devices === 1 ? '<b>1</b> device' : 'up to <b>' + f.devices + '</b> devices') + '</div>' +
      '<div style="font-size:12px;color:#6b666c;margin-top:4px">Includes: ' + escHtml(f.features.join(', ')) + '</div>' +
      emailLine +
      '<div style="margin-top:8px;font-size:13px">' + actions.join(' &nbsp;&middot;&nbsp; ') + '</div>' +
      '</div>';
  }).join('');

  const stepsHtml = steps.length
    ? '<p style="font-weight:bold;margin:16px 0 6px">Quick Setup</p><ol style="margin:0 0 14px;padding-left:20px">' +
      steps.map((s) => '<li style="margin-bottom:4px">' + escHtml(s) + '</li>').join('') + '</ol>'
    : '';

  const guidesHtml = '<p style="font-weight:bold;margin:16px 0 6px">Your Guides &amp; Links</p><ul style="margin:0 0 14px;padding-left:18px">' +
    guides.map((g) => '<li style="margin-bottom:4px"><a href="' + escHtml(g.url) + '" style="color:#c93d27;font-weight:bold">' + escHtml(g.label) + '</a>' + (g.desc ? ' <span style="color:#6b666c;font-size:13px">&mdash; ' + escHtml(g.desc) + '</span>' : '') + '</li>').join('') +
    '</ul>';

  const html = '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.55;color:#1c1a1e;max-width:560px">' +
    '<p style="font-size:20px;font-weight:bold;margin:0 0 12px">photobooth<span style="background:#c93d27;color:#fff;border-radius:4px;padding:0 4px;font-size:12px;vertical-align:top">4u</span></p>' +
    '<p>Hi' + (name ? ' ' + escHtml(name) : '') + ',</p>' +
    '<p>Here ' + (facts.length > 1 ? 'are your photobooth4u access codes and tailored setup guides' : 'are your photobooth4u credentials and setup guides') + ':</p>' +
    cardHtml + stepsHtml + guidesHtml +
    '<p style="font-size:12px;color:#6b666c">Keep your access code private. Message us anytime if you need help.</p></div>';

  const subject = facts.length === 1 && first.name
    ? ('Your photobooth4u credentials & guides — ' + first.name).slice(0, 140)
    : 'Your photobooth4u credentials & setup guides';
  return { subject, text, html };
}

// "Thank you, your account is upgraded" email, sent by Admin when a code goes monthly / yearly / lifetime.
// plan: 'monthly' | 'yearly' | 'lifetime'. Same code, so it only confirms the new term and what stays the same.
export function upgradeEmail(rec, plan, origin) {
  const site = String(origin || 'https://photobooth4u.netlify.app').replace(/\/+$/, '');
  const name = rec.label || '';
  const life = plan === 'lifetime';
  const label = life ? 'Lifetime' : plan === 'yearly' ? 'Yearly' : 'Monthly';
  const endsOn = !life && rec.status === 'active' && rec.expiresAt
    ? new Date(rec.expiresAt).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Manila' }) : '';
  const term = life ? 'It never expires.' : endsOn ? 'It is valid until ' + endsOn + '.' : 'It is valid for ' + (rec.days || (plan === 'yearly' ? 365 : 30)) + ' days from first use.';
  const isSingle = !!(rec.upgrade && rec.upgrade.tier === 'single');
  const devs = isSingle ? Math.max(1, Math.floor(Number(rec.maxDevices) || 1)) : Math.max(PLAN_DEVICES[plan] || 1, Math.floor(Number(rec.maxDevices) || 1));   // what the code really allows (never less than the plan)
  const planText = devs === 1 ? label + ' (Single Device)' : label;
  const devLine = devs === 1
    ? 'Your ' + label + ' (Single Device) plan covers 1 device.'
    : 'Your ' + label + ' plan can be used on up to ' + devs + ' devices at once.';
  const stays = 'Your code stays the same, and your saved setup, frames and photos are unchanged.';
  const offline = rec.offlineOpt ? 'Offline app: connect the laptop or tablet to the internet once (or reopen the app while online) so it picks up the new dates, then it works with no internet again.' : '';
  const lifeNote = life ? 'The booth now asks for an event name, so each event gets its own folder. A laptop with the offline app should go online every few weeks to renew its licence.' : '';
  const links = rec.offlineOnly
    ? [['Download the apps', site + '/downloads/'], ['My Account & Devices', site + '/myaccount/' + encodeURIComponent(rec.code)]]
    : [['Open the booth', site + '/?code=' + encodeURIComponent(rec.code)], ['My Account & Devices', site + '/myaccount/' + encodeURIComponent(rec.code)]];
  if (life) links.push(['Lifetime Access Agreement', site + '/agreement/'], ['Lifetime FAQ', site + '/faq/']);
  const text = 'Hi' + (name ? ' ' + name : '') + ',\n\nThank you for availing photobooth4u! Your account is upgraded to ' + planText + '. ' + term +
    '\n\nAccess code: ' + rec.code + '\n' + devLine + '\n' + stays + (offline ? '\n' + offline : '') + (lifeNote ? '\n' + lifeNote : '') +
    '\n\n' + links.map((l) => l[0] + ': ' + l[1]).join('\n') + '\n\nMessage us anytime if you need help.\n\nphotobooth4u';
  const html = '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1c1a1e;max-width:520px">' +
    '<p style="font-size:20px;font-weight:bold;margin:0 0 12px">photobooth<span style="background:#c93d27;color:#fff;border-radius:4px;padding:0 4px;font-size:12px;vertical-align:top">4u</span></p>' +
    '<p>Hi' + (name ? ' ' + escHtml(name) : '') + ',</p>' +
    '<p>Thank you for availing photobooth4u! Your account is upgraded to <b>' + escHtml(planText) + '</b>. ' + escHtml(term) + '</p>' +
    '<p style="margin:8px 0;padding:12px 14px;background:#f5f1ea;border-radius:10px">Access code<br><b style="font-size:20px;letter-spacing:1px">' + escHtml(rec.code) + '</b></p>' +
    '<p><b>' + escHtml(devLine) + '</b></p><p>' + escHtml(stays) + '</p>' + (offline ? '<p>' + escHtml(offline) + '</p>' : '') + (lifeNote ? '<p>' + escHtml(lifeNote) + '</p>' : '') +
    '<p>' + links.map((l) => '<a href="' + escHtml(l[1]) + '" style="color:#c93d27;font-weight:bold">' + escHtml(l[0]) + '</a>').join(' &nbsp;·&nbsp; ') + '</p>' +
    '<p style="font-size:13px;color:#6b666c">Message us anytime if you need help.</p></div>';
  return { subject: 'Your photobooth4u account is upgraded to ' + label, text, html };
}

// Same rule as the booth: letters, numbers, spaces and basic punctuation only,
// and no long unbroken runs (so a Drive folder ID can't sneak through).
export function cleanEventName(v) {
  return String(v || '').replace(/[^\p{L}\p{N} '\u2019&().,!_-]/gu, '').replace(/[\p{L}\p{N}_.-]{20,}/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60);
}

// A device not seen for this long can be replaced by a new device entering
// the code (e.g. Safari cleared the iPad's saved data after a week unused).
export const STALE_DEVICE_DAYS = 7;

// ---------- admin index ----------
// One small summary per code in a single blob, so Admin can search, filter,
// sort and page through thousands of customers with ONE read instead of
// opening every record. Every write to a license goes through putLicense()
// (or delLicense()) which keeps the index in step. If it is ever missing or
// out of date, Admin -> "Rebuild index" (or the first list) rebuilds it.
const INDEX_KEY = 'index-v1';
// Extras every package includes: vintage looks, photographer desk, flipbook, video guestbook.
// Missing = on for classic extras; spin360 is OFF by default and only enabled explicitly in Admin (or add-on).
export const EXTRA_KEYS = ['vintage', 'roving', 'flipbook', 'video', 'spin360'];
export function normExtras(x) {
  const o = {};
  for (const k of EXTRA_KEYS) o[k] = k === 'spin360' ? !!(x && x[k] === true) : !(x && x[k] === false);
  return o;
}
// "Video guestbook only" (a special activation, set per code in Admin): the booth opens as a video guestbook and no photo session
// can start. The code's own extras stay saved on the record, so switching it off brings everything back; while it is on, the
// guestbook is always on and the tools that are another way into photos or 360 videos (photographer desk, 360) are off.
export const isGuestbookOnly = (rec) => !!(rec && rec.guestbookOnly === true);
export const extrasOf = (rec) => {
  const o = normExtras(rec && rec.extras);
  return isGuestbookOnly(rec) ? { ...o, video: true, roving: false, spin360: false } : o;
};
export function trialOsOf(rec) {
  if (!rec) return null;
  const raw = String(rec.trialOs || '').trim().toLowerCase();
  if (raw === 'win' || raw === 'mac' || raw === 'android' || raw === 'ios') return raw;
  const devs = devicesOf(rec);
  for (const d of devs) {
    const os = String((d && d.app && d.app.os) || '').trim().toLowerCase();
    if (os === 'win' || os === 'mac' || os === 'android' || os === 'ios') return os;
  }
  const mid = String(rec.trialMid || '').trim().toUpperCase();
  if (mid.startsWith('AND-')) return 'android';
  if (mid.startsWith('IOS-')) return 'ios';
  if (mid.startsWith('MAC-')) return 'mac';
  if (mid.startsWith('WIN-') || mid.startsWith('M-') || mid.startsWith('L-')) return 'win';
  return null;
}
export function summaryOf(rec) {
  const emails = emailsOf(rec);
  return {
    key: rec.key, code: rec.code, label: rec.label || '', folderName: rec.folderName || '', email: emails[0] || '',
    ...(emails.length > 1 ? { emails } : {}),
    kind: rec.kind || 'rental', parent: rec.parent || null, bonusKey: rec.bonusKey || null,
    lifetime: !!rec.lifetime, days: rec.days || 0, minutes: rec.minutes || null, startsAt: rec.startsAt || null,
    status: rec.status, redeemedAt: rec.redeemedAt || null, expiresAt: rec.expiresAt || null,
    maxDevices: rec.maxDevices || 1, devicesUsed: devicesOf(rec).length, traditional: rec.traditional !== false, gifOpt: !!rec.gifOpt, rushOpt: !!rec.rushOpt, retakeOpt: !!rec.retakeOpt, typesOpt: !!rec.typesOpt, debugOpt: !!rec.debugOpt, payOpt: !!rec.payOpt, offlineOpt: !!rec.offlineOpt, offlineOnly: !!rec.offlineOnly, appMode: rec.appMode || null, ipadOpt: !!rec.ipadOpt, printStationOpt: !!rec.printStationOpt, arrangePrintOpt: !!rec.arrangePrintOpt, guestbookOnly: isGuestbookOnly(rec), appsUsed: devicesOf(rec).filter((d) => d.app).length, lockOpt: !!rec.lockOpt, pinResetAt: rec.pinResetAt || 0, extras: extrasOf(rec), orientation: (rec.orientation && rec.orientation !== 'landscape') ? rec.orientation : 'either',
    print: !!(rec.print && rec.print.enabled), createdAt: rec.createdAt || 0, defaultTheme: rec.defaultTheme || null, startFrame: rec.startFrame || null, startLogo: rec.startLogo || null, startName: rec.startName || null, startCardOnly: !!rec.startCardOnly,
    revokeReason: rec.revokeReason || null, replacedBy: rec.replacedBy || null, replacedFrom: rec.replacedFrom || null, transferredAt: rec.transferredAt || null,
    selfTrial: !!rec.selfTrial, trialMid: rec.trialMid || null, trialOs: rec.selfTrial ? trialOsOf(rec) : null,
    agreement: rec.agreement ? rec.agreement.version : null, agreementAt: rec.agreement ? rec.agreement.acceptedAt || null : null,
    paymentReview: rec.paymentReview ? { reason: rec.paymentReview.reason, at: rec.paymentReview.at } : null
  };
}
export async function rebuildIndex() {
  const store = licenses();
  const { blobs } = await store.list();
  const rows = {};
  for (let i = 0; i < blobs.length; i += 50) {
    const part = await Promise.all(blobs.slice(i, i + 50).map((b) => store.get(b.key, { type: 'json' })));
    part.forEach((r) => { if (r && r.key) rows[r.key] = summaryOf(r); });
  }
  const ix = { rows, builtAt: Date.now() };
  await meta().setJSON(INDEX_KEY, ix);
  return ix;
}
export async function readIndex() {
  return (await meta().get(INDEX_KEY, { type: 'json' })) || rebuildIndex();
}
async function indexPut(rec) {
  const ix = await meta().get(INDEX_KEY, { type: 'json' });
  if (!ix) return;                       // will be rebuilt on the next Admin list
  ix.rows[rec.key] = summaryOf(rec);
  await meta().setJSON(INDEX_KEY, ix);
}
async function indexDel(key) {
  const ix = await meta().get(INDEX_KEY, { type: 'json' });
  if (!ix || !ix.rows[key]) return;
  delete ix.rows[key];
  await meta().setJSON(INDEX_KEY, ix);
}
export async function putLicense(store, key, rec) {
  await store.setJSON(key, rec);
  await indexPut(rec);
}
export async function delLicense(store, key) {
  await store.delete(key);
  await indexDel(key);
}

// When an unused code's booking window ends (null = no fixed window yet).
// Scheduled codes run from their opening time for `days` days, no matter
// when the renter first types the code in.
export function windowEnd(rec) {
  if (!rec) return null;
  if (rec.expiresAt) return rec.expiresAt;
  if (rec.lifetime) return null;
  if (rec.kind !== 'bonus' && rec.startsAt) return rec.startsAt + rec.days * DAY;
  return null;
}

// Strong consistency so a code can't be redeemed twice by two quick requests.
export const licenses = () => getStore({ name: 'licenses', consistency: 'strong' });
export const meta = () => getStore({ name: 'meta', consistency: 'strong' });

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  });

export const safe = (fn) => async (req, ctx) => {
  try {
    return await fn(req, ctx);
  } catch (e) {
    console.error(e);
    return json({ error: 'Server error: ' + e.message }, 500);
  }
};

// ---------- signed tokens (HMAC-SHA256) ----------
function secret() {
  const s = process.env.TOKEN_SECRET;
  if (!s || s.length < 16) throw new Error('TOKEN_SECRET env var is missing or too short (use 32+ random characters).');
  return s;
}
export const hmac = (body) => createHmac('sha256', secret()).update(body).digest('base64url');

export function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + hmac(body);
}

export function verifyToken(token) {
  if (typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(hmac(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    return null;
  }
}

export const sha = (s) => createHash('sha256').update(String(s)).digest();

// ---------- rental codes ----------
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L
export function newCode() {
  let s = 'PB';
  for (let i = 0; i < 12; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}
// Short random suffix so every trial session gets its own Drive folder,
// even when several people are trialling it at the same time.
export function shortId() {
  let s = '';
  for (let i = 0; i < 6; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}
export const displayCode = (key) => key.replace(/^(PB)(.{4})(.{4})(.{4})$/, '$1-$2-$3-$4');
export const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ---------- printing ----------
// Paper sizes the admin can allow per rental. Keys are stored in license data;
// the booth has its own table with the physical dimensions.
// 'selphy' / 'selphycard': Canon SELPHY postcard (100 x 148 mm) and card (54 x 86 mm) paper, borderless.
// 'receipt80' / 'receipt58': thermal receipt rolls (the Receipt layouts; length follows the picture).
export const PAPER_SIZES = ['2x6', '2.5x7.5', '3.5x5', '4x6', 'selphy', 'selphycard', '5x7', '6x8', '8x10', 'A6', 'A5', 'A4', 'Letter', 'receipt80', 'receipt58'];
export const ALL_TEST_PRINT_SIZES = [...PAPER_SIZES, '4x12in', '8x24in'];
// Custom sizes are stored as "<width>x<height><unit>", e.g. "4x4in" or "100x148mm".
const CUSTOM_RE = /^(\d{1,3}(?:\.\d{1,2})?)x(\d{1,3}(?:\.\d{1,2})?)(in|mm)$/;
export function customPaperOk(key) {
  const m = CUSTOM_RE.exec(String(key));
  if (!m) return false;
  const [lo, hi] = m[3] === 'in' ? [1, 30] : [25, 760];
  const w = Number(m[1]), h = Number(m[2]);
  return w >= lo && w <= hi && h >= lo && h <= hi;
}
// Cleans whatever was stored/sent into { enabled, sizes }: built-in sizes in a
// fixed order, then up to 6 valid custom sizes. Printing counts as on only when
// at least one size is allowed. Older codes have no print data -> printing off.
// Print limits (0 = no limit): eventLimit = sheets for the whole event
// (counted on the server, see /api/prints), sessionLimit = sheets per guest
// session (counted in the booth).
export const PRINT_EVENT_MAX = 100000;
export const PRINT_SESSION_MAX = 50;
const limitNum = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
export function normPrint(enabled, sizes, limits) {
  const given = Array.isArray(sizes) ? sizes.map(String) : [];
  const custom = [...new Set(given.filter((s) => !PAPER_SIZES.includes(s) && customPaperOk(s)))].slice(0, 6);
  const list = PAPER_SIZES.filter((s) => given.includes(s)).concat(custom);
  const lim = limits || {};
  return {
    enabled: !!enabled && list.length > 0, sizes: list,
    eventLimit: limitNum(lim.eventLimit, PRINT_EVENT_MAX),
    sessionLimit: limitNum(lim.sessionLimit, PRINT_SESSION_MAX)
  };
}

// ---------- print counts + laptop print station ----------
// prints:    one counter per event { used, updatedAt } (see printScope)
// printjobs: pages an iPad sends to the laptop "print station" page
export const printsStore = () => getStore({ name: 'prints', consistency: 'strong' });
export const printJobsStore = () => getStore({ name: 'printjobs', consistency: 'strong' });
// Printer diagnostics sent by the Android app (see functions/printerdiag.mjs): one document per printer model.
export const printerDiagStore = () => getStore({ name: 'printerdiag', consistency: 'strong' });
// Camera diagnostics sent by the booth when a USB camera's photo fails (see functions/camdiag.mjs): one document per camera model.
export const camDiagStore = () => getStore({ name: 'camdiag', consistency: 'strong' });
// Live iPad/tablet hang diagnostic sessions (see functions/ipaddiag.mjs & public/ipad-debug/).
export const ipadDiagStore = () => getStore({ name: 'ipaddiag', consistency: 'strong' });
// AI support chat sessions and client-uploaded concern photos (see functions/support.mjs & lib/support.mjs).
// Recorded voice lines for the video guestbook (see lib/guestbook-voice.mjs).
export const guestbookVoiceStore = () => getStore({ name: 'guestbookvoice', consistency: 'strong' });
export const supportStore = () => getStore({ name: 'support', consistency: 'strong' });
// Guests asking for a print from the online gallery (see functions/printreq.mjs): one document per gallery folder.
export const printReqStore = () => getStore({ name: 'printreq', consistency: 'strong' });
// The gallery asks this when it lists a folder, to know whether to show the "Ask for a print" button.
export async function printReqOn(folder) {
  try {
    if (!/^[A-Za-z0-9_-]{10,80}$/.test(String(folder || ''))) return false;
    const d = await printReqStore().get('f:' + folder, { type: 'json' });
    return !!(d && d.on && d.exp > Date.now());
  } catch { return false; }
}
export const clientIp = (req) => String(req.headers.get('x-nf-client-connection-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0] || 'unknown').trim();
// A guest asks for a print of one photo (used by the gallery page and by a guest's own photo page).
// Returns { status, body }. Limited per phone, one request per photo, and the list is capped.
const PRQ_MAX_PENDING = 200, PRQ_RATE_N = 8, PRQ_RATE_MS = 10 * 60000;
export async function printReqGuest(folder, file, ip) {
  const ID = /^[A-Za-z0-9_-]{10,80}$/;
  if (!ID.test(folder) || !ID.test(file)) return { status: 400, body: { error: 'Bad request' } };
  const now = Date.now(), s = printReqStore();
  const d = await s.get('f:' + folder, { type: 'json' });
  if (!d || !d.on || d.exp <= now) return { status: 403, body: { error: 'off' } };
  if (d.done && d.done[file]) return { status: 200, body: { ok: true, done: true } };
  if (d.reqs.some((r) => r.file === file)) return { status: 200, body: { ok: true, waiting: true } };
  if (d.reqs.length >= PRQ_MAX_PENDING) return { status: 429, body: { error: 'busy' } };
  const who = hmac('pr|' + ip).slice(0, 14);
  d.hits = d.hits || {};
  const recent = (d.hits[who] || []).filter((t) => now - t < PRQ_RATE_MS);
  if (recent.length >= PRQ_RATE_N) return { status: 429, body: { error: 'rate' } };
  recent.push(now); d.hits[who] = recent;
  for (const k of Object.keys(d.hits)) if (!d.hits[k].some((t) => now - t < PRQ_RATE_MS)) delete d.hits[k];
  d.reqs.push({ id: hmac('id|' + file + '|' + now).slice(0, 12), file, t: now });
  await s.setJSON('f:' + folder, d);
  return { status: 200, body: { ok: true, waiting: true } };
}
// What guests may see after scanning their QR (set by the booth, see functions/guestview.mjs):
//   'all'  everyone's photos (the default, and what an event with no setting does)
//   'mine' their own photos first, with a button for everyone's
//   'only' their own photos and nothing else
export const guestViewStore = () => getStore({ name: 'guestview', consistency: 'strong' });
export async function guestViewMode(folder) {
  try {
    if (!/^[A-Za-z0-9_-]{10,80}$/.test(String(folder || ''))) return 'all';
    const d = await guestViewStore().get('f:' + folder, { type: 'json' });
    return d && d.exp > Date.now() && (d.mode === 'mine' || d.mode === 'only') ? d.mode : 'all';
  } catch { return 'all'; }
}
// The booth's own key to an event gallery that is set to "only their own".
export const opKeyOf = (folder) => hmac('opview|' + folder).slice(0, 22);
// Which counter a booth adds to: the booking (its fixed event), one per event
// name for lifetime codes, and the trial's own throwaway folder for trials.
// A bonus code counts on its own (it's for testing before the event).
export function printScope(lic, p, eventName) {
  if (lic.type === 'trial') return 'trial|' + String(lic.folderKey || p.d || '').slice(0, 80);
  if (lic.folderPrefix) return p.k + '|' + (cleanEventName(eventName || '').toLowerCase() || '_');
  return p.k;
}
// The booking that owns a code's print jobs (a bonus code prints with its booking).
export const jobOwner = (rec) => (rec && rec.kind === 'bonus' && rec.parent ? rec.parent : rec.key);

// ---------- settings ----------
export async function getSettings() {
  const saved = await meta().get('settings', { type: 'json' });
  // Netlify environment variables conventionally use TRIAL_PASSWORD. Accept
  // the lowercase spelling too, and let an explicitly configured environment
  // value override an older Admin/Blobs value (especially for local dev).
  const envTrialPassword = String(process.env.TRIAL_PASSWORD || process.env.trial_password || '').trim();
  const settings = {
    trialEnabled: true,
    trialPassword: 'TRIAL',
    trialMinutes: 15,
    trialFolderPrefix: 'Trial test shots',
    trialPrintEnabled: true,
    trialPrintSizes: ['2x6', '4x6', 'receipt80', 'receipt58'],
    trialPrintEventLimit: 0,
    trialPrintSessionLimit: 0,
    trialTraditional: false,
    trialGifOpt: true,
    trialRetakeOpt: false,
    trialTypesOpt: false,
    trialArrangePrintOpt: false,
    trialLockOpt: false,
    qrTarget: 'gallery',
    galleryQr: true,        // "open on your phone" QR on the gallery page
    trialWatermark: true,   // photobooth4u logo on trial photos
    ...(saved || {}),
    ...(envTrialPassword ? { trialPassword: envTrialPassword } : {})
  };
  delete settings.trialGif; // Ignore legacy settings after removing GIF support.
  return settings;
}

// ---------- brute-force throttle (per IP) ----------
export async function throttle(kind, ip, limit = 8, windowMs = 15 * 60000) {
  const key = 'fail-' + kind + '-' + String(ip || 'unknown').replace(/[^a-zA-Z0-9.-]/g, '_');
  let rec = await meta().get(key, { type: 'json' });
  if (!rec || Date.now() - rec.start > windowMs) rec = { count: 0, start: Date.now() };
  return { blocked: rec.count >= limit, rec, key };
}
export async function recordFail(t) {
  t.rec.count++;
  await meta().setJSON(t.key, t.rec);
}
export async function clearFail(t) {
  if (t.rec.count) await meta().delete(t.key);
}

// The tablet model and app version a booth page reports through its user agent:
// "... PB4uAndroid/1.2.74 (Xiaomi Pad 5 - Xiaomi 21051182G)" from the Android app
// (older apps send only "PB4uAndroid"; the WebView part still names the model),
// "... PB4uIOS/1.1.82" from the iPad app. app is '' for a plain browser.
export function uaDeviceInfo(ua) {
  const u = String(ua || '');
  const clean = (v, n) => String(v || '').replace(/[<>"\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
  let app = '', ver = '', model = '', m;
  if ((m = /PB4uAndroid(?:\/([\d.]+))?(?: \(([^)]*)\))?/.exec(u))) { app = 'android'; ver = m[1] || ''; model = m[2] || ''; }
  else if ((m = /PB4uIOS(?:\/([\d.]+))?/.exec(u))) { app = 'ios'; ver = m[1] || ''; }
  if (!model && (m = /Android [\d.]+; ([^;)]+?)(?: Build\/|;|\))/.exec(u)) && m[1] !== 'K') model = m[1];
  return { app, ver: clean(ver, 20), model: clean(model, 60) };
}

// ---------- license check used by /api/app and /api/verify ----------
export async function checkLicense(token, deviceId, ua) {
  const p = verifyToken(token);
  if (!p || (p.t !== 'rental' && p.t !== 'trial' && p.t !== 'admin-preview')) return { valid: false, reason: 'invalid' };
  const now = Date.now();

  if (p.t === 'admin-preview') {
    const rec = await licenses().get(p.k, { type: 'json' });
    if (!rec) return { valid: false, reason: 'invalid' };
    const settings = await getSettings();
    return {
      valid: true,
      type: 'rental',
      exp: Date.now() + 2 * 3600000,
      token,
      folderKey: (rec.folderName || rec.label || '').trim() || null,
      folderPrefix: ((rec.folderName || rec.label || rec.code || '').trim() || null),
      label: String(rec.label || '').trim() || null,
      lifetime: !!rec.lifetime,
      deviceNo: 1,
      defaultTheme: rec.defaultTheme || null,
      multiDevice: true,
      print: normPrint(rec.print && rec.print.enabled, rec.print && rec.print.sizes, rec.print),
      traditional: rec.traditional !== false,
      gifOpt: !!rec.gifOpt,
      rushOpt: !!rec.rushOpt && !isGuestbookOnly(rec),
      printStationOpt: !!rec.printStationOpt,
      arrangePrintOpt: !!rec.arrangePrintOpt,
      guestbookOnly: isGuestbookOnly(rec),
      extras: extrasOf(rec),
      retakeOpt: !!rec.retakeOpt,
      typesOpt: !!rec.typesOpt,
      payOpt: !!rec.payOpt,
      lockOpt: !!rec.lockOpt,
      orientation: (rec.orientation && rec.orientation !== 'landscape') ? rec.orientation : 'either',
      pinResetAt: rec.pinResetAt || 0,
      startFrame: rec.startFrame || null,
      startLogo: rec.startLogo || null,
      startName: rec.startName || null,
      startCardOnly: !!rec.startCardOnly,
      startDeco: rec.startDeco || null,
      startPalette: rec.startPalette || null,
      isAdminPreview: true
    };
  }

  if (p.t === 'trial') {
    if (p.exp <= now) return { valid: false, reason: 'trial-ended' };
    const s = await getSettings();
    if (!s.trialEnabled) return { valid: false, reason: 'trial-disabled' };
    return { valid: true, type: 'trial', exp: p.exp, token, folderKey: p.f || null, print: normPrint(s.trialPrintEnabled, s.trialPrintSizes, { eventLimit: s.trialPrintEventLimit, sessionLimit: s.trialPrintSessionLimit }), traditional: !!s.trialTraditional, gifOpt: s.trialGifOpt !== false, retakeOpt: !!s.trialRetakeOpt, typesOpt: !!s.trialTypesOpt, arrangePrintOpt: !!s.trialArrangePrintOpt, payOpt: true, lockOpt: !!s.trialLockOpt, extras: normExtras(null), pinResetAt: 0 };
  }

  const rec = await licenses().get(p.k, { type: 'json' });
  if (!rec || rec.status === 'revoked') return { valid: false, reason: 'revoked' };
  if (rec.status !== 'active') return { valid: false, reason: 'invalid' };
  if (rec.offlineOnly) return { valid: false, reason: 'offline-only' };
  const me = devicesOf(rec).find((d) => d.id === p.d);
  if (!me) return { valid: false, reason: 'device-removed' };
  // Remember when each device was last used (at most every 6 hours), and which tablet
  // model / app version it is (saved at once when that changes, e.g. after an app update).
  let save = now - (me.seen || me.at || 0) > 6 * 3600000;
  if (ua) {
    const info = uaDeviceInfo(ua);
    if (info.model && me.model !== info.model) { me.model = info.model; save = true; }
    if ((me.webApp || '') !== info.app) { if (info.app) me.webApp = info.app; else delete me.webApp; save = true; }
    if ((me.webAppVer || '') !== info.ver) { if (info.ver) me.webAppVer = info.ver; else delete me.webAppVer; save = true; }
  }
  if (save) {
    me.seen = now;
    setDevices(rec, devicesOf(rec).map((d) => (d.id === me.id ? me : d)));
    await licenses().setJSON(p.k, rec);
  }
  const bonus = rec.kind === 'bonus';
  if (rec.expiresAt <= now) return { valid: false, reason: bonus ? 'bonus-ended' : 'expired' };
  // Expiry always comes from the server record, so an admin "extend" applies instantly.
  const exp = rec.expiresAt;
  const fresh = exp === p.exp ? token : sign({ t: 'rental', k: p.k, d: p.d, exp });
  return {
    valid: true, type: 'rental', exp, token: fresh,
    // Lifetime: no fixed folder; the booth asks for an event name and uses
    // "<folderPrefix> · <event name>".
    folderKey: rec.lifetime ? null : ((rec.folderName || rec.label || '').trim() || null),
    folderPrefix: rec.lifetime ? ((rec.folderName || rec.label || rec.code || '').trim() || null) : null,
    // The name shown on My Events. A rename there changes this, never the folder name.
    label: bonus ? null : (String(rec.label || '').trim() || null),
    lifetime: !!rec.lifetime,
    deviceNo: me.no || 1,
    defaultTheme: rec.defaultTheme || null,
    multiDevice: maxDevicesOf(rec) > 1,
    print: normPrint(rec.print && rec.print.enabled, rec.print && rec.print.sizes, rec.print),
    traditional: rec.traditional !== false,
    gifOpt: !!rec.gifOpt, rushOpt: !!rec.rushOpt && !isGuestbookOnly(rec), printStationOpt: !!rec.printStationOpt, arrangePrintOpt: !!rec.arrangePrintOpt,
    guestbookOnly: isGuestbookOnly(rec),
    extras: extrasOf(rec),
    retakeOpt: !!rec.retakeOpt,
    typesOpt: !!rec.typesOpt,
    payOpt: !!rec.payOpt,
    lockOpt: !!rec.lockOpt,
    orientation: (rec.orientation && rec.orientation !== 'landscape') ? rec.orientation : 'either',
    pinResetAt: rec.pinResetAt || 0,
    selfTrial: !!(rec.selfTrial && !rec.lifetime && !rec.upgrade),
    bonus,
    subfolder: bonus ? (rec.subfolder || BONUS_SUBFOLDER) : null,
    filePrefix: bonus ? BONUS_PREFIX : ''
  };
}
