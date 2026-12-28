"""Recipes of the pad group; registered through the `rezept` decorator of rezept_basis."""
from rezept_basis import AKKORD, AKKORD_TIEF, ausgang, chorus, delay, filter_env_cutoff, hall, hochpass, inverse_knob, je_seite, mono, phaser, rezept, wt_pw

# ----------------------------------------------------------------------------------------------------------------- pad


@rezept("pad.strings", "exact", None,
        ["Triangle plus a square detuned 4 cent; the 'second layer detuned further' is a wavetable square with 3 copies at +-12 cent.",
         "Pitch LFO 0.4 Hz, 8 cent on the square; cutoff LFO 0.15 Hz, +-3 st; filter envelope A 0.8 s, D 0.6 s, S 70 %, R 0.6 s.",
         "The optional sidechain compression from a rhythmic element is left out (no key source in a patch)."],
        AKKORD, ["breakdown", "intro"], 2, "String section: triangle and detuned squares under a mid-resonance ladder that opens slowly after the bow, chorus, phaser, hall.")
def pad_strings(p):
    cut = p.knob_log(1, "Cutoff", 900, 3)
    res = p.knob_lin(2, "Resonance", 0.5, 0.3)
    amt = p.knob_lin(3, "Env amount", 24, 24)
    fatt = p.knob_log(4, "Filter attack", 0.8, 4)
    hmix = p.knob_lin(5, "Hall mix", 0.3, 0.3)
    vib = p.mul(p.lfo(0.4, id="vib_lfo"), 8, id="vib")
    tri = p.osc("dreieck", "note.hz", id="tri")
    sq = p.osc("puls", p.tr("note.hz", cent=p.add(vib, 4, id="sq_cent"), id="ton_sq"), pwm=0, id="square")
    sek = p.wt(1, 3, "note.hz", verst=12, id="section")
    x = p.mul(p.summe(tri, p.mul(sq, 0.7, id="sq_pegel"), p.mul(f"{sek}.aus", 0.7, id="sek_pegel"), id="mix"), 0.35, id="vor")
    fenv = p.env(fatt, 0.6, 0.7, 0.6, id="fenv")
    clfo = p.mul(p.lfo(0.15, id="cut_lfo"), 3, id="cut_mod")
    x = p.ladder(x, p.tr(filter_env_cutoff(p, cut, fenv, amt), st=clfo, id="cutoff"), res, id="filter")
    x = p.velocity(p.vca(x, p.env(0.01, 1, 0.7, 0.7, id="env")))
    s = chorus(p, mono(x))
    s = phaser(p, s, 0.2, rate=0.3)
    s = hall(p, s, hmix, decay=2.5)
    ausgang(p, s, 1.0)


@rezept("pad.choir", "approximated", None,
        ["Welsh Choir exact: pulses at 15 % and 25 % (the second -2 oct), 24 dB ladder at 1.7 kHz, A 0.32 / R 0.93 s, 2.4 Hz 20 cent vibrato.",
         "Each pulse is a wavetable `rechteck` with 3 copies at +-6 cent, the card's 'pitch scatter per voice for a section'.",
         "Vowel: three SVF band-passes at 640 / 1200 / 2400 Hz (the card's last formant set) crossfade with the low-pass (knob 2); one fixed vowel, no vowel morph.",
         "The EQ cut 1-3 kHz is not built (no bell EQ block)."],
        AKKORD, ["breakdown", "intro"], 2, "Synth choir: two scattered pulse layers with slow vibrato and swell, a formant band-pass bank, strong chorus and long hall.")
