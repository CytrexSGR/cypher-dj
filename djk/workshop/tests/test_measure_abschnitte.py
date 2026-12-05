"""The measurement of the section thresholds: the pure parts (selection, level test) and the refusal to write into the stores."""
import os

import pytest

from werkstatt import measure_abschnitte as me


def _ids(n=100):
    return [f"{i:016x}" for i in range(n)]


def test_auswahl_nimmt_jedes_step_te_und_dreissig():
    ids = _ids()
    gebrochen = {i: (k % 3 == 0) for k, i in enumerate(ids)}    # many broken beat tracks, nothing to replace
    picks = me.auswahl(ids, gebrochen)
    assert picks == [ids[k * 3] for k in range(30)]             # step = 100 // 30 = 3
    assert len(picks) == 30


def test_auswahl_ersetzt_vierviertel_picks_durch_gebrochene():
    ids = _ids()
    picks0 = [ids[k * 3] for k in range(30)]
    gebrochen = {i: False for i in ids}
    for i in (ids[1], ids[4], ids[98]):                         # non picks, in sorted order 1, 4, 98
        gebrochen[i] = True
    gebrochen[picks0[5]] = True                                 # one broken beat pick already there: two more are needed
    picks = me.auswahl(ids, gebrochen)
    assert len(picks) == 30
    assert sum(gebrochen[i] for i in picks) == 3
    assert ids[1] in picks and ids[4] in picks and ids[98] not in picks
    assert picks0[29] not in picks and picks0[28] not in picks  # the last four to the floor picks went first
    assert picks0[5] in picks


def test_auswahl_ohne_genug_gebrochene_nimmt_was_da_ist():
    ids = _ids()
    gebrochen = {i: False for i in ids}
    gebrochen[ids[1]] = True
    picks = me.auswahl(ids, gebrochen)
    assert ids[1] in picks and len(picks) == 30
    assert sum(gebrochen[i] for i in picks) == 1


def test_haelften_gerade_ist_abstimmung_ungerade_bericht_und_beide_haben_gebrochene():
    ids = _ids(30)
    gebrochen = {i: k in (0, 2, 4) for k, i in enumerate(ids)}  # all broken beat tracks at even positions
    abstimmen, bericht = me.haelften(ids, gebrochen)
    assert len(abstimmen) == 15 and len(bericht) == 15
    assert sorted(abstimmen + bericht) == ids
    assert any(gebrochen[i] for i in abstimmen) and any(gebrochen[i] for i in bericht)


def test_pegelprobe_in_den_break_besteht_bei_12_nicht_bei_11_9():
    voll = [0.0] * 8
    assert me.pegelprobe(voll + [-12.0] * 8, [(8, "break")]) == [True]
    assert me.pegelprobe(voll + [-11.9] * 8, [(8, "break")]) == [False]


def test_pegelprobe_in_den_drop_umgekehrte_richtung():
    leise = [-30.0] * 8
    assert me.pegelprobe(leise + [-18.0] * 8, [(8, "drop")]) == [True]
    assert me.pegelprobe(leise + [-18.1] * 8, [(8, "drop")]) == [False]
    assert me.pegelprobe(leise + [-48.0] * 8, [(8, "drop")]) == [False]     # a fall is not a rise


def test_pegelprobe_nimmt_hoechstens_vier_takte_je_seite_und_mindestens_einen():
    kick = [-100.0] * 10 + [0.0] * 4 + [-12.0] * 4 + [-100.0] * 10
    assert me.pegelprobe(kick, [(14, "break")]) == [True]      # only the 4 bars on each side count
    kurz = [0.0, -12.0, -12.0]
    assert me.pegelprobe(kurz, [(1, "break")]) == [True]        # one bar before, two after
    assert me.pegelprobe(kurz, [(1, "break"), (2, "drop")]) == [True, False]


def test_pegelprobe_stille_takte_zaehlen_als_boden():
    assert me.pegelprobe([0.0] * 4 + [None] * 4, [(4, "break")]) == [True]


