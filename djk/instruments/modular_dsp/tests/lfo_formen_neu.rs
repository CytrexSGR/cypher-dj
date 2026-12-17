//! `lfo` extension of the RAWLINE machine (task 7, spec 2.6, spec row 8, D9):
//!   * forms 10 `duck`, 11 `duck_weich`, 12 `chop4`, 13 `chop4_fall`, 14 `kurve` by formula (the ramps of the chop forms are 1 ms),
//!   * the input `spiegel` (0/1): the phase runs as 1 - phi, the shape is time-reversed; absent = 0 = the old path, bit for bit,
//!   * `bl` 1 keeps the jump of `duck` and `kurve` band-limited, also mirrored; the forms with ramps need nothing more,
//!   * the form limit is 14 (translation refuses 15), forms 0..9 and a graph without the new input are unchanged.
//! Run: cargo test -p baukasten_dsp --test lfo_formen_neu -- --nocapture
mod pruefstand_common;
use baukasten_dsp::lfo::{form_aus, Lfo, FORMEN};
use baukasten_dsp::{uebersetze, Programm};
use pruefstand_common::{db, fft};

const SR: f32 = 48_000.0;
/// 46.875 Hz at 48 kHz = 1024 samples per period, exact in binary
const RATE_1024: f32 = 46.875;
/// 120 BPM = 2 beats per second
const BPS: f64 = 2.0 / 48_000.0;
/// 1 ms at 48 kHz
const MS: usize = 48;

fn frac(x: f64) -> f64 { x - x.floor() }

/// The spec formulas of 2.6 (ideal, without the ramps); `t` in 0..1.
fn soll(form: u8, t: f64) -> f64 {
    match form {
        10 => if t < 0.5 { -1.0 + 2.0 * (1.0 - (1.0 - 2.0 * t).powi(2)) } else { 1.0 },
        11 => {
            let duck = |t: f64| if t < 0.5 { -1.0 + 2.0 * (1.0 - (1.0 - 2.0 * t).powi(2)) } else { 1.0 };
            if t < 0.02 { 1.0 + (duck(0.02) - 1.0) * 0.5 * (1.0 - (std::f64::consts::PI * t / 0.02).cos()) } else { duck(t) }
        }
        12 => if frac(4.0 * t) < 0.5 { 1.0 } else { -1.0 },
        13 => 1.0 - 2.0 * frac(4.0 * t),
        14 => -1.0 + 2.0 * t * t,
        _ => panic!("form {form}"),
    }
}

/// The wave at beat phase `t`: the phase is primed one sample step below `t`, so the ramp width of the chop forms is that of a slow LFO.
fn wert_bei(form: u8, t: f32, spiegel: bool) -> f32 {
    let mut l = Lfo::neu(0);
    l.bei_phase_sp((t - 1e-6).max(0.0), form, false, spiegel);
    l.bei_phase_sp(t, form, false, spiegel)
}

#[test]
fn the_form_limit_is_14() {
    assert_eq!(FORMEN, 15);
    assert_eq!(form_aus(14.4), 14);
    assert_eq!(form_aus(99.0), 14);
    assert_eq!(form_aus(9.0), 9);
}

#[test]
fn forms_10_to_14_follow_the_formulas_at_64_phases() {
    for form in 10u8..=14 {
        let mut worst = 0.0f64;
        for i in 0..64 {
            // half a step off the grid: 4 phi hits the edges of the chop forms exactly on the grid
            let t = (i as f64 + 0.37) / 64.0;
            let ist = f64::from(wert_bei(form, t as f32, false));
            worst = worst.max((ist - soll(form, t)).abs());
            assert!((ist - soll(form, t)).abs() <= 1e-4, "form {form} at t = {t}: {ist}, expected {}", soll(form, t));
        }
        println!("MESS form {form}: worst deviation from the formula {worst:.2e}");
    }
}

