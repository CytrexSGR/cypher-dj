//! Breeds new presets of one instrument graph from presets that were kept: crosses two parents, renders each child, sorts out what is broken or
//! too close to something that exists, and sets the level. stdin: one JSON order, stdout: one JSON answer. The page server calls it
//! (djk/ui/presets/zucht.ts); how the numbers came about is in the skill djk-production, references/presets.md ("Breeding new presets").
//!
//! Order:  {graph: <path>, root: <sample dir>|null, drums?: true, note: 1..127, count: 1..24, seed, threads: 1..8, knobs: [nr...], groups: [[nr...]...],
//!          volume: nr|null, limit_ms?, parents: [{knobs: [k per entry of `knobs`], pins?: [[set, row, column, value]...]}...], known?: [the same]}
//! Answer: {children: [{a, b, near, pins_of, distance, lufs, chord_db, held_db, values: [...]}], tried, clean, min_distance, timed_out}
//!   a, b      the two parents (index); near: the parent that sounds closest; pins_of: the parent whose patch field pins the child has
//!   distance  to the closest of all parents, known sounds and earlier children, in dB per band (>= min_distance)
//!   timed_out `limit_ms` after the start the answer is written with the children finished by then, and the program ends; a child
//!             is finished (level set, held chord heard) as soon as it is found, so a heavy graph gives some instead of none
//! `known` are sounds that exist but are no parents (not heard yet, discarded): a child must be new next to them too.
//! A child takes every knob from one parent or the other (even tries: knob by knob, odd tries: whole groups), so a selector always stands on a stop
//! that a parent used. The volume knob then brings each child to the loudness rule of the library (`lautheit.json`: target on the reference phrase, never
//! past the chord bound); a graph without a volume knob keeps the level its knobs give. Exit 2 with a text on a bad order or graph.
//! The chord of that bound is held one second. A pitched instrument is also held longer, in the three positions of `HELD` (`held_db`,
//! the loudest of them): above -1 dBFS it is turned down, and a child that cannot be (no volume knob, or one that changes the timbre)
//! is dropped. Three positions are not all of them: another chord can still peak higher.
//!
//! With `drums: true` the graph is a drum instrument: no held note but one strike per sound of its kit (`drum_breed.rs`: what is measured, when
//! a child is usable, the distance of two kits, and when a kit is a near copy: one other sound, or one changed knob section with two);
//! the level rule is measured on the drum pattern (`lautheit.rs`), `note` is not used, and the answer of a run adds `strikes`, the number
//! of sounds struck.
//!
//! An order with `effect` breeds effect presets instead (a plugin effect or an effect graph), judged against the dry signal: its order,
//! answer and rules are those of `effect_breed.rs`.
//!
//! An order with `trim: [patches]` instead of parents only does that last step: {trimmed: [{values, lufs, chord_db, held_db, volume}]}.
//! An order with `measure: [patches]` changes nothing and tells how they sound: {measured: [{lufs, chord_db, held_db, distances: [to every patch of
//! the list]}]}, the distance in the measure of a breeding run. `held_db` is null for drums and the RAWLINE line.
use baukasten_dsp::drum_breed::{self, kit_notes, render_kit, Kit, Limits, MAIN_NOTES};
use baukasten_dsp::effect_breed;
use baukasten_dsp::lautheit::{akkord_spitze_db, daten_regel, drums_spitze_db, held_peak_db, phrase_drums, phrase_tonal, rawline_linie};
use baukasten_dsp::uebersetzen::uebersetze_mit_wurzel;
use baukasten_dsp::Programm;
use realfft::RealFftPlanner;
use serde_json::{json, Value};
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const SR: f64 = 48_000.0;
/// One note of 1.0 s and 0.6 s of its tail.
const HOLD: usize = 48_000;
const LEN: usize = 76_800;
const WIN: usize = 2048;
const HOP: usize = 480;
const BANDS: usize = 36;
/// Time segments of the timbre, in seconds: attack, start, body, end, release, tail.
const SEG: [(f64, f64); 6] = [(0.0, 0.05), (0.05, 0.2), (0.2, 0.6), (0.6, 1.0), (1.02, 1.2), (1.2, 1.55)];
const FEATURES: usize = BANDS * 7;
/// Children tried at most, and rendered per round (a small order stops early).
const TRIES: usize = 144;
const ROUND: usize = 24;
/// The volume knob stays between these positions; rounds of the search (each halves the range); a change of timbre (dB per band) that is not only level.
const VOLUME: (f32, f32) = (0.02, 1.0);
const VOLUME_ROUNDS: usize = 9;
/// Close enough to the rule: no second pass.
const LEVEL_DB: f64 = 0.3;
const OTHER_SOUND: f64 = 1.5;
/// Sample peak of the held chord at most (dBFS).
const HELD_DBFS: f64 = -1.0;
/// Where the chord of the level rule is held, in the order they are heard: semitones from it, and how long the keys stay down (s).
/// As written it catches a sound that swells. Sounds that stayed under the bound there passed it an octave lower, and three semitones
/// higher only when the partials had lined up, after half a minute (measured on the Phoenix drafts of 2026-12-22).
const HELD: [(i8, f32); 3] = [(0, 8.0), (-12, 16.0), (3, 30.0)];
/// A knob section is changed when one of its knobs moved by more than this share of its travel.
const SECTION_MOVE: f32 = 0.05;

