//! The effect devices of an insert stage, driven offline by `effect_breed.rs` with the values of a preset. The value names are those of the
//! preset format (the plugin ids, `knob<n>` for a graph); the page server sends every value, so a device needs no defaults of its own.
use crate::effect_measure::{Stereo, SR};
use crate::{je_breite, uebersetze_breit_mit_wurzel, uebersetze_mit_wurzel};
use crate::effect_measure::Material;
use eq_dsp::{BandArt, BandEinstellung, Eq, Kanal, Steilheit};
use komp_dsp::Komp;
use saett_dsp::{Einstellung, Saett};
use serde_json::{Map, Value};
use std::path::PathBuf;

/// the tempo of the test material
pub const BPM: f64 = 128.0;
const BLOCK: usize = 480;
const LEAD_IN: usize = SR / 10;
/// Rendering stops this long after the output fell silent behind the input (longer than the longest echo of a graph).
const SILENT: usize = SR * 5 / 2;

pub enum Device {
    Eq,
    Comp,
    Saturation,
    /// a modular effect graph: its text, the sample folder and the field pins of a preset
    Graph { json: String, root: Option<PathBuf>, pins: Option<Vec<[f32; 4]>> },
}

/// Runs the input through a block processor; once the input has ended it stops when the output stays silent.
fn pass(input: &Stereo, play: usize, mut f: impl FnMut(&mut [f32], &mut [f32])) -> Stereo {
    let (mut l, mut r) = (vec![0.0f32; LEAD_IN], vec![0.0f32; LEAD_IN]);
    for i in (0..LEAD_IN).step_by(BLOCK) {
        let j = (i + BLOCK).min(LEAD_IN);
        f(&mut l[i..j], &mut r[i..j]);
    }
    let mut out = Stereo::silent(input.len());
    let mut silent = 0;
    for i in (0..input.len()).step_by(BLOCK) {
        let j = (i + BLOCK).min(input.len());
        let (mut a, mut b) = (input.l[i..j].to_vec(), input.r[i..j].to_vec());
        f(&mut a, &mut b);
        silent = if a.iter().chain(&b).all(|v| v.abs() < 1e-5) { silent + (j - i) } else { 0 };
        out.l[i..j].copy_from_slice(&a);
        out.r[i..j].copy_from_slice(&b);
        if i >= play && silent >= SILENT { break }
    }
    out
}

fn number(name: &str, v: &Value) -> Result<f64, String> { v.as_f64().ok_or_else(|| format!("{name}: a number expected")) }
fn switch(name: &str, v: &Value) -> Result<bool, String> { v.as_bool().ok_or_else(|| format!("{name}: true or false expected")) }
fn choice<T: Copy>(name: &str, v: &Value, list: &[(&str, T)]) -> Result<T, String> {
    list.iter().find(|x| v.as_str() == Some(x.0)).map(|x| x.1).ok_or_else(|| format!("{name}: unknown choice {v}"))
}

fn eq(values: &Map<String, Value>) -> Result<Eq, String> {
    let kinds = [("Bell", BandArt::Glocke), ("Low Shelf", BandArt::LowShelf), ("High Shelf", BandArt::HighShelf), ("Low Cut", BandArt::LowCut),
        ("High Cut", BandArt::HighCut), ("Notch", BandArt::Kerbe), ("Band Pass", BandArt::Bandpass)];
    let slopes = [("12 dB/oct", Steilheit::Db12), ("24 dB/oct", Steilheit::Db24), ("36 dB/oct", Steilheit::Db36), ("48 dB/oct", Steilheit::Db48)];
    let places = [("Stereo", Kanal::Stereo), ("Mid", Kanal::Mid), ("Side", Kanal::Side)];
    let mut bands = [BandEinstellung::default(); 8];
    let (mut out, mut propq) = (0.0, false);
    for (name, v) in values {
        if name == "out" { out = number(name, v)?; continue }
        if name == "propq" { propq = switch(name, v)?; continue }
        let unknown = || format!("{name}: no value of the eq");
        let (field, nr) = name.rsplit_once('_').ok_or_else(unknown)?;
        let band = &mut bands[nr.parse::<usize>().ok().filter(|n| (1..=8).contains(n)).ok_or_else(unknown)? - 1];
        match field {
            "on" => band.an = switch(name, v)?,
            "type" => band.art = choice(name, v, &kinds)?,
            "freq" => band.freq = number(name, v)?,
            "gain" => band.gain_db = number(name, v)?,
            "q" => band.q = number(name, v)?,
            "slope" => band.steilheit = choice(name, v, &slopes)?,
            "place" => band.kanal = choice(name, v, &places)?,
            _ => return Err(unknown()),
        }
    }
    let mut eq = Eq::neu(SR as f64);
    eq.setze_prop_q(propq);
    eq.setze_ausgang_db(out);
    for (i, band) in bands.into_iter().enumerate() { eq.setze_band(i, band) }
    Ok(eq)
}

