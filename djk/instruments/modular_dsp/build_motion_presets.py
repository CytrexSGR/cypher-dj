#!/usr/bin/env python3
"""Writes the factory presets of Filter Motion (ten) and Pump (six) into ui/presets/factory/modular/.
Settings are given in physical units (Hz, semitones, dB, shares 0..1) and as the option texts of the selectors, and turned into knob positions
with the ranges of the graphs in demos/. The Output values are set by the level rule (an effect about as loud as the dry signal), measured on the
drum and chord loops of 2026-12-23.
Usage:  python3 build_motion_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from build_motion import BANDS, MOTION, PUMP, PUMP_RATES, RIDE_BARS, RIDE_MODES, STEP_NAMES, TYPES
from presets_basis import schreibe_presets

DATUM = "2026-12-23T00:00:00.000Z"
NOTIZ = "Set from the musical job and measured on rendered loops (2026-12-23); not yet heard by a person."


def motion(steps, *, cutoff, reso, depth, gate=0.0, glide=0.1, drive=6.0, type="Ladder", rate="1/16", length=16, ride=0, ride_depth=48,
           ride_bars=16, ride_reso=0.0, ride_mode="Once", mix=1.0, output=0.0):
    """All 32 knobs by name. `steps` fills the whole row of sixteen; of a shorter pattern only the first `length` steps play."""
    assert len(steps) == 16, len(steps)
    values = {"Cutoff": cutoff, "Resonance": reso, "Depth": depth, "Ride": ride, "Ride depth": ride_depth, "Gate": gate, "Glide": glide,
              "Drive": drive, "Type": TYPES.index(type), "Step length": STEP_NAMES.index(rate), "Steps": length - 3,
              "Ride bars": RIDE_BARS.index(ride_bars), "Mix": mix, "Output": output, "Ride reso": ride_reso,
              "Ride mode": RIDE_MODES.index(ride_mode)}
    values.update({f"Step {i + 1}": v for i, v in enumerate(steps)})
    return values


def pump(*, depth, rate="1/4", curve=0.5, hold=0.0, offset=0.0, band="All", crossover=200, mix=1.0, output=0.0):
    return {"Depth": depth, "Rate": PUMP_RATES.index(rate), "Curve": curve, "Hold": hold, "Offset": offset, "Band": BANDS.index(band),
            "Crossover": crossover, "Mix": mix, "Output": output}


def bar(four):
    """A figure of four steps repeated over the sixteen."""
    return list(four) * 4


ACID = [0.1, 0.3, 0.85, 0.2, 0.15, 0.4, 1.0, 0.25, 0.1, 0.3, 0.75, 0.35, 0.2, 0.55, 0.95, 0.45]
OFFBEAT = bar([0.0, 0.25, 1.0, 0.35])
CREEP = bar([0.8, 0.1, 0.5, 0.2])
DUB = [0.0, 0.08, 0.22, 0.42, 0.62, 0.8, 0.94, 1.0, 0.94, 0.8, 0.62, 0.42, 0.22, 0.08, 0.0, 0.0]
GATE = [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1]
WOBBLE = [1.0, 0.75, 0.45, 0.2, 0.05, 0.2, 0.55, 0.85, 1.0, 0.6, 0.25, 0.05, 0.45, 0.8, 0.3, 0.05]
THREE = [1.0, 0.35, 0.1] + [0.0] * 13
TWELVE = [0.9, 0.2, 0.35, 0.15, 0.55, 0.2, 0.4, 0.15, 0.7, 0.25, 0.3, 0.1] + [0.0] * 4
TEAR = bar([0.3, 0.55, 0.3, 0.75])

FILTERS = [
    ("Filter Motion / acid offbeat", motion(ACID, type="Diode", cutoff=260, reso=0.78, depth=40, glide=0.3, drive=10, output=-4.0),
     ["aggressive", "dirty", "bright"], ["acid", "techno", "hardstyle", "hard_techno"], ["build", "drop"], 4,
     "Acid diode ladder with high resonance and a little glide, off-beats tearing open: for a riff that stays the same while the filter talks."),
    ("Filter Motion / three against four", motion(THREE, cutoff=320, reso=0.6, depth=38, length=3, glide=0.2, drive=7, output=1.0),
     ["evolving", "thick"], ["techno", "minimal", "tech_house", "hypnotic"], ["build", "drop", "breakdown"], 3,
     "Three steps of a sixteenth against the four of the kick: the accent walks through the bar and lands on the one again every third bar."),
    ("Filter Motion / rolling offbeat", motion(OFFBEAT, cutoff=520, reso=0.3, depth=36, glide=0.35, drive=4, output=1.8),
     ["warm", "punchy"], ["tech_house", "house", "techno"], ["drop", "build"], 3,
     "Opens on every third sixteenth and shuts on the beat, round and not resonant: makes a bass or a stab loop roll around the kick."),
    ("Filter Motion / hypnotic twelve", motion(TWELVE, type="Band", cutoff=420, reso=0.55, depth=30, length=12, glide=0.15, drive=6, output=-1.0),
     ["subtle", "thin", "evolving"], ["hypnotic", "minimal", "techno"], ["intro", "breakdown", "build"], 2,
     "A narrow band that moves in a figure of twelve sixteenths, three beats against the bar: quiet, constant change under a loop."),
    ("Filter Motion / trance gate", motion(GATE, type="SEM", cutoff=4200, reso=0.2, depth=14, gate=1.0, glide=0.06, drive=3, output=0.7),
     ["tight", "bright"], ["trance", "hardstyle", "techno", "rave"], ["breakdown", "build"], 4,
     "Gate at full: chops pads and chords into a sixteenth pattern with soft edges, the open steps a little brighter."),
    ("Filter Motion / dub sweep", motion(DUB, type="SEM", cutoff=180, reso=0.7, depth=50, rate="1/8", glide=1.0, drive=5, output=-4.5),
     ["deep", "warm", "evolving"], ["dub", "dnb", "downtempo", "minimal"], ["breakdown", "intro", "transition"], 2,
     "One slow rise and fall over two bars with a singing resonance, smooth between the steps: for chords, skanks and echo tails."),
    ("Filter Motion / half-time wobble", motion(WOBBLE, cutoff=110, reso=0.62, depth=56, rate="1/8", glide=0.7, drive=12, gate=0.15, output=-1.0),
     ["dark", "thick", "aggressive"], ["dnb", "dubstep", "breaks"], ["drop"], 4,
     "Two bars of driven slow swells in half time over 170 BPM drums, the gate leaning on the shut steps: for a held bass or reese."),
    ("Filter Motion / tear open", motion(TEAR, type="Diode", cutoff=170, reso=0.6, depth=16, ride_depth=62, ride_bars=4, ride_reso=0.45, drive=9, output=-2.5),
     ["aggressive", "dark", "evolving"], ["acid", "techno", "hardstyle", "hard_techno", "rave"], ["build", "transition"], 5,
     "Low and nervous until Ride is on: from the next bar it tears open in four bars, resonance rising, and switched off it is shut at once."),
    ("Filter Motion / long creep", motion(CREEP, cutoff=500, reso=0.8, depth=24, glide=0.5, ride_depth=48, ride_bars=64, ride_reso=0.35, drive=8),
     ["evolving", "warm"], ["acid", "techno", "minimal", "hypnotic"], ["build", "intro"], 3,
     "A singing ladder that keeps the line open enough to play as it is; with Ride on it creeps further open over 64 bars: one long arc."),
    ("Filter Motion / eight bar breath", motion(bar([0.2, 0.5, 0.9, 0.4]), cutoff=230, reso=0.45, depth=22, ride=1, ride_depth=46,
                                                ride_bars=8, ride_mode="Up/down", drive=6, output=1.5),
     ["smooth", "evolving", "warm"], ["techno", "tech_house", "house"], ["intro", "drop", "breakdown"], 3,
     "Repeats by itself: the ride opens for four bars and closes for four, locked to the phrase, with a sixteenth figure inside."),
]

PUMPS = [
    ("Pump / quarter breathe", pump(depth=0.7, curve=0.5, output=2.5),
     ["smooth", "transparent"], ["house", "tech_house", "techno"], ["breakdown", "build", "drop"], 2,
     "Dips on every beat and comes back evenly: keeps a pad or a whole loop breathing when the kick is out."),
    ("Pump / hard slam", pump(depth=1.0, curve=0.85, hold=0.12, output=4.0),
     ["aggressive", "punchy", "tight"], ["hardstyle", "techno", "hard_techno", "schranz"], ["drop", "build"], 5,
     "Full depth, stays down and rushes up late: stabs, noise and rumble slam against the beat at 150 and more."),
    ("Pump / off-beat only", pump(depth=1.0, curve=0.3, hold=0.45, output=3.0),
     ["tight", "punchy", "dry"], ["tech_house", "house", "minimal"], ["drop"], 3,
     "Silent for the first half of every beat, then open: a chord or a loop speaks only on the off-beat."),
    ("Pump / low end only", pump(depth=0.95, curve=0.6, hold=0.08, band="Low", crossover=170, output=-3.0),
     ["deep", "clean"], ["techno", "tech_house", "dnb"], ["drop", "mixdown", "transition"], 3,
     "Only what lies under 170 Hz gets out of the way of the beat, the rest stays still: for a bass or a record under your own kick, 3 dB down."),
    ("Pump / dotted roll", pump(depth=0.8, rate="1/8.", curve=0.45, output=2.5),
     ["evolving", "soft"], ["dnb", "downtempo", "minimal", "dub"], ["breakdown", "transition"], 2,
     "A dip every dotted eighth, three against four: echo tails and dub chords start to roll."),
    ("Pump / bar swell", pump(depth=0.92, rate="1 bar", curve=0.8, output=3.0),
     ["airy", "evolving"], ["techno", "trance", "ambient"], ["breakdown", "intro", "build"], 2,
     "Falls away on the one and swells up through the whole bar: a reversed breath for pads, noise and risers."),
]


def main():
    schreibe_presets({MOTION: ("filter", "sweep", FILTERS)}, DATUM, NOTIZ, erste=True, sortiert=True)
    schreibe_presets({PUMP: ("compressor", "sidechain", PUMPS)}, DATUM, NOTIZ, erste=True, sortiert=True)


if __name__ == "__main__":
    main()
