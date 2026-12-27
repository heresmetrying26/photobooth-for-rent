import booth from '../lib/booth.mjs';
import { safe, json, checkLicense, getSettings } from '../lib/core.mjs';

// Runs inside the unlocked app: shows the countdown chip, re-checks the license
// every few minutes, and sends the person back to the lock screen when time is up
// (waiting for any photo session in progress to finish first).
const WATCHER = `
(function(){
  var L = window.__PB, TOKEN_KEY = 'pb_token', DEV_KEY = 'pb_device';
  function pad(n){ return n < 10 ? '0' + n : '' + n; }
  function lock(reason){
    try { sessionStorage.setItem('pb_notice', reason); } catch(e) {}
    location.reload();
  }
  function tryLock(reason){
    if (document.querySelector('.app-shell.capturing')) { setTimeout(function(){ tryLock(reason); }, 4000); return; }
    lock(reason);
  }
  // Time-left chip. The booth moves it (by id) into its Setup bar or Photo
  // Session dock so it never covers a button; this is its stand-alone look.
  var chipCss = document.createElement('style');
  chipCss.textContent = '#pbTimeChip{position:fixed;right:10px;bottom:10px;z-index:99999;background:rgba(28,26,30,.9);color:#fff;font:600 12px Manrope,system-ui,sans-serif;padding:6px 12px;border-radius:999px;pointer-events:none;}';
  document.head.appendChild(chipCss);
  var chip = document.getElementById('pbTimeChip');
  if (!chip) {
    chip = document.createElement('div');
    chip.id = 'pbTimeChip';
    chip.setAttribute('role', 'status');
    chip.style.display = 'none';
    document.body.appendChild(chip);
  }
  var locking = false;
  function tick(){
    var left = L.exp - Date.now();
    if (left <= 0) {
      if (!locking) { locking = true; tryLock((L.type === 'trial' || L.selfTrial) ? 'trial-ended' : (L.bonus ? 'bonus-ended' : 'expired')); }
      return;
    }
    if (L.selfTrial && window.__pbTrialManagedChip) return;
    var m = Math.floor(left / 60000), s = Math.floor(left / 1000) % 60;
    if (L.selfTrial) {
      chip.style.display = 'block';
      var d = Math.floor(left / 86400000), h = Math.floor((left % 86400000) / 3600000), mm = Math.floor((left % 3600000) / 60000);
      chip.textContent = d > 0
        ? 'Trial ends in ' + d + 'd ' + h + 'h'
        : (h > 0 ? 'Trial ends in ' + h + 'h ' + pad(mm) + 'm' : 'Trial ends in ' + pad(mm) + ':' + pad(s));
    } else if (L.type === 'trial') {
      chip.style.display = 'block';
      chip.textContent = 'Trial \\u00b7 ' + pad(m) + ':' + pad(s) + ' left';
    } else if (left < 86400000) {
      chip.style.display = 'block';
      chip.textContent = L.bonus
        ? 'Bonus \\u00b7 ' + (m >= 60 ? Math.floor(m / 60) + 'h ' + pad(m % 60) + 'm' : pad(m) + ':' + pad(s)) + ' left'
        : Math.floor(m / 60) + 'h ' + pad(m % 60) + 'm left';
    } else {
      chip.style.display = 'none';
    }
  }
  tick(); setInterval(tick, 1000);
  function check(){
    fetch('/api/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: localStorage.getItem(TOKEN_KEY), deviceId: localStorage.getItem(DEV_KEY) })
    }).then(function(r){ return r.json(); }).then(function(j){
      if (j && j.valid === false) { if (!locking) { locking = true; tryLock(j.reason || 'invalid'); } }
      else if (j && j.valid) {
        L.exp = j.exp; if (j.token) localStorage.setItem(TOKEN_KEY, j.token);
        if (typeof j.selfTrial === 'boolean' && j.selfTrial !== !!L.selfTrial) {
          L.selfTrial = j.selfTrial;
          L.trialExp = j.exp;
          window.dispatchEvent(new Event('pb-trial-change'));
        }
        // Admin can switch printing on/off mid-rental; tell the booth.
        if (j.print && JSON.stringify(j.print) !== JSON.stringify(L.print)) {
          L.print = j.print;
          window.dispatchEvent(new Event('pb-print-change'));
        }
        // Admin can also switch traditional (laptop + guest screen) mode.
        if (typeof j.traditional === 'boolean' && j.traditional !== !!L.traditional) {
          L.traditional = j.traditional;
          window.dispatchEvent(new Event('pb-mode-change'));
        }
        // ...and GIF output mode (animated GIF & Photo + GIF options).
        if (typeof j.gifOpt === 'boolean' && j.gifOpt !== !!L.gifOpt) {
          L.gifOpt = j.gifOpt;
          window.dispatchEvent(new Event('pb-gif-change'));
        }
        // ...the Rush ID station (/rush): Admin switched it on or off for this code.
        if (typeof j.rushOpt === 'boolean' && j.rushOpt !== !!L.rushOpt) {
          L.rushOpt = j.rushOpt;
          window.dispatchEvent(new Event('pb-rush-change'));
        }
        if (typeof j.printStationOpt === 'boolean' && j.printStationOpt !== !!L.printStationOpt) {
          L.printStationOpt = j.printStationOpt;
          window.dispatchEvent(new Event('pb-print-station-change'));
        }
        if (typeof j.arrangePrintOpt === 'boolean' && j.arrangePrintOpt !== !!L.arrangePrintOpt) {
          L.arrangePrintOpt = j.arrangePrintOpt;
          window.dispatchEvent(new Event('pb-arrange-print-change'));
        }
        // ...video guestbook only (a special activation): no photo sessions while it is on.
        if (typeof j.guestbookOnly === 'boolean' && j.guestbookOnly !== !!L.guestbookOnly) {
          L.guestbookOnly = j.guestbookOnly;
          window.dispatchEvent(new Event('pb-guestbook-only-change'));
        }
        // ...the extras (vintage looks, photographer desk, flipbook, video guestbook).
        if (j.extras && JSON.stringify(j.extras) !== JSON.stringify(L.extras)) {
          L.extras = j.extras;
          window.dispatchEvent(new Event('pb-extras-change'));
        }
        // ...and the per-event "Allow retakes" option.
        if (typeof j.retakeOpt === 'boolean' && j.retakeOpt !== !!L.retakeOpt) {
          L.retakeOpt = j.retakeOpt;
          window.dispatchEvent(new Event('pb-retake-change'));
        }
        // ...the trading card / certificate booth types option.
        if (typeof j.typesOpt === 'boolean' && j.typesOpt !== !!L.typesOpt) {
          L.typesOpt = j.typesOpt;
          window.dispatchEvent(new Event('pb-types-change'));
        }
        // ...guest payments (vouchers / PayMongo) add-on.
        if (typeof j.payOpt === 'boolean' && j.payOpt !== !!L.payOpt) {
          L.payOpt = j.payOpt;
          window.dispatchEvent(new Event('pb-pay-change'));
        }
        // ...the "Lock booth" option, and a PIN reset from the admin.
        if ((typeof j.lockOpt === 'boolean' && j.lockOpt !== !!L.lockOpt) || (j.pinResetAt || 0) !== (L.pinResetAt || 0)) {
          L.lockOpt = !!j.lockOpt; L.pinResetAt = j.pinResetAt || 0;
          window.dispatchEvent(new Event('pb-lock-change'));
        }
        // ...Android screen orientation option from admin (landscape | portrait | either)
        if (typeof j.orientation === 'string' && j.orientation !== L.orientation) {
          L.orientation = j.orientation;
          window.dispatchEvent(new Event('pb-orientation-change'));
        }
      }
    }).catch(function(){ /* offline: keep running until the known expiry */ });
  }
  setInterval(check, 5 * 60 * 1000);
})();
`;

