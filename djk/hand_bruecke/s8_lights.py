# s8_lights.py: what the lights of the S8 show, from the state of the bridge (`bridge` is the Bruecke). Which pads glow in which
# colour follows what a pad does now, as the pad mirror on the screen does; a key is bright when what it stands for is on, dim when
# it does something, dark when it does nothing. Which byte lights which key is data (s8_leds.json, written by the probe);
# s8_led.py builds the reports. The device is only used by run().
import os
import time

import konsole
import s8_deckkeys
import s8_desk
import s8_fx
import s8_led
import s8_loopdeck
import s8_places
import s8_view as s8_sicht

CARD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "s8_leds.json")
FX_COLOUR = (120, 220, 90)     # the effects of the list, on the pads and on the screen


def _dim(colour):
    return tuple(int(c * s8_loopdeck.DIMM) for c in colour)


def fx_list_colours(fields, shift):
    """The eight pads while FX SELECT is held: the effects (with SHIFT those after the first eight), the chosen one bright."""
    first = s8_loopdeck.PADS if shift else 0
    out = []
    for pad in range(s8_loopdeck.PADS):
        art = first + pad + 1
        if fields is None or art not in s8_fx.ART_WORD:
            out.append(s8_loopdeck.AUS)
        else:
            out.append(FX_COLOUR if art == fields["art"] else _dim(FX_COLOUR))
    return out


def pad_colours(bridge, side):
    """8 RGB values for the pads of `side`, None for the hot cue colours of the side's deck."""
    sicht, mode = bridge.sicht[side], bridge.mode(side)
    if sicht.scenes:  # REMIX held: the pads are the scenes
        half = bridge.loops[side].haelfte if bridge.keys.shift.get(side) else None
        return s8_loopdeck.szene_farben(bridge.stand.get("session"), half)
    if mode == "loops":  # the cells of the visible row pair
        view = bridge.loops[side]
        if view.slice:
            return s8_loopdeck.slice_led_farben(view, bridge.loopdeck.deck(side), bridge.loopdeck.beat_jetzt())
        return s8_loopdeck.led_farben(view, bridge.loopdeck.deck(side), time.time())
    if sicht.fx_list:
        return fx_list_colours(bridge.fx.unit(side), bridge.keys.shift.get(side))
    if mode in s8_places.KINDS:  # the patterns of the shown machine or SEQ deck
        return s8_places.lights(s8_places.shown_pads(bridge, side, mode), time.time())
    if mode != "deck" or bridge.desk.empty(sicht.deck):
        return [s8_loopdeck.AUS] * s8_loopdeck.PADS  # pads do nothing in a place view or on a deck without a track: dark
    if sicht.freeze:  # rolls and jumps, a held roll bright
        return [s8_deckkeys.HOLD_COLOUR[kind] if (side, pad) in bridge.rolls else _dim(s8_deckkeys.HOLD_COLOUR[kind])
                for pad, (_, kind, _) in zip(s8_loopdeck.PAD_NOTEN, s8_deckkeys.HOLD_PADS)]
    return None


def _fx_keys(bridge, side, mode):
    """The four keys above the screen: the layers in the loop player, else FX ON, FX HERE, 1 BAR (the fourth: throw_level)."""
    if mode == "loops":
        view = bridge.loops[side]
        layers = s8_loopdeck.SCHICHTEN[4:] if bridge.keys.shift.get(side) else s8_loopdeck.SCHICHTEN[:4]
        return [layers[n] == view.schicht if n < len(layers) else None for n in range(4)]
    fields = bridge.fx.unit(side)
    if fields is None:
        return [None] * 4
    channels = bridge.fx.channels(side)
    here = channels == {konsole.PLACE_STRIPS[bridge.sicht[side].place - 1]}
    bar = bridge.fx.bar_state(side)
    sounds = bool(fields["an"]) and s8_fx.audible(channels, bridge.stand.get("session"))
    return [sounds, here, bool(bar) if bar or not fields["an"] else None, None]


def throw_level(bridge, side):
    """The fourth key above a screen outside the loop player: dim = hold it and the shown place goes into the echo, bright while held."""
    return bridge.throws.holds(f"{'left' if side == 1 else 'right'}_fx_4")


