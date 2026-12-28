#!/bin/bash
set -u
here=$1; apk=$2; out=$3; variant=$4; image=$5
mkdir -p "$out"
if curl -sS -m 5 https://sentry.io >/dev/null 2>&1 || curl -sS -m 5 http://1.1.1.1 >/dev/null 2>&1; then
  echo 'The test area can still reach the internet; stopping.'; exit 97
fi
echo "sealed: interfaces $(ip -o link | cut -d: -f2 | tr -d '\n')"
node "$here/receiver.cjs" "$out" & receiver=$!
emulator -avd sentrytest -no-window -no-audio -no-boot-anim -no-snapshot -no-metrics \
  -gpu swiftshader_indirect -camera-back none -camera-front none -memory 4096 -cores 3 \
  > "$out/emulator.log" 2>&1 & emu=$!
sleep 3; kill -0 $emu 2>/dev/null || { echo 'emulator stopped at once'; tail -20 "$out/emulator.log"; exit 98; }
timeout 120 adb wait-for-device || { tail -20 "$out/emulator.log"; exit 98; }
for _ in $(seq 150); do
  [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break; sleep 2
done
[ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ] || { echo 'emulator did not start'; tail -20 "$out/emulator.log"; exit 98; }
sleep 10
for s in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $s 0; done
for _ in 1 2 3; do adb install -r "$apk" 2>&1 | tail -1 | tee "$out/install.log"; grep -q Success "$out/install.log" && break; sleep 10; done
node "$here/drive.cjs" "$out"; status=$?
echo "driver exit $status; app calls the stand-in API answered: $(wc -l < "$out/api.log")"
if [ $status -ne 0 ]; then
  adb logcat -d -t 400 | grep -E 'ReactNativeJS|AndroidRuntime|FATAL|Sentry' | tail -30
fi
node "$here/analyse.cjs" "$out/capture.jsonl" "$variant"
kill $receiver $emu 2>/dev/null
exit $status
