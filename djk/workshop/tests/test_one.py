import pytest
import numpy as np
from werkstatt.map import karte_aus_schlaegen
from werkstatt.one import eins_beat_this, eins_tiefband

SR = 22050


def kicks(betont, gleich=False, bpm=120.0, n=64, t0=0.5):
    per = 60.0 / bpm
    x = np.zeros(int((t0 + (n + 1) * per) * SR))
    tk = np.arange(int(0.2 * SR)) / SR
    kick = np.sin(2 * np.pi * 60 * tk) * np.exp(-tk / 0.05)
    for i in range(n):
        a = int((t0 + i * per) * SR)
        x[a:a + len(kick)] += (2.0 if (i % 4 == betont and not gleich) else 1.0) * kick
    return x, t0 + np.arange(n) * per


def test_downbeats_auf_lage_1():
    t = 0.5 + np.arange(64) * 0.5
    eins, zaehl = eins_beat_this(t[1::4], karte_aus_schlaegen(t))
    assert eins == 1 and zaehl == [0, 16, 0, 0]


def test_downbeats_ausserhalb_der_karte_zaehlen_nicht():
    t = 0.5 + np.arange(64) * 0.5
    eins, zaehl = eins_beat_this(np.array([0.1, 100.0]), karte_aus_schlaegen(t))
    assert eins is None and zaehl == [0, 0, 0, 0]


def test_tiefband_findet_betonte_lage():
    x, t = kicks(2)
    eins, vorsprung, energie = eins_tiefband(x, SR, karte_aus_schlaegen(t))
    assert eins == 2 and vorsprung > 0.5


def test_tiefband_ohne_betonung_ohne_vorsprung():
    x, t = kicks(2, gleich=True)
    eins, vorsprung, energie = eins_tiefband(x, SR, karte_aus_schlaegen(t))
    assert vorsprung < 0.05


def test_tiefband_ueberhoert_den_clap():
    """Clap (Rauschen, doppelt so laut wie der Kick) auf 2 und 4: die Eins bleibt beim betonten Kick."""
    x, t = kicks(0)
    rng = np.random.default_rng(3)
    clap = rng.standard_normal(int(0.08 * SR)) * np.exp(-np.arange(int(0.08 * SR)) / SR / 0.02)
    for i in range(1, 64, 2):
        a = int(t[i] * SR)
        x[a:a + len(clap)] += 2.0 * clap
    eins, vorsprung, energie = eins_tiefband(x, SR, karte_aus_schlaegen(t))
    assert eins == 0


# --- Eins-Entscheidung per Stimmen (2026-12-02, ~/messungen/2026-12-02-downbeat) ----------------------------------
import json
from pathlib import Path
from werkstatt.one import (MEHRHEIT_SCHWELLE, SICHER_ABSTAND, beat_ab_anfang, eins_anteil, entscheide_eins,
                            erster_kick, erstes_signal, kick_wiedereinsaetze)

BEKANNTE = json.loads((Path(__file__).parent / "data" / "eins_bekannte.json").read_text())["faelle"]
FALL = {f["mid"][:4]: f for f in BEKANNTE}
NEIN = {"anwendbar": False, "beat": None, "lage": None}


def zeuge(lage):
    return NEIN if lage is None else {"anwendbar": True, "beat": lage, "lage": lage}


def _entscheide(f, kick=True, anfang=None, einsatz=None):
    """Bekannter Fall: Zaehlung und Kick aus den Daten; anfang/einsatz als Lage (None = nicht anwendbar)."""
    z = f["zaehlung"]
    return entscheide_eins(int(np.argmax(z)), z, zeuge(f["kick_lage"]) if kick else NEIN, zeuge(anfang), zeuge(einsatz))


def test_anteil():
    assert eins_anteil([0, 109, 0, 156]) == pytest.approx(156 / 265)
    assert eins_anteil([0, 0, 0, 0]) == 0.0
    assert MEHRHEIT_SCHWELLE == 0.85 and SICHER_ABSTAND == 1.5


@pytest.mark.parametrize("mid,wahr", [("580d", 1), ("929d", 0), ("bfdd", 0), ("1fc7", 0)])
def test_bekannte_halbtakt_fehler_drei_zeugen_sind_sicher(mid, wahr):
    """FEHLERFALL: alter Weg (argmax der Stimmen) liegt bei allen vier um 2 daneben. Am echten Audio sagen Anfang,
    Wiedereinsatz und erster Kick bei allen vier die Wahrheit (Pruefstand 2026-12-02): Eins richtig und sicher."""
    f = FALL[mid]
    assert int(np.argmax(f["zaehlung"])) != wahr                      # alt: falsch
    e = _entscheide(f, anfang=wahr, einsatz=wahr)
    assert e["eins"] == wahr and e["quelle"] == "einsatz" and e["unsicher"] is False and e["abstand"] >= SICHER_ABSTAND


