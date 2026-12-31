//! S13: convention lint over every shipped example graph (`beispiele/*.json`).
//!
//! The rules are the mechanical form of the knob convention K8 and of the sound audit of 2026-11-01:
//!  * every `regler` node has a name in `regler_namen`, and every name belongs to a `regler` node,
//!  * every `regler` node feeds something (no dead knob),
//!  * the pad family (`juno-pad*`) keeps knobs 1..5 as Cutoff, Resonance, Env amount, Attack, Release,
//!  * every `delay` and `hall` node has its `mix` input fed by an edge (a knob), except the allow-listed wet-only send,
//!  * on a fixed probe, no graph has DC above -50 dBFS and none peaks above 0.9 (pre-clamp, both sides).
//!
//! The probe is the one of the offline renderer (`examples/render.rs`): instruments play A2 C#3 E3 A3 at 0.5 s each, then
//! the chord for 1.5 s, then 1.5 s of tail; effect graphs get a synthetic 120 BPM loop (kick, hats, saw bass, chord
//! stab, peak -6 dBFS) of 6 s plus 1.5 s of tail. Every knob sits at the graph's `vorgabe` (0.5 where the graph names none), as the page loads it.
//!
//! `BEISPIELE_DIR=/path` points the lint at another directory (used to show the lint red on the old graphs). Without it the
//! lint also covers the recipe patches in `demos/recipes/` (named `rezepte/<file>`).
#[path = "common/mod.rs"]
mod gemeinsam;
use baukasten_dsp::{uebersetze_mit_wurzel, Programm, REGLER};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
mod signals;
use signals::parallel;

const SR: f32 = 48_000.0;
const DC_GRENZE_DBFS: f32 = -50.0;
const SPITZE_GRENZE: f32 = 0.9;

/// Arts that produce a wet signal and so need a mix knob (the rule below). Arts that do not exist yet never match.
const NASS_ARTEN: &[&str] = &["delay", "hall", "fdn", "rueckwaerts", "multitap", "feder"];

/// Graphs whose delay/hall mix is deliberately not a knob, each with its reason.
const MIX_OHNE_KNOB: &[(&str, &str)] = &[
    ("drums-loft", "wet-only room return: the dry kit is summed beside it and knob Hall is the level of the return"),
    ("fx-bandecho", "wet-only send return for fx/3, fx/4: the wet level is the send level, and those channels have no kern knobs yet"),
    ("fx-voice-box", "send effects: the echo and the hall run wet-only and their knobs (Echo, Space, the lever Throw) ride the send in front, so a tail rings on when they are turned down"),
    ("fx-space", "wet-only algorithmic tail; the blend and the dry/wet are knobs 6 and 1 after it"),
    ("space-raum", "wet-only algorithmic tail; the blend and the dry/wet are knobs 6 and 1 after it"),
    ("space-platte", "wet-only algorithmic tail; the blend and the dry/wet are knobs 6 and 1 after it"),
    ("space-kammer", "wet-only algorithmic tail; the blend and the dry/wet are knobs 6 and 1 after it"),
    ("fx-delay-sync", "wet-only effect return (arr-bk slice 4): the delay's own mix stays at 1 and the dry is subtracted; the wet level is the Level knob and the send level"),
    ("fx-echo", "wet-only delay lines inside an external feedback loop; the dry/wet is the Mix knob after the loop"),
    ("fx-shimmer", "wet-only hall inside the shimmer feedback loop (hall, pitch shift, leitung); the dry/wet is the Mix knob after the loop"),
    ("fx-taps", "the tap block and the smear diffusion run wet-only (the device subtracts the block's input from its output); the dry/wet is the Mix knob after tone and smear"),
    ("fx-filterstimmen", "the four voice delays run wet-only (the device subtracts the feedback delay's output from theirs); the dry/wet is the Mix knob after the voices"),
    ("fx-pitch-glatt", "the reverse block is one mode of a selector (Mode Reverse), not a blend: its mix stays at 1 and the dry/wet is the Mix knob after the delays"),
    ("fx-pitch-glatt-dual", "as fx-pitch-glatt, in both units: the reverse block is one mode of a selector, not a blend; the dry/wet is the Mix knob of each unit"),
    ("fx-feinpitch", "the beat synced delays are the Tempo Sync half of a selector in the loop of each voice, wet-only (the dry is subtracted); the dry/wet is the Mix knob after the voices"),
    ("fx-rueck-pitch", "wet-only reverse delays inside external feedback loops (reverse delay, pitch shift, leitung); the dry/wet is the Mix knob after the voices"),
    ("fx-hall-weit", "wet-only fdn inside an external feedback loop; the dry/wet is the Mix knob after the loop"),
    ("fx-hall-stereoraum", "wet-only fdn and multitap (each with its own mix fixed at 1, the multitap's dry copy subtracted); the dry/wet is the Mix knob after them"),
    ("fx-hall-typen", "wet-only fdn and multitap (each with its own mix fixed at 1, the multitap's dry copy subtracted); the dry/wet is the Mix knob after them"),
    ("fx-drei-mikro", "wet-only fdn and multitaps (each with its own mix fixed at 1, the multitap's dry copy subtracted); the dry/wet is the Mix knob after them"),
    ("fx-hall-zerr", "wet-only delay, reverb and reverse nodes at mix 1 inside the tail; the dry/wet is the Mix knob after the tail"),
    ("fx-hall-schimmer", "wet-only hall inside the pitch-shift feedback loop (reverb, delay, band split, two shifters, leitung); the dry/wet is the Mix knob after the loop"),
    ("fx-feder-physik", "wet-only spring tank at mix 1 (the dry is subtracted again); the Mix knob scales the wet after the damping stage, so that Mix 0 leaves the dry path alone"),
    ("stab", "wet-only sends: the Echo and Spring knobs scale what goes into the delay and the spring, so closing a send lets the tail ring out"),
    ("rumble-kick", "wet-only room for the rumble tail; the Rumble knob scales it behind the drive and the duck"),
    ("fx-rumble", "wet-only room for the rumble tail; the Rumble knob is its level and the Dry knob the level of the input"),
    ("engine-room", "wet-only room: Distance sets the send into the hall and the level of the direct sound"),
    ("dub-siren", "wet-only delay inside an external feedback loop and a wet-only spring; the echo is turned by the Echo send and Feedback, the spring by its own knob"),
    ("fx-exit", "wet-only echo of the way out: Feedback and Way feed it and the dry/wet is the Mix knob after it"),
    ("fx-punch", "wet-only echo and hall behind the Throw and Wash keys; a key opens what goes in and the tail rings on, the dry/wet is the Mix knob after them"),
    ("ping", "wet-only sends: the Space knob scales what goes into the echo and the room, so closing it lets the tail ring out"),
    ("fx-shift-echo", "wet-only delay inside an external feedback loop with the frequency shifter; the dry/wet is the Mix knob after the loop"),
    ("fx-tape-dub", "wet-only heads inside an external feedback loop and a wet-only spring; the spring is its own knob, the dry/wet the Mix knob after both"),
];

fn beispiele_dir() -> PathBuf {
    match std::env::var_os("BEISPIELE_DIR") {
        Some(d) => PathBuf::from(d),
        None => Path::new(env!("CARGO_MANIFEST_DIR")).join("demos"),
    }
}

fn graphen_in(dir: &Path, praefix: &str) -> Vec<(String, String)> {
    std::fs::read_dir(dir).expect("beispiele dir")
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().map_or(false, |x| x == "json") && p.file_name().map_or(false, |n| n != "MANIFEST.json"))
        .map(|p| (format!("{praefix}{}", p.file_stem().unwrap().to_string_lossy()), std::fs::read_to_string(&p).unwrap()))
        .collect()
}

fn alle_graphen() -> Vec<(String, String)> {
    let mut v = graphen_in(&beispiele_dir(), "");
    assert!(v.len() >= 22, "found only {} example graphs", v.len());
    if std::env::var_os("BEISPIELE_DIR").is_none() {
        let r = graphen_in(&beispiele_dir().join("recipes"), "rezepte/");
        assert_eq!(r.len(), 46, "recipe patches");
        v.extend(r);
    }
    v.sort();
    v
}

/// A sample root holding the generated probe, for the sampler example (nothing is stored in the repo).
fn probe_wurzel() -> PathBuf {
    static W: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    W.get_or_init(|| {
        let w = std::env::temp_dir().join(format!("bk-s13-konvention-{}", std::process::id()));
        std::fs::create_dir_all(&w).unwrap();
        std::fs::write(w.join("orchester-schlag.f32"), baukasten_dsp::proben::bytes(&baukasten_dsp::proben::orchester_schlag(48_000.0))).unwrap();
        // S22: sampler-fairlight reads the hit as three detune slices.
        std::fs::write(w.join("orchester-schlag-schichten.f32"), baukasten_dsp::proben::bytes(&baukasten_dsp::proben::orchester_schlag_schichten(48_000.0))).unwrap();
        // the factory bank of the `amiga` device (tracker stage 4)
        baukasten_dsp::proben::schreibe_amiga_werk(&w);
        baukasten_dsp::proben::schreibe_vcsl_werk(&w);   // the acoustic key graphs read their packs
        // fx-space reads its shipped IRs from the graph folder
        baukasten_dsp::proben::schreibe_space_werk(&w);
        // S21 fx-federhall reads its spring IR from the graph folder (merge S13 + S21).
        std::fs::write(w.join("feder-ir.f32"), baukasten_dsp::proben::bytes(&baukasten_dsp::proben::feder_ir(48_000.0))).unwrap();
        // synth-phoenix reads the shipped partial files (phoenix/*.phx)
        for q in std::fs::read_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("phoenix")).unwrap().flatten().filter(|q| q.path().extension().is_some_and(|x| x == "phx")) {
            std::fs::copy(q.path(), w.join(q.file_name())).unwrap();
        }
        w
    }).clone()
}

