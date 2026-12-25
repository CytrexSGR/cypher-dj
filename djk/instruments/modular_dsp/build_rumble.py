#!/usr/bin/env python3
"""Builds the hard side's kick devices from existing blocks, each with a front panel: the instrument `rumble-kick` (one voice that
plays the kick and its own rolling tail) and the effect `fx-rumble` (the same tail for any kick that already plays).

The tail is one section (`schwanz`): a short dense room (`fdn`, wet only, mono), low-pass, drive, a second low-pass, a low cut, a
tail rhythm locked to the beat and a duck from the kick. The instrument ducks from its own note, the effect from a follower on the
low band of its input.

Run after changing the tables:  python3 build_rumble.py   (writes demos/ and paneele/, deterministic).
"""
from build_modulation import graph, knob, main_aus, regler, wahl_steuerung

RHYTHMS = ["Flat", "3 x 16th", "Offbeat", "Gallop"]
SEMITONES_PER_DB = 1.9931535   # `transponiere` as a gain: st = dB * 12 / 6.0206


class Bau:
    """Nodes and edges of one graph: `k(source, target)` connects, `n(id, art, **values)` adds a node and returns its id."""

    def __init__(self):
        self.knoten, self.kanten = [], []

    def n(self, kid, art, **w):
        self.knoten.append({"id": kid, "art": art, **w})
        return kid

    def k(self, von, nach):
        self.kanten.append({"von": von, "nach": nach})

    def mal(self, kid, a, b):
        """a * b; each of them an output `id.port` or a number."""
        return self._zwei(kid, "mul", a, b)

    def plus(self, kid, a, b):
        return self._zwei(kid, "add", a, b)

    def _zwei(self, kid, art, a, b):
        werte = {p: v for p, v in (("a", a), ("b", b)) if not isinstance(v, str)}
        self.n(kid, art, **werte)
        for p, v in (("a", a), ("b", b)):
            if isinstance(v, str):
                self.k(v, f"{kid}.{p}")
        return f"{kid}.aus"

    def filter(self, kid, x, cutoff, ausgang="tp", pole=2, reso=0.0):
        self.n(kid, "svf", pole=pole, reso=reso, **({} if isinstance(cutoff, str) else {"cutoff": cutoff}))
        self.k(x, f"{kid}.x")
        if isinstance(cutoff, str):
            self.k(cutoff, f"{kid}.cutoff")
        return f"{kid}.{ausgang}"

    def saett(self, kid, x, db):
        self.n(kid, "saett", **({} if isinstance(db, str) else {"antrieb": db}))
        self.k(x, f"{kid}.x")
        if isinstance(db, str):
            self.k(db, f"{kid}.antrieb")
        return f"{kid}.aus"

    def gain_db(self, kid, x, db):
        """x times 10^(db / 20); db an output `id.port` or a number."""
        st = self.mal(f"{kid}st", db, SEMITONES_PER_DB) if isinstance(db, str) else db * SEMITONES_PER_DB
        self.n(f"{kid}g", "transponiere", hz=1, **({} if isinstance(st, str) else {"st": st}))
        if isinstance(st, str):
            self.k(st, f"{kid}g.st")
        return self.mal(kid, x, f"{kid}g.aus")

    def huelle(self, kid, gate, trig, a, d):
        """A percussive envelope 0..1 that falls to -60 dB in `d` seconds, with or without a held gate."""
        zeit = 0.1 if isinstance(d, str) else d   # an adsr names all four values; an edge takes over
        self.n(kid, "adsr", a=a, d=zeit, s=0, r=zeit)
        self.k(gate, f"{kid}.gate")
        self.k(trig, f"{kid}.trig")
        if isinstance(d, str):
            self.k(d, f"{kid}.d")
            self.k(d, f"{kid}.r")
        return f"{kid}.aus"


