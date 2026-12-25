"""Factory presets of the Tape Dub (`fx-tape-dub`). Run from this folder after changing the table: python3 build_tape_dub_presets.py"""
from presets_basis import schreibe_presets

# Heads index / 6: 1, 2, 1+2, 3, 2+3, 1+3, All
H1, H2, H12, H3, H23, H13, ALL = (i / 6 for i in range(7))
NAMES = ("Time", "Feedback", "Send", "Heads", "Tone", "Spring", "Mix", "Drive", "Wow", "Low cut")


def v(*values):
    assert len(values) == len(NAMES)
    return dict(zip(NAMES, values))


DUB = ["dub", "dubstep", "dnb", "downtempo"]
P = {"fx-tape-dub": ("delay", "tape", [
    #                            Time  Fbk   Send Heads Tone  Spring Mix  Drive Wow  Low cut
    ("Tape Dub / Dotted Dub", v(0.75, 0.62, 1.0, H3, 2800, 0.3, 0.333, 8, 0.25, 160),
     ["warm", "dark", "wet"], DUB + ["techno", "jungle"], ["breakdown", "transition"], 3,
     "One head on the dotted eighth with saturation and a little spring: the dub echo for snares, stabs and voice."),
    ("Tape Dub / Three Head Roll", v(0.75, 0.55, 1.0, ALL, 3600, 0.25, 0.333, 6, 0.2, 180),
     ["warm", "wide", "wet"], DUB + ["breaks", "jungle"], ["build", "breakdown"], 4,
     "All three heads on the 16th, 8th and dotted 8th: one hit becomes a rolling pattern."),
    ("Tape Dub / Slap Back", v(0.375, 0.3, 1.0, H23, 5000, 0.15, 0.194, 5, 0.15, 120),
     ["punchy", "tight", "wet"], DUB + ["tech_house"], ["drop", "mixdown"], 3,
     "Short double slap that stays in the groove and thickens drums or voice without washing them out."),
    ("Tape Dub / Howl Edge", v(1.0, 0.97, 1.0, H2, 2200, 0.35, 0.409, 12, 0.35, 200),
     ["dirty", "evolving", "aggressive"], DUB + ["techno"], ["build", "transition"], 5,
     "Feedback at the edge: one word keeps coming back, gets grittier and hangs on long after the phrase."),
    ("Tape Dub / Deep Spring", v(1.5, 0.68, 1.0, H13, 1600, 0.75, 0.409, 6, 0.3, 90),
     ["deep", "dark", "wet"], DUB + ["ambient"], ["breakdown", "intro"], 2,
     "Long slow repeats, rolled off and drowned in the spring: the tail for a valley."),
    ("Tape Dub / Worn Tape", v(0.5, 0.6, 1.0, H12, 2000, 0.3, 0.362, 16, 0.85, 220),
     ["dirty", "warm", "wet"], ["dub", "downtempo", "dubstep", "breaks"], ["intro", "breakdown", "transition"], 3,
     "Heavy wow and drive: the repeats wobble out of tune and crumble like an old loop."),
])}

if __name__ == "__main__":
    schreibe_presets(P, "2026-12-23T00:00:00.000Z", "Set by the knob ranges of the graph and measured offline (2026-12-23); not yet heard by a person.", erste=True)