fn stop(text: impl std::fmt::Display) -> ! {
    eprintln!("preset_breed: {text}");
    std::process::exit(2)
}

/// splitmix64: small, seedable, the same on every machine.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize { (self.next() % n as u64) as usize }
    fn coin(&mut self) -> bool { self.next() >> 63 == 1 }
}

struct Order { graph: String, full: String, solo: bool, line: bool, drums: Option<Vec<u8>>, root: Option<PathBuf>, note: u8, count: usize, seed: u64, threads: usize, limit: Option<Duration>, knobs: Vec<usize>, groups: Vec<Vec<usize>>, volume: Option<usize>, parents: Vec<Patch>, known: Vec<Patch>, trim: Option<Vec<Patch>>, measure: Option<Vec<Patch>> }

/// One setting of the graph: a value per knob and, where the graph has a patch field, its own pins (None = the pins of the graph).
#[derive(Clone)]
struct Patch { knobs: Vec<f32>, pins: Option<Vec<[f32; 4]>> }

fn read_order(v: &Value) -> Order {
    let int = |k: &str, lo: u64, hi: u64| v[k].as_u64().filter(|x| (lo..=hi).contains(x)).unwrap_or_else(|| stop(format!("{k}: a whole number {lo}..{hi} expected")));
    let knobs: Vec<usize> = v["knobs"].as_array().unwrap_or_else(|| stop("knobs: a list expected")).iter()
        .map(|k| k.as_u64().filter(|x| (1..=baukasten_dsp::REGLER as u64).contains(x)).unwrap_or_else(|| stop("knobs: knob numbers expected")) as usize).collect();
    let place = |nr: &Value| knobs.iter().position(|k| Some(*k as u64) == nr.as_u64());
    let patches = |key: &str| -> Vec<Patch> { v[key].as_array().into_iter().flatten().map(|p| {
        let row: Vec<f32> = p["knobs"].as_array().unwrap_or_else(|| stop(format!("{key}: a list of knob values expected"))).iter()
            .map(|x| x.as_f64().filter(|x| (0.0..=1.0).contains(x)).unwrap_or_else(|| stop(format!("{key}: values 0..1 expected"))) as f32).collect();
        if row.len() != knobs.len() { stop(format!("{key}: one value per knob expected")) }
        let pins = p["pins"].as_array().map(|l| l.iter().map(|e| {
            let q: Vec<f32> = e.as_array().into_iter().flatten().filter_map(|x| x.as_f64()).map(|x| x as f32).collect();
            <[f32; 4]>::try_from(q).unwrap_or_else(|_| stop(format!("{key}: a pin is [set, row, column, value]")))
        }).collect());
        Patch { knobs: row, pins }
    }).collect() };
    let (parents, known) = (patches("parents"), patches("known"));
    let trim = v["trim"].is_array().then(|| patches("trim"));
    let measure = v["measure"].is_array().then(|| patches("measure"));
    if trim.is_none() && measure.is_none() && parents.len() < 3 { stop("parents: at least 3 expected") }
    let path = v["graph"].as_str().unwrap_or_else(|| stop("graph: a path expected"));
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| stop(format!("{path}: {e}")));
    let mut graph: Value = serde_json::from_str(&text).unwrap_or_else(|e| stop(format!("{path}: {e}")));
    let (full, solo) = (graph.to_string(), graph["stimmen"].as_u64() == Some(1));
    graph["stimmen"] = json!(1);   // one note sounds the same with one voice and renders two to four times faster
    let mut groups: Vec<Vec<usize>> = v["groups"].as_array().map(|g| g.iter().map(|x| x.as_array().into_iter().flatten().filter_map(place).collect::<Vec<_>>()).filter(|x| !x.is_empty()).collect()).unwrap_or_default();
    let grouped: Vec<usize> = groups.iter().flatten().copied().collect();
    groups.extend((0..knobs.len()).filter(|i| !grouped.contains(i)).map(|i| vec![i]));
    let drums = (v["drums"] == true).then(|| kit_notes(&full).unwrap_or_else(|e| stop(format!("{path}: {e}"))));
    Order { graph: graph.to_string(), full, solo, line: path.ends_with("rawline-stimme.json"), drums, root: v["root"].as_str().map(PathBuf::from), note: int("note", 1, 127) as u8, count: int("count", 1, 24) as usize, seed: v["seed"].as_u64().unwrap_or(1),
        threads: int("threads", 1, 8) as usize, limit: (!v["limit_ms"].is_null()).then(|| Duration::from_millis(int("limit_ms", 1, 3_600_000))), volume: place(&v["volume"]), knobs, groups, parents, known, trim, measure }
}

