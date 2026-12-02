//! Linear-phase EQ over the C boundary: latency, null safety, design handoff, no allocation in the block.
use hall_ffi::*;
use std::alloc::{GlobalAlloc, Layout, System};

struct Zaehler;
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

fn glocke(freq: f64, gain_db: f64) -> CypherEqBand {
    CypherEqBand { freq, gain_db, q: 1.0, an: 1, art: 0, steilheit: 0, kanal: 0 }
}

fn sinus(n: usize, f: f64, fs: f64, a: f32) -> Vec<f32> {
    (0..n).map(|i| a * (2.0 * std::f64::consts::PI * f * i as f64 / fs).sin() as f32).collect()
}

fn rms(v: &[f32]) -> f64 {
    (v.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / v.len() as f64).sqrt()
}

#[test]
fn latenz_ist_2048() {
    assert_eq!(cypher_eq_lin_latenz(), 2048);
}

#[test]
fn null_und_ungueltig_ist_harmlos() {
    unsafe {
        cypher_eq_lin_frei(std::ptr::null_mut());
        cypher_eq_lin_entwurf_frei(std::ptr::null_mut());
        assert!(cypher_eq_lin_entwurf_neu(std::ptr::null(), 48000.0).is_null());
        assert_eq!(cypher_eq_lin_kern_bereit(std::ptr::null()), 0);
        assert_eq!(cypher_eq_lin_entwerfen(std::ptr::null_mut(), std::ptr::null(), 0, 0, 0.0), 0);
        cypher_eq_lin_leeren(std::ptr::null_mut());
        let (mut l, mut r) = (vec![0.5f32; 64], vec![0.5f32; 64]);
        cypher_eq_lin_block(std::ptr::null_mut(), l.as_mut_ptr(), r.as_mut_ptr(), 64);
        assert!(l.iter().all(|&x| x == 0.5));
        let h = cypher_eq_lin_neu();
        assert!(!h.is_null());
        cypher_eq_lin_block(h, std::ptr::null_mut(), r.as_mut_ptr(), 64);
        cypher_eq_lin_block(h, l.as_mut_ptr(), r.as_mut_ptr(), 0);
        assert!(cypher_eq_lin_entwurf_neu(h, f64::NAN).is_null());
        assert!(cypher_eq_lin_entwurf_neu(h, -1.0).is_null());
        cypher_eq_lin_frei(h);
    }
}

#[test]
fn eine_entwurfsseite_je_stufe() {
    unsafe {
        let h = cypher_eq_lin_neu();
        let d = cypher_eq_lin_entwurf_neu(h, 48000.0);
        assert!(!d.is_null());
        assert!(cypher_eq_lin_entwurf_neu(h, 48000.0).is_null(), "second design side must be refused");
        cypher_eq_lin_entwurf_frei(d);
        let d2 = cypher_eq_lin_entwurf_neu(h, 48000.0);
        assert!(!d2.is_null(), "after freeing, a new one is possible");
        // the stage can go first: the design side keeps the pool alive
        cypher_eq_lin_frei(h);
        let b = [glocke(1000.0, 6.0)];
        assert_eq!(cypher_eq_lin_entwerfen(d2, b.as_ptr(), 1, 0, 0.0), 1);
        cypher_eq_lin_entwurf_frei(d2);
    }
}

#[test]
fn entwurf_kommt_im_block_an() {
    let fs = 48000.0;
    unsafe {
        let h = cypher_eq_lin_neu();
        let d = cypher_eq_lin_entwurf_neu(h, fs);
        assert_eq!(cypher_eq_lin_kern_bereit(h), 0);
        let b = [glocke(1000.0, 6.0), CypherEqBand { kanal: 2, ..glocke(3000.0, -6.0) }];
        // more than 8 bands and a null array are refused or clamped, not crashed on
        assert_eq!(cypher_eq_lin_entwerfen(d, std::ptr::null(), 2, 0, 0.0), 0);
        assert_eq!(cypher_eq_lin_entwerfen(d, b.as_ptr(), 2, 0, 0.0), 1);
        assert_eq!(cypher_eq_lin_kern_bereit(h), 1);
        let x = sinus(16384, 1000.0, fs, 0.25);
        let (mut l, mut r) = (x.clone(), x.clone());
        cypher_eq_lin_block(h, l.as_mut_ptr(), r.as_mut_ptr(), l.len());
        assert_eq!(cypher_eq_lin_kern_bereit(h), 0);
        let g = 20.0 * (rms(&l[8192..]) / rms(&x[8192..])).log10();
        assert!((g - 6.0).abs() < 0.3, "gain {g}");
        assert_eq!(l, r, "a side-only band leaves mono alone");
        // a start in silence: the first 256 samples are the block buffering (the kernel's pre-ringing follows)
        assert!(l[..256].iter().all(|&v| v == 0.0));
        cypher_eq_lin_leeren(h);
        cypher_eq_lin_entwurf_frei(d);
        cypher_eq_lin_frei(h);
    }
}

