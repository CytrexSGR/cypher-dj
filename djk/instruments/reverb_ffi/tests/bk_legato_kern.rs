//! Pre-check for the LOWLINE slide: does the core keep the gate of a one-voice graph high across an overlapping note-on, so that a graph
//! with `rchuelle` sees a legato note (no second attack) and not a retrigger? The arrangement sink hands the notes of a track to
//! `cypher_bk_note_an` / `cypher_bk_note_aus` at one sample offset each (`ArrBkSenke::block`); the machine launcher emits the note-on of the
//! next note first and the late off (event art 2) of the overlapped note after it, at the same sample. This test replays exactly that
//! event order against a graph with one voice and asks what the voice sees.
use hall_ffi::baukasten::*;
use std::ffi::CString;

const SR: f64 = 48_000.0;
const BLOCK: usize = 256;
const TAU: f32 = 0.1;
const A: u8 = 60;
const B: u8 = 64;

/// One voice, `note` into one `rchuelle`; left = its envelope, right = its `legato` output. `modus` 0 = ASR (VCA), 1 = decay only (filter).
fn graph(modus: u8) -> String {
    format!(
        r#"{{"format": "baukasten/2", "name": "legato-kern", "stimmen": 1,
  "knoten": [{{"id": "note", "art": "note"}}, {{"id": "h", "art": "rchuelle", "modus": {modus}, "tau": {TAU}}}, {{"id": "aus", "art": "ausgang"}}],
  "kanten": [{{"von": "note.gate", "nach": "h.gate"}}, {{"von": "note.trig", "nach": "h.trig"}},
             {{"von": "h.aus", "nach": "aus.l"}}, {{"von": "h.legato", "nach": "aus.r"}}]}}"#
    )
}

#[derive(Clone, Copy, Debug)]
enum E {
    An(usize, u8),
    Aus(usize, u8),
}

impl E {
    fn t(&self) -> usize {
        match *self {
            E::An(t, _) | E::Aus(t, _) => t,
        }
    }
}

/// Renders `gesamt` samples in blocks of 256, reporting each event of a block in the given order with its offset inside the block.
/// Returns (envelope, legato).
fn spiele(modus: u8, ereignisse: &[E], gesamt: usize) -> (Vec<f32>, Vec<f32>) {
    let c = CString::new(graph(modus)).unwrap();
    let mut fehler = [0 as std::ffi::c_char; 256];
    let h = cypher_bk_neu(c.as_ptr(), SR, fehler.as_mut_ptr(), fehler.len());
    assert!(!h.is_null(), "graph did not translate");
    let (mut env, mut leg) = (Vec::with_capacity(gesamt), Vec::with_capacity(gesamt));
    let mut s0 = 0;
    while s0 < gesamt {
        for e in ereignisse.iter().filter(|e| (s0..s0 + BLOCK).contains(&e.t())) {
            let rc = match *e {
                E::An(t, ton) => cypher_bk_note_an(h, (t - s0) as u32, ton, 0.8),
                E::Aus(t, ton) => cypher_bk_note_aus(h, (t - s0) as u32, ton),
            };
            assert_eq!(rc, 0, "{e:?}");
        }
        let (mut l, mut r) = (vec![0.0f32; BLOCK], vec![0.0f32; BLOCK]);
        assert_eq!(cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), BLOCK), 0);
        env.extend(l);
        leg.extend(r);
        s0 += BLOCK;
    }
    cypher_bk_frei(h);
    (env, leg)
}

const S0: usize = 100; // first note on
const S1: usize = 4_800 + 37; // second note on: not on a block edge, so the offsets inside a block count
const S2: usize = 9_600 + 11; // end of the second note
const N: usize = 14_000;

/// What the sink forwards for a slide: the note-on of B first, then the late off of A at the same sample (launcher order, art 1 before art 2).
fn ueberlappung() -> Vec<E> {
    vec![E::An(S0, A), E::An(S1, B), E::Aus(S1, A), E::Aus(S2, B)]
}

