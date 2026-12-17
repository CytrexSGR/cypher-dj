#!/usr/bin/env python3
"""Writes the eight factory presets of `rawline-stimme` (the acid voice of the Raw Line build, [D23]).

    python3 build_rawline_presets.py     # writes ../../ui/presets/factory/modular/rawline-stimme-*.preset.json

Each preset gives its knobs in the units of the knob table (`rawline_vorgaben.KNOEPFE`, names as the panel shows them); every other knob keeps its default. The
file holds the knobs of the panel normalised 0..1, so a later change of a default cannot change a preset. The latched knobs 17, 25 and 26 are written by the
machine with every note and stay out of the files. The names are the ones of [D23] and say what the preset shows. "acid mid" is the default setting of the voice
(k2, k3, k4, k9, k10) with the floor, the env mod and the resonance lowered to meet spec row 9, and the volume trimmed. Every Volume is set on the typical
16-step line of tests/rawline_stimme.rs (-21.4 LUFS +-2, guarded by tests/rawline_werkspresets.rs); the `ausnahmen` entries of `lautheit.json` only carry the
general rule, whose reference phrase (two held 2 s notes) reads these short notes quiet. The pattern sets that belong to the presets are in
`ui/presets/factory/modular/rawline-stimme-muster.txt` (machine text).
"""
import json
import math
import pathlib

import rawline_vorgaben as V

ZIEL = pathlib.Path(__file__).resolve().parents[2] / "ui" / "presets" / "factory" / "modular"
TAB = {k[2]: k for k in V.KNOEPFE}
IM_PANEL = [k for k in V.KNOEPFE if not k[7]]                   # the latched knobs 17, 25, 26 are the machine's
DATUM = "2026-12-14T00:00:00.000Z"


def norm(name, wert):
    _, _, _, lo, hi, log, *_ = TAB[name]
    assert lo <= wert <= hi, (name, wert)
    return (math.log(wert / lo) / math.log(hi / lo)) if log else (wert - lo) / (hi - lo)


def vorgabe(name):
    return norm(name, TAB[name][6])


def sync_rate(zone):
    """The rate (Hz) in the middle of zone `zone` (0..7) of a synced Mod rate knob: the zone picks `LFO_SYNC_BEATS[zone]` beats per period."""
    lo, hi = V.LFO_RATE_HZ
    return lo * (hi / lo) ** ((zone + 0.5) / len(V.LFO_SYNC_BEATS))


