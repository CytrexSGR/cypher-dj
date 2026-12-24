//! Breeding effect presets (`src/bin/preset_breed.rs`, an order with `effect`; the page server builds it in djk/ui/presets/effect_breed.ts).
//! Every child is rendered over the test material and judged against the dry signal. Two ways to make one:
//!   cross   from two kept presets (needs many of them): every unit of coupled values comes from one parent or the other
//!   vary    from one kept preset: two to four units move, the rest stays as it was kept
//! The level value of the device (where it has one) is then set so that the effect is about as loud as the dry signal.
//!
//! Order: {count, seed, threads, effect: {device: "eq"|"komp"|"saett"|"graph", graph?: <path>, root?: <sample dir>, mode: "cross"|"vary",
//!   material: [{name, wav} | {name, graph, root?, values, notes: [[beat, note, beats]], lufs} | {name, of: <earlier name>, lufs}],
//!   params: [{name, min?, max?, log?, stepped?}], units: [[name...]...], groups: [[name...]...], level: name|null,
//!   parents: [{values: {name: value}, pins?}...], known?: [the same], measure?: [the same]}}
//! Answer: {effect: true, mode, tried, clean, min_distance, timed_out, rejected: {reason: n}, children: [{a, b|null, near, pins_of,
//!   distance, change_db, level_lu, low_db, tail_s, values}]}; with `measure` nothing is bred: {effect: true, measured: [{faults, ...}]}.
//!
//! What is refused, whatever the parents do (`Limits::faults`):
//!   inaudible      no material changes by more than `AUDIBLE_DB` against dry
//!   level_jump     a material louder than `LEVEL_HI` LU or quieter than `LEVEL_LO`, or the mean outside `MEAN_LO..MEAN_HI`
//!   loses_low_end  the low end of the kick or the sub falls by more than `LOW_LOSS_DB` (or grows by more than `LOW_BOOM_DB`)
//!   builds_up      the tail rises by more than `RISE_DB`
//!   never_ends     the tail is longer than `TAIL_MAX_S`
//!   clips          peak above `PEAK_DB`
//! and `destroyed`: crest factor or envelope further from the parents than what was kept allows.
use crate::effect_device::{instrument, Device, BPM};
use crate::effect_measure::{distance, hear, lufs, read_wav, Heard, Material, Stereo, SR};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

/// The limits no child may pass: a child has to be usable on a playing channel without touching anything. Set next to the kept effect
/// presets (2026-12-23): a broad 3 dB eq move reads as about 1 dB of change over all third octaves, and an echo at its usual dry/wet
/// mix takes 3.3 to 3.9 dB off the kick.
pub const AUDIBLE_DB: f64 = 1.0;
pub const LEVEL_HI: f64 = 4.5;
pub const LEVEL_LO: f64 = -7.0;
pub const MEAN_HI: f64 = 1.5;
pub const MEAN_LO: f64 = -4.0;
pub const LOW_LOSS_DB: f64 = 4.5;
pub const LOW_BOOM_DB: f64 = 6.0;
pub const RISE_DB: f64 = 1.0;
pub const TAIL_MAX_S: f64 = 8.0;
pub const PEAK_DB: f64 = 0.5;
/// two sounds closer than this are one: a variation has to move at least this far from its parent and from every other sound
pub const APART_DB: f64 = 1.5;
/// the same floor for crosses, which already differ from two presets (the median neighbour distance of the parents counts where it is larger)
pub const CROSS_APART_DB: f64 = 1.0;
/// input of every material: two bars
const BEATS: f64 = 8.0;
const TRIES_CROSS: usize = 240;
const TRIES_VARY: usize = 160;
/// candidates of one round; fixed, so that a seed gives the same children whatever the thread count
const ROUND: usize = 8;
/// the level value is searched until the mean is this close to its target
const LEVEL_EXACT: f64 = 0.3;
const LEVEL_STEPS: usize = 6;
/// faults the level value can still remove
const LEVEL_FAULTS: [&str; 3] = ["level_jump", "clips", "loses_low_end"];

