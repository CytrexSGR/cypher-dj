"""Tour J3 extension: the effect steps (automation, EQ, compressor, hall, saturator, limiter, plugin delay compensation), each in a small project of its own.

Moved out of `tour.j3`; the names stay reachable as `j3.<name>`. Shared helpers come from `tour.j3`."""
import math

from tour import j3 as J3


# ---------------------------------------------------------------- extension: effect steps, each in a small project of its own

FX_QUELLE = {"lautstaerke": 1.0}


def _noten_dicht(beats):
    """Eighth notes on C2 (note 48) for `beats` beats: a steady source whose level and spectrum are the same in every second."""
    return [{"beat": k * 0.5, "laenge": 0.45, "ton": 48, "vel": 100} for k in range(int(beats * 2))]


def _fx_projekt(t, hand, z, kurz, spuren, noten, beats):
    """A new project with one RB-338 track per entry of `spuren` ({name, parameter, pan?}), each with a MIDI clip of `noten`.
    Returns {ids, tempo} or None (the step is red then)."""
    if not J3._gut(t, hand.rufe("proj_neu", {"name": f"{z['name']}-{kurz}"}), "proj_neu"):
        return None
    r = hand.rufe("proj_aendern", {"label": "Source tracks", "befehle": [
        {"befehl": "spur_neu", "art": "instrument", "name": s["name"], "geraet": {"art": "intern", "name": "rb338", "parameter": s["parameter"]}}
        for s in spuren]})
    if not J3._gut(t, r, "proj_aendern"):
        return None
    lage = hand.rufe("proj_lage")
    ids = [s["id"] for s in (lage.get("projekt") or {}).get("spuren", [])][-len(spuren):]
    assert len(ids) == len(spuren), "the source tracks were not made"
    befehle = []
    for sid, s in zip(ids, spuren):
        if s.get("pan") is not None:
            befehle.append({"befehl": "spur_aendern", "spur_id": sid, "pan": s["pan"]})
        befehle.append({"befehl": "clip_neu", "spur_id": sid, "art": "midi", "start_beat": 0, "laenge_beats": beats, "noten": noten})
    if not J3._gut(t, hand.rufe("proj_aendern", {"label": "Source clips", "befehle": befehle}), "proj_aendern"):
        return None
    return {"ids": ids, "tempo": float((lage.get("projekt") or {}).get("tempo_bpm") or 120)}


def _fx_export(t, hand, von, bis, ausklang=None):
    """One export of the open project: (answer, samples) or (None, None) with the step red."""
    arg = {"von_beat": von, "bis_beat": bis}
    if ausklang:
        arg["ausklang_beats"] = ausklang
    r = J3._export_rufen(t, hand, arg)
    if not J3._gut(t, r, "proj_export"):
        return None, None
    if not r.get("datei"):
        t.rot("keine_datei", text="the export answer names no file")
        return None, None
    return r, J3.lies_pcm(r["datei"])


def _fx_insert(t, hand, sid, art, werte, pos=0, label=None):
    """Puts an insert on a track and reads it back from the project: the insert id, or None (red)."""
    r = hand.rufe("proj_aendern", {"label": label or f"Insert {art}", "befehle": [
        {"befehl": "insert_setzen", "strang_id": sid, "pos": pos, "art": art, "werte": werte}]})
    if not J3._gut(t, r, "proj_aendern"):
        return None
    ins = (J3._spur(hand.rufe("proj_lage"), sid) or {}).get("inserts") or []
    treffer = [i for i in ins if i.get("art") == art]
    assert treffer and treffer[-1].get("an"), f"the project does not hold an active {art} insert afterwards"
    return treffer[-1]["id"]


