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
        assert spur_zelle(links, k)
    assert spur_zelle(rechts, 0)                                 # PAD mode: the right display starts with track 9


def spur_zelle(img, k):
    y = G.ZEILEN_Y[k // 4]
    return hat_pixel(img, (k % 4) * 64, y + 1, (k % 4) * 64 + 62, y + 11)


def test_rb338_shows_two_track_names_and_nothing_else():
    links, rechts = G.bilder(sicht(stand("rb338", 2)))
    belegt = [k for k in range(8) if spur_zelle(links, k)]
    assert belegt == [0, 1]
    assert not hat_pixel(rechts, 0, 14, 256, 64)


def test_selected_track_is_inverted():
    links, _ = G.bilder(sicht(stand(), gewaehlt=2))
    y = G.ZEILEN_Y[0] + 1
    assert pixel(links, 64 + 1, y) == 1                          # the filled bar behind the selected name
    assert pixel(links, 1, y) == 0


def knoepfe(*liste, titel="FILTER", seiten=2, seite=0):
    return {"seite": seite, "seiten": seiten, "titel": titel, "knoepfe": list(liste) + [None] * (8 - len(liste))}


def k(name, text, wert=0.5, **mehr):
    return {"param": "k1", "name": name, "text": text, "wert": wert, **mehr}


def spalte_name(img, i):
    return hat_pixel(img, i * 64, G.NAME_Y + 2, i * 64 + 63, G.WERT_Y)


def spalte_wert(img, i):
    return hat_pixel(img, i * 64, G.WERT_Y + 2, i * 64 + 63, 64)


def test_name_and_value_stand_over_their_knob_four_columns_a_display():
    kn = knoepfe(k("Cutoff", "800 Hz"), k("Reso", "30 %"), None, k("Decay", "0.60 s"), k("Env", "40 %"), None, None, k("Vol", "-2.3 dB"))
    links, rechts = G.bilder(sicht(stand(), knoepfe=kn))
    assert [spalte_name(links, i) for i in range(4)] == [True, True, False, True]
    assert [spalte_wert(links, i) for i in range(4)] == [True, True, False, True]
    assert [spalte_name(rechts, i) for i in range(4)] == [True, False, False, True]
    assert [spalte_wert(rechts, i) for i in range(4)] == [True, False, False, True]
    for img in (links, rechts):                                  # columns do not run into each other
        for i in range(1, 4):
            assert not hat_pixel(img, i * 64 - 1, G.NAME_Y + 2, i * 64 + 1, 64)


def test_the_bar_over_a_knob_follows_its_value():
    links, _ = G.bilder(sicht(stand(), knoepfe=knoepfe(k("A", "0 %", 0.0), k("B", "100 %", 1.0))))
    breite = lambda i: sum(pixel(links, x, G.BALKEN_Y - 1) for x in range(i * 64, i * 64 + 64))   # noqa: E731
    assert breite(0) <= 1 and breite(1) > 50 and breite(2) == 0


def test_long_names_and_values_are_shortened_to_their_column():
    lang = k("Filter env amount of the second oscillator", "Low-pass 24 dB per octave", kurz="ENV AMOUNT")
    links, _ = G.bilder(sicht(stand(), knoepfe=knoepfe(lang, k("x", "y"))))
    assert not hat_pixel(links, 63, G.NAME_Y + 2, 65, 64)


def test_knob_name_prefers_the_label_then_the_short_one_and_drops_the_box_word_the_page_shares():
    from PIL import Image, ImageDraw
    import mk2
    d = ImageDraw.Draw(Image.new("1", (256, 64), 0))
    name = lambda n, titel="", gemeinsam=False, **m: G.knopf_name(d, k(n, "", **m), titel, gemeinsam, mk2)   # noqa: E731
    assert name("Cutoff", kurz="CUTOFF") == "Cutoff"
    assert name("Filter env amount", kurz="ENV AMT") == "Env Amt"
    assert name("Filter env amount", kurz="ENV AMOUNT") == "Env Amt"       # the short label, abbreviated, not the long one squeezed
    assert name("Kick level", "KICK", True) == "Level"
    assert name("Kick level", "KICK", False) == "Kick level"
    assert name("Low tom tune", "TOMS", True) == "Low tune" and name("Tom level", "TOMS", True) == "Level"
    assert G._gemeinsam("TOMS", [k("Tom level", ""), k("Low tom tune", ""), None])
    assert not G._gemeinsam("HATS", [k("Hat level", ""), k("Closed decay", "")])   # not every name carries the word
    assert name("LFO 1 Speed") == "L1 Speed" and name("LFO 1 Dest") == "L1 Dest"   # one way for both LFOs on a page
    assert d.textlength(name("Rather unbelievably long knob name"), font=mk2.F_KLEIN) <= 61


def test_the_track_and_the_page_of_the_knobs_are_named_on_the_right():
    _, ohne = G.bilder(sicht(stand(), knoepfe=None))
    _, mit = G.bilder(sicht(stand(), knoepfe=knoepfe(k("A", "1"), titel="FILTER", seiten=3)))
    assert hat_pixel(mit, 150, 0, 256, 12) and not hat_pixel(ohne, 150, 0, 256, 12)


def test_a_track_without_knobs_says_so_and_keeps_the_columns_empty():
    links, rechts = G.bilder(sicht(stand(), knoepfe={"seite": 0, "seiten": 0, "titel": "", "knoepfe": [None] * 8}))
    assert hat_pixel(rechts, 150, 0, 256, 12)
    assert not hat_pixel(links, 0, G.BALKEN_Y - 1, 256, 64) and not hat_pixel(rechts, 0, G.BALKEN_Y - 1, 256, 64)


IN_BOX = 18                                                      # a row through the step boxes


def test_step_mode_right_image_has_16_boxes_filled_for_trigs():
    links, rechts = G.bilder(sicht(stand(), "step"))
    assert hat_pixel(links, 0, 0, 256, 14)
    mitte = lambda i: pixel(rechts, i * 16 + 8, IN_BOX)   # noqa: E731  the inside of box i
    rand = lambda i: pixel(rechts, i * 16 + 1, IN_BOX)    # noqa: E731  its left edge
    assert [rand(i) for i in range(16)] == [1] * 16               # 16 boxes, all drawn (a 4-beat cell has 16 steps)
    assert [mitte(i) for i in range(16)] == [1, 0, 1] + [0] * 13   # trigs at beats 0 and 0.5 = steps 1 and 3


def test_step_mode_running_step_is_inverted():
    lauf = {"muster": 1, "ab_beat": 0}
    e = stand(lauf=lauf)
    # beat 0.25 is step 2 (no trig): the box becomes filled; beat 0.5 is step 3 (a trig): the box becomes hollow
    _, r2 = G.bilder(sicht(e, "step", beat=0.3))
    assert pixel(r2, 16 + 8, IN_BOX) == 1 and pixel(r2, 0 + 8, IN_BOX) == 1
    _, r3 = G.bilder(sicht(e, "step", beat=0.55))
    assert pixel(r3, 32 + 8, IN_BOX) == 0 and pixel(r3, 32 + 1, IN_BOX) == 1   # hollow but the frame stays
    assert pixel(r3, 8, IN_BOX) == 1


def test_step_mode_leaves_steps_beyond_the_cell_blank_and_pages():
    e = stand()
    e["spuren"][0]["zellen"][0]["laenge_beats"] = 2              # 8 steps
    _, rechts = G.bilder(sicht(e, "step"))
    assert pixel(rechts, 7 * 16 + 1, IN_BOX) == 1 and not hat_pixel(rechts, 8 * 16, 12, 256, 37)
    e["spuren"][0]["zellen"][0]["laenge_beats"] = 8              # 32 steps: page 2 of 2 draws all 16
    _, rechts = G.bilder(sicht(e, "step", seite=1))
    assert pixel(rechts, 15 * 16 + 1, IN_BOX) == 1


def geschrieben(monkeypatch, s):
    """Every text the two displays draw for `s`."""
    from PIL import ImageDraw
    texte, text = [], ImageDraw.ImageDraw.text
    monkeypatch.setattr(ImageDraw.ImageDraw, "text", lambda self, xy, t, *a, **kw: (texte.append(t), text(self, xy, t, *a, **kw))[1])
    G.bilder(s)
    return texte


def test_step_mode_numbers_its_16_steps_under_the_boxes_clear_of_the_knobs(monkeypatch):
    kn = knoepfe(k("Cutoff", "1 Hz", 1.0))
    texte = geschrieben(monkeypatch, sicht(stand(), "step", knoepfe=kn))
    assert [t for t in texte if t.isdigit()] == [str(i) for i in range(1, 17)]
    monkeypatch.undo()
    _, rechts = G.bilder(sicht(stand(), "step", knoepfe=kn))
    for i in range(16):
        assert hat_pixel(rechts, i * 16, 26, i * 16 + 16, 36), f"number of step {i + 1}"
    assert not hat_pixel(rechts, 0, 36, 256, G.BALKEN_Y - 1)      # one dark row between the numbers and the bars
    zweite = geschrieben(monkeypatch, sicht(stand(), "step", seite=1))
    assert not [t for t in zweite if t.isdigit()]                 # a cell of 16 steps has no second page


def test_the_head_lines_say_what_their_numbers_count(monkeypatch):
    kn = knoepfe(k("A", "1"), titel="PLAY", seiten=8)
    texte = geschrieben(monkeypatch, sicht(stand(), "step", knoepfe=kn))
    assert "TAKT-16  place 2   STEP   pattern 1" in texte
    assert "1 Trk1   page 1/1" in texte
    assert "knobs 1/8  PLAY" in texte
    monkeypatch.undo()
    lang = geschrieben(monkeypatch, sicht(stand(), knoepfe=knoepfe(k("A", "1"), titel="PAN AND STEPS +2", seiten=8, seite=7)))
    assert any(t.startswith("knobs 8/8  ") for t in lang), "a long box title is shortened, not the count in front of it"
    monkeypatch.undo()
    ohne = geschrieben(monkeypatch, sicht(None, platz=None))
    assert "(no box)   PAD   pattern 1" in ohne


def test_empty_stand_draws_without_error():
    links, rechts = G.bilder(sicht(None))
    assert hat_pixel(links, 0, 0, 256, 14) and not hat_pixel(rechts, 0, 0, 256, 64)


def test_rawline_title_shows_the_type_name():
    assert G.TYPEN["rawline"] == "RAWLINE"
    links, _ = G.bilder(sicht(stand("rawline", 1)))
    assert hat_pixel(links, 0, 0, 256, 14)
    assert hat_pixel(links, 0, 16, 62, 28) and not hat_pixel(links, 64, 16, 126, 28)     # the one track only


def test_a_track_goes_by_the_word_of_the_step_windows():
    wort = G.spur_wort
    assert wort({"name": "B.1", "label": "kick"}, 1) == "1 KICK"                # the default name says nothing: what it plays
    assert wort({"name": "M2.3", "label": "snare"}, 3) == "3 SNARE"             # the default name of an older project
    assert wort({"name": "Ride 2", "label": "ride"}, 7) == "7 Ride 2"           # his own name wins
    assert wort({"name": "B.4"}, 4) == "T4"                                     # nothing to say: T<nr>, as the page
    assert wort({}, 5) == "T5"
