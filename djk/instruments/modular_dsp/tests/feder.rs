//! Block tests of the `feder` node (src/feder.rs): dispersion of the impulse response, echo spacing from `spannung`, RT60 from `decay`,
//! bounded output on full-scale noise, the bit-exact pass at `mix 0`, a reset, and the unchanged `fx-federhall` render. 48 kHz.
use baukasten_dsp::feder::FederTank;

mod render_hilfe;

const SR: f32 = 48_000.0;

fn neu() -> FederTank { FederTank::neu(SR, 150.0, 0.6) }

/// Impulse response of the left side: one spring (`federn` 1), `n` samples, mix 1
fn impuls(f: &mut FederTank, n: usize, decay: f32, spannung: f32) -> Vec<f32> {
    (0..n).map(|i| { let x = if i == 0 { 1.0 } else { 0.0 }; f.prozess(x, x, 1.0, decay, spannung, 1.0, 5000.0).0 - x }).collect()
}

/// Second order band-pass (RBJ, constant 0 dB peak) around `f0` with the given Q, applied twice for a steeper skirt
fn band(x: &[f32], f0: f64, q: f64) -> Vec<f32> {
    let w = 2.0 * std::f64::consts::PI * f0 / SR as f64;
    let al = w.sin() / (2.0 * q);
    let (b0, b2, a0, a1, a2) = (al, -al, 1.0 + al, -2.0 * w.cos(), 1.0 - al);
    let mut y = x.iter().map(|v| *v as f64).collect::<Vec<_>>();
    for _ in 0..2 {
        let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
        for v in y.iter_mut() {
            let o = (b0 * *v + b2 * x2 - a1 * y1 - a2 * y2) / a0;
            x2 = x1; x1 = *v; y2 = y1; y1 = o; *v = o;
        }
    }
    y.iter().map(|v| *v as f32).collect()
}

/// Smoothed envelope (rectified, 0.4 ms moving average)
fn huellkurve(x: &[f32]) -> Vec<f32> {
    let m = 20;
    (0..x.len()).map(|i| { let a = i.saturating_sub(m); x[a..(i + m).min(x.len())].iter().map(|v| v.abs()).sum::<f32>() / (2 * m) as f32 }).collect()
}

/// Local maxima of an envelope above `schwelle` times its global peak, at least `abstand` samples apart (the larger one wins)
fn gipfel(e: &[f32], schwelle: f32, abstand: usize) -> Vec<usize> {
    let top = e.iter().cloned().fold(0.0, f32::max);
    let mut out: Vec<usize> = Vec::new();
    for i in 1..e.len() - 1 {
        if e[i] >= e[i - 1] && e[i] > e[i + 1] && e[i] > schwelle * top {
            match out.last() {
                Some(&j) if i - j < abstand => if e[i] > e[j] { *out.last_mut().unwrap() = i },
                _ => out.push(i),
            }
        }
    }
    out
}

#[test]
fn dispersion_das_tiefe_band_kommt_spaeter_in_jedem_echo() {
    let mut f = neu();
    let y = impuls(&mut f, 48_000, 3.0, 0.5);
    let (tief, hoch) = (huellkurve(&band(&y, 500.0, 4.0)), huellkurve(&band(&y, 3000.0, 4.0)));
    // echo k lies around k * 45 ms; compare the envelope peak of each band inside that window
    for k in 1..=5usize {
        let (von, bis) = ((k * 2160).saturating_sub(1200), k * 2160 + 1200 + k * 500);
        let spitze = |e: &[f32]| von + e[von..bis].iter().enumerate().fold((0, 0.0), |m, (i, v)| if *v > m.1 { (i, *v) } else { m }).0;
        let (a, b) = (spitze(&tief), spitze(&hoch));
        let ms = (a as f64 - b as f64) / 48.0;
        println!("MESS dispersion echo {k}: 500 Hz peak {a}, 3 kHz peak {b}, difference {ms:.2} ms");
        assert!(ms > 2.0, "echo {k}: the 500 Hz band arrives only {ms:.2} ms after the 3 kHz band");
    }
}