export default safe(async (req) => {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const device = req.headers.get('x-device-id') || '';
  const res = await checkLicense(token, device, req.headers.get('user-agent') || '');
  if (!res.valid) return json({ error: 'locked', reason: res.reason }, 401);
  const settings = await getSettings();

  // window.__PB must exist BEFORE the booth's own script runs, because the booth
  // reads it once at startup to fill in the Drive folder and show its QR. So it
  // goes in <head>. The watcher needs document.body, so it stays before </body>.
  // '<' is escaped so a folder name can never close the script tag early.
  const pb = JSON.stringify({ type: res.type, exp: res.exp, selfTrial: !!res.selfTrial, folderKey: res.folderKey || null, label: res.label || null, lockFolder: !!res.folderKey, print: res.print || { enabled: false, sizes: [] }, traditional: !!res.traditional, gifOpt: !!res.gifOpt, rushOpt: !!res.rushOpt, printStationOpt: !!res.printStationOpt, arrangePrintOpt: !!res.arrangePrintOpt, guestbookOnly: !!res.guestbookOnly, extras: res.extras, retakeOpt: !!res.retakeOpt, typesOpt: !!res.typesOpt, payOpt: !!res.payOpt, lockOpt: !!res.lockOpt, orientation: res.orientation || 'landscape', pinResetAt: res.pinResetAt || 0, bonus: !!res.bonus, subfolder: res.subfolder || null, filePrefix: res.filePrefix || '', folderPrefix: res.folderPrefix || null, lifetime: !!res.lifetime, deviceNo: res.deviceNo || 1, multiDevice: !!res.multiDevice, defaultTheme: res.defaultTheme || null, qrTarget: settings.qrTarget === 'drive' ? 'drive' : 'gallery', watermark: res.type === 'trial' && settings.trialWatermark !== false }).replace(/</g, '\\u003c');
  const head = '<script>window.__PB=' + pb + ';</script>';
  const tail = '<script>' + WATCHER + '</script>';
  let html = booth;
  const h = html.indexOf('</head>');
  html = h >= 0 ? html.slice(0, h) + head + html.slice(h) : head + html;
  const i = html.lastIndexOf('</body>');
  html = i >= 0 ? html.slice(0, i) + tail + html.slice(i) : html + tail;

  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-refreshed-token': res.token
    }
  });
});

export const config = { path: '/api/app' };
