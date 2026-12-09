//! A/B harness for the light TAKT voice: renders scenes through a graph and compares two graphs sample by sample.
//! The reference graph is the 321-node voice (`tests/daten/takt-stimme-referenz.json`, built by `build_bar.py --referenz`).
//! Sound identity means `max |a - b| == 0.0` (f32 equality, so the sign of zero does not count).
use baukasten_dsp::{uebersetze_mit_wurzel, Programm};
use std::path::PathBuf;

const SR: f32 = 48_000.0;
/// One 16th at 128 bpm.
const SECHZEHNTEL: usize = 5625;
const BLOCK_2S: usize = 96_000;

pub enum Ereignis {
    Regler { sample: usize, nr: usize, wert: f32 },
    NoteAn { sample: usize, note: u8, vel: f32 },
    NoteAus { sample: usize, note: u8 },
    Takt { sample: usize, beat0: f64, bps: f64 },
    /// `Programm::zuruecksetzen` (plug-in reset, NaN guard)
    Zuruecksetzen { sample: usize },
}

impl Ereignis {
    fn sample(&self) -> usize {
        match self {
            Ereignis::Regler { sample, .. }
            | Ereignis::NoteAn { sample, .. }
            | Ereignis::NoteAus { sample, .. }
            | Ereignis::Takt { sample, .. }
            | Ereignis::Zuruecksetzen { sample } => *sample,
        }
    }
}

pub struct Szene {
    pub name: &'static str,
    pub stimmen: usize,
    /// Knob positions (number 1..45, position 0..1) set before the first sample.
    pub regler: Vec<(usize, f32)>,
    pub schritte: Vec<Ereignis>,
}

fn wurzel() -> PathBuf {
    static W: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    W.get_or_init(|| {
        let w = std::env::temp_dir().join(format!("bk-takt-leicht-{}", std::process::id()));
        std::fs::create_dir_all(&w).unwrap();
        baukasten_dsp::proben::schreibe_amiga_werk(&w);
        w
    })
    .clone()
}

fn referenz_json() -> String {
    std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/daten/takt-stimme-referenz.json"))
        .expect("tests/daten/takt-stimme-referenz.json (python3 build_bar.py --referenz)")
}

fn lade(json: &str, stimmen: usize) -> Programm {
    let json = if stimmen == 1 { json.to_string() } else { json.replacen("\"stimmen\": 1,", &format!("\"stimmen\": {stimmen},"), 1) };
    uebersetze_mit_wurzel(&json, SR, Some(&wurzel())).expect("graph translates")
}

/// Renders `samples` samples of scene `s` through the graph `json`. Events of one sample run in list order before that sample.
pub fn render(json: &str, s: &Szene, samples: usize) -> Vec<(f32, f32)> {
    let mut p = lade(json, s.stimmen);
    p.setze_takt(0.0, 128.0 / 60.0 / SR as f64);
    for &(nr, w) in &s.regler {
        p.setze_regler(nr, w);
    }
    let mut ev: Vec<&Ereignis> = s.schritte.iter().collect();
    ev.sort_by_key(|e| e.sample()); // stable: same-sample order is the list order
    let mut next = 0;
    let mut aus = Vec::with_capacity(samples);
    for i in 0..samples {
        while next < ev.len() && ev[next].sample() == i {
            match ev[next] {
                Ereignis::Regler { nr, wert, .. } => p.setze_regler(*nr, *wert),
                Ereignis::NoteAn { note, vel, .. } => p.note_an(*note, *vel),
                Ereignis::NoteAus { note, .. } => p.note_aus(*note),
                Ereignis::Takt { beat0, bps, .. } => p.setze_takt(*beat0, *bps),
                Ereignis::Zuruecksetzen { .. } => p.zuruecksetzen(),
            }
            next += 1;
        }
        let (l, r) = p.sample_stereo();
        assert!(l.is_finite() && r.is_finite(), "scene {}: non-finite output at sample {i}", s.name);
        aus.push((l, r));
    }
    aus
}

