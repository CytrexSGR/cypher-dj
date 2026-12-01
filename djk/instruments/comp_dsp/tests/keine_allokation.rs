//! Cypher Komp Slice 2: Echtzeit: block, setze und leeren fordern keinen Speicher an (eigene Datei: der Zähler gehört dem Test-Thread, parallele Tests würden mitzählen).
use komp_dsp::{Einstellung, Komp};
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

const FS: f64 = 48000.0;

#[test]
fn block_allokiert_nicht() {
    let mut k = Komp::neu(FS);
    let (mut l, mut r, sl, sr) = (vec![0f32; 256], vec![0f32; 256], vec![0.5f32; 256], vec![0.5f32; 256]);
    let vor = angefordert();
    let _positiv = vec![0u8; 16];
    assert!(angefordert() > vor, "Positivkontrolle: der Zähler sieht Allokationen");
    let start = angefordert();
    for b in 0..1000 {
        for i in 0..256 {
            l[i] = ((b * 256 + i) as f32 * 0.01).sin() * 0.8;
            r[i] = -l[i];
        }
        if b % 100 == 50 {
            k.setze(&Einstellung { attack_ms: 1.0 + b as f64 / 100.0, ..Einstellung::default() });
        }
        if b % 2 == 0 { k.block(&mut l, &mut r, None) } else { k.block(&mut l, &mut r, Some((&sl, &sr))) }
    }
    k.leeren();
    assert_eq!(angefordert(), start);
}

