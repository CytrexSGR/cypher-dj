"""Content contract (slice 1, task 1; spec docs/superpowers/specs/2026-12-02-content-model-ara-design.md C3 to C5): the checks, the overlay merge
and the time helpers of djk/inhalt agree with the golden files of djk/contract/cases/inhalt/ (the same files ui/tests/inhalt_envelope.test.mjs
reads) and with djk/contract/inhalt.schema.json, so the TypeScript hand checks, the Python hand checks and the schema cannot drift."""
import copy
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from inhalt import envelope as U
from inhalt import time as Z

DJK = Path(__file__).resolve().parents[2]
CASES = DJK / "contract" / "cases" / "inhalt"
SCHEMA = json.loads((DJK / "contract" / "inhalt.schema.json").read_text(encoding="utf-8"))
FORM_SCHEMA = {"umschlag": "umschlag", "korrektur": "korrektur", "quelle": "quelle", "verschmolzen": "verschmolzen"}
PRUEFER = {"umschlag": U.pruefe_umschlag, "korrektur": U.pruefe_korrektur, "quelle": U.pruefe_quelle, "verschmolzen": U.pruefe_verschmolzen}
FORM_VON = {"cypherdj-inhalt/1": "umschlag", "cypherdj-inhalt-korrektur/1": "korrektur", "cypherdj-quelle/1": "quelle"}


def dateien(ordner):
    return sorted((CASES / ordner).glob("*.json"))


def lies(p):
    return json.loads(p.read_text(encoding="utf-8"))


def schema_fehler(form, x):
    v = Draft202012Validator({"$ref": "#/$defs/" + FORM_SCHEMA[form], "$defs": SCHEMA["$defs"]})
    return [e.message for e in v.iter_errors(x)]


def test_schema_is_valid_draft_2020_12():
    Draft202012Validator.check_schema(SCHEMA)


def test_constants():
    assert U.FORMAT == "cypherdj-inhalt/1"
    assert U.KORREKTUR_FORMAT == "cypherdj-inhalt-korrektur/1"
    assert len(U.ARTEN) == 12
    assert sorted(U.ARA_ARTEN) == ["akkorde", "noten", "stimmung", "takte", "tempo", "tonarten"]
    assert sorted(U.EINZELWERT_ARTEN) == ["groove", "kurve", "lautheit", "stimmung"]
    assert sorted(U.VIERTEL_ARTEN) == ["abschnitte", "akkorde", "takte", "tonarten"]
    assert list(U.GRADE) == ["initial", "erkannt", "justiert", "bestaetigt"]


def test_gueltig_hand_and_schema():
    namen = [p.name for p in dateien("gueltig")]
    for a in U.ARTEN:
        assert f"umschlag_{a}.json" in namen
    for p in dateien("gueltig"):
        x = lies(p)
        form = FORM_VON[x["format"]]
        assert PRUEFER[form](x) is None, p.name
        assert schema_fehler(form, x) == [], p.name


def test_ungueltig_hand_text_and_schema():
    ps = dateien("ungueltig")
    assert len(ps) >= 30
    grunde = set()
    for p in ps:
        x = lies(p)
        grund, form, nur_text = x.pop("_grund"), x.pop("_form"), x.pop("_nur_text", False)
        grunde.add(grund)
        f = PRUEFER[form](x)
        assert isinstance(f, str) and f.startswith(grund + ": "), f"{p.name}: {f}"
        if not nur_text:
            assert schema_fehler(form, x) != [], f"{p.name}: the schema accepts it"
    for g in ("ara_flag", "tempo_zu_kurz", "reihenfolge", "grad_erkannt", "art_unbekannt", "quelle_sha", "kurve_laenge", "bereich_einzelwert", "achse", "stueck_ausserhalb", "abgeleitet_von", "geerbt_gespeichert"):
        assert g in grunde, g


def test_merge_golden():
    ps = dateien("merge")
    assert len(ps) >= 6
    for p in ps:
        f = lies(p)
        vorher = copy.deepcopy(f)
        r = U.verschmelze(f["erkannt"], f["korrektur"])
        assert r == f["erwartet"], p.name
        assert f == vorher, f"{p.name}: input changed"
        assert U.pruefe_verschmolzen(r) is None, p.name
        assert schema_fehler("verschmolzen", r) == [], p.name


def test_verschmolzen_geerbt_golden():
    ps = dateien("verschmolzen")
    assert len(ps) >= 1
    for p in ps:
        x = lies(p)
        assert U.pruefe_verschmolzen(x) is None, p.name
        assert schema_fehler("verschmolzen", x) == [], p.name
        assert U.pruefe_umschlag(x).startswith("geerbt_gespeichert: "), p.name
        assert U.pruefe_verschmolzen({**x, "geerbt": "abc"}).startswith("geerbt: "), p.name
        assert schema_fehler("verschmolzen", {**x, "geerbt": "abc"}) != [], p.name


