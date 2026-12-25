#!/usr/bin/env python3
"""Writes the hard side's factory presets on devices that already exist: aggressive club acid on RAWLINE and the RB-338, steady LOWLINE
subs, and hoovers, screeches, rave stabs and hypnotic blips on `synth-mono` and `synth-neuro`.

    python3 build_hard_side_presets.py

A preset of a synth starts from a named factory preset of the same graph (or from the knob table's defaults on RAWLINE and LOWLINE)
and overrides knobs in the units of the knob (Hz, seconds, dB, semitones, amounts; `("pos", p)` sets the knob position itself).
Every knob of the device is written, so a later change of a default cannot change a preset.
"""
import json
import math
import pathlib

import lowline_vorgaben as LOW
import presets_basis as basis
import rawline_vorgaben as RAW

DATE = "2026-12-23T00:00:00.000Z"
NOTE = "Measured by offline render at 132, 145 and 170 BPM (2026-12-23); not heard by a person yet."
NOTE_RB = "Level and spectrum compared with the other RB-338 presets by offline render (2026-12-24); not heard by a person yet."
RB = basis.AUS.parent / "rb338"


def graph_reglers(graph):
    g = json.load(open(basis.HIER / "demos" / f"{graph}.json"))
    by_nr = {}
    for k in g["knoten"]:
        if k["art"] == "regler":
            by_nr.setdefault(k["nr"], k)
    return {name: (int(nr), by_nr[int(nr)]) for nr, name in g["regler_namen"].items()}


def schreibe(path, preset):
    path.write_text(json.dumps(preset, indent=1, ensure_ascii=False) + "\n")
    print("wrote", preset.get("graph", preset["geraet"]), preset["name"])


def modular(graph, name, slug_name, knobs, meta, tags):
    art, unterart, character, genres, uses, energy, text = meta
    assert len(text) <= 160, (name, len(text))
    # `lowline-stimme-*` and `rawline-stimme-*` name the designed base sets of the two voices; added presets go without the `-stimme`
    schreibe(basis.AUS / f"{graph.removesuffix('-stimme')}-{basis.slug(slug_name)}.preset.json",
             {"schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": graph, "werte": knobs,
              "beschreibung": {"art": art, "unterart": unterart, "charakter": character, "genre": genres, "einsatz": uses, "energie": energy,
                               "text": text},
              "tags": tags, "notiz": NOTE, "angelegt": DATE, "geaendert": DATE})


# ---------------------------------------------------------------------------------------------------------------- RAWLINE and LOWLINE

def table_position(row, value):
    lo, hi, log = row[3], row[4], row[5]
    assert lo <= value <= hi, (row[2], value, lo, hi)
    return round(math.log(value / lo) / math.log(hi / lo) if log else (value - lo) / (hi - lo), 5)


def sync_rate(beats):
    """The knob value (Hz) of a synced modulator that stands in the middle of the zone of `beats` per period."""
    zone = RAW.LFO_SYNC_BEATS.index(beats)
    lo, hi = RAW.LFO_RATE_HZ
    return lo * (hi / lo) ** ((zone + 0.5) / len(RAW.LFO_SYNC_BEATS))