fn lade(name: &str, json: &str) -> Programm {
    uebersetze_mit_wurzel(json, SR, Some(&probe_wurzel())).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn knoten(j: &serde_json::Value) -> &Vec<serde_json::Value> { j["knoten"].as_array().unwrap() }
fn kanten(j: &serde_json::Value) -> Vec<(String, String)> {
    j["kanten"].as_array().unwrap().iter().map(|k| (k["von"].as_str().unwrap().to_string(), k["nach"].as_str().unwrap().to_string())).collect()
}

struct Mass { spitze: f32, rms_db: f32, dc: f32 }

/// A drum kit graph (a `trommeln` node, or the sampled Loft Kit): its probe strikes the drums of the kit instead of A2 C#3 E3 A3.
fn ist_kit(json: &str) -> bool {
    let j: serde_json::Value = serde_json::from_str(json).unwrap();
    j["name"] == "drums-loft" || knoten(&j).iter().any(|k| k["art"] == "trommeln")
}

/// The probe driver. It steps one or two programs (lockstep) through the probe; after every output sample `f` sees the
/// samples of all programs and returns `false` to stop the probe early. Every action is applied to every program, in the same order.
struct Treiber<'a, F: FnMut(&[(f32, f32)]) -> bool> { ps: Vec<&'a mut Programm>, f: F, aus: bool }
impl<F: FnMut(&[(f32, f32)]) -> bool> Treiber<'_, F> {
    fn sample(&mut self) {
        if self.aus { return; }
        let mut ys = [(0.0f32, 0.0f32); 2];
        for (i, p) in self.ps.iter_mut().enumerate() { ys[i] = p.sample_stereo(); }
        if !(self.f)(&ys[..self.ps.len()]) { self.aus = true; }
    }
    fn spiele(&mut self, s: f32) { for _ in 0..(s * SR) as usize { self.sample(); } }
    fn an(&mut self, n: u8, v: f32) { for p in self.ps.iter_mut() { p.note_an(n, v); } }
    fn ab(&mut self, n: u8) { for p in self.ps.iter_mut() { p.note_aus(n); } }
    fn alle_aus(&mut self) { for p in self.ps.iter_mut() { p.alle_aus(); } }
}

/// Kit probe: every drum of the kit once, a quarter of a second apart (kick, snare, clap, rim, three toms, closed hat, open hat,
/// pedal hat, crash, ride, cowbell, clave, plus note 35 = 808 Boom; velocity 0.8), then a stack of kick + snare + closed hat + clap struck together,
/// then 1.5 s of tail. Notes the kit does not play (cowbell and clave on the 909) stay silent.
fn spiele_kit_probe<F: FnMut(&[(f32, f32)]) -> bool>(t: &mut Treiber<F>) {
    for n in [36u8, 35, 38, 39, 37, 41, 45, 48, 42, 46, 44, 49, 51, 56, 75] {
        t.an(n, 0.8);
        t.spiele(0.125);
        t.ab(n);
        t.spiele(0.125);
    }
    for n in [36u8, 38, 42, 39] { t.an(n, 0.8); }
    t.spiele(0.125);
    t.alle_aus();
    t.spiele(1.5);
}

/// Play the probe through the programs `ps` (knobs as set by the caller; all the same graph, so `hat_eingang` is the same) and call `f`
/// after every output sample until it returns `false`. `kit`: use the kit probe.
fn treibe_probe<F: FnMut(&[(f32, f32)]) -> bool>(ps: Vec<&mut Programm>, kit: bool, f: F) {
    let mut t = Treiber { ps, f, aus: false };
    for p in t.ps.iter_mut() { p.setze_takt(0.0, 2.0 / SR as f64); }
    if kit {
        spiele_kit_probe(&mut t);
    } else if t.ps[0].hat_eingang() {
        for v in gemeinsam::musik_probe().into_iter().chain(std::iter::repeat(0.0).take(72_000)) {
            for p in t.ps.iter_mut() { p.setze_eingang(v, v); }
            t.sample();
        }
    } else {
        for n in [45u8, 49, 52, 57] { t.an(n, 0.8); t.spiele(0.5); t.ab(n); }
        for n in [45u8, 49, 52, 57] { t.an(n, 0.8); }
        t.spiele(1.5);
        t.alle_aus();
        t.spiele(1.5);
    }
}

/// Play the probe through `p` (knobs as set by the caller) and return the stereo output. `kit`: use the kit probe.
fn spiele_probe(p: &mut Programm, kit: bool) -> Vec<(f32, f32)> {
    let mut y: Vec<(f32, f32)> = Vec::new();
    treibe_probe(vec![p], kit, |s| { y.push(s[0]); true });
    y
}

/// Play the probe through `a` and `b` in lockstep and stop at the first sample where they differ in any bit-visible value
/// (`!=` on the floats, the same test as the old `max |a - b| == 0`, except NaN). Returns (sample index, a, b), or `None` when the whole probe is identical.
fn erster_unterschied(a: &mut Programm, b: &mut Programm, kit: bool) -> Option<(usize, (f32, f32), (f32, f32))> {
    let (mut i, mut gefunden) = (0usize, None);
    treibe_probe(vec![a, b], kit, |s| {
        if s[0].0 != s[1].0 || s[0].1 != s[1].1 { gefunden = Some((i, s[0], s[1])); return false; }
        i += 1;
        true
    });
    gefunden
}

/// Render the probe at the default knobs and measure peak (pre-clamp), RMS over the active frames and DC (largest side).
fn messe(name: &str, json: &str) -> Mass {
    let mut p = lade(name, json);
    let y = spiele_probe(&mut p, ist_kit(json));
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()), "{name}: not finite");
    assert_eq!(p.rettungen, 0, "{name}: rescued");
    let spitze = y.iter().fold(0.0f32, |m, (l, r)| m.max(l.abs()).max(r.abs()));
    let (sl, sr) = y.iter().fold((0.0f64, 0.0f64), |a, (l, r)| (a.0 + *l as f64, a.1 + *r as f64));
    let dc = (sl / y.len() as f64).abs().max((sr / y.len() as f64).abs()) as f32;
    let m: Vec<f32> = y.iter().map(|(l, r)| (l + r) / 2.0).collect();
    let aktiv: Vec<f32> = m.chunks(2_400).filter(|c| (c.iter().map(|v| v * v).sum::<f32>() / c.len() as f32).sqrt() > 1e-3).flatten().cloned().collect();
    let rms = (aktiv.iter().map(|v| v * v).sum::<f32>() / aktiv.len().max(1) as f32).sqrt();
    Mass { spitze, rms_db: 20.0 * rms.max(1e-9).log10(), dc }
}

#[test]
fn jeder_regler_hat_einen_namen_und_einen_abnehmer() {
    for (name, json) in alle_graphen() {
        let j: serde_json::Value = serde_json::from_str(&json).unwrap();
        let p = lade(&name, &json);
        let regler: BTreeSet<usize> = knoten(&j).iter().filter(|k| k["art"] == "regler").map(|k| k["nr"].as_u64().unwrap() as usize).collect();
        let benannt: BTreeSet<usize> = p.regler_namen.iter().map(|(n, _)| *n).collect();
        assert!(regler.is_subset(&benannt), "{name}: knobs without a name in regler_namen: {:?}", regler.difference(&benannt).collect::<Vec<_>>());
        assert!(benannt.is_subset(&regler), "{name}: names without a regler node: {:?}", benannt.difference(&regler).collect::<Vec<_>>());
        assert!(p.regler_namen.iter().all(|(n, s)| (1..=REGLER).contains(n) && !s.trim().is_empty()), "{name}: empty name");
        let k = kanten(&j);
        // a knob may also feed the graph as a macro source of a modulation slot (format baukasten/3: "quelle": "regler:k<nr>")
        // (as the source, or as `via` that scales the depth of a slot: the sweep test below proves it changes the sound)
        let makro: BTreeSet<String> = j["modulation"].as_array().map(|m| m.iter().flat_map(|s| ["quelle", "via"].into_iter().filter_map(|f| s[f].as_str().map(String::from))).collect()).unwrap_or_default();
        for r in knoten(&j).iter().filter(|k| k["art"] == "regler") {
            let id = r["id"].as_str().unwrap();
            let als_quelle = makro.contains(&format!("regler:k{}", r["nr"].as_u64().unwrap()));
            assert!(als_quelle || k.iter().any(|(von, _)| von.split('.').next() == Some(id)), "{name}: regler {id} feeds nothing (dead knob)");
        }
    }
}

#[test]
fn pad_familie_haelt_die_knopfnummern_1_bis_5() {
    let soll = ["Cutoff", "Resonance", "Env amount", "Attack", "Release"];
    let mut gesehen = 0;
    for (name, json) in alle_graphen() {
        if !name.starts_with("juno-pad") { continue; }
        gesehen += 1;
        let p = lade(&name, &json);
        for (i, s) in soll.iter().enumerate() {
            assert_eq!(p.regler_namen.iter().find(|(n, _)| *n == i + 1).map(|(_, s)| s.as_str()), Some(*s), "{name}: knob {}", i + 1);
        }
        // `Velocity` sits behind the family's eight (tests/velocity.rs)
        assert_eq!(p.regler_namen.iter().filter(|(_, s)| s.as_str() != "Velocity").count(), 8, "{name}: all 8 knobs of the pad family named");
    }
    assert_eq!(gesehen, 4, "juno-pad, -hall, -echo, -dyn");
}

