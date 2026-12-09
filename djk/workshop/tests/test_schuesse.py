"""Pad shots (spec 3.7): `werkstatt.schuesse.schneide` cuts a shot out of a version into `schuesse/<nr>.f32` and lists it in
`fassung.json`. Fixture: the click version of the core tests (`core/tests/deck/click_rendition.py`), clicks exactly on the grid."""
import hashlib
import importlib.util
import json
import os
import stat
from pathlib import Path

import numpy as np
import pytest

from werkstatt import schuesse
from werkstatt.inventory import fassung_name, versiegeln
from werkstatt.index import neu_aufbauen, oeffne
from werkstatt.contract import fehler

RATE = 48000
MID = "c1c0000000000001"
BPM = 128.0
FPB = 60.0 / BPM * RATE   # 22500 frames per beat


def _klick_fassung():
    pfad = Path(__file__).resolve().parents[2] / "core" / "tests" / "deck" / "click_rendition.py"
    spec = importlib.util.spec_from_file_location("klick_fassung_fixture", pfad)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _bauen(ziel, *argv):
    ziel = Path(ziel)
    assert _klick_fassung().main(["--ziel", str(ziel), "--material-id", MID, "--bpm", str(BPM), *argv]) == 0
    return ziel / MID / "fassungen" / fassung_name(BPM, 1)


def _lies(pfad):
    return np.fromfile(pfad, dtype="<f4").reshape(-1, 2)


def _json(ordner):
    return json.loads((ordner / "fassung.json").read_text(encoding="utf-8"))


@pytest.fixture
def fassung(tmp_path, capsys):
    ordner = _bauen(tmp_path / "bestand", "--beats", "64")
    capsys.readouterr()
    return tmp_path / "bestand", ordner


def test_schnitt_beat_acht_ein_beat(fassung):
    bestand, ordner = fassung
    basis = _lies(ordner / "basis.f32")
    f0 = int(round(8 * FPB))
    # the source has the bar-one click (level 0.5) exactly at frame f0 and nothing in front of it
    assert basis[f0 - 1, 0] == 0.0 and basis[f0, 0] == pytest.approx(0.5, abs=1e-6)
    nr = schuesse.schneide(bestand, MID, BPM, 1, 8.0, 1.0)
    assert nr == 1
    x = _lies(ordner / "schuesse" / "1.f32")
    n = int(round(60 / 128 * 48000))
    assert x.shape == (n, 2) and n == 22500
    fade = schuesse.FADE_FRAMES
    assert fade == 240
    rampe = 0.5 * (1.0 - np.cos(np.pi * np.arange(fade) / fade))
    def soll(lag):
        e = basis[f0 + lag:f0 + lag + n].astype(np.float64).copy()
        e[:fade] *= rampe[:, None]
        e[-fade:] *= rampe[::-1][:, None]
        return e
    # the cut sits on the frame of beat 8: it equals the faded source at lag 0 and differs at lag +-1 (the click is in the fade-in)
    np.testing.assert_allclose(x, soll(0), atol=1e-7, rtol=0)
    for lag in (-1, 1):
        assert not np.allclose(x, soll(lag), atol=1e-7, rtol=0)
    assert x[0, 0] == 0.0 and x[-1, 0] == 0.0
    assert np.array_equal(x[fade:-fade], basis[f0 + fade:f0 + n - fade])


def test_schnitt_zwei_beats_hat_zweiten_klick_unberuehrt(fassung):
    bestand, ordner = fassung
    schuesse.schneide(bestand, MID, BPM, 1, 8.0, 2.0)
    x = _lies(ordner / "schuesse" / "1.f32")
    assert x.shape[0] == 45000
    assert x[22500, 0] == pytest.approx(0.25, abs=1e-6)   # beat 9 click, level 0.25, inside the shot, no fade


def test_erster_schlag_frame_verschiebt_den_schnitt(tmp_path, capsys):
    ordner = _bauen(tmp_path / "bestand", "--beats", "32", "--erster-schlag-frame", "1000")
    capsys.readouterr()
    schuesse.schneide(tmp_path / "bestand", MID, BPM, 1, 4.0, 1.0)
    basis = _lies(ordner / "basis.f32")
    f0 = 1000 + int(round(4 * FPB))
    x = _lies(ordner / "schuesse" / "1.f32")
    assert np.array_equal(x[240:-240], basis[f0 + 240:f0 + 22500 - 240])
    assert basis[f0, 0] == pytest.approx(0.5, abs=1e-6)


def test_eintrag_sha256_und_schema(fassung):
    bestand, ordner = fassung
    basis_sha = hashlib.sha256((ordner / "basis.f32").read_bytes()).hexdigest()
    schuesse.schneide(bestand, MID, BPM, 1, 8.0, 1.0)
    f = _json(ordner)
    assert fehler("fassung.schema.json", f) == []
    assert len(f["schuesse"]) == 1
    e = f["schuesse"][0]
    datei = ordner / "schuesse" / "1.f32"
    assert e["nr"] == 1 and e["quell_beat"] == 8.0 and e["laenge_beats"] == 1.0 and e["frames"] == 22500
    assert e["datei"] == "schuesse/1.f32" and e["name"] == "s1"
    assert e["sha256"] == hashlib.sha256(datei.read_bytes()).hexdigest()
    assert f["sha256"] == basis_sha   # the base file and its entry are untouched
    assert not [p for p in ordner.rglob("*") if p.name.endswith(".tmp") or p.name.startswith(".")]


