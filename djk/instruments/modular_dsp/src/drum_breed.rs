//! Breeding drum instruments (`src/bin/preset_breed.rs`): one strike per sound of the kit, what a strike measures, how far two kits are
//! apart, and whether a child of kept drum presets is usable. A held note or a chord says nothing about a kit, so every sound is struck
//! and judged by itself: how fast it starts and how long it rings, how bright and how noisy it is, its crest, its level within the kit,
//! and for the low ones the pitch of the body and how far the pitch falls. Offline only, no node calls it.
use crate::Programm;
use realfft::RealFftPlanner;
use serde_json::Value;

pub const SR: f64 = 48_000.0;
/// The sounds of the loudness reference pattern (`lautheit.rs`): kick, snare, closed hat. They count twice in the distance of two kits.
pub const MAIN_NOTES: [u8; 3] = [36, 38, 42];
/// The notes a `trommeln` kit answers with a sound of its own; the pedal hat and the second tom, snare and cymbal notes repeat these.
const KIT: [u8; 11] = [36, 38, 42, 46, 39, 37, 41, 45, 48, 49, 51];
/// Boom, cowbell and clave: the 808 alone (`modell` 1).
const KIT_808: [u8; 3] = [35, 56, 75];
/// Velocity of a strike (MIDI 100) and how long the key stays down, as in the loudness pattern.
const VELOCITY: f32 = 100.0 / 127.0;
const KEY_DOWN: usize = 6_000;
/// A strike is followed until it is 40 dB under its loudest sample for 0.2 s, at most this long.
const LONGEST: usize = 4 * 48_000;
/// Samples the smoothers of the graph get before the strike.
const SETTLE: usize = 4_800;
const WIN: usize = 1024;
const HOP: usize = 256;
const BANDS: usize = 36;
/// Time segments of the timbre of a strike, in seconds.
const SEG: [(f64, f64); 6] = [(0.0, 0.01), (0.01, 0.05), (0.05, 0.15), (0.15, 0.4), (0.4, 1.0), (1.0, 4.0)];
/// The end of a strike: this far under its loudest sample.
const END_DB: f64 = -30.0;
/// The low end is followed (body, pitch fall) when the part under this frequency carries the sound: half of its energy or more (kick,
/// boom, toms; a snare or a clap is noise first, and its zero crossings say nothing). 700 Hz holds the highest tom tune (500 Hz).
const LOW_HZ: f64 = 700.0;
const LOW_SHARE: f64 = 0.5;

/// The notes of a drum graph, one per sound: the GM notes of a `trommeln` kit, the notes a note switch (`notenwahl`) sorts its pads by
/// (drum-synth), else one (the graph is one sound, its pitch follows the key: note 60, the probe note of the drum recipes).
pub fn kit_notes(graph: &str) -> Result<Vec<u8>, String> {
    let g: Value = serde_json::from_str(graph).map_err(|e| format!("graph: {e}"))?;
    let nodes = g["knoten"].as_array().ok_or("graph: no nodes")?;
    if let Some(kit) = nodes.iter().find(|n| n["art"] == "trommeln") {
        let mut notes = KIT.to_vec();
        if kit["modell"].as_f64() == Some(1.0) { notes.extend(KIT_808) }
        return Ok(notes);
    }
    for switch in nodes.iter().filter(|n| n["art"] == "notenwahl") {
        let notes: Vec<u8> = (1..=16).filter_map(|i| switch[format!("n{i}")].as_u64()).filter(|n| (1..=127).contains(n)).map(|n| n as u8).collect();
        if notes.len() >= 3 { return Ok(notes) }
    }
    Ok(vec![60])
}

fn sound_name(note: u8) -> &'static str {
    match note {
        35 => "boom", 36 => "kick", 37 => "rim", 38 => "snare", 39 => "clap", 41 => "low tom", 42 => "closed hat", 45 => "mid tom",
        46 => "open hat", 48 => "high tom", 49 => "cymbal", 51 => "ride", 56 => "cowbell", 75 => "clave", _ => "sound",
    }
}

