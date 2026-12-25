#!/usr/bin/env python3
"""Builds the effect `fx-tape-dub`: a three head tape echo with a spring behind it, from existing blocks, with its front panel.

The stock had the parts on separate devices (Cypher Echo one head and no spring,`fx-multitap` no saturation, `fx-federtank` the spring alone);
this is the one box to ride by hand. Signal: mono sum of the input -> Send (close it and nothing new enters, the echoes go on: the dub throw) ->
three `delay` heads at one, two and three thirds of Time (Heads picks which play) -> the playing heads, averaged, go back in through low cut,
tone and a tape saturator (Feedback to the edge of self-oscillation, bounded by the saturator) -> a short wobbling line on the echo output (Wow)
-> spring (`feder`) on the echoes and the sent signal, high-passed -> Mix (0 = the input bit for bit; the dry signal stays at full level up to
Mix 50 %, the echo is at full level from there on).

Time is free and follows the tempo: at 0.75 beats (the middle) the heads sit on the 16th, 8th and dotted 8th. Turning it bends the pitch of
what is on the tape, as a tape machine does. The wow line sits behind the loop, never inside it: a line inside adds its own delay to every
repeat, and the echo falls behind the beat. At Wow 0 its length is 0, so the repeats sit on the grid to the sample.

Run after changing the tables:  python3 build_tape_dub.py   (writes demos/ and paneele/, deterministic).
"""
from build_modulation import graph, knob, main_aus, panel, regler, wahl_steuerung
from build_shift_echo import MIX_MITTE, trocken_nass

NAME = "fx-tape-dub"
NAMEN = {1: "Time", 2: "Feedback", 3: "Send", 4: "Heads", 5: "Tone", 6: "Spring", 7: "Mix", 8: "Drive", 9: "Wow", 10: "Low cut"}
HEADS = ["1", "2", "1+2", "3", "2+3", "1+3", "All"]   # the middle of the knob is head 3 alone
SETS = [(1,), (2,), (1, 2), (3,), (2, 3), (1, 3), (1, 2, 3)]


