//! Block tests of the `multitap` node (src/multitap.rs): tap times for three spreads, taper levels, unity tap power, click-free change
//! of the tap count, bounded feedback. The node runs at 48 kHz here; times are chosen so that the expected delays are exact or known.
use baukasten_dsp::multitap::Multitap;

const SR: f32 = 48_000.0;

/// An impulse on both sides at sample 0, `n` samples of output as (l, r). Mix 1, no feedback.
fn impuls(m: &mut Multitap, n: usize, taps: f32, laenge: f32, spread: f32, taper: f32) -> Vec<(f32, f32)> {
    (0..n).map(|i| { let x = if i == 0 { 1.0 } else { 0.0 }; m.prozess(x, x, taps, laenge, spread, taper, 0.0, 1.0) }).collect()
}

/// Wet clusters of an impulse response (the dry impulse at sample 0 is skipped): runs of non-zero samples of l + r separated by at
/// least three zero samples. Returns (centroid, sum) per cluster. Cubic Lagrange weights sum to 1 and reproduce a line, so the
/// centroid of a cluster is the exact delay of its tap and the sum is its level.
fn haufen(y: &[(f32, f32)]) -> Vec<(f64, f64)> {
    let s: Vec<f64> = y.iter().map(|(l, r)| (*l + *r) as f64).collect();
    let mut out = Vec::new();
    let (mut i, mut stille) = (1usize, 0usize);
    let (mut von, mut aktiv) = (0usize, false);
    while i <= s.len() {
        let lauter = i < s.len() && s[i].abs() > 1e-9;
        if lauter {
            if !aktiv { von = i; aktiv = true; }
            stille = 0;
        } else if aktiv {
            stille += 1;
            if stille >= 3 || i == s.len() {
                let bis = i - stille;
                let (mut summe, mut moment) = (0.0, 0.0);
                for j in von..=bis.min(s.len() - 1) { summe += s[j]; moment += s[j] * j as f64; }
                out.push((moment / summe, summe));
                aktiv = false;
            }
        }
        i += 1;
    }
    out
}

fn soll_zeit(laenge_ms: f64, k: usize, n: usize, spread: f64) -> f64 {
    let u = ((k as f64) / n as f64).powf((2.0 * spread).exp2());
    (laenge_ms * 48.0 * u).clamp(2.0, 2000.0 * 48.0)
}

fn soll_pegel(k: usize, n: usize, taper: f64) -> f64 {
    let a = |k: usize| (taper * 4.0 * (k as f64 / n as f64 - 0.5)).exp2();
    a(k) / (1..=n).map(|j| a(j) * a(j)).sum::<f64>().sqrt()
}

#[test]
fn impuls_gibt_genau_taps_spitzen_zu_den_berechneten_zeiten() {
    for spread in [-1.0f32, 0.0, 1.0] {
        let mut m = Multitap::neu(SR, 2000.0, 100.0, 1.0);
        let y = impuls(&mut m, 40_000, 8.0, 800.0, spread, 0.0);
        let h = haufen(&y);
        assert_eq!(h.len(), 8, "spread {spread}: {} clusters", h.len());
        for (k, (mitte, _)) in h.iter().enumerate() {
            let soll = soll_zeit(800.0, k + 1, 8, spread as f64);
            println!("MESS spread {spread} tap {}: delay {mitte:.3} samples, expected {soll:.3}", k + 1);
            assert!((mitte - soll).abs() < 1.0, "spread {spread} tap {}: {mitte} vs {soll}", k + 1);
        }
    }
}

#[test]
fn taper_hebt_oder_senkt_die_pegel() {
    for taper in [1.0f32, -1.0, 0.0] {
        let mut m = Multitap::neu(SR, 2000.0, 100.0, 1.0);
        let y = impuls(&mut m, 40_000, 8.0, 800.0, 0.0, taper);
        let h = haufen(&y);
        assert_eq!(h.len(), 8);
        for k in 1..8 {
            let (a, b) = (h[k - 1].1.abs(), h[k].1.abs());
            if taper > 0.0 { assert!(b > a, "taper +1 must rise: tap {} {a} -> {b}", k + 1); }
            if taper < 0.0 { assert!(b < a, "taper -1 must fall: tap {} {a} -> {b}", k + 1); }
        }
        for (k, (_, pegel)) in h.iter().enumerate() {
            let soll = soll_pegel(k + 1, 8, taper as f64);
            assert!((pegel - soll).abs() < 1e-4, "taper {taper} tap {}: level {pegel} vs {soll}", k + 1);
        }
    }
}