/// Largest per-sample difference; a NaN in either output makes it infinite (`f32::max` would swallow it).
pub fn max_abstand(a: &[(f32, f32)], b: &[(f32, f32)]) -> f32 {
    assert_eq!(a.len(), b.len(), "length differs");
    let mut m = 0.0f32;
    for (x, y) in a.iter().zip(b) {
        let d = (x.0 - y.0).abs().max((x.1 - y.1).abs());
        if x.0.is_nan() || x.1.is_nan() || y.0.is_nan() || y.1.is_nan() || d.is_nan() {
            return f32::INFINITY;
        }
        m = m.max(d);
    }
    m
}

// ---- scene building ---------------------------------------------------------------------------------------------------------

/// Position of a stepped knob with `n` options.
fn opt(i: usize, n: usize) -> f32 {
    i as f32 / (n - 1) as f32
}
fn lin(x: f32, lo: f32, hi: f32) -> f32 {
    (x - lo) / (hi - lo)
}
fn logp(x: f32, lo: f32, hi: f32) -> f32 {
    (x / lo).ln() / (hi / lo).ln()
}
fn an(sample: usize, note: u8) -> Ereignis {
    Ereignis::NoteAn { sample, note, vel: 0.8 }
}
fn regler(sample: usize, nr: usize, wert: f32) -> Ereignis {
    Ereignis::Regler { sample, nr, wert }
}
/// A note on every 16th (note `f(n)`), each released after `halten` samples.
fn raster(f: impl Fn(usize) -> u8, halten: usize) -> Vec<Ereignis> {
    let mut v = vec![Ereignis::Takt { sample: 0, beat0: 0.0, bps: 128.0 / 60.0 / SR as f64 }];
    for n in 0..BLOCK_2S / SECHZEHNTEL {
        v.push(an(n * SECHZEHNTEL, f(n)));
        v.push(Ereignis::NoteAus { sample: n * SECHZEHNTEL + halten, note: f(n) });
    }
    v
}
fn szene(name: &'static str, regler: Vec<(usize, f32)>, schritte: Vec<Ereignis>) -> Szene {
    Szene { name, stimmen: 1, regler, schritte }
}
fn note60(_: usize) -> u8 {
    60
}
fn leaked(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}

