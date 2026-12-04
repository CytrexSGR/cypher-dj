//! Loudness of factory presets by render, without a studio: `cargo run --release -p baukasten_dsp --example lautheit_messung -- [--saat N] GRAPH.json PRESET.preset.json [...]`
//! `BK_PROBEN` names the sample root for graphs that read files (default `~/cypherdj/werke/geraete/samples`).
//! Every preset plays the phrase of tests/sylphe_pegel.rs on one Programm (C2 C3 C4 single, chord C3 E3 G3 C4, C3 held 2.5 s, C6; velocity 0.8).
//! With `PHRASE_DAUER=1` it plays two held chords of 6 s instead (sustained material).
//! One tab-separated line per preset: name, LUFS integrated (ITU-R BS.1770-4, K-weighted, 400 ms blocks, gates -70 LUFS and -10 LU),
//! true peak dBTP (4x oversampling, 48-tap windowed sinc), sample peak dBFS, crest dB (sample peak minus RMS of the gated blocks),
//! then the level in dB of the octave bands 63 125 250 500 1k 2k 4k 8k (power of both sides over the whole phrase, Hann FFT 8192).
//! `--saat N` replaces the grain seed of a graph that has `"saat": 1,` (synth-sylphe).
use baukasten_dsp::{uebersetze_mit_wurzel, Programm};
use realfft::RealFftPlanner;
use serde_json::Value;
use std::f64::consts::PI;

const SR: f32 = 48_000.0;

fn lauf(p: &mut Programm, s: f32, l: &mut Vec<f32>, r: &mut Vec<f32>) {
    for _ in 0..(s * SR) as usize { let (a, b) = p.sample_stereo(); l.push(a); r.push(b); }
}

fn phrase(p: &mut Programm) -> (Vec<f32>, Vec<f32>) {
    let (mut l, mut r) = (vec![], vec![]);
    if std::env::var_os("PHRASE_DAUER").is_some() {
        // second phrase for pads: chord C3 E3 G3 C4 held 6 s, then chord F2 A2 C3 F3 held 6 s
        for noten in [[48u8, 52, 55, 60], [41, 45, 48, 53]] {
            for n in noten { p.note_an(n, 0.8); }
            lauf(p, 6.0, &mut l, &mut r);
            for n in noten { p.note_aus(n); }
            lauf(p, 1.5, &mut l, &mut r);
        }
        return (l, r);
    }
    let teil = |p: &mut Programm, noten: &[u8], an: f32, aus: f32, l: &mut Vec<f32>, r: &mut Vec<f32>| {
        for n in noten { p.note_an(*n, 0.8); }
        lauf(p, an, l, r);
        for n in noten { p.note_aus(*n); }
        lauf(p, aus, l, r);
    };
    for n in [36u8, 48, 60] { teil(p, &[n], 0.4, 0.6, &mut l, &mut r); }
    teil(p, &[48, 52, 55, 60], 1.5, 1.0, &mut l, &mut r);
    teil(p, &[48], 2.5, 1.0, &mut l, &mut r);
    teil(p, &[84], 0.8, 0.7, &mut l, &mut r);
    (l, r)
}

/// K-weighting (BS.1770, coefficients for 48 kHz): high shelf, then 38 Hz high-pass
fn k_gewicht(x: &[f32]) -> Vec<f64> {
    let bq = |x: &[f64], b: [f64; 3], a: [f64; 2]| {
        let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
        x.iter().map(|v| { let o = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2; x2 = x1; x1 = *v; y2 = y1; y1 = o; o }).collect::<Vec<f64>>()
    };
    let v: Vec<f64> = x.iter().map(|v| *v as f64).collect();
    let s1 = bq(&v, [1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]);
    bq(&s1, [1.0, -2.0, 1.0], [-1.99004745483398, 0.99007225036621])
}

/// (LUFS integrated, RMS dBFS of the gated blocks)
fn lufs(l: &[f32], r: &[f32]) -> (f64, f64) {
    let (kl, kr) = (k_gewicht(l), k_gewicht(r));
    let b = (0.4 * SR as f64) as usize;
    let hop = b / 4;
    let mut bloecke = vec![]; // (K-weighted mean square, plain mean square) summed over the two sides
    let mut i = 0;
    while i + b <= kl.len() {
        let ms = |x: &[f64]| x[i..i + b].iter().map(|v| v * v).sum::<f64>() / b as f64;
        let ps = |x: &[f32]| x[i..i + b].iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / b as f64;
        bloecke.push((ms(&kl) + ms(&kr), (ps(l) + ps(r)) / 2.0));
        i += hop;
    }
    let l_blk = |z: f64| -0.691 + 10.0 * z.max(1e-20).log10();
    let abs: Vec<_> = bloecke.iter().filter(|(z, _)| l_blk(*z) > -70.0).collect();
    if abs.is_empty() { return (-70.0, -120.0); }
    let rel = l_blk(abs.iter().map(|(z, _)| z).sum::<f64>() / abs.len() as f64) - 10.0;
    let ok: Vec<_> = abs.into_iter().filter(|(z, _)| l_blk(*z) > rel).collect();
    if ok.is_empty() { return (-70.0, -120.0); }
    let z = ok.iter().map(|(z, _)| z).sum::<f64>() / ok.len() as f64;
    let p = ok.iter().map(|(_, p)| p).sum::<f64>() / ok.len() as f64;
    (l_blk(z), 10.0 * p.max(1e-20).log10())
}

