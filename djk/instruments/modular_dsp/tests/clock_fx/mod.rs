//! Shared by the two tempo-locked effects (`fx_filter_motion.rs`, `fx_pump.rs`): load a graph at its panel start values and run audio
//! through it under a host clock that the test moves as the core does (`setze_takt` at the start of every block).
#![allow(dead_code)]
use baukasten_dsp::{uebersetze, Programm};

pub const SR: f64 = 48_000.0;
/// the block of the host in these tests
pub const BLOCK: usize = 64;

/// (knob number, default) of every control of a panel that binds a knob: what the page pushes after it loads the graph.
pub fn start_values(panel: &str) -> Vec<(usize, f32)> {
    let p: serde_json::Value = serde_json::from_str(panel).unwrap();
    let mut out = Vec::new();
    for s in p["sections"].as_array().unwrap() {
        for c in s["controls"].as_array().unwrap() {
            let Some(nr) = c["bind"]["param"].as_str().and_then(|p| p.strip_prefix('k')).and_then(|n| n.parse::<usize>().ok()) else { continue };
            let d = c["default"].as_f64().unwrap_or(0.5);
            let k = match c["type"].as_str() {
                Some("selector") => d / (c["options"].as_array().unwrap().len() - 1) as f64,
                _ => d,
            };
            out.push((nr, k as f32));
        }
    }
    out.sort_by_key(|x| x.0);
    out
}

/// The graph at its panel start values with `knobs` on top.
pub fn load(graph: &str, panel: &str, knobs: &[(usize, f32)]) -> Programm {
    let mut p: Programm = uebersetze(graph, SR as f32).unwrap_or_else(|e| panic!("{e}"));
    for (n, v) in start_values(panel).into_iter().chain(knobs.iter().copied()) { p.setze_regler(n, v); }
    p
}

/// The host clock of a test: the beat of the next sample and the tempo.
#[derive(Clone, Copy)]
pub struct Clock { pub beat: f64, pub bpm: f64 }

impl Clock {
    pub fn at(beat: f64, bpm: f64) -> Self { Clock { beat, bpm } }
    pub fn per_sample(&self) -> f64 { self.bpm / 60.0 / SR }
}

/// Runs `x` (both sides the same) through `p`; returns the left side and, per sample, the beat it was rendered at. The clock moves on.
pub fn run(p: &mut Programm, clock: &mut Clock, x: &[f32]) -> (Vec<f32>, Vec<f64>) {
    let (mut y, mut beats) = (Vec::with_capacity(x.len()), Vec::with_capacity(x.len()));
    for block in x.chunks(BLOCK) {
        let bps = clock.per_sample();
        p.setze_takt(clock.beat, bps);
        for (i, &v) in block.iter().enumerate() {
            p.setze_eingang(v, v);
            let (l, r) = p.sample_stereo();
            assert!(l.is_finite() && r.is_finite(), "not finite");
            y.push(l);
            beats.push(clock.beat + i as f64 * bps);
        }
        clock.beat += block.len() as f64 * bps;
    }
    assert_eq!(p.rettungen, 0, "the guard had to rescue the program");
    (y, beats)
}

/// RMS of the samples whose beat lies in `from..to`.
pub fn rms_beats(y: &[f32], beats: &[f64], from: f64, to: f64) -> f32 {
    let (mut s, mut n) = (0.0f64, 0usize);
    for (v, b) in y.iter().zip(beats) {
        if *b >= from && *b < to { s += f64::from(*v) * f64::from(*v); n += 1; }
    }
    assert!(n > 0, "no sample between beat {from} and {to}");
    (s / n as f64).sqrt() as f32
}

pub fn sine(hz: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (std::f64::consts::TAU * hz * i as f64 / SR).sin()) as f32).collect() }

/// the largest step from one sample to the next (a click shows here)
pub fn largest_step(y: &[f32]) -> f32 { y.windows(2).fold(0.0, |m, w| m.max((w[1] - w[0]).abs())) }

pub fn peak(y: &[f32]) -> f32 { y.iter().fold(0.0, |m, v| m.max(v.abs())) }

