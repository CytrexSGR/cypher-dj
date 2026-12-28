"""Recipes of the percussion group; registered through the `rezept` decorator of rezept_basis."""
from key_follow import folge, folge_hub
from rezept_basis import DRUM, ausgang, filter_env_cutoff, hall, je_seite, komp, mono, pw, rezept

# ---------------------------------------------------------------------------------------------------------- percussion

@rezept("percussion.tom", "exact", None,
        ["Timpani [B1] p. 83 turned into a tom: squares at the tune pitch and -10 st, ladder 800 Hz / 45 % with env 35 % (42 st) D 0.35 s.",
         "Amp D 0.6 s at the midpoint (rack tom; the card's range 0.4-0.8 s), pitch drop 5 st with a 0.1 s exponential envelope (90 % in ~33 ms)."],
        DRUM, ["groove", "build"], 4, "Analog tom: two squares a minor seventh apart with a quick pitch drop, resonant filter thump and a short room.",
        upgrade=["modal"])
def percussion_tom(p):
    tune = folge(p, 6, p.knob_log(1, "Tune", 110, 2), id="tune_folgt")
    drop = p.knob_lin(2, "Pitch drop", 5, 5)
    dec = p.knob_log(3, "Decay", 0.6, 4)
    amt = p.knob_lin(4, "Env amount", 42, 21)
    room = p.knob_lin(5, "Room mix", 0.15, 0.15)
    penv = p.env(0.0005, 0.1, 0, 0.1, id="pitch_env")
    hz = p.tr(tune, st=p.mul(penv, drop, id="pitch_st"), id="pitch")
    x = p.add(p.osc("puls", hz, pwm=0, id="square1"), p.osc("puls", p.tr(hz, st=-10, id="ton2"), pwm=0, id="square2"), id="mix")
    fenv = p.env(0.0005, 0.35, 0, 0.3, id="fenv")
    x = p.ladder(p.mul(x, 0.4, id="vor"), filter_env_cutoff(p, 800, fenv, amt), 0.45, id="filter")
    x = p.vca(x, p.env(0.0005, dec, 0, 0.4, id="env"))
    s = hall(p, mono(x), room, decay=0.5, groesse=15)
    s = komp(p, s, ratio=4, schwelle=-18)
    ausgang(p, p.velocity(s, dark=2000), 1.0)


@rezept("percussion.shaker", "exact", None,
        ["Castanets [B1] p. 85 retuned (the card's derivation): noise into a ladder at 7.6 kHz with resonance 100 %, a 40 ms grain.",
         "Velocity scales the level, so alternating velocities give the shaker pattern."],
        DRUM, ["groove"], 3, "Shaker: a 40 ms grain of noise ringing a resonant 7.6 kHz filter, high-passed, velocity-sensitive, tiny room.")
def percussion_shaker(p):
    cut = p.knob_log(1, "Cutoff", 7600, 2)
    dec = p.knob_log(2, "Decay", 0.04, 2.5)
    room = p.knob_lin(3, "Room mix", 0.15, 0.15)
    x = p.ladder(p.mul(p.rauschen(id="noise"), 0.5, id="vor"), cut, 1.0, id="filter")
    x = p.vca(p.vca(x, p.env(0.0005, dec, 0, 0.04, id="env")), "note.vel")
    x = p.svf(x, 600, 0, aus="hp", id="eq_hp")
    s = hall(p, mono(x), room, decay=0.3, groesse=8)
    ausgang(p, s, 1.0)


@rezept("percussion.conga", "exact", None,
        ["Welsh Conga: squares at the tune pitch and +1 oct +2 st (the second at 0.47 = -6.5 dB), ladder 300 Hz / 40 %, env 50 % (60 st) D 0.02 s S 80 %.",
         "Amp D 0.15 s, mono. The EQ boost and cut are not built."],
        DRUM, ["groove"], 3, "Conga: two squares a ninth apart with a quick filter slap and a 150 ms decay, short room and compressor.",
        upgrade=["modal"])
