//! The voice of the Phoenix block: a bank of up to 64 sine partials driven by the frames of a partial file (PHXP v2), a playhead
//! that scans the sound, a pitch ratio against the file's fundamental, TILT, a level bound and the shaped noise of
//! `phoenix_rauschen`. MORPH pairs slot k of sound A (`klang`) with slot k of sound B (`klang_b`); SPREAD stretches the overtones
//! around the centre.
//!
//! MORPH `m` (0..1): at 0 only A is read, at 1 only B (each exactly as a single sound). In between a slot sounding on both sides
//! gets `exp((1 - m) ln fA + m ln fB)` with `fX` the frequency after the key ratio of its own file (so the key is relative to each
//! file's fundamental), the amp mixes linearly, a slot sounding on one side only keeps its frequency and fades with `(1 - m)` or
//! `m`; noise bands mix linearly (a second generator with the same seed per voice); the level bound is the linear mix of both
//! `summe_max`. Each file has its own playhead on its own length, both start at the same relative `pos`.
//!
//! SPREAD `s` (-1..1): `f' = c * (f / c)^(2^s)` with the centre `c` the key (or the fundamental) of a pitched file, else the
//! frequency of slot 0; under MORPH the centres mix in log. `s = 0` leaves the frequencies untouched.
//!
//! Per voice: a note-on (rising `trig`) latches the sound, sets the playhead to `pos` and starts every partial from a fixed
//! golden-ratio phase; a voice struck while it
//! sounds fades its old sound out over `AUSBLENDEN` samples under the new one. Every `TICK` samples the control step reads the two
//! frames around the playhead, interpolates frequency and amplitude, applies the ratio and TILT (the weights, then one gain that keeps the energy of the partials, so TILT is level neutral), mutes what is at or above 0.45 * 48 kHz, scales all amplitudes to the file's level bound
//! (`summe_max`) and sets linear ramps for amplitude and phase increment over the next tick. A voice that never had a note, or
//! whose gate fell more than `ausklang` ms ago, returns 0 at once and does no work.
//!
//! Everything is allocated in `neu`. `prozess` never allocates, locks or does I/O; non-finite values never reach the state.
use crate::fm::sinus;
use crate::phoenix_datei::PhoenixDatei;
use crate::programm::MAX_STIMMEN;
use crate::phoenix_rauschen::{plan, Rauschen};

/// Partial slots per voice.
pub const MAX_TEILTOENE: usize = 64;
/// Samples between two control steps.
pub const TICK: usize = 32;
/// Samples over which the old sound of a voice that is struck while it sounds fades out.
const AUSBLENDEN: usize = 2 * TICK;
/// Files per node.
pub const MAX_DATEIEN: usize = 8;
const SR: f32 = 48_000.0;
/// Slots at or above this frequency are silent.
const OBERGRENZE: f32 = 0.45 * SR;
/// Largest gain of the TILT level compensation (36 dB), so a spectrum that the weights nearly empty cannot blow up.
const KIPP_GEWINN_MAX: f32 = 64.0;
/// With TILT the level bound of the file is widened by this factor (see `tick`).
const KIPP_RAUM: f32 = 3.0;
/// Phase step per slot at note-on: the golden ratio as a fraction of a turn.
const GOLDEN: u32 = 0x9E37_79B9;
/// Phase increment of 1 Hz in steps of the 32-bit phase per sample.
const INC_PRO_HZ: f32 = 4_294_967_296.0 / SR;

/// Fixed values of a `phoenix` node.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Einstellung {
    /// slots played, 1..=64 (strength-ordered, so the first ones)
    pub teiltoene: usize,
    /// true: wrap at the end of the sound, false: hold the last frame
    pub schleife: bool,
    /// ms the voice keeps running after the gate falls
    pub ausklang_ms: f32,
    /// Hz the keys are relative to; 0 = take `f0_ref` of the file
    pub grund: f32,
    /// seed of the noise, voice `v` uses `saat + v`
    pub saat: u32,
}

impl Default for Einstellung {
    fn default() -> Self { Einstellung { teiltoene: MAX_TEILTOENE, schleife: true, ausklang_ms: 2000.0, grund: 0.0, saat: 1 } }
}

