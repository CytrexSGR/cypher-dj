//! What an effect did to a signal, measured against the dry signal: how audible it is, how much louder, what is left of the low end,
//! how long it rings on and whether it builds up. Used by `effect_breed.rs`; offline only, no node calls it.
use crate::lautheit::k_gewicht;
use realfft::RealFftPlanner;
use std::path::Path;

pub const SR: usize = 48_000;
/// The tail rendered behind the input. A rise is searched between blocks of two seconds, so it holds five of them.
pub const TAIL: usize = 10 * SR;
const RISE_BLOCK: usize = 2 * SR;
/// third octaves from 31.5 Hz to 16 kHz
const BANDS: usize = 28;
const FRAME: usize = 2048;
const HOP: usize = 1024;
/// the picture of a sound covers the input and this much of the tail
const PICTURE_TAIL: usize = 2 * SR;
/// cells this far under the loudest cell of the dry signal count as silence
const FLOOR_DB: f64 = 50.0;
/// the low end: under this frequency (kick and sub)
const LOW_HZ: f64 = 120.0;
/// a material has a low end of its own when this share of its energy lies under `LOW_HZ`
const LOW_SHARE: f64 = 0.3;

/// Stereo audio.
#[derive(Clone, Default)]
pub struct Stereo {
    pub l: Vec<f32>,
    pub r: Vec<f32>,
}

impl Stereo {
    pub fn silent(n: usize) -> Stereo { Stereo { l: vec![0.0; n], r: vec![0.0; n] } }
    pub fn len(&self) -> usize { self.l.len() }
    pub fn is_empty(&self) -> bool { self.l.is_empty() }
    pub fn scaled(&self, db: f64) -> Stereo {
        let g = 10f64.powf(db / 20.0) as f32;
        Stereo { l: self.l.iter().map(|v| v * g).collect(), r: self.r.iter().map(|v| v * g).collect() }
    }
}

/// One piece of test material: the dry signal, padded with silence by the tail, and what is compared with it.
pub struct Material {
    pub name: String,
    pub dry: Stereo,
    /// samples of input; what follows is the tail
    pub play: usize,
    power: Vec<f64>,
    floor: f64,
    lufs: f64,
    crest_db: f64,
    envelope: Vec<f64>,
    /// the low band of the dry mid signal in 50 ms frames, only where the material has a low end
    low: Option<Vec<f64>>,
}

/// What one render did to one material.
#[derive(Clone, Debug, Default)]
pub struct Heard {
    /// RMS difference to dry in dB per third octave and frame after matching loudness: how audible the effect is
    pub change: f64,
    /// loudness of the wet signal minus the dry one, LU
    pub level_lu: f64,
    pub peak_db: f64,
    /// change of the crest factor (transients kept or flattened), dB
    pub crest_d: f64,
    /// correlation of the 10 ms envelopes, dry against wet
    pub envelope: f64,
    /// level under 120 Hz where the dry signal is loud there, wet minus dry, as played (not matched); None without a low end
    pub low_db: Option<f64>,
    /// seconds after the input until the output stays 40 dB under its playing level
    pub tail_s: f64,
    pub ends: bool,
    /// largest rise of a 2 s block of the tail over an earlier one, dB
    pub rise_db: f64,
    /// the picture for distances: mid then side, dB above the floor, level matched
    pub picture: Vec<f32>,
}

fn db(p: f64) -> f64 { 10.0 * (p + 1e-12).log10() }

fn mean_square(x: &Stereo, from: usize, to: usize) -> f64 {
    let s: f64 = (from..to).map(|i| 0.5 * ((x.l[i] as f64).powi(2) + (x.r[i] as f64).powi(2))).sum();
    s / (to - from).max(1) as f64
}

fn peak(x: &Stereo, to: usize) -> f64 { x.l[..to].iter().chain(&x.r[..to]).fold(0.0f64, |m, v| m.max(v.abs() as f64)) }

/// Integrated loudness after ITU-R BS.1770: K weighting, 400 ms blocks, gates at -70 LUFS and 10 LU under the rest.
pub fn lufs(l: &[f32], r: &[f32]) -> f64 {
    let square = |x: &[f32]| -> Vec<f64> { k_gewicht(x).into_iter().map(|v| v * v).collect() };
    let (a, b) = (square(l), square(r));
    let (block, hop) = (SR * 2 / 5, SR / 10);
    let z: Vec<f64> = (0..).map(|k| k * hop).take_while(|s| s + block <= a.len()).map(|s| (s..s + block).map(|i| a[i] + b[i]).sum::<f64>() / block as f64).collect();
    let loud = |p: f64| -0.691 + db(p);
    let mean = |v: &[f64]| v.iter().sum::<f64>() / v.len().max(1) as f64;
    let above: Vec<f64> = z.iter().copied().filter(|p| loud(*p) > -70.0).collect();
    if above.is_empty() { return -120.0 }
    let gate = loud(mean(&above)) - 10.0;
    loud(mean(&above.into_iter().filter(|p| loud(*p) > gate).collect::<Vec<_>>()))
}

