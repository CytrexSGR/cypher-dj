//! `akzentkreis`: accent circuit of the RAWLINE voice (spec 2.3, [D4] [D5] [D6]; plan Task 1 with the execution notes R3, R4, R9).
//!   a. decay: e^(-t/tau) within +-2 % at tau 0.2 s and 2 s; an attack of 5 ms reaches 1 at 5 ms +-1 sample.
//!   b. an accented note falls with `acc_decay`, a plain one with `decay`.
//!   c. memory (spec 7.1 row 3): four accented notes 1/16 apart at 125 BPM, gate 50 %: with `sweep` = 1 the peaks of `sweep` rise strictly,
//!      peak 2 > 1.20 x peak 1 and peak 4 > 1.01 x peak 3 (R4: the 4th step sits at the physical asymptote); with `sweep` = 0 all four are equal +-1 %.
//!   d. cross-check against `rb_dsp::Stimme::sweep_ist` (R3): the RB circuit charges toward the constant 1, ours toward `meg`; with a very long
//!      `acc_decay` the `meg` stays at 1 and the two trajectories are the same circuit (147 ms / 100 ms), within 1e-3.
//!   e. pulse: 63 % of `meg` after 1.55 ms +-10 %.
//!   f. legato: no restart on a `trig` with the gate high, `legato` 1, a `trig` after one low sample restarts.
//!   g. `tor` closes after the gate time (+-1 sample, in beats at program level), not on a legato note.
//!   h. sleep: every output is exactly 0 within 15 tau after the gate fell (R9: 13 tau is not enough for the 1e-6 snap; 15 leaves a reserve).
//!   l. slide input (RAWLINE retrigger fix): wired, only a `trig` on a high gate WITH `slide` >= 0.5 is legato; without slide it is a new attack
//!      (meg, accent latch and gate time restart, `legato` 0). Unwired the block is bit-identical to the version before the input existed.
//! Run: cargo test -p baukasten_dsp --test akzentkreis -- --nocapture
use baukasten_dsp::akzentkreis::Akzentkreis;
use baukasten_dsp::uebersetze;
use rb_dsp::{StimmParams, Stimme};

const SR: f32 = 48_000.0;

#[derive(Clone, Copy, Default)]
struct P {
    akzent: f32,
    decay: f32,
    acc_decay: f32,
    sweep: f32,
    attack: f32,
    torzeit: f32,
}

const P0: P = P { akzent: 0.0, decay: 0.6, acc_decay: 0.2, sweep: 1.0, attack: 0.0, torzeit: 0.0 };

/// one sample: (meg, sweep, puls, tor, legato)
fn schritt(e: &mut Akzentkreis, gate: bool, trig: bool, p: &P) -> (f32, f32, f32, f32, f32) {
    e.schritt(gate as u8 as f32, trig as u8 as f32, p.akzent, p.decay, p.acc_decay, p.sweep, p.attack, p.torzeit)
}

/// `n` samples with the gate high, a trig on the first one
fn halte(e: &mut Akzentkreis, n: usize, p: &P) -> Vec<(f32, f32, f32, f32, f32)> {
    (0..n).map(|i| schritt(e, true, i == 0, p)).collect()
}

/// the notes of the memory test: `anzahl` notes 1/16 apart at 125 BPM, the gate `gate_anteil` of a step; per note the peak of `sweep`
fn spitzen(sweep: f32, gate_anteil: f32, anzahl: usize) -> Vec<f32> {
    let schritt_n = (60.0 / 125.0 / 4.0 * SR as f64) as usize;
    let gate_n = (schritt_n as f32 * gate_anteil) as usize;
    let p = P { akzent: 1.0, sweep, ..P0 };
    let mut e = Akzentkreis::neu(SR);
    (0..anzahl)
        .map(|_| (0..schritt_n).map(|i| schritt(&mut e, i < gate_n, i == 0, &p).1).fold(0.0f32, f32::max))
        .collect()
}