def percussion_conga(p):
    tune = folge(p, 5, p.knob_log(1, "Tune", 220, 2), id="tune_folgt")
    cut = p.knob_log(2, "Cutoff", 300, 2.5)
    dec = p.knob_log(3, "Decay", 0.15, 2.5)
    room = p.knob_lin(4, "Room mix", 0.15, 0.15)
    x = p.add(p.osc("puls", tune, pwm=0, id="square1"), p.mul(p.osc("puls", p.tr(tune, st=14, id="ton2"), pwm=0, id="square2"), 0.47, id="sq2_pegel"), id="mix")
    fenv = p.env(0.0005, 0.02, 0.8, 0.15, id="fenv")
    x = p.ladder(p.mul(x, 0.4, id="vor"), filter_env_cutoff(p, cut, fenv, 60), 0.4, id="filter")
    x = p.vca(x, p.env(0.0005, dec, 0, 0.15, id="env"))
    s = hall(p, mono(x), room, decay=0.4, groesse=10)
    s = komp(p, s, ratio=4, schwelle=-18)
    ausgang(p, p.velocity(s, dark=1200), 1.0)


@rezept("percussion.rim", "exact", None,
        ["Welsh Side Stick: noise into a self-oscillating ladder at 2.7 kHz (resonance 100 %), env 85 % (102 st) D 1.19 s, amp D 90 ms.",
         "The resonant filter is the card's band-pass; very short room after it.",
         "Measured: with the transcribed env 85 % and filter D 1.19 s the cutoff stays near the top of its range for the whole 90 ms click, so the ring sits near 11 kHz, not at 2.7 kHz. A shorter filter decay (0.19 s?) would bring it to 2.7 kHz; the OCR'd table cannot settle it."],
        DRUM, ["groove"], 3, "Rim shot: a 90 ms click of noise ringing a self-oscillating 2.7 kHz filter, very short room.")
def percussion_rim(p):
    cut = folge(p, 5, p.knob_log(1, "Cutoff", 2700, 2), id="cut_folgt")
    amt = folge_hub(p, 5, p.knob_lin(2, "Env amount", 102, 51), id="amt_folgt")
    dec = p.knob_log(3, "Decay", 0.09, 3)
    room = p.knob_lin(4, "Room mix", 0.12, 0.12)
    fenv = p.env(0.0005, 1.19, 0, 0.1, id="fenv")
    x = p.ladder(p.mul(p.rauschen(id="noise"), 0.5, id="vor"), filter_env_cutoff(p, cut, fenv, amt), 1.0, id="filter")
    x = p.vca(x, p.env(0.0005, dec, 0, 0.01, id="env"))
    x = p.velocity(x, dark=4000)
    s = hall(p, mono(x), room, decay=0.25, groesse=6)
    ausgang(p, s, 1.0)


@rezept("percussion.metallic", "exact", None,
        ["Cowbell: pulses of 10 % and 35 % at the CR-8000's measured 587 and 845 Hz (the card's frequency cross-check) instead of Welsh's +5 st.",
         "Ladder 8.1 kHz, env 65 % (78 st) D 0.02 s S 65 %, amp D 0.15 s; high-pass 500 Hz, short room, optional saturation."],
        DRUM, ["groove"], 3, "Analog cowbell: two narrow pulses at 587 and 845 Hz, a bright filter snap, 150 ms decay and a short room.",
        upgrade=["metallic"])
def percussion_metallic(p):
    tune = p.knob_lin(1, "Tune", 0, 12)
    dec = p.knob_log(2, "Decay", 0.15, 3)
    room = p.knob_lin(3, "Room mix", 0.12, 0.12)
    drive = p.knob_lin(4, "Drive", 3, 3)
    x = p.add(p.osc("puls", p.tr(folge(p, 5, 587, id="hz1"), st=tune, id="ton1"), pwm=pw(0.10), id="pulse1"),
              p.osc("puls", p.tr(folge(p, 5, 845, id="hz2"), st=tune, id="ton2"), pwm=pw(0.35), id="pulse2"), id="mix")
    x = p.svf(p.mul(x, 0.4, id="vor"), 20, 0, aus="hp", id="dc_osz")
    fenv = p.env(0.0005, 0.02, 0.65, 0.15, id="fenv")
    x = p.ladder(x, filter_env_cutoff(p, 8100, fenv, 78), 0, id="filter")
    x = p.vca(x, p.env(0.0005, dec, 0, 0.15, id="env"))
    x = p.svf(x, 500, 0, aus="hp", id="eq_hp")
    s = hall(p, mono(x), room, decay=0.4, groesse=10)
    s = je_seite(p, s, lambda x, sd: p.saett(x, drive, id=f"drive{sd}"))
    ausgang(p, p.velocity(s, dark=2000), 1.0)
