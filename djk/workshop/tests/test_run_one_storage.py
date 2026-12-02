import json

from werkstatt import run_one_storage as L


def _quelle(ablage, sha16, eins=2, unsicher=True):
    o = ablage / sha16
    o.mkdir(parents=True)
    raster = {"tempo_vielfaches": 1, "erste_eins_quell_beat": eins, "erste_eins_unsicher": unsicher, "erste_eins_quelle": "mehrheit",
              "werkzeug": "beat_this"}
    (o / "material.json").write_text(json.dumps({"quelle": {"sha256": sha16 * 4}, "tempo_karte_quelle": [[0, 0], [0.5, 1]],
                                                 "raster": raster, "titel": "t"}))
    (o / "vorab.json").write_text(json.dumps({"schema": 1, "sha256": sha16 * 4, "raster": dict(raster), "eins_bt": eins}))
    return o


def _e(eins, unsicher, quelle="einsatz"):
    return {"eins": eins, "unsicher": unsicher, "anteil": 0.5, "kick_lage": eins, "quelle": quelle,
            "stimmen": [0.0, 0.0, 0.0, 0.0], "grund": "x"}


def test_neue_felder_sicher_abweichend_aendert():
    f, st = L.neue_felder({"erste_eins_quell_beat": 2}, _e(0, False))
    assert st == "geaendert" and f["erste_eins_quell_beat"] == 0 and f["erste_eins_unsicher"] is False


def test_neue_felder_unsicher_abweichend_bleibt_und_markiert():
    """NEGATIV: eine unsichere neue Eins ersetzt keine bestehende."""
    f, st = L.neue_felder({"erste_eins_quell_beat": 2, "erste_eins_quelle": "kick"}, _e(0, True))
    assert st == "unsicher_abweichend" and f["erste_eins_quell_beat"] == 2 and f["erste_eins_unsicher"] is True
    assert f["erste_eins_quelle"] == "kick"


def test_lauf_schreibt_material_und_vorab_mit_sicherung_und_setzt_fort(tmp_path, monkeypatch):
    ab = tmp_path / "ablage"
    a = _quelle(ab, "a" * 16)                 # wird geaendert
    b = _quelle(ab, "b" * 16, unsicher=False)  # bleibt gleich, schon sicher: nichts schreiben
    (tmp_path / "x.mp3").write_bytes(b"")
    monkeypatch.setattr(L, "pfade_aus_mediathek", lambda db, host=None: {"a" * 64: str(tmp_path / "x.mp3"),
                                                                        "b" * 64: str(tmp_path / "x.mp3")})

    def fake(o, pfad, geraet="cpu"):
        r = json.loads((o / "material.json").read_text())["raster"]
        e = _e(0, False) if o.name == a.name else _e(2, False, "mehrheit")
        f, st = L.neue_felder(r, e)
        return {"sha16": o.name, "titel": "t", "alt": r["erste_eins_quell_beat"], "alt_unsicher": r["erste_eins_unsicher"],
                "status": st, "felder": f, "grund": "x"}
    monkeypatch.setattr(L, "bewerte", fake)
    b_vorher = (b / "material.json").read_bytes()
    log, sich = tmp_path / "log.jsonl", tmp_path / "sich"
    assert L.main(["--ablage", str(ab), "--log", str(log), "--schreiben", "--sicherung", str(sich)]) == 0
    m, v = json.loads((a / "material.json").read_text()), json.loads((a / "vorab.json").read_text())
    assert m["raster"]["erste_eins_quell_beat"] == 0 and v["raster"]["erste_eins_quell_beat"] == 0
    assert m["raster"]["erste_eins_quelle"] == "einsatz" and m["raster"]["werkzeug"] == "beat_this"   # nur Eins-Felder ersetzt
    assert json.loads((sich / a.name / "material.json").read_text())["raster"]["erste_eins_quell_beat"] == 2
    assert (b / "material.json").read_bytes() == b_vorher and not (sich / b.name).exists()
    zeilen = [json.loads(l) for l in log.read_text().splitlines()]
    assert [z["status"] for z in zeilen] == ["geaendert", "keine_aenderung"]
    # Fortsetzen: ein zweiter Lauf misst nichts erneut
    monkeypatch.setattr(L, "bewerte", lambda *x, **k: (_ for _ in ()).throw(AssertionError("erneut gemessen")))
    assert L.main(["--ablage", str(ab), "--log", str(log)]) == 0


def test_quelle_ohne_fundort_wird_geloggt_nicht_gemessen(tmp_path, monkeypatch):
    ab = tmp_path / "ablage"
    _quelle(ab, "c" * 16)
    monkeypatch.setattr(L, "pfade_aus_mediathek", lambda db, host=None: {})
    log = tmp_path / "log.jsonl"
    L.main(["--ablage", str(ab), "--log", str(log)])
    assert json.loads(log.read_text())["status"] == "quelle_fehlt"


def test_zu_lange_quelle_wird_nicht_gemessen(tmp_path, monkeypatch):
    """Ein Mix ueber 30 min sprengt den Speicher eines Teil-Laufs: er wird geloggt, nicht gemessen."""
    ab = tmp_path / "ablage"
    o = _quelle(ab, "d" * 16)
    m = json.loads((o / "material.json").read_text()); m["quelle"]["dauer_s"] = 4311.0
    (o / "material.json").write_text(json.dumps(m))
    monkeypatch.setattr(L, "pfade_aus_mediathek", lambda db, host=None: {"d" * 64: "/x.mp3"})
    monkeypatch.setattr(L, "bewerte", lambda *x, **k: (_ for _ in ()).throw(AssertionError("gemessen")))
    log = tmp_path / "log.jsonl"
    L.main(["--ablage", str(ab), "--log", str(log)])
    assert json.loads(log.read_text())["status"] == "zu_lang"
