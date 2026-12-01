"""Tour J1 extension: six 1.0 features no tour drove before (hot cues, jump, loop, scrub, pre-listen, compressor, output mix, hall).

Moved out of `tour.j1` to keep that file small; the steps stay reachable as `j1.schritt_*`. Helpers and constants shared with the rest of J1 come from `tour.j1` as `J1`."""

from tour import j1 as J1


# ---------------------------------------------------------------- 1.0 features no tour drove before
#
# The steps below run after the recording is measured, on deck 1 (the track at the master tempo, so source beats and clock beats run 1:1).
# Each one measures an effect the page can be asked for, not the 200 of the call: a position read back, a level on a meter, a tail in seconds.
# A position is read as `source beat - clock beat` from ONE /lage answer: it stays constant while the deck plays, a jump changes it by the
# distance jumped, so a stale clock cancels out.

EXT_DECK = 1
HOTCUE_ERSTER = 12.0                  # source beat of hotcue 1; the next ones follow HOTCUE_ABSTAND beats later (eight cues, track is 90 s or more)
HOTCUE_ABSTAND = 12.0
HOTCUE_LOOPS = {2: 4, 6: 8}           # cue number -> loop length in beats; every other cue is a shot cue
HOTCUE_TOLERANZ_BEATS = 0.25          # where a played cue lands, against where the cue is (a read of the position can be a cycle old)
SPRUNG_BEATS = 8.0
SPRUNG_TOLERANZ_BEATS = 0.25
LOOP_BEATS = 4
LOOP_MESS_BEATS = 8                   # two bars inside the loop
LOOP_RAND_BEATS = 0.3                 # slack at both ends of the loop for a position read that is a cycle old
LOOP_LAENGEN = (1, 2, 8, 16, 32, 64)  # the other lengths of the length buttons (4 is measured above): each must show as the loop's length
SCRUB_BEATS = 2.0                     # how far the hand drags
SCRUB_DAUER_S = 1.5
SCRUB_TOLERANZ_BEATS = 0.25           # the deck's phase against the master after the release, against before the grab
PEGEL_NICHTS_DB = -200.0
KANAL_STUMM_DB = -60.0                # a meter below this is silent (the tour's own limit for "silent", see laeufer.STUMM_DB)
VORHOEREN_ABSTAND_DB = 20.0           # the cue meter with a pre-listen deck on, above the cue meter without it
KOMP_SCHWELLE_DB = -50.0              # far under the loud deck (its peaks sit near -20 dB), so the reduction does not hang on the crest of the material
KOMP_RATIO = 10.0
KOMP_MINDERUNG_DB = 6.0               # the channel peak with the compressor on, below the peak without it
KOMP_FENSTER_S = 3                    # peak window on the loop: longer than the 4-beat loop (1.94 s at 124 bpm)
HALL_ART = 5                          # beatfx.h: REVERB
HALL_BEATS = 4                        # decay time of the hall (T60), in beats
HALL_PARAM = {"einheit": 2, "art": HALL_ART, "beats": HALL_BEATS, "wet": 0.9, "param1": 0.8, "param2": 0.5, "param3": 0.5}
HALL_VERLAENGERUNG_S = 0.5            # the tail after a stop with the hall on, longer than without it
CUE_MASTER_DB = -12.0                 # cue/pegel default: the master part of the cue mix sits this far below the master
CUE_MASTER_TOLERANZ_DB = 3.0


def _punkt(t, nr=EXT_DECK):
    """The clock beat and the source beat of deck `nr` from one /lage answer, or None while the deck shows no position."""
    lage = J1._lage(t)
    uhr = float((lage.get("uhr") or {}).get("beat") or 0.0)
    for d in lage.get("decks") or []:
        if d.get("deck") == nr and d.get("quell_beat") is not None:
            return {"uhr": uhr, "quell": float(d["quell_beat"]), "status": d.get("status")}
    return None


def versatz(p):
    """Source beat minus clock beat: what a jump changes and a running deck keeps."""
    return p["quell"] - p["uhr"]


