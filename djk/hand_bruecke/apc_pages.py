# apc_pages.py: two pages of the Akai APC20 that he switches by hand, never the studio by itself. CLIP STOP of column 7 is the MACHINE page, CLIP
# STOP of column 8 the DESK page (dub throws and drops); the same key switches back to the DJ console, and the lit key says which page it is.
# The pages show in every view except PRODUCTION and the open loop player, which have the APC20 as before; the chosen page is there again afterwards.
#
# DJ console: CLIP STOP of column 1..6 held = place A..F into the echo (SHIFT: the spring), the tail rings on. G and H: the DESK page.
#
# DESK (the faders and track keys stay the DJ console):
#   clip rows, column 1..8 = place A..H     row 1 throw into the echo, row 2 into the spring, row 3 cut, row 4 bass out: as long as the pad is held
#   clip row 5                              columns 1..4 bus 1..4 into the echo, columns 5..8 into the spring
#   scene keys 1..4 = the loop player       echo, spring, cut, bass out          scene key 5: drums out     STOP ALL: bass out everywhere
#   clip stop 5                             echo swell (feedback to the edge while held)
#   The server does the work and restores on release (POST /controller/desk/hold with everything held, repeated while something is; djk/ui/areas/desk).
#
# MACHINE (the groove machine in front: the one of the focused track, else the one shown last):
#   fader n = level of unit n (soft takeover), activator = mute (lit: muted)      clip stop 1 / 2: units 1..8 / 9..16
#   clip rows 1..4: patterns 1..4 of the unit of the column (on the machine's grid; the playing one again stops the unit)
#   clip row 5: patterns 1..8 of the whole machine          STOP ALL: stop the machine
#   scene keys: the first five saved live scenes of the project by name (POST /szene, as the SNAP window loads them)
#
# Both: clip stop 3 / 4 remember morph state A / B, the CUE LEVEL knob rides the morph. The master fader stays the studio master.
import queue
import threading
import time

import konsole
from apc_production import ANKER, SZENEN, db_von_pos
from apc_session import ALLE_STOPP, GITTER, KOPF, STOPP, _anfrage

ARM, SOLO, ACTIVATOR = 48, 49, 50
CUE_KNOB = 47
PLACES = "ABCDEFGH"
ROWS = ("echo", "spring", "cut", "bass")          # desk: clip rows 1..4
SCENES = (("echo", "L"), ("spring", "L"), ("cut", "L"), ("bass", "L"), ("drums", "all"))
LIT = {"echo": 5, "spring": 1, "cut": 3, "bass": 3}   # yellow, green, red, red; held = the same colour blinking (+1)
BANK_KEYS, MORPH_KEYS, SWELL_KEY, MODE_KEYS = (0, 1), (2, 3), 4, {6: "machine", 7: "desk"}
THROW_KEYS, SHIFT = 6, 98   # DJ console: CLIP STOP of columns 1..6 held throws places A..F into the echo, with SHIFT into the spring
BEAT_S = 0.4            # a held set is reported again this often (the server releases a hand silent for 2 s)
POLL_S = 0.25
REFRESH_S = 1.0         # all lamps again: a replugged device and another page writing them forget nothing for long
SCENES_S = 2.0
MOMENT_S = 0.25         # a note-off this soon after its note-on is the release of a momentary key, later it is a toggle key pressed again
LEVEL_GAP_S = 0.1       # one level write per unit in this time, the latest position follows
CATCH = 3               # steps of the fader around the held level that count as reached
HIDDEN_VIEWS = ("produktion", "studio")


def pos_von_db(db):
    """The fader position 0..127 of a level on the page's taper (the inverse of db_von_pos). Pure."""
    if db <= ANKER[1][1]:
        return 0 if db <= -120 else ANKER[1][0] * 127
    for (p0, d0), (p1, d1) in zip(ANKER[1:], ANKER[2:]):
        if db <= d1:
            return (p0 + (db - d0) / (d1 - d0) * (p1 - p0)) * 127
    return 127