/// Band power per frame: first all frames of the mid signal, then all of the side signal.
fn powers(x: &Stereo, to: usize) -> Vec<f64> {
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(FRAME);
    let window: Vec<f64> = (0..FRAME).map(|i| 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / FRAME as f64).cos()).collect();
    let norm = 2.0 / (FRAME as f64 * window.iter().map(|w| w * w).sum::<f64>());
    let df = SR as f64 / FRAME as f64;
    let mut shares = vec![];
    for b in 0..BANDS {
        let centre = 1000.0 * 2f64.powf((b as f64 - 15.0) / 3.0);
        let (lo, hi) = (centre * 2f64.powf(-1.0 / 6.0), centre * 2f64.powf(1.0 / 6.0));
        for k in 0..=FRAME / 2 {
            let part = (((k as f64 + 0.5) * df).min(hi) - ((k as f64 - 0.5) * df).max(lo)) / df;
            if part > 0.0 { shares.push((k, b, part)) }
        }
    }
    let n = to / HOP;
    let mut out = vec![0.0; 2 * n * BANDS];
    let (mut input, mut spectrum) = (fft.make_input_vec(), fft.make_output_vec());
    for (side, sign) in [(0, 1.0), (1, -1.0)] {
        for k in 0..n {
            for (i, v) in input.iter_mut().enumerate() {
                let j = k * HOP + i;
                *v = if j < x.len() { 0.5 * (x.l[j] as f64 + sign * x.r[j] as f64) * window[i] } else { 0.0 };
            }
            fft.process(&mut input, &mut spectrum).expect("frame length");
            let cells = &mut out[(side * n + k) * BANDS..][..BANDS];
            for (bin, b, part) in &shares { cells[*b] += spectrum[*bin].norm_sqr() * part * norm }
        }
    }
    out
}

/// 10 ms envelope in dB
fn envelope(x: &Stereo, to: usize) -> Vec<f64> {
    let s = SR / 100;
    (0..to / s).map(|k| db(mean_square(x, k * s, (k + 1) * s))).collect()
}

/// The mid signal under `LOW_HZ` (two second-order low-passes), as energy per 50 ms frame of the input.
fn low_frames(x: &Stereo, to: usize) -> Vec<f64> {
    let w = std::f64::consts::TAU * LOW_HZ / SR as f64;
    let (cos, alpha) = (w.cos(), w.sin() / std::f64::consts::SQRT_2);
    let a0 = 1.0 + alpha;
    let (b0, b1, a1, a2) = ((1.0 - cos) / 2.0 / a0, (1.0 - cos) / a0, -2.0 * cos / a0, (1.0 - alpha) / a0);
    let mut y: Vec<f64> = (0..to).map(|i| 0.5 * (x.l[i] + x.r[i]) as f64).collect();
    for _ in 0..2 {
        let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
        for v in y.iter_mut() {
            let out = b0 * *v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
            (x2, x1, y2, y1) = (x1, *v, y1, out);
            *v = out;
        }
    }
    y.chunks(SR / 20).map(|c| c.iter().map(|v| v * v).sum::<f64>()).collect()
}

fn correlation(a: &[f64], b: &[f64]) -> f64 {
    let n = a.len().min(b.len()) as f64;
    let (ma, mb) = (a.iter().sum::<f64>() / n, b.iter().sum::<f64>() / n);
    let (mut ab, mut aa, mut bb) = (0.0, 0.0, 0.0);
    for (x, y) in a.iter().zip(b) {
        ab += (x - ma) * (y - mb);
        aa += (x - ma) * (x - ma);
        bb += (y - mb) * (y - mb);
    }
    if aa < 1e-9 || bb < 1e-9 { return if aa < 1e-9 && bb < 1e-9 { 1.0 } else { 0.0 } }
    ab / (aa * bb).sqrt()
}

fn picture(power: &[f64], offset_db: f64, floor: f64) -> Vec<f32> { power.iter().map(|p| (db(*p) + offset_db - floor).max(0.0) as f32).collect() }

/// RMS difference in dB over the cells where at least one of the two is above the floor, over all materials of two sounds.
pub fn distance(a: &[Vec<f32>], b: &[Vec<f32>]) -> f64 {
    let (mut sum, mut n) = (0.0f64, 0usize);
    for (x, y) in a.iter().zip(b) {
        for (p, q) in x.iter().zip(y) {
            if *p > 0.0 || *q > 0.0 {
                sum += ((*p - *q) as f64).powi(2);
                n += 1;
            }
        }
    }
    (sum / n.max(1) as f64).sqrt()
}

