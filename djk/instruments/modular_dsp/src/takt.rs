//! Block `takt` (type 65): the TAKT voice of the groove machines in one step, with its three LFOs.
//!
//! It computes exactly what the 321 node graph of `build_bar.py` computes, with the same structs and the same arithmetic in
//! the same operand order, so the output is bit for bit the same (tests/takt_leicht_gleich.rs). What it saves is the
//! interpreter: no slot copies, no per-node dispatch, the five samplers share ONE loaded file, and the knob-only selectors
//! run once per sample instead of once per voice.
//!
//! Branch skipping follows `zweige.rs` as it applies to this graph. A filter, shaper or fade state that sits in the exclusive
//! branch of a selector candidate runs only while a voice reads that candidate (the selected position, plus every candidate that
//! still has weight in a running fade) and starts from the reset state when it is read again. `eq`, `adsr` and `sampler` are
//! never skipped (`zweige::wirkung` is `None` for them). The groups, by candidate:
//!   od_pre_w.1 = od_pre | f_typ.0 = f_multi | f_typ.1 = f_ladder | f_typ.2 = f_legacy + f_leg_typ | f_typ.4 = kamm-
//!   f_typ.5 = kamm+ | od_post_w.2 = od_post. The candidates of src (one_w, grid_w, the slice sampler) carry no state: one_w and
//!   grid_w are hard switches (blende 0) and the rest is exact arithmetic, so skipping them could not be heard or measured.
//!
//! Every selector of this voice is driven by a knob only, so all voices hold the identical selector state: one `wahl::Stimme`
//! per selector serves all of them (`aktualisiere` once per sample, `mische` per voice). The knob inputs are read from voice 0.
//! No allocation, lock or I/O in `block`.
use crate::adsr::{Adsr, AdsrZeiten};
use crate::kamm::Kamm;
use crate::lfo::Lfo;
use crate::krume::Krume;
use crate::programm::{Spur, MAX_STIMMEN};
use crate::sampler::{Eingabe, Einstellung as SampEinst, NotenWahl, Sampler};
use crate::svf::Svf;
use crate::wahl::{Einstellung as WahlEinst, Stimme as Wahl, MAX_EIN};
use rb_dsp::MoogLadder as Ladder;
use saett_dsp::Adaa1;

/// The inputs of the block: the note (`hz`, `gate`, `trig`, `vel`), then the 45 knobs of `bau_takt.K` in knob order.
pub const EIN: [&str; 49] = [
    "hz", "gate", "trig", "vel", "src_mode", "play", "tune", "fine", "slice", "repitch", "src_lvl", "f_typ", "cut", "reso", "form",
    "f_tiefe", "base", "width", "f_a", "f_d", "f_s", "f_r", "a_a", "a_d", "a_s", "a_r", "vol", "pan", "vsens", "br", "srr", "od",
    "od_pos", "l1_tempo", "l1_welle", "l1_ziel", "l1_tiefe", "l2_tempo", "l2_welle", "l2_ziel", "l2_tiefe", "l3_tempo", "l3_welle",
    "l3_ziel", "l3_tiefe", "cut_lock", "reso_lock", "vol_lock", "pan_lock",
];
pub const EIN_ZAHL: usize = EIN.len();

const HZ: usize = 0;
const GATE: usize = 1;
const TRIG: usize = 2;
const VEL: usize = 3;
const SRC_MODE: usize = 4;
const PLAY: usize = 5;
const TUNE: usize = 6;
const FINE: usize = 7;
const SLICE: usize = 8;
const REPITCH: usize = 9;
const SRC_LVL: usize = 10;
const F_TYP: usize = 11;
const CUT: usize = 12;
const RESO: usize = 13;
const FORM: usize = 14;
const F_TIEFE: usize = 15;
const BASE: usize = 16;
const WIDTH: usize = 17;
const F_A: usize = 18;
const A_A: usize = 22;
const VOL: usize = 26;
const PAN: usize = 27;
const VSENS: usize = 28;
const BR: usize = 29;
const SRR: usize = 30;
const OD: usize = 31;
const OD_POS: usize = 32;
const CUT_LOCK: usize = 45;
const RESO_LOCK: usize = 46;
const VOL_LOCK: usize = 47;
const PAN_LOCK: usize = 48;
/// Index of `l1_tempo`; each LFO has tempo, wave, destination, depth in a row.
const L1: usize = 33;
/// Beats per period of the eight LFO speeds and the scale per destination (pitch, cutoff, reso, slice, br, od, pan, volume).
const LFO_BEATS: [f64; 8] = [0.125, 0.25, 0.5, 1.0, 2.0, 4.0, 8.0, 16.0];
const LFO_SKALA: [f64; 8] = [12.0, 48.0, 0.5, 8.0, 8.0, 24.0, 1.0, 1.0];

