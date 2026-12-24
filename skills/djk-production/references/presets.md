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

## Breeding new presets from kept ones (first round 2026-12-22)

The cheapest source of good new presets is the set the human already kept. What grips them is personal taste, so aim for
breadth, not for a favourite.

The studio does this by itself: BREED in the PRESETS section of the browser, or
`hoerbank {aktion: "zucht", graph: "synth-greif", anzahl: 8}` (without `graph` it lists the instruments that have enough kept
presets). It takes the kept presets as parents, applies every rule below, and puts the children on the bench as drafts; another
call gives other crosses. A run takes some 10 seconds to two minutes. A run has a time limit of a little under four minutes: a
heavy synth then gives the sounds it has finished and says that the time was up (`timed_out`). Samplers cannot be bred.
Drum instruments and effects can, with their own measures (below the list). What the rules are for instruments that play notes:

- **Cross two kept presets of the same graph**, knob by knob at random or whole knob groups (oscillator, filter,
  envelopes). Of 160 sounds per way on a poly and a mono synth, this many were clean, new and different from each other:
  random knobs 3 and 3, small changes to one preset 9 and 12, knob mix 92 and 37, group mix 56 and 22.
- **Keep selectors on their stops.** A mixed value between two stops is a sound nobody chose.
- **Sort by measuring, not by taste:** crest, share below 38 Hz, DC, harmonicity and brightness stay inside the range of
  the kept presets of that graph.
- **New means far enough away:** the distance to every kept preset and to every new one is at least the median distance
  between neighbours among the kept ones. Without this stop you collect near-doubles.
- **At least eight parents.** With five the round gave one new sound: build base sounds first.
- **Set the level before you save.** The library has one rule: -21.4 LUFS on two held notes (C3, C4), an eight-note chord at
  full velocity below -3 dBFS, set with the volume knob. BREED does it. The bench plays everything at one loudness and hides a
  preset that is 10 dB louder or quieter than its neighbours.
- **Hold the chord too.** The rule hears it for one second; a pad that swells passes and clips under a key that stays down, and
  a sound that is fine there can clip with the chord lower or higher. BREED holds it in three positions: as written for 8 s, an
  octave lower for 16 s, three semitones higher for 30 s. A pitched child is turned down until each stays at -1 dBFS or less, or
  dropped. Three positions are not all of them: another chord or a longer hold can still peak higher.
- **Two kinds have equal rights:** sounds that stand for themselves (a piano, a mallet) and sounds made to be moved in time.
  Do not measure one by the other.
- **Once a way has proved itself, let the human hear a sample:** the ones furthest from the parents and a few ordinary ones,
  not the whole batch.
- **Save every knob**, also those on their start value, or the preset changes when a start value changes.

**Drum instruments** (the graphs of the role Drums). A held note says nothing about a kit, so every sound of the kit is struck
and measured by itself: time to the attack, decay, brightness, share of noise, crest, level within the kit, and for the low
ones the pitch of the body and how far it falls. A child is usable when every sound stays inside what the kept kits do (with a
little room) and no two sounds turn into one; a graph of one sound is also held to the levels of the kept ones (6 dB of
room). It is a copy when the distance over all sounds (kick, snare and closed hat count twice) to everything that exists stays
under the median distance between neighbours among the kept ones, or when only one sound of an existing kit is another one, or
when only one knob section of the panel differs and fewer than three sounds are others. The level is
set on the drum pattern with the master level. At least eight kept presets are needed here too: the 909 and 808 kits have
them in the factory set once they are rated on the bench; the single drum sounds have one to four.

**Effects** (Cypher EQ, Comp, Saturation and the effect graphs; the Hall cannot be heard on the bench):
`zucht {graph: "eq" | "komp" | "saett" | "fx-echo" ...}`. There is no note: every child is rendered over a kick, a sub line, a
groove, chords and a quiet take and compared with the dry signal. Most effects have two to six kept presets, so:

- **Eight or more kept:** two are crossed, coupled controls (an eq band, a selector and the knob it switches on) as one piece.
- **Fewer:** one kept preset is **varied**, two to four controls move. The answer says `weise: "vary"` and the draft text says
  "Variation of ...". Tell the human that these are variations of one preset and no crosses.
