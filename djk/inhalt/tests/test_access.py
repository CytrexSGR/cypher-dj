"""The Python access layer (djk/inhalt/access.py): producer path, correction path, merged read through the store, the golden merge cases,
and one cross-language case against the TypeScript twin (skipped while djk/ui/inhalt/access.ts is absent)."""
import copy
import json
import os
import subprocess
from pathlib import Path

import pytest

from inhalt import storage as store
from inhalt import envelope as U
from inhalt import access as Z
from inhalt.storage import InhaltFehler

DJK = Path(__file__).resolve().parents[2]
CASES = DJK / "contract" / "cases" / "inhalt"
UI = DJK / "ui"
SHA = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"


def lies_json(p):
    return json.loads(p.read_text(encoding="utf-8"))


def beats(eintraege, **o):
    return Z.umschlag("beats", SHA, "test.erzeuger", "1", eintraege, **o)


def b(s, eins=False):
    return {"s": s, "eins": eins, "konf": 0.9}


def test_umschlag_baut_gueltigen_erkannt_und_initial():
    u = beats([b(0.5, True), b(1.0)])
    assert u["grad"] == "erkannt" and u["ara"] is False and U.pruefe_umschlag(u) is None
    leer = beats([])
    assert leer["grad"] == "initial" and U.pruefe_umschlag(leer) is None
    assert Z.umschlag("tempo", SHA, "x", "1", [{"s": 0, "viertel": 0}, {"s": 1, "viertel": 2}])["ara"] is True


def test_erzeugt_schreiben_dann_verschmolzen_lesen(tmp_path):
    assert Z.lies(SHA, "beats", wurzel=tmp_path) is None
    Z.schreibe_erkannt(beats([b(0.5, True), b(1.0)]), wurzel=tmp_path)
    m = Z.lies(SHA, "beats", wurzel=tmp_path)
    assert [e["s"] for e in m["eintraege"]] == [0.5, 1.0] and m["korrigiert"] == 0
    assert Z.lies(SHA, "beats", schicht="erkannt", wurzel=tmp_path)["grad"] == "erkannt"
    assert Z.lies(SHA, "beats", schicht="korrektur", wurzel=tmp_path) is None


def test_korrektur_ueberlebt_neuen_erzeugerlauf(tmp_path):
    Z.schreibe_erkannt(beats([b(0.5, True), b(1.0), b(3.0)]), wurzel=tmp_path)
    r = Z.schreibe_korrektur(SHA, "beats", [0.9, 1.5], [b(1.1, True)], "justiert", "andreas", wurzel=tmp_path)
    assert r == {"stuecke": 1}
    Z.schreibe_erkannt(beats([b(0.6), b(1.0), b(1.2), b(3.0)]), wurzel=tmp_path)   # a newer run with other entries
    m = Z.lies(SHA, "beats", wurzel=tmp_path)
    assert [e["s"] for e in m["eintraege"]] == [0.6, 1.1, 3.0]
    assert [e["grad"] for e in m["eintraege"]] == ["erkannt", "justiert", "erkannt"]
    assert m["grad"] == "erkannt" and m["korrigiert"] == 1
    assert U.pruefe_verschmolzen(m) is None


def test_bestaetigt_ersetzt_justiert_gleichen_bereichs(tmp_path):
    Z.schreibe_korrektur(SHA, "beats", [1.0, 2.0], [b(1.1)], "justiert", "a", wurzel=tmp_path)
    Z.schreibe_korrektur(SHA, "beats", [5.0, 6.0], [b(5.5)], "justiert", "a", wurzel=tmp_path)
    r = Z.schreibe_korrektur(SHA, "beats", [1.0, 2.0], [b(1.2)], "bestaetigt", "a", wurzel=tmp_path)
    assert r == {"stuecke": 2}
    k = Z.lies(SHA, "beats", schicht="korrektur", wurzel=tmp_path)
    assert [(s["bereich"], s["grad"]) for s in k["stuecke"]] == [([5.0, 6.0], "justiert"), ([1.0, 2.0], "bestaetigt")]   # replaced piece is newest
    m = Z.lies(SHA, "beats", wurzel=tmp_path)
    assert m["grad"] == "justiert" and [e["grad"] for e in m["eintraege"]] == ["bestaetigt", "justiert"]


