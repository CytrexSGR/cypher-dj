//! Block tests of the `kennlinie` node (src/kennlinie.rs): the static curve for four slopes, the two limits, the bit-exact pass at
//! `funktion 0`, the key input, a reset and bounded output. The node runs at 48 kHz; levels are peak dBFS of a steady 1 kHz sine.
use baukasten_dsp::kennlinie::Kennlinie;

const SR: f32 = 48_000.0;

/// threshold -20 dB, knee 6 dB, attack 5 ms, release 100 ms, limits 30 / 12 dB unless stated
fn neu() -> Kennlinie { Kennlinie::neu(SR, 5.0, 100.0, -20.0, 6.0, 30.0, 12.0, false) }

fn sinus(i: usize, db: f32) -> f32 { 10f32.powf(db / 20.0) * (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / SR).sin() }

/// Output peak in dBFS of the last 100 ms after 1 s of a steady sine of `db` dBFS at `funktion`.
fn pegel_aus(k: &mut Kennlinie, db: f32, funktion: f32) -> f32 {
    let mut spitze = 0.0f32;
    for i in 0..48_000 {
        let x = sinus(i, db);
        let (l, r) = k.prozess(x, x, 0.0, 0.0, funktion);
        if i >= 43_200 { spitze = spitze.max(l.abs()).max(r.abs()); }
    }
    20.0 * spitze.max(1e-9).log10()
}

/// (level in, level out) at -60..0 dBFS in 3 dB steps, each on a fresh block
fn kurve(funktion: f32) -> Vec<(f32, f32)> {
    (0..=20).map(|i| { let db = -60.0 + 3.0 * i as f32; (db, pegel_aus(&mut neu(), db, funktion)) }).collect()
}

/// slope in dB/dB between the points of the curve whose input is in `von..=bis`
fn steigung(k: &[(f32, f32)], von: f32, bis: f32) -> f32 {
    let p: Vec<_> = k.iter().filter(|(i, _)| *i >= von && *i <= bis).collect();
    let (a, b) = (p[0], p[p.len() - 1]);
    (b.1 - a.1) / (b.0 - a.0)
}

#[test]
fn halbe_kompression_gibt_ein_halb_db_je_db() {
    let k = kurve(0.5);
    let s = steigung(&k, -12.0, 0.0);
    println!("MESS funktion 0.5: slope above the knee {s:.3}");
    assert!((s - 0.5).abs() < 0.03, "slope {s}");
    assert!((steigung(&k, -60.0, -30.0) - 1.0).abs() < 0.02, "below the knee the curve is the identity");
}

#[test]
fn funktion_eins_gibt_flachen_pegel() {
    let k = kurve(1.0);
    let ueber: Vec<f32> = k.iter().filter(|(i, _)| *i >= -12.0).map(|(_, o)| *o).collect();
    let (lo, hi) = (ueber.iter().cloned().fold(f32::MAX, f32::min), ueber.iter().cloned().fold(f32::MIN, f32::max));
    println!("MESS funktion 1: output level above the knee {lo:.2} .. {hi:.2} dB");
    assert!(hi - lo < 0.5, "not flat: {lo} .. {hi}");
    // the 5 ms attack follower sits about 0.8 dB under the true peak of a 1 kHz sine, so the flat level is a little above the threshold
    assert!((hi + 20.0).abs() < 1.2, "flat at the threshold: {hi}");
}

#[test]
fn funktion_eineinhalb_faellt() {
    let k = kurve(1.5);
    let s = steigung(&k, -12.0, -3.0);
    println!("MESS funktion 1.5: slope {s:.3}");
    assert!((s + 0.5).abs() < 0.05, "slope {s}");
    assert!(k.iter().filter(|(i, _)| *i >= -12.0).collect::<Vec<_>>().windows(2).all(|w| w[1].1 < w[0].1), "the output must fall with the input");
}

#[test]
fn funktion_minus_eins_dehnt_mit_steigung_zwei() {
    let k = kurve(-1.0);
    let s = steigung(&k, -15.0, -9.0); // above the knee, below where the +12 dB gain limit starts to act
    println!("MESS funktion -1: slope {s:.3}");
    assert!((s - 2.0).abs() < 0.1, "slope {s}");
}

#[test]
fn die_grenzen_halten() {
    // threshold -60 puts every test level above the knee: the limits are the only thing that stops the curve
    let mut k = Kennlinie::neu(SR, 5.0, 100.0, -60.0, 0.0, 10.0, 6.0, false);
    let aus = pegel_aus(&mut k, -10.0, 1.5);
    println!("MESS attenuation limit 10: -10 dB in -> {aus:.2} dB out");
    assert!((aus - (-20.0)).abs() < 0.3, "attenuation not held at 10 dB: {aus}");
    let mut k = Kennlinie::neu(SR, 5.0, 100.0, -60.0, 0.0, 10.0, 6.0, false);
    let aus = pegel_aus(&mut k, -30.0, -1.0);
    println!("MESS gain limit 6: -30 dB in -> {aus:.2} dB out");
    assert!((aus - (-24.0)).abs() < 0.3, "gain not held at 6 dB: {aus}");
}

#[test]
fn funktion_null_reicht_bitgleich_durch() {
    let mut k = neu();
    for i in 0..20_000 {
        let (x, y) = (sinus(i, -3.0) * 1.3, sinus(i + 7, -17.0));
        let (l, r) = k.prozess(x, y, 0.0, 0.0, 0.0);
        assert_eq!((l.to_bits(), r.to_bits()), (x.to_bits(), y.to_bits()), "sample {i} changed at funktion 0");
    }
    // moving the function away from 0 and back must not leave a trace in the pass
    for i in 0..5_000 { k.prozess(sinus(i, -3.0), sinus(i, -3.0), 0.0, 0.0, 1.0); }
    let (l, r) = k.prozess(0.25, -0.5, 0.0, 0.0, 0.0);
    assert_eq!((l, r), (0.25, -0.5));
}