def rawline():
    rows = {r[2]: r for r in RAW.KNOEPFE}
    shapes, targets = RAW.OPTIONEN[41], RAW.OPTIONEN[44]
    # the low band is cut so that the line leaves the floor to the kick
    base = {"Gate": 0.75, "Accent": 1.0, "Accent sweep": 1.0, "Volume": 0.75, "Echo mix": 0.0, "Low gain": -9.0}
    for name, werte, meta in [
        ("warehouse grind",
         {"Volume": 0.475, "Filter type": 1, "Cutoff floor": 0.12, "Cutoff": 0.18, "Resonance": 0.76, "Env mod": 0.45, "Decay": 0.5, "Bass": 0.55,
          "Density": 0.55, "Band mix": 0.8, "Band input": 6.0, "Low drive": 8.0, "Mid drive": 24.0, "High drive": 14.0, "High gain": -3.0,
          "Low gain": -6.0},
         ("bass", "acid", ["aggressive", "dark", "thick"], ["acid", "hard_techno", "schranz"], ["drop", "intro"], 4,
          "A low ladder line pressed and driven into a grinding growl, dark enough to sit under a hard kick.")),
        ("scream 155",
         {"Wave": 1, "Cutoff floor": 0.24, "Cutoff": 0.3, "Resonance": 0.91, "Env mod": 0.74, "Decay": 0.22, "Accent decay": 0.12,
          "Band mix": 0.6, "Mid drive": 18.0, "High drive": 28.0, "Echo mix": 0.16, "Echo feedback": 0.35, "Echo high cut": 3800.0,
          "Volume": 0.647},
         ("lead", "acid", ["aggressive", "bright", "dirty"], ["acid", "hard_techno", "rave"], ["drop", "build"], 5,
          "A screaming pulse line with a short sweep and a touch of echo, the peak voice over a 155 kick.")),
        ("filter story",
         {"Cutoff floor": 0.14, "Cutoff": 0.4, "Resonance": 0.83, "Env mod": 0.34, "Decay": 0.32, "Accent": 0.8, "Band mix": 0.35,
          "Mid drive": 16.0, "High drive": 14.0, "Mod 1 sync": 1, "Mod 1 rate": sync_rate(16.0), "Mod 1 shape": shapes.index("Tri"),
          "Mod 1 target": targets.index("Cutoff"), "Mod 1 depth": 0.35, "Mod 1 phase": 0.0},
         ("bass", "acid", ["aggressive", "evolving", "dirty"], ["acid", "hypnotic", "techno"], ["build", "drop"], 4,
          "The figure stays and the filter tells the story: the cutoff climbs and falls over four bars while the accents bite.")),
        ("square stomp",
         {"Volume": 0.718, "Wave": 1, "Filter type": 1, "Cutoff floor": 0.18, "Cutoff": 0.26, "Resonance": 0.7, "Env mod": 0.56, "Decay": 0.21,
          "Gate": 0.45, "Bass": 0.5, "Band mix": 0.7, "Low drive": 14.0, "Mid drive": 26.0, "High drive": 20.0},
         ("bass", "acid", ["aggressive", "punchy", "dirty"], ["schranz", "acid", "hard_techno"], ["drop"], 5,
          "Short square stabs with a heavy drive that stomp on the sixteenths, for schranz and hard tech lines.")),
        ("accent whip",
         {"Volume": 0.652, "Cutoff floor": 0.2, "Cutoff": 0.14, "Resonance": 0.89, "Env mod": 0.8, "Decay": 0.45, "Accent decay": 0.09, "Slide time": 0.08,
          "Treble": 6.0, "Band mix": 0.45, "Mid drive": 14.0, "High drive": 22.0},
         ("bass", "acid", ["aggressive", "bright", "punchy"], ["acid", "techno", "tech_house"], ["drop", "build"], 5,
          "Closed between the accents and wide open on them, so every accent cracks like a whip through the groove.")),
    ]:
        knobs = {f"knob{r[0]}": round(RAW.vorgabe_pos(r), 5) for r in RAW.KNOEPFE}
        for n, v in {**base, **werte}.items():
            knobs[f"knob{rows[n][0]}"] = table_position(rows[n], v)
        modular("rawline-stimme", name, name, knobs, meta, ["rawline-stimme", "acid-voice"])


