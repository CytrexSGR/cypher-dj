//! How the factory instruments answer to velocity, and where they sit against the loudness rule:
//! `cargo run --release -p baukasten_dsp --example velocity_table -- [--presets] [--json FILE] [--dump DIR] [GRAPH...]`
//! Every instrument (or only the named ones) plays the reference phrase of the rule at velocity 30, 40, 64, 100 and 127 as a
//! freshly placed graph plays it (its `anfang` map applied). One markdown row per graph: loudness in LUFS, the spectral
//! centroid (the "tone", in Hz), the deviation of velocity 100 from the target, and the highest peak at velocity 127 without
//! and with the `anfang` map. `--presets` adds a row per factory preset (with the values the preset stores). `--dump DIR`
//! writes the velocity 100 phrase of every row as raw f32 stereo, so that two states of the graphs can be compared.
use baukasten_dsp::lautheit::*;
use baukasten_dsp::{uebersetze_mit_wurzel, Programm};
use realfft::RealFftPlanner;
use serde_json::{json, Value};
use std::path::Path;

const VELOCITIES: [u8; 5] = [30, 40, 64, 100, 127];

/// power weighted mean frequency of the mono sum, in Hz (0 for silence)
fn centroid(l: &[f32], r: &[f32]) -> f64 {
    let n = l.len();
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(n);
    let mut x = fft.make_input_vec();
    for (i, v) in x.iter_mut().enumerate() {
        *v = 0.5 * (l[i] + r[i]);
    }
    let mut s = fft.make_output_vec();
    fft.process(&mut x, &mut s).expect("frame length");
    let (mut sum, mut weight) = (0.0f64, 0.0f64);
    for (k, v) in s.iter().enumerate() {
        let p = v.norm_sqr() as f64;
        sum += p * (k as f64 * SR as f64 / n as f64);
        weight += p;
    }
    if weight > 1e-9 { sum / weight } else { 0.0 }
}

/// the graph with a preset on top, or (without one) as a fresh placement sets it when `fresh`
fn program(e: &Eintrag, preset: Option<&Preset>, root: &Path, fresh: bool) -> Result<Programm, String> {
    let json = std::fs::read_to_string(&e.pfad).map_err(|x| format!("{}: {x}", e.pfad.display()))?;
    let mut p = uebersetze_mit_wurzel(&json, SR, Some(root)).map_err(|x| x.to_string())?;
    if let Some(pr) = preset {
        for (nr, w) in &pr.regler { p.setze_regler(*nr, *w); }
        if let Some(st) = &pr.stifte {
            if p.stifte_grund(false, true) {
                for s in st { p.stift_sofort(s[0] as usize, s[1] as usize, s[2] as usize, s[3]); }
            }
        }
    } else if fresh {
        let g: Value = serde_json::from_str(&json).map_err(|x| x.to_string())?;
        for (nr, name) in g["regler_namen"].as_object().into_iter().flatten() {
            if let Some(w) = name.as_str().and_then(|n| g["anfang"][n].as_f64()) {
                p.setze_regler(nr.parse().map_err(|x| format!("knob {nr}: {x}"))?, w as f32);
            }
        }
    }
    Ok(p)
}

/// the highest sample peak at velocity 127: the drum pattern, or the eight note chord and a single note
fn peak127(e: &Eintrag, preset: Option<&Preset>, root: &Path, fresh: bool) -> Result<f64, String> {
    let neu = || program(e, preset, root, fresh);
    Ok(match &e.trommel {
        Some(notes) => drums_spitze_db(&mut neu()?, notes),
        None => {
            let single = held_peak_db(&mut neu()?, true, 0, 1.0);
            if e.einstimmig { single } else { single.max(akkord_spitze_db(&mut neu()?, false)) }
        }
    })
}

fn main() {
    let mut a: Vec<String> = std::env::args().skip(1).collect();
    let (mut with_presets, mut json_file, mut dump) = (false, None, None);
    let mut names: Vec<String> = vec![];
    while !a.is_empty() {
        match a.remove(0).as_str() {
            "--presets" => with_presets = true,
            "--json" => json_file = Some(a.remove(0)),
            "--dump" => dump = Some(a.remove(0)),
            n => names.push(n.to_string()),
        }
    }
    let rule = regel(&daten());
    let root = proben_wurzel();
    let all = instruments();
    for n in &names {
        if !all.iter().any(|e| &e.id == n) { eprintln!("unknown graph {n}"); std::process::exit(2); }
    }
    if let Some(d) = &dump { std::fs::create_dir_all(d).expect("dump folder"); }
    println!("| graph | family | LUFS 30 | LUFS 40 | LUFS 64 | LUFS 100 | LUFS 127 | tone 30 | tone 40 | tone 64 | tone 100 | tone 127 | dev 100 | peak 127 before | peak 127 |");
    println!("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    let mut rows = vec![];
    for e in all.iter().filter(|e| names.is_empty() || names.contains(&e.id)) {
        let mut cases: Vec<(String, Option<Preset>)> = vec![(e.id.clone(), None)];
        if with_presets { cases.extend(presets(&e.id).into_iter().map(|p| (format!("{}/{}", e.id, p.name), Some(p)))); }
        for (key, preset) in cases {
            let (mut lufs, mut tone) = (vec![], vec![]);
            let mut failed = None;
            for v in VELOCITIES {
                match program(e, preset.as_ref(), &root, true) {
                    Ok(mut p) => {
                        let (l, r) = phrase_signal(&mut p, e.trommel.as_deref(), v);
                        lufs.push(lufs_fenster(&l, &r, 0, l.len()));
                        tone.push(centroid(&l, &r));
                        if v == 100 {
                            if let Some(d) = &dump {
                                let bytes: Vec<u8> = l.iter().zip(&r).flat_map(|(a, b)| [a.to_le_bytes(), b.to_le_bytes()]).flatten().collect();
                                std::fs::write(Path::new(d).join(format!("{}.f32", key.replace('/', "~"))), bytes).expect("dump");
                            }
                        }
                    }
                    Err(x) => { failed = Some(x); break; }
                }
            }
            if let Some(x) = failed {
                println!("| {key} | {} | not rendered: {x} |", e.familie);
                continue;
            }
            let before = peak127(e, preset.as_ref(), &root, false).unwrap_or(f64::NAN);
            let now = peak127(e, preset.as_ref(), &root, true).unwrap_or(f64::NAN);
            let dev = lufs[3] - rule.ziel_lufs;
            println!("| {key} | {} | {} | {} | {dev:+.1} | {before:.1} | {now:.1} |", e.familie,
                lufs.iter().map(|v| format!("{v:.1}")).collect::<Vec<_>>().join(" | "),
                tone.iter().map(|v| format!("{v:.0}")).collect::<Vec<_>>().join(" | "));
            rows.push(json!({"graph": key, "familie": e.familie, "lufs": lufs, "tone": tone, "dev": dev, "peak_before": before, "peak": now}));
        }
    }
    if let Some(f) = json_file {
        std::fs::write(&f, serde_json::to_string_pretty(&rows).unwrap()).unwrap_or_else(|x| panic!("{f}: {x}"));
    }
    proben_wurzel_loeschen();
}
