//! The mod wheel vibrato block (`ausbau.modrad`, node ids `mr_*`): what it must not change at rest, what it changes at full wheel.
//!
//! The test covers every graph under `demos/` that has a node `mr_w`, plus two inline toy graphs (cent mode and hz mode, the block
//! written out by hand here) so it is never empty and the block is checked independently of the python builder. A graph written by a
//! later task is covered the moment its file exists; nobody edits this test.
//!
//!  * `ruhe_ist_bitgleich`: wheel 0, the graph and its stripped copy (no `mr_*` node) render bit for bit the same,
//!  * `ruhe_ueberspringt_den_zweig`: the vibrato branch is jumped over while the wheel rests (a second reader of `mr_lfo` keeps it
//!    running and the skip count drops),
//!  * `volles_rad_schwingt`: on a tapped copy the vibrato is +-35 cent at 5.5 Hz and reaches the pitch as cent or Hz offset,
//!  * `rad_aendert_den_klang`: the real output at wheel 1 differs from wheel 0.
mod render_hilfe;
use baukasten_dsp::Programm;
use render_hilfe::{graphen, lade, SR};
use serde_json::{json, Value};

// ------------------------------------------------------------------------------------------------ the graphs under test

const TIEFE: f64 = 35.0;
const RATE: f64 = 5.5;

/// note -> transponiere `osc_hz` (cent value 3.0 of its own) -> saw -> gain -> VCA (gate) -> out, the cent block written out:
/// the old value of `osc_hz.cent` (3.0) moves to `mr_in.a`.
fn spielzeug_cent() -> String {
    let mut g = spielzeug(true);
    g["knoten"].as_array_mut().unwrap().extend(vib_knoten());
    g["knoten"].as_array_mut().unwrap().push(json!({"id": "mr_in", "art": "add", "a": 3.0}));
    g["kanten"].as_array_mut().unwrap().extend(vib_kanten());
    g["kanten"].as_array_mut().unwrap().extend([
        json!({"von": "mr_vib.aus", "nach": "mr_w.e2"}),
        json!({"von": "mr_w.aus", "nach": "mr_in.b"}),
        json!({"von": "mr_in.aus", "nach": "osc_hz.cent"}),
    ]);
    g.to_string()
}

/// note.hz -> saw directly; the hz block written out (Hz offset `hz * (2^(c/1200) - 1)`), the saw reads `mr_in.aus`.
fn spielzeug_hz() -> String {
    let mut g = spielzeug(false);
    g["knoten"].as_array_mut().unwrap().extend(vib_knoten());
    g["knoten"].as_array_mut().unwrap().extend([
        json!({"id": "mr_f", "art": "transponiere", "hz": 1.0}),
        json!({"id": "mr_f1", "art": "add", "b": -1.0}),
        json!({"id": "mr_d", "art": "mul"}),
        json!({"id": "mr_in", "art": "add"}),
    ]);
    g["kanten"].as_array_mut().unwrap().extend(vib_kanten());
    g["kanten"].as_array_mut().unwrap().extend([
        json!({"von": "mr_vib.aus", "nach": "mr_f.cent"}),
        json!({"von": "mr_f.aus", "nach": "mr_f1.a"}),
        json!({"von": "mr_f1.aus", "nach": "mr_d.a"}),
        json!({"von": "note.hz", "nach": "mr_d.b"}),
        json!({"von": "mr_d.aus", "nach": "mr_w.e2"}),
        json!({"von": "note.hz", "nach": "mr_in.a"}),
        json!({"von": "mr_w.aus", "nach": "mr_in.b"}),
    ]);
    // the saw's own edge from `note.hz` now reads the join
    for e in g["kanten"].as_array_mut().unwrap() {
        if e["nach"] == "saw.hz" { e["von"] = json!("mr_in.aus"); }
    }
    g.to_string()
}

/// the toy without the block: `cent` true = pitch through `osc_hz` (cent 3.0), false = `note.hz` straight into the saw
fn spielzeug(cent: bool) -> Value {
    let mut knoten = vec![
        json!({"id": "note", "art": "note"}),
        json!({"id": "saw", "art": "saege"}),
        json!({"id": "gain", "art": "mul", "b": 0.3}),
        json!({"id": "vca", "art": "mul"}),
        json!({"id": "out", "art": "ausgang"}),
    ];
    let mut kanten = vec![
        json!({"von": "saw.aus", "nach": "gain.a"}),
        json!({"von": "gain.aus", "nach": "vca.a"}),
        json!({"von": "note.gate", "nach": "vca.b"}),
        json!({"von": "vca.aus", "nach": "out.x"}),
    ];
    if cent {
        knoten.push(json!({"id": "osc_hz", "art": "transponiere", "cent": 3.0}));
        kanten.push(json!({"von": "note.hz", "nach": "osc_hz.hz"}));
        kanten.push(json!({"von": "osc_hz.aus", "nach": "saw.hz"}));
    } else {
        kanten.push(json!({"von": "note.hz", "nach": "saw.hz"}));
    }
    json!({"format": "baukasten/2", "name": "spielzeug", "stimmen": 3, "knoten": knoten, "kanten": kanten})
}

