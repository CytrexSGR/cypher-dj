//! Two wirings that used to keep an idle instrument computing: a `funktion` envelope whose `x` is held by the voice (gate times a
//! sustain knob), and a `chaos` source that someone hears, which now walks on alone while the rest of the graph is skipped
//! (`rest_chaos.rs`, `Programm::rest_block`). Every sleeper is compared sample by sample with a twin that never sleeps.
use baukasten_dsp::programm::Programm;
use baukasten_dsp::ruhe::{halte_samples, pruefe, SCHWELLE};
use baukasten_dsp::uebersetzen::uebersetze;

const SR: f32 = 48_000.0;
const BLOCK: usize = 256;

fn graph(nodes: &str, edges: &str) -> String {
    format!(r#"{{"format":"baukasten/2","name":"t","stimmen":3,"knoten":[{{"id":"n","art":"note"}},{{"id":"o","art":"ausgang"}},{nodes}],"kanten":[{edges}]}}"#)
}

struct Run {
    /// blocks the sleeper skipped
    skipped: usize,
    /// largest difference to the twin
    gap: f32,
    /// loudest sample after the first skip
    peak_after: f32,
}

/// Notes at 0 s and from `again` s on; `step`: the host calls `rest_block` for every skipped block
fn against_the_twin(json: &str, step: bool, knobs: &[(usize, f32)], again: f32) -> Run {
    let verdict = pruefe(json, SR);
    let hold = halte_samples(verdict.grenze, SR) as usize;
    let load = || -> Programm {
        let mut p = uebersetze(json, SR).unwrap();
        for &(nr, w) in knobs {
            p.setze_regler(nr, w);
        }
        p
    };
    let (mut awake, mut sleeper) = (load(), load());
    let mut run = Run { skipped: 0, gap: 0.0, peak_after: 0.0 };
    let (mut quiet, mut slept) = (0usize, 0u64);
    let s = |t: f32| (t * SR) as usize / BLOCK;
    let events = [(s(0.0), 45u8, 0.8f32), (s(0.5), 45, 0.0), (s(again), 57, 0.9), (s(again + 0.5), 57, 0.0),
        (s(again + 0.6), 50, 0.7), (s(again + 1.0), 50, 0.0)];
    for b in 0..s(again + 2.0) {
        let due: Vec<_> = events.iter().filter(|(t, _, _)| *t == b).collect();
        if !due.is_empty() && slept > 0 {
            sleeper.schlaf_vorbei(slept);
            slept = 0;
        }
        if !due.is_empty() {
            quiet = 0;
        }
        for &&(_, note, vel) in &due {
            for p in [&mut awake, &mut sleeper] {
                if vel > 0.0 { p.note_an(note, vel) } else { p.note_aus(note) }
            }
        }
        let asleep = verdict.tauglich && quiet >= hold;
        let mut peak = 0.0f32;
        for _ in 0..BLOCK {
            let a = awake.sample_stereo();
            let z = if asleep { (0.0, 0.0) } else { sleeper.sample_stereo() };
            run.gap = run.gap.max((a.0 - z.0).abs()).max((a.1 - z.1).abs());
            peak = peak.max(z.0.abs()).max(z.1.abs());
        }
        if asleep {
            (run.skipped, slept) = (run.skipped + 1, slept + BLOCK as u64);
            if step {
                sleeper.rest_block(BLOCK);
            }
            continue;
        }
        if run.skipped > 0 {
            run.peak_after = run.peak_after.max(peak);
        }
        let inner = sleeper.innere_spitze();
        if std::env::var_os("REST_TRACE").is_some() && b % 187 == 0 {
            println!("{:5.1} s  out {peak:.1e}  inner {inner:.1e}", (b * BLOCK) as f32 / SR);
        }
        let silent = peak < SCHWELLE && inner < SCHWELLE;
        quiet = if silent { quiet + BLOCK } else { 0 };
    }
    run
}

/// a constant tone times a `funktion` that the trigger starts and `x` holds
fn held(x_from: &str) -> String {
    graph(
        r#"{"id":"hold","art":"regler","nr":1,"min":0,"max":1,"vorgabe":0.4},{"id":"sus","art":"mul"},{"id":"env","art":"funktion","steigen":0.002,"fallen":0.3},
           {"id":"k","art":"konst","wert":0.5},{"id":"vca","art":"mul"}"#,
        &format!(r#"{{"von":"n.gate","nach":"sus.a"}},{{"von":"hold.aus","nach":"sus.b"}},{{"von":"{x_from}","nach":"env.x"}},{{"von":"n.trig","nach":"env.trig"}},
           {{"von":"k.aus","nach":"vca.a"}},{{"von":"env.aus","nach":"vca.b"}},{{"von":"vca.aus","nach":"o.x"}}"#),
    )
}

#[test]
fn an_envelope_held_by_the_gate_rests_with_it() {
    let g = held("sus.aus");
    let verdict = pruefe(&g, SR);
    assert!(verdict.tauglich, "{}", verdict.grund);
    let run = against_the_twin(&g, true, &[], 9.0);
    assert!(run.skipped > 500, "skipped only {}", run.skipped);
    assert!(run.peak_after > 0.1, "the note after the rest must sound");
    assert_eq!(run.gap, 0.0);
}

#[test]
fn an_envelope_that_follows_a_source_does_not_rest() {
    for x in ["hold.aus", "n.hz", "n.vel", "env.aus"] {
        let verdict = pruefe(&held(x), SR);
        // its own output is silent once it has fallen, a knob or the last pitch is not
        assert_eq!(verdict.tauglich, x == "env.aus", "{x}: {}", verdict.grund);
    }
}

/// chaos times an amount, times the voice: what is heard is the attractor itself, so a wrong step shows at once
fn heard_chaos(extra: &str, edges: &str) -> String {
    graph(
        &format!(r#"{{"id":"rate","art":"regler","nr":2,"min":0.01,"max":50,"log":1,"vorgabe":0.6}},{{"id":"amount","art":"regler","nr":1,"min":0,"max":1,"vorgabe":0.7}},
           {{"id":"c","art":"chaos","saat":3}},{{"id":"m","art":"mul"}},{{"id":"env","art":"adsr","a":0.001,"d":0.1,"s":0.5,"r":0.1}},{{"id":"vca","art":"mul"}}{extra}"#),
        &format!(r#"{{"von":"rate.aus","nach":"c.rate"}},{{"von":"c.aus","nach":"m.a"}},{{"von":"amount.aus","nach":"m.b"}},{{"von":"n.gate","nach":"env.gate"}},
           {{"von":"n.trig","nach":"env.trig"}},{{"von":"m.aus","nach":"vca.a"}},{{"von":"env.aus","nach":"vca.b"}},{{"von":"vca.aus","nach":"o.x"}}{edges}"#),
    )
}

#[test]
fn a_heard_chaos_source_walks_on_alone() {
    let g = heard_chaos("", "");
    let run = against_the_twin(&g, true, &[], 9.0);
    assert!(run.skipped > 500, "skipped only {}", run.skipped);
    assert!(run.peak_after > 0.05, "the note after the rest must sound: {}", run.peak_after);
    assert_eq!(run.gap, 0.0, "the attractor is not where the twin has it");
    // the check above notices a host that does not let it walk
    assert!(against_the_twin(&g, false, &[], 9.0).gap > 0.01);
}

#[test]
fn an_unheard_chaos_source_stands_still_in_both() {
    let run = against_the_twin(&heard_chaos("", ""), true, &[(1, 0.0)], 9.0);
    assert!(run.skipped > 500);
    assert_eq!(run.gap, 0.0);
}

/// A pitch, a glide, a clock, a rate that moves: the whole curve of the slept stretch would be needed, the device stays awake
#[test]
fn a_chaos_source_nobody_can_follow_keeps_the_device_awake() {
    let osc = r#",{"id":"s","art":"saege"},{"id":"v2","art":"mul"}"#;
    let osc_out = r#"{"von":"s.aus","nach":"v2.a"},{"von":"env.aus","nach":"v2.b"},{"von":"v2.aus","nach":"o.l"}"#;
    for (what, extra, edges) in [
        ("pitch", format!(r#"{osc},{{"id":"t","art":"transponiere"}}"#),
            format!(r#",{{"von":"n.hz","nach":"t.hz"}},{{"von":"m.aus","nach":"t.st"}},{{"von":"t.aus","nach":"s.hz"}},{osc_out}"#)),
        ("glide", format!(r#"{osc},{{"id":"gl","art":"glatt","zeit":0.5}},{{"id":"f","art":"svf"}}"#),
            format!(r#",{{"von":"n.hz","nach":"s.hz"}},{{"von":"m.aus","nach":"gl.x"}},{{"von":"gl.aus","nach":"f.reso"}},{{"von":"s.aus","nach":"f.x"}},
                {{"von":"f.tp","nach":"v2.a"}},{{"von":"env.aus","nach":"v2.b"}},{{"von":"v2.aus","nach":"o.l"}}"#)),
        ("rate", r#",{"id":"c2","art":"chaos","saat":9},{"id":"m2","art":"mul"},{"id":"v2","art":"mul"}"#.to_string(),
            r#",{"von":"m.aus","nach":"c2.rate"},{"von":"c2.aus","nach":"m2.a"},{"von":"amount.aus","nach":"m2.b"},{"von":"m2.aus","nach":"v2.a"},
                {"von":"env.aus","nach":"v2.b"},{"von":"v2.aus","nach":"o.l"}"#.to_string()),
    ] {
        let g = heard_chaos(&extra, &edges);
        let run = against_the_twin(&g, true, &[], 9.0);
        assert_eq!((run.skipped, run.gap), (0, 0.0), "{what}");
    }
}

/// The two instruments this was written for: idle tracks that computed through every pause
#[test]
fn stab_and_greif2_rest_in_a_pause() {
    for name in ["stab", "synth-greif2"] {
        let g = std::fs::read_to_string(format!("{}/demos/{name}.json", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let verdict = pruefe(&g, SR);
        assert!(verdict.tauglich, "{name}: {}", verdict.grund);
        let run = against_the_twin(&g, true, &[], 14.0);
        println!("{name}: skipped {} blocks, largest difference {:e}, peak after {:.3}", run.skipped, run.gap, run.peak_after);
        assert!(run.skipped > 0, "{name} never rested");
        assert!(run.peak_after > 0.01, "{name}");
    }
}
