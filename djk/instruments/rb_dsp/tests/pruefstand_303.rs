//! TB-303 test bench for the RB-338 (klangpruefstand, section 5 and appendix A1/A2/A4), measured on the real `Ladder` and `Stimme`.
//!
//! Frequency response: impulse response of `Ladder::prozess` at tiny amplitude (tanh stays linear), evaluated by a direct DFT.
//! The digital filter realises the analogue response H_tb(j w) in the warped frequency w = tan(pi f / sr) / g_c with
//! g_c = tan(pi cutoff / sr) * OMEGA_C_JE_CUTOFF (bilinear transform), so a digital frequency f belongs to the normalised frequency
//! w (units of omega_c) as computed in `w_von_f`; all targets of the report are stated in w.
use rb_dsp::filter::{ausgleich, cutoff_max, k_von_reso, A1, A2, A3, C_MINUS_3DB, K_MAX, K_SELBST, MOOG_MINUS_3DB, OMEGA_C_JE_CUTOFF, POLE};
use rb_dsp::huellkurve::{VCA_AKZENT_TAU_S, VCA_ANSTIEG_S, VCA_VERZOEGERUNG_S};
use rb_dsp::parameter::{defs, CUTOFF, DECAY, DECAY_MIN_S};
use rb_dsp::stimme::{SLIDE_S, SWEEP_ENTLADEN_S, SWEEP_LADEN_S};
use rb_dsp::w1_referenz::StimmeW1;
use rb_dsp::{Ladder, MoogLadder, Stimme, StimmParams};
use std::f64::consts::PI;

const SR: f32 = 48_000.0;

fn db(x: f64) -> f64 { 20.0 * x.log10() }

// ---------------------------------------------------------------- frequency response helpers

fn g_c(cutoff: f32) -> f64 { (PI * cutoff as f64 / SR as f64).tan() * OMEGA_C_JE_CUTOFF }
/// Digital -3 dB frequency (Hz) at k = 0: exactly where the old Moog ladder (four equal poles at `cutoff`) had it.
fn f_minus_3db(cutoff: f32) -> f64 { SR as f64 / PI * (MOOG_MINUS_3DB * (PI * cutoff as f64 / SR as f64).tan()).atan() }
/// Digital frequency (Hz) of the normalised frequency w (units of omega_c).
fn f_von_w(w: f64, cutoff: f32) -> f64 { SR as f64 / PI * (w * g_c(cutoff)).atan() }
/// Normalised frequency (units of omega_c) of a digital frequency (Hz).
fn w_von_f(f: f64, cutoff: f32) -> f64 { (PI * f / SR as f64).tan() / g_c(cutoff) }

/// Impulse response of the ladder (amplitude `a`, `n` samples).
fn impuls(cutoff: f32, reso: f32, a: f32, n: usize) -> Vec<f64> {
    let mut l = Ladder::default();
    (0..n).map(|i| l.prozess(if i == 0 { a } else { 0.0 }, cutoff, reso, SR) as f64).collect()
}

/// Complex response (re, im) of an impulse response at f Hz, divided by the impulse amplitude `a`.
fn dft(h: &[f64], f: f64, a: f64) -> (f64, f64) {
    let om = 2.0 * PI * f / SR as f64;
    let (cr, ci) = (om.cos(), -om.sin());
    let (mut zr, mut zi) = (1.0f64, 0.0f64);
    let (mut re, mut im) = (0.0, 0.0);
    for v in h {
        re += v * zr;
        im += v * zi;
        let t = zr * cr - zi * ci;
        zi = zr * ci + zi * cr;
        zr = t;
    }
    (re / a, im / a)
}

fn betrag(c: (f64, f64)) -> f64 { (c.0 * c.0 + c.1 * c.1).sqrt() }

/// Analogue |H_tb(j w)| for resonance k.
fn h_analog(w: f64, k: f64) -> f64 {
    let (re, im) = (w.powi(4) - A2 * w * w + 1.0 + k, -A3 * w.powi(3) + A1 * w);
    1.0 / (re * re + im * im).sqrt()
}

