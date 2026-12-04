//! Knob folding (src/programm/falten.rs): the `regler` steps leave the per-sample loop, their slots are written when a knob
//! changes. Folded and `setze_falten(false)` (every node evaluated at the start of every sample) must give the same bits for every
//! example graph and the TAKT reference voice: knobs set once, knobs gliding as the host does, a reset in the middle, a `wahl`
//! switching a branch that holds a `regler` node. And a knob moved between two samples acts at that very sample.
mod render_hilfe;
use baukasten_dsp::Programm;
use render_hilfe::*;

fn gleich(a: &[f32], b: &[f32]) -> bool { a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits()) }

/// the script of `render_hilfe`, with the folding on or off
fn einmal(json: &str, knopf: Option<f32>, falten: bool) -> Vec<f32> {
    let mut p = lade(json).unwrap();
    p.setze_falten(falten);
    spiele(&mut p, knopf)
}

/// One script step: `n` samples; before each sample `setze` may move knobs; `reset_bei` forces `zuruecksetzen` before that sample.
fn lauf(p: &mut Programm, samples: usize, reset_bei: Option<usize>, mut setze: impl FnMut(&mut Programm, usize)) -> Vec<f32> {
    p.setze_takt(0.0, 2.0 / SR as f64);
    let mut aus = Vec::with_capacity(2 * samples);
    for n in [45u8, 52, 57, 61] { p.note_an(n, 0.8); }
    for i in 0..samples {
        if i == 4_000 { p.note_aus(52); }
        if i == 7_000 { p.note_an(66, 1.0); }
        if reset_bei == Some(i) { p.zuruecksetzen(); }
        setze(p, i);
        if p.hat_eingang() {
            let x = ((i as f32) * 0.05).sin() * 0.5;
            p.setze_eingang(x, x);
        }
        let (l, r) = p.sample_stereo();
        aus.push(l);
        aus.push(r);
    }
    aus
}

/// knobs 1..8 glide with a per-sample one-pole towards a target that changes every 3000 samples (the host smooths this way)
fn gleiten(json: &str, falten: bool, reset_bei: Option<usize>) -> Vec<f32> {
    let mut p = lade(json).unwrap();
    p.setze_falten(falten);
    let ziele = [0.0f32, 1.0, 0.25, 0.75, 0.5, 0.9];
    let mut ist = [0.5f32; 8];
    lauf(&mut p, 12_000, reset_bei, |p, i| {
        for k in 0..8 {
            let ziel = ziele[(i / 3_000 + k) % ziele.len()];
            ist[k] += (ziel - ist[k]) * 0.002;
            p.setze_regler(k + 1, ist[k]);
        }
    })
}

fn alle_graphen() -> Vec<(String, String)> {
    let mut v = graphen();
    let takt = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/daten/takt-stimme-referenz.json")).unwrap();
    v.push(("takt-stimme-referenz-2".into(), takt.replacen("\"stimmen\": 1,", "\"stimmen\": 2,", 1)));
    v.push(("takt-stimme-referenz".into(), takt));
    v
}

#[test]
fn knoepfe_einmal_gesetzt_sind_bitgleich() {
    for (name, json) in alle_graphen() {
        for e in EINSTELLUNGEN {
            assert!(gleich(&einmal(&json, e, true), &einmal(&json, e, false)), "{name} knobs {e:?}: folded output differs");
        }
    }
}

#[test]
fn gleitende_knoepfe_sind_bitgleich() {
    for (name, json) in alle_graphen() {
        assert!(gleich(&gleiten(&json, true, None), &gleiten(&json, false, None)), "{name}: gliding knobs differ");
    }
}

#[test]
fn reset_mitten_im_lauf_ist_bitgleich() {
    for (name, json) in alle_graphen() {
        let (a, b) = (gleiten(&json, true, Some(5_000)), gleiten(&json, false, Some(5_000)));
        assert!(gleich(&a, &b), "{name}: output after zuruecksetzen differs");
    }
}

/// a `regler` node (k2) that only the selected branch reads; k1 switches the `wahl` twice
const ZWEIG: &str = r#"{"format":"baukasten/2","name":"rz","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},
{"id":"k1","art":"regler","nr":1,"min":0,"max":1},{"id":"k2","art":"regler","nr":2,"min":0.1,"max":0.9,"mitte":0.3},
{"id":"w","art":"wahl","n":2,"norm":1,"blende":0},{"id":"c1","art":"mul"},{"id":"c2","art":"mul","b":0.7},{"id":"o","art":"ausgang"}],
"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"k1.aus","nach":"w.wahl"},{"von":"s.aus","nach":"c1.a"},{"von":"k2.aus","nach":"c1.b"},
{"von":"c1.aus","nach":"w.e1"},{"von":"s.aus","nach":"c2.a"},{"von":"c2.aus","nach":"w.e2"},{"von":"w.aus","nach":"o.x"}]}"#;

