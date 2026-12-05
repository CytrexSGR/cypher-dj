#!/usr/bin/env python3
"""Builds the Cypher Fine Pitch `fx-feinpitch`: two fine pitch shifters, voice A up to +50 cent and voice B down to -50 cent, each with its own
delay and its own feedback loop, one shared modulator, a tone filter, a level balance between the voices, a doubler (Flex) and a dry/wet mix,
with its front panel. Built from existing blocks only: `tonhoehe` (two copies, splice search on), `leitung`, `delay` (beat synced), `wahl`,
`svf`, `saett`, `lfo`.

Signal flow:  in (mono sum) -> + feedback -> shifter -> delay -> tone filter -> level -> side.  Voice A is the left side, voice B the right side,
the dry input stays as it is on both sides. The tone filter output returns through a saturator and the Feedback gain to the shifter input, so every
round trip moves the pitch on by the voice's interval (a dive when it is flat, a climb when it is sharp). Pitch Mix balances the two levels,
Mix blends the stereo input with the voices.
Delay: Tempo Sync Off = a delay line in milliseconds (0..2000), Sync = the Delay knob picks a note value at the host tempo (six zones of the knob:
1/16, 1/8, 1/8 dotted, 1/4, 1/4 dotted, 1/2).
Modulation: one sine, Mod Depth in cent, A moves with it and B against it, both around their own interval.
Flex: held on it doubles the interval of both voices (a 30 ms ramp).
Run after changing the tables:  python3 build_feinpitch.py   (writes demos/ and paneele/, deterministic).
Ranges are chosen, not measured, except Pitch (0..50 cent) and Delay (0..2000 ms).
"""
import pathlib

from build_modulation import graph, knob, mischung, panel, regler, schreibe, wahl_steuerung
from build_pitch_roh import konst

HIER = pathlib.Path(__file__).parent
FENSTER = 50              # ms, the window of the shifters (a half window of 25 ms holds whole cycles of 440 Hz and its multiples of 40 Hz)
NOTEN = [("1/16", 0.25), ("1/8", 0.5), ("1/8 dotted", 0.75), ("1/4", 1.0), ("1/4 dotted", 1.5), ("1/2", 2.0)]   # (name, beats)
SYNC_MAX = 3000           # ms, buffer of the beat synced delays (1/2 note down to 40 BPM)
LEISE = 0.9999            # the level balance keeps a voice at full level over half of the knob: the centre value is just below 1 (regler needs min, mitte, max strictly ordered)


def stimme(u, cent_q, kn, kt):
    """One voice `u` ('a' or 'b'). `cent_q` = the port with the voice's shift in cent. Its summing node is `<u>s` (input a: the mono input, b: the
    return), its tone filter is `<u>tn` (output `tp`), the saturated return `<u>fb`, the signal before the level `<u>tn.tp`."""
    p = u
    kn += [{"id": f"{p}s", "art": "add"}, {"id": f"{p}t", "art": "tonhoehe", "koepfe": 2, "deglitch": 1, "fenster": FENSTER, "mix": 1},
           {"id": f"{p}le", "art": "leitung", "max": 2000, "glatt": 15}]
    kt += [{"von": "mo.aus", "nach": f"{p}s.a"}, {"von": f"{p}s.aus", "nach": f"{p}t.x"}, {"von": cent_q, "nach": f"{p}t.cent"},
           {"von": f"{p}t.aus", "nach": f"{p}le.x"}, {"von": f"delay{p}.aus", "nach": f"{p}le.zeit"}]
    # the synced delays: each returns its input plus the echo (mix 1), so the echo alone is the selected output minus the input
    for i, (_, beats) in enumerate(NOTEN):
        kn.append({"id": f"{p}d{i}", "art": "delay", "takt": beats, "fb": 0, "mix": 1, "max": SYNC_MAX, "daempf": 0, "pingpong": 0})
        kt += [{"von": f"{p}t.aus", "nach": f"{p}d{i}.l"}, {"von": f"{p}t.aus", "nach": f"{p}d{i}.r"}, {"von": f"{p}d{i}.l", "nach": f"{p}nw.e{i + 1}"}]
    kn += [{"id": f"{p}nw", "art": "wahl", "n": len(NOTEN), "blende": 20}, {"id": f"{p}ng", "art": "mul", "b": -1}, {"id": f"{p}ec", "art": "add"},
           {"id": f"{p}sw", "art": "wahl", "n": 2, "blende": 20}]
    kt += [{"von": f"pos{p}.aus", "nach": f"{p}nw.wahl"}, {"von": f"{p}t.aus", "nach": f"{p}ng.a"},
           {"von": f"{p}nw.aus", "nach": f"{p}ec.a"}, {"von": f"{p}ng.aus", "nach": f"{p}ec.b"},
           {"von": f"{p}le.aus", "nach": f"{p}sw.e1"}, {"von": f"{p}ec.aus", "nach": f"{p}sw.e2"}, {"von": "sync.aus", "nach": f"{p}sw.wahl"}]
    # tone: a low-pass on the voice (after the delay), the return is taken behind it
    kn += [{"id": f"{p}tn", "art": "svf", "reso": 0}, {"id": f"{p}sa", "art": "saett"}, {"id": f"{p}fb", "art": "mul"}, {"id": f"w{p}", "art": "mul"}]
    kt += [{"von": f"{p}sw.aus", "nach": f"{p}tn.x"}, {"von": "tone.aus", "nach": f"{p}tn.cutoff"},
           {"von": f"{p}tn.tp", "nach": f"{p}sa.x"}, {"von": f"{p}sa.aus", "nach": f"{p}fb.a"}, {"von": "feedback.aus", "nach": f"{p}fb.b"},
           {"von": f"{p}fb.aus", "nach": f"{p}s.b", "verzoegerung": 1},
           {"von": f"{p}tn.tp", "nach": f"w{p}.a"}, {"von": f"g{p}.aus", "nach": f"w{p}.b"}]


