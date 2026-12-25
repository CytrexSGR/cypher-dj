#!/usr/bin/env python3
"""Builds the device `ping`: a struck voice with a low-pass gate, for wooden, glassy and bleeping sequences and tuned percussion.

    python3 build_ping.py        # writes demos/ping.json and paneele/ping.json (deterministic)

Signal path, 4 voices, latency 0:

  note -> pitch (Pitch in whole semitones, Knock = a short fall from above, Drift, mod wheel vibrato)
  modulator sine at pitch x Ratio (+ Detune) -> linear FM of the carrier sine; the Index has its own fast envelope (Index decay)
  carrier -> wavefolder (`falter`, from plain to sine fold with Fold) + a clean sine at the pitch (Body) + a short noise burst (Click)
  -> low-pass gate (`lpg`, the vactrol model, mode Both): a short strike pulse (Strike) lights it, the vactrol closes it, so that
     brightness and loudness fall together. Open holds it up while the key is down.
  -> low-pass (Tone, follows the pitch a little) -> 25 Hz high-pass -> velocity
  sum of the voices -> Space: a send into a tempo ping-pong echo and a small room (both high-passed, at 0 nothing is added)
  -> ceiling: a fast limiter (`kennlinie`) and a clamp (`klemme`); below -3.4 dBFS the sound passes unchanged

Every strike starts both sines at phase 0, so with Drift at 0 every hit is the same. Drift adds a new random value per hit (index,
fold, decay) and a slow wander of the pitch per voice.
"""
import math

import ausbau as A
from build_modulation import knob, main_aus

NAME = "ping"
STIMMEN = 4

# modulator ratios: harmonic ones for wood and reed, the odd ones for glass, bell and metal
RATIOS = [0.5, 1.0, 1.41, 2.0, 2.76, 3.5, 5.4, 7.1]
RATIO_NAMEN = ["0.5", "1", "1.41", "2", "2.76", "3.5", "5.4", "7.1"]
ZEITEN = [("1/8", 0.5), ("3/16", 0.75), ("1/4", 1.0), ("3/8", 1.5)]

PEGEL = 0.26          # output trim, measured, never a knob default
INDEX_MAX = 7.0       # FM index at Index 100 %
FOLD_DB = 24.0        # fold drive at Fold 100 %
ABKLING_JE_S = 2.8    # `abkling` of the gate per second of the Decay knob: Decay is then the time until a full strike is 50 dB down
DECKE = 0.68          # ceiling of the output in full scale, -3.35 dBFS; bit for bit below it
# the studio's velocity law (same constants as the other instruments): gain v*(P + v*(Q + v*R)), 1.0 at velocity 100
VP, VQ, VR = 0.101630017, 2.6932, -1.5359

# ---- knobs: (nr, key, name, min, max, log, centre or None, start value in knob units, latched) ----------------------------------
K = [
    (1, "tone", "Tone", 250, 18000, 1, 3500, 3500, 0),
    (2, "index", "Index", 0, 1, 0, None, 0.35, 0),
    (3, "fold", "Fold", 0, 1, 0, None, 0.15, 0),
    (4, "decay", "Decay", 0.04, 3.5, 1, 0.45, 0.45, 0),
    (5, "open", "Open", 0, 1, 0, None, 0, 0),
    (6, "body", "Body", 0, 1, 0, None, 0.3, 0),
    (7, "drift", "Drift", 0, 1, 0, None, 0.2, 0),
    (8, "space", "Space", 0, 1, 0, None, 0.15, 0),
    (9, "ratio", "Ratio", 0, len(RATIOS) - 1, 0, None, 3, 1),
    (10, "detune", "Detune", 0, 60, 0, None, 4, 0),
    (11, "idec", "Index decay", 0.005, 1.5, 1, 0.08, 0.08, 0),
    (12, "strike", "Strike", 2, 80, 1, 10, 10, 0),
    (13, "click", "Click", 0, 1, 0, None, 0.15, 0),
    (14, "knock", "Knock", 0, 36, 0, None, 0, 0),
    (15, "pitch", "Pitch", -24, 24, 0, None, 0, 0),
    (16, "vel", "Velocity", 0, 1, 0, None, 1, 0),
    (17, "etime", "Echo time", 0, len(ZEITEN) - 1, 0, None, 1, 0),
    (18, "fb", "Feedback", 0, 0.85, 0, None, 0.4, 0),
    (19, "level", "Level", -12, 12, 0, None, 0, 0),
]
KK = {k[1]: k for k in K}
AUSWAHL = {"ratio": RATIO_NAMEN, "etime": [n for n, _ in ZEITEN]}


