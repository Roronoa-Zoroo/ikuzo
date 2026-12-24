"""Temporary: starts the hold test on Home again and again, and keeps what is on screen when Home is not."""

import subprocess
import sys
import time

sys.path.insert(0, ".github/scripts")
from full_lists import SIZES, adb, fill_lists, launch, shell

PACKAGE = "io.github.roronoazoroo.ikuzo"
bad = 0
for scale in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"):
    shell(f"settings put global {scale} 1")
for turn in range(4):
    adb("uninstall", PACKAGE)
    adb("install", "-r", "apk/app.apk")
    shell("logcat -c")
    shell(f"am start -W -n {PACKAGE}/.MainActivity")
    time.sleep(12)
    adb("root")
    time.sleep(4)
    adb("wait-for-device")
    fill_lists(PACKAGE)
    launch(PACKAGE, 15)
    shell("uiautomator dump /sdcard/ui.xml")
    ui = shell("cat /sdcard/ui.xml")
    good = f"WATCHING ({SIZES['watching']})" in ui
    print("TURN", turn, "ok" if good else "BAD", shell("dumpsys window | grep mCurrentFocus").strip(), flush=True)
    if not good:
        bad += 1
        with open(f"out/{turn}.png", "wb") as picture:
            picture.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, check=False).stdout)
        for name, text in (("ui.xml", ui), ("logcat.txt", shell("logcat -d")), ("exit.txt", shell(f"dumpsys activity exit-info {PACKAGE}"))):
            with open(f"out/{turn}-{name}", "w", encoding="utf-8") as file:
                file.write(text)
sys.exit(1 if bad else 0)
