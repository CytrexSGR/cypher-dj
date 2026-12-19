"""The eight Launchkey knobs are derived from the panel description (role `play` + `prio`), not typed by hand (ADR 047): for RAWLINE, LOWLINE and TAKT the
generator reproduces the accepted presets byte for byte."""
import hashlib
import json
import sys
from pathlib import Path

WERK = Path(__file__).resolve().parents[2] / "ui" / "areas" / "controller" / "werk"
sys.path.insert(0, str(WERK))
import build_pages as bs  # noqa: E402

# the accepted presets (sha256 of the file), pinned on 2026-12-19
GENEHMIGT = {
    "rawline-stimme": "1d2c7bdf5298c1da84a82acf27a005057610049e635f1f0868692e8e57f7722f",
    "lowline-stimme": "06747cab87f0090845910499bd4d8ac67d76129b29989f3aea16d2489f2efede",
    "takt-stimme": "630fdfed02494d4dd73dc7e98d4e505528f3d1e8c4fec0dadfb2c92f04895de8",
}
LC3 = {   # the accepted Launch Control 3 presets stay untouched by the Launchkey generator
    "rawline-stimme": "22df6565179a479eeab736e83d2b70e85fd2c55f3c9530e8b48672a3c4bbcd58",
    "lowline-stimme": "5c2402ef90e297b4642942fdf694047a3c83dea639ec3dd9df890ff2284e5e32",
    "takt-stimme": "3e1b930afedc6cdc22baa7344a7bf1e3f57e9929e4e7171f54e5f48ded2389d2",
}


def sha(b):
    return hashlib.sha256(b).hexdigest()


def knopf(nr, **f):
    return {"id": f"c{nr}", "type": f.pop("type", "knob"), "label": f"K{nr}", "bind": {"param": f"k{nr}"}, **f}


def panel(*sektionen):
    return {"sections": [{"id": f"s{i}", "controls": list(cs)} for i, cs in enumerate(sektionen)]}


def test_the_generator_reproduces_the_accepted_launchkey_presets_byte_for_byte():
    for graph, soll in GENEHMIGT.items():
        text = bs.launchkey_text(graph).encode()
        assert sha(text) == soll, graph
        assert sha((WERK / "launchkey-mini-mk4" / f"{graph}.json").read_bytes()) == soll, graph


def test_the_launch_control_presets_are_not_touched():
    for graph, soll in LC3.items():
        assert sha((WERK / "lc3" / f"{graph}.json").read_bytes()) == soll, graph


def test_check_mode_finds_no_difference_for_the_three_voices():
    assert bs.pruefe_launchkey(list(GENEHMIGT)) == 0


def test_the_eight_knobs_are_the_first_eight_play_encoders_by_prio():
    cs = [knopf(n, role="play", prio=p) for n, p in ((7, 3), (2, 1), (9, 2), (4, 9), (5, 8), (6, 7), (8, 6), (3, 5), (1, 4), (11, 10))]
    cs.append(knopf(12, role="setup"))
    assert bs.launchkey_knoepfe(panel(cs)) == [2, 9, 7, 1, 3, 8, 6, 5], "prio 1..8; k4 (prio 9), k11 (prio 10) and the setup knob k12 stay out"


def test_a_select_a_switch_and_a_blocked_knob_never_take_an_encoder():
    cs = [knopf(1, role="play", prio=1, type="selector", options=["a", "b"]), knopf(2, role="play", prio=2, display="select", steps=4),
          knopf(3, role="play", prio=3, type="switch"), knopf(4, role="play", prio=4), knopf(5, role="play", prio=5), knopf(6, role="play", prio=6, display="knob", steps=49)]
    assert bs.launchkey_knoepfe(panel(cs), sperr={5}) == [4, 6]


def test_equal_priorities_keep_the_reading_order_and_a_missing_prio_comes_last():
    a = [knopf(3, role="play", prio=1), knopf(1, role="play")]
    b = [knopf(2, role="play", prio=1)]
    assert bs.launchkey_knoepfe(panel(a, b)) == [3, 2, 1]


def test_a_panel_without_play_controls_gets_no_preset(tmp_path):
    assert bs.launchkey_knoepfe(panel([knopf(1), knopf(2, role="setup")])) == []
    assert bs.launchkey_preset("x", panel([knopf(1)])) is None


def test_fewer_than_eight_play_knobs_give_fewer_entries():
    p = bs.launchkey_preset("x", panel([knopf(5, role="play", prio=1), knopf(6, role="play", prio=2)]))
    assert [e["regler"] for e in p["eintraege"]] == ["Knob 1", "Knob 2"] and p["programme"][0]["eintraege"] == p["eintraege"]
    assert p["programme"][0]["name"] == "PLAY KNOBS", "the default program name; the three voices have theirs in ausnahmen.json"


def test_the_program_names_of_the_voices_are_exceptions_with_a_reason_and_a_date():
    tabelle = json.loads((WERK / "ausnahmen.json").read_text())["launchkey_programmname"]
    assert {g: e["name"] for g, e in tabelle.items()} == {"rawline-stimme": "ACID KNOBS", "lowline-stimme": "ACID KNOBS", "takt-stimme": "TAKT KNOBS"}
    for e in tabelle.values():
        assert len(e["grund"]) > 20 and len(e["seit"]) == 10
