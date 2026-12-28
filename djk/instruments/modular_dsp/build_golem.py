#!/usr/bin/env python3
"""Builds the Baukasten instrument `synth-golem` ("Golem", the physical / modal flagship): graph (demos/) and front panel (paneele/).

    python3 build_golem.py            # writes demos/synth-golem.json and paneele/synth-golem.json
    python3 build_golem.py --tabelle  # prints the knob map as a Markdown table (for the device document)

Golem is a resonator instrument: an EXCITER (what sets the object vibrating) and an OBJECT (what vibrates), plus a coupled body.
  Object  (selector, 8): plucked string with a guitar body, plucked string with a harp body (both `saite`, the waveguide), bar, marimba
          bar, tuned bell, glass (bowl), membrane, plate (the `resonator` bank, 32 modes, mode sets from published physics; the bell
          is set 7, the tuned bell with levels). One `wahl` picks the object; the objects that are not picked are not computed
          (exclusive branches, see src/zweige.rs).
  Exciter (selector, 3): strike (a mallet on the modal objects, a pick on the strings), bow (a band-limited saw at the pitch plus
          rosin noise, pressure envelope), breath (noise through a pitch-tracked band-pass, turbulence share). Bow and breath are
          continuous energy: they go into the audio input of the object and keep it sounding while the key is held.
          The pick is built in the graph: the key trigger goes through a band-pass at 0.35 f0 (a 1/f slope above it: the force of a
          pluck becomes a displacement, so the fundamental is not thin) and a low-pass at the pick hardness, and the result drives the
          string through its pick-position comb. Noise is a short burst on every strike (pick or mallet noise), rosin on the bow,
          turbulence in the breath.
  Body    (coupling): the string objects have their wooden body (the `koerper` resonances of `saite`, Body Mix); every object also
          drives a second resonator bank (Coupling) that sits at the pitch plus Body Tune and Detune. Body Inharm 0 makes that bank
          harmonic (a sympathetic string that cannot sound out of tune), 1 is the plate (a shimmering inharmonic body).
The graph: note -> exciter -> object -> + body -> ladder -> amp (volume, velocity, envelope) -> 12 Hz DC high-pass -> split at 150 Hz
(mono below) -> chorus on the high part -> fast peak control (kennlinie) -> limiter -> out. 12 voices.

The knob table K below is the one place that names the knobs: the knob number is the position in K; the presets
(build_golem_presets.py) refer to knobs by id.
"""
import json
import math
import pathlib
import sys

import ausbau as A

NAME = "synth-golem"
TITEL = "Golem"
STIMMEN = 12
HIER = pathlib.Path(__file__).resolve().parent

OPTIONEN = {
    "obj": ["String", "Harp", "Bar", "Marimba", "Bell", "Glass", "Membrane", "Plate"],
    "exc": ["Strike", "Bow", "Breath"],
}

# the Volume knob follows a squared curve (gain = VOL_K x vol^2, see OUT_GAIN) so that its default sits low in the travel and the
# short struck sounds, which need up to 14 dB more gain than a sustained one for the same loudness, still have room above them
VOL_VORGABE = 0.2

