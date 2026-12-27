// photobooth4u – Drive upload relay (Apps Script web app).
//
// SECURITY: every request must carry a "ticket" signed by the photobooth4u
// server (Netlify) with UPLOAD_SECRET. The ticket says which ONE folder (and
// optional subfolder) the booth may use, and when it expires. The folder name
// or link sent by the browser is ignored — only the ticket counts.
//
// Setup: Project Settings (gear icon) → Script Properties → add
//   UPLOAD_SECRET = <the exact same value as UPLOAD_SECRET in Netlify>
// then Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy.
// Once set up (docs/apps-script-auto-deploy.md), GitHub does the paste and the new version by itself whenever this file
// changes on main.
// The first deploy after adding email asks for the "Send email as you" permission: allow it.
// Emails ("Forgot your code?") are sent from this Google account (about 100 a day on a free account).

var ROOT_FOLDER_ID = '1gwMiPTDJzqYKevAZmscPvCzpM5937a8y';
// Set by the GitHub "Apps Script relay" workflow to the commit it deployed; "manual" when pasted by hand.
var RELAY_BUILD = 'manual';
var MAX_IMAGE_BASE64 = 40 * 1024 * 1024; // larger GIF sessions; gallery relay caps downloads at 30 MB

// ---------- ticket check ----------
// Any signed ticket (upload or mail), or null.
function verifySigned_(ticket) {
  var secret = PropertiesService.getScriptProperties().getProperty('UPLOAD_SECRET');
  if (!secret) throw new Error('UPLOAD_SECRET is not set in Script Properties.');
  var parts = String(ticket || '').split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  var expected = Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(parts[0], secret, Utilities.Charset.UTF_8)
  ).replace(/=+$/, '');
  if (!safeEqual_(expected, parts[1])) return null;
  var body = parts[0];
  while (body.length % 4) body += '=';
  var t = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(body)).getDataAsString('UTF-8'));
  if (!t || !t.exp || t.exp < Date.now()) return null;
  return t;
}
// Upload ticket: must name a folder.
function verifyTicket_(ticket) {
  var t = verifySigned_(ticket);
  return t && t.f && !t.m ? t : null;
}
// Mail ticket ("Forgot your code?", Admin "Email code"): signed by the server,
// valid 2 minutes, and each ticket sends only once.
function verifyMailTicket_(ticket) {
  var t = verifySigned_(ticket);
  if (!t || t.m !== 'mail' || !t.to || t.f) return null;
  var cache = CacheService.getScriptCache(), key = 'mail_' + String(ticket).split('.')[1].slice(0, 60);
  if (cache.get(key)) return null;
  cache.put(key, '1', 600);
  return t;
}
// Trash ticket (Admin "Delete event photos", when a client or guest asks for photos to be removed early):
// signed by the server, valid 2 minutes, and each ticket works once. It names ONE folder id.
function verifyTrashTicket_(ticket) {
  var t = verifySigned_(ticket);
  if (!t || t.m !== 'trash' || t.f || !/^[A-Za-z0-9_-]{10,80}$/.test(String(t.id || ''))) return null;
  var cache = CacheService.getScriptCache(), key = 'trash_' + String(ticket).split('.')[1].slice(0, 60);
  if (cache.get(key)) return null;
  cache.put(key, '1', 600);
  return t;
}
// Moves one event folder (and what is inside it) to the Drive Trash, the same way the cleanup script does.
// Only folders inside ROOT_FOLDER_ID can be trashed, never the root itself.
function trashEventFolder_(id) {
  if (id === ROOT_FOLDER_ID) return { ok: false, error: 'not-allowed' };
  var step = 'open the folder';
  try {
    var folder = DriveApp.getFolderById(id);
    step = 'check it is inside the photo folder';
    if (!isInsideRoot_(folder)) return { ok: false, error: 'not-allowed' };
    step = 'read its Trash state';
    if (folder.isTrashed()) return { ok: true, already: true };
    step = 'move it to the Trash';
    folder.setTrashed(true);
    return { ok: true };
  } catch (err) {
    if (step === 'open the folder' && /no item with the given id|not found/i.test(String(err))) return { ok: false, error: 'not-found' };
    // Say which step failed and who owns the folder, so "Access denied: DriveApp" can be traced.
    var who = '', owner = '';
    try { who = Session.getEffectiveUser().getEmail(); } catch (e1) { who = 'unknown'; }
    try { var o = DriveApp.getFolderById(id).getOwner(); owner = o ? o.getEmail() : 'no owner (Shared Drive?)'; } catch (e2) { owner = 'unreadable'; }
    return { ok: false, error: 'Could not ' + step + ': ' + String(err) + ' [script runs as ' + who + '; folder owner ' + owner + '; folder id ' + id + ']' };
  }
}
// Delete-photos ticket (Browse & Reprint / the booth's own gallery): signed by the server, valid 2 minutes, used once. It names the
// event folder the same way an upload ticket does, and up to 25 file ids.
function verifyTrashFilesTicket_(ticket) {
  var t = verifySigned_(ticket);
  if (!t || t.m !== 'trashfiles' || !t.f || !t.ids || !t.ids.length || t.ids.length > 25) return null;
  for (var i = 0; i < t.ids.length; i++) if (!/^[A-Za-z0-9_-]{10,80}$/.test(String(t.ids[i]))) return null;
  var cache = CacheService.getScriptCache(), key = 'tfile_' + String(ticket).split('.')[1].slice(0, 60);
  if (cache.get(key)) return null;
  cache.put(key, '1', 600);
  return t;
}
// The ticket's event folder, or null. Never makes one (resolveTicketFolder_ does, for uploads).
function findTicketFolder_(t) {
  var name = String(t.f || '').trim(), byId = extractFolderId(name), folder = null;
  if (byId) { try { folder = DriveApp.getFolderById(byId); if (folder.isTrashed()) folder = null; } catch (err) { folder = null; } }
  if (!folder) folder = findChild_(DriveApp.getFolderById(ROOT_FOLDER_ID), name);
  if (folder && t.s) folder = findChild_(folder, String(t.s).trim());
  return folder;
}
// Moves single photos to the Drive Trash. Only files inside the ticket's own event folder (or its sub-folders): any other id is refused.
function trashEventFiles_(t) {
  var folder = findTicketFolder_(t);
  if (!folder || folder.getId() === ROOT_FOLDER_ID || !isInsideRoot_(folder)) return { ok: false, error: 'not-found' };
  var fid = folder.getId(), done = [], failed = [];
  for (var i = 0; i < t.ids.length; i++) {
    var id = String(t.ids[i]);
    try {
      var file = DriveApp.getFileById(id);
      if (!isInsideFolder_(file, fid)) { failed.push(id); continue; }
      if (!file.isTrashed()) file.setTrashed(true);
      done.push(id);
    } catch (err) { failed.push(id); }
  }
  return { ok: true, folder: fid, done: done, failed: failed };
}
function isInsideFolder_(item, fid) {
  var cur = item;
  for (var depth = 0; depth < 6; depth++) {
    var parents = cur.getParents();
    if (!parents.hasNext()) return false;
    cur = parents.next();
    if (cur.getId() === fid) return true;
  }
  return false;
}
// Backup ticket (weekly backup of all codes, or Admin "Back up now"): signed by the server, valid 2 minutes, used once.
// It carries the file name and the SHA-256 of the content, so only exactly that content is saved.
function verifyBackupTicket_(ticket) {
  var t = verifySigned_(ticket);
  if (!t || t.m !== 'backup' || t.f || !/^photobooth4u-backup-[0-9]{4}-[0-9]{2}-[0-9]{2}(-[a-z]{1,12})?\.json$/.test(String(t.n || '')) || !/^[0-9a-f]{64}$/.test(String(t.h || ''))) return null;
  var cache = CacheService.getScriptCache(), key = 'backup_' + String(ticket).split('.')[1].slice(0, 60);
  if (cache.get(key)) return null;
  cache.put(key, '1', 600);
  return t;
}
// Saves the backup in a PRIVATE "photobooth4u-backups" folder in this Google account's own Drive (not the photos folder),
// and keeps the newest 12 files.
function saveBackup_(t, content) {
  var text = String(content || '');
  var hex = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  if (hex !== t.h) return { ok: false, error: 'Backup content did not match its ticket.' };
  var it = DriveApp.getFoldersByName('photobooth4u-backups'), folder = null;
  while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) { folder = f; break; } }
  if (!folder) folder = DriveApp.createFolder('photobooth4u-backups');
  folder.createFile(t.n, text, 'application/json');
  var files = [], fi = folder.getFiles();
  while (fi.hasNext()) { var file = fi.next(); if (!file.isTrashed()) files.push(file); }
  files.sort(function (a, b) { return b.getDateCreated().getTime() - a.getDateCreated().getTime(); });
  for (var i = 12; i < files.length; i++) files[i].setTrashed(true);
  return { ok: true, name: t.n, kept: Math.min(files.length, 12) };
}
function sendMail_(t) {
  var left = MailApp.getRemainingDailyQuota();
  if (left < 1) return { ok: false, error: 'Daily email limit reached. Try again tomorrow.' };
  // Guest emails (signed "lo") leave the last MAIL_RESERVE sends of the day for licence and account emails.
  if (t.lo && left <= MAIL_RESERVE) return { ok: false, error: 'Daily email limit reached for guest emails. Try again tomorrow.' };
  MailApp.sendEmail({ to: String(t.to), subject: String(t.s || 'photobooth4u'), body: String(t.b || ''), htmlBody: t.h ? String(t.h) : undefined, name: 'photobooth4u' });
  return { ok: true };
}

