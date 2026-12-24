# s8_pictures.py: the pictures of an S8 screen that are no waveform of a deck: the open library, an empty place, a drum machine,
# a SEQ deck and the envelope of a channel. Drawing only: no device, no network.
import numpy as np

import konsole
import s8_desk
import s8_places
from s8_paint import (BAND, ENVELOPE_PEAKS, FONT, FX_H, GELB, GRAU, GRUEN, HEAD_Y, HG, LINIE, MID_W, MID_X, PICTURE, ROT, TEXT, cut,
                      ink_on, shade)

TITLE_Y = PICTURE[0] + 9          # the first line inside the picture zone
# a drum machine: the head, one row of eight boxes per unit, where the running pattern stands in its bar, the envelope
UNIT_Y, UNIT_H, UNITS_SHOWN = 91, 13, 4
BOX_X, BOX_W = MID_X + 98, 26
BAR_BOX = (BOX_X, 141, BOX_W * s8_places.PADS, 10)     # x, y, width, height
MACHINE_ENVELOPE = (MID_X + 4, 154, MID_W - 8, 27)
# a module: the envelope fills the zone under its name
MODULE_ENVELOPE = (MID_X + 4, 116, MID_W - 8, 64)
# a SEQ deck: one row per pattern with sixteen cells
SEQ_Y, SEQ_H = 86, 12
CELL_X, CELL_W = MID_X + 88, 16
WAITING = (255, 255, 255)
CLOSED_HINT = "channel closed: turn LEVEL"

# the library: column titles, five rows, the overview of the marked track (painted every frame), one line that says what the keys do
LIST_HEAD_Y, ROW_Y, ROW_H = 74, 88, 15
TITLE_X, TITLE_W = MID_X + 16, 220
BPM_R, KEY_X, LEN_R, STATE_R = MID_X + 260, MID_X + 270, MID_X + 336, MID_X + MID_W - 4
OVERVIEW = (MID_X + 4, 156, MID_W - 8, 15)     # x, y, width, height
HINT_Y = 177
# the FX zone: the words of the knobs in one line, the keys under them in boxes, one column per knob
KNOB_Y, KEY_TOP, KEY_BOTTOM = 7, 13, FX_H - 1
FX_W, KEY_GAP = MID_W // 4, 3


# a side without a track that works on a machine or SEQ deck (s8_desk.py): what PLAY does, and four strips over the faders
STATE_WORD = {"running": "running", "stopped": "stopped", "starting": "starts on 1", "stopping": "stops on 1", "empty": "no pattern",
              "no_notes": "no notes", "unknown": "no data"}
STATE_FILL = {"running": GRUEN, "starting": GELB, "stopping": GELB}
STRIP_APART = 4   # 7-bit steps between a level and its fader before the screen marks the two as apart