fn vib_knoten() -> Vec<Value> {
    vec![
        json!({"id": "mr_sel", "art": "mul", "b": 1000.0}),
        json!({"id": "mr_null", "art": "konst", "wert": 0.0}),
        json!({"id": "mr_lfo", "art": "lfo", "form": 0, "rate": RATE}),
        json!({"id": "mr_tief", "art": "mul", "b": TIEFE}),
        json!({"id": "mr_vib", "art": "mul"}),
        json!({"id": "mr_w", "art": "wahl", "n": 2, "blende": 0}),
    ]
}

fn vib_kanten() -> Vec<Value> {
    vec![
        json!({"von": "note.mod", "nach": "mr_sel.a"}),
        json!({"von": "note.mod", "nach": "mr_tief.a"}),
        json!({"von": "mr_lfo.aus", "nach": "mr_vib.a"}),
        json!({"von": "mr_tief.aus", "nach": "mr_vib.b"}),
        json!({"von": "mr_null.aus", "nach": "mr_w.e1"}),
        json!({"von": "mr_sel.aus", "nach": "mr_w.wahl"}),
    ]
}

/// (name, json) of every graph under test
fn alle() -> Vec<(String, String)> {
    let mut v: Vec<(String, String)> = graphen().into_iter().filter(|(_, j)| j.contains("\"mr_w\"")).collect();
    v.push(("toy-cent".into(), spielzeug_cent()));
    v.push(("toy-hz".into(), spielzeug_hz()));
    v
}

// ------------------------------------------------------------------------------------------------ graph surgery

fn ist_mr(port: &str) -> bool { port.starts_with("mr_") }

fn hz_modus(g: &Value) -> bool { g["knoten"].as_array().unwrap().iter().any(|k| k["id"] == "mr_f") }

/// The graph as it was before the block: no `mr_*` node, no edge touching one; each consumer of `mr_in.aus` reads again what fed
/// `mr_in.a` (an edge, with its `verzoegerung` marker, or the port value).
fn ohne_rad(json: &str) -> String {
    let mut g: Value = serde_json::from_str(json).unwrap();
    let kanten = g["kanten"].as_array().unwrap().clone();
    let a_kante = kanten.iter().find(|e| e["nach"] == "mr_in.a").cloned();
    let a_wert = g["knoten"].as_array().unwrap().iter().find(|k| k["id"] == "mr_in").and_then(|k| k.get("a").cloned());
    let mut neu_kanten = Vec::new();
    let mut werte: Vec<(String, String, Value)> = Vec::new();
    for e in &kanten {
        let (von, nach) = (e["von"].as_str().unwrap(), e["nach"].as_str().unwrap());
        if von == "mr_in.aus" && !ist_mr(nach) {
            if let Some(a) = &a_kante {
                let mut z = e.clone();
                z["von"] = a["von"].clone();
                if let Some(m) = a.get("verzoegerung") { z["verzoegerung"] = m.clone(); }
                neu_kanten.push(z);
            } else {
                let (kn, port) = nach.split_once('.').unwrap();
                werte.push((kn.into(), port.into(), a_wert.clone().expect("mr_in has neither an edge nor a value on a")));
            }
        } else if !ist_mr(von) && !ist_mr(nach) {
            neu_kanten.push(e.clone());
        }
    }
    g["kanten"] = Value::Array(neu_kanten);
    let knoten: Vec<Value> = g["knoten"].as_array().unwrap().iter().filter(|k| !ist_mr(k["id"].as_str().unwrap())).cloned().collect();
    g["knoten"] = Value::Array(knoten);
    for (kn, port, w) in werte {
        let k = g["knoten"].as_array_mut().unwrap().iter_mut().find(|k| k["id"] == kn.as_str()).unwrap();
        k[port] = w;
    }
    g.to_string()
}