/// Peak of |H| relative to DC for a given k: (height in dB, normalised frequency w), by coarse scan plus refinement.
fn spitze(cutoff: f32, k: f64) -> (f64, f64) {
    let a = 1e-3f32;
    let h = impuls(cutoff, (k / K_MAX) as f32, a, 32_768);
    let a_eff = (a as f64 / (1.0 + 0.0)).tanh(); // gt of the first sample is below 1e-3 of the loop: the input is linear
    let dc = betrag(dft(&h, 0.0, a_eff));
    let mut best = (0.0f64, 0.0f64);
    let mut w = 0.3;
    while w < 1.5 {
        let m = betrag(dft(&h, f_von_w(w, cutoff), a_eff));
        if m > best.0 { best = (m, w); }
        w += 0.004;
    }
    let (mut lo, mut hi) = (best.1 - 0.004, best.1 + 0.004);
    for _ in 0..30 {
        let (m1, m2) = (lo + (hi - lo) / 3.0, hi - (hi - lo) / 3.0);
        if betrag(dft(&h, f_von_w(m1, cutoff), a_eff)) < betrag(dft(&h, f_von_w(m2, cutoff), a_eff)) { lo = m1; } else { hi = m2; }
    }
    let wp = 0.5 * (lo + hi);
    (db(betrag(dft(&h, f_von_w(wp, cutoff), a_eff)) / dc), wp)
}

// ---------------------------------------------------------------- filter

#[test]
fn polynom_aus_den_polen() {
    // prod (s + p_i) = s^4 + a3 s^3 + a2 s^2 + a1 s + a0: the four one-pole sections must reproduce Stinchcombe's polynomial
    let mut c = [1.0f64, 0.0, 0.0, 0.0, 0.0]; // highest power first
    for p in POLE {
        for i in (1..5).rev() { c[i] += p * c[i - 1]; }
    }
    for (ist, soll, name) in [(c[1], A3, "a3"), (c[2], A2, "a2"), (c[3], A1, "a1"), (c[4], 1.0, "a0")] {
        assert!((ist / soll - 1.0).abs() < 1e-4, "{name}: {ist} vs {soll}");
    }
}

/// Appendix A1: stability limit of the polynomial.
#[test]
fn k_selbst_17() {
    assert!((K_SELBST - 17.00).abs() < 0.005, "{K_SELBST}");
    assert!((K_MAX / K_SELBST - 1.02).abs() < 1e-9);
    // edge frequency sqrt(a1 / a3) = 1.189
    assert!(((A1 / A3).sqrt() - 1.189).abs() < 0.001);
}

/// The coefficients fitted to the measured response of the code (k = 0, 2, 5) match 6.727 / 14.142 / 9.514 / 1 + k to 1 %.
#[test]
fn koeffizienten_aus_der_messung() {
    let cutoff = 100.0f32;
    for k in [0.0f64, 2.0, 5.0] {
        let a = 1e-3f32;
        let h = impuls(cutoff, (k / K_MAX) as f32, a, 32_768);
        // 1/H(j w) = (w^4 - a2 w^2 + a0) + j (-a3 w^3 + a1 w): least squares on the real part for (a2, a0), on the imaginary part for (a3, a1)
        let (mut sr_, mut si_) = ([[0.0f64; 2]; 2], [[0.0f64; 2]; 2]);
        let (mut br, mut bi) = ([0.0f64; 2], [0.0f64; 2]);
        for i in 0..40 {
            let w = 0.1 + 0.05 * i as f64;
            let z = dft(&h, f_von_w(w, cutoff), a as f64);
            let n2 = z.0 * z.0 + z.1 * z.1;
            let inv = (z.0 / n2, -z.1 / n2);
            let (xr, yr) = ([-w * w, 1.0], inv.0 - w.powi(4));
            let (xi, yi) = ([-w.powi(3), w], inv.1);
            for r in 0..2 {
                for c in 0..2 { sr_[r][c] += xr[r] * xr[c]; si_[r][c] += xi[r] * xi[c]; }
                br[r] += xr[r] * yr;
                bi[r] += xi[r] * yi;
            }
        }
        let solve = |m: [[f64; 2]; 2], b: [f64; 2]| {
            let d = m[0][0] * m[1][1] - m[0][1] * m[1][0];
            [(b[0] * m[1][1] - b[1] * m[0][1]) / d, (m[0][0] * b[1] - m[1][0] * b[0]) / d]
        };
        let [a2, a0] = solve(sr_, br);
        let [a3, a1] = solve(si_, bi);
        eprintln!("k={k}: fitted a3 {a3:.4} a2 {a2:.4} a1 {a1:.4} a0 {a0:.4} (targets 6.727 14.142 9.514 {})", 1.0 + k);
        for (ist, soll, name) in [(a3, A3, "a3"), (a2, A2, "a2"), (a1, A1, "a1"), (a0, 1.0 + k, "a0")] {
            assert!((ist / soll - 1.0).abs() < 0.01, "k={k} {name}: {ist} vs {soll}");
        }
    }
}

