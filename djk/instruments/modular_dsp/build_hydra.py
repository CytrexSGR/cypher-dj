#!/usr/bin/env python3
"""Builds the Baukasten instrument `synth-hydra` ("Hydra", the FM flagship): graph (demos/) and front panel (paneele/).

    python3 build_hydra.py            # writes demos/synth-hydra.json and paneele/synth-hydra.json
    python3 build_hydra.py --tabelle  # prints the knob map as a Markdown table (for the device document)

Hydra is a six-operator FM synthesizer on the extended `fm` block: 32 DX7 algorithms (re-implemented from the MIT licensed plaits
`algorithms.cc`) next to the 16 legacy ones, feedback per operator, fixed-frequency operators, two-times oversampling and the
-60 dB alias guard. The graph: fm block -> ladder filter -> amp (volume, velocity) with one modulation envelope (filter) and one LFO
(vibrato and index). 8 voices. The algorithm is a knob (the `fm` port `algo`): the panel knob runs 0..47 (a selector takes 8 options at most).

The knob table K below is the one place that names the knobs: the knob number is the position in K (64 knobs, 6 operators x 8 plus 16
global ones); the presets (build_hydra_presets.py) refer to knobs by id. Graph values that are not knobs: `os` 1 and `waechter` 1 (a new
graph), the operator waveform `welle`, key scaling (`kl`, `kr`, `bp`, `klk`, `krk`, `rate`) and the per-operator velocity
sensitivity `vsens`; they stay at today's behaviour (sine, no scaling) here.
"""
import json
import math
import pathlib
import re
import sys

import ausbau as A

NAME = "synth-hydra"
TITEL = "Hydra"
STIMMEN = 8
HIER = pathlib.Path(__file__).resolve().parent

# algorithm names, from the Rust table (one source of truth): 16 legacy, then DX7 #1..#32
_src = (HIER / "src" / "fm" / "algorithmen.rs").read_text()
_namen = re.findall(r'Algorithmus \{ name: "([^"]+)"', _src)
assert len(_namen) == 48, len(_namen)
ALGO_OPT = [f"{n} {nm}" if n >= 16 else f"L{n + 1} {nm}" for n, nm in enumerate(_namen)]
ALGO_OPT = [(f"DX7 #{n - 15}  {nm}" if n >= 16 else f"Legacy {n + 1}  {nm}") for n, nm in enumerate(_namen)]
OPTIONEN = {"algo": ALGO_OPT}

# (id, name, min, max, log, default, format, unit)
GLOBAL1 = [
    ("algo", "Algorithm", 0, 47, 0, 20, "raw", "mode"),
    ("fb", "Feedback", 0, 1, 0, 0, "percent", None),
    ("index", "Index", 0, 2, 0, 1, "raw", "x"),
    ("zeit", "Time", 0.25, 4, 1, 1, "raw", "x"),
    ("vsens", "Vel Sens", 0, 1, 0, 0.5, "percent", None),
    ("atk", "Attack", 0.001, 2, 1, 0.003, "raw", "s"),
]
# per operator: verh (ratio), fein (cents), fixhz (0 = ratio mode), pegel, rueck, d, s, r. Defaults per operator:
OP_STAND = {
    1: dict(verh=1, pegel=0.85, d=1.6, s=0.6, r=0.3),
    2: dict(verh=1, pegel=0.25, d=0.8, s=0.3, r=0.3),
    3: dict(verh=2, pegel=0.45, d=1.2, s=0.45, r=0.3),
    4: dict(verh=3.5, pegel=0.15, d=0.5, s=0.2, r=0.3),
    5: dict(verh=1, pegel=0.3, d=1.4, s=0.5, r=0.3),
    6: dict(verh=7, pegel=0.1, d=0.4, s=0.15, r=0.3),
}


# Round 2: four knobs that no factory preset of round 1 moved off its default (proved by `--frei`) are re-purposed. They keep their
# number, so the 64 stay 64. Per operator the list below is (id, name, ...); these ids replace the operator-6/5 knobs of the same slot.
NEU_BELEGT = {
    "o6_fixhz": ("width", "Width", 0, 3, 0, 1.0, "raw", "x"),
    "o6_rueck": ("chorus", "Chorus", 0, 1, 0, 0.4, "percent", None),
    "o5_rueck": ("env_idx", "Env > Index", 0, 1, 0, 0, "percent", None),
    "o6_fein": ("drift", "Drift", 0, 1, 0, 0, "percent", None),
}


def op_knoepfe(o):
    return [NEU_BELEGT.get(k[0], k) for k in op_knoepfe_alt(o)]


