"""Track sections (intro, break, drop, outro, voll) from the time map. Pure functions, no I/O.

Where sections come from: the time map says per bar how loud it is (`lufs`) and how large the bass share is
(`bassanteil`). A bar is THIN where its loudness is 5 dB or more below the full level of the track (the 75th
percentile of the track's own bars) or where its bass share is under half the track's median, and the thin bars
that run on become sections. Both criteria are relative to the track itself and are those of the break detection of
the time map (`zeitkarte.duenne_laeufe`: gaps of one bar are closed). This is a reading of loudness and bass by
bar. It is no listening model, it uses no stems and it does not hear a kick: the count of low-band onsets does not
fall when a kick leaves (bass notes are counted), so a kick is not asked for.

Names, from the thin runs `[(a, e)]` of a track of n bars (e exclusive):
  intro    a thin run that starts within the first RAND_TAKTE bars (at most that many full bars before it) and is at least INTRO_OUTRO_MIN_TAKTE bars long
  outro    a thin run that ends within the last RAND_TAKTE bars (at most that many full bars after it) and is at least INTRO_OUTRO_MIN_TAKTE bars long
  break    an inner thin run of at least BREAK_MIN_TAKTE bars
  drop     the full run that follows a break of at least DROP_NACH_BREAK_TAKTE bars
  voll     every other full run
The one or two full bars outside an intro or outro run belong to it (a track that opens with one full bar and then
seven thin ones has an intro of eight bars). An inner thin run of 2 or 3 bars is no section: it belongs to the section around it (the full runs on both sides become
one). A thin run of one bar at an edge belongs to the full run next to it. Neighbours of the same name are merged. Bars of
undefined loudness (digital silence) at the start or the end of the track belong to the first or the last section. A track
with no finite loudness at all is one section `unbekannt`. `aufbau` is not produced. The result is the detected layer
of the content store kind `abschnitte`; a correction overlay in the store always wins over it, this module knows
nothing about the overlay.
"""
import math

from .zeitkarte import duenne_laeufe

INTRO_OUTRO_MIN_TAKTE = 2   # a thin run at an edge of the track shorter than this is no intro or outro
RAND_TAKTE = 2              # a thin run counts as intro when at most this many full bars precede it, as outro when at most this many follow it
BREAK_MIN_TAKTE = 4         # an inner thin run shorter than this is no section
DROP_NACH_BREAK_TAKTE = 8   # the full run after a break this long is a drop


def benenne(n, laeufe):
    """Sections [(a, e, name)] of a track of n bars from its thin runs `laeufe` = [(a, e)] (sorted, disjoint, e exclusive)."""
    if n <= 0:
        return []
    teile, pos = [], 0
    for a, e in laeufe:
        if a > pos:
            teile.append([pos, a, "voll"])
        laenge = e - a
        if a == 0 and e == n:
            name = "unbekannt"
        elif a <= RAND_TAKTE and laenge >= INTRO_OUTRO_MIN_TAKTE:
            name = "intro"
            if a > 0 and teile and teile[-1][1] == a and teile[-1][2] == "voll":   # the full bar before it joins the intro
                teile.pop()
                a = 0
        elif e >= n - RAND_TAKTE and laenge >= INTRO_OUTRO_MIN_TAKTE:
            name = "outro"
            e = n                               # the full bars after it join the outro
        elif 0 < a and e < n and laenge >= BREAK_MIN_TAKTE:
            name = "break"
        else:
            name = "voll"                       # a short dip or one bar at an edge belongs to the section around it
        teile.append([a, e, name])
        pos = e
    if pos < n:
        teile.append([pos, n, "voll"])
    out = []
    for a, e, name in _verschmelzen(teile):
        if name == "voll" and out and out[-1][2] == "break" and out[-1][1] - out[-1][0] >= DROP_NACH_BREAK_TAKTE:
            name = "drop"
        out.append([a, e, name])
    return [tuple(t) for t in out]


def _verschmelzen(teile):
    out = []
    for a, e, name in teile:
        if out and out[-1][2] == name:
            out[-1][1] = e
        else:
            out.append([a, e, name])
    return out


def takt_beats(material, n):
    """Source beat of the first n bar starts: bar k starts at `erster + taktart * k`, `erster` as in zeitkarte.takt_raster."""
    r = material.get("raster", {})
    eins = int(r.get("erste_eins_quell_beat", 0))
    art = int(r.get("taktart") or 4)
    karte = material.get("tempo_karte_quelle") or []
    b0 = float(karte[0][1]) if len(karte) else float(eins)
    erster = eins + art * math.ceil((b0 - eins) / art - 1e-9)
    return [float(erster + art * k) for k in range(n)]


def teile_berechnen(takte):
    """Sections [(a, e, name)] over the bar rows of a time map (e exclusive); empty without bars."""
    if not takte:
        return []
    lufs = [t.get("lufs") for t in takte]
    bass = [t.get("bassanteil") for t in takte]
    n = len(takte)
    fest = [i for i, w in enumerate(lufs) if w is not None]
    if not fest:
        return [(0, n, "unbekannt")]
    lo, hi = fest[0], fest[-1] + 1             # digital silence at the edges is no thin run of its own: it joins the first or last section
    laeufe = [(r["start_takt"], r["start_takt"] + r["laenge_takte"]) for r in duenne_laeufe(lufs[lo:hi], bass[lo:hi])]
    teile = [(a + lo, e + lo, name) for a, e, name in benenne(hi - lo, laeufe)]
    teile[0] = (0, teile[0][1], teile[0][2])
    teile[-1] = (teile[-1][0], n, teile[-1][2])
    return teile


def abschnitte_berechnen(zeitkarte, material):
    """Store entries {name, von_s, bis_s, von_viertel, bis_viertel} of one track; empty when the time map has no bars."""
    takte = zeitkarte.get("takte") or []
    teile = teile_berechnen(takte)
    beats = takt_beats(material, len(takte) + 1)
    return [{"name": name, "von_s": round(float(takte[a]["start_s"]), 6), "bis_s": round(float(takte[e - 1]["ende_s"]), 6),
             "von_viertel": beats[a], "bis_viertel": beats[e]} for a, e, name in teile]