/// Resonance peaks relative to DC (appendix A1): k = 5 -> +2.81 dB at 0.646, k = 10 -> +10.21 dB at 0.962, k = 15 -> +23.16 dB at 1.136.
#[test]
fn resonanzspitzen() {
    for cutoff in [100.0f32, 800.0] {
        for (k, soll_db, soll_w) in [(5.0, 2.81, 0.646), (10.0, 10.21, 0.962), (15.0, 23.16, 1.136)] {
            let (d, w) = spitze(cutoff, k);
            eprintln!("cutoff {cutoff} Hz, k={k}: peak {d:+.2} dB at {w:.4} omega_c (target {soll_db:+.2} dB at {soll_w})");
            assert!((d - soll_db).abs() <= 0.5, "k={k} cutoff {cutoff}: {d} dB vs {soll_db}");
            assert!((w / soll_w - 1.0).abs() <= 0.02, "k={k} cutoff {cutoff}: w {w} vs {soll_w}");
        }
    }
    // at a low cutoff the warp is negligible: the peak also sits at 1.136 * omega_c in plain Hz (omega_c = cutoff * OMEGA_C_JE_CUTOFF)
    let cutoff = 100.0f32;
    let a = 1e-3f32;
    let h = impuls(cutoff, (15.0 / K_MAX) as f32, a, 32_768);
    let fc = cutoff as f64 * OMEGA_C_JE_CUTOFF;
    let (mut best, mut fb) = (0.0, 0.0);
    let mut f = 0.8 * fc;
    while f < 1.4 * fc {
        let m = betrag(dft(&h, f, a as f64));
        if m > best { best = m; fb = f; }
        f += 0.5;
    }
    assert!((fb / fc / 1.136 - 1.0).abs() < 0.02, "plain-Hz peak at {} omega_c", fb / fc);
    // negative control: the same measurement refuses a wrong target (a Moog ladder would peak elsewhere)
    assert!(((fb / fc) / 1.107 - 1.0).abs() > 0.02, "Moog-G1 peak (1.107) must be distinguishable from 1.136");
}

/// DC gain 1 / (1 + k).
#[test]
fn dc_verstaerkung() {
    for k in [0.0f64, 5.0, 10.0, 15.0] {
        let a = 1e-3f32;
        let h = impuls(200.0, (k / K_MAX) as f32, a, 32_768);
        let dc = betrag(dft(&h, 0.0, a as f64));
        let ist = db(dc);
        let soll = db(1.0 / (1.0 + k));
        eprintln!("k={k}: DC gain {ist:+.2} dB (target {soll:+.2})");
        assert!((ist - soll).abs() <= 0.3, "k={k}: {ist} vs {soll}");
    }
    // k = 10: -20.8 dB, the "bass loss" of the report
    let a = 1e-3f32;
    let dc = db(betrag(dft(&impuls(200.0, (10.0 / K_MAX) as f32, a, 32_768), 0.0, a as f64)));
    assert!((dc + 20.8).abs() < 0.3, "{dc}");
}

/// -3 dB point at k = 0 sits at 0.435 * cutoff, exactly where the old Moog ladder had it (brightness parity); slope steps of appendix A2.
#[test]
fn minus_3db_und_flankensteilheit() {
    for cutoff in [100.0f32, 500.0, 2000.0] {
        // amplitude 0.5: with k = 0 only the first sample passes the tanh, so the response is exactly linear; normalise by tanh(a)
        let a = 0.5f32;
        let h = impuls(cutoff, 0.0, a, 16_384);
        let ne = (a as f64).tanh();
        let f3 = f_minus_3db(cutoff);
        let bei_f3 = db(betrag(dft(&h, f3, ne)));
        eprintln!("cutoff {cutoff} Hz: -3 dB point at {f3:.2} Hz = {:.4} * cutoff, |H| there {bei_f3:+.3} dB (target -3.01)", f3 / cutoff as f64);
        assert!((bei_f3 + 3.01).abs() < 0.1, "{bei_f3}");
        assert!((f_von_w(C_MINUS_3DB, cutoff) / f3 - 1.0).abs() < 1e-9);
        if cutoff <= 500.0 { assert!((f3 / cutoff as f64 / 0.435 - 1.0).abs() < 0.01, "0.435 * cutoff: {f3}"); }
        if cutoff == 100.0 {
            let m = |w: f64| db(betrag(dft(&h, f_von_w(w, cutoff), ne)));
            for (w1, w2, soll) in [(1.0, 2.0, -12.5), (2.0, 4.0, -17.5), (4.0, 8.0, -21.4), (8.0, 16.0, -23.3), (16.0, 32.0, -23.9)] {
                let ist = m(w2) - m(w1);
                eprintln!("slope {w1}->{w2} omega_c: {ist:+.2} dB (target {soll:+.1})");
                assert!((ist - soll).abs() <= 0.5, "{w1}->{w2}: {ist} vs {soll}");
            }
            // negative control: 18 dB/oct (what the "first pole one octave higher" misreading would give) is clearly off
            assert!((m(32.0) - m(16.0) + 18.0).abs() > 4.0);
            // and the whole k = 0 curve follows the analogue |H_tb| to 0.1 dB
            for w in [0.05, 0.126, 0.3, 0.7, 1.0, 1.5, 3.0, 8.0] {
                let soll = db(h_analog(w, 0.0));
                assert!((m(w) - soll).abs() < 0.1, "w={w}: {} vs {soll}", m(w));
            }
        }
    }
}

