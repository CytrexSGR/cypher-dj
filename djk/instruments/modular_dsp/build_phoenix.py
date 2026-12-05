#!/usr/bin/env python3
"""Builds the Baukasten instrument `synth-phoenix` ("Phoenix", resynthesis from partials and noise): graph (demos/) and front panel (paneele/).

    python3 build_phoenix.py            # writes demos/synth-phoenix.json and paneele/synth-phoenix.json
    python3 build_phoenix.py --tabelle  # prints the knob map as a Markdown table (for the device document)

The graph (shape of instrumentGraph in djk/ui/sampler/instrument.ts): note -> transponiere (Tune) -> phoenix (hz, trig, gate, vel, and the knobs
Position, Speed, Noise, Tilt, Morph, Spread, Sound, Sound B) -> one 2-pole low-pass per side (Cutoff, Resonance) -> x ADSR x Level x 2.5 -> output. Eight voices.
The sounds are the PHXP files `phoenix-*.phx` (DATEIEN) under the sample root (shipped in modular_dsp/phoenix/, installed by the starter).

The knob table K is the one place that names the knobs: the knob number is the position in K; the presets (build_phoenix_presets.py) refer
to knobs by id. Slice 2 appended MORPH, SOUND B and SPREAD at the END of K (knobs 14..16), so no preset changed its meaning.
"""
import json
import math
import pathlib
import sys

import ausbau as A

NAME = "synth-phoenix"
TITEL = "Phoenix"
STIMMEN = 8
DATEIEN = ["phoenix-a2.phx", "phoenix-juno.phx", "phoenix-epiano.phx", "phoenix-hartsync.phx"]   # index = SOUND / SOUND B value
NAMEN = ["Poly", "Juno", "E-Piano", "Hardsync"]    # what the panel names each file (1..32 characters); one entry per file of DATEIEN
assert len(NAMEN) == len(DATEIEN)
# fixed gain after Level. The file's level bound keeps the partials quiet (the A2 peaks at 0.16); this and the Level default of 0.61
# put the eight-note chord at velocity 127 at -3 dBFS. Was 2.5; x 0.9141 by the loudness rule (lautheit.json).
OUT_GAIN = 2.285
AUSKLANG_MS = 8000        # the voice keeps running this long after the gate falls: the longest Release
HIER = pathlib.Path(__file__).resolve().parent

# (id, name, min, max, log, default as a value in its own unit, format, unit)
K_ROHE = [
    ("pos", "Position", 0, 1, 0, 0.0, "percent", None),
    ("tempo", "Speed", -2, 2, 0, 1.0, "raw", "x"),
    ("rausch", "Noise", 0, 2, 0, 1.0, "raw", "x"),
    ("kipp", "Tilt", -1, 1, 0, 0.0, "raw", None),
    ("klang", "Sound", 0, len(DATEIEN) - 1, 0, 0, "raw", None),     # an index into DATEIEN; the panel shows it as a choice of names
    ("atk", "Attack", 0.5, 2000, 1, 5, "ms", None),
    ("dec", "Decay", 1, 4000, 1, 60, "ms", None),
    ("sus", "Sustain", 0, 1, 0, 0.8, "percent", None),
    ("rel", "Release", 1, 8000, 1, 300, "ms", None),
    ("cut", "Cutoff", 40, 20000, 1, 20000, "hz", None),
    ("res", "Resonance", 0, 1, 0, 0.0, "percent", None),
    ("lvl", "Level", 0, 1.22, 0, 0.61, "raw", "x"),     # the default 0.61 stays the middle of the knob (the `mitte` rule); the eight-note probe chord peaks under -3 dBFS there (tests/synth_phoenix.rs)
    ("tun", "Tune", -12, 12, 0, 0.0, "raw", "st"),
    ("morph", "Morph", 0, 1, 0, 0.0, "percent", None),
    ("klangb", "Sound B", 0, len(DATEIEN) - 1, 0, 1, "raw", None),
    ("spreiz", "Spread", -1, 1, 0, 0.0, "raw", None),
]
K = [(i + 1, *k) for i, k in enumerate(K_ROHE)]       # (nr, id, name, min, max, log, default, format, unit)
KK = {k[1]: k for k in K}
assert len(K) <= 64 and len(KK) == len(K), len(K)


def norm(kid, wert):
    """A value in the unit of the knob as the knob position 0..1."""
    _, _, _, lo, hi, log, *_ = KK[kid]
    assert lo <= wert <= hi, (kid, wert)
    return (math.log(wert / lo) / math.log(hi / lo)) if log else (wert - lo) / (hi - lo)


def vorgabe(kid):
    return norm(kid, KK[kid][6])


