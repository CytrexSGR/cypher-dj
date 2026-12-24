//! Protected presets (`djk/ui/presets/protected.jsonl`) sound as recorded, and the guard notices when they do not. The proofs
//! run on copies of factory presets and graphs in a temp folder; how to protect a preset: `djk/ui/presets/DECISIONS.md`.
use baukasten_dsp::preset_guard::*;
use std::fs;
use std::path::{Path, PathBuf};

#[test]
fn every_protected_preset_is_complete_and_sounds_as_recorded() {
    let roots = Roots::repo();
    let list = read_list(&roots.list).unwrap();
    let bad = check_all(&roots, &list);
    assert!(bad.is_empty(), "{}", report(&bad));
}

// ---- copies of factory presets and graphs ----------------------------------------------------------------------------

const BASS: &str = "werk:baukasten/bass-acid-acid";

struct Copy(PathBuf);

impl Drop for Copy {
    fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
}

fn copy_json(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for e in fs::read_dir(from).unwrap().flatten() {
        if e.path().extension().is_some_and(|x| x == "json") { fs::copy(e.path(), to.join(e.file_name())).unwrap(); }
    }
}

impl Copy {
    fn new(name: &str) -> Copy {
        let dir = std::env::temp_dir().join(format!("preset-guard-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let repo = Roots::repo();
        copy_json(&repo.factory.join("modular"), &dir.join("factory/modular"));
        copy_json(&repo.factory.join("rb338"), &dir.join("factory/rb338"));
        copy_json(&repo.dsp.join("demos"), &dir.join("dsp/demos"));
        copy_json(&repo.dsp.join("demos/recipes"), &dir.join("dsp/demos/recipes"));
        fs::copy(repo.dsp.join("geraete.json"), dir.join("dsp/geraete.json")).unwrap();
        Copy(dir)
    }
    fn roots(&self) -> Roots { Roots { factory: self.0.join("factory"), dsp: self.0.join("dsp"), list: self.0.join("protected.jsonl") } }
    fn path(&self, rel: &str) -> PathBuf { self.0.join(rel) }
    fn edit(&self, rel: &str, old: &str, new: &str) {
        let text = fs::read_to_string(self.path(rel)).unwrap();
        assert!(text.contains(old), "{rel} has no {old}");
        fs::write(self.path(rel), text.replace(old, new)).unwrap();
    }
    fn record(&self, id: &str) -> Entry { record(&self.roots(), id).unwrap_or_else(|e| panic!("{id}: {e}")) }
    fn problems(&self, e: &Entry) -> String { check(&self.roots(), e).join("\n") }
}

/// the first factory preset (by slug) whose text passes `want`
fn factory_id(device: &str, folder: &str, want: impl Fn(&str, &str) -> bool) -> String {
    let dir = Roots::repo().factory.join(folder);
    let mut slugs: Vec<String> = fs::read_dir(&dir).unwrap().flatten()
        .filter_map(|e| e.file_name().to_str()?.strip_suffix(".preset.json").map(str::to_string)).collect();
    slugs.sort();
    let slug = slugs.into_iter().find(|s| want(s, &fs::read_to_string(dir.join(format!("{s}.preset.json"))).unwrap())).expect("no such preset");
    format!("werk:{device}/{slug}")
}

const BASS_PRESET: &str = "factory/modular/bass-acid-acid.preset.json";
const BASS_GRAPH: &str = "dsp/demos/recipes/bass-acid.json";

#[test]
fn an_unchanged_copy_is_green_for_every_kind_of_preset() {
    let c = Copy::new("green");
    let pins = factory_id("baukasten", "modular", |_, t| t.contains("\"stifte\""));
    // some older kit presets predate knobs of their graph and cannot be protected as they are
    let kit = factory_id("baukasten", "modular", |s, t| t.contains("\"graph\": \"drums-909\"") && record(&c.roots(), &format!("werk:baukasten/{s}")).is_ok());
    let fx = factory_id("baukasten", "modular", |s, _| s.starts_with("fx-"));
    // the factory RB-338 presets predate TUNE: a protected one names all eight
    let rb = factory_id("rb338", "rb338", |_, _| true);
    let rb_file = format!("factory/rb338/{}.preset.json", rb.rsplit('/').next().unwrap());
    c.edit(&rb_file, "\"cutoff\"", "\"tune\": 0,\n  \"cutoff\"");
    for id in [BASS, &pins, &kit, &fx, &rb] {
        let e = c.record(id);
        assert_eq!(c.problems(&e), "", "{id}");
        assert!(e.print.len() > 500, "{id}: {}", e.print.len());
    }
}

#[test]
fn a_moved_knob_is_red() {
    let c = Copy::new("knob");
    let e = c.record(BASS);
    c.edit(BASS_PRESET, "\"knob1\": 0.5", "\"knob1\": 0.65");
    let p = c.problems(&e);
    assert!(p.contains("the sound changed") && p.contains("Hz"), "{p}");
    assert!(p.contains("the settings of the preset changed"), "{p}");
}

#[test]
fn a_changed_number_in_the_graph_is_red_one_db_of_level_and_a_third_of_cutoff() {
    let c = Copy::new("level");
    let e = c.record(BASS);
    c.edit(BASS_GRAPH, "\"b\": 1.021", "\"b\": 1.146");
    let p = c.problems(&e);
    assert!(p.contains("level +1.0 dB"), "{p}");
    assert!(!p.contains("the settings of the preset"), "only the graph changed: {p}");

    let c = Copy::new("cutoff");
    let e = c.record(BASS);
    // knob1 at 0.5 is sqrt(150 * max): 450 Hz becomes 567 Hz, a third of an octave up
    c.edit(BASS_GRAPH, "\"max\": 1350", "\"max\": 2143");
    let p = c.problems(&e);
    assert!(p.contains("the sound changed") && p.contains("Hz"), "{p}");
}

#[test]
fn a_missing_and_an_unknown_knob_are_red() {
    let c = Copy::new("missing");
    let e = c.record(BASS);
    c.edit(BASS_PRESET, "\"knob3\": 0.5,", "");
    assert!(c.problems(&e).contains("misses knob 3 (Cutoff LFO)"), "{}", c.problems(&e));
    assert!(record(&c.roots(), BASS).unwrap_err().contains("misses knob 3"));

    let c = Copy::new("unknown");
    c.edit(BASS_PRESET, "\"knob3\": 0.5,", "\"knob3\": 0.5,\n  \"knob40\": 0.5,");
    assert!(record(&c.roots(), BASS).unwrap_err().contains("knob40"));
}

#[test]
fn words_about_a_preset_and_its_layout_are_free_a_setting_is_not() {
    let c = Copy::new("meta");
    let e = c.record(BASS);
    c.edit(BASS_PRESET, "\"energie\": 5", "\"energie\": 4");
    c.edit(BASS_PRESET, "\n \"", "\n\n    \"");
    c.edit(BASS_PRESET, "\"knob1\": 0.5,", "\"knob1\": 0.50,");
    assert_eq!(c.problems(&e), "");
    // too small to hear, still a changed setting
    c.edit(BASS_PRESET, "\"knob1\": 0.50,", "\"knob1\": 0.5000001,");
    assert_eq!(c.problems(&e), "the settings of the preset changed since it was protected (the sound did not change)");
}

#[test]
fn a_knob_nothing_listens_to_needs_no_value() {
    let c = Copy::new("unwired");
    let e = c.record(BASS);
    c.edit(BASS_GRAPH, "{\"id\": \"note\", \"art\": \"note\"},", "{\"id\": \"note\", \"art\": \"note\"},\n    {\"id\": \"k_new\", \"art\": \"regler\", \"nr\": 40, \"min\": 0, \"max\": 1},");
    assert_eq!(c.problems(&e), "");
    // wired, it does need one: a track keeps its own value for a knob the preset does not carry
    c.edit(BASS_GRAPH, "\"kanten\": [", "\"kanten\": [\n    {\"von\": \"k_new.aus\", \"nach\": \"unused_mul.a\"},");
    c.edit(BASS_GRAPH, "{\"id\": \"note\", \"art\": \"note\"},", "{\"id\": \"note\", \"art\": \"note\"},\n    {\"id\": \"unused_mul\", \"art\": \"mul\"},");
    assert!(c.problems(&e).contains("misses knob 40"), "{}", c.problems(&e));
}

/// a factory preset of an effect that is heard for longer than its input: the repeats, not the first second
#[test]
fn less_echo_feedback_is_red() {
    let c = Copy::new("echo");
    let e = c.record("werk:baukasten/fx-echo-dub-throw");
    c.edit("dsp/demos/fx-echo.json", "\"min\": 0, \"max\": 0.95, \"mitte\": 0.45", "\"min\": 0, \"max\": 0.6, \"mitte\": 0.3");
    assert!(c.problems(&e).contains("the sound changed"), "{}", c.problems(&e));
}

/// noise, chaos and long feedback move single values by themselves; `record` leaves those out, the rest stays judged
#[test]
fn values_that_move_under_a_disturbance_are_left_out_and_a_change_is_still_red() {
    let c = Copy::new("moving");
    let e = c.record("werk:baukasten/synth-sylphe-dust-texture");
    assert!(e.print.contains("ffff"), "this dust texture has values that move by themselves");
    assert_eq!(c.problems(&e), "");
    c.edit("factory/modular/synth-sylphe-dust-texture.preset.json", "\"geraet\": \"baukasten\"", "\"geraet\": \"baukasten\" ");
    assert_eq!(c.problems(&e), "");
    c.edit("dsp/demos/synth-sylphe.json", "\"stimmen\": 8", "\"stimmen\": 4");
    assert!(c.problems(&e).contains("the graph has 4 voices"), "{}", c.problems(&e));
}

/// a factory preset of a graph with many voices that names every knob of it
const POLY: &str = "werk:baukasten/synth-golem-glass-harp";
const POLY_GRAPH: &str = "dsp/demos/synth-golem.json";

#[test]
fn fewer_voices_are_red() {
    let c = Copy::new("voices");
    let e = c.record(POLY);
    c.edit(POLY_GRAPH, "\"stimmen\": 12", "\"stimmen\": 4");
    assert!(c.problems(&e).contains("the graph has 4 voices, it had 12"), "{}", c.problems(&e));
}

impl Copy {
    /// edits the graph as JSON: `change` gets the node list and the edge list
    fn graph(&self, rel: &str, change: impl Fn(&mut Vec<serde_json::Value>, &mut Vec<serde_json::Value>)) {
        let mut g: serde_json::Value = serde_json::from_str(&fs::read_to_string(self.path(rel)).unwrap()).unwrap();
        let (mut nodes, mut edges) = (g["knoten"].as_array().unwrap().clone(), g["kanten"].as_array().unwrap().clone());
        change(&mut nodes, &mut edges);
        g["knoten"] = nodes.into();
        g["kanten"] = edges.into();
        fs::write(self.path(rel), g.to_string()).unwrap();
    }
}

#[test]
fn high_notes_a_quarter_tone_flat_are_red() {
    use serde_json::json;
    let c = Copy::new("high");
    let e = c.record(POLY);
    c.graph(POLY_GRAPH, |nodes, edges| {
        for edge in edges.iter_mut().filter(|e| e["von"] == "note.hz") { edge["von"] = "t_pick.aus".into(); }
        nodes.push(json!({"id": "t_which", "art": "notenwahl", "n1": 0, "n2": 68}));
        nodes.push(json!({"id": "t_flat", "art": "mul", "b": 0.9715}));
        nodes.push(json!({"id": "t_pick", "art": "wahl", "n": 2, "norm": 0, "blende": 0}));
        for (von, nach) in [("note.hz", "t_which.hz"), ("note.hz", "t_flat.a"), ("note.hz", "t_pick.e1"), ("t_flat.aus", "t_pick.e2"), ("t_which.aus", "t_pick.wahl")] {
            edges.push(json!({"von": von, "nach": nach}));
        }
    });
    assert!(c.problems(&e).contains("high note"), "{}", c.problems(&e));
}

#[test]
fn an_inverted_side_is_red() {
    use serde_json::json;
    let c = Copy::new("phase");
    let e = c.record(POLY);
    c.graph(POLY_GRAPH, |nodes, edges| {
        let out = nodes.iter().find(|n| n["art"] == "ausgang").unwrap()["id"].as_str().unwrap().to_string();
        let right = edges.iter_mut().find(|e| e["nach"] == format!("{out}.r")).unwrap();
        let from = right["von"].clone();
        right["von"] = "inverted.aus".into();
        nodes.push(json!({"id": "inverted", "art": "mul", "b": -1}));
        edges.push(json!({"von": from, "nach": "inverted.a"}));
    });
    assert!(c.problems(&e).contains("mono sum"), "{}", c.problems(&e));
}

#[test]
fn a_missing_graph_of_another_device_is_no_crash() {
    let c = Copy::new("other");
    fs::remove_file(c.path("dsp/demos/synth-mono.json")).unwrap();
    let e = c.record(BASS);
    assert_eq!(c.problems(&e), "");
}

#[test]
fn a_missing_preset_or_graph_and_a_sample_from_one_machine_are_refused() {
    let c = Copy::new("gone");
    let e = c.record(BASS);
    fs::remove_file(c.path(BASS_GRAPH)).unwrap();
    assert!(c.problems(&e).contains("graph bass-acid"), "{}", c.problems(&e));
    fs::remove_file(c.path(BASS_PRESET)).unwrap();
    assert!(c.problems(&e).contains("the preset file is gone"), "{}", c.problems(&e));
    assert!(record(&c.roots(), "nutzer:baukasten/mine").unwrap_err().contains("only factory presets"));
    assert!(record(&c.roots(), "werk:komp/bass").unwrap_err().contains("no sound print"));

    // the VCSL packs are built on the user's machine
    let vcsl = factory_id("baukasten", "modular", |_, t| t.contains("\"graph\": \"vcsl-"));
    let err = record(&c.roots(), &vcsl).unwrap_err();
    assert!(err.contains("not in the repository"), "{err}");
}

/// one file per preset: two branches that protect or accept different presets never touch the same file
#[test]
fn the_list_is_one_file_per_preset() {
    let c = Copy::new("list");
    let list = c.roots().list;
    assert_eq!(read_list(&list).unwrap().len(), 0, "no folder yet");
    let entry = |id: &str| Entry { id: id.into(), date: "2026-12-22".into(), hash: "00".into(), print: "low:00".into() };
    write_list(&list, &[entry("werk:rb338/b"), entry("werk:baukasten/a")]).unwrap();
    let text = fs::read_to_string(list.join("baukasten/a.json")).unwrap();
    assert!(text.starts_with("{\"id\":\"werk:baukasten/a\",\"date\":\"2026-12-22\""), "{text}");
    fs::write(list.join(".gitkeep"), "").unwrap();
    let ids: Vec<String> = read_list(&list).unwrap().into_iter().map(|e| e.id).collect();
    assert_eq!(ids, ["werk:baukasten/a", "werk:rb338/b"]);
    fs::copy(list.join("baukasten/a.json"), list.join("baukasten/copy.json")).unwrap();
    assert!(read_list(&list).unwrap_err().contains("copy.json"), "a file named for another preset");
}

#[test]
fn two_tables_of_a_folder_compare_two_states() {
    let c = Copy::new("table");
    let folder = c.path("user/baukasten");
    fs::create_dir_all(&folder).unwrap();
    fs::copy(c.path(BASS_PRESET), folder.join("mine.preset.json")).unwrap();
    let before = table(&c.roots(), &c.path("user"), None);
    assert_eq!(before.len(), 1);
    assert_eq!(before[0].id, "baukasten/mine");
    assert_eq!(compare_tables(&before, &table(&c.roots(), &c.path("user"), None)), Vec::<String>::new());
    c.edit(BASS_GRAPH, "\"max\": 1350", "\"max\": 2143");
    let differ = compare_tables(&before, &table(&c.roots(), &c.path("user"), None));
    assert_eq!(differ.len(), 1);
    assert!(differ[0].starts_with("baukasten/mine"), "{differ:?}");
    // lines written by `table` read back
    let lines: String = before.iter().map(|r| r.line() + "\n").collect();
    assert_eq!(compare_tables(&read_table(&lines).unwrap(), &before), Vec::<String>::new());
}
