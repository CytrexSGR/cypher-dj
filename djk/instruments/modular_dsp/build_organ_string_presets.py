#!/usr/bin/env python3
"""Writes the organ and string machine sounds that need no device of their own, as factory presets of devices that exist:

  synth-hydra   a percussive house organ, an organ bass and a reggae organ bubble (DX7 algorithm 32: six parallel sine carriers as drawbars,
                a short third-harmonic operator as percussion, a fixed-frequency burst as key click)
  synth-poly    two string machine sources (bright and dark saws)
  fx-chor-drei  the three-phase ensemble that turns them into a string machine when it sits on the insert

The rotary speaker is the existing `fx-rotor` (presets Rotor / chorale and Rotor / fast spin).
Usage:  python3 build_organ_string_presets.py   then   node ui/presets/tool.ts bauen   (from djk/).
"""
import json
import pathlib

from build_hydra_presets import STILL, dx, norm, op, vorgabe
from build_hydra import K, NAME as HYDRA

HIER = pathlib.Path(__file__).resolve().parent
WERK = HIER.parents[1] / "ui" / "presets" / "factory" / "modular"
DATUM = "2026-12-23T00:00:00.000Z"
NOTIZ = "Measured by render (2026-12-23); not yet heard by a person."


def schreibe(name, graph, werte, art, unterart, charakter, genre, einsatz, energie, text, tags):
    assert 10 <= len(text) <= 160, (name, len(text))
    slug = f"{graph}-" + name.split(" / ")[1].lower().replace(" ", "-")
    doc = {"schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": graph, "werte": werte,
           "beschreibung": {"art": art, "unterart": unterart, "charakter": charakter, "genre": genre, "einsatz": einsatz, "energie": energie,
                            "text": text},
           "tags": tags, "notiz": NOTIZ, "angelegt": DATUM, "geaendert": DATUM}
    (WERK / f"{slug}.preset.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
    print("wrote", graph, name)


# ---- organ on synth-hydra -------------------------------------------------------------------------------------------------------------
def zug(o, verh, pegel, r=0.03):
    """A drawbar: a sine carrier that stands while the key is down."""
    return op(o, verh=verh, pegel=pegel, d=1, s=1, r=r)


# operator 4 carries the key click (it has a fixed frequency and its own feedback knob, so it can be noisy); 1, 2, 3, 5 are drawbars, 6 percussion
ORGEL = [
    ("Hydra / House Organ",
     {**STILL, "algo": dx(32), "atk": 0.001, "vol": 0.5, "chorus": 0.25, "width": 1.6, "drift": 0.1, "vsens": 0.2,
      **zug(1, 0.5, 0.55), **zug(2, 1, 0.8), **zug(3, 2, 0.5), **zug(5, 1.5, 0.22),
      **op(6, verh=3, pegel=0.42, d=0.22, s=0, r=0.05),                     # percussion: the third harmonic, gone in a fifth of a second
      **op(4, fixhz=2600, pegel=0.22, rueck=1, d=0.02, s=0, r=0.02)},       # key click
     ("keys", "organ", ["punchy", "bright"], ["house", "tech_house", "garage"], ["drop", "build"], 4,
      "Percussive house organ: drawbar sines, third-harmonic percussion and key click; play short notes on the off-beat.")),
    ("Hydra / Organ Bass",
     # played one low note at a time: the level is set on that (tests/organ_bass.rs), not on the eight-note chord bound, which an
     # organ of eight voices would reach 10 dB under the other basses (listed in lautheit.json)
     {**STILL, "algo": dx(32), "atk": 0.001, "vol": 1.0, "f_cut": 2400, "chorus": 0.0, "width": 1.0, "drift": 0.0, "vsens": 0.25,
      **zug(1, 0.5, 0.85), **zug(2, 1, 1.0), **zug(3, 1.5, 0.14),
      **op(6, verh=3, pegel=0.24, d=0.14, s=0, r=0.04), **op(5, verh=2, pegel=0.24, d=0.45, s=0.3, r=0.04),
      **op(4, fixhz=1800, pegel=0.16, rueck=1, d=0.02, s=0, r=0.02)},
     ("bass", "fm", ["warm", "punchy", "dry"], ["house", "garage", "deep_house"], ["drop"], 3,
      "Organ bass: low drawbars with a short percussion and click, mono and dry; play it low and short.")),
    ("Hydra / Organ Bubble",
     {**STILL, "algo": dx(32), "atk": 0.001, "vol": 0.47, "f_cut": 5000, "chorus": 0.6, "width": 2.0, "drift": 0.3, "vsens": 0.3,
      **zug(1, 1, 0.75, r=0.025), **zug(2, 2, 0.55, r=0.025), **zug(3, 3, 0.32, r=0.025), **zug(5, 4, 0.2, r=0.025),
      **op(6, verh=6, pegel=0.14, d=0.08, s=0, r=0.02),
      **op(4, fixhz=3200, pegel=0.18, rueck=1, d=0.02, s=0, r=0.02)},
     ("keys", "organ", ["tight", "warm"], ["breaks", "downtempo", "dnb"], ["drop", "intro"], 2,
      "Reggae organ bubble: upper drawbars with click that stop with the key; add the fx-rotor for a slow or fast speaker.")),
]


def hydra():
    for name, ue, (art, unter, char, genre, eins, en, text) in ORGEL:
        assert set(ue) <= {k[1] for k in K}, set(ue) - {k[1] for k in K}
        werte = {f"knob{k[0]}": round(norm(k[1], ue[k[1]]) if k[1] in ue else vorgabe(k[1]), 5) for k in K}
        schreibe(name, HYDRA, werte, art, unter, char, genre, eins, en, text, [HYDRA, "fm", "organ"])


# ---- string machine: synth-poly source + three-phase ensemble ------------------------------------------------------------------------
# knob positions of synth-poly (GERAET-synth-poly.md): 1 cutoff 30..12000 log, 5 attack 3 ms..3 s log, 6 release 30 ms..6 s log,
# 16 high-pass 8..600 Hz log. Everything not named here is taken from the Detroit strings preset.
# 7 chorus stays low: the built-in chorus widens the bass too (at 0.85 the side below 120 Hz came 2 dB under the mid); the ensemble on the
# insert gives the width (tests/string_presets.rs).
POLY = [
    ("Poly / String Machine",
     {1: 0.78, 3: 0.0, 4: 0.36, 5: 0.66, 6: 0.66, 7: 0.3,9: 0.0, 10: 0.5, 11: 0.5, 12: 0.22, 13: 0.62, 14: 0.0, 15: 0.0, 16: 0.66,
      24: 0.0, 25: 0.3, 27: 0.0, 28: 0.35},
     (["warm", "wide", "smooth"], ["techno", "deep_house", "dnb"], ["breakdown", "intro"], 2,
      "Full keyboard strings, thin bright saws with a slow swell; Triple Chorus / String Ensemble on the insert widens them.")),
    ("Poly / String Machine Dark",
     {1: 0.68, 3: 0.0, 4: 0.36, 5: 0.74, 6: 0.74, 7: 0.3,9: 0.0, 10: 0.5, 11: 0.5, 12: 0.15, 13: 0.62, 14: 0.2, 15: 0.0, 16: 0.55,
      24: 0.0, 25: 0.2, 27: 0.0, 28: 0.35},
     (["dark", "wide", "soft"], ["dnb", "downtempo", "techno"], ["breakdown", "intro"], 2,
      "Dark string bed for drum and bass and dub: slow swell, long tail, low-passed; Triple Chorus / String Ensemble widens it.")),
]


def poly():
    # every knob of the graph is written out: the graph's own default (0.5 when it names none), over it the Detroit strings, over that ours
    graph = json.loads((HIER / "demos" / "synth-poly.json").read_text())
    vorgaben = {f"knob{k['nr']}": k.get("vorgabe", 0.5) for k in graph["knoten"] if k["art"] == "regler"}
    basis = {**vorgaben, **json.loads((WERK / "synth-poly-detroit-strings.preset.json").read_text())["werte"]}
    for name, aenderungen, (char, genre, eins, en, text) in POLY:
        werte = {key: basis[key] for key in sorted(basis, key=lambda s: int(s[4:]))}
        werte.update({f"knob{nr}": v for nr, v in aenderungen.items()})
        schreibe(name, "synth-poly", werte, "pad", "strings", char, genre, eins, en, text, ["synth-poly"])


# ---- the ensemble: Chorale mode runs a slow and a fast three-phase modulation at once (0.37 and 3.7 times Rate) -----------------------
ENSEMBLE = {1: 0.6, 2: 0.54, 3: 0.3, 4: 0.3, 5: 0.3, 6: 0.47, 7: 0.0, 8: 0.5, 9: 0.5, 10: 0.5, 11: 0.56, 12: 1.0, 13: 0.0, 14: 0.0}


def ensemble():
    schreibe("Triple Chorus / String Ensemble", "fx-chor-drei", {f"knob{n}": v for n, v in ENSEMBLE.items()}, "modulation", "chorus",
             ["wide", "warm", "evolving"], ["techno", "deep_house", "dnb"], ["breakdown", "intro"], 2,
             "A string ensemble for saw strings: three voices 120 degrees apart, a slow and a fast wobble at once, kept gentle.",
             ["fx-chor-drei"])


def main():
    hydra()
    poly()
    ensemble()


if __name__ == "__main__":
    main()
