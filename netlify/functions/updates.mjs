import { safe, json, licenses, normCode, throttle, recordFail, clearFail, devicesOf, maxDevicesOf, getSettings } from '../lib/core.mjs';
import { isTrialCode } from '../lib/license.mjs';
import { HELPER, NOTES, appDownloads, windowsAppDownloads, liveApp, liveWindowsApp, liveRush, liveIos, liveAndroid, liveSpinArmAndroid, liveSpinArmIos } from '../lib/updates.mjs';

const DESKTOP_NOTES = 25;   // newest laptop-app notes sent to the laptop app (What's new shows 8 at a time)

// GET  /api/updates            -> { ok, app, helper, notes }   (public: the What's new page)
// POST /api/updates { code }   -> the laptop app downloads for that code (if it includes the app)
export default safe(async (req, context) => {
  if (req.method === 'GET') {
    const [app, windowsApp, rush, ios, android, spinarmAndroid, spinarmIos] = await Promise.all([
      liveApp(), liveWindowsApp(), liveRush(), liveIos(), liveAndroid(), liveSpinArmAndroid(), liveSpinArmIos()
    ]);
    // Existing Windows installers only know the legacy `app` field and desktop-v<version> URL.
    // Route Electron on Windows to its Windows build while Mac and web clients keep the shared release.
    const ua = String(req.headers.get('user-agent') || '');
    const desktopApp = /Electron\//i.test(ua);
    const windowsDesktop = desktopApp && /Windows NT/i.test(ua);
    // The laptop app checks every few minutes and its What's new only shows the newest laptop notes. The full list is
    // ~360 KB, which a slow or unstable hotspot can cut off mid-download ("Couldn't reach the update server" on a Mac,
    // 2026-12-11). So the app gets only its newest notes; browsers (/updates/) keep the full list.
    const notes = desktopApp ? NOTES.filter((n) => (n.for || []).includes('app')).slice(0, DESKTOP_NOTES) : NOTES;
    // 360 Arm Cam for iPhone up to 1.0.14 takes itself for the main app when it was installed with Sideloadly (which changes the
    // bundle ID), and reads `ios`: it offered 1.1.124 of the main app. iOS sends the app's own name ("360%20Arm%20Cam/12
    // CFNetwork/..."), so that app gets its own version in `ios` too.
    const spinArmIphone = /^(360(%20| )Arm(%20| )Cam|SpinArm360)\/.*CFNetwork\//i.test(ua);
    return json({ ok: true, app: windowsDesktop ? windowsApp : app, windowsApp, helper: HELPER, android, rush, ios: spinArmIphone ? spinarmIos : ios, spinarmAndroid, spinarmIos, notes });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const b = await req.json().catch(() => null);
  if (!b || !b.code) return json({ error: 'Type your code.' }, 400);
  const t = await throttle('appdl', context.ip, 10);
  if (t.blocked) return json({ error: 'Too many wrong attempts. Please wait a few minutes and try again.' }, 429);
  const store = licenses();
  const settings = await getSettings();
  if (isTrialCode(settings, b.code)) {
    await clearFail(t);
    const [app, windowsApp] = await Promise.all([liveApp(), liveWindowsApp()]);
    const macDownloads = appDownloads(app.version);
    const winDownloads = windowsAppDownloads(windowsApp);
    return json({
      ok: true,
      trial: true,
      code: String(settings.trialPassword || 'TRIAL').trim().toUpperCase(),
      label: '5-Day Free Trial',
      lifetime: false,
      expiresAt: null,
      expired: false,
      hasApp: true,
      offlineOnly: true,
      devices: { used: 0, max: 1, apps: 0 },
      app,
      windowsApp,
      downloads: {
        version: winDownloads.version,
        windowsVersion: winDownloads.version,
        macVersion: app.version,
        windows: winDownloads.windows,
        macArm: macDownloads.macArm,
        macIntel: macDownloads.macIntel
      }
    });
  }
  const key = normCode(b.code);
  let rec = key ? await store.get(key, { type: 'json' }) : null;
  if (!rec) { await recordFail(t); return json({ error: 'That code is not valid.' }, 401); }
  await clearFail(t);
  if (rec.kind === 'bonus' && rec.parent) rec = (await store.get(rec.parent, { type: 'json' })) || rec;
  if (rec.status === 'revoked') return json({ error: 'This code has been disabled. Please contact us.' }, 403);
  const now = Date.now();
  const expired = !rec.lifetime && rec.expiresAt && rec.expiresAt <= now;
  const [app, windowsApp] = await Promise.all([liveApp(), liveWindowsApp()]);
  const out = {
    ok: true, code: rec.code, label: rec.label || rec.code, lifetime: !!rec.lifetime,
    expiresAt: rec.lifetime ? null : rec.expiresAt || null, expired: !!expired,
    hasApp: !!rec.offlineOpt, offlineOnly: !!rec.offlineOnly,
    devices: { used: devicesOf(rec).length, max: maxDevicesOf(rec), apps: devicesOf(rec).filter((d) => /app$/.test(d.kind || '')).length },
    app, windowsApp
  };
  if (rec.offlineOpt) {
    const macDownloads = appDownloads(out.app.version);
    const winDownloads = windowsAppDownloads(out.windowsApp);
    out.downloads = {
      version: winDownloads.version,
      windowsVersion: winDownloads.version,
      macVersion: out.app.version,
      windows: winDownloads.windows,
      macArm: macDownloads.macArm,
      macIntel: macDownloads.macIntel
    };
  }
  return json(out);
});

export const config = { path: '/api/updates' };
