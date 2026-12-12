//! TAKT-16 kick level (card t_72dc34e7). Every track of a takt16 machine plays the same graph `takt-stimme`, whose placeholder sample is the
//! decaying NES noise, so a kick at note 36 was only a low-pitched noise burst: no energy at 45..100 Hz and no louder than the hat (live session
//! 2026-12-11). The machine now gives track 1 the knob preset below (a resonant low-pass swept down by the filter envelope, post overdrive).
//! `KICK_PARAMETER` is the same JSON as `TAKT_KICK_PARAMETER` of djk/ui/project/model_types.ts (tests/machine_bar_kick.test.mjs pins the equality).
//! The pattern is the one of the live session: kick on every beat, snare on 2 and 4 (note 38), hat on every off-beat (42), rim (37, velocity 60).
use baukasten_dsp::{proben::schreibe_amiga_werk, uebersetze_mit_wurzel, Programm};
use std::f64::consts::PI;
use std::path::PathBuf;

const SR: f32 = 48_000.0;
const BPM: f64 = 124.0;
const KICK_PARAMETER: &str = r#"{"k3":0.2,"k7":1,"k9":0.15,"k10":1,"k12":0.78,"k13":0.1,"k16":0.62,"k20":0.7,"k21":0,"k23":1,"k28":0.6,"k29":1}"#;

fn wurzel() -> PathBuf {
    let w = std::env::temp_dir().join(format!("bk-takt-kick-{}", std::process::id()));
    std::fs::create_dir_all(&w).unwrap();
    schreibe_amiga_werk(&w);
    w
}

fn regler(json: &str) -> Vec<(usize, f32)> {
    let v: serde_json::Value = serde_json::from_str(json).unwrap();
    v.as_object().unwrap().iter().map(|(k, w)| (k[1..].parse().unwrap(), w.as_f64().unwrap() as f32)).collect()
}

/// One bar of the track: a hit of `note` at every beat in `schlaege` (gate 1/8 beat), stereo output.
fn takt(w: &PathBuf, knoepfe: &[(usize, f32)], note: u8, vel: f32, schlaege: &[f64]) -> Vec<(f32, f32)> {
    let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/demos/takt-stimme.json")).unwrap();
    let mut p: Programm = uebersetze_mit_wurzel(&text, SR, Some(w)).expect("takt-stimme translates");
    p.setze_takt(0.0, BPM / 60.0 / SR as f64);
    for &(nr, wert) in knoepfe {
        p.setze_regler(nr, wert);
    }
    let spb = 60.0 / BPM * SR as f64;
    let gate = (0.125 * spb) as usize;
    let an: Vec<usize> = schlaege.iter().map(|b| (b * spb) as usize).collect();
    (0..(4.0 * spb) as usize)
        .map(|i| {
            for &o in &an {
                if i == o {
                    p.note_an(note, vel);
                }
                if i == o + gate {
                    p.note_aus(note);
                }
            }
            let (l, r) = p.sample_stereo();
            assert!(l.is_finite() && r.is_finite(), "non-finite output");
            (l, r)
        })
        .collect()
}

fn rms_db(x: &[(f32, f32)]) -> f64 {
    let p = x.iter().map(|s| ((s.0 as f64).powi(2) + (s.1 as f64).powi(2)) / 2.0).sum::<f64>() / x.len() as f64;
    10.0 * p.max(1e-20).log10()
}

fn spitze_db(x: &[(f32, f32)]) -> f64 {
    20.0 * x.iter().map(|s| s.0.abs().max(s.1.abs())).fold(0f32, f32::max).max(1e-9).log10() as f64
}

/// Power (dB) of the left channel between `lo` and `hi` Hz, summed over a 5 Hz DFT grid of the first beat.
fn band_db(x: &[(f32, f32)], lo: f64, hi: f64) -> f64 {
    let n = (60.0 / BPM * SR as f64) as usize;
    let mut summe = 0.0;
    let mut f = lo;
    while f < hi {
        let w = 2.0 * PI * f / SR as f64;
        let (mut re, mut im) = (0.0, 0.0);
        for (i, s) in x[..n].iter().enumerate() {
            re += s.0 as f64 * (w * i as f64).cos();
            im += s.0 as f64 * (w * i as f64).sin();
        }
        summe += (re * re + im * im) / (n as f64 * n as f64);
        f += 5.0;
    }
    10.0 * summe.max(1e-30).log10()
}

const VEL: f32 = 100.0 / 127.0;
const KICK: [f64; 4] = [0.0, 1.0, 2.0, 3.0];
const HAT: [f64; 4] = [0.5, 1.5, 2.5, 3.5];

#[test]
fn ohne_vorgabe_ist_der_kick_nur_ein_rauschstoss_nicht_lauter_als_der_hat() {
    let w = wurzel();
    let (kick, hat) = (takt(&w, &[], 36, VEL, &KICK), takt(&w, &[], 42, VEL, &HAT));
    let abstand = rms_db(&kick) - rms_db(&hat);
    assert!(abstand < 3.0, "the plain voice kick is {abstand:.1} dB over the hat: the cause of the card is gone, retire the preset?");
    assert!(band_db(&kick, 45.0, 100.0) < band_db(&kick, 1000.0, 5000.0), "the plain noise kick has more energy above 1 kHz than at 45..100 Hz");
}

#[test]
fn der_kick_mit_vorgabe_liegt_deutlich_ueber_den_hats_und_hat_tiefe() {
    let w = wurzel();
    let k = regler(KICK_PARAMETER);
    let kick = takt(&w, &k, 36, VEL, &KICK);
    let (snare, hat, rim) = (takt(&w, &[], 38, VEL, &[1.0, 3.0]), takt(&w, &[], 42, VEL, &HAT), takt(&w, &[], 37, 60.0 / 127.0, &[0.75, 2.0, 2.5, 3.75]));
    let (rk, rh) = (rms_db(&kick), rms_db(&hat));
    assert!((6.0..=12.0).contains(&(rk - rh)), "kick over hat: {:.1} dB (RMS over a bar, want +6..+12)", rk - rh);
    assert!(rk > rms_db(&snare) + 6.0 && rk > rms_db(&rim) + 6.0, "the kick is the loudest voice: kick {rk:.1}, snare {:.1}, rim {:.1}", rms_db(&snare), rms_db(&rim));
    let (tief, hoch) = (band_db(&kick, 45.0, 100.0), band_db(&kick, 1000.0, 5000.0));
    assert!(tief > band_db(&hat, 45.0, 100.0) + 10.0, "kick 45..100 Hz {tief:.1} dB is not 10 dB over the hat's {:.1}", band_db(&hat, 45.0, 100.0));
    assert!(tief > hoch + 10.0, "the kick body (45..100 Hz {tief:.1} dB) must dominate its 1..5 kHz part ({hoch:.1} dB)");
    assert!(tief > band_db(&kick, 20.0, 45.0) + 6.0, "sub rumble below 45 Hz must stay under the body");
}

#[test]
fn der_kick_uebersteuert_auch_mit_voller_velocity_nicht() {
    let w = wurzel();
    let kick = takt(&w, &regler(KICK_PARAMETER), 36, 1.0, &KICK);
    assert!(spitze_db(&kick) < -1.0, "kick peak {:.1} dBFS at velocity 127", spitze_db(&kick));
}