def desk_line(d, letter, colour, title, state, closed=False):
    """In the place of the deck line: what PLAY starts and stops, and whether it runs; `closed`: the channel is shut."""
    middle = FX_H + 10
    d.rectangle([MID_X, FX_H, MID_X + MID_W - 1, FX_H + 20], fill=BAND)
    head = f"PLAY = {letter}"
    d.text((MID_X + 6, middle), head, font=FONT["deck"], fill=colour, anchor="lm")
    left = MID_X + 6 + d.textlength(head, font=FONT["deck"]) + 10
    word, fill = STATE_WORD[state], STATE_FILL.get(state)
    if closed and state == "running":
        word, fill = "running, unheard", GELB
    right = MID_X + MID_W - 6
    box = [right - d.textlength(word, font=FONT["pad"]) - 14, middle - 8, right, middle + 8]
    d.rounded_rectangle(box, radius=4, fill=fill, outline=None if fill else LINIE)
    d.text(((box[0] + box[2]) // 2, middle), word, font=FONT["pad"], fill=HG if fill else GRAU, anchor="mm")
    d.text((left, middle), cut(d, title, FONT["deck"], box[0] - left - 8), font=FONT["deck"], fill=colour, anchor="lm")


def way(strip, at):
    """"▲" or "▼": which way the fader at `at` (7 bit, None unknown) has to go to meet the level of an open strip, None when it
    is there or nothing has to be met."""
    if strip is None or at is None or strip["db"] is None or strip["mute"]:
        return None
    held = s8_desk.level_v7(strip["db"])
    return None if abs(held - at) <= STRIP_APART else "▲" if held > at else "▼"


def desk_strips(d, top, view, colour, hand):
    """Four columns over the faders and the ON keys: a unit or pattern with its level, `hand` four fader positions (None unknown)
    marked on the level bar, and what ON does. A fader that has not met the level yet: yellow, an arrow says which way."""
    width = MID_W // 4
    for n, strip in enumerate(view["slots"]):
        if strip is None:
            continue
        x, muted = MID_X + n * width, strip["mute"]
        db, arrow = strip["db"], way(strip, hand[n])
        level = "" if db is None else "off" if db <= -90 else f"{db:.0f} dB"
        if arrow:
            level = f"{arrow} {level}"
        room = width - 14 - (d.textlength(level, font=FONT["small"]) if level else 0)
        name = f"{strip['nr']} {strip['name']}" if view["kind"] == "seq" else strip["name"]
        d.text((x + 6, top + 5), cut(d, name, FONT["small"], room), font=FONT["small"], fill=colour, anchor="lm")
        if level:
            d.text((x + width - 4, top + 5), level, font=FONT["small"], fill=GELB if arrow else GRAU, anchor="rm")
        d.rectangle([x + 6, top + 11, x + width - 7, top + 13], outline=LINIE)
        if db is not None:
            held = s8_desk.level_v7(db)
            if held:
                d.rectangle([x + 6, top + 11, x + 6 + int((width - 13) * held / 127.0), top + 13], fill=ROT if muted else GRAU)
            at = hand[n]
            if at is not None:
                if arrow:
                    d.line([x + 6, top + 14, x + width - 7, top + 14], fill=GELB)
                mark = x + 6 + int((width - 13) * at / 127.0)
                d.rectangle([mark, top + 10, mark + 2, top + 14], fill=ROT if muted else GELB if arrow else GRAU)
        if muted:
            d.rounded_rectangle([x + 3, top + 15, x + width - 3, top + 29], radius=3, fill=ROT)
        dead = strip["empty"] and not muted   # no note: ON would change nothing
        word = "no notes" if dead else f"MUTE {strip['name']}"
        d.text((x + width // 2, top + 22), cut(d, word, FONT["small"], width - 6), font=FONT["small"],
               fill=HG if muted else GRAU if dead else TEXT, anchor="mm")


def fx_zone(d, knobs, keys, info):
    """`knobs` four times None or (text, ink), `keys` four times None or (word, colour, filled, waiting), `info` a reading without a box
    under the last knob."""
    for n, knob in enumerate(knobs):
        if knob:
            text, ink = knob
            d.text((MID_X + n * FX_W + 6, KNOB_Y), cut(d, text, FONT["small"], FX_W - 8), font=FONT["small"], fill=ink, anchor="lm")
    for n, key in enumerate(keys):
        if key is None:
            continue
        word, colour, filled, waiting = key
        x = MID_X + n * FX_W
        box = [x + KEY_GAP, KEY_TOP, x + FX_W - KEY_GAP, KEY_BOTTOM]
        d.rounded_rectangle(box, radius=3, fill=colour if filled else None, outline=WAITING if waiting else colour,
                            width=2 if waiting else 1)
        d.text(((box[0] + box[2]) // 2, (KEY_TOP + KEY_BOTTOM) // 2), cut(d, word, FONT["pad"], FX_W - 10), font=FONT["pad"],
               fill=ink_on(colour) if filled else colour, anchor="mm")
    if info:
        d.text((MID_X + MID_W - 6, (KEY_TOP + KEY_BOTTOM) // 2), cut(d, info, FONT["small"], FX_W - 8), font=FONT["small"],
               fill=GRAU, anchor="rm")


def library_head(d, view):
    """The head line: what is listed, where a load goes, how far down the list the mark is."""
    d.text((MID_X + 6, HEAD_Y), cut(d, view["head"], FONT["klein"], 210), font=FONT["klein"], fill=TEXT, anchor="lm")
    d.text((MID_X + 226, HEAD_Y), f"LOAD INTO {view['target']}", font=FONT["deck"], fill=GELB, anchor="lm")
    if view["count"]:
        d.text((STATE_R, HEAD_Y), view["count"], font=FONT["small"], fill=GRAU, anchor="rm")


def library(d, view):
    """The rows of the open library (s8_library.Library.view)."""
    if view["empty"]:
        d.text((MID_X + MID_W // 2, sum(PICTURE) // 2), cut(d, view["empty"], FONT["deck"], MID_W - 12), font=FONT["deck"], fill=GRAU,
               anchor="mm")
    elif view["tracks"]:
        for x, word, anchor in ((TITLE_X, "title", "lm"), (BPM_R, "bpm", "rm"), (KEY_X, "key", "lm"), (LEN_R, "len", "rm")):
            d.text((x, LIST_HEAD_Y), word, font=FONT["mono"], fill=GRAU, anchor=anchor)
    for i, row in enumerate(view["rows"]):
        y = ROW_Y + i * ROW_H
        if row["marked"]:
            d.rectangle([MID_X + 2, y - 7, MID_X + MID_W - 3, y + 7], fill=BAND)
            d.text((MID_X + 6, y), ">", font=FONT["pad"], fill=GELB, anchor="lm")
        width = TITLE_W if row["kind"] == "track" else MID_W - 24
        d.text((TITLE_X, y), cut(d, row["title"], FONT["small"], width), font=FONT["small"], fill=TEXT, anchor="lm")
        if row["kind"] != "track":
            continue
        d.text((BPM_R, y), row["bpm"], font=FONT["small"], fill=TEXT, anchor="rm")
        d.text((KEY_X, y), row["key"], font=FONT["small"], fill=TEXT, anchor="lm")
        d.text((LEN_R, y), row["len"], font=FONT["small"], fill=GRAU, anchor="rm")
        if row["state"]:
            d.text((STATE_R, y), row["state"], font=FONT["small"], fill=ROT if row["state"] in ("missing", "failed") else GELB,
                   anchor="rm")
    if view["overview"]:
        x, y, width, height = OVERVIEW
        d.rectangle([x, y, x + width - 1, y + height - 1], outline=LINIE)
    said, ink = (view["busy"], GELB) if view["busy"] else (view["hint"], GRAU)   # a load or pre-listening in the hint's place
    d.text((MID_X + 6, HINT_Y), cut(d, said, FONT["small"], MID_W - 12), font=FONT["small"], fill=ink, anchor="lm")


def closed_hint(d, box):
    """In the place of an envelope: nothing of this channel is heard, and what opens it."""
    x, y, width, height = box
    d.text((x + width // 2, y + height // 2), CLOSED_HINT, font=FONT["klein"], fill=GELB, anchor="mm")


def machine(d, letter, colour, entry, page):
    """A drum machine (an entry of GET /maschine/stand): what plays, what comes next, which patterns its units hold."""
    run = entry.get("lauf") or {}
    playing, waiting = run.get("muster"), run.get("wartend")
    typ = str(entry.get("typ") or "")
    head = f"{letter} {'MACHINE' if typ in ('', 'frei') else typ.upper()}"
    d.text((MID_X + 6, TITLE_Y), head, font=FONT["deck"], fill=colour, anchor="lm")
    d.text((MID_X + 102, TITLE_Y), f"pattern {playing} playing" if playing else "stopped", font=FONT["klein"], fill=TEXT, anchor="lm")
    coming = "-" if not waiting else f"pattern {waiting['muster']}" if waiting.get("muster") else "stop"
    d.text((MID_X + 230, TITLE_Y), f"next: {coming}", font=FONT["klein"], fill=WAITING if waiting else GRAU, anchor="lm")
    first = page * s8_places.PADS + 1   # BROWSE turns these; the faders have their own count in the head line
    d.text((MID_X + MID_W - 4, TITLE_Y), f"pads {first}-{first + s8_places.PADS - 1}", font=FONT["small"], fill=GRAU, anchor="rm")
    units = entry.get("spuren") or []
    for i, unit in enumerate(units[:UNITS_SHOWN]):
        y = UNIT_Y + i * UNIT_H
        name = s8_places.unit_name(typ, i + 1, unit)
        d.text((MID_X + 6, y), cut(d, name, FONT["mono"], BOX_X - MID_X - 12), font=FONT["mono"], fill=TEXT, anchor="lm")
        own = unit.get("lauf") or {}
        cells = unit.get("zellen") or []
        for k in range(s8_places.PADS):
            nr = page * s8_places.PADS + k + 1
            cell = cells[nr - 1] if len(cells) >= nr else None
            x = BOX_X + k * BOX_W
            box = [x + 2, y - 5, x + BOX_W - 3, y + 5]
            if not cell:
                d.rectangle(box, outline=LINIE)
                continue
            tone = s8_places.cell_colour(cell)
            next_one = (own.get("wartend") or {}).get("muster") == nr
            d.rectangle(box, fill=tone if own.get("muster") == nr else shade(tone, 0.4), outline=WAITING if next_one else None)
    if len(units) > UNITS_SHOWN:
        d.text((BOX_X + BOX_W * s8_places.PADS + 6, UNIT_Y + (UNITS_SHOWN - 1) * UNIT_H), f"+{len(units) - UNITS_SHOWN} units",
               font=FONT["small"], fill=GRAU, anchor="lm")
    x, y, width, height = BAR_BOX
    d.text((MID_X + 6, y + height // 2), "bar position", font=FONT["mono"], fill=GRAU, anchor="lm")
    d.rectangle([x, y, x + width - 1, y + height - 1], outline=LINIE)


def bar_position(img, colour, entry, beat):
    """How far the running pattern of a machine is through its pass, at the core's `beat` (every frame)."""
    run = entry.get("lauf") or {}
    cell = s8_places.cell_of(entry, run["muster"]) if run.get("muster") else None
    length = (cell or {}).get("laenge_beats")
    if beat is None or not length:
        return
    since = beat - (run.get("ab_beat") or 0)
    part = (since % length) / length if since > 0 else 0.0
    x, y, width, height = BAR_BOX
    img[y + 2:y + height - 2, x + 2:x + 2 + int((width - 4) * part)] = colour


def seq(d, letter, colour, name, view, state, page_of):
    """A SEQ deck: its name, whether it is heard (`state`), one row per pattern (seq_sicht), `page_of` = (page, pages)."""
    head = f"{letter} SEQ '{name}'" if name else f"{letter} SEQ"
    d.text((MID_X + 6, TITLE_Y), cut(d, head, FONT["deck"], 180), font=FONT["deck"], fill=colour, anchor="lm")
    if view["leer"]:
        d.text((MID_X + MID_W // 2, sum(PICTURE) // 2), "no pattern", font=FONT["deck"], fill=GRAU, anchor="mm")
        return
    d.text((MID_X + 192, TITLE_Y), f"{view['anzahl']} pattern{'' if view['anzahl'] == 1 else 's'}", font=FONT["small"], fill=GRAU,
           anchor="lm")
    d.text((MID_X + 268, TITLE_Y), state, font=FONT["klein"], fill=TEXT if state == "running" else GELB, anchor="lm")
    if page_of[1] > 1:   # which patterns the pads are (BROWSE)
        first = page_of[0] * s8_places.PADS + 1
        d.text((MID_X + MID_W - 4, TITLE_Y), f"pads {first}-{min(first + s8_places.PADS - 1, view['anzahl'])}", font=FONT["small"],
               fill=GRAU, anchor="rm")


def seq_rows(d, colour, view, pending):
    """The rows of the patterns; `pending` {spur_id: mute} are the changes that wait for the bar."""
    dim, bright = shade(colour, 0.45), tuple(min(255, int(c * 0.6 + 255 * 0.4)) for c in colour)
    for i, row in enumerate(view["zeilen"]):
        y = SEQ_Y + i * SEQ_H
        muted = row["stumm"]
        ink = GRAU if muted else TEXT
        d.text((MID_X + 4, y + SEQ_H // 2), str(row["nr"]), font=FONT["mono"], fill=GRAU, anchor="lm")
        d.text((MID_X + 20, y + SEQ_H // 2), cut(d, row["name"], FONT["mono"], CELL_X - MID_X - 24), font=FONT["mono"], fill=ink,
               anchor="lm")
        for k, c in enumerate(row["zellen"]):
            if c == " ":
                continue
            x = CELL_X + k * CELL_W
            fill = {"o": dim, "x": colour, "X": bright}.get(c) or ((34, 37, 45) if k % 4 else (48, 52, 62))
            if muted and c in "oxX":
                fill = shade(colour, 0.3)
            d.rectangle([x + 1, y + 1, x + CELL_W - 2, y + SEQ_H - 2], fill=fill)
        right = CELL_X + CELL_W * 16 + 6
        if row["spur_id"] in pending:
            d.text((right, y + SEQ_H // 2), "> mute" if pending[row["spur_id"]] else "> on", font=FONT["small"], fill=GELB, anchor="lm")
        elif muted:
            d.text((right, y + SEQ_H // 2), "muted", font=FONT["small"], fill=GRAU, anchor="lm")


def playheads(img, view):
    """A white frame around the cell each pattern plays (every frame)."""
    for i, row in enumerate(view["zeilen"]):
        k = row["kopf_index"]
        if k is None:
            continue
        x, y = CELL_X + k * CELL_W, SEQ_Y + i * SEQ_H
        img[[y, y + SEQ_H - 1], x:x + CELL_W] = WAITING
        img[y:y + SEQ_H, [x, x + CELL_W - 1]] = WAITING


def envelope(img, box, colour, peaks):
    """The newest peaks of a channel (one byte each, the newest right), mirrored around the middle of `box` (every frame)."""
    x, y, width, height = box
    line = np.zeros(ENVELOPE_PEAKS, dtype=np.int64)
    tail = np.frombuffer(peaks[-ENVELOPE_PEAKS:], dtype=np.uint8)
    if len(tail):
        line[-len(tail):] = tail
    columns = line[np.arange(width) * ENVELOPE_PEAKS // width]
    half = height // 2
    reach = columns * (half - 1) // 255
    rows = np.arange(height)[:, None]
    mask = (rows >= half - reach) & (rows < half + reach)
    part = img[y:y + height, x:x + width]
    part[mask] = colour
    part[half, :] = shade(colour, 0.5)


def empty_place(d, letter, place):
    """A place that holds nothing: how to put something there."""
    middle = sum(PICTURE) // 2
    d.text((MID_X + MID_W // 2, middle - 16), f"{letter} is empty", font=FONT["titel"], fill=GRAU, anchor="mm")
    what = "a track or a module" if place <= konsole.PLAYERS else "a module as SEQ"
    d.text((MID_X + MID_W // 2, middle + 18), f"turn BROWSE = load {what}", font=FONT["klein"], fill=TEXT, anchor="mm")