#[test]
fn a_abfall_ist_exponentiell_und_attack_linear() {
    for tau in [0.2f32, 2.0] {
        let mut e = Akzentkreis::neu(SR);
        let y = halte(&mut e, (4.0 * tau * SR) as usize, &P { decay: tau, ..P0 });
        assert_eq!(y[0].0, 1.0, "attack 0 is one sample: meg is 1 at the trigger sample");
        for mal in [0.5f32, 1.0, 2.0, 3.0] {
            let n = (mal * tau * SR) as usize;
            let (ist, soll) = (y[n].0 as f64, (-mal as f64).exp());
            assert!((ist / soll - 1.0).abs() < 0.02, "tau {tau} at {mal} tau: {ist} against {soll}");
        }
    }
    let mut e = Akzentkreis::neu(SR);
    let y = halte(&mut e, 2000, &P { attack: 0.005, ..P0 });
    let erste_eins = y.iter().position(|s| s.0 >= 1.0).expect("meg never reaches 1");
    assert!((erste_eins as i64 - 240).abs() <= 1, "attack 5 ms reaches 1 at sample {erste_eins}, expected 240 +-1");
    assert!((y[120].0 - 0.5).abs() < 0.01, "the attack is linear: half way at {}", y[120].0);
    assert!(y[1999].0 < 1.0, "after the top the decay runs");
}

#[test]
fn b_accent_nimmt_acc_decay() {
    let p = P { decay: 2.0, acc_decay: 0.2, ..P0 };
    let n = (0.2 * SR) as usize;
    let mut e = Akzentkreis::neu(SR);
    let plain = halte(&mut e, n + 1, &p)[n].0 as f64;
    let mut e = Akzentkreis::neu(SR);
    let acc = halte(&mut e, n + 1, &P { akzent: 1.0, ..p })[n].0 as f64;
    assert!((plain - (-0.1f64).exp()).abs() < 0.01, "plain note on `decay`: {plain}");
    assert!((acc - (-1.0f64).exp()).abs() < 0.01, "accented note on `acc_decay`: {acc}");
    // the accent is read at the attack: raising the input later changes nothing
    let mut e = Akzentkreis::neu(SR);
    let y: Vec<_> = (0..n + 1).map(|i| schritt(&mut e, true, i == 0, &P { akzent: if i == 0 { 0.0 } else { 1.0 }, ..p })).collect();
    assert!((y[n].0 as f64 - plain).abs() < 1e-6, "accent is latched at the attack");
}

#[test]
fn c_sweep_behaelt_seine_ladung_zwischen_noten() {
    let s = spitzen(1.0, 0.5, 4);
    assert!(s.windows(2).all(|w| w[1] > w[0]), "peaks must rise strictly: {s:?}");
    assert!(s[1] > s[0] * 1.20, "peak 2 {} must be above 1.20 x peak 1 {}", s[1], s[0]);
    assert!(s[3] > s[2] * 1.01, "peak 4 {} must be above 1.01 x peak 3 {}", s[3], s[2]);
    let z = spitzen(0.0, 0.5, 4);
    assert!(z.iter().all(|v| (v / z[0] - 1.0).abs() < 0.01), "sweep 0: four equal peaks: {z:?}");
    assert!(z[0] > 0.5, "sweep 0 follows meg closely, so the peak is high: {z:?}");
}

