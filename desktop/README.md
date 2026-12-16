# photobooth4u for Windows and Mac (offline app)

The same booth as photobooth4u.netlify.app, installed on a laptop and working with **no internet**.
It is an add-on to a normal PB code (Admin → **Give offline app**). The website is not changed by
anything in this folder, and Netlify never builds it.

## What renters get
- The full booth: designs, frames, layouts, guest options, background AI, retakes, Lock booth, traditional
  mode with the guest screen, vouchers.
- **USB camera**: Windows Nikon, Canon EOS and Sony Alpha (PC Remote mode) through the built-in helper (same as Print Helper 1.1.9, no Zadig);
  Mac over USB: Canon EOS, Nikon and Sony Alpha (PC Remote mode) are driven by the app itself with libusb, the same commands as
  the Windows helper (`lib/camera-mac.mjs`, `lib/cam-nikon.mjs`, `lib/cam-sony.mjs`; tests: `node test/fake-canon.mjs`,
  `node test/fake-nikon-sony.mjs`), and the app lets go of the camera macOS grabs when it is plugged in
  (`lib/camfree.mjs`: stops macOS' camera service and Image Capture, then the booth connects by itself). Webcams and HDMI capture as before.
- **GoPro** (HERO9 Black and newer): through the Open GoPro API, no extra program. Plug it in with a USB-C data cable (it shows up as a network adapter, camera at `172.2X.1YZ.51`) or join the laptop to its Wi-Fi (`10.5.5.9`). `lib/cam-gopro.mjs` starts the camera's webcam mode (1080p, Linear lens), receives its UDP video in the app, and ffmpeg turns it into the live view; a photo is the first 1080p frame after the shutter. `lib/helper.mjs` uses it when no DSLR is plugged in. Test with a simulated camera: `node test/test-gopro.mjs`. The installer adds a Firewall rule for it (`photobooth4u GoPro`).
- **Silent printing** to a named printer per paper size (built in; no Print Helper to install).
- **Print an earlier photo**: on the laptop, *All photos* → a photo → *Print photo* prints it at once on the chosen printer
  (the gallery page asks the app; `printNowTake` / `printNowDone` hand the job to the booth). Laptop only, never a guest's phone.
- **Photos on the laptop**: `Pictures/photobooth4u/<event>/1_strip.jpg …` (Share & start → *Open photos folder*
  / *Change folder*). Nothing is uploaded.
- **Guests' QR codes** open the photo from the laptop over the booth Wi-Fi
  (`http://<laptop address>:47777/e/<event id>/`): one photo page with a **Save photo** button, and an
  *All photos* gallery. Guests' phones must be on the same Wi-Fi as the laptop (a router at the booth, or the
  laptop's own hotspot). The app reads the Wi-Fi the laptop is on (`lib/wifi.mjs`: `netsh wlan` on Windows,
  `networksetup` + Keychain on Mac) and fills in Share & start; type the password if it can't be read. That
  **Join Wi-Fi** QR is in Share & start (with *Download WIFI QR Sign*) and behind the **Wi-Fi** button in the bottom
  bar; guests' session QRs are the photo and GIF only.
- **The laptop's own Wi-Fi (Windows only)**: Share & start → *Make this laptop the booth Wi-Fi* turns on Windows'
  Mobile hotspot (`lib/hotspot.mjs`, the `NetworkOperatorTetheringManager` API driven from PowerShell), with a name
  and password made once per laptop. The Join QR then shows them, and the address in guests' QRs becomes
  `192.168.137.1`. No router or phone hotspot needed. *Turn it on whenever the app opens* starts it at launch; it is
  switched off when the app closes, and put back if Windows drops it after a few minutes with nobody connected.
  Windows only starts its hotspot when the laptop has a network to share. With none (a venue with no Wi-Fi) the
  **Set up (one time)** button adds Microsoft's loopback adapter and a firewall rule for the hotspot's subnet (one
  Windows permission prompt). With no other connection the laptop has no internet while it hosts, so activate and update beforehand. The Mac
  has no equivalent; use a router or phone hotspot there. Needs a real-hardware test on each laptop model: some Wi-Fi
  chips can't host. Problems are logged to the console as `[hotspot]`.

