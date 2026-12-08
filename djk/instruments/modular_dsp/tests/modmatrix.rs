//! Modulation matrix (format baukasten/3): validation errors, base + offset, bypass, ramp, NaN guard, voices, audio rate.
use baukasten_dsp::{uebersetze, Programm};

const SR: f32 = 48_000.0;

/// A saw through a ladder filter (cutoff from a constant, 100 Hz) and an envelope, plus a macro-driven LFO block.
fn graph(format: &str, modulation: &str) -> String {
    format!(
        r#"{{"format":"{format}","name":"mm","stimmen":2,"knoten":[
        {{"id":"n","art":"note"}},{{"id":"s","art":"saege"}},{{"id":"c","art":"konst","wert":100}},{{"id":"r","art":"konst","wert":0.2}},
        {{"id":"f","art":"ladder"}},{{"id":"e","art":"adsr","a":0.001,"d":0.1,"s":1,"r":0.1}},{{"id":"v","art":"mul"}},
        {{"id":"l","art":"lfo","rate":3}},{{"id":"h","art":"hall"}},{{"id":"o","art":"ausgang"}}],
        "kanten":[{{"von":"n.hz","nach":"s.hz"}},{{"von":"n.gate","nach":"e.gate"}},{{"von":"n.trig","nach":"e.trig"}},
        {{"von":"s.aus","nach":"f.x"}},{{"von":"c.aus","nach":"f.cutoff"}},{{"von":"r.aus","nach":"f.reso"}},
        {{"von":"f.aus","nach":"v.a"}},{{"von":"e.aus","nach":"v.b"}},{{"von":"v.aus","nach":"h.x"}},
        {{"von":"h.l","nach":"o.l"}},{{"von":"h.r","nach":"o.r"}}],
        "modulation":[{modulation}]}}"#
    )
}

fn fehler(modulation: &str) -> String {
    match uebersetze(&graph("baukasten/3", modulation), SR) {
        Ok(_) => panic!("expected a load error for {modulation}"),
        Err(e) => e.to_string(),
    }
}

fn render(p: &mut Programm, n: usize) -> Vec<f32> { (0..n).map(|_| p.sample()).collect() }

fn lauf(modulation: &str, regler: Option<(usize, f32)>) -> Vec<f32> {
    let mut p = uebersetze(&graph("baukasten/3", modulation), SR).unwrap_or_else(|e| panic!("{e}"));
    if let Some((nr, w)) = regler { p.setze_regler(nr, w); }
    p.note_an(45, 0.8);
    render(&mut p, 9600)
}

