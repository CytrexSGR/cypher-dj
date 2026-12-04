//! The two equaliser devices on the `eq` block: `fx-eq4` and `fx-eq-pult`. Gain at a probe frequency is measured with a steady sine
//! through the graph, with the knobs set the way the panel sets them (0..1 positions).
use baukasten_dsp::{uebersetze, Programm};
use std::f64::consts::PI;

const SR: f64 = 48_000.0;

fn lade(json: &str) -> Programm {
    uebersetze(json, SR as f32).unwrap_or_else(|e| panic!("{e:?}"))
}

/// dB gain at `f` (left channel), after 0.6 s of settling, measured over 0.5 s with a Hann window
fn gain_db(p: &mut Programm, f: f64) -> f64 {
    let w = 2.0 * PI * f / SR;
    let (vor, n) = (28_800usize, 24_000usize);
    let (mut a, mut b, mut cw) = (0.0, 0.0, 0.0);
    for i in 0..vor + n {
        let x = (w * i as f64).sin() as f32 * 0.25;
        p.setze_eingang(x, x);
        let (y, _) = p.sample_stereo();
        if i >= vor {
            let k = i - vor;
            let win = 0.5 - 0.5 * (2.0 * PI * k as f64 / n as f64).cos();
            let (s, c) = (w * i as f64).sin_cos();
            a += win * y as f64 * s;
            b += win * y as f64 * c;
            cw += win;
        }
    }
    20.0 * ((a * a + b * b).sqrt() * 2.0 / cw / 0.25).log10()
}

/// fx-eq-pult as the page loads it: the four gain knobs sit at 0 dB (panel default; the graph itself keeps the 0.5 fill of every effect graph)
fn pult() -> Programm {
    let mut p = lade(PULT);
    for nr in [2, 3, 5, 8] {
        p.setze_regler(nr, 0.0);
    }
    p
}

const EQ4: &str = include_str!("../demos/fx-eq4.json");
const PULT: &str = include_str!("../demos/fx-eq-pult.json");

#[test]
fn eq4_ist_flach_und_hat_keine_latenz() {
    let mut p = lade(EQ4);
    assert_eq!(p.latenz(), 0);
    for f in [50.0, 200.0, 1000.0, 4000.0, 12_000.0] {
        let g = gain_db(&mut p, f);
        assert!(g.abs() < 0.05, "default fx-eq4 must be flat, {g:.3} dB at {f} Hz");
    }
}

#[test]
fn eq4_baender_wirken_an_ihrer_stelle() {
    // (gain knob, frequency knob, probe frequency of the band's default centre, expected sign)
    // default centres: low shelf 100 Hz, low mid 400 Hz, high mid 2.5 kHz, high shelf 8 kHz; gain knob 1.0 is +18 dB, 0.0 is -18 dB
    for (g_knob, f_hz, probe_fern, name) in [(2usize, 100.0, 5000.0, "low shelf"), (5, 400.0, 5000.0, "low mid bell"), (8, 2500.0, 150.0, "high mid bell"), (11, 8000.0, 150.0, "high shelf")] {
        let mut p = lade(EQ4);
        p.setze_regler(g_knob, 1.0);
        let nah = gain_db(&mut p, f_hz);
        let fern = gain_db(&mut p, probe_fern);
        println!("MESS fx_eq4 {name}: {nah:.2} dB at {f_hz} Hz, {fern:.2} dB at {probe_fern} Hz (knob +18 dB)");
        // a shelf sits at +9 dB at its corner (half of the gain), a bell at +18 dB
        let soll = if name.contains("shelf") { 9.0 } else { 18.0 };
        assert!((nah - soll).abs() < 0.5, "{name}: {nah:.2} dB at the centre, expected about {soll}");
        assert!(fern.abs() < 3.0, "{name}: {fern:.2} dB far away, the band leaks");
        p.setze_regler(g_knob, 0.0);
        assert!(gain_db(&mut p, f_hz) < -soll + 0.5, "{name}: cut");
    }
}

#[test]
fn eq4_frequenz_und_q_knopf_verschieben_das_band() {
    let mut p = lade(EQ4);
    p.setze_regler(5, 1.0); // low mid +18 dB
    p.setze_regler(4, 1.0); // frequency knob to the top: 2.5 kHz
    let oben = gain_db(&mut p, 2500.0);
    let unten = gain_db(&mut p, 400.0);
    assert!(oben > 15.0 && unten < 6.0, "band must have moved to 2.5 kHz: {oben:.1} dB there, {unten:.1} dB at 400 Hz");
    p.setze_regler(6, 1.0); // Q to the top: narrower
    let eng = gain_db(&mut p, 1500.0);
    p.setze_regler(6, 0.0);
    let breit = gain_db(&mut p, 1500.0);
    assert!(breit > eng + 3.0, "lower Q must be broader: {breit:.1} dB against {eng:.1} dB at 1.5 kHz");
}

#[test]
fn pult_ist_flach_und_boost_plus_cut_gibt_die_pultec_form() {
    let mut p = pult();
    assert_eq!(p.latenz(), 0);
    for f in [40.0, 400.0, 3000.0, 12_000.0] {
        let g = gain_db(&mut p, f);
        assert!(g.abs() < 0.05, "default fx-eq-pult must be flat, {g:.3} dB at {f} Hz");
    }
    // the classic trick: boost and cut at the same corner do not cancel, because the cut shelf is steeper (Q 0.9 against 0.55):
    // a dip below the corner and a gentle bump above it
    let mut p = pult();
    p.setze_regler(2, 1.0);
    let (b40, b300) = (gain_db(&mut p, 40.0), gain_db(&mut p, 300.0));
    p.setze_regler(3, 1.0);
    let (bc40, bc300) = (gain_db(&mut p, 40.0), gain_db(&mut p, 300.0));
    println!("MESS fx_eq_pult low shelf at 60 Hz, boost 15 dB: 40 Hz {b40:.2}, 300 Hz {b300:.2}; boost and cut both 15 dB: 40 Hz {bc40:.2}, 300 Hz {bc300:.2}");
    assert!(b40 > 10.0, "boost alone: {b40:.2} dB at 40 Hz");
    assert!(bc40 < -1.5, "boost and cut together dip below the corner: {bc40:.2} dB at 40 Hz");
    assert!(bc300 > b300 + 0.1 && bc300 > 0.4, "and bump above it: {bc300:.2} against {b300:.2} dB at 300 Hz");
    // high side
    let mut p = pult();
    p.setze_regler(5, 1.0);
    let hb = gain_db(&mut p, 8000.0);
    assert!(hb > 13.0, "high boost 15 dB at its 8 kHz centre: {hb:.2}");
    p.setze_regler(5, 0.0);
    p.setze_regler(8, 1.0);
    let hc = gain_db(&mut p, 16_000.0);
    assert!(hc < -10.0, "high cut: {hc:.2} dB at 16 kHz");
}

#[test]
fn bandbreite_knopf_wirkt() {
    let mut p = pult();
    p.setze_regler(5, 1.0);
    p.setze_regler(6, 0.0); // narrow
    let eng = gain_db(&mut p, 12_000.0);
    p.setze_regler(6, 1.0); // broad
    let breit = gain_db(&mut p, 12_000.0);
    assert!(breit > eng + 3.0, "broad {breit:.2} dB against narrow {eng:.2} dB at 12 kHz");
}
