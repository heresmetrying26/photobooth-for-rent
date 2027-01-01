#!/bin/bash
# Tests the iPad app's DNP RX1 print jobs (ios/usbprinter/app/DnpJob.swift) in a terminal on a Mac. No printer or iPad needed.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
node "$HERE/jobs.mjs" "$OUT"
swiftc -swift-version 5 -O -o "$OUT/dnp-usb-test" "$HERE/../../usbprinter/app/DnpJob.swift" "$HERE/main.swift"
"$OUT/dnp-usb-test" "$OUT"
