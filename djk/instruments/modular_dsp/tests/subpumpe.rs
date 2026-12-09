//! `subpumpe`: sub oscillator as a diode pump (spec 6.1 row 7).
//!   7a. `doppel` 0: a square of 100 Hz gives 50.00 Hz (+-1 cent).
//!   7b. `doppel` 1: 30 Hz (below the threshold [D15]) gives 30.00 Hz, 100 Hz gives 50.00 Hz.
//!   7c. hysteresis: a sweep 36 -> 44 -> 36 Hz switches once each way (at about 42 Hz up, at about 38 Hz down); an input that wanders
//!       between 39 and 41 Hz never switches.
//!   7d. level and low-pass: the -3 dB point of the output filter rises with `pegel` from 60 Hz to 400 Hz, exponentially [D11] (+-10 %).
//!   7e. a band-limited input (from `puls`) is accepted; a stopped input goes silent; bad input never gives NaN or a panic.
//! Run: cargo test -p baukasten_dsp --test subpumpe -- --nocapture
use baukasten_dsp::subpumpe::{tiefpass_hz, SubPumpe, SCHWELLE_DT, TIEFPASS_HOCH, TIEFPASS_NIEDRIG};
use baukasten_dsp::uebersetze;

const SR: f32 = 48_000.0;

/// A square wave source of changing frequency: +1 for the first half of the phase, -1 for the second.
struct Quelle {
    phase: f64,
    zyklus: u64,
}

impl Quelle {
    fn neu() -> Self {
        Quelle { phase: 0.0, zyklus: 0 }
    }

    fn weiter(&mut self, hz: f64) -> f32 {
        let v = if self.phase < 0.5 { 1.0 } else { -1.0 };
        self.phase += hz / SR as f64;
        if self.phase >= 1.0 {
            self.phase -= 1.0;
            self.zyklus += 1;
        }
        v
    }
}

/// Runs `n` samples of a square whose frequency is `f(t, cycle)` through a fresh `SubPumpe`; returns (input, output).
fn lauf(doppel: bool, pegel: f32, n: usize, f: impl Fn(f64, u64) -> f64) -> (Vec<f32>, Vec<f32>) {
    let (mut q, mut s) = (Quelle::neu(), SubPumpe::neu(SR, doppel));
    let (mut x, mut y) = (Vec::with_capacity(n), Vec::with_capacity(n));
    for i in 0..n {
        let v = q.weiter(f(i as f64 / SR as f64, q.zyklus));
        x.push(v);
        y.push(s.schritt(v, pegel));
    }
    (x, y)
}

/// Frequency of the rising zero crossings of `y` (linear interpolation, first to last crossing).
fn frequenz(y: &[f32]) -> f64 {
    let mut z = Vec::new();
    for i in 1..y.len() {
        if y[i - 1] < 0.0 && y[i] >= 0.0 {
            z.push(i as f64 - 1.0 + (-y[i - 1] / (y[i] - y[i - 1])) as f64);
        }
    }
    assert!(z.len() > 3, "too few crossings: {}", z.len());
    (z.len() - 1) as f64 * SR as f64 / (z[z.len() - 1] - z[0])
}

fn cent(ist: f64, soll: f64) -> f64 {
    1200.0 * (ist / soll).log2()
}

fn ausgangsfrequenz(doppel: bool, hz_ein: f64) -> f64 {
    let (_, y) = lauf(doppel, 1.0, 3 * SR as usize, |_, _| hz_ein);
    frequenz(&y[SR as usize..])
}

#[test]
fn halbteiler_gibt_die_oktave_tiefer_ohne_doppel() {
    for hz in [100.0, 110.0, 30.0, 61.7] {
        let c = cent(ausgangsfrequenz(false, hz), hz / 2.0);
        assert!(c.abs() < 1.0, "doppel 0, {hz} Hz in: {c:.3} cent off the octave below");
    }
}