#[test]
fn d_gegenprobe_gegen_die_rb_schaltung() {
    // RB circuit: charge toward 1 with tau 147 ms while an accented note is held, discharge with 100 ms otherwise. Ours with sweep = 1 has
    // 2 + 145 and 2 + 98 ms and charges toward `meg`; `acc_decay` very long keeps `meg` at 1, the plain note has akzent 0 and so discharges.
    let mut rb = Stimme::default();
    let rp = StimmParams::default();
    let mut e = Akzentkreis::neu(SR);
    let p = P { sweep: 1.0, decay: 0.2, acc_decay: 1.0e7, ..P0 };
    let schritt_n = (60.0 / 125.0 / 4.0 * SR as f64) as usize;
    // four accented 1/16 notes, one plain note, a pause
    let noten = [1.0f32, 1.0, 1.0, 1.0, 0.0, -1.0, -1.0, -1.0];
    let mut groesster = 0.0f32;
    let mut maximum = 0.0f32;
    for n in noten {
        for i in 0..schritt_n {
            let gate = n >= 0.0 && i < schritt_n / 2;
            if n >= 0.0 && i == 0 {
                rb.an(45, if n > 0.5 { 1.0 } else { 0.5 }, false);
            }
            if n >= 0.0 && i == schritt_n / 2 || n < 0.0 && i == 0 {
                rb.aus();
            }
            rb.prozess(&rp, SR);
            let ours = e.schritt(gate as u8 as f32, (gate && i == 0) as u8 as f32, n.max(0.0), p.decay, p.acc_decay, p.sweep, 0.0, 0.0).1;
            groesster = groesster.max((ours - rb.sweep_ist()).abs());
            maximum = maximum.max(rb.sweep_ist());
        }
    }
    assert!(maximum > 0.3, "the reference circuit must have charged: {maximum}");
    assert!(groesster < 1e-3, "sweep output against Stimme::sweep_ist: largest difference {groesster}");
}

#[test]
fn e_puls_laedt_mit_155_ms() {
    let mut e = Akzentkreis::neu(SR);
    let y = halte(&mut e, 400, &P { akzent: 1.0, acc_decay: 1.0e6, ..P0 });
    let n = (0.00155 * SR as f64).round() as usize;
    let soll = 1.0 - (-1.0f64).exp();
    assert!((y[n].2 as f64 / soll - 1.0).abs() < 0.10, "pulse after 1.55 ms: {} against {soll}", y[n].2);
    assert!(y[399].2 > 0.99, "the pulse follows meg: {}", y[399].2);
    // a plain note has no pulse
    let mut e = Akzentkreis::neu(SR);
    let y = halte(&mut e, 400, &P { akzent: 0.0, ..P0 });
    assert!(y.iter().all(|s| s.2 == 0.0), "no pulse without accent");
}

#[test]
fn f_legato_startet_nichts_neu() {
    let p = P { decay: 0.3, ..P0 };
    let mut a = Akzentkreis::neu(SR);
    let mut b = Akzentkreis::neu(SR);
    let (mut ya, mut yb) = (Vec::new(), Vec::new());
    for i in 0..9000 {
        ya.push(schritt(&mut a, true, i == 0, &p));
        // b gets a second trigger on a high gate at sample 4000
        yb.push(schritt(&mut b, true, i == 0 || i == 4000, &p));
    }
    assert!(ya.iter().all(|s| s.4 == 0.0), "a plain note is not legato");
    assert!(yb[..4000].iter().all(|s| s.4 == 0.0) && yb[4000..].iter().all(|s| s.4 == 1.0), "legato from the trigger on a high gate");
    for i in 0..9000 {
        assert_eq!(ya[i].0, yb[i].0, "meg must run on at sample {i}");
    }
    // one low sample, then a trigger: a restart
    let mut c = Akzentkreis::neu(SR);
    halte(&mut c, 4000, &p);
    schritt(&mut c, false, false, &p);
    let neu = schritt(&mut c, true, true, &p);
    assert_eq!(neu.0, 1.0, "restart after one low sample");
    assert_eq!(neu.4, 0.0, "a restarted note is not legato");
    // a trigger held for several samples is one attack, not a legato chain
    let mut d = Akzentkreis::neu(SR);
    let y: Vec<_> = (0..100).map(|_| schritt(&mut d, true, true, &p)).collect();
    assert!(y.iter().all(|s| s.4 == 0.0), "a held trigger is no legato");
    // the legato flag falls with the gate once the tail is gone
    let mut f = Akzentkreis::neu(SR);
    let q = P { decay: 0.01, ..P0 };
    (0..100).for_each(|i| { schritt(&mut f, true, i == 0 || i == 50, &q); });
    let l = (0..20000).map(|_| schritt(&mut f, false, false, &q).4).collect::<Vec<_>>();
    assert_eq!(*l.last().unwrap(), 0.0, "legato ends when the note has died away");
}

