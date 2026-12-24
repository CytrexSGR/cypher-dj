# s8_paint.py: what every part of an S8 screen is painted with: size and zones, fonts, colours, and cutting a text to its field.
# No device, no network.
from PIL import ImageFont

import s8_view as s8_sicht

W, H = 480, 272
PER_SIDE = len(s8_sicht.NOTE_DISPLAY) // 2   # the keys beside a screen: the first half of the places left of it, the rest right
TAB_W, TAB_H = 40, H // PER_SIDE
MID_X, MID_W = TAB_W, W - 2 * TAB_W
FX_H = 29                          # the zone at the top: the four knobs above the screen and the keys under them
HEAD_Y = FX_H + 30                 # centre of the head line, under the line of the side's deck
PICTURE = (68, 182)                # top and bottom of the picture zone
ENVELOPE_PEAKS = 400               # peaks of an envelope picture, one per 5 ms step of GET /scope/live
_F = "/usr/share/fonts/truetype/dejavu/"
FONT = {n: ImageFont.truetype(_F + f, s) for n, f, s in (
    ("letter", "DejaVuSansCondensed-Bold.ttf", 20), ("titel", "DejaVuSansCondensed-Bold.ttf", 22),
    ("deck", "DejaVuSansCondensed-Bold.ttf", 16), ("klein", "DejaVuSansCondensed.ttf", 15),
    ("small", "DejaVuSansCondensed.ttf", 12), ("pad", "DejaVuSansCondensed-Bold.ttf", 12),
    ("dial", "DejaVuSansCondensed-Bold.ttf", 13), ("mono", "DejaVuSansMono.ttf", 11))}
HG, TEXT, GRAU, LINIE = (12, 14, 18), (230, 232, 236), (130, 136, 148), (40, 44, 54)
BAND = (22, 25, 32)                                 # the deck line and the tabs not shown
GRUEN, ROT, GELB = (60, 200, 110), (230, 70, 60), (235, 200, 60)
CUE_FARBE = (255, 140, 40)
PLACE_COLOUR = s8_sicht.PLACE_COLOUR                # by place letter


def cut(d, text, font, width):
    """`text` in at most `width` pixels, on one line: Pillow refuses to measure a text with a line break (a pattern over several
    lines)."""
    text = " ".join(str(text).split())
    if d.textlength(text, font=font) <= width:
        return text
    while text and d.textlength(text + "…", font=font) > width:
        text = text[:-1]
    return text + "…"


def shade(colour, f):
    """`colour` mixed with the background, f = 1 the colour itself."""
    return tuple(int(HG[i] + (colour[i] - HG[i]) * f) for i in range(3))


def ink_on(fill):
    """The colour of a word on a filled field: dark on a bright field, light on a dim one."""
    return HG if 0.3 * fill[0] + 0.59 * fill[1] + 0.11 * fill[2] > 90 else TEXT
