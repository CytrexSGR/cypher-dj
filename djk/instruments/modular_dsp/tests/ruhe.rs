//! Insert stage sleep (D2, round 2): which effect graphs may sleep on silence, what the device reports from inside (its inner peak),
//! and that a stage which slept answers like one that did not.
//!
//! The rule of the stage (mirrored here by `Stufe`): it sleeps when the input peak, the output peak AND the inner peak of the device
//! have been below `SCHWELLE` without a gap for the hold time `halte_samples(grenze)`: the longest single audio-holding buffer plus
//! one second, at least 2 s (round 3; round 2 held twice the SUM of the buffers). The inner peak is the largest value any
//! audio-holding buffer received and any untainted audio node put out during the call; it is what shows a loop that rings on behind a
//! closed mix knob.
//!
//! Instrument mode (task 3.1 of the real-time headroom plan, end of the file): which instrument graphs may sleep while no voice is held,
//! the verdicts of the listening project's graphs, and twins of a woken instrument against one that ran through the silence.
use baukasten_dsp::ruhe::{halte_samples, pruefe, tabelle, ueberschrieben, Speicher, Ueber, Zeit, SCHWELLE};
use baukasten_dsp::{uebersetze, uebersetze_mit_wurzel, Programm, ARTEN, REGLER};

const SR: f32 = 48_000.0;
const BLOCK: usize = 256;

fn graph(knoten: &str, kanten: &str) -> String {
    format!(r#"{{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{knoten}],"kanten":[{kanten}]}}"#)
}

const EIN_AUS: &str = r#"{"id":"e","art":"eingang"},{"id":"o","art":"ausgang"}"#;

/// the stage's own sleep rule on the three peaks of a block
struct Stufe { stille: u64, halte: u64 }
impl Stufe {
    fn neu(grenze: u64) -> Self { Stufe { stille: 0, halte: halte_samples(grenze, SR) } }
    /// true once the stage would sleep (a NaN or any value at the threshold counts as loud)
    fn block(&mut self, ein: f32, aus: f32, innen: f32) -> bool {
        if ein < SCHWELLE && aus < SCHWELLE && innen < SCHWELLE { self.stille += BLOCK as u64; } else { self.stille = 0; }
        self.stille >= self.halte
    }
}

/// one block of the device: (input peak, output peak, inner peak, output)
fn rechne(p: &mut Programm, ein: &mut dyn FnMut(usize) -> (f32, f32), n0: usize) -> (f32, f32, f32, Vec<(f32, f32)>) {
    let (mut pe, mut pa) = (0.0f32, 0.0f32);
    let mut y = Vec::with_capacity(BLOCK);
    for i in 0..BLOCK {
        let (l, r) = ein(n0 + i);
        pe = pe.max(l.abs()).max(r.abs());
        p.setze_eingang(l, r);
        let (a, b) = p.sample_stereo();
        pa = if a.is_nan() || b.is_nan() { f32::NAN } else { pa.max(a.abs()).max(b.abs()) };
        y.push((a, b));
    }
    (pe, pa, p.innere_spitze(), y)
}

fn stille(_: usize) -> (f32, f32) { (0.0, 0.0) }

/// pink-ish noise at about -12 dBFS (peak 0.25), deterministic
struct Rosa { s: u64, b: [f32; 3] }
impl Rosa {
    fn neu() -> Self { Rosa { s: 0x9E37_79B9_7F4A_7C15, b: [0.0; 3] } }
    fn weiss(&mut self) -> f32 {
        self.s ^= self.s << 13; self.s ^= self.s >> 7; self.s ^= self.s << 17;
        ((self.s >> 40) as f32 / (1u64 << 24) as f32) * 2.0 - 1.0
    }
    fn next(&mut self) -> f32 {
        let w = self.weiss();
        self.b[0] = 0.99765 * self.b[0] + w * 0.0990460;
        self.b[1] = 0.96300 * self.b[1] + w * 0.2965164;
        self.b[2] = 0.57000 * self.b[2] + w * 1.0526913;
        (self.b[0] + self.b[1] + self.b[2] + w * 0.1848) * 0.06
    }
}
fn rauschen(sekunden: f32) -> Vec<(f32, f32)> {
    let mut r = Rosa::neu();
    (0..(sekunden * SR) as usize).map(|_| (r.next(), r.next())).collect()
}

#[test]
fn durchreichen_ist_tauglich_mit_grenze_eins() {
    let u = pruefe(&graph(EIN_AUS, r#"{"von":"e.l","nach":"o.l"},{"von":"e.r","nach":"o.r"}"#), SR);
    assert!(u.tauglich, "{}", u.grund);
    assert_eq!(u.grenze, 1);
    // no audio memory: the hold is the 2 s floor
    assert_eq!(halte_samples(u.grenze, SR), 2 * SR as u64);
}

#[test]
fn delay_grenze_ist_ein_ring_in_zweierpotenz() {
    // max 1000 ms at 48 kHz: 48000 + 8 -> ring of 65536 per channel; the longest single buffer is one ring, the sum both
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"d","art":"delay","max":1000,"zeit":300,"fb":0}}"#),
        r#"{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    assert_eq!(u.grenze, 65_536);
    assert_eq!(u.summe, 2 * 65_536);
    // the hold is the longest buffer plus one second: 65536 + 48000 samples
    assert_eq!(halte_samples(u.grenze, SR), 65_536 + 48_000);
}

/// The bound is the longest buffer whatever the feedback: the ring-down terms of round one are gone, the loop is watched instead.
#[test]
fn rueckkopplung_aendert_die_grenze_nicht() {
    let mit = |fb: &str| pruefe(&graph(
        &format!(r#"{EIN_AUS},{{"id":"k","art":"regler","nr":2,"min":0,"max":0.9}},{{"id":"d","art":"delay","max":2000,"zeit":300{fb}}}"#),
        r#"{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}"#,
    ), SR);
    for fb in ["", r#","fb":0.9"#, r#","fb":0"#] {
        let u = mit(fb);
        assert!(u.tauglich, "{}", u.grund);
        assert_eq!(u.grenze, 131_072, "fb {fb}");
    }
}

/// 1. Echo with feedback 0.9 and the mix knob at 0, one impulse, then silence. The output stays exactly silent, the inner peak shows
/// the loop: the stage stays awake while the loop rings and sleeps only after the loop has fallen below the threshold plus the hold.
#[test]
fn echo_schleife_bei_mix_null_haelt_die_stufe_wach() {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"d","art":"delay","max":100,"zeit":50,"fb":0.9,"mix":0,"daempf":0,"glatt":0}}"#),
        r#"{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    let mut p = uebersetze(&g, SR).unwrap();
    let mut stufe = Stufe::neu(u.grenze);
    let impuls = |n: usize| if n == 0 { (1.0, 1.0) } else { (0.0, 0.0) };
    let mut schlief = None;
    let mut n = 0usize;
    while n < 30 * SR as usize {
        let (pe, pa, innen, _) = rechne(&mut p, &mut |i| impuls(i), n);
        // block 0 carries the dry impulse itself; after it the closed mix knob leaves the output exactly silent
        assert!(n == 0 || pa == 0.0, "the closed mix knob must leave the output silent, got {pa} at {n}");
        n += BLOCK;
        if stufe.block(pe, pa, innen) { schlief = Some(n); break; }
    }
    // 0.9^k < 1e-7 needs k = 153 passes of 50 ms (2400 samples): 7.65 s; plus the hold of 2 s
    let t = schlief.expect("never slept") as f32 / SR;
    assert!(t > 7.6 + 2.0, "slept at {t} s while the loop still rang");
    assert!(t < 7.8 + 2.0 + 0.5, "slept late, at {t} s");
}

/// 1b. Raising the mix during the silence gives the same echoes as a twin that never slept: while the loop rings the stage is awake,
/// so both run; the sleeping one has to be bit equal to the one that never could.
#[test]
fn mix_waehrend_der_stille_hoert_dieselben_echos() {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"k","art":"regler","nr":1,"min":0,"max":1}},{{"id":"d","art":"delay","max":100,"zeit":50,"fb":0.9,"daempf":0,"glatt":0}}"#),
        r#"{"von":"k.aus","nach":"d.mix"},{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    let (mut a, mut b) = (uebersetze(&g, SR).unwrap(), uebersetze(&g, SR).unwrap());
    let mut stufe = Stufe::neu(u.grenze);
    let impuls = |n: usize| if n == 0 { (1.0, 1.0) } else { (0.0, 0.0) };
    a.setze_regler(1, 0.0);
    b.setze_regler(1, 0.0);
    let mut schlaeft = false;
    let mut n = 0usize;
    // 3 s with the mix closed: B follows the stage's rule (it would skip blocks once asleep); at this point it must be awake
    while n < 3 * SR as usize {
        let (_, _, _, ya) = rechne(&mut a, &mut |i| impuls(i), n);
        let (pe, pa, innen, yb) = rechne(&mut b, &mut |i| impuls(i), n);
        assert_eq!(ya, yb);
        n += BLOCK;
        schlaeft = stufe.block(pe, pa, innen);
    }
    assert!(!schlaeft, "the stage would sleep while the loop rings");
    a.setze_regler(1, 1.0);
    b.setze_regler(1, 1.0);
    // one echo comes every 2400 samples: look at 12 blocks
    let mut pa_max = 0.0f32;
    for k in 0..12 {
        let (_, pa, _, ya) = rechne(&mut a, &mut |_| (0.0, 0.0), n + k * BLOCK);
        let (_, _, _, yb) = rechne(&mut b, &mut |_| (0.0, 0.0), n + k * BLOCK);
        assert_eq!(ya, yb);
        pa_max = pa_max.max(pa);
    }
    assert!(pa_max > 1e-3, "the ringing loop must be audible once the mix opens, got {pa_max}");
}

/// 2. A loop of gain 1 (fx-pitch-glatt with Repeat at its maximum): eligible, never sleeps while it rings, sleeps when it was never fed.
#[test]
fn schleife_mit_gewinn_eins_ist_tauglich_und_haelt_wach() {
    let json = include_str!("../demos/fx-pitch-glatt.json");
    let u = pruefe(json, SR);
    assert!(u.tauglich, "{}", u.grund);
    let mut p = uebersetze(json, SR).unwrap();
    p.setze_regler(15, 1.0); // Repeat
    let mut stufe = Stufe::neu(u.grenze);
    let mut r = Rosa::neu();
    let noise: Vec<(f32, f32)> = (0..SR as usize).map(|_| (r.next(), r.next())).collect();
    let mut n = 0usize;
    // one second of noise, Repeat holds the last 400 ms
    while n < noise.len() {
        let (pe, pa, innen, _) = rechne(&mut p, &mut |i| noise.get(i).copied().unwrap_or((0.0, 0.0)), n);
        n += BLOCK;
        stufe.block(pe, pa, innen);
    }
    // then silence: 40 s, never asleep, and the inner peak stays well above the threshold at the end
    let mut innen_zuletzt = 0.0f32;
    for k in 0..(40 * SR as usize / BLOCK) {
        let (pe, pa, innen, _) = rechne(&mut p, &mut stille, n + k * BLOCK);
        innen_zuletzt = innen;
        assert!(!stufe.block(pe, pa, innen), "slept at block {k} while the repeat loop runs");
    }
    assert!(innen_zuletzt > 1e-3, "inner peak {innen_zuletzt}");
    // with the loop running and the mix turned to 0 the output is silent but the stage stays awake all the same
    p.setze_regler(12, 0.0);
    let mut aus_max = 0.0f32;
    let mut innen_min = f32::MAX;
    for k in 0..(3 * SR as usize / BLOCK) {
        let (_, pa, innen, _) = rechne(&mut p, &mut stille, n + k * BLOCK);
        if k > 40 { aus_max = aus_max.max(pa); innen_min = innen_min.min(innen); }
    }
    assert!(innen_min > 1e-3, "mix 0: inner peak {innen_min}");
    let _ = aus_max;
    // never fed: silence from reset sleeps after the hold
    let mut q = uebersetze(json, SR).unwrap();
    let mut s = Stufe::neu(u.grenze);
    let mut geschlafen = false;
    for k in 0..(halte_samples(u.grenze, SR) as usize / BLOCK + 8) {
        let (pe, pa, innen, _) = rechne(&mut q, &mut stille, k * BLOCK);
        assert!(innen < SCHWELLE && pa < SCHWELLE, "block {k}: out {pa} inner {innen}");
        geschlafen = s.block(pe, pa, innen);
    }
    assert!(geschlafen);
}

/// 3. Every kind of ARTEN is classified in the table, and a graph with an unclassified kind is not eligible
#[test]
fn jede_art_steht_in_der_tabelle() {
    let fehlt: Vec<&str> = ARTEN.iter().map(|a| a.art).filter(|a| tabelle(a).is_none()).collect();
    assert!(fehlt.is_empty(), "kinds missing from ruhe::TABELLE: {fehlt:?}");
    // and the table names no kind that does not exist
    for (art, _, _, _) in baukasten_dsp::ruhe::TABELLE {
        assert!(ARTEN.iter().any(|a| a.art == *art), "table row for unknown kind {art}");
    }
}

/// 3b. Every kind that keeps audio in a buffer and counts as known (`Schreibt`) overwrites it continuously through a measured write: the
/// column says so for every kind, and a kind without audio memory has nothing to overwrite. A kind that could keep content without writing
/// it would have to be `Unbekannt` (or report what it holds).
#[test]
fn jede_art_hat_die_spalte_ueberschrieben_klassifiziert() {
    for a in ARTEN {
        let (s, _) = tabelle(a.art).unwrap_or_else(|| panic!("{} missing", a.art));
        let u = ueberschrieben(a.art).unwrap_or_else(|| panic!("{} has no overwrite class", a.art));
        match s {
            Speicher::Schreibt => assert_eq!(u, Ueber::Ja, "{}: a known audio memory must be overwritten continuously", a.art),
            Speicher::Kein | Speicher::Unbekannt => assert_eq!(u, Ueber::Entfaellt, "{}", a.art),
        }
    }
    assert_eq!(ueberschrieben("kein-solcher"), None);
}

#[test]
fn art_ohne_klassifizierung_macht_den_graphen_untauglich() {
    // `hall` stays unknown: the reverb crate gives no peak of its buffers
    let (s, _) = tabelle("hall").expect("hall is in the table");
    assert_eq!(s, Speicher::Unbekannt);
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"h","art":"hall"}}"#),
        r#"{"von":"e.l","nach":"h.l"},{"von":"e.r","nach":"h.r"},{"von":"h.l","nach":"o.l"},{"von":"h.r","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("hall"), "{}", u.grund);
    // a kind with time-driven state that cannot be advanced makes the graph not eligible too
    let (_, z) = tabelle("chaos").unwrap();
    assert_eq!(z, Zeit::Nein);
}

/// 4a. A free-running LFO tremolo: signal, a silence far longer than the hold, signal. From the wake on the sleeper (which was told how
/// long it slept) equals the twin that ran through the silence.
fn lfo_zwilling(lfo: &str, takt: bool) { lfo_zwilling_mit(lfo, takt, "", "", &[]) }

/// As `lfo_zwilling`, with more nodes and edges (each starting with a comma) and knob positions `(nr, pos)` set on both programs.
fn lfo_zwilling_mit(lfo: &str, takt: bool, extra_knoten: &str, extra_kanten: &str, regler: &[(usize, f32)]) {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"k","art":"regler","nr":1,"min":0.5,"max":8}},{lfo},{{"id":"x","art":"mul"}},{{"id":"y","art":"mul"}}{extra_knoten}"#),
        &format!(r#"{{"von":"k.aus","nach":"m.rate"}},{{"von":"e.l","nach":"x.a"}},{{"von":"m.aus","nach":"x.b"}},{{"von":"e.r","nach":"y.a"}},
{{"von":"m.aus","nach":"y.b"}},{{"von":"x.aus","nach":"o.l"}},{{"von":"y.aus","nach":"o.r"}}{extra_kanten}"#).replace('\n', ""),
    );
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    let (mut a, mut b) = (uebersetze(&g, SR).unwrap(), uebersetze(&g, SR).unwrap());
    for p in [&mut a, &mut b] {
        p.setze_regler(1, 0.37);
        for &(nr, pos) in regler { p.setze_regler(nr, pos); }
    }
    let ton = |n: usize| { let v = 0.5 * (std::f32::consts::TAU * 440.0 * n as f32 / SR).sin(); (v, 0.7 * v) };
    let signal = |n: usize| if n < 14_400 { ton(n) } else { (0.0, 0.0) };
    let beat = |p: &mut Programm, n: usize| if takt { p.setze_takt(n as f64 * 2.0 / SR as f64, 2.0 / SR as f64); };
    // 0.3 s of signal and 0.7 s of silence: both run
    let mut n = 0usize;
    while n < SR as usize {
        beat(&mut a, n); beat(&mut b, n);
        rechne(&mut a, &mut |i| signal(i), n);
        rechne(&mut b, &mut |i| signal(i), n);
        n += BLOCK;
    }
    // 30 s of silence further: the twin runs, the sleeper does not and is told afterwards
    let schlaf = 30 * SR as usize / BLOCK * BLOCK;
    for k in 0..schlaf / BLOCK {
        beat(&mut a, n + k * BLOCK);
        rechne(&mut a, &mut stille, n + k * BLOCK);
    }
    n += schlaf;
    b.schlaf_vorbei(schlaf as u64);
    let mut abstand = 0.0f32;
    for k in 0..(SR as usize / BLOCK) {
        beat(&mut a, n + k * BLOCK); beat(&mut b, n + k * BLOCK);
        let sig = |i: usize| ton(i - n);
        let (_, _, _, ya) = rechne(&mut a, &mut |i| sig(i), n + k * BLOCK);
        let (_, _, _, yb) = rechne(&mut b, &mut |i| sig(i), n + k * BLOCK);
        for (x, y) in ya.iter().zip(&yb) { abstand = abstand.max((x.0 - y.0).abs()).max((x.1 - y.1).abs()); }
    }
    assert!(abstand < 1e-5, "{lfo}: sleeper differs from the twin by {abstand}");
}

