"""Factory presets of the Old Sampler (`fx-old-sampler`). Run from this folder after changing the table: python3 build_old_sampler_presets.py"""
from presets_basis import schreibe_presets

NAMES = ("Rate", "Bits", "Drive", "Filter", "Wobble", "Dust", "Width", "Mix")


def v(*values):
    assert len(values) == len(NAMES)
    return dict(zip(NAMES, values))


G = "fx-old-sampler"
# digital converter sounds
CRUNCH = {G: ("saturation", "bitcrush", [
    #                                      Rate   Bits Drive Filter Wobble Dust Width Mix
    ("Old Sampler / Twelve Bit Drums", v(17000, 12, 10, 12000, 0.05, 0.0, 1.0, 1.0),
     ["punchy", "warm", "thick"], ["techno", "tech_house", "house", "hard_techno", "schranz"], ["drop", "mixdown"], 4,
     "For the drum loop as a whole: a little weight, softer top, the grit of a 12 bit box."),
    ("Old Sampler / Break Crunch", v(14000, 9, 12, 10000, 0.05, 0.05, 0.75, 1.0),
     ["dirty", "punchy", "aggressive"], ["dnb", "jungle", "breaks", "hard_techno", "rave"], ["drop", "build"], 4,
     "Chopped breaks and hard loops: rough highs, dense middle, narrower picture."),
    ("Old Sampler / Eight Bit Bite", v(9000, 7, 5, 17000, 0.0, 0.0, 0.8, 1.0),
     ["bright", "dirty", "metallic"], ["acid", "rave", "schranz", "electro"], ["build", "transition"], 5,
     "Folded highs on purpose, so hats and stabs start to ring: ride Rate down into a build."),
    ("Old Sampler / Telephone Voice", v(6500, 8, 11, 3600, 0.1, 0.2, 0.0, 1.0),
     ["mono", "thin", "dirty"], ["techno", "dub", "house", "breaks"], ["intro", "breakdown", "transition"], 2,
     "A voice or a hook pushed far back into one small speaker, before it comes back whole."),
    ("Old Sampler / Parallel Grit", v(8000, 6, 18, 9000, 0.0, 0.0, 1.0, 0.35),
     ["thick", "dirty", "punchy"], ["techno", "hard_techno", "tech_house", "dnb"], ["drop", "mixdown"], 3,
     "A crushed, saturated copy under the clean loop: thicker and grainier, the kick keeps its front."),
])}
# worn tape sounds
TAPE = {G: ("saturation", "tape", [
    ("Old Sampler / Muffled Loop", v(18000, 12, 9, 2400, 0.12, 0.12, 1.0, 1.0),
     ["dark", "soft", "warm"], ["house", "deep_house", "hypnotic", "downtempo"], ["intro", "breakdown"], 2,
     "The loop from behind a wall, to open with the Filter knob when the drop comes."),
    ("Old Sampler / Worn Cassette", v(30000, 11, 9, 7000, 0.55, 0.3, 0.6, 1.0),
     ["warm", "evolving", "dirty"], ["dub", "downtempo", "hypnotic", "dnb"], ["breakdown", "intro"], 2,
     "Swimming pitch, dull top and hiss: chords, pads and voices like an old copy of a copy."),
    ("Old Sampler / Dusty Stab", v(22000, 12, 7, 5000, 0.22, 0.6, 1.0, 1.0),
     ["warm", "deep", "dirty"], ["dub", "techno", "deep_house", "hypnotic"], ["drop", "breakdown"], 3,
     "Stabs that sound lifted off a worn record: ticks and hiss breathe with every hit."),
])}

if __name__ == "__main__":
    for P in (CRUNCH, TAPE):
        schreibe_presets(P, "2026-12-24T00:00:00.000Z", "Set by the knob ranges of the graph and measured offline (2026-12-24); not yet heard by a person.", erste=True)
