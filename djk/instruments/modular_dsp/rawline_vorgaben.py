#!/usr/bin/env python3
"""Default values of the RAWLINE acid voice (graph `rawline-stimme`): the one table on the Python side.

Every [Dn] number of the spec (section 9) lives here as a named constant and nowhere else in Python; the Rust blocks keep their own copy as
constants at the top of the block file, and `tests/test_rawline_parts.py` compares the two. Each of them is a default that was set without a
device ("default [Dn], not measured at a device"): a measurement at a device replaces the table, not an algorithm.

`KNOEPFE` is the knob table of the voice (spec 2.7): one row per knob
    (nr, id, panel name, lo, hi, log, vorgabe, rastet, stufen)
`lo`/`hi` are the range in the unit of the knob (seconds, Hz, dB, semitones, cents or an integer step), `vorgabe` is the value the knob
starts at in that unit, `rastet` 1 = latched (the machine sets it per note), `stufen` 0 = continuous, n > 0 = a stepped knob with n integer
positions `lo..hi` (`hi - lo + 1 == n`). The default of a stepped knob is an integer; where `lo` is 0 it is the index of the stage, and
`OPTIONEN` names the stages. The builder turns a row into a `regler` node `k_<id>`; the panel names are our own English names.
Knob number 31 stays unused (spec 2.7).
"""
import math

# ---- [D1] cutoff: floor and corner -------------------------------------------------------------------------------------------------
# default [D1], not measured at a device: floor F_u = 40 x 2^(4 k2) Hz, corner at resonance 0 = F_u x 2^(6 k9) (up to 64 x F_u)
D1 = {"boden_hz": 40.0, "boden_oktaven": 4.0, "weg_oktaven": 6.0}
# the -3 dB corner of `diode` at resonance 0 in units of its `cutoff` (warped); the same number as `ECKE_JE_CUTOFF` in src/diode.rs
ECKE_JE_CUTOFF = 0.100_714_303_180_009_03
# the same corner of the transistor-ladder `ladder` (`MOOG_MINUS_3DB` in rb_dsp src/filter.rs)
MOOG_ECKE_JE_CUTOFF = 0.434_979_442_046_082_24

# ---- [D2] ladder calibration: the factor that puts the corner of `ladder` on the one of `diode` at resonance 0 -----------------------
# default [D2], not measured at a device
LADDER_FAKTOR_D2 = ECKE_JE_CUTOFF / MOOG_ECKE_JE_CUTOFF

# ---- [D1] measured on the block, not at a device: the real corner of the filters in the voice ------------------------------------------------
# The -3 dB corner (Hz) at resonance 0 that `tests/rawline_stimme.rs::ecke_kurve_drucken` measures in the voice at 48 kHz (a sine through the real
# graph, bisection on the gain, 0.5 s .. 1.5 s of a held note), against s = semitones above 40 Hz of the cutoff chain (48 k2 + 72 k9). Pairs (s, Hz).
# Above s = 70 (diode) / 94 (ladder) the corner stays at the filter clamp (cutoff 0.45 x sample rate): the cap. Raw log:
# messungen/2026-12-13-rawline/t04/ecke_roh_48k.txt. Valid for 48 kHz only.
ECKE_ROH_D1 = {
    "diode": (
        (0, 40.801), (3, 48.094), (6, 57.081), (9, 67.844),
        (12, 80.773), (15, 95.82), (18, 113.833), (21, 135.477),
        (24, 160.907), (27, 191.801), (30, 228.16), (33, 272.129),
        (36, 324.923), (39, 388.846), (42, 466.071), (45, 560.853),
        (48, 678.813), (51, 827.824), (54, 1021.132), (57, 1283.871),
        (60, 1663.826), (63, 2274.905), (66, 3452.676), (69, 6674.555),
        (72, 7042.764), (75, 7042.764), (78, 7042.764), (81, 7042.764),
        (84, 7042.764), (87, 7042.764), (90, 7042.764), (93, 7042.764),
        (96, 7042.764), (99, 7042.764), (102, 7042.764), (105, 7042.764),
        (108, 7042.764), (111, 7042.764), (114, 7042.764), (117, 7042.764),
        (120, 7042.764),
    ),
    "ladder": (
        (0, 40.791), (3, 48.1), (6, 57.088), (9, 67.861),
        (12, 80.222), (15, 95.808), (18, 113.806), (21, 135.038),
        (24, 160.463), (27, 190.859), (30, 226.875), (33, 269.818),
        (36, 320.812), (39, 381.168), (42, 453.207), (45, 539.184),
        (48, 641.24), (51, 763.072), (54, 908.051), (57, 1080.834),
        (60, 1286.959), (63, 1533.13), (66, 1828.145), (69, 2182.025),
        (72, 2608.163), (75, 3125.023), (78, 3756.023), (81, 4532.909),
        (84, 5504.104), (87, 6735.772), (90, 8320.655), (93, 10310.605),
        (96, 11339.768), (99, 11339.768), (102, 11339.768), (105, 11339.768),
        (108, 11339.768), (111, 11339.768), (114, 11339.768), (117, 11339.768),
        (120, 11339.768),
    ),
}