/// Timbre and health of one rendered note.
#[derive(Clone)]
struct Sound { timbre: Vec<f64>, rms: f64, health: [f64; 5] }

struct Meter { bank: Vec<Vec<f64>>, window: Vec<f64>, long: Vec<f64>, f0: f64 }
impl Meter {
    fn new(note: u8) -> Self {
        let mel = |f: f64| 2595.0 * (1.0 + f / 700.0).log10();
        let hz = |m: f64| 700.0 * (10f64.powf(m / 2595.0) - 1.0);
        let (lo, hi) = (mel(45.0), mel(15_000.0));
        let edge: Vec<f64> = (0..BANDS + 2).map(|i| hz(lo + (hi - lo) * i as f64 / (BANDS + 1) as f64)).collect();
        let bins: Vec<f64> = (0..=WIN / 2).map(|i| i as f64 * SR / WIN as f64).collect();
        let bank = (0..BANDS).map(|b| {
            let mut w: Vec<f64> = bins.iter().map(|f| ((f - edge[b]) / (edge[b + 1] - edge[b])).min((edge[b + 2] - f) / (edge[b + 2] - edge[b + 1])).max(0.0)).collect();
            if w.iter().sum::<f64>() == 0.0 {   // a band narrower than a bin: its nearest bin
                let i = bins.iter().enumerate().min_by(|x, y| (x.1 - edge[b + 1]).abs().total_cmp(&(y.1 - edge[b + 1]).abs())).unwrap().0;
                w[i] = 1.0;
            }
            w
        }).collect();
        let hann = |n: usize| (0..n).map(|i| 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / (n - 1) as f64).cos()).collect();
        Meter { bank, window: hann(WIN), long: hann(24_000), f0: 440.0 * 2f64.powf((note as f64 - 69.0) / 12.0) }
    }

    fn power(planner: &mut RealFftPlanner<f64>, x: impl Iterator<Item = f64>, n: usize) -> Vec<f64> {
        let fft = planner.plan_fft_forward(n);
        let mut t: Vec<f64> = x.collect();
        let mut s = fft.make_output_vec();
        fft.process(&mut t, &mut s).expect("fft length");
        s.iter().map(|c| c.norm_sqr()).collect()
    }

    fn measure(&self, planner: &mut RealFftPlanner<f64>, x: &[f64], peak: f64) -> Sound {
        let mut pad = vec![0.0; WIN / 2];
        pad.extend_from_slice(x);
        pad.resize(pad.len() + WIN / 2, 0.0);
        let frames = (pad.len() - WIN) / HOP + 1;
        let spec: Vec<Vec<f64>> = (0..frames).map(|k| Self::power(planner, pad[k * HOP..k * HOP + WIN].iter().zip(&self.window).map(|(a, w)| a * w), WIN)).collect();
        let bands: Vec<Vec<f64>> = spec.iter().map(|p| self.bank.iter().map(|w| w.iter().zip(p).map(|(a, b)| a * b).sum()).collect()).collect();
        let time = |k: usize| (k * HOP) as f64 / SR;
        let held: Vec<f64> = (0..frames).filter(|k| time(*k) < 1.0).map(|k| bands[k].iter().sum()).collect();
        let reference = held.iter().sum::<f64>() / held.len() as f64 + 1e-9;
        let db = |v: f64| 10.0 * (v / reference + 1e-5).log10();
        let mut timbre = Vec::with_capacity(FEATURES);
        for (from, to) in SEG {
            let k: Vec<usize> = (0..frames).filter(|k| time(*k) >= from && time(*k) < to).collect();
            timbre.extend((0..BANDS).map(|b| db(k.iter().map(|i| bands[*i][b]).sum::<f64>() / k.len() as f64)));
        }
        let body: Vec<usize> = (0..frames).filter(|k| time(*k) >= 0.2 && time(*k) < 1.0).collect();
        timbre.extend((0..BANDS).map(|b| {   // how much each band moves while the note is held
            let v: Vec<f64> = body.iter().map(|k| db(bands[*k][b])).collect();
            let m = v.iter().sum::<f64>() / v.len() as f64;
            1.5 * (v.iter().map(|a| (a - m) * (a - m)).sum::<f64>() / v.len() as f64).sqrt()
        }));
        let long = Self::power(planner, x[12_000..36_000].iter().zip(&self.long).map(|(a, w)| a * w), 24_000);
        let total = long.iter().sum::<f64>() + 1e-12;
        let (mut harmonic, mut low) = (0.0, 0.0);
        for (i, p) in long.iter().enumerate() {
            let (f, half) = (i as f64 * SR / 24_000.0, self.f0 / 2.0);
            if ((f / half + 0.5).rem_euclid(1.0) - 0.5).abs() * half < 4.0 { harmonic += p }
            if f < 38.0 { low += p }
        }
        let rms = (x[..HOLD].iter().map(|a| a * a).sum::<f64>() / HOLD as f64).sqrt();
        let mean = x.iter().sum::<f64>() / x.len() as f64;
        let start: Vec<f64> = (0..=WIN / 2).map(|i| (0..frames).filter(|k| time(*k) >= 0.05 && time(*k) < 0.6).map(|k| spec[k][i]).sum()).collect();
        let centre = start.iter().enumerate().map(|(i, p)| i as f64 * SR / WIN as f64 * p).sum::<f64>() / (start.iter().sum::<f64>() + 1e-12);
        let (rms_db, peak_db) = (20.0 * (rms + 1e-7).log10(), 20.0 * (peak + 1e-7).log10());
        Sound { timbre, rms: rms_db, health: [peak_db - rms_db, harmonic / total, low / total, mean.abs() / (rms + 1e-9), centre.max(20.0).log2()] }
    }
}

