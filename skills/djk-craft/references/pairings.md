# Style pairings: a groove from one world, a language from another

A request like "play the reggae Mozart" or "techno Bach" names two worlds. One gives the body (tempo, drums, the role of the
bass, how the piece builds), the other gives the speech (which chords follow which, which figures the notes make, how long a
phrase is). A pairing gives you a measure for every decision: the groove tells you what must not move, the language tells you
what to say with the notes. Starting from nothing with no measure is what makes a first scene careful and neutral.

The patterns here are descriptions of musical idioms written as our own figures. None of them quotes a piece.

## Part one: how to resolve a pairing

1. **The first word is usually the groove, the second the language.** "Reggae Mozart": reggae is the groove, Mozart the
   language. "Dub techno Satie", "techno Bach": the same. If the order is reversed ("Mozart techno") or both words could be
   either, the one that names a genre with a card in `genres.md` or `genres-hard.md` is the groove.
2. **Take the groove from its genre card** (`genres.md`; G5 and G25 to G28 are in `genres-hard.md`): tempo, the drum block, the role of the bass, the build order and the
   tonal centre. The groove card decides what stays fixed: in G13 the bass starts on step 2 and leads, in G6 the kick and the
   one figure carry the track. Do not rewrite these to make room for the language.
3. **Take the language from the entry below:** the chord order, the figure, the phrase length. It replaces the harmony and the
   melodic figures of the groove card, not its drums or its bass role.
4. **Put the language into the part that carries the harmony in the groove card.** In reggae that is the skank, in dub techno
   the chord hit, in hypnotic techno the one figure. One part changes its notes; the others keep their lines.
5. **Keep the groove's tempo and the key of the card.** A language entry is written in one key, but the degrees move: change
   the scale, not the figure (`harmony.md`). If the groove card is minor and the language is major, take the relative or
   parallel minor and keep the language's cadence (a major dominant is a note outside the key: declare it with `// out-of-key:`).
6. **Say in one sentence what you took from each side**, for example: "From reggae I took the one drop at 74 BPM and the
   leading bass, from Mozart the Alberti figure and phrases of four plus four bars." Then play, and leave the verdict on the
   fit to the human's ear.
7. **An unknown name** (a composer or style not listed here): do what `genres.md` says for an artist: find the one element the
   name is known for (a figure, a harmony habit, a form) and add exactly that, say which element it is.
8. **Meters:** a cycle is one bar of four beats in this studio. A waltz or another three-beat language is written as one cycle
   with three steps and the project tempo set to four thirds of the waltz tempo (see Satie below). Say so, and check with `jam {}`
   or `proj_noten` that the period is what you wrote.

First word to groove card:

| First word | Card |
|---|---|
| Detroit, soulful techno | G1 |
| minimal | G2 |
| dub techno | G3 |
| acid | G4 |
| hard techno, hardgroove | G5 |
| raw, techno (no other word) | G6 |
| hypnotic | G27 |
| schranz | G25 |
| industrial | G7 |
| melodic, progressive | G8 |
| trance | G9 |
| rave, hoover | G26 |
| deep house | G10 |
| house | G11 |
| tech house | G19 |
| filter house, French house | G12 |
| reggae, roots | G13 |
| dub | G23 |
| dancehall | G31 |
| ska | G32 |
| drum and bass | G14 |

Genres added to `genres.md` later work the same way: the card is the groove.

## Part two: the languages

Each entry has the facts that make a language recognisable, one or two blocks that show the figure, and what to avoid. The
blocks are written to play on their own on one jam track; in a pairing you move them into the part named in rule 4. All blocks
evaluate without error and were played on a test instance (see Status).

Two things that the blocks do not say. **`clip` shortens the note on an instrument stream too**: a note sounds for `clip` times its step, on a jam track and on a live stream alike.
The short skank, the held bass notes and the held sub below therefore read as written. **Two blocks of an entry in different keys are alternatives, not
layers:** the two blocks of L5 (C whole-tone, Db major) and of L7 (E and A pentatonic) are not to be stacked.

### L1: Mozart

- **Alberti bass:** the left hand breaks a chord low, high, middle, high, in even eighths. It is the pulse and the harmony in one.
- **Periodic phrases:** four bars asking (ending on the dominant, a half cadence), four bars answering (ending on the tonic).
- **Cadences:** I - IV - V - I, and ii - V - I at the end of the answer. The dominant is often V7.
- **Ornaments:** an appoggiatura (a note above the chord note that leans and then resolves down a step, held longer than it
  looks) and a turn (upper neighbour, note, lower neighbour, note) before a cadence.
