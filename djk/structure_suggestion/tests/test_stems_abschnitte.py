import numpy as np
from strukturvorschlag import stems_abschnitte as sa


def _an(kick, bass, other, vocals):
    return {"kick": np.array(kick, bool), "bass": np.array(bass, bool),
            "other": np.array(other, bool), "vocals": np.array(vocals, bool)}


def test_grenzen_und_etiketten_auf_synthetischer_matrix():
    # 8 bars other only (intro) | 8 bars kick+bass+other (drop) | 8 bars other+vocals (break) | 8 bars kick+bass+other (drop) | 4 bars other (outro)
    n = 36
    k = [0] * 8 + [1] * 8 + [0] * 8 + [1] * 8 + [0] * 4
    b = list(k)
    o = [1] * n
    v = [0] * 16 + [1] * 8 + [0] * 12
    sek = sa.abschnitte(_an(k, b, o, v))
    assert [(s["von"], s["bis"]) for s in sek] == [(0, 8), (8, 16), (16, 24), (24, 32), (32, 36)]
    assert [s["art"] for s in sek] == ["intro", "drop", "break", "drop", "outro"]


def test_kurzer_wechsel_unter_vier_takten_ist_keine_grenze():
    n = 16
    k = [1] * n
    v = [0] * 6 + [1] * 3 + [0] * 7        # vocals for 3 bars only
    sek = sa.abschnitte(_an(k, k, [1] * n, v))
    assert [(s["von"], s["bis"]) for s in sek] == [(0, 16)]


def test_vorschlaege_auf_dem_taktraster():
    sek = [{"von": 0, "bis": 4, "an": [], "art": "intro"}, {"von": 4, "bis": 8, "an": [], "art": "drop"}]
    kanten = np.arange(9) * 2.0 + 0.5
    assert sa.vorschlaege_s(sek, kanten) == [0.5, 8.5]
