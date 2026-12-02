"""Content model time helpers (slice 1, task 1): source seconds <-> quarter positions through a `tempo` content list, and the recomputation of
the `viertel` fields of the quarter kinds from their authoritative `s`. TypeScript twin: djk/ui/inhalt/time.ts (same golden files in
djk/contract/cases/inhalt/zeit and viertel). Piecewise linear between two entries, the first and the last segment extended (the rule of
project/warp.ts and of ARA). Pure functions."""
from __future__ import annotations

import copy

from .envelope import VIERTEL_ARTEN


def _segment(tempo, achse: str, x: float) -> int:
    """Index i of the segment whose start is <= x on the axis; before the first entry 0, after the last n - 2."""
    if not isinstance(tempo, (list, tuple)) or len(tempo) < 2:
        raise ValueError("tempo needs at least two entries")
    lo, hi = 0, len(tempo) - 2
    while lo < hi:
        mid = (lo + hi + 1) >> 1
        if tempo[mid][achse] <= x:
            lo = mid
        else:
            hi = mid - 1
    return lo


def viertel_zu_sekunde(tempo, q: float) -> float:
    i = _segment(tempo, "viertel", q)
    a, b = tempo[i], tempo[i + 1]
    return a["s"] + (q - a["viertel"]) * (b["s"] - a["s"]) / (b["viertel"] - a["viertel"])


def sekunde_zu_viertel(tempo, s: float) -> float:
    i = _segment(tempo, "s", s)
    a, b = tempo[i], tempo[i + 1]
    return a["viertel"] + (s - a["s"]) * (b["viertel"] - a["viertel"]) / (b["s"] - a["s"])


def viertel_neu_berechnen(art: str, eintraege, tempo) -> list:
    """The entries with `viertel` (abschnitte: `von_viertel`, `bis_viertel`) recomputed from their `s` through `tempo` (the merged tempo content of
    the source). The overlay is tied to source seconds, so a newer tempo map moves the quarters, never the correction. Kinds without a quarter
    position, and a missing or too short tempo list, leave the entries as written (the caller reports `tempo_fehlt`). Returns copies."""
    kopien = [copy.deepcopy(e) for e in eintraege]
    if art not in VIERTEL_ARTEN or not isinstance(tempo, (list, tuple)) or len(tempo) < 2:
        return kopien
    for e in kopien:
        if art == "abschnitte":
            e["von_viertel"] = sekunde_zu_viertel(tempo, e["von_s"])
            e["bis_viertel"] = sekunde_zu_viertel(tempo, e["bis_s"])
        else:
            e["viertel"] = sekunde_zu_viertel(tempo, e["s"])
    return kopien