- **Form:** small and clear: statement, answer, no dissolving.

```strudel
// key: C:major
// bars: 8
// Alberti bass: low, high, middle, high in eighths. Bars: C F G G, then C Dm G7 C
note(cat(
  "c3 g3 e3 g3 c3 g3 e3 g3",
  "f2 c3 a2 c3 f2 c3 a2 c3",
  "g2 d3 b2 d3 g2 d3 b2 d3",
  "g2 d3 b2 d3 g2 d3 b2 d3",
  "c3 g3 e3 g3 c3 g3 e3 g3",
  "d3 a3 f3 a3 d3 a3 f3 a3",
  "g2 f3 b2 f3 g2 f3 b2 f3",
  "c3 g3 e3 g3 c3 ~ ~ ~"
)).clip(0.8).velocity(0.6)
```

```strudel
// key: C:major
// bars: 8
// The tune over it: four bars that ask (appoggiatura a5 to g5 in bar 4, a half cadence), four that answer (a turn in bar 7,
// then the tonic)
note(cat(
  "e5@3 d5 c5 d5 e5 g5",
  "a5@2 g5 f5 e5@2 d5@2",
  "d5@3 c5 b4 c5 d5 g5",
  "a5@2 g5@2 ~@4",
  "e5@3 d5 c5 d5 e5 g5",
  "f5@2 e5 d5 c5@2 d5@2",
  "g4 b4 d5 [e5 d5 c5 d5]@2 f5 e5 d5",
  "e5 d5 c5@6"
)).clip(0.9).velocity("0.8 0.6")
```

**Avoid:** a bass that starts on a different beat every bar (the figure must run unbroken), more than one ornament in a bar,
a cadence that is missing (a Mozart phrase that never lands is a different composer), a thick sustained pad under it.

### L2: Bach

- **Sequences through the circle of fifths:** a figure is repeated a step lower in the scale, so the roots fall a fifth and rise
  a fourth in turn (in A minor: A D G C F B E A).
- **Two voices that argue:** an upper line and a lower line, each with its own rhythm, never moving in lockstep. When one runs
  the other holds or walks.
- **Running sixteenths:** an unbroken stream of short notes, no rests, accents given by the shape of the line and not by
  velocity. Broken chords with a neighbour note are the usual stuff.
- **Harmony is a consequence of the lines:** each bar is a chord, the next bar is the next step of the sequence, no chord
  stays for more than a bar.
- **Form:** statement, sequence, cadence; a leading tone raised before the final chord (a note outside the minor key).

```strudel
// key: A:minor
// bars: 8
// upper voice: one bar of broken chord with neighbours in sixteenths, repeated a step lower: A D G C F B E A
n("0 2 4 2 1 3 5 3 2 4 6 4 3 5 4 2").add(n("<0 -4 -1 -5 -2 -6 -3 -7>")).scale("A4:minor").clip(0.8)
```

```strudel
// key: A:minor
// bars: 8
// lower voice: slower, a broken root, fifth and third in eighths, the same roots as the upper voice a bar for bar
n("0 ~ 4 ~ 2 ~ 4 ~").add(n("<0 -4 -1 -5 -2 -6 -3 -7>")).scale("A2:minor").clip(0.9).velocity(0.7)
```

**Avoid:** an even drum-machine accent on the sixteenths (the line is the accent), a long pad, and a harmony part that
doubles the bass: the two voices are the harmony. Do not move all voices in the same rhythm.

### L3: Beethoven

- **A short motif, driven:** a cell of three to five notes with a clear rhythm is repeated on every step of the harmony, on
  rising or falling degrees, until the whole section is made of it.
- **Accents against the beat:** a sforzando falls on a weak note, so the motif pushes instead of walking.
- **Sudden dynamics:** a bar at the quietest level directly after a loud one, with no ramp. Silence counts as a dynamic: a rest
  after the motif.
- **Harmony in big steps:** tonic, a rise through the scale, the dominant held, the tonic back with force.
- **Form:** development over statement: the motif is the material, nothing new enters.

