"""Shared building blocks of the recipe scripts: Patch, signal helpers, the REZEPTE registry and the `rezept` decorator.

Moved unchanged out of build_recipes.py; build_recipes.py re-exports every name."""
import re
import sys
from pathlib import Path
from key_follow import folge, folge_hub

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import velocity_law


def pw(w):
    """pwm input for pulse width w (0.02..0.98)"""
    return round((w - 0.5) / 0.45, 4)


def wt_pw(w):
    """wavetable `rechteck` position for pulse width w (0.05..0.5)"""
    return round((0.5 - w) / 0.45, 4)


def welsh_hz(p):
    return round(20 * 2 ** (p / 10), 1)


def zahl(v):
    if isinstance(v, float) and v.is_integer() and abs(v) < 1e9:
        return int(v)
    return v


class Patch:
    def __init__(self, name, stimmen):
        self.name = name
        self.stimmen = stimmen
        self.knoten = []
        self.kanten = []
        self.regler = {}
        self.ids = set()
        self.zaehler = {}
        self.node("note", "note")

    # ---- graph primitives
    def node(self, id, art, **werte):
        assert id not in self.ids, f"{self.name}: duplicate id {id}"
        assert "." not in id and "/" not in id
        self.ids.add(id)
        k = {"id": id, "art": art}
        for w, v in werte.items():
            if v is None:
                continue
            k[w] = zahl(v)
        self.knoten.append(k)
        return id

    def neu(self, prefix):
        n = self.zaehler.get(prefix, 0) + 1
        self.zaehler[prefix] = n
        return f"{prefix}{n}"

    def edge(self, von, nach):
        assert "." in von and "." in nach, (von, nach)
        self.kanten.append({"von": von, "nach": nach})

    def setze(self, knoten, port, quelle):
        """an input: a port string becomes an edge, a number a fixed value of the node"""
        if quelle is None:
            return
        if isinstance(quelle, str):
            self.edge(quelle, f"{knoten}.{port}")
        else:
            for k in self.knoten:
                if k["id"] == knoten:
                    k[port] = zahl(float(quelle))
                    return
            raise KeyError(knoten)

    def knob(self, nr, name, mn, mx, log=False, id=None, mitte=None):
        """a knob; midpoint 0.5 = sqrt(mn * mx) for log, (mn + mx) / 2 for linear, or `mitte` (the engine's regler `mitte`)"""
        id = id or f"k_{re.sub('[^a-z0-9]+', '_', name.lower()).strip('_')}"
        if nr in self.regler:
            assert self.regler[nr] == name, f"{self.name}: knob {nr} named twice"
        self.regler[nr] = name
        self.node(id, "regler", nr=nr, min=mn, max=mx, log=1 if log else None, mitte=mitte)
        return f"{id}.aus"

    def knob_log(self, nr, name, mitte, faktor, id=None):
        return self.knob(nr, name, round(mitte / faktor, 6), round(mitte * faktor, 6), log=True, id=id)

    def knob_lin(self, nr, name, mitte, halb, id=None):
        return self.knob(nr, name, round(mitte - halb, 6), round(mitte + halb, 6), id=id)

    # ---- building blocks (each returns an output port)
    def mul(self, a, b, id=None):
        id = id or self.neu("m")
        self.node(id, "mul")
        self.setze(id, "a", a)
        self.setze(id, "b", b)
        return f"{id}.aus"

    def add(self, *xs, id=None):
        assert 1 <= len(xs) <= 4
        id = id or self.neu("s")
        self.node(id, "add")
        for p, x in zip("abcd", xs):
            self.setze(id, p, x)
        return f"{id}.aus"

    def summe(self, *xs, id=None):
        """sum of any number of signals (chains add nodes of four)"""
        xs = list(xs)
        while len(xs) > 4:
            xs = [self.add(*xs[:4])] + xs[4:]
        return self.add(*xs, id=id)

    def tr(self, hz, st=0, cent=0, id=None):
        if st == 0 and cent == 0:
            return hz
        id = id or self.neu("ton")
        self.node(id, "transponiere")
        self.setze(id, "hz", hz)
        self.setze(id, "st", st)
        self.setze(id, "cent", cent)
        return f"{id}.aus"

    def osc(self, art, hz, pwm=None, sync=None, id=None, fm=None):
        id = id or self.neu({"saege": "saw", "puls": "pulse", "dreieck": "tri", "sinus": "sine"}[art])
        self.node(id, art)
        self.setze(id, "hz", hz)
        if art == "puls":
            self.setze(id, "pwm", pwm)
        if art == "sinus":
            self.setze(id, "fm", fm)
        self.setze(id, "sync", sync)
        return f"{id}.aus"

    def wt(self, tabelle, kopien, hz, verst=0, breite=0, pos=0, trig="note.trig", id=None, **frei):
        id = id or self.neu("wt")
        self.node(id, "wavetable", tabelle=tabelle, kopien=kopien, **frei)
        self.setze(id, "hz", hz)
        if trig:
            self.setze(id, "trig", trig)
        for p, v in (("verstimmung", verst), ("breite", breite), ("pos", pos)):
            if v:
                self.setze(id, p, v)
        return id

    def rauschen(self, id=None):
        id = id or self.neu("noise")
        self.node(id, "rauschen")
        return f"{id}.aus"

    def lfo(self, rate, form=0, id=None, **frei):
        id = id or self.neu("lfo")
        self.node(id, "lfo", form=form if form else None, **frei)
        self.setze(id, "rate", rate)
        return f"{id}.aus"

    def env(self, a, d, s, r, gate="note.gate", trig="note.trig", id=None):
        id = id or self.neu("env")
        self.node(id, "adsr", **{k: (v if not isinstance(v, str) else 0) for k, v in (("a", a), ("d", d), ("s", s), ("r", r))})
        self.setze(id, "gate", gate)
        if trig:
            self.setze(id, "trig", trig)
        for p, v in (("a", a), ("d", d), ("s", s), ("r", r)):
            if isinstance(v, str):
                self.edge(v, f"{id}.{p}")
        return f"{id}.aus"

    def ladder(self, x, cutoff, reso=0, id=None):
        id = id or self.neu("ladder")
        self.node(id, "ladder")
        self.setze(id, "x", x)
        self.setze(id, "cutoff", cutoff)
        self.setze(id, "reso", reso)
        return f"{id}.aus"

    def svf(self, x, cutoff, reso=0, pole=2, aus="tp", id=None):
        id = id or self.neu("svf")
        self.node(id, "svf", pole=4 if pole == 4 else None)
        self.setze(id, "x", x)
        self.setze(id, "cutoff", cutoff)
        self.setze(id, "reso", reso)
        return f"{id}.{aus}" if isinstance(aus, str) else id

    def saett(self, x, antrieb, id=None):
        id = id or self.neu("drive")
        self.node(id, "saett")
        self.setze(id, "x", x)
        self.setze(id, "antrieb", antrieb)
        return f"{id}.aus"

    def roehre(self, x, antrieb, id=None, **frei):
        id = id or self.neu("tube")
        self.node(id, "roehre", **frei)
        self.setze(id, "x", x)
        self.setze(id, "antrieb", antrieb)
        return f"{id}.aus"

    def krume(self, x, bits, rate=None, id=None):
        id = id or self.neu("crush")
        self.node(id, "krume", rate=rate)
        self.setze(id, "x", x)
        self.setze(id, "bits", bits)
        return f"{id}.aus"

    def glide(self, zeit, id="glide"):
        self.node(id, "glatt", zeit=zeit)
        self.edge("note.hz", f"{id}.x")
        self.edge("note.erste", f"{id}.setzen")
        return f"{id}.aus"

    def vca(self, x, env):
        return self.mul(x, env, id=self.neu("vca"))

    # ---- velocity (velocity_law.py)
    def _parts(self, parts):
        nodes, edges = parts
        for n in nodes:
            rest = {k: v for k, v in n.items() if k not in ("id", "art")}
            self.node(n["id"], n["art"], **rest)
        for a, b in edges:
            self.edge(a, b)

    def velocity_knob(self):
        """called once the recipe is built: the knob `Velocity` of the law takes the number after the last knob"""
        if "vlaw_gain" not in self.ids:
            return
        nr = max(self.regler, default=0) + 1
        node = velocity_law.knob_node(nr)
        self.node(node["id"], node["art"], **{k: v for k, v in node.items() if k not in ("id", "art")})
        self.regler[nr] = velocity_law.KNOB

    def velocity(self, sig, dark=None):
        """`sig` (a port or a ("m"/"s") signal) takes its level from the velocity by the knob `Velocity`, unity at 100 and at
        knob 0; `dark` (Hz): it also gets darker above this frequency when played softly"""
        if "vlaw_gain" not in self.ids:
            self._parts(velocity_law.gain_parts("note", velocity_law.TOP.get(self.name)))
        if dark and "vlaw_tilt" not in self.ids:
            self._parts(velocity_law.tilt_parts())

        def one(port):
            if dark:
                self.zaehler["vlaw_tone"] = n = self.zaehler.get("vlaw_tone", 0) + 1
                nodes, edges, port = velocity_law.tone_stage(n, port, dark)
                self._parts((nodes, edges))
            self.zaehler["vlaw_mul"] = n = self.zaehler.get("vlaw_mul", 0) + 1
            nodes, edges, port = velocity_law.gain_stage(n, port)
            self._parts((nodes, edges))
            return port

        if isinstance(sig, str):
            return one(sig)
        return (sig[0], *[one(port) for port in sig[1:]])