#[test]
fn die_tap_leistung_ist_eins_fuer_1_8_und_64_taps() {
    for breite in [1.0f32, 0.0] {
        for n in [1.0f32, 8.0, 64.0] {
            let mut m = Multitap::neu(SR, 2000.0, 100.0, breite);
            // 1000 ms = 48000 samples divides by 1, 8 and 64: every tap sits on a whole sample, so the interpolation is exact
            let y = impuls(&mut m, 49_000, n, 1000.0, 0.0, 0.0);
            let p: f64 = y.iter().skip(1).map(|(l, r)| (*l as f64).powi(2) + (*r as f64).powi(2)).sum();
            let db = 10.0 * p.log10();
            println!("MESS tap power breite {breite} taps {n}: {db:+.4} dB");
            assert!(db.abs() < 0.1, "breite {breite} taps {n}: {db} dB");
        }
    }
}

#[test]
fn breite_eins_wechselt_die_seiten_breite_null_ist_mitte() {
    let mut m = Multitap::neu(SR, 2000.0, 100.0, 1.0);
    let y = impuls(&mut m, 5_000, 4.0, 100.0, 0.0, 0.0);
    // taps at 1200, 2400, 3600, 4800 samples: odd taps left, even taps right
    for (i, links) in [(1200usize, true), (2400, false), (3600, true), (4800, false)] {
        let (l, r) = y[i];
        assert!(if links { l.abs() > 0.1 && r == 0.0 } else { r.abs() > 0.1 && l == 0.0 }, "tap at {i}: ({l}, {r})");
    }
    let mut m = Multitap::neu(SR, 2000.0, 100.0, 0.0);
    let y = impuls(&mut m, 5_000, 4.0, 100.0, 0.0, 0.0);
    assert!(y[1200].0 == y[1200].1 && y[1200].0 > 0.1 && y[2400].0 == y[2400].1, "breite 0 is centred");
}

#[test]
fn taps_von_8_auf_16_mitten_im_lauf_ohne_sprung() {
    let sinus = |i: usize| 0.3 * (std::f64::consts::TAU * 200.0 * i as f64 / SR as f64).sin() as f32;
    let mut m = Multitap::neu(SR, 2000.0, 100.0, 1.0);
    let (mut vor, mut nach) = (0.0f32, 0.0f32);
    let mut alt = (0.0f32, 0.0f32);
    for i in 0..96_000 {
        let n = if i < 48_000 { 8.0 } else { 16.0 };
        let x = sinus(i);
        let (l, r) = m.prozess(x, x, n, 200.0, 0.0, 0.0, 0.0, 0.5);
        if i > 12_000 {
            let s = (l - alt.0).abs().max((r - alt.1).abs());
            if i < 48_000 { vor = vor.max(s); } else { nach = nach.max(s); }
        }
        alt = (l, r);
    }
    println!("MESS largest sample step: before {vor:.4}, after the change {nach:.4}");
    assert!(nach < 0.05, "step {nach} after the change");
}

#[test]
fn rueckkopplung_0_95_bleibt_endlich_und_unter_4() {
    let mut m = Multitap::neu(SR, 2000.0, 100.0, 1.0);
    let mut s: u32 = 0x1234_5678;
    let mut spitze = 0.0f32;
    for i in 0..48_000 * 12 {
        s ^= s << 13; s ^= s >> 17; s ^= s << 5;
        let x = if i < 4_800 { 0.3 * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) } else { 0.0 };
        let (l, r) = m.prozess(x, x, 8.0, 150.0, 0.0, 0.0, 0.95, 1.0);
        assert!(l.is_finite() && r.is_finite(), "sample {i}");
        spitze = spitze.max(l.abs()).max(r.abs());
    }
    println!("MESS feedback 0.95: peak {spitze:.3}");
    assert!(spitze < 4.0, "peak {spitze}");
}

