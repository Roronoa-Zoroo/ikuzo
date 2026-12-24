#!/usr/bin/env python3
"""Usage: android-lists.py <package> <output-dir> <apk> <released-apk>

Swipes between Home's lists and scrolls them while they are full of shows, on a screen as large as a phone's, and
writes how many frames were lost to lists.txt. (android-motion.sh plays every animation, but starts
without shows: empty lists always move smoothly.) Some test machines lose five times as many frames
as others, so the last release is measured first, on the same machine. It fails when the new version
loses clearly more, when it does not install over that release or loses the lists then, or when a tap
right after a swipe does nothing.
"""

import subprocess
import sys
import time

from full_lists import SIZES, adb, fill_lists, launch, shell

PACKAGE, OUT, NEW_APK, RELEASED_APK = sys.argv[1:5]
ROUNDS = 3
WIDTH, HEIGHT = 720, 1600
# Where fingers swipe and tap.
ROW = 1000
FRAME_MS = 1000 / 60
# Longer without a frame means that nothing moved.
STILL_MS = 250
# How much larger a share of the frames may be lost than by the last release.
MARGIN = 0.1


def frame_times():
    """When each of the last frames was due, in ms."""
    due = []
    for block in shell(f"dumpsys gfxinfo {PACKAGE} framestats").split("---PROFILEDATA---")[1::2]:
        lines = [line.strip().rstrip(",").split(",") for line in block.strip().splitlines()]
        column = lines[0].index("IntendedVsync")
        due += [int(line[column]) / 1e6 for line in lines[1:] if len(line) == len(lines[0])]
    return sorted(due)


def swipe(direction):
    start, end = (0.8, 0.25) if direction > 0 else (0.2, 0.75)
    return f"input swipe {round(WIDTH * start)} {ROW} {round(WIDTH * end)} {ROW} 110"


def lost_frames(steps):
    """Plays swipes one after another: how many frames were drawn, and how many are missing in between."""
    shell(f"dumpsys gfxinfo {PACKAGE} reset > /dev/null")
    shell("; sleep 0.45; ".join(steps) + "; sleep 0.8")
    due = frame_times()
    gaps = [b - a for a, b in zip(due, due[1:])]
    return len(due), sum(max(0, round(gap / FRAME_MS) - 1) for gap in gaps if gap < STILL_MS)


def on_screen(text):
    shell("uiautomator dump /sdcard/ui.xml > /dev/null 2>&1")
    return f'"{text}"' in adb("exec-out", "cat /sdcard/ui.xml")


def install(apk):
    done = subprocess.run(["adb", "install", "-r", apk], capture_output=True, text=True, check=False)
    print(apk, done.stdout.strip(), done.stderr.strip(), flush=True)
    if done.returncode != 0:
        # Android refuses an update that is signed with another key, for one.
        print(f"::error::{apk} does not install")
        sys.exit(1)


def measure(version):
    """The share of frames that is lost, for swipes after a start, for later ones, and for scrolling."""
    counts = {"first swipes": [], "back and forth": [], "scrolling": []}
    for _ in range(ROUNDS):
        launch(PACKAGE, 6)
        first, again, scrolling = counts.values()
        first += [lost_frames([swipe(1)] * 2), lost_frames([swipe(1)] * 2)]
        time.sleep(2.5)
        again += [lost_frames([swipe(step)] * 2) for step in (-1, 1, -1, -1)]
        # The second list is long.
        shell(swipe(1))
        time.sleep(1)
        scrolling += [lost_frames([f"input swipe 360 {a} 360 {b} 120"]) for a, b in [(1200, 500)] * 4 + [(500, 1200)] * 3]
    shares = {}
    for name, runs in counts.items():
        drawn, lost = map(sum, zip(*runs))
        shares[name] = lost / (drawn + lost) if drawn > 0 else 1
        report.append(f"{version:10} {name:16} lost {lost} of {drawn + lost} frames ({shares[name]:.0%})")
        print(report[-1], flush=True)
    return shares


def see_every_list():
    """So that its posters are on the phone."""
    for step in (1, 1, 1, 1, -1, -1, -1, -1):
        shell(swipe(step))
        time.sleep(2.5)


def screenshot(name):
    with open(f"{OUT}/{name}.png", "wb") as picture:
        picture.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, check=False).stdout)


report = []
failures = []
adb("root")
time.sleep(4)
adb("wait-for-device")
shell(f"wm size {WIDTH}x{HEIGHT}; wm density 280")
for scale in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"):
    shell(f"settings put global {scale} 1")

adb("uninstall", PACKAGE)
install(RELEASED_APK)
launch(PACKAGE, 15)
fill_lists(PACKAGE)
launch(PACKAGE, 15)
see_every_list()
released = measure("released")
install(NEW_APK)
launch(PACKAGE, 10)
screenshot("lists")
if not on_screen(f"WATCHING ({SIZES['watching']})"):
    failures.append("the lists are gone after the update")
see_every_list()
new = measure("new")
for name, share in new.items():
    if share > released[name] + MARGIN:
        failures.append(f"{name} lost {share:.0%} of the frames, the last release {released[name]:.0%}")

opened = 0
for step in (1, -1, 1, -1):
    # Not quite still, like a finger.
    shell(f"{swipe(step)}; sleep 0.2; input swipe 400 {ROW} 402 {ROW + 2} 60")
    time.sleep(2.5)
    opened += on_screen("OPTIONS")
    shell("input keyevent KEYCODE_BACK")
    time.sleep(1.5)
report.append(f"taps right after a swipe: {opened}/4 opened the show")
print(report[-1])
if opened < 4:
    failures.append(report[-1])

with open(f"{OUT}/lists.txt", "w", encoding="utf-8") as file:
    file.write("\n".join(report) + "\n")
if failures:
    print("::error::Home's lists: " + "; ".join(failures))
    sys.exit(1)
