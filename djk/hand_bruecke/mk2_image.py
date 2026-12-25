# mk2_image.py: the two 256x64 1-bit displays of the Maschine MK2 in groove mode. Pure: a snapshot in, two PIL images out.
# Top to bottom, the same on both: a head line, the middle, and over each of the four knobs under the display its bar, name and value.
# Left head: box type, place, mode, selected pattern. Right head: the selected track (in STEP mode with its step page) and, right-aligned, the knob page
# ("knobs page/pages", title of its box). Middle: tracks 1..8 left and 9..16 right (two rows of four); in STEP mode the right middle is the 16 steps of the
# selected track's page as boxes (filled = trig, the running step inverted) with their numbers 1..16. `mk2.zeichnen` packs the images with `mk2._packe`.
import re

from PIL import Image, ImageDraw

import mk2_box as B
import mk2_pads as P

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


def _zelle(d, k, text, invertiert, durchgestrichen, m):
    """One of the eight cells of the middle (two rows of four): a word, inverted, or struck through (muted)."""
    x, y = (k % 4) * SPALTE, ZEILEN_Y[k // 4]
    if invertiert:
        d.rectangle([x + 1, y, x + SPALTE - 3, y + 11], fill=1)
    text = m.kurzform(d, text, m.F_KLEIN, SPALTE - 7)
    d.text((x + 3, y - 1), text, font=m.F_KLEIN, fill=0 if invertiert else 1)
    if durchgestrichen:
        d.line([x + 2, y + 6, x + SPALTE - 5, y + 6], fill=0 if invertiert else 1)


def spur_wort(spur, nr):
    """Number and name of a track as the step windows of the page write it (rowLabel, public/maschine/tracks_field.js): his own name; the default name
    <letter>.<nr> says nothing, so what the track plays (`label` of the stand), else T<nr>."""
    name = (spur.get("name") or "").strip()
    if name and not re.fullmatch(rf"(?:[A-Z]|M\d+)\.{nr}|T{nr}", name):
        return f"{nr} {name}"
    return f"{nr} {spur['label'].upper()}" if spur.get("label") else f"T{nr}"


def _spuren_zellen(d, spuren, ab, gewaehlt, m, stumm=()):
    """Names of tracks ab+1..ab+8 in two rows of four; the selected track is inverted, a muted one struck through."""
    for k in range(8):
        n = ab + k
        if n < len(spuren):
            _zelle(d, k, spur_wort(spuren[n], n + 1), n + 1 == gewaehlt, n + 1 in stumm, m)


def _pad_zellen(d, felder, ab, gehalten, m):
    """The words of pads ab+1..ab+8 in the same cells; a held pad is inverted."""
    for i, f in enumerate(felder):
        k = B.PAD_SPUR(i) - 1 - ab
        if f is not None and 0 <= k < 8:
            _zelle(d, k, f.label, i in gehalten, False, m)


def _raten(d, namen, ab, gewaehlt, m):
    """NOTE REPEAT held: the rates over the four keys above this display, the picked one inverted."""
    for j in range(4):
        x = j * SPALTE
        if ab + j == gewaehlt:
            d.rectangle([x + 1, 0, x + SPALTE - 3, 10], fill=1)
        d.text((x + 3, KOPF_Y), namen[ab + j], font=m.F_KLEIN, fill=0 if ab + j == gewaehlt else 1)


def _schritte(d, sicht, spuren, n, m):
    """The 16 steps of the shown page of track n; returns "page p/pages"."""
    s = spuren[n - 1]
    slot = B.aktuelles_muster(s.get("lauf"), sicht.get("slot"))
    _, zelle = B._spur_zelle(sicht["eintrag"], n, slot)
    laenge = B.zell_schritte(zelle)
    trigs = B.noten_schritte(sicht.get("projekt"), s.get("spur_id"), slot, sicht.get("step_tones"))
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


def _titel(sicht, e, step):
    """The left head line: what a held key does, else a message of the page server, else box, place, pad layout and pattern."""
    if sicht.get("wipe"):
        return "ERASE: hold pads while it plays"
    if sicht.get("mute_held"):
        return "MUTE: a pad mutes its track"
    if sicht.get("solo_held"):
        return "SOLO: a pad solos its track"
    if sicht.get("message"):
        return sicht["message"]
    kasten = TYPEN.get(e.get("typ"), "(no box)")
    if sicht.get("platz"):
        kasten += f"  place {sicht['platz']}"
    modus = "STEP" if step else P.NAMES.get(sicht.get("layout") or "tracks", "PAD")
    if not step and sicht.get("key_text"):
        oktave = sicht.get("octave") or 0
        modus += f" {sicht['key_text']}" + (f" {oktave:+d}" if oktave else "")
    return f"{'REC  ' if sicht.get('rec') else ''}{kasten}   {modus}   pattern {sicht.get('slot') or 1}"


def _umbrochen(d, text, m, breite=250, zeilen=3):
    """A sentence in whole words on up to `zeilen` lines; what does not fit ends in "..." (a reason squeezed to consonants cannot be read)."""
    woerter, out = text.replace("_", " ").split(), [""]
    for n, wort in enumerate(woerter):
        probe = f"{out[-1]} {wort}".strip()
        if d.textlength(probe, font=m.F_KLEIN) <= breite:
            out[-1] = probe
        elif len(out) < zeilen and out[-1]:
            out.append(wort)
        else:
            rest = " ".join([out[-1], *woerter[n:]]).strip()
            while rest and d.textlength(rest + "...", font=m.F_KLEIN) > breite:
                rest = rest[:-1]
            out[-1] = rest + "..."
            break
    return out


def bilder(sicht):
    """(left, right) PIL 1-bit images 256x64 from the snapshot of `mk2_box.Box.bild_sicht`."""
    m = _mk2()
    e = sicht.get("eintrag") or {}
    spuren = e.get("spuren") or []
    step = sicht.get("modus") == "step"
    raten, felder = sicht.get("rates"), None if step else sicht.get("felder")
    stumm = sicht.get("stumm") or ()
    gewaehlt = sicht.get("gewaehlt")
    links, l = _leer()
    rechts, r = _leer()
    meldung = []
    if raten:
        _raten(l, raten, 0, sicht.get("rate"), m)
    else:
        titel = _titel(sicht, e, step)
        if titel == sicht.get("message"):   # a reason of the page server: over two or three lines, in words
            titel, *meldung = _umbrochen(l, titel, m)
        l.text((2, KOPF_Y), m.kurzform(l, titel, m.F_KLEIN, 250), font=m.F_KLEIN, fill=1)
    if felder:
        _pad_zellen(l, felder, 0, sicht.get("gehalten") or (), m)
    else:
        _spuren_zellen(l, spuren, 0, gewaehlt, m, stumm)
    for y, zeile in zip(ZEILEN_Y, meldung):   # the reason runs on over the names for the three seconds it stands
        l.rectangle([0, y, 255, y + 11], fill=0)
        l.text((2, y - 1), zeile, font=m.F_KLEIN, fill=1)
    if not spuren:
        return links, rechts
    n = min(sicht.get("gewaehlt") or 1, len(spuren))
    kopf = spur_wort(spuren[n - 1], n)
    if step and sicht.get("step_name"):
        kopf += f" {sicht['step_name']}"
    if step:
        kopf += f"   {_schritte(r, {**sicht, 'eintrag': e}, spuren, n, m)}"
    elif felder:
        _pad_zellen(r, felder, 8, sicht.get("gehalten") or (), m)
    else:
        _spuren_zellen(r, spuren, 8, gewaehlt, m, stumm)
    kn = sicht.get("knoepfe")
    platz_fuer_kopf = 250
    if kn is not None:
        seite = "no knobs"
        if kn["seiten"]:
            vorn = f"knobs {kn['seite'] + 1}/{kn['seiten']}  "
            seite = vorn + m.kurzform(r, kn["titel"], m.F_KLEIN, PAGE_BREITE - int(r.textlength(vorn, font=m.F_KLEIN)))
        if sicht.get("wheel"):
            seite = sicht["wheel"]
        if not raten:
            r.text((254, KOPF_Y), seite, font=m.F_KLEIN, fill=1, anchor="ra")
            platz_fuer_kopf = 244 - int(r.textlength(seite, font=m.F_KLEIN))
        gemeinsam = _gemeinsam(kn["titel"], kn["knoepfe"])
        _knopf_spalten(l, kn["knoepfe"], 0, kn["titel"], gemeinsam, m)
        _knopf_spalten(r, kn["knoepfe"], 4, kn["titel"], gemeinsam, m)
    elif sicht.get("wheel") and not raten:
        r.text((254, KOPF_Y), sicht["wheel"], font=m.F_KLEIN, fill=1, anchor="ra")
        platz_fuer_kopf = 244 - int(r.textlength(sicht["wheel"], font=m.F_KLEIN))
    if raten:
        _raten(r, raten, 4, sicht.get("rate"), m)
    else:
        r.text((2, KOPF_Y), m.kurzform(r, kopf, m.F_KLEIN, platz_fuer_kopf), font=m.F_KLEIN, fill=1)
    return links, rechts
