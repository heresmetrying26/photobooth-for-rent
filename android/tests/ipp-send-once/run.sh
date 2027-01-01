#!/bin/bash
# One photo, one sheet: runs the app's own SELPHY sending code (IppSendOnce.kt and the IPP functions of NetPrintBridge.kt) against a pretend CP1500.
# Needs node, java and kotlinc (KOTLINC=path). BRIDGE=path runs it on another NetPrintBridge.kt, for example the one before the fix.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/../../app/src/main/java/com/photobooth4u/booth"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
node "$HERE/extract.mjs" "${BRIDGE:-$SRC/NetPrintBridge.kt}" "$OUT/App.kt"
# No real waiting: the pauses are what the printer needs, not what is tested.
sed -i 's/Thread\.sleep([^)]*)/Thread.sleep(1)/g' "$OUT/App.kt"
${KOTLINC:-kotlinc} -nowarn -include-runtime -d "$OUT/test.jar" "$OUT/App.kt" "$SRC/IppSendOnce.kt" "$HERE/Main.kt"
java -cp "$OUT/test.jar" com.photobooth4u.booth.MainKt
