"""Ties of the side-chain key rules (docs/interfaces/schluessel_regeln.json) to the console source (djk/contract/pult.json).

The `dj` rules of deck and pad name the place kinds they hold for (`je_art`); erzeuge_schluessel.expand_dj writes them out as number
ranges of the places of the source, and check_dj_members refuses a rule set that has no rule for a place kind of the source."""
import copy
import json
import subprocess
import sys
from pathlib import Path

import pytest

HIER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import generate_pult as erzeuge_pult  # noqa: E402
import generate_key as es  # noqa: E402

WURZEL = HIER.parents[1]
REGELN = WURZEL / "docs" / "interfaces" / "schluessel_regeln.json"


def _rules() -> dict:
    return json.loads(REGELN.read_text(encoding="utf-8"))


def _with_kinds(rules: dict, quelle: str, kinds: list) -> dict:
    out = copy.deepcopy(rules)
    for art in ("erlaubt", "zyklus", "quelle"):
        for e in out["dj"][art]:
            if e["quelle"] == quelle:
                e["je_art"] = kinds
    return out


def _source_with(tmp_path, change) -> dict:
    raw = json.loads((HIER / "pult.json").read_text(encoding="utf-8"))
    change(raw)
    path = tmp_path / "pult.json"
    path.write_text(json.dumps(raw), encoding="utf-8")
    return erzeuge_pult.laden(path)


def _mit_spieler(source):
    """The place numbers that have a player: the deck and pad places."""
    return [n for n, c in enumerate(source["container"], 1) if c["kind"] in ("deck", "pad")]


def _bereiche(nummern):
    out = []
    for n in nummern:
        if out and out[-1][1] == n - 1:
            out[-1][1] = n
        else:
            out.append([n, n])
    return out


def test_committed_rules_pass_pruefe():
    es.pruefe(_rules())


def test_a_deck_rule_without_a_kind_of_the_source_is_refused():
    with pytest.raises(ValueError, match="dj deck"):
        es.pruefe(_with_kinds(_rules(), "deck", ["deck"]))


def test_short_pad_rule_is_refused():
    with pytest.raises(ValueError, match="dj pad"):
        es.pruefe(_with_kinds(_rules(), "pad", []))


def test_a_place_kind_in_two_answer_lists_is_refused():
    rules = _rules()
    rules["dj"]["zyklus"].append({"quelle": "deck", "je_art": ["deck"], "grund": "second answer for the same kind"})
    with pytest.raises(ValueError, match="dj deck.*more than one"):
        es.check_dj_members(rules, erzeuge_pult.laden())


def test_a_pad_rule_naming_a_non_pad_kind_is_refused():
    rules = _rules()
    for e in rules["dj"]["quelle"]:
        if e["quelle"] == "pad":
            e["je_art"] = ["pad", "deck"]
    with pytest.raises(ValueError, match="dj pad"):
        es.check_dj_members(rules, erzeuge_pult.laden())


def test_a_rule_with_explicit_place_numbers_is_refused():
    rules = _rules()
    for e in rules["dj"]["erlaubt"]:
        if e["quelle"] == "deck":
            del e["je_art"]
            e["nr"] = [1, 4]
    with pytest.raises(ValueError, match="dj deck"):
        es.pruefe(rules)


def test_erz_rule_outside_the_streams_is_refused():
    rules = _rules()
    top = erzeuge_pult.range_max(erzeuge_pult.laden(), "streams")
    rules["dj"]["quelle"].append({"quelle": "erz", "nr": [top + 1, top + 1], "grund": "outside the streams"})
    with pytest.raises(ValueError, match="dj erz"):
        es.pruefe(rules)


def _add_places(raw, *places):
    """Add containers of the given kinds (id, path, kind) to a copy of the source, whatever it holds already: the kinds are added once, the ids
    are fresh; each gets a colour and its place on the page."""
    for _, _, kind in places:
        if kind not in raw["place_kinds"]:
            raw["place_kinds"].append(kind)
    raw["container"] += [{"id": i, "pfad": p, "kind": k, "colour": "--a"} for i, p, k in places]
    for i, _, k in places:   # the page section: a loops place joins the player band, any other place a bank of its own
        raw["page"]["player_band" if k == "loops" else "banks"].append(i if k == "loops" else [i])


def _numbers(expanded, art, quelle):
    return [e["nr"] for e in expanded[art] if e["quelle"] == quelle]


def test_a_further_pad_place_is_covered_by_its_kind(tmp_path):
    base = erzeuge_pult.laden()
    places, pads = len(base["container"]), len([c for c in base["container"] if c["kind"] == "pad"])
    source = _source_with(tmp_path, lambda raw: _add_places(raw, ("X", f"pad/{pads + 1}", "pad")))
    es.check_dj_members(_rules(), source)
    expanded = es.expand_dj(_rules(), source)
    assert _numbers(expanded, "erlaubt", "deck") == _bereiche(_mit_spieler(source))
    assert places + 1 in _mit_spieler(source)
    assert _numbers(expanded, "quelle", "pad") == [[1, pads + 1]]


def test_a_place_kind_without_a_rule_makes_the_coverage_short(tmp_path):
    source = _source_with(tmp_path, lambda raw: _add_places(raw, ("X", "place/90", "module")))
    with pytest.raises(ValueError, match="dj deck"):
        es.check_dj_members(_with_kinds(_rules(), "deck", ["deck", "pad"]), source)
    es.check_dj_members(_rules(), source)


def test_module_and_loops_places_have_no_deck_key(tmp_path):
    """A deck key is what the player of a place plays: a module place and the loop player place have no player, so deck/<place number> is 'quelle'
    there; the pad rule belongs to pad places only and counts the pad index."""
    base = erzeuge_pult.laden()
    places, pads = len(base["container"]), len([c for c in base["container"] if c["kind"] == "pad"])
    added = [("X", "place/90", "module"), ("Y", "loops/9", "loops")]
    source = _source_with(tmp_path, lambda raw: _add_places(raw, *added))
    expanded = es.expand_dj(_rules(), source)
    assert _numbers(expanded, "erlaubt", "deck") == _bereiche(_mit_spieler(base))
    stumm = [n for n in range(1, places + len(added) + 1) if n not in _mit_spieler(base)]
    assert stumm[-len(added):] == [places + i for i, _ in enumerate(added, 1)]
    assert _numbers(expanded, "quelle", "deck") == _bereiche(stumm)
    assert _numbers(expanded, "quelle", "pad") == [[1, pads]]


def test_pruefe_mode_exits_zero():
    run = subprocess.run(
        [sys.executable, "djk/contract/generate_key.py", "--pruefe"],
        cwd=WURZEL, capture_output=True, text=True, timeout=120)
    assert run.returncode == 0, run.stdout + run.stderr