def test_nimm_zurueck(tmp_path):
    assert Z.nimm_zurueck(SHA, "beats", [1.0, 2.0], wurzel=tmp_path) == {"stuecke": 0}
    Z.schreibe_korrektur(SHA, "beats", [1.0, 2.0], [b(1.1)], "justiert", "a", wurzel=tmp_path)
    Z.schreibe_korrektur(SHA, "beats", [5.0, 6.0], [b(5.5)], "justiert", "a", wurzel=tmp_path)
    assert Z.nimm_zurueck(SHA, "beats", [1.0, 2.0], wurzel=tmp_path) == {"stuecke": 1}
    assert Z.nimm_zurueck(SHA, "beats", [9.0, 10.0], wurzel=tmp_path) == {"stuecke": 1}
    assert Z.nimm_zurueck(SHA, "beats", [5.0, 6.0], wurzel=tmp_path) == {"stuecke": 0}
    assert Z.lies(SHA, "beats", schicht="korrektur", wurzel=tmp_path)["stuecke"] == []   # the empty overlay file stays
    assert Z.lies(SHA, "beats", wurzel=tmp_path) is None


def test_produzent_darf_keine_korrekturgrade(tmp_path):
    for grad in ("justiert", "bestaetigt"):
        u = beats([b(0.5, True)])
        u["grad"] = grad
        with pytest.raises(InhaltFehler) as e:
            Z.schreibe_erkannt(u, wurzel=tmp_path)
        assert e.value.code == "grad_erkannt"
    assert store.dateien(SHA, wurzel=tmp_path) == []


def test_ungueltige_korrektur_und_art(tmp_path):
    with pytest.raises(InhaltFehler) as e:
        Z.schreibe_korrektur(SHA, "beats", [1.0, 2.0], [b(3.0)], "justiert", "a", wurzel=tmp_path)
    assert e.value.code == "stueck_ausserhalb"
    with pytest.raises(InhaltFehler) as e:
        Z.schreibe_korrektur(SHA, "beats", [1.0, 2.0], [b(1.5)], "erkannt", "a", wurzel=tmp_path)
    assert e.value.code == "stueck_grad"
    with pytest.raises(InhaltFehler) as e:
        Z.lies(SHA, "nix", wurzel=tmp_path)
    assert e.value.code == "art_unbekannt"
    with pytest.raises(InhaltFehler) as e:
        Z.schreibe_korrektur("abc", "beats", [1.0, 2.0], [b(1.5)], "justiert", "a", wurzel=tmp_path)
    assert e.value.code == "sha_ungueltig"
    assert store.dateien(SHA, wurzel=tmp_path) == []


def test_defekte_datei_wird_gemeldet(tmp_path):
    o = store.ordner_von(SHA, wurzel=tmp_path)
    o.mkdir(parents=True)
    (o / "beats.json").write_text('{"format": "x"}')
    with pytest.raises(InhaltFehler) as e:
        Z.lies(SHA, "beats", wurzel=tmp_path)
    assert e.value.code == "inhalt_defekt"


def test_fehlt(tmp_path):
    assert Z.fehlt(SHA, ["beats", "tempo", "kurve"], wurzel=tmp_path) == ["beats", "tempo", "kurve"]
    Z.schreibe_erkannt(beats([b(0.5)]), wurzel=tmp_path)
    Z.schreibe_korrektur(SHA, "tempo", [0.0, 5.0], [{"s": 0.0, "viertel": 0.0}, {"s": 1.0, "viertel": 2.0}], "justiert", "a", wurzel=tmp_path)
    assert Z.fehlt(SHA, ["beats", "tempo", "kurve"], wurzel=tmp_path) == ["kurve"]
    assert Z.fehlt(SHA, Z.ERZEUGTE_ARTEN, wurzel=tmp_path) == [a for a in Z.ERZEUGTE_ARTEN if a not in ("beats", "tempo")]