def _auto(t, hand, z):
    with t.schritt("j3.auto", f"a volume lane over four bars ({J3.AUTO_VON_DB:g} to {J3.AUTO_BIS_DB:g} dB): the exported level follows it"):
        p = _fx_projekt(t, hand, z, "auto", [{"name": "Lane", "parameter": FX_QUELLE}], _noten_dicht(J3.AUTO_BEATS), J3.AUTO_BEATS)
        if p is None:
            return
        sid = p["ids"][0]
        r = hand.rufe("proj_aendern", {"label": "Volume lane", "befehle": [{"befehl": "auto_neu", "spur_id": sid, "ziel": "fader", "punkte": [
            {"beat": 0, "wert": J3.AUTO_VON_DB}, {"beat": J3.AUTO_BEATS, "wert": J3.AUTO_BIS_DB}]}]})
        if not J3._gut(t, r, "proj_aendern"):
            return
        lanes = (J3._spur(hand.rufe("proj_lage"), sid) or {}).get("lanes") or []
        assert len(lanes) == 1 and lanes[0].get("punkte_zahl") == 2, f"the track holds {lanes} instead of one lane with two points"
        punkte = hand.rufe("proj_auto", {"spur_id": sid, "lane_id": lanes[0]["id"]}).get("punkte") or []
        assert [(q.get("beat"), q.get("wert")) for q in punkte] == [(0, J3.AUTO_VON_DB), (J3.AUTO_BEATS, J3.AUTO_BIS_DB)], f"the lane reads back as {punkte}"
        r, x = _fx_export(t, hand, 0, J3.AUTO_BEATS)
        if x is None:
            return
        fenster_beats = 2.0
        fenster = int(J3.AUTO_BEATS / fenster_beats)
        pegel = J3.huelle_je_fenster(x, fenster_beats * 60.0 / p["tempo"], fenster)
        soll = (J3.AUTO_BIS_DB - J3.AUTO_VON_DB) / fenster                # dB per window the lane climbs
        k = list(range(fenster))
        import numpy as np
        steigung, achse = (float(v) for v in np.polyfit(k, pegel, 1))
        abweichung = max(abs(pegel[i] - (achse + steigung * i)) for i in k)
        t.werte(steigung_db_je_fenster=round(steigung, 3), erwartet_db_je_fenster=round(soll, 3), abweichung_max_db=round(abweichung, 3),
                anstieg_db=round(pegel[-1] - pegel[0], 2), pegel_db=[round(v, 1) for v in pegel])
        if abs(steigung - soll) > J3.AUTO_STEIGUNG_TOLERANZ_DB:
            t.rot("lane_nicht_im_audio", text=f"the level climbs {steigung:.2f} dB per window, the lane {soll:.2f}")
        elif abweichung > J3.AUTO_ABWEICHUNG_MAX_DB:
            t.rot("lane_unstetig", text=f"a window is {abweichung:.2f} dB away from the line of the lane")


def _eq(t, hand, z):
    with t.schritt("j3.eq", f"Cypher EQ: an 18 dB cut at 180 Hz lowers the band {J3.EQ_BAND[0]:g} to {J3.EQ_BAND[1]:g} Hz in the export"):
        p = _fx_projekt(t, hand, z, "eq", [{"name": "FX", "parameter": FX_QUELLE}], _noten_dicht(J3.FX_KLIP_BEATS), J3.FX_KLIP_BEATS)
        if p is None:
            return
        sid = p["ids"][0]
        r, vor = _fx_export(t, hand, 0, J3.FX_EXPORT_BEATS)
        if vor is None:
            return
        if _fx_insert(t, hand, sid, "eq", {"b1/an": 1, "b1/typ": 0, "b1/freq": 180, "b1/gain": -18, "b1/q": 1.0}, label="EQ cut") is None:
            return
        r, nach = _fx_export(t, hand, 0, J3.FX_EXPORT_BEATS)
        if nach is None:
            return
        senkung = J3.band_db(vor, *J3.EQ_BAND, J3.FX_ANALYSE_S) - J3.band_db(nach, *J3.EQ_BAND, J3.FX_ANALYSE_S)
        oben = J3.band_db(nach, J3.EQ_OBEN_HZ, 24000, J3.FX_ANALYSE_S) - J3.band_db(vor, J3.EQ_OBEN_HZ, 24000, J3.FX_ANALYSE_S)
        t.werte(band_senkung_db=round(senkung, 2), oben_aenderung_db=round(oben, 2), spitze_vor_db=round(J3.spitze_db(vor), 2), spitze_nach_db=round(J3.spitze_db(nach), 2))
        if senkung < J3.EQ_MIN_SENKUNG_DB:
            t.rot("eq_senkt_nicht", text=f"the band falls by {senkung:.1f} dB, expected at least {J3.EQ_MIN_SENKUNG_DB}")
        elif abs(oben) > J3.EQ_OBEN_TOLERANZ_DB:
            t.rot("eq_veraendert_oberhalb", text=f"the energy above {J3.EQ_OBEN_HZ:g} Hz changed by {oben:+.1f} dB, the cut is below it")