def lowline():
    rows = {r[2]: r for r in LOW.KNOEPFE}
    steady = {"Detune": 0.0, "FM depth": 0.0, "Noise level": 0.0, "Mod depth": 0.0, "Sub mode": 0, "Mod sync": 0, "Filter mode": 0, "Accent": 0.0}
    for name, werte, meta in [
        ("Steady Roller",
         {"Wave": 0, "Sub level": 0.55, "Cutoff": 0.27, "Resonance": 0.12, "Filter env amount": 0.22, "Filter decay": 0.12,
          "Amp decay": 0.16, "Drive mix": 0.12, "Volume": 1.25},
         ("bass", "rolling", ["tight", "deep", "punchy"], ["tech_house", "techno", "minimal"], ["drop", "mixdown"], 3,
          "A steady rolling bass with a short decay and no movement in the low end, every note the same weight.")),
        ("Still Sine",
         {"Wave": 2, "Sub level": 0.5, "Cutoff": 0.45, "Resonance": 0.0, "Filter env amount": 0.0, "Filter decay": 0.3,
          "Amp decay": 1.2, "Drive mix": 0.0, "Volume": 1.27},
         ("bass", "sub", ["deep", "smooth", "clean"], ["minimal", "dub", "hypnotic"], ["drop", "mixdown"], 2,
          "A plain triangle sub that holds still: no detune, no sweep, no wobble, only the note.")),
        ("Square Floor",
         {"Wave": 1, "Sub level": 0.3, "Cutoff": 0.28, "Resonance": 0.1, "Filter env amount": 0.15, "Filter decay": 0.2,
          "Amp decay": 0.9, "Drive mix": 0.0, "Volume": 1.45},
         ("bass", "sub", ["dark", "deep", "tight"], ["techno", "hypnotic", "dnb"], ["drop", "intro"], 3,
          "A nearly closed square: a dark, hollow sub with firm edges that stays where it is under a long groove.")),
        ("Driven Offbeat",
         {"Wave": 0, "Sub level": 0.45, "Cutoff": 0.34, "Resonance": 0.18, "Filter env amount": 0.3, "Filter decay": 0.1,
          "Amp decay": 0.14, "Drive mix": 0.55, "Volume": 0.81},
         ("bass", "rolling", ["dirty", "punchy", "tight"], ["hard_techno", "schranz", "tech_house"], ["drop"], 4,
          "A short driven bass for the offbeats that reads on small speakers and leaves the downbeat to the kick.")),
    ]:
        knobs = {f"knob{r[0]}": round(LOW.vorgabe_pos(r), 5) for r in LOW.KNOEPFE}
        for n, v in {**steady, **werte}.items():
            knobs[f"knob{rows[n][0]}"] = table_position(rows[n], v)
        modular("lowline-stimme", name, name, knobs, meta, ["lowline-stimme", "bass-voice"])


# ------------------------------------------------------------------------------------------------------------------------ the synths

def synth(graph, base_slug, name, werte, meta):
    reglers = graph_reglers(graph)
    base = json.load(open(basis.AUS / f"{graph}-{base_slug}.preset.json"))["werte"]
    knobs = {f"knob{nr}": base.get(f"knob{nr}", regler.get("vorgabe", 0.5)) for nr, regler in sorted(reglers.values(), key=lambda v: v[0])}
    for knob, value in werte.items():
        nr, regler = reglers[knob]
        if isinstance(value, tuple):
            knobs[f"knob{nr}"] = value[1]
            continue
        lo, hi = sorted((regler["min"], regler["max"]))
        assert lo <= value <= hi, (name, knob, value, lo, hi)
        knobs[f"knob{nr}"] = basis.knopf_von(regler, value)
    modular(graph, name, name.split(" / ")[1] if " / " in name else name, knobs, meta, [graph])


def pos(p):
    return ("pos", p)


# synth-mono: everything that moves or colours by itself is off, a preset turns on what it uses
MONO = {"Noise": 0.0, "LFO cutoff": 0.1, "LFO pitch": 0.001, "LFO PWM": 0.005, "ModEnv to pitch": 0.0, "ModEnv to pwm": 0.0,
        "ModEnv to cutoff": 0.0, "LFO2 amount": 0.0, "Chorus": 0.0, "Delay mix": 0.0, "Reverb mix": 0.0, "Clean sub": 0.0, "Glide": 0.0,
        "Mode": pos(0.5), "Sync": pos(0.5), "Osc2 interval": 0.0, "Osc2 octave": pos(0.5), "Osc1 octave": pos(0.5)}
# synth-neuro: the same for the neuro voice
NEURO = {"LFO Amt": 0.0, "S&H Amt": 0.0, "FM Amt": 0.0, "Ring": 0.0, "Delay mix": 0.0, "Reverb mix": 0.0, "Osc2 level": 0.0,
         "LFO2 amount": 0.0, "Warp mode": 0.0, "Stack": 0.0, "Phase mod": 0.0, "Drift": 0.0, "Glide": 0.0, "Key follow": 1.0,
         "Fold Sym": 0.0}
