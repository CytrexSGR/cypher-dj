//! Membrane drums of the kit (kick, snare, clap, rim, toms): the per-sample voice DSP, moved out of `trommeln.rs` unchanged.
use super::*;

impl Stimme {
    #[inline]
    pub(super) fn kick(&mut self, sr: f32, m808: bool) -> f32 {
        let rampe = (self.n as f32 * (1.0 / (0.0005 * sr))).min(1.0);
        let f = self.fq[0] * ((self.par[0] * self.env[1]) as f64 / 12.0).exp2();
        self.ph[0] = (self.ph[0] + f / sr as f64).fract();
        let s = (TAU * self.ph[0]).sin() as f32;
        let koerper = s * self.env[0] * rampe;
        let y = (self.par[3] * koerper).tanh() * self.par[4];
        let r = self.rausch() * self.env[2];
        let (_, bp, _) = self.st[0].prozess(r as f64, self.g[0], self.k[0]);
        let klick = bp as f32 * self.k[0] as f32 * self.par[2];
        self.env[0] *= self.dec[0];
        self.env[1] *= self.dec[1];
        self.env[2] *= self.dec[2];
        if self.env[0] * self.par[3] < STILL && self.env[2] < STILL {
            self.leeren();
        }
        let _ = m808;
        y + klick
    }

    #[inline]
    pub(super) fn snare(&mut self, sr: f32, m808: bool) -> f32 {
        let rampe = (self.n as f32 * (1.0 / (0.0003 * sr))).min(1.0);
        let pe = self.env[1];
        let schieb = ((self.par[0] * pe) as f64 / 12.0).exp2();
        self.ph[0] = (self.ph[0] + self.fq[0] * schieb / sr as f64).fract();
        self.ph[1] = (self.ph[1] + self.fq[1] * schieb / sr as f64).fract();
        let t1 = (TAU * self.ph[0]).sin() as f32 * self.env[0];
        let t2 = (TAU * self.ph[1]).sin() as f32 * self.env[2];
        let ton = (0.62 * t1 + 0.38 * t2) * rampe;
        let r = self.rausch();
        let (_, _, hp) = self.st[0].prozess(r as f64, self.g[0], self.k[0]);
        let (band, _, _) = self.st[1].prozess(hp, self.g[1], self.k[1]);
        let rausch = band as f32 * (self.env[3] + 0.5 * self.env[4]);
        let y = self.par[2] * ton + self.par[3] * rausch;
        for i in 0..5 {
            self.env[i] *= self.dec[i];
        }
        if self.env[3] < STILL && self.env[0] < STILL {
            self.leeren();
        }
        let _ = m808;
        let gain = 1.3f32;
        (gain * y).tanh() * (1.0 / gain.tanh())
    }

    #[inline]
    pub(super) fn clap(&mut self) -> f32 {
        let raster = self.par[0] as u32;
        if raster > 0 && self.n % raster == 0 {
            match self.n / raster {
                0..=2 => self.env[0] = 1.0,
                3 => self.env[1] = 1.0,
                _ => {}
            }
        }
        let r = self.rausch() as f64;
        let (_, _, h) = self.st[0].prozess(r, self.g[0], self.k[0]);
        let (_, b, _) = self.st[1].prozess(h, self.g[1], self.k[1]);
        let (_, _, luft) = self.st[2].prozess(r, self.g[2], self.k[2]);
        let koerper = b as f32 * self.k[1] as f32 * 1.6 + luft as f32 * 0.04;
        let huelle = self.env[0] * 0.8 + self.env[1];
        self.env[0] *= self.dec[0];
        self.env[1] *= self.dec[1];
        if self.n > 3 * raster && self.env[1] < STILL {
            self.leeren();
        }
        koerper * huelle
    }

    #[inline]
    pub(super) fn rim(&mut self, sr: f32) -> f32 {
        let rampe = (self.n as f32 * (1.0 / (0.0002 * sr))).min(1.0);
        self.ph[0] = (self.ph[0] + self.fq[0] / sr as f64).fract();
        self.ph[1] = (self.ph[1] + self.fq[1] / sr as f64).fract();
        let a = (TAU * self.ph[0]).sin() as f32 * self.env[0];
        let b = (TAU * self.ph[1]).sin() as f32 * self.env[1];
        let r = self.rausch();
        let (_, _, hp) = self.st[0].prozess(r as f64, self.g[0], self.k[0]);
        let klick = hp as f32 * self.env[2];
        let y = (0.7 * a + 0.8 * b) * rampe + 0.7 * klick;
        self.env[0] *= self.dec[0];
        self.env[1] *= self.dec[1];
        self.env[2] *= self.dec[2];
        if self.env[0] < STILL {
            self.leeren();
        }
        let gain = 2.0f32;
        (gain * y).tanh() * (1.0 / gain.tanh())
    }

    #[inline]
    pub(super) fn tom(&mut self, sr: f32) -> f32 {
        let rampe = (self.n as f32 * (1.0 / (0.0005 * sr))).min(1.0);
        let f = self.fq[0] * ((self.par[0] * self.env[1]) as f64 / 12.0).exp2();
        self.ph[0] = (self.ph[0] + f / sr as f64).fract();
        let s = (TAU * self.ph[0]).sin() as f32 * self.env[0] * rampe;
        let r = self.rausch() * self.env[2];
        let (_, bp, _) = self.st[0].prozess(r as f64, self.g[0], self.k[0]);
        let klick = bp as f32 * self.k[0] as f32 * self.par[2];
        self.env[0] *= self.dec[0];
        self.env[1] *= self.dec[1];
        self.env[2] *= self.dec[2];
        if self.env[0] < STILL {
            self.leeren();
        }
        let gain = 1.4f32;
        (gain * s).tanh() * (1.0 / gain.tanh()) + klick
    }
}
