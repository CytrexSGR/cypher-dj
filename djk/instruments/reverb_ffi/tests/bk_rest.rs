//! Voice rest of the instrument graphs (baukasten/sleep.rs, `ruhe.rs`): a synth with no held or releasing voice is not computed, and
//! what it plays after the wake is what a twin plays that computed every block. Compared per note: level, strongest partial and third
//! octaves after the first 30 ms, attack time, and the largest sample step of the first 30 ms against the largest step the twin makes
//! in any note; beat-synced LFOs against the beat itself. Every shipped instrument with its own knob positions and a spread of its
//! factory presets. What no rest can reproduce is taken out of both sides first (`without_chance`: reverb tails, a sample-and-hold of
//! its own noise). Graphs further off than `LIMIT` are named in `FURTHER_OFF` with their ceiling and the reason.
//!
//! `cargo test -p hall_ffi --test bk_rest -- --nocapture` prints which graph rests and, for every other one, why. The census over
//! every factory preset is `-- --ignored census --nocapture`.
use hall_ffi::baukasten::*;
use serde_json::Value;
use std::collections::BTreeMap;
use std::ffi::{c_char, CString};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

const SR: f64 = 48_000.0;
const BLOCK: usize = 256;
/// length of a note in samples (gate held)
const NOTE: usize = 19_200;
/// the part of a note's start where filter states ahead of the amplitude may still differ
const SETTLE: usize = 1_440;

fn crate_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../modular_dsp")
}

/// (name, text) of every shipped instrument graph: a `note` node and no host input
fn instruments() -> Vec<(String, String)> {
    let mut all = Vec::new();
    for folder in ["demos", "demos/recipes"] {
        for e in std::fs::read_dir(crate_dir().join(folder)).unwrap() {
            let p = e.unwrap().path();
            if p.extension().is_none_or(|x| x != "json") || p.file_stem().is_some_and(|s| s == "MANIFEST") {
                continue;
            }
            let text = std::fs::read_to_string(&p).unwrap();
            let graph: Value = serde_json::from_str(&text).unwrap();
            let kinds: Vec<&str> = graph["knoten"].as_array().unwrap().iter().filter_map(|k| k["art"].as_str()).collect();
            if kinds.contains(&"note") && !kinds.contains(&"eingang") {
                all.push((p.file_stem().unwrap().to_string_lossy().into_owned(), text));
            }
        }
    }
    all.sort();
    all
}

#[derive(Clone, Default)]
struct Preset {
    name: String,
    graph: String,
    knobs: Vec<(u32, f32)>,
    pins: Option<Vec<(u32, u32, u32, f32)>>,
    modulation: Option<Value>,
}

/// every factory instrument preset, by file name
fn presets() -> Vec<Preset> {
    let folder = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../ui/presets/factory/modular");
    let mut files: Vec<PathBuf> = std::fs::read_dir(folder).unwrap().map(|e| e.unwrap().path()).collect();
    files.sort();
    files.iter().filter(|p| p.to_string_lossy().ends_with(".preset.json")).filter_map(|p| {
        let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
        (v["geraet_typ"] == "instrument").then(|| Preset {
            name: p.file_name().unwrap().to_string_lossy().trim_end_matches(".preset.json").to_string(),
            graph: v["graph"].as_str().unwrap().to_string(),
            knobs: v["werte"].as_object().unwrap().iter()
                .filter_map(|(k, w)| Some((k.strip_prefix("knob")?.parse().ok()?, w.as_f64()? as f32))).collect(),
            pins: v["stifte"].as_array().map(|a| a.iter()
                .map(|s| (s[0].as_u64().unwrap() as u32, s[1].as_u64().unwrap() as u32, s[2].as_u64().unwrap() as u32, s[3].as_f64().unwrap() as f32))
                .collect()),
            modulation: v.get("modulation").cloned(),
        })
    }).collect()
}

struct Handle(*mut CypherBk);

impl Drop for Handle {
    fn drop(&mut self) {
        cypher_bk_frei(self.0);
    }
}