#[test]
fn g_tor_schliesst_nach_der_torzeit() {
    // block level: seconds. 0.25 s = 12000 samples
    let p = P { torzeit: 0.25, ..P0 };
    let mut e = Akzentkreis::neu(SR);
    let y: Vec<f32> = (0..30000).map(|i| schritt(&mut e, true, i == 0, &p).3).collect();
    let zu = y.iter().position(|v| *v == 0.0).expect("tor never closes");
    assert!((zu as i64 - 12000).abs() <= 1, "tor closes at sample {zu}, expected 12000 +-1");
    assert!(y[zu..].iter().all(|v| *v == 0.0), "tor stays closed while the gate is held");
    // torzeit 0: tor is the gate
    let mut e = Akzentkreis::neu(SR);
    let y: Vec<f32> = (0..100).map(|i| schritt(&mut e, i < 60, i == 0, &P0).3).collect();
    assert!(y.iter().enumerate().all(|(i, v)| *v == (i < 60) as u8 as f32), "torzeit 0 lets the gate through");
    // a gate shorter than torzeit passes unchanged
    let mut e = Akzentkreis::neu(SR);
    let y: Vec<f32> = (0..2000).map(|i| schritt(&mut e, i < 500, i == 0, &p).3).collect();
    assert!(y.iter().enumerate().all(|(i, v)| *v == (i < 500) as u8 as f32), "a short gate passes");
    // a legato note starts no gate time of its own: the held gate stays open
    let mut e = Akzentkreis::neu(SR);
    let y: Vec<f32> = (0..30000).map(|i| schritt(&mut e, true, i == 0 || i == 6000, &p).3).collect();
    assert!(y.iter().all(|v| *v == 1.0), "tor of a legato note follows the held gate");
    // after a low sample a new note gets its own gate time
    let mut e = Akzentkreis::neu(SR);
    (0..5000).for_each(|i| { schritt(&mut e, true, i == 0, &p); });
    schritt(&mut e, false, false, &p);
    let y: Vec<f32> = (0..30000).map(|i| schritt(&mut e, true, i == 0, &p).3).collect();
    let zu = y.iter().position(|v| *v == 0.0).expect("second tor never closes");
    assert!((zu as i64 - 12000).abs() <= 1, "second note: tor closes at sample {zu}");
}

#[test]
fn g_tor_in_beats_auf_programmebene() {
    // 120 BPM at 48 kHz: 2 beats per second, so 0.5 beat = 12000 samples
    let g = r#"{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"k","art":"akzentkreis","torzeit":0.5,"takt":1},
        {"id":"o","art":"ausgang"}],"kanten":[{"von":"n.gate","nach":"k.gate"},{"von":"n.trig","nach":"k.trig"},{"von":"k.tor","nach":"o.x"}]}"#
        .replace('\n', "");
    let mut p = uebersetze(&g, SR).unwrap_or_else(|e| panic!("{e:?}"));
    p.note_an(45, 0.8);
    let y: Vec<f32> = (0..30000)
        .map(|i| {
            p.setze_takt(i as f64 * (2.0 / SR as f64), 2.0 / SR as f64);
            p.sample_stereo().0
        })
        .collect();
    let zu = y.iter().position(|v| *v == 0.0).expect("tor never closes");
    assert!((zu as i64 - 12000).abs() <= 1, "tor in beats closes at sample {zu}, expected 12000 +-1");
    assert!(y[..zu].iter().all(|v| *v != 0.0), "open before");
    // at 60 BPM the same 0.5 beat is twice as long
    let mut p = uebersetze(&g, SR).unwrap_or_else(|e| panic!("{e:?}"));
    p.note_an(45, 0.8);
    let y: Vec<f32> = (0..40000)
        .map(|i| {
            p.setze_takt(i as f64 * (1.0 / SR as f64), 1.0 / SR as f64);
            p.sample_stereo().0
        })
        .collect();
    let zu = y.iter().position(|v| *v == 0.0).expect("tor never closes at 60 BPM");
    assert!((zu as i64 - 24000).abs() <= 1, "tor at 60 BPM closes at sample {zu}, expected 24000 +-1");
}

