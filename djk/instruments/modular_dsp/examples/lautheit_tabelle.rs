//! Loudness table of the factory roster (spec docs/superpowers/specs/2026-12-04-instrument-loudness.md):
//! `cargo run --release -p baukasten_dsp --example lautheit_tabelle -- [--presets] [--trim GRAPH...] [--json FILE] [GRAPH...]`
//! Every roster graph (or only the named ones) plays the reference phrase and the chord bound through `baukasten_dsp::lautheit`;
//! one markdown row per graph: `graph | family | LUFS | dev | chord peak | trim dB | reason`. `dev` is LUFS minus the target of
//! `lautheit.json`; `trim dB` is the gain that brings the graph to the target, lowered where the chord bound needs it (reason `akkord`).
//! `--presets` adds one row per factory preset (`graph/preset`). `--trim GRAPH...` prints `TRIM graph factor` lines (the linear
//! factor of the fixed output trim) for the named graphs instead of the table. `--json FILE` writes the rows as JSON.
//! A `vcsl-*` graph without its real pack in `BK_PROBEN` is rendered against a generated stand-in: its row says `standin` in the
//! reason column (`TRIM` lines end in ` standin`); never copy such a factor to the real pack.
//! A graph whose sample files cannot be found prints `OHNE_PROBEN name`. Sample files are generated (`proben`), or come from `BK_PROBEN`.
use baukasten_dsp::lautheit::*;
use serde_json::json;

fn main() {
    let mut a: Vec<String> = std::env::args().skip(1).collect();
    let (mut presets_an, mut trim_an, mut json_pfad) = (false, false, None);
    let mut namen: Vec<String> = vec![];
    while !a.is_empty() {
        match a.remove(0).as_str() {
            "--presets" => presets_an = true,
            "--trim" => trim_an = true,
            "--json" => json_pfad = Some(a.remove(0)),
            n => namen.push(n.to_string()),
        }
    }
    let d = daten();
    let r = regel(&d);
    let wurzel = proben_wurzel();
    let alle = roster();
    for n in &namen {
        if !alle.iter().any(|e| &e.id == n) { eprintln!("unknown graph {n}"); std::process::exit(2); }
    }
    let aus = d["aus"].as_object().cloned().unwrap_or_default();
    if !trim_an {
        println!("| graph | family | LUFS | dev | chord peak | trim dB | reason |\n|---|---|---|---|---|---|---|");
    }
    let mut zeilen = vec![];
    for e in alle.iter().filter(|e| namen.is_empty() || namen.contains(&e.id)) {
        if namen.is_empty() && aus.contains_key(&e.id) {
            if !trim_an { println!("| {} | {} | - | - | - | - | aus: {} |", e.id, e.familie, aus[&e.id].as_str().unwrap_or("")); }
            continue;
        }
        let mut faelle: Vec<(String, Option<Preset>)> = vec![(e.id.clone(), None)];
        if presets_an { faelle.extend(presets(&e.id).into_iter().map(|p| (format!("{}/{}", e.id, p.name), Some(p)))); }
        for (key, p) in faelle {
            match messen(e, p.as_ref(), &wurzel) {
                Ok(m) => {
                    let (f, akkord) = trim(m.lufs, m.akkord_db, &r);
                    let db = 20.0 * f.log10();
                    let si = standin(&e.id);
                    if trim_an {
                        println!("TRIM {key} {f:.5}{}{}", if akkord { " akkord" } else { "" }, if si { " standin" } else { "" });
                    } else {
                        println!("| {key} | {} | {:.1} | {:+.1} | {:.1} | {:+.1} | {} |", e.familie, m.lufs, m.lufs - r.ziel_lufs, m.akkord_db, db,
                            match (akkord, si) { (true, true) => "akkord, standin", (true, false) => "akkord", (false, true) => "standin", _ => "" });
                    }
                    zeilen.push(json!({"graph": key, "familie": e.familie, "lufs": m.lufs, "dev": m.lufs - r.ziel_lufs,
                        "akkord_dbfs": m.akkord_db, "trim_db": db, "trim_faktor": f, "grund": if akkord { "akkord" } else { "" }, "standin": si}));
                }
                Err(x) => {
                    println!("OHNE_PROBEN {key} ({x})");
                    zeilen.push(json!({"graph": key, "familie": e.familie, "ohne_proben": x}));
                }
            }
        }
    }
    if let Some(p) = json_pfad {
        std::fs::write(&p, serde_json::to_string_pretty(&zeilen).unwrap()).unwrap_or_else(|x| panic!("{p}: {x}"));
    }
    proben_wurzel_loeschen();
}
