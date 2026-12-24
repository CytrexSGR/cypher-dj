//! Breeding effects (`effect_breed.rs`, `effect_measure.rs`, `effect_device.rs`): what is measured against the dry signal, which
//! settings are refused, and that a run only hands out children that pass. Synthetic material, no installed studio needed.
use baukasten_dsp::effect_breed::{run, Board, Limits, Summary};
use baukasten_dsp::effect_device::Device;
use baukasten_dsp::effect_measure::{hear, Material, Stereo, SR};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const BEAT: usize = SR * 60 / 128;
const PLAY: usize = 8 * BEAT;

fn noise(reg: &mut u32) -> f32 {
    *reg ^= *reg << 13;
    *reg ^= *reg >> 17;
    *reg ^= *reg << 5;
    *reg as f32 / u32::MAX as f32 - 0.5
}
fn mono(x: Vec<f32>) -> Stereo { Stereo { l: x.clone(), r: x } }
fn sine(f: f32, i: usize) -> f32 { (std::f32::consts::TAU * f * i as f32 / SR as f32).sin() }

/// a kick on every beat
fn kick() -> Stereo { mono((0..PLAY).map(|i| { let t = (i % BEAT) as f32 / SR as f32; 0.7 * (-t * 14.0).exp() * sine(55.0, i % BEAT) }).collect()) }
/// a sub line: two notes per beat
fn sub() -> Stereo { mono((0..PLAY).map(|i| { let k = i % (BEAT / 2); let e = if k < BEAT / 3 { 1.0 } else { 0.0 }; 0.25 * e * sine([44.0, 55.0][(i / BEAT) % 2], i) }).collect()) }
/// kick, noise hats on the off beats, a clap of noise on two and four
fn groove() -> Stereo {
    let mut reg = 0x1234_5678u32;
    let k = kick();
    mono((0..PLAY).map(|i| {
        let n = noise(&mut reg);
        let hat = if (i + BEAT / 2) % BEAT < 1500 { 0.3 * n } else { 0.0 };
        let clap = if (i / BEAT) % 2 == 1 && i % BEAT < 4000 { 0.5 * n } else { 0.0 };
        0.8 * k.l[i] + hat + clap
    }).collect())
}
/// a detuned chord of saws, two chords
fn pad() -> Stereo {
    let saw = |f: f32, i: usize| 2.0 * ((f * i as f32 / SR as f32).fract()) - 1.0;
    let chord = |i: usize| if i < PLAY / 2 { [220.0, 261.6, 329.6] } else { [174.6, 220.0, 261.6] };
    let side = |d: f32| (0..PLAY).map(|i| chord(i).iter().map(|f| 0.08 * saw(f * d, i)).sum::<f32>()).collect::<Vec<_>>();
    Stereo { l: side(1.0), r: side(1.003) }
}

fn material(name: &str, x: Stereo) -> Material { Material::new(name, x) }

/// feedback echo over the whole render (input and tail)
fn echo(m: &Material, feedback: f32, ms: usize) -> Stereo {
    let d = ms * SR / 1000;
    let mut y = m.dry.clone();
    for i in d..y.len() {
        y.l[i] += feedback * y.l[i - d];
        y.r[i] += feedback * y.r[i - d];
    }
    y
}
fn gain(m: &Material, db: f32) -> Stereo {
    let g = 10f32.powf(db / 20.0);
    Stereo { l: m.dry.l.iter().map(|v| v * g).collect(), r: m.dry.r.iter().map(|v| v * g).collect() }
}
/// two one-pole high-passes at `hz`
fn high_pass(m: &Material, hz: f32) -> Stereo {
    let a = (-std::f32::consts::TAU * hz / SR as f32).exp();
    let run = |x: &[f32]| {
        let mut y = x.to_vec();
        for _ in 0..2 {
            let (mut last_in, mut last_out) = (0.0, 0.0);
            for v in y.iter_mut() {
                let out = a * (last_out + *v - last_in);
                (last_in, last_out) = (*v, out);
                *v = out;
            }
        }
        y
    };
    Stereo { l: run(&m.dry.l), r: run(&m.dry.r) }
}

/// The faults of one processed signal next to a parent that does a mild, ordinary effect.
fn faults(m: &Material, wet: &Stereo) -> Vec<&'static str> {
    let parent = Summary::of(&[hear(m, &echo(m, 0.4, 350))]);
    Limits::of(&[parent], true).faults(&Summary::of(&[hear(m, wet)]))
}

#[test]
fn an_untouched_signal_is_inaudible_and_nothing_else() {
    let m = material("kick", kick());
    let h = hear(&m, &m.dry);
    assert!(h.change < 0.05, "{}", h.change);
    assert!(h.level_lu.abs() < 0.05 && h.low_db.expect("a kick has a low end").abs() < 0.05);
    assert_eq!(faults(&m, &m.dry), ["inaudible"]);
}

