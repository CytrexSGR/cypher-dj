//! `klemme`: overdrive with an input clamp before the gain (spec 6.1 rows 5, 6 and 9a).
//!   5. `mix` 0 returns the input bit-exactly (block and graph), whatever `os` and `anpass` are.
//!   6. `roh` (clamp output, before the level adaptation): a 1 kHz sine of amplitude 1.0 peaks at 2.415 +-1 %; small signals pass with the
//!      gain only; THD at `aus` rises monotonically with `mix`; loudness at mix 1 with the default `anpass` is at most 3 dB above mix 0.
//!      The dry branch is delayed by the latency of the wet branch for `mix` > 0, so the crossfade is no comb filter: the loudness
//!      at mix 0.5 stays within +-3 dB of dry over the whole range (not only at 1 kHz), and leaving `mix` 0 does not click.
//!   9a. alias lines: a saw of 1046.5 Hz driven into the clamp, `os` 4, mix 1: strongest non-harmonic line below 20 kHz under -60 dBFS.
//!   Robustness: non-finite input, out-of-range controls, the history flushing to exact zeros (sleep), reset.
//! Run: cargo test -p baukasten_dsp --test klemme -- --nocapture
mod klemme_alt;
mod pruefstand_common;
use baukasten_dsp::klemme::{Klemme, ANPASS_STANDARD_DB, GAIN, KNIE, PEGEL_EIN};
use baukasten_dsp::{uebersetze, Programm};
use pruefstand_common::{db, fft, zeile};

const SR: f32 = 48_000.0;
const PI: f64 = std::f64::consts::PI;

fn neu(os: usize, anpass: f32) -> Klemme {
    Klemme::neu(SR, os, PEGEL_EIN, KNIE, GAIN, anpass)
}

fn sinus(hz: f64, amp: f64, n: usize) -> Vec<f32> {
    (0..n).map(|i| (amp * (2.0 * PI * hz * i as f64 / SR as f64).sin()) as f32).collect()
}

/// A saw built from its harmonics up to 23 kHz (no alias of its own), peak about 1.13 (Gibbs).
fn saege_ideal(hz: f64, n: usize) -> Vec<f32> {
    let mut x = vec![0.0f64; n];
    let mut k = 1.0;
    while k * hz < 23_000.0 {
        for (i, v) in x.iter_mut().enumerate() {
            *v += (if k as u32 % 2 == 1 { 1.0 } else { -1.0 }) * (2.0 * PI * k * hz * i as f64 / SR as f64).sin() / k;
        }
        k += 1.0;
    }
    x.iter().map(|v| (v * 2.0 / PI) as f32).collect()
}

/// (aus, roh) of `n` samples of `x` through a block.
fn lauf(k: &mut Klemme, x: &[f32], mix: f32) -> (Vec<f32>, Vec<f32>) {
    let (mut a, mut r) = (Vec::with_capacity(x.len()), Vec::with_capacity(x.len()));
    for v in x {
        let (aus, roh) = k.schritt(*v, mix);
        a.push(aus);
        r.push(roh);
    }
    (a, r)
}