# name, overrides in knob units (Volume per preset: measured), (art, unterart, charakter, genre, einsatz, energie), text (160 characters at most)
P = [
    ("acid mid",
     {"Volume": 0.494, "Cutoff floor": 0.0, "Cutoff": 0.05, "Env mod": 0.3, "Resonance": 0.8, "Bass": 0.6},
     ("bass", "acid", ["punchy", "dirty", "tight"], ["acid", "techno"], ["drop", "build"], 4),
     "A saw through the diode filter, resonance at 80 percent and a deep sweep: a crisp, singing line, the accented steps bite and climb."),
    ("rubber low",
     {"Volume": 1.256, "Filter type": 1, "Cutoff floor": 0.1, "Cutoff": 0.1, "Env mod": 0.2, "Decay": 0.7, "Accent": 0.35, "Bass": 1.0,
      "Layer level": 1.0, "Layer tune": -12.0,
      "Treble": -4.0, "Resonance": 0.35, "Gate": 0.8, "Accent sweep": 0.6, "Slide time": 0.12, "Amp decay": 0.6, "Amp release": 0.06},
     ("bass", "analog", ["deep", "soft", "thick"], ["deep_house", "house"], ["drop", "mixdown"], 3),
     "The ladder nearly closed, a second layer an octave below and the bass up: a fat, dark, rubbery low line with a slow slide."),
    ("scream accent",
     {"Volume": 0.752, "Cutoff floor": 0.1, "Cutoff": 0.25, "Resonance": 0.85, "Env mod": 0.4, "Decay": 0.35, "Accent": 1.0, "Accent decay": 0.9,
      "Accent sweep": 1.0, "Treble": 3.0, "Density": 0.35, "Slide time": 0.05, "Amp decay": 1.2},
     ("bass", "acid", ["aggressive", "bright", "dirty"], ["acid", "techno", "hardstyle"], ["drop", "build"], 5),
     "Resonance high and the accent knob full: every accented step jumps up in level and the filter sweep climbs on, the rest stays tight."),
    ("wide stack",
     {"Volume": 0.766, "Wave": 2, "Layer level": 1.0, "Layer tune": -12.0, "Layer detune": 8.0, "Unison voices": 7, "Unison spread": 1.0,
      "Cutoff floor": 0.0, "Cutoff": 0.1, "Resonance": 0.6, "Env mod": 0.3, "Bass": 0.6, "Treble": 2.0, "Echo time": 5, "Echo mix": 0.2,
      "Echo feedback": 0.35, "Echo width": 1.0, "Amp decay": 1.5},
     ("bass", "reese", ["wide", "thick", "bright"], ["trance", "progressive"], ["drop", "build"], 4),
     "A drifting saw, a layer an octave below and seven wide unison voices, a short echo behind: a heavy, dark, very wide stack."),
    ("band crunch",
     {"Volume": 0.275, "Cutoff floor": 0.0, "Cutoff": 0.05, "Resonance": 0.8, "Env mod": 0.35, "Accent": 0.6, "Density": 0.2, "Bass": 0.6,
      "Band mix": 0.85, "Band input": 6.0, "Band character": 0.8, "Band resonator": 0.6, "Low drive": 10.0, "Mid drive": 22.0, "High drive": 16.0,
      "Low gain": 2.0, "Mid gain": 3.0, "High gain": -4.0, "Split low": 600.0, "Split high": 2800.0, "Amp decay": 1.5},
     ("bass", "acid", ["dirty", "aggressive", "thick"], ["techno", "electro"], ["drop", "mixdown"], 5),
     "The three band drive at 85 percent with the mid band pushed hardest: the low end stays round, the mids bite, the top is held back."),
    ("duck pump",
     {"Volume": 0.091, "Cutoff floor": 0.2, "Cutoff": 0.2, "Resonance": 0.65, "Bass": 0.5, "Amp decay": 2.5, "Echo mix": 0.15,
      "Mod 1 rate": sync_rate(3), "Mod 1 depth": 0.8, "Mod 1 shape": 5, "Mod 1 sync": 1, "Mod 1 mode": 0, "Mod 1 target": 5},
     ("bass", "rolling", ["punchy", "tight", "dark"], ["house", "tech_house"], ["drop", "mixdown"], 4),
     "Mod 1 as a duck on the volume once per beat, locked to the tempo: the long note drops out on every quarter and swells back before the next."),
    ("chop lead",
     {"Volume": 0.26, "Wave": 1, "Cutoff floor": 0.2, "Cutoff": 0.25, "Resonance": 0.6, "Env mod": 0.45, "Decay": 0.3, "Accent": 0.7, "Treble": 4.0,
      "Layer level": 0.3, "Layer tune": 12.0, "Unison voices": 3, "Unison spread": 0.5, "Echo time": 7, "Echo mix": 0.25, "Echo feedback": 0.4,
      "Amp decay": 0.6, "Mod 1 rate": sync_rate(4), "Mod 1 depth": 0.6, "Mod 1 shape": 7, "Mod 1 sync": 1, "Mod 1 mode": 0, "Mod 1 target": 5},
     ("lead", "acid", ["bright", "tight", "punchy"], ["techno", "trance", "tech_house"], ["build", "drop"], 4),
     "A pulse with a thin octave layer, the volume chopped four times per two beats by Mod 1 and a dotted echo: a stuttering, bright lead."),
    ("dub echo",
     {"Volume": 1.65, "Cutoff floor": 0.0, "Cutoff": 0.2, "Resonance": 0.6, "Env mod": 0.35, "Amp decay": 0.8, "Echo time": 8, "Echo mix": 0.5,
      "Echo feedback": 0.75, "Echo low cut": 100.0, "Echo high cut": 3600.0, "Echo width": 1.0,
      "Mod 1 rate": 0.25, "Mod 1 depth": 0.25, "Treble": 3.0, "Mod 1 shape": 0, "Mod 1 sync": 0, "Mod 1 target": 1},
     ("bass", "sub", ["deep", "wet", "dark"], ["downtempo", "deep_house", "dubstep"], ["breakdown", "intro"], 2),
     "Short notes into a quarter note echo with high feedback, low and high cut and a slow sine on the cutoff: sparse hits that trail off."),
]


def dokument(eintrag):
    """The preset file (JSON text) of one row of `P`."""
    name, ue, (art, unter, char, genre, eins, en), text = eintrag
    assert set(ue) <= set(TAB), set(ue) - set(TAB)
    assert len(text) <= 160, (name, len(text))
    werte = {f"knob{k[0]}": round(norm(k[2], ue[k[2]]) if k[2] in ue else vorgabe(k[2]), 5) for k in IM_PANEL}
    doc = {"schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": "rawline-stimme", "werte": werte,
           "beschreibung": {"art": art, "unterart": unter, "charakter": char, "genre": genre, "einsatz": eins, "energie": en, "text": text},
           "tags": ["rawline-stimme", "acid-voice"], "notiz": "Measured by render (2026-12-14); auditioned by the owner 2026-12-16 (Hoerbank).",
           "angelegt": DATUM, "geaendert": DATUM}
    return json.dumps(doc, indent=1, ensure_ascii=False) + "\n"


def datei(name):
    return ZIEL / f"rawline-stimme-{name.replace(' ', '-')}.preset.json"


def main():
    assert [p[0] for p in P] == V.WERKSPRESETS_D23
    ZIEL.mkdir(parents=True, exist_ok=True)
    for eintrag in P:
        datei(eintrag[0]).write_text(dokument(eintrag))
    print(len(P), "presets in", ZIEL)


if __name__ == "__main__":
    main()
