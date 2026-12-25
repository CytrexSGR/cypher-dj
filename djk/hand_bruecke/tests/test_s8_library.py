# The library on an S8 screen: BROWSE opens it, scrolls and loads, CAPTURE loads too, EDIT pre-listens, BACK goes up and closes.
# Fake reports and a page server in memory: no device, no network, no core.
import json

import pytest

import s8_fake
import s8_map as K
from s8_fake import Refusal

SESSION = {"container": [{"buchstabe": b, "typ": t, "name": n} for b, t, n in (
    ("A", "track", ""), ("B", "leer", ""), ("C", "track", ""), ("D", "strudel", "pad d"),
    ("E", "leer", ""), ("F", "maschine", "rawline"), ("G", "seq", "acid"), ("H", "leer", ""), ("L", "loops", "loops"))]}


def mid(n):
    return f"{n:016x}"


LAGE = {"decks": [{"deck": 1, "material_id": mid(1), "titel": "Night Drive", "basis_bpm": 126, "faktor": 1.0, "camelot": "8A"},
                  {"deck": 2, "material_id": mid(2), "titel": "Glass Harbour", "basis_bpm": 126, "faktor": 1.0, "camelot": "9A"}],
        "uhr": {"bpm": 126}}


def hit(n, title, bpm=126, key="9A", seconds=400, ready=True, prep=None, there=True):
    return {"titel": title, "bpm": bpm, "camelot": key, "dauer_s": seconds, "material_id": mid(n), "pfad_da": there,
            "im_bestand": ready, "vorbereitung": prep, "punkte": 1, "zug": "gleich", "gruende": []}


HITS = [hit(11, "Kettle Drum Motive", 128, "8A", 422), hit(12, "Marble Room", 126, "8B", 390), hit(13, "North Pier", 134, "10A", 315),
        hit(14, "Unprepared", 125, "9A", 300, ready=False), hit(15, "Lost File", 126, "9A", 300, ready=False, there=False),
        hit(16, "Six", 126), hit(17, "Seven", 126)]
STOCK = [{"material_id": mid(n), "titel": t, "camelot": k, "quelle_bpm": b, "dauer_s": s, "basis_bpm": 126, "fassung": f, "stems": True}
         for n, t, k, b, s, f in ((11, "Kettle Drum Motive", "8A", 128, 422, 1), (11, "Kettle Drum Motive", "8A", 128, 422, 2),
                                  (12, "Marble Room", "8B", 126, 390, 1), (20, "Zulu", "3B", 140, 200, 1))]
MODULES = [{"slug": "acid-line", "name": "Acid Line", "werkbank": True, "geaendert": "", "zuletzt": ""},
           {"slug": "a-set", "name": "Plain project", "geaendert": "", "zuletzt": ""},
           {"slug": "broken", "name": "Broken", "werkbank": True, "fehler": "json", "geaendert": "", "zuletzt": ""}]
SETS = [{"slug": "friday", "name": "Friday", "art": "set", "posten": 3}]
FRIDAY = {"slug": "friday", "name": "Friday", "posten": [
    {"id": "p1", "art": "track", "material_id": mid(31), "titel": "One", "bpm": 126, "camelot": "8A", "dauer_s": 100, "status": "ready",
     "laden_mid": mid(32)},
    {"id": "p2", "art": "loop", "material_id": mid(33), "titel": "A loop", "status": "ready"},
    {"id": "p3", "art": "track", "material_id": mid(34), "titel": "Two", "bpm": 90, "camelot": "1A", "dauer_s": 120, "status": "prepare",
     "laden_mid": None}]}
TREE = {"ordner": [{"pfad": "/music/Techno/2025", "n": 2}, {"pfad": "/music/Techno/2026", "n": 3}, {"pfad": "/music/Dub", "n": 1}]}
FOLDER = {"gesamt": 1, "seite": 0, "treffer": [{"titel": "Deep One", "name": "deep-one.wav", "bpm": 124, "camelot": "7A",
                                                 "dauer_s": 360, "material_id": mid(41), "status": "ready", "laden_mid": mid(41)}]}


def routes():
    return {"/mediathek/anschluss": {"treffer": HITS, "lauf": {}, "bewertet": 7}, "/bestand": STOCK, "/proj/liste": MODULES,
            "/sammlungen": SETS, "/sammlungen/friday": FRIDAY, "/stoebern/baum": TREE, "/stoebern": FOLDER,
            "/laden": {"ok": True, "felder": {"id": 7}}, "/plaetze": {"ok": True}, "/seq/modul": {"ok": True},
            "/mediathek/vorbereiten": {"material_id": mid(14), "status": "laeuft"}, "/vorhoeren": {"ok": True}}


