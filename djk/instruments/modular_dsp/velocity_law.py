"""The velocity law of the instruments that had none of their own, as plain graph nodes (no new block), behind one knob.

Gain g(v) = v*(P + v*(Q + v*R)) with v = MIDI velocity / 127:

    velocity     1     10     30     40     64     100    114    127
    gain (dB)  -60    -32    -16    -12   -5.4    0      +1.2   +2.0

The constants are chosen so that the engine's f32 arithmetic gives exactly 1.0 at velocity 100. The gain is smoothed with
a time constant of 0.5 ms (a velocity change on a ringing voice must not click); a voice's first note takes it at once.

The knob `Velocity` (0..1, the last knob of the graph) says how much of the law is heard: gain = 1 + Velocity * (g - 1).
It starts at 0, where the gain is exactly 1 at every velocity, so everything saved before the knob existed renders bit for
bit as before. A graph that is placed fresh takes the values of its `anfang` map instead (Velocity 1); loading a scene, a
box, a project or a preset never does.

Percussion, plucks and basses also get darker when soft: y = x + (x - lowpass(x)) * Velocity * (g - 1) * TONE, a shelf
that does nothing at velocity 100 or at Velocity 0. It moves no filter and no pitch, so a ringing or self-oscillating
filter stays in tune.

All node ids start with `vlaw_` (some instruments have `vel_` nodes of their own, which stay as they are).

Used by `build_velocity.py` (the hand written graphs and the panels) and by `recipes/rezept_basis.py` (the recipes)."""
import math

P, Q, R = 0.101630017, 2.6932, -1.5359
SMOOTH_S = 0.0005
TONE = 0.3
PREFIX = "vlaw_"
GAIN = "vlaw_eff.aus"
TILT = "vlaw_tilt.aus"
KNOB = "Velocity"
AMOUNT = "vlaw_amt"
ANFANG = {KNOB: 1}

# the highest gain of a hard note per graph, for the graphs whose level leaves less than the law's +2 dB below the peak bound
# of `lautheit.json` (measured 2026-12-24, held by `tests/velocity.rs`), or whose safety stage is sized for the level without
# it (the juno pads and rueckkopplung, `tests/leitplanken_*.rs`); 1 = a hard note is no louder than velocity 100
NO_ROOM = """juno-pad-dyn juno-pad-echo juno-pad-hall rueckkopplung ms20-bass sem-pad sem-house-akkord hartsync-pad fm-epiano fm-glocke kamm-goa-zupf granular-pad granular-textur
    sampler-fairlight goa-blubber-lead lead-poly lead-fm pad-strings pad-analog pad-drone keys-electric-piano keys-organ
    keys-mallet pluck-synth pluck-mallet pluck-string pluck-stab drums-kick drums-snare drums-clap drums-hihat percussion-tom
    percussion-conga percussion-rim percussion-metallic""".split()
TOP = {**{name: 1 for name in NO_ROOM},
       "wavetable-chor": 1.036, "wavetable-supersaw": 1.141, "bass-wobble-mod": 1.225,
       "falter-demo": 1.062, "bass-fm": 1.032, "bass-rolling": 1.033, "lead-supersaw": 1.056, "lead-arp": 1.102,
       "pad-choir": 1.221, "pad-granular": 1.03, "keys-chord": 1.085}


def boost_db(top=None):
    """what velocity 127 adds over velocity 100, in dB, under the ceiling `top`"""
    hard = P + Q + R
    return 20 * math.log10(hard if top is None else min(hard, top))


def knob_node(nr):
    """the knob `Velocity` on knob number `nr`, at 0 until somebody turns it (or a fresh placement sets it)"""
    return {"id": AMOUNT, "art": "regler", "nr": nr, "min": 0, "max": 1, "vorgabe": 0}


