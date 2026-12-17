//! Scaffold of the RAWLINE blocks (`akzentkreis`, `schwarm`, `dreiband`, `dichte`): they are registered as stubs.
//! Here: graphs with them translate and run, an out-of-range value is refused with a message that names node and value, the sum points follow
//! a voice-level chain of a one-voice graph like `komp` does, and a graph without the new blocks renders as at the merge base. The bodies of
//! the blocks are the business of their own tasks (the stubs are zero for the two generators and a pass-through for the two sum points).
use baukasten_dsp::{uebersetze, Programm};

const SR: f32 = 48_000.0;

/// note -> unison (pitch and trigger of the note) -> accent circuit on the VCA -> three-band drive -> density -> output
const STIMME: &str = r#"{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[
  {"id":"n","art":"note"},{"id":"ak","art":"akzentkreis","decay":0.3,"sweep":1,"akzent":1},
  {"id":"sw","art":"schwarm","stimmen":5,"verstimmung":20,"breite":0.8},{"id":"m1","art":"mul"},{"id":"m2","art":"mul"},
  {"id":"db","art":"dreiband","charakter":0.5,"an1":12,"mix":0.7,"os":2},{"id":"dc","art":"dichte","menge":0.6},{"id":"o","art":"ausgang"}],
 "kanten":[{"von":"n.hz","nach":"sw.hz"},{"von":"n.trig","nach":"sw.trig"},{"von":"n.gate","nach":"ak.gate"},{"von":"n.trig","nach":"ak.trig"},
  {"von":"sw.l","nach":"m1.a"},{"von":"ak.meg","nach":"m1.b"},{"von":"sw.r","nach":"m2.a"},{"von":"ak.meg","nach":"m2.b"},
  {"von":"m1.aus","nach":"db.l"},{"von":"m2.aus","nach":"db.r"},{"von":"db.l","nach":"dc.l"},{"von":"db.r","nach":"dc.r"},
  {"von":"dc.l","nach":"o.l"},{"von":"dc.r","nach":"o.r"}]}"#;

/// every output of the four blocks is wired to something that reads it
const ALLE_AUSGAENGE: &str = r#"{"format":"baukasten/2","name":"t","stimmen":2,"knoten":[
  {"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"ak","art":"akzentkreis"},{"id":"sw","art":"schwarm"},
  {"id":"db","art":"dreiband"},{"id":"dc","art":"dichte"},{"id":"a","art":"add"},{"id":"b","art":"add"},{"id":"c","art":"add"},{"id":"o","art":"ausgang"}],
 "kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.hz","nach":"sw.hz"},{"von":"n.trig","nach":"sw.trig"},{"von":"n.gate","nach":"ak.gate"},
  {"von":"n.trig","nach":"ak.trig"},{"von":"s.aus","nach":"db.x"},{"von":"db.l","nach":"dc.l"},{"von":"db.r","nach":"dc.r"},
  {"von":"ak.meg","nach":"a.a"},{"von":"ak.sweep","nach":"a.b"},{"von":"ak.puls","nach":"a.c"},{"von":"ak.tor","nach":"a.d"},
  {"von":"ak.legato","nach":"b.a"},{"von":"sw.l","nach":"b.b"},{"von":"sw.r","nach":"b.c"},{"von":"db.p1","nach":"b.d"},
  {"von":"db.p2","nach":"c.a"},{"von":"db.p3","nach":"c.b"},{"von":"a.aus","nach":"c.c"},{"von":"b.aus","nach":"c.d"},
  {"von":"dc.l","nach":"o.l"},{"von":"dc.r","nach":"o.r"}]}"#;

fn lauf(g: &str, n: usize) -> Vec<(f32, f32)> {
    let mut p: Programm = uebersetze(g, SR).unwrap_or_else(|e| panic!("{e}"));
    p.note_an(45, 0.8);
    (0..n).map(|_| p.sample_stereo()).collect()
}

#[test]
fn graphen_mit_den_neuen_bausteinen_uebersetzen_und_laufen() {
    for (name, g) in [("stimme", STIMME), ("alle_ausgaenge", ALLE_AUSGAENGE)] {
        let x = lauf(g, 4800);
        assert!(x.iter().all(|s| s.0.is_finite() && s.1.is_finite()), "{name}: non-finite sample");
    }
}