#[test]
fn feedback_above_one_builds_up_and_never_ends() {
    let m = material("pad", pad());
    let h = hear(&m, &echo(&m, 1.12, 375));
    assert!(!h.ends && h.rise_db > 1.0, "rise {} ends {}", h.rise_db, h.ends);
    let f = faults(&m, &echo(&m, 1.12, 375));
    assert!(f.contains(&"builds_up") && f.contains(&"never_ends"), "{f:?}");
    let still = faults(&m, &echo(&m, 1.0, 375));
    assert!(still.contains(&"never_ends"), "{still:?}");
}

#[test]
fn a_filter_that_takes_the_kick_or_the_sub_away_is_refused() {
    for m in [material("kick", kick()), material("sub", sub())] {
        let f = faults(&m, &high_pass(&m, 250.0));
        assert!(f.contains(&"loses_low_end"), "{}: {f:?}", m.name);
    }
}

#[test]
fn a_jump_in_level_is_refused_on_loud_and_on_quiet_material() {
    let loud = material("groove", groove());
    assert!(faults(&loud, &gain(&loud, 8.0)).contains(&"level_jump"));
    assert!(faults(&loud, &gain(&loud, -10.0)).contains(&"level_jump"));
    // one material much louder than the other: the average alone would pass
    let quiet = material("quiet", pad().scaled(-20.0));
    let s = Summary::of(&[hear(&loud, &gain(&loud, -3.0)), hear(&quiet, &gain(&quiet, 6.0))]);
    assert!(Limits::of(&[s.clone()], true).faults(&s).contains(&"level_jump"));
}

#[test]
fn an_ordinary_echo_passes() {
    for m in [material("kick", kick()), material("pad", pad()), material("groove", groove())] {
        assert!(faults(&m, &echo(&m, 0.45, 350)).is_empty(), "{}: {:?}", m.name, faults(&m, &echo(&m, 0.45, 350)));
    }
}

fn map(v: Value) -> Map<String, Value> { v.as_object().expect("an object").clone() }

#[test]
fn the_plugin_devices_play_their_values_latency_taken_out() {
    let m = material("pad", pad());
    let off = |d: &Device, v: Value| {
        let y = d.run(&map(v), &m).expect("renders");
        (4800..PLAY).map(|i| (y.l[i] - m.dry.l[i]).abs()).fold(0.0, f32::max)
    };
    assert!(off(&Device::Saturation, json!({"drive": 24, "out": -12, "mix": 0})) < 1e-6);
    assert!(off(&Device::Saturation, json!({"drive": 24, "out": -12, "mix": 1})) > 0.05);
    assert!(off(&Device::Eq, json!({"out": 0})) < 3e-3);
    let cut = json!({"on_1": true, "type_1": "High Cut", "freq_1": 100, "gain_1": 0, "q_1": 0.707, "slope_1": "24 dB/oct", "place_1": "Stereo"});
    assert!(off(&Device::Eq, cut) > 0.1);
    assert!(off(&Device::Comp, json!({"thresh": -40, "ratio": 10, "knee": 0, "attack": 1, "release": 100, "makeup": 0, "mix": 1, "schp": 0, "extsc": false})) > 0.05);
    assert!(Device::Saturation.run(&map(json!({"tilt": 2})), &m).is_err());
}

// ---- a run -----------------------------------------------------------------------------------------------------------------------