```strudel
// key: C:minor
// bars: 8
// the motif (long, up a third, a step back, long, lower long) on the degrees 0 1 2 3 4 3 4 0; the accent sits on the fourth note;
// bars 5 and 6 drop to half level at once
n("0@2 2 1 0@2 -1@2").add(n("<0 1 2 3 4 3 4 0>")).scale("C4:minor").velocity("0.45 0.45 0.45 0.45 1 0.45 0.45 0.45").gain("<1 1 1 1 0.5 0.5 1 1>").clip(0.85)
```

```strudel
// key: C:minor
// bars: 8
// the roots under it, one note a bar, held
n("<0 1 2 3 4 3 4 0>").scale("C2:minor").clip(1).velocity("<0.8 0.8 0.8 0.8 0.5 0.5 0.9 1>")
```

**Avoid:** a smooth crescendo made by a fader ride (the language is the step), a second tune, and ornaments. The material is
the motif; if it needs a countermelody, the motif is too long.

### L4: Chopin

- **Broad left hand:** an arpeggio over two octaves, bass note first, then up through fifth and third and back; one chord a bar.
- **Singing right hand:** a long melody, slow chords change underneath, ornamented ends of phrases.
- **Rubato:** the right hand is a little late against the left in some notes and not in others. Written here as small late
  offsets on single steps; the left hand keeps the time.
- **Chromatic passing notes:** a step between two scale notes on the way down or up, never as a held tone.
- **Harmony:** I, vi, IV, V7 and back, with the dominant seventh carrying the lift before the end.

```strudel
// key: Eb:major
// bars: 8
// left hand: bass, fifth, then up to the third and back, eight eighths, held by the clip: Eb Cm Ab Bb7, Eb Ab Bb7 Eb
note(cat(
  "eb2 bb2 eb3 g3 bb3 g3 eb3 bb2",
  "c2 g2 c3 eb3 g3 eb3 c3 g2",
  "ab1 eb2 ab2 c3 eb3 c3 ab2 eb2",
  "bb1 f2 bb2 d3 ab3 f3 d3 f2",
  "eb2 bb2 eb3 g3 bb3 g3 eb3 bb2",
  "ab1 eb2 ab2 c3 eb3 c3 ab2 eb2",
  "bb1 f2 bb2 d3 ab3 f3 d3 f2",
  "eb2 bb2 eb3 g3 bb3 ~ ~ ~"
)).clip(1).velocity(0.55)
```

```strudel
// key: Eb:major
// bars: 8
// out-of-key: 2
// right hand: a long line; e in bar 3 and gb in bar 7 are chromatic passing notes (declared); a few notes arrive late
note(cat(
  "bb4@2 eb5@3 d5 eb5@2",
  "g5@3 f5 eb5 d5 c5@2",
  "ab5@2 g5 f5 e5 eb5@2 c5",
  "f5@3 d5 bb4@2 ab4 f4",
  "bb4 eb5 g5@2 bb5@2 g5 eb5",
  "c6@3 bb5 ab5@2 f5@2",
  "d6@2 c6 bb5 ab5 gb5 f5@2",
  "g5 f5 eb5@6"
)).late("0 0.01 0 0.03 0 0.02 0 0.04").clip(0.95).velocity("0.7 0.55")
```

**Avoid:** a rigid grid on both hands (the whole piece late is not rubato, it is slow), chromatic notes on strong beats, a
bass that stops moving, and block chords instead of the arpeggio.

### L5: Debussy

- **Colour, not function:** whole-tone and pentatonic scales, so that no note pulls to a tonic.
- **Parallel chords:** a chord shape moved up or down whole steps with no regard for the key, each chord a colour.
- **No cadence:** phrases end by fading on a held chord, not by a dominant. The harmony never arrives.
- **Free rhythm, soft attacks:** few accents, notes overlap, the pulse is hidden.
- **Form:** a mood in a few layers that drifts; repeat with a change of colour instead of a development.

