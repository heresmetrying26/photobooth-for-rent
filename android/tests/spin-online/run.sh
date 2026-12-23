#!/bin/bash
# Runs the real SpinOnline.kt (Online mode of the 360 camera) on a computer against the stand-in server of the iPhone test.
# Needs kotlinc, java, node and org.json (JSON_JAR=path). Only its two addresses are changed for the test.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$(mktemp -d)"
export PB_TEST_ROOT="$OUT/root" PB_TEST_PORT=8098 PB_TEST_SERVER="http://127.0.0.1:8098"
mkdir -p "$PB_TEST_ROOT" "$OUT/java"
if [ -z "$JSON_JAR" ]; then JSON_JAR="$OUT/json.jar"; curl -fsSL -o "$JSON_JAR" https://repo1.maven.org/maven2/org/json/json/20240303/json-20240303.jar; fi
sed -e 's/HOLD_MS = 60_000L/HOLD_MS = 12_000L/' -e 's#private const val RELAY = "[^"]*"#private val RELAY = AppLicence.SERVER + "/relay"#' "$HERE/../../app/src/main/java/com/photobooth4u/booth/SpinOnline.kt" > "$OUT/SpinOnline.kt"
grep -q 'AppLicence.SERVER + "/relay"' "$OUT/SpinOnline.kt"; grep -q 'HOLD_MS = 12_000L' "$OUT/SpinOnline.kt"
javac -d "$OUT/java" "$HERE/Base64.java"
kotlinc -nowarn -cp "$JSON_JAR:$OUT/java" -include-runtime -d "$OUT/test.jar" "$OUT/SpinOnline.kt" "$HERE/Stubs.kt" "$HERE/Android.kt" "$HERE/Main.kt"
node "$HERE/../../../ios/tests/spin-online/server.mjs" & SERVER=$!
trap 'kill $SERVER 2>/dev/null; rm -rf "$OUT"' EXIT
sleep 1
java -cp "$OUT/test.jar:$JSON_JAR:$OUT/java" com.photobooth4u.booth.MainKt
curl -s "$PB_TEST_SERVER/ctl?mode=up" > /dev/null
java -cp "$OUT/test.jar:$JSON_JAR:$OUT/java" com.photobooth4u.booth.MainKt resume
echo "OK: Online mode's upload engine passed (Android)"
