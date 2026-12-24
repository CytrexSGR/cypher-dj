# The library and the empty place as pictures: every word on the screen, none over another, and every word belongs to a control that
# does that right now. No device, no network.
import pytest

pytest.importorskip("numpy")
pytest.importorskip("PIL")

from PIL import Image  # noqa: E402

import s8_frame  # noqa: E402
import s8_library  # noqa: E402
from s8_fake import Refusal, Server  # noqa: E402
from s8_picture import assert_clean, spy_texts  # noqa: E402
from test_s8_library import HITS, LAGE, mid, routes  # noqa: E402
from test_s8_screen_frame import LONG, Screen, bridge  # noqa: E402

REF = {"letter": "B", "material": mid(2), "bpm": 126.0, "camelot": "9A"}


def library(place, kind, side=1, ref=REF, **extra):
    server = Server(routes())
    server.routes.update(extra)
    lib = s8_library.Library(lambda *a: None, anfrage=server, start=lambda fn: fn())
    assert lib.open(side, place, kind, ref)
    return lib


def picture(monkeypatch, tmp_path, name, lib, side=1, screen=None, **k):
    seen = spy_texts(monkeypatch)
    b = bridge(side=side, **k)
    b["library"] = lib
    img = s8_frame.frame(side, b, screen or Screen())
    assert_clean(seen, name)
    Image.fromarray(img).save(tmp_path / f"{name}.png")
    return img, [t for t, _ in seen]


def test_a_load_and_a_pre_listening_stand_where_the_hint_stood(monkeypatch, tmp_path):
    lib = library(1, "track")
    lib.start = lambda fn: None   # the answer never comes
    lib.press(1, None)
    _, words = picture(monkeypatch, tmp_path, "loading", lib)
    assert "loading Kettle Drum Motive ..." in words and not [w for w in words if w.startswith("BROWSE press")]
    monkeypatch.undo()
    lib = library(1, "track", **{"/mediathek/anschluss": {"treffer": [dict(HITS[0], titel=LONG)]}})
    lib.listen(1)
    _, words = picture(monkeypatch, tmp_path, "listening", lib)
    assert [w for w in words if w.startswith("listening: A very long title")], words


def test_the_next_list(monkeypatch, tmp_path):
    long = [dict(HITS[0], titel=LONG)] + HITS[1:]
    lib = library(1, "track", **{"/mediathek/anschluss": {"treffer": long}})
    _, words = picture(monkeypatch, tmp_path, "next", lib)
    for word in ("NEXT for B (9A 126)", "LOAD INTO A", "1/7", "title", "bpm", "key", "len", "Marble Room", "8B", "6:30",
                 "SOURCE", "NEXT", "BPM", "±6%", "KEY", "off", "PAGE", "1/2", "PLAY = A"):
        assert word in words, word
    assert any(w.endswith("…") for w in words), "a long title is cut to its column"
    assert "BROWSE press or CAPTURE = load · EDIT = listen · BACK = close" in words
    assert "LOOP SIZE" not in words and "NUDGE" not in words, "the dials mean the list now"


@pytest.mark.parametrize("side", [1, 2])
def test_an_unprepared_and_a_missing_track_say_so(monkeypatch, tmp_path, side):
    lib = library(side, "track", side=side)
    lib.scroll(side, 3)
    _, words = picture(monkeypatch, tmp_path, f"unprepared-{side}", lib, side=side)
    assert "to prep" in words and "missing" in words
    assert "BROWSE press = prepare · EDIT = listen · BACK = close" in words


def test_sets_folders_and_modules_are_lists_of_names(monkeypatch, tmp_path):
    lib = library(2, "leer")
    lib.dial(1, 1, 1)
    _, words = picture(monkeypatch, tmp_path, "sets", lib, place=2)
    assert "SETS" in words and "Friday (3)" in words and "BROWSE press = open · BACK = close" in words
    assert "BPM" not in words and "title" not in words
    monkeypatch.undo()
    for _ in range(2):
        lib.dial(1, 1, 1)
    _, words = picture(monkeypatch, tmp_path, "folders", lib, place=2)
    assert "FOLDERS" in words and "Techno (5)" in words
    monkeypatch.undo()
    _, words = picture(monkeypatch, tmp_path, "modules", library(5, "leer"), place=5)
    assert "MODULES" in words and "LOAD INTO E" in words and "Acid Line" in words
    assert "BROWSE press = load as SEQ · BACK = close" in words
    assert "SOURCE" not in words and "PAGE" in words


def test_a_refusal_takes_the_head_line(monkeypatch, tmp_path):
    lib = library(1, "track", **{"/laden": Refusal(400, fehler="material_fehlt")})
    lib.press(1, None)
    _, words = picture(monkeypatch, tmp_path, "refused", lib)
    assert "A: not loaded, file is missing" in words and "LOAD INTO A" not in words


def test_an_empty_list_says_why(monkeypatch, tmp_path):
    lib = library(1, "track", **{"/mediathek/anschluss": Refusal(503, fehler="mediathek_fehlt")})
    _, words = picture(monkeypatch, tmp_path, "no-library", lib)
    assert "no media library" in words and "title" not in words


def test_the_overview_of_the_marked_track_is_painted(monkeypatch, tmp_path):
    lib = library(1, "track")
    img, _ = picture(monkeypatch, tmp_path, "overview", lib)
    x, y, width, height = s8_frame.s8_pictures.OVERVIEW
    assert (img[y + 3:y + height - 3, x + 3:x + width - 3] == 40).all(), "the overview of the fake wave"


@pytest.mark.parametrize("name, place, word", [("empty-b", 2, "turn BROWSE = load a track or a module"),
                                               ("empty-h", 8, "turn BROWSE = load a module as SEQ")])
def test_an_empty_place_says_what_browse_loads(monkeypatch, tmp_path, name, place, word):
    seen = spy_texts(monkeypatch)
    b = bridge(place=place)
    if name == "empty-b":   # B is empty in this session
        session = {"container": [dict(c, typ="leer") if c["buchstabe"] == "B" else c for c in Screen().session["container"]]}
        screen = Screen(session=session)
        b["sicht"][1].show(2, session)
    else:
        screen = Screen()
    Image.fromarray(s8_frame.frame(1, b, screen)).save(tmp_path / f"{name}.png")
    words = [t for t, _ in seen]
    assert_clean(seen, name)
    assert word in words and f"{'ABCDEFGH'[place - 1]} is empty" in words