```strudel
// key: C:major
// bars: 8
// out-of-key: 16
// whole-tone drift in two layers: a sparse line with uneven rests and note lengths that overlap, and a slow pair of held notes
// that moves every two bars; no note is repeated as a pattern, C (the tonic of the C major reference) is left out, and the last bar fades on
// a held tone; F#, G# and A# are the whole-tone notes that lie outside C major, so some of the events are declared
stack(
  n("<[~ 2@3 ~ 4 ~@2 3] [~@2 4@2 3 ~@3] [1@3 ~@2 2] [~ 3 ~@3 5@3] [4@2 ~@2 2@3] [~@3 1 3@2 ~] [5@4 ~@2 4@2] [3@2 ~ 2@5]>").scale("C4:whole:tone").clip(1.6).velocity("0.5 0.4 0.45"),
  n("<[1,3] [2,4] [3,5] [2,4]>/2").scale("C3:whole:tone").clip(1.3).velocity(0.35)
)
```

```strudel
// key: Db:major
// bars: 8
// out-of-key: 6
// parallel major chords: four steps down by a whole step, four steps up, and the last chord is not the tonic (no cadence)
note("<[db4,f4,ab4] [c4,e4,g4] [bb3,d4,f4] [ab3,c4,eb4] [db4,f4,ab4] [eb4,g4,bb4] [f4,a4,c5] [eb4,g4,bb4]>").clip(1).velocity(0.5)
```

**Avoid:** a dominant chord, a regular kick or snare (a pairing keeps the groove card's drums but plays them far quieter and
sparser), bright attacks, and an even rhythm that makes the whole-tone scale sound like a toy.

### L6: Satie

- **A slow waltz bass:** a low note on the first beat and a chord after it on the second and third beats. The pulse is
  the same every bar and never changes.
- **Modal, not tonal:** two chords alternate over long stretches, in a mode (dorian or lydian), no leading tone.
- **Bare:** three-note chords, one tune note a bar or two, long rests.
- **Four-bar phrases** that repeat with only the top note changed.
- **Tempo:** slow, around 54 to 72 waltz beats a minute, so 72 to 96 BPM in the project. See rule 8 for how a three-beat bar is written here.

```strudel
// key: D:dorian
// bars: 8
// a waltz bar is one cycle with three steps: bass, chord, chord. Set the project tempo to four thirds of the waltz tempo
// (66 waltz beats a minute: project tempo 88).
// Dm and G in turn, two bars each; the last two bars swap, so the phrase ends on Dm
stack(
  note("<d2!2 g2!2 d2!2 g2 d2>").struct("x ~ ~").clip(1).velocity(0.6),
  note("<[a3,c4,e4]!2 [d4,g4,b4]!2 [a3,c4,e4]!2 [d4,g4,b4] [a3,c4,e4]>").struct("~ x x").clip(0.6).velocity(0.45)
)
```

```strudel
// key: D:dorian
// bars: 8
// the tune: one or two notes a bar, stepwise, and a rest; only the last bar of each four changes
note(cat(
  "a4@2 g4", "f4@3", "g4@2 f4", "e4@3",
  "a4@2 g4", "f4@3", "g4@2 b4", "a4@3"
)).clip(0.9).velocity(0.5)
```

**Avoid:** a groove in the drums (a waltz bass is the pulse, so a kick on every beat of a grid of four fights it), more than
three notes in a chord, a leading tone, and a tune that moves in leaps.

### L7: Steve Reich and Philip Glass

- **Short cells:** a figure of six to twelve notes repeated without change in rhythm or notes.
- **Phasing (Reich):** two copies of the same cell, one a little faster, drift out of step and return to unison.
- **Additive figures (Glass):** the cell grows or shrinks by one note from bar to bar (3 + 3 + 2, then 4 + 4, then 5 + 3).
- **Static harmony:** one chord, or a slow change every eight bars or more; the change is in the rhythm, not in the notes.
- **Form:** a process that runs from its start to its end, and the listener hears the process.

```strudel
// key: E:minor pentatonic
// bars: 8
// phasing: the same eight-note cell at 16 events a bar and at 15 events a bar; they drift and meet again after eight bars
stack(
  n("{0 2 4 2 3 0 4 2}%16").scale("E4:minor:pentatonic").clip(0.6).velocity(0.6),
  n("{0 2 4 2 3 0 4 2}%15").scale("E5:minor:pentatonic").clip(0.6).velocity(0.5)
)
```

