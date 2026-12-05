"""Sections of a track from the thin runs of its time map: six synthetic tracks through the real time map, plus pure naming rules."""
import numpy as np
import pytest
from scipy import signal

from werkstatt import abschnitte as ab
from werkstatt import zeitkarte as zk
from werkstatt.inhalt_paket import inhalt

zugang = inhalt.zugang if hasattr(inhalt, "zugang") else __import__("inhalt.access", fromlist=["x"])
umschlag_modul = __import__("inhalt.envelope", fromlist=["x"])

SR = zk.SR
BAR = 2.0                                   # 120 BPM, 4 beats of 0.5 s


def _kick(n_samples, beats, beat_offsets=None):
    """50 Hz sine burst, 120 ms exponential decay, peak 0.5, at the given beat positions (in beats from track start)."""
    y = np.zeros(n_samples)
    t = np.arange(int(0.45 * SR)) / SR
    k = 0.5 * np.exp(-t / 0.12) * np.sin(2 * np.pi * 50 * t)
    for b in beats:
        i = int(round(b * 0.5 * SR))
        j = min(n_samples, i + len(k))
        y[i:j] += k[:j - i]
    return y


def _bass(n_samples, a_bar, e_bar):
    """Continuous 70 Hz sine over bars [a, e), 10 ms fades at the edges only."""
    y = np.zeros(n_samples)
    i, j = int(a_bar * BAR * SR), int(e_bar * BAR * SR)
    t = np.arange(j - i) / SR
    s = 0.25 * np.sin(2 * np.pi * 70 * (t + i / SR))
    f = int(0.01 * SR)
    s[:f] *= np.linspace(0, 1, f)
    s[-f:] *= np.linspace(1, 0, f)
    y[i:j] = s
    return y


def _hats(n_samples, a_bar, e_bar, seed=1):
    """8 kHz high-passed noise, 20 ms bursts on every eighth, amplitude 0.05."""
    rng = np.random.default_rng(seed)
    gate = np.zeros(n_samples)
    for k in range(int(a_bar * 8 * BAR / 2), int(e_bar * 8 * BAR / 2)):
        i = int(round(k * 0.25 * SR))
        gate[i:i + int(0.02 * SR)] = 1.0
    r = signal.sosfilt(signal.butter(4, 8000, "hp", fs=SR, output="sos"), rng.standard_normal(n_samples) * gate)
    return 0.05 * r / np.abs(r).max()


def _kicks_bars(n, a, e, pattern=(0, 1, 2, 3)):
    return [b * 4 + p for b in range(a, e) for p in pattern]


def baue(n_bars, kick=(), bass=(), hats=(), muster=(0, 1, 2, 3)):
    """kick, bass, hats: lists of bar ranges (a, e) where the voice plays."""
    n = int(n_bars * BAR * SR)
    y = np.zeros(n)
    beats = [b for a, e in kick for b in _kicks_bars(n_bars, a, e, muster)]
    y += _kick(n, beats)
    for a, e in bass:
        y += _bass(n, a, e)
    for a, e in hats:
        y += _hats(n, a, e)
    mat = {"material_id": "t", "quelle": {"dauer_s": n_bars * BAR},
           "tempo_karte_quelle": [[0.5 * i, float(i)] for i in range(4 * n_bars + 8)],
           "raster": {"erste_eins_quell_beat": 0, "taktart": 4}}
    return mat, np.stack([y, y], axis=1).astype(np.float32)


def sektionen(mat, x):
    z = zk.zeitkarte_berechnen(mat, x)
    return [(int(round(e["von_s"] / BAR)), int(round(e["bis_s"] / BAR)), e["name"])
            for e in ab.abschnitte_berechnen(z, mat)]


def test_langer_break_gibt_break_und_drop():
    # bars 16-31 carry hats only: a 16 bar thin run
    mat, x = baue(48, kick=[(0, 16), (32, 48)], bass=[(0, 16), (32, 48)], hats=[(0, 48)])
    assert sektionen(mat, x) == [(0, 16, "voll"), (16, 32, "break"), (32, 48, "drop")]