#[test]
fn h_der_baustein_schlaeft_ein() {
    // 15 tau after the gate fell (a short gate, 0.1 s) every output is exactly 0; tau 0.2 s accented and 2 s plain
    for (akzent, tau) in [(1.0f32, 0.2f32), (0.0, 0.2), (0.0, 2.0)] {
        let p = P { akzent, decay: tau, acc_decay: tau, ..P0 };
        let mut e = Akzentkreis::neu(SR);
        (0..4800).for_each(|i| { schritt(&mut e, true, i == 0, &p); });
        let nach = (15.0 * tau * SR) as usize;
        let y: Vec<_> = (0..nach).map(|_| schritt(&mut e, false, false, &p)).collect();
        let letzte = y.last().unwrap();
        assert_eq!(*letzte, (0.0, 0.0, 0.0, 0.0, 0.0), "akzent {akzent} tau {tau}: outputs at 15 tau after the gate fell: {letzte:?}");
        assert!(y[..100].iter().any(|s| s.0 > 0.0), "the envelope was running");
    }
}

/// peak of `sweep` of one accented note held for 0.1 s
fn einzelspitze(sweep: f32, acc_decay: f32) -> f32 {
    let mut e = Akzentkreis::neu(SR);
    let p = P { akzent: 1.0, sweep, acc_decay, ..P0 };
    (0..4800).map(|i| schritt(&mut e, true, i == 0, &p).1).fold(0.0f32, f32::max)
}

#[test]
fn i_sweep_laedt_gegen_meg_nicht_gegen_eins() {
    // the target of the charge is `meg`: a fast accent decay leaves a low peak, a slow one a high peak (a constant target 1 gives the same)
    let (kurz, lang) = (einzelspitze(1.0, 0.05), einzelspitze(1.0, 1.0));
    assert!(kurz < 0.30 && kurz > 0.10, "acc_decay 0.05 s: peak {kurz}");
    assert!(lang > 0.40 && lang > 2.0 * kurz, "acc_decay 1 s: peak {lang} against {kurz}");
}

#[test]
fn j_sweep_zeitkonstanten_folgen_dem_knopf() {
    // meg held at 1 (huge acc_decay): the capacitor charges with tau_L = 2 ms + sweep x 145 ms and discharges with tau_E = 2 ms + sweep x 98 ms
    for (sweep, tau_l, tau_e) in [(0.5f32, 0.0745f32, 0.051f32), (0.25, 0.03825, 0.0265), (1.0, 0.147, 0.100)] {
        let p = P { akzent: 1.0, sweep, acc_decay: 1.0e7, ..P0 };
        let mut e = Akzentkreis::neu(SR);
        let n = (tau_l * SR) as usize;
        let v = (0..n + 1).map(|i| schritt(&mut e, true, i == 0, &p).1).last().unwrap() as f64;
        let soll = 1.0 - (-1.0f64).exp();
        assert!((v / soll - 1.0).abs() < 0.02, "sweep {sweep}: charge after tau_L {v} against {soll}");
        // let it charge on to about 1 (6 tau_L), then drop the gate
        (0..(6.0 * tau_l * SR) as usize).for_each(|_| { schritt(&mut e, true, false, &p); });
        let v0 = schritt(&mut e, true, false, &p).1 as f64;
        let m = (tau_e * SR) as usize;
        let v1 = (0..m).map(|_| schritt(&mut e, false, false, &p).1).last().unwrap() as f64;
        assert!((v1 / v0 / (-1.0f64).exp() - 1.0).abs() < 0.03, "sweep {sweep}: discharge after tau_E {} against {}", v1 / v0, (-1.0f64).exp());
    }
}

