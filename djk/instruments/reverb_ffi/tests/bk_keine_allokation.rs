//! Echtzeit-Gegenprobe für die Baukasten-FFI (Baukasten S3a): block, note_an, note_aus, alle_aus fordern keinen Speicher
//! an; neu schon (Positivkontrolle, sonst wäre der Zähler blind).
use hall_ffi::baukasten::*;
use std::alloc::{GlobalAlloc, Layout, System};
use std::ffi::CString;

struct Zaehler;
// Der Zähler gehört dem Test-Thread, nicht dem Prozess: libtests Haupt-Thread allokiert nebenher (Test starten, auf das
// Ergebnis warten), und ein globaler Zähler schrieb das dem Echtzeitpfad gut. Das war selten (2 bis 4 Anforderungen in
// einem von einigen hundert Läufen, häufiger unter Last) und traf jedes Mal eine andere Datei. const-initialisierte Cell
// ohne Destruktor: das Lesen im Allokator selbst allokiert nicht.
thread_local! {
    static ANFORDERUNGEN: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}
fn zaehle() {
    let _ = ANFORDERUNGEN.try_with(|c| c.set(c.get() + 1));
}
fn angefordert() -> usize {
    ANFORDERUNGEN.with(|c| c.get())
}
unsafe impl GlobalAlloc for Zaehler {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        zaehle();
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        System.dealloc(p, l)
    }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 {
        zaehle();
        System.realloc(p, l, n)
    }
}
#[global_allocator]
static A: Zaehler = Zaehler;

