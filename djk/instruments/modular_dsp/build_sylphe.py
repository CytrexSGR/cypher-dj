#!/usr/bin/env python3
"""Builds the Baukasten instrument `synth-sylphe` ("Sylphe", the granular flagship): graph (demos/) and front panel (paneele/).

    python3 build_sylphe.py            # writes demos/synth-sylphe.json and paneele/synth-sylphe.json
    python3 build_sylphe.py --tabelle  # prints the knob map as a Markdown table (for the device document)

Sylphe is a granular synthesizer on the extended `granular` block: a sample file (position 0..1 over the file, band-limited when
transposed up), the wavetable vowels or noise as grain source, three window shapes with an edge knob, per-axis jitter (position,
pitch, pan, interval), a grain budget of 128 shared by the playing voices, a ladder filter per side and two modulators.
The graph: note -> granular (stereo) -> ladder L / ladder R -> amp (volume, velocity, ADSR) -> 12 Hz DC high-pass -> mono below 150 Hz. 8 voices.

The knob table K below is the one place that names the knobs: the knob number is the position in K; the presets
(build_sylphe_presets.py) refer to knobs by id. Graph values that are not knobs: the sample file (`datei`), the wavetable
(`tabelle` 5, the vowels), `grund`, `saat`, `kornbudget` 128.
"""
import json
import math
import pathlib
import sys

import ausbau as A

NAME = "synth-sylphe"
TITEL = "Sylphe"
STIMMEN = 8
DATEI = "orchester-schlag-schichten.f32"
HIER = pathlib.Path(__file__).resolve().parent

OPTIONEN = {
    "src": ["File", "Vowels", "Noise"],
    "freeze": ["Off", "On"],
    "shape": ["Tukey", "Trapezoid", "Cosine"],
}

# (id, name, min, max, log, default, format, unit)
K_ROHE = [
    # source
    ("src", "Source", 0, 2, 0, 0, "raw", "mode"),
    ("freeze", "Freeze", 0, 1, 0, 0, "raw", "mode"),
    # position
    ("pos", "Position", 0, 1, 0, 0.3, "percent", None),
    ("scan_d", "Scan Depth", 0, 1, 0, 0.25, "percent", None),
    ("scan_r", "Scan Rate", 0.02, 10, 1, 0.3, "raw", "Hz"),
    # grain
    ("size", "Grain Size", 5, 500, 1, 40, "raw", "ms"),
    ("edge", "Edge", 0, 1, 0, 0.7, "percent", None),
    # density
    ("dens", "Density", 1, 300, 1, 12, "raw", "/s"),
    ("m_dens", "Env > Density", 0, 16, 0, 8, "raw", "x"),
    # pitch
    ("coarse", "Coarse", -24, 24, 0, 0, "raw", "st"),
    ("fine", "Fine", -100, 100, 0, 0, "raw", "ct"),
    ("vib", "Vibrato", 0, 300, 0, 0, "raw", "ct"),
    # spray / jitter
    ("j_pos", "Position Jitter", 0, 1, 0, 0.05, "percent", None),
    ("j_pit", "Pitch Jitter", 0, 1200, 0, 0, "raw", "ct"),
    ("j_pan", "Pan Spread", 0, 1, 0, 0.0, "percent", None),
    ("j_int", "Interval Jitter", 0, 1, 0, 0.5, "percent", None),
    # window
    ("shape", "Shape", 0, 2, 0, 0, "raw", "mode"),
    # envelope
    ("a", "Attack", 0.001, 5, 1, 0.3, "raw", "s"),
    ("d", "Decay", 0.01, 5, 1, 0.5, "raw", "s"),
    ("s", "Sustain", 0, 1, 0, 0.35, "percent", None),
    ("r", "Release", 0.01, 8, 1, 0.25, "raw", "s"),
    ("m_dec", "ModEnv Decay", 0.02, 10, 1, 0.6, "raw", "s"),
    ("m_sus", "ModEnv Sustain", 0, 1, 0, 0.2, "percent", None),
    ("m_pos", "Env > Position", -1, 1, 0, 0.2, "percent", None),
    # filter
    ("cut", "Cutoff", 40, 16000, 1, 700, "hz", None),
    ("reso", "Resonance", 0, 1, 0, 0.1, "percent", None),
    ("f_env", "Filter Env", -60, 60, 0, 24, "raw", "st"),
    ("f_key", "Filter Key", 0, 3, 0, 0, "raw", "x"),
    # output
    ("vol", "Volume", 0, 1, 0, 0.5, "percent", None),
    ("vsens", "Vel Sens", 0, 1, 0, 0.0, "percent", None),
]
K = [(i + 1, *k) for i, k in enumerate(K_ROHE)]       # (nr, id, name, min, max, log, default, format, unit)
KK = {k[1]: k for k in K}
assert len(K) <= 64 and len(KK) == len(K), len(K)

