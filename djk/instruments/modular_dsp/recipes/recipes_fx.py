"""Recipes of the fx group; registered through the `rezept` decorator of rezept_basis."""
from rezept_basis import AKKORD_TIEF, ausgang, delay, faltung, filter_env_cutoff, hall, hochpass, limiter, mono, phaser, rezept, tiefe_mod, tiefpass

# ------------------------------------------------------------------------------------------------------------------ fx


@rezept("fx.riser", "exact", None,
        ["Noise into a 12 dB band-pass a quarter open (300 Hz, resonance 25 %); a mod envelope with a 4 s attack (knob), no decay or sustain, opens it 60 st.",
         "Amp: immediate attack, full sustain, 1.5 s release. The upward wet automation comes from the host, as the card says (the hall mix is a knob)."],
        {"art": "note", "noten": [60], "sekunden": 4.0}, ["build"], 4, "Noise riser: white noise through a band-pass that sweeps up over four seconds into a long hall.")
def fx_riser(p):
    cut = p.knob_log(1, "Cutoff", 300, 3)
    rise = p.knob_log(2, "Rise time", 4, 4)
    amt = p.knob_lin(3, "Env amount", 60, 30)
    hmix = p.knob_lin(4, "Hall mix", 0.35, 0.35)
    menv = p.env(rise, 0.001, 0, 2, id="mod_env")
    x = p.svf(p.mul(p.rauschen(id="noise"), 0.5, id="vor"), filter_env_cutoff(p, cut, menv, amt), 0.25, aus="bp", id="bandpass")
    x = p.velocity(p.vca(x, p.env(0.001, 0.1, 1, 1.5, id="env")))
    s = hall(p, mono(x), hmix, decay=5)
    ausgang(p, s, 1.0)


@rezept("fx.downlifter", "exact", None,
        ["The riser inverted: the band-pass starts three quarters open (3.6 kHz) and the same slow envelope pulls it down 48 st (negative amount).",
         "Hall (long) then a 1/4 delay; the downward wet automation comes from the host."],
        {"art": "note", "noten": [60], "sekunden": 4.0}, ["breakdown", "outro"], 2, "Noise downlifter: a band-passed noise wash that falls from bright to dark over four seconds into hall and delay.")
def fx_downlifter(p):
    cut = p.knob_log(1, "Cutoff", 3600, 3)
    fall = p.knob_log(2, "Fall time", 4, 4)
    amt = p.knob_lin(3, "Env amount", 48, 24)
    hmix = p.knob_lin(4, "Hall mix", 0.35, 0.35)
    dmix = p.knob_lin(5, "Delay mix", 0.15, 0.15)
    menv = p.env(fall, 0.001, 0, 2, id="mod_env")
    neg = p.mul(amt, -1, id="amt_neg")
    x = p.svf(p.mul(p.rauschen(id="noise"), 0.5, id="vor"), filter_env_cutoff(p, cut, menv, neg), 0.25, aus="bp", id="bandpass")
    x = p.velocity(p.vca(x, p.env(0.001, 0.1, 1, 1.5, id="env")))
    s = hall(p, mono(x), hmix, decay=5)
    s = delay(p, s, dmix, takt=1, fb=0.3)
    ausgang(p, s, 1.0)


@rezept("fx.impact", "approximated", None,
        ["Sine body (60 Hz, tune knob) with a pitch fall of 18 st over ~200 ms (exponential, D 0.2 s), body D 1.2 s; noise debris band-passed at 1 kHz, D 0.12 s.",
         "Heavy saturation, hall (6 s, 45 ms pre-delay), limiter. The reversed crash layer needs a sample and is left out; the EQ is not built.",
         "The slow LFO on the reverb wet is left out: the hall mix must stay on a knob (convention)."],
        {"art": "note", "noten": [60], "sekunden": 3.0}, ["drop", "transition"], 5, "Cinematic impact: a sine boom falling an octave and a half, noise debris, heavy saturation and a long hall.")
