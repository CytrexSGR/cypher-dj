"""Journey J3 extension step `j3.take`: two recorded takes over the same bars, a comp of one bar from each, audition, undo.

Takes come from recording an internal input twice over the same two bars (the real user path, no hardware): pass A plays a kick sound,
pass B a hi-hat sound. The sound source is `quelle_suchen`: it has to be one that sounds while a PRODUCTION project is open. Strudel does not
(`POST /strudel` answers 409 kein_liveprojekt, the module sits in the live container), and neither do the loop decks and modules (live container).
The only recordable inputs left are the players of the container strips (pad/1, pad/2), which need a library track. The tour library is empty on
purpose, so `quelle_suchen` makes its own: it writes two generated WAVs (a kick track and a hat track, `quelle_wav`) into a folder of the tour
output, registers the folder as a library source, prepares both tracks in the workshop and loads the one a pass needs on place C (pad/1). The main lane holds the last pass (hats in both bars). `comp_waehlen` then takes bar 1 from the kick take, and the
export of the main lane has to show it: low band over high band (`rel`) is high in bar 1 and low in bar 2. Undo restores the lane, redo the comp.
The step is wired into `j3.schritte` by the slice wiring task, not here.
"""
import array
import contextlib
import math
import os
import random
import sys
import time
import wave
from pathlib import Path

from tour import j3 as J3

sys.path.append(str(Path(__file__).resolve().parents[2] / "contract"))
import pult_table as pult_tabelle  # noqa: E402  (generated from djk/contract/pult.json)

KICK, HAT = "kick", "hat"
TAKTE = 2                              # bars per pass
BEATS = TAKTE * 4                      # 8 beats
COMP_BIS_BEAT = 4                      # the comp covers bar 1
REL_VOR_MAX_DB = 0.0                   # before the comp both bars are hats: low minus high band stays below this
REL_ABSTAND_MIN_DB = 12.0              # after the comp bar 1 (kick) over bar 2 (hats), low minus high band
STILLE_GRENZE_DB = -60.0               # a bar whose peak is not above this counts as silent
RAND_S = 0.5                           # margin after the nominal length of a pass before the recording is stopped
SCHLAF = time.sleep                    # the tests replace it


def _takt_s(tempo):
    return 4 * 60.0 / tempo


class Quelle:
    """A sound source a production project can record: `eingang` is the track input, `spiele(art)` starts the sound (KICK or HAT), `still()` ends it."""
    eingang = None

    def spiele(self, art):
        raise NotImplementedError

    def still(self):
        raise NotImplementedError


RATE = 48000
QUELL_TEMPO = 120                      # tempo the generated tracks are written at
QUELL_TAKTE = 16                       # bars per generated track: longer than a pass plus the lead-in bar plus the wait for the next bar
KICK_HZ, KICK_S = 55.0, 0.25           # kick: decaying sine
HAT_S = 0.05                           # hat: differenced noise burst
PLACE_C = pult_tabelle.PLACE_NUMBERS[pult_tabelle.PLACE_IDS.index("C")]   # the take is recorded from place C
PLATZ = pult_tabelle.player_of_place(PLACE_C)   # its player (deck 3 today): laden, deck_start and /lage decks address players
if PLATZ is None:
    raise RuntimeError("j3.take: place C has no player in djk/contract/pult.json (container C, key player); the take needs a track player")
EINGANG = {"art": "intern", "name": pult_tabelle.strip_of_place(PLACE_C)}   # the container strip of place C (pad/1 today)
KATALOG_FRIST_S = 120
VORBEREITEN_FRIST_S = 200


class QuelleFehler(Exception):
    """The source could not be made: the step goes red with this text (it is a defect, not a missing dependency)."""


def quelle_wav(art, takte=QUELL_TAKTE, tempo=QUELL_TEMPO, rate=RATE):
    """Pure: the samples (mono floats) of the generated track. KICK puts a kick on every beat, HAT a closed hat on every eighth note; `takte` bars at `tempo`."""
    beat = int(round(rate * 60.0 / tempo))
    n = takte * 4 * beat
    x = [0.0] * n
    if art == KICK:
        burst = [0.9 * math.sin(2 * math.pi * KICK_HZ * i / rate) * math.exp(-i / rate * 18) for i in range(int(rate * KICK_S))]
        schritt = beat
    else:
        rng = random.Random(3)
        roh = [rng.uniform(-1, 1) for _ in range(int(rate * HAT_S) + 1)]
        burst = [(roh[i + 1] - roh[i]) * 0.5 * math.exp(-i / rate * 120) for i in range(len(roh) - 1)]
        schritt = beat // 2
    for a in range(0, n, schritt):
        for i, v in enumerate(burst[:n - a]):
            x[a + i] += v
    return x