def op_knoepfe_alt(o):
    s = OP_STAND[o]
    return [
        (f"o{o}_verh", f"Op{o} Ratio", 0.25, 16, 1, s["verh"], "raw", "x"),
        (f"o{o}_fein", f"Op{o} Fine", -100, 100, 0, 0, "raw", "ct"),
        (f"o{o}_fixhz", f"Op{o} Fixed", 0, 8000, 0, 0, "hz", None),
        (f"o{o}_pegel", f"Op{o} Level", 0, 1, 0, s["pegel"], "percent", None),
        (f"o{o}_rueck", f"Op{o} Feedback", 0, 1, 0, 0, "percent", None),
        (f"o{o}_d", f"Op{o} Decay", 0.02, 20, 1, s["d"], "raw", "s"),
        (f"o{o}_s", f"Op{o} Sustain", 0, 1, 0, s["s"], "percent", None),
        (f"o{o}_r", f"Op{o} Release", 0.02, 10, 1, s["r"], "raw", "s"),
    ]


GLOBAL2 = [
    ("f_cut", "Cutoff", 40, 16000, 1, 2500, "hz", None),
    ("f_reso", "Resonance", 0, 1, 0, 0.1, "percent", None),
    ("f_env", "Filter Env", -60, 60, 0, 30, "raw", "st"),
    ("f_key", "Filter Key", 0, 3, 0, 0, "raw", "x"),
    ("m_dec", "ModEnv Decay", 0.02, 10, 1, 0.5, "raw", "s"),
    ("m_sus", "ModEnv Sustain", 0, 1, 0, 0.3, "percent", None),
    ("l_rate", "LFO Rate", 0.05, 20, 1, 5, "raw", "Hz"),
    ("l_idx", "LFO > Index", 0, 1, 0, 0.1, "percent", None),
    ("l_pit", "LFO > Pitch", 0, 100, 0, 0, "raw", "ct"),
    ("vol", "Volume", 0, 1, 0, 0.36, "percent", None),
]
K_ROHE = GLOBAL1 + [k for o in range(1, 7) for k in op_knoepfe(o)] + GLOBAL2
K = [(i + 1, *k) for i, k in enumerate(K_ROHE)]       # (nr, id, name, min, max, log, default, format, unit)
KK = {k[1]: k for k in K}
assert len(K) == 64 and len(KK) == 64, len(K)

# fixed gain of the voice sum (the fm block divides by the number of carriers). Was 1.5; x 0.66137 by the loudness rule (lautheit.json):
# the eight-note chord at velocity 127 at -3 dBFS.
OUT_GAIN = 0.992
SPLIT_HZ = 180           # below this the stereo stage is mono
KEY_HZ = 1.0             # key follow adds knob x note Hz to the cutoff


