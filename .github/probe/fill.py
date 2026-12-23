"""Repeats what swipes-list does first, and says why the app is not on screen whenever it is not."""
import subprocess, sys, time
sys.path.insert(0, ".github/scripts")
PACKAGE, OUT = sys.argv[1:3]
S = {}
sys.argv = ["x", PACKAGE, OUT, "list"]
exec(open(".github/scripts/android-swipes.py").read().split("\nTESTS = {")[0], S)
shell, tap, on_screen, go_to = S["shell"], S["tap"], S["on_screen"], S["go_to"]
log = open(f"{OUT}/fill.txt", "w")


def say(line):
    print(line, flush=True); log.write(line + "\n"); log.flush()


def focus():
    return " ".join(shell("dumpsys window | grep -m1 mCurrentFocus").split()[-1:])


for turn in range(3):
    shell(f"pm clear {PACKAGE}; logcat -c")
    shell(f"am start -W -n {PACKAGE}/.MainActivity"); time.sleep(10)
    for show in (21, 16498, 101922, 1535, 113415, 20, 11061, 5114):
        shell(f"am start -W -a android.intent.action.VIEW -d ikuzo://anime/anilist/{show} {PACKAGE}")
        time.sleep(3)
        opened = on_screen("OPTIONS")
        added = tap("Add to list")
        if added:
            watching = tap("Watching")
            shell("input swipe 160 576 160 320 300"); time.sleep(0.9)
            saved = tap("Save")
        else:
            watching = saved = None
        before = focus()
        shell("input keyevent KEYCODE_BACK"); time.sleep(0.9)
        after = focus()
        bad = PACKAGE not in after
        say(f"{turn} {show:6} opened={opened} added={added} watching={watching} saved={saved} {'LEFT: ' + before + ' -> ' + after if bad else 'ok'}")
        if bad:
            S["screenshot"](f"left-{turn}-{show}")
            say(shell(f"dumpsys activity exit-info {PACKAGE} | head -30"))
            say(shell("logcat -b crash -d | tail -60"))
            shell(f"am start -W -n {PACKAGE}/.MainActivity"); time.sleep(4)
    go_to(S["HOME_TABS"], 0)
    say(f"{turn} home={on_screen('WATCHING (8)')} focus={focus()}")
open(f"{OUT}/logcat.txt", "w").write(shell("logcat -d"))
