#!/bin/bash
# The real 360 Arm Cam app on a simulated Android phone makes videos from a time-coded 60 fps clip (HEVC, on its side, like a GoPro HERO12).
# The numbers in the finished videos say how fast each part really plays.   run.sh fixed.apk current.apk
R="$PWD"; T="$R/tests/360-speed"; O="$R/tests/360-online-phone"; P=com.photobooth4u.spinarm; bad=0
mkdir -p out; export NODE_PATH="$R/node_modules" PB_PORT=8131 MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DRIVER_STARTUP_TIMEOUT=180000
node "$O/server.mjs" > out/server.log 2>&1 & SRV=$!
adb install -r -g "$1" || exit 1
adb root; sleep 5; adb wait-for-device
adb shell settings put global hide_error_dialogs 1; adb shell settings put secure anr_show_background 0; sleep 40
adb shell am force-stop com.google.android.apps.nexuslauncher
"$HOME/.maestro/bin/maestro" test "$O/android/1-activate.yaml" > out/activate.txt 2>&1 || { echo "FAIL: activation"; tail -30 out/activate.txt; kill $SRV; exit 1; }
echo "PASS: the app opens and is activated"
UIDN=$(adb shell stat -c %u /data/data/$P | tr -d '\r'); D=/data/data/$P; V=/sdcard/Android/data/$P/files/Pictures/photobooth4u
put() { adb push "$1" "$2" > /dev/null && adb shell "chown $UIDN:$UIDN '$2'; chmod 660 '$2'; restorecon '$2'"; }
one() { # style, slow speed, slow seconds, label
  echo; echo "##### $4: $1, 20s button"
  adb shell am force-stop $P; sleep 1
  python3 - "$1" <<'PY'
import json,sys
from xml.sax.saxutils import escape
look=dict(preset=sys.argv[1],zoom=False,flash=False,orient='portrait',quality=1080,targetDuration=20,lut='none',overlay=False,frameStyle='none',fx='none',fxOpacity=0,textOn=False,text1='x',audio='none',volume=0)
open('out/cloud.xml','w').write("<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n<string name=\"studio_look_json\">"+escape(json.dumps(look),{'"':'&quot;'})+"</string>\n</map>\n")
open('out/arm.xml','w').write("<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n<string name=\"sa_stop\">fixed</string>\n<float name=\"sa_fixed\" value=\"20.0\" />\n<boolean name=\"cal_intro_seen\" value=\"true\" />\n<boolean name=\"sa_skip_share\" value=\"true\" />\n<boolean name=\"standalone_mode\" value=\"true\" />\n</map>\n")
PY
  put out/cloud.xml $D/shared_prefs/pb4u_spin_cloud_v2.xml; put out/arm.xml $D/shared_prefs/pb4u_spin_arm.xml
  adb shell "rm -f $D/files/diag/spin360.log; find $V -name '*.mp4' -delete 2>/dev/null; mkdir -p $D/files/pb360_standalone_raw; chown $UIDN:$UIDN $D/files/pb360_standalone_raw; restorecon $D/files/pb360_standalone_raw"
  put "$T/timecode.mp4" $D/files/pb360_standalone_raw/raw_360_20261224_103000_000.mp4
  adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1
  local t0=$SECONDS L=""
  while [ $((SECONDS-t0)) -lt 540 ]; do L=$(adb shell "cat $D/files/diag/spin360.log 2>/dev/null" | tr -d '\r'); echo "$L" | grep -qE 'Render (done|FAILED)' && break; sleep 4; done
  echo "$L" | grep -E 'Video:|Render ' | sed 's/^/  app log: /'
  if ! echo "$L" | grep -q 'Render done'; then echo "  FAIL: no finished video"; echo "$L" | tail -5; adb logcat -d | grep -E 'FATAL|AndroidRuntime|SpinRenderer' | tail -15; bad=1; return; fi
  sleep 3; local f; f=$(adb shell "find $V -name '*.mp4'" | tr -d '\r' | head -1); rm -f out/v.mp4
  if [ -z "$f" ] || ! adb pull "$f" out/v.mp4 > /dev/null; then echo "  FAIL: the video was not saved"; bad=1; return; fi
  python3 "$T/measure.py" out/v.mp4 $2 $3 20 || bad=1
}
one classic 0.50 6 "With the fix"
one fsf 0.50 6 "With the fix"
one ramp 0.50 6 "With the fix"
one fastslow 0.50 8 "With the fix"
one super 0.25 6 "With the fix"
adb shell am force-stop $P
adb install -r -g "$2" || bad=1
one classic 0.55 3.6 "Version 1.0.20"
one super 0.32 6.2 "Version 1.0.20"
kill $SRV; echo; [ $bad = 0 ] && echo "OK: all speeds are as planned" || echo "SOMETHING IS WRONG, see above"; exit $bad