#[test]
fn k_legato_nach_geschlossenem_tor_oeffnet_es_als_fortsetzung() {
    // gate time 0.1 s, the second note follows legato after 0.25 s: tor was closed from 0.1 s on and opens again with the trigger,
    // legato is 1 from there on and meg does not restart
    let p = P { torzeit: 0.1, decay: 1.0, ..P0 };
    let mut e = Akzentkreis::neu(SR);
    let y: Vec<_> = (0..24_000).map(|i| schritt(&mut e, true, i == 0 || i == 12_000, &p)).collect();
    assert_eq!(y[4_799].3, 1.0, "open before the gate time ends");
    assert_eq!(y[4_801].3, 0.0, "closed after the gate time");
    assert_eq!(y[11_999].3, 0.0, "still closed before the legato trigger");
    assert_eq!(y[11_999].4, 0.0, "not legato before the trigger");
    assert_eq!(y[12_000].3, 1.0, "the legato trigger opens tor again");
    assert!(y[12_000..].iter().all(|s| s.3 == 1.0 && s.4 == 1.0), "continuation: tor open and legato 1 for the rest of the held gate");
    assert!(y[12_000].0 < y[11_999].0, "meg does not restart: it keeps falling ({} after {})", y[12_000].0, y[11_999].0);
}

/// one sample with the `slide` input wired
fn schritt_s(e: &mut Akzentkreis, gate: bool, trig: bool, slide: f32, p: &P) -> (f32, f32, f32, f32, f32) {
    e.schritt_slide(gate as u8 as f32, trig as u8 as f32, p.akzent, p.decay, p.acc_decay, p.sweep, p.attack, p.torzeit, Some(slide))
}

/// two notes that touch: the gate stays high over the boundary, the second `trig` comes at sample `grenze`
fn anstossend(slide: f32, p: &P, grenze: usize, n: usize) -> Vec<(f32, f32, f32, f32, f32)> {
    let mut e = Akzentkreis::neu(SR);
    (0..n).map(|i| schritt_s(&mut e, true, i == 0 || i == grenze, slide, p)).collect()
}

#[test]
fn l_ohne_slide_schlaegt_die_beruehrende_note_neu_an() {
    let p = P { decay: 0.1, ..P0 };
    let y = anstossend(0.0, &p, 6000, 12000);
    assert!(y[5999].0 < 0.6, "meg fell during the first note: {}", y[5999].0);
    assert_eq!(y[6000].0, 1.0, "meg restarts at the second note (second peak)");
    assert_eq!(y[6000].4, 0.0, "no legato without slide");
    assert!(y.iter().all(|s| s.4 == 0.0), "legato is 0 for the whole run");
    // two peaks: the first note's attack at sample 0 and one rise (the restart) later
    let anstiege: Vec<usize> = (1..y.len()).filter(|&i| y[i].0 > y[i - 1].0).collect();
    assert_eq!(y[0].0, 1.0);
    assert_eq!(anstiege, vec![6000], "meg rises exactly once more, at the second note");
}

#[test]
fn l_mit_slide_bleibt_es_ein_anschlag() {
    let p = P { decay: 0.1, ..P0 };
    let y = anstossend(1.0, &p, 6000, 12000);
    assert!(y[6000].0 < y[5999].0, "meg runs on with slide: {} after {}", y[6000].0, y[5999].0);
    assert!(y[6000..].iter().all(|s| s.4 == 1.0), "legato from the second note on");
    // the same as the old behaviour without the input
    let mut e = Akzentkreis::neu(SR);
    let alt: Vec<_> = (0..12000).map(|i| schritt(&mut e, true, i == 0 || i == 6000, &p)).collect();
    assert_eq!(y, alt, "slide 1 equals the legato of the unwired block");
    // the threshold is 0.5
    let knapp = anstossend(0.49, &p, 6000, 12000);
    assert_eq!(knapp[6000].0, 1.0, "0.49 is no slide");
    let ueber = anstossend(0.5, &p, 6000, 12000);
    assert!(ueber[6000].0 < ueber[5999].0, "0.5 is a slide");
}

