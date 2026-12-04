//! Loader of the Phoenix partial file (PHXP v2): a valid file loads with its facts and the measured level bound, every limit of the
//! spec is refused with a text that names the field, and the graph budget counts the file bytes.
use baukasten_dsp::phoenix_datei::lade_phoenix;
use baukasten_dsp::sampler::MAX_GRAPH_BYTES;
use baukasten_dsp::Fehler;
use std::path::PathBuf;

fn ordner(name: &str) -> PathBuf {
    let p = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("phoenix_datei_{name}"));
    std::fs::create_dir_all(&p).unwrap();
    p
}

/// Parameters of a test file; every field can be bent before writing.
#[derive(Clone)]
struct Spec {
    version: u16,
    flags: u16,
    sr: u32,
    hop: u32,
    frames: u32,
    p: u32,
    b: u32,
    f0_ref: f32,
    magic: [u8; 4],
    extra_bytes: usize,
    missing_bytes: usize,
    nan_amp: bool,
    neg_resid: bool,
    neg_freq: bool,
    frame_bytes_off: i32,
    data_offset_off: i32,
    edges_end: f32,
}

impl Spec {
    fn gut() -> Spec {
        Spec { version: 2, flags: 0, sr: 48_000, hop: 512, frames: 4, p: 3, b: 2, f0_ref: 220.0, magic: *b"PHXP", extra_bytes: 0,
               missing_bytes: 0, nan_amp: false, neg_resid: false, neg_freq: false, frame_bytes_off: 0, data_offset_off: 0,
               edges_end: 24_000.0 }
    }
}

fn schreibe(s: &Spec) -> Vec<u8> {
    let phase = s.flags & 1 != 0;
    let hat_f0 = s.flags & 2 != 0;
    let floats = s.p * 2 + s.b + if phase { s.p } else { 0 } + u32::from(hat_f0);
    let schritt = floats.div_ceil(4) * 4;
    let kanten_bytes = (4 * (s.b + 1)).div_ceil(16) * 16;
    let data_offset = 64 + kanten_bytes;
    let mut v = Vec::new();
    v.extend_from_slice(&s.magic);
    v.extend_from_slice(&s.version.to_le_bytes());
    v.extend_from_slice(&s.flags.to_le_bytes());
    for x in [s.sr, s.hop, s.frames, s.p, s.b, 1024u32] { v.extend_from_slice(&x.to_le_bytes()); }
    v.extend_from_slice(&((data_offset as i32 + s.data_offset_off) as u32).to_le_bytes());
    v.extend_from_slice(&(((schritt * 4) as i32 + s.frame_bytes_off) as u32).to_le_bytes());
    v.extend_from_slice(&0f32.to_le_bytes()); // f0_median (v1 field, not used)
    v.extend_from_slice(&s.f0_ref.to_le_bytes());
    v.extend_from_slice(&3u32.to_le_bytes()); // f0_quelle
    v.resize(64, 0);
    // band edges: 0 .. edges_end, evenly spread
    for i in 0..=s.b {
        let e = if i == s.b { s.edges_end } else { 24_000.0 * i as f32 / s.b as f32 };
        v.extend_from_slice(&e.to_le_bytes());
    }
    v.resize(data_offset as usize, 0);
    for fr in 0..s.frames {
        let mut rec = vec![0f32; schritt as usize];
        let mut c = 0;
        if hat_f0 { rec[0] = 220.0; c = 1; }
        for k in 0..s.p as usize {
            rec[c + k] = 100.0 * (k + 1) as f32;
            rec[c + s.p as usize + k] = 0.1 * (k + 1) as f32 * (1.0 + fr as f32); // frame fr sums to 0.6 * (1 + fr)
        }
        c += 2 * s.p as usize + if phase { s.p as usize } else { 0 };
        for k in 0..s.b as usize { rec[c + k] = 0.01 * (k + 1) as f32; }
        if fr == 1 && s.nan_amp { rec[c - 1 - if phase { s.p as usize } else { 0 }] = f32::NAN; }
        if fr == 2 && s.neg_resid { rec[c] = -0.5; }
        if fr == 2 && s.neg_freq { rec[if hat_f0 { 1 } else { 0 }] = -3.0; }
        for x in rec { v.extend_from_slice(&x.to_le_bytes()); }
    }
    v.extend(std::iter::repeat(0u8).take(s.extra_bytes));
    v.truncate(v.len() - s.missing_bytes);
    v
}

fn lade(name: &str, s: &Spec) -> Result<baukasten_dsp::phoenix_datei::PhoenixDatei, Fehler> {
    let o = ordner(name);
    std::fs::write(o.join("x.phx"), schreibe(s)).unwrap();
    let mut summe = 0usize;
    lade_phoenix(&o, "x.phx", "n1", &mut summe)
}

fn abgelehnt(name: &str, s: &Spec, feld: &str) {
    match lade(name, s) {
        Ok(_) => panic!("{name}: a file with a bad {feld} was accepted"),
        Err(Fehler::Datei { grund, .. }) => assert!(grund.contains(feld), "{name}: refusal `{grund}` does not name `{feld}`"),
        Err(e) => panic!("{name}: wrong error kind {e:?}"),
    }
}

