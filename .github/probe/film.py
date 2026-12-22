"""Temporary: how far a finger may slip. Usage: film.py <package> <out>"""
import sys
PKG, OUT = sys.argv[1:3]
sys.argv = ["android-swipes.py", PKG, OUT, "cards"]
src = open(".github/scripts/android-swipes.py").read()
exec(src[: src.index("TESTS = {")])
def tries(where, y, slips):
    for slip in slips:
        opened = 0
        for i in range(4):
            go_home()
            shell(f"input motionevent DOWN 160 {y}; input motionevent UP 160 {y - slip}")
            time.sleep(1.5)
            now = on_screen("OPTIONS")
            opened += now
            if i == 0:
                screenshot(f"{where}-{y}-{slip}")
        print(f"{where:9} y {y} slip {slip:4} opened {opened}/4", flush=True)
shell(f"am start -W -a android.intent.action.VIEW -d ikuzo://calendar {PACKAGE}")
time.sleep(10)
go_to(CALENDAR_TABS, 2)
time.sleep(2)
tries("calendar", 512, (0, 8, 16, 40, 288))
fill_list()
tries("home", 512, (0, 8, 40, 288))
tries("home", 352, (0, 8, -160))
