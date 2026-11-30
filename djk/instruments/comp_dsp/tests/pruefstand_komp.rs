//! Sound test bench, compressor (report 2026-11-30 section 7.3): static curve with T = -20 dB, R = 4, W = 6 dB (Giannoulis,
//! Massberg, Reiss 2012, eq. 2 to 4): in -30 / -20 / -10 / 0 dBFS gives out -30.00 / -20.56 / -17.50 / -15.00 dB (+-0.3 dB), measured on a
//! 1 kHz sine in the steady state; attack and release as the 63 % point of a 10 dB step against the set times.
//! Setting map: schwelle_db = T, ratio = R, knie_db = W, makeup 0, mix 1, no sidechain filter. The level is the PEAK of the sine
//! (the detector of `komp` follows |x| per sample), so "dBFS" of the table is read as sine peak; the same table read as RMS is printed as
//! an extra row (a sine's RMS is 3.01 dB under its peak).
//! Run: cargo test -p komp_dsp --test pruefstand_komp -- --nocapture
use komp_dsp::{gain_computer, Einstellung, Komp};

const FS: f64 = 48_000.0;

fn zeile(check: &str, soll: &str, ist: &str, urteil: &str) { println!("PRUEFSTAND|komp|{check}|{soll}|{ist}|{urteil}"); }
fn pf(ok: bool) -> &'static str { if ok { "PASS" } else { "FAIL" } }
fn db(v: f64) -> f64 { 20.0 * v.max(1e-300).log10() }

fn einst(t: f64, r: f64, w: f64, att: f64, rel: f64) -> Einstellung {
    Einstellung { schwelle_db: t, ratio: r, knie_db: w, attack_ms: att, release_ms: rel, makeup_db: 0.0, mix: 1.0, sc_hochpass_hz: 0.0 }
}

/// Steady-state output peak in dBFS of a 1 kHz sine of peak `pegel_db`: 1 s settling, then the peak over 100 periods.
fn sinus_aus(e: &Einstellung, pegel_db: f64) -> f64 {
    let mut k = Komp::neu(FS);
    k.setze(e);
    let a = 10f64.powf(pegel_db / 20.0);
    let w = 2.0 * std::f64::consts::PI * 1000.0 / FS;
    let n = FS as usize;
    let mut peak = 0.0f64;
    for blk in 0..(n + 4_800) / 48 {
        let mut l: Vec<f32> = (0..48).map(|i| (a * (w * (blk * 48 + i) as f64).sin()) as f32).collect();
        let mut r = l.clone();
        k.block(&mut l, &mut r, None);
        if blk * 48 >= n { peak = l.iter().fold(peak, |m, v| m.max(v.abs() as f64)); }
    }
    db(peak)
}

#[test]
fn statische_kennlinie_t_minus20_r4_w6() {
    let e = einst(-20.0, 4.0, 6.0, 10.0, 120.0);
    let mut ok = true;
    for (x, soll) in [(-30.0f64, -30.00), (-20.0, -20.56), (-10.0, -17.50), (0.0, -15.00)] {
        let formel = gain_computer(x, -20.0, 4.0, 6.0);
        let ist = sinus_aus(&e, x);
        let p = (ist - soll).abs() <= 0.3;
        ok &= p;
        zeile(&format!("static curve, in {x:+.0} dBFS (sine peak)"), &format!("{soll:.2} dB (+-0.3; formula {formel:.2})"), &format!("{ist:.2} dB ({:+.2})", ist - soll), pf(p));
    }
    // the table read as RMS levels: peak = RMS + 3.01 dB
    for (x, soll) in [(-30.0f64, -30.00), (-20.0, -20.56), (-10.0, -17.50), (0.0, -15.00)] {
        let ist = sinus_aus(&e, x + 3.0103) - 3.0103;
        zeile(&format!("static curve, in {x:+.0} dB RMS read as the table (info)"), &format!("{soll:.2} dB RMS (+-0.3)"), &format!("{ist:.2} dB RMS ({:+.2})", ist - soll), pf((ist - soll).abs() <= 0.3));
    }
    assert!(ok, "static curve deviates by more than 0.3 dB from the Giannoulis formula");
}

