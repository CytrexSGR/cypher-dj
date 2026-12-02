"""One-time import of korrekturen.jsonl into the overlay (djk/inhalt/import_korrekturen.py). Temp folders only: no real store."""
import json

from inhalt import import_korrekturen as I
from inhalt import access as Z

SHA_A = "a1" * 32
SHA_B = "b2" * 32


def material(bestand, sha, zeilen, eins=0):
    mo = bestand / (sha[:16] if sha else "c3" * 8)
    mo.mkdir(parents=True)
    quelle = {"datei": "original.wav", "sr": 44100, "kanaele": 2, "dauer_s": 16.5}
    if sha:
        quelle["sha256"] = sha
    (mo / "material.json").write_text(json.dumps({
        "tempo_karte_quelle": [[0.5 + i * 0.5, i] for i in range(32)], "raster": {"erste_eins_quell_beat": eins}, "quelle": quelle}))
    (mo / "korrekturen.jsonl").write_text("".join(json.dumps(z) + "\n" for z in zeilen))
    return mo


def zeile(art="raster", ab=None, bis=None, versatz=None, von="andreas", **k):
    z = {"zeit": "2026-09-24T21:14:03", "von": von, "art": art, "fassung": "120000_r1", "ab_quell_beat": ab, "bis_quell_beat": bis,
         "versatz_ms": versatz, "nr": None, "text": ""}
    z.update(k)
    return z


def aufbau(tmp_path):
    b = tmp_path / "bestand"
    b.mkdir()
    material(b, SHA_A, [zeile(ab=4.0, bis=8.0, versatz=10.0), zeile("eins", ab=9.0, bis=17.0),
                        zeile("hotcue", ab=3.0, nr=1), zeile("urteil", text="gut")])
    material(b, SHA_B, [zeile(ab=0.0, bis=4.0, versatz=-20.0, von="werkstatt")])
    material(b, None, [zeile(ab=0.0, bis=4.0, versatz=5.0)])
    return b, tmp_path / "inhalt"


def test_import_mappt_raster_eins_und_zaehlt(tmp_path):
    b, w = aufbau(tmp_path)
    r = I.importiere_bestand(b, w)
    assert r == {"materialien": 3, "importiert": 3, "uebersprungen": 2, "ohne_sha": 1, "fehler": 0, "trocken": False}
    beats = Z.lies(SHA_A, "beats", "korrektur", wurzel=w)["stuecke"]
    assert [p["grad"] for p in beats] == ["justiert", "justiert"] and beats[0]["von"] == "andreas" and beats[0]["achse"] == "s"
    # raster piece: beats 4..7, 10 ms late in a 120 bpm version on a 120 bpm source: +0.010 s
    assert [e["s"] for e in beats[0]["eintraege"]] == [2.51, 3.01, 3.51, 4.01]
    # eins piece: declared beat 9 (9 % 4 = 1) -> flags on every beat with q % 4 == 1 over the whole track, as the workshop applies it
    # (beat 5 sits at 3.01 s because the raster line before it moved beats 4..7)
    eins = beats[1]["eintraege"]
    assert len(eins) == 32 and [e["s"] for e in eins if e["eins"]] == [1.0, 3.01, 5.0, 7.0, 9.0, 11.0, 13.0, 15.0]
    takte = Z.lies(SHA_A, "takte", "korrektur", wurzel=w)["stuecke"][0]["eintraege"]
    assert [e["viertel"] for e in takte] == [1.0, 5.0, 9.0, 13.0, 17.0, 21.0, 25.0, 29.0] and takte[0]["zaehler"] == 4
    assert Z.lies(SHA_B, "beats", "korrektur", wurzel=w)["stuecke"][0]["von"] == "werkstatt"
    m = Z.lies(SHA_A, "beats", wurzel=w)   # no detected layer: the overlay alone is the merged answer
    assert m["grad"] == "justiert" and m["korrigiert"] == 2


def test_zweiter_lauf_importiert_nur_neue_zeilen(tmp_path):
    b, w = aufbau(tmp_path)
    I.importiere_bestand(b, w)
    r2 = I.importiere_bestand(b, w)
    assert (r2["importiert"], r2["uebersprungen"], r2["fehler"]) == (0, 0, 0)
    assert json.loads((w / ".import_korrekturen.json").read_text()) == {SHA_A[:16]: 4, SHA_B[:16]: 1}
    with open(b / SHA_B[:16] / "korrekturen.jsonl", "a") as f:
        f.write(json.dumps(zeile(ab=8.0, bis=12.0, versatz=3.0)) + "\n")
    r3 = I.importiere_bestand(b, w)
    assert (r3["importiert"], r3["uebersprungen"]) == (1, 0)
    assert len(Z.lies(SHA_B, "beats", "korrektur", wurzel=w)["stuecke"]) == 2


def test_trocken_schreibt_nichts(tmp_path):
    b, w = aufbau(tmp_path)
    r = I.importiere_bestand(b, w, trocken=True)
    assert r["importiert"] == 3 and r["trocken"] is True
    assert not w.exists()


def test_cli_gibt_eine_json_zeile(tmp_path, capsys):
    b, w = aufbau(tmp_path)
    assert I.main(["--bestand", str(b), "--inhalt", str(w), "--trocken"]) == 0
    out = capsys.readouterr().out.strip().splitlines()
    assert len(out) == 1 and json.loads(out[0])["materialien"] == 3
