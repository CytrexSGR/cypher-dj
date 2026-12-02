"""Candidate S (bench A2): sections from the per-bar presence of the four stems.

Presence per bar comes from `werkstatt.referenz_groove._struktur` (reused, not copied). S proposes a boundary at bar b where the SET of
present stems (kick, bass, other, vocals) differs from bar b-1 and the new set stays for at least MIN_TAKTE bars; bar 0 is a proposal too.
Labels follow the plan: drop = kick and bass present after a section that lacks kick or bass.
Bench code only, no product code.
"""
import os
import sys

import numpy as np

_WS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "workshop")
if _WS not in sys.path:
    sys.path.insert(0, _WS)

SPALTEN = ("kick", "bass", "other", "vocals")
MIN_TAKTE = 4          # a new set must stay this many bars to count as a boundary


def raster_aus_beats(eintraege):
    """Store beats -> (beats_s, beat0) in the form referenz_groove wants: bar one = first beat flagged `eins`, 4/4 continued."""
    beats = np.array([e["s"] for e in eintraege], float)
    eins = [i for i, e in enumerate(eintraege) if e.get("eins")]
    e0 = eins[0] if eins else 0
    return beats, (-e0) % 4


def takt_kanten(beats, beat0, dauer_s):
    """-> (bar edges in s, n bars) using referenz_groove's bar count."""
    from werkstatt import reference_groove as rg
    i0, n = rg._takte(beats, beat0, dauer_s)
    return beats[i0:i0 + 4 * n + 1:4], n


def praesenz(stems, kanten_s):
    """stems: {name: wav path}. -> (db per column, presence per column) over the bars, via referenz_groove._struktur."""
    from werkstatt import reference_groove as rg
    db, _, an = rg._struktur(stems, kanten_s)
    return db, an


def abschnitte(an, min_takte=MIN_TAKTE):
    """Presence dict {kick, bass, other, vocals: bool array per bar} -> list of sections {von, bis (0-based bars, bis exclusive), an, art}."""
    n = len(an["kick"])
    if n == 0:
        return []
    zust = [tuple(bool(an[c][b]) for c in SPALTEN) for b in range(n)]
    grenzen, aktuell = [0], zust[0]
    for b in range(1, n):
        # differs from the CURRENT section's set (not only from bar b-1), so a short blip and the return after it make no boundary
        if zust[b] != aktuell and b + min_takte <= n and all(z == zust[b] for z in zust[b:b + min_takte]):
            grenzen.append(b)
            aktuell = zust[b]
    ende = grenzen[1:] + [n]
    out = []
    for a, e in zip(grenzen, ende):
        z = max(set(zust[a:e]), key=zust[a:e].count)   # the set that holds most of the section's bars
        out.append({"von": a, "bis": e, "an": [c for c, v in zip(SPALTEN, z) if v], "art": None})
    _etikettiere(out)
    return out


def _etikettiere(sek):
    """intro / build / drop / break / outro from the stem sets, in place."""
    voll = [("kick" in s["an"] and "bass" in s["an"]) for s in sek]
    drops = [i for i, s in enumerate(sek) if voll[i] and (i > 0 and not voll[i - 1])]
    if not drops and voll and voll[0]:
        drops = [0]
    erster = drops[0] if drops else None
    letzter = max([i for i, v in enumerate(voll) if v], default=None)
    for i, s in enumerate(sek):
        if i in drops:
            s["art"] = "drop"
        elif voll[i]:
            s["art"] = "drop"                                   # a full section that continues a drop
        elif letzter is not None and i > letzter:
            s["art"] = "outro"
        elif erster is None or i < erster:
            s["art"] = "intro" if i == 0 else "build"
        else:
            s["art"] = "break"


def vorschlaege_s(sek, kanten_s):
    """Boundary seconds on the bar grid (one per section start)."""
    return [float(kanten_s[s["von"]]) for s in sek if s["von"] < len(kanten_s)]