fn distance(a: &Sound, b: &Sound) -> f64 { (a.timbre.iter().zip(&b.timbre).map(|(x, y)| (x - y) * (x - y)).sum::<f64>() / FEATURES as f64).sqrt() }

/// `f(i)` for 0..n on the threads of the order, in order.
fn spread<T: Send + Clone>(o: &Order, n: usize, f: impl Fn(usize) -> T + Sync) -> Vec<T> {
    let next = AtomicUsize::new(0);
    let out = Mutex::new(vec![None; n]);
    std::thread::scope(|s| for _ in 0..o.threads.min(n) {
        s.spawn(|| loop {
            let i = next.fetch_add(1, Ordering::Relaxed);
            if i >= n { break }
            let v = f(i);
            out.lock().unwrap()[i] = Some(v);
        });
    });
    out.into_inner().unwrap().into_iter().map(|v| v.expect("every place is computed")).collect()
}

fn program(o: &Order, graph: &str, patch: &Patch) -> Programm {
    let mut p = uebersetze_mit_wurzel(graph, SR as f32, o.root.as_deref()).unwrap_or_else(|e| stop(format!("graph: {e:?}")));
    for (nr, v) in o.knobs.iter().zip(&patch.knobs) { p.setze_regler(*nr, *v) }
    if let Some(pins) = &patch.pins {
        p.stifte_grund(false, true);
        for q in pins { p.stift_sofort(q[0] as usize, q[1] as usize, q[2] as usize, q[3]); }
    }
    p
}

fn render(o: &Order, m: &Meter, sets: &[Patch]) -> Vec<Sound> {
    spread(o, sets.len(), |i| {
        let mut p = program(o, &o.graph, &sets[i]);
        for _ in 0..4800 { p.sample_stereo(); }   // smoothers settle
        p.note_an(o.note, 0.8);
        let (mut x, mut peak) = (Vec::with_capacity(LEN), 0f32);
        for t in 0..LEN {
            if t == HOLD { p.note_aus(o.note) }
            let (l, r) = p.sample_stereo();
            let mono = 0.5 * (l + r);
            peak = peak.max(l.abs()).max(r.abs());
            x.push(if mono.is_finite() { mono as f64 } else { 0.0 });
        }
        m.measure(&mut RealFftPlanner::new(), &x, peak as f64)
    })
}

