# Tests of seq_sicht (S8 SEQ screen model): one row per pattern, its cell window, the playhead per pattern length, the pages.
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from seq_view import seq_sicht  # noqa: E402

KICK = "x...x...x...x..."


def zeile(name="kick", zellen=KICK, teiler=0.25, art="noten"):
    z = {"id": name, "art": art, "name": name, "teiler": teiler}
    if zellen is not None:
        z["zellen"] = zellen
    return z


def folge(name="Drums", laenge=4, zeilen=None, stumm=False, editierbar=True):
    return {"spur_id": name.lower(), "name": name, "stumm": stumm, "editierbar": editierbar, "laenge_beats": laenge,
            "zeilen": [zeile()] if zeilen is None else zeilen}


def platz(*folgen):
    return {"gruppe_id": "g1", "folgen": list(folgen)}


def test_empty_place():
    for empty in (None, {"folgen": []}):
        s = seq_sicht(empty, 0.0)
        assert s["leer"] is True and s["zeilen"] == [] and (s["anzahl"], s["seiten"]) == (0, 1)


def test_every_pattern_is_one_row_with_its_number_and_mute():
    s = seq_sicht(platz(folge("Kick"), folge("Hat", zeilen=[zeile(zellen="..x...x...x...x.")], stumm=True)), None)
    assert [(r["nr"], r["name"], r["zellen"], r["stumm"], r["spur_id"]) for r in s["zeilen"]] == [
        (1, "Kick", KICK, False, "kick"), (2, "Hat", "..x...x...x...x.", True, "hat")]
    assert (s["leer"], s["anzahl"], s["seiten"], s["seite"]) == (False, 2, 1, 0)


def test_the_notes_of_a_pattern_share_its_row():
    rows = [zeile("c3", "x.......o......."), zeile("d3", "....X...x.......")]
    assert seq_sicht(platz(folge(zeilen=rows)), None)["zeilen"][0]["zellen"] == "x...X...x......."


def test_a_row_on_another_grid_lands_on_the_cell_of_its_time():
    rows = [zeile("kick"), zeile("hat", ".x.x.x.x", teiler=0.5)]
    assert seq_sicht(platz(folge(zeilen=rows)), None)["zeilen"][0]["zellen"] == "x.x.x.x.x.x.x.x."


def test_one_pattern_wraps_at_its_length():
    for beat in (1.30, 5.30):
        z = seq_sicht(platz(folge()), beat)["zeilen"][0]
        assert z["kopf_index"] == 5
        assert z["zellen"] == KICK


def test_32_cells_page_with_the_playhead():
    cells = "x..." * 8
    z = seq_sicht(platz(folge(laenge=8, zeilen=[zeile(zellen=cells)])), 5.0)["zeilen"][0]
    assert z["zellen"] == cells[16:32]
    assert z["kopf_index"] == 4


def test_12_cells_wrap_at_12():
    z = seq_sicht(platz(folge(laenge=3, zeilen=[zeile(zellen="x..." * 3)])), 3.1)["zeilen"][0]
    assert z["zellen"] == "x..." * 3 + "    "
    assert z["kopf_index"] == 0


def test_each_pattern_keeps_its_own_playhead():
    s = seq_sicht(platz(folge("a"), folge("b", laenge=3, zeilen=[zeile(zellen="x..." * 3)])), 4.5)
    assert [r["kopf_index"] for r in s["zeilen"]] == [2, 6]


def test_no_beat_gives_no_playhead():
    assert seq_sicht(platz(folge()), None)["zeilen"][0]["kopf_index"] is None


def test_only_note_rows_count():
    zl = [zeile("kick", "x..............."), zeile("curve", None, art="werte")]
    assert seq_sicht(platz(folge(zeilen=zl)), 0.0)["zeilen"][0]["zellen"] == "x..............."


def test_a_pattern_without_a_step_grid_keeps_its_row():
    s = seq_sicht(platz(folge(editierbar=False, zeilen=[]), folge("B", laenge=0)), 1.0)
    assert [(r["name"], r["zellen"], r["kopf_index"]) for r in s["zeilen"]] == [("Drums", " " * 16, None), ("B", " " * 16, None)]


def test_more_than_eight_patterns_take_pages():
    many = platz(*(folge(f"p{n}") for n in range(1, 12)))
    first, second, past = seq_sicht(many, None), seq_sicht(many, None, 1), seq_sicht(many, None, 7)
    assert [r["nr"] for r in first["zeilen"]] == list(range(1, 9))
    assert [r["nr"] for r in second["zeilen"]] == [9, 10, 11] == [r["nr"] for r in past["zeilen"]]
    assert (second["seite"], second["seiten"], past["seite"]) == (1, 2, 1)
