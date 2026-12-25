//! Table of node kinds (`ARTEN`) with their inputs, outputs and values; moved out of `uebersetzen.rs` unchanged.

pub struct ArtDef {
    pub art: &'static str,
    pub ein: &'static [&'static str],
    pub aus: &'static [&'static str],
    /// Pflichtwerte
    pub werte: &'static [&'static str],
    /// freiwillige Werte mit Vorgabe. Dazu darf jeder Eingang einen gleichnamigen Wert tragen (gilt ohne Kante).
    pub frei: &'static [(&'static str, f32)],
}

pub const ARTEN: &[ArtDef] = &[
    // `mod` (appended, keys slice): the host's mod wheel (CC1) as 0..1 on every voice lane, 0 while the wheel is at rest or never used
    ArtDef { art: "note", ein: &[], aus: &["hz", "gate", "vel", "trig", "erste", "mod"], werte: &[], frei: &[] },
    ArtDef { art: "konst", ein: &[], aus: &["aus"], werte: &["wert"], frei: &[] },
    // `vorgabe`: knob position the graph starts at (0..1). `mitte`: value at knob position 0.5; its default NaN is the "absent" marker
    // (JSON cannot carry NaN, so a given value is never NaN), see `Schritt::Regler`. `rastet` (0/1, default 0): the host applies this knob
    // latched, without glide, and may set it per note (`Programm::rastende`); knobs with the same `nr` must agree.
    ArtDef { art: "regler", ein: &[], aus: &["aus"], werte: &["nr", "min", "max"], frei: &[("log", 0.0), ("vorgabe", 0.5), ("mitte", f32::NAN), ("rastet", 0.0)] },
    // `hart` (appended, hard sync slice): band-limited hard sync, input = a master's output `hart` (osz.rs)
    ArtDef { art: "saege", ein: &["hz", "sync", "hart"], aus: &["aus", "zyklus", "hart"], werte: &[], frei: &[] },
    ArtDef { art: "puls", ein: &["hz", "pwm", "sync", "hart"], aus: &["aus", "zyklus", "hart"], werte: &[], frei: &[] },
    ArtDef { art: "dreieck", ein: &["hz", "sync", "hart"], aus: &["aus", "zyklus", "hart"], werte: &[], frei: &[] },
    ArtDef { art: "sinus", ein: &["hz", "fm", "sync"], aus: &["aus", "zyklus", "hart"], werte: &[], frei: &[] },
    ArtDef { art: "rauschen", ein: &[], aus: &["aus"], werte: &[], frei: &[] },
    ArtDef { art: "lfo", ein: &["rate", "trig", "form", "takt", "phase", "spiegel"], aus: &["aus"], werte: &[],
             frei: &[("form", 0.0), ("neustart", 0.0), ("takt", 0.0), ("versatz", 0.0), ("einmal", 0.0), ("phase", 0.0), ("taktneustart", 0.0), ("bl", 0.0),
                 ("spiegel", 0.0)] },
    ArtDef { art: "transponiere", ein: &["hz", "st", "cent"], aus: &["aus"], werte: &[], frei: &[] },
    ArtDef { art: "ladder", ein: &["x", "cutoff", "reso"], aus: &["aus"], werte: &[], frei: &[] },
    ArtDef { art: "svf", ein: &["x", "cutoff", "reso"], aus: &["tp", "bp", "hp"], werte: &[], frei: &[("pole", 2.0)] },
    ArtDef { art: "saett", ein: &["x", "antrieb"], aus: &["aus"], werte: &[], frei: &[] },
    ArtDef { art: "glatt", ein: &["x", "setzen", "zeit"], aus: &["aus"], werte: &[], frei: &[("zeit", 0.01), ("takt", 0.0)] },
    ArtDef { art: "adsr", ein: &["gate", "trig", "a", "d", "s", "r"], aus: &["aus"], werte: &["a", "d", "s", "r"], frei: &[] },
    ArtDef { art: "mul", ein: &["a", "b"], aus: &["aus"], werte: &[], frei: &[] },
    ArtDef { art: "add", ein: &["a", "b", "c", "d"], aus: &["aus"], werte: &[], frei: &[] },
    ArtDef { art: "leitung", ein: &["x", "zeit", "hz"], aus: &["aus"], werte: &[], frei: &[("zeit", 10.0), ("hz", 0.0), ("max", 1000.0), ("glatt", 0.0)] },
    ArtDef { art: "chorus", ein: &["x", "mix"], aus: &["l", "r"], werte: &[], frei: &[("modus", 1.0), ("mix", 1.0)] },
    ArtDef { art: "hall", ein: &["x", "l", "r", "mix"], aus: &["l", "r"], werte: &[],
             frei: &[("mix", 0.3), ("decay", 2.0), ("groesse", 60.0), ("pre", 10.0), ("frueh", 0.5), ("breite", 1.0), ("tief", 1.2), ("hoch", 0.6), ("rahmen", 2.0)] },
    ArtDef { art: "delay", ein: &["x", "l", "r", "zeit", "fb", "mix", "daempf", "tief", "breite"], aus: &["l", "r"], werte: &[],
             frei: &[("zeit", 375.0), ("fb", 0.35), ("mix", 0.3), ("max", 1000.0), ("daempf", 4000.0), ("glatt", 100.0), ("pingpong", 0.0), ("takt", 0.0),
                     ("tief", 0.0), ("breite", 1.0), ("zeit_beats", 0.0)] },
    ArtDef { art: "limiter", ein: &["x", "l", "r"], aus: &["l", "r"], werte: &[], frei: &[("decke", -1.0), ("vorlauf", 2.0), ("release", 60.0)] },
    ArtDef { art: "gate", ein: &["x", "l", "r", "kl", "kr"], aus: &["l", "r"], werte: &[],
             frei: &[("schwelle", -50.0), ("hyst", 6.0), ("tiefe", 80.0), ("attack", 1.0), ("release", 100.0)] },
    // `match` 1 turns the node into a level match (level_match.rs): the signal follows the level of the key; then only `margin`,
    // `window`, `ref_window`, `ref_hold`, `boost` and the input `mode` count
    ArtDef { art: "komp", ein: &["x", "l", "r", "kl", "kr", "mode"], aus: &["l", "r"], werte: &[],
             frei: &[("schwelle", -18.0), ("ratio", 4.0), ("knie", 6.0), ("attack", 10.0), ("release", 120.0), ("makeup", 0.0), ("mix", 1.0), ("schp", 0.0),
                     ("match", 0.0), ("margin", 0.0), ("window", 50.0), ("ref_window", 50.0), ("ref_hold", 0.0), ("boost", 0.0), ("mode", 1.0)] },
    ArtDef { art: "eingang", ein: &[], aus: &["l", "r"], werte: &[], frei: &[] },
    ArtDef { art: "ausgang", ein: &["x", "l", "r"], aus: &[], werte: &[], frei: &[] },
    // appended, never inserted: the type numbers of the existing blocks must not move (S7, D13)
    ArtDef { art: "krume", ein: &["x", "bits", "rate"], aus: &["aus"], werte: &[], frei: &[("bits", 12.0), ("rate", 26040.0)] },
    ArtDef { art: "phaser", ein: &["x", "l", "r", "rate", "tiefe", "fb", "mix"], aus: &["l", "r"], werte: &[],
             frei: &[("rate", 0.3), ("tiefe", 1.0), ("fb", 0.5), ("mix", 0.5), ("stufen", 6.0), ("tief", 300.0), ("hoch", 4800.0), ("breite", 90.0)] },
    // S8: triode stage (Koren), per voice; type 28
    ArtDef { art: "roehre", ein: &["x", "antrieb", "bias"], aus: &["aus"], werte: &[], frei: &[("antrieb", 0.0), ("bias", -1.5), ("stufen", 1.0)] },
    // S11: channel vocoder, 11 bands; type 29 (S10 `sampler` follows as 30)
    ArtDef { art: "vocoder", ein: &["x", "l", "r", "zisch", "mix"], aus: &["l", "r"], werte: &[],
             frei: &[("attack", 5.0), ("release", 30.0), ("pole", 4.0), ("zisch", 0.3), ("mix", 1.0)] },
    // S10: sample playback, per voice; type 30. `datei` is a named field of the node, not a value. gate defaults to 1 so a
    // loop without a gate edge keeps looping (C10).
    // Sampler A1: `grenzen` (named field) is a slice table; `noten_wahl` 1 lets the played note choose the slice, `tempo`
    // and `halb` set the read speed, `ausklang` (ms) is the release when the gate falls. The new inputs sit at the end.
    // Stage 2a: `zonen` (named field) is a zone table (multisample instrument, `datei` is then a mapped pack); `vel` (0..1, read
    // at the trigger) chooses the velocity layer there.
    // Stage 2b: `loop_blende` (ms at 48 kHz, 0..500, zone mode only) is the cross-fade of the sustain loops of the zones; the outputs
    // Stage 2c (zone mode only): `taste_blende` (0..24 keys) and `vel_blende` (0..127 steps) cross-fade the edges of key and velocity
    // ranges, `frei_halte` (0..60 s) halves the level of a release sample per hold time; 0 is off.
    // `rl`, `rr` (appended after `l`, `r`) carry the release samples (zones of art 1) and are silent without zones.
    ArtDef { art: "sampler", ein: &["hz", "trig", "gate", "scheibe", "rueck", "tempo", "halb", "ausklang", "vel"], aus: &["l", "r", "rl", "rr"], werte: &[],
             frei: &[("grund", 261.6256), ("scheiben", 1.0), ("schleife", 0.0), ("gate", 1.0), ("noten_wahl", 0.0), ("tempo", 1.0), ("halb", 0.0), ("ausklang", 5.0), ("vel", 1.0), ("loop_blende", 20.0), ("taste_blende", 0.0), ("vel_blende", 0.0), ("frei_halte", 0.0)] },
    // S21: convolution with an IR file (sum point, zero latency); type 31. `datei` is a named field like sampler's.
    ArtDef { art: "faltung", ein: &["x", "l", "r", "mix"], aus: &["l", "r"], werte: &[], frei: &[("mix", 1.0), ("pre", 0.0), ("laenge_max", 1000.0)] },
    // wavetable oscillator with unison inside the voice (wavetable.rs); type 32. `aus` is the sum without pan.
    ArtDef { art: "wavetable", ein: &["hz", "trig", "pos", "verstimmung", "breite", "pm", "warp", "tiefe", "stapel"], aus: &["l", "r", "aus"], werte: &[],
             frei: &[("tabelle", 0.0), ("kopien", 1.0), ("pos", 0.0), ("verstimmung", 0.0), ("breite", 0.0), ("zufall", 1.0), ("saat", 0.0), ("glatt", 10.0), ("reserve", 0.0)] },
    // metallic oscillator bank for hats and cymbals (metall.rs); type 33 (appended in merge order after wavetable). Inputs in the order of `metall::EIN`.
    ArtDef { art: "metall", ein: &["trig", "vel", "decay", "tune", "farbe", "rauschen", "hp", "choke"], aus: &["aus", "huelle"], werte: &[],
             frei: &[("vel", 1.0), ("decay", 0.3), ("tune", 1.0), ("farbe", 0.5), ("rauschen", 0.2), ("hp", 6000.0), ("schnitt", 8.0), ("gruppe", 1.0), ("saat", 0.0)] },
    // modal resonator bank (resonator.rs); type 34 (appended in merge order after metall)
    ArtDef { art: "resonator", ein: &["hz", "trig", "staerke", "x", "material", "helligkeit", "groesse", "position", "inharmonie"], aus: &["aus"], werte: &[],
             frei: &[("satz", 0.0), ("moden", 32.0), ("anregung", 0.0), ("burst", 5.0), ("saat", 0.0), ("staerke", 1.0), ("material", 0.5),
                     ("helligkeit", 0.5), ("groesse", 1.0), ("position", 0.3), ("inharmonie", 1.0)] },
    // multi-operator FM (fm.rs); type 35 (appended in merge order after resonator). Six operators o1..o6 with ratio, fine (cent), level and ADSR each.
    // multi-operator FM (fm.rs); type 35 (appended in merge order after resonator). Six operators o1..o6; the ports after the seven global
    // inputs are the operator values that can be driven (ratio, fine, fixed Hz, level, feedback, ADSR; `fm::OP_EIN`), the other `o<n>_` values are fixed.
    ArtDef { art: "fm", ein: &["hz", "gate", "trig", "vel", "index", "rueck", "zeit", "o1_verh", "o1_fein", "o1_fixhz", "o1_pegel", "o1_rueck", "o1_a", "o1_d", "o1_s", "o1_r", "o2_verh", "o2_fein", "o2_fixhz", "o2_pegel", "o2_rueck", "o2_a", "o2_d", "o2_s", "o2_r", "o3_verh", "o3_fein", "o3_fixhz", "o3_pegel", "o3_rueck", "o3_a", "o3_d", "o3_s", "o3_r", "o4_verh", "o4_fein", "o4_fixhz", "o4_pegel", "o4_rueck", "o4_a", "o4_d", "o4_s", "o4_r", "o5_verh", "o5_fein", "o5_fixhz", "o5_pegel", "o5_rueck", "o5_a", "o5_d", "o5_s", "o5_r", "o6_verh", "o6_fein", "o6_fixhz", "o6_pegel", "o6_rueck", "o6_a", "o6_d", "o6_s", "o6_r", "algo"], aus: &["aus"], werte: &[],
             frei: &[
                   ("algo", 0.0), ("gate", 1.0), ("vel", 1.0), ("index", 1.0), ("rueck", 0.0), ("zeit", 1.0), ("anschlag", 0.0), ("sync", 1.0), ("os", 0.0), ("waechter", 0.0),
                   ("o1_verh", 1.0), ("o1_fein", 0.0), ("o1_fixhz", 0.0), ("o1_pegel", 1.0), ("o1_rueck", 0.0), ("o1_a", 0.001), ("o1_d", 1.0), ("o1_s", 1.0), ("o1_r", 0.1),
                   ("o1_welle", 0.0), ("o1_vsens", -1.0), ("o1_bp", 60.0), ("o1_kl", 0.0), ("o1_kr", 0.0), ("o1_klk", 0.0), ("o1_krk", 0.0), ("o1_rate", 0.0),
                   ("o2_verh", 1.0), ("o2_fein", 0.0), ("o2_fixhz", 0.0), ("o2_pegel", 0.0), ("o2_rueck", 0.0), ("o2_a", 0.001), ("o2_d", 1.0), ("o2_s", 1.0), ("o2_r", 0.1),
                   ("o2_welle", 0.0), ("o2_vsens", -1.0), ("o2_bp", 60.0), ("o2_kl", 0.0), ("o2_kr", 0.0), ("o2_klk", 0.0), ("o2_krk", 0.0), ("o2_rate", 0.0),
                   ("o3_verh", 1.0), ("o3_fein", 0.0), ("o3_fixhz", 0.0), ("o3_pegel", 0.0), ("o3_rueck", 0.0), ("o3_a", 0.001), ("o3_d", 1.0), ("o3_s", 1.0), ("o3_r", 0.1),
                   ("o3_welle", 0.0), ("o3_vsens", -1.0), ("o3_bp", 60.0), ("o3_kl", 0.0), ("o3_kr", 0.0), ("o3_klk", 0.0), ("o3_krk", 0.0), ("o3_rate", 0.0),
                   ("o4_verh", 1.0), ("o4_fein", 0.0), ("o4_fixhz", 0.0), ("o4_pegel", 0.0), ("o4_rueck", 0.0), ("o4_a", 0.001), ("o4_d", 1.0), ("o4_s", 1.0), ("o4_r", 0.1),
                   ("o4_welle", 0.0), ("o4_vsens", -1.0), ("o4_bp", 60.0), ("o4_kl", 0.0), ("o4_kr", 0.0), ("o4_klk", 0.0), ("o4_krk", 0.0), ("o4_rate", 0.0),
                   ("o5_verh", 1.0), ("o5_fein", 0.0), ("o5_fixhz", 0.0), ("o5_pegel", 0.0), ("o5_rueck", 0.0), ("o5_a", 0.001), ("o5_d", 1.0), ("o5_s", 1.0), ("o5_r", 0.1),
                   ("o5_welle", 0.0), ("o5_vsens", -1.0), ("o5_bp", 60.0), ("o5_kl", 0.0), ("o5_kr", 0.0), ("o5_klk", 0.0), ("o5_krk", 0.0), ("o5_rate", 0.0),
                   ("o6_verh", 1.0), ("o6_fein", 0.0), ("o6_fixhz", 0.0), ("o6_pegel", 0.0), ("o6_rueck", 0.0), ("o6_a", 0.001), ("o6_d", 1.0), ("o6_s", 1.0), ("o6_r", 0.1),
                   ("o6_welle", 0.0), ("o6_vsens", -1.0), ("o6_bp", 60.0), ("o6_kl", 0.0), ("o6_kr", 0.0), ("o6_klk", 0.0), ("o6_krk", 0.0), ("o6_rate", 0.0),
             ] },
    // granular engine (granular.rs); type 36 (appended in merge order after fm). Sources: 0 wavetable, 1 puffer, 2 rauschen, 3 datei (a sample file of the
    // sample root, node field `datei`, required for `quelle` 3 and for a graph that connects the `quelle` input). `quelle` connected: every source is
    // available and the input picks one per grain. `fenster_form` 0 tukey, 1 trapezoid, 2 raised cosine. `kornbudget` > 0: that many grains in all
    // are shared by the voices that are playing (the density of each scales down; 0 = every voice keeps its own pool of 16).
    ArtDef { art: "granular", ein: &["hz", "trig", "gate", "x", "groesse", "dichte", "pos", "pos_zufall", "tonhoehe", "ton_zufall", "breite", "fenster", "frieren",
                    "streuung", "quelle", "fenster_form", "reverse"],
             aus: &["l", "r"], werte: &[],
             // `shadow` 1 (source 1): a second ring records on while frozen, see granular.rs
             frei: &[("shadow", 0.0), ("quelle", 0.0), ("tabelle", 0.0), ("puffer", 2.0), ("grund", 261.6256), ("streuung", 0.0), ("saat", 0.0), ("hz", 261.6256), ("gate", 1.0),
                     ("groesse", 80.0), ("dichte", 20.0), ("pos", 0.0), ("pos_zufall", 0.0), ("tonhoehe", 0.0), ("ton_zufall", 0.0), ("breite", 0.0),
                     ("fenster", 0.0), ("frieren", 0.0), ("fenster_form", 0.0), ("kornbudget", 0.0), ("reverse", 0.0)] },
    // physical string model, digital waveguide (saite.rs); type 37 (appended in merge order after granular). `x` is an external excitation, added to the internal one.
    ArtDef { art: "saite", ein: &["x", "hz", "trig", "vel", "ausklang", "daempfung", "hell", "lage", "koerper_mix"], aus: &["aus"], werte: &[],
             frei: &[("anreger", 1.0), ("koerper", 0.0), ("saat", 0.0), ("vel", 1.0), ("ausklang", 2.0), ("daempfung", 0.5), ("hell", 0.5), ("lage", 0.13), ("koerper_mix", 0.5)] },
    // sample and hold (sh.rs); `x` unconnected = own noise, `trig` connected = edge clock, else `takt` (beats) or `rate` (Hz)
    ArtDef { art: "sh", ein: &["x", "trig", "rate", "glatt"], aus: &["aus"], werte: &[], frei: &[("rate", 8.0), ("glatt", 0.0), ("takt", 0.0)] },
    // multi-stage envelope (mseg.rs): stages p1..p8 (level), t1..t8 (s), k1..k8 (curve); `halt` sustain stage, `von`..`bis` loop
    ArtDef { art: "mseg", ein: &["gate", "trig"], aus: &["aus"], werte: &[],
             frei: &[("stufen", 3.0), ("halt", 2.0), ("von", 0.0), ("bis", 0.0),
                     ("p1", 1.0), ("p2", 0.5), ("p3", 0.0), ("p4", 0.0), ("p5", 0.0), ("p6", 0.0), ("p7", 0.0), ("p8", 0.0),
                     ("t1", 0.01), ("t2", 0.1), ("t3", 0.3), ("t4", 0.1), ("t5", 0.1), ("t6", 0.1), ("t7", 0.1), ("t8", 0.1),
                     ("k1", 0.0), ("k2", 0.0), ("k3", 0.0), ("k4", 0.0), ("k5", 0.0), ("k6", 0.0), ("k7", 0.0), ("k8", 0.0)] },
    // envelope follower (folger.rs): peak detector, `an` / `ab` in ms
    ArtDef { art: "folger", ein: &["x", "an", "ab"], aus: &["aus"], werte: &[], frei: &[("an", 5.0), ("ab", 120.0)] },
    // tuned feedback comb filter (kamm.rs); type 38 (appended). `hz` is per-sample, fb < 0 gives odd harmonics at the played pitch.
    ArtDef { art: "kamm", ein: &["x", "hz", "fb", "daempf", "mix"], aus: &["aus"], werte: &[],
             frei: &[("hz", 440.0), ("fb", 0.7), ("daempf", 0.3), ("mix", 1.0)] },
    // vowel filter, five parallel band-passes (formant.rs); type 39 (appended). `vokal` 0..4 = a e i o u.
    ArtDef { art: "formant", ein: &["x", "vokal", "versatz", "q", "mix"], aus: &["aus"], werte: &[],
             frei: &[("vokal", 0.0), ("versatz", 0.0), ("q", 0.5), ("mix", 1.0)] },
    // MS-20 style filter, Korg-35 topology with saturating feedback (ms20.rs); appended at the end. `modus` 0 both outputs, 1 only tp, 2 only hp.
    ArtDef { art: "ms20", ein: &["x", "cutoff", "reso", "antrieb"], aus: &["tp", "hp"], werte: &[],
             frei: &[("cutoff", 1000.0), ("reso", 0.3), ("antrieb", 0.0), ("modus", 0.0)] },
    // SEM-style 12 dB/oct state-variable filter, low-pass -> notch -> high-pass morph plus band-pass (sem.rs); type 38 (appended after saite)
    ArtDef { art: "sem", ein: &["x", "cutoff", "reso", "form"], aus: &["aus", "bp"], werte: &[],
             frei: &[("cutoff", 1000.0), ("reso", 0.0), ("form", 0.0)] },
    // selector (multiplexer) over e1..e8, per voice (wahl.rs); type 38 (appended). `n` positions in use, `norm` 1 = wahl is a 0..1 knob split into n zones, 0 = index.
    ArtDef { art: "wahl", ein: &["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "wahl"], aus: &["aus"], werte: &["n"],
             frei: &[("norm", 1.0), ("blende", 5.0), ("modus", 0.0)] },
    // TB-303 diode-ladder low-pass (diode.rs); appended in merge order. `antrieb` in dB, `bass` 0..1.
    ArtDef { art: "diode", ein: &["x", "cutoff", "reso", "antrieb", "bass"], aus: &["aus"], werte: &[],
             frei: &[("cutoff", 1000.0), ("reso", 0.0), ("antrieb", 0.0), ("bass", 0.0)] },
    // drum kit, the note picks the drum (trommeln.rs); type 47 (appended). Sum point: result in voice 0. Inputs in the order of `trommeln::EIN`.
    ArtDef { art: "trommeln", ein: &["trig", "vel", "hz", "pegel", "drive", "filter", "reso", "kick_tune", "kick_decay", "kick_punch", "kick_pdecay", "kick_click", "kick_drive", "snare_tune", "snare_decay", "snare_snappy", "snare_tone", "clap_decay", "clap_tone", "clap_spread", "rim_tune", "rim_decay", "tomlo_tune", "tommid_tune", "tomhi_tune", "tom_decay", "tom_punch", "hat_tune", "hat_tone", "hat_noise", "ch_decay", "oh_decay", "crash_tune", "crash_decay", "ride_tune", "ride_decay", "cow_tune", "cow_decay", "boom_tune", "boom_decay", "clave_tune", "lv_kick", "lv_snare", "lv_clap", "lv_tom", "lv_hat", "lv_cym", "lv_perc"], aus: &["aus"], werte: &[],
             frei: &[("pegel", 1.0), ("drive", 0.5), ("filter", 0.5), ("reso", 0.3), ("kick_tune", 54.0), ("kick_decay", 380.0), ("kick_punch", 24.0), ("kick_pdecay", 14.0), ("kick_click", 0.5), ("kick_drive", 0.5), ("snare_tune", 190.0), ("snare_decay", 220.0), ("snare_snappy", 0.5), ("snare_tone", 0.5), ("clap_decay", 280.0), ("clap_tone", 0.5), ("clap_spread", 0.5), ("rim_tune", 480.0), ("rim_decay", 50.0), ("tomlo_tune", 85.0), ("tommid_tune", 128.0), ("tomhi_tune", 190.0), ("tom_decay", 420.0), ("tom_punch", 14.0), ("hat_tune", 1.0), ("hat_tone", 0.5), ("hat_noise", 0.3), ("ch_decay", 55.0), ("oh_decay", 380.0), ("crash_tune", 1.0), ("crash_decay", 1800.0), ("ride_tune", 1.0), ("ride_decay", 1300.0), ("cow_tune", 1.0), ("cow_decay", 320.0), ("boom_tune", 41.0), ("boom_decay", 2200.0), ("clave_tune", 2500.0), ("lv_kick", 0.0), ("lv_snare", 0.0), ("lv_clap", 0.0), ("lv_tom", 0.0), ("lv_hat", 0.0), ("lv_cym", 0.0), ("lv_perc", 0.0), ("modell", 0.0), ("schnitt", 8.0), ("saat", 0.0)] },
    // wavefolder (falter.rs), per voice; type 48 (appended in merge order after trommeln). `antrieb` in dB, `symmetrie` -1..1, `form` 0 triangle .. 1 sine fold, `ueber` 1 = 2x oversampled (latency).
    ArtDef { art: "falter", ein: &["x", "antrieb", "symmetrie", "form"], aus: &["aus"], werte: &[],
             frei: &[("antrieb", 0.0), ("symmetrie", 0.0), ("form", 0.0), ("ueber", 1.0)] },
    // per-voice analog drift (drift.rs); type 49 (appended after falter). Output -1..1: `fest` share of a constant per-voice offset,
    // the rest a slow random wander at `rate` Hz; `saat` seeds both (same graph, same drift).
    ArtDef { art: "drift", ein: &["rate", "fest"], aus: &["aus"], werte: &[], frei: &[("rate", 0.3), ("fest", 0.5), ("saat", 0.0)] },
    // Cypher Labor (labor.rs), a dual-channel feedback processor as one stereo sum point; type 50 (appended after drift).
    // Inputs and defaults in the order of `labor::EIN` and `labor::FREI`; `ueber` 0 base rate, 1 twice the rate with latency, 2 twice the rate without.
    ArtDef { art: "labor", ein: &crate::labor::EIN, aus: &["l", "r"], werte: &[], frei: &crate::labor::FREI },
    // Cypher Remix (remix.rs), a beat-synchronous remix station as one stereo sum point; type 51 (appended after labor).
    // Inputs and defaults in the order of `remix::EIN` and `remix::FREI`. No latency.
    ArtDef { art: "remix", ein: &crate::remix::EIN, aus: &["l", "r"], werte: &[], frei: &crate::remix::FREI },
    // Phase rotator (allpass.rs), first or second order all-pass; type 52 (appended after remix). `fc`, `fc2` in Hz; order 1 ignores `fc2`. No latency.
    ArtDef { art: "allpass", ein: &["x", "fc", "fc2"], aus: &["aus"], werte: &[], frei: &[("ordnung", 1.0)] },
    // Linkwitz-Riley crossover (kreuz.rs), 2 or 3 bands with a compensated sum; type 53 (appended after allpass). `fc1`, `fc2` in Hz; `baender` 2 leaves `mid` at 0 and ignores `fc2`. No latency.
    ArtDef { art: "kreuz", ein: &["x", "fc1", "fc2"], aus: &["lo", "mid", "hi"], werte: &[], frei: &[("baender", 2.0)] },
    // Chaos LFO (chaos.rs); type 54 (appended after kreuz). Lorenz (`form` 0) or Roessler (1) attractor per voice, `aus` and `aus2` in -1..1;
    // `rate` 0.01..50 is a speed (about swings per second), a rising edge on `trig` returns to the start state seeded by `saat`. No latency.
    ArtDef { art: "chaos", ein: &["rate", "trig"], aus: &["aus", "aus2"], werte: &[], frei: &[("rate", 1.0), ("form", 0.0), ("saat", 0.0)] },
    // Frequency shifter (schieber.rs); type 55 (appended after chaos). Hilbert pair plus quadrature oscillator: `auf` up and `ab` down by `hz` (-2000..2000 Hz). No latency.
    ArtDef { art: "schieber", ein: &["x", "hz"], aus: &["auf", "ab"], werte: &[], frei: &[("hz", 0.0)] },
    // Amiga sample voice (paula.rs); type 56 (appended after schieber). `plaetze` (named field, 1..32 slots with their own files) is the
    // bank; `platz` picks the slot (1-based, rounded, clamped), `start` 0..1 and `rueckwaerts` are read at the trigger. `quellrate` (Hz) and
    // `bits` are the chip's: the read index holds on the grid of min(quellrate, slot rate), the value is quantised to `bits`. No latency.
    ArtDef { art: "paula", ein: &["hz", "trig", "gate", "platz", "start", "rueckwaerts"], aus: &["l", "r"], werte: &[], frei: &[("quellrate", 16574.0), ("bits", 8.0)] },
    // Chip noise (lfsr.rs); type 57 (appended after paula). The 15-bit register of the NES (D19), clocked by `hz`; `kurz` 1 is the 93 step
    // period, 0 the 32767 step one. Output `aus` is -1 or 1. No latency.
    ArtDef { art: "lfsr", ein: &["hz"], aus: &["aus"], werte: &[], frei: &[("kurz", 0.0)] },
    // Dual-slope function generator (funktion.rs); type 58 (appended after lfsr). Attack-decay envelope, slew limiter, LFO and audio
    // oscillator in one: `x` is followed (up at `steigen`, down at `fallen`, seconds for a full 0..1 swing, 0.0001..60), a rising edge of
    // `trig` rises to 1 first, `halt` above 0.5 holds the top, `zyklus` above 0.5 restarts at the end of the fall, `form` -1 logarithmic
    // .. 0 linear .. +1 exponential, `tempo` (-8..8 octaves) multiplies both rates by 2^tempo per sample. `ende` is 1 for 1 ms when a
    // triggered or cycling fall has arrived, `steigt` is 1 while rising after a trigger. No latency.
    ArtDef { art: "funktion", ein: &["x", "trig", "halt", "steigen", "fallen", "form", "zyklus", "tempo"], aus: &["aus", "ende", "steigt"], werte: &[],
             frei: &[("x", 0.0), ("trig", 0.0), ("halt", 0.0), ("steigen", 0.01), ("fallen", 0.3), ("form", 0.0), ("zyklus", 0.0), ("tempo", 0.0)] },
    // Low-pass gate with a vactrol model (lpg.rs); type 59 (appended after funktion). The Buchla 292 of Parker and D'Angelo: `cv` (+ `versatz`,
    // clamped 0..1.5) drives a vactrol with a fast attack and a level-dependent slow decay (`abkling` 0.1..10 scales it), the vactrol sets
    // the resistance of the filter. `modus` 0 low-pass (with `reso` 0..1 feedback), 1 both, 2 VCA. A closed gate is exactly 0. No latency.
    ArtDef { art: "lpg", ein: &["x", "cv", "modus", "abkling", "reso", "versatz"], aus: &["aus"], werte: &[],
             frei: &[("x", 0.0), ("cv", 0.0), ("modus", 1.0), ("abkling", 1.0), ("reso", 0.0), ("versatz", 0.0)] },
    // Pin matrix (matrix.rs); type 60 (appended after lpg). 16 sources `e1`..`e16` to 16 destinations `a1`..`a16`: `a_j = sum_i w[i][j] * e_i`
    // per voice, `w = A + (B - A) * clamp(morph, 0, 1)` per sample, two weight sets A and B. The weights are not scalar values: the node
    // carries `zeilen` and `spalten` (16 labels each, required) and optional default `stifte` (`[satz, zeile, spalte, wert]`), and the
    // running program takes pin changes with `Programm::stift_setzen`. Edges into `e1`..`e16` always read the sample before (like
    // `leitung.x`), so a patch through the matrix can never be a cycle error; `a1`..`a16` feed the same sample. At most one per graph.
    // No latency.
    ArtDef { art: "matrix", ein: &["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "e9", "e10", "e11", "e12", "e13", "e14", "e15", "e16", "morph"],
             aus: &["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9", "a10", "a11", "a12", "a13", "a14", "a15", "a16"], werte: &[],
             frei: &[("morph", 0.0)] },
    // Note select (notenwahl.rs); type 61 (appended after matrix). `hz` of a `note` node in, the index 0..7 of the pad the note belongs to out
    // (for the `wahl` input of a selector). `n1`..`n8` are the pad notes (MIDI, -1 = not used); a note no pad owns plays the next pad below. No latency.
    ArtDef { art: "notenwahl", ein: &["hz"], aus: &["aus"], werte: &[],
             frei: &[("n1", -1.0), ("n2", -1.0), ("n3", -1.0), ("n4", -1.0), ("n5", -1.0), ("n6", -1.0), ("n7", -1.0), ("n8", -1.0)] },
    // Pitch shifter (tonhoehe.rs); type 62 (appended after notenwahl). A delay line with two (`koepfe` 4: four) read heads that move at
    // `1 - ratio` under raised-cosine windows. `st` (-24..24) and `cent` (-100..100) set the shift and may be modulated per sample (detune,
    // vibrato), `fenster` is the window in ms (10..200), `mix` 0..1 blends the dry input, delayed by half a window to stay time aligned.
    // `deglitch` 1 picks the splice offset by autocorrelation within +-2 ms (the H949 idea). `st` and `cent` both exactly 0 passes the
    // input delayed only. Latency: the window delay, `fenster / 2` (25 ms at the default). A cycle must pass through a `leitung`.
    ArtDef { art: "tonhoehe", ein: &["x", "st", "cent", "fenster", "mix"], aus: &["aus"], werte: &[],
             frei: &[("x", 0.0), ("st", 0.0), ("cent", 0.0), ("fenster", 50.0), ("mix", 1.0), ("koepfe", 2.0), ("deglitch", 0.0)] },
    // Four band equaliser (eq.rs) wrapping the channel EQ's band engine, as one stereo sum point; type 63 (appended after tonhoehe). Bands 1..4:
    // `t<n>` type (0 off, 1 bell, 2 low shelf, 3 high shelf, 4 notch, 5 high-pass, 6 low-pass), `f<n>` Hz, `g<n>` dB, `q<n>`, `s<n>` cut slope
    // (0..3 = 12..48 dB/oct, types 5 and 6 only). `f`, `g`, `q` are inputs too (read from voice 0, so they can be modulated or automated).
    // Inputs and defaults in the order of `eq::EIN` and `eq::FREI`. Zero latency.
    ArtDef { art: "eq", ein: &crate::eq::EIN, aus: &["l", "r"], werte: &[], frei: &crate::eq::FREI },
    // the TAKT voice in one step (takt.rs): the note, the 45 knobs; `datei` and `grenzen` are named fields like the sampler's
    ArtDef { art: "takt", ein: &crate::takt::EIN, aus: &["l", "r"], werte: &[], frei: &[("grund", 261.6256), ("pegel", 0.8)] },
    // Open feedback delay network reverb (fdn.rs) as a stereo sum point, appended after takt. Eight modulated lines, Hadamard feedback, RT60 `decay`
    // (s), line length factor `groesse`, damping corner `hoch` (Hz), low-band decay factor `tief`, line modulation `mod`, pre-delay `pre` (ms),
    // dry/wet `mix` (0 passes the input bit-exactly). Values only: `freeze` 1 holds the tail (gains 1, damping off, input muted), `breite` 0..1 is
    // the stereo width of the output, `max_groesse` (clamped to 4) sizes the buffers. A cycle through the graph needs a `leitung`. Zero latency.
    ArtDef { art: "fdn", ein: &["x", "l", "r", "mix", "decay", "groesse", "hoch", "tief", "mod", "pre"], aus: &["l", "r"], werte: &[],
             frei: &[("mix", 0.3), ("decay", 3.0), ("groesse", 1.0), ("hoch", 6000.0), ("tief", 1.0), ("mod", 0.3), ("pre", 10.0),
                     ("freeze", 0.0), ("breite", 1.0), ("max_groesse", 4.0)] },
    // Pan and width per voice (pan.rs), stateless, appended after takt. `L = x + l`, `R = x + r`, width on mid/side (`breite` 0 mono .. 2 double
    // side), then the -3 dB pan law normalised to unity at the centre. `pan 0` with `breite 1` passes L and R bit-exactly. Zero latency.
    ArtDef { art: "pan", ein: &crate::pan::EIN, aus: &["l", "r"], werte: &[], frei: &crate::pan::FREI },
    // Reverse delay (rueckwaerts.rs), a stereo sum point appended after takt: two heads play the last `zeit` ms backward under raised-cosine
    // windows, `fb` feeds the reversed output back, `mix` blends (0 passes the input bit-exactly). `max` sizes the buffers (ms, 20..8000). Zero latency.
    ArtDef { art: "rueckwaerts", ein: &["x", "l", "r", "zeit", "fb", "mix"], aus: &["l", "r"], werte: &[],
             frei: &[("zeit", 500.0), ("fb", 0.3), ("mix", 0.5), ("max", 4000.0)] },
    // appended after takt: tapped delay (multitap.rs), a stereo sum point with up to 64 taps. `taps` (1..64, rounded), `laenge` (ms), `spread`
    // and `taper` (-1..1), `fb` (0..0.95), `mix` (0..1) are inputs read from voice 0; `breite` (0..1, 1 = taps alternate hard left and right),
    // `max` (ms, clamped to 10000) and `glatt` (ms) are values. Zero latency.
    ArtDef { art: "multitap", ein: &["x", "l", "r", "taps", "laenge", "spread", "taper", "fb", "mix"], aus: &["l", "r"], werte: &[],
             frei: &[("taps", 8.0), ("laenge", 1000.0), ("spread", 0.0), ("taper", 0.0), ("breite", 1.0), ("fb", 0.0), ("mix", 0.5),
                      ("max", 2000.0), ("glatt", 100.0)] },
    // appended after takt: signed dynamics curve (kennlinie.rs), a stereo sum point. `funktion` (-3..2, 0 = bit-exact pass, 1 = flat, above 1 reversal,
    // below 0 expansion), `schwelle` (dB), `attack`, `release` (ms), `daempf_max` and `gain_max` (dB) are inputs read from voice 0; `knie` (dB) and `key`
    // (0 or 1: detect on kl/kr, as komp) are values. Zero latency.
    ArtDef { art: "kennlinie", ein: &["x", "l", "r", "kl", "kr", "funktion", "schwelle", "attack", "release", "daempf_max", "gain_max"], aus: &["l", "r"],
             werte: &[], frei: &[("funktion", 0.0), ("schwelle", -20.0), ("knie", 6.0), ("attack", 5.0), ("release", 100.0), ("daempf_max", 30.0),
                                 ("gain_max", 12.0), ("key", 0.0)] },
    // appended after takt: spring reverb tank (feder.rs), a stereo sum point. `federn` (1..3, rounded), `decay` (s, RT60 of the 1.5 kHz band),
    // `spannung` (0..1, transit 25..65 ms), `mix` (0..1) and `hoch` (Hz, low-pass corner) are inputs read from voice 0; `tief` (Hz, high-pass
    // corner), `chirp` (0.3..0.8, dispersion coefficient) and `nass` (0..8, linear make-up gain of the wet path, default 1) are values. Zero latency.
    ArtDef { art: "feder", ein: &["x", "l", "r", "federn", "decay", "spannung", "mix", "hoch"], aus: &["l", "r"], werte: &[],
             frei: &[("federn", 2.0), ("decay", 2.0), ("spannung", 0.5), ("hoch", 5000.0), ("tief", 150.0), ("mix", 0.3), ("chirp", 0.6), ("nass", 1.0)] },
    // appended after the bkknoten nodes: Phoenix, partials and shaped noise from a PHXP file (phoenix.rs), triggered voices. `dateien` (named field,
    // 1..=8 files under the sample root) are the sounds; `klang` / `klang_b` index them and are latched at the note-on, `grund` 0 takes `f0_ref`
    // of the file. `morph` and `spreiz` are read and ignored until slice 2. `l` and `r` carry the same mono value.
    ArtDef { art: "phoenix", aus: &["l", "r"], werte: &[],
             ein: &["hz", "trig", "gate", "pos", "tempo", "rauschen", "kipp", "morph", "spreiz", "klang", "klang_b", "vel"],
             frei: &[("pos", 0.0), ("tempo", 1.0), ("rauschen", 1.0), ("kipp", 0.0), ("morph", 0.0), ("spreiz", 0.0), ("klang", 0.0), ("klang_b", 0.0),
                     ("vel", 1.0), ("grund", 0.0), ("ausklang", 2000.0), ("schleife", 1.0), ("teiltoene", 64.0)] },
    // LOWLINE blocks, appended after phoenix in this order (stromsvf.rs, rchuelle.rs, subpumpe.rs, klemme.rs). Per voice.
    // `stromsvf`: current-controlled state-variable filter. `pos` is the knob travel 0..1 (not Hz), `reso` 0..1, `modus` picks the output
    // `aus` (0 = tp, 1 = bp); `kurve` 0..1 blends the reference curve and the table, `os` is the oversampling (1, 2 or 4).
    ArtDef { art: "stromsvf", ein: &["x", "pos", "reso", "modus"], aus: &["aus", "tp", "bp"], werte: &[],
             frei: &[("pos", 0.5), ("reso", 0.0), ("modus", 0.0), ("kurve", 1.0), ("os", 4.0)] },
    // `rchuelle`: RC envelope with legato detection. `modus` 0 = ASR (VCA), 1 = decay only (filter); `tau` in seconds.
    ArtDef { art: "rchuelle", ein: &["gate", "trig", "tau"], aus: &["aus", "legato"], werte: &[], frei: &[("tau", 0.1), ("modus", 0.0)] },
    // `subpumpe`: diode-pump sub oscillator (octave divider). `doppel` 1 = double trigger below the threshold frequency.
    ArtDef { art: "subpumpe", ein: &["x", "pegel"], aus: &["aus"], werte: &[], frei: &[("pegel", 0.5), ("doppel", 0.0)] },
    // `klemme`: input clamp before the gain; `roh` is the clamp output, `aus` the crossfade by `mix` (0 = input bit-exact), `anpass` in dB.
    ArtDef { art: "klemme", ein: &["x", "mix"], aus: &["aus", "roh"], werte: &[],
             frei: &[("mix", 0.0), ("pegel_ein", 2.0), ("knie", 0.7), ("gain", 6.9), ("os", 4.0), ("anpass", 0.0)] },
    // `jitter` (jitter.rs), appended after klemme: 1/f-correlated slow pitch drift (`ct`, cents) and amplitude drift (`db`, dB) per voice, six
    // octave bands below `rate` Hz. `cent` / `dezibel` are the curves times the depths, `ratio` (x hz) and `gain` (x signal) the factors. `saat` seeds.
    ArtDef { art: "jitter", ein: &["rate", "ct", "db"], aus: &["cent", "dezibel", "ratio", "gain"], werte: &[],
             frei: &[("rate", 1.0), ("ct", 8.0), ("db", 1.0), ("saat", 0.0)] },
    // RAWLINE blocks, appended after jitter in this order (akzentkreis.rs, schwarm.rs, dreiband.rs, dichte.rs).
    // `akzentkreis`: accent circuit of the voice (per voice); `meg` main envelope, `sweep` sweep capacitor, `puls` accent pulse, `tor` timed gate, `legato`.
    // `torzeit` is in beats when the value `takt` is 1 (fixed value, 0 or 1). `slide` (0..1, held per note, last input): wired, only a `trig` on a held
    // gate with slide >= 0.5 is legato, every other `trig` is a new attack; NOT wired, every `trig` on a held gate is legato (the old behaviour).
    ArtDef { art: "akzentkreis", ein: &["gate", "trig", "akzent", "decay", "acc_decay", "sweep", "attack", "torzeit", "slide"],
             aus: &["meg", "sweep", "puls", "tor", "legato"], werte: &[],
             frei: &[("akzent", 0.0), ("decay", 0.6), ("acc_decay", 0.2), ("sweep", 1.0), ("attack", 0.0), ("torzeit", 0.0), ("takt", 1.0)] },
    // `schwarm`: unison of up to 7 band-limited saws with stereo spread (per voice).
    ArtDef { art: "schwarm", ein: &["hz", "trig", "stimmen", "verstimmung", "breite", "pegel"], aus: &["l", "r"], werte: &[],
             frei: &[("stimmen", 1.0), ("verstimmung", 0.0), ("breite", 0.0), ("pegel", 1.0), ("retrig", 0.0), ("saat", 0.0)] },
    // `dreiband`: three-band drive; a sum point like `komp` (the result stands in voice 0); `p1`..`p3` are the band levels for the page.
    ArtDef { art: "dreiband", ein: &["x", "l", "r", "eingang", "resonator", "charakter", "kante1", "kante2", "an1", "an2", "an3", "g1", "g2", "g3",
                    "solo", "mix"],
             aus: &["l", "r", "p1", "p2", "p3"], werte: &[],
             frei: &[("eingang", 0.0), ("resonator", 0.0), ("charakter", 0.0), ("kante1", 748.0), ("kante2", 2100.0), ("an1", 0.0), ("an2", 0.0),
                     ("an3", 0.0), ("g1", 0.0), ("g2", 0.0), ("g3", 0.0), ("solo", 0.0), ("mix", 0.0), ("angleich", 1.0), ("os", 2.0), ("rueck", 0.0)] },
    // `dichte`: one-knob three-band compressor; a sum point like `komp`.
    ArtDef { art: "dichte", ein: &["x", "l", "r", "menge"], aus: &["l", "r"], werte: &[], frei: &[("menge", 0.0)] },
    // `mangler` (mangler.rs), appended after dichte: beat-locked capture buffer, a sum point like `komp`. `action` and `s1`..`s16`: 0 thru,
    // 1 half time, 2 repeat, 3 reverse, 4 tape stop, 5 tape start, 6 gate; `size` 0..1 in five positions; `pitch` semitones; `filter` 0.5 off;
    // `pattern` 0 off, 1..6 factory lanes, 7 the step inputs; `lane` 0..3 = 1, 2, 4, 8 bars; `hold_*` on above 0.5.
    ArtDef { art: "mangler", ein: &["x", "l", "r", "action", "size", "pitch", "decay", "chance", "filter", "mix", "pattern", "speed", "lane",
                    "hold_half", "hold_repeat", "hold_reverse", "hold_stop", "hold_start", "hold_gate",
                    "s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11", "s12", "s13", "s14", "s15", "s16"],
             aus: &["l", "r"], werte: &[],
             frei: &[("action", 0.0), ("size", 0.5), ("pitch", 0.0), ("decay", 0.0), ("chance", 1.0), ("filter", 0.5), ("mix", 1.0), ("pattern", 0.0),
                     ("speed", 0.0), ("lane", 0.0), ("hold_half", 0.0), ("hold_repeat", 0.0), ("hold_reverse", 0.0), ("hold_stop", 0.0),
                     ("hold_start", 0.0), ("hold_gate", 0.0), ("s1", 0.0), ("s2", 0.0), ("s3", 0.0), ("s4", 0.0), ("s5", 0.0), ("s6", 0.0),
                     ("s7", 0.0), ("s8", 0.0), ("s9", 0.0), ("s10", 0.0), ("s11", 0.0), ("s12", 0.0), ("s13", 0.0), ("s14", 0.0), ("s15", 0.0),
                     ("s16", 0.0), ("saat", 0.0)] },
    // `buildup` (buildup.rs), appended after mangler: a beat-locked build to a drop, a sum point like `komp`. `fire` on above 0.5 (tap or
    // hold); `bars` 0..5 = 1, 2, 4, 8, 16, 32; `filter` 0..1 = high-pass top 300 Hz .. 4 kHz; `roll` 0 off, 1..3 = up to 1/8, 1/16, 1/32;
    // `gap` 0..4 = 0, 1/4, 1/2, 1 beat, 1 bar; `curve` 0 early .. 1 late; `tone` 0 noise .. 1 tone riser. No latency.
    ArtDef { art: "buildup", ein: &crate::buildup::EIN, aus: &["l", "r"], werte: &[], frei: &crate::buildup::FREI },
];
