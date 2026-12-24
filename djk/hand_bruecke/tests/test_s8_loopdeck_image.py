# Tests of the S8 loops view drawing: the column model (pure) and the loop player panel of the frame (Pillow). No device, no network.
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import s8_loopdeck as L  # noqa: E402
from test_s8_loopdeck import lauf, stand_deck, zelle  # noqa: E402


def voll():
    zellen = {s: {n: dict(zelle(farbe=(s * 3 + n) % 16, nr=n), name=f"loop {s}.{n}", beats=4) for n in range(1, 9)} for s in range(1, 5)}
    laeufe = {1: lauf(z=1), 2: lauf(z=2, wartend={"zelle": 3, "ab_beat": 40}), 3: lauf(z=None), 4: lauf(z=4, verwaist=True)}
    laeufe[1].update(ab_beat=8.0, versatz_beats=0.0)
    return stand_deck(zellen, laeufe, raster="takt")


def test_spalten_playing_cell_progress_and_rows():
    sp = L.spalten(voll(), 0, 9.0)             # beat 9, started at 8, loop of 4 beats: a quarter in
    assert len(sp) == 4
    assert sp[0]["name"] == "loop 1.1" and sp[0]["p"] == pytest.approx(0.25)
    assert sp[2]["name"] == "-" and sp[2]["p"] == 0.0     # nothing plays
    assert sp[3]["name"] == "-"                            # orphaned: the cell is gone
    assert sp[0]["zeilen"][0]["name"] == "loop 1.1" and sp[0]["zeilen"][0]["zustand"] == "spielt"
    assert sp[1]["zeilen"][0]["name"] == "loop 2.1" and sp[1]["zeilen"][0]["zustand"] == "gefuellt"
    assert sp[1]["zeilen"][1]["name"] == "loop 2.2" and sp[1]["zeilen"][1]["zustand"] == "spielt"


def test_spalten_row_pair_and_pending_and_empty():
    sp = L.spalten(voll(), 1, None)            # rows 3-4
    assert sp[0]["zeilen"][0]["zelle"] == 3 and sp[0]["zeilen"][1]["zelle"] == 4
    assert sp[1]["zeilen"][0]["zustand"] == "wartend"      # track 2 waits for cell 3
    assert sp[0]["p"] == 0.0                               # no beat known
    leer = L.spalten(stand_deck(), 0, 5.0)
    assert all(c["name"] == "-" and z["zustand"] == "leer" for c in leer for z in c["zeilen"])
    assert [c["p"] for c in L.spalten(None, 0, 5.0)] == [0.0] * 4


def test_spalten_progress_wraps_with_versatz_and_is_clamped_before_the_start():
    d = voll()
    d["spuren"][0]["lauf"].update(ab_beat=8.0, versatz_beats=2.0)
    assert L.spalten(d, 0, 9.0)[0]["p"] == pytest.approx(0.75)
    assert L.spalten(d, 0, 11.0)[0]["p"] == pytest.approx(0.25)   # wrapped
    assert L.spalten(d, 0, 7.0)[0]["p"] == pytest.approx(0.5)     # before ab_beat: stands at the offset


def test_raster_text():
    assert [L.raster_text(r) for r in L.RASTER] == ["1/4", "1/2", "BEAT", "BAR", "4 BARS"]
    assert L.raster_text(None) == "-"


def test_footer_text():
    assert L.fuss_text(0, "takt", "tief") == "ROWS 1-2  GRID BAR  LO"
    assert L.fuss_text(1, "takt", "filter") == "ROWS 3-4  GRID BAR  FLT"
    assert L.fuss_text(3, "4takte", "delay") == "ROWS 7-8  GRID 4 BARS  DLY"
    assert L.fuss_text(0, "1/4") == "ROWS 1-2  GRID 1/4  FLT"        # the layer is always named
    assert [L.fuss_text(0, "1/4", s).split("  ")[-1] for s in L.SCHICHTEN] == ["FLT", "LO", "MID", "HI", "HALL", "DLY"]


