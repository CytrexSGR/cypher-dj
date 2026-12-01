//! Echtzeit-Gegenprobe für die RB-FFI: block, note_an, note_aus, alle_aus, setze und zuruecksetzen fordern keinen
//! Speicher an; neu schon (Positivkontrolle, sonst wäre der Zähler blind).
use hall_ffi::*;
use std::alloc::{GlobalAlloc, Layout, System};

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
fn echtzeitpfad_allokiert_nicht() {
    let vor = angefordert();
    let h = cypher_rb_neu(48000.0);
    assert!(!h.is_null());
    assert!(angefordert() > vor, "Positivkontrolle: neu muss allokieren, sonst ist der Zähler blind");
    let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
    let ids = [c"lautstaerke", c"wellenform", c"cutoff", c"resonanz", c"env_mod", c"decay", c"accent", c"gibtsnicht"];
    let mut klang = false;
    let start = angefordert();
    for b in 0..2000u32 {
        unsafe {
            if b % 3 == 0 { cypher_rb_note_an(h, b % 256, (30 + b % 30) as u8, if b % 7 == 0 { 127 } else { 100 }); }
            if b % 5 == 0 { cypher_rb_note_aus(h, (b * 13) % 300, (30 + (b / 3) % 30) as u8); }
            if b % 97 == 0 { cypher_rb_alle_aus(h, 40); }
            if b % 11 == 0 { cypher_rb_setze(h, ids[(b / 11) as usize % ids.len()].as_ptr(), (b % 100) as f32 / 100.0); }
            if b % 400 == 399 { cypher_rb_vorgaben(h); cypher_rb_zuruecksetzen(h); }
            if b % 500 == 0 { for i in 0..300 { cypher_rb_note_an(h, i, 40, 90); } } // über die Warteschlange hinaus
            cypher_rb_block(h, l.as_mut_ptr(), r.as_mut_ptr(), 256);
        }
        klang |= l.iter().any(|v| *v != 0.0);
    }
    let danach = angefordert();
    unsafe { cypher_rb_frei(h) };
    assert_eq!(danach - start, 0, "Allokationen im Echtzeitpfad: {}", danach - start);
    assert!(klang, "Positivkontrolle: die Stimme klingt");
}
