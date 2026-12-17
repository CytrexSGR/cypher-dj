#!/usr/bin/env python3
"""Writes the three factory presets of the Fine Pitch (fx-feinpitch): `vocal-double`, `synced-slapback` and `pitch-dive`, into
ui/presets/factory/modular/. Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/
(the first regler of each knob number is the one that carries the range; Pitch Mix is given as the knob position itself: 0 = A only,
0.5 = both, 1 = B only; Flex and Tempo Sync as Off / On and Off / Sync).
Usage:  python3 build_feinpitch_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import json

from build_pitch_roh_presets import DATUM
from presets_basis import AUS, HIER, knopf_von

GERAET = "fx-feinpitch"
SELEKTOREN = {"Flex": {"Off": 0.0, "On": 1.0}, "Tempo Sync": {"Off": 0.0, "Sync": 1.0}}
KNOPF_DIREKT = {"Pitch Mix"}
NOTEN = 6   # the Delay knob picks one of six note values in Sync: the zone centre of note i is (i + 0.5) / 6

# name -> (settings by knob name, character, genre, use, energy, text); in Sync the Delay values are note indices 0..5 (1/16, 1/8, 1/8 dotted, 1/4, 1/4 dotted, 1/2)
P = {
    "vocal-double": (
        {"Mix": 0.5, "Pitch Mix": 0.5, "Pitch A": 14, "Pitch B": 14, "Delay A": 18, "Delay B": 26, "Mod Depth": 3, "Mod Rate": 0.4, "Feedback": 0,
         "Tone": 12000, "Flex": "Off", "Tempo Sync": "Off"},
        ["wide", "thin", "subtle"], ["house", "electro", "breaks"], ["mixdown", "intro"], 2,
        "A 14 cent up, B 14 cent down, 18 and 26 ms, a slow 3 cent drift, mix 50 %; a wide double without chorus wobble that fattens a vocal or a lead."),
    "synced-slapback": (
        {"Mix": 0.35, "Pitch Mix": 0.5, "Pitch A": 8, "Pitch B": 10, "Delay A": 1, "Delay B": 3, "Mod Depth": 0, "Mod Rate": 1, "Feedback": 0.25,
         "Tone": 5000, "Flex": "Off", "Tempo Sync": "Sync"},
        ["wide", "warm", "subtle"], ["house", "techno", "electro"], ["build", "drop"], 3,
        "Delay A on 1/8 and B on 1/4, both a few cent off pitch, feedback 25 %, tone 5 kHz, mix 35 %; a slap that follows the tempo and slowly spreads."),
    "pitch-dive": (
        {"Mix": 0.5, "Pitch Mix": 0.5, "Pitch A": 50, "Pitch B": 50, "Delay A": 120, "Delay B": 180, "Mod Depth": 4, "Mod Rate": 0.3, "Feedback": 0.8,
         "Tone": 3500, "Flex": "Off", "Tempo Sync": "Off"},
        ["dark", "evolving", "wet"], ["ambient", "idm", "downtempo"], ["breakdown", "transition"], 3,
        "A climbs and B sinks by 50 cent on every round trip, 120 and 180 ms, feedback 80 %, tone 3.5 kHz; hit Flex for a doubled dive on a snare or an effect."),
}


def slug(name):
    return name.lower().replace(" ", "-")


def main():
    g = json.load(open(HIER / "demos" / f"{GERAET}.json"))
    reglers = {}
    for k in g["knoten"]:
        if k["art"] == "regler":
            reglers.setdefault(k["nr"], k)      # the first regler of a knob number carries the range
    namen = {v: int(k) for k, v in g["regler_namen"].items()}
    for name, (werte, charakter, genre, einsatz, energie, text) in P.items():
        assert len(text) <= 160, (name, len(text))
        assert set(werte) == set(namen), (name, set(werte) ^ set(namen))
        sync = werte["Tempo Sync"] == "Sync"
        knoepfe = {}
        for n, v in werte.items():
            if n in SELEKTOREN:
                w = SELEKTOREN[n][v]
            elif n in KNOPF_DIREKT:
                w = v
            elif sync and n in ("Delay A", "Delay B"):
                w = round((v + 0.5) / NOTEN, 4)
            else:
                w = knopf_von(reglers[namen[n]], v)
            knoepfe[f"knob{namen[n]}"] = w
        d = {
            "schema": 1, "name": f"Fine Pitch / {name}", "geraet_typ": "instrument", "geraet": "baukasten", "graph": GERAET,
            "werte": dict(sorted(knoepfe.items())),
            "beschreibung": {"art": "delay", "unterart": "simple", "charakter": charakter, "genre": genre, "einsatz": einsatz, "energie": energie, "text": text},
            "tags": [GERAET],
            "notiz": "Set by the knob ranges of the graph (2026-12-05); auditioned by the owner 2026-12-16 (Hoerbank).",
            "angelegt": DATUM, "geaendert": DATUM,
        }
        (AUS / f"{GERAET}-{slug(name)}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
        print("wrote", GERAET, name)


if __name__ == "__main__":
    main()