/// The node `id` is a regler or one of its inputs (the sources of the edges into it, up to 8 steps back) is.
fn stammt_von_regler(j: &serde_json::Value, k: &[(String, String)], id: &str, tiefe: usize) -> bool {
    if knoten(j).iter().any(|r| r["id"] == id && r["art"] == "regler") {
        return true;
    }
    tiefe < 8 && k.iter().filter(|(_, nach)| nach.split('.').next() == Some(id)).any(|(von, _)| stammt_von_regler(j, k, von.split('.').next().unwrap(),
        tiefe + 1))
}

#[test]
fn delay_und_hall_mix_haengen_an_einem_knopf() {
    let mut geprueft = 0;
    for (name, json) in alle_graphen() {
        if MIX_OHNE_KNOB.iter().any(|(n, grund)| { assert!(!grund.is_empty()); *n == name }) { continue; }
        let j: serde_json::Value = serde_json::from_str(&json).unwrap();
        let k = kanten(&j);
        for n in knoten(&j).iter().filter(|n| NASS_ARTEN.iter().any(|a| n["art"] == *a)) {
            let id = n["id"].as_str().unwrap();
            let ziel = format!("{id}.mix");
            let speisende: Vec<&String> = k.iter().filter(|(_, nach)| *nach == ziel).map(|(von, _)| von).collect();
            assert!(!speisende.is_empty(), "{name}: {} node {id} has a fixed mix, wire a regler to {ziel}", n["art"]);
            // a knob may reach the mix through a clamp or a modulation sum (rawline-stimme: knob + LFO term): trace the edges back to a regler
            let von_regler = speisende.iter().any(|v| stammt_von_regler(&j, &k, v.split('.').next().unwrap(), 0));
            assert!(von_regler, "{name}: {ziel} is fed by {speisende:?}, not by a regler");
            geprueft += 1;
        }
    }
    assert!(geprueft >= 5, "positive control: expected at least 5 delay/hall nodes, saw {geprueft}");
}

#[test]
fn sondergrund_liste_ist_ehrlich() {
    // the allow-list may only name graphs that exist, and each of them really has a fixed delay/hall mix (else the entry is stale)
    let alle = alle_graphen();
    for (n, _) in MIX_OHNE_KNOB {
        let (_, json) = alle.iter().find(|(name, _)| name == n).unwrap_or_else(|| panic!("allow-list names unknown graph {n}"));
        let j: serde_json::Value = serde_json::from_str(json).unwrap();
        let k = kanten(&j);
        assert!(knoten(&j).iter().any(|x| NASS_ARTEN.iter().any(|a| x["art"] == *a) && !k.iter().any(|(_, nach)| *nach == format!("{}.mix", x["id"].as_str().unwrap()))), "{n}: stale allow-list entry");
    }
}

#[test]
fn kein_gleichanteil_und_keine_uebersteuerung_auf_der_probe() {
    let dc_grenze = 10f32.powf(DC_GRENZE_DBFS / 20.0);
    let fehler: Vec<String> = parallel(&alle_graphen(), |(name, json)| {
        let mut fehler = Vec::new();
        let m = messe(name, json);
        println!("MESS {name:20} peak {:.3} ({:5.1} dB)  rms {:6.1} dB  dc {:.5} ({:6.1} dBFS)", m.spitze, 20.0 * m.spitze.log10(), m.rms_db, m.dc, 20.0 * m.dc.max(1e-9).log10());
        if m.dc > dc_grenze { fehler.push(format!("{name}: DC {:.1} dBFS above {DC_GRENZE_DBFS}", 20.0 * m.dc.log10())); }
        if m.spitze >= SPITZE_GRENZE { fehler.push(format!("{name}: peak {:.3} not below {SPITZE_GRENZE}", m.spitze)); }
        // positive control: the probe really plays (a silent graph would pass both limits trivially)
        if m.rms_db < -60.0 { fehler.push(format!("{name}: silent on the probe ({:.1} dB)", m.rms_db)); }
        fehler
    }).into_iter().flatten().collect();
    assert!(fehler.is_empty(), "convention violations:\n  {}", fehler.join("\n  "));
}

