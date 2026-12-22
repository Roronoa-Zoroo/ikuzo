#!/usr/bin/env bash
# Usage: android-smoke.sh <apk-dir> <package> <output-dir>
# Installs the APK, launches it, taps through the bottom tabs, swipes between
# lists, opens every other screen by deep link, and fails on any JavaScript
# error or native crash, or if the app is no longer running. A screenshot of
# each step is saved for review.
set -u
APK_DIR=$1
PACKAGE=$2
OUT=$3
START_WAIT=20
TAB_WAIT=8
PAGE_WAIT=8
SWIPE_WAIT=3
FAILED=0
# Screens outside the tab bar, as ikuzo:// paths.
PAGES="anime/anilist/21 character/anilist/40 characters/anilist/21 characters/mal/21 search settings seasonal continue favorites recommendations browse/popular"
mkdir -p "$OUT"

adb install -r "$(ls "$APK_DIR"/*.apk | head -n 1)"
adb logcat -c
adb shell monkey -p "$PACKAGE" -c android.intent.category.LAUNCHER 1
sleep "$START_WAIT"
adb exec-out screencap -p > "$OUT/0-launch.png"

# Bottom tab bar: five equal-width tabs along the bottom edge of the screen.
read -r WIDTH HEIGHT < <(adb shell wm size | sed -E 's/.*: ([0-9]+)x([0-9]+).*/\1 \2/')
TAB_Y=$((HEIGHT - HEIGHT / 30))
for TAB in 0 1 2 3 4; do
  X=$((WIDTH * (2 * TAB + 1) / 10))
  adb shell input tap "$X" "$TAB_Y"
  sleep "$TAB_WAIT"
  adb exec-out screencap -p > "$OUT/tab-$TAB.png"
done

# Swipe from horizontal position $1 to $2 (fractions of the width, in tenths) across the middle of the screen.
swipe() {
  adb shell input swipe "$((WIDTH * $1 / 10))" "$((HEIGHT / 2))" "$((WIDTH * $2 / 10))" "$((HEIGHT / 2))" 300
  sleep "$SWIPE_WAIT"
}

# Home: swipe to the next list and back.
adb shell input tap "$((WIDTH / 10))" "$TAB_Y"
sleep "$SWIPE_WAIT"
swipe 8 2
adb exec-out screencap -p > "$OUT/home-swiped.png"
swipe 2 8

for PAGE in $PAGES; do
  NAME=$(echo "$PAGE" | tr / -)
  adb shell am start -W -a android.intent.action.VIEW -d "ikuzo://$PAGE" "$PACKAGE" > /dev/null
  sleep "$PAGE_WAIT"
  adb exec-out screencap -p > "$OUT/page-$NAME.png"
  if [ "$PAGE" = "anime/anilist/21" ]; then
    # Its first tab has to be on screen, not only the banner above it.
    adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1
    if ! adb exec-out cat /sdcard/ui.xml | grep -q 'text="ADD TO LIST"'; then
      echo "::error::A show opened without its content."
      FAILED=1
    fi
    # A show's tabs: swipe to Episodes and Notes.
    for STEP in 1 2; do
      swipe 8 2
      adb exec-out screencap -p > "$OUT/page-$NAME-tab-$STEP.png"
    done
  fi
  adb shell input keyevent KEYCODE_BACK
  sleep "$SWIPE_WAIT"
done
adb exec-out screencap -p > "$OUT/z-after-back.png"

adb logcat -d > "$OUT/logcat.txt"

echo "::group::Crash and JavaScript log lines"
grep -E "FATAL EXCEPTION|AndroidRuntime: |ReactNativeJS|unknown:ReactNative|libc  *: Fatal|DEBUG   :" "$OUT/logcat.txt" \
  | grep -vE "START com.android.internal|Using default boot image|Leaving lock profiling|Calling main entry|VM exiting" \
  | head -n 300
echo "::endgroup::"

if grep -qE "E ReactNativeJS|E unknown:ReactNative" "$OUT/logcat.txt"; then
  echo "::error::JavaScript errors were logged. See the log above or the smoke-test artifact."
  FAILED=1
fi
if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then
  echo "::error::The app crashed (FATAL EXCEPTION)."
  FAILED=1
fi
if ! adb shell pidof "$PACKAGE" > /dev/null; then
  echo "::error::The app is no longer running."
  FAILED=1
fi
if [ "$FAILED" -eq 0 ]; then
  echo "App launched, every screen opened, no errors logged."
fi
exit "$FAILED"