/// Brightness parity: the old Moog ladder (`MoogLadder`) is -3 dB at the very same frequency as the new ladder at k = 0.
#[test]
fn minus_3db_wie_der_alte_moog() {
    for cutoff in [100.0f32, 500.0, 2000.0, 5000.0] {
        let a = 0.5f32;
        let ne = (a as f64).tanh();
        let mut m = MoogLadder::default();
        let h: Vec<f64> = (0..16_384).map(|i| m.prozess(if i == 0 { a } else { 0.0 }, cutoff, 0.0, SR) as f64).collect();
        let f3 = f_minus_3db(cutoff);
        let alt = db(betrag(dft(&h, f3, ne)));
        let neu = db(betrag(dft(&impuls(cutoff, 0.0, a, 16_384), f3, ne)));
        eprintln!("cutoff {cutoff} Hz, at {f3:.1} Hz: Moog {alt:+.3} dB, 303 ladder {neu:+.3} dB (both -3.01)");
        assert!((alt + 3.01).abs() < 0.1 && (neu + 3.01).abs() < 0.1, "{alt} {neu}");
    }
}

/// omega_c stays below 0.49 sr: the cutoff clamps at 6790.7 Hz (48 kHz); the cutoff knob (5000 Hz) stays below it, only modulation reaches it.
#[test]
fn cutoff_klemme() {
    let m = cutoff_max(SR);
    eprintln!("cutoff clamp {m} Hz; omega_c at the clamp {} Hz = {} sr; cutoff knob max {}", m as f64 * OMEGA_C_JE_CUTOFF, m as f64 * OMEGA_C_JE_CUTOFF / SR as f64, defs()[CUTOFF].wert(1.0));
    assert!((m - 6790.66).abs() < 0.1);
    assert!((m as f64 * OMEGA_C_JE_CUTOFF / SR as f64 - 0.49).abs() < 1e-4);
    assert!(defs()[CUTOFF].wert(1.0) < m, "the knob range does not reach the clamp");
    let lauf = |c: f32| { let mut l = Ladder::default(); (0..2000).map(|i| l.prozess(if i % 97 == 0 { 0.3 } else { 0.0 }, c, 0.5, SR)).collect::<Vec<f32>>() };
    assert_eq!(lauf(m), lauf(m * 3.0), "above the clamp nothing changes");
    assert_ne!(lauf(m * 0.9), lauf(m), "just below the clamp it still opens");
}

/// Makeup sqrt(1 + k): 0 dB at reso 0, the old Moog level profile at reso 0.5 / 1.
#[test]
fn ausgleich_sqrt_1_plus_k() {
    assert_eq!(ausgleich(0.0), 1.0);
    assert_eq!(ausgleich(f32::NAN), 1.0);
    for (reso, soll_db) in [(0.5f32, 9.8), (1.0, 12.6)] {
        let ist = db(ausgleich(reso) as f64);
        eprintln!("makeup at reso {reso}: {ist:+.2} dB (target {soll_db})");
        assert!((ist - soll_db).abs() < 0.1);
        assert!((ausgleich(reso) as f64 - (1.0 + k_von_reso(reso)).sqrt()).abs() < 1e-6);
    }
}

const ACID: [(u8, bool, bool); 16] = [
    (36, true, false), (36, false, false), (48, false, false), (36, false, false),
    (39, true, false), (36, false, false), (43, false, true), (41, true, false),
    (36, false, false), (36, true, false), (48, false, false), (46, false, false),
    (36, false, false), (39, false, false), (43, true, false), (36, false, false),
];