fn rms(x: &[f32]) -> f64 {
    (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
}

/// THD of a whole number of periods of a 1 kHz tone: harmonics 2..=23 against the fundamental (bins are exact at 1 Hz spacing).
fn thd(x: &[f32]) -> f64 {
    let s = fft(&x.iter().map(|v| *v as f64).collect::<Vec<_>>());
    let betrag = |h: usize| s[h * 1000 * x.len() / SR as usize].norm();
    let oberwellen: f64 = (2..=23).map(|h| betrag(h).powi(2)).sum::<f64>().sqrt();
    oberwellen / betrag(1)
}

// ---------------------------------------------------------------- 5. mix 0

/// A test signal that is not a pure tone: a sine plus a deterministic pseudo-random part.
fn signal(n: usize) -> Vec<f32> {
    let mut z: u32 = 12345;
    sinus(220.0, 0.8, n)
        .into_iter()
        .map(|v| {
            z = z.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            v + 0.3 * ((z >> 8) as f32 / 8_388_608.0 - 1.0)
        })
        .collect()
}

#[test]
fn mix_null_gibt_den_eingang_bitgenau() {
    let x = signal(9600);
    for os in [1, 2, 4] {
        for anpass in [0.0, ANPASS_STANDARD_DB, -24.0] {
            let mut k = neu(os, anpass);
            let (aus, roh) = lauf(&mut k, &x, 0.0);
            let anders = aus.iter().zip(&x).filter(|(a, b)| a.to_bits() != b.to_bits()).count();
            let urteil = if anders == 0 { "PASS" } else { "FAIL" };
            zeile("klemme", &format!("mix 0 bit-exact os {os} anpass {anpass}"), "0 samples differ", &format!("{anders}"), urteil);
            assert_eq!(anders, 0, "os {os}, anpass {anpass}: aus differs from the input in {anders} samples");
            // the clamp output is there all the same (the wet path runs with mix 0)
            assert!(roh.iter().zip(&x).any(|(r, v)| r != v), "roh must differ from the input");
        }
    }
}

#[test]
fn mix_im_graph_bitgenau_und_der_eingang_gewinnt_gegen_den_wert() {
    let ohne = r#"{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"o","art":"ausgang"}],
        "kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"o.x"}]}"#;
    let mit = |mix_wert: &str, regler: Option<f32>| {
        let (knoten, kante) = match regler {
            Some(_) => (r#",{"id":"m","art":"regler","nr":3,"min":0,"max":1,"vorgabe":0}"#, r#",{"von":"m.aus","nach":"k.mix"}"#),
            None => ("", ""),
        };
        format!(
            r#"{{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{{"id":"n","art":"note"}},{{"id":"s","art":"saege"}},
            {{"id":"k","art":"klemme","mix":{mix_wert},"os":4,"anpass":-6}},{{"id":"o","art":"ausgang"}}{knoten}],
            "kanten":[{{"von":"n.hz","nach":"s.hz"}},{{"von":"s.aus","nach":"k.x"}},{{"von":"k.aus","nach":"o.x"}}{kante}]}}"#
        )
    };
    let render = |g: &str, regler: Option<f32>| -> Vec<f32> {
        let mut p: Programm = uebersetze(g, SR).unwrap_or_else(|e| panic!("{e}"));
        if let Some(r) = regler {
            p.setze_regler(3, r);
        }
        p.note_an(45, 0.8);
        (0..4800).map(|_| p.sample_stereo().0).collect()
    };
    let dry = render(ohne, None);
    // the value mix 0 and no edge: the node is invisible
    let a = render(&mit("0", None), None);
    assert!(a.iter().zip(&dry).all(|(x, y)| x.to_bits() == y.to_bits()), "value mix 0 must be bit-exact to the graph without the node");
    // the edge from a knob at 0 wins against the value 1
    let b = render(&mit("1", Some(0.0)), Some(0.0));
    assert!(b.iter().zip(&dry).all(|(x, y)| x.to_bits() == y.to_bits()), "a wired mix of 0 must win against the value 1");
    // and at 1 the clamp is heard
    let c = render(&mit("0", Some(1.0)), Some(1.0));
    let diff = c.iter().zip(&dry).map(|(x, y)| (x - y).abs()).fold(0.0f32, f32::max);
    assert!(diff > 0.05, "a wired mix of 1 must change the sound: {diff}");
}

// ---------------------------------------------------------------- 6. clamp, THD, loudness

#[test]
fn roh_spitze_ist_6_9_mal_0_7_volt() {
    let x = sinus(1000.0, 1.0, 9600);
    let soll = (GAIN * KNIE / PEGEL_EIN) as f64;
    assert!((soll - 2.415).abs() < 1e-6, "the constants give {soll}");
    for os in [1, 2, 4] {
        for mix in [0.0, 1.0] {
            let (_, roh) = lauf(&mut neu(os, ANPASS_STANDARD_DB), &x, mix);
            let spitze = roh.iter().fold(0.0f32, |m, v| m.max(v.abs())) as f64;
            let urteil = if (spitze / soll - 1.0).abs() < 0.01 { "PASS" } else { "FAIL" };
            zeile("klemme", &format!("roh peak os {os} mix {mix}"), "2.415 +-1 %", &format!("{spitze:.4}"), urteil);
            assert!((spitze / soll - 1.0).abs() < 0.01, "os {os}, mix {mix}: peak {spitze} vs {soll}");
        }
    }
}

