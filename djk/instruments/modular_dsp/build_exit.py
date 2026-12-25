#!/usr/bin/env python3
"""Builds the device `fx-exit`, one key to leave a track: from the next bar line the sound leaves within 1, 2, 4 or 8 bars in one of four
ways and ends in silence; letting go brings the dry sound back on the next beat. Existing blocks only (sh, lfo, wahl, delay, fdn, svf).

The key. `beat` samples the key on every beat. `held` samples it shortly after every bar line (1/64 beat, so that a beat sample on the bar
line itself is already in) and, while `beat` says the key is up, at once: its trigger is held high then, so the release is read on that beat.
So `held` rises on a bar line and falls on a beat.

The run. `p` goes 0..1 over Bars from the rising edge of `held` and then stays at 1; `q` goes 0..1 over the first bar.

The sound, per side:
  input x (1 - A (1 - g)) + loop -> one beat of delay; `echo` = what comes back. With g = 0 (way Echo) the line is closed to the input when
  the run starts, so the last beat goes round: echo -> high-pass -> low-pass -> Feedback -> back into the line, thinner every time. Feedback
  there is 0.55 .. 0.97 per beat (nothing can pile up: the line is closed); in the other ways it is a throw on top, 0 .. 0.7.
  input x g + echo x level -> plus a room (fdn) -> high-pass 24 dB -> low-pass 24 dB -> (Radio: to mono) -> the fade of the way
  output = input x (1 - A Mix) + that x A Mix          A = `held` with a 6 ms edge

Resting (A = 0) the output is the input, bit for bit. Every knob has a `vorgabe` equal to the panel default: a graph loaded without its
panel has the key up.

Run after changing the tables:  python3 build_exit.py   (writes demos/ and paneele/, deterministic).
"""
from build_modulation import graph, knob, main_aus, panel, wahl_steuerung
from build_motion import Net

NAME = "fx-exit"
BARS = ["1", "2", "4", "8"]
WAYS = ["Echo", "Wash", "Sink", "Radio"]
NAMES = {1: "Go", 2: "Bars", 3: "Way", 4: "Low cut", 5: "Feedback", 6: "Space", 7: "Tone", 8: "Mix"}
# start positions: index of a selector, knob position of a knob
BARS_START, WAY_START = 2, 0
LOWCUT_START, FEEDBACK_START, SPACE_START, TONE_START, MIX_START = 0.5, 0.7, 0.4, 0.5, 1.0
HINT = "Hold: the sound leaves from the next bar and ends silent. Let go: back on the next beat."
BLEND = 30          # ms: riding Way crossfades
TOP = 18000.0       # Hz: the low-pass wide open


