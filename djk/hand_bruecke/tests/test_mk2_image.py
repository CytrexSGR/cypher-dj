# Tests of mk2_bild: the groove displays of the Maschine MK2 as PIL images. Pure, no device.
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import mk2_image as G  # noqa: E402


def stand(typ="takt16", n=16, lauf=None):
    return {"typ": typ, "spuren": [{"spur_id": f"s{k}", "name": f"Trk{k}", "lauf": lauf if k == 1 else None,
                                    "zellen": [{"id": "z", "name": "A", "farbe": "#00ff00", "laenge_beats": 4}] + [None] * 15}
                                   for k in range(1, n + 1)]}


def projekt(beats):
    return {"spuren": [{"id": "s1", "mzellen": [{"noten": [{"beat": b, "ton": 60, "vel": 100, "laenge": 0.25} for b in beats]}]}]}


def sicht(e, modus="pad", **kw):
    return {"eintrag": e, "projekt": projekt([0, 0.5]), "beat": None, "gewaehlt": 1, "slot": 1, "seite": 0, "modus": modus,
            "platz": 2, **kw}


def pixel(img, x, y):
    return img.getpixel((x, y))


def hat_pixel(img, x0, y0, x1, y1):
    return any(img.getpixel((x, y)) for x in range(x0, x1) for y in range(y0, y1))


def test_images_are_256_by_64_one_bit():
    links, rechts = G.bilder(sicht(stand()))
    assert links.size == rechts.size == (256, 64) and links.mode == rechts.mode == "1"


def test_left_title_row_and_track_names_for_takt16():
    links, rechts = G.bilder(sicht(stand()))
    assert hat_pixel(links, 0, 0, 256, 14)                       # title row
    for k in range(8):                                           # tracks 1..8 in two rows of four
        assert hat_pixel(links, (k % 4) * 64, (16, 40)[k // 4], (k % 4) * 64 + 62, (16, 40)[k // 4] + 12)
    assert hat_pixel(rechts, 0, 16, 62, 28)                      # PAD mode: the right display starts with track 9


def test_rb338_shows_two_track_names_and_nothing_else():
    links, rechts = G.bilder(sicht(stand("rb338", 2)))
    belegt = [k for k in range(8) if hat_pixel(links, (k % 4) * 64, (16, 40)[k // 4], (k % 4) * 64 + 62, (16, 40)[k // 4] + 12)]
    assert belegt == [0, 1]
    assert not hat_pixel(rechts, 0, 14, 256, 64)


def test_selected_track_is_inverted():
    links, _ = G.bilder(sicht(stand(), gewaehlt=2))
    assert pixel(links, 64 + 1, 17) == 1                         # the filled bar behind the selected name
    assert pixel(links, 1, 17) == 0


def test_step_mode_right_image_has_16_boxes_filled_for_trigs():
    links, rechts = G.bilder(sicht(stand(), "step"))
    assert hat_pixel(links, 0, 0, 256, 14)
    mitte = lambda i: pixel(rechts, i * 16 + 8, 28)   # noqa: E731  the inside of box i
    rand = lambda i: pixel(rechts, i * 16 + 1, 28)    # noqa: E731  its left edge
    assert [rand(i) for i in range(16)] == [1] * 16               # 16 boxes, all drawn (a 4-beat cell has 16 steps)
    assert [mitte(i) for i in range(16)] == [1, 0, 1] + [0] * 13   # trigs at beats 0 and 0.5 = steps 1 and 3


def test_step_mode_running_step_is_inverted():
    lauf = {"muster": 1, "ab_beat": 0}
    e = stand(lauf=lauf)
    # beat 0.25 is step 2 (no trig): the box becomes filled; beat 0.5 is step 3 (a trig): the box becomes hollow
    _, r2 = G.bilder(sicht(e, "step", beat=0.3))
    assert pixel(r2, 16 + 8, 28) == 1 and pixel(r2, 0 + 8, 28) == 1
    _, r3 = G.bilder(sicht(e, "step", beat=0.55))
    assert pixel(r3, 32 + 8, 28) == 0 and pixel(r3, 32 + 1, 28) == 1   # hollow but the frame stays
    assert pixel(r3, 8, 28) == 1


def test_step_mode_leaves_steps_beyond_the_cell_blank_and_pages():
    e = stand()
    e["spuren"][0]["zellen"][0]["laenge_beats"] = 2              # 8 steps
    _, rechts = G.bilder(sicht(e, "step"))
    assert pixel(rechts, 7 * 16 + 1, 28) == 1 and not hat_pixel(rechts, 8 * 16, 18, 256, 39)
    e["spuren"][0]["zellen"][0]["laenge_beats"] = 8              # 32 steps: page 2 of 2 draws all 16
    _, rechts = G.bilder(sicht(e, "step", seite=1))
    assert pixel(rechts, 15 * 16 + 1, 28) == 1


def test_empty_stand_draws_without_error():
    links, rechts = G.bilder(sicht(None))
    assert hat_pixel(links, 0, 0, 256, 14) and not hat_pixel(rechts, 0, 0, 256, 64)


def test_rawline_title_shows_the_type_name():
    assert G.TYPEN["rawline"] == "RAWLINE"
    links, _ = G.bilder(sicht(stand("rawline", 1)))
    assert hat_pixel(links, 0, 0, 256, 14)
    assert hat_pixel(links, 0, 16, 62, 28) and not hat_pixel(links, 64, 16, 126, 28)     # the one track only