def feinpitch():
    namen = {1: "Mix", 2: "Pitch Mix", 3: "Pitch A", 4: "Pitch B", 5: "Delay A", 6: "Delay B", 7: "Mod Depth", 8: "Mod Rate", 9: "Feedback", 10: "Tone",
             11: "Flex", 12: "Tempo Sync"}
    kn = [{"id": "ein", "art": "eingang"}, {"id": "aus", "art": "ausgang"},
          regler(1, "mix", min=0, max=1),
          # Pitch Mix: two regler on knob 2 give the two levels, A full up to the centre and falling to 0 at the top, B the other way round
          regler(2, "ga", min=1, max=0, mitte=LEISE), regler(2, "gb", min=0, max=1, mitte=LEISE),
          regler(3, "pitcha", min=0, max=50, mitte=12), regler(4, "pitchb", min=0, max=50, mitte=12),
          regler(5, "delaya", min=0, max=2000, mitte=100), regler(6, "delayb", min=0, max=2000, mitte=100),
          # the same knobs 5 and 6 as a 0..1 position, for the note value of the synced delays
          regler(5, "posa", min=0, max=1), regler(6, "posb", min=0, max=1),
          regler(7, "depth", min=0, max=25, mitte=5), regler(8, "rate", min=0.05, max=8, log=1, mitte=1),
          regler(9, "feedback", min=0, max=0.95, mitte=0.3), regler(10, "tone", min=200, max=20000, log=1, mitte=3000),
          regler(11, "flex", min=0, max=1), regler(12, "sync", min=0, max=1)]
    kt = []
    # mono sum of the input
    kn += [{"id": "ms", "art": "add"}, {"id": "mo", "art": "mul", "b": 0.5}]
    kt += [{"von": "ein.l", "nach": "ms.a"}, {"von": "ein.r", "nach": "ms.b"}, {"von": "ms.aus", "nach": "mo.a"}]
    # Flex: a switch (ramp of 30 ms) that makes the interval factor 1 or 2
    kn += [konst("k0", 0.0), konst("k1", 1.0), {"id": "fw", "art": "wahl", "n": 2, "blende": 30}, {"id": "fx", "art": "add", "b": 1}]
    kt += [{"von": "k0.aus", "nach": "fw.e1"}, {"von": "k1.aus", "nach": "fw.e2"}, {"von": "flex.aus", "nach": "fw.wahl"}, {"von": "fw.aus", "nach": "fx.a"}]
    # modulation: one sine in cent, A with it, B against it, added to the interval (B's interval is negative)
    kn += [{"id": "lfo", "art": "lfo", "form": 0}, {"id": "md", "art": "mul"}, {"id": "mn", "art": "mul", "b": -1}]
    kt += [{"von": "rate.aus", "nach": "lfo.rate"}, {"von": "lfo.aus", "nach": "md.a"}, {"von": "depth.aus", "nach": "md.b"}, {"von": "md.aus", "nach": "mn.a"}]
    kn += [{"id": "ia", "art": "mul"}, {"id": "ib", "art": "mul"}, {"id": "ibn", "art": "mul", "b": -1}, {"id": "ca", "art": "add"}, {"id": "cb", "art": "add"}]
    kt += [{"von": "pitcha.aus", "nach": "ia.a"}, {"von": "fx.aus", "nach": "ia.b"}, {"von": "pitchb.aus", "nach": "ib.a"}, {"von": "fx.aus", "nach": "ib.b"},
           {"von": "ib.aus", "nach": "ibn.a"}, {"von": "ia.aus", "nach": "ca.a"}, {"von": "md.aus", "nach": "ca.b"},
           {"von": "ibn.aus", "nach": "cb.a"}, {"von": "mn.aus", "nach": "cb.b"}]
    # the voices; the level of voice A is the regler `ga`, of voice B `gb` (the Pitch Mix pair)
    for u, q in (("a", "ca.aus"), ("b", "cb.aus")):
        stimme(u, q, kn, kt)
    mischung(kn, kt, {"l": "wa.aus", "r": "wb.aus"})
    p = panel("fx-feinpitch", "Fine Pitch", [["pitch", "delays"], ["modsec", "loop", "outsec"]], [
        {"id": "pitch", "title": "PITCH", "cols": 4, "controls": [
            knob("pitcha", "Pitch A", 3, "raw", unit="cent"), knob("pitchb", "Pitch B", 4, "raw", unit="cent"),
            knob("pmix", "Pitch Mix", 2, "percent"), {"id": "flex", "type": "switch", "label": "Flex", "bind": {"param": "k11"}, "default": 0}]},
        {"id": "delays", "title": "DELAY", "cols": 3, "controls": [
            knob("delaya", "Delay A", 5, "ms", default=0.15), knob("delayb", "Delay B", 6, "ms", default=0.22),
            wahl_steuerung("sync", "Tempo Sync", 12, ["Off", "Sync"], default=0)]},
        {"id": "modsec", "title": "MOD", "cols": 2, "controls": [knob("depth", "Mod Depth", 7, "raw", unit="cent", default=0.3), knob("rate", "Mod Rate", 8, "hz")]},
        {"id": "loop", "title": "LOOP", "cols": 2, "controls": [knob("feedback", "Feedback", 9, "percent", default=0), knob("tone", "Tone", 10, "hz", default=1)]},
        {"id": "outsec", "title": "OUT", "cols": 1, "controls": [knob("mix", "Mix", 1, "percent")]},
    ])
    return graph("fx-feinpitch", namen, kn, kt), p


GERAETE = {"fx-feinpitch": feinpitch}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
