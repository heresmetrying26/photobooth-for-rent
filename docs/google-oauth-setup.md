# Connect Google account (a copy of every photo in the renter's own Google Drive)

What it does: in **Online mode** (website booth and the Windows / Mac app's Online mode), Setup > Share shows **Save photos to my own Google Drive** > **Connect Google account**. The renter signs in with Google once, from any browser. From then on the booth also puts a copy of every photo into `<their Drive>/photobooth4u/<event>/<Prints | Solo Shots | GIFs | 360 Videos | Masters>`. That copy has no 7-day limit.

Our own copy (the Apps Script folder) is unchanged: guests' QR codes, the online gallery, 360 and roving still use it and still expire 7 days after the last photo. If the renter's Drive is full or the connection is lost, nothing stops: the booth shows a notice with the link to our gallery copy.

The app asks Google for `drive.file` only (plus `openid` and `email`, to show "Connected as ..."). It can see and change only the folders and files it made itself, never the rest of the renter's Drive.

## One-time setup (owner)

1. Open https://console.cloud.google.com and make a project called **photobooth4u** (any Google account that you keep).
2. **APIs & Services > Library**: turn on **Google Drive API**.
3. **OAuth consent screen** (also called Google Auth Platform):
   - User type **External**. App name **photobooth4u**, your support email, your developer email.
   - Add the app's home page and privacy policy links if Google asks for them (use your own domain, e.g. photobooth4u.com, if you have one; Google may ask you to verify a domain).
   - **Data access / Scopes**: add `openid`, `.../auth/userinfo.email` and `https://www.googleapis.com/auth/drive.file`. Nothing else. (These are the low-risk scopes, so no long security review should be needed. Check the screen: if Google asks for a review, it is because another scope was added.)
   - **Publishing status: In production.** Do NOT leave it on *Testing*: in Testing Google ends every renter's connection after 7 days and allows only 100 test users, which is the 7-day problem all over again.
4. **Credentials > Create credentials > OAuth client ID > Web application**.
   - Authorised redirect URI, exactly: `https://photobooth4u.netlify.app/api/gdrive/callback`
   - Copy the **Client ID** and **Client secret**.
5. In **Netlify > Site configuration > Environment variables** add:

   | Name | Value |
   | --- | --- |
   | `GOOGLE_OAUTH_CLIENT_ID` | the Client ID |
   | `GOOGLE_OAUTH_CLIENT_SECRET` | the Client secret |
   | `GDRIVE_TOKEN_KEY` (optional) | 32+ random characters. Without it, `TOKEN_SECRET` is used. Once renters have connected, never change it: every renter would have to connect again. |
   | `GOOGLE_OAUTH_REDIRECT_URI` (only if the site address is not `https://photobooth4u.netlify.app`) | the exact redirect URI from step 4 |

6. Deploy the site (a normal deploy). Until step 5 is done the card never shows in the booth: the website answers "not available" and the booth hides it.

## First real check (nobody has done this yet)

Everything was tested against a stand-in Google (`scripts/test-gdrive-connect.mjs`, `scripts/test-gdrive-booth.mjs`). Please run through this once on the real Google:

1. Paid code, Online mode, event name typed. Setup > Share: the card shows. **Connect Google account**: the browser opens Google, pick an account, tick the Drive box, **Allow**. The page says "Google account connected" and the booth card changes to "Connected as ...".
2. Take a test session. In Google Drive: `photobooth4u > <event> > Prints` holds the strip. Solo shots and GIFs appear in their own folders.
3. Open https://myaccount.google.com/permissions, remove photobooth4u, take another photo: the booth shows "Google Drive connection lost" with the gallery link, and the photo is still in the gallery.
4. With a full Drive (or a nearly full test account): "Your Google Drive is full" with the gallery link.
5. Windows / Mac app in Online mode: the same card shows; Connect opens the default browser.

## Not covered yet

- Guests' QR codes and the gallery still read from our Apps Script folder (7 days). Moving them to the renter's Drive would also need the gallery, guest view, roving and 360 desk to read from there.
- 360 videos sent by the phone apps, roving photographer photos, and the Rush ID station upload straight to our folder and are not copied.
- Photos taken before the renter connected, or missed while their Drive was full, are not copied afterwards (they stay in our gallery for 7 days; the renter can download them from there).
- The Android / iPad offline apps and the laptop app's Offline mode never use this (no internet needed there).