# ---- stereo signal helpers. A signal is ("m", port) or ("s", l, r).
def mono(x):
    return ("m", x)


def eingaenge(p, id, sig):
    if sig[0] == "m":
        p.setze(id, "x", sig[1])
    else:
        p.setze(id, "l", sig[1])
        p.setze(id, "r", sig[2])


def je_seite(p, sig, f):
    """apply a per-voice block f(port, side) to each side"""
    if sig[0] == "m":
        return ("m", f(sig[1], ""))
    return ("s", f(sig[1], "_l"), f(sig[2], "_r"))


def chorus(p, sig, modus=1, mix=1.0, id="chorus"):
    x = sig[1] if sig[0] == "m" else p.add(sig[1], sig[2], id="chorus_in")
    p.node(id, "chorus", modus=modus if modus != 1 else None)
    p.setze(id, "x", x)
    p.setze(id, "mix", mix)
    return ("s", f"{id}.l", f"{id}.r")


def summenpunkt(p, art, sig, id, **werte):
    ports = {k: v for k, v in werte.items() if isinstance(v, str)}
    fest = {k: v for k, v in werte.items() if not isinstance(v, str)}
    p.node(id, art, **fest)
    eingaenge(p, id, sig)
    for k, v in ports.items():
        p.edge(v, f"{id}.{k}")
    return ("s", f"{id}.l", f"{id}.r")


