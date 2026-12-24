# The S8 screens as pictures: the frame with its eight place tabs, what each view writes, and that every word fits and lies over no
# other. No device, no network.
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

np = pytest.importorskip("numpy")
pytest.importorskip("PIL")

from PIL import Image  # noqa: E402

import konsole  # noqa: E402
import s8_deckkeys  # noqa: E402
import s8_frame  # noqa: E402
import s8_loopdeck as L  # noqa: E402
import s8_view as s8_sicht  # noqa: E402
from s8_picture import assert_clean, spy_texts  # noqa: E402
from test_s8_loopdeck import lauf, stand_deck, zelle  # noqa: E402

LONG = "A very long title that has to be cut somewhere before the marks of the desk and then some more of it"
SESSION = {
    "szenen": [{"name": n, "farbe": i} for i, n in enumerate(("intro", "groove", "break", "drop", "vox", "build", LONG, "outro"))],
    "container": [{"buchstabe": "A", "typ": "track", "name": ""}, {"buchstabe": "B", "typ": "track", "name": ""},
                  {"buchstabe": "C", "typ": "track", "name": ""}, {"buchstabe": "D", "typ": "strudel", "name": LONG},
                  {"buchstabe": "E", "typ": "seq", "name": "acid line"}, {"buchstabe": "F", "typ": "maschine", "name": "RAWLINE"},
                  {"buchstabe": "G", "typ": "stems", "name": "vox"}, {"buchstabe": "H", "typ": "leer", "name": ""},
                  {"buchstabe": "L", "typ": "loops", "name": "loops",
                   "spalten": [{"zellen": [{"farbe": 1}, None, {"farbe": 2}, None, None, None, None, None]} for _ in range(8)]}]}
DECK = {"titel": LONG, "basis_bpm": 126, "faktor": 1.0, "camelot": "12A", "takt_im_track": 133, "material_id": "m1",
        "loop": {"start": 8, "laenge": 64}, "status": 2}
LAGE = {"decks": [dict(DECK, deck=n) for n in range(1, konsole.PLAYERS + 1)], "uhr": {"bpm": 128.0, "takt": 1234, "schlag": 4},
        "regler": {"deck/1/fader": -60.0, "place/5/fader": -6.0, "place/5/filter": -0.5, "place/5/trim": 3.0, "loops/1/fader": 0.0,
                   "loops/1/filter": 0.0}}
SEQ = {"folgen": [{"name": "acid line with a long name", "editierbar": True, "laenge_beats": 4, "zeilen": [
    {"art": "noten", "name": n, "zellen": "x...o...X...x...", "teiler": 0.25} for n in
    ("kick with a long name", "hat", "acid", "clap", "rim", "tom", "ride", "crash", "more")]}]}