# fixed gain of the voice sum (grain gain is normalised to one grain stream, so the sum is quiet). Was 10.0; the loudness rule
# (lautheit.json) puts the eight-note chord at velocity 127 at -3 dBFS. Found by steps, because the output limiter caps the peak at -1.5.
OUT_GAIN = 6.85
# Level trim per source (file, vowels, noise), measured 2026-12-04: at the same settings the vowel table was +19.9 dB and the noise +8.0 dB
# above the file (momentary LUFS, one note), so the source switch jumped. The trim sits in the amp gain, before the output limiter.
SRC_TRIM = (1.0, 0.083, 0.4)
LIM_DB = -1.5            # peak ceiling of the output limiter in dBFS (true peak stays at or below -1 dBTP)
LIM_MS = 2.0             # limiter look-ahead in ms
LIM_REL = 60.0           # limiter release in ms
DC_HZ = 12               # output DC high-pass
SPLIT_HZ = 150           # below this the output is mono
BUDGET = 128             # grains in all, shared by the playing voices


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

    n("note", "note")
    for nr, kid, name, lo, hi, log, d, _, _ in K:
        w = dict(id=kid, art="regler", nr=nr, min=lo, max=hi)
        if kid in OPTIONEN:
            w["min"], w["max"] = 0, len(OPTIONEN[kid]) - 1
        if log:
            w["log"] = 1
        v = round(vorgabe(KK[kid]), 6)
        if v != 0.5:
            w["vorgabe"] = v
        knoten.append(w)
    k = lambda kid: f"{kid}.aus"

    # --- modulators: the mod envelope and the LFO (position scan, vibrato)
    n("menv", "adsr", a=0.001, d=0.8, s=0.2, r=0.5)
    e("note.gate", "menv.gate"); e("note.trig", "menv.trig"); e(k("m_dec"), "menv.d"); e(k("m_sus"), "menv.s")
    n("lfo", "lfo"); e(k("scan_r"), "lfo.rate")

    # --- amp envelope; the grains keep starting while it sounds (the gate to the engine is the envelope, stretched)
    n("env", "adsr", a=0.3, d=0.5, s=0.8, r=0.8)
    e("note.gate", "env.gate"); e("note.trig", "env.trig")
    for p in "adsr":
        e(k(p), f"env.{p}")
    gate_g = mul("gate_g", "env.aus", 1000.0)

    # --- pitch: the key pitch plus the vibrato (the LFO, in cents)
    n("vib_n", "transponiere"); e("note.hz", "vib_n.hz"); e(mul("vib_ct", "lfo.aus", k("vib")), "vib_n.cent")

    # --- the grain voice
    n("korn", "granular", quelle=3, datei=DATEI, tabelle=5, grund=261.6256, saat=1, kornbudget=BUDGET)
    e("vib_n.aus", "korn.hz"); e(gate_g, "korn.gate"); e("note.trig", "korn.trig")
    # source selector: 0 file, 1 vowels, 2 noise -> engine source 3, 0, 2 (the engine rounds)
    e(add("quelle_q", 3.0, mul("q_lin", k("src"), -5.5), mul("q_quad", mul("q_sq", k("src"), k("src")), 2.5)), "korn.quelle")
    e(k("freeze"), "korn.frieren")
    e(add("pos_s", k("pos"), mul("pos_l", "lfo.aus", k("scan_d")), mul("pos_e", "menv.aus", k("m_pos"))), "korn.pos")
    e(k("size"), "korn.groesse"); e(k("edge"), "korn.fenster"); e(k("shape"), "korn.fenster_form")
    e(mul("dens_s", k("dens"), add("dens_f", 1.0, mul("dens_e", "menv.aus", k("m_dens")))), "korn.dichte")   # density x (1 + Env > Density x mod envelope)
    e(add("st_s", k("coarse"), mul("fine_st", k("fine"), 0.01)), "korn.tonhoehe")
    e(k("j_pos"), "korn.pos_zufall"); e(k("j_pit"), "korn.ton_zufall"); e(k("j_pan"), "korn.breite"); e(k("j_int"), "korn.streuung")

    # --- filter: cutoff = knob + key follow, then the mod envelope in semitones; one ladder per side
    cut_hz = add("cut_hz", k("cut"), mul("key_hz", "note.hz", k("f_key")))
    n("cutm", "transponiere"); e(cut_hz, "cutm.hz"); e(mul("env_st", "menv.aus", k("f_env")), "cutm.st")
    reso = mul("reso_s", k("reso"), 0.9)
    # Pan Spread also detunes the two cutoffs by up to +-8 semitones: a wider cloud is a wider filter picture too
    spread = mul("spread_st", k("j_pan"), 8.0)
    n("cut_l", "transponiere"); e("cutm.aus", "cut_l.hz"); e(mul("spread_neg", spread, -1.0), "cut_l.st")
    n("cut_r", "transponiere"); e("cutm.aus", "cut_r.hz"); e(spread, "cut_r.st")
    n("filt_l", "ladder"); e("korn.l", "filt_l.x"); e("cut_l.aus", "filt_l.cutoff"); e(reso, "filt_l.reso")
    n("filt_r", "ladder"); e("korn.r", "filt_r.x"); e("cut_r.aus", "filt_r.cutoff"); e(reso, "filt_r.reso")

    # --- amp: volume x velocity ((1 - Vel Sens) + Vel Sens x velocity squared) x envelope, fixed gain
    vel = add("vel_g", 1.0, mul("vel_neg", k("vsens"), -1.0), mul("vel_k", mul("vel_sq", "note.vel", "note.vel"), k("vsens")))
    # source trim: 1 + a x src + b x src squared passes exactly SRC_TRIM at src = 0, 1, 2 (the selector steps)
    t0, t1, t2 = SRC_TRIM
    trim_b = (t2 - t0 - 2 * (t1 - t0)) / 2
    trim_a = (t1 - t0) - trim_b
    trim = add("src_trim", t0, mul("trim_lin", k("src"), trim_a), mul("trim_quad", "q_sq.aus", trim_b))
    amp = mul("amp", mul("amp_e", "env.aus", vel), mul("amp_g", mul("vol_g", k("vol"), OUT_GAIN), trim))
    amp_l, amp_r = mul("amp_l", "filt_l.aus", amp), mul("amp_r", "filt_r.aus", amp)

    # --- output stage (as in synth-hydra): a 12 Hz high-pass per side takes out the small mean that the grain windows leave, then the
    # low end goes mono: mid = (L + R) / 2 passes whole, side = (L - R) / 2 passes a high-pass at SPLIT_HZ (three 2-pole
    # stages, 36 dB per octave: noise grains put energy right up to the split), so below it L = R and above it the width stays as the filters and the pan spread made it
    n("dcb_l", "svf", pole=2, cutoff=DC_HZ, reso=0); e(amp_l, "dcb_l.x")
    n("dcb_r", "svf", pole=2, cutoff=DC_HZ, reso=0); e(amp_r, "dcb_r.x")
    mid = mul("mid", add("lr", "dcb_l.hp", "dcb_r.hp"), 0.5)
    seite = mul("seite", add("l_r", "dcb_l.hp", mul("r_neg", "dcb_r.hp", -1.0)), 0.5)
    n("sw1", "svf", pole=2, cutoff=SPLIT_HZ, reso=0); e(seite, "sw1.x")
    n("sw2", "svf", pole=2, cutoff=SPLIT_HZ, reso=0); e("sw1.hp", "sw2.x")
    n("sw", "svf", pole=2, cutoff=SPLIT_HZ, reso=0); e("sw2.hp", "sw.x")
    # peak limiter on the voice sum (look-ahead, stereo linked): grain peaks are 20 to 27 dB above the RMS, so without it the
    # volume would have to stay low enough for the peaks and the presets would sound 4 to 8 dB quieter than synth-hydra
    n("lim", "limiter", decke=LIM_DB, vorlauf=LIM_MS, release=LIM_REL)
    e(add("out_l", mid, "sw.hp"), "lim.l")
    e(add("out_r", mid, mul("sw_neg", "sw.hp", -1.0)), "lim.r")
    n("aus", "ausgang")
    e("lim.l", "aus.l"); e("lim.r", "aus.r")
    # mod wheel: vibrato on the cent port of vib_n (0 at rest, +-35 cents at 5.5 Hz at full wheel; spec 2026-12-04-mod-wheel-vibrato)
    A.modrad({'knoten': knoten, 'kanten': kanten}, "vib_n.cent", "cent")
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
    c.update(w)
    return c


