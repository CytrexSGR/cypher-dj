//! Prüfen und Übersetzen: JSON → `Programm`. Reihenfolge topologisch über die Kanten ohne Verzögerung, bei Gleichstand
//! nach Knoten-ID (Spec E3: dasselbe JSON ergibt immer dieselbe Reihenfolge). Ein Kreis ohne Verzögerungskante ist ein
//! Fehler, keine stille Auflösung (Spec E1). Ein unverbundener Eingang liest den gleichnamigen festen Wert des Knotens,
//! fehlt der, 0. Makros sind vorher aufgelöst (`makro::aufloesen`).
//! `hall` ist Cypher Hall (hall_dsp) als Summenpunkt, Strukturwerte fest (Slice 4a).
//! `delay` ist ein Echo (echo.rs) als Summenpunkt; feste Zeit liest Thiran, verbundene Lagrange (Slice 4b).
//! `limiter`, `gate` und `komp` sind Summenpunkte (Slice 4c); die Latenz des Limiters läuft beim Übersetzen den Graphen
//! entlang (`Programm::latenz`).
//! `leitung` verzögert je Stimme; die Kante in `leitung.x` gilt immer als verzögert, darum darf ein Kreis durch eine
//! Leitung laufen (Slice 4f).
//! `eingang` liefert das Host-Audio (Effekt-Graph, S3c), nur in Stimme 0.
use crate::adsr::Adsr;
use crate::chorus::Chorus;
use crate::echo::Echo;
use crate::faltung::Faltung;
use crate::format::{Graph, PaulaPlatz, FORMATE};
use crate::gate::Gate;
use crate::krume::Krume;
use crate::leitung::Leitung;
use crate::level_match::{LevelMatch, Settings as MatchSettings};
use crate::lfo::Lfo;
use crate::sh::Sh;
use crate::mseg::{Mseg, MsegSatz};
use crate::folger::Folger;
use crate::limiter::{vorlauf, Limiter};
use crate::osz::{Osz, Rauschen, Sinus};
use crate::phaser::Phaser;
use crate::programm::{Programm, Quelle, Schritt, MAX_STIMMEN, REGLER};
use crate::sampler::{karte_datei, lade_datei, Daten, Einstellung, Sampler, ZonenTabelle};
use crate::roehre::{Roehre, RoehrenSatz, BIAS_MAX, BIAS_MIN};
use crate::svf::Svf;
use crate::allpass::Allpass;
use crate::kreuz::Kreuz;
use crate::lfsr::Lfsr;
use crate::paula::{Bank as PaulaBank, Platz as PaulaPlatz2, PlatzEinst, Stimme as PaulaStimme};
use crate::sem::Sem;
use crate::diode::Diode;
use crate::vocoder::Vocoder;
use crate::wavetable::{Stimme as WtStimme, TABELLEN};
use crate::resonator::{Satz, Stimme as RsStimme, SAETZE};
use crate::saite::{Stimme as SaStimme, ANREGER, KOERPER};
use rb_dsp::MoogLadder as Ladder; // the "ladder" block stays the Moog-type W1 ladder; rb_dsp::Ladder is now the TB-303 diode ladder
use saett_dsp::Adaa1;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