impl Material {
    pub fn new(name: &str, input: Stereo) -> Material {
        let play = input.len();
        let mut dry = input;
        dry.l.resize(play + TAIL, 0.0);
        dry.r.resize(play + TAIL, 0.0);
        let power = powers(&dry, play + PICTURE_TAIL);
        let floor = power.iter().map(|p| db(*p)).fold(-200.0, f64::max) - FLOOR_DB;
        let env = envelope(&dry, play);
        let top = env.iter().copied().fold(-200.0, f64::max);
        let env = env.into_iter().map(|v| v.max(top - FLOOR_DB)).collect();
        let low = low_frames(&dry, play);
        let total: f64 = (0..play).map(|i| (0.5 * (dry.l[i] + dry.r[i]) as f64).powi(2)).sum();
        let low = (low.iter().sum::<f64>() > LOW_SHARE * total).then_some(low);
        let lufs = lufs(&dry.l[..play], &dry.r[..play]);
        let crest_db = 20.0 * (peak(&dry, play) + 1e-9).log10() - db(mean_square(&dry, 0, play));
        Material { name: name.to_string(), dry, play, power, floor, lufs, crest_db, envelope: env, low }
    }

    pub fn lufs(&self) -> f64 { self.lufs }
}

/// seconds of tail, whether it ended, and the largest rise between its blocks
fn tail(m: &Material, wet: &Stereo) -> (f64, bool, f64) {
    let playing = db(mean_square(wet, 0, m.play));
    let step = SR / 10;
    let n = (wet.len() - m.play) / step;
    let bound = (playing - 40.0).max(-80.0);
    let last = (0..n).rev().find(|k| db(mean_square(wet, m.play + k * step, m.play + (k + 1) * step)) > bound);
    let seconds = last.map_or(0.0, |k| (k + 1) as f64 * 0.1);
    let ends = seconds < n as f64 * 0.1 - 0.5;
    let (mut lowest, mut rise) = (f64::INFINITY, 0.0f64);
    for k in 0..(wet.len() - m.play) / RISE_BLOCK {
        let level = db(mean_square(wet, m.play + k * RISE_BLOCK, m.play + (k + 1) * RISE_BLOCK));
        if level > (playing - 60.0).max(-90.0) { rise = rise.max(level - lowest) }
        lowest = lowest.min(level);
    }
    (seconds, ends, rise.max(0.0))
}

/// `wet` has the length of the material (input and tail) and no latency.
pub fn hear(m: &Material, wet: &Stereo) -> Heard {
    assert_eq!(wet.len(), m.dry.len(), "wet and dry have one length");
    let loud = lufs(&wet.l[..m.play], &wet.r[..m.play]);
    let matching = if loud > -100.0 { m.lufs - loud } else { 0.0 };
    let seen = picture(&powers(wet, m.play + PICTURE_TAIL), matching, m.floor);
    let dry = picture(&m.power, 0.0, m.floor);
    let change = distance(std::slice::from_ref(&dry), std::slice::from_ref(&seen));
    let wet_crest = 20.0 * (peak(wet, m.play) + 1e-9).log10() - db(mean_square(wet, 0, m.play));
    let top = envelope(&m.dry, m.play).into_iter().fold(-200.0, f64::max);
    let env: Vec<f64> = envelope(wet, m.play).into_iter().map(|v| (v + matching).max(top - FLOOR_DB)).collect();
    let low_db = m.low.as_ref().map(|d| {
        let loudest = d.iter().copied().fold(0.0, f64::max);
        let w = low_frames(wet, m.play);
        let (mut a, mut b) = (0.0, 0.0);
        for (x, y) in d.iter().zip(&w) {
            if *x >= 0.25 * loudest { (a, b) = (a + x, b + y) }
        }
        db(b) - db(a)
    });
    let (tail_s, ends, rise_db) = tail(m, wet);
    Heard { change, level_lu: loud - m.lufs, peak_db: 20.0 * (peak(wet, wet.len()) + 1e-9).log10(), crest_d: wet_crest - m.crest_db,
        envelope: correlation(&m.envelope, &env), low_db, tail_s, ends, rise_db, picture: seen }
}

/// A 32-bit float stereo WAV at 48 kHz (the starter loops).
pub fn read_wav(path: &Path) -> Result<Stereo, String> {
    let b = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let bad = || format!("{}: not a 32-bit float stereo WAV at 48 kHz", path.display());
    if b.len() < 12 || &b[0..4] != b"RIFF" || &b[8..12] != b"WAVE" { return Err(bad()) }
    let u32at = |o: usize| u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as usize;
    let (mut o, mut float) = (12, false);
    while o + 8 <= b.len() {
        let (n, k) = (u32at(o + 4), o + 8);
        if &b[o..o + 4] == b"fmt " && k + 16 <= b.len() { float = b[k] == 3 && b[k + 2] == 2 && u32at(k + 4) == SR && b[k + 14] == 32 }
        if &b[o..o + 4] == b"data" {
            if !float || k + n > b.len() { break }
            let x: Vec<f32> = b[k..k + n].chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
            return Ok(Stereo { l: x.iter().step_by(2).copied().collect(), r: x.iter().skip(1).step_by(2).copied().collect() });
        }
        o = k + n + n % 2;
    }
    Err(bad())
}
