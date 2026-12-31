# Funk, disco and pop played by a band

Two cards in the form of `genres.md`: G34 is funk and disco, G35 is a short card for pop with a band (G17 has the four-chord
song). Every pattern is written by us as an idiom; none is taken from a record. Play them like players: see "Players" in
`genres-reggae.md`.

## G34: Funk and disco

**When:** "funk", "funky", "disco", "nu disco", "a band groove", "a slap bass", "a chicken scratch guitar", or house that
should sound played.

**The default** is own practice in this studio: after a first disco version with string lines the human asked for less kitsch
and more funk. So: **bass on the one, a dry muted guitar, short brass stabs, no strings.** Start there.
Strings are the exception, only when asked for (see "The exception").

- Tempo: funk 100 to 116 BPM, disco 116 to 128, nu disco 110 to 124. The blocks below work at 116.
- Swing: disco straight; funk sixteenths at 54 to 56 % (`.swingBy(0.08, 8)` is 54 %), on every part alike.
- Key: funk often one chord (dorian or a seventh chord); disco a short loop of seventh chords.
- Tonal centre: the bass. The guitar is percussion, the horns answer. Elements: kit with ghost notes, electric bass, muted guitar, horn stabs; for disco also
  four kicks, clap, open hat.
- Studio presets: guitar `werk:baukasten/synth-backline-rubber-chop` or `werk:baukasten/saite-karplus-dry-scratch`, bass
  `werk:baukasten/synth-backline-round-finger`, horns `werk:baukasten/synth-brass-section-skank-sparks`, kit `werk:baukasten/drums-808-tight-funk`, `werk:baukasten/drums-909-house-classic`
  or `werk:baukasten/drums-loft-dry-backbeat`. The band presets are measured offline, not yet heard by a person.

**Play**, the funk frame:

```strudel
// kit
// bars: 2
// the kick dances around 2 and 4; quiet ghost snares between the backbeats; bar 2 answers with another kick and a tom pickup
stack(
  s("<[bd ~ ~ bd ~ ~ bd ~ bd ~ bd ~ ~ bd ~ ~] [bd ~ ~ bd ~ ~ ~ ~ ~ ~ bd ~ ~ bd ~ ~]>").velocity(0.9),
  s("~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~").velocity(0.9),
  s("<[~ ~ sd ~ ~ ~ ~ sd ~ sd ~ ~ ~ ~ sd ~] [~ ~ sd ~ ~ ~ ~ sd ~ sd ~ ~ ~ ~ ~ ~]>").velocity(0.28),
  s("<hh*16 [hh*4 hh*4 hh*4 [hh hh ~ ~]]>").velocity("[0.6 0.25 0.45 0.25]*4"),
  s("<~ [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ mt lt]>").velocity(0.55)
).swingBy(0.08, 8)
```

```strudel
// key: E:dorian
// bars: 4
// the one is loud in every bar, holes follow it; the ghosts are their own quiet line; bar 4 climbs and leads back
stack(
  note(cat(
    "e1@2 ~@4 g1 ~ e1 ~ b1 ~ d2 ~ e2@2",
    "e1@2 ~@4 g1 ~ a1 ~ ~ b1 ~@4",
    "e1@2 ~@4 g1 ~ e1 ~ b1 ~ d2 ~ e2@2",
    "e1@2 ~@2 g1 ~ a1 ~ b1 ~ d2 ~ e2 d2 b1 a1"
  )).velocity(0.95).clip(0.7),
  note("<[~ ~ ~ e1 ~ ~ ~ ~ ~ ~ ~ ~ ~ e1 ~ ~]!3 [~ ~ ~ e1 ~@12]>").velocity(0.55).clip(0.4)
).swingBy(0.08, 8)
```