def desk(session=SESSION, lage=LAGE, **extra):
    g = s8_fake.Geraet()
    g.b.stand["session"] = session
    g.b.stand["lage"] = lage
    g.server.routes.update(routes())
    g.server.routes.update(extra)
    g.tasten()
    return g


def turn(g, steps=1, side="left", shift=False):
    """Turn the BROWSE encoder of a side by `steps` detents (one report per detent)."""
    byte = 1 if side == "left" else 2
    held = (f"{side}_shift",) if shift else ()
    at = g.alt1[byte] >> 4
    for _ in range(abs(steps)):
        at = (at + (1 if steps > 0 else -1)) % 16
        g.tasten(*held, nibble={byte: at << 4})


def press(g, *names):
    """Press and release, keeping the encoder positions of the last report."""
    keep = {b: g.alt1[b] for b in (1, 2)}
    g.tasten(*names, nibble=keep)
    g.tasten(nibble=keep)


def view(g, side=1):
    return g.b.library.view(side)


def titles(g, side=1):
    return [r["title"] for r in view(g, side)["rows"]]


def marked(g, side=1):
    return next(r["title"] for r in view(g, side)["rows"] if r["marked"])


def dial(g, n, steps=1, side="left"):
    """One step of screen dial n (1..4)."""
    enc = f"{side}_screen_encoder_{n}"
    if not g.enc_alt:
        g.analog()
    g.analog(encoder={**g.enc_alt, enc: (g.enc_alt.get(enc, 0) + 40 * steps) % 1000})   # the other encoders stay


def to_source(g, source):
    for _ in range(8):
        if view(g)["dials"][0][1] == source:
            return
        dial(g, 1, 1 if ("NEXT", "SETS", "READY", "FOLDERS", "MODULES").index(source)
             > ("NEXT", "SETS", "READY", "FOLDERS", "MODULES").index(view(g)["dials"][0][1]) else -1)
    raise AssertionError(source)


# -- the keys -------------------------------------------------------------------------------------------------------------

def test_the_two_encoder_presses_are_in_the_key_map():
    bits = {name: (byte, mask, note) for name, byte, mask, _, note in K.tasten()}
    assert bits["left_browse_press"] == (4, 0x08, 51) and bits["right_browse_press"] == (12, 0x08, 51)
    assert bits["left_loop_press"] == (7, 0x10, 52) and bits["right_loop_press"] == (15, 0x10, 52)
    others = [(byte, mask) for name, (byte, mask, _) in bits.items()]
    assert len(others) == len(set(others))


def test_pressing_the_loop_encoder_is_the_loop_key():
    g = desk()
    press(g, "left_loop_press")
    assert g.aufrufe == [("loop", (1, 4))] and g.midi == []


def test_browse_no_longer_moves_the_deck_it_opens_the_library():
    g = desk()
    turn(g)
    assert g.aufrufe == [] and g.server.posts() == []
    assert g.b.library.is_open(1) and not g.b.library.is_open(2)


def test_pressing_browse_outside_the_library_does_nothing():
    g = desk()
    press(g, "left_browse_press")
    press(g, "left_edit")
    assert g.server.calls == [] and g.aufrufe == [] and g.midi == []


def test_the_loop_player_keeps_its_row_encoder():
    g = desk()
    press(g, "left_deck")
    turn(g)
    assert not g.b.library.is_open(1) and g.b.loops[1].paar == 1


def test_a_place_that_cannot_take_anything_does_not_open_the_library():
    g = desk()
    press(g, "left_screen_left_4")   # a strudel module
    turn(g)
    assert not g.b.library.is_open(1)


# -- NEXT -----------------------------------------------------------------------------------------------------------------

def test_the_first_turn_shows_what_fits_the_other_deck():
    g = desk()
    turn(g)
    v = view(g)
    assert v["head"] == "NEXT for B (9A 126)" and v["target"] == "A" and v["count"] == "1/7"
    assert titles(g) == ["Kettle Drum Motive", "Marble Room", "North Pier", "Unprepared", "Lost File"]
    assert marked(g) == "Kettle Drum Motive"
    asked = g.server.asked("/mediathek/anschluss")
    assert asked == [f"/mediathek/anschluss?material_id={mid(2)}&fenster=6&limit=50"]
    first = v["rows"][0]
    assert (first["bpm"], first["key"], first["len"], first["state"]) == ("128", "8A", "7:02", "")
    assert [r["state"] for r in v["rows"]] == ["", "", "", "to prep", "missing"]


