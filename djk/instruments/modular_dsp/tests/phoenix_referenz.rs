//! The `phoenix` node translated from a graph renders like the Python reference (`werkstatt/phoenix/spiel.py`): the four
//! fixture renders of task 2 (committed under `tests/daten/phoenix/`), and the refusals of the node's fields.
use baukasten_dsp::{uebersetze_mit_wurzel, Fehler, Programm, ARTEN};
use std::path::PathBuf;

const SR: f32 = 48_000.0;
const N: usize = 96_000;

fn wurzel() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/daten/phoenix") }

/// Note -> phoenix (hz, trig, gate) -> output, the fixture file as the only sound, the knobs as values.
fn graph(werte: &str) -> String {
    format!(
        r#"{{"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{{"id":"n","art":"note"}},{{"id":"p","art":"phoenix","dateien":["phx-kurz.phx"]{werte}}},{{"id":"o","art":"ausgang"}}],
        "kanten":[{{"von":"n.hz","nach":"p.hz"}},{{"von":"n.trig","nach":"p.trig"}},{{"von":"n.gate","nach":"p.gate"}},{{"von":"p.l","nach":"o.l"}},{{"von":"p.r","nach":"o.r"}}]}}"#
    )
}

fn referenz(name: &str) -> Vec<f32> {
    let b = std::fs::read(wurzel().join(name)).unwrap();
    b.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}

fn rendere(werte: &str, midi: u8) -> Vec<f32> {
    let mut p = uebersetze_mit_wurzel(&graph(&format!(r#","rauschen":0{werte}"#)), SR, Some(&wurzel())).unwrap_or_else(|e| panic!("{e}"));
    p.note_an(midi, 1.0);
    (0..N).map(|_| p.sample_stereo().0).collect()
}

fn db_gegen(ist: &[f32], soll: &[f32]) -> f64 {
    assert_eq!(ist.len(), soll.len());
    let fehler: f64 = ist.iter().zip(soll).map(|(a, b)| f64::from(a - b).powi(2)).sum();
    let pegel: f64 = soll.iter().map(|b| f64::from(*b).powi(2)).sum();
    assert!(pegel > 1e-6, "reference is silent");
    10.0 * (fehler / pegel + 1e-30).log10()
}

fn pruefe(name: &str, werte: &str, midi: u8) {
    let (ist, soll) = (rendere(werte, midi), referenz(name));
    let db = db_gegen(&ist, &soll);
    println!("MESS phoenix_referenz {name}: error {db:.1} dB against the reference");
    assert!(db < -60.0, "{name}: error {db:.1} dB, expected below -60 dB");
}

#[test]
fn eingefroren_wie_die_referenz() { pruefe("phx-eingefroren.f32", r#","pos":0.5,"tempo":0"#, 57); }
#[test]
fn tempo_eins_wie_die_referenz() { pruefe("phx-tempo1.f32", r#","pos":0,"tempo":1"#, 57); }
#[test]
fn rueckwaerts_wie_die_referenz() { pruefe("phx-rueckwaerts.f32", r#","pos":1,"tempo":-1"#, 57); }
#[test]
fn kipp_wie_die_referenz() { pruefe("phx-kipp.f32", r#","pos":0,"tempo":1,"kipp":0.8"#, 69); }

fn fehler_von(json: &str) -> Fehler { uebersetze_mit_wurzel(json, SR, Some(&wurzel())).err().expect("must be refused") }

#[test]
fn datei_auf_phoenix_ist_verboten() {
    let g = graph("").replace(r#""dateien":["phx-kurz.phx"]"#, r#""dateien":["phx-kurz.phx"],"datei":"phx-kurz.phx""#);
    assert!(format!("{:?}", fehler_von(&g)).contains("datei"), "{:?}", fehler_von(&g));
}

#[test]
fn dateien_auf_sampler_ist_verboten() {
    let g = r#"{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"p","art":"sampler","datei":"phx-kurz.phx","dateien":["a.phx"]}],"kanten":[]}"#;
    let t = format!("{:?}", fehler_von(g));
    assert!(t.contains("dateien") && t.contains("only allowed on phoenix"), "{t}");
}

#[test]
fn dateien_fehlt_oder_zu_viele_ist_verboten() {
    let ohne = graph("").replace(r#","dateien":["phx-kurz.phx"]"#, "");
    assert!(matches!(fehler_von(&ohne), Fehler::FehlenderWert { .. }), "{:?}", fehler_von(&ohne));
    let neun = vec![r#""phx-kurz.phx""#; 9].join(",");
    let g = graph("").replace(r#""phx-kurz.phx""#, &neun);
    assert!(format!("{:?}", fehler_von(&g)).contains("dateien"), "{:?}", fehler_von(&g));
    let leer = graph("").replace(r#""dateien":["phx-kurz.phx"]"#, r#""dateien":[]"#);
    assert!(format!("{:?}", fehler_von(&leer)).contains("dateien"), "{:?}", fehler_von(&leer));
}

#[test]
fn klang_ueber_der_dateizahl_ist_verboten() {
    let g = graph(r#","klang":3"#).replace(r#""phx-kurz.phx""#, r#""phx-kurz.phx","phx-kurz.phx""#);
    let t = format!("{:?}", fehler_von(&g));
    assert!(t.contains("klang"), "{t}");
    let ok = graph(r#","klang":1"#).replace(r#""phx-kurz.phx""#, r#""phx-kurz.phx","phx-kurz.phx""#);
    uebersetze_mit_wurzel(&ok, SR, Some(&wurzel())).unwrap_or_else(|e| panic!("{e}"));
}

#[test]
fn werte_ausserhalb_der_bereiche_sind_verboten() {
    for (w, feld) in [
        (r#","pos":1.5"#, "pos"), (r#","tempo":3"#, "tempo"), (r#","rauschen":3"#, "rauschen"), (r#","kipp":-2"#, "kipp"),
        (r#","morph":2"#, "morph"), (r#","spreiz":1.5"#, "spreiz"), (r#","klang":8"#, "klang"), (r#","klang_b":0.5"#, "klang_b"),
        (r#","grund":5"#, "grund"), (r#","ausklang":30000"#, "ausklang"), (r#","schleife":2"#, "schleife"), (r#","teiltoene":65"#, "teiltoene"),
        (r#","teiltoene":0"#, "teiltoene"),
    ] {
        let t = format!("{:?}", fehler_von(&graph(w)));
        assert!(t.contains(&format!("\"{feld}\"")), "{feld}: {t}");
    }
}

#[test]
fn phoenix_steht_nach_takt() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} missing"));
    assert!(pos("phoenix") > pos("takt"), "phoenix is appended after takt");
}

#[test]
fn zuruecksetzen_gleich_frisch() {
    let g = graph(r#","pos":0.3,"tempo":0.7,"rauschen":1"#);
    let lauf = |p: &mut Programm| -> Vec<f32> { p.note_an(57, 1.0); let x = (0..9600).map(|_| p.sample_stereo().0).collect(); p.alle_aus(); x };
    let mut a = uebersetze_mit_wurzel(&g, SR, Some(&wurzel())).unwrap_or_else(|e| panic!("{e}"));
    let mut b = uebersetze_mit_wurzel(&g, SR, Some(&wurzel())).unwrap();
    lauf(&mut b);
    b.zuruecksetzen();
    let (x, y) = (lauf(&mut a), lauf(&mut b));
    assert!(x.iter().any(|v| *v != 0.0));
    assert_eq!(x.iter().zip(&y).filter(|(p, q)| p.to_bits() != q.to_bits()).count(), 0);
}