/// What one strike measures. `body_hz` and `drop_st` are 0 for a sound without a low end.
#[derive(Clone, Debug)]
pub struct Hit {
    /// from the strike to 80 % of the loudest millisecond
    pub attack_ms: f64,
    /// from there to the last moment within 30 dB of the loudest
    pub decay_ms: f64,
    /// power-weighted mean frequency
    pub centre_hz: f64,
    /// spectral flatness 100 Hz..16 kHz: 0 is white noise, far below 0 a tone
    pub noise_db: f64,
    pub crest_db: f64,
    /// RMS of the sounding part and the loudest sample, dB of full scale
    pub level_db: f64,
    pub peak_db: f64,
    /// pitch of the low end once it has settled
    pub body_hz: f64,
    /// how far the pitch falls from the first cycles to the body, semitones
    pub drop_st: f64,
    /// mel bands per time segment, dB against the whole strike (a louder strike of the same sound has the same values)
    pub timbre: Vec<f64>,
}

const SILENT_DB: f64 = -100.0;

fn db(v: f64) -> f64 { 20.0 * v.max(1e-5).log10() }

fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(f64::total_cmp);
    if v.is_empty() { return 0.0 }
    0.5 * (v[(v.len() - 1) / 2] + v[v.len() / 2])
}

/// The body of a low sound: the strongest frequency under `LOW_HZ` once the pitch fall is over (from 30 ms on). A spectral peak, so
/// that a second partial or some noise does not move it.
fn strongest_low(x: &[f64]) -> f64 {
    const N: usize = 1 << 15;
    let from = 1_440.min(x.len() / 4);
    let seg = &x[from..x.len().min(from + N)];
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(N);
    let (mut input, mut spectrum) = (fft.make_input_vec(), fft.make_output_vec());
    for (i, v) in seg.iter().enumerate() { input[i] = v * (0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / seg.len() as f64).cos()) }
    fft.process(&mut input, &mut spectrum).expect("frame length");
    let bin = SR / N as f64;
    let level = |i: usize| (spectrum[i].norm_sqr() + 1e-30).ln();
    let k = ((25.0 / bin) as usize..=(LOW_HZ / bin) as usize).max_by(|a, b| level(*a).total_cmp(&level(*b))).expect("bins");
    let (a, b, c) = (level(k - 1), level(k), level(k + 1));
    let off = if a + c < 2.0 * b { 0.5 * (a - c) / (a - 2.0 * b + c) } else { 0.0 };   // parabola through the peak and its neighbours
    (k as f64 + off) * bin
}