/// What the rules look at: the worst of all materials.
#[derive(Clone, Debug)]
pub struct Summary {
    pub change: f64,
    pub level: f64,
    pub level_lo: f64,
    pub level_hi: f64,
    pub peak: f64,
    pub crest_lo: f64,
    pub crest_hi: f64,
    pub envelope: f64,
    pub low_lo: f64,
    pub low_hi: f64,
    pub tail_s: f64,
    pub ends: bool,
    pub rise: f64,
}

impl Summary {
    pub fn of(heard: &[Heard]) -> Summary {
        let max = |f: &dyn Fn(&Heard) -> f64| heard.iter().map(f).fold(f64::NEG_INFINITY, f64::max);
        let min = |f: &dyn Fn(&Heard) -> f64| heard.iter().map(f).fold(f64::INFINITY, f64::min);
        let low: Vec<f64> = heard.iter().filter_map(|h| h.low_db).collect();
        Summary { change: max(&|h| h.change), level: heard.iter().map(|h| h.level_lu).sum::<f64>() / heard.len() as f64,
            level_lo: min(&|h| h.level_lu), level_hi: max(&|h| h.level_lu), peak: max(&|h| h.peak_db), crest_lo: min(&|h| h.crest_d),
            crest_hi: max(&|h| h.crest_d), envelope: min(&|h| h.envelope), low_lo: low.iter().copied().fold(0.0, f64::min),
            low_hi: low.iter().copied().fold(0.0, f64::max), tail_s: max(&|h| h.tail_s), ends: heard.iter().all(|h| h.ends), rise: max(&|h| h.rise_db) }
    }
}

/// The part of the rules that comes from the kept presets: how far crest factor and envelope may go.
pub struct Limits {
    crest: (f64, f64),
    envelope: f64,
}

impl Limits {
    /// `vary`: the limits of one preset that is varied need more room than the range of a whole set.
    pub fn of(parents: &[Summary], vary: bool) -> Limits {
        let lo = parents.iter().map(|p| p.crest_lo).fold(f64::INFINITY, f64::min);
        let hi = parents.iter().map(|p| p.crest_hi).fold(f64::NEG_INFINITY, f64::max);
        let envelope = parents.iter().map(|p| p.envelope).fold(f64::INFINITY, f64::min);
        let (crest_room, envelope_room) = if vary { (3.0, 0.1) } else { (0.5, 0.02) };
        let edge = (0.1 * (hi - lo)).max(crest_room);
        Limits { crest: (lo - edge, hi + edge), envelope: envelope - envelope_room }
    }

    /// Why a setting is refused (empty: it stays).
    pub fn faults(&self, s: &Summary) -> Vec<&'static str> {
        let mut f = vec![];
        if s.change < AUDIBLE_DB { f.push("inaudible") }
        if s.level_hi > LEVEL_HI || s.level_lo < LEVEL_LO || s.level > MEAN_HI || s.level < MEAN_LO { f.push("level_jump") }
        if s.low_lo < -LOW_LOSS_DB || s.low_hi > LOW_BOOM_DB { f.push("loses_low_end") }
        if s.rise > RISE_DB { f.push("builds_up") }
        if !s.ends || s.tail_s > TAIL_MAX_S { f.push("never_ends") }
        if s.peak > PEAK_DB { f.push("clips") }
        if s.crest_lo < self.crest.0 || s.crest_hi > self.crest.1 || s.envelope < self.envelope { f.push("destroyed") }
        f
    }
}

/// splitmix64, the generator of preset_breed: small, seedable, the same on every machine.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize { (self.next() % n as u64) as usize }
    fn coin(&mut self) -> bool { self.next() >> 63 == 1 }
    fn unit(&mut self) -> f64 { (self.next() >> 11) as f64 / (1u64 << 53) as f64 }
}