def build():
    g = Net()
    g.n("ein", "eingang")
    # no vorgabe, like every effect graph: an insert stage stores a knob at 0.5 as absent, the panel carries the start values
    g.knob("go", 1, min=0, max=1)
    g.knob("bars", 2, min=0, max=len(BARS) - 1, rastet=1)
    g.knob("way", 3, min=0, max=len(WAYS) - 1, rastet=1)
    g.knob("lowcut", 4, min=100, max=1000, log=1, mitte=250)
    g.knob("fb", 5, min=0, max=1)
    g.knob("space", 6, min=0, max=1)
    g.knob("tone", 7, min=0, max=1)
    g.knob("mix", 8, min=0, max=1)

    def way(nid, echo, wash, sink, radio):
        """The value of the chosen way: numbers become constants."""
        inputs = [g.const(f"{nid}{i}", v) if not isinstance(v, str) else v for i, v in enumerate((echo, wash, sink, radio))]
        return g.pick(nid, inputs, "way", blend=BLEND)

    def one_minus(nid, x):
        g.n(f"{nid}_neg", "mul", a=x, b=-1)
        return g.n(nid, "add", a=f"{nid}_neg", b=1)

    # ---- the key: up or down (a knob left at the middle is up)
    g.n("go_at", "add", a="go", b=-0.25)
    g.n("key", "wahl", n=2, norm=0, blende=0, wahl="go_at", e1=g.const("key0", 0), e2=g.const("key1", 1))
    g.n("beat", "sh", x="key", takt=1)
    one_minus("up", "beat")
    g.n("barsaw", "lfo", form=2, takt=4, versatz=0.015625)
    g.n("pulse_a", "mul", a="barsaw", b=-20)
    g.n("pulse", "add", a="pulse_a", b=-19)                      # above 0.5 for the first 0.05 beat after the bar line (+1/64)
    g.n("up_hold", "mul", a="up", b=100)
    g.n("trg", "add", a="pulse", b="up_hold")
    g.n("held", "sh", x="key", trig="trg")

    # ---- the run
    g.table("beats_set", [4 * int(b) for b in BARS], "bars")
    g.n("beats", "sh", x="beats_set", trig="held")              # taken when the run starts: the knob moves no running exit
    g.n("run", "lfo", form=2, einmal=1, taktneustart=1, trig="held", takt="beats")
    g.n("first", "lfo", form=2, einmal=1, taktneustart=1, trig="held", takt=4)
    g.n("run_half", "mul", a="run", b=0.5)
    g.n("p", "add", a="run_half", b=0.5)
    g.n("first_half", "mul", a="first", b=0.5)
    g.n("q", "add", a="first_half", b=0.5)
    g.n("A", "glatt", x="held", zeit=0.006)

    one_minus("inv", "p")
    g.n("inv2", "mul", a="inv", b="inv")
    one_minus("r", "inv2")                                       # Radio closes its band early
    g.n("p2", "mul", a="p", b="p")
    g.n("p4", "mul", a="p2", b="p2")
    g.n("p6", "mul", a="p4", b="p2")
    one_minus("fade_echo", "p4")
    one_minus("fade_wash", "p6")
    one_minus("fade_radio", "p4")
    g.n("radio_up", "mul", a="r", b=0.9)
    g.n("radio_gain", "add", a="radio_up", b=1)                  # a narrow band carries less: it is lifted as it closes
    g.n("fade_band", "mul", a="fade_radio", b="radio_gain")
    fade = way("fade", "fade_echo", "fade_wash", "inv", "fade_band")

    # ---- what stays of the input, and how loud the echo and the room are
    dry = way("dry", 0, "inv2", 1, 1)
    one_minus("dry_gone", dry)
    g.n("in_cut", "mul", a="A", b="dry_gone")
    one_minus("in_gain", "in_cut")
    g.n("echo_amt", "mul", a="fb", b=0.7)
    g.n("echo_in", "mul", a="echo_amt", b="q")                   # the other ways: the echo comes up over the first bar
    echo_level = way("echolevel", 1.8, "echo_in", "echo_in", "echo_in")
    g.n("long_k", "mul", a="fb", b=0.42)
    g.n("long_g", "add", a="long_k", b=0.55)                     # Echo: the line is closed, it may hold on: 0.55 .. 0.97 per beat
    loop_way = way("loopway", "long_g", "echo_amt", "echo_amt", "echo_amt")
    g.n("space07", "mul", a="space", b=0.7)
    g.n("space_wash", "add", a="space07", b=0.3)
    g.n("space05", "mul", a="space", b=0.5)
    room = way("roomk", "space07", "space_wash", "space07", "space05")
    g.n("room_send", "mul", a=room, b="A")

    # ---- colour: Tone, Low cut, the band of Radio
    g.n("tone_st", "mul", a="tone", b=38)
    g.n("loop_lp", "transponiere", hz=g.const("four_k", 4000), st="tone_st")       # 4 kHz .. open (svf stops at 21.6 kHz)
    g.n("loop_hp", "mul", a="lowcut", b=0.8)
    g.n("loop_gain", "mul", a=loop_way, b="A")
    g.n("open_st", "add", a="tone_st", b=-38)                                      # Tone as semitones below TOP
    g.n("echo_fall", "mul", a="p", b=-24)
    g.n("lp_echo", "add", a="open_st", b="echo_fall")
    g.n("sink_k", "mul", a="tone", b=28)
    g.n("sink_span", "add", a="sink_k", b=-87)                                     # -87 .. -59 semitones: ends at 118 .. 600 Hz
    g.n("lp_sink", "mul", a="p", b="sink_span")
    g.n("band_k", "mul", a="tone", b=31)
    g.n("band_span", "add", a="band_k", b=-57)
    g.n("lp_radio", "mul", a="r", b="band_span")
    lp_st = way("lpst", "lp_echo", "open_st", "lp_sink", "lp_radio")
    g.n("lp_hz", "transponiere", hz=g.const("top", TOP), st=lp_st)

    ramp = way("hpramp", 1, 1, "q", "q")                          # Echo and Wash lose the bass at once, Sink and Radio within a bar
    g.n("lc_span", "add", a="lowcut", b=-20)
    g.n("lc_part", "mul", a="lc_span", b=ramp)
    g.n("hp_base", "add", a="lc_part", b=20)
    g.n("band_c", "transponiere", hz=g.const("band_low", 375), st="band_k")        # 375 Hz .. 2.25 kHz, the foot of the band
    g.n("hp_keep", "mul", a="hp_base", b="inv2")
    g.n("hp_band", "mul", a="band_c", b="r")
    g.n("hp_radio", "add", a="hp_keep", b="hp_band")
    hp_hz = way("hphz", "hp_base", "hp_base", "hp_base", "hp_radio")
    reso_hp = way("resohp", 0, 0, 0, 0.35)
    reso_lp = way("resolp", 0, 0, 0.3, 0.35)
    mono = way("mono", 0, 0, 0, "r")

    g.n("am", "mul", a="A", b="mix")
    one_minus("am_dry", "am")

    for s in ("l", "r"):
        x = f"ein.{s}"
        g.n(f"feed{s}", "mul", a=x, b="in_gain")
        g.n(f"line{s}", "add", a=f"feed{s}")
        g.n(f"d{s}", "delay", x=f"line{s}", takt=1, fb=0, mix=1, max=2000, daempf=0, pingpong=0)
        g.n(f"neg{s}", "mul", a=f"line{s}", b=-1)
        g.n(f"echo{s}", "add", a=f"d{s}.l", b=f"neg{s}")
        g.n(f"lhp{s}", "svf", x=f"echo{s}", cutoff="loop_hp", reso=0)
        g.n(f"llp{s}", "svf", x=f"lhp{s}.hp", cutoff="loop_lp", reso=0)
        g.n(f"back{s}", "mul", a=f"llp{s}.tp", b="loop_gain")
        g.edges.append({"von": f"back{s}.aus", "nach": f"line{s}.b", "verzoegerung": 1})

        g.n(f"src{s}", "mul", a=x, b=dry)
        g.n(f"rep{s}", "mul", a=f"echo{s}", b=echo_level)
        g.n(f"pre{s}", "add", a=f"src{s}", b=f"rep{s}")
        into_room = way(f"into{s}", f"pre{s}", x, f"pre{s}", f"pre{s}")    # Wash: the room keeps the whole sound while it goes
        g.n(f"send{s}", "mul", a=into_room, b="room_send")
    g.n("room", "fdn", l="sendl", r="sendr", mix=1, decay=3.5, groesse=1.4, pre=0, hoch=8000, tief=0.5, mod=0.3, breite=1)
    for s in ("l", "r"):
        g.n(f"sum{s}", "add", a=f"pre{s}", b=f"room.{s}")
        g.n(f"hp{s}", "svf", x=f"sum{s}", cutoff=hp_hz, reso=reso_hp, pole=4)
        g.n(f"lp{s}", "svf", x=f"hp{s}.hp", cutoff="lp_hz", reso=reso_lp, pole=4)
    g.n("both", "add", a="lpl.tp", b="lpr.tp")
    g.n("mid", "mul", a="both", b=0.5)
    g.n("aus", "ausgang")
    for s in ("l", "r"):
        g.n(f"toneg{s}", "mul", a=f"lp{s}.tp", b=-1)
        g.n(f"diff{s}", "add", a="mid", b=f"toneg{s}")
        g.n(f"narrow{s}", "mul", a=f"diff{s}", b=mono)
        g.n(f"col{s}", "add", a=f"lp{s}.tp", b=f"narrow{s}")
        g.n(f"wet{s}", "mul", a=f"col{s}", b=fade)
        g.n(f"out_dry{s}", "mul", a=f"ein.{s}", b="am_dry")
        g.n(f"out_wet{s}", "mul", a=f"wet{s}", b="am")
        g.n(f"out{s}", "add", a=f"out_dry{s}", b=f"out_wet{s}")
        g.edges.append({"von": f"out{s}.aus", "nach": f"aus.{s}"})

    front = panel(NAME, "Exit", [["exit", "sound", "out"]], [
        {"id": "exit", "title": "EXIT", "cols": 4, "schema": "fx-exit.exit", "controls": [
            {"id": "go", "type": "switch", "label": "Go", "bind": {"param": "k1"}, "hold": True, "default": 0, "span": 4, "big": True},
            wahl_steuerung("way", "Way", 3, WAYS, default=WAY_START, span=4),
            wahl_steuerung("bars", "Bars", 2, BARS, default=BARS_START, span=4),
            {"id": "hint", "type": "label", "span": 4, "text": HINT},
        ]},
        {"id": "sound", "title": "SOUND", "cols": 2, "schema": "fx-exit.sound", "controls": [
            knob("lowcut", "Low cut", 4, "hz", default=LOWCUT_START),
            knob("feedback", "Feedback", 5, "percent", default=FEEDBACK_START),
            knob("space", "Space", 6, "percent", default=SPACE_START),
            knob("tone", "Tone", 7, "percent", default=TONE_START),
        ]},
        {"id": "out", "title": "OUT", "cols": 1, "schema": "fx-exit.out", "controls": [knob("mix", "Mix", 8, "percent", default=MIX_START)]},
    ])
    return graph(NAME, NAMES, g.nodes, g.edges), front


def main():
    main_aus({NAME: build})


if __name__ == "__main__":
    main()
