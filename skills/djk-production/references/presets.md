# Building presets and letting the human judge them

A preset is a named set of knob values for one graph (`beschreibung` with words from the vocabulary, `werte` as
`knobN` 0..1). Build them for a genre and a role, measure them, then hand them to the human on the listening bench.
The human's ear decides; your measurements only remove faults.

## Building

1. **Start from the recipe card of the sub-kind** (`djk/instruments/modular_dsp/recipes/RECIPES.md`: one card per sub-kind,
   with the knob roles that make it). Pick the graph whose blocks can make that sound. A graph that cannot (an FM bell
   graph for an acid line, a pad graph for a kick) gets no preset for that role: skip the pair, do not force it.
2. **Read the graph's knobs** (`graph`, `graphen {name}`) and write down what each knob does and its range. A knob's 0 is not
   always neutral: octave switches often read 0 as two octaves down, the middle (0.5) as no shift.
3. **Set every knob explicitly.** A knob you leave out keeps the panel start value, which often carries vibrato, an LFO on
   the cutoff, noise, FM, ring or sample-and-hold. Side sources you do not want go to 0.
4. **Save** with `presets_speichern` (user preset, author cypher), with a `beschreibung` whose genre and role match what the
   sound really is. A description that names voices or knobs the graph does not have is a fault.
5. **Play it once in context** (`presets_anwenden` on a channel, a phrase in the genre's tempo) and measure (`pegel`,
   `spektrum`): level per hit, low share, centre of the spectrum, stereo correlation, the tail against the next hit.

## Rules from the first listening round (560 presets, 2026-12-16)

The human's word on the reworked ones: the sound was meant right but not made right, sometimes muddled. The causes:

- **One or two movement sources per preset.** Vibrato, chorus, chaos, phase modulation, pitch cross-links, pan and position
  jitter stacked make notes float instead of stand.
- **Supersaw and unison:** about 22 to 25 cent detune, width 0.75, chorus 0.2 to 0.3. More gives beating and cancellation
  (correlation 0.55 to 0.6), not width.
- **FM, drive and resonance together** push the played note's harmonics down. Cut drive by about a third first.
- **Tie rates to the genre's tempo** (16ths or 8ths at the genre bpm), never round Hz values. A filter centre at the end stop
  hides its movement.
- **Decay and release against the grid:** the next hit lies behind the tail; for chords the rest of the previous chord is at
  least 25 dB under the peak at the next entry. A kick of 1.1 to 1.35 s decay or 3 to 5 s release jams the hits.
- **Measure the level of each hit**, not only the average: jams and cancellations show only there.
- **Reverb mix around 0.5, not 0.8**, or the attack is buried and mono is gone (correlation near 0).
- **Sub octave in basses:** a sub that sits at 15 to 40 Hz takes the pitch away. For wobble and growl lower it until the
  movement is audible.
- **Closed hats need 13 to 15 ms decay** (8 to 10 ms is a click), 1.5 to 3 dB under the kick. A snare body above 20 %, not
  almost pure noise.
- **Hard and tube drive** limit (crest near 2 dB) and add DC: choose drive by crest and DC.
- **Short stabs and basses come out near -29 LUFS raw:** raise the graph's volume. Poly stabs and brass need filter colour
  (ladder drive) of at least 0.5, or they are clean, 10 dB quieter and thin.
- **Feedback and loop echo:** a level staircase (-4 to -18 dB) instead of repeats as loud as the original; feedback 0.2 to
  0.5. Pitched-down repeats and drones gather in the bass: damp them (about -9 dB).
- **Extremes in width, depth and pans** give comb resonances. Pans at most 0.7.
- **Too weak is no effect either:** an air shelf of +2 dB at 11 kHz, a drum room at 15 % mix. Measure the wet against the dry.
- **All knobs in the middle** means no character: set cutoff and the main movement on purpose.
- **A preset without a measurable fault stays as it is.** Do not change it to have done something; ask the human what they
  hear instead.

## The listening bench

Never play presets one by one and ask "next" for each: that costs the human's time and your tokens. Use the bench:

- `hoerbank {aktion: "start", filter: {...} | ids: [...], nur_ungehoert: true, ausgang: "lautsprecher" | "kopfhoerer"}`
  queues the presets and plays each as a loop of a phrase in its genre and role, at one loudness (-18 LUFS). The human
  walks with the keyboard (space, arrows) and judges with 1 keep, 2 rework, 3 discard, N for a note, U to take a verdict back, Esc to end. A click on a place of the queue jumps there.
- Speakers are refused while a set runs on the master; then use headphones or wait.
- Afterwards read `hoerbank_urteile {seit, urteil: "ueberarbeiten", nur_aktuelle: true}`. Rework each with the rules
  above: measure, name the cause, change one to four knobs, save over the same preset. A changed preset counts as unheard
  again, so the next `nur_ungehoert: true` round brings exactly the reworked ones back.
- A discarded preset is hidden, not deleted.
