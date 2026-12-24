# s8_probe.py: five minutes at the S8 that settle what the foreign tables only guess (pult_bridge.py --probe-s8, with the
# unit cypherdj-pult stopped). The two screens lead: push the crossfader switches, press the key at the arrow and the named keys,
# turn the right dials and the TEMPO knob, then lamps light up and pad 1 answers yes, pad 2 no. It writes s8_keys.json and
# s8_leds.json, which the bridge reads at its next start, and a report of every answer. It talks to the S8 only: no MIDI, no page
# server, no sound. Probe is the model (reports and time in, screens and lights out), run() the device around it.
import json
import os
import re
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

import assignment as belegung
import nidrv
import s8_display as s8_anzeige
import s8_map as K
import s8_led
import s8_lights
import s8_usb
from s8_paint import FONT, GELB, GRAU, GRUEN, H, HG, ROT, TEXT, W, cut

S8_PID, S8_IFACE = 0x1370, 5
TOTAL_S = 300.0          # the probe ends here at the latest and writes what it has
INTRO_S, KEY_S, DIAL_S, LAMP_S = 6.0, 9.0, 9.0, 10.0
DONE_S = 6.0             # the closing screen stays this long
DIAL_COUNTS = 60         # a dial counts as turned after this much way (1000 = one turn)
TEMPO_STEPS = 2          # changes of a 4-bit counter that name the TEMPO knob
KEY_BYTES = {"left": range(4, 10), "right": range(12, 18), "mixer": range(20, 26)}   # where report 0x01 carries the keys
DIAL_WORDS = range(1, 17, 2)                                                        # low bytes of the screen dials in report 0x02
SMALL_WORDS = "MUTE drums    T5 CELL 2    126.0 8A    FX1 on A"   # in the 12 px of the screens: readable from where he stands?
NO_ANSWER = "no answer"
RIGHT_CHECKS = ("sync", "flux", "fx_1")   # right keys that are asked to see whether the right side mirrors the left
# the named keys of a deck section: (name, what the screen says)
DECK_KEYS = (
    ("pad_1", "PAD 1: top row, first pad"), ("pad_2", "PAD 2: top row, second pad"),
    ("browse_press", "push the BROWSE knob down"), ("loop_press", "push the LOOP knob down"), ("sync", "SYNC"), ("flux", "FLUX"),
    ("shift", "SHIFT"), ("deck", "DECK"), ("hotcue", "HOTCUE"), ("freeze", "FREEZE"), ("remix", "REMIX"), ("back", "BACK"),
    ("capture", "CAPTURE"), ("edit", "EDIT"), ("fx_select", "FX SELECT"),
    *((f"fx_{n}", f"FX key {n} from the left, above the screen") for n in range(1, 5)),
    *((f"on_{n}", f"key {n} from the left, below the faders") for n in range(1, 5)),
)


def _ask(text):
    """The prompt for a named key: the entries that are a whole instruction already stay as they are."""
    return text if text.startswith("push ") else f"press {text}"


@dataclass
class Step:
    kind: str                       # intro, key, dial, tempo, read, lamp
    screen: int                     # 0 the left screen leads, 1 the right one
    text: str
    name: str = ""
    area: str = ""                  # key steps: which bytes of report 0x01 may answer (KEY_BYTES)
    arrow: tuple = None             # (0 left / 1 right of the screen, row 0..3)
    report: int = 0x80              # lamp steps: 0x80 both deck sections, 0x82 the mixer
    lamps: dict = field(default_factory=dict)   # lamp steps: card name -> byte offsets


def _lamp(name, text, lamps, report=0x80, arrow=None):
    return Step("lamp", 0, text, name, report=report, lamps=lamps, arrow=arrow)


def _right_key(name, text):
    return Step("key", 1, f"on the RIGHT side, {_ask(text)}", f"right_{name}", "right")