def rhythmus(b, wahl):
    """The tail rhythm per beat, 0..1: flat, the three 16ths after the kick, the offbeat eighth, the two 16ths before the next kick.
    Both `lfo`s take their phase from the host beat, so the figure stays on the grid after a tempo change or a jump."""
    saw = b.n("rh_saw", "lfo", form=2, takt=1)                   # -1 .. +1 over one beat
    puls = b.n("rh_puls", "lfo", form=13, takt=1)                # four falling saws per beat
    spaet = b.saett("rh_s25", b.plus("rh_p25", f"{saw}.aus", 0.5), 40)     # +1 from the second 16th on
    haelfte = b.saett("rh_s50", f"{saw}.aus", 40)                          # +1 in the second half
    m25 = b.plus("rh_m25", b.mal("rh_h25", spaet, 0.5), 0.5)
    m50 = b.plus("rh_m50", b.mal("rh_h50", haelfte, 0.5), 0.5)
    sech = b.plus("rh_16", b.mal("rh_16a", f"{puls}.aus", 0.35), 0.65)     # 1.0 falling to 0.3 in every 16th
    b.n("rh_w", "wahl", n=4, e1=1.0, blende=15)
    b.k(b.mal("rh_e2", m25, sech), "rh_w.e2")
    b.k(m50, "rh_w.e3")
    b.k(b.mal("rh_e4", m50, sech), "rh_w.e4")
    b.k(wahl, "rh_w.wahl")
    b.n("rh_g", "glatt", zeit=0.004)
    b.k("rh_w.aus", "rh_g.x")
    return "rh_g.aus"


NORM_PEGEL = 0.251   # -12 dBFS: the peak of a kick on a channel, the level the drive of the effect's tail is set for


def relativ(b, kid, l, r, schluessel, boden=-60, zurueck=False):
    """Both signals times NORM_PEGEL / peak, so that what follows behaves the same at every input level; with `zurueck` times
    peak / NORM_PEGEL, the way back. The peak is that of the audio signals `schluessel` (l, r), taken at once and held with a fall of
    1.5 s, over the beats between two kicks. Two `kennlinie` halves divide by it (each takes half of the dB); the fixed gain behind
    them sets the reference. Below `boden` dBFS the gain stays where it is there. The detector sits inside the `kennlinie`, so the
    device still sleeps with a silent input."""
    faktor = NORM_PEGEL * 10 ** (-boden / 20)
    x = (l, r)
    # a `kennlinie` clamps at +12 dBFS: the way back takes the fixed gain off first and lifts afterwards
    if zurueck:
        x = (b.mal(f"{kid}a", l, 1.0 / faktor), b.mal(f"{kid}b", r, 1.0 / faktor))
    for i in (1, 2):
        b.n(f"{kid}{i}", "kennlinie", funktion=-0.5 if zurueck else 0.5, schwelle=boden, knie=0, attack=0.1, release=1500,
            daempf_max=40, gain_max=30, key=1)
        for port, quelle in (("l", x[0]), ("r", x[1]), ("kl", schluessel[0]), ("kr", schluessel[1])):
            b.k(quelle, f"{kid}{i}.{port}")
        x = (f"{kid}{i}.l", f"{kid}{i}.r")
    if zurueck:
        return x
    return b.mal(f"{kid}a", x[0], faktor), b.mal(f"{kid}b", x[1], faktor)


def schwanz(b, quelle, regler_ids, duck_huelle, vorverstaerkung, pegel=None):
    """The tail: room -> mono -> low-pass -> drive -> low-pass -> low cut -> rhythm -> duck -> level. `regler_ids`: the outputs of
    the knobs decay, room, tone, dirt, lowcut, rhythm, duck, level. `pegel` (the effect): the low band of the kick that feeds the tail;
    the drive then works on the signal relative to its peak and gives the level back, so that a quiet and a hot kick get the same
    tail."""
    r = regler_ids
    b.n("tl_fdn", "fdn", mix=1.0, hoch=2500, tief=1.0, mod=0.0, pre=0, max_groesse=2.0)
    b.k(quelle, "tl_fdn.x")
    b.k(r["decay"], "tl_fdn.decay")
    b.k(r["room"], "tl_fdn.groesse")
    mono = b.mal("tl_mono", b.plus("tl_sum", "tl_fdn.l", "tl_fdn.r"), 0.5 * vorverstaerkung)
    dunkel = b.filter("tl_lp1", mono, r["tone"], reso=0.15)
    if pegel:
        dunkel, _ = relativ(b, "tl_norm", dunkel, dunkel, (pegel, pegel))
    schmutz = b.saett("tl_sat", dunkel, r["dirt"])
    # half of the drive is taken back, so that Dirt changes the colour more than the level
    schmutz = b.gain_db("tl_komp", schmutz, b.mal("tl_kdb", r["dirt"], -0.45))
    if pegel:
        schmutz, _ = relativ(b, "tl_weg", schmutz, schmutz, (pegel, pegel), zurueck=True)
        # 1 dB under the plain give-back: with a kick at -12 dBFS the presets then sit where they sat before the level followed
        schmutz = b.mal("tl_trim", schmutz, 0.89)
    b.n("tl_t2", "transponiere", st=7)
    b.k(r["tone"], "tl_t2.hz")
    rund = b.filter("tl_lp2", schmutz, "tl_t2.aus")
    frei = b.filter("tl_hp", rund, r["lowcut"], ausgang="hp")
    takt = b.mal("tl_rh", frei, rhythmus(b, r["rhythm"]))
    # duck: 1 - depth * envelope, the envelope held up by tanh so that the tail only returns when the kick body is gone
    weg = b.mal("tl_dt", b.saett("tl_dh", duck_huelle, 12), r["duck"])
    auf = b.plus("tl_auf", b.mal("tl_neg", weg, -1), 1)
    geduckt = b.mal("tl_dk", takt, auf)
    return b.mal("tl_lv", geduckt, r["level"])