def test_zweiter_schnitt_nr_2_und_kleinste_freie_nr(fassung):
    bestand, ordner = fassung
    assert schuesse.schneide(bestand, MID, BPM, 1, 8.0, 1.0) == 1
    assert schuesse.schneide(bestand, MID, BPM, 1, 12.0, 1.0) == 2
    assert [e["nr"] for e in _json(ordner)["schuesse"]] == [1, 2]
    # shot 1 is dropped from the list (as a later cleanup would do): the next cut takes the lowest free number
    f = _json(ordner)
    f["schuesse"] = [e for e in f["schuesse"] if e["nr"] != 1]
    (ordner / "fassung.json").write_text(json.dumps(f), encoding="utf-8")
    assert schuesse.schneide(bestand, MID, BPM, 1, 16.0, 1.0) == 1
    assert [e["nr"] for e in _json(ordner)["schuesse"]] == [1, 2]


def test_schnitt_ueber_das_ende_wird_abgelehnt(fassung):
    bestand, ordner = fassung
    vorher = (ordner / "fassung.json").read_bytes()
    # the version has 64 beats plus one beat of tail: 65 beats of material
    with pytest.raises(ValueError, match="Ende"):
        schuesse.schneide(bestand, MID, BPM, 1, 64.0, 2.0)
    with pytest.raises(ValueError, match="Ende"):
        schuesse.schneide(bestand, MID, BPM, 1, 200.0, 1.0)
    assert (ordner / "fassung.json").read_bytes() == vorher
    assert not (ordner / "schuesse").exists()


def test_schnitt_bis_zum_letzten_frame_geht(fassung):
    bestand, ordner = fassung
    assert schuesse.schneide(bestand, MID, BPM, 1, 64.0, 1.0) == 1   # exactly the tail beat: ends on the last frame
    assert _lies(ordner / "schuesse" / "1.f32").shape[0] == 22500


@pytest.mark.parametrize("von,laenge", [(-1.0, 1.0), (8.0, 0.0), (8.0, -1.0), (float("nan"), 1.0), (8.0, float("inf"))])
def test_unsinnige_werte_werden_abgelehnt(fassung, von, laenge):
    bestand, ordner = fassung
    with pytest.raises(ValueError):
        schuesse.schneide(bestand, MID, BPM, 1, von, laenge)
    assert not (ordner / "schuesse").exists()


def test_hoechstens_60_sekunden(tmp_path, capsys):
    ordner = _bauen(tmp_path / "bestand", "--beats", "200")
    capsys.readouterr()
    bestand = tmp_path / "bestand"
    assert schuesse.HOECHSTENS_S == 60.0
    with pytest.raises(ValueError, match="60"):
        schuesse.schneide(bestand, MID, BPM, 1, 0.0, 129.0)   # 129 beats = 60.375 s
    assert schuesse.schneide(bestand, MID, BPM, 1, 0.0, 128.0) == 1   # 128 beats = 60 s exactly
    assert _lies(ordner / "schuesse" / "1.f32").shape[0] == 60 * RATE


def test_hoechstens_16_schuesse(fassung):
    bestand, ordner = fassung
    for i in range(16):
        assert schuesse.schneide(bestand, MID, BPM, 1, float(i), 0.25) == i + 1
    with pytest.raises(ValueError, match="16"):
        schuesse.schneide(bestand, MID, BPM, 1, 20.0, 0.25)
    assert len(_json(ordner)["schuesse"]) == 16
    assert not (ordner / "schuesse" / "17.f32").exists()


def test_kurzer_schuss_blendet_nicht_ueber_die_haelfte(fassung):
    bestand, ordner = fassung
    # 0.01 beat = 225 frames: shorter than two fades, so each fade is limited to half the shot and the shot stays finite and ends at 0
    schuesse.schneide(bestand, MID, BPM, 1, 8.0, 0.01)
    x = _lies(ordner / "schuesse" / "1.f32")
    assert x.shape[0] == 225 and np.all(np.isfinite(x)) and x[0, 0] == 0.0 and x[-1, 0] == 0.0


def test_stems_werden_in_decks_reihenfolge_summiert(tmp_path, capsys):
    ordner = _bauen(tmp_path / "bestand", "--beats", "32", "--stems")
    capsys.readouterr()
    assert not (ordner / "basis.f32").exists()
    schuesse.schneide(tmp_path / "bestand", MID, BPM, 1, 8.0, 1.0)
    s = {n: _lies(ordner / "stems" / f"{n}.f32") for n in ("drums", "bass", "vocals", "other")}
    f0 = int(round(8 * FPB))
    summe = (((s["drums"] + s["bass"]) + s["vocals"]) + s["other"])[f0:f0 + 22500].copy()   # float32, the deck's order
    x = _lies(ordner / "schuesse" / "1.f32")
    assert np.array_equal(x[240:-240], summe[240:-240])
    assert x.dtype == np.float32


