"""The musical material of the Marschbefehl set (170 BPM drum and bass): bass figures, growls, drum grids, chords.

Both starter projects read it: arrangement.py turns it into MIDI notes, live_set.py into Strudel patterns, so the two are the same music.
A figure is a string of bars separated by "|"; a bar is a run of tokens "<semitones above the root>[@weight]" or "~" (rest), weights
summing to 16 sixteenths."""
from __future__ import annotations

import re

BPM = 170
BAR = 4          # beats per bar
UNIT = 32        # bars per unit

# --- sub and bass (always the same notes: the sub and the upper bass move together) ------------------------------------------------
_A = "0@2 ~ 0 ~@2 0@2 ~ 0 ~@2 0 ~ -2@2"
_GA = "0@3 0@3 0@2 0@3 0@3 -2@2"
FIGURES = {
    "roll": f"{_A}|0@2 ~ 0 ~@2 0@2 ~ 0 ~@2 3 ~ 2@2|{_A}|0@2 ~ 1 ~@2 0@2 ~ -2 ~ 0@2 0 0@2",
    "gallop": f"{_GA}|0@3 0@3 0@2 3@3 2@3 -2@2|{_GA}|0@3 0@3 1@2 0@8",
    "long": "0@6 ~@2 0@6 ~@2|~@2 3@4 2@2 0@6 ~@2|0@6 ~@2 0@6 ~@2|~@2 -2@4 1@2 0@8",
    "dub": "0@4 ~@6 0@2 ~ 3@3|0@4 ~@6 -2@2 0@4|0@4 ~@6 0@2 ~ 5@3|3@4 ~@2 1@4 ~@2 0@4",
    "push": ("~@2 0@2 ~@2 0@2 ~@2 0@2 ~ 0 0@2|~@2 0@2 ~@2 0@2 ~@2 3@2 ~ 1 0@2|~@2 0@2 ~@2 0@2 ~@2 0@2 ~ 0 0@2|"
             "~@2 0@2 ~@2 1@2 0@2 ~@2 -2 -2 0@2"),
    "hammer": ("0@2 0 0 0@2 0 0 0@2 0 0 0@2 1@2|0@2 0 0 0@2 0 0 3@2 3 3 1@2 0@2|0@2 0 0 0@2 0 0 0@2 0 0 0@2 1@2|"
               "0@2 0 0 0@2 0 0 -2 -2 -2 -2 1@2 0@2"),
    "heavy": "0@8 ~@4 -2@4|1@8 0@8|0@8 ~@4 -2@4|3@4 2@4 1@8",
    "stairs": "0@3 ~ 0@2 ~@2 3@3 ~ 2@2 ~@2|0@3 ~ 0@2 ~@2 1@3 ~ 0@2 ~@2|0@3 ~ 0@2 ~@2 3@3 ~ 5@2 ~@2|1@3 ~ 1@2 ~@2 0@8",
    "deep": "0@6 ~@4 0@4 ~@2|~@2 0@6 ~@4 0@4|0@6 ~@4 0@4 ~@2|~@2 0@6 ~@4 -2@4",
    "jungle": "0@6 ~@2 0@3 ~ 3@2 ~@2|~@4 -2@6 ~@2 0@4|0@6 ~@2 5@3 ~ 3@2 ~@2|~@4 1@4 0@8",
    "hops": ("0@2 ~ 0 ~@2 0 ~ 0@2 ~ 3 ~ 3@2 ~|0@2 ~ 0 ~@2 0 ~ -2@2 ~ -2 1@4|0@2 ~ 0 ~@2 0 ~ 5@2 ~ 3 ~ 3@2 ~|"
             "0@2 ~ 0 ~@2 3 ~ 1@2 ~ 1 0@4"),
    "neuro": ("0@2 0 ~ 0@2 ~@2 1 ~ 0@2 ~ -2 ~@2|0@2 0 ~@3 0@2 3 2 ~ 1 ~ 0@3|0@2 0 ~ 0@2 ~@2 1 ~ 0@2 ~ -2 ~@2|"
              "0@2 0 ~@3 -2@2 -2 ~ 1@2 ~ 0@3"),
    "stomp": "0@6 ~@2 0@4 1@4|0@6 ~@2 0@2 ~@2 -2@4|0@6 ~@2 0@4 1@4|0@6 ~@2 3@2 1@2 0@4",
    "sparse": "0@5 ~@11|~@6 0@3 ~@5 -2@2|0@5 ~@7 3@2 ~@2|~@6 1@3 ~@3 0@4",
}

