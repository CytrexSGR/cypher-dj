//! Null test of the `fm` extension: the six existing fm graphs (every constant knob setting of the render fingerprint) render
//! bit-identical to main. The pinned fingerprints were produced by the engine of main before the `fm` extension (flagship
//! `synth-hydra`); every new `fm` field defaults to the old behaviour, so they must not move.
mod render_hilfe;
use render_hilfe::*;

/// (graph, knob setting, fnv64 of the rendered samples) from main.
const MAIN: [(&str, &str, &str); 36] = [
    ("fm-bass.json", "start", "ea6a9a20cb5f84ad"),
    ("fm-bass.json", "0", "9040e2186b809cc5"),
    ("fm-bass.json", "0.2", "5b73539b5975191d"),
    ("fm-bass.json", "0.5", "ea6a9a20cb5f84ad"),
    ("fm-bass.json", "0.8", "c2b21c28fcd06179"),
    ("fm-bass.json", "1", "27f2e080d4c5b399"),
    ("fm-epiano.json", "start", "19e675c899ece5c6"),
    ("fm-epiano.json", "0", "253e7c7f550f2a01"),
    ("fm-epiano.json", "0.2", "c24527cc728bbe59"),
    ("fm-epiano.json", "0.5", "19e675c899ece5c6"),
    ("fm-epiano.json", "0.8", "a1993454dd0fcd1e"),
    ("fm-epiano.json", "1", "1d9b791513a4a1db"),
    ("fm-glocke.json", "start", "2509d5948e56db2f"),
    ("fm-glocke.json", "0", "81b4174d90a1910d"),
    ("fm-glocke.json", "0.2", "0dbde3b96a83fe19"),
    ("fm-glocke.json", "0.5", "2509d5948e56db2f"),
    ("fm-glocke.json", "0.8", "62d1eac78cc69f16"),
    ("fm-glocke.json", "1", "a587efe56cf1db69"),
    ("fm-lead.json", "start", "fe09a61160143285"),
    ("fm-lead.json", "0", "c20ab8c4b7f6f5f9"),
    ("fm-lead.json", "0.2", "097677c38ac1f0ed"),
    ("fm-lead.json", "0.5", "fe09a61160143285"),
    ("fm-lead.json", "0.8", "ca14d278bae345a3"),
    ("fm-lead.json", "1", "a0d14a54d62e8937"),
    ("recipes/bass-fm.json", "start", "fdfb9f49e2274599"),
    ("recipes/bass-fm.json", "0", "6a1dd74bea909681"),
    ("recipes/bass-fm.json", "0.2", "5b7590a949102c55"),
    ("recipes/bass-fm.json", "0.5", "fdfb9f49e2274599"),
    ("recipes/bass-fm.json", "0.8", "f0bad536f713923d"),
    ("recipes/bass-fm.json", "1", "fd86068126c9e4c1"),
    ("recipes/lead-fm.json", "start", "8dbef80eb3bad564"),
    ("recipes/lead-fm.json", "0", "86b749abaaa0e23e"),
    ("recipes/lead-fm.json", "0.2", "c019e85ec7bf1ca5"),
    ("recipes/lead-fm.json", "0.5", "8dbef80eb3bad564"),
    ("recipes/lead-fm.json", "0.8", "3c8712944988fa1b"),
    ("recipes/lead-fm.json", "1", "da834041a44832fd"),
];

#[test]
fn die_sechs_fm_graphen_rendern_bitgleich_zu_main() {
    let alle = graphen();
    for (name, einst, soll) in MAIN {
        let json = &alle.iter().find(|(n, _)| n == name).unwrap_or_else(|| panic!("{name} missing")).1;
        let knopf = (einst != "start").then(|| einst.parse::<f32>().unwrap());
        let mut p = lade(json).unwrap_or_else(|f| panic!("{name}: {f}"));
        let ist = format!("{:016x}", fingerabdruck(&spiele(&mut p, knopf)));
        assert_eq!(ist, soll, "{name} at {einst}: render differs from main");
    }
}