function safeEqual_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- folders ----------
function extractFolderId(raw) {
  var trimmed = (raw || '').trim();
  if (!trimmed) return null;
  var folderUrlMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderUrlMatch) return folderUrlMatch[1];
  var idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch) return idParamMatch[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

// First folder with this name that is NOT in the Trash (the cleanup script
// trashes old event folders; a new booking with the same name must not reuse one).
function findChild_(parent, name) {
  var it = parent.getFoldersByName(name);
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed()) return f;
  }
  return null;
}

// folderKey comes from the signed ticket, i.e. from the server (Admin's
// "Drive folder name", "<client> · <event>", or a trial folder). A Drive link
// is only possible if YOU typed one into Admin.
function resolveFolder(folderKey) {
  var trimmed = (folderKey || '').trim();
  var maybeId = extractFolderId(trimmed);
  if (maybeId) {
    try {
      var byId = DriveApp.getFolderById(maybeId);
      if (!byId.isTrashed()) return byId;
    } catch (err) {
      // Not accessible — treat the text as a name instead.
    }
  }
  var root = DriveApp.getFolderById(ROOT_FOLDER_ID);
  return findChild_(root, trimmed) || root.createFolder(trimmed);
}

function resolveTicketFolder_(t) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000); // two devices at once must not create two folders with one name
  try {
    var folder = resolveFolder(t.f);
    if (t.s) {
      var sub = String(t.s).trim();
      folder = findChild_(folder, sub) || folder.createFolder(sub);
    }
    folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return folder;
  } finally {
    lock.releaseLock();
  }
}

