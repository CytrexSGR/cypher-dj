#!/usr/bin/env python3
"""Builds the Cypher Modular instrument `engine-room` as a graph of existing blocks with a front panel: a dark machine hall on one
held key, running in time with the studio.

    motor     two detuned saws and three sine partials on the held note, through a ladder filter and a drive stage
    relays    16th note ticks with chance (noise click and a wooden clack)
    steam     bursts on a 2 beat and a 3 beat grid with chance
    metal     far hits on a 3 beat and a 5 beat grid through two resonators, pitched to the key
    hall      one large room; Distance moves everything from the dry signal into it
    sub       a sine one octave band below (40 .. 80 Hz), only as loud as its own knob

Load drives the motor and also makes relays and steam come more often, so it does something with the motor turned down.

Chance is a sample and hold of noise on the host beat, so no bar repeats. Every `sh` block of a graph draws from the same seed: each
random value here samples the noise block through a delay of its own length instead.

Run after changing the tables:  python3 build_engine_room.py   (writes demos/ and paneele/, deterministic).
"""
import math

from ausbau import modrad
from build_modulation import graph, knob, main_aus, panel, regler

NAME = "engine-room"

# knob number: (label, min, max, default as physical value, log)
KNOBS = {
    1: ("Motor", 0.0, 1.0, 0.65, False),
    2: ("Load", 0.0, 1.0, 0.35, False),
    3: ("Relay", 0.0, 1.0, 0.45, False),
    4: ("Steam", 0.0, 1.0, 0.4, False),
    5: ("Metal", 0.0, 1.0, 0.4, False),
    6: ("Distance", 0.0, 1.0, 0.5, False),
    7: ("Movement", 0.0, 1.0, 0.5, False),
    8: ("Sub", 0.0, 1.0, 0.0, False),
    9: ("Rise", 0.02, 12.0, 0.6, True),
    10: ("Fall", 0.2, 12.0, 3.0, True),
    11: ("Level", -12.0, 12.0, 0.0, False),
}

TRIM = 0.58       # output trim: a long held C3 and C4 land in the instrument level rule (-21.4 LUFS +-1.5 dB)
SUB_GAIN = 0.15
CEILING = 0.68    # the soft limiter: nothing gets louder than this (-3.3 dBFS)


def position(nr, value):
    """Knob position 0..1 of a physical value."""
    _, lo, hi, _, log = KNOBS[nr]
    return round(math.log(value / lo) / math.log(hi / lo) if log else (value - lo) / (hi - lo), 6)


class Build:
    """Small graph writer: every helper appends one node and returns the name of its output port."""

    def __init__(self):
        self.nodes, self.edges, self.count = [], [], 0

    def node(self, art, ident=None, out="aus", **inputs):
        """A number is a fixed value of the node, a string `id.port` is a cable."""
        if ident is None:
            self.count += 1
            ident = f"{art[:2]}{self.count}"
        entry = {"id": ident, "art": art}
        for key, v in inputs.items():
            if isinstance(v, str):
                self.edges.append({"von": v, "nach": f"{ident}.{key}"})
            else:
                entry[key] = v
        self.nodes.append(entry)
        return f"{ident}.{out}"

    def mul(self, a, b, ident=None):
        return self.node("mul", ident, a=a, b=b)

    def add(self, *terms, ident=None):
        """Sum of any number of signals and numbers (the block takes four)."""
        rest = list(terms)
        while len(rest) > 4:
            rest = [self.node("add", **dict(zip("abcd", rest[:4])))] + rest[4:]
        return self.node("add", ident, **dict(zip("abcd", rest)))

    def lin(self, a, factor, offset=0.0, ident=None):
        return self.add(self.mul(a, factor), offset, ident=ident)

    def shift(self, hz, **inputs):
        return self.node("transponiere", hz=hz, **inputs)

    def lfo(self, form=0, **inputs):
        return self.node("lfo", form=form, **inputs)

    def svf(self, x, cutoff, reso=0.0, out="tp", pole=2):
        return self.node("svf", x=x, cutoff=cutoff, reso=reso, out=out, pole=pole)

    def step(self, x):
        """0 below zero, 1 above (tanh with 40 dB of drive, then moved to 0..1)."""
        return self.lin(self.node("saett", x=x, antrieb=40), 0.5, 0.5)

    def pulse(self, beats, offset=0.0):
        """A short 1 at the start of every `beats` long grid step (the first 4 %): a key pressed inside a step starts nothing."""
        saw = self.lfo(form=2, takt=beats, versatz=offset)
        return self.step(self.lin(saw, -1, -0.92))

    def hold(self, noise, beats, glide_ms=0.0):
        """A new random value -1..1 on every grid step."""
        return self.node("sh", x=noise, takt=beats, glatt=glide_ms)

    def delayed(self, x, ms):
        return self.node("leitung", x=x, zeit=ms, max=ms + 5)

    def chance(self, random, p):
        """1 while the random value lies under the probability `p` (a signal 0..1)."""
        threshold = self.lin(p, 2.0, -1.02)
        return self.step(self.add(threshold, self.mul(random, -1)))


