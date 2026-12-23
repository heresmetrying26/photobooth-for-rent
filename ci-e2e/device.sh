set -uo pipefail
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb logcat -c
adb shell am instrument -w com.photobooth4u.booth.test/androidx.test.runner.AndroidJUnitRunner | tee results/instrument.txt
adb logcat -d | grep -E 'E2E|AndroidRuntime|TestRunner|pb4u|SpinDiag|MediaCodec.*rror' | tail -80 > results/logcat.txt
mkdir -p out
for f in $(adb shell run-as com.photobooth4u.booth ls files/e2e | tr -d '\r' | grep -E '^[a-g]_.*\.mp4$'); do adb exec-out run-as com.photobooth4u.booth cat files/e2e/$f > out/$f; done
ls -l out