pub fn szenen() -> Vec<Szene> {
    let mut v = Vec::new();
    // S1 default kit
    v.push(szene("s1-default", vec![], raster(|n| 48 + (n % 4) as u8 * 4, 4000)));
    // S2 each f_typ x od_pos, cut/reso moved at each note-on
    for typ in 0..6 {
        for pos in 0..3 {
            let mut e = raster(note60, 4000);
            for n in 0..BLOCK_2S / SECHZEHNTEL {
                e.push(regler(n * SECHZEHNTEL, 9, logp([400.0, 2500.0, 9000.0][n % 3], 20.0, 20000.0)));
                e.push(regler(n * SECHZEHNTEL, 10, [0.1, 0.6, 0.9][(n + 1) % 3]));
            }
            let r = vec![(8, opt(typ, 6)), (29, opt(pos, 3)), (28, 12.0 / 36.0), (9, 0.6), (10, 0.5)];
            v.push(szene(leaked(format!("s2-ftyp{typ}-od{pos}")), r, e));
        }
    }
    // S3 each src_mode x play, slice 0/7/15, tune/fine/repitch moved
    for mode in 0..3 {
        for play in 0..4 {
            let mut e = raster(|n| if n % 2 == 0 { (n % 16) as u8 } else { 60 }, 5000);
            for n in 0..BLOCK_2S / SECHZEHNTEL {
                let t = n * SECHZEHNTEL;
                e.push(regler(t, 5, lin([0.0, 7.0, 15.0][n % 3], 0.0, 15.0)));
                e.push(regler(t, 3, lin([0.0, 7.0, -12.0][n % 3], -36.0, 36.0)));
                e.push(regler(t, 4, lin([0.0, 40.0, -70.0][(n + 1) % 3], -100.0, 100.0)));
                e.push(regler(t, 6, logp([1.0, 2.0, 0.5][(n + 2) % 3], 0.25, 4.0)));
            }
            v.push(szene(leaked(format!("s3-mode{mode}-play{play}")), vec![(1, opt(mode, 3)), (2, opt(play, 4))], e));
        }
    }
    // S4 BR 4 bit, SRR 4000, OD 18 dB (pre and post)
    for pos in [1, 2] {
        let r = vec![(26, lin(4.0, 16.0, 1.0)), (27, logp(4000.0, 400.0, 48000.0)), (28, 0.5), (29, opt(pos, 3))];
        v.push(szene(leaked(format!("s4-fx-od{pos}")), r, raster(note60, 4000)));
    }
    // S5 locks k42..k45 set before each note-on
    let mut e = raster(|n| 55 + (n % 5) as u8, 4000);
    for n in 0..BLOCK_2S / SECHZEHNTEL {
        let t = n * SECHZEHNTEL;
        let w = [0.1f32, 0.5, 0.9, 0.3][n % 4];
        for (k, x) in [(42, w), (43, 1.0 - w), (44, 0.2 + 0.7 * w), (45, 1.0 - 0.8 * w)] {
            e.push(regler(t.saturating_sub(1), k, x));
        }
    }
    v.push(szene("s5-locks", vec![(9, 0.6), (10, 0.4)], e));
    // S6 kit switch in the sample of a note-on, then od_pos and f_typ switched mid-note
    let mut e = raster(note60, 4500);
    for n in 0..BLOCK_2S / SECHZEHNTEL {
        let t = n * SECHZEHNTEL;
        e.push(regler(t, 1, opt(n % 3, 3)));
        e.push(regler(t, 2, opt((n / 2) % 4, 4)));
        e.push(regler(t, 8, opt((n * 5) % 6, 6)));
    }
    v.push(szene("s6-kitwechsel", vec![(9, 0.7), (28, 0.4)], e));
    let mut e = vec![an(0, 60)];
    for (i, (pos, typ)) in [(1, 3), (2, 1), (0, 0)].into_iter().enumerate() {
        let t = 6000 + i * 12000;
        e.push(regler(t, 29, opt(pos, 3)));
        e.push(regler(t + 2000, 8, opt(typ, 6)));
    }
    v.push(szene("s6-mitten-im-ton", vec![(28, 0.5), (9, 0.8), (2, 2.0 / 3.0), (21, 1.0)], e));
    // S7 each LFO x each destination; wave, speed and depth rotate across the notes (sine/tri/saw/square/random, 1/32, 1/8, 4 bars)
    for lfo in 1..=3usize {
        for ziel in 0..8usize {
            let b = 30 + 4 * (lfo - 1);
            let mut e = raster(note60, 4000);
            for n in 0..BLOCK_2S / SECHZEHNTEL {
                let t = n * SECHZEHNTEL;
                e.push(regler(t, b, opt([0, 3, 7][n % 3], 8)));
                e.push(regler(t, b + 1, opt(n % 5, 5)));
                e.push(regler(t, b + 3, if n % 2 == 0 { lin(0.5, -1.0, 1.0) } else { 0.0 }));
            }
            v.push(szene(leaked(format!("s7-lfo{lfo}-ziel{ziel}")), vec![(b + 2, opt(ziel, 8)), (9, 0.6)], e));
        }
    }
    // S8 LFO speed and wave switched mid-note and back
    for (lfo, ziel) in [(1usize, 1usize), (2, 0), (3, 7)] {
        let b = 30 + 4 * (lfo - 1);
        let mut e = vec![an(0, 60)];
        for (i, (sp, w)) in [(7usize, 2usize), (0, 3), (3, 0)].into_iter().enumerate() {
            let t = 8000 + i * 14000;
            e.push(regler(t, b, opt(sp, 8)));
            e.push(regler(t + 3000, b + 1, opt(w, 5)));
        }
        e.push(Ereignis::NoteAus { sample: 70_000, note: 60 });
        let r = vec![(b + 2, opt(ziel, 8)), (b + 3, 1.0), (9, 0.6), (21, 1.0)];
        v.push(szene(leaked(format!("s8-lfo{lfo}-umschalten")), r, e));
    }
    // S9 two LFOs on the same destination plus one at depth 0
    let r = vec![(32, opt(1, 8)), (36, opt(1, 8)), (40, opt(5, 8)), (33, 1.0), (37, 0.8), (41, 0.5), (9, 0.6)];
    v.push(szene("s9-doppelziel", r, raster(note60, 4000)));
    // S10 stimmen 2, overlapping notes, f_typ Multi and EQ
    for typ in [0usize, 3] {
        let mut e = vec![Ereignis::Takt { sample: 0, beat0: 0.0, bps: 128.0 / 60.0 / SR as f64 }];
        for (n, note) in [60u8, 64, 67, 72, 55, 62].into_iter().enumerate() {
            e.push(an(n * 7000, note));
            e.push(Ereignis::NoteAus { sample: n * 7000 + 13_000, note });
        }
        let mut s = szene(leaked(format!("s10-zwei-stimmen-ftyp{typ}")), vec![(8, opt(typ, 6)), (9, 0.6), (10, 0.4), (21, 1.0)], e);
        s.stimmen = 2;
        v.push(s);
    }
    // S11 note-off during the release, vsens 0/1, pan -1/0/1
    for vs in [0.0f32, 1.0] {
        for pan in [-1.0f32, 0.0, 1.0] {
            let e = vec![
                an(0, 60),
                Ereignis::NoteAus { sample: 12_000, note: 60 },
                Ereignis::NoteAus { sample: 16_000, note: 60 }, // inside the 0.3 s release
                Ereignis::NoteAn { sample: 30_000, note: 64, vel: 0.3 },
                Ereignis::NoteAus { sample: 33_000, note: 64 },
                an(40_000, 60),
                Ereignis::NoteAus { sample: 41_000, note: 60 },
            ];
            let r = vec![(25, vs), (24, lin(pan, -1.0, 1.0))];
            v.push(szene(leaked(format!("s11-vsens{vs}-pan{pan}")), r, e));
        }
    }
    // P: re-entry of every exclusive branch. One held, looping note; the filter type (or the OD position) leaves a branch and comes back
    // twice while the note sounds, so a stale state that is not reset on re-entry changes the first samples after the return.
    for typ in 0..6usize {
        let weg = (typ + 3) % 6;
        let mut e = vec![an(0, 60)];
        for (i, t) in [20_000usize, 40_000, 60_000, 80_000].into_iter().enumerate() {
            e.push(regler(t, 8, opt(if i % 2 == 0 { weg } else { typ }, 6)));
        }
        let r = vec![(8, opt(typ, 6)), (2, 2.0 / 3.0), (9, 0.6), (10, 0.8), (28, 24.0 / 36.0), (29, opt(1, 3)), (21, 1.0)];
        v.push(szene(leaked(format!("p-ftyp{typ}")), r, e));
    }
    for pos in 1..3usize {
        let mut e = vec![an(0, 60)];
        for (i, t) in [20_000usize, 40_000, 60_000, 80_000].into_iter().enumerate() {
            e.push(regler(t, 29, opt(if i % 2 == 0 { 0 } else { pos }, 3)));
        }
        v.push(szene(leaked(format!("p-od{pos}")), vec![(29, opt(pos, 3)), (2, 2.0 / 3.0), (28, 24.0 / 36.0), (9, 0.6), (21, 1.0)], e));
    }
    // R: `zuruecksetzen` while a branch runs; the note sounds again right after the reset (the filter state must start empty)
    for typ in 0..6usize {
        let e = vec![an(0, 60), Ereignis::Zuruecksetzen { sample: 30_000 }, an(30_001, 60), Ereignis::Zuruecksetzen { sample: 60_000 }];
        let r = vec![(8, opt(typ, 6)), (2, 2.0 / 3.0), (9, 0.6), (10, 0.8), (28, 24.0 / 36.0), (29, opt(2, 3)), (21, 1.0)];
        v.push(szene(leaked(format!("p-reset-ftyp{typ}")), r, e));
    }
    v
}

