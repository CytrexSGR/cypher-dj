#!/usr/bin/env python3
"""Writes the eight factory presets of `lowline-stimme` (the bass voice of the Low Line build).

    python3 build_lowline_presets.py     # writes ../../ui/presets/factory/modular/lowline-stimme-*.preset.json

Each preset gives its knobs in the units of the knob table (lowline_vorgaben.KNOEPFE, names as the panel shows them); every other knob keeps its
default. The file holds the knobs of the panel (1..21, 23..25) normalised 0..1, so a later change of a default cannot change a preset. The knobs
26..31 are written by the roller with every note and stay out of the files. The names are neutral on purpose: they say what the preset shows.
A drone is a preset of this voice, not a second voice: long notes through the ordinary note path with Amp decay at its maximum.
"""
import json
import math
import pathlib

import lowline_vorgaben as V

ZIEL = pathlib.Path(__file__).resolve().parents[2] / "ui" / "presets" / "factory" / "modular"
TAB = {k[2]: k for k in V.KNOEPFE}
IM_PANEL = [k for k in V.KNOEPFE if k[0] <= 25]
DATUM = "2026-12-08T00:00:00.000Z"


def norm(name, wert):
    _, _, _, lo, hi, log, *_ = TAB[name]
    assert lo <= wert <= hi, (name, wert)
    return (math.log(wert / lo) / math.log(hi / lo)) if log else (wert - lo) / (hi - lo)


def vorgabe(name):
    return norm(name, TAB[name][6])


# name, overrides in knob units (Volume per preset: measured with lautheit_tabelle --presets against the target of lautheit.json),
# (art, unterart, charakter, genre, einsatz, energie), text (160 characters at most)
P = [
    ("Deep Saw Sub",
     {"Volume": 0.767, "Wave": 0, "Sub level": 0.8, "Cutoff": 0.3,
      "Resonance": 0.2, "Filter env amount": 0.35, "Filter decay": 0.25, "Amp decay": 0.6},
     ("bass", "sub", ["deep", "dark", "smooth"], ["deep_house", "techno"], ["drop", "mixdown"], 3),
     "A saw with the diode-pump sub an octave below it, the filter nearly closed: a round, dark low end that holds a long note."),
    ("Full Resonance",
     {"Volume": 0.638, "Wave": 0, "Cutoff": 0.3, "Resonance": 0.92,
      "Filter env amount": 0.6, "Filter decay": 0.3, "Amp decay": 0.45, "Accent": 0.0},
     ("bass", "acid", ["aggressive", "tight", "thin"], ["acid", "techno"], ["drop", "build"], 4),
     "The filter resonance almost at its limit: the corner whistles on every note and the envelope sweeps it through the saw."),
    ("Drive Half",
     {"Volume": 0.638, "Wave": 0, "Drive mix": 0.5, "Cutoff": 0.5,
      "Resonance": 0.35, "Filter env amount": 0.5, "Filter decay": 0.2, "Amp decay": 0.4,
      "Sub level": 0.3},
     ("bass", "analog", ["dirty", "thick", "punchy"], ["techno", "house"], ["drop", "mixdown"], 4),
     "Half of the signal goes through the input clamp: the peaks grow edges, the rest stays clean, the level stays level with the dry voice."),
    ("Audio Rate Mod",
     {"Volume": 0.841, "Wave": 0, "FM depth": 0.15, "Mod rate": 440.0,
      "Mod shape": 0, "Mod depth": 0.3, "Cutoff": 0.45, "Resonance": 0.4,
      "Filter env amount": 0.4, "Filter decay": 0.2, "Amp decay": 0.4},
     ("bass", "fm", ["metallic", "dirty", "evolving"], ["electro", "idm"], ["drop", "transition"], 4),
     "The mod LFO runs at audio rate and drives both the pitch (FM) and the cutoff: the saw gets side bands that follow the key."),
    ("Detune On",
     {"Volume": 0.902, "Wave": 0, "Detune": 0.5, "Sub level": 0.5,
      "Cutoff": 0.45, "Resonance": 0.25, "Filter env amount": 0.4, "Filter decay": 0.3,
      "Amp decay": 0.7},
     ("bass", "reese", ["wide", "thick", "warm"], ["deep_house", "house"], ["drop", "breakdown"], 3),
     "The two-line detune of the old chorus at half way: a slow beating shimmer around the note, a faint hiss under it."),
    ("Short Envelope",
     {"Volume": 1.462, "Wave": 1, "Cutoff": 0.25, "Resonance": 0.35,
      "Filter env amount": 0.75, "Filter decay": 0.08, "Amp decay": 0.1, "Sub level": 0.2},
     ("bass", "pluck", ["tight", "punchy", "dry"], ["techno", "tech_house"], ["drop"], 4),
     "Both envelopes at their short end: a clipped square pluck with a quick filter snap, made for eighth notes."),
    ("Accent Bass",
     {"Volume": 0.646, "Wave": 0, "Accent": 1.0, "Cutoff": 0.3,
      "Resonance": 0.6, "Filter env amount": 0.7, "Filter decay": 0.2, "Amp decay": 0.35,
      "Drive mix": 0.2},
     ("bass", "acid", ["aggressive", "punchy", "tight"], ["acid", "techno"], ["drop", "build"], 5),
     "Accent at the top: an accented note is louder, opens the filter further and snaps harder, and the roller sets it per step."),
    ("Low Drone",
     {"Volume": 0.804, "Wave": 0, "Sub level": 0.6, "Detune": 0.3,
      "Cutoff": 0.25, "Resonance": 0.3, "Filter env amount": 0.2, "Filter decay": V.TAU_HI,
      "Amp decay": V.TAU_HI, "Mod rate": 0.15, "Mod depth": 0.3},
     ("bass", "sub", ["deep", "dark", "evolving"], ["ambient", "downtempo"], ["intro", "breakdown"], 2),
     "Long notes through the ordinary note path with the amp decay at its maximum, a slow LFO on the cutoff and a little detune."),
]

ZIEL.mkdir(parents=True, exist_ok=True)
for name, ue, (art, unter, char, genre, eins, en), text in P:
    assert set(ue) <= set(TAB), set(ue) - set(TAB)
    assert len(text) <= 160, (name, len(text))
    werte = {f"knob{k[0]}": round(norm(k[2], ue[k[2]]) if k[2] in ue else vorgabe(k[2]), 5) for k in IM_PANEL}
    doc = {"schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": "lowline-stimme", "werte": werte,
           "beschreibung": {"art": art, "unterart": unter, "charakter": char, "genre": genre, "einsatz": eins, "energie": en, "text": text},
           "tags": ["lowline-stimme", "bass-voice"], "notiz": "Measured by render (2026-12-08); auditioned by the owner 2026-12-16 (Hoerbank).",
           "angelegt": DATUM, "geaendert": DATUM}
    (ZIEL / f"lowline-stimme-{name.lower().replace(' ', '-')}.preset.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
print(len(P), "presets in", ZIEL)