#[test]
fn roh_ist_symmetrisch_und_unter_dem_knie_nur_verstaerkt() {
    // symmetric: the clamp of -x is minus the clamp of x
    let x = sinus(300.0, 1.0, 2000);
    let minus: Vec<f32> = x.iter().map(|v| -v).collect();
    let (_, r1) = lauf(&mut neu(4, 0.0), &x, 1.0);
    let (_, r2) = lauf(&mut neu(4, 0.0), &minus, 1.0);
    assert!(r1.iter().zip(&r2).all(|(a, b)| *a == -*b), "the clamp must be symmetric");
    // a small signal stays below the knee (2 * 0.1 V = 0.2 V < 0.7 V): the gain only, no distortion
    let klein = sinus(300.0, 0.1, 2000);
    let (_, r) = lauf(&mut neu(4, 0.0), &klein, 1.0);
    let fehler = r.iter().zip(&klein).map(|(a, b)| (*a as f64 - GAIN as f64 * *b as f64).abs()).fold(0.0, f64::max);
    assert!(fehler < 1e-5, "below the knee roh must be the gain times the input: {fehler}");
}

#[test]
fn klirrfaktor_steigt_monoton_mit_mix() {
    let x = sinus(1000.0, 1.0, 4800 + 48_000);
    let mut letzter = -1.0;
    let mut werte = Vec::new();
    for mix in [0.0, 0.25, 0.5, 0.75, 1.0] {
        let (aus, _) = lauf(&mut neu(4, ANPASS_STANDARD_DB), &x, mix);
        let t = thd(&aus[4800..]);
        werte.push(t);
        assert!(t > letzter, "THD must rise with mix: {werte:?}");
        letzter = t;
    }
    zeile("klemme", "THD mix 0 .. 1", "monotonic", &format!("{werte:.4?}"), "PASS");
    assert!(werte[0] < 1e-4, "mix 0 is the plain sine: {}", werte[0]);
    assert!(werte[4] > 0.1, "a hard clamp must show a clear THD at mix 1: {}", werte[4]);
}

#[test]
fn lautheit_mit_anpass_hoechstens_3_db_ueber_trocken() {
    let x = sinus(1000.0, 1.0, 4800 + 48_000);
    let trocken = rms(&lauf(&mut neu(4, ANPASS_STANDARD_DB), &x, 0.0).0[4800..]);
    for mix in [0.25, 0.5, 0.75, 1.0] {
        let nass = rms(&lauf(&mut neu(4, ANPASS_STANDARD_DB), &x, mix).0[4800..]);
        let d = db(nass / trocken);
        zeile("klemme", &format!("loudness mix {mix} anpass default"), "<= +3 dB", &format!("{d:+.2} dB"), if d <= 3.0 { "PASS" } else { "FAIL" });
        assert!(d <= 3.0, "mix {mix}: {d} dB above the dry signal");
    }
    // the test must be able to see the problem: without the adaptation the wet branch is far louder
    let ohne = db(rms(&lauf(&mut neu(4, 0.0), &x, 1.0).0[4800..]) / trocken);
    assert!(ohne > 6.0, "without anpass the drive must be much louder, else the test proves nothing: {ohne} dB");
    // a lower level is louder against dry (the clamp gives a fixed level); reported only
    let leise = sinus(1000.0, 0.5, 4800 + 48_000);
    let t = rms(&lauf(&mut neu(4, ANPASS_STANDARD_DB), &leise, 0.0).0[4800..]);
    let n = rms(&lauf(&mut neu(4, ANPASS_STANDARD_DB), &leise, 1.0).0[4800..]);
    zeile("klemme", "loudness amplitude 0.5", "reported", &format!("{:+.2} dB", db(n / t)), "OWN");
}

