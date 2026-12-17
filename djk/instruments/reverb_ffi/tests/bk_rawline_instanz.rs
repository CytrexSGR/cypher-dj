//! The RAWLINE accent on the instance path. The offline voice tests set the latched accent knob once and leave it; the core does not:
//! at the start of every block it writes every knob k1..k64 from the snapshot (`cypher_bk_regler`, a latched knob takes the value at
//! once), and the per-note lock value of a latched knob arrives only as `cypher_bk_regler_bei` at the sample of the note. A graph that
//! reads the accent knob continuously loses the boost after the first block of the note (5 ms). This test replays that event order
//! (knob loop per block, then the note events of the block, then the per-note knob value) against the shipped voice graph and asks for
//! the accent level (+3 dB at the start), a sweep that rises from accent to accent (the cutoff is read from a probe of the graph), and a
//! slide note after a short gate time: no new attack (main envelope) and audible (level above -30 dB of the plain note).
use hall_ffi::baukasten::*;
use std::ffi::CString;

const SR: f64 = 48_000.0;
const BLOCK: usize = 256;
const K_ACCENT: u32 = 25;
const K_SLIDE: u32 = 26;
const K_GATE: u32 = 12;
const NOTE: u8 = 45; // a2
const SCHRITTE: usize = 8;

fn graph() -> String {
    std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../modular_dsp/demos/rawline-stimme.json")).expect("demos/rawline-stimme.json")
}

