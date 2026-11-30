//! Sound test bench, chorus (report 2026-11-30 section 6, Juno-60 rows). Targets of the original: BBD clock down to about 26 kHz at
//! maximum modulation (Holters/Parker 2018), input and output filter of 6th order each (1st-order high-pass + 5th-order low-pass),
//! Juno-106 chorus rates an open gap [L]. `chorus.rs` is a chorus in the character of the Juno-60 with an ideal fractional delay line
//! at the base rate (no bucket brigade, no clock, no aliasing) and a 2nd-order 9 kHz low-pass per tap, so the original numbers are
//! recorded next to the measured ones (verdict OWN, nothing asserted against the original). What is asserted: the delay range and the
//! rate per mode equal the values the block documents (`MODI`), measured from the impulse response of the wet path.
//! Run: cargo test -p baukasten_dsp --test pruefstand_chorus -- --nocapture
mod pruefstand_common;
use baukasten_dsp::chorus::{Chorus, MODI};
use baukasten_dsp::svf::Stufe;
use pruefstand_common::*;

const SR: f32 = 48_000.0;

/// Wet level (RMS of l - x over RMS of x, mix 1) for a sine of `f` Hz, left tap A, right tap B.
fn nass_pegel(modus: u8, f: f64) -> (f64, f64) {
    let mut c = Chorus::neu(modus, SR);
    let w = 2.0 * std::f64::consts::PI * f / SR as f64;
    let (mut ein, mut a, mut b) = (0.0f64, 0.0f64, 0.0f64);
    let n = SR as usize; // 1 s
    for i in 0..2 * n {
        let x = (0.5 * (w * i as f64).sin()) as f32;
        let (l, r) = c.prozess(x, 1.0);
        if i >= n {
            ein += (x as f64).powi(2);
            a += ((l - x) as f64).powi(2);
            b += ((r - x) as f64).powi(2);
        }
    }
    ((a / ein).sqrt(), (b / ein).sqrt())
}

/// Delay of both taps in ms at sample `t0`: an impulse at `t0` (mix 1), centroid of the wet response minus the centroid of the
/// 9 kHz low-pass alone (the cubic Lagrange read keeps the first moment, so the centroid is the delay plus the group delay).
fn verzoegerung_bei(modus: u8, t0: usize, gd: f64) -> (f64, f64) {
    let mut c = Chorus::neu(modus, SR);
    let (mut a, mut b) = (Vec::new(), Vec::new());
    let bis = t0 + 600;
    for i in 0..bis {
        let x = if i == t0 { 1.0 } else { 0.0 };
        let (l, r) = c.prozess(x, 1.0);
        if i >= t0 {
            a.push((l - x) as f64);
            b.push((r - x) as f64);
        }
    }
    let zentrum = |v: &[f64]| {
        let kmax = v.iter().enumerate().fold(0, |m, (i, x)| if x.abs() > v[m].abs() { i } else { m });
        let (lo, hi) = (kmax.saturating_sub(16), (kmax + 17).min(v.len()));
        let (mut s, mut sk) = (0.0, 0.0);
        for k in lo..hi { s += v[k]; sk += v[k] * k as f64; }
        sk / s - gd
    };
    (zentrum(&a) / SR as f64 * 1000.0, zentrum(&b) / SR as f64 * 1000.0)
}

/// Group delay (first moment, samples) of the tap low-pass alone: 2nd-order Butterworth at 9 kHz.
fn tiefpass_laufzeit() -> f64 {
    let g = (std::f64::consts::PI * 9_000.0 / SR as f64).tan();
    let mut s = Stufe::default();
    let (mut sum, mut sk) = (0.0, 0.0);
    for i in 0..400 {
        let y = s.prozess(if i == 0 { 1.0 } else { 0.0 }, g, std::f64::consts::SQRT_2).0;
        sum += y;
        sk += y * i as f64;
    }
    sk / sum
}

