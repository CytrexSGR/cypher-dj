//! Phoenix partial file loader (PHXP version 2, see `djk/workshop/werkstatt/phoenix/FORMAT.md`). Reads one file at
//! translation time, never in the audio callback. Every refusal names the field it is about (`grund` starts with
//! `<file>: <field>`). The bytes count into the graph's sample budget (`MAX_GRAPH_BYTES`) like `sampler::lade_datei`.
//! Besides the frame records the loader measures `summe_max`, the largest per-frame sum of all partial amplitudes: the
//! level bound of the voice (nothing about it is stored in the file).
use crate::sampler::{oeffne_regulaer_endung, MAX_GRAPH_BYTES};
use crate::uebersetzen::Fehler;
use std::io::Read;
use std::path::Path;

/// Header size in bytes (the band edges follow it).
const KOPF: usize = 64;
const MAX_SEKUNDEN: u64 = 60;
const SR: u32 = 48_000;
const FLAG_PHASE: u16 = 1;
const FLAG_F0: u16 = 2;

/// A loaded partial file: the frame records as floats plus the facts the voice needs.
#[derive(Debug, Clone)]
pub struct PhoenixDatei {
    /// Hz the keys are relative to; 0 = unpitched.
    pub f0_ref: f32,
    /// Samples between frame centres (at 48 kHz).
    pub hop: u32,
    pub frames: u32,
    /// Slots per frame (P).
    pub teiltoene: u32,
    /// Noise bands (B).
    pub baender: u32,
    /// Records carry a phase array.
    pub phase: bool,
    /// Largest per-frame sum of all `amp`, the level bound.
    pub summe_max: f32,
    /// Band edges in Hz, `baender + 1` values, ascending from 0 to Nyquist.
    pub kanten: Box<[f32]>,
    /// Floats per frame record.
    pub schritt: usize,
    /// Frame records, `frames * schritt` floats.
    pub daten: Box<[f32]>,
    /// Index of `freq[0]` inside a record (1 when the record starts with an f0, else 0).
    start: usize,
}

impl PhoenixDatei {
    /// Frame `i` as (`freq[P]`, `amp[P]`, `resid[B]`). `i` must be below `frames`.
    pub fn frame(&self, i: usize) -> (&[f32], &[f32], &[f32]) {
        let p = self.teiltoene as usize;
        let b = self.baender as usize;
        let r = &self.daten[i * self.schritt..(i + 1) * self.schritt];
        let freq = &r[self.start..self.start + p];
        let amp = &r[self.start + p..self.start + 2 * p];
        let o = self.start + 2 * p + if self.phase { p } else { 0 };
        (freq, amp, &r[o..o + b])
    }
}

fn le32(b: &[u8], o: usize) -> u32 { u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) }
fn lef(b: &[u8], o: usize) -> f32 { f32::from_bits(le32(b, o)) }