def vorgabe(k):
    _, _, _, lo, hi, log, d, *_ = k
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

    n("note", "note")
    for nr, kid, name, lo, hi, log, d, _, _ in K:
        w = dict(id=kid, art="regler", nr=nr, min=lo, max=hi)
        if kid in OPTIONEN:
            w["min"], w["max"] = 0, len(OPTIONEN[kid]) - 1
        if log:
            w["log"] = 1
        v = round(vorgabe(KK[kid]), 6) if kid not in OPTIONEN else round(d / (len(OPTIONEN[kid]) - 1), 6)
        if v != 0.5:
            w["vorgabe"] = v
        knoten.append(w)
    k = lambda kid: f"{kid}.aus"

    # --- modulators: one envelope (filter), one LFO (vibrato and index)
    n("menv", "adsr", a=0.001, d=0.5, s=0.3, r=0.3)
    e("note.gate", "menv.gate"); e("note.trig", "menv.trig"); e(k("m_dec"), "menv.d"); e(k("m_sus"), "menv.s")
    n("lfo", "lfo"); e(k("l_rate"), "lfo.rate")

    # --- pitch: the key pitch plus the LFO vibrato in cents
    n("vib", "transponiere"); e("note.hz", "vib.hz"); e(mul("vib_ct", "lfo.aus", k("l_pit")), "vib.cent")

    # --- the FM voice: every operator port from its knob
    n("fm", "fm", algo=20, os=1, waechter=1)
    e("vib.aus", "fm.hz"); e("note.gate", "fm.gate"); e("note.trig", "fm.trig"); e("note.vel", "fm.vel")
    e(k("algo"), "fm.algo"); e(k("fb"), "fm.rueck"); e(k("zeit"), "fm.zeit")
    e(add("idx", k("index"), mul("idx_l", "lfo.aus", k("l_idx"))), "fm.index")
    for o in range(1, 7):
        for p in ("verh", "fein", "fixhz", "pegel", "rueck", "d", "s", "r"):
            if f"o{o}_{p}" in KK:       # the four re-purposed knobs no longer drive an operator port (it rests at 0)
                e(k(f"o{o}_{p}"), f"fm.o{o}_{p}")
        e(k("atk"), f"fm.o{o}_a")

    # --- filter: cutoff = knob + key follow, then the mod envelope in semitones
    cut_hz = add("cut_hz", k("f_cut"), mul("key_hz", "note.hz", k("f_key")))
    n("cut", "transponiere"); e(cut_hz, "cut.hz"); e(mul("env_st", "menv.aus", k("f_env")), "cut.st")
    n("filt", "ladder"); e("fm.aus", "filt.x"); e("cut.aus", "filt.cutoff"); e(mul("reso_s", k("f_reso"), 0.9), "filt.reso")

    # --- amp: volume x velocity ((1 - Vel Sens) + Vel Sens x velocity), fixed gain
    vel = add("vel_g", 1.0, mul("vel_neg", k("vsens"), -1.0), mul("vel_k", "note.vel", k("vsens")))
    out = mul("amp", mul("amp_v", "filt.aus", vel), mul("amp_g", k("vol"), OUT_GAIN))
    # --- stereo stage (round 2): the low end stays mono. lo / hi = the two sides of a crossover on every voice; the chorus (ensemble,
    # mode I, 0.5 Hz) runs on the sum of the high parts only; Width scales its side signal (L - R) / 2, Chorus is the wet amount.
    # Linkwitz-Riley 4 split at SPLIT_HZ: two 2-pole Butterworth stages per side (LP + HP is flat in level, the high side leaks ~(f/fc)^4)
    # a 12 Hz high-pass first: index and feedback now move during the note, and the slow sidebands of that leave a mean that the DC blocker of the fm block
    # (which sees a static spectrum) does not take out
    n("dcb", "svf", pole=2, cutoff=12, reso=0); e(out, "dcb.x"); out = "dcb.hp"
    n("lo1", "svf", pole=2, cutoff=SPLIT_HZ, reso=0); e(out, "lo1.x")
    n("lo", "svf", pole=2, cutoff=SPLIT_HZ, reso=0); e("lo1.tp", "lo.x")
    n("hi1", "svf", pole=2, cutoff=SPLIT_HZ, reso=0); e(out, "hi1.x")
    n("hi", "svf", pole=2, cutoff=SPLIT_HZ, reso=0); e("hi1.hp", "hi.x")
    hi = "hi.hp"
    n("chor", "chorus", modus=1); e(hi, "chor.x"); e(k("chorus"), "chor.mix")
    mid = mul("mid", add("lr", "chor.l", "chor.r"), 0.5)
    seite = mul("seite", add("l_r", "chor.l", mul("r_neg", "chor.r", -1.0)), 0.5)
    sw = mul("sw", seite, k("width"))
    n("aus", "ausgang")
    e(add("out_l", "lo.tp", mid, sw), "aus.l")
    e(add("out_r", "lo.tp", mid, mul("sw_neg", sw, -1.0)), "aus.r")

    # --- graph-level modulation (format baukasten/3): motion that every preset gets, scaled by knobs where the player should have a say
    n("lfo2", "lfo", rate=0.17)
    modulation = [
        # velocity brightens the tone, as far as Vel Sens allows
        {"quelle": "note.velocity", "ziel": "fm.index", "tiefe": 0.4, "via": "regler:k%d" % KK["vsens"][0], "via_tiefe": 1, "glatt": 5},
        # the mod envelope opens the modulation index on every key (Env > Index)
        {"quelle": "menv.aus", "ziel": "fm.index", "tiefe": 0.5, "via": "regler:k%d" % KK["env_idx"][0], "via_tiefe": 1, "glatt": 2},
        # a slow drift of two carriers against each other in opposite directions (Drift)
        {"quelle": "lfo2.aus", "ziel": "fm.o3_fein", "tiefe": 0.4, "via": "regler:k%d" % KK["drift"][0], "via_tiefe": 1, "glatt": 20},
        {"quelle": "lfo2.aus", "ziel": "fm.o5_fein", "tiefe": -0.4, "via": "regler:k%d" % KK["drift"][0], "via_tiefe": 1, "glatt": 20},
        # feedback rides the LFO (scaled by LFO > Index) and the mod envelope (scaled by Env > Index): the classic growl movement
        {"quelle": "lfo.aus", "ziel": "fm.rueck", "tiefe": 0.6, "polaritaet": "unipolar", "via": "regler:k%d" % KK["l_idx"][0], "via_tiefe": 1, "glatt": 5},
        {"quelle": "menv.aus", "ziel": "fm.rueck", "tiefe": 0.4, "via": "regler:k%d" % KK["env_idx"][0], "via_tiefe": 1, "glatt": 2},
        # keytrack: high notes get a little less index, low notes a little more (fixed)
        {"quelle": "note.hz", "ziel": "fm.index", "tiefe": -0.3, "glatt": 5},
    ]
    # mod wheel: vibrato on the cent port of vib (0 at rest, +-35 cents at 5.5 Hz at full wheel; spec 2026-12-04-mod-wheel-vibrato)
    A.modrad({'knoten': knoten, 'kanten': kanten}, "vib.cent", "cent")
    return {"format": "baukasten/3", "name": NAME, "stimmen": STIMMEN, "regler_namen": {str(x[0]): x[2] for x in K}, "knoten": knoten, "kanten": kanten,
            "modulation": modulation}


