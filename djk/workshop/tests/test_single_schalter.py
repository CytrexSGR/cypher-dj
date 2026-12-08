"""Switches of the analysis child (task 7b): `einlesen(..., abschnitte=False)`, `einzeln --ohne-abschnitte` and `--faeden N`.
The night run passes both (it must not write the live `abschnitte` layer, and it measured with 4 torch threads); the page's PREPARE passes
neither and keeps today's behaviour, pinned here by the exact keyword arguments `einzeln` hands to `einlesen`."""
import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

from click_helper import braucht_essentia, braucht_torch, klick
from test_single import eine_zeile, kick
from werkstatt import single as einzeln, chain as kette
from werkstatt.inventory import sha256_datei
from werkstatt.inhalt_paket import inhalt  # noqa: F401  (registers the package `inhalt`)
from werkstatt.map import Karte

HIER = Path(__file__).resolve().parent.parent
zugang = __import__("inhalt.access", fromlist=["x"])


@pytest.fixture
def inhalt(tmp_path, monkeypatch):
    """A content store of its own per test (the session fixture of conftest.py is shared by all tests)."""
    d = tmp_path / "inhalt"
    d.mkdir()
    monkeypatch.setenv("CYPHERDJ_INHALT", str(d))
    return d


def aufruf_kette(tmp_path, **k):
    """einlesen on a generated click track with a known map, so no beat tracker runs."""
    p = tmp_path / "klick.wav"
    s = klick(p, dauer_s=20.0)
    karte = Karte(sekunden=s, beats=np.arange(len(s), dtype=float))
    return p, kette.einlesen(p, tmp_path / "ablage", karte=karte, nur_analyse=True, **k)


# --- kette.einlesen -------------------------------------------------------------------------------------------------------------------

@braucht_essentia
def test_einlesen_ohne_abschnitte_ruft_die_schreibfunktion_nicht(tmp_path, monkeypatch, inhalt):
    gerufen = []
    monkeypatch.setattr(kette, "_abschnitte_nach", lambda *a, **k: gerufen.append(a))
    aufruf_kette(tmp_path, abschnitte=False)
    assert gerufen == []


@braucht_essentia
def test_einlesen_vorgabe_ruft_die_schreibfunktion_einmal(tmp_path, monkeypatch, inhalt):
    """Negative control: without the parameter nothing changes, sections are written as before."""
    gerufen = []
    monkeypatch.setattr(kette, "_abschnitte_nach", lambda *a, **k: gerufen.append(a))
    aufruf_kette(tmp_path)
    assert len(gerufen) == 1


@braucht_essentia
def test_einlesen_ohne_abschnitte_laesst_den_inhaltsspeicher_ohne_schicht(tmp_path, inhalt):
    p, e = aufruf_kette(tmp_path, abschnitte=False)
    assert e["status"] == "analysiert"
    assert zugang.lies(sha256_datei(p), "abschnitte") is None
    assert (tmp_path / "ablage" / e["material_id"] / "material.json").is_file(), "the analysis itself is written as usual"


@braucht_essentia
def test_einlesen_vorgabe_schreibt_die_schicht_wie_bisher(tmp_path, inhalt):
    p, e = aufruf_kette(tmp_path)
    u = zugang.lies(sha256_datei(p), "abschnitte", "erkannt")
    assert u is not None and u["erzeuger"]["name"] == "werkstatt.abschnitte"


@braucht_essentia
def test_einlesen_ohne_abschnitte_gilt_auch_fuer_den_weg_mit_fassung(tmp_path, monkeypatch, inhalt):
    gerufen = []
    monkeypatch.setattr(kette, "_abschnitte_nach", lambda *a, **k: gerufen.append(a))
    p = tmp_path / "klick.wav"
    s = klick(p, dauer_s=20.0)
    kette.einlesen(p, tmp_path / "bestand", karte=Karte(sekunden=s, beats=np.arange(len(s), dtype=float)), abschnitte=False)
    assert gerufen == []


# --- einzeln: parameters of einlesen --------------------------------------------------------------------------------------------------

def stumm(tmp_path, monkeypatch):
    """einzeln with a stand-in for einlesen; returns the keyword arguments of the call."""
    q = tmp_path / "a.wav"
    q.write_bytes(b"x")
    gesehen = {}

    def falsch(quelle, bestand, **k):
        gesehen.clear()
        gesehen.update(k)
        return {"material_id": "0123456789abcdef", "status": "analysiert"}
    monkeypatch.setattr(einzeln, "einlesen", falsch)
    return q, gesehen


@braucht_torch
def test_ohne_abschnitte_erreicht_einlesen(tmp_path, monkeypatch, capsys):
    q, gesehen = stumm(tmp_path, monkeypatch)
    assert einzeln.main(["--quelle", str(q), "--bestand", str(tmp_path / "a"), "--nur-analyse", "--ohne-abschnitte"]) == 0
    capsys.readouterr()
    assert gesehen["abschnitte"] is False and gesehen["nur_analyse"] is True