```strudel
// key: E:dorian
// bars: 4
// the right hand strikes all sixteenths, six ring for one step, the rest are muted ticks; bar 4 answers on the chord above
note("<[d4,g4,b4]!3 [e4,a4,c#5]>").struct("x*16")
  .velocity("<[0.85 0.25 0.35 0.75 0.25 0.35 0.75 0.25 0.85 0.25 0.35 0.75 0.25 0.35 0.75 0.25]!3 [0.85 0.25 0.75 0.25 0.35 0.75 0.25 0.35 0.85 0.25 0.75 0.25 0.85 0.25 0.35 0.3]>")
  .clip("<[1 0.25 0.25 1 0.25 0.25 1 0.25 1 0.25 0.25 1 0.25 0.25 1 0.25]!3 [1 0.25 1 0.25 0.25 1 0.25 0.25 1 0.25 1 0.25 1 0.25 0.25 0.25]>")
  .swingBy(0.08, 8)
```

```strudel
// key: E:dorian
// bars: 4
// the horns answer in bars 2 and 4 and are silent otherwise; bar 4 runs up, then drops to a last short stab
note(cat(
  "~",
  "~@6 [g3,b3] ~ [e3,g3]@2 ~@6",
  "~",
  "~@8 [d3,f#3] [e3,g3] [g3,b3]@2 ~ [e3,g3] ~@2"
)).clip(0.5).velocity("<0.9 0.8 0.9 1>").swingBy(0.08, 8)
```

**The disco frame:** four kicks, clap on 2 and 4, a closed hat on the beat, an open hat on every offbeat. In a few measured
disco recordings of the 1970s the open hat sat 6 to 13 ms early and the snare 4 to 17 ms late;
the `early` and `late` below are about 10 and 8 ms at 116.
Give `hh` and `oh` one choke group (`rhythm.md` R25), so the closed hat cuts the open one.

```strudel
// kit
// bars: 4
// bar 4 ends with two quiet and two rising snare strokes into the one
stack(
  s("bd*4").velocity(0.9),
  s("~ cp ~ cp").velocity(0.7).late(0.004),
  s("<[~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~]!3 [~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd sd sd sd]>").velocity("<0.75!3 [0.75 0.75 0.75 [0.3 0.35 0.7 0.9]]>").late(0.004),
  s("hh*4").velocity(0.5),
  s("[~ oh]*4").velocity(0.6).early(0.005)
)
```

**Disco octave bass:** the low root long (two steps), the octave on the offbeat short, sixteenths only as a way into the next
chord, real silence between.

```strudel
// key: E:dorian
// bars: 4
// two bars on E ask, two bars on A answer and walk back
note(cat(
  "e1@2 e2 ~ e1@2 e2 ~ e1@2 e2 ~ e1@2 e2 ~",
  "e1@2 e2 ~ e1@2 e2 ~ g1@2 g2 ~ a1 b1 d2 ~",
  "a1@2 a2 ~ a1@2 a2 ~ a1@2 a2 ~ a1@2 a2 ~",
  "a1@2 a2 ~ b1@2 b2 ~ d2 ~ b1 ~ a1 g1 f#1 ~"
)).clip(0.85).velocity("[0.95 0.8]*4")
```

The octave is **too much** when it never rests and never turns: a bouncing machine instead of a line one can hum. In funk
keep it for single pops. In disco let one bar in four walk, and thin it when the guitar already fills every sixteenth.

**Why it works:** the loud one tells the body where the bar starts, so everything after it may be late, short or missing.
Ghost notes and muted strokes keep the sixteenth pulse alive without adding notes. Horns that rest half the time are heard
when they enter. In a study of a funk rhythm section, experts moved more to slightly reduced timing deviations than to
fully quantised ones.

**The exception: strings.** Only when the human asks for Philadelphia or orchestral disco. Write them as short runs into a
gap (two sixteenths and an eighth, the last note cut), never as a pad that runs through, and not on top of the horns.

**Breakdown and return** (eight bars): the layers leave, then come back one at a time. Never an empty hole: something always
keeps time.

