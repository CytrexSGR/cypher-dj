//! Renders a short acid line through the RB-338 voice to a mono 48 kHz 32-bit float WAV (for A/B listening of filter changes).
//! `cargo run --release -p rb_dsp --example acid_wav -- OUT.wav [neu|alt] [RESO]`
//! Line: 16 steps (16ths at 128 BPM) in the C2 range, accents and one slide, played four times (about 7.5 s plus tail).
//! Settings: resonance RESO (default 0.8), cutoff 500 Hz, env mod 0.6, default decay and accent.
//! `neu` = the current voice, `alt` = the W1 reference voice (Moog ladder, `rb_dsp::w1_referenz`). Nothing is normalised:
//! the file holds the true output level (the peak is printed).
use rb_dsp::w1_referenz::StimmeW1;
use rb_dsp::{Stimme, StimmParams};
use std::io::Write;

const SR: f32 = 48_000.0;
/// (MIDI note, accent, slide into this note from the previous one)
pub const LINIE: [(u8, bool, bool); 16] = [
    (36, true, false), (36, false, false), (48, false, false), (36, false, false),
    (39, true, false), (36, false, false), (43, false, true), (41, true, false),
    (36, false, false), (36, true, false), (48, false, false), (46, false, false),
    (36, false, false), (39, false, false), (43, true, false), (36, false, false),
];

enum Voice { Neu(Stimme), Alt(StimmeW1) }

impl Voice {
    fn an(&mut self, n: u8, v: f32, s: bool) { match self { Voice::Neu(x) => x.an(n, v, s), Voice::Alt(x) => x.an(n, v, s) } }
    fn aus(&mut self) { match self { Voice::Neu(x) => x.aus(), Voice::Alt(x) => x.aus() } }
    fn prozess(&mut self, p: &StimmParams) -> f32 { match self { Voice::Neu(x) => x.prozess(p, SR), Voice::Alt(x) => x.prozess(p, SR) } }
}

fn main() {
    let mut a = std::env::args().skip(1);
    let ziel = a.next().expect("usage: acid_wav OUT.wav [neu|alt] [RESO]");
    let art = a.next().unwrap_or_else(|| "neu".into());
    let reso: f32 = a.next().map(|s| s.parse().unwrap()).unwrap_or(0.8);
    let p = StimmParams { rechteck: false, cutoff: 500.0, resonanz: reso, env_mod: 0.6, decay_s: 0.6, accent: 0.6, tune: 0.0 };
    let mut st = if art == "alt" { Voice::Alt(StimmeW1::default()) } else { Voice::Neu(Stimme::default()) };
    let schritt = (SR * 60.0 / 128.0 / 4.0).round() as usize;
    let mut x: Vec<f32> = Vec::new();
    for _ in 0..4 {
        for (i, &(note, akzent, slide)) in LINIE.iter().enumerate() {
            st.an(note, if akzent { 1.0 } else { 0.7 }, slide);
            // the gate stays open into a following slide step (legato), otherwise it closes after 60 % of the step
            let naechster_slide = LINIE[(i + 1) % 16].2;
            let offen = if naechster_slide { schritt } else { schritt * 6 / 10 };
            for _ in 0..offen { x.push(st.prozess(&p)); }
            st.aus();
            for _ in offen..schritt { x.push(st.prozess(&p)); }
        }
    }
    for _ in 0..(SR as usize / 2) { x.push(st.prozess(&p)); }
    let spitze = x.iter().fold(0f32, |m, v| m.max(v.abs()));
    eprintln!("{art} reso {reso}: {} samples, peak {spitze:.4} ({:.1} dBFS), not normalised", x.len(), 20.0 * spitze.max(1e-9).log10());
    let daten = (x.len() * 4) as u32;
    let mut b = Vec::with_capacity(58 + x.len() * 4);
    b.extend_from_slice(b"RIFF");
    b.extend_from_slice(&(50 + daten).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt ");
    b.extend_from_slice(&18u32.to_le_bytes());
    b.extend_from_slice(&3u16.to_le_bytes()); // IEEE float
    b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&(SR as u32).to_le_bytes());
    b.extend_from_slice(&(SR as u32 * 4).to_le_bytes());
    b.extend_from_slice(&4u16.to_le_bytes());
    b.extend_from_slice(&32u16.to_le_bytes());
    b.extend_from_slice(&0u16.to_le_bytes());
    b.extend_from_slice(b"fact");
    b.extend_from_slice(&4u32.to_le_bytes());
    b.extend_from_slice(&(x.len() as u32).to_le_bytes());
    b.extend_from_slice(b"data");
    b.extend_from_slice(&daten.to_le_bytes());
    for v in &x { b.extend_from_slice(&v.to_le_bytes()); }
    std::fs::File::create(&ziel).unwrap().write_all(&b).unwrap();
}