/// RMS of a sine of `hz` at `amp` through the block at `mix`, in dB against the dry sine (settled: the first 0.2 s are dropped).
fn pegel_gegen_trocken(os: usize, hz: f64, amp: f64, mix: f32) -> f64 {
    let x = sinus(hz, amp, 9600 + 48_000);
    let trocken = rms(&x[9600..]);
    db(rms(&lauf(&mut neu(os, ANPASS_STANDARD_DB), &x, mix).0[9600..]) / trocken)
}

#[test]
fn lautheit_ueber_den_frequenzgang_ohne_kammfilter() {
    // The wet branch is late by about 40 samples at os 4 (0.84 ms): without a matching delay of the dry branch the crossfade is a
    // comb filter with notches near 600 Hz and its multiples. 1 kHz alone does not show it; 593 Hz is the first notch of os 4.
    let frequenzen = [100.0, 200.0, 400.0, 593.0, 800.0, 1200.0, 1780.0, 2000.0, 4000.0];
    for os in [1, 2, 4] {
        for mix in [0.25, 0.5, 0.75] {
            let werte: Vec<f64> = frequenzen.iter().map(|f| pegel_gegen_trocken(os, *f, 1.0, mix)).collect();
            let (lo, hi) = werte.iter().fold((f64::MAX, f64::MIN), |(l, h), v| (l.min(*v), h.max(*v)));
            let ok = lo >= -3.0 && hi <= 3.0;
            zeile("klemme", &format!("loudness over frequency os {os} mix {mix}"), "all within +-3 dB", &format!("{lo:+.1} .. {hi:+.1} dB"),
                if ok { "PASS" } else { "FAIL" });
            assert!(ok, "os {os}, mix {mix}: loudness against dry over {frequenzen:?} is {werte:.1?} dB");
        }
    }
    // a lower level is louder against dry (fixed clamp level, reported at 1 kHz above) but must not drop below dry anywhere
    for hz in frequenzen {
        let d = pegel_gegen_trocken(4, hz, 0.5, 0.5);
        assert!(d >= -3.0, "amplitude 0.5, {hz} Hz, mix 0.5: {d} dB against dry");
    }
}

#[test]
fn mix_von_null_weg_klickt_nicht() {
    // 100 Hz, amplitude 0.9: its own largest step is 0.0118. Without the ramp, the first sample at mix 0.01 would jump to the
    // delayed input (a step of up to 0.47 at os 4).
    let x = sinus(100.0, 0.9, 9600);
    let eigener_schritt = x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
    for os in [1, 2, 4] {
        for (von, nach) in [(0.0f32, 0.01f32), (0.01, 0.0)] {
            let mut k = neu(os, ANPASS_STANDARD_DB);
            let (erst, _) = lauf(&mut k, &x[..2400], von); // settled at the first mix (histories filled)
            let (aus, _) = lauf(&mut k, &x[2400..], nach);
            let mut vorher = erst[2399]; // the last output sample before the change (delayed input if `von` > 0)
            let mut groesster = 0.0f32;
            for a in &aus {
                groesster = groesster.max((a - vorher).abs());
                vorher = *a;
            }
            let ok = groesster < 3.0 * eigener_schritt;
            zeile("klemme", &format!("step at mix {von} -> {nach} os {os}"), &format!("< {:.4}", 3.0 * eigener_schritt), &format!("{groesster:.4}"),
                if ok { "PASS" } else { "FAIL" });
            assert!(ok, "os {os}, mix {von} -> {nach}: largest sample step {groesster} (the signal's own: {eigener_schritt})");
        }
    }
}