#[test]
fn bk_block_allokiert_nicht() {
    let json = CString::new(include_str!("../../modular_dsp/demos/juno-pad.json")).unwrap();
    let mut fehler = [0 as std::ffi::c_char; 256];
    let vor = angefordert();
    let h = cypher_bk_neu(json.as_ptr(), 48_000.0, fehler.as_mut_ptr(), fehler.len());
    assert!(!h.is_null());
    assert!(angefordert() > vor, "Positivkontrolle: neu muss allokieren, sonst ist der Zähler blind");
    let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
    let mut klang = false;
    let start = angefordert();
    for b in 0..200u32 {
        if b % 2 == 0 { cypher_bk_note_an(h, (b * 7) % 256, (40 + b % 30) as u8, 0.8); }
        if b % 3 == 0 { cypher_bk_note_aus(h, (b * 13) % 300, (40 + (b / 3) % 30) as u8); }
        if b % 50 == 49 { cypher_bk_alle_aus(h, 40); }
        // S5r: Regler laufend umstellen, die Glättung bewegt sich in fast jedem Block
        assert_eq!(cypher_bk_regler(h, 1 + b % 8, ((b * 37) % 100) as f32 / 100.0), 0);
        if b == 100 { for i in 0..300 { cypher_bk_note_an(h, i, 50, 0.9); } } // über die Warteschlange hinaus
        if b % 60 == 59 { cypher_bk_zuruecksetzen(h); }   // S20: the reset allocates nothing either
        if b % 45 == 44 { cypher_bk_regler_sofort(h, 1 + b % 8, 0.3); }   // S20: neither does the immediate knob
        // tracker effects: bend and level events (jumps and glides, also across blocks), neither allocates
        if b % 3 == 1 { cypher_bk_bend_bei(h, (b * 11) % 256, ((b % 25) as f32) - 12.0, (b % 4) * 300); }
        if b % 4 == 1 { cypher_bk_pegel_bei(h, (b * 5) % 256, ((b % 10) as f32) / 10.0, (b % 3) * 500); }
        assert!(cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), 256) == 0);
        klang |= l.iter().any(|v| *v != 0.0);
    }
    let danach = angefordert();
    let verloren = cypher_bk_verloren(h);
    cypher_bk_frei(h);
    assert_eq!(danach - start, 0, "Allokationen im Echtzeitpfad: {}", danach - start);
    assert!(klang, "Positivkontrolle: der Graph klingt");
    assert!(verloren > 0, "Positivkontrolle: die volle Warteschlange wurde erreicht");

    // Pin matrix: the setters allocate nothing, while the block runs and a note sounds
    {
        let json = CString::new(r#"{"format":"baukasten/2","name":"m","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"m","art":"matrix","zeilen":["z0","z1","z2","z3","z4","z5","z6","z7","z8","z9","z10","z11","z12","z13","z14","z15"],"spalten":["s0","s1","s2","s3","s4","s5","s6","s7","s8","s9","s10","s11","s12","s13","s14","s15"],"stifte":[[0,0,0,0.5]]},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"m.e1"},{"von":"m.a1","nach":"o.x"}]}"#).unwrap();
        let mut fehler = [0 as std::ffi::c_char; 256];
        let h = cypher_bk_neu(json.as_ptr(), 48_000.0, fehler.as_mut_ptr(), fehler.len());
        assert!(!h.is_null());
        assert_eq!(cypher_bk_hat_matrix(h), 1);
        let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
        let mut klang = false;
        cypher_bk_note_an(h, 0, 57, 0.9);
        let start = angefordert();
        for b in 0..200u32 {
            assert_eq!(cypher_bk_stift(h, b % 2, (b / 2) % 16, (b / 3) % 16, ((b % 21) as f32 - 10.0) / 10.0), 0);
            assert_eq!(cypher_bk_stift_sofort(h, (b + 1) % 2, (b / 5) % 16, b % 16, ((b % 7) as f32 - 3.0) / 3.0), 0);
            assert_eq!(cypher_bk_stift(h, 5, 0, 0, 0.5), -1);
            if b % 40 == 39 { assert_eq!(cypher_bk_stifte_grund(h, b % 80 / 40, b % 3), 0); }
            if b % 60 == 59 { cypher_bk_zuruecksetzen(h); }
            assert!(cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), 256) == 0);
            klang |= l.iter().any(|v| *v != 0.0);
        }
        let danach = angefordert();
        cypher_bk_frei(h);
        assert_eq!(danach - start, 0, "Allokationen im Echtzeitpfad (Stifte): {}", danach - start);
        assert!(klang, "Positivkontrolle: die Matrix klingt");
    }

    // Effekt und Takt (S3c): zweite Schleife im selben Test, der Zähler ist prozessweit
    {
    for g in [include_str!("../../modular_dsp/demos/fx-echo-achtel.json"), include_str!("../../modular_dsp/demos/fx-filter-wobble.json")] {
        let json = CString::new(g).unwrap();
        let mut fehler = [0 as std::ffi::c_char; 256];
        let h = cypher_bk_neu(json.as_ptr(), 48_000.0, fehler.as_mut_ptr(), fehler.len());
        assert!(!h.is_null());
        let ein: Vec<f32> = (0..256).map(|i| (i as f32 * 0.05).sin() * 0.5).collect();
        let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
        let mut klang = false;
        let start = angefordert();
        for b in 0..200u32 {
            assert_eq!(cypher_bk_regler(h, 1 + b % 8, ((b * 53) % 100) as f32 / 100.0), 0);
            cypher_bk_takt(h, b as f64 * 256.0 * 2.0 / 48_000.0, 2.0 / 48_000.0);
            assert!(cypher_bk_effekt(h, ein.as_ptr(), ein.as_ptr(), l.as_mut_ptr(), r.as_mut_ptr(), 256) == 0);
            klang |= l.iter().any(|v| *v != 0.0);
        }
        let danach = angefordert();
        cypher_bk_frei(h);
        assert_eq!(danach - start, 0, "Allokationen im Echtzeitpfad: {}", danach - start);
        assert!(klang, "Positivkontrolle: der Effekt gibt Signal");
    }
}
    // sampler A2 task 5: latched knobs, `regler_bei` and notes for 2000 blocks allocate nothing (same process-wide counter)
    {
        let w = std::env::temp_dir().join(format!("bk-a2t5-alloc-{}", std::process::id()));
        std::fs::create_dir_all(&w).unwrap();
        let d: Vec<f32> = (0..90_000).flat_map(|i| { let v = (0.5 * (2.0 * std::f32::consts::PI * 480.0 * i as f32 / 48_000.0).sin()) as f32; [v, v] }).collect();
        std::fs::write(w.join("sinus.f32"), d.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>()).unwrap();
        let g = format!(r#"{{"format":"baukasten/2","name":"p","stimmen":4,"knoten":[{{"id":"n","art":"note"}},{{"id":"k","art":"regler","nr":3,"min":-12,"max":12,"rastet":1}},{{"id":"l","art":"regler","nr":1,"min":0,"max":1}},{{"id":"s","art":"sampler","datei":"sinus.f32","noten_wahl":1,"grenzen":[{}]}},{{"id":"m","art":"mul"}},{{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"n.hz","nach":"s.hz"}},{{"von":"n.trig","nach":"s.trig"}},{{"von":"n.gate","nach":"s.gate"}},{{"von":"k.aus","nach":"s.halb"}},{{"von":"s.l","nach":"m.a"}},{{"von":"l.aus","nach":"m.b"}},{{"von":"m.aus","nach":"o.l"}},{{"von":"m.aus","nach":"o.r"}}]}}"#,
                        (0..=16).map(|k| (k * 5625).to_string()).collect::<Vec<_>>().join(","));
        let json = CString::new(g).unwrap();
        let wc = CString::new(w.to_str().unwrap()).unwrap();
        let mut fehler = [0 as std::ffi::c_char; 256];
        let h = cypher_bk_neu_wurzel(json.as_ptr(), 48_000.0, wc.as_ptr(), fehler.as_mut_ptr(), fehler.len());
        assert!(!h.is_null());
        assert_ne!(cypher_bk_rastende(h), 0);
        let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
        let mut klang = false;
        let (mut abgewiesen, mut verloren_vorher) = (0, 0);
        let start = angefordert();
        for b in 0..2000u32 {
            assert_eq!(cypher_bk_regler_bei(h, (b * 11) % 256, 3, ((b * 37) % 100) as f32 / 100.0), 0);
            cypher_bk_note_an(h, (b * 11) % 256, (b % 16) as u8, 0.8);
            if b % 3 == 0 { cypher_bk_note_aus(h, (b * 29) % 256, (b % 16) as u8); }
            assert_eq!(cypher_bk_regler_bei(h, 5, 1, 0.5), -2); // a gliding knob is refused without allocating
            abgewiesen += 1;
            if b % 7 == 0 { assert_eq!(cypher_bk_regler(h, 3, ((b * 13) % 100) as f32 / 100.0), 0); }
            if b == 1000 { for i in 0..300 { cypher_bk_regler_bei(h, i, 3, 0.5); } } // over the queue
            if b % 500 == 499 { cypher_bk_zuruecksetzen(h); }
            assert!(cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), 256) == 0);
            klang |= l.iter().any(|v| *v != 0.0);
            if b == 1000 { verloren_vorher = cypher_bk_verloren(h); }
        }
        let danach = angefordert();
        let verloren = cypher_bk_verloren(h);
        cypher_bk_frei(h);
        assert_eq!(danach - start, 0, "Allokationen im Echtzeitpfad mit regler_bei: {}", danach - start);
        assert!(klang, "Positivkontrolle: der Sampler klingt");
        assert!(abgewiesen > 0 && verloren > 0 && verloren_vorher > 0, "Positivkontrolle: die volle Warteschlange wurde erreicht");
    }
    // sample player stage 2a: a zone node (mapped pack, vel input, round robin) plays through the FFI block without allocating
    {
        let w = std::env::temp_dir().join(format!("bk-zonen-alloc-{}", std::process::id()));
        std::fs::create_dir_all(&w).unwrap();
        let d: Vec<f32> = (0..24_000).flat_map(|i| { let v = (0.5 * (2.0 * std::f32::consts::PI * 300.0 * i as f32 / 48_000.0).sin()) as f32; [v, v] }).collect();
        std::fs::write(w.join("zonen.f32"), d.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>()).unwrap();
        let g = r#"{"format":"baukasten/2","name":"z","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"sampler","datei":"zonen.f32","zonen":[0,8000,60,0,63,1,127,1,0,0,0,0, 8000,16000,60,0,63,1,127,1,0.3,0,0,0, 16000,24000,72,64,127,1,127,1,-0.3,0,0,0]},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.trig","nach":"s.trig"},{"von":"n.gate","nach":"s.gate"},{"von":"n.vel","nach":"s.vel"},{"von":"s.l","nach":"o.l"},{"von":"s.r","nach":"o.r"}]}"#;
        let json = CString::new(g).unwrap();
        let wc = CString::new(w.to_str().unwrap()).unwrap();
        let mut fehler = [0 as std::ffi::c_char; 256];
        let h = cypher_bk_neu_wurzel(json.as_ptr(), 48_000.0, wc.as_ptr(), fehler.as_mut_ptr(), fehler.len());
        assert!(!h.is_null());
        let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
        let mut klang = false;
        let start = angefordert();
        for b in 0..1000u32 {
            cypher_bk_note_an(h, (b * 11) % 256, 40 + (b % 40) as u8, 0.2 + (b % 5) as f32 * 0.2);
            if b % 3 == 0 { cypher_bk_note_aus(h, (b * 29) % 256, 40 + (b % 40) as u8); }
            if b % 400 == 399 { cypher_bk_zuruecksetzen(h); }
            assert!(cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), 256) == 0);
            klang |= l.iter().any(|v| *v != 0.0);
        }
        let danach = angefordert();
        cypher_bk_frei(h);
        assert_eq!(danach - start, 0, "Allokationen im Echtzeitpfad mit Zonen: {}", danach - start);
        assert!(klang, "Positivkontrolle: der Zonen-Sampler klingt");
    }
    // sample player stage 2b: a looped zone and release zones on rl/rr (add nodes sum them into the output) plays through the FFI block without allocating
    {
        let w = std::env::temp_dir().join(format!("bk-zonen2-alloc-{}", std::process::id()));
        std::fs::create_dir_all(&w).unwrap();
        let d: Vec<f32> = (0..24_000).flat_map(|i| { let v = (0.5 * (2.0 * std::f32::consts::PI * 300.0 * i as f32 / 48_000.0).sin()) as f32; [v, v] }).collect();
        std::fs::write(w.join("zonen.f32"), d.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>()).unwrap();
        let g = r#"{"format":"baukasten/2","name":"z2","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"sampler","datei":"zonen.f32","zonen":[0,8000,60,0,127,1,127,1,0,1000,7000,0, 8000,16000,60,0,127,1,127,1,0.3,0,0,1, 16000,24000,60,0,127,1,127,1,-0.3,0,0,1]},{"id":"al","art":"add"},{"id":"ar","art":"add"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.trig","nach":"s.trig"},{"von":"n.gate","nach":"s.gate"},{"von":"n.vel","nach":"s.vel"},{"von":"s.l","nach":"al.a"},{"von":"s.rl","nach":"al.b"},{"von":"s.r","nach":"ar.a"},{"von":"s.rr","nach":"ar.b"},{"von":"al.aus","nach":"o.l"},{"von":"ar.aus","nach":"o.r"}]}"#;
        let json = CString::new(g).unwrap();
        let wc = CString::new(w.to_str().unwrap()).unwrap();
        let mut fehler = [0 as std::ffi::c_char; 256];
        let h = cypher_bk_neu_wurzel(json.as_ptr(), 48_000.0, wc.as_ptr(), fehler.as_mut_ptr(), fehler.len());
        assert!(!h.is_null());
        let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
        let mut klang = false;
        let start = angefordert();
        for b in 0..1000u32 {
            cypher_bk_note_an(h, (b * 11) % 256, 40 + (b % 40) as u8, 0.2 + (b % 5) as f32 * 0.2);
            if b % 3 == 0 { cypher_bk_note_aus(h, (b * 29) % 256, 40 + (b % 40) as u8); }
            if b % 400 == 399 { cypher_bk_zuruecksetzen(h); }
            assert!(cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), 256) == 0);
            klang |= l.iter().any(|v| *v != 0.0);
        }
        let danach = angefordert();
        cypher_bk_frei(h);
        assert_eq!(danach - start, 0, "Allokationen im Echtzeitpfad mit Schleife und Release: {}", danach - start);
        assert!(klang, "Positivkontrolle: der Zonen-Sampler klingt");
    }
}