#[test]
fn echoabstand_folgt_der_spannung() {
    for (s, soll) in [(0.0f32, 25.0f64), (1.0, 65.0)] {
        let mut f = neu();
        let y = impuls(&mut f, 24_000, 3.0, s);
        let e = huellkurve(&band(&y, 1500.0, 6.0));
        let g = gipfel(&e, 0.3, 600);
        assert!(g.len() >= 4, "spannung {s}: only {} echoes", g.len());
        let abstand = (g[3] - g[1]) as f64 / 2.0 / 48.0;
        println!("MESS spacing spannung {s}: {abstand:.2} ms (expected {soll})");
        assert!((abstand - soll).abs() < 1.0, "spannung {s}: spacing {abstand:.2} ms, expected {soll}");
    }
}

#[test]
fn nachhall_zeit_folgt_decay() {
    let mut f = neu();
    let y = impuls(&mut f, 48_000 * 6, 2.0, 0.5);
    let b = band(&y, 1500.0, 1.5);
    // Schroeder backward integration of the band: -5 dB to -25 dB slope, extrapolated to 60 dB
    let mut rest = vec![0.0f64; b.len()];
    let mut s = 0.0;
    for i in (0..b.len()).rev() { s += (b[i] as f64).powi(2); rest[i] = s; }
    let db = |i: usize| 10.0 * (rest[i] / rest[0]).log10();
    let t = |pegel: f64| rest.iter().enumerate().position(|(i, _)| db(i) < pegel).unwrap() as f64 / SR as f64;
    let rt60 = (t(-25.0) - t(-5.0)) * 3.0;
    println!("MESS RT60 at decay 2 s: {rt60:.2} s");
    assert!((rt60 - 2.0).abs() < 0.5, "RT60 {rt60:.2} s against decay 2 s");
}

#[test]
fn volle_aussteuerung_bleibt_unter_vier() {
    let mut s: u32 = 0x9e37_79b9;
    for (federn, decay) in [(3.0f32, 10.0f32), (1.0, 0.2), (2.0, 5.0)] {
        let mut f = neu();
        let mut m = 0.0f32;
        for _ in 0..96_000 {
            s ^= s << 13; s ^= s >> 17; s ^= s << 5;
            let x = (s as f32 / u32::MAX as f32) * 2.0 - 1.0;
            let (l, r) = f.prozess(x, -x, federn, decay, 0.5, 1.0, 5000.0);
            assert!(l.is_finite() && r.is_finite());
            m = m.max(l.abs()).max(r.abs());
        }
        println!("MESS full-scale noise, {federn} springs, decay {decay}: peak {m:.3}");
        assert!(m < 4.0, "peak {m} with {federn} springs at decay {decay}");
    }
}

#[test]
fn mix_null_gibt_den_eingang_bitgenau() {
    let mut f = neu();
    for i in 0..20_000 {
        let x = (i as f32 * 0.37 + 0.1).sin() * 0.8 + 0.01;
        let (l, r) = f.prozess(x, -x * 0.5, 3.0, 4.0, 0.3, 0.0, 3000.0);
        assert_eq!((l.to_bits(), r.to_bits()), (x.to_bits(), (-x * 0.5).to_bits()), "sample {i}");
    }
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let lauf = |f: &mut FederTank| (0..30_000).map(|i| {
        let x = (i as f32 * 0.05).sin() * 0.6;
        f.prozess(x, x, 3.0, 1.0, 0.2 + 0.0001 * (i % 4000) as f32, 0.7, 4000.0)
    }).collect::<Vec<_>>();
    let mut a = neu();
    let soll = lauf(&mut a);
    let mut b = neu();
    lauf(&mut b);
    b.zuruecksetzen();
    let ist = lauf(&mut b);
    assert!(soll.iter().zip(&ist).all(|(s, i)| s.0.to_bits() == i.0.to_bits() && s.1.to_bits() == i.1.to_bits()), "a reset differs from a fresh load");
}

/// `demos/fx-federhall.json` (the IR emulation) is not touched by this strand; its fingerprint is rendered here from the file at the start
/// setting, so a change of the graph or of anything it uses shows without a second build.
#[test]
fn federhall_bleibt_wie_er_war() {
    render_hilfe::pin_pruefen("fx-federhall", include_str!("../demos/fx-federhall.json"), &[(None, 0x75a92cb56c6aaae3)]);
}