#[test]
fn gueltige_datei_laedt_mit_summe_max() {
    let d = lade("gut", &Spec::gut()).expect("valid file");
    assert_eq!((d.hop, d.frames, d.teiltoene, d.baender, d.phase), (512, 4, 3, 2, false));
    assert_eq!(d.f0_ref, 220.0);
    // frame 3 has the largest sum: (0.1 + 0.2 + 0.3) * 4
    assert!((d.summe_max - 2.4).abs() < 1e-5, "summe_max {}", d.summe_max);
    let (freq, amp, resid) = d.frame(3);
    assert_eq!(freq, &[100.0, 200.0, 300.0]);
    assert!((amp[2] - 1.2).abs() < 1e-6);
    assert_eq!(resid, &[0.01, 0.02]);
    assert_eq!(d.kanten.as_ref(), &[0.0, 12_000.0, 24_000.0]);
}

#[test]
fn phase_und_f0_felder_werden_uebersprungen() {
    let mut s = Spec::gut();
    s.flags = 3;
    let d = lade("flags", &s).expect("file with PHASE and F0");
    assert!(d.phase);
    let (freq, amp, resid) = d.frame(1);
    assert_eq!(freq, &[100.0, 200.0, 300.0]);
    assert!((amp[0] - 0.2).abs() < 1e-6);
    assert_eq!(resid, &[0.01, 0.02]);
}

#[test]
fn jede_grenze_nennt_ihr_feld() {
    let g = Spec::gut();
    abgelehnt("magic", &Spec { magic: *b"PHXQ", ..g.clone() }, "magic");
    abgelehnt("version1", &Spec { version: 1, ..g.clone() }, "version");
    abgelehnt("version3", &Spec { version: 3, ..g.clone() }, "version");
    abgelehnt("sr", &Spec { sr: 44_100, ..g.clone() }, "sample_rate");
    abgelehnt("hop", &Spec { hop: 300, ..g.clone() }, "hop");
    abgelehnt("p129", &Spec { p: 129, ..g.clone() }, "partial_count");
    abgelehnt("p0", &Spec { p: 0, ..g.clone() }, "partial_count");
    abgelehnt("b33", &Spec { b: 33, ..g.clone() }, "residual_bands");
    abgelehnt("groesse_plus", &Spec { extra_bytes: 4, ..g.clone() }, "size");
    abgelehnt("groesse_minus", &Spec { missing_bytes: 4, ..g.clone() }, "size");
    abgelehnt("nan", &Spec { nan_amp: true, ..g.clone() }, "non-finite");
    abgelehnt("resid", &Spec { neg_resid: true, ..g.clone() }, "resid");
    abgelehnt("freq", &Spec { neg_freq: true, ..g.clone() }, "freq");
    abgelehnt("f0", &Spec { f0_ref: 5000.0, ..g.clone() }, "f0_ref");
    abgelehnt("f0_klein", &Spec { f0_ref: 10.0, ..g.clone() }, "f0_ref");
    abgelehnt("f0_nan", &Spec { f0_ref: f32::NAN, ..g.clone() }, "f0_ref");
    abgelehnt("frame_bytes", &Spec { frame_bytes_off: 16, ..g.clone() }, "frame_bytes");
    abgelehnt("data_offset", &Spec { data_offset_off: 16, ..g.clone() }, "data_offset");
    abgelehnt("kanten", &Spec { edges_end: 20_000.0, ..g.clone() }, "band_edges");
    // 61 s: 5626 frames at hop 512 are 60.01 s
    abgelehnt("dauer", &Spec { frames: 5626, ..g.clone() }, "frame_count");
    abgelehnt("leer", &Spec { frames: 0, ..g.clone() }, "frame_count");
    // exactly 60 s is still allowed
    assert!(lade("sechzig", &Spec { frames: 5625, ..g.clone() }).is_ok());
}

#[test]
fn f0_ref_null_und_grenzen_gehen() {
    for (n, v) in [("f0_null", 0.0f32), ("f0_20", 20.0), ("f0_2000", 2000.0)] {
        assert!(lade(n, &Spec { f0_ref: v, ..Spec::gut() }).is_ok(), "{n}");
    }
}

#[test]
fn kuerzer_als_der_kopf_und_fehlende_datei() {
    let o = ordner("kurz");
    std::fs::write(o.join("x.phx"), b"PHXP").unwrap();
    let mut summe = 0usize;
    assert!(matches!(lade_phoenix(&o, "x.phx", "n1", &mut summe), Err(Fehler::Datei { .. })));
    assert!(matches!(lade_phoenix(&o, "fehlt.phx", "n1", &mut summe), Err(Fehler::Datei { .. })));
    assert_eq!(summe, 0, "a refusal does not advance the budget");
}

#[test]
fn budget_wird_gezaehlt() {
    let o = ordner("budget");
    let bytes = schreibe(&Spec::gut());
    std::fs::write(o.join("x.phx"), &bytes).unwrap();
    let mut summe = 0usize;
    lade_phoenix(&o, "x.phx", "n1", &mut summe).unwrap();
    assert_eq!(summe, bytes.len());
    let mut voll = MAX_GRAPH_BYTES - bytes.len() + 1;
    match lade_phoenix(&o, "x.phx", "n1", &mut voll) {
        Err(Fehler::Datei { grund, .. }) => assert!(grund.contains("exceed"), "{grund}"),
        other => panic!("budget not enforced: {other:?}"),
    }
    let mut genau = MAX_GRAPH_BYTES - bytes.len();
    assert!(lade_phoenix(&o, "x.phx", "n1", &mut genau).is_ok());
}

#[test]
fn namensregeln_des_samplers_gelten() {
    let o = ordner("name");
    let mut summe = 0usize;
    assert!(matches!(lade_phoenix(&o, "../x.phx", "n1", &mut summe), Err(Fehler::Datei { .. })));
}
