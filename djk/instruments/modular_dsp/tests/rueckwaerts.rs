//! `rueckwaerts` block (src/rueckwaerts.rs): geometry of the reversed segment, the window pair, click freedom when `zeit` moves,
//! the feedback bound and the bit-exact dry pass at `mix 0`. Spec: docs/superpowers/specs/2026-12-04-baukasten-nodes.md.
use baukasten_dsp::rueckwaerts::{fenster, RueckBlock, RueckParam, FB_MAX};

const SR: f32 = 48_000.0;

fn param(zeit: f32, fb: f32, mix: f32) -> RueckParam {
    RueckParam { zeit, fb, mix }
}

/// mono stream through the block (same signal left and right); returns the left output
fn lauf(b: &mut RueckBlock, x: &[f32], p: &RueckParam) -> Vec<f32> {
    x.iter().map(|&v| b.prozess(v, v, p).0).collect()
}

#[test]
fn rampe_kommt_fallend_ein_segment_spaeter() {
    // 20 ms = 960 samples; the block rounds the segment to an even number of samples, 960 is already even
    let l = 960usize;
    let mut b = RueckBlock::neu(SR, 4000.0);
    let x: Vec<f32> = (0..3 * l).map(|i| if i < l { i as f32 / l as f32 } else { 0.0 }).collect();
    let y = lauf(&mut b, &x, &param(20.0, 0.0, 1.0));
    // the second head starts half a segment in; until then nothing has been played
    assert!(y[..l / 2].iter().all(|v| *v == 0.0), "nothing comes out before the first segment is half through");
    // the second segment of the first head plays the ramp backward under its window; the second head only reads silence there
    for t in 0..l {
        let erwartet = fenster(t, l) * (l - 1 - t) as f32 / l as f32;
        assert!((y[l + t] - erwartet).abs() < 1e-5, "t {t}: {} against {erwartet}", y[l + t]);
    }
    // falling: weighted by its window the reversed ramp is a falling ramp, so the late part is smaller than the early part
    assert!(y[l + 100] > y[l + l - 100], "the ramp must come out falling");
}

#[test]
fn fensterpaar_summiert_zu_eins() {
    for l in [960usize, 1920, 48_000, 192_000] {
        let m = (0..l).map(|t| (fenster(t, l) + fenster((t + l / 2) % l, l) - 1.0).abs()).fold(0.0f32, f32::max);
        println!("MESS window sum l {l}: max deviation {m:e}");
        assert!(m < 1e-6, "l {l}: windows sum to 1 within 1e-6, off by {m}");
    }
    assert_eq!(fenster(0, 960), 0.0, "a segment starts silent");
}

#[test]
fn zeit_mitten_im_segment_klickt_nicht() {
    let x: Vec<f32> = (0..96_000).map(|i| 0.5 * (i as f32 * 2.0 * std::f32::consts::PI * 1000.0 / SR).sin()).collect();
    let eigen = x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
    let mut b = RueckBlock::neu(SR, 4000.0);
    let mut y = Vec::new();
    for (i, v) in x.iter().enumerate() {
        // the knob jumps in the middle of a running segment, twice
        let z = if i < 30_000 { 100.0 } else if i < 60_000 { 700.0 } else { 40.0 };
        y.push(b.prozess(*v, *v, &param(z, 0.0, 1.0)).0);
    }
    let schritt = y.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
    println!("MESS click: output step {schritt:.5}, input step {eigen:.5}");
    assert!(schritt <= eigen, "a zeit move made a step of {schritt} above the input's own {eigen}");
}

