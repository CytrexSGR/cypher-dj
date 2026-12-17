"""Tests für generate_osc.py und den Vergleich der erzeugten Dateien in check_osc.py."""
import json
import sys
from pathlib import Path

import pytest

HIER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import generate_osc as erzeuge_osc  # noqa: E402
import check_osc as pruefe_osc  # noqa: E402
import contract_text as vertragstext  # noqa: E402

OSC = HIER / "osc.json"


def test_erzeugte_dateien_sind_aktuell():
    assert pruefe_osc.pruefe(vertragstext.VERTRAG, OSC, True) == []


def test_veraltete_dateien_sind_rot(tmp_path):
    daten = json.loads(OSC.read_text(encoding="utf-8"))
    daten["adressen"][0]["felder"][1]["bereich"] = [1024, 65535]
    falsch = tmp_path / "osc.json"
    falsch.write_text(json.dumps(daten), encoding="utf-8")
    fehler = pruefe_osc.pruefe(vertragstext.VERTRAG, falsch, True)
    assert "osc_addresses.h ist nicht aktuell: python3 djk/contract/generate_osc.py" in fehler
    assert "osc_addresses.ts ist nicht aktuell: python3 djk/contract/generate_osc.py" in fehler


def test_schluesselwort_als_feldname_wird_abgelehnt():
    daten = json.loads(OSC.read_text(encoding="utf-8"))
    daten["adressen"][0]["felder"][0]["name"] = "delete"
    with pytest.raises(ValueError, match="taugt nicht als Bezeichner"):
        erzeuge_osc.erzeuge(daten)


def test_bezeichner_sind_eindeutig_und_vollstaendig():
    daten = json.loads(OSC.read_text(encoding="utf-8"))
    namen = [erzeuge_osc.bezeichner(e["adresse"]) for e in daten["adressen"]]
    # eindeutig: so viele verschiedene Bezeichner wie Adressen in osc.json (Zahl aus der Quelle, nicht fest)
    assert len(daten["adressen"]) > 0 and len(set(namen)) == len(namen) == len({e["adresse"] for e in daten["adressen"]})
    assert "k_loop_rec" in namen and "e_mitschnitt" in namen and "k_container_quelle" in namen and "e_container_quelle" in namen and "k_deck_hotcue_setzen" in namen and "q_stand" in namen
    assert not {"k_platz_kanal", "e_platz_kanal", "k_loop_laden", "e_loop"} & set(namen)


# Scheibe 3 (Resampling, E1 in Form des Plan-Reviews Q2): /erz/ev trägt nach den festen Feldern einen optionalen
# Schwanz aus Paaren (nr, wert). Der Vertrag beschreibt ihn einmal; neue Parameter sind neue Codes, kein neuer Typ.
def test_schwanz_von_erz_ev_steht_in_beiden_erzeugten_dateien():
    daten = json.loads(OSC.read_text(encoding="utf-8"))
    ev = next(e for e in daten["adressen"] if e["adresse"] == "/erz/ev")
    assert ev["typen"] == ",iiiiddf" and ev["schwanz"]["typen"] == "if"
    dateien = erzeuge_osc.erzeuge(daten)
    assert 'inline constexpr std::string_view erz_ev = "if";' in dateien["osc_addresses.h"]
    # the first nine codes, the regler range and the cc range stay as they were; 80..107 came with the drum rack (tests/test_erz_rack.py)
    assert "enum class ErzParameter : std::int32_t { begin = 0, end = 1, speed = 2, halbton = 3, cut = 4, attack = 5, release = 6, halten = 7, laenge_beats = 8, regler = 16, pan = 80, " in dateien["osc_addresses.h"]
    assert "nudge = 106, variante = 107, cc = 128 };" in dateien["osc_addresses.h"]
    assert "schwanz: 'if'" in dateien["osc_addresses.ts"]
    assert "export const ERZ_PARAMETER = { begin: 0, end: 1, speed: 2, halbton: 3, cut: 4, attack: 5, release: 6, halten: 7, laenge_beats: 8, regler: 16, pan: 80, " in dateien["osc_addresses.ts"]
    assert "nudge: 106, variante: 107, cc: 128 } as const;" in dateien["osc_addresses.ts"]


def test_schwanz_mit_falschem_typ_ist_rot(tmp_path):
    daten = json.loads(OSC.read_text(encoding="utf-8"))
    ev = next(e for e in daten["adressen"] if e["adresse"] == "/erz/ev")
    ev["schwanz"]["typen"] = "ix"
    falsch = tmp_path / "osc.json"
    falsch.write_text(json.dumps(daten), encoding="utf-8")
    fehler = pruefe_osc.pruefe(vertragstext.VERTRAG, falsch, False)
    assert "/erz/ev: ungültiger Schwanz ix" in fehler


# Live capture (plan 2026-12-16, block K): the click, the pad map with its triple tail and the pad event are in the contract
def test_live_einspielen_adressen_und_pad_schwanz_stehen_in_beiden_erzeugten_dateien():
    daten = json.loads(OSC.read_text(encoding="utf-8"))
    nach = {e["adresse"]: e for e in daten["adressen"]}
    assert nach["/k/live/klick"]["typen"] == ",hsidi" and nach["/k/live/klick"]["richtung"] == "an_kern"
    assert [f["name"] for f in nach["/k/live/klick"]["felder"]] == ["id", "quelle", "an", "ab_beat", "takte"]
    assert nach["/k/live/pads"]["typen"] == ",hsii" and nach["/k/live/pads"]["schwanz"]["typen"] == "iii"
    assert nach["/e/pad"]["typen"] == ",iiiiiihd" and nach["/e/pad"]["richtung"] == "vom_kern"
    assert [f["name"] for f in nach["/e/pad"]["felder"]] == ["quelle", "kanal", "ton", "vel", "spur", "ton_ziel", "sample", "beat"]
    dateien = erzeuge_osc.erzeuge(daten)
    assert 'inline constexpr std::string_view k_live_pads = "iii";' in dateien["osc_addresses.h"]
    assert "k_live_klick{" in dateien["osc_addresses.h"] and "e_pad{" in dateien["osc_addresses.h"]
    assert "'/k/live/pads': { typen: ',hsii', schwanz: 'iii'," in dateien["osc_addresses.ts"]