def panel():
    text = lambda tid, t, span: {"id": tid, "type": "label", "span": span, "text": t}

    def sek(id, title, ids, *extra):
        return {"id": id, "title": title, "cols": 4, "page": "main", "controls": [ctl(i) for i in ids] + list(extra)}

    sektionen = [
        sek("source", "SOURCE", ["src", "freeze"], text("t_src", "File: the sample of the device. Vowels: the wavetable. Freeze holds the position.", 2)),
        sek("position", "POSITION", ["pos", "scan_d", "scan_r", "m_pos"]),
        sek("grain", "GRAIN", ["size"]),
        sek("density", "DENSITY", ["dens", "m_dens"], text("t_dens", "At most 128 grains sound in all; the playing voices share them.", 2)),
        sek("pitch", "PITCH", ["coarse", "fine", "vib"]),
        sek("spray", "SPRAY / JITTER", ["j_pos", "j_pit", "j_pan", "j_int"]),
        sek("window", "WINDOW", ["shape", "edge"], text("t_win", "Tukey and Cosine round the grain; Trapezoid has straight edges.", 2)),
        sek("envelope", "ENVELOPE", ["a", "d", "s", "r", "m_dec", "m_sus"]),
        sek("filter", "FILTER", ["cut", "reso", "f_env", "f_key"]),
        sek("output", "OUTPUT", ["vol", "vsens"]),
    ]
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": NAME}, "title": TITEL, "akzent": "gruen",
            "pages": [{"id": "main", "title": "Sylphe", "all": True}],
            "layout": {"rows": [["source", "position", "grain"], ["density", "pitch", "spray"], ["window", "envelope"], ["filter", "output"]]},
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
