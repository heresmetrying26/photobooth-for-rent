#!/bin/bash
# The whole story of Online mode on a simulated iPhone. It has no camera, so each "spin" is a clip put where the camera leaves it:
# the app then finishes it as after a restart (its own render, save, upload and QR). Pictures and logs go to ./shots
T="$PWD/tests/360-online-phone"; export PB_PORT=8131; S=http://127.0.0.1:8131; R="$PWD"; ID=com.photobooth4u.spinarm; bad=0
mkdir -p shots; node "$T/server.mjs" > shots/server.log 2>&1 & SRV=$!
xcrun simctl install "$SIM" "$1"; xcrun simctl privacy "$SIM" grant all $ID
cd shots; ln -sfn "$R/node_modules" node_modules
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DRIVER_STARTUP_TIMEOUT=300000
flow() { local f=$1; shift; echo "=== $f $*"; if "$HOME/.maestro/bin/maestro" --device "$SIM" test "$@" "$T/ios/$f.yaml" > "log-$f-$RANDOM.txt" 2>&1; then echo "PASS: flow $f $*"; else echo "FAIL: flow $f $*"; tail -25 $(ls -t log-$f-*.txt | head -1); shot "fail-$f-$RANDOM"; bad=1; return 1; fi; }
shot() { xcrun simctl io "$SIM" screenshot "$1.png" > /dev/null 2>&1; }
guest() { node "$T/guest.mjs" "$@" || bad=1; }
check() { if curl -s "$S/state?test=1" | node -e "const s=JSON.parse(require('fs').readFileSync(0));process.exit(($2)?0:1)"; then echo "PASS: $1"; else echo "FAIL: $1"; curl -s "$S/state?test=1"; echo; bad=1; fi; }
until_ok() { for i in $(seq 1 "$2"); do curl -s "$S/state?test=1" | node -e "const s=JSON.parse(require('fs').readFileSync(0));process.exit(($1)?0:1)" && return 0; sleep 2; done; return 1; }
clip() { xcrun simctl terminate "$SIM" $ID; local d; d="$(xcrun simctl get_app_container "$SIM" $ID data)/Library/Application Support/pb4u-internal/pb360_pending/standalone"; mkdir -p "$d"; cp "$T/spin.mp4" "$d/raw_360_$(date +%s).mp4"; }

if flow 1-activate && flow 2-turn-on; then
  echo "##### 1. normal: mobile internet works"
  clip; if flow 3-qr; then shot i3-qr-online; guest i3-qr-online.png i3 online; flow 4-sent -e NAME=i3-sent; fi
  if [ -z "$QUICK" ]; then      # QUICK=1: only the normal story
  echo "##### 2. the internet is gone, the booth Wi-Fi is still there"
  clip; curl -s "$S/ctl?net=down" > /dev/null
  if flow 3-qr; then sleep 4; shot i4-qr-no-internet; guest i4-qr-no-internet.png i4 wifi
    curl -s "$S/ctl?net=up" > /dev/null; until_ok 's.pages.length===2' 60; check "internet back: the waiting video went up by itself" 's.pages.length===2'
    sleep 3; shot i4-qr-back; PB_WAIT=60 guest i4-qr-back.png i4b online; fi
  curl -s "$S/ctl?net=up" > /dev/null
  echo "##### 3. the app is closed with a video still waiting"
  clip; curl -s "$S/ctl?net=down" > /dev/null; flow 3-qr; xcrun simctl terminate "$SIM" $ID
  curl -s "$S/ctl?net=up" > /dev/null; sleep 5; check "nothing was sent while the app was closed" 's.pages.length===2'
  xcrun simctl launch "$SIM" $ID; until_ok 's.pages.length===3' 60; check "app opened again: the video that waited went up" 's.pages.length===3'
  echo "##### 4. Google refuses uploads for a while"
  clip; curl -s "$S/ctl?net=google" > /dev/null
  if flow 3-qr; then until_ok 's.refused>=3' 30; sleep 4; shot i6-qr-google-down; guest i6-qr-google-down.png i6 wifi
    curl -s "$S/ctl?net=up" > /dev/null; until_ok 's.pages.length===4' 90; check "Google back: the video went up by itself" 's.pages.length===4'; check "and was not sent again and again meanwhile" 's.refusedAt.slice(3).every((x,i)=>x-s.refusedAt[i+2]>=14)'; fi
  curl -s "$S/ctl?net=up" > /dev/null
  echo "##### 5. Admin: Offline only, then Online only"
  curl -s "$S/ctl?mode=offline" > /dev/null; flow 5-settings -e NAME=i7-admin-offline -e "NOTE=Not switched on for this code.*"
  clip; if flow 3-qr; then sleep 3; shot i7-qr-offline; guest i7-qr-offline.png i7 wifi; fi
  curl -s "$S/ctl?mode=online" > /dev/null; flow 5-settings -e NAME=i8-admin-online -e "NOTE=Always on for this code.*"
  fi
fi
check "every video is filed in the event's album" 's.folders.length>0 && s.folders.every(f=>/Rehearsal Booth · Santos Wedding [A-Z][a-z]{2} \d+ \d{4} > 360 Videos > /.test(f))'
curl -s "$S/state?test=1" | node -pe 'JSON.stringify(JSON.parse(require("fs").readFileSync(0)),null,1)'
find "$HOME/.maestro/tests" -name "[ai][0-9]-*.png" -exec cp {} . \; 2>/dev/null; node "$T/pictures-to-log.mjs"; rm -f node_modules; kill $SRV
[ $bad = 0 ] && echo "OK: Online mode works from start to end on the simulated iPhone"; exit $bad