/// Inputs of one voice and sample.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Eingabe {
    pub hz: f32,
    /// a rising edge above 0.5 starts a note
    pub trig: f32,
    pub gate: f32,
    /// 0..1 start position, and the scan position at `tempo` 0
    pub pos: f32,
    /// -2..2 frames per output time
    pub tempo: f32,
    /// 0..2 gain of the noise part
    pub rauschen: f32,
    /// -1..1 per partial gain `(f / 1000)^(kipp * 1.5)`, then one common gain that keeps the energy of the partials
    pub kipp: f32,
    /// 0..1 from sound `klang` (0) to sound `klang_b` (1)
    pub morph: f32,
    /// -1..1 overtone spread `f' = c * (f / c)^(2^spreiz)`
    pub spreiz: f32,
    /// 0..7 sound index, latched at note-on
    pub klang: f32,
    /// 0..7 second sound, latched at note-on (used by MORPH)
    pub klang_b: f32,
    pub vel: f32,
}

impl Default for Eingabe {
    fn default() -> Self {
        Eingabe { hz: 0.0, trig: 0.0, gate: 0.0, pos: 0.0, tempo: 1.0, rauschen: 1.0, kipp: 0.0, morph: 0.0, spreiz: 0.0, klang: 0.0,
                  klang_b: 0.0, vel: 1.0 }
    }
}

/// State of one voice, structure of arrays over the slots.
#[derive(Clone, Debug)]
pub struct PhoenixStimme {
    phase: [u32; MAX_TEILTOENE],
    inc: [f32; MAX_TEILTOENE],
    inc_schritt: [f32; MAX_TEILTOENE],
    amp: [f32; MAX_TEILTOENE],
    amp_schritt: [f32; MAX_TEILTOENE],
    /// playhead in frames (sound A)
    kopf: f64,
    /// playhead in frames of sound B
    kopf_b: f64,
    klang: usize,
    klang_b: usize,
    /// slots touched by the sample loop
    n: usize,
    /// frame whose noise bands are used
    rausch_frame: usize,
    rausch_gain: f32,
    /// frame whose noise bands of sound B are used
    rausch_frame_b: usize,
    /// morph amount of the last control step
    morph: f32,
    vel: f32,
    /// samples since the last control step
    zaehler: usize,
    /// samples since the gate fell (0 while it is up)
    loslass: u64,
    aktiv: bool,
    /// the old sound of a voice struck while it sounded, already faded out; `rest` samples of it are still to be played
    nachklang: [f32; AUSBLENDEN],
    rest: usize,
    erster_tick: bool,
    trig_vor: bool,
}

impl PhoenixStimme {
    fn neu() -> Self {
        PhoenixStimme {
            phase: [0; MAX_TEILTOENE], inc: [0.0; MAX_TEILTOENE], inc_schritt: [0.0; MAX_TEILTOENE], amp: [0.0; MAX_TEILTOENE],
            amp_schritt: [0.0; MAX_TEILTOENE], kopf: 0.0, kopf_b: 0.0, klang: 0, klang_b: 0, n: 0, rausch_frame: 0, rausch_gain: 0.0,
            rausch_frame_b: 0, morph: 0.0, vel: 1.0,
            zaehler: 0, loslass: 0, aktiv: false, nachklang: [0.0; AUSBLENDEN], rest: 0, erster_tick: false, trig_vor: false,
        }
    }
}

fn endlich(x: f32, lo: f32, hi: f32) -> f32 { if x.is_finite() { x.clamp(lo, hi) } else { 0.0 } }

/// The block: `N` voices and their noise generators.
pub struct Phoenix<const N: usize = MAX_STIMMEN> {
    stimmen: Box<[PhoenixStimme; N]>,
    rauschen: Box<[Rauschen]>,
    /// noise of sound B under MORPH: same seeds as `rauschen`, so both run in lockstep and mix like the bands
    rauschen_b: Box<[Rauschen]>,
    e: Einstellung,
    /// control steps done, for tests (an idle voice must not add to it)
    schritte: u64,
}

impl Phoenix {
    /// The 16-voice block; `neu_n` is the same for any lane width (a bare `Phoenix::neu(..)` stays 16 wide, as before).
    pub fn neu(e: &Einstellung) -> Self { Self::neu_n(e) }
}