#[test]
fn nicht_endliche_eingaben_erreichen_den_puffer_nicht() {
    let mut m = Multitap::neu(SR, 2000.0, 100.0, 1.0);
    for i in 0..20_000 {
        let x = match i % 4 { 0 => f32::NAN, 1 => 1e30, 2 => f32::INFINITY, _ => 0.1 };
        let (l, r) = m.prozess(x, x, f32::NAN, f32::NAN, f32::NAN, f32::NAN, f32::NAN, f32::NAN);
        assert!(l.is_finite() && r.is_finite(), "sample {i}: ({l}, {r})");
    }
    // after the garbage, clean input gives clean output again
    let mut ok = true;
    for _ in 0..100_000 { let (l, r) = m.prozess(0.0, 0.0, 8.0, 100.0, 0.0, 0.0, 0.0, 1.0); ok &= l.is_finite() && r.is_finite(); }
    assert!(ok, "the buffer kept non-finite values");
}

#[test]
fn zuruecksetzen_ist_wie_frisch() {
    let lauf = |m: &mut Multitap| -> Vec<(f32, f32)> {
        (0..30_000).map(|i| { let x = ((i as f32) * 0.05).sin() * 0.4; m.prozess(x, -x, 12.0 + (i / 9000) as f32, 120.0, 0.3, 0.5, 0.4, 0.6) }).collect()
    };
    let (mut a, mut b) = (Multitap::neu(SR, 2000.0, 100.0, 0.7), Multitap::neu(SR, 2000.0, 100.0, 0.7));
    let soll = lauf(&mut a);
    lauf(&mut b);
    b.zuruecksetzen();
    let ist = lauf(&mut b);
    assert!(soll.iter().zip(&ist).all(|(s, i)| s.0.to_bits() == i.0.to_bits() && s.1.to_bits() == i.1.to_bits()), "reset differs from fresh");
}

/// Wet gain of a DC input (centred taps, mix 1, no feedback) while the tap count changes from `von` to `nach` at the sample `wechsel`.
/// With centred taps and unity-power levels the settled wet gain is `sqrt(n) / sqrt(2)`, so the sum of the tap levels can be read off.
fn dc_antwort(von: f32, nach: f32, wechsel: usize, n: usize) -> Vec<f64> {
    let mut m = Multitap::neu(SR, 2000.0, 100.0, 0.0);
    (0..n).map(|i| {
        let (l, _) = m.prozess(1.0, 1.0, if i < wechsel { von } else { nach }, 100.0, 0.0, 0.0, 0.0, 1.0);
        l as f64 - 1.0
    }).collect()
}

#[test]
fn taps_blenden_weich_ein_mit_waagerechtem_start_und_ende() {
    let wechsel = 48_000;
    let y = dc_antwort(4.0, 16.0, wechsel, wechsel + 48_000);
    let (a, b) = (y[wechsel - 1], y[y.len() - 1]);
    let hub = b - a;
    println!("MESS DC gain before {a:.4}, after {b:.4} (expected {:.4} and {:.4})", 2.0 / 2f64.sqrt(), 4.0 / 2f64.sqrt());
    assert!((a - 2.0 / 2f64.sqrt()).abs() < 1e-3 && (b - 4.0 / 2f64.sqrt()).abs() < 1e-3, "settled gains {a} and {b}");
    let anteil = |ms: f64| (y[wechsel + (ms * 48.0) as usize - 1] - a) / hub;
    // a flat start: after 2 ms less than half a percent of the change has happened (the old linear 150 ms slew: 5 %)
    assert!(anteil(2.0).abs() < 0.005, "start: {:.4} of the change after 2 ms", anteil(2.0));
    // 90 % reached between 100 and 250 ms, and 99.9 % within 600 ms (the fade is not slower than a reverb tail would hide)
    assert!(anteil(100.0) < 0.9 && anteil(250.0) > 0.9, "90 % point: {:.3} at 100 ms, {:.3} at 250 ms", anteil(100.0), anteil(250.0));
    assert!(anteil(600.0) > 0.999, "{:.5} of the change after 600 ms", anteil(600.0));
    // monotone and without overshoot
    for w in y[wechsel..].windows(2) {
        assert!(w[1] >= w[0] - 1e-5, "not monotone: {} then {}", w[0], w[1]); // f32 noise of the read is about 1e-7
    }
    assert!(y.iter().all(|v| *v <= b + 1e-5), "overshoot");
}