#[test]
fn doppel_folgt_unter_der_schwelle_dem_hauptoszillator() {
    assert_eq!(SCHWELLE_DT, 40.0, "[D15]: the threshold is 40 Hz");
    let tief = cent(ausgangsfrequenz(true, 30.0), 30.0);
    assert!(tief.abs() < 1.0, "doppel 1, 30 Hz in: {tief:.3} cent off 30 Hz");
    let hoch = cent(ausgangsfrequenz(true, 100.0), 50.0);
    assert!(hoch.abs() < 1.0, "doppel 1, 100 Hz in: {hoch:.3} cent off 50 Hz");
}

/// Per rising edge of the input: (time of the edge, input frequency over the following period, output zero crossings in the window that
/// starts a quarter period after the edge). Two crossings = the edge fired twice (double mode), one = divider.
fn fenster(x: &[f32], y: &[f32]) -> Vec<(f64, f64, usize)> {
    let kanten: Vec<usize> = (0..x.len()).filter(|&i| x[i] > 0.0 && (i == 0 || x[i - 1] < 0.0)).collect();
    kanten
        .windows(2)
        .filter_map(|w| {
            let t = w[1] - w[0];
            let (a, b) = (w[0] + t / 4, (w[1] + t / 4).min(y.len() - 1));
            if b <= a {
                return None;
            }
            let n = (a + 1..=b).filter(|&i| (y[i - 1] < 0.0) != (y[i] < 0.0)).count();
            Some((w[0] as f64 / SR as f64, SR as f64 / t as f64, n))
        })
        .collect()
}

/// Number of changes in the sequence of window counts.
fn wechsel(w: &[(f64, f64, usize)]) -> usize {
    w.windows(2).filter(|p| p[0].2 != p[1].2).count()
}

#[test]
fn hysterese_schaltet_je_richtung_einmal_bei_42_und_38_hz() {
    // 1 s at 36 Hz, 4 s up to 44 Hz, 0.5 s at 44 Hz, 4 s down to 36 Hz
    let f = |t: f64, _: u64| match t {
        t if t < 1.0 => 36.0,
        t if t < 5.0 => 36.0 + 2.0 * (t - 1.0),
        t if t < 5.5 => 44.0,
        t if t < 9.5 => 44.0 - 2.0 * (t - 5.5),
        _ => 36.0,
    };
    let (x, y) = lauf(true, 1.0, 10 * SR as usize, f);
    let w = fenster(&x, &y);
    let (auf, ab): (Vec<_>, Vec<_>) = w.iter().copied().partition(|v| v.0 < 5.2);
    let auf: Vec<_> = auf.into_iter().filter(|v| v.0 >= 0.5).collect();
    let ab: Vec<_> = ab.into_iter().filter(|v| v.0 >= 5.4 && v.0 < 9.5).collect();
    assert!(auf.iter().chain(ab.iter()).all(|v| v.2 == 1 || v.2 == 2), "a window with another count than 1 or 2: {w:?}");
    assert_eq!((auf[0].2, auf[auf.len() - 1].2), (2, 1), "up sweep: double mode at the start, divider at the end");
    assert_eq!(wechsel(&auf), 1, "up sweep must switch exactly once");
    let f_auf = auf.iter().find(|v| v.2 == 1).unwrap().1;
    assert!((41.3..=42.7).contains(&f_auf), "up sweep switched at {f_auf:.2} Hz");
    assert_eq!((ab[0].2, ab[ab.len() - 1].2), (1, 2), "down sweep: divider at the start, double mode at the end");
    assert_eq!(wechsel(&ab), 1, "down sweep must switch exactly once");
    let f_ab = ab.iter().find(|v| v.2 == 2).unwrap().1;
    assert!((37.3..=38.7).contains(&f_ab), "down sweep switched at {f_ab:.2} Hz");
    println!("switch points: up {f_auf:.2} Hz, down {f_ab:.2} Hz");
}