/// the output without the latency of the device: same length as the input, silence at the end
fn without_latency(y: Stereo, latency: usize) -> Stereo {
    let n = y.len();
    let skip = latency.min(n);
    let shift = |x: Vec<f32>| { let mut v = x[skip..].to_vec(); v.resize(n, 0.0); v };
    Stereo { l: shift(y.l), r: shift(y.r) }
}

impl Device {
    /// The material through the device with these values: input and tail, latency taken out. An insert skips `extsc`.
    pub fn run(&self, values: &Map<String, Value>, m: &Material) -> Result<Stereo, String> {
        let only = |allowed: &[&str]| match values.keys().find(|k| !allowed.contains(&k.as_str())) {
            Some(k) => Err(format!("{k}: no value of this device")),
            None => Ok(()),
        };
        let read = |name: &str, default: f64| values.get(name).map_or(Ok(default), |v| number(name, v));
        let y = match self {
            Device::Eq => {
                let mut eq = eq(values)?;
                let latency = eq.latenz();
                without_latency(pass(&m.dry, m.play, |l, r| eq.verarbeite_stereo(l, r)), latency)
            }
            Device::Comp => {
                only(&["thresh", "ratio", "knee", "attack", "release", "makeup", "mix", "schp", "extsc"])?;
                let mut comp = Komp::neu(SR as f64);
                comp.setze(&komp_dsp::Einstellung { schwelle_db: read("thresh", -18.0)?, ratio: read("ratio", 4.0)?, knie_db: read("knee", 6.0)?,
                    attack_ms: read("attack", 10.0)?, release_ms: read("release", 120.0)?, makeup_db: read("makeup", 0.0)?, mix: read("mix", 1.0)?,
                    sc_hochpass_hz: read("schp", 0.0)? });
                pass(&m.dry, m.play, |l, r| comp.block(l, r, None))
            }
            Device::Saturation => {
                only(&["drive", "out", "mix"])?;
                let mut sat = Saett::neu_pool(SR as f64);
                sat.setze(&Einstellung { drive_db: read("drive", 12.0)?, ausgang_db: read("out", -6.0)?, mix: read("mix", 1.0)?, ..Einstellung::default() });
                let latency = sat.latenz();
                without_latency(pass(&m.dry, m.play, |l, r| sat.block(l, r)), latency)
            }
            Device::Graph { json, root, pins } => {
                let mut p = uebersetze_breit_mit_wurzel(json, SR as f32, root.as_deref()).map_err(|e| format!("graph: {e}"))?;
                let per_sample = BPM / 60.0 / SR as f64;
                je_breite!(mut p, q => {
                    q.setze_takt(-(LEAD_IN as f64) * per_sample, per_sample);
                    for (name, v) in values {
                        let nr = name.strip_prefix("knob").and_then(|n| n.parse::<usize>().ok()).ok_or_else(|| format!("{name}: no knob"))?;
                        q.setze_regler(nr, number(name, v)? as f32);
                    }
                    if let Some(pins) = pins {
                        q.stifte_grund(false, true);
                        for x in pins { q.stift_sofort(x[0] as usize, x[1] as usize, x[2] as usize, x[3]); }
                    }
                    let y = pass(&m.dry, m.play, |l, r| {
                        for (a, b) in l.iter_mut().zip(r.iter_mut()) {
                            q.setze_eingang(*a, *b);
                            (*a, *b) = q.sample_stereo();
                        }
                    });
                    if q.rettungen > 0 { return Err("the engine had to reset itself".into()) }
                    without_latency(y, q.latenz())
                })
            }
        };
        if y.l.iter().chain(&y.r).any(|v| !v.is_finite()) { return Err("the output is not finite".into()) }
        Ok(y)
    }
}

/// An instrument graph playing `notes` (beat, note, length in beats) for `play` samples: test material.
pub fn instrument(json: &str, root: Option<&std::path::Path>, values: &Map<String, Value>, notes: &[(f64, u8, f64)], play: usize) -> Result<Stereo, String> {
    let mut p = uebersetze_mit_wurzel(json, SR as f32, root).map_err(|e| format!("graph: {e:?}"))?;
    for (name, v) in values {
        if let (Some(nr), Some(x)) = (name.strip_prefix("knob").and_then(|n| n.parse::<usize>().ok()), v.as_f64()) { p.setze_regler(nr, x as f32) }
    }
    let per_sample = BPM / 60.0 / SR as f64;
    p.setze_takt(-(LEAD_IN as f64) * per_sample, per_sample);
    for _ in 0..LEAD_IN { p.sample_stereo(); }
    let at = |beat: f64| (beat / per_sample) as usize;
    let mut out = Stereo::silent(play);
    for i in 0..play {
        for (beat, note, length) in notes {
            if at(beat + length) == i { p.note_aus(*note) }
            if at(*beat) == i { p.note_an(*note, 0.8) }
        }
        (out.l[i], out.r[i]) = p.sample_stereo();
    }
    Ok(out)
}