def test_leises_intro_und_outro_geben_intro_und_outro():
    mat, x = baue(48, kick=[(8, 40)], bass=[(8, 40)], hats=[(0, 48)])
    assert sektionen(mat, x) == [(0, 8, "intro"), (8, 40, "voll"), (40, 48, "outro")]


def test_drei_takte_senke_ist_kein_abschnitt():
    mat, x = baue(36, kick=[(0, 16), (19, 36)], bass=[(0, 16), (19, 36)], hats=[(0, 36)])
    assert sektionen(mat, x) == [(0, 36, "voll")]


def test_ohne_senke_ein_voll():
    mat, x = baue(32, kick=[(0, 32)], bass=[(0, 32)], hats=[(0, 32)])
    assert sektionen(mat, x) == [(0, 32, "voll")]


def test_ganzer_aufbau_intro_break_drop_outro():
    mat, x = baue(56, kick=[(8, 24), (32, 48)], bass=[(8, 24), (32, 48)], hats=[(0, 56)])
    assert sektionen(mat, x) == [(0, 8, "intro"), (8, 24, "voll"), (24, 32, "break"), (32, 48, "drop"), (48, 56, "outro")]


def test_stille_ist_unbekannt_und_ohne_kick_ist_kein_grund():
    mat, x = baue(16)
    assert sektionen(mat, x) == [(0, 16, "unbekannt")]
    mat, x = baue(32, bass=[(0, 32)], hats=[(0, 32)])           # no kick at all, and nothing thin
    assert sektionen(mat, x) == [(0, 32, "voll")]


def test_zeiten_viertel_und_speicherformat():
    mat, x = baue(48, kick=[(0, 16), (32, 48)], bass=[(0, 16), (32, 48)], hats=[(0, 48)])
    z = zk.zeitkarte_berechnen(mat, x)
    eintraege = ab.abschnitte_berechnen(z, mat)
    for e in eintraege:
        assert set(e) == {"name", "von_s", "bis_s", "von_viertel", "bis_viertel"}
    starts = {t["nr"]: t["start_s"] for t in z["takte"]}
    assert eintraege[0]["von_s"] == pytest.approx(starts[0], abs=1e-6)
    assert eintraege[1]["von_s"] == pytest.approx(starts[16], abs=1e-6)
    assert eintraege[1]["von_viertel"] == 64 and eintraege[1]["bis_viertel"] == 128
    assert eintraege[-1]["bis_viertel"] == 192
    u = zugang.umschlag("abschnitte", "0" * 64, "x", "1", eintraege)
    assert not umschlag_modul.pruefe_umschlag(u)


def test_leere_zeitkarte_gibt_keine_abschnitte():
    assert ab.abschnitte_berechnen({"takte": []}, {"raster": {}}) == []


# ---------------------------------------------------------------- pure naming rules on thin runs [(a, e)], e exclusive
def test_ohne_duenne_laeufe_ein_voll():
    assert ab.benenne(32, []) == [(0, 32, "voll")]
    assert ab.benenne(0, []) == []


def test_lauf_am_anfang_ist_intro_am_ende_outro_ab_zwei_takten():
    assert ab.benenne(40, [(0, 2), (38, 40)]) == [(0, 2, "intro"), (2, 38, "voll"), (38, 40, "outro")]
    assert ab.benenne(40, [(0, 1), (39, 40)]) == [(0, 40, "voll")]      # one bar at an edge belongs to the full run


def test_innerer_lauf_ab_vier_takten_ist_break_zwei_und_drei_sind_keiner():
    assert ab.benenne(40, [(10, 14)])[1] == (10, 14, "break")
    assert ab.benenne(40, [(10, 13)]) == [(0, 40, "voll")]
    assert ab.benenne(40, [(10, 12)]) == [(0, 40, "voll")]


def test_voller_lauf_nach_break_ab_acht_takten_ist_drop_sonst_voll():
    assert ab.benenne(40, [(10, 18)]) == [(0, 10, "voll"), (10, 18, "break"), (18, 40, "drop")]
    assert ab.benenne(40, [(10, 17)]) == [(0, 10, "voll"), (10, 17, "break"), (17, 40, "voll")]