TYPES = {"comb": 0.0, "notch": 1 / 6, "bandpass": 2 / 6, "lowpass": 0.5, "vowel": 4 / 6, "ms20": 5 / 6, "diode": 1.0}


def synths():
    hoover = {**MONO, "Osc1 wave": pos(0.5), "Osc2 wave": pos(0.5), "Pulse width": 0.22, "LFO rate": 5.5, "LFO shape": pos(0.0),
              "Osc mix": pos(0.55), "Sub": 0.6, "Sub wave": pos(0.5), "Osc2 detune": 24.0, "Chorus": 0.9, "Chorus mode": pos(1.0),
              "Filter type": pos(0.5), "Key track": 0.7, "Amp sustain": 0.95, "Release": 0.12, "Mode": pos(1.0), "Glide": pos(0.35)}
    # synth-mono has no output level: the loud presets are held in the window by little drive, velocity depth and a lower sustain
    synth("synth-mono", "acid-303", "Hoover / Mono Siren Rise",
          {**hoover, "Cutoff": pos(0.66), "Resonance": 0.2, "Env amount": 12.0, "Drive": 3.0, "Out drive": pos(0.0), "LFO PWM": 0.3,
           "ModEnv to pitch": -12.0, "ModEnv attack": 0.001, "ModEnv decay": 0.22, "ModEnv sustain": 0.0, "Amp sustain": 0.55,
           "Velocity depth": 2.0},
          ("lead", "mono", ["wide", "aggressive", "thick"], ["rave", "hard_techno", "techno"], ["drop", "build"], 5,
           "The rave hoover: detuned saw and moving pulse in a full chorus, every note scooping up into pitch."))
    synth("synth-mono", "acid-303", "Hoover / Mono Downer",
          {**hoover, "Cutoff": pos(0.52), "Resonance": 0.42, "Env amount": 24.0, "Decay": 0.7, "Drive": 3.0, "Out drive": pos(0.0),
           "LFO PWM": 0.12, "ModEnv to pitch": 7.0, "ModEnv attack": 0.001, "ModEnv decay": 0.6, "ModEnv sustain": 0.0,
           "Osc1 octave": pos(0.0), "Amp sustain": 0.65, "Velocity depth": 2.0},
          ("bass", "reese", ["dark", "dirty", "wide"], ["rave", "schranz", "hardstyle"], ["drop", "breakdown"], 4,
           "A low, sagging hoover that falls a fifth on every note, a dirty answer to the kick."))
    synth("synth-neuro", "classic-reese", "Hoover / Neuro Stack",
          {**NEURO, "Type": TYPES["lowpass"], "Cutoff": pos(0.62), "Resonance": 0.3, "Env Amt": 0.25, "Env Decay": 0.3, "Wave": pos(0.55),
           "Detune": 34.0, "Stack": 1.0, "Width": 0.55, "Fold": 2.0, "Drive": 5.0, "Sub": 0.25, "LFO Amt": 0.12, "Rate": pos(5 / 6),
           "LFO Shape": pos(1.0), "Amp sustain": 0.75, "Release": 0.12},
          ("lead", "poly", ["wide", "thick", "aggressive"], ["rave", "hard_techno", "hardstyle"], ["drop", "build"], 5,
           "Stacked octaves, wide and detuned with a fast shimmer: the hoover for a single long rave note."))

    screech = {**MONO, "Osc1 wave": pos(0.5), "Osc2 wave": pos(0.5), "Osc mix": pos(0.3), "Sub": 0.0, "Filter type": pos(0.75),
               "Key track": 1.0, "Amp sustain": 0.5, "Release": 0.08, "Velocity depth": 2.0}
    synth("synth-mono", "ms-20-screamer", "Screech / Mono Rising",
          {**screech, "Cutoff": pos(0.45), "Resonance": 0.94, "Env amount": 6.0, "Drive": 5.0, "Out drive": pos(0.0), "Sync": pos(0.0),
           "Osc2 interval": 7.0, "ModEnv to cutoff": 34.0, "ModEnv attack": 0.3, "ModEnv decay": 0.6, "ModEnv sustain": 1.0},
          ("lead", "sync", ["aggressive", "bright", "dirty"], ["hard_techno", "schranz", "rave"], ["build", "drop"], 5,
           "A synced scream that opens while the note is held, for the last bars before the drop."))
    synth("synth-mono", "ms-20-screamer", "Screech / Mono Bite",
          {**screech, "Cutoff": pos(0.55), "Resonance": 0.9, "Env amount": 30.0, "Decay": 0.14, "Filter sustain": 0.1, "Drive": 5.0,
           "Out drive": pos(0.0), "Pulse width": 0.35, "LFO rate": 14.0, "LFO shape": pos(0.0), "LFO cutoff": 9.0},
          ("lead", "mono", ["aggressive", "metallic", "tight"], ["schranz", "hard_techno", "techno"], ["drop"], 5,
           "A short, rattling screech with a fast wobble in the filter, made to answer the kick in sixteenths."))
    synth("synth-neuro", "fold-scream", "Screech / Fold Siren",
          {**NEURO, "Type": TYPES["ms20"], "Cutoff": pos(0.56), "Resonance": 0.72, "Env Amt": 0.5, "Env Decay": 0.4, "Fold": 24.0,
           "Drive": 10.0, "Wave": pos(0.7), "Detune": 16.0, "Sub": 0.1, "Width": 0.3, "LFO Amt": 0.7, "Rate": pos(1 / 6),
           "LFO Shape": pos(0.5), "Amp sustain": 0.95},
          ("lead", "fm", ["aggressive", "evolving", "bright"], ["hard_techno", "rave", "dnb"], ["build", "breakdown"], 5,
           "A folded screech that swings open and shut once a bar, a siren for the break."))

    # no sub: the chorus would spread it into a wide low end
    stab = {**MONO, "Osc mix": pos(0.5), "Osc1 wave": pos(0.5), "Osc2 wave": pos(0.0), "Sub": 0.0, "Sub wave": pos(0.5),
            "Filter type": pos(0.5), "Filter sustain": 0.0, "Amp sustain": 0.0, "Release": 0.12, "Key track": 0.5, "Delay time": 310.0,
            "Delay feedback": 0.38, "Delay mix": 0.22}
    synth("synth-mono", "acid-303", "Stab / Rave Fifth",
          {**stab, "Cutoff": pos(0.55), "Resonance": 0.25, "Env amount": 34.0, "Decay": 0.18, "Amp decay": 0.5,
           "Osc2 interval": 7.0, "Osc2 detune": 14.0, "Chorus": 0.5, "Chorus mode": pos(0.5), "Drive": 14.0, "Out drive": pos(0.35)},
          ("pluck", "stab", ["punchy", "wide", "aggressive"], ["rave", "hard_techno", "techno"], ["drop", "build"], 4,
           "A hard fifth stab with a short echo, one hit per bar says rave."))
    synth("synth-neuro", "classic-reese", "Stab / Minor Warehouse",
          {**NEURO, "Type": TYPES["lowpass"], "Cutoff": pos(0.56), "Resonance": 0.4, "Env Amt": 0.8, "Env Decay": 0.18, "Wave": pos(0.55),
           "Detune": 22.0, "Stack": 2.0, "Width": 0.45, "Fold": 0.0, "Drive": 18.0, "Sub": 0.35, "Amp decay": 0.45, "Amp sustain": 0.0,
           "Release": 0.14, "Delay time": 340.0, "Delay feedback": 0.45, "Delay mix": 0.3, "Reverb mix": 0.14},
          ("pluck", "stab", ["dark", "wide", "wet"], ["hypnotic", "techno", "dub"], ["drop", "breakdown"], 3,
           "A dark octave and fifth stab that falls into its own echo, for hypnotic and dub techno offbeats."))

    blip = {**MONO, "Sub": 0.0, "Osc mix": pos(0.0), "Filter sustain": 0.0, "Amp sustain": 0.0, "Release": 0.05, "Key track": 0.8}
    synth("synth-mono", "acid-303", "Blip / Hypnotic Drop",
          {**blip, "Osc1 wave": pos(0.0), "Filter type": pos(0.25), "Cutoff": pos(0.42), "Resonance": 0.72, "Env amount": 40.0,
           "Decay": 0.05, "Amp decay": 0.18, "Drive": 14.0, "Delay time": 340.0, "Delay feedback": 0.48, "Delay mix": 0.34,
           "Ping-pong": pos(1.0)},
          ("pluck", "synth", ["tight", "wet", "clean"], ["hypnotic", "minimal", "techno"], ["drop", "breakdown"], 2,
           "A small round blip that bounces between the sides in dotted eighths, one note is enough for a pattern."))
    synth("synth-neuro", "goa-zap", "Blip / FM Click",
          {**NEURO, "Type": TYPES["lowpass"], "Cutoff": pos(0.72), "Resonance": 0.55, "Env Amt": 0.6, "Env Decay": 0.06, "FM Amt": 0.45,
           "FM Ratio": 19.0, "Fold": 0.0, "Drive": 24.0, "Sub": 0.35, "Wave": pos(0.0), "Detune": 12.0, "Width": 0.2, "Amp decay": 0.14,
           "Amp sustain": 0.0, "Release": 0.04, "Delay time": 207.0, "Delay feedback": 0.42, "Delay mix": 0.26},
          ("pluck", "synth", ["metallic", "tight", "airy"], ["hypnotic", "minimal", "tech_house"], ["drop", "intro"], 2,
           "A glassy FM blip with a short echo, a repeating sparkle above a dry kick."))
    synth("synth-neuro", "goa-zap", "Blip / Comb Knock",
          {**NEURO, "Type": TYPES["comb"], "Cutoff": pos(0.45), "Resonance": 0.7, "Env Amt": 0.35, "Env Decay": 0.1, "Fold": 6.0,
           "Drive": 24.0, "Sub": 0.35, "Wave": pos(0.3), "Detune": 9.0, "Width": 0.15, "Amp decay": 0.18, "Amp sustain": 0.0,
           "Release": 0.05, "Delay time": 310.0, "Delay feedback": 0.4, "Delay mix": 0.2, "Reverb mix": 0.1},
          ("pluck", "synth", ["dry", "metallic", "punchy"], ["hypnotic", "schranz", "techno"], ["drop", "transition"], 3,
           "A tuned wooden knock from the comb filter, percussion that still has a pitch."))