def stellung(k):
    """Knob position 0..1 of the start value (inverse of the `regler` mapping, the centre value at 0.5)."""
    _, key, _, lo, hi, log, mitte, wert, _ = k
    if key in AUSWAHL:
        return round(wert / (hi - lo), 6)
    m = mitte if mitte is not None else (math.sqrt(lo * hi) if log else (lo + hi) / 2)
    if wert == m:
        return 0.5
    von, bis, off = (lo, m, 0.0) if wert < m else (m, hi, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + 0.5 * t, 6)


def regler_knoten():
    out = []
    for k in K:
        nr, key, _, lo, hi, log, mitte, _, rastet = k
        n = {"id": f"k_{key}", "art": "regler", "nr": nr, "min": lo, "max": hi, "vorgabe": stellung(k)}
        if log:
            n["log"] = 1
        if mitte is not None:
            n["mitte"] = mitte
        if rastet:
            n["rastet"] = 1
        out.append(n)
    return out


def graph():
    g = {"format": "baukasten/2", "name": NAME, "stimmen": STIMMEN, "regler_namen": {str(k[0]): k[2] for k in K},
         "knoten": [{"id": "note", "art": "note"}, *regler_knoten(), {"id": "aus", "art": "ausgang"}], "kanten": []}
    kn = lambda i, art, **w: A.knoten(g, i, art, **w)
    kante = lambda von, nach: A.kante(g, von, nach)
    mul = lambda i, a, b: A.mul(g, i, a, b)
    add = lambda i, *q: A.add(g, i, *q)

    def wahl(i, werte, ein):
        kn(i, "wahl", n=len(werte), norm=0, blende=0, **{f"e{j + 1}": w for j, w in enumerate(werte)})
        kante(ein, f"{i}.wahl")
        return f"{i}.aus"

    def huelle(i, form, fallen):
        """A one-shot from the strike: up in 0.1 ms, down in `fallen` seconds (a number or a port)."""
        kn(i, "funktion", steigen=0.0001, form=form, **({} if isinstance(fallen, str) else {"fallen": fallen}))
        kante("note.trig", f"{i}.trig")
        if isinstance(fallen, str):
            kante(fallen, f"{i}.fallen")
        return f"{i}.aus"

    def zufall(i):
        """A new value -1..1 at every strike."""
        kn(i, "sh")
        kante("note.trig", f"{i}.trig")
        return f"{i}.aus"

    # ---- per hit and slow: what Drift scales ----
    kn("wander", "drift", rate=0.45, fest=0.4, saat=7)
    w_hit = mul("w_hit", zufall("sh_hit"), "k_drift.aus")

    # ---- velocity: strike height (brightness and length), FM index, and the level law ----
    kn("vel_minus", "add", b=-1.0)
    kante("note.vel", "vel_minus.a")
    vab = mul("vel_ab", "vel_minus.aus", "k_vel.aus")               # (v - 1) * Velocity: 0 at full velocity or with the knob at 0
    hoehe = add("hoehe", 1.0, mul("hoehe_t", vab, 0.8))             # strike height 0.2..1
    idx_vel = add("idx_vel", 1.0, mul("idx_vel_t", vab, 0.7))
    kn("vlaw_a", "mul", b=VR)
    kn("vlaw_b", "add", b=VQ)
    kn("vlaw_c", "mul")
    kn("vlaw_d", "add", b=VP)
    kn("vlaw_raw", "mul")
    kn("vlaw_m1", "add", b=-1.0)
    for von, nach in [("note.vel", "vlaw_a.a"), ("vlaw_a.aus", "vlaw_b.a"), ("note.vel", "vlaw_c.a"), ("vlaw_b.aus", "vlaw_c.b"),
                      ("vlaw_c.aus", "vlaw_d.a"), ("note.vel", "vlaw_raw.a"), ("vlaw_d.aus", "vlaw_raw.b"), ("vlaw_raw.aus", "vlaw_m1.a")]:
        kante(von, nach)
    kn("vgain", "glatt", zeit=0.0005)
    kante(add("vgain_roh", 1.0, mul("vgain_t", "vlaw_m1.aus", "k_vel.aus")), "vgain.x")
    kante("note.erste", "vgain.setzen")

    # ---- pitch ----
    kn("pitch_q", "krume", bits=6.0, rate=192000.0)                 # whole semitones over -32..32
    kante(mul("pitch_klein", "k_pitch.aus", 0.03125), "pitch_q.x")
    pitch_st = mul("pitch_st", "pitch_q.aus", 32.0)
    knock_env = huelle("env_knock", -0.9, 0.06)
    knock_st = mul("knock_st", knock_env, "k_knock.aus")
    drift_st = mul("drift_st", mul("drift_t", "wander.aus", "k_drift.aus"), 0.14)     # up to 14 cents
    kn("ton", "transponiere", cent=0.0)
    kante("note.hz", "ton.hz")
    kante(add("ton_st", pitch_st, knock_st, drift_st), "ton.st")
    A.modrad(g, "ton.cent", "cent")
    ton = "ton.aus"

    # ---- two sines in FM ----
    ratio_fest = "ratio_sh.aus"
    kn("ratio_sh", "sh")
    kante("k_ratio.aus", "ratio_sh.x")
    kante("note.trig", "ratio_sh.trig")
    ratio = wahl("ratio", RATIOS, ratio_fest)
    kn("mhz", "transponiere")
    kante(mul("mhz_roh", ton, ratio), "mhz.hz")
    kante("k_detune.aus", "mhz.cent")
    kn("mod", "sinus")
    kante("mhz.aus", "mod.hz")
    kante("note.trig", "mod.sync")
    ienv = huelle("env_index", -0.6, "k_idec.aus")
    index = mul("index_q", "k_index.aus", "k_index.aus")
    index = mul("index_max", index, INDEX_MAX)
    index = mul("index_env", index, add("ienv_b", 0.12, mul("ienv_t", ienv, 0.88)))
    index = mul("index_vel", index, idx_vel)
    index = mul("index_drift", index, add("idrift", 1.0, mul("idrift_t", w_hit, 0.35)))
    kn("car", "sinus")
    kante(ton, "car.hz")
    kante(mul("fm_hz", mul("fm_dev", "mod.aus", index), "mhz.aus"), "car.fm")
    kante("note.trig", "car.sync")

    # ---- folder ----
    kn("fold", "falter", ueber=0.0)
    kante("car.aus", "fold.x")
    tiefe = mul("fold_db", "k_fold.aus", FOLD_DB)
    tiefe = mul("fold_env", tiefe, add("fenv_b", 0.55, mul("fenv_t", ienv, 0.45)))
    kante(add("fold_drive", tiefe, mul("fold_dr", mul("fold_dr_t", w_hit, "k_fold.aus"), 4.0)), "fold.antrieb")
    kante("k_fold.aus", "fold.form")
    kante(mul("fold_sym", "k_fold.aus", 0.3), "fold.symmetrie")

    # ---- body and click ----
    kn("body", "sinus")
    kante(ton, "body.hz")
    kante("note.trig", "body.sync")
    koerper = mul("body_lv", "body.aus", mul("body_k", "k_body.aus", 1.4))
    kn("noise", "rauschen")
    klick = mul("click_lv", mul("click_n", "noise.aus", huelle("env_click", -0.6, 0.006)), mul("click_k", "k_click.aus", 0.9))
    # as Body comes in, the folded tone steps back, so that the level stays
    anteil = add("anteil", 1.0, mul("anteil_t", "k_body.aus", -0.45))
    summe = add("misch", mul("fold_lv", "fold.aus", anteil), koerper, klick)

    # ---- the gate ----
    kn("env_strike", "funktion", steigen=0.0001, form=0.6)
    kante("note.trig", "env_strike.trig")
    kante(mul("strike_s", "k_strike.aus", 0.001), "env_strike.fallen")
    kn("gate", "lpg", modus=1.0)
    kante(summe, "gate.x")
    kante(mul("cv", "env_strike.aus", hoehe), "gate.cv")
    kante(mul("open_v", mul("open_g", "note.gate", "k_open.aus"), 0.45), "gate.versatz")
    laenge = mul("abkling_s", "k_decay.aus", ABKLING_JE_S)
    kante(mul("abkling", laenge, add("adrift", 1.0, mul("adrift_t", w_hit, 0.3))), "gate.abkling")

    kn("tone", "svf", reso=0.08)
    kante("gate.aus", "tone.x")
    kante(add("tone_hz", "k_tone.aus", mul("tone_key", ton, 1.5)), "tone.cutoff")
    kn("dc", "svf", cutoff=25.0, reso=0.0)
    kante("tone.tp", "dc.x")
    stimme = mul("vca", "dc.hp", "vgain.aus")
    trocken = mul("trocken", stimme, PEGEL)

    # ---- space: echo and room, both fed by the send ----
    kn("send_hp", "svf", cutoff=220.0, reso=0.0)
    kante(mul("send", trocken, "k_space.aus"), "send_hp.x")
    kn("send_hp2", "svf", cutoff=220.0, reso=0.0)
    kante("send_hp.hp", "send_hp2.x")
    zeit = wahl("ezeit", [b for _, b in ZEITEN], "k_etime.aus")
    kn("echo", "delay", zeit_beats=1, mix=1.0, pingpong=1, max=4000, tief=300.0, daempf=3800.0, glatt=60.0)
    kante("send_hp2.hp", "echo.x")
    kante(zeit, "echo.zeit")
    kante("k_fb.aus", "echo.fb")
    echo_m = mul("echo_m", add("echo_add", "echo.l", "echo.r"), 0.5)
    kn("room", "fdn", mix=1.0, decay=1.5, groesse=0.6, hoch=5200.0, tief=0.7, mod=0.25, pre=14.0, max_groesse=1.0)
    kante(mul("room_in", add("room_q", "send_hp2.hp", echo_m), 0.6), "room.x")

    # ---- level and ceiling ----
    kn("laut", "transponiere", hz=1.0)
    kante(mul("laut_st", "k_level.aus", 1.99315686), "laut.st")
    kn("decke", "kennlinie", funktion=1.0, schwelle=-5.0, knie=1.0, attack=0.1, release=80.0, daempf_max=24.0, gain_max=0.0)
    for s in ("l", "r"):
        kante(mul(f"pegel_{s}", add(f"end_{s}", trocken, f"echo.{s}", f"room.{s}"), "laut.aus"), f"decke.{s}")
        # the limiter needs a few samples; what gets through at the very start of a full chord is clamped. The tap `roh` is the
        # plain clamp of the current sample: `aus` blends the input back in for the first 10 ms of a fresh device.
        kn(f"deckel_{s}", "klemme", mix=1.0, os=1.0, pegel_ein=1.0, knie=DECKE, gain=1.0, anpass=0.0)
        kante(f"decke.{s}", f"deckel_{s}.x")
        kante(f"deckel_{s}.roh", f"aus.{s}")
    return g


