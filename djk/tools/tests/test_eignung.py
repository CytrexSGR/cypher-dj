"""Suitability profiles ("eignung") of kategorien.json: derived, complete, consistent with the vocabulary and current."""
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
SKRIPT = REPO / "djk" / "tools" / "eignung_build.py"
MOD = REPO / "djk" / "instruments" / "modular_dsp"

spec = importlib.util.spec_from_file_location("eignung_bauen", SKRIPT)
eb = importlib.util.module_from_spec(spec)
sys.modules["eignung_bauen"] = eb
spec.loader.exec_module(eb)

KAT = json.loads((MOD / "kategorien.json").read_text(encoding="utf8"))
VOC = eb.vokabular()


def test_every_graph_has_a_valid_profile():
    assert len(KAT) >= 127   # a new instrument adds one, none may get lost
    for name, k in KAT.items():
        assert "eignung" in k, name
        assert eb.pruefe_profil(name, k["eignung"], VOC) == [], name


def test_eignung_is_the_last_key_and_old_fields_are_untouched():
    for name, k in KAT.items():
        assert list(k)[-1] == "eignung", name
        assert {"kategorie", "prinzip", "text"} <= set(k), name


def test_file_is_current():
    r = subprocess.run([sys.executable, str(SKRIPT), "--pruefen"], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


def test_recipe_rebuild_keeps_the_profiles(tmp_path):
    kopie = tmp_path / "kategorien.json"
    kopie.write_text((MOD / "kategorien.json").read_text(encoding="utf8"), encoding="utf8")
    r = subprocess.run([sys.executable, str(MOD / "recipes" / "build_rezept_kategorien.py"), str(kopie)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert kopie.read_text(encoding="utf8") == (MOD / "kategorien.json").read_text(encoding="utf8")


def test_builder_is_deterministic_and_has_no_source_error():
    neu, fehler = eb.baue()
    assert fehler == []
    assert eb.serialisiere(neu) == (MOD / "kategorien.json").read_text(encoding="utf8")


def test_recipe_graphs_are_exactly_their_sub_type():
    n = 0
    for name, k in KAT.items():
        paar = eb.rezept_paar(name, VOC)
        if paar:
            n += 1
            assert k["eignung"]["kann"][0] == paar, name
            assert k["eignung"]["arten"] == [paar.split(".")[0]], name
    assert n >= 40


def test_nothing_is_claimed_and_denied_at_once():
    for name, k in KAT.items():
        e = k["eignung"]
        assert not set(e["kann"]) & set(e["nicht_fuer"]), name
        strong, usable = e["genre"]["stark"], e["genre"]["brauchbar"]
        assert not set(strong) & set(usable), name
        for p in e["nicht_fuer"]:
            if p.endswith(".*"):
                assert not any(c.startswith(p[:-1]) for c in e["kann"]), (name, p)


def test_known_judgements_hold():
    kann = lambda n: set(KAT[n]["eignung"]["kann"])
    assert "bass.reese" in kann("bass-reese")
    assert "bass.acid" in kann("synth-mono") or "bass.acid" in kann("diode-acid-bass")
    assert "fx.texture" in kann("granular-drone") or "pad.drone" in kann("granular-drone")
    assert not any(p.startswith("bass.") for p in kann("fm-glocke-hoch"))
    assert "pad.*" in KAT["synth-neuro"]["eignung"]["nicht_fuer"]


def test_a_vocabulary_word_that_does_not_exist_is_an_error():
    e = json.loads(json.dumps(KAT["bass-reese"]["eignung"]))
    e["kann"].append("bass.nonsense")
    assert any("nonsense" in f for f in eb.pruefe_profil("x", e, VOC))
    e = json.loads(json.dumps(KAT["bass-reese"]["eignung"]))
    e["genre"]["stark"].append("polka")
    assert eb.pruefe_profil("x", e, VOC)
    e = json.loads(json.dumps(KAT["bass-reese"]["eignung"]))
    e["extra"] = 1
    assert eb.pruefe_profil("x", e, VOC)


def test_instruments_without_graph_are_profiled_in_the_same_vocabulary():
    d = json.loads((MOD / "eignung_ohne_graph.json").read_text(encoding="utf8"))
    ids = {k for k in d if not k.startswith("_")}
    assert ids == {"rb338", "surge", "kits", "sampler"}
    for n in ids:
        assert eb.pruefe_profil(n, d[n], VOC) == [], n


def test_rb338_profile_covers_what_its_factory_presets_say():
    d = json.loads((MOD / "eignung_ohne_graph.json").read_text(encoding="utf8"))["rb338"]
    for f in (REPO / "djk" / "ui" / "presets" / "factory" / "rb338").glob("*.preset.json"):
        b = json.loads(f.read_text(encoding="utf8"))["beschreibung"]
        assert f"{b['art']}.{b['unterart']}" in d["kann"], f.name


def test_the_organ_presets_do_not_take_techno_from_the_hydra():
    # three house organ presets outweigh the derived count; the hand table keeps the synth where the finder had it
    assert "techno" in KAT["synth-hydra"]["eignung"]["genre"]["stark"]
