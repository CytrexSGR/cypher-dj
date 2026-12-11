# Pattern language and control fields

Read this when a pattern field seems to do nothing, before you write a role name (`cutoff`, `drive`, `k1`...) into a pattern, or when `status.taub` lists a field. The full dialect is in `strudel.md`.

Pattern language: DRUMS (kit samples) understands `s n gain velocity begin end`; BASS and MELODY (MIDI to the
instrument) take `note freq n velocity gain`. `speed shape pan` are swallowed: tone colour comes from the
instrument (`klang setze/fahre`), not from the pattern. The exception is the knob roles, which play at every event on an instrument stream: `cutoff` (in Hz), `resonance`/`lpq`/`reso` (0..40, linear onto the knob) and, as the knob position 0..1, `lpenv`, `drive`,
`wt`/`pos`, `attack`, `decay`, `release`, `level`, `tune`, `detune`, `room`, `delay`, `wobble` and `k1`..`k64`. On a graph stream they hit the graph knob with that label (the lowest number wins when several carry it).
On Surge (streams 2 and 3, MIDI channel 1, through the CC table, 7-bit) only the roles that have a CC there sound, and only the CCs the host reports: `cutoff`, `resonance`, `lpenv`, `drive`, `wt`/`pos`, `detune`, `wobble`, `decay`, `release`, `room`, `delay`;
`attack`, `level`, `tune` and `k<n>` have none. A role the instrument lacks shows up in `status.taub` as `kein_knopf` with the roles it has; at most 4
controls per event, only latched knobs are sample-exact, see `references/strudel.md`
"Which fields reach what". On a graph stream the pattern holds the knob while its notes carry the field; a note without it gives the knob back to the
human, so does the human moving it or a new graph. On Surge nothing is given back: the last CC value stays until a patch load or the human, and the last writer wins against `fahre`, so do not `fahre` a parameter the pattern names; a running `klang fahre` on the Surge cutoff wins over the pattern until it ends. Use `stack(...)` for elements with their own `gain`, `{a ~ b}%16`
for figures against the bar. The same role names work in a SEQ lane (`werte drive ...`, `kurve cutoff ...` in `seq`), all of them as knob positions 0..1 (also `cutoff` and `resonance`): they hit the graph knob with that label; in a jam or production clip `room` and `delay` go to a send of the track (`kein_send` without one) instead of a knob. An ambiguous
role takes the lowest knob and the answer names the others in `hinweise`, an unknown one is refused with the roles of the graph. On a Surge track of the deck the roles of the Surge CC table are lanes too (`werte drive`, `kurve cutoff`; `cc103` or the `a_*` name work as well): the value is absolute 0..1 and goes out as a 7-bit CC one quantum before each note (steps of 1/127), the last value stays in Surge until another writer (a stream, a controller, `klang fahre`) moves it, and nothing restores it when the pattern stops. A role without a CC row is refused with the roles the table has. An existing Surge pattern is edited this way; a new Surge pattern is not created by text yet. **Samples (`s(...)`) only play on DRUMS.** Everything about the dialect (functions that work or
are deaf, sounds, fields, ten patterns that play, the common mistakes): `references/strudel.md`.

`velocity` takes as many steps as you write: `velocity("0 0.9 0.7 0.8")` over a 16-step line applies per QUARTER, and the
zero silenced the whole first beat. Write 16 values.
