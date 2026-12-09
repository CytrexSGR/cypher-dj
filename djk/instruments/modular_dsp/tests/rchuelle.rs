//! `rchuelle`: one-pole RC envelope with legato detection (spec 6.1 rows 3 and 4).
//!   3. decay: e^(-t/tau) within +-5 % at the two ends of the knob (tau = 12.32 ms and 1.41232 s), attack = one sample.
//!   4. modes and legato: ASR holds at 1 while the gate is high and releases with tau, tau >= RC_HALTEN holds for ever (drone), decay mode
//!      falls with the gate high, a `trig` on a high gate gives no new attack, a `trig` after one low sample does, a `tau` change continues
//!      from the current value.
//! Graph level: a voice product `saege * rchuelle` is a valid graph and wires `legato`.
//! Run: cargo test -p baukasten_dsp --test rchuelle -- --nocapture
use baukasten_dsp::rchuelle::{RcHuelle, RC_HALTEN, RC_SCHNITT};
use baukasten_dsp::uebersetze;

const SR: f32 = 48_000.0;
/// both ends of the Decay knob: tau = (2.2 k + 250 k x) * 5.6 uF, x = 0 and 1
const TAU_LO: f32 = 0.01232;
const TAU_HI: f32 = 1.41232;

/// `n` samples with constant inputs; (aus, legato) per sample
fn lauf(e: &mut RcHuelle, n: usize, gate: f32, trig_erste: f32, tau: f32) -> Vec<(f32, f32)> {
    (0..n).map(|i| e.schritt(gate, if i == 0 { trig_erste } else { 0.0 }, tau)).collect()
}

fn abfall_pruefen(tau: f32) {
    let mut e = RcHuelle::neu(SR, 1);
    let y = lauf(&mut e, (6.0 * tau * SR) as usize, 0.0, 1.0, tau);
    assert_eq!(y[0].0, 1.0, "attack is one sample: the output is 1 at the trigger sample");
    for mal in [0.5f32, 1.0, 2.0, 3.0] {
        let n = (mal * tau * SR) as usize;
        let soll = (-mal as f64).exp();
        let ist = y[n].0 as f64;
        assert!((ist / soll - 1.0).abs() < 0.05, "tau {tau} at {mal} tau: {ist} against {soll}");
    }
    // T90 = 2.303 tau
    let t90 = y.iter().position(|v| v.0 < 0.1).unwrap() as f64 / SR as f64;
    assert!((t90 / (2.302_585 * tau as f64) - 1.0).abs() < 0.05, "T90 {t90} s for tau {tau}");
}

#[test]
fn abfall_folgt_e_hoch_minus_t_durch_tau_an_beiden_reglerenden() {
    abfall_pruefen(TAU_LO);
    abfall_pruefen(TAU_HI);
}

#[test]
fn asr_bleibt_bei_eins_solange_das_gate_steht_und_loest_mit_tau() {
    let mut e = RcHuelle::neu(SR, 0);
    let halten = lauf(&mut e, 48_000, 1.0, 1.0, 0.05);
    assert!(halten.iter().all(|v| v.0 == 1.0), "ASR must sit at 1 while the gate is high");
    let los = lauf(&mut e, 12_000, 0.0, 0.0, 0.05);
    // the first sample after the gate fell is already one step below 1
    assert!(los[0].0 < 1.0 && los[0].0 > 0.99, "{}", los[0].0);
    let n = (0.05 * SR) as usize;
    assert!((los[n].0 as f64 / (-1.0f64).exp() - 1.0).abs() < 0.05, "one tau after the release: {}", los[n].0);
}

#[test]
fn tau_ab_halten_haelt_fuer_immer_die_drohne() {
    let mut e = RcHuelle::neu(SR, 0);
    lauf(&mut e, 100, 1.0, 1.0, RC_HALTEN);
    let danach = lauf(&mut e, 10 * 48_000, 0.0, 0.0, RC_HALTEN);
    assert!(danach.iter().all(|v| v.0 == 1.0), "the drone setting must not decay");
}

#[test]
fn decay_modus_faellt_auch_bei_hohem_gate() {
    let mut e = RcHuelle::neu(SR, 1);
    let y = lauf(&mut e, 4_800, 1.0, 1.0, 0.02);
    assert!(y[4_799].0 < 0.01, "decay-only mode must fall with the gate high: {}", y[4_799].0);
    // and it never rises again without a trigger
    assert!(y.windows(2).all(|w| w[1].0 <= w[0].0));
}

#[test]
fn trig_bei_hohem_gate_ist_legato_ohne_neuen_attack() {
    // decay mode: the filter envelope keeps falling through a legato note
    let mut e = RcHuelle::neu(SR, 1);
    let a = lauf(&mut e, 2_400, 1.0, 1.0, 0.1);
    assert_eq!(a[0].1, 0.0, "the first note is not legato");
    let vor = a[2_399].0;
    let (aus, legato) = e.schritt(1.0, 1.0, 0.1);
    assert_eq!(legato, 1.0);
    assert!(aus < vor, "no new attack on a legato trigger: {aus} after {vor}");
    // ASR: the plateau stays at 1
    let mut v = RcHuelle::neu(SR, 0);
    lauf(&mut v, 100, 1.0, 1.0, 0.1);
    let (aus, legato) = v.schritt(1.0, 1.0, 0.1);
    assert_eq!((aus, legato), (1.0, 1.0));
    // legato stays 1 while the note holds, until the next non-legato note
    for _ in 0..1000 { assert_eq!(v.schritt(1.0, 0.0, 0.1).1, 1.0); }
}

