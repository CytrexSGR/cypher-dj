//! The Phoenix voice (`phoenix`): analytic checks on small partial files written by the test (pitch, key ratio, scan, loop and hold,
//! the 0.45 sr ceiling, TILT, the level bound, idle voices) and a counting-allocator proof that `prozess` never allocates.
use baukasten_dsp::phoenix::{Eingabe, Einstellung, Phoenix, MAX_TEILTOENE};
use baukasten_dsp::phoenix_datei::{lade_phoenix, PhoenixDatei};
use std::path::PathBuf;

mod alloc_counter;
use alloc_counter::anforderungen;

const SR: f32 = 48_000.0;

/// Writes a v2 file (no phase, no f0 in the records) with `frames` frames of `p` partials and 2 noise bands and loads it.
/// `fa(frame, slot)` gives (freq, amp); the noise bands carry std `resid`.
fn datei(name: &str, frames: u32, p: u32, f0_ref: f32, resid: f32, fa: impl Fn(u32, usize) -> (f32, f32)) -> PhoenixDatei {
    let ordner = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("phoenix_stimme");
    std::fs::create_dir_all(&ordner).unwrap();
    let b = 2u32;
    let schritt = (p * 2 + b).div_ceil(4) * 4;
    let data_offset = 64 + (4 * (b + 1)).div_ceil(16) * 16;
    let mut v = Vec::new();
    v.extend_from_slice(b"PHXP");
    v.extend_from_slice(&2u16.to_le_bytes());
    v.extend_from_slice(&0u16.to_le_bytes());
    for x in [48_000u32, 512, frames, p, b, 1024, data_offset, schritt * 4] { v.extend_from_slice(&x.to_le_bytes()); }
    v.extend_from_slice(&0f32.to_le_bytes());
    v.extend_from_slice(&f0_ref.to_le_bytes());
    v.extend_from_slice(&3u32.to_le_bytes());
    v.resize(64, 0);
    for e in [0.0f32, 4000.0, 24_000.0] { v.extend_from_slice(&e.to_le_bytes()); }
    v.resize(data_offset as usize, 0);
    for fr in 0..frames {
        let mut rec = vec![0f32; schritt as usize];
        for k in 0..p as usize {
            let (f, a) = fa(fr, k);
            rec[k] = f;
            rec[p as usize + k] = a;
        }
        rec[2 * p as usize] = resid;
        rec[2 * p as usize + 1] = resid;
        for x in rec { v.extend_from_slice(&x.to_le_bytes()); }
    }
    let datei = format!("{name}.phx");
    std::fs::write(ordner.join(&datei), &v).unwrap();
    let mut summe = 0usize;
    lade_phoenix(&ordner, &datei, "t", &mut summe).unwrap_or_else(|e| panic!("{e:?}"))
}

fn eingabe() -> Eingabe { Eingabe { hz: 220.0, trig: 0.0, gate: 1.0, rauschen: 0.0, ..Eingabe::default() } }

/// Plays `n` samples on voice 0: trig high on the first sample only.
fn spiele(ph: &mut Phoenix, d: &[PhoenixDatei], mut e: Eingabe, n: usize) -> Vec<f32> {
    (0..n).map(|i| { e.trig = if i == 0 { 1.0 } else { 0.0 }; ph.prozess(0, &e, d) }).collect()
}

/// Rising zero crossings per second over the second half of `y` (the first half is skipped, the tick ramp settles).
fn frequenz(y: &[f32]) -> f32 {
    let h = &y[y.len() / 2..];
    let n = h.windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count();
    n as f32 * SR / h.len() as f32
}
fn spitze(y: &[f32]) -> f32 { y.iter().fold(0.0f32, |m, v| m.max(v.abs())) }
fn rms(y: &[f32]) -> f32 { (y.iter().map(|v| v * v).sum::<f32>() / y.len() as f32).sqrt() }

fn eine_sinus(name: &str, f0_ref: f32) -> PhoenixDatei { datei(name, 4, 1, f0_ref, 0.0, |_, _| (1000.0, 0.5)) }

