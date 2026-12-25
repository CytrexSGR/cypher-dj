"""Factory presets of the Shift Echo (`fx-shift-echo`). Run from this folder after changing the table: python3 build_shift_echo_presets.py"""
import math

from presets_basis import schreibe_presets

# Time index / 6: 1/32, 1/16, 1/8, 3/16, 1/4, 3/8, 1/2
T32, T16, T8, T316, T4, T38, T2 = (i / 6 for i in range(7))
NAMES = ("Time", "Feedback", "Shift", "Mix", "Ring", "Ring freq", "Low cut", "High cut", "Drive", "Duck", "Split")


def hz(shift_hz):
    """The Shift knob's value for a shift in Hz (shift = 500 * s^3)."""
    return math.copysign(abs(shift_hz / 500) ** (1 / 3), shift_hz)


def v(time, fbk, shift_hz, mix, ring, ringf, low, high, drive, duck, split):
    return dict(zip(NAMES, (time, fbk, hz(shift_hz), mix, ring, ringf, low, high, drive, duck, split)))


DUB = ["dub", "dubstep", "dnb", "techno"]
P = {"fx-shift-echo": ("delay", "dub", [
    #                                 Time  Fbk   ShiftHz Mix  Ring Ringf Low  High  Drive Duck Split
    ("Shift Echo / Barely Moving", v(T316, 0.55, 0.7, 0.214, 0.0, 300, 150, 5000, 4, 0.3, 0.0),
     ["warm", "subtle", "wet"], DUB + ["minimal"], ["breakdown", "transition"], 2,
     "Dotted eighth with 0.7 Hz of shift: the repeats drift slowly against each other and step back while the input plays."),
    ("Shift Echo / Rising Dub", v(T316, 0.68, 14, 0.269, 0.0, 300, 220, 3200, 8, 0.4, 0.0),
     ["dark", "evolving", "wet"], DUB, ["breakdown", "transition"], 3,
     "Every repeat climbs by 14 Hz, dark and driven; a chord or a snare rises out of the mix."),
    ("Shift Echo / Sinking Tape", v(T38, 0.7, -11, 0.281, 0.0, 300, 90, 2600, 10, 0.3, 0.0),
     ["dark", "warm", "wet"], DUB + ["downtempo"], ["breakdown", "outro"], 2,
     "Dotted quarter, each repeat 11 Hz lower and more saturated: the tail sags into the floor."),
    ("Shift Echo / Split Wide", v(T8, 0.62, 4, 0.269, 0.0, 300, 250, 7000, 3, 0.2, 1.0),
     ["wide", "airy", "wet"], ["techno", "minimal", "dnb", "dub"], ["build", "breakdown"], 3,
     "Left climbs while right sinks, on the eighth: hats and stabs open into stereo, the lows stay in the middle."),
    ("Shift Echo / Metal Echo", v(T16, 0.66, 230, 0.269, 0.0, 300, 300, 8000, 8, 0.2, 0.3),
     ["metallic", "bright", "aggressive"], ["techno", "hardstyle", "acid"], ["build", "drop"], 4,
     "A large shift on the sixteenth turns a rim or an acid note into a spiralling metal tail."),
    ("Shift Echo / Ring Bell", v(T4, 0.6, 2, 0.258, 0.87, 540, 200, 6000, 4, 0.3, 0.0),
     ["metallic", "wet", "evolving"], ["techno", "electro", "dubstep"], ["breakdown", "transition"], 3,
     "Quarter echo through the ring modulator at 540 Hz: the repeats ring like struck metal, the dry hit stays clean."),
    ("Shift Echo / Barber Up", v(T32, 0.92, 0.45, 0.333, 0.0, 300, 120, 9000, 3, 0.0, 0.0),
     ["evolving", "airy", "thin"], ["techno", "minimal", "trance"], ["build", "breakdown"], 4,
     "Very short time, high feedback, half a hertz upwards: a comb that seems to rise for ever on hats, noise or a whole loop."),
    ("Shift Echo / Barber Down", v(T32, 0.92, -0.45, 0.333, 0.0, 300, 120, 9000, 3, 0.0, 0.0),
     ["evolving", "deep", "wet"], ["techno", "minimal", "trance"], ["breakdown", "outro"], 3,
     "The same endless comb, falling: it pulls down under a break until you take the mix out."),
])}

if __name__ == "__main__":
    schreibe_presets(P, "2026-12-23T00:00:00.000Z", "Set by the knob ranges of the graph and measured offline (2026-12-23); not yet heard by a person.", erste=True)