#[derive(Debug, Clone, PartialEq)]
pub enum Fehler {
    Format(String),
    FalschesFormat(String),
    Stimmen(usize),
    DoppelteId(String),
    UnbekannteArt { knoten: String, art: String },
    UnbekannterWert { knoten: String, wert: String },
    FehlenderWert { knoten: String, wert: String },
    /// Wert ist nicht endlich (z. B. 1e39 wird als f32 unendlich)
    UnendlicherWert { knoten: String, wert: String },
    /// "knoten.port" ohne Punkt
    Adresse(String),
    UnbekannterKnoten(String),
    UnbekannterPort(String),
    MehrfachEingang(String),
    /// nur 0 oder 1 erlaubt
    Verzoegerung(String),
    MehrereNoten,
    /// höchstens ein Knoten `eingang`
    MehrereEingaenge,
    /// ID leer oder mit '.' oder '/'
    Id(String),
    /// Wert außerhalb seines Bereichs
    Wert { knoten: String, wert: String, grund: &'static str },
    UnbekannterMakro { knoten: String, makro: String },
    /// `note`, `ausgang` oder ein Makro im Makro
    MakroInhalt { makro: String, knoten: String, art: String },
    /// Schlüssel in `regler_namen` außerhalb "1".."8"
    ReglerName(String),
    KeinAusgang,
    /// sample file of a `sampler` node unusable (S10): name rule, size, content, missing sample root
    Datei { knoten: String, grund: String },
    /// zone table of a `sampler` node unusable (sample player stage 2a): `wert` names the zone (counted from 0) and the field,
    /// e.g. `zonen[3].lo`, or just `zonen` for the table as a whole
    Zonen { knoten: String, wert: String, grund: String },
    /// die Knoten-IDs, die im Kreis hängen oder hinter ihm liegen (sortiert)
    Schleife(Vec<String>),
    /// slot of the `modulation` array unusable (format /3): `slot` counts from 0, `feld` is the field, `grund` the reason
    Modulation { slot: usize, feld: String, grund: String },
}

impl std::fmt::Display for Fehler {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { write!(f, "{self:?}") }
}

mod arten;
mod breit;
mod pruefen;
pub use arten::{ArtDef, ARTEN};
pub use pruefen::hall_vorgabe;
pub use breit::{uebersetze_breit_mit_wurzel, Breite, MAX_STIMMEN_BREIT};
use pruefen::{ganz, pruefe_grenzen, pruefe_plaetze, zonen_fehler};

/// Arts whose node carries a `datei` (a file in the sample root, read at translation).
const MIT_DATEI: [&str; 3] = ["sampler", "faltung", "takt"];


fn teile(adr: &str) -> Result<(&str, &str), Fehler> { adr.split_once('.').ok_or_else(|| Fehler::Adresse(adr.to_string())) }

pub fn uebersetze(json: &str, sr: f32) -> Result<Programm, Fehler> { uebersetze_mit_wurzel(json, sr, None) }

/// Like `uebersetze`, with a sample root for `sampler` nodes: the files `wurzel/<datei>` are read here, at translation, never
/// in the run (S10, D3). Without a root a sampler graph is an error (`Fehler::Datei`), there is no hidden default path.
pub fn uebersetze_mit_wurzel(json: &str, sr: f32, wurzel: Option<&Path>) -> Result<Programm, Fehler> {
    baue::<MAX_STIMMEN>(json, sr, wurzel)
}

/// Like `uebersetze`, for a program that runs `N` voices wide: `uebersetze_mit_wurzel` is this with `N = MAX_STIMMEN`.
#[doc(hidden)]
pub fn uebersetze_breite<const N: usize>(json: &str, sr: f32, wurzel: Option<&Path>) -> Result<Programm<N>, Fehler> {
    baue::<N>(json, sr, wurzel)
}

/// The translation itself, generic over the lane width: a graph asks for 1..=`N` voices.
pub(crate) fn baue<const N: usize>(json: &str, sr: f32, wurzel: Option<&Path>) -> Result<Programm<N>, Fehler> {
    let g = Graph::lies(json).map_err(Fehler::Format)?;
    if !FORMATE.contains(&g.format.as_str()) {
        return Err(Fehler::FalschesFormat(g.format));
    }
    if !g.modulation.is_empty() && g.format != "baukasten/3" {
        return Err(Fehler::Modulation { slot: 0, feld: "format".to_string(), grund: format!("a graph with modulation needs format baukasten/3, not {}", g.format) });
    }
    let g = crate::makro::aufloesen(g)?;
    let mut regler_namen = Vec::new();
    for (nr, name) in &g.regler_namen {
        match nr.parse::<usize>() {
            Ok(n) if (1..=REGLER).contains(&n) && nr == &n.to_string() => regler_namen.push((n, name.clone())),
            _ => return Err(Fehler::ReglerName(nr.clone())),
        }
    }
    if g.stimmen == 0 || g.stimmen > N {
        return Err(Fehler::Stimmen(g.stimmen));
    }
    // Knoten: ID eindeutig, Art bekannt, Werte vollständig und ohne Fremde
    let mut art_von: BTreeMap<&str, &ArtDef> = BTreeMap::new();
    for k in &g.knoten {
        let def = ARTEN.iter().find(|a| a.art == k.art)
            .ok_or_else(|| Fehler::UnbekannteArt { knoten: k.id.clone(), art: k.art.clone() })?;
        if art_von.insert(k.id.as_str(), def).is_some() {
            return Err(Fehler::DoppelteId(k.id.clone()));
        }
        let erlaubt = |w: &str| def.werte.contains(&w) || def.ein.contains(&w) || def.frei.iter().any(|(f, _)| *f == w);
        if let Some(w) = k.werte.keys().find(|w| !erlaubt(w.as_str())) {
            return Err(Fehler::UnbekannterWert { knoten: k.id.clone(), wert: w.clone() });
        }
        if let Some((w, _)) = k.werte.iter().find(|(_, v)| !v.is_finite()) {
            return Err(Fehler::UnendlicherWert { knoten: k.id.clone(), wert: w.clone() });
        }
        if let Some(w) = def.werte.iter().find(|w| !k.werte.contains_key(**w)) {
            return Err(Fehler::FehlenderWert { knoten: k.id.clone(), wert: w.to_string() });
        }
        let w = |n: &str| k.werte.get(n).copied().or_else(|| def.frei.iter().find(|(f, _)| *f == n).map(|(_, v)| *v)).unwrap_or(0.0);
        let falsch = |wert: &str, grund| Err(Fehler::Wert { knoten: k.id.clone(), wert: wert.to_string(), grund });
        if k.datei.is_some() && !MIT_DATEI.contains(&def.art) && def.art != "granular" {
            return falsch("datei", "datei is only allowed on sampler, faltung and granular");
        }
        if MIT_DATEI.contains(&def.art) && k.datei.is_none() {
            return Err(Fehler::FehlenderWert { knoten: k.id.clone(), wert: "datei".to_string() });
        }
        let n_dateien = k.dateien.as_ref().map_or(0, |d| d.len()) as f32;
        if k.dateien.is_some() && def.art != "phoenix" {
            return falsch("dateien", "dateien is only allowed on phoenix");
        }
        if def.art == "phoenix" {
            match &k.dateien {
                None => return Err(Fehler::FehlenderWert { knoten: k.id.clone(), wert: "dateien".to_string() }),
                Some(d) if d.is_empty() || d.len() > crate::phoenix::MAX_DATEIEN => return falsch("dateien", "1..8 files"),
                Some(_) => {}
            }
        }
        if let Some(sp) = &k.spektren {
            if def.art != "wavetable" {
                return falsch("spektren", "spektren is only allowed on wavetable");
            }
            if let Err(grund) = crate::wavetable::pruefe_spektren(sp) {
                return falsch("spektren", grund);
            }
            if w("tabelle") != 0.0 {
                return falsch("spektren", "spektren replaces tabelle: tabelle must be absent or 0");
            }
        }
        if k.zeilen.is_some() && def.art != "matrix" {
            return falsch("zeilen", "zeilen is only allowed on matrix");
        }
        if k.spalten.is_some() && def.art != "matrix" {
            return falsch("spalten", "spalten is only allowed on matrix");
        }
        if k.stifte.is_some() && def.art != "matrix" {
            return falsch("stifte", "stifte is only allowed on matrix");
        }
        if def.art == "matrix" {
            match &k.zeilen {
                None => return Err(Fehler::FehlenderWert { knoten: k.id.clone(), wert: "zeilen".to_string() }),
                Some(z) => if let Err(grund) = crate::matrix::pruefe_namen(z) { return falsch("zeilen", grund); },
            }
            match &k.spalten {
                None => return Err(Fehler::FehlenderWert { knoten: k.id.clone(), wert: "spalten".to_string() }),
                Some(s) => if let Err(grund) = crate::matrix::pruefe_namen(s) { return falsch("spalten", grund); },
            }
            if let Some(st) = &k.stifte {
                if let Err(grund) = crate::matrix::pruefe_stifte(st) {
                    return falsch("stifte", grund);
                }
            }
            if g.knoten.iter().filter(|n| n.art == "matrix").count() > 1 {
                return falsch("art", "at most one matrix per graph");
            }
        }
        if k.grenzen.is_some() && def.art != "sampler" && def.art != "takt" {
            return falsch("grenzen", "grenzen is only allowed on sampler and takt");
        }
        if k.grenzen.is_some() && k.werte.contains_key("scheiben") {
            return falsch("scheiben", "grenzen replaces scheiben: scheiben must be absent");
        }
        if let Some(g) = &k.grenzen {
            if let Err(grund) = pruefe_grenzen(g, None) {
                return falsch("grenzen", grund);
            }
        }
        if let Some(z) = &k.zonen {
            if def.art != "sampler" {
                return falsch("zonen", "zonen is only allowed on sampler");
            }
            if k.grenzen.is_some() {
                return falsch("grenzen", "zonen replaces grenzen: grenzen must be absent");
            }
            if k.werte.contains_key("scheiben") {
                return falsch("scheiben", "zonen replaces scheiben: scheiben must be absent");
            }
            if w("noten_wahl") == 1.0 {
                return falsch("noten_wahl", "zonen excludes noten_wahl 1");
            }
            if w("schleife") == 1.0 {
                return falsch("schleife", "zonen excludes schleife 1");
            }
            if !(0.0..=500.0).contains(&w("loop_blende")) {
                return falsch("loop_blende", "0..500 ms");
            }
            for (feld, bis, einheit) in [("taste_blende", 24.0, "0..24 keys"), ("vel_blende", 127.0, "0..127 steps"), ("frei_halte", 60.0, "0..60 s")] {
                if !(0.0..=bis).contains(&w(feld)) {
                    return falsch(feld, einheit);
                }
            }
            if let Err(e) = ZonenTabelle::neu_mit(z, None, w("loop_blende") as f64) {
                return Err(zonen_fehler(&k.id, e));
            }
        } else {
            for feld in ["loop_blende", "taste_blende", "vel_blende", "frei_halte"] {
                if k.werte.contains_key(feld) {
                    return falsch(feld, "this value is only allowed with zonen (zone mode)");
                }
            }
        }
        if k.plaetze.is_some() && def.art != "paula" {
            return falsch("plaetze", "plaetze is only allowed on paula");
        }
        if def.art == "paula" {
            let Some(p) = &k.plaetze else {
                return Err(Fehler::FehlenderWert { knoten: k.id.clone(), wert: "plaetze".to_string() });
            };
            if let Err((wert, grund)) = pruefe_plaetze(p) {
                return Err(Fehler::Wert { knoten: k.id.clone(), wert, grund });
            }
        }
        match def.art {
            "sampler" | "takt" if !(20.0..=2000.0).contains(&w("grund")) => return falsch("grund", "20..2000 Hz"),
            "takt" if !(0.0..=4.0).contains(&w("pegel")) => return falsch("pegel", "0..4"),
            "sampler" if !ganz(w("scheiben"), 1.0, 64.0) => return falsch("scheiben", "integer 1..64"),
            "sampler" if !ganz(w("schleife"), 0.0, 1.0) => return falsch("schleife", "0 or 1"),
            "sampler" if !ganz(w("noten_wahl"), 0.0, 1.0) => return falsch("noten_wahl", "0 or 1"),
            "sampler" if w("noten_wahl") == 1.0 && w("schleife") == 1.0 => return falsch("schleife", "noten_wahl 1 needs schleife 0"),
            "regler" if !ganz(w("nr"), 1.0, REGLER as f32) => return falsch("nr", "1..64"),
            "regler" if !ganz(w("log"), 0.0, 1.0) => return falsch("log", "0 or 1"),
            "regler" if !ganz(w("rastet"), 0.0, 1.0) => return falsch("rastet", "0 or 1"),
            "regler" if !(0.0..=1.0).contains(&w("vorgabe")) => return falsch("vorgabe", "0..1"),
            "regler" if !w("mitte").is_nan() && w("vorgabe") != 0.5 => return falsch("mitte", "needs vorgabe 0.5"),
            "regler" if !w("mitte").is_nan() && w("log") == 1.0 && !(w("min") > 0.0) => return falsch("mitte", "with log needs min > 0"),
            "regler" if !w("mitte").is_nan() && !((w("min") < w("mitte") && w("mitte") < w("max")) || (w("max") < w("mitte") && w("mitte") < w("min"))) =>
                return falsch("mitte", "strictly between min and max"),
            "regler" if w("log") == 1.0 && !(w("min") > 0.0 && w("max") > 0.0) => return falsch("min", "log needs min > 0 and max > 0"),
            "lfo" if !ganz(w("form"), 0.0, 14.0) =>
                return falsch("form", "0 sine, 1 triangle, 2 rise, 3 square, 4 random, 5 fall, 6 fall3, 7 mix3, 8 rise3, 9 noise, 10 duck, 11 duck_weich, 12 chop4, 13 chop4_fall, 14 kurve"),
            "lfo" if !ganz(w("spiegel"), 0.0, 1.0) => return falsch("spiegel", "0 or 1"),
            "lfo" if !ganz(w("neustart"), 0.0, 1.0) => return falsch("neustart", "0 or 1"),
            "lfo" if !(0.0..=256.0).contains(&w("takt")) => return falsch("takt", "0..256 beats"),
            "lfo" if !(0.0..=4096.0).contains(&w("versatz")) => return falsch("versatz", "0..4096 beats"),
            "lfo" if !ganz(w("einmal"), 0.0, 1.0) => return falsch("einmal", "0 or 1"),
            // offset and one-shot are defined against the host beat; a free-running lfo has none
            // (a wired `takt` carries its value at run time, so the rule is for a fixed `takt` of 0 without an edge)
            "lfo" if w("takt") == 0.0 && (w("versatz") != 0.0 || w("einmal") == 1.0) && !g.kanten.iter().any(|e| e.nach == format!("{}.takt", k.id)) =>
                return falsch("takt", "versatz and einmal need takt > 0"),
            "lfo" if !(0.0..=1.0).contains(&w("phase")) => return falsch("phase", "0..1 of a period"),
            "lfo" if !ganz(w("taktneustart"), 0.0, 1.0) => return falsch("taktneustart", "0 or 1"),
            "lfo" if !ganz(w("bl"), 0.0, 1.0) => return falsch("bl", "0 or 1"),
            "sh" if !(0.0..=256.0).contains(&w("takt")) => return falsch("takt", "0..256 beats"),
            "sh" if !(0.0..=crate::sh::GLATT_MAX_MS).contains(&w("glatt")) => return falsch("glatt", "0..10000 ms"),
            "drift" if !(0.0..=crate::drift::MAX_RATE).contains(&w("rate")) => return falsch("rate", "0..20 Hz"),
            "drift" if !(0.0..=1.0).contains(&w("fest")) => return falsch("fest", "0..1"),
            "drift" if !ganz(w("saat"), 0.0, 65_535.0) => return falsch("saat", "integer 0..65535"),
            "jitter" if !(crate::jitter::MIN_RATE..=crate::jitter::MAX_RATE).contains(&w("rate")) => return falsch("rate", "0.01..20 Hz"),
            "jitter" if !(0.0..=crate::jitter::MAX_CT).contains(&w("ct")) => return falsch("ct", "0..100 cents"),
            "jitter" if !(0.0..=crate::jitter::MAX_DB).contains(&w("db")) => return falsch("db", "0..12 dB"),
            "jitter" if !ganz(w("saat"), 0.0, 65_535.0) => return falsch("saat", "integer 0..65535"),
            "mangler" if !ganz(w("saat"), 0.0, 65_535.0) => return falsch("saat", "integer 0..65535"),
            "folger" if !(0.0..=10_000.0).contains(&w("an")) => return falsch("an", "0..10000 ms"),
            "folger" if !(0.0..=10_000.0).contains(&w("ab")) => return falsch("ab", "0..10000 ms"),
            "mseg" if !ganz(w("stufen"), 1.0, 8.0) => return falsch("stufen", "integer 1..8"),
            "mseg" if !ganz(w("halt"), 0.0, w("stufen")) => return falsch("halt", "integer 0..stufen (0 = no sustain stage)"),
            "mseg" if !ganz(w("von"), 0.0, w("stufen")) => return falsch("von", "integer 0..stufen (0 = no loop)"),
            "mseg" if !ganz(w("bis"), 0.0, w("stufen")) => return falsch("bis", "integer 0..stufen"),
            "mseg" if w("von") > 0.0 && w("bis") < w("von") => return falsch("bis", "a loop needs von <= bis"),
            "mseg" if w("von") > 0.0 && w("halt") != 0.0 => return falsch("halt", "a loop replaces the sustain stage: halt must be 0 with von > 0"),
            "mseg" if w("von") == 0.0 && w("bis") != 0.0 => return falsch("bis", "bis needs von > 0"),
            "mseg" if (1..=8).any(|i| !(0.0..=1.0).contains(&w(&format!("p{i}")))) => return falsch("p1..p8", "level 0..1"),
            "mseg" if (1..=8).any(|i| !(0.0..=60.0).contains(&w(&format!("t{i}")))) => return falsch("t1..t8", "time 0..60 s"),
            "mseg" if (1..=8).any(|i| !(-1.0..=1.0).contains(&w(&format!("k{i}")))) => return falsch("k1..k8", "curve -1..1"),
            "delay" if !(0.0..=16.0).contains(&w("takt")) => return falsch("takt", "0..16 beats"),
            "hall" if !ganz(w("rahmen"), 0.0, 4.0) => return falsch("rahmen", "0..4 (512 .. 8192)"),
            "hall" if !(w("decay") > 0.0 && w("decay") <= 30.0) => return falsch("decay", "> 0 and <= 30 seconds"),
            "hall" if !(5.0..=200.0).contains(&w("groesse")) => return falsch("groesse", "5..200 ms"),
            "hall" if !(0.0..=250.0).contains(&w("pre")) => return falsch("pre", "0..250 ms"),
            "hall" if !(0.0..=1.0).contains(&w("frueh")) => return falsch("frueh", "0..1"),
            "hall" if !(0.0..=1.0).contains(&w("breite")) => return falsch("breite", "0..1"),
            "hall" if !(0.05..=4.0).contains(&w("tief")) => return falsch("tief", "0.05..4"),
            "hall" if !(0.05..=4.0).contains(&w("hoch")) => return falsch("hoch", "0.05..4"),
            "delay" if !(10.0..=4000.0).contains(&w("max")) => return falsch("max", "10..4000 ms"),
            // nur ein ausdrücklicher Wert; mit Kante gilt die Vorgabe 375 nicht und `max` darf kleiner sein (Plan-Review)
            "delay" if !ganz(w("zeit_beats"), 0.0, 1.0) => return falsch("zeit_beats", "0 or 1"),
            // with zeit_beats the value `zeit` is in beats; the Echo clamps every time to 1 ms ..= max
            "delay" if w("zeit_beats") == 0.0 && k.werte.contains_key("zeit") && !(1.0..=w("max")).contains(&w("zeit")) => return falsch("zeit", "1 ms ..= max"),
            "delay" if !(0.0..=crate::echo::FB_MAX).contains(&w("fb")) => return falsch("fb", "0..0.98"),
            "delay" if !(0.0..=1.0).contains(&w("mix")) => return falsch("mix", "0..1"),
            "delay" if !(w("daempf") == 0.0 || (200.0..=20_000.0).contains(&w("daempf"))) => return falsch("daempf", "0 off or 200..20000 Hz"),
            "delay" if !(0.0..=2000.0).contains(&w("tief")) => return falsch("tief", "0 off or 0..2000 Hz"),
            "delay" if !(0.0..=1.0).contains(&w("breite")) => return falsch("breite", "0..1"),
            "delay" if !(0.0..=2000.0).contains(&w("glatt")) => return falsch("glatt", "0..2000 ms"),
            "delay" if !ganz(w("pingpong"), 0.0, 1.0) => return falsch("pingpong", "0 or 1"),
            "limiter" if !(-24.0..=0.0).contains(&w("decke")) => return falsch("decke", "-24..0 dBFS"),
            "limiter" if !(0.5..=5.0).contains(&w("vorlauf")) => return falsch("vorlauf", "0.5..5 ms"),
            "limiter" if !(1.0..=1000.0).contains(&w("release")) => return falsch("release", "1..1000 ms"),
            "leitung" if !(1.0..=2000.0).contains(&w("max")) => return falsch("max", "1..2000 ms"),
            "leitung" if !(0.0..=2000.0).contains(&w("glatt")) => return falsch("glatt", "0..2000 ms"),
            // key inputs take edges only: a value would be silently ignored (S9, D1)
            "gate" | "komp" if k.werte.contains_key("kl") || k.werte.contains_key("kr") => return falsch("kl", "key inputs take edges only"),
            "gate" if !(-90.0..=0.0).contains(&w("schwelle")) => return falsch("schwelle", "-90..0 dBFS"),
            "gate" if !(0.0..=24.0).contains(&w("hyst")) => return falsch("hyst", "0..24 dB"),
            "gate" if !(0.0..=120.0).contains(&w("tiefe")) => return falsch("tiefe", "0..120 dB"),
            "gate" if !(0.1..=100.0).contains(&w("attack")) => return falsch("attack", "0.1..100 ms"),
            "gate" if !(1.0..=5000.0).contains(&w("release")) => return falsch("release", "1..5000 ms"),
            "komp" if !(-60.0..=0.0).contains(&w("schwelle")) => return falsch("schwelle", "-60..0 dBFS"),
            "komp" if !(1.0..=20.0).contains(&w("ratio")) => return falsch("ratio", "1..20"),
            "komp" if !(0.0..=24.0).contains(&w("knie")) => return falsch("knie", "0..24 dB"),
            "komp" if !(0.1..=200.0).contains(&w("attack")) => return falsch("attack", "0.1..200 ms"),
            "komp" if !(5.0..=2000.0).contains(&w("release")) => return falsch("release", "5..2000 ms"),
            "komp" if !(-12.0..=24.0).contains(&w("makeup")) => return falsch("makeup", "-12..24 dB"),
            "komp" if !(0.0..=1.0).contains(&w("mix")) => return falsch("mix", "0..1"),
            "komp" if !(w("schp") == 0.0 || (20.0..=500.0).contains(&w("schp"))) => return falsch("schp", "0 off or 20..500 Hz"),
            "komp" if !ganz(w("match"), 0.0, 1.0) => return falsch("match", "0 or 1"),
            "komp" if !(-24.0..=24.0).contains(&w("margin")) => return falsch("margin", "-24..24 dB"),
            "komp" if !(1.0..=2000.0).contains(&w("window")) => return falsch("window", "1..2000 ms"),
            "komp" if !(1.0..=5000.0).contains(&w("ref_window")) => return falsch("ref_window", "1..5000 ms"),
            "komp" if !(0.0..=20_000.0).contains(&w("ref_hold")) => return falsch("ref_hold", "0..20000 ms"),
            "komp" if !(0.0..=36.0).contains(&w("boost")) => return falsch("boost", "0..36 dB"),
            "eq" if !(1..=4).all(|i| ganz(w(&format!("t{i}")), 0.0, 6.0)) => return falsch("t1..t4", "integer 0..6 (0 off, 1 bell, 2 low shelf, 3 high shelf, 4 notch, 5 high-pass, 6 low-pass)"),
            "eq" if !(1..=4).all(|i| ganz(w(&format!("s{i}")), 0.0, 3.0)) => return falsch("s1..s4", "integer 0..3 (12, 24, 36, 48 dB/oct)"),
            "eq" if !(1..=4).all(|i| (10.0..=22_000.0).contains(&w(&format!("f{i}")))) => return falsch("f1..f4", "10..22000 Hz"),
            "eq" if !(1..=4).all(|i| (-24.0..=24.0).contains(&w(&format!("g{i}")))) => return falsch("g1..g4", "-24..24 dB"),
            "eq" if !(1..=4).all(|i| (0.1..=18.0).contains(&w(&format!("q{i}")))) => return falsch("q1..q4", "0.1..18"),
            "fdn" if !(0.0..=1.0).contains(&w("mix")) => return falsch("mix", "0..1"),
            "fdn" if !(0.1..=60.0).contains(&w("decay")) => return falsch("decay", "0.1..60 s"),
            "fdn" if !(0.25..=4.0).contains(&w("groesse")) => return falsch("groesse", "0.25..4"),
            "fdn" if !(500.0..=20_000.0).contains(&w("hoch")) => return falsch("hoch", "500..20000 Hz"),
            "fdn" if !(0.25..=2.0).contains(&w("tief")) => return falsch("tief", "0.25..2"),
            "fdn" if !(0.0..=1.0).contains(&w("mod")) => return falsch("mod", "0..1"),
            "fdn" if !(0.0..=500.0).contains(&w("pre")) => return falsch("pre", "0..500 ms"),
            "fdn" if !ganz(w("freeze"), 0.0, 1.0) => return falsch("freeze", "0 or 1"),
            "fdn" if !(0.0..=1.0).contains(&w("breite")) => return falsch("breite", "0..1"),
            "fdn" if !(0.25..=4.0).contains(&w("max_groesse")) => return falsch("max_groesse", "0.25..4"),
            "rueckwaerts" if !(20.0..=8000.0).contains(&w("max")) => return falsch("max", "20..8000 ms"),
            "rueckwaerts" if !(20.0..=w("max")).contains(&w("zeit")) => return falsch("zeit", "20 ms ..= max"),
            "rueckwaerts" if !(0.0..=crate::rueckwaerts::FB_MAX).contains(&w("fb")) => return falsch("fb", "0..0.95"),
            "rueckwaerts" if !(0.0..=1.0).contains(&w("mix")) => return falsch("mix", "0..1"),
            "pan" if !(-1.0..=1.0).contains(&w("pan")) => return falsch("pan", "-1..1"),
            "pan" if !(0.0..=2.0).contains(&w("breite")) => return falsch("breite", "0..2"),
            "multitap" if !(1.0..=64.0).contains(&w("taps")) => return falsch("taps", "1..64"),
            "multitap" if !(w("max") >= 10.0) => return falsch("max", "at least 10 ms (values above 10000 are clamped)"),
            "multitap" if k.werte.contains_key("laenge") && !(10.0..=w("max").min(10_000.0)).contains(&w("laenge")) => return falsch("laenge", "10 ms ..= max"),
            "multitap" if !(-1.0..=1.0).contains(&w("spread")) => return falsch("spread", "-1..1"),
            "multitap" if !(-1.0..=1.0).contains(&w("taper")) => return falsch("taper", "-1..1"),
            "multitap" if !(0.0..=1.0).contains(&w("breite")) => return falsch("breite", "0..1"),
            "multitap" if !(0.0..=crate::multitap::FB_MAX).contains(&w("fb")) => return falsch("fb", "0..0.95"),
            "multitap" if !(0.0..=1.0).contains(&w("mix")) => return falsch("mix", "0..1"),
            "multitap" if !(0.0..=2000.0).contains(&w("glatt")) => return falsch("glatt", "0..2000 ms"),
            "kennlinie" if k.werte.contains_key("kl") || k.werte.contains_key("kr") => return falsch("kl", "key inputs take edges only"),
            "kennlinie" if !(-3.0..=2.0).contains(&w("funktion")) => return falsch("funktion", "-3..2"),
            "kennlinie" if !(-60.0..=0.0).contains(&w("schwelle")) => return falsch("schwelle", "-60..0 dBFS"),
            "kennlinie" if !(0.0..=crate::kennlinie::KNIE_MAX).contains(&w("knie")) => return falsch("knie", "0..24 dB"),
            "kennlinie" if !(0.1..=200.0).contains(&w("attack")) => return falsch("attack", "0.1..200 ms"),
            "kennlinie" if !(5.0..=2000.0).contains(&w("release")) => return falsch("release", "5..2000 ms"),
            "kennlinie" if !(1.0..=40.0).contains(&w("daempf_max")) => return falsch("daempf_max", "1..40 dB"),
            "kennlinie" if !(0.0..=30.0).contains(&w("gain_max")) => return falsch("gain_max", "0..30 dB"),
            "kennlinie" if !ganz(w("key"), 0.0, 1.0) => return falsch("key", "0 or 1"),
            "feder" if !(1.0..=3.0).contains(&w("federn")) => return falsch("federn", "1..3"),
            "feder" if !(0.2..=10.0).contains(&w("decay")) => return falsch("decay", "0.2..10 s"),
            "feder" if !(0.0..=1.0).contains(&w("spannung")) => return falsch("spannung", "0..1"),
            "feder" if !(500.0..=16_000.0).contains(&w("hoch")) => return falsch("hoch", "500..16000 Hz"),
            "feder" if !(20.0..=1000.0).contains(&w("tief")) => return falsch("tief", "20..1000 Hz"),
            "feder" if !(0.0..=1.0).contains(&w("mix")) => return falsch("mix", "0..1"),
            "feder" if !(0.3..=0.8).contains(&w("chirp")) => return falsch("chirp", "0.3..0.8"),
            "feder" if !(0.0..=8.0).contains(&w("nass")) => return falsch("nass", "0..8"),
            "chorus" if !ganz(w("modus"), 0.0, 3.0) => return falsch("modus", "0 off, 1 = I, 2 = II, 3 = I+II"),
            "phaser" if !(ganz(w("stufen"), 2.0, 12.0) && w("stufen") % 2.0 == 0.0) => return falsch("stufen", "even integer 2..12"),
            "phaser" if !(w("tief") > 0.0 && w("tief") < w("hoch") && w("hoch") < sr * 0.5) => return falsch("tief", "0 < tief < hoch < sr/2"),
            "vocoder" if !(0.5..=100.0).contains(&w("attack")) => return falsch("attack", "0.5..100 ms"),
            "vocoder" if !(5.0..=1000.0).contains(&w("release")) => return falsch("release", "5..1000 ms"),
            "vocoder" if w("pole") != 2.0 && w("pole") != 4.0 => return falsch("pole", "2 or 4"),
            // the 6 kHz sibilance high-pass needs fc < 0.45 * sr, the top band centre is 5 kHz
            "vocoder" if sr < 13_000.0 => return falsch("sr", "sample rate >= 13 kHz"),
            "faltung" if !(0.0..=1.0).contains(&w("mix")) => return falsch("mix", "0..1"),
            "faltung" if !(0.0..=250.0).contains(&w("pre")) => return falsch("pre", "0..250 ms"),
            "faltung" if !(1.0..=2000.0).contains(&w("laenge_max")) => return falsch("laenge_max", "1..2000 ms"),
            // IR files are 48 kHz frames and are never resampled: a resampled IR would silently change the sound
            "faltung" if sr != 48_000.0 => return falsch("sr", "faltung needs 48 kHz (IR files are 48 kHz frames)"),
            "roehre" if !ganz(w("stufen"), 1.0, 2.0) => return falsch("stufen", "1 or 2"),
            "roehre" if !(BIAS_MIN as f32..=BIAS_MAX as f32).contains(&w("bias")) => return falsch("bias", "-3..-0.5 volts"),
            "diode" if !(-40.0..=60.0).contains(&w("antrieb")) => return falsch("antrieb", "-40..60 dB"),
            "diode" if !(0.0..=1.0).contains(&w("bass")) => return falsch("bass", "0..1"),
            "svf" if w("pole") != 2.0 && w("pole") != 4.0 => return falsch("pole", "2 or 4"),
            "chaos" if !(crate::chaos::MIN_RATE..=crate::chaos::MAX_RATE).contains(&w("rate")) => return falsch("rate", "0.01..50"),
            "chaos" if !ganz(w("form"), 0.0, 1.0) => return falsch("form", "0 Lorenz, 1 Roessler"),
            "chaos" if !ganz(w("saat"), 0.0, 65_535.0) => return falsch("saat", "integer 0..65535"),
            "schieber" if !(-crate::schieber::MAX_HZ..=crate::schieber::MAX_HZ).contains(&w("hz")) => return falsch("hz", "-2000..2000 Hz"),
            "allpass" if w("ordnung") != 1.0 && w("ordnung") != 2.0 => return falsch("ordnung", "1 or 2"),
            "paula" if !(4000.0..=48_000.0).contains(&w("quellrate")) => return falsch("quellrate", "4000..48000 Hz"),
            "paula" if !ganz(w("bits"), 4.0, 16.0) => return falsch("bits", "integer 4..16"),
            "tonhoehe" if !(-24.0..=24.0).contains(&w("st")) => return falsch("st", "-24..24 semitones"),
            "tonhoehe" if !(-100.0..=100.0).contains(&w("cent")) => return falsch("cent", "-100..100 cent"),
            "tonhoehe" if !(crate::tonhoehe::FENSTER_MIN..=crate::tonhoehe::FENSTER_MAX).contains(&w("fenster")) => return falsch("fenster", "10..200 ms"),
            "tonhoehe" if !(0.0..=1.0).contains(&w("mix")) => return falsch("mix", "0..1"),
            "tonhoehe" if !(w("koepfe") == 2.0 || w("koepfe") == 4.0) => return falsch("koepfe", "2 or 4"),
            "tonhoehe" if !ganz(w("deglitch"), 0.0, 1.0) => return falsch("deglitch", "0 or 1"),
            "lfsr" if !ganz(w("kurz"), 0.0, 1.0) => return falsch("kurz", "0 or 1"),
            "notenwahl" if !(1..=8).all(|i| ganz(w(&format!("n{i}")), -1.0, 127.0)) => return falsch("n1..n8", "integer -1..127"),
            "funktion" if !(crate::funktion::ZEIT_MIN as f32..=crate::funktion::ZEIT_MAX as f32).contains(&w("steigen")) => return falsch("steigen", "0.0001..60 s"),
            "funktion" if !(crate::funktion::ZEIT_MIN as f32..=crate::funktion::ZEIT_MAX as f32).contains(&w("fallen")) => return falsch("fallen", "0.0001..60 s"),
            "funktion" if !(-1.0..=1.0).contains(&w("form")) => return falsch("form", "-1..1"),
            "funktion" if !(-8.0..=8.0).contains(&w("tempo")) => return falsch("tempo", "-8..8 octaves"),
            "lpg" if !(0.0..=1.5).contains(&w("cv")) => return falsch("cv", "0..1.5"),
            "lpg" if !(-1.5..=1.5).contains(&w("versatz")) => return falsch("versatz", "-1.5..1.5"),
            "lpg" if !(0.0..=2.0).contains(&w("modus")) => return falsch("modus", "0 low-pass, 1 both, 2 VCA"),
            "lpg" if !(0.1..=10.0).contains(&w("abkling")) => return falsch("abkling", "0.1..10"),
            "lpg" if !(0.0..=1.0).contains(&w("reso")) => return falsch("reso", "0..1"),
            "kreuz" if w("baender") != 2.0 && w("baender") != 3.0 => return falsch("baender", "2 or 3"),
            "sem" if !(0.0..=1.0).contains(&w("reso")) => return falsch("reso", "0..1"),
            "sem" if !(0.0..=1.0).contains(&w("form")) => return falsch("form", "0 low-pass, 0.5 notch, 1 high-pass"),
            "phoenix" if !(0.0..=1.0).contains(&w("pos")) => return falsch("pos", "0..1"),
            "phoenix" if !(-2.0..=2.0).contains(&w("tempo")) => return falsch("tempo", "-2..2 frames per output time"),
            "phoenix" if !(0.0..=2.0).contains(&w("rauschen")) => return falsch("rauschen", "0..2"),
            "phoenix" if !(-1.0..=1.0).contains(&w("kipp")) => return falsch("kipp", "-1..1"),
            "phoenix" if !(0.0..=1.0).contains(&w("morph")) => return falsch("morph", "0..1"),
            "phoenix" if !(-1.0..=1.0).contains(&w("spreiz")) => return falsch("spreiz", "-1..1"),
            "phoenix" if !ganz(w("klang"), 0.0, 7.0) || w("klang") >= n_dateien => {
                return falsch("klang", "integer 0..7 and below the number of dateien")
            }
            "phoenix" if !ganz(w("klang_b"), 0.0, 7.0) || w("klang_b") >= n_dateien => {
                return falsch("klang_b", "integer 0..7 and below the number of dateien")
            }
            "phoenix" if w("grund") != 0.0 && !(20.0..=2000.0).contains(&w("grund")) => return falsch("grund", "0 (take f0_ref) or 20..2000 Hz"),
            "phoenix" if !(0.0..=20_000.0).contains(&w("ausklang")) => return falsch("ausklang", "0..20000 ms"),
            "phoenix" if !ganz(w("schleife"), 0.0, 1.0) => return falsch("schleife", "0 or 1"),
            "phoenix" if !ganz(w("teiltoene"), 1.0, 64.0) => return falsch("teiltoene", "integer 1..64"),
            // LOWLINE blocks (stromsvf.rs, rchuelle.rs, subpumpe.rs, klemme.rs)
            "stromsvf" if !(0.0..=1.0).contains(&w("pos")) => return falsch("pos", "0..1"),
            "stromsvf" if !(0.0..=1.0).contains(&w("reso")) => return falsch("reso", "0..1"),
            "stromsvf" if !(0.0..=1.0).contains(&w("kurve")) => return falsch("kurve", "0..1"),
            "stromsvf" if !ganz(w("modus"), 0.0, 1.0) => return falsch("modus", "0 low-pass, 1 band-pass"),
            "stromsvf" | "klemme" if ![1.0, 2.0, 4.0].contains(&w("os")) => return falsch("os", "1, 2 or 4"),
            "rchuelle" if !(w("tau") > 0.0) => return falsch("tau", "> 0 seconds"),
            "rchuelle" if !ganz(w("modus"), 0.0, 1.0) => return falsch("modus", "0 ASR (VCA), 1 decay only (filter)"),
            "subpumpe" if !(0.0..=1.0).contains(&w("pegel")) => return falsch("pegel", "0..1"),
            "subpumpe" if !ganz(w("doppel"), 0.0, 1.0) => return falsch("doppel", "0 or 1"),
            "klemme" if !(0.0..=1.0).contains(&w("mix")) => return falsch("mix", "0..1"),
            "klemme" if !(w("pegel_ein") > 0.0) => return falsch("pegel_ein", "> 0"),
            "klemme" if !(w("knie") > 0.0) => return falsch("knie", "> 0"),
            "klemme" if !(w("gain") > 0.0) => return falsch("gain", "> 0"),
            "klemme" if !(-24.0..=0.0).contains(&w("anpass")) => return falsch("anpass", "-24..0 dB"),
            // RAWLINE blocks (akzentkreis.rs, schwarm.rs, dreiband.rs, dichte.rs)
            "akzentkreis" if !(0.0..=1.0).contains(&w("akzent")) => return falsch("akzent", "0..1"),
            "akzentkreis" if !(w("decay") > 0.0 && w("decay") <= 60.0) => return falsch("decay", "> 0 and <= 60 seconds"),
            "akzentkreis" if !(w("acc_decay") > 0.0 && w("acc_decay") <= 60.0) => return falsch("acc_decay", "> 0 and <= 60 seconds"),
            "akzentkreis" if !(0.0..=1.0).contains(&w("sweep")) => return falsch("sweep", "0..1"),
            "akzentkreis" if !(0.0..=10.0).contains(&w("attack")) => return falsch("attack", "0..10 seconds"),
            "akzentkreis" if !(0.0..=64.0).contains(&w("torzeit")) => return falsch("torzeit", "0..64"),
            "akzentkreis" if !(0.0..=1.0).contains(&w("slide")) => return falsch("slide", "0..1"),
            "akzentkreis" if !ganz(w("takt"), 0.0, 1.0) => return falsch("takt", "0 seconds or 1 beats"),
            "schwarm" if !ganz(w("stimmen"), 1.0, 7.0) => return falsch("stimmen", "integer 1..7"),
            "schwarm" if !(0.0..=50.0).contains(&w("verstimmung")) => return falsch("verstimmung", "0..50 cent"),
            "schwarm" if !(0.0..=1.0).contains(&w("breite")) => return falsch("breite", "0..1"),
            "schwarm" if !(0.0..=1.0).contains(&w("pegel")) => return falsch("pegel", "0..1"),
            "schwarm" if !ganz(w("retrig"), 0.0, 1.0) => return falsch("retrig", "0 or 1"),
            "schwarm" if !ganz(w("saat"), 0.0, 65_535.0) => return falsch("saat", "integer 0..65535"),
            "dreiband" if !(-12.0..=24.0).contains(&w("eingang")) => return falsch("eingang", "-12..24 dB"),
            "dreiband" if !(0.0..=1.0).contains(&w("resonator")) => return falsch("resonator", "0..1"),
            "dreiband" if !(0.0..=1.0).contains(&w("charakter")) => return falsch("charakter", "0..1"),
            "dreiband" if !(20.0..=0.45 * sr).contains(&w("kante1")) => return falsch("kante1", "20 Hz..0.45 * sample rate"),
            "dreiband" if !(20.0..=0.45 * sr).contains(&w("kante2")) => return falsch("kante2", "20 Hz..0.45 * sample rate"),
            "dreiband" if !(0.0..=36.0).contains(&w("an1")) => return falsch("an1", "0..36 dB"),
            "dreiband" if !(0.0..=36.0).contains(&w("an2")) => return falsch("an2", "0..36 dB"),
            "dreiband" if !(0.0..=36.0).contains(&w("an3")) => return falsch("an3", "0..36 dB"),
            "dreiband" if !(-15.0..=15.0).contains(&w("g1")) => return falsch("g1", "-15..15 dB"),
            "dreiband" if !(-15.0..=15.0).contains(&w("g2")) => return falsch("g2", "-15..15 dB"),
            "dreiband" if !(-15.0..=15.0).contains(&w("g3")) => return falsch("g3", "-15..15 dB"),
            "dreiband" if !ganz(w("solo"), 0.0, 3.0) => return falsch("solo", "integer 0..3"),
            "dreiband" if !(0.0..=1.0).contains(&w("mix")) => return falsch("mix", "0..1"),
            "dreiband" if !ganz(w("angleich"), 0.0, 1.0) => return falsch("angleich", "0 or 1"),
            "dreiband" if ![1.0, 2.0, 4.0].contains(&w("os")) => return falsch("os", "1, 2 or 4"),
            "dreiband" if !(0.0..=1.0).contains(&w("rueck")) => return falsch("rueck", "0..1"),
            "dichte" if !(0.0..=1.0).contains(&w("menge")) => return falsch("menge", "0..1"),
            "wavetable" if !ganz(w("tabelle"), 0.0, (TABELLEN.len() - 1) as f32) => return falsch("tabelle", "0 saege, 1 rechteck, 2 dreieck, 3 sinus, 4 analog, 5 vokale, 6 orgel"),
            "wavetable" if !ganz(w("kopien"), 1.0, crate::wavetable::MAX_KOPIEN as f32) => return falsch("kopien", "integer 1..7"),
            "wavetable" if !(0.0..=1.0).contains(&w("pos")) => return falsch("pos", "0..1"),
            "wavetable" if !(0.0..=crate::wavetable::MAX_VERSTIMMUNG).contains(&w("verstimmung")) => return falsch("verstimmung", "0..50 cent"),
            "wavetable" if !(0.0..=1.0).contains(&w("breite")) => return falsch("breite", "0..1"),
            "wavetable" if !(0.0..=1.0).contains(&w("zufall")) => return falsch("zufall", "0..1"),
            "wavetable" if !ganz(w("reserve"), 0.0, 3.0) => return falsch("reserve", "integer 0..3"),
            "wavetable" if !ganz(w("saat"), 0.0, 65_535.0) => return falsch("saat", "integer 0..65535"),
            "wavetable" if !(0.0..=1000.0).contains(&w("glatt")) => return falsch("glatt", "0..1000 ms"),
            "resonator" if !ganz(w("satz"), 0.0, (SAETZE.len() - 1) as f32) => return falsch("satz", "0 stab, 1 marimba, 2 glocke, 3 glas, 4 holzblock, 5 membran, 6 platte, 7 glocke_rein"),
            "resonator" if !ganz(w("moden"), 1.0, crate::resonator::MAX_MODEN as f32) => return falsch("moden", "integer 1..32"),
            "resonator" if !ganz(w("anregung"), 0.0, 1.0) => return falsch("anregung", "0 impulse, 1 noise burst"),
            "resonator" if !(crate::resonator::BURST_MIN_MS..=crate::resonator::BURST_MAX_MS).contains(&w("burst")) => return falsch("burst", "0.5..50 ms"),
            "resonator" if !ganz(w("saat"), 0.0, 65_535.0) => return falsch("saat", "integer 0..65535"),
            "resonator" if !(0.0..=crate::resonator::STAERKE_MAX).contains(&w("staerke")) => return falsch("staerke", "0..10"),
            "resonator" if !(0.0..=1.0).contains(&w("material")) => return falsch("material", "0..1"),
            "resonator" if !(0.0..=1.0).contains(&w("helligkeit")) => return falsch("helligkeit", "0..1"),
            "resonator" if !(crate::resonator::GROESSE_MIN..=crate::resonator::GROESSE_MAX).contains(&w("groesse")) => return falsch("groesse", "0.25..4"),
            "resonator" if !(0.0..=1.0).contains(&w("position")) => return falsch("position", "0..1"),
            "resonator" if !(0.0..=crate::resonator::INHARMONIE_MAX).contains(&w("inharmonie")) => return falsch("inharmonie", "0..2"),
            "metall" if !(0.0..=1.0).contains(&w("vel")) => return falsch("vel", "0..1"),
            "metall" if !(crate::metall::DECAY_MIN..=crate::metall::DECAY_MAX).contains(&w("decay")) => return falsch("decay", "0.01..10 seconds to -60 dB"),
            "metall" if !(crate::metall::TUNE_MIN..=crate::metall::TUNE_MAX).contains(&w("tune")) => return falsch("tune", "0.5..2 (factor on the six frequencies)"),
            "metall" if !(0.0..=1.0).contains(&w("farbe")) => return falsch("farbe", "0..1"),
            "metall" if !(0.0..=1.0).contains(&w("rauschen")) => return falsch("rauschen", "0..1"),
            "metall" if !(crate::metall::HP_MIN..=crate::metall::HP_MAX).contains(&w("hp")) => return falsch("hp", "500..16000 Hz"),
            "metall" if !(crate::metall::SCHNITT_MIN..=crate::metall::SCHNITT_MAX).contains(&w("schnitt")) => return falsch("schnitt", "1..100 ms to -60 dB"),
            "metall" if w("gruppe") != 0.0 && w("gruppe") != 1.0 => return falsch("gruppe", "0 or 1"),
            "metall" if !ganz(w("saat"), 0.0, 65_535.0) => return falsch("saat", "integer 0..65535"),
            "granular" if !ganz(w("quelle"), 0.0, (crate::granular::QUELLEN.len() - 1) as f32) => return falsch("quelle", "0 wavetable, 1 puffer (input x), 2 rauschen, 3 datei"),
            "granular" if !ganz(w("fenster_form"), 0.0, (crate::granular::FORMEN.len() - 1) as f32) => return falsch("fenster_form", "0 tukey, 1 trapez, 2 cosinus"),
            "granular" if !(0.0..=512.0).contains(&w("kornbudget")) => return falsch("kornbudget", "0 (off) or 1..512 grains in all"),
            "granular" if !ganz(w("tabelle"), 0.0, (TABELLEN.len() - 1) as f32) => return falsch("tabelle", "0 saege, 1 rechteck, 2 dreieck, 3 sinus, 4 analog, 5 vokale, 6 orgel"),
            "granular" if !(crate::granular::PUFFER_MIN_S..=crate::granular::PUFFER_MAX_S).contains(&w("puffer")) => return falsch("puffer", "0.05..10 seconds"),
            "granular" if !(20.0..=2000.0).contains(&w("grund")) => return falsch("grund", "20..2000 Hz"),
            "granular" if !(0.0..=1.0).contains(&w("streuung")) => return falsch("streuung", "0..1"),
            "granular" if !ganz(w("saat"), 0.0, 65_535.0) => return falsch("saat", "integer 0..65535"),
            "granular" if !(0.0..=20_000.0).contains(&w("hz")) => return falsch("hz", "0..20000 Hz"),
            "granular" if !(crate::granular::GROESSE_MIN_MS..=crate::granular::GROESSE_MAX_MS).contains(&w("groesse")) => return falsch("groesse", "1..2000 ms"),
            "granular" if !(0.0..=crate::granular::MAX_DICHTE).contains(&w("dichte")) => return falsch("dichte", "0..1000 grains per second"),
            "granular" if !(0.0..=1.0).contains(&w("pos")) => return falsch("pos", "0..1"),
            "granular" if !(0.0..=1.0).contains(&w("pos_zufall")) => return falsch("pos_zufall", "0..1"),
            "granular" if !(-crate::granular::MAX_TONHOEHE..=crate::granular::MAX_TONHOEHE).contains(&w("tonhoehe")) => return falsch("tonhoehe", "-48..48 semitones"),
            "granular" if !(0.0..=crate::granular::MAX_TON_ZUFALL).contains(&w("ton_zufall")) => return falsch("ton_zufall", "0..1200 cent"),
            "granular" if !(0.0..=1.0).contains(&w("breite")) => return falsch("breite", "0..1"),
            "granular" if !(0.0..=1.0).contains(&w("fenster")) => return falsch("fenster", "0..1"),
            "granular" if !(0.0..=1.0).contains(&w("reverse")) => return falsch("reverse", "0..1"),
            "granular" if !ganz(w("shadow"), 0.0, 1.0) => return falsch("shadow", "0 or 1"),
            "saite" if !ganz(w("anreger"), 0.0, (ANREGER.len() - 1) as f32) => return falsch("anreger", "0 rauschen, 1 zupfen, 2 hammer, 3 keiner"),
            "saite" if !ganz(w("koerper"), 0.0, (KOERPER.len() - 1) as f32) => return falsch("koerper", "0 keiner, 1 gitarre, 2 harfe, 3 klavier"),
            "saite" if !ganz(w("saat"), 0.0, 65_535.0) => return falsch("saat", "integer 0..65535"),
            "saite" if !(0.0..=1.0).contains(&w("vel")) => return falsch("vel", "0..1"),
            "saite" if !(crate::saite::AUSKLANG_MIN..=crate::saite::AUSKLANG_MAX).contains(&w("ausklang")) => return falsch("ausklang", "0.01..60 seconds"),
            "saite" if !(0.0..=1.0).contains(&w("daempfung")) => return falsch("daempfung", "0..1"),
            "saite" if !(0.0..=1.0).contains(&w("hell")) => return falsch("hell", "0..1"),
            "saite" if !(crate::saite::LAGE_MIN..=crate::saite::LAGE_MAX).contains(&w("lage")) => return falsch("lage", "0.02..0.5"),
            "saite" if !(0.0..=1.0).contains(&w("koerper_mix")) => return falsch("koerper_mix", "0..1"),
            "ms20" if !ganz(w("modus"), 0.0, 2.0) => return falsch("modus", "0 both outputs, 1 only tp, 2 only hp"),
            "saite" if k.werte.contains_key("hz") && !(crate::saite::MIN_HZ as f32..=crate::saite::MAX_HZ_ANTEIL as f32 * sr).contains(&w("hz")) => return falsch("hz", "20 Hz ..= sr / 8"),
            "takt" if sr < 44_100.0 => return falsch("sr", "sample rate >= 44.1 kHz"),
            "kamm" if sr < 44_100.0 => return falsch("sr", "sample rate >= 44.1 kHz"),
            "kamm" if !(crate::kamm::MIN_HZ as f32..=crate::kamm::MAX_HZ_ANTEIL as f32 * 2.0 * sr).contains(&w("hz")) => return falsch("hz", "20 Hz ..= 0.4 sr"),
            "kamm" if !(-1.0..=1.0).contains(&w("fb")) => return falsch("fb", "-1..1"),
            "kamm" if !(0.0..=1.0).contains(&w("daempf")) => return falsch("daempf", "0..1"),
            "kamm" if !(0.0..=1.0).contains(&w("mix")) => return falsch("mix", "0..1"),
            "formant" if !(0.0..=4.0).contains(&w("vokal")) => return falsch("vokal", "0..4 (a e i o u)"),
            "formant" if !(-24.0..=24.0).contains(&w("versatz")) => return falsch("versatz", "-24..24 semitones"),
            "formant" if !(0.0..=1.0).contains(&w("q")) => return falsch("q", "0..1"),
            "formant" if !(0.0..=1.0).contains(&w("mix")) => return falsch("mix", "0..1"),
            "wahl" if !ganz(w("n"), 2.0, crate::wahl::MAX_EIN as f32) => return falsch("n", "integer 2..8"),
            "wahl" if !ganz(w("norm"), 0.0, 1.0) => return falsch("norm", "0 index, 1 normalised 0..1"),
            "wahl" if !ganz(w("modus"), 0.0, 1.0) => return falsch("modus", "0 switch, 1 morph"),
            "wahl" if !(0.0..=crate::wahl::BLENDE_MAX_MS).contains(&w("blende")) => return falsch("blende", "0..5000 ms (0 = hard switch)"),
            "falter" if !(0.0..=1.0).contains(&w("ueber")) || w("ueber").fract() != 0.0 => return falsch("ueber", "0 base rate (no latency) or 1 oversampled 2x"),
            "labor" if !(0.0..=2.0).contains(&w("ueber")) || w("ueber").fract() != 0.0 => return falsch("ueber", "0 base rate, 1 oversampled 2x linear phase (latency) or 2 oversampled 2x without latency"),
            "glatt" if !(w("zeit") >= 0.0) => return falsch("zeit", ">= 0 (seconds, or beats with takt 1)"),
            "glatt" if !ganz(w("takt"), 0.0, 1.0) => return falsch("takt", "0 zeit in seconds, 1 zeit in beats"),
            "trommeln" => if let Some((wert, grund)) = crate::trommeln::pruefe(&w) { return falsch(&wert, grund); },
            "fm" => if let Some((wert, grund)) = crate::fm::pruefe(&w) { return falsch(&wert, grund); },
            // hard sync: a fixed value would reset the phase in every sample
            "saege" | "puls" | "dreieck" if k.werte.contains_key("hart") => return falsch("hart", "hart takes edges only (a master's hart output)"),
            _ => {}
        }
    }
    if g.knoten.iter().filter(|k| k.art == "note").count() > 1 {
        return Err(Fehler::MehrereNoten);
    }
    if g.knoten.iter().filter(|k| k.art == "eingang").count() > 1 {
        return Err(Fehler::MehrereEingaenge);
    }
    if !g.knoten.iter().any(|k| k.art == "ausgang") {
        return Err(Fehler::KeinAusgang);
    }
    // Kanten prüfen; je Eingang höchstens eine Kante
    let mut eingang: BTreeMap<(String, String), (String, String, bool)> = BTreeMap::new();
    for e in &g.kanten {
        let (vk, vp) = teile(&e.von)?;
        let (nk, np) = teile(&e.nach)?;
        let vdef = art_von.get(vk).ok_or_else(|| Fehler::UnbekannterKnoten(vk.to_string()))?;
        let ndef = art_von.get(nk).ok_or_else(|| Fehler::UnbekannterKnoten(nk.to_string()))?;
        if !vdef.aus.contains(&vp) {
            return Err(Fehler::UnbekannterPort(e.von.clone()));
        }
        if !ndef.ein.contains(&np) {
            return Err(Fehler::UnbekannterPort(e.nach.clone()));
        }
        if e.verzoegerung > 1 {
            return Err(Fehler::Verzoegerung(format!("{} -> {}", e.von, e.nach)));
        }
        let schluessel = (nk.to_string(), np.to_string());
        if eingang.contains_key(&schluessel) {
            return Err(Fehler::MehrfachEingang(e.nach.clone()));
        }
        // die Kante in leitung.x liest immer das Sample davor (D3): ein Kreis durch eine Leitung ist kein Fehler
        // the same holds for the inputs of a matrix (`e1`..`e16`): its outputs feed the same sample, the inputs read the sample before
        let verz = e.verzoegerung == 1 || (ndef.art == "leitung" && np == "x") || (ndef.art == "matrix" && np.starts_with('e'));
        eingang.insert(schluessel, (vk.to_string(), vp.to_string(), verz));
    }
    // Reihenfolge (Kahn), nur über Kanten ohne Verzögerung; bereit = sortierte Menge der IDs
    let mut offen: BTreeMap<&str, usize> = art_von.keys().map(|k| (*k, 0usize)).collect();
    let mut nachfolger: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for ((nk, _), (vk, _, verz)) in &eingang {
        if !verz {
            *offen.get_mut(nk.as_str()).unwrap() += 1;
            nachfolger.entry(vk.as_str()).or_default().push(nk.as_str());
        }
    }
    let mut bereit: BTreeSet<&str> = offen.iter().filter(|(_, n)| **n == 0).map(|(k, _)| *k).collect();
    let mut reihe: Vec<&str> = Vec::new();
    while let Some(k) = bereit.pop_first() {
        reihe.push(k);
        for n in nachfolger.get(k).into_iter().flatten() {
            let z = offen.get_mut(n).unwrap();
            *z -= 1;
            if *z == 0 {
                bereit.insert(n);
            }
        }
    }
    if reihe.len() < art_von.len() {
        let im_kreis: Vec<String> = offen.iter().filter(|(_, n)| **n > 0).map(|(k, _)| k.to_string()).collect();
        return Err(Fehler::Schleife(im_kreis));
    }
    // Slots: je Ausgangsport einer, in Reihenfolge der Schritte
    let mut slot: BTreeMap<(String, String), usize> = BTreeMap::new();
    for k in &reihe {
        for p in art_von[k].aus {
            let n = slot.len();
            slot.insert((k.to_string(), p.to_string()), n);
        }
    }
    let mut verzoegert: BTreeSet<usize> = BTreeSet::new();
    let knoten: BTreeMap<&str, &crate::format::Knoten> = g.knoten.iter().map(|k| (k.id.as_str(), k)).collect();
    // modulation matrix (format /3): one `Schritt::Mod` per modulated input, placed before the step of its block; the input reads the
    // slot that step writes. Without active slots nothing changes (same slots, same steps).
    let n_block_slots = slot.len();
    let plaene = {
        let pos: BTreeMap<&str, usize> = reihe.iter().enumerate().map(|(i, k)| (*k, i)).collect();
        let ctx = crate::modmatrix::Kontext { art_von: &art_von, knoten: &knoten, pos: &pos, slot: &slot, sr };
        crate::modmatrix::baue(&g.modulation, &ctx, n_block_slots, &mut verzoegert)?
    };
    let n_slots = n_block_slots + plaene.len();
    let mod_slot: BTreeMap<(String, String), usize> = plaene.iter().map(|p| ((p.knoten.clone(), p.port.clone()), p.ziel.aus)).collect();
    let mut plaene_je_knoten: BTreeMap<String, Vec<crate::modmatrix::Plan<N>>> = BTreeMap::new();
    for p in plaene {
        plaene_je_knoten.entry(p.knoten.clone()).or_default().push(p);
    }
    let basis_quelle = |k: &str, p: &str, verzoegert: &mut BTreeSet<usize>| -> Quelle {
        match eingang.get(&(k.to_string(), p.to_string())) {
            // ohne Kante: der gleichnamige feste Wert des Knotens, sonst die Vorgabe der Art (chorus.mix 1), sonst 0
            None => Quelle::Fest(knoten[k].werte.get(p).copied()
                .or_else(|| art_von[k].frei.iter().find(|(f, _)| *f == p).map(|(_, v)| *v))
                .unwrap_or(0.0)),
            Some((vk, vp, verz)) => {
                let s = slot[&(vk.clone(), vp.clone())];
                if *verz {
                    verzoegert.insert(s);
                    Quelle::Vorher(s)
                } else {
                    Quelle::Slot(s)
                }
            }
        }
    };
    let quelle = |k: &str, p: &str, verzoegert: &mut BTreeSet<usize>| -> Quelle {
        match mod_slot.get(&(k.to_string(), p.to_string())) {
            Some(s) => Quelle::Slot(*s),
            None => basis_quelle(k, p, verzoegert),
        }
    };
    let aus = |k: &str, p: &str| slot[&(k.to_string(), p.to_string())];
    // the key is active iff at least one of kl, kr has an edge (S9, D2)
    // one connected side feeds both (S9, D2): an unconnected key side reads the other side's source
    let schluessel_quelle = |k: &str, p: &str, q: &mut dyn FnMut(&str) -> Quelle| -> Quelle {
        let andere = if p == "kl" { "kr" } else { "kl" };
        let hat = |p: &str| eingang.contains_key(&(k.to_string(), p.to_string()));
        if !hat(p) && hat(andere) { q(andere) } else { q(p) }
    };
    let schluessel_aktiv = |k: &str| ["kl", "kr"].iter().any(|p| eingang.contains_key(&(k.to_string(), p.to_string())));
    // hard sync: the `hart` input is active only with an edge; it excludes the old `sync` input
    let hart_ein = |k: &str, q: &mut dyn FnMut(&str) -> Quelle| -> Result<Option<Quelle>, Fehler> {
        let hat = |p: &str| eingang.contains_key(&(k.to_string(), p.to_string()));
        match (hat("hart"), hat("sync")) {
            (false, _) => Ok(None),
            (true, false) => Ok(Some(q("hart"))),
            (true, true) => Err(Fehler::Wert { knoten: k.to_string(), wert: "hart".to_string(), grund: "hart and sync exclude each other" }),
        }
    };
    // inner peak (sleep V1): an effect graph, or an instrument (a `note` node, no host input: ruhe.rs instrument mode) that may sleep
    // (`ruhe > 0`: only then does a host read the peak); an instrument that must run in every block does not pay for it. Only
    // blocks that no source feeds are watched
    let effekt = g.knoten.iter().any(|k| k.art == "eingang");
    let messen = effekt || (crate::ruhe::instrument(&g) && crate::ruhe::pruefe_graph(&g, sr).tauglich);
    let getaintet = if messen { crate::ruhe::getaintet(&g) } else { BTreeSet::new() };
    let mut schritte = Vec::with_capacity(reihe.len());
    let mut geladen = 0usize;
    let mut lat: BTreeMap<&str, usize> = BTreeMap::new();
    for k in &reihe {
        let def = art_von[k];
        let w = |n: &str| knoten[k].werte.get(n).copied().or_else(|| def.frei.iter().find(|(f, _)| *f == n).map(|(_, v)| *v)).unwrap_or(0.0);
        // Latenz (D4): eigene plus die größte der Eingänge ohne Verzögerung; `reihe` ist topologisch, die Quellen stehen schon
        let eigen = match def.art {
            "limiter" => vorlauf(w("vorlauf"), sr) - 1,
            "faltung" => crate::faltung::LATENZ,
            "falter" if w("ueber") == 1.0 => crate::falter::LATENZ,
            "labor" => crate::labor::latenz(sr, w("ueber")),
            "dreiband" => crate::dreiband::latenz_fuer(w("os") as usize),
            _ => 0,
        };
        let vor = def.ein.iter()
            .filter_map(|p| eingang.get(&(k.to_string(), p.to_string())))
            .filter(|(_, _, verz)| !*verz)
            .map(|(vk, _, _)| lat[vk.as_str()])
            .max()
            .unwrap_or(0);
        lat.insert(*k, vor + eigen);
        for plan in plaene_je_knoten.remove(*k).unwrap_or_default() {
            let basis = basis_quelle(k, &plan.port, &mut verzoegert);
            schritte.push(Schritt::Mod { z: Box::new(plan.mit_basis(basis).ziel) });
        }
        let mut q = |p: &str| quelle(k, p, &mut verzoegert);
        let s = match def.art {
            "note" => Schritt::Note { hz: aus(k, "hz"), gate: aus(k, "gate"), vel: aus(k, "vel"), trig: aus(k, "trig"), erste: aus(k, "erste"), modrad: aus(k, "mod") },
            "konst" => Schritt::Konst { aus: aus(k, "aus"), wert: w("wert") },
            "regler" => Schritt::Regler { aus: aus(k, "aus"), nr: w("nr") as usize - 1, min: w("min"), max: w("max"), log: w("log") == 1.0, mitte: Some(w("mitte")).filter(|m| !m.is_nan()) },
            "saege" => Schritt::Saege { hz: q("hz"), sync: q("sync"), aus: aus(k, "aus"), zyklus: aus(k, "zyklus"), osz: [Osz::default(); N], hart: hart_ein(k, &mut q)?, hart_aus: aus(k, "hart") },
            "puls" => Schritt::Puls { hz: q("hz"), pwm: q("pwm"), sync: q("sync"), aus: aus(k, "aus"), zyklus: aus(k, "zyklus"), osz: [Osz::default(); N], hart: hart_ein(k, &mut q)?, hart_aus: aus(k, "hart") },
            "dreieck" => Schritt::Dreieck { hz: q("hz"), sync: q("sync"), aus: aus(k, "aus"), zyklus: aus(k, "zyklus"), osz: [Osz::default(); N], hart: hart_ein(k, &mut q)?, hart_aus: aus(k, "hart") },
            "sinus" => Schritt::Sinus { hz: q("hz"), fm: q("fm"), sync: q("sync"), aus: aus(k, "aus"), zyklus: aus(k, "zyklus"), osz: [Sinus::default(); N], hart_aus: aus(k, "hart") },
            "rauschen" => Schritt::Rauschen { aus: aus(k, "aus"), r: std::array::from_fn(Rauschen::neu) },
            "lfo" => Schritt::Lfo {
                rate: q("rate"), trig: q("trig"), form: q("form"), takt: q("takt"), phase: q("phase"), spiegel: q("spiegel"), aus: aus(k, "aus"),
                neustart: w("neustart") == 1.0, taktneustart: w("taktneustart") == 1.0, bl: w("bl") == 1.0, versatz: w("versatz") as f64,
                einmal: w("einmal") == 1.0, l: std::array::from_fn(Lfo::neu),
            },
            "sh" => Schritt::Sh { x: q("x"), trig: q("trig"), rate: q("rate"), glatt: q("glatt"), aus: aus(k, "aus"),
                                 x_ext: eingang.contains_key(&(k.to_string(), "x".to_string())),
                                 trig_ext: eingang.contains_key(&(k.to_string(), "trig".to_string())),
                                 takt: w("takt"), s: std::array::from_fn(Sh::neu) },
            "mseg" => {
                let n = |i: usize, p: &str| w(&format!("{p}{i}"));
                Schritt::Mseg { gate: q("gate"), trig: q("trig"), aus: aus(k, "aus"),
                                c: MsegSatz { stufen: w("stufen") as u8, halt: w("halt") as u8, von: w("von") as u8, bis: w("bis") as u8,
                                              p: std::array::from_fn(|i| n(i + 1, "p")), t: std::array::from_fn(|i| n(i + 1, "t")), k: std::array::from_fn(|i| n(i + 1, "k")) },
                                e: [Mseg::default(); N] }
            }
            "folger" => Schritt::Folger { x: q("x"), an: q("an"), ab: q("ab"), aus: aus(k, "aus"), f: [Folger::default(); N] },
            "transponiere" => Schritt::Transponiere { hz: q("hz"), st: q("st"), cent: q("cent"), aus: aus(k, "aus") },
            "diode" => Schritt::Diode { x: q("x"), cutoff: q("cutoff"), reso: q("reso"), antrieb: q("antrieb"), bass: q("bass"), aus: aus(k, "aus"), f: [Diode::default(); N] },
            "svf" => Schritt::Svf { x: q("x"), cutoff: q("cutoff"), reso: q("reso"), tp: aus(k, "tp"), bp: aus(k, "bp"), hp: aus(k, "hp"), vier: w("pole") == 4.0, f: [Svf::default(); N] },
            "allpass" => Schritt::Allpass { x: q("x"), fc: q("fc"), fc2: q("fc2"), aus: aus(k, "aus"), ordnung: w("ordnung") as u8, f: [Allpass::default(); N] },
            "kreuz" => Schritt::Kreuz { x: q("x"), fc1: q("fc1"), fc2: q("fc2"), lo: aus(k, "lo"), mid: aus(k, "mid"), hi: aus(k, "hi"), baender: w("baender") as u8, f: [Kreuz::default(); N] },
            "chaos" => Schritt::Chaos { rate: q("rate"), trig: q("trig"), aus: aus(k, "aus"), aus2: aus(k, "aus2"), form: w("form") as u8, saat: w("saat") as u32, alone: messen && !effekt && crate::rest_chaos::walks_alone(&g, k), betrag: Box::new([]), c: std::array::from_fn(|i| crate::chaos::Chaos::neu(i, w("saat") as u32, w("form") as u8)) },
            "schieber" => Schritt::Schieber { x: q("x"), hz: q("hz"), auf: aus(k, "auf"), ab: aus(k, "ab"), f: Box::new([crate::schieber::Schieber::default(); N]) },
            "paula" => {
                let wz = wurzel.ok_or_else(|| Fehler::Datei { knoten: k.to_string(), grund: "no sample root".to_string() })?;
                let mut plaetze = Vec::new();
                for (i, s) in knoten[k].plaetze.as_deref().unwrap_or_default().iter().enumerate() {
                    let daten = lade_datei(wz, &s.datei, k, &mut geladen)?;
                    let frames = (daten.len() / 2) as u64;
                    let schleife = s.schleife == 1;
                    if schleife && s.s_von as u64 >= frames {
                        return Err(Fehler::Wert { knoten: k.to_string(), wert: format!("plaetze[{i}].s_von"), grund: "the loop must start inside the data" });
                    }
                    if schleife && s.s_von as u64 + s.s_laenge as u64 > frames {
                        return Err(Fehler::Wert { knoten: k.to_string(), wert: format!("plaetze[{i}].s_laenge"), grund: "the loop must end inside the data" });
                    }
                    let e = PlatzEinst { grund: s.grund, rate: s.rate, schleife, s_von: s.s_von, s_laenge: s.s_laenge, pegel: s.pegel, fein: s.fein };
                    plaetze.push(PaulaPlatz2::neu(daten, &e));
                }
                Schritt::Paula {
                    hz: q("hz"),
                    trig: q("trig"),
                    gate: q("gate"),
                    platz: q("platz"),
                    start: q("start"),
                    rueckwaerts: q("rueckwaerts"),
                    wl: aus(k, "l"),
                    wr: aus(k, "r"),
                    b: Box::new(PaulaBank::neu(plaetze, w("quellrate"), w("bits") as u8)),
                    v: Box::new([PaulaStimme::default(); N]),
                }
            }
            "matrix" => {
                let e: [Quelle; 16] = std::array::from_fn(|i| q(&format!("e{}", i + 1)));
                let a: [usize; 16] = std::array::from_fn(|i| aus(k, &format!("a{}", i + 1)));
                Schritt::Matrix { e, morph: q("morph"), a, m: Box::new(crate::matrix::Matrix::neu(knoten[k].stifte.as_deref().unwrap_or(&[]), sr)) }
            }
            "funktion" => Schritt::Funktion {
                x: q("x"), trig: q("trig"), halt: q("halt"), steigen: q("steigen"), fallen: q("fallen"), form: q("form"), zyklus: q("zyklus"), tempo: q("tempo"),
                aus: aus(k, "aus"), ende: aus(k, "ende"), steigt: aus(k, "steigt"), f: [crate::funktion::Funktion::default(); N],
            },
            "lpg" => Schritt::Lpg {
                x: q("x"), cv: q("cv"), modus: q("modus"), abkling: q("abkling"), reso: q("reso"), versatz: q("versatz"),
                aus: aus(k, "aus"), l: [crate::lpg::Lpg::default(); N],
            },
            "tonhoehe" => Schritt::Tonhoehe {
                x: q("x"), st: q("st"), cent: q("cent"), fenster: q("fenster"), mix: q("mix"), aus: aus(k, "aus"),
                t: (0..g.stimmen).map(|_| crate::tonhoehe::Tonhoehe::neu(w("koepfe") as usize, w("deglitch") == 1.0, sr)).collect(),
            },
            "notenwahl" => Schritt::Notenwahl { hz: q("hz"), aus: aus(k, "aus"), noten: std::array::from_fn(|i| w(&format!("n{}", i + 1)) as i32) },
            "lfsr" => Schritt::Lfsr { hz: q("hz"), aus: aus(k, "aus"), kurz: w("kurz") == 1.0, l: [Lfsr::default(); N] },
            "sem" => Schritt::Sem { x: q("x"), cutoff: q("cutoff"), reso: q("reso"), form: q("form"), aus: aus(k, "aus"), bp: aus(k, "bp"), f: [Sem::default(); N] },
            "saett" => Schritt::Saett { x: q("x"), antrieb: q("antrieb"), aus: aus(k, "aus"), a: [Adaa1::default(); N] },
            "glatt" => Schritt::Glatt { x: q("x"), setzen: q("setzen"), aus: aus(k, "aus"), zeit: q("zeit"), takt: w("takt") == 1.0,
                                       z: [0.0; N], springen: false },
            "ladder" => Schritt::Ladder {
                x: q("x"),
                cutoff: q("cutoff"),
                reso: q("reso"),
                aus: aus(k, "aus"),
                f: [Ladder::default(); N],
                reso_glatt: [0.0; N],
            },
            "adsr" => Schritt::Adsr {
                gate: q("gate"),
                trig: q("trig"),
                zeiten: [q("a"), q("d"), q("s"), q("r")],
                aus: aus(k, "aus"),
                e: [Adsr::default(); N],
            },
            "stromsvf" => {
                let mut f: Box<[crate::stromsvf::StromSvf; N]> = Box::new(std::array::from_fn(|_| crate::stromsvf::StromSvf::neu(sr)));
                f.iter_mut().for_each(|v| v.setze(w("kurve"), w("os") as usize));
                Schritt::Stromsvf { x: q("x"), pos: q("pos"), reso: q("reso"), modus: q("modus"), aus: aus(k, "aus"), tp: aus(k, "tp"), bp: aus(k, "bp"), f }
            }
            "rchuelle" => Schritt::Rchuelle {
                gate: q("gate"),
                trig: q("trig"),
                tau: q("tau"),
                aus: aus(k, "aus"),
                legato: aus(k, "legato"),
                e: Box::new(std::array::from_fn(|_| crate::rchuelle::RcHuelle::neu(sr, w("modus") as u8))),
            },
            "subpumpe" => Schritt::Subpumpe {
                x: q("x"),
                pegel: q("pegel"),
                aus: aus(k, "aus"),
                p: Box::new(std::array::from_fn(|_| crate::subpumpe::SubPumpe::neu(sr, w("doppel") == 1.0))),
            },
            "klemme" => Schritt::Klemme {
                x: q("x"),
                mix: q("mix"),
                aus: aus(k, "aus"),
                roh: aus(k, "roh"),
                k: Box::new(std::array::from_fn(|_| {
                    crate::klemme::Klemme::neu(sr, w("os") as usize, w("pegel_ein"), w("knie"), w("gain"), w("anpass"))
                })),
            },
            "akzentkreis" => Schritt::Akzentkreis {
                gate: q("gate"),
                trig: q("trig"),
                p: ["akzent", "decay", "acc_decay", "sweep", "attack", "torzeit", "slide"].map(|n| q(n)),
                slide_ext: eingang.contains_key(&(k.to_string(), "slide".to_string())) || knoten[k].werte.contains_key("slide") || mod_slot.contains_key(&(k.to_string(), "slide".to_string())),
                takt: w("takt") == 1.0,
                aus: ["meg", "sweep", "puls", "tor", "legato"].map(|n| aus(k, n)),
                e: Box::new(std::array::from_fn(|_| crate::akzentkreis::Akzentkreis::neu(sr))),
            },
            "schwarm" => Schritt::Schwarm {
                hz: q("hz"),
                trig: q("trig"),
                p: ["stimmen", "verstimmung", "breite", "pegel"].map(|n| q(n)),
                l: aus(k, "l"),
                r: aus(k, "r"),
                s: Box::new(std::array::from_fn(|_| crate::schwarm::Schwarm::neu(sr, w("retrig") == 1.0, w("saat") as u32))),
            },
            "dreiband" => Schritt::Dreiband {
                x: q("x"),
                l: q("l"),
                r: q("r"),
                p: ["eingang", "resonator", "charakter", "kante1", "kante2", "an1", "an2", "an3", "g1", "g2", "g3", "solo", "mix"].map(|n| q(n)),
                wl: aus(k, "l"),
                wr: aus(k, "r"),
                bp: ["p1", "p2", "p3"].map(|n| aus(k, n)),
                d: Box::new(crate::dreiband::Dreiband::neu(sr, w("os") as usize, w("angleich") == 1.0).mit_rueck(w("rueck") as f64)),
            },
            "dichte" => Schritt::Dichte {
                x: q("x"),
                l: q("l"),
                r: q("r"),
                menge: q("menge"),
                wl: aus(k, "l"),
                wr: aus(k, "r"),
                d: Box::new(crate::dichte::Dichte::neu(sr)),
            },
            "mul" => Schritt::Mul { a: q("a"), b: q("b"), aus: aus(k, "aus") },
            "add" => Schritt::Add { a: q("a"), b: q("b"), c: q("c"), d: q("d"), aus: aus(k, "aus") },
            "wahl" => {
                let e = crate::wahl::Einstellung::neu(w("n") as usize, w("norm") == 1.0, w("modus") == 1.0, w("blende"), sr);
                Schritt::Wahl {
                    ein: [q("e1"), q("e2"), q("e3"), q("e4"), q("e5"), q("e6"), q("e7"), q("e8")],
                    wahl: q("wahl"),
                    aus: aus(k, "aus"),
                    e,
                    v: Box::new([crate::wahl::Stimme::default(); N]),
                }
            }
            "leitung" => {
                let max = ((w("max") * sr / 1000.0).ceil() as usize).max(1);
                Schritt::Leitung { x: q("x"), zeit: q("zeit"), hz: q("hz"), aus: aus(k, "aus"), l: (0..g.stimmen).map(|_| Leitung::neu(max)).collect(),
                                   glatt_k: crate::leitung::Gleit::koeffizient(w("glatt") as f64, sr as f64), gleit: vec![Default::default(); g.stimmen] }
            }
            "chorus" => Schritt::Chorus { x: q("x"), mix: q("mix"), l: aus(k, "l"), r: aus(k, "r"), c: Chorus::neu(w("modus") as u8, sr) },
            "hall" => {
                let e = hall_dsp::HallEinstellung {
                    mix: w("mix") as f64,
                    decay_s: w("decay") as f64,
                    groesse_ms: w("groesse") as f64,
                    pre_ms: w("pre") as f64,
                    frueh: w("frueh") as f64,
                    breite: w("breite") as f64,
                    tief_faktor: w("tief") as f64,
                    hoch_faktor: w("hoch") as f64,
                    rahmen: w("rahmen") as usize,
                    ..hall_vorgabe()
                };
                let mut h = Box::new(hall_dsp::Hall::neu(sr as f64));
                h.setze(e);
                h.reset(); // Glätter auf das Ziel: mix gilt ab dem ersten Sample (D5)
                Schritt::Hall { x: q("x"), l: q("l"), r: q("r"), mix: q("mix"), wl: aus(k, "l"), wr: aus(k, "r"), mix_alt: w("mix"), mix_start: w("mix"), h }
            }
            "delay" => {
                let zeit = q("zeit");
                // ohne Kante und ohne takt liegt die Zeit fest: Thiran; sonst Lagrange hinter dem Glätter (D4, S3c D9)
                let fest = match zeit {
                    Quelle::Fest(ms) if w("takt") == 0.0 && w("zeit_beats") == 0.0 => Some(ms),
                    _ => None,
                };
                let mut d = Echo::neu(sr, w("max"), fest, w("glatt"), w("daempf"), w("pingpong") == 1.0);
                // the fixed values; a wired input overrides its value per sample (schritt/delay.rs)
                d.setze_tief(w("tief"));
                d.setze_breite(w("breite"));
                Schritt::Delay { x: q("x"), l: q("l"), r: q("r"), zeit, fb: q("fb"), mix: q("mix"), takt: w("takt"), zeit_beats: w("zeit_beats") == 1.0,
                                 daempf: q("daempf"), tief: q("tief"), breite: q("breite"), wl: aus(k, "l"), wr: aus(k, "r"), d }
            }
            "limiter" => Schritt::Limiter { x: q("x"), l: q("l"), r: q("r"), wl: aus(k, "l"), wr: aus(k, "r"),
                                            b: Limiter::neu(w("decke"), vorlauf(w("vorlauf"), sr), w("release"), sr) },
            "mangler" => Schritt::Mangler {
                ein: Box::new(std::array::from_fn(|i| q(def.ein[i]))),
                wl: aus(k, "l"),
                wr: aus(k, "r"),
                m: Box::new(crate::mangler::Mangler::new(sr, w("saat") as u32)),
            },
            "gate" => Schritt::Gate { x: q("x"), l: q("l"), r: q("r"), kl: schluessel_quelle(k, "kl", &mut q), kr: schluessel_quelle(k, "kr", &mut q), key: schluessel_aktiv(k),
                                      wl: aus(k, "l"), wr: aus(k, "r"),
                                      g: Gate::neu(w("schwelle"), w("hyst"), w("tiefe"), w("attack"), w("release"), sr) },
            "komp" if w("match") == 1.0 => {
                if !schluessel_aktiv(k) {
                    return Err(Fehler::Wert { knoten: k.to_string(), wert: "match".to_string(), grund: "needs a key on kl or kr" });
                }
                let m = LevelMatch::new(&MatchSettings { margin_db: w("margin"), window_ms: w("window"), ref_window_ms: w("ref_window"),
                                                         ref_hold_ms: w("ref_hold"), boost_db: w("boost") }, sr);
                Schritt::LevelMatch { x: q("x"), l: q("l"), r: q("r"), kl: schluessel_quelle(k, "kl", &mut q), kr: schluessel_quelle(k, "kr", &mut q), mode: q("mode"),
                                      wl: aus(k, "l"), wr: aus(k, "r"), m }
            }
            "komp" => {
                let mut kp = komp_dsp::Komp::neu(sr as f64);
                kp.setze(&komp_dsp::Einstellung {
                    schwelle_db: w("schwelle") as f64,
                    ratio: w("ratio") as f64,
                    knie_db: w("knie") as f64,
                    attack_ms: w("attack") as f64,
                    release_ms: w("release") as f64,
                    makeup_db: w("makeup") as f64,
                    mix: w("mix") as f64,
                    sc_hochpass_hz: w("schp") as f64,
                });
                Schritt::Komp { x: q("x"), l: q("l"), r: q("r"), kl: schluessel_quelle(k, "kl", &mut q), kr: schluessel_quelle(k, "kr", &mut q), key: schluessel_aktiv(k), wl: aus(k, "l"), wr: aus(k, "r"), k: kp }
            }
            "eq" => Schritt::Eq {
                x: q("x"),
                l: q("l"),
                r: q("r"),
                p: std::array::from_fn(|b| ["f", "g", "q"].map(|n| q(&format!("{n}{}", b + 1)))),
                wl: aus(k, "l"),
                wr: aus(k, "r"),
                vorgabe: std::array::from_fn(|b| ["f", "g", "q"].map(|n| w(&format!("{n}{}", b + 1)))),
                e: Box::new(crate::eq::EqBlock::neu(sr, std::array::from_fn(|b| w(&format!("t{}", b + 1)) as u8), std::array::from_fn(|b| w(&format!("s{}", b + 1)) as u8))),
            },
            "fdn" => Schritt::Fdn {
                x: q("x"),
                l: q("l"),
                r: q("r"),
                p: ["mix", "decay", "groesse", "hoch", "tief", "mod", "pre"].map(|n| q(n)),
                wl: aus(k, "l"),
                wr: aus(k, "r"),
                vorgabe: crate::fdn::FdnParam {
                    mix: w("mix"), decay: w("decay"), groesse: w("groesse"), hoch: w("hoch"), tief: w("tief"), modul: w("mod"), pre: w("pre"),
                },
                f: Box::new(crate::fdn::FdnBlock::neu(sr, w("max_groesse"), w("freeze") != 0.0, w("breite"))),
            },
            "rueckwaerts" => Schritt::Rueckwaerts {
                x: q("x"),
                l: q("l"),
                r: q("r"),
                p: [q("zeit"), q("fb"), q("mix")],
                wl: aus(k, "l"),
                wr: aus(k, "r"),
                vorgabe: crate::rueckwaerts::RueckParam { zeit: w("zeit"), fb: w("fb"), mix: w("mix") },
                f: Box::new(crate::rueckwaerts::RueckBlock::neu(sr, w("max"))),
            },
            "pan" => Schritt::Pan {
                x: q("x"),
                l: q("l"),
                r: q("r"),
                pan: q("pan"),
                breite: q("breite"),
                wl: aus(k, "l"),
                wr: aus(k, "r"),
                vorgabe: (w("pan"), w("breite")),
            },
            "multitap" => Schritt::Multitap {
                x: q("x"), l: q("l"), r: q("r"), taps: q("taps"), laenge: q("laenge"), spread: q("spread"), taper: q("taper"), fb: q("fb"), mix: q("mix"),
                wl: aus(k, "l"), wr: aus(k, "r"),
                m: Box::new(crate::multitap::Multitap::neu(sr, w("max"), w("glatt"), w("breite"))),
            },
            "kennlinie" => Schritt::Kennlinie {
                x: q("x"), l: q("l"), r: q("r"), kl: schluessel_quelle(k, "kl", &mut q), kr: schluessel_quelle(k, "kr", &mut q),
                p: ["funktion", "schwelle", "attack", "release", "daempf_max", "gain_max"].map(|n| q(n)),
                wl: aus(k, "l"), wr: aus(k, "r"),
                k: Box::new(crate::kennlinie::Kennlinie::neu(
                    sr, w("attack"), w("release"), w("schwelle"), w("knie"), w("daempf_max"), w("gain_max"), w("key") == 1.0)),
            },
            "feder" => Schritt::Feder {
                x: q("x"), l: q("l"), r: q("r"), federn: q("federn"), decay: q("decay"), spannung: q("spannung"), mix: q("mix"), hoch: q("hoch"),
                wl: aus(k, "l"), wr: aus(k, "r"),
                f: Box::new(crate::feder::FederTank::neu(sr, w("tief"), w("chirp")).mit_nass(w("nass"))),
            },
            "phaser" => Schritt::Phaser {
                x: q("x"),
                l: q("l"),
                r: q("r"),
                rate: q("rate"),
                tiefe: q("tiefe"),
                fb: q("fb"),
                mix: q("mix"),
                wl: aus(k, "l"),
                wr: aus(k, "r"),
                voreinstellung: [w("rate"), w("tiefe"), w("fb"), w("mix")],
                p: Phaser::neu(sr, w("stufen") as usize, w("tief"), w("hoch"), w("breite")),
            },
            "vocoder" => Schritt::Vocoder {
                x: q("x"),
                l: q("l"),
                r: q("r"),
                zisch: q("zisch"),
                mix: q("mix"),
                wl: aus(k, "l"),
                wr: aus(k, "r"),
                voreinstellung: [w("zisch"), w("mix")],
                v: Vocoder::neu(sr, w("attack"), w("release"), w("pole") as usize),
            },
            "krume" => Schritt::Krume { x: q("x"), bits: q("bits"), rate: q("rate"), aus: aus(k, "aus"), bits0: w("bits"), rate0: w("rate"), k: [Krume::default(); N] },
            "roehre" => {
                // a modulated bias selects among eleven pre-built tables, an unmodulated one needs exactly one (C5)
                let moduliert = eingang.contains_key(&(k.to_string(), "bias".to_string()));
                let satz = Box::new(if moduliert { RoehrenSatz::elf() } else { RoehrenSatz::eins(w("bias") as f64) });
                Schritt::Roehre {
                    x: q("x"),
                    antrieb: q("antrieb"),
                    bias: q("bias"),
                    aus: aus(k, "aus"),
                    antrieb0: w("antrieb"),
                    bias0: w("bias"),
                    zwei: w("stufen") == 2.0,
                    satz,
                    r1: [Roehre::default(); N],
                    r2: [Roehre::default(); N],
                }
            }
            "sampler" => {
                let name = knoten[k].datei.as_deref().unwrap_or_default();
                let wz = wurzel.ok_or_else(|| Fehler::Datei { knoten: k.to_string(), grund: "no sample root".to_string() })?;
                // a zone node reads a pack: mapped, not read, not counted into the graph's sample bytes
                let (d, z) = match &knoten[k].zonen {
                    Some(zt) => {
                        let karte = karte_datei(wz, name, k)?;
                        let t = ZonenTabelle::neu_mit(zt, Some(karte.frames()), w("loop_blende") as f64)
                            .map_err(|e| zonen_fehler(k, e))?
                            .mit_blenden(w("taste_blende") as f64, w("vel_blende") as f64, w("frei_halte") as f64);
                        (Daten::Karte(karte), Some(t))
                    }
                    None => (Daten::Eigen(lade_datei(wz, name, k, &mut geladen)?), None),
                };
                let scheiben = w("scheiben") as usize;
                let g: Option<Box<[usize]>> = match &knoten[k].grenzen {
                    Some(g) => {
                        pruefe_grenzen(g, Some((d.len() / 2) as u64))
                            .map_err(|grund| Fehler::Wert { knoten: k.to_string(), wert: "grenzen".to_string(), grund })?;
                        Some(g.iter().map(|v| *v as usize).collect())
                    }
                    None => {
                        if z.is_none() && d.len() / 2 / scheiben < 4 {
                            return Err(Fehler::Wert { knoten: k.to_string(), wert: "scheiben".to_string(), grund: "a slice must have at least 4 frames" });
                        }
                        None
                    }
                };
                let z_blendet = z.as_ref().is_some_and(|t| t.blendet());
                Schritt::Sampler {
                    tempo: q("tempo"),
                    halb: q("halb"),
                    ausklang: q("ausklang"),
                    vel: q("vel"),
                    g,
                    z,
                    rr: 0,
                    wahl: w("noten_wahl") == 1.0,
                    hz: q("hz"),
                    trig: q("trig"),
                    gate: q("gate"),
                    scheibe: q("scheibe"),
                    rueck: q("rueck"),
                    wl: aus(k, "l"),
                    wr: aus(k, "r"),
                    wrl: aus(k, "rl"),
                    wrr: aus(k, "rr"),
                    rr2: 0,
                    e: Einstellung { grund: w("grund"), scheiben, schleife: w("schleife") == 1.0 },
                    d,
                    s: [Sampler::default(); N],
                    s2: if z_blendet { Some(Box::new([Sampler::default(); N])) } else { None },
                }
            }
            "takt" => {
                let wz = wurzel.ok_or_else(|| Fehler::Datei { knoten: k.to_string(), grund: "no sample root".to_string() })?;
                let d = lade_datei(wz, knoten[k].datei.as_deref().unwrap_or_default(), k, &mut geladen)?;
                // the four grid and slice-less players cut the file in 16 equal slices, the sampler wants 4 frames in each
                if d.len() / 2 / 16 < 4 {
                    return Err(Fehler::Wert { knoten: k.to_string(), wert: "scheiben".to_string(), grund: "a slice must have at least 4 frames" });
                }
                let gr = knoten[k].grenzen.as_deref().map(|t| pruefe_grenzen(t, Some((d.len() / 2) as u64)).map(|_| t.iter().map(|v| *v as usize).collect()));
                let gr = gr.transpose().map_err(|grund| Fehler::Wert { knoten: k.to_string(), wert: "grenzen".to_string(), grund })?;
                let ein = std::array::from_fn(|j| q(crate::takt::EIN[j]));
                Schritt::Takt { ein, l: aus(k, "l"), r: aus(k, "r"), t: Box::new(crate::takt::Takt::neu(g.stimmen, sr, d, gr, w("grund"), w("pegel"))) }
            }
            "faltung" => {
                let name = knoten[k].datei.as_deref().unwrap_or_default();
                let wz = wurzel.ok_or_else(|| Fehler::Datei { knoten: k.to_string(), grund: "no sample root".to_string() })?;
                let d = lade_datei(wz, name, k, &mut geladen)?;
                let frames = d.len() / 2;
                let max = (w("laenge_max") as f64 * sr as f64 / 1000.0).floor() as usize;
                if frames > max {
                    return Err(Fehler::Datei {
                        knoten: k.to_string(),
                        grund: format!("{name}: IR has {frames} frames, laenge_max {} ms allows {max}", w("laenge_max")),
                    });
                }
                let pre = (w("pre") as f64 * sr as f64 / 1000.0).round() as usize;
                // the IR data are dropped after `neu`: only the head taps and the partition spectra stay in memory
                Schritt::Faltung { x: q("x"), l: q("l"), r: q("r"), mix: q("mix"), wl: aus(k, "l"), wr: aus(k, "r"), f: Box::new(Faltung::neu(&d, pre, w("mix"), sr)) }
            }
            "wavetable" => {
                let e = crate::wavetable::Einstellung { kopien: w("kopien") as usize, zufall: w("zufall"), glatt_ms: w("glatt"), saat: w("saat") as u32, reserve: w("reserve") as u8 };
                Schritt::Wavetable {
                    hz: q("hz"),
                    trig: q("trig"),
                    pos: q("pos"),
                    verstimmung: q("verstimmung"),
                    breite: q("breite"),
                    pm: q("pm"),
                    warp: q("warp"),
                    tiefe: q("tiefe"),
                    stapel: q("stapel"),
                    wl: aus(k, "l"),
                    wr: aus(k, "r"),
                    aus: aus(k, "aus"),
                    e,
                    t: match &knoten[k].spektren {
                        Some(sp) => crate::wavetable::tabelle_aus_spektren(sp),
                        None => crate::wavetable::tabelle_eingebaut(w("tabelle") as usize),
                    },
                    w: Box::new(std::array::from_fn(|i| WtStimme::neu(i, &e))),
                }
            }
            "phoenix" => {
                let wz = wurzel.ok_or_else(|| Fehler::Datei { knoten: k.to_string(), grund: "no sample root".to_string() })?;
                let mut d = Vec::new();
                for name in knoten[k].dateien.as_deref().unwrap_or_default() {
                    d.push(crate::phoenix_datei::lade_phoenix(wz, name, k, &mut geladen)?);
                }
                let e = crate::phoenix::Einstellung {
                    teiltoene: w("teiltoene") as usize, schleife: w("schleife") == 1.0, ausklang_ms: w("ausklang"), grund: w("grund"), saat: 1,
                };
                Schritt::Phoenix {
                    ein: ["hz", "trig", "gate", "pos", "tempo", "rauschen", "kipp", "morph", "spreiz", "klang", "klang_b", "vel"].map(|n| q(n)),
                    wl: aus(k, "l"),
                    wr: aus(k, "r"),
                    d: d.into_boxed_slice(),
                    p: Box::new(crate::phoenix::Phoenix::neu_n(&e)),
                    spitze: crate::spitze::Spitze::default(),
                }
            }
            "resonator" => {
                let e = crate::resonator::Einstellung { moden: w("moden") as usize, anregung: w("anregung") as u8, burst_ms: w("burst"), saat: w("saat") as u32 };
                Schritt::Resonator {
                    ein: [q("hz"), q("trig"), q("staerke"), q("x"), q("material"), q("helligkeit"), q("groesse"), q("position"), q("inharmonie")],
                    aus: aus(k, "aus"),
                    e,
                    satz: Box::new(Satz::neu(w("satz") as usize)),
                    v: Box::new(std::array::from_fn(|i| RsStimme::neu(i, &e))),
                }
            }
            "metall" => {
                let e = crate::metall::Einstellung::neu(w("gruppe") == 1.0, w("schnitt"), w("saat") as u32, sr);
                Schritt::Metall {
                    ein: crate::metall::EIN.map(|p| q(p)),
                    aus: aus(k, "aus"),
                    huelle: aus(k, "huelle"),
                    e,
                    m: Box::new(std::array::from_fn(|i| crate::metall::Stimme::neu(i, &e))),
                }
            }
            "fm" => Schritt::Fm {
                hz: q("hz"),
                gate: q("gate"),
                trig: q("trig"),
                vel: q("vel"),
                index: q("index"),
                rueck: q("rueck"),
                zeit: q("zeit"),
                op: Box::new(std::array::from_fn(|n| q(crate::fm::OP_EIN[n]))),
                aus: aus(k, "aus"),
                e: crate::fm::Einstellung::aus_werten(&w),
                v: Box::new(std::array::from_fn(crate::fm::Stimme::mit_nr)),
                spitze: crate::spitze::Spitze::default(),
            },
            "granular" => {
                // the input `quelle` connected: all sources are built and every grain picks one; the sample file (if any) is read here
                let mehr = eingang.contains_key(&(k.to_string(), "quelle".to_string()));
                let e = crate::granular::Einstellung { quelle: w("quelle") as usize, grund: w("grund"), streuung: w("streuung"), saat: w("saat") as u32, mehr };
                let daten = match knoten[k].datei.as_deref() {
                    Some(name) if mehr || e.quelle == 3 => {
                        let wz = wurzel.ok_or_else(|| Fehler::Datei { knoten: k.to_string(), grund: "no sample root".to_string() })?;
                        Some(lade_datei(wz, name, k, &mut geladen)?)
                    }
                    None if e.quelle == 3 && !mehr => return Err(Fehler::FehlenderWert { knoten: k.to_string(), wert: "datei".to_string() }),
                    _ => None,
                };
                Schritt::Granular {
                    streuung: q("streuung"),
                    quelle: q("quelle"),
                    fenster_form: q("fenster_form"),
                    reverse: q("reverse"),
                    budget: w("kornbudget") as f32,
                    hz: q("hz"),
                    trig: q("trig"),
                    gate: q("gate"),
                    x: q("x"),
                    groesse: q("groesse"),
                    dichte: q("dichte"),
                    pos: q("pos"),
                    pos_zufall: q("pos_zufall"),
                    tonhoehe: q("tonhoehe"),
                    ton_zufall: q("ton_zufall"),
                    breite: q("breite"),
                    fenster: q("fenster"),
                    frieren: q("frieren"),
                    wl: aus(k, "l"),
                    wr: aus(k, "r"),
                    e,
                    // the table or the ring buffer is allocated here, at translation
                    m: {
                        let mut m = Box::new(crate::granular::Material::neu_mit(&e, w("tabelle") as usize, w("puffer"), sr, daten.as_deref()));
                        if w("shadow") == 1.0 {
                            m.add_shadow();
                        }
                        m
                    },
                    g: Box::new(std::array::from_fn(|i| crate::granular::Stimme::neu(i, &e))),
                }
            }
            "saite" => {
                let e = crate::saite::Einstellung::neu(w("anreger") as usize, w("koerper") as usize, w("saat") as u32, sr);
                Schritt::Saite {
                    x: q("x"),
                    hz: q("hz"),
                    trig: q("trig"),
                    vel: q("vel"),
                    ausklang: q("ausklang"),
                    daempfung: q("daempfung"),
                    hell: q("hell"),
                    lage: q("lage"),
                    koerper_mix: q("koerper_mix"),
                    aus: aus(k, "aus"),
                    e,
                    s: Box::new(std::array::from_fn(|i| SaStimme::neu(i, &e, sr))),
                }
            }
            "kamm" => Schritt::Kamm { x: q("x"), hz: q("hz"), fb: q("fb"), daempf: q("daempf"), mix: q("mix"), aus: aus(k, "aus"), k: (0..g.stimmen).map(|_| crate::kamm::Kamm::neu(sr)).collect() },
            "formant" => Schritt::Formant { x: q("x"), vokal: q("vokal"), versatz: q("versatz"), q: q("q"), mix: q("mix"), aus: aus(k, "aus"), f: Box::new([crate::formant::Stimme::neu(); N]) },
            "ms20" => Schritt::Ms20 { x: q("x"), cutoff: q("cutoff"), reso: q("reso"), antrieb: q("antrieb"), tp: aus(k, "tp"), hp: aus(k, "hp"), modus: w("modus") as u8, f: Box::new([crate::ms20::Ms20::default(); N]) },
            "trommeln" => {
                let e = crate::trommeln::Einstellung::neu(w("modell") as u8, w("schnitt"), w("saat") as u32, sr);
                Schritt::Trommeln { ein: crate::trommeln::EIN.map(|p| q(p)), aus: aus(k, "aus"), e, t: Box::new(crate::trommeln::Kit::neu(&e)) }
            }
            "falter" => Schritt::Falter { x: q("x"), antrieb: q("antrieb"), symmetrie: q("symmetrie"), form: q("form"), aus: aus(k, "aus"), ueber: w("ueber") == 1.0, f: Box::new(std::array::from_fn(|_| crate::falter::Falter::default())) },
            "drift" => Schritt::Drift { rate: q("rate"), fest: q("fest"), aus: aus(k, "aus"), d: std::array::from_fn(|i| crate::drift::Drift::neu(i, w("saat") as u32)), saat: w("saat") as u32 },
            "jitter" => Schritt::Jitter { rate: q("rate"), ct: q("ct"), db: q("db"), cent: aus(k, "cent"), dezibel: aus(k, "dezibel"), ratio: aus(k, "ratio"), gain: aus(k, "gain"), j: Box::new(std::array::from_fn(|i| crate::jitter::Jitter::neu(i, w("saat") as u32))), saat: w("saat") as u32 },
            "labor" => Schritt::Labor { x: q("x"), l: q("l"), r: q("r"), st: std::array::from_fn(|i| q(crate::labor::EIN[3 + i])), wl: aus(k, "l"), wr: aus(k, "r"), b: Box::new(crate::labor::Block::neu(sr, w("ueber"))) },
            "remix" => Schritt::Remix { x: q("x"), l: q("l"), r: q("r"), st: std::array::from_fn(|i| q(crate::remix::EIN[3 + i])), wl: aus(k, "l"), wr: aus(k, "r"), b: Box::new(crate::remix::Block::neu(sr)) },
            "buildup" => Schritt::BuildUp {
                ein: Box::new(std::array::from_fn(|i| q(crate::buildup::EIN[i]))),
                wl: aus(k, "l"),
                wr: aus(k, "r"),
                b: Box::new(crate::buildup::BuildUp::new(sr)),
            },
            "eingang" => Schritt::Eingang { wl: aus(k, "l"), wr: aus(k, "r") },
            "ausgang" => Schritt::Ausgang { x: q("x"), l: q("l"), r: q("r") },
            andere => unreachable!("Art {andere} ist oben geprüft"),
        };
        let mut s = s;
        s.spitze_zaehle(messen && !getaintet.contains(*k));
        schritte.push(s);
    }
    let latenz = reihe.iter().filter(|k| art_von[**k].art == "ausgang").map(|k| lat[*k]).max().unwrap_or(0);
    // Start position per knob: `vorgabe` of the first `regler` node of a number in document order (as the page's `reglerBereiche` reads it)
    let mut vorgaben = [0.5f32; REGLER];
    let mut gesehen = [false; REGLER];
    // Latched knobs: bit nr-1 is set when the `regler` nodes of that number say `rastet` 1. Equal numbers must agree.
    let mut rastend = 0u64;
    for k in g.knoten.iter().filter(|k| k.art == "regler") {
        let nr = k.werte.get("nr").copied().unwrap_or(0.0) as usize;
        let rastet = k.werte.get("rastet").copied().unwrap_or(0.0) == 1.0;
        if (1..=REGLER).contains(&nr) && !gesehen[nr - 1] {
            gesehen[nr - 1] = true;
            vorgaben[nr - 1] = k.werte.get("vorgabe").copied().unwrap_or(0.5);
            rastend |= (rastet as u64) << (nr - 1);
        } else if (1..=REGLER).contains(&nr) && ((rastend >> (nr - 1)) & 1 == 1) != rastet {
            return Err(Fehler::Wert { knoten: k.id.clone(), wert: "rastet".to_string(), grund: "knobs with the same nr must agree on rastet" });
        }
    }
    let wache: Vec<u32> = if messen {
        reihe.iter()
            .filter(|k| !getaintet.contains(**k) && !matches!(art_von[**k].art, "eingang" | "ausgang"))
            .flat_map(|k| art_von[*k].aus.iter().map(move |p| (*k, *p)))
            // the outputs of `note` that keep their value without a voice (instrument mode) are sources, not watched
            .filter(|(k, p)| crate::ruhe::wache_port(art_von[*k].art, p))
            .map(|(k, p)| slot[&(k.to_string(), p.to_string())] as u32)
            .collect()
    } else {
        Vec::new()
    };
    let mut p = Programm::neu(g.name, g.stimmen, sr, schritte, n_slots, verzoegert.into_iter().collect(), regler_namen, latenz, vorgaben, rastend);
    p.setze_wache(wache);
    // a knob that came to the graph later costs nothing at 0 (nullen.rs)
    if let Some((nr, _)) = p.regler_namen.iter().find(|(_, name)| g.anfang.contains_key(name)) {
        let nr = *nr;
        p.setze_spaeten_regler(nr);
    }
    Ok(p)
}