#[test]
fn max_abstand_sieht_nan() {
    let ok = vec![(0.5f32, 0.5f32); 4];
    assert_eq!(max_abstand(&ok, &ok), 0.0);
    for kanal in 0..2 {
        let mut nan = ok.clone();
        if kanal == 0 { nan[2].0 = f32::NAN } else { nan[2].1 = f32::NAN }
        assert!(max_abstand(&nan, &ok) > 1.0 && max_abstand(&ok, &nan) > 1.0, "NaN in one output must fail");
        assert!(max_abstand(&nan, &nan) > 1.0, "NaN in both outputs must fail");
    }
}

#[test]
fn referenz_gleich_sich_selbst() {
    let ref_json = referenz_json();
    for s in szenen() {
        let a = render(&ref_json, &s, BLOCK_2S);
        let b = render(&ref_json, &s, BLOCK_2S);
        let spitze = a.iter().map(|x| x.0.abs().max(x.1.abs())).fold(0.0f32, f32::max);
        assert!(spitze > 0.0 || s.name.starts_with("s3-"), "scene {} is silent", s.name);
        assert_eq!(max_abstand(&a, &b), 0.0, "scene {}", s.name);
    }
}

#[test]
fn harness_sieht_unterschied() {
    let ref_json = referenz_json();
    let s = szenen().into_iter().find(|s| s.name == "s1-default").unwrap();
    let a = render(&ref_json, &s, BLOCK_2S);
    let mut s2 = szene("s1-cut03", vec![(9, 0.3)], raster(|n| 48 + (n % 4) as u8 * 4, 4000));
    s2.stimmen = 1;
    let b = render(&ref_json, &s2, BLOCK_2S);
    let d = max_abstand(&a, &b);
    assert!(d > 1e-3, "harness does not see knob 9 at 0.3: {d}");
}