- **Refused, whatever the parents do:** no material changes by 1 dB (inaudible), a material more than 4.5 LU louder or 7 LU
  quieter than dry or the mean outside -4 to +1.5 LU (level jump), more than 4.5 dB of the low end gone on kick or sub, a tail
  that rises or lasts over 8 s, a peak above +0.5 dBFS. Crest and envelope stay near the parents.
- **Level:** eq and saturation by their output, the compressor by makeup, a graph by its Output knob; a graph with only a mix
  knob keeps the level its knobs give.
- Many kept presets would not pass these rules themselves (a chorus or a big room takes more than 4.5 dB off the kick), so
  their variations are often few.

## Movement in time, stored in the preset

In electronic music a sound comes alive when a parameter moves with the bar. A Baukasten preset can carry that itself: the
field `modulation` holds slots `{quelle, ziel, tiefe, glatt}` with the bar-locked source `takt:<beats>:<form>` (`sinus`,
`dreieck`, `saege`, `quadrat`); it follows the tempo of the project. Five patterns the human kept (depth times the factor):

| Pattern | Slots |
|---|---|
| Dotted, against the beat | `takt:0.75:saege` x -1 |
| Offbeat, opens towards the end of the beat | `takt:1:saege` x 1 |
| Eighths, open and closed | `takt:0.5:quadrat` x -1 |
| Cross | `takt:0.75:quadrat` x 0.6 and `takt:2:dreieck` x 0.8 |
| Ride, slow arc with a short pulse | `takt:8:dreieck` x 1.2 and `takt:0.5:saege` x -0.5 |

- **Target:** the filter cutoff carries most sounds (35 of 40 measured), the FM index on an FM synth, the wave position on a
  wavetable synth. Point a slot at every filter the graph can switch to.
- **Depth is measured per sound, not fixed.** The kept ones changed the timbre by about 3 to 8 dB per band and step while the
  level moved by less than 2 dB. The depths that gave this lay between 0.12 and 1.0.
- **A preset's list replaces the graph's own list.** If the graph file has slots, copy them into the preset first.
- **A block without voices** (three-band, delay, reverb) needs `ebene: "szene"` in the slot.

## The listening bench

Never play presets one by one and ask "next" for each: that costs the human's time and your tokens. Use the bench:

- `hoerbank {aktion: "start", filter: {...} | ids: [...], nur_ungehoert: true, ausgang: "lautsprecher" | "kopfhoerer"}`
  queues the presets and plays each as a loop of a phrase in its genre and role (a drum kit: four bars that strike every
  sound of it, taken from the notes of its graph), at one loudness (-18 LUFS). A drum kit is only turned up or down, never
  limited: it goes no higher than the true peak ceiling of -1 dBFS allows, so a peaky kit plays quieter than the rest. The human
  walks with the keyboard (space, arrows) and judges with 1 keep, 2 rework, 3 discard, N for a note, U to take a verdict back, Esc to end. A click on a place of the queue jumps there.
- An effect preset (Cypher EQ, Comp, Saturation, an effect graph; not the Hall) plays four bars of a material chosen from
  its kind and name (groove, bass, chords, kick, vowel lead, sub bass), and the human switches **D** between the material dry
  and through the effect. The loop keeps running, and both sides are equally loud; the card says what the preset does to the
  level by itself. Say "press D" and ask about the difference, not about the level.
- Drafts of effects go on the bench like any draft: `entwurf` with `geraet: "eq" | "komp" | "saett"` and `werte` by
  parameter name (numbers, choices, true or false), or with a `graph` for an effect graph.
- Speakers are refused while a set runs on the master; then use headphones or wait.
- Afterwards read `hoerbank_urteile {seit, urteil: "ueberarbeiten", nur_aktuelle: true}`. Rework each with the rules
  above: measure, name the cause, change one to four knobs, save over the same preset. A changed preset counts as unheard
  again, so the next `nur_ungehoert: true` round brings exactly the reworked ones back.
- A discarded preset is hidden, not deleted.
- There is one key for the human: LISTENING BENCH in the PRESETS section of the browser. With "unheard only" (on by default) it
  plays the new drafts first, then the presets without a verdict; a queue you started is joined as it is. Do not leave a queue
  stopped (the first sound stays silent until Space, and the human thinks it is broken), and never change one while they listen.