/// Peak and RMS of the acid line (as examples/acid_wav.rs: 128 BPM 16ths, four times, cutoff 500 Hz, env mod 0.6) through any voice.
fn acid(reso: f32, an: &mut dyn FnMut(u8, f32, bool), aus: &mut dyn FnMut(), pro: &mut dyn FnMut(&StimmParams) -> f32) -> (f32, f64) {
    let p = StimmParams { rechteck: false, cutoff: 500.0, resonanz: reso, env_mod: 0.6, decay_s: 0.6, accent: 0.6, tune: 0.0 };
    let schritt = (SR * 60.0 / 128.0 / 4.0).round() as usize;
    let (mut spitze, mut e, mut n) = (0f32, 0f64, 0usize);
    let mut nimm = |y: f32| { spitze = spitze.max(y.abs()); e += (y as f64).powi(2); n += 1; };
    for _ in 0..4 {
        for (i, &(note, akzent, slide)) in ACID.iter().enumerate() {
            an(note, if akzent { 1.0 } else { 0.7 }, slide);
            let offen = if ACID[(i + 1) % 16].2 { schritt } else { schritt * 6 / 10 };
            for _ in 0..offen { nimm(pro(&p)); }
            aus();
            for _ in offen..schritt { nimm(pro(&p)); }
        }
    }
    (spitze, (e / n as f64).sqrt())
}

/// Level of the acid line: within +-2 dB of the old Moog voice (the W1 reference voice) at reso 0.4 / 0.6 / 0.8.
#[test]
fn pegel_wie_der_alte_moog() {
    for reso in [0.4f32, 0.6, 0.8] {
        let mut a = StimmeW1::default();
        let alt = { let a = std::cell::RefCell::new(&mut a); acid(reso, &mut |n, v, s| a.borrow_mut().an(n, v, s), &mut || a.borrow_mut().aus(), &mut |p| a.borrow_mut().prozess(p, SR)) };
        let mut n = Stimme::default();
        let neu = { let n = std::cell::RefCell::new(&mut n); acid(reso, &mut |no, v, s| n.borrow_mut().an(no, v, s), &mut || n.borrow_mut().aus(), &mut |p| n.borrow_mut().prozess(p, SR)) };
        let (dp, dr) = (db(neu.0 as f64 / alt.0 as f64), db(neu.1 / alt.1));
        eprintln!("acid line reso {reso}: old peak {:.4} rms {:.2} dB | new peak {:.4} rms {:.2} dB | diff peak {dp:+.2} dB, rms {dr:+.2} dB",
                  alt.0, db(alt.1), neu.0, db(neu.1));
        assert!(dp.abs() <= 2.0, "reso {reso}: peak {dp} dB");
        assert!(dr.abs() <= 2.0, "reso {reso}: rms {dr} dB");
    }
    // the W1 reference reproduces the old render: peak 0.356 at reso 0.8 (measured on the old code before the change)
    let mut a = StimmeW1::default();
    let alt = { let a = std::cell::RefCell::new(&mut a); acid(0.8, &mut |n, v, s| a.borrow_mut().an(n, v, s), &mut || a.borrow_mut().aus(), &mut |p| a.borrow_mut().prozess(p, SR)) };
    assert!((alt.0 - 0.356).abs() < 0.002, "{}", alt.0);
}

/// Runs the ladder on a tiny impulse and returns the RMS of (first 20 ms window, last 100 ms window) of `n` samples.
fn nachschwingen(cutoff: f32, reso: f32, n: usize) -> (f64, f64, Vec<f32>) {
    let mut l = Ladder::default();
    let y: Vec<f32> = (0..n).map(|i| l.prozess(if i == 0 { 1e-3 } else { 0.0 }, cutoff, reso, SR)).collect();
    let rms = |s: &[f32]| (s.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / s.len() as f64).sqrt();
    let w = SR as usize / 50;
    (rms(&y[..w]), rms(&y[n - SR as usize / 10..]), y)
}

