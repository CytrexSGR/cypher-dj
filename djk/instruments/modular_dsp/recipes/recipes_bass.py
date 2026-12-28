"""Recipes of the bass group; registered through the `rezept` decorator of rezept_basis."""
from rezept_basis import MONO_BASS, ausgang, chorus, delay, filter_env_cutoff, hall, hochpass, komp, limiter, mono, pw, rezept

# ---------------------------------------------------------------------------------------------------------------- bass


@rezept("bass.sub", "exact", None,
        ["The card asks for a sine-FM carrier because it assumed no free-running sine; the kit's `sinus` block is one, so the sine is used directly.",
         "Saturation sits before the low-pass so its harmonics are filtered with the rest."],
        MONO_BASS, ["drop", "breakdown"], 4, "Clean mono sub: sine plus a quiet triangle an octave up under a 12 dB low-pass that tracks the note.")
def bass_sub(p):
    tone = p.knob_log(1, "Tone", 2.2, 1.45)
    obere = p.knob_lin(2, "Upper octave", 0.35, 0.35)
    drive = p.knob_lin(3, "Drive", 0, 6)
    dec = p.knob_log(4, "Decay", 0.5, 2.5)
    rel = p.knob_log(5, "Release", 0.08, 2.5)
    sinus = p.osc("sinus", "note.hz", id="sine")
    tri = p.osc("dreieck", p.mul("note.hz", 2, id="okt"), id="tri")
    mix = p.add(sinus, p.mul(tri, obere, id="tri_pegel"), id="mix")
    x = p.saett(p.mul(mix, 0.35, id="vor"), drive, id="drive")
    x = p.svf(x, p.mul("note.hz", tone, id="cutoff"), 0, id="filter")
    x = p.vca(x, p.env(0.001, dec, 0.85, rel, id="env"))
    s = limiter(p, mono(x), decke=-1)
    ausgang(p, p.velocity(s), 1.0)


@rezept("bass.reese", "exact", None,
        ["Two detuned saws are one wavetable node with 2 unison copies at +-38 cent, so the patch costs one voice.",
         "Chorus 'on the mids only': the signal is split at 150 Hz, the lows stay mono and dry, the rest goes through the chorus.",
         "'Short hall on the highs': the hall's low-band decay factor is 0.3, so lows die fast in the tail.",
         "The card's multiband compressor is a single-band compressor (no multiband block)."],
        MONO_BASS, ["drop"], 5, "Dark DnB reese: two saws detuned +-38 cent, tube drive and a slowly moving notch, legato with glide.")
def bass_reese(p):
    cut = p.knob_log(1, "Cutoff", 600, 2.4)
    det = p.knob_lin(2, "Detune", 38, 12)
    rate = p.knob_log(3, "Notch rate", 0.15, 3)
    drive = p.knob_lin(4, "Drive", 6, 6)
    sub = p.knob_lin(5, "Sub", 0.4, 0.4)
    hmix = p.knob_lin(6, "Hall mix", 0.12, 0.12)
    hz = p.glide(0.05)
    drift = p.lfo(0.07, id="drift")
    verst = p.add(det, p.mul(drift, 3, id="drift_c"), id="verst")
    osz = p.wt(0, 2, hz, verst=verst, trig=None, id="saws")
    x = p.svf(f"{osz}.aus", cut, 0.1, pole=4, id="lp")
    x = p.add(x, p.mul(p.osc("sinus", p.mul(hz, 0.5, id="sub_hz"), id="sub"), sub, id="sub_pegel"), id="mit_sub")
    x = p.mul(p.vca(x, p.env(0.002, 0.7, 0.9, 0.15, trig=None, id="env")), 0.6, id="vor_tube")
    x = p.roehre(x, drive, id="tube")
    notch_lfo = p.lfo(rate, id="notch_lfo")
    p.svf(x, p.tr(500, st=p.mul(notch_lfo, 7, id="notch_st"), id="notch_hz"), 0.3, aus=None, id="notch")
    x = p.add("notch.tp", "notch.hp", id="notch_aus")
    tief = p.svf(x, 150, 0, aus="tp", id="tief")
    hoch = p.svf(x, 150, 0, aus="hp", id="hoch")
    s = chorus(p, mono(hoch))
    p.node("komp", "komp", ratio=4, schwelle=-20)
    p.edge(tief, "komp.x")
    p.edge(s[1], "komp.l")
    p.edge(s[2], "komp.r")
    s = p.velocity(("s", "komp.l", "komp.r"), dark=600)
    s = hall(p, s, hmix, decay=0.6, groesse=25, tief=0.3, hoch=1.0)
    ausgang(p, s, 1.0)


