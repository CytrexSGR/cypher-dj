"""The sections producer: store write, overlay survival, bar one correction, the batch tool, and the prepare and re-render hooks."""
import hashlib
import json
import os
import time

import numpy as np
import pytest
import soundfile as sf

from click_helper import SR, braucht_essentia, klick
from test_abschnitte import baue
from test_correction import quelle, zeile  # noqa: F401  (the fixture is reused, not edited)
from werkstatt import chain as kette, run_abschnitte as la
from werkstatt.inventory import korrektur_anhaengen, sha256_datei
from werkstatt.inhalt_paket import inhalt
from werkstatt.contract import fehler

zugang = __import__("inhalt.access", fromlist=["x"])
erzeuger = __import__("inhalt.generator", fromlist=["x"])

SHA = hashlib.sha256(b"abschnitte-test").hexdigest()
FRAMES = {"kick": [(0, 16), (32, 48)], "bass": [(0, 16), (32, 48)], "hats": [(0, 48)]}


@pytest.fixture(scope="module")
def spur(tmp_path_factory):
    """Track 1 of the section tests (voll, a 16 bar break, drop) as a WAV, and its material record."""
    mat, x = baue(48, kick=FRAMES["kick"], bass=FRAMES["bass"], hats=FRAMES["hats"])
    d = tmp_path_factory.mktemp("spur")
    sf.write(str(d / "original.wav"), x, SR, subtype="FLOAT")
    mat["quelle"] = {"datei": "original.wav", "sr": SR, "kanaele": 2, "dauer_s": 96.0, "sha256": SHA}
    return mat, x, d / "original.wav"


def lege_material(bestand, mid, sha, spur, mit_audio=True):
    mat, _, wav = spur
    mo = bestand / mid
    mo.mkdir(parents=True)
    (mo / "material.json").write_text(json.dumps({**mat, "material_id": mid, "quelle": {**mat["quelle"], "sha256": sha}}))
    (mo / "korrekturen.jsonl").touch()
    if mit_audio:
        os.link(wav, mo / "original.wav")
    return mo


def namen(sha, wurzel):
    return [e["name"] for e in zugang.lies(sha, "abschnitte", wurzel=wurzel)["eintraege"]]


def test_schreibt_abschnitte_und_quelle(spur, tmp_path):
    mat, x, _ = spur
    r = la.abschnitte_schreiben(mat, x, (), tmp_path)
    assert r == {"status": "ok", "abschnitte": 3}
    u = zugang.lies(SHA, "abschnitte", "erkannt", wurzel=tmp_path)
    assert u["grad"] == "erkannt"
    assert u["erzeuger"] == {"name": erzeuger.ABSCHNITTE_ERZEUGER, "version": erzeuger.ABSCHNITTE_VERSION}
    assert (erzeuger.ABSCHNITTE_ERZEUGER, erzeuger.ABSCHNITTE_VERSION) == ("werkstatt.abschnitte", "3")
    assert namen(SHA, tmp_path) == ["voll", "break", "drop"]
    q = inhalt.ablage.lies_datei(SHA, "quelle.json", tmp_path)
    assert q["frames"] == 96 * SR and q["sr"] == SR and q["kanaele"] == 2


def test_korrektur_ueberlebt_den_zweiten_lauf(spur, tmp_path):
    mat, x, _ = spur
    la.abschnitte_schreiben(mat, x, (), tmp_path)
    stueck = [{"name": "break", "von_s": 30.0, "bis_s": 40.0, "von_viertel": 60.0, "bis_viertel": 80.0}]
    zugang.schreibe_korrektur(SHA, "abschnitte", [30.0, 40.0], stueck, "justiert", "cypher", tmp_path)
    la.abschnitte_schreiben(mat, x, (), tmp_path)
    m = zugang.lies(SHA, "abschnitte", wurzel=tmp_path)
    assert any(e["von_s"] == 30.0 and e["bis_s"] == 40.0 and e["name"] == "break" for e in m["eintraege"])
    assert zugang.lies(SHA, "abschnitte", "korrektur", wurzel=tmp_path) is not None


def test_eins_zeile_verschiebt_jede_grenze_um_zwei_beats(spur, tmp_path):
    mat, x, _ = spur
    z = zeile(art="eins", ab_quell_beat=2, von="werkstatt")
    assert fehler("korrektur.schema.json", z) == []
    la.abschnitte_schreiben(mat, x, [z], tmp_path)
    es = zugang.lies(SHA, "abschnitte", "erkannt", wurzel=tmp_path)["eintraege"]
    assert es
    for e in es:
        assert e["von_viertel"] % 4 == 2 and e["bis_viertel"] % 4 == 2


def test_stille_ein_unbekannt(tmp_path):
    mat, x = baue(32)
    mat["quelle"] = {"datei": "x.wav", "sr": SR, "kanaele": 2, "dauer_s": 64.0, "sha256": SHA}
    assert la.abschnitte_schreiben(mat, x, (), tmp_path) == {"status": "ok", "abschnitte": 1}
    assert namen(SHA, tmp_path) == ["unbekannt"]


