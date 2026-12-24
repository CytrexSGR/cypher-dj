//! Exact sleep of a graph handle (baukasten/sleep.rs): for every shipped graph that `ruhe::exact` admits, a twin that may skip its
//! blocks and a twin that computes all of them give the same samples through phrases with long pauses, knob moves, tempo changes, bends
//! and events at odd offsets; and the sleeper did skip. `cargo test -p hall_ffi --test bk_sleep -- --nocapture` prints the table of
//! who sleeps and who does not (with the reason).
use hall_ffi::baukasten::*;
use std::ffi::{c_char, CString};
use std::path::PathBuf;

const SR: f64 = 48_000.0;

fn demos() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../modular_dsp/demos")
}

/// (name, graph text) of every shipped graph, by name
fn graphs() -> Vec<(String, String)> {
    let mut all: Vec<(String, String)> = std::fs::read_dir(demos())
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .map(|p| (p.file_stem().unwrap().to_string_lossy().into_owned(), std::fs::read_to_string(&p).unwrap()))
        .collect();
    all.sort();
    all
}

struct Handle(*mut CypherBk);

impl Drop for Handle {
    fn drop(&mut self) {
        cypher_bk_frei(self.0);
    }
}

fn load(json: &str) -> Handle {
    let mut error = [0 as c_char; 200];
    let text = CString::new(json).unwrap();
    let root = CString::new(demos().join("..").to_str().unwrap()).unwrap();
    let h = cypher_bk_neu_wurzel(text.as_ptr(), SR, root.as_ptr(), error.as_mut_ptr(), error.len());
    assert!(!h.is_null(), "graph does not load");
    Handle(h)
}

fn random(x: &mut u32) -> f32 {
    *x ^= *x << 13;
    *x ^= *x >> 17;
    *x ^= *x << 5;
    *x as f32 / u32::MAX as f32
}

/// The sleeper and the awake twin, driven by the same calls.
struct Twins {
    name: String,
    sleeper: Handle,
    awake: Handle,
    effect: bool,
    beat: f64,
    bpm: f64,
    block: usize,
    seed: u32,
    frame: u64,
    skipped: u64,
}

impl Twins {
    fn new(name: &str, json: &str, block: usize) -> Twins {
        let (sleeper, awake) = (load(json), load(json));
        cypher_bk_allow_sleep(awake.0, 0);
        let effect = cypher_bk_hat_eingang(sleeper.0) == 1;
        Twins { name: name.into(), sleeper, awake, effect, beat: 0.0, bpm: 128.0, block, seed: 0x2545_F491, frame: 0, skipped: 0 }
    }

    fn both(&self, call: impl Fn(*mut CypherBk)) {
        call(self.sleeper.0);
        call(self.awake.0);
    }

    /// One block on both; `input` is the same for both.
    fn step(&mut self, input: &[f32]) {
        let n = self.block;
        let bps = self.bpm / 60.0 / SR;
        let beat = self.beat;
        self.both(|h| cypher_bk_takt(h, beat, bps));
        self.beat += bps * n as f64;
        let run = |h: *mut CypherBk| {
            let (mut l, mut r) = (vec![1.0f32; n], vec![1.0f32; n]);
            let rc = if self.effect {
                cypher_bk_effekt(h, input.as_ptr(), input.as_ptr(), l.as_mut_ptr(), r.as_mut_ptr(), n)
            } else {
                cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), n)
            };
            assert_eq!(rc, 0);
            let peak = cypher_bk_innere_spitze(h);
            (l, r, peak)
        };
        let (sl, sr, sp) = run(self.sleeper.0);
        let (al, ar, ap) = run(self.awake.0);
        assert_eq!(cypher_bk_slept(self.awake.0), 0);
        let slept = cypher_bk_slept(self.sleeper.0) == 1;
        self.skipped += u64::from(slept);
        for i in 0..n {
            for (a, b) in [(sl[i], al[i]), (sr[i], ar[i])] {
                assert!(a.to_bits() == b.to_bits() || (a == 0.0 && b == 0.0), "{}: sample {} differs: {a} with sleep, {b} without (skipped block: {slept})", self.name, self.frame + i as u64);
            }
        }
        // the host's own stage sleep reads the inner peak: a skipped block reports what a computed silent one reports
        assert!(sp == ap || (slept && sp == 0.0 && ap == 0.0), "{}: inner peak {sp} with sleep, {ap} without", self.name);
        self.frame += n as u64;
    }

    fn silence(&mut self, seconds: f64) {
        let quiet = vec![0.0f32; self.block];
        for _ in 0..(seconds * SR) as usize / self.block {
            self.step(&quiet);
        }
    }

    /// An effect gets noise, an instrument gets hits at odd offsets.
    fn play(&mut self, seconds: f64) {
        let blocks = (seconds * SR) as usize / self.block;
        for b in 0..blocks {
            let mut input = vec![0.0f32; self.block];
            if self.effect {
                for x in input.iter_mut() {
                    *x = (random(&mut self.seed) - 0.5) * 0.8;
                }
            } else if b % 5 == 0 {
                let tone = 36 + (random(&mut self.seed) * 16.0) as u8;
                let at = (random(&mut self.seed) * (self.block - 1) as f32) as u32;
                self.both(|h| {
                    cypher_bk_note_an(h, at, tone, 0.9);
                    cypher_bk_note_aus(h, at + 2000, tone);
                });
            }
            self.step(&input);
        }
    }

    /// One sample of sound in the middle of a block: the wake must not move it.
    fn click(&mut self) {
        let mut input = vec![0.0f32; self.block];
        if self.effect {
            input[self.block / 3] = 0.7;
        } else {
            let at = (self.block / 3) as u32;
            self.both(|h| {
                cypher_bk_note_an(h, at, 38, 1.0);
            });
        }
        self.step(&input);
    }

    fn knobs(&mut self, value: impl Fn(&mut u32) -> f32) {
        for nr in 1..=baukasten_dsp::REGLER as u32 {
            let v = value(&mut self.seed);
            self.both(|h| {
                cypher_bk_regler(h, nr, v);
            });
        }
    }
}