#[derive(Clone, Copy)]
struct Param { min: f64, max: f64, log: bool, stepped: bool }

impl Param {
    fn position(&self, v: f64) -> f64 {
        let x = if self.log { (v / self.min).ln() / (self.max / self.min).ln() } else { (v - self.min) / (self.max - self.min) };
        x.clamp(0.0, 1.0)
    }
    fn value(&self, x: f64) -> f64 {
        let v = if self.log { self.min * (self.max / self.min).powf(x) } else { self.min + x * (self.max - self.min) };
        (v * 10_000.0).round() / 10_000.0
    }
}

type Values = Map<String, Value>;
type Pins = Option<Vec<[f32; 4]>>;

#[derive(Clone)]
struct Setting { values: Values, pins: Pins }

enum Kind { Eq, Comp, Saturation, Graph { json: String, root: Option<PathBuf> } }

struct Order {
    kind: Kind,
    vary: bool,
    count: usize,
    seed: u64,
    threads: usize,
    materials: Vec<Material>,
    params: BTreeMap<String, Param>,
    units: Vec<Vec<String>>,
    groups: Vec<Vec<String>>,
    level: Option<String>,
    parents: Vec<Setting>,
    known: Vec<Setting>,
    measure: Option<Vec<Setting>>,
}

fn settings(v: &Value, key: &str) -> Result<Vec<Setting>, String> {
    v[key].as_array().into_iter().flatten().map(|p| {
        let values = p["values"].as_object().ok_or_else(|| format!("{key}: values expected"))?.clone();
        let pins = p["pins"].as_array().map(|l| l.iter().map(|e| {
            let q: Vec<f32> = e.as_array().into_iter().flatten().filter_map(Value::as_f64).map(|x| x as f32).collect();
            <[f32; 4]>::try_from(q).map_err(|_| format!("{key}: a pin is [set, row, column, value]"))
        }).collect::<Result<Vec<_>, _>>()).transpose()?;
        Ok(Setting { values, pins })
    }).collect()
}

fn text_of(path: &Value) -> Result<String, String> {
    let p = path.as_str().ok_or("a graph path expected")?;
    std::fs::read_to_string(p).map_err(|e| format!("{p}: {e}"))
}

/// Cuts or repeats a loop to the length of the material.
fn fit(x: &Stereo, play: usize) -> Result<Stereo, String> {
    if x.is_empty() { return Err("the material is empty".into()) }
    let take = |v: &[f32]| v.iter().cycle().take(play).copied().collect();
    Ok(Stereo { l: take(&x.l), r: take(&x.r) })
}

fn materials(list: &Value) -> Result<Vec<Material>, String> {
    let play = (BEATS * 60.0 / BPM * SR as f64) as usize;
    let mut out: Vec<Material> = vec![];
    for m in list.as_array().ok_or("material: a list expected")? {
        let name = m["name"].as_str().ok_or("material: a name expected")?;
        let mut x = if let Some(of) = m["of"].as_str() {
            let from = out.iter().find(|x| x.name == of).ok_or_else(|| format!("material {name}: there is no '{of}' before it"))?;
            fit(&Stereo { l: from.dry.l[..play].to_vec(), r: from.dry.r[..play].to_vec() }, play)?
        } else if m["wav"].is_string() {
            fit(&read_wav(std::path::Path::new(m["wav"].as_str().unwrap_or_default()))?, play)?
        } else {
            let notes: Vec<(f64, u8, f64)> = m["notes"].as_array().into_iter().flatten()
                .map(|n| (n[0].as_f64().unwrap_or(0.0), n[1].as_u64().unwrap_or(60) as u8, n[2].as_f64().unwrap_or(0.25))).filter(|n| n.0 < BEATS).collect();
            let root = m["root"].as_str().map(PathBuf::from);
            instrument(&text_of(&m["graph"])?, root.as_deref(), m["values"].as_object().ok_or("material: values expected")?, &notes, play)?
        };
        if let Some(target) = m["lufs"].as_f64() {
            let now = lufs(&x.l, &x.r);
            if now <= -100.0 { return Err(format!("material {name} is silent")) }
            x = x.scaled(target - now);
        }
        out.push(Material::new(name, x));
    }
    if out.is_empty() { return Err("material: at least one expected".into()) }
    Ok(out)
}

