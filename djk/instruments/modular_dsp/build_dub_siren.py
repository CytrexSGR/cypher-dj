#!/usr/bin/env python3
"""Builds the Dub Siren instrument `dub-siren`: the sound system box, from existing blocks, with its front panel.

One key or pad is one siren: held it sounds, released it falls in pitch and echoes out. The key sets the base pitch (knob Pitch moves it by two
octaves each way). Signal per voice: oscillator (square, saw, sine, morphed by Wave) whose pitch an `lfo` moves (Shape: triangle, rise, square,
random, fall; Sweep speeds the lfo up or down over the held note) -> low-pass -> drive. Behind the voices, once: a tempo echo built around a `delay`
block with its own feedback loop (high-pass, low-pass, saturator), so the feedback knob reaches the edge of self-oscillation without running away and
the time glides like tape when it is changed; then a spring tank (`feder`) whose wet signal is high-passed, so the lows stay mono.

Modes (knob Mode, latched): Siren; Zap (one dive from high to the base pitch, Rate is its speed); Horn (a brassy three-note stab with a pitch scoop,
the lfo only warbles it); Noise (a band of noise around the pitch, a crash that settles).

Run after changing the tables:  python3 build_dub_siren.py   (writes demos/ and paneele/, deterministic).
"""
from build_modulation import knob, main_aus, panel, regler, wahl_steuerung

NAME = "dub-siren"
NAMEN = {1: "Pitch", 2: "Rate", 3: "Depth", 4: "Shape", 5: "Time", 6: "Feedback", 7: "Cutoff", 8: "Spring",
         9: "Mode", 10: "Wave", 11: "Sweep", 12: "Fall", 13: "Release", 14: "Drive", 15: "Echo", 16: "Level"}
FORMS = ["Triangle", "Rise", "Square", "Random", "Fall"]   # lfo forms 1..5 in this order
TIMES = ["1/16", "1/8", "3/16", "1/4", "3/8", "1/2"]
BEATS = [0.25, 0.5, 0.75, 1.0, 1.5, 2.0]
MODES = ["Siren", "Zap", "Horn", "Noise"]
AUSGANG = 0.176   # output trim: the loudness rule (-21.4 LUFS on held C3 and C4), set from lautheit_tabelle
MODE_GAIN = (1.0, 2.5, 1.0, 2.0)   # siren, zap, horn, noise; more on the zap only drives it into the output clipper


class Bau:
    def __init__(self):
        self.kn, self.kt = [], []

    def n(self, id_, art, **w):
        self.kn.append({"id": id_, "art": art, **w})
        return id_

    def k(self, von, nach, verz=False):
        self.kt.append({"von": von, "nach": nach, **({"verzoegerung": 1} if verz else {})})

    def r(self, nr, id_, **w):
        self.kn.append(regler(nr, id_, **w))
        return f"{id_}.aus"

    def mul(self, id_, a, b):
        """a, b: 'node.port' or a number."""
        return self._zwei(id_, "mul", a, b)

    def add(self, id_, a, b, c=None):
        out = self._zwei(id_, "add", a, b)
        if c is not None:
            self._ein(id_, "c", c)
        return out

    def _ein(self, id_, port, v):
        if isinstance(v, str):
            self.k(v, f"{id_}.{port}")
        else:
            next(x for x in self.kn if x["id"] == id_)[port] = v

    def _zwei(self, id_, art, a, b):
        self.n(id_, art)
        self._ein(id_, "a", a)
        self._ein(id_, "b", b)
        return f"{id_}.aus"

    def trans(self, id_, hz, st):
        self.n(id_, "transponiere")
        self.k(hz, f"{id_}.hz")
        self._ein(id_, "st", st)
        return f"{id_}.aus"

    def adsr(self, id_, a, d, s, r):
        self.n(id_, "adsr", a=0.01, d=0.1, s=1.0, r=0.1)
        self.k("note.gate", f"{id_}.gate")
        self.k("note.trig", f"{id_}.trig")
        for port, v in (("a", a), ("d", d), ("s", s), ("r", r)):
            self._ein(id_, port, v)
        return f"{id_}.aus"