def pad_choir(p):
    cut = p.knob_log(1, "Cutoff", 1700, 2.8)
    vokal = p.knob(2, "Vowel", 0, 1, id="k_vowel")
    trocken = inverse_knob(p, 2, "Vowel", 0, 1, id="k_vowel_inv")
    att = p.knob_log(3, "Attack", 0.32, 4)
    rel = p.knob_log(4, "Release", 0.93, 3)
    hmix = p.knob_lin(5, "Hall mix", 0.35, 0.35)
    vib = p.mul(p.lfo(2.4, form=1, id="vib_lfo"), 20, id="vib")
    hz = p.tr("note.hz", cent=vib, id="ton")
    a = p.wt(1, 3, hz, verst=6, pos=wt_pw(0.15), id="pulse15")
    b = p.wt(1, 3, p.mul(hz, 0.25, id="tief_hz"), verst=6, pos=wt_pw(0.25), id="pulse25")
    x = p.mul(p.add(f"{a}.aus", f"{b}.aus", id="mix"), 0.4, id="vor")
    lp = p.ladder(x, cut, 0, id="filter")
    formant = p.summe(*[p.mul(p.svf(x, f, 0.6, aus="bp", id=f"f{i}"), g, id=f"f{i}_pegel")
                         for i, (f, g) in enumerate(((640, 1.0), (1200, 0.6), (2400, 0.4)), 1)], id="formanten")
    x = p.add(p.mul(lp, trocken, id="lp_anteil"), p.mul(p.mul(formant, 2.0, id="formant_gain"), vokal, id="formant_anteil"), id="stimme")
    x = p.velocity(p.vca(x, p.env(att, 10, 1, rel, id="env")))
    s = chorus(p, mono(x), modus=2)
    s = hall(p, s, hmix, decay=4, pre=45)
    ausgang(p, s, 1.0)


@rezept("pad.atmosphere", "exact", None,
        ["Celestial Wash [B1] p. 99: noise into a self-oscillating ladder (resonance 100 %), the 5.5 Hz square LFO switches the resonance 0..1.",
         "Keyboard tracking on: cutoff = 3.82 x note frequency (1 kHz at C4)."],
        AKKORD, ["intro", "breakdown"], 1, "Celestial wash: noise rings a self-oscillating, key-tracked ladder pulsed at 5.5 Hz, slow swell, very long hall.")
def pad_atmosphere(p):
    trk = p.knob_log(1, "Tracking", 3.82, 2.8)
    tiefe = p.knob(2, "Ring depth", 0, 1, id="k_ring")
    rest = inverse_knob(p, 2, "Ring depth", 0, 1, id="k_ring_inv")
    att = p.knob_log(3, "Attack", 1.65, 4)
    hmix = p.knob_lin(4, "Hall mix", 0.4, 0.4)
    dmix = p.knob_lin(5, "Delay mix", 0.2, 0.2)
    sq = p.lfo(5.5, form=3, id="ring_lfo")
    reso = p.add(p.mul(sq, tiefe, id="ring_mod"), rest, id="reso")
    x = p.ladder(p.mul(p.rauschen(id="noise"), 0.5, id="vor"), p.mul("note.hz", trk, id="cutoff"), reso, id="filter")
    x = p.velocity(p.vca(x, p.env(att, 5.85, 0, 4.4, id="env")))
    s = hall(p, mono(x), hmix, decay=7)
    s = delay(p, s, dmix, takt=1, fb=0.2)
    s = hochpass(p, s, 150, id="eq_hp")
    ausgang(p, s, 1.0)


@rezept("pad.analog", "exact", None,
        ["Galactic Cathedral [B1] p. 101: squares at -11 cent and +2 oct +11 cent, ladder 1.2 kHz / 60 %, 0.3 Hz LFO on the cutoff, R 2.25 s.",
         "LFO depth 10 % is read as +-6 st (one octave peak to peak). The Galactic Chapel amplitude LFO (17 %) is left out."],
        AKKORD, ["breakdown", "intro"], 2, "Analog pad: two squares two octaves apart under a resonant ladder that breathes at 0.3 Hz, long release, chorus, phaser, hall.")
def pad_analog(p):
    cut = p.knob_log(1, "Cutoff", 1200, 3)
    res = p.knob_lin(2, "Resonance", 0.6, 0.3)
    lfo_t = p.knob_lin(3, "LFO depth", 6, 6)
    rel = p.knob_log(4, "Release", 2.25, 4)
    hmix = p.knob_lin(5, "Hall mix", 0.35, 0.35)
    o1 = p.osc("puls", p.tr("note.hz", cent=-11, id="ton1"), pwm=0, id="square1")
    o2 = p.osc("puls", p.tr("note.hz", st=24, cent=11, id="ton2"), pwm=0, id="square2")
    lfo = p.lfo(0.3, id="cut_lfo")
    x = p.ladder(p.mul(p.add(o1, o2, id="mix"), 0.35, id="vor"), p.tr(cut, st=p.mul(lfo, lfo_t, id="lfo_st"), id="cutoff"), res, id="filter")
    x = p.velocity(p.vca(x, p.env(0.005, 10, 1, rel, id="env")))
    s = chorus(p, mono(x))
    s = phaser(p, s, 0.25, rate=0.15)
    s = hall(p, s, hmix, decay=4)
    ausgang(p, s, 1.0)


