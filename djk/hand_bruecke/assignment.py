# assignment.py: the controls the bridge handles in code (S8 pads, loop buttons, encoders, touch strips, APC20 rows 3 to 5,
# the whole Maschine MK2). They appear in no mapping file, so the bridge publishes them as bruecke.json in the controller
# folder and the register can list them. No device, no network.
import json
import os
import sys
import tempfile
from pathlib import Path

import konsole
import s8_deckkeys
import s8_desk
import s8_fx
import s8_loopdeck
import s8_places
import s8_view as s8_sicht

# folder of the kern's controller files (same rule as controllerOrdner in djk/ui/paths.ts, default instance)
ORDNER = Path(os.path.expanduser("~/.config/cypherdj/controller"))
DATEI = ORDNER / "bruecke.json"


# the keys the bridge owns on every view: pads, loop, DECK, SYNC, the keys under and around the screens, HOTCUE, REMIX, BACK,
# FREEZE, FLUX, CAPTURE, EDIT, the two encoder presses, FX SELECT and the four fx buttons
EIGEN_NOTEN = (*s8_loopdeck.PAD_NOTEN, 15, 19, s8_deckkeys.NOTE_SYNC, *s8_deckkeys.NOTES_UNDER_SCREEN, *s8_sicht.NOTE_DISPLAY,
               s8_sicht.NOTE_HOTCUE, s8_sicht.NOTE_REMIX, s8_sicht.NOTE_BACK, s8_deckkeys.NOTE_FREEZE, s8_deckkeys.NOTE_FLUX,
               s8_deckkeys.NOTE_CAPTURE, s8_deckkeys.NOTE_EDIT, s8_deckkeys.NOTE_BROWSE_PRESS, s8_deckkeys.NOTE_LOOP_PRESS,
               s8_deckkeys.NOTE_FX_SELECT, *s8_loopdeck.FX_NOTEN)


def faengt_ab(kanal, note, shift=False, modus=None, desk=False):
    """True for the S8 notes the bridge handles itself on the left and right deck sections (channels 13, 14): pads 20..27, loop
    button 15, DECK button 19, SYNC, the buttons under the screen (35..38) and around it (40..47), HOTCUE, REMIX, BACK, FREEZE,
    FLUX, CAPTURE, FX SELECT and the fx buttons (30..34), CUE with SHIFT; PLAY with SHIFT while the side shows a place that is
    not its deck (`modus` of s8_sicht.mode); PLAY and CUE while the side works on a machine or SEQ deck because its deck holds no
    track (`desk`, s8_desk.py). Everything else is forwarded as MIDI."""
    if kanal not in (13, 14):
        return False
    if note in EIGEN_NOTEN or desk and note in (s8_deckkeys.NOTE_PLAY, s8_deckkeys.NOTE_CUE):
        return True
    if shift and note == s8_deckkeys.NOTE_PLAY and modus in (*s8_places.KINDS, *s8_sicht.OTHER_PLACE_MODES):
        return True
    return shift and note == s8_deckkeys.NOTE_CUE


def _e(geraet, quelle, ziel, art):
    return {"geraet": geraet, "quelle": quelle, "ziel": ziel, "art": art, "weg": "seite"}