def test_zusammenfassung(tmp_path):
    z = Z.zusammenfassung(SHA, wurzel=tmp_path)
    assert z == {"quelle_sha": SHA, "quelle": None, "arten": {}}
    store.quelle_merken(SHA, 1000, 44100, 2, "/x/a.wav", wurzel=tmp_path)
    Z.schreibe_erkannt(beats([b(0.5), b(1.0)]), wurzel=tmp_path)
    Z.schreibe_korrektur(SHA, "beats", [0.9, 1.5], [b(1.1)], "justiert", "a", wurzel=tmp_path)
    z = Z.zusammenfassung(SHA, wurzel=tmp_path)
    assert z["quelle"]["frames"] == 1000
    assert z["arten"] == {"beats": {"grad": "erkannt", "erzeuger": {"name": "test.erzeuger", "version": "1"}, "eintraege": 2, "korrigiert": 1}}


def test_viertel_werden_aus_verschmolzenem_tempo_neu_berechnet(tmp_path):
    tempo = [{"s": 0.0, "viertel": 0.0}, {"s": 10.0, "viertel": 20.0}]
    Z.schreibe_erkannt(Z.umschlag("tempo", SHA, "t", "1", tempo), wurzel=tmp_path)
    eintrag = lies_json(CASES / "gueltig" / "umschlag_tonarten.json")["eintraege"][0]
    eintrag = {**eintrag, "s": 5.0, "viertel": 999.0}
    Z.schreibe_korrektur(SHA, "tonarten", [0.0, 100.0], [eintrag], "justiert", "a", wurzel=tmp_path)
    m = Z.lies(SHA, "tonarten", wurzel=tmp_path)
    assert m["eintraege"][0]["viertel"] == pytest.approx(10.0)


def test_golden_merge_durch_den_speicher(tmp_path):
    n = 0
    for p in sorted((CASES / "merge").glob("*.json")):
        f = lies_json(p)
        basis = f["erkannt"] or f["korrektur"]
        if not basis:
            continue
        w = tmp_path / p.stem
        sha = basis["quelle_sha"]
        if f["erkannt"]:
            store.schreibe_datei(sha, f"{f['erkannt']['art']}.json", f["erkannt"], wurzel=w)
        if f["korrektur"]:
            store.schreibe_datei(sha, f"{f['korrektur']['art']}.korrektur.json", f["korrektur"], wurzel=w)
        r = Z.lies(sha, basis["art"], wurzel=w)
        assert r == f["erwartet"], p.name
        n += 1
    assert n >= 6


NODE_LIES = """
import { InhaltZugang } from './inhalt/access.ts';
const z = new InhaltZugang();
console.log(JSON.stringify(await z.lies(process.env.TEST_SHA, 'beats')));
"""


