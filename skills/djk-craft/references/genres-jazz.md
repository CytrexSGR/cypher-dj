# Genres with a band: jazz, nu jazz and jazz over a straight beat

Two cards in the form of `genres.md`: G36 the small band that swings, G37 that playing over a club beat. The patterns are our
own idioms. Chord colours over a hard straight kick are in `harmony.md` H31 to H33, the walk off the kick is `bass.md` B19.

## G36: Jazz, a small band

**When:** "jazz", "swing", "a trio", "a quartet", "walking bass", "comping", "trading fours", "ballad".

- Tempo: swing 100 to 260, here 140. Cool and ballads 80 to 132, bebop 150 to 300.
- Swing is a ratio that follows the tempo, not a preset. Long to short on the ride, share of the beat, and `.swingBy(x, 4)`: 90
  BPM 3.5:1, 78 %, x 0.56. 140: 2.4:1, 71 %, 0.42. 200: 2:1, 67 %, 0.34. 250: 1.5:1, 60 %, 0.2. 300: even, 0.
- Key: here F major with a two-five-one-six (Gm9, C13, Fmaj9, Dm9), one chord a bar. Tonal centre: the walking bass with the
  ride. Time is the ride, talk is the snare.
- What moves the body: the small distances. The pedal hat on 2 and 4 sits 2 to 26 ms before the pulse, the ride 9 to 28 ms
  behind that hat, the bass 7 to 26 ms behind the hat. A soloist plays beats late (about 30 ms at 150), offbeats with the ride.
- Elements: ride, pedal hat, a feathered kick, quiet snare, upright bass, piano or electric piano, one horn or vibraphone.
- Studio words for `presets_suchen {genre: ["jazz"], by_role: true}`: `drums.kit`, `bass.pluck`, `keys.piano`,
  `keys.electric_piano`, `keys.mallet`, `lead.mono`. Factory presets that fit: `Wooden Walk` (plucked upright, loads low, raise
  the channel), `Upright Piano Felt`, `Vibraphone Soft Ring`, `Alley Mute`, `Amber Tenor Sax`, `Ballad Stick Kit`.
- The drum patterns below are for a kit track. `Ballad Stick Kit` sits on the `drums-loft` instrument, which takes note numbers
  instead: 36 kick, 37 side stick, 38 snare, 42 closed hat, 44 pedal hat, 51 ride, 49 crash, 47 and 45 mid and low tom.

**Play:** 140 BPM.

```strudel
// kit
// bars: 4
// ride: beat, beat plus short note; pedal hat on 2 and 4 a little early; feathered kick; snare talks, mostly quietly
stack(
  s("rd ~ rd rd rd ~ rd rd").velocity("[0.65 0.65 0.7 0.4]*2").swingBy(0.42, 4),
  s("~ hh ~ hh").velocity(0.7).early(0.006),
  s("bd*4").velocity(0.2),
  s("<[~ ~ ~ sd ~ ~ ~ ~] [~ ~ ~ ~ ~ sd ~ ~] [~ sd ~ ~ ~ ~ ~ ~] [~ ~ ~ sd ~ ~ ~ ~]>").velocity(0.2).swingBy(0.42, 4),
  s("<~ [~ ~ ~ ~ ~ ~ ~ sd] ~ [~ ~ ~ ~ ~ ~ ~ sd]>").velocity(0.7).swingBy(0.42, 4)
)
```

```strudel
// key: F:major
// bars: 8
// out-of-key: 6
// walking bass: root on one, chord and scale tones, a semitone into the next root
note(cat("g1 bb1 d2 b1", "c2 e2 g2 e2", "f2 c2 a1 c#2", "d2 f2 a2 ab2",
  "g2 f2 d2 b1", "c2 bb1 g1 e2", "f2 g2 a2 c#2", "d2 c2 a1 f#1")).clip(0.75).velocity("0.9 0.8 0.8 0.75").late(0.003)
```