/// The graph with both output edges moved to the inner port `port` (a probe); the builder writes one edge per line
fn sonde(port: &str) -> String {
    graph()
        .lines()
        .map(|z| match (z.contains("\"nach\": \"aus.l\""), z.contains("\"nach\": \"aus.r\"")) {
            (false, false) => z.to_string(),
            (l, _) => {
                let (seite, komma) = (if l { "l" } else { "r" }, if z.trim_end().ends_with(',') { "," } else { "" });
                format!("    {{\"von\": \"{port}\", \"nach\": \"aus.{seite}\"}}{komma}")
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// How the arrangement reports the lock lane to the knob loop of a block: `Nein` = not at all (the knob keeps the snapshot value, the lock
/// arrives only per note), `Halten` = the lane value of the step that holds the last sample of the block (a `sprung` lane, `auto_geraet`).
#[derive(Clone, Copy, Debug)]
enum Bahn {
    Nein,
    Halten,
}

/// One step is a sixteenth at 125 BPM; the note-off falls on `tor` of it. `lock(i)` / `slide(i)` are the per-note accent and slide values of
/// step i. A step with the slide lock overlaps: the previous note ends only after it started (a legato note on the one voice).
fn spiele(graph: &str, lock: impl Fn(usize) -> f32, slide: impl Fn(usize) -> f32, tor: f64, bahn: Bahn) -> (Vec<f32>, usize) {
    let c = CString::new(graph).unwrap();
    let mut fehler = [0 as std::ffi::c_char; 256];
    let h = cypher_bk_neu(c.as_ptr(), SR, fehler.as_mut_ptr(), fehler.len());
    assert!(!h.is_null(), "voice graph did not translate");
    assert_eq!((cypher_bk_rastende(h) >> (K_ACCENT - 1)) & 1, 1, "the accent knob must be latched");
    assert_eq!((cypher_bk_rastende(h) >> (K_SLIDE - 1)) & 1, 1, "the slide knob must be latched");
    let vorgabe: Vec<f32> = (1..=64).map(|k| cypher_bk_regler_vorgabe(h, k)).collect();
    let schritt = (60.0 / 125.0 / 4.0 * SR).round() as usize;
    let gesamt = SCHRITTE * schritt;
    let mut y = Vec::with_capacity(gesamt + BLOCK);
    let (mut s0, mut i_schritt) = (0usize, 0usize);
    while s0 < gesamt {
        // the knob loop of the arrangement sink: every knob from the snapshot, the locks included
        for (k, v) in vorgabe.iter().enumerate() {
            let nr = k as u32 + 1;
            let letzter = ((s0 + BLOCK - 1) / schritt).min(SCHRITTE - 1);
            let v = match bahn {
                Bahn::Halten if nr == K_ACCENT => lock(letzter),
                Bahn::Halten if nr == K_SLIDE => slide(letzter),
                _ if nr == K_GATE => (tor as f32).min(1.0), // the Gate knob: 1 = whole note, below it the gate time
                _ => *v,
            };
            cypher_bk_regler(h, nr, v);
        }
        // the note events of the block, then the per-note knob values (the order of `ArrBkSenke::block`)
        let mut regler = None;
        for i in 0..SCHRITTE {
            let (an, aus) = (i * schritt, i * schritt + schritt / 2);
            // the key of a step that is followed by a slide step is released after the next note started: no note-off of its own
            let ueberlappt = i + 1 < SCHRITTE && slide(i + 1) > 0.5;
            let ton = NOTE + (slide(i) > 0.5) as u8 * 12; // a slide step glides to the octave above
            if (s0..s0 + BLOCK).contains(&aus) && !ueberlappt {
                assert_eq!(cypher_bk_note_aus(h, (aus - s0) as u32, ton), 0);
            }
            if (s0..s0 + BLOCK).contains(&an) {
                assert_eq!(cypher_bk_note_an(h, (an - s0) as u32, ton, 0.8), 0);
                regler = Some(((an - s0) as u32, lock(i), slide(i)));
                i_schritt = i;
            }
        }
        if let Some((versatz, a, sl)) = regler {
            assert_eq!(cypher_bk_regler_bei(h, versatz, K_ACCENT, a), 0, "step {i_schritt}");
            assert_eq!(cypher_bk_regler_bei(h, versatz, K_SLIDE, sl), 0, "step {i_schritt}");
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

fn fenster(y: &[f32], schritt: usize, i: usize, von: f64, bis: f64) -> Vec<f32> {
    y[i * schritt + (von * SR) as usize..i * schritt + (bis * SR) as usize].to_vec()
}

/// RMS gain of the all-accent run over the plain run, window `von..bis` seconds from the start of steps 1..8
fn gewinn_db(von: f64, bis: f64, bahn: Bahn) -> f64 {
    let g = graph();
    let ((mit, schritt), (ohne, _)) = (spiele(&g, |_| 1.0, |_| 0.0, 1.0, bahn), spiele(&g, |_| 0.0, |_| 0.0, 1.0, bahn));
    let f = |y: &[f32]| -> Vec<f32> { (1..SCHRITTE).flat_map(|i| fenster(y, schritt, i, von, bis)).collect() };
    rms_db(&f(&mit)) - rms_db(&f(&ohne))
}

fn akzent_wirkt(bahn: Bahn) {
    let (anfang, kurz) = (gewinn_db(0.0, 0.02, bahn), gewinn_db(0.0, 0.06, bahn));
    println!("MESS instance accent RMS gain ({bahn:?}): first 20 ms {anfang:+.2} dB, first 60 ms {kurz:+.2} dB");
    assert!(anfang > 2.0, "{bahn:?}: first 20 ms {anfang:+.2} dB, expected the boost of about +3 dB");
    assert!(kurz > 1.0, "{bahn:?}: first 60 ms {kurz:+.2} dB, expected about +2 dB");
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
    let g = graph();
    let ((wechsel, schritt), (ohne, _)) =
        (spiele(&g, |i| (i % 2 == 0) as u8 as f32, |_| 0.0, 1.0, Bahn::Nein), spiele(&g, |_| 0.0, |_| 0.0, 1.0, Bahn::Nein));
    for i in 1..SCHRITTE {
        let d = rms_db(&fenster(&wechsel, schritt, i, 0.0, 0.06)) - rms_db(&fenster(&ohne, schritt, i, 0.0, 0.06));
        println!("MESS alternating accent, step {i}: {d:+.2} dB");
    }
    for i in [3usize, 5, 7] {
        let d = rms_db(&fenster(&wechsel, schritt, i, 0.0, 0.06)) - rms_db(&fenster(&ohne, schritt, i, 0.0, 0.06));
        assert!(d.abs() < 0.5, "plain step {i} after an accented one: {d:+.2} dB against the all-plain run");
    }
    for i in [2usize, 4, 6] {
        let d = rms_db(&fenster(&wechsel, schritt, i, 0.0, 0.06)) - rms_db(&fenster(&ohne, schritt, i, 0.0, 0.06));
        assert!(d > 1.0, "accented step {i}: {d:+.2} dB against the all-plain run, expected about +2 dB");
    }
}

/// The sweep memory on the instance path: four accented steps in a row open the cutoff further each time (peak per step rises)
#[test]
fn sweep_steigt_ueber_vier_akzente_auf_dem_instanzpfad() {
    let (y, schritt) = spiele(&sonde("cu_hz.aus"), |i| (1..5).contains(&i) as u8 as f32, |_| 0.0, 1.0, Bahn::Nein);
    let spitze = |i: usize| fenster(&y, schritt, i, 0.0, 0.1).iter().cloned().fold(0.0f32, f32::max);
    let p: Vec<f32> = (1..5).map(spitze).collect();
    println!("MESS instance cutoff peaks over four accents: {p:?}");
    for w in p.windows(2) {
        assert!(w[1] > w[0] * 1.005, "cutoff peak must rise from accent to accent: {p:?}");
    }
}

/// A short gate (k12 = 0.1: the gate closes well before the step ends) followed by a slide step: the slide note is a continuation, not an
/// attack. The main envelope of the accent circuit (`ak_ak.meg`) does not restart at the slide note (no jump up), the pitch glides (the
/// probe `sl_hz.aus` has no jump to the new pitch in the first sample) and the output stays above -30 dB of the plain note.
#[test]
fn slide_nach_kurzem_gate_hat_keinen_neuen_anschlag_und_bleibt_hoerbar() {
    let slide = |i: usize| (i == 3) as u8 as f32;
    let (meg, schritt) = spiele(&sonde("ak_ak.meg"), |_| 0.0, slide, 0.1, Bahn::Nein);
    let vor = meg[3 * schritt - 1];
    let nach = fenster(&meg, schritt, 3, 0.0, 0.01);
    let hoch = nach.iter().cloned().fold(0.0f32, f32::max);
    println!("MESS slide after a short gate: meg before {vor:.4}, highest in the first 10 ms {hoch:.4}");
    assert!(hoch <= vor + 0.01, "the slide note must not restart the main envelope: before {vor}, highest {hoch}");
    let (hz, _) = spiele(&sonde("sl_hz.aus"), |_| 0.0, slide, 0.1, Bahn::Nein);
    let (alt, neu) = (hz[3 * schritt - 1], hz[3 * schritt]);
    assert!((neu / alt - 1.0).abs() < 0.05, "no pitch jump at a slide: {alt} -> {neu}");
    // audible: the output of the slide step against the same step of the all-plain run
    let g = graph();
    let (mit, _) = spiele(&g, |_| 0.0, slide, 0.1, Bahn::Nein);
    let (norm, _) = spiele(&g, |_| 0.0, |_| 0.0, 0.1, Bahn::Nein);
    let d = rms_db(&fenster(&mit, schritt, 3, 0.0, 0.1)) - rms_db(&fenster(&norm, schritt, 3, 0.0, 0.1));
    println!("MESS slide after a short gate: level {d:+.2} dB against the plain note");
    assert!(d > -30.0, "slide note after a short gate is {d:+.2} dB against the plain note, expected above -30 dB");
}

/// Two touching notes (the first is still held when the second starts), the second with the slide lock `slide`; returns the probe `port`
/// of the 300 ms after the second note, in blocks as the host plays them.
fn anstossend(port: &str, slide: f32) -> Vec<f32> {
    let c = CString::new(sonde(port)).unwrap();
    let mut fehler = [0 as std::ffi::c_char; 256];
    let h = cypher_bk_neu(c.as_ptr(), SR, fehler.as_mut_ptr(), fehler.len());
    assert!(!h.is_null(), "voice graph did not translate");
    let vorgabe: Vec<f32> = (1..=64).map(|k| cypher_bk_regler_vorgabe(h, k)).collect();
    let block = |h, y: &mut Vec<f32>, an: Option<(u8, f32)>| {
        for (k, v) in vorgabe.iter().enumerate() {
            cypher_bk_regler(h, k as u32 + 1, *v); // the snapshot, the locks included (the slide lock is back to its snapshot at each block)
        }
        if let Some((ton, sl)) = an {
            assert_eq!(cypher_bk_note_an(h, 0, ton, 0.8), 0);
            assert_eq!(cypher_bk_regler_bei(h, 0, K_SLIDE, sl), 0);
        }
        let (mut l, mut r) = (vec![0.0f32; BLOCK], vec![0.0f32; BLOCK]);
        assert_eq!(cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), BLOCK), 0);
        y.extend(l.iter().zip(&r).map(|(a, b)| 0.5 * (a + b)));
    };
    let mut y = Vec::new();
    block(h, &mut y, Some((NOTE, 0.0)));
    for _ in 0..(0.1 * SR as f64) as usize / BLOCK {
        block(h, &mut y, None);
    }
    let start = y.len();
    block(h, &mut y, Some((NOTE + 12, slide)));
    for _ in 0..(0.3 * SR as f64) as usize / BLOCK {
        block(h, &mut y, None);
    }
    cypher_bk_frei(h);
    y.split_off(start)
}

/// [T05b] Legato exists only with slide: two touching notes without the slide lock are two attacks (no legato flag, the pitch steps at once);
/// with the lock on the target note there is one legato note and the pitch glides (slide time 60 ms)
#[test]
fn anstossende_noten_ohne_slide_schlagen_neu_an_und_mit_slide_gleiten_sie() {
    let legato = |s: f32| anstossend("ak_ak.legato", s).iter().cloned().fold(0.0f32, f32::max);
    let (ohne, mit) = (legato(0.0), legato(1.0));
    println!("MESS instance path legato flag: without slide {ohne:.2}, with slide {mit:.2}");
    assert!(ohne < 0.5, "without slide: two attacks, legato flag {ohne}");
    assert!(mit > 0.5, "with slide: one legato note, legato flag {mit}");
    let hz = |s: f32| anstossend("sl_hz.aus", s);
    let (a, b) = (hz(0.0), hz(1.0));
    let ziel = a[a.len() - 1];
    let nach = |y: &Vec<f32>, ms: f64| y[(ms * 0.001 * SR as f64) as usize];
    let (a10, b10) = (nach(&a, 10.0), nach(&b, 10.0));
    // time to 90 % of the way from the old pitch to the new one
    let alt = 110.0f32; // the first note (45)
    let t90 = |y: &Vec<f32>| y.iter().position(|v| (v - alt) / (ziel - alt) > 0.9).unwrap_or(y.len()) as f64 / SR as f64 * 1000.0;
    println!("MESS instance path pitch {alt:.1} -> {ziel:.1} Hz: 10 ms after, without slide {a10:.1}, with slide {b10:.1}; 90 % after {:.1} ms vs {:.1} ms",
        t90(&a), t90(&b));
    assert!((a10 - ziel).abs() / ziel < 0.01, "without slide the pitch steps at once: {a10} of {ziel}");
    assert!(b10 < ziel * 0.9, "with slide the pitch is still gliding after 10 ms: {b10} of {ziel}");
    assert!(t90(&b) > 30.0 && t90(&b) < 300.0, "the glide takes about the slide time (60 ms): 90 % at {} ms", t90(&b));
}