def steps():
    """The probe from start to end. The lamps come last and the mixer lamps very last: what is left out when time runs short."""
    out = [Step("intro", 0, "Set the four crossfader switches to the middle. Then press only what a screen asks for.")]
    for c in "abcd":
        for side in ("left", "right"):
            out.append(Step("key", 0, f"push the crossfader switch under channel {c.upper()} to the {side.upper()}, then back",
                            f"xfader_assign_{side}_{c}", "mixer"))
    for screen, deck in enumerate(("left", "right")):
        for column, side in enumerate(("left", "right")):
            for row in range(4):
                out.append(Step("key", screen, "press the key at the arrow", f"{deck}_screen_{side}_{row + 1}", deck,
                                arrow=(column, row)))
    out += [Step("key", 0, _ask(text), f"left_{name}", "left") for name, text in DECK_KEYS]
    out += [_right_key(name, dict(DECK_KEYS)[name]) for name in RIGHT_CHECKS]
    out += [Step("dial", 1, f"turn dial {n} under the RIGHT screen", f"right_screen_encoder_{n}") for n in range(1, 5)]
    out.append(Step("tempo", 0, "turn the TEMPO knob in the middle of the mixer"))
    out.append(Step("read", 0, "Standing as you play: can you read the small line?", "small_words"))
    screen_keys = {f"screen_{side}_{n}": [30 + 4 * i + n - 1] for i, side in enumerate(("left", "right")) for n in range(1, 5)}
    out += [
        _lamp("fx", "Are the four FX keys above a screen lit?", {f"fx_{n}": [25 + n] for n in range(1, 5)}),
        _lamp("fx_select", "Is FX SELECT lit?", {"fx_select": [25]}),
        _lamp("screen", "Are the keys beside a screen lit?", screen_keys),
        _lamp("under", "Are the four keys below the faders lit?", {f"on_{n}": [40 + n] for n in range(1, 5)}),
        _lamp("back", "Are BACK, CAPTURE and EDIT lit?", {"back": [38], "capture": [39], "edit": [40]}),
        _lamp("hotcue", "Is HOTCUE lit?", {"hotcue": [45, 46]}),
        _lamp("loop", "Is the LOOP key lit?", {"loop": [47, 48]}),
        _lamp("freeze", "Is FREEZE lit?", {"freeze": [49, 50]}),
        _lamp("remix", "Is REMIX lit?", {"remix": [51, 52]}),
        _lamp("flux", "Is FLUX lit?", {"flux": [53]}),
        _lamp("deck", "Is DECK lit?", {"deck": [54, 55]}),
        _lamp("shift", "Is SHIFT lit?", {"shift": [56]}),
        _lamp("sync", "Is SYNC lit?", {"sync": [57, 58]}),
        _lamp("cue", "Is CUE lit?", {"cue": [59]}),
        _lamp("play", "Is PLAY lit?", {"play": [60]}),
        _lamp("loop_ring", "Is the ring around the LOOP knob lit?", {"loop_ring": list(range(61, 69))}),
        _lamp("mixer", "Are the FX keys of the mixer channels lit?", report=0x82, lamps={
            "fx_1_c": [45], "fx_2_c": [46], "fx_1_a": [47], "fx_2_a": [48], "fx_1_b": [51], "fx_2_b": [52], "fx_1_d": [53],
            "fx_2_d": [54]}),
        _lamp("meters", "Is any level meter of the mixer lit?", report=0x82, lamps={"meters": list(range(1, 45))}),
    ]
    return out