# The diode reads its cutoff plus a correction in semitones (the shared cutoff above stays for the ladder, which is on the line up to 4 kHz within 4 %):
# a morph of eight anchors, `anker[i]` at s = s0 + i x (s1 - s0) / 7, held outside [s0, s1]. Derived from `ECKE_ROH_D1["diode"]`: the exact shift that puts
# the measured corner on 40 x 2^(s/12), then the eight anchor values fitted for the smallest worst error (weight 4 up to 4 kHz). The test
# `test_diode_korrektur_trifft_die_gemessene_tabelle` compares table, raw curve and target.
# [D29] the excursion of the envelope and the accent sweep (semitones above the knob position) over a knee: identity up to 16, then flatter, held at
# 32 (the filter sits at 37 + 32 = 69 at most with the default knobs, a corner of about 1.5 kHz and the resonance peak at 14 kHz; the excursion of an
# accented note with a deep envelope reaches 120). Eight anchors at d = 0, 16, ... 112 (`s_max`).
CUT_KNIE_D29 = {"s_max": 112.0, "anker": (0.0, 16.0, 26.0, 30.0, 32.0, 32.0, 32.0, 32.0)}
DIODE_KORREKTUR_D1 = {"s0": 30.0, "s1": 88.0, "anker": (-0.143, -0.335, -0.794, -1.874, -4.077, -7.659, -12.929, -19.155)}


def _log_interp(tab, s):
    """Corner (Hz) of the raw curve `tab` ((s, Hz) pairs) at `s`: linear in log Hz between the points, in the octave slope below the first one."""
    if s <= tab[0][0]:
        return tab[0][1] * 2.0 ** ((s - tab[0][0]) / 12.0)
    for (a, fa), (b, fb) in zip(tab, tab[1:]):
        if s <= b:
            return math.exp(math.log(fa) + (math.log(fb) - math.log(fa)) * (s - a) / (b - a))
    return tab[-1][1]


def korrektur_st(s, korr=DIODE_KORREKTUR_D1):
    """The correction in semitones the diode gets at the cutoff sum `s` (the morph of the anchors, linear, held outside the range)."""
    a, n = korr["anker"], len(korr["anker"])
    if s <= korr["s0"]:
        return a[0]
    if s >= korr["s1"]:
        return a[-1]
    p = (s - korr["s0"]) / (korr["s1"] - korr["s0"]) * (n - 1)
    i = min(int(p), n - 2)
    return a[i] + (a[i + 1] - a[i]) * (p - i)


def ecke_gemessen(typ, s, korrigiert=True):
    """The corner (Hz) the voice has at the cutoff sum `s` for `typ` ("diode" or "ladder"): from the raw curve, the diode with its correction."""
    return _log_interp(ECKE_ROH_D1[typ], s + (korrektur_st(s) if korrigiert and typ == "diode" else 0.0))


# ---- [D3] drift (retro): pitch jitter and pulse width that follows the pitch -------------------------------------------------------------
# default [D3], not measured at a device: jitter +-4 ct at 0.5 Hz; width 0.5 - 0.15 x clamp(log2(f / 30) / 5, 0, 1)
RETRO_D3 = {"ct": 4.0, "rate_hz": 0.5, "breite_mitte": 0.5, "breite_hub": 0.15, "fuss_hz": 30.0, "oktaven": 5}