#[test]
fn the_ramps_of_chop4_and_chop4_fall_last_one_millisecond() {
    // 1 Hz: one period = 48000 samples, one chop = 12000 samples, a ramp of 1 ms = 48 samples
    for (form, kanten) in [(12u8, 8usize), (13, 4)] {
        let mut l = Lfo::neu(0);
        let y: Vec<f32> = (0..48_000).map(|_| l.sample(1.0, form, false, SR)).collect();
        // the first period starts mid-ramp-free; count the samples that are on a ramp: not at the +-1 plateaus (form 12) / not on the slope (form 13)
        let auf_rampe: Vec<usize> = (1..y.len())
            .filter(|&i| (y[i] - y[i - 1]).abs() > if form == 12 { 0.01 } else { 0.01 + 2.0 / 12_000.0 })
            .collect();
        println!("MESS form {form}: {} ramp samples in one period", auf_rampe.len());
        assert!(!auf_rampe.is_empty(), "form {form}: the edges are ramps, not nothing");
        assert!(auf_rampe.len() <= kanten * (MS + 1), "form {form}: ramps of at most 1 ms, got {} ramp samples for {kanten} edges", auf_rampe.len());
        assert!(auf_rampe.len() >= kanten * (MS - 2), "form {form}: ramps of about 1 ms, got {} ramp samples for {kanten} edges", auf_rampe.len());
        assert!(y.iter().all(|v| (-1.0..=1.0).contains(v)), "form {form}: stays in -1..1");
        // no step larger than a ramp step (2 / 48 for a full-height ramp)
        let groesster = y.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
        assert!(groesster < 2.0 / (MS as f32 - 1.0), "form {form}: largest step {groesster}");
    }
}

#[test]
fn duck_weich_has_no_click_and_duck_has_one() {
    let groesster = |form: u8| {
        let mut l = Lfo::neu(0);
        let y: Vec<f32> = (0..2048).map(|_| l.sample(RATE_1024, form, false, SR)).collect();
        y.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max)
    };
    assert!(groesster(10) > 1.9, "duck jumps by 2 at the start of the period");
    assert!(groesster(11) < 0.2, "duck_weich: largest step {}", groesster(11));
}

#[test]
fn spiegel_runs_the_shape_backwards() {
    // exact period of 1024 samples: sample i of the mirrored run is sample (1024 - i) mod 1024 of the plain run
    for form in [0u8, 1, 3, 10, 11, 14] {
        let (mut a, mut b) = (Lfo::neu(0), Lfo::neu(0));
        let y: Vec<f32> = (0..1024).map(|_| a.sample_sp(RATE_1024, form, false, 0.0, false, false, SR)).collect();
        let m: Vec<f32> = (0..1024).map(|_| b.sample_sp(RATE_1024, form, false, 0.0, false, true, SR)).collect();
        for i in 0..1024 {
            assert!((m[i] - y[(1024 - i) % 1024]).abs() <= 1e-5, "form {form} sample {i}: {} against {}", m[i], y[(1024 - i) % 1024]);
        }
    }
    // spec: duck becomes a swell, kurve falls
    assert!((wert_bei(14, 0.25, true) - soll(14, 0.75) as f32).abs() <= 1e-5);
    assert!(wert_bei(14, 0.1, true) > wert_bei(14, 0.9, true), "kurve falls when mirrored");
    assert!(wert_bei(10, 0.99, true) < -0.9, "duck mirrored ends at its low point, the swell comes after the jump");
}

#[test]
fn spiegel_in_beat_mode_follows_the_same_rule() {
    for form in [10u8, 14] {
        let (mut a, mut b) = (Lfo::neu(0), Lfo::neu(0));
        let _ = (a.bei_phase_sp(0.0, form, false, false), b.bei_phase_sp(0.0, form, false, true));
        for i in 1..512u32 {
            let t = i as f32 / 512.0;
            let (x, y) = (a.bei_phase_sp(t, form, false, false), b.bei_phase_sp(1.0 - t.min(0.999_999), form, false, true));
            assert!((x - y).abs() <= 1e-4, "form {form} at t = {t}: {x} against {y}");
        }
    }
}

// ------------------------------------------------------------------------------------------------ bl

const N: usize = 65_536;
const M: usize = 2731;
fn rate_2k() -> f32 { M as f32 * 375.0 / 512.0 }

fn alias_linie(form: u8, bl: bool, spiegel: bool) -> f64 {
    let mut l = Lfo::neu(0);
    let y: Vec<f64> = (0..N).map(|_| l.sample_sp(rate_2k(), form, false, 0.0, bl, spiegel, SR) as f64).collect();
    let s = fft(&y);
    (1..N / 2).filter(|k| k % M != 0).map(|k| db(2.0 * s[k].norm() / N as f64)).fold(f64::NEG_INFINITY, f64::max)
}

#[test]
fn bl_keeps_the_jump_of_duck_and_kurve_band_limited_also_mirrored() {
    for (form, name) in [(10u8, "duck"), (14, "kurve")] {
        for spiegel in [false, true] {
            let an = alias_linie(form, true, spiegel);
            let aus = alias_linie(form, false, spiegel);
            println!("MESS {name} spiegel {spiegel}: alias line {an:.1} dBFS with bl, {aus:.1} dBFS without");
            // the jump and the kink at phase 0 are corrected; the curvature steps (duck at 0.5) are not: -55 dBFS, 30 dB under the plain edge
            assert!(an < -55.0 && an < aus - 25.0, "{name} mirrored {spiegel}: alias line with bl {an} dBFS");
            assert!(aus > -50.0, "{name} mirrored {spiegel}: negative control, the jump aliases at {aus} dBFS");
        }
    }
}