def hall(p, sig, mix, id="hall", **w):
    return summenpunkt(p, "hall", sig, id, mix=mix, **w)


def delay(p, sig, mix, id="delay", **w):
    return summenpunkt(p, "delay", sig, id, mix=mix, **w)


def phaser(p, sig, mix, id="phaser", **w):
    return summenpunkt(p, "phaser", sig, id, mix=mix, **w)


def komp(p, sig, id="komp", **w):
    return summenpunkt(p, "komp", sig, id, **w)


def limiter(p, sig, id="limiter", **w):
    return summenpunkt(p, "limiter", sig, id, **w)


def gate(p, sig, id="gate", **w):
    return summenpunkt(p, "gate", sig, id, **w)


def faltung(p, sig, mix, datei, id="faltung", **w):
    s = summenpunkt(p, "faltung", sig, id, mix=mix, **w)
    for k in p.knoten:
        if k["id"] == id:
            k["datei"] = datei
    return s


def hochpass(p, sig, hz, id="hp"):
    return je_seite(p, sig, lambda x, s: p.svf(x, hz, 0, aus="hp", id=f"{id}{s}"))


def tiefpass(p, sig, hz, id="lp", reso=0, pole=2):
    return je_seite(p, sig, lambda x, s: p.svf(x, hz, reso, pole=pole, aus="tp", id=f"{id}{s}"))


def ausgang(p, sig, pegel):
    """DC block at 15 Hz, then the level trim, then the output"""
    sig = hochpass(p, sig, 15, id="dcblock")
    p.node("aus", "ausgang")
    if sig[0] == "m":
        p.node("pegel", "mul", b=pegel)
        p.edge(sig[1], "pegel.a")
        p.edge("pegel.aus", "aus.x")
    else:
        p.node("pegel_l", "mul", b=pegel)
        p.node("pegel_r", "mul", b=pegel)
        p.edge(sig[1], "pegel_l.a")
        p.edge(sig[2], "pegel_r.a")
        p.edge("pegel_l.aus", "aus.l")
        p.edge("pegel_r.aus", "aus.r")


def filter_env_cutoff(p, basis, fenv, amt):
    """cutoff = basis * 2^(fenv * amt / 12): an envelope that moves the cutoff in semitones (Welsh's env amount)"""
    return p.tr(basis, st=p.mul(fenv, amt), id=p.neu("cut"))


def inverse_knob(p, nr, name, mn, mx, id):
    """a second regler on knob `nr` running the other way (mx..mn): lets a knob crossfade (as saite.json does)"""
    p.node(id, "regler", nr=nr, min=mx, max=mn)
    return f"{id}.aus"


def tiefe_mod(p, lfo, nr, name, tiefe_mitte, id):
    """amplitude modulation 1 - depth * (1 - lfo) / 2 with depth on knob `nr` (0 .. 2 * tiefe_mitte): the level swings
    between 1 and 1 - depth"""
    halb = p.knob(nr, name, 0, tiefe_mitte, id=f"{id}_halb")
    rest = inverse_knob(p, nr, name, 1 - tiefe_mitte, 1, id=f"{id}_rest")
    return p.add(p.mul(lfo, halb), rest, id=id)


# ======================================================================================================================
# The recipes. Each function builds one card; the docstring is the build note. Notes and the module that would make the
# patch exact go to the manifest (NOTIZ). Pitches: bass patches put their lowest layer on the played note, so the card's
# octave offsets are kept as intervals between the layers (Welsh writes them against a keyboard two octaves up).

REZEPTE = {}


def rezept(id, status, modul, notizen, probe, einsatz, energie, satz, upgrade=None):
    def deko(f):
        REZEPTE[id] = dict(bau=f, status=status, modul=modul, notizen=notizen, probe=probe, einsatz=einsatz,
                           energie=energie, satz=satz, upgrade=upgrade or [])
        return f
    return deko


MONO_BASS = {"art": "note", "noten": [40]}
MONO_LEAD = {"art": "note", "noten": [57]}
AKKORD = {"art": "akkord", "noten": [57, 61, 64, 69]}
AKKORD_TIEF = {"art": "akkord", "noten": [45, 49, 52, 57]}
DRUM = {"art": "note", "noten": [60]}