@pytest.mark.parametrize("mid,wahr", [("580d", 1), ("929d", 0), ("bfdd", 0), ("1fc7", 0)])
def test_bekannte_halbtakt_fehler_kick_allein_richtig_aber_unsicher(mid, wahr):
    """Nur der Kick gegen eine schwache Mehrheit (1 gegen 1/2): die Eins folgt dem Kick, aber unsicher."""
    e = _entscheide(FALL[mid])
    assert e["eins"] == wahr and e["quelle"] == "kick" and e["unsicher"] is True


@pytest.mark.parametrize("mid", ["6b09", "9b44"])
def test_negativkontrolle_klare_mehrheit_bleibt(mid):
    """NEGATIV-KONTROLLE: 6b09 (0,97) und 9b44 (0,91) hatten schon die richtige Eins; Kick und Anfang einig."""
    f = FALL[mid]
    e = _entscheide(f, anfang=f["wahrheit"])
    assert e["eins"] == f["wahrheit"] and e["quelle"] == "mehrheit" and e["unsicher"] is False


def test_treffer_an_den_sechs_bekannten():
    bekannt = [f for f in BEKANNTE if f["wahrheit"] is not None]
    assert len(bekannt) == 6
    assert sum(_entscheide(f)["eins"] == f["wahrheit"] for f in bekannt) == 6
    assert sum(int(np.argmax(f["zaehlung"])) == f["wahrheit"] for f in bekannt) == 2     # alt: 2 von 6


def test_gegenbeispiel_d976_klare_mehrheit_gegen_kick_ist_gleichstand_und_unsicher():
    """d976 Perc - Antifunk: beat_this 0,978 auf Lage 1, Kick ab Beat 4 = Lage 0. Eine Stimme gegen eine: unsicher."""
    e = _entscheide(FALL["d976"])
    assert e["unsicher"] is True and e["abstand"] == 0.0 and e["eins"] in (0, 1)


def test_klare_mehrheit_allein_ist_nicht_sicher():
    """beat_this allein (Anteil 0,98) ist eine Stimme, kein zweiter Zeuge: Eins bleibt, aber unsicher."""
    e = entscheide_eins(1, [1, 120, 0, 2], NEIN, NEIN, NEIN)
    assert e["eins"] == 1 and e["quelle"] == "mehrheit" and e["unsicher"] is True


def test_zwei_zeugen_gegen_klare_mehrheit_gewinnen_unsicher():
    e = entscheide_eins(2, [2, 0, 98, 0], zeuge(0), zeuge(0), NEIN)
    assert e["eins"] == 0 and e["unsicher"] is True and e["stimmen"] == [2.0, 0.0, 1.0, 0.0]


def test_gleichstand_einsatz_vor_anfang_vor_kick():
    e = entscheide_eins(None, [0, 0, 0, 0], zeuge(3), zeuge(1), zeuge(2))
    assert e["eins"] == 2 and e["quelle"] == "einsatz" and e["unsicher"] is True


def test_ohne_jede_stimme_null_und_unsicher():
    e = entscheide_eins(None, [0, 0, 0, 0], NEIN, NEIN, NEIN)
    assert e["eins"] == 0 and e["unsicher"] is True and e["quelle"] == "keine"
    e = entscheide_eins(None, [0, 0, 0, 0], zeuge(3))
    assert e["eins"] == 3 and e["unsicher"] is True and e["quelle"] == "kick"


def test_alte_aufrufform_ohne_anfang_und_einsatz_geht():
    e = entscheide_eins(2, [2, 0, 98, 0], zeuge(2))
    assert e["eins"] == 2 and e["unsicher"] is False and e["anfang_lage"] is None and e["einsatz_lage"] is None


# --- erster Kick: Detektor an synthetischem Signal ------------------------------------------------------------------

def _loop(erster_kick_beat, bpm=120.0, n=64, t0=0.5, clap=True):
    """Kicks ab Beat `erster_kick_beat`, Clap auf jedem zweiten Beat ab Beat 1 (Halbtakt-symmetrisch)."""
    per = 60.0 / bpm
    x = np.zeros(int((t0 + (n + 1) * per) * SR))
    tk = np.arange(int(0.2 * SR)) / SR
    kick = np.sin(2 * np.pi * 60 * tk) * np.exp(-tk / 0.05)
    rng = np.random.default_rng(1)
    cl = rng.standard_normal(int(0.08 * SR)) * np.exp(-np.arange(int(0.08 * SR)) / SR / 0.02)
    for i in range(erster_kick_beat, n):
        a = int((t0 + i * per) * SR)
        x[a:a + len(kick)] += kick
    if clap:
        for i in range(1, n, 2):
            a = int((t0 + i * per) * SR)
            x[a:a + len(cl)] += 2.0 * cl
    return x, t0 + np.arange(n) * per