// ---------- share the event folder with the client's own Google account (optional) ----------
// A ticket may carry "e": the client's email (booth Setup > Share > "Also share with my Google account"; the server only puts
// it in tickets of paid codes, never trials). At event set-up only ("resolveOnly"), never during a guest's upload, so the
// first print's QR is not slowed, the event folder is shared with that address as a VIEWER. It then shows under "Shared with me"
// in the client's Drive. The photos stay in THIS account's Drive and are cleaned up like any other event (7 days).
// Limits, so a ticket cannot be used to make Google email strangers: per 6 hours, SHARE_MAX_PER_EMAIL new shares to one
// address and SHARE_MAX_TOTAL in all. Sharing the same folder again with the same address does nothing.
var SHARE_MAX_PER_EMAIL = 6;
var SHARE_MAX_TOTAL = 40;
var SHARE_EMAIL_RE = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[A-Za-z]{2,24}$/;

function shareHash_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8))
    .replace(/=+$/, '').slice(0, 24);
}
// True when this address already has its own access (viewer, editor or owner). Link sharing does not count.
function hasDirectAccess_(folder, email) {
  var lists = [folder.getViewers(), folder.getEditors()];
  for (var i = 0; i < lists.length; i++) {
    for (var j = 0; j < lists[i].length; j++) {
      var addr = '';
      try { addr = String(lists[i][j].getEmail() || '').toLowerCase(); } catch (e1) { }
      if (addr === email) return true;
    }
  }
  var ownerMail = '';
  try { var o = folder.getOwner(); ownerMail = o ? String(o.getEmail() || '').toLowerCase() : ''; } catch (e2) { }
  return ownerMail === email;
}
// -> { ok: true, shared: true } | { ok: true, already: true }
//  | { ok: false, reason: 'bad-address' | 'limit' | 'google', error: '<plain words for the operator>' }. Never throws.
function shareWithClient_(folder, rawEmail) {
  var email = String(rawEmail || '').trim().toLowerCase();
  if (!SHARE_EMAIL_RE.test(email)) return { ok: false, reason: 'bad-address', error: 'That email address does not look right.' };
  try {
    var cache = CacheService.getScriptCache(), h = shareHash_(email);
    var key = 'shr_' + folder.getId() + '_' + h;
    if (cache.get(key)) return { ok: true, already: true };
    if (hasDirectAccess_(folder, email)) { cache.put(key, '1', 21600); return { ok: true, already: true }; }
    var perKey = 'shn_' + h, totKey = 'shn_all';
    var perN = parseInt(cache.get(perKey) || '0', 10) || 0, totN = parseInt(cache.get(totKey) || '0', 10) || 0;
    if (perN >= SHARE_MAX_PER_EMAIL || totN >= SHARE_MAX_TOTAL) {
      return { ok: false, reason: 'limit', error: 'Too many folders were shared with this address just now. Try again in a few hours.' };
    }
    cache.put(perKey, String(perN + 1), 21600);
    cache.put(totKey, String(totN + 1), 21600);
    folder.addViewer(email);
    cache.put(key, '1', 21600);
    return { ok: true, shared: true };
  } catch (err) {
    return { ok: false, reason: 'google', error: 'Google would not share the folder: ' + String(err) };
  }
}

