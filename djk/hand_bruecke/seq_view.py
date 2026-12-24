# seq_view.py: the model of the S8 SEQ screen. It turns one place of GET /seq/stand?zellen=1 (SEQ v2: patterns with note rows
# that carry `zellen`, one character per cell) and the project beat into one row per pattern, eight per page: the notes of a pattern
# share its row. No drawing, no device, no network.
import math

PER_PAGE = 8                  # patterns on a page, one per pad
STRENGTH = {"o": 1, "x": 2, "X": 3}   # soft, normal, accented; every other character is no note
STEP = 0.25                   # beats of a cell of a pattern that names none


def _grid(pattern):
    """(cells of the whole pattern as a string of o x X . , beats per cell, beats of the pattern); no cells without a step grid."""
    length = pattern.get("laenge_beats")
    rows = [z for z in pattern.get("zeilen") or [] if z.get("art") == "noten" and "zellen" in z]
    if not rows or not isinstance(length, (int, float)) or length <= 0:
        return "", STEP, 0
    step = rows[0].get("teiler") or STEP
    cells = ["."] * max(1, int(round(length / step)))
    for row in rows:
        own = row.get("teiler") or STEP
        for i, c in enumerate(row["zellen"] or ""):
            k = int(math.floor(i * own / step + 1e-9))
            if k < len(cells) and STRENGTH.get(c, 0) > STRENGTH.get(cells[k], 0):
                cells[k] = c
    return "".join(cells), step, length


def seq_sicht(platz, projekt_beat, seite=0, fenster=16):
    """The rows of one page of the patterns of a place; a page past the end is the last one.

    Each row shows a window of `fenster` cells; the window follows its own playhead, which wraps at the pattern length.
    `kopf_index` is the playhead cell inside the window, None when no beat is known."""
    patterns = (platz or {}).get("folgen")
    patterns = patterns if isinstance(patterns, list) else []
    pages = max(1, math.ceil(len(patterns) / PER_PAGE))
    seite = max(0, min(pages - 1, seite))
    rows = []
    for nr in range(seite * PER_PAGE, min(len(patterns), (seite + 1) * PER_PAGE)):
        pattern = patterns[nr]
        cells, step, length = _grid(pattern)
        start, index = 0, None
        if cells and projekt_beat is not None:
            cell = int(math.floor((projekt_beat % length) / step + 1e-9))
            start = cell // fenster * fenster
            index = cell - start
        rows.append({"nr": nr + 1, "spur_id": pattern.get("spur_id"), "name": pattern.get("name") or "", "stumm": bool(pattern.get("stumm")),
                     "zellen": cells[start:start + fenster].ljust(fenster), "kopf_index": index})
    return {"leer": not patterns, "anzahl": len(patterns), "seite": seite, "seiten": pages, "zeilen": rows}