#[test]
fn bl_leaves_the_forms_with_ramps_alone() {
    for form in [11u8, 12, 13] {
        for spiegel in [false, true] {
            let (mut a, mut b) = (Lfo::neu(2), Lfo::neu(2));
            for i in 0..20_000 {
                let x = a.sample_sp(1234.5, form, false, 0.0, false, spiegel, SR);
                let y = b.sample_sp(1234.5, form, false, 0.0, true, spiegel, SR);
                assert_eq!(x.to_bits(), y.to_bits(), "form {form} spiegel {spiegel} sample {i}");
            }
        }
    }
}

// ------------------------------------------------------------------------------------------------ null: the old path

#[test]
fn spiegel_off_is_bit_identical_to_the_old_entry_points() {
    for form in 0u8..=14 {
        let (mut a, mut b) = (Lfo::neu(3), Lfo::neu(3));
        for i in 0..60_000usize {
            let rate = [0.3f32, 5.0, 440.0, 3000.0][(i / 4093) % 4];
            let (x, y) = (a.sample_ex(rate, form, i % 30_011 == 0, 0.1, true, SR), b.sample_sp(rate, form, i % 30_011 == 0, 0.1, true, false, SR));
            assert_eq!(x.to_bits(), y.to_bits(), "form {form} sample {i}");
        }
        let (mut a, mut b) = (Lfo::neu(1), Lfo::neu(1));
        for i in 0..20_000usize {
            let t = frac(i as f64 * 0.000_313_7) as f32;
            assert_eq!(a.bei_phase_ex(t, form, true).to_bits(), b.bei_phase_sp(t, form, true, false).to_bits(), "beat form {form} sample {i}");
        }
    }
}

// ------------------------------------------------------------------------------------------------ graphs

