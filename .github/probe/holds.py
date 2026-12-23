#!/usr/bin/env python3
"""holds.py <package> <out> <screen> <apk>: which way of holding a finger still makes the next movement get lost."""
import subprocess, sys, time

PACKAGE, OUT, SCREEN, APK = sys.argv[1:5]
SCRIPTS = ".github/scripts"
sys.argv = ["x", PACKAGE, OUT, APK, APK]
lists = {}
exec(open(f"{SCRIPTS}/android-lists.py").read().split("\nreport = []")[0], lists)
adb, shell = lists["adb"], lists["shell"]
adb("root"); time.sleep(4); adb("wait-for-device")
shell("wm size 720x1600; wm density 280")
for scale in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"):
    shell(f"settings put global {scale} 1")
lists["install"](APK)
lists["launch"](15); lists["fill_lists"](); lists["launch"](12)
swipes = {}
exec(open(f"{SCRIPTS}/android-swipes.py").read().split("\nfor scale in (")[0], swipes)
DP = swipes["DP"]
X, Y, W, H = 360, 950, 720, 1600
DIRS = {"left": (-1, 0), "right": (1, 0), "up": (0, -1), "down": (0, 1)}
FLING = {1: "input swipe 360 1150 360 650 90", -1: "input swipe 360 650 360 1150 90"}


def ev(action, x, y):
    return f"input motionevent {action} {round(x)} {round(y)}"


def path(x, y, dx, dy, steps):
    return [ev("MOVE", x + dx * i / steps, y + dy * i / steps) for i in range(1, steps + 1)]


def case(name, direction, sign):
    """Commands up to the hold, and where the finger is then."""
    x, y, out = X, Y, []
    if name.startswith("glide"):
        out += [FLING[sign], "sleep 0.05"]
    out.append(ev("DOWN", x, y))
    if name == "same touch":
        out += path(x, y, 0, -sign * 120 * DP, 6)
        y -= sign * 120 * DP
    if name.endswith("drift y"):
        out += path(x, y, 0, 12 * DP, 5); y += 12 * DP
    if name.endswith("drift x"):
        out += path(x, y, 12 * DP, 0, 5); x += 12 * DP
    out.append("sleep " + ("0.15" if "short" in name else "0.7"))
    dx, dy = DIRS[direction]
    move = path(x, y, dx * 130 * DP, dy * 130 * DP, 6)
    end = (x + dx * 130 * DP, y + dy * 130 * DP)
    return "; ".join(out + ["screencap /data/local/tmp/a"] + move + ["screencap /data/local/tmp/b", ev("UP", *end)])


def changed():
    a, b = (subprocess.run(["adb", "exec-out", f"cat /data/local/tmp/{n}"], capture_output=True).stdout for n in "ab")
    a, b = a[-W * H * 4:], b[-W * H * 4:]
    diff = total = 0
    for y in range(500, 1450, 6):
        for x in range(8, W, 24):
            i = (y * W + x) * 4
            total += 1
            diff += sum(abs(a[i + c] - b[i + c]) for c in range(3)) > 45
    return diff / total


tabs, home = None, 1
if SCREEN == "home":
    tabs = swipes["HOME_TABS"]
elif SCREEN == "show":
    tabs = swipes["SHOW_TABS"]
    shell(f"am start -W -a android.intent.action.VIEW -d ikuzo://anime/anilist/21 {PACKAGE}"); time.sleep(10)
else:
    shell(f"am start -W -a android.intent.action.VIEW -d ikuzo://discover {PACKAGE}"); time.sleep(10)
if tabs:
    swipes["go_to"](tabs, home)
    time.sleep(2)
for _ in range(3 if tabs else 1):
    shell(FLING[1]); time.sleep(1.2)
swipes["screenshot"](f"{SCREEN}-start")

lines = []
for name in ("rest", "rest drift y", "rest drift x", "glide", "glide short", "glide drift y", "same touch"):
    for direction in DIRS:
        got = []
        for sign in (1, -1):
            if tabs and swipes["current"](tabs) != home:
                swipes["go_to"](tabs, home)
            shell(case(name, direction, sign))
            time.sleep(0.9)
            share = changed()
            after = swipes["current"](tabs) if tabs else None
            got.append(f"moved {share:.0%}" + (f" tab {after}" if tabs else ""))
            if not tabs and not swipes["on_screen"]("Open menu"):
                got.append("LEFT THE SCREEN"); shell("input keyevent KEYCODE_BACK"); time.sleep(1.5)
        lines.append(f"{SCREEN:9} {name:14} {direction:6} " + " | ".join(got))
        print(lines[-1], flush=True)
swipes["screenshot"](f"{SCREEN}-end")
open(f"{OUT}/holds.txt", "w").write("\n".join(lines) + "\n")