# ---- [D25] resonance knob law (rawline-klang, 2026-12-14; measured on the block, not at a device) ------------------------------------------------
# Position x = k / k_self of the feedback against the edge of self-oscillation as a function of the resonance knob, eight anchors at equal knob
# steps (a morph). The straight law (x = 1.02 knob) left every knob position below 0.85 as a mild bump (+11 dB at 0.5, +24 dB at 0.85) and put all the
# scream into the last 10 percent of the knob and past the edge at 1.0 (+72 dB, a sine). The law lifts the middle of the knob and ends at 0.985:
# just before the self-oscillation. The diode block takes `reso` = x / 1.02 (its k_max sits 2 percent past the edge), the transistor ladder `reso` = x
# (its edge sits at k = 4 exactly).
RESO_X_D25 = (0.0, 0.34, 0.58, 0.74, 0.84, 0.91, 0.955, 0.985)
RESO_DIODE_D25 = tuple(round(x / 1.02, 5) for x in RESO_X_D25)
RESO_LADDER_D25 = RESO_X_D25

# ---- [D26] accent bite: an accented note lifts the filter envelope depth by (1 + ACC_HUB_D26 x accent knob), as the RB-338 does (hub x (1 + accent)) -----
ACC_HUB_D26 = 1.0

# ---- [D27] band drive: the share of the drive that is not taken back behind the shaper (block option `rueck`, 0 = historic divide by the whole drive) ----
BAND_RUECK_D27 = 0.85
# [D28] band drive input calibration: the voice reaches the band block at about -22 dBFS RMS, so a drive of 12 dB left the shapers in their linear range
# (measured: harmonics 3..5 +0 dB at 12 dB drive on a held note). A fixed gain in front of the block and the same gain taken back behind it puts the
# knob range 0..36 dB where the shapers work (the block is the identity at mix 0, the pair cancels).
BAND_VOR_DB_D28 = 12.0

# ---- [D4] accent sweep: charge and discharge time constants of the sweep capacitor, sweep lift ----------------------------------------
# default [D4], not measured at a device: tau_L = 2 + 145 s ms, tau_E = 2 + 98 s ms (s = knob 0..1); lift 2 octaves x accent
SWEEP_D4 = {"tau_l_ms": (2.0, 145.0), "tau_e_ms": (2.0, 98.0), "hub_oktaven": 2.0}

# ---- [D5] accent decay ---------------------------------------------------------------------------------------------------------------------
ACC_DECAY_D5 = (0.2, (0.05, 2.0))      # default [D5], not measured at a device: default seconds, range seconds

# ---- [D6] gate knob: the gate closes after 2 x k12 steps (a step is a quarter beat), k12 = 1 is the whole note ------------------------------
# default [D6], not measured at a device. `min_beats` is an engineering floor: `torzeit` 0 would mean "no limit", so a knob at 0 is still short
GATE_D6 = {"schritt_beats": 0.25, "max_schritte": 2.0, "min_beats": 0.01}


def torzeit_beats(k12):
    """`torzeit` (beats, 0 = whole note) of the gate knob `k12` (0..1)."""
    if k12 >= 1.0:
        return 0.0
    return max(GATE_D6["min_beats"], k12 * GATE_D6["max_schritte"] * GATE_D6["schritt_beats"])


# ---- [D7] VCA saturation: input scale before tanh, compensation after -----------------------------------------------------------------
# default [D7], not measured at a device
VCA_D7 = 1.5
# [D31] body: the diode input saturation (dB before its tanh). Measured on the 16-step line at equal peak against the RB-338 (default): with
# 0 dB the voice was 1.7 dB (below 250 Hz) and 2.4 dB (250 Hz..1 kHz) weaker; 4 dB (with the Bass knob at 0.6) lifts every band by about 3 dB.
DIODE_ANTRIEB_D31 = 4.0
# [D32] ladder: tanh in front of it (dB), the ladder block has no drive input; body of the ladder voice (rubber low)
LADDER_VOR_DB_D32 = 9.0