@rezept("pad.granular", "blocked", "granular",
        ["Stand-in, not a granular pad: the kit has no grain engine. A wavetable (`analog`, 4 frames) with 5 copies stands in for the grain cloud.",
         "'Grain position' is the wavetable position, moved by a 0.07 Hz LFO plus a random LFO (S&H, 3 Hz) smoothed over 80 ms; grain size has no equivalent.",
         "Low-pass 3.8 kHz after the source, amp A 1 s / S 90 % / R 2.5 s, hall (very long) then chorus, as on the card."],
        AKKORD, ["intro", "breakdown"], 1, "Stand-in for a granular pad: a slowly scanned, randomly jittered wavetable cloud with long hall and chorus.",
        upgrade=["granular"])
def pad_granular(p):
    pos = p.knob_lin(1, "Position", 0.4, 0.4)
    bew = p.knob_lin(2, "Motion", 0.25, 0.25)
    cut = p.knob_log(3, "Cutoff", 3800, 2.5)
    hmix = p.knob_lin(4, "Hall mix", 0.45, 0.45)
    lang = p.lfo(0.07, id="scan_lfo")
    zufall = p.node("jitter_lfo", "lfo", form=4, rate=3)
    p.node("jitter", "glatt", zeit=0.08)
    p.edge("jitter_lfo.aus", "jitter.x")
    bewegung = p.add(lang, p.mul("jitter.aus", 0.3, id="jitter_pegel"), id="bewegung")
    position = p.add(pos, p.mul(bewegung, bew, id="pos_mod"), id="position")
    osz = p.wt(4, 5, "note.hz", verst=15, breite=0.8, pos=position, glatt=40, id="cloud")
    env = p.env(1.0, 3, 0.9, 2.5, id="env")
    s = ("s", p.vca(p.svf(f"{osz}.l", cut, 0, pole=4, id="lp_l"), env), p.vca(p.svf(f"{osz}.r", cut, 0, pole=4, id="lp_r"), env))
    s = hall(p, p.velocity(s), hmix, decay=8)
    s = chorus(p, s)
    ausgang(p, s, 1.0)


@rezept("pad.drone", "exact", None,
        ["Portus [B1] p. 102: triangles at 0 and +1 oct, ladder 75 Hz / 70 % with env 70 % (84 st), amp A 1.5 / R 3.3 s, filter A 1.8 / R 2.9 s.",
         "Glide 1.5 s per voice (`glatt` 1.5 s): in a poly patch a voice glides from the last note it played.",
         "Optional slow filter drift added: 0.1 Hz, +-2 st."],
        AKKORD_TIEF, ["intro", "breakdown"], 1, "Dark drone bed: two triangles an octave apart under a resonant ladder that opens over two seconds, long glide and hall.")
def pad_drone(p):
    cut = p.knob_log(1, "Cutoff", 75, 3)
    res = p.knob_lin(2, "Resonance", 0.7, 0.3)
    amt = p.knob_lin(3, "Env amount", 84, 42)
    att = p.knob_log(4, "Attack", 1.5, 4)
    hmix = p.knob_lin(5, "Hall mix", 0.4, 0.4)
    hz = p.glide(1.5)
    x = p.add(p.osc("dreieck", hz, id="tri1"), p.osc("dreieck", p.mul(hz, 2, id="okt"), id="tri2"), id="mix")
    fenv = p.env(1.8, 10, 1, 2.9, id="fenv")
    drift = p.mul(p.lfo(0.1, id="drift_lfo"), 2, id="drift")
    x = p.ladder(p.mul(x, 0.4, id="vor"), p.tr(filter_env_cutoff(p, cut, fenv, amt), st=drift, id="cutoff"), res, id="filter")
    x = p.velocity(p.vca(x, p.env(att, 10, 1, 3.3, id="env")))
    s = hall(p, mono(x), hmix, decay=8)
    s = je_seite(p, s, lambda x, sd: p.saett(x, 2, id=f"drive{sd}"))
    s = hochpass(p, s, 30, id="eq_hp")
    ausgang(p, s, 1.0)
