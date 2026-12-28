"""Recipes of the drums group; registered through the `rezept` decorator of rezept_basis."""
from rezept_basis import DRUM, ausgang, filter_env_cutoff, gate, hall, komp, mono, rezept, tiefe_mod

# --------------------------------------------------------------------------------------------------------------- drums


@rezept("drums.kick", "exact", None,
        ["Drum pitch is fixed (tune knob, F2 87 Hz at the midpoint), not the played note. Pitch envelope: +24 st falling exponentially (D 50 ms).",
         "Amp A 0 / D 0.12 / S 0 / R 0.12 s (Welsh); a 4 ms noise click; saturation, compressor 4:1 with 10 ms attack, room with 90 ms pre-delay.",
         "The card's multiband EQ is not built (no EQ block)."],
        DRUM, ["drop", "groove"], 5, "Punchy kick: a sine with a fast exponential pitch drop, short body, noise click, saturation and compression.")
def drums_kick(p):
    # Tune reaches down to 36 Hz; `mitte` keeps knob position 0.5 at the value the old range (54.5625 .. 139.68, log) gave: 87.3
    tune = p.knob(1, "Tune", 36, 139.68, log=True, mitte=87.3)
    drop = p.knob_lin(2, "Pitch drop", 24, 24)
    dec = p.knob_log(3, "Decay", 0.12, 2.5)
    klick = p.knob_lin(4, "Click", 0.3, 0.3)
    drive = p.knob_lin(5, "Drive", 4, 4)
    room = p.knob_lin(6, "Room mix", 0.08, 0.08)
    pdec = p.knob(7, "Pitch decay", 0.010, 0.120, log=True, mitte=0.05)   # 10 to 120 ms, the old fixed 50 ms in the middle
    penv = p.env(0.0005, pdec, 0, 0.05, id="pitch_env")
    x = p.osc("sinus", p.tr(tune, st=p.mul(penv, drop, id="pitch_st"), id="pitch"), id="body")
    x = p.vca(x, p.env(0.0005, dec, 0, 0.12, id="env"))
    k = p.mul(p.mul(p.rauschen(id="noise"), p.env(0.0002, 0.004, 0, 0.004, id="click_env"), id="click_roh"), klick, id="click")
    x = p.saett(p.mul(p.add(x, k, id="mix"), 0.6, id="vor"), drive, id="drive")
    s = komp(p, mono(x), ratio=4, attack=10, schwelle=-20)
    s = p.velocity(s, dark=400)
    s = hall(p, s, room, decay=0.3, pre=90, groesse=10)
    ausgang(p, s, 1.0)


@rezept("drums.snare", "exact", None,
        ["Welsh Snare: triangle body (fixed 180 Hz, tune knob) at a fifth of the noise level, noise dominates; body D 0.27 s, noise D 0.12 s.",
         "Body pitch drops 3 st over about 30 ms (the card's derived drum-machine fix). The EQ cut at 200-400 Hz is not built."],
        DRUM, ["drop", "groove"], 5, "Snare: noise-dominated rattle with a short triangle body and a small pitch drop, light saturation, room and compressor.")
def drums_snare(p):
    tune = p.knob_log(1, "Tune", 180, 2)
    snares = p.knob_log(2, "Snares", 1, 2)
    dec = p.knob_log(3, "Decay", 0.27, 2.5)
    ndec = p.knob_log(4, "Noise decay", 0.12, 2.5)
    room = p.knob_lin(5, "Room mix", 0.2, 0.2)
    penv = p.env(0.0005, 0.03, 0, 0.03, id="pitch_env")
    body = p.osc("dreieck", p.tr(tune, st=p.mul(penv, 3, id="pitch_st"), id="pitch"), id="body")
    body = p.mul(p.vca(body, p.env(0.0005, dec, 0, 0.27, id="env")), 0.2, id="body_pegel")
    rausch = p.vca(p.mul(p.rauschen(id="noise"), snares, id="snare_pegel"), p.env(0.0005, ndec, 0, 0.1, id="noise_env"))
    x = p.saett(p.mul(p.add(body, rausch, id="mix"), 0.5, id="vor"), 2, id="drive")
    s = hall(p, mono(x), room, decay=0.9, groesse=20)
    s = komp(p, s, ratio=4, attack=5, schwelle=-18)
    ausgang(p, p.velocity(s, dark=2000), 1.0)


@rezept("drums.clap", "exact", None,
        ["Welsh Clap: noise into the 12 dB filter the card prefers, 1.1 kHz, resonance 30 %, env 50 % (60 st) with D 0.15 s.",
         "32 Hz square LFO on the amplitude, depth 45 %, retriggered by every hit (`neustart`), which makes the multi-hand clap."],
        DRUM, ["drop", "groove"], 4, "Analog clap: filtered noise chopped by a retriggered 32 Hz square, short decay, high-passed plate.")
