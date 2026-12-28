"""Recipes of the lead group; registered through the `rezept` decorator of rezept_basis."""
from rezept_basis import AKKORD, MONO_LEAD, ausgang, chorus, delay, filter_env_cutoff, gate, hall, mono, pw, rezept
from recipes_bass import acid_kern

# ---------------------------------------------------------------------------------------------------------------- lead


@rezept("lead.mono", "exact", None,
        ["The two squares at -10/+10 cent are one wavetable node (`rechteck` at width 50 %, 2 copies, +-10 cent)."],
        MONO_LEAD, ["drop", "melody"], 3, "Mellow 70s mono lead: two squares 10 cent apart, open filter, fast 20 ms glide, overdrive, eighth delay and short hall.")
def lead_mono(p):
    cut = p.knob_log(1, "Cutoff", 20000, 20)
    drive = p.knob_lin(2, "Drive", 6, 6)
    rel = p.knob_log(3, "Release", 0.35, 3)
    dmix = p.knob_lin(4, "Delay mix", 0.15, 0.15)
    hmix = p.knob_lin(5, "Hall mix", 0.2, 0.2)
    hz = p.glide(0.02)
    osz = p.wt(1, 2, hz, verst=10, id="squares")
    x = p.ladder(p.mul(f"{osz}.aus", 0.5, id="vor"), cut, 0, id="filter")
    x = p.vca(x, p.env(0.001, 10, 1, rel, id="env"))
    x = p.velocity(p.saett(x, drive, id="drive"))
    s = delay(p, mono(x), dmix, takt=0.5, fb=0.3)
    s = hall(p, s, hmix, decay=1.2, groesse=25)
    ausgang(p, s, 1.0)


@rezept("lead.poly", "exact", None,
        ["Brass Section [B1] p. 91: the 100 % filter envelope (120 st) opens the 40 Hz ladder fully in 30 ms and holds it open.",
         "PWM depth 45 % is read as a pulse-width swing of +-20 % (pwm input 0.45)."],
        AKKORD, ["melody", "breakdown"], 3, "Brassy poly lead: two pulse waves with 5.5 Hz PWM, a fast-opening ladder, chorus, eighth delay and hall.")
def lead_poly(p):
    cut = p.knob_log(1, "Cutoff", 40, 4)
    amt = p.knob_lin(2, "Env amount", 120, 60)
    pwm = p.knob_lin(3, "PWM depth", 0.45, 0.45)
    dmix = p.knob_lin(4, "Delay mix", 0.15, 0.15)
    hmix = p.knob_lin(5, "Hall mix", 0.2, 0.2)
    lfo = p.mul(p.lfo(5.5, form=1, id="pwm_lfo"), pwm, id="pwm")
    o1 = p.osc("puls", p.tr("note.hz", cent=-10, id="ton1"), pwm=lfo, id="pulse1")
    o2 = p.osc("puls", p.tr("note.hz", st=12, cent=10, id="ton2"), pwm=p.add(lfo, pw(0.2), id="pwm2"), id="pulse2")
    x = p.svf(p.mul(p.add(o1, o2, id="mix"), 0.4, id="vor"), 20, 0, aus="hp", id="dc_osz")
    fenv = p.env(0.03, 10, 1, 0.6, id="fenv")
    x = p.ladder(x, filter_env_cutoff(p, cut, fenv, amt), 0, id="filter")
    x = p.velocity(p.vca(x, p.env(0.001, 10, 1, 0.35, id="env")))
    s = chorus(p, mono(x))
    s = delay(p, s, dmix, takt=0.5, fb=0.3)
    s = hall(p, s, hmix, decay=2.0)
    ausgang(p, s, 1.0)


@rezept("lead.supersaw", "exact", None,
        ["The card's voice problem is gone: 7 detuned saws are one wavetable node (7 copies), so a note costs one voice and 8 notes fit.",
         "'As far apart as possible without separating' is 25 cent for the outermost copy at the knob midpoint (my choice).",
         "Gate after the hall (threshold -40 dBFS) cuts the tail; the optional parallel compression is left out."],
        AKKORD, ["drop", "build"], 5, "Trance supersaw: seven detuned saws in one voice, spread wide, hall with pre-delay, gated tail and a short delay.")
