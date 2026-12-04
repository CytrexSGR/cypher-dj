//! Delay allpass (Schroeder form) with a fixed integer delay, the diffusion block for reverbs. Not a node kind: no `ARTEN` entry.
//! `y = -g*x + buf[pos-d]; buf[pos] = x + g*y`: flat magnitude, energy preserving for |g| < 1. The buffer is allocated in `neu`, never
//! in the run. Non-finite input counts as 0.

/// Largest allowed |g|
const G_MAX: f32 = 0.95;

pub struct Allpass {
    buf: Vec<f32>,
    maske: usize,
    pos: usize,
    d: usize,
    g: f32,
}

impl Allpass {
    /// `d_max` largest delay in samples (at least 1)
    pub fn neu(d_max: usize) -> Self {
        let laenge = (d_max.max(1) + 1).next_power_of_two();
        Allpass { buf: vec![0.0; laenge], maske: laenge - 1, pos: 0, d: 1, g: 0.0 }
    }

    /// `d` is clamped to 1..d_max, `g` to +-0.95; a non-finite `g` counts as 0
    pub fn setze(&mut self, d: usize, g: f32) {
        self.d = d.clamp(1, self.maske);
        self.g = if g.is_finite() { g.clamp(-G_MAX, G_MAX) } else { 0.0 };
    }

    #[inline]
    pub fn prozess(&mut self, x: f32) -> f32 {
        let x = if x.is_finite() { x } else { 0.0 };
        let v = self.buf[self.pos.wrapping_sub(self.d) & self.maske];
        let y = -self.g * x + v;
        let w = x + self.g * y;
        self.buf[self.pos] = if w.is_finite() && w.abs() > 1e-30 { w } else { 0.0 };
        self.pos = (self.pos + 1) & self.maske;
        if y.is_finite() { y } else { 0.0 }
    }

    pub fn zuruecksetzen(&mut self) {
        self.buf.iter_mut().for_each(|v| *v = 0.0);
        self.pos = 0;
    }
}

/// `N` allpasses in series
pub struct Kette<const N: usize>([Allpass; N]);

impl<const N: usize> Kette<N> {
    /// One allpass per entry; each buffer is sized for its own delay
    pub fn neu(d: [usize; N], g: [f32; N]) -> Self {
        Kette(std::array::from_fn(|i| {
            let mut a = Allpass::neu(d[i]);
            a.setze(d[i], g[i]);
            a
        }))
    }

    #[inline]
    pub fn prozess(&mut self, x: f32) -> f32 {
        self.0.iter_mut().fold(x, |s, a| a.prozess(s))
    }

    pub fn zuruecksetzen(&mut self) {
        self.0.iter_mut().for_each(Allpass::zuruecksetzen);
    }
}