impl<const N: usize> Phoenix<N> {
    pub fn neu_n(e: &Einstellung) -> Self {
        let p = plan();
        let rauschen: Vec<Rauschen> = (0..N).map(|v| Rauschen::neu_geteilt(p.clone(), e.saat.wrapping_add(v as u32))).collect();
        let rauschen_b: Vec<Rauschen> = (0..N).map(|v| Rauschen::neu_geteilt(p.clone(), e.saat.wrapping_add(v as u32))).collect();
        let mut e = *e;
        e.teiltoene = e.teiltoene.clamp(1, MAX_TEILTOENE);
        e.ausklang_ms = endlich(e.ausklang_ms, 0.0, 1.0e7);
        e.grund = endlich(e.grund, 0.0, 20_000.0);
        Phoenix { stimmen: Box::new(std::array::from_fn(|_| PhoenixStimme::neu())), rauschen: rauschen.into_boxed_slice(),
                  rauschen_b: rauschen_b.into_boxed_slice(), e, schritte: 0 }
    }

    /// Back to the state after `neu`: every voice idle, noise generators at their seeds.
    pub fn zuruecksetzen(&mut self) {
        for s in self.stimmen.iter_mut() { *s = PhoenixStimme::neu(); }
        for r in self.rauschen.iter_mut() { r.zuruecksetzen(); }
        for r in self.rauschen_b.iter_mut() { r.zuruecksetzen(); }
        self.schritte = 0;
    }

    /// Control steps performed so far (counts only voices that did work).
    pub fn schritte(&self) -> u64 { self.schritte }

    /// True while voice `v` is running.
    pub fn aktiv(&self, v: usize) -> bool { v < N && self.stimmen[v].aktiv }

    /// One output sample of voice `v`. `dateien` holds the loaded sounds of the node.
    pub fn prozess(&mut self, v: usize, e: &Eingabe, dateien: &[PhoenixDatei]) -> f32 {
        if v >= N || dateien.is_empty() { return 0.0; }
        let s = &mut self.stimmen[v];
        let trig = e.trig > 0.5;
        let flanke = trig && !s.trig_vor;
        s.trig_vor = trig;
        if flanke {
            // the new note starts from zero amps and fresh noise: without the fade the old sound would end in one sample
            if s.aktiv { ausblenden(s, &mut self.rauschen[v], &mut self.rauschen_b[v], dateien); } else { s.rest = 0; }
            let letzte = dateien.len() - 1;
            s.klang = (endlich(e.klang, 0.0, 7.0).round() as usize).min(letzte);
            s.klang_b = (endlich(e.klang_b, 0.0, 7.0).round() as usize).min(letzte);
            for k in 0..MAX_TEILTOENE { s.phase[k] = GOLDEN.wrapping_mul(k as u32 + 1); }
            s.amp = [0.0; MAX_TEILTOENE];
            s.amp_schritt = [0.0; MAX_TEILTOENE];
            s.inc_schritt = [0.0; MAX_TEILTOENE];
            s.n = 0;
            s.erster_tick = true;
            s.zaehler = TICK;
            s.loslass = 0;
            s.aktiv = true;
            let pos = f64::from(endlich(e.pos, 0.0, 1.0));
            s.kopf = pos * (dateien[s.klang.min(letzte)].frames.saturating_sub(1)) as f64;
            s.kopf_b = pos * (dateien[s.klang_b.min(letzte)].frames.saturating_sub(1)) as f64;
            s.morph = 0.0;
            self.rauschen[v].zuruecksetzen();
            self.rauschen_b[v].zuruecksetzen();
        }
        if !s.aktiv { return 0.0; }
        if e.gate > 0.5 {
            s.loslass = 0;
        } else {
            s.loslass += 1;
            if f64::from(s.loslass as f32) > f64::from(self.e.ausklang_ms) * f64::from(SR) / 1000.0 {
                s.aktiv = false;
                s.amp = [0.0; MAX_TEILTOENE];
                s.amp_schritt = [0.0; MAX_TEILTOENE];
                return 0.0;
            }
        }
        let datei = &dateien[s.klang.min(dateien.len() - 1)];
        let datei_b = &dateien[s.klang_b.min(dateien.len() - 1)];
        if s.zaehler >= TICK {
            s.zaehler = 0;
            self.schritte += 1;
            tick(s, &self.e, e, datei, datei_b);
        }
        s.zaehler += 1;
        let mut aus = abtasten(s, &mut self.rauschen[v], &mut self.rauschen_b[v], datei, datei_b) * s.vel;
        if s.rest > 0 {
            aus += s.nachklang[AUSBLENDEN - s.rest];
            s.rest -= 1;
        }
        if aus.is_finite() { aus } else { 0.0 }
    }
}

