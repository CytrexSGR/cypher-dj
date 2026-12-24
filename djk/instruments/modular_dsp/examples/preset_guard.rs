//! Protects presets against silent changes of their sound (`djk/ui/presets/protected/`, `djk/ui/presets/DECISIONS.md`).
//! In `djk/instruments`: `cargo run --release -p baukasten_dsp --example preset_guard -- <command>`
//!
//!   add <id>...              protect presets as they sound now (`werk:baukasten/<slug>`, `werk:rb338/<slug>`)
//!   accept <id>...           take the current file and sound of protected presets as the new reference
//!   check                    what the test checks
//!   table [--graphs DIR] <folder>   print one sound print per preset file under the folder (user presets too); `--graphs` reads
//!                            the graphs of an installed studio instead of the repository's
//!   compare <table> <table>  the presets whose sound differs between two tables
use baukasten_dsp::lautheit::proben_wurzel_loeschen;
use baukasten_dsp::preset_guard::*;
use std::path::Path;
use std::process::ExitCode;

fn change(roots: &Roots, ids: &[String], accept: bool) -> Result<(), String> {
    let list = read_list(&roots.list)?;
    for id in ids {
        match (list.iter().any(|e| &e.id == id), accept) {
            (true, false) => return Err(format!("{id} is protected already (use accept)")),
            (false, true) => return Err(format!("{id} is not protected (use add)")),
            _ => {}
        }
    }
    let (mut entries, mut refused) = (vec![], vec![]);
    for (id, result) in ids.iter().zip(record_all(roots, ids)) {
        match result {
            Ok(entry) => entries.push(entry),
            Err(e) => refused.push(format!("{id} cannot be protected:\n  {}", e.replace('\n', "\n  "))),
        }
    }
    // all or nothing: one refused id and nothing is written
    if !refused.is_empty() { return Err(refused.join("\n")); }
    write_list(&roots.list, &entries)?;
    ids.iter().for_each(|id| println!("{} {id}", if accept { "accepted" } else { "protected" }));
    Ok(())
}

fn run(args: &[String]) -> Result<(), String> {
    let roots = Roots::repo();
    let read = |p: &str| read_table(&std::fs::read_to_string(p).map_err(|e| format!("{p}: {e}"))?);
    match args {
        [c, ids @ ..] if c == "add" && !ids.is_empty() => change(&roots, ids, false),
        [c, ids @ ..] if c == "accept" && !ids.is_empty() => change(&roots, ids, true),
        [c] if c == "check" => {
            let list = read_list(&roots.list)?;
            let bad = check_all(&roots, &list);
            if !bad.is_empty() { return Err(report(&bad)); }
            println!("{} protected preset(s), all as recorded", list.len());
            Ok(())
        }
        [c, flag, dir, folder] if c == "table" && flag == "--graphs" => {
            table(&roots, Path::new(folder), Some(Path::new(dir))).iter().for_each(|r| println!("{}", r.line()));
            Ok(())
        }
        [c, folder] if c == "table" => {
            table(&roots, Path::new(folder), None).iter().for_each(|r| println!("{}", r.line()));
            Ok(())
        }
        [c, a, b] if c == "compare" => {
            let differ = compare_tables(&read(a)?, &read(b)?);
            differ.iter().for_each(|d| println!("{d}"));
            println!("{} preset(s) differ", differ.len());
            Ok(())
        }
        _ => Err("usage: preset_guard add <id>... | accept <id>... | check | table [--graphs DIR] <folder> | compare <table> <table>".into()),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = match run(&args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    };
    proben_wurzel_loeschen();
    code
}