/// Self-oscillation: k = 0.98 * 17 decays, k = 1.02 * 17 sustains (and reso = 1 sings, k = 17.34).
#[test]
fn selbstschwingung() {
    let cutoff = 400.0f32; // omega_c = 1.39 kHz: the edge poles decay / grow with sigma = 0.006 omega_c, 52 / s
    let reso_k = |k: f64| (k / K_MAX) as f32;
    let (anfang, ende, _) = nachschwingen(cutoff, reso_k(0.98 * K_SELBST), 96_000);
    eprintln!("k = 0.98 * 17: rms first 20 ms {anfang:.3e}, last 100 ms {ende:.3e}");
    assert!(ende < 1e-6 * anfang.max(1e-12) || ende < 1e-9, "k = 0.98 * 17 must decay: {anfang:e} -> {ende:e}");
    let (_, ende_hoch, y) = nachschwingen(cutoff, reso_k(1.02 * K_SELBST), 96_000);
    eprintln!("k = 1.02 * 17: rms last 100 ms {ende_hoch:.3e}");
    assert!(ende_hoch > 1e-3, "k = 1.02 * 17 must sustain: {ende_hoch}");
    let rms = |s: &[f32]| (s.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / s.len() as f64).sqrt();
    let (vorletzt, letzt) = (rms(&y[y.len() - 9_600..y.len() - 4_800]), rms(&y[y.len() - 4_800..]));
    assert!((vorletzt / letzt - 1.0).abs() < 0.05, "steady limit cycle (tanh), not still growing or dying: {vorletzt} {letzt}");
    assert!(y.iter().all(|v| v.is_finite() && v.abs() < 50.0), "tanh keeps the oscillation bounded");
    // frequency of the oscillation: edge frequency 1.189 omega_c (the loop is slightly past the edge, tanh limits the amplitude)
    let tail = &y[y.len() - 9_600..];
    let mut up = Vec::new();
    for i in 1..tail.len() { if tail[i - 1] < 0.0 && tail[i] >= 0.0 { up.push(i as f64 - tail[i] as f64 / (tail[i] - tail[i - 1]) as f64); } }
    let f = (up.len() - 1) as f64 * SR as f64 / (up[up.len() - 1] - up[0]);
    let w = w_von_f(f, cutoff);
    eprintln!("oscillation at {f:.1} Hz = {w:.4} omega_c (target 1.189)");
    assert!((w / 1.189 - 1.0).abs() < 0.03, "{w}");
    // reso = 1 is 2 % past the edge: still sings
    let (_, ende_eins, _) = nachschwingen(cutoff, 1.0, 96_000);
    assert!(ende_eins > 1e-3, "reso 1.0 sings: {ende_eins}");
    // and a lower resonance does not
    let (_, ende_mitte, _) = nachschwingen(cutoff, 0.5, 96_000);
    assert!(ende_mitte < 1e-9, "reso 0.5 decays: {ende_mitte}");
}

#[test]
fn ladder_bleibt_endlich_und_faengt_sich() {
    let mut l = Ladder::default();
    // NaN input: the guard resets the state and the next samples are finite and zero again
    assert_eq!(l.prozess(f32::NAN, 500.0, 0.8, SR), 0.0);
    assert_eq!(l.prozess(0.0, 500.0, 0.8, SR), 0.0);
    // NaN cutoff / resonance and absurd values do not blow up
    for (c, r) in [(f32::NAN, 0.5), (500.0, f32::NAN), (1e9, 1.0), (-5.0, 2.0), (5000.0, 1.0), (20.0, 1.0)] {
        let mut l = Ladder::default();
        for i in 0..20_000 {
            let x = 0.5 * (((i * 7919) % 1000) as f32 / 500.0 - 1.0);
            let y = l.prozess(x, c, r, SR);
            assert!(y.is_finite() && y.abs() < 100.0, "cutoff {c} reso {r} sample {i}: {y}");
        }
    }
}

// ---------------------------------------------------------------- voice: accent, VCA, slide

fn render(st: &mut Stimme, p: &StimmParams, n: usize) { for _ in 0..n { st.prozess(p, SR); } }

/// Maximum cutoff during one note: on at the start, `halten_ms` held, then released; returns the max of `cutoff_ist` over `dauer_ms`.
fn note_spitze(st: &mut Stimme, p: &StimmParams, vel: f32, halten_ms: f32, dauer_ms: f32) -> f32 {
    st.an(45, vel, false);
    let mut m = 0.0f32;
    for i in 0..(dauer_ms * SR / 1000.0) as usize {
        if i == (halten_ms * SR / 1000.0) as usize { st.aus(); }
        st.prozess(p, SR);
        m = m.max(st.cutoff_ist());
    }
    m
}

