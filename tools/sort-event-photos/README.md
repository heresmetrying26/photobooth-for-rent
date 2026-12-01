# Event Photo Sorter (Offline & Online Tool)

Online link: `/sort-photos/`

The online booth uploads every file into one flat Google Drive event folder. This tool splits that folder into the same sub-folders the laptop app uses, completely in your browser (nothing is uploaded):

| Folder | What goes in it |
| --- | --- |
| `Prints` | Finished template photos and strips (anything not matched below) |
| `Solo Shots` | `<n>_solo_<k>` single photos |
| `GIFs` | `.gif` files |
| `360 Videos` | 360 and guestbook videos (`.mp4`, `.mov`, `.webm`, `.m4v`) |
| `Masters` | lossless `<n>_<layout>_master.png` copies |

The rules mirror `categoryOf()` in `desktop/lib/photos.mjs`, `fileCategory()` in the booth page and `fileCategory_()` in `apps-script/upload.gs`. Keep them in sync.

New online events are sorted into these folders automatically at upload time by `apps-script/upload.gs` (after it is redeployed). Use this tool for events that were uploaded flat before that.

## How to use

1. On Google Drive, right-click the event folder, then **Download**. Drive gives you one or more `.zip` files. (A Drive for desktop copy of the folder works too.)
2. Open `/sort-photos/` (or double-click `index.html` offline in **Chrome** or **Edge**).
3. Drop the zip files or the folder on the page, or use **Choose Folder** / **Choose ZIP files**.
4. Check the counts. Untick any type you do not want.
5. Click **Save sorted folders…** (streams straight to disk) or **Download sorted ZIPs** (works in any browser, split into zips of about 1.2 GB).
6. Optional: drag the sorted sub-folders back into the event folder on Drive.

## Options

- **Skip exact duplicates**: same name and size found twice (for example in two zip parts) is kept once. Same name but a different size is kept as `name (2).ext`.
- **Split by guest session**: adds `Session <n>` sub-folders from the number at the start of the file name.
- **Sort inside this folder (moves files)**: only when you picked a folder with Chrome or Edge. Every file is copied, its size is checked, and only then the old copy is removed. Photos that come from zip files are extracted next to them and the zips are left alone. With Drive for desktop the new layout syncs to Drive.

## Safety

- Without “Sort inside this folder”, your originals are never changed. Output always goes to a new folder or ZIP.
- Photos are copied byte for byte (zips use no compression for photos, they are already compressed).
- Files that are not photos or videos (`desktop.ini`, text files and so on) are left alone.

Test: `node scripts/test-sort-photos.mjs` (real headless Chrome). `public/sort-photos/index.html` and `tools/sort-event-photos/index.html` must stay identical.
