"""`lauf_eins_ablage --nur SHA16[,SHA16...]`: bar one for named stores of the analysis store (task 7a of the preparation plan)."""
import json

import pytest

from werkstatt import run_one_storage as L


def _quelle(ablage, sha16, eins=2, unsicher=True, marke=False):
    o = ablage / sha16
    o.mkdir(parents=True)
    raster = {"tempo_vielfaches": 1, "erste_eins_quell_beat": eins, "erste_eins_unsicher": unsicher, "erste_eins_quelle": "mehrheit",
              "werkzeug": "beat_this"}
    if marke:
        raster["erste_eins_stimmen"] = [1.0, 0.0, 0.0, 0.0]
    (o / "material.json").write_text(json.dumps({"quelle": {"sha256": sha16 * 4}, "tempo_karte_quelle": [[0, 0], [0.5, 1]],
                                                 "raster": raster, "titel": "t"}))
    (o / "vorab.json").write_text(json.dumps({"schema": 1, "sha256": sha16 * 4, "raster": dict(raster), "eins_bt": eins}))
    return o


def _e(eins, unsicher, quelle="einsatz"):
    return {"eins": eins, "unsicher": unsicher, "anteil": 0.5, "kick_lage": eins, "quelle": quelle,
            "stimmen": [0.0, 0.0, 0.0, 0.0], "grund": "x"}


@pytest.fixture
def aufbau(tmp_path, monkeypatch):
    """Three stores: a, b without the marker, c with it. The measurement is a fake (`gemessen` lists the stores it saw)."""
    ab = tmp_path / "ablage"
    a, b, c = _quelle(ab, "a" * 16), _quelle(ab, "b" * 16), _quelle(ab, "c" * 16, marke=True)
    (tmp_path / "x.mp3").write_bytes(b"")
    monkeypatch.setattr(L, "pfade_aus_mediathek", lambda db, host=None: {s * 64: str(tmp_path / "x.mp3") for s in "abcd"})
    gemessen = []

    def fake(o, pfad, geraet="cpu"):
        gemessen.append(o.name)
        r = json.loads((o / "material.json").read_text())["raster"]
        f, st = L.neue_felder(r, _e(0, False))
        return {"sha16": o.name, "titel": "t", "alt": r["erste_eins_quell_beat"], "alt_unsicher": r["erste_eins_unsicher"],
                "status": st, "felder": f, "grund": "x"}
    monkeypatch.setattr(L, "bewerte", fake)

    def lauf(*args):
        return L.main(["--ablage", str(ab), "--log", str(tmp_path / "log.jsonl"), "--raster-ordner", str(tmp_path / "raster"),
                       "--schreiben", "--sicherung", str(tmp_path / "sich"), *args])

    def zeilen():
        p = tmp_path / "log.jsonl"
        return [json.loads(z) for z in p.read_text().splitlines()] if p.exists() else []
    return {"ab": ab, "a": a, "b": b, "c": c, "gemessen": gemessen, "lauf": lauf, "zeilen": zeilen, "sich": tmp_path / "sich",
            "tmp": tmp_path}


def test_nur_beruehrt_nur_die_genannte_quelle(aufbau):
    b_vorher = (aufbau["b"] / "material.json").read_bytes()
    assert aufbau["lauf"]("--nur", "a" * 16) == 0
    assert aufbau["gemessen"] == ["a" * 16]
    assert json.loads((aufbau["a"] / "material.json").read_text())["raster"]["erste_eins_quell_beat"] == 0
    assert (aufbau["b"] / "material.json").read_bytes() == b_vorher and not (aufbau["sich"] / ("b" * 16)).exists()
    assert [z["sha16"] for z in aufbau["zeilen"]()] == ["a" * 16]


def test_sicherung_beider_dateien_vor_dem_schreiben(aufbau, monkeypatch):
    vorher = {n: (aufbau["a"] / n).read_bytes() for n in ("material.json", "vorab.json")}
    gesehen = {}
    echt = L.schreibe

    def pruefe(ordner, felder, sicherung):
        gesehen["vorher"] = {n: (aufbau["sich"] / ordner.name / n).exists() for n in vorher}   # nothing backed up yet
        echt(ordner, felder, sicherung)
    monkeypatch.setattr(L, "schreibe", pruefe)
    aufbau["lauf"]("--nur", "a" * 16)
    assert gesehen["vorher"] == {"material.json": False, "vorab.json": False}
    for n, inhalt in vorher.items():
        assert (aufbau["sich"] / ("a" * 16) / n).read_bytes() == inhalt
        assert "erste_eins_stimmen" in json.loads((aufbau["a"] / n).read_text())["raster"]


def test_quelle_mit_marke_wird_uebersprungen(aufbau):
    c_vorher = {n: (aufbau["c"] / n).read_bytes() for n in ("material.json", "vorab.json")}
    assert aufbau["lauf"]("--nur", "c" * 16) == 0
    assert aufbau["gemessen"] == []
    assert {n: (aufbau["c"] / n).read_bytes() for n in c_vorher} == c_vorher and not (aufbau["sich"] / ("c" * 16)).exists()
    assert [z["status"] for z in aufbau["zeilen"]()] == ["schon_bewertet"]


