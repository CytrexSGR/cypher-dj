//! Every factory instrument can answer to the velocity: soft is quieter, hard is louder. A graph that had no answer of its own
//! carries the velocity law behind its last knob `Velocity`. At 0 % (the start value, and what everything saved before the knob
//! existed gets) the graph renders bit for bit what it renders without the law; a graph that is placed fresh takes the values of
//! its `anfang` map, Velocity 100 %. While the knob rests at 0 the law's steps are not computed at all.
mod alloc_counter;
mod signals;

use baukasten_dsp::lautheit::*;
use baukasten_dsp::{uebersetze_mit_wurzel, Programm};
use serde_json::{json, Value};
use signals::parallel;
use std::sync::atomic::{AtomicUsize, Ordering};

/// instruments whose velocity is deliberately not the level law
const OWN_WAY: &[(&str, &str)] = &[
    ("lowline-stimme", "bass voice with an accent lane: the lane is its dynamic, the velocity is not"),
    ("rawline-stimme", "accent voice: a velocity above its threshold is the accent"),
    ("synth-mono", "its own Velocity depth knobs decide"),
    ("synth-poly", "its own Velocity depth knobs decide"),
    ("synth-neuro", "its own Velocity depth knob decides (0 in the graph's start values)"),
    ("synth-greif", "its own velocity amount"),
    ("synth-greif2", "its own velocity amount"),
    ("synth-golem", "its own Vel Sens knob decides"),
    ("synth-kraken", "its own Vel Sens knob decides"),
    ("synth-hydra", "its own Vel Sens knob decides"),
    ("synth-sylphe", "its own Vel Sens knob decides (0 in the graph's start values)"),
    ("synth-backline", "its own Vel Sens and Vel Mute knobs decide: velocity moves the pick and the palm, the amp levels most of the loudness step"),
    ("synth-backline-solo", "see synth-backline"),
    ("synth-brass-player", "a wind player: velocity is breath, level and brightness inside the graph, ahead of the saturation"),
    ("synth-brass-section", "see synth-brass-player"),
    ("synth-phoenix", "its own velocity amount"),
    ("vcsl-grand-piano", "a sampled instrument: the layers of the real pack carry the velocity, the stand-in cannot"),
    ("vcsl-upright-piano", "a sampled instrument, see vcsl-grand-piano"),
    ("vcsl-harpsichord", "a harpsichord plays every key equally loud"),
    ("vcsl-pipe-organ", "an organ pipe plays equally loud"),
    ("vcsl-vibraphone", "a sampled instrument, see vcsl-grand-piano"),
    ("glide-sub", "its own Velocity knob decides how deep it answers"),
    ("engine-room", "a machine room that runs while a key is held: the note sets the pitch, nothing in it is struck"),
    ("labor", "a feedback bench with a ping, not an instrument played by velocity (lautheit.json `aus`)"),
];

fn graph(e: &Eintrag) -> Value {
    serde_json::from_str(&std::fs::read_to_string(&e.pfad).unwrap_or_else(|x| panic!("{}: {x}", e.pfad.display()))).unwrap()
}

fn program(text: &str) -> Programm {
    uebersetze_mit_wurzel(text, SR, Some(&proben_wurzel())).unwrap_or_else(|x| panic!("{x}"))
}

/// the number of the knob `name`
fn knob(g: &Value, name: &str) -> Option<usize> {
    g["regler_namen"].as_object()?.iter().find(|(_, v)| v.as_str() == Some(name)).map(|(k, _)| k.parse().unwrap())
}

/// whether the graph carries the velocity law behind the added knob: its `anfang` map names `Velocity`. (A graph may name nodes
/// of a velocity answer of its own `vlaw_` too, `stab` and `ping`: the knob decides, not the name.)
fn has_law(g: &Value) -> bool {
    g["anfang"].get("Velocity").is_some()
}