def baue():
    kn = [{"id": "ein", "art": "eingang"}]
    kt = []

    def n(id_, art, **w):
        kn.append({"id": id_, "art": art, **w})
        return id_

    def k(von, nach, verz=False):
        kt.append({"von": von, "nach": nach, **({"verzoegerung": 1} if verz else {})})

    def zwei(id_, art, a, b):
        n(id_, art)
        for port, v in (("a", a), ("b", b)):
            if isinstance(v, str):
                k(v, f"{id_}.{port}")
            else:
                kn[-1][port] = v
        return f"{id_}.aus"

    def mul(id_, a, b):
        return zwei(id_, "mul", a, b)

    def add(id_, a, b):
        return zwei(id_, "add", a, b)

    def r(nr, id_, **w):
        kn.append(regler(nr, id_, **w))
        return f"{id_}.aus"

    time = r(1, "time", min=0.1875, max=3, log=1, mitte=0.75)
    feedback = r(2, "feedback", min=0, max=0.98, mitte=0.6)
    send = r(3, "send", min=0, max=2, mitte=1.0)
    heads = r(4, "heads", min=0, max=1)
    tone = r(5, "tone", min=700, max=9000, log=1, mitte=2800)
    spring = r(6, "spring", min=0, max=1, mitte=0.3)
    mix = r(7, "mix", min=0, max=1, mitte=MIX_MITTE)
    drive = r(8, "drive", min=0, max=24, mitte=7)
    drive_ag = r(8, "drive_ag", min=1, max=0.063096, log=1, mitte=0.446684)   # 1 / gain of the saturator's input
    wow = r(9, "wow", min=0, max=1, mitte=0.25)
    lowcut = r(10, "lowcut", min=40, max=800, log=1, mitte=160)

    # what goes onto the tape
    mono = mul("mono", add("mono_s", "ein.l", "ein.r"), 0.5)
    sent = mul("sent", mono, send)
    n("tape_in", "add")
    k(sent, "tape_in.a")
    # three heads at Time/3, 2*Time/3 and Time (beats)
    head = []
    for h in (1, 2, 3):
        z = mul(f"t{h}", time, round(h / 3, 6))
        n(f"d{h}", "delay", fb=0.0, mix=1.0, max=4000, daempf=0, glatt=160, zeit_beats=1)
        k("tape_in.aus", f"d{h}.l")
        k("tape_in.aus", f"d{h}.r")
        k(z, f"d{h}.zeit")
        head.append(add(f"h{h}", f"d{h}.l", mul(f"h_neg{h}", "tape_in.aus", -1)))

    def wahltafel(id_, werte):
        n(id_, "wahl", n=len(SETS), blende=12)
        for i, v in enumerate(werte):
            n(f"{id_}_k{i}", "konst", wert=v)
            k(f"{id_}_k{i}.aus", f"{id_}.e{i + 1}")
        k(heads, f"{id_}.wahl")
        return f"{id_}.aus"

    # the playing heads averaged (the loop gain stays the Feedback knob whatever the combination), then made louder by sqrt(n)
    teile = []
    for h in (1, 2, 3):
        g = wahltafel(f"g{h}", [round(1 / len(s), 6) if h in s else 0.0 for s in SETS])
        teile.append(mul(f"hg{h}", head[h - 1], g))
    mean = add("mean", add("mean12", teile[0], teile[1]), teile[2])
    laut = wahltafel("laut", [round(len(s) ** 0.5, 6) for s in SETS])

    # the loop: low cut, tone, saturator
    n("hp", "svf", reso=0.0)
    k(mean, "hp.x")
    k(lowcut, "hp.cutoff")
    n("lp", "svf", reso=0.08)
    k("hp.hp", "lp.x")
    k(tone, "lp.cutoff")
    n("sat", "saett")
    k("lp.tp", "sat.x")
    k(drive, "sat.antrieb")
    taped = mul("taped", "sat.aus", drive_ag)
    k(mul("fbk", taped, feedback), "tape_in.b", verz=True)

    # wow and flutter on what comes off the tape: a short line whose length wobbles, 0 at Wow 0, up to 6 ms at the end
    n("lfo_w", "lfo", form=0, takt=0)
    n("rate_w", "konst", wert=0.55)
    k("rate_w.aus", "lfo_w.rate")
    n("lfo_f", "lfo", form=0, takt=0)
    n("rate_f", "konst", wert=6.3)
    k("rate_f.aus", "lfo_f.rate")
    wob = add("wob", "lfo_w.aus", mul("flut", "lfo_f.aus", 0.12))
    ms = mul("wow_ms", mul("wow_a", add("wow_up", wob, 1.12), wow), 2.6)
    n("wl", "leitung", max=12, zeit=0)
    k(mul("echo_dry", taped, laut), "wl.x")
    k(ms, "wl.zeit")
    echo = "wl.aus"

    # spring: wet part only, high-passed, on the echoes and a bit of the sent signal
    spring_in = add("spring_in", echo, mul("spring_send", sent, 0.5))
    n("spr", "feder", mix=1.0, decay=2.6, spannung=0.5, hoch=3800, tief=220, nass=2.4, federn=3)
    k(spring_in, "spr.l")
    k(spring_in, "spr.r")
    spring_neg = mul("spring_neg", spring_in, -1)
    dry_g, wet_g = trocken_nass(n, k, mix)
    n("aus", "ausgang")
    for s in ("l", "r"):
        sw = add(f"sw_{s}", f"spr.{s}", spring_neg)
        n(f"shp_{s}", "svf", cutoff=200, reso=0.0)
        k(sw, f"shp_{s}.x")
        wet = add(f"wet_{s}", echo, mul(f"spg_{s}", f"shp_{s}.hp", spring))
        add(f"sum_{s}", mul(f"tr_{s}", f"ein.{s}", dry_g), mul(f"nass_{s}", wet, wet_g))
        k(f"sum_{s}.aus", f"aus.{s}")

    p = panel(NAME, "Tape Dub", [["tape", "heads"], ["tone", "out"]], [
        {"id": "tape", "title": "TAPE", "cols": 3, "schema": "fx-tape-dub.tape", "controls": [
            knob("time", "Time", 1, "raw", unit="beat"),
            knob("feedback", "Feedback", 2, "percent"),
            knob("send", "Send", 3, "percent")]},
        {"id": "heads", "title": "HEADS", "cols": 4, "schema": "fx-tape-dub.heads", "controls": [
            wahl_steuerung("heads", "Heads", 4, HEADS, default=3, span=3),
            knob("wow", "Wow", 9, "percent")]},
        {"id": "tone", "title": "TONE", "cols": 3, "schema": "fx-tape-dub.tone", "controls": [
            knob("tone", "Tone", 5, "hz"),
            knob("lowcut", "Low cut", 10, "hz"),
            knob("drive", "Drive", 8, "db")]},
        {"id": "out", "title": "OUT", "cols": 2, "schema": "fx-tape-dub.out", "controls": [
            knob("spring", "Spring", 6, "percent"),
            knob("mix", "Mix", 7, "percent")]},
    ])
    return graph(NAME, NAMEN, kn, kt), p


def main():
    main_aus({NAME: baue})


if __name__ == "__main__":
    main()
