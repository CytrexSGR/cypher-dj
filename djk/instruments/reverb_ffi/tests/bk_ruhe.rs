//! Insert stage sleep: `cypher_bk_ruhe` gives the bound once per loaded graph (0 = must run in every block), `cypher_bk_innere_spitze`
//! the inner peak after every block, `cypher_bk_schlaf_vorbei` tells the device how long it slept.
use hall_ffi::baukasten::*;
use std::ffi::CString;

fn neu(json: &str) -> *mut CypherBk {
    let c = CString::new(json).unwrap();
    let mut fehler = [0 as std::ffi::c_char; 256];
    cypher_bk_neu(c.as_ptr(), 48_000.0, fehler.as_mut_ptr(), fehler.len())
}

const DELAY: &str = r#"{"format":"baukasten/2","name":"d","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"o","art":"ausgang"},{"id":"d","art":"delay","max":1000,"zeit":300,"fb":0}],
"kanten":[{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]}"#;
const OSZ: &str = r#"{"format":"baukasten/2","name":"o","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"o","art":"ausgang"},{"id":"s","art":"sinus"}],
"kanten":[{"von":"s.aus","nach":"o.l"},{"von":"e.r","nach":"o.r"}]}"#;

#[test]
fn ruhe_liefert_die_grenze_je_graph() {
    let h = neu(DELAY);
    assert!(!h.is_null());
    assert_eq!(cypher_bk_ruhe(h), 65_536);
    cypher_bk_frei(h);
    let h = neu(OSZ);
    assert!(!h.is_null());
    assert_eq!(cypher_bk_ruhe(h), 0, "an oscillator on the output must never sleep");
    cypher_bk_frei(h);
}

#[test]
fn ruhe_null_zeiger_ist_harmlos() {
    assert_eq!(cypher_bk_ruhe(std::ptr::null()), 0);
}

const ECHO_FB: &str = r#"{"format":"baukasten/2","name":"d","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"o","art":"ausgang"},{"id":"k","art":"regler","nr":1,"min":0,"max":1,"vorgabe":0},{"id":"d","art":"delay","max":200,"zeit":100,"fb":0.9,"daempf":0}],
"kanten":[{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"k.aus","nach":"d.mix"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]}"#;

fn block(h: *mut CypherBk, ein: &[f32]) -> (Vec<f32>, Vec<f32>) {
    let (mut l, mut r) = (vec![0.0f32; ein.len()], vec![0.0f32; ein.len()]);
    let rc = cypher_bk_effekt(h, ein.as_ptr(), ein.as_ptr(), l.as_mut_ptr(), r.as_mut_ptr(), ein.len());
    assert_eq!(rc, 0);
    (l, r)
}

#[test]
fn innere_spitze_null_zeiger_ist_harmlos() {
    assert_eq!(cypher_bk_innere_spitze(std::ptr::null_mut()), 0.0);
    cypher_bk_schlaf_vorbei(std::ptr::null_mut(), 123_456);
}

#[test]
fn innere_spitze_sieht_die_schleife_bei_stillem_ausgang() {
    let h = neu(ECHO_FB);
    assert!(!h.is_null());
    let mut impuls = vec![0.0f32; 256];
    impuls[0] = 0.5;
    block(h, &impuls);
    let erste = cypher_bk_innere_spitze(h);
    assert!(erste >= 0.5, "the block wrote the impulse into the loop: {erste}");
    assert_eq!(cypher_bk_innere_spitze(h), 0.0, "reading starts over");
    // mix 0: the output is silent while the loop rings, the inner peak says so
    let still = vec![0.0f32; 256];
    for _ in 0..200 {
        let (l, r) = block(h, &still);
        let aus = l.iter().chain(&r).fold(0.0f32, |m, v| m.max(v.abs()));
        let innen = cypher_bk_innere_spitze(h);
        if aus == 0.0 && innen > 1e-3 { cypher_bk_frei(h); return; }
    }
    cypher_bk_frei(h);
    panic!("no block with a silent output and a ringing loop");
}

/// A knob turned while an instrument is not computed (asleep, or reset at rest) is there at the first hit after it: a drum reads its knobs at the hit.
#[test]
fn knob_turned_while_not_computed_is_there_at_the_first_hit() {
    let json = include_str!("../../modular_dsp/demos/drums-909.json");
    let hit = |h: *mut CypherBk| {
        cypher_bk_note_an(h, 0, 36, 1.0);
        let mut peak = 0.0f32;
        for _ in 0..100 {
            let (mut l, mut r) = ([0.0f32; 256], [0.0f32; 256]);
            cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), l.len());
            peak = l.iter().fold(peak, |m, v| m.max(v.abs()));
        }
        peak
    };
    let idle = |h: *mut CypherBk| {
        for _ in 0..400 {
            let (mut l, mut r) = ([0.0f32; 256], [0.0f32; 256]);
            cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), l.len());
        }
    };
    const KICK_LEVEL: u32 = 33;
    let turned = neu(json);
    cypher_bk_regler_sofort(turned, KICK_LEVEL, 0.3);
    let target = hit(turned);
    for name in ["sleep", "rest"] {
        let h = neu(json);
        cypher_bk_regler_sofort(h, KICK_LEVEL, 1.0);
        idle(h);
        if name == "rest" {
            cypher_bk_zuruecksetzen(h); // the sink puts a stopped track at rest, then keeps reporting its knobs
        }
        cypher_bk_regler(h, KICK_LEVEL, 0.3);
        if name == "sleep" {
            cypher_bk_schlaf_vorbei(h, 48_000 * 5);
        }
        let first = hit(h);
        assert!((first - target).abs() < 0.02 * target, "{name}: first hit {first}, with the knob there {target}");
        cypher_bk_frei(h);
    }
    cypher_bk_frei(turned);
}

#[test]
fn schlaf_vorbei_ist_ohne_wirkung_auf_einen_graphen_ohne_zeit() {
    // a delay with fixed time has nothing time-driven: telling it that it slept changes no output
    let (a, b) = (neu(DELAY), neu(DELAY));
    let mut x = vec![0.0f32; 256];
    for (i, v) in x.iter_mut().enumerate() { *v = 0.3 * (i as f32 * 0.07).sin(); }
    block(a, &x);
    block(b, &x);
    cypher_bk_schlaf_vorbei(b, 1_000_000);
    let (la, ra) = block(a, &x);
    let (lb, rb) = block(b, &x);
    assert!(la.iter().zip(&lb).all(|(p, q)| (p - q).abs() < 1e-6));
    assert!(ra.iter().zip(&rb).all(|(p, q)| (p - q).abs() < 1e-6));
    cypher_bk_frei(a);
    cypher_bk_frei(b);
}
