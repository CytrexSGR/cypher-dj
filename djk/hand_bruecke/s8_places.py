# s8_places.py: the pads of a drum machine or a SEQ deck on the S8. A machine pad starts its pattern, FREEZE held is the fill; a SEQ
# pad mutes or unmutes its pattern, on the next bar while the transport runs; SHIFT + PLAY (and PLAY itself while the side's deck
# holds no track, s8_desk.py) starts and stops the shown place, a SEQ deck the way the page's PLAY does (public/seq_field.js
# deckSpielSchritt), never with a transport stop. Model and page requests: the requests run in order on one thread, so a fill never
# ends before it began, and each one reads what the server holds right then. No device, no drawing.
import contextlib
import math
import queue
import re
import threading
import time

import deck_page as deck_seite
import s8_library
import s8_loopdeck
import s8_view as s8_sicht

KINDS = ("machine", "seq")          # the modes of s8_sicht whose pads are patterns
PADS = s8_loopdeck.PADS
MACHINE_CELLS = 16                  # patterns of a groove machine
LEAD_S = 0.05                       # a change for the next bar is sent this long before it
RUNNING = (1, 2)                    # kern status of GET /proj/aktuell: count-in, running
TIMEOUT_S = 3.0
NOTICE_S = 3.0
BLINK_HZ = 2.0
BRIGHT, BLINKING = ("playing", "on"), ("waiting", "muting", "unmuting")
# the name the project gives a machine track by itself: its place and number (project/model_check_machine.ts)
PLACE_NAME = re.compile(rf"({'|'.join(s8_sicht.LETTERS)}|M\d+)\.\d+")
ONE_VOICE = ("lowline", "rawline")  # machines with one track: the machine is the instrument
TAKT_VOICE = "takt-stimme"          # the one voice behind all tracks of a TAKT-16: the page calls them T1..T16


def pages(kind, data):
    """How many pages of eight pads a place has."""
    if kind == "machine":
        return MACHINE_CELLS // PADS
    return max(1, math.ceil(len((data or {}).get("folgen") or []) / PADS))


def seq_groups(project):
    """{place: group} of the SEQ decks of a project: the list of places names the group (project/seq.ts seqGruppe)."""
    groups = {g.get("id"): g for g in (project or {}).get("gruppen") or [] if g.get("seq")}
    return {nr: groups[e.get("gruppe")] for nr, e in enumerate((project or {}).get("plaetze") or [], 1)
            if e.get("typ") == "seq" and e.get("gruppe") in groups}


def cell_of(entry, pattern):
    """The first filled cell of pattern 1..16 over the tracks of a machine (an entry of GET /maschine/stand), None when it is
    empty: starting an empty pattern would stop the machine."""
    for track in (entry or {}).get("spuren") or []:
        cells = track.get("zellen") or []
        if len(cells) >= pattern and cells[pattern - 1]:
            return cells[pattern - 1]
    return None


def unit_name(typ, nr, unit):
    """What track `nr` of a machine of type `typ` is called on the S8 (`unit`: its entry of GET /maschine/stand): a name somebody
    gave it, else its instrument, not the place and number the project names it by."""
    name = unit.get("name") or ""
    if name and not PLACE_NAME.fullmatch(name):
        return name
    if typ in ONE_VOICE:
        return typ.upper()
    sound = unit.get("klang")
    if sound:
        if sound.startswith("tk-"):  # a TAKT track that plays a sample: the sample names it, not the graph
            return unit.get("sample") or f"T{nr}"
        return f"T{nr}" if sound == TAKT_VOICE else unit.get("klang_titel") or sound
    if typ in ("rb338", "frei"):  # a track without a graph is a 303 of the RB-338
        return f"303 {nr}"
    return name or f"unit {nr}"


def has_patterns(project, group):
    """Whether a track plays into the SEQ group (project/seq.ts seqFolgen)."""
    return any((t.get("ausgang") or {}).get("id") == group.get("id") for t in (project or {}).get("spuren") or [])