def belegung():
    """One entry per physical control handled in code, and per meaning where the screen changes it (S8, APC20, MK2)."""
    import mk2  # lazily: needs numpy and Pillow
    out = []
    for d, seite in ((1, "left"), (2, "right")):
        for deck in s8_sicht.DECKS_OF_SIDE[d]:  # the keys of the side's deck: A or C left, B or D right
            wahl = "" if deck == d else f", deck {s8_sicht.LETTERS[deck - 1]} chosen"
            for p in range(1, 9):
                out.append(_e("s8", f"{seite} pad {p}{wahl}", f"deck/{deck}/hotcue/{p}", "taste"))
            out.append(_e("s8", f"{seite} loop button{wahl}", f"deck/{deck}/loop", "taste"))
            out.append(_e("s8", f"{seite} loop encoder{wahl}", f"deck/{deck}/loop_laenge", "relativ"))
            out.append(_e("s8", f"{seite} loop encoder press{wahl}", f"deck/{deck}/loop", "taste"))
            out.append(_e("s8", f"{seite} touch strip{wahl}", f"deck/{deck}/scrub", "beruehrung"))
            out.append(_e("s8", f"{seite} screen encoder 1{wahl}", f"deck/{deck}/loop_laenge", "relativ"))
            out.append(_e("s8", f"{seite} screen encoder 2{wahl}", f"deck/{deck}/nudge", "relativ"))
            out.append(_e("s8", f"{seite} screen encoder 4{wahl}", f"deck/{deck}/sprung", "relativ"))
            out.append(_e("s8", f"{seite} sync button{wahl}", f"deck/{deck}/play_on_bar", "taste"))
            out.append(_e("s8", f"{seite} shift + cue button{wahl}", f"deck/{deck}/to_start", "taste"))
            out.append(_e("s8", f"{seite} freeze button, deck view{wahl}", f"deck/{deck}/roll", "taste"))
            out.append(_e("s8", f"{seite} flux button{wahl}", f"deck/{deck}/slip", "taste"))
            out.append(_e("s8", f"{seite} shift + loop encoder{wahl}", f"deck/{deck}/loop_move", "relativ"))
            for n, stem in enumerate(s8_deckkeys.STEMS, 1):
                out.append(_e("s8", f"{seite} on button {n}, deck view{wahl}", f"deck/{deck}/stem/{stem}/mute", "taste"))
        for n, knob in s8_fx.KNOBS.items():   # the beat FX unit of the side
            out.append(_e("s8", f"{seite} fx knob {n}", f"fx/{d}/{knob}", "absolut"))
        out.append(_e("s8", f"{seite} fx button 1", f"fx/{d}/an", "taste"))
        out.append(_e("s8", f"{seite} fx button 2", f"view/{d}/fx_here", "taste"))
        out.append(_e("s8", f"{seite} fx button 3", f"fx/{d}/one_bar", "taste"))
        out.append(_e("s8", f"{seite} fx select button", f"fx/{d}/art", "taste"))
        out.append(_e("s8", f"{seite} screen encoder 3", f"view/{d}/zoom", "relativ"))
        out.append(_e("s8", f"{seite} browse encoder", f"view/{d}/library", "relativ"))   # loop player: the row pair
        out.append(_e("s8", f"{seite} browse encoder press", f"view/{d}/library/load", "taste"))
        out.append(_e("s8", f"{seite} capture button, library", f"view/{d}/library/load", "taste"))
        out.append(_e("s8", f"{seite} edit button, library", f"view/{d}/library/listen", "taste"))
        out.append(_e("s8", f"{seite} deck button", f"ansicht/{d}", "taste"))
        for n in range(1, len(s8_loopdeck.ON_NOTEN) + 1):
            out.append(_e("s8", f"{seite} on button {n}", f"loopplayer/{seite}/mute/{n}", "taste"))
        for n in range(1, len(s8_loopdeck.FX_NOTEN) + 1):
            out.append(_e("s8", f"{seite} fx button {n}, loop player", f"loopplayer/{seite}/schicht/{n}", "taste"))
        out.append(_e("s8", f"{seite} freeze button", f"loopplayer/{seite}/slice", "taste"))
        out.append(_e("s8", f"{seite} capture button", f"loopplayer/{seite}/laden", "taste"))
        out.append(_e("s8", f"{seite} capture button, place view", f"view/{d}/record", "taste"))
        for kind, word in (("machine", "machine view"), ("seq", "SEQ view")):   # the pads are the patterns of the shown place
            for n in range(1, len(s8_loopdeck.PAD_NOTEN) + 1):
                out.append(_e("s8", f"{seite} pad {n}, {word}", f"view/{d}/{kind}/pattern/{n}", "taste"))
        out.append(_e("s8", f"{seite} freeze button, machine view", f"view/{d}/machine/fill", "taste"))
        out.append(_e("s8", f"{seite} shift + play button, machine or SEQ view", f"view/{d}/place/play", "taste"))
        out.append(_e("s8", f"{seite} browse encoder, machine or SEQ view", f"view/{d}/place/page", "relativ"))
        bare = "machine or SEQ view with an empty deck"   # s8_desk.py: the hands work on the shown place
        out.append(_e("s8", f"{seite} play button, {bare}", f"view/{d}/place/play", "taste"))
        for n in range(1, s8_desk.BANK + 1):
            out.append(_e("s8", f"{seite} fader {n}, {bare}", f"view/{d}/place/level/{n}", "absolut"))
            out.append(_e("s8", f"{seite} on button {n}, {bare}", f"view/{d}/place/mute/{n}", "taste"))
        out.append(_e("s8", f"{seite} loop encoder, {bare}", f"view/{d}/place/bank", "relativ"))
        for p, letter in enumerate(s8_sicht.LETTERS, 1):  # the eight keys around the screen: left of it A to D, right E to H
            taste = f"{seite} screen button {'left' if p <= 4 else 'right'} {(p - 1) % 4 + 1}"
            out.append(_e("s8", taste, f"view/{d}/{letter}", "taste"))
            out.append(_e("s8", f"{taste} + shift", f"{konsole.PLACE_STRIPS[p - 1]}/pfl", "taste"))
        out.append(_e("s8", f"{seite} hotcue button", f"view/{d}/home", "taste"))
        out.append(_e("s8", f"{seite} back button", f"view/{d}/home", "taste"))
        out.append(_e("s8", f"{seite} remix button", f"view/{d}/scenes", "taste"))
        for n in range(1, len(s8_loopdeck.PAD_NOTEN) + 1):
            out.append(_e("s8", f"{seite} pad {n}, remix held", f"loopplayer/scene/{n}", "taste"))
        for n, (_, row) in enumerate(s8_sicht.STRIP_DIALS, 1):
            out.append(_e("s8", f"{seite} screen encoder {n}, place view", f"view/{d}/dial/{row}", "relativ"))
    for letter, strip in s8_deckkeys.MIXER_STRIPS.items():
        out.append(_e("s8", f"mixer crossfader switch {letter.upper()}", f"{strip}/xseite", "taste"))
        for unit in s8_fx.MIXER_KEYS.values():
            out.append(_e("s8", f"mixer fx button {unit} {letter.upper()}", f"fx/{unit}/kanal/{strip}", "taste"))
    out.append(_e("s8", "mixer tempo knob", "tempo", "relativ"))
    for d in range(1, konsole.PLAYERS + 1):   # transport and hot cue rows: the deck players only (E to H have no player)
        for zeile, ziel in ((3, f"deck/{d}/hotcue/1"), (4, f"deck/{d}/hotcue/2"), (5, f"deck/{d}/loop")):
            out.append(_e("apc20", f"clip row {zeile} column {d}", ziel, "taste"))
    for i, (kanal, _, _) in enumerate(mk2.PLAETZE):
        out.append(_e("mk2", f"group_{'abcdefgh'[i]}", kanal, "taste"))
    for n in range(1, 9):
        out.append(_e("mk2", f"top_{n}", f"seite/{n}", "taste"))
    for n in range(1, 9):
        out.append(_e("mk2", f"encoder_{n}", f"<kanal>/bk/<seite*8+{n}>", "relativ"))
    # groovebox controls (docs/controller/mk2.md): the pads are tracks, the buttons switch mode, page and transport
    for n in range(1, 17):
        out.append(_e("mk2", f"pad_{n}", f"groovebox/spur/{n}", "taste"))
    for quelle, ziel in (("step", "groovebox/modus/step"), ("select", "groovebox/spur_waehlen"), ("pad_mode", "groovebox/modus/pad"),
                         ("step_left", "groovebox/seite/zurueck"), ("step_right", "groovebox/seite/vor"),
                         ("play", "groovebox/start_stopp"), ("restart", "groovebox/neustart"), ("control", "groovebox/pult_umschalten")):
        out.append(_e("mk2", quelle, ziel, "taste"))
    return out


def schreibe(pfad):
    """Write the table atomically as {version, geraet, eintraege}. False (and a log line) when the folder is unwritable."""
    pfad = Path(pfad)
    tmp = None
    try:
        daten = {"version": 1, "geraet": "bruecke", "eintraege": belegung()}
        pfad.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=pfad.parent, prefix=pfad.name + ".", suffix=".tmp")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(daten, f, indent=1)
            f.write("\n")
        os.replace(tmp, pfad)
        return True
    except Exception as e:  # never raises: the bridge must start without the register file
        print("belegung: cannot write", pfad, e, file=sys.stderr, flush=True)
        if tmp:
            try:
                os.unlink(tmp)
            except OSError:
                pass
        return False
