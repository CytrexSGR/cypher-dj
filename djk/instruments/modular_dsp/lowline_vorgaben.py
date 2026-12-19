#!/usr/bin/env python3
"""Default values of the LOWLINE bass voice (graph `lowline-stimme`): the one table on the Python side.

Every [Dn] number of the spec (section 8) lives here as a named constant and nowhere else in Python; the Rust blocks keep their own copy as
constants at the top of the block file (`stromsvf.rs`: `STUETZEN`, `DAEMPFUNG`, `VK`), and `tests/test_bass_parts.py` compares the two.
Each of them is a default that was set without a device ("default [Dn], not measured at a device"): a measurement at a device replaces
the table, not an algorithm.

`KNOEPFE` is the knob table of the voice (spec 2.3): one row per knob
    (nr, id, panel name, lo, hi, log, vorgabe, rastet)
`lo`/`hi` are the range in the unit of the knob (seconds, Hz, beats, semitones, cents or an integer step), `vorgabe` is the value the
knob starts at in that unit, `rastet` 1 = latched (the machine sets it per note). A stepped knob has the integer range 0..n-1 and its
`vorgabe` is an index. The builder turns a row into a `regler` node `k_<id>`; the panel names are our own English names.
Knob numbers 22 and 42..45 stay unused (spec 2.3).
"""
import math

# ---- [D1] cutoff: knob travel -> Hz, linear in ln f between the points -------------------------------------------------------------
# default [D1], not measured at a device
STUETZEN_D1 = [
    (0.0, 20.0), (0.05, 55.0), (0.1, 82.0), (0.2, 161.0), (0.3, 298.0), (0.4, 539.0),
    (0.5, 961.0), (0.6, 1702.0), (0.7, 2995.0), (0.8, 5251.0), (0.9, 9178.0), (1.0, 16000.0),
]

# ---- [D16] resonance: knob 0..1 -> damping (2 strongly damped, 0 stability limit, negative = self-oscillation) -----------------------
# default [D16], not measured at a device
DAEMPFUNG_D16 = [(0.0, 2.0), (0.25, 1.41), (0.5, 0.82), (0.75, 0.235), (0.85, 0.0), (1.0, -0.35)]
VK_D16 = 0.4              # default [D16] (0.4 since 2026-12-16, was 1.0: bass loss at full resonance), not measured at a device: limiter v_k * tanh(v / v_k) of the resonance feedback

# ---- RC envelope range: tau = (2.2 k + 250 k * x) * 5.6 uF, x = knob 0..1 (linear in the resistance) -------------------------------
TAU_LO = 0.01232          # 12.32 ms, from the circuit values of the build file
TAU_HI = 1.41232          # 1.41232 s

# ---- [D2] free-running LFO rate in Hz (logarithmic) --------------------------------------------------------------------------------
LFO_RATE_D2 = (0.05, 2000.0)      # default [D2], not measured at a device

# ---- [D3] sync dividers: beats per LFO period for the 10 stages of the knob "Mod division" (knob min 0.5, max 256, log: 2^i x 0.5) -------
# default [D3], not measured at a device. Stage 0 is the fastest; the HI range is four times faster than LOW.
_LOW = [0.5 * 2 ** i for i in range(10)]
TEILER_D3 = {
    "LOW": _LOW,                                    # 0.5 .. 256 beats (the factors x8 .. 1/64 of a bar of four beats)
    "HI": [b * 0.25 for b in _LOW],                 # 0.125 .. 64 beats
    "HI_FAKTOR": 0.25,
}

# ---- [D5] pitch envelope, steps 1..9 -----------------------------------------------------------------------------------------------
# default [D5], not measured at a device
PENV_D5 = {"tiefe_je_stufe": 1.5, "decay_basis": 0.015, "decay_faktor": 1.55, "attack": 0.001}


def penv_tiefe(stufe):
    """Depth of the pitch envelope in semitones for step `stufe` (0 = off)."""
    return PENV_D5["tiefe_je_stufe"] * stufe


def penv_decay(stufe):
    """Decay of the pitch envelope in seconds for step `stufe` (1..9)."""
    return PENV_D5["decay_basis"] * PENV_D5["decay_faktor"] ** (stufe - 1)


# ---- [D6]..[D10] mod step, accent, slide, swing, drift ----------------------------------------------------------------------------
MOD_D6 = 0.5                      # default [D6], not measured at a device: mod step +-64 = +-0.5 knob travel
ACCENT_D7 = (0.15, 3.0, 0.060)    # default [D7], not measured at a device: cutoff offset (knob travel), level boost (dB), decay (s)
SLIDE_D8 = 0.6                    # default [D8], not measured at a device: glide time = gate length of the previous step x this
SWING_D9 = 0.6                    # default [D9], not measured at a device: swing = 50 + this x shuffle (0..50 -> 50..80)
DRIFT_D10 = (3.0, 0.1, 2.0)       # default [D10], not measured at a device: cents, Hz, factor in the lowest octave

# ---- [D11] sub low-pass: cutoff 60..400 Hz with the sub level (exponential) ---------------------------------------------------------
SUB_TP_D11 = (60.0, 400.0)        # default [D11], not measured at a device

# ---- [D12] noise source and detune pair ------------------------------------------------------------------------------------------------
# default [D12], not measured at a device. The noise is white. Detune stage s = 0..1: depth = tiefe_ms x s, rate = rate_hz[0] + rate_hz[1] x s,
# noise floor = rauschen_db[0] + rauschen_db[1] x s dBFS; `zent` is the offset in cent per stage of the table.
RAUSCHEN_D12 = "weiss"
DETUNE_D12 = {
    "basis_ms": 8.0, "tiefe_ms": 4.0, "rate_hz": (0.3, 5.7), "rauschen_db": (-60.0, 20.0),
    "zent": {0.25: 3.0, 0.5: 10.9, 0.75: 23.8, 1.0: 41.5},
}

