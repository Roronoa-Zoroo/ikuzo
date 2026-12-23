"""Usage: swipes.py <package> <output-dir> <variants>: times swipes between Home's lists, full of shows."""

import json
import sqlite3
import subprocess
import sys
import time
import urllib.request

PACKAGE, OUT, VARIANTS = sys.argv[1], sys.argv[2], sys.argv[3].split(" ")
DB = f"/data/data/{PACKAGE}/files/SQLite/ExpoSQLiteStorage"
SIZES = {"watching": 14, "planned": 60, "onHold": 12, "completed": 150, "dropped": 14}
ROUNDS = 3


def adb(*args):
    return subprocess.run(["adb", *args], capture_output=True, check=False).stdout.decode(errors="replace")


def shell(command):
    return adb("shell", command)


def edit(change):
    """Changes the app's key-value storage while the app is closed."""
    shell(f"am force-stop {PACKAGE}")
    time.sleep(1)
    subprocess.run("rm -f kv kv-wal kv-shm", shell=True, check=True)
    adb("pull", DB, "kv")
    adb("pull", f"{DB}-wal", "kv-wal")
    db = sqlite3.connect("kv")
    change(db)
    db.commit()
    db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    db.execute("PRAGMA journal_mode=DELETE")
    db.close()
    adb("push", "kv", "/data/local/tmp/kv")
    shell(f"cat /data/local/tmp/kv > {DB}; rm -f {DB}-wal {DB}-shm")


def launch():
    shell(f"am start -W -n {PACKAGE}/.MainActivity")


def shows(count):
    found = []
    query = """query ($page: Int) { Page(page: $page, perPage: 50) { media(type: ANIME, isAdult: false, sort: POPULARITY_DESC) {
      id idMal title { romaji english } coverImage { extraLarge } episodes averageScore startDate { year month day } } } }"""
    page = 1
    while len(found) < count:
        body = json.dumps({"query": query, "variables": {"page": page}}).encode()
        request = urllib.request.Request("https://graphql.anilist.co", body, {"Content-Type": "application/json", "User-Agent": "ci"})
        found += json.load(urllib.request.urlopen(request, timeout=30))["data"]["Page"]["media"]
        page += 1
    return found


def seed(db):
    media = iter(shows(sum(SIZES.values())))
    entries = {}
    for status, size in SIZES.items():
        for _ in range(size):
            m = next(media)
            d = m["startDate"]
            key = f"anilist:{m['id']}"
            entries[key] = {
                "key": key, "status": status, "progress": 3, "score": 0, "notify": False, "addedAt": 1, "updatedAt": m["id"],
                "anime": {"id": m["id"], "source": "anilist", "ids": {"anilist": m["id"], "mal": m["idMal"]}, "title": m["title"]["romaji"],
                    "titleEnglish": m["title"]["english"], "image": m["coverImage"]["extraLarge"], "episodes": m["episodes"], "format": "TV",
                    "genres": [], "synonyms": [], "status": "finished", "score": (m["averageScore"] or 0) / 10,
                    "airedFrom": f"{d['year']}-{d['month'] or 1:02}-{d['day'] or 1:02}"},
            }
    db.execute("DELETE FROM storage WHERE key = 'ikuzo-db-migrated'")
    db.execute("REPLACE INTO storage VALUES ('ikuzo-library', ?)", [json.dumps({"state": {"entries": entries}, "version": 0})])


def variant(name):
    return lambda db: db.execute("REPLACE INTO storage VALUES ('ikuzo-probe', ?)", [name])


NAMES = ["Flags", "FrameTimelineVsyncId", "IntendedVsync", "Vsync", "InputEventId", "HandleInputStart", "AnimationStart",
         "PerformTraversalsStart", "DrawStart", "FrameDeadline", "FrameStartTime", "FrameInterval", "WorkloadTarget", "SyncQueued",
         "SyncStart", "IssueDrawCommandsStart", "SwapBuffers", "FrameCompleted"]


def frames():
    text = shell(f"dumpsys gfxinfo {PACKAGE} framestats")
    rows = []
    for block in text.split("---PROFILEDATA---")[1::2]:
        lines = [line.strip().rstrip(",").split(",") for line in block.strip().splitlines()]
        header = lines[0]
        for line in lines[1:]:
            if len(line) == len(header):
                rows.append(dict(zip(header, map(int, line))))
    return rows