def fx_impact(p):
    tune = p.knob_log(1, "Tune", 60, 2)
    drop = p.knob_lin(2, "Pitch drop", 18, 18)
    dec = p.knob_log(3, "Decay", 1.2, 2.5)
    debris = p.knob_lin(4, "Debris", 0.5, 0.5)
    drive = p.knob_lin(5, "Drive", 15, 9)
    hmix = p.knob_lin(6, "Hall mix", 0.3, 0.3)
    penv = p.env(0.0005, 0.2, 0, 0.2, id="pitch_env")
    body = p.osc("sinus", p.tr(tune, st=p.mul(penv, drop, id="pitch_st"), id="pitch"), id="body")
    body = p.vca(body, p.env(0.0005, dec, 0, 1.5, id="env"))
    n = p.svf(p.rauschen(id="noise"), 1000, 0.2, aus="bp", id="debris_bp")
    n = p.mul(p.vca(n, p.env(0.0005, 0.12, 0, 0.1, id="debris_env")), debris, id="debris")
    x = p.velocity(p.saett(p.mul(p.add(body, n, id="mix"), 0.5, id="vor"), drive, id="drive"))
    s = hall(p, mono(x), hmix, decay=6, pre=45)
    s = limiter(p, s, decke=-1)
    ausgang(p, s, 1.0)


@rezept("fx.noise", "exact", None,
        ["Ocean Waves [B1] p. 108: noise into a 24 dB ladder at 4.3 kHz, resonance 30 %, amp A 0.4 / R 1.0 s.",
         "LFO triangle 0.2 Hz, depth 75 % on the amplitude (the level swings between 25 % and 100 %). The optional chorus and the foghorn saw are left out."],
        {"art": "akkord", "noten": [57, 61, 64, 69], "sekunden": 6.0}, ["intro", "breakdown"], 1, "Ocean wind: filtered noise swelling slowly at 0.2 Hz, long hall, high- and low-passed.")
def fx_noise(p):
    cut = p.knob_log(1, "Cutoff", 4300, 3)
    am = tiefe_mod(p, p.lfo(p.knob_log(3, "Swell rate", 0.2, 4), form=1, id="swell"), 2, "Swell depth", 0.75, id="swell_am")
    att = p.knob_log(4, "Attack", 0.4, 4)
    hmix = p.knob_lin(5, "Hall mix", 0.35, 0.35)
    x = p.ladder(p.mul(p.rauschen(id="noise"), 0.3, id="vor"), cut, 0.3, id="filter")
    x = p.velocity(p.vca(p.mul(x, am, id="swell_vca"), p.env(att, 10, 1, 1.0, id="env")))
    s = hall(p, mono(x), hmix, decay=4)
    s = hochpass(p, s, 80, id="eq_hp")
    s = tiefpass(p, s, 12000, id="eq_lp")
    ausgang(p, s, 1.0)


@rezept("fx.texture", "exact", None,
        ["Nerd-O-Tron 2000 [B1] p. 108: saw plus square at +2 oct, ladder 680 Hz / 85 %, amp R 2 s; each layer is a wavetable with 3 copies (+-12 cent) for width.",
         "'Noise as LFO source': a random (S&H) LFO at 0.9 Hz smoothed over 100 ms, depth 25 % = +-15 st on the cutoff.",
         "Phaser, 1/4 delay with 40 % feedback, convolution with the spring impulse `feder-ir.f32` (a short metallic IR from proben.rs), high-pass."],
        AKKORD_TIEF, ["intro", "breakdown"], 2, "Machine texture bed: saw and square two octaves apart, a resonant filter wandering at random, phaser, delay and spring.")
def fx_texture(p):
    cut = p.knob_log(1, "Cutoff", 680, 3)
    res = p.knob_lin(2, "Resonance", 0.85, 0.15)
    rnd = p.knob_lin(3, "Random depth", 15, 15)
    ph = p.knob_lin(4, "Phaser mix", 0.4, 0.4)
    dmix = p.knob_lin(5, "Delay mix", 0.25, 0.25)
    fmix = p.knob_lin(6, "Spring mix", 0.3, 0.3)
    a = p.wt(0, 3, "note.hz", verst=12, id="saws")
    b = p.wt(1, 3, p.mul("note.hz", 4, id="okt2"), verst=12, id="squares")
    p.node("zufall", "lfo", form=4, rate=0.9)
    p.node("zufall_glatt", "glatt", zeit=0.1)
    p.edge("zufall.aus", "zufall_glatt.x")
    x = p.mul(p.add(f"{a}.aus", f"{b}.aus", id="mix"), 0.35, id="vor")
    x = p.ladder(x, p.tr(cut, st=p.mul("zufall_glatt.aus", rnd, id="rnd_st"), id="cutoff"), res, id="filter")
    x = p.velocity(p.vca(x, p.env(0.005, 10, 1, 2.0, id="env")))
    s = phaser(p, mono(x), ph, rate=0.1)
    s = delay(p, s, dmix, takt=1, fb=0.4)
    s = faltung(p, s, fmix, "feder-ir.f32", laenge_max=1500)
    s = hochpass(p, s, 40, id="eq_hp")
    ausgang(p, s, 1.0)