// ---------- email the gallery link to the client (together with the share) ----------
// Same moment and same ticket address: at event set-up the client also gets ONE email from photobooth4u with the online gallery
// link (<site>/g/<event folder id>), so they can look at, download and share the photos on any phone or computer, with or without a
// Google account (an address Google cannot share a folder with still gets this email). Once per event folder and address: a
// marker line in the folder's description remembers it (an HMAC of the address, so the description does not show the address).
// Never during a guest's upload, never for a ticket without an address, and not when the share hit the limits above.
// The site address comes from the signed ticket ("u") and must be one of ours, else SITE_URL is used. MAIL_RESERVE emails of the
// daily quota stay free for the "Forgot your code?" emails (the Google account's free quota is about 100 a day).
var SITE_URL = 'https://photobooth4u.netlify.app';
var SITE_URL_RE = /^https:\/\/(photobooth4u\.netlify\.app|photobooth4u\.com|[a-z0-9-]+\.photobooth4u\.com)$/;
var MAIL_RESERVE = 20;

function siteBase_(raw) {
  var s = String(raw || '').replace(/\/+$/, '');
  return SITE_URL_RE.test(s) ? s : SITE_URL;
}
function htmlEsc_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function mailMarker_(email) {
  var secret = PropertiesService.getScriptProperties().getProperty('UPLOAD_SECRET') || '';
  var sig = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature('gallery|' + email, secret, Utilities.Charset.UTF_8));
  return 'Gallery link emailed to ' + sig.replace(/=+$/, '').slice(0, 12);
}
// driveShared = the folder was also shared with this address in Google Drive (the email then says so).
// -> { ok: true, sent: true } | { ok: true, already: true } | { ok: false, error: '<plain words for the operator>' }. Never throws.
function mailGalleryLink_(folder, rawEmail, rawSite, driveShared) {
  var email = String(rawEmail || '').trim().toLowerCase();
  if (!SHARE_EMAIL_RE.test(email)) return { ok: false, error: 'That email address does not look right.' };
  var lock = LockService.getScriptLock(), locked = false;   // two devices setting up at once must not send two emails
  try {
    lock.waitLock(15000); locked = true;
    var marker = mailMarker_(email);
    var desc = String(folder.getDescription() || '');
    if (desc.indexOf(marker) >= 0) return { ok: true, already: true };
    if (MailApp.getRemainingDailyQuota() <= MAIL_RESERVE) {
      return { ok: false, error: 'The email limit for today is almost used up, so the gallery link was not emailed.' };
    }
    var name = String(folder.getName()).replace(/[\r\n]+/g, ' ').slice(0, 120);
    var link = siteBase_(rawSite) + '/g/' + folder.getId();
    var text = ['Hello,', '',
      'The photos from your event "' + name + '" will appear in this online gallery as your guests take them:', '',
      link, '',
      'Open it on any phone or computer to look at, download or share the photos.'];
    if (driveShared) text.push('We also shared the Google Drive folder with this address, so it shows under "Shared with me" in Google Drive.');
    text.push('', 'Please download the photos you want to keep: they are removed 7 days after the last photo is taken.', '', 'photobooth4u');
    var html = '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222;max-width:520px;">' +
      '<p>Hello,</p>' +
      '<p>The photos from your event <b>' + htmlEsc_(name) + '</b> will appear in this online gallery as your guests take them:</p>' +
      '<p><a href="' + htmlEsc_(link) + '" style="display:inline-block;background:#222;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;">Open the gallery</a></p>' +
      '<p style="font-size:13px;color:#666;">If the button does not open, copy this link: ' + htmlEsc_(link) + '</p>' +
      '<p>Open it on any phone or computer to look at, download or share the photos.' +
      (driveShared ? ' We also shared the Google Drive folder with this address, so it shows under <b>Shared with me</b> in Google Drive.' : '') + '</p>' +
      '<p>Please download the photos you want to keep: they are removed 7 days after the last photo is taken.</p>' +
      '<p style="color:#666;">photobooth4u</p></div>';
    // Mark it first, so a second device cannot send it again while this one is sending; take the mark back if the email fails.
    folder.setDescription(desc ? desc + '\n' + marker : marker);
    try {
      MailApp.sendEmail({ to: email, subject: 'Your photo gallery: ' + name, body: text.join('\n'), htmlBody: html, name: 'photobooth4u' });
    } catch (mailErr) {
      try { folder.setDescription(desc); } catch (e3) { }
      return { ok: false, error: 'The gallery link email could not be sent: ' + String(mailErr) };
    }
    return { ok: true, sent: true };
  } catch (err) {
    return { ok: false, error: 'The gallery link email could not be sent: ' + String(err) };
  } finally {
    if (locked) lock.releaseLock();
  }
}

