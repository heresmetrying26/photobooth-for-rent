#!/bin/bash
# run-android.sh <360 Arm Cam apk> <booth apk>    APP=old|new
export PHONE_PORT=9000; . tests/360-reconnect/common.sh; ID=com.photobooth4u.spinarm
adb() { timeout 120 adb "$@"; }      # a simulated phone that stops answering must not hold up the run
adb root; sleep 5; adb wait-for-device; adb install -r -g "$1"; adb install -r -g "$2"
adb logcat -G 16M; command adb logcat -v time > logcat.txt & LOG=$!
adb shell settings put secure show_ime_with_hard_keyboard 0; adb shell settings put global hide_error_dialogs 1; adb shell settings put secure anr_show_background 0
# The simulated phone is slow after starting, and its home screen then "isn't responding" on top of the app
sleep 45; adb shell am force-stop com.google.android.apps.nexuslauncher
adb forward tcp:9000 tcp:47777
flow() { local f=$1; if "$HOME/.maestro/bin/maestro" test "$O/android/$f.yaml" > "log-$f-$RANDOM.txt" 2>&1; then echo "flow $f ok"; else echo "flow $f FAILED"; tail -20 $(ls -t log-$f-*.txt | head -1); adb exec-out screencap -p > "fail-$f-$RANDOM.png"; return 1; fi; }
front() { adb shell am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n $ID/com.photobooth4u.booth.SpinArmGateActivity > /dev/null; }      # what a tap on the app icon sends
top() { adb shell dumpsys activity activities | grep -m1 -oE "ResumedActivity.*" | grep -oE "[A-Za-z0-9_.]+/[A-Za-z0-9_.]+" | head -1; }
shot() { adb exec-out screencap -p > "$1.png"; }

echo "##### 0. phone alone, first video on the Sharing Station"
flow 1-activate && flow 3-spin; setup "app activated and a video recorded" $?; [ $broken = 1 ] && finish
ctl open; wait_for 20 station "s.files===1"; setup "Sharing Station shows the video" $?
V=http://127.0.0.1:9000; shot q0-qr; guest "QR on the phone: a guest opens, plays and saves the video" q0-qr $V; guest "QR on the Sharing Station: the same" station

echo "##### 1. the Wi-Fi drops for 25 seconds"
adb shell svc wifi disable; ctl 'cut?link=station' > /dev/null; sleep 12
is station "s.lost"; result "Sharing Station says that the connection is lost" $?; ctl 'shot?name=a1-station-lost' > /dev/null
sleep 13; adb shell svc wifi enable; ctl 'join?link=station' > /dev/null
wait_for 20 station "!s.lost&&/item/.test(s.count)"; result "Wi-Fi back: Sharing Station works again" $?
flow 3-spin; wait_for 30 station "s.files===2"; result "the next guest's video arrives after the Wi-Fi drop" $?
shot q1-qr; guest "after the Wi-Fi drop: QR on the phone works" q1-qr $V; guest "after the Wi-Fi drop: QR on the Sharing Station works" station

echo "##### 2. another app, then the phone locked, 60 seconds"
adb shell am start -a android.settings.SETTINGS > /dev/null; sleep 5; adb shell input keyevent 223; sleep 50
adb shell input keyevent 224; adb shell wm dismiss-keyguard; sleep 2; front; sleep 6; shot a2-back
echo "on top: $(top)"; top | grep -qE "SpinArmActivity|SpinQuickShareActivity"; result "phone unlocked and the app icon tapped: the 360 screen is still there" $?
n=0; for i in 1 2 3; do adb shell am start -a android.settings.SETTINGS > /dev/null; sleep 4; b=$(top); front; sleep 4; a=$(top); echo "  $b -> icon -> $a"; echo "$a" | grep -qE "SpinArmActivity|SpinQuickShareActivity" && n=$((n+1)); done
[ $n = 3 ]; result "another app, then the app icon, three times: the 360 screen is still there ($n of 3)" $?
top | grep -q Gate && { "$HOME/.maestro/bin/maestro" test "$T/open-again.yaml" > log-open.txt 2>&1 || tail -8 log-open.txt; }      # go on with the story
wait_for 20 station "!s.lost&&/item/.test(s.count)"; result "back from the lock screen: Sharing Station works" $?
flow 3-spin; wait_for 30 station "s.files>=3"; result "the next guest's video arrives after the lock" $?
shot q2-qr; guest "after the lock: QR on the phone works" q2-qr $V; guest "after the lock: QR on the Sharing Station works" station
ctl 'shot?name=a2-station' > /dev/null

echo "##### 3. paired with the laptop"
LAPTOP=1; P=$(ctl laptop | node -pe 'JSON.parse(require("fs").readFileSync(0)).path'); echo "laptop path ${P:0:8}..."
adb shell am force-stop $ID; F=/data/data/$ID/shared_prefs/pb4u_spin_arm.xml
adb shell cat $F | grep -v -E 'send_url|standalone_mode|</map>' > prefs.xml
echo "<string name=\"send_url\">http://10.0.2.2:8141$P</string><boolean name=\"standalone_mode\" value=\"false\" /></map>" >> prefs.xml
adb shell "cat > $F" < prefs.xml; front
wait_for 40 desk "$FRESH"; setup "laptop and phone are connected" $?; shot a3-paired