#[test]
fn lfo_tremolo_nach_dem_schlaf_gleich_dem_zwilling() {
    lfo_zwilling(r#"{"id":"m","art":"lfo","form":0}"#, false);
    lfo_zwilling(r#"{"id":"m","art":"lfo","form":1}"#, false);
}

/// LOWLINE task 8: the new forms 5..8 (form 9 is noise: a sleeper and a twin draw different values by design) and a `takt` that comes from a
/// knob. A `takt` of 0 is the free run (the sleep moves the phase on, at the rate the knob has now); a `takt` above 0 is the beat mode.
#[test]
fn lfo_neue_formen_nach_dem_schlaf_gleich_dem_zwilling() {
    for form in 5..=8 {
        lfo_zwilling(&format!(r#"{{"id":"m","art":"lfo","form":{form}}}"#), false);
        lfo_zwilling(&format!(r#"{{"id":"m","art":"lfo","form":{form},"takt":1}}"#), true);
    }
    // a phase shift and a restart origin do not change what the sleep has to do
    lfo_zwilling(r#"{"id":"m","art":"lfo","form":2,"phase":0.3}"#, false);
    lfo_zwilling(r#"{"id":"m","art":"lfo","form":2,"takt":1,"phase":0.3,"taktneustart":1}"#, true);
}

#[test]
fn lfo_mit_verdrahtetem_takt_nach_dem_schlaf_gleich_dem_zwilling() {
    let kt = r#",{"id":"kt","art":"regler","nr":2,"min":0,"max":4}"#;
    let kante = r#",{"von":"kt.aus","nach":"m.takt"}"#;
    // takt 0 at the knob: free run, the slept samples move the phase on at the rate of the knob
    lfo_zwilling_mit(r#"{"id":"m","art":"lfo","form":0}"#, false, kt, kante, &[(2, 0.0)]);
    lfo_zwilling_mit(r#"{"id":"m","art":"lfo","form":2}"#, false, kt, kante, &[(2, 0.0)]);
    // takt 1 at the knob: beat mode, the host beat decides
    lfo_zwilling_mit(r#"{"id":"m","art":"lfo","form":0}"#, true, kt, kante, &[(2, 0.25)]);
    lfo_zwilling_mit(r#"{"id":"m","art":"lfo","form":6}"#, true, kt, kante, &[(2, 0.25)]);
    // a wired form
    let kf = r#",{"id":"kf","art":"regler","nr":3,"min":0,"max":9}"#;
    lfo_zwilling_mit(r#"{"id":"m","art":"lfo"}"#, false, kf, r#",{"von":"kf.aus","nach":"m.form"}"#, &[(3, 6.0 / 9.0)]);
}

#[test]
fn takt_lfo_tremolo_nach_dem_schlaf_gleich_dem_zwilling() {
    lfo_zwilling(r#"{"id":"m","art":"lfo","form":0,"takt":1}"#, true);
}

/// A beat-synced LFO with a phase shift into a glide (LOWLINE's MOD into its FM smoother): the glide is rebuilt over the wave the LFO plays,
/// shifted once. The host sets beat and tempo of the waking block, then tells the slept samples.
#[test]
fn glide_over_a_shifted_synced_lfo_wakes_like_the_twin() {
    let g = graph(
        r#"{"id":"n","art":"note"},{"id":"o","art":"ausgang"},{"id":"m","art":"lfo","form":0,"takt":4,"phase":0.5},
{"id":"g","art":"glatt","zeit":0.318},{"id":"neg","art":"mul","b":-1},{"id":"d","art":"add"},{"id":"x","art":"mul"}"#.replace('\n', "").as_str(),
        r#"{"von":"m.aus","nach":"g.x"},{"von":"g.aus","nach":"neg.a"},{"von":"m.aus","nach":"d.a"},{"von":"neg.aus","nach":"d.b"},
{"von":"d.aus","nach":"x.a"},{"von":"n.gate","nach":"x.b"},{"von":"x.aus","nach":"o.x"}"#.replace('\n', "").as_str(),
    );
    let (mut a, mut b) = (uebersetze(&g, SR).unwrap(), uebersetze(&g, SR).unwrap());
    let bps = 140.0 / 60.0 / f64::from(SR);
    let at = |p: &mut Programm, n: usize| p.setze_takt(n as f64 * bps, bps);
    let mut n = 0usize;
    while n < 2 * SR as usize {
        at(&mut a, n); at(&mut b, n);
        rechne(&mut a, &mut stille, n);
        rechne(&mut b, &mut stille, n);
        n += BLOCK;
    }
    // slept over a time that ends elsewhere in the LFO's cycle
    let schlaf = (5.3 * f64::from(SR)) as usize / BLOCK * BLOCK;
    for k in 0..schlaf / BLOCK {
        at(&mut a, n + k * BLOCK);
        rechne(&mut a, &mut stille, n + k * BLOCK);
    }
    n += schlaf;
    at(&mut b, n);
    b.schlaf_vorbei(schlaf as u64);
    a.note_an(40, 1.0);
    b.note_an(40, 1.0);
    let mut abstand = 0.0f32;
    for k in 0..(SR as usize / 2 / BLOCK) {
        at(&mut a, n + k * BLOCK); at(&mut b, n + k * BLOCK);
        let (_, _, _, ya) = rechne(&mut a, &mut stille, n + k * BLOCK);
        let (_, _, _, yb) = rechne(&mut b, &mut stille, n + k * BLOCK);
        for (x, y) in ya.iter().zip(&yb) { abstand = abstand.max((x.0 - y.0).abs()); }
    }
    assert!(abstand < 1e-2, "the sleeper's glide differs from the twin's by {abstand}");
}

/// LOWLINE task 9: a gain that glides (`glatt`) towards a knob, its time from a second knob (`zeit` wired, in beats when `takt` is 1). The
/// gain target moves 0.9 -> 0.3 when the silence begins, the time constant is 20 ms in both modes (a one-pole of f32 stops about 1e-4 short of
/// its target at 0.25 s, which would be the twin's own error, not the sleeper's). A sleeper that was told how long it slept (`Springt`: the
/// next sample takes the input, no glide in the waking block) equals the twin that ran the glide through the silence.
fn glatt_zwilling(takt: bool) {
    let werte = if takt { r#","takt":1"# } else { "" };
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"k","art":"regler","nr":1,"min":0,"max":1}},{{"id":"kz","art":"regler","nr":2,"min":0,"max":1}},
{{"id":"m","art":"glatt"{werte}}},{{"id":"x","art":"mul"}},{{"id":"y","art":"mul"}}"#).replace('\n', ""),
        r#"{"von":"k.aus","nach":"m.x"},{"von":"kz.aus","nach":"m.zeit"},{"von":"e.l","nach":"x.a"},{"von":"m.aus","nach":"x.b"},{"von":"e.r","nach":"y.a"},
{"von":"m.aus","nach":"y.b"},{"von":"x.aus","nach":"o.l"},{"von":"y.aus","nach":"o.r"}"#.replace('\n', "").as_str(),
    );
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    let (mut a, mut b) = (uebersetze(&g, SR).unwrap(), uebersetze(&g, SR).unwrap());
    // 20 ms: 0.02 in seconds, or 0.04 beat at 120 BPM
    let zeit = if takt { 0.04 } else { 0.02 };
    for p in [&mut a, &mut b] { p.setze_regler(1, 0.9); p.setze_regler(2, zeit); }
    let ton = |n: usize| { let v = 0.5 * (std::f32::consts::TAU * 440.0 * n as f32 / SR).sin(); (v, 0.7 * v) };
    let signal = |n: usize| if n < 14_400 { ton(n) } else { (0.0, 0.0) };
    let beat = |p: &mut Programm, n: usize| p.setze_takt(n as f64 * 2.0 / SR as f64, 2.0 / SR as f64);
    let mut n = 0usize;
    while n < SR as usize {
        beat(&mut a, n); beat(&mut b, n);
        rechne(&mut a, &mut |i| signal(i), n);
        rechne(&mut b, &mut |i| signal(i), n);
        n += BLOCK;
    }
    // the target changes as the silence begins: the twin glides to it, the sleeper has to jump
    for p in [&mut a, &mut b] { p.setze_regler(1, 0.3); }
    let schlaf = 30 * SR as usize / BLOCK * BLOCK;
    for k in 0..schlaf / BLOCK {
        beat(&mut a, n + k * BLOCK);
        rechne(&mut a, &mut stille, n + k * BLOCK);
    }
    n += schlaf;
    b.schlaf_vorbei(schlaf as u64);
    let mut abstand = 0.0f32;
    for k in 0..(SR as usize / BLOCK) {
        beat(&mut a, n + k * BLOCK); beat(&mut b, n + k * BLOCK);
        let sig = |i: usize| ton(i - n);
        let (_, _, _, ya) = rechne(&mut a, &mut |i| sig(i), n + k * BLOCK);
        let (_, _, _, yb) = rechne(&mut b, &mut |i| sig(i), n + k * BLOCK);
        for (x, y) in ya.iter().zip(&yb) { abstand = abstand.max((x.0 - y.0).abs()).max((x.1 - y.1).abs()); }
    }
    assert!(abstand < 1e-5, "takt {takt}: sleeper differs from the twin by {abstand}");
}

#[test]
fn glatt_mit_verdrahteter_zeit_nach_dem_schlaf_gleich_dem_zwilling() {
    glatt_zwilling(false);
    glatt_zwilling(true);
}

/// 4b. A delay time changed during the sleep does not glide in the waking block: the twin ran the glide through the silence
#[test]
fn delayzeit_waehrend_des_schlafs_gleitet_nicht() {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"k","art":"regler","nr":1,"min":10,"max":90}},{{"id":"d","art":"delay","max":100,"fb":0.3,"mix":1,"daempf":0,"glatt":100}}"#),
        r#"{"von":"k.aus","nach":"d.zeit"},{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    let (mut a, mut b) = (uebersetze(&g, SR).unwrap(), uebersetze(&g, SR).unwrap());
    for p in [&mut a, &mut b] { p.setze_regler(1, 0.1); }
    let mut r = Rosa::neu();
    let burst: Vec<(f32, f32)> = (0..9600).map(|_| (r.next(), r.next())).collect();
    let signal = |n: usize| burst.get(n).copied().unwrap_or((0.0, 0.0));
    let mut n = 0usize;
    // the burst and its echoes ring out well below the threshold: 0.3^k * 0.25 < 1e-7 after 14 repeats of at most 90 ms
    while n < 2 * SR as usize {
        rechne(&mut a, &mut |i| signal(i), n);
        rechne(&mut b, &mut |i| signal(i), n);
        n += BLOCK;
    }
    // the knob moves in the silence; the twin glides through 30 s of it, the sleeper skips them
    a.setze_regler(1, 0.9);
    b.setze_regler(1, 0.9);
    let schlaf = 30 * SR as usize / BLOCK * BLOCK;
    for k in 0..schlaf / BLOCK { rechne(&mut a, &mut stille, n + k * BLOCK); }
    n += schlaf;
    b.schlaf_vorbei(schlaf as u64);
    let mut r2 = Rosa::neu();
    let burst2: Vec<(f32, f32)> = (0..9600).map(|_| (r2.next(), r2.next())).collect();
    let mut abstand = 0.0f32;
    for k in 0..(SR as usize / BLOCK) {
        let sig = |i: usize| burst2.get(i - n).copied().unwrap_or((0.0, 0.0));
        let (_, _, _, ya) = rechne(&mut a, &mut |i| sig(i), n + k * BLOCK);
        let (_, _, _, yb) = rechne(&mut b, &mut |i| sig(i), n + k * BLOCK);
        for (x, y) in ya.iter().zip(&yb) { abstand = abstand.max((x.0 - y.0).abs()).max((x.1 - y.1).abs()); }
    }
    assert!(abstand < 1e-5, "sleeper glides: differs from the twin by {abstand}");
}


#[test]
fn kante_mit_verzoegerung_die_eine_schleife_schliesst_ist_jetzt_tauglich_und_wird_beobachtet() {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"a","art":"add"}},{{"id":"f","art":"svf"}}"#),
        r#"{"von":"e.l","nach":"a.a"},{"von":"f.tp","nach":"a.b","verzoegerung":1},{"von":"a.aus","nach":"f.x"},{"von":"f.tp","nach":"o.l"},{"von":"f.tp","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
}

#[test]
fn schleife_ueber_regler_mul_auch_mit_gewinn_eins_ist_tauglich_ohne_nachhall_zuschlag() {
    let mit = |max: f32| graph(
        &format!(r#"{EIN_AUS},{{"id":"k","art":"regler","nr":1,"min":0,"max":{max}}},{{"id":"a","art":"add"}},{{"id":"l","art":"leitung","max":100}},{{"id":"m","art":"mul"}}"#),
        r#"{"von":"e.l","nach":"a.a"},{"von":"m.aus","nach":"a.b","verzoegerung":1},{"von":"a.aus","nach":"l.x"},{"von":"l.aus","nach":"m.a"},{"von":"k.aus","nach":"m.b"},{"von":"l.aus","nach":"o.l"},{"von":"l.aus","nach":"o.r"}"#,
    );
    for max in [0.9, 1.0] {
        let u = pruefe(&mit(max), SR);
        assert!(u.tauglich, "max {max}: {}", u.grund);
        // one line of 4800 samples + 8 -> ring of 8192
        assert_eq!(u.grenze, 8_192, "max {max}");
    }
}

#[test]
fn grenze_ist_der_laengste_puffer_die_summe_nur_zur_auskunft() {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"a","art":"leitung","max":100}},{{"id":"b","art":"leitung","max":200}}"#),
        r#"{"von":"e.l","nach":"a.x"},{"von":"a.aus","nach":"b.x"},{"von":"b.aus","nach":"o.l"},{"von":"b.aus","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    // 4800 + 8 -> ring of 8192, 9600 + 8 -> ring of 16384: the hold base is the longer one, not the sum
    assert_eq!(u.grenze, 16_384);
    assert_eq!(u.summe, 8_192 + 16_384);
    assert_eq!(halte_samples(u.grenze, SR), 2 * SR as u64, "16384 + 48000 is below the 2 s floor");
}

#[test]
fn lfo_nur_an_parametern_ist_tauglich() {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"m","art":"lfo"}},{{"id":"f","art":"svf","pole":2}}"#),
        r#"{"von":"e.l","nach":"f.x"},{"von":"m.aus","nach":"f.cutoff"},{"von":"f.tp","nach":"o.l"},{"von":"f.tp","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
}

#[test]
fn lfo_durch_leitung_an_einen_parameter_ist_untauglich() {
    // the delayed copy of the LFO sits in a buffer a sleep does not advance
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"m","art":"lfo"}},{{"id":"d","art":"leitung","max":100}},{{"id":"f","art":"svf","pole":2}}"#),
        r#"{"von":"m.aus","nach":"d.x"},{"von":"d.aus","nach":"f.cutoff"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(!u.tauglich, "{u:?}");
    assert!(u.grund.contains("stores time-driven data"), "{}", u.grund);
}

#[test]
fn lfo_mal_eingang_bleibt_tauglich() {
    // a tremolo: the multiplication needs the audio too
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"m","art":"lfo"}},{{"id":"x","art":"mul"}}"#),
        r#"{"von":"e.l","nach":"x.a"},{"von":"m.aus","nach":"x.b"},{"von":"x.aus","nach":"o.l"},{"von":"x.aus","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
}

#[test]
fn oszillator_am_ausgang_ist_untauglich() {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"s","art":"sinus"}}"#),
        r#"{"von":"s.aus","nach":"o.l"},{"von":"e.r","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    // a free oscillator is not eligible: either its phase cannot be caught up (the table says so) or it reaches the output
    assert!(!u.tauglich);
    assert!(!u.grund.is_empty());
}

#[test]
fn rauschen_durch_delay_zum_ausgang_ist_untauglich() {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"n","art":"rauschen"}},{{"id":"d","art":"delay"}}"#),
        r#"{"von":"n.aus","nach":"d.x"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("output"), "{}", u.grund);
}

#[test]
fn rauschen_ueber_audioblock_nur_an_parametern_ist_tauglich() {
    // a noise value quantized by krume that only steers the cutoff of a filter on the host audio
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"n","art":"rauschen"}},{{"id":"q","art":"krume"}},{{"id":"f","art":"svf"}}"#),
        r#"{"von":"n.aus","nach":"q.x"},{"von":"q.aus","nach":"f.cutoff"},{"von":"e.l","nach":"f.x"},{"von":"f.tp","nach":"o.l"},{"von":"f.tp","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
}

#[test]
fn feste_konstante_am_ausgang_ist_untauglich_null_nicht() {
    let mit = |wert: f32| {
        graph(
            &format!(r#"{EIN_AUS},{{"id":"k","art":"konst","wert":{wert}}},{{"id":"s","art":"add"}}"#),
            r#"{"von":"e.l","nach":"s.a"},{"von":"k.aus","nach":"s.b"},{"von":"s.aus","nach":"o.l"},{"von":"s.aus","nach":"o.r"}"#,
        )
    };
    assert!(!pruefe(&mit(0.1), SR).tauglich);
    assert!(pruefe(&mit(0.0), SR).tauglich);
}

#[test]
fn unbekannte_oder_ungebundene_art_ist_untauglich() {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"h","art":"hall"}}"#),
        r#"{"von":"e.l","nach":"h.l"},{"von":"e.r","nach":"h.r"},{"von":"h.l","nach":"o.l"},{"von":"h.r","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("hall"), "{}", u.grund);
}

#[test]
fn kaputter_graph_ist_untauglich() {
    assert!(!pruefe("{kein json", SR).tauglich);
}

#[test]
fn modulationsziel_audioport_ist_untauglich() {
    let g = r#"{"format":"baukasten/3","name":"t","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"o","art":"ausgang"},{"id":"m","art":"lfo"},{"id":"f","art":"svf"}],
        "kanten":[{"von":"e.l","nach":"f.x"},{"von":"f.tp","nach":"o.l"},{"von":"f.tp","nach":"o.r"}],
        "modulation":[{"quelle":"m.aus","ziel":"f.x","tiefe":0.5}]}"#;
    assert!(!pruefe(g, SR).tauglich);
}


/// Production graphs of the studio. The loops of the two smooth pitch graphs repeat at gain 1: they are eligible now, the loop is watched.
const STUDIO: &[(&str, &str)] = &[
    ("fx-feinpitch", include_str!("../demos/fx-feinpitch.json")),
    ("fx-pitch-roh", include_str!("../demos/fx-pitch-roh.json")),
    ("fx-pitch-roh-dual", include_str!("../demos/fx-pitch-roh-dual.json")),
    ("fx-pitch-glatt", include_str!("../demos/fx-pitch-glatt.json")),
    ("fx-pitch-glatt-dual", include_str!("../demos/fx-pitch-glatt-dual.json")),
    ("fx-werkbank", include_str!("../demos/fx-werkbank.json")),
    ("fx-diatonik-vier", include_str!("../demos/fx-diatonik-vier.json")),
    ("fx-diatonik-acht", include_str!("../demos/fx-diatonik-acht.json")),
    ("fx-hall-typen", include_str!("../demos/fx-hall-typen.json")),
    ("fx-hall-schimmer", include_str!("../demos/fx-hall-schimmer.json")),
    ("fx-hall-weit", include_str!("../demos/fx-hall-weit.json")),
    ("fx-kanalzug-gross", include_str!("../demos/fx-kanalzug-gross.json")),
];