// ---------- sub-folders (Prints / Solo Shots / GIFs / 360 Videos / Masters) ----------
// With SORT_INTO_SUBFOLDERS on, every upload is filed by its file name into the same sub-folders the laptop app
// uses, so an online event is not one flat pile. Set it to false to go back to one flat folder.
// Keep fileCategory_ in sync with categoryOf() in desktop/lib/photos.mjs and with /sort-photos/.
// IMPORTANT: apps-script/cleanup.gs must be the version that looks inside these folders too (newestFileDate_),
// otherwise an event would look empty and be kept 60 days instead of 7.
var SORT_INTO_SUBFOLDERS = true;
// Folders whose files count for session numbering ("Masters" repeats numbers already in Prints, so it is skipped).
var NUMBERED_FOLDERS = ['Prints', 'Solo Shots', 'GIFs', '360 Videos', 'OK to post'];
// Files the guest said "OK to post on social media" for (the booth adds _OK-TO-POST to their names) go into this one folder instead.
var CONSENT_FOLDER = 'OK to post';

function fileCategory_(name) {
  var n = String(name || '');
  if (/_master\.png$/i.test(n)) return 'Masters';
  if (/_OK-TO-POST/i.test(n)) return CONSENT_FOLDER;
  if (/\.gif$/i.test(n) || /_gif[._]/i.test(n)) return 'GIFs';
  if (/\.(mp4|webm|mov|m4v)$/i.test(n) || /^360_|_360\./i.test(n)) return '360 Videos';
  if (/_solo_\d+/i.test(n)) return 'Solo Shots';
  return 'Prints';
}

// The category folder inside the event folder (made when first needed). Remembered for 6 hours so most
// uploads skip the folder search. Two devices at once must not make two folders with one name.
function categoryFolder_(parent, cat) {
  var cache = CacheService.getScriptCache(), key = 'sub_' + parent.getId() + '_' + cat.replace(/[^A-Za-z0-9]/g, '');
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var cached = cache.get(key);
    if (cached) {
      try {
        var hit = DriveApp.getFolderById(cached);
        if (!hit.isTrashed()) return hit;
      } catch (err) { /* folder is gone: look again */ }
    }
    var folder = findChild_(parent, cat);
    if (!folder) {
      folder = parent.createFolder(cat);
      folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    }
    cache.put(key, folder.getId(), 21600);
    return folder;
  } finally {
    lock.releaseLock();
  }
}

