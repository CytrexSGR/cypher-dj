# s8_fx.py: the beat FX of the S8. Each side has one unit (left 1, right 2). The knobs above the screen are WET, BEATS and the first
# parameter (the fourth stays a MIDI row of pult.json), the keys under them FX ON, FX HERE and 1 BAR, FX SELECT held lists the
# effects on the pads, and the FX keys of a mixer channel switch a unit on that channel. All of it goes to the page server
# (POST /fx with every field of the unit, POST /fx/zuweisung), from what the core reports (the events /e/fx and /e/fx/zuweisung).
# A knob sends only after it has reached the value the unit holds. State and requests only: no device, no drawing.
import threading
import time

import deck_page as deck_seite
import konsole
import s8_library
import s8_view as s8_sicht

# (art of the core, word on the screen, name and first parameter as the page calls them; "" = the effect has none)
ARTS = ((1, "ECHO", "ECHO", "FEEDBACK"), (2, "FLANGER", "FLANGER", "FEEDBACK"), (3, "PHASER", "PHASER", "RESONANCE"),
        (4, "FILTER", "FILTER", "Q"), (5, "REVERB", "REVERB", "SIZE"), (6, "DELAY", "DELAY", "TONE"),
        (7, "PING PONG", "PING PONG", "FEEDBACK"), (8, "TRANS", "TRANS", "DUTY"), (9, "ROLL", "ROLL", ""),
        (10, "SLIP ROLL", "SLIP ROLL", ""), (11, "BRAKE", "VINYL BRAKE", ""), (12, "SPIRAL", "SPIRAL", "FEEDBACK"))
ART_WORD = {art: word for art, word, _, _ in ARTS}
PARAM_WORD = {art: param for art, _, _, param in ARTS}
BEATS = (0.25, 0.5, 1, 2, 4, 8, 16)     # the lengths the second knob walks
DEFAULT = {"art": 1, "beats": 1, "wet": 0.5, "param1": 0.5, "param2": 0.5, "param3": 0.5, "an": False}   # the page's start values
KNOBS = {1: "wet", 2: "beats", 3: "param1"}
UNITS = (1, 2)
CC_KNOB = 19           # knob nr of a side = CC - this (s8_karte: the fx dials are CC 20..23)
CC_HALL_RETURN = 22    # pult.json, right section only: with SHIFT the third knob is the hall return
HALL_RETURN = "fx/2/rueckweg"
MIXER_KEYS = {3: 1, 4: 2}   # note of an FX key of a mixer channel -> the unit it switches on that channel
POST_S = 1.0 / 15      # a turned knob posts at most this often
HOLD_S = 1.0           # what was asked for stands this long over older reports of the core
REST_S = 0.5           # a knob counts as at rest after this time without a move
TAP_S = 0.35           # FX ON held longer than this is momentary
LEAD_S = 0.03          # a change that belongs on the downbeat is sent this much early
NOTICE_S = 3.0
NEAR = 1.5 / 127.0     # this close to the held value counts as reached


def audible(channels, session):
    """Whether a unit on `channels` can be heard: the master, the loop player's strip or a place that holds something. A place
    whose kind is unknown counts."""
    empty = {strip for place, strip in enumerate(konsole.PLACE_STRIPS, 1) if s8_sicht.kind_of(session, place) == "leer"}
    return bool(set(channels) - empty)


def beats_text(beats):
    return {0.25: "1/4", 0.5: "1/2"}.get(beats, f"{beats:g}")


def _place(knob, value):
    """Where `value` lies on the way of a knob: the index of the ladder for BEATS, else the value itself."""
    if knob == "beats":
        return min(range(len(BEATS)), key=lambda i: abs(BEATS[i] - value))
    return value


def _value(knob, v7):
    """What the 7-bit position of a knob means."""
    part = v7 / 127.0
    return BEATS[int(round(part * (len(BEATS) - 1)))] if knob == "beats" else part


