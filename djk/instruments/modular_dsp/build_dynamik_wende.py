#!/usr/bin/env python3
"""Builds the Dynamics Reverser device `fx-dynamik-wende` on the Baukasten block `kennlinie`, with its front panel.

Signal path: input cal (a step switch, 0 / -10 / -20 / -30 dB), then the `kennlinie` block (stereo linked), then output cal (0 / +10 / +20 / +30 dB).
The block reads its level from a high-pass copy of the calibrated signal (`eq` band 1, high-pass, 12 dB/oct) through its key inputs: the Bass cut
switch moves that corner from 20 Hz (no effect on the level) to 150 Hz and never touches the audio path. The block has no mix; Function runs the
curve from expansion (left) through constant gain (middle, the start), compression, infinite compression to reversal (right).

Knobs (Function is the slope code of the block: output slope above the threshold = 1 - Function; the range is chosen, see the device document):
    k1 Function     -3 .. +2, middle 0 (constant gain; +1 is infinite compression, +2 reversal with slope -1, -3 an expansion with slope 4)
    k2 Threshold    -60 .. 0 dB, start -20
    k3 Attack       0.1 .. 200 ms (log), start 5
    k4 Release      5 .. 1000 ms (log), start 100
    k5 Atten limit  1 .. 30 dB, start 20
    k6 Gain limit   1 .. 30 dB, start 12
    k7 Input cal    step 0..3 = 0 / -10 / -20 / -30 dB
    k8 Output cal   step 0..3 = 0 / +10 / +20 / +30 dB
    k9 Bass cut     0 / 1 (detector high-pass at 150 Hz)

Run after changing the tables:  python3 build_dynamik_wende.py   (writes demos/ and paneele/, deterministic).
"""
import pathlib

from build_modulation import graph, knob, panel, regler, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
NAME = "fx-dynamik-wende"
EIN_DB = [0, -10, -20, -30]
AUS_DB = [0, 10, 20, 30]
BASS_AUS_HZ = 20.0       # corner with the switch off: far under every bass note, the level the block sees is the full band
BASS_AN_HZ = 150.0       # corner with the switch on (not documented by the source; chosen)


def linear(db):
    return round(10 ** (db / 20), 9)


def stufenschalter(praefix, regler_id, nr, dbs):
    """a four-step selector: four constants through a `wahl` driven by the knob (position i/3 picks step i); returns (nodes, edges, out)"""
    kn = [regler(nr, regler_id, min=0, max=1, rastet=1),
          {"id": f"{praefix}w", "art": "wahl", "n": 4, "blende": 20}]
    kt = [{"von": f"{regler_id}.aus", "nach": f"{praefix}w.wahl"}]
    for i, db in enumerate(dbs):
        kn.append({"id": f"{praefix}{i}", "art": "konst", "wert": linear(db)})
        kt.append({"von": f"{praefix}{i}.aus", "nach": f"{praefix}w.e{i + 1}"})
    return kn, kt, f"{praefix}w.aus"