# ---- [D8] treble: one-pole shelf corner (Hz) and range (+-dB) -------------------------------------------------------------------------------
# default [D8], not measured at a device
TREBLE_D8 = (2500.0, 12.0)
# [D8] correction of the shelf term: the one-pole shelf at 2.5 kHz stays about 1.2 dB short of the nominal +-12 dB at 10 kHz;
# scaling the term by this factor puts +12 at about +12.4 and -12 at about -11.3 dB (default, not measured at a device).
TREBLE_KORREKTUR_D8 = 1.1

# ---- [D9] new LFO forms and mirror -------------------------------------------------------------------------------------------------------
# default [D9], not measured at a device: form numbers of the block, "4" counts per LFO period, mirror = time reversal (phi -> 1 - phi)
LFO_FORMEN_D9 = {10: "duck", 11: "duck_weich", 12: "chop4", 13: "chop4_fall", 14: "kurve"}
LFO_STUFEN_D9 = [0, 1, 2, 3, 4, 10, 11, 12, 13, 14]       # the ten stages of the shape knob -> block form number
LFO_WIEDERHOLUNG_D9 = 4

# ---- [D10] LFO targets (stage -> name, depth at full depth knob and its unit) ---------------------------------------------------------------
# default [D10], not measured at a device. Target 7 of Mod 2 is "Mod 1 depth" instead of "Echo mix".
ZIELE_D10 = [("Off", 0.0, ""), ("Cutoff", 4.0, "oct"), ("Pitch", 12.0, "st"), ("Wave", 1.0, "blend"), ("Resonance", 1.0, "knob"),
             ("Volume", 24.0, "dB"), ("Band drive", 18.0, "dB"), ("Echo mix", 1.0, "knob")]
ZIEL_MOD2_SIEBEN_D10 = ("Mod 1 depth", 1.0, "knob")

# ---- [D11]..[D15] band drive -----------------------------------------------------------------------------------------------------------------
RESONATOR_D11 = {"hz": 800.0, "q": 2.0, "max_db": 12.0}         # default [D11], not measured at a device
ANTRIEB_D12 = (0.0, 36.0)                                      # default [D12], not measured at a device: dB per band
CHARAKTER_D13 = {"tanh": 0.0, "roehre": 0.5, "hart": 1.0, "bias": -1.5}   # default [D13], not measured at a device: position, tube bias
BAND_OS_D14 = 1                                                # [D14] lowered from 2 by the cost gate [D22] (Task 13), see GERAET doc; not measured at a device
BAND_ANZEIGE_D15 = (62.0, 11000.0)                             # default [D15], not measured at a device: display limits only

# ---- [D16] density -------------------------------------------------------------------------------------------------------------------------
# default [D16], not measured at a device: split 200 Hz / 2.5 kHz; threshold -6 dB - 30 dB x amount; ratio 1 + 3 x amount; attack and release
# per band in ms; drive 1 + 3 x amount
DICHTE_D16 = {"teilung_hz": (200.0, 2500.0), "schwelle_db": (-6.0, -30.0), "ratio": (1.0, 3.0), "attack_ms": (10.0, 5.0, 2.0),
              "release_ms": (150.0, 100.0, 60.0), "antrieb": (1.0, 3.0)}

# ---- [D17] unison ---------------------------------------------------------------------------------------------------------------------------
# default [D17], not measured at a device: detune +-25 ct x spread, pan +-spread, level 1 / sqrt(n); OSC B only
UNISON_D17 = {"ct": 40.0, "pegel_exp": -0.5}

# ---- [D18] echo times in beats (1 bar = 4 beats), ascending ---------------------------------------------------------------------------------
# default [D18], not measured at a device: 1/32, 1/16T, 1/16, 1/8T, 1/16., 1/8, 1/4T, 1/8., 1/4, 1/4., 1/2, 1/1
ECHO_ZEITEN_D18 = [("1/32", 0.125), ("1/16T", 0.25 * 2 / 3), ("1/16", 0.25), ("1/8T", 0.5 * 2 / 3), ("1/16.", 0.375), ("1/8", 0.5),
                   ("1/4T", 2 / 3), ("1/8.", 0.75), ("1/4", 1.0), ("1/4.", 1.5), ("1/2", 2.0), ("1/1", 4.0)]

# engineering choice of the echo fragment (not a spec number): memory of the one `delay` in ms. The block takes 10..4000 ms (`uebersetzen.rs`), so a
# time longer than that (1/1 below 60 BPM, 1/2 below 30 BPM) is clamped to 4 s at very slow tempi
ECHO_MAX_MS = 4000.0

