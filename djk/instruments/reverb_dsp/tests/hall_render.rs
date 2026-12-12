//! The hall_render program (wave editor pre-verb): wet only output with `nass=1`, the mix key does not change it, the input length is kept.
use std::io::Write;
use std::process::{Command, Stdio};

fn lauf(args: &[&str], eingang: &[f32]) -> Vec<f32> {
    let mut kind = Command::new(env!("CARGO_BIN_EXE_hall_render")).args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let roh: Vec<u8> = eingang.iter().flat_map(|x| x.to_le_bytes()).collect();
    let mut stdin = kind.stdin.take().unwrap();
    let schreiber = std::thread::spawn(move || { stdin.write_all(&roh).unwrap(); });
    let aus = kind.wait_with_output().unwrap();
    schreiber.join().unwrap();
    assert!(aus.status.success());
    aus.stdout.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect()
}

fn impuls(frames: usize) -> Vec<f32> {
    let mut x = vec![0.0f32; frames * 2];
    x[0] = 1.0;
    x[1] = 1.0;
    x
}

#[test]
fn nass_gives_the_tail_only_and_ignores_mix() {
    let x = impuls(48000);
    let a = lauf(&["48000", "nass=1", "decay_s=1.5", "groesse_ms=40", "mix=0"], &x);
    let b = lauf(&["48000", "nass=1", "decay_s=1.5", "groesse_ms=40", "mix=1"], &x);
    assert_eq!(a.len(), x.len());
    assert_eq!(a, b, "wet only: mix is ignored");
    let energie: f32 = a.iter().map(|v| v * v).sum();
    assert!(energie > 1e-4, "the tail has energy: {energie}");
    assert!(a.iter().all(|v| v.is_finite()));
}

#[test]
fn without_nass_the_dry_signal_is_in_the_output() {
    let x = impuls(4800);
    let trocken = lauf(&["48000", "mix=0"], &x);
    assert!((trocken[0] - 1.0).abs() < 1e-6, "mix=0 passes the dry impulse: {}", trocken[0]);
}