# ---------------------------------------------------------------------------------------------------------------- rumble-kick
FALT_AB = [70.0 * 2 ** i for i in range(6)]   # just above C#2, and its octaves


def gefaltet(b, hz):
    """`hz` moved down by whole octaves until it is below 70 Hz (C#2); lower frequencies stay. Each threshold is a hard step
    (+1 above it, -1 below), so six of them count the octaves."""
    stufen = []
    for i, ab in enumerate(FALT_AB):
        b.n(f"falt_d{i}", "add", b=-ab)
        b.k(hz, f"falt_d{i}.a")
        stufen.append(b.saett(f"falt_s{i}", f"falt_d{i}.aus", 40))
    for kid, teil in (("falt_u", stufen[:3]), ("falt_o", stufen[3:])):
        b.n(kid, "add")
        for port, quelle in zip("abc", teil):
            b.k(quelle, f"{kid}.{port}")
    summe = b.plus("falt_n", "falt_u.aus", "falt_o.aus")           # -6 (no fold) .. +6 (six octaves), two per octave
    b.n("falt", "transponiere")
    b.k(hz, "falt.hz")
    b.k(b.plus("falt_st", b.mal("falt_m", summe, -6.0), -36.0), "falt.st")
    return "falt.aus"


def ueberblendet(b, x, trig, huelle):
    """A hit that starts while the last one still sounds: the oscillator starts again at phase 0, the value it had a sample ago is
    carried over and fades out over a few milliseconds. Without it the jump of the phase ticks on 16th and 32nd rolls. After a silent
    gap the carried value is zero and nothing changes. The carried value only passes while the voice's envelope `huelle` is up, so
    that the voice sleeps as before."""
    b.n("vorher", "leitung", zeit=0.0, max=1)
    b.k(x, "vorher.x")
    rest = b.plus("rest_d", "vorher.aus", b.mal("rest_n", x, -1.0))
    b.n("rest", "glatt", zeit=0.003)
    b.k(b.mal("rest_x", rest, trig), "rest.x")
    b.k(trig, "rest.setzen")
    return b.plus("weich", x, b.mal("rest_an", "rest.aus", b.saett("rest_m", huelle, 40)))


KICK_NAMEN = {1: "Tune", 2: "Decay", 3: "Drive", 4: "Tone", 5: "Rumble", 6: "Rumble tone", 7: "Rhythm", 8: "Punch",
              9: "Click", 10: "Tok", 11: "Tok pitch", 12: "Punch time", 13: "Fall", 14: "Fall time", 15: "Mid", 16: "Grit",
              17: "Sub", 18: "Room", 19: "Tail", 20: "Dirt", 21: "Duck", 22: "Duck time", 23: "Follow note", 24: "Level"}