# ---- panel -----------------------------------------------------------------------------------------------------------------
def knob(kk, **w):
    nr, kid, name, lo, hi, log, d, fmt, unit = kk
    c = {"id": f"c{nr}", "type": "knob", "label": name, "bind": {"param": f"k{nr}"}, "format": fmt, "default": round(vorgabe(kk), 6)}
    if unit:
        c["unit"] = unit
    c.update(w)
    return c


def selector(kk, **w):
    nr, kid, name, lo, hi, log, d, fmt, unit = kk
    c = {"id": f"c{nr}", "type": "selector", "label": name, "bind": {"param": f"k{nr}"}, "options": OPTIONEN[kid], "default": int(d)}
    c.update(w)
    return c


def panel():
    c = lambda kid, **w: knob(KK[kid], **w)  # the panel selector takes 8 options at most: the 48 algorithms are a knob 0..47
    text = lambda tid, t, span: {"id": tid, "type": "label", "span": span, "text": t}
    sek = [
        {"id": "algo", "title": "ALGORITHM", "cols": 4, "page": "voice", "controls": [
            c("algo"), c("fb"), c("index"), c("zeit"), c("vsens"),
            text("t_algo", "Algorithm 0..15 legacy, 16..47 = DX7 #1..#32. Feedback sits where the DX7 has it; #4 and #6 loop through two operators.", 4)]},
    ]
    for o in range(1, 7):
        sek.append({"id": f"op{o}", "title": f"OP {o}", "cols": 4, "page": "ops", "controls": [
            *[c(k[0]) for k in op_knoepfe(o) if k[0].startswith(f"o{o}_")]]})
    sek += [
        {"id": "global", "title": "GLOBAL", "cols": 4, "page": "voice", "controls": [
            c("atk"), c("vol"), c("width"), c("chorus"),
            text("t_glob", "Attack acts on all six operators. Fixed above 0 Hz replaces the ratio. Width and Chorus widen everything above 150 Hz; the bass stays mono.", 4)]},
        {"id": "filter", "title": "FILTER", "cols": 4, "page": "voice", "controls": [
            c("f_cut"), c("f_reso"), c("f_env"), c("f_key")]},
        {"id": "mod", "title": "MOD ENV / LFO", "cols": 4, "page": "voice", "controls": [
            c("m_dec"), c("m_sus"), c("l_rate"), c("l_idx"), c("l_pit"), c("env_idx"), c("drift"),
            text("t_mod", "The mod envelope drives the filter and (Env > Index) the index; the LFO drives index and pitch; Drift slowly detunes two carriers.", 4)]},
    ]
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": NAME}, "title": TITEL, "akzent": "tuerkis",
            "pages": [{"id": "voice", "title": "Voice", "all": True}, {"id": "ops", "title": "Operators"}],
            "layout": {"rows": [["algo", "global"], ["op1", "op2", "op3"], ["op4", "op5", "op6"], ["filter", "mod"]]},
            "sections": sek}


def zeile(o):
    return json.dumps(o, ensure_ascii=False, separators=(", ", ": "))


def schreibe_graph(pfad, g):
    with open(pfad, "w") as f:
        f.write('{\n  "format": "%s",\n  "name": "%s",\n  "stimmen": %d,\n' % (g["format"], NAME, g["stimmen"]))
        f.write('  "regler_namen": ' + zeile(g["regler_namen"]).replace('", "', '",\n    "').replace("{", "{\n    ", 1).replace("}", "\n  }") + ",\n")
        f.write('  "knoten": [\n' + ",\n".join("    " + zeile(x) for x in g["knoten"]) + "\n  ],\n")
        f.write('  "kanten": [\n' + ",\n".join("    " + zeile(x) for x in g["kanten"]) + "\n  ],\n")
        f.write('  "modulation": [\n' + ",\n".join("    " + zeile(x) for x in g["modulation"]) + "\n  ]\n}\n")


def tabelle():
    z = ["| Knob | Id | Name | Range | Default |", "|---|---|---|---|---|"]
    for nr, kid, name, lo, hi, log, d, fmt, unit in K:
        if kid in OPTIONEN:
            z.append(f"| {nr} | {kid} | {name} | 0..47 (stepped) | {d} |")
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