/// Loudness of the reference phrase (LUFS) and chord peak (dBFS) of each patch, with all voices of the graph; RAWLINE is measured on its line, a drum
/// instrument on the drum pattern (kick, snare, hat; one sound alone where it is no kit) and its peak.
fn loudness(o: &Order, sets: &[Patch]) -> Vec<(f64, f64)> {
    if o.line { return spread(o, sets.len(), |i| rawline_linie(&mut program(o, &o.full, &sets[i]))) }
    if let Some(notes) = &o.drums {
        let pattern: &[u8] = if MAIN_NOTES.iter().all(|n| notes.contains(n)) { &MAIN_NOTES } else { &notes[..1] };
        return spread(o, sets.len(), |i| (phrase_drums(&mut program(o, &o.full, &sets[i]), pattern), drums_spitze_db(&mut program(o, &o.full, &sets[i]), pattern)));
    }
    spread(o, sets.len(), |i| (phrase_tonal(&mut program(o, &o.full, &sets[i])), akkord_spitze_db(&mut program(o, &o.full, &sets[i]), o.solo)))
}

/// How a run hears a setting. A pitched instrument is judged on one held note, a drum instrument on a strike per sound.
trait Ear {
    type Heard: Clone + Send;
    fn hear(&self, o: &Order, sets: &[Patch]) -> Vec<Self::Heard>;
    /// the short take of the volume search: its level and whether its timbre moved
    fn probe(&self, o: &Order, sets: &[Patch]) -> Vec<Self::Heard>;
    fn level_db(heard: &Self::Heard) -> f64;
    fn apart(a: &Self::Heard, b: &Self::Heard) -> f64;
    /// a child that is only a copy of this one, whatever the distance says; `sections`: the knob sections that differ
    fn copy(_child: &Self::Heard, _of: &Self::Heard, _sections: usize) -> bool { false }
    /// which children are usable next to the kept presets
    fn usable(parents: &[Self::Heard]) -> Box<dyn Fn(&Self::Heard) -> bool>;
}

struct Pitched(Meter);
impl Ear for Pitched {
    type Heard = Sound;
    fn hear(&self, o: &Order, sets: &[Patch]) -> Vec<Sound> { render(o, &self.0, sets) }
    fn probe(&self, o: &Order, sets: &[Patch]) -> Vec<Sound> { render(o, &self.0, sets) }
    fn level_db(s: &Sound) -> f64 { s.rms }
    fn apart(a: &Sound, b: &Sound) -> f64 { distance(a, b) }
    // clean = inside the range of the kept presets, a tenth of its spread added on both sides, and not much quieter than the quietest of them
    fn usable(parents: &[Sound]) -> Box<dyn Fn(&Sound) -> bool> {
        let bounds: Vec<(f64, f64)> = (0..5).map(|h| {
            let v: Vec<f64> = parents.iter().map(|p| p.health[h]).collect();
            let extra = 0.1 * (percentile(&v, 0.95) - percentile(&v, 0.05));
            (percentile(&v, 0.0) - extra, percentile(&v, 1.0) + extra)
        }).collect();
        let quiet = parents.iter().map(|p| p.rms).fold(f64::INFINITY, f64::min) - 6.0;
        Box::new(move |s| s.rms >= quiet && s.health.iter().zip(&bounds).all(|(x, (lo, hi))| x >= lo && x <= hi))
    }
}

struct Drums(Vec<u8>);
impl Drums {
    fn kits(o: &Order, notes: &[u8], sets: &[Patch]) -> Vec<Kit> { spread(o, sets.len(), |i| render_kit(notes, || program(o, &o.graph, &sets[i]))) }
}
impl Ear for Drums {
    type Heard = Kit;
    fn hear(&self, o: &Order, sets: &[Patch]) -> Vec<Kit> { Drums::kits(o, &self.0, sets) }
    fn probe(&self, o: &Order, sets: &[Patch]) -> Vec<Kit> { Drums::kits(o, &self.0[..1], sets) }   // the kick: the volume knob moves all sounds alike
    fn level_db(k: &Kit) -> f64 { k.hits[0].level_db }
    fn apart(a: &Kit, b: &Kit) -> f64 { drum_breed::distance(a, b) }
    fn copy(child: &Kit, of: &Kit, sections: usize) -> bool { drum_breed::near_copy(child, of, sections) }
    fn usable(parents: &[Kit]) -> Box<dyn Fn(&Kit) -> bool> {
        let limits = Limits::of(parents);
        Box::new(move |k| limits.fault(k).is_none())
    }
}