/// Constants of the graph: JSON numbers are f64 and become f32 by a cast (not by an f32 literal).
fn c(x: f64) -> f32 {
    x as f32
}

/// The LFO contributions of one voice at one sample, one per destination (summed and scaled as the graph does).
#[derive(Clone, Copy, Default)]
struct Mod {
    pitch: f32,
    cut: f32,
    reso: f32,
    slice: f32,
    br: f32,
    od: f32,
    pan: f32,
    vol: f32,
}

/// `add` node: `a + b + c + d` with the unconnected inputs 0.
#[inline(always)]
fn add2(a: f32, b: f32) -> f32 {
    a + b + 0.0 + 0.0
}
#[inline(always)]
fn add3(a: f32, b: f32, c: f32) -> f32 {
    a + b + c + 0.0
}

#[inline(always)]
fn endlich(x: f32) -> f32 {
    if x.is_finite() { x } else { 0.0 }
}

/// Candidates of a selector as the fixed array `Wahl` reads.
#[inline(always)]
fn kand<const N: usize>(a: [f32; N]) -> [f32; MAX_EIN] {
    let mut o = [0.0; MAX_EIN];
    o[..N].copy_from_slice(&a);
    o
}

/// Guard of an exclusive branch: whether it runs this sample, and whether it starts from the reset state.
#[inline(always)]
fn tor(lief: &mut bool, noetig: bool) -> (bool, bool) {
    if !noetig {
        *lief = false;
        return (false, false);
    }
    let neu = !*lief;
    *lief = true;
    (true, neu)
}

const GRUPPEN: usize = 7;
const G_OD_PRE: usize = 0;
const G_MULTI: usize = 1;
const G_LADDER: usize = 2;
const G_LEGACY: usize = 3;
const G_KAMM_MINUS: usize = 4;
const G_KAMM_PLUS: usize = 5;
const G_OD_POST: usize = 6;

/// One LFO of the voice: the speed, wave and destination selectors and the random-wave instances (one per speed and voice).
struct LfoZug {
    tempo: Wahl,
    /// the wave selector of each speed: runs only while the speed is read, starts from the reset state when it is read again
    welle: [Wahl; 8],
    lief: [bool; 8],
    ziel: Wahl,
    zufall: Vec<[Lfo; 8]>,
    /// the held random value of each instance as the last `bei_phase` call returned it
    halt: Vec<[f32; 8]>,
    /// the beat phase of each speed in the previous sample, and the number of voices whose instances were current then
    /// (an instance below `aktuell` has the phase `t_alt` as far as the wrap test goes; its own `phase` is only written at a wrap)
    t_alt: [f32; 8],
    aktuell: usize,
}

impl LfoZug {
    fn neu(stimmen: usize) -> Self {
        LfoZug {
            tempo: Wahl::default(),
            welle: [Wahl::default(); 8],
            lief: [true; 8],
            ziel: Wahl::default(),
            zufall: (0..stimmen).map(|i| std::array::from_fn(|_| Lfo::neu(i))).collect(),
            halt: vec![[0.0; 8]; stimmen],
            t_alt: [0.0; 8],
            aktuell: 0,
        }
    }

    /// Back to the state of a fresh `neu`, without allocating (the random-wave Vec keeps its buffer).
    fn zuruecksetzen(&mut self) {
        self.tempo = Wahl::default();
        self.welle = [Wahl::default(); 8];
        self.lief = [true; 8];
        self.ziel = Wahl::default();
        for (i, reihe) in self.zufall.iter_mut().enumerate() {
            *reihe = std::array::from_fn(|_| Lfo::neu(i));
        }
        self.halt.iter_mut().for_each(|h| *h = [0.0; 8]);
        self.t_alt = [0.0; 8];
        self.aktuell = 0;
    }
}