# (id, name, min, max, log, default, format, unit)
K_ROHE = [
    # object
    ("obj", "Object", 0, 7, 0, 2, "raw", "mode"),
    ("size", "Size", -1, 1, 0, 0, "raw", ""),
    ("inh", "Inharmonicity", 0, 2, 0, 1, "raw", "x"),
    # exciter
    ("exc", "Exciter", 0, 2, 0, 0, "raw", "mode"),
    ("hard", "Hardness", 0, 1, 0, 0.5, "percent", None),
    ("pos", "Position", 0, 1, 0, 0.3, "percent", None),
    ("vsens", "Vel Sens", 0, 1, 0, 0.7, "percent", None),
    ("noise", "Noise", 0, 1, 0, 0.2, "percent", None),
    # resonance
    ("decay", "Decay", 0, 1, 0, 0.75, "percent", None),
    ("damp", "Damping", 0, 1, 0, 0.4, "percent", None),
    # body: wooden body of the strings and a coupled second bank
    ("c_mix", "Body Mix", 0, 1, 0, 0.5, "percent", None),
    ("c_amt", "Coupling", 0, 1, 0, 0.5, "percent", None),
    ("c_tune", "Body Tune", -24, 24, 0, 0, "raw", "st"),
    ("c_fine", "Body Detune", -50, 50, 0, 0, "raw", "ct"),
    ("c_mat", "Body Decay", 0, 1, 0, 0.4, "percent", None),
    ("c_inh", "Body Inharm", 0, 1, 0, 1, "percent", None),
    # pitch
    ("coarse", "Coarse", -24, 24, 0, 0, "raw", "st"),
    ("fine", "Fine", -100, 100, 0, 0, "raw", "ct"),
    ("vib", "Vibrato", 0, 100, 0, 0, "raw", "ct"),
    # envelope
    ("a", "Attack", 0.001, 2, 1, 0.002, "raw", "s"),
    ("r", "Release", 0.02, 8, 1, 0.6, "raw", "s"),
    # filter
    ("cut", "Cutoff", 100, 20000, 1, 16000, "hz", None),
    ("reso", "Resonance", 0, 1, 0, 0, "percent", None),
    # stereo + output
    ("width", "Width", 0, 1, 0, 0.5, "percent", None),
    ("chorus", "Chorus", 0, 1, 0, 0.15, "percent", None),
    ("vol", "Volume", 0, 1, 0, VOL_VORGABE, "percent", None),
]
K = [(i + 1, *k) for i, k in enumerate(K_ROHE)]       # (nr, id, name, min, max, log, default, format, unit)
KK = {k[1]: k for k in K}
assert len(K) <= 64 and len(KK) == len(K), len(K)

# fixed gain of the voice sum (set by the loudness rule, lautheit.json: chord at velocity 127 at -3 dBFS, phrase at -21.4 LUFS):
# amp gain = OUT_GAIN x VOL_K x vol^2. At the Volume default (0.2) that is OUT_GAIN x 0.5, the level of the first linear Volume at 0.5.
OUT_GAIN = 0.381
VOL_K = 0.5 / VOL_VORGABE ** 2
# level of every object at the knob defaults, measured (tools/golem_pegel.py in the work folder): the trim brings each one to the same
# loudness so the selector does not jump. Order as OPTIONEN["obj"].
OBJ_DB = [0.0, 0.0, -8.7, -11.0, -12.3, -11.8, -8.9, -11.5]      # strike trim per object, dB (modal objects)
PICK_DB = [40.3, 40.3]                                              # pick level into the two strings, dB
NOISE_DB = [16.1]   # noise burst added to the output at Noise 1, dB
BODY_IN = 28.0
XB_DB = [-44.4, -47.5, 25.2, 23.8, 25.1, 24.8, 36.1, 28.0]      # bow gain into each object, dB
XR_DB = [-22.4, -22.8, 48.5, 47.8, 48.8, 48.3, 53.5, 53.4]      # breath gain into each object, dB
SAETZE = [0, 1, 7, 3, 5, 6]     # mode set of Bar, Marimba, Bell, Glass, Membrane, Plate (see src/resonator.rs)
MODEN = 32
MODEN_BODY = 24
PICK_LOW = 0.35     # the pick's band-pass corner, in f0: below it the force is not integrated
PICK_HELL_MIN = 1.5  # the pick's low-pass at Hardness 0 and 1, in f0
PICK_HELL_MAX = 40.0
# fast peak control before the limiter (a `kennlinie`): transparent below SCHWELLE - KNIE/2, a gentle ratio above it. A struck sound has its
# energy in the body and its peak in the first milliseconds; without this the peak of the chord or of the pick sets the level and a
# short sound cannot reach the loudness target. It acts on the sum (the chord), the limiter behind it only catches what is left.
PK_FUNKTION = 0.8      # slope above the threshold 1 - 0.8 = 1:5
PK_SCHWELLE = -6.0     # dBFS
PK_KNIE = 6.0          # dB
PK_ATTACK = 4.0        # ms (a shorter one makes the detector follow the waves of a low note and distorts it; the limiter behind catches the first spike)
PK_RELEASE = 30.0      # ms
PK_DAEMPF = 30.0       # dB, largest reduction
LIM_DB = -3.2
LIM_MS = 2.0
LIM_REL = 60.0
DC_HZ = 12
SPLIT_HZ = 150
VIB_HZ = 5.2