def test_nach_intro_und_vor_outro_gibt_es_keinen_drop():
    assert ab.benenne(40, [(0, 8), (32, 40)]) == [(0, 8, "intro"), (8, 32, "voll"), (32, 40, "outro")]
    assert ab.benenne(40, [(10, 20), (32, 40)]) == [(0, 10, "voll"), (10, 20, "break"), (20, 32, "drop"), (32, 40, "outro")]


def test_senke_im_drop_haelt_ihn_zusammen_und_gleiche_namen_verschmelzen():
    assert ab.benenne(60, [(10, 18), (30, 32)]) == [(0, 10, "voll"), (10, 18, "break"), (18, 60, "drop")]
    assert ab.benenne(60, [(10, 12), (30, 33)]) == [(0, 60, "voll")]


def test_zwei_breaks_geben_zwei_drops():
    n = ab.benenne(80, [(16, 24), (40, 44), (60, 70)])
    assert n == [(0, 16, "voll"), (16, 24, "break"), (24, 40, "drop"), (40, 44, "break"), (44, 60, "voll"), (60, 70, "break"), (70, 80, "drop")]


def test_ende_ohne_lautheit_gehoert_zum_letzten_abschnitt():
    takte = [{"nr": i, "start_s": 2.0 * i, "ende_s": 2.0 * i + 2.0, "lufs": -9.0, "bassanteil": 0.9} for i in range(24)]
    for t in takte[16:23]:
        t["lufs"] = -40.0
    takte[23]["lufs"] = takte[23]["bassanteil"] = None          # the tail fades into digital silence
    mat = {"raster": {"erste_eins_quell_beat": 0, "taktart": 4}, "tempo_karte_quelle": [[0.5 * i, float(i)] for i in range(120)]}
    e = ab.abschnitte_berechnen({"takte": takte}, mat)
    assert [(x["name"], x["von_s"], x["bis_s"]) for x in e] == [("voll", 0.0, 32.0), ("outro", 32.0, 48.0)]


def test_aufbau_wird_nicht_erzeugt_und_alte_klassen_sind_weg():
    assert not hasattr(ab, "AUFBAU_AN") and not hasattr(ab, "takt_klassen") and not hasattr(ab, "KICK_ANTEIL")
    assert {x[2] for x in ab.benenne(80, [(0, 8), (16, 24), (40, 44), (72, 80)])} == {"intro", "voll", "break", "drop", "outro"}


# ---------------------------------------------------------------- edge rule: a thin run near an edge is intro or outro
def test_duenner_lauf_der_in_den_ersten_zwei_takten_beginnt_ist_intro_mit_dem_vollen_takt_davor():
    assert ab.benenne(40, [(1, 8)]) == [(0, 8, "intro"), (8, 40, "voll")]      # measured track 3ba6788726c76e7a: one full bar, then seven thin bars
    assert ab.benenne(40, [(2, 8)]) == [(0, 8, "intro"), (8, 40, "voll")]      # two full bars before it join it
    assert ab.benenne(40, [(3, 9)])[0] == (0, 3, "voll")                       # three full bars before it: an inner run, no edge run
    assert ab.benenne(40, [(1, 2)]) == [(0, 40, "voll")]                       # a thin run of one bar is still no intro


def test_duenner_lauf_der_in_den_letzten_zwei_takten_endet_ist_outro_mit_den_vollen_takten_danach():
    assert ab.benenne(40, [(32, 39)]) == [(0, 32, "voll"), (32, 40, "outro")]
    assert ab.benenne(40, [(32, 38)]) == [(0, 32, "voll"), (32, 40, "outro")]  # two full bars after it join it
    assert ab.benenne(40, [(32, 37)])[1] == (32, 37, "break")                  # three full bars after it: an inner run, no edge run


def test_randregel_auf_synthetischen_tracks():
    mat, x = baue(48, kick=[(0, 1), (8, 48)], bass=[(0, 1), (8, 48)], hats=[(0, 48)])   # bar 0 full, bars 1-7 thin
    assert sektionen(mat, x) == [(0, 8, "intro"), (8, 48, "voll")]
    mat, x = baue(48, kick=[(0, 40), (47, 48)], bass=[(0, 40), (47, 48)], hats=[(0, 48)])   # bars 40-46 thin, bar 47 full
    assert sektionen(mat, x) == [(0, 40, "voll"), (40, 48, "outro")]