def rumble_kick():
    b = Bau()
    b.n("n", "note")
    for nr, kid, w in (
            (1, "tune", dict(min=35, max=70, log=1, mitte=49)),
            (2, "decay", dict(min=80, max=900, log=1, mitte=300)),
            (3, "drive", dict(min=0, max=36, mitte=14)),
            (4, "tone", dict(min=120, max=16000, log=1, mitte=2000)),
            (5, "rumble", dict(min=0, max=2.0, mitte=0.7)),
            (6, "rtone", dict(min=55, max=400, log=1, mitte=130)),
            (7, "rhythm", dict(min=0, max=1, rastet=1, vorgabe=0.0)),
            (8, "punch", dict(min=0, max=48, mitte=20)),
            (9, "click", dict(min=0, max=1, vorgabe=0.3)),
            (10, "tok", dict(min=0, max=1, vorgabe=0.25)),
            (11, "tokhz", dict(min=200, max=1200, log=1, mitte=480)),
            (12, "ptime", dict(min=4, max=60, log=1, mitte=14)),
            (13, "fall", dict(min=0, max=24, mitte=7)),
            (14, "ftime", dict(min=30, max=400, log=1, mitte=110)),
            (15, "mid", dict(min=-18, max=12, mitte=0)),
            (16, "grit", dict(min=0, max=30, mitte=8)),
            (17, "sub", dict(min=0, max=1.6, mitte=0.8)),
            (18, "room", dict(min=0.25, max=1.6, mitte=0.6)),
            (19, "tail", dict(min=0.2, max=2.5, log=1, mitte=0.7)),
            (20, "dirt", dict(min=0, max=30, mitte=9)),
            (21, "duck", dict(min=0, max=1, vorgabe=0.9)),
            (22, "dtime", dict(min=40, max=600, log=1, mitte=220)),
            (23, "follow", dict(min=0, max=1, rastet=1, vorgabe=0.0)),
            (24, "level", dict(min=-24, max=6, vorgabe=0.8))):
        b.knoten.append(regler(nr, kid, **w))
    b.n("aus", "ausgang")

    # pitch: the Tune knob, or the played note transposed by it (Tune at its middle, 49 Hz = G1, plays the note as written)
    b.n("basis", "wahl", n=2, blende=10)
    b.k("tune.aus", "basis.e1")
    # a box step and a controller pad send note 60: notes above C#2 fold down by octaves, so that every note stays a kick
    b.k(b.mal("gespielt", gefaltet(b, "n.hz"), b.mal("tune_rel", "tune.aus", 1 / 49.0)), "basis.e2")
    b.k("follow.aus", "basis.wahl")
    p1 = b.huelle("p1", "n.gate", "n.trig", 0.0005, b.mal("ptime_s", "ptime.aus", 0.001))
    p2 = b.huelle("p2", "n.gate", "n.trig", 0.0005, b.mal("ftime_s", "ftime.aus", 0.001))
    b.n("hz", "transponiere")
    b.k("basis.aus", "hz.hz")
    b.k(b.plus("st", b.mal("st1", p1, "punch.aus"), b.mal("st2", p2, "fall.aus")), "hz.st")

    # body: sine with a held decay; the velocity scales it before the drive
    decay_s = b.mal("decay_s", "decay.aus", 0.001)
    env = b.huelle("aenv", "n.gate", "n.trig", 0.0008, decay_s)
    halten = b.saett("ahold", env, 8)
    staerke = b.plus("velg", b.mal("vel_a", "n.vel", 0.75), 0.4)
    b.n("osz", "sinus")
    b.k("hz.aus", "osz.hz")
    b.k("n.trig", "osz.sync")
    koerper = ueberblendet(b, b.mal("koerper", b.mal("koerper_a", "osz.aus", halten), staerke), "n.trig", env)

    # click and the mid "tok"
    b.n("rau", "rauschen")
    band = b.filter("kbp", "rau.aus", 3200, ausgang="bp", reso=0.3)
    klick = b.mal("klick", b.mal("klick_a", band, b.huelle("cenv", "n.gate", "n.trig", 0.0003, 0.008)),
                  b.mal("klick_v", "click.aus", staerke))
    klick = b.mal("klick_g", klick, 2.2)
    b.n("tosz", "sinus")
    b.k("tokhz.aus", "tosz.hz")
    b.k("n.trig", "tosz.sync")
    tok = b.mal("tokk", b.mal("tok_a", "tosz.aus", b.huelle("tenv", "n.gate", "n.trig", 0.0006, 0.045)),
                b.mal("tok_v", "tok.aus", staerke))

    # drive 1 -> mid EQ -> drive 2
    b.n("roh", "add")
    for port, quelle in (("a", koerper), ("b", klick), ("c", tok)):
        b.k(quelle, f"roh.{port}")
    d1 = b.saett("sat1", "roh.aus", "drive.aus")
    b.n("eq", "eq", t1=1, f1=380, q1=0.8)
    b.k(d1, "eq.x")
    b.k("mid.aus", "eq.g1")
    b.n("eqm", "mul", b=1.0)
    b.k("eq.l", "eqm.a")
    d2 = b.saett("sat2", "eqm.aus", "grit.aus")
    # make-up: the two saturators raise the loudness; take part of it back
    d2 = b.gain_db("g2", d2, b.mal("g2db", "grit.aus", -0.2))

    # split: the clean mono sub below, the dirty top above (the corner follows the pitch), Tone closes the top
    b.n("ecke", "transponiere", st=15)
    b.k("basis.aus", "ecke.hz")
    oben = b.filter("top_hp", d2, "ecke.aus", ausgang="hp", pole=4)
    oben = b.filter("top_lp", oben, "tone.aus")
    oben = b.gain_db("topg", oben, b.plus("topdb", b.mal("topdb_a", "drive.aus", -0.08), -1.0))
    unten = b.mal("unten", koerper, "sub.aus")
    unten = b.mal("unten_g", unten, 0.62)
    kick = b.plus("kick", unten, oben)

    # tail from the driven kick
    r = {"decay": "tail.aus", "room": "room.aus", "tone": "rtone.aus", "dirt": "dirt.aus", "rhythm": "rhythm.aus", "duck": "duck.aus",
         "level": "rumble.aus"}
    b.n("tief", "konst", wert=30)
    r["lowcut"] = "tief.aus"
    dh = b.huelle("duenv", "n.gate", "n.trig", 0.002, b.mal("dtime_s", "dtime.aus", 0.001))
    weit = schwanz(b, d1, r, dh, 1.6)

    summe = b.plus("summe", kick, weit)
    b.n("lvl", "transponiere", hz=1)
    b.k(b.mal("lvl_st", "level.aus", SEMITONES_PER_DB), "lvl.st")
    laut = b.mal("laut", summe, "lvl.aus")
    # fixed output trim: the start position reads -21.4 LUFS on the drum phrase of the loudness rule
    b.k(b.mal("trim", laut, 0.365), "aus.x")

    g = graph("rumble-kick", KICK_NAMEN, b.knoten, b.kanten)
    return g, kick_panel()


