//! Metallic and percussion drums of the kit (hats, cymbals, cowbell, clave): the per-sample voice DSP, moved out of `trommeln.rs` unchanged.
use super::*;

impl Stimme {
    #[inline]
    pub(super) fn hat(&mut self, e: &Einstellung) -> f32 {
        let y = self.metall_sample(e);
        let aus = y * self.env[0];
        self.env[0] *= if self.gewuergt { e.a_schnitt } else { self.dec[0] };
        if self.env[0] < 1e-5 {
            self.leeren();
        }
        aus
    }

    #[inline]
    pub(super) fn becken(&mut self, e: &Einstellung) -> f32 {
        let rampe = (self.n as f32 * (1.0 / 24.0)).min(1.0);
        let y = self.metall_sample(e);
        let mut aus = y;
        if self.art == Art::Ride {
            let (_, bp, _) = self.st[3].prozess(y as f64, self.g[3], self.k[3]);
            aus += 0.9 * bp as f32 * self.k[3] as f32;
        }
        let h = self.env[0] + self.env[1];
        self.env[0] *= self.dec[0];
        self.env[1] *= self.dec[1];
        if self.env[1] < 1e-5 {
            self.leeren();
        }
        aus * h * rampe
    }

    #[inline]
    pub(super) fn cow(&mut self, sr: f32) -> f32 {
        let rampe = (self.n as f32 * (1.0 / (0.0002 * sr))).min(1.0);
        let mut quad = 0.0f32;
        for i in 0..2 {
            let dt = self.fq[i] / sr as f64;
            self.ph[i] = (self.ph[i] + dt).fract();
            quad += rechteck(self.ph[i], dt);
        }
        let quad = quad * 0.5;
        let (_, _, hp) = self.st[1].prozess(quad as f64, self.g[1], self.k[1]);
        let (_, bp, _) = self.st[0].prozess(hp, self.g[0], self.k[0]);
        let y = (hp as f32 * 0.45 + bp as f32 * self.k[0] as f32 * 0.9) * (0.65 * self.env[0] + 0.35 * self.env[1]) * rampe;
        self.env[0] *= self.dec[0];
        self.env[1] *= self.dec[1];
        if self.env[1] < STILL {
            self.leeren();
        }
        y
    }

    #[inline]
    pub(super) fn clave(&mut self, sr: f32) -> f32 {
        let rampe = (self.n as f32 * (1.0 / (0.0002 * sr))).min(1.0);
        let fall = 1.0 + 0.06 * (-(self.n as f64) / (0.002 * sr as f64)).exp();
        self.ph[0] = (self.ph[0] + self.fq[0] * fall / sr as f64).fract();
        self.ph[1] = (self.ph[1] + self.fq[1] * fall / sr as f64).fract();
        let a = (TAU * self.ph[0]).sin() as f32 * self.env[0];
        let b = (TAU * self.ph[1]).sin() as f32 * self.env[1];
        let r = self.rausch();
        let (_, _, hp) = self.st[0].prozess(r as f64, self.g[0], self.k[0]);
        let y = (a + 0.3 * b) * rampe + 0.25 * hp as f32 * self.env[2];
        self.env[0] *= self.dec[0];
        self.env[1] *= self.dec[1];
        self.env[2] *= self.dec[2];
        if self.env[0] < STILL {
            self.leeren();
        }
        let gain = 1.5f32;
        (gain * y).tanh() * (1.0 / gain.tanh())
    }
}