fn names(v: &Value) -> Vec<Vec<String>> {
    v.as_array().into_iter().flatten().map(|g| g.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect()).collect()
}

fn read_order(v: &Value) -> Result<Order, String> {
    let e = &v["effect"];
    let kind = match e["device"].as_str() {
        Some("eq") => Kind::Eq,
        Some("komp") => Kind::Comp,
        Some("saett") => Kind::Saturation,
        Some("graph") => Kind::Graph { json: text_of(&e["graph"])?, root: e["root"].as_str().map(PathBuf::from) },
        other => return Err(format!("effect device {other:?} cannot be bred")),
    };
    let vary = e["mode"].as_str() == Some("vary");
    let params = e["params"].as_array().ok_or("params: a list expected")?.iter().map(|p| {
        let name = p["name"].as_str().ok_or("params: a name expected")?.to_string();
        Ok((name, Param { min: p["min"].as_f64().unwrap_or(0.0), max: p["max"].as_f64().unwrap_or(1.0), log: p["log"] == true, stepped: p["stepped"] == true }))
    }).collect::<Result<BTreeMap<_, _>, String>>()?;
    let level = e["level"].as_str().filter(|l| params.contains_key(*l)).map(str::to_string);
    let (parents, known) = (settings(e, "parents")?, settings(e, "known")?);
    let least = if vary { 1 } else { 3 };
    if parents.len() < least { return Err(format!("parents: at least {least} expected")) }
    let measure = if e["measure"].is_array() { Some(settings(e, "measure")?) } else { None };
    Ok(Order { kind, vary, count: v["count"].as_u64().unwrap_or(8).clamp(1, 24) as usize, seed: v["seed"].as_u64().unwrap_or(1),
        threads: v["threads"].as_u64().unwrap_or(2).clamp(1, 8) as usize, materials: materials(&e["material"])?, params,
        units: names(&e["units"]), groups: names(&e["groups"]), level, parents, known, measure })
}

/// `f(i)` for 0..n on the threads, in order.
fn spread<T: Send>(threads: usize, n: usize, f: impl Fn(usize) -> T + Sync) -> Vec<T> {
    let next = AtomicUsize::new(0);
    let out: Mutex<Vec<Option<T>>> = Mutex::new((0..n).map(|_| None).collect());
    std::thread::scope(|s| for _ in 0..threads.min(n) {
        s.spawn(|| loop {
            let i = next.fetch_add(1, Ordering::Relaxed);
            if i >= n { break }
            let v = f(i);
            out.lock().unwrap()[i] = Some(v);
        });
    });
    out.into_inner().unwrap().into_iter().map(|v| v.expect("every place is computed")).collect()
}

/// A setting as it sounds over all materials.
#[derive(Clone)]
struct Sound { summary: Summary, pictures: Vec<Vec<f32>> }

impl Order {
    fn sound(&self, s: &Setting) -> Result<Sound, String> {
        let device = match &self.kind {
            Kind::Eq => Device::Eq,
            Kind::Comp => Device::Comp,
            Kind::Saturation => Device::Saturation,
            Kind::Graph { json, root } => Device::Graph { json: json.clone(), root: root.clone(), pins: s.pins.clone() },
        };
        let heard = self.materials.iter().map(|m| device.run(&s.values, m).map(|y| hear(m, &y))).collect::<Result<Vec<_>, _>>()?;
        Ok(Sound { summary: Summary::of(&heard), pictures: heard.into_iter().map(|h| h.picture).collect() })
    }

