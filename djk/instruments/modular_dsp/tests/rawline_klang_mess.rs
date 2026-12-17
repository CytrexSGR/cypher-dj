//! RAWLINE sound measurement bench (offline). Not a gate: the test `klang_messen` does nothing unless the environment variable
//! `KLANG_FAELLE` names a JSON file of cases. It renders each case to a 48 kHz stereo 32-bit float WAV (+ a `metriken.json`) in the directory
//! `aus` of that file, so that `messung_klang.py` can analyse the same raw files again and again.
//!
//! case = {"name", "art", "graph"?, "preset"?, "regler": {"<knob>": 0..1, ...}, "rb"?: {...}}
//!   art "linie":  the 16-step line of `rawline_acid_mid_zeile9.rs` (A, four accents, two slides), 4 rounds, 125 BPM, gate 1/2 step
//!   art "rausch": white noise (0.01) through the filter+VCA+bands of the voice (the oscillator becomes the host input), held note, no envelope
//!                 movement: the transfer function of the voice, read from the PSD
//!   art "rb":     the same line through `rb_dsp::Stimme` (RB-338), params in "rb": {cutoff, reso, envmod, decay, accent, square, vol}
//!   art "rb_rausch": white noise through `rb_dsp::Ladder` at "rb".cutoff / "rb".reso
mod pruefstand_common;
use baukasten_dsp::lautheit::{lufs_fenster, spitze_db};
use baukasten_dsp::{uebersetze, Programm};
use rb_dsp::{Ladder, StimmParams, Stimme};
use serde_json::{json, Value};

const SR: f32 = 48_000.0;

fn lcg(z: &mut u32) -> f32 {
    *z = z.wrapping_mul(1664525).wrapping_add(1013904223);
    (*z >> 8) as f32 / (1u32 << 24) as f32 * 2.0 - 1.0
}