/// One sample of the partials and the noise of a voice, before the velocity.
fn abtasten(s: &mut PhoenixStimme, rauschen: &mut Rauschen, rauschen_b: &mut Rauschen, datei: &PhoenixDatei, datei_b: &PhoenixDatei) -> f32 {
    let mut aus = 0.0f32;
    for k in 0..s.n {
        // the ramps move first, then the sample is read at the phase before its increment (the order of the reference)
        if s.amp[k] == 0.0 && s.amp_schritt[k] == 0.0 {
            // a silent slot keeps turning at its held (or still ramping) increment, so a later birth starts from the phase the reference has
            s.inc[k] += s.inc_schritt[k];
            s.phase[k] = s.phase[k].wrapping_add(s.inc[k] as u32);
            continue;
        }
        s.amp[k] += s.amp_schritt[k];
        s.inc[k] += s.inc_schritt[k];
        aus += sinus(s.phase[k]) * s.amp[k];
        s.phase[k] = s.phase[k].wrapping_add(s.inc[k] as u32);
    }
    if s.rausch_gain > 0.0 {
        let m = s.morph;
        if m < 1.0 {
            let (_, _, resid) = datei.frame(s.rausch_frame);
            aus += rauschen.naechstes(resid, &datei.kanten, s.rausch_gain * (1.0 - m));
        }
        if m > 0.0 {
            let (_, _, resid) = datei_b.frame(s.rausch_frame_b);
            aus += rauschen_b.naechstes(resid, &datei_b.kanten, s.rausch_gain * m);
        }
    }
    aus
}

/// Renders what the voice would have played next, faded to zero, into `nachklang` (with what is left of an earlier one).
fn ausblenden(s: &mut PhoenixStimme, rauschen: &mut Rauschen, rauschen_b: &mut Rauschen, dateien: &[PhoenixDatei]) {
    let datei = &dateien[s.klang.min(dateien.len() - 1)];
    let datei_b = &dateien[s.klang_b.min(dateien.len() - 1)];
    // the old sound stands still: a ramp that ran past its tick would overshoot
    s.amp_schritt = [0.0; MAX_TEILTOENE];
    s.inc_schritt = [0.0; MAX_TEILTOENE];
    let mut alt = [0.0f32; AUSBLENDEN];
    for (i, a) in alt.iter_mut().enumerate() {
        let w = 1.0 - (i + 1) as f32 / AUSBLENDEN as f32;
        let x = abtasten(s, rauschen, rauschen_b, datei, datei_b) * s.vel * w;
        *a = if x.is_finite() { x } else { 0.0 };
        if i < s.rest { *a += s.nachklang[AUSBLENDEN - s.rest + i]; }
    }
    s.nachklang = alt;
    s.rest = AUSBLENDEN;
}

/// One sound read at its playhead: per slot the frequency after the key ratio, the interpolated amp, whether the slot sounds, and the
/// SPREAD centre.
struct Kanal {
    f: [f32; MAX_TEILTOENE],
    a: [f32; MAX_TEILTOENE],
    an: [bool; MAX_TEILTOENE],
    /// slots read
    n: usize,
    /// centre of SPREAD in Hz (0 = none)
    c: f32,
    /// frame whose noise bands belong to this read
    i: usize,
}

