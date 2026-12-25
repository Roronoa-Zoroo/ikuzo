#!/usr/bin/env python3
"""Usage: android-swipes.py <package> <output-dir> <home|list|flicks|cards|calendar|show|holds-home|holds-show>

Counts how many sideways swipes really change the tab, on Home, Calendar and a show's page. Thumbs do not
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

from full_lists import adb, fill_lists, launch, shell

PACKAGE, OUT, PART = sys.argv[1:4]
SETTLE = 0.9
# Taps on a gliding list.
STOPS = 8
SHOW_TABS = ["MAIN", "EPISODES", "NOTES", "REVIEWS", "STATS", "SONGS"]
CALENDAR_TABS = ["MY SHOWS", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"]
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


def lit():
    """How many dp of the list, top to bottom, look pressed: a card's colour with the ripple over it."""
    raw = subprocess.run(["adb", "exec-out", "screencap"], capture_output=True, check=False).stdout
    pixels = raw[len(raw) - WIDTH * HEIGHT * 4 :]
    found = 0
    for y in range(HEIGHT // 4, HEIGHT * 7 // 8):
        at = (y * WIDTH + WIDTH * 19 // 20) * 4
        red, green, blue = pixels[at : at + 3]
        found += 30 < red < 60 and abs(green - red - 11) < 5 and abs(blue - red - 26) < 6
    return found / DP


def check(name, good, detail=""):
    note(f"{PART:8} {name:30} {'ok' if good else 'FAILED'} {detail}")
    if not good:
        failures.append(f"{PART}: {name} {detail}")


def on_screen(name):
    return any(name in (node.get("text"), node.get("content-desc")) for node in nodes())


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
    after = None
    for command, change in attempts:
        # Looking at the screen is the slow part: where the last swipe ended is where this one starts.
        before = current(tabs) if after is None else after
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
    note(f"{screen:8} {name:30} {good}/{len(attempts)}")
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
# A flick that leaves the page gliding.
glide = f"input swipe {WIDTH // 2} {round(HEIGHT * 0.8)} {WIDTH // 2} {round(HEIGHT * 0.5)} 80"


def test_home():
    """Empty lists: nothing to scroll."""
    run("home", HOME_TABS, HEIGHT * 0.55)


def why_gone():
    """Notes the crashes of the app, and why Android ended it."""
    crashes = shell("logcat -b crash -d")
    with open(f"{OUT}/gone.txt", "w", encoding="utf-8") as file:
        file.write(crashes + shell(f"dumpsys activity exit-info {PACKAGE}"))
    return PACKAGE in crashes


def stay_in_app(moment):
    """Stops the test when the app is not on screen: whatever follows would swipe over something else."""
    if PACKAGE in shell("dumpsys window | grep mCurrentFocus"):
        return
    screenshot(f"{PART}-gone")
    print(f"::error::The app left the screen {moment}{' after a crash' if why_gone() else ''}. See gone.txt.")
    sys.exit(1)


def fill_list():
    """Puts shows on Home's first list."""
    for show in (21, 16498, 101922, 1535, 113415, 20, 11061, 5114):
        shell(f"am start -W -a android.intent.action.VIEW -d ikuzo://anime/anilist/{show} {PACKAGE}")
        time.sleep(3)
        # The Back key below would leave the app if the page were not there yet.
        for _ in range(10):
            if on_screen("OPTIONS"):
                break
            time.sleep(1)
        if tap("Add to list"):
            tap("Watching")
            shell(f"input swipe {WIDTH // 2} {round(HEIGHT * 0.9)} {WIDTH // 2} {round(HEIGHT * 0.5)} 300")
            time.sleep(SETTLE)
            tap("Save")
        shell("input keyevent KEYCODE_BACK")
        time.sleep(SETTLE)
        stay_in_app(f"while show {show} was added")
    go_to(HOME_TABS, 0)
    screenshot("home-list")


def test_list():
    """A list with shows in it: its own scrolling competes with the swipe."""
    fill_list()
    swipe_list(SWIPES[:4])
    steep = [(swipe_command(1, 65, 200, 200, HEIGHT * 0.55, tilt), 0) for tilt in (1, -1, 1, -1)]
    count("list", HOME_TABS, "steep scroll stays on tab", steep, True, start=0)


def swipe_list(swipes):
    for name, degrees, distance, ms, _ in swipes:
        left = [(swipe_command(1, degrees, distance, ms, HEIGHT * 0.55, tilt), 1) for tilt in (1, -1, 1, -1)]
        count("list", HOME_TABS, name, left, True, start=0)


def test_flicks():
    """The rest of the same, on an emulator of its own: together they would take longest of all."""
    fill_list()
    swipe_list(SWIPES[4:])
    gliding = [(f"{glide};{swipe_command(1, 15, 170, 150, HEIGHT * 0.55, tilt)}", 1) for tilt in (1, -1, 1, -1)]
    count("list", HOME_TABS, "while the list glides", gliding, True, start=0)
    # Pulling the list down still refreshes it: the spinner shows in the picture.
    go_to(HOME_TABS, 0)
    for _ in range(3):
        shell(f"input swipe {WIDTH // 2} {round(HEIGHT * 0.3)} {WIDTH // 2} {round(HEIGHT * 0.85)} 250")
    screenshot("home-pulled")


def test_cards():
    """Rows light up when they are pressed, not when a finger scrolls the list. Their buttons work."""
    fill_list()
    x, low, high = WIDTH // 2, round(HEIGHT * 0.8), round(HEIGHT * 0.35)
    hold = subprocess.Popen(["adb", "shell", f"input swipe {x} {round(HEIGHT * 0.6)} {x} {round(HEIGHT * 0.6)} 4000"])
    time.sleep(1)
    seen = lit()
    check("a held row lights up", seen > 50, f"{seen:.0f} dp")
    time.sleep(2)
    seen = lit()
    check("but not for ever", seen < 5, f"{seen:.0f} dp")
    hold.wait()
    time.sleep(3)
    check("and opens its show", on_screen("OPTIONS"))
    shell("input keyevent KEYCODE_BACK")
    time.sleep(1.5)
    check("back on the list", on_screen("Open menu") and lit() < 5, f"{lit():.0f} dp lit")
    for name, command in {
        "scrolling": f"input swipe {x} {low} {x} {high} 300",
        "a quick scroll": f"input swipe {x} {low} {x} {high} 80",
        "pulling down": f"input swipe {x} {high} {x} {low} 250; input swipe {x} {high} {x} {low} 250",
    }.items():
        go_home()
        shell(command)
        after = lit()
        time.sleep(1.2)
        stayed = on_screen("Open menu")
        check(f"nothing pressed by {name}", after < 5 and stayed, f"{after:.0f} dp lit{'' if stayed else ', a show opened'}")
    # Android can report a very quick flick as a start and an end, without the movement in between.
    # Both start in the middle of a row; a tap at the same place, by a finger that slips a little, does
    # open the show.
    go_home()
    buttons = [int(re.findall(r"\d+", n.get("bounds"))[1]) for n in nodes() if n.get("content-desc") == "More options"]
    row = min(buttons, key=lambda top: abs(top - HEIGHT * 0.45)) + round(50 * DP)
    for name, distance, opens in (("a flick without movement", 200, False), ("a tap that slips a little", 8, True)):
        right = 0
        for turn in range(4):
            go_home()
            end = row + round(distance * DP) * (1 if turn % 2 else -1)
            shell(f"input motionevent DOWN {x} {row}; input motionevent UP {x} {end}")
            time.sleep(1.5)
            if on_screen("OPTIONS") == opens and on_screen("Open menu") != opens:
                right += 1
            else:
                screenshot(f"cards-{distance}-{turn}")
        check(f"{name} {'opens the show' if opens else 'opens nothing'}", right == 4, f"{right}/4 at {row}")
    go_home()
    tap("More options")
    check("a row's menu opens", on_screen("Delete anime") and not on_screen("OPTIONS"))
    shell("input keyevent KEYCODE_BACK")
    time.sleep(SETTLE)


def go_home():
    """Back to the list, if a tap opened something."""
    for _ in range(3):
        if on_screen("Open menu"):
            return
        shell("input keyevent KEYCODE_BACK")
        time.sleep(1.2)


def places():
    """Where every text on the screen stands: the same twice means that nothing moved."""
    return [node.get("bounds") for node in nodes() if node.get("text")]


def stop_glides(*home):
    """A tap that stops a gliding list presses nothing: the screen that shows all of `home` stays."""
    x, low, high = WIDTH // 2, round(HEIGHT * 0.85), round(HEIGHT * 0.35)
    flick = f"input swipe {x} {low} {x} {high} 70"
    back = f"input swipe {x} {high} {x} {low} 70"

    def to_top():
        shell(f"{back}; {back}; {back}")
        time.sleep(2.5)

    to_top()
    shell(flick)
    time.sleep(2.5)
    rest = places()
    # A tap that finds the list where it comes to rest by itself was too late: that is a real press.
    stopped, opened, late = 0, 0, 0
    for turn in range(STOPS):
        to_top()
        # Half of them at once, half a moment later.
        shell(f"{flick}; sleep {0.1 * (turn % 2)}; input tap {x} {round(HEIGHT * 0.6)}")
        time.sleep(1.2)
        stayed = all(on_screen(name) for name in home)
        if not stayed:
            screenshot(f"{PART}-opened-{turn}")
            shell("input keyevent KEYCODE_BACK")
            time.sleep(1.2)
        if places() == rest:
            late += 1
        elif stayed:
            stopped += 1
        else:
            opened += 1
    good = opened == 0 and stopped >= STOPS * 3 // 4
    check("a tap only stops the glide", good, f"{stopped}/{STOPS}, {opened} opened something, {late} too late")


def finger(action, x, y):
    return f"input motionevent {action} {round(x)} {round(y)}"


def drag(x, y, dx, dy):
    """A finger that sets off slowly, as one that was held still does, and then moves on."""
    parts = [0.02, 0.04, 0.06, 0.08, 0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 1]
    return [finger("MOVE", x + dx * part, y + dy * part) for part in parts]


def changed(first, second):
    """The share of the page that looks different in two pictures on the device."""
    pictures = [
        subprocess.run(["adb", "exec-out", f"cat {name}"], capture_output=True, check=False).stdout[-WIDTH * HEIGHT * 4 :]
        for name in (first, second)
    ]
    points = [(y * WIDTH + x) * 4 for y in range(HEIGHT // 3, HEIGHT * 7 // 8, 5) for x in range(5, WIDTH, 9)]
    different = sum(sum(abs(pictures[0][at + c] - pictures[1][at + c]) for c in range(3)) > 45 for at in points)
    return different / len(points)


def start_from(tabs, wanted):
    """Goes to a tab, and stops the test when it can't: every touch after that would seem to fail."""
    if go_to(tabs, wanted):
        return
    stay_in_app(f"before {tabs[wanted]} was opened")
    screenshot(f"{PART}-lost")
    for name, text in (("screen.xml", adb("exec-out", "cat /sdcard/ui.xml")), ("logcat.txt", shell("logcat -d"))):
        with open(f"{OUT}/{name}", "w", encoding="utf-8") as file:
            file.write(text)
    print(f"::error::{tabs[wanted]} can't be opened. See {PART}-lost.png, screen.xml and logcat.txt.")
    sys.exit(1)


def hold_and_move(screen, tabs, home):
    """A finger that comes to rest on the page and then moves on, without letting go, still moves it.

    Version 0.1.85 failed half of these: see lib/use-glide-guard.ts.
    """
    x, y, far = WIDTH // 2, round(HEIGHT * 0.6), 130 * DP
    held, moved = "/data/local/tmp/held", "/data/local/tmp/moved"
    down, up = finger("DOWN", x, y), f"input swipe {x} {round(HEIGHT * 0.5)} {x} {round(HEIGHT * 0.8)} 80"
    ways = {"left": (-1, 0, 1), "right": (1, 0, -1), "up": (0, -1, 0), "down": (0, 1, 0)}
    # What the finger does before it moves on, and where it is then.
    begins = {
        "at rest, held": ([down, "sleep 0.7"], 0),
        "catching a glide": ([glide, "sleep 0.05", down], 0),
        "catching a glide, held": ([glide, "sleep 0.05", down, "sleep 0.7"], 0),
        "catching a glide, a little drag, held": ([glide, "sleep 0.05", down, *drag(x, y, 0, 12 * DP), "sleep 0.7"], 12 * DP),
        "after a scroll, held": ([down, *drag(x, y, 0, -60 * DP), "sleep 0.7"], -60 * DP),
    }
    for begin, (commands, moved_by) in begins.items():
        for way, (dx, dy, change) in ways.items():
            good, shares = 0, []
            for _ in range(2):
                start_from(tabs, home)
                # From the same place each time, with something to scroll both ways.
                shell(f"{up}; {up}; {up}; {up}; sleep 1; {glide}; sleep 1.5")
                at = y + moved_by
                move = [*drag(x, at, dx * far, dy * far), f"screencap {moved}", finger("UP", x + dx * far, at + dy * far)]
                shell("; ".join([*commands, f"screencap {held}", *move]))
                time.sleep(SETTLE)
                shares.append(changed(held, moved))
                good += shares[-1] > 0.05 and current(tabs) == home + change
            check(f"{screen}: {begin}, {way}", good == 2, f"{good}/2, changed " + " ".join(f"{share:.0%}" for share in shares))


def test_holds_home():
    """Fingers that stop on a page and move on, on Home's lists when they are long."""
    adb("root")
    time.sleep(4)
    adb("wait-for-device")
    fill_lists(PACKAGE)
    launch(PACKAGE, 15)
    # Here and not on Calendar, where some weeks have too few shows to glide past.
    start_from(HOME_TABS, 1)
    stop_glides("Open menu")
    hold_and_move("home", HOME_TABS, 1)


def test_holds_show():
    """The same on a show's page, which scrolls in another way."""
    shell(f"am start -W -a android.intent.action.VIEW -d ikuzo://anime/anilist/21 {PACKAGE}")
    time.sleep(10)
    for tab in (0, 1, 2, 1):
        go_to(SHOW_TABS, tab)
        time.sleep(1.5)
    hold_and_move("show", SHOW_TABS, 1)


def test_show():
    """A show's page: a header that scrolls, rows that scroll sideways, a text field."""
    shell(f"am start -W -a android.intent.action.VIEW -d ikuzo://anime/anilist/21 {PACKAGE}")
    time.sleep(10)
    go_to(SHOW_TABS, 0)
    # Every tab once, so the swipes below do not wait for the network.
    for tab in range(len(SHOW_TABS)):
        go_to(SHOW_TABS, tab)
        time.sleep(1.5)
    go_to(SHOW_TABS, 0)
    stop_glides("OPTIONS", "ONE PIECE")
    go_to(SHOW_TABS, 5)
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


def test_calendar():
    """A list on every tab, as long as that day's schedule."""
    shell(f"am start -W -a android.intent.action.VIEW -d ikuzo://calendar {PACKAGE}")
    time.sleep(8)
    for tab in range(1, 5):
        go_to(CALENDAR_TABS, tab)
        time.sleep(2)
    screenshot("calendar")
    # A list without tabs, which Android stops by itself.
    shell(f"am start -W -a android.intent.action.VIEW -d ikuzo://browse/top {PACKAGE}")
    time.sleep(8)
    stop_glides("Browse")
    shell("input keyevent KEYCODE_BACK")
    time.sleep(SETTLE)
    go_to(CALENDAR_TABS, 4)
    run("calendar", CALENDAR_TABS, HEIGHT * 0.55)
    gliding = [(f"{glide};{swipe_command(d, 15, 170, 150, HEIGHT * 0.55)}", d) for d in (1, -1, 1, -1)]
    count("calendar", CALENDAR_TABS, "while the list glides", gliding, True)


TESTS = {
    "calendar": test_calendar,
    "cards": test_cards,
    "flicks": test_flicks,
    "holds-home": test_holds_home,
    "holds-show": test_holds_show,
    "home": test_home,
    "list": test_list,
    "show": test_show,
}
shell("logcat -b crash -c")
TESTS[PART]()
stay_in_app("during the swipes")
if why_gone():
    failures.append("the app crashed, see gone.txt")

if failures:
    print("::error::Swipes that did not work: " + "; ".join(failures))
    sys.exit(1)