echo "##### 4. the booth Wi-Fi has no internet, mobile data is on (the laptop is only on the Wi-Fi)"
adb shell iptables -I OUTPUT ! -o wlan0 -d 10.0.2.2 -p tcp --dport 8141 -j REJECT; setup "mobile data cannot reach the laptop" $?
adb shell svc data enable; adb shell svc wifi disable; sleep 15
for k in captive_portal_http_url captive_portal_https_url captive_portal_fallback_url captive_portal_other_fallback_urls; do adb shell settings put global $k http://10.0.2.2:9/x; done
adb shell svc wifi enable; sleep 45
adb shell dumpsys connectivity > conn.txt; N=$(sed -n 's/^Active default network: *//p' conn.txt | head -1); L=$(grep -E "NetworkAgentInfo.*network\{$N\}" conn.txt | head -1); echo "default network: $N ${L:0:200}"
echo "$L" | grep -qi "MOBILE\|CELLULAR"; setup "Android uses mobile data as its main network" $?
adb shell ip -4 addr show wlan0 | grep -q inet; setup "and is still connected to the booth Wi-Fi" $?
wait_for 20 desk "$FRESH"; result "Wi-Fi without internet: the phone still finds the laptop" $?; shot a4-no-internet
is desk "s.at&&s.now-s.at<4000" && { sleep 20; is desk "$FRESH"; result "and stays connected" $?; }
adb shell iptables -D OUTPUT ! -o wlan0 -d 10.0.2.2 -p tcp --dport 8141 -j REJECT
for k in captive_portal_http_url captive_portal_https_url captive_portal_fallback_url captive_portal_other_fallback_urls; do adb shell settings delete global $k; done
adb shell svc wifi disable; sleep 4; adb shell svc wifi enable; wait_for 60 desk "$FRESH"; setup "connected again on normal Wi-Fi" $?

echo "##### 5. the laptop disappears while a clip is recorded, and comes back a minute later"
B=$(ctl desk | node -pe 'JSON.parse(require("fs").readFileSync(0)).clips.length'); sleep 5; ctl 'cmd?c=start'; wait_for 15 desk "s.state==='recording'"; setup "recording started from the laptop" $?
ctl 'cut?link=laptop' > /dev/null; sleep 60; shot a5-laptop-gone; ctl 'join?link=laptop' > /dev/null
wait_for 30 desk "$FRESH"; result "laptop back: connected again" $?
wait_for 60 desk "s.clips.length>$B"; result "and the clip arrives by itself" $?; ctl desk; echo

echo "##### 5b. the QR screen stays open while the Wi-Fi address changes, goes away and comes back"
LAPTOP=; adb shell am force-stop $ID; sed 's/name="standalone_mode" value="false"/name="standalone_mode" value="true"/' prefs.xml > prefs2.xml; adb shell "cat > $F" < prefs2.xml; front
adb shell svc data disable; sleep 3; adb shell ip link set eth0 down      # the simulated mobile data, which looks like a cable here
if flow 3-spin; then
  sleep 3; W=$(adb shell ip -4 -o addr show wlan0 | grep -oE "inet [0-9.]+" | cut -c6-); shot q3-qr; qr_is "the QR has the phone's Wi-Fi address ($W)" q3-qr "s.host==='$W'"; guest "and works" q3-qr $V
  adb shell ip addr add 192.168.77.5/24 dev wlan0; sleep 5;      # the app prefers a 192.168 address; taking the old one away would end the Wi-Fi
  shot q4-new-address
  qr_is "another Wi-Fi address: the open QR follows by itself" q4-new-address "s.host==='192.168.77.5'"
  adb shell svc wifi disable; sleep 6; shot q5-no-wifi; qr_is "no Wi-Fi: no dead QR on the screen" q5-no-wifi "s.qr===''"
  adb shell svc wifi enable; sleep 25; shot q6-back; guest "Wi-Fi back: the QR comes back and works" q6-back $V
else setup "a video for the QR checks" 1; fi
adb shell ip link set eth0 up; adb shell svc data enable

echo "##### 6. booth app: Android closes the booth page behind the 360 screen"
BID=com.photobooth4u.booth
# "Don't keep activities": Android closes every screen that is covered, as it does when it is short of memory. Read only at start-up.
adb shell settings put global always_finish_activities 1; sleep 10; adb shell sync; adb shell setprop sys.boot_completed 0; adb shell stop; sleep 3; adb shell start
for i in $(seq 1 60); do [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ] && break; sleep 3; done
sleep 40; adb shell am force-stop com.google.android.apps.nexuslauncher; adb shell wm dismiss-keyguard
adb shell am start -n $BID/.MainActivity > /dev/null; sleep 25
curl -s -m 5 http://127.0.0.1:9000/station/list | grep -q '"ok"'; setup "booth app shares on the Wi-Fi" $?
adb shell am start -n $BID/.SpinArmActivity; sleep 15; shot a6-booth-360
adb shell dumpsys activity activities > act.txt; grep -E "Hist .*photobooth4u" act.txt | sort -u | head -4
grep -A60 "Hist .*booth/.MainActivity" act.txt | grep -m1 -E "state=|mState=" ; grep -A60 "Hist .*booth/.MainActivity" act.txt | grep -m1 "state=" | grep -q DESTROY; closed=$?
ok=1; for i in 1 2 3 4 5 6 7 8; do curl -s -m 5 http://127.0.0.1:9000/station/list | grep -q '"ok"' && ok=0 && break; sleep 2; done
if [ $closed = 0 ]; then result "Sharing Station still gets answers with the booth page closed" $ok; else echo "NOT SIMULATED: this Android kept the booth page open, so the restart of its server was not tried"; fi
adb shell am force-stop $BID; adb shell am start -n $BID/.MainActivity > /dev/null; sleep 25
adb shell am start -n $BID/.SpinQuickShareActivity --es local_path /e/x/p/y.mp4 > /dev/null; sleep 20; shot q7-qr-over-booth
ok=1; for i in 1 2 3 4 5; do curl -s -m 5 $V/station/list | grep -q '"ok"' && ok=0 && break; sleep 2; done
if [ $closed = 0 ]; then result "the same with the QR screen open" $ok; fi
finish
