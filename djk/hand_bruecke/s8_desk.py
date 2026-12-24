# s8_desk.py: a side of the S8 whose deck holds no track while its screen shows a drum machine or a SEQ deck. The side's hands then
# work on what is shown: PLAY starts and stops it (s8_places.py, on the bar line), CUE, SYNC and LOOP do nothing, the four faders are
# the levels of its units (machine) or patterns (SEQ deck), the ON keys mute them and the LOOP knob turns the pages of four. With a
# track on the deck none of this applies. Levels and mutes go through the page routes (POST /maschine/kanal, POST /seq/befehle); a
# fader sends only after it has met the level the studio holds (s8_takeover.py). The page and Cypher write the same values, so the
# writer reads what the studio holds right before every write: a level somebody else moved is left alone and has to be met anew, and
# ON toggles what the studio holds, not what the lamp last showed. A level write names the level it replaces (`if_fader_db`), so the
# page server also refuses it when another write lands between that reading and the write. Model and page requests; no device, no
# drawing.
import math
import threading
import time

import deck_page as deck_seite
import s8_deckkeys
import s8_loopdeck
import s8_places
import s8_view as s8_sicht
import s8_takeover as s8_uebernahme

BANK = len(s8_loopdeck.ON_NOTEN)    # strips under the hand: one per fader and ON key
TOP_DB = 6.0                        # a track fader of the page goes up to here, so the small fader reaches every level it can have
GAP_S = 0.1                         # one write per strip in this time, the latest position follows
SAME_DB = 0.05                      # two levels this close are the same one (a write is rounded to 0.01 dB)
# kind -> the reading of the screen loop (studio.read_at) that each field of a strip comes from
READINGS = {"machine": {"db": "machine", "mute": "machine"}, "seq": {"db": "levels", "mute": "seq"}}
DEAD_NOTES = (s8_deckkeys.NOTE_CUE, s8_deckkeys.NOTE_SYNC, s8_deckkeys.NOTE_LOOP, s8_deckkeys.NOTE_LOOP_PRESS)


def level_db(v7):
    """The level a small fader stands for: the top is +6 dB, three quarters up about 0 dB, the bottom is off."""
    return -200.0 if v7 <= 0 else TOP_DB + 40.0 * math.log10(min(v7, 127) / 127.0)


def level_v7(db):
    """The fader position whose level is closest to `db`."""
    return 0 if db <= -120.0 else max(0, min(127, int(round(127 * 10 ** ((db - TOP_DB) / 40.0)))))


def same(a, b):
    """Whether two levels in dB, or two mutes, are the same."""
    if a is None or b is None:
        return a is b
    return a == b if isinstance(a, bool) else abs(a - b) <= SAME_DB


def deck_empty(lage, deck, fields=None):
    """True: the core knows the deck and it holds nothing. `lage` is /lage, `fields` a fresh /zustand/deck."""
    entry = next((x for x in (lage or {}).get("decks") or [] if x.get("deck") == deck), None)
    if entry is None:
        return False
    return not any(x.get("material_id") or int(x.get("status") or 0) for x in (entry, fields or {}))


def strips(kind, data, levels=None, silent=()):
    """What a shown place has for the faders: a machine one strip per unit (GET /maschine/stand), a SEQ deck one per pattern (GET
    /seq/stand, its level from the project's tracks, `levels` {spur_id: dB}). `db` None: not known, the fader then does nothing.
    `empty`: it has no note (`silent`: the track ids the project has no note for), so muting it changes nothing one could hear."""
    out = []
    if kind == "machine":
        typ, mix = (data or {}).get("typ"), (data or {}).get("kanal") or {}
        for nr, unit in enumerate((data or {}).get("spuren") or [], 1):
            strip, cells, key = mix.get(str(nr)) or {}, unit.get("zellen"), unit.get("spur_id")
            out.append({"nr": nr, "key": key, "name": s8_places.unit_name(typ, nr, unit), "db": strip.get("fader_db"),
                        "mute": bool(strip.get("mute")), "empty": key in silent or (cells is not None and not any(cells))})
    else:
        for nr, pattern in enumerate((data or {}).get("folgen") or [], 1):
            key = pattern.get("spur_id")
            out.append({"nr": nr, "key": key, "name": pattern.get("name") or f"pattern {nr}", "db": (levels or {}).get(key),
                        "mute": bool(pattern.get("stumm")), "empty": key in silent})
    return out


