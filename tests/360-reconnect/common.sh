# Shared by run-android.sh and run-ios.sh
T="$PWD/tests/360-reconnect"; O="$PWD/tests/360-online-phone"; R="$PWD"; C=http://127.0.0.1:8140; bad=0; broken=0
export NODE_PATH="$PWD/node_modules" PB_PORT=8131 MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DRIVER_STARTUP_TIMEOUT=600000
mkdir -p shots; node "$O/server.mjs" > shots/server.log 2>&1 & P1=$!
node "$T/rig.mjs" > shots/rig.log 2>&1 & P2=$!
cd shots; ln -sfn "$R/node_modules" node_modules
ctl() { curl -s -m 25 "$C/$1"; }
# is <name in the state> <js test on s> : asks once.   wait_for <seconds> <station|desk> <js test on s>
is() { ctl "$1" | node -e "let s;try{s=JSON.parse(require('fs').readFileSync(0))}catch{process.exit(1)};process.exit(s&&!s.error&&($2)?0:1)"; }
wait_for() { local end=$((SECONDS+$1)); while [ $SECONDS -lt $end ]; do is "$2" "$3" && return 0; sleep 1; done; return 1; }
# result <what> <0|1> : a check on the app.   setup <what> <0|1> : the simulation itself was not as intended, so its checks mean nothing
result() { if [ "$2" = 0 ]; then echo "RESULT $APP | PASS | $1"; else echo "RESULT $APP | FAIL | $1"; bad=1; ctl station; echo; [ -n "$LAPTOP" ] && ctl desk; echo; fi; }
setup() { if [ "$2" = 0 ]; then echo "SETUP ok: $1"; else echo "SETUP BROKEN: $1"; broken=1; fi; }
# guest <what> <station|picture> [via] : scans the QR, opens it, plays and saves the video.   qr_is <what> <picture> <js test on s> : only reads it
guest() { local s; s=$(curl -s -m 90 "$C/scan?from=$2&via=$3"); echo "  $s"; echo "$s" | node -e "const s=JSON.parse(require('fs').readFileSync(0));process.exit(s.opens&&s.plays&&s.saved>20000?0:1)"; result "$1" $?; }
qr_is() { local s; s=$(curl -s -m 30 "$C/scan?from=$2&read=1"); echo "  $s"; echo "$s" | node -e "const s=JSON.parse(require('fs').readFileSync(0));process.exit(($3)?0:1)"; result "$1" $?; }
# laptop desk must have been heard less than 4 s ago
FRESH='s.at&&s.now-s.at<4000'
finish() {
  node "$O/pictures-to-log.mjs"; rm -f node_modules; kill $P1 $P2 $LOG 2>/dev/null
  [ $broken = 1 ] && { echo "The simulation did not run as intended"; exit 1; }
  if [ "$APP" = old ]; then echo "Old app: its failures above are the errors being fixed"; exit 0; fi
  [ $bad = 0 ] && echo "OK: the 360 devices come back by themselves"; exit $bad
}
