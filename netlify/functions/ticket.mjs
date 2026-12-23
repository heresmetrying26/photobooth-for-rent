import { safe, json, checkLicense, signTicket, cleanEventName, TICKET_MS, EMAIL_RE } from '../lib/core.mjs';
import { verifyDesktopAppAuth } from '../lib/license.mjs';

// Gives an unlocked booth a short-lived, signed ticket for the ONE Drive folder
// it is allowed to use. The Apps Script refuses uploads without a valid ticket
// and only ever uses the folder written inside it.
//   rental  -> the folder set in Admin (bonus codes: + their subfolder)
//   lifetime-> "<folder name> · <event name>" (event name cleaned here too)
//   trial   -> its own throwaway trial folder
export default safe(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const b = await req.json().catch(() => null);
  if (!b) return json({ error: 'Bad request' }, 400);

  let lic = null;
  const desk = await verifyDesktopAppAuth(b, { requireOnline: true, allowSpin360: true });
  if (desk) {
    if (!desk.ok) return json({ error: desk.error, reason: desk.reason }, desk.status);
    lic = { valid: true, folderKey: desk.folderKey, folderPrefix: desk.folderPrefix, subfolder: desk.subfolder, exp: desk.exp };
  } else {
    lic = await checkLicense(b.token, String(b.deviceId || ''));
    if (!lic.valid) return json({ error: 'locked', reason: lic.reason }, 401);
  }

  const asked = String(b.folderKey || '').trim();
  let folder;
  if (desk && desk.spin360) {
    // The 360 camera sends an event name and gets back the folder it may use (folderKey below). Inside the booth app it also
    // sends the booth's own event, so the videos land in the same online album as the photos.
    const pre = (lic.folderPrefix || '') + ' · ', own = asked.startsWith(pre) ? asked.slice(pre.length) : '';
    const ev = own && cleanEventName(own) === own ? own : cleanEventName(b.event);
    if (lic.folderPrefix && !ev) return json({ error: 'Type an event name using letters and numbers.' }, 400);
    folder = lic.folderPrefix ? pre + ev : lic.folderKey;
    if (!folder) return json({ error: 'This code has no event folder yet. Ask photobooth4u.' }, 403);
  } else if (lic.folderPrefix) {
    const pre = lic.folderPrefix + ' · ';
    const ev = asked.startsWith(pre) ? asked.slice(pre.length) : '';
    if (!ev || cleanEventName(ev) !== ev) return json({ error: 'Type an event name using letters and numbers.' }, 400);
    folder = pre + ev;
  } else {
    folder = lic.folderKey;
    if (!folder || asked !== folder) return json({ error: 'This booth can only use its own event folder.' }, 403);
  }

  // Optional: the client's own Google account (Setup > Share). The relay shares the event folder with it when the event is
  // set up. Never for trial or admin-preview codes (a free trial must not be able to make Google email strangers) and not for
  // Bonus sub-folders. The booth is told the address that really went into the ticket ('' = dropped).
  const askedEmail = String(b.shareEmail || '').trim().toLowerCase();
  const canShare = lic.type !== 'trial' && !lic.isAdminPreview && !lic.subfolder;
  const shareEmail = (canShare && askedEmail.length <= 254 && EMAIL_RE.test(askedEmail)) ? askedEmail : '';

  // The site address for the gallery link in the email the relay sends with the share. It is signed into the ticket, so the booth
  // cannot choose it (the relay also accepts only photobooth4u addresses).
  const site = String(process.env.URL || new URL(req.url).origin).replace(/\/+$/, '');

  const exp = Math.min(lic.exp, Date.now() + TICKET_MS);
  const ticket = signTicket({ f: folder, s: lic.subfolder || null, e: shareEmail || undefined, u: shareEmail ? site : undefined, exp });
  return json({ ok: true, ticket, exp, folderKey: folder, subfolder: lic.subfolder || null, shareEmail });
});

export const config = { path: '/api/ticket' };