def baue():
    b = Bau()
    b.n("note", "note")
    pitch = b.r(1, "pitch", min=-24, max=24)
    rate = b.r(2, "rate", min=0.2, max=30, log=1, mitte=4)
    depth = b.r(3, "depth", min=0, max=36, mitte=10)
    shape = b.r(4, "shape", min=0.51, max=5.49, rastet=1)
    time = b.r(5, "time", min=0, max=1, vorgabe=0.4)
    feedback = b.r(6, "feedback", min=0, max=0.99, mitte=0.6)
    cutoff = b.r(7, "cutoff", min=200, max=16000, log=1, mitte=3500)
    spring = b.r(8, "spring", min=0, max=1, mitte=0.3, vorgabe=0.5)
    mode = b.r(9, "mode", min=0, max=1, rastet=1, vorgabe=0.0)
    wave = b.r(10, "wave", min=0, max=1, vorgabe=0.0)
    sweep = b.r(11, "sweep", min=-36, max=36)
    fall = b.r(12, "fall", min=0, max=36, mitte=12)
    release = b.r(13, "release", min=0.03, max=3, log=1, mitte=0.4)
    drive = b.r(14, "drive", min=0, max=24, mitte=8)
    drive_comp = b.r(14, "drive_comp", min=1, max=0.35, log=1, mitte=0.62)
    echo = b.r(15, "echo", min=0, max=1)
    level = b.r(16, "level", min=0, max=1, mitte=0.7)

    # the pitch: key + Pitch knob, then the lfo, whose rate the held note moves (Sweep), then the drop at release
    base = b.trans("base", "note.hz", pitch)
    b.adsr("sweepenv", 4.0, 0.001, 1.0, 10.0)
    sweep_st = b.mul("sweep_st", "sweepenv.aus", sweep)
    rate_eff = b.trans("rate_eff", rate, sweep_st)
    b.n("lfo", "lfo", form=3, takt=0, neustart=1)
    b.k(rate_eff, "lfo.rate")
    b.k("note.trig", "lfo.trig")
    b.k(shape, "lfo.form")
    mod_wheel = b.mul("wheel", "note.mod", 12)
    depth_eff = b.add("depth_eff", depth, mod_wheel)
    mod_st = b.mul("mod_st", "lfo.aus", depth_eff)
    b.adsr("fallenv", 0.0005, 0.001, 1.0, release)
    fall_m = b.add("fall_m", "fallenv.aus", -1)
    drop_st = b.mul("drop_st", fall_m, fall)
    siren_st = b.add("siren_st", mod_st, drop_st)
    siren_hz = b.trans("siren_hz", base, siren_st)
    # amplitude: 1 - (1 - env)^4, so the falling tone stays audible while it drops and still reaches zero
    b.adsr("env", 0.004, 0.001, 1.0, release)
    inv = b.add("inv", b.mul("env_neg", "env.aus", -1), 1)
    i2 = b.mul("inv2", inv, inv)
    i4 = b.mul("inv4", i2, i2)
    amp = b.add("amp", b.mul("inv4_neg", i4, -1), 1)
    # zap: a dive of 12..60 semitones into the base pitch, its length from Rate
    zt = b.r(2, "zap_t", min=0.7, max=0.04, log=1, mitte=0.17)
    zd = b.r(3, "zap_d", min=12, max=60, mitte=36)
    b.adsr("zapenv", 0.0005, zt, 0.0, zt)
    zap_st = b.add("zap_st", b.mul("zap_deep", "zapenv.aus", zd), b.mul("zap_wob", mod_st, 0.15), drop_st)
    zap_hz = b.trans("zap_hz", base, zap_st)
    zinv = b.add("zinv", b.mul("zap_neg", "zapenv.aus", -1), 1)
    zamp = b.add("zamp", b.mul("zinv_neg", b.mul("zinv2", zinv, zinv), -1), 1)
    # horn: a short scoop up into the note, a small warble from the lfo
    b.adsr("scoop", 0.07, 0.001, 1.0, 1.0)
    scoop_st = b.mul("scoop_st", b.add("scoop_m", "scoop.aus", -1), 3)
    horn_st = b.add("horn_st", scoop_st, b.mul("horn_vib", mod_st, 0.05), drop_st)
    horn_hz = b.trans("horn_hz", base, horn_st)

    # one oscillator set on the pitch of the mode
    b.n("hz", "wahl", n=4, blende=15)
    for i, q in enumerate((siren_hz, zap_hz, horn_hz, siren_hz)):
        b.k(q, f"hz.e{i + 1}")
    b.k(mode, "hz.wahl")
    b.n("sq", "puls")
    b.k("hz.aus", "sq.hz")
    b.n("saw", "saege")
    b.k("hz.aus", "saw.hz")
    b.n("sin", "sinus")
    b.k("hz.aus", "sin.hz")
    b.n("osc", "wahl", n=3, modus=1)
    b.k(b.mul("sq_g", "sq.aus", 0.62), "osc.e1")
    # inverted: the saw's fundamental is then in phase with square and sine, and no Wave position in between cancels it
    b.k(b.mul("saw_g", "saw.aus", -0.9), "osc.e2")
    b.k(b.mul("sin_g", "sin.aus", 0.95), "osc.e3")
    b.k(wave, "osc.wahl")
    # horn: two more saws a major third and a fifth above
    h_hz = ["h1", "h2"]
    for hid, st in zip(h_hz, (3.93, 7.04)):
        t = b.trans(f"{hid}_hz", "hz.aus", st)
        b.n(hid, "saege")
        b.k(t, f"{hid}.hz")
    horn_sum = b.add("horn_sum", "h1.aus", "h2.aus")
    horn_mix = b.mul("horn_mix", b.add("horn_all", "osc.aus", b.mul("horn_extra", horn_sum, 0.55)), 0.6)
    # noise: a resonant band two octaves above the note, a crash that settles to a hiss while held
    noise_st = b.add("noise_st", mod_st, drop_st, 24)
    noise_hz = b.trans("noise_hz", base, noise_st)
    b.n("noise", "rauschen")
    b.n("nbp", "svf", reso=0.62)
    b.k("noise.aus", "nbp.x")
    b.k(noise_hz, "nbp.cutoff")
    noise_sig = b.add("noise_sig", b.mul("nbp_g", "nbp.bp", 1.3), b.mul("noise_tone", "osc.aus", 0.3))
    b.adsr("nenv", 0.001, 1.2, 0.3, release)

    b.n("voice_w", "wahl", n=4, blende=15)
    for i, q in enumerate((b.mul("v_siren", "osc.aus", amp), b.mul("v_zap", "osc.aus", zamp),
                           b.mul("v_horn", horn_mix, amp), b.mul("v_noise", noise_sig, "nenv.aus"))):
        b.k(q, f"voice_w.e{i + 1}")
    b.k(mode, "voice_w.wahl")

    # tone and drive
    b.n("lp", "svf", reso=0.22)
    b.k("voice_w.aus", "lp.x")
    b.k(cutoff, "lp.cutoff")
    b.n("drv", "saett")
    b.k("lp.tp", "drv.x")
    b.k(drive, "drv.antrieb")
    vel_g = b.add("vel_g", b.mul("vel_s", "note.vel", 0.4), 0.6)
    # zap and noise are short or thin: their own gain keeps a tap as loud as the held siren
    b.n("mg", "wahl", n=4, blende=15)
    for i, gain in enumerate(MODE_GAIN):
        b.n(f"mgk{i}", "konst", wert=gain)
        b.k(f"mgk{i}.aus", f"mg.e{i + 1}")
    b.k(mode, "mg.wahl")
    voice = b.mul("voice", b.mul("voice_m", b.mul("voice_v", b.mul("voice_c", "drv.aus", drive_comp), vel_g), level), "mg.aus")

    # the echo: delay (times in beats, glides like tape) in an own loop with high-pass, low-pass and saturator
    b.n("tw", "wahl", n=6, blende=5)
    for i, beats in enumerate(BEATS):
        b.n(f"beat{i}", "konst", wert=beats)
        b.k(f"beat{i}.aus", f"tw.e{i + 1}")
    b.k(time, "tw.wahl")
    b.n("esum", "add")
    b.k(b.mul("send", voice, echo), "esum.a")
    b.n("dly", "delay", fb=0.0, mix=1.0, max=3000, daempf=0, glatt=130, zeit_beats=1)
    b.k("esum.aus", "dly.l")
    b.k("esum.aus", "dly.r")
    b.k("tw.aus", "dly.zeit")
    wet = b.add("wet", "dly.l", b.mul("esum_neg", "esum.aus", -1))
    b.n("ehp", "svf", cutoff=180, reso=0.0)
    b.k(wet, "ehp.x")
    b.n("elp", "svf", cutoff=3400, reso=0.0)
    b.k("ehp.hp", "elp.x")
    b.n("esat", "saett")
    b.k("elp.tp", "esat.x")
    b.k(b.mul("efb", "esat.aus", feedback), "esum.b", verz=True)

    # spring behind it: wet part only (the block's input subtracted), high-passed so the low end stays mono
    dry = b.add("dry", voice, "esat.aus")
    b.n("spr", "feder", mix=1.0, decay=2.4, spannung=0.55, hoch=4200, tief=220, nass=2.4, federn=2)
    b.k(dry, "spr.l")
    b.k(dry, "spr.r")
    dry_neg = b.mul("dry_neg", dry, -1)
    for s in ("l", "r"):
        sw = b.add(f"sw{s}", f"spr.{s}", dry_neg)
        b.n(f"shp{s}", "svf", cutoff=180, reso=0.0)
        b.k(sw, f"shp{s}.x")
        summe = b.add(f"sum{s}", dry, b.mul(f"spg{s}", f"shp{s}.hp", spring))
        b.n(f"clip{s}", "saett")
        b.k(summe, f"clip{s}.x")
        b.mul(f"out{s}", f"clip{s}.aus", AUSGANG)
    b.n("aus", "ausgang")
    b.k("outl.aus", "aus.l")
    b.k("outr.aus", "aus.r")

    p = panel(NAME, "Dub Siren", [["siren", "echo"], ["box"]], [
        {"id": "siren", "title": "SIREN", "cols": 6, "controls": [   # the option rows get the columns they need to stay on one line
            knob("pitch", "Pitch", 1, "raw", unit="st"),
            knob("rate", "Rate", 2, "hz"),
            knob("depth", "Depth", 3, "raw", unit="st"),
            wahl_steuerung("shape", "Shape", 4, FORMS, default=2, span=3)]},   # a selector's default is the option index
        {"id": "echo", "title": "ECHO", "cols": 6, "controls": [
            wahl_steuerung("time", "Time", 5, TIMES, default=2, span=3),
            knob("feedback", "Feedback", 6, "percent"),
            knob("cutoff", "Cutoff", 7, "hz"),
            knob("spring", "Spring", 8, "percent", default=0.5)]},
        {"id": "box", "title": "BOX", "cols": 7, "controls": [
            wahl_steuerung("mode", "Mode", 9, MODES, default=0, span=7),
            knob("wave", "Wave", 10, "raw", einheitlos=True, default=0.0),
            knob("sweep", "Sweep", 11, "raw", unit="st"),
            knob("fall", "Fall", 12, "raw", unit="st"),
            knob("release", "Release", 13, "raw", unit="s"),
            knob("drive", "Drive", 14, "db"),
            knob("echo_send", "Echo", 15, "percent"),
            knob("level", "Level", 16, "percent")]},
    ])
    p["akzent"] = "orange"
    g = {"format": "baukasten/2", "name": NAME, "stimmen": 1, "regler_namen": {str(k): v for k, v in NAMEN.items()},
         "knoten": b.kn, "kanten": b.kt}
    return g, p


def main():
    main_aus({NAME: baue})


if __name__ == "__main__":
    main()