/// The wet share `w` rests at 1 (and at 0) while `mix` is constant: with `os` 1 and the adaptation at 0 dB the wet branch is `roh` itself, so at a
/// constant mix of 1 the output is `roh` bit for bit once the ramp is up. (The ramp used to take a step down from 1 and up again on every sample.)
#[test]
fn konstantes_mix_eins_haelt_den_nassanteil_bitgenau() {
    let x = sinus(220.0, 0.8, 4800);
    let mut k = neu(1, 0.0);
    let (aus, roh) = lauf(&mut k, &x, 1.0);
    let ab = (0.011 * SR as f64) as usize + 8; // the ramp takes 10 ms
    for i in ab..x.len() {
        assert_eq!(aus[i].to_bits(), roh[i].to_bits(), "sample {i}: the output is not the clamp output at a constant mix of 1");
    }
    // a constant mix of 0 stays the input bit for bit (already pinned by test 5; here after a ramp down)
    let (_, _) = lauf(&mut k, &x, 0.0);
    let (aus0, _) = lauf(&mut k, &x, 0.0);
    assert!(aus0.iter().zip(&x).all(|(a, b)| a.to_bits() == b.to_bits()));
}

/// ulp distance of two finite f32 of the same sign (equal values are 0 apart, so are +0.0 and -0.0).
fn ulp_abstand(a: f32, b: f32) -> i64 {
    if a == b {
        return 0;
    }
    if a.is_sign_positive() != b.is_sign_positive() {
        return i64::MAX;
    }
    (a.to_bits() as i64 - b.to_bits() as i64).abs()
}

/// The RAWLINE configuration (`demos/rawline-stimme.json` lm_kl, lm_kr): `os` 1, adaptation 0 dB, `pegel_ein` 1, `gain` 1, knee 0.891 (-1 dBFS), `mix` 1 held.
/// Below the knee the wet branch is the input itself, so the ramp fix 7a5935e05 must not move a single byte there: the output of the old block
/// (frozen copy in `tests/klemme_alt`) and of the live block are both the input, within 1 ulp, from the first sample on.
/// (RAWLINE routes `roh` only, which does not depend on the ramp at all.)
#[test]
fn rawline_unter_dem_knie_alt_gleich_neu_innerhalb_einem_ulp() {
    let knie = 0.8912509381337456f32;
    let x: Vec<f32> = signal(9600).iter().zip(sinus(220.0, 0.85, 9600)).map(|(s, t)| t + 0.03 * (s - t)).collect();
    let spitze = x.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    assert!(spitze < knie && spitze > 0.5, "the test signal must stay below the knee: peak {spitze}");
    let mut k_neu = Klemme::neu(SR, 1, 1.0, knie, 1.0, 0.0);
    let mut k_alt = klemme_alt::Klemme::neu(SR, 1, 1.0, knie, 1.0, 0.0);
    let mut groesster = 0i64;
    for (i, v) in x.iter().enumerate() {
        let (a_neu, r_neu) = k_neu.schritt(*v, 1.0);
        let (a_alt, r_alt) = k_alt.schritt(*v, 1.0);
        assert_eq!(r_neu.to_bits(), r_alt.to_bits(), "sample {i}: roh differs between old and new");
        for (name, a) in [("new", a_neu), ("old", a_alt)] {
            let d = ulp_abstand(a, *v);
            groesster = groesster.max(d);
            assert!(d <= 1, "sample {i}: {name} aus {a:e} is {d} ulp from the input {v:e}");
        }
        assert!(ulp_abstand(a_neu, a_alt) <= 1, "sample {i}: old {a_alt:e} and new {a_neu:e} differ by more than 1 ulp");
    }
    println!("MESS rawline below the knee: largest distance of aus to the input {groesster} ulp (old and new)");
}