/// None when the graph does not load here (sample files that are not in the repository)
fn load(json: &str, preset: &Preset) -> Option<Handle> {
    let text = match &preset.modulation {
        Some(m) => {
            let mut v: Value = serde_json::from_str(json).unwrap();
            v["modulation"] = m.clone();
            v.to_string()
        }
        None => json.to_string(),
    };
    let mut error = [0 as c_char; 200];
    let text = CString::new(text).unwrap();
    // sample files lie next to the crate, the phoenix files in their own folder; some are not in the repository
    let h = [crate_dir(), crate_dir().join("phoenix")].iter().find_map(|root| {
        let root = CString::new(root.to_str().unwrap()).unwrap();
        let h = cypher_bk_neu_wurzel(text.as_ptr(), SR, root.as_ptr(), error.as_mut_ptr(), error.len());
        (!h.is_null()).then_some(h)
    })?;
    for &(nr, w) in &preset.knobs {
        cypher_bk_regler_sofort(h, nr, w);
    }
    if let Some(pins) = &preset.pins {
        cypher_bk_stifte_grund(h, 0, 1);
        for &(s, z, c, w) in pins {
            cypher_bk_stift_sofort(h, s, z, c, w);
        }
    }
    Some(Handle(h))
}

/// One side of a twin pair: its handle and everything it put out
struct Side {
    h: Handle,
    l: Vec<f32>,
    r: Vec<f32>,
}

/// The sleeper and the awake twin, driven by the same calls block for block
struct Twins {
    sleeper: Side,
    awake: Side,
    beat: f64,
    bpm: f64,
    /// samples the sleeper skipped
    skipped: usize,
}

impl Twins {
    fn new(json: &str, preset: &Preset) -> Option<Twins> {
        let side = |allow: u32| -> Option<Side> {
            let h = load(json, preset)?;
            cypher_bk_allow_sleep(h.0, allow);
            Some(Side { h, l: Vec::new(), r: Vec::new() })
        };
        Some(Twins { sleeper: side(1)?, awake: side(0)?, beat: 0.0, bpm: 128.0, skipped: 0 })
    }

    fn both(&self, call: impl Fn(*mut CypherBk)) {
        call(self.sleeper.h.0);
        call(self.awake.h.0);
    }

    fn block(&mut self) {
        let bps = self.bpm / 60.0 / SR;
        let beat = self.beat;
        self.beat += bps * BLOCK as f64;
        for side in [&mut self.sleeper, &mut self.awake] {
            cypher_bk_takt(side.h.0, beat, bps);
            let (mut l, mut r) = ([0.0f32; BLOCK], [0.0f32; BLOCK]);
            assert_eq!(cypher_bk_block(side.h.0, l.as_mut_ptr(), r.as_mut_ptr(), BLOCK), 0);
            cypher_bk_innere_spitze(side.h.0);
            side.l.extend_from_slice(&l);
            side.r.extend_from_slice(&r);
        }
        self.skipped += BLOCK * cypher_bk_slept(self.sleeper.h.0) as usize;
    }

    fn run(&mut self, samples: usize) {
        for _ in 0..samples.div_ceil(BLOCK) {
            self.block();
        }
    }

    /// A note from the next block on; returns the sample it starts at
    fn note(&mut self, tone: u8) -> usize {
        let at = self.sleeper.l.len() + 77;
        self.both(|h| {
            cypher_bk_note_an(h, 77, tone, 0.9);
            cypher_bk_note_aus(h, 77 + NOTE as u32, tone);
        });
        self.run(NOTE + BLOCK);
        at
    }
}

/// radix-2 FFT in place, length a power of two
fn fft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let (s, c) = (-std::f64::consts::TAU / len as f64).sin_cos();
        for start in (0..n).step_by(len) {
            let (mut wr, mut wi) = (1.0, 0.0);
            for k in start..start + len / 2 {
                let m = k + len / 2;
                let (tr, ti) = (re[m] * wr - im[m] * wi, re[m] * wi + im[m] * wr);
                (re[m], im[m]) = (re[k] - tr, im[k] - ti);
                re[k] += tr;
                im[k] += ti;
                (wr, wi) = (wr * c - wi * s, wr * s + wi * c);
            }
        }
        len *= 2;
    }
}

const FFT: usize = 1 << 15;

/// power spectrum of both channels of a window, Hann weighted and zero padded
fn spectrum(l: &[f32], r: &[f32]) -> Vec<f64> {
    let mut sum = vec![0.0f64; FFT / 2];
    for x in [l, r] {
        let (mut re, mut im) = (vec![0.0f64; FFT], vec![0.0f64; FFT]);
        for (i, v) in x.iter().enumerate() {
            re[i] = f64::from(*v) * (0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / x.len() as f64).cos());
        }
        fft(&mut re, &mut im);
        for (k, s) in sum.iter_mut().enumerate() {
            *s += re[k] * re[k] + im[k] * im[k];
        }
    }
    sum
}

/// What the ear gets from one note
struct Note {
    level: f64,
    /// third-octave levels from 31.5 Hz, in dB
    thirds: Vec<f64>,
    /// strongest partial in Hz
    pitch: f64,
    /// samples until the envelope reaches half its early maximum
    attack: usize,
    /// largest sample step in the first 30 ms, and in the whole note
    step: f32,
    largest_step: f32,
}

