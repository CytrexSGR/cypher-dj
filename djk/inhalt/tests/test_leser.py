"""The Python twin of the dominant key reader (djk/inhalt/leser.py): it agrees with the shared case file that the TypeScript twin
(djk/ui/inhalt/leser.ts) reads in djk/ui/tests/inhalt_leser.test.mjs."""
import json
from pathlib import Path

import pytest

from inhalt import leser as L

DJK = Path(__file__).resolve().parents[2]
FALL = json.loads((DJK / "contract" / "cases" / "inhalt" / "leser_tonart.json").read_text(encoding="utf-8"))
SHA = "ab" * 32


def umschlag(eintraege):
    return {"format": "cypherdj-inhalt/1", "art": "tonarten", "quelle_sha": SHA, "ara": False, "erzeuger": {"name": "t", "version": "1"},
            "grad": "erkannt", "erzeugt": "2026-12-02T07:00:00Z", "eintraege": eintraege}


@pytest.mark.parametrize("fall", FALL["camelot"], ids=lambda f: f["name"])
def test_camelot_von_stimmt_mit_der_fallliste(fall):
    assert L.camelot_von(fall["eintrag"]) == fall["erwartet"]


@pytest.mark.parametrize("fall", FALL["dominante"], ids=lambda f: f["name"])
def test_dominante_tonart_stimmt_mit_der_fallliste(fall):
    assert L.dominante_tonart(umschlag(fall["eintraege"]), fall["dauer_s"]) == fall["erwartet"]


def test_dominante_tonart_ohne_umschlag_ist_none():
    assert L.dominante_tonart(None, 100) is None


def test_fallliste_ist_nicht_leer():
    assert len(FALL["camelot"]) >= 8 and len(FALL["dominante"]) >= 6


AK = json.loads((DJK / "contract" / "cases" / "inhalt" / "leser_akkorde.json").read_text(encoding="utf-8"))


def _u(art):
    return {"art": art, "grad": "erkannt", "eintraege": AK[art]}


def test_akkord_schwelle_stimmt_mit_der_fallliste():
    assert L.AKKORD_KONF_SCHWELLE == AK["schwelle"]


@pytest.mark.parametrize("fall", AK["akkord_bei"], ids=lambda f: str(f["s"]))
def test_akkord_bei_stimmt_mit_der_fallliste(fall):
    r = L.akkord_bei(_u("akkorde"), fall["s"])
    w = fall["erwartet"]
    if w is None:
        assert r is None
    else:
        assert (r["eintrag"]["name"], r["index"], r["bis_s"], r["unsicher"]) == (w["name"], w["index"], w["bis_s"], w["unsicher"])


@pytest.mark.parametrize("fall", AK["tonart_bei"], ids=lambda f: str(f["s"]))
def test_tonart_bei_stimmt_mit_der_fallliste(fall):
    r = L.tonart_bei(_u("tonarten"), fall["s"])
    w = fall["erwartet"]
    assert (r["eintrag"]["name"], r["camelot"], r["index"]) == (w["name"], w["camelot"], w["index"])


def test_akkord_uebersicht_stimmt_mit_der_fallliste():
    r = L.akkord_uebersicht(_u("akkorde"), AK["dauer_s"])
    w = AK["uebersicht"]["erwartet"]
    assert r["anzahl"] == w["anzahl"] and r["abdeckung"] == pytest.approx(w["abdeckung"]) and r["unsicher"] == pytest.approx(w["unsicher"])


def test_akkord_leser_ohne_umschlag():
    assert L.akkord_bei(None, 1.0) is None and L.tonart_bei(None, 1.0) is None and L.akkord_uebersicht(None, 10.0) is None