```strudel
// key: F:major
// bars: 4
// comping on rootless chords, offbeats only: one hit, two, three, one
note(cat(
  "~ ~ ~ [bb3,d4,f4,a4] ~ ~ ~ ~", "~ [bb3,d4,e4,a4] ~ ~ ~ ~ ~ [bb3,d4,e4,a4]",
  "~ [a3,c4,e4,g4] ~ [a3,c4,e4,g4] ~ ~ ~ [a3,c4,e4,g4]", "~ ~ ~ ~ ~ [f3,a3,c4,e4] ~ ~"
)).clip(0.8).velocity("<0.4 0.45 0.55 0.4>").swingBy(0.42, 4)
```

```strudel
// key: F:major
// bars: 8
// the solo: a motif, an empty bar, its answer; beats late, offbeats with the ride
// as written for muted trumpet or vibraphone; on the tenor sax write it an octave lower
note(cat(
  "~ d5 f5 a5@2 g5 ~ ~", "~",
  "~ c5 e5 g5@2 f5 ~ ~", "~@3 d5 c5 a4@3",
  "~ d5 f5 g5 a5 f5 ~ ~", "g5 e5 ~@6",
  "c5 d5 e5 g5 a5@2 g5 e5", "f5@3 ~@5"
)).clip("[0.75 1]*4").velocity("[0.8 0.65]*4").swingBy(0.42, 4).late("[0.018 0]*4")
```

**Why it works:** ride and bass give an even quarter, the hat on 2 and 4 pushes it forward, and everything else is comment. The
chord player leaves out the root (the bass has it) and most of the bar, so the horn has room. The solo states a figure, waits,
and answers it with the same rhythm lower: the ear learns the question and hears the answer.

**Vary:**

- Comping follows the soloist: no chords in the first two bars of a new solo, then one a bar, up to three in its middle, and
  one again before the next player.
- Solo: build from bar 1 only. Move it to the next chord, start a beat later, cut it in half, then stop for two bars
  (`harmony.md` H22, H23). On a horn: a scoop into a phrase, a fall off its end, late vibrato on long notes only.
- The bridge of a 32-bar tune (A, A, B, A) goes a fourth up for 8 bars: Cm9, F13, Bbmaj9, Bbmaj9, twice. Move the walking bass
  and the chords there and keep their rhythms.
- Two-feel for a first head: the bass in halves, quarters when the solo starts.
- Ballad: near 90 BPM with `swingBy(0.56, 4)`, `rim` on 2 and 4, a quiet closed hat, long chords, ride only in the second half.
  The drum kits have no brush sounds: play it with sticks, do not fake a sweep with repeated snare hits.

**Trading fours:** the horn has four bars, the drums answer four, the bass keeps walking so the form stays readable. Put
`.mask("<1!4 0!4>")` on the solo line and on the chords. The drum answer starts sparse and only gets denser.

```strudel
// kit
// bars: 8
// bars 1 to 4 time under the horn, bars 5 to 8 the drum answer, building to the one
stack(
  s("<[rd ~ rd rd rd ~ rd rd]!4 [rd ~ rd ~ rd ~ rd ~]!3 ~>").velocity(0.55).swingBy(0.42, 4),
  s("~ hh ~ hh").velocity(0.7).early(0.006),
  s("bd*4").velocity(0.2),
  s("<~!4 [~ ~ ~ sd ~ ~ ~ ~] [~ ~ sd ~ ~ sd ~ ~] [sd ~ ~ sd ~ sd ~ sd] [sd sd ~ sd ~ sd sd sd]>")
    .velocity("[0.35 0.65]*4").swingBy(0.42, 4),
  s("<~!6 [~ ~ ~ ~ ~ ~ mt ~] [~ ~ mt ~ lt ~ ~ ~]>").velocity(0.7).swingBy(0.42, 4),
  s("<[cr ~ ~ ~] ~!7>").velocity(0.35)
)
```

**Form, eight minutes live:** head, solos, head. At 140 BPM eight minutes are 280 bars:
intro 8 (bass and drums), head 32 (the 8-bar solo line is the tune: play it four times unchanged), horn solo 64 (chords get denser), keys solo 64 (starts quieter), bass solo
32 (ride down, no kick, a chord every other bar), trading fours 32, head 32, coda 16 (the last figure three times, one held
chord, one crash).

