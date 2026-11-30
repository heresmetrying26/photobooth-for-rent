# Master Solo Shot Extractor (Offline & Online Tool)

Retrieves individual solo shots from your event's `Masters/` PNG copies (`<n>_<layout>_master.png`) at full lossless master quality — completely offline in your browser, with zero installation or upload.

## How to use

1. Open `/extract-solos/` online (or double-click `index.html` offline in **Chrome** or **Edge**).
2. Click **Choose Masters Folder** (or drag and drop your event's `Masters/` folder — or even the entire event folder — onto the page).
   - *(Optional)* Click **Check Existing Solos…** and pick your `Solo Shots/` folder so the tool automatically identifies which solo shots are missing.
3. Click **Detect All** (or click any master on the left to inspect its detected crop boxes).
   - Drag or resize any slot box if a custom frame needs fine-tuning, click **Snap Edges** to lock onto the exact photo boundary, or click **Rotate 90°** for rotated frames, then click **Apply Boxes to Matching** to copy those boxes to all matching masters in one click.
4. Click **Save Solos to Folder** (recommended for large batches — streams straight to disk) or **Download ZIP**.

## Quality & Safety

- **Master files are never overwritten** — extracted solo shots are always saved into a new folder or ZIP.
- **1:1 lossless pixel extraction** — crops directly from the lossless `Masters/` PNG at native resolution without resizing or re-interpolating.
- **PNG (Lossless) or JPEG 100% (300 DPI)** output options with `300 DPI` metadata (`pHYs` for PNG, JFIF `APP0` for JPEG).
- **Duplicate-aware & stamp-aware** — automatically skips duplicate 2-up strips when enabled, and optionally removes the vintage orange `'YY MM DD` corner date stamp using PatchMatch texture synthesis while keeping the rest of the image untouched.