#[test]
fn zwischen_39_und_41_hz_schaltet_nichts() {
    // the input alternates 39 / 41 Hz from period to period, after a start in each of the two modes
    for (vorlauf_hz, erwartet) in [(30.0, 2usize), (100.0, 1usize)] {
        let f = move |t: f64, z: u64| if t < 1.0 { vorlauf_hz } else if z % 2 == 0 { 39.0 } else { 41.0 };
        let (x, y) = lauf(true, 1.0, 4 * SR as usize, f);
        let w: Vec<_> = fenster(&x, &y).into_iter().filter(|v| v.0 >= 0.9).collect();
        assert!(w.iter().all(|v| v.2 == erwartet), "start {vorlauf_hz} Hz: the mode toggled around 40 Hz: {:?}", &w[..w.len().min(12)]);
    }
}

/// -3 dB point of the output filter at `pegel`: gain of the fundamental of the divided square (4/pi per unit level) over a frequency grid.
fn eckfrequenz_messen(pegel: f32) -> f64 {
    let soll = tiefpass_hz(pegel) as f64;
    let mut punkte: Vec<(f64, f64)> = Vec::new();
    for k in -6..=6 {
        let f_aus = (soll * 2f64.powf(k as f64 / 3.0)).min(2400.0);
        let m = (SR as f64 / (4.0 * f_aus)).round().max(1.0) as usize; // input half period in samples, an integer
        let periode = 4 * m; // output period in samples
        let (n_perioden, vorlauf) = ((SR as usize / periode).max(6), 3);
        let hz_ein = SR as f64 / (2 * m) as f64;
        let (_, y) = lauf(false, pegel, (n_perioden + vorlauf) * periode, |_, _| hz_ein);
        let y = &y[vorlauf * periode..];
        let w = 2.0 * std::f64::consts::PI / periode as f64;
        let (re, im) = y.iter().enumerate().fold((0.0f64, 0.0f64), |(a, b), (i, v)| {
            (a + *v as f64 * (w * i as f64).cos(), b + *v as f64 * (w * i as f64).sin())
        });
        let amp = 2.0 * (re * re + im * im).sqrt() / y.len() as f64;
        punkte.push((SR as f64 / periode as f64, amp / (pegel as f64 * 4.0 / std::f64::consts::PI)));
    }
    punkte.dedup_by(|a, b| a.0 == b.0);
    let i = punkte.iter().position(|p| p.1 < std::f64::consts::FRAC_1_SQRT_2).expect("the gain never falls to -3 dB on the grid");
    assert!(i > 0, "pegel {pegel}: already below -3 dB at the lowest grid point {:?}", punkte[0]);
    let ((f0, g0), (f1, g1)) = (punkte[i - 1], punkte[i]);
    let (d0, d1, d) = (20.0 * g0.log10(), 20.0 * g1.log10(), -3.0103);
    (f0.ln() + (f1.ln() - f0.ln()) * (d - d0) / (d1 - d0)).exp()
}

#[test]
fn tiefpass_waechst_mit_dem_pegel_exponentiell_von_60_auf_400_hz() {
    assert_eq!((tiefpass_hz(0.0), tiefpass_hz(1.0)), (TIEFPASS_NIEDRIG, TIEFPASS_HOCH));
    assert_eq!((TIEFPASS_NIEDRIG, TIEFPASS_HOCH), (60.0, 400.0), "[D11]");
    // exponential: the middle is the geometric mean
    assert!((tiefpass_hz(0.5) as f64 / (60.0f64 * 400.0).sqrt() - 1.0).abs() < 1e-4);
    // pegel 0 is silent, so the corner is measured from 0.1 up
    for p in [0.1f32, 0.3, 0.5, 0.8, 1.0] {
        let (ist, soll) = (eckfrequenz_messen(p), 60.0 * (400.0f64 / 60.0).powf(p as f64));
        println!("pegel {p}: -3 dB at {ist:.1} Hz, table {soll:.1} Hz");
        assert!((ist / soll - 1.0).abs() < 0.10, "pegel {p}: measured {ist:.1} Hz against {soll:.1} Hz");
    }
}