@braucht_torch
def test_vorgabe_gibt_einlesen_genau_die_alten_argumente(tmp_path, monkeypatch, capsys):
    """The page's PREPARE starts einzeln without switches: the call of einlesen has exactly today's keyword arguments."""
    q, gesehen = stumm(tmp_path, monkeypatch)
    monkeypatch.setattr(einzeln, "standard_ablage", lambda: tmp_path / "vorgabe")
    assert einzeln.main(["--quelle", str(q), "--bestand", str(tmp_path / "b")]) == 0
    capsys.readouterr()
    assert gesehen == {"basis_bpm": 128.0, "titel": None, "melde": gesehen["melde"], "vorab": tmp_path / "vorgabe", "nur_analyse": False,
                       "auftrag_id": None}
    assert "abschnitte" not in gesehen
    assert einzeln.main(["--quelle", str(q), "--bestand", str(tmp_path / "a"), "--nur-analyse"]) == 0
    capsys.readouterr()
    assert set(gesehen) == {"basis_bpm", "titel", "melde", "vorab", "nur_analyse", "auftrag_id"}


@braucht_torch
def test_ohne_abschnitte_auch_ohne_nur_analyse(tmp_path, monkeypatch, capsys):
    q, gesehen = stumm(tmp_path, monkeypatch)
    monkeypatch.setattr(einzeln, "standard_ablage", lambda: tmp_path / "vorgabe")
    assert einzeln.main(["--quelle", str(q), "--bestand", str(tmp_path / "b"), "--ohne-abschnitte"]) == 0
    capsys.readouterr()
    assert gesehen["abschnitte"] is False and gesehen["nur_analyse"] is False


# --- einzeln: torch threads -----------------------------------------------------------------------------------------------------------

@pytest.fixture
def faeden(monkeypatch):
    import torch
    gesehen = []
    monkeypatch.setattr(torch, "set_num_threads", lambda n: gesehen.append(n))
    return gesehen


@braucht_torch
def test_faeden_erreicht_torch(tmp_path, monkeypatch, capsys, faeden):
    q, _ = stumm(tmp_path, monkeypatch)
    assert einzeln.main(["--quelle", str(q), "--bestand", str(tmp_path / "a"), "--nur-analyse", "--faeden", "4"]) == 0
    capsys.readouterr()
    assert faeden == [4]


@braucht_torch
def test_faeden_vorgabe_bleibt_acht(tmp_path, monkeypatch, capsys, faeden):
    q, _ = stumm(tmp_path, monkeypatch)
    assert einzeln.main(["--quelle", str(q), "--bestand", str(tmp_path / "a"), "--nur-analyse"]) == 0
    capsys.readouterr()
    assert faeden == [8] and einzeln.FAEDEN == 8


@pytest.mark.parametrize("wert", ["0", "-1", "x", "2.5"])
def test_faeden_muss_eine_positive_ganze_zahl_sein(tmp_path, wert, capsys):
    with pytest.raises(SystemExit) as e:
        einzeln.main(["--quelle", str(tmp_path / "a.wav"), "--faeden", wert])
    assert e.value.code == 2
    capsys.readouterr()


# --- a real child process ---------------------------------------------------------------------------------------------------------------

@pytest.fixture(scope="module")
def echt(tmp_path_factory):
    """Two real runs over the same generated kick, one with and one without the switch; each with a content store of its own."""
    d = tmp_path_factory.mktemp("echt_schalter")
    q = d / "kick170.wav"
    kick(q)
    erg = {}
    for name, extra in (("ohne", ["--ohne-abschnitte", "--faeden", "4"]), ("mit", [])):
        inh = d / f"inhalt-{name}"
        inh.mkdir()
        env = {**os.environ, "CYPHERDJ_INHALT": str(inh)}
        p = subprocess.run(["nice", "-n", "19", sys.executable, "-m", "werkstatt.single", "--quelle", str(q), "--bestand",
                            str(d / f"ablage-{name}"), "--nur-analyse", *extra], cwd=HIER, capture_output=True, text=True, env=env)
        erg[name] = (p.returncode, p.stdout, p.stderr, inh)
    return q, erg


@braucht_torch
def test_echt_ohne_abschnitte_schreibt_nichts_in_den_inhaltsspeicher(echt):
    q, erg = echt
    rc, out, err, inh = erg["ohne"]
    assert rc == 0 and eine_zeile(out)["status"] == "analysiert", err
    assert not any(inh.rglob("abschnitte*")), sorted(str(p) for p in inh.rglob("*"))


@braucht_torch
def test_echt_ohne_den_schalter_gibt_es_die_schicht(echt):
    q, erg = echt
    rc, out, err, inh = erg["mit"]
    assert rc == 0 and eine_zeile(out)["status"] == "analysiert", err
    assert any(inh.rglob("abschnitte*")), "negative control: without the switch the layer is written as before"