def kick_panel():
    k = knob
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": "rumble-kick"}, "title": "Rumble Kick", "akzent": "rot",
            "layout": {"rows": [["main", "tailsec"], ["pitch", "tone", "tail2", "out"]]},
            "sections": [
                {"id": "main", "title": "KICK", "cols": 4, "controls": [
                    k("tune", "Tune", 1, "hz"), k("decay", "Decay", 2, "ms"), k("drive", "Drive", 3, "raw", unit="dB"), k("tone", "Tone", 4, "hz"),
                    k("punch", "Punch", 8, "raw", unit="st")]},
                {"id": "tailsec", "title": "RUMBLE", "cols": 3, "controls": [
                    k("rumble", "Rumble", 5, "raw", einheitlos=True), k("rtone", "Rumble tone", 6, "hz"),
                    wahl_steuerung("rhythm", "Rhythm", 7, RHYTHMS, default=0, span=2)]},
                {"id": "pitch", "title": "PITCH", "cols": 2, "controls": [
                    k("ptime", "Punch time", 12, "ms"), k("fall", "Fall", 13, "raw", unit="st"), k("ftime", "Fall time", 14, "ms"),
                    wahl_steuerung("follow", "Follow note", 23, ["Off", "On"], default=0)]},
                {"id": "tone", "title": "BITE", "cols": 2, "controls": [
                    k("click", "Click", 9, "percent", default=0.3), k("tok", "Tok", 10, "percent", default=0.25),
                    k("tokhz", "Tok pitch", 11, "hz"), k("mid", "Mid", 15, "raw", unit="dB"), k("grit", "Grit", 16, "raw", unit="dB"),
                    k("sub", "Sub", 17, "raw", einheitlos=True)]},
                {"id": "tail2", "title": "ROOM", "cols": 2, "controls": [
                    k("room", "Room", 18, "raw", einheitlos=True), k("tail", "Tail", 19, "raw", unit="s"), k("dirt", "Dirt", 20, "raw", unit="dB"),
                    k("duck", "Duck", 21, "percent", default=0.9), k("dtime", "Duck time", 22, "ms")]},
                {"id": "out", "title": "OUT", "cols": 1, "controls": [k("level", "Level", 24, "db", default=0.8)]},
            ]}


# ------------------------------------------------------------------------------------------------------------------ fx-rumble
FX_NAMEN = {1: "Rumble", 2: "Tone", 3: "Rhythm", 4: "Tail", 5: "Room", 6: "Dirt", 7: "Duck", 8: "Duck time",
            9: "Focus", 10: "Low cut", 11: "Dry"}