#[test]
fn l_torzeit_wirkt_je_note_ohne_slide() {
    // gate time 0.05 s = 2400 samples, notes 6000 samples apart, gate held: tor is open 2400 samples per note, closed in between
    let p = P { torzeit: 0.05, ..P0 };
    let y = anstossend(0.0, &p, 6000, 12000);
    assert_eq!(y[2399].3, 1.0);
    assert_eq!(y[2401].3, 0.0, "first gate time over");
    assert_eq!(y[5999].3, 0.0, "closed before the second note");
    assert_eq!(y[6000].3, 1.0, "the second note opens tor again");
    assert_eq!(y[6000 + 2401].3, 0.0, "and its gate time runs out as well");
    // with slide the held gate stays open and no second gate time starts
    let z = anstossend(1.0, &p, 6000, 12000);
    assert_eq!(z[2401].3, 0.0);
    assert!(z[6000..].iter().all(|s| s.3 == 1.0), "legato: tor follows the held gate");
}

#[test]
fn l_akzent_wird_neu_gelatcht_ohne_slide() {
    // the first note plain, the second accented: without slide the accent is latched at the second attack
    let mut e = Akzentkreis::neu(SR);
    let y: Vec<_> = (0..12000)
        .map(|i| {
            let p = P { akzent: (i >= 6000) as u8 as f32, decay: 0.5, acc_decay: 0.05, ..P0 };
            schritt_s(&mut e, true, i == 0 || i == 6000, 0.0, &p)
        })
        .collect();
    assert!(y[6000 + 3000].2 < y[6000 + 100].2 * 0.5 && y[6000 + 100].2 > 0.0, "accent pulse of the second note rises and falls with acc_decay");
    assert!(y[3000].2 == 0.0, "no accent on the first note");
    // with slide the accent of the first note stays (legato note takes over nothing)
    let mut e = Akzentkreis::neu(SR);
    let z: Vec<_> = (0..12000)
        .map(|i| {
            let p = P { akzent: (i >= 6000) as u8 as f32, decay: 0.5, acc_decay: 0.05, ..P0 };
            schritt_s(&mut e, true, i == 0 || i == 6000, 1.0, &p)
        })
        .collect();
    assert!(z[6000 + 100].2 == 0.0, "legato: accent not re-latched");
}

#[test]
fn l_ruhe_und_zwilling_unveraendert() {
    // sleeping: a wired slide at 0 changes nothing for a note after a gap, and the circuit sleeps after the gate fell
    let p = P { decay: 0.2, acc_decay: 0.2, ..P0 };
    let mut a = Akzentkreis::neu(SR);
    let mut b = Akzentkreis::neu(SR);
    for i in 0..(15.0 * 0.2 * SR) as usize + 4800 {
        let (gate, trig) = (i < 4800, i == 0);
        let x = schritt(&mut a, gate, trig, &p);
        let y = schritt_s(&mut b, gate, trig, 0.0, &p);
        assert_eq!(x, y, "wired slide 0 equals unwired on separated notes (sample {i})");
    }
    let (_, _, _, _, _) = schritt_s(&mut b, false, false, 0.0, &p);
    assert_eq!(schritt_s(&mut b, false, false, 0.0, &p), (0.0, 0.0, 0.0, 0.0, 0.0), "sleeps");
    // twins: two instances with the same input give the same output
    let mut c = Akzentkreis::neu(SR);
    let mut d = Akzentkreis::neu(SR);
    for i in 0..9000 {
        assert_eq!(schritt_s(&mut c, true, i % 3000 == 0, 0.0, &p), schritt_s(&mut d, true, i % 3000 == 0, 0.0, &p));
    }
}

