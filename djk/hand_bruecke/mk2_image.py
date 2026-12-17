# mk2_image.py: the two 256x64 1-bit displays of the Maschine MK2 in groove mode. Pure: a snapshot in, two PIL images out.
# Left: box type, place, mode and selected pattern slot, then the names of tracks 1..8 (two rows of four).
# Right: PAD mode shows tracks 9..16; STEP mode shows the 16 steps of the selected track's page as boxes (filled = trig,
# the running step inverted). `mk2.zeichnen` packs the images with `mk2._packe`. Spec: docs/superpowers/specs/2026-12-04-mk2-groovebox.md
from PIL import Image, ImageDraw

import mk2_box as B

TYPEN = {"takt16": "TAKT-16", "rb338": "RB-338", "lowline": "LOWLINE", "rawline": "RAWLINE", "frei": "BOX"}
SPALTE = 64                 # width of one track cell
ZEILEN_Y = (16, 40)         # top of the two track rows
BOX_Y = (18, 38)            # step boxes: top and bottom edge
ZAHL_Y = 44                 # step numbers under the boxes


def _mk2():
    import mk2   # lazily: mk2 imports this module, so it cannot be imported at the top
    return mk2


def _leer():
    img = Image.new("1", (256, 64), 0)
    return img, ImageDraw.Draw(img)


def _spuren_zellen(d, spuren, ab, gewaehlt, m):
    """Names of tracks ab+1..ab+8 in two rows of four; the selected track is inverted."""
    for k in range(8):
        n = ab + k
        if n >= len(spuren):
            continue
        x, y = (k % 4) * SPALTE, ZEILEN_Y[k // 4]
        gew = n + 1 == gewaehlt
        if gew:
            d.rectangle([x + 1, y, x + SPALTE - 3, y + 12], fill=1)
        text = m.kurzform(d, f"{n + 1} {spuren[n].get('name') or ''}".strip(), m.F_KLEIN, SPALTE - 7)
        d.text((x + 3, y + 1), text, font=m.F_KLEIN, fill=0 if gew else 1)


def _schritte(d, sicht, spuren, m):
    n = min(sicht.get("gewaehlt") or 1, len(spuren))
    s = spuren[n - 1]
    slot = B.aktuelles_muster(s.get("lauf"), sicht.get("slot"))
    _, zelle = B._spur_zelle(sicht["eintrag"], n, slot)
    laenge = B.zell_schritte(zelle)
    trigs = B.noten_schritte(sicht.get("projekt"), s.get("spur_id"), slot)
    lauf = s.get("lauf")
    laeuft = B.lauf_schritt(lauf, zelle, sicht.get("beat")) if lauf and lauf.get("muster") == slot else None
    seite = sicht.get("seite") or 0
    d.text((2, 0), m.kurzform(d, f"{n} {s.get('name') or ''}", m.F_GROSS, 170), font=m.F_GROSS, fill=1)
    d.text((254, 0), f"page {seite + 1}/{max(1, -(-laenge // B.SEITE_SCHRITTE))}", font=m.F_GROSS, fill=1, anchor="ra")
    for i in range(16):
        schritt = B.SEITE_SCHRITTE * seite + i
        if schritt >= laenge:
            continue
        x = i * 16
        gefuellt = (schritt in trigs) != (schritt == laeuft)   # the running step shows the opposite of its own state
        d.rectangle([x + 1, BOX_Y[0], x + 14, BOX_Y[1]], outline=1, fill=1 if gefuellt else 0)
        d.text((x + 8, ZAHL_Y + 6), str(i + 1), font=m.F_KLEIN, fill=1, anchor="mt")


def bilder(sicht):
    """(left, right) PIL 1-bit images 256x64 from {eintrag, projekt, beat, gewaehlt, slot, seite, modus, platz}."""
    m = _mk2()
    e = sicht.get("eintrag") or {}
    spuren = e.get("spuren") or []
    links, d = _leer()
    modus = "STEP" if sicht.get("modus") == "step" else "PAD"
    ort = f"{sicht.get('platz')}" if sicht.get("platz") else "-"
    titel = f"{TYPEN.get(e.get('typ'), '(no box)')}  {ort}  {modus}  P{sicht.get('slot') or 1}"
    d.text((2, 0), m.kurzform(d, titel, m.F_GROSS, 250), font=m.F_GROSS, fill=1)
    _spuren_zellen(d, spuren, 0, sicht.get("gewaehlt"), m)
    rechts, d = _leer()
    if sicht.get("modus") == "step" and spuren:
        _schritte(d, {**sicht, "eintrag": e}, spuren, m)
    else:
        if len(spuren) > 8:
            d.text((2, 0), "tracks 9-16", font=m.F_GROSS, fill=1)
        _spuren_zellen(d, spuren, 8, sicht.get("gewaehlt"), m)
    return links, rechts