/// The wake of a rested instrument (the catch-up of everything that counts time) allocates nothing.
#[test]
fn bk_wake_after_a_rest_allocates_nothing() {
    for graph in [include_str!("../../modular_dsp/demos/synth-poly.json"), include_str!("../../modular_dsp/demos/synth-neuro.json"),
                  include_str!("../../modular_dsp/demos/synth-mono.json")] {
        let json = CString::new(graph).unwrap();
        let mut fehler = [0 as std::ffi::c_char; 256];
        let h = cypher_bk_neu(json.as_ptr(), 48_000.0, fehler.as_mut_ptr(), fehler.len());
        assert!(!h.is_null());
        let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
        let start = angefordert();
        for tone in [45u8, 52, 45] {
            cypher_bk_note_an(h, 3, tone, 0.9);
            cypher_bk_note_aus(h, 4_000, tone);
            let mut blocks = 0;
            while blocks < 40 || cypher_bk_slept(h) == 0 {
                assert_eq!(cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), 256), 0);
                blocks += 1;
                assert!(blocks < 20_000, "never rested");
            }
            for _ in 0..2_000 {
                cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), 256);
            }
        }
        let allocations = angefordert() - start;
        cypher_bk_frei(h);
        assert_eq!(allocations, 0, "allocations on the audio path across rest and wake");
    }
}
