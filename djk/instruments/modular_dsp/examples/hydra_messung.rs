//! Offline measurement of the synth-hydra factory presets, without a studio, without listening:
//! `cargo run --release -p baukasten_dsp --example hydra_messung -- GRAPH.json PRESET.preset.json [...]`
//! Per preset one line: peak, RMS (power of both sides, over single notes C2 C3 C4 held 0.4 s), DC, L/R correlation of a held
//! chord (full band), L/R correlation below 150 Hz of a held C2, and a motion figure: the frame-to-frame change of the spectral
//! shape (dB per band, level removed) of a held C3, 2.5 s. Tab separated after the name when `--tabelle` is the first argument.
use baukasten_dsp::{uebersetze, Programm};
use serde_json::Value;

const SR: f32 = 48_000.0;

fn spiele(p: &mut Programm, s: f32, l: &mut Vec<f32>, r: &mut Vec<f32>) {
    for _ in 0..(s * SR) as usize {
        let (a, b) = p.sample_stereo();
        l.push(a);
        r.push(b);
    }
}

fn korr(a: &[f32], b: &[f32]) -> f64 {
    let (mut ab, mut aa, mut bb) = (0f64, 0f64, 0f64);
    for (x, y) in a.iter().zip(b) {
        ab += *x as f64 * *y as f64;
        aa += (*x as f64).powi(2);
        bb += (*y as f64).powi(2);
    }
    ab / (aa * bb).sqrt().max(1e-12)
}

/// 4th order low-pass (two RBJ biquads, Butterworth) at `fc`
fn tiefpass(x: &[f32], fc: f64) -> Vec<f32> {
    let mut y: Vec<f64> = x.iter().map(|v| *v as f64).collect();
    for q in [0.5412, 1.3066] {
        let w = 2.0 * std::f64::consts::PI * fc / SR as f64;
        let (c, a) = (w.cos(), w.sin() / (2.0 * q));
        let (b0, b1, b2) = ((1.0 - c) / 2.0, 1.0 - c, (1.0 - c) / 2.0);
        let (a0, a1, a2) = (1.0 + a, -2.0 * c, 1.0 - a);
        let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
        for v in y.iter_mut() {
            let o = (b0 * *v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
            x2 = x1; x1 = *v; y2 = y1; y1 = o; *v = o;
        }
    }
    y.into_iter().map(|v| v as f32).collect()
}

/// dB level of 32 log-spaced bands (100 Hz..10 kHz) of a Hann-windowed frame (Goertzel)
fn baender(f: &[f32]) -> Vec<f64> {
    let n = f.len();
    (0..32).map(|k| {
        let hz = 100.0 * (100.0f64).powf(k as f64 / 31.0);
        let w = 2.0 * std::f64::consts::PI * hz / SR as f64;
        let (mut re, mut im) = (0.0, 0.0);
        for (i, v) in f.iter().enumerate() {
            let h = 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / n as f64).cos();
            re += *v as f64 * h * (w * i as f64).cos();
            im += *v as f64 * h * (w * i as f64).sin();
        }
        10.0 * ((re * re + im * im) / (n as f64).powi(2) + 1e-14).log10()
    }).collect()
}

/// mean over adjacent frames (4096, hop 2048, while the frame is above -55 dBFS RMS) of the RMS over bands of the change of the
/// level-free spectral shape, in dB
fn bewegung(m: &[f32]) -> f64 {
    let mut vorher: Option<Vec<f64>> = None;
    let (mut summe, mut zahl) = (0.0, 0);
    let mut i = 0;
    while i + 4096 <= m.len() {
        let fr = &m[i..i + 4096];
        i += 2048;
        let rms = (fr.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / 4096.0).sqrt();
        if rms < 0.0018 { vorher = None; continue; }
        let b = baender(fr);
        let mittel = b.iter().sum::<f64>() / b.len() as f64;
        let form: Vec<f64> = b.iter().map(|v| v - mittel).collect();
        if let Some(v) = &vorher {
            summe += (form.iter().zip(v).map(|(a, b)| (a - b).powi(2)).sum::<f64>() / form.len() as f64).sqrt();
            zahl += 1;
        }
        vorher = Some(form);
    }
    if zahl == 0 { 0.0 } else { summe / zahl as f64 }
}

