//! Glue: block, setze, setze_charakter, wirksam and leeren do not allocate (own file: the counter is per thread).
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
fn glue_allokiert_nicht() {
    let mut k = Komp::neu(FS);
    let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
    let vor = angefordert();
    let _positiv = vec![0u8; 16];
    assert!(angefordert() > vor, "positive control: the counter sees allocations");
    let start = angefordert();
    for b in 0..1000 {
        for i in 0..256 {
            l[i] = ((b * 256 + i) as f32 * 0.01).sin() * 0.8;
            r[i] = -l[i];
        }
        if b % 50 == 10 {
            k.setze(&Einstellung { ratio: 1.0 + (b % 7) as f64, attack_ms: 1.0 + b as f64 / 100.0, ..Einstellung::default() });
            k.setze_charakter(b % 100 == 10, b % 3 == 0);
            let _ = k.wirksam();
        }
        k.block(&mut l, &mut r, None);
    }
    k.leeren();
    assert_eq!(angefordert(), start);
}