/// 6. The studio graphs must be eligible; the listing of every fx graph prints (eligible, hold seconds, reason)
#[test]
fn liste_der_fx_graphen_und_studiograph_tauglichkeit() {
    let mut nein = vec![];
    for (name, json) in STUDIO {
        let u = pruefe(json, SR);
        if !u.tauglich { nein.push(format!("{name}: {}", u.grund)); }
    }
    for (name, json, u) in alle_fx() {
        let _ = json;
        println!("LISTE\t{name}\t{}\t{:.1}\t{}", u.tauglich, if u.tauglich { halte_samples(u.grenze, SR) as f64 / SR as f64 } else { 0.0 }, u.grund);
    }
    assert!(nein.is_empty(), "NOT ELIGIBLE: {nein:?}");
}

/// The round-2 hold of the same graph: twice the SUM of its buffers, at least 2 s (the sizes are those of today's accounting, which
/// follows each node's own max time; round 2 used the global maxima for `rueckwaerts` and `fdn`, its printed values for the five
/// graphs of the report were 271.5 s feinpitch, 183.9 s pitch-glatt-dual, 91.9 s pitch-glatt, 45.5 s diatonik-acht, 26.7 s diatonik-vier)
fn halte_alt_s(summe: u64) -> f64 { (2.0f64).max(2.0 * summe as f64 / SR as f64) }

/// 6b. The hold of every eligible fx graph, old rule and new rule, and the buffer that sets it. The studio graphs hold at most 15 s each.
#[test]
fn halte_tabelle_aller_fx_graphen() {
    let mut zu_lang = vec![];
    for (name, _, u) in alle_fx() {
        if !u.tauglich { println!("HALTE\t{name}\tnot eligible\t{}", u.grund); continue; }
        let neu = halte_samples(u.grenze, SR) as f64 / SR as f64;
        println!("HALTE\t{name}\told {:.1} s\tnew {:.1} s\tlongest buffer {} samples = {}\tsum {}", halte_alt_s(u.summe), neu, u.grenze, u.laengster, u.summe);
        if STUDIO.iter().any(|(n, _)| *n == name) && neu > 15.0 { zu_lang.push(format!("{name}: {neu:.1} s, {}", u.laengster)); }
    }
    assert!(zu_lang.is_empty(), "studio graphs above 15 s hold: {zu_lang:?}");
}

/// Production graphs answer every silence from reset with nothing (output AND inner peak), the stage may sleep
#[test]
fn studiographen_sind_tauglich_mit_grenze() {
    for (name, json) in STUDIO {
        let u = pruefe(json, SR);
        assert!(u.tauglich, "{name}: {}", u.grund);
        assert!(u.grenze >= 1, "{name}");
    }
}

fn alle_fx() -> Vec<(String, String, baukasten_dsp::ruhe::Urteil)> {
    let mut dir: Vec<_> = std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/demos")).unwrap().map(|e| e.unwrap().path()).collect();
    dir.sort();
    let mut v = vec![];
    for pfad in dir {
        let name = pfad.file_name().unwrap().to_string_lossy().to_string();
        if !(name.starts_with("fx-") && name.ends_with(".json")) { continue; }
        let json = std::fs::read_to_string(&pfad).unwrap();
        let u = pruefe(&json, SR);
        v.push((name.trim_end_matches(".json").to_string(), json, u));
    }
    v
}

/// factory presets of a graph: (file name, knob positions 1..=REGLER)
fn presets(graph: &str) -> Vec<(String, Vec<(usize, f32)>)> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/presets/factory/modular");
    let mut v = vec![];
    let Ok(rd) = std::fs::read_dir(&dir) else { return v };
    let mut pfade: Vec<_> = rd.filter_map(|e| e.ok()).map(|e| e.path()).collect();
    pfade.sort();
    for pfad in pfade {
        let name = pfad.file_name().unwrap().to_string_lossy().to_string();
        if !name.ends_with(".preset.json") { continue; }
        let Ok(j) = serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(&pfad).unwrap()) else { continue };
        if j["graph"] != graph { continue; }
        let mut k = vec![];
        if let Some(w) = j["werte"].as_object() {
            for (key, val) in w {
                if let (Some(nr), Some(x)) = (key.strip_prefix("knob").and_then(|n| n.parse::<usize>().ok()), val.as_f64()) {
                    if (1..=REGLER).contains(&nr) { k.push((nr, x as f32)); }
                }
            }
        }
        v.push((name, k));
    }
    v
}

/// 5a. Over every eligible shipped fx graph, with the panel defaults and with each factory preset: silence from reset for 3 s gives
/// output AND inner peak below the threshold in every block. A self-humming device is a finding, not something to hide.
#[test]
fn stille_ab_reset_gibt_aus_und_innen_unter_der_schwelle() {
    let mut befunde = vec![];
    let (mut graphen, mut laeufe) = (0, 0);
    for (name, json, u) in alle_fx() {
        if !u.tauglich { continue; }
        graphen += 1;
        let mut stand: Vec<(String, Vec<(usize, f32)>)> = vec![("defaults".to_string(), vec![])];
        stand.extend(presets(&name));
        for (pname, knoepfe) in stand {
            let Ok(mut p) = uebersetze(&json, SR) else { continue };
            for &(nr, w) in &knoepfe { p.setze_regler(nr, w); }
            laeufe += 1;
            let mut schlimm = (0.0f32, 0.0f32);
            for k in 0..(3 * SR as usize / BLOCK) {
                let (_, pa, innen, _) = rechne(&mut p, &mut stille, k * BLOCK);
                if !(pa < SCHWELLE) { schlimm.0 = schlimm.0.max(pa); if pa.is_nan() { schlimm.0 = f32::NAN; } }
                if !(innen < SCHWELLE) { schlimm.1 = schlimm.1.max(innen); if innen.is_nan() { schlimm.1 = f32::NAN; } }
            }
            if schlimm != (0.0, 0.0) { befunde.push(format!("{name} [{pname}]: output {:e} inner {:e}", schlimm.0, schlimm.1)); }
        }
    }
    println!("STILLE {graphen} graphs, {laeufe} runs, {} findings", befunde.len());
    for b in &befunde { println!("BEFUND {b}"); }
    // Finding: the triode stage (`roehre`) has a static output at zero input of a few 1e-7 (its bias point), above the threshold of 1e-7.
    // Those graphs are eligible but never sleep. The threshold is not raised for them; a new humming graph is a new finding and fails here.
    let bekannt = ["fx-roehre", "fx-hall-zerr"];
    let fremd: Vec<&String> = befunde.iter().filter(|b| !bekannt.iter().any(|k| b.starts_with(&format!("{k} ")))).collect();
    assert!(fremd.is_empty(), "devices that hum on their own, not known: {fremd:?}");
    for k in bekannt {
        assert!(befunde.iter().any(|b| b.starts_with(&format!("{k} "))), "{k} no longer hums: remove it from the known findings");
    }
}

/// 5b. Per eligible graph: 2 s of pink noise at -12 dBFS, then silence until the stage sleeps or 120 s pass (the longest hold of a
/// studio graph is a few seconds now; round 2 had 272 s). The time each graph needs is printed. A graph still awake at the end is listed with the blocks that hold audio
/// and the peak each one still writes: that names the loop that keeps it awake. Only the known case may stay awake.
#[test]
fn nach_rauschen_schlaeft_jeder_taugliche_graph_oder_wird_benannt() {
    let grenze_s = 120.0f32;
    let rauschen = rauschen(2.0);
    let (mut schlaeft, mut wach) = (vec![], vec![]);
    for (name, json, u) in alle_fx() {
        if !u.tauglich { continue; }
        let Ok(mut p) = uebersetze(&json, SR) else { continue };
        let mut stufe = Stufe::neu(u.grenze);
        let mut n = 0usize;
        let mut ende = None;
        let (mut innen_zuletzt, mut aus_zuletzt) = (0.0f32, 0.0f32);
        while (n as f32) < (2.0 + grenze_s) * SR {
            let (pe, pa, innen, _) = rechne(&mut p, &mut |i| rauschen.get(i).copied().unwrap_or((0.0, 0.0)), n);
            n += BLOCK;
            innen_zuletzt = innen; aus_zuletzt = pa;
            if n > rauschen.len() && stufe.block(pe, pa, innen) { ende = Some(n as f32 / SR - 2.0); break; }
            if n <= rauschen.len() { stufe.block(pe, pa, innen); }
        }
        // still awake: one more silent block, asked per block kind who still writes
        let mut je_art = String::new();
        if ende.is_none() {
            rechne_nichts(&mut p);
            for (art, v) in p.innere_spitzen_je_art() {
                if !(v < SCHWELLE) { je_art.push_str(&format!(" {art}={v:.3e}")); }
            }
        }
        match ende {
            Some(t) => { println!("SCHLAF\t{name}\t{t:.1}\thold {:.1}", stufe.halte as f32 / SR); schlaeft.push(name); }
            None => { println!("WACH\t{name}\toutput {aus_zuletzt:e}\tinner {innen_zuletzt:e}\thold {:.1}\tloud:{je_art}", stufe.halte as f32 / SR); wach.push(name); }
        }
    }
    println!("SCHLAF-SUMME {} sleep, {} awake after {grenze_s} s: {wach:?}", schlaeft.len(), wach.len());
    // Finding: fx-hall-schimmer at its panel defaults feeds the shimmer loop back with a gain above 1 behind a saturator (knob 10 at 0.5 is
    // 0.3, times 4): after a played note it rings on at -22 dBFS for good. The output is audible, so the stage is right to stay awake.
    let bekannt = ["fx-hall-schimmer"];
    let fremd: Vec<&String> = wach.iter().filter(|w| !bekannt.contains(&w.as_str())).collect();
    assert!(fremd.is_empty(), "graphs still awake after {grenze_s} s: {fremd:?}");
}

/// one silent block without taking the peaks, so that `innere_spitzen_je_art` sees what the loop writes
fn rechne_nichts(p: &mut Programm) {
    for _ in 0..BLOCK {
        p.setze_eingang(0.0, 0.0);
        p.sample_stereo();
    }
}

/// 7. Cost of the inner peak: the studio graphs awake with noise at the input, microseconds per block of 256 with and without it
#[test]
fn kosten_der_inneren_spitze() {
    let rausch = rauschen(1.0);
    let (mut summe_mit, mut summe_ohne) = (0.0f64, 0.0f64);
    for (name, json) in STUDIO {
        let mut zeit = [f64::MAX; 2];
        for runde in 0..5 {
            for (idx, messen) in [(0usize, true), (1usize, false)] {
                let mut p = uebersetze(json, SR).unwrap();
                p.setze_messen(messen);
                for nr in 1..=REGLER { p.setze_regler(nr, 0.5); }
                let t = std::time::Instant::now();
                let mut n = 0usize;
                let mut s = 0.0f32;
                while n + BLOCK <= rausch.len() {
                    let (_, pa, innen, _) = rechne(&mut p, &mut |i| rausch[i % rausch.len()], n);
                    s += pa + innen;
                    n += BLOCK;
                }
                let dt = t.elapsed().as_secs_f64() / (n / BLOCK) as f64 * 1e6;
                std::hint::black_box(s);
                let _ = runde;
                zeit[idx] = zeit[idx].min(dt);
            }
        }
        println!("KOSTEN\t{name}\t{:.2} us/block with\t{:.2} us/block without\t{:+.2} %", zeit[0], zeit[1], (zeit[0] / zeit[1] - 1.0) * 100.0);
        summe_mit += zeit[0];
        summe_ohne += zeit[1];
    }
    println!("KOSTEN-SUMME\t{:.2} us/block with\t{:.2} us/block without\t{:+.2} %", summe_mit, summe_ohne, (summe_mit / summe_ohne - 1.0) * 100.0);
}

/// 4c. A device woken before it ever ran a sample (a reset stage that slept at once) still stands where the twin stands that ran
/// through the silence: the slept samples count at the first rate that comes.
#[test]
fn nie_gelaufene_zeitquellen_holen_den_schlaf_beim_ersten_takt_nach() {
    use baukasten_dsp::{krume::Krume, lfo::Lfo, sh::Sh};
    let n = 573_217u64; // 11.9 s, an odd number of samples
    let sr = SR;
    // LFO
    let (mut a, mut b) = (Lfo::neu(0), Lfo::neu(0));
    for _ in 0..n { a.sample(3.3, 0, false, sr); }
    b.weiter(n);
    for i in 0..5_000 {
        let (x, y) = (a.sample(3.3, 0, false, sr), b.sample(3.3, 0, false, sr));
        assert!((x - y).abs() < 1e-6, "lfo sample {i}: {x} against {y}");
    }
    // Krume (hold clock)
    let (mut a, mut b) = (Krume::default(), Krume::default());
    for i in 0..n { a.prozess(((i % 97) as f32 - 48.0) / 48.0 * 0.0, 8.0, 1_000.0, sr); }
    b.weiter(n);
    for i in 0..5_000 {
        let x_in = ((i % 97) as f32 - 48.0) / 48.0;
        let (x, y) = (a.prozess(x_in, 8.0, 1_000.0, sr), b.prozess(x_in, 8.0, 1_000.0, sr));
        // b took its first sample at once (a fresh device); a took it in the silence: compare after the first wrap of the hold clock
        if i > 100 { assert!((x - y).abs() < 1e-6, "krume sample {i}: {x} against {y}"); }
    }
    // Sample and hold on its own noise: the clock stands where the twin's stands (the random values themselves differ, random needs
    // nothing: the stream is not moved on, V3)
    let (mut a, mut b) = (Sh::neu(0), Sh::neu(0));
    for _ in 0..n { a.takt_rate(7.0, sr); }
    b.nach_schlaf(n);
    // the twin adds f32 increments 573k times (its f32 clock phase drifts by tens of samples over that many adds: measured 29), the sleeper adds once: ticks agree within 60 samples (1.3 ms)
    let (mut pa, mut pb) = (vec![], vec![]);
    for i in 0..40_000usize {
        if a.takt_rate(7.0, sr) { pa.push(i as i64); }
        if b.takt_rate(7.0, sr) && i > 0 { pb.push(i as i64); }
    }
    pa.retain(|&i| i > 0);
    assert_eq!(pa.len(), pb.len(), "{pa:?} against {pb:?}");
    for (x, y) in pa.iter().zip(&pb) { assert!((x - y).abs() <= 60, "sh clock tick at {x} against {y}"); }
    let takte = pa.len();
    assert!(takte >= 4, "the clock ticked {takte} times in the window");
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Round 3: the short hold (the longest single buffer plus one second) against a twin that never sleeps
// ---------------------------------------------------------------------------------------------------------------------------------

/// a knob event of a run: (sample, knob number, value)
type Ereignis = (usize, usize, f32);

struct Lauf {
    /// largest difference between the sleeping device (zeros while it sleeps) and the twin
    abstand: f32,
    /// first sample at which the stage slept
    erster_schlaf: Option<usize>,
    /// blocks the stage skipped
    schlafbloecke: usize,
    /// largest output of the twin from sample `ab` on (the proof that there was something to lose)
    spitze_ab: f32,
}

/// The stage's rule on a device, against a twin that runs every block: the sleeper skips a block while asleep and the input stays below
/// the threshold, delivers zeros for it, and is told the slept samples (`schlaf_vorbei`) before the first block that wakes it. The
/// distance of the two outputs is what a lost echo or a wrong catch-up would show.
fn zwilling_lauf(g: &str, dauer: usize, ein: &dyn Fn(usize) -> (f32, f32), ereignisse: &[Ereignis], ab: usize) -> Lauf {
    let u = pruefe(g, SR);
    assert!(u.tauglich, "{}", u.grund);
    let (mut a, mut b) = (uebersetze(g, SR).unwrap(), uebersetze(g, SR).unwrap());
    let mut stufe = Stufe::neu(u.grenze);
    let (mut schlaeft, mut geschlafen) = (false, 0u64);
    let mut l = Lauf { abstand: 0.0, erster_schlaf: None, schlafbloecke: 0, spitze_ab: 0.0 };
    let mut n = 0usize;
    while n < dauer {
        for &(t, nr, w) in ereignisse {
            if t >= n && t < n + BLOCK { a.setze_regler(nr, w); b.setze_regler(nr, w); }
        }
        let (_, _, _, ya) = rechne(&mut a, &mut |i| ein(i), n);
        let pe = (0..BLOCK).map(|i| { let (x, y) = ein(n + i); x.abs().max(y.abs()) }).fold(0.0f32, f32::max);
        let yb: Vec<(f32, f32)> = if schlaeft && pe < SCHWELLE {
            geschlafen += BLOCK as u64;
            l.schlafbloecke += 1;
            vec![(0.0, 0.0); BLOCK]
        } else {
            if schlaeft {
                b.schlaf_vorbei(geschlafen);
                (schlaeft, geschlafen, stufe.stille) = (false, 0, 0);
            }
            let (pe, pa, innen, y) = rechne(&mut b, &mut |i| ein(i), n);
            if stufe.block(pe, pa, innen) {
                schlaeft = true;
                l.erster_schlaf.get_or_insert(n + BLOCK);
            }
            y
        };
        for (x, y) in ya.iter().zip(&yb) {
            l.abstand = l.abstand.max((x.0 - y.0).abs()).max((x.1 - y.1).abs());
            if n >= ab { l.spitze_ab = l.spitze_ab.max(x.0.abs()).max(x.1.abs()); }
        }
        n += BLOCK;
    }
    l
}

fn impuls_bei_null(h: f32) -> impl Fn(usize) -> (f32, f32) { move |n| if n == 0 { (h, h) } else { (0.0, 0.0) } }

/// a 0.3 s burst of a sine at 220 Hz at `amp` starting at sample `ab`, silence elsewhere
fn ton_bei(ab: usize, amp: f32) -> impl Fn(usize) -> (f32, f32) {
    move |n| if n >= ab && n < ab + 14_400 { let v = amp * (std::f32::consts::TAU * 220.0 * (n - ab) as f32 / SR).sin(); (v, v) } else { (0.0, 0.0) }
}

/// 8. A delay at its maximum time (4 s) with no feedback and one impulse: the echo comes at 4 s, the hold (longest ring 262144 + 1 s =
/// 6.5 s) is longer, so the stage is awake when it arrives and the sleeper hears it like the twin. With the old 2 s floor it was not.
#[test]
fn delay_am_maximum_ohne_rueckkopplung_echo_kommt_an() {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"d","art":"delay","max":4000,"zeit":4000,"fb":0,"mix":1,"daempf":0,"glatt":0}}"#),
        r#"{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}"#,
    );
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    assert_eq!(u.grenze, 262_144);
    assert_eq!(halte_samples(u.grenze, SR), 262_144 + 48_000);
    let echo = 4 * SR as usize;
    let l = zwilling_lauf(&g, 12 * SR as usize, &impuls_bei_null(1.0), &[], echo - BLOCK);
    assert!(l.spitze_ab > 0.9, "the twin must carry the echo, got {}", l.spitze_ab);
    assert!(l.abstand < 1e-6, "the echo was lost: distance {}", l.abstand);
    // the stage went to sleep only after the echo: 4 s plus the hold of the quiet stretch after it
    let t = l.erster_schlaf.expect("never slept") as f32 / SR;
    assert!(t > 4.0 + 6.4 && t < 4.0 + 7.0, "slept at {t} s");
}

