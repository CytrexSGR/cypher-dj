//! Sound test bench, reverb (report 2026-11-30 section 7.5): RT60 by Schroeder backward integration of the impulse response, T30 (EDC fit -5..-35 dB, x2) and
//! T20 (EDC fit -5..-25 dB, x3), per decay setting and per size (`groesse_ms`, frame `rahmen`), against the set decay `decay_s` (RT60 at 1 kHz).
//! The 1 kHz octave band of the wet impulse response is evaluated (a zero-phase smooth band mask, 2x zero padding), because `decay_s` is defined at 1 kHz;
//! a T30-vs-T20 deviation above 10 % is flagged (a non-exponential or bent decay). Neutral frequency factors (`tief_faktor` = `hoch_faktor` = 1) for the
//! matrix; the shipped block default (1.2 / 0.6) is measured in extra rows, also at 150 Hz and 8 kHz. Calibration of the measure: the existing `tests/hall.rs`.
//! Run: cargo test -p hall_dsp --test pruefstand_hall -- --nocapture
use hall_dsp::*;
use realfft::num_complex::Complex;
use realfft::RealFftPlanner;

const FS: f64 = 48_000.0;

fn zeile(check: &str, soll: &str, ist: &str, urteil: &str) { println!("PRUEFSTAND|hall|{check}|{soll}|{ist}|{urteil}"); }

fn grund() -> HallEinstellung {
    HallEinstellung { mix: 1.0, frueh: 0.0, lowcut_hz: 1.0, highcut_hz: 1e6, ..Default::default() }
}

fn ir(e: HallEinstellung, sek: f64) -> Vec<f32> {
    let n = (sek * FS) as usize;
    let mut h = Hall::neu(FS);
    h.setze(e);
    let mut l = vec![0.0f32; n];
    let mut r = vec![0.0f32; n];
    l[0] = 1.0;
    r[0] = 1.0;
    for (a, b) in l.chunks_mut(256).zip(r.chunks_mut(256)) {
        h.nur_nass(a, b);
    }
    l
}

/// Octave band around `fc` as a zero-phase filter with a smooth 6th-order Butterworth band-pass magnitude (-3 dB at fc/sqrt 2 and
/// fc*sqrt 2, as the IEC 61260 octave filters). A rectangular (brick-wall) FFT mask rings like a sinc, with a 1/t envelope: that tail,
/// 40 to 60 dB below the onset, flattened the EDC of short decays and of the narrow 150 Hz band and made T30 read 2 to 2.4x too long
/// while T20 and the broadband decay were right (verified: the broadband IR of the same settings decays straight to -160 dB).
fn oktavband(x: &[f32], fc: f64) -> Vec<f64> {
    let n = (2 * x.len()).next_power_of_two();
    let mut p = RealFftPlanner::<f64>::new();
    let (f, i) = (p.plan_fft_forward(n), p.plan_fft_inverse(n));
    let mut a: Vec<f64> = x.iter().map(|&v| v as f64).chain(std::iter::repeat(0.0)).take(n).collect();
    let mut s = f.make_output_vec();
    f.process(&mut a, &mut s).unwrap();
    for (k, v) in s.iter_mut().enumerate() {
        let fr = k as f64 * FS / n as f64;
        let u = if fr > 0.0 { (fr / fc - fc / fr) / 0.5f64.sqrt() } else { f64::INFINITY };
        *v = *v * (1.0 / (1.0 + u.powi(12)).sqrt());
    }
    let mut y = i.make_output_vec();
    i.process(&mut s, &mut y).unwrap();
    y.truncate(x.len());
    y.iter().map(|v| v / n as f64).collect()
}

/// RT60 from an EDC fit between `von` and `bis` dB (negative), scaled to 60 dB. NaN if the EDC does not reach `bis`.
fn rt(h: &[f64], von: f64, bis: f64) -> f64 {
    let mut edc = vec![0.0; h.len()];
    let mut s = 0.0;
    for i in (0..h.len()).rev() {
        s += h[i] * h[i];
        edc[i] = s;
    }
    let db: Vec<f64> = edc.iter().map(|&e| 10.0 * (e / edc[0]).log10()).collect();
    let (Some(a), Some(b)) = (db.iter().position(|&d| d <= von), db.iter().position(|&d| d <= bis)) else { return f64::NAN };
    let (mut sx, mut sy, mut sxx, mut sxy) = (0.0, 0.0, 0.0, 0.0);
    let n = (b - a) as f64;
    for i in a..b {
        let t = i as f64 / FS;
        sx += t;
        sy += db[i];
        sxx += t * t;
        sxy += t * db[i];
    }
    -60.0 / ((n * sxy - sx * sy) / (n * sxx - sx * sx))
}

