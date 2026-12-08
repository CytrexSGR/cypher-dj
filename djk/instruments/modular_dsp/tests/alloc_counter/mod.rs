#![allow(dead_code)]
//! Counting global allocator shared by the real-time-path tests: every allocation or reallocation on a thread bumps
//! a thread-local counter, `anforderungen()` reads it. Only the test binaries that need it include this module.
use baukasten_dsp::Programm;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

struct Zaehler;
thread_local! { static ANFORDERUNGEN: Cell<usize> = const { Cell::new(0) }; }
pub fn anforderungen() -> usize { ANFORDERUNGEN.with(|c| c.get()) }
unsafe impl GlobalAlloc for Zaehler {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        ANFORDERUNGEN.with(|c| c.set(c.get() + 1));
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 {
        ANFORDERUNGEN.with(|c| c.set(c.get() + 1));
        System.realloc(p, l, n)
    }
}
#[global_allocator]
static A: Zaehler = Zaehler;

/// The real-time-path check shared by the effect tests: feed `x` through the program `lade()` builds, move knob 1..=`knoepfe` and reset
/// once while it runs, and require that the sample loop asks the allocator for nothing (the translation itself must allocate: positive control).
pub fn echtzeitpfad_ohne_allokation(x: &[f32], lade: impl FnOnce() -> Programm, knoepfe: usize, rechts: impl Fn(f32) -> f32) {
    let vor = anforderungen();
    let mut p = lade();
    assert!(anforderungen() > vor, "positive control: the translation must allocate");
    let start = anforderungen();
    let mut summe = 0.0f32;
    for (i, v) in x.iter().enumerate() {
        let i = i as u32;
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % knoepfe, (i % 1000) as f32 / 1000.0); }
        if i == 90_000 { p.zuruecksetzen(); }
        p.setze_eingang(*v, rechts(*v));
        let (l, r) = p.sample_stereo();
        summe += l + r;
    }
    assert_eq!(anforderungen(), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
}