/// FNV-1a over the bits of every output of a long mixed sequence (gate, trig, accent, parameters)
fn pruefsumme(mit_none: bool) -> u64 {
    let mut e = Akzentkreis::neu(SR);
    let mut h: u64 = 0xcbf29ce484222325;
    let mut z: u32 = 12345;
    let mut zufall = move || {
        z = z.wrapping_mul(1664525).wrapping_add(1013904223);
        (z >> 8) as f32 / (1u32 << 24) as f32
    };
    let (mut gate, mut akzent) = (0.0f32, 0.0f32);
    for i in 0..400_000 {
        if i % 1500 == 0 {
            gate = (zufall() < 0.8) as u8 as f32;
            akzent = (zufall() < 0.4) as u8 as f32;
        }
        let trig = (i % 1500 == 0 || i % 3700 == 0) as u8 as f32;
        let (decay, acc, sweep, attack, tor) = (0.05 + 0.5 * (i / 50_000) as f32 * 0.1, 0.03, ((i / 20_000) % 3) as f32 * 0.5, [0.0, 0.002][(i / 77_000) % 2],
            [0.0, 0.03][(i / 90_000) % 2]);
        let o = if mit_none {
            e.schritt_slide(gate, trig, akzent, decay, acc, sweep, attack, tor, None)
        } else {
            e.schritt(gate, trig, akzent, decay, acc, sweep, attack, tor)
        };
        for v in [o.0, o.1, o.2, o.3, o.4] {
            h = (h ^ v.to_bits() as u64).wrapping_mul(0x100000001b3);
        }
    }
    h
}

/// checksum of the block BEFORE the slide input existed (measured on `39e0a29c4`); unwired means bit-identical
const PRUEFSUMME_VOR_SLIDE: u64 = 0x6d1065ee2eb8c78b;

#[test]
fn l_unverdrahtet_ist_bitgleich_zum_stand_vor_dem_eingang() {
    let (a, b) = (pruefsumme(false), pruefsumme(true));
    println!("PRUEFSUMME {a:#018x} {b:#018x}");
    assert_eq!(a, b, "schritt and schritt_slide(None) agree");
    assert_eq!(a, PRUEFSUMME_VOR_SLIDE, "bit-identical to the block before the input");
}

#[test]
fn l_slide_auf_programmebene_verdrahtet_und_unverdrahtet() {
    // the second key goes down while the first is still held (one voice: the note block retriggers on a held gate)
    let graph = |slide: Option<&str>| {
        let (knoten, kante) = match slide {
            Some(w) => (format!(r#",{{"id":"s","art":"konst","wert":{w}}}"#), r#",{"von":"s.aus","nach":"k.slide"}"#),
            None => (String::new(), ""),
        };
        format!(
            r#"{{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{{"id":"n","art":"note"}},{{"id":"k","art":"akzentkreis","decay":0.1}}{knoten},
            {{"id":"o","art":"ausgang"}}],
            "kanten":[{{"von":"n.gate","nach":"k.gate"}},{{"von":"n.trig","nach":"k.trig"}},{{"von":"k.meg","nach":"o.x"}}{kante}]}}"#
        )
        .replace('\n', "")
    };
    let lauf = |slide: Option<&str>| -> Vec<f32> {
        let mut p = uebersetze(&graph(slide), SR).unwrap_or_else(|e| panic!("{e:?}"));
        (0..12000)
            .map(|i| {
                if i == 0 {
                    p.note_an(45, 0.8);
                }
                if i == 6000 {
                    p.note_an(47, 0.8);
                }
                p.sample_stereo().0
            })
            .collect()
    };
    let (ohne_kante, null, eins) = (lauf(None), lauf(Some("0")), lauf(Some("1")));
    assert!(ohne_kante[6001] < ohne_kante[5999], "unwired: the second key is legato, meg runs on");
    assert_eq!(ohne_kante, eins, "slide 1 is the same as unwired");
    assert!(null[5999] < 0.7 && null[6001] > 0.9, "slide 0: meg restarts at the second key ({} then {})", null[5999], null[6001]);
}
