//! The `note` block's `mod` output (keys slice): the host's mod wheel 0..1 on every voice lane. Each test names the mutation that
//! turns it red.
use baukasten_dsp::{uebersetze, Programm};

const SR: f32 = 48_000.0;

fn graph(knoten: &str, kanten: &str) -> String {
    format!(r#"{{"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{knoten}],"kanten":[{kanten}]}}"#)
}

/// `mod` straight to the output (gate-less: it carries the wheel on all lanes, sounding or not).
fn direkt() -> Programm {
    uebersetze(&graph(r#"{"id":"n","art":"note"},{"id":"o","art":"ausgang"}"#, r#"{"von":"n.mod","nach":"o.x"}"#), SR).unwrap()
}

/// A saw through the note's pitch, no use of `mod`: the pre-existing kind of graph.
fn saege() -> Programm {
    uebersetze(
        &graph(r#"{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"o","art":"ausgang"}"#,
               r#"{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"o.x"}"#),
        SR,
    )
    .unwrap()
}

/// Mutation: drop the `modrad` write in `Schritt::Note` -> the output stays 0 and the 0.5 check fails.
#[test]
fn wheel_reaches_the_mod_output_on_every_voice() {
    let mut p = direkt();
    p.note_an(60, 1.0);
    p.note_an(64, 1.0);
    assert_eq!(p.sample_stereo(), (0.0, 0.0), "wheel at rest = 0");
    p.setze_mod(0.25);
    // both lanes carry 0.25 (the output block sums the lanes in use: 2 x wheel)
    assert_eq!(p.sample_stereo(), (0.5, 0.5));
    p.setze_mod(1.0);
    assert_eq!(p.sample_stereo(), (2.0, 2.0));
}

/// Mutation: remove the clamp or the NaN guard in `setze_mod`.
#[test]
fn out_of_range_is_clamped_and_nan_ignored() {
    let mut p = direkt();
    p.note_an(60, 1.0);
    p.setze_mod(5.0);
    assert_eq!(p.sample_stereo(), (2.0, 2.0), "clamped to 1 on both lanes");
    p.setze_mod(-3.0);
    assert_eq!(p.sample_stereo(), (0.0, 0.0));
    p.setze_mod(0.5);
    p.setze_mod(f32::NAN);
    assert_eq!(p.sample_stereo(), (1.0, 1.0), "NaN leaves 0.5 in force");
}

/// Mutation: drop `self.modrad = 0.0` from `zuruecksetzen`.
#[test]
fn reset_returns_the_wheel_to_rest() {
    let mut p = direkt();
    p.note_an(60, 1.0);
    p.setze_mod(0.8);
    p.zuruecksetzen();
    p.note_an(60, 1.0);
    assert_eq!(p.sample_stereo(), (0.0, 0.0));
}

/// A graph that does not read `mod` renders bit for bit the same whatever the wheel does: the new output costs the old graphs
/// nothing, and the wheel at 0 equals a program that never heard of it.
#[test]
fn graph_without_mod_is_bit_identical_whatever_the_wheel() {
    let render = |wheel: Option<f32>| -> Vec<u32> {
        let mut p = saege();
        if let Some(w) = wheel {
            p.setze_mod(w);
        }
        p.note_an(57, 0.8);
        (0..2000).map(|_| p.sample().to_bits()).collect()
    };
    let nie = render(None);
    assert!(nie.iter().any(|b| f32::from_bits(*b).abs() > 0.01), "the saw sounds");
    assert_eq!(nie, render(Some(0.0)));
    assert_eq!(nie, render(Some(1.0)));
}