/// Wave `form` 0..3 at the phase `t` (the arithmetic of `Lfo::welle`; the random wave 4 is the held value).
#[inline(always)]
fn lfo_welle(t: f32, form: usize) -> f32 {
    match form {
        0 => (std::f32::consts::TAU * t).sin(),
        1 => 1.0 - 4.0 * (t - 0.5).abs(),
        2 => 2.0 * t - 1.0,
        _ => if t < 0.5 { 1.0 } else { -1.0 },
    }
}

/// Phase of a beat clock LFO of `beats` per period at the host beat (the `lfo` step with `versatz` 0, `einmal` off).
#[inline(always)]
fn lfo_phase(beat: f64, beats: f64) -> f32 {
    ((beat - 0.0) / beats).rem_euclid(1.0) as f32
}

pub struct Takt {
    stimmen: usize,
    daten: Box<[f32]>,
    grenzen: Option<Box<[usize]>>,
    pegel: f32,
    /// one, one looped, grid, grid looped, slice
    e_samp: [SampEinst; 5],
    // settings of the selectors
    e_rev: WahlEinst,
    e_src: WahlEinst,
    e_od: WahlEinst,
    e_typ: WahlEinst,
    e_leg: WahlEinst,
    e_morph3: WahlEinst,
    e_klemme: WahlEinst,
    e_lfo_tempo: WahlEinst,
    e_lfo_welle: WahlEinst,
    e_lfo_ziel: WahlEinst,
    // selector states (identical in all voices, see the module comment)
    rev: Wahl,
    schleife: Wahl,
    src: Wahl,
    od_pre_w: Wahl,
    f_typ_w: Wahl,
    f_leg_typ: Wahl,
    od_post_w: Wahl,
    lfo: [LfoZug; 3],
    /// `lief` of each branch group: it ran in the previous sample
    lief: [bool; GRUPPEN],
    // per voice state
    f_env: [Adsr; MAX_STIMMEN],
    amp_env: [Adsr; MAX_STIMMEN],
    samp: [[Sampler; MAX_STIMMEN]; 5],
    br: [Krume; MAX_STIMMEN],
    srr: [Krume; MAX_STIMMEN],
    bw_hp: [Svf; MAX_STIMMEN],
    bw_lp: [Svf; MAX_STIMMEN],
    od_pre: [Adaa1; MAX_STIMMEN],
    od_post: [Adaa1; MAX_STIMMEN],
    f_multi: [Svf; MAX_STIMMEN],
    f_ladder: [Ladder; MAX_STIMMEN],
    reso_glatt: Spur,
    f_legacy: [Svf; MAX_STIMMEN],
    kamm_minus: Vec<Kamm>,
    kamm_plus: Vec<Kamm>,
    eq: Box<crate::eq::EqBlock>,
    /// `[f, g, q]` of the four bands when no value is given: the `eq` defaults
    eq_vorgabe: [[f32; 3]; 4],
}

fn eq_frei(name: &str) -> f32 {
    crate::eq::FREI.iter().find(|(n, _)| *n == name).map(|(_, v)| *v).unwrap_or(0.0)
}