fn measure(side: &Side, at: usize) -> Note {
    let (l, r) = (&side.l[at..at + NOTE], &side.r[at..at + NOTE]);
    let power: f64 = l.iter().chain(r).map(|v| f64::from(*v) * f64::from(*v)).sum::<f64>() / (2 * NOTE) as f64;
    let spec = spectrum(&l[SETTLE..], &r[SETTLE..]);
    let bin = SR / FFT as f64;
    let thirds = (0..28).map(|b| {
        let mid = 31.5 * 2f64.powf(b as f64 / 3.0);
        let (lo, hi) = ((mid / 2f64.powf(1.0 / 6.0) / bin) as usize, (mid * 2f64.powf(1.0 / 6.0) / bin) as usize);
        10.0 * (spec[lo..hi.min(FFT / 2)].iter().sum::<f64>() + 1e-30).log10()
    }).collect();
    let k = (8..FFT / 2 - 1).max_by(|&a, &b| spec[a].total_cmp(&spec[b])).unwrap();
    let (a, b, c) = ((spec[k - 1] + 1e-30).ln(), (spec[k] + 1e-30).ln(), (spec[k + 1] + 1e-30).ln());
    let off = if a - 2.0 * b + c != 0.0 { 0.5 * (a - c) / (a - 2.0 * b + c) } else { 0.0 };
    // envelope over 10 ms, a full period of the played notes, so that it does not depend on where the oscillators stand
    let envelope: Vec<f64> = (0..9_600).step_by(24)
        .map(|i| l[i..i + 480].iter().chain(&r[i..i + 480]).map(|v| f64::from(*v) * f64::from(*v)).sum::<f64>()).collect();
    let top = envelope.iter().cloned().fold(0.0, f64::max);
    let attack = envelope.iter().position(|e| *e >= 0.25 * top).unwrap_or(0) * 24;
    let step = |n: usize| [l, r].iter().flat_map(|x| x[..n].windows(2).map(|w| (w[1] - w[0]).abs())).fold(0.0, f32::max);
    Note { level: 10.0 * (power + 1e-30).log10(), thirds, pitch: (k as f64 + off) * bin, attack, step: step(SETTLE), largest_step: step(NOTE) }
}

/// How far the sleeper's note is from the twin's
#[derive(Default, Clone, Copy)]
struct Gap {
    level: f64,
    third: f64,
    cents: f64,
    attack_ms: f64,
    /// how far the sleeper's largest step at the start exceeds the largest step the twin makes anywhere in this note
    step: f32,
}

impl Gap {
    fn of(s: &Note, a: &Note) -> Gap {
        let top = a.thirds.iter().cloned().fold(f64::MIN, f64::max);
        let third = s.thirds.iter().zip(&a.thirds).filter(|(_, a)| **a > top - 40.0).map(|(s, a)| (s - a).abs()).fold(0.0, f64::max);
        Gap {
            level: (s.level - a.level).abs(),
            third,
            cents: 1200.0 * (s.pitch / a.pitch).log2().abs(),
            attack_ms: (s.attack as f64 - a.attack as f64).abs() / SR * 1e3,
            step: (s.step - a.largest_step).max(0.0) / a.largest_step.max(1e-3),
        }
    }

    fn worst(&mut self, o: Gap) {
        *self = Gap {
            level: self.level.max(o.level), third: self.third.max(o.third), cents: self.cents.max(o.cents),
            attack_ms: self.attack_ms.max(o.attack_ms), step: self.step.max(o.step),
        };
    }

    fn within(&self, limit: &Limit) -> bool {
        self.level <= limit.level && self.third <= limit.third && self.cents <= limit.cents && self.attack_ms <= limit.attack_ms
            && self.step <= limit.step
    }
}

/// How far a woken note may be from the twin's
struct Limit {
    level: f64,
    third: f64,
    cents: f64,
    attack_ms: f64,
    step: f32,
}

const LIMIT: Limit = Limit { level: 0.1, third: 0.5, cents: 3.0, attack_ms: 1.0, step: 0.1 };

/// Why a graph is further off than `LIMIT`. None of these is state the wake could move on in one step.
#[derive(Clone, Copy)]
enum Why {
    /// filters ahead of the voice amplitude hold the state from the start of the rest: a resonant one rings into the new note
    Filter,
    /// two or more free oscillators beat each other: the twin's 32 bit phase sum is a few thousandths of a cycle off the exact
    /// phase after seconds, which moves thin bands of their sum
    Sum,
    /// as `Sum`, in a pad that swells: the beat moves the moment at which its slow attack passes the mark
    Swell,
    /// the pitch wanders at random (`jitter`), so the twin's next note is as good as this one
    Random,
}