    /// Sets the level value so that the mean is that of the dry signal, lower where one material would pass the cap or a peak
    /// would clip (secant steps).
    fn set_level(&self, s: &mut Setting, first: Sound) -> Result<Sound, String> {
        let Some(name) = &self.level else { return Ok(first) };
        let p = self.params[name];
        let error = |x: &Sound| (x.summary.level - (LEVEL_HI - LEVEL_EXACT - (x.summary.level_hi - x.summary.level)).min(0.0))
            .max(x.summary.peak - (PEAK_DB - LEVEL_EXACT));
        let clamp = |x: f64| (x.clamp(p.min, p.max) * 10_000.0).round() / 10_000.0;
        let start = s.values.get(name).and_then(Value::as_f64).ok_or_else(|| format!("{name}: the preset names no level"))?;
        let (mut x0, mut y0) = (start, error(&first));
        let mut x1 = clamp(if p.max - p.min > 2.0 { x0 - y0 } else { x0 - 0.08 * y0.signum() });
        let mut last = first;
        for _ in 0..LEVEL_STEPS {
            if error(&last).abs() <= LEVEL_EXACT || x1 == x0 { break }
            s.values.insert(name.clone(), json!(x1));
            last = self.sound(s)?;
            let y1 = error(&last);
            let x2 = if (y1 - y0).abs() > 1e-6 { x1 - y1 * (x1 - x0) / (y1 - y0) } else { x1 - 0.1 * (p.max - p.min) * y1.signum() };
            (x0, y0) = (x1, y1);
            x1 = clamp(x2);
        }
        Ok(last)
    }

    /// Two or more units of one kept preset move; `others` are the values stepped controls have in any preset of the device.
    fn varied(&self, parent: &Setting, others: &BTreeMap<String, Vec<Value>>, rng: &mut Rng) -> Setting {
        let mut units: Vec<&Vec<String>> = self.units.iter().filter(|u| u.iter().any(|n| Some(n) != self.level.as_ref() && self.params.contains_key(n))).collect();
        let mut child = parent.clone();
        for _ in 0..(2 + rng.below(3)).min(units.len()) {
            let unit = units.swap_remove(rng.below(units.len()));
            let sure = rng.below(unit.len());
            for (i, name) in unit.iter().enumerate() {
                let (Some(p), Some(now)) = (self.params.get(name), parent.values.get(name)) else { continue };
                if Some(name) == self.level.as_ref() { continue }
                if p.stepped {
                    let other: Vec<&Value> = others.get(name).map(|l| l.iter().filter(|v| *v != now).collect()).unwrap_or_default();
                    if !other.is_empty() && rng.coin() { child.values.insert(name.clone(), other[rng.below(other.len())].clone()); }
                } else if i == sure || rng.below(3) > 0 {
                    let Some(v) = now.as_f64() else { continue };
                    let at = p.position(v);
                    let step = 0.12 + 0.25 * rng.unit();
                    let up = if at + step > 1.0 { false } else if at - step < 0.0 { true } else { rng.coin() };
                    child.values.insert(name.clone(), json!(p.value(if up { at + step } else { at - step })));
                }
            }
        }
        child
    }

    /// Every unit (or, every second try, every panel section) of `a` or of `b`.
    fn crossed(&self, a: &Setting, b: &Setting, sections: bool, rng: &mut Rng) -> Values {
        let pieces = if sections && !self.groups.is_empty() { &self.groups } else { &self.units };
        let mut child = a.values.clone();
        for piece in pieces {
            if !rng.coin() { continue }
            for name in piece { if let Some(v) = b.values.get(name) { child.insert(name.clone(), v.clone()); } }
        }
        child
    }

    /// a setting without its level value: two that differ only there are one sound
    fn shape(&self, values: &Values) -> String {
        let mut v = values.clone();
        if let Some(l) = &self.level { v.remove(l); }
        Value::Object(v).to_string()
    }
}

