"""A starter run for a test instance never falls back to the owner's places (first start guide, F3). HOME and XDG are in tmp_path (conftest)."""
from __future__ import annotations

import os

from starter import __main__ as starter_main


def dateien(wurzel) -> list[str]:
    return sorted(str(p.relative_to(wurzel)) for p in wurzel.rglob("*"))


def test_bibliothek_ohne_instanzpfade_schreibt_nichts(tmp_path, capsys):
    vorher = dateien(tmp_path)
    assert starter_main.main(["--instanz", "e", "--nur", "bibliothek"]) == 4
    err = capsys.readouterr().err
    assert "refused for instance e" in err and "CYPHERDJ_KATALOG" in err
    assert dateien(tmp_path) == vorher, "nothing was written below HOME"


def test_graphen_ohne_instanz_im_umfeld_schreibt_nichts(tmp_path, capsys):
    vorher = dateien(tmp_path)
    assert starter_main.main(["--instanz", "e", "--nur", "graphen"]) == 4
    assert "CYPHERDJ_INSTANZ" in capsys.readouterr().err
    assert dateien(tmp_path) == vorher


def test_pflicht_ist_erfuellt_mit_der_umgebung_der_seite():
    env = {"CYPHERDJ_INSTANZ": "e", "CYPHERDJ_KATALOG": "/k", "CYPHERDJ_BIBLIOTHEK_KONFIG": "/b", "CYPHERDJ_BIBLIOTHEK_CACHE": "/c", "CYPHERDJ_HEIM": "/h"}
    assert starter_main.fehlende_instanz_umwelt("bibliothek", "e", env) == []
    assert starter_main.fehlende_instanz_umwelt("bibliothek", "e", {k: v for k, v in env.items() if k != "CYPHERDJ_HEIM"}) == ["CYPHERDJ_HEIM"]
    assert starter_main.fehlende_instanz_umwelt("bibliothek", "e", {**env, "CYPHERDJ_INSTANZ": "f"}) == ["CYPHERDJ_INSTANZ"]


def test_der_eigner_ist_nicht_betroffen():
    assert starter_main.fehlende_instanz_umwelt("bibliothek", "", {}) == []
    assert starter_main.fehlende_instanz_umwelt("kits", "e", {}) == []
