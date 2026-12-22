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
def shot(name):
    with open(f"{OUT}/{name}.png","wb") as f: f.write(subprocess.run(["adb","exec-out","screencap","-p"],capture_output=True).stdout)
def where(d=None):
    """Titles on screen with their heights: where the list stands."""
    out = []
    for m in re.finditer(r'text="([^"]+)"[^>]*bounds="\[(\d+),(\d+)\]', d or dump()):
        if int(m[3]) > H*.25 and int(m[2]) > W*.25 and not re.match(r"in |20|[A-Z][a-z]+ \d+ at|MY|Home|Book|Disc|Cal|Stats", m[1]): out.append(f"{m[1][:14]}@{m[3]}")
    return " ".join(out[:2])
def top():
    home(); sh(f"input swipe {x} {hi} {x} {lo} 300; sleep 0.6; " * 6); time.sleep(1); home()
def replay():
    note("-- replay of the test that failed")
    def step(name):
        d = dump(); note(f"  {name:22}", "list" if "Open menu" in d else "NOT THE LIST", where(d))
        if "Open menu" not in d: shot("replay-" + name.replace(" ","-")); home()
    step("start")
    sh(f"{up}; screencap /sdcard/a; screencap /sdcard/b"); step("control flick")
    sh(f"{down}; {down}; {down}"); time.sleep(3); step("three back")
    for i in range(3): sh(f"{up}; {t}"); time.sleep(1.2); step(f"flick and tap {i}")
replay()
note("-- from the top each time")
for delay in (0, .15, .3, .5, .8):
    top()
    same = sh(f"{up}; sleep {delay}; screencap /sdcard/a; date +%s%3N; screencap /sdcard/b; cmp -s /sdcard/a /sdcard/b; echo $?").split()[-1]
    time.sleep(2.5); rest = where()
    for i in range(3):
        top(); sh(f"{up}; sleep {delay}; {t}"); time.sleep(1.5)
        d = dump(); opened = "Open menu" not in d
        if opened: home(); time.sleep(.5); d = dump()
        note(f"  tap after {delay:4} s", "moving" if same == "1" else "at rest", "OPENED" if opened else "stayed", "| stopped at", where(d), "| untouched:", rest)