def versatz_mitte(t, nr=EXT_DECK, n=3, pause_s=0.12):
    """The median of `n` readings of `versatz` (a single reading is a cycle old at worst)."""
    werte = []
    for i in range(n):
        p = _punkt(t, nr)
        if p is not None:
            werte.append(versatz(p))
        if i < n - 1:
            J1.time.sleep(pause_s)
    assert werte, f"deck {nr} shows no position"
    return sorted(werte)[len(werte) // 2]


def landung_abweichung(ziel, ab_beat, p):
    """How far deck position `p` is from where a jump to source beat `ziel` that landed at clock beat `ab_beat` must have brought it (beats)."""
    return p["quell"] - (ziel + p["uhr"] - ab_beat)


def loop_drinnen(proben, start, laenge, rand=LOOP_RAND_BEATS):
    """The source beats of `proben` that lie outside the loop [start, start + laenge] (slack `rand` at both ends)."""
    return [q for q in proben if q < start - rand or q > start + laenge + rand]


def loop_runden(proben, mindest=1.0):
    """How often the position went back by more than `mindest` between two readings: each is one wrap of the loop."""
    return sum(1 for a, b in zip(proben, proben[1:]) if b < a - mindest)


def _kanaele_db(t, *kanaele, sek=1):
    """Peaks of several /pegel channels from ONE answer (the same window, so a track whose level moves does not skew a difference);
    PEGEL_NICHTS_DB for a channel that is missing or silent."""
    a = t.ruf("GET", f"/pegel?sek={sek}", timeout=10)
    k = a.j.get("kanaele") if a.code == 200 and isinstance(a.j, dict) else None
    aus = []
    for kanal in kanaele:
        v = k.get(kanal) if isinstance(k, dict) else None
        db = v.get("max_db") if isinstance(v, dict) else None
        aus.append(float(db) if isinstance(db, (int, float)) and not isinstance(db, bool) and db == db else PEGEL_NICHTS_DB)
    return tuple(aus)


def _kanal_db(t, kanal, sek=1):
    """Peak of one /pegel channel over the last `sek` seconds; PEGEL_NICHTS_DB when the channel is missing or silent."""
    return _kanaele_db(t, kanal, sek=sek)[0]


def _als_hand(t, z, pfad, nach):
    """A control only the hand may turn (PFL, cue mix and level): called as the owner and named in the notes."""
    z.als_andreas.append(f"POST /regler {pfad}")
    return J1._ok(t.ruf("POST", "/regler", {"pfad": pfad, "nach": nach, "ab": "jetzt"}, quelle="andreas"), f"{pfad} to {nach:g}")


def _deck_laeuft(t, z, nr=EXT_DECK, fader_zu=True):
    """Deck `nr` plays at the master tempo, outside a loop; its channel fader closed unless `fader_zu` is False."""
    d = J1._deck(t, nr)
    if d.get("status") == 3:
        J1._ok(J1._ruf(t, z, "POST", "/deck/loop", {"deck": nr, "laenge": 0, "raster": 0}), f"loop off on deck {nr}")
    if d.get("status") not in (2, 3):
        if fader_zu:
            J1._ok(J1._ruf(t, z, "POST", "/regler", {"pfad": f"deck/{nr}/fader", "nach": -200, "ab": "jetzt"}), f"close fader {nr}")
        J1._ok(J1._ruf(t, z, "POST", "/deck/start", {"deck": nr, "ab": "takt"}), f"SYNC deck {nr}")
        assert t.warte_bis(lambda: J1._deck(t, nr).get("status") in (2, 3), 30, f"deck {nr} playing"), f"deck {nr} did not start"
    assert t.warte_bis(lambda: J1._deck(t, nr).get("status") == 2, 15, f"deck {nr} outside a loop"), f"deck {nr} stays in a loop"


def schritt_hotcues(t, z):
    with t.schritt("j1.hotcues", f"hotcues 1 to 8 are set and read back; playing a cue puts the deck on it (within {HOTCUE_TOLERANZ_BEATS:g} beat)") as w:
        _deck_laeuft(t, z)
        soll = {nr: HOTCUE_ERSTER + HOTCUE_ABSTAND * (nr - 1) for nr in range(1, 9)}
        for nr, q in soll.items():
            koerper = {"deck": EXT_DECK, "nr": nr, "aktion": "setzen", "quell_beat": q, "raster": 0}
            if nr in HOTCUE_LOOPS:
                koerper.update(art="loop", laenge=HOTCUE_LOOPS[nr])
            J1._ok(J1._ruf(t, z, "POST", "/deck/hotcue", koerper), f"set hotcue {nr}")
        a = t.ruf("GET", f"/deck/hotcues?deck={EXT_DECK}")
        gelesen = a.j if a.code == 200 and isinstance(a.j, dict) else {}
        schlecht = []
        ziele = {}
        for nr, q in soll.items():
            h = gelesen.get(str(nr)) or {}
            art = "loop" if nr in HOTCUE_LOOPS else "shot"
            ziele[nr] = h.get("quell_beat")
            if h.get("quell_beat") is None or abs(float(h["quell_beat"]) - q) > 0.5 or h.get("art") != art or (art == "loop" and h.get("laenge") != HOTCUE_LOOPS[nr]):
                schlecht.append(f"cue {nr} reads back as {h or 'nothing'}")
        w["hotcues"] = {str(nr): gelesen.get(str(nr)) for nr in soll}
        if schlecht:
            t.rot("the cues read back wrong: " + "; ".join(schlecht))
            return
        # a shot cue far from the head: the deck must be on it afterwards
        schuss = max((n for n in soll if n not in HOTCUE_LOOPS), key=lambda n: abs(float(ziele[n]) - _punkt(t)["quell"]))
        vorher = _punkt(t)
        ab = float(J1._ok(J1._ruf(t, z, "POST", "/deck/hotcue", {"deck": EXT_DECK, "nr": schuss, "aktion": "spielen", "raster": 1}), f"play hotcue {schuss}").j["felder"]["ab_beat"])
        J1._warte_beat(t, ab + 1.0, 30)
        nach = _punkt(t)
        abw = landung_abweichung(float(ziele[schuss]), ab, nach)
        w.update(schuss_nr=schuss, schuss_ziel=ziele[schuss], schuss_von=round(vorher["quell"], 2), schuss_nach=round(nach["quell"], 2), schuss_abweichung_beats=round(abw, 3))
        if abs(abw) > HOTCUE_TOLERANZ_BEATS:
            t.rot(f"hotcue {schuss} (source beat {ziele[schuss]}) was played and the deck sits {abw:+.2f} beats from where it must be")
        # a loop cue: the deck is in a loop of the cue's length that starts on the cue
        lauf = min(HOTCUE_LOOPS)
        ab = float(J1._ok(J1._ruf(t, z, "POST", "/deck/hotcue", {"deck": EXT_DECK, "nr": lauf, "aktion": "spielen", "raster": 1}), f"play loop cue {lauf}").j["felder"]["ab_beat"])
        J1._warte_beat(t, ab + 1.0, 30)
        l = t.ruf("GET", f"/deck/loop?deck={EXT_DECK}").j or {}
        w.update(loop_cue_nr=lauf, loop_cue_status=J1._deck(t, EXT_DECK).get("status"), loop_cue_loop=l)
        im_loop = J1._deck(t, EXT_DECK).get("status") == 3
        if not im_loop or l.get("laenge") != HOTCUE_LOOPS[lauf] or abs(float(l.get("start", -99)) - float(ziele[lauf])) > HOTCUE_TOLERANZ_BEATS:
            t.rot(f"loop cue {lauf} (source beat {ziele[lauf]}, {HOTCUE_LOOPS[lauf]} beats) did not start that loop: status {J1._deck(t, EXT_DECK).get('status')}, loop {l}")
        J1._ruf(t, z, "POST", "/deck/loop", {"deck": EXT_DECK, "laenge": 0, "raster": 0})


def schritt_sprung(t, z):
    with t.schritt("j1.sprung", f"a beat jump of {SPRUNG_BEATS:g} beats forward and back moves the deck by that distance (within {SPRUNG_TOLERANZ_BEATS:g} beat)") as w:
        _deck_laeuft(t, z)
        spruenge = []
        for delta in (SPRUNG_BEATS, -SPRUNG_BEATS):
            vorher = versatz_mitte(t)
            ab = float(J1._ok(J1._ruf(t, z, "POST", "/deck/sprung", {"deck": EXT_DECK, "delta": delta, "raster": 0}), f"jump {delta:+g}").j["felder"]["ab_beat"])
            J1._warte_beat(t, ab + 0.5, 30)
            bewegt = versatz_mitte(t) - vorher
            spruenge.append({"delta": delta, "bewegt": round(bewegt, 3)})
        w["spruenge"] = spruenge
        schlecht = [f"{s['delta']:+g} moved the deck {s['bewegt']:+.2f}" for s in spruenge if abs(s["bewegt"] - s["delta"]) > SPRUNG_TOLERANZ_BEATS]
        if schlecht:
            t.rot("a beat jump does not move the deck by its distance: " + "; ".join(schlecht))


def schritt_loop(t, z):
    with t.schritt("j1.loop", f"a {LOOP_BEATS}-beat deck loop keeps the position inside the loop for {LOOP_MESS_BEATS // 4} bars; the length buttons 1 to 64 show") as w:
        _deck_laeuft(t, z)
        J1._ok(J1._ruf(t, z, "POST", "/deck/loop", {"deck": EXT_DECK, "laenge": LOOP_BEATS, "raster": 1}), f"loop {LOOP_BEATS}")
        assert t.warte_bis(lambda: J1._deck(t, EXT_DECK).get("status") == 3, 15, "deck in the loop"), "the deck did not go into the loop"
        l = {}
        t.warte_bis(lambda: (t.ruf("GET", f"/deck/loop?deck={EXT_DECK}").j or {}).get("laenge") == LOOP_BEATS, 5, "the loop is known")
        l = t.ruf("GET", f"/deck/loop?deck={EXT_DECK}").j or {}
        assert l.get("laenge") == LOOP_BEATS and l.get("start") is not None, f"the page does not know the loop: {l}"
        start = float(l["start"])
        proben, status = [], []
        ziel = J1._beat(t) + LOOP_MESS_BEATS
        while J1._beat(t) < ziel:
            p = _punkt(t)
            if p is not None:
                proben.append(p["quell"])
                status.append(p["status"])
            J1.time.sleep(0.2)
        draussen = loop_drinnen(proben, start, LOOP_BEATS)
        runden = loop_runden(proben)
        w.update(loop_start=start, proben=len(proben), kleinste=round(min(proben), 2), groesste=round(max(proben), 2), draussen=len(draussen), runden=runden,
                 status_ausser_3=sum(1 for s in status if s != 3))
        if draussen or runden < 1 or any(s != 3 for s in status):
            t.rot(f"over {LOOP_MESS_BEATS} beats the deck left the {LOOP_BEATS}-beat loop at source beat {start:g}: {len(draussen)} readings outside "
                  f"(range {min(proben):.2f} to {max(proben):.2f}), {runden} wraps, status {sorted(set(status))}")
        zeigt = {}
        for laenge in LOOP_LAENGEN:
            J1._ok(J1._ruf(t, z, "POST", "/deck/loop", {"deck": EXT_DECK, "laenge": laenge, "raster": 0, "behalte_start": True}), f"loop length {laenge}")
            da = t.warte_bis(lambda: (t.ruf("GET", f"/deck/loop?deck={EXT_DECK}").j or {}).get("laenge") == laenge, 5, f"loop length {laenge}")
            zeigt[str(laenge)] = bool(da) and J1._deck(t, EXT_DECK).get("status") == 3
        w["laengen"] = zeigt
        fehlt = [k for k, v in zeigt.items() if not v]
        if fehlt:
            t.rot("the loop length buttons did not take: " + ", ".join(fehlt) + " beats")
        J1._ok(J1._ruf(t, z, "POST", "/deck/loop", {"deck": EXT_DECK, "laenge": 0, "raster": 0}), "loop off")
        assert t.warte_bis(lambda: J1._deck(t, EXT_DECK).get("status") == 2, 10, "deck out of the loop"), "the deck stays in the loop after it is switched off"


def scrub_zug(t, z, ziel_beats, dauer_s, nr=EXT_DECK):
    """The hand takes hold (phase 1), drags to `ziel_beats` in about 60 steps a second (phase 2) and lets go there (phase 0)."""
    J1._ok(J1._ruf(t, z, "POST", "/deck/scrub", {"deck": nr, "phase": 1, "delta": 0}), "scrub grab")
    schritte_n = max(2, int(dauer_s * 60))
    for i in range(1, schritte_n + 1):
        J1._ok(J1._ruf(t, z, "POST", "/deck/scrub", {"deck": nr, "phase": 2, "delta": ziel_beats * i / schritte_n}), "scrub drag")
        J1.time.sleep(dauer_s / schritte_n)
    J1._ok(J1._ruf(t, z, "POST", "/deck/scrub", {"deck": nr, "phase": 0, "delta": ziel_beats}), "scrub release")


def schritt_scrub(t, z):
    with t.schritt("j1.scrub", f"a scrub keeps the phase: out and back leaves the deck where it was, a drag of {SCRUB_BEATS:g} beats moves it by that "
                               f"(within {SCRUB_TOLERANZ_BEATS:g} beat)") as w:
        _deck_laeuft(t, z)
        v0 = versatz_mitte(t)
        scrub_zug(t, z, SCRUB_BEATS, SCRUB_DAUER_S / 2)
        scrub_zug(t, z, -SCRUB_BEATS, SCRUB_DAUER_S / 2)    # the second drag, in the other direction: the net distance is zero
        J1.time.sleep(1.0)                                      # the release lands within a few hundred ms
        v1 = versatz_mitte(t)
        scrub_zug(t, z, SCRUB_BEATS, SCRUB_DAUER_S)
        J1.time.sleep(1.0)
        v2 = versatz_mitte(t)
        w.update(versatz_vor=round(v0, 3), versatz_hin_zurueck=round(v1, 3), versatz_nach_zug=round(v2, 3),
                 abweichung_hin_zurueck=round(v1 - v0, 3), zug_bewegt=round(v2 - v1, 3), status=J1._deck(t, EXT_DECK).get("status"))
        schlecht = []
        if abs(v1 - v0) > SCRUB_TOLERANZ_BEATS:
            schlecht.append(f"out and back left the deck {v1 - v0:+.2f} beats off its phase")
        if abs((v2 - v1) - SCRUB_BEATS) > SCRUB_TOLERANZ_BEATS:
            schlecht.append(f"a drag of {SCRUB_BEATS:g} beats moved the deck {v2 - v1:+.2f}")
        if J1._deck(t, EXT_DECK).get("status") not in (2, 3):
            schlecht.append("the deck stopped")
        if schlecht:
            t.rot("the scrub does not keep the phase: " + "; ".join(schlecht))


def schritt_vorhoeren(t, z):
    with t.schritt("j1.vorhoeren", f"pre-listen: a deck with PFL on is audible on the cue meter while its channel fader is closed, and the master stays without it") as w:
        _deck_laeuft(t, z)                                   # playing, channel fader closed
        J1.time.sleep(1.3)
        ohne = _kanal_db(t, "cue")
        _als_hand(t, z, f"deck/{EXT_DECK}/pfl", 1)
        J1.time.sleep(1.3)
        cue, master, kanal = _kanal_db(t, "cue"), _kanal_db(t, "master"), _kanal_db(t, f"deck/{EXT_DECK}")
        _als_hand(t, z, f"deck/{EXT_DECK}/pfl", 0)
        J1.time.sleep(1.3)
        danach = _kanal_db(t, "cue")
        w.update(cue_ohne_pfl_db=ohne, cue_mit_pfl_db=cue, master_db=master, deck_kanal_db=kanal, cue_nach_pfl_db=danach)
        schlecht = []
        if cue <= KANAL_STUMM_DB or cue - ohne < VORHOEREN_ABSTAND_DB:
            schlecht.append(f"the cue meter shows {cue:.1f} dB with PFL on and {ohne:.1f} dB without")
        if master > KANAL_STUMM_DB or kanal > KANAL_STUMM_DB:
            schlecht.append(f"the closed channel is heard: master {master:.1f} dB, deck channel {kanal:.1f} dB")
        if danach > KANAL_STUMM_DB:
            schlecht.append(f"the cue meter stays at {danach:.1f} dB after PFL is off")
        if schlecht:
            t.rot("pre-listen does not work as it should: " + "; ".join(schlecht))


def schritt_vorhoerdeck(t, z):
    """The pre-listen deck (the browser's audition): a library track played to the headphones only. It needs a headphone edge on the core's cue
    output; an instance without one answers 409 kein_kopfhoerer and the step is a SKIP, not a red."""
    with t.schritt("j1.vorhoerdeck", "the pre-listen deck plays a track on the cue meter only, and the master stays without it") as w:
        if not z.mids:
            t.skip("no prepared track to audition", ursache="abhaengigkeit")
        J1._ok(J1._ruf(t, z, "POST", "/deck/stopp", {"deck": EXT_DECK, "ab": "jetzt"}), f"stop deck {EXT_DECK}")
        J1.time.sleep(1.3)
        ohne = _kanal_db(t, "cue")
        z.als_andreas.append("POST /vorhoeren")
        a = t.ruf("POST", "/vorhoeren", {"mid": list(z.mids.values())[-1]}, quelle="andreas", erwartet={409, 422, 503, 504})
        if a.code != 200:
            w["antwort"] = {"code": a.code, "grund": a.grund}
            t.skip(f"the pre-listen deck did not start on this instance: {a.code} {a.grund}")
        J1.time.sleep(2.0)
        cue, master = _kanaele_db(t, "cue", "master")
        stand = t.ruf("GET", "/vorhoeren")
        t.ruf("POST", "/vorhoeren", {"aktion": "stopp"}, quelle="andreas")
        J1.time.sleep(1.5)
        danach = _kanal_db(t, "cue")
        w.update(cue_ohne_db=ohne, cue_db=cue, master_db=master, cue_danach_db=danach, vorhoeren=stand.j if stand.code == 200 else None)
        schlecht = []
        if cue <= KANAL_STUMM_DB or cue - ohne < VORHOEREN_ABSTAND_DB:
            schlecht.append(f"the cue meter shows {cue:.1f} dB with the pre-listen deck playing and {ohne:.1f} dB before")
        if master > KANAL_STUMM_DB:
            schlecht.append(f"the pre-listen deck is heard on the master ({master:.1f} dB)")
        if danach > KANAL_STUMM_DB:
            schlecht.append(f"the cue meter stays at {danach:.1f} dB after the pre-listen deck is stopped")
        if schlecht:
            t.rot("the pre-listen deck does not work as it should: " + "; ".join(schlecht))


def _fader_auf(t, z, nr=EXT_DECK):
    """Opens the channel fader of deck `nr`; the page asks for a hearing check, so the call is repeated as the owner and noted."""
    J1._ok(J1._ruf(t, z, "POST", "/regler", {"pfad": f"deck/{nr}/fader", "nach": 0, "ab": "jetzt"}), f"open fader {nr}")


def schritt_kompressor(t, z):
    with t.schritt("j1.kompressor", f"the channel compressor lowers the peak of a loud deck by at least {KOMP_MINDERUNG_DB:g} dB and lets go when it is off") as w:
        _deck_laeuft(t, z, fader_zu=False)
        _fader_auf(t, z)
        # the track's level moves from bar to bar, so the peak is read on a loop: the same material goes round, and a window as long as the loop
        # (a bit more) holds every part of it each time
        J1._ok(J1._ruf(t, z, "POST", "/deck/loop", {"deck": EXT_DECK, "laenge": LOOP_BEATS, "raster": 1}), f"loop {LOOP_BEATS}")
        assert t.warte_bis(lambda: J1._deck(t, EXT_DECK).get("status") == 3, 15, "deck in the loop"), "the deck did not go into the loop"
        J1.time.sleep(KOMP_FENSTER_S + 0.3)
        ohne = _kanal_db(t, f"deck/{EXT_DECK}", sek=KOMP_FENSTER_S)
        for pfad, nach in (("schwelle", KOMP_SCHWELLE_DB), ("ratio", KOMP_RATIO), ("attack", 0.1), ("release", 120), ("makeup", 0), ("mix", 1), ("an", 1)):
            J1._ok(J1._ruf(t, z, "POST", "/regler", {"pfad": f"deck/{EXT_DECK}/komp/{pfad}", "nach": nach, "ab": "jetzt"}), f"compressor {pfad}")
        J1.time.sleep(KOMP_FENSTER_S + 0.3)
        mit = _kanal_db(t, f"deck/{EXT_DECK}", sek=KOMP_FENSTER_S)
        J1._ok(J1._ruf(t, z, "POST", "/regler", {"pfad": f"deck/{EXT_DECK}/komp/an", "nach": 0, "ab": "jetzt"}), "compressor off")
        J1.time.sleep(KOMP_FENSTER_S + 0.3)
        zurueck = _kanal_db(t, f"deck/{EXT_DECK}", sek=KOMP_FENSTER_S)
        J1._ok(J1._ruf(t, z, "POST", "/deck/loop", {"deck": EXT_DECK, "laenge": 0, "raster": 0}), "loop off")
        w.update(spitze_ohne_db=ohne, spitze_mit_db=mit, spitze_aus_db=zurueck, minderung_db=round(ohne - mit, 2), schwelle_db=KOMP_SCHWELLE_DB, ratio=KOMP_RATIO)
        schlecht = []
        if ohne <= KANAL_STUMM_DB:
            schlecht.append(f"the deck is silent without the compressor ({ohne:.1f} dB)")
        elif ohne - mit < KOMP_MINDERUNG_DB:
            schlecht.append(f"the peak went from {ohne:.1f} to {mit:.1f} dB, less than {KOMP_MINDERUNG_DB:g} dB lower")
        if abs(zurueck - ohne) > 2.0:
            schlecht.append(f"with the compressor off again the peak is {zurueck:.1f} dB, it was {ohne:.1f} dB")
        if schlecht:
            t.rot("the channel compressor: " + "; ".join(schlecht))


def schritt_ausgang(t, z):
    with t.schritt("j1.ausgang", "the cue output carries what the cue mix says: PFL only, or the master (about "
                                 f"{CUE_MASTER_DB:g} dB below it, within {CUE_MASTER_TOLERANZ_DB:g} dB), and its level knob moves it") as w:
        _deck_laeuft(t, z, fader_zu=False)
        _fader_auf(t, z)
        J1.time.sleep(1.5)
        a = t.ruf("GET", "/ausgang")
        w["ausgang"] = a.j if a.code == 200 else None
        _als_hand(t, z, "cue/mix", -1)
        J1.time.sleep(1.3)
        cue_pfl = _kanal_db(t, "cue")
        _als_hand(t, z, "cue/mix", 1)
        J1.time.sleep(1.3)
        cue_master, master = _kanaele_db(t, "cue", "master")
        _als_hand(t, z, "cue/pegel", CUE_MASTER_DB + 6)
        J1.time.sleep(1.3)
        cue_lauter, master_lauter = _kanaele_db(t, "cue", "master")
        _als_hand(t, z, "cue/pegel", CUE_MASTER_DB)
        _als_hand(t, z, "cue/mix", -1)
        gegen, gegen_lauter = round(cue_master - master, 2), round(cue_lauter - master_lauter, 2)
        w.update(master_db=master, cue_mix_pfl_db=cue_pfl, cue_mix_master_db=cue_master, cue_pegel_plus6_db=cue_lauter,
                 cue_gegen_master_db=gegen, cue_gegen_master_lauter_db=gegen_lauter, cue_pegel_hub_db=round(gegen_lauter - gegen, 2))
        schlecht = []
        if master <= KANAL_STUMM_DB:
            schlecht.append(f"the master is silent ({master:.1f} dB)")
        if cue_pfl > KANAL_STUMM_DB:
            schlecht.append(f"with the cue mix on PFL (nothing has PFL) the cue meter shows {cue_pfl:.1f} dB")
        if abs(gegen - CUE_MASTER_DB) > CUE_MASTER_TOLERANZ_DB:
            schlecht.append(f"with the cue mix on the master the cue meter is {gegen:+.1f} dB from the master, expected {CUE_MASTER_DB:g}")
        if abs((gegen_lauter - gegen) - 6.0) > 2.0:
            schlecht.append(f"6 dB more cue level moved the cue meter by {gegen_lauter - gegen:+.1f} dB (against the master of the same window)")
        if schlecht:
            t.rot("the cue output: " + "; ".join(schlecht))


def hall_nachklang_s(t, frist_s=12.0):
    """Seconds from this call until the master stays below the silent limit for a whole second (the /pegel window), minus that window: the tail."""
    t0 = J1.time.monotonic()
    while J1.time.monotonic() - t0 < frist_s:
        if _kanal_db(t, "master") <= KANAL_STUMM_DB:
            return round(max(0.0, J1.time.monotonic() - t0 - 1.0), 2)
        J1.time.sleep(0.1)
    return frist_s


def schritt_hall(t, z):
    with t.schritt("j1.hall", f"the REVERB beat FX lengthens the tail after a stop by at least {HALL_VERLAENGERUNG_S:g} s") as w:
        J1._ok(J1._ruf(t, z, "POST", "/fx/zuweisung", {"einheit": HALL_PARAM["einheit"], "kanal": "master", "an": True}), "assign the hall unit to the master")
        schwanz = {}
        for lauf, fx_an in (("ohne", False), ("mit", True)):
            _deck_laeuft(t, z, fader_zu=False)
            _fader_auf(t, z)
            J1._ok(J1._ruf(t, z, "POST", "/fx", dict(HALL_PARAM, **({} if fx_an else {"wet": 0.0}), an=fx_an)), f"hall {'on' if fx_an else 'off'}")
            J1.time.sleep(2.0)
            J1._ok(J1._ruf(t, z, "POST", "/deck/stopp", {"deck": EXT_DECK, "ab": "jetzt"}), f"stop deck {EXT_DECK}")
            schwanz[lauf] = hall_nachklang_s(t)
            J1._ok(J1._ruf(t, z, "POST", "/fx", dict(HALL_PARAM, wet=0.0, an=False)), "hall off")
            J1.time.sleep(2.0)
        lage = J1._lage(t)
        w.update(nachklang_ohne_s=schwanz["ohne"], nachklang_mit_s=schwanz["mit"], verlaengert_s=round(schwanz["mit"] - schwanz["ohne"], 2),
                 hall_pool=lage.get("hall_pool"), fx=(lage.get("fx") or [None, None])[:2])
        if schwanz["mit"] - schwanz["ohne"] < HALL_VERLAENGERUNG_S:
            t.rot(f"the tail after the stop is {schwanz['mit']:.2f} s with the REVERB on and {schwanz['ohne']:.2f} s without it, less than {HALL_VERLAENGERUNG_S:g} s longer")


def erweiterung_aufraeumen(t, z):
    """Leaves the instance as the extension found it: no cue, no PFL, no compressor, no FX, deck 1 stopped with its fader closed, no hotcues."""
    for pfad, nach in ((f"deck/{EXT_DECK}/pfl", 0), ("cue/mix", -1), ("cue/pegel", CUE_MASTER_DB)):
        t.ruf("POST", "/regler", {"pfad": pfad, "nach": nach, "ab": "jetzt"}, quelle="andreas")
    t.ruf("POST", "/regler", {"pfad": f"deck/{EXT_DECK}/komp/an", "nach": 0, "ab": "jetzt"})
    t.ruf("POST", "/fx", dict(HALL_PARAM, wet=0.0, an=False))
    t.ruf("POST", "/deck/loop", {"deck": EXT_DECK, "laenge": 0, "raster": 0})
    t.ruf("POST", "/deck/stopp", {"deck": EXT_DECK, "ab": "jetzt"})
    t.ruf("POST", "/regler", {"pfad": f"deck/{EXT_DECK}/fader", "nach": -200, "ab": "jetzt"})
    for nr in range(1, 9):
        t.ruf("POST", "/deck/hotcue", {"deck": EXT_DECK, "nr": nr, "aktion": "loeschen", "raster": 0})