class Probe:
    """`keys` is the data of s8_keys.json, `card` of s8_leds.json: what stays where the probe gets no answer."""

    def __init__(self, keys, card, now):
        self.keys, self.card = keys, card
        self.started = self.since = now
        self.queue = steps()
        self.total = len(self.queue)
        self.found = {}         # key name -> [byte, mask]
        self.dials = {}         # dial name -> low byte in report 0x02
        self.tempo = None       # (byte, shift)
        self.lamps = {}         # lamp step name -> True / False
        self.answers = []       # one entry per step: {"name", "text", "result"}
        self.message = ""
        self._last = bytes(41)  # the last input report 0x01
        self._dial_last, self._dial_way, self._tempo_seen = None, {}, {}

    @property
    def finished(self):
        return not self.queue

    @property
    def step(self):
        return self.queue[0] if self.queue else None

    def _advance(self, result, now):
        step = self.queue.pop(0)
        if step.kind != "intro":
            self.answers.append({"name": step.name, "text": step.text, "result": result})
        self.since, self.message = now, ""
        self._dial_last, self._dial_way, self._tempo_seen = None, {}, {}
        if step.kind == "key" and step.name == f"right_{RIGHT_CHECKS[-1]}" and not self._right_mirrors_left():
            rest = [_right_key(n, text) for n, text in DECK_KEYS if n not in RIGHT_CHECKS and not n.startswith("pad_")]
            self.queue[:0] = rest
            self.total += len(rest)

    def _mirrored(self, name):
        byte, mask = self.found[name]
        return [byte + 8, mask]

    def _right_mirrors_left(self):
        return all(self.found[f"right_{n}"] == self._mirrored(f"left_{n}") for n in RIGHT_CHECKS
                   if f"right_{n}" in self.found and f"left_{n}" in self.found)

    def tick(self, now):
        """Time passes: a step nobody answered is left, and after TOTAL_S all that remain."""
        if self.queue and now - self.started >= TOTAL_S:
            while self.queue:
                self._advance(NO_ANSWER, now)
            return
        step = self.step
        limits = {"intro": INTRO_S, "key": KEY_S, "dial": DIAL_S, "tempo": DIAL_S, "read": LAMP_S, "lamp": LAMP_S}
        if step and now - self.since >= limits[step.kind]:
            self._advance(NO_ANSWER, now)

    def seconds_left(self, now):
        return max(0.0, TOTAL_S - (now - self.started))

    def report(self, r, now):
        """One input report of the device."""
        step = self.step
        if r[0] == 0x02 and len(r) >= 17 and step and step.kind == "dial":
            return self._dial(step, r, now)
        if r[0] != 0x01 or len(r) < 26:
            return
        before, self._last = self._last, bytes(r)
        if not step:
            return
        if step.kind == "tempo":
            for shift in (0, 4):
                if (r[3] >> shift & 15) != (before[3] >> shift & 15):
                    self._tempo_seen[shift] = self._tempo_seen.get(shift, 0) + 1
                    if self._tempo_seen[shift] >= TEMPO_STEPS:
                        self.tempo = (3, shift)
                        return self._advance([3, shift], now)
            return
        rising = [[byte, 1 << i] for byte in range(4, 26) for i in range(8) if r[byte] & 1 << i and not before[byte] & 1 << i]
        if step.kind == "key":
            for bit in (b for b in rising if b[0] in KEY_BYTES[step.area]):
                taken = next((name for name, other in self.found.items() if other == bit), None)
                if taken:
                    self.message = f"already {taken.replace('_', ' ')}: press the other one"
                    continue
                self.found[step.name] = bit
                return self._advance(bit, now)
        elif step.kind in ("read", "lamp"):   # a question: pad 1 yes, pad 2 no
            for name, yes in (("left_pad_1", True), ("left_pad_2", False)):
                byte, mask = self.found.get(name, self.keys["keys"][name])
                if [byte, mask] in rising or [byte + 8, mask] in rising:   # the pads of either side answer
                    self.lamps[step.name] = yes
                    return self._advance("yes" if yes else "no", now)

    def _dial(self, step, r, now):
        values = {b: r[b] | r[b + 1] << 8 for b in DIAL_WORDS}
        before, self._dial_last = self._dial_last, values
        if before is None:
            return
        for byte, value in values.items():
            if byte in self.dials.values():
                continue
            self._dial_way[byte] = self._dial_way.get(byte, 0) + abs((value - before[byte] + 500) % 1000 - 500)
            if self._dial_way[byte] >= DIAL_COUNTS:
                self.dials[step.name] = byte
                return self._advance(byte, now)

    def lights(self):
        """{report id: the LED report} of the step: its lamps bright, everything else dark."""
        out = {rid: bytearray(length) for rid, length in s8_led.LED_BERICHT_LAENGE.items()}
        for rid, frame in out.items():
            frame[0] = rid
        step = self.step
        if step and step.kind == "lamp":
            for rid in ((0x80, 0x81) if step.report == 0x80 else (step.report,)):
                for offsets in step.lamps.values():
                    for o in offsets:
                        out[rid][o] = self.card["hell"]
        return {rid: bytes(frame) for rid, frame in out.items()}

    # -- the result ----------------------------------------------------------------------------------------------------------

    def answered(self):
        return bool(self.found or self.dials or self.tempo or self.lamps)

    def key_data(self):
        """s8_keys.json after the probe: every answer, the right side mirrored from the left where it was not asked, and for what
        got no answer the old place, unless that place now belongs to another key (then the key has none and never fires)."""
        found = dict(self.found)
        for name in list(found):
            deck, _, key = name.partition("_")
            if deck == "left" and not key.startswith("screen_"):
                found.setdefault(f"right_{key}", self._mirrored(name))
        keys = {**{n: bit for n, bit in self.keys["keys"].items() if bit not in found.values()}, **found}
        order = list(K.key_names())
        encoders = {**{n: b for n, b in self.keys["encoders"].items() if b not in self.dials.values()}, **self.dials}
        tempo = {"byte": self.tempo[0], "shift": self.tempo[1]} if self.tempo else self.keys["tempo_knob"]
        return {"version": 1, "probed": time.strftime("%Y-%m-%dT%H:%M:%S"),
                "keys": {n: keys[n] for n in sorted(keys, key=order.index)},
                "encoders": dict(sorted(encoders.items())), "tempo_knob": tempo}

    def card_data(self):
        """s8_leds.json after the probe: the lamps he saw are in, those he did not see are out, the rest stays."""
        card = {**self.card, "deck": dict(self.card["deck"]), "mixer": dict(self.card["mixer"])}
        for step in steps():
            if step.kind != "lamp" or step.name == "meters" or step.name not in self.lamps:
                continue
            section = card["mixer" if step.report == 0x82 else "deck"]
            for name, offsets in step.lamps.items():
                if self.lamps[step.name]:
                    section[name] = offsets
                else:
                    section.pop(name, None)
        return card

    def write(self, folder, report):
        """s8_keys.json and s8_leds.json into `folder` and the answers into `report`; nothing at all without a single answer."""
        if not self.answered():
            return False
        _dump(Path(folder) / "s8_keys.json", self.key_data())
        _dump(Path(folder) / "s8_leds.json", self.card_data())
        _dump(Path(report), {"probed": time.strftime("%Y-%m-%dT%H:%M:%S"), "meters_lit": self.lamps.get("meters"),
                             "steps": self.answers})
        return True