# ---- [D13] drive -------------------------------------------------------------------------------------------------------------------------
# default [D13], not measured at a device: input scaling 2.0 V per audio unit, knee 0.7 V, gain 1 + 33.1 / 5.6, level match at most +3 dB
DRIVE_D13 = {"volt_je_einheit": 2.0, "knie": 0.7, "gain": 6.9, "anpass_max_db": 3.0}

# ---- [D15] sub double trigger: threshold frequency (Hz) and hysteresis (Hz) ---------------------------------------------------------
SUB_DT_D15 = (40.0, 2.0)          # default [D15], not measured at a device

# ---- [D17] FM: high-pass tau (s, corner 0.5 Hz) and depth at full knob (Hz, depth = this x knob^2) ----------------------------------
FM_D17 = (0.318, 2000.0)          # default [D17], not measured at a device

# ---- [D18] cost frame: p99 share of the block time per voice, and four machines together ------------------------------------------------
KOSTEN_D18 = (0.03, 0.12)         # default [D18], not measured at a device

# ---- knob table (spec 2.3) ---------------------------------------------------------------------------------------------------------------
# (nr, id, panel name, lo, hi, log, vorgabe, rastet)
KNOEPFE = [
    (1, "drive", "Drive mix", 0, 1, 0, 0.0, 0),
    (2, "detune", "Detune", 0, 1, 0, 0.0, 0),
    (3, "fm_depth", "FM depth", 0, 1, 0, 0.0, 0),
    (4, "sub_level", "Sub level", 0, 1, 0, 0.0, 0),
    (5, "noise_level", "Noise level", 0, 1, 0, 0.0, 0),
    (6, "amp_decay", "Amp decay", TAU_LO, TAU_HI, 0, 0.3, 0),
    (7, "wave", "Wave", 0, 2, 0, 0, 0),                                   # saw, square, triangle
    (8, "filter_env", "Filter env amount", 0, 1, 0, 0.5, 0),
    (9, "cutoff", "Cutoff", 0, 1, 0, 0.4, 0),
    (10, "resonance", "Resonance", 0, 1, 0, 0.3, 0),
    (11, "filter_decay", "Filter decay", TAU_LO, TAU_HI, 0, 0.2, 0),
    (12, "filter_mode", "Filter mode", 0, 1, 0, 0, 0),                    # low-pass, band-pass
    (13, "mod_rate", "Mod rate", LFO_RATE_D2[0], LFO_RATE_D2[1], 1, 2.0, 0),
    (14, "mod_depth", "Mod depth", 0, 1, 0, 0.0, 0),
    (15, "sub_mode", "Sub mode", 0, 1, 0, 0, 0),                          # clean, true to the model (double trigger)
    (16, "mod_range", "Mod range", 0, 1, 0, 0, 0),                        # LOW, HI (sync dividers only)
    (17, "mod_sync", "Mod sync", 0, 1, 0, 0, 0),
    (18, "mod_retrig", "Mod retrig", 0, 1, 0, 0, 0),
    (19, "mod_phase", "Mod phase", 0, 7, 0, 0, 0),                        # 0..7/8 of a period
    (20, "mod_shape", "Mod shape", 0, 9, 0, 0, 0),                        # LFO forms 0..9
    (21, "mod_division", "Mod division", 0.5, 256.0, 1, 4.0, 0),          # beats per period, ten stages of 2^i x 0.5
    (23, "volume", "Volume", 0, 2, 0, 1.0, 0),
    (24, "pan", "Pan", -1, 1, 0, 0.0, 0),
    (25, "accent", "Accent", 0, 1, 0, 0, 1),
    (26, "slide", "Slide", 0, 1, 0, 0, 1),
    (27, "pitch_depth", "Pitch env depth", 0, 9, 0, 0, 1),
    (28, "pitch_decay", "Pitch env decay", 1, 9, 0, 5, 1),
    (29, "mod_step", "Mod step", -64, 64, 0, 0, 1),
    (30, "fine_tune", "Fine tune", -50, 50, 0, 0, 1),
    (31, "slide_time", "Slide time", 0, 4.0, 0, 0.0, 1),                  # beats, written by the roller
]
KNOEPFE_NR = {k[0]: k for k in KNOEPFE}

OPTIONEN = {                         # names of the stages of the stepped knobs (our own English panel words)
    7: ["Saw", "Square", "Triangle"],
    12: ["Low-pass", "Band-pass"],
    15: ["Clean", "True"],
    16: ["Low", "High"],
    17: ["Off", "On"],
    18: ["Off", "On"],
    19: ["0", "45", "90", "135", "180", "225", "270", "315"],           # degrees: 0..7/8 of a period
    20: ["Sine", "Tri", "Rise", "Square", "Step", "Fall", "Fall 3", "Mix 3", "Rise 3", "Noise"],
    21: ["1/2", "1", "2", "4", "8", "16", "32", "64", "128", "256"],     # beats per period in the LOW range (a quarter of it in HIGH)
}


def vorgabe_pos(k):
    """Knob position 0..1 of the default value of the row `k`."""
    _, _, _, lo, hi, log, d, _ = k
    return math.log(d / lo) / math.log(hi / lo) if log else (d - lo) / (hi - lo)


# The element description (role, prio, device label) is not here any more: it comes from the box schemas in `schemas/` (ADR 047).
