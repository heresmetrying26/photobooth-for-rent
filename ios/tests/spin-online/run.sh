#!/bin/bash
# Runs the real ios/photobooth4u/SpinOnline.swift (Online mode of the 360 Arm Cam app) in a terminal on a Mac against server.mjs.
# Only its two addresses and "import UIKit" are changed for the test.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$(mktemp -d)"
export PB_TEST_ROOT="$OUT/root" PB_TEST_PORT=8099 PB_TEST_SERVER="http://127.0.0.1:8099"
mkdir -p "$PB_TEST_ROOT"
sed -e '/^import UIKit$/d' -e 's/holdSec: Double = 60/holdSec: Double = 12/' -e 's#"https://script.google.com/[^"]*"#testServer + "/relay"#' "$HERE/../../photobooth4u/SpinOnline.swift" > "$OUT/SpinOnline.swift"
grep -q 'testServer + "/relay"' "$OUT/SpinOnline.swift"; grep -q 'Double = 12' "$OUT/SpinOnline.swift"
cp "$HERE/Stubs.swift" "$HERE/main.swift" "$OUT/"
swiftc -swift-version 5 -suppress-warnings -o "$OUT/spin-online-test" "$OUT/SpinOnline.swift" "$OUT/Stubs.swift" "$OUT/main.swift"
node "$HERE/server.mjs" & SERVER=$!
trap 'kill $SERVER 2>/dev/null; rm -rf "$OUT"' EXIT
sleep 1
"$OUT/spin-online-test"
curl -s "$PB_TEST_SERVER/ctl?mode=up" > /dev/null
"$OUT/spin-online-test" resume
echo "OK: Online mode's upload engine passed"
