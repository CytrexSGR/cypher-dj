//! `delay` extension (RAWLINE Task 8): the inputs `daempf` (Hz, absent = the value), `tief` (low cut in the feedback path, Hz, 0 = off) and
//! `breite` (M/S width of the wet signal, 1 = the old image). Without the new inputs the block must render bit for bit as before.
use baukasten_dsp::uebersetze;
use baukasten_dsp::Programm;

const SR: f32 = 48_000.0;
/// 0.25 beat = 125 ms = 6000 samples at this tempo
const BPS: f64 = 2.0 / 48_000.0;

fn graph(knoten: &str, kanten: &str) -> String {
    format!(r#"{{"format":"baukasten/2","name":"t","stimmen":4,"knoten":[{knoten}],"kanten":[{kanten}]}}"#)
}

/// Four saw voices behind an envelope, the rest is appended by `knoten`/`kanten`
fn saegen(knoten: &str, kanten: &str) -> Programm {
    let k = format!(r#"{{"id":"n","art":"note"}},{{"id":"s","art":"saege"}},{{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.05}},
        {{"id":"vca","art":"mul"}},{{"id":"o","art":"ausgang"}}{knoten}"#);
    let e = format!(r#"{{"von":"n.hz","nach":"s.hz"}},{{"von":"n.gate","nach":"e.gate"}},{{"von":"n.trig","nach":"e.trig"}},{{"von":"s.aus","nach":"vca.a"}},
        {{"von":"e.aus","nach":"vca.b"}}{kanten}"#);
    let mut p = uebersetze(&graph(&k, &e), SR).unwrap_or_else(|e| panic!("{e}"));
    p.setze_takt(0.0, BPS);
    p
}

const MIT_DELAY: &str = r#",{"von":"vca.aus","nach":"d.x"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}"#;

fn akkord(p: &mut Programm) {
    for n in [45u8, 52, 57, 61] {
        p.note_an(n, 1.0);
    }
}

fn fnv(h: &mut u64, v: f32) {
    for b in v.to_bits().to_le_bytes() {
        *h = (*h ^ b as u64).wrapping_mul(0x100_0000_01b3);
    }
}

/// FNV-1a over the bits of 1 s of stereo output of the chord
fn hash(mut p: Programm) -> u64 {
    akkord(&mut p);
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for _ in 0..48_000 {
        let (l, r) = p.sample_stereo();
        fnv(&mut h, l);
        fnv(&mut h, r);
    }
    h
}

/// The old graphs (the old inputs only) render exactly as the same graphs with every new input given at its neutral value, as a node value and as
/// a wired constant: `zeit_beats` 0, `tief` 0, `breite` 1. Compared within one run (the fixed FNV hashes taken at the move commit depended on the
/// host's libm, so they were dropped). The `daempf` input absent = the value is covered by `daempf_input_equals_the_value`.
#[test]
fn old_graphs_with_delay_render_bit_identically() {
    let alt: [&str; 4] = [
        r#""zeit":123.4,"fb":0.4,"mix":0.6,"daempf":3000,"pingpong":1"#,
        r#""zeit":50,"fb":0.7,"mix":0.5"#,
        r#""takt":0.25,"fb":0.5,"mix":0.5,"pingpong":1"#,
        r#""zeit":200,"fb":0.6,"mix":0.4,"daempf":0"#,
    ];
    let fall = |d: &str, extra: &str, kanten: &str| saegen(&format!(r#",{{"id":"d","art":"delay",{d}}}{extra}"#), &format!("{MIT_DELAY}{kanten}"));
    let konst = r#",{"id":"c0","art":"konst","wert":0},{"id":"c1","art":"konst","wert":1}"#;
    let kante = r#",{"von":"c0.aus","nach":"d.tief"},{"von":"c1.aus","nach":"d.breite"}"#;
    for d in alt {
        let ohne = hash(fall(d, "", ""));
        assert_ne!(ohne, 0, "{d}");
        assert_eq!(hash(fall(&format!(r#"{d},"zeit_beats":0,"tief":0,"breite":1"#), "", "")), ohne, "node values: {d}");
        assert_eq!(hash(fall(d, konst, kante)), ohne, "wired constants: {d}");
    }
    let regler = |extra: &str| saegen(&format!(r#",{{"id":"d","art":"delay","fb":0.3,"mix":0.5,"glatt":30,"max":500{extra}}},
        {{"id":"k","art":"regler","nr":1,"min":50,"max":400}}"#),
                                      &format!(r#"{MIT_DELAY},{{"von":"k.aus","nach":"d.zeit"}}"#));
    assert_eq!(hash(regler(r#","zeit_beats":0,"tief":0,"breite":1"#)), hash(regler("")));
}

/// A 40 Hz burst of one period-multiple length through the echo; returns the RMS of the windows 1..=3 (echo 1, 2, 3), the dry burst fills window 0
fn echos_bei_40_hz(tief: &str) -> [f64; 3] {
    let k = format!(r#"{{"id":"n","art":"note"}},{{"id":"f","art":"konst","wert":40}},{{"id":"s","art":"sinus"}},
        {{"id":"e","art":"adsr","a":0.001,"d":0.1,"s":1,"r":0.001}},
        {{"id":"vca","art":"mul"}},{{"id":"d","art":"delay","zeit":100,"fb":0.6,"mix":1,"daempf":20000,"glatt":0{tief}}},{{"id":"o","art":"ausgang"}}"#);
    let e = r#"{"von":"f.aus","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},
        {"von":"e.aus","nach":"vca.b"},
        {"von":"vca.aus","nach":"d.x"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}"#;
    let mut p = uebersetze(&graph(&k, e).replace(r#""stimmen":4"#, r#""stimmen":1"#), SR).unwrap_or_else(|e| panic!("{e}"));
    p.note_an(45, 1.0);
    let fenster = 4800;
    let mut ef = [0.0f64; 3];
    for i in 0..4 * fenster {
        if i == fenster {
            p.alle_aus();
        }
        let (l, _) = p.sample_stereo();
        // the middle half of each window: the edges of the burst smear under a high-pass and say nothing about the tone
        let (w, o) = (i / fenster, i % fenster);
        if w >= 1 && (fenster / 4..3 * fenster / 4).contains(&o) {
            ef[w - 1] += (l as f64) * (l as f64);
        }
    }
    ef.map(|v| (v / (fenster / 2) as f64).sqrt())
}

#[test]
fn tief_loses_a_low_tone_in_the_feedback_path() {
    let aus = echos_bei_40_hz("");
    let an = echos_bei_40_hz(r#","tief":83"#);
    let db = |a: f64, b: f64| 20.0 * (a / b).log10();
    assert!(aus[0] > 0.01, "no echo at all: {aus:?}");
    // echo 1 is read before the feedback path has touched it
    assert!((db(an[0], aus[0])).abs() < 0.1, "echo 1 changed: {aus:?} {an:?}");
    for k in 1..3 {
        let je_wdh_aus = db(aus[k], aus[k - 1]);
        let je_wdh_an = db(an[k], an[k - 1]);
        assert!(je_wdh_aus - je_wdh_an >= 6.0, "repeat {}: {je_wdh_aus:.2} dB without, {je_wdh_an:.2} dB with tief ({aus:?} {an:?})", k + 1);
    }
}

fn zeig(p: &mut Programm, n: usize) -> Vec<(f32, f32)> {
    akkord(p);
    (0..n).map(|_| p.sample_stereo()).collect()
}

#[test]
fn daempf_input_equals_the_value() {
    let fest = saegen(r#",{"id":"d","art":"delay","zeit":123.4,"fb":0.5,"mix":0.6,"daempf":4300,"pingpong":1}"#, MIT_DELAY);
    let ein = saegen(r#",{"id":"d","art":"delay","zeit":123.4,"fb":0.5,"mix":0.6,"pingpong":1},{"id":"h","art":"konst","wert":4300}"#,
                     &format!(r#"{MIT_DELAY},{{"von":"h.aus","nach":"d.daempf"}}"#));
    let (mut a, mut b) = (fest, ein);
    let (a, b) = (zeig(&mut a, 48_000), zeig(&mut b, 48_000));
    for (i, (x, y)) in a.iter().zip(&b).enumerate() {
        assert_eq!((x.0.to_bits(), x.1.to_bits()), (y.0.to_bits(), y.1.to_bits()), "sample {i}");
    }
    // blind guard: another corner is audible
    let mut c = saegen(r#",{"id":"d","art":"delay","zeit":123.4,"fb":0.5,"mix":0.6,"daempf":900,"pingpong":1}"#, MIT_DELAY);
    let c = zeig(&mut c, 48_000);
    assert!(a.iter().zip(&c).any(|(x, y)| (x.0 - y.0).abs() > 1e-3), "daempf has no effect");
}

#[test]
fn daempf_input_zero_switches_the_low_pass_off() {
    let fest = saegen(r#",{"id":"d","art":"delay","zeit":80,"fb":0.5,"mix":0.6,"daempf":0}"#, MIT_DELAY);
    let ein = saegen(r#",{"id":"d","art":"delay","zeit":80,"fb":0.5,"mix":0.6},{"id":"h","art":"konst","wert":0}"#,
                     &format!(r#"{MIT_DELAY},{{"von":"h.aus","nach":"d.daempf"}}"#));
    let (mut a, mut b) = (fest, ein);
    assert_eq!(zeig(&mut a, 20_000), zeig(&mut b, 20_000));
}

#[test]
fn breite_zero_makes_the_wet_signal_mono_and_one_is_the_old_image() {
    let g = |extra: &str, kanten: &str| saegen(&format!(r#",{{"id":"d","art":"delay","zeit":90,"fb":0.5,"mix":0.7,"pingpong":1{extra}}},
        {{"id":"w","art":"konst","wert":0.5}}"#),
                                              &format!("{MIT_DELAY}{kanten}"));
    let (mut alt, mut eins, mut null, mut halb) = (g("", ""), g(r#","breite":1"#, ""), g(r#","breite":0"#, ""),
                                                  g("", r#",{"von":"w.aus","nach":"d.breite"}"#));
    let (alt, eins, null, halb) = (zeig(&mut alt, 48_000), zeig(&mut eins, 48_000), zeig(&mut null, 48_000), zeig(&mut halb, 48_000));
    assert_eq!(alt, eins, "breite 1 is not the old image");
    assert!(alt.iter().any(|(l, r)| (l - r).abs() > 1e-3), "blind: ping-pong at breite 1 is already mono");
    assert!(null.iter().all(|(l, r)| l.to_bits() == r.to_bits()), "breite 0: wet L != R (the dry sum is mono)");
    // the mid of the wet signal does not depend on breite, the side halves: (L - R) at 0.5 is half of (L - R) at 1, (L + R) is equal
    for (i, (h, a)) in halb.iter().zip(&alt).enumerate() {
        assert!(((h.0 + h.1) - (a.0 + a.1)).abs() < 1e-5, "mid at {i}");
        assert!(((h.0 - h.1) - 0.5 * (a.0 - a.1)).abs() < 1e-5, "side at {i}");
    }
}

/// First sample at which the wet part (output minus the dry sum of the same graph with mix 0) of the left channel exceeds 1e-3
fn erstes_echo(mit: Programm, ohne: Programm) -> usize {
    erstes_echo_bis(mit, ohne, 30_000)
}

fn erstes_echo_bis(mut mit: Programm, mut ohne: Programm, grenze: usize) -> usize {
    mit.note_an(57, 1.0);
    ohne.note_an(57, 1.0);
    for i in 0..grenze {
        if i == 600 {
            mit.alle_aus();
            ohne.alle_aus();
        }
        let (l, _) = mit.sample_stereo();
        let (d, _) = ohne.sample_stereo();
        if (l - d).abs() > 1e-3 {
            return i;
        }
    }
    panic!("no echo");
}

#[test]
fn pingpong_with_takt_keeps_its_times() {
    let g = |mix: f32, extra: &str| saegen(&format!(r#",{{"id":"d","art":"delay","takt":0.25,"fb":0.5,"mix":{mix},"pingpong":1{extra}}}"#), MIT_DELAY);
    let alt = erstes_echo(g(0.8, ""), g(0.0, ""));
    let neu = erstes_echo(g(0.8, r#","tief":83,"breite":0.5"#), g(0.0, r#","tief":83,"breite":0.5"#));
    // the echo comes 6000 samples after the note on (the envelope attack of 10 ms is inside the burst)
    assert!((6000..6300).contains(&alt), "old: first echo at {alt}");
    assert_eq!(alt, neu, "tief/breite moved the echo time");
}

#[test]
fn the_new_values_are_range_checked() {
    for (wert, ok) in [(r#""tief":0"#, true), (r#""tief":83"#, true), (r#""tief":2000"#, true), (r#""tief":2001"#, false), (r#""tief":-1"#, false),
                       (r#""breite":0"#, true), (r#""breite":1"#, true), (r#""breite":1.1"#, false), (r#""breite":-0.1"#, false)] {
        let j = graph(&format!(r#"{{"id":"n","art":"note"}},{{"id":"d","art":"delay",{wert}}},{{"id":"o","art":"ausgang"}}"#), r#"{"von":"d.l","nach":"o.l"}"#);
        assert_eq!(uebersetze(&j, SR).is_ok(), ok, "{wert}");
    }
}

#[test]
fn zeit_beats_reads_the_input_as_beats() {
    // 0.75 beat at 120 BPM = 375 ms = 18000 samples after the note on; the saw starts at once, the detector has a few samples of attack
    let bps = 120.0 / 60.0 / 48_000.0;
    let mit = |mix: f32| {
        let mut p = saegen(&format!(r#",{{"id":"d","art":"delay","zeit_beats":1,"fb":0,"mix":{mix},"glatt":0}},{{"id":"z","art":"konst","wert":0.75}}"#),
                           &format!(r#"{MIT_DELAY},{{"von":"z.aus","nach":"d.zeit"}}"#));
        p.setze_takt(0.0, bps);
        p
    };
    let ms = |mix: f32| saegen(&format!(r#",{{"id":"d","art":"delay","zeit":375,"fb":0,"mix":{mix},"glatt":0}}"#), MIT_DELAY);
    let (a, b) = (erstes_echo_bis(mit(0.8), mit(0.0), 40_000), erstes_echo_bis(ms(0.8), ms(0.0), 40_000));
    assert!((a as i64 - b as i64).abs() <= 1, "beats {a} vs 375 ms {b}");
    assert!((17_990..18_200).contains(&a), "echo at {a}");
}

#[test]
fn takt_wins_over_zeit_beats_and_zero_is_the_old_path() {
    let bps = 120.0 / 60.0 / 48_000.0;
    let g = |extra: &str, mix: f32| {
        let mut p = saegen(&format!(r#",{{"id":"d","art":"delay","fb":0,"mix":{mix},"glatt":0,"takt":0.25{extra}}},{{"id":"z","art":"konst","wert":3}}"#),
                           &format!(r#"{MIT_DELAY},{{"von":"z.aus","nach":"d.zeit"}}"#));
        p.setze_takt(0.0, bps);
        p
    };
    assert_eq!(erstes_echo_bis(g(r#","zeit_beats":1"#, 0.8), g(r#","zeit_beats":1"#, 0.0), 40_000), erstes_echo_bis(g("", 0.8), g("", 0.0), 40_000));
}

#[test]
fn changing_the_beat_input_glides_without_a_click() {
    let bps = 120.0 / 60.0 / 48_000.0;
    let mut p = saegen(concat!(
        r#",{"id":"d","art":"delay","zeit_beats":1,"fb":0.3,"mix":0.5,"glatt":50,"max":1000},"#,
        r#"{"id":"k","art":"regler","nr":1,"min":0.25,"max":1}"#),
                       &format!(r#"{MIT_DELAY},{{"von":"k.aus","nach":"d.zeit"}}"#));
    p.setze_takt(0.0, bps);
    p.setze_regler(1, 0.0);
    akkord(&mut p);
    let mut vor = p.sample_stereo().0;
    let mut groesster = 0.0f32;
    for i in 0..48_000 {
        if i == 20_000 {
            p.setze_regler(1, 1.0);
        }
        let (l, _) = p.sample_stereo();
        groesster = groesster.max((l - vor).abs());
        vor = l;
    }
    // the chord alone moves by about this much per sample; a jump of the read head would be several times larger
    let mut q = saegen(concat!(
        r#",{"id":"d","art":"delay","zeit_beats":1,"fb":0.3,"mix":0.5,"glatt":50,"max":1000},"#,
        r#"{"id":"k","art":"regler","nr":1,"min":0.25,"max":1}"#),
                       &format!(r#"{MIT_DELAY},{{"von":"k.aus","nach":"d.zeit"}}"#));
    q.setze_takt(0.0, bps);
    q.setze_regler(1, 0.0);
    akkord(&mut q);
    let mut vor = q.sample_stereo().0;
    let mut ruhig = 0.0f32;
    for _ in 0..48_000 {
        let (l, _) = q.sample_stereo();
        ruhig = ruhig.max((l - vor).abs());
        vor = l;
    }
    assert!(groesster <= ruhig * 1.5, "click: biggest step {groesster} vs {ruhig} without the change");
}

#[test]
fn zeit_beats_is_range_checked() {
    for (wert, ok) in [(r#""zeit_beats":0"#, true), (r#""zeit_beats":1"#, true), (r#""zeit_beats":2"#, false), (r#""zeit_beats":0.5"#, false),
                       (r#""zeit_beats":1,"zeit":3"#, true), (r#""zeit_beats":0,"zeit":3000"#, false)] {
        let j = graph(&format!(r#"{{"id":"n","art":"note"}},{{"id":"d","art":"delay",{wert}}},{{"id":"o","art":"ausgang"}}"#), r#"{"von":"d.l","nach":"o.l"}"#);
        assert_eq!(uebersetze(&j, SR).is_ok(), ok, "{wert}");
    }
}

/// The saw chord through a delay with `werte`, format 3 with the given modulation rows; macro k1 (regler 1) set to `k1`
fn moduliert(werte: &str, modulation: &str, k1: f32) -> Vec<(f32, f32)> {
    let j = format!(
        r#"{{"format":"baukasten/3","name":"t","stimmen":4,"knoten":[{{"id":"n","art":"note"}},{{"id":"s","art":"saege"}},
        {{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.05}},{{"id":"vca","art":"mul"}},{{"id":"d","art":"delay",{werte}}},{{"id":"o","art":"ausgang"}}],
        "kanten":[{{"von":"n.hz","nach":"s.hz"}},{{"von":"n.gate","nach":"e.gate"}},{{"von":"n.trig","nach":"e.trig"}},{{"von":"s.aus","nach":"vca.a"}},
        {{"von":"e.aus","nach":"vca.b"}},{{"von":"vca.aus","nach":"d.x"}},{{"von":"d.l","nach":"o.l"}},{{"von":"d.r","nach":"o.r"}}],
        "modulation":[{modulation}]}}"#);
    let mut p = uebersetze(&j, SR).unwrap_or_else(|e| panic!("{e}"));
    p.setze_regler(1, k1);
    zeig(&mut p, 24_000)
}

#[test]
fn a_base_of_zero_stays_off_under_modulation() {
    let w = r#""zeit":60,"fb":0.6,"mix":0.6"#;
    for ziel in ["daempf", "tief"] {
        let rohr = format!(r#"{{"quelle":"regler:k1","ziel":"d.{ziel}","tiefe":1,"ebene":"szene"}}"#);
        let ohne = moduliert(&format!(r#"{w},"{ziel}":0"#), "", 1.0);
        let mit = moduliert(&format!(r#"{w},"{ziel}":0"#), &rohr, 1.0);
        assert_eq!(ohne, mit, "{ziel}: a modulation route switched the off state on");
        // blind guard: with a real base the same route does move the sound
        let an = if ziel == "daempf" { 4000 } else { 100 };
        let a = moduliert(&format!(r#"{w},"{ziel}":{an}"#), "", 1.0);
        let b = moduliert(&format!(r#"{w},"{ziel}":{an}"#), &rohr, 1.0);
        assert!(a.iter().zip(&b).any(|(x, y)| (x.0 - y.0).abs() > 1e-4), "{ziel}: the route has no effect on a real base");
    }
}

#[test]
fn switching_tief_on_starts_without_a_transient() {
    // a DC level circulating in the loop: the low cut removes it, but at switch-on its state starts on the signal, so what is written back
    // right after the switch is already (nearly) 0 instead of a decaying 0.5 * DC
    use baukasten_dsp::echo::Echo;
    let mut e = Echo::neu(SR, 100.0, Some(2.0), 0.0, 0.0, false);
    for _ in 0..3000 {
        e.prozess(1.0, 1.0, 0.0, 0.5, 0.0);
    }
    e.setze_tief(100.0);
    let mut spitze = 0.0f32;
    for i in 0..400 {
        let (l, _) = e.prozess(0.0, 0.0, 0.0, 0.5, 1.0);
        // the old DC leaves the 96-sample line first; samples 100..180 are what was written 4..84 samples after the switch, while the DC
        // still circulates (later the falling edge of the loop makes its own, unrelated, high-pass transient)
        if (100..180).contains(&i) {
            spitze = spitze.max(l.abs());
        }
    }
    assert!(spitze < 0.02, "switch-on transient: {spitze}");
}