/// What a run has to answer with, filled as it goes, so that a time limit can take what is there.
#[derive(Default)]
pub struct Board {
    mode: &'static str,
    tried: usize,
    clean: usize,
    min_distance: f64,
    rejected: BTreeMap<&'static str, usize>,
    children: Vec<Value>,
    measured: Option<Vec<Value>>,
}

fn r2(x: f64) -> f64 { (x * 100.0).round() / 100.0 }

impl Board {
    pub fn answer(&self, timed_out: bool) -> Value {
        if let Some(m) = &self.measured { return json!({ "effect": true, "measured": m }) }
        json!({ "effect": true, "mode": self.mode, "tried": self.tried, "clean": self.clean, "min_distance": r2(self.min_distance),
            "timed_out": timed_out, "rejected": self.rejected, "children": self.children })
    }
}

fn numbers(s: &Summary) -> Value {
    json!({ "change_db": r2(s.change), "level_lu": r2(s.level), "level_lo": r2(s.level_lo), "level_hi": r2(s.level_hi), "low_db": r2(s.low_lo),
        "low_hi_db": r2(s.low_hi), "tail_s": r2(s.tail_s), "ends": s.ends, "rise_db": r2(s.rise), "peak_db": r2(s.peak) })
}

fn nearest(x: &[Vec<f32>], all: &[Vec<Vec<f32>>], skip: Option<usize>) -> (f64, usize) {
    all.iter().enumerate().filter(|(i, _)| Some(*i) != skip).map(|(i, p)| (distance(x, p), i)).min_by(|a, b| a.0.total_cmp(&b.0)).unwrap_or((f64::INFINITY, 0))
}

struct Candidate { a: usize, b: Option<usize>, pins_of: usize, setting: Setting }