/// Read and validate `wurzel/name`. `summe` counts the bytes loaded so far for this graph and is advanced on success.
pub fn lade_phoenix(wurzel: &Path, name: &str, knoten: &str, summe: &mut usize) -> Result<PhoenixDatei, Fehler> {
    let fehler = |g: String| Fehler::Datei { knoten: knoten.to_string(), grund: format!("{name}: {g}") };
    let (mut f, laenge) = oeffne_regulaer_endung(wurzel, name, knoten, ".phx")?;
    if laenge < KOPF as u64 {
        return Err(fehler(format!("size {laenge} bytes is smaller than the {KOPF} byte header")));
    }
    let mut kopf = [0u8; KOPF];
    f.read_exact(&mut kopf).map_err(|e| fehler(format!("file changed while reading: {e}")))?;
    if &kopf[0..4] != b"PHXP" {
        return Err(fehler("magic is not PHXP".to_string()));
    }
    let version = u16::from_le_bytes([kopf[4], kopf[5]]);
    if version != 2 {
        return Err(fehler(format!("version {version} is not supported, only 2")));
    }
    let flags = u16::from_le_bytes([kopf[6], kopf[7]]);
    let (sr, hop, frames, p, b) = (le32(&kopf, 8), le32(&kopf, 12), le32(&kopf, 16), le32(&kopf, 20), le32(&kopf, 24));
    let (data_offset, frame_bytes) = (le32(&kopf, 32), le32(&kopf, 36));
    if sr != SR {
        return Err(fehler(format!("sample_rate {sr} is not {SR}")));
    }
    if !matches!(hop, 256 | 512 | 1024) {
        return Err(fehler(format!("hop {hop} is not one of 256, 512, 1024")));
    }
    if !(1..=128).contains(&p) {
        return Err(fehler(format!("partial_count {p} is outside 1..=128")));
    }
    if !(1..=32).contains(&b) {
        return Err(fehler(format!("residual_bands {b} is outside 1..=32")));
    }
    if frames == 0 {
        return Err(fehler("frame_count 0, at least 1 required".to_string()));
    }
    if (frames as u64) * (hop as u64) > MAX_SEKUNDEN * SR as u64 {
        return Err(fehler(format!("frame_count {frames} at hop {hop} is longer than {MAX_SEKUNDEN} s")));
    }
    let phase = flags & FLAG_PHASE != 0;
    let hat_f0 = flags & FLAG_F0 != 0;
    let (pu, bu) = (p as usize, b as usize);
    let floats = pu * 2 + bu + if phase { pu } else { 0 } + usize::from(hat_f0);
    let schritt = floats.div_ceil(4) * 4;
    let soll_offset = KOPF + (4 * (bu + 1)).div_ceil(16) * 16;
    if data_offset as usize != soll_offset || data_offset % 16 != 0 {
        return Err(fehler(format!("data_offset {data_offset} is not {soll_offset}")));
    }
    if frame_bytes as usize != schritt * 4 || frame_bytes % 16 != 0 {
        return Err(fehler(format!("frame_bytes {frame_bytes} is not {}", schritt * 4)));
    }
    let soll = soll_offset as u64 + frames as u64 * frame_bytes as u64;
    if laenge != soll {
        return Err(fehler(format!("size {laenge} bytes differs from the {soll} bytes the header implies")));
    }
    let f0_ref = lef(&kopf, 44);
    if !(f0_ref.is_finite() && (f0_ref == 0.0 || (20.0..=2000.0).contains(&f0_ref))) {
        return Err(fehler(format!("f0_ref {f0_ref} is neither 0 nor within 20..2000 Hz")));
    }
    if *summe + laenge as usize > MAX_GRAPH_BYTES {
        return Err(fehler(format!("sample data of this graph would exceed {} MiB", MAX_GRAPH_BYTES >> 20)));
    }
    let mut rest = vec![0u8; (laenge as usize) - KOPF];
    f.read_exact(&mut rest).map_err(|e| fehler(format!("file changed while reading: {e}")))?;
    let mut mehr = [0u8; 1];
    if f.read(&mut mehr).map_err(|e| fehler(format!("file changed while reading: {e}")))? != 0 {
        return Err(fehler("file grew while reading".to_string()));
    }
    // band edges: ascending from 0 to Nyquist
    let kanten: Vec<f32> = (0..=bu).map(|i| lef(&rest, 4 * i)).collect();
    if kanten.iter().any(|v| !v.is_finite()) || kanten[0] != 0.0 || kanten[bu] != (SR / 2) as f32 || kanten.windows(2).any(|w| w[1] <= w[0]) {
        return Err(fehler("band_edges are not ascending from 0 to Nyquist".to_string()));
    }
    let daten_bytes = &rest[soll_offset - KOPF..];
    let mut daten: Vec<f32> = Vec::with_capacity(daten_bytes.len() / 4);
    for (i, c) in daten_bytes.chunks_exact(4).enumerate() {
        let v = f32::from_le_bytes([c[0], c[1], c[2], c[3]]);
        if !v.is_finite() {
            return Err(fehler(format!("non-finite value in frame {}", i / schritt)));
        }
        daten.push(v);
    }
    let start = usize::from(hat_f0);
    let mut summe_max = 0.0f32;
    for (fr, r) in daten.chunks_exact(schritt).enumerate() {
        let freq = &r[start..start + pu];
        let amp = &r[start + pu..start + 2 * pu];
        let o = start + 2 * pu + if phase { pu } else { 0 };
        let resid = &r[o..o + bu];
        if freq.iter().any(|&v| v < 0.0) {
            return Err(fehler(format!("negative freq in frame {fr}")));
        }
        if amp.iter().any(|&v| v < 0.0) {
            return Err(fehler(format!("negative amp in frame {fr}")));
        }
        if resid.iter().any(|&v| v < 0.0) {
            return Err(fehler(format!("negative resid in frame {fr}")));
        }
        summe_max = summe_max.max(amp.iter().sum::<f32>());
    }
    *summe += laenge as usize;
    Ok(PhoenixDatei {
        f0_ref,
        hop,
        frames,
        teiltoene: p,
        baender: b,
        phase,
        summe_max,
        kanten: kanten.into_boxed_slice(),
        schritt,
        daten: daten.into_boxed_slice(),
        start,
    })
}