/// The open point of the plan: a sum point (`komp` convention: Σ over the voices, the result in voice 0) behind a voice-level chain of a ONE-voice
/// graph, and voice-level blocks behind it again, as `bass-wobble-mod` does with `komp`. The stubs of `dreiband` and `dichte` pass the signal, so the
/// chain must render bit for bit like the same chain with plain edges.
#[test]
fn summenpunkte_folgen_einer_stimmkette_und_speisen_stimmbausteine() {
    let kette = |mitte: &str, kanten: &str| {
        format!(
            r#"{{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{{"id":"n","art":"note"}},{{"id":"s","art":"saege"}},
            {{"id":"v","art":"mul","b":0.5}},
            {mitte}{{"id":"g1","art":"mul","b":0.8}},{{"id":"g2","art":"mul","b":0.8}},{{"id":"o","art":"ausgang"}}],
            "kanten":[{{"von":"n.hz","nach":"s.hz"}},
            {{"von":"s.aus","nach":"v.a"}},{kanten},{{"von":"g1.aus","nach":"o.l"}},{{"von":"g2.aus","nach":"o.r"}}]}}"#
        )
    };
    let mit = kette(
        r#"{"id":"db","art":"dreiband"},{"id":"dc","art":"dichte"},"#,
        r#"{"von":"v.aus","nach":"db.x"},{"von":"db.l","nach":"dc.l"},{"von":"db.r","nach":"dc.r"},{"von":"dc.l","nach":"g1.a"},{"von":"dc.r","nach":"g2.a"}"#,
    );
    let ohne = kette("", r#"{"von":"v.aus","nach":"g1.a"},{"von":"v.aus","nach":"g2.a"}"#);
    let (a, b) = (lauf(&mit, 9600), lauf(&ohne, 9600));
    assert!(b.iter().any(|s| s.0.abs() > 0.01), "the reference is silent, the comparison would be blind");
    let abweichend = a.iter().zip(&b).filter(|(x, y)| x.0.to_bits() != y.0.to_bits() || x.1.to_bits() != y.1.to_bits()).count();
    assert_eq!(abweichend, 0, "{abweichend} samples of the sum-point chain differ from the plain chain");
}

/// a node of `art` named like its kind, with the given extra fields; no edges are needed for the value check
fn mit_wert(art: &str, felder: &str) -> String {
    format!(r#"{{"format":"baukasten/2","name":"t","stimmen":1,
        "knoten":[{{"id":"n","art":"note"}},{{"id":"{art}","art":"{art}",{felder}}},{{"id":"o","art":"ausgang"}}],"kanten":[]}}"#)
}