def _komp(t, hand, z):
    with t.schritt("j3.komp", "Cypher Komp: the compressor lowers the peak of the export"):
        p = _fx_projekt(t, hand, z, "komp", [{"name": "FX", "parameter": FX_QUELLE}], _noten_dicht(J3.FX_KLIP_BEATS), J3.FX_KLIP_BEATS)
        if p is None:
            return
        sid = p["ids"][0]
        r, vor = _fx_export(t, hand, 0, J3.FX_EXPORT_BEATS)
        if vor is None:
            return
        schwelle = round(J3.spitze_db(vor) - J3.KOMP_UNTER_SPITZE_DB, 1)
        # attack 1 ms: the lower limit of 0.1 ms is accepted by the project but refused by the render (product finding of this tour round)
        werte = {"schwelle": schwelle, "ratio": 10, "knie": 0, "attack": 1, "release": 100, "makeup": 0, "mix": 1}
        if _fx_insert(t, hand, sid, "komp", werte, label="Compressor") is None:
            return
        r, nach = _fx_export(t, hand, 0, J3.FX_EXPORT_BEATS)
        if nach is None:
            return
        senkung = J3.spitze_db(vor) - J3.spitze_db(nach)
        m = J3.FX_ANALYSE_S

        def crest(x):
            import numpy as np
            y = x[:int(48000 * m)]
            return J3.spitze_db(y) - 20 * math.log10(max(float(np.sqrt((y ** 2).mean())), 1e-10))
        t.werte(schwelle_db=schwelle, spitze_vor_db=round(J3.spitze_db(vor), 2), spitze_nach_db=round(J3.spitze_db(nach), 2), spitze_senkung_db=round(senkung, 2),
                crest_vor_db=round(crest(vor), 2), crest_nach_db=round(crest(nach), 2))
        if senkung < J3.KOMP_MIN_SENKUNG_DB:
            t.rot("komp_senkt_spitze_nicht", text=f"the peak falls by {senkung:.1f} dB, expected at least {J3.KOMP_MIN_SENKUNG_DB} (threshold {schwelle} dB, ratio 10)")


def _hall(t, hand, z):
    with t.schritt("j3.hall", "Cypher Hall (a reverb return): the sound of one short note rings on much longer"):
        p = _fx_projekt(t, hand, z, "hall", [{"name": "Note", "parameter": {"cutoff": 0.5, "lautstaerke": 1.0}}],
                        [{"beat": 0, "laenge": 0.25, "ton": 60, "vel": 110}], 4)
        if p is None:
            return
        sid = p["ids"][0]
        r, vor = _fx_export(t, hand, 0, 4, ausklang=16)
        if vor is None:
            return
        ende_vor = J3.analysiere(r["datei"])["ende_s"]
        r = hand.rufe("proj_aendern", {"label": "Reverb return", "befehle": [
            {"befehl": "return_neu", "name": "Hall", "hall": {"an": True, "decay": 0.9, "groesse": 0.9}}]})
        if not J3._gut(t, r, "proj_aendern"):
            return
        rets = [x for x in ((hand.rufe("proj_lage").get("projekt") or {}).get("returns") or []) if x.get("name") == "Hall"]
        assert rets, "the project holds no Hall return"
        if not J3._gut(t, hand.rufe("proj_aendern", {"label": "Reverb send", "befehle": [
                {"befehl": "send_setzen", "strang_id": sid, "return_id": rets[-1]["id"], "db": 0}]}), "proj_aendern"):
            return
        r, nach = _fx_export(t, hand, 0, 4, ausklang=16)
        if nach is None:
            return
        ende_nach = J3.analysiere(r["datei"])["ende_s"]
        t.werte(ende_ohne_hall_s=round(ende_vor, 2), ende_mit_hall_s=round(ende_nach, 2), verlaengerung_s=round(ende_nach - ende_vor, 2))
        if ende_nach - ende_vor < J3.HALL_MIN_VERLAENGERUNG_S:
            t.rot("hall_verlaengert_nicht", text=f"the sound ends at {ende_vor:.2f} s without and {ende_nach:.2f} s with the reverb, expected at least {J3.HALL_MIN_VERLAENGERUNG_S} s more")


def _saett(t, hand, z):
    with t.schritt("j3.saett", "Cypher Saett: the saturator adds harmonics to a near-sine source"):
        quelle = {"cutoff": 0.0, "resonanz": 0, "env_mod": 0, "accent": 0, "lautstaerke": 1.0, "wellenform": 0.0}
        p = _fx_projekt(t, hand, z, "saett", [{"name": "Sine", "parameter": quelle}], _noten_dicht(J3.FX_KLIP_BEATS), J3.FX_KLIP_BEATS)
        if p is None:
            return
        sid = p["ids"][0]
        # a utility insert lifts the quiet source by 24 dB: only near full scale the saturator has something to bend. It stays in both exports.
        if _fx_insert(t, hand, sid, "utility", {"gain": J3.SAETT_VORVERSTAERKUNG_DB}, 0, "Preamp") is None:
            return
        r, vor = _fx_export(t, hand, 0, J3.FX_EXPORT_BEATS)
        if vor is None:
            return
        if _fx_insert(t, hand, sid, "saett", {"drive": J3.SAETT_DRIVE_DB, "out": -24, "mix": 1}, 1, "Saturator") is None:
            return
        r, nach = _fx_export(t, hand, 0, J3.FX_EXPORT_BEATS)
        if nach is None:
            return
        a, b = J3.anteil_ueber_db(vor, J3.SAETT_GRENZE_HZ, J3.FX_ANALYSE_S), J3.anteil_ueber_db(nach, J3.SAETT_GRENZE_HZ, J3.FX_ANALYSE_S)
        t.werte(anteil_vor_db=round(a, 2), anteil_nach_db=round(b, 2), anstieg_db=round(b - a, 2), grenze_hz=J3.SAETT_GRENZE_HZ)
        if b - a < J3.SAETT_MIN_ANSTIEG_DB:
            t.rot("saett_ohne_obertoene", text=f"the energy share above {J3.SAETT_GRENZE_HZ:g} Hz rises by {b - a:.1f} dB, expected at least {J3.SAETT_MIN_ANSTIEG_DB}")