def dynamik_wende():
    namen = {1: "Function", 2: "Threshold", 3: "Attack", 4: "Release", 5: "Atten limit", 6: "Gain limit",
             7: "Input cal", 8: "Output cal", 9: "Bass cut"}
    kn = [{"id": "ein", "art": "eingang"},
          regler(1, "funktion", min=-3, max=2, mitte=0),
          regler(2, "schwelle", min=-60, max=0, mitte=-20),
          regler(3, "attack", min=0.1, max=200, log=1, mitte=5),
          regler(4, "release", min=5, max=1000, log=1, mitte=100),
          regler(5, "daempf_max", min=1, max=30, mitte=20),
          regler(6, "gain_max", min=1, max=30, mitte=12),
          regler(9, "basscut", min=0, max=1, rastet=1)]
    kt = []
    k1, t1, ci = stufenschalter("ci", "incal", 7, EIN_DB)
    k2, t2, co = stufenschalter("co", "outcal", 8, AUS_DB)
    kn += k1 + k2
    kt += t1 + t2
    # input cal
    kn += [{"id": "mil", "art": "mul"}, {"id": "mir", "art": "mul"}]
    kt += [{"von": "ein.l", "nach": "mil.a"}, {"von": "ein.r", "nach": "mir.a"}, {"von": ci, "nach": "mil.b"}, {"von": ci, "nach": "mir.b"}]
    # detector high-pass: corner = 20 Hz + 130 Hz * Bass cut
    kn += [{"id": "bm", "art": "mul", "b": BASS_AN_HZ - BASS_AUS_HZ}, {"id": "bf", "art": "add", "b": BASS_AUS_HZ},
           {"id": "dh", "art": "eq", "t1": 5, "s1": 0}]
    kt += [{"von": "basscut.aus", "nach": "bm.a"}, {"von": "bm.aus", "nach": "bf.a"}, {"von": "bf.aus", "nach": "dh.f1"},
           {"von": "mil.aus", "nach": "dh.l"}, {"von": "mir.aus", "nach": "dh.r"}]
    # the curve, level taken from the filtered copy
    kn += [{"id": "q", "art": "kennlinie", "key": 1}]
    kt += [{"von": "mil.aus", "nach": "q.l"}, {"von": "mir.aus", "nach": "q.r"}, {"von": "dh.l", "nach": "q.kl"}, {"von": "dh.r", "nach": "q.kr"},
           {"von": "funktion.aus", "nach": "q.funktion"}, {"von": "schwelle.aus", "nach": "q.schwelle"},
           {"von": "attack.aus", "nach": "q.attack"}, {"von": "release.aus", "nach": "q.release"},
           {"von": "daempf_max.aus", "nach": "q.daempf_max"}, {"von": "gain_max.aus", "nach": "q.gain_max"}]
    # output cal
    kn += [{"id": "mol", "art": "mul"}, {"id": "mor", "art": "mul"}, {"id": "aus", "art": "ausgang"}]
    kt += [{"von": "q.l", "nach": "mol.a"}, {"von": "q.r", "nach": "mor.a"}, {"von": co, "nach": "mol.b"}, {"von": co, "nach": "mor.b"},
           {"von": "mol.aus", "nach": "aus.l"}, {"von": "mor.aus", "nach": "aus.r"}]
    return namen, kn, kt


def panel_bauen():
    sek = [
        {"id": "kurve", "title": "CURVE", "cols": 2, "controls": [
            knob("funktion", "Function", 1, "raw", einheitlos=True),
            knob("schwelle", "Threshold", 2, "db")]},
        {"id": "zeit", "title": "TIME", "cols": 2, "controls": [knob("attack", "Attack", 3, "ms"), knob("release", "Release", 4, "ms")]},
        {"id": "grenzen", "title": "LIMITS", "cols": 2, "controls": [knob("daempf_max", "Atten limit", 5, "db"), knob("gain_max", "Gain limit", 6, "db")]},
        {"id": "eich", "title": "LEVEL", "cols": 2, "controls": [
            wahl_steuerung("incal", "Input cal", 7, ["0 dB", "-10 dB", "-20 dB", "-30 dB"], default=0),
            wahl_steuerung("outcal", "Output cal", 8, ["0 dB", "+10 dB", "+20 dB", "+30 dB"], default=0)]},
        {"id": "detektor", "title": "DETECTOR", "cols": 1, "controls": [
            {"id": "basscut", "type": "switch", "label": "Bass cut", "bind": {"param": "k9"}, "default": 0}]},
    ]
    return panel(NAME, "Dynamics Reverser", [["kurve", "zeit", "grenzen"], ["eich", "detektor"]], sek)


def main():
    namen, kn, kt = dynamik_wende()
    g = graph(NAME, namen, kn, kt)
    schreibe(HIER / "demos" / f"{NAME}.json", g)
    schreibe(HIER / "paneele" / f"{NAME}.json", panel_bauen())
    print(f"wrote {NAME}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