// Next free session number from the files already in the folder
// ("3_strip.png", "3_strip_cam2.png" -> 4). Looks in the folder itself (events saved before sorting)
// and in the sub-folders.
function getNextSessionNumber(folder) {
  var maxNum = 0;
  var re = /^(\d+)_/;
  function scan(dir) {
    var files = dir.getFiles();
    while (files.hasNext()) {
      var f = files.next();
      if (f.isTrashed()) continue;
      var m = f.getName().match(re);
      if (m) {
        var n = parseInt(m[1], 10);
        if (n > maxNum) maxNum = n;
      }
    }
  }
  scan(folder);
  for (var i = 0; i < NUMBERED_FOLDERS.length; i++) {
    var sub = findChild_(folder, NUMBERED_FOLDERS[i]);
    if (sub) scan(sub);
  }
  return maxNum + 1;
}

// ---------- web app ----------
function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    if (data.mail) {
      var mt = verifyMailTicket_(data.mail);
      if (!mt) return jsonOut({ ok: false, error: 'Email not allowed (missing, used or expired ticket).' });
      return jsonOut(sendMail_(mt));
    }
    if (data.backup) {
      var bt = verifyBackupTicket_(data.backup);
      if (!bt) return jsonOut({ ok: false, error: 'Backup not allowed (missing, used or expired ticket).' });
      return jsonOut(saveBackup_(bt, data.content));
    }
    if (data.trash) {
      var tt = verifyTrashTicket_(data.trash);
      if (!tt) return jsonOut({ ok: false, error: 'Delete not allowed (missing, used or expired ticket).' });
      return jsonOut(trashEventFolder_(String(tt.id)));
    }
    if (data.trashFiles) {
      var tf = verifyTrashFilesTicket_(data.trashFiles);
      if (!tf) return jsonOut({ ok: false, error: 'Delete not allowed (missing, used or expired ticket).' });
      return jsonOut(trashEventFiles_(tf));
    }
    var t = verifyTicket_(data.ticket);
    if (!t) return jsonOut({ ok: false, error: 'Upload not allowed (missing or expired ticket). Reload the booth and try again.' });

    var folder = resolveTicketFolder_(t);

    if (data.resolveOnly) {
      var nextNumber = getNextSessionNumber(folder);
      // The booth calls this while the operator sets the event up, long before the first guest. Make the Prints folder now,
      // so the first guest's print upload (the one their own QR waits for) only finds it and does not have to create it.
      // Solo Shots, GIFs and the rest are made when their first file arrives: those uploads start after the QR is on screen.
      // Never let this stop the set-up: if it fails, the first print makes the folder as before.
      if (SORT_INTO_SUBFOLDERS) {
        try { categoryFolder_(folder, 'Prints'); } catch (warmErr) { /* made on the first print instead */ }
      }
      // The client's own Google account (only when the signed ticket carries one). Done here, at set-up, so no guest waits for it.
      // "share" is left out when no email was asked for; a booth that sent one and gets no "share" back knows this script is an older one.
      var share = null, mail = null;
      if (t.e) {
        share = shareWithClient_(folder, t.e);
        // The gallery link email goes out whenever the share was tried: also to an address Google cannot share with (not a Google
        // account). Not when the address is bad or our limits stopped the share.
        if (share.ok || share.reason === 'google') mail = mailGalleryLink_(folder, t.e, t.u, share.ok);
      }
      return jsonOut({ ok: true, folderName: folder.getName(), folderUrl: folder.getUrl(), nextSessionNumber: nextNumber, share: share || undefined, mail: mail || undefined });
    }
    if (data.getNextNumber) {
      return jsonOut({ ok: true, nextSessionNumber: getNextSessionNumber(folder) });
    }

    var b64 = String(data.imageBase64 || '');
    if (!b64) return jsonOut({ ok: false, error: 'No image data was received.' });
    if (b64.length > MAX_IMAGE_BASE64) return jsonOut({ ok: false, error: 'Image is too large.' });

    // Photos, GIFs and (360 / guestbook) videos. Videos are shared by their Drive preview, not relayed.
    var mime = /^(image\/(png|jpeg|webp|gif)|video\/(mp4|quicktime|webm|x-m4v))$/.test(data.mimeType || '') ? data.mimeType : 'image/png';
    var name = String(data.filename || ('photo-' + Date.now() + '.png')).replace(/[\/\\]/g, '_').slice(0, 120);
    var target = SORT_INTO_SUBFOLDERS ? categoryFolder_(folder, fileCategory_(name)) : folder;
    var bytes = Utilities.base64Decode(b64);
    // The booth keeps a copy of every solo shot and GIF until Drive confirms it, and tries again when no answer came back.
    // If the first try actually landed (the reply was lost), the same file name with the same size is the same file: do not save it twice.
    var same = target.getFilesByName(name), file = null;
    while (same.hasNext()) {
      var ex = same.next();
      if (!ex.isTrashed() && ex.getSize() === bytes.length) { file = ex; break; }
    }
    if (!file) file = target.createFile(Utilities.newBlob(bytes, mime, name));
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    return jsonOut({
      ok: true,
      fileId: file.getId(),
      fileName: file.getName(),
      folderName: folder.getName(),
      folderUrl: folder.getUrl(),   // the event folder (its sub-folders are inside it)
      downloadUrl: 'https://drive.google.com/uc?export=download&id=' + file.getId()
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- online gallery (read-only) ----------
// GET ?action=list&folder=<id> lists the photos in ONE event folder,
// for the photobooth4u gallery page (/g/<id>). Only folders inside
// ROOT_FOLDER_ID can be listed, and they are already "anyone with the link".
var GALLERY_EVENT_DAYS = 7;          // keep in sync with EVENT_DAYS in cleanup.gs
var GALLERY_SHORT_DAYS = 1;          // Bonus folders (BONUS_DAYS in cleanup.gs)
var GALLERY_TRIAL_DAYS = 1 / 24;     // trial folders: 1 hour after the last photo (TRIAL_DAYS in cleanup.gs)
var GALLERY_TRIAL_RE = /^Trial test shots [A-Z0-9]{6}$/;   // TRIAL_PREFIX in cleanup.gs

function isInsideRoot_(folder) {
  var cur = folder;
  for (var depth = 0; depth < 6; depth++) {
    var parents = cur.getParents();
    if (!parents.hasNext()) return false;
    cur = parents.next();
    if (cur.getId() === ROOT_FOLDER_ID) return true;
  }
  return false;
}

function appendGalleryPhotos_(folder, files, depth) {
  var it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed() || !/^(image\/(png|jpeg|webp|gif)|video\/(mp4|quicktime|webm|x-m4v))$/.test(f.getMimeType())) continue;
    files.push({ id: f.getId(), name: f.getName(), mime: f.getMimeType(), size: f.getSize(), t: f.getDateCreated().getTime() });
  }
  if (depth >= 4) return;
  var folders = folder.getFolders();
  while (folders.hasNext()) {
    var child = folders.next();
    if (!child.isTrashed()) appendGalleryPhotos_(child, files, depth + 1);
  }
}

