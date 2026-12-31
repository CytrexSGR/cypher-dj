//! Echtzeit-Gegenprobe: sample, note_an, note_aus, alle_aus, setze_regler und zuruecksetzen fordern keinen Speicher an,
//! für jeden Beispielgraphen;
//! uebersetze schon (Positivkontrolle, sonst wäre der Zähler blind). Muster: hall_ffi/tests/rb_keine_allokation.rs.
use baukasten_dsp::{je_breite, uebersetze_breit_mit_wurzel, uebersetze_mit_wurzel, Breite};
use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};

struct Zaehler;
static ANFORDERUNGEN: AtomicUsize = AtomicUsize::new(0);
thread_local! {
    // const-initialised Cell<bool>: no lazy allocation and no destructor, so reading it inside the allocator is safe
    static ZAEHLT: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
/// Count only what the thread under test asks for. libtest's main thread allocates on its own (the "has been running for
/// over 60 seconds" warning prints a formatted line), and a global count blamed that on whatever graph was playing at the
/// time: the failure showed up in debug builds (run time over 60 s) and named a different graph every run.
fn zaehle() {
    if ZAEHLT.try_with(|z| z.get()).unwrap_or(false) { ANFORDERUNGEN.fetch_add(1, Ordering::SeqCst); }
}
unsafe impl GlobalAlloc for Zaehler {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        zaehle();
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 {
        zaehle();
        System.realloc(p, l, n)
    }
}
#[global_allocator]
static A: Zaehler = Zaehler;

/// Vier Stimmen Sägezahn hinter einer Hüllkurve in einen Chorus, links und rechts getrennt (Slice 2b)
const CHORUS_1: &str = r#"{"format":"baukasten/2","name":"chorus-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"ch","art":"chorus","modus":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"ch.x"},{"von":"ch.l","nach":"o.l"},{"von":"ch.r","nach":"o.r"}]}"#;
const CHORUS_3: &str = r#"{"format":"baukasten/2","name":"chorus-3","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"ch","art":"chorus","modus":3,"mix":0.7},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"ch.x"},{"von":"ch.l","nach":"o.l"},{"von":"ch.r","nach":"o.r"}]}"#;

/// Vier Stimmen Sägezahn in einen Hall, mix von Regler 1 über eine Kante: der `setze`-Pfad läuft mit (Slice 4a)
const HALL_1: &str = r#"{"format":"baukasten/2","name":"hall-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"h","art":"hall","rahmen":4,"mix":0.5},{"id":"k","art":"regler","nr":1,"min":0,"max":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"h.x"},{"von":"k.aus","nach":"h.mix"},{"von":"h.l","nach":"o.l"},{"von":"h.r","nach":"o.r"}]}"#;
/// Vier Stimmen Sägezahn in ein Delay mit Zeit am Regler (Lagrange-Pfad), Ping-Pong und Dämpfung (Slice 4b)
const DELAY_1: &str = r#"{"format":"baukasten/2","name":"delay-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"k","art":"regler","nr":2,"min":5,"max":900},{"id":"d","art":"delay","fb":0.7,"pingpong":1,"daempf":2500,"max":1000},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"d.x"},{"von":"k.aus","nach":"d.zeit"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]}"#;
/// Vier Stimmen Sägezahn in einen Limiter mit tiefer Decke und kurzem Release (Slice 4c)
const LIMITER_1: &str = r#"{"format":"baukasten/2","name":"limiter-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"g","art":"limiter","decke":-18,"vorlauf":5,"release":5},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"g.x"},{"von":"g.l","nach":"o.l"},{"von":"g.r","nach":"o.r"}]}"#;
/// Vier Stimmen Sägezahn in ein Gate, das bei jedem Notenwechsel öffnet und schließt (Slice 4c)
const GATE_1: &str = r#"{"format":"baukasten/2","name":"gate-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.02},{"id":"vca","art":"mul"},{"id":"g","art":"gate","schwelle":-20,"attack":0.5,"release":5},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"g.x"},{"von":"g.l","nach":"o.l"},{"von":"g.r","nach":"o.r"}]}"#;
/// Vier Stimmen Sägezahn in einen Komp mit Detektor-Hochpass und halbem Mix (Slice 4c)
const KOMP_1: &str = r#"{"format":"baukasten/2","name":"komp-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"k","art":"komp","schwelle":-30,"ratio":8,"attack":0.5,"release":20,"mix":0.5,"schp":150},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"k.x"},{"von":"k.l","nach":"o.l"},{"von":"k.r","nach":"o.r"}]}"#;
/// Vier Stimmen Sägezahn in eine gestimmte Rückkopplungsschleife mit modulierter Zeit (Slice 4f)
const LEITUNG_1: &str = r#"{"format":"baukasten/2","name":"leitung-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"a","art":"add"},{"id":"d","art":"leitung","max":50},{"id":"l","art":"lfo","rate":2},{"id":"t","art":"transponiere","cent":-30},{"id":"m","art":"mul","b":0.9},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"a.a"},{"von":"a.aus","nach":"d.x"},{"von":"n.hz","nach":"t.hz"},{"von":"l.aus","nach":"t.st"},{"von":"t.aus","nach":"d.hz"},{"von":"d.aus","nach":"m.a"},{"von":"m.aus","nach":"a.b"},{"von":"a.aus","nach":"o.x"}]}"#;
/// Format baukasten/3: a saw through a ladder and a hall with five slots (voice and scene, block and audio rate, via, keytrack): the
/// modulation steps run while playing and must not ask for memory
const MOD_1: &str = r#"{"format":"baukasten/3","name":"mod-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"c","art":"konst","wert":300},{"id":"r","art":"konst","wert":0.2},{"id":"f","art":"ladder"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"l","art":"lfo","rate":3},{"id":"h","art":"hall","rahmen":4},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"f.x"},{"von":"c.aus","nach":"f.cutoff"},{"von":"r.aus","nach":"f.reso"},{"von":"f.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"h.x"},{"von":"h.l","nach":"o.l"},{"von":"h.r","nach":"o.r"}],"modulation":[{"quelle":"l.aus","ziel":"f.cutoff","tiefe":0.6,"via":"note.velocity"},{"quelle":"regler:k1","ziel":"f.cutoff","tiefe":0.3,"polaritaet":"invertiert","kurve":"exp"},{"quelle":"note.hz","ziel":"f.reso","tiefe":0.2},{"quelle":"l.aus","ziel":"s.hz","tiefe":0.05,"rate":"audio"},{"quelle":"regler:k2","ziel":"h.mix","tiefe":0.8,"ebene":"szene"}]}"#;

/// Four voices of the paula bank: two slots on the generated probe (the second looped, fine tuned, leveled), slot, start and direction
/// from knobs, so the pick, the read position, the grid and the quantiser change while playing
const PAULA_1: &str = r#"{"format":"baukasten/2","name":"paula-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"p","art":"paula","quellrate":12000,"bits":6,"plaetze":[{"datei":"probe.f32","grund":110,"rate":48000},{"datei":"probe.f32","grund":200,"rate":22050,"schleife":1,"s_von":1000,"s_laenge":3000,"pegel":0.8,"fein":-3}]},{"id":"k1","art":"regler","nr":1,"min":1,"max":2},{"id":"k2","art":"regler","nr":2,"min":0,"max":1},{"id":"k3","art":"regler","nr":3,"min":0,"max":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"p.hz"},{"von":"n.trig","nach":"p.trig"},{"von":"n.gate","nach":"p.gate"},{"von":"k1.aus","nach":"p.platz"},{"von":"k2.aus","nach":"p.start"},{"von":"k3.aus","nach":"p.rueckwaerts"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}]}"#;
/// Four voices of chip noise clocked by the note, long and short mode on two nodes, mixed
const LFSR_1: &str = r#"{"format":"baukasten/2","name":"lfsr-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"a","art":"lfsr"},{"id":"b","art":"lfsr","kurz":1},{"id":"m","art":"add"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"a.hz"},{"von":"n.hz","nach":"b.hz"},{"von":"a.aus","nach":"m.a"},{"von":"b.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}]}"#;

/// Four voices of a cycling function generator (shape, tempo and rise from knobs, trigger from the note) driving a low-pass gate in every
/// mode on a saw, the gate's mode, reso and decay from knobs: the vactrol, the cycle and the mode switch run while playing
const FUNKTION_LPG_1: &str = r#"{"format":"baukasten/2","name":"funktion-lpg-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"f","art":"funktion","zyklus":1,"fallen":0.1},{"id":"k1","art":"regler","nr":1,"min":-1,"max":1},{"id":"k2","art":"regler","nr":2,"min":-2,"max":2},{"id":"k3","art":"regler","nr":3,"min":0,"max":2},{"id":"k4","art":"regler","nr":4,"min":0,"max":1},{"id":"l","art":"lpg"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.trig","nach":"f.trig"},{"von":"n.gate","nach":"f.halt"},{"von":"k1.aus","nach":"f.form"},{"von":"k2.aus","nach":"f.tempo"},{"von":"s.aus","nach":"l.x"},{"von":"f.aus","nach":"l.cv"},{"von":"k3.aus","nach":"l.modus"},{"von":"k4.aus","nach":"l.reso"},{"von":"l.aus","nach":"o.x"}]}"#;

/// Four voices of a saw through a pin matrix (type 60): a self patch, morph from a knob; the pins are set, jumped and reset by
/// the test loop (`stift_setzen`, `stift_sofort`, `stifte_grund`) while the counter watches
const MATRIX_1: &str = r#"{"format":"baukasten/2","name":"matrix-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"m","art":"matrix","zeilen":["z0","z1","z2","z3","z4","z5","z6","z7","z8","z9","z10","z11","z12","z13","z14","z15"],"spalten":["s0","s1","s2","s3","s4","s5","s6","s7","s8","s9","s10","s11","s12","s13","s14","s15"],"stifte":[[0,0,0,0.6],[1,0,0,-0.3],[0,0,1,0.5],[0,1,1,0.4]]},{"id":"k","art":"regler","nr":1,"min":0,"max":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"m.e1"},{"von":"m.a2","nach":"m.e2"},{"von":"k.aus","nach":"m.morph"},{"von":"m.a1","nach":"o.x"}]}"#;

/// Four voices of saw through a krume with bits and rate on knobs (S7)
const KRUME_1: &str = r#"{"format":"baukasten/2","name":"krume-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"k","art":"krume"},{"id":"kb","art":"regler","nr":1,"min":2,"max":16},{"id":"kr","art":"regler","nr":2,"min":2000,"max":48000,"log":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"k.x"},{"von":"kb.aus","nach":"k.bits"},{"von":"kr.aus","nach":"k.rate"},{"von":"k.aus","nach":"o.x"}]}"#;
/// Four voices of saw through a phaser with rate, feedback and mix on knobs (S7)
const EQ_1: &str = r#"{"format":"baukasten/2","name":"eq-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"q","art":"eq","t1":2,"f1":120,"g1":6,"t2":1,"f2":900,"g2":9,"q2":2,"t3":3,"f3":6000,"g3":-6,"t4":5,"f4":40,"s4":2},{"id":"lf","art":"lfo","rate":3},{"id":"m","art":"mul","b":12},{"id":"kf","art":"regler","nr":1,"min":200,"max":4000,"log":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"q.x"},{"von":"lf.aus","nach":"m.a"},{"von":"m.aus","nach":"q.g2"},{"von":"kf.aus","nach":"q.f2"},{"von":"q.l","nach":"o.l"},{"von":"q.r","nach":"o.r"}]}"#;
const PHASER_1: &str = r#"{"format":"baukasten/2","name":"phaser-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"p","art":"phaser","stufen":8},{"id":"kr","art":"regler","nr":1,"min":0.05,"max":4,"log":1},{"id":"kf","art":"regler","nr":2,"min":-0.9,"max":0.9},{"id":"km","art":"regler","nr":3,"min":0,"max":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"p.x"},{"von":"kr.aus","nach":"p.rate"},{"von":"kf.aus","nach":"p.fb"},{"von":"km.aus","nach":"p.mix"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}]}"#;
/// An effect graph with a modulated bias (eleven tables) and two stages, fed by a constant so the nonlinear path runs (S8)
const ROEHRE_FX: &str = r#"{"format":"baukasten/2","name":"roehre-fx","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"c","art":"konst","wert":0.6},{"id":"t","art":"roehre","antrieb":24,"stufen":2},{"id":"kd","art":"regler","nr":1,"min":0,"max":30},{"id":"kb","art":"regler","nr":2,"min":-3,"max":-0.5},{"id":"s","art":"add"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"s.a"},{"von":"c.aus","nach":"s.b"},{"von":"s.aus","nach":"t.x"},{"von":"kd.aus","nach":"t.antrieb"},{"von":"kb.aus","nach":"t.bias"},{"von":"t.aus","nach":"o.x"}]}"#;

/// S10: four voices of the generated probe, slice and direction from knobs, loop mode; the sample root is a temp dir
const SAMPLER_1: &str = r#"{"format":"baukasten/2","name":"sampler-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"sampler","datei":"probe.f32","scheiben":4,"schleife":1},{"id":"ks","art":"regler","nr":1,"min":0,"max":3},{"id":"kr","art":"regler","nr":2,"min":0,"max":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.trig","nach":"s.trig"},{"von":"n.gate","nach":"s.gate"},{"von":"ks.aus","nach":"s.scheibe"},{"von":"kr.aus","nach":"s.rueck"},{"von":"s.l","nach":"o.l"},{"von":"s.r","nach":"o.r"}]}"#;

/// Sample player stage 2a: four voices on a zone table (two key ranges, two velocity layers, a round-robin pair, pan and gain), the
/// pack `zonen.f32` is mapped; `vel` comes from the note
/// Stage 2b: a looped zone (cross-fade 20 ms, loop_blende 30) and two release zones on `rl`/`rr`, added to the main output.
const ZONEN_2: &str = r#"{"format":"baukasten/2","name":"zonen-2","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"sampler","datei":"zonen.f32","loop_blende":30,"taste_blende":3,"vel_blende":10,"frei_halte":2,"zonen":[0,6000,60,0,127,1,127,1,0,1000,5000,0, 6000,12000,60,0,127,1,127,0.5,-0.5,0,0,1, 12000,18000,60,0,127,1,127,0.5,0.5,0,0,1]},{"id":"al","art":"add"},{"id":"ar","art":"add"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.trig","nach":"s.trig"},{"von":"n.gate","nach":"s.gate"},{"von":"n.vel","nach":"s.vel"},{"von":"s.l","nach":"al.a"},{"von":"s.rl","nach":"al.b"},{"von":"s.r","nach":"ar.a"},{"von":"s.rr","nach":"ar.b"},{"von":"al.aus","nach":"o.l"},{"von":"ar.aus","nach":"o.r"}]}"#;
const ZONEN_1: &str = r#"{"format":"baukasten/2","name":"zonen-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"sampler","datei":"zonen.f32","zonen":[0,6000,48,0,59,1,80,1,0,0,0,0, 6000,12000,48,0,59,81,127,0.8,-0.5,0,0,0, 12000,18000,72,60,127,1,127,1.2,0.4,0,0,0, 18000,24000,72,60,127,1,127,1,0.4,0,0,0]},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.trig","nach":"s.trig"},{"von":"n.gate","nach":"s.gate"},{"von":"n.vel","nach":"s.vel"},{"von":"s.l","nach":"o.l"},{"von":"s.r","nach":"o.r"}]}"#;

/// S21: four voices of saw through a faltung (4097 frame IR: head, 15 tail partitions), mix on a knob, predelay 7 ms
const FALTUNG_1: &str = r#"{"format":"baukasten/2","name":"faltung-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.2},{"id":"vca","art":"mul"},{"id":"f","art":"faltung","datei":"ir.f32","pre":7},{"id":"k","art":"regler","nr":1,"min":0,"max":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"vca.a"},{"von":"e.aus","nach":"vca.b"},{"von":"vca.aus","nach":"f.x"},{"von":"k.aus","nach":"f.mix"},{"von":"f.l","nach":"o.l"},{"von":"f.r","nach":"o.r"}]}"#;

/// Wavetable: four voices, seven copies on the vowel table; position, detune and width on knobs, so every cached value
/// (detune ratios, pan gains, smoother, mip level) changes while playing
const WAVETABLE_1: &str = r#"{"format":"baukasten/2","name":"wavetable-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"w","art":"wavetable","tabelle":5,"kopien":7},{"id":"kp","art":"regler","nr":1,"min":0,"max":1},{"id":"kd","art":"regler","nr":2,"min":0,"max":50},{"id":"kb","art":"regler","nr":3,"min":0,"max":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"w.hz"},{"von":"n.trig","nach":"w.trig"},{"von":"kp.aus","nach":"w.pos"},{"von":"kd.aus","nach":"w.verstimmung"},{"von":"kb.aus","nach":"w.breite"},{"von":"w.l","nach":"o.l"},{"von":"w.r","nach":"o.r"}]}"#;

/// Wavetable with the Greif extensions: custom spectra (three frames), five copies, a sine on `pm` scaled by a knob, warp
/// mode, depth and stack on knobs (so the warp constants, the stack factors and the mip level change while playing), reserve 2
const WAVETABLE_2: &str = r#"{"format":"baukasten/2","name":"wavetable-2","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"w","art":"wavetable","spektren":[[1,0.5,0.25],[0.3,-0.6,0.4,0.2],[1,0,0,0,0.8]],"kopien":5,"verstimmung":14,"reserve":2},{"id":"m","art":"sinus","hz":220},{"id":"mm","art":"mul"},{"id":"kpm","art":"regler","nr":1,"min":0,"max":0.5},{"id":"kw","art":"regler","nr":2,"min":0,"max":3},{"id":"kt","art":"regler","nr":3,"min":-1,"max":1},{"id":"ks","art":"regler","nr":4,"min":0,"max":2},{"id":"kp","art":"regler","nr":5,"min":0,"max":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"w.hz"},{"von":"n.trig","nach":"w.trig"},{"von":"m.aus","nach":"mm.a"},{"von":"kpm.aus","nach":"mm.b"},{"von":"mm.aus","nach":"w.pm"},{"von":"kw.aus","nach":"w.warp"},{"von":"kt.aus","nach":"w.tiefe"},{"von":"ks.aus","nach":"w.stapel"},{"von":"kp.aus","nach":"w.pos"},{"von":"w.l","nach":"o.l"},{"von":"w.r","nach":"o.r"}]}"#;

/// Resonator: four voices, 32 bar modes struck by a noise burst while a saw drives the audio input; material,
/// brightness, size, position and inharmonicity on knobs, so the coefficients are rebuilt while playing
/// Comb: four voices, noise burst on x, tuning from the note with a vibrato (hz moves every sample), feedback through
/// zero (both signs), damping and mix on knobs; the control step (exp, sin, cos) and the delay smoother run while playing
const KAMM_1: &str = r#"{"format":"baukasten/2","name":"kamm-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"r","art":"rauschen"},{"id":"rx","art":"mul","b":0.2},{"id":"v","art":"lfo","rate":7},{"id":"vc","art":"mul","b":30},{"id":"t","art":"transponiere"},{"id":"k","art":"kamm"},{"id":"k1","art":"regler","nr":1,"min":-0.95,"max":0.95},{"id":"k2","art":"regler","nr":2,"min":0,"max":1},{"id":"k3","art":"regler","nr":3,"min":0,"max":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"r.aus","nach":"rx.a"},{"von":"rx.aus","nach":"k.x"},{"von":"n.hz","nach":"t.hz"},{"von":"v.aus","nach":"vc.a"},{"von":"vc.aus","nach":"t.cent"},{"von":"t.aus","nach":"k.hz"},{"von":"k1.aus","nach":"k.fb"},{"von":"k2.aus","nach":"k.daempf"},{"von":"k3.aus","nach":"k.mix"},{"von":"k.aus","nach":"o.x"}]}"#;
/// Vowel filter: four voices of saw, vowel on a knob and an LFO (moves every sample), shift and sharpness on knobs
const FORMANT_1: &str = r#"{"format":"baukasten/2","name":"formant-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"lfo","rate":3},{"id":"vc","art":"mul","b":1},{"id":"va","art":"add"},{"id":"f","art":"formant"},{"id":"k1","art":"regler","nr":1,"min":0,"max":4},{"id":"k2","art":"regler","nr":2,"min":-12,"max":12},{"id":"k3","art":"regler","nr":3,"min":0,"max":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"f.x"},{"von":"v.aus","nach":"vc.a"},{"von":"vc.aus","nach":"va.a"},{"von":"k1.aus","nach":"va.b"},{"von":"va.aus","nach":"f.vokal"},{"von":"k2.aus","nach":"f.versatz"},{"von":"k3.aus","nach":"f.q"},{"von":"f.aus","nach":"o.x"}]}"#;

/// Four voices of saw through a diode ladder; cutoff from a regler and from an audio-rate sine (filter FM), reso, drive and bass on knobs
const DIODE_1: &str = r#"{"format":"baukasten/2","name":"diode-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"m","art":"sinus"},{"id":"mm","art":"mul","b":300},{"id":"k1","art":"regler","nr":1,"min":100,"max":4000,"log":1},{"id":"c","art":"add"},{"id":"k2","art":"regler","nr":2,"min":0,"max":1},{"id":"k3","art":"regler","nr":3,"min":0,"max":24},{"id":"k4","art":"regler","nr":4,"min":0,"max":1},{"id":"d","art":"diode"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.hz","nach":"m.hz"},{"von":"m.aus","nach":"mm.a"},{"von":"mm.aus","nach":"c.a"},{"von":"k1.aus","nach":"c.b"},{"von":"s.aus","nach":"d.x"},{"von":"c.aus","nach":"d.cutoff"},{"von":"k2.aus","nach":"d.reso"},{"von":"k3.aus","nach":"d.antrieb"},{"von":"k4.aus","nach":"d.bass"},{"von":"d.aus","nach":"o.x"}]}"#;
const RESONATOR_1: &str = r#"{"format":"baukasten/2","name":"resonator-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"r","art":"resonator","anregung":1},{"id":"k1","art":"regler","nr":1,"min":0,"max":1},{"id":"k2","art":"regler","nr":2,"min":0,"max":1},{"id":"k3","art":"regler","nr":3,"min":0.25,"max":4},{"id":"k4","art":"regler","nr":4,"min":0,"max":1},{"id":"k5","art":"regler","nr":5,"min":0,"max":2},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"r.hz"},{"von":"n.trig","nach":"r.trig"},{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"r.x"},{"von":"k1.aus","nach":"r.material"},{"von":"k2.aus","nach":"r.helligkeit"},{"von":"k3.aus","nach":"r.groesse"},{"von":"k4.aus","nach":"r.position"},{"von":"k5.aus","nach":"r.inharmonie"},{"von":"r.aus","nach":"o.x"}]}"#;

/// Metall: four voices, every input on a knob or the note (decay, tune, colour, noise, high-pass change while playing, so
/// every cached coefficient is recomputed), group choke on, choke input 1 - gate (chokes on release)
const METALL_1: &str = r#"{"format":"baukasten/2","name":"metall-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"m","art":"metall"},{"id":"k1","art":"regler","nr":1,"min":0.01,"max":3},{"id":"k2","art":"regler","nr":2,"min":0.5,"max":2},{"id":"k3","art":"regler","nr":3,"min":0,"max":1},{"id":"k4","art":"regler","nr":4,"min":0,"max":1},{"id":"k5","art":"regler","nr":5,"min":500,"max":16000},{"id":"inv","art":"mul","b":-1},{"id":"los","art":"add","b":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.trig","nach":"m.trig"},{"von":"n.vel","nach":"m.vel"},{"von":"k1.aus","nach":"m.decay"},{"von":"k2.aus","nach":"m.tune"},{"von":"k3.aus","nach":"m.farbe"},{"von":"k4.aus","nach":"m.rauschen"},{"von":"k5.aus","nach":"m.hp"},{"von":"n.gate","nach":"inv.a"},{"von":"inv.aus","nach":"los.a"},{"von":"los.aus","nach":"m.choke"},{"von":"m.aus","nach":"o.x"}]}"#;

/// FM: four voices, the six-operator stack with full feedback; index, feedback and decay on knobs (the guard and the
/// envelope coefficients are recomputed while playing), pitch moved by an LFO (the guard's pitch band moves)
const FM_1: &str = r#"{"format":"baukasten/2","name":"fm-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"f","art":"fm","algo":8,"o2_pegel":0.3,"o3_pegel":0.3,"o4_pegel":0.3,"o5_pegel":0.3,"o6_pegel":0.3,"o3_verh":2,"o2_d":0.3,"o2_s":0},{"id":"l","art":"lfo","rate":6},{"id":"t","art":"transponiere"},{"id":"ki","art":"regler","nr":1,"min":0,"max":2},{"id":"kr","art":"regler","nr":2,"min":0,"max":1},{"id":"kz","art":"regler","nr":3,"min":0.05,"max":20,"log":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"t.hz"},{"von":"l.aus","nach":"t.st"},{"von":"t.aus","nach":"f.hz"},{"von":"n.gate","nach":"f.gate"},{"von":"n.trig","nach":"f.trig"},{"von":"n.vel","nach":"f.vel"},{"von":"ki.aus","nach":"f.index"},{"von":"kr.aus","nach":"f.rueck"},{"von":"kz.aus","nach":"f.zeit"},{"von":"f.aus","nach":"o.x"}]}"#;

/// Granular: four voices recording a saw into the ring buffer, full pool (dichte 400 x 100 ms), every grain parameter
/// and the freeze on knobs, so starts, drops, seam clamps and the frozen path all run
/// synth-sylphe building block: file source (all levels: wide pitch jitter and notes over three octaves), grain budget on, one const per window shape
fn sylphe(form: u8) -> String {
    format!(r#"{{"format":"baukasten/2","name":"sylphe-{form}","stimmen":4,"knoten":[{{"id":"n","art":"note"}},{{"id":"g","art":"granular","quelle":3,"datei":"probe.f32","groesse":60,"dichte":80,"streuung":0.3,"breite":1,"pos_zufall":0.5,"ton_zufall":600,"fenster_form":{form},"kornbudget":128}},{{"id":"k","art":"regler","nr":1,"min":0,"max":1}},{{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"n.hz","nach":"g.hz"}},{{"von":"n.gate","nach":"g.gate"}},{{"von":"k.aus","nach":"g.pos"}},{{"von":"g.l","nach":"o.l"}},{{"von":"g.r","nach":"o.r"}}]}}"#)
}

const GRANULAR_1: &str = r#"{"format":"baukasten/2","name":"granular-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"g","art":"granular","quelle":1,"puffer":0.5,"groesse":100,"dichte":400,"streuung":0.5},{"id":"k1","art":"regler","nr":1,"min":0,"max":1},{"id":"k2","art":"regler","nr":2,"min":-24,"max":24},{"id":"k3","art":"regler","nr":3,"min":0,"max":1200},{"id":"k4","art":"regler","nr":4,"min":0,"max":1},{"id":"k5","art":"regler","nr":5,"min":1,"max":300},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.hz","nach":"g.hz"},{"von":"n.trig","nach":"g.trig"},{"von":"s.aus","nach":"g.x"},{"von":"k1.aus","nach":"g.pos"},{"von":"k1.aus","nach":"g.pos_zufall"},{"von":"k2.aus","nach":"g.tonhoehe"},{"von":"k3.aus","nach":"g.ton_zufall"},{"von":"k4.aus","nach":"g.frieren"},{"von":"k4.aus","nach":"g.fenster"},{"von":"k4.aus","nach":"g.breite"},{"von":"k5.aus","nach":"g.groesse"},{"von":"g.l","nach":"o.l"},{"von":"g.r","nach":"o.r"}]}"#;

/// String: four voices, hammer, piano soundboard; every input on a knob, so the loop design (pitch, decay, damping) runs
/// again while playing; noise on x
const SAITE_1: &str = r#"{"format":"baukasten/2","name":"saite-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saite","anreger":2,"koerper":3},{"id":"k1","art":"regler","nr":1,"min":0.05,"max":20,"log":1},{"id":"k2","art":"regler","nr":2,"min":0,"max":1},{"id":"k3","art":"regler","nr":3,"min":0,"max":1},{"id":"k4","art":"regler","nr":4,"min":0.02,"max":0.5},{"id":"k5","art":"regler","nr":5,"min":0,"max":1},{"id":"k6","art":"regler","nr":6,"min":0.5,"max":2},{"id":"t","art":"mul"},{"id":"r","art":"rauschen"},{"id":"rx","art":"mul","b":0.01},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"t.a"},{"von":"k6.aus","nach":"t.b"},{"von":"t.aus","nach":"s.hz"},{"von":"n.trig","nach":"s.trig"},{"von":"n.vel","nach":"s.vel"},{"von":"k1.aus","nach":"s.ausklang"},{"von":"k2.aus","nach":"s.daempfung"},{"von":"k3.aus","nach":"s.hell"},{"von":"k4.aus","nach":"s.lage"},{"von":"k5.aus","nach":"s.koerper_mix"},{"von":"r.aus","nach":"rx.a"},{"von":"rx.aus","nach":"s.x"},{"von":"s.aus","nach":"o.x"}]}"#;

/// Sem: four voices, a saw through the SEM filter, cutoff, resonance and form on knobs plus a sine on the cutoff at audio
/// rate (the coefficients and the form smoother run every sample)
const SEM_1: &str = r#"{"format":"baukasten/2","name":"sem-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"m","art":"sinus","hz":2300},{"id":"mm","art":"mul","b":1500},{"id":"ma","art":"add","b":2000},{"id":"f","art":"sem"},{"id":"k1","art":"regler","nr":1,"min":0,"max":1},{"id":"k2","art":"regler","nr":2,"min":0,"max":1},{"id":"c","art":"add"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"f.x"},{"von":"m.aus","nach":"mm.a"},{"von":"mm.aus","nach":"ma.a"},{"von":"ma.aus","nach":"f.cutoff"},{"von":"k1.aus","nach":"f.reso"},{"von":"k2.aus","nach":"f.form"},{"von":"f.aus","nach":"c.a"},{"von":"f.bp","nach":"c.b"},{"von":"c.aus","nach":"o.x"}]}"#;

/// Hard sync: four voices, saw, pulse and triangle slaves on one saw master, slave pitch and pwm on knobs, so resets fall
/// on every sub-sample position and the narrow pulse crosses its edge right after a reset
const HARTSYNC_1: &str = r#"{"format":"baukasten/2","name":"hartsync-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"m","art":"saege"},{"id":"k","art":"regler","nr":1,"min":0,"max":36},{"id":"w","art":"regler","nr":2,"min":-1,"max":1},{"id":"t","art":"transponiere"},{"id":"f1","art":"saege"},{"id":"f2","art":"puls"},{"id":"f3","art":"dreieck"},{"id":"a","art":"add"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"m.hz"},{"von":"n.hz","nach":"t.hz"},{"von":"k.aus","nach":"t.st"},{"von":"t.aus","nach":"f1.hz"},{"von":"t.aus","nach":"f2.hz"},{"von":"t.aus","nach":"f3.hz"},{"von":"w.aus","nach":"f2.pwm"},{"von":"m.hart","nach":"f1.hart"},{"von":"m.hart","nach":"f2.hart"},{"von":"m.hart","nach":"f3.hart"},{"von":"f1.aus","nach":"a.a"},{"von":"f2.aus","nach":"a.b"},{"von":"f3.aus","nach":"a.c"},{"von":"a.aus","nach":"o.x"}]}"#;

/// Modulators: four voices, S&H on its own noise (rate and slew on knobs) and on the edge clock of `note.trig`, an MSEG with a
/// loop moving the cutoff of a filter, and a follower reading the saw; every input on a knob or an edge, so all paths run
const MODULATOREN_1: &str = r#"{"format":"baukasten/2","name":"modulatoren-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"k1","art":"regler","nr":1,"min":0.5,"max":30,"log":1},{"id":"k2","art":"regler","nr":2,"min":0,"max":50},{"id":"k3","art":"regler","nr":3,"min":0.1,"max":50,"log":1},{"id":"h1","art":"sh"},{"id":"h2","art":"sh"},{"id":"m","art":"mseg","stufen":4,"halt":0,"von":2,"bis":3,"p1":1,"t1":0.01,"p2":0.1,"t2":0.05,"k2":-0.6,"p3":0.9,"t3":0.04,"k3":0.5,"p4":0,"t4":0.1},{"id":"f","art":"folger"},{"id":"a","art":"add"},{"id":"t","art":"mul","b":24},{"id":"c","art":"konst","wert":800},{"id":"u","art":"transponiere"},{"id":"v","art":"svf","pole":4},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"k1.aus","nach":"h1.rate"},{"von":"k2.aus","nach":"h1.glatt"},{"von":"s.aus","nach":"h2.x"},{"von":"n.trig","nach":"h2.trig"},{"von":"n.gate","nach":"m.gate"},{"von":"n.trig","nach":"m.trig"},{"von":"s.aus","nach":"f.x"},{"von":"k3.aus","nach":"f.an"},{"von":"k1.aus","nach":"f.ab"},{"von":"h1.aus","nach":"a.a"},{"von":"m.aus","nach":"a.b"},{"von":"f.aus","nach":"a.c"},{"von":"h2.aus","nach":"a.d"},{"von":"a.aus","nach":"t.a"},{"von":"c.aus","nach":"u.hz"},{"von":"t.aus","nach":"u.st"},{"von":"s.aus","nach":"v.x"},{"von":"u.aus","nach":"v.cutoff"},{"von":"v.tp","nach":"o.x"}]}"#;

/// MS-20 filter: four voices of saw, both outputs used; cutoff, resonance (through the self-oscillation threshold) and drive
/// on knobs, cutoff also moved at audio rate by a sine (filter FM), so every path of the feedback solver runs
const MS20_1: &str = r#"{"format":"baukasten/2","name":"ms20-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"f","art":"ms20"},{"id":"k1","art":"regler","nr":1,"min":100,"max":4000,"log":1},{"id":"k2","art":"regler","nr":2,"min":0,"max":1},{"id":"k3","art":"regler","nr":3,"min":0,"max":1},{"id":"m","art":"sinus","hz":1700},{"id":"md","art":"mul","b":600},{"id":"c","art":"add"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"f.x"},{"von":"k1.aus","nach":"c.a"},{"von":"m.aus","nach":"md.a"},{"von":"md.aus","nach":"c.b"},{"von":"c.aus","nach":"f.cutoff"},{"von":"k2.aus","nach":"f.reso"},{"von":"k3.aus","nach":"f.antrieb"},{"von":"f.tp","nach":"o.l"},{"von":"f.hp","nach":"o.r"}]}"#;

/// Selector: four voices, eight candidates (saw, svf outputs, noise, sines), the selection on a knob that sweeps through all
/// eight zones and fades
const WAHL_1: &str = r#"{"format":"baukasten/2","name":"wahl-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"f","art":"svf","cutoff":900,"reso":0.3},{"id":"r","art":"rauschen"},{"id":"a","art":"sinus"},{"id":"b","art":"sinus","hz":330},{"id":"w","art":"wahl","n":8,"blende":3},{"id":"k","art":"regler","nr":1,"min":0,"max":1},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.hz","nach":"a.hz"},{"von":"s.aus","nach":"f.x"},{"von":"s.aus","nach":"w.e1"},{"von":"f.tp","nach":"w.e2"},{"von":"f.bp","nach":"w.e3"},{"von":"f.hp","nach":"w.e4"},{"von":"r.aus","nach":"w.e5"},{"von":"a.aus","nach":"w.e6"},{"von":"b.aus","nach":"w.e7"},{"von":"k.aus","nach":"w.wahl"},{"von":"w.aus","nach":"o.x"}]}"#;

/// Four voices of saw through a second order all-pass, the corner on a knob (type 52)
const ALLPASS_1: &str = r#"{"format":"baukasten/2","name":"allpass-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"k","art":"regler","nr":1,"min":20,"max":8000,"log":1},{"id":"a","art":"allpass","ordnung":2,"fc2":400},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"a.x"},{"von":"k.aus","nach":"a.fc"},{"von":"a.aus","nach":"o.x"}]}"#;

/// Four voices of saw through the three band crossover, both corners on knobs, the bands summed back (type 53)
const KREUZ_1: &str = r#"{"format":"baukasten/2","name":"kreuz-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"k1","art":"regler","nr":1,"min":60,"max":400,"log":1},{"id":"k2","art":"regler","nr":2,"min":300,"max":8000,"log":1},{"id":"c","art":"kreuz","baender":3},{"id":"a","art":"add"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"c.x"},{"von":"k1.aus","nach":"c.fc1"},{"von":"k2.aus","nach":"c.fc2"},{"von":"c.lo","nach":"a.a"},{"von":"c.mid","nach":"a.b"},{"von":"c.hi","nach":"a.c"},{"von":"a.aus","nach":"o.x"}]}"#;

/// Four voices of the Lorenz chaos LFO retriggered by the note, modulating a saw's amplitude (type 54)
const CHAOS_1: &str = r#"{"format":"baukasten/2","name":"chaos-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"k","art":"regler","nr":1,"min":0.01,"max":50,"log":1},{"id":"c","art":"chaos","saat":7},{"id":"m","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.trig","nach":"c.trig"},{"von":"k.aus","nach":"c.rate"},{"von":"s.aus","nach":"m.a"},{"von":"c.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}]}"#;

/// Four voices of saw through the frequency shifter, the shift on a knob, both sidebands summed (type 55)
const SCHIEBER_1: &str = r#"{"format":"baukasten/2","name":"schieber-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"k","art":"regler","nr":1,"min":-2000,"max":2000},{"id":"f","art":"schieber"},{"id":"a","art":"add"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"f.x"},{"von":"k.aus","nach":"f.hz"},{"von":"f.auf","nach":"a.a"},{"von":"f.ab","nach":"a.b"},{"von":"a.aus","nach":"o.x"}]}"#;

/// LOWLINE scaffold: four voices of a saw through `stromsvf` (position, resonance and mode on knobs, os 4)
const STROMSVF_1: &str = concat!(
    r#"{"format":"baukasten/2","name":"stromsvf-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},"#,
    r#"{"id":"f","art":"stromsvf","os":4},{"id":"kp","art":"regler","nr":1,"min":0,"max":1},"#,
    r#"{"id":"kr","art":"regler","nr":2,"min":0,"max":1},{"id":"km","art":"regler","nr":3,"min":0,"max":1},{"id":"o","art":"ausgang"}],"#,
    r#""kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"f.x"},{"von":"kp.aus","nach":"f.pos"},"#,
    r#"{"von":"kr.aus","nach":"f.reso"},{"von":"km.aus","nach":"f.modus"},{"von":"f.aus","nach":"o.x"}]}"#,
);
/// A VCA from `rchuelle` (tau on a knob) with its `legato` output added to the sum
const RCHUELLE_1: &str = concat!(
    r#"{"format":"baukasten/2","name":"rchuelle-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},"#,
    r#"{"id":"h","art":"rchuelle"},{"id":"kt","art":"regler","nr":1,"min":0.01232,"max":1.41232},"#,
    r#"{"id":"vca","art":"mul"},{"id":"l","art":"add"},{"id":"o","art":"ausgang"}],"#,
    r#""kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"h.gate"},{"von":"n.trig","nach":"h.trig"},"#,
    r#"{"von":"kt.aus","nach":"h.tau"},{"von":"s.aus","nach":"vca.a"},{"von":"h.aus","nach":"vca.b"},"#,
    r#"{"von":"vca.aus","nach":"l.a"},{"von":"h.legato","nach":"l.b"},{"von":"l.aus","nach":"o.x"}]}"#,
);
/// A pulse through `subpumpe` in the faithful double trigger mode, level on a knob
const SUBPUMPE_1: &str = concat!(
    r#"{"format":"baukasten/2","name":"subpumpe-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"puls"},"#,
    r#"{"id":"u","art":"subpumpe","doppel":1},{"id":"kp","art":"regler","nr":1,"min":0,"max":1},{"id":"o","art":"ausgang"}],"#,
    r#""kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"u.x"},{"von":"kp.aus","nach":"u.pegel"},"#,
    r#"{"von":"u.aus","nach":"o.x"}]}"#,
);
/// A saw through `klemme` (os 4, level adaptation on), mix on a knob, both outputs summed
const KLEMME_1: &str = concat!(
    r#"{"format":"baukasten/2","name":"klemme-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},"#,
    r#"{"id":"k","art":"klemme","os":4,"anpass":-3},{"id":"km","art":"regler","nr":1,"min":0,"max":1},"#,
    r#"{"id":"a","art":"add"},{"id":"o","art":"ausgang"}],"#,
    r#""kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"k.x"},{"von":"km.aus","nach":"k.mix"},"#,
    r#"{"von":"k.aus","nach":"a.a"},{"von":"k.roh","nach":"a.b"},{"von":"a.aus","nach":"o.x"}]}"#,
);

/// Four voices of the jitter block: the gain curve on a saw's amplitude, the ratio curve on its pitch, all knobs on regler (jitter)
const JITTER_1: &str = r#"{"format":"baukasten/2","name":"jitter-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"k","art":"regler","nr":1,"min":0.01,"max":20,"log":1},{"id":"j","art":"jitter","saat":9},{"id":"h","art":"mul"},{"id":"m","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"h.a"},{"von":"j.ratio","nach":"h.b"},{"von":"h.aus","nach":"s.hz"},{"von":"k.aus","nach":"j.rate"},{"von":"s.aus","nach":"m.a"},{"von":"j.gain","nach":"m.b"},{"von":"m.aus","nach":"o.x"}]}"#;

/// RAWLINE scaffold: four voices of the accent circuit on a saw's VCA, decay, accent and sweep on knobs, all five outputs summed
const AKZENTKREIS_1: &str = concat!(
    r#"{"format":"baukasten/2","name":"akzentkreis-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},"#,
    r#"{"id":"k","art":"akzentkreis","torzeit":0.5},{"id":"kd","art":"regler","nr":1,"min":0.05,"max":3},"#,
    r#"{"id":"ka","art":"regler","nr":2,"min":0,"max":1},{"id":"ks","art":"regler","nr":3,"min":0,"max":1},"#,
    r#"{"id":"m","art":"mul"},{"id":"a","art":"add"},{"id":"b","art":"add"},{"id":"o","art":"ausgang"}],"#,
    r#""kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"k.gate"},{"von":"n.trig","nach":"k.trig"},"#,
    r#"{"von":"kd.aus","nach":"k.decay"},{"von":"ka.aus","nach":"k.akzent"},{"von":"ks.aus","nach":"k.sweep"},"#,
    r#"{"von":"s.aus","nach":"m.a"},{"von":"k.meg","nach":"m.b"},{"von":"k.sweep","nach":"a.a"},{"von":"k.puls","nach":"a.b"},"#,
    r#"{"von":"k.tor","nach":"a.c"},{"von":"k.legato","nach":"a.d"},{"von":"m.aus","nach":"b.a"},{"von":"a.aus","nach":"b.b"},"#,
    r#"{"von":"b.aus","nach":"o.x"}]}"#,
);
/// RAWLINE scaffold: four voices of the unison, count, detune, spread and level on knobs, both sides to the output
const SCHWARM_1: &str = concat!(
    r#"{"format":"baukasten/2","name":"schwarm-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"w","art":"schwarm","retrig":1},"#,
    r#"{"id":"k1","art":"regler","nr":1,"min":1,"max":7},{"id":"k2","art":"regler","nr":2,"min":0,"max":50},"#,
    r#"{"id":"k3","art":"regler","nr":3,"min":0,"max":1},{"id":"k4","art":"regler","nr":4,"min":0,"max":1},{"id":"o","art":"ausgang"}],"#,
    r#""kanten":[{"von":"n.hz","nach":"w.hz"},{"von":"n.trig","nach":"w.trig"},{"von":"k1.aus","nach":"w.stimmen"},"#,
    r#"{"von":"k2.aus","nach":"w.verstimmung"},{"von":"k3.aus","nach":"w.breite"},{"von":"k4.aus","nach":"w.pegel"},"#,
    r#"{"von":"w.l","nach":"o.l"},{"von":"w.r","nach":"o.r"}]}"#,
);
/// RAWLINE scaffold: four voices of a saw into the three-band drive (sum point), seven knobs, both sides and the band levels out
const DREIBAND_1: &str = concat!(
    r#"{"format":"baukasten/2","name":"dreiband-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},"#,
    r#"{"id":"d","art":"dreiband","os":4},{"id":"k1","art":"regler","nr":1,"min":-12,"max":24},{"id":"k2","art":"regler","nr":2,"min":0,"max":1},"#,
    r#"{"id":"k3","art":"regler","nr":3,"min":0,"max":1},{"id":"k4","art":"regler","nr":4,"min":0,"max":36},"#,
    r#"{"id":"k5","art":"regler","nr":5,"min":-15,"max":15},{"id":"k6","art":"regler","nr":6,"min":0,"max":3},"#,
    r#"{"id":"k7","art":"regler","nr":7,"min":0,"max":1},{"id":"a","art":"add"},{"id":"o","art":"ausgang"}],"#,
    r#""kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"d.x"},{"von":"k1.aus","nach":"d.eingang"},"#,
    r#"{"von":"k2.aus","nach":"d.resonator"},{"von":"k3.aus","nach":"d.charakter"},{"von":"k4.aus","nach":"d.an1"},"#,
    r#"{"von":"k5.aus","nach":"d.g2"},{"von":"k6.aus","nach":"d.solo"},{"von":"k7.aus","nach":"d.mix"},"#,
    r#"{"von":"d.p1","nach":"a.a"},{"von":"d.p2","nach":"a.b"},{"von":"d.p3","nach":"a.c"},"#,
    r#"{"von":"a.aus","nach":"o.x"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]}"#,
);
/// RAWLINE scaffold: four voices of a saw into the density block (sum point), the amount on a knob
const DICHTE_1: &str = concat!(
    r#"{"format":"baukasten/2","name":"dichte-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},"#,
    r#"{"id":"d","art":"dichte"},{"id":"k","art":"regler","nr":1,"min":0,"max":1},{"id":"o","art":"ausgang"}],"#,
    r#""kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"d.x"},{"von":"k.aus","nach":"d.menge"},"#,
    r#"{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]}"#,
);
/// Beat mangler with its action, size, pitch, decay, pattern, filter, mix and one held control on knobs: every read head, the slice capture
/// and the crossfades run while the allocation counter watches
const MANGLER_1: &str = concat!(
    r#"{"format":"baukasten/2","name":"mangler-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"o","art":"ausgang"},"#,
    r#"{"id":"m","art":"mangler","saat":1},{"id":"a","art":"regler","nr":1,"min":0,"max":6},{"id":"g","art":"regler","nr":2,"min":0,"max":1},"#,
    r#"{"id":"t","art":"regler","nr":3,"min":-12,"max":12},{"id":"v","art":"regler","nr":4,"min":0,"max":1},{"id":"h","art":"regler","nr":5,"min":0,"max":1},"#,
    r#"{"id":"f","art":"regler","nr":6,"min":0,"max":1},{"id":"w","art":"regler","nr":7,"min":0,"max":1},{"id":"p","art":"regler","nr":8,"min":0,"max":7}],"#,
    r#""kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"m.x"},{"von":"a.aus","nach":"m.action"},{"von":"g.aus","nach":"m.size"},"#,
    r#"{"von":"t.aus","nach":"m.pitch"},{"von":"v.aus","nach":"m.decay"},{"von":"h.aus","nach":"m.hold_repeat"},{"von":"f.aus","nach":"m.filter"},"#,
    r#"{"von":"w.aus","nach":"m.mix"},{"von":"p.aus","nach":"m.pattern"},{"von":"m.l","nach":"o.l"},{"von":"m.r","nach":"o.r"}]}"#,
);

/// Build Up pressed again and again by a slow square: the roll capture, the reverb reset at every start and the tail run under the counter
const BUILDUP_1: &str = concat!(
    r#"{"format":"baukasten/2","name":"buildup-1","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"o","art":"ausgang"},"#,
    r#"{"id":"f","art":"lfo","form":3,"takt":1},{"id":"b","art":"buildup","bars":0,"space":1,"riser":1}],"#,
    r#""kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"b.x"},{"von":"f.aus","nach":"b.fire"},{"von":"b.l","nach":"o.l"},{"von":"b.r","nach":"o.r"}]}"#,
);

const GRAPHEN: &[&str] = &[
    BUILDUP_1,
    include_str!("../demos/fx-build-up.json"),
    include_str!("../demos/fx-talker.json"),
    include_str!("../demos/fx-amp.json"),
    include_str!("../demos/fx-level-keeper.json"),
    include_str!("../demos/saege-ladder.json"),
    include_str!("../demos/juno-pad.json"),
    include_str!("../demos/lead.json"),
    CHORUS_1,
    CHORUS_3,
    HALL_1,
    include_str!("../demos/juno-pad-hall.json"),
    DELAY_1,
    include_str!("../demos/juno-pad-echo.json"),
    LIMITER_1,
    GATE_1,
    KOMP_1,
    include_str!("../demos/juno-pad-dyn.json"),
    LEITUNG_1,
    include_str!("../demos/saite.json"),
    include_str!("../demos/rueckkopplung.json"),
    include_str!("../demos/bassmusik.json"),
    KRUME_1,
    PHASER_1,
    EQ_1,
    include_str!("../demos/fx-phaser.json"),
    include_str!("../demos/fx-flanger.json"),
    include_str!("../demos/fx-lofi-sp1200.json"),
    include_str!("../demos/roehre-lead.json"),
    ROEHRE_FX,
    include_str!("../demos/gated-hall-snare.json"),
    include_str!("../demos/fx-takt-pump.json"),
    include_str!("../demos/fx-vocoder-robot.json"),
    SAMPLER_1,
    ZONEN_1,
    ZONEN_2,
    FALTUNG_1,
    include_str!("../demos/fx-federhall.json"),
    include_str!("../demos/fx-filter-fahrt.json"),
    WAVETABLE_1,
    WAVETABLE_2,
    include_str!("../demos/wavetable-supersaw.json"),
    include_str!("../demos/wavetable-reese.json"),
    include_str!("../demos/wavetable-chor.json"),
    RESONATOR_1,
    include_str!("../demos/resonator-glocke.json"),
    include_str!("../demos/resonator-marimba.json"),
    include_str!("../demos/resonator-conga.json"),
    include_str!("../demos/resonator-metall.json"),
    include_str!("../demos/fx-resonator.json"),
    METALL_1,
    include_str!("../demos/metall-hihat.json"),
    include_str!("../demos/metall-ride.json"),
    include_str!("../demos/metall-crash.json"),
    FM_1,
    include_str!("../demos/fm-bass.json"),
    include_str!("../demos/fm-epiano.json"),
    include_str!("../demos/fm-glocke.json"),
    include_str!("../demos/fm-lead.json"),
    GRANULAR_1,
    include_str!("../demos/granular-pad.json"),
    include_str!("../demos/granular-textur.json"),
    include_str!("../demos/granular-drone.json"),
    SAITE_1,
    include_str!("../demos/saite-gitarre.json"),
    include_str!("../demos/saite-harfe.json"),
    include_str!("../demos/saite-klavier.json"),
    include_str!("../demos/saite-karplus.json"),
    KAMM_1,
    FORMANT_1,
    include_str!("../demos/fx-kamm-metall.json"),
    include_str!("../demos/kamm-goa-zupf.json"),
    include_str!("../demos/fx-formant-sprech.json"),
    include_str!("../demos/formant-neuro-bass.json"),
    HARTSYNC_1,
    include_str!("../demos/hartsync-lead.json"),
    include_str!("../demos/hartsync-pad.json"),
    include_str!("../demos/hartsync-bass.json"),
    MODULATOREN_1,
    include_str!("../demos/fx-sh-filter.json"),
    include_str!("../demos/goa-blubber-lead.json"),
    include_str!("../demos/mseg-neuro-bass.json"),
    include_str!("../demos/fx-folger-filter.json"),
    MS20_1,
    include_str!("../demos/fx-ms20-schrei.json"),
    include_str!("../demos/ms20-bass.json"),
    include_str!("../demos/ms20-goa-lead.json"),
    SEM_1,
    include_str!("../demos/fx-sem-fahrt.json"),
    include_str!("../demos/sem-house-akkord.json"),
    include_str!("../demos/sem-pad.json"),
    WAHL_1,
    include_str!("../demos/fx-wahl-filter.json"),
    DIODE_1,
    include_str!("../demos/fx-diode-acid.json"),
    include_str!("../demos/diode-acid-bass.json"),
    include_str!("../demos/diode-goa-linie.json"),
    include_str!("../demos/drums-909.json"),
    include_str!("../demos/drums-808.json"),
    // wavefolder (falter, oversampled) and the neuro bass built on it
    include_str!("../demos/falter-demo.json"),
    include_str!("../demos/synth-neuro.json"),
    // Cypher Labor: the feedback processor as instrument (pinged by the note) and as effect
    include_str!("../demos/labor.json"),
    include_str!("../demos/fx-labor.json"),
    // Cypher Remix: the remix station as effect
    include_str!("../demos/fx-remix.json"),
    // Filter Motion (step pattern, ride) and Pump
    include_str!("../demos/fx-filter-motion.json"),
    include_str!("../demos/fx-pump.json"),
    ALLPASS_1,
    KREUZ_1,
    CHAOS_1,
    JITTER_1,
    SCHIEBER_1,
    PAULA_1,
    LFSR_1,
    MOD_1,
    FUNKTION_LPG_1,
    MATRIX_1,
    // Band Drive Bass: wavetable stack, hard sync, kreuz bands, falter, formant, saett, wahl morph for the glide
    include_str!("../demos/bass-banddrive.json"),
    // Greif: three wavetables with custom spectra, phase modulation and warp, chaos, shift, chorus, delay
    include_str!("../demos/synth-greif.json"),
    include_str!("../demos/synth-greif2.json"),
    // Kraken: East oscillators with a ring and FM, four filters behind a wahl, West sine into falter and a gate low-pass, drift, feedback over a delayed edge, delay, hall
    include_str!("../demos/synth-kraken.json"),
    // Drum Synth: eight recipe pads behind a notenwahl and a wahl, one voice per sounding pad
    include_str!("../demos/drum-synth.json"),
    // TAKT voice light: one `takt` block (five samplers, filter machine, LFOs) behind 45 knobs
    include_str!("../demos/takt-stimme.json"),
    // LOWLINE scaffold: one case per new block
    STROMSVF_1,
    RCHUELLE_1,
    SUBPUMPE_1,
    KLEMME_1,
    // RAWLINE scaffold: one case per new block
    AKZENTKREIS_1,
    SCHWARM_1,
    DREIBAND_1,
    DICHTE_1,
    // Stab: four wavetable tones per voice behind chord selectors, echo and spring
    include_str!("../demos/stab.json"),
    // Rumble Kick, Rumble and Press: the kick devices of the hard side
    include_str!("../demos/rumble-kick.json"),
    include_str!("../demos/fx-rumble.json"),
    include_str!("../demos/fx-press.json"),
    // the dub toolbox: siren with its echo and spring, shift echo, three head tape echo
    include_str!("../demos/dub-siren.json"),
    include_str!("../demos/fx-shift-echo.json"),
    include_str!("../demos/fx-tape-dub.json"),
    // Engine Room: noise, resonators and a long hall behind one held key
    include_str!("../demos/engine-room.json"),
    include_str!("../demos/fx-voice-box.json"),
    include_str!("../demos/ping.json"),
    MANGLER_1,
    // Glide Sub: the tuned bass drum (delayed edges, glide, drive, two sines)
    include_str!("../demos/glide-sub.json"),
    // eight held buttons: inserts, the two sends and their soft ceiling
    include_str!("../demos/fx-punch.json"),
];

#[test]
fn echtzeitpfad_allokiert_nicht() {
    ZAEHLT.with(|z| z.set(true));
    zaehler_prueft_nur_diesen_faden();
    let wurzel = std::env::temp_dir().join(format!("bk-s10-alloc-{}", std::process::id()));
    std::fs::create_dir_all(&wurzel).unwrap();
    std::fs::write(wurzel.join("probe.f32"), baukasten_dsp::proben::bytes(&baukasten_dsp::proben::orchester_schlag(48_000.0))).unwrap();
    // S21: a 4097 frame decaying-noise IR for FALTUNG_1 (deterministic xorshift, no random numbers)
    let mut z = 0x2545_f491u32;
    let ir: Vec<f32> = (0..2 * 4097).map(|i| {
        z ^= z << 13;
        z ^= z >> 17;
        z ^= z << 5;
        0.4 * ((z as f64 / u32::MAX as f64) * 2.0 - 1.0) as f32 * (-((i / 2) as f32) / 1000.0).exp()
    }).collect();
    // a pack of four zones, 6000 frames each (sines, one per zone), mapped by ZONEN_1
    let pack: Vec<f32> = (0..24_000).flat_map(|i| { let v = (0.4 * (2.0 * std::f32::consts::PI * (100.0 + 50.0 * (i / 6000) as f32) * i as f32 / 48_000.0).sin()) as f32; [v, v] }).collect();
    std::fs::write(wurzel.join("zonen.f32"), baukasten_dsp::proben::bytes(&pack)).unwrap();
    std::fs::write(wurzel.join("ir.f32"), baukasten_dsp::proben::bytes(&ir)).unwrap();
    baukasten_dsp::proben::schreibe_space_werk(&wurzel);
    baukasten_dsp::proben::schreibe_amiga_werk(&wurzel);
    // the recorded drum kit reads a pack built on the user's machine: its stand-in
    std::fs::write(wurzel.join(baukasten_dsp::proben::LOFT_DATEI.0), baukasten_dsp::proben::bytes(&baukasten_dsp::proben::loft_stellvertreter())).unwrap();
    std::fs::write(wurzel.join("feder-ir.f32"), baukasten_dsp::proben::bytes(&baukasten_dsp::proben::feder_ir(48_000.0))).unwrap();
    std::fs::write(wurzel.join("orchester-schlag-schichten.f32"), baukasten_dsp::proben::bytes(&baukasten_dsp::proben::orchester_schlag(48_000.0))).unwrap();
    let sylphen: Vec<String> = (0..3u8).map(sylphe).collect();
    let alle = GRAPHEN.iter().copied().chain(sylphen.iter().map(|s| s.as_str()))
        .chain([include_str!("../demos/synth-sylphe.json"), include_str!("../demos/lowline-stimme.json"),
                 include_str!("../demos/rawline-stimme.json"), include_str!("../demos/synth-golem.json"),
                 include_str!("../demos/synth-backline.json"), include_str!("../demos/synth-backline-solo.json"),
                 include_str!("../demos/synth-brass-player.json"), include_str!("../demos/synth-brass-section.json"),
                 include_str!("../demos/drums-loft.json")]);
    for g in alle {
        let vor = ANFORDERUNGEN.load(Ordering::SeqCst);
        let mut p = uebersetze_mit_wurzel(g, 48_000.0, Some(&wurzel)).unwrap();
        assert!(ANFORDERUNGEN.load(Ordering::SeqCst) > vor, "Positivkontrolle: uebersetze muss allokieren");
        let start = ANFORDERUNGEN.load(Ordering::SeqCst);
        let mut summe = 0.0f32;
        for i in 0..96_000u32 {
            if i % 4000 == 0 { p.note_an(36 + (i / 4000 % 24) as u8, 0.7); }
            if i % 6000 == 0 { p.note_aus(36 + (i / 6000 % 24) as u8); }
            if i % 256 == 0 { p.setze_regler(1 + (i / 256) as usize % 8, (i % 1000) as f32 / 1000.0); }
            // the TAKT knobs 9..45 (filter, LFO speed/wave/dest/depth, locks); a no-op for graphs with fewer knobs
            if i % 256 == 128 { p.setze_regler(9 + (i / 256) as usize % 37, (i % 997) as f32 / 997.0); }
            if i % 50_000 == 0 { p.alle_aus(); }
            if i == 90_000 { p.zuruecksetzen(); }
            if p.hat_matrix() {
                // pins while playing: smoothed, jumping, the whole set to the defaults and to 0, an out-of-range index
                let k = (i / 128) as usize;
                if i % 128 == 0 {
                    p.stift_setzen(k % 2, k % 16, (k / 3) % 16, ((k % 21) as f32 - 10.0) / 10.0);
                    p.stift_sofort((k + 1) % 2, (k / 5) % 16, k % 16, ((k % 7) as f32 - 3.0) / 3.0);
                    p.stift_setzen(5, 0, 0, 0.5);
                }
                if i % 8192 == 0 { p.stifte_grund(k % 2 == 0, k % 4 == 0); }
            }
            let (l, r) = p.sample_stereo();
            summe += l + r;
        }
        assert_eq!(ANFORDERUNGEN.load(Ordering::SeqCst), start, "Echtzeitpfad hat Speicher angefordert: {}", p.name);
        assert!(summe.is_finite());
    }
    breites_programm_allokiert_nicht(&wurzel);
    umschalten_der_zweige_allokiert_nicht();
}

/// A 32-voice zone graph (`ZONEN_1` asking for 32 voices) held as a `Breite`: 32 notes, sampling, a note off and `alle_aus` ask for no
/// memory. Called from `echtzeitpfad_allokiert_nicht` (the counter is global), `wurzel` holds `zonen.f32` already.
fn breites_programm_allokiert_nicht(wurzel: &std::path::Path) {
    let graph = ZONEN_1.replace("\"stimmen\":4", "\"stimmen\":32");
    assert_ne!(graph, ZONEN_1, "the replacement took");
    let vor = ANFORDERUNGEN.load(Ordering::SeqCst);
    let mut b = uebersetze_breit_mit_wurzel(&graph, 48_000.0, Some(wurzel)).unwrap();
    assert!(ANFORDERUNGEN.load(Ordering::SeqCst) > vor, "Positivkontrolle: the wide translation must allocate");
    assert!(matches!(b, Breite::Breit(_)), "32 voices are held wide");
    let start = ANFORDERUNGEN.load(Ordering::SeqCst);
    let mut summe = 0.0f32;
    for k in 0..32u8 {
        je_breite!(mut b, p => p.note_an(36 + 2 * k, 0.7));
    }
    for i in 0..48_000u32 {
        if i == 10_000 { je_breite!(mut b, p => p.note_an(120, 0.9)); }
        if i == 20_000 { je_breite!(mut b, p => p.note_aus(40)); }
        let (l, r) = je_breite!(mut b, p => p.sample_stereo());
        summe += l + r;
    }
    je_breite!(mut b, p => p.alle_aus());
    for _ in 0..4800 {
        let (l, r) = je_breite!(mut b, p => p.sample_stereo());
        summe += l + r;
    }
    assert_eq!(ANFORDERUNGEN.load(Ordering::SeqCst), start, "the 32-wide program asked for memory in the real-time path");
    assert!(summe.is_finite() && summe != 0.0, "{summe}");
}

/// Branches of a `wahl` (zweige.rs): all 64 knobs jump to new values every 2048 samples, so every switch `wahl` changes its
/// position again and again, and branches that were off are reset and started while the allocation counter watches. Includes a
/// full `zuruecksetzen` in the middle. Called from `echtzeitpfad_allokiert_nicht`, not a test of its own: the counter is global,
/// two tests running side by side would count each other's translations.
fn umschalten_der_zweige_allokiert_nicht() {
    let wurzel = std::env::temp_dir().join(format!("bk-zweige-alloc-{}", std::process::id()));
    std::fs::create_dir_all(&wurzel).unwrap();
    let graphen = [
        include_str!("../demos/synth-poly.json"),
        include_str!("../demos/synth-mono.json"),
        include_str!("../demos/synth-neuro.json"),
        include_str!("../demos/fx-filterbox.json"),
    ];
    for g in graphen {
        let mut p = uebersetze_mit_wurzel(g, 48_000.0, Some(&wurzel)).unwrap();
        assert!(!p.zweige_info().is_empty(), "{}: no branches, the test would prove nothing", p.name);
        let start = ANFORDERUNGEN.load(Ordering::SeqCst);
        let mut summe = 0.0f32;
        let mut z = 0x1234_5678u32;
        for i in 0..400_000u32 {
            if i % 20_000 == 0 { p.note_an(40 + (i / 20_000 % 12) as u8, 0.8); }
            if i % 2048 == 0 {
                for nr in 1..=baukasten_dsp::REGLER {
                    z ^= z << 13;
                    z ^= z >> 17;
                    z ^= z << 5;
                    p.setze_regler(nr, (z % 1001) as f32 / 1000.0);
                }
            }
            if i == 200_000 { p.zuruecksetzen(); }
            if p.hat_eingang() { p.setze_eingang(0.3, -0.3); }
            let (l, r) = p.sample_stereo();
            summe += l + r;
        }
        assert_eq!(ANFORDERUNGEN.load(Ordering::SeqCst), start, "branches allocated in the real-time path: {}", p.name);
        assert!(summe.is_finite());
        assert!(p.uebersprungen() > 0, "{}: nothing skipped", p.name);
        assert_eq!(p.rettungen, 0, "{}: rescue ran", p.name);
    }
}

/// Controls for the counter itself: an allocation on this thread is seen, one on another thread is not.
fn zaehler_prueft_nur_diesen_faden() {
    // the child measures itself: spawning and joining allocate on this thread and would blur a count taken around them
    std::thread::spawn(|| {
        let v = ANFORDERUNGEN.load(Ordering::SeqCst);
        std::hint::black_box(Vec::<u8>::with_capacity(64));
        assert_eq!(ANFORDERUNGEN.load(Ordering::SeqCst), v, "an allocation on another thread must not count");
    }).join().unwrap();
    let v = ANFORDERUNGEN.load(Ordering::SeqCst);
    std::hint::black_box(Vec::<u8>::with_capacity(64));
    assert!(ANFORDERUNGEN.load(Ordering::SeqCst) > v, "an allocation on the test thread must count");
}
