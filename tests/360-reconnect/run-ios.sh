#!/bin/bash
# run-ios.sh <SpinArm360.app>    APP=old|new  SIM=<simulator id>
A="$(cd "$1" && pwd)"; . tests/360-reconnect/common.sh; ID=com.photobooth4u.spinarm      # common.sh changes the folder
xcrun simctl install "$SIM" "$A"; xcrun simctl privacy "$SIM" grant all $ID
flow() { local f=$1; if "$HOME/.maestro/bin/maestro" --device "$SIM" test "$O/ios/$f.yaml" > "log-$f-$RANDOM.txt" 2>&1; then echo "flow $f ok"; else echo "flow $f FAILED"; tail -20 $(ls -t log-$f-*.txt | head -1); shot "fail-$f-$RANDOM"; return 1; fi; }
shot() { xcrun simctl io "$SIM" screenshot "$1.png" > /dev/null 2>&1; }
D() { echo "$(xcrun simctl get_app_container "$SIM" $ID data)/Library/Application Support/pb4u-internal/pb360_pending"; }
stop() { xcrun simctl terminate "$SIM" $ID; }
start() { xcrun simctl launch "$SIM" $ID; }
clip() { stop; mkdir -p "$(D)/standalone"; cp "$O/spin.mp4" "$(D)/standalone/raw_360_$(date +%s).mp4"; }

echo "##### 0. phone alone, first video on the Sharing Station"
flow 1-activate || flow 1-activate; setup "app activated" $?; [ $broken = 1 ] && finish
clip; start; sleep 15; ctl open; wait_for 480 station "s.files===1"; setup "Sharing Station shows the video" $?

echo "##### 1. the Wi-Fi drops for 25 seconds"
ctl 'cut?link=station' > /dev/null; sleep 12; is station "s.lost"; result "Sharing Station says that the connection is lost" $?; ctl 'shot?name=i1-station-lost' > /dev/null
sleep 13; ctl 'join?link=station' > /dev/null; wait_for 20 station "!s.lost&&/item/.test(s.count)"; result "Wi-Fi back: Sharing Station works again" $?

echo "##### 2. another app for 40 seconds; iOS takes the connection away meanwhile (forced in this test build)"
xcrun simctl launch "$SIM" com.apple.mobilesafari; gone=1
for i in $(seq 1 20); do sleep 3; curl -s -m 4 http://127.0.0.1:47777/station/list | grep -q '"ok"' || { gone=0; break; }; done; [ $gone = 0 ]; setup "the phone does not answer in the background" $?
sleep 30; start; sleep 5; shot i2-back
wait_for 25 station "!s.lost&&/item/.test(s.count)"; result "back in the app: Sharing Station works" $?; ctl 'shot?name=i2-station' > /dev/null

echo "##### 3. the app closed and opened, next guest's video"
clip; flow 3-qr; setup "QR screen open" $?; wait_for 60 station "s.files===2"; result "the next guest's video arrives" $?
V=http://127.0.0.1:47777; shot q3-qr; guest "QR on the phone: a guest opens, plays and saves the video" q3-qr $V; guest "QR on the Sharing Station: the same" station
xcrun simctl launch "$SIM" com.apple.mobilesafari; sleep 12; xcrun simctl launch "$SIM" $ID; sleep 5; shot q4-qr-back
guest "another app and back: the QR on the phone still works" q4-qr-back $V; guest "and the one on the Sharing Station" station

echo "##### 4. paired with the laptop, which is away for a minute while a clip waits"
stop; LAPTOP=1; P=$(ctl laptop | node -pe 'JSON.parse(require("fs").readFileSync(0)).path')
xcrun simctl spawn "$SIM" defaults write $ID pb4u_spin_arm_url "http://127.0.0.1:8141$P"; xcrun simctl spawn "$SIM" defaults write $ID pb4u_spin_standalone_mode -bool false
start; wait_for 60 desk "$FRESH"; setup "laptop and phone are connected" $?; shot i4-paired
stop; cp "$O/spin.mp4" "$(D)/20261229_120000_360.mp4"; ctl 'cut?link=laptop' > /dev/null; start; sleep 60; shot i4-laptop-gone
ctl 'join?link=laptop' > /dev/null; wait_for 30 desk "$FRESH"; result "laptop back: connected again" $?
wait_for 60 desk "s.clips.length===1"; result "and the clip arrives by itself" $?; ctl desk; echo; shot i4-done
finish