def test_with_nothing_on_the_other_deck_next_fits_the_own_one():
    g = desk(lage={"decks": [LAGE["decks"][0]]})
    turn(g)
    assert view(g)["head"] == "NEXT for A (8A 126)"


def test_without_any_track_the_stock_is_shown():
    g = desk(lage={"decks": []})
    turn(g)
    v = view(g)
    assert v["head"] == "READY" and titles(g) == ["Kettle Drum Motive", "Marble Room", "Zulu"]
    assert [d and d[0] for d in v["dials"]] == ["SOURCE", None, None, "PAGE"]


def test_browse_scrolls_and_shift_pages():
    g = desk()
    turn(g)
    turn(g, 2)
    assert marked(g) == "North Pier" and view(g)["count"] == "3/7"
    turn(g, 1, shift=True)
    assert view(g)["count"] == "7/7" and titles(g) == ["Six", "Seven"]
    turn(g, -1, shift=True)
    assert view(g)["count"] == "2/7"
    turn(g, -5)
    assert view(g)["count"] == "1/7"


# -- loading ----------------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("key", ["left_browse_press", "left_capture"])
def test_a_press_loads_the_marked_track_on_the_deck_and_closes(key):
    g = desk()
    turn(g)
    turn(g)
    press(g, key)
    assert g.server.posts() == [("/laden", {"deck": 1, "material_id": mid(12)})]
    assert not g.b.library.is_open(1)
    assert g.aufrufe == [], "CAPTURE does not record while the library is open"


def test_the_right_side_loads_its_own_deck_and_fits_the_left_one():
    g = desk()
    turn(g, side="right")
    assert view(g, 2)["head"] == "NEXT for A (8A 126)" and view(g, 2)["target"] == "B"


def test_a_load_the_core_refuses_is_named():
    g = desk()
    turn(g)
    press(g, "left_browse_press")
    g.b.library.poll({})
    assert g.b.library.notice(1) is None
    g.b.library.poll({7: "deck_hoerbar"})
    assert g.b.library.notice(1) == "A: not loaded, it is playing"


def test_a_load_the_page_refuses_is_named_and_the_list_stays():
    g = desk(**{"/laden": Refusal(400, fehler="material_fehlt")})
    turn(g)
    press(g, "left_browse_press")
    assert g.b.library.notice(1) == "A: not loaded, file is missing" and g.b.library.is_open(1)


def held_back(g):
    """The requests of the library wait until `run()` is called."""
    later = []
    g.b.library.start = later.append

    def run():
        while later:
            later.pop(0)()
    return run


def test_a_load_on_its_way_is_said_and_no_second_one_is_sent():
    """Measured: during a load the picture was the same pixel for pixel, a second press loaded twice."""
    g = desk()
    run = held_back(g)
    turn(g)
    run()
    press(g, "left_browse_press")
    assert view(g)["busy"] == "loading Kettle Drum Motive ..."
    press(g, "left_browse_press")
    press(g, "left_capture")
    run()
    assert [p for p, _ in g.server.posts()] == ["/laden"] and view(g) is None
    turn(g)
    run()
    assert view(g)["busy"] is None


def test_a_library_closed_and_opened_again_still_holds_its_load():
    g = desk()
    run = held_back(g)
    turn(g)
    run()
    press(g, "left_browse_press")
    press(g, "left_back")
    turn(g)
    press(g, "left_browse_press")
    run()
    assert [p for p, _ in g.server.posts()] == ["/laden"]


def test_a_refused_load_frees_the_press_again():
    g = desk()
    g.server.routes["/laden"] = Refusal(409, grund="deck_hoerbar")
    turn(g)
    press(g, "left_browse_press")
    assert view(g)["busy"] is None
    press(g, "left_browse_press")
    assert [p for p, _ in g.server.posts()] == ["/laden", "/laden"]


def test_pre_listening_names_the_track():
    g = desk()
    turn(g)
    press(g, "left_edit")
    assert view(g)["busy"] == "listening: Kettle Drum Motive"
    turn(g, 1)
    assert view(g)["busy"] == "listening: Kettle Drum Motive", "the mark moved on, the track still plays"
    turn(g, -1)
    press(g, "left_edit")
    assert view(g)["busy"] is None


def test_an_empty_mixer_place_becomes_a_track_place_first():
    g = desk()
    press(g, "left_screen_left_2")
    turn(g)
    assert view(g)["target"] == "B"
    press(g, "left_browse_press")
    assert g.server.posts() == [("/plaetze", {"platz": 2, "typ": "track"}), ("/laden", {"deck": 2, "material_id": mid(11)})]