#[test]
fn ueberlappender_anschlag_gibt_legato_ohne_zweiten_attack() {
    let (env, leg) = spiele(1, &ueberlappung(), N);
    assert_eq!(leg[S0], 0.0, "the first note is not legato");
    assert_eq!(leg[S1 - 1], 0.0, "legato must not start before the overlapping note-on");
    assert_eq!(leg[S1], 1.0, "the overlapping note-on is legato at its own sample");
    assert!(leg[S1..S2].iter().all(|v| *v == 1.0), "legato stays 1 while the second note is held");
    // decay mode: an attack would put the envelope back to 1; a legato note lets it keep falling
    assert!(env[S1] < env[S1 - 1], "no attack at the overlap: {} after {}", env[S1], env[S1 - 1]);
    assert!(env[S0..S2].windows(2).all(|w| w[1] <= w[0]), "the envelope never rises across the overlap");
    let erwartet = (-((S1 - S0) as f64) / (TAU as f64 * SR)).exp();
    assert!((env[S1 - 1] as f64 / erwartet - 1.0).abs() < 0.02, "one RC decay from the first attack: {} against {erwartet}", env[S1 - 1]);
}

#[test]
fn das_gate_bleibt_ueber_den_ueberlappenden_anschlag_hoch() {
    // ASR: any sample with the gate low would start the release, so the plateau must be exactly 1 from the first note to the end of the second
    let (env, _) = spiele(0, &ueberlappung(), N);
    assert!(env[S0..S2].iter().all(|v| *v == 1.0), "ASR plateau broken across the overlap: min {}", env[S0..S2].iter().cloned().fold(2.0, f32::min));
    assert!(env[S2 + 1] < 1.0, "the second note's own off releases the voice");
}

#[test]
fn die_reihenfolge_der_meldung_aendert_nichts() {
    // the FFI sorts by sample and rank (off before on): the late off reported before or after the note-on gives the same bits
    let nach = ueberlappung();
    let vor = vec![E::An(S0, A), E::Aus(S1, A), E::An(S1, B), E::Aus(S2, B)];
    for modus in 0..2 {
        let (e1, l1) = spiele(modus, &nach, N);
        let (e2, l2) = spiele(modus, &vor, N);
        assert!(e1.iter().zip(&e2).all(|(a, b)| a.to_bits() == b.to_bits()), "envelope differs, modus {modus}");
        assert!(l1.iter().zip(&l2).all(|(a, b)| a.to_bits() == b.to_bits()), "legato differs, modus {modus}");
    }
}

#[test]
fn eine_luecke_von_einem_sample_ist_ein_neuer_anschlag() {
    // negative control: the off one sample before the next on (a note that does not overlap) is a retrigger, not legato
    let luecke = vec![E::An(S0, A), E::Aus(S1 - 1, A), E::An(S1, B), E::Aus(S2, B)];
    let (env, leg) = spiele(1, &luecke, N);
    assert_eq!(leg[S1], 0.0, "a gap of one sample is not legato");
    assert!(env[S1] > env[S1 - 1] && env[S1] > 0.99, "attack expected: {} after {}", env[S1], env[S1 - 1]);
    let (asr, _) = spiele(0, &luecke, N);
    assert!(asr[S1 - 1] < 1.0, "the gate fell for one sample, the ASR starts to release");
}

#[test]
fn aus_und_an_im_selben_sample_ist_legato_auch_ohne_ueberlappung() {
    // a plain off (art 0) and the next note-on at one sample: the sort puts the off first, but no sample is rendered with the gate low,
    // so the voice sees the gate high at the trigger and treats the note as legato. The machine must therefore leave a gap of at least one
    // sample before the next start for a note that is meant to be re-attacked (pinned for the ausroller of the slide task)
    let buendig = vec![E::An(S0, A), E::Aus(S1, A), E::An(S1, B), E::Aus(S2, B)];
    let (env, leg) = spiele(1, &buendig, N);
    assert_eq!(leg[S1], 1.0);
    assert!(env[S1] < env[S1 - 1], "no attack: {} after {}", env[S1], env[S1 - 1]);
}