def drums_clap(p):
    cut = p.knob_log(1, "Cutoff", 1100, 3)
    amt = p.knob_lin(2, "Env amount", 60, 30)
    lfo = p.node("clap_lfo", "lfo", form=3, rate=32, neustart=1)
    p.edge("note.trig", "clap_lfo.trig")
    am = tiefe_mod(p, "clap_lfo.aus", 3, "Clap depth", 0.45, id="clap_am")
    dec = p.knob_log(4, "Decay", 0.11, 2.5)
    hmix = p.knob_lin(5, "Hall mix", 0.2, 0.2)
    fenv = p.env(0.0005, 0.15, 0, 0.15, id="fenv")
    x = p.svf(p.mul(p.rauschen(id="noise"), 0.5, id="vor"), filter_env_cutoff(p, cut, fenv, amt), 0.3, id="filter")
    x = p.vca(p.mul(x, am, id="clap_vca"), p.env(0.0005, dec, 0, 0.115, id="env"))
    x = p.svf(x, 400, 0, aus="hp", id="eq_hp")
    s = hall(p, mono(x), hmix, decay=1.2, pre=20)
    s = komp(p, s, ratio=4, schwelle=-18)
    ausgang(p, p.velocity(s, dark=2000), 1.0)


ACHT_NULL_ACHT = (205.3, 304.4, 369.6, 522.7, 540.0, 800.0)


def metall(p, tune):
    """six squares at the TR-808 cymbal frequencies, transposed by `tune` semitones"""
    return p.mul(p.summe(*[p.osc("puls", p.tr(f, st=tune, id=f"metal_hz{i}"), pwm=0, id=f"metal{i}") for i, f in enumerate(ACHT_NULL_ACHT, 1)], id="metal"), 1 / 6, id="metal_pegel")


@rezept("drums.hihat", "exact", None,
        ["The metallic method: six squares at the TR-808 frequencies (205.3, 304.4, 369.6, 522.7, 540, 800 Hz; engineering values, the card gives the architecture).",
         "Three band-passes at 3 / 6 / 10 kHz, each with its own envelope (decays 1, 0.8, 0.6 x the knob, 60 ms at the midpoint), then a high-pass.",
         "Six oscillators are nodes inside one voice, so a hit costs one voice, not six. The gate after the EQ trims the tail."],
        DRUM, ["groove", "drop"], 4, "Closed hi-hat: six inharmonic squares through three band-passes with their own short envelopes, high-passed, gated, small room.",
        upgrade=["metallic"])
def drums_hihat(p):
    tune = p.knob_lin(1, "Tune", 0, 12)
    dec = p.knob_log(2, "Decay", 0.06, 4)
    hp = p.knob_log(3, "High-pass", 400, 2)
    room = p.knob_lin(4, "Room mix", 0.1, 0.1)
    m = metall(p, tune)
    baender = []
    for i, (f, k) in enumerate(((3000, 1.0), (6000, 0.8), (10000, 0.6)), 1):
        b = p.svf(m, f, 0.3, aus="bp", id=f"band{i}")
        d = p.mul(dec, k, id=f"band{i}_d") if k != 1.0 else dec
        baender.append(p.vca(b, p.env(0.0003, d, 0, 0.03, id=f"band{i}_env")))
    x = p.svf(p.summe(*baender, id="baender"), hp, 0, aus="hp", id="highpass")
    s = gate(p, mono(x), schwelle=-50, release=20)
    s = p.velocity(s, dark=7000)
    s = hall(p, s, room, decay=0.4, groesse=10)
    ausgang(p, s, 1.0)


@rezept("drums.cymbal", "approximated", "metallic",
        ["Welsh Cymbal: noise into a 24 dB ladder, cutoff 89 % = 9.0 kHz (the card's '904 Hz' is the OCR'd 9.04 kHz), resonance 50 %, env 70 %.",
         "A six-square metallic layer is mixed with the noise (knob 3), the card's alternative; then high-pass 400 Hz, distortion and a 3 s hall.",
         "As the card says, a believable ride or crash needs samples or a dense metallic oscillator bank."],
        DRUM, ["build", "drop"], 4, "Crash-like cymbal: noise and a six-square metal layer, resonant filter, high-pass, distortion and a long hall.",
        upgrade=["metallic"])
def drums_cymbal(p):
    cut = p.knob_log(1, "Cutoff", 9040, 2.5)
    dec = p.knob_log(2, "Decay", 1.1, 2.5)
    metal = p.knob_lin(3, "Metal", 0.5, 0.5)
    drive = p.knob_lin(4, "Drive", 9, 9)
    hmix = p.knob_lin(5, "Hall mix", 0.25, 0.25)
    m = metall(p, 0)
    x = p.add(p.mul(p.rauschen(id="noise"), 0.5, id="noise_pegel"), p.mul(m, metal, id="metal_mix"), id="mix")
    fenv = p.env(0.0005, 0.14, 0, 1.8, id="fenv")
    x = p.ladder(x, filter_env_cutoff(p, cut, fenv, 84), 0.5, id="filter")
    x = p.vca(x, p.env(0.0005, dec, 0, 1.0, id="env"))
    x = p.svf(x, 400, 0, aus="hp", id="eq_hp")
    x = p.saett(x, drive, id="drive")
    x = p.velocity(x, dark=6000)
    s = hall(p, mono(x), hmix, decay=3)
    ausgang(p, s, 1.0)
