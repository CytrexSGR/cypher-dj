"""J3 extension step for the analysis of a strip and the comparison to a reference: j3.analyse.

One small project (J3._fx_projekt) with an RB-338 track that plays a steady source. The step analyses the strip (proj_analyse), keeps a reference
measurement of the same strip (analyse_referenz merken with `projekt`: the tour environment has no library track, so the reference comes from the
strip, which is a true statement about the tool and keeps the numbers checkable), compares the strip to it (proj_analyse vergleich {art: referenz})
and deletes the reference again. The measures are plausibility and identity checks, not tolerances for taste: the strip sounds (loudness and
true peak are numbers), the reference carries the same loudness, the 30 band differences exist, and since reference and strip are the same
audio the strongest deviation is nothing (no run of bands of 3 dB or more)."""
from . import j3 as J3

BEATS = 8
REF_NAME = "tour-j3-analyse"
LUFS_GLEICH_DB = 0.3          # the reference of the same strip carries the same integrated loudness within 0.3 dB
BAENDER = 30


def _zahl(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def analyse(t, hand, z):
    with t.schritt("j3.analyse", "analyse a strip and compare it to a kept reference measurement"):
        p = J3._fx_projekt(t, hand, z, "analyse", [{"name": "Strip", "parameter": J3.FX_QUELLE}], J3._noten_dicht(BEATS), BEATS)
        if p is None:
            return
        quelle = {"art": "spur", "id": p["ids"][0]}
        ref_id = None
        try:
            r = hand.rufe("proj_analyse", {"quelle": quelle, "von_beat": 0, "bis_beat": BEATS})
            if not J3._gut(t, r, "proj_analyse"):
                return
            q = r.get("quelle") or {}
            laut = q.get("lautheit") or {}
            t.werte(lufs_i=laut.get("lufs_i"), true_peak_dbtp=laut.get("true_peak_dbtp"), crest_db=laut.get("crest_db"), stumm=q.get("stumm"))
            if q.get("stumm") or not (_zahl(laut.get("lufs_i")) and _zahl(laut.get("true_peak_dbtp"))):
                t.rot("analyse_ohne_zahlen", text=f"the analysis of a sounding strip answers stumm={q.get('stumm')}, lufs_i={laut.get('lufs_i')}, true_peak_dbtp={laut.get('true_peak_dbtp')}")
                return
            m = hand.rufe("analyse_referenz", {"aktion": "merken", "name": REF_NAME, "rolle": "other",
                                               "projekt": {"quelle": quelle, "von_beat": 0, "bis_beat": BEATS}})
            if not J3._gut(t, m, "analyse_referenz"):
                return
            ref_id = (m.get("referenz") or {}).get("id")
            if not ref_id:
                t.rot("keine_referenz", text=f"analyse_referenz merken answers no reference id: {m}")
                return
            v = hand.rufe("proj_analyse", {"quelle": quelle, "vergleich": {"art": "referenz", "id": ref_id}, "von_beat": 0, "bis_beat": BEATS})
            if not J3._gut(t, v, "proj_analyse"):
                return
            ab = v.get("abgleich") or {}
            baender = ab.get("baender") or []
            lufs_ref = ((v.get("vergleich") or {}).get("lautheit") or {}).get("lufs_i")
            t.werte(referenz=ref_id, lufs_ref=lufs_ref, baender=len(baender), versatz_db=ab.get("versatz_db"), abweichungen=len(ab.get("abweichungen") or []),
                    ueberdeckung="ueberdeckung" in v)
            if len(baender) != BAENDER or not any(_zahl(b.get("diff_db")) for b in baender):
                t.rot("abgleich_ohne_baender", text=f"the comparison to the reference holds {len(baender)} bands, expected {BAENDER} with numbers")
            elif not _zahl(lufs_ref) or abs(lufs_ref - laut["lufs_i"]) > LUFS_GLEICH_DB:
                t.rot("referenz_pegel_weicht_ab", text=f"the reference of the same strip reads {lufs_ref} LUFS, the strip {laut['lufs_i']} (limit {LUFS_GLEICH_DB} dB)")
            elif ab.get("abweichungen"):
                t.rot("abweichung_bei_gleichem_ton", text=f"strip and reference are the same audio but the comparison reports deviations {ab['abweichungen']}")
            elif "ueberdeckung" in v:
                t.rot("ueberdeckung_gegen_referenz", text="the comparison to a reference carries a masking result; there is none against a reference")
        finally:
            if ref_id:
                hand.rufe("analyse_referenz", {"aktion": "loeschen", "id": ref_id})
            hand.rufe("proj_transport", {"aktion": "stopp"})