def graph_and_panel():
    b = Build()
    b.node("note", "note", out="gate")
    b.node("ausgang", "aus")
    ctl = {}
    for nr, (label, lo, hi, default, log) in KNOBS.items():
        ident = label.lower()
        entry = regler(nr, ident, min=lo, max=hi, vorgabe=position(nr, default))
        if log:
            entry["log"] = 1
        b.nodes.append(entry)
        ctl[ident] = f"{ident}.aus"
    motor, load, relay, steam, metal = (ctl[k] for k in ("motor", "load", "relay", "steam", "metal"))
    distance, movement, sub = ctl["distance"], ctl["movement"], ctl["sub"]

    env = b.node("adsr", "env", gate="note.gate", trig="note.trig", a=ctl["rise"], d=0.1, s=1.0, r=ctl["fall"])
    b.nodes[-1].update(a=KNOBS[9][3], r=KNOBS[10][3])   # the envelope wants a value even behind a cable

    # ---- one noise source; delayed copies make the random values independent of each other
    noise = b.node("rauschen", "noise")
    n1, n2, n3, n4, n5, n6 = (b.delayed(noise, ms) for ms in (7.1, 13.3, 19.7, 29.9, 41.3, 53.9))

    # ---- the key folded into 40 .. 80 Hz: sub and metal keep their register over the whole keyboard
    low = "note.hz"
    for _ in range(5):
        above = b.node("saett", x=b.add(low, -80.0), antrieb=40)
        low = b.mul(low, b.lin(above, -0.25, 0.75))
    below = b.node("saett", x=b.lin(low, -1, 40.0), antrieb=40)   # keys under E1 go up one octave
    low = b.mul(low, b.lin(below, 0.5, 1.5))

    # ---- motor
    cents = b.lin(movement, 13.0, 2.0)
    hz = "note.hz"
    saw1 = b.node("saege", hz=hz)
    saw2 = b.node("saege", hz=b.shift(hz, st=0, cent=cents))
    partial3 = b.node("sinus", hz=b.shift(hz, st=19.02, cent=b.mul(cents, 0.6)))
    partial5 = b.node("sinus", hz=b.shift(hz, st=27.86, cent=b.mul(cents, -0.8)))
    partial8 = b.node("sinus", hz=b.shift(hz, st=36.0, cent=b.mul(cents, 0.35)))
    # the upper partials come and go on their own slow clocks
    a3 = b.add(0.2, b.mul(b.mul(b.lfo(rate=0.071), movement), 0.16))
    a5 = b.add(0.1, b.mul(b.mul(b.lfo(rate=0.113), movement), 0.09))
    a8 = b.lin(load, 0.12, 0.03)
    partials = b.add(b.mul(partial3, a3), b.mul(partial5, a5), b.mul(partial8, a8))
    sweep = b.mul(b.add(b.mul(b.lfo(takt=8), 8.0), b.mul(b.lfo(takt=13), 6.0)), movement)
    cutoff = b.shift(230.0, st=b.add(b.mul(load, 36.0), sweep))
    grind = b.mul(b.svf(n1, b.shift(820.0, st=b.mul(b.lfo(rate=0.19), 4.0)), 0.6, out="bp"), b.mul(b.mul(load, load), 0.5))
    shudder = b.add(1.0, b.mul(b.mul(b.lin(b.lfo(takt=0.25), 0.5, 0.5), load), -0.35))
    breath = b.add(1.0, b.mul(b.mul(b.lin(b.lfo(takt=4), 0.5, 0.5), movement), -0.4))
    motor_gain = b.mul(b.mul(b.mul(b.mul(motor, motor), 0.62), breath), b.add(1.0, b.mul(load, -0.55)))
    motor_out = {}
    for side, (main, other) in (("l", (saw1, saw2)), ("r", (saw2, saw1))):
        body = b.node("ladder", x=b.add(b.mul(main, 0.45), b.mul(other, 0.25)), cutoff=cutoff, reso=0.3)
        hum = b.add(body, partials, grind)
        driven = b.node("saett", x=b.mul(hum, shudder), antrieb=b.mul(load, 16.0))
        motor_out[side] = b.mul(b.svf(driven, 105.0, out="hp", pole=4), motor_gain)

    # ---- relays: 16th grid with chance; a click and a wooden clack
    r_hit, r_tone, r_side = b.hold(n2, 0.25), b.hold(n3, 0.25), b.hold(n4, 0.25, glide_ms=3.0)
    tick = b.mul(b.mul(b.pulse(0.25), b.chance(r_hit, b.mul(relay, b.lin(load, 0.45, 0.65)))), "note.gate")
    click_env = b.node("funktion", trig=tick, steigen=0.0002, fallen=0.012, form=-0.7)
    click = b.svf(b.mul(n5, b.mul(click_env, click_env)), b.shift(2900.0, st=b.mul(r_tone, 9.0)), 0.55, out="bp")
    clack = b.node("resonator", hz=b.shift(760.0, st=b.mul(r_tone, 7.0)), trig=tick, satz=4, moden=8, anregung=1, burst=1.2,
                   material=0.15, helligkeit=0.7, position=0.2)
    relay_gain = b.mul(b.mul(relay, b.add(2.0, b.mul(relay, -1))), b.lin(r_tone, 0.25, 0.75))
    relay_hit = b.mul(b.add(b.mul(click, 0.65), b.mul(clack, 0.055)), relay_gain)
    relay_out = {"l": b.mul(relay_hit, b.lin(r_side, -0.3, 0.6)), "r": b.mul(relay_hit, b.lin(r_side, 0.3, 0.6))}

    # ---- steam: a hard burst on a 2 beat grid, a slow swell on a 3 beat grid
    steam_p = b.add(b.mul(steam, 0.45), b.mul(load, 0.35), 0.15)
    steam_gain = b.mul(steam, b.lin(steam, -0.5, 1.5))
    parts = {"l": [], "r": []}
    voices = (  # beats, offset, noise for chance, noise for colour, noise l, noise r, rise s, fall s, form, base hz, output, level
        (2.0, 0.0, n6, n1, noise, n2, 0.04, 1.1, -0.5, 1900.0, "hp", 0.24),
        (3.0, 1.0, n4, n5, n3, n6, 0.8, 1.9, 0.0, 950.0, "bp", 0.48),
    )
    for beats, offset, chance_noise, colour_noise, left, right, rise, fall, form, base, out, level in voices:
        hit, colour = b.hold(chance_noise, beats), b.hold(colour_noise, beats, glide_ms=8.0)
        trig = b.mul(b.mul(b.pulse(beats, offset), b.chance(hit, steam_p)), "note.gate")
        swell = b.node("funktion", trig=trig, steigen=rise, fallen=b.lin(hit, 0.3 * fall, fall), form=form)
        freq = b.shift(base, st=b.add(b.mul(swell, 14.0), b.mul(colour, 5.0)))
        shape = b.mul(b.mul(swell, swell), b.mul(steam_gain, level))
        wander = b.mul(colour, b.lin(movement, 0.3, 0.1))
        for side, src, sign in (("l", left, -1), ("r", right, 1)):
            jet = b.svf(src, freq, 0.35, out=out)
            parts[side].append(b.mul(b.mul(jet, shape), b.lin(wander, sign, 0.6)))
    steam_out = {side: b.add(*parts[side]) for side in ("l", "r")}

    # ---- metal: two far resonators pitched to the key, on a 3 beat and a 5 beat grid
    metal_p = b.lin(metal, 0.65, 0.2)
    metal_gain = b.mul(metal, b.lin(metal, -0.5, 1.5))
    hits = []
    for beats, offset, chance_noise, shape_noise, satz, semis, material, level in (
            (3.0, 1.5, n3, n1, 6, 24.0, 0.45, 0.2), (5.0, 0.75, n5, n2, 2, 31.02, 0.42, 0.16)):
        hit, shape = b.hold(chance_noise, beats), b.hold(shape_noise, beats)
        trig = b.mul(b.mul(b.pulse(beats, offset), b.chance(hit, metal_p)), "note.gate")
        ring = b.node("resonator", hz=b.shift(low, st=semis), trig=trig, staerke=b.lin(shape, 0.3, 0.7), satz=satz, moden=24,
                      anregung=1, burst=6.0, material=material, helligkeit=0.55, position=b.lin(shape, 0.3, 0.55))
        hits.append(b.mul(b.svf(ring, 3400.0), b.mul(metal_gain, level)))
    metal_out = {"l": b.add(b.mul(hits[0], 0.85), b.mul(hits[1], 0.25)), "r": b.add(b.mul(hits[0], 0.25), b.mul(hits[1], 0.85))}

    # ---- space: dry gets duller and quieter, the room gets more
    dry_gain = b.add(1.0, b.mul(distance, -0.78))
    dry_cut = b.shift(14000.0, st=b.mul(distance, -38.0))
    send_gain = b.lin(distance, 0.85, 0.15)
    dry, send = {}, {}
    for side in ("l", "r"):
        src = (motor_out[side], relay_out[side], steam_out[side], metal_out[side])
        everything = b.mul(b.add(*src), env)
        dry[side] = b.mul(b.svf(everything, dry_cut), dry_gain)
        room = b.add(b.mul(src[0], 0.3), b.mul(src[1], 0.9), b.mul(src[2], 0.55), b.mul(src[3], 1.6))
        send[side] = b.mul(b.mul(room, env), send_gain)
    b.node("hall", "room", out="l", l=send["l"], r=send["r"], mix=1.0, decay=6.5, groesse=95, pre=35, frueh=0.55, tief=0.6,
           hoch=0.45)

    # ---- sub and output
    boom = b.mul(b.mul(b.node("sinus", hz=low), env), b.mul(b.mul(sub, sub), SUB_GAIN))
    mix = {}
    for side in ("l", "r"):
        wet = b.svf(f"room.{side}", 170.0, out="hp", pole=4)
        mix[side] = b.mul(b.add(dry[side], b.mul(wet, 0.8)), TRIM * 2)
    # mono below 120 Hz: the side signal goes through a high pass
    mid = b.mul(b.add(mix["l"], mix["r"]), 0.5)
    wide = b.svf(b.mul(b.add(mix["l"], b.mul(mix["r"], -1)), 0.5), 180.0, out="hp", pole=4)
    volume = b.shift(1.0, st=b.mul(ctl["level"], 12 / (20 * math.log10(2))))   # dB to gain: 2 ^ (dB / 6.02)
    for side, sign in (("l", 1), ("r", -1)):
        total = b.add(mid, b.mul(wide, sign), boom)
        soft = b.node("saett", x=b.mul(b.mul(total, volume), 1 / CEILING), antrieb=0)
        b.edges.append({"von": b.mul(soft, CEILING), "nach": f"aus.{side}"})

    g = graph(NAME, {nr: k[0] for nr, k in KNOBS.items()}, b.nodes, b.edges)
    # the mod wheel adds vibrato to the motor, at rest the graph renders as without it
    arts = {n["id"]: n["art"] for n in g["knoten"]}
    pitched = [e["nach"] for e in g["kanten"] if e["von"] == "note.hz" and arts[e["nach"].split(".")[0]] in ("saege", "transponiere")]
    modrad(g, "note.hz", "hz", nur=pitched)
    return g, front()


def front():
    def k(nr, fmt="percent", **w):
        label = KNOBS[nr][0]
        return knob(label.lower(), label, nr, fmt, default=position(nr, KNOBS[nr][3]), **w)

    def section(ident, title, cols, controls):
        return {"id": ident, "title": title, "cols": cols, "controls": controls}

    p = panel(NAME, "Cypher Engine Room", [["machine", "events", "space", "fade"]], [
        section("machine", "MACHINE", 2, [k(1), k(2)]),
        section("events", "EVENTS", 3, [k(3), k(4), k(5)]),
        section("space", "SPACE", 3, [k(6), k(7), k(8)]),
        section("fade", "OUT", 3, [k(9, "raw", unit="s"), k(10, "raw", unit="s"), k(11, "db")]),
    ])
    p["akzent"] = "orange"
    return p


if __name__ == "__main__":
    main_aus({NAME: graph_and_panel})
