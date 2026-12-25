//! Jede Art aus ARTEN hat hier einen Minimalgraphen (Slice 4a, D8). Für jede gilt: laufen lassen, `zuruecksetzen`, dieselbe
//! Eingabe noch einmal = bitgleich mit einem frisch geladenen Programm. Eine neue Art ohne Eintrag macht
//! `jede_art_hat_einen_minimalgraphen` rot; ein vergessener Reset-Arm macht `zuruecksetzen_gleich_frisch` rot.
use baukasten_dsp::{uebersetze_mit_wurzel, Programm, ARTEN};
use std::path::PathBuf;
use std::sync::OnceLock;

const SR: f32 = 48_000.0;

/// Sample root with the generated probe `probe.f32` (S10, C11): the sampler graph needs a file, the other graphs ignore it.
fn wurzel() -> &'static PathBuf {
    static W: OnceLock<PathBuf> = OnceLock::new();
    W.get_or_init(|| {
        let w = std::env::temp_dir().join(format!("bk-s10-arten-{}", std::process::id()));
        std::fs::create_dir_all(&w).unwrap();
        std::fs::write(w.join("probe.f32"), baukasten_dsp::proben::bytes(&baukasten_dsp::proben::orchester_schlag(48_000.0))).unwrap();
        // S21: 700 frames of a decaying sine pair (head plus two tail partitions) for the `faltung` minimal graph
        let ir: Vec<f32> = (0..700).flat_map(|i| {
            let e = (-(i as f64) / 150.0).exp();
            [(e * (i as f64 * 0.31).sin()) as f32, (e * (i as f64 * 0.23).sin()) as f32]
        }).collect();
        std::fs::write(w.join("phx-kurz.phx"), include_bytes!("daten/phoenix/phx-kurz.phx")).unwrap();
        std::fs::write(w.join("ir.f32"), baukasten_dsp::proben::bytes(&ir)).unwrap();
        w
    })
}

fn uebersetze(g: &str, sr: f32) -> Result<Programm, baukasten_dsp::Fehler> { uebersetze_mit_wurzel(g, sr, Some(wurzel())) }

/// Knoten und Kanten um den Prüfling `p`. Jeder Graph hat Note, Sägezahn (Quelle mit Zustand) und Ausgang.
fn um(knoten: &str, kanten: &str) -> String {
    format!(
        r#"{{"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{{"id":"n","art":"note"}},{{"id":"s","art":"saege"}},{{"id":"o","art":"ausgang"}}{knoten}],"kanten":[{{"von":"n.hz","nach":"s.hz"}}{kanten}]}}"#
    )
}

