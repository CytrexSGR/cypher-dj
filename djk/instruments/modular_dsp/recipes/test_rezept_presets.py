"""Tests for the recipe presets (one factory preset per recipe graph) and for the ownership rule of build_factory_presets.py.

    python3 -m pytest djk/instruments/modular_dsp/recipes/test_rezept_presets.py
"""
import ast
import json
import pathlib
import re
import subprocess
import sys

import pytest

HIER = pathlib.Path(__file__).resolve().parent
MOD = HIER.parent
FACTORY = MOD.parents[1] / "ui" / "presets" / "factory"
WERK = FACTORY / "modular"
REZEPTE = MOD / "demos" / "recipes"
MANIFEST = json.loads((REZEPTE / "MANIFEST.json").read_text())["patches"]
VOK = json.loads((MOD.parents[1] / "ui" / "presets" / "vokabular.json").read_text())["inhalt"]
GRAPHEN = {p["datei"][:-5] for p in MANIFEST}
# the presets the recipe builder owns: one (graph, name) per recipe in patches/recipes-patches.json. Other builders add more presets
# on the same graphs (variants, genre sets), those are not recipe presets.
EIGENE = {(e["graph"], e["name"]) for e in json.loads((MOD / "patches" / "recipes-patches.json").read_text())}

# reworked by ear or levelled after the builder wrote them (the literal set in build_factory_presets.py, which runs on import)
REWORKED = ast.literal_eval(re.search(r"^REWORKED = (\{.*?\})", (MOD / "build_factory_presets.py").read_text(), re.S | re.M).group(1))


def rezept_presets():
    out = []
    for f in sorted(WERK.glob("*.preset.json")):
        d = json.loads(f.read_text())
        if (d["graph"], d["name"]) in EIGENE:
            out.append((f, d))
    return out


def test_one_preset_per_recipe_graph():
    ps = rezept_presets()
    assert len(EIGENE) == len(MANIFEST)
    assert len(ps) == len(MANIFEST)
    assert sorted(d["graph"] for _, d in ps) == sorted(GRAPHEN)


def test_every_file_name_is_a_valid_store_slug():
    """The store accepts 48 characters; a longer file name is silently left out of the register."""
    for f, _ in rezept_presets():
        slug = f.name[: -len(".preset.json")]
        assert re.fullmatch(r"[a-z0-9][a-z0-9-]{0,47}", slug), f.name


def test_graph_is_a_recipe_file_and_keys_are_knobs_of_that_graph():
    for f, d in rezept_presets():
        graph = REZEPTE / (d["graph"] + ".json")
        assert graph.exists(), f.name
        g = json.loads(graph.read_text())
        erlaubt = {f"knob{n}" for n in g["regler_namen"]}
        # a knob of the graph's `anfang` map (Velocity) may be left out: applying a preset puts it back to its start value
        pflicht = {f"knob{n}" for n, name in g["regler_namen"].items() if name not in g.get("anfang", {})}
        assert d["werte"], f.name
        assert pflicht <= set(d["werte"]) <= erlaubt, f.name


def test_character_words_are_in_the_vocabulary_and_notiz_names_the_card():
    wort = set(VOK["charakter"])
    ps = {d["graph"]: d for _, d in rezept_presets()}
    for p in MANIFEST:
        d = ps[p["datei"][:-5]]
        assert set(d["beschreibung"]["charakter"]) <= wort, d["name"]
        assert d["beschreibung"]["genre"] and set(d["beschreibung"]["genre"]) <= set(VOK["genre"]), d["name"]   # genres were added to the recipe presets
        assert d["notiz"].startswith(f"Source rule: recipe card `{p['karte']}`, {p['zitat']}."), d["name"]
        assert "auditioned by the owner" in d["notiz"]
        assert d["name"] == p["titel"][0].upper() + p["titel"][1:]


def test_out_of_vocabulary_words_are_mapped_and_the_original_stays_in_notiz():
    abbild = {"sub": "deep", "harsh": "aggressive", "nasal": "thin", "digital": "clean",
              "analog": "warm", "boxy": "dark", "boomy": "thick", "heavy": "thick"}
    gesehen = set()
    ps = {d["graph"]: d for _, d in rezept_presets()}
    for p in MANIFEST:
        d = ps[p["datei"][:-5]]
        for w in p["beschreibung"]["charakter"]:
            if w in abbild:
                gesehen.add(w)
                # the mapped word, unless it is the opposite of an earlier word (then the notiz says it was dropped)
                assert abbild[w] in d["beschreibung"]["charakter"] or "Dropped" in d["notiz"], (d["name"], w)
                assert w in d["notiz"], (d["name"], w)
    assert gesehen == set(abbild)


def test_builder_leaves_every_preset_it_does_not_own_byte_identical(tmp_path):
    """A run of build_factory_presets.py must reproduce each file it writes exactly as committed (git status stays clean)."""
    r = subprocess.run([sys.executable, str(MOD / "build_factory_presets.py"), str(tmp_path)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    erzeugt = sorted((tmp_path / "modular").glob("*.preset.json"))
    assert erzeugt
    for f in erzeugt:
        assert (WERK / f.name).exists(), f.name
        assert f.read_bytes() == (WERK / f.name).read_bytes(), f.name
    namen = {f.name for f in erzeugt}
    # presets of the synth build-out belong to baue_ausbau_presets_<synth>.py
    assert "synth-mono-dub-bass.preset.json" not in namen
    assert "synth-mono-evolving-lead.preset.json" not in namen
    # and the recipe presets are owned by it
    assert sum(1 for _, d in rezept_presets() if f"{d['graph']}" in GRAPHEN) == len(MANIFEST)
    recipes = {f.name.split(".")[0] for f, _ in rezept_presets()}
    assert recipes - {n.split(".")[0] for n in namen} == recipes & REWORKED


def test_every_reworked_preset_is_shipped():
    """build_factory_presets.py leaves these alone; the shipped file is the only source."""
    assert REWORKED and all((WERK / f"{s}.preset.json").exists() for s in REWORKED)


def test_recipe_patch_builder_is_deterministic(tmp_path):
    out = tmp_path / "recipes-patches.json"
    r = subprocess.run([sys.executable, str(HIER / "build_rezept_presets.py"), str(out)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert out.read_bytes() == (MOD / "patches" / "recipes-patches.json").read_bytes()


def test_recipe_categories_are_in_kategorien_json_and_the_script_is_idempotent(tmp_path):
    kat = MOD / "kategorien.json"
    kopie = tmp_path / "kategorien.json"
    kopie.write_bytes(kat.read_bytes())
    r = subprocess.run([sys.executable, str(HIER / "build_rezept_kategorien.py"), str(kopie)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert kopie.read_bytes() == kat.read_bytes()   # the committed file is what the script writes
    k = json.loads(kat.read_text())
    soll = {"bass": "bass", "lead": "lead", "pad": "pad", "keys": "keys", "pluck": "keys", "drums": "drums", "percussion": "drums", "fx": "textur"}
    for g in GRAPHEN:
        assert k[g]["kategorie"] == soll[g.split("-")[0]], g
        assert 1 <= len(k[g]["text"]) <= 90 and k[g]["text"].endswith(".") and "—" not in k[g]["text"], g