def vorgabe(k):
    _, _, _, lo, hi, log, d, *_ = k
    if k[1] in OPTIONEN:
        return d / (len(OPTIONEN[k[1]]) - 1)
    return (math.log(d / lo) / math.log(hi / lo)) if log else (d - lo) / (hi - lo)


def graph():
    knoten, kanten = [], []

    def n(id, art, **w):
        knoten.append({"id": id, "art": art, **w})
        return id

    def e(a, b):
        kanten.append({"von": a, "nach": b})

    def mul(id, a, b=None):
        extra = {pin: q for pin, q in (("a", a), ("b", b)) if isinstance(q, (int, float))}
        n(id, "mul", **extra)
        for pin, q in (("a", a), ("b", b)):
            if isinstance(q, str):
                e(q, f"{id}.{pin}")
        return f"{id}.aus"

    def add(id, *q):
        extra = {pin: v for pin, v in zip("abcd", q) if isinstance(v, (int, float))}
        n(id, "add", **extra)
        for pin, v in zip("abcd", q):
            if isinstance(v, str):
                e(v, f"{id}.{pin}")
        return f"{id}.aus"

    def wahl(id, eingaenge, port, blende=0):
        n(id, "wahl", n=len(eingaenge), blende=blende)
        for i, q in enumerate(eingaenge):
            e(q, f"{id}.e{i + 1}")
        e(port, f"{id}.wahl")
        return f"{id}.aus"

    n("note", "note")
    for nr, kid, name, lo, hi, log, d, _, _ in K:
        w = dict(id=kid, art="regler", nr=nr, min=lo, max=hi)
        if kid in OPTIONEN:
            w["min"], w["max"] = 0, 1
        if log:
            w["log"] = 1
        v = round(vorgabe(KK[kid]), 6)
        if v != 0.5:
            w["vorgabe"] = v
        knoten.append(w)
    k = lambda kid: f"{kid}.aus"
    n("null", "konst", wert=0.0)

    # --- pitch: coarse in semitones, fine and vibrato in cents (the mod wheel joins the cent port)
    n("lfo", "lfo", rate=VIB_HZ)
    n("pit", "transponiere"); e("note.hz", "pit.hz"); e(k("coarse"), "pit.st")
    e(add("pit_ct", k("fine"), mul("vib_ct", "lfo.aus", k("vib"))), "pit.cent")

    # --- velocity: (1 - Vel Sens) + Vel Sens x velocity
    vel = add("vel_g", 1.0, mul("vel_neg", k("vsens"), -1.0), mul("vel_k", "note.vel", k("vsens")))

    # --- envelopes: amp (sustains while the key is held, Release damps) and the bow / breath pressure (rises with Attack)
    n("env", "adsr", a=0.002, d=0.1, s=1.0, r=0.8); e("note.gate", "env.gate"); e("note.trig", "env.trig"); e(k("a"), "env.a"); e(k("r"), "env.r")
    n("xenv", "adsr", a=0.1, d=0.05, s=1.0, r=0.5); e("note.gate", "xenv.gate"); e("note.trig", "xenv.trig"); e(k("a"), "xenv.a"); e(k("r"), "xenv.r")
    xamp = mul("xamp", "xenv.aus", mul("xpres", 0.6, vel))

    # --- brightness of the exciter: Hardness, harder with velocity (Vel Sens), softer with a bigger object
    hell = add("hell", k("hard"), mul("hell_v", add("hell_vm", "note.vel", -0.5), mul("hell_s", k("vsens"), 0.4)), mul("hell_z", k("size"), -0.15))
    # the exciter's low-pass in Hz: PICK_HELL_MIN .. PICK_HELL_MAX x f0 over Hardness
    n("bright", "transponiere"); e("pit.aus", "bright.hz")
    e(add("bright_st", 12.0 * math.log2(PICK_HELL_MIN), mul("bright_k", hell, 12.0 * math.log2(PICK_HELL_MAX / PICK_HELL_MIN))), "bright.st")

    # --- exciters. Strike: the key trigger (pick on a string, mallet on a modal object) plus a short noise burst. Bow and breath: continuous audio.
    trig_g = wahl("trig_g", ["note.trig", "null.aus", "null.aus"], k("exc"))
    n("nz", "rauschen")
    # noise burst of a strike: a decaying envelope (pick or mallet noise, added to the output), low-passed at 1.5 kHz .. 12 kHz over the brightness
    n("nenv", "adsr", a=0.0002, d=0.07, s=0.0, r=0.02); e("note.gate", "nenv.gate"); e(trig_g, "nenv.trig")
    n("nz_c", "transponiere", hz=1500.0); e(mul("nz_cs", hell, 36.0), "nz_c.st")
    n("nz_f", "svf", pole=2, reso=0.0); e(mul("nz_b", "nz.aus", mul("nz_e", "nenv.aus", mul("nz_k", k("noise"), vel))), "nz_f.x"); e("nz_c.aus", "nz_f.cutoff")
    # pick: the trigger through a band-pass at PICK_LOW f0 (1 / f above it) and a low-pass at the brightness
    n("pk_bp", "svf", pole=2, reso=0.0); e(mul("pk_in", trig_g, vel), "pk_bp.x"); e(mul("pk_c", "pit.aus", PICK_LOW), "pk_bp.cutoff")
    n("pk_lp", "svf", pole=2, reso=0.0); e("pk_bp.bp", "pk_lp.x"); e("bright.aus", "pk_lp.cutoff")
    # bow: saw at the pitch (the string locks to it) crossfaded with rosin noise (Noise), low-passed at the exciter brightness
    n("saw", "saege"); e("pit.aus", "saw.hz")
    scr_i = add("scr_i", 1.0, mul("scr_neg", k("noise"), -1.0))
    raw = add("bow_raw", mul("bow_saw", "saw.aus", scr_i), mul("bow_nz", "nz.aus", mul("bow_nzg", k("noise"), 2.0)))
    n("bow_f", "svf", pole=2, reso=0.1); e(raw, "bow_f.x"); e("bright.aus", "bow_f.cutoff")
    bow = mul("bow", "bow_f.tp", xamp)
    # breath: noise through a band-pass at the pitch (the tube), turbulence = unfiltered noise share (Noise), low-passed at the brightness
    n("br_bp", "svf", pole=2, reso=0.85); e("nz.aus", "br_bp.x"); e("pit.aus", "br_bp.cutoff")
    raw2 = add("br_raw", mul("br_tone", "br_bp.bp", mul("br_tg", scr_i, 3.0)), mul("br_turb", "nz.aus", mul("br_ug", k("noise"), 0.5)))
    n("br_f", "svf", pole=2, reso=0.1); e(raw2, "br_f.x"); e("bright.aus", "br_f.cutoff")
    breath = mul("breath", "br_f.tp", xamp)
    # exciter audio into each object, at the gain that levels the objects (XB_DB / XR_DB); the strike brings the pick on a string (a mallet on a modal object is the key trigger)
    def x_in(i):
        strike = mul(f"pk_g{i}", "pk_lp.tp", 10 ** (PICK_DB[i] / 20)) if i < 2 else "null.aus"
        return wahl(f"x_s{i}", [strike, mul(f"bow_g{i}", bow, 10 ** (XB_DB[i] / 20)), mul(f"br_g{i}", breath, 10 ** (XR_DB[i] / 20))], k("exc"), blende=5)

    # --- object parameters from the shared knobs
    # decay: string T60 = 0.15 s .. 30 s (exponential over the knob, `transponiere` is the 2^x), modal material = the knob
    n("aus_s", "transponiere", hz=0.15); e(add("aus_st", mul("aus_sd", k("decay"), 12.0 * math.log2(200.0)), mul("aus_sz", k("size"), 1.2 * math.log2(200.0))), "aus_s.st")
    lage = add("lage", 0.02, mul("lage_k", k("pos"), 0.48))
    material = add("material", mul("material_d", k("decay"), add("mat_d", 1.0, mul("mat_dk", k("damp"), -0.4))), mul("material_z", k("size"), 0.12))
    n("body_hz", "transponiere"); e("pit.aus", "body_hz.hz"); e(k("c_tune"), "body_hz.st"); e(k("c_fine"), "body_hz.cent")

    # --- the eight objects; only the picked one runs
    cands = []
    for i, name in enumerate(OPTIONEN["obj"]):
        o = f"o{i}"
        if i < 2:
            n(o, "saite", anreger=3, koerper=i + 1)
            e(x_in(i), f"{o}.x")
            e("pit.aus", f"{o}.hz"); e(vel, f"{o}.vel"); e("aus_s.aus", f"{o}.ausklang")
            e(k("damp"), f"{o}.daempfung"); e(hell, f"{o}.hell"); e(lage, f"{o}.lage"); e(k("c_mix"), f"{o}.koerper_mix")
            cands.append(o + ".aus")
        else:
            n(o, "resonator", moden=MODEN, anregung=0, saat=1 + i, satz=SAETZE[i - 2])
            e(x_in(i), f"{o}.x")
            e("pit.aus", f"{o}.hz"); e(trig_g, f"{o}.trig"); e(vel, f"{o}.staerke"); e(material, f"{o}.material")
            e(hell, f"{o}.helligkeit"); e(k("pos"), f"{o}.position"); e(k("inh"), f"{o}.inharmonie")
            cands.append(mul(f"{o}_t", f"{o}.aus", 10 ** (OBJ_DB[i] / 20)))
    obj = wahl("obj_w", cands, k("obj"), blende=5)

    # --- the coupled body: a plate bank at the pitch + Body Tune / Detune, driven by the object (Coupling); Body Inharm 0 snaps it to the harmonics; off when Body Mix is 0
    n("body", "resonator", satz=6, moden=MODEN_BODY, anregung=0, saat=99)
    e("body_hz.aus", "body.hz"); e(mul("body_in", mul("body_in0", obj, k("c_amt")), BODY_IN), "body.x"); e(k("c_mat"), "body.material"); e(mul("c_inh2", k("c_inh"), 1.0), "body.inharmonie")
    sel = mul("body_sel", k("c_mix"), 1000.0)
    body = wahl("body_w", ["null.aus", mul("body_g", "body.aus", k("c_mix"))], sel)
    summe = add("summe", obj, body, mul("nz_out", "nz_f.tp", 10 ** (NOISE_DB[0] / 20)))

    # --- tone filter
    n("filt", "ladder"); e(summe, "filt.x"); e(k("cut"), "filt.cutoff"); e(mul("reso_s", k("reso"), 0.9), "filt.reso")

    # --- amp: volume (squared curve) x velocity-free envelope, fixed gain
    out = mul("amp", mul("amp_e", "filt.aus", "env.aus"), mul("amp_g", mul("vol_q", k("vol"), k("vol")), OUT_GAIN * VOL_K))

    # --- output stage (as in synth-hydra): 12 Hz high-pass, split at SPLIT_HZ (mono below), chorus on the high part, Width on the side
    n("dcb", "svf", pole=2, cutoff=DC_HZ, reso=0); e(out, "dcb.x")
    n("lo1", "svf", pole=2, cutoff=SPLIT_HZ, reso=0); e("dcb.hp", "lo1.x")
    n("lo", "svf", pole=2, cutoff=SPLIT_HZ, reso=0); e("lo1.tp", "lo.x")
    n("hi1", "svf", pole=2, cutoff=SPLIT_HZ, reso=0); e("dcb.hp", "hi1.x")
    n("hi", "svf", pole=2, cutoff=SPLIT_HZ, reso=0); e("hi1.hp", "hi.x")
    n("chor", "chorus", modus=1); e("hi.hp", "chor.x"); e(k("chorus"), "chor.mix")
    mid = mul("mid", add("lr", "chor.l", "chor.r"), 0.5)
    seite = mul("seite", add("l_r", "chor.l", mul("r_neg", "chor.r", -1.0)), 0.5)
    sw = mul("sw", seite, k("width"))
    n("pk", "kennlinie", funktion=PK_FUNKTION, schwelle=PK_SCHWELLE, knie=PK_KNIE, attack=PK_ATTACK, release=PK_RELEASE, daempf_max=PK_DAEMPF, gain_max=0.0)
    n("lim", "limiter", decke=LIM_DB, vorlauf=LIM_MS, release=LIM_REL)
    e(add("out_l", "lo.tp", mid, sw), "pk.l")
    e(add("out_r", "lo.tp", mid, mul("sw_neg", sw, -1.0)), "pk.r")
    e("pk.l", "lim.l"); e("pk.r", "lim.r")
    n("aus", "ausgang"); e("lim.l", "aus.l"); e("lim.r", "aus.r")
    # mod wheel: vibrato on the cent port of pit (0 at rest, +-35 cents at 5.5 Hz at full wheel; spec 2026-12-04-mod-wheel-vibrato)
    A.modrad({'knoten': knoten, 'kanten': kanten}, "pit.cent", "cent")
    return {"format": "baukasten/2", "name": NAME, "stimmen": STIMMEN, "regler_namen": {str(x[0]): x[2] for x in K}, "knoten": knoten, "kanten": kanten}


