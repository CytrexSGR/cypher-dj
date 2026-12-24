# s8_frame.py: what an S8 screen shows, as one 480x272 picture. Fixed zones: the tabs of the places A..D left and E..H right (on the
# height of the keys around the screen: kind, running, level, pre-listen), the line of the side's deck (PLAY = A), a head line, the
# picture of the shown place (waveform, SEQ deck, drum machine, envelope, loop player, scenes, library), the mirror of the eight
# pads, four columns over the faders and the keys under the screen, and at the bottom the words of the four dials. Every word names
# what the control at that spot does now. `bridge` is the shared dict of the bridge (lage, ansicht, sicht, keys, loop player,
# library, places), `screen` what the screen loop knows from the page server (session stand, levels, hot cues, machines, SEQ,
# envelopes, waveforms). Drawing only: no device, no network.
import math
import time

import numpy as np
from PIL import Image, ImageDraw

import konsole
import s8_deckkeys
import s8_desk
import s8_fx
import s8_lights
import s8_loopdeck
import s8_pictures
import s8_places
import s8_view as s8_sicht
from s8_paint import (BAND, CUE_FARBE, FONT, FX_H, GELB, GRAU, GRUEN, H, HEAD_Y, HG, LINIE, MID_W, MID_X, PER_SIDE, PICTURE,
                      PLACE_COLOUR, ROT, TAB_H, TAB_W, TEXT, W, cut, ink_on, shade)
from seq_view import seq_sicht

DECK_Y = FX_H                     # the line of the side's deck
WAVE_Y, WAVE_H = 69, 58          # the side's deck
OTHER_Y, OTHER_H = 129, 23       # the other side's deck at the same place of the same window, its letter left of it
OTHER_LETTER_W = 18
OVER_Y, OVER_H = 155, 27
ZOOM_BEATS = 32                  # the window without a zoom from the bridge (8 bars)
NOTICE_S = 3.0                   # a refused recording is named this long
TEMPO_S = 2.0                    # a tempo asked with the TEMPO knob is named this long
STEM_APART = 4                   # 7-bit steps between a stem and its fader before the screen marks the two as apart
# the section names of the track structure as the screen says them
SECTION_WORD = {"intro": "INTRO", "aufbau": "BUILD", "drop": "DROP", "break": "BREAK", "outro": "OUTRO", "voll": "FULL",
                "unbekannt": "section"}
PADS_Y, CELL_H = 184, 15      # the two rows of the pad mirror
ROW_STEP = CELL_H + 1
COL_Y = 216                   # the faders and the keys under the screen
DIAL_Y = 247
MASTER_LETTER, LOOPS_LETTER = "M", "L"   # the master and the loop player's strip in the channel list of an FX unit
KIND_CODE = {"track": "TRK", "strudel": "STR", "seq": "SEQ", "maschine": "MCH", "stems": "STM", "loops": "LPS", "leer": "--"}
# what a machine is, on its tab, once the screen loop has read it
MACHINE_CODE = {"rawline": "BASS", "lowline": "BASS", "takt16": "DRM", "rb338": "303", "frei": "BOX"}
KIND_WORD = {"strudel": "strudel", "stems": "stems module", "loops": "loop player", "maschine": "drum machine"}
LEVEL_FLOOR_DB = -60.0                              # the bottom of the level boxes


def _side(nr, bridge, screen):
    """Everything the two drawing passes need about side `nr`."""
    keys = bridge.get("keys")
    sicht = bridge["sicht"][nr]
    session = screen.session_now()
    lage = bridge.get("lage") or {}
    mode = s8_sicht.mode(sicht, session, (bridge.get("ansicht") or {}).get(nr) == "loops")
    lsicht = (bridge.get("loops_sicht") or {}).get(nr)
    player = bridge.get("loopdeck")
    zoom = (bridge.get("zoom") or {}).get(nr, ZOOM_BEATS)
    library, places = bridge.get("library"), bridge.get("places")
    page = places.page(nr) if places else 0
    pads, patterns = None, None
    if mode == "machine":
        patterns = screen.machine(sicht.place)
        pads = s8_places.machine_pads(patterns, page)
    elif mode == "seq":
        patterns = screen.seq_platz(sicht.place)
        pads = s8_places.seq_pads(patterns, page, places.pending(sicht.place) if places else {},
                                  PLACE_COLOUR[s8_sicht.LETTERS[sicht.place - 1]])
    desk = bridge.get("desk")   # the deck holds no track: the side's hands work on the shown machine or SEQ deck
    shown = desk.kind(nr, session) if desk and mode in s8_places.KINDS else None
    return {"desk": desk.view(nr, shown, screen) if shown else None, "nr": nr, "empty_deck": s8_desk.deck_empty(lage, sicht.deck), "sicht": sicht, "deck_nr": sicht.deck, "other_nr": bridge["sicht"][3 - nr].deck, "zoom": zoom, "session": session, "lage": lage, "regler": lage.get("regler") or {}, "mode": mode,
            "library": library.view(nr) if library else None,
            "fx": bridge.get("fx"), "tempo": bridge.get("tempo"),
            "page": page, "pads": pads, "patterns": patterns,   # of a shown machine or SEQ deck
            "keys": keys, "shift": bool(keys and keys.shift.get(nr)), "lsicht": lsicht,
            "player": player.deck(nr) if player else None, "beat": player.beat_jetzt() if player else None,
            "deck": next((x for x in lage.get("decks", []) if x.get("deck") == sicht.deck), {}),
            "loop_size": (bridge.get("loop_groesse") or {}).get(sicht.deck, 4), "bridge": bridge}


def signature(nr, bridge):
    """What the keys decide about the picture of side `nr`: when it changes, the frame is drawn again at once."""
    sicht, keys, lsicht = bridge["sicht"][nr], bridge.get("keys"), (bridge.get("loops_sicht") or {}).get(nr)
    library, places, fx = bridge.get("library"), bridge.get("places"), bridge.get("fx")
    desk = bridge.get("desk")
    return (desk and (desk.version, desk.paged.get(nr)),
            (bridge.get("ansicht") or {}).get(nr), sicht.place, sicht.scenes, sicht.freeze, _held(nr, bridge), sicht.deck,
            keys and keys.waiting.get(sicht.deck),
            sicht.fx_list, bridge.get("tempo"), fx and (getattr(fx, "version", 0), fx.notice(nr), fx.bar_state(nr)),
            library and (library.version, library.is_open(nr), library.notice(nr)),
            places and (places.version, places.page(nr), places.notice(nr)),
            bridge["sicht"][3 - nr].deck,
            (bridge.get("zoom") or {}).get(nr), (bridge.get("loop_groesse") or {}).get(sicht.deck),
            keys and (keys.shift.get(nr), keys.sync.get(sicht.deck), tuple(keys.is_muted(sicht.deck, n) for n in range(1, 5))),
            lsicht and (lsicht.haelfte, lsicht.paar, lsicht.slice, lsicht.fokus, lsicht.schicht),
            _capture_order(bridge, sicht.place))   # known only after the server answered the press


