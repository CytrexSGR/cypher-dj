//! Scaffold of the LOWLINE blocks (`stromsvf`, `rchuelle`, `subpumpe`, `klemme`): they are registered as pass-through stubs.
//! Here: graphs with them translate, an out-of-range value is refused with a message that names node and value, and a graph without
//! the new blocks renders bit-identically to the merge base. The bodies of the blocks are the business of their own tasks.
use baukasten_dsp::{uebersetze, Programm};

const SR: f32 = 48_000.0;

/// note -> saw -> stromsvf -> VCA (rchuelle on the note gate) -> output
const STIMME: &str = r#"{"format":"baukasten/2","name":"t","stimmen":2,"knoten":[
  {"id":"n","art":"note"},{"id":"s","art":"saege"},
  {"id":"f","art":"stromsvf","pos":0.6,"reso":0.3},
  {"id":"h","art":"rchuelle","tau":0.2},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],
 "kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"f.x"},{"von":"n.gate","nach":"h.gate"},{"von":"n.trig","nach":"h.trig"},
  {"von":"f.aus","nach":"v.a"},{"von":"h.aus","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]}"#;

/// note -> saw -> subpumpe -> klemme -> output, the legato output of rchuelle read as well
const SUB_KLEMME: &str = r#"{"format":"baukasten/2","name":"t","stimmen":2,"knoten":[
  {"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"u","art":"subpumpe","pegel":0.5,"doppel":1},
  {"id":"k","art":"klemme","mix":0.5,"anpass":-6},{"id":"h","art":"rchuelle","modus":1},{"id":"a","art":"add"},{"id":"o","art":"ausgang"}],
 "kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"u.x"},{"von":"u.aus","nach":"k.x"},{"von":"n.gate","nach":"h.gate"},
  {"von":"n.trig","nach":"h.trig"},{"von":"k.aus","nach":"a.a"},{"von":"k.roh","nach":"a.b"},{"von":"h.legato","nach":"a.c"},{"von":"a.aus","nach":"o.x"}]}"#;

fn lauf(g: &str, n: usize) -> Vec<(f32, f32)> {
    let mut p: Programm = uebersetze(g, SR).unwrap_or_else(|e| panic!("{e}"));
    p.note_an(45, 0.8);
    (0..n).map(|_| p.sample_stereo()).collect()
}

#[test]
fn graphen_mit_den_neuen_bausteinen_uebersetzen_und_klingen() {
    for (name, g) in [("stimme", STIMME), ("sub_klemme", SUB_KLEMME)] {
        let x = lauf(g, 4800);
        assert!(x.iter().all(|s| s.0.is_finite() && s.1.is_finite()), "{name}: non-finite sample");
        assert!(x.iter().any(|s| s.0 != 0.0), "{name}: silent, the stub must pass the signal");
    }
}

/// a node of `art` with the given extra fields, between saw and output where it has ports `x` and `aus`
fn mit_wert(art: &str, felder: &str) -> String {
    format!(
        r#"{{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{{"id":"n","art":"note"}},{{"id":"s","art":"saege"}},
        {{"id":"p","art":"{art}",{felder}}},{{"id":"o","art":"ausgang"}}],
        "kanten":[{{"von":"n.hz","nach":"s.hz"}},{{"von":"s.aus","nach":"p.x"}},{{"von":"p.aus","nach":"o.x"}}]}}"#
    )
}