impl Takt {
    /// `stimmen` voices; `daten` the stereo frames of the one sample file; `grenzen` the slice table of the SLICE mode (none: the
    /// whole file is one slice); `grund` the root frequency of all five players; `pegel` the fixed output gain.
    pub fn neu(stimmen: usize, sr: f32, daten: Box<[f32]>, grenzen: Option<Box<[usize]>>, grund: f32, pegel: f32) -> Self {
        let samp = |scheiben, schleife| SampEinst { grund, scheiben, schleife };
        let hart = |n, norm, morph, blende| WahlEinst::neu(n, norm, morph, blende, sr);
        Takt {
            stimmen,
            daten,
            grenzen,
            pegel,
            e_samp: [samp(1, false), samp(1, true), samp(16, false), samp(16, true), samp(1, false)],
            e_rev: hart(4, false, false, 0.0),
            e_src: hart(3, false, false, 5.0),
            e_od: hart(3, false, false, 5.0),
            e_typ: hart(6, false, false, 5.0),
            e_leg: hart(2, true, false, 5.0),
            e_morph3: hart(3, true, true, 5.0),
            e_klemme: hart(2, true, true, 5.0),
            e_lfo_tempo: hart(8, false, false, 5.0),
            e_lfo_welle: hart(5, false, false, 5.0),
            e_lfo_ziel: hart(8, false, false, 5.0),
            rev: Wahl::default(),
            schleife: Wahl::default(),
            src: Wahl::default(),
            od_pre_w: Wahl::default(),
            f_typ_w: Wahl::default(),
            f_leg_typ: Wahl::default(),
            od_post_w: Wahl::default(),
            lfo: std::array::from_fn(|_| LfoZug::neu(stimmen)),
            lief: [true; GRUPPEN],
            f_env: [Adsr::default(); MAX_STIMMEN],
            amp_env: [Adsr::default(); MAX_STIMMEN],
            samp: [[Sampler::default(); MAX_STIMMEN]; 5],
            br: [Krume::default(); MAX_STIMMEN],
            srr: [Krume::default(); MAX_STIMMEN],
            bw_hp: [Svf::default(); MAX_STIMMEN],
            bw_lp: [Svf::default(); MAX_STIMMEN],
            od_pre: [Adaa1::default(); MAX_STIMMEN],
            od_post: [Adaa1::default(); MAX_STIMMEN],
            f_multi: [Svf::default(); MAX_STIMMEN],
            f_ladder: [Ladder::default(); MAX_STIMMEN],
            reso_glatt: [0.0; MAX_STIMMEN],
            f_legacy: [Svf::default(); MAX_STIMMEN],
            kamm_minus: (0..stimmen).map(|_| Kamm::neu(sr)).collect(),
            kamm_plus: (0..stimmen).map(|_| Kamm::neu(sr)).collect(),
            eq: Box::new(crate::eq::EqBlock::neu(sr, [1, 0, 0, 0], [0; 4])),
            eq_vorgabe: std::array::from_fn(|b| ["f", "g", "q"].map(|n| eq_frei(&format!("{n}{}", b + 1)))),
        }
    }

    /// The state of the translated start (plug-in reset, rescue): what `neu` builds, data and settings stay.
    pub fn zuruecksetzen(&mut self) {
        let stimmen = self.stimmen;
        self.rev = Wahl::default();
        self.schleife = Wahl::default();
        self.src = Wahl::default();
        self.od_pre_w = Wahl::default();
        self.f_typ_w = Wahl::default();
        self.f_leg_typ = Wahl::default();
        self.od_post_w = Wahl::default();
        for z in &mut self.lfo {
            z.zuruecksetzen();
        }
        self.lief = [true; GRUPPEN];
        self.f_env = [Adsr::default(); MAX_STIMMEN];
        self.amp_env = [Adsr::default(); MAX_STIMMEN];
        self.samp = [[Sampler::default(); MAX_STIMMEN]; 5];
        self.br = [Krume::default(); MAX_STIMMEN];
        self.srr = [Krume::default(); MAX_STIMMEN];
        self.bw_hp = [Svf::default(); MAX_STIMMEN];
        self.bw_lp = [Svf::default(); MAX_STIMMEN];
        self.od_pre = [Adaa1::default(); MAX_STIMMEN];
        self.od_post = [Adaa1::default(); MAX_STIMMEN];
        self.f_multi = [Svf::default(); MAX_STIMMEN];
        self.f_ladder = [Ladder::default(); MAX_STIMMEN];
        self.reso_glatt = [0.0; MAX_STIMMEN];
        self.f_legacy = [Svf::default(); MAX_STIMMEN];
        self.kamm_minus.iter_mut().take(stimmen).for_each(|k| k.zuruecksetzen());
        self.kamm_plus.iter_mut().take(stimmen).for_each(|k| k.zuruecksetzen());
        self.eq.zuruecksetzen();
    }

    /// The state a branch group starts from when it is read again.
    fn gruppe_zuruecksetzen(&mut self, g: usize) {
        match g {
            G_OD_PRE => self.od_pre = [Adaa1::default(); MAX_STIMMEN],
            G_MULTI => self.f_multi = [Svf::default(); MAX_STIMMEN],
            G_LADDER => {
                self.f_ladder = [Ladder::default(); MAX_STIMMEN];
                self.reso_glatt = [0.0; MAX_STIMMEN];
            }
            G_LEGACY => {
                self.f_legacy = [Svf::default(); MAX_STIMMEN];
                self.f_leg_typ = Wahl::default();
            }
            G_KAMM_MINUS => self.kamm_minus.iter_mut().for_each(|k| k.zuruecksetzen()),
            G_KAMM_PLUS => self.kamm_plus.iter_mut().for_each(|k| k.zuruecksetzen()),
            _ => self.od_post = [Adaa1::default(); MAX_STIMMEN],
        }
    }