def silent_track(track):
    """Whether the project holds no note for `track`: none in its machine cells (they come with their notes) and none in a clip
    (they come as a count). False where neither is told, and for audio."""
    cells, clips = track.get("mzellen"), track.get("clips")
    if cells is None and clips is None:
        return False
    return not any((c or {}).get("noten") for c in cells or []) and all(c.get("noten_zahl") == 0 for c in clips or [])


def has_notes(project, group):
    """Whether a track of the SEQ group can be heard at all."""
    tracks = (project or {}).get("spuren") or []
    return any((t.get("ausgang") or {}).get("id") == group.get("id") and not silent_track(t) for t in tracks)


def pattern_data(studio, kind, place):
    """What the screen loop knows about the patterns of a machine or SEQ place, None before it has read them."""
    if not studio:
        return None
    return studio.machine(place) if kind == "machine" else studio.seq_platz(place)


def shown_pads(bridge, side, kind):
    """The eight pads of the page side `side` of the bridge shows."""
    place, page = bridge.sicht[side].place, bridge.places.page(side)
    data = pattern_data(bridge.stand.get("studio"), kind, place)
    if kind == "machine":
        return machine_pads(data, page)
    return seq_pads(data, page, bridge.places.pending(place), s8_sicht.PLACE_COLOUR[s8_sicht.LETTERS[place - 1]])


def cell_colour(cell):
    palette = s8_loopdeck.PALETTE
    return palette[min(max(int((cell or {}).get("farbe") or 0), 0), len(palette) - 1)]


def machine_pads(entry, page):
    """The eight pads of a page: None for an empty pattern, else {"nr", "state": filled | playing | waiting, "colour"}."""
    run = (entry or {}).get("lauf") or {}
    waiting = (run.get("wartend") or {}).get("muster")
    out = []
    for nr in range(page * PADS + 1, page * PADS + PADS + 1):
        cell = cell_of(entry, nr)
        if not cell:
            out.append(None)
            continue
        state = "waiting" if nr == waiting else "playing" if nr == run.get("muster") else "filled"
        out.append({"nr": nr, "state": state, "colour": cell_colour(cell)})
    return out


def seq_pads(deck, page, pending, colour=None):
    """The eight pads of a page of a SEQ deck (an entry of GET /seq/stand): None without a pattern, else {"nr", "name", "spur_id",
    "state": on | muted | muting | unmuting, "colour"}; `pending` {spur_id: mute} are the changes that wait for the bar."""
    patterns = (deck or {}).get("folgen") or []
    out = []
    for i in range(page * PADS, page * PADS + PADS):
        if i >= len(patterns):
            out.append(None)
            continue
        p = patterns[i]
        if p.get("spur_id") in pending:
            state = "muting" if pending[p["spur_id"]] else "unmuting"
        else:
            state = "muted" if p.get("stumm") else "on"
        out.append({"nr": i + 1, "name": p.get("name") or "", "spur_id": p.get("spur_id"), "state": state, "colour": colour})
    return out


def lights(pads, now):
    """The eight pad lights: playing or heard bright, filled or muted dim, waiting blinks."""
    blink = int(now * BLINK_HZ * 2) % 2 == 0
    out = []
    for pad in pads:
        if not pad:
            out.append(s8_loopdeck.AUS)
            continue
        full = pad["state"] in BRIGHT or (pad["state"] in BLINKING and blink)
        out.append(tuple(pad["colour"]) if full else tuple(int(c * s8_loopdeck.DIMM) for c in pad["colour"]))
    return out


def seconds_to_bar(beat, bpm, per_bar):
    """How long to wait so that a change sent then lands on the next bar line; 0 while the transport stands."""
    if beat is None or not bpm or bpm <= 0 or per_bar <= 0:
        return 0.0
    wait = (per_bar - beat % per_bar) * 60.0 / bpm - LEAD_S
    return wait + per_bar * 60.0 / bpm if wait < 0 else wait