/// (graph, level dB, third octaves dB, step, why): the ceiling of every graph that does not meet `LIMIT`, as measured. Pitch and
/// attack stay at `LIMIT` except where `limit_of` says so. `Why` is read off the graph's structure. A single voice at rest is parked
/// after 40 ms instead of 2 s (`programm/parken.rs`), so the twin's phase sum runs away from it for longer than from a graph that only sleeps.
const FURTHER_OFF: &[(&str, f64, f64, f32, Why)] = &[
    ("bass-acid", 0.1, 2.6, 0.1, Why::Filter),
    ("bass-analog", 0.1, 1.6, 0.1, Why::Sum),
    ("bass-banddrive", 0.35, 1.5, 0.1, Why::Filter),
    ("bass-pluck", 0.1, 3.1, 0.1, Why::Filter),
    ("bass-rolling", 0.13, 0.5, 0.15, Why::Filter),
    ("bass-wobble", 0.1, 0.8, 0.1, Why::Filter),
    ("bass-wobble-mod", 0.1, 0.8, 0.1, Why::Filter),
    ("drum-synth", 0.13, 0.8, 0.1, Why::Sum),
    ("drums-hihat", 0.1, 0.7, 0.1, Why::Sum),
    ("goa-blubber-lead", 0.1, 0.6, 0.1, Why::Filter),
    ("juno-pad-dyn", 0.1, 0.5, 0.1, Why::Swell),
    ("keys-electric-piano", 0.2, 0.5, 0.1, Why::Sum),
    ("lead-acid", 0.1, 5.4, 0.1, Why::Filter),
    ("lead-arp", 0.27, 6.4, 0.1, Why::Sum),
    ("lead-poly", 0.1, 3.3, 0.1, Why::Sum),
    ("lead-sync", 0.1, 3.8, 0.12, Why::Sum),
    ("pad-jitter", 1.4, 3.8, 0.1, Why::Random),
    ("pad-strings", 0.3, 1.4, 0.1, Why::Sum),
    ("pluck-stab", 0.13, 13.4, 0.1, Why::Filter),
    ("saege-ladder", 0.1, 0.5, 0.25, Why::Filter),
    ("sem-house-akkord", 0.1, 3.1, 0.1, Why::Sum),
    ("sem-pad", 0.1, 0.7, 0.1, Why::Sum),
    ("synth-mono", 0.1, 1.1, 0.1, Why::Sum),
    ("synth-poly", 0.1, 0.7, 0.1, Why::Sum),
];

/// The limit of a graph, and the reason when it is not `LIMIT`
fn limit_of(graph: &str) -> (Limit, Option<Why>) {
    match FURTHER_OFF.iter().find(|x| x.0 == graph) {
        None => (LIMIT, None),
        Some(&(_, level, third, step, why)) => {
            let (cents, attack_ms) = match why {
                Why::Random => (8.0, 6.0),
                Why::Swell => (LIMIT.cents, 5.0),
                Why::Filter | Why::Sum => (LIMIT.cents, LIMIT.attack_ms),
            };
            (Limit { level, third, cents, attack_ms, step }, Some(why))
        }
    }
}

impl std::fmt::Display for Gap {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "level {:.3} dB, thirds {:.2} dB, pitch {:.1} ct, attack {:.1} ms, step +{:.0} %",
               self.level, self.third, self.cents, self.attack_ms, 100.0 * self.step)
    }
}

/// The hold of a graph as the handle computes it, in samples
fn hold_of(json: &str) -> Option<usize> {
    let grenze = baukasten_dsp::ruhe::stimmruhe(json, SR as f32)
        .or_else(|| baukasten_dsp::ruhe::exact(json, SR as f32).then_some(1))?;
    Some(baukasten_dsp::ruhe::halte_samples(grenze, SR as f32) as usize)
}

/// Why a graph is computed in every block
fn static_reason(json: &str) -> String {
    baukasten_dsp::ruhe::pruefe(json, SR as f32).grund
}

struct Outcome {
    /// pauses after which the sleeper had skipped blocks
    rested: usize,
    /// worst gap over the notes that followed a rest
    gap: Gap,
    /// the same for the notes without a rest before them: what block-wise skipping alone cannot explain
    awake_gap: Gap,
}