def panel():
    def k(key, fmt, label=None, **w):
        kk = KK[key]
        return knob(key, label or kk[2], kk[0], fmt, default=stellung(kk), **w)

    def wk(key, **w):
        return k(key, "raw", einheitlos=True, steps=len(AUSWAHL[key]), display="select", scale={"labels": AUSWAHL[key]}, **w)

    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": NAME}, "title": "Cypher Ping", "akzent": "blau",
            # the controllers take the boxes in reading order: the first eight encoders are Tone, Index, Fold, Decay, Open, Body, Drift, Space
            "layout": {"rows": [["voicesec", "gatesec", "livesec"], ["fmsec", "strikesec", "tunesec", "echosec"]]},
            "sections": [
                {"id": "voicesec", "title": "VOICE", "cols": 3, "controls": [k("tone", "hz"), k("index", "percent"), k("fold", "percent")]},
                {"id": "gatesec", "title": "GATE", "cols": 2, "controls": [k("decay", "raw", unit="s"), k("open", "percent")]},
                {"id": "livesec", "title": "BODY + SPACE", "cols": 3, "controls": [k("body", "percent"), k("drift", "percent"), k("space", "percent")]},
                {"id": "fmsec", "title": "FM", "cols": 3, "controls": [wk("ratio"), k("detune", "raw", unit="ct"), k("idec", "raw", unit="s")]},
                {"id": "strikesec", "title": "STRIKE", "cols": 3, "controls": [k("strike", "ms"), k("click", "percent"), k("knock", "raw", unit="st")]},
                {"id": "tunesec", "title": "TUNE + LEVEL", "cols": 3, "controls": [
                    k("pitch", "raw", unit="st", steps=49, readout="st_int"), k("vel", "percent"), k("level", "db")]},
                {"id": "echosec", "title": "ECHO", "cols": 2, "controls": [wk("etime"), k("fb", "percent")]},
            ]}


def bauen():
    return graph(), panel()


if __name__ == "__main__":
    main_aus({NAME: bauen})
