//! No graph of the library may need one block that costs far more than the graph costs once it has settled: neither right
//! after loading nor while its knobs glide (a preset on a running graph). The core has 5.33 ms per block of 256 samples, and
//! a block that takes longer is heard (measured 2026-12-22: a string graph needed 10 ms per block while its knobs glided,
//! against 0.2 ms settled, and the whole studio dropped out).
//!
//! Every graph of `modular_dsp/demos` and `demos/recipes` runs through the core's own interface (`cypher_bk_*`, with its
//! knob glide), silent and playing. The limit does not depend on the speed of the machine:
//!
//!   block time <= `FACTOR` x the graph's own settled block + one `unit`
//!
//! `unit` is a fixed piece of arithmetic timed on the same machine. Times are CPU time of this thread (waiting does not
//! count), and each block is the fastest of `RUNS` identical runs, so other load on the runner does not make it flicker.
//!
//! This is a guard against spikes, not against the block time: no graph is held to 5.33 ms. A graph that costs 3.7 ms once
//! settled may have a block of about 12 ms and pass. What the core does with a graph that is too dear for a block is the
//! time budget of its graph werk (`graph_factory.h`).
use baukasten_dsp::lautheit::{proben_wurzel, proben_wurzel_loeschen};
use hall_ffi::baukasten::*;
use std::ffi::{c_char, CString};
use std::hint::black_box;
use std::path::{Path, PathBuf};

const N: usize = 256;
const RUNS: usize = 3;
/// A block may cost this many times the settled block (the dearest graph that only does its normal work stays below 2).
const FACTOR: f64 = 3.0;
/// Blocks right after loading, blocks of the knob glide (about 0.2 s), blocks that count as settled at the end of each.
const LOAD: usize = 24;
const GLIDE: usize = 48;
const SETTLED: usize = 8;

#[repr(C)]
struct Timespec {
    sec: i64,
    nsec: i64,
}

extern "C" {
    fn clock_gettime(clock: i32, out: *mut Timespec) -> i32;
}

/// CPU time of this thread in milliseconds (Linux `CLOCK_THREAD_CPUTIME_ID`).
fn thread_ms() -> f64 {
    let mut t = Timespec { sec: 0, nsec: 0 };
    // SAFETY: `t` is a valid timespec for the duration of the call
    assert_eq!(unsafe { clock_gettime(3, &mut t) }, 0);
    t.sec as f64 * 1e3 + t.nsec as f64 * 1e-6
}

fn timed(f: impl FnOnce()) -> f64 {
    let t = thread_ms();
    f();
    thread_ms() - t
}

/// The machine's unit of work: 100 000 sines.
fn unit_ms() -> f64 {
    (0..9).map(|_| timed(|| { black_box((0..100_000).fold(0.0f64, |a, i| a + black_box(i as f64 * 0.001).sin())); })).fold(f64::MAX, f64::min)
}

/// Block times in ms of one run, per phase (load, glide).
type Run = [Vec<f64>; 2];

/// Per block the fastest of `RUNS` runs.
fn fastest(mut run: impl FnMut() -> Run) -> Run {
    let mut best = run();
    for _ in 1..RUNS {
        for (b, r) in best.iter_mut().zip(run()) {
            b.iter_mut().zip(r).for_each(|(b, r)| *b = b.min(r));
        }
    }
    best
}

fn settled(phase: &[f64]) -> f64 {
    let mut tail = phase[phase.len() - SETTLED..].to_vec();
    tail.sort_by(f64::total_cmp);
    tail[SETTLED / 2]
}