#[test]
fn ein_slot_klingt_mit_seiner_frequenz() {
    let d = [eine_sinus("eins", 220.0)];
    let mut ph = Phoenix::neu(&Einstellung::default());
    let y = spiele(&mut ph, &d, eingabe(), 48_000);
    let f = frequenz(&y);
    assert!((f - 1000.0).abs() < 2.0, "1 kHz expected, got {f}");
    assert!((spitze(&y) - 0.5).abs() < 0.01, "amplitude 0.5 expected, got {}", spitze(&y));
}

#[test]
fn taste_beim_doppelten_grundton_gibt_das_doppelte() {
    let d = [eine_sinus("zwei", 220.0)];
    let mut ph = Phoenix::neu(&Einstellung::default());
    let y = spiele(&mut ph, &d, Eingabe { hz: 440.0, ..eingabe() }, 48_000);
    let f = frequenz(&y);
    assert!((f - 2000.0).abs() < 3.0, "2 kHz expected, got {f}");
    // `grund` overrides the file's f0_ref: relative to 500 Hz the key 440 is 0.88
    let mut ph = Phoenix::neu(&Einstellung { grund: 500.0, ..Einstellung::default() });
    let f = frequenz(&spiele(&mut ph, &d, Eingabe { hz: 440.0, ..eingabe() }, 48_000));
    assert!((f - 880.0).abs() < 2.0, "880 Hz expected with grund 500, got {f}");
}

#[test]
fn ohne_grundton_wird_die_taste_ignoriert() {
    let d = [eine_sinus("ungestimmt", 0.0)];
    let mut ph = Phoenix::neu(&Einstellung::default());
    let f = frequenz(&spiele(&mut ph, &d, Eingabe { hz: 440.0, ..eingabe() }, 48_000));
    assert!((f - 1000.0).abs() < 2.0, "unpitched file must ignore the key, got {f}");
    // a `grund` makes the key count again
    let mut ph = Phoenix::neu(&Einstellung { grund: 220.0, ..Einstellung::default() });
    let f = frequenz(&spiele(&mut ph, &d, Eingabe { hz: 440.0, ..eingabe() }, 48_000));
    assert!((f - 2000.0).abs() < 3.0, "grund 220 with key 440 gives 2 kHz, got {f}");
}

#[test]
fn tempo_null_pos_scannt_den_gefrorenen_klang() {
    // the partial climbs from 500 Hz (frame 0) to 1500 Hz (frame 3)
    let d = [datei("scan", 4, 1, 220.0, 0.0, |fr, _| (500.0 + 1000.0 * fr as f32 / 3.0, 0.5))];
    let mut f = Vec::new();
    for pos in [0.0f32, 0.5, 1.0] {
        let mut ph = Phoenix::neu(&Einstellung::default());
        f.push(frequenz(&spiele(&mut ph, &d, Eingabe { tempo: 0.0, pos, ..eingabe() }, 48_000)));
    }
    assert!((f[0] - 500.0).abs() < 2.0 && (f[1] - 1000.0).abs() < 3.0 && (f[2] - 1500.0).abs() < 3.0, "scan gave {f:?}");
    // moving the knob while the note runs changes the partial at once (within a tick)
    let mut ph = Phoenix::neu(&Einstellung::default());
    let mut e = Eingabe { tempo: 0.0, pos: 0.0, ..eingabe() };
    let mut y = Vec::new();
    for i in 0..48_000 {
        e.trig = if i == 0 { 1.0 } else { 0.0 };
        if i == 24_000 { e.pos = 1.0; }
        y.push(ph.prozess(0, &e, &d));
    }
    assert!((frequenz(&y[..24_000]) - 500.0).abs() < 6.0);
    assert!((frequenz(&y[24_000 + 500..]) - 1500.0).abs() < 6.0);
}