/// T30: time from -5 to -35 dB, times 2 (60/30); T20: time from -5 to -25 dB, times 3 (60/20); both by a line fit of the EDC.
fn t30(h: &[f64]) -> f64 { rt(h, -5.0, -35.0) }
fn t20(h: &[f64]) -> f64 { rt(h, -5.0, -25.0) }

fn messe(e: HallEinstellung, band: Option<f64>) -> (f64, f64) {
    let h = ir(e, e.decay_s * 1.8 + 1.5);
    let x: Vec<f64> = match band { Some(fc) => oktavband(&h, fc), None => h.iter().map(|&v| v as f64).collect() };
    (t30(&x), t20(&x))
}

/// Matrix over frame and size for the given decays; returns the rows outside +-10 % of the set decay.
fn matrix(decays: &[f64]) -> Vec<String> {
    let mut schlecht = Vec::new();
    for rahmen in [1usize, 2, 3] {
        for groesse in [20.0f64, 60.0, 150.0] {
            for &decay in decays {
                let e = HallEinstellung { decay_s: decay, groesse_ms: groesse, tief_faktor: 1.0, hoch_faktor: 1.0, rahmen, ..grund() };
                let (a30, a20) = messe(e, Some(1000.0));
                let abw30 = a30 / decay - 1.0;
                let abw = (a20 / a30 - 1.0).abs();
                let ok = abw30.abs() <= 0.10;
                if !ok { schlecht.push(format!("decay {decay} size {groesse} frame {}: T30 {a30:.2}", RAHMEN[rahmen])); }
                let flag = if abw > 0.10 { " [T30/T20 deviation > 10 %]" } else { "" };
                zeile(&format!("RT60 1 kHz band, decay {decay} s, size {groesse} ms, frame {}", RAHMEN[rahmen]), &format!("{decay:.2} s (+-10 %)"),
                    &format!("T30 {a30:.2} s ({:+.1} %), T20 {a20:.2} s ({:+.1} % vs T30){flag}", abw30 * 100.0, (a20 / a30 - 1.0) * 100.0), if ok { "PASS" } else { "FAIL" });
            }
        }
    }
    schlecht
}

#[test]
fn rt60_lange_nachhallzeiten() {
    let s = matrix(&[2.0, 4.0, 8.0]);
    assert!(s.is_empty(), "T30 outside +-10 % of the set decay: {s:?}");
}

#[test]
fn rt60_kurze_nachhallzeiten() {
    let s = matrix(&[0.5, 1.0]);
    assert!(s.is_empty(), "T30 outside +-10 % of the set decay: {s:?}");
}

fn blockvorgabe() -> HallEinstellung {
    // the shipped block default of the graph (decay 2 s at 1 kHz, 1.2x at 150 Hz, 0.6x at 8 kHz, size 60 ms, frame 2)
    HallEinstellung { decay_s: 2.0, groesse_ms: 60.0, pre_ms: 10.0, frueh: 0.0, tief_faktor: 1.2, hoch_faktor: 0.6, rahmen: 2, mix: 1.0, lowcut_hz: 1.0, highcut_hz: 1e6, ..Default::default() }
}

fn band_zeile(fc: f64, faktor: f64) -> bool {
    let soll = 2.0 * faktor;
    let (a30, a20) = messe(blockvorgabe(), Some(fc));
    let abw = a30 / soll - 1.0;
    let ok = abw.abs() <= 0.15;
    let flag = if (a20 / a30 - 1.0).abs() > 0.10 { " [T30/T20 deviation > 10 %]" } else { "" };
    zeile(&format!("RT60 block default, band {fc} Hz"), &format!("{soll:.2} s (decay x {faktor}, +-15 %)"), &format!("T30 {a30:.2} s ({:+.1} %), T20 {a20:.2} s ({:+.1} % vs T30){flag}", abw * 100.0, (a20 / a30 - 1.0) * 100.0), if ok { "PASS" } else { "FAIL" });
    ok
}

#[test]
fn rt60_blockvorgabe_mitten_und_hoehen() {
    let (m, h) = (band_zeile(1000.0, 1.0), band_zeile(8000.0, 0.6));
    let (a30, a20) = messe(blockvorgabe(), None);
    zeile("RT60 block default, broadband", "own design (frequency-dependent decay)", &format!("T30 {a30:.2} s, T20 {a20:.2} s"), "OWN");
    assert!(m && h);
}

#[test]
fn rt60_blockvorgabe_tiefen() {
    assert!(band_zeile(150.0, 1.2));
}