fn wav(pfad: &str, l: &[f32], r: &[f32]) {
    let n = l.len();
    let mut b = Vec::with_capacity(44 + n * 8);
    b.extend_from_slice(b"RIFF");
    b.extend_from_slice(&((36 + n * 8) as u32).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt ");
    b.extend_from_slice(&16u32.to_le_bytes());
    b.extend_from_slice(&3u16.to_le_bytes());
    b.extend_from_slice(&2u16.to_le_bytes());
    b.extend_from_slice(&(SR as u32).to_le_bytes());
    b.extend_from_slice(&(SR as u32 * 8).to_le_bytes());
    b.extend_from_slice(&8u16.to_le_bytes());
    b.extend_from_slice(&32u16.to_le_bytes());
    b.extend_from_slice(b"data");
    b.extend_from_slice(&((n * 8) as u32).to_le_bytes());
    for i in 0..n {
        b.extend_from_slice(&l[i].to_le_bytes());
        b.extend_from_slice(&r[i].to_le_bytes());
    }
    std::fs::write(pfad, b).unwrap();
}

fn lade(g: &Value) -> Programm {
    let mut p = uebersetze(&g.to_string(), SR).expect("graph translates");
    p.setze_takt(0.0, 125.0 / 60.0 / SR as f64);
    p
}

fn mit_eingang(mut g: Value) -> Value {
    let kanten = g["kanten"].as_array_mut().unwrap();
    kanten.retain(|e| !e["nach"].as_str().unwrap().starts_with("oa_s."));
    for e in kanten.iter_mut() {
        if e["von"] == "oa_s.aus" {
            e["von"] = json!("oa_s.l");
        }
    }
    for k in g["knoten"].as_array_mut().unwrap() {
        if k["id"] == "oa_s" {
            *k = json!({"id": "oa_s", "art": "eingang"});
        }
    }
    g
}

const NOTEN: [u8; 16] = [45, 45, 57, 45, 48, 45, 52, 45, 45, 57, 45, 48, 45, 50, 52, 45];
const AKZ: [usize; 4] = [3, 7, 10, 14];
const SLD: [usize; 2] = [5, 12];

fn setze_preset(p: &mut Programm, pfad: &str) {
    let d: Value = serde_json::from_str(&std::fs::read_to_string(pfad).unwrap()).unwrap();
    for (k, v) in d["werte"].as_object().unwrap() {
        p.setze_regler(k.trim_start_matches("knob").parse().unwrap(), v.as_f64().unwrap() as f32);
    }
}

fn linie_rawline(p: &mut Programm, runden: usize) -> (Vec<f32>, Vec<f32>) {
    let schritt = (60.0 / 125.0 / 4.0 * SR as f64).round() as usize;
    let (mut yl, mut yr) = (vec![], vec![]);
    for _ in 0..runden {
        for (i, &n) in NOTEN.iter().enumerate() {
            p.setze_regler(25, AKZ.contains(&i) as u8 as f32);
            p.setze_regler(26, SLD.contains(&i) as u8 as f32);
            p.note_an(n, 0.8);
            for s in 0..schritt {
                if s == schritt / 2 && !(i + 1 < NOTEN.len() && SLD.contains(&(i + 1))) {
                    p.note_aus(n);
                }
                let (l, r) = p.sample_stereo();
                yl.push(l);
                yr.push(r);
            }
        }
    }
    for _ in 0..(SR as usize / 4) {
        let (l, r) = p.sample_stereo();
        yl.push(l);
        yr.push(r);
    }
    (yl, yr)
}

fn linie_rb(rb: &Value, runden: usize) -> Vec<f32> {
    let f = |k: &str, d: f64| rb.get(k).and_then(|v| v.as_f64()).unwrap_or(d) as f32;
    let pr = StimmParams { rechteck: f("square", 0.0) > 0.5, cutoff: f("cutoff", 800.0), resonanz: f("reso", 0.3), env_mod: f("envmod", 0.4),
                           decay_s: f("decay", 0.6), accent: f("accent", 0.6), tune: f("tune", 0.0) };
    let vol = f("vol", 1.0);
    let mut st = Stimme::default();
    let schritt = (60.0 / 125.0 / 4.0 * SR as f64).round() as usize;
    let mut y = vec![];
    for _ in 0..runden {
        for (i, &n) in NOTEN.iter().enumerate() {
            let vel = if AKZ.contains(&i) { 1.0 } else { 0.8 };
            st.an(n, vel, SLD.contains(&i));
            for s in 0..schritt {
                if s == schritt / 2 && !(i + 1 < NOTEN.len() && SLD.contains(&(i + 1))) {
                    st.aus();
                }
                y.push(st.prozess(&pr, SR) * vol);
            }
        }
    }
    for _ in 0..(SR as usize / 4) {
        y.push(st.prozess(&pr, SR) * vol);
    }
    y
}

#[test]
fn klang_messen() {
    let Ok(datei) = std::env::var("KLANG_FAELLE") else { return };
    let cfg: Value = serde_json::from_str(&std::fs::read_to_string(&datei).unwrap()).unwrap();
    let aus = cfg["aus"].as_str().unwrap().to_string();
    std::fs::create_dir_all(&aus).unwrap();
    let std_graph = concat!(env!("CARGO_MANIFEST_DIR"), "/demos/rawline-stimme.json");
    let mut metriken = serde_json::Map::new();
    for f in cfg["faelle"].as_array().unwrap() {
        let name = f["name"].as_str().unwrap();
        let art = f["art"].as_str().unwrap();
        let (yl, yr): (Vec<f32>, Vec<f32>) = match art {
            "linie" | "rausch" | "ton" => {
                let gpfad = f.get("graph").and_then(|v| v.as_str()).unwrap_or(std_graph);
                let mut g: Value = serde_json::from_str(&std::fs::read_to_string(gpfad).unwrap()).unwrap();
                if art == "rausch" {
                    g = mit_eingang(g);
                }
                let mut p = lade(&g);
                if let Some(pp) = f.get("preset").and_then(|v| v.as_str()) {
                    setze_preset(&mut p, pp);
                }
                for (k, v) in f["regler"].as_object().into_iter().flatten() {
                    p.setze_regler(k.parse().unwrap(), v.as_f64().unwrap() as f32);
                }
                if art == "linie" {
                    linie_rawline(&mut p, 4)
                } else if art == "ton" {
                    // a held A (110 Hz), no accent, 3 s: the steady spectrum
                    p.setze_regler(36, 1.0);
                    p.note_an(45, 0.8);
                    let (mut yl, mut yr) = (vec![], vec![]);
                    for _ in 0..(3.0 * SR) as usize {
                        let (l, r) = p.sample_stereo();
                        yl.push(l);
                        yr.push(r);
                    }
                    (yl, yr)
                } else {
                    p.setze_regler(36, 1.0);
                    p.note_an(45, 0.8);
                    let (mut yl, mut yr, mut z) = (vec![], vec![], 777u32);
                    for _ in 0..(4.0 * SR) as usize {
                        let x = 0.01 * lcg(&mut z);
                        p.setze_eingang(x, x);
                        let (l, r) = p.sample_stereo();
                        yl.push(l);
                        yr.push(r);
                    }
                    (yl, yr)
                }
            }
            "rb" => {
                let y = linie_rb(&f["rb"], 4);
                (y.clone(), y)
            }
            "rb_rausch" => {
                let rb = &f["rb"];
                let (c, r) = (rb["cutoff"].as_f64().unwrap() as f32, rb["reso"].as_f64().unwrap() as f32);
                let (mut l, mut z) = (Ladder::default(), 777u32);
                let y: Vec<f32> = (0..(4.0 * SR) as usize).map(|_| l.prozess(0.01 * lcg(&mut z), c, r, SR)).collect();
                (y.clone(), y)
            }
            _ => panic!("art {art}"),
        };
        wav(&format!("{aus}/{name}.wav"), &yl, &yr);
        let lufs = lufs_fenster(&yl, &yr, 0, yl.len());
        let spitze = spitze_db(&yl, &yr);
        println!("KLANG {name}: {lufs:.2} LUFS, peak {spitze:.2} dBFS");
        metriken.insert(name.to_string(), json!({"lufs": lufs, "spitze_db": spitze, "art": art}));
    }
    std::fs::write(format!("{aus}/metriken_rust.json"), serde_json::to_string_pretty(&Value::Object(metriken)).unwrap()).unwrap();
}