#[test]
fn schleife_wickelt_und_halten_bleibt_am_ende() {
    // only frame 0 sounds; at tempo 1 the playhead leaves it after 512 samples and reaches the end after 1536
    let d = [datei("schleife", 4, 1, 220.0, 0.0, |fr, _| (1000.0, if fr == 0 { 0.5 } else { 0.0 }))];
    let fenster = |schleife: bool| {
        let mut ph = Phoenix::neu(&Einstellung { schleife, ..Einstellung::default() });
        let y = spiele(&mut ph, &d, Eingabe { tempo: 1.0, ..eingabe() }, 6000);
        (rms(&y[700..1400]), rms(&y[3800..4300]))
    };
    let (halten_mitte, halten_nach) = fenster(false);
    let (wickeln_mitte, wickeln_nach) = fenster(true);
    assert!(halten_nach < 1e-4, "hold: the last frame is silent, got rms {halten_nach}");
    assert!(wickeln_nach > 0.05, "loop: the sound returns after the wrap, got rms {wickeln_nach}");
    assert!(halten_mitte < 1e-4 && wickeln_mitte < 1e-4);
}

#[test]
fn ein_slot_ueber_045_sr_ist_still() {
    // slot 0 at 22 kHz is above 0.45 * 48 kHz, slot 1 at 1 kHz plays
    let d = [datei("decke", 2, 2, 220.0, 0.0, |_, k| (if k == 0 { 22_000.0 } else { 1000.0 }, 0.25))];
    let mut ph = Phoenix::neu(&Einstellung::default());
    let y = spiele(&mut ph, &d, eingabe(), 24_000);
    assert!((frequenz(&y) - 1000.0).abs() < 3.0, "only the 1 kHz slot may sound, got {} Hz", frequenz(&y));
    assert!((spitze(&y) - 0.25).abs() < 0.01);
    // a slot pushed over the ceiling by the key is silent too: 1 kHz at ratio 22 is 22 kHz
    let mut ph = Phoenix::neu(&Einstellung::default());
    let y = spiele(&mut ph, &d, Eingabe { hz: 220.0 * 22.0, ..eingabe() }, 24_000);
    assert!(spitze(&y) < 1e-6, "everything above the ceiling must be silent, peak {}", spitze(&y));
}

/// Amplitude of the sinusoid at `hz` in `y` (a projection over whole cycles: the other partials of these tests are whole cycles too).
fn betrag_bei(y: &[f32], hz: f32) -> f32 {
    let (mut c, mut s) = (0.0f64, 0.0f64);
    for (i, v) in y.iter().enumerate() {
        let w = 2.0 * std::f64::consts::PI * f64::from(hz) * i as f64 / f64::from(SR);
        c += f64::from(*v) * w.cos();
        s += f64::from(*v) * w.sin();
    }
    (2.0 * (c * c + s * s).sqrt() / y.len() as f64) as f32
}

#[test]
fn kipp_folgt_der_formel_bei_gleicher_energie_und_die_summe_bleibt_unter_der_grenze() {
    // two partials, 1 kHz and 4 kHz, 0.05 each (bound 0.1): TILT +-1 moves the balance by the formula, (4)^(+-1.5) = 8 between them, and the level
    // compensation keeps the energy of the partials: the amplitudes are 0.05 * sqrt(2 / (1 + 64)) and 0.05 * 8 * sqrt(2 / 65) at TILT +1
    let d = [datei("kipp", 2, 2, 220.0, 0.0, |_, k| (1000.0 * 4f32.powi(k as i32), 0.05))];
    let spiel = |kipp: f32| { let mut ph = Phoenix::neu(&Einstellung::default()); spiele(&mut ph, &d, Eingabe { kipp, ..eingabe() }, 9600)[4800..].to_vec() };
    let g = (2.0f32 / 65.0).sqrt();
    for (kipp, tief, hoch) in [(1.0f32, 0.05 * g, 0.05 * 8.0 * g), (-1.0, 0.05 * 8.0 * g, 0.05 * g), (0.0, 0.05, 0.05)] {
        let y = spiel(kipp);
        let (t, h) = (betrag_bei(&y, 1000.0), betrag_bei(&y, 4000.0));
        assert!((t - tief).abs() < 0.0015 && (h - hoch).abs() < 0.0015, "tilt {kipp}: 1 kHz {t}, 4 kHz {h}, expected {tief} and {hoch}");
    }
    // a single partial has no balance to move: it keeps its level at every tilt
    let eins = [datei("kipp1", 2, 1, 220.0, 0.0, |_, _| (4000.0, 0.1))];
    for kipp in [-1.0f32, 0.0, 1.0] {
        let mut ph = Phoenix::neu(&Einstellung::default());
        let p = spitze(&spiele(&mut ph, &eins, Eingabe { kipp, ..eingabe() }, 9600));
        assert!((p - 0.1).abs() < 0.003, "one partial at tilt {kipp}: peak {p}");
    }
    // eight partials of 0.1, bound 0.8: the output never passes the bound, and the RMS stays within 0.5 dB of the RMS at tilt 0 over the whole range
    let d8 = [datei("kipp8", 2, 8, 220.0, 0.0, |_, k| (500.0 * (k + 1) as f32, 0.1))];
    let pegel = |kipp: f32| { let mut ph = Phoenix::neu(&Einstellung::default()); let y = spiele(&mut ph, &d8, Eingabe { kipp, ..eingabe() }, 48_000); (spitze(&y), rms(&y[4800..])) };
    let mitte = pegel(0.0).1;
    for kipp in [-1.0f32, -0.5, 0.5, 1.0] {
        let (p, r) = pegel(kipp);
        assert!(p <= 0.8 * 1.001, "bound 0.8 broken at tilt {kipp}: {p}");
        assert!((20.0 * (r / mitte).log10()).abs() < 0.5, "rms at tilt {kipp} is {} dB from the rms at tilt 0", 20.0 * (r / mitte).log10());
    }
}

