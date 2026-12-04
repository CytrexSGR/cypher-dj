//! The TAKT voice (`demos/takt-stimme.json`): it translates without latency, the latched mask is the plan's 16 knobs, it is audible,
//! every filter type x every overdrive position runs, and the slice note mode plays slice n.
use baukasten_dsp::{uebersetze_mit_wurzel, Programm};
use std::path::PathBuf;

const SR: f32 = 48_000.0;

fn wurzel() -> PathBuf {
    static W: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    W.get_or_init(|| {
        let w = std::env::temp_dir().join(format!("bk-takt-stimme-{}", std::process::id()));
        std::fs::create_dir_all(&w).unwrap();
        baukasten_dsp::proben::schreibe_amiga_werk(&w);
        w
    })
    .clone()
}

fn json() -> String {
    std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/demos/takt-stimme.json")).expect("demos/takt-stimme.json")
}

fn lade() -> Programm {
    uebersetze_mit_wurzel(&json(), SR, Some(&wurzel())).expect("takt-stimme translates")
}

/// Plays `note` for `sekunden` after setting the knob positions `regler` (number, position); returns the peak of each channel.
fn spiele(regler: &[(usize, f32)], note: u8, vel: f32, sekunden: f32) -> (f32, f32) {
    let mut p = lade();
    p.setze_takt(0.0, 2.0 / SR as f64);
    for &(nr, w) in regler {
        p.setze_regler(nr, w);
    }
    p.note_an(note, vel);
    let (mut pl, mut pr) = (0.0f32, 0.0f32);
    for _ in 0..(sekunden * SR) as usize {
        let (l, r) = p.sample_stereo();
        assert!(l.is_finite() && r.is_finite(), "non-finite output");
        pl = pl.max(l.abs());
        pr = pr.max(r.abs());
    }
    (pl, pr)
}

#[test]
fn laedt_ohne_latenz_mit_der_rastmaske_der_16_knoepfe() {
    let p = lade();
    assert_eq!(p.latenz(), 0, "a graph with latency is refused on a project track");
    let maske: u64 = [3u32, 4, 5, 6, 7, 11, 12, 16, 20, 26, 27, 28, 42, 43, 44, 45].iter().map(|k| 1u64 << (k - 1)).sum();
    assert_eq!(p.rastende(), maske, "latched knobs: {:#x} vs {:#x}", p.rastende(), maske);
    let g: serde_json::Value = serde_json::from_str(&json()).unwrap();
    let regler = g["knoten"].as_array().unwrap().iter().filter(|k| k["art"] == "regler").count();
    assert_eq!(regler, 45);
}

#[test]
fn ist_hoerbar_mit_den_vorgaben() {
    let (l, r) = spiele(&[], 60, 0.8, 0.3);
    for (kanal, peak) in [("l", l), ("r", r)] {
        assert!(peak > 0.05 && peak < 0.9, "peak {kanal} = {peak}");
    }
}

#[test]
fn jeder_filtertyp_mit_jeder_uebersteuerung_laeuft() {
    for typ in 0..6 {
        for pos in 0..3 {
            let regler = [(8, typ as f32 / 5.0), (29, pos as f32 / 2.0), (10, 0.3), (9, 0.7), (28, 12.0 / 36.0)];
            let (l, r) = spiele(&regler, 60, 0.8, 0.2);
            assert!(l > 0.01 && r > 0.01, "filter {typ} od {pos}: peak {l} / {r}");
        }
    }
}

#[test]
fn slice_modus_spielt_die_scheibe_der_note() {
    let slice = [(1, 1.0f32)];
    let (l, _) = spiele(&slice, 1, 0.8, 0.2);
    assert!(l > 0.01, "note 1 plays slice 1: peak {l}");
    let (l, r) = spiele(&slice, 9, 0.8, 0.2);
    assert!(l < 1e-6 && r < 1e-6, "note 9 has no slice in the placeholder table: peak {l} / {r}");
}

/// Plays note 60 for 0.25 s, releases it and plays 0.25 s more (the bit-exact stereo output).
fn spiele_mit_release(regler: &[(usize, f32)]) -> Vec<(f32, f32)> {
    let mut p = lade();
    p.setze_takt(0.0, 2.0 / SR as f64);
    for &(nr, w) in regler {
        p.setze_regler(nr, w);
    }
    p.note_an(60, 0.8);
    let mut aus = Vec::new();
    for i in 0..(0.5 * SR) as usize {
        if i == (0.25 * SR) as usize {
            p.note_aus(60);
        }
        aus.push(p.sample_stereo());
    }
    aus
}

/// Knobs that only act through another knob (a gate) are dead on the default probe of `beispiele_konvention`, by design. Each is swept
/// 0 against 1 here with its gate open and must change the sound. Base setting: Fwd loop (the sound lasts beyond the placeholder).
#[test]
fn gesteuerte_regler_wirken_ueber_ihr_tor() {
    let schleife = (2, 2.0 / 3.0);
    // (knob, gate settings)
    let faelle: Vec<(usize, Vec<(usize, f32)>)> = vec![
        (5, vec![(1, 0.5)]),                              // Slice: Grid mode
        (15, vec![(12, 1.0), (9, 0.5)]),                  // filter env attack, decay, sustain, release: Env depth open, cutoff in the middle
        (16, vec![(12, 1.0), (9, 0.5)]),
        (17, vec![(12, 1.0), (9, 0.5), (16, 0.3)]),
        (18, vec![(12, 1.0), (9, 0.5)]),
        (20, vec![(21, 0.2)]),                            // amp decay: sustain below 1
        (22, vec![]),                                     // amp release: the loop keeps sounding after the note off
        (28, vec![(29, 0.5)]),                            // overdrive amount: position Pre
    ]
    .into_iter()
    .chain((0..3).flat_map(|i| {
        let basis = 30 + 4 * i; // Speed, Wave, Dest, Depth
        [basis, basis + 1, basis + 2].into_iter().map(move |k| (k, vec![(basis + 3, 1.0), (9, 0.5)]))
    }))
    .collect();
    for (knopf, tor) in faelle {
        let basis: Vec<(usize, f32)> = std::iter::once(schleife).chain(tor).collect();
        let (mut a, mut b) = (basis.clone(), basis);
        a.push((knopf, 0.0));
        b.push((knopf, 1.0));
        assert_ne!(spiele_mit_release(&a), spiele_mit_release(&b), "knob {knopf} does not change the sound with its gate open");
    }
}