def lead_supersaw(p):
    det = p.knob_lin(1, "Detune", 25, 25)
    breite = p.knob_lin(2, "Width", 0.7, 0.3)
    cut = p.knob_log(3, "Cutoff", 20000, 20)
    hmix = p.knob_lin(4, "Hall mix", 0.3, 0.3)
    dmix = p.knob_lin(5, "Delay mix", 0.12, 0.12)
    osz = p.wt(0, 7, "note.hz", verst=det, breite=breite, id="saws")
    env = p.env(0.005, 0.3, 0.6, 0.4, id="env")
    s = ("s", p.svf(f"{osz}.l", cut, 0, id="filter_l"), p.svf(f"{osz}.r", cut, 0, id="filter_r"))
    s = ("s", p.vca(s[1], env), p.vca(s[2], env))
    s = hall(p, p.velocity(s), hmix, decay=2.5, pre=40)
    s = gate(p, s, schwelle=-40, release=80)
    s = delay(p, s, dmix, takt=0.5, fb=0.25)
    ausgang(p, s, 1.0)


@rezept("lead.acid", "exact", None,
        ["The acid bass patch with every oscillator one octave up (the card's derived lift); tube drive instead of the bass's tanh drive."],
        MONO_LEAD, ["build", "drop"], 5, "Acid lead: the 303-style acid bass lifted an octave, 60 % resonance, tube drive and a dotted 16th delay.")
def lead_acid(p):
    x = acid_kern(p, 1)
    drive = p.knob_lin(4, "Drive", 6, 6)
    x = p.velocity(p.roehre(x, drive, id="tube"))
    dmix = p.knob_lin(5, "Delay mix", 0.15, 0.15)
    hmix = p.knob_lin(6, "Hall mix", 0.1, 0.1)
    s = delay(p, mono(x), dmix, takt=0.375, fb=0.3)
    s = hall(p, s, hmix, decay=1.0, groesse=30)
    ausgang(p, s, 1.0)


@rezept("lead.sync", "exact", None,
        ["The card says hard sync is missing; the kit's oscillators have had a `sync` input since slice 1 (`zyklus` of a master into `sync`), so the patch uses it.",
         "That sync smooths only the half of the step after the reset, so a fast sync sweep aliases; a band-limited sync oscillator would remove it.",
         "Unison is a second master/slave pair 8 cent up. The card gives no osc 2 offset; +7 st at the knob midpoint is my choice (an integer ratio would hide the sync)."],
        MONO_LEAD, ["drop", "melody"], 5, "Screaming sync lead: a square hard-synced to a silent master, tuned up, with slow 4.5 cent vibrato and light drive.",
        upgrade=["hard_sync"])
def lead_sync(p):
    syn = p.knob_lin(1, "Sync pitch", 7, 7)
    cut = p.knob_log(2, "Cutoff", 20000, 20)
    drive = p.knob_lin(3, "Drive", 3, 3)
    dmix = p.knob_lin(4, "Delay mix", 0.15, 0.15)
    hmix = p.knob_lin(5, "Hall mix", 0.2, 0.2)
    hz = p.glide(0.02)
    vib = p.mul(p.lfo(0.66, form=1, id="vib_lfo"), 4.5, id="vib")
    stimmen = []
    for i, cent in ((1, 0), (2, 8)):
        mhz = p.tr(hz, cent=cent, id=f"master_hz{i}") if cent else hz
        p.osc("saege", mhz, id=f"master{i}")
        stimmen.append(p.osc("puls", p.tr(mhz, st=syn, cent=vib, id=f"slave_hz{i}"), pwm=0, sync=f"master{i}.zyklus", id=f"slave{i}"))
    x = p.ladder(p.mul(p.add(*stimmen, id="mix"), 0.3, id="vor"), cut, 0, id="filter")
    x = p.vca(x, p.env(0.001, 10, 1, 0.6, id="env"))
    x = p.velocity(p.saett(x, drive, id="drive"))
    s = delay(p, mono(x), dmix, takt=0.5, fb=0.3)
    s = hall(p, s, hmix, decay=1.5)
    ausgang(p, s, 1.0)