Not in the app (they need the internet): QR payments (GCash / Maya; vouchers work), the online gallery and
Google Drive, My Events, the laptop print station for iPads, and trial codes.

## The licence (how it stays secure)
- Activation needs the internet once: the renter types their code; photobooth4u.netlify.app checks the
  code has the add-on and a free device slot, and sends back a **licence signed with Ed25519**
  (`PB4U-LIC1.…`). The private key only lives in Netlify (`PB_LICENSE_KEY`); the app has only the public key,
  so nobody can make or extend a licence.
- The licence names **this computer** (Machine ID `WIN-…` / `MAC-…`), so it doesn't work when copied.
- **Rental codes** stop at the code's end date. **Lifetime codes** renew by themselves whenever the
  laptop has internet; without internet they keep working for 75 days + 30 days' grace, then ask to connect once.
- Admin changes (print sizes, vouchers, retakes, lock, removing the laptop, disabling the code, taking the
  add-on away) reach the laptop at its next check-in: at start-up and every 10 minutes while it has internet
  (renters can also tap **Check for changes**). The booth locks after the session in progress. A laptop with
  no internet can't hear about it until it's online again (at most ~105 days for lifetime, the end date for rentals).
- Turning the computer clock back locks the booth until the clock is right, and when online the app
  compares its clock with the internet's.
- **No internet at all?** On the activation screen: *Activate without internet* shows the Machine ID.
  In Admin, open the code → **Offline activation key**, paste the Machine ID, copy the licence back to the renter.
- Each laptop uses one of the code's device slots ("Windows app" / "Mac app" in Admin).
  *Deactivate this laptop* (Share & start) frees it.
- The booth page inside the installer is scrambled, and the app is packaged with Electron's integrity
  checks (asar integrity, no run-as-Node, no debugging flags). Code signing comes next (see below).

## Building the installers (GitHub)
1. Once: set `PB_LICENSE_KEY` in Netlify (run `node scripts/make-license-key.mjs` in the repo root) and
   deploy, so `https://photobooth4u.netlify.app/api/license?pub=1` answers. The build reads the public
   key from there (or from a `PB4U_LICENSE_PUB` repository secret, or `desktop/license-pubkey.txt`).
2. Push the repo to GitHub, open **Actions → Desktop app → Run workflow**.
3. After ~10 minutes, download **photobooth4u-windows-latest** (`.exe` installer) and
   **photobooth4u-macos-latest** (`.dmg` for Apple Silicon and Intel) from the run's *Artifacts*.
   Pushing a tag like `desktop-v1.0.0` also attaches them to a GitHub release.

Change `version` in `desktop/package.json` for each new release. The app always contains the booth as it
is in `protected/booth.html` when it is built, so rebuild after booth changes.

### Updates (1.0.2 and newer)
The app asks `photobooth4u.netlify.app/api/updates` which version is out (at start-up and every 4 hours,
when online). That only changes once the release `desktop-vX.Y.Z` has all 3 installers on GitHub (see
`netlify/lib/updates.mjs`), and the installer always comes from that GitHub release. To release:
bump `version` here, add it at the top of `APP_RELEASES` in `netlify/lib/updates.mjs` with a note, push,
then push the tag `desktop-vX.Y.Z`.
- **Windows**: Setup shows **Download** (nothing is downloaded until it is tapped, and a failed download
  is not retried by itself). When the installer is downloaded, Setup shows **Restart now / Later**
  (Later = nothing is installed; the installer stays downloaded until the renter taps Restart now or
  Install now in Setup → App updates). An update is never downloaded or installed by itself, not even
  when the app is closed (closing with one waiting asks once and points to App updates). Windows asks
  once for permission.