def pages(count):
    return max(1, math.ceil(count / BANK))


def play_state(kind, data, starting=None, heard=False, silent=()):
    """"unknown" (not read yet), "empty" (nothing to start), "no_notes" (a SEQ deck whose patterns are all without a note), "stopped",
    "running", "starting" or "stopping" (on the next bar line) of a machine or SEQ deck; `starting` is the change of a SEQ deck that
    waits (s8_places.Places.starting), `heard` whether it runs unmuted, `silent` the track ids without a note."""
    if data is None:
        return "unknown"
    if kind == "seq":
        if starting is not None:
            return "starting" if starting else "stopping"
        if not data.get("folgen"):
            return "empty"
        if heard:
            return "running"
        return "no_notes" if all(f.get("spur_id") in silent for f in data["folgen"]) else "stopped"
    run = (data or {}).get("lauf") or {}
    waits = run.get("wartend")
    if run.get("muster"):
        return "stopping" if waits and not waits.get("muster") else "running"
    if waits and waits.get("muster"):
        return "starting"
    filled = any(s8_places.cell_of(data, n) for n in range(1, s8_places.MACHINE_CELLS + 1))
    return "stopped" if filled else "empty"


def lamps(view, blink):
    """The lights of the side's keys that act on the shown place: bright = runs or is on, dim = a press does something, None =
    nothing. `blink` is the phase of a change that waits for the bar. An ON key is bright while its unit or pattern is not muted."""
    steady = {"running": True, "stopped": False, "empty": None, "no_notes": None, "unknown": None}
    out = {"play": steady.get(view["state"], blink), "cue": None, "sync": None, "loop": None,
           "loop_ring": False if view["pages"] > 1 else None}
    if view["kind"] == "seq":
        out["freeze"] = None   # the fill is the machine's
    for n, strip in enumerate(view["slots"], 1):
        dead = strip is None or (strip["empty"] and not strip["mute"])
        out[f"on_{n}"] = None if dead else not strip["mute"]
    return out