fn kanal(d: &PhoenixDatei, kopf: f64, schleife: bool, grund_wunsch: f32, hz: f32, teiltoene: usize) -> Kanal {
    let frames = d.frames.max(1) as usize;
    let i = (kopf.floor().max(0.0) as usize).min(frames - 1);
    let mut bruch = (kopf - i as f64) as f32;
    let j = if i + 1 < frames { i + 1 } else if schleife { 0 } else { bruch = 0.0; frames - 1 };
    let (fa, aa, _) = d.frame(i);
    let (fb, ab, _) = d.frame(j);
    let grund = if grund_wunsch > 0.0 { grund_wunsch } else { d.f0_ref };
    let verhaeltnis = if grund > 0.0 && hz > 0.0 { hz / grund } else { 1.0 };
    let n = (d.teiltoene as usize).min(MAX_TEILTOENE).min(teiltoene);
    let mut k_out = Kanal { f: [0.0; MAX_TEILTOENE], a: [0.0; MAX_TEILTOENE], an: [false; MAX_TEILTOENE], n, c: 0.0, i };
    for k in 0..n {
        let (a0, a1) = (aa[k], ab[k]);
        let f = (fa[k] + (fb[k] - fa[k]) * bruch) * verhaeltnis;
        k_out.f[k] = f;
        if a0 <= 0.0 && a1 <= 0.0 { continue; }
        if !(f > 0.0 && f < OBERGRENZE) { continue; }
        k_out.a[k] = a0 + (a1 - a0) * bruch;
        k_out.an[k] = true;
    }
    k_out.c = if grund > 0.0 { grund * verhaeltnis } else if n > 0 { k_out.f[0] } else { 0.0 };
    if !k_out.c.is_finite() { k_out.c = 0.0; }
    k_out
}

