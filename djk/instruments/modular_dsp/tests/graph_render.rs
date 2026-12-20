//! The graph_render program (riser sampler, djk/ui/riser/farbe.ts): raw f32 stereo through an effect graph, the knobs of `farbe.json`
//! (k1 high-pass Hz, k2 low-pass Hz, k3 chorus mix, k4 tremolo depth), ramps and the host tempo.
use std::io::Write;
use std::process::{Command, Stdio};

const SR: usize = 48_000;
const FARBE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../ui/riser/farbe.json");

fn lauf_roh(args: &[&str], eingang: &[f32]) -> std::process::Output {
    let mut kind = Command::new(env!("CARGO_BIN_EXE_graph_render")).args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    let roh: Vec<u8> = eingang.iter().flat_map(|x| x.to_le_bytes()).collect();
    let mut stdin = kind.stdin.take().unwrap();
    let schreiber = std::thread::spawn(move || { let _ = stdin.write_all(&roh); });
    let aus = kind.wait_with_output().unwrap();
    schreiber.join().unwrap();
    aus
}

/// The left channel of the output of `graph_render FARBE <args>`.
fn lauf(args: &[&str], eingang: &[f32]) -> Vec<f32> {
    let mut a = vec![FARBE];
    a.extend_from_slice(args);
    let aus = lauf_roh(&a, eingang);
    assert!(aus.status.success(), "{}", String::from_utf8_lossy(&aus.stderr));
    assert_eq!(aus.stdout.len(), eingang.len() * 4, "the same number of frames comes back");
    aus.stdout.chunks_exact(8).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect()
}

fn sinus(sekunden: f64, hz: f64, amp: f32) -> Vec<f32> {
    let n = (sekunden * SR as f64) as usize;
    (0..n).flat_map(|i| { let v = amp * (2.0 * std::f64::consts::PI * hz * i as f64 / SR as f64).sin() as f32; [v, v] }).collect()
}

fn rms(x: &[f32]) -> f64 { (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt() }
fn db(v: f64) -> f64 { 20.0 * v.max(1e-12).log10() }

/// Level in dB re `amp` of every 1 ms block (the peak of the block): the envelope of a 1 kHz sine.
fn huellkurve(l: &[f32], amp: f32) -> Vec<f64> {
    l.chunks(48).filter(|c| c.len() == 48).map(|c| db(c.iter().fold(0f32, |m, v| m.max(v.abs())) as f64 / amp as f64)).collect()
}

/// Number of separate stretches of the envelope below `schwelle` dB.
fn zaehle_dips(h: &[f64], schwelle: f64) -> usize {
    let mut n = 0;
    let mut drin = false;
    for v in h { if *v < schwelle { if !drin { n += 1; } drin = true; } else { drin = false; } }
    n
}

const NEUTRAL: [&str; 4] = ["1=0", "2=1", "3=0", "4=0"];

#[test]
fn neutral_knobs_pass_a_sine_within_half_a_db() {
    let x = sinus(1.0, 1000.0, 0.5);
    let y = lauf(&NEUTRAL, &x);
    let (l_ein, l_aus): (Vec<f32>, Vec<f32>) = (x.chunks(2).map(|c| c[0]).skip(SR / 2).collect(), y[SR / 2..].to_vec());
    let d = (db(rms(&l_aus)) - db(rms(&l_ein))).abs();
    assert!(d < 0.5, "neutral level change {d:.3} dB");
}

#[test]
fn full_tremolo_at_120_bpm_on_a_sixteenth_gives_eight_dips_a_second() {
    let x = sinus(1.0, 1000.0, 0.5);
    let y = lauf(&["bpm=120", "1=0", "2=1", "3=0", "4=1"], &x);
    let h = huellkurve(&y, 0.5);
    assert_eq!(zaehle_dips(&h, -10.0), 8, "dips below -10 dB in one second");
}

#[test]
fn a_ramp_of_the_depth_dips_late_not_early() {
    let x = sinus(4.0, 1000.0, 0.5);
    let y = lauf(&["bpm=120", "1=0", "2=1", "3=0", "4=0:1"], &x);
    let h = huellkurve(&y, 0.5);
    let tief = |von: usize, bis: usize| h[von..bis].iter().cloned().fold(f64::MAX, f64::min);
    assert!(tief(0, 1000) > -3.0, "first second: deepest dip {:.1} dB", tief(0, 1000));
    assert!(tief(3000, 4000) < -20.0, "last second: deepest dip {:.1} dB", tief(3000, 4000));
}

#[test]
fn the_host_beat_places_the_pulses() {
    // beat0 = -2 at 120 bpm: the word (beat 0) is 1 s in, a dip of the 1/16 pulse ends on every grid line, so the envelope repeats every 125 ms
    let x = sinus(1.0, 1000.0, 0.5);
    let a = huellkurve(&lauf(&["bpm=120", "beat0=-2", "1=0", "2=1", "3=0", "4=1"], &x), 0.5);
    let b = huellkurve(&lauf(&["bpm=120", "beat0=0", "1=0", "2=1", "3=0", "4=1"], &x), 0.5);
    assert_eq!(a.len(), b.len());
    let abw = a.iter().zip(&b).filter(|(p, q)| (*p - *q).abs() > 1.0).count();
    assert!(abw <= 2, "a whole number of beats shifts nothing ({abw} blocks differ)");
    let c = huellkurve(&lauf(&["bpm=120", "beat0=-1.9375", "1=0", "2=1", "3=0", "4=1"], &x), 0.5);   // 1/32 of a beat = half a pulse step
    let abw = a.iter().zip(&c).filter(|(p, q)| (*p - *q).abs() > 3.0).count();
    assert!(abw > 100, "a shifted beat moves the pulses ({abw} blocks differ)");
}

#[test]
fn chorus_changes_the_signal_and_keeps_its_level() {
    let x = sinus(1.0, 1000.0, 0.5);
    let n = lauf(&NEUTRAL, &x);
    let c = lauf(&["1=0", "2=1", "3=0.5", "4=0"], &x);
    let diff: f64 = n.iter().zip(&c).map(|(a, b)| ((a - b) as f64).powi(2)).sum::<f64>().sqrt();
    assert!(diff > 1.0, "the chorus colours the sine ({diff})");
    let d = (db(rms(&c[SR / 2..])) - db(rms(&n[SR / 2..]))).abs();
    assert!(d < 3.0, "chorus level change {d:.2} dB");
}

#[test]
fn a_bad_argument_exits_2() {
    let x = sinus(0.1, 1000.0, 0.5);
    for arg in ["99=0.5", "0=0.5", "x=1", "4=abc", "bpm=0", "bpm=-3", "4"] {
        let aus = lauf_roh(&[FARBE, arg], &x);
        assert_eq!(aus.status.code(), Some(2), "{arg}: {}", String::from_utf8_lossy(&aus.stderr));
        assert!(!aus.stderr.is_empty(), "{arg}: a text on stderr");
    }
    let aus = lauf_roh(&["/nonexistent/graph.json"], &x);
    assert_eq!(aus.status.code(), Some(2));
    let aus = lauf_roh(&[], &x);
    assert_eq!(aus.status.code(), Some(2));
}