Save a scene per part and launch the next on a 32-bar line. Recorded bands get faster inside a tune (7 to 16 % in four analysed
recordings): a step of +1 BPM in the first solo, taken back in the last head, is a small version of that. When the tempo changes
by much, change `swingBy` with it.

**Check:** count in the text: chords per bar between one and three, none on a beat; the bass is shorter than its quarter; the
solo has at least one bar with nothing. `pegel`: the soloist on top, then ride and bass close together. Mute the horn: the rest
must still be a band, not a loop with a hole.

**Pitfall:** the same triplet at every tempo; ride, hat and bass on exactly one grid; a soloist quantised or without a breath; a
walking bass held legato, plucked short or not leading to the next root; chords on all four quarters or with a root on top of
the bass; ghost notes above 30 % of the accent; a ride far above the bass; a solo without end.

Source: Friberg and Sundström 2002, swing, solo timing and tempo rise; Dittmar, Pfleiderer and Müller 2015, swing ratio by
tempo; Hofmann, Wesolowski and Goebl 2017, ride, hi-hat and bass timing; Nelias et al. 2022, late downbeats of soloists;
Butterfield 2010, ride pattern, feathered kick and comping; Friedland 1995, walking bass; Berliner 1994, phrasing, form and
trading; Levine 1989, rootless voicings. Own judgement: the patterns, levels, the bridge and the bar plan.

More: `harmony.md` H20 to H22 for chord positions, outside chords and a shaped melody, `rhythm.md` R18, R19 and R32 for a late
backbeat, note length and drift.

Studio stock (generated): section "jazz" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G37: Nu jazz and jazz over a straight beat

**When:** "nu jazz", "jazz house", "broken beat", "live instruments over a loop", "from deep house into something jazzier".

- Tempo: 120 to 128 over a house beat, 118 to 136 for broken beat, here 122. The downtempo kind 72 to 95.
- Swing: straight as a rule. Broken beat may swing the sixteenths a little (56 %, `.swingBy(0.12, 8)`).
- Key: minor or dorian, here A dorian, two chords. Tonal centre: a bass loop of two bars.
- What moves the body: a cold exact loop against warm players who sit a little off it.
- Elements: club kick, snare, hats or a broken break, looped bass, electric piano, ride or percussion, one free soloist.
- Studio words for `presets_suchen {genre: ["nu_jazz"], by_role: true}`: `drums.kit`, `percussion.conga`, `percussion.shaker`,
  `bass.pluck`, `bass.sub`, `keys.electric_piano`, `keys.mallet`, `lead.mono`.

**Play:** first the meeting point, a house beat with a jazz ride:

```strudel
// kit
// bars: 2
// the machine beat (four on the floor, snare on 2 and 4, open hat offbeats) and a live ride on top, quiet and
// straight, that skips once in bar 2
stack(
  s("bd*4").velocity(0.9),
  s("~ sd ~ sd").velocity(0.6),
  s("~ oh ~ oh ~ oh ~ oh").velocity(0.35).clip(0.6),
  s("<[rd*8] [rd rd rd rd rd ~ rd rd]>").velocity("[0.45 0.3]*4")
)
```

Then broken beat: no four on the floor, the main snare on the last sixteenth before beat 4 (step 12), beat 4 left empty.

```strudel
// kit
// bars: 4
// kick on 1, 7 and 11, snare on 5 and 12, sixteenth hats, a stutter in bar 4
// the rim is a two-bar clave for a second player (percussion): a drummer has no hand left for it
stack(
  s("bd ~ ~ ~ ~ ~ bd ~ ~ ~ bd ~ ~ ~ ~ ~").velocity(0.9),
  s("<[~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~]!3 [~ ~ ~ ~ sd ~ ~ ~ ~ sd sd sd ~ sd sd sd]>")
    .velocity("<0.75!3 [0.8!9 0.3 0.3 0.8 0.8 0.3 0.3 0.8]>").swingBy(0.12, 8),
  s("hh*16").velocity("[0.55 0.25]*8").swingBy(0.12, 8),
  s("<[~ ~ ~ ~ rim ~ ~ ~ rim ~ ~ ~ ~ ~ ~ ~] [rim ~ ~ ~ ~ ~ rim ~ ~ ~ ~ ~ rim ~ ~ ~]>").velocity(0.4)
)
```