/// (frequency, sample where it begins) of every whole cycle behind a low-pass at `LOW_HZ`, and the energy behind it. A cycle runs over
/// two zero crossings; the strike itself counts as the first one (a drum starts its tone at zero), so the fast first cycles are seen.
fn low_cycles(x: &[f64]) -> (Vec<(f64, usize)>, f64) {
    let w = std::f64::consts::TAU * LOW_HZ / SR;
    let (alpha, cos) = (w.sin() / std::f64::consts::SQRT_2, w.cos());
    let (b0, a0, a1, a2) = ((1.0 - cos) / 2.0, 1.0 + alpha, -2.0 * cos, 1.0 - alpha);
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    let mut low = Vec::with_capacity(x.len());
    for &s in x {
        let y = (b0 * s + 2.0 * b0 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0;
        low.push(y);
        (x2, x1, y2, y1) = (x1, s, y1, y);
    }
    let mut crossings = vec![0.0];
    for i in 1..low.len() {
        let (a, b) = (low[i - 1], low[i]);
        if (a < 0.0 && b >= 0.0) || (a > 0.0 && b <= 0.0) { crossings.push(i as f64 - b / (b - a)) }
    }
    (crossings.windows(3).map(|c| (SR / (c[2] - c[0]), c[0] as usize)).collect(), low.iter().map(|v| v * v).sum())
}

fn mel_bank() -> Vec<Vec<f64>> {
    let mel = |f: f64| 2595.0 * (1.0 + f / 700.0).log10();
    let hz = |m: f64| 700.0 * (10f64.powf(m / 2595.0) - 1.0);
    let (lo, hi) = (mel(45.0), mel(15_000.0));
    let edge: Vec<f64> = (0..BANDS + 2).map(|i| hz(lo + (hi - lo) * i as f64 / (BANDS + 1) as f64)).collect();
    (0..BANDS).map(|b| {
        let mut w: Vec<f64> = (0..=WIN / 2).map(|i| { let f = i as f64 * SR / WIN as f64; ((f - edge[b]) / (edge[b + 1] - edge[b])).min((edge[b + 2] - f) / (edge[b + 2] - edge[b + 1])).max(0.0) }).collect();
        if w.iter().sum::<f64>() == 0.0 { w[(edge[b + 1] * WIN as f64 / SR).round() as usize] = 1.0 }   // a band narrower than a bin
        w
    }).collect()
}

/// Measures one strike; `x` is the mono signal from the strike on.
pub fn measure_hit(x: &[f64]) -> Hit {
    let peaks: Vec<f64> = x.chunks(48).map(|c| c.iter().fold(0.0f64, |m, v| m.max(v.abs()))).collect();
    let top = peaks.iter().fold(0.0f64, |m, v| m.max(*v));
    if db(top) <= SILENT_DB + 1.0 {
        return Hit { attack_ms: 0.0, decay_ms: 0.0, centre_hz: 20.0, noise_db: SILENT_DB, crest_db: 0.0, level_db: SILENT_DB, peak_db: SILENT_DB,
            body_hz: 0.0, drop_st: 0.0, timbre: vec![-50.0; SEG.len() * BANDS] };
    }
    let attack = peaks.iter().position(|p| *p >= 0.8 * top).unwrap_or(0);
    let limit = top * 10f64.powf(END_DB / 20.0);
    // 10 ms steps, so that the zero crossings of a low tone do not end a sound
    let last = peaks.chunks(10).rposition(|c| c.iter().any(|p| *p >= limit)).unwrap_or(0);
    let sounding = &x[..((last + 1) * 480).min(x.len())];
    let rms = (sounding.iter().map(|v| v * v).sum::<f64>() / sounding.len() as f64).sqrt();

    let window: Vec<f64> = (0..WIN).map(|i| 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / WIN as f64).cos()).collect();
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(WIN);
    let mut pad = vec![0.0; WIN / 2];
    pad.extend_from_slice(sounding);
    pad.resize(pad.len() + WIN, 0.0);
    let (mut input, mut spectrum, mut total) = (fft.make_input_vec(), fft.make_output_vec(), vec![0.0; WIN / 2 + 1]);
    let bank = mel_bank();
    let mut segments = vec![0.0; SEG.len() * BANDS];
    for k in 0..(sounding.len() + WIN / 2) / HOP {
        for (i, v) in input.iter_mut().enumerate() { *v = pad[k * HOP + i] * window[i] }
        fft.process(&mut input, &mut spectrum).expect("frame length");
        let power: Vec<f64> = spectrum.iter().map(|c| c.norm_sqr()).collect();
        for (t, p) in total.iter_mut().zip(&power) { *t += p }
        let time = (k * HOP) as f64 / SR;
        if let Some(s) = SEG.iter().position(|(from, to)| time >= *from && time < *to) {
            for (b, w) in bank.iter().enumerate() { segments[s * BANDS + b] += w.iter().zip(&power).map(|(a, p)| a * p).sum::<f64>() }
        }
    }
    let energy: f64 = segments.iter().sum::<f64>() + 1e-20;
    let timbre = segments.iter().map(|e| 10.0 * (e / energy + 1e-5).log10()).collect();
    let bin = SR / WIN as f64;
    let centre = total.iter().enumerate().skip(1).map(|(i, p)| i as f64 * bin * p).sum::<f64>() / (total.iter().skip(1).sum::<f64>() + 1e-20);
    let band: Vec<f64> = total.iter().enumerate().filter(|(i, _)| (100.0..=16_000.0).contains(&(*i as f64 * bin))).map(|(_, p)| *p).collect();
    let mean = band.iter().sum::<f64>() / band.len() as f64 + 1e-20;
    let flat = (band.iter().map(|p| (p + mean * 1e-9).ln()).sum::<f64>() / band.len() as f64).exp() / mean;

    let (cycles, low) = low_cycles(sounding);
    let (mut body, mut drop) = (0.0, 0.0);
    if low >= LOW_SHARE * rms * rms * sounding.len() as f64 && cycles.len() >= 2 {
        body = strongest_low(sounding);
        drop = 12.0 * (median(cycles.iter().take(2).map(|c| c.0).collect()) / body).log2();
    }
    Hit { attack_ms: attack as f64, decay_ms: (((last + 1) * 10).saturating_sub(attack)) as f64, centre_hz: centre.max(20.0), noise_db: 10.0 * flat.max(1e-10).log10(),
        crest_db: db(top) - db(rms), level_db: db(rms), peak_db: db(top), body_hz: body, drop_st: drop, timbre }
}