/// Gain reduction per sample for a constant level (no ripple), in dB.
fn gr_verlauf(k: &mut Komp, pegel: f32, n: usize) -> Vec<f64> {
    (0..n).map(|_| { let (mut l, mut r) = ([pegel], [pegel]); k.block(&mut l, &mut r, None); k.gr_db() }).collect()
}

/// Time in ms at which `v` first passes `ziel` (rising or falling, interpolated).
fn durchgang(v: &[f64], ziel: f64, steigend: bool) -> f64 {
    for i in 1..v.len() {
        let (a, b) = (v[i - 1], v[i]);
        if (steigend && a < ziel && b >= ziel) || (!steigend && a > ziel && b <= ziel) {
            return (i as f64 - 1.0 + (ziel - a) / (b - a)) / FS * 1000.0;
        }
    }
    f64::NAN
}

#[test]
fn attack_release_63_prozent_bei_10_db_sprung() {
    // hard knee, T -40, R 4: a 10 dB step from -40 to -30 dBFS moves the gain reduction from 0 to 7.5 dB
    let (lo, hi) = (10f32.powf(-40.0 / 20.0), 10f32.powf(-30.0 / 20.0));
    let mut ok = true;
    for att in [1.0f64, 10.0, 50.0] {
        let mut k = Komp::neu(FS);
        k.setze(&einst(-40.0, 4.0, 0.0, att, 500.0));
        gr_verlauf(&mut k, lo, 4_800);
        let v = gr_verlauf(&mut k, hi, (FS * 0.6) as usize);
        let ende = v[v.len() - 1];
        let t = durchgang(&v, 0.632_12 * ende, true);
        let p = (t / att - 1.0).abs() < 0.05;
        ok &= p;
        zeile(&format!("attack 63 % point, set {att} ms (DC step, GR end {ende:.2} dB)"), &format!("{att} ms (+-5 %)"), &format!("{t:.3} ms"), pf(p));
    }
    for rel in [50.0f64, 120.0, 500.0] {
        let mut k = Komp::neu(FS);
        k.setze(&einst(-40.0, 4.0, 0.0, 1.0, rel));
        gr_verlauf(&mut k, hi, (FS * 1.0) as usize);
        let start = k.gr_db();
        let v = gr_verlauf(&mut k, lo / 4.0, (FS * 4.0) as usize);
        let t = durchgang(&v, 0.367_88 * start, false);
        let p = (t / rel - 1.0).abs() < 0.05;
        ok &= p;
        zeile(&format!("release 63 % point (GR falls to 37 %), set {rel} ms (DC step, attack 1 ms)"), &format!("{rel} ms (+-5 %)"), &format!("{t:.3} ms ({:+.1} %)", (t / rel - 1.0) * 100.0), pf(p));
    }
    // the same with a 1 kHz sine (ripple of the peak detector), default times 10 / 120 ms; info only
    let a_lo = 10f64.powf(-40.0 / 20.0);
    let a_hi = 10f64.powf(-30.0 / 20.0);
    let w = 2.0 * std::f64::consts::PI * 1000.0 / FS;
    let mut k = Komp::neu(FS);
    k.setze(&einst(-40.0, 4.0, 0.0, 10.0, 120.0));
    let mut v = Vec::new();
    for i in 0..(FS * 0.4) as usize { let x = (a_lo * (w * i as f64).sin()) as f32; let (mut l, mut r) = ([x], [x]); k.block(&mut l, &mut r, None); }
    for i in 0..(FS * 0.6) as usize { let x = (a_hi * (w * i as f64).sin()) as f32; let (mut l, mut r) = ([x], [x]); k.block(&mut l, &mut r, None); v.push(k.gr_db()); }
    let ende = v[v.len() - 1];
    let t = durchgang(&v, 0.632_12 * ende, true);
    zeile("attack 63 % point, set 10 ms, 1 kHz sine step (info)", "10 ms", &format!("{t:.2} ms (GR end {ende:.2} dB)"), pf((t / 10.0 - 1.0).abs() < 0.15));
    assert!(ok, "attack/release time constants deviate from the set times by more than 5 %");
}