def test_when_the_place_cannot_become_a_track_place_nothing_is_loaded():
    g = desk(**{"/plaetze": Refusal(409, fehler="platz_offen")})
    press(g, "left_screen_left_2")
    turn(g)
    press(g, "left_browse_press")
    assert [p for p, _ in g.server.posts()] == ["/plaetze"]
    assert g.b.library.notice(1) == "B: not loaded, close its fader first"


def test_a_place_that_holds_something_else_by_now_is_not_loaded():
    g = desk()
    turn(g)
    session = json.loads(json.dumps(SESSION))
    session["container"][0]["typ"] = "strudel"
    g.b.stand["session"] = session
    press(g, "left_browse_press")
    assert g.server.posts() == [] and g.b.library.notice(1) == "A holds a strudel module"


def test_an_unprepared_track_is_prepared_first_and_loads_on_a_later_press():
    g = desk()
    turn(g)
    turn(g, 3)
    press(g, "left_browse_press")
    assert g.server.posts() == [("/mediathek/vorbereiten", {"material_id": mid(14)})]
    assert view(g)["rows"][3]["state"] == "preparing" and g.b.library.is_open(1)
    press(g, "left_browse_press")
    assert len(g.server.posts()) == 1


def test_the_page_says_how_a_preparation_stands():
    clock = [100.0]
    g = desk()
    g.b.library.now = lambda: clock[0]
    turn(g)
    turn(g, 3)
    press(g, "left_browse_press")
    clock[0] += 4
    g.b.library.poll({})   # the page reports no run any more and the track is still not prepared
    assert view(g)["rows"][3]["state"] == "to prep", "it can be asked for again"


def test_a_missing_file_is_named_and_nothing_is_sent():
    g = desk()
    turn(g)
    turn(g, 4)
    press(g, "left_browse_press")
    assert g.server.posts() == [] and g.b.library.notice(1) == "file is missing"


def test_a_list_with_a_track_in_preparation_is_read_again():
    clock = [100.0]
    g = desk()
    g.b.library.now = lambda: clock[0]
    turn(g)
    turn(g, 3)
    press(g, "left_browse_press")
    done = [dict(h) for h in HITS]
    done[3].update(im_bestand=True)
    g.server.routes["/mediathek/anschluss"] = {"treffer": done}
    g.b.library.poll({})
    assert view(g)["rows"][3]["state"] == "preparing"
    clock[0] += 4
    g.b.library.poll({})
    assert view(g)["rows"][3]["state"] == "" and marked(g) == "Unprepared"


# -- sources --------------------------------------------------------------------------------------------------------------

def test_a_deck_with_a_track_offers_no_modules_an_empty_one_does():
    g = desk()
    turn(g)
    for _ in range(6):
        dial(g, 1)
    assert view(g)["dials"][0] == ("SOURCE", "FOLDERS")
    press(g, "left_screen_left_2")
    turn(g)
    for _ in range(6):
        dial(g, 1)
    assert view(g)["dials"][0] == ("SOURCE", "MODULES")


def test_a_set_opens_and_back_goes_up_then_closes():
    g = desk()
    turn(g)
    to_source(g, "SETS")
    assert titles(g) == ["Friday (3)"] and view(g)["head"] == "SETS"
    assert [d and d[0] for d in view(g)["dials"]] == ["SOURCE", None, None, "PAGE"], "filters do nothing on a list of sets"
    press(g, "left_browse_press")
    assert view(g)["head"] == "SET Friday" and titles(g) == ["One", "Two"]
    press(g, "left_browse_press")
    assert g.server.posts() == [("/laden", {"deck": 1, "material_id": mid(32)})]
    turn(g)
    to_source(g, "SETS")
    press(g, "left_browse_press")
    press(g, "left_back")
    assert view(g)["head"] == "SETS"
    press(g, "left_back")
    assert not g.b.library.is_open(1)


def test_folders_are_a_tree_and_their_tracks_are_filtered_by_the_server():
    g = desk()
    turn(g)
    to_source(g, "FOLDERS")
    assert titles(g) == ["all folders (6)", "Dub (1)", "Techno (5)"]
    turn(g, 2)
    press(g, "left_browse_press")
    assert view(g)["head"] == "FOLDERS/Techno" and titles(g) == ["all in Techno (5)", "2025 (2)", "2026 (3)"]
    turn(g, 2)
    press(g, "left_browse_press")
    assert view(g)["head"] == "FOLDERS/Techno/2026" and titles(g) == ["Deep One"]
    assert g.server.asked("/stoebern")[-1] == "/stoebern?typ=track&ordner=%2Fmusic%2FTechno%2F2026&limit=200&seite=0"
    dial(g, 2)
    assert "bpm=" in g.server.asked("/stoebern")[-1]
    dial(g, 3, 1)
    assert "camelot=9A&nachbarn=1" in g.server.asked("/stoebern")[-1]
    press(g, "left_back")
    assert view(g)["head"] == "FOLDERS/Techno" and marked(g) == "2026 (3)"