/// Phrases with pauses just below and above the hold, a tempo change and a transport jump during a rest, each note compared.
fn phrases(json: &str, preset: &Preset) -> Option<Outcome> {
    let hold = hold_of(json)?;
    let mut t = Twins::new(json, preset)?;
    t.run(BLOCK);
    let mut out = Outcome { rested: 0, gap: Gap::default(), awake_gap: Gap::default() };
    let drums = preset.graph.starts_with("drums") || preset.graph.starts_with("drum-");
    let tone = if drums { 36 } else { 45 };
    t.note(tone);
    // below the hold, just above it (release tails move the start of the rest, so the longer ones are the ones that surely rest)
    let pauses: [(usize, f64, f64); 4] = [
        (hold * 3 / 4, 128.0, 0.0),
        (hold + 9_600, 128.0, 0.0),
        (hold + 61_003, 141.3, 0.0),
        (hold + 300_571, 141.3, 33.25),
    ];
    let mut notes = Vec::new();
    for (nr, (pause, bpm, jump)) in pauses.into_iter().enumerate() {
        let before = t.skipped;
        t.run(pause / 2);
        t.bpm = bpm;
        t.beat += jump;
        t.run(pause - pause / 2);
        let slept = t.skipped > before;
        let at = t.note(tone + 7 * (nr % 2) as u8);
        notes.push((slept, measure(&t.sleeper, at), measure(&t.awake, at)));
    }
    // a step is one the instrument does not have when it is larger than any the awake twin makes in any of its notes
    let largest = notes.iter().fold(0.0f32, |m, (_, _, a)| m.max(a.largest_step));
    for (slept, s, mut a) in notes {
        a.largest_step = largest;
        let gap = Gap::of(&s, &a);
        if slept {
            out.rested += 1;
            out.gap.worst(gap);
        } else {
            out.awake_gap.worst(gap);
        }
    }
    Some(out)
}

/// The graph without what nobody can reproduce after a rest: every reverb dry (its tail draws new random phases per frame) and
/// every sample-and-hold of its own noise (no edge into `x`) replaced by 0 (its next random values are others than the twin's).
/// Returns None when the graph has neither.
fn without_chance(json: &str) -> Option<String> {
    let mut v: Value = serde_json::from_str(json).unwrap();
    let fed = |v: &Value, port: String| v["kanten"].as_array().unwrap().iter().any(|e| e["nach"] == port.as_str());
    let id = |k: &Value| k["id"].as_str().unwrap().to_string();
    let nodes = v["knoten"].as_array().unwrap();
    let halls: Vec<String> = nodes.iter().filter(|k| k["art"] == "hall").map(id).collect();
    let noise: Vec<String> = nodes.iter().filter(|k| k["art"] == "sh" && !fed(&v, format!("{}.x", id(k)))).map(id).collect();
    if halls.is_empty() && noise.is_empty() {
        return None;
    }
    let knoten = v["knoten"].as_array_mut().unwrap();
    knoten.iter_mut().filter(|k| k["art"] == "hall").for_each(|k| k["mix"] = Value::from(0));
    knoten.push(serde_json::json!({"id": "no_chance", "art": "konst", "wert": 0}));
    let kanten = v["kanten"].as_array_mut().unwrap();
    kanten.retain(|e| !halls.iter().any(|h| e["nach"] == format!("{h}.mix").as_str()));
    for e in kanten {
        if noise.iter().any(|n| e["von"].as_str().unwrap().split('.').next() == Some(n)) {
            e["von"] = Value::from("no_chance.aus");
        }
    }
    Some(v.to_string())
}

/// Run `work` over `items` on a few threads, results in the order of the items
fn parallel<T: Sync, R: Send>(items: &[T], work: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let next = AtomicUsize::new(0);
    let done = Mutex::new(BTreeMap::new());
    std::thread::scope(|s| {
        for _ in 0..std::thread::available_parallelism().map_or(2, |n| n.get().min(8)) {
            s.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                let Some(item) = items.get(i) else { break };
                let r = work(item);
                done.lock().unwrap().insert(i, r);
            });
        }
    });
    done.into_inner().unwrap().into_values().collect()
}

/// The instrument graphs on the streams of the live studio
const LIVE: &[&str] = &["synth-mono", "synth-neuro", "synth-poly", "juno-pad", "lowline-stimme", "rawline-stimme"];

/// The other instruments that must be allowed to rest (some ring longer than the pauses of these phrases)
const MAY_REST: &[&str] = &[
    "bass-acid", "wavetable-chor", "wavetable-reese", "wavetable-supersaw", "fm-bass", "fm-epiano", "fm-glocke", "fm-lead", "synth-hydra",
    "synth-phoenix", "drums-909",
];