/// The sweep circuit: tau 147 ms charging (while an accented note is held), 100 ms discharging.
#[test]
fn accent_sweep_zeitkonstanten() {
    let p = StimmParams { cutoff: 300.0, env_mod: 0.0, accent: 1.0, ..StimmParams::default() };
    let mut st = Stimme::default();
    st.an(45, 1.0, false);
    render(&mut st, &p, (0.147 * SR as f32) as usize);
    let geladen = st.sweep_ist();
    eprintln!("sweep after 147 ms of accent: {geladen:.4} (target 0.632)");
    assert!((geladen - 0.632).abs() < 0.02, "{geladen}");
    assert_eq!((SWEEP_LADEN_S, SWEEP_ENTLADEN_S), (0.147, 0.100));
    st.aus();
    render(&mut st, &p, (0.100 * SR as f32) as usize);
    let rest = st.sweep_ist() / geladen;
    eprintln!("sweep 100 ms after release: {rest:.4} of the charge (target 0.368)");
    assert!((rest - 0.368).abs() < 0.015, "{rest}");
    // negative control: normal notes never charge the sweep
    let mut n = Stimme::default();
    n.an(45, 0.5, false);
    render(&mut n, &p, 24_000);
    assert_eq!(n.sweep_ist(), 0.0);
}

/// The most important 303 test: two accents 100 ms apart build the second cutoff peak higher; 500 ms apart there is no build-up.
#[test]
fn accent_aufbau() {
    let p = StimmParams { cutoff: 300.0, env_mod: 0.0, accent: 1.0, ..StimmParams::default() };
    let abstand = |ms: f32| {
        let mut st = Stimme::default();
        let erste = note_spitze(&mut st, &p, 1.0, 60.0, ms);
        let zweite = note_spitze(&mut st, &p, 1.0, 60.0, ms);
        (erste, zweite)
    };
    let (e1, z1) = abstand(100.0);
    eprintln!("accents 100 ms apart: first peak {e1:.1} Hz, second {z1:.1} Hz (ratio {:.3})", z1 / e1);
    assert!(z1 > e1 * 1.1, "second accent peak must be higher: {e1} -> {z1}");
    let (e5, z5) = abstand(500.0);
    eprintln!("accents 500 ms apart: first peak {e5:.1} Hz, second {z5:.1} Hz (ratio {:.3})", z5 / e5);
    assert!(z5 < e5 * 1.01 && z5 >= e5 * 0.99, "no build-up at 500 ms: {e5} -> {z5}");
    // also with the filter envelope on (env mod 0.5): the second peak at 100 ms is higher at the end of the note than the first
    let pe = StimmParams { env_mod: 0.5, ..p };
    let mut st = Stimme::default();
    st.an(45, 1.0, false);
    render(&mut st, &pe, (0.06 * SR) as usize);
    let c1 = st.cutoff_ist();
    st.aus();
    render(&mut st, &pe, (0.04 * SR) as usize);
    st.an(45, 1.0, false);
    render(&mut st, &pe, (0.06 * SR) as usize);
    let c2 = st.cutoff_ist();
    assert!(c2 > c1, "cutoff 60 ms into the second accent is higher than 60 ms into the first: {c1} -> {c2}");
}

/// Accent forces the filter envelope to the shortest decay of the knob (DECAY_MIN_S, the lower end of the decay range), whatever the knob says.
#[test]
fn accent_erzwingt_kuerzeste_decay() {
    assert_eq!(defs()[DECAY].wert(0.0), DECAY_MIN_S);
    let cutoff = 300.0f32;
    // accent knob 0 so that the cutoff shows only the filter envelope: cutoff = base * 2^(4 * env_mod * env)
    let env_bei = |decay_s: f32, vel: f32, ms: f32| {
        let p = StimmParams { cutoff, env_mod: 0.5, accent: 0.0, decay_s, ..StimmParams::default() };
        let mut st = Stimme::default();
        st.an(45, vel, false);
        render(&mut st, &p, (ms * SR / 1000.0) as usize);
        ((st.cutoff_ist() / cutoff) as f64).log2() / 2.0
    };
    let soll = (-6.907_755 * 0.1 / DECAY_MIN_S as f64).exp();
    for knopf in [DECAY_MIN_S, 0.6, 2.0] {
        let ist = env_bei(knopf, 1.0, 100.0) as f64;
        eprintln!("accented note, decay knob {knopf} s: envelope 100 ms after the attack {ist:.4} (target {soll:.4})");
        assert!((ist / soll - 1.0).abs() < 0.02, "knob {knopf}: {ist} vs {soll}");
    }
    // negative control: without accent the knob counts (2.0 s decays far slower)
    let ohne = env_bei(2.0, 0.5, 100.0) as f64;
    assert!(ohne > 0.6, "non-accented note at decay 2.0 s is still open: {ohne}");
}

