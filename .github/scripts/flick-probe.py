"""Temporary: which touches open a show, on which version. Usage: flick-probe.py <package> <out>"""
import subprocess, sys, time, re
PKG, OUT = sys.argv[1:3]
def sh(c): return subprocess.run(["adb","shell",c],capture_output=True).stdout.decode(errors="replace")
W,H = map(int, re.findall(r"(\d+)x(\d+)", sh("wm size"))[-1])
def dump():
    for _ in range(3):
        sh("rm -f /sdcard/u.xml; uiautomator dump /sdcard/u.xml"); t = sh("cat /sdcard/u.xml")
        if "<node" in t: return t
        time.sleep(.5)
    return ""
def tap(text):
    m = re.search(r'(?:text|content-desc)="%s[^"]*"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"' % text, dump())
    if m: a,b,c,d = map(int,m.groups()); sh(f"input tap {(a+c)//2} {(b+d)//2}")
    return bool(m)
log = open(f"{OUT}/probe.txt","w")
def note(*a):
    print(*a, flush=True); print(*a, file=log, flush=True)
sh(f"pm grant {PKG} android.permission.POST_NOTIFICATIONS")
for s in ("window_animation_scale","transition_animation_scale","animator_duration_scale"): sh(f"settings put global {s} 1")
sh(f"am start -W -n {PKG}/.MainActivity"); time.sleep(10)
def calendar():
    sh(f"am start -W -a android.intent.action.VIEW -d ikuzo://calendar {PKG}"); time.sleep(4)
    for t in ("TUESDAY","THURSDAY"): tap(t); time.sleep(2.5)
def home():
    for _ in range(4):
        t = dump()
        if 'Open menu' in t: return
        sh("input keyevent KEYCODE_BACK"); time.sleep(1)
    calendar()
calendar()
x, lo, hi, mid = W//2, round(H*.85), round(H*.35), round(H*.6)
up, down, t = f"input swipe {x} {lo} {x} {hi} 70", f"input swipe {x} {hi} {x} {lo} 70", f"input tap {x} {mid}"
CASES = {
 "one flick from rest": up,
 "one flick, slower": f"input swipe {x} {lo} {x} {hi} 250",
 "two flicks": f"{up}; {up}",
 "three flicks back": f"{down}; {down}; {down}",
 "flick, then tap": f"{up}; {t}",
 "flick, 0.3 s, tap": f"{up}; sleep 0.3; {t}",
 "flick, 0.3 s, flick": f"{up}; sleep 0.3; {up}",
}
for name, cmd in CASES.items():
    opened = 0
    for i in range(6):
        if i % 3 == 0 and "back" not in name: sh(f"input swipe {x} {hi} {x} {lo} 300; sleep 0.8; " * 5); time.sleep(1); home()
        if "back" in name: sh(f"input swipe {x} {lo} {x} {hi} 300; sleep 0.8; " * 3); time.sleep(1); home()
        sh("logcat -c"); sh(cmd); time.sleep(1.5)
        if 'Open menu' not in dump():
            opened += 1
            if opened == 1:
                with open(f"{OUT}/{name.replace(' ','-').replace(',','')}.png","wb") as f: f.write(subprocess.run(["adb","exec-out","screencap","-p"],capture_output=True).stdout)
            home()
    note(f"{name:24} opened a show {opened}/6")