/// Brings each patch to the loudness rule with the volume knob: the gain it lacks is measured on phrase and chord, the knob position for that gain on the
/// probe. A patch whose timbre changes with the knob stays as it was.
fn set_level<E: Ear>(o: &Order, ear: &E, sets: &mut [Patch]) -> Vec<(f64, f64)> {
    let mut now = loudness(o, sets);
    let Some(k) = o.volume else { return now };
    let rule = daten_regel();
    for _ in 0..2 {   // the second pass takes out what a stage behind the knob made of the first
        let gain: Vec<f64> = now.iter().map(|(lufs, chord)| (rule.ziel_lufs - lufs).min(rule.akkord_spitze_dbfs - 0.1 - chord)).collect();
        if gain.iter().all(|g| g.abs() < LEVEL_DB) { break }
        turn(o, ear, sets, k, &gain);
        now = loudness(o, sets);
    }
    now
}

/// Moves the volume knob `k` of each patch so that its level changes by `gain` dB on the probe; a patch whose timbre changes with
/// the knob stays as it was.
fn turn<E: Ear>(o: &Order, ear: &E, sets: &mut [Patch], k: usize, gain: &[f64]) {
    let before = ear.probe(o, sets);
    let mut range = vec![VOLUME; sets.len()];
    for _ in 0..VOLUME_ROUNDS {
        let test: Vec<Patch> = sets.iter().zip(&range).map(|(p, r)| { let mut q = p.clone(); q.knobs[k] = 0.5 * (r.0 + r.1); q }).collect();
        for (i, s) in ear.probe(o, &test).iter().enumerate() {
            if E::level_db(s) < E::level_db(&before[i]) + gain[i] { range[i].0 = test[i].knobs[k] } else { range[i].1 = test[i].knobs[k] }
        }
    }
    let next: Vec<Patch> = sets.iter().zip(&range).map(|(p, r)| { let mut q = p.clone(); q.knobs[k] = if r.1 >= VOLUME.1 { VOLUME.1 } else { r.0 }; q }).collect();
    let after = ear.probe(o, &next);
    for i in 0..sets.len() { if gain[i].abs() > 0.1 && E::apart(&before[i], &after[i]) < OTHER_SOUND { sets[i] = next[i].clone() } }
}

/// Peak of each patch with the chord held in one position.
fn held_at(o: &Order, sets: &[Patch], (shift, seconds): (i8, f32)) -> Vec<f64> {
    spread(o, sets.len(), |i| held_peak_db(&mut program(o, &o.full, &sets[i]), o.solo, shift, seconds))
}

/// The loudest position of the held chord of each patch of a pitched instrument; empty for drums and the RAWLINE line.
fn held_peaks(o: &Order, sets: &[Patch]) -> Vec<f64> {
    if o.drums.is_some() || o.line { return vec![] }
    HELD.iter().fold(vec![f64::NEG_INFINITY; sets.len()], |worst, place| worst.iter().zip(held_at(o, sets, *place)).map(|(a, b)| a.max(b)).collect())
}

/// Turns down what would clip under a held key, one position after the other, and brings `level` up to date for it. A turn for a
/// later position only makes the earlier ones quieter, so each is heard once, and once more after a turn. Answers like `held_peaks`,
/// with an earlier position counted as it was heard: the patch reaches no more than that.
fn hold_down<E: Ear>(o: &Order, ear: &E, sets: &mut [Patch], level: &mut [(f64, f64)]) -> Vec<f64> {
    if o.drums.is_some() || o.line { return vec![] }
    let mut worst = vec![f64::NEG_INFINITY; sets.len()];
    for place in HELD {
        let open: Vec<usize> = (0..sets.len()).filter(|i| worst[*i] <= HELD_DBFS).collect();   // one that could not be held is dropped anyway
        let mut held = held_at(o, &open.iter().map(|i| sets[*i].clone()).collect::<Vec<_>>(), place);
        if let Some(k) = o.volume {
            for _ in 0..2 {
                let over: Vec<usize> = (0..open.len()).filter(|j| held[*j] > HELD_DBFS).collect();
                if over.is_empty() { break }
                let mut loud: Vec<Patch> = over.iter().map(|j| sets[open[*j]].clone()).collect();
                let gain: Vec<f64> = over.iter().map(|j| HELD_DBFS - 0.2 - held[*j]).collect();
                turn(o, ear, &mut loud, k, &gain);
                for ((j, p), (h, l)) in over.iter().zip(&loud).zip(held_at(o, &loud, place).into_iter().zip(loudness(o, &loud))) {
                    (sets[open[*j]], held[*j], level[open[*j]]) = (p.clone(), h, l);
                }
            }
        }
        for (i, h) in open.iter().zip(held) { worst[*i] = worst[*i].max(h) }
    }
    worst
}