def _limiter(t, hand, z):
    with t.schritt("j3.limiter", "Cypher limiter: the peak of the export stays under the ceiling"):
        p = _fx_projekt(t, hand, z, "lim", [{"name": "FX", "parameter": FX_QUELLE}], _noten_dicht(J3.FX_KLIP_BEATS), J3.FX_KLIP_BEATS)
        if p is None:
            return
        sid = p["ids"][0]
        r, vor = _fx_export(t, hand, 0, J3.FX_EXPORT_BEATS)
        if vor is None:
            return
        decke = round(J3.spitze_db(vor) - J3.LIM_UNTER_SPITZE_DB, 1)
        if _fx_insert(t, hand, sid, "lim", {"decke": decke, "abklingen": 50}, label="Limiter") is None:
            return
        r, nach = _fx_export(t, hand, 0, J3.FX_EXPORT_BEATS)
        if nach is None:
            return
        spitze = J3.spitze_db(nach)
        t.werte(decke_db=decke, spitze_vor_db=round(J3.spitze_db(vor), 2), spitze_nach_db=round(spitze, 2), unter_decke_db=round(decke - spitze, 2))
        if spitze > decke + 0.1:
            t.rot("limiter_haelt_decke_nicht", text=f"the peak is {spitze:.2f} dB over a ceiling of {decke} dB")
        elif spitze < decke - J3.LIM_MAX_UNTER_DECKE_DB:
            t.rot("limiter_zu_leise", text=f"the peak is {decke - spitze:.1f} dB under the ceiling, a centred track should reach it")


def _pdc(t, hand, z):
    with t.schritt("j3.pdc", "plugin delay compensation: a track with a latent insert stays sample aligned with one without"):
        quelle = {"cutoff": 1.0, "lautstaerke": 1.0, "env_mod": 0, "decay": 0.0}
        noten = [{"beat": 0, "laenge": 0.25, "ton": 60, "vel": 110}, {"beat": 1, "laenge": 0.25, "ton": 67, "vel": 110}]
        p = _fx_projekt(t, hand, z, "pdc", [{"name": "Links", "parameter": quelle, "pan": -1}, {"name": "Rechts", "parameter": quelle, "pan": 1}], noten, 4)
        if p is None:
            return
        sid = p["ids"][0]
        versatz, spitzen = {}, {}
        for name, art, werte in (("ohne", None, None), ("eq", "eq", {}), ("lim", "lim", {"decke": 0})):
            iid = None
            if art:
                iid = _fx_insert(t, hand, sid, art, werte, label=f"Latent insert {art}")
                if iid is None:
                    return
            r, x = _fx_export(t, hand, 0, 4)
            if x is None:
                return
            versatz[name] = J3.versatz_samples(x)
            spitzen[name] = [round(J3.spitze_db(x[:, 0]), 1), round(J3.spitze_db(x[:, 1]), 1)]
            if iid:
                if not J3._gut(t, hand.rufe("proj_aendern", {"label": "Remove insert", "befehle": [{"befehl": "insert_entfernen", "insert_id": iid}]}), "proj_aendern"):
                    return
        t.werte(versatz_samples=versatz, spitzen_db=spitzen, latenz_eq_samples=69, latenz_lim_samples=86)
        if any(min(s) < J3.STILLE_DB for s in spitzen.values()):
            t.rot("export_stumm", text="a channel of an export used to prove the alignment is silent")
        elif any(abs(v) > J3.PDC_MAX_VERSATZ for v in versatz.values()):
            t.rot("pdc_versatz", text=f"left and right are {versatz} samples apart, the latent insert is not compensated")


def _mixdown():
    from . import j3_mixdown
    return j3_mixdown
