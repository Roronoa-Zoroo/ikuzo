"""Temporary: updates v0.1.90 to the same app signed with the new key, on one Android version."""

import subprocess
import sys
import time

sys.path.insert(0, ".github/scripts")
from full_lists import SIZES, adb, fill_lists, launch, shell

PACKAGE = "io.github.roronoazoroo.ikuzo"
OLD, NEW = "old/app.apk", "new/app.apk"
API = int(shell("getprop ro.build.version.sdk"))
problems = []


def install(apk):
    done = subprocess.run(["adb", "install", "-r", apk], capture_output=True, text=True, check=False)
    answer = (done.stdout + done.stderr).strip().replace("\n", " ")
    print(API, apk, answer, flush=True)
    return "Success" in answer


def lists_there(name):
    launch(PACKAGE, 20)
    with open(f"out/{name}.png", "wb") as picture:
        picture.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, check=False).stdout)
    shell("uiautomator dump /sdcard/ui.xml > /dev/null 2>&1")
    there = f"WATCHING ({SIZES['watching']})" in shell("cat /sdcard/ui.xml")
    print(API, name, "lists there:", there, flush=True)
    return there


def expect(what, right):
    print(API, "OK  " if right else "BAD ", what, flush=True)
    if not right:
        problems.append(what)


adb("root")
time.sleep(4)
adb("wait-for-device")
expect("v0.1.90 installs", install(OLD))
launch(PACKAGE, 20)
fill_lists(PACKAGE)
expect("lists filled", lists_there("before"))
expect("update to the new key installs", install(NEW))
expect("lists kept after the update", lists_there("after"))
print(API, shell(f"dumpsys package {PACKAGE} | grep -iE 'signatures=|firstInstall|lastUpdate'"))
expect("another update with the new key installs", install(NEW))
went_back = install(OLD)
expect("an app with only the old key is " + ("refused" if API >= 28 else "still accepted"), went_back == (API < 28))
adb("uninstall", PACKAGE)
expect("new key installs on a phone without Ikuzo", install(NEW))
launch(PACKAGE, 12)
expect("it runs", shell(f"pidof {PACKAGE}").strip() != "")
sys.exit(1 if problems else 0)
# second try
