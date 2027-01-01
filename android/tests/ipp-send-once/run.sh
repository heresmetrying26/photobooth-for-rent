#!/bin/bash
# Copies set = sheets on the table: runs the app's own SELPHY printing code (printIpp and everything under it in NetPrintBridge.kt, and
# IppSendOnce.kt) on a pretend USB cable with a pretend CP1500, first with known faults, then with thousands of random ones.
# Needs node, java and kotlinc (KOTLINC=path). BRIDGE=path runs it on another NetPrintBridge.kt, for example the one before the fix.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/../../app/src/main/java/com/photobooth4u/booth"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
node "$HERE/extract.mjs" "${BRIDGE:-$SRC/NetPrintBridge.kt}" "$OUT/App.kt"
${KOTLINC:-kotlinc} -nowarn -include-runtime -d "$OUT/test.jar" "$OUT/App.kt" "$SRC/IppSendOnce.kt" "$HERE/Main.kt" "$HERE/Usb.kt" "$HERE"/stubs/*.kt
java -cp "$OUT/test.jar" com.photobooth4u.booth.MainKt "$@"
