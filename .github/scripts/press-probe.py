"""Temporary: which touches leave a row looking pressed after the finger is gone?"""
import re, subprocess, sys, time
import xml.etree.ElementTree as ET
PACKAGE, OUT = sys.argv[1], sys.argv[2]
def shell(c): return subprocess.run(["adb", "shell", c], capture_output=True, check=False).stdout.decode(errors="replace")
W, H = map(int, re.findall(r"(\d+)x(\d+)", shell("wm size"))[-1])
def nodes():
    shell("uiautomator dump /sdcard/ui.xml"); t = shell("cat /sdcard/ui.xml")
    try: return list(ET.fromstring(t[t.index("<?xml"):]).iter("node"))
    except Exception: return []
def tap(name):
    for n in nodes():
        if name in (n.get("text"), n.get("content-desc")):
            a, b, c, d = map(int, re.findall(r"\d+", n.get("bounds"))); shell(f"input tap {(a+c)//2} {(b+d)//2}"); time.sleep(1); return True
    print("no", name); return False
def shot(name):
    with open(f"{OUT}/{name}.png", "wb") as f: f.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True).stdout)
for s in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"): shell(f"settings put global {s} 1")
shell(f"am start -W -n {PACKAGE}/.MainActivity"); time.sleep(10)
for show in (21, 16498, 101922, 1535, 113415, 20, 11061, 5114):
    shell(f"am start -W -a android.intent.action.VIEW -d ikuzo://anime/anilist/{show} {PACKAGE}"); time.sleep(2.5)
    if tap("ADD TO LIST"):
        tap("Watching"); shell(f"input swipe {W//2} {int(H*.9)} {W//2} {int(H*.5)} 300"); time.sleep(1); tap("Save")
    shell("input keyevent KEYCODE_BACK"); time.sleep(1)
def home():
    for _ in range(4):
        if any(n.get("content-desc") == "Open menu" for n in nodes()): return
        shell("input keyevent KEYCODE_BACK"); time.sleep(1.2)
def top():
    home()
    for _ in range(2): shell(f"input swipe {W//2} {int(H*.35)} {W//2} {int(H*.8)} 120"); time.sleep(.5)
    time.sleep(3)
x = W // 2
up = f"input swipe {x} {int(H*.75)} {x} {int(H*.45)}"
down = f"input swipe {x} {int(H*.35)} {x} {int(H*.8)}"
side = f"input swipe 250 {int(H*.6)} 60 {int(H*.6)} 150"
back = f"input swipe 60 {int(H*.6)} 250 {int(H*.6)} 150"
cases = {
  "pull": f"{down} 250", "pull-twice": f"{down} 250; {down} 250", "pull-thrice": f"{down} 250; {down} 250; {down} 250",
  "scroll-then-pull": f"{up} 80; {down} 250; {down} 250; {down} 250",
  "glide-glide": f"{up} 60; {up} 60; {down} 60; {up} 60",
  "stop-glide-hold": f"{up} 60; input swipe {x} {int(H*.55)} {x} {int(H*.55)+3} 400",
  "sideways-cancel": f"input swipe {x} {int(H*.6)} {x-30} {int(H*.6)} 400",
  "sideways-back": f"{side}; sleep 1; {back}",
  "glide-sideways-back": f"{up} 60; {side}; sleep 1; {back}",
  "sideways-back-fast": f"{side}; {back}; {side}; {back}",
  "open-back": f"input tap {x} {int(H*.6)}; sleep 3; input keyevent KEYCODE_BACK",
  "open-back-fast": f"input tap {x} {int(H*.6)}; sleep 0.4; input keyevent KEYCODE_BACK",
  "double-tap-open": f"input tap {x} {int(H*.6)}; input tap {x} {int(H*.6)}; sleep 3; input keyevent KEYCODE_BACK; sleep 1; input keyevent KEYCODE_BACK",
  "tab-while-press": f"input swipe {x} {int(H*.6)} {x} {int(H*.6)} 200 & sleep 0.1; input tap {int(W*.3)} {int(H*.97)}; sleep 1; input tap {int(W*.1)} {int(H*.97)}",
}
shell("logcat -c")
for name, command in cases.items():
    top(); shell(f"log -t PROBE {name}"); shell(command)
    for wait in (0, 1, 3):
        time.sleep(1 if wait else 0); shot(f"{name}-{wait}")
with open(f"{OUT}/logcat.txt", "w") as f: f.write(shell("logcat -d"))
