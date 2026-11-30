//! Sound test bench, baukasten wavefolder `falter` (own design, no analytic target in the report): THD of a 375 Hz sine (48 kHz, 128 samples per period,
//! 2^16 samples coherent) of peak 0.5 through the fold at several drive settings, form 0 (triangle) and form 1 (sine), oversampled mode.
//! Recorded only, nothing is asserted except that the output stays inside +-1.
//! Run: cargo test -p baukasten_dsp --test pruefstand_falter -- --nocapture
use baukasten_dsp::falter::Falter;
use std::f64::consts::PI;

const PERIODE: usize = 128;
const N: usize = 65_536;

fn thd(x: &[f64]) -> f64 {
    let h = |k: usize| -> f64 {
        let (mut re, mut im) = (0.0, 0.0);
        for (n, v) in x.iter().enumerate() {
            let ph = 2.0 * PI * ((k * n) % PERIODE) as f64 / PERIODE as f64;
            re += v * ph.cos();
            im -= v * ph.sin();
        }
        (re * re + im * im).sqrt()
    };
    let g = h(1);
    (2..40).map(|k| h(k).powi(2)).sum::<f64>().sqrt() / g * 100.0
}

#[test]
fn falter_thd_eigenentwurf() {
    for form in [0.0f32, 1.0] {
        let mut zeilen = Vec::new();
        let mut maxabs = 0.0f64;
        for antrieb_db in [0.0f32, 6.0, 12.0, 20.0, 30.0] {
            let mut f = Falter::default();
            let y: Vec<f64> = (0..N + 4096).map(|n| {
                let x = (0.5 * (2.0 * PI * (n % PERIODE) as f64 / PERIODE as f64).sin()) as f32;
                f.prozess(x, antrieb_db, 0.0, form, true) as f64
            }).collect();
            maxabs = y.iter().fold(maxabs, |m, v| m.max(v.abs()));
            zeilen.push(format!("{antrieb_db:.0} dB: {:.2} %", thd(&y[4096..])));
        }
        println!("PRUEFSTAND|falter|THD fold form {form}, input peak 0.5|own design, no report target|{} (peak out {maxabs:.3})|OWN", zeilen.join(", "));
        assert!(maxabs < 1.05, "falter output exceeds the fold range: {maxabs}");
    }
}
