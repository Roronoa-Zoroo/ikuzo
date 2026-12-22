"""Temporary: film the real calendar test. Usage: film.py <package> <out>"""
import subprocess, sys, threading, time
PKG, OUT = sys.argv[1:3]
stop = False
def film():
    n = 0
    while not stop:
        subprocess.run(["adb","shell",f"screenrecord --bugreport --time-limit 170 --bit-rate 2000000 /sdcard/film{n}.mp4"], capture_output=True); n += 1
t = threading.Thread(target=film, daemon=True); t.start()
src = open(".github/scripts/android-swipes.py").read()
# The test as it is, only without the swipes that follow, and with the time of every command.
src = src.replace('    go_to(CALENDAR_TABS, 4)\n    run("calendar"', '    return\n    run("calendar"')
src = src.replace('def shell(command):\n', 'def shell(command):\n    if "input" in command:\n        print(adb("shell", "date +%T.%3N").strip(), command, flush=True)\n')
sys.argv = ["android-swipes.py", PKG, OUT, "calendar"]
try:
    exec(compile(src, "android-swipes.py", "exec"), {"__name__": "__main__"})
except SystemExit as e:
    print("exit", e.code)
stop = True
subprocess.run(["adb","shell","pkill -INT screenrecord"]); time.sleep(4)
for n in range(4): subprocess.run(["adb","pull",f"/sdcard/film{n}.mp4",f"{OUT}/film{n}.mp4"], capture_output=True)
