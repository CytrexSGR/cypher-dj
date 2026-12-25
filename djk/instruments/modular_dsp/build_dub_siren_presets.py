"""Factory presets of the Dub Siren (`dub-siren`). Run from this folder after changing the table: python3 build_dub_siren_presets.py"""
from presets_basis import schreibe_presets

# selector positions: Shape 1..5 (Triangle, Rise, Square, Random, Fall), Time index / 5 (1/16, 1/8, 3/16, 1/4, 3/8, 1/2), Mode index / 3 (Siren, Zap, Horn, Noise)
TRIANGLE, RISE, SQUARE, RANDOM, FALL = 1, 2, 3, 4, 5
T16, T8, T316, T4, T38, T2 = 0.0, 0.2, 0.4, 0.6, 0.8, 1.0
SIREN, ZAP, HORN, NOISE = 0.0, 1 / 3, 2 / 3, 1.0
NAMES = ("Pitch", "Rate", "Depth", "Shape", "Time", "Feedback", "Cutoff", "Spring", "Mode", "Wave", "Sweep", "Fall", "Release", "Drive", "Echo", "Level")


def v(*values):
    assert len(values) == len(NAMES)
    return dict(zip(NAMES, values))


DUB = ["dub", "dubstep", "dnb", "downtempo"]
P = {"dub-siren": ("fx", "texture", [
    #                    Pitch Rate Depth Shape    Time  Fbk   Cutoff Spring Mode   Wave Sweep Fall Release Drive Echo Level
    ("Dub Siren / Two Tone", v(0, 3.0, 5, SQUARE, T316, 0.6, 3200, 0.25, SIREN, 0.0, 0, 12, 0.35, 8, 0.45, 0.7),
     ["punchy", "warm", "wet"], DUB + ["jungle"], ["breakdown", "transition"], 3,
     "The classic two-tone wail on a square wave: hold the pad, let go and it falls away into the dotted-eighth echo."),
    ("Dub Siren / Rising Wail", v(0, 1.4, 14, RISE, T316, 0.65, 4200, 0.3, SIREN, 0.5, 0, 14, 0.5, 8, 0.45, 0.7),
     ["bright", "evolving", "wet"], DUB + ["jungle"], ["build", "breakdown"], 4,
     "A saw siren that keeps climbing and snaps back, the lift before a drop."),
    ("Dub Siren / Slow Sweep", v(-5, 0.45, 12, TRIANGLE, T38, 0.62, 2400, 0.45, SIREN, 1.0, 0, 12, 1.2, 4, 0.5, 0.75),
     ["smooth", "deep", "wet"], DUB + ["ambient"], ["intro", "breakdown"], 2,
     "A slow sine that swings up and down over a bar, long release and spring: the calm one under a valley."),
    ("Dub Siren / Fire Alarm", v(2, 11.0, 9, FALL, T16, 0.5, 5200, 0.15, SIREN, 0.5, 0, 24, 0.2, 14, 0.35, 0.84),
     ["aggressive", "bright", "dirty"], DUB + ["techno"], ["build", "drop"], 5,
     "Fast falling saw with drive, short release and a sixteenth echo, for the last bars before the drop."),
    ("Dub Siren / Bleep Computer", v(5, 8.0, 17, RANDOM, T8, 0.55, 6000, 0.2, SIREN, 0.0, 0, 6, 0.15, 6, 0.55, 0.55),
     ["thin", "bright", "evolving"], ["dnb", "techno", "electro", "dub"], ["build", "transition"], 3,
     "Random square bleeps that change eight times a second, chopped further by an eighth echo."),
    ("Dub Siren / Spin Up", v(-3, 2.0, 8, SQUARE, T316, 0.6, 3600, 0.25, SIREN, 0.0, 30, 18, 0.45, 9, 0.45, 0.76),
     ["evolving", "punchy", "wet"], DUB + ["techno"], ["build"], 4,
     "The wail gets faster the longer you hold it, about five times after four seconds: hold into the drop, let go on the one."),
    ("Dub Siren / Spin Down", v(3, 12.0, 8, TRIANGLE, T4, 0.65, 3000, 0.3, SIREN, 0.4, -30, 24, 0.9, 7, 0.45, 0.8),
     ["evolving", "warm", "wet"], DUB, ["outro", "breakdown"], 2,
     "Starts in a flutter and slows down to a moan, falls two octaves on release."),
    ("Dub Siren / Laser Zap", v(7, 4.0, 30, TRIANGLE, T316, 0.68, 7000, 0.2, ZAP, 0.5, 0, 0, 0.2, 10, 0.6, 1.0),
     ["bright", "punchy", "wet"], DUB + ["techno", "breaks"], ["drop", "transition"], 4,
     "One tap, one laser: a fast dive on a saw, the echo repeats it on the dotted eighth."),
    ("Dub Siren / Deep Drop Zap", v(-12, 0.7, 42, SQUARE, T38, 0.72, 2200, 0.35, ZAP, 1.0, 0, 0, 0.6, 6, 0.55, 0.93),
     ["deep", "dark", "wet"], DUB, ["transition", "outro"], 3,
     "A long sine dive from high down into the bass, dark repeats on the dotted quarter."),
    ("Dub Siren / Sound Horn", v(-2, 5.0, 4, TRIANGLE, T38, 0.55, 4800, 0.2, HORN, 0.5, 0, 3, 0.12, 14, 0.35, 0.92),
     ["aggressive", "thick", "dirty"], DUB + ["jungle"], ["drop", "build"], 5,
     "Brassy three-note horn with a scoop and drive, to tap twice on the turnaround."),
    ("Dub Siren / Noise Crash", v(0, 0.8, 18, FALL, T4, 0.6, 9000, 0.8, NOISE, 0.6, 0, 18, 1.6, 6, 0.5, 0.6),
     ["airy", "wide", "wet"], DUB + ["ambient"], ["drop", "transition"], 3,
     "A band of noise that crashes, sweeps down and washes through spring and echo, for the first beat of a new part."),
    ("Dub Siren / Echo Pip", v(12, 6.0, 0, SQUARE, T316, 0.88, 2600, 0.15, SIREN, 0.0, 0, 0, 0.04, 8, 0.9, 0.74),
     ["tight", "warm", "wet"], DUB + ["minimal"], ["breakdown", "transition"], 2,
     "A single short pip into a long echo, close to self-oscillation: one tap is a whole bar of dotted eighths."),
])}

if __name__ == "__main__":
    schreibe_presets(P, "2026-12-23T00:00:00.000Z", "Set by the knob ranges of the graph and measured offline (2026-12-23); not yet heard by a person.", erste=True)