#[test]
fn leere_und_alte_stimmen_tun_nichts() {
    let d = [eine_sinus("ruhe", 220.0)];
    let mut ph = Phoenix::neu(&Einstellung { ausklang_ms: 100.0, ..Einstellung::default() });
    // never had a note: silence, no control step even with the gate up
    for _ in 0..2000 { assert_eq!(ph.prozess(3, &eingabe(), &d), 0.0); }
    assert_eq!(ph.schritte(), 0);
    assert!(!ph.aktiv(3));
    // a note, then the gate falls: the voice runs for the ausklang (100 ms = 4800 samples), then it stops and costs nothing
    let mut e = eingabe();
    e.trig = 1.0;
    ph.prozess(0, &e, &d);
    e.trig = 0.0;
    for _ in 0..1000 { ph.prozess(0, &e, &d); }
    assert!(ph.aktiv(0));
    e.gate = 0.0;
    let y: Vec<f32> = (0..4000).map(|_| ph.prozess(0, &e, &d)).collect();
    assert!(spitze(&y) > 0.1, "the voice rings on during ausklang");
    for _ in 0..2000 { ph.prozess(0, &e, &d); }
    assert!(!ph.aktiv(0));
    let vor = ph.schritte();
    for _ in 0..5000 { assert_eq!(ph.prozess(0, &e, &d), 0.0); }
    assert_eq!(ph.schritte(), vor, "an idle voice must not do control work");
    // a new note wakes it again
    e.gate = 1.0;
    let y = spiele(&mut ph, &d, e, 4000);
    assert!(spitze(&y) > 0.1);
}

#[test]
fn rausch_anteil_folgt_dem_regler_und_vel_skaliert() {
    // no partial sounds (amp 0), only noise of std 0.1 in both bands
    let d = [datei("rauschen", 2, 1, 220.0, 0.1, |_, _| (1000.0, 0.0))];
    let mut ph = Phoenix::neu(&Einstellung::default());
    let r1 = rms(&spiele(&mut ph, &d, Eingabe { rauschen: 1.0, ..eingabe() }, 48_000)[4800..]);
    assert!((r1 - 0.1).abs() < 0.01, "noise 1 = as analysed (std 0.1), got {r1}");
    let mut ph = Phoenix::neu(&Einstellung::default());
    let r0 = rms(&spiele(&mut ph, &d, Eingabe { rauschen: 0.0, ..eingabe() }, 9600));
    assert_eq!(r0, 0.0);
    let mut ph = Phoenix::neu(&Einstellung::default());
    let r5 = rms(&spiele(&mut ph, &d, Eingabe { rauschen: 9.0, ..eingabe() }, 48_000)[4800..]);
    assert!((r5 - 0.2).abs() < 0.02, "noise gain is capped at 2, got {r5}");
    let mut ph = Phoenix::neu(&Einstellung::default());
    let rv = rms(&spiele(&mut ph, &d, Eingabe { rauschen: 1.0, vel: 0.5, ..eingabe() }, 48_000)[4800..]);
    assert!((rv - 0.05).abs() < 0.006, "vel 0.5 halves the output, got {rv}");
}

