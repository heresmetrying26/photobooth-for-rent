# DNP RX1 by USB cable on the iPad

Prints from the iPad booth app straight to a DNP DS-RX1 or DS-RX1HS: one USB cable, no laptop, no Wi-Fi box.

**It is a separate build.** The iPad app clients install with Sideloadly does not change and has no driver in it. An app with a driver
can only be installed through TestFlight or the App Store, after Apple gives permission.

**Not tried on a real iPad or printer yet.** It compiles, and its print jobs match the laptop app's.

## What it needs

- iPad Pro or iPad Air with an M1 chip or newer, on iPadOS 16 or later. Basic iPads and iPad minis can't run USB drivers.
- DNP DS-RX1 or DS-RX1HS with 4x6 or 6x8 paper. 2x6 strips are printed two at a time on 4x6 and cut by the printer.
- A USB-C to USB-B cable, or a powered USB-C hub with the printer's own cable (the hub also keeps the iPad charged, and is needed
  when a DSLR is on the cable too).

## What the client does

1. In the iPad's Settings, open photobooth4u, then Drivers, and turn on **photobooth4u DNP printer**. Once only.
2. Switch the printer on and plug in the cable.
3. In the booth: Setup > 4 Printer > All settings > **DNP DS-RX1 (USB)**, then Print a test page.

Until then the list shows **DNP RX1 by USB cable**. Tapping it explains these steps, or says that the iPad is too old.

## What only the owner can do, with Apple (in this order)

1. Join the Apple Developer Program (99 USD a year): https://developer.apple.com/programs/enroll/
2. Under Certificates, Identifiers & Profiles, make two App IDs: `com.photobooth4u.booth` and `com.photobooth4u.booth.dnpdriver`.
3. Ask for the driver permission at https://developer.apple.com/contact/request/system-extension/. Suggested text:

   > photobooth4u is an iPad photo booth app. It contains a USB driver (com.photobooth4u.booth.dnpdriver) for one printer family, the
   > DNP DS-RX1 and DS-RX1HS dye-sublimation photo printers, which have no iPadOS driver and no AirPrint. Only our own app talks to
   > the driver. Entitlements: DriverKit, and DriverKit USB Transport - VendorID.
   >
   > VID/PID: 0x1343/4931 - 0x0005/5

4. When it is approved, turn on **DriverKit** and **DriverKit USB Transport - VendorID** for the `.dnpdriver` App ID (both are needed),
   and **Communicates with Drivers** for the app's App ID.

Step 3 is for giving the app to clients. Apple lets a paid account test a driver on its own registered iPads without that permission,
so the first real print does not have to wait for it.

The signed builds (test and TestFlight) can be added to GitHub Actions once the account exists. They need its certificate and profiles,
so they are not made yet.

Two things to know first:

- **App Review and booking codes.** Apple has turned down apps that unlock features with a code bought elsewhere (guideline 3.1.1).
  Builds for outside TestFlight testers are reviewed too.
- **Device slots.** The TestFlight app counts as a new device on a client's code: an iPad's id is different for an app from another
  developer account.

## How it is made

| File | What it does |
| --- | --- |
| `driver/` | The driver extension (USBDriverKit). It only carries bytes to and from the printer. |
| `app/DnpJob.swift` | The print job and the talk with the printer. The same as Android's `DnpJob.kt` and the laptop's `desktop/lib/dnpusb.mjs`. |
| `app/DnpUsbLink.c` | The app's calls to the driver, through IOKit. |
| `app/DnpUsbPrinter.swift` | Puts the printer in the booth page's list and takes its prints. The page already knows a USB DNP from Android. |
| `../scripts/make-usb-printer-variant.mjs` | Turns a copy of the iPad project into this build. |
| `../tests/dnp-usb/run.sh` | Tests the print jobs on a Mac, without a printer. |
| `../../scripts/test-ipad-usb-printer.mjs` | Tests the booth page with a stand-in iPad app: find, pick, print, cut, errors, a pulled cable. |

`.github/workflows/ipad-usb-printer.yml` runs the tests and compiles both apps on each pull request that touches these files.

In `ViewController.swift` the code for this is inside `#if PB_USB_PRINTER`, which only this build turns on.

## First test on a real RX1

One 4x6 photo, one 2x6 strip design (is the cut in the middle?), then open the printer's door and print (the booth should say that the
cover is open), then pull the cable, print, and plug it in again (the print should come out once).