/// deterministic white noise in -1..1
fn noise() -> impl FnMut() -> f64 {
    let mut reg: u32 = 0x2545_f491;
    move || {
        reg ^= reg << 13;
        reg ^= reg >> 17;
        reg ^= reg << 5;
        f64::from(reg) / f64::from(u32::MAX) * 2.0 - 1.0
    }
}

/// A part of a record at `bpm`: rolling sixteenth saw bass, a chord stab on the off-beat, hats on the eighths between the beats, and with
/// `kick` a kick on every beat.
fn band_of_parts(bpm: f64, beats: f64, kick: bool) -> Vec<f64> {
    let n = (beats * 60.0 / bpm * SR) as usize;
    let mut y = vec![0.0f64; n];
    let saw = |hz: f64, i: usize| (hz * i as f64 / SR).fract() * 2.0 - 1.0;
    let beat = 60.0 / bpm * SR;
    let mut add = |at: f64, len: f64, f: &mut dyn FnMut(usize) -> f64| {
        let a = at as usize;
        for i in 0..len as usize { if a + i < n { y[a + i] += f(i); } }
    };
    let figure = [0, 0, 12, 0, 0, 3, 0, 0, 12, 0, 0, 7, 0, 0, 10, 0];
    for s in 0..(beats * 4.0) as usize {
        let hz = 55.0 * 2f64.powf(figure[s % 16] as f64 / 12.0);
        let len = beat / 4.0 * 0.9;
        add(s as f64 * beat / 4.0, len, &mut |i| 0.25 * saw(hz, i) * (i as f64 / 96.0).min(1.0) * ((len - i as f64) / 240.0).clamp(0.0, 1.0));
    }
    let mut hiss = noise();
    for b in 0..beats as usize {
        let off = (b as f64 + 0.5) * beat;
        add(off, 0.22 * SR, &mut |i| {
            0.12 * [220.0, 261.63, 329.63].iter().map(|&f| saw(f, i)).sum::<f64>() * (-(i as f64) / SR / 0.08).exp() * (i as f64 / 96.0).min(1.0)
        });
        let mut last = 0.0;
        add(off, 0.05 * SR, &mut |i| {
            let v = hiss();
            let high = v - last;
            last = v;
            0.08 * high * (-(i as f64) / SR / 0.012).exp()
        });
        if kick {
            let mut phase = 0.0;
            add(b as f64 * beat, 0.28 * SR, &mut |i| {
                let t = i as f64 / SR;
                phase += (48.0 + 130.0 * (-t / 0.03).exp()) / SR;
                0.8 * (std::f64::consts::TAU * phase).sin() * (-t / 0.11).exp() * (i as f64 / 48.0).min(1.0)
            });
        }
    }
    y
}

/// The parts beside the kick, unmastered.
pub fn mix_of_parts(bpm: f64, beats: f64) -> Vec<f32> { band_of_parts(bpm, beats, false).iter().map(|&v| v as f32).collect() }

/// A loud, mastered record: the parts and the kick, soft clipped to about -0.5 dBFS peak.
pub fn loud_master(bpm: f64, beats: f64) -> Vec<f32> { band_of_parts(bpm, beats, true).iter().map(|&v| ((2.2 * v).tanh() * 0.95) as f32).collect() }

/// One biquad, direct form 1, coefficients already divided by a0.
pub fn biquad(x: impl Iterator<Item = f64>, b: [f64; 3], a: [f64; 2]) -> Vec<f64> {
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    x.map(|v| {
        let y = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
        (x2, x1, y2, y1) = (x1, v, y1, y);
        y
    })
    .collect()
}

/// Level in dB after the two K-weighting filters of BS.1770 (no gating): differences read like loudness differences.
pub fn weighted_db(y: &[f32]) -> f64 {
    let shelf = biquad(y.iter().map(|&v| f64::from(v)), [1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]);
    let high = biquad(shelf.into_iter(), [1.0, -2.0, 1.0], [-1.99004745483398, 0.99007225036621]);
    10.0 * (high.iter().map(|v| v * v).sum::<f64>() / high.len() as f64 + 1e-20).log10()
}
