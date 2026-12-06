// Guests pay the renter's OWN GCash (or Maya / bank) QR and the cashier confirms it with a PIN. No payment provider.
//
// The booth cannot see a payment made to a plain QR, so a person has to check the money arrived. That person types the
// cashier PIN (a different PIN from the "Lock booth" PIN, so a cashier never needs Setup access).
//
// Everything in this file stays on THIS device (localStorage): the QR picture, the account name, the cashier PIN (salted
// hash, never the digits) and the list of payments the cashier confirmed. Nothing is sent to any server.
// No screen code here, so scripts/test-gcash-manual.mjs can run it on its own. Top-level names are var / function.
var GCASH_QR_KEY = 'pb_gcash_qr', GCASH_NAME_KEY = 'pb_gcash_name', GCASH_PIN_KEY = 'pb_gcash_pin';
var GCASH_LOG_KEY = 'pb_gcash_log', GCASH_FAIL_KEY = 'pb_gcash_fail';
var GCASH_LOG_MAX = 500;
var GCASH_QR_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/;

function gcashRead(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
function gcashWrite(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }

// ---- the QR picture and the name shown under it ----
function gcashQr() { try { var v = localStorage.getItem(GCASH_QR_KEY) || ''; return GCASH_QR_RE.test(v) ? v : ''; } catch (e) { return ''; } }
function gcashSetQr(dataUrl) {
  try {
    if (dataUrl) { if (!GCASH_QR_RE.test(String(dataUrl))) return false; localStorage.setItem(GCASH_QR_KEY, String(dataUrl)); }
    else localStorage.removeItem(GCASH_QR_KEY);
    return true;
  } catch (e) { return false; }
}
function gcashName() { try { return String(localStorage.getItem(GCASH_NAME_KEY) || '').slice(0, 40); } catch (e) { return ''; } }
function gcashSetName(n) {
  var c = String(n == null ? '' : n).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 40);
  try { if (c) localStorage.setItem(GCASH_NAME_KEY, c); else localStorage.removeItem(GCASH_NAME_KEY); } catch (e) { }
  return c;
}

// ---- SHA-256 that also works on a plain-http page (the booth Wi-Fi), where crypto.subtle does not exist ----
function gcashSha256(str) {
  var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var utf = unescape(encodeURIComponent(String(str))), bytes = [], i, j;
  for (i = 0; i < utf.length; i++) bytes.push(utf.charCodeAt(i));
  var bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (i = 7; i >= 0; i--) bytes.push(i >= 4 ? 0 : (bitLen >>> (i * 8)) & 255);
  var rotr = function (x, n) { return (x >>> n) | (x << (32 - n)); };
  for (var off = 0; off < bytes.length; off += 64) {
    var w = [];
    for (j = 0; j < 16; j++) w[j] = (bytes[off + j * 4] << 24) | (bytes[off + j * 4 + 1] << 16) | (bytes[off + j * 4 + 2] << 8) | bytes[off + j * 4 + 3];
    for (j = 16; j < 64; j++) {
      var s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3), s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
    }
    var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (j = 0; j < 64; j++) {
      var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25), ch = (e & f) ^ (~e & g), t1 = (h + S1 + ch + K[j] + w[j]) | 0;
      var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22), mj = (a & b) ^ (a & c) ^ (b & c), t2 = (S0 + mj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  return H.map(function (x) { return ('00000000' + (x >>> 0).toString(16)).slice(-8); }).join('');
}
async function gcashHash(pin, salt) {
  var text = 'pb4u-cashier:' + salt + ':' + pin;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder === 'function') {
      var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    }
  } catch (e) { }
  return gcashSha256(text);
}
function gcashSalt() {
  try { if (typeof crypto !== 'undefined' && crypto.getRandomValues) { var a = new Uint8Array(8); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); } } catch (e) { }
  return Math.random().toString(16).slice(2, 10) + Date.now().toString(16);
}

// ---- the cashier PIN: 4 digits, kept as a salted hash ----
function gcashPinSet() { var r = gcashRead(GCASH_PIN_KEY); return !!(r && r.h && r.s); }
async function gcashSavePin(pin) {
  if (!/^\d{4}$/.test(String(pin))) return false;
  var s = gcashSalt(), h = await gcashHash(String(pin), s);
  return gcashWrite(GCASH_PIN_KEY, { h: h, s: s, at: Date.now() });
}
// Wrong PINs: 5 in a row lock the PIN pad for 30 s, then 1 min, 2 min ... up to 10 min. Kept on disk, so a reload does not reset it.
function gcashPinWaitMs() { var f = gcashRead(GCASH_FAIL_KEY) || {}; return Math.max(0, (Number(f.until) || 0) - Date.now()); }
function gcashPinFailed() {
  var f = gcashRead(GCASH_FAIL_KEY) || {};
  f.n = (Number(f.n) || 0) + 1;
  if (f.n >= 5) { var r = Number(f.r) || 0; f.until = Date.now() + Math.min(600000, 30000 * Math.pow(2, r)); f.r = r + 1; f.n = 0; }
  gcashWrite(GCASH_FAIL_KEY, f);
  return gcashPinWaitMs();
}
// true = the PIN is right. false = wrong. null = locked right now (look at gcashPinWaitMs()).
async function gcashCheckPin(pin) {
  if (gcashPinWaitMs() > 0) return null;
  var r = gcashRead(GCASH_PIN_KEY);
  if (!r || !r.h || !r.s || !/^\d{4}$/.test(String(pin))) { gcashPinFailed(); return false; }
  var ok = (await gcashHash(String(pin), r.s)) === r.h;
  if (ok) gcashWrite(GCASH_FAIL_KEY, null); else gcashPinFailed();
  return ok;
}

// ---- the cashier's list of confirmed payments ----
function gcashLog() { var l = gcashRead(GCASH_LOG_KEY); return Array.isArray(l) ? l : []; }
function gcashLogAdd(entry) {
  var e = entry || {}, amount = Math.floor(Number(e.amount) || 0);
  if (!(amount > 0)) return null;
  var row = { at: Number(e.at) || Date.now(), amount: amount, label: String(e.label || '').replace(/[<>]/g, '').slice(0, 40), tier: (e.tier === 'receipt' || e.tier === 'photo') ? e.tier : 'all' };
  var l = gcashLog(); l.push(row);
  if (l.length > GCASH_LOG_MAX) l = l.slice(l.length - GCASH_LOG_MAX);
  gcashWrite(GCASH_LOG_KEY, l);
  return row;
}
function gcashLogStats() {
  var l = gcashLog(), sum = 0, since = 0;
  l.forEach(function (x) { sum += Number(x.amount) || 0; if (!since || x.at < since) since = x.at; });
  return { count: l.length, total: sum, since: since };
}
function gcashLogClear() { gcashWrite(GCASH_LOG_KEY, null); }
// Forgot the PIN, or a new QR: wipes the QR, the name and the PIN (the list of payments is kept).
function gcashRemoveAll() { gcashSetQr(''); gcashSetName(''); gcashWrite(GCASH_PIN_KEY, null); gcashWrite(GCASH_FAIL_KEY, null); }
// What this device is missing before guests can pay this way ('' = ready).
function gcashMissing() {
  if (!gcashQr()) return 'qr';
  if (!gcashPinSet()) return 'pin';
  return '';
}