#[test]
fn ausgeblendete_taps_sind_danach_exakt_still_und_der_rest_klingt_wie_frisch() {
    let mut m = Multitap::neu(SR, 2000.0, 100.0, 1.0);
    for i in 0..96_000 {
        // the sine stops with the fade starting, so nothing of it is left in the 200 ms lines two seconds later
        let x = if i < 24_000 { 0.3 * (std::f64::consts::TAU * 200.0 * i as f64 / SR as f64).sin() as f32 } else { 0.0 };
        let taps = if i < 12_000 { 16.0 } else { 2.0 };
        m.prozess(x, x, taps, 200.0, 0.0, 0.0, 0.0, 1.0);
    }
    // 1.75 s after the change the 14 dropped taps are off (levels 0, not just small) and the two left sit where a fresh node puts them
    let y = (0..20_000).map(|i| m.prozess(if i == 0 { 1.0 } else { 0.0 }, if i == 0 { 1.0 } else { 0.0 }, 2.0, 200.0, 0.0, 0.0, 0.0, 1.0));
    let y: Vec<(f32, f32)> = y.collect();
    let mut frisch = Multitap::neu(SR, 2000.0, 100.0, 1.0);
    let z = impuls(&mut frisch, 20_000, 2.0, 200.0, 0.0, 0.0);
    let (h, hz) = (haufen(&y), haufen(&z));
    assert_eq!((h.len(), hz.len()), (2, 2), "clusters after the fade: {h:?}");
    for ((m1, s1), (m2, s2)) in h.iter().zip(&hz) {
        assert!((m1 - m2).abs() < 0.01 && (s1 - s2).abs() < 1e-4, "tap ({m1}, {s1}) vs fresh ({m2}, {s2})");
    }
}

#[test]
fn mix_null_laesst_den_eingang_beim_taps_wechsel_bitgenau_durch() {
    let mut m = Multitap::neu(SR, 2000.0, 100.0, 1.0);
    for i in 0..60_000usize {
        let x = 0.3 * (std::f64::consts::TAU * 330.0 * i as f64 / SR as f64).sin() as f32;
        let taps = 1.0 + ((i / 3_000) % 12) as f32 * 5.0; // the count jumps every 62 ms between 1 and 56
        let (l, r) = m.prozess(x, -x, taps, 150.0 + (i % 7) as f32, 0.3, -0.2, 0.5, 0.0);
        assert!(l == x && r == -x, "sample {i}: ({l}, {r}) for input {x}");
    }
}

#[test]
fn gleichbleibende_taps_halten_die_pegel_auf_dem_ziel() {
    // a tap count that never changes: the two smoothing stages sit exactly on the target, so after a long run and a flush of the lines
    // the impulse response of the running node is that of a fresh one (an uneven count and a taper, so every tap has its own level)
    let mut laufend = Multitap::neu(SR, 2000.0, 100.0, 1.0);
    for i in 0..96_000usize {
        let x = if i < 60_000 { 0.3 * (std::f64::consts::TAU * 220.0 * i as f64 / SR as f64).sin() as f32 } else { 0.0 };
        laufend.prozess(x, x, 7.0, 100.0, 0.0, 0.5, 0.0, 1.0);
    }
    let y = impuls(&mut laufend, 12_000, 7.0, 100.0, 0.0, 0.5);
    let mut frisch = Multitap::neu(SR, 2000.0, 100.0, 1.0);
    let z = impuls(&mut frisch, 12_000, 7.0, 100.0, 0.0, 0.5);
    let abstand = y.iter().zip(&z).map(|(a, b)| (a.0 - b.0).abs().max((a.1 - b.1).abs())).fold(0.0f32, f32::max);
    println!("MESS running node against a fresh one: largest sample difference {abstand:e}");
    assert!(abstand < 1e-6, "difference {abstand}");
    for (k, (_, summe)) in haufen(&y).iter().enumerate() {
        let soll = soll_pegel(k + 1, 7, 0.5);
        assert!((summe.abs() - soll).abs() < 1e-4, "tap {}: level {summe} vs {soll}", k + 1);
    }
}