#[test]
fn der_schluessel_steuert_die_verstaerkung() {
    // loud key, quiet audio: with key on, the quiet audio is compressed down by the key level; with key off it is below the knee
    let lauf = |key: bool, kl: f32| {
        let mut k = Kennlinie::neu(SR, 5.0, 100.0, -20.0, 0.0, 30.0, 12.0, key);
        let mut spitze = 0.0f32;
        for i in 0..48_000 {
            let x = sinus(i, -30.0);
            let (l, _) = k.prozess(x, x, kl * sinus(i, 0.0), 0.0, 1.0);
            if i >= 43_200 { spitze = spitze.max(l.abs()); }
        }
        20.0 * spitze.log10()
    };
    let (ohne, mit, still) = (lauf(false, 1.0), lauf(true, 1.0), lauf(true, 0.0));
    println!("MESS key: off {ohne:.2} dB, on with a 0 dBFS key {mit:.2} dB, on with a silent key {still:.2} dB");
    assert!((ohne + 30.0).abs() < 0.2, "audio below the threshold is untouched without a key: {ohne}");
    assert!((mit - (-30.0 - 20.0)).abs() < 1.2, "a 0 dBFS key at funktion 1 pulls the audio down by 20 dB: {mit}");
    assert!((still + 30.0).abs() < 0.2, "a silent key leaves the audio alone: {still}");
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let lauf = |k: &mut Kennlinie| (0..30_000).map(|i| { let x = sinus(i, -6.0 - (i / 5000) as f32 * 6.0); k.prozess(x, -x, x, x, 0.8) }).collect::<Vec<_>>();
    let soll = lauf(&mut neu());
    let mut k = neu();
    lauf(&mut k);
    k.zuruecksetzen();
    let ist = lauf(&mut k);
    assert!(soll.iter().zip(&ist).all(|(s, i)| s.0.to_bits() == i.0.to_bits() && s.1.to_bits() == i.1.to_bits()), "a reset differs from a fresh block");
}

#[test]
fn ausgabe_bleibt_begrenzt_und_endlich() {
    let mut k = Kennlinie::neu(SR, 0.1, 5.0, -60.0, 0.0, 40.0, 30.0, false);
    let mut m = 0.0f32;
    for i in 0..48_000 {
        // loud bursts after silence ask for the full +30 dB; non-finite values must not leak
        let x = if (i / 4000) % 2 == 0 { 0.0 } else { 3.9 * (i as f32 * 0.3).sin() };
        let x = if i % 9_000 == 100 { f32::NAN } else if i % 9_000 == 200 { f32::INFINITY } else { x };
        let (l, r) = k.prozess(x, x, 0.0, 0.0, -3.0);
        assert!(l.is_finite() && r.is_finite(), "non finite at {i}");
        m = m.max(l.abs()).max(r.abs());
    }
    let (l, r) = k.prozess(0.5, 0.5, f32::NAN, f32::NAN, f32::NAN);
    assert!(l.is_finite() && r.is_finite());
    assert!(m <= 4.0, "output above the write clamp: {m}");
}

/// Hearing report E3 (2026-12-04): "Function at the minimum raises a loud input to +12 dBFS without a brake". The output peak of the
/// device never exceeds the input peak by more than the Gain limit allows, for every Function below 0, for a loud burst (peak 1.0,
/// pink-ish noise and a sine) as well as for a quiet one, and a Gain limit of 30 dB does not lift it beyond the +12 dBFS write clamp.
/// The +12.0 dBFS of the report is the default Gain limit (12 dB) on a 0 dBFS input, not a missing brake.
#[test]
fn der_pegel_bleibt_unter_eingang_plus_gain_limit() {
    for gain_db in [0.0f32, 6.0, 12.0, 30.0] {
        for funktion in [-0.5f32, -1.0, -2.0, -3.0] {
            for (name, db) in [("loud", 0.0f32), ("mid", -12.0), ("quiet", -30.0)] {
                let mut k = Kennlinie::neu(SR, 5.0, 100.0, -20.0, 6.0, 30.0, gain_db, false);
                let (mut z, mut ein, mut aus) = (12345u32, 0.0f32, 0.0f32);
                for i in 0..96_000 {
                    // burst of noise from 0.1 s to 1.1 s, a sine afterwards
                    z = z.wrapping_mul(1664525).wrapping_add(1013904223);
                    let n = (z >> 8) as f32 / (1u32 << 24) as f32 * 2.0 - 1.0;
                    let x = if (4_800..52_800).contains(&i) { n * 10f32.powf(db / 20.0) } else { sinus(i, db) };
                    let (l, r) = k.prozess(x, x, 0.0, 0.0, funktion);
                    ein = ein.max(x.abs());
                    aus = aus.max(l.abs()).max(r.abs());
                }
                let grenze = (ein * 10f32.powf(gain_db / 20.0)).min(4.0) * 1.0001;
                println!("MESS kennlinie Function {funktion}, Gain limit {gain_db} dB, {name}: in {:.1} dBFS out {:.1} dBFS (allowed {:.1})",
                         20.0 * ein.log10(), 20.0 * aus.log10(), 20.0 * grenze.log10());
                assert!(aus <= grenze, "Function {funktion}, Gain limit {gain_db}, {name}: out {aus} above in {ein} + gain limit");
            }
        }
    }
}
