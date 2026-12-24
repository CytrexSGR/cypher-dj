//! The breed program (`src/bin/preset_breed.rs`) as it is called: one JSON order in, one JSON answer out.
use baukasten_dsp::drum_breed::{kit_notes, other_sounds, render_kit, SR};
use baukasten_dsp::lautheit::{wurzel_crate, AKKORD};
use baukasten_dsp::uebersetzen::uebersetze_mit_wurzel;
use serde_json::{json, Value};
use std::io::Write;
use std::process::{Command, Stdio};

fn run(order: &Value) -> Value {
    let mut child = Command::new(env!("CARGO_BIN_EXE_preset_breed")).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    child.stdin.take().unwrap().write_all(order.to_string().as_bytes()).unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    serde_json::from_slice(&out.stdout).unwrap()
}

/// The knob values of a factory preset, in the order of the knob numbers.
fn factory(slug: &str) -> (Vec<u64>, Value) {
    let file = wurzel_crate().join(format!("../../ui/presets/factory/modular/{slug}.preset.json"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
    let mut knobs: Vec<(u64, f64)> = doc["werte"].as_object().unwrap().iter()
        .map(|(k, v)| (k.strip_prefix("knob").unwrap().parse().unwrap(), v.as_f64().unwrap())).collect();
    knobs.sort_by_key(|k| k.0);
    (knobs.iter().map(|k| k.0).collect(), json!({ "knobs": knobs.iter().map(|k| k.1).collect::<Vec<_>>() }))
}

/// Every factory preset of a drum graph as a patch in the order of `knobs`, with the knob groups and the volume knob of its panel.
fn kits(graph: &str) -> (Vec<u64>, Vec<Value>, Vec<Vec<u64>>, u64) {
    let read = |p: std::path::PathBuf| -> Value { serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap() };
    let nodes = read(wurzel_crate().join(format!("demos/{graph}.json")));
    let mut knobs: Vec<(u64, f64)> = nodes["knoten"].as_array().unwrap().iter().filter(|n| n["art"] == "regler")
        .map(|n| (n["nr"].as_u64().unwrap(), n["vorgabe"].as_f64().unwrap_or(0.5))).collect();
    knobs.sort_by_key(|k| k.0);
    let parents = baukasten_dsp::lautheit::presets(graph).iter().map(|p| json!({ "knobs": knobs.iter()
        .map(|(nr, start)| p.regler.iter().find(|r| r.0 as u64 == *nr).map_or(*start, |r| r.1 as f64)).collect::<Vec<_>>() })).collect();
    let (mut groups, mut volume) = (vec![], 0);
    for section in read(wurzel_crate().join(format!("paneele/{graph}.json")))["sections"].as_array().unwrap() {
        let mut group = vec![];
        for c in section["controls"].as_array().unwrap() {
            let Some(nr) = c["bind"]["param"].as_str().and_then(|p| p.strip_prefix('k')).and_then(|n| n.parse().ok()) else { continue };
            group.push(nr);
            if c["label"] == "Master level" { volume = nr }
        }
        if !group.is_empty() { groups.push(group) }
    }
    (knobs.iter().map(|k| k.0).collect(), parents, groups, volume)
}

#[test]
fn kept_drum_kits_are_bred_into_new_kits() {
    let (knobs, parents, groups, volume) = kits("drums-909");
    assert!(parents.len() >= 8 && volume == 31);
    let answer = run(&json!({ "graph": wurzel_crate().join("demos/drums-909.json"), "root": null, "drums": true, "note": 48, "count": 6, "seed": 5,
        "threads": 4, "knobs": knobs, "groups": groups, "volume": volume, "parents": parents }));
    let children = answer["children"].as_array().unwrap();
    assert!(!children.is_empty(), "{answer}");
    assert_eq!(answer["strikes"], 11, "the server sees that every sound of the 909 was struck");
    let min = answer["min_distance"].as_f64().unwrap();
    assert!(min > 1.0, "{min}");
    let level = knobs.iter().position(|k| *k == volume).unwrap();
    for child in children {
        assert!(child["distance"].as_f64().unwrap() >= min, "a child is no copy: {child}");
        let (lufs, peak) = (child["lufs"].as_f64().unwrap(), child["chord_db"].as_f64().unwrap());
        assert!(lufs < -20.0 && peak < -2.8 && (lufs > -22.9 || peak > -3.4), "level rule of the drum pattern: {lufs} LUFS, peak {peak}");
        let values: Vec<f64> = child["values"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
        for (k, v) in values.iter().enumerate().filter(|(k, _)| *k != level) {
            assert!(parents.iter().any(|p| (p["knobs"][k].as_f64().unwrap() - v).abs() < 1e-3), "knob {} comes from a parent", knobs[k]);
        }
    }
}

/// An order for a drum graph measures every sound, not one held note: two kits that differ in the snare alone are apart.
#[test]
fn a_drum_order_hears_every_sound_of_the_kit() {
    let (knobs, parents, _, volume) = kits("drums-909");
    let mut snare = parents[0].clone();
    let at = knobs.iter().position(|k| *k == 4).unwrap();   // Snare Snappy
    snare["knobs"][at] = json!(if snare["knobs"][at].as_f64().unwrap() > 0.5 { 0.0 } else { 1.0 });
    let answer = run(&json!({ "graph": wurzel_crate().join("demos/drums-909.json"), "root": null, "drums": true, "note": 48, "count": 1, "seed": 1,
        "threads": 4, "knobs": knobs, "groups": [], "volume": volume, "measure": [parents[0].clone(), snare] }));
    assert!(answer["measured"][0]["distances"][1].as_f64().unwrap() > 1.0, "{answer}");
}

#[test]
fn measure_gives_each_patch_its_loudness_and_its_distance_to_the_others() {
    let (knobs, frozen) = factory("synth-phoenix-eingefroren");
    let (_, keys) = factory("synth-phoenix-glasklavier");
    let answer = run(&json!({ "graph": wurzel_crate().join("demos/synth-phoenix.json"), "root": wurzel_crate().join("phoenix"), "note": 48,
        "count": 1, "seed": 1, "threads": 2, "knobs": knobs, "groups": [], "volume": 12, "measure": [frozen.clone(), frozen, keys] }));
    let m = answer["measured"].as_array().unwrap();
    assert_eq!(m.len(), 3);
    let d = |a: usize, b: usize| m[a]["distances"][b].as_f64().unwrap();
    assert_eq!(d(0, 1), 0.0, "the same patch is the same sound");
    assert!(d(0, 2) > 3.0 && (d(0, 2) - d(2, 0)).abs() < 1e-9, "two other sounds are apart, both ways: {} {}", d(0, 2), d(2, 0));
    for x in m {
        let (lufs, chord) = (x["lufs"].as_f64().unwrap(), x["chord_db"].as_f64().unwrap());
        assert!((-27.0..-19.0).contains(&lufs) && chord < -2.8, "a factory preset measures as levelled: {lufs} LUFS, chord {chord}");
    }
}

/// Parents that differ in two sections (HATS, CLAP / RIM): a child with one section of the other parent moves two sounds and is a
/// near copy. Every child differs from every kept kit in two sections or in three sounds.
#[test]
fn a_child_that_differs_in_one_section_of_two_sounds_is_no_child() {
    let (knobs, factory, groups, volume) = kits("drums-909");
    let at = |nr: u64| knobs.iter().position(|k| *k == nr).unwrap();
    // every setting four times, so that the distance alone lets every cross through
    let parents: Vec<Value> = (0..8).map(|i| {
        let mut p = factory[0].clone();
        // hat tune, closed decay, open decay; rim tune, clap decay, clap tone
        for nr in [21, 22, 6, 25, 13, 14] { p["knobs"][at(nr)] = json!([0.2, 0.8][i % 2]) }
        p
    }).collect();
    let answer = run(&json!({ "graph": wurzel_crate().join("demos/drums-909.json"), "root": null, "drums": true, "note": 48,
        "count": 12, "seed": 3, "threads": 4, "knobs": knobs, "groups": groups, "volume": volume, "parents": parents }));
    let children = answer["children"].as_array().unwrap();
    assert!(!children.is_empty(), "{answer}");
    let json = std::fs::read_to_string(wurzel_crate().join("demos/drums-909.json")).unwrap();
    let kit = |values: &[f64]| {
        render_kit(&kit_notes(&json).unwrap(), || {
            let mut p = uebersetze_mit_wurzel(&json, SR as f32, None).unwrap();
            for (nr, v) in knobs.iter().zip(values).filter(|(nr, _)| **nr != volume) { p.setze_regler(*nr as usize, *v as f32) }
            p.setze_regler(volume as usize, parents[0]["knobs"][at(volume)].as_f64().unwrap() as f32);
            p
        })
    };
    let numbers = |v: &Value| -> Vec<f64> { v.as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect() };
    for child in children {
        let values = numbers(&child["values"]);
        for parent in &parents[..2] {
            let p = numbers(&parent["knobs"]);
            let sections = groups.iter().filter(|g| g.iter().any(|nr| *nr != volume && (values[at(*nr)] - p[at(*nr)]).abs() > 0.05)).count();
            let sounds = other_sounds(&kit(&values), &kit(&p));
            assert!(sections >= 2 || sounds >= 3, "a near copy: {sections} section, {sounds} sounds, {child}");
        }
    }
}

/// The chord of the level rule is held one second. A pad that swells passed it and clipped under a key that stays down: the breed
/// program holds the chord for eight seconds too and turns such a sound down.
#[test]
fn a_swelling_pad_is_turned_down_until_its_held_chord_stays_under_full_scale() {
    let knobs: Vec<u64> = (1..=16).collect();
    let pad = json!({ "knobs": [0.63, 0.5, 0.175, 0.375, 0.0, 0.9731, 0.9164, 1.0, 0.936, 0.501, 0.15, 0.8775, 0.0, 0.45, 1.0, 0.225] });
    let order = |what: &str| {
        let mut o = json!({ "graph": wurzel_crate().join("demos/synth-phoenix.json"), "root": wurzel_crate().join("phoenix"), "note": 48,
            "count": 1, "seed": 1, "threads": 2, "knobs": knobs, "groups": [], "volume": 12 });
        o[what] = json!([pad.clone()]);
        run(&o)
    };
    let before = &order("measure")["measured"][0];
    assert!(before["held_db"].as_f64().unwrap() > 0.0 && before["chord_db"].as_f64().unwrap() < -3.0, "it clips only when held: {before}");
    let after = &order("trim")["trimmed"][0];
    assert!(after["held_db"].as_f64().unwrap() <= -1.0, "{after}");
    for (k, v) in after["values"].as_array().unwrap().iter().enumerate().filter(|(k, _)| *k != 11) {
        assert!((v.as_f64().unwrap() - pad["knobs"][k].as_f64().unwrap()).abs() < 1e-3, "only the volume knob moves: knob {}", k + 1);
    }
}

/// Sample peak (dBFS) of the chord of the level rule, moved by `shift` semitones and held for `seconds`, rendered here and not
/// by the program.
fn held_chord_db(knobs: &Value, shift: i8, seconds: f64) -> f64 {
    let graph = std::fs::read_to_string(wurzel_crate().join("demos/synth-phoenix.json")).unwrap();
    let mut p = uebersetze_mit_wurzel(&graph, SR as f32, Some(&wurzel_crate().join("phoenix"))).unwrap();
    for (nr, v) in knobs.as_array().unwrap().iter().enumerate() { p.setze_regler(nr + 1, v.as_f64().unwrap() as f32) }
    p.setze_takt(0.0, 2.0 / SR as f64);
    for n in AKKORD { p.note_an((n as i8 + shift) as u8, 1.0) }
    let peak = (0..(seconds * SR as f64) as usize).fold(0f32, |m, _| { let (l, r) = p.sample_stereo(); m.max(l.abs()).max(r.abs()) });
    20.0 * (peak as f64).log10()
}

/// The chord of the level rule is one position. Two settings stayed under full scale there and passed it elsewhere: a sub an
/// octave lower, a drifting pad three semitones higher and only after half a minute. The program holds both positions too.
#[test]
fn a_chord_that_is_loud_only_lower_or_higher_turns_the_sound_down() {
    let knobs: Vec<u64> = (1..=16).collect();
    let cases = [
        (json!([0.41, 0.5, 0.0, 0.1, 0.3333, 0.2507, 0.6704, 0.85, 0.5007, 0.2883, 0.1, 0.5291, 0.0, 0.0, 0.3333, 0.15]), -12, 8.0),
        (json!([0.5, 0.505, 0.55, 0.6, 0.6667, 0.9384, 0.9653, 0.6, 0.908, 0.7769, 0.35, 0.7435, 0.7917, 0.5, 0.0, 0.05]), 3, 30.0),
    ];
    for (patch, shift, seconds) in cases {
        assert!(held_chord_db(&patch, shift, seconds) > -1.0 && held_chord_db(&patch, 0, 8.0) <= -1.0, "too loud only in the other position");
        let order = |what: &str| {
            let mut o = json!({ "graph": wurzel_crate().join("demos/synth-phoenix.json"), "root": wurzel_crate().join("phoenix"), "note": 48,
                "count": 1, "seed": 1, "threads": 2, "knobs": knobs, "groups": [], "volume": 12 });
            o[what] = json!([{ "knobs": patch.clone() }]);
            run(&o)
        };
        let measured = order("measure")["measured"][0]["held_db"].as_f64().unwrap();
        assert!(measured > -1.0, "held_db is the loudest of the positions: {measured}");
        let after = order("trim")["trimmed"][0].clone();
        assert!(after["held_db"].as_f64().unwrap() <= -1.0, "{after}");
        assert!(held_chord_db(&after["values"], shift, seconds) <= -1.0, "{after}");
    }
}

/// An order of eight kits of the 909, bred on one thread so that they are finished one after the other.
fn kit_order() -> Value {
    let (knobs, parents, groups, volume) = kits("drums-909");
    json!({ "graph": wurzel_crate().join("demos/drums-909.json"), "root": null, "drums": true, "note": 48, "count": 8, "seed": 5,
        "threads": 1, "knobs": knobs, "groups": groups, "volume": volume, "parents": parents })
}

#[test]
fn an_order_whose_time_is_up_answers_with_what_is_finished_and_says_so() {
    let mut order = kit_order();
    order["limit_ms"] = json!(1);
    let answer = run(&order);
    assert_eq!(answer["timed_out"], true, "{answer}");
    assert_eq!(answer["children"].as_array().unwrap().len(), 0, "{answer}");
    assert_eq!(answer["strikes"], 11, "the server still sees a program that struck the kit");
}

/// The limit is looked for, not fixed: the run takes another time on every machine. What is checked does not depend on it.
#[test]
fn the_children_finished_before_the_time_is_up_are_not_lost() {
    let start = std::time::Instant::now();
    let full = run(&kit_order());
    let (mut low, mut high) = (0u64, 2 * start.elapsed().as_millis() as u64);
    assert_eq!(full["timed_out"], false, "{full}");
    let all = full["children"].as_array().unwrap();
    assert!(all.len() >= 4, "{full}");
    for _ in 0..16 {
        let limit = (low + high) / 2;
        let mut order = kit_order();
        order["limit_ms"] = json!(limit.max(1));
        let answer = run(&order);
        let some = answer["children"].as_array().unwrap();
        assert!(some.iter().all(|c| all.contains(c)), "a child of a cut run is a child of the whole run: {answer}");
        if answer["timed_out"] == false { assert_eq!(some.len(), all.len()) }
        if !some.is_empty() && some.len() < all.len() {
            assert_eq!(answer["timed_out"], true, "{answer}");
            return;
        }
        if some.is_empty() { low = limit } else { high = limit }
    }
    panic!("no limit between {low} and {high} ms cut the run between its first and its last child");
}