class Fx:
    """`core()` says ({unit: fields of /e/fx or None}, {unit: channels}) or None while that is unknown, `clock()` (beat of the core or
    None, bpm, beats of a bar), `anfrage` is the page request. The calls of the input thread only change the state and queue;
    `thread=False` leaves the sending to work()."""

    def __init__(self, log, anfrage=None, core=None, clock=None, now=time.monotonic, thread=True, start=None):
        self.log = log
        self.anfrage = anfrage or deck_seite._anfrage
        self.core = core or (lambda: None)
        self.clock = clock or (lambda: (None, 0.0, 4))
        self.now = now
        self.start = start or (lambda fn: threading.Thread(target=fn, daemon=True).start())
        self.version = 0                      # counts changes, so the screens draw at once
        self._cv = threading.Condition()
        self._mine = {u: {} for u in UNITS}   # unit -> {field: (value, time asked)}
        self._routes = {u: {} for u in UNITS}  # unit -> {channel: (on, time asked)}
        self._due = {}                        # unit -> time its state has to be posted
        self._posted = {u: -1.0 for u in UNITS}
        self._bars = {}                       # unit -> {"on", "off": times, "running"}
        self._held = {}                       # unit -> time FX ON went down, while it switched the unit on
        self._knobs = {}                      # (unit, knob) -> [v7, picked up, time of the last move]
        self._notices = {}                    # unit -> (line, time)
        if thread:
            threading.Thread(target=self._loop, daemon=True).start()

    # -- what a side has ---------------------------------------------------------------------------------------------------

    def unit(self, u):
        """The fields of unit `u` as they are about to be, None while the core's state is unknown."""
        known = self.core()
        if known is None:
            return None
        fields = dict(DEFAULT)
        fields.update({k: v for k, v in (known[0].get(u) or {}).items() if k in DEFAULT})
        fields["an"] = bool(fields["an"])
        now = self.now()
        with self._cv:
            fields.update({k: v for k, (v, at) in self._mine[u].items() if now - at < HOLD_S or u in self._due})
        return fields

    def channels(self, u):
        """The strips (and `master`) unit `u` takes."""
        known = self.core()
        channels = set((known[1].get(u) or set()) if known else ())
        now = self.now()
        with self._cv:
            for channel, (on, at) in self._routes[u].items():
                if now - at < HOLD_S:
                    channels = channels | {channel} if on else channels - {channel}
        return channels

    def bar_state(self, u):
        """None, "waiting" (the bar starts on the next downbeat) or "running"."""
        bar = self._bars.get(u)
        return None if bar is None else "running" if bar["running"] else "waiting"

    def catching(self, u):
        """The knobs (1..3) of a side that were moved and have not reached their value yet."""
        with self._cv:
            return {knob for (unit, knob), (_, got, at) in self._knobs.items() if unit == u and not got and at > 0}

    def notice(self, u):
        said = self._notices.get(u)
        return said[0] if said and self.now() - said[1] < NOTICE_S else None

    # -- the input thread --------------------------------------------------------------------------------------------------

    def _ask(self, u, fields, at_once=True):
        now = self.now()
        with self._cv:
            self._mine[u].update({k: (v, now) for k, v in fields.items()})
            due = now if at_once else max(now, self._posted[u] + POST_S)
            self._due[u] = min(due, self._due.get(u, due))
            self.version += 1
            self._cv.notify()

    def dial(self, u, nr, v7):
        """Knob `nr` (1 WET, 2 BEATS, 3 parameter) of side `u` stands at `v7`."""
        knob, now = KNOBS[nr], self.now()
        fields = self.unit(u)
        with self._cv:
            state = self._knobs.get((u, nr))
            if state is None:   # first report: only learn where the knob stands
                self._knobs[u, nr] = [v7, False, -1.0]
                return
        before, picked, at = state
        if v7 == before:
            return
        if fields is None or (knob == "param1" and not PARAM_WORD.get(fields["art"])):
            self._knobs[u, nr] = [v7, False, -1.0]
            return
        held, was, value = (_place(knob, fields[knob]), _place(knob, _value(knob, before)), _place(knob, _value(knob, v7)))
        near = 0 if knob == "beats" else NEAR
        if picked and now - at >= REST_S and abs(held - was) > near:
            picked = False   # the value moved while the hand was off the knob
        if not picked:
            picked = min(was, value) - near <= held <= max(was, value) + near
        with self._cv:
            self._knobs[u, nr] = [v7, picked, now]
            self.version += 1
        new = _value(knob, v7)
        if picked and new != fields[knob]:
            self._ask(u, {knob: new}, at_once=False)

    def forget(self, u, nr=None):
        """The knob(s) of side `u` served something else meanwhile: they learn their position again before they send."""
        with self._cv:
            for key in [k for k in self._knobs if k[0] == u and nr in (None, k[1])]:
                del self._knobs[key]

    def press_on(self, u):
        fields = self.unit(u)
        if fields is None:
            return
        with self._cv:
            self._bars.pop(u, None)
            if not fields["an"]:
                self._held[u] = self.now()
        self._ask(u, {"an": not fields["an"]})

    def release_on(self, u):
        since = self._held.pop(u, None)
        if since is not None and self.now() - since >= TAP_S:
            self._ask(u, {"an": False})

    def bar(self, u):
        """1 BAR: the unit sounds for exactly one bar from the next downbeat; again before it: taken back; a unit that is on: nothing."""
        fields = self.unit(u)
        with self._cv:
            bar = self._bars.get(u)
            if bar is not None:
                if not bar["running"]:
                    del self._bars[u]
                    self.version += 1
                return
        if fields is None or fields["an"]:
            return
        beat, bpm, per_bar = self.clock()
        if beat is None or not bpm or bpm <= 0 or per_bar <= 0:
            self._say(u, "1 BAR: no clock")
            return
        length = per_bar * 60.0 / bpm
        wait = (per_bar - beat % per_bar) * 60.0 / bpm - LEAD_S
        on = self.now() + (wait if wait >= 0 else wait + length)
        with self._cv:
            self._bars[u] = {"on": on, "off": on + length, "running": False}
            self.version += 1
            self._cv.notify()

    def select(self, u, art):
        fields = self.unit(u)
        if fields is None or fields["art"] == art or art not in ART_WORD:
            return
        self.forget(u, 3)   # another effect, another parameter
        self._ask(u, {"art": art})

    def release(self, u):
        """The S8 is gone: a held effect ends and a waiting bar is taken back. A running bar ends by itself."""
        since = self._held.pop(u, None)
        with self._cv:
            if u in self._bars and not self._bars[u]["running"]:
                del self._bars[u]
        if since is not None:
            self._ask(u, {"an": False})
        self.forget(u)

    def here(self, u, place):
        """FX HERE: the unit takes the shown place and leaves every other channel."""
        if self.core() is None:
            return
        strip = konsole.PLACE_STRIPS[place - 1]
        have = self.channels(u)
        changes = ([] if strip in have else [(strip, True)]) + [(c, False) for c in sorted(have - {strip})]
        self._route(u, changes)

    def toggle_channel(self, u, channel):
        """An FX key of a mixer channel: unit `u` on that channel on or off."""
        if self.core() is None:
            return
        self._route(u, [(channel, channel not in self.channels(u))])

    def _route(self, u, changes):
        if not changes:
            return
        now = self.now()
        with self._cv:
            for channel, on in changes:
                self._routes[u][channel] = (on, now)
            self.version += 1

        def post():
            for i, (channel, on) in enumerate(changes):
                try:
                    self.anfrage("/fx/zuweisung", {"einheit": u, "kanal": channel, "an": on})
                except (OSError, ValueError) as error:
                    with self._cv:
                        for rest, _ in changes[i:]:
                            self._routes[u].pop(rest, None)
                    self._say(u, f"FX{u}: not assigned, {s8_library.refusal_word(error)}")
                    return
        self.start(post)

    def _say(self, u, line):
        self.log("S8", line)
        self._notices[u] = (line, self.now())
        self.version += 1

    # -- the sender --------------------------------------------------------------------------------------------------------

    def work(self):
        """Switch the bars that are due and post the units that are due, in this thread."""
        now = self.now()
        for u, bar in list(self._bars.items()):
            if not bar["running"] and now >= bar["on"]:
                bar["running"] = True
                self._ask(u, {"an": True})
            elif bar["running"] and now >= bar["off"]:
                del self._bars[u]
                self._ask(u, {"an": False})
            else:
                continue
            self._post_due()
        self._post_due()

    def _post_due(self):
        for u in [u for u, due in list(self._due.items()) if self.now() >= due]:
            fields = self.unit(u)
            with self._cv:
                self._due.pop(u, None)
            if fields is None:
                continue
            self._posted[u] = self.now()
            body = {"einheit": u, **{k: round(v, 3) if k.startswith(("wet", "param")) else v for k, v in fields.items()}}
            try:
                self.anfrage("/fx", body)
            except (OSError, ValueError) as error:
                with self._cv:
                    self._mine[u].clear()
                self._say(u, f"FX{u}: {s8_library.refusal_word(error)}")

    def _loop(self):
        while True:
            with self._cv:
                times = list(self._due.values()) + [b["off" if b["running"] else "on"] for b in self._bars.values()]
                self._cv.wait(None if not times else max(0.0, min(times) - self.now()))
            try:
                self.work()
            except Exception as e:  # one bad answer of the server must not end the thread
                self.log("S8 FX:", repr(e))
