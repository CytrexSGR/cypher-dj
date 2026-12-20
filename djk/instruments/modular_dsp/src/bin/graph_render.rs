//! Renders raw audio (f32 little endian, stereo interleaved, 48 kHz) through an effect graph: stdin -> stdout, the same number of frames
//! (no tail). The riser sampler colours its swell with it (djk/ui/riser/farbe.ts): the graph has an `eingang` node and sees the host tempo.
//! Usage: graph_render <graph.json> [bpm=120] [beat0=0] [<N>=<v>] [<N>=<a>:<b>] [wurzel=<dir>]
//!   bpm=B     the host tempo, as `examples/render.rs --bpm` sets it (`setze_takt`)
//!   beat0=X   the host beat of the first frame (negative: the beat counts up to 0 at the end of a lead-in); it advances at `bpm`
//!   N=v       knob N (1..64) to v (0..1) before the first sample
//!   N=a:b     knob N ramps linearly from a at the first frame to b at the last frame, set every 64 samples (values outside 0..1 are clamped
//!             by the program, so a ramp that ends beyond 1 holds 1 for the rest of its way)
//!   wurzel=D  the sample root for `sampler` nodes
//! Exit 2 with a text on a bad argument or graph.
use baukasten_dsp::{uebersetze_breit_mit_wurzel, Programm};
use std::io::{Read, Write};
use std::path::PathBuf;

const SR: f64 = 48_000.0;
const SCHRITT: usize = 64;
const REGLER: usize = baukasten_dsp::REGLER;

enum Regler {
    Fest(usize, f32),
    Rampe(usize, f32, f32),
}

fn abbruch(text: String) -> ! {
    eprintln!("graph_render: {text}");
    std::process::exit(2)
}

fn zahl(k: &str, v: &str) -> f64 {
    v.parse::<f64>().ok().filter(|x| x.is_finite()).unwrap_or_else(|| abbruch(format!("{k}: a number expected, got {v:?}")))
}

fn lauf<const N: usize>(p: &mut Programm<N>, x: &[f32], bpm: f64, beat0: f64, regler: &[Regler]) -> Vec<u8> {
    let n = x.len() / 2;
    p.setze_takt(beat0, bpm / 60.0 / SR);
    for r in regler {
        if let Regler::Fest(nr, v) = r { p.setze_regler(*nr, *v); }
    }
    let mut aus = Vec::with_capacity(n * 8);
    let letzter = n.saturating_sub(1).max(1) as f32;
    for i in 0..n {
        if i % SCHRITT == 0 {
            for r in regler {
                if let Regler::Rampe(nr, a, b) = r { p.setze_regler(*nr, a + (b - a) * (i as f32 / letzter)); }
            }
        }
        p.setze_eingang(x[2 * i], x[2 * i + 1]);
        let (l, r) = p.sample_stereo();
        aus.extend_from_slice(&l.to_le_bytes());
        aus.extend_from_slice(&r.to_le_bytes());
    }
    aus
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a.len() < 2 {
        abbruch("usage: graph_render <graph.json> [bpm=120] [beat0=0] [<N>=<v>] [<N>=<a>:<b>] [wurzel=<dir>]".into());
    }
    let (mut bpm, mut beat0, mut wurzel) = (120.0f64, 0.0f64, None::<PathBuf>);
    let mut regler: Vec<Regler> = Vec::new();
    for kv in &a[2..] {
        let (k, v) = kv.split_once('=').unwrap_or_else(|| abbruch(format!("key=value expected: {kv}")));
        match k {
            "bpm" => { bpm = zahl(k, v); if bpm <= 0.0 { abbruch("bpm: a positive number expected".into()) } }
            "beat0" => beat0 = zahl(k, v),
            "wurzel" => wurzel = Some(PathBuf::from(v)),
            _ => {
                let nr: usize = k.parse().ok().filter(|n| (1..=REGLER).contains(n)).unwrap_or_else(|| abbruch(format!("unknown key {k:?} (a knob number 1..{REGLER}, bpm, beat0, wurzel)")));
                regler.push(match v.split_once(':') {
                    Some((von, bis)) => Regler::Rampe(nr, zahl(k, von) as f32, zahl(k, bis) as f32),
                    None => Regler::Fest(nr, zahl(k, v) as f32),
                });
            }
        }
    }
    let json = std::fs::read_to_string(&a[1]).unwrap_or_else(|e| abbruch(format!("{}: {e}", a[1])));
    let mut b = uebersetze_breit_mit_wurzel(&json, SR as f32, wurzel.as_deref()).unwrap_or_else(|e| abbruch(format!("graph invalid: {e}")));
    if !baukasten_dsp::je_breite!(b, p => p.hat_eingang()) {
        abbruch("the graph has no `eingang` node: it is an instrument, not an effect".into());
    }
    let mut roh = Vec::new();
    std::io::stdin().read_to_end(&mut roh).unwrap_or_else(|e| abbruch(format!("stdin: {e}")));
    if roh.len() % 8 != 0 { abbruch(format!("stdin: {} bytes are not whole stereo f32 frames", roh.len())); }
    let x: Vec<f32> = roh.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
    let ausgabe = baukasten_dsp::je_breite!(mut b, p => lauf(p, &x, bpm, beat0, &regler));
    std::io::stdout().write_all(&ausgabe).unwrap_or_else(|e| abbruch(format!("stdout: {e}")));
}
