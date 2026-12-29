#!/bin/bash
# Runs the real RovingPrinterChoice.kt (which printer the roving screen uses) on a computer.
# Needs java and kotlinc (KOTLINC="java -cp ... K2JVMCompiler" also works, with KOTLIN_STDLIB=path to kotlin-stdlib.jar).
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/../../app/src/main/java/com/photobooth4u/booth"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
# The two small types come from the real RovingPrinterManager.kt, so the test follows the app.
{
  echo "package com.photobooth4u.booth"
  echo "class RovingPrinterManager {"
  sed -n '/^    enum class TargetKind {/,/^    }/p' "$SRC/RovingPrinterManager.kt"
  sed -n '/^    data class PrinterTarget(/,/^    }/p' "$SRC/RovingPrinterManager.kt"
  echo "}"
} > "$OUT/Types.kt"
${KOTLINC:-kotlinc} -nowarn ${KOTLIN_STDLIB:+-cp "$KOTLIN_STDLIB"} -d "$OUT/classes" "$OUT/Types.kt" "$SRC/RovingPrinterChoice.kt" "$HERE/Main.kt"
if [ -n "$KOTLIN_STDLIB" ]; then java -cp "$OUT/classes:$KOTLIN_STDLIB" com.photobooth4u.booth.MainKt
else kotlin -cp "$OUT/classes" com.photobooth4u.booth.MainKt; fi