/// Graph defaults for every shipped instrument, then factory presets spread over the names: three for the synths of the live
/// studio, one for every other graph. A graph with chance in it is compared without it (`without_chance`).
fn cases() -> Vec<(Preset, String)> {
    let all = presets();
    let mut cases = Vec::new();
    for (name, shipped) in instruments() {
        let dry = without_chance(&shipped);
        let mark = if dry.is_some() { ", chance muted" } else { "" };
        let json = dry.unwrap_or(shipped);
        cases.push((Preset { name: format!("{name} (graph defaults{mark})"), graph: name.clone(), ..Preset::default() }, json.clone()));
        let own: Vec<&Preset> = all.iter().filter(|p| p.graph == name).collect();
        let per_graph: usize = if LIVE.contains(&name.as_str()) { 3 } else { 1 };
        let take = per_graph.min(own.len());
        for i in 0..take {
            let mut preset = own[i * own.len() / take].clone();
            preset.name = format!("{} ({name}{mark})", preset.name);
            cases.push((preset, json.clone()));
        }
    }
    cases
}

#[test]
fn a_rested_instrument_plays_like_one_that_never_rested() {
    let cases = cases();
    let results = parallel(&cases, |(preset, json)| {
        let out = phrases(json, preset);
        if let Some(o) = &out {
            eprintln!("done      {} ({} rests): {} | without rest: {}", preset.name, o.rested, o.gap, o.awake_gap);
        }
        out
    });
    let (mut table, mut wrong) = (Vec::new(), Vec::new());
    for ((preset, json), out) in cases.iter().zip(results) {
        match out {
            None if hold_of(json).is_none() => table.push(format!("computed  {}: {}", preset.name, static_reason(json))),
            None => table.push(format!("unloaded  {}", preset.name)),
            Some(o) if o.rested == 0 => table.push(format!("sounds on {}: never at rest in these phrases", preset.name)),
            Some(o) => {
                let (limit, why) = limit_of(&preset.graph);
                let note = match why {
                    None => "",
                    Some(Why::Filter) => " [further off: filter state]",
                    Some(Why::Sum) => " [further off: free oscillators against the twin's phase sum]",
                    Some(Why::Swell) => " [further off: free oscillators under a slow attack]",
                    Some(Why::Random) => " [further off: random pitch]",
                };
                table.push(format!("rests     {} ({} of 4 pauses): {}{note}", preset.name, o.rested, o.gap));
                if !o.gap.within(&limit) {
                    wrong.push(format!("{}: {}", preset.name, o.gap));
                }
            }
        }
    }
    println!("{}", table.join("\n"));
    for graph in LIVE {
        let line = format!("rests     {graph} (graph defaults");
        assert!(table.iter().any(|t| t.starts_with(&line)), "{graph} must rest in these phrases");
    }
    let shipped: BTreeMap<String, String> = instruments().into_iter().collect();
    for graph in MAY_REST {
        assert!(hold_of(&shipped[*graph]).is_some(), "{graph} may not rest: {}", static_reason(&shipped[*graph]));
    }
    assert!(wrong.is_empty(), "the woken instrument differs from the twin:\n{}", wrong.join("\n"));
}

/// One census line: does the graph come to rest after a note, when, and if not why
fn census_line(p: &Preset, graphs: &BTreeMap<String, String>) -> String {
    let id = format!("{}\t{}", p.name, p.graph);
    let Some(json) = graphs.get(&p.graph) else { return format!("{id}\tno graph") };
    let Some(hold) = hold_of(json) else { return format!("{id}\tcomputed\t{}", static_reason(json)) };
    let Some(h) = load(json, p) else { return format!("{id}\tunloaded\tsample files missing") };
    let (mut l, mut r) = ([0.0f32; BLOCK], [0.0f32; BLOCK]);
    cypher_bk_takt(h.0, 0.0, 128.0 / 60.0 / SR);
    let tone = if p.graph.starts_with("drum") { 36 } else { 45 };
    cypher_bk_note_an(h.0, 0, tone, 0.9);
    cypher_bk_note_aus(h.0, NOTE as u32, tone);
    let limit = NOTE + hold + 30 * SR as usize;
    let (mut n, mut loud, mut inner) = (0, 0.0f32, 0.0f32);
    while n < limit {
        cypher_bk_block(h.0, l.as_mut_ptr(), r.as_mut_ptr(), BLOCK);
        n += BLOCK;
        let peak = cypher_bk_innere_spitze(h.0);
        if cypher_bk_slept(h.0) == 1 {
            return format!("{id}\trests\t{:.1} s after the release, hold {:.1} s", (n - NOTE - hold) as f64 / SR, hold as f64 / SR);
        }
        (loud, inner) = (l.iter().chain(&r).fold(0.0f32, |m, v| m.max(v.abs())), peak);
    }
    format!("{id}\tsounds on\toutput peak {loud:.2e}, inner peak {inner:.2e} 30 s after the hold")
}