/// true peak: 4x polyphase oversampling with a Hann-windowed sinc of 12 taps per phase
fn true_peak(x: &[f32]) -> f64 {
    const T: i64 = 12;
    let kern: Vec<Vec<f64>> = (1..4).map(|ph| (-T + 1..=T).map(|k| {
        let t = k as f64 - ph as f64 / 4.0;
        let sinc = (PI * t).sin() / (PI * t);
        let w = 0.5 + 0.5 * (PI * t / (T as f64 + 0.0)).cos();
        sinc * w
    }).collect()).collect();
    let mut m = x.iter().fold(0f32, |m, v| m.max(v.abs())) as f64;
    for i in T as usize..x.len() - T as usize {
        for ph in &kern {
            let s: f64 = ph.iter().enumerate().map(|(j, c)| c * x[i + j + 1 - T as usize] as f64).sum();
            m = m.max(s.abs());
        }
    }
    m
}

fn baender(l: &[f32], r: &[f32]) -> Vec<f64> {
    let n = 8192;
    let mut plan = RealFftPlanner::<f32>::new();
    let fft = plan.plan_fft_forward(n);
    let mut pow = vec![0f64; n / 2 + 1];
    let mut i = 0;
    while i + n <= l.len() {
        for x in [l, r] {
            let mut ein: Vec<f32> = (0..n).map(|k| x[i + k] * (0.5 - 0.5 * (2.0 * PI * k as f64 / n as f64).cos()) as f32).collect();
            let mut aus = fft.make_output_vec();
            fft.process(&mut ein, &mut aus).unwrap();
            for (k, c) in aus.iter().enumerate() { pow[k] += (c.re as f64).powi(2) + (c.im as f64).powi(2); }
        }
        i += n / 2;
    }
    [63.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0].iter().map(|fc| {
        let (lo, hi) = (fc / 2f64.sqrt(), fc * 2f64.sqrt());
        let s: f64 = pow.iter().enumerate().filter(|(k, _)| { let f = *k as f64 * SR as f64 / n as f64; f >= lo && f < hi }).map(|(_, p)| p).sum();
        10.0 * s.max(1e-20).log10()
    }).collect()
}

fn main() {
    let mut a: Vec<String> = std::env::args().skip(1).collect();
    let mut saat = 1u32;
    if a.first().map(|s| s == "--saat").unwrap_or(false) { saat = a[1].parse().unwrap(); a.drain(..2); }
    if a.len() < 2 { eprintln!("usage: lautheit_messung [--saat N] GRAPH.json PRESET.preset.json [...]"); std::process::exit(2); }
    let json = std::fs::read_to_string(&a[0]).expect("graph not readable");
    let json = if saat != 1 { json.replace("\"saat\": 1,", &format!("\"saat\": {saat},")) } else { json };
    let wurzel = std::env::var_os("BK_PROBEN").map(std::path::PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join("cypherdj/werke/geraete/samples")));
    for pfad in &a[1..] {
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(pfad).unwrap()).unwrap();
        let name = doc["name"].as_str().unwrap_or("?");
        let mut p = uebersetze_mit_wurzel(&json, SR, wurzel.as_deref()).unwrap_or_else(|e| panic!("{e}"));
        for (k, v) in doc["werte"].as_object().unwrap() {
            p.setze_regler(k.trim_start_matches("knob").parse().unwrap(), v.as_f64().unwrap() as f32);
        }
        let (l, r) = phrase(&mut p);
        let (lu, rms) = lufs(&l, &r);
        let tp = true_peak(&l).max(true_peak(&r));
        let sp = l.iter().chain(&r).fold(0f32, |m, v| m.max(v.abs())) as f64;
        let db = |x: f64| 20.0 * x.max(1e-9).log10();
        let b = baender(&l, &r);
        println!("{name}\t{lu:.2}\t{:.2}\t{:.2}\t{:.2}\t{}", db(tp), db(sp), db(sp) - rms, b.iter().map(|x| format!("{x:.2}")).collect::<Vec<_>>().join("\t"));
    }
}