- **Mac**: Setup shows **Download**; the app saves the right `.dmg` in Downloads, then **Open installer**
  opens it, and the renter drags the app into Applications (Replace). Fully automatic Mac updates need
  an Apple Developer ID (code signing).
- **Android**: **Download** (Setup → App updates), then **Install now / Later** once it is saved, then
  Android's own confirm. **iPad**: Check, then **Update now** (a booth-page refresh, nothing runs by itself).
The bar only shows in Setup, never during a guest session.

### Not code-signed yet
- **Windows**: SmartScreen says "Windows protected your PC" → **More info → Run anyway**. The installer asks
  for admin once (it adds a firewall rule so guests' phones can reach the laptop on private networks).
- **Mac**: the first time, right-click the app → **Open** (or System Settings → Privacy & Security →
  **Open Anyway**). When macOS asks to accept incoming network connections, click **Allow** (that's the
  guests' QR). Signing + notarization (Apple Developer, $99/yr) and a Windows certificate remove these steps.

## Running it from source
```
cd desktop
npm install
npm start          # = node scripts/prepare.mjs && electron .
```
`PB4U_SERVER=http://localhost:8888` points activation at a local `netlify dev`.

## How it's put together
- `main.mjs` — the app. Serves the booth at `app://booth/` (cross-origin isolated, like the website),
  permissions (camera, USB, guest screen on the second monitor), the menu, check-ins.
- `lib/server.mjs` — runs the website's own functions (`setup`, `pay` vouchers, `prints`, `verify`, `app`)
  copied by `scripts/prepare.mjs` from `netlify/`, storing in files (`lib/store.mjs`) instead of Netlify Blobs.
  The licence becomes a local code record, so the booth works exactly like on the web.
- `lib/photos.mjs` — saves photos (the booth's Drive upload goes to `/local/drive`) and serves the guests'
  pages on port 47777 (47778, 47779… if busy).
- `lib/helper.mjs` — printing + the Windows camera, same as `tools/print-helper` (answers at `/helper/…`).
- `lib/licence.mjs` — Machine ID, licence checks, activation, check-ins, clock checks.
- `pages/activate.html` — activation / renewal screen. `preload.cjs` — the small bridge the booth uses.
- In `protected/booth.html`, everything app-only is behind `DESKTOP` (set when `window.__PB.desktop` and
  the bridge exist), so the website behaves as before.

## 360 video desk (laptop app)
- **Dock → 360 desk** (an included extra, switched per client in Admin). Videos from the 360 arm's camera arrive in the *360 inbox* folder
  (default `Pictures/photobooth4u/360 inbox`, changeable) by AirDrop, USB, a cloud folder or a camera's FTP, or from the recording phone's browser:
  the desk shows a QR code for a send page on the booth Wi-Fi (the address contains a code that changes each time the app starts).
- **Editing** uses `ffmpeg`, a separate program shipped in `build/ffmpeg/` (unpacked from the asar). `scripts/prepare.mjs` copies it from the
  `ffmpeg-static` package when it is installed; CI installs the matching native binary for Windows (`x64`), Mac Apple Silicon (`arm64`), and Mac
  Intel (`x64`), and verifies the Mach-O architecture before packaging. Licence notice: `resources/ffmpeg-NOTICE.txt` (ships beside the program).
  On macOS, `lib/spin.mjs` also checks `/opt/homebrew/bin/ffmpeg` and `/usr/local/bin/ffmpeg` as fallbacks if needed.
- **Looks**: Classic slow-mo (0.5x), Speed ramp (fast-slow-fast), Boomerang (first 5 s forward then back, 720p), Original speed; portrait or
  landscape; 1080p / 720p; the booth's frame, logo and title drawn over it; the original sound, one music file chosen on this laptop, or none.
  Finished MP4s go to `360 inbox/edited/` and are shared into the event like any photo (QR, `/e/<slug>/p/<file>`).
