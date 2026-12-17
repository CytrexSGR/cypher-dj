//! `schwarm`: unison of 1..7 band-limited saws (spec row 6). The block is exercised directly; the graph path is covered by `geruest_rawline.rs`.
use baukasten_dsp::osz::Osz;
use baukasten_dsp::schwarm::Schwarm;

const SR: f32 = 48_000.0;

/// `n` samples of the block with constant parameters; `trig` is high in the first sample only
fn lauf(s: &mut Schwarm, hz: f32, stimmen: f32, versti: f32, breite: f32, pegel: f32, n: usize) -> (Vec<f32>, Vec<f32>) {
    let (mut l, mut r) = (Vec::with_capacity(n), Vec::with_capacity(n));
    for i in 0..n {
        let (a, b) = s.schritt(hz, if i == 0 { 1.0 } else { 0.0 }, stimmen, versti, breite, pegel);
        l.push(a);
        r.push(b);
    }
    (l, r)
}

fn rms(x: &[f32]) -> f64 { (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt() }

fn korrelation(a: &[f32], b: &[f32]) -> f64 {
    let (mut ab, mut aa, mut bb) = (0.0f64, 0.0f64, 0.0f64);
    for (x, y) in a.iter().zip(b) {
        ab += *x as f64 * *y as f64;
        aa += (*x as f64).powi(2);
        bb += (*y as f64).powi(2);
    }
    ab / (aa * bb).sqrt()
}

#[test]
fn sieben_stimmen_breit_sind_dekorreliert() {
    let mut s = Schwarm::neu(SR, false, 3);
    let (l, r) = lauf(&mut s, 110.0, 7.0, 25.0, 1.0, 1.0, 96_000);
    let c = korrelation(&l, &r);
    assert!(c < 0.5, "L/R correlation {c}");
    assert!(rms(&l) > 0.1, "silent");
}

#[test]
fn breite_null_gibt_links_gleich_rechts() {
    let mut s = Schwarm::neu(SR, false, 3);
    let (l, r) = lauf(&mut s, 220.0, 7.0, 25.0, 0.0, 1.0, 20_000);
    assert!(l.iter().zip(&r).all(|(a, b)| a.to_bits() == b.to_bits()), "L != R at width 0");
    assert!(rms(&l) > 0.1);
}

fn spreizung(p: [f32; 7], n: usize) -> f32 {
    let (mn, mx) = p[..n].iter().fold((f32::MAX, f32::MIN), |(a, b), v| (a.min(*v), b.max(*v)));
    mx - mn
}

#[test]
fn retrig_gleicht_die_phasen_frei_nicht() {
    // retrig: all phases are 0 at the attack, whatever ran before
    let mut s = Schwarm::neu(SR, true, 9);
    for _ in 0..1000 { s.schritt(110.0, 0.0, 7.0, 25.0, 1.0, 1.0); }
    s.schritt(110.0, 1.0, 7.0, 25.0, 1.0, 1.0);
    let sp = spreizung(s.phasen(), 7);
    assert!(sp < 1e-3, "retrig: phase spread {sp}");
    // free: seeded once, then running on, a trigger changes nothing
    let mut f = Schwarm::neu(SR, false, 9);
    for _ in 0..1000 { f.schritt(110.0, 0.0, 7.0, 25.0, 1.0, 1.0); }
    f.schritt(110.0, 1.0, 7.0, 25.0, 1.0, 1.0);
    let sp = spreizung(f.phasen(), 7);
    assert!(sp > 0.05, "free: phase spread {sp}");
}

#[test]
fn freie_phasen_sind_je_saat_reproduzierbar() {
    let (mut a, mut b, mut c) = (Schwarm::neu(SR, false, 5), Schwarm::neu(SR, false, 5), Schwarm::neu(SR, false, 6));
    let x = lauf(&mut a, 330.0, 5.0, 10.0, 0.5, 1.0, 2000);
    let y = lauf(&mut b, 330.0, 5.0, 10.0, 0.5, 1.0, 2000);
    let z = lauf(&mut c, 330.0, 5.0, 10.0, 0.5, 1.0, 2000);
    assert_eq!(x, y, "same seed, same output");
    assert_ne!(x.0, z.0, "another seed, another output");
}

#[test]
fn eine_stimme_ist_eine_saege() {
    for retrig in [false, true] {
        let mut s = Schwarm::neu(SR, retrig, 42);
        let mut o = Osz::default();
        let hz = 440.0;
        for i in 0..4800 {
            let (l, r) = s.schritt(hz, if i == 0 { 1.0 } else { 0.0 }, 1.0, 30.0, 1.0, 1.0);
            let (ref_y, _) = o.saege(hz / SR, 0.0);
            assert!((l - ref_y).abs() <= 1e-6 && (r - ref_y).abs() <= 1e-6, "retrig {retrig} sample {i}: {l} {r} vs {ref_y}");
        }
    }
}

#[test]
fn pegel_null_und_keine_note_sind_still() {
    let mut s = Schwarm::neu(SR, false, 1);
    let (l, r) = lauf(&mut s, 220.0, 7.0, 25.0, 1.0, 0.0, 2000);
    assert!(l.iter().chain(&r).all(|v| *v == 0.0), "pegel 0 must be exactly silent");
    let (l, r) = lauf(&mut s, 0.0, 7.0, 25.0, 1.0, 1.0, 2000);
    assert!(l.iter().chain(&r).all(|v| *v == 0.0), "hz 0 (no note) must be exactly silent");
}

#[test]
fn pegel_von_sieben_stimmen_bleibt_innerhalb_eines_db() {
    let mut eins = Schwarm::neu(SR, false, 7);
    let (e, _) = lauf(&mut eins, 110.0, 1.0, 25.0, 1.0, 1.0, 192_000);
    for breite in [0.0, 0.5, 1.0] {
        for n in [2.0, 3.0, 5.0, 7.0] {
            let mut s = Schwarm::neu(SR, false, 7);
            let (l, r) = lauf(&mut s, 110.0, n, 25.0, breite, 1.0, 192_000);
            for (name, x) in [("L", &l), ("R", &r)] {
                let db = 20.0 * (rms(x) / rms(&e)).log10();
                assert!(db.abs() <= 1.0, "n {n} width {breite} {name}: {db:.2} dB against one voice");
            }
        }
    }
}

/// radix-2 FFT on (re, im)
fn fft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 { j ^= bit; bit >>= 1; }
        j |= bit;
        if i < j { re.swap(i, j); im.swap(i, j); }
    }
    let mut len = 2;
    while len <= n {
        let w = -2.0 * std::f64::consts::PI / len as f64;
        for s in (0..n).step_by(len) {
            for k in 0..len / 2 {
                let (c, sn) = ((w * k as f64).cos(), (w * k as f64).sin());
                let (a, b) = (s + k, s + k + len / 2);
                let (tr, ti) = (re[b] * c - im[b] * sn, re[b] * sn + im[b] * c);
                (re[b], im[b]) = (re[a] - tr, im[a] - ti);
                (re[a], im[a]) = (re[a] + tr, im[a] + ti);
            }
        }
        len <<= 1;
    }
}