/// Knobs that legitimately do nothing on the probe, each with its reason. Everything else must change the sound.
const LOWLINE_MOD_AUS: &str = concat!(
    "the mod LFO acts only through Mod depth (the cutoff) and FM depth (the pitch); the probe leaves both at their default 0, where the LFO ",
    "is not heard (tests/lowline_stimme.rs plays rate, sync, division, range, shape, phase and retrigger at the LFO output)"
);
const LOWLINE_LEGATO: &str = concat!(
    "the slide acts only on a legato note (a note that starts while the previous one is held); the probe plays one single note ",
    "(tests/lowline_stimme.rs plays the slide on two legato notes)"
);
const RAWLINE_AKZENT_AUS: &str = concat!(
    "Accent, Accent decay and Accent sweep act only on a note with the latched Accent step k25 set; the probe plays one plain note ",
    "(tests/rawline_stimme.rs zeile_3, zeile_4 and k14_accent_decay_haelt_den_akzentimpuls_laenger and reverb_ffi/tests/bk_rawline_instanz.rs play the accent)"
);
const RAWLINE_SCHICHT_AUS: &str = concat!(
    "the layer knobs act only through the layer level k18, which the probe leaves at its default 0 (the layer is silent); ",
    "tests/rawline_stimme.rs zeile_6_unison_7_spread_1 and schichtpegel_0 play the layer and the unison"
);
const RAWLINE_ECHO_AUS: &str = concat!(
    "the echo knobs act only through the echo mix k29, which the probe leaves at its default 0 (dry only); ",
    "tests/rawline_stimme.rs echo_mix_0_ist_trocken plays time, feedback, width and the cuts"
);
const RAWLINE_MOD_AUS: &str = concat!(
    "a modulator acts only with a target and a depth: the probe leaves the target Off and the depth 0, where the LFO is not heard ",
    "(tests/rawline_stimme.rs mod1_*, mod2_* play rate, shape, sync, mode and target)"
);
const RAWLINE_BAND_AUS: &str = concat!(
    "the band knobs act through the bands: the probe sweeps them at the default Band mix 0, where the bands are bypassed, so the resonator, character, ",
    "input, drives, gains and edges are dead there and Band solo changes nothing audible; ",
    "tests/rawline_stimme.rs band_knoepfe_wirken_bei_band_mix_1 (k52..k54, k59..k61), band_solo_*, die_split_knoepfe_*, mod_ziel_band_drive_* and band_mix_0_* \
        play them"
);
const BACKLINE_GATE: &str = concat!(
    "acts only through its gate (Tremolo, Wah, Bend, Late Vibrato, Hold or Clean Low), which the probe leaves at 0, so older settings ",
    "sound as they did (tests/synth_backline.rs opens each gate)"
);
const REGLER_OHNE_WIRKUNG_AUF_DER_PROBE: &[(&str, usize, &str)] = &[
    ("synth-brass-section", 20, "Slide glides a voice from the note it played before; the probe gives every note of this eight voice section a fresh voice. tests/synth_brass.rs `every_later_knob_changes_the_sound` plays two chords"),
    ("synth-backline", 7, "Vel Mute chokes soft notes only; the probe plays at full velocity (tests/synth_backline.rs opens each gate of this graph)"),
    ("synth-backline", 27, BACKLINE_GATE), ("synth-backline", 34, BACKLINE_GATE), ("synth-backline", 35, BACKLINE_GATE),
    ("synth-backline", 38, BACKLINE_GATE), ("synth-backline", 40, BACKLINE_GATE), ("synth-backline", 41, BACKLINE_GATE),
    ("synth-backline", 42, BACKLINE_GATE),
    // the same graph with one voice
    ("synth-backline-solo", 7, "Vel Mute chokes soft notes only; the probe plays at full velocity (tests/synth_backline.rs opens each gate of this graph)"),
    ("synth-backline-solo", 27, BACKLINE_GATE), ("synth-backline-solo", 34, BACKLINE_GATE), ("synth-backline-solo", 35, BACKLINE_GATE),
    ("synth-backline-solo", 38, BACKLINE_GATE), ("synth-backline-solo", 40, BACKLINE_GATE), ("synth-backline-solo", 41, BACKLINE_GATE),
    ("synth-backline-solo", 42, BACKLINE_GATE),
    ("rawline-stimme", 52, RAWLINE_BAND_AUS), ("rawline-stimme", 53, RAWLINE_BAND_AUS), ("rawline-stimme", 54, RAWLINE_BAND_AUS),
    ("rawline-stimme", 56, RAWLINE_BAND_AUS), ("rawline-stimme", 57, RAWLINE_BAND_AUS), ("rawline-stimme", 58, RAWLINE_BAND_AUS),
    ("rawline-stimme", 59, RAWLINE_BAND_AUS), ("rawline-stimme", 60, RAWLINE_BAND_AUS), ("rawline-stimme", 61, RAWLINE_BAND_AUS),
    ("rawline-stimme", 62, RAWLINE_BAND_AUS), ("rawline-stimme", 63, RAWLINE_BAND_AUS), ("rawline-stimme", 64, RAWLINE_BAND_AUS),
    ("synth-phoenix", 15, "Sound B is heard only while Morph is above 0; the probe leaves Morph at its default 0, where the output is sound A alone (tests/synth_phoenix.rs compares the two ends of Sound B at Morph 1)"),
    ("drums-909", 27, "the filter resonance acts only while the DJ filter is engaged; the probe leaves the filter at its neutral position 0.5, where it is bypassed"),
    ("drums-808", 29, "the filter resonance acts only while the DJ filter is engaged; the probe leaves the filter at its neutral position 0.5, where it is bypassed"),
    ("drums-909", 39, "Perc Level (lv_perc) scales the cowbell and the clave, which the 909 does not have: note 56 is a crash there and note 75 is silent, so no drum of the 909 belongs to this group. tests/trommeln_pegel.rs `gruppe_ist_isoliert` and measure_null.py (`drums-909`, case 'perc level has no 909 drum') pin that it changes nothing"),
    ("lowline-stimme", 13, LOWLINE_MOD_AUS), ("lowline-stimme", 16, LOWLINE_MOD_AUS), ("lowline-stimme", 17, LOWLINE_MOD_AUS),
    ("lowline-stimme", 18, LOWLINE_MOD_AUS), ("lowline-stimme", 19, LOWLINE_MOD_AUS), ("lowline-stimme", 20, LOWLINE_MOD_AUS),
    ("lowline-stimme", 21, LOWLINE_MOD_AUS),
    ("lowline-stimme", 15, concat!(
        "Sub mode picks the pump of the sub; the probe leaves Sub level at its default 0, where no sub is heard ",
        "(tests/lowline_stimme.rs sub_mode_k15 plays it)"
    )),
    ("lowline-stimme", 26, LOWLINE_LEGATO),
    ("rawline-stimme", 5, RAWLINE_AKZENT_AUS), ("rawline-stimme", 14, RAWLINE_AKZENT_AUS), ("rawline-stimme", 15, RAWLINE_AKZENT_AUS),
    ("rawline-stimme", 16, concat!(
        "Slide time acts only on a slide note (a legato note with the latched Slide step k26 set); the probe plays one single plain note ",
        "(tests/rawline_stimme.rs zeile_5 and reverb_ffi/tests/bk_rawline_instanz.rs play the slide)"
    )),
    ("rawline-stimme", 19, RAWLINE_SCHICHT_AUS), ("rawline-stimme", 20, RAWLINE_SCHICHT_AUS), ("rawline-stimme", 21, RAWLINE_SCHICHT_AUS),
    ("rawline-stimme", 22, RAWLINE_SCHICHT_AUS), ("rawline-stimme", 27, RAWLINE_SCHICHT_AUS),
    ("rawline-stimme", 28, RAWLINE_ECHO_AUS), ("rawline-stimme", 30, RAWLINE_ECHO_AUS), ("rawline-stimme", 32, RAWLINE_ECHO_AUS),
    ("rawline-stimme", 33, RAWLINE_ECHO_AUS), ("rawline-stimme", 34, RAWLINE_ECHO_AUS),
    ("rawline-stimme", 38, RAWLINE_MOD_AUS), ("rawline-stimme", 39, RAWLINE_MOD_AUS), ("rawline-stimme", 40, RAWLINE_MOD_AUS),
    ("rawline-stimme", 41, RAWLINE_MOD_AUS), ("rawline-stimme", 42, RAWLINE_MOD_AUS), ("rawline-stimme", 43, RAWLINE_MOD_AUS),
    ("rawline-stimme", 44, RAWLINE_MOD_AUS), ("rawline-stimme", 45, RAWLINE_MOD_AUS), ("rawline-stimme", 46, RAWLINE_MOD_AUS),
    ("rawline-stimme", 47, RAWLINE_MOD_AUS), ("rawline-stimme", 48, RAWLINE_MOD_AUS), ("rawline-stimme", 49, RAWLINE_MOD_AUS),
    ("rawline-stimme", 50, RAWLINE_MOD_AUS), ("rawline-stimme", 51, RAWLINE_MOD_AUS),
    ("lowline-stimme", 31, LOWLINE_LEGATO),
    ("lowline-stimme", 28, "Pitch env decay shapes the pitch envelope; the probe leaves Pitch env depth at its default 0, where there is no envelope"),
    ("wavetable-chor", 8, WAVE_HUELLE_AUS),
    ("wavetable-chor", 9, WAVE_HUELLE_AUS),
    ("wavetable-reese", 8, WAVE_HUELLE_AUS),
    ("wavetable-reese", 9, WAVE_HUELLE_AUS),
    ("wavetable-supersaw", 8, WAVE_HUELLE_AUS),
    ("wavetable-supersaw", 9, WAVE_HUELLE_AUS),
    ("wavetable-reese", 11, WT_TIEFE_AUS), ("wavetable-reese", 13, WT_CHAOS_AUS), ("wavetable-reese", 16, WT_SUB_AUS),
    ("wavetable-supersaw", 11, WT_TIEFE_AUS), ("wavetable-supersaw", 13, WT_CHAOS_AUS), ("wavetable-supersaw", 16, WT_CHORUS_AUS),
    ("wavetable-chor", 11, WT_TIEFE_AUS), ("wavetable-chor", 13, WT_CHAOS_AUS), ("wavetable-chor", 17, WT_CHORUS_AUS),
    ("saege-ladder", 9, SAEGE_FILTER_HUELLE_AUS),
    ("saege-ladder", 10, SAEGE_FILTER_HUELLE_AUS),
    ("labor", 8, LABOR_DELAY_1_AUS),
    ("labor", 11, LABOR_DELAY_1_AUS),
    ("fx-remix", 2, REMIX_SZENE_RUHT),
    ("fx-remix", 3, REMIX_SZENE_RUHT),
    ("fx-remix", 4, REMIX_SZENE_RUHT),
    ("fx-remix", 5, REMIX_SZENE_RUHT),
    ("fx-remix", 26, REMIX_SZENE_RUHT),
    ("fx-remix", 6, REMIX_ISO_RUHT),
    ("fx-remix", 10, REMIX_PAD_RUHT),
    ("fx-remix", 11, REMIX_PAD_RUHT),
    ("fx-remix", 12, REMIX_PAD_RUHT),
    ("fx-remix", 13, REMIX_PAD_RUHT),
    ("fx-remix", 18, REMIX_PAD_RUHT),
    ("fx-remix", 19, REMIX_PAD_RUHT),
    ("fx-remix", 20, REMIX_PAD_RUHT),
    ("fx-remix", 21, REMIX_HEBEL_RUHT),
    ("fx-remix", 23, REMIX_HEBEL_RUHT),
    ("fx-remix", 24, REMIX_WEGE_GLEICH),
    ("fx-remix", 25, REMIX_WEGE_GLEICH),
    ("synth-neuro", 29, NEURO_OSC2_AUS),
    ("synth-neuro", 30, NEURO_OSC2_AUS),
    ("synth-neuro", 31, NEURO_OSC2_AUS),
    ("synth-neuro", 32, NEURO_LFO2_AUS),
    ("synth-neuro", 33, NEURO_LFO2_AUS),
    ("synth-neuro", 34, NEURO_LFO2_AUS),
    ("synth-neuro", 35, NEURO_LFO2_AUS),
    ("synth-neuro", 41, NEURO_DELAY_AUS),
    ("synth-neuro", 42, NEURO_DELAY_AUS),
    ("synth-neuro", 47, NEURO_WARP_AUS),
    ("synth-neuro", 48, NEURO_WARP_AUS),
    ("synth-neuro", 51, NEURO_PM_AUS),
    ("synth-neuro", 52, NEURO_CHAOS_AUS),
    ("synth-neuro", 59, NEURO_FAMILIE_AUS),
    ("synth-mono", 36, MONO_NUR_UEBER_G),
    ("synth-mono", 37, MONO_NUR_UEBER_G),
    ("synth-mono", 38, MONO_NUR_UEBER_G),
    ("synth-mono", 39, MONO_NUR_UEBER_G),
    ("synth-mono", 43, MONO_NUR_UEBER_G),
    ("synth-mono", 44, MONO_NUR_UEBER_G),
    ("synth-mono", 45, MONO_NUR_UEBER_G),
    ("synth-mono", 46, MONO_NUR_UEBER_G),
    ("synth-mono", 54, MONO_NUR_UEBER_G),
    ("synth-mono", 55, MONO_NUR_UEBER_G),
    ("synth-mono", 56, MONO_NUR_UEBER_G),
    ("synth-mono", 58, MONO_NUR_UEBER_G),
    ("synth-mono", 60, MONO_NUR_UEBER_G),
    ("synth-poly", 31, POLY_MODENV_AUS), ("synth-poly", 32, POLY_MODENV_AUS), ("synth-poly", 33, POLY_MODENV_AUS), ("synth-poly", 34, POLY_MODENV_AUS),
    ("synth-poly", 38, POLY_OSC2_AUS),
    ("synth-poly", 39, POLY_LFO2_AUS), ("synth-poly", 40, POLY_LFO2_AUS), ("synth-poly", 41, POLY_LFO2_AUS), ("synth-poly", 42, POLY_LFO2_AUS),
    ("synth-poly", 47, POLY_OSC2_AUS), ("synth-poly", 48, POLY_OSC2_AUS), ("synth-poly", 49, POLY_OSC2_AUS), ("synth-poly", 50, POLY_OSC2_AUS), ("synth-poly", 51, POLY_OSC2_AUS),
    ("synth-poly", 58, POLY_PM_AUS), ("synth-poly", 60, POLY_WARP_AUS), ("synth-poly", 62, POLY_CHAOS_AUS),
    ("synth-greif", 62, GREIF_GLIDE),
    ("synth-greif2", 62, GREIF_GLIDE),
    ("synth-kraken", 58, KRAKEN_GLIDE),
    ("drum-synth", 1, DRUMSYNTH_PAD),
    ("drum-synth", 2, DRUMSYNTH_PAD),
    ("drum-synth", 3, DRUMSYNTH_PAD),
    ("drum-synth", 4, DRUMSYNTH_PAD),
    ("drum-synth", 5, DRUMSYNTH_PAD),
    ("drum-synth", 6, DRUMSYNTH_PAD),
    ("drum-synth", 7, DRUMSYNTH_PAD),
    ("drum-synth", 8, DRUMSYNTH_PAD),
    ("drum-synth", 9, DRUMSYNTH_PAD),
    ("drum-synth", 10, DRUMSYNTH_PAD),
    ("drum-synth", 11, DRUMSYNTH_PAD),
    ("drum-synth", 12, DRUMSYNTH_PAD),
    ("drum-synth", 13, DRUMSYNTH_PAD),
    ("drum-synth", 14, DRUMSYNTH_PAD),
    ("drum-synth", 15, DRUMSYNTH_PAD),
    ("drum-synth", 16, DRUMSYNTH_PAD),
    ("drum-synth", 17, DRUMSYNTH_PAD),
    ("drum-synth", 18, DRUMSYNTH_PAD),
    ("drum-synth", 19, DRUMSYNTH_PAD),
    ("drum-synth", 20, DRUMSYNTH_PAD),
    ("drum-synth", 21, DRUMSYNTH_PAD),
    ("drum-synth", 22, DRUMSYNTH_PAD),
    ("drum-synth", 23, DRUMSYNTH_PAD),
    ("drum-synth", 24, DRUMSYNTH_PAD),
    ("drum-synth", 25, DRUMSYNTH_PAD),
    ("drum-synth", 26, DRUMSYNTH_PAD),
    ("drum-synth", 31, DRUMSYNTH_PAD),
    ("drum-synth", 32, DRUMSYNTH_PAD),
    ("drum-synth", 33, DRUMSYNTH_PAD),
    ("drum-synth", 34, DRUMSYNTH_PAD),
    ("synth-kraken", 52, KRAKEN_GREZO),
    ("synth-poly", 54, "glide runs from the pitch a voice had last; the probe's notes all land on voices that have not played yet (the first note of a voice sets the glide to its pitch), so there is nothing to glide from. tests/synth_poly.rs `glide_auf_der_stimme` plays two chords on the same voices"),
    // slice 1: Cypher Drive
    ("fx-drive", 7, DRIVE_CRUSH_RATE),
    ("fx-breite", 2, BREITE_MONO_PROBE),
    ("fx-eq-para", 11, EQ_BAND_FLAT),
    ("fx-eq-para", 15, "EQ in scales the four gain knobs, which start at 0 dB; the probe moves one knob, so the product stays 0 and the bells stay neutral. tests/fx_eq_para.rs `eq_aus_nimmt_die_glocken_und_laesst_die_cuts` sweeps it with the gains up"),
    ("fx-drive", 10, DRIVE_BAENDER_VOLL),
    ("fx-drive", 11, DRIVE_BAENDER_VOLL),
    ("fx-drive", 12, DRIVE_BAENDER_VOLL),
    ("fx-drive", 13, DRIVE_BAENDER_VOLL),
    // slice 4: echo
    ("fx-echo", 2, "Free time acts only while Time (knob 1) stands on its last position, Free; the probe leaves Time at 0.5 = 1/4 dotted, where the Free delay line has weight 0. tests/fx_echo.rs `die_freie_zeit_folgt_dem_knopf` plays it on Free"),
    // groove machines S1: TAKT voice
    ("takt-stimme", 5, TAKT_TOR),
    ("takt-stimme", 15, TAKT_TOR),
    ("takt-stimme", 16, TAKT_TOR),
    ("takt-stimme", 17, TAKT_TOR),
    ("takt-stimme", 18, TAKT_TOR),
    ("takt-stimme", 20, TAKT_TOR),
    ("takt-stimme", 22, TAKT_TOR),
    ("takt-stimme", 28, TAKT_TOR),
    ("takt-stimme", 30, TAKT_TOR),
    ("takt-stimme", 31, TAKT_TOR),
    ("takt-stimme", 32, TAKT_TOR),
    ("takt-stimme", 34, TAKT_TOR),
    ("takt-stimme", 35, TAKT_TOR),
    ("takt-stimme", 36, TAKT_TOR),
    ("takt-stimme", 38, TAKT_TOR),
    ("takt-stimme", 39, TAKT_TOR),
    ("takt-stimme", 40, TAKT_TOR),
    // slice 3: modulation
    ("fx-tremolo", 2, MODULATION_FREI_RATE),
    ("fx-chorus", 2, MODULATION_FREI_RATE),
    ("fx-flanger-sync", 2, MODULATION_FREI_RATE),
    ("fx-phaser-sync", 2, MODULATION_FREI_RATE),
    ("fx-kennlinie", 6,
     "the gain limit acts only on an expansion (Function below 0); the probe has Function at +0.5. fx_kennlinie.rs `grundpruefung` sweeps it at 0.1"),
    // wave 32: Dynamics Reverser
    ("fx-dynamik-wende", 1, DYNAMIK_WENDE_UNTER_SCHWELLE),
    ("fx-dynamik-wende", 2, DYNAMIK_WENDE_NEUTRAL),
    ("fx-dynamik-wende", 3, DYNAMIK_WENDE_NEUTRAL),
    ("fx-dynamik-wende", 4, DYNAMIK_WENDE_NEUTRAL),
    ("fx-dynamik-wende", 5, DYNAMIK_WENDE_NEUTRAL),
    ("fx-dynamik-wende", 6, DYNAMIK_WENDE_NEUTRAL),
    ("fx-dynamik-wende", 9, DYNAMIK_WENDE_NEUTRAL),
    ("fx-kanalzug", 5, KANALZUG_TOR_ZU),
    ("fx-kanalzug", 15, KANALZUG_EQ_FLACH),
    ("fx-kanalzug", 16, KANALZUG_EQ_FLACH),
    ("fx-kanalzug", 20, KANALZUG_EQ_FLACH),
    ("fx-kanalzug", 24, KANALZUG_EQ_FLACH),
    ("fx-kanalzug", 28, KANALZUG_EQ_FLACH),
    ("fx-kanalzug", 32, KANALZUG_EQ_FLACH),
    ("fx-kanalzug", 33, KANALZUG_EQ_FLACH),
    ("fx-kanalzug-gross", 5, KANALZUG_TOR_ZU),
    ("fx-kanalzug-gross", 22, KANALZUG_EQ_FLACH),
    ("fx-kanalzug-gross", 23, KANALZUG_EQ_FLACH),
    ("fx-kanalzug-gross", 27, KANALZUG_EQ_FLACH),
    ("fx-kanalzug-gross", 31, KANALZUG_EQ_FLACH),
    ("fx-kanalzug-gross", 35, KANALZUG_EQ_FLACH),
    ("fx-kanalzug-gross", 39, KANALZUG_EQ_FLACH),
    ("fx-kanalzug-gross", 40, KANALZUG_EQ_FLACH),
    ("fx-kanalzug-gross", 42, KANALZUG_EQ_FLACH),
    ("fx-kanalzug-gross", 59, KANALZUG_GROSS_RUECK),
    ("fx-diatonik-acht", 39, "Key, Scale and Source only change what an Interval does; the probe leaves every Interval at 0.5 = step 0, which is the source itself (a copy). tests/fx_diatonik_acht.rs `grundpruefung` moves them with the voices open"),
    ("fx-diatonik-acht", 40, "Key, Scale and Source only change what an Interval does; the probe leaves every Interval at 0.5 = step 0, which is the source itself (a copy). tests/fx_diatonik_acht.rs `grundpruefung` moves them with the voices open"),
    ("fx-diatonik-acht", 41, "Key, Scale and Source only change what an Interval does; the probe leaves every Interval at 0.5 = step 0, which is the source itself (a copy). tests/fx_diatonik_acht.rs `grundpruefung` moves them with the voices open"),
    ("fx-diatonik-vier", 28, "Glide only shapes the move between two shifts; the probe leaves every Interval at 0.5 = step 0 and Master Tune at 0, so the shift never moves. tests/fx_diatonik_vier.rs `glide_gleitet_den_schritt` steps an Interval while sound runs"),
    ("fx-diatonik-vier", 33, "Key, Scale and Source only change what an Interval does; the probe leaves every Interval at 0.5 = step 0, which is the source itself (a copy). tests/fx_diatonik_vier.rs `grundpruefung` moves them with the voices open"),
    ("fx-diatonik-vier", 34, "Key, Scale and Source only change what an Interval does; the probe leaves every Interval at 0.5 = step 0, which is the source itself (a copy). tests/fx_diatonik_vier.rs `grundpruefung` moves them with the voices open"),
    ("fx-diatonik-vier", 37, "Key, Scale and Source only change what an Interval does; the probe leaves every Interval at 0.5 = step 0, which is the source itself (a copy). tests/fx_diatonik_vier.rs `grundpruefung` moves them with the voices open"),
    ("fx-phaser-klassik", 3, PHASER_KLASSIK_QUELLE),
    ("fx-phaser-klassik", 4, PHASER_KLASSIK_FREI),
    ("fx-phaser-klassik", 6, PHASER_KLASSIK_FREI),
    ("fx-phaser-klassik", 7, PHASER_KLASSIK_QUELLE),
    ("fx-phaser-klassik", 8, PHASER_KLASSIK_QUELLE),
    ("fx-flanger-klassik", 3, FLANGER_KLASSIK_FREI),
    ("fx-flanger-klassik", 15, FLANGER_KLASSIK_FREI),
    // wave 32: nine rooms
    ("fx-hall-typen", 5, HALL_TYPEN_GLEITEN),
    ("fx-hall-typen", 16, HALL_TYPEN_ECHO_AUS),
    ("fx-hall-typen", 17, HALL_TYPEN_ECHO_AUS),
    ("fx-hall-typen", 18, HALL_TYPEN_ECHO_AUS),
    ("fx-hall-typen", 19, HALL_TYPEN_ECHO_AUS),
    ("fx-hall-typen", 22, HALL_TYPEN_KOMP_AUS),
    ("fx-hall-typen", 23, HALL_TYPEN_KOMP_AUS),
    ("fx-hall-typen", 24, HALL_TYPEN_KOMP_AUS),
    ("fx-hall-typen", 25, HALL_TYPEN_KOMP_AUS),
    ("fx-hall-typen", 26, HALL_TYPEN_KOMP_AUS),
    ("fx-hall-typen", 28, EQ_BAND_FLAT),
    ("fx-exit", 2, EXIT_NO_KEY), ("fx-exit", 3, EXIT_NO_KEY), ("fx-exit", 4, EXIT_NO_KEY), ("fx-exit", 5, EXIT_NO_KEY),
    ("fx-exit", 6, EXIT_NO_KEY), ("fx-exit", 7, EXIT_NO_KEY), ("fx-exit", 8, EXIT_NO_KEY),
    ("fx-punch", 1, PUNCH_NO_KEY), ("fx-punch", 2, PUNCH_NO_KEY), ("fx-punch", 3, PUNCH_NO_KEY),
    ("fx-punch", 4, PUNCH_NO_KEY), ("fx-punch", 5, PUNCH_NO_KEY), ("fx-punch", 6, PUNCH_NO_KEY),
    ("fx-talker", 1, TALKER_MODE), ("fx-talker", 2, TALKER_MODE), ("fx-talker", 13, TALKER_MODE), ("fx-talker", 14, TALKER_MODE),
    ("fx-old-sampler", 7, OLD_SAMPLER_MONO),
    ("glide-sub", 11, GLIDE_SUB_LENGTH),
    ("fx-filter-motion", 5, RIDE_OFF), ("fx-filter-motion", 12, RIDE_OFF), ("fx-filter-motion", 15, RIDE_OFF), ("fx-filter-motion", 16, RIDE_OFF),
    ("fx-filter-motion", 11, MOTION_FLACH),
    ("fx-filter-motion", 27, MOTION_ZEHN), ("fx-filter-motion", 28, MOTION_ZEHN), ("fx-filter-motion", 29, MOTION_ZEHN),
    ("fx-filter-motion", 30, MOTION_ZEHN), ("fx-filter-motion", 31, MOTION_ZEHN), ("fx-filter-motion", 32, MOTION_ZEHN),
    ("fx-shift-echo", 6, SHIFT_ECHO_RING_AUS),
    ("fx-shift-echo", 11, SHIFT_ECHO_SPLIT_AUS),
    ("fx-grain-cloud", 14, GRAIN_CLOUD_FADE),
    ("fx-mangler", 8, MANGLER_REVERSE), ("fx-mangler", 9, MANGLER_REVERSE), ("fx-mangler", 10, MANGLER_REVERSE), ("fx-mangler", 17, MANGLER_REVERSE),
    ("fx-mangler", 18, MANGLER_REVERSE), ("fx-mangler", 19, MANGLER_REVERSE), ("fx-mangler", 20, MANGLER_REVERSE), ("fx-mangler", 21, MANGLER_REVERSE),
    ("fx-mangler", 22, MANGLER_REVERSE), ("fx-mangler", 23, MANGLER_REVERSE), ("fx-mangler", 24, MANGLER_REVERSE), ("fx-mangler", 25, MANGLER_REVERSE),
    ("fx-mangler", 26, MANGLER_REVERSE), ("fx-mangler", 27, MANGLER_REVERSE), ("fx-mangler", 28, MANGLER_REVERSE), ("fx-mangler", 29, MANGLER_REVERSE),
    ("fx-mangler", 30, MANGLER_REVERSE), ("fx-mangler", 31, MANGLER_REVERSE), ("fx-mangler", 32, MANGLER_REVERSE),
    ("fx-build-up", 1, BUILDUP_NO_PRESS), ("fx-build-up", 2, BUILDUP_NO_PRESS), ("fx-build-up", 3, BUILDUP_NO_PRESS), ("fx-build-up", 4, BUILDUP_NO_PRESS),
    ("fx-build-up", 5, BUILDUP_NO_PRESS), ("fx-build-up", 6, BUILDUP_NO_PRESS), ("fx-build-up", 7, BUILDUP_NO_PRESS), ("fx-build-up", 8, BUILDUP_NO_PRESS),
    ("fx-build-up", 9, BUILDUP_NO_PRESS), ("fx-build-up", 10, BUILDUP_NO_PRESS),
];