/// (art, extra fields, the value the message must name): every bound of "Shared interfaces", one side at a time
const AUSSERHALB: &[(&str, &str, &str)] = &[
    ("akzentkreis", r#""akzent":-0.1"#, "akzent"), ("akzentkreis", r#""akzent":1.1"#, "akzent"),
    ("akzentkreis", r#""decay":0"#, "decay"), ("akzentkreis", r#""decay":-1"#, "decay"), ("akzentkreis", r#""decay":61"#, "decay"),
    ("akzentkreis", r#""acc_decay":0"#, "acc_decay"), ("akzentkreis", r#""acc_decay":61"#, "acc_decay"),
    ("akzentkreis", r#""sweep":-0.1"#, "sweep"), ("akzentkreis", r#""sweep":1.5"#, "sweep"),
    ("akzentkreis", r#""attack":-0.001"#, "attack"), ("akzentkreis", r#""attack":11"#, "attack"),
    ("akzentkreis", r#""torzeit":-1"#, "torzeit"), ("akzentkreis", r#""torzeit":65"#, "torzeit"),
    ("akzentkreis", r#""takt":2"#, "takt"), ("akzentkreis", r#""takt":0.5"#, "takt"),
    ("schwarm", r#""stimmen":0"#, "stimmen"), ("schwarm", r#""stimmen":8"#, "stimmen"), ("schwarm", r#""stimmen":2.5"#, "stimmen"),
    ("schwarm", r#""verstimmung":-1"#, "verstimmung"), ("schwarm", r#""verstimmung":50.5"#, "verstimmung"),
    ("schwarm", r#""breite":-0.1"#, "breite"), ("schwarm", r#""breite":1.1"#, "breite"),
    ("schwarm", r#""pegel":-0.1"#, "pegel"), ("schwarm", r#""pegel":1.1"#, "pegel"),
    ("schwarm", r#""retrig":2"#, "retrig"), ("schwarm", r#""retrig":0.5"#, "retrig"),
    ("schwarm", r#""saat":-1"#, "saat"), ("schwarm", r#""saat":65536"#, "saat"), ("schwarm", r#""saat":1.5"#, "saat"),
    ("dreiband", r#""eingang":-12.5"#, "eingang"), ("dreiband", r#""eingang":24.5"#, "eingang"),
    ("dreiband", r#""resonator":-0.1"#, "resonator"), ("dreiband", r#""resonator":1.1"#, "resonator"),
    ("dreiband", r#""charakter":-0.1"#, "charakter"), ("dreiband", r#""charakter":1.1"#, "charakter"),
    ("dreiband", r#""kante1":19"#, "kante1"), ("dreiband", r#""kante1":21601"#, "kante1"),
    ("dreiband", r#""kante2":19"#, "kante2"), ("dreiband", r#""kante2":21601"#, "kante2"),
    ("dreiband", r#""an1":-1"#, "an1"), ("dreiband", r#""an1":36.5"#, "an1"),
    ("dreiband", r#""an2":-1"#, "an2"), ("dreiband", r#""an2":36.5"#, "an2"),
    ("dreiband", r#""an3":-1"#, "an3"), ("dreiband", r#""an3":36.5"#, "an3"),
    ("dreiband", r#""g1":-15.5"#, "g1"), ("dreiband", r#""g1":15.5"#, "g1"),
    ("dreiband", r#""g2":-15.5"#, "g2"), ("dreiband", r#""g2":15.5"#, "g2"),
    ("dreiband", r#""g3":-15.5"#, "g3"), ("dreiband", r#""g3":15.5"#, "g3"),
    ("dreiband", r#""solo":4"#, "solo"), ("dreiband", r#""solo":-1"#, "solo"), ("dreiband", r#""solo":1.5"#, "solo"),
    ("dreiband", r#""mix":-0.1"#, "mix"), ("dreiband", r#""mix":1.1"#, "mix"),
    ("dreiband", r#""angleich":2"#, "angleich"), ("dreiband", r#""angleich":0.5"#, "angleich"),
    ("dreiband", r#""os":0"#, "os"), ("dreiband", r#""os":3"#, "os"), ("dreiband", r#""os":8"#, "os"),
    ("dichte", r#""menge":-0.1"#, "menge"), ("dichte", r#""menge":1.1"#, "menge"),
];

#[test]
fn wert_ausserhalb_des_bereichs_wird_abgelehnt_und_benannt() {
    for (art, felder, wert) in AUSSERHALB {
        let msg = match uebersetze(&mit_wert(art, felder), SR) {
            Ok(_) => panic!("{art} {felder}: accepted"),
            Err(e) => e.to_string(),
        };
        assert!(msg.contains("Wert"), "{art} {felder}: not a value error: {msg}");
        assert!(msg.contains(&format!(r#"knoten: "{art}""#)), "{art} {felder}: the message does not name the block: {msg}");
        assert!(msg.contains(&format!(r#"wert: "{wert}""#)), "{art} {felder}: the message does not name the value {wert}: {msg}");
    }
}

#[test]
fn werte_am_rand_des_bereichs_werden_angenommen() {
    for (art, felder) in [
        ("akzentkreis", r#""akzent":0,"decay":0.001,"acc_decay":0.001,"sweep":0,"attack":0,"torzeit":0,"takt":0"#),
        ("akzentkreis", r#""akzent":1,"decay":60,"acc_decay":60,"sweep":1,"attack":10,"torzeit":64,"takt":1"#),
        ("schwarm", r#""stimmen":1,"verstimmung":0,"breite":0,"pegel":0,"retrig":0,"saat":0"#),
        ("schwarm", r#""stimmen":7,"verstimmung":50,"breite":1,"pegel":1,"retrig":1,"saat":65535"#),
        ("dreiband", r#""eingang":-12,"resonator":0,"charakter":0,"kante1":20,"kante2":20,"an1":0,"an2":0,"an3":0,
        "g1":-15,"g2":-15,"g3":-15,"solo":0,"mix":0,"angleich":0,"os":1"#),
        ("dreiband", r#""eingang":24,"resonator":1,"charakter":1,"kante1":21600,"kante2":21600,"an1":36,"an2":36,"an3":36,
        "g1":15,"g2":15,"g3":15,"solo":3,"mix":1,"angleich":1,"os":4"#),
        ("dreiband", r#""kante1":748,"kante2":2100,"os":2"#),
        ("dichte", r#""menge":0"#),
        ("dichte", r#""menge":1"#),
    ] {
        uebersetze(&mit_wert(art, felder), SR).unwrap_or_else(|e| panic!("{art} {felder}: {e}"));
    }
}

/// Merge base reference: 4800 samples of `demos/bass-wobble-mod.json` (one voice, two notes, a `komp` sum point behind the voice chain), little
/// endian f32 pairs, rendered at the merge base by this test itself inside the CI container: `GERUEST_RAWLINE_ERZEUGEN=1 cargo test --test
/// geruest_rawline grundlinie` at a checkout without the new blocks writes the file. The libm of another host differs in the last bits, so the
/// comparison is bit exact in the container (`CDJCI_CONTAINER`) and within `ABWEICHUNG_HOST` elsewhere (as `geruest_neu.rs`).
const GRUNDLINIE: &str = "tests/daten/geruest_rawline_grundlinie.f32";
const ABWEICHUNG_HOST: f32 = 1e-6;

fn grundlinie_rendern() -> Vec<u8> {
    let mut p = uebersetze(include_str!("../demos/bass-wobble-mod.json"), SR).unwrap();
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
fn grundlinie_ohne_neue_bausteine_bleibt_gleich() {
    let ist = grundlinie_rendern();
    let pfad = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(GRUNDLINIE);
    if std::env::var_os("GERUEST_RAWLINE_ERZEUGEN").is_some() {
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
        println!("MESS geruest_rawline: largest difference to the merge base render {groesst:.3e} (host libm, container exact)");
        assert!(groesst <= ABWEICHUNG_HOST, "differs from the merge base render by {groesst} (limit {ABWEICHUNG_HOST})");
    }
}