def _dump(path, data):
    """JSON with the lists of numbers on one line, written in one piece."""
    text = re.sub(r"\[\s*((?:\d+,\s*)*\d+)\s*\]", lambda m: "[" + ", ".join(re.findall(r"\d+", m[1])) + "]", json.dumps(data, indent=1))
    path.parent.mkdir(parents=True, exist_ok=True)
    half = path.with_name(path.name + ".tmp")
    half.write_text(text + "\n", encoding="utf-8")
    os.replace(half, path)


# -- the screens ----------------------------------------------------------------------------------------------------------------

def _wrap(d, text, font, width):
    lines = []
    for word in text.split():
        if lines and d.textlength(f"{lines[-1]} {word}", font=font) <= width:
            lines[-1] += f" {word}"
        else:
            lines.append(word)
    return lines


def draw(probe, disp, now):
    """The screen `disp` (0 left, 1 right) of the probe's step."""
    img = Image.new("RGB", (W, H), HG)
    d = ImageDraw.Draw(img)
    step = probe.step
    middle = W // 2
    if step is None:
        word = "done, thank you" if probe.answered() else "ended without an answer"
        d.text((middle, H // 2), word, font=FONT["titel"], fill=GRUEN if probe.answered() else ROT, anchor="mm")
        return np.asarray(img).copy()
    d.text((middle, 16), f"S8 PROBE   step {probe.total - len(probe.queue) + 1} of {probe.total}   {probe.seconds_left(now):.0f} s",
           font=FONT["small"], fill=GRAU, anchor="mm")
    if step.screen != disp and step.kind != "lamp":
        d.text((middle, H // 2), "look at the other screen", font=FONT["deck"], fill=GRAU, anchor="mm")
        return np.asarray(img).copy()
    lines = _wrap(d, step.text, FONT["titel"], W - 150)
    top = H // 2 - 14 * len(lines)
    for i, line in enumerate(lines):
        d.text((middle, top + 28 * i), line, font=FONT["titel"], fill=TEXT, anchor="mm")
    if step.kind == "read":
        d.text((middle, H - 80), SMALL_WORDS, font=FONT["small"], fill=TEXT, anchor="mm")
    if step.kind in ("read", "lamp"):
        d.text((middle, H - 44), "PAD 1 = yes      PAD 2 = no", font=FONT["titel"], fill=GELB, anchor="mm")
    elif step.kind == "key" and probe.message:
        d.text((middle, H - 44), cut(d, probe.message, FONT["deck"], W - 20), font=FONT["deck"], fill=ROT, anchor="mm")
    elif step.kind != "intro":
        d.text((middle, H - 44), "nothing there? wait, it moves on", font=FONT["small"], fill=GRAU, anchor="mm")
    if step.arrow and step.kind == "key":
        column, row = step.arrow
        y = row * (H // 4) + H // 8
        tip, base = (4, 46) if column == 0 else (W - 4, W - 46)
        d.polygon([(tip, y), (base, y - 26), (base, y + 26)], fill=GELB)
    return np.asarray(img).copy()


# -- the device ------------------------------------------------------------------------------------------------------------------

def run(log, folder=None, report=None):
    """The probe at the real S8. Returns 0, or 2 when the device cannot be claimed."""
    folder = Path(folder or Path(__file__).resolve().parent)
    report = Path(report or belegung.ORDNER / "s8_probe_report.json")
    dev = nidrv.find_ni(S8_PID)
    if not dev:
        log("S8: not found")
        return 2
    try:
        t = nidrv.UsbfsTransport(dev, S8_IFACE, ep_in=0x84, ep_out=0x03, in_size=256)
        screens = s8_anzeige.open_display(dev)
    except (OSError, RuntimeError) as e:
        log("S8: cannot claim the device:", e, "- stop the unit cypherdj-pult first, it holds the S8")
        return 2
    probe = Probe(K.key_map(), s8_led.lade_karte(s8_lights.CARD), time.monotonic())
    lock, stop = threading.Lock(), threading.Event()
    usb = s8_usb.S8Usb(t, log)
    usb.senden(bytes([0xF3, 0x01]))  # the handshake before the host drives the lights

    def show():
        shown, lit, ended = [None, None], {}, None
        while not stop.is_set():
            now = time.monotonic()
            with lock:
                probe.tick(now)
                pictures = [draw(probe, disp, now) for disp in (0, 1)]
                lights = probe.lights()
            if probe.finished and ended is None:
                ended = now
            for rid, frame in lights.items():
                if lit.get(rid) != frame:
                    usb.senden(frame)
                    lit[rid] = frame
            for disp, picture in enumerate(pictures):
                if shown[disp] is None or not np.array_equal(shown[disp], picture):
                    try:
                        screens.bulk_out(s8_anzeige.rle_rahmen(disp, picture)[0], endpoint=0x04, timeout_ms=1000)
                        shown[disp] = picture
                    except OSError as e:
                        log("S8 probe: screen not taken:", e)
            if ended is not None and now - ended >= DONE_S:
                stop.set()
            stop.wait(0.05)

    painter = threading.Thread(target=show, daemon=True)
    painter.start()
    try:
        for r in usb.berichte(stop):
            with lock:
                probe.report(r, time.monotonic())
    except (OSError, KeyboardInterrupt) as e:
        log("S8 probe: ended early:", repr(e))
    finally:
        stop.set()
        painter.join(timeout=2.0)
        written = probe.write(folder, report)
        t.close()
        screens.close()
    log("S8 probe: wrote", folder / "s8_keys.json", folder / "s8_leds.json", report) if written else log("S8 probe: no answer, nothing written")
    return 0
