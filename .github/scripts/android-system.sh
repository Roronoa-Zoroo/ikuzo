#!/usr/bin/env bash
# Usage: android-system.sh <package> <output-dir>
# Checks what the app relies on Android for:
# - a page that failed without a connection says so, and loads by itself when the connection is back.
# - Settings offers reminders on time while Android withholds the permission, and only then.
# - Android's backup takes the list along, but not sign-ins or pages saved for offline use.
set -u
PACKAGE=$1
OUT=$2
START_WAIT=20
PAGE_WAIT=8
FAILED=0
mkdir -p "$OUT"

fail() {
  echo "::error::$1"
  FAILED=1
}

open() {
  adb shell am start -W -a android.intent.action.VIEW -d "ikuzo://$1" "$PACKAGE" > /dev/null
  sleep "$PAGE_WAIT"
}

# Succeeds when the text $1 is on the screen. The screen is kept as $2.png.
shows() {
  adb exec-out screencap -p > "$OUT/$2.png"
  adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1
  adb exec-out cat /sdcard/ui.xml | grep -q "text=\"$1"
}

adb logcat -c
adb shell monkey -p "$PACKAGE" -c android.intent.category.LAUNCHER 1 > /dev/null
sleep "$START_WAIT"
# Also saves this page for offline use, for the backup check below.
open "anime/anilist/21"

echo "Connection"
adb shell cmd connectivity airplane-mode enable
# The connection stays up for a moment longer, sometimes long enough to load a page.
for _ in $(seq 20); do
  adb shell dumpsys connectivity | grep -q "Active default network: none" && break
  sleep 1
done
sleep 1
open "browse/top"
shows "Could not connect" offline || fail "Without a connection, a page does not say so."
adb shell cmd connectivity airplane-mode disable
sleep 20
if shows "Could not connect" online || ! shows "★" online; then
  fail "A page that failed does not load when the connection is back."
fi

echo "Reminders"
read -r WIDTH HEIGHT < <(adb shell wm size | sed -E 's/.*: ([0-9]+)x([0-9]+).*/\1 \2/')
# Opens Settings and scrolls down to its end, or until the button is there. Screens are kept as $1-*.png.
offers_reminders() {
  open settings
  for STEP in 1 2 3 4 5 6; do
    shows "Get reminders on time" "$1-$STEP" && return 0
    adb shell input swipe "$((WIDTH / 2))" "$((HEIGHT * 7 / 10))" "$((WIDTH / 2))" "$((HEIGHT * 3 / 10))" 800
    sleep 2
  done
  return 1
}
offers_reminders reminders-late || fail "Settings does not offer reminders on time."
adb shell input keyevent KEYCODE_BACK
adb shell appops set "$PACKAGE" SCHEDULE_EXACT_ALARM allow
sleep 3
if offers_reminders reminders-allowed; then
  fail "Settings still offers reminders on time with the permission."
fi
# The end of Settings has to be on the screen, or the button was not looked for everywhere.
shows "Source code on GitHub" reminders-end || fail "Settings was not scrolled to its end."

echo "Backup"
# The test transport keeps the backup on the emulator, where it can be read.
adb root > /dev/null
adb wait-for-device
sleep 3
adb shell input keyevent KEYCODE_HOME
sleep 3
adb shell bmgr enable true
adb shell bmgr transport com.android.localtransport/.LocalTransport
adb shell bmgr backupnow "$PACKAGE" | tee "$OUT/backup.txt"
adb shell "find /data/data/com.android.localtransport /data/user_de/0/com.android.localtransport /cache/backup -type f -name '*$PACKAGE*' 2>/dev/null" \
  | tr -d '\r' | while read -r FILE; do adb exec-out cat "$FILE"; done > "$OUT/backup.tar"
grep -aoE "(f|sp|db|r)/[A-Za-z0-9_./-]+" "$OUT/backup.tar" | grep -E "SQLite|^sp/" | sort -u | tee "$OUT/backup-files.txt"
rm "$OUT/backup.tar"
adb shell ls "/data/data/$PACKAGE/files/SQLite" | tee "$OUT/databases.txt"
grep -q "ikuzo-pages.db" "$OUT/databases.txt" || fail "Pages are not saved for offline use."
grep -q "SQLite/ikuzo-library.db" "$OUT/backup-files.txt" || fail "Android's backup leaves out the list."
grep -q "SQLite/ExpoSQLiteStorage" "$OUT/backup-files.txt" || fail "Android's backup leaves out the account."
if grep -qE "ikuzo-pages|SecureStore" "$OUT/backup-files.txt"; then
  fail "Android's backup includes sign-ins or saved pages."
fi

adb logcat -d > "$OUT/logcat.txt"
if grep -qE "FATAL EXCEPTION|E ReactNativeJS" "$OUT/logcat.txt"; then
  grep -E -A15 "FATAL EXCEPTION|E ReactNativeJS" "$OUT/logcat.txt" | head -n 60
  fail "The app crashed or logged an error."
fi
exit "$FAILED"
