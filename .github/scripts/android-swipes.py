#!/usr/bin/env python3
"""Usage: android-swipes.py <package> <output-dir>

Counts how many sideways swipes really change the tab, on Home and on a show's page. Thumbs do not
draw straight lines: the swipes here are tilted, short, quick, or follow each other closely. Runs on
an emulator with the app installed, and writes swipes.txt. It fails when a swipe a person would
expect to work does not, or when scrolling up or down changes the tab.
"""

import math
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

PACKAGE, OUT = sys.argv[1], sys.argv[2]
SETTLE = 0.9
SHOW_TABS = ["MAIN", "EPISODES", "NOTES", "REVIEWS", "STATS", "SONGS"]
HOME_TABS = ["WATCHING", "PLAN TO WATCH", "ON HOLD", "COMPLETED", "DROPPED"]

# name, degrees from flat, distance in dp, milliseconds, whether it has to work
SWIPES = [
    ("flat", 0, 180, 200, True),
    ("tilted 20 degrees", 20, 180, 200, True),
    ("tilted 30 degrees", 30, 180, 200, True),
    ("tilted 38 degrees", 38, 180, 200, True),
    ("short flick", 0, 70, 70, True),
    ("short tilted flick", 25, 70, 70, True),
    ("very quick flick", 15, 150, 50, True),
    ("slow drag", 10, 130, 600, True),
]


def adb(*args):
    return subprocess.run(["adb", *args], capture_output=True, check=False).stdout.decode(errors="replace")


def shell(command):
    return adb("shell", command)


WIDTH, HEIGHT = map(int, re.findall(r"(\d+)x(\d+)", shell("wm size"))[-1])
DP = int(re.findall(r"(\d+)", shell("wm density"))[-1]) / 160


def nodes():
    for _ in range(4):
        shell("uiautomator dump /sdcard/ui.xml")
        text = adb("exec-out", "cat /sdcard/ui.xml")
        try:
            return list(ET.fromstring(text[text.index("<?xml") :]).iter("node"))
        except (ET.ParseError, ValueError):
            time.sleep(0.5)
    return []


def screenshot(name):
    with open(f"{OUT}/{name}.png", "wb") as file:
        file.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, check=False).stdout)


def label(node):
    return " ".join(filter(None, (part for n in node.iter("node") for part in (n.get("text"), n.get("content-desc")))))


def current(tabs):
    """Index of the selected tab, or None if no tab is found."""
    for node in nodes():
        if node.get("selected") == "true":
            name = label(node).upper()
            for index, tab in enumerate(tabs):
                if name.startswith(tab):
                    return index
    return None


def swipe_command(direction, degrees, distance, ms, y, tilt=1):
    dx = distance * DP * math.cos(math.radians(degrees))
    dy = distance * DP * math.sin(math.radians(degrees)) * tilt
    x0 = WIDTH / 2 + direction * dx / 2
    return f"input swipe {round(x0)} {round(y - dy / 2)} {round(x0 - direction * dx)} {round(y + dy / 2)} {ms}"


def tap(name):
    """Taps the first element whose text or label is exactly `name`."""
    for node in nodes():
        if name in (node.get("text"), node.get("content-desc")):
            x0, y0, x1, y1 = map(int, re.findall(r"\d+", node.get("bounds")))
            shell(f"input tap {(x0 + x1) // 2} {(y0 + y1) // 2}")
            time.sleep(SETTLE)
            return True
    return False


def go_to(tabs, wanted):
    """Taps along the strip until `wanted` is selected."""
    for _ in range(4):
        found = [n for n in nodes() if (n.get("text") or "").upper().startswith(tabs[wanted])]
        if found:
            x0, y0, x1, y1 = map(int, re.findall(r"\d+", found[0].get("bounds")))
            shell(f"input tap {(x0 + x1) // 2} {(y0 + y1) // 2}")
            time.sleep(SETTLE)
        if current(tabs) == wanted:
            return True
        # The strip scrolls: bring the wanted tab closer with a flat swipe on the page.
        shell(swipe_command(1 if (current(tabs) or 0) < wanted else -1, 0, 200, 200, HEIGHT * 0.7))
        time.sleep(SETTLE)
    return False


report = []
failures = []


def note(line):
    report.append(line)
    print(line, flush=True)
    # Written as it goes, so a run that is cut short still leaves its numbers.
    with open(f"{OUT}/swipes.txt", "w", encoding="utf-8") as file:
        file.write("\n".join(report) + "\n")


def count(screen, tabs, name, attempts, required, start=None):
    """Runs `attempts`: (command, expected change of tab), and notes how many did what was expected.

    Each begins where the last one ended, or on the tab `start`.
    """
    good = 0
    for command, change in attempts:
        before = current(tabs)
        if start is not None and before != start:
            go_to(tabs, start)
            before = current(tabs)
        if before is None or not 0 <= before + change < len(tabs):
            go_to(tabs, 2)
            before = current(tabs)
        shell(command)
        time.sleep(SETTLE)
        after = current(tabs)
        if before is not None and after == before + change:
            good += 1
        else:
            note(f"      missed: {command} went from tab {before} to {after}, expected {change:+}")
    note(f"{screen:5} {name:28} {good}/{len(attempts)}")
    # One miss may be the emulator's; more are the app's.
    if required and good < len(attempts) - 1:
        failures.append(f"{screen}: {name} {good}/{len(attempts)}")