/// The tapped copy: `ausgang.l` <- `mr_vib.aus x note.gate`, `ausgang.r` <- `mr_in.aus x note.gate`, every other edge into the
/// output removed (the gate keeps idle voice lanes at 0, the output sums all lanes).
fn abgegriffen(json: &str) -> String {
    let mut g: Value = serde_json::from_str(json).unwrap();
    let ausg: Vec<String> = g["knoten"].as_array().unwrap().iter().filter(|k| k["art"] == "ausgang").map(|k| k["id"].as_str().unwrap().to_string()).collect();
    assert_eq!(ausg.len(), 1, "one output node expected");
    let a = &ausg[0];
    let kanten: Vec<Value> = g["kanten"].as_array().unwrap().iter()
        .filter(|e| e["nach"].as_str().unwrap().split('.').next().unwrap() != a).cloned().collect();
    g["kanten"] = Value::Array(kanten);
    g["knoten"].as_array_mut().unwrap().extend([json!({"id": "tap_l", "art": "mul"}), json!({"id": "tap_r", "art": "mul"})]);
    g["kanten"].as_array_mut().unwrap().extend([
        json!({"von": "mr_vib.aus", "nach": "tap_l.a"}), json!({"von": "note.gate", "nach": "tap_l.b"}),
        json!({"von": "mr_in.aus", "nach": "tap_r.a"}), json!({"von": "note.gate", "nach": "tap_r.b"}),
        json!({"von": "tap_l.aus", "nach": format!("{a}.l")}), json!({"von": "tap_r.aus", "nach": format!("{a}.r")}),
    ]);
    g.to_string()
}

// ------------------------------------------------------------------------------------------------ playing

enum Skript {
    /// note 60 held 0.6 s (on graphs with more than one voice also 64 and 67 from 0.2 s), note-offs, 0.3 s release, all-off, 0.1 s
    Voll,
    /// note 60 held for `sek` seconds, nothing else
    Eine(f32),
}

fn sekunden(p: &mut Programm, s: f32, aus: &mut Vec<f32>) {
    for _ in 0..(s * SR) as usize {
        let (l, r) = p.sample_stereo();
        aus.push(l);
        aus.push(r);
    }
}

fn programm(json: &str, rad: f32) -> Programm {
    let mut p = lade(json).unwrap_or_else(|e| panic!("graph refused: {e}"));
    p.setze_takt(0.0, 2.0 / SR as f64);
    p.setze_mod(rad);
    p
}

/// the interleaved stereo output of the script with the wheel at `rad` from the first sample on
fn spiele(json: &str, rad: f32, skript: Skript) -> Vec<f32> {
    let mut p = programm(json, rad);
    let stimmen = serde_json::from_str::<Value>(json).unwrap()["stimmen"].as_u64().unwrap();
    let mut aus = Vec::new();
    match skript {
        Skript::Voll => {
            p.note_an(60, 1.0);
            sekunden(&mut p, 0.2, &mut aus);
            if stimmen > 1 {
                p.note_an(64, 0.8);
                p.note_an(67, 0.6);
            }
            sekunden(&mut p, 0.4, &mut aus);
            for n in [60, 64, 67] { p.note_aus(n); }
            sekunden(&mut p, 0.3, &mut aus);
            p.alle_aus();
            sekunden(&mut p, 0.1, &mut aus);
        }
        Skript::Eine(s) => {
            p.note_an(60, 1.0);
            sekunden(&mut p, s, &mut aus);
        }
    }
    aus
}

fn gleich(a: &[f32], b: &[f32]) -> bool { a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits()) }

// ------------------------------------------------------------------------------------------------ the tests

#[test]
fn die_graphen_sind_da() {
    let namen: Vec<String> = alle().into_iter().map(|(n, _)| n).collect();
    assert!(namen.iter().any(|n| n == "toy-cent") && namen.iter().any(|n| n == "toy-hz"));
    println!("MESS graphs with a wheel block: {namen:?}");
}

/// Mutation: let `mr_w` select the vibrato at rest (`mr_sel` 1 instead of 0), or add the term anywhere but last.
#[test]
fn ruhe_ist_bitgleich() {
    for (name, json) in alle() {
        let mit = spiele(&json, 0.0, Skript::Voll);
        let ohne = spiele(&ohne_rad(&json), 0.0, Skript::Voll);
        assert!(mit.iter().any(|x| x.abs() > 0.01), "{name}: the graph is silent, the comparison proves nothing");
        assert!(gleich(&mit, &ohne), "{name}: wheel 0 is not bit-identical to the graph without the block");
    }
}

/// Mutation: a second reader of `mr_lfo` (the skip count drops) or of `mr_vib`: the branch is no longer exclusive.
#[test]
fn ruhe_ueberspringt_den_zweig() {
    for (name, json) in alle() {
        let mut p = programm(&json, 0.0);
        p.note_an(60, 1.0);
        for _ in 0..4800 { p.sample_stereo(); }
        assert!(p.uebersprungen() > 0, "{name}: nothing is skipped while the wheel rests");
    }
}