```strudel
// kit
// bars: 8
// 1-2 kick, clap, hat and a clap fill, 3-4 kick and hat, 5-6 the backbeat returns, 7 sixteenth hats, 8 the roll into the one
stack(
  s("bd*4").velocity(0.9),
  s("<[~ cp ~ cp] [~ cp ~ [cp cp]] ~!2 [~ cp ~ cp]!3 [~ cp ~ ~]>").velocity(0.7),
  s("<hh*8!6 hh*16 [hh*4 hh*4 hh*4 ~]>").velocity("[0.5 0.3]*4"),
  s("<~!7 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ sd sd sd sd]>").velocity("0.3 0.35 0.45 [0.3 0.35 0.7 0.9]")
)
```

```strudel
// key: E:dorian
// bars: 8
// bass: 1-2 the figure, 3-4 gone, 5-6 back with short notes on the beats, 7-8 the figure and its pickup
note("<[e1@2 ~@4 g1 ~ e1 ~ b1 ~ d2 ~ e2@2]!2 ~!2 [e1 ~ e1 ~ e1 ~ g1 ~] [a1 ~ a1 ~ b1 ~ d2 ~] [e1@2 ~@4 g1 ~ e1 ~ b1 ~ d2 ~ e2@2] [e1@2 ~@2 g1 ~ a1 ~ b1 ~ d2 ~ e2 d2 b1 a1]>").clip(0.7).velocity(0.9)
```

**Nu disco and filter disco:** a loop of 4 or 8 bars that travels by layers and a filter. The filter is the arrangement: open
it over 8 to 16 bars, full on the one. In the intro the lows and the bass are out (high pass around 300 to 500 Hz), the bass
arrives with the drop; in the break a low pass closes. The `cutoff` needs an instrument with that knob (`knobs.md`).

```strudel
// key: E:dorian
// bars: 8
// the same stab opens over eight bars, bar 4 and bar 8 answer on the chord above
note("<[d4,g4,b4]!3 [e4,a4,c#5]>").struct("~ ~ x ~ ~ x ~ x")
  .cutoff("<300 500 800 1300 2000 3200 5500 9000>").clip(0.6).velocity(0.7)
```

With the kick keyed to duck the loop, start with a release of 60 to 120 ms (the call is in `mix.md` X7; its preset starts at
150 ms). More of the loop form: G12.

**Live, house into disco and back** (8 bars each way, one key, the second part loaded silent, every move on the one,
`motion.md` M39):

- In: the house kick stays and a low pass takes the top off the house parts, about 2 kHz (bars 1 to 2); disco bass and muted
  guitar (3 to 4); house chords out, one horn answer (5 to 6); clap on 2 and 4, filter open, then disco alone (7 to 8).
- Back: horns out (1 to 2); tempo up about 3 BPM, closed sixteenth hats for the open hat (3 to 4); house clap in, the disco
  bass hands over to the house bass, never both (5 to 6); guitar out, house chords in, no last disco fill (7 to 8).

**Vary and keep it moving:** every 4 bars the answer bar of bass, guitar or horns. Every 8 to 16 bars one layer in or out,
never all at once: rhythm, voice, horns. Take the guitar out for four bars and bring it back; kick out for one bar before a
chorus; one echo throw on a horn stab at the end of a phrase (`motion.md` M40: not from a strip with kick or bass); in disco one
open hat left unchoked at the end of four bars. Now and then the breakdown, or a bass solo over the same chord.

**Check:** read the text: the bass is on step 1 of every bar of the funk line; the guitar has muted strokes at 0.25 to 0.35
and short ones; the horns are silent in at least half the bars; no strings unless asked. `pegel`: kick above guitar and
horns. Listen whether the bass can be hummed alone.