fn prove(name: &str, json: &str, block: usize) -> u64 {
    let mut t = Twins::new(name, json, block);
    t.play(0.4);
    t.silence(5.0);
    t.click();
    t.silence(4.0);
    t.bpm = 174.0; // tempo change while asleep
    t.silence(0.5);
    t.play(0.3);
    t.silence(4.0);
    t.knobs(random); // knobs move without any sound
    t.silence(3.0);
    t.play(0.3);
    t.silence(4.0);
    for extreme in [1.0f32, 0.0] {
        t.knobs(move |_| extreme);
        t.play(0.3);
        t.silence(4.0);
        t.click();
        t.silence(3.0);
    }
    if !t.effect {
        t.both(|h| {
            cypher_bk_bend_bei(h, 11, 3.0, 500);
        });
        t.silence(3.0);
        t.play(0.3);
        t.silence(3.0);
    }
    t.both(|h| cypher_bk_zuruecksetzen(h));
    t.silence(3.0);
    t.play(0.3);
    t.skipped
}

#[test]
fn every_admitted_shipped_graph_is_bit_equal_with_and_without_sleep() {
    let (mut admitted, mut table) = (Vec::new(), Vec::new());
    for (name, json) in graphs() {
        match baukasten_dsp::ruhe::exact_reason(&json, SR as f32) {
            None => admitted.push((name, json)),
            Some(reason) => table.push(format!("computed  {name}: {reason}")),
        }
    }
    for (name, json) in &admitted {
        for block in [256usize, 1024] {
            let skipped = prove(name, json, block);
            assert!(skipped > 0, "{name}: admitted but never skipped a block of {block}");
            table.push(format!("sleeps    {name} (block {block}: {skipped} blocks skipped, bit-equal)"));
        }
    }
    println!("{}", table.join("\n"));
    let names: Vec<&str> = admitted.iter().map(|(n, _)| n.as_str()).collect();
    for name in ["drums-808", "drums-909", "fx-eq-pult"] {
        assert!(names.contains(&name), "{name} should sleep");
    }
    for name in ["synth-mono", "synth-poly", "synth-neuro", "juno-pad", "lowline-stimme", "fx-delay-sync", "fx-chorus", "fx-tremolo"] {
        assert!(!names.contains(&name), "{name} must be computed in every block");
    }
}

/// The switch of the host: nothing is skipped while it is off.
#[test]
fn a_graph_that_may_not_sleep_is_computed() {
    let (name, json) = graphs().into_iter().find(|(n, _)| n == "fx-eq-pult").unwrap();
    let mut t = Twins::new(&name, &json, 256);
    cypher_bk_allow_sleep(t.sleeper.0, 0);
    t.silence(4.0);
    assert_eq!(t.skipped, 0);
    cypher_bk_allow_sleep(t.sleeper.0, 1);
    t.silence(0.1);
    assert!(t.skipped > 0);
}