class Wave:
    beats_gesamt = 400.0
    eins = 0

    def band(self, q, cues, colour, breite, hoehe, beats=32):
        a = np.zeros((hoehe, breite, 3), dtype=np.uint8)
        a[hoehe // 4:hoehe // 2] = colour
        return a

    def ueber(self, q, cues, loop, breite, hoehe):
        return np.full((hoehe, breite, 3), 40, dtype=np.uint8)


class Screen:
    """What the screen loop knows from the page server."""

    def __init__(self, session=SESSION, levels=None, running=(), stems=None, orders=(), beat=None, slip=(), values=None, status=2,
                 finished=None, failed=None):
        self.failed = failed
        self.orders, self.beat, self.slip = list(orders), beat, set(slip)
        self.session, self.levels, self._running = session, levels or {}, set(running)
        self.stems = stems or {}
        self.values, self.status, self.finished = {} if values is None else values, status, finished

    def stem_values(self):
        return self.values

    def finished_order(self):
        return self.finished

    def session_now(self):
        return self.session

    def level(self, channel):
        return self.levels.get(channel)

    def running(self, place):
        return place in self._running

    def hotcues(self, nr):
        return {1: 0.0, 5: 16.0}

    def seq_platz(self, nr):
        return SEQ if nr == 5 else None

    def machine(self, nr):
        return None

    def group_muted(self, nr):
        return False

    def envelope(self, channel):
        return None

    def projekt_beat(self, bpm):
        return 1.0

    def kopf(self, nr):
        return {"material_id": "m1", "basis_bpm": 126, "faktor": 1.0, "status": self.status}, 16.0

    def welle(self, f):
        return Wave()

    def deck_fields(self, deck):
        return {"deck": deck, "status": 2}

    def open_orders(self):
        return self.orders

    def beat_now(self):
        return self.beat

    def failed_order(self):
        return self.failed

    def slip_on(self, deck):
        return deck in self.slip

    def has_stems(self, deck):
        return self.stems.get(deck)


class Player:
    def __init__(self):
        full = {s: {n: dict(zelle(farbe=(s * 3 + n) % 16, nr=n), name=LONG, beats=4) for n in range(1, 9)} for s in range(1, 5)}
        self.d = stand_deck(full, {1: lauf(z=1), 2: lauf(z=2, wartend={"zelle": 3, "ab_beat": 40})}, raster="takt")
        for spur in self.d["spuren"]:
            spur["fader_db"] = -6.0
        self.d["spuren"][1]["mute"] = True

    def deck(self, side):
        return self.d

    def beat_jetzt(self):
        return 9.0


def bridge(place=None, loops=False, shift=False, scenes=False, side=1, sync=False, lage=LAGE):
    keys = s8_deckkeys.DeskKeys()
    keys.shift[side] = shift
    keys.sync[side] = sync
    sicht = {1: s8_sicht.Side(1), 2: s8_sicht.Side(2)}
    if place:
        sicht[side].show(place, SESSION)
    sicht[side].scenes = scenes
    ansicht = {1: "deck", 2: "deck"}
    if loops:
        ansicht[side] = "loops"
    return {"lage": lage, "ansicht": ansicht, "sicht": sicht, "keys": keys, "loop_groesse": {1: 4, 2: 4}, "loopdeck": Player(),
            "loops_sicht": {1: L.LoopSicht(0), 2: L.LoopSicht(1)}, "abholung": {}}


def picture(monkeypatch, tmp_path, name, side=1, screen=None, **k):
    seen = spy_texts(monkeypatch)
    img = s8_frame.frame(side, bridge(side=side, **k), screen or Screen())
    assert img.shape == (272, 480, 3) and img.dtype.name == "uint8"
    assert_clean(seen, name)
    Image.fromarray(img).save(tmp_path / f"{name}.png")
    return img, [t for t, _ in seen]


def starts(words, prefix):
    return [w for w in words if w.startswith(prefix)]


def cell_pads(words):
    return [w for w in words if " CELL " in w]


VIEWS = {"deck": {}, "shift": {"shift": True}, "scenes": {"scenes": True}, "scenes_shift": {"scenes": True, "shift": True},
         "loops": {"loops": True}, "loops_shift": {"loops": True, "shift": True}, "seq": {"place": 5}, "machine": {"place": 6},
         "stems": {"place": 7}, "strudel": {"place": 4}, "other_deck": {"place": "other"}, "empty": {"place": 8},
         "seq_shift": {"place": 5, "shift": True}, "sync": {"sync": True}}


@pytest.mark.parametrize("side", [1, 2])
@pytest.mark.parametrize("name", sorted(VIEWS))
def test_every_view_is_clean_and_keeps_the_eight_tabs(monkeypatch, tmp_path, name, side):
    view = dict(VIEWS[name])
    if view.get("place") == "other":   # the track the other side plays
        view["place"] = 3 - side
    _, words = picture(monkeypatch, tmp_path, f"{name}-{side}", side=side, **view)
    for letter in "ABCDEFGH":
        assert letter in words, (name, side)
    head = f"PLAY = {'AB'[side - 1]}"   # beside a machine or SEQ deck it says that PLAY is the track's
    assert (f"{head} track" if name in ("seq", "seq_shift", "machine") else head) in words


def test_the_deck_view(monkeypatch, tmp_path):
    _, words = picture(monkeypatch, tmp_path, "deck")
    assert starts(words, "CUE ") == [f"CUE {n}" for n in range(1, 9)]
    assert starts(words, "MUTE ") == ["MUTE drums", "MUTE bass", "MUTE other", "MUTE vocals"]
    assert [w for w in ("LOOP SIZE", "NUDGE", "LEVEL", "HALL") if w in words] == ["LOOP SIZE", "NUDGE"]
    assert "SYNC" not in words and "-3:03" in words   # 400 beats at 126 bpm, 16 played
    # the running decks A to C read their time left where the kind stood
    assert [w for w in words if w in ("TRK", "STR", "SEQ", "MCH", "STM", "--")] == ["STR", "SEQ", "MCH", "STM", "--"]


def test_shift_changes_the_words_not_the_waveform(monkeypatch, tmp_path):
    plain, _ = picture(monkeypatch, tmp_path, "plain")
    monkeypatch.undo()
    held, words = picture(monkeypatch, tmp_path, "held", shift=True)
    assert words.count("PFL") == 8
    assert starts(words, "DEL ") == [f"DEL {n}" for n in range(1, 9)]
    assert starts(words, "SOLO ") == ["SOLO drums", "SOLO bass", "SOLO other", "SOLO vocals"] and not starts(words, "MUTE ")
    assert any(w.startswith("SHIFT") for w in words)
    top, bottom = s8_frame.PICTURE
    assert (plain[top:bottom, s8_frame.TAB_W:-s8_frame.TAB_W] == held[top:bottom, s8_frame.TAB_W:-s8_frame.TAB_W]).all()


def test_a_module_place_shows_its_strip_values_and_no_cue_pads(monkeypatch, tmp_path):
    _, words = picture(monkeypatch, tmp_path, "seq", place=5)
    assert not starts(words, "CUE ") and any("acid line" in w for w in words)
    for word in ("LEVEL", "FILTER", "HALL", "TRIM", "-6 dB", "-0.5", "off", "+3 dB"):
        assert word in words, word
    assert "LOOP SIZE" not in words


def test_a_mixer_place_has_only_the_hall_dial(monkeypatch, tmp_path):
    _, words = picture(monkeypatch, tmp_path, "strudel", place=4)
    assert "HALL" in words and "LEVEL" not in words and "TRIM" not in words


def test_an_empty_place_says_so_and_names_no_dial(monkeypatch, tmp_path):
    _, words = picture(monkeypatch, tmp_path, "empty", place=8)
    assert any("H is empty" in w for w in words)
    assert not [w for w in words if w in ("LEVEL", "FILTER", "HALL", "TRIM", "LOOP SIZE", "NUDGE")]


def test_without_a_live_project_the_screen_says_so(monkeypatch, tmp_path):
    _, words = picture(monkeypatch, tmp_path, "no_project", screen=Screen(session=s8_sicht.NO_PROJECT), place=5)
    assert "NO LIVE PROJECT" in words and not [w for w in words if w in ("LEVEL", "TRIM")]
    assert words.count("--") == 0   # nothing is claimed about the places


def test_the_held_scenes(monkeypatch, tmp_path):
    _, words = picture(monkeypatch, tmp_path, "scenes", scenes=True)
    assert starts(words, "SCENE ") == [f"SCENE {n}" for n in range(1, 9)]
    assert "1  intro" in words and words.count("stops") == 6   # only rows 1 and 3 hold clips


def test_the_loop_player(monkeypatch, tmp_path):
    _, words = picture(monkeypatch, tmp_path, "loops", loops=True)
    assert cell_pads(words) == [f"T{t} CELL {c}" for c in (1, 2) for t in (1, 2, 3, 4)]
    assert starts(words, "MUTE ") == ["MUTE 1", "MUTE 2", "MUTE 3", "MUTE 4"]
    assert starts(words, "TRK ") == ["TRK 1", "TRK 2", "TRK 3", "TRK 4"]
    for word in ("L LEVEL", "L FILTER", "L HALL", "L TRIM"):
        assert word in words
    assert any(w.startswith("LOOP 1-4") for w in words)
    monkeypatch.undo()
    _, held = picture(monkeypatch, tmp_path, "loops_shift", loops=True, shift=True)
    assert starts(held, "FLT 0 ") == [f"FLT 0 {n}" for n in range(1, 5)] and not starts(held, "MUTE ")


def test_sync_and_muted_stems_are_marked(monkeypatch, tmp_path):
    seen = spy_texts(monkeypatch)
    b = bridge(sync=True)
    b["keys"].fader(1, 1, 100)
    b["keys"].set_mute(1, 1, True)
    marked = s8_frame.frame(1, b, Screen())
    assert_clean(seen, "marked")
    assert "SYNC" in [t for t, _ in seen]
    monkeypatch.undo()
    plain = s8_frame.frame(1, bridge(), Screen())
    assert (plain != marked).any()


def red_keys(img):
    """Which of the four key words under the screen have the red field behind them."""
    y = s8_frame.COL_Y + 26
    return [n for n in (1, 2, 3, 4) if (img[y, s8_frame.TAB_W + (n - 1) * 100 + 4] == s8_frame.ROT).all()]


def test_the_red_field_marks_muted_stems_and_under_shift_the_solo():
    b = bridge()
    b["keys"].solo(1, 2)
    assert red_keys(s8_frame.frame(1, b, Screen())) == [1, 3, 4]
    b["keys"].shift[1] = True
    assert red_keys(s8_frame.frame(1, b, Screen())) == [2]
    b["keys"].solo(1, 2)
    b["keys"].set_mute(1, 4, True)
    assert red_keys(s8_frame.frame(1, b, Screen())) == []   # one muted stem is no solo


def test_a_closed_fader_reads_off(monkeypatch, tmp_path):
    lage = dict(LAGE, regler=dict(LAGE["regler"], **{"deck/1/fader": -200.0}))
    _, words = picture(monkeypatch, tmp_path, "closed", lage=lage)
    assert "fader off" in words


def test_words_on_a_dim_field_are_light():
    assert s8_frame.ink_on((255, 190, 32)) == s8_frame.HG
    assert s8_frame.ink_on((63, 47, 8)) == s8_frame.TEXT and s8_frame.ink_on((48, 16, 60)) == s8_frame.TEXT


def test_the_pre_listen_switch_and_a_level_change_the_tab(monkeypatch):
    silent = s8_frame.frame(1, bridge(), Screen())
    lage = dict(LAGE, regler=dict(LAGE["regler"], **{"place/6/pfl": 1.0}))
    assert (silent[:, 440:] != s8_frame.frame(1, bridge(lage=lage), Screen())[:, 440:]).any()
    loud = s8_frame.frame(1, bridge(), Screen(levels={"place/6": -6.0}, running={6}))
    assert (silent[:, 440:] != loud[:, 440:]).any()
    assert (silent[:, :440] == loud[:, :440]).all()


def test_the_loop_player_picture_follows_the_slice_focus_and_the_knob_layer():
    b = bridge(loops=True)
    a = s8_frame.frame(1, b, Screen())
    b["loops_sicht"][1].slice = True
    c = s8_frame.frame(1, b, Screen())
    b["loops_sicht"][1].slice, b["loops_sicht"][1].schicht = False, "mitte"
    d = s8_frame.frame(1, b, Screen())
    assert (a != c).any() and (a != d).any()


def test_a_frame_without_any_data_still_draws(monkeypatch):
    seen = spy_texts(monkeypatch)
    empty = {"ansicht": {1: "deck", 2: "deck"}, "sicht": {1: s8_sicht.Side(1), 2: s8_sicht.Side(2)}}
    s8_frame.frame(1, empty, Screen(session=None))
    assert_clean(seen, "no data")


def test_the_picture_is_redrawn_when_a_key_changes_what_it_shows():
    b = bridge()
    first = s8_frame.signature(1, b)
    for change in (lambda: b["sicht"][1].show(5), lambda: b["keys"].shift.update({1: True}), lambda: b["keys"].sync.update({1: True}),
                   lambda: setattr(b["sicht"][1], "scenes", True), lambda: b["ansicht"].update({1: "loops"}),
                   lambda: b["keys"].set_mute(1, 2, True)):
        change()
        now = s8_frame.signature(1, b)
        assert now != first
        first = now
    assert s8_frame.signature(1, b) == first


def test_the_tab_colours_are_the_ones_of_the_page():
    import json
    import re
    ui = Path(__file__).resolve().parents[2] / "ui" / "public"
    css = (ui / "style.css").read_text() + (ui / "bedien" / "theme.css").read_text() + (ui / "wave-editor" / "wave-editor.css").read_text()
    places = json.loads((Path(__file__).resolve().parents[2] / "contract" / "pult.json").read_text())["container"]
    for p in places:
        if p["id"] not in s8_frame.PLACE_COLOUR:
            continue
        hexes = re.findall(re.escape(p["colour"]) + r":\s*#([0-9a-fA-F]{6})", css)
        assert tuple(int(hexes[-1][i:i + 2], 16) for i in (0, 2, 4)) == s8_frame.PLACE_COLOUR[p["id"]], p["id"]
    assert sorted(s8_frame.PLACE_COLOUR) == list("ABCDEFGH")


def test_in_slice_mode_shift_leaves_the_pads_as_slices(monkeypatch, tmp_path):
    seen = spy_texts(monkeypatch)
    b = bridge(loops=True, shift=True)
    b["loops_sicht"][1].slice = True
    s8_frame.frame(1, b, Screen())
    assert_clean(seen, "slice shift")
    words = [t for t, _ in seen]
    assert starts(words, "SLICE ") == [f"SLICE {n}" for n in range(1, 9)] and not starts(words, "STOP ")


def test_a_track_without_stems_says_so_and_marks_no_key(monkeypatch, tmp_path):
    b = bridge()
    b["keys"].set_mute(1, 2, True)
    seen = spy_texts(monkeypatch)
    img = s8_frame.frame(1, b, Screen(stems={1: False}))
    words = [t for t, _ in seen]
    assert_clean(seen, "no stems")
    assert words.count("A no stems") == 4 and not starts(words, "MUTE ")
    assert not [w for w in words if w.endswith(("DRUMS", "BASS", "OTHER", "VOCALS"))] and red_keys(img) == []


def test_with_shift_the_scene_pads_answer_for_the_half_of_the_side(monkeypatch, tmp_path):
    empty, full = {"zellen": [None] * 8}, {"zellen": [{"farbe": 1}] + [None] * 7}
    session = dict(SESSION, container=SESSION["container"][:8] + [dict(SESSION["container"][8], spalten=[empty] * 4 + [full] * 4)])

    def pad_one(shift):
        img = s8_frame.frame(1, bridge(scenes=True, shift=shift), Screen(session=session))
        return img[s8_frame.PADS_Y:s8_frame.PADS_Y + s8_frame.CELL_H, s8_frame.TAB_W + 6].tobytes()

    assert pad_one(False) != pad_one(True), "row 1 has no clip on tracks 1 to 4: the pad is no filled field"


# -- the deck picture ---------------------------------------------------------------------------------------------------

SECTION = {"name": "voll", "takt": 3, "von_takten": 16, "bis_wechsel_takte": 8, "danach": "drop"}


def lage_with(**deck1):
    return dict(LAGE, decks=[dict(DECK, deck=1, **deck1)] + [dict(DECK, deck=n) for n in (2, 3, 4)])


def words_of(monkeypatch, tmp_path, name, **k):
    _, words = picture(monkeypatch, tmp_path, name, **k)
    return words


def test_the_side_shows_the_deck_it_plays(monkeypatch, tmp_path):
    words = words_of(monkeypatch, tmp_path, "deck_c", place=3, lage=lage_with())
    assert "PLAY = C" in words and starts(words, "CUE ") and "LOOP SIZE" in words
    assert "A" in words, "the strip of the other side's deck is named"


def test_the_screen_counts_down_to_the_next_section(monkeypatch, tmp_path):
    assert "next: DROP in 8 bars" in words_of(monkeypatch, tmp_path, "countdown", lage=lage_with(abschnitt=SECTION))
    monkeypatch.undo()
    last = {"name": "outro", "takt": 1, "von_takten": 4, "bis_wechsel_takte": 1}
    assert "OUTRO ends in 1 bar" in words_of(monkeypatch, tmp_path, "last", lage=lage_with(abschnitt=last))
    monkeypatch.undo()
    assert "bar 133" in words_of(monkeypatch, tmp_path, "none", lage=lage_with())


class Phased(Screen):
    """Screen knowledge with the two decks at chosen beats; the first downbeat of both tracks sits at beat 2."""

    def __init__(self, a, b, running=True, **k):
        super().__init__(**k)
        self.beats, self.status = {1: a, 2: b, 3: 0.0, 4: 0.0}, 2 if running else 1

    def kopf(self, nr):
        return {"material_id": "m1", "basis_bpm": 126, "faktor": 1.0, "status": self.status}, self.beats[nr]

    def welle(self, f):
        w = Wave()
        w.eins = 2
        return w


@pytest.mark.parametrize("a, b, word", [(10.0, 30.1, "BAR ok"), (11.0, 30.0, "BAR +1"), (9.0, 30.0, "BAR -1"),
                                        (12.0, 30.0, "BAR +2"), (10.5, 30.0, "off beat")])
def test_the_screen_says_how_the_bar_sits_on_the_other_deck(monkeypatch, tmp_path, a, b, word):
    words = words_of(monkeypatch, tmp_path, "phase", screen=Phased(a, b))
    assert word in words


def test_a_stopped_deck_has_no_bar_reading(monkeypatch, tmp_path):
    words = words_of(monkeypatch, tmp_path, "stopped", screen=Phased(10.0, 30.0, running=False))
    assert not [w for w in words if w.startswith("BAR ") or w == "off beat"]


def test_the_dials_name_zoom_and_jump(monkeypatch, tmp_path):
    words = words_of(monkeypatch, tmp_path, "dials")
    assert [w for w in words if w in ("LOOP SIZE", "NUDGE", "ZOOM", "JUMP")] == ["LOOP SIZE", "NUDGE", "ZOOM", "JUMP"]
    assert "8 bars" in words and "1 beat" in words
    monkeypatch.undo()
    held = words_of(monkeypatch, tmp_path, "dials_shift", shift=True)
    assert "JUMP 4" in held and "1 bar" in held


def test_the_other_deck_is_drawn_at_the_same_place_of_the_same_zoom(monkeypatch):
    calls = []

    class Traced(Wave):
        def band(self, q, cues, colour, breite, hoehe, beats):
            calls.append((q, colour, hoehe, beats))
            return super().band(q, cues, colour, breite, hoehe)

    class S(Screen):
        def welle(self, f):
            return Traced()

    b = bridge()
    b["zoom"] = {1: 16, 2: 32}
    s8_frame.frame(1, b, S())
    assert [(c[1], c[3]) for c in calls] == [(s8_frame.PLACE_COLOUR["A"], 16), (s8_frame.PLACE_COLOUR["B"], 16)]
    assert calls[0][2] > calls[1][2], "the own deck is the tall one"


def test_a_section_without_a_name_is_just_the_next_section():
    a = {"name": "voll", "bis_wechsel_takte": 4, "danach": "unbekannt"}
    assert s8_frame.section_text({"abschnitt": a}) == "next section in 4 bars"
    assert s8_frame.section_text({"abschnitt": {"name": "unbekannt", "bis_wechsel_takte": 1}}) == "section ends in 1 bar"
    assert s8_frame.section_text({}) is None


# -- recording and play grips ----------------------------------------------------------------------------------------------

def order(**more):
    return dict({"id": 1, "quelle": "container/5", "beats": 16, "zustand": "laeuft", "ab_beat": 64}, **more)


@pytest.mark.parametrize("o, beat, words", [
    (order(), 45.0, "REC E in 5 bars"),
    (order(), 59.5, "REC E in 2 bars"),
    (order(), 61.0, "REC E in 3 beats"),
    (order(), 63.5, "REC E in 1 beat"),
    (order(), 64.0, "REC E bar 1 of 4"),
    (order(), 79.9, "REC E bar 4 of 4"),
    (order(beats=0), 72.5, "REC E open, bar 3"),
    (order(zustand="wartet", ab_beat=None), 72.0, "REC E waiting"),
    (order(), None, "REC E")])
def test_the_recording_is_counted_down_and_then_counted(o, beat, words):
    assert s8_frame.rec_text(o, beat) == words


def test_the_screen_counts_down_and_marks_the_tab(monkeypatch, tmp_path):
    screen = Screen(orders=[order()], beat=45.0)
    words = words_of(monkeypatch, tmp_path, "rec", screen=screen, place=5)
    assert "REC E in 5 bars" in words and words.count("REC") == 1
    monkeypatch.undo()
    other = words_of(monkeypatch, tmp_path, "rec_other", screen=screen, side=2)
    assert "REC E in 5 bars" in other, "the countdown stays visible when the side shows something else"


def test_a_side_counts_the_recording_of_the_place_it_shows(monkeypatch, tmp_path):
    screen = Screen(orders=[order(), order(id=2, quelle="container/6", ab_beat=48)], beat=45.0)
    assert "REC F in 3 beats" in words_of(monkeypatch, tmp_path, "rec_f", screen=screen, place=6)


def test_a_refused_recording_says_why(monkeypatch, tmp_path):
    b = bridge()
    b["loopdeck"].abgelehnt = ("REC E refused: its track is full", time.monotonic())
    seen = spy_texts(monkeypatch)
    s8_frame.frame(1, b, Screen())
    assert_clean(seen, "refused")
    assert "REC E refused: its track is full" in [t for t, _ in seen]
    b["loopdeck"].abgelehnt = ("REC E refused: its track is full", time.monotonic() - 10)
    seen.clear()
    s8_frame.frame(1, b, Screen())
    assert not [t for t, _ in seen if t.startswith("REC E")]


def test_held_freeze_names_the_rolls_and_jumps(monkeypatch, tmp_path):
    b = bridge()
    b["sicht"][1].freeze = True
    seen = spy_texts(monkeypatch)
    s8_frame.frame(1, b, Screen())
    assert_clean(seen, "freeze")
    words = [t for t, _ in seen]
    assert starts(words, "ROLL ") == ["ROLL 1/4", "ROLL 1/2", "ROLL 1", "ROLL 2"]
    assert starts(words, "JUMP ") == ["JUMP -16", "JUMP -4", "JUMP +4", "JUMP +16"] and not starts(words, "CUE ")


def test_slip_is_shown_while_it_is_on(monkeypatch, tmp_path):
    assert "FLUX" in words_of(monkeypatch, tmp_path, "slip", screen=Screen(slip={1}))
    monkeypatch.undo()
    assert "FLUX" not in words_of(monkeypatch, tmp_path, "no_slip")


@pytest.mark.parametrize("view, hint", [({}, "capture = open REC"), ({"place": 5}, "capture = open REC"),
                                        ({"loops": True}, "cue = to start"), ({"place": 8}, "cue = to start")])
def test_the_shift_line_names_only_what_shift_does_here(monkeypatch, tmp_path, view, hint):
    words = words_of(monkeypatch, tmp_path, "shift_line", shift=True, lage=lage_with(loop=None), **view)
    line = next(w for w in words if w.startswith("SHIFT"))
    assert hint in line
    assert ("capture" in line) == (hint == "capture = open REC")


@pytest.mark.parametrize("o, own, hint", [
    (order(), {5: 1}, "capture = cancel REC"), (order(beats=0), {5: 1}, "capture = open REC"),
    (order(quelle="container/6"), {5: 1}, "capture = open REC"),
    (order(), {}, "capture = open REC"),                  # ordered by the agent or the page: CAPTURE leaves it alone
    (order(id=2), {5: 1}, "capture = open REC")])
def test_the_shift_line_says_that_capture_cancels_only_its_own_fixed_recording(monkeypatch, tmp_path, o, own, hint):
    monkeypatch.setattr(Player, "capture_orders", own, raising=False)
    words = words_of(monkeypatch, tmp_path, "shift_cancel", shift=True, lage=lage_with(loop=None), screen=Screen(orders=[o]), place=5)
    assert hint in next(w for w in words if w.startswith("SHIFT"))


def test_with_a_running_loop_the_shift_line_names_the_move(monkeypatch, tmp_path):
    words = words_of(monkeypatch, tmp_path, "shift_loop", shift=True)
    assert next(w for w in words if w.startswith("SHIFT")).endswith("turn LOOP = move")