fn write_wav(path: &Path, x: &Stereo) {
    let n = x.l.len() * 8;
    let mut b = Vec::with_capacity(44 + n);
    b.extend_from_slice(b"RIFF");
    b.extend_from_slice(&(36 + n as u32).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt ");
    for v in [16u32, 3 | (2 << 16), SR as u32, SR as u32 * 8, 8 | (32 << 16)] { b.extend_from_slice(&v.to_le_bytes()) }
    b.extend_from_slice(b"data");
    b.extend_from_slice(&(n as u32).to_le_bytes());
    for i in 0..x.l.len() { b.extend_from_slice(&x.l[i].to_le_bytes()); b.extend_from_slice(&x.r[i].to_le_bytes()) }
    std::fs::write(path, b).expect("writable");
}

/// A temp folder of one test, removed when the test ends.
struct Folder(PathBuf);
impl std::ops::Deref for Folder {
    type Target = Path;
    fn deref(&self) -> &Path { &self.0 }
}
impl Drop for Folder {
    fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
}
fn folder(name: &str) -> Folder {
    let d = std::env::temp_dir().join(format!("effect-breed-{}-{name}", std::process::id()));
    std::fs::create_dir_all(&d).expect("temp folder");
    Folder(d)
}

fn materials(dir: &Path) -> Value {
    for (name, x) in [("kick", kick()), ("sub", sub()), ("groove", groove()), ("pad", pad())] { write_wav(&dir.join(format!("{name}.wav")), &x) }
    let file = |n: &str| json!({ "name": n, "wav": dir.join(format!("{n}.wav")) });
    json!([file("kick"), file("sub"), file("groove"), file("pad"), { "name": "quiet", "of": "pad", "lufs": -31 }])
}

fn saturation_params() -> Value {
    json!([{ "name": "drive", "min": 0, "max": 36 }, { "name": "out", "min": -24, "max": 12 }, { "name": "mix", "min": 0, "max": 1 }])
}

fn order(dir: &Path, mode: &str, parents: &[Value]) -> Value {
    json!({ "count": 3, "seed": 3, "threads": 4, "effect": { "device": "saett", "mode": mode, "material": materials(dir), "params": saturation_params(),
        "units": [["drive"], ["mix"]], "groups": [], "level": "out",
        "parents": parents.iter().map(|p| json!({ "values": p })).collect::<Vec<_>>(), "known": [] } })
}

fn answer(o: &Value) -> Value {
    let board = Mutex::new(Board::default());
    run(o, &board).expect("a run");
    let a = board.lock().unwrap().answer(false);
    a
}

fn measured(dir: &Path, parents: &[Value], sets: &[Value]) -> Vec<Value> {
    let mut o = order(dir, "vary", parents);
    o["effect"]["measure"] = json!(sets.iter().map(|v| json!({ "values": v })).collect::<Vec<_>>());
    answer(&o)["measured"].as_array().expect("measured").clone()
}

#[test]
fn one_kept_preset_gives_variations_that_all_pass_the_rules() {
    let dir = folder("vary");
    let parent = json!({ "drive": 14.0, "out": -8.0, "mix": 0.6 });
    let a = answer(&order(&dir, "vary", &[parent.clone()]));
    assert_eq!(a["mode"], "vary");
    let children = a["children"].as_array().expect("children").clone();
    assert!(!children.is_empty(), "{a}");
    for c in &children {
        assert_eq!(c["a"], 0);
        assert!(c["b"].is_null(), "a variation has one parent");
        assert_ne!(c["values"], parent);
        assert!(c["distance"].as_f64().unwrap() >= 1.5);
    }
    let again = measured(&dir, &[parent], &children.iter().map(|c| c["values"].clone()).collect::<Vec<_>>());
    for m in &again { assert_eq!(m["faults"], json!([]), "{m}") }
}

#[test]
fn crosses_take_every_value_from_one_of_the_two_parents_except_the_level() {
    let dir = folder("cross");
    let parents: Vec<Value> = [(6.0, 1.0), (10.0, 0.9), (16.0, 0.7), (22.0, 0.5), (28.0, 0.35), (12.0, 0.8), (18.0, 0.6), (24.0, 0.45)]
        .iter().map(|(d, m)| json!({ "drive": d, "out": -d / 2.0, "mix": m })).collect();
    let a = answer(&order(&dir, "cross", &parents));
    assert_eq!(a["mode"], "cross");
    let children = a["children"].as_array().expect("children");
    assert!(!children.is_empty(), "{a}");
    for c in children {
        let (x, y) = (&parents[c["a"].as_u64().unwrap() as usize], &parents[c["b"].as_u64().unwrap() as usize]);
        for k in ["drive", "mix"] { assert!(c["values"][k] == x[k] || c["values"][k] == y[k], "{k} of {c}") }
    }
}

#[test]
fn a_setting_that_does_nothing_or_jumps_says_why() {
    let dir = folder("measure");
    let parent = json!({ "drive": 14.0, "out": -8.0, "mix": 0.6 });
    let m = measured(&dir, &[parent], &[json!({ "drive": 14.0, "out": -8.0, "mix": 0.0 }), json!({ "drive": 36.0, "out": 12.0, "mix": 1.0 })]);
    assert!(m[0]["faults"].as_array().unwrap().contains(&json!("inaudible")), "{}", m[0]);
    assert!(m[1]["faults"].as_array().unwrap().contains(&json!("level_jump")), "{}", m[1]);
}

#[test]
fn an_order_that_cannot_be_judged_is_refused() {
    let board = Mutex::new(Board::default());
    assert!(run(&json!({ "effect": { "device": "hall" } }), &board).is_err());
    let dir = folder("refused");
    assert!(run(&order(&dir, "vary", &[]), &board).is_err(), "no parent, nothing to vary");
}
