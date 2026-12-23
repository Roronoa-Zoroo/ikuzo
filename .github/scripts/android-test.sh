#!/usr/bin/env bash
# Usage: android-test.sh <part> <apk-dir> <package> <output-dir>
# Installs the APK on the running emulator and runs one part of the emulator test. The build runs
# all parts at the same time, each on an emulator of its own (see android-apk.yml).
set -eu
PART=$1
APK_DIR=$2
PACKAGE=$3
OUT=$4
SCRIPTS=$(dirname "$0")
mkdir -p "$OUT"
adb install -r "$(ls "$APK_DIR"/*.apk | head -n 1)"

case "$PART" in
  screens) bash "$SCRIPTS/android-smoke.sh" "$PACKAGE" "$OUT" ;;
  motion) bash "$SCRIPTS/android-motion.sh" "$PACKAGE" "$OUT" ;;
  system) bash "$SCRIPTS/android-system.sh" "$PACKAGE" "$OUT" ;;
  lists) python3 "$SCRIPTS/android-lists.py" "$PACKAGE" "$OUT" "$APK_DIR"/*.apk release/*.apk ;;
  swipes-*) python3 "$SCRIPTS/android-swipes.py" "$PACKAGE" "$OUT" "${PART#swipes-}" ;;
  *)
    echo "::error::Unknown part: $PART"
    exit 1
    ;;
esac
