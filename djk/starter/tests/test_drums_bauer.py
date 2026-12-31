"""The drum pack builder (instruments/modular_dsp/build_drums_loft.py): manifest, graph and the failure paths. No network, no recordings."""
import importlib.util
import json
import urllib.error
from pathlib import Path

import pytest

DSP = Path(__file__).resolve().parents[2] / "instruments" / "modular_dsp"
spec = importlib.util.spec_from_file_location("bau_drums_loft", DSP / "build_drums_loft.py")
bau = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bau)


@pytest.fixture(autouse=True)
def own_cache(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    for name in ("CYPHERDJ_DRUMS", "CYPHERDJ_DRUMS_REF"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(bau.time, "sleep", lambda s: None)


def test_manifest_names_every_source_and_the_graph_stays_inside_the_pack():
    entry = bau.lade_manifest()[bau.NAME]
    assert entry["bytes"] == entry["frames"] * 8 and len(entry["sha256"]) == 64
    paths = [q["path"] for q in entry["sources"]]
    assert len(paths) == len(set(paths)) and all(p.startswith("Samples/") and len(q["sha256"]) == 64 for p, q in zip(paths, entry["sources"]))
    graph = json.loads((DSP / "demos" / f"{bau.NAME}.json").read_text(encoding="utf-8"))
    zones = [n["zonen"][i:i + 12] for n in graph["knoten"] if n["art"] == "sampler" for i in range(0, len(n["zonen"]), 12)]
    assert len(zones) == entry["zones"] and all(0 <= z[0] < z[1] <= entry["frames"] for z in zones)
    assert {n["datei"] for n in graph["knoten"] if n.get("datei")} == {bau.PACK}


def test_the_take_order_never_repeats_a_take_three_times_in_a_row():
    for n in (2, 3, 4):
        seq = bau.take_order(n, seed=7)
        assert set(seq) == set(range(n)) and all(len(set(seq[i:i + 3])) > 1 for i in range(len(seq) - 2))
        assert seq == bau.take_order(n, seed=7)


def test_offline_without_a_local_copy_is_reported_as_offline_and_installs_nothing(tmp_path, monkeypatch, capsys):
    def no_net(*a, **k):
        raise urllib.error.URLError("no network")
    monkeypatch.setattr(bau.urllib.request, "urlopen", no_net)
    with pytest.raises(bau.BauFehler) as e:
        bau.sorge_fuer_packs(str(tmp_path / "out"))
    assert e.value.offline and not (tmp_path / "out" / bau.PACK).exists()
    monkeypatch.setattr(bau.sys, "argv", ["build_drums_loft.py", "--aus", str(tmp_path / "out")])
    assert bau.main() == 4
    assert "offline" in capsys.readouterr().err


def test_a_changed_source_file_is_refused(tmp_path):
    first = bau.lade_manifest()[bau.NAME]["sources"][0]["path"]
    copy = tmp_path / "copy"
    (copy / first).parent.mkdir(parents=True)
    (copy / first).write_bytes(b"not the recording")
    with pytest.raises(bau.BauFehler, match="sha256"):
        bau.hole_datei(first, "0" * 64, str(copy))
    with pytest.raises(bau.BauFehler, match="missing in the local copy"):
        bau.sorge_fuer_packs(str(tmp_path / "out"), quellen=str(tmp_path / "empty"))