/// Per phase: name, blocks, the settled time they are judged against. Loading is judged against its own end, the glide
/// against the dearer of the two settled states (knobs moved by the glide may make a graph dearer for good).
fn phases(run: &Run) -> [(&'static str, &[f64], f64); 2] {
    let [load, glide] = run;
    let before = settled(load);
    [("after load", load, before), ("knob glide", glide, before.max(settled(glide)))]
}

fn worst(blocks: &[f64]) -> (usize, f64) { blocks.iter().enumerate().fold((0, 0.0), |m, (i, t)| if *t > m.1 { (i, *t) } else { m }) }

/// The blocks over the limit, as text.
fn over_limit(run: &Run, unit: f64) -> Vec<String> {
    phases(run).into_iter().filter_map(|(name, blocks, base)| {
        let limit = FACTOR * base + unit;
        let over = blocks.iter().filter(|t| **t > limit).count();
        let (at, max) = worst(blocks);
        (over > 0).then(|| format!("{name}: {over} block(s) over {limit:.2} ms, block {at} takes {max:.2} ms, settled {base:.2} ms"))
    }).collect()
}

struct Graph(*mut CypherBk);

impl Drop for Graph {
    fn drop(&mut self) { cypher_bk_frei(self.0) }
}

fn run_once(json: &CString, root: &CString, playing: bool) -> Run {
    let mut err = [0 as c_char; 256];
    let h = Graph(cypher_bk_neu_wurzel(json.as_ptr(), 48_000.0, root.as_ptr(), err.as_mut_ptr(), err.len()));
    // SAFETY: cypher_bk_neu_wurzel writes a terminated string into `err`
    assert!(!h.0.is_null(), "{}", unsafe { std::ffi::CStr::from_ptr(err.as_ptr()) }.to_string_lossy());
    let effect = cypher_bk_hat_eingang(h.0) != 0;
    if playing && !effect {
        (0..16).for_each(|i| { cypher_bk_note_an(h.0, 0, 36 + 3 * i, 0.9); });
    }
    let input: Vec<f32> = (0..N).map(|i| if playing { 0.2 * (i as f32 * std::f32::consts::TAU * 3.0 / N as f32).sin() } else { 0.0 }).collect();
    let (mut l, mut r) = ([0.0f32; N], [0.0f32; N]);
    let mut block = || timed(|| {
        if effect {
            cypher_bk_effekt(h.0, input.as_ptr(), input.as_ptr(), l.as_mut_ptr(), r.as_mut_ptr(), N);
        } else {
            cypher_bk_block(h.0, l.as_mut_ptr(), r.as_mut_ptr(), N);
        }
    });
    let load = (0..LOAD).map(|_| block()).collect();
    // every knob a quarter of its way from where it started; a knob the graph does not have changes nothing
    for nr in 1..=64 {
        let v = cypher_bk_regler_vorgabe(h.0, nr);
        cypher_bk_regler(h.0, nr, if v < 0.5 { v + 0.25 } else { v - 0.25 });
    }
    [load, (0..GLIDE).map(|_| block()).collect()]
}

fn graphs() -> Vec<(String, PathBuf)> {
    let demos = Path::new(env!("CARGO_MANIFEST_DIR")).join("../modular_dsp/demos");
    let mut found: Vec<(String, PathBuf)> = [demos.clone(), demos.join("recipes")].iter()
        .flat_map(|d| std::fs::read_dir(d).unwrap().flatten().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter(|p| std::fs::read_to_string(p).unwrap().contains("\"knoten\""))
        .map(|p| (p.strip_prefix(&demos).unwrap().with_extension("").to_string_lossy().into_owned(), p))
        .collect();
    found.sort();
    found
}

#[test]
fn the_limit_sees_a_single_slow_block() {
    let unit = unit_ms();
    let busy = |units: f64| {
        let end = thread_ms() + units * unit;
        while thread_ms() < end {}
    };
    let run = |slow: usize| -> Run {
        let load = (0..LOAD).map(|i| timed(|| busy(if i == slow { 3.0 } else { 0.2 }))).collect();
        [load, (0..GLIDE).map(|_| timed(|| busy(0.2))).collect()]
    };
    assert_eq!(over_limit(&run(usize::MAX), unit), Vec::<String>::new());
    let seen = over_limit(&run(2), unit);
    assert!(seen.len() == 1 && seen[0].starts_with("after load: 1 block"), "{seen:?}");
}

#[test]
fn no_graph_has_a_block_far_above_its_settled_cost() {
    let root = CString::new(proben_wurzel().to_str().unwrap()).unwrap();
    let unit = unit_ms();
    let all = graphs();
    assert!(all.iter().any(|g| g.0 == "saite-gitarre") && all.len() > 100, "positive control: the library was found ({})", all.len());
    let mut bad = Vec::new();
    let mut near: Vec<(f64, String)> = Vec::new();
    let mut failed = 0;
    for (name, path) in &all {
        let json = CString::new(std::fs::read_to_string(path).unwrap()).unwrap();
        let before = bad.len();
        for (scenario, playing) in [("silent", false), ("playing", true)] {
            let run = fastest(|| run_once(&json, &root, playing));
            bad.extend(over_limit(&run, unit).into_iter().map(|p| format!("{name}, {scenario}, {p}")));
            for (phase, blocks, base) in phases(&run) {
                let max = worst(blocks).1;
                near.push((max / (FACTOR * base + unit), format!("{name}, {scenario}, {phase}: {max:.2} ms, settled {base:.2} ms")));
            }
        }
        failed += usize::from(bad.len() > before);
    }
    proben_wurzel_loeschen();
    near.sort_by(|a, b| b.0.total_cmp(&a.0));
    println!("MESS block budget: {} graphs, unit {unit:.2} ms; closest to the limit (share of it):", all.len());
    near.iter().take(8).for_each(|(share, what)| println!("MESS   {share:.2}  {what}"));
    assert!(bad.is_empty(), "unit {unit:.2} ms, {failed} of {} graphs:\n{}", all.len(), bad.join("\n"));
}