# ---- [D19] amp envelope ----------------------------------------------------------------------------------------------------------------------
# adjusted in Task 10: the `adsr` clamps its attack at 0.5 ms, so the knob floor of k35 and the default are 0.5 ms (was 0.1 ms / 0.3 ms)
AMP_D19 = (0.0005, 3.0, 0.008)                                 # default [D19], not measured at a device: attack, decay (sustain 0), release in s

# ---- [D20] random and mutate (sequencer, later tasks) ----------------------------------------------------------------------------------------
# default [D20], not measured at a device
ZUFALL_D20 = {"modi": ("noten", "akzente", "alles"), "accent": 0.25, "slide": 0.15, "pause": 0.20, "oktave": 0.15, "mutieren": 0.20}

# ---- [D21] generate (band settings from a seed) ------------------------------------------------------------------------------------------------
# default [D21], not measured at a device: uniform from the seed within the ranges
GENERATE_D21 = {"charakter": (0.0, 1.0), "antrieb_db": (0.0, 30.0), "gain_db": (-9.0, 9.0), "resonator": (0.0, 0.7)}

# ---- [D22] cost frame: p99 share of the block time of one voice -------------------------------------------------------------------------------
KOSTEN_D22 = 0.10                                              # default [D22], not measured at a device

# ---- [D23] factory presets (names; the values come with Task 27) -----------------------------------------------------------------------------
WERKSPRESETS_D23 = ["acid mid", "rubber low", "scream accent", "wide stack", "band crunch", "duck pump", "chop lead", "dub echo"]

# ---- [D24] step grid of the sequencer, index 1 is the default -------------------------------------------------------------------------------
RASTER_D24 = ["1/8", "1/16", "1/32", "1/16T"]

# ---- LFO free rate and sync periods ------------------------------------------------------------------------------------------------------------
LFO_RATE_HZ = (0.05, 20.0)
# periods in beats of the sync mode, 1/32 .. 4 bars in powers of two (engineering choice: the same knob position runs through them)
LFO_SYNC_BEATS = [0.125 * 2 ** i for i in range(8)]

# ---- knob table (spec 2.7) ---------------------------------------------------------------------------------------------------------------------


def _mod(nr0, n):
    """The seven rows of one LFO: rate, depth, phase, shape, sync, mode, target (`n` = 1 or 2)."""
    p = f"mod{n}"
    return [
        (nr0, f"{p}_rate", f"Mod {n} rate", LFO_RATE_HZ[0], LFO_RATE_HZ[1], 1, 1.0, 0, 0),
        (nr0 + 1, f"{p}_depth", f"Mod {n} depth", -1, 1, 0, 0.0, 0, 0),
        (nr0 + 2, f"{p}_phase", f"Mod {n} phase", 0, 1, 0, 0.0, 0, 0),
        (nr0 + 3, f"{p}_shape", f"Mod {n} shape", 0, 9, 0, 0, 0, 10),
        (nr0 + 4, f"{p}_sync", f"Mod {n} sync", 0, 1, 0, 0, 0, 2),
        (nr0 + 5, f"{p}_mode", f"Mod {n} mode", 0, 3, 0, 0, 0, 4),
        (nr0 + 6, f"{p}_target", f"Mod {n} target", 0, 7, 0, 0, 0, 8),
    ]