def test_ready_lists_each_prepared_track_once():
    g = desk()
    turn(g)
    to_source(g, "READY")
    assert titles(g) == ["Kettle Drum Motive", "Marble Room", "Zulu"]


def test_the_bpm_and_key_dials_narrow_the_list_and_say_what_they_do():
    g = desk()
    turn(g)
    to_source(g, "READY")
    assert view(g)["dials"][1:3] == [("BPM", "off"), ("KEY", "off")]
    dial(g, 2)   # off -> 3 %
    assert view(g)["dials"][1] == ("BPM", "±3%") and titles(g) == ["Kettle Drum Motive", "Marble Room"]
    dial(g, 2, -1)
    dial(g, 3)
    assert view(g)["dials"][2] == ("KEY", "match") and titles(g) == ["Kettle Drum Motive"]   # 8A mixes with 9A, 8B does not
    to_source(g, "NEXT")
    assert view(g)["dials"][1] == ("BPM", "±6%")
    dial(g, 2)
    assert g.server.asked("/mediathek/anschluss")[-1].endswith("fenster=10&limit=50")


def test_the_page_dial_moves_by_a_screen():
    g = desk()
    turn(g)
    dial(g, 4)
    assert view(g)["count"] == "6/7" and view(g)["dials"][3] == ("PAGE", "2/2")
    dial(g, 4, -1)
    assert view(g)["count"] == "1/7"


def test_a_source_the_server_cannot_answer_says_why():
    g = desk(**{"/mediathek/anschluss": Refusal(503, fehler="mediathek_fehlt")})
    turn(g)
    v = view(g)
    assert v["rows"] == [] and v["empty"] == "no media library" and v["count"] == ""


# -- modules ----------------------------------------------------------------------------------------------------------------

def test_a_module_goes_onto_an_empty_module_place_as_seq():
    g = desk()
    press(g, "left_screen_right_1")   # E, empty
    turn(g)
    v = view(g)
    assert v["head"] == "MODULES" and v["target"] == "E" and titles(g) == ["Acid Line"]
    assert [d and d[0] for d in v["dials"]] == [None, None, None, "PAGE"]
    press(g, "left_browse_press")
    assert g.server.posts() == [("/seq/modul", {"slug": "acid-line", "platz": 5})]
    assert not g.b.library.is_open(1)


def test_a_refused_module_is_named():
    g = desk(**{"/seq/modul": Refusal(409, fehler="kanal_offen")})
    press(g, "left_screen_left_2")
    turn(g)
    to_source(g, "MODULES")
    press(g, "left_capture")
    assert g.b.library.notice(1) == "B: not loaded, close its fader first" and g.b.library.is_open(1)


# -- pre-listen and leaving -----------------------------------------------------------------------------------------------

def test_edit_pre_listens_the_marked_track_and_stops_it_again():
    g = desk()
    turn(g)
    press(g, "left_edit")
    press(g, "left_edit")
    assert g.server.posts() == [("/vorhoeren", {"mid": mid(11)}), ("/vorhoeren", {"aktion": "stopp"})]


def test_closing_stops_the_pre_listening():
    g = desk()
    turn(g)
    press(g, "left_edit")
    press(g, "left_back")
    assert g.server.posts()[-1] == ("/vorhoeren", {"aktion": "stopp"})


@pytest.mark.parametrize("key", ["left_screen_left_1", "left_hotcue", "left_deck"])
def test_choosing_something_else_closes_the_library(key):
    g = desk()
    turn(g)
    press(g, key)
    assert not g.b.library.is_open(1)


def test_the_marked_prepared_track_has_an_overview_an_unprepared_one_none():
    g = desk()
    turn(g)
    assert view(g)["overview"] == {"material_id": mid(11), "basis_bpm": 126, "fassung": 2}
    turn(g, 3)
    assert view(g)["overview"] is None
    assert view(g)["hint"].startswith("BROWSE press = prepare")


def test_without_any_track_source_offers_no_next():
    g = desk(lage={"decks": []})
    turn(g)
    g.b.library.dial(1, 1, -1)
    g.b.library.dial(1, 1, -1)
    assert view(g)["head"] == "SETS" and view(g)["dials"][0] == ("SOURCE", "SETS")