def test_pegelprobe_mit_eigener_schwelle_fuer_die_lautheit():
    laut = [-9.0] * 4 + [-12.0] * 4
    assert me.pegelprobe(laut, [(4, "break")], me.PEGEL_LUFS_DB) == [True]
    assert me.pegelprobe(laut, [(4, "break")]) == [False]               # the default is the 12 dB of the kick band
    assert me.pegelprobe([-12.0] * 4 + [-9.1] * 4, [(4, "drop")], me.PEGEL_LUFS_DB) == [False]


def _karte(mid="abc", n=40, duenn=((16, 24),), kick_aus=(), lufs_duenn=-20.0):
    """A made-up cache: bar loudness and bass share thin where `duenn` says, kick_db falling where `kick_aus` says."""
    takte = [{"nr": i, "start_s": 2.0 * i, "ende_s": 2.0 * i + 2.0, "lufs": -9.0, "bassanteil": 0.9, "kicks": 4} for i in range(n)]
    for a, e in duenn:
        for t in takte[a:e]:
            t["lufs"], t["bassanteil"] = lufs_duenn, 0.1
    kick = [-5.0] * n
    for a, e in kick_aus:
        kick[a:e] = [-40.0] * (e - a)
    return {"material_id": mid, "takte": takte, "kick_db": kick, "rechenzeit_s": 1.0, "spitze_nach_rechnen_mb": 100.0,
            "spitze_nach_laden_mb": 50.0, "audio_s": 80.0}


def test_auswerten_grenzen_in_break_und_drop_mit_beiden_proben():
    z = _karte(duenn=((16, 24),), kick_aus=((16, 24),))
    e = me.auswerten(z)
    assert e["teile"] == [[0, 16, "voll"], [16, 24, "break"], [24, 40, "drop"]]
    assert e["grenzen"] == [{"takt": 16, "art": "break", "kick": True, "lufs": True}, {"takt": 24, "art": "drop", "kick": True, "lufs": True}]
    z = _karte(duenn=((16, 24),), kick_aus=(), lufs_duenn=-11.0)       # the kick band does not fall, the loudness falls by 2 dB only
    assert [(g["kick"], g["lufs"]) for g in me.auswerten(z)["grenzen"]] == [(False, False), (False, False)]


def test_tabelle_zaehlt_tracks_abschnitte_ohne_voll_und_zeitanteile():
    zs = [_karte("a", duenn=((16, 24),), kick_aus=((16, 24),)), _karte("b", duenn=()), _karte("c", duenn=((0, 4), (36, 40)))]
    t = me.tabelle(zs)
    assert t["mit_break"] == {"tracks": 1, "anteil": 0.333} and t["mit_drop"]["tracks"] == 1
    assert t["mit_intro"]["tracks"] == 1 and t["mit_outro"]["tracks"] == 1
    assert t["abschnitte_ohne_voll"] == {"median": 2, "min": 0, "max": 2}
    assert t["zeitanteil"]["break"] == round(8 / 120, 3) and t["zeitanteil"]["intro"] == round(4 / 120, 3)
    assert sum(t["zeitanteil"].values()) == pytest.approx(1.0, abs=0.01)
    assert t["in_break"] == {"grenzen": 1, "kick": 1, "lufs": 1, "kick_anteil": 1.0, "lufs_anteil": 1.0}
    assert me.je_track(zs[0]) == "a  40 bars  voll(0-16) break(16-24) drop(24-40)"
    assert "| tracks with at least one break | 1 of 3 (0.333) |" in me.markdown({"abstimmen": t, "bericht": t, "alle": t})


def test_main_verweigert_aus_in_bestand_ablage_und_inhalt(tmp_path, monkeypatch):
    bestand = tmp_path / "bestand"
    ablage = tmp_path / "ablage"
    inhalt = os.environ["CYPHERDJ_INHALT"]
    bestand.mkdir()
    ablage.mkdir()
    monkeypatch.setenv("CYPHERDJ_BESTAND", str(bestand))
    monkeypatch.setenv("CYPHERDJ_ANALYSE", str(ablage))
    for aus in (bestand / "x", ablage, inhalt + "/y"):
        assert me.main(["cache", "--aus", str(aus)]) == 2
    assert not (bestand / "x").exists()
