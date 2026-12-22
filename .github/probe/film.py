"""Temporary: a flick of which only the start and the end are reported. Usage: film.py <package> <out>"""
import subprocess, sys, time
PKG, OUT = sys.argv[1:3]
def sh(c): return subprocess.run(["adb","shell",c],capture_output=True).stdout.decode(errors="replace")
def here():
    sh("uiautomator dump /sdcard/u.xml"); return "Open menu" in sh("cat /sdcard/u.xml")
sh(f"am start -W -a android.intent.action.VIEW -d ikuzo://calendar {PKG}"); time.sleep(12)
for name, y0, y1 in (("down", 224, 544), ("up", 544, 224), ("a tap", 384, 384), ("a sloppy tap", 384, 392)):
    opened = 0
    for i in range(5):
        sh(f"input motionevent DOWN 160 {y0}; input motionevent UP 160 {y1}"); time.sleep(1.5)
        if not here():
            opened += 1; sh("input keyevent KEYCODE_BACK"); time.sleep(1.5)
    print(f"{name:14} opened a show {opened}/5", flush=True)