# ------------------------------------------------------------------------------------------------------------------------ the RB-338

def rb338():
    for name, slug_name, werte, meta, tags in [
        ("Razor Square", "razor-square",
         {"lautstaerke": 0.7, "wellenform": True, "cutoff": 260, "resonanz": 0.89, "env_mod": 0.72, "decay": 0.22, "accent": 1.0},
         ("bass", "acid", ["aggressive", "tight", "dirty"], ["acid", "hard_techno", "schranz"], ["drop", "build"], 5,
          "A hollow square with short hard sweeps and full accent: cuts through a distorted kick."), ["acid", "square"]),
        ("Grind Low", "grind-low",
         {"wellenform": False, "cutoff": 150, "resonanz": 0.82, "env_mod": 0.42, "decay": 0.26, "accent": 0.95},
         ("bass", "acid", ["aggressive", "dark", "punchy"], ["acid", "techno", "hard_techno"], ["drop", "intro"], 4,
          "A nearly closed saw line that only the accents tear open, menacing and low."), ["acid", "low"]),
        ("Driving Accent", "driving-accent",
         {"wellenform": False, "cutoff": 620, "resonanz": 0.8, "env_mod": 0.55, "decay": 0.42, "accent": 1.0},
         ("lead", "acid", ["aggressive", "bright", "punchy"], ["acid", "tech_house", "techno"], ["drop"], 4,
          "A half open saw with strong accents that pushes a tech house or techno groove forward."), ["acid", "accent"]),
    ]:
        art, unterart, character, genres, uses, energy, text = meta
        schreibe(RB / f"{slug_name}.preset.json",
                 {"schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "rb338", "werte": {"lautstaerke": 0.93, "tune": 0, **werte},
                  "beschreibung": {"art": art, "unterart": unterart, "charakter": character, "genre": genres, "einsatz": uses,
                                   "energie": energy, "text": text},
                  "tags": tags, "notiz": NOTE_RB, "angelegt": DATE, "geaendert": DATE})


def main():
    rawline()
    lowline()
    synths()
    rb338()


if __name__ == "__main__":
    main()
