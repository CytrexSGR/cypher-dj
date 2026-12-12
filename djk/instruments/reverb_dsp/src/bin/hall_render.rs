//! Renders raw audio (f32 little endian, stereo interleaved) through the hall: stdin -> stdout. Like examples/rendern.rs, plus the key
//! `nass=1`: only the wet signal comes out (`Hall::nur_nass`, the mix key is ignored), which is what the pre-verb of the wave editor needs
//! (djk/ui/wave/preverb.ts). Usage: hall_render <fs> [key=value ...], keys as the fields of HallEinstellung.
use hall_dsp::{Hall, HallEinstellung};
use std::io::{Read, Write};

fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a.len() < 2 {
        eprintln!("usage: hall_render <fs> [key=value ...]");
        std::process::exit(2);
    }
    let fs: f64 = a[1].parse().unwrap_or_else(|_| { eprintln!("fs: a number expected"); std::process::exit(2) });
    let mut e = HallEinstellung::default();
    let mut nass = false;
    for kv in &a[2..] {
        let (k, v) = kv.split_once('=').unwrap_or_else(|| { eprintln!("key=value expected: {kv}"); std::process::exit(2) });
        let f: f64 = v.parse().unwrap_or_else(|_| { eprintln!("{k}: a number expected"); std::process::exit(2) });
        match k {
            "mix" => e.mix = f, "frueh" => e.frueh = f, "fahne_db" => e.fahne_db = f, "pre_ms" => e.pre_ms = f,
            "groesse_ms" => e.groesse_ms = f, "decay_s" => e.decay_s = f, "tief_faktor" => e.tief_faktor = f,
            "hoch_faktor" => e.hoch_faktor = f, "lowcut_hz" => e.lowcut_hz = f, "highcut_hz" => e.highcut_hz = f,
            "diffusion" => e.diffusion = f, "breite" => e.breite = f, "duck" => e.duck = f,
            "freeze" => e.freeze = f > 0.5, "rahmen" => e.rahmen = f as usize,
            "nass" => nass = f > 0.5,
            _ => { eprintln!("unknown key: {k}"); std::process::exit(2) }
        }
    }
    let mut roh = Vec::new();
    std::io::stdin().read_to_end(&mut roh).unwrap();
    let x: Vec<f32> = roh.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    let n = x.len() / 2;
    let mut l: Vec<f32> = (0..n).map(|i| x[2 * i]).collect();
    let mut r: Vec<f32> = (0..n).map(|i| x[2 * i + 1]).collect();
    let mut h = Hall::neu(fs);
    h.setze(e);
    h.reset();
    for (cl, cr) in l.chunks_mut(512).zip(r.chunks_mut(512)) {
        if nass { h.nur_nass(cl, cr); } else { h.verarbeite_stereo(cl, cr); }
    }
    let mut aus = Vec::with_capacity(n * 8);
    for i in 0..n {
        aus.extend_from_slice(&l[i].to_le_bytes());
        aus.extend_from_slice(&r[i].to_le_bytes());
    }
    std::io::stdout().write_all(&aus).unwrap();
}