fn census(cases: &[Preset]) {
    let graphs: BTreeMap<String, String> = instruments().into_iter().collect();
    println!("{}", parallel(cases, |p| census_line(p, &graphs)).join("\n"));
}

/// Every shipped instrument graph with its own knob positions
#[test]
#[ignore = "a few minutes of rendering; run by hand"]
fn census_of_the_graphs() {
    let cases: Vec<Preset> =
        instruments().into_iter().map(|(name, _)| Preset { name: "(graph defaults)".into(), graph: name, ..Preset::default() }).collect();
    census(&cases);
}

/// Every factory instrument preset
#[test]
#[ignore = "about ten minutes of rendering; run by hand"]
fn census_of_the_factory_presets() {
    census(&presets());
}

/// note -> envelope -> times an LFO -> out: what comes out is the LFO, so its phase can be read against the beat and the twin
fn lfo_graph(lfo: &str) -> String {
    format!(
        r#"{{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{{"id":"n","art":"note"}},
        {{"id":"env","art":"adsr","a":0.001,"d":0.01,"s":1,"r":0.01}},{{"id":"l",{lfo}}},{{"id":"vca","art":"mul"}},{{"id":"o","art":"ausgang"}}],
        "kanten":[{{"von":"n.gate","nach":"env.gate"}},{{"von":"n.trig","nach":"env.trig"}},{{"von":"env.aus","nach":"vca.a"}},
        {{"von":"l.aus","nach":"vca.b"}},{{"von":"vca.aus","nach":"o.x"}}]}}"#
    )
}