def summary(rows):
    """Frames drawn, frames the screen had to do without, and where the time went (ms)."""
    stages = ("IntendedVsync", "AnimationStart", "PerformTraversalsStart", "DrawStart", "SyncQueued", "SyncStart", "IssueDrawCommandsStart", "FrameCompleted")
    rows = [r for r in rows if all(r[a] <= r[b] < r["IntendedVsync"] + 10**10 for a, b in zip(stages, stages[1:]))]
    rows = sorted(rows, key=lambda r: r["IntendedVsync"])
    missed = 0
    longest = 0
    for a, b in zip(rows, rows[1:]):
        gap = (b["IntendedVsync"] - a["IntendedVsync"]) / 1e6
        if gap < 250:
            missed += max(0, round(gap / 16.67) - 1)
            longest = max(longest, gap)
    stage = lambda a, b: sum(r[b] - r[a] for r in rows) / 1e6 / max(1, len(rows))
    total = sorted((r["FrameCompleted"] - r["IntendedVsync"]) / 1e6 for r in rows)
    return {"frames": len(rows), "missed": missed, "longest": longest,
            "p50": total[len(total) // 2] if total else 0, "p90": total[len(total) * 9 // 10] if total else 0,
            "animate": stage("AnimationStart", "PerformTraversalsStart"), "layout": stage("PerformTraversalsStart", "DrawStart"),
            "record": stage("DrawStart", "SyncQueued"), "sync": stage("SyncStart", "IssueDrawCommandsStart"),
            "gpu": stage("IssueDrawCommandsStart", "FrameCompleted")}


def swipe(direction, width, y):
    a, b = (0.8, 0.25) if direction > 0 else (0.2, 0.75)
    return f"input swipe {round(width * a)} {y} {round(width * b)} {y} 110"


def tour(steps, width, y, pause):
    shell(f"dumpsys gfxinfo {PACKAGE} reset > /dev/null")
    shell(f"; sleep {pause}; ".join(swipe(step, width, y) for step in steps) + "; sleep 0.8")
    return summary(frames())


adb("root")
time.sleep(4)
adb("wait-for-device")
# The size of a phone in dp, so as many rows as on a phone.
shell("wm size 720x1600; wm density 280")
for scale in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"):
    shell(f"settings put global {scale} 1")
WIDTH, Y = 720, 1000
launch()
time.sleep(15)
edit(seed)
launch()
time.sleep(15)
# Every list once, so the posters are on the phone.
for step in (1, 1, 1, 1, -1, -1, -1, -1):
    shell(swipe(step, WIDTH, Y))
    time.sleep(3)
subprocess.run(f"adb exec-out screencap -p > {OUT}/home.png", shell=True, check=False)
results = {}
taps = {}


def on_screen(text):
    shell("uiautomator dump /sdcard/ui.xml > /dev/null 2>&1")
    return f'"{text}"' in adb("exec-out", "cat /sdcard/ui.xml")


def tap_after_swipe():
    """Presses a card a moment after a swipe: its show has to open."""
    good = 0
    for step in (1, -1, 1, -1):
        shell(f"{swipe(step, WIDTH, Y)}; sleep 0.2; input swipe 400 {Y} 402 {Y + 2} 60")
        time.sleep(2.5)
        if on_screen("OPTIONS"):
            good += 1
        shell("input keyevent KEYCODE_BACK")
        time.sleep(1.5)
    return good


installed = "new"
for turn in range(ROUNDS):
    for name in VARIANTS:
        wanted = "old" if name == "old" else "new"
        if wanted != installed:
            print(adb("install", "-r", "-d", f"apk/{wanted}.apk").strip(), flush=True)
            installed = wanted
        edit(variant(name))
        launch()
        time.sleep(6)
        first = tour((1, 1), WIDTH, Y, 0.45), tour((1, 1), WIDTH, Y, 0.45)
        time.sleep(2.5)
        again = [tour(steps, WIDTH, Y, 0.45) for steps in ((-1, -1), (1, 1), (-1, -1), (-1, -1))]
        results.setdefault(name, {"first": [], "again": []})
        results[name]["first"] += first
        results[name]["again"] += again
        if turn == 0:
            subprocess.run(f"adb exec-out screencap -p > {OUT}/{name}.png", shell=True, check=False)
            taps[name] = tap_after_swipe()
lines = []
for name, parts in results.items():
    for part, runs in parts.items():
        mean = {k: sum(r[k] for r in runs) / len(runs) for k in runs[0]}
        lines.append(f"{name:12} {part:6} " + "  ".join(f"{k} {v:5.1f}" for k, v in mean.items()))
subprocess.run(f"adb exec-out screencap -p > {OUT}/end.png", shell=True, check=False)
lines.append(f"taps right after a swipe that opened the show, of 4: {taps}")
text = "\n".join(lines)
print(text)
with open(f"{OUT}/probe.txt", "w", encoding="utf-8") as file:
    file.write(text + "\n")
