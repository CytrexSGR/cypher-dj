"""The generator of the Golem presets writes exactly the shipped files.

    python3 -m pytest djk/instruments/modular_dsp/tests/test_golem_presets.py

The shipped presets were heard and approved: a difference is fixed in build_golem_presets.py, never in the presets.
"""
import pathlib
import sys

HIER = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import build_golem_presets as G  # noqa: E402

WERK = HIER.parents[1] / "ui" / "presets" / "factory" / "modular"


def test_the_generator_writes_the_shipped_presets_byte_for_byte(tmp_path, monkeypatch):
    monkeypatch.setattr(G, "ZIEL", tmp_path)
    G.main()
    geschrieben = sorted(tmp_path.glob("*.preset.json"))
    assert [p.name for p in geschrieben] == sorted(p.name for p in WERK.glob("synth-golem-*.preset.json"))
    assert len(geschrieben) == 15
    abweichend = [p.name for p in geschrieben if p.read_bytes() != (WERK / p.name).read_bytes()]
    assert not abweichend
