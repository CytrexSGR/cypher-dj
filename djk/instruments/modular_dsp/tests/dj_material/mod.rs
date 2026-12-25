#![allow(dead_code)]
//! What the two texture effects (fx-grain-cloud, fx-chord-resonator) are measured on when they are played: a drum loop, a stab,
//! a held pad, the factory presets as the page loads them, and a few measures. A test file includes it with `mod dj_material;`.
use baukasten_dsp::lautheit::k_gewicht;
use baukasten_dsp::{uebersetze, Programm};
use realfft::RealFftPlanner;

pub const SR: f32 = 48_000.0;

/// One setting of a device: its name and the knobs (number, 0..1) laid over the panel start.
pub type Setting = (String, Vec<(usize, f32)>);

pub fn panel_start(panel: &str) -> Vec<(usize, f32)> {
    let panel: serde_json::Value = serde_json::from_str(panel).unwrap();
    let mut start = Vec::new();
    for s in panel["sections"].as_array().unwrap() {
        for c in s["controls"].as_array().unwrap() {
            let Some(nr) = c["bind"]["param"].as_str().and_then(|p| p.strip_prefix('k')).and_then(|n| n.parse::<usize>().ok()) else { continue };
            let d = c["default"].as_f64().unwrap_or(0.5);
            let d = if c["type"] == "selector" { d / (c["options"].as_array().unwrap().len() - 1) as f64 } else { d };
            start.push((nr, d as f32));
        }
    }
    start
}

/// The panel start ("panel") and every factory preset of `device`, by file name.
pub fn settings(device: &str, panel: &str) -> Vec<Setting> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/presets/factory/modular");
    let mut names: Vec<String> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap())
        .filter(|n| n.starts_with(&format!("{device}-")) && n.ends_with(".preset.json")).collect();
    names.sort();
    assert_eq!(names.len(), 8, "{device} has eight presets");
    let mut all: Vec<Setting> = vec![("panel".to_string(), panel_start(panel))];
    for n in names {
        let p: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join(&n)).unwrap()).unwrap();
        let knobs = p["werte"].as_object().unwrap().iter()
            .map(|(k, v)| (k.strip_prefix("knob").unwrap().parse().unwrap(), v.as_f64().unwrap() as f32)).collect();
        all.push((n[device.len() + 1..n.len() - ".preset.json".len()].to_string(), knobs));
    }
    all
}

pub fn load(graph: &str, knobs: &[(usize, f32)], more: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(graph, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in knobs.iter().chain(more) { p.setze_regler(n, v); }
    p
}

pub fn run(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect()
}

pub fn dual(x: &[f32]) -> Vec<(f32, f32)> { x.iter().map(|&v| (v, v)).collect() }

pub fn db(v: f64) -> f64 { 20.0 * v.max(1e-12).log10() }

pub fn rms(x: &[(f32, f32)]) -> f64 {
    (x.iter().map(|v| (v.0 as f64).powi(2) + (v.1 as f64).powi(2)).sum::<f64>() / (2 * x.len().max(1)) as f64).sqrt()
}

pub fn peak(x: &[(f32, f32)]) -> f32 { x.iter().fold(0.0, |m, v| m.max(v.0.abs()).max(v.1.abs())) }

/// K-weighted level of both channels in dB (BS.1770, not gated).
pub fn loudness(x: &[(f32, f32)]) -> f64 {
    let l: Vec<f32> = x.iter().map(|v| v.0).collect();
    let r: Vec<f32> = x.iter().map(|v| v.1).collect();
    let z: f64 = [l, r].iter().map(|c| k_gewicht(c).iter().map(|v| v * v).sum::<f64>() / x.len() as f64).sum();
    -0.691 + 10.0 * z.max(1e-20).log10()
}

/// Energy of the mono sum between `lo` and `hi` Hz.
pub fn band_energy(x: &[(f32, f32)], lo: f64, hi: f64) -> f64 {
    let n = x.len().next_power_of_two();
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(n);
    let mut input = fft.make_input_vec();
    for (i, v) in x.iter().enumerate() {
        input[i] = 0.5 * (v.0 + v.1) as f64 * (0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / x.len() as f64).cos());
    }
    let mut out = fft.make_output_vec();
    fft.process(&mut input, &mut out).unwrap();
    let bin = |f: f64| (f * n as f64 / SR as f64) as usize;
    out[bin(lo)..bin(hi)].iter().map(|c| c.norm_sqr()).sum()
}