/// Strikes `note` on a fresh program and follows the sound until it has rung out; mono.
pub fn strike(mut p: Programm, note: u8) -> Vec<f64> {
    for _ in 0..SETTLE { p.sample_stereo(); }
    p.note_an(note, VELOCITY);
    let (mut x, mut top, mut quiet) = (Vec::with_capacity(48_000), 0.0f64, 0);
    while x.len() < LONGEST && quiet < 2 {
        let mut block = 0.0f64;
        for _ in 0..4_800 {
            if x.len() == KEY_DOWN { p.note_aus(note) }
            let (l, r) = p.sample_stereo();
            let v = 0.5 * (l + r) as f64;
            let v = if v.is_finite() { v } else { 0.0 };
            block = block.max(v.abs());
            x.push(v);
        }
        top = top.max(block);
        quiet = if block <= top * 0.01 && x.len() > 9_600 { quiet + 1 } else { 0 };
    }
    x
}

/// One strike per sound of a kit.
#[derive(Clone, Debug)]
pub struct Kit {
    pub notes: Vec<u8>,
    pub hits: Vec<Hit>,
}

impl Kit {
    pub fn index(&self, note: u8) -> Option<usize> { self.notes.iter().position(|n| *n == note) }
}

/// The kit of one setting: `program` gives a fresh program with the knobs set.
pub fn render_kit(notes: &[u8], program: impl Fn() -> Programm) -> Kit {
    Kit { notes: notes.to_vec(), hits: notes.iter().map(|n| measure_hit(&strike(program(), *n))).collect() }
}

fn apart(a: &Hit, b: &Hit) -> f64 { (a.timbre.iter().zip(&b.timbre).map(|(x, y)| (x - y) * (x - y)).sum::<f64>() / a.timbre.len() as f64).sqrt() }

/// Distance of two kits of the same graph in dB per band: the root mean square over the sounds, kick, snare and closed hat twice.
pub fn distance(a: &Kit, b: &Kit) -> f64 {
    let weight = |n: &u8| if MAIN_NOTES.contains(n) { 2.0 } else { 1.0 };
    let sum: f64 = a.notes.iter().zip(a.hits.iter().zip(&b.hits)).map(|(n, (x, y))| weight(n) * apart(x, y).powi(2)).sum();
    (sum / a.notes.iter().map(weight).sum::<f64>()).sqrt()
}

/// A sound counts as another one from this distance on (dB per band).
const OTHER_HIT: f64 = 1.5;

/// How many sounds of two kits are audibly another one.
pub fn other_sounds(a: &Kit, b: &Kit) -> usize { a.hits.iter().zip(&b.hits).filter(|(x, y)| apart(x, y) >= OTHER_HIT).count() }

/// Whether two kits are the same one however far apart they measure: fewer than two sounds differ (a graph of one sound: none). One
/// swapped rim is no new kit.
pub fn same_kit(a: &Kit, b: &Kit) -> bool { other_sounds(a, b) < a.hits.len().min(2) }

/// Whether a child is too little of its own next to a kit that exists: the same kit, or, for a kit of three sounds or more, fewer
/// than two changed knob sections (`sections`) and fewer than three other sounds. One swapped CLAP / RIM or HATS section is two
/// sounds and nothing else.
pub fn near_copy(child: &Kit, of: &Kit, sections: usize) -> bool { same_kit(child, of) || (child.hits.len() >= 3 && sections < 2 && other_sounds(child, of) < 3) }

/// Room in dB a graph of one sound has around the levels of the kept ones: `values` holds the level of a sound against its kit,
/// which says nothing when the sound is the kit.
const ALONE_DB: f64 = 6.0;

/// The measures a usable child keeps inside the range of its parents: (name, the least room beyond that range, in the unit of `values`).
const MEASURES: [(&str, f64); 8] = [("attack", 0.5), ("decay", 0.32), ("brightness", 0.25), ("noise", 3.0), ("crest", 2.0), ("level", 3.0), ("body", 0.15), ("pitch fall", 3.0)];

/// The values of `MEASURES` of every sound of a kit: times and frequencies in octaves, levels against the mean of the kit.
fn values(kit: &Kit) -> Vec<[f64; 8]> {
    let mean = kit.hits.iter().map(|h| h.level_db).sum::<f64>() / kit.hits.len() as f64;
    kit.hits.iter().map(|h| [(h.attack_ms + 2.0).log2(), (h.decay_ms + 10.0).log2(), h.centre_hz.log2(), h.noise_db, h.crest_db,
        h.level_db - mean, if h.body_hz > 0.0 { h.body_hz.log2() } else { f64::NAN }, if h.body_hz > 0.0 { h.drop_st } else { f64::NAN }]).collect()
}

/// A measure back in its own unit, for a message.
fn plain(m: usize, v: f64) -> String {
    match m {
        0 => format!("{:.0} ms", v.exp2() - 2.0),
        1 => format!("{:.0} ms", v.exp2() - 10.0),
        2 | 6 => format!("{:.0} Hz", v.exp2()),
        7 => format!("{v:.1} semitones"),
        _ => format!("{v:+.1} dB"),
    }
}

