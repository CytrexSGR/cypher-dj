# s8_led.py: S8 LED reports. This module holds the probe that lights one report byte at a time (to find the button LEDs
# by eye); the device is only opened inside probe_lauf, never at import.
import json
import threading
import time

# OUT report id -> total length in bytes (byte 0 is the report id)
LED_BERICHT_LAENGE = {0x80: 119, 0x81: 119, 0x82: 74}


def einzel_bericht(bericht, offset, wert):
    """One OUT report with exactly one byte set: byte 0 = report id, byte `offset` = `wert`, all others 0."""
    if bericht not in LED_BERICHT_LAENGE:
        raise ValueError(f"unknown LED report {bericht!r}")
    laenge = LED_BERICHT_LAENGE[bericht]
    if not 1 <= offset < laenge:
        raise ValueError(f"offset {offset} outside 1..{laenge - 1} for report 0x{bericht:02x}")
    if not 0 <= wert <= 255:
        raise ValueError(f"value {wert} outside 0..255")
    b = bytearray(laenge)
    b[0] = bericht
    b[offset] = wert
    return bytes(b)


def probe_offsets(spec):
    """'58,59,60,65-68' -> sorted unique offsets."""
    teile = [t.strip() for t in str(spec).split(",") if t.strip()]
    if not teile:
        raise ValueError("no offsets given")
    aus = set()
    for t in teile:
        try:
            if "-" in t:
                von, bis = (int(x) for x in t.split("-", 1))
                if bis < von:
                    raise ValueError(f"reversed range {t!r}")
                aus.update(range(von, bis + 1))
            else:
                aus.add(int(t))
        except ValueError as e:
            if "reversed" in str(e):
                raise
            raise ValueError(f"bad offset text {t!r}") from None
    return sorted(aus)


# -- deck state on the LEDs --------------------------------------------------------------------------------------------

FARBE = {0x80: (0, 190, 220), 0x81: (240, 150, 30)}  # left = deck A, right = deck B (as on the screens)
PAD_BYTES = 25                                       # bytes 1..24 of a deck report are the eight pads
MIXER_REPORT = 0x82


def lade_karte(pfad):
    """Read s8_leds.json: {"version": 2, "hell", "gedimmt", "deck": {key name: [byte offsets]}, "mixer": {name: [offsets]}}. The
    offsets of a deck section count the same in reports 0x80 and 0x81. A key the card does not name stays dark."""
    with open(pfad, encoding="utf-8") as f:
        k = json.load(f)
    if not isinstance(k, dict) or k.get("version") != 2:
        raise ValueError(f"{pfad}: unsupported version")
    for key in ("hell", "gedimmt", "deck", "mixer"):
        if key not in k:
            raise ValueError(f"{pfad}: missing key {key!r}")
    for section, first, report in (("deck", PAD_BYTES, 0x80), ("mixer", 1, MIXER_REPORT)):
        for name, offsets in k[section].items():
            if not all(isinstance(o, int) and first <= o < LED_BERICHT_LAENGE[report] for o in offsets):
                raise ValueError(f"{pfad}: {section} {name!r} has an offset outside the report")
    return k


def _keys(frame, levels, karte, section):
    """Bright (True), dim (False) or dark (None, or not named) for every key the card knows."""
    for name, offsets in karte[section].items():
        level = levels.get(name)
        value = 0 if level is None else karte["hell" if level else "gedimmt"]
        for o in offsets:
            frame[o] = value


def deck_report(bericht, gesetzt, pad_farben, levels, karte):
    """One full 119-byte LED report of a deck section: pads 1..8 and, with a card, the keys of `levels`. `pad_farben` (8 RGB
    triples, from s8_lights.pad_colours) replaces the hot cue colours. A report carries every LED of the section, so pads and keys
    always go out together."""
    frame = bytearray(LED_BERICHT_LAENGE[bericht])
    frame[0] = bericht
    for p in range(8):
        if pad_farben is not None:
            frame[1 + 3 * p:4 + 3 * p] = bytes(min(255, max(0, int(c))) for c in pad_farben[p])
            continue
        hell = 1.0 if (p + 1) in gesetzt else 0.06
        frame[1 + 3 * p:4 + 3 * p] = bytes(int(c * hell) for c in FARBE[bericht])
    if karte is not None:
        _keys(frame, levels, karte, "deck")
    return bytes(frame)


def mixer_report(levels, karte):
    """The LED report of the mixer section (0x82)."""
    frame = bytearray(LED_BERICHT_LAENGE[MIXER_REPORT])
    frame[0] = MIXER_REPORT
    _keys(frame, levels, karte, "mixer")
    return bytes(frame)


def probe_lauf(log, bericht, offsets, wert, sekunden):
    """Claim the S8 as the bridge does, send the `f3 01` handshake and light each offset for `sekunden`, then zero it.

    Returns 0, or 2 when the interface cannot be claimed. Arguments are validated before any device is touched."""
    for o in offsets:
        einzel_bericht(bericht, o, wert)
    import nidrv
    import s8_usb
    dev = nidrv.find_ni(0x1370)
    if not dev:
        log("S8: not found")
        return 2
    try:
        t = nidrv.UsbfsTransport(dev, 5, ep_in=0x84, ep_out=0x03, in_size=256)
    except (OSError, RuntimeError) as e:
        log("S8: cannot claim interface 5:", e)
        return 2
    stop = threading.Event()
    try:
        usb = s8_usb.S8Usb(t, log)
        usb.senden(bytes([0xF3, 0x01]))

        def lesen():  # the report loop also flushes the OUT queue
            try:
                for _ in usb.berichte(stop):
                    pass
            except OSError as e:
                log("S8: read ended:", e)
        th = threading.Thread(target=lesen, daemon=True)
        th.start()
        for o in offsets:
            log(f"LED report 0x{bericht:02x} offset {o} value {wert}")
            usb.senden(einzel_bericht(bericht, o, wert))
            time.sleep(sekunden)
            usb.senden(einzel_bericht(bericht, o, 0))
        time.sleep(0.2)
    finally:
        stop.set()
        t.close()
    return 0