/// The part of one channel pair above about 6 kHz (two second-order high-passes), its largest sample from `from` on. The
/// filters run over the whole signal, so their start does not count.
pub fn high_peak(x: &[(f32, f32)], from: usize) -> f32 {
    let mut a: Vec<f32> = x.iter().map(|v| v.0).collect();
    let mut b: Vec<f32> = x.iter().map(|v| v.1).collect();
    for c in [&mut a, &mut b] {
        for q in [0.5412, 1.3066] { biquad(c, Kind::High, 6000.0, q); }
    }
    a[from..].iter().chain(&b[from..]).fold(0.0, |m, v| m.max(v.abs()))
}

pub enum Kind {
    Low,
    High,
    Band,
}

/// RBJ biquad in place.
pub fn biquad(x: &mut [f32], kind: Kind, hz: f64, q: f64) {
    let w = 2.0 * std::f64::consts::PI * hz / SR as f64;
    let (c, a) = (w.cos(), w.sin() / (2.0 * q));
    let b = match kind {
        Kind::Low => [(1.0 - c) / 2.0, 1.0 - c, (1.0 - c) / 2.0],
        Kind::High => [(1.0 + c) / 2.0, -(1.0 + c), (1.0 + c) / 2.0],
        Kind::Band => [a, 0.0, -a],
    };
    let (a0, a1, a2) = (1.0 + a, -2.0 * c, 1.0 - a);
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    for v in x.iter_mut() {
        let i = *v as f64;
        let o = (b[0] * i + b[1] * x1 + b[2] * x2 - a1 * y1 - a2 * y2) / a0;
        x2 = x1;
        x1 = i;
        y2 = y1;
        y1 = o;
        *v = o as f32;
    }
}

/// A repeatable pseudo random number in 0..1.
pub struct Dice(pub u32);
impl Dice {
    pub fn roll(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        self.0 as f64 / u32::MAX as f64
    }
}

pub fn note(m: i32) -> f64 { 440.0 * ((m - 69) as f64 / 12.0).exp2() }

fn add_at(y: &mut [f32], at: usize, v: &[f32], gain: f32) {
    for (i, s) in v.iter().enumerate() {
        if at + i < y.len() { y[at + i] += gain * s; }
    }
}

fn noise(n: usize, seed: u32) -> Vec<f32> {
    let mut d = Dice(seed);
    (0..n).map(|_| (2.0 * d.roll() - 1.0) as f32).collect()
}

pub fn kick(bpm: f64, n: usize) -> Vec<f32> {
    let mut y = vec![0.0f32; n];
    let mut phase = 0.0f64;
    let one: Vec<f32> = (0..16_800).map(|i| {
        let t = i as f64 / SR as f64;
        phase += (48.0 + 120.0 * (-t / 0.018).exp()) / SR as f64;
        ((2.0 * std::f64::consts::PI * phase).sin() * (-t / 0.13).exp() * (i as f64 / 48.0).min(1.0)) as f32
    }).collect();
    let beat = 60.0 / bpm * SR as f64;
    for k in 0..(n as f64 / beat) as usize + 1 { add_at(&mut y, (k as f64 * beat) as usize, &one, 0.6); }
    y
}

pub fn hats(bpm: f64, n: usize) -> Vec<f32> {
    let mut y = vec![0.0f32; n];
    let step = 60.0 / bpm / 4.0 * SR as f64;
    for i in 0..(n as f64 / step) as usize + 1 {
        let off = i % 4 == 2;
        let mut h = noise(4320, 3 + i as u32 % 37);
        biquad(&mut h, Kind::High, 6500.0, 0.707);
        for (t, v) in h.iter_mut().enumerate() { *v *= (-(t as f32) / if off { 1440.0 } else { 576.0 }).exp(); }
        add_at(&mut y, (i as f64 * step) as usize, &h, if off { 0.18 } else { 0.08 });
    }
    y
}