#[test]
fn ohne_allokation() {
    let d = [eine_sinus("alloc_a", 220.0), datei("alloc_b", 8, MAX_TEILTOENE as u32, 110.0, 0.05, |fr, k| (110.0 * (k + 1) as f32, 0.01 + 0.001 * fr as f32))];
    let vor = anforderungen();
    let mut ph = Phoenix::neu(&Einstellung::default());
    assert!(anforderungen() > vor, "positive control: construction must allocate");
    let start = anforderungen();
    let mut summe = 0.0f32;
    for i in 0..192_000u32 {
        let e = Eingabe {
            hz: 55.0 * (1.0 + (i / 4000 % 8) as f32),
            trig: if i % 24_000 == 0 { 1.0 } else { 0.0 },
            gate: if i % 24_000 < 20_000 { 1.0 } else { 0.0 },
            pos: (i % 997) as f32 / 997.0,
            tempo: -2.0 + 4.0 * ((i / 64) % 41) as f32 / 40.0,
            rauschen: (i % 311) as f32 / 150.0,
            kipp: -1.0 + 2.0 * ((i / 32) % 17) as f32 / 16.0,
            klang: (i / 24_000 % 2) as f32,
            klang_b: (1 - i / 24_000 % 2) as f32,
            morph: ((i / 50) % 21) as f32 / 20.0,
            spreiz: -1.0 + 2.0 * ((i / 70) % 13) as f32 / 12.0,
            vel: 0.8,
            ..Eingabe::default()
        };
        if i == 100_000 { ph.zuruecksetzen(); }
        for v in [0usize, 5, 15] { summe += ph.prozess(v, &e, &d); }
    }
    assert_eq!(anforderungen(), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
}

#[test]
fn nichtendliche_eingaben_erreichen_den_zustand_nicht() {
    let d = [eine_sinus("nan", 220.0)];
    let mut ph = Phoenix::neu(&Einstellung::default());
    let schlecht = Eingabe { hz: f32::NAN, pos: f32::INFINITY, tempo: f32::NAN, rauschen: f32::NAN, kipp: f32::NAN, vel: f32::NAN, klang: f32::NAN, ..eingabe() };
    for y in spiele(&mut ph, &d, schlecht, 4000) { assert!(y.is_finite()); }
    let gut = spiele(&mut ph, &d, Eingabe { trig: 0.0, ..eingabe() }, 4000);
    assert!(gut.iter().all(|v| v.is_finite()));
}

/// Two files with one partial each: A at `fa` Hz (amp `aa`, noise `ra`), B at `fb` Hz.
fn paar(name: &str, fa: f32, fb: f32, f0_a: f32, f0_b: f32) -> [PhoenixDatei; 2] {
    [datei(&format!("{name}_a"), 4, 1, f0_a, 0.0, |_, _| (fa, 0.2)), datei(&format!("{name}_b"), 6, 1, f0_b, 0.0, |_, _| (fb, 0.1))]
}

#[test]
fn morph_null_ist_a_und_eins_ist_b_genau() {
    let d = paar("morph_gleich", 1000.0, 2000.0, 220.0, 220.0);
    let solo_a = [datei("morph_solo_a", 4, 1, 220.0, 0.0, |_, _| (1000.0, 0.2))];
    let solo_b = [datei("morph_solo_b", 6, 1, 220.0, 0.0, |_, _| (2000.0, 0.1))];
    let e = Eingabe { tempo: 1.0, klang: 0.0, klang_b: 1.0, ..eingabe() };
    let mut ph = Phoenix::neu(&Einstellung::default());
    let a0 = spiele(&mut ph, &d, Eingabe { morph: 0.0, ..e }, 20_000);
    let mut ph = Phoenix::neu(&Einstellung::default());
    let a = spiele(&mut ph, &solo_a, Eingabe { klang_b: 0.0, ..e }, 20_000);
    assert_eq!(a0, a, "morph 0 must equal sound A alone");
    let mut ph = Phoenix::neu(&Einstellung::default());
    let b1 = spiele(&mut ph, &d, Eingabe { morph: 1.0, ..e }, 20_000);
    let mut ph = Phoenix::neu(&Einstellung::default());
    let b = spiele(&mut ph, &solo_b, Eingabe { klang: 0.0, klang_b: 0.0, ..e }, 20_000);
    assert_eq!(b1, b, "morph 1 must equal sound B alone");
    assert!(spitze(&a) > 0.15 && spitze(&b) > 0.05);
}

#[test]
fn morph_halb_von_1k_und_2k_gibt_1414_hz_und_die_summe_bleibt_in_der_grenze() {
    let d = paar("morph_halb", 1000.0, 2000.0, 220.0, 220.0);
    let mut ph = Phoenix::neu(&Einstellung::default());
    let y = spiele(&mut ph, &d, Eingabe { morph: 0.5, tempo: 0.0, klang_b: 1.0, ..eingabe() }, 48_000);
    let f = frequenz(&y);
    assert!((f - 1414.2).abs() < 4.0, "1414 Hz expected, got {f}");
    // amp mixes linearly 0.5 * 0.2 + 0.5 * 0.1, and never passes the mixed bound
    assert!((spitze(&y) - 0.15).abs() < 0.005, "peak {}", spitze(&y));
    // eight partials in each file: the sum of the mix stays under the linear mix of both bounds, whatever TILT does
    let d8 = [datei("morph8_a", 4, 8, 220.0, 0.0, |_, k| (500.0 * (k + 1) as f32, 0.1)),
              datei("morph8_b", 4, 8, 220.0, 0.0, |_, k| (700.0 * (k + 1) as f32, 0.03))];
    for m in [0.25f32, 0.5, 0.8] {
        let grenze = (1.0 - m) * 0.8 + m * 0.24;
        for kipp in [-1.0f32, 0.0, 1.0] {
            let mut ph = Phoenix::neu(&Einstellung::default());
            let p = spitze(&spiele(&mut ph, &d8, Eingabe { morph: m, kipp, klang_b: 1.0, ..eingabe() }, 24_000));
            assert!(p <= grenze * 1.001, "bound {grenze} broken at morph {m} tilt {kipp}: {p}");
        }
    }
}

#[test]
fn morph_nimmt_die_taste_relativ_zum_grundton_jeder_datei() {
    // B is 1500 Hz with f0_ref 250: at key 500 it sounds at 3000, A at 1000: the log mean is 1732
    let d = paar("morph_grund", 1000.0, 1500.0, 500.0, 250.0);
    let mut ph = Phoenix::neu(&Einstellung::default());
    let f = frequenz(&spiele(&mut ph, &d, Eingabe { hz: 500.0, morph: 0.5, tempo: 0.0, klang_b: 1.0, ..eingabe() }, 48_000));
    assert!((f - 1732.0).abs() < 5.0, "1732 Hz expected, got {f}");
}

#[test]
fn morph_ein_slot_nur_auf_einer_seite_blendet_an_ort_und_stelle() {
    // slot 1 (3 kHz) sounds in A only; at morph 0.25 it keeps 3 kHz with 0.75 of its amp
    let a = datei("morph_einseitig_a", 4, 2, 0.0, 0.0, |_, k| (if k == 0 { 1000.0 } else { 3000.0 }, 0.1));
    let b = datei("morph_einseitig_b", 4, 2, 0.0, 0.0, |_, k| (if k == 0 { 1000.0 } else { 3000.0 }, if k == 0 { 0.1 } else { 0.0 }));
    let d = [a, b];
    let mut ph = Phoenix::neu(&Einstellung::default());
    let y = spiele(&mut ph, &d, Eingabe { morph: 0.25, tempo: 0.0, klang_b: 1.0, ..eingabe() }, 48_000);
    let lauf = |f: f32| { // single-bin correlation over whole periods
        let (mut c, mut s) = (0.0f64, 0.0f64);
        for (i, v) in y[24_000..].iter().enumerate() {
            let w = 2.0 * std::f64::consts::PI * f64::from(f) * i as f64 / 48_000.0;
            c += f64::from(*v) * w.cos();
            s += f64::from(*v) * w.sin();
        }
        2.0 * (c * c + s * s).sqrt() / 24_000.0
    };
    assert!((lauf(1000.0) - 0.1).abs() < 0.005, "1 kHz slot, {}", lauf(1000.0));
    assert!((lauf(3000.0) - 0.075).abs() < 0.005, "3 kHz slot fades with 1 - m, {}", lauf(3000.0));
}

#[test]
fn morph_mischt_das_rauschen_linear() {
    // no partials, noise std 0.1 in A and 0.3 in B: at morph 0.5 the bands mix to 0.2, at 1 it is B's 0.3
    let d = [datei("morph_rausch_a", 2, 1, 220.0, 0.1, |_, _| (1000.0, 0.0)), datei("morph_rausch_b", 2, 1, 220.0, 0.3, |_, _| (1000.0, 0.0))];
    let r = |m: f32| {
        let mut ph = Phoenix::neu(&Einstellung::default());
        rms(&spiele(&mut ph, &d, Eingabe { morph: m, klang_b: 1.0, rauschen: 1.0, ..eingabe() }, 48_000)[4800..])
    };
    assert!((r(0.0) - 0.1).abs() < 0.01, "morph 0 noise {}", r(0.0));
    assert!((r(0.5) - 0.2).abs() < 0.02, "morph 0.5 noise {}", r(0.5));
    assert!((r(1.0) - 0.3).abs() < 0.03, "morph 1 noise {}", r(1.0));
}

#[test]
fn spreiz_null_laesst_die_frequenzen_und_eins_quadriert_das_verhaeltnis() {
    // harmonics 100, 200, 300 Hz with f0_ref 100 at key 100
    let d = [datei("spreiz", 2, 3, 100.0, 0.0, |_, k| (100.0 * (k + 1) as f32, 0.1))];
    let e = Eingabe { hz: 100.0, tempo: 0.0, ..eingabe() };
    let mut ph = Phoenix::neu(&Einstellung::default());
    let null = spiele(&mut ph, &d, Eingabe { spreiz: 0.0, ..e }, 24_000);
    let mut ph = Phoenix::neu(&Einstellung::default());
    let ohne = spiele(&mut ph, &d, e, 24_000);
    assert_eq!(null, ohne);
    let lauf = |y: &[f32], f: f32| {
        let (mut c, mut s) = (0.0f64, 0.0f64);
        for (i, v) in y[12_000..].iter().enumerate() {
            let w = 2.0 * std::f64::consts::PI * f64::from(f) * i as f64 / 48_000.0;
            c += f64::from(*v) * w.cos();
            s += f64::from(*v) * w.sin();
        }
        2.0 * (c * c + s * s).sqrt() / 12_000.0
    };
    let mut ph = Phoenix::neu(&Einstellung::default());
    let y = spiele(&mut ph, &d, Eingabe { spreiz: 1.0, ..e }, 24_000);
    // 100 stays, 200 -> 400, 300 -> 900
    assert!(lauf(&y, 900.0) > 0.05 && lauf(&y, 400.0) > 0.05 && lauf(&y, 100.0) > 0.05, "{} {} {}", lauf(&y, 100.0), lauf(&y, 400.0), lauf(&y, 900.0));
    assert!(lauf(&y, 300.0) < 0.005 && lauf(&y, 200.0) < 0.005);
}

/// Plays voice 0 for `n` samples with the gate held and strikes it again at sample `neu` (trig low in between).
fn restrike(ph: &mut Phoenix, d: &[PhoenixDatei], mut e: Eingabe, neu: usize, n: usize) -> Vec<f32> {
    (0..n).map(|i| { e.trig = if i == 0 || i == neu { 1.0 } else { 0.0 }; ph.prozess(0, &e, d) }).collect()
}

fn largest_step(y: &[f32]) -> f32 { y.windows(2).fold(0.0f32, |m, w| m.max((w[1] - w[0]).abs())) }

#[test]
fn a_restrike_of_a_sounding_voice_does_not_click() {
    let d = [eine_sinus("restrike", 220.0)];
    let mut ph = Phoenix::neu(&Einstellung::default());
    let steady = spiele(&mut ph, &d, eingabe(), 24_000);
    let limit = 1.7 * largest_step(&steady[9000..]);
    // strike again at a positive and at a negative peak of the held note
    for range in [(10_000..10_048, 1.0f32), (10_000..10_048, -1.0)] {
        let neu = range.0.clone().max_by(|&a, &b| (steady[a] * range.1).total_cmp(&(steady[b] * range.1))).unwrap() + 1;
        let mut ph = Phoenix::neu(&Einstellung::default());
        let y = restrike(&mut ph, &d, eingabe(), neu, 24_000);
        let step = largest_step(&y[neu - 1..neu + 300]);
        assert!(step <= limit, "restrike at {neu}: step {step}, steady limit {limit}");
    }
}

#[test]
fn a_restrike_does_not_cut_the_noise_tail() {
    let d = [datei("restrike_noise", 2, 1, 220.0, 0.1, |_, _| (1000.0, 0.0))];
    let mut ph = Phoenix::neu(&Einstellung::default());
    let y = restrike(&mut ph, &d, Eingabe { rauschen: 1.0, ..eingabe() }, 10_000, 10_100);
    let after = rms(&y[10_000..10_016]);
    assert!(after > 0.05, "the noise dropped out on the restrike: rms {after}");
}

/// Beyond the short fade of the old sound a restrike is, bit for bit, the first strike of a voice.
#[test]
fn after_the_fade_a_restrike_sounds_like_a_first_strike() {
    let d = [datei("restrike_same", 8, 5, 220.0, 0.05, |fr, k| (220.0 * (k + 1) as f32, 0.05 + 0.005 * fr as f32))];
    let e = Eingabe { rauschen: 1.0, ..eingabe() };
    let first = spiele(&mut Phoenix::neu(&Einstellung::default()), &d, e, 4000);
    let y = restrike(&mut Phoenix::neu(&Einstellung::default()), &d, e, 7001, 11_001);
    assert_eq!(&y[..4000], &first[..], "the first strike itself");
    assert_eq!(&y[7001 + 64..], &first[64..]);
}

#[test]
fn spreiz_schiebt_slots_ueber_045_sr_in_die_stille_und_ungestimmt_nimmt_slot_null() {
    let d = [datei("spreiz_decke", 2, 2, 100.0, 0.0, |_, k| (if k == 0 { 100.0 } else { 3000.0 }, 0.1))];
    let mut ph = Phoenix::neu(&Einstellung::default());
    // 3000 -> 100 * 30^2 = 90000 Hz: silent; the 100 Hz slot is the only sound
    let y = spiele(&mut ph, &d, Eingabe { hz: 100.0, tempo: 0.0, spreiz: 1.0, ..eingabe() }, 24_000);
    assert!((spitze(&y) - 0.1).abs() < 0.01 && (frequenz(&y) - 100.0).abs() < 2.0, "peak {} f {}", spitze(&y), frequenz(&y));
    // unpitched: the centre is slot 0 (500 Hz), slot 1 at 1 kHz goes to 2 kHz, slot 0 stays
    let d0 = [datei("spreiz_frei", 2, 2, 0.0, 0.0, |_, k| (if k == 0 { 500.0 } else { 1000.0 }, 0.1))];
    let mut ph = Phoenix::neu(&Einstellung::default());
    let y = spiele(&mut ph, &d0, Eingabe { tempo: 0.0, spreiz: 1.0, ..eingabe() }, 48_000);
    let (mut c, mut s) = (0.0f64, 0.0f64);
    for (i, v) in y[24_000..].iter().enumerate() {
        let w = 2.0 * std::f64::consts::PI * 2000.0 * i as f64 / 48_000.0;
        c += f64::from(*v) * w.cos();
        s += f64::from(*v) * w.sin();
    }
    assert!(2.0 * (c * c + s * s).sqrt() / 24_000.0 > 0.05, "the 1 kHz slot must move to 2 kHz");
}
