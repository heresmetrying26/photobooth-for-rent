# Run the Android Epson L3210 print engine on a laptop and compare it with the Windows driver

`android/.../EpsonL3210RasterJob.kt` is the code that builds an L3210 print job on the tablet. There is no Android SDK or tablet needed to
run it: its core (`streamRaster`) is plain JVM code, and the only Android classes it imports are a few image classes, stood in for by
`Stubs.kt`. This folder compiles the **real engine file** and writes jobs to files (nothing is printed), then compares them with jobs the
installed Windows driver writes for the same chart.

Made 2026-12-02 while adding the Epson Matte colour tables (see `docs/dev-changelog.md`). Re-run it after any change to the engine, its
colour tables, or the paper / quality codes.

## What it needs

* A JDK (`java`, `javac`).
* A Kotlin compiler: the script takes `kotlin-compiler-embeddable` from a Gradle distribution already on the laptop
  (`~\.gradle\wrapper\dists\...`, Gradle 8.x). `KtcWrap.java` sets `java.version` in code because that Kotlin version cannot parse a
  four-part JDK version such as `25.0.5.1`.
* Python 3 (no packages) for the comparison. It uses `../epsonjob.py` and `../recon.py`.
* For the driver side: the "EPSON L3210 Series" Windows driver and a temporary printer queue whose port is a file (see `../README.md`,
  "Capturing more jobs"). Remove the queue, port and files afterwards (by exact name).

## 1. Make the engine jobs

```
powershell -ExecutionPolicy Bypass -File compile-and-run.ps1          # writes %TEMP%\pb4u-jvm-sim\jobs\*.prn
```

`sim_{glossy,matte}_{std,high}.prn` print the chart of the 729 nodes of the colour table. `simr_*` print a chart of 729 pseudo-random
colours that fall between the nodes (an independent test). `std` = 720x720 (the app's "High 720 dpi"), `high` = 1440x720 (the app's
"Best 1440x720" = the driver's High).

## 2. Make the same jobs with the driver (file port, no paper, no ink)

Same chart, same paper and quality, with `../paper-lut/cube-capture.ps1` (nodes) and `rand-capture.ps1` (pseudo-random):

```
cube-capture.ps1 -Sets "psk:PageMediaSize=ns0000:Fullsize4x6;psk:PageMediaType=psk:PhotographicMatte;psk:PageOutputQuality=ns0000:HighQuality"
```

Copy each job to `drv_<paper>_<std|high>.prn` (nodes) or `drvr_<paper>_<std|high>.prn` (random), paper = `glossy` or `matte`.
Paper types: Glossy `ns0000:EpsonPhotoPaperGlossy`, Matte `psk:PhotographicMatte`; quality: `ns0000:Standard`, `ns0000:HighQuality`.

## 3. Compare

```
python compare_header.py  <engine folder> <driver folder>          # remote commands + page set-up must be identical
python compare_density.py rand  <engine folder> <driver folder> matte glossy
python compare_density.py nodes <engine folder> <driver folder>
```

Each ink is read at the offset (a few dots) that best matches the table's own prediction, the same rule on both jobs; `recon.py` places the
inks slightly apart, and not aligning them gives wrong numbers (this cost a wrong first result on 2026-12-02).

## Results on 2026-12-02 (matte tables, Standard and High)

* Header and page set-up: identical to the driver for Glossy and Matte at both qualities (apart from time stamp and job id).
* Nodes chart: dot coverage within about 2/255 of the driver (partly by construction, the tables were built from it).
* Random chart: matte as close as glossy: C/M/Y correlation 0.94-0.97, mean error 5-10/255. Black ink is weaker in the darkest colours
  (error 11-18/255 on the darkest patches vs 2-7 for glossy): the 9-point table goes from rich black to black-only in one coarse step.
* Not covered: the printed result on paper, banding, and the rescale-the-photo path (`Canvas` / `Matrix`), which the stand-ins do not run.
