# mk2_image.py: the two 256x64 1-bit displays of the Maschine MK2 in groove mode. Pure: a snapshot in, two PIL images out.
# Top to bottom, the same on both: a head line, the middle, and over each of the four knobs under the display its bar, name and value.
# Left head: box type, place, mode, selected pattern. Right head: the selected track (in STEP mode with its step page) and, right-aligned, the knob page
# ("knobs page/pages", title of its box). Middle: tracks 1..8 left and 9..16 right (two rows of four); in STEP mode the right middle is the 16 steps of the
# selected track's page as boxes (filled = trig, the running step inverted) with their numbers 1..16. `mk2.zeichnen` packs the images with `mk2._packe`.
import re

from PIL import Image, ImageDraw

import mk2_box as B

TYPEN = {"takt16": "TAKT-16", "rb338": "RB-338", "lowline": "LOWLINE", "rawline": "RAWLINE", "frei": "BOX"}
SPALTE = 64                 # width of one track cell and of one knob column
KOPF_Y = -1                 # text top of the head line
ZEILEN_Y = (12, 24)         # top of the two track rows (12 pixels each)
BOX_Y = (12, 23)            # step boxes: top and bottom edge
NUMBER_Y = 26               # top of the step numbers under the boxes, clear of the value bars below
BALKEN_Y = 38               # the value bar over a knob column (3 pixels around this line)
NAME_Y, WERT_Y = 39, 50     # text tops of the knob name and value
TEXT_BREITE = SPALTE - 3
PAGE_BREITE = 144           # the knob page label on the right of the head line; the track keeps the rest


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
            d.rectangle([x + 1, y, x + SPALTE - 3, y + 11], fill=1)
        text = m.kurzform(d, f"{n + 1} {spuren[n].get('name') or ''}".strip(), m.F_KLEIN, SPALTE - 7)
        d.text((x + 3, y - 1), text, font=m.F_KLEIN, fill=0 if gew else 1)


def _schritte(d, sicht, spuren, n, m):
    """The 16 steps of the shown page of track n; returns "page p/pages"."""
    s = spuren[n - 1]
    slot = B.aktuelles_muster(s.get("lauf"), sicht.get("slot"))
    _, zelle = B._spur_zelle(sicht["eintrag"], n, slot)
    laenge = B.zell_schritte(zelle)
    trigs = B.noten_schritte(sicht.get("projekt"), s.get("spur_id"), slot)
    lauf = s.get("lauf")
    laeuft = B.lauf_schritt(lauf, zelle, sicht.get("beat")) if lauf and lauf.get("muster") == slot else None
    seite = sicht.get("seite") or 0
    for i in range(16):
        schritt = B.SEITE_SCHRITTE * seite + i
        if schritt >= laenge:
            continue
        x = i * 16
        gefuellt = (schritt in trigs) != (schritt == laeuft)   # the running step shows the opposite of its own state
        d.rectangle([x + 1, BOX_Y[0], x + 14, BOX_Y[1]], outline=1, fill=1 if gefuellt else 0)
        d.text((x + 8, NUMBER_Y), str(i + 1), font=m.F_KLEIN, fill=1, anchor="mt")
    return f"page {seite + 1}/{max(1, -(-laenge // B.SEITE_SCHRITTE))}"


def _kastenwort(titel):
    """The box title as a word of a knob name ("TOMS" -> tom, toms)."""
    return re.compile(rf"\b{re.escape(titel.rstrip('sS'))}s?\b ?", re.IGNORECASE)


def knopf_name(d, knopf, titel, gemeinsam, m):
    """The name over a knob: the panel label, else its short label, else shortened. `gemeinsam`: every name of the page carries the box word `titel`,
    which the head line shows, so it is left out."""
    name = re.sub(r"^LFO (\d) ", r"L\1 ", knopf["name"])   # always, so two LFOs on a page read alike
    if gemeinsam:
        rest = _kastenwort(titel).sub("", name, count=1).strip()
        name = rest[:1].upper() + rest[1:]
    kurz = (knopf.get("kurz") or "").title()               # the panel's capitals, in the case of the other names
    for text in (name, kurz):
        if text and d.textlength(text, font=m.F_KLEIN) <= TEXT_BREITE:
            return text
    return m.kurzform(d, kurz or name, m.F_KLEIN, TEXT_BREITE)