/// 9. Round 2 echo case with the short hold: feedback 0.9, mix knob at 0 (silent output, ringing loop), then the mix opens at 3 s.
/// The twin and the sleeper agree to the sample, and the sleeper never skipped a block while the loop rang above the threshold.
#[test]
fn echo_schleife_mix_null_dann_auf_kein_echo_geht_verloren() {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"k","art":"regler","nr":1,"min":0,"max":1}},{{"id":"d","art":"delay","max":100,"zeit":50,"fb":0.9,"daempf":0,"glatt":0}}"#),
        r#"{"von":"k.aus","nach":"d.mix"},{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}"#,
    );
    let ev = [(0usize, 1usize, 0.0f32), (3 * SR as usize, 1, 1.0)];
    let l = zwilling_lauf(&g, 5 * SR as usize, &impuls_bei_null(1.0), &ev, 3 * SR as usize);
    assert!(l.spitze_ab > 1e-3, "the ringing loop must be audible once the mix opens, got {}", l.spitze_ab);
    assert!(l.abstand < 1e-6, "distance {}", l.abstand);
    assert!(l.erster_schlaf.is_none(), "the stage slept while the loop rang: {:?}", l.erster_schlaf);
}

/// 9b. The gain-1 loop (fx-pitch-glatt, Repeat at its maximum) fed for a second, then 20 s of silence: never asleep, equal to the twin
#[test]
fn schleife_mit_gewinn_eins_kein_schlaf_und_gleich_dem_zwilling() {
    let json = include_str!("../demos/fx-pitch-glatt.json");
    let rausch = rauschen(1.0);
    let ev = [(0usize, 15usize, 1.0f32)];
    let l = zwilling_lauf(json, 21 * SR as usize, &|i| rausch.get(i).copied().unwrap_or((0.0, 0.0)), &ev, 10 * SR as usize);
    assert!(l.erster_schlaf.is_none(), "slept at {:?}", l.erster_schlaf);
    assert!(l.spitze_ab > 1e-3, "the repeat loop must still be audible at 10 s, got {}", l.spitze_ab);
    assert!(l.abstand < 1e-6, "distance {}", l.abstand);
}

/// 10. One test per kind with audio memory (`Schreibt`): a graph fed a 0.3 s noise burst, then silence, run against the twin with the
/// short hold. Every echo, ring and freeze the kind can hold must keep the stage awake or come out the same after the sleep. `echo` is the
/// sample from which the twin must still carry audio (the proof that there was something to lose), 0 when the kind rings from the start.
fn art_haelt_wach(name: &str, g: &str, dauer_s: usize, echo: usize, ev: &[Ereignis], immer_wach: bool) {
    art_haelt_wach_mit(name, g, dauer_s, echo, ev, immer_wach, true)
}

/// `etwas_da`: the twin must carry audio from `echo` on (false for a kind that holds nothing in this state)
#[allow(clippy::too_many_arguments)]
fn art_haelt_wach_mit(name: &str, g: &str, dauer_s: usize, echo: usize, ev: &[Ereignis], immer_wach: bool, etwas_da: bool) {
    // 0.3 s of pink noise at the start: something long enough for every window of the kinds to catch
    let burst = rauschen(0.3);
    let l = zwilling_lauf(g, dauer_s * SR as usize, &|i| burst.get(i).copied().unwrap_or((0.0, 0.0)), ev, echo);
    println!("ART\t{name}\tfirst sleep {:?} s\tskipped blocks {}\ttwin peak from {} s {:.3e}\tdistance {:.2e}", l.erster_schlaf.map(|s| s as f32 / SR), l.schlafbloecke, echo as f32 / SR, l.spitze_ab, l.abstand);
    assert!(!etwas_da || l.spitze_ab > 1e-4, "{name}: nothing left to lose in the twin from {echo}, got {}", l.spitze_ab);
    assert!(l.abstand < 1e-4, "{name}: the sleeper differs from the twin by {}", l.abstand);
    if immer_wach { assert!(l.erster_schlaf.is_none(), "{name}: slept at {:?} while it holds audio for good", l.erster_schlaf); }
}