const EXIT_NO_KEY: &str = "Exit passes its input until Go (knob 1) is held from a press on, and the probe presses nothing. tests/held_devices.rs `exit_every_knob_does_something_while_go_is_held` sweeps each";
const PUNCH_NO_KEY: &str = "Punch passes its input until one of its eight keys is held; at the 0.5 fill all keys are up. tests/held_devices.rs `punch_every_knob_does_something_while_a_key_is_held` sweeps each";
const TALKER_MODE: &str = "From, To, Low and Air belong to the first position of Mode (knob 10); the 0.5 fill reads the second. tests/held_devices.rs `talker_vowels_low_and_air_act_in_their_mode` sweeps each";
const OLD_SAMPLER_MONO: &str = "Width needs two different sides and the probe is mono. tests/held_devices.rs `old_sampler_width_acts_on_two_different_sides`";
const GLIDE_SUB_LENGTH: &str = "Release acts on a key let go before Length and Hold have run out; the probe's notes end by themselves first. tests/held_devices.rs `glide_sub_release_acts_on_a_key_let_go_early`";
const RIDE_OFF: &str = "the ride's depth, length, resonance and mode act only while Ride (knob 4) is on; at the 0.5 fill it is off (nothing opens by itself). tests/fx_filter_motion.rs `every_knob_does_something` sweeps each with the ride running";
const MOTION_FLACH: &str = "at the 0.5 fill all sixteen steps are equal, so the number of steps in use changes nothing; the panel start draws a figure. tests/fx_filter_motion.rs `step_length_and_pattern_length` pins five lengths";
const MOTION_ZEHN: &str = "at the 0.5 fill Steps (knob 11) reads ten steps, so steps 11 to 16 are not reached; the panel start plays all sixteen. tests/fx_filter_motion.rs `every_knob_does_something` sweeps them";
const MANGLER_REVERSE: &str = "at the 0.5 fill Action (knob 1) reads Reverse, which goes before the pattern: Pattern, Lane and the sixteen steps act only while Action is off, Speed Up only on a held Repeat. tests/fx_mangler.rs every_knob_does_something_where_it_applies plays each of them where it acts";
const BUILDUP_NO_PRESS: &str = "the block passes the input bit for bit until Fire is pressed, and the probe sets one knob before the first sample, which is no press. tests/fx_build_up.rs `every_knob_does_something` fires a build and sweeps each";
const GRAIN_CLOUD_FADE: &str = "Fade is the time a released freeze takes to leave; the probe plays one pass with the knobs standing, so no freeze is ever released. tests/fx_grain_cloud.rs `jeder_regler_wirkt` releases one and measures Fade";