fn neu(json: &str, doc: &Value) -> Programm {
    let mut p = uebersetze(json, SR).expect("graph invalid");
    if let Some(w) = doc["werte"].as_object() {
        for (k, v) in w {
            if let (Some(n), Some(x)) = (k.strip_prefix("knob").and_then(|s| s.parse::<usize>().ok()), v.as_f64()) {
                p.setze_regler(n, x as f32);
            }
        }
    }
    p
}

fn main() {
    let mut a: Vec<String> = std::env::args().collect();
    let tab = a.get(1).map(|s| s == "--tabelle").unwrap_or(false);
    if tab { a.remove(1); }
    if a.len() < 3 {
        eprintln!("usage: hydra_messung [--tabelle] GRAPH.json PRESET.preset.json [...]");
        std::process::exit(2);
    }
    let json = std::fs::read_to_string(&a[1]).expect("graph not readable");
    for pfad in &a[2..] {
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(pfad).unwrap()).unwrap();
        let name = doc["name"].as_str().unwrap_or("?").to_string();
        // single notes
        let mut p = neu(&json, &doc);
        let (mut l, mut r) = (vec![], vec![]);
        for n in [36u8, 48, 60] {
            p.note_an(n, 0.8);
            spiele(&mut p, 0.4, &mut l, &mut r);
            p.note_aus(n);
            spiele(&mut p, 0.6, &mut l, &mut r);
        }
        let spitze = l.iter().chain(&r).fold(0f32, |m, v| m.max(v.abs()));
        let rms = (l.iter().zip(&r).map(|(a, b)| ((*a as f64).powi(2) + (*b as f64).powi(2)) / 2.0).sum::<f64>() / l.len() as f64).sqrt();
        let dc = (l.iter().chain(&r).map(|v| *v as f64).sum::<f64>() / (2 * l.len()) as f64).abs();
        let endlich = l.iter().chain(&r).all(|v| v.is_finite());
        // chord, full band correlation
        let mut p = neu(&json, &doc);
        let (mut cl, mut cr) = (vec![], vec![]);
        for n in [48u8, 52, 55, 60] { p.note_an(n, 0.8); }
        spiele(&mut p, 1.5, &mut cl, &mut cr);
        let s = (0.3 * SR) as usize;
        let k_voll = korr(&cl[s..], &cr[s..]);
        let cspitze = cl.iter().chain(&cr).fold(0f32, |m, v| m.max(v.abs()));
        // low band of a held C2
        let mut p = neu(&json, &doc);
        let (mut bl, mut br) = (vec![], vec![]);
        p.note_an(36, 0.8);
        spiele(&mut p, 1.0, &mut bl, &mut br);
        let k_tief = korr(&tiefpass(&bl, 150.0)[2400..], &tiefpass(&br, 150.0)[2400..]);
        // motion of a held C3
        let mut p = neu(&json, &doc);
        let (mut ml, mut mr) = (vec![], vec![]);
        p.note_an(48, 0.8);
        spiele(&mut p, 2.5, &mut ml, &mut mr);
        let mitte: Vec<f32> = ml.iter().zip(&mr).map(|(a, b)| 0.5 * (a + b)).collect();
        let bew = bewegung(&mitte);
        let db = |x: f64| 20.0 * x.max(1e-9).log10();
        if tab {
            println!("{name}\t{:.1}\t{:.1}\t{:+.4}\t{:.1}\t{:.2}\t{:.2}\t{:.2}\t{endlich}", db(spitze as f64), db(rms), dc, db(cspitze as f64), k_voll, k_tief, bew);
        } else {
            println!("{name:<22} peak {:.1} dB  rms {:.1} dB  dc {:+.4}  chord peak {:.1} dB  corr {:.2}  corr<150Hz {:.2}  motion {:.2} dB  finite {endlich}", db(spitze as f64), db(rms), dc, db(cspitze as f64), k_voll, k_tief, bew);
        }
    }
}