def schreibe_quelle(pfad, art, **kw):
    """Writes `quelle_wav` as a 16-bit stereo WAV."""
    x = quelle_wav(art, **kw)
    pcm = array.array("h")
    for v in x:
        q = max(-32767, min(32767, int(v * 32767)))
        pcm.extend((q, q))
    with wave.open(str(pfad), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(kw.get("rate", RATE))
        w.writeframes(pcm.tobytes())


class PadQuelle(Quelle):
    """The container player of place C: a pass loads the track of its sound on deck 3 and starts it on the next bar (the deck is closed: the recording
    input taps the player, the fader stays down)."""
    eingang = EINGANG

    def __init__(self, hand, material):
        self.hand, self.material = hand, material           # material: {KICK: id, HAT: id} of the prepared tracks

    ZUSTAND_FRIST_S = 20.0

    def spiele(self, art):
        self.still()
        r = self.hand.rufe("laden", {"deck": PLATZ, "material_id": self.material[art]})
        if r.get("_fehler"):
            raise QuelleFehler(f"laden refused: {r.get('grund') or r.get('fehler') or r}")
        # The page answers deck_start only once the core has reported the deck (status 1 in /lage, else 409 kein_kernstand): laden returns when the
        # load is sent, not when it is done. Waiting for the report is the precondition; a report that never comes is a finding of its own.
        ende = time.monotonic() + self.ZUSTAND_FRIST_S
        stand = None
        while True:
            lage = self.hand.rufe("lage")
            stand = next((d for d in (lage.get("decks") or []) if d.get("deck") == PLATZ), None)
            if stand and (stand.get("status") or 0) >= 1 and str(stand.get("material_id")) == str(self.material[art]):
                break
            if time.monotonic() > ende:
                raise QuelleFehler(f"deck {PLATZ} did not report the loaded track within {self.ZUSTAND_FRIST_S:.0f} s after laden: /lage reads {stand}")
            SCHLAF(0.5)
        r = self.hand.rufe("deck_start", {"deck": PLATZ, "ab": "takt"})
        if r.get("_fehler"):
            raise QuelleFehler(f"deck_start refused: {r.get('grund') or r.get('fehler') or r}")

    def still(self):
        # an empty deck has no core state yet: the page answers kein_kernstand before it could answer deck_leer, so that is an empty deck as well
        self.hand.rufe("deck_stopp", {"deck": PLATZ}, erwartet={"deck_leer", "nicht_laeuft", "deck_steht", "kein_kernstand"})


def _ruht(t):
    a = t.ruf("GET", "/bibliothek/stand")
    j = a.j or {}
    bau = j.get("letzter_bau") or {}
    return a.code == 200 and j.get("phase") == "ruht" and bau.get("rc") == 0 and bau.get("dateien") is not None


def _treffer(t, art, ordner):
    """The catalogue row of a generated track: its material_id. Read from the page's catalogue browse (`/stoebern?typ=track`), like j1 does:
    the hand tool `bibliothek` searches the mediathek, which a test instance does not have (503 mediathek_fehlt)."""
    a = t.ruf("GET", "/stoebern?typ=track&limit=200")
    if a.code != 200 or not isinstance(a.j, dict):
        return None
    wurzel = os.path.realpath(str(ordner))
    for e in a.j.get("treffer") or []:
        if os.path.realpath(e.get("ordner") or "") == wurzel and e.get("name") == f"takequelle_{art}":
            return e.get("material_id")
    return None


def quelle_suchen(t, hand):
    """The sound source for the two passes: two generated tracks in the tour library, prepared by the workshop and played by place C (pad/1).
    Raises QuelleFehler when a step of that road fails (the step goes red: the road is what the row proves). The tests replace this function."""
    ordner = Path(t.ausgabe) / "take_quelle"
    ordner.mkdir(parents=True, exist_ok=True)
    for art in (KICK, HAT):
        schreibe_quelle(ordner / f"takequelle_{art}.wav", art)
    a = t.ruf("POST", "/bibliothek/quellen/dazu", {"pfad": str(ordner), "typ": "track"})
    if not a.ok:
        raise QuelleFehler(f"the library refused the folder (code {a.code})")
    if not t.warte_bis(lambda: _ruht(t), KATALOG_FRIST_S, "the catalogue at rest"):
        raise QuelleFehler(f"the catalogue did not reach rest within {KATALOG_FRIST_S} s")
    material = {}
    for art in (KICK, HAT):
        mid = _treffer(t, art, ordner)
        if not mid:
            raise QuelleFehler(f"the library does not list the generated {art} track")
        v = hand.rufe("vorbereiten", {"material_id": mid}, timeout=VORBEREITEN_FRIST_S)
        if v.get("_fehler") or v.get("status") not in ("neu", "vorhanden"):
            raise QuelleFehler(f"the workshop did not prepare the {art} track: {' '.join(str(x) for x in (v.get('status'), v.get('grund')) if x) or v}")
        b = hand.rufe("bestand", {"suche": "takequelle", "max": 50}).get("eintraege") or []
        eig = next((e.get("material_id") for e in b if art in str(e.get("titel") or "").lower()), None)
        if not eig:
            raise QuelleFehler(f"the prepared {art} track is not in the loadable stock")
        material[art] = eig
    return PadQuelle(hand, material)


def _voll(t, spur_id):
    """The full track of the open project (main lane clips and take lanes) from the page: (clips of the main lane, take lanes) or None."""
    a = t.ruf("GET", "/proj/aktuell")
    j = a.j if isinstance(a.j, dict) else {}
    s = J3._spur({"projekt": j.get("projekt") or {}}, spur_id)
    if s is None:
        return None
    haupt = sorted(((c.get("id"), c.get("start_beat")) for c in s.get("clips") or []), key=lambda e: (e[1], str(e[0])))
    return haupt, list(s.get("takes") or [])


def _echte_takes(takes):
    """Take lanes in order, without the Original lane (it carries `art`)."""
    return [x for x in takes if x.get("art") is None]


def _lauf(t, hand, quelle, art, tempo):
    """One recording pass over the armed track. True when the take was saved, False with the step red."""
    quelle.spiele(art)
    SCHLAF(_takt_s(tempo))                                   # one bar, so the pattern is playing when the take starts
    a = hand.rufe("proj_aufnahme", {"aktion": "start", "von_beat": 0})
    if a.get("_fehler"):
        t.rot(J3._grund(a), werkzeug="proj_aufnahme", **({"abbruch_grund": a["grund"]} if a.get("grund") else {}))
        return False
    SCHLAF(BEATS * 60.0 / tempo + RAND_S)
    b = hand.rufe("proj_aufnahme", {"aktion": "stopp"})
    if not J3._gut(t, b, "proj_aufnahme"):
        return False
    fehl = [x for x in b.get("takes") or [] if isinstance(x, dict) and x.get("fehler")]
    if fehl:
        t.rot(str(fehl[0]["fehler"]), werkzeug="proj_aufnahme")
        return False
    return True


def _bars(x, tempo):
    n = int(round(48000 * _takt_s(tempo)))
    return [x[k * n:(k + 1) * n] for k in range(TAKTE)]


def _rel(takt):
    return J3.band_db(takt, 30, 150) - J3.band_db(takt, 5000, 16000)


def take(t, hand, z):
    with t.schritt("j3.take", "two takes over the same bars, comp one bar from each, audition, undo: the export plays the comp"):
        try:
            quelle = quelle_suchen(t, hand)
        except QuelleFehler as e:
            t.rot("quelle_nicht_gebaut", text=str(e))
            return
        if quelle is None:
            t.skip("no sound source a production project can record: Strudel streams sit in the live container (POST /strudel is refused with "
                   "kein_liveprojekt) and the container players need a library track, the tour library is empty",
                   sitzung="J3", ursache="abhaengigkeit")
        if not J3._gut(t, hand.rufe("proj_neu", {"name": f"{z['name']}-take"}), "proj_neu"):
            return
        try:
            _durchlauf(t, hand, quelle)
        except QuelleFehler as e:
            t.rot("quelle_nicht_gebaut", text=str(e))
        finally:
            with contextlib.suppress(Exception):
                hand.rufe("proj_transport", {"aktion": "stopp"})
            with contextlib.suppress(Exception):
                quelle.still()


def _durchlauf(t, hand, quelle):
    r = hand.rufe("proj_aendern", {"label": "Takes track", "befehle": [{"befehl": "spur_neu", "art": "audio", "name": "Takes"}]})
    if not J3._gut(t, r, "proj_aendern"):
        return
    lage = hand.rufe("proj_lage")
    spuren = (lage.get("projekt") or {}).get("spuren") or []
    sid = next((s["id"] for s in spuren if s.get("name") == "Takes"), None)
    assert sid, "the project holds no track Takes afterwards"
    tempo = float((lage.get("projekt") or {}).get("tempo_bpm") or 120)
    schleife = (lage.get("projekt") or {}).get("loop") or {}
    befehle = [{"befehl": "spur_aendern", "spur_id": sid, "arm": True, "eingang": quelle.eingang}]
    if schleife.get("an"):
        befehle.append({"befehl": "loop_setzen", "an": False, "von_beat": schleife.get("von_beat", 0), "bis_beat": schleife.get("bis_beat", BEATS)})
    if not J3._gut(t, hand.rufe("proj_aendern", {"label": "Arm for recording", "befehle": befehle}), "proj_aendern"):
        return

    for art in (KICK, HAT):
        if not _lauf(t, hand, quelle, art, tempo):
            return
    quelle.still()
    if not J3._gut(t, hand.rufe("proj_aendern", {"label": "Disarm", "befehle": [{"befehl": "spur_aendern", "spur_id": sid, "arm": False}]}), "proj_aendern"):
        return

    sp = J3._spur(hand.rufe("proj_lage"), sid) or {}
    zahl = int(sp.get("takes_zahl") or 0)
    voll = _voll(t, sid)
    echte = _echte_takes(voll[1]) if voll else []
    t.werte(takes_zahl=zahl)
    if zahl < 2 or len(echte) < 2:
        t.rot("zu_wenig_takes", takes_zahl=zahl, take_lanes=len(echte))
        return
    take1 = echte[0]["id"]
    haupt_nach_aufnahme = voll[0]

    # audition: the take plays instead of the comp, the audition is not part of the project
    r = hand.rufe("take_vorhoeren", {"spur_id": sid, "take_id": take1})
    if not J3._gut(t, r, "take_vorhoeren"):
        return
    gesetzt = (hand.rufe("proj_lage").get("vorhoeren") or {}).get(sid) == take1
    if gesetzt:
        if not J3._gut(t, hand.rufe("take_vorhoeren", {"spur_id": sid, "take_id": None}), "take_vorhoeren"):
            return
        gesetzt = sid not in (hand.rufe("proj_lage").get("vorhoeren") or {})
    t.werte(vorhoeren_ok=gesetzt)
    if not gesetzt:
        t.rot("vorhoeren_nicht_gesetzt")
        return

    _, x_vor = J3._fx_export(t, hand, 0, BEATS)
    if x_vor is None:
        return
    takte_vor = _bars(x_vor, tempo)
    rel_vor = [round(_rel(k), 1) for k in takte_vor]
    t.werte(rel_vor_db=rel_vor)
    if any(J3.spitze_db(k) <= STILLE_GRENZE_DB for k in takte_vor):
        t.rot("export_stumm", spitze_db=[round(J3.spitze_db(k), 1) for k in takte_vor])
        return
    if not all(v < REL_VOR_MAX_DB for v in rel_vor):
        t.rot("vorher_nicht_hats", rel_vor_db=rel_vor)
        return

    r = hand.rufe("proj_aendern", {"label": "Comp bar 1 from take 1", "befehle": [
        {"befehl": "comp_waehlen", "spur_id": sid, "take_id": take1, "von_beat": 0, "bis_beat": COMP_BIS_BEAT}]})
    if not J3._gut(t, r, "proj_aendern"):
        return
    haupt_comp = _voll(t, sid)[0]
    _, x_nach = J3._fx_export(t, hand, 0, BEATS)
    if x_nach is None:
        return
    takte_nach = _bars(x_nach, tempo)
    rel_nach = [round(_rel(k), 1) for k in takte_nach]
    t.werte(rel_nach_db=rel_nach)
    if any(J3.spitze_db(k) <= STILLE_GRENZE_DB for k in takte_nach):
        t.rot("export_stumm", spitze_db=[round(J3.spitze_db(k), 1) for k in takte_nach])
        return
    if rel_nach[0] - rel_nach[1] < REL_ABSTAND_MIN_DB:
        t.rot("comp_nicht_im_audio", abstand_db=round(rel_nach[0] - rel_nach[1], 1), mindestens_db=REL_ABSTAND_MIN_DB)
        return

    if not J3._gut(t, hand.rufe("proj_undo"), "proj_undo"):
        return
    zurueck = _voll(t, sid)[0] == haupt_nach_aufnahme
    if zurueck:
        if not J3._gut(t, hand.rufe("proj_redo"), "proj_redo"):
            return
        zurueck = _voll(t, sid)[0] == haupt_comp and haupt_comp != haupt_nach_aufnahme
    t.werte(undo_ok=zurueck)
    if not zurueck:
        t.rot("undo_stellt_nicht_her")