    /// `clamp(x, 0, 1)` as the graph does it: a morph selector between 0 and 1.
    #[inline(always)]
    fn klemme01(&self, x: f32) -> f32 {
        Wahl::default().prozess(&self.e_klemme, &kand([0.0, 1.0]), x)
    }

    /// The three LFOs of one sample: what the `lfo` steps, the selectors and the `add` and `mul` nodes of the graph give, per voice.
    ///
    /// Only the speed the speed selector reads (and any speed still fading out) is evaluated; inside it only the waves the wave
    /// selector reads. The random instances see the phase only at a wrap (a falling phase), where the graph draws; the
    /// held value is kept in between, so a draw lands where the graph has it. An LFO of depth 0 gives the zeros the graph gives and moves all its selectors on.
    fn lfos(&mut self, ein: &[Spur; EIN_ZAHL], n: usize, beat: f64) -> [Mod; MAX_STIMMEN] {
        let mut summe = [[[0.0f32; 3]; 8]; MAX_STIMMEN];
        let t: [f32; 8] = std::array::from_fn(|d| lfo_phase(beat, LFO_BEATS[d]));
        for l in 0..3 {
            let b = L1 + 4 * l;
            let (tempo_k, welle_k, ziel_k, tiefe) = (ein[b][0], ein[b + 1][0], ein[b + 2][0], ein[b + 3][0]);
            let z = &mut self.lfo[l];
            z.tempo.aktualisiere(&self.e_lfo_tempo, tempo_k);
            z.ziel.aktualisiere(&self.e_lfo_ziel, ziel_k);
            let braucht = z.tempo.braucht(8);
            let mit_wert = tiefe != 0.0;
            let mut y = [[0.0f32; MAX_STIMMEN]; 8];
            for d in 0..8 {
                let (laeuft, neu) = tor(&mut z.lief[d], (braucht >> d) & 1 == 1);
                if neu {
                    z.welle[d] = Wahl::default();
                }
                // The random instances see the phase only at a wrap (t falls below the previous phase) or when a voice becomes
                // current again; elsewhere `bei_phase` would only store the phase and return the held value.
                let umlauf = t[d] < z.t_alt[d];
                for i in n..z.aktuell {
                    z.zufall[i][d].phase_nur_takt(z.t_alt[d]); // a voice that leaves keeps the phase it had
                }
                for i in 0..n {
                    if i >= z.aktuell {
                        z.halt[i][d] = z.zufall[i][d].bei_phase(t[d], 4);
                    } else if umlauf {
                        z.zufall[i][d].phase_nur_takt(z.t_alt[d]); // bring the stored phase up to the previous sample first
                        z.halt[i][d] = z.zufall[i][d].bei_phase(t[d], 4);
                    }
                }
                let mut halt = [0.0f32; MAX_STIMMEN];
                for i in 0..n {
                    halt[i] = z.halt[i][d];
                }
                if !laeuft {
                    continue;
                }
                z.welle[d].aktualisiere(&self.e_lfo_welle, welle_k);
                if !mit_wert {
                    continue;
                }
                let bw = z.welle[d].braucht(5);
                for i in 0..n {
                    let k: [f32; 5] = std::array::from_fn(|w| match (bw >> w) & 1 {
                        0 => 0.0,
                        _ if w == 4 => halt[i],
                        _ => lfo_welle(t[d], w),
                    });
                    y[d][i] = z.welle[d].mische(&self.e_lfo_welle, &kand(k));
                }
            }
            z.t_alt = t;
            z.aktuell = n;
            if !mit_wert {
                continue;
            }
            let bz = z.ziel.braucht(8);
            for i in 0..n {
                let sig = z.tempo.mische(&self.e_lfo_tempo, &kand(std::array::from_fn::<f32, 8, _>(|d| y[d][i])));
                let skal = sig * tiefe;
                for dz in 0..8 {
                    if (bz >> dz) & 1 == 1 {
                        let mut k = [0.0f32; 8];
                        k[dz] = skal;
                        summe[i][dz][l] = z.ziel.mische(&self.e_lfo_ziel, &k);
                    }
                }
            }
        }
        let mut m = [Mod::default(); MAX_STIMMEN];
        for i in 0..n {
            let s: [f32; 8] = std::array::from_fn(|dz| add3(summe[i][dz][0], summe[i][dz][1], summe[i][dz][2]) * c(LFO_SKALA[dz]));
            m[i] = Mod { pitch: s[0], cut: s[1], reso: s[2], slice: s[3], br: s[4], od: s[5], pan: s[6], vol: s[7] };
        }
        m
    }