#[test]
fn pegel_null_ist_stumm_und_der_pegel_skaliert_linear() {
    let (_, y0) = lauf(false, 0.0, 9600, |_, _| 100.0);
    assert!(y0.iter().all(|v| *v == 0.0), "pegel 0 must be exactly silent");
    let spitze = |p: f32| lauf(false, p, 48_000, |_, _| 61.0).1[24_000..].iter().fold(0.0f32, |m, v| m.max(v.abs()));
    let (a, b) = (spitze(0.25), spitze(1.0));
    // the filter corner moves with the level, so only the order and a rough proportion are fixed: quarter level, well below half
    assert!(a < 0.5 * b && a > 0.0, "{a} against {b}");
}

#[test]
fn band_begrenzter_eingang_aus_puls_wird_geteilt() {
    let g = r#"{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"puls"},
        {"id":"u","art":"subpumpe","pegel":1,"doppel":0},{"id":"o","art":"ausgang"}],
        "kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"u.x"},{"von":"u.aus","nach":"o.x"}]}"#;
    for (note, hz) in [(45u8, 110.0f64), (52, 164.813_778_456_434_55), (33, 55.0)] {
        let mut p = uebersetze(g, SR).expect("graph");
        p.note_an(note, 0.8);
        let y: Vec<f32> = (0..3 * SR as usize).map(|_| p.sample_stereo().0).collect();
        let c = cent(frequenz(&y[SR as usize..]), hz / 2.0);
        assert!(c.abs() < 1.0, "note {note}: {c:.3} cent off the octave below {hz} Hz");
    }
}

#[test]
fn stehender_eingang_wird_still_statt_gleichspannung_zu_halten() {
    let n = SR as usize;
    let mut q = Quelle::neu();
    let mut s = SubPumpe::neu(SR, false);
    let laut = (0..n / 2).map(|_| s.schritt(q.weiter(100.0), 1.0)).fold(0.0f32, |m, v| m.max(v.abs()));
    assert!(laut > 0.5, "the sub must sound while the input runs: {laut}");
    let rest = (0..2 * n).map(|_| s.schritt(0.0, 1.0)).last().unwrap();
    assert!(rest.abs() < 1e-4, "a stopped input must not hold a DC level: {rest}");
    // and it starts again
    let neu = (0..n / 2).map(|_| s.schritt(q.weiter(100.0), 1.0)).fold(0.0f32, |m, v| m.max(v.abs()));
    assert!(neu > 0.5, "the sub must restart with the input: {neu}");
}

#[test]
fn ungueltige_eingaenge_geben_nie_nan_und_nie_panik() {
    for doppel in [false, true] {
        let mut s = SubPumpe::neu(SR, doppel);
        let faelle = [
            (f32::NAN, 0.5),
            (1.0, f32::NAN),
            (f32::INFINITY, 1.0),
            (f32::NEG_INFINITY, 1.0),
            (1.0, -3.0),
            (-1.0, 7.0),
            (1e30, 1e30),
        ];
        for (x, g) in faelle {
            for _ in 0..100 {
                let y = s.schritt(x, g);
                assert!(y.is_finite() && y.abs() <= 1.0 + 1e-6, "{y} for {x} {g}");
            }
        }
    }
}

#[test]
fn zuruecksetzen_loescht_zustand() {
    let mut q = Quelle::neu();
    let mut s = SubPumpe::neu(SR, true);
    for _ in 0..10_000 {
        s.schritt(q.weiter(30.0), 1.0);
    }
    s.zuruecksetzen();
    assert_eq!(s.schritt(0.0, 1.0), 0.0, "after a reset the output is silent until the next edge");
    // the reset also forgets the measured frequency: a 100 Hz input is divided at once, not doubled
    let mut q = Quelle::neu();
    let y: Vec<f32> = (0..96_000).map(|_| s.schritt(q.weiter(100.0), 1.0)).collect();
    let c = cent(frequenz(&y[48_000..]), 50.0);
    assert!(c.abs() < 1.0, "{c:.3} cent");
}