def _gemeinsam(titel, knoepfe):
    namen = [k["name"] for k in knoepfe if k]
    wort = _kastenwort(titel) if titel else None
    return bool(wort) and bool(namen) and all(wort.search(n) and wort.sub("", n, count=1).strip() for n in namen)


def _knopf_spalten(d, knoepfe, ab, titel, gemeinsam, m):
    """Knobs ab+1..ab+4 in the four columns: bar, name, value. A free knob leaves its column empty."""
    for j in range(4):
        k = knoepfe[ab + j]
        if k is None:
            continue
        x = j * SPALTE
        for px in range(x + 2, x + SPALTE - 3, 3):
            d.point((px, BALKEN_Y), fill=1)
        breite = round(max(0.0, min(1.0, k["wert"])) * (SPALTE - 6))
        if breite:
            d.rectangle([x + 2, BALKEN_Y - 1, x + 1 + breite, BALKEN_Y + 1], fill=1)
        d.text((x + 2, NAME_Y), knopf_name(d, k, titel, gemeinsam, m), font=m.F_KLEIN, fill=1)
        d.text((x + 2, WERT_Y), m.kurzform(d, k["text"], m.F_KLEIN, TEXT_BREITE), font=m.F_KLEIN, fill=1)


def bilder(sicht):
    """(left, right) PIL 1-bit images 256x64 from {eintrag, projekt, beat, gewaehlt, slot, seite, modus, platz, knoepfe}."""
    m = _mk2()
    e = sicht.get("eintrag") or {}
    spuren = e.get("spuren") or []
    step = sicht.get("modus") == "step"
    links, l = _leer()
    rechts, r = _leer()
    kasten = TYPEN.get(e.get("typ"), "(no box)")
    if sicht.get("platz"):
        kasten += f"  place {sicht['platz']}"
    titel = f"{kasten}   {'STEP' if step else 'PAD'}   pattern {sicht.get('slot') or 1}"
    l.text((2, KOPF_Y), m.kurzform(l, titel, m.F_KLEIN, 250), font=m.F_KLEIN, fill=1)
    _spuren_zellen(l, spuren, 0, sicht.get("gewaehlt"), m)
    if not spuren:
        return links, rechts
    n = min(sicht.get("gewaehlt") or 1, len(spuren))
    kopf = f"{n} {spuren[n - 1].get('name') or ''}".strip()
    if step:
        kopf += f"   {_schritte(r, {**sicht, 'eintrag': e}, spuren, n, m)}"
    else:
        _spuren_zellen(r, spuren, 8, sicht.get("gewaehlt"), m)
    kn = sicht.get("knoepfe")
    platz_fuer_kopf = 250
    if kn is not None:
        seite = "no knobs"
        if kn["seiten"]:
            vorn = f"knobs {kn['seite'] + 1}/{kn['seiten']}  "
            seite = vorn + m.kurzform(r, kn["titel"], m.F_KLEIN, PAGE_BREITE - int(r.textlength(vorn, font=m.F_KLEIN)))
        r.text((254, KOPF_Y), seite, font=m.F_KLEIN, fill=1, anchor="ra")
        platz_fuer_kopf = 244 - int(r.textlength(seite, font=m.F_KLEIN))
        gemeinsam = _gemeinsam(kn["titel"], kn["knoepfe"])
        _knopf_spalten(l, kn["knoepfe"], 0, kn["titel"], gemeinsam, m)
        _knopf_spalten(r, kn["knoepfe"], 4, kn["titel"], gemeinsam, m)
    r.text((2, KOPF_Y), m.kurzform(r, kopf, m.F_KLEIN, platz_fuer_kopf), font=m.F_KLEIN, fill=1)
    return links, rechts