def graph():
    knoten, kanten = [], []

    def n(id, art, **w):
        knoten.append({"id": id, "art": art, **w})

    def e(a, b):
        kanten.append({"von": a, "nach": b})

    n("note", "note")
    n("tr", "transponiere")
    n("ph", "phoenix", dateien=DATEIEN, ausklang=AUSKLANG_MS)
    for nr, kid, name, lo, hi, log, d, _, _ in K:
        w = dict(id=kid, art="regler", nr=nr, min=lo, max=hi)
        if log:
            w["log"] = 1
        if kid == "lvl":
            w["mitte"] = d
        v = round(vorgabe(kid), 6)
        if v != 0.5 or kid == "lvl":
            w["vorgabe"] = v
        knoten.append(w)
    # envelope: the engine wants a value for a, d, s, r; the edges from the knobs (milliseconds, scaled to seconds) win
    n("env", "adsr", a=0.005, d=0.06, s=0.8, r=0.3)
    for p in "adr":
        n(f"{p}_s", "mul", b=0.001)
    n("vk_m", "mul", b=0.5)         # velocity curve 0.5 + 0.5 * velocity (the sampler instruments' default)
    n("vk", "add", b=0.5)
    n("lvl_g", "mul", b=OUT_GAIN)
    n("gain", "mul")
    for z in "lr":
        n(f"lp_{z}", "svf", pole=2)
        n(f"amp_{z}", "mul")
    n("aus", "ausgang")

    e("note.hz", "tr.hz"); e("tun.aus", "tr.st"); e("tr.aus", "ph.hz")
    e("note.trig", "ph.trig"); e("note.gate", "ph.gate")
    e("note.vel", "vk_m.a"); e("vk_m.aus", "vk.a"); e("vk.aus", "ph.vel")
    for src, dst in (("pos", "pos"), ("tempo", "tempo"), ("rausch", "rauschen"), ("kipp", "kipp"), ("klang", "klang"), ("morph", "morph"), ("klangb", "klang_b"), ("spreiz", "spreiz")):
        e(f"{src}.aus", f"ph.{dst}")
    e("note.gate", "env.gate"); e("note.trig", "env.trig")
    for p, kid in (("a", "atk"), ("d", "dec"), ("r", "rel")):
        e(f"{kid}.aus", f"{p}_s.a"); e(f"{p}_s.aus", f"env.{p}")
    e("sus.aus", "env.s")
    e("lvl.aus", "lvl_g.a"); e("lvl_g.aus", "gain.a"); e("env.aus", "gain.b")
    for z in "lr":
        e(f"ph.{z}", f"lp_{z}.x"); e("cut.aus", f"lp_{z}.cutoff"); e("res.aus", f"lp_{z}.reso")
        e(f"lp_{z}.tp", f"amp_{z}.a"); e("gain.aus", f"amp_{z}.b"); e(f"amp_{z}.aus", f"aus.{z}")
    # mod wheel: vibrato on the cent port of tr (0 at rest, +-35 cents at 5.5 Hz at full wheel; spec 2026-12-04-mod-wheel-vibrato)
    A.modrad({'knoten': knoten, 'kanten': kanten}, "tr.cent", "cent")
    # tr.cent had no edge and no value, so the join has no old term: say so with an explicit 0.0 (the port default) on mr_in.a
    next(x for x in knoten if x["id"] == "mr_in")["a"] = 0.0
    return {"format": "baukasten/2", "name": NAME, "stimmen": STIMMEN, "regler_namen": {str(x[0]): x[2] for x in K}, "knoten": knoten, "kanten": kanten}


# ---- panel -----------------------------------------------------------------------------------------------------------------
def ctl(kid, **w):
    nr, _, name, lo, hi, log, d, fmt, unit = KK[kid]
    if kid in ("klang", "klangb"):      # a choice of files: the selector stores the option i of n as i / (n - 1), the knob range 0..n-1 turns that back into the index
        c = {"id": f"c{nr}", "type": "selector", "label": name, "bind": {"param": f"k{nr}"}, "options": NAMEN, "default": int(d), "span": 2}
        c.update(w)
        return c
    c = {"id": f"c{nr}", "type": "knob", "label": name, "bind": {"param": f"k{nr}"}, "format": fmt, "default": round(vorgabe(kid), 6)}
    if unit:
        c["unit"] = unit
    elif fmt == "raw":
        c["einheitlos"] = True      # a pure number (Tilt, Sound): the unit rule of tests/devices_vollstaendig.test.mjs
    c.update(w)
    return c


def panel():
    def sek(id, title, ids, cols):
        return {"id": id, "title": title, "cols": cols, "controls": [ctl(i) for i in ids]}

    sektionen = [
        sek("sound", "SOUND", ["pos", "tempo", "rausch", "kipp", "klang"], 3),
        sek("morph", "MORPH", ["morph", "klangb", "spreiz"], 4),
        sek("pitch", "PITCH", ["tun"], 3),
        sek("envelope", "ENVELOPE", ["atk", "dec", "sus", "rel"], 4),
        sek("filter", "FILTER", ["cut", "res"], 3),
        sek("output", "OUTPUT", ["lvl"], 3),
    ]
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": NAME}, "title": TITEL, "akzent": "gruen", "front": ["k1", "k2", "k3", "k4", "k9", "k12"],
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
        z.append(f"| {nr} | {kid} | {name} | {lo} .. {hi}{' ' + unit if unit else ''}{' log' if log else ''} | {d} |")
    return "\n".join(z)


def main():
    if "--tabelle" in sys.argv:
        print(tabelle())
        return
    g = graph()
    schreibe_graph(HIER / "demos" / f"{NAME}.json", g)
    (HIER / "paneele" / f"{NAME}.json").write_text(json.dumps(panel(), indent=1, ensure_ascii=False) + "\n")
    print(g["name"], len(g["regler_namen"]), "knobs,", len(g["knoten"]), "nodes,", len(g["kanten"]), "edges")


if __name__ == "__main__":
    main()