@pytest.mark.parametrize("beat", [0, 1, 2, 3, 6])
def test_erster_kick_wird_gefunden(beat):
    x, t = _loop(beat)
    k = erster_kick(x, SR, karte_aus_schlaegen(t))
    assert k["anwendbar"] is True and k["beat"] == beat and k["lage"] == beat % 4


def test_kick_karte_beginnt_spaet_nicht_anwendbar():
    """Karte erst bei 4,5 s (Intro): das Tor der Regel (<= 1 s) schliesst."""
    x, t = _loop(0, t0=4.5)
    k = erster_kick(x, SR, karte_aus_schlaegen(t))
    assert k["anwendbar"] is False and k["lage"] is None and "Karte" in k["grund"]


def test_kick_erst_nach_beat_16_nicht_anwendbar():
    x, t = _loop(20)
    k = erster_kick(x, SR, karte_aus_schlaegen(t))
    assert k["anwendbar"] is False and "16" in k["grund"]


def test_nur_clap_ohne_kick_nicht_anwendbar():
    x, t = _loop(1000)
    k = erster_kick(x, SR, karte_aus_schlaegen(t))
    assert k["anwendbar"] is False


def test_erster_kick_ohne_tore_zaehlt_ab_dateianfang():
    """Karte erst ab 4,5 s, Kick ab Beat 0 der Datei: ohne Tore liegt der Kick vor der Karte (negativer Beat)."""
    x, t = _loop(0, t0=4.5)
    karte = karte_aus_schlaegen(t[8:])                         # Karte beginnt 8 Beats nach dem ersten Kick
    k = erster_kick(x, SR, karte, tore=False)
    assert k["anwendbar"] is True and k["beat"] == -8 and k["lage"] == 0


def test_beat_ab_anfang_rechnet_vor_der_karte_mit_dem_mittleren_tempo():
    t = 10.0 + np.arange(200) * 0.5
    karte = karte_aus_schlaegen(t)
    assert float(beat_ab_anfang(karte, 0.0)) == pytest.approx(-20.0, abs=0.01)


# --- Anfang und Wiedereinsatz: Detektoren an synthetischem Signal ------------------------------------------------

@pytest.mark.parametrize("beat", [0, 1, 2, 3])
def test_erstes_signal_findet_den_hoerbaren_beginn(beat):
    """Stille bis Beat `beat`, dann Kick: anfang = Lage des ersten Kicks; der Clap kommt erst danach."""
    x, t = _loop(beat, clap=False)
    a = erstes_signal(x, SR, karte_aus_schlaegen(t))
    assert a["anwendbar"] is True and a["beat"] == beat and a["lage"] == beat


def test_erstes_signal_neben_dem_raster_hat_keine_meinung():
    """NEGATIV: ein leises Rauschen eine halbe Periode vor dem ersten Beat ist kein Takt-Anfang."""
    x, t = _loop(0, clap=False)
    a0 = int((t[0] - 0.25) * SR)
    x[a0:a0 + int(0.05 * SR)] += 0.5 * np.random.default_rng(4).standard_normal(int(0.05 * SR))
    a = erstes_signal(x, SR, karte_aus_schlaegen(t))
    assert a["anwendbar"] is False and "neben dem Raster" in a["grund"]


def _mit_pausen(einsaetze, bpm=120.0, n=96, t0=0.5, pause=8):
    """Kick auf jedem Beat, ausser je `pause` Beats vor jedem Einsatz-Beat; Clap auf jedem zweiten Beat durchgehend."""
    x, t = _loop(0, bpm=bpm, n=n, t0=t0, clap=True)
    per = 60.0 / bpm
    still = set()
    for e in einsaetze:
        still.update(range(e - pause, e))
    tk = np.arange(int(0.2 * SR)) / SR
    kick = np.sin(2 * np.pi * 60 * tk) * np.exp(-tk / 0.05)
    for i in sorted(still):
        a = int((t0 + i * per) * SR)
        x[a:a + len(kick)] -= kick
    return x, t


def test_wiedereinsatz_nach_breaks_stimmt_fuer_die_eins():
    x, t = _mit_pausen([32, 64])
    w = kick_wiedereinsaetze(x, SR, karte_aus_schlaegen(t))
    assert w["anwendbar"] is True and w["lage"] == 0 and w["beats"] == [32, 64] and w["anteil"] == 1.0


def test_wiedereinsatz_ohne_pause_hat_keine_meinung():
    """NEGATIV: durchgehende Kick, kein Break: kein Wiedereinsatz."""
    x, t = _loop(0)
    w = kick_wiedereinsaetze(x, SR, karte_aus_schlaegen(t))
    assert w["anwendbar"] is False