fn graph(werte: &str, extra: &str, kanten: &str) -> String {
    let kopf = format!(r#"{{"format":"baukasten/2","name":"l","stimmen":1,"knoten":[{{"id":"l","art":"lfo"{werte}}},{{"id":"o","art":"ausgang"}}{extra}],"#);
    kopf + &format!(r#""kanten":[{{"von":"l.aus","nach":"o.x"}}{kanten}]}}"#)
}

fn lade(g: &str) -> Programm { uebersetze(g, SR).unwrap_or_else(|e| panic!("{g}: {e:?}")) }

fn spiele(p: &mut Programm, n: usize, mut vor: impl FnMut(&mut Programm, usize)) -> Vec<f32> {
    (0..n).map(|i| { p.setze_takt(i as f64 * BPS, BPS); vor(p, i); p.sample_stereo().0 }).collect()
}

fn gleich(a: &[f32], b: &[f32]) -> bool { a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits()) }

#[test]
fn row_8_form_12_with_takt_4_gives_four_windows_per_bar_at_120_bpm() {
    // 120 BPM, takt 4 beats = one bar = 96000 samples; chop4 = four high windows per bar, a rise every 24000 samples
    let mut p = lade(&graph(r#","form":12,"takt":4"#, "", ""));
    let y = spiele(&mut p, 96_000, |_, _| {});
    // from sample 1: the very first sample of a beat run has no phase step yet (hard edge), the ramp starts one sample later
    let fenster = (1..y.len()).filter(|&i| y[i] > 0.0 && y[i - 1] <= 0.0).count();
    println!("MESS row 8: {fenster} high windows in one bar");
    assert_eq!(fenster, 4, "four high windows per bar");
    let hoch = (0..y.len()).filter(|&i| y[i] > 0.0).count();
    assert!((hoch as i64 - 48_000).abs() < 100, "half of the bar is high: {hoch}");
    // the next bar repeats
    let mut p = lade(&graph(r#","form":12,"takt":4"#, "", ""));
    let z = spiele(&mut p, 192_000, |_, _| {});
    assert!(z[1_000..96_000].iter().zip(&z[97_000..]).all(|(a, b)| (a - b).abs() < 1e-3), "the second bar repeats the first");
}

fn regler(id: &str, nr: usize, min: f64, max: f64) -> String { format!(r#",{{"id":"{id}","art":"regler","nr":{nr},"min":{min},"max":{max}}}"#) }

#[test]
fn spiegel_input_in_a_graph_free_run_and_beat_mode() {
    // value 0 on the input = no input = the old render
    let ohne = graph(&format!(r#","form":14,"rate":{RATE_1024}"#), "", "");
    let mit = graph(&format!(r#","form":14,"rate":{RATE_1024}"#), &regler("k", 1, 0.0, 1.0), r#",{"von":"k.aus","nach":"l.spiegel"}"#);
    let (mut a, mut b) = (lade(&ohne), lade(&mit));
    let (x, y) = (spiele(&mut a, 4096, |_, _| {}), spiele(&mut b, 4096, |p, _| p.setze_regler(1, 0.0)));
    assert!(gleich(&x, &y), "spiegel at 0 is the old path");
    // value 1 switches at run time: mirrored from the switch on
    let mut c = lade(&mit);
    let z = spiele(&mut c, 4096, |p, i| p.setze_regler(1, if i < 2048 { 0.0 } else { 1.0 }));
    assert!(gleich(&x[..2048], &z[..2048]));
    assert!(!gleich(&x[2048..], &z[2048..]), "mirrored after the switch");
    // fixed value without an edge
    let mut d = lade(&graph(&format!(r#","form":14,"rate":{RATE_1024},"spiegel":1"#), "", ""));
    let w = spiele(&mut d, 2048, |_, _| {});
    let mut l = Lfo::neu(0);
    let s: Vec<f32> = (0..2048).map(|_| l.sample_sp(RATE_1024, 14, false, 0.0, false, true, SR)).collect();
    assert!(gleich(&w, &s), "the graph value is the mirrored LFO");
    // beat mode, takt 1: mirrored run = reversed run
    let mut e = lade(&graph(r#","form":14,"takt":1,"spiegel":1"#, "", ""));
    let mut f = lade(&graph(r#","form":14,"takt":1"#, "", ""));
    let (m, p) = (spiele(&mut e, 24_000, |_, _| {}), spiele(&mut f, 24_000, |_, _| {}));
    for i in [1usize, 100, 6_000, 12_000, 18_000] {
        assert!((m[i] - p[24_000 - i]).abs() < 1e-3, "beat mode sample {i}: {} against {}", m[i], p[24_000 - i]);
    }
}

#[test]
fn translation_accepts_form_14_and_refuses_15_and_a_bad_spiegel() {
    let f = |werte: &str| uebersetze(&graph(werte, "", ""), SR).err();
    for form in 10..=14 {
        assert!(f(&format!(r#","form":{form}"#)).is_none(), "form {form}");
    }
    assert!(f(r#","form":15"#).is_some());
    assert!(f(r#","spiegel":0"#).is_none());
    assert!(f(r#","spiegel":1"#).is_none());
    assert!(f(r#","spiegel":2"#).is_some());
    assert!(f(r#","spiegel":0.5"#).is_some());
}

// ------------------------------------------------------------------------------------------------ dt = 0: no ramp, the plain formula

#[test]
fn chop4_with_a_standing_phase_keeps_the_formula_low_half() {
    // rate 0 in free run: the phase does not move; phase shift 0.15 -> frac(4 phi) = 0.6 -> -1 (the high half is 0.0..0.5)
    let mut l = Lfo::neu(0);
    for i in 0..10 {
        assert_eq!(l.sample_sp(0.0, 12, false, 0.15, false, false, SR), -1.0, "rate 0, sample {i}");
    }
    let mut l = Lfo::neu(0);
    assert_eq!(l.sample_sp(0.0, 12, false, 0.05, false, false, SR), 1.0, "rate 0, high half");
    // beat mode with a standing clock: the same phase again and again (dt = 0)
    let mut l = Lfo::neu(0);
    l.bei_phase_sp(0.15, 12, false, false); // arriving at the phase from 0 is a jump, not a standstill
    for i in 0..10 {
        assert_eq!(l.bei_phase_sp(0.15, 12, false, false), -1.0, "standing clock, sample {i}");
    }
    // chop4_fall at a standing phase: the formula 1 - 2 frac(4 phi)
    let mut l = Lfo::neu(0);
    assert!((l.sample_sp(0.0, 13, false, 0.15, false, false, SR) - (1.0 - 2.0 * 0.6)).abs() < 1e-6);
}

#[test]
fn chop4_in_a_graph_with_a_stopped_host_clock_is_low_in_the_low_half() {
    let mut p = lade(&graph(r#","form":12,"takt":1"#, "", ""));
    // beat 0.15 of a 1-beat period; `setze_takt` ignores bps 0, so the clock creeps by 1e-12 beat per sample: a step of 0 in all but name
    let y: Vec<f32> = (0..200).map(|_| { p.setze_takt(0.15, 1e-12); p.sample_stereo().0 }).collect();
    assert!(y[1..].iter().all(|&v| v == -1.0), "stopped clock in the low half: {:?}", &y[..4]);
}
