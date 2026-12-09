//! The LOWLINE accent on the instance path. The offline voice tests set the latched accent knob once and leave it; the core does not:
//! at the start of every block it writes every knob k1..k64 from the snapshot (`cypher_bk_regler`, a latched knob takes the value at
//! once), and the per-note lock value of a latched knob arrives only as `cypher_bk_regler_bei` at the sample of the note. A graph that
//! reads the accent knob continuously therefore loses the boost after the first block of the note (5 ms) on the instance. This test
//! replays that event order (knob loop per block, then the note events of the block, then the per-note knob value) against the shipped
//! voice graph and asks for the level the plan names: +3 dB at the start, gone after about 60 ms, about +1.4 dB RMS over a 120 ms step.
use hall_ffi::baukasten::*;
use std::ffi::CString;

const SR: f64 = 48_000.0;
const BLOCK: usize = 256;
const K_ACCENT: u32 = 25;
const NOTE: u8 = 36; // c1
const SCHRITTE: usize = 8;

fn graph() -> String {
    std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../modular_dsp/demos/lowline-stimme.json")).expect("demos/lowline-stimme.json")
}

/// How the arrangement reports the lock lane to the knob loop of a block: `Nein` = not at all (the knob keeps the snapshot value, the lock
/// arrives only per note), `Halten` = the lane value of the step that holds the last sample of the block (a `sprung` lane, `auto_geraet`).
#[derive(Clone, Copy, Debug)]
enum Bahn {
    Nein,
    Halten,
}

/// One step is a sixteenth at 125 BPM; the note-off falls on half of it. `lock(i)` is the per-note accent value of step i.
fn spiele(lock: impl Fn(usize) -> f32, bahn: Bahn) -> (Vec<f32>, usize) {
    let c = CString::new(graph()).unwrap();
    let mut fehler = [0 as std::ffi::c_char; 256];
    let h = cypher_bk_neu(c.as_ptr(), SR, fehler.as_mut_ptr(), fehler.len());
    assert!(!h.is_null(), "voice graph did not translate");
    assert_eq!((cypher_bk_rastende(h) >> (K_ACCENT - 1)) & 1, 1, "the accent knob must be latched");
    let vorgabe: Vec<f32> = (1..=64).map(|k| cypher_bk_regler_vorgabe(h, k)).collect();
    let schritt = (60.0 / 125.0 / 4.0 * SR).round() as usize;
    let gesamt = SCHRITTE * schritt;
    let mut y = Vec::with_capacity(gesamt + BLOCK);
    let (mut s0, mut i_schritt) = (0usize, 0usize);
    while s0 < gesamt {
        // the knob loop of the arrangement sink: every knob from the snapshot, the accent included (no lane reports it)
        for (k, v) in vorgabe.iter().enumerate() {
            let v = match bahn {
                Bahn::Halten if k as u32 + 1 == K_ACCENT => lock(((s0 + BLOCK - 1) / schritt).min(SCHRITTE - 1)),
                _ => *v,
            };
            cypher_bk_regler(h, k as u32 + 1, v);
        }
        // the note events of the block, then the per-note knob values (the order of `ArrBkSenke::block`)
        let mut regler = None;
        for i in 0..SCHRITTE {
            let (an, aus) = (i * schritt, i * schritt + schritt / 2);
            if (s0..s0 + BLOCK).contains(&aus) {
                assert_eq!(cypher_bk_note_aus(h, (aus - s0) as u32, NOTE), 0);
            }
            if (s0..s0 + BLOCK).contains(&an) {
                assert_eq!(cypher_bk_note_an(h, (an - s0) as u32, NOTE, 0.8), 0);
                regler = Some(((an - s0) as u32, lock(i)));
                i_schritt = i;
            }
        }
        if let Some((versatz, w)) = regler {
            assert_eq!(cypher_bk_regler_bei(h, versatz, K_ACCENT, w), 0, "step {i_schritt}");
        }
        let (mut l, mut r) = (vec![0.0f32; BLOCK], vec![0.0f32; BLOCK]);
        assert_eq!(cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), BLOCK), 0);
        y.extend(l.iter().zip(&r).map(|(a, b)| 0.5 * (a + b)));
        s0 += BLOCK;
    }
    cypher_bk_frei(h);
    (y, schritt)
}

fn rms_db(x: &[f32]) -> f64 {
    10.0 * (x.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>() / x.len() as f64).log10()
}

/// RMS gain of the all-accent run over the plain run, window `von..bis` seconds from the start of steps 2..8 (step 1 is the voice waking up)
fn gewinn_db(von: f64, bis: f64, bahn: Bahn) -> f64 {
    let ((mit, schritt), (ohne, _)) = (spiele(|_| 1.0, bahn), spiele(|_| 0.0, bahn));
    let fenster = |y: &[f32]| -> Vec<f32> {
        (1..SCHRITTE).flat_map(|i| y[i * schritt + (von * SR) as usize..i * schritt + (bis * SR) as usize].to_vec()).collect()
    };
    rms_db(&fenster(&mit)) - rms_db(&fenster(&ohne))
}

fn akzent_wirkt(bahn: Bahn) {
    let (anfang, kurz, ganz) = (gewinn_db(0.0, 0.02, bahn), gewinn_db(0.0, 0.06, bahn), gewinn_db(0.0, 0.12, bahn));
    println!("MESS instance accent RMS gain ({bahn:?}): first 20 ms {anfang:+.2} dB, first 60 ms {kurz:+.2} dB, whole step {ganz:+.2} dB");
    assert!(anfang > 2.0, "{bahn:?}: first 20 ms {anfang:+.2} dB, expected the boost of about +3 dB");
    assert!(kurz > 1.0, "{bahn:?}: first 60 ms {kurz:+.2} dB, expected about +2 dB");
    assert!(ganz > 0.8, "{bahn:?}: whole step {ganz:+.2} dB, expected about +1.4 dB");
}

#[test]
fn akzent_wirkt_auf_dem_instanzpfad_ohne_bahn() {
    akzent_wirkt(Bahn::Nein);
}

#[test]
fn akzent_wirkt_auf_dem_instanzpfad_mit_gehaltener_bahn() {
    akzent_wirkt(Bahn::Halten);
}

/// The boost belongs to the step that carries the lock: a plain step after an accented one is as quiet as in the all-plain run
#[test]
fn akzent_gehoert_nur_dem_eigenen_schritt() {
    let ((wechsel, schritt), (ohne, _)) = (spiele(|i| (i % 2 == 0) as u8 as f32, Bahn::Nein), spiele(|_| 0.0, Bahn::Nein));
    let fenster = |y: &[f32], i: usize| y[i * schritt..i * schritt + (0.06 * SR) as usize].to_vec();
    for i in [3usize, 5, 7] {
        let d = rms_db(&fenster(&wechsel, i)) - rms_db(&fenster(&ohne, i));
        assert!(d.abs() < 0.5, "plain step {i} after an accented one: {d:+.2} dB against the all-plain run");
    }
    for i in [2usize, 4, 6] {
        let d = rms_db(&fenster(&wechsel, i)) - rms_db(&fenster(&ohne, i));
        assert!(d > 1.0, "accented step {i}: {d:+.2} dB against the all-plain run, expected about +2 dB");
    }
}