#[test]
fn ein_zweiter_leser_haelt_den_lfo_wach() {
    let zaehle = |json: &str| {
        let mut p = programm(json, 0.0);
        p.note_an(60, 1.0);
        for _ in 0..4800 { p.sample_stereo(); }
        p.uebersprungen()
    };
    let gut = spielzeug_cent();
    let mut g: Value = serde_json::from_str(&gut).unwrap();
    g["knoten"].as_array_mut().unwrap().extend([json!({"id": "spion", "art": "mul", "b": 0.0}), json!({"id": "summe", "art": "add"})]);
    let kanten = g["kanten"].as_array_mut().unwrap();
    kanten.retain(|e| !(e["von"] == "vca.aus" && e["nach"] == "out.x"));
    kanten.extend([
        json!({"von": "mr_lfo.aus", "nach": "spion.a"}),
        json!({"von": "vca.aus", "nach": "summe.a"}), json!({"von": "spion.aus", "nach": "summe.b"}), json!({"von": "summe.aus", "nach": "out.x"}),
    ]);
    assert!(zaehle(&g.to_string()) < zaehle(&gut), "a second reader of mr_lfo must lower the skip count");
}

/// Mutation: depth 70 or 17.5, rate 11 or 2.75, a linear vibrato that does not reach the wheel (`mr_tief` fed by a constant).
#[test]
fn volles_rad_schwingt() {
    for (name, json) in alle() {
        let ab = abgegriffen(&json);
        let voll = spiele(&ab, 1.0, Skript::Eine(1.0));
        let ruhe = spiele(&ab, 0.0, Skript::Eine(1.0));
        let von = (0.1 * SR) as usize;
        let l: Vec<f32> = voll.chunks(2).skip(von).map(|c| c[0]).collect();
        let r: Vec<f32> = voll.chunks(2).skip(von).map(|c| c[1]).collect();
        let r0: Vec<f32> = ruhe.chunks(2).skip(von).map(|c| c[1]).collect();
        let (max, min) = (l.iter().cloned().fold(f32::MIN, f32::max), l.iter().cloned().fold(f32::MAX, f32::min));
        assert!((max - TIEFE as f32).abs() < 0.1, "{name}: peak {max} cent, not 35");
        assert!((min + TIEFE as f32).abs() < 0.1, "{name}: trough {min} cent, not -35");
        // 5.5 Hz over the whole second (not only the last 0.9 s): 10 zero crossings, plan band 11 +- 1
        let kreuzungen = voll.chunks(2).map(|c| c[0]).collect::<Vec<_>>().windows(2).filter(|w| (w[0] < 0.0) != (w[1] < 0.0)).count();
        assert!((10..=12).contains(&kreuzungen), "{name}: {kreuzungen} zero crossings in 1 s, 11 +- 1 expected (5.5 Hz)");
        if !hz_modus(&serde_json::from_str(&json).unwrap()) {
            // cent mode: the pitch input carries the old cents plus the vibrato
            let worst = r.iter().zip(&r0).zip(&l).map(|((r, r0), l)| (r - l - r0).abs()).fold(0.0f32, f32::max);
            assert!(worst < 1e-3, "{name}: r - l differs from the wheel-0 value by {worst}");
        } else {
            let (lo, hi) = (2f32.powf(-35.0 / 1200.0), 2f32.powf(35.0 / 1200.0));
            let (mut kleinst, mut groesst) = (f32::MAX, f32::MIN);
            for (a, b) in r.iter().zip(&r0) {
                if b.abs() < 1.0 { continue; }
                let q = a / b;
                assert!(q >= lo - 1e-4 && q <= hi + 1e-4, "{name}: pitch ratio {q} outside the +-35 cent band");
                kleinst = kleinst.min(q);
                groesst = groesst.max(q);
            }
            assert!((kleinst - lo).abs() < 1e-3 && (groesst - hi).abs() < 1e-3, "{name}: the band is not reached ({kleinst}, {groesst})");
        }
    }
}

/// Mutation: the block is wired to nothing (the consumer keeps reading the old signal).
#[test]
fn rad_aendert_den_klang() {
    for (name, json) in alle() {
        let ruhe = spiele(&json, 0.0, Skript::Voll);
        let voll = spiele(&json, 1.0, Skript::Voll);
        assert!(!gleich(&ruhe, &voll), "{name}: the wheel changes nothing");
    }
}