# (nr, id, panel name, lo, hi, log, vorgabe, rastet, stufen)
KNOEPFE = [
    (1, "wave", "Wave", 0, 3, 0, 0, 0, 4),                                       # saw, pulse, saw drift, pulse drift
    (2, "cutoff_floor", "Cutoff floor", 0, 1, 0, 0.2, 0, 0),                     # 70 Hz [D1]; defaults of k2, k3, k4, k9, k10: "acid mid", set by the controller after the first listening (stufe1)
    (3, "env_mod", "Env mod", 0, 1, 0, 0.3, 0, 0),
    (4, "decay", "Decay", 0.2, 2.0, 1, 0.45, 0, 0),
    (5, "accent", "Accent", 0, 1, 0, 0.5, 0, 0),
    (6, "bass", "Bass", 0, 1, 0, 0.3, 0, 0),
    (7, "treble", "Treble", -TREBLE_D8[1], TREBLE_D8[1], 0, 0.0, 0, 0),
    (8, "density", "Density", 0, 1, 0, 0.0, 0, 0),
    (9, "cutoff", "Cutoff", 0, 1, 0, 0.15, 0, 0),
    (10, "resonance", "Resonance", 0, 1, 0, 0.7, 0, 0),
    (11, "filter_type", "Filter type", 0, 1, 0, 0, 0, 2),                        # diode, ladder
    (12, "gate", "Gate", 0, 1, 0, 1.0, 0, 0),                                    # 1 = whole note [D6]
    (13, "env_attack", "Env attack", 0, 0.010, 0, 0.0, 0, 0),
    (14, "accent_decay", "Accent decay", ACC_DECAY_D5[1][0], ACC_DECAY_D5[1][1], 1, ACC_DECAY_D5[0], 0, 0),
    (15, "accent_sweep", "Accent sweep", 0, 1, 0, 1.0, 0, 0),
    (16, "slide_time", "Slide time", 0.010, 0.300, 1, 0.060, 0, 0),
    (17, "transpose", "Transpose", -24, 24, 0, 0, 1, 49),                        # integer semitones, the default is the value itself
    (18, "layer_level", "Layer level", 0, 1, 0, 0.0, 0, 0),
    (19, "layer_tune", "Layer tune", -24, 24, 0, 0.0, 0, 0),
    (20, "layer_detune", "Layer detune", -50, 50, 0, 0.0, 0, 0),
    (21, "unison_voices", "Unison voices", 1, 7, 0, 1, 0, 7),                    # integer 1..7, the default is the value itself
    (22, "unison_spread", "Unison spread", 0, 1, 0, 0.5, 0, 0),
    (23, "volume", "Volume", 0, 2, 0, 0.75, 0, 0),
    (24, "pan", "Pan", -1, 1, 0, 0.0, 0, 0),
    (25, "accent_step", "Accent step", 0, 1, 0, 0, 1, 2),
    (26, "slide_step", "Slide step", 0, 1, 0, 0, 1, 2),
    (27, "unison_retrig", "Unison retrig", 0, 1, 0, 0, 0, 2),                    # free, retrig
    (28, "echo_time", "Echo time", 0, 11, 0, 7, 0, 12),                          # index into ECHO_ZEITEN_D18, 1/8.
    (29, "echo_mix", "Echo mix", 0, 1, 0, 0.0, 0, 0),
    (30, "echo_feedback", "Echo feedback", 0, 0.95, 0, 0.4, 0, 0),
    (32, "echo_low_cut", "Echo low cut", 20.0, 1000.0, 1, 83.0, 0, 0),
    (33, "echo_width", "Echo width", 0, 1, 0, 0.8, 0, 0),
    (34, "echo_high_cut", "Echo high cut", 1000.0, 20000.0, 1, 4300.0, 0, 0),
    (35, "amp_attack", "Amp attack", 0.0005, 0.050, 1, AMP_D19[0], 0, 0),
    (36, "amp_decay", "Amp decay", 0.05, 10.0, 1, AMP_D19[1], 0, 0),
    (37, "amp_release", "Amp release", 0.001, 0.500, 1, AMP_D19[2], 0, 0),
    *_mod(38, 1),
    *_mod(45, 2),
    (52, "band_resonator", "Band resonator", 0, 1, 0, 0.0, 0, 0),
    (53, "band_character", "Band character", 0, 1, 0, 0.0, 0, 0),
    (54, "band_input", "Band input", -12, 24, 0, 0.0, 0, 0),
    (55, "band_mix", "Band mix", 0, 1, 0, 0.0, 0, 0),
    (56, "low_drive", "Low drive", ANTRIEB_D12[0], ANTRIEB_D12[1], 0, 12.0, 0, 0),
    (57, "mid_drive", "Mid drive", ANTRIEB_D12[0], ANTRIEB_D12[1], 0, 12.0, 0, 0),
    (58, "high_drive", "High drive", ANTRIEB_D12[0], ANTRIEB_D12[1], 0, 12.0, 0, 0),
    (59, "low_gain", "Low gain", -15, 15, 0, 0.0, 0, 0),
    (60, "mid_gain", "Mid gain", -15, 15, 0, 0.0, 0, 0),
    (61, "high_gain", "High gain", -15, 15, 0, 0.0, 0, 0),
    (62, "split_low", "Split low", 62.0, 1000.0, 1, 200.0, 0, 0),
    (63, "split_high", "Split high", 1000.0, 11000.0, 1, 2400.0, 0, 0),
    (64, "band_solo", "Band solo", 0, 3, 0, 0, 0, 4),
]
KNOEPFE_NR = {k[0]: k for k in KNOEPFE}