#[test]
fn legato_im_decay_modus_haengt_am_gate_nicht_an_der_huelle() {
    // the decay has fallen to exactly 0 while the note is still held: a trigger on the high gate is still legato
    let mut e = RcHuelle::neu(SR, 1);
    let a = lauf(&mut e, SR as usize, 1.0, 1.0, TAU_LO);
    assert_eq!(a[SR as usize - 1].0, 0.0, "the decay is spent after 1 s at tau 12 ms");
    let (aus, legato) = e.schritt(1.0, 1.0, TAU_LO);
    assert_eq!((aus, legato), (0.0, 1.0), "legato 1, no new attack");
    // legato holds as long as the note does
    for _ in 0..100 { assert_eq!(e.schritt(1.0, 0.0, TAU_LO).1, 1.0); }
    // with the gate low and the envelope at 0 the voice may sleep: legato is 0 again
    assert_eq!(e.schritt(0.0, 0.0, TAU_LO), (0.0, 0.0));
}

#[test]
fn trig_nach_einem_tiefen_gate_sample_ist_ein_neuer_attack() {
    for modus in [0u8, 1] {
        let mut e = RcHuelle::neu(SR, modus);
        lauf(&mut e, 2_400, 1.0, 1.0, 0.1);
        // legato note first, so `legato` is 1
        assert_eq!(e.schritt(1.0, 1.0, 0.1).1, 1.0);
        // one sample of low gate, then a trigger on a high gate
        e.schritt(0.0, 0.0, 0.1);
        let (aus, legato) = e.schritt(1.0, 1.0, 0.1);
        assert_eq!(aus, 1.0, "modus {modus}: a new attack");
        assert_eq!(legato, 0.0, "modus {modus}: not legato after a gap");
    }
}

#[test]
fn gate_flanke_ohne_trig_oeffnet_die_asr_huelle() {
    let mut e = RcHuelle::neu(SR, 0);
    assert_eq!(e.schritt(0.0, 0.0, 0.1), (0.0, 0.0));
    assert_eq!(e.schritt(1.0, 0.0, 0.1).0, 1.0);
}

#[test]
fn tau_aenderung_waehrend_des_abfalls_springt_nicht() {
    let mut e = RcHuelle::neu(SR, 1);
    let y = lauf(&mut e, 2_400, 0.0, 1.0, 0.5);
    let vor = y[2_399].0;
    let (nach, _) = e.schritt(0.0, 0.0, 0.01);
    assert!(nach <= vor && nach > vor * 0.9, "a tau change must continue from the current value: {vor} then {nach}");
    // the new tau now rules the fall
    let rest = lauf(&mut e, (0.01 * SR) as usize, 0.0, 0.0, 0.01);
    let ende = rest.last().unwrap().0;
    assert!((ende / nach / (-1.0f32).exp() - 1.0).abs() < 0.06, "after one new tau: {nach} -> {ende}");
}

#[test]
fn die_huelle_rastet_bei_exakt_null_ein_und_bleibt_dort() {
    let mut e = RcHuelle::neu(SR, 0);
    lauf(&mut e, 10, 1.0, 1.0, TAU_LO);
    let y = lauf(&mut e, 48_000, 0.0, 0.0, TAU_LO);
    assert_eq!(y[47_999], (0.0, 0.0), "the release must snap to exactly 0 (below {RC_SCHNITT}), else a sleeping voice never rests");
    // the legato output rests with it
    let mut l = RcHuelle::neu(SR, 0);
    lauf(&mut l, 10, 1.0, 1.0, TAU_LO);
    l.schritt(1.0, 1.0, TAU_LO);
    assert_eq!(lauf(&mut l, 48_000, 0.0, 0.0, TAU_LO)[47_999], (0.0, 0.0));
}

#[test]
fn zuruecksetzen_loescht_zustand_und_legato() {
    let mut e = RcHuelle::neu(SR, 0);
    lauf(&mut e, 10, 1.0, 1.0, 0.1);
    e.schritt(1.0, 1.0, 0.1);
    e.zuruecksetzen();
    // after the reset a trigger on a (new) high gate is a first note, not legato
    assert_eq!(e.schritt(1.0, 1.0, 0.1), (1.0, 0.0));
}

#[test]
fn ungueltige_eingaenge_geben_nie_nan_und_nie_panik() {
    for modus in [0u8, 1] {
        let mut e = RcHuelle::neu(SR, modus);
        let faelle = [
            (f32::NAN, f32::NAN, f32::NAN),
            (1.0, 1.0, 0.0),
            (1.0, 1.0, -3.0),
            (0.0, 0.0, f32::INFINITY),
            (1.0, 0.0, f32::NEG_INFINITY),
            (0.0, 1.0, 1e-30),
        ];
        for (g, t, u) in faelle {
            for _ in 0..100 {
                let (a, l) = e.schritt(g, t, u);
                assert!(a.is_finite() && (0.0..=1.0).contains(&a) && (l == 0.0 || l == 1.0), "{a} {l} for {g} {t} {u}");
            }
        }
    }
}

#[test]
fn saege_mal_rchuelle_ist_ein_gueltiger_graph() {
    let g = r#"{"format":"baukasten/2","name":"t","stimmen":2,"knoten":[
        {"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"rchuelle","tau":0.05,"modus":0},{"id":"vca","art":"mul"},{"id":"o","art":"ausgang"}],
        "kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},
        {"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}]}"#;
    let mut p = uebersetze(g, SR).expect("graph");
    p.note_an(45, 0.8);
    let laut = (0..4_800).map(|_| p.sample_stereo().0.abs()).fold(0.0f32, f32::max);
    assert!(laut > 0.05, "the voice must sound: {laut}");
    p.note_aus(45);
    let rest = (0..96_000).map(|_| p.sample_stereo().0.abs()).last().unwrap();
    assert_eq!(rest, 0.0, "the release must run out to exactly 0");
}