/// What the kept kits do: the range of every measure of every sound, and how far each two sounds of a kit are apart at least.
pub struct Limits {
    /// per sound and measure (lowest, highest, every parent has it); None where fewer than three parents have the measure
    ranges: Vec<[Option<(f64, f64, bool)>; 8]>,
    /// (sound, sound, least distance among the parents)
    pairs: Vec<(usize, usize, f64)>,
    /// a graph of one sound: the level its sound may have, dB of full scale
    alone: Option<(f64, f64)>,
}

fn percentile(v: &[f64], q: f64) -> f64 {
    let x = q * (v.len() - 1) as f64;
    let i = x.floor() as usize;
    v[i] + (v[(i + 1).min(v.len() - 1)] - v[i]) * (x - i as f64)
}

impl Limits {
    /// The limits of a list of kept kits of one graph (at least one).
    pub fn of(parents: &[Kit]) -> Limits {
        let all: Vec<Vec<[f64; 8]>> = parents.iter().map(values).collect();
        let sounds = parents[0].notes.len();
        let ranges = (0..sounds).map(|s| std::array::from_fn(|m| {
            // a zap kick has no body: the other parents still say where a body may be
            let mut v: Vec<f64> = all.iter().map(|p| p[s][m]).filter(|x| !x.is_nan()).collect();
            if v.len() < parents.len().min(3) { return None }
            v.sort_by(f64::total_cmp);
            // the range of the kept ones, a tenth of its spread (and never less than the measure's own room) added on both sides
            let extra = (0.1 * (percentile(&v, 0.95) - percentile(&v, 0.05))).max(MEASURES[m].1);
            Some((v[0] - extra, v[v.len() - 1] + extra, v.len() == parents.len()))
        })).collect();
        let pairs = (0..sounds).flat_map(|a| (a + 1..sounds).map(move |b| (a, b)))
            .map(|(a, b)| (a, b, parents.iter().map(|k| apart(&k.hits[a], &k.hits[b])).fold(f64::INFINITY, f64::min))).collect();
        let level = |k: &Kit| k.hits[0].level_db;
        let alone = (sounds == 1).then(|| (parents.iter().map(level).fold(f64::INFINITY, f64::min) - ALONE_DB, parents.iter().map(level).fold(f64::NEG_INFINITY, f64::max) + ALONE_DB));
        Limits { ranges, pairs, alone }
    }

    /// Why a kit is not usable next to the kept ones; None when it is.
    pub fn fault(&self, kit: &Kit) -> Option<String> {
        // two sounds that turn into one say more about the kit than the measure of either; the closest such pair is named
        let close = self.pairs.iter().map(|(a, b, least)| (apart(&kit.hits[*a], &kit.hits[*b]), *a, *b, *least)).filter(|(now, _, _, least)| *now < 0.8 * least)
            .min_by(|x, y| (x.0 / x.3).total_cmp(&(y.0 / y.3)));
        if let Some((now, a, b, least)) = close {
            return Some(format!("{} and {} run together: {now:.1} dB apart, in the kept kits at least {least:.1}", sound_name(kit.notes[a]), sound_name(kit.notes[b])));
        }
        for ((s, row), range) in values(kit).iter().enumerate().zip(&self.ranges) {
            let name = format!("{} (note {})", sound_name(kit.notes[s]), kit.notes[s]);
            if kit.hits[s].peak_db <= SILENT_DB { return Some(format!("{name}: silent")) }
            if let Some((lo, hi)) = self.alone.filter(|(lo, hi)| !(*lo..=*hi).contains(&kit.hits[s].level_db)) {
                return Some(format!("{name}: level {:+.1} dBFS, kept sounds {lo:+.1} to {hi:+.1}", kit.hits[s].level_db));
            }
            // the level first: a sound that is gone says so, whatever else it does then
            for m in [5, 0, 1, 2, 3, 4, 6, 7] {
                let Some((lo, hi, every)) = range[m] else { continue };
                if row[m].is_nan() {
                    if every { return Some(format!("{name}: no low end, every kept kit has one")) }
                    continue;
                }
                if row[m] < lo || row[m] > hi { return Some(format!("{name}: {} {}, kept kits {} to {}", MEASURES[m].0, plain(m, row[m]), plain(m, lo), plain(m, hi))) }
            }
        }
        None
    }
}