#[test]
fn referenz_ist_der_alte_graph() {
    let g: serde_json::Value = serde_json::from_str(&referenz_json()).unwrap();
    let zahl = |art: &str| g["knoten"].as_array().unwrap().iter().filter(|k| k["art"] == art).count();
    assert_eq!(g["knoten"].as_array().unwrap().len(), 321);
    assert_eq!((zahl("lfo"), zahl("wahl"), zahl("regler"), zahl("sampler")), (120, 63, 45, 5));
}

/// The light side of every comparison: the demo graph itself (`build_bar.py` writes the light graph to `demos/`).
fn leicht_json() -> String {
    std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/demos/takt-stimme.json")).expect("demos/takt-stimme.json")
}

/// Scene groups of the first stage (no LFO): S1..S6, S10, S11.
fn ohne_lfo(name: &str) -> bool {
    ["s1-", "s2-", "s3-", "s4-", "s5-", "s6-", "s10-", "s11-"].iter().any(|p| name.starts_with(p))
}

#[test]
fn leicht_gleich_ohne_lfo() {
    let (ref_json, leicht) = (referenz_json(), leicht_json());
    let mut n = 0;
    let mut worst = 0.0f32;
    for s in szenen().into_iter().filter(|s| ohne_lfo(s.name)) {
        let a = render(&ref_json, &s, BLOCK_2S);
        let b = render(&leicht, &s, BLOCK_2S);
        let d = max_abstand(&a, &b);
        worst = worst.max(d);
        assert_eq!(d, 0.0, "scene {}", s.name);
        n += 1;
    }
    println!("MESS leicht_gleich_ohne_lfo: {n} scenes, max difference {worst}");
    assert!(n >= 40, "too few scenes compared: {n}");
}

fn mit_lfo(name: &str) -> bool {
    ["s7-", "s8-", "s9-"].iter().any(|p| name.starts_with(p))
}

