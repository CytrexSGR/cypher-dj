"""Factory presets of Engine Room (`engine-room`). Run from this folder after changing the table: python3 build_engine_room_presets.py"""
from presets_basis import schreibe_presets

NAMES = ("Motor", "Load", "Relay", "Steam", "Metal", "Distance", "Movement", "Sub", "Rise", "Fall", "Level")


def v(*values):
    assert len(values) == len(NAMES)
    return dict(zip(NAMES, values))


P = {"engine-room": ("pad", "atmosphere", [
    #                    Motor Load Relay Steam Metal Dist  Move  Sub   Rise Fall Level
    ("Engine Room / Idle Hall", v(0.6, 0.15, 0.25, 0.2, 0.35, 0.6, 0.4, 0.0, 2.0, 5.0, 3.5),
     ["dark", "subtle", "wide"], ["techno", "ambient", "minimal"], ["intro", "outro"], 1,
     "The hall at rest: a quiet hum, a few relays, a hit far off; hold one low key under an intro."),
    ("Engine Room / Night Shift", v(0.68, 0.38, 0.55, 0.3, 0.35, 0.35, 0.4, 0.0, 0.6, 3.0, -2.5),
     ["dark", "tight", "warm"], ["techno", "minimal", "tech_house"], ["intro", "transition", "breakdown"], 3,
     "Steady work: relays ticking sixteenths close by, the motor behind; the floor between two tracks."),
    ("Engine Room / Overload", v(0.85, 0.92, 0.8, 0.8, 0.65, 0.2, 0.85, 0.3, 6.0, 1.5, -6.0),
     ["aggressive", "dirty", "evolving"], ["techno", "trance"], ["build", "breakdown"], 5,
     "The machine strains: driven motor that shudders in sixteenths, steam and ticks everywhere, for a build."),
    ("Engine Room / Tunnel", v(0.6, 0.25, 0.2, 0.15, 0.8, 0.93, 0.7, 0.25, 3.0, 8.0, 1.5),
     ["deep", "wet", "airy"], ["techno", "ambient", "dnb"], ["breakdown", "intro"], 2,
     "Everything far down a long tunnel: metal hits with long rooms, little detail up close."),
    ("Engine Room / Power Plant", v(0.9, 0.55, 0.12, 0.2, 0.2, 0.35, 0.3, 0.6, 3.0, 4.0, -7.0),
     ["thick", "warm", "deep"], ["techno", "dnb"], ["intro", "breakdown"], 3,
     "A heavy hum with its own sub for the break with the kick out; turn Sub down when the kick is in."),
    ("Engine Room / Relay Room", v(0.52, 0.2, 1.0, 0.1, 0.15, 0.12, 0.3, 0.0, 0.1, 1.0, 2.5),
     ["dry", "tight", "metallic"], ["minimal", "techno", "tech_house"], ["intro", "transition"], 3,
     "Dry relays up front, random but on the grid: a second percussion layer that never repeats."),
    ("Engine Room / Steam Valve", v(0.4, 0.3, 0.2, 1.0, 0.2, 0.45, 0.85, 0.0, 0.5, 4.0, 1.5),
     ["airy", "wide", "evolving"], ["techno", "trance", "dnb"], ["transition", "build"], 4,
     "Bursts and swells of steam over a small motor, on the two and three beat grid; bring it in before a change."),
    ("Engine Room / Far Foundry", v(0.25, 0.1, 0.1, 0.35, 1.0, 0.75, 0.55, 0.15, 1.0, 9.0, 2.5),
     ["metallic", "dark", "wet"], ["techno", "dnb", "ambient", "downtempo"], ["breakdown", "outro"], 2,
     "Struck metal in the next hall, tuned to the key; hold the root of the track through a break."),
])}

schreibe_presets(P, "2026-12-24T00:00:00.000Z", "Cypher Engine Room factory preset. Hold one low key; measured by render, not yet heard.")