#[test]
fn wahl_schaltet_zweig_mit_regler() {
    let lauf_mit = |falten: bool| {
        let mut p = lade(ZWEIG).unwrap();
        p.setze_falten(falten);
        lauf(&mut p, 6_000, None, |p, i| {
            if i == 0 { p.setze_regler(1, 0.0); }
            if i == 1_500 { p.setze_regler(1, 1.0); }
            if i == 3_000 { p.setze_regler(2, 0.8); }
            if i == 4_500 { p.setze_regler(1, 0.0); }
        })
    };
    let (a, b) = (lauf_mit(true), lauf_mit(false));
    assert!(gleich(&a, &b), "branch with a regler node differs");
    assert!(a.iter().any(|v| *v != 0.0), "the graph must make sound");
}

/// k1 scales the saw: 0 until sample 100, then 1. The saw does not depend on the knob, so from sample 100 on the output is the
/// run with k1 = 1 throughout, and before it silence: the knob acts at the sample it was set, not one later or earlier.
const REGELT: &str = r#"{"format":"baukasten/2","name":"rs","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},
{"id":"k","art":"regler","nr":1,"min":0,"max":1},{"id":"m","art":"mul"},{"id":"o","art":"ausgang"}],
"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"m.a"},{"von":"k.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}]}"#;

#[test]
fn knopf_zwischen_zwei_samples_wirkt_im_naechsten_sample() {
    for falten in [true, false] {
        let lauf_mit = |bei: Option<usize>| {
            let mut p = lade(REGELT).unwrap();
            p.setze_falten(falten);
            lauf(&mut p, 400, None, |p, i| {
                if i == 0 { p.setze_regler(1, if bei.is_some() { 0.0 } else { 1.0 }); }
                if Some(i) == bei { p.setze_regler(1, 1.0); }
            })
        };
        let (spaet, voll) = (lauf_mit(Some(100)), lauf_mit(None));
        assert!(spaet[..2 * 100].iter().all(|v| *v == 0.0), "falten {falten}: sound before the knob moved");
        assert!(gleich(&spaet[2 * 100..], &voll[2 * 100..]), "falten {falten}: knob did not act at the sample it was set");
        assert!(voll[2 * 100..].iter().any(|v| *v != 0.0));
    }
}

#[test]
fn regler_kostet_nichts() {
    for (name, json) in alle_graphen() {
        let n_regler = json.matches("\"art\": \"regler\"").count() + json.matches("\"art\":\"regler\"").count();
        let mut p = lade(&json).unwrap();
        let gefaltet = p.schritte_je_sample();
        p.setze_falten(false);
        let ungefaltet = p.schritte_je_sample();
        assert_eq!(ungefaltet - gefaltet, n_regler, "{name}: steps per sample must drop by the number of regler nodes");
    }
}

/// `k` (knob 1, value 1) feeds `m1` inside the branch of `w` over a DELAYED edge; `ks` (knob 2) selects the branch
const VERZ: &str = r#"{"format":"baukasten/2","name":"rv","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},
{"id":"k","art":"regler","nr":1,"min":0,"max":1},{"id":"ks","art":"regler","nr":2,"min":0,"max":1},
{"id":"w","art":"wahl","n":2,"norm":1,"blende":0},{"id":"m1","art":"mul"},{"id":"c2","art":"mul","b":0.7},{"id":"o","art":"ausgang"}],
"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"ks.aus","nach":"w.wahl"},{"von":"s.aus","nach":"m1.a"},
{"von":"k.aus","nach":"m1.b","verzoegerung":1},{"von":"m1.aus","nach":"w.e1"},{"von":"s.aus","nach":"c2.a"},
{"von":"c2.aus","nach":"w.e2"},{"von":"w.aus","nach":"o.x"}]}"#;

#[test]
fn verzoegerte_kante_aus_regler_sieht_nach_dem_wiedereintritt_null() {
    let mut p = lade(VERZ).unwrap();
    assert!(!p.zweige_info().is_empty(), "the graph must have a branch");
    // branch 1 runs from the start, is off for samples 1000..2000, runs again from sample 2000
    let x = lauf(&mut p, 2_100, None, |p, i| {
        if i == 0 { p.setze_regler(1, 1.0); p.setze_regler(2, 0.0); }
        if i == 1_000 { p.setze_regler(2, 1.0); }
        if i == 2_000 { p.setze_regler(2, 0.0); }
    });
    let links = |i: usize| x[2 * i];
    assert_ne!(links(500), 0.0, "branch running: the delayed knob value is 1 after the first sample");
    assert_ne!(links(1_500), 0.0, "the other branch sounds");
    // the branch slots and `vorher` are zeroed on re-entry: the delayed input is 0 in the first sample
    assert_eq!(links(2_000), 0.0, "first sample after re-entry must read 0 over the delayed edge");
    assert_ne!(links(2_005), 0.0, "later samples see the knob value");
}

#[test]
fn regler_mit_verzoegerter_kante_bleibt_ein_schritt_die_anderen_werden_gefaltet() {
    let mut p = lade(VERZ).unwrap();
    let gefaltet = p.schritte_je_sample();
    p.setze_falten(false);
    // `ks` (undelayed) is folded, `k` (delayed edge) stays a step: only one node is evaluated per sample by the reference
    assert_eq!(p.schritte_je_sample() - gefaltet, 1);
    let mut q = lade(ZWEIG).unwrap();
    let g = q.schritte_je_sample();
    q.setze_falten(false);
    assert_eq!(q.schritte_je_sample() - g, 2, "regler with only undelayed edges are folded");
}