function listGallery_(id) {
  id = String(id || '');
  if (!/^[A-Za-z0-9_-]{10,80}$/.test(id) || id === ROOT_FOLDER_ID) return { ok: false, error: 'not-found' };
  var folder;
  try { folder = DriveApp.getFolderById(id); } catch (err) { return { ok: false, error: 'not-found' }; }
  if (folder.isTrashed() || !isInsideRoot_(folder)) return { ok: false, error: 'not-found' };

  // Include photos in event subfolders (such as Bonus), not just the root.
  var files = [];
  appendGalleryPhotos_(folder, files, 0);
  files.sort(function (a, b) { return b.t - a.t; });
  var newest = files.length ? files[0].t : 0;

  var name = folder.getName(), title = name, until = null, day = 24 * 60 * 60 * 1000;
  if (name === 'Bonus') {
    var p = folder.getParents();
    title = (p.hasNext() ? p.next().getName() + ' · ' : '') + 'Bonus';
    until = folder.getDateCreated().getTime() + GALLERY_SHORT_DAYS * day;
  } else if (GALLERY_TRIAL_RE.test(name)) {
    until = (newest || folder.getDateCreated().getTime()) + GALLERY_TRIAL_DAYS * day;   // from the last trial photo
  } else if (newest) {
    until = newest + GALLERY_EVENT_DAYS * day;
  }
  return { ok: true, name: title, folderUrl: folder.getUrl(), until: until, files: files };
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  try {
    if (p.action === 'list') return jsonOut(listGallery_(p.folder));
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
  return ContentService.createTextOutput(JSON.stringify({ ok: true, message: 'Photo booth relay is live.', build: RELAY_BUILD }))
    .setMimeType(ContentService.MimeType.JSON);
}