fn stereo(knoten: &str) -> String {
    graph(
        &format!(r#"{EIN_AUS},{knoten}"#),
        r#"{"von":"e.l","nach":"x.l"},{"von":"e.r","nach":"x.r"},{"von":"x.l","nach":"o.l"},{"von":"x.r","nach":"o.r"}"#,
    )
}

fn mono(knoten: &str) -> String {
    graph(
        &format!(r#"{EIN_AUS},{knoten}"#),
        r#"{"von":"e.l","nach":"x.x"},{"von":"x.aus","nach":"o.l"},{"von":"x.aus","nach":"o.r"}"#,
    )
}

#[test]
fn art_leitung_haelt_wach() {
    // a 1.9 s line: the echo comes at 1.9 s, beyond the 2 s floor only by the ring (131072 + 1 s = 3.7 s hold)
    art_haelt_wach("leitung", &mono(r#"{"id":"x","art":"leitung","max":2000,"zeit":1900,"glatt":0}"#), 8, 90_000, &[], false);
}

#[test]
fn art_delay_haelt_wach() {
    art_haelt_wach("delay", &stereo(r#"{"id":"x","art":"delay","max":2000,"zeit":1900,"fb":0.5,"mix":1,"daempf":0,"glatt":0}"#), 12, 90_000, &[], false);
}

#[test]
fn art_multitap_haelt_wach() {
    art_haelt_wach("multitap", &stereo(r#"{"id":"x","art":"multitap","max":5000,"taps":1,"laenge":4800,"fb":0,"mix":1,"glatt":0}"#), 12, 220_000, &[], false);
}

#[test]
fn art_kamm_haelt_wach() {
    art_haelt_wach("kamm", &mono(r#"{"id":"x","art":"kamm","hz":60,"fb":0.95,"daempf":0,"mix":1}"#), 6, 0, &[], false);
}

#[test]
fn art_rueckwaerts_haelt_wach() {
    // the reversed segment of 3 s comes out after 3 s; fb 0 so nothing rings on
    art_haelt_wach("rueckwaerts", &stereo(r#"{"id":"x","art":"rueckwaerts","max":3000,"zeit":3000,"fb":0,"mix":1}"#), 12, 2 * SR as usize + 90_000, &[], false);
}

#[test]
fn art_chorus_haelt_wach() {
    // at mix 0 the chorus keeps writing its ring: the impulse in it must not make the sleeper differ once the mix opens
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"k","art":"regler","nr":1,"min":0,"max":1}},{{"id":"x","art":"chorus","modus":2}}"#),
        r#"{"von":"k.aus","nach":"x.mix"},{"von":"e.l","nach":"x.x"},{"von":"x.l","nach":"o.l"},{"von":"x.r","nach":"o.r"}"#,
    );
    art_haelt_wach("chorus", &g, 5, 0, &[(0, 1, 1.0)], false);
}

#[test]
fn art_tonhoehe_haelt_wach() {
    art_haelt_wach("tonhoehe", &mono(r#"{"id":"x","art":"tonhoehe","st":5,"fenster":200,"mix":1}"#), 5, 0, &[], false);
}

#[test]
fn art_fdn_im_freeze_haelt_nichts_und_schlaeft() {
    // `freeze` is a fixed value of the graph and mutes the input (fdn.rs:216): a frozen line is never filled, so there is nothing to
    // hold, the stage may sleep, and the sleeper equals the twin. (A frozen loop WITH content cannot occur: the loop recirculates
    // through measured writes and would keep the stage awake by itself.)
    let g = stereo(r#"{"id":"x","art":"fdn","mix":0.5,"freeze":1,"decay":3}"#);
    let l = zwilling_lauf(&g, 6 * SR as usize, &impuls_bei_null(0.8), &[], BLOCK);
    assert!(l.abstand < 1e-6, "distance {}", l.abstand);
    assert_eq!(l.spitze_ab, 0.0, "a frozen line must stay empty");
    assert!(l.erster_schlaf.is_some());
}

#[test]
fn art_fdn_haelt_wach() {
    art_haelt_wach("fdn", &stereo(r#"{"id":"x","art":"fdn","mix":0.5,"decay":2}"#), 14, 0, &[], false);
}

#[test]
fn art_feder_haelt_wach() {
    art_haelt_wach("feder", &stereo(r#"{"id":"x","art":"feder","mix":0.5,"decay":2}"#), 12, 0, &[], false);
}

#[test]
fn art_limiter_haelt_wach() {
    // an impulse of 0.8 under the ceiling: the look-ahead holds it for 2 ms, the smoother nothing; the sleeper must equal the twin
    art_haelt_wach("limiter", &stereo(r#"{"id":"x","art":"limiter","decke":-24,"vorlauf":5,"release":1000}"#), 5, 0, &[], false);
}

/// 11. A compressor with a 2 s release: a loud burst, silence, the first note after the sleep equals the twin within 1e-3. The stage
/// sleeps 2 s after the burst while the compressor still pulls the gain down; the wake has to put that state where the twin has it.
#[test]
fn kompressor_release_zwei_sekunden_erste_note_gleich_dem_zwilling() {
    let g = stereo(r#"{"id":"x","art":"komp","schwelle":-40,"ratio":12,"knie":0,"attack":1,"release":2000,"makeup":0}"#);
    let eingabe = |n: usize| {
        let (a, b) = (ton_bei(0, 0.9)(n), ton_bei(3 * SR as usize, 0.3)(n));
        (a.0 + b.0, a.1 + b.1)
    };
    // the burst, 3 s of silence (asleep from 2.3 s), a note at 3 s
    let l = zwilling_lauf(&g, 4 * SR as usize, &eingabe, &[], 3 * SR as usize);
    assert!(l.erster_schlaf.is_some_and(|t| t < 3 * SR as usize), "the stage must have slept before the note: {:?}", l.erster_schlaf);
    assert!(l.spitze_ab > 0.01, "the note must be audible in the twin, got {}", l.spitze_ab);
    assert!(l.abstand < 1e-3, "the first note after the sleep differs from the twin by {}", l.abstand);
}

/// 12. A gate with a 5 s release: the same, with the gate open for the burst and closing in the silence
#[test]
fn gate_release_fuenf_sekunden_erste_note_gleich_dem_zwilling() {
    let g = stereo(r#"{"id":"x","art":"gate","schwelle":-30,"hyst":6,"tiefe":60,"attack":10,"release":5000}"#);
    let eingabe = |n: usize| {
        let (a, b) = (ton_bei(0, 0.9)(n), ton_bei(3 * SR as usize, 0.3)(n));
        (a.0 + b.0, a.1 + b.1)
    };
    let l = zwilling_lauf(&g, 4 * SR as usize, &eingabe, &[], 3 * SR as usize);
    assert!(l.erster_schlaf.is_some_and(|t| t < 3 * SR as usize), "the stage must have slept before the note: {:?}", l.erster_schlaf);
    assert!(l.spitze_ab > 0.001, "the note must be audible in the twin, got {}", l.spitze_ab);
    assert!(l.abstand < 1e-3, "the first note after the sleep differs from the twin by {}", l.abstand);
}

/// 12a. `dreiband` (a time class `Springt` like `komp`): the sleeper after a hold equals the twin on the first note
#[test]
fn dreiband_erste_note_gleich_dem_zwilling() {
    for os in [1, 2] {
        let g = stereo(&format!(r#"{{"id":"x","art":"dreiband","charakter":0.2,"an1":12,"an2":12,"an3":12,"mix":1,"os":{os}}}"#));
        let eingabe = |n: usize| {
            let (a, b) = (ton_bei(0, 0.9)(n), ton_bei(3 * SR as usize, 0.3)(n));
            (a.0 + b.0, a.1 + b.1)
        };
        let l = zwilling_lauf(&g, 4 * SR as usize, &eingabe, &[], 3 * SR as usize);
        assert!(l.erster_schlaf.is_some_and(|t| t < 3 * SR as usize), "os {os}: the stage must have slept before the note: {:?}", l.erster_schlaf);
        assert!(l.spitze_ab > 0.001, "os {os}: the note must be audible in the twin, got {}", l.spitze_ab);
        assert!(l.abstand < 1e-3, "os {os}: the first note after the sleep differs from the twin by {}", l.abstand);
    }
}

/// 12a2. `dichte` (a time class `Springt` like `komp`): the sleeper after a hold equals the twin on the first note
#[test]
fn dichte_erste_note_gleich_dem_zwilling() {
    let g = stereo(r#"{"id":"x","art":"dichte","menge":0.7}"#);
    let eingabe = |n: usize| {
        let (a, b) = (ton_bei(0, 0.9)(n), ton_bei(3 * SR as usize, 0.3)(n));
        (a.0 + b.0, a.1 + b.1)
    };
    let l = zwilling_lauf(&g, 4 * SR as usize, &eingabe, &[], 3 * SR as usize);
    assert!(l.erster_schlaf.is_some_and(|t| t < 3 * SR as usize), "the stage must have slept before the note: {:?}", l.erster_schlaf);
    assert!(l.spitze_ab > 0.001, "the note must be audible in the twin, got {}", l.spitze_ab);
    assert!(l.abstand < 1e-3, "the first note after the sleep differs from the twin by {}", l.abstand);
}

/// 12b. The other dynamics kinds the same way: the sleeper after a hold equals the twin on the first note
#[test]
fn kennlinie_folger_limiter_erste_note_gleich_dem_zwilling() {
    let eingabe = |n: usize| {
        let (a, b) = (ton_bei(0, 0.9)(n), ton_bei(3 * SR as usize, 0.3)(n));
        (a.0 + b.0, a.1 + b.1)
    };
    let faelle = [
        ("kennlinie", stereo(r#"{"id":"x","art":"kennlinie","funktion":1,"schwelle":-30,"knie":0,"attack":2,"release":2000,"daempf_max":40,"gain_max":0}"#)),
        // the envelope follower scales the signal (a control source times audio): the level is the state that the sleep advances
        ("folger", graph(
            &format!(r#"{EIN_AUS},{{"id":"f","art":"folger","an":5,"ab":2500}},{{"id":"m","art":"mul"}},{{"id":"n","art":"mul"}}"#),
            r#"{"von":"e.l","nach":"f.x"},{"von":"e.l","nach":"m.a"},{"von":"f.aus","nach":"m.b"},{"von":"e.r","nach":"n.a"},{"von":"f.aus","nach":"n.b"},{"von":"m.aus","nach":"o.l"},{"von":"n.aus","nach":"o.r"}"#,
        )),
        // the limiter after a loud burst: the gain smoother is still on its way back up to 1 at the sleep, 1 s release
        ("limiter", stereo(r#"{"id":"x","art":"limiter","decke":-24,"vorlauf":5,"release":1000}"#)),
    ];
    for (name, g) in faelle {
        let l = zwilling_lauf(&g, 4 * SR as usize, &eingabe, &[], 3 * SR as usize);
        println!("DYN\t{name}\tfirst sleep {:?}\ttwin peak {:.3e}\tdistance {:.2e}", l.erster_schlaf.map(|s| s as f32 / SR), l.spitze_ab, l.abstand);
        assert!(l.erster_schlaf.is_some_and(|t| t < 3 * SR as usize), "{name}: the stage must have slept before the note: {:?}", l.erster_schlaf);
        assert!(l.spitze_ab > 0.001, "{name}: the note must be audible in the twin, got {}", l.spitze_ab);
        assert!(l.abstand < 1e-3, "{name}: the first note after the sleep differs from the twin by {}", l.abstand);
    }
}

/// 13. The state advance itself, block against block (no stage in between): a loud burst, `n` silent samples run through or told with
/// `nach_stille`, then the same note. Compressor in both release modes, gate open and closed, over short and long sleeps.
#[test]
fn nach_stille_gleich_dem_durchlauf_komp_und_gate() {
    use baukasten_dsp::gate::Gate;
    use komp_dsp::{Einstellung, Komp};
    let burst = |i: usize| 0.9 * (std::f32::consts::TAU * 220.0 * i as f32 / SR).sin();
    for n in [1u64, 37, 480, 4_800, 48_000, 96_000, 240_000] {
        for auto in [false, true] {
            let mk = || {
                let mut k = Komp::neu(SR as f64);
                k.setze(&Einstellung { schwelle_db: -40.0, ratio: 12.0, knie_db: 6.0, attack_ms: 1.0, release_ms: 2000.0, ..Einstellung::default() });
                k.setze_charakter(false, auto);
                k
            };
            let (mut a, mut b) = (mk(), mk());
            let (mut l, mut r): (Vec<f32>, Vec<f32>) = ((0..14_400).map(burst).collect(), (0..14_400).map(burst).collect());
            a.block(&mut l, &mut r, None);
            let (mut l, mut r): (Vec<f32>, Vec<f32>) = ((0..14_400).map(burst).collect(), (0..14_400).map(burst).collect());
            b.block(&mut l, &mut r, None);
            for _ in 0..n / 4800 { a.block(&mut vec![0.0; 4800], &mut vec![0.0; 4800], None); }
            let rest = (n % 4800) as usize;
            if rest > 0 { a.block(&mut vec![0.0; rest], &mut vec![0.0; rest], None); }
            b.nach_stille(n);
            assert!((a.gr_db() - b.gr_db()).abs() < 1e-3, "komp auto {auto} n {n}: gain reduction {} against {}", a.gr_db(), b.gr_db());
            let note = |k: &mut Komp| { let mut l: Vec<f32> = (0..2_400).map(|i| 0.3 * (std::f32::consts::TAU * 330.0 * i as f32 / SR).sin()).collect(); let mut r = l.clone(); k.block(&mut l, &mut r, None); l };
            let (ya, yb) = (note(&mut a), note(&mut b));
            let d = ya.iter().zip(&yb).map(|(x, y)| (x - y).abs()).fold(0.0f32, f32::max);
            assert!(d < 1e-3, "komp auto {auto} n {n}: first note differs by {d}");
        }
        // gate: open after the burst (the envelope of 10 ms keeps it open for a while), closing in the silence; release 5 s
        for schwelle in [-30.0f32, -60.0] {
            let mut a = Gate::neu(schwelle, 6.0, 60.0, 10.0, 5000.0, SR);
            let mut b = Gate::neu(schwelle, 6.0, 60.0, 10.0, 5000.0, SR);
            for i in 0..14_400 { a.prozess(burst(i), burst(i)); b.prozess(burst(i), burst(i)); }
            for _ in 0..n { a.prozess(0.0, 0.0); }
            b.nach_stille(n);
            assert_eq!(a.offen(), b.offen(), "gate {schwelle} n {n}");
            assert!((a.verstaerkung() - b.verstaerkung()).abs() < 1e-4 * a.verstaerkung().max(1e-3), "gate {schwelle} n {n}: gain {} against {}", a.verstaerkung(), b.verstaerkung());
            for i in 0..2_400 {
                let x = 0.3 * (std::f32::consts::TAU * 330.0 * i as f32 / SR).sin();
                let (ya, yb) = (a.prozess(x, x), b.prozess(x, x));
                assert!((ya.0 - yb.0).abs() < 1e-3, "gate {schwelle} n {n} sample {i}: {} against {}", ya.0, yb.0);
            }
        }
    }
}

/// 14. A falter with a knob or modulation on `symmetrie` is a source (a DC term makes silence in non-silent out): not eligible when
/// that output reaches the output; eligible when `symmetrie` is fixed at 0 (constant or absent).
#[test]
fn falter_symmetrie_regler_ist_eine_quelle_fest_null_nicht() {
    let mit = |sym: &str, kante: &str| graph(
        &format!(r#"{EIN_AUS},{{"id":"k","art":"regler","nr":1,"min":-1,"max":1}},{{"id":"x","art":"falter","antrieb":6{sym}}}"#),
        &format!(r#"{{"von":"e.l","nach":"x.x"}}{kante},{{"von":"x.aus","nach":"o.l"}},{{"von":"x.aus","nach":"o.r"}}"#),
    );
    // absent: 0 by default
    assert!(pruefe(&mit("", ""), SR).tauglich);
    // fixed 0
    assert!(pruefe(&mit(r#","symmetrie":0"#, ""), SR).tauglich);
    // fixed non-zero: a DC offset that is there without input
    assert!(!pruefe(&mit(r#","symmetrie":0.2"#, ""), SR).tauglich);
    // a knob on it
    let u = pruefe(&mit("", r#",{"von":"k.aus","nach":"x.symmetrie"}"#), SR);
    assert!(!u.tauglich, "{u:?}");
    assert!(u.grund.contains("output"), "{}", u.grund);
}

/// 15. A free-running LFO whose rate knob changed during the sleep moves on at the rate the knob has at the wake (the value is at hand
/// in the slot of the folded knob); the twin that ran through the silence ran at the new rate too.
#[test]
fn lfo_rate_regler_waehrend_des_schlafs_laeuft_mit_dem_neuen_wert_weiter() {
    let g = graph(
        &format!(r#"{EIN_AUS},{{"id":"k","art":"regler","nr":1,"min":0.5,"max":8}},{{"id":"m","art":"lfo","form":0}},{{"id":"x","art":"mul"}},{{"id":"y","art":"mul"}}"#),
        r#"{"von":"k.aus","nach":"m.rate"},{"von":"e.l","nach":"x.a"},{"von":"m.aus","nach":"x.b"},{"von":"e.r","nach":"y.a"},{"von":"m.aus","nach":"y.b"},{"von":"x.aus","nach":"o.l"},{"von":"y.aus","nach":"o.r"}"#,
    );
    let (mut a, mut b) = (uebersetze(&g, SR).unwrap(), uebersetze(&g, SR).unwrap());
    for p in [&mut a, &mut b] { p.setze_regler(1, 0.2); }
    let ton = |n: usize| { let v = 0.5 * (std::f32::consts::TAU * 440.0 * n as f32 / SR).sin(); (v, 0.7 * v) };
    let mut n = 0usize;
    while n < SR as usize {
        rechne(&mut a, &mut |i| ton(i), n);
        rechne(&mut b, &mut |i| ton(i), n);
        n += BLOCK;
    }
    // the knob moves at the start of the silence; the twin runs 30 s at the new rate, the sleeper is told afterwards
    a.setze_regler(1, 0.9);
    b.setze_regler(1, 0.9);
    let schlaf = 30 * SR as usize / BLOCK * BLOCK;
    for k in 0..schlaf / BLOCK { rechne(&mut a, &mut stille, n + k * BLOCK); }
    n += schlaf;
    b.schlaf_vorbei(schlaf as u64);
    let mut abstand = 0.0f32;
    for k in 0..(SR as usize / BLOCK) {
        let sig = |i: usize| ton(i - n);
        let (_, _, _, ya) = rechne(&mut a, &mut |i| sig(i), n + k * BLOCK);
        let (_, _, _, yb) = rechne(&mut b, &mut |i| sig(i), n + k * BLOCK);
        for (x, y) in ya.iter().zip(&yb) { abstand = abstand.max((x.0 - y.0).abs()).max((x.1 - y.1).abs()); }
    }
    assert!(abstand < 1e-4, "the LFO phase after the sleep differs from the twin by {abstand}");
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Instrument mode (real-time headroom plan 2026-12-06, task 3.1): idle instrument tracks may sleep during playback
// ---------------------------------------------------------------------------------------------------------------------------------

/// Every shipped graph that is not an instrument (it has a host input, or no `note` node), by path under `demos/`, sorted
fn nicht_instrumente() -> Vec<(String, String)> {
    fn sammle(dir: &std::path::Path, basis: &std::path::Path, v: &mut Vec<(String, String)>) {
        let mut pfade: Vec<_> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).collect();
        pfade.sort();
        for p in pfade {
            if p.is_dir() { sammle(&p, basis, v); continue; }
            if p.extension().and_then(|e| e.to_str()) != Some("json") { continue; }
            let json = std::fs::read_to_string(&p).unwrap();
            let Ok(j) = serde_json::from_str::<serde_json::Value>(&json) else { continue };
            let Some(knoten) = j["knoten"].as_array() else { continue };
            let hat = |art: &str| knoten.iter().any(|k| k["art"] == art);
            if hat("note") && !hat("eingang") { continue; }
            v.push((p.strip_prefix(basis).unwrap().to_string_lossy().to_string(), json));
        }
    }
    let basis = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("demos");
    let mut v = vec![];
    sammle(&basis, &basis, &mut v);
    v
}

/// Guard: the instrument mode leaves the verdict of every other graph as it was (eligible, bound, sum, longest buffer, reason), pinned
/// in `tests/daten/ruhe-urteile-effekt.tsv` as written by the code before the instrument mode. `RUHE_URTEILE_SCHREIBEN=1` rewrites it.
#[test]
fn urteil_der_effektgraphen_bleibt_wie_es_war() {
    let zeilen: Vec<String> = nicht_instrumente().iter().map(|(name, json)| {
        let u = pruefe(json, SR);
        format!("{name}\t{}\t{}\t{}\t{}\t{}", u.tauglich, u.grenze, u.summe, u.laengster, u.grund)
    }).collect();
    let pfad = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/daten/ruhe-urteile-effekt.tsv");
    let ist = zeilen.join("\n") + "\n";
    if std::env::var("RUHE_URTEILE_SCHREIBEN").as_deref() == Ok("1") {
        std::fs::write(&pfad, &ist).unwrap();
    }
    let soll = std::fs::read_to_string(&pfad).expect("pinned verdicts missing");
    assert!(zeilen.len() > 60, "only {} graphs found", zeilen.len());
    let alt: Vec<&str> = soll.lines().collect();
    let neu: Vec<&str> = ist.lines().collect();
    let anders: Vec<String> = alt.iter().zip(&neu).filter(|(a, b)| a != b).map(|(a, b)| format!("was: {a}\n now: {b}")).collect();
    assert!(anders.is_empty() && alt.len() == neu.len(), "verdicts changed ({} against {} lines):\n{}", alt.len(), neu.len(), anders.join("\n"));
}

/// The graphs of the tracks of a listening project of 2026-12-06 (four live under `demos/recipes/`)
const HOERPROBE: &[(&str, &str)] = &[
    ("synth-hydra", include_str!("../demos/synth-hydra.json")),
    ("synth-mono", include_str!("../demos/synth-mono.json")),
    ("pad-strings", include_str!("../demos/recipes/pad-strings.json")),
    ("synth-sylphe", include_str!("../demos/synth-sylphe.json")),
    ("pluck-stab", include_str!("../demos/recipes/pluck-stab.json")),
    ("pad-analog", include_str!("../demos/recipes/pad-analog.json")),
    ("synth-phoenix", include_str!("../demos/synth-phoenix.json")),
    ("bass-analog", include_str!("../demos/recipes/bass-analog.json")),
    ("drums-909", include_str!("../demos/drums-909.json")),
];

/// Pinned verdict of every graph of the listening project: (graph, eligible, bound, longest, reason contains). Five may sleep; the others
/// name the kind that keeps them awake, nothing is forced eligible.
#[test]
fn hoerprobe_urteile_sind_festgehalten() {
    let soll: &[(&str, bool, u64, &str, &str)] = &[
        // the fm voice and its envelopes are driven by the voice alone; the chorus sits after the voice product (ring of 512)
        ("synth-hydra", true, 512, "chorus (chor)", ""),
        // chaos is admitted, a heard one reports itself as sound at run time; the longest ring is the delay's
        ("synth-mono", true, 65536, "delay (fx_dl0)", ""),
        ("pad-strings", true, 37985, "hall (hall)", ""),
        ("synth-sylphe", false, 0, "", "block kind `granular` (node korn): audio memory unknown"),
        // the reverb reports its inner peak in instrument mode: the longest ring is the delay's (65536)
        ("pluck-stab", true, 65536, "delay (delay)", ""),
        // the phaser's LFO is moved on at the wake
        ("pad-analog", true, 37985, "hall (hall)", ""),
        // a released voice runs on for `ausklang` (8 s): the step's inner peak shows it
        ("synth-phoenix", true, 1, "", ""),
        // saw and square die in the product with the envelope (vca1) before the compressor and the chorus
        ("bass-analog", true, 512, "chorus (chorus)", ""),
        ("drums-909", true, 1, "", ""),
    ];
    for ((name, json), (n2, tauglich, grenze, laengster, grund)) in HOERPROBE.iter().zip(soll) {
        assert_eq!(name, n2);
        let u = pruefe(json, SR);
        println!("HOERPROBE\t{name}\t{}\t{}\t{}\t{}", u.tauglich, u.grenze, u.laengster, u.grund);
        assert_eq!((u.tauglich, u.grenze, u.laengster.as_str(), u.grund.as_str()), (*tauglich, *grenze, *laengster, *grund), "{name}");
    }
}

/// an instrument graph: a `note` node `n`, an output `o`, one voice unless said otherwise
fn instr(knoten: &str, kanten: &str) -> String {
    format!(r#"{{"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{{"id":"n","art":"note"}},{{"id":"o","art":"ausgang"}},{knoten}],"kanten":[{kanten}]}}"#)
}

/// saw times envelope: the voice product
const VCA: &str = r#"{"id":"s","art":"saege"},{"id":"env","art":"adsr","a":0.001,"d":0.1,"s":0.5,"r":0.2},{"id":"vca","art":"mul"}"#;
const VCA_K: &str = r#"{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"env.gate"},{"von":"n.trig","nach":"env.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"env.aus","nach":"vca.b"}"#;

#[test]
fn osc_mal_adsr_ist_tauglich_mit_der_grenze_des_laengsten_puffers() {
    let u = pruefe(&instr(VCA, &format!(r#"{VCA_K},{{"von":"vca.aus","nach":"o.x"}}"#)), SR);
    assert!(u.tauglich, "{}", u.grund);
    assert_eq!(u.grenze, 1);
    assert_eq!(halte_samples(u.grenze, SR), 2 * SR as u64);
    // a delay after the voice product: the hold is its ring plus one second
    let u = pruefe(&instr(&format!(r#"{VCA},{{"id":"d","art":"delay","max":1000}}"#),
        &format!(r#"{VCA_K},{{"von":"vca.aus","nach":"d.l"}},{{"von":"vca.aus","nach":"d.r"}},{{"von":"d.l","nach":"o.l"}},{{"von":"d.r","nach":"o.r"}}"#)), SR);
    assert!(u.tauglich, "{}", u.grund);
    assert_eq!((u.grenze, u.laengster.as_str()), (65_536, "delay (d)"));
    assert_eq!(halte_samples(u.grenze, SR), 65_536 + 48_000);
}

#[test]
fn drone_ist_untauglich() {
    let u = pruefe(&instr(r#"{"id":"s","art":"saege"}"#, r#"{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"o.x"}"#), SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("reaches the output"), "{}", u.grund);
    // the pitch of the last note itself is not silent either
    let u = pruefe(&instr(r#"{"id":"k","art":"konst","wert":0}"#, r#"{"von":"n.hz","nach":"o.x"}"#), SR);
    assert!(!u.tauglich && u.grund.contains("reaches the output"), "{u:?}");
}

#[test]
fn osc_durch_delay_mal_adsr_ist_untauglich() {
    let u = pruefe(&instr(&format!(r#"{VCA},{{"id":"d","art":"delay","max":100}}"#),
        r#"{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"env.gate"},{"von":"s.aus","nach":"d.l"},{"von":"d.l","nach":"vca.a"},{"von":"env.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}"#), SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("stores time-driven data"), "{}", u.grund);
}

#[test]
fn lfo_an_cutoff_einer_gegateten_stimme_ist_tauglich() {
    let u = pruefe(&instr(&format!(r#"{VCA},{{"id":"m","art":"lfo"}},{{"id":"f","art":"svf"}}"#),
        &format!(r#"{VCA_K},{{"von":"vca.aus","nach":"f.x"}},{{"von":"m.aus","nach":"f.cutoff"}},{{"von":"f.tp","nach":"o.x"}}"#)), SR);
    assert!(u.tauglich, "{}", u.grund);
}

#[test]
fn takt_oder_lfo_am_gate_ist_untauglich() {
    // an LFO as clock: the envelope opens without a note
    let lfo = instr(r#"{"id":"s","art":"saege"},{"id":"m","art":"lfo"},{"id":"env","art":"adsr"},{"id":"vca","art":"mul"}"#,
        r#"{"von":"m.aus","nach":"env.gate"},{"von":"s.aus","nach":"vca.a"},{"von":"env.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}"#);
    let u = pruefe(&lfo, SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("gate or trigger does not come from the voice"), "{}", u.grund);
    // the step sequencer clock `takt` on the gate: its kind is not admitted at all
    let takt = instr(r#"{"id":"s","art":"saege"},{"id":"t","art":"takt"},{"id":"env","art":"adsr"},{"id":"vca","art":"mul"}"#,
        r#"{"von":"t.l","nach":"env.gate"},{"von":"s.aus","nach":"vca.a"},{"von":"env.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}"#);
    let u = pruefe(&takt, SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("takt"), "{}", u.grund);
    // a fixed gate: an fm voice whose gate has no edge holds its default 1
    let fm = instr(r#"{"id":"f","art":"fm"}"#, r#"{"von":"n.hz","nach":"f.hz"},{"von":"n.trig","nach":"f.trig"},{"von":"f.aus","nach":"o.x"}"#);
    let u = pruefe(&fm, SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("`fm`") && u.grund.contains("gate or trigger"), "{}", u.grund);
}

/// The velocity keeps its value after the note-off: a voice scaled by it alone sounds on
#[test]
fn velocity_als_pegel_ist_untauglich() {
    let u = pruefe(&instr(r#"{"id":"s","art":"saege"},{"id":"vca","art":"mul"}"#,
        r#"{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"vca.a"},{"von":"n.vel","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}"#), SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("reaches the output"), "{}", u.grund);
}

/// A tone source heard through a parameter of the gated voice (audio-rate filter modulation) keeps its time class
#[test]
fn ton_an_einem_parameter_der_stimme_ist_untauglich() {
    let u = pruefe(&instr(&format!(r#"{VCA},{{"id":"m","art":"sinus","hz":3}},{{"id":"f","art":"svf"}}"#),
        &format!(r#"{VCA_K},{{"von":"vca.aus","nach":"f.x"}},{{"von":"m.aus","nach":"f.cutoff"}},{{"von":"f.tp","nach":"o.x"}}"#)), SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("`sinus` (node m)") && u.grund.contains("f.cutoff"), "{}", u.grund);
    // the same source as a modulation slot
    let g = r#"{"format":"baukasten/3","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"o","art":"ausgang"},{"id":"s","art":"saege"},{"id":"env","art":"adsr"},{"id":"vca","art":"mul"},{"id":"m","art":"sinus","hz":3},{"id":"f","art":"svf"}],
        "kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"env.gate"},{"von":"s.aus","nach":"vca.a"},{"von":"env.aus","nach":"vca.b"},{"von":"vca.aus","nach":"f.x"},{"von":"f.tp","nach":"o.x"}],
        "modulation":[{"quelle":"m.aus","ziel":"f.cutoff","tiefe":0.5}]}"#;
    let u = pruefe(g, SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("modulation target `f.cutoff`"), "{}", u.grund);
}

/// The matrix adds to a modulated port, a unipolar slot even from a silent source: a modulated voice product is not a gate
#[test]
fn modulierter_vca_ist_untauglich() {
    let g = r#"{"format":"baukasten/3","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"o","art":"ausgang"},{"id":"s","art":"saege"},{"id":"env","art":"adsr"},{"id":"vca","art":"mul"},{"id":"m","art":"lfo"}],
        "kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"env.gate"},{"von":"s.aus","nach":"vca.a"},{"von":"env.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}],
        "modulation":[{"quelle":"m.aus","ziel":"vca.b","tiefe":0.5}]}"#;
    let u = pruefe(g, SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("reaches the output"), "{}", u.grund);
}

#[test]
fn mseg_nur_mit_freigabe_auf_null() {
    let mit = |werte: &str| pruefe(&instr(&format!(r#"{{"id":"s","art":"saege"}},{{"id":"env","art":"mseg"{werte}}},{{"id":"vca","art":"mul"}}"#),
        r#"{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"env.gate"},{"von":"n.trig","nach":"env.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"env.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}"#), SR);
    // the default: three stages, sustain after stage 2, release stage 3 to 0
    assert!(mit("").tauglich, "{}", mit("").grund);
    // a loop whose release stage goes to 0
    assert!(mit(r#","stufen":4,"halt":0,"von":1,"bis":3,"p3":0.2,"p4":0"#).tauglich);
    // a release stage above 0 can rise from silence
    let u = mit(r#","stufen":4,"halt":2,"p3":0,"p4":0.5"#);
    assert!(!u.tauglich && u.grund.contains("`mseg`"), "{u:?}");
    // no sustain and no loop: the stages run on after the strike whatever the gate
    let u = mit(r#","halt":0"#);
    assert!(!u.tauglich && u.grund.contains("`mseg`"), "{u:?}");
}

/// note events of a run: (sample, note, velocity), velocity 0 = note-off
type NotenEreignis = (usize, u8, f32);

struct InstrLauf {
    /// largest difference between the sleeping device (zeros while it sleeps) and the twin, from sample 0
    abstand: f32,
    /// first sample at which the device slept
    erster_schlaf: Option<usize>,
    /// blocks it skipped
    schlafbloecke: usize,
    /// last sample at which the sleeper's output was at or above the threshold before its first sleep
    letzter_ton: usize,
    /// largest output of the twin after the first sleep (proof that the wake had something to play)
    spitze_danach: f32,
    /// sum of squares of the sleeper's and of the twin's output (both channels) from the first wake to the end
    energie_nach_wecken: (f64, f64),
    /// largest difference between the two from the first wake to the end
    abstand_nach_wecken: f32,
    /// samples from the first wake to the first difference above 1e-6 (None: none)
    erster_unterschied: Option<usize>,
}

/// The rule of the Baukasten sink (task 3.2) on an instrument, against a twin that computes every block: a block is loud when its
/// output or the inner peak is at or above the threshold or it carries a note event; the device sleeps after the hold, is woken
/// before the block of the next note event (`schlaf_vorbei` with the slept samples) and delivers zeros while asleep.
fn instrument_zwilling(a: Programm, b: Programm, grenze: u64, dauer: usize, noten: &[NotenEreignis]) -> InstrLauf {
    instrument_zwilling_mit(a, b, grenze, dauer, noten, &[])
}

/// as `instrument_zwilling`, with knob events (sample, knob, value) applied to both, also while the sleeper sleeps (the host sets knobs
/// on a sleeping instance)
fn instrument_zwilling_mit(mut a: Programm, mut b: Programm, grenze: u64, dauer: usize, noten: &[NotenEreignis], knoepfe: &[Ereignis]) -> InstrLauf {
    let mut stufe = Stufe::neu(grenze);
    let (mut schlaeft, mut geschlafen) = (false, 0u64);
    let mut l = InstrLauf { abstand: 0.0, erster_schlaf: None, schlafbloecke: 0, letzter_ton: 0, spitze_danach: 0.0, energie_nach_wecken: (0.0, 0.0), abstand_nach_wecken: 0.0, erster_unterschied: None };
    let mut geweckt = false;
    let mut seit_wecken = 0usize;
    let mut n = 0usize;
    while n < dauer {
        let ereignis = noten.iter().any(|(t, _, _)| (n..n + BLOCK).contains(t));
        if schlaeft && ereignis {
            b.schlaf_vorbei(geschlafen);
            (schlaeft, geschlafen, stufe.stille) = (false, 0, 0);
            geweckt = true;
        }
        let mut pa = 0.0f32;
        for &(t, nr, w) in knoepfe {
            if (n..n + BLOCK).contains(&t) { a.setze_regler(nr, w); b.setze_regler(nr, w); }
        }
        for i in 0..BLOCK {
            for &(t, ton, vel) in noten {
                if t == n + i {
                    if vel > 0.0 { a.note_an(ton, vel); b.note_an(ton, vel); } else { a.note_aus(ton); b.note_aus(ton); }
                }
            }
            let ya = a.sample_stereo();
            let yb = if schlaeft { (0.0, 0.0) } else { b.sample_stereo() };
            l.abstand = l.abstand.max((ya.0 - yb.0).abs()).max((ya.1 - yb.1).abs());
            if geweckt {
                seit_wecken += 1;
                if l.erster_unterschied.is_none() && ((ya.0 - yb.0).abs() > 1e-6 || (ya.1 - yb.1).abs() > 1e-6) { l.erster_unterschied = Some(seit_wecken); }
                l.abstand_nach_wecken = l.abstand_nach_wecken.max((ya.0 - yb.0).abs()).max((ya.1 - yb.1).abs());
                l.energie_nach_wecken.0 += (yb.0 as f64).powi(2) + (yb.1 as f64).powi(2);
                l.energie_nach_wecken.1 += (ya.0 as f64).powi(2) + (ya.1 as f64).powi(2);
            }
            let laut = yb.0.abs().max(yb.1.abs());
            pa = if laut.is_nan() { f32::NAN } else { pa.max(laut) };
            if l.erster_schlaf.is_some() { l.spitze_danach = l.spitze_danach.max(ya.0.abs()).max(ya.1.abs()); }
            if l.erster_schlaf.is_none() && !(laut < SCHWELLE) { l.letzter_ton = n + i; }
        }
        if schlaeft {
            geschlafen += BLOCK as u64;
            l.schlafbloecke += 1;
        } else {
            let innen = b.innere_spitze();
            let ein = if ereignis { 1.0 } else { 0.0 };
            if stufe.block(ein, pa, innen) {
                schlaeft = true;
                l.erster_schlaf.get_or_insert(n + BLOCK);
            }
        }
        n += BLOCK;
    }
    l
}

fn s(sek: f32) -> usize { (sek * SR) as usize }

/// FM with a long modulator release behind a short carrier release: the output falls silent at once, the modulator envelope (the step's
/// inner peak) keeps the device awake until it rests. Woken by the next note, the sleeper plays bit for bit what the twin plays: the
/// envelopes rest at exactly 0 and a trig with `sync` restarts the operator phases.
#[test]
fn fm_modulator_haelt_wach_und_der_schlaefer_gleicht_dem_zwilling() {
    let g = instr(r#"{"id":"f","art":"fm","algo":0,"o1_r":0.05,"o2_r":4,"o2_pegel":0.8,"o3_pegel":0,"o4_pegel":0}"#,
        r#"{"von":"n.hz","nach":"f.hz"},{"von":"n.gate","nach":"f.gate"},{"von":"n.trig","nach":"f.trig"},{"von":"n.vel","nach":"f.vel"},{"von":"f.aus","nach":"o.x"}"#);
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    let noten = [(0, 57, 0.8), (s(0.5), 57, 0.0), (s(30.0), 60, 0.9), (s(30.5), 60, 0.0)];
    let l = instrument_zwilling(uebersetze(&g, SR).unwrap(), uebersetze(&g, SR).unwrap(), u.grenze, s(33.0), &noten);
    let schlaf = l.erster_schlaf.expect("never slept");
    println!("FM\tlast sound {:.2} s\tfirst sleep {:.2} s\tskipped {}\tdistance {:e}", l.letzter_ton as f32 / SR, schlaf as f32 / SR, l.schlafbloecke, l.abstand);
    // the carrier is silent about 0.1 s after the note-off; the modulator rests only after its own release (4 s to -60 dB, the
    // snap at 1e-6 after 8 s): the hold of 2 s counts from there
    assert!(l.letzter_ton < s(0.8), "the output rang until {}", l.letzter_ton);
    assert!(schlaf > s(0.5 + 8.0 + 2.0) - BLOCK, "slept at {schlaf} while the modulator envelope rang");
    assert!(schlaf < s(30.0));
    assert!(l.spitze_danach > 0.1, "the second note must sound: {}", l.spitze_danach);
    assert_eq!(l.abstand, 0.0, "the woken fm voice differs from the twin");
}

/// The kit of the listening project: two strikes, a sleep, a strike after the wake equals the twin bit for bit (an idle voice computes
/// nothing, the bus clears its filters after half a second of silence). With the bus level at 0 the voices still ring inside: the
/// device stays awake for them although the output is silent.
#[test]
fn trommeln_schlafen_gleich_dem_zwilling_und_klingen_hinter_dem_pegel_nach() {
    let json = include_str!("../demos/drums-909.json");
    let u = pruefe(json, SR);
    assert!(u.tauglich, "{}", u.grund);
    let noten = [(0, 36, 1.0), (10, 36, 0.0), (s(0.25), 46, 0.8), (s(0.3), 46, 0.0), (s(12.0), 38, 0.9), (s(12.1), 38, 0.0)];
    let l = instrument_zwilling(uebersetze(json, SR).unwrap(), uebersetze(json, SR).unwrap(), u.grenze, s(14.0), &noten);
    println!("KIT\tlast sound {:.2} s\tfirst sleep {:?}\tdistance {:e}", l.letzter_ton as f32 / SR, l.erster_schlaf.map(|t| t as f32 / SR), l.abstand);
    assert!(l.erster_schlaf.is_some_and(|t| t < s(12.0)), "{:?}", l.erster_schlaf);
    assert!(l.spitze_danach > 0.05);
    assert_eq!(l.abstand, 0.0);
    // the bus drive and filter turned while the kit sleeps: the twin glides there in 8 ms, the woken bus takes them at once
    let knoepfe = [(s(6.0), 7, 0.95), (s(6.0), 8, 0.2)];
    let l = instrument_zwilling_mit(uebersetze(json, SR).unwrap(), uebersetze(json, SR).unwrap(), u.grenze, s(14.0), &noten, &knoepfe);
    println!("KIT-KNOPF	first sleep {:?}	distance {:e}", l.erster_schlaf.map(|t| t as f32 / SR), l.abstand);
    assert!(l.erster_schlaf.is_some_and(|t| t < s(6.0)), "{:?}", l.erster_schlaf);
    // the twin's one-pole smoother stalls where its step falls below half an ulp, about 1e-5 short of the target (measured distance
    // 1.0e-5); the woken bus sits on the target. Without the wake (`Bus::nach_schlaf`) the distance is 0.34: the bus glides from the old values.
    assert!(l.abstand < 1e-4, "the woken bus must stand where the twin's stands: {:e}", l.abstand);
    // bus level 0 (`pegel` of the kit): silent output, the inner peak shows the ringing open hat
    let g = instr(r#"{"id":"kit","art":"trommeln","pegel":0}"#, r#"{"von":"n.trig","nach":"kit.trig"},{"von":"n.vel","nach":"kit.vel"},{"von":"n.hz","nach":"kit.hz"},{"von":"kit.aus","nach":"o.x"}"#);
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    let mut p = uebersetze(&g, SR).unwrap();
    p.note_an(46, 1.0);
    let mut innen_max = 0.0f32;
    for k in 0..s(0.2) / BLOCK {
        let (_, pa, innen, _) = rechne(&mut p, &mut stille, k * BLOCK);
        assert_eq!(pa, 0.0, "the closed bus level must leave the output silent");
        innen_max = innen_max.max(innen);
    }
    assert!(innen_max > 1e-3, "the ringing hat must show in the inner peak: {innen_max}");
}

/// A held note behind a volume knob at 0 is silent at the output; the watched voice (gate, envelope, product) keeps the device awake.
/// After the release the inner peak falls below the threshold although `hz` and `vel` of the note keep their values (they are not watched).
#[test]
fn gehaltene_note_hinter_lautstaerke_null_haelt_wach() {
    let g = instr(&format!(r#"{VCA},{{"id":"vol","art":"regler","nr":1,"min":0,"max":1}},{{"id":"amp","art":"mul"}}"#),
        &format!(r#"{VCA_K},{{"von":"vca.aus","nach":"amp.a"}},{{"von":"vol.aus","nach":"amp.b"}},{{"von":"amp.aus","nach":"o.x"}}"#));
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    let mut p = uebersetze(&g, SR).unwrap();
    p.setze_regler(1, 0.0);
    p.note_an(60, 0.7);
    for k in 0..s(1.0) / BLOCK {
        let (_, pa, innen, _) = rechne(&mut p, &mut stille, k * BLOCK);
        assert_eq!(pa, 0.0);
        assert!(innen > 0.4, "block {k}: the held voice must show in the inner peak, got {innen}");
    }
    p.note_aus(60);
    let mut letzt = 1.0f32;
    for k in 0..s(3.0) / BLOCK { letzt = rechne(&mut p, &mut stille, k * BLOCK).2; }
    assert_eq!(letzt, 0.0, "after the release only hz and vel are left, and they are not watched");
}

/// Every eligible graph of the listening project falls asleep after a note and plays the next one after the wake. Bit equality is
/// asked where no free phase is heard (phoenix: a strike sets every partial phase and the noise); hydra (LFO vibrato, chorus) and the
/// analog bass (saw and square start from another phase) print their distance.
#[test]
fn taugliche_hoerprobe_graphen_schlafen_und_wachen() {
    let wurzel = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("phoenix");
    for (name, json) in HOERPROBE {
        let u = pruefe(json, SR);
        if !u.tauglich { continue; }
        let lade = || uebersetze_mit_wurzel(json, SR, Some(&wurzel)).unwrap_or_else(|e| panic!("{name}: {e}"));
        let halte = halte_samples(u.grenze, SR) as usize;
        // phoenix: a released voice runs for `ausklang` (8 s) before the hold starts; the tails of delay and reverb take longer
        let wieder = s(1.0) + halte + s(match *name { "synth-phoenix" | "pad-analog" => 12.0, "synth-mono" | "pad-strings" => 8.0, _ => 4.0 });
        let noten = [(0, 48, 0.8), (s(0.5), 48, 0.0), (wieder, 55, 0.8), (wieder + s(0.5), 55, 0.0)];
        let l = instrument_zwilling(lade(), lade(), u.grenze, wieder + s(2.0), &noten);
        println!("WACH\t{name}\thold {:.1} s\tlast sound {:.2} s\tfirst sleep {:?}\tskipped {}\tdistance {:e}\tnext note peak {:.3}",
            halte as f32 / SR, l.letzter_ton as f32 / SR, l.erster_schlaf.map(|t| t as f32 / SR), l.schlafbloecke, l.abstand, l.spitze_danach);
        assert!(l.erster_schlaf.is_some_and(|t| t < wieder), "{name}: never slept before the next note");
        assert!(l.spitze_danach > 1e-2, "{name}: the next note is silent");
        if *name == "synth-phoenix" { assert_eq!(l.abstand, 0.0, "{name}"); }
    }
}

/// The inner peak is only watched where a host reads it: an instrument that may not sleep (`ruhe` 0) does not pay for it, an
/// eligible one does
#[test]
fn innere_spitze_nur_im_tauglichen_instrument() {
    let tauglich = instr(VCA, &format!(r#"{VCA_K},{{"von":"vca.aus","nach":"o.x"}}"#));
    // velocity as the only level: sounds on after the note-off, not eligible
    let untauglich = instr(r#"{"id":"s","art":"saege"},{"id":"vca","art":"mul"}"#,
        r#"{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"vca.a"},{"von":"n.vel","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}"#);
    let spitze = |json: &str| {
        let mut p = uebersetze(json, SR).unwrap();
        p.note_an(57, 0.8);
        let mut aus = 0.0f32;
        for _ in 0..BLOCK {
            let y = p.sample_stereo();
            aus = aus.max(y.0.abs()).max(y.1.abs());
        }
        (aus, p.innere_spitze())
    };
    assert!(pruefe(&tauglich, SR).tauglich && !pruefe(&untauglich, SR).tauglich);
    let (aus, innen) = spitze(&tauglich);
    assert!(aus > 0.01 && innen > 0.01, "the eligible instrument must report its peak: out {aus}, inner {innen}");
    let (aus, innen) = spitze(&untauglich);
    assert!(aus > 0.01, "the instrument must sound: {aus}");
    assert_eq!(innen, 0.0, "a graph that never sleeps must not watch its slots");
}

// ---------------------------------------------------------------------------------------------------------------------------------
// `rchuelle` (LOWLINE RC envelope): voice-bound like `adsr`, admitted only when it provably runs to 0 and stays there
// ---------------------------------------------------------------------------------------------------------------------------------

/// saw times RC envelope (ASR, tau of the Decay knob's low end): the voice product
fn rc_stimme(tau: f32, modus: u8) -> String {
    instr(
        &format!(r#"{{"id":"s","art":"saege"}},{{"id":"env","art":"rchuelle","tau":{tau},"modus":{modus}}},{{"id":"vca","art":"mul"}}"#),
        &format!(r#"{VCA_K},{{"von":"vca.aus","nach":"o.x"}}"#),
    )
}

#[test]
fn rchuelle_stimme_ist_tauglich_und_die_haltezeit_ist_die_des_leeren_puffers() {
    let u = pruefe(&rc_stimme(0.01232, 0), SR);
    assert!(u.tauglich, "{}", u.grund);
    assert_eq!(u.grenze, 1);
    // the decay mode (filter envelope) is admitted too
    assert!(pruefe(&rc_stimme(1.41232, 1), SR).tauglich);
}

/// The hold setting never decays: a drone is not admitted (like an `mseg` that can rise from silence)
#[test]
fn rchuelle_mit_halten_ist_untauglich() {
    let u = pruefe(&rc_stimme(baukasten_dsp::rchuelle::RC_HALTEN, 0), SR);
    assert!(!u.tauglich);
    assert!(u.grund.contains("rchuelle") && u.grund.contains("hold"), "{}", u.grund);
    // one step below the hold value is a normal (very long) release
    assert!(pruefe(&rc_stimme(baukasten_dsp::rchuelle::RC_HALTEN / 2.0, 0), SR).tauglich);
}

/// A gate that does not come from the voice alone keeps the envelope running without a note: refused like for `adsr`
#[test]
fn rchuelle_mit_lfo_am_gate_ist_untauglich() {
    let g = instr(r#"{"id":"s","art":"saege"},{"id":"m","art":"lfo"},{"id":"env","art":"rchuelle"},{"id":"vca","art":"mul"}"#,
        r#"{"von":"m.aus","nach":"env.gate"},{"von":"s.aus","nach":"vca.a"},{"von":"env.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}"#);
    let u = pruefe(&g, SR);
    assert!(!u.tauglich && u.grund.contains("gate or trigger does not come from the voice"), "{}", u.grund);
}

/// Sleeping instrument against the twin that computes every block: the envelope rests at exactly 0, so the first block after the wake is
/// bit-identical. Also with the decay mode and a held gate (the envelope falls to 0 behind a held note, the legato state stays high).
#[test]
fn rchuelle_schlaefer_gleicht_dem_zwilling_bit_fuer_bit() {
    for (tau, modus) in [(0.01232f32, 0u8), (1.41232, 0), (0.3, 1)] {
        let g = rc_stimme(tau, modus);
        let u = pruefe(&g, SR);
        assert!(u.tauglich, "{}", u.grund);
        // the second note comes legato over the first (no note-off between) in one run, a gap in the other
        let noten = [(0, 45, 0.8), (s(0.5), 45, 0.0), (s(30.0), 48, 0.9), (s(30.5), 48, 0.0)];
        let l = instrument_zwilling(uebersetze(&g, SR).unwrap(), uebersetze(&g, SR).unwrap(), u.grenze, s(33.0), &noten);
        let schlaf = l.erster_schlaf.expect("never slept");
        println!("RCHUELLE\ttau {tau}\tmodus {modus}\tlast sound {:.2} s\tfirst sleep {:.2} s\tskipped {}\tdistance {:e}",
            l.letzter_ton as f32 / SR, schlaf as f32 / SR, l.schlafbloecke, l.abstand);
        assert!(schlaf < s(30.0), "tau {tau} modus {modus}: slept at {schlaf}");
        // the hold: the envelope must be at rest (1e-6 snap) before the device may sleep; it never sleeps while the output rings
        assert!(schlaf >= l.letzter_ton, "slept at {schlaf} while the voice rang until {}", l.letzter_ton);
        assert!(l.spitze_danach > 0.1, "the second note must sound: {}", l.spitze_danach);
        assert_eq!(l.abstand, 0.0, "tau {tau} modus {modus}: the woken voice differs from the twin");
    }
}

/// The inner peak shows the voice (output, envelope, `legato`) while it rings and is exactly 0 after the release has run out
#[test]
fn rchuelle_innere_spitze_faellt_nach_der_huelle_auf_null() {
    let mut p = uebersetze(&rc_stimme(0.01232, 0), SR).unwrap();
    p.note_an(45, 0.8);
    for k in 0..s(0.2) / BLOCK {
        let (_, _, innen, _) = rechne(&mut p, &mut stille, k * BLOCK);
        assert!(innen > 0.4, "block {k}: {innen}");
    }
    p.note_aus(45);
    let mut letzt = 1.0f32;
    for k in 0..s(1.0) / BLOCK { letzt = rechne(&mut p, &mut stille, k * BLOCK).2; }
    assert_eq!(letzt, 0.0);
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Census of the instrument graphs (kanban t_39cc74af, item 3): which shipped instrument may sleep, and the kind that keeps the rest up
// ---------------------------------------------------------------------------------------------------------------------------------

/// Every shipped instrument graph (a `note` node, no host input) by path under `demos/`, sorted
fn instrumente() -> Vec<(String, String)> {
    let alle: std::collections::BTreeSet<String> = nicht_instrumente().into_iter().map(|(n, _)| n).collect();
    fn sammle(dir: &std::path::Path, basis: &std::path::Path, v: &mut Vec<(String, String)>) {
        let mut pfade: Vec<_> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).collect();
        pfade.sort();
        for p in pfade {
            if p.is_dir() { sammle(&p, basis, v); continue; }
            if p.extension().and_then(|e| e.to_str()) != Some("json") { continue; }
            let json = std::fs::read_to_string(&p).unwrap();
            let Ok(j) = serde_json::from_str::<serde_json::Value>(&json) else { continue };
            let Some(knoten) = j["knoten"].as_array() else { continue };
            let hat = |art: &str| knoten.iter().any(|k| k["art"] == art);
            if hat("note") && !hat("eingang") { v.push((p.strip_prefix(basis).unwrap().to_string_lossy().to_string(), json)); }
        }
    }
    let basis = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("demos");
    let mut v = vec![];
    sammle(&basis, &basis, &mut v);
    assert!(v.iter().all(|(n, _)| !alle.contains(n)));
    v
}

/// Pinned verdicts of every instrument graph in `tests/daten/ruhe-urteile-instrument.tsv` (name, eligible, bound, longest, reason), so
/// a change of the table shows as the graphs it frees. `RUHE_URTEILE_SCHREIBEN=1` rewrites it; the counts print as CENSUS lines.
#[test]
fn zensus_der_instrumentgraphen() {
    let zeilen: Vec<String> = instrumente().iter().map(|(name, json)| {
        let u = pruefe(json, SR);
        format!("{name}\t{}\t{}\t{}\t{}", u.tauglich, u.grenze, u.laengster, u.grund)
    }).collect();
    let tauglich = zeilen.iter().filter(|z| z.split('\t').nth(1) == Some("true")).count();
    let mut gruende: std::collections::BTreeMap<String, usize> = Default::default();
    for z in &zeilen {
        let f: Vec<&str> = z.split('\t').collect();
        if f[1] == "false" { *gruende.entry(f[4].split(" (node").next().unwrap_or(f[4]).to_string()).or_default() += 1; }
    }
    println!("CENSUS\t{} instrument graphs\t{tauglich} eligible\t{} not", zeilen.len(), zeilen.len() - tauglich);
    for (g, n) in &gruende { println!("CENSUS\t{n}\t{g}"); }
    let pfad = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/daten/ruhe-urteile-instrument.tsv");
    let ist = zeilen.join("\n") + "\n";
    if std::env::var("RUHE_URTEILE_SCHREIBEN").as_deref() == Ok("1") { std::fs::write(&pfad, &ist).unwrap(); }
    let soll = std::fs::read_to_string(&pfad).expect("pinned instrument verdicts missing");
    let alt: Vec<&str> = soll.lines().collect();
    let neu: Vec<&str> = ist.lines().collect();
    let anders: Vec<String> = alt.iter().zip(&neu).filter(|(a, b)| a != b).map(|(a, b)| format!("was: {a}\n now: {b}")).collect();
    assert!(zeilen.len() > 100, "only {} instrument graphs found", zeilen.len());
    assert!(anders.is_empty() && alt.len() == neu.len(), "verdicts changed ({} against {} lines):\n{}", alt.len(), neu.len(), anders.join("\n"));
}

/// The graphs this task freed: eligible instruments with a `hall` or a `wavetable`, each against a twin that ran through the silence.
/// A note, a pause of 16 s after the hold (the longest bell and reverb tails of the shipped graphs are long gone), the next note, two seconds after it.
///
/// Wavetable only: the sleeper plays bit for bit what the twin plays (integer phases moved on by the slept samples; a trig from the
/// voice rebuilds what a sleep left stale).
/// With a reverb: the dry path, the early reflections, the smoothers and the frame grid are the twin's, the diffuse tail is another
/// realisation of the same noise (the random phase of every bin is drawn per frame and a sleep draws none, hall_dsp `nach_schlaf`):
/// not bit for bit, but the same energy. The distance is printed, the energy of the whole stretch after the wake is held within 10 %.
#[test]
fn frisch_freigegebene_graphen_schlafen_und_klingen_nach_dem_wecken_wie_der_zwilling() {
    let wurzel = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("phoenix");
    let mut n = 0;
    for (name, json) in instrumente() {
        let u = pruefe(&json, SR);
        let j: serde_json::Value = serde_json::from_str(&json).unwrap();
        let hat = |art: &str| j["knoten"].as_array().unwrap().iter().any(|k| k["art"] == art);
        if !u.tauglich || !(hat("hall") || hat("wavetable")) { continue; }
        n += 1;
        let lade = || uebersetze_mit_wurzel(&json, SR, Some(&wurzel)).unwrap_or_else(|e| panic!("{name}: {e}"));
        let halte = halte_samples(u.grenze, SR) as usize;
        let wieder = s(4.0) + halte + s(16.0);
        // 3 s of note: the slow pads need that long to open
        let noten = [(0, 48, 0.8), (s(3.0), 48, 0.0), (wieder, 55, 0.8), (wieder + s(3.0), 55, 0.0)];
        let l = instrument_zwilling(lade(), lade(), u.grenze, wieder + s(2.0), &noten);
        let andere_phasen = ["saege", "puls", "dreieck", "sinus", "filter", "ladder", "svf", "formant", "kamm", "allpass"].iter().any(|a| hat(a));
        let (e_s, e_z) = l.energie_nach_wecken;
        let verhaeltnis = e_s / e_z.max(1e-30);
        println!("ZWILLING\t{name}\t{}\thold {:.1} s\tfirst sleep {:?}\tdistance after wake {:e}\tnext note peak {:.3}\tfirst difference {:?}\tenergy sleeper/twin {:.4}",
            if hat("hall") { "hall" } else if andere_phasen { "wavetable+phases" } else { "wavetable" }, halte as f32 / SR, l.erster_schlaf.map(|t| t as f32 / SR), l.abstand_nach_wecken, l.spitze_danach, l.erster_unterschied, verhaeltnis);
        // a graph that stays silent under this probe (pad-drone) says nothing about the wake
        if l.spitze_danach < 1e-4 && l.erster_schlaf.is_none() { println!("ZWILLING-STUMM\t{name}"); continue; }
        assert!(l.erster_schlaf.is_some_and(|t| t < wieder), "{name}: never slept before the next note");
        assert!(l.spitze_danach > 1e-2, "{name}: the next note is silent");
        // free phases of the other tone sources (saw, pulse, triangle, sine) or a stateful filter behind the wavetable start from another phase in the sleeper: the known class of
        // the insert sleep (bass-analog above), energy held within 10 %
        if hat("hall") || andere_phasen {
            // a hall tail is the same noise process (15 % over one short note); free phases through a resonant filter move the energy of one short note
            // more (bass-rolling 0.77, bass-analog 0.44 in the existing class)
            let (lo, hi) = if hat("hall") && !andere_phasen { (0.85, 1.15) } else { (0.4, 1.6) };
            assert!((lo..hi).contains(&verhaeltnis), "{name}: energy sleeper/twin {verhaeltnis}");
        } else {
            assert_eq!(l.abstand_nach_wecken, 0.0, "{name}: the wavetable sleeper differs from the twin");
        }
    }
    assert!(n > 30, "only {n} freed graphs found");
}

/// The wavetable alone (a trig from the voice, times an envelope): the sleeper is the twin bit for bit, with one or four detuned copies
/// and with the start phases at 0. Everything a sleep leaves stale (phases, the position smoother, the stack and warp latches) is
/// rebuilt by the trig; the random stream of the start phases moves on only at a trig.
#[test]
fn wavetable_allein_schlaeft_gleich_dem_zwilling() {
    for extra in ["", r#","kopien":4,"verstimmung":12"#, r#","kopien":7,"verstimmung":30,"breite":1,"zufall":0"#, r#","kopien":3,"pos":0.5,"glatt":200"#] {
        let g = instr(&format!(r#"{{"id":"w","art":"wavetable","tabelle":4{extra}}},{{"id":"env","art":"adsr","a":0.001,"d":0.1,"s":0.5,"r":0.2}},{{"id":"vca","art":"mul"}}"#),
            r#"{"von":"n.hz","nach":"w.hz"},{"von":"n.trig","nach":"w.trig"},{"von":"n.gate","nach":"env.gate"},{"von":"n.trig","nach":"env.trig"},{"von":"w.aus","nach":"vca.a"},{"von":"env.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}"#);
        let u = pruefe(&g, SR);
        assert!(u.tauglich, "{extra}: {}", u.grund);
        let wieder = s(1.0) + halte_samples(u.grenze, SR) as usize + s(2.0);
        let noten = [(0, 48, 0.8), (s(0.5), 48, 0.0), (wieder, 55, 0.8), (wieder + s(0.5), 55, 0.0)];
        let l = instrument_zwilling(uebersetze(&g, SR).unwrap(), uebersetze(&g, SR).unwrap(), u.grenze, wieder + s(1.0), &noten);
        println!("WAVETABLE\t{extra}\tfirst sleep {:?}\tdistance {:e}\tnext note peak {:.3}", l.erster_schlaf.map(|t| t as f32 / SR), l.abstand, l.spitze_danach);
        assert!(l.erster_schlaf.is_some_and(|t| t < wieder), "{extra}: never slept");
        assert!(l.spitze_danach > 0.05, "{extra}: the next note is silent");
        assert_eq!(l.abstand, 0.0, "{extra}: the woken wavetable differs from the twin");
    }
}

/// The wavetable is admitted with any trig and with phase modulation: the wake moves its phases on and decays the peak follower of
/// the modulation step
#[test]
fn wavetable_mit_und_ohne_stimmen_trig_ist_tauglich() {
    let mit = |kanten: &str| pruefe(&instr(r#"{"id":"w","art":"wavetable"},{"id":"env","art":"adsr"},{"id":"vca","art":"mul"},{"id":"l","art":"lfo"}"#,
        &format!(r#"{{"von":"n.hz","nach":"w.hz"}},{{"von":"n.gate","nach":"env.gate"}},{{"von":"n.trig","nach":"env.trig"}},{{"von":"w.aus","nach":"vca.a"}},{{"von":"env.aus","nach":"vca.b"}},{{"von":"vca.aus","nach":"o.x"}}{kanten}"#)), SR);
    for kanten in ["", r#",{"von":"n.trig","nach":"w.trig"}"#, r#",{"von":"n.gate","nach":"w.trig"}"#, r#",{"von":"l.aus","nach":"w.pm"}"#] {
        let u = mit(kanten);
        assert!(u.tauglich, "{kanten}: {}", u.grund);
    }
}

/// What the wake cannot move on keeps the instrument awake, each with its own reason
#[test]
fn was_sich_nicht_nachholen_laesst_haelt_wach() {
    let stimme = r#"{"von":"n.gate","nach":"env.gate"},{"von":"n.trig","nach":"env.trig"},{"von":"env.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}"#;
    let urteil = |knoten: &str, kanten: &str| pruefe(&instr(&format!(r#"{knoten},{{"id":"env","art":"adsr"}},{{"id":"vca","art":"mul"}}"#),
        &format!("{kanten},{stimme}")), SR);
    // an LFO whose rate another LFO moves
    let u = urteil(r#"{"id":"a","art":"lfo"},{"id":"b","art":"lfo"},{"id":"s","art":"saege"}"#,
        r#"{"von":"a.aus","nach":"b.rate"},{"von":"b.aus","nach":"s.hz"},{"von":"s.aus","nach":"vca.a"}"#);
    assert!(!u.tauglich && u.grund.contains("its rate moves"), "{u:?}");
    // a glide over a chain behind an LFO; straight from the LFO it is fine
    let kette = |x: &str| urteil(r#"{"id":"a","art":"lfo"},{"id":"m","art":"mul","b":200.0},{"id":"g","art":"glatt","zeit":0.3},{"id":"s","art":"saege"}"#,
        &format!(r#"{{"von":"a.aus","nach":"m.a"}},{{"von":"{x}","nach":"g.x"}},{{"von":"g.aus","nach":"s.hz"}},{{"von":"s.aus","nach":"vca.a"}}"#));
    assert!(kette("a.aus").tauglich);
    let u = kette("m.aus");
    assert!(!u.tauglich && u.grund.contains("chain behind an LFO"), "{u:?}");
    // sample and hold of an LFO on its own clock; on the voice trigger it takes a new value with the note
    let halten = |extra: &str| urteil(r#"{"id":"a","art":"lfo"},{"id":"h","art":"sh","rate":0.5},{"id":"s","art":"saege"}"#,
        &format!(r#"{{"von":"a.aus","nach":"h.x"}},{{"von":"h.aus","nach":"s.hz"}},{{"von":"s.aus","nach":"vca.a"}}{extra}"#));
    assert!(halten(r#",{"von":"n.trig","nach":"h.trig"}"#).tauglich);
    let u = halten("");
    assert!(!u.tauglich && u.grund.contains("on its own clock"), "{u:?}");
    // an oscillator that frequency-modulates another one which no note restarts
    let fm = |extra: &str| urteil(r#"{"id":"m","art":"sinus","hz":110},{"id":"s","art":"sinus"}"#,
        &format!(r#"{{"von":"m.aus","nach":"s.hz"}},{{"von":"s.aus","nach":"vca.a"}}{extra}"#));
    assert!(fm(r#",{"von":"n.trig","nach":"s.sync"}"#).tauglich);
    let u = fm("");
    assert!(!u.tauglich && u.grund.contains("phase lock"), "{u:?}");
}

/// The reverb behind a deterministic voice (fm with a sync): a note, a long pause, the next note, with the mix knob turned while the
/// device sleeps. Until the diffuse tail starts (pre-delay plus half the early span, 1920 samples at the defaults) the sleeper is the
/// twin bit for bit: dry path, early reflections and the mix smoother (the twin glides to the new mix in 20 ms, the woken reverb takes
/// it at once). The tail is another realisation of the same noise (energy within 10 %).
#[test]
fn hall_schlaeft_gleich_dem_zwilling_bis_der_schweif_einsetzt() {
    let g = instr(r#"{"id":"f","art":"fm","algo":0,"o1_r":0.05,"o2_r":0.5,"o2_pegel":0.8,"o3_pegel":0,"o4_pegel":0},{"id":"km","art":"regler","nr":1,"min":0,"max":0.6},{"id":"h","art":"hall","decay":1.5}"#,
        r#"{"von":"n.hz","nach":"f.hz"},{"von":"n.gate","nach":"f.gate"},{"von":"n.trig","nach":"f.trig"},{"von":"n.vel","nach":"f.vel"},{"von":"f.aus","nach":"h.x"},{"von":"km.aus","nach":"h.mix"},{"von":"h.l","nach":"o.l"},{"von":"h.r","nach":"o.r"}"#);
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    assert_eq!(u.laengster, "hall (h)");
    let wieder = s(14.0);
    let noten = [(0, 57, 0.8), (s(0.5), 57, 0.0), (wieder, 60, 0.9), (wieder + s(0.5), 60, 0.0)];
    let knoepfe = [(0, 1, 0.2), (s(10.0), 1, 1.0)];
    let l = instrument_zwilling_mit(uebersetze(&g, SR).unwrap(), uebersetze(&g, SR).unwrap(), u.grenze, wieder + s(3.0), &noten, &knoepfe);
    let (e_s, e_z) = l.energie_nach_wecken;
    println!("HALL\tfirst sleep {:?}\tfirst difference {:?}\tdistance {:e}\tnext note peak {:.3}\tenergy sleeper/twin {:.4}",
        l.erster_schlaf.map(|t| t as f32 / SR), l.erster_unterschied, l.abstand_nach_wecken, l.spitze_danach, e_s / e_z);
    assert!(l.erster_schlaf.is_some_and(|t| t < s(10.0)), "never slept before the knob turned: {:?}", l.erster_schlaf);
    assert!(l.spitze_danach > 0.01);
    assert!(l.erster_unterschied.is_none_or(|t| t > 1920), "the sleeper differs from the twin before the tail: {:?}", l.erster_unterschied);
    assert!((0.9..1.1).contains(&(e_s / e_z)), "energy sleeper/twin {}", e_s / e_z);
}

/// A reverb tail that still rings keeps the device awake although the dry output is silent (mix 0 closes the output on the dry
/// signal alone; here the knob is 0.6 and the voice has gone): the inner peak shows the tail until it falls below the threshold.
#[test]
fn hall_schweif_haelt_wach_bis_er_unter_der_schwelle_ist() {
    let g = instr(r#"{"id":"f","art":"fm","algo":0,"o1_r":0.05,"o2_r":0.5,"o2_pegel":0.8,"o3_pegel":0,"o4_pegel":0},{"id":"h","art":"hall","decay":6,"mix":0.6}"#,
        r#"{"von":"n.hz","nach":"f.hz"},{"von":"n.gate","nach":"f.gate"},{"von":"n.trig","nach":"f.trig"},{"von":"n.vel","nach":"f.vel"},{"von":"f.aus","nach":"h.x"},{"von":"h.l","nach":"o.l"},{"von":"h.r","nach":"o.r"}"#);
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    let noten = [(0, 57, 0.8), (s(0.5), 57, 0.0)];
    let l = instrument_zwilling(uebersetze(&g, SR).unwrap(), uebersetze(&g, SR).unwrap(), u.grenze, s(40.0), &noten);
    let schlaf = l.erster_schlaf.expect("never slept");
    println!("HALL-SCHWEIF\tlast sound {:.2} s\tfirst sleep {:.2} s", l.letzter_ton as f32 / SR, schlaf as f32 / SR);
    // the tail is audible for seconds (decay 6 s to -60 dB from the note-off), the sleep begins after the last sound plus the hold
    assert!(l.letzter_ton > s(4.0), "the tail ended at {}", l.letzter_ton);
    assert!(schlaf >= l.letzter_ton + halte_samples(u.grenze, SR) as usize - BLOCK, "slept at {schlaf}, last sound {}", l.letzter_ton);
    // the twin's tail is still a few 1e-8 when the sleeper stops (the threshold is -120 dB), so not exactly zero
    assert!(l.abstand < 1e-6, "distance {}", l.abstand);
}

// ---------------------------------------------------------------------------------------------------------------------------------
// `funktion` as the pitch envelope of an instrument (LOWLINE `th_pe`): voice-gated when it provably rests at exactly 0, and the
// shipped LOWLINE voice sleeps in the silence like its twin
// ---------------------------------------------------------------------------------------------------------------------------------

/// saw whose pitch is moved by a `funktion` that every note trigger starts, times an envelope: the voice product. `extra` goes into the
/// `funktion` node's values, `kante` is an extra edge.
fn pitch_stimme(extra: &str, kante: &str) -> String {
    instr(
        &format!(r#"{{"id":"s","art":"saege"}},{{"id":"pe","art":"funktion","steigen":0.001,"fallen":0.3,"form":-1.0{extra}}},
                   {{"id":"st","art":"mul","b":12.0}},
                   {{"id":"hz","art":"transponiere"}},{{"id":"env","art":"adsr","a":0.001,"d":0.1,"s":0.5,"r":0.2}},{{"id":"vca","art":"mul"}}"#),
        &format!(r#"{{"von":"n.trig","nach":"pe.trig"}},{{"von":"pe.aus","nach":"st.a"}},{{"von":"n.hz","nach":"hz.hz"}},{{"von":"st.aus","nach":"hz.st"}},
                   {{"von":"hz.aus","nach":"s.hz"}},{{"von":"n.gate","nach":"env.gate"}},{{"von":"n.trig","nach":"env.trig"}},
                   {{"von":"s.aus","nach":"vca.a"}},{{"von":"env.aus","nach":"vca.b"}},{{"von":"vca.aus","nach":"o.x"}}{kante}"#),
    )
}

/// A one-shot `funktion` started by the voice's trigger falls to exactly 0 and stays there: admitted like `adsr`, and the device does not
/// sleep before it has arrived (its outputs are watched)
#[test]
fn funktion_als_tonhoehenhuelle_ist_tauglich() {
    let u = pruefe(&pitch_stimme("", ""), SR);
    assert!(u.tauglich, "{}", u.grund);
}

/// Every setting that keeps the generator running without a note is refused: a cycle, a hold, a followed `x` (fixed or wired)
#[test]
fn funktion_die_von_allein_laeuft_ist_untauglich() {
    for (extra, kante, wort) in [
        (r#","zyklus":1.0"#, "", "zyklus"),
        (r#","halt":1.0"#, "", "halt"),
        (r#","x":0.5"#, "", "x"),
        ("", r#",{"von":"n.hz","nach":"pe.x"}"#, "x"),
        ("", r#",{"von":"n.gate","nach":"pe.zyklus"}"#, "zyklus"),
    ] {
        let u = pruefe(&pitch_stimme(extra, kante), SR);
        assert!(!u.tauglich, "{extra} {kante}: admitted");
        assert!(u.grund.contains("funktion") && u.grund.contains(wort), "{extra} {kante}: {}", u.grund);
    }
}

/// A trigger that does not come from the voice alone keeps the generator running: refused like for `adsr`
#[test]
fn funktion_mit_fremdem_trigger_ist_untauglich() {
    let g = instr(r#"{"id":"s","art":"saege"},{"id":"m","art":"lfo"},{"id":"pe","art":"funktion"},{"id":"vca","art":"mul"}"#,
        r#"{"von":"m.aus","nach":"pe.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"pe.aus","nach":"vca.b"},{"von":"vca.aus","nach":"o.x"}"#);
    let u = pruefe(&g, SR);
    assert!(!u.tauglich && u.grund.contains("gate or trigger does not come from the voice"), "{}", u.grund);
}

/// Sleeping instrument against the twin: the pitch envelope has fallen to 0 while the device is still awake (the hold is at least 2 s
/// after the watched outputs are below the threshold), so the first block after the wake equals the twin's
#[test]
fn funktion_schlaefer_gleicht_dem_zwilling() {
    let g = pitch_stimme("", "");
    let u = pruefe(&g, SR);
    assert!(u.tauglich, "{}", u.grund);
    let noten = [(0, 45, 0.8), (s(0.5), 45, 0.0), (s(30.0), 48, 0.9), (s(30.5), 48, 0.0)];
    let l = instrument_zwilling(uebersetze(&g, SR).unwrap(), uebersetze(&g, SR).unwrap(), u.grenze, s(33.0), &noten);
    let schlaf = l.erster_schlaf.expect("never slept");
    println!(
        "FUNKTION\tlast sound {:.2} s\tfirst sleep {:.2} s\tskipped {}\tdistance {:e}",
        l.letzter_ton as f32 / SR, schlaf as f32 / SR, l.schlafbloecke, l.abstand
    );
    assert!(schlaf < s(30.0), "slept at {schlaf}");
    assert!(schlaf >= l.letzter_ton, "slept at {schlaf} while the voice rang until {}", l.letzter_ton);
    assert!(l.spitze_danach > 0.1, "the second note must sound: {}", l.spitze_danach);
    assert_eq!(l.abstand, 0.0, "the woken voice differs from the twin");
}

fn lowline_text() -> String {
    std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/demos/lowline-stimme.json")).expect("demos/lowline-stimme.json")
}

/// The shipped voice may sleep in the idle: every block of it has a silence class, the pitch envelope is admitted, and the free sources
/// (oscillators, noise, LFOs, detune) are heard only through the voice product
#[test]
fn lowline_stimme_ist_tauglich() {
    let u = pruefe(&lowline_text(), SR);
    assert!(u.tauglich, "{}", u.grund);
}

/// The shipped voice against its twin through a long silence: it falls asleep after the release and the hold, and the notes after
/// the wake have the twin's level (a slide, a pitch envelope and the filter state are the parts a sleep could leave stale)
#[test]
fn lowline_stimme_schlaefer_gleicht_dem_zwilling() {
    let t = lowline_text();
    let u = pruefe(&t, SR);
    assert!(u.tauglich, "{}", u.grund);
    let noten = [(0, 33, 0.8), (s(0.3), 33, 0.0), (s(30.0), 36, 0.9), (s(30.2), 36, 0.0), (s(30.25), 40, 0.8), (s(30.6), 40, 0.0)];
    let l = instrument_zwilling(uebersetze(&t, SR).unwrap(), uebersetze(&t, SR).unwrap(), u.grenze, s(34.0), &noten);
    let schlaf = l.erster_schlaf.expect("never slept");
    println!(
        "LOWLINE\tlast sound {:.2} s\tfirst sleep {:.2} s\tskipped {}\tdistance {:e}",
        l.letzter_ton as f32 / SR, schlaf as f32 / SR, l.schlafbloecke, l.abstand
    );
    assert!(schlaf < s(30.0), "slept at {schlaf}");
    assert!(schlaf >= l.letzter_ton, "slept at {schlaf} while the voice rang until {}", l.letzter_ton);
    assert!(l.spitze_danach > 0.01, "the notes after the wake must sound: {}", l.spitze_danach);
    // the drift and the noise are random sources (class `Zufall`): the woken voice has the same level and tone, not the same samples
    let (schlaefer, zwilling) = l.energie_nach_wecken;
    assert!(zwilling > 0.0 && (0.9..1.1).contains(&(schlaefer / zwilling)), "energy after the wake {schlaefer} against the twin's {zwilling}");
}

fn rawline_text() -> String {
    std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/demos/rawline-stimme.json")).expect("demos/rawline-stimme.json")
}

/// The shipped acid voice may sleep in the idle: the accent circuit and the envelope are voice-gated, the oscillator and the jitter are heard
/// only through the voice product
#[test]
fn rawline_stimme_ist_tauglich() {
    let u = pruefe(&rawline_text(), SR);
    assert!(u.tauglich, "{}", u.grund);
}

/// The shipped voice against its twin through a long silence: it falls asleep after the release, and the notes after the wake have the twin's
/// level (the sweep capacitor, the slide and the filter state are the parts a sleep could leave stale)
#[test]
fn rawline_stimme_schlaefer_gleicht_dem_zwilling() {
    let t = rawline_text();
    let u = pruefe(&t, SR);
    assert!(u.tauglich, "{}", u.grund);
    let noten = [(0, 33, 0.8), (s(0.3), 33, 0.0), (s(30.0), 36, 0.9), (s(30.2), 36, 0.0), (s(30.25), 40, 0.8), (s(30.6), 40, 0.0)];
    let l = instrument_zwilling(uebersetze(&t, SR).unwrap(), uebersetze(&t, SR).unwrap(), u.grenze, s(34.0), &noten);
    let schlaf = l.erster_schlaf.expect("never slept");
    println!(
        "RAWLINE\tlast sound {:.2} s\tfirst sleep {:.2} s\tskipped {}\tdistance {:e}",
        l.letzter_ton as f32 / SR, schlaf as f32 / SR, l.schlafbloecke, l.abstand
    );
    assert!(schlaf < s(30.0), "slept at {schlaf}");
    assert!(schlaf >= l.letzter_ton, "slept at {schlaf} while the voice rang until {}", l.letzter_ton);
    assert!(l.spitze_danach > 0.01, "the notes after the wake must sound: {}", l.spitze_danach);
    // the drift is a random source (class `Zufall`): the woken voice has the same level and tone, not the same samples
    let (schlaefer, zwilling) = l.energie_nach_wecken;
    assert!(zwilling > 0.0 && (0.9..1.1).contains(&(schlaefer / zwilling)), "energy after the wake {schlaefer} against the twin's {zwilling}");
}

// ---------------------------------------------------------------------------------------------------------------------------------
// RAWLINE blocks (scaffold): the sleep classes are decided before any body exists, so a voice built from them can sleep when idle
// ---------------------------------------------------------------------------------------------------------------------------------

/// `akzentkreis` is a voice-gated generator (`STIMMGEBUNDEN`) and copies `adsr`: same ports, same row of the table (an envelope that is not
/// caught up, zero while gate and trigger are zero and the output has snapped to 0). `schwarm` has no gate and its saws run on after the release, so
/// it is NOT voice-gated: it copies `saege` (a tone source, `TON`, same row of the table), and the voice sleeps through the VCA product.
#[test]
fn rawline_klassen_akzentkreis_wie_adsr_schwarm_wie_saege() {
    use baukasten_dsp::ruhe::{STIMMGEBUNDEN, TON};
    let ports = |a: &str| STIMMGEBUNDEN.iter().find(|(n, _)| *n == a).map(|(_, p)| *p);
    assert_eq!(ports("akzentkreis"), ports("adsr"), "akzentkreis copies the gate/trig rule of adsr");
    assert_eq!(ports("akzentkreis"), Some(&["gate", "trig"][..]));
    assert_eq!(ports("schwarm"), None, "schwarm is not voice-gated");
    assert!(TON.contains(&"schwarm") && TON.contains(&"saege"), "schwarm is a tone source like saege");
    assert_eq!(tabelle("akzentkreis"), tabelle("adsr"), "akzentkreis copies the row of adsr");
    assert_eq!(tabelle("schwarm"), tabelle("saege"), "schwarm copies the row of saege");
    for a in ["akzentkreis", "schwarm"] {
        assert_eq!(ueberschrieben(a), Some(Ueber::Entfaellt), "{a} has no audio memory");
    }
}

/// `dreiband` and `dichte` are stereo sum points. Each copies the kind `komp` (class `Audio` on its audio ports `x`, `l`, `r`; row of the table
/// `Kein` / `Springt` / `Entfaellt`), and the verdicts of the same graphs agree with the verdicts for `komp`.
#[test]
fn rawline_summenpunkte_kopieren_komp() {
    for a in ["dreiband", "dichte"] {
        assert_eq!(tabelle(a), tabelle("komp"), "{a} copies the row of komp");
        assert_eq!(tabelle(a), Some((Speicher::Kein, Zeit::Springt)));
        assert_eq!(ueberschrieben(a), ueberschrieben("komp"));
    }
    // effect mode: clean stereo pass, a source that runs on its own into `x` or `l` reaches the output (as for komp)
    let verdikt = |art: &str, fremd: &str| {
        let kn = format!(r#"{EIN_AUS},{{"id":"m","art":"lfo"}},{{"id":"x","art":"{art}"}}"#);
        let weg = match fremd {
            "" => r#"{"von":"e.l","nach":"x.l"},{"von":"e.r","nach":"x.r"}"#.to_string(),
            p => format!(r#"{{"von":"m.aus","nach":"x.{p}"}}"#),
        };
        let u = pruefe(&graph(&kn, &format!(r#"{weg},{{"von":"x.l","nach":"o.l"}},{{"von":"x.r","nach":"o.r"}}"#)), SR);
        (u.tauglich, u.grenze)
    };
    for fremd in ["", "x", "l", "r"] {
        let komp = verdikt("komp", fremd);
        assert_eq!(komp.0, fremd.is_empty(), "komp, source into {fremd:?}");
        for a in ["dreiband", "dichte"] {
            assert_eq!(verdikt(a, fremd), komp, "{a}, source into {fremd:?}: the verdict of komp");
        }
    }
}

/// A complete idle voice made of the four blocks may sleep while no note is held: the unison is a tone source that dies in the product with the
/// accent envelope, the sum points sit behind it. A gate that does not come from the voice alone keeps the accent circuit awake, as for `adsr`;
/// the unison straight into a sum point (no product with the voice) is refused, as for `saege`.
#[test]
fn rawline_stimme_darf_schlafen_und_fremdes_tor_nicht() {
    let knoten = format!(
        r#"{{"id":"sw","art":"schwarm","stimmen":3}},{{"id":"ak","art":"akzentkreis"}},{{"id":"m1","art":"mul"}},{{"id":"m2","art":"mul"}},
        {{"id":"db","art":"dreiband"}},{{"id":"dc","art":"dichte","menge":0.5}},{{"id":"lf","art":"lfo"}}"#
    );
    let kanten = |gate: &str, links: &str| format!(
        r#"{{"von":"n.hz","nach":"sw.hz"}},{{"von":"n.trig","nach":"sw.trig"}},{{"von":"{gate}","nach":"ak.gate"}},{{"von":"n.trig","nach":"ak.trig"}},
        {{"von":"sw.l","nach":"m1.a"}},{{"von":"ak.meg","nach":"m1.b"}},{{"von":"sw.r","nach":"m2.a"}},{{"von":"ak.meg","nach":"m2.b"}},
        {{"von":"{links}","nach":"db.l"}},{{"von":"m2.aus","nach":"db.r"}},{{"von":"db.l","nach":"dc.l"}},{{"von":"db.r","nach":"dc.r"}},
        {{"von":"dc.l","nach":"o.l"}},{{"von":"dc.r","nach":"o.r"}}"#
    );
    let gut = pruefe(&instr(&knoten, &kanten("n.gate", "m1.aus")), SR);
    assert!(gut.tauglich, "{}", gut.grund);
    let fremdes_tor = pruefe(&instr(&knoten, &kanten("lf.aus", "m1.aus")), SR);
    assert!(!fremdes_tor.tauglich && fremdes_tor.grund.contains("akzentkreis") && fremdes_tor.grund.contains("gate or trigger does not come from the voice"),
        "{}", fremdes_tor.grund);
    let ohne_vca = pruefe(&instr(&knoten, &kanten("n.gate", "sw.l")), SR);
    assert!(!ohne_vca.tauglich && ohne_vca.grund.contains("a source that runs on its own"), "{}", ohne_vca.grund);
}
