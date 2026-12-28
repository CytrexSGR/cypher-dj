"""Recipes of the keys group; registered through the `rezept` decorator of rezept_basis."""
from rezept_basis import AKKORD, ausgang, chorus, delay, filter_env_cutoff, hall, hochpass, je_seite, komp, mono, phaser, pw, rezept, tiefe_mod

# ---------------------------------------------------------------------------------------------------------------- keys


@rezept("keys.piano", "approximated", "physical_string",
        ["Welsh Piano: saw 75 % plus a 15 % pulse at +1 oct +2 st hard-synced to the saw, ladder 40 Hz with env 75 % (90 st) and D 5.22 s.",
         "Velocity scales the filter envelope (the card's touch). The EQ cut at 200-400 Hz is not built (no bell EQ block).",
         "A synthesized piano: no hammer transient and no string beating, as the card says; a physical string model would add them."],
        AKKORD, ["breakdown", "groove"], 3, "Synth piano: saw and synced pulse whose filter brightness decays with the note, velocity sets the touch, short room.",
        upgrade=["physical_string"])
def keys_piano(p):
    cut = p.knob_log(1, "Cutoff", 40, 4)
    amt = p.knob_lin(2, "Env amount", 90, 45)
    dec = p.knob_log(3, "Decay", 0.67, 2.7)
    room = p.knob_lin(4, "Room mix", 0.2, 0.2)
    saw = p.osc("saege", "note.hz", id="saw")
    pu = p.osc("puls", p.tr("note.hz", st=14, id="ton_pu"), pwm=pw(0.15), sync="saw.zyklus", id="pulse")
    x = p.svf(p.mul(p.add(p.mul(saw, 0.75, id="saw_pegel"), pu, id="mix"), 0.4, id="vor"), 20, 0, aus="hp", id="dc_osz")
    fenv = p.mul(p.env(0.001, 5.22, 0, 0.5, id="fenv"), "note.vel", id="fenv_vel")
    x = p.ladder(x, filter_env_cutoff(p, cut, fenv, amt), 0, id="filter")
    x = p.vca(x, p.env(0.001, dec, 0.25, 0.5, id="env"))
    s = hall(p, mono(x), room, decay=0.6, groesse=15)
    s = komp(p, s, ratio=2, schwelle=-18)
    ausgang(p, s, 1.0)


@rezept("keys.electric_piano", "exact", None,
        ["Welsh Electric Piano: saw plus a 5 % pulse at +2 oct +9 st, synced (the kit has sync, so the card's FM substitute is not needed).",
         "Ladder 630 Hz, env 50 % (60 st) with D 0.33 s, scaled by velocity (the bark); amp D 5.14 s to silence.",
         "A tine model (FM operators or a modal resonator) would give a truer bell attack."],
        AKKORD, ["breakdown", "groove"], 2, "Electric piano: saw and synced thin pulse for the tine, velocity bark, long decay to silence, chorus, phaser, room.",
        upgrade=["fm", "modal"])
def keys_electric_piano(p):
    cut = p.knob_log(1, "Cutoff", 630, 3)
    amt = p.knob_lin(2, "Env amount", 60, 60)
    dec = p.knob_log(3, "Decay", 5.14, 3)
    room = p.knob_lin(4, "Room mix", 0.2, 0.2)
    p.osc("saege", "note.hz", id="saw")
    pu = p.osc("puls", p.tr("note.hz", st=33, id="ton_pu"), pwm=pw(0.05), sync="saw.zyklus", id="pulse")
    x = p.svf(p.mul(p.add("saw.aus", pu, id="mix"), 0.4, id="vor"), 20, 0, aus="hp", id="dc_osz")
    fenv = p.mul(p.env(0.001, 0.33, 0, 0.3, id="fenv"), "note.vel", id="fenv_vel")
    x = p.ladder(x, filter_env_cutoff(p, cut, fenv, amt), 0, id="filter")
    x = p.velocity(p.vca(x, p.env(0.001, dec, 0, 0.63, id="env")))
    s = chorus(p, mono(x))
    s = phaser(p, s, 0.2, rate=0.25)
    s = hall(p, s, room, decay=0.8, groesse=20)
    s = komp(p, s, ratio=2, schwelle=-18)
    ausgang(p, s, 1.0)