    /// One sample of all voices: left and right output per voice (voices >= `n` stay 0). `beat` is the host beat (for the LFOs).
    #[allow(clippy::too_many_arguments)]
    pub fn block(&mut self, ein: &[Spur; EIN_ZAHL], n: usize, beat: f64, sr: f32, k_reso: f32) -> (Spur, Spur) {
        let n = n.min(self.stimmen);
        let k = |j: usize| ein[j][0];
        let (src_mode, play, tune, fine, slice, repitch, src_lvl) = (k(SRC_MODE), k(PLAY), k(TUNE), k(FINE), k(SLICE), k(REPITCH), k(SRC_LVL));
        let (f_typ, cut, form, f_tiefe, base, width) = (k(F_TYP), k(CUT), k(FORM), k(F_TIEFE), k(BASE), k(WIDTH));
        let (br, srr, od, od_pos) = (k(BR), k(SRR), k(OD), k(OD_POS));
        let (reso_k, reso_lock, cut_lock) = (k(RESO), k(RESO_LOCK), k(CUT_LOCK));
        let (vol, vol_lock, vsens, pan_k, pan_lock) = (k(VOL), k(VOL_LOCK), k(VSENS), k(PAN), k(PAN_LOCK));
        let zeiten = |a: usize| AdsrZeiten { a: k(a), d: k(a + 1), s: k(a + 2), r: k(a + 3) };
        let (zf, za) = (zeiten(F_A), zeiten(A_A));

        // --- the selectors and the branch guards (what the `WahlVor` and `Zweig` steps do), before any voice runs
        let rev = self.rev.prozess(&self.e_rev, &kand([0.0, 1.0, 0.0, 1.0]), play);
        let schleife = self.schleife.prozess(&self.e_rev, &kand([0.0, 0.0, 1.0, 1.0]), play);
        self.src.aktualisiere(&self.e_src, src_mode);
        self.od_pre_w.aktualisiere(&self.e_od, od_pos);
        self.f_typ_w.aktualisiere(&self.e_typ, f_typ);
        self.od_post_w.aktualisiere(&self.e_od, od_pos);
        let b_pre = self.od_pre_w.braucht(3);
        let b_typ = self.f_typ_w.braucht(6);
        let b_post = self.od_post_w.braucht(3);
        let noetig = [(b_pre >> 1) & 1, b_typ & 1, (b_typ >> 1) & 1, (b_typ >> 2) & 1, (b_typ >> 4) & 1, (b_typ >> 5) & 1, (b_post >> 2) & 1];
        let mut laeuft = [false; GRUPPEN];
        for g in 0..GRUPPEN {
            let (l, neu) = tor(&mut self.lief[g], noetig[g] == 1);
            if neu {
                self.gruppe_zuruecksetzen(g);
            }
            laeuft[g] = l;
        }
        if laeuft[G_LEGACY] {
            self.f_leg_typ.aktualisiere(&self.e_leg, form);
        }

        let lfo_mod = self.lfos(ein, n, beat);

        // --- loop 1: up to the base-width filter and the cutoff, per voice
        let mut bw = [0.0f32; MAX_STIMMEN];
        let mut cut_hz = [0.0f32; MAX_STIMMEN];
        let mut reso = [0.0f32; MAX_STIMMEN];
        let mut od_drive = [0.0f32; MAX_STIMMEN];
        let mut amp_e = [0.0f32; MAX_STIMMEN];
        for i in 0..n {
            let lfo = lfo_mod[i];
            let (hz, gate, trig) = (ein[HZ][i], ein[GATE][i], ein[TRIG][i]);
            let (g_an, t_an) = (gate > 0.5, trig > 0.5);
            let f_env = self.f_env[i].prozess(g_an, t_an, &zf, sr);
            amp_e[i] = self.amp_env[i].prozess(g_an, t_an, &za, sr);
            // pitch
            let p_st = add2(tune, lfo.pitch);
            let p_hz = hz * ((p_st + fine * 0.01) / 12.0).exp2();
            let p_rate = p_hz * repitch;
            // the five samplers, all run in every sample
            let slice_pos = add2(slice, lfo.slice);
            let fein_st = fine * c(0.01);
            let halb = add3(tune, fein_st, lfo.pitch);
            let mut m = [0.0f32; 5];
            for s in 0..5 {
                let x = match s {
                    0 | 1 => Eingabe { hz: p_rate, trig, gate, scheibe: 0.0, rueck: rev },
                    2 | 3 => Eingabe { hz: p_rate, trig, gate, scheibe: slice_pos, rueck: rev },
                    _ => Eingabe { hz, trig, gate, scheibe: 0.0, rueck: 0.0 },
                };
                let (l, r) = if s == 4 {
                    let w = NotenWahl { tempo: repitch, halb, ausklang_ms: 5.0 };
                    self.samp[s][i].prozess_mit(&self.daten, &self.e_samp[s], self.grenzen.as_deref(), Some(w), sr, x)
                } else {
                    self.samp[s][i].prozess_mit(&self.daten, &self.e_samp[s], None, None, sr, x)
                };
                m[s] = add2(l, r) * c(0.5);
            }
            let one_w = endlich(if schleife == 1.0 { m[1] } else { m[0] });
            let grid_w = endlich(if schleife == 1.0 { m[3] } else { m[2] });
            let src = self.src.mische(&self.e_src, &kand([one_w, grid_w, m[4]]));
            let src_l = src * src_lvl;
            // bit reduction, overdrive pre, sample-rate reduction
            let bits = add2(br, lfo.br);
            let bits = if bits.is_finite() { bits } else { 12.0 };
            let br_y = self.br[i].prozess(src_l, bits, 48000.0, sr);
            od_drive[i] = add2(od, lfo.od);
            let pre = if laeuft[G_OD_PRE] {
                self.od_pre[i].verarbeite(br_y as f64 * 10f64.powf(od_drive[i].clamp(-40.0, 40.0) as f64 / 20.0)) as f32
            } else {
                0.0
            };
            let od_pre_w = self.od_pre_w.mische(&self.e_od, &kand([br_y, pre, br_y]));
            let rate = if srr.is_finite() { srr } else { 26040.0 };
            let srr_y = self.srr[i].prozess(od_pre_w, 24.0, rate, sr);
            // base-width filter: high-pass, then low-pass
            let (_, _, hp) = self.bw_hp[i].prozess(srr_y, base, 0.0, false, sr);
            let (tp, _, _) = self.bw_lp[i].prozess(hp, width, 0.0, false, sr);
            bw[i] = tp;
            // cutoff and reso
            let env_st = (f_env * f_tiefe) * 48.0;
            let cut_st = add3(env_st, lfo.cut, cut_lock);
            cut_hz[i] = cut * ((cut_st + 0.0 * 0.01) / 12.0).exp2();
            reso[i] = self.klemme01(add3(reso_k, reso_lock, lfo.reso));
        }

        // --- the equaliser: a sum point over the voices, always runs, result in voice 0 only
        let (mut sl, mut sr_) = (0.0f32, 0.0f32);
        for v in 0..n {
            sl += bw[v] + 0.0;
            sr_ += bw[v] + 0.0;
        }
        let eq_g = add2(form * 48.0, -24.0);
        let eq_q = add2(c(0.3), reso[0] * 12.0);
        let mut p = self.eq_vorgabe; // bands 2..4 have no input: their values are the defaults
        p[0] = [cut_hz[0], eq_g, eq_q];
        let (eq_l, _) = self.eq.prozess(sl, sr_, &p, &self.eq_vorgabe);

        // --- loop 2: the filter machine, overdrive post, amp and pan
        let (mut l_aus, mut r_aus) = ([0.0f32; MAX_STIMMEN], [0.0f32; MAX_STIMMEN]);
        for i in 0..n {
            let lfo = lfo_mod[i];
            let (x, cu, re) = (bw[i], cut_hz[i], reso[i]);
            let f_morph = if laeuft[G_MULTI] {
                let (t, b, h) = self.f_multi[i].prozess(x, cu, re, true, sr);
                self.morph3(t, b, h, form)
            } else {
                0.0
            };
            let f_ladder = if laeuft[G_LADDER] {
                self.reso_glatt[i] += (re.clamp(0.0, 1.0) - self.reso_glatt[i]) * k_reso;
                self.f_ladder[i].prozess(x, cu, self.reso_glatt[i], sr)
            } else {
                0.0
            };
            let f_leg = if laeuft[G_LEGACY] {
                let (t, _, h) = self.f_legacy[i].prozess(x, cu, re, false, sr);
                self.f_leg_typ.mische(&self.e_leg, &kand([t, h]))
            } else {
                0.0
            };
            let kamm_m = if laeuft[G_KAMM_MINUS] { self.kamm_minus[i].prozess(x, cu, re * c(-0.98), form, 1.0) } else { 0.0 };
            let kamm_p = if laeuft[G_KAMM_PLUS] { self.kamm_plus[i].prozess(x, cu, re * c(0.98), form, 1.0) } else { 0.0 };
            let eq_i = if i == 0 { eq_l } else { 0.0 };
            let f_typ_y = self.f_typ_w.mische(&self.e_typ, &kand([f_morph, f_ladder, f_leg, eq_i, kamm_m, kamm_p]));
            let post = if laeuft[G_OD_POST] {
                self.od_post[i].verarbeite(f_typ_y as f64 * 10f64.powf(od_drive[i].clamp(-40.0, 40.0) as f64 / 20.0)) as f32
            } else {
                0.0
            };
            let od_post_w = self.od_post_w.mische(&self.e_od, &kand([f_typ_y, f_typ_y, post]));
            // amp: envelope x volume x velocity x LFO volume x fixed gain
            let vel_g = add3(1.0, vsens * -1.0, ein[VEL][i] * vsens);
            let vol_g = vol * vol_lock;
            let gain_l = add2(1.0, lfo.vol * c(0.5)) * self.pegel;
            let gain = ((amp_e[i] * vol_g) * vel_g) * gain_l;
            let out = od_post_w * gain;
            // pan: clamped to -1..1, 0.7071 at the centre
            let pan_n = self.klemme01(add2(add3(pan_k, pan_lock, lfo.pan) * c(0.5), c(0.5)));
            let pan = add2(pan_n * 2.0, -1.0);
            let gl = add2(1.0, pan * -1.0) * c(0.7071);
            let gr = add2(1.0, pan) * c(0.7071);
            l_aus[i] = out * gl;
            r_aus[i] = out * gr;
        }
        (l_aus, r_aus)
    }