def acid_kern(p, okt):
    """Welsh Acid Bass [B1] p. 95: pulse 25 % +10 c over a square -2 oct -10 c, ladder 450 Hz / 60 %, no filter env"""
    cut = p.knob_log(1, "Cutoff", 450, 3)
    res = p.knob_lin(2, "Resonance", 0.6, 0.4)
    lfo_t = p.knob_lin(3, "Cutoff LFO", 0, 12)
    hz = p.glide(0.08)
    if okt:
        hz = p.mul(hz, 2 ** okt, id="lift")
    sq = p.osc("puls", p.tr(hz, cent=-10, id="ton_sq"), pwm=0, id="square")
    pu = p.osc("puls", p.tr(hz, st=24, cent=10, id="ton_pu"), pwm=pw(0.25), id="pulse25")
    mix = p.add(sq, p.mul(pu, 0.7, id="pulse_pegel"), id="mix")
    x = p.svf(p.mul(mix, 0.5, id="vor"), 20, 0, aus="hp", id="dc_osz")
    lfo = p.lfo(0.3, id="lfo")
    x = p.ladder(x, p.tr(cut, st=p.mul(lfo, lfo_t, id="lfo_st"), id="cutoff"), res, id="filter")
    return p.vca(x, p.env(0.001, 0.45, 0.15, 0.26, id="env"))


@rezept("bass.acid", "exact", None,
        ["Welsh writes the square at -2 oct under the pulse; here the square sits on the played note and the pulse two octaves above it.",
         "Knob 3 is the card's substitute for hand automation: a 0.3 Hz LFO on the cutoff, off at the midpoint (+-12 st at the ends)."],
        MONO_BASS, ["drop", "build"], 5, "Squelchy acid bass: square plus 25 % pulse into a 24 dB ladder at 450 Hz with 60 % resonance, drive and slide.")
def bass_acid(p):
    x = acid_kern(p, 0)
    drive = p.knob_lin(4, "Drive", 6, 6)
    x = p.velocity(p.saett(x, drive, id="drive"), dark=700)
    dmix = p.knob_lin(5, "Delay mix", 0.12, 0.12)
    hmix = p.knob_lin(6, "Hall mix", 0.1, 0.1)
    s = delay(p, mono(x), dmix, takt=0.25, fb=0.3)
    s = hall(p, s, hmix, decay=1.0, groesse=30)
    ausgang(p, s, 1.0)


def fm_op(p, traeger_hz, mod_hz, mod_aus, index, env, id):
    """modulation in Hz for linear FM: mod_aus * mod_hz * index * env"""
    tiefe = p.mul(mod_hz, index, id=f"{id}_tiefe")
    return p.mul(p.mul(mod_aus, tiefe, id=f"{id}_roh"), env, id=id)


@rezept("bass.fm", "approximated", "fm",
        ["Three operators from `sinus` blocks with linear FM (the card assumed one FM pair; the kit can stack sines).",
         "Cann's operator levels (mod level 60) have no defined index; both modulators run at index 1.5 at the knob midpoint, my choice.",
         "Pitches keep the card's intervals with op 3 (the lowest sounding operator) on the played note: op 1 +12 st, op 2 -7 st."],
        MONO_BASS, ["drop", "groove"], 4, "Punchy FM bass: three sine operators sharing one 2 s exponential decay, so the brightness falls with the note.",
        upgrade=["fm"])