const DYNAMIK_WENDE_UNTER_SCHWELLE: &str = "at the 0.5 fill the two cal selectors net out and Input cal lowers the detector level to -26 dBFS or less on the probe, under the Threshold of -20 dB, so the curve (Function) is not reached; the panel start (cal at 0 dB) reaches it. tests/fx_dynamik_wende.rs `der_nackte_zustand_laesst_die_kurve_ruhen` pins it, `grundpruefung` sweeps Function at the start table";
const DYNAMIK_WENDE_NEUTRAL: &str = "Threshold, times, limits and the bass cut (a filter in the detector only) act only while Function (knob 1) is away from its middle; the probe leaves it at 0.5 = constant gain (the neutral start of the device, as on the source). tests/fx_dynamik_wende.rs `grundpruefung` sweeps every knob with Function on a reversal (an expansion for the gain limit)";
const PHASER_KLASSIK_QUELLE: &str = "Manual (knob 3) acts only with Source Manual, Threshold and Release (knobs 7, 8) only with Source Envelope; the 0.5 fill is Source Oscillator (selector 0.5). tests/fx_phaser_klassik.rs `jeder_regler_wirkt` sets the matching source and measures each";
const PHASER_KLASSIK_FREI: &str = "Rate (knob 4) and Retrig (knob 6) act only with Sync Free (selector 0); at the 0.5 fill Sync sits on a note value and the sweep follows the beat (the panel start is Free). tests/fx_phaser_klassik.rs `jeder_regler_wirkt` sets the start table (Sync Free) and measures each";
const FLANGER_KLASSIK_FREI: &str = "Rate (knob 3) and Retrig (knob 15) act only with Sync off, the free oscillator; at the 0.5 fill Sync selects the beat-locked oscillator (the panel start is off). tests/fx_flanger_klassik.rs `jeder_regler_wirkt` sets the start table (Sync off) and measures each";
const EQ_BAND_FLAT: &str = "the frequency of an equaliser band acts only while its gain is away from 0 dB; the probe leaves the gain at its centre = 0 dB, where the band passes its input bit for bit (its low end was audible in the last bits only while the design below 150 Hz had rounding errors). tests/fx_eq_para.rs `die_gains_stehen_an_den_bandmitten` and tests/fx_hall_typen.rs `jeder_regler_wirkt` move it with the gain up";
const HALL_TYPEN_GLEITEN: &str = "Glide acts only while Room Size moves away from the middle size, where the smoothers start; the probe sets it once before the first sample. tests/fx_hall_typen.rs `jeder_regler_wirkt` sweeps it next to a Room Size away from the middle";
const HALL_TYPEN_ECHO_AUS: &str = "the echo times, level and feedback act only while Delay Position (knob 20) is Pre or Post; the 0.5 fill is Off (off by design, so the default is the plain reverb). tests/fx_hall_typen.rs `jeder_regler_wirkt` sweeps them with Delay Position on Pre";
const HALL_TYPEN_KOMP_AUS: &str = "the compressor knobs act only while Comp Position (knob 21) is Pre or Post; the 0.5 fill is Off (off by design, so the default is the plain reverb). tests/fx_hall_typen.rs `jeder_regler_wirkt` sweeps them with Comp Position on Pre";