# the growl answers in the gaps (an octave above the sub)
GROWLS = {
    "answer": "~@16|~@16|~@16|~@8 0@3 0@3 -2@2",
    "talk": "~@16|~@12 0 0 3 2|~@16|~@8 12 ~ 0 0 ~ 0 -2@2",
    "dense": "~@8 0@3 0@3 -2@2|~@8 0 0 ~ 0 ~ 0 -2@2|~@8 3@3 2@3 -2@2|~@8 0 0 0 0 1@2 -2@2",
    "neuro": "~@12 0 0 3 2|~@16|~@12 -2 0 ~ 1|~@8 12 ~ 0 0 ~ 0 -2@2",
}

_TOKEN = re.compile(r"^(~|-?\d+)(?:@(\d+))?$")


def figure_bars(text: str) -> list[list[tuple[float, float, int]]]:
    """Bars of (offset in beats, length in beats, semitones) from a figure string; a bar that does not sum to 16 is an error."""
    bars = []
    for bar in text.split("|"):
        pos, notes = 0, []
        for tok in bar.split():
            m = _TOKEN.match(tok)
            if not m:
                raise ValueError(f"token {tok!r} in {bar!r}")
            weight = int(m.group(2) or 1)
            if m.group(1) != "~":
                notes.append((pos / 4, weight / 4, int(m.group(1))))
            pos += weight
        if pos != 16:
            raise ValueError(f"bar {bar!r} sums to {pos}, not 16")
        bars.append(notes)
    return bars


# --- drum grids: one bar is 16 sixteenths; "x" hit, "g" ghost, "." rest ----------------------------------------------------------
KICKS = (("x.........x.....", "x..x......x....."),
         ("x.........x.....", "x......x..x....."),
         ("x.....x...x.....", "x..x......x..x.."))
SNARE = "....x.......x..."          # the backbeat
HALF_KICK = ("x...............", "x.....x.........")
HALF_SNARE = "........x......."
GHOSTS = "...g...g.g....g."
RIM = "...x..x..x....x."
MARCH_VEL = (0.7, 0.12, 0.2, 0.5, 0.12, 0.2, 0.55, 0.12, 0.7, 0.12, 0.2, 0.5, 0.25, 0.35, 0.45, 0.55)

# break chops: sixteen eighth slices per two bars; "wild" swaps eighths in from the other half of the four bar break
STRAIGHT = tuple(range(16))

# --- chords: offsets above the root two octaves up --------------------------------------------------------------------------------
DUB_CHORD = (0, 3, 7)
DUB_HITS = (("......x.........", "................", "...x......x.....", "................"),
            ("......x.........", "................", "................", "..........x....."),
            ("...x............", "......x.........", "................", "..............x."))
# echoes of a dub chord: (delay in beats, share of the velocity)
DUB_ECHOES = ((0.75, 0.6), (1.5, 0.38), (3.0, 0.2))
STAB_CHORD = (0, 1, 7)
STAB_HITS = (("......x.........", "................", "................", "..............x."),
             ("..........x.....", "................", "................", "......x........."),
             ("................", "...x............", "................", "..........x....."))
PAD_CHORDS = ((0, 7, 10, 15), (0, 7, 10, 14), (3, 7, 10, 15), (-2, 5, 10, 14))


def grid(pattern: str) -> list[tuple[float, str]]:
    """(offset in beats, mark) of the hits of a 16 step grid."""
    if len(pattern) != 16:
        raise ValueError(f"grid {pattern!r} has {len(pattern)} steps")
    return [(i / 4, c) for i, c in enumerate(pattern) if c != "."]


def strudel_figure(text: str, root: int) -> str:
    """The figure as a Strudel note pattern, one bar per cycle step."""
    def token(tok: str) -> str:
        if tok.startswith("~"):
            return tok
        n, _, w = tok.partition("@")
        return str(root + int(n)) + (f"@{w}" if w else "")
    bars = " ".join("[" + " ".join(token(t) for t in bar.split()) + "]" for bar in text.split("|"))
    return f'note("<{bars}>")'