pub fn clap(bpm: f64, n: usize) -> Vec<f32> {
    let mut y = vec![0.0f32; n];
    let beat = 60.0 / bpm * SR as f64;
    for k in (1..(n as f64 / beat) as usize + 1).step_by(2) {
        let mut h = noise(8640, 11);
        biquad(&mut h, Kind::Band, 1700.0, 0.8);
        for (t, v) in h.iter_mut().enumerate() { *v *= (-(t as f32) / 2400.0).exp(); }
        add_at(&mut y, (k as f64 * beat) as usize, &h, 0.3);
    }
    y
}

fn saw(hz: f64, t: f64) -> f64 { 2.0 * ((hz * t) % 1.0) - 1.0 }

/// A minor stab on the "and" of every second beat.
pub fn stabs(bpm: f64, n: usize, amp: f32) -> Vec<f32> {
    let mut y = vec![0.0f32; n];
    let mut one: Vec<f32> = (0..10_560).map(|i| {
        let t = i as f64 / SR as f64;
        [57, 60, 64].iter().map(|m| saw(note(*m), t)).sum::<f64>() as f32
    }).collect();
    biquad(&mut one, Kind::Low, 3000.0, 0.707);
    for (i, v) in one.iter_mut().enumerate() { *v *= (-(i as f32) / 4320.0).exp() * (i as f32 / 144.0).min(1.0); }
    let beat = 60.0 / bpm * SR as f64;
    for b in 0..(n as f64 / beat / 2.0) as usize + 1 { add_at(&mut y, ((b as f64 * 2.0 + 1.5) * beat) as usize, &one, amp); }
    y
}

/// Onset of the `k`th stab in samples.
pub fn stab_onset(bpm: f64, k: usize) -> usize { ((k as f64 * 2.0 + 1.5) * 60.0 / bpm * SR as f64) as usize }

/// A rolling bass on A1 between the kicks.
pub fn bass(bpm: f64, n: usize) -> Vec<f32> {
    let mut y = vec![0.0f32; n];
    let step = 60.0 / bpm / 4.0 * SR as f64;
    let len = (step * 0.85) as usize;
    let one: Vec<f32> = (0..len).map(|i| {
        let t = i as f64 / SR as f64;
        let w: f64 = (1..9).map(|k| (2.0 * std::f64::consts::PI * 55.0 * k as f64 * t).sin() / k as f64).sum();
        (0.6 * w * (i as f64 / 192.0).min(1.0) * ((len - i) as f64 / 384.0).min(1.0)) as f32
    }).collect();
    for i in 0..(n as f64 / step) as usize + 1 {
        if i % 4 != 0 { add_at(&mut y, (i as f64 * step) as usize, &one, 0.24); }
    }
    y
}

pub fn mix(parts: &[Vec<f32>]) -> Vec<f32> {
    let mut y = parts[0].clone();
    for p in &parts[1..] {
        for (a, b) in y.iter_mut().zip(p) { *a += b; }
    }
    y
}

/// Drums, bass and stab: a running track.
pub fn track(bpm: f64, n: usize) -> Vec<f32> { mix(&[kick(bpm, n), hats(bpm, n), clap(bpm, n), bass(bpm, n), stabs(bpm, n, 0.1)]) }

/// The same without kick and bass: a percussion channel.
pub fn percussion(bpm: f64, n: usize) -> Vec<f32> { mix(&[hats(bpm, n), clap(bpm, n), stabs(bpm, n, 0.15)]) }

/// A held saw chord through a low-pass, scaled to `top` peak: a pad on exactly these MIDI notes.
pub fn pad(notes: &[i32], n: usize, top: f32) -> Vec<f32> {
    let mut y: Vec<f32> = (0..n).map(|i| {
        let t = i as f64 / SR as f64;
        notes.iter().map(|m| saw(note(*m), t)).sum::<f64>() as f32
    }).collect();
    biquad(&mut y, Kind::Low, 2500.0, 0.707);
    scale_to(y, top)
}

pub fn sine(hz: f64, n: usize, a: f32) -> Vec<f32> {
    (0..n).map(|t| a * (2.0 * std::f64::consts::PI * hz * t as f64 / SR as f64).sin() as f32).collect()
}

pub fn scale_to(y: Vec<f32>, top: f32) -> Vec<f32> {
    let m = y.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    y.iter().map(|v| v / m * top).collect()
}