/// The control step of one voice: targets for the next `TICK` samples from the frames around the playhead.
fn tick(s: &mut PhoenixStimme, ein: &Einstellung, e: &Eingabe, da: &PhoenixDatei, db: &PhoenixDatei) {
    let (frames_a, frames_b) = (da.frames.max(1) as usize, db.frames.max(1) as usize);
    let tempo = endlich(e.tempo, -2.0, 2.0);
    if tempo == 0.0 {
        let pos = f64::from(endlich(e.pos, 0.0, 1.0));
        s.kopf = pos * (frames_a - 1) as f64;
        s.kopf_b = pos * (frames_b - 1) as f64;
    }
    let m = endlich(e.morph, 0.0, 1.0);
    let hz = endlich(e.hz, 0.0, 40_000.0);
    let kipp = endlich(e.kipp, -1.0, 1.0) * 1.5;
    let spreiz = endlich(e.spreiz, -1.0, 1.0);
    let ka = kanal(da, s.kopf, ein.schleife, ein.grund, hz, ein.teiltoene);
    let kb = if m > 0.0 { Some(kanal(db, s.kopf_b, ein.schleife, ein.grund, hz, ein.teiltoene)) } else { None };
    let (nk, i_a, i_b) = match &kb {
        None => (ka.n, ka.i, 0),
        Some(b) if m >= 1.0 => (b.n, ka.i, b.i),
        Some(b) => (ka.n.max(b.n), ka.i, b.i),
    };
    s.n = nk.max(s.n.min(MAX_TEILTOENE));
    // centre of SPREAD: the one of the sound read, or the log mix of both
    let mitte = match &kb {
        None => ka.c,
        Some(b) if m >= 1.0 => b.c,
        Some(b) if ka.c > 0.0 && b.c > 0.0 => ((1.0 - m) * ka.c.ln() + m * b.c.ln()).exp(),
        Some(b) => if ka.c > 0.0 { ka.c } else { b.c },
    };
    let expo = 2.0f32.powf(spreiz);
    let mut ziel_amp = [0.0f32; MAX_TEILTOENE];
    let mut ziel_inc = [0.0f32; MAX_TEILTOENE];
    // live = amp above 0 in one of the two frames and a usable frequency: such a slot follows its frequency even where the
    // interpolated amp is still 0 (the reference holds the increment only for slots that are not live)
    let mut lebt = [false; MAX_TEILTOENE];
    let mut summe = 0.0f32;
    let (mut energie_vor, mut energie_nach) = (0.0f32, 0.0f32);
    for k in 0..nk {
        let (mut f, mut a) = match &kb {
            None => (ka.f[k], if ka.an[k] { ka.a[k] } else { 0.0 }),
            Some(b) if m >= 1.0 => (b.f[k], if b.an[k] { b.a[k] } else { 0.0 }),
            Some(b) => match (ka.an[k], b.an[k]) {
                (true, true) => (((1.0 - m) * ka.f[k].ln() + m * b.f[k].ln()).exp(), (1.0 - m) * ka.a[k] + m * b.a[k]),
                (true, false) => (ka.f[k], (1.0 - m) * ka.a[k]),
                (false, true) => (b.f[k], m * b.a[k]),
                (false, false) => (0.0, 0.0),
            },
        };
        let an = match &kb {
            None => ka.an[k],
            Some(b) if m >= 1.0 => b.an[k],
            Some(b) => ka.an[k] || b.an[k],
        };
        if !an { continue; }
        if spreiz != 0.0 && mitte > 0.0 { f = mitte * (f / mitte).powf(expo); }
        if !(f > 0.0 && f < OBERGRENZE) { continue; }
        let a = if a.is_finite() && a > 0.0 { a } else { 0.0 };
        energie_vor += a * a;
        let a = if kipp != 0.0 { a * (f * 0.001).powf(kipp) } else { a };
        let a = if a.is_finite() && a > 0.0 { a } else { 0.0 };
        lebt[k] = true;
        ziel_amp[k] = a;
        ziel_inc[k] = f * INC_PRO_HZ;
        summe += a;
        energie_nach += a * a;
    }
    // TILT moves the balance of the overtones, not the loudness: the partials keep the energy they had before the weights (one gain per control
    // step, bounded; a lone partial keeps its level). The level bound below still caps the sum.
    if kipp != 0.0 && energie_nach > 1.0e-30 && energie_vor > 0.0 {
        let g = (energie_vor / energie_nach).sqrt().min(KIPP_GEWINN_MAX);
        for a in ziel_amp.iter_mut().take(nk) { *a *= g; }
        summe *= g;
    }
    let grenze = match &kb {
        None => da.summe_max,
        Some(_) if m >= 1.0 => db.summe_max,
        Some(_) => (1.0 - m) * da.summe_max + m * db.summe_max,
    };
    // a flatter spectrum has a larger amplitude sum at the same energy (juno: 1.7 times at TILT +1), so with TILT the bound has room
    // for that, `KIPP_RAUM` times the file's measure; the compensation above keeps the energy, so the sum cannot grow without limit
    let grenze = if kipp != 0.0 { grenze * KIPP_RAUM } else { grenze };
    if summe > grenze && summe > 0.0 {
        let g = grenze / summe;
        for a in ziel_amp.iter_mut().take(nk) { *a *= g; }
    }
    let schritt = 1.0 / TICK as f32;
    for k in 0..s.n {
        if lebt[k] {
            if s.erster_tick { s.inc[k] = ziel_inc[k]; }
            s.inc_schritt[k] = (ziel_inc[k] - s.inc[k]) * schritt;
        } else {
            s.inc_schritt[k] = 0.0;
        }
        if ziel_amp[k] == 0.0 && s.amp[k] <= 1.0e-7 {
            s.amp[k] = 0.0;
            s.amp_schritt[k] = 0.0;
        } else {
            s.amp_schritt[k] = (ziel_amp[k] - s.amp[k]) * schritt;
        }
    }
    s.erster_tick = false;
    s.rausch_frame = i_a;
    s.rausch_frame_b = i_b;
    s.morph = m;
    s.rausch_gain = endlich(e.rauschen, 0.0, 2.0);
    s.vel = endlich(e.vel, 0.0, 4.0);
    if tempo != 0.0 {
        let schritt_a = f64::from(tempo) * TICK as f64 / f64::from(da.hop.max(1));
        let schritt_b = f64::from(tempo) * TICK as f64 / f64::from(db.hop.max(1));
        s.kopf += schritt_a;
        s.kopf_b += schritt_b;
        let (na, nb) = (frames_a as f64, frames_b as f64);
        s.kopf = if ein.schleife { s.kopf.rem_euclid(na) } else { s.kopf.clamp(0.0, na - 1.0) };
        s.kopf_b = if ein.schleife { s.kopf_b.rem_euclid(nb) } else { s.kopf_b.clamp(0.0, nb - 1.0) };
    }
}
