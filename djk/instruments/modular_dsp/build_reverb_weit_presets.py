#!/usr/bin/env python3
"""Writes the three factory presets of the Cypher Vast device (fx-hall-weit: `cathedral`, `swell`, `drone`) into ui/presets/factory/modular/.
Settings are given in physical units and turned into knob positions with the ranges of the graph in demos/ (the first knob node of each number is
the one the panel shows; Decay is the bipolar -1 .. +1 value).
Usage:  python3 build_reverb_weit_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
import math

from presets_basis import schreibe_presets

DATUM = "2026-12-05T00:00:00.000Z"


def knopf_von(reglerknoten, wert):
    """Inverse of the regler mapping (centre value at 0.5, each half linear or geometric)."""
    lo, hi, log = reglerknoten["min"], reglerknoten["max"], bool(reglerknoten.get("log"))
    mitte = reglerknoten.get("mitte", (lo + hi) / 2 if not log else math.sqrt(lo * hi))
    if wert == mitte:
        return 0.5
    von, bis, off, span = (lo, mitte, 0.0, 0.5) if (wert - mitte) * (lo - mitte) > 0 else (mitte, hi, 0.5, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + span * min(max(t, 0.0), 1.0), 4)


ALLE0 = {"Mod depth": 0.3, "Mod rate": 0.5, "Resonance": 0.707, "Freeze": 0, "Kill": 0}
# device -> (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])
P = {
    "fx-hall-weit": ("reverb", "hall", [
        ("Vast / cathedral", {**ALLE0, "Mix": 0.4, "Decay": 0.75, "Size": 2.0, "Predelay": 80, "Low": -3, "High": -6, "Mod depth": 0.5, "Mod rate": 0.3, "Feedback": 0.4},
         ["soft", "wide", "deep"], ["ambient", "downtempo", "deep_house"], ["breakdown", "intro"], 2,
         "A large soft hall: decay about 12 s, size 2, 80 ms pre-delay, highs taken down 6 dB, slow loop modulation, mix 40 %."),
        ("Vast / swell", {**ALLE0, "Mix": 0.5, "Decay": -0.7, "Size": 1.5, "Predelay": 0, "Low": 0, "High": -3, "Mod depth": 0.3, "Mod rate": 0.2, "Feedback": 0.2, "Resonance": 1.0},
         ["evolving", "wet", "smooth"], ["ambient", "trance", "breaks"], ["build", "transition"], 3,
         "The left half of Decay: the tail is played backward and swells towards a peak about two seconds after each hit, mix 50 %."),
        ("Vast / drone", {**ALLE0, "Mix": 0.4, "Decay": 0.9, "Size": 3.0, "Predelay": 40, "Low": 3, "High": -9, "Mod depth": 0.0, "Mod rate": 0.0, "Feedback": 1.0, "Resonance": 1.5},
         ["dark", "deep", "thick"], ["ambient", "downtempo", "minimal"], ["breakdown", "intro"], 2,
         "Feedback at the top and no modulation: the tail hardly ends, dark and thick; press Freeze to hold it with the input muted."),
    ]),
}


def main():
    schreibe_presets(P, DATUM, "Set by the knob ranges of the graph (2026-12-05); auditioned by the owner 2026-12-16 (Hoerbank).", erste=True, sortiert=True, knopf=knopf_von)


if __name__ == "__main__":
    main()