class Desk:
    """`stand` is the dict the bridge shares with the screens (ansicht, sicht, session, lage, studio, places, keys); `told(side,
    names)` tells the core where the stem faders `names` stand (Bruecke.ziele_neu). `thread=False` leaves the writes to work()."""

    def __init__(self, stand, log, told=None, anfrage=None, now=time.monotonic, thread=True):
        self.stand, self.log, self.told = stand, log, told
        self.anfrage = anfrage or deck_seite._anfrage
        self.now = now
        self.takeover = s8_uebernahme.Uebernahme()
        self.targets = {}                  # (side, n) -> (place, strip key) the fader is on
        self.moved = {1: set(), 2: set()}  # faders that moved here: the core has not heard of those positions
        self.paged = {}                    # side -> (place, page)
        self.known = {}                    # (place, strip key) -> {"db" | "mute": (value, time)}: the studio held `value` at `time`
        self.waiting = {}                  # (place, strip key) -> what is to be written, see _ask()
        self.flying = {}                   # the same, while it is being written
        self.written = {}                  # (place, strip key) -> time of the last write
        self.lock = threading.RLock()
        self.wake = threading.Event()
        self.version = 0                   # counts changes, so the screens draw at once
        if thread:
            threading.Thread(target=self._loop, daemon=True).start()

    # -- what a side works on ---------------------------------------------------------------------------------------------

    def kind(self, side, session=None):
        """"machine" or "seq" while side `side` works on the shown place because its deck holds no track, else None."""
        if self.stand["ansicht"].get(side) != "deck":
            return None
        sicht = self.stand["sicht"][side]
        mode = s8_sicht.mode(sicht, self.stand.get("session") if session is None else session, False)
        if mode not in s8_places.KINDS:
            return None
        return mode if self.empty(sicht.deck) else None

    def empty(self, deck):
        """Whether deck `deck` holds no track, going by /lage and the newest /zustand/deck."""
        studio = self.stand.get("studio")
        return deck_empty(self.stand.get("lage"), deck, studio.deck_fields(deck) if studio else None)

    def strips(self, kind, place, studio):
        """The strips of a place as they are: what the screen loop read, under what the hand has asked or written since."""
        # when the readings were asked for, taken before the readings: one that arrives in between then counts as older
        at = {field: studio.read_at(what) for field, what in READINGS[kind].items()} if studio else {}
        levels = studio.track_faders() if studio and kind == "seq" else None
        silent = getattr(studio, "silent_tracks", None)
        out = strips(kind, s8_places.pattern_data(studio, kind, place), levels, silent() if silent else ())
        with self.lock:
            for strip in out:
                for field, read_at in at.items():
                    strip[field] = self._believed((place, strip["key"]), field, strip[field], read_at)
        return out

    def _believed(self, key, field, read, read_at):
        """One field of a strip whose reading says `read`, asked for at `read_at`: what the hand asked and is not written yet,
        else what the studio held after that reading was asked for (a write of this desk), else the reading."""
        for entry in (self.waiting.get(key), self.flying.get(key)):
            if entry and field in entry["ask"]:
                return entry["ask"][field]
        value, held_at = self.known.get(key, {}).get(field, (read, float("-inf")))
        return value if read_at < held_at else read

    def page(self, side, count):
        """The page of four side `side` stands on among `count` strips; another place starts at the first."""
        place, page = self.paged.get(side, (None, 0))
        return min(page, pages(count) - 1) if place == self.stand["sicht"][side].place else 0

    def view(self, side, kind, studio):
        """What the screen and the lights of side `side` say about the shown place; `studio` is what the screen loop knows."""
        place = self.stand["sicht"][side].place
        data = s8_places.pattern_data(studio, kind, place)
        all_strips = self.strips(kind, place, studio)
        page = self.page(side, len(all_strips))
        places = self.stand.get("places")
        heard = False
        if kind == "seq" and studio:
            bpm = float(((self.stand.get("lage") or {}).get("uhr") or {}).get("bpm") or 0)
            heard = studio.projekt_beat(bpm) is not None and not studio.group_muted(place)
        typ = str((data or {}).get("typ") or "")
        name = "SEQ" if kind == "seq" else "MACHINE" if typ in ("", "frei") else typ.upper()
        silent = getattr(studio, "silent_tracks", None)
        starting = places.starting(place) if places and kind == "seq" else None
        return {"kind": kind, "place": place, "name": name, "page": page, "pages": pages(len(all_strips)), "count": len(all_strips),
                "state": play_state(kind, data, starting, heard, silent() if silent else ()),
                "slots": (all_strips[page * BANK:(page + 1) * BANK] + [None] * BANK)[:BANK]}

    # -- the hands --------------------------------------------------------------------------------------------------------

    def key(self, side, note):
        """A key of side `side`: True when it was for the shown place, or is dead there."""
        kind = self.kind(side)
        if not kind:
            return False
        if note == s8_deckkeys.NOTE_PLAY:
            self.stand["places"].play(side, kind, self.stand["sicht"][side].place)
        elif note in s8_deckkeys.NOTES_UNDER_SCREEN:
            self._mute(side, kind, note - s8_deckkeys.NOTES_UNDER_SCREEN.start)
        else:
            return note in DEAD_NOTES
        return True

    def turn(self, side, steps):
        """LOOP knob: another page of four strips."""
        kind = self.kind(side)
        place = self.stand["sicht"][side].place
        count = len(self.strips(kind, place, self.stand.get("studio")))
        page = self.page(side, count)
        new = max(0, min(pages(count) - 1, page + (1 if steps > 0 else -1)))
        if new != page:
            self.paged[side] = (place, new)
            self.version += 1

    def _strip(self, side, kind, n):
        """The strip under fader and ON key `n` (0..3) of side `side`, None without one."""
        return self.view(side, kind, self.stand.get("studio"))["slots"][n]

    def _mute(self, side, kind, n):
        strip = self._strip(side, kind, n)
        if strip is None or (strip["empty"] and not strip["mute"]):   # a dark key
            return
        place = self.stand["sicht"][side].place
        if kind == "seq":   # a pad change of this pattern that waits for the bar would undo it
            self.stand["places"].take_back((place, strip["key"]))
        self._ask(side, kind, place, strip, "mute", not strip["mute"])

    def fader(self, side, name, n, v7, before):
        """Fader `n` (0..3) of side `side` (`name` in the analog table) reports `v7`, `before` its last position (None unknown).
        True when it belongs to the shown place: the stem row of the empty deck then gets nothing."""
        kind = self.kind(side)
        if not kind:
            return False
        keys = self.stand.get("keys")
        if keys:   # the screen marks the hand, and a later stem mute starts from here
            keys.position[side, n + 1] = v7
        if before is None or v7 == before:
            return True
        self.moved[side].add(name)
        strip = self._strip(side, kind, n)
        if strip is None or strip["db"] is None:
            return True
        place, slot = self.stand["sicht"][side].place, (side, n)
        latest = strip

        def read():
            nonlocal latest
            now = next((s for s in self.strips(kind, place, self.stand.get("studio")) if s["key"] == strip["key"]), strip)
            latest = now if now["db"] is not None else strip
            return {"level": latest["db"]}

        def send(value):   # `latest`, not `strip`: the writer may have found another level meanwhile
            self._ask(side, kind, place, latest, "db", level_db(value), slot)

        row = ("level", 0.0, level_db)
        if self.targets.get(slot) != (place, strip["key"]):   # another strip under this fader: it has to meet its level anew
            self.targets[slot] = (place, strip["key"])
            self.takeover.z.pop(slot, None)
            self.takeover.darf(slot, row, before, read(), time.monotonic())
        self.takeover.bewegt(slot, row, v7, read, send, lambda rows, then: then())   # no core position to tell
        return True

    def follow(self):
        """A side that no longer works on a place (a track came onto its deck, or it shows something else): the core is told
        where the faders stand, so their next move as stem faders does not jump."""
        with self.lock:
            for side, names in self.moved.items():
                if names and not self.kind(side):
                    self.moved[side] = set()
                    for slot in [s for s in self.targets if s[0] == side]:
                        del self.targets[slot]
                        self.takeover.z.pop(slot, None)
                    if self.told:
                        self.told(side, names)

    def forget(self):
        """The S8 is gone: every fader position is unknown again."""
        self.takeover.neu()
        self.targets.clear()

    # -- the writes -------------------------------------------------------------------------------------------------------

    def _ask(self, side, kind, place, strip, field, value, slot=None):
        """Queue `value` for the "db" or "mute" of a strip. `base` is what the studio showed before: the writer checks it. ON is
        counted in `presses`, two of them leave the mute as it is."""
        key = (place, strip["key"])
        with self.lock:
            entry = self.waiting.setdefault(key, {"side": side, "kind": kind, "nr": strip["nr"], "ask": {}, "base": {},
                                                  "presses": 0, "slot": None})
            entry["base"].setdefault(field, strip[field])
            entry["ask"][field] = value
            entry["presses"] += field == "mute"
            entry["slot"] = slot or entry["slot"]
            self.version += 1
        self.wake.set()

    def work(self):
        """Write what waits and is due; the seconds until the next one is due, None when nothing waits."""
        while True:
            with self.lock:
                if not self.waiting:
                    return None
                waits = {k: self.written.get(k, -GAP_S) + GAP_S - self.now() for k in self.waiting}
                due = [k for k, wait in waits.items() if wait <= 1e-9]
                if not due:
                    return min(waits.values())
                batch = [(k, self.waiting.pop(k)) for k in due]
                self.flying.update(batch)
                self.written.update({k: self.now() for k in due})
            read = {}   # what the server answered for this batch: four faders moved together ask once
            for key, entry in batch:
                try:
                    self._write(key, entry, read)
                finally:   # written or refused: from here on the reading and `known` tell
                    with self.lock:
                        self.flying.pop(key, None)
                        self.version += 1

    def _loop(self):
        wait = None
        while True:
            self.wake.wait(wait)
            self.wake.clear()
            try:
                wait = self.work()
            except Exception as e:  # one bad answer must not end the thread
                self.log("S8 desk:", repr(e))
                wait = GAP_S

    def _holds(self, key, entry, read):
        """{"db", "mute"} of a strip as the page server holds it right now, None when the unit or pattern is gone."""
        place, spur = key
        path = "/maschine/stand" if entry["kind"] == "machine" else "/proj/aktuell?noten=zahl"
        if path not in read:
            read[path] = self.anfrage(path, timeout=s8_places.TIMEOUT_S)
        if entry["kind"] == "machine":
            data, nr = read[path].get(str(place)) or {}, entry["nr"]
            units = data.get("spuren") or []
            there = nr <= len(units) and units[nr - 1].get("spur_id") == spur
            held = (data.get("kanal") or {}).get(str(nr)) if there else None
        else:
            tracks = (read[path].get("projekt") or {}).get("spuren") or []
            held = next((t for t in tracks if t.get("id") == spur), None)
        return None if held is None else {"db": held.get("fader_db"), "mute": bool(held.get("mute"))}

    def _write(self, key, entry, read):
        with self.stand["places"].naming(entry["side"], key[0], "not changed"):
            held = self._holds(key, entry, read)
            if held is None:   # the unit or pattern is gone
                with self.lock:
                    self.known.pop(key, None)
                return
            fields = {}
            if "db" in entry["ask"]:
                if same(held["db"], entry["base"]["db"]):
                    fields.update(fader_db=round(entry["ask"]["db"], 2), if_fader_db=held["db"])
                else:
                    self._moved_by_studio(key, entry, held["db"])
            if entry["presses"] % 2:
                fields["mute"] = not held["mute"]
            if not fields:
                return
            moved = self._post(key, entry, fields)
            if "mute" in fields:
                self._truth(key, "mute", fields["mute"])
            if moved:   # another write reached the studio after the reading above
                self._moved_by_studio(key, entry, moved["fader_db"])
            elif "fader_db" in fields:
                self._truth(key, "db", fields["fader_db"])

    def _post(self, key, entry, fields):
        """Write `fields` of a strip; {"fader_db": held} when the level was not the `if_fader_db` any more, else None."""
        place, spur = key
        if entry["kind"] == "machine":
            body = {"platz": place, "ziel": entry["nr"], **fields}
            return (self.anfrage("/maschine/kanal", body, timeout=s8_places.TIMEOUT_S) or {}).get("moved")
        body = {"platz": place, "label": "S8 level" if "fader_db" in fields else "S8 mute",
                "befehle": [{"befehl": "spur_aendern", "spur_id": spur, **fields}]}
        return ((self.anfrage("/seq/befehle", body, timeout=s8_places.TIMEOUT_S) or {}).get("moved") or {}).get(spur)

    def _truth(self, key, field, value):
        """The studio holds `value` now: every reading asked for before this moment is older."""
        with self.lock:
            self.known.setdefault(key, {})[field] = (value, self.now())
            self.version += 1

    def _moved_by_studio(self, key, entry, level):
        """The level was moved by somebody else: it is left alone, what the hand still has queued for it goes, and the fader has
        to meet it anew. In one step under the takeover's lock: a move of the hand in between would meet its own old value."""
        with self.takeover.lock:
            if self.targets.get(entry["slot"]) == key:
                self.takeover.halt(entry["slot"])
            with self.lock:
                for queued in (entry, self.waiting.get(key)):
                    if queued:
                        queued["ask"].pop("db", None)
                        queued["base"].pop("db", None)
                self._truth(key, "db", level)
