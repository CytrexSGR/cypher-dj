#!/usr/bin/env python3
"""Writes the eight factory presets of Build Up (fx-build-up) into ui/presets/factory/modular/, one per named moment.
Settings are given in the units of the graph knobs; the length, roll and gap knobs as the names below.
Usage:  python3 build_buildup_presets.py   then   node ui/presets/tool.ts bauen   (from djk/) to regenerate presets/register.json.
"""
from presets_basis import schreibe_presets

GERAET = "fx-build-up"
DATUM = "2026-12-24T00:00:00.000Z"
NOTIZ = "Set by rendering against drums, bass and a chord at 134, 145 and 172 BPM (2026-12-24); no person has heard it yet."

BAR1, BAR2, BAR4, BAR8, BAR16, BAR32 = range(6)
ROLL_OFF, ROLL8, ROLL16, ROLL32 = range(4)
GAP_NONE, GAP_16TH, GAP_8TH, GAP_BEAT, GAP_BAR = range(5)


def preset(name, unterart, bars, filt, riser, roll, space, gap, curve, tone, charakter, genre, einsatz, energie, text):
    werte = {"Fire": 0, "Bars": bars, "Filter": filt, "Riser": riser, "Roll": roll, "Space": space, "Gap": gap, "Mix": 1.0, "Curve": curve, "Tone": tone}
    return "filter", unterart, (f"Build Up / {name}", werte, charakter, genre, einsatz, energie, text)


P = [
    preset("Schranz Snap", "sweep", BAR1, 0.75, 0.55, ROLL32, 0.15, GAP_16TH, 0.35, 0.0, ["aggressive", "tight", "bright"], ["schranz", "hard_techno"],
           ["build", "transition"], 5, "One bar between two phrases: the beat snaps thin, rolls into thirty-seconds and is back on the one."),
    preset("Techno Four", "sweep", BAR4, 0.6, 0.5, ROLL16, 0.35, GAP_8TH, 0.5, 0.0, ["punchy", "clean", "evolving"], ["techno", "tech_house"],
           ["build"], 3, "Four bars: low cut climbs, noise grows beside it, a short roll in the last bar and a breath before the drop."),
    preset("Peak Time", "sweep", BAR8, 0.7, 0.4, ROLL32, 0.45, GAP_BEAT, 0.6, 0.2, ["aggressive", "bright", "wide"], ["techno", "hard_techno", "rave"],
           ["build"], 5, "Eight bars with noise and a climbing tone, a roll up to thirty-seconds and one beat of air before the bass comes back."),
    preset("Hypnotic Sixteen", "highpass", BAR16, 0.2, 0.0, ROLL_OFF, 0.55, GAP_16TH, 0.65, 0.0, ["deep", "smooth", "subtle"], ["hypnotic", "minimal", "techno"],
           ["build", "breakdown"], 2, "Sixteen bars without a riser or a roll: the floor drains away slowly, the room grows, and the loop stays the loop."),
    preset("Long Break", "sweep", BAR32, 0.65, 0.45, ROLL16, 0.6, GAP_BEAT, 0.7, 0.2, ["evolving", "airy", "wet"], ["techno", "trance", "hard_techno"],
           ["breakdown", "build"], 4, "A full 32 bar break: fire it on the first bar, it thins, fills and rolls by itself and lands on the next phrase."),
    preset("Jungle Roll", "sweep", BAR8, 0.6, 0.35, ROLL32, 0.2, GAP_8TH, 0.45, 0.0, ["punchy", "tight", "dirty"], ["dnb", "jungle", "breaks"],
           ["build"], 5, "Eight bars at 170: the break thins out and rolls fast up to thirty-seconds, dry enough to stay sharp."),
    preset("Dub Space", "highpass", BAR4, 0.35, 0.0, ROLL_OFF, 0.95, GAP_8TH, 0.4, 0.0, ["deep", "wet", "warm"], ["dub", "dnb", "downtempo"],
           ["breakdown", "transition"], 2, "Only low cut and room, no noise and no roll: the bass lifts out and the echo of the room hangs over the gap."),
    preset("Gap Shock", "sweep", BAR2, 0.55, 0.6, ROLL16, 0.5, GAP_BAR, 0.45, 0.0, ["aggressive", "punchy", "wet"], ["schranz", "hard_techno", "rave"],
           ["build", "drop"], 5, "One bar of build, then a whole bar with only the tail of the room, and the drop hits out of the silence."),
]


def main():
    # one call per subtype: the table format of the shared writer carries one art and subtype per graph
    for art, unterart, zeile in P:
        schreibe_presets({GERAET: (art, unterart, [zeile])}, DATUM, NOTIZ, sortiert=True)


if __name__ == "__main__":
    main()