```strudel
// key: A:minor pentatonic
// bars: 8
// additive: the cell grows by one note a bar (2, 3, 4, 5, 6, 7 notes) and shrinks back; the notes never leave the pentatonic
n(cat(
  "[0 2]@2 [0 2]@2 [0 2]@2 [0 2]@2",
  "[0 2 4]@3 [0 2 4]@3 [0 2]@2",
  "[0 2 4 2]@4 [0 2 4 2]@4",
  "[0 2 4 2 0]@5 [0 2 4]@3",
  "[0 2 4 2 0 -1]@6 [0 2]@2",
  "[0 2 4 2 0 -1 -3]@7 0",
  "[0 2 4 2]@4 [0 2 4 2]@4",
  "[0 2]@2 [0 2]@2 [0 2]@2 [0 2]@2"
)).scale("A3:minor:pentatonic").clip(0.55).velocity(0.6)
```

**Avoid:** adding a chord progression, a melody over the cell, humanised velocities (an even touch is the sound), and changing
two things at once: phasing needs one cell and one drift.

### L8: Morricone

- **A lone melody:** one line with a lot of air, wide intervals (a sixth, a seventh, an octave), long notes, a rest after
  the high note.
- **A drone:** one bass note and its fifth held for whole bars, no chord changes.
- **A gallop:** the low note repeated in long-short-short, a horse, steady and never varied.
- **Mode with a bite:** phrygian dominant (a flat second and a major third), or minor with a raised third at the cadence.
- **Form:** a long tune, a pause, the same tune a step higher; space and echo are part of the writing.

```strudel
// key: E:phrygian dominant
// bars: 1
// the drone, held a whole bar, and the gallop on the low note (it repeats every bar: it never varies)
stack(
  note("[e2,b2]").clip(1).velocity(0.5),
  note("e2").struct("[x [x x]]*4").clip(0.5).velocity("0.7 0.5 0.45")
)
```

```strudel
// key: E:phrygian dominant
// bars: 8
// the lone line: wide leaps (an octave, a sixth, a seventh) with air in between
n(cat(
  "0@6 ~@2", "7@4 5@2 ~@2", "4@2 3@2 2@2 ~@2", "0@5 ~@3",
  "0@2 6@6", "7@4 4@2 ~@2", "5@2 4@2 3 2 1@2", "0@6 ~@2"
)).scale("E4:phrygian:dominant").clip(0.95).velocity(0.8)
```

**Avoid:** a second melody, a changing bass, a busy hat; every sound sits in a lot of echo, nothing fills the space. A copy of
a known whistled tune is not an idiom: write your own line from wide leaps.

## Part three: worked pairings

### Reggae Mozart

Groove: G13 at 74 BPM in G minor. Language: L1.

- Drums: the one drop block of G13 unchanged. The bass: the G13 block, which starts on step 2 and leads.
- The Alberti figure replaces the skank and the bubble: the four notes of the figure (low, high, middle, high) fall on the
  four offbeat eighths of the bar, so the figure is a skank with a tune in it. The figure is short, clip about 0.3.