@rezept("keys.organ", "exact", None,
        ["Welsh Organ: triangles at 0 and -2 oct, no filter, A 0.6 s, R 0.4 s, no velocity.",
         "Rotary = chorus plus a 6.5 Hz tremolo (depth 20 % at the knob midpoint); the drawbar variant could use the `orgel` wavetable instead."],
        AKKORD, ["groove", "breakdown"], 3, "Two-triangle organ: 8' and 16' with a slow click-free attack, rotary-style chorus and tremolo, tube warmth, short room.")
def keys_organ(p):
    att = p.knob_log(1, "Attack", 0.6, 4)
    rel = p.knob_log(2, "Release", 0.4, 4)
    rot = tiefe_mod(p, p.lfo(6.5, id="rotor"), 3, "Rotary", 0.2, id="tremolo")
    drive = p.knob_lin(4, "Drive", 4, 4)
    room = p.knob_lin(5, "Room mix", 0.15, 0.15)
    x = p.add(p.osc("dreieck", "note.hz", id="tri8"), p.osc("dreieck", p.mul("note.hz", 0.25, id="tief"), id="tri16"), id="mix")
    x = p.vca(p.mul(x, 0.4, id="vor"), p.env(att, 10, 1, rel, trig=None, id="env"))
    x = p.velocity(p.mul(x, rot, id="trem_vca"))
    s = chorus(p, mono(x), modus=2)
    s = je_seite(p, s, lambda x, sd: p.roehre(x, drive, id=f"tube{sd}"))
    s = hall(p, s, room, decay=0.7, groesse=20)
    ausgang(p, s, 1.0)


@rezept("keys.mallet", "exact", None,
        ["Glockenspiel [B1] p. 82: triangles at 0 and +2 oct +6 st, ladder 3.8 kHz with env 75 % (90 st) D 0.1 s, amp D 1.2 / R 1.2 s, no sustain.",
         "Room/plate 1.1 s, then high-pass 200 Hz, then a low 1/16 delay, as on the card."],
        AKKORD, ["melody", "breakdown"], 2, "Glockenspiel: two triangles at an inharmonic +2 oct +6 st, a bright filter tick, 1.2 s decay, plate and a soft 16th delay.",
        upgrade=["modal"])
def keys_mallet(p):
    cut = p.knob_log(1, "Cutoff", 3800, 3)
    amt = p.knob_lin(2, "Env amount", 90, 45)
    dec = p.knob_log(3, "Decay", 1.2, 3)
    hmix = p.knob_lin(4, "Hall mix", 0.2, 0.2)
    dmix = p.knob_lin(5, "Delay mix", 0.1, 0.1)
    x = p.add(p.osc("dreieck", "note.hz", id="tri1"), p.osc("dreieck", p.tr("note.hz", st=30, id="ton2"), id="tri2"), id="mix")
    fenv = p.env(0.001, 0.1, 0, 0.1, id="fenv")
    x = p.ladder(p.mul(x, 0.4, id="vor"), filter_env_cutoff(p, cut, fenv, amt), 0, id="filter")
    x = p.velocity(p.vca(x, p.env(0.001, dec, 0, 1.2, id="env")), dark=2500)
    s = hall(p, mono(x), hmix, decay=1.1, groesse=20)
    s = hochpass(p, s, 200, id="eq_hp")
    s = delay(p, s, dmix, takt=0.25, fb=0.2)
    ausgang(p, s, 1.0)


@rezept("keys.chord", "approximated", None,
        ["Trance 5th: squares on the root and +7 st, each a wavetable `rechteck` with 2 unison copies (+-10 cent); open filter, hard gated R.",
         "PWM 6 Hz / 80 %: the wavetable position swings the width 50 % -> 14 % and back (same spectrum as +-36 % around 50 %).",
         "The kick sidechain on the compressor is a plain compressor (no key in a patch)."],
        AKKORD, ["build", "drop"], 4, "Stacked fifth chord: two PWM squares a fifth apart with unison, hard gate envelope, chorus, eighth delay and short hall.")