/// Every line under 20 kHz that is not a harmonic of one of the seven voices (an alias, or leakage of the window) stays below -60 dBFS.
#[test]
fn alias_linie_von_sieben_stimmen_unter_minus_60_dbfs() {
    let (hz, versti, n) = (1000.0f32, 25.0f32, 1 << 16);
    let mut s = Schwarm::neu(SR, false, 11);
    let (l, _) = lauf(&mut s, hz, 7.0, versti, 1.0, 1.0, n + 4096);
    let x = &l[4096..];
    let fenster: Vec<f64> = (0..n)
        .map(|i| {
            let p = 2.0 * std::f64::consts::PI * i as f64 / n as f64;
            0.35875 - 0.48829 * p.cos() + 0.14128 * (2.0 * p).cos() - 0.01168 * (3.0 * p).cos()
        })
        .collect();
    let summe: f64 = fenster.iter().sum();
    let mut re: Vec<f64> = x.iter().zip(&fenster).map(|(a, w)| *a as f64 * w).collect();
    let mut im = vec![0.0; n];
    fft(&mut re, &mut im);
    let bin_hz = SR as f64 / n as f64;
    let mut ausnahme = vec![false; n / 2];
    for i in 0..7 {
        let pos = 2.0 * i as f64 / 6.0 - 1.0;
        let f = hz as f64 * 2f64.powf(versti as f64 * pos / 1200.0);
        let mut k = 1.0;
        while k * f < SR as f64 / 2.0 {
            let b = (k * f / bin_hz).round() as i64;
            for d in -8..=8 { if b + d >= 0 && ((b + d) as usize) < n / 2 { ausnahme[(b + d) as usize] = true; } }
            k += 1.0;
        }
    }
    let grenze = (20_000.0 / bin_hz) as usize;
    let mut schlimmster = (0.0f64, 0usize);
    for b in 1..grenze {
        if ausnahme[b] { continue; }
        let a = (re[b] * re[b] + im[b] * im[b]).sqrt() * 2.0 / summe;
        if a > schlimmster.0 { schlimmster = (a, b); }
    }
    let db = 20.0 * schlimmster.0.log10();
    assert!(db < -60.0, "worst non-harmonic line {db:.1} dBFS at {:.0} Hz", schlimmster.1 as f64 * bin_hz);
}

#[test]
fn zuruecksetzen_gleich_frisch() {
    let mut a = Schwarm::neu(SR, false, 5);
    lauf(&mut a, 200.0, 7.0, 20.0, 1.0, 1.0, 3333);
    a.zuruecksetzen();
    let mut b = Schwarm::neu(SR, false, 5);
    assert_eq!(lauf(&mut a, 200.0, 7.0, 20.0, 1.0, 1.0, 500), lauf(&mut b, 200.0, 7.0, 20.0, 1.0, 1.0, 500));
}

#[test]
fn unsinnige_werte_bleiben_endlich() {
    let mut s = Schwarm::neu(SR, true, 0);
    for v in [f32::NAN, f32::INFINITY, -5.0, 1e9, 0.0] {
        for _ in 0..50 {
            let (l, r) = s.schritt(v, v, v, v, v, v);
            assert!(l.is_finite() && r.is_finite(), "{v}");
        }
    }
}