#[test]
fn leicht_gleich_mit_lfo() {
    let (ref_json, leicht) = (referenz_json(), leicht_json());
    let mut n = 0;
    let mut worst = 0.0f32;
    for s in szenen().into_iter().filter(|s| mit_lfo(s.name)) {
        let a = render(&ref_json, &s, BLOCK_2S);
        let b = render(&leicht, &s, BLOCK_2S);
        let d = max_abstand(&a, &b);
        worst = worst.max(d);
        assert_eq!(d, 0.0, "scene {}", s.name);
        n += 1;
    }
    println!("MESS leicht_gleich_mit_lfo: {n} scenes, max difference {worst}");
    assert!(n >= 28, "too few scenes compared: {n}");
}

/// Random waves draw a new value when the phase falls: a transport loop (beat set backwards) and a jump forward mid-render.
#[test]
fn zufall_nach_taktsprung() {
    let (ref_json, leicht) = (referenz_json(), leicht_json());
    let bps = 128.0 / 60.0 / SR as f64;
    for stimmen in [1usize, 2] {
        let mut e = raster(note60, 4000);
        e.push(Ereignis::Takt { sample: 30_000, beat0: 0.1, bps });
        e.push(Ereignis::Takt { sample: 52_000, beat0: 37.7, bps });
        e.push(Ereignis::Takt { sample: 70_000, beat0: 2.25, bps });
        // LFO 1: random, 1/32, on the cutoff; LFO 2: random, 1/4, on the volume; LFO 3: random, 4 bars, on the pan
        let r = vec![
            (30, opt(0, 8)), (31, opt(4, 5)), (32, opt(1, 8)), (33, 1.0),
            (34, opt(3, 8)), (35, opt(4, 5)), (36, opt(7, 8)), (37, 0.6),
            (38, opt(7, 8)), (39, opt(4, 5)), (40, opt(6, 8)), (41, -0.8),
            (9, 0.6),
        ];
        let mut s = szene("zufall-taktsprung", r, e);
        s.stimmen = stimmen;
        let a = render(&ref_json, &s, BLOCK_2S);
        let b = render(&leicht, &s, BLOCK_2S);
        assert_eq!(max_abstand(&a, &b), 0.0, "stimmen {stimmen}");
    }
}

/// The random LFO advances at its wrap only: jumps (also to just below the current phase, where a stale per-instance phase would
/// miss the wrap), tempo changes and resets in the middle of a block, all three LFOs random on different speeds, 1 to 3 voices.
#[test]
fn zufall_nur_am_umlauf_bitgleich() {
    let (ref_json, leicht) = (referenz_json(), leicht_json());
    let bps = 128.0 / 60.0 / SR as f64;
    for stimmen in [1usize, 2, 3] {
        let mut e = raster(note60, 4000);
        // beat after the first 20_000 samples is about 0.89 of a beat: the 1/8 LFO (0.125 beats) wraps every 3516 samples
        e.push(Ereignis::Takt { sample: 20_000, beat0: 3.99, bps });
        e.push(Ereignis::Takt { sample: 20_001, beat0: 3.97, bps }); // backwards by a hair: a wrap on the fast speeds
        e.push(Ereignis::Takt { sample: 33_333, beat0: 3.97, bps: bps * 1.7 }); // tempo change
        e.push(Ereignis::Takt { sample: 41_000, beat0: 0.01, bps: bps * 0.5 }); // slower, jump back
        e.push(Ereignis::Takt { sample: 55_555, beat0: 1.5, bps: bps * 3.0 });
        e.push(Ereignis::Takt { sample: 55_556, beat0: 0.0, bps }); // out and back within two samples
        e.push(Ereignis::Zuruecksetzen { sample: 70_000 });
        e.push(Ereignis::Takt { sample: 70_001, beat0: 9.0, bps });
        // random waves (wave position 4) on the speeds 1/32, 1/4, 1/2 bar, 1 bar, 4 bars
        let r = vec![
            (30, opt(0, 8)), (31, opt(4, 5)), (32, opt(1, 8)), (33, 1.0),
            (34, opt(2, 8)), (35, opt(4, 5)), (36, opt(0, 8)), (37, 0.6),
            (38, opt(5, 8)), (39, opt(4, 5)), (40, opt(2, 8)), (41, -0.8),
            (9, 0.6),
        ];
        let mut s = szene("zufall-umlauf-bitgleich", r, e);
        s.stimmen = stimmen;
        let a = render(&ref_json, &s, BLOCK_2S);
        let b = render(&leicht, &s, BLOCK_2S);
        assert_eq!(max_abstand(&a, &b), 0.0, "stimmen {stimmen}");
    }
}