def fx_rumble():
    b = Bau()
    b.n("ein", "eingang")
    for nr, kid, w in (
            (1, "rumble", dict(min=0, max=2.0, mitte=0.7)),
            (2, "rtone", dict(min=55, max=400, log=1, mitte=130)),
            (3, "rhythm", dict(min=0, max=1, rastet=1)),   # no start positions in an effect graph: the panel names Flat
            (4, "tail", dict(min=0.2, max=2.5, log=1, mitte=0.7)),
            (5, "room", dict(min=0.25, max=1.6, mitte=0.6)),
            (6, "dirt", dict(min=0, max=30, mitte=9)),
            (7, "duck", dict(min=0, max=1, mitte=0.85)),
            (8, "dtime", dict(min=40, max=600, log=1, mitte=200)),
            (9, "focus", dict(min=60, max=2000, log=1, mitte=180)),
            (10, "lowcut", dict(min=20, max=60, log=1, mitte=32)),
            (11, "dry", dict(min=0, max=2))):              # the middle is the input as it came
        b.knoten.append(regler(nr, kid, **w))
    b.n("aus", "ausgang")

    mono = b.mal("mono", b.plus("lr", "ein.l", "ein.r"), 0.5)
    # only the low band of whatever plays goes into the room, so that a full loop or a record rumbles from its kick
    send = b.filter("send_lp", mono, "focus.aus", pole=4)
    # the duck follows the kick band of the input
    kickband = b.filter("key_lp", mono, 140, pole=4)
    schluessel = (kickband, kickband)
    # send and duck work relative to the peak of the kick band, so a quiet channel and a hot one get the same tail against their kick
    send, band = relativ(b, "ein_norm", send, kickband, schluessel)
    b.n("folg", "folger", an=1.0)
    b.k(band, "folg.x")
    b.k(b.mal("dtime_t", "dtime.aus", 0.35), "folg.ab")   # the follower's fall is a time constant: about a third of the time to silence
    huelle = b.saett("norm", "folg.aus", 14)
    # what sits far below the kick does not go into the room: a quiet hum in a break stays a quiet hum
    tor = b.saett("tor_h", "folg.aus", 30)
    send = b.mal("tor", send, b.mal("tor_q", tor, tor))
    send, _ = relativ(b, "ein_weg", send, send, schluessel, zurueck=True)
    r = {"decay": "tail.aus", "room": "room.aus", "tone": "rtone.aus", "dirt": "dirt.aus", "rhythm": "rhythm.aus", "duck": "duck.aus",
         "level": "rumble.aus", "lowcut": "lowcut.aus"}
    # an insert gets a channel signal (a kick peaks around -12 dBFS there), not the hot signal inside the Rumble Kick: more gain into the tail
    weit = schwanz(b, send, r, huelle, 7.0, pegel=kickband)
    for s in ("l", "r"):
        b.k(b.plus(f"o{s}", b.mal(f"dr{s}", f"ein.{s}", "dry.aus"), weit), f"aus.{s}")

    g = graph("fx-rumble", FX_NAMEN, b.knoten, b.kanten)
    return g, fx_panel()


def fx_panel():
    k = knob
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": "fx-rumble"}, "title": "Rumble", "akzent": "tuerkis",
            "layout": {"rows": [["main", "room", "io"]]},
            "sections": [
                {"id": "main", "title": "RUMBLE", "cols": 3, "schema": "fx-rumble.main", "controls": [
                    k("rumble", "Rumble", 1, "percent"), k("rtone", "Tone", 2, "hz"),
                    wahl_steuerung("rhythm", "Rhythm", 3, RHYTHMS, default=0)]},
                {"id": "room", "title": "TAIL", "cols": 3, "schema": "fx-rumble.room", "controls": [
                    k("tail", "Tail", 4, "raw", unit="s"), k("room", "Room", 5, "percent"), k("dirt", "Dirt", 6, "raw", unit="dB"),
                    k("duck", "Duck", 7, "percent"), k("dtime", "Duck time", 8, "ms")]},
                {"id": "io", "title": "IN / OUT", "cols": 1, "schema": "fx-rumble.io", "controls": [
                    k("focus", "Focus", 9, "hz"), k("lowcut", "Low cut", 10, "hz"), k("dry", "Dry", 11, "percent")]},
            ]}


def main():
    main_aus({"rumble-kick": rumble_kick, "fx-rumble": fx_rumble})


if __name__ == "__main__":
    main()