**Pitfall:** a guitar as a ringing chord (a pad, not a scratch); every bass note the same length, or as long as the kick on
the same root (it booms); an open hat ringing into the next beat; strings or horns as a carpet; all layers from bar 1; a clap
with no snare body; long reverb on kit or bass; a change nobody announced (fill, kick drop or filter first, then the one).

Source: Rodgers 2011, lecture on chucking; Young 2025, interview on the disco hi-hat; Guitar World 2025, note lengths of the
disco bass; Kilchenmann and Senn 2015, microtiming in funk; own evaluation 2026 of onset data from the Lucerne Groove
Research Library. The default is own practice in this studio; the patterns and bar plans are ours, not heard yet.

More: `bass.md` B6, `sequences.md` S15, `rhythm.md` R19 and R32, G12 in `genres.md`, `pairings.md` "Disco over a hard kick".

Studio stock (generated): section "disco" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G35: Pop with a band

**When:** "pop with a band", "a chorus that lifts", "disco pop", or G17 sounds like a loop and not like players.

Take away before the chorus, do not add: kick and bass out in the pre-chorus, both back with a crash. The chorus sings
fewer, longer and higher notes with wider steps than the verse. The bass may skip the one here (in G34 it may not). A fill
ends before the one.

**Play:** four bars of pre-chorus, four of chorus, written at 116 BPM.

```strudel
// kit
// bars: 8
// pre: hats and snare only, in bar 4 the hat stops and the roll grows; chorus: four kicks, snare a little late, closed hat on
// the beat and open hat off it (never both on one step), a fill in bar 8
stack(
  s("<~!4 bd*4!4>").velocity(0.9),
  s("<[~ sd ~ sd]!3 [sd*4 sd*8] [~ sd ~ sd]!3 [~ sd ~ [sd sd]]>").velocity("<0.6!3 [0.3 0.8] 0.85!4>").late(0.008),
  s("<hh*8!3 [[hh hh hh hh] ~] hh*4!4>").velocity("[0.5 0.3]*4"),
  s("<~!4 [~ oh]*4!4>").velocity(0.5),
  s("<~!4 [cr ~ ~ ~] ~!3>").velocity(0.6)
)
```

```strudel
// key: D:major
// bars: 8
// no bass in the pre-chorus; in the chorus it starts after the one and jumps the octave, bar 8 leads back
note("<~!4 [~ d2 ~ d2 d3 ~ a1 ~] [~ b1 ~ b1 b2 ~ f#2 ~] [~ g1 ~ g1 g2 ~ b1 ~] [~ a1 ~ a1 a2 g2 e2 c#2]>").clip(0.8).velocity(0.85)
```

```strudel
// key: D:major
// bars: 8
// pre: short close notes that ask; chorus: long wide notes that answer
note(cat(
  "~ b3 b3 b3 d4 b3 ~ ~", "~ c#4 c#4 c#4 e4 c#4 ~ ~", "~ d4 d4 d4 f#4 d4 e4 f#4", "e4@4 ~@4",
  "a4@3 f#4 d5@4", "b4@3 a4 f#4@4", "g4@3 b4 d5@4", "c#5@2 b4@2 a4@4"
)).clip(0.9).velocity(0.8)
```

**Why it works:** the chorus arrives because something was missing before it. In a measured set of pop melodies the chorus had
fewer note events per second and slightly larger intervals than the verse.

**Vary:** two beats of near silence before the second chorus; a muted guitar played like the one in G34, on this card's chords
(D, B minor, G, A), under the chorus; one new element every 8 bars.
**Check:** count the notes of the top line: the chorus has fewer than the part before it. No kick and no bass in bars 1 to 4.
**Pitfall:** a chorus that is only the verse louder, and a fill that runs over the one.

Source: Nobile 2022, verse, pre-chorus and chorus form; Hamilton et al. 2024, verse and chorus melodies; Danielsen et al.
2015, a backbeat about 17 ms behind the grid (the `late` above at 116). Patterns: own practice in this studio, not heard yet.

Studio stock (generated): section "pop" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).