fn rms(x: &[f32]) -> f64 { (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt() }

#[test]
fn format_3_ohne_modulation_gleich_format_2() {
    let a = render(&mut { let mut p = uebersetze(&graph("baukasten/2", ""), SR).unwrap(); p.note_an(45, 0.8); p }, 4800);
    let b = render(&mut { let mut p = uebersetze(&graph("baukasten/3", ""), SR).unwrap(); p.note_an(45, 0.8); p }, 4800);
    assert!(a.iter().zip(&b).all(|(x, y)| x.to_bits() == y.to_bits()), "an empty modulation array must not change the render");
}

#[test]
fn modulation_braucht_format_3() {
    let e = uebersetze(&graph("baukasten/2", r#"{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":0.5}"#), SR).err().expect("error").to_string();
    assert!(e.contains("baukasten/3") && e.contains("format"), "{e}");
    let e = uebersetze(&graph("baukasten/4", ""), SR).err().expect("error").to_string();
    assert!(e.to_lowercase().contains("format"), "{e}");
}

#[test]
fn modulierter_cutoff_aendert_den_klang_und_bypass_nicht() {
    let slot = |bypass: &str| format!(r#"{{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":1,"glatt":0{bypass}}}"#);
    let ohne = lauf("", Some((1, 1.0)));
    let mit = lauf(&slot(""), Some((1, 1.0)));
    let aus = lauf(&slot(r#","bypass":1"#), Some((1, 1.0)));
    assert!(ohne.iter().zip(&aus).all(|(x, y)| x.to_bits() == y.to_bits()), "a bypassed slot builds nothing");
    assert!(rms(&mit) > rms(&ohne) * 1.5, "cutoff +60 semitones must open the filter: {} vs {}", rms(&mit), rms(&ohne));
    // macro at 0: the offset is 0, the base stays (base + offset, never replace)
    let ruhe = lauf(&slot(""), Some((1, 0.0)));
    let diff = ruhe.iter().zip(&ohne).map(|(x, y)| (x - y).abs()).fold(0.0f32, f32::max);
    assert!(diff < 1e-4, "macro at 0 leaves the base unchanged, max diff {diff}");
}

#[test]
fn tiefe_minus_eins_schliesst() {
    let ohne = lauf("", Some((1, 1.0)));
    let zu = lauf(r#"{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":-1,"glatt":0}"#, Some((1, 1.0)));
    assert!(rms(&zu) < rms(&ohne) * 0.5, "{} vs {}", rms(&zu), rms(&ohne));
}

#[test]
fn rampe_ohne_sprung_an_der_blockgrenze() {
    // the macro jumps at sample 0; with glatt 0 the offset is applied from the first sub-block on, linearly ramped
    let mut p = uebersetze(&graph("baukasten/3", r#"{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":1,"glatt":0}"#), SR).unwrap();
    p.note_an(45, 0.8);
    let a = render(&mut p, 2000);
    assert!(a.iter().all(|v| v.is_finite()));
    p.setze_regler(1, 1.0);
    let b = render(&mut p, 2000);
    let max_sprung = b.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
    assert!(b.iter().all(|v| v.is_finite()) && max_sprung < 1.0, "no discontinuity, max step {max_sprung}");
}

#[test]
fn glatt_verzoegert_die_tiefe() {
    // glatt smooths the depth (here driven by the via source, which jumps from 0 to 1), not the source value
    let mk = |glatt: f32| {
        let m = format!(r#"{{"quelle":"regler:k2","ziel":"f.cutoff","tiefe":1,"via":"regler:k1","via_tiefe":1,"glatt":{glatt}}}"#);
        let mut p = uebersetze(&graph("baukasten/3", &m), SR).unwrap();
        p.setze_regler(2, 1.0);
        p.note_an(45, 0.8);
        render(&mut p, 4800);
        p.setze_regler(1, 1.0);
        rms(&render(&mut p, 960))
    };
    let (lang, kurz) = (mk(100.0), mk(0.0));
    assert!(lang < kurz, "a long glide opens the filter later: {lang} vs {kurz}");
}

#[test]
fn quelle_ausgang_eines_blocks_und_velocity_via() {
    // lfo output as source, scaled by velocity through via
    let m = r#"{"quelle":"l.aus","ziel":"f.cutoff","tiefe":0.8,"via":"note.velocity","via_tiefe":1}"#;
    let y = lauf(m, None);
    assert!(y.iter().all(|v| v.is_finite()) && rms(&y) > 0.0);
    let ohne = lauf("", None);
    assert!(y.iter().zip(&ohne).any(|(a, b)| (a - b).abs() > 1e-4));
}

#[test]
fn hand_stimme_zwei_stimmen_getrennt() {
    // velocity as source: two voices with different velocity get different cutoffs
    let m = r#"{"quelle":"note.velocity","ziel":"f.cutoff","tiefe":1,"glatt":0}"#;
    let mut p = uebersetze(&graph("baukasten/3", m), SR).unwrap();
    p.note_an(45, 0.1);
    let leise = rms(&render(&mut p, 9600));
    let mut q = uebersetze(&graph("baukasten/3", m), SR).unwrap();
    q.note_an(45, 1.0);
    let laut = rms(&render(&mut q, 9600));
    assert!(laut > leise * 1.2, "{laut} vs {leise}");
}

#[test]
fn fehler_nennen_slot_feld_und_grund() {
    let ok = r#"{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":0.5}"#;
    let e = fehler(&format!(r#"{ok},{{"quelle":"regler:k99","ziel":"f.cutoff","tiefe":0.5}}"#));
    assert!(e.contains("slot: 1") && e.contains("quelle") && e.contains("regler:k99"), "{e}");
    let e = fehler(r#"{"quelle":"regler:k1","ziel":"nirgends.cutoff","tiefe":0.5}"#);
    assert!(e.contains("slot: 0") && e.contains("ziel") && e.contains("unknown block"), "{e}");
    let e = fehler(r#"{"quelle":"regler:k1","ziel":"f.x","tiefe":0.5}"#);
    assert!(e.contains("not modulatable") && e.contains("cutoff"), "{e}");
    let e = fehler(r#"{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":1.5}"#);
    assert!(e.contains("tiefe") && e.contains("-1..1"), "{e}");
    let e = fehler(r#"{"quelle":"nope.aus","ziel":"f.cutoff","tiefe":0.5}"#);
    assert!(e.contains("unknown block"), "{e}");
    let e = fehler(r#"{"quelle":"l.nope","ziel":"f.cutoff","tiefe":0.5}"#);
    assert!(e.contains("has no output"), "{e}");
    let e = fehler(r#"{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":0.5,"polaritaet":"quer"}"#);
    assert!(e.contains("polaritaet"), "{e}");
    let e = fehler(r#"{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":0.5,"kurve":"zack"}"#);
    assert!(e.contains("kurve"), "{e}");
    let e = fehler(r#"{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":0.5,"via_tiefe":0.5}"#);
    assert!(e.contains("via_tiefe") && e.contains("needs via"), "{e}");
}

#[test]
fn audio_rate_nur_fuer_tonhoehe_phase_fm() {
    let e = fehler(r#"{"quelle":"l.aus","ziel":"f.cutoff","tiefe":0.5,"rate":"audio"}"#);
    assert!(e.contains("rate") && e.contains("audio rate is only allowed"), "{e}");
    // an oscillator pitch target is allowed at audio rate
    let m = r#"{"quelle":"l.aus","ziel":"s.hz","tiefe":0.2,"rate":"audio"}"#;
    let y = lauf(m, None);
    assert!(y.iter().all(|v| v.is_finite()));
}

#[test]
fn stimmenquelle_auf_szenenziel_ist_ladefehler() {
    let e = fehler(r#"{"quelle":"note.velocity","ziel":"h.mix","tiefe":0.5,"ebene":"szene"}"#);
    assert!(e.contains("ebene") || e.contains("quelle"), "{e}");
    assert!(e.contains("voice source"), "{e}");
    // the sum-point effect needs ebene szene at all
    let e = fehler(r#"{"quelle":"regler:k1","ziel":"h.mix","tiefe":0.5}"#);
    assert!(e.contains("ebene szene"), "{e}");
    // a macro on a scene target is fine
    let y = lauf(r#"{"quelle":"regler:k1","ziel":"h.mix","tiefe":0.5,"ebene":"szene"}"#, Some((1, 1.0)));
    assert!(y.iter().all(|v| v.is_finite()));
}

#[test]
fn zu_viele_slots() {
    let s: Vec<String> = (0..65).map(|_| r#"{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":0.1}"#.to_string()).collect();
    let e = fehler(&s.join(","));
    assert!(e.contains("65 slots") && e.contains("at most 64"), "{e}");
}

#[test]
fn nan_quelle_wird_abgefangen() {
    // an unconnected output slot holds 0, a division-like source cannot be built here; force non-finite through a huge macro value
    let m = r#"{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":1,"glatt":0}"#;
    let mut p = uebersetze(&graph("baukasten/3", m), SR).unwrap();
    p.note_an(45, 0.8);
    p.setze_regler(1, f32::NAN);
    let y = render(&mut p, 4800);
    assert!(y.iter().all(|v| v.is_finite()), "NaN in a source must not reach the output");
    p.setze_regler(1, f32::INFINITY);
    let y = render(&mut p, 4800);
    assert!(y.iter().all(|v| v.is_finite()), "Inf in a source must not reach the output");
}

#[test]
fn mehrere_slots_summieren_auf_ein_ziel() {
    let a = r#"{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":0.5,"glatt":0}"#;
    let b = r#"{"quelle":"regler:k2","ziel":"f.cutoff","tiefe":0.5,"glatt":0}"#;
    let mut p = uebersetze(&graph("baukasten/3", &format!("{a},{b}")), SR).unwrap();
    p.setze_regler(1, 1.0);
    p.setze_regler(2, 1.0);
    p.note_an(45, 0.8);
    let zwei = rms(&render(&mut p, 9600));
    let eins = rms(&lauf(a, Some((1, 1.0))));
    assert!(zwei > eins, "offsets add: {zwei} vs {eins}");
}

#[test]
fn demo_bass_wobble_mod_laedt_und_klingt() {
    let json = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/demos/bass-wobble-mod.json")).unwrap();
    let mut p = uebersetze(&json, SR).unwrap_or_else(|e| panic!("{e}"));
    p.note_an(36, 0.9);
    let mut spitze = 0.0f32;
    for _ in 0..48_000 { let (l, r) = p.sample_stereo(); assert!(l.is_finite() && r.is_finite()); spitze = spitze.max(l.abs()).max(r.abs()); }
    assert!(spitze > 0.01, "the demo is audible, peak {spitze}");
    // the original is untouched and still format /2
    let alt = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/demos/recipes/bass-wobble.json")).unwrap();
    assert!(alt.contains("baukasten/2") && !alt.contains("modulation"));
}

/// The new flagship blocks take modulation: `tonhoehe.st` per voice, `eq.g1` as a scene target (a voice slot on it is a load error).
fn graph_neu(modulation: &str) -> String {
    format!(
        r#"{{"format":"baukasten/3","name":"mm2","stimmen":2,"knoten":[
        {{"id":"n","art":"note"}},{{"id":"s","art":"saege"}},{{"id":"p","art":"tonhoehe","st":0}},
        {{"id":"q","art":"eq","t1":1,"f1":300,"g1":0,"q1":1}},{{"id":"o","art":"ausgang"}}],
        "kanten":[{{"von":"n.hz","nach":"s.hz"}},{{"von":"s.aus","nach":"p.x"}},{{"von":"p.aus","nach":"q.x"}},
        {{"von":"q.l","nach":"o.l"}},{{"von":"q.r","nach":"o.r"}}],
        "modulation":[{modulation}]}}"#
    )
}

fn lauf_neu(modulation: &str) -> Vec<f32> {
    let mut p = uebersetze(&graph_neu(modulation), SR).unwrap_or_else(|e| panic!("{e}"));
    p.setze_regler(1, 1.0);
    p.note_an(45, 0.8);
    render(&mut p, 9600)
}

#[test]
fn tonhoehe_und_eq_sind_modulationsziele() {
    let ohne = lauf_neu("");
    let st = lauf_neu(r#"{"quelle":"regler:k1","ziel":"p.st","tiefe":0.5,"glatt":0}"#);
    assert!(ohne.iter().zip(&st).any(|(a, b)| (a - b).abs() > 1e-4), "tonhoehe.st must change the sound");
    let g = lauf_neu(r#"{"quelle":"regler:k1","ziel":"q.g1","tiefe":1,"glatt":0,"ebene":"szene"}"#);
    assert!(ohne.iter().zip(&g).any(|(a, b)| (a - b).abs() > 1e-4), "eq.g1 must change the sound");
    assert!(g.iter().all(|v| v.is_finite()));
    let e = uebersetze(&graph_neu(r#"{"quelle":"regler:k1","ziel":"q.g1","tiefe":1}"#), SR).err().expect("a voice slot on a sum point is an error").to_string();
    assert!(e.contains("szene"), "{e}");
}

// ---------------------------------------------------------------------------------------------------------------------------
// Source `takt:<beats>[:form]`: phase from the host beat (same formula as the `lfo` block with `takt`).

/// 1 beat = 12800 samples = 400 control blocks, so beats 0, 0.25 and 0.5 fall on a block start (3200 = 100 blocks).
const BPS_TAKT: f64 = 1.0 / 12_800.0;

/// konst 1 -> mul.a (+-24 dB at depth 1, glatt 0), konst 1 -> mul.b, mul -> ausgang. The factor is 10^(24 s / 20) for the source value s.
fn graph_takt(quelle: &str) -> String {
    format!(
        r#"{{"format":"baukasten/3","name":"tk","stimmen":1,"knoten":[
        {{"id":"c","art":"konst","wert":1}},{{"id":"d","art":"konst","wert":1}},{{"id":"m","art":"mul"}},{{"id":"o","art":"ausgang"}}],
        "kanten":[{{"von":"c.aus","nach":"m.a"}},{{"von":"d.aus","nach":"m.b"}},{{"von":"m.aus","nach":"o.x"}}],
        "modulation":[{{"quelle":"{quelle}","ziel":"m.a","tiefe":1,"glatt":0}}]}}"#
    )
}

/// The source value s at every sample (the ramp reaches the goal of a block at its last sample), the host calling in `block`-sized pieces.
fn takt_verlauf(quelle: &str, n: usize, block: usize) -> Vec<f32> {
    let mut p = uebersetze(&graph_takt(quelle), SR).unwrap_or_else(|e| panic!("{quelle}: {e}"));
    let mut aus = Vec::with_capacity(n);
    while aus.len() < n {
        p.setze_takt(aus.len() as f64 * BPS_TAKT, BPS_TAKT);
        for _ in 0..block.min(n - aus.len()) { aus.push(p.sample_stereo().0); }
    }
    aus.iter().map(|f| f.max(1e-9).log10() * 20.0 / 24.0).collect()
}

#[test]
fn takt_quelle_sinus_phase_0_90_180_grad_bei_jeder_blocklaenge() {
    for block in [64, 480] {
        let s = takt_verlauf("takt:1", 6432, block);
        // the goal evaluated at sample 0 / 3200 / 6400 is reached at the last sample of that block
        assert!(s[31].abs() < 1e-3, "block {block}: beat 0 = 0 degrees, sin 0 = {}", s[31]);
        assert!((s[3231] - 1.0).abs() < 1e-3, "block {block}: beat 0.25 = 90 degrees, sin 1 = {}", s[3231]);
        assert!(s[6431].abs() < 1e-3, "block {block}: beat 0.5 = 180 degrees, sin 0 = {}", s[6431]);
    }
    let (a, b) = (takt_verlauf("takt:1", 6432, 64), takt_verlauf("takt:1", 6432, 480));
    assert!(a.iter().zip(&b).all(|(x, y)| (x - y).abs() < 1e-5), "the render must not depend on the host block length");
}

#[test]
fn takt_quelle_formen_und_periode() {
    // takt:2 is half the rate: beat 0.25 is 45 degrees and beat 0.5 is 90 degrees of a two beat period
    let s = takt_verlauf("takt:2", 6432, 128);
    assert!((s[3231] - 0.5f32.sqrt()).abs() < 1e-3 && (s[6431] - 1.0).abs() < 1e-3, "{} {}", s[3231], s[6431]);
    // saw: -1 at the start of the period, 0 at half, triangle: -1, 1 at half
    let saege = takt_verlauf("takt:1:saege", 6432, 128);
    assert!((saege[31] + 1.0).abs() < 1e-3 && saege[6431].abs() < 1e-3, "{} {}", saege[31], saege[6431]);
    let dreieck = takt_verlauf("takt:1:dreieck", 6432, 128);
    assert!((dreieck[31] + 1.0).abs() < 1e-3 && (dreieck[6431] - 1.0).abs() < 1e-3, "{} {}", dreieck[31], dreieck[6431]);
    let quadrat = takt_verlauf("takt:1:quadrat", 6432, 128);
    assert!((quadrat[31] - 1.0).abs() < 1e-3 && (quadrat[6431] + 1.0).abs() < 1e-3, "{} {}", quadrat[31], quadrat[6431]);
    // explicit sinus is the default
    assert_eq!(takt_verlauf("takt:1:sinus", 700, 64), takt_verlauf("takt:1", 700, 64));
}

#[test]
fn takt_quelle_ist_eine_szenenquelle_und_fehler_sind_klar() {
    let szene = |q: &str| format!(r#"{{"quelle":"{q}","ziel":"q.g1","tiefe":1,"ebene":"szene"}}"#);
    assert!(uebersetze(&graph_neu(&szene("takt:4:saege")), SR).is_ok(), "takt is a scene source");
    for schlecht in ["takt:0", "takt:-1", "takt:257", "takt:", "takt:abc", "takt:1:rauschen", "takt:1:saege:x", "takt:1e2", "takt:nan"] {
        let e = uebersetze(&graph_takt(schlecht), SR).err().unwrap_or_else(|| panic!("{schlecht} must be refused")).to_string();
        assert!(e.contains("takt"), "{schlecht}: {e}");
    }
}
