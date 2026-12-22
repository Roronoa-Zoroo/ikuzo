#!/usr/bin/env bash
# Usage: android-motion.sh <package> <output-dir>
# Runs after android-smoke.sh, which has animations turned off to be repeatable. This one turns
# them on, plays every animation in the app, and writes how long Android took to draw each frame
# (motion.txt). Then it plays them again while recording the screen, to look at how they move.
# The numbers are only reported: an emulator without a real graphics chip is slower than a phone,
# so compare them between runs. It fails when JavaScript logs an error or the app crashes; a button
# that is not there (AniList did not answer, say) is only a warning.
set -u
PACKAGE=$1
OUT=$2
REPORT="$OUT/motion.txt"
SETTLE=1.2
LOAD=6
FAILED=0
mkdir -p "$OUT"
: > "$REPORT"

read -r WIDTH HEIGHT < <(adb shell wm size | sed -E 's/.*: ([0-9]+)x([0-9]+).*/\1 \2/')
TAB_Y=$((HEIGHT - HEIGHT / 30))

for SCALE in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb shell settings put global "$SCALE" 1
done
adb logcat -c

# Taps the first element whose text or accessibility label is exactly $1.
tap_on() {
  local BOUNDS
  for _ in 1 2 3; do
    adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1
    BOUNDS=$(adb exec-out cat /sdcard/ui.xml | tr '>' '\n' | grep -E "(text|content-desc)=\"$1\"" \
      | head -n 1 | sed -nE 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p')
    [ -n "$BOUNDS" ] && break
    sleep 1
  done
  if [ -z "$BOUNDS" ]; then
    echo "::warning::Could not find \"$1\" on the screen."
    adb exec-out screencap -p > "$OUT/motion-missing-$(echo "$1" | tr -c 'A-Za-z0-9\n' '-').png"
    return 1
  fi
  # shellcheck disable=SC2086 # four numbers
  set -- $BOUNDS
  X=$((($1 + $3) / 2))
  Y=$((($2 + $4) / 2))
  frames_reset
  adb shell input tap "$X" "$Y"
}

# Drags from $1,$2 to $3,$4 (tenths of the width and height) in $5 ms.
drag() {
  adb shell input swipe "$((WIDTH * $1 / 10))" "$((HEIGHT * $2 / 10))" "$((WIDTH * $3 / 10))" "$((HEIGHT * $4 / 10))" "$5"
}

frames_reset() {
  adb shell dumpsys gfxinfo "$PACKAGE" reset > /dev/null
}

# Writes the frame times since frames_reset under the name $1.
frames() {
  sleep "$SETTLE"
  adb shell dumpsys gfxinfo "$PACKAGE" | awk -v name="$1" '
    /^Total frames rendered:/ && !total { total = $4 }
    /^Janky frames:/ && !janky { janky = $3 " " $4 }
    /^50th percentile:/ && !p50 { p50 = $3 }
    /^90th percentile:/ && !p90 { p90 = $3 }
    /^99th percentile:/ && !p99 { p99 = $3 }
    END { printf "%-24s frames %4d  slow %-14s 50%% %-6s 90%% %-6s 99%% %s\n", name, total, janky, p50, p90, p99 }
  ' >> "$REPORT"
}

open() {
  adb shell am start -W -a android.intent.action.VIEW -d "ikuzo://$1" "$PACKAGE" > /dev/null
}

back() {
  adb shell input keyevent KEYCODE_BACK
}

play() {
  # Home and the bottom tabs.
  adb shell input tap "$((WIDTH / 10))" "$TAB_Y"
  sleep "$SETTLE"
  frames_reset
  for TAB in 1 2 3 4 0; do
    adb shell input tap "$((WIDTH * (2 * TAB + 1) / 10))" "$TAB_Y"
    sleep 0.6
  done
  frames "bottom tabs"

  tap_on "Open menu" && frames "side menu opens"
  frames_reset
  adb shell input tap "$((WIDTH * 95 / 100))" "$((HEIGHT / 2))"
  frames "side menu closes"

  frames_reset
  drag 8 5 2 5 200
  frames "swipe between lists"
  drag 2 5 8 5 200
  sleep "$SETTLE"

  # A show: page slide-in, tab swipes, a row that scrolls sideways, header while scrolling.
  frames_reset
  open "anime/anilist/21"
  frames "show page opens"
  sleep "$LOAD"
  for STEP in Episodes Notes; do
    frames_reset
    drag 8 8 2 8 250
    frames "swipe to $STEP"
    sleep "$LOAD"
  done
  tap_on "EPISODES" && frames "tap to Episodes"
  tap_on "MAIN" && frames "tap to Main"
  frames_reset
  for _ in 1 2; do drag 5 8 5 3 150; sleep 0.7; done
  for _ in 1 2; do drag 5 3 5 8 150; sleep 0.7; done
  frames "show page scrolls"

  # The update sheet, then the confirmation bar (twice: a second one replaces the first).
  if tap_on "ADD TO LIST"; then
    frames "update sheet opens"
    tap_on "Watching"
    tap_on "Save" && frames "update sheet closes"
  fi
  back
  sleep "$SETTLE"
  for NTH in first second; do
    tap_on "More options" && frames "options open ($NTH)"
    tap_on "\+1 episode" && frames "confirmation bar ($NTH)"
  done
  tap_on "UNDO" && frames "undo"

  # A long list.
  open "browse/popular"
  sleep "$LOAD"
  frames_reset
  for _ in 1 2 3; do drag 5 8 5 2 120; sleep 0.8; done
  for _ in 1 2; do drag 5 2 5 8 120; sleep 0.8; done
  frames "long list scrolls"
  back
  sleep "$SETTLE"

  # Leave the list as it was, for the second round.
  tap_on "More options"
  sleep "$SETTLE"
  tap_on "Delete anime"
  sleep "$SETTLE"
  tap_on "(REMOVE|Remove|DELETE|Delete)"
  sleep "$SETTLE"
}

echo "Cold start (ms)" >> "$REPORT"
for _ in 1 2 3; do
  adb shell am force-stop "$PACKAGE"
  sleep 2
  adb shell am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER "$PACKAGE" \
    | grep TotalTime >> "$REPORT"
  sleep "$LOAD"
done

play
cat "$REPORT"

# Second round, recorded (screenrecord stops by itself after 180 s).
cp "$REPORT" "$OUT/motion-measured.txt"
adb shell screenrecord --bit-rate 6000000 /sdcard/motion.mp4 &
RECORDER=$!
sleep 1
play
adb shell pkill -INT screenrecord
wait "$RECORDER"
sleep 2
adb pull /sdcard/motion.mp4 "$OUT/motion.mp4" > /dev/null
mv "$OUT/motion-measured.txt" "$REPORT"

adb logcat -d > "$OUT/motion-logcat.txt"
if grep -qE "E ReactNativeJS|E unknown:ReactNative|FATAL EXCEPTION" "$OUT/motion-logcat.txt"; then
  echo "::error::Errors were logged while animations played. See motion-logcat.txt in the smoke-test artifact."
  grep -E "E ReactNativeJS|E unknown:ReactNative|FATAL EXCEPTION" "$OUT/motion-logcat.txt" | head -n 40
  FAILED=1
fi
exit "$FAILED"
