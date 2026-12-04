use super::*;

/// J_n(x) by the trapezoid rule on the integral form (exact to rounding for this periodic integrand).
fn bessel(n: i32, x: f64) -> f64 {
    let m = 2000;
    let mut s = 0.0;
    for k in 0..=m {
        let t = std::f64::consts::PI * k as f64 / m as f64;
        let w = if k == 0 || k == m { 0.5 } else { 1.0 };
        s += w * (n as f64 * t - x * t.sin()).cos();
    }
    s / m as f64
}

#[test]
fn reichweite_liegt_ueber_dem_besselschwanz() {
    // for every index the sideband power beyond floor(reichweite) is below -80 dB of the total
    let mut i = 1e-4f64;
    while i < INDEX_MAX as f64 * INDEX_FAKTOR_MAX as f64 * 1.05 {
        let k = reichweite(i as f32).floor() as i32;
        let schwanz: f64 = (k + 1..k + 80).map(|n| bessel(n, i).powi(2)).sum();
        assert!(schwanz < 1e-8, "index {i}: reach {k}, tail power {schwanz:e}");
        i *= 1.03;
    }
    // below 1e-4 the whole first sideband is below -86 dB
    assert!(bessel(1, 1e-4).powi(2) < 2.6e-9);
}

#[test]
fn reichweite60_liegt_ueber_dem_besselschwanz() {
    // sideband power beyond floor(reichweite60) is below -60 dB of the total (threshold 1e-6), and the -60 dB reach is
    // never wider than the -80 dB reach from index 0.5 on
    let mut i = 1e-4f64;
    while i < INDEX_MAX as f64 * INDEX_FAKTOR_MAX as f64 * 1.05 {
        let k = reichweite60(i as f32).floor() as i32;
        let schwanz: f64 = (k + 1..k + 80).map(|n| bessel(n, i).powi(2)).sum();
        assert!(schwanz < 1e-6, "index {i}: reach {k}, tail power {schwanz:e}");
        assert!(i < 0.5 || reichweite60(i as f32) <= reichweite(i as f32) + 1e-3, "index {i}");
        i *= 1.03;
    }
}

#[test]
fn umkehr_passt_zur_reichweite() {
    let mut r = 0.5f32;
    while r < 60.0 {
        let i = reichweite_umkehr(r);
        assert!(reichweite(i) <= r * (1.0 + 1e-5), "r {r}: index {i} reaches {}", reichweite(i));
        assert!(reichweite(i * 1.01 + 1e-3) > r, "r {r}: index {i} is not the largest");
        r *= 1.05;
    }
}

#[test]
fn sinus_ist_genau() {
    let mut schlimmst = 0.0f64;
    for k in 0..100_000u64 {
        let p = (k * 42_949u64 + 7) as u32;
        let soll = (p as f64 / 4_294_967_296.0 * std::f64::consts::TAU).sin();
        schlimmst = schlimmst.max((sinus(p) as f64 - soll).abs());
    }
    assert!(schlimmst < 3e-7, "sine error {schlimmst:e}");
}

#[test]
fn algorithmen_sind_wohlgeformt() {
    for (n, a) in ALGORITHMEN.iter().enumerate() {
        assert!(a.ops == 4 || a.ops == 6, "{n}");
        assert!(a.traeger != 0 && a.traeger >> a.ops == 0, "{n}: carriers");
        assert_eq!(a.rueck, a.ops - 1, "{n}: feedback on the top operator");
        assert_eq!(a.mods[a.rueck], 0, "{n}: the feedback operator has no modulators");
        for i in 0..OPERATOREN {
            // modulators sit above their target, inside the algorithm
            assert_eq!(a.mods[i] & ((1u8 << (i + 1)) - 1), 0, "{n}: op {} modulated from below", i + 1);
            assert_eq!(a.mods[i] >> a.ops, 0, "{n}");
            if i < a.ops {
                // every operator is heard: a carrier, or modulates someone
                let moduliert = (0..OPERATOREN).any(|t| a.mods[t] & (1 << i) != 0);
                assert!(a.traeger & (1 << i) != 0 || moduliert, "{n}: op {} is dead", i + 1);
            }
        }
    }
}

#[test]
fn baeume_der_algorithmen() {
    let m = |ops: &[usize]| ops.iter().fold(0u8, |m, o| m | 1 << (o - 1));
    assert_eq!(baeume(&ALGORITHMEN[0])[..4], [m(&[1, 2, 3, 4]); 4]);
    let b = baeume(&ALGORITHMEN[10]);
    assert_eq!(b[..6], [m(&[1, 2]), m(&[1, 2]), m(&[3, 4]), m(&[3, 4]), m(&[5, 6]), m(&[5, 6])]);
    let b = baeume(&ALGORITHMEN[13]);
    assert_eq!(b[..6], [m(&[1, 2]), m(&[1, 2]), m(&[3, 4, 5, 6]), m(&[3, 4, 5, 6]), m(&[3, 4, 5, 6]), m(&[3, 4, 5, 6])]);
    let b = baeume(&ALGORITHMEN[15]);
    assert_eq!(b[..6], [m(&[1]), m(&[2]), m(&[3]), m(&[4]), m(&[5]), m(&[6])]);
    for a in &ALGORITHMEN {
        let b = baeume(a);
        for i in 0..OPERATOREN {
            assert_ne!(b[i] & (1 << i), 0);
            for j in 0..OPERATOREN {
                if a.mods[i] & (1 << j) != 0 {
                    assert_eq!(b[i], b[j], "{}: linked operators in different trees", a.name);
                }
            }
        }
    }
}

#[test]
fn huelle_rastet_ein_ohne_subnormale() {
    let k = Koeff { a: 1.0, d: (-6.907_755f32 / (0.01 * 48_000.0)).exp(), r: (-6.907_755f32 / (0.01 * 48_000.0)).exp() };
    for s in [0.0f32, 0.3, 1.0] {
        let mut h = Huelle::default();
        h.prozess(true, true, &k, s);
        for _ in 0..48_000 {
            h.prozess(false, true, &k, s);
        }
        assert_eq!(h.wert, s, "decay must snap to sustain {s}");
        for _ in 0..48_000 {
            h.prozess(false, false, &k, s);
        }
        assert_eq!(h.wert, 0.0, "release must snap to 0");
        assert_eq!(h.phase, Phase::Ruhe);
    }
}

#[test]
fn fb_schwanz_umkehr_passt() {
    let mut k = 1.5f32;
    while k < 3000.0 {
        let b = fb_schwanz_umkehr(k);
        assert!(fb_schwanz(b) <= k * 1.0001 && b <= FB_MAX, "k {k}: beta {b}");
        assert!(b >= FB_MAX || fb_schwanz(b + 0.01) > k, "k {k}: beta {b} is not the largest");
        k *= 1.1;
    }
    assert_eq!(fb_schwanz_umkehr(f32::NAN), 0.0);
}

#[test]
fn fb_grenze_faellt_mit_der_tonhoehe() {
    assert_eq!(fb_grenze(10.0 / 48_000.0), FB_MAX);
    assert_eq!(fb_grenze(0.0), FB_MAX);
    assert_eq!(fb_grenze(f32::NAN), FB_MAX);
    assert_eq!(fb_grenze(0.5), 0.0);
    let mut f = 16.0f32;
    let mut vorher = FB_MAX;
    while f < 20_000.0 {
        let g = fb_grenze(f / 48_000.0);
        assert!(g <= vorher + 1e-6 && (0.0..=FB_MAX).contains(&g), "{f} Hz: {g}");
        vorher = g;
        f *= 1.05;
    }
}
