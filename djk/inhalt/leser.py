"""Readers of the content store, Python side (slice 2, task 7; decision D2 of docs/superpowers/plans/2026-12-02-content-model-slice2.md; slice 3 B2: chord and key at a time): the
dominant key of a whole source as Camelot. Pure functions, no files. TypeScript twin: djk/ui/inhalt/leser.ts; both agree with the shared case
file djk/contract/cases/inhalt/leser_tonart.json.
"""
from __future__ import annotations


def _benutzt(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v != 0


def camelot_von(e) -> str | None:
    """The Camelot key of a `tonarten` entry: minor when the interval table uses the minor third (index 3) and not the major third (index 4),
    else major. Major: number `((grundton + 7) mod 12) + 1`, letter B; minor: `((grundton + 4) mod 12) + 1`, letter A. None when no interval is used."""
    if not isinstance(e, dict):
        return None
    t, g = e.get("intervalle"), e.get("grundton")
    if not isinstance(t, list) or isinstance(g, bool) or not isinstance(g, (int, float)) or g != int(g):
        return None
    if not any(_benutzt(v) for v in t):
        return None
    moll = len(t) > 3 and _benutzt(t[3]) and not (len(t) > 4 and _benutzt(t[4]))
    return f"{(int(g) + (4 if moll else 7)) % 12 + 1}{'A' if moll else 'B'}"


def dominante_tonart(u, dauer_s: float) -> dict | None:
    """The `tonarten` entry that covers the longest stretch of the source: an entry holds the time up to the next one, the first also the time
    before itself (from 0 s), the last one up to `dauer_s`; a tie goes to the earlier entry. Returns {name, camelot, grad, s} or None."""
    liste = (u or {}).get("eintraege") or []
    if not liste:
        return None
    beste, laenge = 0, float("-inf")
    for i, e in enumerate(liste):
        von = 0 if i == 0 else liste[i]["s"]
        bis = liste[i + 1]["s"] if i + 1 < len(liste) else max(dauer_s, von)
        l = max(0, min(bis, dauer_s) - von)
        if l > laenge:
            laenge, beste = l, i
    e = liste[beste]
    return {"name": str(e.get("name", "")), "camelot": camelot_von(e), "grad": e.get("grad", u.get("grad")), "s": e["s"]}


# ---- chords and keys at a time (slice 3, B2; case file djk/contract/cases/inhalt/leser_akkorde.json) --------------------------------------

AKKORD_KONF_SCHWELLE = 0.0
"""Chords whose `konf` lies below this are unsure (bench M22 part 2: at 0.0 the majmin precision on guitar comping rises from 0.77 to 0.87 with
69 % of the time kept). A corrected chord (grade justiert or bestaetigt) is never unsure. Same value in ui/inhalt/leser.ts and
ui/public/inhalt/vertrag.js."""


def _luecke(e) -> bool:
    t = e.get("intervalle")
    return not isinstance(t, list) or not any(_benutzt(v) for v in t)


def _index_bei(liste, s: float) -> int:
    """Index of the last entry with entry s <= s, or -1."""
    i = -1
    for k, e in enumerate(liste):
        if e["s"] <= s:
            i = k
        else:
            break
    return i


def _unsicher(e) -> bool:
    k = e.get("konf")
    if e.get("grad") in ("justiert", "bestaetigt") or isinstance(k, bool) or not isinstance(k, (int, float)):
        return False
    return k < AKKORD_KONF_SCHWELLE


def akkord_bei(u, s: float) -> dict | None:
    """The chord sounding at source second `s`: {eintrag, index, bis_s (start of the next entry or None), unsicher}; None before the first chord,
    on a gap entry (no interval used) or without entries. Works on the merged view, so corrections apply."""
    liste = (u or {}).get("eintraege") or []
    i = _index_bei(liste, s)
    if i < 0 or _luecke(liste[i]):
        return None
    return {"eintrag": liste[i], "index": i, "bis_s": liste[i + 1]["s"] if i + 1 < len(liste) else None, "unsicher": _unsicher(liste[i])}


def tonart_bei(u, s: float) -> dict | None:
    """The key segment at source second `s` (the first entry also covers the time before itself, as in `dominante_tonart`):
    {eintrag, index, camelot}; None without entries."""
    liste = (u or {}).get("eintraege") or []
    if not liste:
        return None
    i = max(0, _index_bei(liste, s))
    return {"eintrag": liste[i], "index": i, "camelot": camelot_von(liste[i])}


def akkord_uebersicht(u, dauer_s: float) -> dict | None:
    """{anzahl (chords that are no gap), abdeckung (their time / dauer_s), unsicher (unsure time / their time)}; None without entries.
    An entry holds the time up to the next one, the last up to dauer_s."""
    liste = (u or {}).get("eintraege") or []
    if not liste or dauer_s <= 0:
        return None
    n, zeit, unsicher = 0, 0.0, 0.0
    for i, e in enumerate(liste):
        if _luecke(e):
            continue
        bis = liste[i + 1]["s"] if i + 1 < len(liste) else dauer_s
        d = max(0.0, min(bis, dauer_s) - e["s"])
        n, zeit = n + 1, zeit + d
        if _unsicher(e):
            unsicher += d
    return {"anzahl": n, "abdeckung": zeit / dauer_s, "unsicher": unsicher / zeit if zeit > 0 else 0.0}