/// the graph without the velocity law: what it was before it got the knob
fn without_law(mut g: Value) -> String {
    let edges = g["kanten"].as_array().unwrap().clone();
    let into = |port: &str| edges.iter().find(|e| e["nach"] == port).map(|e| e["von"].as_str().unwrap().to_string());
    let ours = |name: &str| name.starts_with("vlaw_");
    let source = |mut from: String| loop {
        let id = from.split('.').next().unwrap().to_string();
        match (id.starts_with("vlaw_mul") || id.starts_with("vlaw_tone")).then(|| into(&format!("{id}.a"))).flatten() {
            Some(f) => from = f,
            None => return from,
        }
    };
    // an edge keeps its other fields (`verzoegerung` closes a feedback loop)
    let kept: Vec<Value> = edges.iter().filter(|e| !ours(e["nach"].as_str().unwrap())).map(|e| {
        let mut e = e.clone();
        e["von"] = json!(source(e["von"].as_str().unwrap().to_string()));
        e
    }).collect();
    g["kanten"] = Value::Array(kept);
    g["knoten"].as_array_mut().unwrap().retain(|k| !ours(k["id"].as_str().unwrap()));
    if let Some(nr) = knob(&g, "Velocity") {
        g["regler_namen"].as_object_mut().unwrap().remove(&nr.to_string());
    }
    g.as_object_mut().unwrap().remove("anfang");
    g.to_string()
}

/// the reference phrase at a velocity with the knob `Velocity` (if the graph has one of the law) at `amount`
fn phrase(e: &Eintrag, velocity: u8, amount: Option<f32>) -> (Vec<f32>, Vec<f32>) {
    let g = graph(e);
    let mut p = program(&g.to_string());
    if let (true, Some(nr), Some(a)) = (has_law(&g), knob(&g, "Velocity"), amount) {
        p.setze_regler(nr, a);
    }
    phrase_signal(&mut p, e.trommel.as_deref(), velocity)
}

/// The tests of this file share the generated sample folder and run side by side: the last of the four that renders removes it.
static RENDERING: AtomicUsize = AtomicUsize::new(4);

fn done_with_samples() {
    if RENDERING.fetch_sub(1, Ordering::SeqCst) == 1 {
        proben_wurzel_loeschen();
    }
}

/// the highest sample peak at velocity 127: the drum pattern, or a single note and the eight note chord
fn peak127(e: &Eintrag, text: &str, velocity_knob: Option<usize>) -> f64 {
    let fresh = || {
        let mut p = program(text);
        if let Some(nr) = velocity_knob { p.setze_regler(nr, 1.0); }
        p
    };
    match &e.trommel {
        Some(notes) => drums_spitze_db(&mut fresh(), notes),
        None => {
            let single = held_peak_db(&mut fresh(), true, 0, 1.0);
            if e.einstimmig { single } else { single.max(akkord_spitze_db(&mut fresh(), false)) }
        }
    }
}

#[test]
fn with_velocity_at_full_a_hard_note_stays_under_the_peak_bound() {
    let bound = regel(&daten()).akkord_spitze_dbfs;
    let wrong: Vec<String> = parallel(&instruments(), |e| {
        let g = graph(e);
        if !has_law(&g) { return None; }
        // a graph that is over the bound without the law must not get higher; every other one stays under the bound
        let allowed = bound.max(peak127(e, &without_law(g.clone()), None));
        let now = peak127(e, &g.to_string(), knob(&g, "Velocity"));
        (now > allowed + 0.02).then(|| format!("{}: {now:.2} dBFS at velocity 127, allowed {allowed:.2}", e.id))
    }).into_iter().flatten().collect();
    done_with_samples();
    assert!(wrong.is_empty(), "{} graphs peak too high:\n{}", wrong.len(), wrong.join("\n"));
}

#[test]
fn with_velocity_at_full_soft_is_quieter_and_hard_is_louder() {
    let wrong: Vec<String> = parallel(&instruments(), |e| {
        if OWN_WAY.iter().any(|(n, _)| *n == e.id) { return None; }
        let lufs = |v| {
            let (l, r) = phrase(e, v, Some(1.0));
            lufs_fenster(&l, &r, 0, l.len())
        };
        let (soft, normal, hard) = (lufs(40), lufs(100), lufs(127));
        // a graph without headroom under the peak bound carries a ceiling (`vlaw_top`): there a hard note need not be louder than a
        // normal one; it is held to what the graph does with a hard note of its own accord (a brighter pluck reads a little quieter)
        let g = graph(e);
        let floor = if g["knoten"].as_array().unwrap().iter().any(|k| k["id"] == "vlaw_top") {
            let own = without_law(g.clone());
            let of = |v| {
                let (l, r) = phrase_signal(&mut program(&own), e.trommel.as_deref(), v);
                lufs_fenster(&l, &r, 0, l.len())
            };
            of(127) - of(100) - 0.1
        } else {
            0.5
        };
        (soft - normal > -6.0 || hard - normal < floor)
            .then(|| format!("{}: velocity 40 is {:+.1} dB, velocity 127 is {:+.1} dB against velocity 100", e.id, soft - normal, hard - normal))
    }).into_iter().flatten().collect();
    done_with_samples();
    assert!(wrong.is_empty(), "{} instruments do not answer to the velocity:\n{}", wrong.len(), wrong.join("\n"));
}

