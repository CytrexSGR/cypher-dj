"""Recipes of the pluck group; registered through the `rezept` decorator of rezept_basis."""
from rezept_basis import AKKORD, ausgang, chorus, delay, filter_env_cutoff, gate, hall, hochpass, komp, mono, pw, rezept, tiefe_mod

# --------------------------------------------------------------------------------------------------------------- pluck


@rezept("pluck.synth", "exact", None,
        ["Cann 'Thin': a pulse of width 1/3 (every third harmonic missing, a comb-like spectrum) into a 12 dB band-pass at 2 kHz, resonance 32 %.",
         "Filter env D 91 ms, S 7/127, R 142 ms, amount 58/127 of 48 st (22 st); velocity -> cutoff 100 % is 24 st per unit velocity below full.",
         "'8-tap/gated reverb' is the hall followed by a gate."],
        AKKORD, ["groove", "build"], 4, "Thin synth pluck: a combed pulse through a resonant 2 kHz band-pass with a fast envelope, velocity on the cutoff, gated verb.")
def pluck_synth(p):
    cut = p.knob_log(1, "Cutoff", 2000, 2.8)
    res = p.knob_lin(2, "Resonance", 0.32, 0.25)
    vamt = p.knob_lin(3, "Velocity amount", 24, 24)
    dec = p.knob_log(4, "Decay", 0.3, 2.4)
    hmix = p.knob_lin(5, "Hall mix", 0.25, 0.25)
    dmix = p.knob_lin(6, "Delay mix", 0.12, 0.12)
    x = p.osc("puls", "note.hz", pwm=pw(1 / 3), id="pulse")
    x = p.svf(p.mul(x, 0.5, id="vor"), 20, 0, aus="hp", id="dc_osz")
    fenv = p.env(0.001, 0.091, 7 / 127, 0.142, id="fenv")
    vel_st = p.mul(p.add("note.vel", -1, id="vel_rel"), vamt, id="vel_st")
    st = p.add(p.mul(fenv, 22, id="fenv_st"), vel_st, id="cut_st")
    x = p.svf(x, p.tr(cut, st=st, id="cutoff"), res, aus="bp", id="bandpass")
    x = p.velocity(p.vca(x, p.env(0.001, dec, 0, 0.1, id="env")))
    s = chorus(p, mono(x), modus=3)
    s = hall(p, s, hmix, decay=1.5, groesse=30)
    s = gate(p, s, schwelle=-45, release=60)
    s = delay(p, s, dmix, takt=0.25, fb=0.3)
    ausgang(p, s, 1.0)


@rezept("pluck.mallet", "exact", None,
        ["Xylophone [B1] p. 84: triangles at 0 and +1 oct +10 st, ladder 300 Hz with env 60 % (72 st) and D 0.53 s, amp D 1.88 / R 1.78 s.",
         "Tremolo 7.5 Hz, depth 5 % (bar ringing)."],
        AKKORD, ["melody", "groove"], 3, "Wooden xylophone: two triangles at +1 oct +10 st, a filter envelope for the strike, 1.9 s decay with light tremolo.",
        upgrade=["modal"])
def pluck_mallet(p):
    cut = p.knob_log(1, "Cutoff", 300, 3)
    amt = p.knob_lin(2, "Env amount", 72, 36)
    dec = p.knob_log(3, "Decay", 1.88, 3)
    trem = tiefe_mod(p, p.lfo(7.5, form=1, id="trem_lfo"), 4, "Tremolo", 0.05, id="tremolo")
    room = p.knob_lin(5, "Room mix", 0.2, 0.2)
    dmix = p.knob_lin(6, "Delay mix", 0.08, 0.08)
    x = p.add(p.osc("dreieck", "note.hz", id="tri1"), p.osc("dreieck", p.tr("note.hz", st=22, id="ton2"), id="tri2"), id="mix")
    fenv = p.env(0.001, 0.53, 0, 0.3, id="fenv")
    x = p.ladder(p.mul(x, 0.4, id="vor"), filter_env_cutoff(p, cut, fenv, amt), 0, id="filter")
    x = p.vca(x, p.env(0.001, dec, 0, 1.78, id="env"))
    x = p.velocity(p.mul(x, trem, id="trem_vca"), dark=1500)
    s = hall(p, mono(x), room, decay=0.6, groesse=15)
    s = delay(p, s, dmix, takt=0.25, fb=0.2)
    s = hochpass(p, s, 200, id="eq_hp")
    ausgang(p, s, 1.0)