def test_leere_zeitkarte_schreibt_initial(tmp_path):
    mat, _ = baue(2)
    x = np.zeros((SR // 2, 2), dtype=np.float32)
    mat["quelle"] = {"datei": "x.wav", "sr": SR, "kanaele": 2, "dauer_s": 0.5, "sha256": SHA}
    assert la.abschnitte_schreiben(mat, x, (), tmp_path) == {"status": "leer", "abschnitte": 0}
    u = zugang.lies(SHA, "abschnitte", "erkannt", wurzel=tmp_path)
    assert u["grad"] == "initial" and u["eintraege"] == []


def zeilen_aus(capsys):
    return [json.loads(z) for z in capsys.readouterr().out.splitlines() if z.strip()]


def test_cli_material_alle_neu_trocken(spur, tmp_path, capsys):
    b, w = tmp_path / "bestand", tmp_path / "wurzel"
    mid1, mid2 = "a" * 16, "b" * 16
    mo = lege_material(b, mid1, SHA, spur)
    lege_material(b, mid2, hashlib.sha256(b"zwei").hexdigest(), spur, mit_audio=False)
    os.utime(mo / "korrekturen.jsonl", (time.time() - 100, time.time() - 100))

    assert la.main(["--material", mid1, "--bestand", str(b), "--wurzel", str(w)]) == 0
    z = zeilen_aus(capsys)
    assert z[0] == {"material_id": mid1, "status": "ok", "abschnitte": 3}
    assert z[-1]["ende"] is True

    assert la.main(["--alle", "--bestand", str(b), "--wurzel", str(w)]) == 0
    z = zeilen_aus(capsys)
    assert {(r["material_id"], r["status"]) for r in z if "material_id" in r} == {(mid1, "uebersprungen"), (mid2, "ohne_audio")}

    assert la.main(["--alle", "--trocken", "--bestand", str(b), "--wurzel", str(w)]) == 0
    z = zeilen_aus(capsys)
    assert z[-1] == {"ende": True, "trocken": True, "materialien": 2, "zu_rechnen": 0, "aktuell": 1, "ohne_audio": 1}

    os.utime(mo / "korrekturen.jsonl", (time.time() + 100, time.time() + 100))
    assert la.main(["--alle", "--trocken", "--bestand", str(b), "--wurzel", str(w)]) == 0
    assert zeilen_aus(capsys)[-1]["zu_rechnen"] == 1
    assert la.main(["--alle", "--bestand", str(b), "--wurzel", str(w)]) == 0
    assert {r["status"] for r in zeilen_aus(capsys) if "material_id" in r} == {"ok", "ohne_audio"}

    assert la.main(["--alle", "--neu", "--bestand", str(b), "--wurzel", str(w)]) == 0
    assert {r["status"] for r in zeilen_aus(capsys) if "material_id" in r} == {"ok", "ohne_audio"}


def test_cli_trocken_schreibt_nichts(spur, tmp_path, capsys):
    b, w = tmp_path / "bestand", tmp_path / "wurzel"
    lege_material(b, "c" * 16, SHA, spur)
    assert la.main(["--alle", "--trocken", "--bestand", str(b), "--wurzel", str(w)]) == 0
    assert zeilen_aus(capsys)[-1]["zu_rechnen"] == 1
    assert not w.exists()


def test_cli_wurzel_im_bestand_wird_abgelehnt(spur, tmp_path, capsys):
    b = tmp_path / "bestand"
    lege_material(b, "d" * 16, SHA, spur)
    assert la.main(["--alle", "--bestand", str(b), "--wurzel", str(b / "inhalt")]) == 2


def test_cli_ohne_ziel_ist_ein_aufrufefehler(tmp_path):
    with pytest.raises(SystemExit) as e:
        la.main(["--bestand", str(tmp_path)])
    assert e.value.code == 2


@braucht_essentia
def test_vorbereitung_schreibt_abschnitte(tmp_path):
    p = tmp_path / "klick134.wav"
    s = klick(p)
    from werkstatt.map import Karte
    kette.einlesen(p, tmp_path / "ablage", karte=Karte(sekunden=s, beats=np.arange(len(s), dtype=float)), nur_analyse=True)
    u = zugang.lies(sha256_datei(p), "abschnitte", "erkannt")
    assert u is not None and u["erzeuger"]["name"] == "werkstatt.abschnitte"


@braucht_essentia
def test_neu_rendern_schreibt_abschnitte_neu(quelle, tmp_path):  # noqa: F811
    p, karte = quelle
    b = tmp_path / "bestand"
    mid = kette.einlesen(p, b, karte=karte)["material_id"]
    sha = sha256_datei(p)
    alt = zugang.umschlag("abschnitte", sha, "platzhalter", "0", [])
    zugang.schreibe_erkannt(alt)
    korrektur_anhaengen(b / mid, zeile(ab_quell_beat=8.0, bis_quell_beat=16.0, versatz_ms=5.0))
    kette.korrigieren(mid, b)
    assert zugang.lies(sha, "abschnitte", "erkannt")["erzeuger"]["name"] == "werkstatt.abschnitte"


def test_a_material_without_a_copy_of_the_audio_takes_the_source_file(spur, tmp_path, capsys):
    """An analysis-only material folder holds no copy of the audio: the preparation run hands the source file with --quelle."""
    b, w = tmp_path / "ablage", tmp_path / "wurzel"
    mid = "c" * 16
    lege_material(b, mid, SHA, spur, mit_audio=False)
    _, _, wav = spur
    assert la.main(["--material", mid, "--quelle", str(wav), "--bestand", str(b), "--wurzel", str(w)]) == 0
    assert zeilen_aus(capsys)[0] == {"material_id": mid, "status": "ok", "abschnitte": 3}
    assert la.main(["--alle", "--quelle", str(wav), "--bestand", str(b), "--wurzel", str(w)]) == 2