#[test]
fn chorus_gegen_juno_60() {
    // 1. wet-path frequency response (modulation does not change the level of a tap)
    let f_liste = [20.0, 50.0, 100.0, 200.0, 500.0, 1_000.0, 3_000.0, 6_000.0, 9_000.0, 12_000.0, 16_000.0, 20_000.0];
    let mut zeilen = Vec::new();
    let mut pegel = Vec::new();
    for &f in &f_liste {
        let (a, b) = nass_pegel(1, f);
        zeilen.push(format!("{f:.0} Hz: {:+.2} dB", db((a + b) / 2.0)));
        pegel.push((f, (a + b) / 2.0));
    }
    println!("# chorus wet tap level re input (mode 1): {}", zeilen.join(", "));
    let tief = pegel[0].1; // 20 Hz
    let hp = db(tief);
    zeile("chorus", "wet path high-pass (1st order of the Juno filters)", "1st-order HP in front of the 5th-order LP", &format!("none: level at 20 Hz {hp:+.2} dB (flat down to the lowest frequency tested)"), "OWN");
    let p9 = db(pegel[8].1);
    let (p12, p16, p20) = (db(pegel[9].1), db(pegel[10].1), db(pegel[11].1));
    zeile("chorus", "wet path low-pass order and corner", "Juno-60: 5th-order LP + 1st-order HP, 6th order in total, per side (in and out)",
          &format!("2nd order (Butterworth 9 kHz, one per tap); 9 kHz {p9:+.1} dB, 12 kHz {p12:+.1} dB, 16 kHz {p16:+.1} dB, 20 kHz {p20:+.1} dB"), "OWN");
    // 2. delay range and rate per mode, from the impulse response of the wet path
    let gd = tiefpass_laufzeit();
    let mut ok = true;
    for (modus, (rate, lo, hi)) in MODI.iter().enumerate() {
        let modus = modus as u8 + 1;
        let periode = (SR as f64 / rate).round() as usize;
        let schritte = 80usize;
        let t0s: Vec<usize> = (0..=2 * schritte).map(|i| 2_000 + i * periode / schritte).collect();
        let d: Vec<(f64, f64)> = t0s.iter().map(|&t| verzoegerung_bei(modus, t, gd)).collect();
        let kl = d.iter().fold(f64::MAX, |m, v| m.min(v.0).min(v.1));
        let gr = d.iter().fold(f64::MIN, |m, v| m.max(v.0).max(v.1));
        // rate: rising crossings of the middle of tap A
        let mitte = (lo + hi) / 2.0;
        let mut kreuz = Vec::new();
        for i in 1..d.len() {
            if d[i - 1].0 < mitte && d[i].0 >= mitte {
                let fr = (mitte - d[i - 1].0) / (d[i].0 - d[i - 1].0);
                kreuz.push((t0s[i - 1] as f64 + fr * (t0s[i] - t0s[i - 1]) as f64) / SR as f64);
            }
        }
        let mess_rate = if kreuz.len() >= 2 { 1.0 / (kreuz[1] - kreuz[0]) } else { f64::NAN };
        let gegenlaeufig = d.iter().all(|v| (v.0 + v.1 - (lo + hi)).abs() < 0.05);
        let p = (kl - lo).abs() < 0.05 && (gr - hi).abs() < 0.05 && (mess_rate / rate - 1.0).abs() < 0.03 && gegenlaeufig;
        ok &= p;
        zeile("chorus", &format!("mode {modus}: delay range and LFO rate"), &format!("block doc (MODI): {lo}..{hi} ms at {rate} Hz, taps in antiphase"), &format!("{kl:.3}..{gr:.3} ms at {mess_rate:.3} Hz, antiphase {gegenlaeufig}"), pf(p));
    }
    zeile("chorus", "BBD clock at maximum modulation", "Juno-60: minimum about 26 kHz (Holters/Parker 2018)", "no BBD: ideal cubic-Lagrange delay line at the base rate (48 kHz), no clock, no clock aliasing, no companding noise", "OWN");
    zeile("chorus", "Juno-106 chorus rates", "open gap [L], no measured value", &format!("our values: I {} Hz, II {} Hz, I+II {} Hz", MODI[0].0, MODI[1].0, MODI[2].0), "OWN");
    assert!(ok, "delay range / rate of the chorus differ from its documented MODI table, see the PRUEFSTAND lines");
}
