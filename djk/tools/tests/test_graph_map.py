"""graph_map_build.py: the knob card of a graph is derived from the graph, the panel and the factory presets, and agrees with them."""
import importlib.util
import json
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location("graph_karte_bauen", REPO / "djk" / "tools" / "graph_map_build.py")
gk = importlib.util.module_from_spec(spec)
sys.modules["graph_karte_bauen"] = gk
spec.loader.exec_module(gk)

GRAPHEN = ["synth-neuro", "synth-poly", "synth-mono", "bass-reese"]


@pytest.mark.parametrize("name", GRAPHEN)
def test_card_has_one_entry_per_knob_of_the_graph(name):
    k = gk.baue_karte(name)
    graph = json.loads(Path(gk.graph_pfad(name)).read_text(encoding="utf8"))
    nrs = sorted({int(n["nr"]) for n in graph["knoten"] if n.get("art") == "regler"})
    assert [b["nr"] for b in k["knobs"]] == nrs
    assert k["meta"]["knobs"] == len(nrs)
    assert set(k["start_values"]) == {f"knob{n}" for n in nrs}
    assert all(0.0 <= v <= 1.0 for v in k["start_values"].values())


@pytest.mark.parametrize("name", GRAPHEN)
def test_sample_values_follow_the_node_rule(name):
    k = gk.baue_karte(name)
    graph = json.loads(Path(gk.graph_pfad(name)).read_text(encoding="utf8"))
    knoten = {n["id"]: n for n in graph["knoten"]}
    zahl = 0
    for b in k["knobs"]:
        for n in b.get("nodes", []):
            r = knoten[n["id"]]
            for s in n["samples"]:
                assert s["value"] == pytest.approx(gk.knopf_wert(r, s["travel"]), abs=1e-5)
                zahl += 1
            lo, hi = sorted((float(r["min"]), float(r["max"])))
            assert n["samples"][0]["value"] == pytest.approx(r["min"], abs=1e-5)
            assert n["samples"][-1]["value"] == pytest.approx(r["max"], abs=1e-5)
            assert lo <= n["start_value"] <= hi
    assert zahl > 0


def test_node_rule_equals_the_engine_rule_of_the_starter():
    werkpaket = REPO / "djk" / "starter" / "werkpaket.py"
    text = werkpaket.read_text(encoding="utf8")
    # the starter imports numpy and relative modules: compare the function text instead of importing it
    ours = [z.strip() for z in __import__("inspect").getsource(gk.knopf_wert).splitlines()[2:] if z.strip()]
    start = text.index("def knopf_wert")
    ende = text.index("def knopf_vorgabe")
    seine = [z.strip() for z in text[start:ende].splitlines()[2:] if z.strip()]
    assert ours == seine


def test_centre_and_log_laws():
    assert gk.knopf_wert({"min": 70, "max": 7000, "log": 1}, 0.5) == pytest.approx(700.0)
    assert gk.knopf_wert({"min": 0, "max": 10}, 0.25) == pytest.approx(2.5)
    r = {"min": 0.5, "max": 5000, "log": 1, "mitte": 2}
    assert gk.knopf_wert(r, 0.5) == 2 and gk.knopf_wert(r, 0.0) == 0.5 and gk.knopf_wert(r, 1.0) == 5000


def test_selector_options_are_stored_at_i_over_n_minus_1():
    k = gk.baue_karte("synth-poly")
    wahl = [b for b in k["knobs"] if b["kind"] == "selector"]
    assert len(wahl) >= 5
    for b in wahl:
        n = len(b["options"])
        assert [o["travel"] for o in b["options"]] == [pytest.approx(i / (n - 1), abs=1e-5) for i in range(n)]
        assert b["start_option"] in [o["label"] for o in b["options"]]


def test_roles_come_from_the_factory_presets_and_stay_inside_travel():
    k = gk.baue_karte("synth-poly")
    assert k["meta"]["factory_presets"] == len(k["factory_presets"]) >= 10
    for art, r in k["roles"].items():
        assert r["presets"] == sum(1 for p in k["factory_presets"] if p["art"] == art)
        for key, v in r["knobs"].items():
            assert 0.0 <= v["min"] <= v["median"] <= v["max"] <= 1.0, (art, key)
            assert key in k["start_values"]
    for p in k["factory_presets"]:
        assert set(p["travel"]) <= set(k["start_values"]), p["slug"]


def test_preset_file_template_is_a_valid_preset_shape():
    k = gk.baue_karte("synth-neuro")
    t = k["preset_file"]["template"]
    assert t["geraet"] == "baukasten" and t["graph"] == "synth-neuro" and t["schema"] == 1
    assert set(t["werte"]) == set(k["start_values"])
    voc = json.loads(gk.VOKABULAR and Path(gk.VOKABULAR).read_text(encoding="utf8"))["inhalt"]
    assert k["preset_file"]["vocabulary"]["art_unterart"] == voc["familien"]["instrument"]


def test_card_carries_the_suitability_profile_and_the_graph_hash():
    k = gk.baue_karte("bass-reese")
    assert k["eignung"]["kann"] == ["bass.reese"]
    import hashlib
    assert k["meta"]["graph_sha256"] == hashlib.sha256(Path(gk.graph_pfad("bass-reese")).read_bytes()).hexdigest()


def test_card_is_deterministic_and_markdown_names_every_knob():
    assert json.dumps(gk.baue_karte("synth-mono")) == json.dumps(gk.baue_karte("synth-mono"))
    k = gk.baue_karte("synth-mono")
    md = gk.als_markdown(k)
    for b in k["knobs"]:
        assert f"| {b['key']} |" in md


def test_a_graph_without_file_is_a_clear_error():
    with pytest.raises(FileNotFoundError):
        gk.baue_karte("fm-glocke-hoch")


def test_every_graph_with_file_and_panel_builds_a_card():
    namen = gk.alle_graphen()
    assert len(namen) >= 100
    for n in namen:
        k = gk.baue_karte(n)
        assert k["knobs"], n
        assert all(0.0 <= v <= 1.0 for v in k["start_values"].values()), n