def key_levels(bridge, side):
    """{card name: True bright, False dim, None dark} of the keys of one side."""
    sicht, keys, mode = bridge.sicht[side], bridge.keys, bridge.mode(side)
    deck = sicht.deck
    state = bridge.deck_state(deck)
    studio = bridge.stand.get("studio")
    loops, library = mode == "loops", bridge.library.is_open(side)
    away = loops or library or sicht.place != deck   # HOTCUE and BACK lead somewhere
    looping = bool(state.get("loop"))
    recording = studio is not None and any(s8_sicht.order_place(o) == sicht.place for o in studio.open_orders())
    status = int(state.get("status") or 0)
    blink = keys.waits(deck, status, bridge.jetzt()) and int(time.time() * 4) % 2 == 0   # a start that waits for the downbeat
    levels = {
        "play": status >= 2 or blink, "cue": False, "sync": bool(keys.sync.get(deck)), "shift": bool(keys.shift.get(side)),
        "flux": bool(studio and studio.slip_on(deck)), "loop": looping, "loop_ring": looping, "hotcue": away,
        "back": True if away else None, "remix": sicht.scenes, "deck": loops, "capture": recording,
        "freeze": bridge.loops[side].slice if loops else sicht.freeze, "edit": False if library else None,
        "fx_select": None if loops else sicht.fx_list,
    }
    for n, level in enumerate(_fx_keys(bridge, side, mode), 1):
        levels[f"fx_{n}"] = level
    if not loops:
        levels["fx_4"] = throw_level(bridge, side)
    if loops:  # the keys under the screen mute the tracks of the half; lit: the track is heard
        tracks = ((bridge.loopdeck.deck(side) or {}).get("spuren") or [])[:s8_loopdeck.HALF]
        on = [not t.get("mute") for t in tracks] + [None] * (s8_loopdeck.HALF - len(tracks))
    else:
        stems = bridge.has_stems(deck) is not False
        on = [not keys.is_muted(deck, n) if stems else None for n in range(1, len(s8_deckkeys.STEMS) + 1)]
    for n, level in enumerate(on, 1):
        levels[f"on_{n}"] = level
    if bridge.desk.empty(deck):  # no track: nothing to start, loop or slip
        levels.update(play=None, cue=None, loop=None, flux=levels["flux"] or None)
        if not loops:            # the LOOP knob is dead too (in the loop player it steps the grid), and there is no stem to mute
            levels.update(loop_ring=None)
            levels.update({f"on_{n}": None for n in range(1, len(s8_deckkeys.STEMS) + 1)})
    shown = bridge.desk.kind(side)
    if shown:   # the hands work on the shown machine or SEQ deck
        levels.update(s8_desk.lamps(bridge.desk.view(side, shown, studio), int(time.time() * 4) % 2 == 0))
    per_side = len(s8_sicht.LETTERS) // 2
    for i in range(len(s8_sicht.LETTERS)):
        name = f"screen_{'left' if i < per_side else 'right'}_{i % per_side + 1}"
        levels[name] = not loops and sicht.place == i + 1
    return levels


def mixer_levels(bridge):
    """{card name: bright or dim} of the FX keys of the mixer channels: bright where the unit takes the channel."""
    if bridge.fx.unit(1) is None:
        return {}
    channels = {u: bridge.fx.channels(u) for u in s8_fx.UNITS}
    return {f"fx_{u}_{letter}": strip in channels[u] for letter, strip in s8_deckkeys.MIXER_STRIPS.items() for u in s8_fx.UNITS}


def run(bridge, usb, ende, hz=10.0, card=CARD):
    """The light thread of the S8: one report per deck section and, when the card names mixer keys, one for the mixer. A report
    goes out only when it changed."""
    try:
        karte = s8_led.lade_karte(card)
    except (OSError, ValueError) as e:
        bridge.log("S8 button LEDs off:", e)
        karte = None
    sent = {}

    def send(report):
        if sent.get(report[0]) != report:
            usb.senden(report)
            sent[report[0]] = report

    while not ende.is_set() and not bridge.stop.is_set():
        bridge.desk.follow()   # a track loaded from elsewhere: the faders are stem faders again before the hand moves one
        cues = bridge.stand.get("cues") or {}
        for rid, side in ((0x80, 1), (0x81, 2)):
            send(s8_led.deck_report(rid, set(cues.get(bridge.sicht[side].deck) or {}), pad_colours(bridge, side),
                                    key_levels(bridge, side), karte))
        if karte and karte["mixer"]:
            send(s8_led.mixer_report(mixer_levels(bridge), karte))
        ende.wait(1.0 / hz)