const TAKT_TOR: &str = "a gated knob of the TAKT voice: Slice acts in Grid mode only (default Oneshot); the filter envelope shape needs Env depth away from 0; amp Decay needs Sustain below 1; amp Release is silent because the placeholder hit has ended at the note off; Overdrive needs OD position Pre or Post (default Off); the LFO speed, wave and destination need a Depth away from 0. tests/takt_stimme.rs `gesteuerte_regler_wirken_ueber_ihr_tor` sweeps each with its gate open";

const MODULATION_FREI_RATE: &str = "the free Rate (Hz) acts only in Rate mode Free (selector position 0); the 0.5 fill puts the selector on position 4 (1/2 note, locked to the host beat), where the Rate knob is not read. tests/fx_modulation.rs sets Rate mode Free and measures the rate";

const DRUMSYNTH_PAD: &str = "a pad knob: the probe plays A2 C#3 E3 A3, which the note map sends to the closed hat and the cymbal only, so the knobs of the other pads cannot be heard on it. tests/drum_synth.rs `jeder_knopf_aendert_seinen_platz` sweeps every knob on the note of its own pad";
const GREIF_GLIDE: &str = "glide runs from the pitch a voice had last; the probe's four notes land on voices that have not played yet (the first note of a voice sets the glide to its pitch), and the chord that follows plays the same four notes on the same voices, so there is nothing to glide from. tests/greif.rs `glide_gleitet_auf_der_stimme` plays three chords with other pitches on the voices of the first";

const KRAKEN_GREZO: &str = "Gate Reso acts on the low-pass gate only in mode LP; the default mode is Both, where the lpg ignores it. tests/kraken.rs `jeder_knopf_bewegt_den_klang` switches to LP and checks that knob 52 moves the sound";
const KRAKEN_GLIDE: &str = "glide runs from the pitch a voice had last; the probe's four notes land on voices that have not played yet (the first note of a voice sets the glide to its pitch), so there is nothing to glide from. tests/kraken.rs `glide_gleitet_auf_der_stimme` plays three chords with other pitches on the voices of the first";

const REMIX_SZENE_RUHT: &str = "the scene types, both sub parameters and the pump only act while Scene (knob 1) is away from its centre; the probe leaves it at 0.5 = original sound (the neutral start of the device). remix_dsp tests/verhalten.rs `every_scene_effect_changes_the_sound_and_stays_bounded` and `echo_repeats_at_the_selected_beat_fraction` drive them";
const REMIX_ISO_RUHT: &str = "the isolate type only acts while Low, Mid or High (knobs 7 to 9) is away from its centre; the probe leaves them at 0.5 = neutral. remix_dsp `every_isolate_effect_stays_bounded_at_both_ends` and `isolator_kills_one_band_and_leaves_the_others` drive it";
const REMIX_PAD_RUHT: &str = "pad position, touch, hold, roll, overdub, pitch and pad level need a selected voice or a roll together with a touch; the probe moves one knob at a time, so a touch has nothing selected and a selection has no touch. remix_dsp `pad_plays_the_selected_voice_on_the_grid`, `pad_roll_loops_the_input_from_the_touch` and `overdub_replays_a_recorded_hit_four_beats_later` drive them";
const REMIX_HEBEL_RUHT: &str = "release type and release hold only act while the lever (knob 22) is pulled; the probe leaves it at 0.5 = at rest. remix_dsp `brake_stops_and_the_lever_brings_the_sound_back`, `release_echo_repeats_the_last_beat_and_fades` and `a_release_without_hold_leaves_the_scene_off_until_its_control_is_reset` drive them";
const REMIX_WEGE_GLEICH: &str = "the source switches route the input and the pad voices through the effect sections or around them; with every section at rest (the probe) both ways are the same signal";

const LABOR_DELAY_1_AUS: &str = "delay time and its modulation depth of channel 1 only act while Delay 1 (knob 7) is on; the probe leaves it off by design, because channel 1 is the voice and a delay in front of its filter would delay the note. labor_dsp `delay_time_follows_the_setting` measures the time";

const NEURO_OSC2_AUS: &str = "wave, octave and detune of oscillator 2 only act through Osc2 level (knob 28); the probe leaves it at 0 (off by design, so old presets keep their sound). `neuro_freie_regler_wirken_ueber_ihr_tor` sweeps them with the level open";
const NEURO_LFO2_AUS: &str = "rate, shape, sync and target of LFO 2 only act through LFO2 amount (knob 36); the probe leaves it at 0.5 = 0 (off by design). `neuro_freie_regler_wirken_ueber_ihr_tor` sweeps them with the amount open";
const NEURO_DELAY_AUS: &str = "delay time and feedback only act through Delay mix (knob 43); the probe leaves it at 0 (off by design). `neuro_freie_regler_wirken_ueber_ihr_tor` sweeps them with the mix open";
const NEURO_WARP_AUS: &str = "warp depth and LFO 1 to warp depth only act while Warp mode (knob 46) is not Off; the probe leaves it at Off (off by design, so old presets keep their sound). `neue_freie_regler_hinter_aus_aendern_nichts` (synth_neuro.rs) pins that they change nothing then, and the feature cases of `measure_null.py` (synth-neuro-aufwertung) open the mode";
const NEURO_PM_AUS: &str = "the phase mod ratio only acts through Phase mod (knob 50); the probe leaves it at 0 (off by design). `measure_null.py` (synth-neuro-aufwertung) renders all five ratios with the amount open";
const NEURO_FAMILIE_AUS: &str = concat!(
    "the clamp drive acts only at Filter family 1 (knob 58); the probe starts the switch at its vorgabe 0 = Classic (off by design). ",
    "tests/synth_neuro_familie.rs and `measure_null.py` (synth-neuro-familie) render it with the family on");
const NEURO_CHAOS_AUS: &str = "the chaos rate only acts through the three chaos amounts (knobs 53..55); the probe leaves them at 0.5 = 0 (off by design). `measure_null.py` (synth-neuro-aufwertung) renders it with an amount open";
const MONO_NUR_UEBER_G: &str = "a free (class F) knob of a new module: it is heard only through that module's gate knob (MOD ENV amounts, LFO 2 amount, chorus amount, delay mix, chaos amounts), which sits at 0 by design so the default is the old sound. `mono_freie_regler_wirken_ueber_ihr_tor` (synth_mono.rs) sweeps them with the gate open";
const POLY_MODENV_AUS: &str = "the MOD ENV shape (attack, decay, sustain, release) acts only while one of its amounts (knobs 35..38) is away from its centre; the probe leaves them at 0.5 = 0 (off by design). tests/synth_poly.rs `jeder_neue_regler_ist_hoerbar` opens the gate";

const POLY_LFO2_AUS: &str = "LFO 2 (rate, shape, sync, target) acts only while its Amount (knob 43) is away from its centre; the probe leaves it at 0.5 = 0 (off by design). tests/synth_poly.rs `jeder_neue_regler_ist_hoerbar` opens the gate";

const POLY_OSC2_AUS: &str = "oscillator 2 (wave, octave, semitone, detune, sync, and the MOD ENV amount onto its pitch) is heard only while Osc2 level (knob 46) is above 0; the probe leaves it at 0 (off by design). tests/synth_poly.rs `jeder_neue_regler_ist_hoerbar` opens the gate";

const POLY_PM_AUS: &str = "the phase mod ratio (knob 58) acts only through Phase mod (knob 53), which sits at 0 by design so the default is the old sound. tests/synth_poly.rs `jeder_neue_regler_ist_hoerbar` opens the gate";

const POLY_WARP_AUS: &str = "the warp depth (knob 60) acts only while Warp mode (knob 59) is not Off; the probe leaves it Off (the old sound). tests/synth_poly.rs `jeder_neue_regler_ist_hoerbar` picks a mode";

const POLY_CHAOS_AUS: &str = "the chaos rate (knob 62) acts only through a chaos amount (knobs 63, 64), which sit at their centre = 0 by design. tests/synth_poly.rs `jeder_neue_regler_ist_hoerbar` opens one";

const SAEGE_FILTER_HUELLE_AUS: &str = "the filter envelope shape (decay, sustain) only acts while Env amount (knob 3) is away from its centre; the probe leaves it at 0.5 = 0 st (off by design, so the default is the old static cutoff)";