def keys_chord(p):
    pwm = p.knob_lin(1, "PWM depth", 0.4, 0.4)
    det = p.knob_lin(2, "Detune", 10, 10)
    rel = p.knob_log(3, "Release", 0.01, 4)
    dmix = p.knob_lin(4, "Delay mix", 0.15, 0.15)
    hmix = p.knob_lin(5, "Hall mix", 0.15, 0.15)
    pos = p.mul(p.add(p.lfo(6, id="pwm_lfo"), 1, id="pwm_eins"), pwm, id="pwm_pos")
    a = p.wt(1, 2, "note.hz", verst=det, pos=pos, glatt=0, id="root")
    b = p.wt(1, 2, p.tr("note.hz", st=7, id="quinte_hz"), verst=det, pos=pos, glatt=0, id="fifth")
    x = p.mul(p.add(f"{a}.aus", f"{b}.aus", id="mix"), 0.4, id="vor")
    # twice the velocity gain (both exactly 1 at velocity 100): the bus compressor below takes back most of one of them
    x = p.velocity(p.velocity(p.vca(x, p.env(0.001, 10, 1, rel, id="env"))))
    s = chorus(p, mono(x))
    s = delay(p, s, dmix, takt=0.5, fb=0.3)
    s = hall(p, s, hmix, decay=1.0)
    s = komp(p, s, ratio=4, schwelle=-18)
    ausgang(p, s, 1.0)


@rezept("keys.bell", "approximated", "fm",
        ["Cann Another Bell: one modulator at 7x (C:M 1:7, decay 1 s) on three of four sine carriers (amounts 47 / 74 / 100 %), carriers at 0, -32 and +16 cent.",
         "Carrier decays 7 s, the third carrier 1.2 s ('just over 1 s'); velocity scales carrier and modulator levels.",
         "The index scale (2.5 at amount 100 %) is my choice: Cann's synth defines its own level curve, which a calibrated FM operator block would reproduce."],
        AKKORD, ["breakdown", "intro"], 2, "FM bell: four sine carriers, three rung by one 1:7 modulator that dies in a second, detuned for beating, long ring.",
        upgrade=["fm", "modal"])
def keys_bell(p):
    idx = p.knob_log(1, "Index", 1, 4)
    dec = p.knob_log(2, "Decay", 7, 3)
    hmix = p.knob_lin(3, "Hall mix", 0.3, 0.3)
    dmix = p.knob_lin(4, "Delay mix", 0.1, 0.1)
    vel = "note.vel"
    menv = p.mul(p.env(0.001, 1.0, 0, 1.0, id="mod_env"), vel, id="mod_vel")
    mhz = p.mul("note.hz", 7, id="mod_hz")
    mod = p.osc("sinus", mhz, id="mod")
    roh = p.mul(p.mul(mod, mhz, id="mod_hz_amp"), menv, id="mod_roh")
    traeger = []
    for i, (cent, menge, d) in enumerate(((0, 0.47, dec), (-32, 0.74, dec), (16, 1.0, 1.2), (0, 0, dec)), 1):
        hz = p.tr("note.hz", cent=cent, id=f"c{i}_hz") if cent else "note.hz"
        fm = p.mul(p.mul(roh, idx, id=f"c{i}_idx"), 2.5 * menge, id=f"c{i}_fm") if menge else None
        c = p.osc("sinus", hz, fm=fm, id=f"c{i}")
        traeger.append(p.vca(c, p.env(0.001, d, 0, 3, id=f"c{i}_env")))
    x = p.mul(p.mul(p.summe(*traeger, id="carriers"), vel, id="carrier_vel"), 0.25, id="vor")
    s = hall(p, mono(x), hmix, decay=3.5)
    s = delay(p, s, dmix, takt=1, fb=0.25)
    ausgang(p, s, 1.0)