/// VCA: normal note 3 ms attack without the original's 4 ms delay (deliberate, grid timing; see huellkurve.rs); accent: RC rise
/// with tau = 1.55 ms.
#[test]
fn vca_verzoegerung_anstieg() {
    let p = StimmParams::default();
    let kurve = |vel: f32| {
        let mut st = Stimme::default();
        st.an(45, vel, false);
        (0..480).map(|_| { st.prozess(&p, SR); st.vca_ist() }).collect::<Vec<f32>>()
    };
    let ms = |t: f32| (t * SR / 1000.0) as usize - 1; // value after the sample that ends at t ms
    let normal = kurve(0.5);
    eprintln!("normal VCA at 0.1/1.5/3.1 ms: {:.3} {:.3} {:.3}", normal[ms(0.1)], normal[ms(1.5)], normal[ms(3.1)]);
    assert_eq!((VCA_VERZOEGERUNG_S, VCA_ANSTIEG_S), (0.0, 0.003));
    assert!(normal[0] > 0.0, "no delay: the first sample already opens the VCA: {}", normal[0]);
    assert!((normal[ms(1.5)] - 0.5).abs() < 0.06, "half way through the 3 ms attack: {}", normal[ms(1.5)]);
    assert!(normal[ms(3.1)] > 0.97, "attack done after 3 ms: {}", normal[ms(3.1)]);
    assert!(normal.windows(2).all(|w| w[1] >= w[0]), "monotonic");
    // accent: 63.2 % after 1.55 ms, faster than the normal note (63.2 % of the linear ramp at 1.9 ms)
    let akzent = kurve(1.0);
    let t63 = |k: &[f32]| k.iter().position(|v| *v >= 0.632).unwrap() as f32 / SR * 1000.0;
    eprintln!("accent VCA: 63.2 % after {:.3} ms (target {} ms), normal {:.3} ms", t63(&akzent), VCA_AKZENT_TAU_S * 1000.0, t63(&normal));
    assert!((t63(&akzent) / (VCA_AKZENT_TAU_S * 1000.0) - 1.0).abs() < 0.1, "{}", t63(&akzent));
    assert!(t63(&akzent) < t63(&normal), "the accent rises faster than the normal note");
}

/// Slide: constant time, exponential in pitch (CV): 63.2 % of the semitone distance after 60 ms for 1 and 12 semitones, up and down.
#[test]
fn slide_konstante_zeit() {
    let p = StimmParams { cutoff: 3000.0, env_mod: 0.0, ..StimmParams::default() };
    let st_von_hz = |hz: f32| 69.0 + 12.0 * (hz as f64 / 440.0).log2();
    for (von, nach) in [(45u8, 46u8), (45, 57), (57, 45), (45, 39)] {
        let mut st = Stimme::default();
        st.an(von, 0.6, false);
        render(&mut st, &p, 9_600);
        st.an(nach, 0.6, true);
        let (a, b) = (von as f64, nach as f64);
        let mut t63 = None;
        let mut verlauf = Vec::new();
        for i in 0..24_000 {
            st.prozess(&p, SR);
            let anteil = (st_von_hz(st.tonhoehe_hz()) - a) / (b - a);
            if i % 480 == 479 { verlauf.push(anteil); }
            if t63.is_none() && anteil >= 0.632 { t63 = Some((i + 1) as f32 / SR); }
        }
        let t63 = t63.unwrap();
        eprintln!("slide {von} -> {nach}: 63.2 % after {:.2} ms (target {} ms)", t63 * 1000.0, SLIDE_S * 1000.0);
        assert!((t63 / SLIDE_S - 1.0).abs() <= 0.05, "{von}->{nach}: {t63}");
        // exponential, not a linear ramp: 48.7 % after 40 ms, 95.0 % after 180 ms = 3 tau (a linear ramp would be far off)
        assert!(verlauf[3] > 0.45 && verlauf[3] < 0.55, "40 ms: {}", verlauf[3]);
        assert!((verlauf[17] - 0.950).abs() < 0.01, "180 ms is 3 tau = 95.0 %: {}", verlauf[17]);
    }
    // negative control: a slide-less retrigger jumps at once
    let mut st = Stimme::default();
    st.an(45, 0.6, false);
    render(&mut st, &p, 9_600);
    st.an(57, 0.6, false);
    st.prozess(&p, SR);
    assert!((st.tonhoehe_hz() - 220.0).abs() < 0.5);
}
