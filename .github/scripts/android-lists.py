#!/usr/bin/env python3
"""Usage: android-lists.py <package> <output-dir>

Swipes between Home's lists while they are full of shows, on a screen as large as a phone's, and
writes how many frames were lost to lists.txt. (android-motion.sh plays every animation, but starts
without shows: empty lists always move smoothly.) It fails when many frames are lost, or when a tap
right after a swipe does nothing.
"""

import json
import sqlite3
import subprocess
import sys
import time
import urllib.request

PACKAGE, OUT = sys.argv[1:3]
STORAGE = f"/data/data/{PACKAGE}/files/SQLite/ExpoSQLiteStorage"
SIZES = {"watching": 14, "planned": 60, "onHold": 12, "completed": 150, "dropped": 14}
ROUNDS = 3
WIDTH, HEIGHT = 720, 1600
# Where fingers swipe and tap.
ROW = 1000
FRAME_MS = 1000 / 60
# Longer without a frame means that nothing moved.
STILL_MS = 250
# The emulator has no graphics chip and loses some frames whatever the app does. Before the lists
# were made to move smoothly it lost 47 % of them, and 6 % after.
MOST_LOST = 0.25


def adb(*args):
    return subprocess.run(["adb", *args], capture_output=True, check=False).stdout.decode(errors="replace")


def shell(command):
    return adb("shell", command)


def shows(count):
    query = """query ($page: Int) { Page(page: $page, perPage: 50) {
      media(type: ANIME, isAdult: false, sort: POPULARITY_DESC) {
        id idMal title { romaji } coverImage { extraLarge } episodes averageScore startDate { year }
      } } }"""
    found = []
    page = 1
    tries = 0
    while len(found) < count:
        body = json.dumps({"query": query, "variables": {"page": page}}).encode()
        headers = {"Content-Type": "application/json", "User-Agent": "ikuzo-test"}
        try:
            with urllib.request.urlopen(urllib.request.Request("https://graphql.anilist.co", body, headers), timeout=30) as answer:
                found += json.load(answer)["data"]["Page"]["media"]
            page += 1
        except OSError:
            tries += 1
            if tries > 3:
                raise
            time.sleep(15)
    return found


def entry(media, status):
    return {
        "addedAt": 1,
        "anime": {
            "airedFrom": f"{media['startDate']['year']}-01-01",
            "episodes": media["episodes"],
            "format": "TV",
            "genres": [],
            "id": media["id"],
            "ids": {"anilist": media["id"], "mal": media["idMal"]},
            "image": media["coverImage"]["extraLarge"],
            "score": (media["averageScore"] or 0) / 10,
            "source": "anilist",
            "status": "finished",
            "synonyms": [],
            "title": media["title"]["romaji"],
        },
        "key": f"anilist:{media['id']}",
        "notify": False,
        "progress": 3,
        "score": 0,
        "status": status,
        "updatedAt": media["id"],
    }


def fill_lists():
    """Saves the shows the way the first versions of the app did: at the next start it takes them over."""
    media = iter(shows(sum(SIZES.values())))
    entries = [entry(next(media), status) for status, size in SIZES.items() for _ in range(size)]
    shell(f"am force-stop {PACKAGE}")
    time.sleep(1)
    adb("pull", STORAGE, "storage")
    adb("pull", f"{STORAGE}-wal", "storage-wal")
    db = sqlite3.connect("storage")
    db.execute("DELETE FROM storage WHERE key = 'ikuzo-db-migrated'")
    library = {"state": {"entries": {show["key"]: show for show in entries}}, "version": 0}
    db.execute("REPLACE INTO storage VALUES ('ikuzo-library', ?)", [json.dumps(library)])
    db.commit()
    db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    db.execute("PRAGMA journal_mode=DELETE")
    db.close()
    adb("push", "storage", "/data/local/tmp/storage")
    # Written into the file that is there, so it still belongs to the app.
    shell(f"cat /data/local/tmp/storage > {STORAGE}; rm -f {STORAGE}-wal {STORAGE}-shm")


def launch(wait):
    shell(f"am force-stop {PACKAGE}")
    time.sleep(1)
    shell(f"am start -W -n {PACKAGE}/.MainActivity")
    time.sleep(wait)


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
    """Swipes one after another: how many frames were drawn, and how many are missing in between."""
    shell(f"dumpsys gfxinfo {PACKAGE} reset > /dev/null")
    shell("; sleep 0.45; ".join(map(swipe, steps)) + "; sleep 0.8")
    due = frame_times()
    gaps = [b - a for a, b in zip(due, due[1:])]
    return len(due), sum(max(0, round(gap / FRAME_MS) - 1) for gap in gaps if gap < STILL_MS)


def opens_show():
    shell("uiautomator dump /sdcard/ui.xml > /dev/null 2>&1")
    return '"OPTIONS"' in adb("exec-out", "cat /sdcard/ui.xml")


adb("root")
time.sleep(4)
adb("wait-for-device")
shell(f"wm size {WIDTH}x{HEIGHT}; wm density 280")
for scale in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"):
    shell(f"settings put global {scale} 1")
launch(15)
fill_lists()
launch(15)
# Every list once, so its posters are on the phone.
for step in (1, 1, 1, 1, -1, -1, -1, -1):
    shell(swipe(step))
    time.sleep(3)
with open(f"{OUT}/lists.png", "wb") as picture:
    picture.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, check=False).stdout)

counts = {"first swipes after the start": [], "swipes back and forth": []}
for _ in range(ROUNDS):
    launch(6)
    first, again = counts.values()
    first += [lost_frames((1, 1)), lost_frames((1, 1))]
    time.sleep(2.5)
    again += [lost_frames(steps) for steps in ((-1, -1), (1, 1), (-1, -1), (-1, -1))]

report = []
failures = []
for name, runs in counts.items():
    drawn, lost = map(sum, zip(*runs))
    share = lost / max(1, drawn + lost)
    report.append(f"{name:30} lost {lost} of {drawn + lost} frames ({share:.0%})")
    if drawn == 0 or share > MOST_LOST:
        failures.append(report[-1])

opened = 0
for step in (1, -1, 1, -1):
    # Not quite still, like a finger.
    shell(f"{swipe(step)}; sleep 0.2; input swipe 400 {ROW} 402 {ROW + 2} 60")
    time.sleep(2.5)
    opened += opens_show()
    shell("input keyevent KEYCODE_BACK")
    time.sleep(1.5)
report.append(f"{'taps right after a swipe':30} {opened}/4 opened the show")
if opened < 4:
    failures.append(report[-1])

print("\n".join(report))
with open(f"{OUT}/lists.txt", "w", encoding="utf-8") as file:
    file.write("\n".join(report) + "\n")
if failures:
    print("::error::Home's lists: " + "; ".join(failures))
    sys.exit(1)