def bass_fm(p):
    idx = p.knob_log(1, "FM depth", 1.5, 3)
    dec = p.knob_log(2, "Decay", 2, 4)
    op3_pegel = p.knob_lin(3, "Op 3 level", 1, 1)
    drive = p.knob_lin(4, "Drive", 4, 4)
    env = p.env(0.001, dec, 0, 0.3, id="env")
    hz3 = "note.hz"
    hz1 = p.mul("note.hz", 2, id="hz_op1")
    hz2 = p.tr("note.hz", st=-7, id="hz_op2")
    op2 = p.osc("sinus", hz2, id="op2")
    op3 = p.osc("sinus", hz3, id="op3")
    m = p.add(fm_op(p, hz1, hz2, op2, idx, env, "fm2"), fm_op(p, hz1, hz3, op3, idx, env, "fm3"), id="fm")
    op1 = p.osc("sinus", hz1, fm=m, id="op1")
    x = p.mul(p.add(op1, p.mul(op3, op3_pegel, id="op3_pegel"), id="ops"), 0.5, id="ops_halb")
    x = p.vca(x, env)
    x = p.svf(x, 30, 0, aus="hp", id="hp30")
    x = p.saett(x, drive, id="drive")
    s = komp(p, mono(x), ratio=4, schwelle=-18)
    ausgang(p, p.velocity(s, dark=500), 1.0)


@rezept("bass.wobble", "approximated", None,
        ["The card's compressor is sidechained to the kick; a patch has no kick, so the compressor runs without a key.",
         "The wobble is a beat-synced LFO (1/8 note, `takt` 0.5) between 200 Hz and 2.5 kHz; the sync division is a fixed value, not a knob.",
         "The saws are one wavetable node with 3 copies at +-8 cent; the clean sine sub joins after the filter."],
        MONO_BASS, ["drop"], 5, "Dubstep wobble: detuned saws under a resonant ladder swept by a tempo-synced LFO, with a clean sine sub.")
def bass_wobble(p):
    tiefe = p.knob_lin(1, "Wobble depth", 21.9, 21.9)
    res = p.knob_lin(2, "Resonance", 0.4, 0.2)
    det = p.knob_lin(3, "Detune", 8, 8)
    sub = p.knob_lin(4, "Sub", 0.5, 0.5)
    bits = p.knob_lin(5, "Crush bits", 11, 5)
    room = p.knob_lin(6, "Room mix", 0.1, 0.1)
    hz = p.glide(0.04)
    osz = p.wt(0, 3, hz, verst=det, id="saws")
    wob = p.lfo(1, id="wobble", takt=0.5)
    reso_lfo = p.lfo(0.37, id="reso_lfo")
    x = p.ladder(p.mul(f"{osz}.aus", 0.5, id="vor"), p.tr(707, st=p.mul(wob, tiefe, id="wob_st"), id="cutoff"),
                 p.add(res, p.mul(reso_lfo, 0.08, id="reso_mod"), id="reso"), id="filter")
    x = p.add(x, p.mul(p.osc("sinus", hz, id="sub"), sub, id="sub_pegel"), id="mit_sub")
    x = p.vca(x, p.env(0.001, 0.2, 1, 0.1, id="env"))
    x = p.krume(x, bits, rate=24000, id="crush")
    x = p.svf(x, 30, 0, aus="hp", id="eq_hp")
    s = komp(p, mono(x), ratio=4, schwelle=-18)
    s = p.velocity(s, dark=600)
    s = hall(p, s, room, decay=0.4, groesse=15)
    ausgang(p, s, 1.0)


@rezept("bass.analog", "exact", None,
        ["Detroit Bass variant [B1] p. 96: saw on the played note, square an octave above, ladder fully open, AR envelope, glide 10 ms.",
         "The chorus mix knob is the FX-bus send: dry plus wet, so the dry weight survives.",
         "The cutoff knob reaches 20 kHz at its midpoint (the card's open filter); above the midpoint the ladder is clamped at 0.45 sr."],
        MONO_BASS, ["groove", "drop"], 4, "Warm analog bass: saw and square an octave apart, open ladder, AR envelope, drive, compression and a light chorus.")