def _capture_order(bridge, place):
    """The id of the recording of fixed length CAPTURE ordered on `place`, None without one."""
    return getattr(bridge.get("loopdeck"), "capture_orders", {}).get(place)


def _held(nr, bridge):
    """The pads 0..7 of side `nr` that hold a roll."""
    held = list(bridge.get("rolls") or {})   # a copy: the input thread adds and removes while this draws
    return tuple(sorted(s8_loopdeck.PAD_NOTEN.index(note) for side, note in held if side == nr))


def rec_text(order, beat):
    """One line about a recording order at the core's `beat`: the countdown to its start, then the bar it is in."""
    head = f"REC {s8_sicht.LETTERS[s8_sicht.order_place(order) - 1]}"
    if order.get("zustand") == "wartet":
        return f"{head} waiting"
    start = order.get("ab_beat")
    if beat is None or start is None:
        return head
    left = start - beat
    if left > 0:
        n, unit = (math.ceil(left / 4), "bar") if left > 4 else (math.ceil(left), "beat")
        return f"{head} in {n} {unit}{'' if n == 1 else 's'}"
    bar = int(-left // 4) + 1
    if not order.get("beats"):
        return f"{head} open, bar {bar}"
    return f"{head} bar {min(bar, int(order['beats']) // 4)} of {int(order['beats']) // 4}"


def _recordings(screen):
    """{place: order} of the recordings that wait or run."""
    return {s8_sicht.order_place(o): o for o in screen.open_orders() if s8_sicht.order_place(o)}


def time_left(screen, nr):
    """"-2:14", the time left of the track on deck `nr` at the speed it plays; None without a track or its waveform."""
    fields, beat = screen.kopf(nr)
    wave = screen.welle(fields) if fields else None
    bpm = (fields.get("basis_bpm") or 0) * (fields.get("faktor") or 1) if fields else 0
    if wave is None or not bpm:
        return None
    rest = int(round(max(0.0, wave.beats_gesamt - beat) * 60.0 / bpm))
    return f"-{rest // 60}:{rest % 60:02d}"


def _runs(screen, nr):
    fields, _ = screen.kopf(nr)
    return int((fields or {}).get("status") or 0) >= 2


def _channel_closed(v, place):
    """Whether the channel fader of `place` is down: nothing of it is heard. /lage names the row once the core has reported it; a
    fader never moved is closed. `keylock` tells whether the core has spoken at all."""
    never_moved = -200.0 if v["regler"].get("keylock") is not None else 0.0
    return v["regler"].get(f"{konsole.PLACE_STRIPS[place - 1]}/fader", never_moved) <= -90


def _closed_word(place):
    """What is shut when nothing of a place is heard: its fader on the mixer (A to D), else its LEVEL dial."""
    return "fader off" if place <= konsole.PLAYERS else f"LEVEL {s8_sicht.LETTERS[place - 1]} off"


def _chip(d, x, text, fill, font="pad"):
    """A word on a filled field of the head line, from `x`."""
    d.rounded_rectangle([x, HEAD_Y - 8, x + d.textlength(text, font=FONT[font]) + 6, HEAD_Y + 8], radius=4, fill=fill)
    d.text((x + 3, HEAD_Y), text, font=FONT[font], fill=HG, anchor="lm")


# -- static parts -------------------------------------------------------------------------------------------------------

def _tab_box(place):
    x = 0 if place <= PER_SIDE else W - TAB_W
    return x, (place - 1) % PER_SIDE * TAB_H


def _tabs(d, v, screen):
    recording = _recordings(screen)
    for place, letter in enumerate(s8_sicht.LETTERS, 1):
        x, y = _tab_box(place)
        colour = PLACE_COLOUR[letter]
        shown = place == v["sicht"].place and v["mode"] != "loops"
        strip = konsole.PLACE_STRIPS[place - 1]
        pfl = (v["regler"].get(f"{strip}/pfl") or 0) >= 0.5
        d.rectangle([x + 1, y + 1, x + TAB_W - 2, y + TAB_H - 2], fill=colour if shown else BAND,
                    outline=GELB if pfl else None, width=2)
        if pfl and shown:  # yellow on the place colour hardly shows: a dark frame between them
            d.rectangle([x + 3, y + 3, x + TAB_W - 4, y + TAB_H - 4], outline=HG, width=2)
        ink = HG if shown else colour
        d.text((x + 6, y + 4), letter, font=FONT["letter"], fill=ink)
        kind = s8_sicht.kind_of(v["session"], place)
        left = None   # of a running deck, in the place of its kind
        if place <= konsole.PLAYERS and kind in s8_sicht.DECK_KINDS and _runs(screen, place):
            left = time_left(screen, place)
        word = KIND_CODE.get(kind, "")
        if kind == "maschine":
            word = MACHINE_CODE.get((screen.machine(place) or {}).get("typ"), word)
        code = "PFL" if v["shift"] else "REC" if place in recording else left or word
        if code:
            ink = HG if shown else GELB if v["shift"] and pfl else ROT if code == "REC" else TEXT if code == left else GRAU
            if shown and pfl:   # the word cuts the dark frame, else its first sign would sink into it
                d.rectangle([x + 3, y + 30, x + TAB_W - 4, y + 42], fill=colour)
            d.text((x + TAB_W // 2, y + 36), code, font=FONT["pad" if code == left else "small"], fill=ink, anchor="mm")
        d.rectangle([x + 8, y + 47, x + TAB_W - 9, y + 61], outline=HG if shown else LINIE, fill=HG if shown else None)


def _deck_line(d, v, screen):
    """PLAY = A, title, tempo and key, time left (large), SYNC or the start that waits for the downbeat."""
    nr, deck = v["deck_nr"], v["deck"]
    colour = PLACE_COLOUR[s8_sicht.LETTERS[nr - 1]]
    d.rectangle([MID_X, DECK_Y, MID_X + MID_W - 1, DECK_Y + 20], fill=BAND)
    middle = DECK_Y + 10
    head = f"PLAY = {s8_sicht.LETTERS[nr - 1]}"
    if v["mode"] in s8_places.KINDS:   # a machine or SEQ deck is shown below: PLAY is not for it
        head += " track"
    d.text((MID_X + 6, middle), head, font=FONT["deck"], fill=colour, anchor="lm")
    left = MID_X + 6 + d.textlength(head, font=FONT["deck"]) + 10
    right = MID_X + MID_W - 6
    fields, _ = screen.kopf(nr)
    chip, chip_w, chip_fill = None, 40, colour
    if v["keys"] and v["keys"].waits(nr, int((fields or {}).get("status") or 0), time.monotonic()):
        chip, chip_w, chip_fill = "waiting for 1", 86, GELB
    elif v["keys"] and v["keys"].sync.get(nr):
        chip = "SYNC"
    if chip:
        d.rounded_rectangle([right - chip_w, middle - 8, right, middle + 8], radius=4, fill=chip_fill)
        d.text((right - chip_w // 2, middle), chip, font=FONT["pad"], fill=HG, anchor="mm")
        right -= chip_w + 6
    bpm = (deck.get("basis_bpm") or 0) * (deck.get("faktor") or 1)
    words = []   # from the right: time left, then tempo and key
    left_time = time_left(screen, nr) if deck.get("material_id") else None
    if left_time:
        words.append((left_time, "letter"))
    if bpm:
        words.append((f"{bpm:.1f} {deck.get('camelot') or '--'}", "small"))
    for word, font in words:
        d.text((right, middle), word, font=FONT[font], fill=TEXT, anchor="rm")
        right -= d.textlength(word, font=FONT[font]) + 8
    d.text((left, middle), cut(d, deck.get("titel") or "(empty)", FONT["deck"], right - left - 2), font=FONT["deck"], fill=colour,
           anchor="lm")


def section_text(deck):
    """"next: DROP in 8 bars" from the section of a deck entry of /lage, None without one."""
    a = deck.get("abschnitt")
    if not a:
        return None
    name, bars = a.get("danach") or a.get("name") or "", a.get("bis_wechsel_takte")
    word = SECTION_WORD.get(name, name.upper())
    count = f"{bars} bar{'' if bars == 1 else 's'}"
    if a.get("danach"):
        return f"next section in {count}" if name == "unbekannt" else f"next: {word} in {count}"
    return f"{word} ends in {count}"


def bar_reading(v, screen):
    """How the bar of the side's deck sits on the bar of the other side's deck, both running: (word, in place) or None."""
    beats = []
    for nr in (v["deck_nr"], v["other_nr"]):
        fields, beat = screen.kopf(nr)
        wave = screen.welle(fields) if fields and int(fields.get("status") or 0) >= 2 else None
        if wave is None:
            return None
        beats.append(beat - wave.eins)
    ahead = (beats[0] - beats[1]) % 4
    whole = round(ahead)
    if abs(ahead - whole) > 0.25:
        return "off beat", False
    return ("BAR ok", "BAR +1", "BAR +2", "BAR -1")[whole % 4], whole % 4 == 0


def _notice(v, screen):
    """The line of something that was just refused (a load, a pattern, an FX, a recording) or has failed, or of a recording that
    just landed in its cell, else None."""
    for asked in (v["bridge"].get("library"), v["bridge"].get("places"), v["fx"]):
        if asked and asked.notice(v["nr"]):
            return asked.notice(v["nr"])
    refused = getattr(v["bridge"].get("loopdeck"), "abgelehnt", None)
    if refused and time.monotonic() - refused[1] < NOTICE_S:
        return refused[0]
    failed = screen.failed_order()
    if failed and s8_sicht.order_place(failed):
        return s8_loopdeck.refusal_text(s8_sicht.order_place(failed), failed.get("grund"), "failed")
    done = screen.finished_order()
    if done and s8_sicht.order_place(done) and done.get("zelle"):
        return f"REC {s8_sicht.LETTERS[s8_sicht.order_place(done) - 1]} in track {done.get('track')}, row {done['zelle']}"
    return None


def _transport(v, screen):
    """Whether the shared transport runs."""
    return screen.projekt_beat(float((v["lage"].get("uhr") or {}).get("bpm") or 0)) is not None


def _play_word(v, screen):
    """What SHIFT + PLAY does on the shown machine or SEQ deck, None when there is nothing to start."""
    place = v["sicht"].place
    letter = s8_sicht.LETTERS[place - 1]
    places = v["bridge"].get("places")
    starting = places.starting(place) if places and v["mode"] == "seq" else None
    if starting is not None:
        return f"take the {'start' if starting else 'stop'} back"
    heard = v["mode"] == "seq" and _transport(v, screen) and not screen.group_muted(place)
    silent = getattr(screen, "silent_tracks", None)
    if s8_desk.play_state(v["mode"], v["patterns"], None, heard, silent() if silent else ()) in ("empty", "no_notes"):
        return None
    if v["mode"] == "machine":
        run = (v["patterns"] or {}).get("lauf") or {}
        if run.get("muster") and run.get("wartend") and not run["wartend"].get("muster"):
            return "take the stop back"
        playing = run.get("muster") or (run.get("wartend") or {}).get("muster")
        return f"{'stop' if playing else 'start'} {letter}"
    return f"{'mute' if heard else 'start'} SEQ {letter}"


def _shift_hint(v, screen):
    """What SHIFT changes right now, beside the words on the screen that change by themselves."""
    place = v["sicht"].place   # CAPTURE, shifted or not, cancels the recording of fixed length it ordered itself
    own = _capture_order(v["bridge"], place)
    cancels = any(o.get("id") == own and o.get("beats") and s8_sicht.order_place(o) == place for o in screen.open_orders())
    capture = "capture = cancel REC" if cancels else "capture = open REC"
    if v["mode"] in s8_places.KINDS:
        word = _play_word(v, screen)
        return f"SHIFT+PLAY = {word}   ·   {capture}" if word else f"SHIFT   {capture}"
    text = "SHIFT   strip = seek, cue = to start"
    if v["mode"] != "loops" and v["deck"].get("loop"):
        return text + ", turn LOOP = move"
    if v["mode"] in ("deck", "track", "stream"):
        return f"{text}, {capture}"
    return text


def _tempo_line(v):
    """"TEMPO 126.3" for a moment after the TEMPO knob was turned, or why the page did not take it."""
    if not v["tempo"] or time.monotonic() - v["tempo"][1] >= TEMPO_S:
        return None
    bpm, _, refused = v["tempo"]
    return f"TEMPO not changed: {refused}" if refused else f"TEMPO {bpm:.1f}"


def _list_line(v):
    return f"FX{v['nr']} LIST   press a pad   SHIFT: effects 9-12" if v["sicht"].fx_list and v["mode"] != "loops" else None


def _desk_line(d, v):
    """PLAY = the shown machine or SEQ deck, its name and whether it runs."""
    desk = v["desk"]
    letter = s8_sicht.LETTERS[desk["place"] - 1]
    name = _container(v).get("name")
    title = desk["name"]
    if desk["kind"] == "seq" and name and name != f"SEQ {letter}":
        title = f"SEQ {name}"
    s8_pictures.desk_line(d, letter, PLACE_COLOUR[letter], title, desk["state"], _channel_closed(v, desk["place"]))


def _hand(v):
    """Where the four small faders of the side stand (7 bit), None unknown."""
    keys = v["keys"]
    return [keys.position.get((v["nr"], n + 1)) if keys else None for n in range(s8_desk.BANK)]


def _flux(d, v, screen):
    """The mark of slip on the side's deck in the head line; True when it is there."""
    on = screen.slip_on(v["deck_nr"])
    if on:
        d.rounded_rectangle([MID_X + 219, HEAD_Y - 8, MID_X + 255, HEAD_Y + 8], radius=4,   # clear of the words at 260
                            fill=PLACE_COLOUR[s8_sicht.LETTERS[v["deck_nr"] - 1]])
        d.text((MID_X + 237, HEAD_Y), "FLUX", font=FONT["pad"], fill=HG, anchor="mm")
    return on


def _desk_head(d, v, screen):
    """The head line without a track: a fill or a recording, else which four of the strips the faders hold and that a fader has to
    be moved to its level first; FLUX that is still on; what shuts the channel."""
    desk = v["desk"]
    recording = _recordings(screen)
    apart = any(s8_pictures.way(strip, at) for strip, at in zip(desk["slots"], _hand(v)))
    flux = _flux(d, v, screen)   # beside its mark the line has less room and says it shorter
    text, ink = "", GRAU
    if v["sicht"].freeze and desk["kind"] == "machine":
        text, ink = "FILL while held", GELB
    elif recording:
        text, ink = rec_text(recording.get(desk["place"]) or next(iter(recording.values())), screen.beat_now()), ROT
    elif desk["pages"] > 1:
        first = desk["page"] * s8_desk.BANK + 1
        last = min(first + s8_desk.BANK - 1, desk["count"])
        text = f"faders {first}-{last}/{desk['count']}" if flux else f"faders {first}-{last} of {desk['count']} · LOOP knob"
        if apart:
            text, ink = "▲▼ move fader" if flux else f"{first}-{last}/{desk['count']} LOOP · ▲▼ move fader", GELB
    elif apart:
        text, ink = "▲▼ move fader" if flux else "move fader ▲▼ to take over", GELB
    d.text((MID_X + 6, HEAD_Y), cut(d, text, FONT["klein"], 170 if flux else 250), font=FONT["klein"], fill=ink, anchor="lm")
    if _channel_closed(v, desk["place"]):
        word = _closed_word(desk["place"])
        word = f"mixer fader {s8_sicht.LETTERS[desk['place'] - 1]} off" if desk["place"] <= konsole.PLAYERS else word
        d.text((MID_X + 260, HEAD_Y), word, font=FONT["deck"], fill=GELB, anchor="lm")


def _head_line(d, v, screen):
    line = _notice(v, screen) or _tempo_line(v) or _list_line(v)
    if v["library"] and not line:
        s8_pictures.library_head(d, v["library"])
        return
    if line or v["shift"]:
        line = line or _shift_hint(v, screen)
        d.text((MID_X + 6, HEAD_Y), cut(d, line, FONT["klein"], MID_W - 8), font=FONT["klein"], fill=GELB, anchor="lm")
        return
    if v["desk"]:
        _desk_head(d, v, screen)
        return
    deck = v["deck"]
    bar = deck.get("takt_im_track")
    text, ink = section_text(deck) or (f"bar {bar}" if bar is not None else ""), TEXT
    recording = _recordings(screen)
    if v["sicht"].freeze and v["mode"] == "deck":
        text = "hold: roll / jump"
    elif v["sicht"].freeze and v["mode"] == "machine":
        text, ink = "FILL while held", GELB
    elif recording:  # the one of the shown place, else the first: the countdown stays in sight
        order = recording.get(v["sicht"].place) or next(iter(recording.values()))
        text, ink = rec_text(order, screen.beat_now()), ROT
    if text:
        d.text((MID_X + 6, HEAD_Y), cut(d, text, FONT["klein"], 156), font=FONT["klein"], fill=ink, anchor="lm")
    _flux(d, v, screen)
    loop = deck.get("loop")
    box = [MID_X + 163, HEAD_Y - 8, MID_X + 217, HEAD_Y + 8]
    centre = (box[0] + box[2]) // 2
    if loop:  # running loop: green with its length; otherwise the size the loop encoder has chosen
        d.rounded_rectangle(box, radius=4, fill=GRUEN)
        d.text((centre, HEAD_Y), f"LOOP {loop.get('laenge', 0):g}", font=FONT["pad"], fill=HG, anchor="mm")
    elif not v["empty_deck"]:   # without a track the knob is dead
        d.rounded_rectangle(box, radius=4, outline=LINIE)
        d.text((centre, HEAD_Y), f"loop {v['loop_size']:g}", font=FONT["pad"], fill=GRAU, anchor="mm")
    if _channel_closed(v, v["deck_nr"]):  # nothing of this deck is heard
        d.text((MID_X + 261, HEAD_Y), _closed_word(v["deck_nr"]), font=FONT["deck"], fill=GELB, anchor="lm")
    phase = bar_reading(v, screen) if v["mode"] == "deck" else None
    if phase:
        d.text((MID_X + MID_W - 6, HEAD_Y), phase[0], font=FONT["deck"], fill=GRUEN if phase[1] else GELB, anchor="rm")


# -- the FX zone --------------------------------------------------------------------------------------------------------

def _fx_loops(v):
    """In the loop player the four knobs are the value of the chosen layer on the tracks of the half, the keys choose the layer."""
    sicht = v["lsicht"]
    word = s8_loopdeck.SCHICHT_TEXT[sicht.schicht]
    knobs = [(f"{word} T{s8_loopdeck.track_von(sicht, n)}", TEXT) for n in range(1, 5)]
    layers = s8_loopdeck.SCHICHTEN[4:] if v["shift"] else s8_loopdeck.SCHICHTEN[:4]
    words = {"hall": "HALL", "delay": "DELAY"}
    keys = [(words.get(s, s8_loopdeck.SCHICHT_TEXT[s]), GRUEN, s == sicht.schicht, False) for s in layers]
    return knobs, keys + [None] * (4 - len(keys)), ""


def _channel_letters(channels):
    """The channels of an FX unit as letters, in place order, the loop player and the master last."""
    words = [s8_sicht.LETTERS[i] for i, strip in enumerate(konsole.PLACE_STRIPS) if strip in channels]
    words += [letter for strip, letter in ((konsole.LOOP_STRIP, LOOPS_LETTER), ("master", MASTER_LETTER)) if strip in channels]
    return " ".join(words) or "-"


def _fx_unit(v):
    """(knobs, keys, info) of the beat FX unit of the side."""
    fx, nr, regler = v["fx"], v["nr"], v["regler"]
    fields = fx.unit(nr) if fx else None
    if fields is None:
        return [(f"FX{nr}: no data", GRAU)] + [None] * 3, [None] * 4, ""
    art, catching = fields["art"], fx.catching(nr)

    def knob(n, text):
        return (text, GELB if n in catching else TEXT)

    third = None
    if v["shift"] and nr == 2:  # SHIFT: the right third knob is the hall return
        level = regler.get(s8_fx.HALL_RETURN, 0.0)
        third = ("HALL RET off" if level <= -90 else f"HALL RET {level:.0f} dB", TEXT)
    elif s8_fx.PARAM_WORD.get(art):
        third = knob(3, f"{s8_fx.PARAM_WORD[art]} {fields['param1'] * 100:.0f}")
    fourth = (f"COLOR {regler.get('color/param', 0.5) * 100:.0f}" if nr == 1 else f"DUCK {regler.get('duck/tiefe', 0.0):.0f} dB")
    knobs = [knob(1, f"WET {fields['wet'] * 100:.0f}"), knob(2, f"BEATS {s8_fx.beats_text(fields['beats'])}"), third, (fourth, TEXT)]
    colour = s8_lights.FX_COLOUR
    letter = s8_sicht.LETTERS[v["sicht"].place - 1]
    channels = fx.channels(nr)
    here = channels == {konsole.PLACE_STRIPS[v["sicht"].place - 1]}
    bar = fx.bar_state(nr)
    one = ("1 BAR", colour, bar == "running", bar == "waiting") if bar or not fields["an"] else None   # a unit that is on: dead
    sounds = fields["an"] and s8_fx.audible(channels, v["session"])   # on an empty place nothing is heard: the key stays open
    keys = [(f"{s8_fx.ART_WORD.get(art, art)} {'on' if fields['an'] else 'off'}", colour, sounds, False),
            (f"→ {letter}", colour, here, False), one, None]
    return knobs, keys, f"FX{nr} on {_channel_letters(channels)}"


def _fx(d, v):
    s8_pictures.fx_zone(d, *(_fx_loops(v) if v["mode"] == "loops" and v["lsicht"] else _fx_unit(v)))


def _scene_half(v):
    """The half of the player a scene launches under SHIFT, None for all its tracks."""
    return v["lsicht"].haelfte if v["shift"] and v["lsicht"] else None


def _pads(d, v, screen):
    """The mirror of the eight pads: what a pad does now, in the colour its light has."""
    words = [None] * 8   # (word, colour, filled)
    waits = set()        # pads with a change that waits for the bar: framed white
    mode, shift = v["mode"], v["shift"]
    if v["sicht"].scenes:
        for i, scene in enumerate(s8_loopdeck.szenen(v["session"], _scene_half(v))):
            words[i] = (f"SCENE {i + 1}", s8_loopdeck.PALETTE[scene["farbe"]], scene["clips"])
    elif mode == "loops" and v["lsicht"]:
        sicht = v["lsicht"]
        if sicht.slice:
            colours = s8_loopdeck.slice_led_farben(sicht, v["player"], v["beat"])
        else:
            colours = s8_loopdeck.led_farben(sicht, v["player"], 0.0)
        for i, colour in enumerate(colours):
            spur, zelle = s8_loopdeck.pad_ziel(sicht, i + 1)
            track = s8_loopdeck.track_von(sicht, spur)
            word = f"SLICE {i + 1}" if sicht.slice else f"STOP T{track}" if shift else f"T{track} CELL {zelle}"
            words[i] = (word, colour if any(colour) else LINIE, any(colour))
    elif v["sicht"].fx_list:  # the effects, in the colour and brightness of their lights
        fields = v["fx"].unit(v["nr"]) if v["fx"] else None
        for i, colour in enumerate(s8_lights.fx_list_colours(fields, shift)):
            art = (len(words) if shift else 0) + i + 1
            if any(colour):
                words[i] = (s8_fx.ART_WORD[art], s8_lights.FX_COLOUR, colour == s8_lights.FX_COLOUR)
    elif mode == "deck" and v["empty_deck"]:
        pass   # no track: every pad is dead
    elif mode == "deck" and v["sicht"].freeze:
        held = _held(v["nr"], v["bridge"])
        for i, (word, kind, _) in enumerate(s8_deckkeys.HOLD_PADS):
            words[i] = (word, s8_deckkeys.HOLD_COLOUR[kind], i in held)
    elif mode in s8_places.KINDS and v["session"] != s8_sicht.NO_PROJECT:
        head, filled = ("PAT", ("playing",)) if mode == "machine" else ("SEQ", ("on", "muting"))
        for i, pad in enumerate(v["pads"]):
            if pad:
                words[i] = (f"{head} {pad['nr']}", pad["colour"], pad["state"] in filled)
                if pad["state"] in s8_places.BLINKING:
                    waits.add(i)
    elif mode == "deck":
        cues = screen.hotcues(v["deck_nr"]) if v["deck"].get("material_id") else {}
        for i in range(8):
            words[i] = (f"{'DEL' if shift else 'CUE'} {i + 1}", CUE_FARBE, (i + 1) in cues)
    for i in range(8):
        x, y = MID_X + i % 4 * (MID_W // 4), PADS_Y + i // 4 * ROW_STEP
        box = [x + 3, y, x + MID_W // 4 - 3, y + CELL_H - 1]
        if words[i] is None:  # the pad does nothing: an empty box, no word
            d.rounded_rectangle(box, radius=3, outline=LINIE)
            continue
        word, colour, filled = words[i]
        tone = colour if colour != LINIE else GRAU
        d.rounded_rectangle(box, radius=3, fill=tone if filled else None, outline=(255, 255, 255) if i in waits else tone,
                            width=2 if i in waits else 1)
        d.text(((box[0] + box[2]) // 2, y + CELL_H // 2), word, font=FONT["pad"], fill=ink_on(tone) if filled else tone, anchor="mm")


def _button_word(v, n, muted):
    """The word of the key under the screen over column n (0..3) in the loop player."""
    sicht = v["lsicht"]
    track = s8_loopdeck.track_von(sicht, n + 1)
    if sicht.slice:
        return f"FOCUS {track}", sicht.fokus == n + 1
    if v["shift"]:
        kind = {"filter": "FLT 0", "hall": "NO HALL", "delay": "NO DLY"}.get(sicht.schicht, "KILL")
        return f"{kind} {track}", False
    return f"MUTE {track}", muted


def _columns(d, v, screen):
    """Four columns over the faders and the keys under the screen. A stem column names the deck it acts on; its bar is the level the
    core holds, the mark on it where the fader stands (yellow when the two are apart, red on a muted stem)."""
    width = MID_W // 4
    loops = v["mode"] == "loops" and v["lsicht"]
    keys = v["keys"]
    letter = s8_sicht.LETTERS[v["deck_nr"] - 1]
    if v["desk"]:   # the units or patterns of the shown place
        s8_pictures.desk_strips(d, COL_Y, v["desk"], PLACE_COLOUR[s8_sicht.LETTERS[v["desk"]["place"] - 1]], _hand(v))
        return
    none = "empty" if v["empty_deck"] else "no stems" if screen.has_stems(v["deck_nr"]) is False else None
    if not loops and none:   # no track, or one without stems: neither faders nor keys change anything
        for n in range(4):
            d.text((MID_X + n * width + width // 2, COL_Y + 22), f"{letter} {none}", font=FONT["small"], fill=GRAU, anchor="mm")
        return
    values = None if loops else screen.stem_values()
    for n in range(4):
        x = MID_X + n * width
        fill, at, apart, name_ink = None, None, False, GRAU
        if loops:
            track = ((v["player"] or {}).get("spuren") or [{}] * 4)
            sp = track[n] if n < len(track) else {}
            name = f"TRK {s8_loopdeck.track_von(v['lsicht'], n + 1)}"
            db = sp.get("fader_db")
            if isinstance(db, (int, float)):
                fill = s8_loopdeck.fader_v7(db) / 127.0
            silent = bool(sp.get("mute"))
            word, lit = _button_word(v, n, silent)
        else:
            name = f"{letter} {s8_deckkeys.STEMS[n].upper()}"
            name_ink = PLACE_COLOUR[letter]
            at = keys.position.get((v["nr"], n + 1)) if keys else None  # the fader of this side
            if values is not None:   # a row the core never reported stands at its default, 0 dB
                held = s8_loopdeck.fader_v7(values.get((v["deck_nr"], n + 1), 0.0))
                fill = held / 127.0
                apart = at is not None and abs(held - at) > STEM_APART
            muted = [bool(keys and keys.is_muted(v["deck_nr"], m)) for m in range(1, 5)]
            silent = muted[n]
            lit = silent   # MUTE key lit: this stem is muted; under SHIFT the SOLO key is lit when it is the only one left
            if v["shift"]:
                lit = not muted[n] and sum(muted) == len(muted) - 1
            word = f"{'SOLO' if v['shift'] else 'MUTE'} {s8_deckkeys.STEMS[n]}"
        d.text((x + 6, COL_Y + 5), name, font=FONT["small"], fill=name_ink, anchor="lm")
        d.rectangle([x + 6, COL_Y + 11, x + width - 7, COL_Y + 13], outline=LINIE)
        if fill:
            d.rectangle([x + 6, COL_Y + 11, x + 6 + int((width - 13) * fill), COL_Y + 13], fill=ROT if silent else GRAU)
        if apart and not silent:   # a yellow edge under the bar, also when it is full
            d.line([x + 6, COL_Y + 14, x + width - 7, COL_Y + 14], fill=GELB)
        if at is not None:
            mark = x + 6 + int((width - 13) * at / 127.0)
            d.rectangle([mark, COL_Y + 10, mark + 2, COL_Y + 14], fill=ROT if silent else GELB if apart else GRAU)
        if lit:
            d.rounded_rectangle([x + 3, COL_Y + 15, x + width - 3, COL_Y + 29], radius=3, fill=ROT)
        d.text((x + width // 2, COL_Y + 22), word, font=FONT["small"], fill=HG if lit else TEXT, anchor="mm")


def dial_value(path, regler):
    """The value under a dial of the channel strip, from the rows of /lage (a send at its default is not listed there)."""
    value = regler.get(path)
    if path.endswith("/send/2"):
        return "off" if value is None or value <= -90 else f"{value:.0f} dB"
    if value is None:
        return ""
    if path.endswith("/fader"):
        return "off" if value <= -90 else f"{value:.0f} dB"
    if path.endswith("/filter"):
        return "0" if abs(value) < 0.05 else f"{value:+.1f}"
    return f"{value:+.0f} dB"


def _dial_text(target, v):
    """(word suffix, value) under a screen dial."""
    if target == "loop":
        return "", f"{v['loop_size']:g}"
    if target == "zoom":
        return "", f"{v['zoom'] // 4} bars"
    if target == "jump":  # SHIFT: a whole bar per step
        return (" 4", "1 bar") if v["shift"] else ("", "1 beat")
    if target == "nudge":
        return "", ""
    return "", dial_value(target, v["regler"])


def _dials(d, v):
    width = MID_W // 4
    if v["library"]:  # the dials steer the list: (word, value)
        words = v["library"]["dials"]
    else:
        words = []
        for dial in s8_sicht.dials(v["mode"], v["sicht"].place):
            suffix, value = _dial_text(dial[1], v) if dial else ("", "")
            words.append((dial[0] + suffix, value) if dial else None)
    for n, entry in enumerate(words):
        if entry is None:
            continue
        word, value = entry
        x = MID_X + n * width
        d.text((x + 6, DIAL_Y + 4), word, font=FONT["dial"], fill=TEXT, anchor="lm")
        if value:
            d.text((x + 6, DIAL_Y + 18), value, font=FONT["small"], fill=GRAU, anchor="lm")


# -- the picture zone ---------------------------------------------------------------------------------------------------

def _centre(d, text, colour=GRAU, font="titel"):
    d.text((MID_X + MID_W // 2, sum(PICTURE) // 2), cut(d, text, FONT[font], MID_W - 12), font=FONT[font], fill=colour, anchor="mm")


def _scenes(d, v):
    half = _scene_half(v)
    head = "SCENES   press a pad to launch" if half is None else f"SCENES   tracks {s8_loopdeck.haelfte_text(half)} only"
    d.text((MID_X + 6, PICTURE[0] + 9), head, font=FONT["klein"], fill=TEXT, anchor="lm")
    for i, scene in enumerate(s8_loopdeck.szenen(v["session"], half)):
        x, y = MID_X + i % 2 * (MID_W // 2), PICTURE[0] + 34 + i // 2 * 23
        colour = s8_loopdeck.PALETTE[scene["farbe"]]
        d.rectangle([x + 4, y - 8, x + 8, y + 8], fill=colour if scene["clips"] else shade(colour, 0.4))
        name = f"  {cut(d, scene['name'], FONT['klein'], MID_W // 2 - 80)}" if scene["name"] else ""
        d.text((x + 14, y), f"{i + 1}{name}", font=FONT["klein"], fill=TEXT, anchor="lm")
        if not scene["clips"]:
            d.text((x + MID_W // 2 - 8, y), "stops", font=FONT["small"], fill=GRAU, anchor="rm")


def _container(v):
    """The entry of the shown place in the session stand, {} while unknown."""
    try:
        return v["session"]["container"][v["sicht"].place - 1]
    except (TypeError, KeyError, IndexError):
        return {}


def _closed(v):
    """A place with a LEVEL dial whose channel fader is down."""
    place = v["sicht"].place
    return place > konsole.PLAYERS and _channel_closed(v, place)


def _seq_view(v, screen):
    """The rows of the shown SEQ page with the playhead of this moment."""
    bpm = float((v["lage"].get("uhr") or {}).get("bpm") or 0)
    return seq_sicht(v["patterns"], screen.projekt_beat(bpm), v["page"])


def _seq(d, v, screen, letter):
    place = v["sicht"].place
    colour = PLACE_COLOUR[letter]
    places = v["bridge"].get("places")
    starting = places.starting(place) if places else None
    view = _seq_view(v, screen)
    full = len(view["zeilen"]) == s8_places.PADS   # no room under the rows for the line about a closed channel
    if starting is not None:   # on the next bar
        state = "starting" if starting else "stopping"
    elif _closed(v) and full:
        state = _closed_word(place)
    elif not _transport(v, screen):
        state = "stopped"
    else:
        state = "muted" if screen.group_muted(place) else "running"
    name = _container(v).get("name")
    name = None if name == f"SEQ {letter}" else name   # the name a new deck gets says nothing more
    s8_pictures.seq(d, letter, colour, name, view, state, (view["seite"], view["seiten"]))
    s8_pictures.seq_rows(d, colour, view, places.pending(place) if places else {})
    if _closed(v) and not full:
        s8_pictures.closed_hint(d, (MID_X, PICTURE[1] - 18, MID_W, 18))


def _machine(d, v, letter):
    if not v["patterns"]:
        _centre(d, f"{letter}: no machine data")
        return
    s8_pictures.machine(d, letter, PLACE_COLOUR[letter], v["patterns"], v["page"])
    if _closed(v):
        s8_pictures.closed_hint(d, s8_pictures.MACHINE_ENVELOPE)


def _module(d, v, screen, letter):
    """A strudel or stems module or the loop player: its name, the envelope of its channel below (animate). The track of the other
    deck: its title and level."""
    place = v["sicht"].place
    colour = PLACE_COLOUR[letter]
    entry = _container(v)
    if v["mode"] == "track":
        deck = next((x for x in v["lage"].get("decks", []) if x.get("deck") == place), {})
        name = deck.get("titel") or "(empty)"
        bpm = (deck.get("basis_bpm") or 0) * (deck.get("faktor") or 1)
        sub = "  ".join(w for w in (f"{bpm:.1f}" if bpm else "", deck.get("camelot") or "",
                                    f"bar {deck['takt_im_track']}" if deck.get("takt_im_track") is not None else "") if w)
    else:
        name, sub = entry.get("name") or "", KIND_WORD.get(entry.get("typ"), entry.get("typ") or "")
    d.text((MID_X + 6, PICTURE[0] + 12), cut(d, f"{letter}  {name}", FONT["titel"], MID_W - 12), font=FONT["titel"], fill=colour,
           anchor="lm")
    d.text((MID_X + 6, PICTURE[0] + 40), cut(d, sub, FONT["klein"], MID_W - 12), font=FONT["klein"], fill=GRAU, anchor="lm")
    if v["mode"] == "stream":
        if _closed(v):
            s8_pictures.closed_hint(d, s8_pictures.MODULE_ENVELOPE)
        return
    level = screen.level(konsole.PLACE_STRIPS[place - 1])
    d.rectangle([MID_X + 6, PICTURE[0] + 62, MID_X + MID_W - 7, PICTURE[0] + 82], outline=LINIE)
    if level is not None and level > LEVEL_FLOOR_DB:
        part = min(1.0, (level - LEVEL_FLOOR_DB) / -LEVEL_FLOOR_DB)
        d.rectangle([MID_X + 8, PICTURE[0] + 64, MID_X + 8 + int((MID_W - 17) * part), PICTURE[0] + 80],
                    fill=GRUEN if level < -3 else ROT)
    silent = level is None or level <= LEVEL_FLOOR_DB
    d.text((MID_X + 6, PICTURE[0] + 98), "silent" if silent else f"level {level:.0f} dB", font=FONT["klein"], fill=GRAU,
           anchor="lm")


def _picture(d, v, screen):
    """The static picture of the zone; the waveform and the loop player are painted every frame (animate)."""
    letter = s8_sicht.LETTERS[v["sicht"].place - 1]
    if v["sicht"].scenes and v["session"] != s8_sicht.NO_PROJECT:
        _scenes(d, v)
    elif v["library"]:
        s8_pictures.library(d, v["library"])
    elif v["session"] == s8_sicht.NO_PROJECT:
        _centre(d, "NO LIVE PROJECT", ROT)
    elif v["mode"] == "empty":
        s8_pictures.empty_place(d, letter, v["sicht"].place)
    elif v["mode"] == "unknown":
        _centre(d, f"{letter}: no data")
    elif v["mode"] == "deck":
        other = s8_sicht.LETTERS[v["other_nr"] - 1]
        d.text((MID_X + OTHER_LETTER_W // 2, OTHER_Y + OTHER_H // 2), other, font=FONT["deck"], fill=PLACE_COLOUR[other], anchor="mm")
    elif v["mode"] == "seq":
        _seq(d, v, screen, letter)
    elif v["mode"] == "machine":
        _machine(d, v, letter)
    elif v["mode"] in ("stream", "track"):
        _module(d, v, screen, letter)


def draw(nr, bridge, screen):
    """The part of the frame that changes a few times per second."""
    v = _side(nr, bridge, screen)
    img = Image.new("RGB", (W, H), HG)
    d = ImageDraw.Draw(img)
    _tabs(d, v, screen)
    _fx(d, v)
    if v["desk"]:
        _desk_line(d, v)
    else:
        _deck_line(d, v, screen)
    _head_line(d, v, screen)
    _picture(d, v, screen)
    _pads(d, v, screen)
    _columns(d, v, screen)
    _dials(d, v)
    return np.asarray(img).copy()


# -- every frame --------------------------------------------------------------------------------------------------------

def loops_panel(d, v):
    """The loop player in the picture zone: the header (half, rows, grid, knob layer) and four columns with the playing cell, its
    progress (in slice mode the eight slices of the focus track) and the two visible rows."""
    top = PICTURE[0]
    sicht, stand = v["lsicht"], v["player"]
    other = None
    drueben = (v["bridge"].get("loops_sicht") or {}).get(3 - v["nr"])
    if drueben and (v["bridge"].get("ansicht") or {}).get(3 - v["nr"]) == "loops":
        other = (s8_sicht.LETTERS[2 - v["nr"]], drueben.haelfte)
    title = s8_loopdeck.kopf_text(sicht.haelfte, other)
    if not stand:
        d.text((MID_X + 6, top + 8), f"{title}   (no loop player)", font=FONT["klein"], fill=GRAU, anchor="lm")
        return
    foot = s8_loopdeck.fuss_text(sicht.paar, stand.get("raster"), sicht.schicht)
    d.text((MID_X + 6, top + 7), f"{title}   {foot}", font=FONT["small"], fill=TEXT, anchor="lm")
    colour = PLACE_COLOUR[s8_sicht.LETTERS[v["nr"] - 1]]
    offen = s8_loopdeck.nicht_abgeholt(v["bridge"].get("abholung") or {}, v["nr"])
    killed = s8_loopdeck.kill_spuren(stand, sicht.schicht)
    width = MID_W // s8_loopdeck.HALF
    for i, column in enumerate(s8_loopdeck.spalten(stand, sicht.paar, v["beat"])):
        x = MID_X + i * width
        spur = (stand.get("spuren") or [])[i] if len(stand.get("spuren") or []) > i else {}
        head = f"T{sicht.haelfte * s8_loopdeck.HALF + i + 1}"
        if i + 1 in killed:
            d.text((x + 6 + d.textlength(head, font=FONT["small"]) + 3, top + 21), "K", font=FONT["small"], fill=ROT, anchor="lm")
            head_w = d.textlength(head + " K", font=FONT["small"]) + 6
        else:
            head_w = d.textlength(head, font=FONT["small"]) + 6
        d.text((x + 6, top + 21), head, font=FONT["small"], fill=GRAU, anchor="lm")
        if spur.get("mute"):
            d.text((x + 6 + head_w, top + 21), "muted", font=FONT["small"], fill=ROT, anchor="lm")
        fe = offen.get(i + 1, ())
        mark = " ".join(m for m, hit in (("!V", "fader_db" in fe), ("!F", any(f != "fader_db" for f in fe))) if hit)
        if mark:
            d.text((x + width - 4, top + 21), mark, font=FONT["mono"], fill=GELB, anchor="rm")
        playing = column["name"] != "-"
        cell_colour = s8_loopdeck.PALETTE[column["farbe"]] if playing else GRAU
        d.text((x + 6, top + 37), cut(d, column["name"], FONT["klein"], width - 12), font=FONT["klein"],
               fill=TEXT if playing else GRAU, anchor="lm")
        if sicht.slice and sicht.fokus == i + 1:
            d.rectangle([x + 1, top + 13, x + width - 2, PICTURE[1] - 1], outline=colour, width=2)
            part = (width - 12) / float(s8_loopdeck.SLICES)
            lit = min(int(column["p"] * s8_loopdeck.SLICES), s8_loopdeck.SLICES - 1) if playing else None
            for k in range(s8_loopdeck.SLICES):
                sx = x + 6 + int(k * part)
                d.rectangle([sx, top + 47, sx + int(part) - 2, top + 56], outline=LINIE, fill=cell_colour if k == lit else None)
        else:
            d.rectangle([x + 6, top + 48, x + width - 7, top + 55], outline=LINIE)
            if column["p"] > 0:
                d.rectangle([x + 7, top + 49, x + 7 + int((width - 15) * column["p"]), top + 54], fill=cell_colour)
        for k, z in enumerate(column["zeilen"]):
            y = top + 60 + k * 27
            box = [x + 5, y, x + width - 6, y + 24]
            if z["zustand"] == "leer":
                d.rectangle(box, outline=LINIE)
                continue
            strength = {"gefuellt": s8_loopdeck.DIMM, "spielt": 1.0, "wartend": 0.6}[z["zustand"]]
            field = tuple(int(c * strength) for c in s8_loopdeck.PALETTE[z["farbe"]])
            d.rectangle(box, fill=field, outline=(255, 255, 255) if z["zustand"] == "wartend" else None)
            d.text((x + 9, y + 13), cut(d, f"{z['zelle']}  {z['name']}", FONT["small"], width - 18), font=FONT["small"],
                   fill=ink_on(field), anchor="lm")


def _meters(img, v, screen):
    """Level fill and running mark of the eight tabs."""
    for place, letter in enumerate(s8_sicht.LETTERS, 1):
        x, y = _tab_box(place)
        level = screen.level(konsole.PLACE_STRIPS[place - 1])
        colour = PLACE_COLOUR[letter]
        if level is not None and level > LEVEL_FLOOR_DB:
            part = min(1.0, (level - LEVEL_FLOOR_DB) / -LEVEL_FLOOR_DB)
            top = y + 61 - int(13 * part)
            img[top:y + 61, x + 9:x + TAB_W - 9] = colour if level < -3 else ROT
        if screen.running(place):
            ink = HG if place == v["sicht"].place and v["mode"] != "loops" else colour
            for k in range(6):  # a triangle pointing right
                img[y + 8 + k:y + 19 - k, x + 27 + k] = ink


def animate(img, nr, bridge, screen):
    """A frame from the static picture: the level boxes, and the waveform of the deck or the loop player."""
    v = _side(nr, bridge, screen)
    img = img.copy()
    _meters(img, v, screen)
    if v["sicht"].scenes:
        return img
    if v["library"]:  # the overview of the marked track, before it is loaded
        fields = v["library"]["overview"]
        wave = screen.welle(fields) if fields else None
        if wave is not None:
            x, y, width, height = s8_pictures.OVERVIEW
            img[y + 1:y + height - 1, x + 1:x + width - 1] = wave.ueber(None, {}, None, width - 2, height - 2)
        return img
    if v["session"] == s8_sicht.NO_PROJECT:
        return img
    if v["mode"] == "deck":
        deck, other = v["deck_nr"], v["other_nr"]
        fields, beat = screen.kopf(deck)
        wave = screen.welle(fields) if fields else None
        if wave is not None:
            colour = PLACE_COLOUR[s8_sicht.LETTERS[deck - 1]]
            cues = screen.hotcues(deck) if v["deck"].get("material_id") else {}
            img[WAVE_Y:WAVE_Y + WAVE_H, MID_X:MID_X + MID_W] = wave.band(beat, cues, colour, MID_W, WAVE_H, v["zoom"])
            img[OVER_Y:OVER_Y + OVER_H, MID_X:MID_X + MID_W] = wave.ueber(beat, cues, v["deck"].get("loop"), MID_W, OVER_H)
        fields, beat = screen.kopf(other)
        wave = screen.welle(fields) if fields else None
        if wave is not None:  # the same window around its own playhead: the bar lines meet when the two are in phase
            colour = PLACE_COLOUR[s8_sicht.LETTERS[other - 1]]
            band = wave.band(beat, {}, colour, MID_W, OTHER_H, v["zoom"])
            img[OTHER_Y:OTHER_Y + OTHER_H, MID_X + OTHER_LETTER_W:MID_X + MID_W] = band[:, OTHER_LETTER_W:]
    elif v["mode"] == "loops" and v["lsicht"]:
        pil = Image.fromarray(img)
        loops_panel(ImageDraw.Draw(pil), v)
        img = np.asarray(pil).copy()
    elif v["mode"] == "seq":
        s8_pictures.playheads(img, _seq_view(v, screen))
    elif v["mode"] == "machine" and v["patterns"]:
        s8_pictures.bar_position(img, PLACE_COLOUR[s8_sicht.LETTERS[v["sicht"].place - 1]], v["patterns"], screen.beat_now())
        _envelope(img, v, screen, s8_pictures.MACHINE_ENVELOPE)
    elif v["mode"] == "stream":
        _envelope(img, v, screen, s8_pictures.MODULE_ENVELOPE)
    return img


def _envelope(img, v, screen, box):
    """The envelope of the shown channel; a closed channel keeps the line that says so."""
    place = v["sicht"].place
    if _closed(v):
        return
    peaks = screen.envelope(konsole.PLACE_STRIPS[place - 1])
    if peaks is not None:
        s8_pictures.envelope(img, box, PLACE_COLOUR[s8_sicht.LETTERS[place - 1]], peaks)


def frame(nr, bridge, screen):
    """One whole frame of side `nr`."""
    return animate(draw(nr, bridge, screen), nr, bridge, screen)