# ---- panel -----------------------------------------------------------------------------------------------------------------
def ctl(kid, **w):
    nr, _, name, lo, hi, log, d, fmt, unit = KK[kid]
    if kid in OPTIONEN:
        c = {"id": f"c{nr}", "type": "selector", "label": name, "bind": {"param": f"k{nr}"}, "options": OPTIONEN[kid], "default": int(d)}
    else:
        c = {"id": f"c{nr}", "type": "knob", "label": name, "bind": {"param": f"k{nr}"}, "format": fmt, "default": round(vorgabe(KK[kid]), 6)}
        if unit:
            c["unit"] = unit
        elif fmt == "raw":
            c["einheitlos"] = True
    c.update(w)
    return c


def panel():
    text = lambda tid, t, span: {"id": tid, "type": "label", "span": span, "text": t}

    def sek(id, title, ids, *extra, regeln={}):
        return {"id": id, "title": title, "cols": 4, "page": "main", "controls": [ctl(i, **regeln.get(i, {})) for i in ids] + list(extra)}

    # when a body knob is heard (panel_wirkung.js). The body bank is off at Body Mix 0 and silent at Coupling 0 (identical render,
    # tests/golem.rs). Body Inharm moves a third-octave band by at most 1.9 dB on Bar and Glass while the body is in tune, by 2.4 dB
    # (Membrane) to 9.5 dB (Plate) on the other objects (measured 2026-12-27, A3, Body Inharm 0 against 1).
    cid = lambda kid: f"c{KK[kid][0]}"
    offen = [{"ueber": [cid("c_mix"), 0.001]}, {"ueber": [cid("c_amt"), 0.001]}]
    inharm = [OPTIONEN["obj"].index(o) for o in OPTIONEN["obj"] if o not in ("Bar", "Glass")]
    gespeist = {"wirkt": {"alle": offen}, "wirkt_text": "Not heard: turn up Body Mix and Coupling"}
    body_regeln = {
        "c_amt": {"wirkt": offen[0], "wirkt_text": "Not heard: turn up Body Mix"},
        "c_tune": gespeist, "c_fine": gespeist, "c_mat": gespeist,
        "c_inh": {"wirkt": {"alle": offen + [{"eine": [{"ist": [cid("obj"), inharm]}, {"weg": [cid("c_tune")]}, {"weg": [cid("c_fine"), 0.05]}]}]},
                  "wirkt_text": "Hardly heard: turn up Body Mix and Coupling; on Bar or Glass also move Body Tune or pick another Object"},
    }

    sektionen = [
        sek("object", "OBJECT", ["obj", "size", "inh"], text("t_obj", "Size: larger rings longer and darker. Inharmonicity stretches the partials of the six modal objects; strings stay harmonic.", 4)),
        sek("exciter", "EXCITER", ["exc", "hard", "pos", "vsens", "noise"], text("t_exc", "Strike: pick or mallet. Bow and Breath sound while the key is held. Noise: pick or mallet burst, bow rosin, breath turbulence.", 4)),
        sek("resonance", "RESONANCE", ["decay", "damp"], text("t_res", "Decay is the ring time of the object; Damping dulls the string loop and shortens the high modes.", 2)),
        sek("body", "BODY", ["c_mix", "c_amt", "c_tune", "c_fine", "c_mat", "c_inh"], text("t_body", "Body Mix: level of a body bank fed by Coupling. Body Inharm 0 is harmonic, 1 a plate; nearly alike on a Bar or Glass body in tune.", 4), regeln=body_regeln),
        sek("pitch", "PITCH", ["coarse", "fine", "vib"]),
        sek("envelope", "ENVELOPE", ["a", "r"], text("t_env", "Release damps the object once the key is let go. A struck note that has already died away has nothing left to damp.", 4)),
        sek("filter", "FILTER", ["cut", "reso"]),
        sek("output", "OUTPUT", ["vol", "width", "chorus"], text("t_out", "Width and Chorus widen everything above 150 Hz; the bass stays mono. Volume is a squared curve with room above the default.", 4)),
    ]
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": NAME}, "title": TITEL, "akzent": "orange",
            "pages": [{"id": "main", "title": "Golem", "all": True}],
            "layout": {"rows": [["object", "exciter"], ["resonance", "body"], ["pitch", "envelope", "filter", "output"]]},
            "sections": sektionen}