def run(screen, tabs, y):
    go_to(tabs, 2)
    for name, degrees, distance, ms, required in SWIPES:
        attempts = [
            (swipe_command(direction, degrees, distance, ms, y, tilt), direction)
            for direction, tilt in ((1, 1), (-1, 1), (1, -1), (-1, -1))
        ]
        count(screen, tabs, name, attempts, required)
    two = [
        (";".join([swipe_command(direction, 10, 150, 120, y)] * 2), direction * 2) for direction in (1, -1, 1, -1)
    ]
    count(screen, tabs, "two in a row", two, True)
    up_down = [(swipe_command(direction, 65, 200, 200, y, tilt), 0) for direction, tilt in ((1, 1), (-1, -1), (1, -1))]
    count(screen, tabs, "steep scroll stays on tab", up_down, True)


for scale in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"):
    shell(f"settings put global {scale} 1")
shell(f"am start -W -n {PACKAGE}/.MainActivity")
time.sleep(12)
run("home", HOME_TABS, HEIGHT * 0.55)

# The same on a list with shows in it: its own scrolling competes with the swipe.
for show in (21, 16498, 101922, 1535, 113415, 20, 11061, 5114):
    shell(f"am start -W -a android.intent.action.VIEW -d ikuzo://anime/anilist/{show} {PACKAGE}")
    time.sleep(3)
    if tap("ADD TO LIST"):
        tap("Watching")
        shell(f"input swipe {WIDTH // 2} {round(HEIGHT * 0.9)} {WIDTH // 2} {round(HEIGHT * 0.5)} 300")
        time.sleep(SETTLE)
        tap("Save")
    shell("input keyevent KEYCODE_BACK")
    time.sleep(SETTLE)
go_to(HOME_TABS, 0)
screenshot("home-list")
for name, degrees, distance, ms, _ in SWIPES:
    left = [(swipe_command(1, degrees, distance, ms, HEIGHT * 0.55, tilt), 1) for tilt in (1, -1, 1, -1)]
    count("list", HOME_TABS, name, left, True, start=0)
steep = [(swipe_command(1, 65, 200, 200, HEIGHT * 0.55, tilt), 0) for tilt in (1, -1, 1, -1)]
count("list", HOME_TABS, "steep scroll stays on tab", steep, True, start=0)
glide = f"input swipe {WIDTH // 2} {round(HEIGHT * 0.8)} {WIDTH // 2} {round(HEIGHT * 0.5)} 80"
gliding = [(f"{glide};{swipe_command(1, 15, 170, 150, HEIGHT * 0.55, tilt)}", 1) for tilt in (1, -1, 1, -1)]
count("list", HOME_TABS, "while the list glides", gliding, True, start=0)
# Pulling the list down still refreshes it: the spinner shows in the picture.
go_to(HOME_TABS, 0)
for _ in range(3):
    shell(f"input swipe {WIDTH // 2} {round(HEIGHT * 0.3)} {WIDTH // 2} {round(HEIGHT * 0.85)} 250")
screenshot("home-pulled")

shell(f"am start -W -a android.intent.action.VIEW -d ikuzo://anime/anilist/21 {PACKAGE}")
time.sleep(10)
go_to(SHOW_TABS, 0)
# Every tab once, so the swipes below do not wait for the network.
for tab in range(len(SHOW_TABS)):
    go_to(SHOW_TABS, tab)
    time.sleep(1.5)
run("show", SHOW_TABS, HEIGHT * 0.62)

go_to(SHOW_TABS, 2)
both = (1, -1, 1, -1)
count("show", SHOW_TABS, "low on a short page", [(swipe_command(d, 5, 180, 200, HEIGHT * 0.94), d) for d in both], True)
# A page that still glides from a scroll, caught by a swipe.
go_to(SHOW_TABS, 1)
gliding = [(f"{glide};{swipe_command(d, 15, 170, 150, HEIGHT * 0.62)}", d) for d in (1, -1, 1, -1)]
count("show", SHOW_TABS, "while the page glides", gliding, True)
go_to(SHOW_TABS, 2)
shell(f"input swipe {WIDTH // 2} {round(HEIGHT * 0.4)} {WIDTH // 2} {round(HEIGHT * 0.9)} 300")
time.sleep(SETTLE)
count("show", SHOW_TABS, "over the banner", [(swipe_command(d, 5, 180, 200, HEIGHT * 0.22), d) for d in both], True)

if failures:
    print("::error::Swipes that did not work: " + "; ".join(failures))
    sys.exit(1)