/// (art, extra fields, the value the message must name)
const ZU_GROSS_ODER_KLEIN: &[(&str, &str, &str)] = &[
    ("stromsvf", r#""pos":1.5"#, "pos"),
    ("stromsvf", r#""pos":-0.1"#, "pos"),
    ("stromsvf", r#""reso":1.2"#, "reso"),
    ("stromsvf", r#""reso":-0.5"#, "reso"),
    ("stromsvf", r#""kurve":2"#, "kurve"),
    ("stromsvf", r#""modus":2"#, "modus"),
    ("stromsvf", r#""modus":0.5"#, "modus"),
    ("stromsvf", r#""os":3"#, "os"),
    ("stromsvf", r#""os":8"#, "os"),
    ("subpumpe", r#""pegel":1.1"#, "pegel"),
    ("subpumpe", r#""pegel":-0.2"#, "pegel"),
    ("subpumpe", r#""doppel":2"#, "doppel"),
    ("subpumpe", r#""doppel":0.5"#, "doppel"),
    ("klemme", r#""mix":1.5"#, "mix"),
    ("klemme", r#""mix":-0.1"#, "mix"),
    ("klemme", r#""os":5"#, "os"),
    ("klemme", r#""anpass":3"#, "anpass"),
    ("klemme", r#""anpass":-30"#, "anpass"),
    ("klemme", r#""pegel_ein":0"#, "pegel_ein"),
    ("klemme", r#""knie":0"#, "knie"),
    ("klemme", r#""gain":-1"#, "gain"),
];

#[test]
fn wert_ausserhalb_des_bereichs_wird_abgelehnt_und_benannt() {
    for (art, felder, wert) in ZU_GROSS_ODER_KLEIN {
        let msg = match uebersetze(&mit_wert(art, felder), SR) {
            Ok(_) => panic!("{art} {felder}: accepted"),
            Err(e) => e.to_string(),
        };
        assert!(msg.contains("Wert"), "{art} {felder}: not a value error: {msg}");
        assert!(msg.contains(r#"knoten: "p""#), "{art} {felder}: the message does not name the node: {msg}");
        assert!(msg.contains(&format!(r#"wert: "{wert}""#)), "{art} {felder}: the message does not name the value {wert}: {msg}");
    }
}

#[test]
fn rchuelle_prueft_tau_und_modus() {
    let g = |felder: &str| {
        format!(
            r#"{{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{{"id":"n","art":"note"}},{{"id":"p","art":"rchuelle",{felder}}},
            {{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"n.gate","nach":"p.gate"}},{{"von":"p.aus","nach":"o.x"}}]}}"#
        )
    };
    for (felder, wert) in [(r#""tau":0"#, "tau"), (r#""tau":-1"#, "tau"), (r#""modus":2"#, "modus"), (r#""modus":0.5"#, "modus")] {
        let msg = uebersetze(&g(felder), SR).err().unwrap_or_else(|| panic!("rchuelle {felder}: accepted")).to_string();
        assert!(msg.contains(r#"knoten: "p""#) && msg.contains(&format!(r#"wert: "{wert}""#)), "rchuelle {felder}: {msg}");
    }
    for felder in [r#""tau":0.01232"#, r#""tau":1.41232,"modus":1"#, r#""modus":0"#] {
        uebersetze(&g(felder), SR).unwrap_or_else(|e| panic!("rchuelle {felder}: {e}"));
    }
}

#[test]
fn werte_im_bereich_werden_angenommen() {
    for (art, felder) in [
        ("stromsvf", r#""pos":0,"reso":0,"kurve":0,"modus":0,"os":1"#),
        ("stromsvf", r#""pos":1,"reso":1,"kurve":1,"modus":1,"os":2"#),
        ("stromsvf", r#""os":4"#),
        ("subpumpe", r#""pegel":0,"doppel":0"#),
        ("subpumpe", r#""pegel":1,"doppel":1"#),
        ("klemme", r#""mix":0,"os":1,"anpass":0"#),
        ("klemme", r#""mix":1,"os":2,"anpass":-24"#),
        ("klemme", r#""pegel_ein":2.0,"knie":0.7,"gain":6.9,"os":4"#),
    ] {
        uebersetze(&mit_wert(art, felder), SR).unwrap_or_else(|e| panic!("{art} {felder}: {e}"));
    }
}

/// Merge base reference: 4800 samples of `demos/synth-mono.json` (two notes), little endian f32 pairs, rendered at the merge base by this
/// test itself inside the CI container: `GERUEST_NEU_ERZEUGEN=1 cargo test --test geruest_neu grundlinie` at a checkout without the new
/// blocks writes the file. The libm of another host differs in the last bits (measured 4e-8 at a peak of 0.27 between the container and a
/// newer host system), so the comparison is bit exact in the container (`CDJCI_CONTAINER`) and within `ABWEICHUNG_HOST` elsewhere.
const GRUNDLINIE: &str = "tests/daten/geruest_neu_grundlinie.f32";
const ABWEICHUNG_HOST: f32 = 1e-6;

fn grundlinie_rendern() -> Vec<u8> {
    let mut p = uebersetze(include_str!("../demos/synth-mono.json"), SR).unwrap();
    p.note_an(45, 0.8);
    let mut b = Vec::new();
    for i in 0..4800 {
        if i == 2400 { p.note_an(52, 0.7); }
        let (l, r) = p.sample_stereo();
        b.extend_from_slice(&l.to_le_bytes());
        b.extend_from_slice(&r.to_le_bytes());
    }
    b
}

fn als_f32(b: &[u8]) -> Vec<f32> { b.chunks(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect() }

#[test]
fn grundlinie_ohne_neue_bausteine_bleibt_bitgleich() {
    let ist = grundlinie_rendern();
    let pfad = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(GRUNDLINIE);
    if std::env::var_os("GERUEST_NEU_ERZEUGEN").is_some() {
        std::fs::write(&pfad, &ist).unwrap();
        return;
    }
    let soll = std::fs::read(&pfad).unwrap_or_else(|e| panic!("{}: {e}", pfad.display()));
    assert!(als_f32(&ist).iter().any(|v| *v != 0.0), "the render is silent, the comparison would be blind");
    assert_eq!(ist.len(), soll.len(), "length differs from the merge base render");
    if std::env::var_os("CDJCI_CONTAINER").is_some() {
        let abweichend = ist.chunks(4).zip(soll.chunks(4)).filter(|(a, b)| a != b).count();
        assert_eq!(abweichend, 0, "{abweichend} samples differ from the merge base render");
    } else {
        let (a, b) = (als_f32(&ist), als_f32(&soll));
        let groesst = a.iter().zip(&b).map(|(x, y)| (x - y).abs()).fold(0.0f32, f32::max);
        println!("MESS geruest_neu: largest difference to the merge base render {groesst:.3e} (host libm, container exact)");
        assert!(groesst <= ABWEICHUNG_HOST, "differs from the merge base render by {groesst} (limit {ABWEICHUNG_HOST})");
    }
}