    /// The morph selector `f_morph` over the three outputs of the multi-mode filter (no state).
    #[inline(always)]
    fn morph3(&self, t: f32, b: f32, h: f32, form: f32) -> f32 {
        Wahl::default().prozess(&self.e_morph3, &kand([t, b, h]), form)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eingangsnamen_stehen_an_den_stellen_der_konstanten() {
        for (j, name) in [(HZ, "hz"), (GATE, "gate"), (TRIG, "trig"), (VEL, "vel"), (SRC_MODE, "src_mode"), (PLAY, "play"), (TUNE, "tune"),
            (FINE, "fine"), (SLICE, "slice"), (REPITCH, "repitch"), (SRC_LVL, "src_lvl"), (F_TYP, "f_typ"), (CUT, "cut"), (RESO, "reso"),
            (FORM, "form"), (F_TIEFE, "f_tiefe"), (BASE, "base"), (WIDTH, "width"), (F_A, "f_a"), (A_A, "a_a"), (VOL, "vol"), (PAN, "pan"),
            (VSENS, "vsens"), (BR, "br"), (SRR, "srr"), (OD, "od"), (OD_POS, "od_pos"), (CUT_LOCK, "cut_lock"), (RESO_LOCK, "reso_lock"),
            (VOL_LOCK, "vol_lock"), (PAN_LOCK, "pan_lock")] {
            assert_eq!(EIN[j], name);
        }
        assert_eq!((EIN[F_A + 3], EIN[A_A + 3]), ("f_r", "a_r"));
    }

    #[test]
    fn lfo_wellen_wie_im_lfo_block() {
        for form in 0..4usize {
            for k in 0..=1000 {
                let t = k as f32 / 1000.0 * 0.9999;
                let mut l = Lfo::neu(0);
                assert_eq!(lfo_welle(t, form).to_bits(), l.bei_phase(t, form as u8).to_bits(), "form {form} t {t}");
            }
        }
    }

    #[test]
    fn konstanten_wie_im_graph() {
        // the f32 literal and the cast of the JSON number agree here, so the hand written `0.01` of `Transponiere` matches the graph's
        assert_eq!(0.01f32, c(0.01));
    }
}