/// Knob sections in which two settings differ; the volume knob is no sound.
fn changed_sections(o: &Order, a: &Patch, b: &Patch) -> usize {
    o.groups.iter().filter(|g| g.iter().any(|k| Some(*k) != o.volume && (a.knobs[*k] - b.knobs[*k]).abs() > SECTION_MOVE)).count()
}

fn percentile(v: &[f64], q: f64) -> f64 {
    let mut v = v.to_vec();
    v.sort_by(f64::total_cmp);
    let x = q * (v.len() - 1) as f64;
    let i = x.floor() as usize;
    v[i] + (v[(i + 1).min(v.len() - 1)] - v[i]) * (x - i as f64)
}

fn r(x: f64, n: i32) -> f64 { (x * 10f64.powi(n)).round() / 10f64.powi(n) }

struct Child { a: usize, b: usize, near: usize, pins_of: usize, distance: f64, patch: Patch }

/// An order with `effect`: its own measures and rules (`effect_breed.rs`), the same time limit and one answer.
fn effects(order: &Value) {
    let board = Arc::new(Mutex::new(effect_breed::Board::default()));
    let answer = |board: &effect_breed::Board, timed_out| -> ! {
        println!("{}", board.answer(timed_out));
        std::process::exit(0)
    };
    if let Some(ms) = order["limit_ms"].as_u64() {
        let board = board.clone();
        std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(ms)); answer(&board.lock().unwrap(), true) });
    }
    effect_breed::run(order, &board).unwrap_or_else(|e| stop(e));
    let done = board.lock().unwrap();
    answer(&done, false)
}

fn main() {
    let mut text = String::new();
    std::io::stdin().read_to_string(&mut text).unwrap_or_else(|e| stop(e));
    let order: Value = serde_json::from_str(&text).unwrap_or_else(|e| stop(format!("order: {e}")));
    if order["effect"].is_object() { return effects(&order) }
    let o = read_order(&order);
    match &o.drums {
        Some(notes) => run(&o, &Drums(notes.clone())),
        None => run(&o, &Pitched(Meter::new(o.note))),
    }
}