/// A beat-synced saw LFO stands on the beat after pauses of odd length, a tempo change during the rest and a transport jump
#[test]
fn a_beat_synced_lfo_stands_on_the_beat_after_the_rest() {
    let json = lfo_graph(r#""art":"lfo","form":2,"takt":1.5"#);
    let mut t = Twins::new(&json, &Preset::default()).unwrap();
    t.run(BLOCK);
    t.note(45);
    for (pause, bpm, jump) in [(240_001, 128.0, 0.0), (333_333, 93.7, 0.0), (250_007, 93.7, 117.3), (199_999, 174.0, -40.1)] {
        let before = t.skipped;
        t.run(pause / 2);
        t.bpm = bpm;
        t.beat += jump;
        t.run(pause - pause / 2);
        assert!(t.skipped > before, "never rested");
        let beat_of_note = t.beat + 77.0 * t.bpm / 60.0 / SR;
        let at = t.note(45);
        for i in (2_000..NOTE - 100).step_by(997) {
            let beat = beat_of_note + i as f64 * t.bpm / 60.0 / SR;
            let want = (2.0 * (beat / 1.5).rem_euclid(1.0) - 1.0) as f32;
            let got = t.sleeper.l[at + i];
            // the band limit is off: the saw is a pure function of the beat (away from its jump)
            assert!((got - want).abs() < 1e-3, "beat {beat}: {got} instead of {want}");
            assert!((got - t.awake.l[at + i]).abs() < 1e-5, "differs from the twin at beat {beat}");
        }
    }
}

/// A free LFO, the oscillators of every kind and a glide stand where the twin has them after a rest
#[test]
fn free_phases_are_where_the_twin_has_them() {
    let tone = |source: &str| {
        format!(
            r#"{{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{{"id":"n","art":"note"}},
            {{"id":"env","art":"adsr","a":0.001,"d":0.01,"s":1,"r":0.01}},{{"id":"s",{source}}},{{"id":"vca","art":"mul"}},{{"id":"o","art":"ausgang"}}],
            "kanten":[{{"von":"n.gate","nach":"env.gate"}},{{"von":"n.trig","nach":"env.trig"}},{{"von":"env.aus","nach":"vca.a"}},
            {{"von":"n.hz","nach":"s.hz"}},{{"von":"s.{port}","nach":"vca.b"}},{{"von":"vca.aus","nach":"o.x"}}]}}"#,
            port = if source.contains("schwarm") { "l" } else if source.contains("wavetable") { "l" } else { "aus" },
        )
    };
    let glide = r#"{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},
        {"id":"g","art":"glatt","zeit":0.4},{"id":"env","art":"adsr","a":0.001,"d":0.01,"s":1,"r":0.01},{"id":"s","art":"sinus"},
        {"id":"vca","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"g.x"},{"von":"n.erste","nach":"g.setzen"},
        {"von":"g.aus","nach":"s.hz"},{"von":"n.gate","nach":"env.gate"},{"von":"n.trig","nach":"env.trig"},{"von":"env.aus","nach":"vca.a"},
        {"von":"s.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}]}"#;
    let mut graphs: Vec<(String, String, f32)> = [
        r#""art":"saege""#, r#""art":"puls""#, r#""art":"dreieck""#, r#""art":"sinus""#, r#""art":"schwarm""#, r#""art":"wavetable","tabelle":4"#,
    ].iter().map(|s| (s.to_string(), tone(s), 0.05)).collect();
    for lfo in [r#""art":"lfo","rate":3.7"#, r#""art":"lfo","rate":11.3,"form":2"#, r#""art":"lfo","rate":2.1,"form":4"#] {
        graphs.push((lfo.to_string(), lfo_graph(lfo), 0.001));
    }
    graphs.push(("glide".to_string(), glide.to_string(), 0.05));
    // a slow glide over an LFO that moves the pitch, rebuilt from the LFO's phase at the wake
    let over_lfo = r#"{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"l","art":"lfo","rate":1.3},
        {"id":"g","art":"glatt","zeit":0.3},{"id":"env","art":"adsr","a":0.001,"d":0.01,"s":1,"r":0.01},{"id":"m","art":"mul","b":0.8},
        {"id":"vca","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"l.aus","nach":"g.x"},{"von":"n.gate","nach":"env.gate"},
        {"von":"n.trig","nach":"env.trig"},{"von":"env.aus","nach":"vca.a"},{"von":"g.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}]}"#;
    graphs.push(("glide over an LFO".to_string(), over_lfo.to_string(), 0.01));
    let mut wrong = Vec::new();
    for (name, json, limit) in &graphs {
        let mut t = Twins::new(json, &Preset::default()).unwrap_or_else(|| panic!("{name}: does not load"));
        t.run(BLOCK);
        t.note(45);
        for (nr, pause) in [144_001usize, 530_017, 271_828].into_iter().enumerate() {
            let before = t.skipped;
            t.run(pause);
            assert!(t.skipped > before, "{name}: never rested");
            // another note each time: a glide goes from the one before
            let at = t.note(if nr % 2 == 0 { 57 } else { 45 });
            // the middle of the differences: the jumps of saw and pulse turn a tiny phase offset into a large difference at single
            // samples, everywhere else a saw differs by twice the offset in cycles
            let mut apart: Vec<f32> = (0..NOTE).map(|i| (t.sleeper.l[at + i] - t.awake.l[at + i]).abs()).collect();
            apart.sort_by(f32::total_cmp);
            let (middle, worst) = (apart[NOTE / 2], apart[NOTE - 1]);
            println!("PHASE\t{name}\tpause {nr}\tmiddle {middle:.2e}\tworst {worst:.2e}");
            // the twin's f32 phase sums round at each sample, the catch-up does not: up to a few thousandths of a cycle
            if middle >= *limit {
                wrong.push(format!("{name}, pause {nr}: middle {middle}, worst {worst}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// A held key, a key held by a pedal that never sends its release, and a drone are computed for as long as they last
#[test]
fn a_graph_that_sounds_without_a_new_note_never_rests() {
    let silent_sustain = r#"{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},
        {"id":"env","art":"adsr","a":0.001,"d":0.05,"s":0,"r":0.01},{"id":"s","art":"saege"},{"id":"vca","art":"mul"},{"id":"o","art":"ausgang"}],
        "kanten":[{"von":"n.gate","nach":"env.gate"},{"von":"n.trig","nach":"env.trig"},{"von":"env.aus","nach":"vca.a"},{"von":"n.hz","nach":"s.hz"},
        {"von":"s.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}]}"#;
    let drone = r#"{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege","hz":55},
        {"id":"o","art":"ausgang"}],"kanten":[{"von":"s.aus","nach":"o.x"}]}"#;
    let mut t = Twins::new(silent_sustain, &Preset::default()).unwrap();
    t.both(|h| {
        cypher_bk_note_an(h, 0, 45, 1.0);
    });
    t.run(8 * SR as usize);
    assert_eq!(t.skipped, 0, "a held key with sustain 0 is silent but held");
    t.both(|h| {
        cypher_bk_note_aus(h, 0, 45);
    });
    t.run(8 * SR as usize);
    assert!(t.skipped > 0, "released, it rests");
    let mut t = Twins::new(drone, &Preset::default()).unwrap();
    t.run(8 * SR as usize);
    assert_eq!(t.skipped, 0, "a drone never rests");
}