def test_quelle_abgeleitet_von():
    q = lies(CASES / "gueltig" / "quelle_abgeleitet_stem.json")
    assert U.pruefe_quelle(q) is None
    sha = q["abgeleitet_von"]["sha"]
    for av in ({"sha": sha, "art": "freeze"}, {**q["abgeleitet_von"], "extra": 1}, {**q["abgeleitet_von"], "name": ""}, "x"):
        assert U.pruefe_quelle({**q, "abgeleitet_von": av}).startswith("abgeleitet_von: "), av
        assert schema_fehler("quelle", {**q, "abgeleitet_von": av}) != [], av


def test_merge_nothing_known_and_mismatch():
    assert U.verschmelze(None, None) is None
    assert U.verschmelze(None, lies(CASES / "gueltig" / "korrektur_leer.json")) is None
    u = lies(CASES / "gueltig" / "umschlag_beats.json")
    k = lies(CASES / "gueltig" / "korrektur_beats.json")
    with pytest.raises(ValueError, match="sha"):
        U.verschmelze(u, {**k, "quelle_sha": "b" * 64})
    with pytest.raises(ValueError, match="art"):
        U.verschmelze(u, lies(CASES / "gueltig" / "korrektur_tonarten.json"))


def test_lowest_grade_and_axis():
    assert U.niedrigster_grad(["bestaetigt", "justiert"]) == "justiert"
    assert U.niedrigster_grad(["erkannt", "initial", "bestaetigt"]) == "initial"
    with pytest.raises(ValueError):
        U.niedrigster_grad([])
    for a in U.ARTEN:
        assert U.achse_von(a) == (None if a in U.EINZELWERT_ARTEN else "s"), a


def test_pruefe_stueck():
    k = lies(CASES / "gueltig" / "korrektur_beats.json")
    assert U.pruefe_stueck("beats", k["stuecke"][0]) is None
    assert U.pruefe_stueck("stimmung", k["stuecke"][0]).startswith("bereich_einzelwert: ")
    assert U.pruefe_stueck("beats", 5).startswith("form: ")


def test_zeit_golden():
    ps = dateien("zeit")
    assert len(ps) >= 3
    for p in ps:
        f = lies(p)
        for q, s in f["paare"]:
            assert abs(Z.viertel_zu_sekunde(f["tempo"], q) - s) <= 1e-9, (p.name, q)
            assert abs(Z.sekunde_zu_viertel(f["tempo"], s) - q) <= 1e-9, (p.name, s)
    with pytest.raises(ValueError):
        Z.viertel_zu_sekunde([{"s": 0, "viertel": 0}], 1)


def test_viertel_neu_berechnen_golden():
    ps = dateien("viertel")
    assert len(ps) >= 3
    for p in ps:
        f = lies(p)
        vorher = copy.deepcopy(f)
        assert Z.viertel_neu_berechnen(f["art"], f["eintraege"], f["tempo"]) == f["erwartet"], p.name
        assert f == vorher, f"{p.name}: input changed"


def test_konf_is_optional_on_akkorde_and_tonarten_and_nullable():
    for art in ("akkorde", "tonarten"):
        basis = {"grundton": 0, "intervalle": [255, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0], "name": "C", "s": 0.0, "viertel": 0.0}
        if art == "akkorde":
            basis["bass"] = 0
        for extra in ({}, {"konf": 0.2}, {"konf": -0.3}, {"konf": None}):
            u = {"format": U.FORMAT, "art": art, "quelle_sha": "9" * 64, "ara": True, "erzeuger": {"name": "t", "version": "1"}, "grad": "erkannt",
                 "erzeugt": "2026-12-02T08:00:00Z", "eintraege": [{**basis, **extra}]}
            assert U.pruefe_umschlag(u) is None, (art, extra)
            assert schema_fehler("umschlag", u) == [], (art, extra)
        u["eintraege"][0]["konf"] = "x"
        assert U.pruefe_umschlag(u).startswith("eintrag: ") and schema_fehler("umschlag", u) != []
    # other kinds stay strict
    assert U.pruefe_umschlag({"format": U.FORMAT, "art": "tempo", "quelle_sha": "9" * 64, "ara": True, "erzeuger": {"name": "t", "version": "1"},
                              "grad": "erkannt", "erzeugt": "2026-12-02T08:00:00Z", "eintraege": [{"s": 0.0, "viertel": 0.0, "konf": 1.0}]}) is not None