def test_python_schreibt_node_liest_dasselbe(tmp_path):
    Z.schreibe_erkannt(beats([b(0.5, True), b(1.0), b(3.0)]), wurzel=tmp_path)
    Z.schreibe_korrektur(SHA, "beats", [0.9, 1.5], [b(1.1, True)], "justiert", "andreas", wurzel=tmp_path)
    env = {**os.environ, "CYPHERDJ_INHALT": str(tmp_path), "TEST_SHA": SHA}
    env.pop("CYPHERDJ_INSTANZ", None)
    out = subprocess.run(["node", "--input-type=module", "-e", NODE_LIES], cwd=UI, env=env, capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    assert json.loads(out.stdout.strip().splitlines()[-1]) == Z.lies(SHA, "beats", wurzel=tmp_path)


# ---- derived sources (slice 2, C8): a stem links back to its mix and inherits what cannot differ -------------------------------------------
STEM = "12" + "0123456789abcdef" * 3 + "0123456789abcd"
ANDERE = "ef" + "0123456789abcdef" * 3 + "0123456789abcd"
ENKEL = "34" + "0123456789abcdef" * 3 + "0123456789abcd"


def stem_mit_eltern(w, eltern=SHA):
    store.quelle_merken(eltern, 100, 48000, 2, "/mix.wav", wurzel=w)
    store.quelle_merken(STEM, 100, 48000, 2, "/stem.wav", wurzel=w, abgeleitet_von={"sha": eltern, "art": "stem", "name": "drums"})


def sek(m):
    return [e["s"] for e in m["eintraege"]]


def test_stem_ohne_eigene_beats_liest_die_verschmolzenen_beats_des_mixes(tmp_path):
    Z.schreibe_erkannt(beats([b(0.0), b(0.5), b(1.0)]), wurzel=tmp_path)
    Z.schreibe_korrektur(SHA, "beats", [0.4, 0.6], [b(0.55)], "justiert", "andreas", wurzel=tmp_path)
    stem_mit_eltern(tmp_path)
    m = Z.lies(STEM, "beats", wurzel=tmp_path)
    assert m["quelle_sha"] == STEM and m["geerbt"] == SHA
    assert sek(m) == [0.0, 0.55, 1.0] and m["eintraege"][1]["grad"] == "justiert"
    assert U.pruefe_verschmolzen(m) is None
    assert "geerbt" not in Z.lies(SHA, "beats", wurzel=tmp_path)
    assert Z.lies(STEM, "beats", schicht="erkannt", wurzel=tmp_path) is None


def test_eigene_beats_des_stems_gewinnen(tmp_path):
    Z.schreibe_erkannt(beats([b(0.0), b(0.5), b(1.0)]), wurzel=tmp_path)
    stem_mit_eltern(tmp_path)
    Z.schreibe_erkannt(Z.umschlag("beats", STEM, "t", "1", [b(0.1), b(0.6)]), wurzel=tmp_path)
    m = Z.lies(STEM, "beats", wurzel=tmp_path)
    assert "geerbt" not in m and sek(m) == [0.1, 0.6]


def test_eigene_korrektur_des_stems_liegt_auf_den_geerbten_eintraegen(tmp_path):
    Z.schreibe_erkannt(beats([b(0.0), b(0.5), b(1.0)]), wurzel=tmp_path)
    stem_mit_eltern(tmp_path)
    Z.schreibe_korrektur(STEM, "beats", [0.4, 0.6], [b(0.45)], "bestaetigt", "andreas", wurzel=tmp_path)
    m = Z.lies(STEM, "beats", wurzel=tmp_path)
    assert sek(m) == [0.0, 0.45, 1.0] and m["geerbt"] == SHA and m["korrigiert"] == 1 and m["quelle_sha"] == STEM
    assert U.pruefe_verschmolzen(m) is None
    assert sek(Z.lies(SHA, "beats", wurzel=tmp_path)) == [0.0, 0.5, 1.0]


def test_geerbte_arten_und_viertel_folgen_dem_geerbten_tempo(tmp_path):
    ton = {"grundton": 0, "intervalle": [0, 2, 4, 5, 7, 9, 11, 0, 0, 0, 0, 0], "name": "C major"}
    Z.schreibe_erkannt(Z.umschlag("tempo", SHA, "t", "1", [{"s": 0.0, "viertel": 0.0}, {"s": 10.0, "viertel": 20.0}]), wurzel=tmp_path)
    Z.schreibe_erkannt(Z.umschlag("tonarten", SHA, "t", "1", [{**ton, "s": 2.0, "viertel": 4.0}]), wurzel=tmp_path)
    Z.schreibe_erkannt(Z.umschlag("stimmung", SHA, "t", "1", [{"a4_hz": 440, "cent": [0] * 12, "grundton": 0, "name": "A440"}]), wurzel=tmp_path)
    Z.schreibe_erkannt(Z.umschlag("takte", SHA, "t", "1", [{"zaehler": 4, "nenner": 4, "s": 0.0, "viertel": 0.0}]), wurzel=tmp_path)
    stem_mit_eltern(tmp_path)
    for art in ("tempo", "takte", "tonarten", "stimmung"):
        assert Z.lies(STEM, art, wurzel=tmp_path)["geerbt"] == SHA, art
    assert Z.lies(STEM, "tonarten", wurzel=tmp_path)["eintraege"][0]["viertel"] == 4.0


def test_noten_onsets_lautheit_kurve_werden_nie_geerbt(tmp_path):
    Z.schreibe_erkannt(Z.umschlag("onsets", SHA, "t", "1", [{"s": 1.0, "staerke": 0.5}]), wurzel=tmp_path)
    Z.schreibe_erkannt(Z.umschlag("lautheit", SHA, "t", "1", [{"lufs_integriert": -9.0, "true_peak_db": -1.0, "lufs_je_takt": []}]), wurzel=tmp_path)
    Z.schreibe_erkannt(Z.umschlag("kurve", SHA, "t", "1", [{"sr": 100, "hop": 1, "f0_ct": [1.0], "konf": [1.0]}]), wurzel=tmp_path)
    Z.schreibe_erkannt(Z.umschlag("noten", SHA, "t", "1", [{"frequenz_hz": 440.0, "ton": 69, "lautstaerke": 0.5, "start_s": 0.0, "anschlag_s": 0.0,
                                                           "noten_dauer_s": 1.0, "signal_dauer_s": 1.0}]), wurzel=tmp_path)
    stem_mit_eltern(tmp_path)
    for art in ("noten", "onsets", "lautheit", "kurve"):
        assert Z.lies(STEM, art, wurzel=tmp_path) is None, art
    assert Z.fehlt(STEM, ["onsets", "lautheit"], wurzel=tmp_path) == ["onsets", "lautheit"]


def test_verweis_auf_unbekannten_mix_liest_null_und_ketten_werden_nicht_gefolgt(tmp_path):
    stem_mit_eltern(tmp_path, ANDERE)
    assert Z.lies(STEM, "beats", wurzel=tmp_path) is None
    assert Z.zusammenfassung(STEM, wurzel=tmp_path)["arten"] == {}
    mitte = "ab" + "0123456789abcdef" * 3 + "0123456789abcd"
    Z.schreibe_erkannt(Z.umschlag("beats", ANDERE, "t", "1", [b(0.0), b(1.0)]), wurzel=tmp_path)
    store.quelle_merken(mitte, 1, 1, 1, "/m.wav", wurzel=tmp_path)
    q = store.lies_datei(mitte, "quelle.json", wurzel=tmp_path)
    store.schreibe_datei(mitte, "quelle.json", {**q, "abgeleitet_von": {"sha": ANDERE, "art": "stem"}}, wurzel=tmp_path)
    q = store.lies_datei(STEM, "quelle.json", wurzel=tmp_path)
    store.schreibe_datei(STEM, "quelle.json", {**q, "abgeleitet_von": {"sha": mitte, "art": "stem"}}, wurzel=tmp_path)
    assert Z.lies(STEM, "beats", wurzel=tmp_path) is None


def test_quelle_merken_kette_und_falscher_verweis_und_nachtragen(tmp_path):
    stem_mit_eltern(tmp_path)
    with pytest.raises(InhaltFehler) as e:
        store.quelle_merken(ENKEL, 1, 1, 1, "/e.wav", wurzel=tmp_path, abgeleitet_von={"sha": STEM, "art": "stem"})
    assert e.value.code == "abgeleitet_kette"
    assert store.lies_datei(ENKEL, "quelle.json", wurzel=tmp_path) is None
    for falsch in ({"sha": SHA, "art": "freeze"}, {"sha": "abc", "art": "stem"}, {"sha": ENKEL, "art": "stem"}, "x"):
        with pytest.raises(InhaltFehler) as e:
            store.quelle_merken(ENKEL, 1, 1, 1, "/e.wav", wurzel=tmp_path, abgeleitet_von=falsch)
        assert e.value.code == "abgeleitet_von", falsch
    store.quelle_merken(ENKEL, 1, 1, 1, "/erster.wav", wurzel=tmp_path)
    store.quelle_merken(ENKEL, 1, 1, 1, "/zweiter.wav", wurzel=tmp_path, abgeleitet_von={"sha": SHA, "art": "stem", "name": "bass"})
    q = store.lies_datei(ENKEL, "quelle.json", wurzel=tmp_path)
    assert q["erster_pfad"] == "/erster.wav" and q["abgeleitet_von"] == {"sha": SHA, "art": "stem", "name": "bass"}
    store.quelle_merken(ENKEL, 1, 1, 1, "/dritter.wav", wurzel=tmp_path, abgeleitet_von={"sha": ANDERE, "art": "stem"})
    assert store.lies_datei(ENKEL, "quelle.json", wurzel=tmp_path)["abgeleitet_von"]["sha"] == SHA


def test_erzeugerschreiben_mit_geerbt_wird_abgelehnt(tmp_path):
    with pytest.raises(InhaltFehler) as e:
        Z.schreibe_erkannt({**beats([b(0.0), b(1.0)]), "geerbt": ANDERE}, wurzel=tmp_path)
    assert e.value.code == "geerbt_gespeichert"


def test_fehlt_zaehlt_geerbtes_und_zusammenfassung_nennt_geerbt(tmp_path):
    Z.schreibe_erkannt(beats([b(0.0), b(1.0)]), wurzel=tmp_path)
    Z.schreibe_erkannt(Z.umschlag("tempo", SHA, "t", "1", [{"s": 0.0, "viertel": 0.0}, {"s": 10.0, "viertel": 20.0}]), wurzel=tmp_path)
    Z.schreibe_erkannt(Z.umschlag("onsets", SHA, "t", "1", [{"s": 1.0, "staerke": 0.5}]), wurzel=tmp_path)
    stem_mit_eltern(tmp_path)
    assert Z.fehlt(STEM, ["beats", "tempo", "onsets", "takte"], wurzel=tmp_path) == ["onsets", "takte"]
    s = Z.zusammenfassung(STEM, wurzel=tmp_path)
    assert sorted(s["arten"]) == ["beats", "tempo"]
    assert s["arten"]["beats"]["geerbt"] == SHA and s["arten"]["beats"]["eintraege"] == 2
    assert s["quelle"]["abgeleitet_von"]["sha"] == SHA
    assert "geerbt" not in Z.zusammenfassung(SHA, wurzel=tmp_path)["arten"]["beats"]


def test_python_schreibt_node_liest_das_geerbte_dasselbe(tmp_path):
    Z.schreibe_erkannt(beats([b(0.0), b(0.5), b(1.0)]), wurzel=tmp_path)
    stem_mit_eltern(tmp_path)
    Z.schreibe_korrektur(STEM, "beats", [0.4, 0.6], [b(0.45)], "bestaetigt", "andreas", wurzel=tmp_path)
    env = {**os.environ, "CYPHERDJ_INHALT": str(tmp_path), "TEST_SHA": STEM}
    env.pop("CYPHERDJ_INSTANZ", None)
    out = subprocess.run(["node", "--input-type=module", "-e", NODE_LIES], cwd=UI, env=env, capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    gelesen = json.loads(out.stdout.strip().splitlines()[-1])
    assert gelesen == Z.lies(STEM, "beats", wurzel=tmp_path) and gelesen["geerbt"] == SHA
