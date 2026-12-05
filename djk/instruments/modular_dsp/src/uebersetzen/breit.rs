//! The wide entry of the translator: a graph that asks for 17..=32 voices becomes a program that runs 32 lanes wide. Everything
//! up to 16 voices stays the 16-lane program of today (`Programm`), so a graph that never asked for more pays nothing.
use super::{baue, Fehler};
use crate::programm::{Programm, MAX_STIMMEN};
use serde::Deserialize;
use std::path::Path;

/// The widest program the engine builds: the grand piano with the pedal down (24 notes) and its release samples need it.
pub const MAX_STIMMEN_BREIT: usize = 32;

/// A translated program of either width. The wide one is boxed at translation time: its step table is about twice the size of
/// the narrow one, and the owner (the core's `CypherBk`) holds one value of the same size either way. Dispatch is one `match`
/// per call (`je_breite!`), never per voice.
pub enum Breite {
    Schmal(Programm),
    Breit(Box<Programm<MAX_STIMMEN_BREIT>>),
}

/// Only the voice count of a graph, read ahead of the translation to pick the width.
#[derive(Deserialize)]
struct Kopf {
    stimmen: Option<usize>,
}

/// Like `uebersetze_mit_wurzel`, but a graph may ask for up to `MAX_STIMMEN_BREIT` voices: 1..=16 voices give `Schmal` (the very
/// program `uebersetze_mit_wurzel` gives), 17..=32 give `Breit`. More than 32, and 0, is `Fehler::Stimmen`. A graph that does not
/// even parse, or that names no voice count (8 by default), goes the narrow way and fails or loads exactly as it does there.
pub fn uebersetze_breit_mit_wurzel(json: &str, sr: f32, wurzel: Option<&Path>) -> Result<Breite, Fehler> {
    let stimmen = serde_json::from_str::<Kopf>(json).ok().and_then(|k| k.stimmen).unwrap_or(0);
    if stimmen <= MAX_STIMMEN {
        baue::<MAX_STIMMEN>(json, sr, wurzel).map(Breite::Schmal)
    } else {
        baue::<MAX_STIMMEN_BREIT>(json, sr, wurzel).map(|p| Breite::Breit(Box::new(p)))
    }
}

/// `je_breite!(ausdruck, p => koerper)` evaluates `koerper` with `p` bound to the program (a shared reference) of either width;
/// `je_breite!(mut ausdruck, p => koerper)` binds a mutable reference. `ausdruck` is a place of type `Breite`. The body is
/// compiled twice, once per width, and must give the same type in both. Behind a `&mut Breite` write `*b` as the place.
#[macro_export]
macro_rules! je_breite {
    (mut $e:expr, $p:ident => $koerper:expr) => {
        match &mut $e {
            $crate::Breite::Schmal($p) => $koerper,
            $crate::Breite::Breit($p) => $koerper,
        }
    };
    ($e:expr, $p:ident => $koerper:expr) => {
        match &$e {
            $crate::Breite::Schmal($p) => $koerper,
            $crate::Breite::Breit($p) => $koerper,
        }
    };
}