/// The order, heard by the ear of its instrument: set the level of given patches, measure them, or breed.
fn run<E: Ear + Sync>(o: &Order, ear: &E) {
    if let Some(mut sets) = o.trim.clone() {
        let mut level = set_level(o, ear, &mut sets);
        let held = hold_down(o, ear, &mut sets, &mut level);
        println!("{}", json!({ "trimmed": sets.iter().zip(&level).enumerate().map(|(i, (p, l))| json!({ "values": p.knobs.iter().map(|x| r(*x as f64, 4)).collect::<Vec<_>>(),
            "lufs": r(l.0, 2), "chord_db": r(l.1, 2), "held_db": held.get(i).map(|h| r(*h, 2)), "volume": o.volume.map(|k| r(p.knobs[k] as f64, 4)) })).collect::<Vec<_>>() }));
        return;
    }
    if let Some(sets) = &o.measure {
        let (sounds, level, held) = (ear.hear(o, sets), loudness(o, sets), held_peaks(o, sets));
        println!("{}", json!({ "measured": sounds.iter().zip(&level).enumerate().map(|(i, (a, l))| json!({ "lufs": r(l.0, 2), "chord_db": r(l.1, 2),
            "held_db": held.get(i).map(|h| r(*h, 2)), "distances": sounds.iter().map(|b| r(E::apart(a, b), 2)).collect::<Vec<_>>() })).collect::<Vec<_>>() }));
        return;
    }
    // from here the clock runs: at the limit it writes what is on the board, however long the render in hand still takes
    let board = Arc::new(Mutex::new(Board { tried: 0, clean: 0, min_distance: 0.0, strikes: o.drums.as_ref().map(Vec::len), children: Vec::new() }));
    if let Some(limit) = o.limit {
        let board = board.clone();
        std::thread::spawn(move || { std::thread::sleep(limit); board.lock().unwrap().answer(true) });
    }
    let parents = ear.hear(o, &o.parents);
    let nearest =|s: &E::Heard, all: &[E::Heard], skip: Option<usize>| all.iter().enumerate().filter(|(i, _)| Some(*i) != skip).map(|(i, p)| (E::apart(s, p), i)).min_by(|a, b| a.0.total_cmp(&b.0)).unwrap();
    let min_distance = percentile(&parents.iter().enumerate().map(|(i, p)| nearest(p, &parents, Some(i)).0).collect::<Vec<_>>(), 0.5);
    board.lock().unwrap().min_distance = min_distance;
    let usable = E::usable(&parents);
    let mut rng = Rng(o.seed);
    let mut known = parents.clone();
    known.extend(ear.hear(o, &o.known));
    let mut seen: Vec<Patch> = o.parents.iter().chain(&o.known).cloned().collect();   // the settings of `known`, in its order
    let (mut found, mut tried, mut clean) = (Vec::new(), 0, 0);
    while tried < TRIES && found.len() < o.count {
        let round: Vec<(usize, usize, usize, Patch)> = (0..ROUND).map(|i| {
            let a = rng.below(o.parents.len());
            let b = (a + 1 + rng.below(o.parents.len() - 1)) % o.parents.len();
            let mut v = o.parents[a].clone();
            if (tried + i) % 2 == 0 { for k in 0..v.knobs.len() { if rng.coin() { v.knobs[k] = o.parents[b].knobs[k] } } }
            else { for g in &o.groups { if rng.coin() { for k in g { v.knobs[*k] = o.parents[b].knobs[*k] } } } }
            let pins_of = if rng.coin() { b } else { a };
            v.pins = o.parents[pins_of].pins.clone();
            (a, b, pins_of, v)
        }).collect();
        let sounds = ear.hear(o, &round.iter().map(|r| r.3.clone()).collect::<Vec<_>>());
        tried += ROUND;
        let before = found.len();
        for ((a, b, pins_of, v), s) in round.into_iter().zip(sounds) {
            if !usable(&s) { continue }
            clean += 1;
            let d = nearest(&s, &known, None).0;
            if d < min_distance || found.len() >= o.count || known.iter().zip(&seen).any(|(k, p)| E::copy(&s, k, changed_sections(o, &v, p))) { continue }
            let near = nearest(&s, &parents, None).1;
            known.push(s.clone());
            seen.push(v.clone());
            found.push(Child { a, b, near, pins_of, distance: d, patch: v });
        }
        { let mut b = board.lock().unwrap(); (b.tried, b.clean) = (tried, clean); }
        // each new child is finished by itself, as many at a time as there are threads, and is on the board as soon as it is
        let new = &found[before..];
        spread(o, new.len(), |i| if let Some(child) = finish(o, ear, &new[i]) { board.lock().unwrap().children.push((before + i, child)) });
    }
    board.lock().unwrap().answer(false);
}

/// Sets the level of a found child and holds its chord; None when it cannot be held under the bound.
fn finish<E: Ear>(o: &Order, ear: &E, f: &Child) -> Option<Value> {
    let mut sets = vec![f.patch.clone()];
    let mut level = set_level(o, ear, &mut sets);
    let held = hold_down(o, ear, &mut sets, &mut level).pop();
    if held.is_some_and(|h| h > HELD_DBFS) { return None }
    Some(json!({ "a": f.a, "b": f.b, "near": f.near, "pins_of": f.pins_of, "distance": r(f.distance, 2), "lufs": r(level[0].0, 1), "chord_db": r(level[0].1, 1), "held_db": held.map(|h| r(h, 1)),
        "values": sets[0].knobs.iter().map(|x| r(*x as f64, 4)).collect::<Vec<_>>() }))
}

/// What a breeding run has to answer with, filled as it goes. The answer is written once, by the run or by the clock.
struct Board { tried: usize, clean: usize, min_distance: f64, strikes: Option<usize>, children: Vec<(usize, Value)> }

impl Board {
    /// Writes the answer and ends the program; the caller holds the lock, so there is no second one.
    fn answer(&mut self, timed_out: bool) -> ! {
        self.children.sort_by_key(|c| c.0);
        let mut answer = json!({ "tried": self.tried, "clean": self.clean, "min_distance": r(self.min_distance, 2), "timed_out": timed_out,
            "children": self.children.iter().map(|c| c.1.clone()).collect::<Vec<_>>() });
        if let Some(n) = self.strikes { answer["strikes"] = json!(n) }   // tells the server that the kit was struck, sound by sound
        println!("{answer}");
        std::process::exit(0)
    }
}
