//! Renders notes through the RB-338 voice to a mono 48 kHz 32-bit float WAV, with the values of a preset (used by the work pack).
//! `rb_render OUT.wav --notes "NOTE@START:GATE[:VEL],..." [--dauer S] [--square 0|1] [--cutoff HZ] [--reso R] [--envmod E]
//!  [--decay S] [--accent A] [--vol GAIN]`
//! Times are seconds. `--vol` is the linear output gain of the preset's `lautstaerke` (default 1). Velocity default 0.9
//! (below the accent threshold). Nothing is normalised or clipped: the file holds the true output level.
use rb_dsp::{Stimme, StimmParams};
use std::io::Write;

const SR: f32 = 48_000.0;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a.len() < 3 {
        eprintln!("usage: rb_render OUT.wav --notes \"NOTE@START:GATE[:VEL],...\" [--dauer S] [--square 0|1] [--cutoff HZ] [--reso R] [--envmod E] [--decay S] [--accent A] [--vol GAIN]");
        std::process::exit(2);
    }
    let mut p = StimmParams::default();
    let (mut vol, mut dauer) = (1.0f32, None::<f32>);
    let mut noten: Vec<(f32, f32, u8, f32)> = vec![]; // start, gate, note, velocity
    let mut it = a[2..].iter();
    while let Some(k) = it.next() {
        let v = it.next().unwrap_or_else(|| panic!("{k} needs a value"));
        match k.as_str() {
            "--notes" => {
                for h in v.split(',').filter(|s| !s.is_empty()) {
                    let (n, rest) = h.split_once('@').expect("note NOTE@START:GATE[:VEL]");
                    let f: Vec<&str> = rest.split(':').collect();
                    assert!(f.len() >= 2, "note NOTE@START:GATE[:VEL]");
                    let vel = f.get(2).map(|s| s.parse().unwrap()).unwrap_or(0.9);
                    noten.push((f[0].parse().unwrap(), f[1].parse().unwrap(), n.parse().unwrap(), vel));
                }
            }
            "--dauer" => dauer = Some(v.parse().unwrap()),
            "--square" => p.rechteck = v != "0",
            "--cutoff" => p.cutoff = v.parse().unwrap(),
            "--reso" => p.resonanz = v.parse().unwrap(),
            "--envmod" => p.env_mod = v.parse().unwrap(),
            "--decay" => p.decay_s = v.parse().unwrap(),
            "--accent" => p.accent = v.parse().unwrap(),
            "--vol" => vol = v.parse().unwrap(),
            other => panic!("unknown option {other}"),
        }
    }
    noten.sort_by(|x, y| x.0.partial_cmp(&y.0).unwrap());
    let ende = dauer.unwrap_or(noten.last().map_or(0.0, |n| n.0 + n.1) + 3.0);
    let gesamt = (ende * SR) as usize;
    let mut st = Stimme::default();
    let mut x: Vec<f32> = Vec::with_capacity(gesamt);
    let mut ni = 0;
    let mut aus_bei: Option<usize> = None;
    for i in 0..gesamt {
        if aus_bei == Some(i) {
            st.aus();
            aus_bei = None;
        }
        while ni < noten.len() && (noten[ni].0 * SR) as usize <= i {
            let (_, gate, n, v) = noten[ni];
            st.an(n, v, false);
            aus_bei = Some(i + (gate * SR) as usize);
            ni += 1;
        }
        x.push(st.prozess(&p, SR) * vol);
    }
    let spitze = x.iter().fold(0f32, |m, v| m.max(v.abs()));
    let daten = (x.len() * 4) as u32;
    let mut b = Vec::with_capacity(58 + x.len() * 4);
    b.extend_from_slice(b"RIFF");
    b.extend_from_slice(&(50 + daten).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt ");
    b.extend_from_slice(&18u32.to_le_bytes());
    b.extend_from_slice(&3u16.to_le_bytes());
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
    std::fs::File::create(&a[1]).expect("out not writable").write_all(&b).unwrap();
    println!("{}: {:.2} s, peak {:.4}", a[1], x.len() as f32 / SR, spitze);
}
