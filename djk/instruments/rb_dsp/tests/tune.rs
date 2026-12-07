//! TUNE: per-unit transpose in whole semitones. Default 0 renders bit-identical to the voice before TUNE existed (golden hash
//! below, taken from the code before the change); +12 doubles the oscillator frequency (fundamental measured on a rendered note).
use rb_dsp::parameter::{self, Parameter};
use rb_dsp::{Stimme, StimmParams};

const SR: f32 = 48_000.0;

/// FNV-1a over the bits of every sample.
fn hash(x: &[f32]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for v in x {
        for b in v.to_bits().to_le_bytes() {
            h ^= b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
    }
    h
}

/// A scenario with plain notes, an accent, a slide and a square-wave stretch, rendered with the given params.
fn szenario(p: &StimmParams) -> Vec<f32> {
    let mut s = Stimme::default();
    let mut aus = Vec::new();
    let mut lauf = |s: &mut Stimme, n: usize, p: &StimmParams| aus.extend((0..n).map(|_| s.prozess(p, SR)).collect::<Vec<_>>());
    s.an(36, 0.8, false);
    lauf(&mut s, 6000, p);
    s.aus();
    lauf(&mut s, 3000, p);
    s.an(43, 1.0, false); // accent
    lauf(&mut s, 5000, p);
    s.an(48, 0.8, true); // slide
    lauf(&mut s, 8000, p);
    s.aus();
    lauf(&mut s, 4000, p);
    let q = StimmParams { rechteck: true, ..*p };
    s.an(40, 0.8, false);
    lauf(&mut s, 6000, &q);
    aus
}

fn grundton_hz(x: &[f32], min_hz: f32, max_hz: f32) -> f32 {
    // smallest lag whose autocorrelation is a local maximum within 5 % of the global one, parabolic interpolation
    let n = x.len();
    let r = |lag: usize| -> f64 { (0..n - lag).map(|i| x[i] as f64 * x[i + lag] as f64).sum::<f64>() / (n - lag) as f64 };
    let (lo, hi) = ((SR / max_hz) as usize, (SR / min_hz) as usize);
    let rs: Vec<f64> = (lo..=hi + 1).map(r).collect();
    let max = rs.iter().cloned().fold(f64::MIN, f64::max);
    assert!(max > 0.5 * r(0), "no periodic peak");
    let i = (1..rs.len() - 1).find(|&i| rs[i] >= 0.95 * max && rs[i] >= rs[i - 1] && rs[i] >= rs[i + 1]).expect("peak");
    let (a, b, c) = (rs[i - 1], rs[i], rs[i + 1]);
    let d = 0.5 * (a - c) / (a - 2.0 * b + c);
    SR / ((lo + i) as f32 + d as f32)
}

fn note_rendern(note: u8, tune: f32) -> Vec<f32> {
    // filter wide open, no envelope, no resonance: the rendered note is the saw itself, slightly rounded
    let p = StimmParams { cutoff: 5000.0, resonanz: 0.0, env_mod: 0.0, accent: 0.0, tune, ..StimmParams::default() };
    let mut s = Stimme::default();
    s.an(note, 0.8, false);
    (0..24_000).map(|_| s.prozess(&p, SR)).skip(4000).collect()
}

#[test]
fn tune_plus_12_verdoppelt_die_oszillatorfrequenz() {
    let f0 = grundton_hz(&note_rendern(45, 0.0), 60.0, 400.0);
    let f12 = grundton_hz(&note_rendern(45, 12.0), 60.0, 900.0);
    assert!((f0 - 110.0).abs() < 1.0, "note 45 without TUNE: {f0} Hz");
    assert!((f12 / f0 - 2.0).abs() < 0.01, "TUNE +12: {f12} Hz against {f0} Hz");
    let fm12 = grundton_hz(&note_rendern(57, -12.0), 60.0, 400.0);
    assert!((fm12 - 110.0).abs() < 1.0, "TUNE -12 on note 57: {fm12} Hz");
    // the voice reports its oscillator frequency too
    let (mut a, mut b) = (Stimme::default(), Stimme::default());
    let (p0, p12) = (StimmParams::default(), StimmParams { tune: 12.0, ..StimmParams::default() });
    a.an(40, 0.8, false);
    b.an(40, 0.8, false);
    a.prozess(&p0, SR);
    b.prozess(&p12, SR);
    assert!((b.tonhoehe_hz() / a.tonhoehe_hz() - 2.0).abs() < 1e-6);
}

#[test]
fn tune_wirkt_auch_im_slide_und_bei_einer_aenderung_waehrend_der_note() {
    let (mut a, mut b) = (Stimme::default(), Stimme::default());
    let p0 = StimmParams::default();
    let p7 = StimmParams { tune: 7.0, ..p0 };
    a.an(36, 0.8, false);
    b.an(36, 0.8, false);
    for _ in 0..100 { a.prozess(&p0, SR); b.prozess(&p0, SR); }
    b.prozess(&p7, SR); // knob turned during the note
    a.prozess(&p0, SR);
    assert!((b.tonhoehe_hz() / a.tonhoehe_hz() - 2f32.powf(7.0 / 12.0)).abs() < 1e-5);
    a.an(48, 0.8, true);
    b.an(48, 0.8, true);
    for _ in 0..48_000 { a.prozess(&p0, SR); b.prozess(&p7, SR); }
    assert!((b.tonhoehe_hz() / a.tonhoehe_hz() - 2f32.powf(7.0 / 12.0)).abs() < 1e-5, "after the slide");
}

/// Hash of the scenario rendered by the voice BEFORE TUNE existed (StimmParams without the field, same call sequence).
const GOLD_VORHER: u64 = 0x7bda9e400036fea9;

#[test]
fn tune_null_ist_bitgleich_zum_klang_vor_tune() {
    let h = hash(&szenario(&StimmParams::default()));
    assert_eq!(h, GOLD_VORHER, "default render changed: {h:#018x}");
    // the knob layer at its default hands the voice tune 0 and the same bits
    let mut par = Parameter::neu(SR);
    par.vorgaben();
    par.einrasten();
    let (p, _) = par.naechste();
    assert_eq!(p.tune, 0.0);
    assert_eq!(hash(&szenario(&StimmParams { cutoff: p.cutoff, resonanz: p.resonanz, env_mod: p.env_mod, decay_s: p.decay_s,
                                             accent: p.accent, ..StimmParams::default() })),
               hash(&szenario(&StimmParams { cutoff: 800.0, ..StimmParams::default() })));
}

#[test]
fn tune_parameter_ganze_halbtoene_vorgabe_null() {
    let d = parameter::defs()[parameter::TUNE];
    assert_eq!(d.id, "tune");
    assert_eq!(d.vorgabe, 0.0);
    assert_eq!(d.wert(0.0), -12.0);
    assert_eq!(d.wert(0.5), 0.0);
    assert_eq!(d.wert(1.0), 12.0);
    assert_eq!(d.wert(1.5), 12.0);
    for i in 0..=1000 {
        let w = d.wert(i as f32 / 1000.0);
        assert_eq!(w, w.round(), "whole semitones only");
    }
    assert_eq!(Parameter::nummer(b"tune"), Some(parameter::TUNE));
}