def gain_parts(note, top=None):
    """(nodes, edges) that make the gain from the `note` node `note` and the knob node `AMOUNT`; its output is `GAIN`.
    `top` (`TOP` of the graph) is the highest gain a hard note may take; None: the law as it is."""
    nodes = [
        {"id": "vlaw_a", "art": "mul", "b": R},
        {"id": "vlaw_b", "art": "add", "b": Q},
        {"id": "vlaw_c", "art": "mul"},
        {"id": "vlaw_d", "art": "add", "b": P},
        {"id": "vlaw_raw", "art": "mul"},
        {"id": "vlaw_gain", "art": "glatt", "zeit": SMOOTH_S},
        {"id": "vlaw_off", "art": "add", "b": -1},
        {"id": "vlaw_dev", "art": "mul"},
        {"id": "vlaw_eff", "art": "add", "b": 1},
    ]
    edges = [
        (f"{note}.vel", "vlaw_a.a"), ("vlaw_a.aus", "vlaw_b.a"), (f"{note}.vel", "vlaw_c.a"), ("vlaw_b.aus", "vlaw_c.b"),
        ("vlaw_c.aus", "vlaw_d.a"), (f"{note}.vel", "vlaw_raw.a"), ("vlaw_d.aus", "vlaw_raw.b"), ("vlaw_raw.aus", "vlaw_gain.x"),
        (f"{note}.erste", "vlaw_gain.setzen"), ("vlaw_gain.aus", "vlaw_off.a"), ("vlaw_off.aus", "vlaw_dev.a"),
        (f"{AMOUNT}.aus", "vlaw_dev.b"), ("vlaw_dev.aus", "vlaw_eff.a"),
    ]
    if top is not None:
        # the `roh` output of a clamp with gain 1 is the input held at `knie`: min(gain, top) for the gain, which is positive
        nodes.append({"id": "vlaw_top", "art": "klemme", "mix": 0, "pegel_ein": 1, "knie": top, "gain": 1, "os": 1})
        edges = [e for e in edges if e != ("vlaw_gain.aus", "vlaw_off.a")]
        edges += [("vlaw_gain.aus", "vlaw_top.x"), ("vlaw_top.roh", "vlaw_off.a")]
    return nodes, edges


def tilt_parts():
    """(nodes, edges) of the tone amount Velocity * (g - 1) * TONE; needs the gain, its output is `TILT`"""
    return [{"id": "vlaw_tilt", "art": "mul", "b": TONE}], [("vlaw_dev.aus", "vlaw_tilt.a")]


def gain_stage(n, source):
    """(nodes, edges, output port): `source` times the gain"""
    nodes = [{"id": f"vlaw_mul{n}", "art": "mul"}]
    edges = [(source, f"vlaw_mul{n}.a"), (GAIN, f"vlaw_mul{n}.b")]
    return nodes, edges, f"vlaw_mul{n}.aus"


def tone_stage(n, source, hz):
    """(nodes, edges, output port): `source` with the content above `hz` tilted by `TILT`"""
    nodes = [
        {"id": f"vlaw_lp{n}", "art": "svf", "cutoff": hz, "reso": 0},
        {"id": f"vlaw_neg{n}", "art": "mul", "b": -1},
        {"id": f"vlaw_hi{n}", "art": "add"},
        {"id": f"vlaw_sh{n}", "art": "mul"},
        {"id": f"vlaw_tone{n}", "art": "add"},
    ]
    edges = [
        (source, f"vlaw_lp{n}.x"), (f"vlaw_lp{n}.tp", f"vlaw_neg{n}.a"), (source, f"vlaw_hi{n}.a"), (f"vlaw_neg{n}.aus", f"vlaw_hi{n}.b"),
        (f"vlaw_hi{n}.aus", f"vlaw_sh{n}.a"), (TILT, f"vlaw_sh{n}.b"), (source, f"vlaw_tone{n}.a"), (f"vlaw_sh{n}.aus", f"vlaw_tone{n}.b"),
    ]
    return nodes, edges, f"vlaw_tone{n}.aus"