/// (Art, Graph). Der Prüfling heißt `p` und liegt zwischen Sägezahn und Ausgang, soweit er Ein- und Ausgänge hat.
fn minimalgraph(art: &str) -> Option<String> {
    let durch = |def: &str, ein: &str, aus: &str| {
        um(&format!(r#",{{"id":"p",{def}}}"#), &format!(r#",{{"von":"s.aus","nach":"p.{ein}"}},{{"von":"p.{aus}","nach":"o.x"}}"#))
    };
    Some(match art {
        // type 38: negative feedback (the loop-delay-halving path) with the saw on x and the note on hz; a forgotten reset of
        // the delay line, the damping state, the delay smoother or the control counter shows as a different second run
        "kamm" => um(r#",{"id":"p","art":"kamm","fb":-0.8,"daempf":0.4}"#, r#",{"von":"s.aus","nach":"p.x"},{"von":"n.hz","nach":"p.hz"},{"von":"p.aus","nach":"o.x"}"#),
        // type 39: vowel between e and i, shifted; a forgotten reset of the five filters or the smoothed targets shows
        "formant" => durch(r#""art":"formant","vokal":1.5,"versatz":3,"q":0.7"#, "x", "aus"),
        "note" | "saege" | "ausgang" => um("", r#",{"von":"s.aus","nach":"o.x"}"#),
        "konst" => um(r#",{"id":"p","art":"konst","wert":0.25}"#, r#",{"von":"p.aus","nach":"o.x"},{"von":"s.aus","nach":"o.l"}"#),
        "regler" => um(r#",{"id":"p","art":"regler","nr":1,"min":0.5,"max":1},{"id":"m","art":"mul"}"#,
                       r#",{"von":"s.aus","nach":"m.a"},{"von":"p.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}"#),
        "puls" => durch(r#""art":"puls""#, "hz", "aus").replace(r#"{"von":"s.aus","nach":"p.hz"}"#, r#"{"von":"n.hz","nach":"p.hz"}"#),
        "dreieck" => durch(r#""art":"dreieck""#, "hz", "aus").replace(r#"{"von":"s.aus","nach":"p.hz"}"#, r#"{"von":"n.hz","nach":"p.hz"}"#),
        "sinus" => durch(r#""art":"sinus""#, "hz", "aus").replace(r#"{"von":"s.aus","nach":"p.hz"}"#, r#"{"von":"n.hz","nach":"p.hz"}"#),
        "rauschen" => um(r#",{"id":"p","art":"rauschen"}"#, r#",{"von":"p.aus","nach":"o.x"}"#),
        "lfo" => um(r#",{"id":"p","art":"lfo","rate":3,"form":4},{"id":"m","art":"mul"}"#,
                    r#",{"von":"s.aus","nach":"m.a"},{"von":"p.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}"#),
        "transponiere" => um(r#",{"id":"p","art":"transponiere","st":7},{"id":"q","art":"saege"}"#,
                             r#",{"von":"n.hz","nach":"p.hz"},{"von":"p.aus","nach":"q.hz"},{"von":"q.aus","nach":"o.x"}"#),
        "ladder" => durch(r#""art":"ladder","cutoff":800,"reso":0.5"#, "x", "aus"),
        "svf" => durch(r#""art":"svf","cutoff":800,"reso":0.5,"pole":4"#, "x", "tp"),
        "saett" => durch(r#""art":"saett","antrieb":12"#, "x", "aus"),
        "glatt" => durch(r#""art":"glatt","zeit":0.05"#, "x", "aus"),
        "adsr" => um(r#",{"id":"p","art":"adsr","a":0.05,"d":0.1,"s":0.5,"r":0.2},{"id":"m","art":"mul"}"#,
                     r#",{"von":"n.gate","nach":"p.gate"},{"von":"n.trig","nach":"p.trig"},{"von":"s.aus","nach":"m.a"},{"von":"p.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}"#),
        "mul" => durch(r#""art":"mul","b":0.5"#, "a", "aus"),
        "add" => durch(r#""art":"add","b":0.1"#, "a", "aus"),
        "chorus" => um(r#",{"id":"p","art":"chorus","modus":2}"#, r#",{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        "hall" => um(r#",{"id":"e","art":"adsr","a":0.01,"d":0.1,"s":1,"r":0.05},{"id":"v","art":"mul"},{"id":"p","art":"hall","mix":0.5,"rahmen":0}"#,
                     r#",{"von":"n.gate","nach":"e.gate"},{"von":"n.trig","nach":"e.trig"},{"von":"s.aus","nach":"v.a"},{"von":"e.aus","nach":"v.b"},{"von":"v.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        "delay" => um(r#",{"id":"p","art":"delay","zeit":30,"fb":0.5,"mix":0.7,"pingpong":1}"#, r#",{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        "limiter" => um(r#",{"id":"p","art":"limiter","decke":-12,"vorlauf":1}"#, r#",{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        "gate" => um(r#",{"id":"p","art":"gate","schwelle":-20,"release":20}"#, r#",{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        "komp" => um(r#",{"id":"p","art":"komp","schwelle":-30,"ratio":6,"schp":100}"#, r#",{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        "leitung" => um(r#",{"id":"p","art":"leitung","zeit":3},{"id":"a","art":"add"},{"id":"m","art":"mul","b":0.7}"#,
                        r#",{"von":"s.aus","nach":"a.a"},{"von":"a.aus","nach":"p.x"},{"von":"p.aus","nach":"m.a"},{"von":"m.aus","nach":"a.b"},{"von":"a.aus","nach":"o.x"}"#),
        // rate 12345: the run is 24000 samples, so the hold phase ends at 0.5 (with 12000 or 13000 it ends aligned and a missing reset goes unseen)
        "krume" => durch(r#""art":"krume","bits":6,"rate":12345"#, "x", "aus"),
        "phaser" => um(r#",{"id":"p","art":"phaser","rate":2,"fb":0.6,"stufen":4}"#, r#",{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        // S11: an internal saw feeds carrier and modulator, so the output is not silent (the eingang is silent in this harness)
        "vocoder" => um(r#",{"id":"p","art":"vocoder","zisch":0.5,"attack":2,"release":50}"#,
                        r#",{"von":"s.aus","nach":"p.x"},{"von":"s.aus","nach":"p.l"},{"von":"s.aus","nach":"p.r"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        "roehre" => durch(r#""art":"roehre","antrieb":18,"stufen":2"#, "x", "aus"),
        // S10: the sampler plays the generated probe as a one-shot; at the low notes it is still running when the run ends, so a missing reset shows
        "sampler" => um(r#",{"id":"p","art":"sampler","datei":"probe.f32"}"#,
                        r#",{"von":"n.hz","nach":"p.hz"},{"von":"n.trig","nach":"p.trig"},{"von":"n.gate","nach":"p.gate"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        // the TAKT voice: the probe sample played from the note. An unwired knob reads 0 (cutoff 0 would be silent), so repitch, level,
        // amp envelope, volume (and its lock factor), cutoff, width, bits and sample rate are held; a forgotten reset of the
        // envelopes, samplers, filters or Eq shows as a different second run
        // appended after takt: the saw is not used, the fixture partial file plays from the note with moving position and speed; a forgotten reset
        // of the playheads, phases, ramps or noise generators shows as a different second run (noise is on)
        "phoenix" => um(r#",{"id":"p","art":"phoenix","dateien":["phx-kurz.phx"],"pos":0.2,"tempo":0.6,"rauschen":1,"kipp":0.3,"ausklang":5000}"#,
                        concat!(r#",{"von":"n.hz","nach":"p.hz"},{"von":"n.trig","nach":"p.trig"},{"von":"n.gate","nach":"p.gate"},"#,
                                r#"{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#)),
        "takt" => um(
            &concat!(
                r#",{"id":"p","art":"takt","datei":"probe.f32"}"#,
                r#",{"id":"k_repitch","art":"konst","wert":1}"#,
                r#",{"id":"k_src_lvl","art":"konst","wert":1}"#,
                r#",{"id":"k_a_a","art":"konst","wert":0.001}"#,
                r#",{"id":"k_a_d","art":"konst","wert":1}"#,
                r#",{"id":"k_a_s","art":"konst","wert":1}"#,
                r#",{"id":"k_a_r","art":"konst","wert":0.3}"#,
                r#",{"id":"k_vol","art":"konst","wert":1}"#,
                r#",{"id":"k_cut","art":"konst","wert":20000}"#,
                r#",{"id":"k_br","art":"konst","wert":16}"#,
                r#",{"id":"k_srr","art":"konst","wert":48000}"#,
                r#",{"id":"k_width","art":"konst","wert":20000}"#,
                r#",{"id":"k_vol_lock","art":"konst","wert":1}"#
            ),
            &concat!(
                r#",{"von":"n.hz","nach":"p.hz"},{"von":"n.trig","nach":"p.trig"},{"von":"n.gate","nach":"p.gate"},{"von":"n.vel","nach":"p.vel"}"#,
                r#",{"von":"k_repitch.aus","nach":"p.repitch"}"#,
                r#",{"von":"k_src_lvl.aus","nach":"p.src_lvl"}"#,
                r#",{"von":"k_a_a.aus","nach":"p.a_a"}"#,
                r#",{"von":"k_a_d.aus","nach":"p.a_d"}"#,
                r#",{"von":"k_a_s.aus","nach":"p.a_s"}"#,
                r#",{"von":"k_a_r.aus","nach":"p.a_r"}"#,
                r#",{"von":"k_vol.aus","nach":"p.vol"}"#,
                r#",{"von":"k_cut.aus","nach":"p.cut"}"#,
                r#",{"von":"k_br.aus","nach":"p.br"}"#,
                r#",{"von":"k_srr.aus","nach":"p.srr"}"#,
                r#",{"von":"k_width.aus","nach":"p.width"}"#,
                r#",{"von":"k_vol_lock.aus","nach":"p.vol_lock"}"#,
                r#",{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#
            ),
        ),
        // S21: the saw is convolved with a 700 frame IR; mix 0.7 keeps the dry share audible next to the tail
        "faltung" => um(r#",{"id":"p","art":"faltung","datei":"ir.f32","mix":0.7}"#, r#",{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        // type 32: three detuned copies on the morph table, start phases from a trig; a forgotten reset of the random
        // generator or of the phases shows as a different second run
        "wavetable" => um(r#",{"id":"p","art":"wavetable","tabelle":4,"pos":0.4,"kopien":3,"verstimmung":12,"breite":0.8,"pm":0.07,"warp":3,"tiefe":0.6,"stapel":2,"reserve":1}"#,
                          r#",{"von":"n.hz","nach":"p.hz"},{"von":"n.trig","nach":"p.trig"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        // type 34: a membrane struck by a noise burst (random generator state) with the saw on the audio input; a forgotten
        // reset of the mode states, the burst or the trig edge shows as a different second run
        "resonator" => um(r#",{"id":"p","art":"resonator","satz":5,"anregung":1,"material":0.7}"#,
                          r#",{"von":"n.hz","nach":"p.hz"},{"von":"n.trig","nach":"p.trig"},{"von":"s.aus","nach":"p.x"},{"von":"p.aus","nach":"o.x"}"#),
        // type 33: two hits in one sample (group choke idle), decay 0.4 s so both still ring at the release; a forgotten
        // reset of phases, noise generator, filters or envelope shows as a different second run
        "metall" => um(r#",{"id":"p","art":"metall","decay":0.4,"rauschen":0.4}"#,
                       r#",{"von":"n.trig","nach":"p.trig"},{"von":"n.vel","nach":"p.vel"},{"von":"p.aus","nach":"o.l"},{"von":"p.huelle","nach":"o.r"}"#),
        // type 35: a 2>1 pair plus a fed-back 4>3 pair with decaying modulators, free-running phases (sync 0); a forgotten
        // reset of phases, feedback memory, envelopes or the guard's cache shows as a different second run
        "fm" => um(r#",{"id":"p","art":"fm","algo":3,"sync":0,"rueck":0.6,"o2_pegel":0.2,"o2_d":0.2,"o2_s":0,"o3_pegel":0.7,"o3_verh":2,"o4_pegel":0.1,"o4_verh":3}"#,
                   r#",{"von":"n.hz","nach":"p.hz"},{"von":"n.gate","nach":"p.gate"},{"von":"n.trig","nach":"p.trig"},{"von":"p.aus","nach":"o.x"}"#),
        // type 36: the recording source on the saw, jittered grains; a forgotten reset of the ring buffer, the write head,
        // the start clock or the grain pool shows as a different second run (tests/granular.rs covers the other sources)
        "granular" => um(r#",{"id":"p","art":"granular","quelle":1,"puffer":0.2,"groesse":30,"dichte":120,"pos":0.5,"pos_zufall":1,"ton_zufall":100,"breite":1,"streuung":1}"#,
                         r#",{"von":"s.aus","nach":"p.x"},{"von":"n.hz","nach":"p.hz"},{"von":"n.trig","nach":"p.trig"},{"von":"n.gate","nach":"p.gate"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        // fdn (appended after takt): the saw through the reverb with the decay moved by an LFO and the line modulation on; a forgotten reset
        // of a line, the pre-delay, a diffusor, the filter states, the sine phases or the smoothers shows as a different second run
        "fdn" => um(concat!(r#",{"id":"p","art":"fdn","mix":0.6,"decay":2,"mod":0.8,"pre":30,"hoch":4000,"tief":1.5}"#,
                        r#",{"id":"l","art":"lfo","rate":3},{"id":"k","art":"mul","b":1.5},{"id":"c","art":"add","b":2}"#),
                    concat!(r#",{"von":"s.aus","nach":"p.x"},{"von":"l.aus","nach":"k.a"},{"von":"k.aus","nach":"c.a"},{"von":"c.aus","nach":"p.decay"}"#,
                            r#",{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#)),
        // pan (appended after takt): the saw through pan and width, both moved by LFOs, left and right to the output; stateless, so a second run
        // differs only if the node grew state (then it needs a reset arm)
        "pan" => um(concat!(r#",{"id":"p","art":"pan"},{"id":"l","art":"lfo","rate":3},{"id":"k","art":"mul","b":0.8},{"id":"w","art":"add","b":1}"#),
                    concat!(r#",{"von":"s.aus","nach":"p.x"},{"von":"l.aus","nach":"k.a"},{"von":"k.aus","nach":"p.pan"},{"von":"k.aus","nach":"w.a"},"#,
                            r#"{"von":"w.aus","nach":"p.breite"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#)),
        // rueckwaerts (appended after takt): the saw through the reverse delay with a short segment and feedback, `zeit` and `mix` moved by LFOs;
        // forgotten state (buffer, heads, feedback memory) shows as a different second run
        "rueckwaerts" => um(concat!(r#",{"id":"p","art":"rueckwaerts","zeit":40,"fb":0.6},{"id":"l","art":"lfo","rate":3},{"id":"k","art":"mul","b":0.4}"#,
                                    r#",{"id":"c","art":"add","b":0.5}"#),
                            concat!(r#",{"von":"s.aus","nach":"p.x"},{"von":"l.aus","nach":"k.a"},{"von":"k.aus","nach":"c.a"},{"von":"c.aus","nach":"p.mix"}"#,
                                    r#",{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#)),
        "eingang" => um(r#",{"id":"p","art":"eingang"}"#, r#",{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"},{"von":"s.aus","nach":"o.x"}"#),
        // type 37: noise burst (random generator), guitar body, and the saw on x through the comb; a forgotten reset of the
        // delay lines, the comb, the filters or the generator shows as a different second run
        "saite" => um(r#",{"id":"p","art":"saite","anreger":0,"koerper":1,"ausklang":3}"#,
                      r#",{"von":"n.hz","nach":"p.hz"},{"von":"n.trig","nach":"p.trig"},{"von":"s.aus","nach":"p.x"},{"von":"p.aus","nach":"o.x"}"#),
        // modulators (sh, mseg, folger): each modulates the amplitude of the saw, so the run is audible and a forgotten reset
        // of the held value / slew ramp / stage state / follower level shows as a different second run
        "sh" => um(r#",{"id":"p","art":"sh","rate":30,"glatt":3},{"id":"m","art":"mul"}"#,
                   r#",{"von":"s.aus","nach":"m.a"},{"von":"p.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}"#),
        "mseg" => um(r#",{"id":"p","art":"mseg","stufen":4,"halt":0,"von":2,"bis":3,"p1":1,"t1":0.01,"p2":0.2,"t2":0.02,"k2":-0.5,"p3":0.8,"t3":0.03,"k3":0.5,"p4":0,"t4":0.05},{"id":"m","art":"mul"}"#,
                      r#",{"von":"n.gate","nach":"p.gate"},{"von":"n.trig","nach":"p.trig"},{"von":"s.aus","nach":"m.a"},{"von":"p.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}"#),
        "folger" => um(r#",{"id":"p","art":"folger","an":2,"ab":40},{"id":"m","art":"mul"}"#,
                       r#",{"von":"s.aus","nach":"p.x"},{"von":"s.aus","nach":"m.a"},{"von":"p.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}"#),
        // ms20: the saw through the filter above the self-oscillation threshold (the seed noise generator is state), antrieb on;
        // a forgotten reset of the one-pole states or of the generator shows as a different second run
        "ms20" => durch(r#""art":"ms20","cutoff":900,"reso":0.97,"antrieb":0.4"#, "x", "tp"),
        // sem: a saw through the filter at an LFO-free but mid-morph setting (form 0.3, reso 0.8 so the loop damping state is in
        // use); a forgotten reset of the stage state, the form smoother or the loop memory shows as a different second run
        "sem" => durch(r#""art":"sem","cutoff":900,"reso":0.8,"form":0.3"#, "x", "aus"),
        // type 38: a saw, its low-pass and an attenuated saw as candidates; an LFO moves the selection through the three zones
        // during the run, so the fade state (weights, target) is part of what the reset must clear
        "wahl" => um(r#",{"id":"p","art":"wahl","n":3,"blende":20},{"id":"l","art":"lfo","rate":9},{"id":"f","art":"svf","cutoff":600,"pole":2},{"id":"h","art":"mul","b":0.5},{"id":"m","art":"mul","b":0.5},{"id":"ad","art":"add","b":0.5}"#,
                     r#",{"von":"s.aus","nach":"f.x"},{"von":"f.tp","nach":"p.e1"},{"von":"s.aus","nach":"p.e2"},{"von":"s.aus","nach":"h.a"},{"von":"h.aus","nach":"p.e3"},{"von":"l.aus","nach":"m.a"},{"von":"m.aus","nach":"ad.a"},{"von":"ad.aus","nach":"p.wahl"},{"von":"p.aus","nach":"o.x"}"#),
        // diode: saw through the 303 diode ladder at high resonance and drive; a forgotten reset of the four stage states shows as a different second run
        "diode" => durch(r#""art":"diode","cutoff":900,"reso":0.85,"antrieb":9,"bass":0.3"#, "x", "aus"),
        // type 47: the drum kit; the two notes of the run (45 mid tom, 52 ride) strike two drums with noise and a bank, the bus
        // drive and its smoothers run; a forgotten reset of a voice, the choke flag, the carried residual or the bus shows as a different second run
        "trommeln" => um(r#",{"id":"p","art":"trommeln","modell":1}"#,
                         r#",{"von":"n.trig","nach":"p.trig"},{"von":"n.vel","nach":"p.vel"},{"von":"n.hz","nach":"p.hz"},{"von":"p.aus","nach":"o.x"}"#),
        // falter: the saw through the oversampled folder (half-band histories, ADAA state of both curves), drive, symmetry and form set
        "falter" => durch(r#""art":"falter","antrieb":14,"symmetrie":0.3,"form":0.5"#, "x", "aus"),
        // labor: the saw into both channels, delay on with feedback and cross feedback, the modulator cycling onto the cutoff; a
        // forgotten reset of the bit memory, the filters, the modulator or the noise seed shows as a different second run
        "labor" => um(r#",{"id":"p","art":"labor","zeit1":60,"zeit2":90,"fb1":0.6,"kreuz1":0.4,"kreuz2":0.4,"reso1":0.85,"hp2":1,"zyklus":1,"decay":0.05,"modcutoff1":0.5}"#,
                      r#",{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        // remix: the saw through the station with a scene echo, the isolator off centre and two voices struck once; a forgotten reset
        // of the echo memory, the crossover, the voices, the noise seeds or the selectors shows as a different second run. Nothing here
        // reads the beat phase (no pad grid, no pump, no beat triangle): a reset does not rewind the beat of the graph.
        "remix" => um(r#",{"id":"p","art":"remix","szene":0.8,"bau_typ":2,"sub1":0.1,"sub2":0.5,"low":-0.6,"hi":0.7,"hat":1,"snare":1}"#,
                      r#",{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        // type 63: the saw through four bands (low shelf, bell, high shelf, 24 dB high-pass) with the bell gain moved by an LFO; a forgotten
        // reset of the filter states, the smoothing or the last-parameter memory shows as a different second run
        "eq" => um(r#",{"id":"p","art":"eq","t1":2,"f1":150,"g1":6,"t2":1,"f2":900,"g2":9,"q2":2,"t3":3,"f3":6000,"g3":-6,"t4":5,"f4":40,"s4":1},{"id":"l","art":"lfo","rate":7},{"id":"k","art":"mul","b":12}"#,
                   r#",{"von":"s.aus","nach":"p.x"},{"von":"l.aus","nach":"k.a"},{"von":"k.aus","nach":"p.g2"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        // appended after takt: the saw through 12 taps of 30 ms with spread, taper and feedback, the tap count moved by an LFO; a forgotten reset
        // of the lines, the tap times, levels or the cached tables shows as a different second run
        "multitap" => um(concat!(r#",{"id":"p","art":"multitap","taps":12,"laenge":30,"spread":0.4,"taper":0.5,"fb":0.5,"mix":0.7,"max":100,"glatt":20},"#,
                                 r#"{"id":"l","art":"lfo","rate":3},{"id":"k","art":"mul","b":24}"#),
                         concat!(r#",{"von":"s.aus","nach":"p.x"},{"von":"l.aus","nach":"k.a"},{"von":"k.aus","nach":"p.taps"},"#,
                                 r#"{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#)),
        // appended after takt: the saw through three springs with the tension moved by an LFO; a forgotten reset of the lines, the dispersion
        // chains, the filter states, the spring levels or the cached gains shows as a different second run
        "feder" => um(concat!(r#",{"id":"p","art":"feder","federn":3,"decay":1.5,"spannung":0.4,"mix":0.6,"hoch":4000,"tief":200,"chirp":0.7},"#,
                              r#"{"id":"l","art":"lfo","rate":3},{"id":"k","art":"mul","b":0.5}"#),
                      concat!(r#",{"von":"s.aus","nach":"p.x"},{"von":"l.aus","nach":"k.a"},{"von":"k.aus","nach":"p.spannung"},"#,
                              r#"{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#)),
        // appended after takt: the saw through the curve at function 1.2 with a key-free detector, the threshold moved by an LFO; a forgotten
        // reset of the detector level shows as a different second run
        "kennlinie" => um(concat!(r#",{"id":"p","art":"kennlinie","funktion":1.2,"schwelle":-30,"knie":8,"attack":2,"release":60,"#,
                                  r#""daempf_max":20,"gain_max":6},"#,
                                  r#"{"id":"l","art":"lfo","rate":3},{"id":"k","art":"mul","b":15}"#),
                          concat!(r#",{"von":"s.aus","nach":"p.x"},{"von":"l.aus","nach":"k.a"},{"von":"k.aus","nach":"p.schwelle"},"#,
                                  r#"{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#)),
        // type 52: the saw through a second order phase rotator with two different corners; a forgotten reset of either section shows
        "allpass" => durch(r#""art":"allpass","fc":300,"fc2":2500,"ordnung":2"#, "x", "aus"),
        // type 53: the saw through the three band split with the compensated low band, summed back; a forgotten reset of any of the
        // nine stages shows as a different second run
        "kreuz" => um(r#",{"id":"p","art":"kreuz","fc1":300,"fc2":2500,"baender":3},{"id":"a","art":"add"}"#,
                      r#",{"von":"s.aus","nach":"p.x"},{"von":"p.lo","nach":"a.a"},{"von":"p.mid","nach":"a.b"},{"von":"p.hi","nach":"a.c"},{"von":"a.aus","nach":"o.x"}"#),
        // type 54: Lorenz attractor with a seed, both outputs summed into an amplitude on the saw; a forgotten reset of the state or the
        // trigger memory shows as a different second run (`n.trig` retriggers the attractor on every note)
        "chaos" => um(r#",{"id":"p","art":"chaos","rate":20,"saat":3},{"id":"m","art":"mul"},{"id":"a","art":"add","b":1.5},{"id":"k","art":"mul","b":0.5}"#,
                      r#",{"von":"n.trig","nach":"p.trig"},{"von":"p.aus","nach":"a.a"},{"von":"a.aus","nach":"k.a"},{"von":"p.aus2","nach":"k.b"},{"von":"s.aus","nach":"m.a"},{"von":"k.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}"#),
        // type 55: both shifted signals of the saw summed, the shift on a constant; a forgotten reset of the all-pass memory or the phase shows
        "schieber" => um(r#",{"id":"p","art":"schieber","hz":170},{"id":"a","art":"add"}"#,
                         r#",{"von":"s.aus","nach":"p.x"},{"von":"p.auf","nach":"a.a"},{"von":"p.ab","nach":"a.b"},{"von":"a.aus","nach":"o.x"}"#),
        // type 56: two slots on the probe file (the second looped, a fine tune, a level), the note picks the pitch and the trigger the voice;
        // a forgotten reset of the head, the slot, the direction or the trigger memory shows as a different second run
        "paula" => um(r#",{"id":"p","art":"paula","platz":2,"quellrate":12000,"bits":6,"plaetze":[{"datei":"probe.f32","grund":110,"rate":48000},{"datei":"probe.f32","grund":200,"rate":22050,"schleife":1,"s_von":1000,"s_laenge":3000,"pegel":0.8,"fein":-3}]}"#,
                      r#",{"von":"n.hz","nach":"p.hz"},{"von":"n.trig","nach":"p.trig"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#),
        // type 57: the register clocked by the note frequency, as an amplitude on the saw; a forgotten reset of the register or the clock phase shows
        "lfsr" => um(r#",{"id":"p","art":"lfsr","kurz":1},{"id":"m","art":"mul"}"#,
                     r#",{"von":"n.hz","nach":"p.hz"},{"von":"s.aus","nach":"m.a"},{"von":"p.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}"#),
        // type 61: the note picks the pad index, which scales the saw; a pad table with a gap, the played notes land on different pads
        "notenwahl" => um(r#",{"id":"p","art":"notenwahl","n1":36,"n2":-1,"n3":45,"n4":57},{"id":"m","art":"mul"}"#,
                          r#",{"von":"n.hz","nach":"p.hz"},{"von":"s.aus","nach":"m.a"},{"von":"p.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}"#),
        // type 58: a cycling function generator (rise 20 ms, fall 60 ms, shaped) re-triggered by the note, amplitude of the saw, the held top
        // and the end pulse mixed in; a forgotten reset of the level, the phase, the trigger memory or the end counter shows
        "funktion" => um(r#",{"id":"p","art":"funktion","steigen":0.02,"fallen":0.06,"form":0.3,"zyklus":1,"tempo":0.5},{"id":"m","art":"mul"},{"id":"a","art":"add"}"#,
                         r#",{"von":"n.trig","nach":"p.trig"},{"von":"s.aus","nach":"m.a"},{"von":"p.aus","nach":"m.b"},{"von":"m.aus","nach":"a.a"},{"von":"p.ende","nach":"a.b"},{"von":"p.steigt","nach":"a.c"},{"von":"a.aus","nach":"o.x"}"#),
        // type 59: the saw through the gate in the low-pass mode with resonance, opened by a note trigger through a funktion; a forgotten
        // reset of the vactrol level or the filter states shows as a different second run
        "lpg" => um(r#",{"id":"p","art":"lpg","modus":0,"reso":0.5,"abkling":2},{"id":"f","art":"funktion","steigen":0.002,"fallen":0.4}"#,
                    r#",{"von":"n.trig","nach":"f.trig"},{"von":"f.aus","nach":"p.cv"},{"von":"s.aus","nach":"p.x"},{"von":"p.aus","nach":"o.x"}"#),
        // type 60: the saw through two pins of set A and B (morph from the note velocity) and a self patch a2 -> e2; a forgotten reset of
        // the weight state or the list shows when the targets are not restored. Pins stay across the reset, the defaults are the same
        "matrix" => um(&format!(r#",{{"id":"p","art":"matrix","zeilen":["z0","z1","z2","z3","z4","z5","z6","z7","z8","z9","z10","z11","z12","z13","z14","z15"],"spalten":["s0","s1","s2","s3","s4","s5","s6","s7","s8","s9","s10","s11","s12","s13","s14","s15"],"stifte":[[0,0,0,0.5],[1,0,0,-0.25],[0,0,1,0.4],[0,1,1,0.3]]}}"#),
                       r#",{"von":"s.aus","nach":"p.e1"},{"von":"p.a2","nach":"p.e2"},{"von":"n.vel","nach":"p.morph"},{"von":"p.a1","nach":"o.x"}"#),
        // type 62: the saw shifted up a fifth with the de-glitch splice and four heads, mixed half dry; a forgotten reset of the line,
        // the head phases, the splice offsets or the unity ramp shows as a different second run
        "tonhoehe" => durch(r#""art":"tonhoehe","st":7,"cent":10,"fenster":20,"koepfe":4,"deglitch":1,"mix":0.7"#, "x", "aus"),
        // drift: the saw through a multiplier driven by the drift block, so the wander state and the per-voice offset are audible in the output
        "drift" => um(r#",{"id":"p","art":"drift","rate":3,"fest":0.5,"saat":5},{"id":"m","art":"mul"},{"id":"k","art":"mul","b":0.5},{"id":"a","art":"add","b":1.0}"#,
                      r#",{"von":"p.aus","nach":"k.a"},{"von":"k.aus","nach":"a.a"},{"von":"s.aus","nach":"m.a"},{"von":"a.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}"#),
        // LOWLINE blocks (scaffold stubs, bodies in their own tasks): the saw through the filter with a resonance that is not 0; the
        // envelope opens the VCA from the note; sub and clamp take the saw. A forgotten reset of a block state shows as a second run
        "stromsvf" => durch(r#""art":"stromsvf","pos":0.6,"reso":0.4,"kurve":1,"os":2"#, "x", "aus"),
        "rchuelle" => um(
            r#",{"id":"p","art":"rchuelle","tau":0.05},{"id":"m","art":"mul"}"#,
            concat!(
                r#",{"von":"n.gate","nach":"p.gate"},{"von":"n.trig","nach":"p.trig"},{"von":"s.aus","nach":"m.a"},"#,
                r#"{"von":"p.aus","nach":"m.b"},{"von":"m.aus","nach":"o.x"}"#
            ),
        ),
        "subpumpe" => durch(r#""art":"subpumpe","pegel":0.7,"doppel":1"#, "x", "aus"),
        "klemme" => durch(r#""art":"klemme","mix":0.6,"os":2,"anpass":-3"#, "x", "aus"),
        // jitter: the saw through a multiplier driven by the linear gain curve (6 dB deep at 20 Hz so the second run shows a forgotten band state)
        "jitter" => um(r#",{"id":"p","art":"jitter","rate":20,"ct":30,"db":6,"saat":3},{"id":"m","art":"mul"}"#,
                       r#",{"von":"s.aus","nach":"m.a"},{"von":"p.gain","nach":"m.b"},{"von":"m.aus","nach":"o.x"}"#),
        // RAWLINE blocks (akzentkreis has its body since task 1, the others are stubs until their tasks): the envelope circuit opens the VCA from the note; the
        // unison takes
        // pitch and trigger of the note and feeds both channels; the two sum points take the saw on `x` and give both sides to the output.
        // A forgotten reset of a block state shows as a second run
        "akzentkreis" => um(
            r#",{"id":"p","art":"akzentkreis","decay":0.3,"sweep":1,"akzent":1},{"id":"m","art":"mul"},{"id":"a","art":"add"}"#,
            concat!(
                r#",{"von":"n.gate","nach":"p.gate"},{"von":"n.trig","nach":"p.trig"},{"von":"s.aus","nach":"m.a"},"#,
                // the dry saw beside the product keeps the reset comparison from being blind when the envelope is 0
                r#"{"von":"p.meg","nach":"m.b"},{"von":"m.aus","nach":"a.a"},{"von":"s.aus","nach":"a.b"},{"von":"a.aus","nach":"o.x"}"#
            ),
        ),
        "schwarm" => um(
            r#",{"id":"p","art":"schwarm","stimmen":5,"verstimmung":20,"breite":0.8}"#,
            // the stub is silent: the saw on `x` keeps the reset comparison from being blind
            concat!(
                r#",{"von":"n.hz","nach":"p.hz"},{"von":"n.trig","nach":"p.trig"},"#,
                r#"{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"},{"von":"s.aus","nach":"o.x"}"#
            ),
        ),
        "dreiband" => um(
            r#",{"id":"p","art":"dreiband","charakter":0.5,"an1":12,"mix":0.7,"os":2}"#,
            r#",{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#,
        ),
        "dichte" => um(
            r#",{"id":"p","art":"dichte","menge":0.6}"#,
            r#",{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#,
        ),
        // the beat mangler with a latched repeat on the saw: a forgotten reset of the ring, the slices, the latched press or the
        // read head shows as a different second run
        "mangler" => um(
            r#",{"id":"p","art":"mangler","action":2,"saat":1}"#,
            r#",{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#,
        ),
        // Build Up pressed by a slow square (a press needs an edge): riser, high-pass and room run; a forgotten reset of the switch, the
        // level follower, the noise or the tail shows as a different second run
        "buildup" => um(
            r#",{"id":"f","art":"lfo","form":3,"takt":1},{"id":"p","art":"buildup","riser":1,"space":1,"bars":0,"gap":0}"#,
            r#",{"von":"f.aus","nach":"p.fire"},{"von":"s.aus","nach":"p.x"},{"von":"p.l","nach":"o.l"},{"von":"p.r","nach":"o.r"}"#,
        ),
        _ => return None,
    })
}

/// 0,3 s mit zwei Noten, 0,2 s nach dem Loslassen
fn lauf(p: &mut Programm) -> Vec<(f32, f32)> {
    p.note_an(45, 0.8);
    p.note_an(52, 0.8);
    let mut x: Vec<(f32, f32)> = (0..14_400).map(|_| p.sample_stereo()).collect();
    p.alle_aus();
    x.extend((0..9_600).map(|_| p.sample_stereo()));
    x
}

#[test]
fn jede_art_hat_einen_minimalgraphen() {
    let fehlt: Vec<&str> = ARTEN.iter().map(|a| a.art).filter(|a| minimalgraph(a).is_none()).collect();
    assert!(fehlt.is_empty(), "ohne Minimalgraph: {fehlt:?}");
}

#[test]
fn zuruecksetzen_gleich_frisch() {
    for a in ARTEN.iter().map(|a| a.art) {
        let g = minimalgraph(a).unwrap();
        if a == "hall" {
            hall_still_nach_zuruecksetzen(&g);
            continue;
        }
        let mut frisch = uebersetze(&g, SR).unwrap_or_else(|e| panic!("{a}: {e}"));
        let mut benutzt = uebersetze(&g, SR).unwrap();
        lauf(&mut benutzt);
        benutzt.zuruecksetzen();
        // a reset leaves the host clock running; blocks locked to the beat grid are compared from the same beat
        benutzt.setze_takt(0.0, 128.0 / 60.0 / SR as f64);
        let (soll, ist) = (lauf(&mut frisch), lauf(&mut benutzt));
        let abweichend = soll.iter().zip(&ist).filter(|(s, i)| s.0.to_bits() != i.0.to_bits() || s.1.to_bits() != i.1.to_bits()).count();
        assert_eq!(abweichend, 0, "Art {a}: {abweichend} Samples weichen nach zuruecksetzen ab");
        assert!(soll.iter().any(|v| v.0 != 0.0), "Art {a}: Graph ist still, der Vergleich wäre blind");
    }
}

/// D6: `hall_dsp::Hall::reset` setzt Zufallszustand und Phasen der Fahnen nicht zurück, "gleich frisch" gilt für `hall`
/// nicht. Es gilt "still": nach `zuruecksetzen` ist der Rest im ersten 2048er-Fenster < 1e-4 × Energie des Schwanzes davor.
/// Plan-Review gemessen: Rest 7,5e-60 gegen Schwanz 146, ohne Reset-Arm Rest 91.
fn hall_still_nach_zuruecksetzen(g: &str) {
    let mut p = uebersetze(g, SR).unwrap();
    let x = lauf(&mut p);
    let energie = |v: &[(f32, f32)]| -> f64 { v.iter().map(|s| (s.0 as f64).powi(2) + (s.1 as f64).powi(2)).sum() };
    let schwanz = energie(&x[x.len() - 2048..]);
    p.zuruecksetzen();
    let still: Vec<(f32, f32)> = (0..2048).map(|_| p.sample_stereo()).collect();
    let rest = energie(&still);
    println!("MESS arten hall: Schwanz {schwanz:.3e}, Rest nach zuruecksetzen {rest:.3e}, Verhältnis {:.2e}", rest / schwanz);
    assert!(schwanz > 1e-3, "Art hall: Schwanz zu leise, die Prüfung wäre blind ({schwanz})");
    assert!(rest < 1e-4 * schwanz, "Art hall: nach zuruecksetzen klingt der Hall weiter: {rest} gegen Schwanz {schwanz}");
}

/// S21: the type numbers are part of the stored projects, so ARTEN may only grow at the end. This list pins the order of
/// the first 32 entries; a later slice appends its names to a new list of its own, never edits this one.
#[test]
fn arten_nur_angehaengt() {
    const ERSTE: [&str; 32] = [
        "note", "konst", "regler", "saege", "puls", "dreieck", "sinus", "rauschen", "lfo", "transponiere", "ladder", "svf", "saett",
        "glatt", "adsr", "mul", "add", "leitung", "chorus", "hall", "delay", "limiter", "gate", "komp", "eingang", "ausgang", "krume",
        "phaser", "roehre", "vocoder", "sampler", "faltung",
    ];
    assert!(ARTEN.len() >= ERSTE.len(), "ARTEN has {} entries, at least {} expected", ARTEN.len(), ERSTE.len());
    let ist: Vec<&str> = ARTEN.iter().take(ERSTE.len()).map(|a| a.art).collect();
    assert_eq!(ist, ERSTE, "the first entries of ARTEN moved");
}

/// Wavetable slice: type 32 is appended after the first 32 (their order is pinned above).
#[test]
fn arten_nur_angehaengt_wavetable() {
    assert_eq!(ARTEN.get(32).map(|a| a.art), Some("wavetable"), "the wavetable block must be type 32");
}

/// Resonator slice: type 34, appended after metall; types are numbered in merge order and never move.
#[test]
fn arten_nur_angehaengt_resonator() {
    let i = ARTEN.iter().position(|a| a.art == "resonator");
    assert_eq!(i, Some(34), "the resonator block is type 34 (merge order) and must not move");
}

/// Metall slice: type 33, appended after wavetable; types are numbered in merge order and never move.
#[test]
fn arten_nur_angehaengt_metall() {
    let nr = ARTEN.iter().position(|a| a.art == "metall");
    assert_eq!(nr, Some(33), "metall is type 33 (merge order) and must not move");
}
/// FM slice: type 35, appended after resonator; types are numbered in merge order and never move.
#[test]
fn arten_nur_angehaengt_fm() {
    assert_eq!(ARTEN.get(35).map(|a| a.art), Some("fm"), "the fm block is type 35 (merge order) and must not move");
}
/// Granular slice: type 36, appended after fm; types are numbered in merge order and never move.
#[test]
fn arten_nur_angehaengt_granular() {
    let i = ARTEN.iter().position(|a| a.art == "granular");
    assert_eq!(i, Some(36), "the granular block is type 36 (merge order) and must not move");
}
/// String slice: type 37, appended after granular; types are numbered in merge order and never move.
#[test]
fn arten_nur_angehaengt_saite() {
    let p = ARTEN.iter().position(|a| a.art == "saite");
    assert_eq!(p, Some(37), "the string block is type 37 (merge order) and must not move");
}
/// Comb and vowel filter slice: types 38 and 39 when merged in this order; other slices may append before or after them,
/// so the test accepts any position from 38 on and requires that nothing before 38 is one of them.
#[test]
fn arten_nur_angehaengt_kamm_formant() {
    for name in ["kamm", "formant"] {
        let i = ARTEN.iter().position(|a| a.art == name).unwrap_or_else(|| panic!("{name} missing"));
        assert!(i >= 38, "{name} is at {i}, it must be appended after the first 38 types");
    }
}
/// MS-20 filter slice: appended at the end of ARTEN; the index depends on how many parallel slices were merged before it,
/// so it only has to be one of the last entries and to sit after the string block (type 37).
#[test]
fn arten_nur_angehaengt_ms20() {
    let i = ARTEN.iter().position(|a| a.art == "ms20").expect("ms20 in ARTEN");
    assert!(i >= 38, "ms20 must come after the string block (type 37), found at {i}");
}
/// Diode slice: appended after the entries merged so far (38 at the time of writing); the final number depends on the merge
/// order, so the test accepts any position behind the 38 earlier entries.
#[test]
fn arten_nur_angehaengt_diode() {
    let i = ARTEN.iter().position(|a| a.art == "diode").expect("diode in ARTEN");
    assert!(i >= 38, "the diode block must sit behind the 38 entries that existed before it, found at {i}");
}
/// The wavefolder block was appended behind the entries that existed before it (type number 48, after trommeln).
#[test]
fn arten_nur_angehaengt_falter() {
    let i = ARTEN.iter().position(|a| a.art == "falter").expect("falter in ARTEN");
    assert!(i >= 47, "the falter block must sit behind the 47 entries that existed before it, found at {i}");
}
/// The funktion block is type 58 and the lpg block type 59, appended after lfsr.
#[test]
fn arten_nur_angehaengt_funktion_lpg() {
    assert_eq!(ARTEN.iter().position(|a| a.art == "funktion"), Some(58), "funktion is type 58 and must not move");
    assert_eq!(ARTEN.iter().position(|a| a.art == "lpg"), Some(59), "lpg is type 59 and must not move");
}
/// The matrix block is type 60, appended after lpg.
#[test]
fn arten_nur_angehaengt_matrix() {
    assert_eq!(ARTEN.iter().position(|a| a.art == "matrix"), Some(60), "matrix is type 60 and must not move");
}
/// The paula block is type 56 and the lfsr block type 57, appended after schieber.
#[test]
fn arten_nur_angehaengt_paula_lfsr() {
    assert_eq!(ARTEN.iter().position(|a| a.art == "paula"), Some(56), "paula is type 56 and must not move");
    assert_eq!(ARTEN.iter().position(|a| a.art == "lfsr"), Some(57), "lfsr is type 57 and must not move");
}
/// The chaos block is type 54 and the schieber block type 55, appended after kreuz.
#[test]
fn arten_nur_angehaengt_chaos_schieber() {
    assert_eq!(ARTEN.iter().position(|a| a.art == "chaos"), Some(54), "chaos is type 54 and must not move");
    assert_eq!(ARTEN.iter().position(|a| a.art == "schieber"), Some(55), "schieber is type 55 and must not move");
}
/// The kreuz block is type 53, appended after allpass.
#[test]
fn arten_nur_angehaengt_kreuz() {
    assert_eq!(ARTEN.iter().position(|a| a.art == "kreuz"), Some(53), "kreuz is type 53 and must not move");
}
/// The RAWLINE blocks are types 77..80, appended after jitter (final numbers, Task 28); a new block goes behind them.
#[test]
fn rawline_arten_haben_die_endgueltigen_nummern() {
    for (n, i) in [("akzentkreis", 77), ("schwarm", 78), ("dreiband", 79), ("dichte", 80)] {
        assert_eq!(ARTEN.iter().position(|a| a.art == n), Some(i), "{n} is type {i} and must not move");
    }
}
/// The eq block is type 63, appended after tonhoehe.
#[test]
fn arten_nur_angehaengt_eq() {
    assert_eq!(ARTEN.iter().position(|a| a.art == "eq"), Some(63), "eq is type 63 and must not move");
    assert_eq!(ARTEN.iter().position(|a| a.art == "notenwahl"), Some(61), "notenwahl is type 61 and must not move");
}
/// The multitap block is appended after takt; its index is not pinned because parallel node tasks append at the end as well.
#[test]
fn arten_nur_angehaengt_multitap() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} missing"));
    assert!(pos("multitap") > pos("takt"), "multitap is appended after takt");
}
/// The feder block is appended after takt; its index is not pinned because parallel node tasks append at the end as well.
#[test]
fn arten_nur_angehaengt_feder() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} missing"));
    assert!(pos("feder") > pos("takt"), "feder is appended after takt");
}
/// The kennlinie block is appended after takt; its index is not pinned because parallel node tasks append at the end as well.
#[test]
fn arten_nur_angehaengt_kennlinie() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} missing"));
    assert!(pos("kennlinie") > pos("takt"), "kennlinie is appended after takt");
}
/// The allpass block is type 52, appended after remix.
#[test]
fn arten_nur_angehaengt_allpass() {
    assert_eq!(ARTEN.iter().position(|a| a.art == "allpass"), Some(52), "allpass is type 52 and must not move");
}
/// The remix block is type 51, appended after labor.
#[test]
fn arten_nur_angehaengt_remix() {
    assert_eq!(ARTEN.iter().position(|a| a.art == "remix"), Some(51), "remix is type 51 and must not move");
}
/// The build-up block is appended directly after the mangler.
#[test]
fn arten_nur_angehaengt_buildup() {
    let m = ARTEN.iter().position(|a| a.art == "mangler").expect("mangler in ARTEN");
    assert_eq!(ARTEN.get(m + 1).map(|a| a.art), Some("buildup"), "buildup follows mangler and must not move");
}
/// The labor block is type 50, appended after drift.
#[test]
fn arten_nur_angehaengt_labor() {
    assert_eq!(ARTEN.iter().position(|a| a.art == "labor"), Some(50), "labor is type 50 and must not move");
}
/// The drift block is type 49, appended after falter.
#[test]
fn arten_nur_angehaengt_drift() {
    assert_eq!(ARTEN.iter().position(|a| a.art == "drift"), Some(49), "drift is type 49 and must not move");
}
/// Hard sync slice: the slaves keep state across samples (the post-halves of the reset). Saw, pulse and triangle slaves
/// on a saw master, run, `zuruecksetzen`, run again = bit for bit a fresh program.
#[test]
fn zuruecksetzen_gleich_frisch_hartsync() {
    let g = um(r#",{"id":"t","art":"transponiere","st":7.3},{"id":"f1","art":"saege"},{"id":"f2","art":"puls","pwm":-0.5},{"id":"f3","art":"dreieck"},{"id":"a","art":"add"}"#,
               r#",{"von":"n.hz","nach":"t.hz"},{"von":"t.aus","nach":"f1.hz"},{"von":"t.aus","nach":"f2.hz"},{"von":"t.aus","nach":"f3.hz"},{"von":"s.hart","nach":"f1.hart"},{"von":"s.hart","nach":"f2.hart"},{"von":"s.hart","nach":"f3.hart"},{"von":"f1.aus","nach":"a.a"},{"von":"f2.aus","nach":"a.b"},{"von":"f3.aus","nach":"a.c"},{"von":"a.aus","nach":"o.x"}"#);
    let mut frisch = uebersetze(&g, SR).unwrap();
    let mut benutzt = uebersetze(&g, SR).unwrap();
    lauf(&mut benutzt);
    benutzt.zuruecksetzen();
    let (soll, ist) = (lauf(&mut frisch), lauf(&mut benutzt));
    let abweichend = soll.iter().zip(&ist).filter(|(s, i)| s.0.to_bits() != i.0.to_bits() || s.1.to_bits() != i.1.to_bits()).count();
    assert_eq!(abweichend, 0, "hard sync: {abweichend} samples differ after zuruecksetzen");
    assert!(soll.iter().any(|v| v.0 != 0.0), "the graph is silent, the comparison would be blind");
}

/// Modulator slice (sh, mseg, folger): appended at the end of ARTEN in this order. Other slices append their own blocks, so
/// the three are only required to come after the string block (type 37), in this order.
#[test]
fn arten_nur_angehaengt_modulatoren() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} missing"));
    let (sh, mseg, folger) = (pos("sh"), pos("mseg"), pos("folger"));
    assert!(sh >= 38, "sh is at {sh}: it must come after the first 38 types");
    assert!(sh < mseg && mseg < folger, "order sh < mseg < folger: {sh} {mseg} {folger}");
}
/// SEM filter slice: appended at the end of ARTEN (type 38 on this branch); other slices may be merged after it, so it only
/// has to stay among the last entries and behind saite.
#[test]
fn arten_nur_angehaengt_sem() {
    let i = ARTEN.iter().position(|a| a.art == "sem").expect("ARTEN has no sem");
    let s = ARTEN.iter().position(|a| a.art == "saite").unwrap();
    assert!(i > s, "sem (index {i}) is appended after saite (index {s})");
    assert!(i == ARTEN.len() - 1 || i >= 38, "sem must be one of the last entries, found at {i} of {}", ARTEN.len());
}
/// Selector slice: appended after saite (type 38 on this branch); numbers follow merge order and never move. Accepts any
/// of the last entries so the merge with parallel slices does not break it.
#[test]
fn arten_nur_angehaengt_wahl() {
    let i = ARTEN.iter().position(|a| a.art == "wahl").expect("wahl is in ARTEN");
    // the window grows with every block appended behind it (40 since the four LOWLINE blocks)
    assert!(i >= 38 && i + 40 >= ARTEN.len(), "wahl is one of the last entries of ARTEN (index {i} of {})", ARTEN.len());
}
/// The tonhoehe block is type 62, appended after notenwahl.
#[test]
fn arten_nur_angehaengt_tonhoehe() {
    assert_eq!(ARTEN.iter().position(|a| a.art == "tonhoehe"), Some(62), "tonhoehe is type 62 and must not move");
}

/// The fdn block is appended after takt; its place is "after takt", not an exact number (other nodes are appended in parallel).
#[test]
fn arten_nur_angehaengt_fdn() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} is an art"));
    assert!(pos("fdn") > pos("takt"), "fdn is appended after takt");
}

/// The pan block is appended after takt; its place is "after takt", not an exact number (other nodes are appended in parallel).
#[test]
fn arten_nur_angehaengt_pan() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} is an art"));
    assert!(pos("pan") > pos("takt"), "pan is appended after takt");
}

/// The rueckwaerts block is appended after takt; its place is "after takt", not an exact number (other nodes are appended in parallel).
#[test]
fn arten_nur_angehaengt_rueckwaerts() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} is an art"));
    assert!(pos("rueckwaerts") > pos("takt"), "rueckwaerts is appended after takt");
}
/// The phoenix block is appended after takt; its index is not pinned because parallel node tasks append at the end as well.
#[test]
fn arten_nur_angehaengt_phoenix() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} missing"));
    assert!(pos("phoenix") > pos("takt"), "phoenix is appended after takt");
}

/// The LOWLINE blocks are appended directly after the last entry of the merge base (`phoenix`), in this order. Pinned by the name of that
/// entry, not by a number, because parallel waves append at the end as well; the integrator re-checks the numbers after each rebase.
#[test]
fn arten_nur_angehaengt_lowline() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} missing"));
    let base = pos("phoenix");
    for (i, n) in ["stromsvf", "rchuelle", "subpumpe", "klemme"].into_iter().enumerate() {
        assert_eq!(pos(n), base + 1 + i, "{n} is appended directly after phoenix, in the order stromsvf, rchuelle, subpumpe, klemme");
    }
}

/// The jitter block is appended directly after the last LOWLINE block (`klemme`).
#[test]
fn arten_nur_angehaengt_jitter() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} missing"));
    assert_eq!(pos("jitter"), pos("klemme") + 1, "jitter is appended directly after klemme");
}

/// LOWLINE task 8: the new inputs and values of `lfo` are accepted at the edge of their range and refused beyond it; a wired `takt` or `form`
/// is not a fixed value, so the rule "versatz and einmal need takt > 0" does not fire for it.
#[test]
fn lfo_neue_eingaenge_und_werte() {
    let lfo = |werte: &str, extra: &str, kanten: &str| {
        um(&format!(r#",{{"id":"p","art":"lfo"{werte}}}{extra}"#), &format!(r#",{{"von":"p.aus","nach":"o.x"}}{kanten}"#))
    };
    let regler = |id: &str| format!(r#",{{"id":"{id}","art":"regler","nr":1,"min":0,"max":9}}"#);
    for ok in [
        r#","form":9"#, r#","form":14"#, r#","spiegel":1"#, r#","form":0"#, r#","phase":0"#, r#","phase":1"#, r#","taktneustart":1"#, r#","bl":1"#,
            r#","takt":256,"taktneustart":1"#,
        r#","takt":4,"phase":0.5,"bl":0"#,
    ] {
        uebersetze(&lfo(ok, "", ""), SR).unwrap_or_else(|e| panic!("{ok}: {e:?}"));
    }
    for (schlecht, name) in [
        (r#","form":15"#, "form"), (r#","spiegel":2"#, "spiegel"), (r#","form":-1"#, "form"), (r#","form":2.5"#, "form"), (r#","takt":257"#, "takt"),
            (r#","phase":1.5"#, "phase"),
        (r#","phase":-0.1"#, "phase"), (r#","taktneustart":2"#, "taktneustart"), (r#","bl":2"#, "bl"), (r#","bl":0.5"#, "bl"),
    ] {
        match uebersetze(&lfo(schlecht, "", ""), SR) {
            Err(baukasten_dsp::Fehler::Wert { wert, .. }) => assert_eq!(wert, name, "{schlecht}"),
            Err(e) => panic!("{schlecht}: expected Fehler::Wert {name}, got {e:?}"),
            Ok(_) => panic!("{schlecht}: expected Fehler::Wert {name}, got Ok"),
        }
    }
    // every new input can be wired
    for eingang in ["form", "takt", "phase", "spiegel"] {
        let g = lfo("", &regler("k"), &format!(r#",{{"von":"k.aus","nach":"p.{eingang}"}}"#));
        uebersetze(&g, SR).unwrap_or_else(|e| panic!("wired {eingang}: {e:?}"));
    }
    // versatz / einmal need a fixed takt > 0 or a wired takt; a fixed takt of 0 and no edge still refuses them
    let takt_kante = r#",{"von":"k.aus","nach":"p.takt"}"#;
    uebersetze(&lfo(r#","versatz":4,"einmal":1"#, &regler("k"), takt_kante), SR).expect("a wired takt carries versatz and einmal");
    assert!(uebersetze(&lfo(r#","versatz":4"#, "", ""), SR).is_err(), "no takt at all: versatz is refused as before");
    assert!(uebersetze(&lfo(r#","einmal":1"#, &regler("k"), r#",{"von":"k.aus","nach":"p.phase"}"#), SR).is_err(), "a wired phase is no takt");
}

/// LOWLINE task 9: `glatt` gets the input `zeit` and the value `takt` (0 seconds, 1 beats). Both are accepted at the edge of their range, a wired
/// `zeit` is accepted, the old rule (`zeit` >= 0) and the 0/1 rule of `takt` refuse the rest.
#[test]
fn glatt_neuer_eingang_und_wert() {
    let glatt = |werte: &str, extra: &str, kanten: &str| {
        um(&format!(r#",{{"id":"p","art":"glatt"{werte}}}{extra}"#), &format!(r#",{{"von":"s.aus","nach":"p.x"}},{{"von":"p.aus","nach":"o.x"}}{kanten}"#))
    };
    for ok in [r#""#, r#","zeit":0"#, r#","zeit":2.5"#, r#","takt":0"#, r#","takt":1"#, r#","takt":1,"zeit":0.25"#] {
        uebersetze(&glatt(ok, "", ""), SR).unwrap_or_else(|e| panic!("{ok}: {e:?}"));
    }
    for (schlecht, name) in [(r#","zeit":-0.1"#, "zeit"), (r#","takt":2"#, "takt"), (r#","takt":-1"#, "takt"), (r#","takt":0.5"#, "takt")] {
        match uebersetze(&glatt(schlecht, "", ""), SR) {
            Err(baukasten_dsp::Fehler::Wert { wert, .. }) => assert_eq!(wert, name, "{schlecht}"),
            Err(e) => panic!("{schlecht}: expected Fehler::Wert {name}, got {e:?}"),
            Ok(_) => panic!("{schlecht}: expected Fehler::Wert {name}, got Ok"),
        }
    }
    // the input can be wired, alone and with `takt`
    let regler = r#",{"id":"k","art":"regler","nr":1,"min":0,"max":1}"#;
    let kante = r#",{"von":"k.aus","nach":"p.zeit"}"#;
    uebersetze(&glatt("", regler, kante), SR).expect("a wired zeit");
    uebersetze(&glatt(r#","takt":1"#, regler, kante), SR).expect("a wired zeit in beats");
    // the third input sits behind `x` and `setzen`
    let def = ARTEN.iter().find(|a| a.art == "glatt").expect("glatt");
    assert_eq!(def.ein, &["x", "setzen", "zeit"], "zeit is appended behind the old inputs");
}

/// The RAWLINE blocks are appended directly after the last entry of the merge base (`jitter`), in this order. Pinned by the name of that
/// entry, not by a number, because parallel waves append at the end as well; the integrator re-checks the numbers after each rebase.
#[test]
fn arten_nur_angehaengt_rawline() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} missing"));
    let base = pos("jitter");
    for (i, n) in ["akzentkreis", "schwarm", "dreiband", "dichte"].into_iter().enumerate() {
        assert_eq!(pos(n), base + 1 + i, "{n} is appended directly after jitter, in the order akzentkreis, schwarm, dreiband, dichte");
    }
}

/// The beat mangler is appended directly after the last RAWLINE block (`dichte`).
#[test]
fn arten_nur_angehaengt_mangler() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} missing"));
    assert_eq!(pos("mangler"), pos("dichte") + 1, "mangler is appended directly after dichte");
}

/// The interface of the four RAWLINE blocks as fixed by the plan ("Shared interfaces"): later tasks fill the bodies, they do not rename ports.
#[test]
fn rawline_schnittstellen() {
    let def = |n: &str| ARTEN.iter().find(|a| a.art == n).unwrap_or_else(|| panic!("{n} missing"));
    assert_eq!(def("akzentkreis").ein, &["gate", "trig", "akzent", "decay", "acc_decay", "sweep", "attack", "torzeit", "slide"]);
    assert_eq!(def("akzentkreis").aus, &["meg", "sweep", "puls", "tor", "legato"]);
    assert_eq!(def("schwarm").ein, &["hz", "trig", "stimmen", "verstimmung", "breite", "pegel"]);
    assert_eq!(def("schwarm").aus, &["l", "r"]);
    assert_eq!(
        def("dreiband").ein,
        &["x", "l", "r", "eingang", "resonator", "charakter", "kante1", "kante2", "an1", "an2", "an3", "g1", "g2", "g3", "solo", "mix"]
    );
    assert_eq!(def("dreiband").aus, &["l", "r", "p1", "p2", "p3"]);
    assert_eq!(def("dichte").ein, &["x", "l", "r", "menge"]);
    assert_eq!(def("dichte").aus, &["l", "r"]);
    let frei = |n: &str, w: &str| def(n).frei.iter().find(|(f, _)| *f == w).map(|(_, v)| *v).unwrap_or_else(|| panic!("{n}.{w} has no default"));
    assert_eq!(frei("akzentkreis", "acc_decay"), 0.2);
    assert_eq!(frei("akzentkreis", "takt"), 1.0);
    assert_eq!(frei("schwarm", "stimmen"), 1.0);
    assert_eq!((frei("dreiband", "kante1"), frei("dreiband", "kante2"), frei("dreiband", "os")), (748.0, 2100.0, 2.0));
    assert_eq!(frei("dreiband", "angleich"), 1.0);
}
