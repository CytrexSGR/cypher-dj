"""Tests for build_rawline_presets.py: the eight factory presets of `rawline-stimme` ([D23]) and the pattern sets that belong to them.

    python3 -m pytest djk/instruments/modular_dsp/tests/test_rawline_presets.py
"""
import json
import pathlib
import re
import sys

import pytest

HIER = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import rawline_vorgaben as V  # noqa: E402

ORDNER = HIER.parents[1] / "ui" / "presets" / "factory" / "modular"
MUSTER = ORDNER / "rawline-stimme-muster.txt"
GERASTET = {k[0] for k in V.KNOEPFE if k[7]}                     # 17, 25, 26: the machine writes them per note, never a preset
IM_PRESET = {k[0] for k in V.KNOEPFE} - GERASTET


def slug(name):
    return "rawline-stimme-" + name.replace(" ", "-")


def lade(name):
    return json.loads((ORDNER / f"{slug(name)}.preset.json").read_text())


def test_the_eight_names_of_d23_have_one_file_each():
    assert len(V.WERKSPRESETS_D23) == 8
    dateien = sorted(p.name for p in ORDNER.glob("rawline-stimme-*.preset.json"))
    assert dateien == sorted(f"{slug(n)}.preset.json" for n in V.WERKSPRESETS_D23)


@pytest.mark.parametrize("name", V.WERKSPRESETS_D23)
def test_preset_file_is_complete_and_in_range(name):
    d = lade(name)
    assert d["name"] == name and d["graph"] == "rawline-stimme" and d["geraet"] == "baukasten" and d["geraet_typ"] == "instrument"
    nummern = {int(k[4:]) for k in d["werte"]}
    assert nummern == IM_PRESET, (sorted(nummern ^ IM_PRESET))
    assert all(0.0 <= v <= 1.0 for v in d["werte"].values())
    assert set(d["tags"]) >= {"rawline-stimme"}
    b = d["beschreibung"]
    assert b["art"] == "bass" or b["art"] == "lead"
    assert 0 < len(b["text"]) <= 160


# acid mid is the default setting with the floor, the cutoff, the env mod and the resonance set for the resonance peak and the bite (sound core 2026-12: the
# peak sits at the filter corner x 9.5, so the base is low and the sweep brings the peak through 0.5 .. 4 kHz; measured against the distribution of 30 preset
# demos of a reference synth, not against the single centre of row 9). Round 2 (2026-12-14): Bass 0.6 and a lower cutoff for the body (measured against the
# RB-338 at equal peak and on a reference video: the energy sits at 150 Hz .. 1 kHz). The volume is trimmed on the typical line.
ACID_MID_ABGESTIMMT = {2: 0.0, 3: 0.3, 6: 0.6, 9: 0.05, 10: 0.8}


def test_acid_mid_is_the_default_setting_tuned_to_row_9():
    d = lade("acid mid")["werte"]
    for k in V.KNOEPFE:
        if k[0] in IM_PRESET and k[0] != 23 and k[0] not in ACID_MID_ABGESTIMMT:
            assert d[f"knob{k[0]}"] == pytest.approx(round(V.vorgabe_pos(k), 5), abs=1e-5), k[1]
    for nr, w in ACID_MID_ABGESTIMMT.items():
        assert d[f"knob{nr}"] == pytest.approx(w, abs=1e-5), nr
    assert 0.1 < d["knob23"] < 0.6, "the volume is trimmed on the typical line (the diode drive D31 made the voice louder, so it sits below the default)"


def test_the_eight_presets_are_eight_different_sounds():
    saetze = {json.dumps(lade(n)["werte"], sort_keys=True) for n in V.WERKSPRESETS_D23}
    assert len(saetze) == 8
    for n in V.WERKSPRESETS_D23[1:]:
        gleich = sum(lade(n)["werte"][f"knob{k}"] == lade("acid mid")["werte"][f"knob{k}"] for k in IM_PRESET)
        assert gleich <= len(IM_PRESET) - 4, f"{n} differs from the default setting in fewer than four knobs"


def test_files_equal_what_the_builder_writes():
    import build_rawline_presets as B
    assert [p[0] for p in B.P] == V.WERKSPRESETS_D23
    for eintrag in B.P:
        assert json.loads(B.dokument(eintrag)) == lade(eintrag[0])


def test_every_preset_has_a_pattern_set_in_the_pattern_file():
    text = MUSTER.read_text()
    abschnitte = re.findall(r"^;; box (rawline-stimme-[a-z-]+)\s*$", text, re.M)
    assert abschnitte == [slug(n) for n in V.WERKSPRESETS_D23]
