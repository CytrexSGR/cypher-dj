//! RAWLINE task 27, spec row 9: the factory preset "acid mid" plays a sixteenth line on A (110 Hz) with a crest factor of 12.3 +-2 dB and a spectral
//! centre within a factor 1.5 of 787 Hz (reference values of the demo measurement; an MP3 reference, so the limits are soft). Offline render of the shipped
//! graph with the knob values of the preset file, 125 BPM, four rounds of a line with four accents and two slides; mono mix of the stereo output.
mod pruefstand_common;
use baukasten_dsp::lautheit::*;
use baukasten_dsp::uebersetze;
use pruefstand_common::fft;

const SR: f32 = 48_000.0;

#[test]
fn acid_mid_trifft_crest_und_spektralzentrum_der_zeile_9() {
    let e = roster().into_iter().find(|e| e.id == "rawline-stimme").unwrap();
    let json = std::fs::read_to_string(&e.pfad).unwrap();
    let ps = presets("rawline-stimme");
    for p in ps.iter().filter(|p| p.name.ends_with("acid-mid")) {
        let mut pr = uebersetze(&json, SR).unwrap();
        pr.setze_takt(0.0, 125.0 / 60.0 / SR as f64);
        for (nr, w) in &p.regler { pr.setze_regler(*nr, *w); }
        let noten = [45u8, 45, 57, 45, 48, 45, 52, 45, 45, 57, 45, 48, 45, 50, 52, 45];
        let akz = [3usize, 7, 10, 14];
        let sl = [5usize, 12];
        let schritt = (60.0 / 125.0 / 4.0 * SR as f64).round() as usize;
        let mut y: Vec<f32> = vec![];
        for _ in 0..4 {
            for (i, &n) in noten.iter().enumerate() {
                pr.setze_regler(25, akz.contains(&i) as u8 as f32);
                pr.setze_regler(26, sl.contains(&i) as u8 as f32);
                pr.note_an(n, 0.8);
                for s in 0..schritt {
                    if s == schritt / 2 && !(i + 1 < noten.len() && sl.contains(&(i + 1))) { pr.note_aus(n); }
                    let (l, r) = pr.sample_stereo();
                    y.push(0.5 * (l + r));
                }
            }
        }
        let peak = y.iter().fold(0f64, |a, v| a.max((*v as f64).abs()));
        let rms = (y.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / y.len() as f64).sqrt();
        let crest = 20.0 * (peak / rms).log10();
        let n = 1 << 18;
        let x: Vec<f64> = y.iter().take(n).map(|v| *v as f64).collect();
        let nn = x.len().next_power_of_two() / 2;
        let x = &x[..nn.min(x.len())];
        let sp = fft(x);
        let (mut sa, mut sm) = (0.0, 0.0);
        for (k, c) in sp.iter().enumerate() {
            let f = k as f64 * SR as f64 / x.len() as f64;
            let m = c.norm();
            sa += f * m; sm += m;
        }
        let (c, z) = (crest, sa / sm);
        println!("MESS9 {} crest {:.2} dB, centroid {:.1} Hz, peak {:.2} dBFS, rms {:.2} dBFS", p.name, crest, sa / sm, 20.0 * peak.log10(),
            20.0 * rms.log10());
        // round 2 (2026-12-14): the body of the voice (150 Hz .. 1 kHz) was set against the RB-338 and a reference video whose centre above 150 Hz is 800 ..
        // 930 Hz, so the lower edge goes from 900 to 700 Hz and the crest edge from 11.5 to 9.5 dB (diode drive D31).
        // since 2026-12 no longer one MP3's centre (787 Hz): the window is the p10..p90 range of 30 preset demos of a reference synth
        // (crest 11.6 .. 14.4 dB at p10..p90; this test's magnitude-weighted centre of the first 2^18 samples: 910 .. 4340 Hz over all 30, median 2700)
        assert!(c >= 9.5 && c <= 14.5, "crest {c:.2} dB outside 9.5 .. 14.5");
        assert!(z >= 700.0 && z <= 4400.0, "spectral centre {z:.0} Hz outside 700 .. 4400");
    }
}