#[test]
fn takt_schritt_bleibt_klein() {
    let g = std::mem::size_of::<baukasten_dsp::programm::Schritt>();
    // 8496 since a voice keeps two fading-out passes beside the running one (a retrigger starts its hit on its own sample, 6832 before);
    // 6832 since the Sampler step carries a second release read path per voice (`rel2`, 16 voices inline in Schritt::Sampler, 5424 before)
    assert!(g <= 8496, "size_of::<Schritt>() = {g}");
}

/// The demo graph is what `build_bar.py --leicht` writes today (skipped when python3 is missing).
#[test]
fn leicht_json_ist_aktuell() {
    let aus = std::env::temp_dir().join(format!("bk-takt-leicht-gen-{}.json", std::process::id()));
    let skript = concat!(env!("CARGO_MANIFEST_DIR"), "/bau_takt.py");
    match std::process::Command::new("python3").arg(skript).arg("--leicht").arg(&aus).output() {
        Ok(o) if o.status.success() => assert_eq!(std::fs::read_to_string(&aus).unwrap(), leicht_json(), "regenerate the light graph"),
        _ => eprintln!("python3 not available: drift check skipped"),
    }
    let _ = std::fs::remove_file(&aus);
}

/// Branch re-entry: the light voice must equal the reference when a branch is left and read again (every filter type, OD Pre/Post).
#[test]
fn leicht_gleich_wiedereintritt() {
    let (ref_json, leicht) = (referenz_json(), leicht_json());
    let mut n = 0;
    for s in szenen().into_iter().filter(|s| s.name.starts_with("p-")) {
        let a = render(&ref_json, &s, BLOCK_2S);
        let b = render(&leicht, &s, BLOCK_2S);
        assert_eq!(max_abstand(&a, &b), 0.0, "scene {}", s.name);
        n += 1;
    }
    assert_eq!(n, 14);
}

/// The translator refuses what the sampler and the comb filter inside the block cannot do: the same reasons as the normal path.
#[test]
fn takt_uebersetzer_prueft_rate_und_laenge() {
    use baukasten_dsp::Fehler;
    let json = leicht_json();
    match uebersetze_mit_wurzel(&json, 22_050.0, Some(&wurzel())) {
        Err(Fehler::Wert { wert, .. }) => assert_eq!(wert, "sr"),
        other => panic!("expected Fehler::Wert sr, got {:?}", other.err()),
    }
    // 63 frames: the 16 grid slices would get fewer than 4 frames
    let kurz = std::env::temp_dir().join(format!("bk-takt-kurz-{}", std::process::id()));
    std::fs::create_dir_all(&kurz).unwrap();
    std::fs::write(kurz.join("kurz.f32"), vec![0u8; 63 * 8]).unwrap();
    let datei = json.lines().find_map(|l| l.split("\"datei\": \"").nth(1)).and_then(|r| r.split('"').next()).expect("datei in the light graph");
    let json = json.replace(&format!("\"datei\": \"{datei}\""), "\"datei\": \"kurz.f32\"");
    match uebersetze_mit_wurzel(&json, SR, Some(&kurz)) {
        Err(Fehler::Wert { wert, .. }) => assert_eq!(wert, "scheiben"),
        other => panic!("expected Fehler::Wert scheiben, got {:?}", other.err()),
    }
}
