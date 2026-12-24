#!/bin/bash
# The whole story of Online mode on a simulated Android phone. Pictures and logs go to ./shots
T="$PWD/tests/360-online-phone"; export NODE_PATH="$PWD/node_modules" PB_PORT=8131; S=http://127.0.0.1:8131; R="$PWD"
mkdir -p shots; bad=0
node "$T/server.mjs" > shots/server.log 2>&1 & SRV=$!
adb install -r -g "$1"; adb logcat -G 16M; adb logcat -c; (adb logcat -v time > shots/logcat.txt) & LOG=$!
adb shell settings put secure show_ime_with_hard_keyboard 0
# The simulated phone is slow after starting: no "isn't responding" pop-ups of its own home screen over the app, and time to settle.
adb shell settings put global hide_error_dialogs 1; adb shell settings put secure anr_show_background 0; sleep 45; adb shell am force-stop com.google.android.apps.nexuslauncher
cd shots; ln -sfn "$R/node_modules" node_modules
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DRIVER_STARTUP_TIMEOUT=180000
flow() { local f=$1; shift; echo "=== $f $*"; if "$HOME/.maestro/bin/maestro" test "$@" "$T/android/$f.yaml" > "log-$f-$RANDOM.txt" 2>&1; then echo "PASS: flow $f $*"; else echo "FAIL: flow $f $*"; tail -25 $(ls -t log-$f-*.txt | head -1); adb exec-out screencap -p > "fail-$f-$RANDOM.png"; bad=1; return 1; fi; }
shot() { adb exec-out screencap -p > "$1.png"; }
guest() { node "$T/guest.mjs" "$@" || bad=1; }
check() { if curl -s "$S/state?test=1" | node -e "const s=JSON.parse(require('fs').readFileSync(0));process.exit(($2)?0:1)"; then echo "PASS: $1"; else echo "FAIL: $1"; curl -s "$S/state?test=1"; echo; bad=1; fi; }
until_ok() { for i in $(seq 1 "$2"); do curl -s "$S/state?test=1" | node -e "const s=JSON.parse(require('fs').readFileSync(0));process.exit(($1)?0:1)" && return 0; sleep 2; done; return 1; }

if flow 1-activate && flow 2-turn-on; then
  echo "##### 1. normal: mobile internet works"
  if flow 3-spin; then shot a3-qr-online; guest a3-qr-online.png a3 online; flow 4-sent -e NAME=a3-sent; fi
  echo "##### 2. the internet is gone, the booth Wi-Fi is still there"
  curl -s "$S/ctl?net=down" > /dev/null; sleep 5
  if flow 3-spin; then sleep 4; shot a4-qr-no-internet; guest a4-qr-no-internet.png a4 wifi
    curl -s "$S/ctl?net=up" > /dev/null; until_ok 's.pages.length===2' 60; check "internet back: the waiting video went up by itself" 's.pages.length===2'
    sleep 3; shot a4-qr-back; PB_WAIT=60 guest a4-qr-back.png a4b online; flow 4-sent -e NAME=a4-sent; fi
  curl -s "$S/ctl?net=up" > /dev/null
  echo "##### 3. no Wi-Fi and no signal at all, then the app is closed"
  sleep 3; adb shell svc wifi disable; adb shell svc data disable; sleep 6
  if flow 3-spin; then sleep 3; shot a5-qr-nothing; adb shell am force-stop com.photobooth4u.spinarm
    check "nothing was sent while there was no signal" 's.pages.length===2'
    adb shell svc wifi enable; adb shell svc data enable; sleep 12; flow 6-reopen
    until_ok 's.pages.length===3' 60; check "app opened again with a signal: the video that waited went up" 's.pages.length===3'; shot a5-after-reopen
    PB_WAIT=60 guest a5-qr-nothing.png a5 online; fi
  adb shell svc wifi enable; adb shell svc data enable
  echo "##### 4. Google refuses uploads for a while"
  curl -s "$S/ctl?net=google" > /dev/null
  if flow 3-spin; then until_ok 's.refused>=3' 30; sleep 4; shot a6-qr-google-down; guest a6-qr-google-down.png a6 wifi
    curl -s "$S/ctl?net=up" > /dev/null; until_ok 's.pages.length===4' 90; check "Google back: the video went up by itself" 's.pages.length===4'; check "and was not sent again and again meanwhile" 's.refusedAt.slice(3).every((x,i)=>x-s.refusedAt[i+2]>=14)'; flow 4-sent -e NAME=a6-sent; fi
  curl -s "$S/ctl?net=up" > /dev/null
  echo "##### 5. Admin: Offline only, then Online only"
  curl -s "$S/ctl?mode=offline" > /dev/null; flow 5-settings -e NAME=a7-admin-offline -e "NOTE=Not switched on for this code.*"
  if flow 3-spin; then sleep 3; shot a7-qr-offline; guest a7-qr-offline.png a7 wifi; fi
  curl -s "$S/ctl?mode=online" > /dev/null; flow 5-settings -e NAME=a8-admin-online -e "NOTE=Always on for this code.*"
fi
check "every video is filed in the event's album" 's.folders.length>0 && s.folders.every(f=>/Rehearsal Booth · Santos Wedding [A-Z][a-z]{2} \d+ \d{4} > 360 Videos > /.test(f))'
curl -s "$S/state?test=1" | node -pe 'JSON.stringify(JSON.parse(require("fs").readFileSync(0)),null,1)'
find "$HOME/.maestro/tests" -name "[ai][0-9]-*.png" -exec cp {} . \; 2>/dev/null; node "$T/pictures-to-log.mjs"; rm -f node_modules; kill $LOG $SRV; grep -E "FATAL|AndroidRuntime" logcat.txt | head -20
[ $bad = 0 ] && echo "OK: Online mode works from start to end on the simulated Android phone"; exit $bad