def test_handkorrigierte_quelle_bleibt_unveraendert(aufbau):
    (aufbau["a"] / "korrekturen.jsonl").write_text(json.dumps({"art": "eins", "von": "andreas", "ab_quell_beat": 3}) + "\n")
    a_vorher = (aufbau["a"] / "material.json").read_bytes()
    assert aufbau["lauf"]("--nur", "a" * 16) == 0
    assert aufbau["gemessen"] == [] and (aufbau["a"] / "material.json").read_bytes() == a_vorher
    z = aufbau["zeilen"]()[0]
    assert z["status"] == "handkorrektur" and "korrekturen.jsonl" in z["grund"]


def test_handkorrektur_als_raster_datei_bleibt_unveraendert(aufbau):
    raster = aufbau["tmp"] / "raster"
    raster.mkdir()
    (raster / f"{'b' * 16}_x_r1.json").write_text(json.dumps({"versatz_frames": 30000}))   # more than one beat at 128 BPM
    b_vorher = (aufbau["b"] / "material.json").read_bytes()
    aufbau["lauf"]("--nur", "b" * 16)
    assert aufbau["gemessen"] == [] and (aufbau["b"] / "material.json").read_bytes() == b_vorher
    assert aufbau["zeilen"]()[0]["status"] == "handkorrektur"


def test_keine_aenderung_schreibt_trotzdem_die_marke(aufbau, monkeypatch):
    """The stage is done when the marker stands: a measurement that finds the same bar one must leave it behind (else a re-run each night)."""
    def gleich(o, pfad, geraet="cpu"):
        r = json.loads((o / "material.json").read_text())["raster"]
        f, st = L.neue_felder(r, {**_e(2, False, "mehrheit"), "stimmen": [3.0, 0.0, 0.0, 0.0]})
        return {"sha16": o.name, "titel": "t", "alt": 2, "alt_unsicher": r["erste_eins_unsicher"], "status": st, "felder": f, "grund": "x"}
    monkeypatch.setattr(L, "bewerte", gleich)
    aufbau["lauf"]("--nur", "a" * 16)
    m = json.loads((aufbau["a"] / "material.json").read_text())["raster"]
    v = json.loads((aufbau["a"] / "vorab.json").read_text())["raster"]
    assert aufbau["zeilen"]()[0]["status"] == "keine_aenderung"
    assert m["erste_eins_stimmen"] == [3.0, 0.0, 0.0, 0.0] and v["erste_eins_stimmen"] == [3.0, 0.0, 0.0, 0.0]
    assert m["erste_eins_quell_beat"] == 2


def test_liste_und_langer_sha_werden_angenommen(aufbau):
    assert aufbau["lauf"]("--nur", f"{'a' * 64},{'b' * 16}") == 0
    assert sorted(aufbau["gemessen"]) == ["a" * 16, "b" * 16]


def test_unbekannte_quelle_ist_ein_fehler_und_wird_nicht_geloggt(aufbau):
    assert aufbau["lauf"]("--nur", "e" * 16) == 2
    assert aufbau["gemessen"] == [] and aufbau["zeilen"]() == []


def test_fehlerhafte_messung_endet_mit_1_und_wird_wiederholt(aufbau, monkeypatch):
    echt = L.bewerte
    monkeypatch.setattr(L, "bewerte", lambda *x, **k: (_ for _ in ()).throw(RuntimeError("kaputt")))
    assert aufbau["lauf"]("--nur", "a" * 16) == 1
    assert aufbau["zeilen"]()[0]["status"] == "fehler"
    monkeypatch.setattr(L, "bewerte", echt)
    assert aufbau["lauf"]("--nur", "a" * 16) == 0                    # a failed line does not stop the retry
    assert "erste_eins_stimmen" in json.loads((aufbau["a"] / "material.json").read_text())["raster"]
    assert aufbau["lauf"]("--nur", "a" * 16) == 0 and aufbau["gemessen"].count("a" * 16) == 1   # a finished one is not measured again


def test_quelle_ohne_fundort_endet_mit_1(aufbau, monkeypatch):
    monkeypatch.setattr(L, "pfade_aus_mediathek", lambda db, host=None: {})
    assert aufbau["lauf"]("--nur", "a" * 16) == 1
    assert aufbau["zeilen"]()[0]["status"] == "quelle_fehlt"


def test_ohne_nur_bleibt_alles_wie_vorher(aufbau, monkeypatch):
    """Without `--nur`: every store is measured, one with the marker too, and an unchanged result writes nothing."""
    def gleich(o, pfad, geraet="cpu"):
        aufbau["gemessen"].append(o.name)
        r = json.loads((o / "material.json").read_text())["raster"]
        f, st = L.neue_felder(r, _e(2, r["erste_eins_unsicher"], "mehrheit"))
        return {"sha16": o.name, "titel": "t", "alt": 2, "alt_unsicher": r["erste_eins_unsicher"], "status": st, "felder": f, "grund": "x"}
    monkeypatch.setattr(L, "bewerte", gleich)
    c_vorher = (aufbau["c"] / "material.json").read_bytes()
    assert aufbau["lauf"]() == 0
    assert aufbau["gemessen"] == ["a" * 16, "b" * 16, "c" * 16]
    assert (aufbau["c"] / "material.json").read_bytes() == c_vorher and not (aufbau["sich"] / ("c" * 16)).exists()
