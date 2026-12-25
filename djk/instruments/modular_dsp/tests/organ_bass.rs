//! Hydra / Organ Bass is played one low note at a time, where the eight-note chord bound of the loudness rule says nothing: on the
//! notes a bass line uses it stays within 6 dB of the organ bass of the Stab, so that changing the sound is no jump in level.
use baukasten_dsp::lautheit::{lufs_fenster, presets, proben_wurzel, roster, SR};
use baukasten_dsp::uebersetze_mit_wurzel;

/// Loudness of an off-beat line on one note: eight hits, a beat apart at 150 BPM, each held for 0.4 beats.
fn line(graph: &str, preset: &str, note: u8) -> f64 {
    let entry = roster().into_iter().find(|e| e.id == graph).unwrap();
    let preset = presets(graph).into_iter().find(|p| p.name == preset).unwrap();
    let mut p = uebersetze_mit_wurzel(&std::fs::read_to_string(&entry.pfad).unwrap(), SR, Some(&proben_wurzel())).unwrap();
    for (nr, value) in &preset.regler { p.setze_regler(*nr, *value); }
    p.setze_takt(0.0, 150.0 / 60.0 / SR as f64);
    let beat = 60.0 / 150.0 * SR as f64;
    let (mut l, mut r) = (vec![], vec![]);
    for i in 0..(8.0 * beat) as usize {
        let k = (i as f64 / beat).floor();
        if i == ((k + 0.5) * beat) as usize { p.note_an(note, 100.0 / 127.0); }
        if i == ((k + 0.9) * beat) as usize { p.note_aus(note); }
        let (a, b) = p.sample_stereo();
        l.push(a);
        r.push(b);
    }
    lufs_fenster(&l, &r, 0, l.len())
}

#[test]
fn hydra_organ_bass_is_no_level_jump_from_the_stab_organ_bass() {
    for note in [31u8, 36, 43, 48] {
        let (hydra, stab) = (line("synth-hydra", "synth-hydra-organ-bass", note), line("stab", "stab-organ-bass", note));
        assert!(stab - hydra <= 6.0, "note {note}: Hydra / Organ Bass {hydra:.1} LUFS, Stab / Organ Bass {stab:.1} LUFS");
    }
}