#[test]
fn rueckkopplung_bleibt_beschraenkt() {
    let mut s: u32 = 7;
    let rausch: Vec<f32> = (0..SR as usize * 30)
        .map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; 2.0 * (s as f32 / u32::MAX as f32) - 1.0 })
        .collect();
    let sinus: Vec<f32> = (0..SR as usize * 30).map(|i| (i as f32 * 0.07).sin()).collect();
    for (name, x) in [("noise", rausch), ("sine", sinus)] {
        for zeit in [20.0, 250.0, 1530.0] {
            let mut b = RueckBlock::neu(SR, 4000.0);
            let y = lauf(&mut b, &x, &param(zeit, 0.95, 1.0));
            let m = y.iter().fold(0.0f32, |m, v| m.max(v.abs()));
            println!("MESS fb 0.95 {name} zeit {zeit}: peak {m:.3}");
            // the feedback loop is bounded by the line clamp (4.0, as Leitung): a convex mix of clamped samples can reach it but not pass it
            assert!(m <= 4.0 && y.iter().all(|v| v.is_finite()), "{name} zeit {zeit}: peak {m}");
        }
    }
    // a gain above the limit is clamped to FB_MAX
    let x: Vec<f32> = (0..SR as usize * 5).map(|i| (i as f32 * 0.07).sin()).collect();
    let (mut a, mut c) = (RueckBlock::neu(SR, 4000.0), RueckBlock::neu(SR, 4000.0));
    assert_eq!(lauf(&mut a, &x, &param(100.0, 5.0, 1.0)), lauf(&mut c, &x, &param(100.0, FB_MAX, 1.0)), "fb is clamped to FB_MAX");
    // DC at full scale never leaves the line clamp
    let dc = vec![1.0f32; SR as usize * 10];
    let y = lauf(&mut RueckBlock::neu(SR, 4000.0), &dc, &param(100.0, 0.95, 1.0));
    assert!(y.iter().all(|v| v.abs() <= 4.0 && v.is_finite()));
}

#[test]
fn mix_null_reicht_bitgleich_durch() {
    let x: Vec<f32> = (0..50_000).map(|i| ((i * 7919) % 2001) as f32 / 1000.0 - 1.0).collect();
    let mut b = RueckBlock::neu(SR, 4000.0);
    let y: Vec<(f32, f32)> = x.iter().map(|&v| b.prozess(v, -0.5 * v, &param(300.0, 0.6, 0.0))).collect();
    assert!(y.iter().zip(&x).all(|((l, r), v)| l.to_bits() == v.to_bits() && r.to_bits() == (-0.5 * v).to_bits()), "mix 0 passes the input");
}

#[test]
fn unsinnige_werte_stuerzen_nicht() {
    let x: Vec<f32> = (0..20_000).map(|i| (i as f32 * 0.03).sin()).collect();
    for p in [param(f32::NAN, f32::NAN, f32::NAN), param(-5.0, -1.0, -1.0), param(1e9, 9.0, 9.0), param(f32::INFINITY, 0.5, 0.5)] {
        let mut b = RueckBlock::neu(SR, 100.0);
        assert!(lauf(&mut b, &x, &p).iter().all(|v| v.is_finite()), "{p:?}");
    }
    // non-finite input never reaches the buffer: the output after it is finite again
    let mut b = RueckBlock::neu(SR, 100.0);
    b.prozess(f32::NAN, f32::INFINITY, &param(50.0, 0.9, 1.0));
    assert!(lauf(&mut b, &x, &param(50.0, 0.9, 1.0)).iter().all(|v| v.is_finite()));
    // max above the clamp is cut to 8000 ms (memory bounded)
    assert!(RueckBlock::neu(SR, 1e9).speicher_samples() <= (2 * 8 * SR as usize + 4).next_power_of_two());
}

#[test]
fn zuruecksetzen_wie_frisch() {
    let x: Vec<f32> = (0..30_000).map(|i| (i as f32 * 0.05).sin()).collect();
    let p = param(120.0, 0.7, 0.6);
    let mut b = RueckBlock::neu(SR, 4000.0);
    let erst: Vec<u32> = lauf(&mut b, &x, &p).iter().map(|v| v.to_bits()).collect();
    b.zuruecksetzen();
    let nach: Vec<u32> = lauf(&mut b, &x, &p).iter().map(|v| v.to_bits()).collect();
    assert_eq!(erst, nach);
}
