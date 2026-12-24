//! Frühe Reflexionen (MATH.md §1): dünnes FIR im Zeitbereich, ohne Blocklatenz.

use crate::zufall::Zufall;

pub const TAPS: usize = 24;
/// New reading points of a sounding hall glide in over this time: old and new are blended, a jump of a reading point clicks.
const GLEIT_S: f64 = 0.02;

/// A reading setting with its glide: `jetzt` sounds, `neu` fades in, `naechstes` (the latest one that arrived during a fade) follows it.
struct Gleitend<T: Copy + PartialEq> {
    jetzt: T,
    neu: Option<T>,
    naechstes: Option<T>,
    anteil: f32,
    schritt: f32,
}

impl<T: Copy + PartialEq> Gleitend<T> {
    fn ruhend(w: T) -> Self {
        Gleitend { jetzt: w, neu: None, naechstes: None, anteil: 0.0, schritt: 1.0 }
    }

    /// `gleite` false: the hall has not sounded yet, the setting applies at once.
    fn stelle(&mut self, w: T, gleite: bool, fs: f64) {
        self.schritt = (1.0 / (GLEIT_S * fs)) as f32;
        if !gleite {
            (self.jetzt, self.neu, self.naechstes) = (w, None, None);
        } else if self.neu.is_some() {
            self.naechstes = Some(w);
        } else if w != self.jetzt {
            (self.neu, self.anteil) = (Some(w), 0.0);
        }
    }

    /// End a glide at once: the latest setting sounds.
    fn springe(&mut self) {
        if let Some(w) = self.naechstes.take().or(self.neu) {
            self.jetzt = w;
        }
        self.neu = None;
    }

    #[inline]
    fn lies(&mut self, f: impl Fn(&T) -> f32) -> f32 {
        let mut y = f(&self.jetzt);
        if let Some(n) = self.neu {
            y += self.anteil * (f(&n) - y);
            self.anteil += self.schritt;
            if self.anteil >= 1.0 {
                self.jetzt = n;
                self.neu = self.naechstes.take().filter(|w| *w != n);
                self.anteil = 0.0;
            }
        }
        y
    }
}

#[derive(Clone, Copy, PartialEq)]
struct Taps {
    verz: [usize; TAPS],
    gew: [f32; TAPS],
}

pub struct Frueh {
    puffer: Vec<f32>,
    pos: usize,
    taps: Gleitend<Taps>,
    samen: u64,
}

impl Frueh {
    /// `max_verz`: größte Verzögerung in Samples (Puffergröße), einmalig bei der Erzeugung.
    pub fn neu(max_verz: usize, samen: u64) -> Self {
        Frueh { puffer: vec![0.0; max_verz + 1], pos: 0, taps: Gleitend::ruhend(Taps { verz: [0; TAPS], gew: [0.0; TAPS] }), samen }
    }

    /// Taps quadratisch in [t_pre, t_pre + laenge] verteilt, Gewichte ±10^(−3 Δt / t60), Energie 1.
    pub fn setze(&mut self, fs: f64, t_pre: f64, laenge: f64, t60: f64, gleite: bool) {
        let mut z = Zufall::neu(self.samen);
        let max = self.puffer.len() - 1;
        let mut t_neu = Taps { verz: [0; TAPS], gew: [0.0; TAPS] };
        let mut energie = 0.0;
        for i in 0..TAPS {
            // quadratische Verteilung mit etwas Zufall, erster Tap genau bei t_pre
            let u = if i == 0 { 0.0 } else { ((i as f64 + 0.5 * z.sym()) / (TAPS - 1) as f64).clamp(0.0, 1.0) };
            let t = t_pre + laenge * u * u;
            t_neu.verz[i] = ((t * fs).round() as usize).min(max);
            let vorzeichen = if z.u64() & 1 == 0 { 1.0 } else { -1.0 };
            let g = vorzeichen * 10f64.powf(-3.0 * (t - t_pre) / t60.max(0.05));
            t_neu.gew[i] = g as f32;
            energie += g * g;
        }
        let norm = (1.0 / energie).sqrt() as f32;
        t_neu.gew.iter_mut().for_each(|g| *g *= norm);
        self.taps.stelle(t_neu, gleite, fs);
    }

    pub fn reset(&mut self) {
        self.puffer.iter_mut().for_each(|v| *v = 0.0);
        self.pos = 0;
        self.taps.springe();
    }

    pub fn springe(&mut self) {
        self.taps.springe();
    }

    #[inline]
    pub fn sample(&mut self, x: f32) -> f32 {
        let l = self.puffer.len();
        self.puffer[self.pos] = x;
        let (puffer, pos) = (&self.puffer, self.pos);
        let y = self.taps.lies(|t| {
            let mut y = 0.0;
            for i in 0..TAPS {
                y += t.gew[i] * puffer[(pos + l - t.verz[i]) % l];
            }
            y
        });
        self.pos = (self.pos + 1) % l;
        y
    }
}

/// Einfache Verzögerungsleitung mit fester Maximallänge.
pub struct Verzoegerung {
    puffer: Vec<f32>,
    pos: usize,
    verz: Gleitend<usize>,
}

impl Verzoegerung {
    pub fn neu(max: usize) -> Self {
        Verzoegerung { puffer: vec![0.0; max + 1], pos: 0, verz: Gleitend::ruhend(0) }
    }
    pub fn stelle(&mut self, verz: usize, gleite: bool, fs: f64) {
        self.verz.stelle(verz, gleite, fs);
    }
    pub fn reset(&mut self) {
        self.puffer.iter_mut().for_each(|v| *v = 0.0);
        self.pos = 0;
        self.verz.springe();
    }
    pub fn springe(&mut self) {
        self.verz.springe();
    }
    #[inline]
    pub fn sample(&mut self, x: f32) -> f32 {
        let l = self.puffer.len();
        self.puffer[self.pos] = x;
        let (puffer, pos) = (&self.puffer, self.pos);
        let y = self.verz.lies(|&v| puffer[(pos + l - v.min(l - 1)) % l]);
        self.pos = (self.pos + 1) % l;
        y
    }
}