@rezept("lead.fm", "exact", None,
        ["Carrier on the played note, modulator at 1:2. Index 1 at sustain plus an attack envelope adding 3 (the bite), scaled by velocity.",
         "Amp envelope A 5 ms, D 1.2 s, S 45 %, R 0.3 s inside the card's ranges; optional 12 dB low-pass at 9 kHz included."],
        AKKORD, ["melody", "breakdown"], 3, "Digital FM lead: sine carrier with a 1:2 modulator whose index jumps at the attack and settles, velocity sets the bite.",
        upgrade=["fm"])
def lead_fm(p):
    idx = p.knob_log(1, "Index", 1, 4)
    biss = p.knob_lin(2, "Bite", 3, 3)
    dec = p.knob_log(3, "Decay", 1.2, 2.5)
    dmix = p.knob_lin(4, "Delay mix", 0.15, 0.15)
    hmix = p.knob_lin(5, "Hall mix", 0.2, 0.2)
    menv = p.env(0.001, 0.3, 0, 0.3, id="mod_env")
    index = p.add(idx, p.mul(p.mul(menv, biss, id="biss_env"), "note.vel", id="biss_vel"), id="index")
    mhz = p.mul("note.hz", 2, id="mod_hz")
    mod = p.osc("sinus", mhz, id="mod")
    fm = p.mul(mod, p.mul(mhz, index, id="fm_tiefe"), id="fm")
    x = p.osc("sinus", "note.hz", fm=fm, id="carrier")
    x = p.svf(x, 9000, 0, id="lp")
    x = p.velocity(p.vca(x, p.env(0.005, dec, 0.45, 0.3, id="env")))
    s = chorus(p, mono(x), mix=0.5)
    s = delay(p, s, dmix, takt=0.5, fb=0.3)
    s = hall(p, s, hmix, decay=1.8)
    ausgang(p, s, 1.0)


@rezept("lead.arp", "exact", None,
        ["The kit has no arpeggiator: the notes must come from the host, as the card says. The sound is complete.",
         "Saw plus 30 % pulse 7 cent up; filter envelope D 0.12 s; 24 dB high-pass at 300 Hz (the card gives no slope); delay damped at 3 kHz ('filtered')."],
        AKKORD, ["build", "groove"], 4, "Bright arp lead: saw and pulse with a short filter blip, high-passed off the bass, tempo-synced 16th delay.")
def lead_arp(p):
    cut = p.knob_log(1, "Cutoff", 900, 3)
    amt = p.knob_lin(2, "Env amount", 36, 36)
    hp = p.knob_log(3, "High-pass", 300, 3)
    dmix = p.knob_lin(4, "Delay mix", 0.25, 0.25)
    hmix = p.knob_lin(5, "Hall mix", 0.12, 0.12)
    x = p.add(p.osc("saege", "note.hz", id="saw"), p.osc("puls", p.tr("note.hz", cent=7, id="ton_pu"), pwm=pw(0.3), id="pulse"), id="mix")
    x = p.svf(p.mul(x, 0.5, id="vor"), 20, 0, aus="hp", id="dc_osz")
    fenv = p.env(0.001, 0.12, 0, 0.05, id="fenv")
    x = p.ladder(x, filter_env_cutoff(p, cut, fenv, amt), 0.2, id="filter")
    x = p.svf(x, hp, 0, pole=4, aus="hp", id="highpass")
    x = p.velocity(p.vca(x, p.env(0.001, 0.15, 0.15, 0.08, id="env")))
    s = delay(p, mono(x), dmix, takt=0.25, fb=0.35, daempf=3000)
    s = hall(p, s, hmix, decay=1.0)
    ausgang(p, s, 1.0)
