//! The W1 voice (before the 303 diode ladder): oscillator -> `MoogLadder` -> VCA, with the old fixed accent decay, the old
//! gate (3 ms exponential attack, 8 ms release) and no sweep circuit. Kept as a reference for A/B renders and level tests
//! (examples/acid_wav.rs, tests/pruefstand_303.rs); the plugin does not use it.
use crate::{huellkurve::Abfall, parameter::DECAY_MIN_S, MoogLadder, Osz, StimmParams, ACCENT_AB};

#[derive(Default)]
pub struct StimmeW1 {
    osz: Osz,
    filter: MoogLadder,
    fenv: Abfall,
    gate: f32,
    an: bool,
    note_hz: f32,
    ist_hz: f32,
    akzent: bool,
    glide: bool,
}

fn hz(note: u8) -> f32 { 440.0 * 2f32.powf((note as f32 - 69.0) / 12.0) }

impl StimmeW1 {
    pub fn an(&mut self, note: u8, velocity: f32, slide: bool) {
        self.note_hz = hz(note);
        if slide && self.an {
            self.glide = true;
        } else {
            self.ist_hz = self.note_hz;
            self.glide = false;
            self.akzent = velocity >= ACCENT_AB;
            self.fenv.start();
        }
        self.an = true;
    }

    pub fn aus(&mut self) { self.an = false; }

    pub fn prozess(&mut self, p: &StimmParams, sr: f32) -> f32 {
        if self.glide {
            let k = 1.0 - (-1.0 / (0.06 * sr)).exp();
            self.ist_hz += (self.note_hz - self.ist_hz) * k;
        }
        let inc = self.ist_hz / sr;
        let roh = if p.rechteck { self.osz.rechteck(inc) } else { self.osz.saege(inc) };
        let decay = if self.akzent { DECAY_MIN_S } else { p.decay_s };
        let env = self.fenv.prozess(decay, sr);
        let hub = p.env_mod * if self.akzent { 1.0 + p.accent } else { 1.0 };
        let cutoff = p.cutoff * 2f32.powf(hub * 4.0 * env);
        let gefiltert = self.filter.prozess(roh * 0.5, cutoff, p.resonanz, sr);
        let pegel = if self.akzent { 1.0 + 0.6 * p.accent } else { 0.75 };
        let (ziel, zeit) = if self.an { (1.0, 0.003) } else { (0.0, 0.008) };
        self.gate += (ziel - self.gate) * (1.0 - (-1.0 / (zeit * sr)).exp());
        if self.gate < 1e-7 { self.gate = 0.0; }
        gefiltert * self.gate * pegel
    }
}