def zeile(o):
    return json.dumps(o, ensure_ascii=False, separators=(", ", ": "))


def schreibe_graph(pfad, g):
    with open(pfad, "w") as f:
        f.write('{\n  "format": "baukasten/2",\n  "name": "%s",\n  "stimmen": %d,\n' % (NAME, g["stimmen"]))
        f.write('  "regler_namen": ' + zeile(g["regler_namen"]).replace('", "', '",\n    "').replace("{", "{\n    ", 1).replace("}", "\n  }") + ",\n")
        f.write('  "knoten": [\n' + ",\n".join("    " + zeile(x) for x in g["knoten"]) + "\n  ],\n")
        f.write('  "kanten": [\n' + ",\n".join("    " + zeile(x) for x in g["kanten"]) + "\n  ]\n}\n")


def tabelle():
    z = ["| Knob | Id | Name | Range | Default |", "|---|---|---|---|---|"]
    for nr, kid, name, lo, hi, log, d, fmt, unit in K:
        if kid in OPTIONEN:
            z.append(f"| {nr} | {kid} | {name} | {' / '.join(OPTIONEN[kid])} | {OPTIONEN[kid][int(d)]} |")
        else:
            z.append(f"| {nr} | {kid} | {name} | {lo} .. {hi}{' ' + unit if unit else ''}{' log' if log else ''} | {d} |")
    return "\n".join(z)


def main():
    if "--tabelle" in sys.argv:
        print(tabelle())
        return
    g = graph()
    schreibe_graph(HIER / "demos" / f"{NAME}.json", g)
    p = panel()
    (HIER / "paneele" / f"{NAME}.json").write_text(json.dumps(p, indent=1, ensure_ascii=False) + "\n")
    print(g["name"], len(g["regler_namen"]), "knobs,", len(g["knoten"]), "nodes,", len(g["kanten"]), "edges")


if __name__ == "__main__":
    main()