/// The other side of the same claim, at the default parameters of LOWLINE / synth-mono / synth-neuro (`os` 4, gain 6.9, adaptation -8 dB), `mix` 1 held:
/// the old ramp oscillation is a step of `rampe` (10 ms at 48 kHz, 1/480) of the distance between the input and the wet branch, so old and new
/// differ, and by at most that step (with the margin of the f32 rounding). Pins the size of the change that the commit message names.
#[test]
fn standardwerte_alt_und_neu_unterscheiden_sich_um_hoechstens_einen_rampenschritt() {
    let x = signal(9600);
    let mut k_neu = neu(4, ANPASS_STANDARD_DB);
    let mut k_alt = klemme_alt::Klemme::neu(SR, 4, PEGEL_EIN, KNIE, GAIN, ANPASS_STANDARD_DB);
    let (mut groesster, mut hoechster_schritt, mut verschieden) = (0.0f64, 0.0f64, 0usize);
    for (i, v) in x.iter().enumerate() {
        let (a_neu, _) = k_neu.schritt(*v, 1.0);
        let (a_alt, _) = k_alt.schritt(*v, 1.0);
        // the wet branch of the new block once the ramp is up is `a_neu` itself; the old output differs from it by the ramp step times (input - wet)
        let d = (a_neu as f64 - a_alt as f64).abs();
        groesster = groesster.max(d);
        if i > 600 {
            hoechster_schritt = hoechster_schritt.max((*v as f64 - a_neu as f64).abs() / 480.0);
            verschieden += (a_neu.to_bits() != a_alt.to_bits()) as usize;
            assert!(d <= (*v as f64 - a_neu as f64).abs() / 480.0 * 1.001 + 1e-6, "sample {i}: old and new differ by {d:e}, more than one ramp step");
        }
    }
    assert!(verschieden > 1000, "at the default parameters the old oscillation must show: {verschieden} samples differ");
    println!("MESS defaults mix 1: largest |old - new| {:.2} dBFS, bound by one ramp step {:.2} dBFS, {verschieden} of 8999 samples differ", db(groesster), db(hoechster_schritt));
}

// ---------------------------------------------------------------- 9a. aliasing

/// Blackman-Harris window, 4 terms (side lobes below -92 dB).
fn fenster(n: usize) -> Vec<f64> {
    (0..n)
        .map(|i| {
            let p = 2.0 * PI * i as f64 / n as f64;
            0.35875 - 0.48829 * p.cos() + 0.14128 * (2.0 * p).cos() - 0.01168 * (3.0 * p).cos()
        })
        .collect()
}

/// Strongest line in dBFS that is not a multiple of `f0` and lies below `fmax`, and the same over the whole band (up to Nyquist).
fn alias(y: &[f32], f0: f64, fmax: f64) -> (f64, f64) {
    let n = y.len();
    let w = fenster(n);
    let s = fft(&y.iter().zip(&w).map(|(v, w)| *v as f64 * w).collect::<Vec<_>>());
    let summe: f64 = w.iter().sum();
    let bin = SR as f64 / n as f64;
    let (mut hoerbar, mut alle) = (0.0f64, 0.0f64);
    for (k, c) in s.iter().enumerate().skip(20) {
        let hz = k as f64 * bin;
        let naechste = (hz / f0).round().max(1.0) * f0;
        if (hz - naechste).abs() < 8.0 * bin {
            continue;
        }
        let a = c.norm() * 2.0 / summe;
        alle = alle.max(a);
        if hz < fmax {
            hoerbar = hoerbar.max(a);
        }
    }
    (db(hoerbar), db(alle))
}

#[test]
fn alias_linien_unter_minus_60_db_bei_os_4() {
    let f0 = 1046.5;
    let n = 4096 + 65_536;
    let x = saege_ideal(f0, n);
    let mut gemeldet = Vec::new();
    for os in [1, 2, 4] {
        let (aus, _) = lauf(&mut neu(os, ANPASS_STANDARD_DB), &x, 1.0);
        let (hoerbar, alle) = alias(&aus[4096..], f0, 20_000.0);
        gemeldet.push((os, hoerbar, alle));
        zeile("klemme", &format!("alias saw 1046.5 Hz os {os}"), "< -60 dBFS (below 20 kHz)", &format!("{hoerbar:.1} dBFS, whole band {alle:.1}"),
            if os < 4 { "OWN" } else if hoerbar < -60.0 { "PASS" } else { "FAIL" });
    }
    let (_, h1, _) = gemeldet[0];
    let (_, h4, _) = gemeldet[2];
    assert!(h1 > -45.0, "without oversampling the clamp must alias clearly, else the test proves nothing: {h1}");
    assert!(h4 < -60.0, "os 4: strongest alias line below 20 kHz is {h4} dBFS");
    assert!(h4 < h1 - 15.0, "os 4 must be much cleaner than os 1: {h4} vs {h1}");
}

