"""Tests for build_familie_presets.py (the factory presets of the stromsvf family in Mono Synth and Neuro Bass).

    python3 -m pytest djk/instruments/modular_dsp/tests/test_familie_presets.py

The loudness of each preset against the target is measured by the Rust test `lautheit_alle` (build machine); here the files, their switch and
the builder are checked.
"""
import json
import pathlib
import sys

import pytest

HIER = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import build_familie_presets as F  # noqa: E402

WERK = HIER.parents[1] / "ui" / "presets" / "factory" / "modular"
SCHALTER = {"synth-mono": 64, "synth-neuro": 58}


def lade(pfad):
    return json.loads(pfad.read_text(encoding="utf-8"))


def stamm(name):
    return name.lower().replace(" ", "-")


def dateien(graph):
    """The family presets of a graph: the files of the builder's table. A glob on `-current-` also takes the presets bred from them (fad01409c)."""
    return sorted(WERK / f"{stamm(name)}.preset.json" for g, name, *_ in F.P if g == graph)


@pytest.mark.parametrize("graph", sorted(SCHALTER))
def test_six_to_eight_presets_per_synth(graph):
    assert 6 <= len(dateien(graph)) <= 8, [p.name for p in dateien(graph)]


@pytest.mark.parametrize("graph", sorted(SCHALTER))
def test_every_preset_switches_the_family_on_and_names_real_knobs(graph):
    regler = json.loads((HIER / "demos" / f"{graph}.json").read_text(encoding="utf-8"))["regler_namen"]
    assert dateien(graph)
    for p in dateien(graph):
        d = lade(p)
        assert d["graph"] == graph and d["geraet"] == "baukasten" and d["geraet_typ"] == "instrument", p.name
        assert d["werte"][f"knob{SCHALTER[graph]}"] == 1.0, f"{p.name}: the family switch is not on"
        for k, v in d["werte"].items():
            assert k.startswith("knob") and k[4:] in regler, f"{p.name}: {k} is not a knob of {graph}"
            assert 0.0 <= v <= 1.0, f"{p.name}: {k} = {v}"
        assert len(d["beschreibung"]["text"]) <= 160, p.name


def test_neuro_presets_leave_the_other_waves_knob_alone():
    for p in dateien("synth-neuro"):
        assert "knob57" not in lade(p)["werte"], f"{p.name} sets knob 57 (Sub clean), which is not part of the family"


def test_the_stems_stay_outside_the_globs_of_the_null_harness():
    """`measure_null.py` takes every `synth-neuro-*` file as a null case (switch at default): a preset with the switch on must not match it."""
    for graph in SCHALTER:
        for p in dateien(graph):
            assert not p.name.startswith(f"{graph}-"), p.name


def test_the_presets_differ_in_sound():
    for graph in SCHALTER:
        werte = [json.dumps(lade(p)["werte"], sort_keys=True) for p in dateien(graph)]
        assert len(set(werte)) == len(werte), graph


def test_the_builder_writes_the_files_in_the_repo_byte_for_byte(tmp_path):
    assert F.schreibe(tmp_path) == len(F.P) - len(F.REWORKED)
    neu = {p.name: p.read_bytes() for p in tmp_path.glob("*.preset.json")}
    assert neu and len(neu) == len(F.P) - len(F.REWORKED)
    for name, inhalt in neu.items():
        assert (WERK / name).read_bytes() == inhalt, name


def test_the_builder_leaves_the_reworked_presets_alone(tmp_path):
    """359ce3154 reworked these after the listening bench; the shipped file is the source and a run of the builder must not undo it."""
    for name in F.REWORKED:
        assert (WERK / f"{name}.preset.json").is_file(), name
        ziel = tmp_path / f"{name}.preset.json"
        ziel.write_text("heard", encoding="utf-8")
    F.schreibe(tmp_path)
    for name in F.REWORKED:
        assert (tmp_path / f"{name}.preset.json").read_text(encoding="utf-8") == "heard", name


# the graphs have no volume knob, so these two cannot be levelled: a pluck with a low amp sustain over a 2 s held note, and Neuro's full
# resonance since the limiter change of 2026-12-16 (e23a11544)
AUSNAHMEN = {"mono-current-short-env.preset.json", "neuro-current-full-reso.preset.json"}


def test_both_synths_stay_in_the_loudness_table():
    d = json.loads((HIER / "lautheit.json").read_text(encoding="utf-8"))
    assert {"synth-mono", "synth-neuro"} <= set(d["geprueft"])
    for graph in SCHALTER:
        for p in dateien(graph):
            hat = f"{graph}/{p.name[: -len('.preset.json')]}" in d["ausnahmen"]
            assert hat == (p.name in AUSNAHMEN), f"{p.name}: exception entry and the window do not agree"


# the amp sustain and wave knobs of each graph, and the saw span of Neuro's wave knob (range 0.3333 .. 1.0 over sine, triangle, saw, square)
SUSTAIN = {"synth-mono": 21, "synth-neuro": 27}


def text_der(graph, wort):
    return [p for p in dateien(graph) if wort in lade(p)["beschreibung"]["text"].lower()]


def test_a_neuro_preset_that_names_a_saw_sits_on_the_saw():
    """Knob 24 of Neuro: position = 0.3333 + 0.6667 k over sine, triangle, saw, square, so the saw sits at k = 0.5 and square at 1.0."""
    named = text_der("synth-neuro", "saw")
    assert named
    for p in dateien("synth-neuro"):
        assert 0.45 <= lade(p)["werte"]["knob24"] <= 0.67, f"{p.name}: knob 24 is not on the saw"


def test_a_mono_preset_that_names_a_saw_plays_the_saw_wave():
    for p in text_der("synth-mono", "saw"):
        assert lade(p)["werte"]["knob14"] == 0.5, f"{p.name}: Osc1 wave is not the saw stop"


@pytest.mark.parametrize("graph", sorted(SCHALTER))
def test_a_pluck_has_a_low_amp_sustain(graph):
    plucks = [p for p in dateien(graph) if "pluck" in lade(p)["beschreibung"]["text"].lower()]
    assert plucks
    for p in plucks:
        assert lade(p)["werte"][f"knob{SUSTAIN[graph]}"] <= 0.3, f"{p.name}: a clipped pluck with an open amp sustain"


@pytest.mark.parametrize("graph", sorted(SCHALTER))
def test_a_drone_that_names_an_open_sustain_has_it_open(graph):
    drones = text_der(graph, "sustain open")
    assert drones
    for p in drones:
        assert lade(p)["werte"][f"knob{SUSTAIN[graph]}"] >= 0.95, f"{p.name}: the text says the sustain is open"