def loops_image(deck, nr, beat, paar=0, slice_fokus=None, offen=None, schicht="filter", haelfte=None, andere=None):
    """A frame-sized picture with only the loop player panel of side `nr` on it. `offen` = {track: [field, ...]} not picked up,
    `andere` = (side letter, half) of the other side when it shows the player too."""
    np = pytest.importorskip("numpy")
    image = pytest.importorskip("PIL.Image")
    draw = pytest.importorskip("PIL.ImageDraw")
    import s8_frame
    sicht = L.LoopSicht(nr - 1 if haelfte is None else haelfte)
    sicht.paar, sicht.schicht = paar, schicht
    if slice_fokus:
        sicht.slice, sicht.fokus = True, slice_fokus
    abholung = {(spur, feld): L.Abholung(nr, spur, feld) for spur, felder in (offen or {}).items() for feld in felder}
    bridge = {"ansicht": {}, "loops_sicht": {}, "abholung": abholung}
    if andere:
        bridge["ansicht"][3 - nr], bridge["loops_sicht"][3 - nr] = "loops", L.LoopSicht(andere[1])
    img = image.new("RGB", (s8_frame.W, s8_frame.H), s8_frame.HG)
    s8_frame.loops_panel(draw.Draw(img), {"nr": nr, "lsicht": sicht, "player": deck, "beat": beat, "bridge": bridge})
    return np.asarray(img).copy()


@pytest.mark.parametrize("stand", ["voll", "leer", "none", "dict"])
def test_the_loop_panel_stays_in_the_picture_zone(stand):
    import s8_frame
    deck = {"voll": voll, "leer": stand_deck, "none": lambda: None, "dict": dict}[stand]()
    for nr in (1, 2):
        bild = loops_image(deck, nr, 9.0, paar=1)
        top, bottom = s8_frame.PICTURE
        outside = bild.copy()
        outside[top:bottom, s8_frame.TAB_W:-s8_frame.TAB_W] = s8_frame.HG
        assert (outside == s8_frame.HG).all()


def test_the_loop_panel_without_a_beat_and_a_full_stand_differ():
    assert (loops_image(voll(), 1, None) != loops_image(None, 1, None)).any()


def test_the_loop_panel_slice_mode_draws_and_differs():
    a = loops_image(voll(), 1, 9.0)
    b = loops_image(voll(), 1, 9.0, slice_fokus=1)
    assert a.shape == b.shape and (a != b).any()


def test_the_loop_panel_marks_controls_that_have_not_picked_up():
    a = loops_image(voll(), 1, None)
    b = loops_image(voll(), 1, None, offen={2: ["fader_db", "filter"]})
    assert (a != b).any()
    assert b.shape == a.shape


def test_the_loop_panel_names_the_layer_in_the_header(monkeypatch):
    gesehen = []
    echt = L.fuss_text
    monkeypatch.setattr(L, "fuss_text", lambda *a: gesehen.append(a) or echt(*a))
    loops_image(voll(), 1, 9.0, paar=1, schicht="mitte")
    loops_image(voll(), 1, 9.0)
    assert gesehen[0][2] == "mitte" and gesehen[1][2] == "filter"


def test_the_loop_panel_marks_a_killed_band_of_the_shown_eq_layer():
    d = voll()
    d["spuren"][1]["kill"] = {"tief": False, "mitte": True, "hoch": False}
    mit = loops_image(d, 1, 9.0, schicht="mitte")
    d["spuren"][1]["kill"] = {"tief": True, "mitte": False, "hoch": False}
    ohne = loops_image(d, 1, 9.0, schicht="mitte")          # same layer, the band is not killed
    assert (mit != ohne).any()
    gleich = loops_image(d, 1, 9.0, schicht="filter")
    d["spuren"][1]["kill"] = {"tief": False, "mitte": True, "hoch": False}
    assert not (gleich != loops_image(d, 1, 9.0, schicht="filter")).any()   # no mark on the other layers


def test_kill_marks_lists_the_killed_tracks_of_the_layer():
    d = voll()
    d["spuren"][1]["kill"] = {"tief": False, "mitte": True, "hoch": False}
    d["spuren"][3]["kill"] = {"tief": True, "mitte": True, "hoch": False}
    assert L.kill_spuren(d, "mitte") == {2, 4}
    assert L.kill_spuren(d, "tief") == {4}
    assert L.kill_spuren(d, "filter") == set() and L.kill_spuren(d, "hall") == set() and L.kill_spuren(None, "mitte") == set()