def bass_analog(p):
    cut = p.knob_log(1, "Cutoff", 20000, 20)
    drive = p.knob_lin(2, "Drive", 6, 6)
    rel = p.knob_log(3, "Release", 0.005, 4)
    ch = p.knob_lin(4, "Chorus mix", 0.3, 0.3)
    hz = p.glide(0.01)
    x = p.add(p.osc("saege", hz, id="saw"), p.osc("puls", p.mul(hz, 2, id="okt"), pwm=0, id="square"), id="mix")
    x = p.ladder(p.mul(x, 0.4, id="vor"), cut, 0, id="filter")
    x = p.vca(x, p.env(0.001, 10, 1, rel, id="env"))
    x = p.saett(x, drive, id="drive")
    s = komp(p, mono(x), ratio=4, schwelle=-18)
    s = hochpass(p, s, 25, id="eq_hp")
    l = p.velocity(p.add(s[1], s[2], id="mono"), dark=600)
    s = chorus(p, mono(l), mix=ch)
    ausgang(p, s, 1.0)


@rezept("bass.rolling", "approximated", None,
        ["The kick sidechain (ratio 9:1, attack 5 ms, release 200 ms) is a plain compressor with those times: a patch has no kick input.",
         "'A quarter open' is 25 % on Welsh's scale (113 Hz) and 'D quarter' is 0.18 s; 'moderate' env amount is 40 % (48 st).",
         "The two detuned saws are one wavetable node (2 copies, +-6 cent) an octave above a sine sub on the played note."],
        MONO_BASS, ["groove", "drop"], 4, "Rolling 16th-note bass: detuned saws an octave over a sine sub, plucked by a fast filter envelope, ends before the next 16th.")
def bass_rolling(p):
    cut = p.knob_log(1, "Cutoff", 113, 2.8)
    res = p.knob_lin(2, "Resonance", 0.3, 0.3)
    amt = p.knob_lin(3, "Env amount", 48, 48)
    dec = p.knob_log(4, "Decay", 0.3, 2.5)
    sub = p.knob_lin(5, "Sub", 0.5, 0.5)
    hz = p.glide(0.015)
    osz = p.wt(0, 2, p.mul(hz, 2, id="okt"), verst=6, id="saws")
    fenv = p.env(0.001, 0.18, 0, 0.02, id="fenv")
    x = p.ladder(p.mul(f"{osz}.aus", 0.5, id="vor"), filter_env_cutoff(p, cut, fenv, amt), res, id="filter")
    x = p.add(x, p.mul(p.osc("sinus", hz, id="sub"), sub, id="sub_pegel"), id="mit_sub")
    x = p.vca(x, p.env(0.001, dec, 0, 0.05, id="env"))
    x = p.saett(x, 4, id="drive")
    s = komp(p, mono(x), ratio=9, attack=5, release=200, schwelle=-24)
    s = hochpass(p, s, 30, id="eq_hp")
    ausgang(p, p.velocity(s, dark=500), 1.0)


@rezept("bass.pluck", "exact", None,
        ["Unison saws: one wavetable node with 4 copies at +-12 cent (one voice).",
         "Resonance 50 %, env amount 85 % and amp decay 0.29 s from the parallel Welsh Funk Bass table the card cites."],
        MONO_BASS, ["groove"], 4, "Tight plucked bass: unison saws through a ladder opened by a short, deep filter envelope, no sustain.")
def bass_pluck(p):
    cut = p.knob_log(1, "Cutoff", 113, 2.8)
    res = p.knob_lin(2, "Resonance", 0.5, 0.3)
    amt = p.knob_lin(3, "Env amount", 102, 51)
    dec = p.knob_log(4, "Decay", 0.29, 2.4)
    dmix = p.knob_lin(5, "Delay mix", 0.12, 0.12)
    osz = p.wt(0, 4, "note.hz", verst=12, id="saws")
    fenv = p.env(0.001, 0.12, 0, 0.02, id="fenv")
    x = p.ladder(p.mul(f"{osz}.aus", 0.5, id="vor"), filter_env_cutoff(p, cut, fenv, amt), res, id="filter")
    x = p.vca(x, p.env(0.001, dec, 0, 0.05, id="env"))
    x = p.saett(x, 4, id="drive")
    x = p.velocity(p.svf(x, 35, 0, aus="hp", id="eq_hp"), dark=700)
    s = delay(p, mono(x), dmix, takt=0.25, fb=0.25)
    s = komp(p, s, ratio=4, schwelle=-18)
    ausgang(p, s, 1.0)