```strudel
// key: A:dorian
// bars: 2
// the looped bass: locks with the kick, root A under Am9 and D under D13, the second bar turns at the end
note(cat(
  "a1@2 ~ a1 ~ ~ e2@2 ~ ~ g2 ~ a1@2 ~ ~", "d2@2 ~ d2 ~ ~ c2@2 ~ ~ d2 ~ e2@2 ~ g1"
)).clip(0.8).velocity(0.85)
```

```strudel
// key: A:dorian
// bars: 2
// electric piano, short: Am9 then D13 without roots, one note moves
note("<[c4,e4,g4,b4] [c4,e4,f#4,b4]>").struct("~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~").clip(0.9).velocity("<0.6 0.5>")
```

```strudel
// key: A:dorian
// bars: 8
// the soloist, played behind the loop: a call, air, the answer, a longer call, a close
note(cat(
  "~ e5 g5 a5@3 ~ ~", "~", "~ e5 g5 f#5@3 ~ ~", "~@4 d5 c5 a4@2",
  "~ e5 g5 a5 b5@2 a5 g5", "e5@4 ~@4", "~ c5 d5 e5 g5@2 e5 d5", "a4@5 ~@3"
)).clip(0.9).velocity("[0.75 0.6]*4").late(0.012)
```

**Why it works:** the loop never moves, so every small lean of a player is heard as playing. The snare before beat 4 trips the
beat forward, and the empty 4 makes the next one land.

**Vary:**

- Looped bass or walking bass: the loop holds a dance floor, four walking quarters lift it for a solo (G36 shows how; write the
  walk anew over Am9 and D13, its notes are in F). Change between them on a 16-bar line, never both at once (`bass.md` B20 for
  more held figures).
- Live drums or programmed: keep the kick programmed and exact, give ride, keys and horn the life (`rhythm.md` R32). For
  recorded takes that change from hit to hit, play the `drums-loft` instrument (or its `Dry Backbeat Kit` preset) by note
  numbers (36 kick, 37 side stick, 38 snare, 42 closed hat, 46 open hat, 51 ride) with velocities that differ; a 909 ride is a
  machine and may stay one.
- Echo throw on the last note of a horn phrase, then the send back to zero: the loop stays dry.
- Before a drop: snare out for two bars, hats and percussion stay; or raise a high-pass on the keys over 8 bars and set it back
  on the one.

**The way from deep house and back**, one stage per 8 bars (`arrangement.md` A20, swap on the one as in `motion.md` M39):

1. The house beat stays; the ride joins, the electric piano starts short offbeat chords.
2. The bass turns from its house figure into the looped figure above.
3. The open hat leaves, the hats go to sixteenths, the rim clave enters.
4. The kick leaves the four beats for steps 1, 7 and 11, and the snare hit on beat 4 moves to step 12. Now it is broken beat.
5. Soloist, then a break of 8 bars with only keys and percussion.
6. Back, starting on a one: kick on all four beats again, snare on steps 5 and 13, open hat in. Take the ride out last.

A track form that works: loop 8, keys 16, bass 16, solo 32, break 8, out 16.

**Check:** read the snare steps: an accent on 13 means it is still house. In the first 16 bars no more than three parts. The
solo has whole bars of rest. `mischung` with `ziel` `deep_house` as a rough guide. Mute the soloist: the loop alone must still
be worth 8 bars.

**Pitfall:** everything in from bar 1; players quantised like the loop; long electric piano chords that fill the holes; in the
broken beat, a snare left on 4; a full kick under every broken hit; a walking bass against a looped one; reverb used where a break was meant.

Source: NPR 2015, a nu jazz record with a house beat, jazz ride and samples; Mixmag 2024, broken beat tempo, snare before the
fourth beat and Latin percussion. Own judgement: the patterns, levels, the stages of the way over and back and the bar plan.

More: `harmony.md` H31 to H33 for jazz chords over a straight kick, `bass.md` B19 for a walk that leaves the kick alone,
`genres.md` for deep house.

Studio stock (generated): section "nu jazz" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).