@rezept("pluck.string", "exact", None,
        ["Guitar Acoustic [B1] p. 55: 25 % pulse master and a 10 % pulse at +10 st synced to it (the kit has sync), ladder 3.1 kHz, env 70 %.",
         "The pick: a 5 ms noise burst (the card's 'very short noise burst'); amp D 1.7 / R 1.7 s.",
         "The bell EQ cut at 300-500 Hz is not built. A physical string (Karplus-Strong) block would make the string itself."],
        AKKORD, ["melody", "groove"], 3, "Plucked string: synced pulse pair with a noise pick and a falling filter, 1.7 s decay, light chorus and room.",
        upgrade=["physical_string"])
def pluck_string(p):
    cut = p.knob_log(1, "Cutoff", 3100, 3)
    amt = p.knob_lin(2, "Env amount", 84, 42)
    dec = p.knob_log(3, "Decay", 1.7, 3)
    pick = p.knob_lin(4, "Pick noise", 0.5, 0.5)
    room = p.knob_lin(5, "Room mix", 0.2, 0.2)
    p.osc("puls", "note.hz", pwm=pw(0.25), id="master")
    sl = p.osc("puls", p.tr("note.hz", st=10, id="ton_sl"), pwm=pw(0.1), sync="master.zyklus", id="slave")
    stoss = p.mul(p.rauschen(id="noise"), p.env(0.0005, 0.005, 0, 0.003, id="pick_env"), id="pick")
    x = p.add("master.aus", sl, p.mul(stoss, pick, id="pick_pegel"), id="mix")
    x = p.svf(p.mul(x, 0.35, id="vor"), 20, 0, aus="hp", id="dc_osz")
    fenv = p.env(0.001, 0.35, 0, 0.29, id="fenv")
    x = p.ladder(x, filter_env_cutoff(p, cut, fenv, amt), 0, id="filter")
    x = p.velocity(p.vca(x, p.env(0.001, dec, 0, 1.7, id="env")), dark=1500)
    s = chorus(p, mono(x), mix=0.3)
    s = hall(p, s, room, decay=0.7, groesse=20)
    s = komp(p, s, ratio=4, attack=1, schwelle=-18)
    ausgang(p, s, 1.0)


@rezept("pluck.stab", "approximated", None,
        ["Velocity -> cutoff (24 st per unit below full velocity) and a second envelope on the resonance (+0.5, D 80 ms) as on the card.",
         "Key scaling is linear in Hz (the kit has no logarithm block): -0.03 st per Hz above C4, so upper octaves are cut away.",
         "The kick sidechain is left out (no key in a patch)."],
        AKKORD, ["drop", "build"], 4, "House stab: two detuned saws with a snappy filter, velocity brightness, resonance blip on the attack, short room.")
def pluck_stab(p):
    cut = p.knob_log(1, "Cutoff", 400, 4)
    amt = p.knob_lin(2, "Env amount", 48, 24)
    vamt = p.knob_lin(3, "Velocity amount", 24, 24)
    dec = p.knob_log(4, "Decay", 0.22, 3)
    room = p.knob_lin(5, "Room mix", 0.15, 0.15)
    dmix = p.knob_lin(6, "Delay mix", 0.1, 0.1)
    x = p.add(p.osc("saege", "note.hz", id="saw1"), p.osc("saege", p.tr("note.hz", cent=8, id="ton2"), id="saw2"), id="mix")
    fenv = p.env(0.001, 0.15, 0, 0.1, id="fenv")
    renv = p.env(0.001, 0.08, 0, 0.05, id="reso_env")
    taste = p.mul(p.add("note.hz", -261.63, id="ueber_c4"), -0.03, id="key_st")
    vel_st = p.mul(p.add("note.vel", -1, id="vel_rel"), vamt, id="vel_st")
    st = p.add(p.mul(fenv, amt, id="fenv_st"), vel_st, taste, id="cut_st")
    reso = p.add(0.2, p.mul(renv, 0.5, id="reso_mod"), id="reso")
    x = p.ladder(p.mul(x, 0.4, id="vor"), p.tr(cut, st=st, id="cutoff"), reso, id="filter")
    x = p.vca(x, p.env(0.001, dec, 0, 0.1, id="env"))
    x = p.velocity(p.saett(x, 3, id="drive"), dark=1500)
    s = hall(p, mono(x), room, decay=0.6, groesse=15)
    s = delay(p, s, dmix, takt=0.5, fb=0.25)
    ausgang(p, s, 1.0)