_ZIELE1 = [z[0] for z in ZIELE_D10]
_ZIELE2 = _ZIELE1[:7] + [ZIEL_MOD2_SIEBEN_D10[0]]
_SHAPES = ["Sine", "Tri", "Saw", "Square", "S&H", "Duck", "Duck soft", "Chop 4", "Chop 4 fall", "Curve"]
_SYNC = ["Off", "On"]
_MODE = ["Free", "Retrig", "Free mirror", "Retrig mirror"]

OPTIONEN = {                         # names of the stages of the stepped knobs (our own English panel words)
    1: ["Saw", "Pulse", "Saw drift", "Pulse drift"],
    11: ["Diode", "Ladder"],
    25: ["Off", "On"],
    26: ["Off", "On"],
    27: ["Free", "Retrig"],
    28: [z[0] for z in ECHO_ZEITEN_D18],
    41: _SHAPES, 42: _SYNC, 43: _MODE, 44: _ZIELE1,
    48: _SHAPES, 49: _SYNC, 50: _MODE, 51: _ZIELE2,
    64: ["Off", "Low", "Mid", "High"],
}


def vorgabe_pos(k):
    """Knob position 0..1 of the default value of the row `k`."""
    _, _, _, lo, hi, log, d, _, _ = k
    return math.log(d / lo) / math.log(hi / lo) if log else (d - lo) / (hi - lo)


def ecke_hz(k2, k9):
    """The -3 dB corner in Hz at resonance 0 of the cutoff knobs `k2` (floor) and `k9` [D1]."""
    return D1["boden_hz"] * 2.0 ** (D1["boden_oktaven"] * k2) * 2.0 ** (D1["weg_oktaven"] * k9)


def cutoff_wert(k2, k9):
    """The `cutoff` value (Hz) of `diode` that puts its corner on `ecke_hz`."""
    return ecke_hz(k2, k9) / ECKE_JE_CUTOFF


# ---- engineering constants of the stereo voice v2 (not spec numbers; set by measuring the loudness in tests/rawline_stimme.rs) -------------------
# layer mix: L = A x (1 - LAYER_A_ABSENK x level) + B x LAYER_B; the unison B is normalised to the level of one saw for incoherent voices
LAYER_A_ABSENK = 0.5
LAYER_B = 1.2
# output limiter after volume and pan [Task 10 review]: no look-ahead, so the voice has latency 0. A peak follower per channel (attack at the block's
# minimum, release LIMITER_RELEASE_MS) gives the gain ceiling / max(follower, ceiling), a morph over LIMITER_ANKER (follower in units of the ceiling,
# gain 1/anchor, exactly 1 up to the ceiling, held at 1/4 above 4 times the ceiling); a hard clamp at the ceiling is the last safety.
LIMITER_DECKE_DB = -1.0
LIMITER_DECKE = 10.0 ** (LIMITER_DECKE_DB / 20.0)
LIMITER_ANKER = tuple(1.0 + 3.0 * i / 7.0 for i in range(8))     # equally spaced from 1 to 4: the morph interpolates along its index
# second stage above the first: the follower from 4 to LIMITER_REICHWEITE times the ceiling (the Volume LFO reaches +24 dB = 16 x), gain 4/anchor, so that the
# product of both stages is 1/anchor up to 16 x the ceiling; exactly 1 below 4 x (the first stage alone acts there)
LIMITER_REICHWEITE = 16.0
LIMITER_ANKER2 = tuple(4.0 + (LIMITER_REICHWEITE - 4.0) * i / 7.0 for i in range(8))
LIMITER_RELEASE_MS = 50.0


# The element description (role, prio, device label, the boxes a box belongs with) is not here any more: it comes from the box schemas in `schemas/` (ADR 047).