class Places:
    """`anfrage(path, body=None, timeout=)` is the page request, `clock()` says (transport beat or None, bpm, beats of a bar).
    The calls of the input thread only queue; `thread=False` leaves the queue to work()."""

    def __init__(self, log, anfrage=None, clock=None, now=time.monotonic, thread=True):
        self.log = log
        self.anfrage = anfrage or deck_seite._anfrage
        self.clock = clock or (lambda: (None, 0.0, 4))
        self.now = now
        self.q = queue.Queue()
        self.lock = threading.Lock()
        self.waiting = {}            # (place, spur id; None = the group of the deck) -> {"mute", "due", "side"}
        self.last = {}               # place -> the pattern its machine played last
        self.shown = {1: 0, 2: 0}    # side -> page of eight pads
        self.notices = {}            # side -> (line, time)
        self.version = 0             # counts changes, so the screens draw at once
        if thread:
            threading.Thread(target=self._loop, daemon=True).start()

    # -- the input thread ------------------------------------------------------------------------------------------------

    def pad(self, side, kind, place, index):
        """A pad was pressed: `index` 0.. counts over the pages."""
        if kind == "machine":
            self.q.put((self._machine_pad, side, place, index + 1))
        else:
            self.q.put((self._seq_pad, side, place, index))

    def fill(self, side, place, on):
        self.q.put((self._fill, side, place, on))

    def play(self, side, kind, place):
        """PLAY or SHIFT + PLAY: the shown machine or SEQ deck starts, or stops."""
        self.q.put((self._machine_play if kind == "machine" else self._seq_play, side, place, None))

    def page(self, side):
        return self.shown[side]

    def turn(self, side, steps, count):
        """BROWSE: another page of the `count` there are."""
        new = max(0, min(count - 1, self.shown[side] + steps))
        if new != self.shown[side]:
            self.shown[side] = new
            self.version += 1

    def reset(self, side):
        """Another place is shown: its first page."""
        if self.shown[side]:
            self.shown[side] = 0
            self.version += 1

    # -- what the screens and lights ask ---------------------------------------------------------------------------------

    def pending(self, place):
        """{spur_id: mute} of the pattern changes of `place` that wait for the bar."""
        with self.lock:
            return {spur: w["mute"] for (p, spur), w in self.waiting.items() if p == place and spur is not None}

    def starting(self, place):
        """True: the SEQ deck of `place` starts on the next bar, False: it stops there, None: neither."""
        with self.lock:
            w = self.waiting.get((place, None))
        return None if w is None else not w["mute"]

    def notice(self, side):
        said = self.notices.get(side)
        return said[0] if said and self.now() - said[1] < NOTICE_S else None

    # -- the worker ------------------------------------------------------------------------------------------------------

    def work(self):
        """Work off what is queued and due, in this thread."""
        while True:
            try:
                item = self.q.get_nowait()
            except queue.Empty:
                break
            item[0](*item[1:])
        self._due()

    def _loop(self):
        while True:
            with self.lock:
                due = min((w["due"] for w in self.waiting.values()), default=None)
            try:
                item = self.q.get(timeout=None if due is None else max(0.0, due - self.now()))
                item[0](*item[1:])
            except queue.Empty:
                pass
            except Exception as e:  # one bad answer of the server must not end the thread
                self.log("S8 places:", repr(e))
            self._due()

    def _due(self):
        with self.lock:
            ready = [(key, self.waiting.pop(key)) for key, w in list(self.waiting.items()) if self.now() >= w["due"]]
            self.version += len(ready)
        for (place, spur), w in ready:
            if spur is None:
                self._send_group(place, w)
            else:
                self._send_pattern(place, spur, w)

    @contextlib.contextmanager
    def naming(self, side, place, failed):
        """A request that fails is named on the screen of the side that asked."""
        try:
            yield
        except Exception as e:
            line = f"{s8_sicht.LETTERS[place - 1]}: {failed}, {s8_library.refusal_word(e)}"
            self.log("S8 places:", line)
            self.notices[side] = (line, self.now())
            self.version += 1

    def _post(self, path, body):
        return self.anfrage(path, body, timeout=TIMEOUT_S)

    def _machine(self, place):
        return self.anfrage("/maschine/stand", timeout=TIMEOUT_S).get(str(place))

    def _machine_pad(self, side, place, pattern):
        with self.naming(side, place, "not started"):
            if not cell_of(self._machine(place), pattern):
                return
            self.last[place] = pattern
            self._post("/maschine/start", {"platz": place, "muster": pattern})

    def _fill(self, side, place, on):
        with self.naming(side, place, "no fill"):
            self._post("/maschine/fill", {"platz": place, "an": 1 if on else 0})

    def _machine_play(self, side, place, _):
        with self.naming(side, place, "not started or stopped"):
            entry = self._machine(place)
            if not entry:
                return
            run = entry.get("lauf") or {}
            waits = run.get("wartend")
            if waits and not waits.get("muster") and run.get("muster"):   # a stop waits: this press takes it back
                self._post("/maschine/start", {"platz": place, "muster": run["muster"]})
                return
            playing = (waits or {}).get("muster") or run.get("muster")
            if playing:
                self.last[place] = playing
                self._post("/maschine/stopp", {"platz": place})
                return
            patterns = [self.last.get(place), *range(1, MACHINE_CELLS + 1)]
            pattern = next((n for n in patterns if n and cell_of(entry, n)), None)
            if pattern:
                self._post("/maschine/start", {"platz": place, "muster": pattern})

    def _later(self, key, side, mute, send):
        """Send the change at once while the transport stands, else keep it for the next bar."""
        wait = seconds_to_bar(*self.clock())
        w = {"mute": mute, "due": self.now() + wait, "side": side}
        if wait <= 0:
            send(w)
            return
        with self.lock:
            self.waiting[key] = w
            self.version += 1

    def take_back(self, key):
        """Drop the change that waits for the bar under `key`; True when there was one."""
        with self.lock:
            if self.waiting.pop(key, None) is None:
                return False
            self.version += 1
            return True

    def _seq_pad(self, side, place, index):
        with self.naming(side, place, "not changed"):
            patterns =(self.anfrage("/seq/stand", timeout=TIMEOUT_S).get(str(place)) or {}).get("folgen") or []
            if index >= len(patterns):
                return
            spur, mute = patterns[index]["spur_id"], not patterns[index].get("stumm")
            if not self.take_back((place, spur)):
                self._later((place, spur), side, mute, lambda w: self._send_pattern(place, spur, w))

    def _send_pattern(self, place, spur, w):
        with self.naming(w["side"], place, "not muted" if w["mute"] else "not unmuted"):
            self._post("/seq/befehle", {"platz": place, "label": "S8 mute" if w["mute"] else "S8 unmute",
                                        "befehle": [{"befehl": "spur_aendern", "spur_id": spur, "mute": w["mute"]}]})

    def _project(self, place):
        """(the live project, whether the transport runs, the SEQ group of `place`, the other SEQ groups)."""
        answer = self.anfrage("/proj/aktuell?noten=zahl", timeout=TIMEOUT_S)
        project = answer.get("projekt") or {}
        decks = seq_groups(project)
        own = decks.get(place)
        running = (answer.get("kern") or {}).get("status") in RUNNING
        return project, running, own, [g for g in decks.values() if g is not own]

    def _group_commands(self, project, label, commands):
        if commands:
            self._post("/proj/aendern", {"rev": project.get("rev"), "label": label,
                                         "befehle": [{"befehl": "gruppenspur_aendern", "gruppe_id": g["id"], "mute": mute}
                                                     for g, mute in commands]})

    def _seq_play(self, side, place, _):
        if self.take_back((place, None)):
            return
        with self.naming(side, place, "not started"):
            project, running, own, others = self._project(place)
            if own is None or not has_patterns(project, own):   # nothing to hear: the others keep playing
                return
            if not has_notes(project, own) and (not running or own.get("mute")):   # no note: only what runs can be stopped
                return
            if not running:  # this deck alone: the others are muted, then the shared transport starts
                commands = [(own, False)] if own.get("mute") else []
                commands += [(g, True) for g in others if not g.get("mute")]
                self._group_commands(project, "S8 SEQ play", commands)
                self._post("/proj/transport", {"aktion": "start"})
                return
            self._later((place, None), side, not own.get("mute"), lambda w: self._send_group(place, w))

    def _send_group(self, place, w):
        with self.naming(w["side"], place, "not stopped" if w["mute"] else "not started"):
            project, _, own, _ = self._project(place)
            if own is not None and bool(own.get("mute")) != w["mute"]:
                self._group_commands(project, "S8 SEQ stop" if w["mute"] else "S8 SEQ play", [(own, w["mute"])])