/// The whole path of spec 9a: the band-limited oscillator block, then the clamp (the oscillator's own floor is part of the line).
#[test]
fn alias_gesamtweg_mit_dem_oszillator() {
    let g = r#"{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},
        {"id":"k","art":"klemme","mix":1,"os":4,"anpass":-8},{"id":"o","art":"ausgang"}],
        "kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"k.x"},{"von":"k.aus","nach":"o.x"}]}"#;
    let mut p: Programm = uebersetze(g, SR).unwrap_or_else(|e| panic!("{e}"));
    p.note_an(84, 0.8); // C6, 1046.50 Hz
    let y: Vec<f32> = (0..4096 + 65_536).map(|_| p.sample_stereo().0).collect();
    let (hoerbar, alle) = alias(&y[4096..], 440.0 * 2f64.powf(15.0 / 12.0), 20_000.0);
    let ist = format!("{hoerbar:.1} dBFS, whole band {alle:.1}");
    zeile("klemme", "alias oscillator + clamp os 4", "< -60 dBFS (below 20 kHz)", &ist, if hoerbar < -60.0 { "PASS" } else { "FAIL" });
    assert!(hoerbar < -60.0, "oscillator and clamp: strongest alias line below 20 kHz is {hoerbar} dBFS");
}

// ---------------------------------------------------------------- robustness

#[test]
fn unsinn_am_eingang_und_an_den_reglern_gibt_nie_nan() {
    let mut k = neu(4, ANPASS_STANDARD_DB);
    for (x, m) in [(f32::NAN, 0.5), (f32::INFINITY, 1.0), (f32::NEG_INFINITY, 0.0), (1e30, 1.0), (-1e30, 0.3), (0.5, f32::NAN), (0.5, 7.0), (0.5, -3.0)] {
        for _ in 0..200 {
            let (a, r) = k.schritt(x, m);
            assert!(a.is_finite() && r.is_finite(), "x {x}, mix {m}: {a}, {r}");
        }
    }
    // a mix above 1 counts as 1, below 0 as 0
    let x = sinus(500.0, 0.9, 2000);
    let (hoch, _) = lauf(&mut neu(2, 0.0), &x, 7.0);
    let (eins, _) = lauf(&mut neu(2, 0.0), &x, 1.0);
    assert_eq!(hoch, eins);
    let (tief, _) = lauf(&mut neu(2, 0.0), &x, -3.0);
    assert!(tief.iter().zip(&x).all(|(a, b)| a.to_bits() == b.to_bits()));
    // constructor values that would divide by zero or never settle: the block stays finite
    for (pe, kn, ga, os) in [(0.0, 0.7, 6.9, 4), (-1.0, 0.7, 6.9, 4), (2.0, 0.0, 6.9, 4), (2.0, 0.7, f32::NAN, 3), (f32::NAN, f32::NAN, f32::NAN, 0)] {
        let mut k = Klemme::neu(SR, os, pe, kn, ga, f32::NAN);
        for v in sinus(300.0, 1.0, 500) {
            let (a, r) = k.schritt(v, 1.0);
            assert!(a.is_finite() && r.is_finite(), "{pe} {kn} {ga} {os}");
        }
    }
}

#[test]
fn nach_dem_signal_laeuft_die_vorgeschichte_auf_exakt_null_aus() {
    // a block that may sleep must not keep a tail for ever: the half-band histories are finite
    for os in [1, 2, 4] {
        let mut k = neu(os, ANPASS_STANDARD_DB);
        lauf(&mut k, &sinus(200.0, 1.0, 4800), 1.0);
        let (aus, roh) = lauf(&mut k, &vec![0.0; 400], 1.0);
        assert!(aus[300..].iter().chain(&roh[300..]).all(|v| *v == 0.0), "os {os}: a tail after 300 silent samples");
    }
}

#[test]
fn zuruecksetzen_loescht_die_vorgeschichte() {
    let x = sinus(200.0, 1.0, 960);
    let mut k = neu(4, 0.0);
    let (erst, _) = lauf(&mut k, &x, 1.0);
    k.zuruecksetzen();
    let (zweit, _) = lauf(&mut k, &x, 1.0);
    assert_eq!(erst, zweit, "after a reset the block starts like new");
}