/// Breeds (or, with `measure`, only judges) and writes into the board as it goes.
pub fn run(v: &Value, board: &Mutex<Board>) -> Result<(), String> {
    let o = read_order(v)?;
    let parents = spread(o.threads, o.parents.len(), |i| o.sound(&o.parents[i])).into_iter().collect::<Result<Vec<_>, _>>().map_err(|e| format!("a parent: {e}"))?;
    let summaries: Vec<Summary> = parents.iter().map(|p| p.summary.clone()).collect();
    let all_limits = Limits::of(&summaries, o.vary);
    let limits_of = |i: usize| if o.vary { Limits::of(&summaries[i..=i], true) } else { Limits::of(&summaries, false) };
    let parent_pictures: Vec<Vec<Vec<f32>>> = parents.iter().map(|p| p.pictures.clone()).collect();
    // a known setting that cannot be rendered any more is no sound to stay away from
    let mut known = parent_pictures.clone();
    known.extend(spread(o.threads, o.known.len(), |i| o.sound(&o.known[i])).into_iter().flatten().map(|s| s.pictures));

    if let Some(sets) = &o.measure {
        let sounds = spread(o.threads, sets.len(), |i| o.sound(&sets[i]));
        let pictures: Vec<Vec<Vec<f32>>> = sounds.iter().map(|s| s.as_ref().map(|s| s.pictures.clone()).unwrap_or_default()).collect();
        let measured = sounds.iter().enumerate().map(|(i, s)| match s {
            Ok(s) => {
                let mut out = numbers(&s.summary);
                out["faults"] = json!(all_limits.faults(&s.summary));
                out["distance"] = json!(r2(nearest(&s.pictures, &known, None).0.min(nearest(&s.pictures, &pictures, Some(i)).0)));
                out
            }
            Err(e) => json!({ "faults": ["error"], "text": e }),
        }).collect();
        board.lock().unwrap().measured = Some(measured);
        return Ok(());
    }

    let min_distance = if o.vary { APART_DB } else {
        let mut nn: Vec<f64> = (0..parents.len()).map(|i| nearest(&parent_pictures[i], &parent_pictures, Some(i)).0).collect();
        nn.sort_by(f64::total_cmp);
        (0.5 * (nn[(nn.len() - 1) / 2] + nn[nn.len() / 2])).max(CROSS_APART_DB)
    };
    {
        let mut b = board.lock().unwrap();
        (b.mode, b.min_distance) = (if o.vary { "vary" } else { "cross" }, min_distance);
    }
    let mut others: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    for s in o.parents.iter().chain(&o.known) {
        for (name, v) in &s.values {
            let list = others.entry(name.clone()).or_default();
            if !list.contains(v) { list.push(v.clone()) }
        }
    }
    let mut rng = Rng(o.seed);
    // the parents take turns, in an order of the seed
    let mut turns: Vec<usize> = (0..o.parents.len()).collect();
    for i in (1..turns.len()).rev() { turns.swap(i, rng.below(i + 1)) }
    let mut seen: Vec<String> = o.parents.iter().chain(&o.known).map(|s| o.shape(&s.values)).collect();
    let most = if o.vary { TRIES_VARY } else { TRIES_CROSS };
    let (mut tried, mut found) = (0, 0);
    while tried < most && found < o.count {
        let mut round: Vec<Candidate> = vec![];
        for _ in 0..ROUND {
            let c = if o.vary {
                let a = turns[tried % turns.len()];
                Candidate { a, b: None, pins_of: a, setting: o.varied(&o.parents[a], &others, &mut rng) }
            } else {
                let a = rng.below(o.parents.len());
                let b = (a + 1 + rng.below(o.parents.len() - 1)) % o.parents.len();
                let values = o.crossed(&o.parents[a], &o.parents[b], tried % 2 == 1, &mut rng);
                let pins_of = if rng.coin() { b } else { a };
                Candidate { a, b: Some(b), pins_of, setting: Setting { values, pins: o.parents[pins_of].pins.clone() } }
            };
            tried += 1;
            let shape = o.shape(&c.setting.values);
            if seen.contains(&shape) { continue }
            seen.push(shape);
            round.push(c);
        }
        let judged = spread(o.threads, round.len(), |i| -> Result<(Setting, Sound, Vec<&'static str>), String> {
            let limits = limits_of(round[i].a);
            let mut setting = round[i].setting.clone();
            let mut sound = o.sound(&setting)?;
            // levelling cannot repair the other faults, so those need no second render
            let mut faults: Vec<&'static str> = limits.faults(&sound.summary).into_iter().filter(|f| o.level.is_none() || !LEVEL_FAULTS.contains(f)).collect();
            if faults.is_empty() {
                sound = o.set_level(&mut setting, sound)?;
                faults = limits.faults(&sound.summary);
            }
            Ok((setting, sound, faults))
        });
        let mut b = board.lock().unwrap();
        b.tried = tried;
        for (c, result) in round.into_iter().zip(judged) {
            let Ok((setting, sound, faults)) = result else { *b.rejected.entry("error").or_default() += 1; continue };
            if !faults.is_empty() {
                for f in faults { *b.rejected.entry(f).or_default() += 1 }
                continue;
            }
            b.clean += 1;
            let d = nearest(&sound.pictures, &known, None).0;
            if d < min_distance { *b.rejected.entry("too_close").or_default() += 1; continue }
            if found >= o.count { continue }
            let near = nearest(&sound.pictures, &parent_pictures, None).1;
            known.push(sound.pictures);
            found += 1;
            let mut child = numbers(&sound.summary);
            for (key, v) in [("a", json!(c.a)), ("b", json!(c.b)), ("near", json!(near)), ("pins_of", json!(c.pins_of)), ("distance", json!(r2(d))), ("values", Value::Object(setting.values))] {
                child[key] = v;
            }
            b.children.push(child);
        }
    }
    Ok(())
}
