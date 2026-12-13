# The box's screen for the owner: JPEG pictures out on stdout (4-byte length, then the picture), the owner's mouse and keys in on stdin
# (one JSON object a line). Pictures are made only while agentnet says {"watch": true}, and only sent when the screen changed. Nothing
# of the input is kept, logged or written anywhere: it goes to the X server of this box and nowhere else.
import io, json, os, struct, sys, threading, time
from Xlib import X, XK, display
from Xlib.ext import xtest
from PIL import Image

d = display.Display(); root = d.screen().root; geo = root.get_geometry(); W, H = geo.width, geo.height
out, watching, last, lock = sys.stdout.buffer, threading.Event(), [b""], threading.Lock()

def pictures():
    dd = display.Display(); r = dd.screen().root
    while True:
        watching.wait()
        t = time.time()
        try:
            raw = r.get_image(0, 0, W, H, X.ZPixmap, 0xFFFFFFFF).data
            if raw != last[0]:
                last[0] = raw; b = io.BytesIO()
                Image.frombytes("RGB", (W, H), raw, "raw", "BGRX").save(b, "JPEG", quality=70)
                j = b.getvalue()
                out.write(struct.pack(">I", len(j)) + j); out.flush()
        except (BrokenPipeError, OSError): os._exit(0)
        except Exception: pass
        time.sleep(max(0.0, 0.1 - (time.time() - t)))

NAMES = {"Enter": "Return", "Backspace": "BackSpace", "Tab": "Tab", "Escape": "Escape", "Delete": "Delete", "Home": "Home", "End": "End",
         "PageUp": "Prior", "PageDown": "Next", "ArrowLeft": "Left", "ArrowRight": "Right", "ArrowUp": "Up", "ArrowDown": "Down", "Insert": "Insert",
         "Shift": "Shift_L", "Control": "Control_L", "Alt": "Alt_L", "Meta": "Super_L", "CapsLock": "Caps_Lock", " ": "space",
         **{f"F{i}": f"F{i}" for i in range(1, 13)}}
spare = [k for k in range(255, 8, -1) if not any(d.keycode_to_keysym(k, i) for i in range(4))][:1] or [254]

def keysym(key):
    if key in NAMES: return XK.string_to_keysym(NAMES[key])
    if len(key) == 1:
        c = ord(key)
        return c if 0x20 <= c <= 0x7E or 0xA0 <= c <= 0xFF else 0x01000000 + c
    return 0

def code(sym):
    """The key code and whether Shift is needed. A sign that the keyboard map lacks gets the spare key code for a moment."""
    for kc, index in d.keysym_to_keycodes(sym):
        if index in (0, 1): return kc, index == 1
    d.change_keyboard_mapping(spare[0], [(sym, sym)]); d.sync()
    return spare[0], False

# The modifiers of a key event (bits of watch.ts: Alt 1, Control 2, Meta 4, Shift 8; box.ts made a Mac's Cmd into Control). Each one that
# is not down yet goes down with the key and up with it, so Control+A selects all and Shift+Left selects a letter.
MODS = [(bit, d.keysym_to_keycode(XK.string_to_keysym(n))) for bit, n in ((2, "Control_L"), (1, "Alt_L"), (8, "Shift_L"), (4, "Super_L"))]
down, extra = set(), {}
def press(kc): xtest.fake_input(d, X.KeyPress, kc); down.add(kc)
def release(kc): xtest.fake_input(d, X.KeyRelease, kc); down.discard(kc)
# The owner gets the web page and nothing else of Chrome: no key that opens a tab, a window, a menu, a dialog or the developer tools.
# A modifier alone does nothing (it goes down with its key), so Control+click opens no tab. Control works only for editing text. Alt and
# Meta are left out: a Mac's Option+L that makes an @ arrives as the @ itself.
EDIT = set("acvxzy") | {"ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Backspace", "Delete", "Home", "End"}
BARRED = {"Shift", "Control", "Alt", "Meta", "CapsLock"} | {f"F{i}" for i in range(1, 13)}
def key(is_down, key, mods=0):
    sym = keysym(key)
    if not sym or key in BARRED: return
    if mods & 2 and (key if len(key) > 1 else key.lower()) not in EDIT: return
    if mods & 2 and mods & 8 and len(key) == 1 and key.lower() != "z": return # Control+Shift+C is the developer tools
    if mods & 5 and len(key) > 1: return # Alt+Home, Alt+Left
    mods &= 10
    kc, shift = code(sym)
    if is_down:
        mine = [m for bit, m in MODS if (mods | (8 if shift else 0)) & bit and m not in down and m != kc]
        for m in mine: press(m)
        press(kc)
        if mine: extra[kc] = mine
    else:
        release(kc)
        for m in reversed(extra.pop(kc, [])): release(m)

def event(e):
    k = e.get("kind")
    if k == "text":
        for ch in e["text"]: key(True, ch); key(False, ch)
    elif k == "key": key(e["action"] == "down", e["key"], int(e.get("modifiers") or 0))
    elif k == "mouse":
        x, y = int(min(max(e["x"], 0), 1) * (W - 1)), int(min(max(e["y"], 0), 1) * (H - 1))
        xtest.fake_input(d, X.MotionNotify, x=x, y=y)
        a = e["action"]
        if a in ("down", "up"):
            if e.get("button", "left") == "left": xtest.fake_input(d, X.ButtonPress if a == "down" else X.ButtonRelease, 1) # right: Chrome's menu, middle: a new tab
        elif a == "wheel":
            for delta, (minus, plus) in ((e.get("dy", 0), (4, 5)), (e.get("dx", 0), (6, 7))):
                for _ in range(min(10, int(abs(delta) // 50) or (1 if delta else 0))):
                    b = plus if delta > 0 else minus; xtest.fake_input(d, X.ButtonPress, b); xtest.fake_input(d, X.ButtonRelease, b)
    d.sync()

threading.Thread(target=pictures, daemon=True).start()
for line in sys.stdin:
    try:
        m = json.loads(line)
        if "watch" in m:
            if m["watch"]: last[0] = b""; watching.set()
            else: watching.clear()
        for e in m.get("events", []): event(e)
    except Exception: pass  # never an echo of what the owner typed
os._exit(0)