def test_versiegelte_fassung_wird_beschrieben_und_wieder_versiegelt(fassung):
    bestand, ordner = fassung
    versiegeln(ordner)
    assert stat.S_IMODE(ordner.stat().st_mode) == 0o555
    assert schuesse.schneide(bestand, MID, BPM, 1, 8.0, 1.0) == 1
    assert schuesse.schneide(bestand, MID, BPM, 1, 9.0, 1.0) == 2
    assert stat.S_IMODE(ordner.stat().st_mode) == 0o555
    assert stat.S_IMODE((ordner / "schuesse").stat().st_mode) == 0o555
    assert stat.S_IMODE((ordner / "schuesse" / "2.f32").stat().st_mode) == 0o444
    assert stat.S_IMODE((ordner / "fassung.json").stat().st_mode) == 0o444
    assert len(_json(ordner)["schuesse"]) == 2
    os.chmod(ordner, 0o755)   # for the tmp_path cleanup
    os.chmod(ordner / "schuesse", 0o755)


def test_index_zaehlt_zwei_schuesse(fassung):
    bestand, ordner = fassung
    schuesse.schneide(bestand, MID, BPM, 1, 8.0, 1.0)
    schuesse.schneide(bestand, MID, BPM, 1, 9.0, 1.0)
    neu_aufbauen(bestand).close()
    con = oeffne(bestand)
    n = con.execute("SELECT schuesse FROM fassung WHERE material_id=?", (MID,)).fetchone()[0]
    con.close()
    assert n == 2


def test_fehlende_fassung_und_falsches_material(fassung):
    bestand, _ = fassung
    with pytest.raises(FileNotFoundError):
        schuesse.schneide(bestand, MID, BPM, 7, 8.0, 1.0)
    with pytest.raises(FileNotFoundError):
        schuesse.schneide(bestand, "0000000000000000", BPM, 1, 8.0, 1.0)
    with pytest.raises(ValueError):
        schuesse.schneide(bestand, "../x", BPM, 1, 8.0, 1.0)


def test_abbruch_beim_schreiben_laesst_nichts_halbes(fassung, monkeypatch):
    bestand, ordner = fassung
    vorher = (ordner / "fassung.json").read_bytes()

    def kaputt(*a, **k):
        raise OSError("platte voll")
    monkeypatch.setattr(schuesse, "schreibe_json", kaputt)
    with pytest.raises(OSError):
        schuesse.schneide(bestand, MID, BPM, 1, 8.0, 1.0)
    assert (ordner / "fassung.json").read_bytes() == vorher
    assert not [p for p in ordner.rglob("*") if p.name.endswith(".tmp")]


def test_abbruch_in_versiegelter_fassung_hinterlaesst_keinen_offenen_ordner(fassung, monkeypatch):
    """A failed first cut into a sealed version leaves neither a writable schuesse/ nor a changed folder mode."""
    bestand, ordner = fassung
    versiegeln(ordner)
    vorher = (ordner / "fassung.json").read_bytes()
    modus = stat.S_IMODE(ordner.stat().st_mode)

    def kaputt(*a, **k):
        raise OSError("platte voll")
    monkeypatch.setattr(schuesse, "schreibe_json", kaputt)
    with pytest.raises(OSError):
        schuesse.schneide(bestand, MID, BPM, 1, 8.0, 1.0)
    monkeypatch.undo()
    assert stat.S_IMODE(ordner.stat().st_mode) == modus == 0o555
    assert not (ordner / "schuesse").exists()
    assert (ordner / "fassung.json").read_bytes() == vorher
    assert schuesse.schneide(bestand, MID, BPM, 1, 8.0, 1.0) == 1
    assert stat.S_IMODE((ordner / "schuesse").stat().st_mode) == 0o555


def test_verwaiste_datei_wird_ersetzt_nicht_abgelehnt(fassung):
    """A shot file without a list entry (crash between file and json) does not block its number."""
    bestand, ordner = fassung
    (ordner / "schuesse").mkdir()
    (ordner / "schuesse" / "1.f32").write_bytes(b"\x00" * 16)
    assert schuesse.schneide(bestand, MID, BPM, 1, 8.0, 1.0) == 1
    assert (ordner / "schuesse" / "1.f32").stat().st_size == 22500 * 8


def test_kommandozeile(fassung, capsys):
    bestand, ordner = fassung
    rc = schuesse.main(["--bestand", str(bestand), "--material-id", MID, "--bpm", "128", "--fassung", "1",
                        "--von-beat", "8", "--beats", "1"])
    aus = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert rc == 0 and aus["status"] == "neu" and aus["nr"] == 1 and aus["frames"] == 22500
    rc = schuesse.main(["--bestand", str(bestand), "--material-id", MID, "--bpm", "128", "--fassung", "1",
                        "--von-beat", "500", "--beats", "1"])
    aus = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert rc == 1 and aus["status"] == "fehler" and "Ende" in aus["grund"]