#[test]
fn nicht_endliche_baender_und_zu_viele_werden_abgefangen() {
    unsafe {
        let h = cypher_eq_lin_neu();
        let d = cypher_eq_lin_entwurf_neu(h, 44100.0);
        let mut b = vec![glocke(f64::NAN, 3.0); 3];
        b.extend(vec![glocke(500.0, 2.0); 20]);
        assert_eq!(cypher_eq_lin_entwerfen(d, b.as_ptr(), b.len() as u32, 1, f64::NAN), 1);
        let (mut l, mut r) = (sinus(8192, 500.0, 44100.0, 0.3), sinus(8192, 500.0, 44100.0, 0.3));
        cypher_eq_lin_block(h, l.as_mut_ptr(), r.as_mut_ptr(), 8192);
        assert!(l.iter().chain(r.iter()).all(|v| v.is_finite()));
        cypher_eq_lin_entwurf_frei(d);
        cypher_eq_lin_frei(h);
    }
}

#[test]
fn block_und_taking_allokieren_nicht() {
    unsafe {
        let vor = angefordert();
        let h = cypher_eq_lin_neu();
        assert!(angefordert() > vor, "positive control: neu allocates");
        let d = cypher_eq_lin_entwurf_neu(h, 48000.0);
        let (mut l, mut r) = (vec![0f32; 300], vec![0f32; 300]);
        let start = angefordert();
        for k in 0..300 {
            for i in 0..300 {
                l[i] = (((k * 300 + i) as f32) * 0.02).sin();
                r[i] = l[i] * 0.7;
            }
            cypher_eq_lin_block(h, l.as_mut_ptr(), r.as_mut_ptr(), 300);
            let _ = cypher_eq_lin_kern_bereit(h);
            if k % 30 == 0 {
                cypher_eq_lin_leeren(h);
            }
        }
        assert_eq!(angefordert() - start, 0);
        // a kernel is published from this thread (allocates) and taken in the block (must not)
        let b = [glocke(1000.0, 6.0)];
        cypher_eq_lin_entwerfen(d, b.as_ptr(), 1, 0, 0.0);
        let start = angefordert();
        for _ in 0..8 {
            cypher_eq_lin_block(h, l.as_mut_ptr(), r.as_mut_ptr(), 300);
        }
        assert_eq!(angefordert() - start, 0, "taking the kernel allocated");
        cypher_eq_lin_entwurf_frei(d);
        cypher_eq_lin_frei(h);
    }
}

#[test]
fn neu_beginnen_macht_aus_der_stufe_eine_reine_verzoegerung() {
    // A stage that has been handed to a new owner: the kernel of the old one (taken or still in the mailbox) must not colour
    // the new one, the state starts empty, and the call allocates nothing.
    let fs = 48000.0;
    unsafe {
        let h = cypher_eq_lin_neu();
        let d = cypher_eq_lin_entwurf_neu(h, fs);
        let b = [glocke(1000.0, 12.0)];
        assert_eq!(cypher_eq_lin_entwerfen(d, b.as_ptr(), 1, 0, 0.0), 1);
        let x = sinus(8192, 1000.0, fs, 0.25);
        let (mut l, mut r) = (x.clone(), x.clone());
        cypher_eq_lin_block(h, l.as_mut_ptr(), r.as_mut_ptr(), l.len());
        let g = 20.0 * (rms(&l[4096..]) / rms(&x[4096..])).log10();
        assert!((g - 12.0).abs() < 0.3, "positive control: the old owner's kernel is +12 dB, got {g}");
        // a second kernel waits in the mailbox when the stage changes hands
        let b2 = [glocke(1000.0, -12.0)];
        assert_eq!(cypher_eq_lin_entwerfen(d, b2.as_ptr(), 1, 0, 0.0), 1);
        assert_eq!(cypher_eq_lin_kern_bereit(h), 1);
        let vor = angefordert();
        cypher_eq_lin_neu_beginnen(h);
        assert_eq!(angefordert() - vor, 0, "neu_beginnen allocated");
        assert_eq!(cypher_eq_lin_kern_bereit(h), 0, "the waiting kernel of the old owner is dropped");
        let mut imp_l = vec![0f32; 4096];
        imp_l[10] = 1.0;
        let mut imp_r = imp_l.clone();
        cypher_eq_lin_block(h, imp_l.as_mut_ptr(), imp_r.as_mut_ptr(), 4096);
        assert!((imp_l[10 + 2048] - 1.0).abs() < 1e-6, "pure delay of 2048: {}", imp_l[10 + 2048]);
        let rest: f32 = imp_l.iter().enumerate().filter(|(i, _)| *i != 10 + 2048).map(|(_, v)| v.abs()).fold(0.0, f32::max);
        assert!(rest < 1e-6, "nothing but the delayed impulse, largest other sample {rest}");
        assert_eq!(imp_l, imp_r);
        // the new owner's own design takes effect afterwards
        assert_eq!(cypher_eq_lin_entwerfen(d, b.as_ptr(), 1, 0, 0.0), 1);
        let (mut l2, mut r2) = (x.clone(), x.clone());
        cypher_eq_lin_block(h, l2.as_mut_ptr(), r2.as_mut_ptr(), l2.len());
        let g2 = 20.0 * (rms(&l2[4096..]) / rms(&x[4096..])).log10();
        assert!((g2 - 12.0).abs() < 0.3, "the new design arrives after the reset, got {g2}");
        cypher_eq_lin_neu_beginnen(std::ptr::null_mut());
        cypher_eq_lin_entwurf_frei(d);
        cypher_eq_lin_frei(h);
    }
}