const WT_TIEFE_AUS: &str = "the warp depth acts only while Warp mode (knob 10) is not Off; the probe leaves it Off (off by design, so the default is the old sound). `wavetable_freie_regler_wirken_ueber_ihr_tor` sweeps it with a warp mode on";
const WT_CHAOS_AUS: &str = "the chaos rate acts only through Chaos to position (knob 14); the probe leaves it at 0.5 = 0 (off by design). `wavetable_freie_regler_wirken_ueber_ihr_tor` sweeps it with the amount open";
const WT_SUB_AUS: &str = "the sub octave acts only through Clean sub (knob 15); the probe leaves it at 0 (off by design). `wavetable_freie_regler_wirken_ueber_ihr_tor` sweeps it with the level open";
const WT_CHORUS_AUS: &str = "the chorus mode acts only through the chorus amount; the probe leaves it at 0 (off by design). `wavetable_freie_regler_wirken_ueber_ihr_tor` sweeps it with the amount open";

const SHIFT_ECHO_RING_AUS: &str = "Ring freq (knob 6) acts only while Ring (knob 5) is away from its middle, which is off by design. tests/dub_toolbox.rs `ring_freq_and_split_act_once_their_gate_is_open` opens it";
const SHIFT_ECHO_SPLIT_AUS: &str = "Split (knob 11) turns the direction of the shift on one side, so it needs a Shift (knob 3) away from its middle = no shift. tests/dub_toolbox.rs `ring_freq_and_split_act_once_their_gate_is_open` sets one";
const BREITE_MONO_PROBE: &str ="Width scales the side signal; the probe is mono, so the side is 0; tests/fx_breite.rs sweeps it with a stereo input";
const DRIVE_CRUSH_RATE: &str = "the Crush rate is read by the Crush curve only; the 0.5 fill of the curve selector is Hard. tests/fx_drive.rs sweeps it with the Crush curve selected";
const DRIVE_BAENDER_VOLL: &str = "the crossovers and the band drive offsets act in three-band mode only; the 0.5 fill of Bands is Full (mitte 0.2). tests/fx_drive.rs sweeps them with Bands on Three bands";
const WAVE_HUELLE_AUS: &str = "the wave envelope times only act while Wave env amount (knob 7) is away from its centre; the probe leaves it at 0.5 = amount 0 (off by design, so old presets keep their sound)";

fn programm_mit_regler(name: &str, json: &str, nr: usize, wert: f32) -> Programm {
    let mut p = lade(name, json);
    p.setze_regler(nr, wert);
    p
}

#[test]
fn jeder_regler_aendert_den_klang_auf_der_probe() {
    // The "feeds something" check of the first test passes vacuously when the consumer ignores the input (S13:
    // rueckkopplung "Zeit" fed leitung.zeit, which is bypassed once leitung.hz is wired). Sweep every knob 0 against 1
    // (others at 0.5) and require a different output.
    let mut faelle = Vec::new();
    for (name, json) in alle_graphen() {
        let j: serde_json::Value = serde_json::from_str(&json).unwrap();
        let regler: BTreeSet<usize> = knoten(&j).iter().filter(|k| k["art"] == "regler").map(|k| k["nr"].as_u64().unwrap() as usize).collect();
        // the probe plays at velocity 100, where the knob `Velocity` does nothing by design: tests/velocity.rs plays it at 40 and 127
        let velocity = |nr: usize| j["regler_namen"][nr.to_string()].as_str() == Some("Velocity") && j["anfang"]["Velocity"].is_number();
        faelle.extend(regler.into_iter().filter(|nr| !velocity(*nr)).map(|nr| (name.clone(), json.clone(), nr)));
    }
    let gesehen = faelle.len();
    let tot: Vec<String> = parallel(&faelle, |(name, json, nr)| {
        let nr = *nr;
        let (mut a, mut b) = (programm_mit_regler(name, json, nr, 0.0), programm_mit_regler(name, json, nr, 1.0));
        let erster = erster_unterschied(&mut a, &mut b, ist_kit(json));
        match &erster {
            Some((i, x, y)) => println!("MESS sweep {name:20} knob {nr}: first difference at sample {i}: |0 - 1| {:.5}", (x.0 - y.0).abs().max((x.1 - y.1).abs())),
            None => println!("MESS sweep {name:20} knob {nr}: identical over the full probe"),
        }
        let diff = if erster.is_some() { 1.0f32 } else { 0.0 };
        let erlaubt = REGLER_OHNE_WIRKUNG_AUF_DER_PROBE.iter().any(|(n, k, grund)| { assert!(!grund.is_empty()); *n == name && *k == nr });
        if diff == 0.0 && !erlaubt { Some(format!("{name}: knob {nr} is dead on the probe (output bit-identical at 0 and 1)")) }
        else if diff != 0.0 && erlaubt { Some(format!("{name}: knob {nr} is allow-listed as dead but changes the sound (stale entry)")) }
        else { None }
    }).into_iter().flatten().collect();
    assert!(gesehen >= 70, "positive control: expected at least 70 knobs in the sweep, saw {gesehen}");
    assert!(tot.is_empty(), "dead knobs:\n  {}", tot.join("\n  "));
}

/// synth-neuro: the class F knobs (free parameters of a new module) are only audible through their class G gate. Each is swept 0 against 1
/// with its gate open and must change the sound; the default-probe allow-list entries above are the other half of the same fact.
#[test]
fn neuro_freie_regler_wirken_ueber_ihr_tor() {
    let (name, json) = alle_graphen().into_iter().find(|(n, _)| n == "synth-neuro").expect("synth-neuro");
    // (knob, gate knobs set open)
    let faelle: [(usize, &[(usize, f32)]); 14] = [
        (29, &[(28, 0.8)]), (30, &[(28, 0.8)]), (31, &[(28, 0.8)]),
        (32, &[(36, 1.0), (35, 0.25)]), (33, &[(36, 1.0), (35, 0.25)]), (34, &[(36, 1.0), (35, 0.25)]), (35, &[(36, 1.0)]),
        (41, &[(43, 0.5)]), (42, &[(43, 0.5)]),
        (47, &[(46, 1.0 / 3.0)]), (48, &[(46, 1.0 / 3.0)]), (51, &[(50, 0.6)]), (52, &[(53, 1.0)]), (59, &[(58, 1.0)]),
    ];
    let aus: Vec<String> = parallel(&faelle, |(nr, tor)| {
        let mit = |w: f32| {
            let mut p = lade(&name, &json);
            for &(n, v) in tor.iter() { p.setze_regler(n, v); }
            p.setze_regler(*nr, w);
            spiele_probe(&mut p, false)
        };
        let (a, b) = (mit(0.0), mit(1.0));
        let diff = a.iter().zip(&b).fold(0.0f32, |m, (x, y)| m.max((x.0 - y.0).abs()).max((x.1 - y.1).abs()));
        println!("MESS neuro free knob {nr} with its gate open: max |0 - 1| {diff:.5}");
        if diff == 0.0 { Some(format!("knob {nr} is dead even with its gate open")) } else { None }
    }).into_iter().flatten().collect();
    assert!(aus.is_empty(), "{aus:?}");
}

/// wavetable-reese, -supersaw, -chor (synth upgrade): the class F knobs are audible only through their gate. Each is swept 0 against 1 with
/// its gate open and must change the sound.
#[test]
fn wavetable_freie_regler_wirken_ueber_ihr_tor() {
    // (graph, knob, gate knobs set open); warp mode knob position 1/3 = Bend
    let faelle: [(&str, usize, &[(usize, f32)]); 9] = [
        ("wavetable-reese", 11, &[(10, 1.0 / 3.0)]), ("wavetable-reese", 13, &[(14, 1.0)]), ("wavetable-reese", 16, &[(15, 1.0)]),
        ("wavetable-supersaw", 11, &[(10, 1.0 / 3.0)]), ("wavetable-supersaw", 13, &[(14, 1.0)]), ("wavetable-supersaw", 16, &[(15, 1.0)]),
        ("wavetable-chor", 11, &[(10, 1.0 / 3.0)]), ("wavetable-chor", 13, &[(14, 1.0)]), ("wavetable-chor", 17, &[(16, 1.0)]),
    ];
    let alle = alle_graphen();
    let aus: Vec<String> = parallel(&faelle, |(name, nr, tor)| {
        let json = &alle.iter().find(|(n, _)| n == name).unwrap_or_else(|| panic!("{name}")).1;
        let mit = |w: f32| {
            let mut p = lade(name, json);
            for &(n, v) in tor.iter() { p.setze_regler(n, v); }
            p.setze_regler(*nr, w);
            spiele_probe(&mut p, false)
        };
        let (a, b) = (mit(0.0), mit(1.0));
        let diff = a.iter().zip(&b).fold(0.0f32, |m, (x, y)| m.max((x.0 - y.0).abs()).max((x.1 - y.1).abs()));
        println!("MESS {name} free knob {nr} with its gate open: max |0 - 1| {diff:.5}");
        if diff == 0.0 { Some(format!("{name}: knob {nr} is dead even with its gate open")) } else { None }
    }).into_iter().flatten().collect();
    assert!(aus.is_empty(), "{aus:?}");
}
const KANALZUG_TOR_ZU: &str = "the gate release is heard only after the gate has closed; the probe stays above the gate threshold at its start value, so the gate never closes. fx_kanalzug.rs `das_gate_schliesst_30_db_unter_der_schwelle` closes it";
const KANALZUG_EQ_FLACH: &str = "the EQ section starts flat (all band gains at 0 dB at the graph start), so the band and section switches and a shelf frequency change nothing on the probe. fx_kanalzug.rs `die_eq_hebt_um_24_db_bei_1_khz` raises a band first";
const KANALZUG_GROSS_RUECK: &str = "the feedback destination is heard only with a feedback away from 0 and the delays level up; the probe starts with both feedbacks at 0. fx_kanalzug_gross.rs `das_rueckfuehrungsziel_bestimmt_ob_das_echo_das_tor_passiert` sweeps it with a feedback";