def pick_machine(stand, spur_id, last):
    """The place number of the machine in front: the one holding the focused track, else the last one shown, else the first. Pure."""
    there = {int(k): e for k, e in (stand or {}).items() if str(k).isdigit() and e}
    for n, e in there.items():
        if spur_id is not None and any(u.get("spur_id") == spur_id for u in e.get("spuren") or []):
            return n
    if last in there:
        return last
    return min(there) if there else None


def _filled(unit, pattern):
    cells = unit.get("zellen") or []
    return pattern <= len(cells) and cells[pattern - 1] is not None


def _pattern_lamp(run, pattern, filled):
    """5 filled (yellow), 1 playing (green), 2 waiting to start (green blink), 0 empty."""
    run = run or {}
    if (run.get("wartend") or {}).get("muster") == pattern:
        return 2
    if run.get("muster") == pattern:
        return 1
    return 5 if filled else 0


def _no_lamps():
    keys = [(c, n) for c in range(8) for n in (STOPP,) + GITTER]
    return {k: 0 for k in keys + [(0, n) for n in SZENEN]}


class ApcPages:
    """`led(bytes)` sends to the APC20; `holen(path, body, headers)` calls the page server; `ansicht()` is the view of the main window;
    `kern_leds()` the core's last DJ lamp messages, replayed when a page gives the keys back."""

    def __init__(self, log, led, holen=_anfrage, ansicht=lambda: None, kern_leds=lambda: [], now=time.monotonic):
        self.log, self.led, self.holen, self.ansicht, self.kern_leds, self.now = log, led, holen, ansicht, kern_leds, now
        self.mode = None                 # None (DJ console) | "desk" | "machine"
        self.held = {}                   # (channel, note) -> (kind, at): the desk pads and console throw keys under the fingers
        self.shift = False               # SHIFT is down (heard only: it goes the console way as before)
        self.shown = {}                  # (channel, note) -> value sent by a page
        self.q = queue.Queue()
        self.lock = threading.RLock()
        self.desk = {}                   # GET /controller/desk
        self.stand, self.focus, self.platz, self.bank = {}, None, None, 0
        self.scene_names, self.scene_last = [], None
        self.faders = {}                 # column -> last position of the APC20 fader, in every mode
        self.moved = set()               # columns whose fader moved while the machine page had it
        self.takeover = {}               # unit key -> {"on", "wrote", "at"}
        self.levels = {}                 # (place, unit) -> (unit key, dB) waiting to be written
        self.written_at = {}
        self.pressed = {}                # (channel, note) -> time of the note-on of a toggle key
        self.morph_delta = 0
        self.told = False                # the server was last told a non-empty set
        self.next_beat = self.next_poll = self.next_refresh = self.next_scenes = 0.0
        self.said = set()

    # -- state ------------------------------------------------------------------------------------------------------------------------

    def aktiv(self):
        return self.mode is not None and self.ansicht() not in HIDDEN_VIEWS

    def machine(self):
        return self.mode == "machine" and self.aktiv()

    def _say(self, key, *text):
        if key not in self.said:
            self.said.add(key)
            self.log("APC20 pages:", *text)

    def _post(self, path, body):
        self.q.put((path, body))

    def _holds_changed(self):
        """Queue the set as it is at this moment: a tap shorter than one request still arrives as a press and a release, in order."""
        self.q.put(("holds", [{"kind": k, "at": a} for k, a in sorted(set(self.held.values()))]))

    def _drop_holds(self):
        if self.held:
            self.held.clear()
            self._holds_changed()

    def weg(self):
        """The APC20 is gone (or new): no release will come any more."""
        with self.lock:
            self._drop_holds()
            self.shown = {}
            self.shift = False

    def switch(self, mode):
        with self.lock:
            old, self.mode = self.mode, mode
            self._drop_holds()
            self._hand_back_faders(old)
            self.log("APC20:", "DJ console" if mode is None else mode + " page")
            if mode == "desk":
                self._post("/controller/desk/arm", {})
            self.next_poll = self.next_scenes = self.next_refresh = 0.0
            self.draw()

    def _hand_back_faders(self, mode):
        """The machine page no longer has the faders. The core did not see them move: tell it where they stand, or the next move would jump
        the place (/k/hand/stellung)."""
        if mode == "machine":
            rows = [{"pfad": konsole.PLACE_STRIPS[c] + "/fader", "wert": round(self.faders[c] / 127.0, 4)} for c in sorted(self.moved)]
            if rows:
                self._post("/controller/stellung", {"stellungen": rows})
        self.levels.clear()
        self.takeover.clear()
        self.moved.clear()

    # -- the device --------------------------------------------------------------------------------------------------------------------

    def hear_shift(self, data):
        """SHIFT down or up, told by the bridge before any view takes the message, so it never sticks."""
        if len(data) == 3 and data[0] & 0xF0 in (0x80, 0x90) and data[1] == SHIFT:
            self.shift = data[0] & 0xF0 == 0x90 and data[2] > 0

    def vom_apc(self, data):
        """True when the message is taken by the mode keys or by the page he chose; False = the DJ console path."""
        if len(data) != 3:
            return False
        typ, ch, nr, value = data[0] & 0xF0, data[0] & 0x0F, data[1], data[2]
        self.hear_shift(data)
        if self.ansicht() in HIDDEN_VIEWS:
            return False
        with self.lock:
            if typ == 0xB0 and nr == 7 and ch < 8:
                self.faders[ch] = value
            if typ in (0x80, 0x90) and nr == STOPP and ch in MODE_KEYS:
                if typ == 0x90 and value:
                    self.switch(None if self.mode == MODE_KEYS[ch] else MODE_KEYS[ch])
                return True
            if self.mode is None:
                if typ in (0x80, 0x90) and nr == STOPP and ch < THROW_KEYS:
                    self._throw_key(ch, typ == 0x90 and value > 0)
                    return True
                return False
            if typ == 0xB0:
                return self._turn(ch, nr, value)
            if typ not in (0x80, 0x90) or ch > 7:
                return False
            down = typ == 0x90 and value > 0
            if nr == STOPP:
                return self._clip_stop(ch, down)
            if nr in GITTER or (ch == 0 and (nr in SZENEN or nr == ALLE_STOPP)):
                if self.mode == "desk":
                    self._desk_pad(ch, nr, down)
                elif down:
                    self._machine_pad(ch, nr)
                return True
            if self.mode == "machine" and nr in (ARM, SOLO, ACTIVATOR):
                if nr == ACTIVATOR:
                    self._mute(ch, down)
                return True
            return False

    def _turn(self, ch, nr, value):
        if nr == CUE_KNOB and ch == 0:
            self.morph_delta += value if value < 64 else value - 128
            self.q.put(("morph", None))
            return True
        if nr == 7 and ch < 8 and self.mode == "machine":
            self.moved.add(ch)
            self._fader(ch, value)
            return True
        return False

    def _clip_stop(self, ch, down):
        if ch == SWELL_KEY and self.mode == "desk":
            self._grip((ch, STOPP), ("swell", "all"), down)
        elif down and ch in MORPH_KEYS:
            self._post("/controller/desk/morph", {"store": "a" if ch == MORPH_KEYS[0] else "b"})
        elif down and ch in BANK_KEYS and self.mode == "machine":
            if ch == 0 or len(self._units()) > 8:
                self.bank = ch
                self.takeover.clear()
                self.draw()
        return True

    # -- desk ------------------------------------------------------------------------------------------------------------------------

    def _throw_key(self, ch, down):
        """A held throw on the DJ console: CLIP STOP of column n = place n, lit while down."""
        self._grip((ch, STOPP), ("spring" if self.shift else "echo", PLACES[ch]), down)
        self.led(bytes([0x90 | ch, STOPP, 1 if down else 0]))

    def _grip(self, key, grip, down):
        if down:
            self.held[key] = grip
        elif self.held.pop(key, None) is None:
            return
        self._holds_changed()
        self.draw()

    def _desk_pad(self, ch, nr, down):
        if nr == ALLE_STOPP:
            grip = ("bass", "all")
        elif nr in SZENEN:
            grip = SCENES[nr - SZENEN[0]]
        elif nr == GITTER[4]:
            grip = ("echo" if ch < 4 else "spring", "bus%d" % (ch % 4 + 1))
        else:
            grip = (ROWS[GITTER.index(nr)], PLACES[ch])
        self._grip((ch, nr), grip, down)

    # -- machine -----------------------------------------------------------------------------------------------------------------------

    def _entry(self):
        return (self.stand or {}).get(str(self.platz)) if self.platz else None

    def _units(self):
        return (self._entry() or {}).get("spuren") or []

    def _unit(self, column):
        """(unit number 1.., unit, its strip) under a column, or None."""
        i = self.bank * 8 + column
        units = self._units()
        if i >= len(units):
            return None
        return i + 1, units[i], ((self._entry() or {}).get("kanal") or {}).get(str(i + 1)) or {}

    def _machine_pad(self, ch, nr):
        e = self._entry()
        if nr in SZENEN:
            i = nr - SZENEN[0]
            if i < len(self.scene_names):
                self.scene_last = self.scene_names[i]
                self._post("/szene", {"aktion": "laden", "name": self.scene_last})
                self.draw()
            return
        if not e:
            return
        if nr == ALLE_STOPP:
            self._post("/maschine/stopp", {"platz": self.platz})
        elif nr == GITTER[4]:
            if any(_filled(u, ch + 1) for u in self._units()):
                self._post("/maschine/start", {"platz": self.platz, "muster": ch + 1})
        elif self._unit(ch):
            number, unit, _ = self._unit(ch)
            pattern = GITTER.index(nr) + 1
            if not _filled(unit, pattern):
                return
            run = unit.get("lauf") or {}
            if run.get("muster") == pattern and not run.get("wartend"):
                self._post("/maschine/stopp", {"platz": self.platz, "spur": number})
            else:
                self._post("/maschine/start", {"platz": self.platz, "muster": pattern, "spur": number})

    def _mute(self, ch, down):
        """A toggle key: every press counts, a note-on or (the second time) a note-off; the release of a momentary key does not."""
        now = self.now()
        if not down and now - self.pressed.get((ch, ACTIVATOR), -9.0) < MOMENT_S:
            return
        if down:
            self.pressed[(ch, ACTIVATOR)] = now
        u = self._unit(ch)
        if u:
            number, _, strip = u
            strip["mute"] = not strip.get("mute")   # until the next poll says otherwise
            self._post("/maschine/kanal", {"platz": self.platz, "ziel": number, "mute": strip["mute"]})
            self.draw()

    def _fader(self, ch, value):
        u = self._unit(ch)
        last = self.takeover.get(("pos", ch))
        self.takeover[("pos", ch)] = value
        if not u:
            return
        number, unit, strip = u
        key, held = (self.platz, unit.get("spur_id")), strip.get("fader_db")
        t = self.takeover.setdefault(key, {"on": False, "wrote": None, "at": -9.0})
        if not t["on"]:
            if held is None:
                return
            target = pos_von_db(held)
            if abs(value - target) > CATCH and not (last is not None and (last - target) * (value - target) <= 0):
                return
            t["on"] = True
        db = round(db_von_pos(value / 127.0), 2)
        t["wrote"], t["at"] = db, self.now()
        self.levels[(self.platz, number)] = db
        self.q.put(("levels", None))

    def _check_takeover(self):
        """A level somebody else moved has to be met again."""
        for c in range(8):
            u = self._unit(c)
            if not u:
                continue
            _, unit, strip = u
            t = self.takeover.get((self.platz, unit.get("spur_id")))
            held = strip.get("fader_db")
            if t and t["on"] and held is not None and t["wrote"] is not None and self.now() - t["at"] > 1.0 and abs(held - t["wrote"]) > 0.5:
                t["on"] = False

    # -- lamps ------------------------------------------------------------------------------------------------------------------------

    def picture(self):
        """{(channel, note): value} of the page that shows; every lamp of the page keys is in it."""
        lamps = _no_lamps()
        morph = self.desk.get("morph") or {}
        lamps[(MORPH_KEYS[0], STOPP)] = 1 if morph.get("a") else 0
        lamps[(MORPH_KEYS[1], STOPP)] = 1 if morph.get("b") else 0
        for c, mode in MODE_KEYS.items():
            lamps[(c, STOPP)] = 1 if self.mode == mode else 0
        if self.mode == "desk":
            self._desk_picture(lamps)
        else:
            self._machine_picture(lamps)
        return lamps

    def _desk_picture(self, lamps):
        held, open_ = set(self.held.values()), self.desk.get("open") or {}

        def colour(grip, shown=True):
            c = LIT.get(grip[0], 1)
            return c + 1 if grip in held else (c if shown else 0)

        for c, place in enumerate(PLACES):
            for r, kind in enumerate(ROWS):
                lamps[(c, GITTER[r])] = colour((kind, place), open_.get(place, False))
            lamps[(c, GITTER[4])] = colour(("echo" if c < 4 else "spring", "bus%d" % (c % 4 + 1)))
        for i, grip in enumerate(SCENES):
            lamps[(0, SZENEN[i])] = 2 if grip in held else (1 if i == 4 or open_.get("L", False) else 0)
        lamps[(SWELL_KEY, STOPP)] = 2 if ("swell", "all") in held else 0

    def _machine_picture(self, lamps):
        e, units = self._entry(), self._units()
        for i in range(5):
            name = self.scene_names[i] if i < len(self.scene_names) else None
            lamps[(0, SZENEN[i])] = 0 if name is None else (2 if name == self.scene_last else 1)
        for n in (ARM, SOLO, ACTIVATOR):
            for c in range(8):
                lamps[(c, n)] = 0
        if not e:
            return
        if len(units) > 8:
            for c in BANK_KEYS:
                lamps[(c, STOPP)] = 1 if self.bank == c else 0
        for c in range(8):
            u = self._unit(c)
            if u:
                _, unit, strip = u
                lamps[(c, ACTIVATOR)] = 127 if strip.get("mute") else 0
                for r in range(4):
                    lamps[(c, GITTER[r])] = _pattern_lamp(unit.get("lauf"), r + 1, _filled(unit, r + 1))
            lamps[(c, GITTER[4])] = _pattern_lamp(e.get("lauf"), c + 1, any(_filled(x, c + 1) for x in units))

    def draw(self, full=False):
        with self.lock:
            if not self.aktiv():
                self._clear()
                return
            lamps = self.picture()
            gone = {k: 0 for k in self.shown if k not in lamps}   # the track lamps of the machine page, when the desk takes over
            for (c, n), v in {**lamps, **gone}.items():
                if full or self.shown.get((c, n)) != v:
                    self.led(bytes([0x90 | c, n, v]))
            replay = bool(gone)
            self.shown = lamps
            if replay:
                self._replay(set(gone))

    def _clear(self):
        """Give the keys back. PRODUCTION and the loop player draw their own lamps, in whatever order the two polls run: only what they leave
        alone is put out."""
        if not self.shown:
            return
        keys, self.shown, view = set(self.shown), {}, self.ansicht()
        if view == "produktion":                 # it draws every key a page uses
            return
        if view == "studio":                     # grid and scene keys are the loop player's, clip stop stays dark there
            keys = {(c, n) for c, n in keys if n in (STOPP, ARM, SOLO, ACTIVATOR)}
        for c, n in keys:
            self.led(bytes([0x90 | c, n, 0]))
        self._replay(keys if view != "studio" else {(c, n) for c, n in keys if n != STOPP})

    def _replay(self, keys):
        for m in self.kern_leds():
            if len(m) == 3 and m[0] & 0xF0 in (0x80, 0x90) and (m[0] & 0x0F, m[1]) in keys:
                self.led(m)

    def haelt_zurueck(self, data):
        """A lamp message of the core for a key a page owns: it waits (and is replayed when the page gives the keys back)."""
        if len(data) != 3 or data[0] & 0xF0 not in (0x80, 0x90) or not self.aktiv():
            return False
        ch, nr = data[0] & 0x0F, data[1]
        if ch < 8 and (nr == STOPP or nr in GITTER) or ch == 0 and nr in SZENEN:
            return True
        return self.mode == "machine" and ch < 8 and nr in (ARM, SOLO, ACTIVATOR)

    # -- threads ------------------------------------------------------------------------------------------------------------------------

    def _read(self, path, body=None):
        try:
            r = self.holen(path, body, KOPF) if body is not None else self.holen(path)
            self.said.discard(path)
            return r if isinstance(r, dict) else None
        except (OSError, ValueError) as e:
            self._say(path, "page server call failed:", path, e)
            return None

    def schritt(self):
        """One round of the poll thread: what the page needs from the studio, the lamps, the heartbeat of a held set."""
        now = self.now()
        if not self.aktiv():
            with self.lock:
                if self.mode is not None or self.ansicht() in HIDDEN_VIEWS:   # the DJ console keeps its throw keys
                    if self.mode is None:     # a console throw key goes dark with its throw
                        for ch, _ in self.held:
                            self.led(bytes([0x90 | ch, STOPP, 0]))
                    self._drop_holds()
                if self.moved or self.takeover:   # another view took the APC20 while the machine page had the faders
                    self._hand_back_faders(self.mode)
                self._clear()
        else:
            if now >= self.next_poll:
                self.next_poll = now + POLL_S
                desk = self._read("/controller/desk")
                if desk is not None:
                    self.desk = desk
                if self.mode == "machine":
                    self._read_machine()
                    if now >= self.next_scenes:
                        self.next_scenes = now + SCENES_S
                        r = self._read("/szene", {"aktion": "liste"})
                        if r and isinstance(r.get("szenen"), list):
                            self.scene_names = [s["name"] for s in r["szenen"] if not s.get("automatisch")][:5]
            full = now >= self.next_refresh
            if full:
                self.next_refresh = now + REFRESH_S
            self.draw(full)
        if (self.held or self.told) and now >= self.next_beat:
            self._holds_changed()

    def _read_machine(self):
        stand, focus = self._read("/maschine/stand"), self._read("/controller/fokus")
        with self.lock:
            if focus is not None:
                self.focus = (focus.get("fokus") or {}).get("spur_id")
            if stand is not None:
                self.stand = stand
                platz = pick_machine(stand, self.focus, self.platz)
                if platz != self.platz:
                    self.platz, self.bank = platz, 0
                    self.takeover.clear()
                if len(self._units()) <= 8:
                    self.bank = 0
                self._check_takeover()

    def _send(self, path, body):
        try:
            r = self.holen(path, body, KOPF)
            if isinstance(r, dict) and r.get("ok") is False or isinstance(r, dict) and r.get("fehler"):
                self._say(path + str(r.get("grund") or r.get("fehler")), "refused:", path, r.get("grund") or r.get("fehler"), r.get("text", ""))
        except Exception as e:   # one failed request must not end the thread
            self._say(path, "page server call failed:", path, e)

    def arbeite(self, block=False):
        """Send what waits, in order (the worker thread; block=True waits for the first)."""
        while True:
            try:
                path, body = self.q.get(block=block)
            except queue.Empty:
                return
            block = False
            if path == "holds":
                if body or self.told:
                    self.next_beat = self.now() + BEAT_S
                    self.told = bool(body)
                    self._send("/controller/desk/hold", {"hand": "apc20", "holds": body})
            elif path == "morph":
                with self.lock:
                    delta, self.morph_delta = self.morph_delta, 0
                if delta:
                    self._send("/controller/desk/morph", {"step": max(-1.0, min(1.0, delta / 127.0))})
            elif path == "levels":
                self._write_levels()
            else:
                self._send(path, body)

    def _write_levels(self):
        with self.lock:
            now = self.now()
            due = [(k, db) for k, db in self.levels.items() if now - self.written_at.get(k, -9.0) >= LEVEL_GAP_S]
            for k, _ in due:
                del self.levels[k]
                self.written_at[k] = now
        for (platz, number), db in due:
            self._send("/maschine/kanal", {"platz": platz, "ziel": number, "fader_db": db})

    def starte(self, stop):
        def poll():
            while not stop.is_set():
                try:
                    self.schritt()
                    if self.levels:
                        self.q.put(("levels", None))
                except Exception as e:   # a malformed answer must not end the thread
                    self._say("step", "poll step failed:", repr(e))
                stop.wait(0.05)

        def work():
            while True:
                try:
                    self.arbeite(block=True)
                except Exception as e:
                    self._say("work", "worker failed:", repr(e))

        threading.Thread(target=poll, daemon=True).start()
        threading.Thread(target=work, daemon=True).start()
