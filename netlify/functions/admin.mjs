import {
  safe, json, licenses, meta, getSettings, sign, verifyToken, sha,
  newCode, displayCode, normCode, throttle, recordFail, clearFail, normPrint, extrasOf, isGuestbookOnly, normExtras, EXTRA_KEYS, DAY, MIN, BONUS_SUBFOLDER,
  LIFETIME_EXP, MAX_DEVICES, maxDevicesOf, devicesOf, setDevices, printsStore
  , putLicense, delLicense, readIndex, rebuildIndex, windowEnd, trialOsOf
} from '../lib/core.mjs';
import { timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import { setupsStore, setupKeyFor } from '../lib/core.mjs';
import { ownerId, eventKeyOf, getAcct, acctPublic, acctKey, payStore, unseal, pm, listJSON, usedMap, batchView, createBatch, batchKey, KEY_RE } from '../lib/pay.mjs';
import { cleanEventName, cleanDeviceLabel, sendMail, codeEmail, upgradeEmail, PLAN_DEVICES, EMAIL_RE, emailsOf, setEmails, parseEmailEntries, logEmailChange, REVOKE_REASONS, eventsStore, getShutdown, setShutdown, trashDriveFolder, isDriveUrl, AGREEMENT_VERSION, SUBHOOK_EVENTS } from '../lib/core.mjs';
import { printerDiagStore, camDiagStore } from '../lib/core.mjs';
import { voiceList, saveLines, recordLine } from '../lib/guestbook-voice.mjs';
import { replaceLifetimeCode } from '../lib/replace.mjs';
import { buildBackup, backupName, runDriveBackup } from '../lib/backup.mjs';
import { licenceFor, activateOn, saveMap, dropMap, licenceReady, MID_RE, DEVICE_MODES, effectiveCodeMode, effectiveDeviceMode, spin360ModeOf, over360Of, setOver360, readTrialDevice, clearTrialDevice } from '../lib/license.mjs';
import { ALL_PLANS, fulfillPlanPayment, getPlanDeliverables } from '../lib/plans.mjs';
import {
  PHOEBE_GREETING,
  getSupportConfig, getVoiceConfig, normalizeSupportModel, normalizeVoiceId, normalizeVoiceModel,
  cleanUrl, cleanLine, cleanText,
  testGeminiConnection, synthesizeElevenLabsSpeech, listElevenLabsVoices,
  listSupportIndex, loadSupportSession, saveSupportSession,
  deleteSupportSession, decorateMessages, countSupportIndex
} from '../lib/support.mjs';

const MAX_BATCH_EMAILS = 30;

// Thank-you email after an upgrade. Never blocks or fails the upgrade: 'sent' | 'noemail' | 'failed'.
async function mailUpgrade(rec, plan, req) {
  const targets = emailsOf(rec);
  if (!targets.length) return 'noemail';
  const origin = process.env.URL || new URL(req.url).origin;
  let sent = 0;
  for (const to of targets) {
    try { await sendMail(Object.assign({ to }, upgradeEmail(rec, plan, origin))); sent++; }
    catch { /* continue to remaining recipients */ }
  }
  return sent ? 'sent' : 'failed';
}

// Send tailored credentials + setup guides emails in small concurrent chunks so one failure never blocks others.
async function sendCredentialsBatch(tasks, origin) {
  const results = new Array(tasks.length);
  for (let i = 0; i < tasks.length; i += 5) {
    const chunk = tasks.slice(i, i + 5);
    await Promise.all(chunk.map(async (t, j) => {
      try {
        const mail = codeEmail([t.rec], origin, { recipientEmail: t.email, recipientName: t.name || '' });
        await sendMail({ to: t.email, ...mail });
        results[i + j] = { email: t.email, code: t.rec.code, name: t.name || '', status: 'sent' };
      } catch (e) {
        results[i + j] = { email: t.email, code: t.rec.code, name: t.name || '', status: 'failed', error: e.message || 'Send failed' };
      }
    }));
  }
  return results;
}

function passwordOk(input) {
  const real = process.env.ADMIN_PASSWORD;
  if (!real) throw new Error('ADMIN_PASSWORD env var is not set in Netlify.');
  return timingSafeEqual(sha(input), sha(real));
}

// Status as Admin shows it (also used for filters and counts).
function statusOf(r, now) {
  if (r.status === 'revoked') return 'revoked';
  if (r.status === 'active') return (!r.lifetime && r.expiresAt && r.expiresAt <= now) ? 'expired' : 'active';
  if (r.kind !== 'bonus' && r.startsAt && !r.lifetime) {
    if (r.startsAt + r.days * DAY <= now) return 'expired';
    if (r.startsAt > now) return 'scheduled';
  }
  return 'unused';
}
const THEME_ID_RE = /^[a-z0-9-]{1,40}$/;
const cleanTheme = (v) => (typeof v === 'string' && THEME_ID_RE.test(v)) ? v : null;
const isTestRow = (r) => !!(r && r.kind !== 'bonus' && /^test/i.test(String(r.label || '').trim()));
const isSelfTrialRow = (r) => !!(r && r.kind !== 'bonus' && r.selfTrial);
const selfTrialGroupOf = (r) => {
  const os = trialOsOf(r);
  if (os === 'win' || os === 'mac') return 'laptop';
  if (os === 'android') return 'android';
  if (os === 'ios') return 'ios';
  return 'other';
};

// Search + filter over the index. Bonus codes are listed inside their booking
// (filter "bonus" lists them on their own).
function queryIndex(ix, b, now) {
  const all = Object.values(ix.rows);
  const q = String(b.q || '').trim().toLowerCase();
  const qCode = normCode(q);
  const match = (r) => !q || (r.label || '').toLowerCase().includes(q) || (r.folderName || '').toLowerCase().includes(q) || emailsOf(r).some((e) => e.includes(q))
    || (qCode.length >= 3 && normCode(r.code).includes(qCode));
  // Searching a bonus code also finds its booking.
  const hitParents = new Set(q ? all.filter((r) => r.kind === 'bonus' && r.parent && match(r)).map((r) => r.parent) : []);
  const rows = all.filter((r) => match(r) || hitParents.has(r.key)).map((r) => Object.assign({}, r, {
    st: statusOf(r, now),
    ...(r.selfTrial ? { trialOs: trialOsOf(r) } : {})
  }));
  const counts = {
    all: 0, active: 0, scheduled: 0, unused: 0, lifetime: 0, expired: 0, revoked: 0, bonus: 0,
    test: 0, test_unused: 0, test_active: 0,
    selftrial: 0, selftrial_laptop: 0, selftrial_android: 0, selftrial_ios: 0
  };
  rows.forEach((r) => {
    if (r.kind === 'bonus') { counts.bonus++; return; }
    counts.all++; counts[r.st]++;
    if (r.lifetime) counts.lifetime++;
    if (isTestRow(r)) {
      counts.test++;
      if (r.st === 'unused') counts.test_unused++;
      if (r.st === 'active') counts.test_active++;
    }
    if (isSelfTrialRow(r)) {
      counts.selftrial++;
      const grp = selfTrialGroupOf(r);
      if (grp === 'laptop') counts.selftrial_laptop++;
      else if (grp === 'android') counts.selftrial_android++;
      else if (grp === 'ios') counts.selftrial_ios++;
    }
  });
  const f = String(b.filter || 'all');
  let list = rows.filter((r) => {
    if (f === 'bonus') return r.kind === 'bonus';
    if (r.kind === 'bonus') return false;
    if (f === 'all') return true;
    if (f === 'lifetime') return r.lifetime;
    if (f === 'test') return isTestRow(r);
    if (f === 'test_unused') return isTestRow(r) && r.st === 'unused';
    if (f === 'test_active') return isTestRow(r) && r.st === 'active';
    if (f === 'selftrial') return isSelfTrialRow(r);
    if (f === 'selftrial_laptop') return isSelfTrialRow(r) && selfTrialGroupOf(r) === 'laptop';
    if (f === 'selftrial_android') return isSelfTrialRow(r) && selfTrialGroupOf(r) === 'android';
    if (f === 'selftrial_ios') return isSelfTrialRow(r) && selfTrialGroupOf(r) === 'ios';
    return r.st === f;
  });
  const sort = String(b.sort || 'newest');
  const by = {
    newest: (a, c) => c.createdAt - a.createdAt,
    oldest: (a, c) => a.createdAt - c.createdAt,
    event: (a, c) => (a.startsAt || a.redeemedAt || 9e15) - (c.startsAt || c.redeemedAt || 9e15),
    ending: (a, c) => ((a.st === 'active' && !a.lifetime) ? a.expiresAt : 9e15) - ((c.st === 'active' && !c.lifetime) ? c.expiresAt : 9e15),
    name: (a, c) => (a.label || a.code).localeCompare(c.label || c.code)
  }[sort] || ((a, c) => c.createdAt - a.createdAt);
  list.sort(by);
  return { list, counts };
}

async function allLicenses() {
  const store = licenses();
  const { blobs } = await store.list();
  const rows = await Promise.all(blobs.map((b) => store.get(b.key, { type: 'json' })));
  return rows.filter(Boolean).sort((a, b) => b.createdAt - a.createdAt);
}

const intIn = (v, min, max) => {
  const n = Math.floor(Number(v));
  return n >= min && n <= max ? n : null;
};

// Opening time sent by the admin page as epoch ms (the page converts the
// date/time picker using the admin's own clock). null/blank = no date.
function readStart(v) {
  if (v === null || v === undefined || v === '') return { ok: true, value: null };
  const n = Math.floor(Number(v));
  const now = Date.now();
  if (!Number.isFinite(n) || n < now - 30 * DAY || n > now + 3 * 365 * DAY) return { ok: false };
  return { ok: true, value: n };
}

async function freshKey(store) {
  let key;
  do { key = newCode(); } while (await store.get(key));
  return key;
}

// The bonus code that belongs to a booking: same folder (its photos go in a
// subfolder), same print / laptop settings, N minutes from first entry.
function bonusRecord(key, parent, minutes) {
  return {
    key, code: displayCode(key), kind: 'bonus', parent: parent.key,
    label: (parent.label || parent.code) + ' · Bonus', folderName: parent.folderName, subfolder: BONUS_SUBFOLDER,
    minutes, days: 0, startsAt: null, print: parent.print, traditional: !!parent.traditional, gifOpt: !!parent.gifOpt, retakeOpt: !!parent.retakeOpt, typesOpt: !!parent.typesOpt, payOpt: !!parent.payOpt, lockOpt: !!parent.lockOpt, ipadOpt: !!parent.ipadOpt, printStationOpt: !!parent.printStationOpt, arrangePrintOpt: !!parent.arrangePrintOpt, guestbookOnly: isGuestbookOnly(parent), defaultTheme: parent.defaultTheme || null,
    status: 'unused', createdAt: Date.now() + 1, redeemedAt: null, expiresAt: null, deviceId: null
  };
}

export default safe(async (req, context) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const b = await req.json().catch(() => null);
  if (!b) return json({ error: 'Bad request' }, 400);

  if (b.action === 'login') {
    const t = await throttle('admin', context.ip, 6);
    if (t.blocked) return json({ error: 'Too many attempts. Try again in a few minutes.' }, 429);
    if (!passwordOk(b.password || '')) {
      await recordFail(t);
      return json({ error: 'Wrong admin password.' }, 401);
    }
    await clearFail(t);
    return json({ token: sign({ t: 'admin', exp: Date.now() + 8 * 3600000 }) });
  }

  const auth = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const p = verifyToken(auth);
  if (!p || p.t !== 'admin' || p.exp <= Date.now()) return json({ error: 'Session expired. Please log in again.' }, 401);

  const store = licenses();
  // Print / laptop-mode changes on a booking also apply to its bonus code.
  const syncBonus = async (rec, patch) => {
    if (!rec.bonusKey) return;
    const bonus = await store.get(rec.bonusKey, { type: 'json' });
    if (bonus) await putLicense(store, rec.bonusKey, { ...bonus, ...patch });
  };
  const getRec = async () => {
    const key = normCode(b.code);
    const rec = key ? await store.get(key, { type: 'json' }) : null;
    return { key, rec };
  };

  switch (b.action) {
    case 'list': {
      // Paged list from the index: { q, filter, sort, page, size }
      const now = Date.now();
      const ix = await readIndex();
      const { list, counts } = queryIndex(ix, b, now);
      const size = Math.min(100, Math.max(5, Number(b.size) || 25));
      const pages = Math.max(1, Math.ceil(list.length / size));
      const page = Math.min(pages, Math.max(1, Number(b.page) || 1));
      const rows = list.slice((page - 1) * size, page * size).map((r) => {
        const bonus = r.bonusKey && ix.rows[r.bonusKey] ? Object.assign({}, ix.rows[r.bonusKey], { st: statusOf(ix.rows[r.bonusKey], now) }) : null;
        return Object.assign(r, { bonus });
      });
      const all = Object.values(ix.rows).filter((r) => r.kind !== 'bonus');
      const stats = {
        total: all.length,
        activeNow: all.filter((r) => statusOf(r, now) === 'active').length,
        upcoming: all.filter((r) => statusOf(r, now) === 'scheduled').length,
        lifetime: all.filter((r) => r.lifetime && r.status !== 'revoked').length,
        next7: all.filter((r) => r.startsAt && r.startsAt > now && r.startsAt < now + 7 * DAY).length
      };
      const rawSettings = await getSettings();
      const pmKey = rawSettings.paymongoSecretKey || process.env.PAYMONGO_SECRET_KEY || '';
      const supCfg = await getSupportConfig(rawSettings);
      const voxCfg = await getVoiceConfig(rawSettings);
      const supIx = await listSupportIndex().catch(() => ({ items: [] }));
      const safeSettings = {
        ...rawSettings,
        paymongoSet: !!pmKey,
        paymongoSource: rawSettings.paymongoSecretKey ? 'admin' : (process.env.PAYMONGO_SECRET_KEY ? 'netlify' : 'none'),
        paymongoMode: pmKey.startsWith('sk_live_') ? 'live' : (pmKey.startsWith('sk_test_') ? 'test' : 'none'),
        paymongoLast4: pmKey.length > 4 ? pmKey.slice(-4) : '',
        geminiSet: supCfg.configured,
        geminiSource: supCfg.source,
        geminiLast4: supCfg.keyLast4,
        supportEnabled: supCfg.enabled,
        supportModel: supCfg.model,
        supportNotifyEmail: supCfg.notifyEmail,
        supportMessengerUrl: supCfg.messengerUrl,
        supportCustomPrompt: supCfg.customPrompt,
        elevenLabsSet: voxCfg.configured,
        elevenLabsSource: voxCfg.source,
        elevenLabsLast4: voxCfg.keyLast4,
        voiceEnabled: voxCfg.enabled,
        elevenLabsVoiceId: voxCfg.voiceId,
        elevenLabsModel: voxCfg.modelId
      };
      delete safeSettings.paymongoSecretKey;
      delete safeSettings.geminiApiKey;
      delete safeSettings.elevenLabsApiKey;
      return json({ rows, counts, stats, supportCounts: countSupportIndex(supIx.items), page, pages, total: list.length, settings: safeSettings, now, indexBuiltAt: ix.builtAt || null });
    }

    case 'get': { // one booking in full (+ its bonus code), for the expanded row
      const { rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const bonus = rec.bonusKey ? await store.get(rec.bonusKey, { type: 'json' }) : null;
      const trialDeviceLocked = rec.trialMid ? !!(await readTrialDevice(rec.trialMid)) : false;
      return json({ rec, bonus, trialDeviceLocked, now: Date.now() });
    }

    case 'export': { // every row matching the current search/filter, for CSV
      const now = Date.now();
      const { list } = queryIndex(await readIndex(), b, now);
      return json({ rows: list.slice(0, 20000), now });
    }

    case 'reindex':
      return json({ ok: true, count: Object.keys((await rebuildIndex()).rows).length });

    case 'upgradeallcodes': { // upgrade all codes: traditional = true, orientation = either
      const { blobs } = await store.list();
      let count = 0;
      for (let i = 0; i < blobs.length; i += 50) {
        const part = await Promise.all(blobs.slice(i, i + 50).map((b) => store.get(b.key, { type: 'json' })));
        for (const rec of part) {
          if (!rec || !rec.key) continue;
          let changed = false;
          if (rec.traditional !== true) { rec.traditional = true; changed = true; }
          if (!rec.orientation || rec.orientation === 'landscape') { rec.orientation = 'either'; changed = true; }
          if (changed) {
            await putLicense(store, rec.key, rec);
            count++;
          }
        }
      }
      await rebuildIndex();
      return json({ ok: true, updated: count });
    }

    case 'bulk': { // disable / restore / delete many codes at once
      const op = b.op;
      if (!['revoke', 'restore', 'delete'].includes(op)) return json({ error: 'Unknown bulk action.' }, 400);
      const codes = (Array.isArray(b.codes) ? b.codes : []).map(normCode).filter(Boolean).slice(0, 200);
      let done = 0;
      for (const key of codes) {
        const rec = await store.get(key, { type: 'json' });
        if (!rec) continue;
        if (op === 'delete') {
          await delLicense(store, key);
          if (rec.bonusKey) await delLicense(store, rec.bonusKey);
        } else {
          if (op === 'restore' && rec.replacedBy) continue;           // a replaced code stays disabled
          rec.status = op === 'revoke' ? 'revoked' : (rec.redeemedAt ? 'active' : 'unused');
          if (op === 'revoke') { rec.revokeReason = rec.revokeReason || 'other'; rec.revokedAt = Date.now(); }
          await putLicense(store, key, rec);
        }
        done++;
      }
      return json({ ok: true, done });
    }

    case 'theme': { // starting theme for a booking (used until the renter saves their own design)
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.defaultTheme = cleanTheme(b.theme);
      await putLicense(store, key, rec);
      if (rec.bonusKey) {
        const bonus = await store.get(rec.bonusKey, { type: 'json' });
        if (bonus) { bonus.defaultTheme = rec.defaultTheme; await putLicense(store, rec.bonusKey, bonus); }
      }
      return json({ ok: true });
    }

    case 'startframe': { // a frame made for one renter: it shows up in their Setup -> Layout -> Your frames (image null removes it)
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      const sstore = setupsStore();
      const own = setupKeyFor('own|' + key);
      const data = b.image === null ? null : String(b.image || '');
      if (data !== null && (data.length > 3500000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(data))) return json({ error: 'That is not a PNG/JPEG, or it is too large.' }, 413);
      const old = rec.startFrame && rec.startFrame.id;
      if (data === null) rec.startFrame = null;
      else {
        const id = 'a' + randomBytes(14).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 18);
        await sstore.set(own + '_a_' + id, data);
        rec.startFrame = { id, name: String(b.name || '').trim().slice(0, 40) || 'Frame' };
      }
      await putLicense(store, key, rec);
      if (old) await sstore.delete(own + '_a_' + old); // renters who already have it keep their own copy
      return json({ ok: true, name: rec.startFrame ? rec.startFrame.name : null });
    }

    case 'startlogo': { // a logo set for one renter: it appears in their Setup -> Extras -> Logo and as the Welcome Card logo
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      const sstore = setupsStore();
      const own = setupKeyFor('own|' + key);
      const data = b.image === null ? null : String(b.image || '');
      if (data !== null && (data.length > 3500000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(data))) return json({ error: 'That is not a PNG/JPEG, or it is too large.' }, 413);
      const old = rec.startLogo && rec.startLogo.id;
      if (data === null) rec.startLogo = null;
      else {
        const id = 'a' + randomBytes(14).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 18);
        await sstore.set(own + '_a_' + id, data);
        rec.startLogo = { id, name: String(b.name || '').trim().slice(0, 40) || 'Logo' };
      }
      await putLicense(store, key, rec);
      if (old) await sstore.delete(own + '_a_' + old);
      return json({ ok: true, name: rec.startLogo ? rec.startLogo.name : null });
    }

    case 'startname': { // pre-customise event/client name; client can still override in Setup
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      const name = String(b.name || '').trim().slice(0, 60);
      rec.startName = name || null;
      rec.adminPresetUpdatedAt = Date.now();
      await putLicense(store, key, rec);
      return json({ ok: true, name: rec.startName, adminPresetUpdatedAt: rec.adminPresetUpdatedAt });
    }

    case 'startcard': { // starting welcome card style: cardOnly true/false, sampleLayout: 'strip'|'grid4'|'solo'|'active'
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      rec.startCardOnly = !!b.cardOnly;
      if (b.sampleLayout) rec.startSampleLayout = String(b.sampleLayout).slice(0, 30);
      rec.adminPresetUpdatedAt = Date.now();
      await putLicense(store, key, rec);
      return json({ ok: true, startCardOnly: rec.startCardOnly, startSampleLayout: rec.startSampleLayout, adminPresetUpdatedAt: rec.adminPresetUpdatedAt });
    }

    case 'startdeco': { // starting welcome decoration style
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      rec.startDeco = b.deco ? String(b.deco).slice(0, 30) : null;
      rec.startDecoLabel = b.label ? String(b.label).slice(0, 30) : null;
      rec.adminPresetUpdatedAt = Date.now();
      await putLicense(store, key, rec);
      return json({ ok: true, startDeco: rec.startDeco, startDecoLabel: rec.startDecoLabel, adminPresetUpdatedAt: rec.adminPresetUpdatedAt });
    }

    case 'startpalette': { // starting welcome color palette
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      rec.startPalette = b.palette ? String(b.palette).slice(0, 30) : null;
      rec.startPaletteLabel = b.label ? String(b.label).slice(0, 30) : null;
      rec.adminPresetUpdatedAt = Date.now();
      await putLicense(store, key, rec);
      return json({ ok: true, startPalette: rec.startPalette, startPaletteLabel: rec.startPaletteLabel, adminPresetUpdatedAt: rec.adminPresetUpdatedAt });
    }

    case 'create': {
      const lifetime = !!b.lifetime;
      const days = lifetime ? (intIn(b.days, 1, 365) || 1) : intIn(b.days, 1, 365);
      const maxDevices = intIn(b.maxDevices || 1, 1, MAX_DEVICES);
      if (!days) return json({ error: 'Days must be between 1 and 365.' }, 400);
      if (!maxDevices) return json({ error: 'Devices must be between 1 and ' + MAX_DEVICES + '.' }, 400);
      const label = String(b.label || '').trim().slice(0, 80);
      const folderName = String(b.folderName || label).trim().slice(0, 80);
      const print = normPrint(b.printEnabled, b.printSizes, { eventLimit: b.printEventLimit, sessionLimit: b.printSessionLimit });
      if (b.printEnabled && !print.enabled) return json({ error: 'Pick at least one paper size, or turn printing off.' }, 400);
      const start = readStart(b.startsAt);
      if (!start.ok) return json({ error: 'Pick a valid opening date.' }, 400);

      const hasMulti = Array.isArray(b.emails) ? b.emails.length > 0 : !!(b.emails !== undefined && String(b.emails).trim());
      const rawEmails = hasMulti ? b.emails : b.email;
      const parsedEmails = parseEmailEntries(rawEmails);
      if (!parsedEmails.ok) return json({ error: parsedEmails.error }, 400);
      const entries = parsedEmails.entries;
      if (entries.length > MAX_BATCH_EMAILS) {
        return json({ error: 'Register up to ' + MAX_BATCH_EMAILS + ' emails at a time.' }, 400);
      }
      const emailMode = b.emailMode === 'shared' ? 'shared' : 'per_email';
      const count = (emailMode === 'per_email' && entries.length > 1)
        ? entries.length
        : intIn(b.count || 1, 1, 20);
      if (!count) return json({ error: 'Count must be between 1 and 20.' }, 400);
      if (emailMode === 'shared' && entries.length > 0 && count > 1) {
        return json({ error: 'Shared-code mode registers all emails on one code. Set How many to 1, or switch to 1 code per email.' }, 400);
      }
      if (emailMode === 'per_email' && entries.length === 1 && count > 1) {
        return json({ error: 'An email can be on one code only. Make one code at a time when adding an email.' }, 400);
      }

      const totalToCreate = (emailMode === 'per_email' && entries.length > 0) ? entries.length : count;
      const multiPerEmail = emailMode === 'per_email' && entries.length > 1;
      const needIndex = (entries.length > 0 && lifetime) || (!b.sameFolderOk && !multiPerEmail);
      const ixRows = needIndex ? Object.values((await readIndex()).rows) : [];

      if (entries.length > 0 && lifetime) {
        const taken = new Set();
        for (const r of ixRows) {
          if (r.lifetime && r.kind !== 'bonus') emailsOf(r).forEach((e) => taken.add(e));
        }
        const dup = entries.find((e) => taken.has(e.email));
        if (dup) {
          return json({ error: dup.email + ' is already on another lifetime code (one email per lifetime code).' }, 409);
        }
      }
      // Drive folders are matched by name, so two bookings with the same
      // folder name would share one folder (and see each other's photos).
      if (!b.sameFolderOk && !multiPerEmail) {
        const singleName = entries.length === 1 ? entries[0].name : '';
        const want = (folderName || label || singleName).toLowerCase();
        const clash = want && ixRows.find((l) => l.kind !== 'bonus' && String(l.folderName || '').trim().toLowerCase() === want);
        if (clash) return json({ error: 'The Drive folder "' + (folderName || label || singleName) + '" is already used by ' + clash.code + '. Both bookings would share one folder.', duplicate: true, code: clash.code }, 409);
      }
      const created = [];
      const rawAppMode = typeof b.appMode === 'string' ? b.appMode.trim().toLowerCase() : '';
      const appMode = DEVICE_MODES.includes(rawAppMode) ? rawAppMode : null;
      const baseFolderInput = String(b.folderName || '').trim().slice(0, 80);
      for (let i = 0; i < totalToCreate; i++) {
        const key = await freshKey(store);
        const code = displayCode(key);
        const entry = (emailMode === 'per_email' && entries.length > 0) ? entries[i] : null;
        let recLabel = label || code;
        let recFolder = folderName || code;
        if (multiPerEmail && entry) {
          recLabel = (label && entry.name)
            ? (label + ' · ' + entry.name).slice(0, 80)
            : entry.name
              ? entry.name.slice(0, 80)
              : label
                ? (label + ' · ' + entry.email.split('@')[0]).slice(0, 80)
                : code;
          const perBaseFolder = baseFolderInput || label;
          recFolder = b.sameFolderOk
            ? (perBaseFolder || entry.name || code).slice(0, 80)
            : (perBaseFolder ? (perBaseFolder + ' · ' + code) : entry.name ? (entry.name + ' · ' + code) : code).slice(0, 80);
        } else if (emailMode === 'per_email' && entries.length === 1) {
          recLabel = label || entries[0].name || code;
          recFolder = folderName || entries[0].name || code;
        }
        // Keep a dedicated Drive folder name. If neither field was supplied,
        // fall back to the code so the renter never has to configure Drive.
        const _allowedOr = ['landscape', 'portrait', 'either'];
        const isCharm = /charm/i.test((b.startName || '') + ' ' + (recLabel || ''));
        const rec = {
          key,
          code,
          kind: 'rental',
          label: recLabel,
          folderName: recFolder,
          days,
          lifetime,
          maxDevices,
          defaultTheme: cleanTheme(b.defaultTheme),
          startName: String(b.startName || '').trim().slice(0, 60) || null,
          startCardOnly: b.startCardOnly !== undefined ? !!b.startCardOnly : true,
          startSampleLayout: b.startSampleLayout ? String(b.startSampleLayout).slice(0, 30) : 'strip',
          startDeco: b.startDeco || (isCharm ? 'ribbon-waves' : 'none'),
          startDecoLabel: b.startDecoLabel || (isCharm ? 'Waves' : 'None'),
          startPalette: b.startPalette || (isCharm ? 'charm-pink' : 'monochrome'),
          startPaletteLabel: b.startPaletteLabel || (isCharm ? 'Charm Blush' : 'Monochrome'),
          startsAt: start.value,
          print,
          traditional: b.traditional !== false,
          gifOpt: b.gifOpt !== false,
          rushOpt: !!b.rushOpt,
          printStationOpt: !!b.printStationOpt,
          arrangePrintOpt: !!b.arrangePrintOpt,
          guestbookOnly: b.guestbookOnly === true,
          extras: normExtras(b.extras),
          retakeOpt: b.retakeOpt !== false,
          typesOpt: !!b.typesOpt,
          lockOpt: b.lockOpt !== false,
          payOpt: b.payOpt !== false,
          offlineOpt: !!(b.offlineOpt || b.offlineOnly || appMode === 'offline' || appMode === 'both'),
          offlineOnly: !!b.offlineOnly,
          appMode: appMode || null,
          orientation: _allowedOr.includes(b.orientation) ? b.orientation : 'either',
          status: 'unused',
          createdAt: Date.now(),
          redeemedAt: null,
          expiresAt: null,
          deviceId: null,
          email: null
        };
        if (emailMode === 'shared' && entries.length > 0) {
          setEmails(rec, entries.map((e) => e.email));
        } else if (entry) {
          setEmails(rec, [entry.email]);
        }
        // A hand-made Lifetime code (for example a Messenger sale): Admin ticks that the buyer replied "I agree".
        if (lifetime && b.agreementAccepted) rec.agreement = { version: AGREEMENT_VERSION, acceptedAt: Date.now(), by: 'admin' };
        await putLicense(store, key, rec);
        created.push(rec);
      }
      if (b.sendEmail && entries.length > 0) {
        const origin = process.env.URL || new URL(req.url).origin;
        const mailTasks = emailMode === 'shared'
          ? entries.map((e) => ({ rec: created[0], email: e.email, name: e.name }))
          : entries.map((e, idx) => ({ rec: created[idx], email: e.email, name: e.name }));
        const emailResults = await sendCredentialsBatch(mailTasks, origin);
        return json({ created, emailResults });
      }
      return json({ created });
    }

    case 'schedule': { // set, change or remove the opening date of a code that hasn't been used yet
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      if (rec.kind === 'bonus') return json({ error: 'Bonus codes have no opening date — change its length instead.' }, 400);
      if (rec.status !== 'unused') return json({ error: 'Only a code that has not been used yet can be rescheduled. Use + Add days instead.' }, 400);
      const start = readStart(b.startsAt);
      if (!start.ok) return json({ error: 'Pick a valid opening date.' }, 400);
      rec.startsAt = start.value;
      await putLicense(store, key, rec);
      return json({ ok: true, startsAt: rec.startsAt });
    }

    case 'addbonus': { // give an existing booking a bonus code
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      if (rec.bonusKey && await store.get(rec.bonusKey)) return json({ error: 'This booking already has a bonus code.' }, 400);
      const minutes = intIn(b.minutes, 5, 1440);
      if (!minutes) return json({ error: 'Bonus length must be 5-1440 minutes.' }, 400);
      const bonus = bonusRecord(await freshKey(store), rec, minutes);
      await putLicense(store, bonus.key, bonus);
      rec.bonusKey = bonus.key;
      await putLicense(store, key, rec);
      return json({ ok: true, created: [bonus] });
    }

    case 'bonusminutes': { // change a bonus code's total length; applies to an open booth within ~5 minutes
      const { key, rec } = await getRec();
      if (!rec || rec.kind !== 'bonus') return json({ error: 'Bonus code not found.' }, 404);
      const minutes = intIn(b.minutes, 5, 1440);
      if (!minutes) return json({ error: 'Bonus length must be 5-1440 minutes.' }, 400);
      rec.minutes = minutes;
      if (rec.redeemedAt) rec.expiresAt = rec.redeemedAt + minutes * MIN;
      await putLicense(store, key, rec);
      return json({ ok: true });
    }

    case 'revoke': {
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.status = 'revoked';
      rec.revokeReason = REVOKE_REASONS.includes(b.reason) ? b.reason : 'other';
      rec.revokedAt = Date.now();
      await putLicense(store, key, rec);
      return json({ ok: true });
    }

    case 'replacecode': { // a leaked code: new code, same events and settings; the old one is disabled
      const { key } = await getRec();
      if (!key) return json({ error: 'Code not found.' }, 404);
      const reason = REVOKE_REASONS.includes(b.reason) ? b.reason : 'leak';
      const r = await replaceLifetimeCode(
        { licenses: store, events: eventsStore(), setups: setupsStore(), putLicense, newKey: freshKey },
        key, reason, Date.now());
      if (r.error) return json({ error: r.error }, r.status || 400);
      return json(r);
    }

    case 'restore': {
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      if (rec.replacedBy) return json({ error: 'This code was replaced by ' + displayCode(rec.replacedBy) + ' and cannot be restored.' }, 400);
      rec.status = rec.redeemedAt ? 'active' : 'unused';
      await putLicense(store, key, rec);
      return json({ ok: true });
    }

    case 'unbind': { // free one device (deviceNo) or all of them, so the code can be entered on another device
      const { key, rec } = await getRec();
      if (!rec || rec.status !== 'active') return json({ error: 'Only an active code can be moved to a new device.' }, 400);
      const no = b.deviceNo == null ? null : Number(b.deviceNo);
      if (b.over360) {                           // a 360 phone that works without a slot (rec.over360): it stops at its next check-in
        if (!over360Of(rec).some((o) => o.lid === b.over360)) return json({ error: 'That phone is not on this code any more.' }, 404);
        await dropMap(b.over360);
        setOver360(rec, over360Of(rec).filter((o) => o.lid !== b.over360));
        await putLicense(store, key, rec);
        return json({ ok: true });
      }
      for (const d of devicesOf(rec)) if (d.app && (no == null || d.no === no)) {   // offline app: cancelled at its next check-in
        await dropMap(d.app.lid);
        if (d.app.spin) await dropMap(d.app.spin.lid);
      }
      if (no == null) { for (const o of over360Of(rec)) await dropMap(o.lid); setOver360(rec, []); }
      setDevices(rec, no == null ? [] : devicesOf(rec).filter((d) => d.no !== no));
      await putLicense(store, key, rec);
      return json({ ok: true });
    }

    case 'resetswaps': { // clear this month's device-swap count (a renter lost or broke a device)
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.freed = [];
      await putLicense(store, key, rec);
      return json({ ok: true });
    }

    case 'resettrialdevice': { // allow a device that already used self-serve TRIAL to start a new trial once
      const { rec } = await getRec();
      const targetMid = String(b.mid || (rec && rec.trialMid) || '').trim().toUpperCase();
      if (!MID_RE.test(targetMid)) return json({ error: 'No valid device ID found on this code.' }, 400);
      await clearTrialDevice(targetMid);
      return json({ ok: true, mid: targetMid });
    }

    case 'devices': { // change how many devices a code may be used on
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const max = intIn(b.maxDevices, 1, MAX_DEVICES);
      if (!max) return json({ error: 'Devices must be between 1 and ' + MAX_DEVICES + '.' }, 400);
      const used = devicesOf(rec).length;
      if (max < used) return json({ error: 'This code is in use on ' + used + ' devices. Remove some first.' }, 400);
      rec.maxDevices = max;
      await putLicense(store, key, rec);
      return json({ ok: true });
    }

    case 'rename': { // rename the account / client label (Drive folder name stays frozen so photos never move)
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      const label = String(b.label || '').replace(/[<>]/g, '').trim().slice(0, 80);
      if (!label) return json({ error: 'Please type a name.' }, 400);
      if (!rec.folderName) rec.folderName = rec.label || rec.code;
      rec.label = label;
      await putLicense(store, key, rec);
      await syncBonus(rec, { label: label + ' · Bonus' });
      return json({ ok: true, label: rec.label });
    }

    case 'makelifetime': { // upgrade a booking to lifetime access (tier: 'single' = 1 dev, default 'multi' = 5 dev)
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      if (rec.lifetime) return json({ error: 'This code is already lifetime.' }, 400);
      const tier = b.tier === 'single' ? 'single' : 'multi';
      const targetDevices = tier === 'single' ? 1 : PLAN_DEVICES.lifetime;
      rec.lifetime = true;
      rec.maxDevices = Math.max(maxDevicesOf(rec), targetDevices);   // multi: up to 5 devices, single: 1 (raised, never lowered)
      if (rec.status === 'active') rec.expiresAt = LIFETIME_EXP;
      rec.upgrade = { plan: 'lifetime', tier, at: Date.now() };   // the Upgrade handout / message read this
      await putLicense(store, key, rec);
      return json({ ok: true, rec, tier, maxDevices: rec.maxDevices, email: await mailUpgrade(rec, 'lifetime', req), to: rec.email || null });
    }

    case 'extend': {
      const add = intIn(b.days, 1, 365);
      if (!add) return json({ error: 'Days must be between 1 and 365.' }, 400);
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      if (rec.kind === 'bonus') return json({ error: 'For a bonus code, change its length in minutes instead.' }, 400);
      if (rec.lifetime) return json({ error: 'Lifetime codes never expire.' }, 400);
      if (rec.status === 'active') {
        const now = Date.now();
        const expired = !rec.expiresAt || rec.expiresAt <= now;
        rec.expiresAt = Math.max(rec.expiresAt || 0, now) + add * DAY;
        rec.days = expired ? add : (rec.days || 0) + add;
      } else if (rec.status === 'unused') rec.days += add;
      else return json({ error: 'Restore this code before extending it.' }, 400);
      await putLicense(store, key, rec);
      return json({ ok: true });
    }

    case 'upgrade': { // a tester / short code goes monthly (+30 days) or yearly (+365 days); tier: 'single' (1 dev) or default 'multi' (2 / 3 dev)
      const plan = b.plan === 'yearly' ? 'yearly' : b.plan === 'monthly' ? 'monthly' : '';
      if (!plan) return json({ error: 'Pick monthly or yearly.' }, 400);
      const tier = b.tier === 'single' ? 'single' : 'multi';
      const add = plan === 'yearly' ? 365 : 30;
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      if (rec.kind === 'bonus') return json({ error: 'A bonus code cannot be upgraded. Upgrade the main booking.' }, 400);
      if (rec.lifetime) return json({ error: 'Lifetime codes never expire.' }, 400);
      if (rec.status === 'active') {
        const now = Date.now();
        const expired = !rec.expiresAt || rec.expiresAt <= now;
        rec.expiresAt = Math.max(rec.expiresAt || 0, now) + add * DAY;
        rec.days = expired ? add : (rec.days || 0) + add;
      } else if (rec.status === 'unused') rec.days += add;
      else return json({ error: 'Restore this code before upgrading it.' }, 400);
      rec.upgrade = { plan, tier, days: add, at: Date.now() };   // the Upgrade handout / message read this
      const targetDevices = tier === 'single' ? 1 : PLAN_DEVICES[plan];
      rec.maxDevices = Math.max(maxDevicesOf(rec), targetDevices);   // multi: monthly 2, yearly 3; single: 1 (raised, never lowered)
      await putLicense(store, key, rec);
      return json({ ok: true, plan, tier, maxDevices: rec.maxDevices, expiresAt: rec.status === 'active' ? rec.expiresAt : null, email: await mailUpgrade(rec, plan, req), to: rec.email || null });
    }

    case 'shorten': { // take days off a code (e.g. a month was set by mistake instead of a few days)
      const sub = intIn(b.days, 1, 365);
      if (!sub) return json({ error: 'Days must be between 1 and 365.' }, 400);
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      if (rec.kind === 'bonus') return json({ error: 'For a bonus code, change its length in minutes instead.' }, 400);
      if (rec.lifetime) return json({ error: 'Lifetime codes never expire.' }, 400);
      if (rec.status === 'active') {
        const next = rec.expiresAt - sub * DAY;
        if (next <= Date.now()) return json({ error: 'That would end the code right now. Remove fewer days, or disable the code instead.' }, 400);
        rec.expiresAt = next;
        rec.days = Math.max(1, (rec.days || 1) - sub);
      } else if (rec.status === 'unused') {
        if (rec.days - sub < 1) return json({ error: 'A code needs at least 1 day. It has ' + rec.days + ' day' + (rec.days === 1 ? '' : 's') + ' now, so remove ' + (rec.days - 1) + ' or fewer.' }, 400);
        rec.days -= sub;
      } else return json({ error: 'Restore this code before changing its days.' }, 400);
      await putLicense(store, key, rec);
      return json({ ok: true });
    }

    case 'print': { // change printing for one code; applies to an active booth within ~5 minutes
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const print = normPrint(b.printEnabled, b.printSizes, { eventLimit: b.printEventLimit, sessionLimit: b.printSessionLimit });
      if (b.printEnabled && !print.enabled) return json({ error: 'Pick at least one paper size, or turn printing off.' }, 400);
      rec.print = print;
      await putLicense(store, key, rec);
      await syncBonus(rec, { print });
      return json({ ok: true, print });
    }

    case 'printusage': { // sheets printed so far: one count per event (lifetime codes have one per event name)
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const ps = printsStore();
      const events = [];
      const one = await ps.get(key, { type: 'json' });
      if (one) events.push({ id: key, name: rec.lifetime ? '(no event name)' : (rec.folderName || rec.label || rec.code), used: one.used || 0, at: one.updatedAt || 0 });
      if (rec.lifetime) {
        const { blobs } = await ps.list({ prefix: key + '|' });
        for (const bl of blobs.slice(0, 200)) {
          const d = await ps.get(bl.key, { type: 'json' });
          if (d) events.push({ id: bl.key, name: d.event || bl.key.slice(key.length + 1), used: d.used || 0, at: d.updatedAt || 0 });
        }
      }
      events.sort((x, y) => (y.at || 0) - (x.at || 0));
      return json({ ok: true, events, total: events.reduce((n, e) => n + e.used, 0), limit: (rec.print && rec.print.eventLimit) || 0 });
    }

    case 'printreset': { // start an event's print count again from 0 (e.g. the renter bought more prints)
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const id = String(b.id || key);
      if (id !== key && !id.startsWith(key + '|')) return json({ error: 'Not this code\'s count.' }, 400);
      await printsStore().delete(id);
      return json({ ok: true });
    }

    case 'lockopt': { // "Lock booth" (guest-only screen with a PIN) for this code
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.lockOpt = !!b.lockOpt;
      await putLicense(store, key, rec);
      await syncBonus(rec, { lockOpt: rec.lockOpt });
      return json({ ok: true, lockOpt: rec.lockOpt });
    }

    case 'ipadopt': { // an iPad may use the laptop app's camera over Wi-Fi (off by default; the laptop app reads it at its next check-in)
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.ipadOpt = !!b.ipadOpt;
      await putLicense(store, key, rec);
      await syncBonus(rec, { ipadOpt: rec.ipadOpt });
      return json({ ok: true, ipadOpt: rec.ipadOpt });
    }

    case 'printstationopt': { // Built-in Offline Print Station panel in Laptop App Tools & Setup menu (off by default)
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.printStationOpt = !!b.printStationOpt;
      await putLicense(store, key, rec);
      await syncBonus(rec, { printStationOpt: rec.printStationOpt });
      return json({ ok: true, printStationOpt: rec.printStationOpt });
    }

    case 'arrangeprintopt': { // Arrange & Print tool in Setup ⋯ & Photo Session Tools (off by default)
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.arrangePrintOpt = !!b.arrangePrintOpt;
      await putLicense(store, key, rec);
      await syncBonus(rec, { arrangePrintOpt: rec.arrangePrintOpt });
      return json({ ok: true, arrangePrintOpt: rec.arrangePrintOpt });
    }

    case 'guestbookonly': { // special activation: this code's booth is a video guestbook only (no photo sessions). Applies within ~5 minutes
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.guestbookOnly = !!b.guestbookOnly;      // rec.extras is left alone, so switching it off brings the same extras back
      await putLicense(store, key, rec);
      await syncBonus(rec, { guestbookOnly: rec.guestbookOnly });
      return json({ ok: true, guestbookOnly: rec.guestbookOnly });
    }

    case 'pinreset': { // forgotten lock PIN: the booth clears it and unlocks within ~5 minutes
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.pinResetAt = Date.now();
      await putLicense(store, key, rec);
      // The code's shared PIN (kept with the setups, per booking / lifetime code) is removed too.
      const owner = rec.kind === 'bonus' && rec.parent ? rec.parent : (rec.key || key);
      const pinId = 'k' + createHash('sha256').update('own|' + owner).digest('hex').slice(0, 40) + '_pin';
      try { await setupsStore().delete(pinId); } catch (e) { /* nothing saved yet */ }
      await syncBonus(rec, { pinResetAt: rec.pinResetAt });
      return json({ ok: true, pinResetAt: rec.pinResetAt });
    }

    case 'retakeopt': { // lets the renter switch retakes on/off per event; an open booth picks it up within ~5 minutes
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.retakeOpt = !!b.retakeOpt;
      await putLicense(store, key, rec);
      await syncBonus(rec, { retakeOpt: rec.retakeOpt });
      return json({ ok: true, retakeOpt: rec.retakeOpt });
    }

    case 'typesopt': { // trading card + certificate booth types (switch at the top of Setup); an open booth picks it up within ~5 minutes
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.typesOpt = !!b.typesOpt;
      await putLicense(store, key, rec);
      await syncBonus(rec, { typesOpt: rec.typesOpt });
      return json({ ok: true, typesOpt: rec.typesOpt });
    }

    case 'debugopt': { // debug tools in the Android app (printer IDs, colour diagnostics); off unless Admin turns it on for this code
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.debugOpt = !!b.debugOpt;
      await putLicense(store, key, rec);
      return json({ ok: true, debugOpt: rec.debugOpt });
    }

    case 'orientationopt': { // Android screen orientation for this code: landscape | portrait | either (renter picks)
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const allowed = ['landscape', 'portrait', 'either'];
      rec.orientation = allowed.includes(b.orientation) ? b.orientation : 'landscape';
      await putLicense(store, key, rec);
      await syncBonus(rec, { orientation: rec.orientation });
      return json({ ok: true, orientation: rec.orientation });
    }

    case 'setemail': { // the renter's email(s) (for "Forgot your code?" and "Email code & guides")
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const rawIn = b.emails !== undefined ? b.emails : b.email;
      const parsed = parseEmailEntries(rawIn);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const nextList = parsed.entries.map((e) => e.email);
      if (nextList.length > MAX_BATCH_EMAILS) return json({ error: 'Up to ' + MAX_BATCH_EMAILS + ' emails per code.' }, 400);
      if (nextList.length && rec.lifetime) {
        const ixRows = Object.values((await readIndex()).rows);
        const clash = nextList.find((em) => ixRows.some((r) => r.lifetime && r.kind !== 'bonus' && r.key !== key && emailsOf(r).includes(em)));
        if (clash) return json({ error: clash + ' is already on another lifetime code (one email per lifetime code).' }, 409);
      }
      logEmailChange(rec, nextList, Date.now(), 'admin');
      setEmails(rec, nextList);
      await putLicense(store, key, rec);
      return json({ ok: true, email: rec.email || '', emails: emailsOf(rec) });
    }

    case 'transfer': { // the renter sold their whole business: move the code to the new owner's email (once)
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      if (!rec.lifetime) return json({ error: 'Only Lifetime codes are transferred.' }, 400);
      const email = String(b.email || '').trim().toLowerCase();
      if (!email || !EMAIL_RE.test(email)) return json({ error: 'Type the new owner’s email address.' }, 400);
      if (rec.transferredAt && !b.override) {
        return json({ error: 'This code was already transferred on ' + new Date(rec.transferredAt).toLocaleDateString('en-PH') + '. A code can be transferred once. Transfer again anyway?', code: 'already-transferred' }, 409);
      }
      if (Object.values((await readIndex()).rows).some((r) => r.lifetime && r.kind !== 'bonus' && r.key !== key && emailsOf(r).includes(email))) {
        return json({ error: 'That email is already on another lifetime code (one email per lifetime code).' }, 409);
      }
      const now = Date.now();
      logEmailChange(rec, email, now, 'admin-transfer');
      setEmails(rec, [email]);
      rec.transferredAt = now;
      await putLicense(store, key, rec);
      return json({ ok: true, email, transferredAt: now });
    }

    case 'sendcode': { // email the code & tailored guides to saved address(es), or retry a batch of targets
      const origin = process.env.URL || new URL(req.url).origin;
      if (Array.isArray(b.targets)) {
        const list = b.targets.slice(0, MAX_BATCH_EMAILS);
        if (!list.length) return json({ error: 'No email targets provided.' }, 400);
        const tasks = [];
        const recCache = new Map();
        for (const t of list) {
          const k = normCode(t && t.code);
          const em = String((t && t.email) || '').trim().toLowerCase();
          if (!k || !EMAIL_RE.test(em)) continue;
          let rec = recCache.get(k);
          if (rec === undefined) {
            rec = await store.get(k, { type: 'json' });
            recCache.set(k, rec || null);
          }
          if (!rec) continue;
          if (!emailsOf(rec).includes(em)) continue;
          tasks.push({ rec, email: em, name: String((t && t.name) || '').trim() });
        }
        if (!tasks.length) return json({ error: 'No matching registered emails found to send.' }, 400);
        const emailResults = await sendCredentialsBatch(tasks, origin);
        const sent = emailResults.filter((x) => x.status === 'sent').map((x) => x.email);
        const failed = emailResults.filter((x) => x.status === 'failed');
        return json({ ok: sent.length > 0, sent, failed, emailResults });
      }
      const { rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const allEmails = emailsOf(rec);
      const singleTo = b.email ? String(b.email).trim().toLowerCase() : '';
      if (singleTo && !EMAIL_RE.test(singleTo)) return json({ error: 'That email address doesn’t look right.' }, 400);
      const toList = singleTo ? [singleTo] : allEmails;
      if (!toList.length) return json({ error: 'Add the renter’s email first.' }, 400);
      const emailResults = await sendCredentialsBatch(toList.map((email) => ({ rec, email, name: '' })), origin);
      const sent = emailResults.filter((x) => x.status === 'sent').map((x) => x.email);
      const failed = emailResults.filter((x) => x.status === 'failed');
      if (!sent.length) return json({ error: 'Couldn’t send: ' + ((failed[0] && failed[0].error) || 'Send failed'), emailResults }, 502);
      return json({ ok: true, to: sent[0], sent, failed, emailResults });
    }

    case 'payopt': { // guest payments add-on (vouchers + the renter's own PayMongo); an open booth picks it up within ~5 minutes
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.payOpt = !!b.payOpt;
      await putLicense(store, key, rec);
      await syncBonus(rec, { payOpt: rec.payOpt });
      return json({ ok: true, payOpt: rec.payOpt });
    }

    case 'offlineopt': { // the Windows / Mac offline app add-on for this code
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      rec.offlineOpt = !!b.offlineOpt;
      if (!rec.offlineOpt) {
        rec.offlineOnly = false;
        if (rec.appMode === 'offline' || rec.appMode === 'both') delete rec.appMode;
      }
      await putLicense(store, key, rec);
      return json({ ok: true, offlineOpt: rec.offlineOpt, keyReady: licenceReady() });
    }

    case 'preview-token': {
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const token = sign({ t: 'admin-preview', k: key, exp: Date.now() + 2 * 3600000 });
      return json({ ok: true, token, previewUrl: '/?preview_token=' + encodeURIComponent(token) });
    }

    case 'offlineonly': { // laptop app only (e.g. Laptop 6-Month Pass): the website booth refuses the code
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      rec.offlineOnly = !!b.offlineOnly;
      if (rec.offlineOnly) rec.offlineOpt = true;
      await putLicense(store, key, rec);
      return json({ ok: true, offlineOnly: rec.offlineOnly, offlineOpt: !!rec.offlineOpt });
    }

    case 'codemode': { // code-wide Online / Offline / Both default (for all devices using Default)
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      const raw = String(b.mode || '').trim().toLowerCase();
      if (b.mode !== null && b.mode !== undefined && b.mode !== '' && !DEVICE_MODES.includes(raw)) {
        return json({ error: 'Mode must be offline, online, or both.' }, 400);
      }
      const next = DEVICE_MODES.includes(raw) ? raw : null;
      if (next) rec.appMode = next;
      else delete rec.appMode;
      if (next === 'offline' || next === 'both') rec.offlineOpt = true;
      await putLicense(store, key, rec);
      return json({
        ok: true,
        appMode: rec.appMode || null,
        effectiveMode: effectiveCodeMode(rec),
        offlineOpt: !!rec.offlineOpt
      });
    }

    case 'devmode': { // per-device Online / Offline / Both override (not tied to the whole code)
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      const no = Math.floor(Number(b.deviceNo) || 0);
      const list = devicesOf(rec);
      const dev = list.find((d) => (d.no || 1) === no);
      if (!dev) return json({ error: 'Device ' + no + ' not found on this code.' }, 404);
      const raw = String(b.mode || '').trim().toLowerCase();
      const next = DEVICE_MODES.includes(raw) ? raw : null;
      const updated = list.map((d) => {
        if ((d.no || 1) !== no) return d;
        const copy = { ...d };
        if (next) copy.mode = next;
        else delete copy.mode;
        return copy;
      });
      setDevices(rec, updated);
      await putLicense(store, key, rec);
      const finalDev = updated.find((d) => (d.no || 1) === no);
      return json({ ok: true, deviceNo: no, mode: finalDev.mode || null, effectiveMode: effectiveDeviceMode(rec, finalDev) });
    }

    case 'devlabel': { // edit a specific device's human-readable label (e.g. "Studio Main Laptop")
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      const no = Math.floor(Number(b.deviceNo) || 0);
      const list = devicesOf(rec);
      const dev = list.find((d) => (d.no || 1) === no);
      if (!dev) return json({ error: 'Device ' + no + ' not found on this code.' }, 404);
      const cleanLbl = cleanDeviceLabel(b.label);
      const updated = list.map((d) => {
        if ((d.no || 1) !== no) return d;
        const copy = { ...d };
        if (cleanLbl) copy.label = cleanLbl;
        else delete copy.label;
        return copy;
      });
      setDevices(rec, updated);
      await putLicense(store, key, rec);
      return json({ ok: true, deviceNo: no, label: cleanLbl });
    }

    case 'offlinekey': { // activate a laptop with no internet: its Machine ID in, a licence key out
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      const sd = await getShutdown();
      if (!rec.offlineOpt && !(sd.on && rec.lifetime)) return json({ error: 'Give this code the offline app first.' }, 400);
      if (rec.status === 'revoked') return json({ error: 'This code is disabled.' }, 400);
      const mid = String(b.mid || '').trim().toUpperCase();
      if (!MID_RE.test(mid)) return json({ error: 'That Machine ID doesn\u2019t look right. Copy it exactly from the app (e.g. M-ABCD-EFGH-JKLM-NPQR).' }, 400);
      const now = Date.now();
      if (rec.status !== 'active') {             // first use starts the code, like the booth does
        if (rec.startsAt && now < rec.startsAt) return json({ error: 'This code only opens on its booked date.' }, 400);
        rec.status = 'active'; rec.redeemedAt = now;
        rec.expiresAt = rec.lifetime ? LIFETIME_EXP : (rec.startsAt ? rec.startsAt + rec.days * DAY : now + rec.days * DAY);
      }
      if (rec.expiresAt <= now) return json({ error: 'This code has expired.' }, 400);
      const r = activateOn(rec, { mid, name: b.name || 'Offline activation', os: b.os || (/^MAC-/.test(mid) ? 'mac' : 'win'), ver: '' }, now);
      if (r.error) return json({ error: r.error }, r.status || 400);
      await putLicense(store, key, rec);
      if (r.isNew) await saveMap(r.dev.app.lid, key, mid);
      return json({ ok: true, licence: licenceFor(key, rec, r.dev, now, sd.on), deviceNo: r.dev.no });
    }

    case 'setagreement': { // the buyer of a hand-made Lifetime code replied "I agree": record it (turns on the swap limit)
      const { key, rec } = await getRec();
      if (!rec || rec.kind === 'bonus') return json({ error: 'Code not found.' }, 404);
      if (!rec.lifetime) return json({ error: 'The Lifetime Access Agreement is only for Lifetime codes.' }, 400);
      rec.agreement = { version: AGREEMENT_VERSION, acceptedAt: Date.now(), by: 'admin' };
      await putLicense(store, key, rec);
      return json({ ok: true, version: AGREEMENT_VERSION });
    }

    case 'clearpaymentflag': { // you looked at a refunded / failed payment flag and it is fine
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      delete rec.paymentReview;
      await putLicense(store, key, rec);
      return json({ ok: true });
    }

    case 'subhookstatus': { // are payment alerts (refunds / failed payments to photobooth4u) set up?
      const h = (await meta().get('subhook', { type: 'json' })) || {};
      return json({ ok: true, set: !!(h.secret || process.env.PAYMONGO_WEBHOOK_SECRET), url: h.url || null, at: h.at || null, live: !!h.live });
    }

    case 'subhooksetup': { // creates the PayMongo webhook for refunds / failed payments and keeps its secret
      const pmKey = (await getSettings()).paymongoSecretKey || process.env.PAYMONGO_SECRET_KEY || '';
      if (!pmKey) return json({ error: 'Save the PayMongo API key first (PayMongo API Key card).' }, 400);
      const url = (process.env.URL || new URL(req.url).origin).replace(/\/+$/, '') + '/api/subscribe/hook';
      try {
        for (const w of ((await pm(pmKey, 'GET', '/webhooks')).data || [])) {
          const a = w.attributes || {};
          if (a.url === url && a.status !== 'disabled') { try { await pm(pmKey, 'POST', '/webhooks/' + w.id + '/disable'); } catch (e) { /* old one stays */ } }
        }
        const made = await pm(pmKey, 'POST', '/webhooks', { data: { attributes: { url, events: SUBHOOK_EVENTS } } });
        const secret = made && made.data && made.data.attributes && made.data.attributes.secret_key;
        if (!secret) return json({ error: 'PayMongo did not return a webhook secret. Create the webhook in the PayMongo dashboard instead and set PAYMONGO_WEBHOOK_SECRET in Netlify.' }, 502);
        await meta().setJSON('subhook', { id: made.data.id, secret, url, at: Date.now(), live: pmKey.startsWith('sk_live_') });
        return json({ ok: true, url, live: pmKey.startsWith('sk_live_') });
      } catch (e) { return json({ error: 'PayMongo: ' + e.message }, 502); }
    }

    case 'printerdiag': { // what the Android apps reported about printers (functions/printerdiag.mjs), newest first
      const st = printerDiagStore();
      const { blobs } = await st.list();
      const rows = (await Promise.all(blobs.slice(0, 300).map((x) => st.get(x.key, { type: 'json' })))).filter(Boolean);
      rows.sort((a, c) => (c.lastAt || 0) - (a.lastAt || 0));
      return json({ ok: true, printers: rows });
    }

    case 'camdiag': { // photos a USB camera didn't take, as the booths reported them (functions/camdiag.mjs), newest first
      const st = camDiagStore();
      const { blobs } = await st.list();
      const rows = (await Promise.all(blobs.slice(0, 300).map((x) => st.get(x.key, { type: 'json' })))).filter(Boolean);
      rows.sort((a, c) => (c.lastAt || 0) - (a.lastAt || 0));
      return json({ ok: true, cameras: rows });
    }

    case 'backupstatus':
      return json({ ok: true, last: (await meta().get('lastbackup', { type: 'json' })) || null });

    case 'backupdownload': { // everything needed to sign every renter in again, as a file you keep
      const now = Date.now();
      const data = await buildBackup(now);
      return json({ ok: true, name: backupName(now, 'manual'), codes: Object.keys(data.licenses).length, content: JSON.stringify(data) });
    }

    case 'backupdrive': // "Back up now" to the photobooth Google account's Drive
      return json({ ...(await runDriveBackup(Date.now(), 'manual')) });

    case 'events': { // this code's event folders (Drive links), newest first
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const owner = rec.kind === 'bonus' && rec.parent ? rec.parent : key;
      const doc = (await eventsStore().get(owner, { type: 'json' })) || { events: [] };
      return json({ ok: true, events: doc.events.map((e) => ({ id: e.id, name: e.name, sessions: e.sessions || 0, firstAt: e.firstAt || null, lastAt: e.lastAt || null, deletedAt: e.deletedAt || null, hasFolder: isDriveUrl(e.folderUrl) })) });
    }

    case 'deleteevent': { // a client or guest asked for an event's online photos to be removed before the 7 days are up
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const owner = rec.kind === 'bonus' && rec.parent ? rec.parent : key;
      const store2 = eventsStore();
      const doc = (await store2.get(owner, { type: 'json' })) || { events: [] };
      const ev = doc.events.find((e) => e.id === String(b.id || ''));
      if (!ev) return json({ error: 'That event was not found on this code.' }, 404);
      if (!isDriveUrl(ev.folderUrl)) return json({ error: 'That event has no Drive folder link.' }, 400);
      try { await trashDriveFolder(ev.folderUrl); }
      catch (e) { return json({ error: e.message }, 502); }
      ev.deletedAt = Date.now();
      await store2.setJSON(owner, doc);
      return json({ ok: true, name: ev.name, deletedAt: ev.deletedAt });
    }

    case 'shutdownget': // is shutdown mode on? (Lifetime Access Agreement s.6)
      return json({ ok: true, ...(await getShutdown()) });

    case 'shutdownset': { // turn shutdown mode on (typed confirmation) or back off
      if (b.on && b.confirm !== 'END SERVICE') return json({ error: 'Type END SERVICE to confirm.' }, 400);
      return json({ ok: true, ...(await setShutdown(!!b.on, Date.now())) });
    }

    case 'payinfo': { // PayMongo connection (never the key), money taken and voucher batches for one booking
      const { rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const bk = rec.kind === 'bonus' && rec.parent ? rec.parent : rec.key;
      const oid = ownerId(bk);
      const paid = (await listJSON('pp/' + oid + '/', 1000)).filter((x) => x.status === 'paid');
      const used = await usedMap(oid);
      const batches = (await listJSON('vb/' + oid + '/', 200)).sort((x, y) => y.at - x.at).map((bt) => batchView(bt, used));
      return json({
        ok: true, payOpt: !!rec.payOpt, lifetime: !!rec.lifetime, acct: acctPublic(await getAcct(oid)),
        paid: { count: paid.length, total: paid.reduce((s, x) => s + x.amount, 0), live: paid.filter((x) => x.live).reduce((s, x) => s + x.amount, 0) }, batches
      });
    }

    case 'payreset': { // forgotten payments PIN: removes the PIN AND disconnects PayMongo (the renter connects again)
      const { rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const oid = ownerId(rec.kind === 'bonus' && rec.parent ? rec.parent : rec.key);
      const acct = await getAcct(oid);
      if (acct && acct.enc && acct.whId) { try { await pm(unseal(acct.enc, oid), 'POST', '/webhooks/' + acct.whId + '/disable'); } catch (e) { } }
      await payStore().delete(acctKey(oid));
      return json({ ok: true });
    }

    case 'vbatch': { // make vouchers for a booking (event name needed for lifetime codes)
      const { rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const bk = rec.kind === 'bonus' && rec.parent ? rec.parent : rec.key;
      const life = !!rec.lifetime;
      const evName = life ? cleanEventName(b.event || '') : (rec.folderName || rec.label || '');
      if (life && !evName) return json({ error: 'Type the event name exactly as the renter uses it in the booth.' }, 400);
      const bt = await createBatch(ownerId(bk), { ev: eventKeyOf(life, evName), evName, count: b.count, prints: b.prints, price: b.price, label: b.label, by: 'admin' });
      return json({ ok: true, batch: batchView(bt, {}) });
    }

    case 'vvoid': { // void the unused vouchers of a batch
      const { rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const oid = ownerId(rec.kind === 'bonus' && rec.parent ? rec.parent : rec.key);
      const bt = await payStore().get(batchKey(oid, String(b.id || '')), { type: 'json' });
      if (!bt) return json({ error: 'Batch not found.' }, 404);
      const used = await usedMap(oid);
      bt.voided = bt.codes.filter((c) => !used[c]);
      await payStore().setJSON(batchKey(oid, bt.id), bt);
      return json({ ok: true, batch: batchView(bt, used) });
    }

    case 'rushopt': { // Rush ID & Photo Print station (/rush) on/off for this code; takes effect at the station's next code check
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.rushOpt = typeof b.rushOpt === 'boolean' ? b.rushOpt : !rec.rushOpt;
      await putLicense(store, key, rec);
      return json({ ok: true, rushOpt: rec.rushOpt });
    }

    case 'gifopt': { // GIF output mode (animated GIF & Photo + GIF options); applies to an open booth within ~5 minutes
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.gifOpt = typeof b.gifOpt === 'boolean' ? b.gifOpt : !rec.gifOpt;
      await putLicense(store, key, rec);
      await syncBonus(rec, { gifOpt: rec.gifOpt });
      return json({ ok: true, gifOpt: rec.gifOpt });
    }

    case 'extra': { // one included extra on/off for this code (vintage, roving, flipbook, video); applies within ~5 minutes
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const name = String(b.name || '');
      if (!EXTRA_KEYS.includes(name)) return json({ error: 'Unknown option.' }, 400);
      const cur = normExtras(rec.extras);      // the saved choices, not what "Video guestbook only" makes of them
      cur[name] = typeof b.on === 'boolean' ? b.on : !cur[name];
      rec.extras = cur;
      await putLicense(store, key, rec);
      await syncBonus(rec, { extras: cur });
      return json({ ok: true, extras: cur });
    }

    case 'spin360mode': { // Online mode of the 360 camera on this code: both (client chooses, the default) | online (always) | offline (never)
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      const mode = String(b.mode || '').trim().toLowerCase();
      if (!DEVICE_MODES.includes(mode)) return json({ error: 'Mode must be offline, online, or both.' }, 400);
      if (mode === 'both') delete rec.spin360Mode;      // same as never set
      else rec.spin360Mode = mode;
      await putLicense(store, key, rec);
      await syncBonus(rec, { spin360Mode: rec.spin360Mode });
      return json({ ok: true, spin360Mode: spin360ModeOf(rec) });
    }

    case 'traditional': { // laptop + guest screen mode; applies to an open booth within ~5 minutes
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      rec.traditional = !!b.traditional;
      await putLicense(store, key, rec);
      await syncBonus(rec, { traditional: rec.traditional });
      return json({ ok: true, traditional: rec.traditional });
    }

    case 'qrprefs': { // "Open on your phone" QR on the gallery page
      const settings = { ...(await getSettings()) };
      if (typeof b.galleryQr === 'boolean') settings.galleryQr = b.galleryQr;
      await meta().setJSON('settings', settings);
      return json({ ok: true, settings });
    }

    case 'qrtarget': { // where every booth QR code points: the online gallery or the Drive folder
      const settings = { ...(await getSettings()), qrTarget: b.qrTarget === 'drive' ? 'drive' : 'gallery' };
      await meta().setJSON('settings', settings);
      return json({ settings });
    }

    case 'savepaymongo': { // save or clear the subscription PayMongo secret key
      const key = String(b.key || '').trim();
      if (key && !KEY_RE.test(key)) return json({ error: 'That doesn’t look like a PayMongo secret key. It must start with sk_live_ or sk_test_.' }, 400);
      const settings = { ...(await getSettings()) };
      if (key) settings.paymongoSecretKey = key;
      else delete settings.paymongoSecretKey;
      await meta().setJSON('settings', settings);
      const active = key || process.env.PAYMONGO_SECRET_KEY || '';
      return json({
        ok: true,
        paymongoSet: !!active,
        paymongoSource: key ? 'admin' : (process.env.PAYMONGO_SECRET_KEY ? 'netlify' : 'none'),
        paymongoMode: active.startsWith('sk_live_') ? 'live' : (active.startsWith('sk_test_') ? 'test' : 'none'),
        paymongoLast4: active.length > 4 ? active.slice(-4) : ''
      });
    }

    case 'savesupportsettings': { // save AI Support Chatbot (Gemini) key & config
      const settings = { ...(await getSettings()) };
      if (b.geminiApiKey !== undefined) {
        const key = String(b.geminiApiKey || '').trim();
        if (key && (key.length < 15 || key.length > 200 || /\s/.test(key))) {
          return json({ error: 'That does not look like a valid Gemini API key.' }, 400);
        }
        if (key) settings.geminiApiKey = key;
        else delete settings.geminiApiKey;
      }
      if (typeof b.supportEnabled === 'boolean') settings.supportEnabled = b.supportEnabled;
      if (b.supportModel !== undefined) settings.supportModel = normalizeSupportModel(b.supportModel);
      if (b.supportNotifyEmail !== undefined) {
        const em = String(b.supportNotifyEmail || '').trim().toLowerCase();
        if (em && !EMAIL_RE.test(em)) return json({ error: 'Notification email does not look valid.' }, 400);
        if (em) settings.supportNotifyEmail = em;
        else delete settings.supportNotifyEmail;
      }
      if (b.supportMessengerUrl !== undefined) {
        const u = String(b.supportMessengerUrl || '').trim();
        if (u && !cleanUrl(u)) return json({ error: 'Messenger link must start with https:// or http://.' }, 400);
        if (u) settings.supportMessengerUrl = u;
        else delete settings.supportMessengerUrl;
      }
      if (b.supportCustomPrompt !== undefined) {
        settings.supportCustomPrompt = cleanText(b.supportCustomPrompt, 4000);
      }
      if (b.elevenLabsApiKey !== undefined) {
        const ek = String(b.elevenLabsApiKey || '').trim();
        if (ek && (ek.length < 15 || ek.length > 200 || /\s/.test(ek))) {
          return json({ error: 'That does not look like a valid ElevenLabs API key.' }, 400);
        }
        if (ek) settings.elevenLabsApiKey = ek;
        else delete settings.elevenLabsApiKey;
      }
      if (typeof b.voiceEnabled === 'boolean') settings.voiceEnabled = b.voiceEnabled;
      if (b.elevenLabsVoiceId !== undefined) settings.elevenLabsVoiceId = normalizeVoiceId(b.elevenLabsVoiceId);
      if (b.elevenLabsModel !== undefined) settings.elevenLabsModel = normalizeVoiceModel(b.elevenLabsModel);
      await meta().setJSON('settings', settings);
      const cfg = await getSupportConfig(settings);
      const vcfg = await getVoiceConfig(settings);
      return json({
        ok: true,
        geminiSet: cfg.configured,
        geminiSource: cfg.source,
        geminiLast4: cfg.keyLast4,
        supportEnabled: cfg.enabled,
        supportModel: cfg.model,
        supportNotifyEmail: cfg.notifyEmail,
        supportMessengerUrl: cfg.messengerUrl,
        supportCustomPrompt: cfg.customPrompt,
        elevenLabsSet: vcfg.configured,
        elevenLabsSource: vcfg.source,
        elevenLabsLast4: vcfg.keyLast4,
        voiceEnabled: vcfg.enabled,
        elevenLabsVoiceId: vcfg.voiceId,
        elevenLabsModel: vcfg.modelId
      });
    }

    case 'listelevenvoices': { // fetch voices available on the admin's ElevenLabs account
      const vcfg = await getVoiceConfig();
      const key = String(b.key || '').trim() || vcfg.apiKey;
      if (!key) return json({ error: 'Paste or save your ElevenLabs API key first.' }, 400);
      try {
        const voices = await listElevenLabsVoices({ apiKey: key });
        return json({ ok: true, voices });
      } catch (e) {
        return json({ error: 'Could not load ElevenLabs voices: ' + (e.message || 'Unknown error') }, 502);
      }
    }

    // Ready-made voice lines for the video guestbook: the list, a changed list, and recording one line with ElevenLabs
    case 'gbvoicelist': return json({ ok: true, ...(await voiceList()) });
    case 'gbvoicesave': {
      try { return json({ ok: true, ...(await saveLines(b.lines)) }); }
      catch (e) { return json({ error: e.message }, 400); }
    }
    case 'gbvoicerecord': {
      try { return json({ ok: true, ...(await recordLine({ id: b.id, lang: b.lang, who: b.who })) }); }
      catch (e) { return json({ error: 'Not recorded: ' + (e.message || 'Unknown error') }, 502); }
    }

    case 'testelevenvoice': { // live audio preview of Phoebe's greeting via ElevenLabs
      const vcfg = await getVoiceConfig();
      const key = String(b.key || '').trim() || vcfg.apiKey;
      const voiceId = normalizeVoiceId(b.voiceId || vcfg.voiceId);
      const modelId = normalizeVoiceModel(b.modelId || vcfg.modelId);
      if (!key) return json({ error: 'No ElevenLabs API key configured yet.' }, 400);
      try {
        const sample = cleanText(b.text || PHOEBE_GREETING, 260) || PHOEBE_GREETING;
        const res = await synthesizeElevenLabsSpeech({ apiKey: key, voiceId, modelId, text: sample });
        return json({
          ok: true,
          audioBase64: res.audio.toString('base64'),
          contentType: res.contentType,
          voiceId: res.voiceId,
          modelId: res.modelId,
          chars: res.chars
        });
      } catch (e) {
        return json({ error: 'ElevenLabs test failed: ' + (e.message || 'Unknown error') }, 502);
      }
    }

    case 'testgemini': { // ping Gemini API with the configured or pasted key
      const cfg = await getSupportConfig();
      const key = String(b.key || '').trim() || cfg.apiKey;
      const model = normalizeSupportModel(b.model || cfg.model);
      if (!key) return json({ error: 'No Gemini API key configured yet.' }, 400);
      try {
        const res = await testGeminiConnection({ apiKey: key, model });
        return json(res);
      } catch (e) {
        return json({ error: 'Gemini test failed: ' + (e.message || 'Unknown error') }, 502);
      }
    }

    case 'supportlist': { // Admin Support Inbox list
      const ix = await listSupportIndex();
      const all = ix.items || [];
      const counts = countSupportIndex(all);
      const filter = String(b.filter || 'all').toLowerCase();
      const q = String(b.q || '').trim().toLowerCase();
      const items = all.filter((x) => {
        if (!x) return false;
        if (filter === 'escalated' && x.status !== 'escalated') return false;
        if (filter === 'open' && x.status !== 'open') return false;
        if (filter === 'resolved' && x.status !== 'resolved') return false;
        if (filter === 'unread' && !x.unread) return false;
        if (q) {
          const hay = [x.clientName, x.clientContact, x.clientCode, x.preview, x.pageUrl, x.id].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      return json({ ok: true, items, counts });
    }

    case 'supportget': { // Full support thread + signed photo links
      const session = await loadSupportSession(String(b.id || '').trim());
      if (!session) return json({ error: 'Support chat not found.' }, 404);
      if (session.unread) {
        session.unread = false;
        await saveSupportSession(session);
      }
      const { tokenHash, ...rest } = session;
      return json({
        ok: true,
        session: { ...rest, messages: decorateMessages(session.id, session.messages) }
      });
    }

    case 'supportreply': { // Human admin replies directly into a client's chat
      const sid = String(b.id || '').trim();
      const text = cleanText(b.text || '', 4000);
      if (!text) return json({ error: 'Type a reply first.' }, 400);
      const session = await loadSupportSession(sid);
      if (!session) return json({ error: 'Support chat not found.' }, 404);
      const msg = {
        id: 'm_' + randomBytes(6).toString('hex'),
        role: 'admin',
        text,
        at: Date.now(),
        images: []
      };
      session.messages = Array.isArray(session.messages) ? session.messages : [];
      session.messages.push(msg);
      session.updatedAt = msg.at;
      session.unread = false;
      if (typeof b.humanTakeover === 'boolean') session.humanTakeover = b.humanTakeover;
      else session.humanTakeover = true;
      await saveSupportSession(session);
      const { tokenHash, ...rest } = session;
      return json({
        ok: true,
        session: { ...rest, messages: decorateMessages(session.id, session.messages) }
      });
    }

    case 'supportstatus': { // Update status, humanTakeover, or internal admin note
      const sid = String(b.id || '').trim();
      const session = await loadSupportSession(sid);
      if (!session) return json({ error: 'Support chat not found.' }, 404);
      if (b.status && ['open', 'escalated', 'resolved'].includes(String(b.status))) {
        session.status = String(b.status);
        if (session.status === 'resolved') session.unread = false;
      }
      if (typeof b.humanTakeover === 'boolean') session.humanTakeover = b.humanTakeover;
      if (b.adminNote !== undefined) session.adminNote = cleanText(b.adminNote, 2000);
      if (b.clientName !== undefined) session.clientName = cleanLine(b.clientName, 80);
      session.updatedAt = Date.now();
      await saveSupportSession(session);
      const { tokenHash, ...rest } = session;
      return json({
        ok: true,
        session: { ...rest, messages: decorateMessages(session.id, session.messages) }
      });
    }

    case 'supportdelete': { // Delete chat thread and its uploaded photos
      const sid = String(b.id || '').trim();
      await deleteSupportSession(sid);
      return json({ ok: true });
    }

    case 'simulatenewpayment': { // Admin testing: simulate payment fulfillment for any package
      const planKey = String(b.plan || 'online').toLowerCase();
      const planCfg = ALL_PLANS[planKey];
      if (!planCfg) return json({ error: 'Please choose a valid plan to simulate.' }, 400);

      const rawName = String(b.name || '').trim().slice(0, 80);
      const email = String(b.email || '').trim().toLowerCase();
      const renewCode = b.renewCode ? normCode(b.renewCode) : null;
      if (email && !EMAIL_RE.test(email)) return json({ error: 'That email address doesn’t look right.' }, 400);
      if (b.renewCode && !renewCode) return json({ error: 'Enter a valid existing code to renew or upgrade.' }, 400);
      if (renewCode) {
        const existing = await store.get(renewCode, { type: 'json' });
        if (!existing || existing.kind === 'bonus') return json({ error: 'That existing code was not found.' }, 404);
        if (existing.status === 'revoked') return json({ error: 'Restore this code before renewing or upgrading it.' }, 400);
        if (email && (existing.lifetime || planCfg.category === 'lifetime') && Object.values((await readIndex()).rows).some((r) => r.lifetime && r.kind !== 'bonus' && r.key !== renewCode && String(r.email || '').toLowerCase() === email)) {
          return json({ error: 'That email is already on another lifetime code (one email per lifetime code).' }, 409);
        }
      }

      const name = renewCode ? rawName : (rawName || 'Admin Test Booking');
      const origin = process.env.URL || 'https://photobooth4u.netlify.app';
      const res = await fulfillPlanPayment({
        store,
        planKey,
        name,
        email,
        renewCode,
        now: Date.now(),
        origin,
        updateLabel: !!(renewCode && rawName),
        updateEmail: !!(renewCode && email)
      });
      if (renewCode && rawName && res.rec && res.rec.bonusKey) {
        await syncBonus(res.rec, { label: res.rec.label + ' · Bonus' });
      }

      return json({
        ok: true,
        simulated: true,
        code: res.code,
        rec: res.rec || null,
        renewed: res.renewed,
        plan: res.plan,
        files: res.files,
        links: res.links
      });
    }

    case 'delete': { // deleting a booking also deletes its bonus code
      const { key, rec } = await getRec();
      if (!rec) return json({ error: 'Code not found.' }, 404);
      await delLicense(store, key);
      if (rec.bonusKey) await delLicense(store, rec.bonusKey);
      if (rec.kind === 'bonus' && rec.parent) {
        const parent = await store.get(rec.parent, { type: 'json' });
        if (parent && parent.bonusKey === key) { delete parent.bonusKey; await putLicense(store, rec.parent, parent); }
      }
      return json({ ok: true });
    }

    case 'settings': {
      const pw = String(b.trialPassword || '').trim();
      const minutes = intIn(b.trialMinutes, 1, 240);
      const prefix = String(b.trialFolderPrefix || 'Trial test shots').trim().slice(0, 60);
      if (pw.length < 3 || pw.length > 40) return json({ error: 'Trial password must be 3-40 characters.' }, 400);
      if (!minutes) return json({ error: 'Trial length must be 1-240 minutes.' }, 400);
      if (!prefix) return json({ error: 'Trial folder name cannot be empty.' }, 400);
      const trialPrint = normPrint(b.trialPrintEnabled, b.trialPrintSizes, { eventLimit: b.trialPrintEventLimit, sessionLimit: b.trialPrintSessionLimit });
      if (b.trialPrintEnabled && !trialPrint.enabled) return json({ error: 'Pick at least one trial paper size, or turn trial printing off.' }, 400);
      const settings = {
        trialEnabled: !!b.trialEnabled, trialPassword: pw, trialMinutes: minutes, trialFolderPrefix: prefix,
        trialPrintEnabled: trialPrint.enabled, trialPrintSizes: trialPrint.sizes.length ? trialPrint.sizes : ['4x6'],
        trialPrintEventLimit: trialPrint.eventLimit, trialPrintSessionLimit: trialPrint.sessionLimit,
        trialTraditional: !!b.trialTraditional,
        trialGifOpt: b.trialGifOpt !== false,
        trialRetakeOpt: !!b.trialRetakeOpt,
        trialTypesOpt: !!b.trialTypesOpt,
        trialArrangePrintOpt: !!b.trialArrangePrintOpt,
        trialLockOpt: !!b.trialLockOpt,
        trialWatermark: b.trialWatermark !== false
      };
      const prev = await getSettings();
      settings.qrTarget = prev.qrTarget; settings.galleryQr = prev.galleryQr !== false;
      if (prev.paymongoSecretKey) settings.paymongoSecretKey = prev.paymongoSecretKey;
      if (prev.geminiApiKey) settings.geminiApiKey = prev.geminiApiKey;
      if (prev.supportEnabled !== undefined) settings.supportEnabled = prev.supportEnabled;
      if (prev.supportModel) settings.supportModel = prev.supportModel;
      if (prev.supportNotifyEmail) settings.supportNotifyEmail = prev.supportNotifyEmail;
      if (prev.supportMessengerUrl) settings.supportMessengerUrl = prev.supportMessengerUrl;
      if (prev.supportCustomPrompt) settings.supportCustomPrompt = prev.supportCustomPrompt;
      if (prev.elevenLabsApiKey) settings.elevenLabsApiKey = prev.elevenLabsApiKey;
      if (prev.voiceEnabled !== undefined) settings.voiceEnabled = prev.voiceEnabled;
      if (prev.elevenLabsVoiceId) settings.elevenLabsVoiceId = prev.elevenLabsVoiceId;
      if (prev.elevenLabsModel) settings.elevenLabsModel = prev.elevenLabsModel;
      await meta().setJSON('settings', settings);
      return json({ settings });
    }

    default:
      return json({ error: 'Unknown action.' }, 400);
  }
});

export const config = { path: '/api/admin' };