#[test]
fn at_the_start_value_the_law_changes_no_sample_at_any_velocity() {
    let found: Vec<Vec<String>> = parallel(&instruments(), |e| {
        let g = graph(e);
        if !has_law(&g) { return None; }
        let old = without_law(g.clone());
        let mut wrong = vec![];
        for v in [30u8, 40, 64, 80, 100, 127] {
            let now = phrase(e, v, None);
            let before = phrase_signal(&mut program(&old), e.trommel.as_deref(), v);
            let differs = now.0.iter().chain(&now.1).zip(before.0.iter().chain(&before.1)).filter(|(a, b)| a.to_bits() != b.to_bits()).count();
            if differs > 0 { wrong.push(format!("{}: {differs} samples differ at velocity {v}", e.id)); }
        }
        Some(wrong)
    }).into_iter().flatten().collect();
    done_with_samples();
    let (graphs, wrong) = (found.len(), found.concat());
    assert!(graphs > 70, "only {graphs} graphs carry the law");
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn the_knob_is_the_last_one_starts_at_zero_and_a_fresh_graph_takes_full() {
    let (mut graphs, mut law) = (0, None::<Value>);
    for e in instruments() {
        let g = graph(&e);
        if !has_law(&g) { continue; }
        graphs += 1;
        let knobs: Vec<(&Value, usize)> = g["knoten"].as_array().unwrap().iter()
            .filter(|k| k["art"] == "regler").map(|k| (k, k["nr"].as_u64().unwrap() as usize)).collect();
        let nr = knob(&g, "Velocity").unwrap_or_else(|| panic!("{}: no knob Velocity", e.id));
        assert_eq!(knobs.iter().map(|(_, n)| *n).max(), Some(nr), "{}: Velocity is not the last knob", e.id);
        let amount: Vec<_> = knobs.iter().filter(|(_, n)| *n == nr).map(|(k, _)| *k).collect();
        assert_eq!(amount, [&json!({"id": "vlaw_amt", "art": "regler", "nr": nr, "min": 0, "max": 1, "vorgabe": 0})], "{}", e.id);
        assert_eq!(g["anfang"], json!({"Velocity": 1}), "{}: a fresh placement takes Velocity 100 %", e.id);
        // one law for all graphs: the same constants everywhere
        let this: Vec<&Value> = g["knoten"].as_array().unwrap().iter()
            .filter(|k| ["vlaw_a", "vlaw_b", "vlaw_c", "vlaw_d", "vlaw_raw", "vlaw_gain"].contains(&k["id"].as_str().unwrap())).collect();
        assert_eq!(this.len(), 6, "{}: the law is incomplete", e.id);
        match &law {
            Some(first) => assert_eq!(first, &json!(this), "{}: another law than the first graph", e.id),
            None => law = Some(json!(this)),
        }
    }
    assert!(graphs > 70, "only {graphs} graphs carry the law");
    // the law alone: a graph that puts the gain out
    let mut knoten = vec![json!({"id": "note", "art": "note"})];
    knoten.extend(law.unwrap().as_array().unwrap().iter().cloned());
    knoten.push(json!({"id": "aus", "art": "ausgang"}));
    let kanten: Vec<Value> = [("note.vel", "vlaw_a.a"), ("vlaw_a.aus", "vlaw_b.a"), ("note.vel", "vlaw_c.a"), ("vlaw_b.aus", "vlaw_c.b"),
        ("vlaw_c.aus", "vlaw_d.a"), ("note.vel", "vlaw_raw.a"), ("vlaw_d.aus", "vlaw_raw.b"), ("vlaw_raw.aus", "vlaw_gain.x"),
        ("note.erste", "vlaw_gain.setzen"), ("vlaw_gain.aus", "aus.x")].iter().map(|(a, b)| json!({"von": a, "nach": b})).collect();
    let text = json!({"format": "baukasten/2", "name": "law", "stimmen": 1, "knoten": knoten, "kanten": kanten}).to_string();
    let gain_at = |velocity: u8| {
        let mut p = program(&text);
        p.note_an(60, velocity as f32 / 127.0);
        p.sample_stereo().0
    };
    assert_eq!(gain_at(100).to_bits(), 1.0f32.to_bits(), "velocity 100 gives {}", gain_at(100));
    let db = |v: u8| 20.0 * (gain_at(v) as f64).log10();
    assert!((db(40) + 12.0).abs() < 0.05, "velocity 40 gives {} dB", db(40));
    assert!((db(127) - 2.0).abs() < 0.05, "velocity 127 gives {} dB", db(127));
    assert!((1..127u8).all(|v| gain_at(v) > 0.0 && gain_at(v + 1) > gain_at(v)), "the gain has to rise with every step");
}

#[test]
fn at_zero_the_steps_of_the_law_stand_still_and_turning_the_knob_allocates_nothing() {
    let (mut graphs, mut wrong) = (0, vec![]);
    for e in instruments() {
        let g = graph(&e);
        if !has_law(&g) { continue; }
        graphs += 1;
        let nr = knob(&g, "Velocity").unwrap();
        let mut p = program(&g.to_string());
        if !p.neutral_ruht() { wrong.push(format!("{}: computes the law at 0", e.id)); }
        let run = |p: &mut Programm| for _ in 0..(SR / 20.0) as usize { std::hint::black_box(p.sample_stereo()); };
        p.note_an(60, 0.5);
        run(&mut p);
        // a released voice may be parked when the knob moves
        p.note_aus(60);
        run(&mut p);
        let before = alloc_counter::anforderungen();
        p.setze_regler(nr, 1.0);
        run(&mut p);
        if p.neutral_ruht() { wrong.push(format!("{}: sleeps with the knob up", e.id)); }
        p.note_an(64, 0.3);
        run(&mut p);
        p.setze_regler(nr, 0.0);
        run(&mut p);
        if !p.neutral_ruht() { wrong.push(format!("{}: does not go back to sleep", e.id)); }
        p.zuruecksetzen();
        if alloc_counter::anforderungen() != before { wrong.push(format!("{}: turning the knob allocated", e.id)); }
    }
    done_with_samples();
    assert!(graphs > 70, "only {graphs} graphs carry the law");
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// The law of a factory graph on a constant 1, so that the output is the gain itself: turning the knob moves it in a straight
/// line over 10 ms, without a step, and it is exactly 1 again when the knob is back at 0.
#[test]
fn turning_the_knob_under_a_sounding_note_does_not_click() {
    let lead = instruments().into_iter().find(|e| e.id == "lead").expect("lead");
    let g = graph(&lead);
    let nr = knob(&g, "Velocity").unwrap();
    let ours = |v: &Value| v.as_str().unwrap().starts_with("vlaw_");
    let mut knoten = vec![json!({"id": "note", "art": "note"}), json!({"id": "one", "art": "konst", "wert": 1}), json!({"id": "aus", "art": "ausgang"})];
    knoten.extend(g["knoten"].as_array().unwrap().iter().filter(|k| ours(&k["id"])).cloned());
    let mut kanten: Vec<Value> = g["kanten"].as_array().unwrap().iter().filter(|e| ours(&e["nach"])).filter(|e| e["nach"] != "vlaw_mul1.a").cloned().collect();
    kanten.push(json!({"von": "one.aus", "nach": "vlaw_mul1.a"}));
    kanten.push(json!({"von": "vlaw_mul1.aus", "nach": "aus.x"}));
    let text = json!({"format": "baukasten/2", "name": "law", "stimmen": 1, "regler_namen": {nr.to_string(): "Velocity"},
        "anfang": {"Velocity": 1}, "knoten": knoten, "kanten": kanten}).to_string();
    let mut p = program(&text);
    p.note_an(60, 40.0 / 127.0);
    let soft = 10f32.powf(-12.0 / 20.0);
    // the largest step of a straight line from 1 to the gain of velocity 40 over 10 ms
    let step = (1.0 - soft) / (0.01 * SR) * 1.05;
    let mut last = p.sample_stereo().0;
    assert_eq!(last, 1.0);
    for target in [1.0f32, 0.0, 1.0] {
        p.setze_regler(nr, target);
        for _ in 0..(SR / 20.0) as usize {
            let now = p.sample_stereo().0;
            assert!((now - last).abs() <= step, "a step of {} towards {target}", now - last);
            last = now;
        }
        let want = if target == 0.0 { 1.0 } else { soft };
        assert!((last - want).abs() < 0.002, "{last} instead of {want}");
    }
    // turned back and forth faster than the ramp
    for i in 0..4000u32 {
        if i % 100 == 0 { p.setze_regler(nr, ((i / 100) % 2) as f32); }
        let now = p.sample_stereo().0;
        assert!((now - last).abs() <= step, "a step of {}", now - last);
        last = now;
    }
}
