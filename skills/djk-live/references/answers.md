# What the answers of arcs, single writes, the counter and graphs carry

Read this when an answer holds a field or a hint you do not know (`abschnitte`, `klingt.tief`, `ersetzt`, `eingebaut`, `tonhoehe`), or when an arc refuses with `nach_ohne_bogen`.

## What the answers of arcs, single writes, the counter and graphs carry

The tool text of each tool is the authority; this is what its answers add.

- **Arcs** (`bogen`, `spur`). The probe and the start check every `strom:` move like a single stream write and answer
  hints per section (`abschnitte: [{ab_takt, hinweise}]`, at most three per section; `geprueft: true` when nothing was found);
  the start is never refused for a hint. A pattern that does not evaluate is refused instead (400 `muster_fehler` with
  `index`, `strom`, `ab_takt` and the line): nothing of the track starts and nothing is stored. The sections take the
  faders the track itself moves: a stream that stays at -30 dB or lower clashes with nothing. A `regler` on a path that a running arc or track will move again answers a hint
  that names the arc and the value its next move sets, and an arc start that touches a path of a running `regler` ramp names
  the ramp; neither refuses. The loudest-channel hint also covers a `regler` ramp and the last fader target of each
  stream in an arc. `ab: "nach:<name>"` starts an arc or track at the first bar after the end of the running one of that
  name, the way to chain arcs without a gap; it is refused (409 `nach_ohne_bogen`) when no such arc runs.
- **Answers of the single write and the meters.** A write that replaces a part that has played a while with different
  material answers a hint to add a voice instead, or to prepare the change for 8 to 16 bars; not within 4 bars of your own
  write to that stream, not for an arc; the dry run shows it as `ersetzt: {strom, takte_alt}`. When `klingt` finds the
  fader closed and the generator sounding, it adds `klingt.tief`, the low-end comparison with the kick stream (close the fader,
  write, read `klingt`, open). For a stream without a slot in the level ring (stream 10) `klingt`, the grid verdict and
  `oszilloskop` say in `grund` that it cannot be read before its fader and what is read instead. When the master is silent and
  a `grp/<k>` carries level, `pegel` and `mischung` name the closed container strip. `mischung` takes pitch and sounds from the
  evaluation facts of the pattern instead of its text and names a kit or sample stream with onsets in the 2 to 6 kHz band as a
  possible masker of the melody.
- **The counter.** For the roles `geruest` and `bass` a ride of the sound (`klang fahre`, a `regler` ramp on
  `erz/<n>/bk/<k>`, the Surge filter) counts as a change and sets the age back, for the other roles it does not; a graph
  whose name starts with `resonator-`, `pluck-`, `keys-` or `lead-` gets the role `lead` by default.
- **Graphs.** `graphen {name}` lists in `eingebaut` the LFOs, pulses and sequencers that are not tied to the tempo (a fixed
  rate or a knob in Hz) with `tempo_gebunden: false`, a tempo bound one with its length in beats; the tool text says what a
  free pulse does to a groove at a tempo it was not made for. `graphen {name}` names the key-follow knob of a percussion
  graph that plays one pitch until it is opened (`tonhoehe: {folgt_noten: false, knopf: {nr, name, vorgabe}}`), and a stream
  write hints when a pattern writes several pitches to a graph that does not follow the keys.