- Phrases: four plus four bars, with the half cadence at the end of bar 4 and the cadence at the end of bar 8. The dominant is
  a D major chord, so its third (f#) is outside G minor and is declared.
- Say: "From reggae I took the one drop and the leading bass, from Mozart the Alberti figure on the offbeat and the phrases
  of four plus four."

```strudel
// key: G:minor
// bars: 8
// out-of-key: 3
// the Alberti skank: root, fifth, third, fifth, one note per offbeat eighth. Bars 1 to 4: Gm Gm Cm and Cm with D in its last
// half (half cadence); bars 5 to 8: Gm Gm Cm and D (the cadence leads back to the one drop). The f# is outside G minor
note(cat(
  "~ ~ g3 ~ ~ ~ d4 ~ ~ ~ bb3 ~ ~ ~ d4 ~",
  "~ ~ g3 ~ ~ ~ d4 ~ ~ ~ bb3 ~ ~ ~ d4 ~",
  "~ ~ c4 ~ ~ ~ g4 ~ ~ ~ eb4 ~ ~ ~ g4 ~",
  "~ ~ c4 ~ ~ ~ g4 ~ ~ ~ d4 ~ ~ ~ f#4 ~",
  "~ ~ g3 ~ ~ ~ d4 ~ ~ ~ bb3 ~ ~ ~ d4 ~",
  "~ ~ g3 ~ ~ ~ d4 ~ ~ ~ bb3 ~ ~ ~ d4 ~",
  "~ ~ c4 ~ ~ ~ g4 ~ ~ ~ eb4 ~ ~ ~ g4 ~",
  "~ ~ d4 ~ ~ ~ f#4 ~ ~ ~ a4 ~ ~ ~ f#4 ~"
)).clip(0.3).gain(0.8)
```

**A theme with a development** (when the human asks you to compose, "be the reggae Mozart"). Dub carries a written subject
better than any techno card. The recipe is not tied to dub: it works wherever a groove leaves room for a line. What carried
in one session at 80 BPM in G minor, in place of the short Alberti phrase above:

- **One subject, 16 bars, in the lead register.** Lead, never on the one: every phrase starts on the "and" of 1. Plenty of
  rests: a subject that fills every bar is the thing that annoys after two minutes.
- **Two 8-bar halves.** The first states (rise to the 5th, fall home, cadence on the iv); the second starts on the iv, climbs
  a third higher and works back down. Same motif, bigger arc.
- **Register is the development.** A second voice doubles the subject an octave lower and enters only in the second half:
  same notes, other register, no new material. It is the cheapest and clearest development there is.
- **Put the form on the subject's own grid.** A 16-bar subject needs a phrase start (bar 1 of every 16) as the `spur`
  anchor; a break landing mid-phrase reads as an accident. The break is the subject alone: drums, bass, shaker and
  percussion out, subject plus its octave plus the skank.
- **Check:** the subject on its track should sit 2 to 6 dB under the bass, not 10 (one session; the bass leads in G13). A
  subject too quiet to follow is heard as "another layer", not as the tune. When the human then calls the melody too
  present or tiring, rest it (`motion.md` M19) rather than writing a longer one.

### Minimal Mozart

Groove: G2 at 126 BPM in G minor. Language: L1, reduced to one cell ("simplified complexity": the shape stays recognisable,
the execution is a cell).

- Drums and bass: the G2 blocks unchanged (the kick on steps 1, 5, 9 and 13, a very short bass figure). The cell is a part of
  its own, high, so it never shares a step with a low note.
- **The cell is the falling half-tone of Mozart's phrases, chopped.** Eb, D, D: a half-step down and a repeat of the lower
  note, on the 16th grid, with rests around it. It asks in bar 1 (it ends on D, the dominant of G minor) and answers in bar 2
  with one tonic note, G. Every two bars, so the cell is a statement and the rest is air.
- It stood in G minor already when the human asked for "Mozart, minimal". No transposition was needed: when the piece is in
  another key, change the scale of the block, not the figure.
- Short notes: the 16th grid with rests around each note, as written. `clip` would shorten them further, on a stream as on a
  jam track; the card does not need it.
- Say: "From minimal I took the clicky kick and the bare frame at 126, from Mozart one falling half-tone cell every two bars,
  asking and answering."
- **Check:** `schritte` (or `strudel` with `pruefen: true`) shows the cell's steps against the kick's; the cell sits above c3 and
  on none of the kick's steps. A cell that is heard in every bar becomes a hook that wears out: rest it for a block when it is
  due (`djk-live`, the counter, `motion.md` M19).

```strudel
// key: G:minor
// bars: 2
// the cell: eb5 d5 on steps 6 and 7, d5 on step 11 (asks, ends on the dominant); bar 2 answers with g4 on step 11, the rest is air
note(cat(
  "~ ~ ~ ~ ~ eb5 d5 ~ ~ ~ d5 ~ ~ ~ ~ ~",
  "~ ~ ~ ~ ~ ~ ~ ~ ~ ~ g4 ~ ~ ~ ~ ~"
)).velocity("0.8")
```

### Techno Bach

Groove: G6 in F minor, 132 BPM. Language: L2.

- Drums: the G6 block unchanged.
- The one figure of G6 is the part that carries the harmony, so it is replaced by the running sixteenths of Bach: a
  broken-chord figure with gaps, so it stays a figure and not a lead. It moves two bars at a time along the circle of
  fifths: F, B flat, E flat, A flat in turn. No second part is added.
- Keep one voice. Two voices would be Bach, but G6 says the repetition is the lead.
- Say: "From techno I took the kick, hats and the one figure at 132, from Bach the sequence through the fifths and the running
  sixteenths."

```strudel
// key: F:minor
// bars: 8
// the figure in sixteenths with gaps, two bars on each root of the circle of fifths: F, Bb, Eb, Ab
n("0 2 4 2 ~ 1 3 1 0 2 4 2 ~ 3 1 ~").add(n("<0 0 -4 -4 -1 -1 -5 -5>")).scale("F3:minor").clip(0.6).velocity("0.8 0.5 0.6 0.5")
```

### Dub techno Satie

Groove: G3 in A minor, 120 BPM. Language: L6, in the mode dorian.

- Drums: the G3 block with the kick and hat softer. The sub: the G3 sub note, slow, as the waltz bass: one note, then the
  chord after it.
- The chord hit is Satie's: a bare three-note chord, two chords in turn (i and IV, with the dorian sixth in the IV), two bars
  each. No fills in the chord; the echo of G3 gives the length.
- The meter stays four beats: the sub sits on the one, the chord on the offbeat eighths of beats 1 and 3 (steps 3 and 11, as in
  G3). This keeps Satie's order, bass first and the chord after it, in a four-beat bar; it is not a waltz and need not be.
- Say: "From dub techno I took the soft kick, the echo on the chord and the slow sub, from Satie two bare chords in dorian and
  the order bass, then chord."

```strudel
// key: A:dorian
// bars: 8
// the chord hits after the sub: Am and D in turn, two bars each, short for the echo to make the tail
note("<[a3,c4,e4]!2 [d4,f#4,a4]!2 [a3,c4,e4]!2 [d4,f#4,a4] [a3,c4,e4]>").struct("~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~").clip(0.25)
```

```strudel
// key: A:dorian
// bars: 8
// the sub, one note on the one, held, on the roots of the two chords
n("<0!2 3!2 0!2 3 0>").scale("A1:dorian").clip(1).struct("x ~ ~ ~")
```

### Techno jazz

Groove: G6 on its raw side (no tempo of its own) at 140 BPM, the hard kick in front. Language: jazz as colour and rhythm, not as a solo, in F dorian.

- **Groove side:** straight four-on-the-floor kick, a plain offbeat hat, no swing on the kick, no half time, no bass note on a
  kick step.
- **Language side:** rootless four-note chords with one moving semitone (`harmony.md` H31), comping on the offbeats (H32),
  walking moved off the kick (`bass.md` B19), a two-bar lead that asks and then lands on the root, toms that answer.
- Say: "From techno I took the hard kick and the block form at 140, from jazz the rootless chords, the walking bass and the
  question and answer."

**Block plan**, 16 bars each (about 27 seconds at 140), one change per block:

| Block | Change |
|---|---|
| 1 | kick and hat |
| 2 | the walking bass comes in |
| 3 | the chords come in, filtered half open |
| 4 | the lead comes in |
| 5 | the bass swaps to the root and fifth figure (B20) |
| 6 | the toms take the lead's place; a tom run in bar 16 announces the break |
| 7 | the bass leaves for the first 8 bars; kick, chords and toms stay |
| 8 | the walking bass is back |

**The set** (kick and hat, toms, bass, chords, lead):

```strudel
// kit
// bars: 1
s("[bd hh] [bd hh] [bd hh] [bd hh]").velocity("[1 0.6]*4")
```

```strudel
// kit
// bars: 2
// from block 6, on a second kit track in the lead's place: low tom against the kick, high tom answers at the end of the bar
s("<[~ ~ lt ~ ~ lt ~ ~ ~ lt ~ ~ ~ ht ht ~] [~ ~ lt ~ ~ lt ~ ~ ~ lt ~ ~ ~ ~ ht ht]>").velocity("0.7")
```

```strudel
// key: F:dorian
// bars: 2
// out-of-key: 2
note("<[~@2 f2@2 ~@2 ab1@2 ~@2 c2@2 ~@2 a1@2] [~@2 bb1@2 ~@2 d2@2 ~@2 f2@2 ~@2 e2@2]>").clip(0.9)
```

```strudel
// key: F:dorian
// bars: 2
// Fm9 (ab c eb g) and Bb13 (ab c d g): eb moves to d
note("<[ab3,c4,eb4,g4] [ab3,c4,d4,g4]>").struct("~ ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~").clip(0.9).velocity("0.7")
```

```strudel
// key: F:dorian
// bars: 2
// bar 1 asks and stays open on g, bar 2 lands on f, in the gap between the two chord hits
note("<[~@9 c5 eb5 g4 ~@4] [~@9 eb5 c5 f4 ~@4]>").clip(0.8).velocity("0.7")
```

**Check:** read every bass step against 1, 5, 9, 13; count the changes per block (one). No pad is needed; if one comes, it stays
low and under the chords.

Source: the voicings are those of H31; the figures and the block plan are our own derivation (starting values, not sourced).
Not played in the studio; the blocks are evaluated only.

### Disco over a hard kick

Groove: G6 at 140 BPM with the kick unchanged: not softer, not lower, not muted. Language: disco as a grid above it, in F
dorian.

- **Groove side:** the hard kick stays in front for every block; the disco colour comes from the upper middle (chuck, chords,
  clap, open hat), not from more sub.
- **Language side:** clap on beats 2 and 4, open hat on the offbeat, a muted chuck, short seventh and thirteenth chords,
  an octave bass between the kicks, and one filter move as the arrangement. Long string beds stay out: at this tempo
  the original sustains fight the kick and the bass.
- Say: "From techno I kept the kick at 140, from disco the clap on two and four, the octave bass, short seventh chords and
  the filter."

**Block plan**, 16 bars each, one change per block:

| Block | Change |
|---|---|
| 1 | kick and hat |
| 2 | the octave bass comes in |
| 3 | the clap joins the kit: the moment it becomes disco |
| 4 | the chords come in behind a closed filter, which opens over bars 9 to 16 |
| 5 | the chuck comes in, filter fully open on the one |
| 6 | the chords leave; clap, chuck and bass carry; a clap run in bar 16 announces the next block |
| 7 | the chords are back |
| 8 | the filter closes over the 16 bars, back towards techno |

**The set** (kick and hats, then kit with clap, bass, chords, chuck):

```strudel
// kit
// bars: 1
s("[bd ~ oh ~]*4").velocity("[1 0.6]*4")
```

```strudel
// kit
// bars: 1
// from block 3: the clap on steps 5 and 13
s("[bd ~ oh ~] [[bd,cp] ~ oh ~] [bd ~ oh ~] [[bd,cp] ~ oh ~]").velocity("[1 0.6]*4")
```

```strudel
// key: F:dorian
// bars: 1
note("~@2 f1@2 ~@2 f2@2 ~@2 f1@2 ~@2 f2@2").clip(0.8)
```

```strudel
// key: F:dorian
// bars: 2
// Fm7 and Bb13 without roots, hits on steps 4, 11 and 15
note("<[ab3,c4,eb4] [ab3,d4,g4]>").struct("~ ~ ~ x ~ ~ ~ ~ ~ ~ x ~ ~ ~ x ~").clip(0.9).velocity("0.7")
```

```strudel
// key: F:dorian
// bars: 1
// the chuck: one very short muted tone on the last sixteenth of each beat
note("[~ ~ ~ c4]*4").clip(0.6).velocity("0.6 0.45")
```

**The filter:** on a chord instrument with a cutoff knob (`knobs.md`), one move per block, about 300 Hz to 9 kHz over 8 bars,
fully open on the one of the next block; the close in block 8 takes all 16 bars (starting values, not sourced). Besides the
filter, at most one echo throw on the last chord of a block.

**Check:** the bass never on 1, 5, 9, 13; the clap only on 5 and 13; `pegel`: kick on top of chords and chuck.

Source: Butler 2006, the 5/13 handclap as the disco backbeat that techno tends to avoid; Snoman 2025, house drum frame and
the disco-style bass that disco house borrows (walking or minor pentatonic); Rodgers 2011, lecture on chucking and seventh
to thirteenth chords. The octave figure (after B6), the other figures and the block plan are our own derivation (starting
values, not sourced). Not played in the studio; the blocks are evaluated only.

## Status

Written from the conventions of the idioms; every block evaluates, closes without a seam and stays inside its declared key (or declares
the notes outside it). Every block except those of "Techno jazz" and "Disco over a hard kick" was also
played on a test instance (streams 1 drums, 2 bass, 3 melody, at the tempo of the card where one is named: 88, 74, 132, 120 BPM) and
measured: no error, no `hinweise`, level on every stream (peaks between -1 and -10 dB on the generator level, none more than 9 dB from the
other streams of its card, the sub of the Satie pairing being the loudest). The Minimal Mozart block was played by an agent in a live session
(one cell, G minor, 126 to 130 BPM) and not again on the test instance. Not heard by a human: what the pairings sound like is for the
human's ear, and the first one played may need its velocities and lengths adjusted.
