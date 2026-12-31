# A part that sounds played
How a line behaves like a person and not like a list of notes, in every genre. Horns and guitars impress most when single tones behave like people: pulled up from below, vibrato that sets in late, brightness that follows breath or pick, an own timing for each player, repeats that are never the same. A fixed melody tends to wear out by the third time. `graphen {name}` shows each knob's `min`, `max` and unit. On a track, `proj_aendern` with `geraet_param_setzen {spur_id, param: "k2", wert}` sets a knob by position 0 to 1 between those two (Cry runs 0 to 400 cents, so 160 cents is 0.4), and a jam pattern may write the same as `.k2(0.4)`.

## P1: The pull from below
**When:** A horn or guitar lead hits its notes exactly and sounds like a keyboard.

**Play:** One hard note per phrase, the rest clearly softer. Two separate examples in different keys, not to be layered: a horn (`synth-brass-player`) with two phrases of two bars, then a string lead (`synth-backline-solo`) with one phrase of four bars. On the plain string graph Bend (knob 37) starts at 0, so raise it first.
```strudel
// key: D:minor
// bars: 4
note("<[d4@6 ~@2 f4@2 a4@6] [g4@4 f4@2 d4@2 ~@8] [c5@6 ~@2 a4@2 g4@6] [f4@4 e4@2 d4@10]>")
  .velocity("<[0.97@6 0.75@10] 0.72 [0.96@6 0.74@10] 0.7>")
```
```strudel
// key: A:minor
// bars: 4
note("<[a4@6 ~@2 c5@2 d5@2 e5@4] [d5@3 c5 a4@4 ~@8] [g5@8 e5@2 d5@2 c5@4] [d5@2 c5@2 a4@12]>")
  .velocity("<0.7 0.68 [1@8 0.72@8] 0.65>")
```
**Why it works:** The depth of the pull follows velocity to the sixteenth power, so only the hard notes bend. On the horns, Cry (knob 2) at 160 cents gives about 160 at velocity 1, 70 at .95, 30 at .9 and 12 at .85; Scoop (knob 1) adds a short dip on every note. On the backline, Bend (knob 37) at 300 cents gives 300 at 1, 56 at .9 and 3 at .75, and Bend Time (knob 38) sets how long the way up takes. The factory leads Weeping Wire and Long Plea ship with a bend set.

**Vary:** Move the hard note to another place in the phrase. For a slow cry set Bend Time near 1 s, for a quick one shorter.

**Check:** Read the velocities: one note per phrase at .95 or more (horns) or at 1 (strings), its neighbours at .75 or less.

**Pitfall:** Every note hard, or a deep Scoop on every note. The pull then is the sound of the patch and no longer a gesture.

Source: own practice in this studio.

## P2: Vibrato that comes late
**When:** Long notes are flat and dead, or they wobble from the first millisecond like a synth.

**Play:** Short notes plain, the last note of the phrase held long enough for the vibrato to arrive.
```strudel
// key: E:minor
// bars: 4
note("<[e4@2 g4@2 b4@4 ~@8] [a4@3 g4 e4@4 ~@8] [g4@2 a4@2 b4@2 d5@10] e5>")
  .velocity("<0.75 0.72 0.8 0.9>")
```
**Why it works:** A player finds the pitch first and then starts to move it. As a rule of thumb from jazz horn playing, the start comes after .5 to .7 s or past half of the note, at 5 to 6 per second and 15 to 25 cents; measured rock guitar vibrato runs about 6 per second and mostly 40 to 70 cents wide. Horns: Vibrato (knob 3) sets the depth and the graph fades it in itself, Vib Wait (knob 24) delays it further. Backline: set the constant Vibrato (knob 15) to 0 and use Late Vibrato (knob 39, try 30 cents) with Vibrato Delay (knob 40, try .8 s). With Hold up, Hold Lock (knob 41) keeps the start of the held note even. On a graph without such knobs, scale an LFO with a slow envelope through the `modulation` tool (`motion.md` M28).

**Vary:** Leave one long note per phrase without vibrato. Open Late Vibrato further on the last pass with an envelope on `geraet.k39`.

**Check:** At your tempo the held note lasts clearly longer than the delay (a bar is 240 divided by BPM, in seconds).

**Pitfall:** Vibrato on short notes, or the same depth on every long one.

Source: own practice after Berliner 1994 (tone and vibrato in jazz); fretscience, vibrato measured on nine guitarists; Pejrolo/Metcalfe 2017, LFO fade-in.

## P3: Breath and pick are the brightness
**When:** Loud and soft notes differ only in level, or every note has the same colour.

**Play:** Two separate examples in different keys. A horn (`synth-brass-player`): a swell that rises into the long note and falls away. A picked string line (`synth-backline-solo` with Vel Mute, knob 7, up): choked and ringing picks mixed.
```strudel
// key: G:minor
// bars: 2
note("<[g3@2 bb3@2 d4@6 ~@6] [c4@2 d4@2 bb3@8 ~@4]>")
  .velocity("<[0.55@2 0.7@2 0.9@12] [0.85@2 0.7@2 0.6@12]>")
```
```strudel
// key: A:minor
// bars: 2
note("<[a3 c4 e4 a4 ~ g4 e4 ~] [d4 e4 g4@2 e4 ~ c4 a3]>")
  .velocity("<[0.9 0.35 0.6 0.8 0.5 0.95 0.4 0.55] [0.7 0.4 1 1 0.5 0.55 0.35 0.8]>").clip(0.9)
```
**Why it works:** In the brass graphs one envelope drives level and brightness together, so velocity is how hard the player blows: short notes stay soft and dim, long ones swell. Swell (knob 9) sets how much long notes swell and Bite (knob 27) how much loud ones cut; Breath (knob 5) is the air noise at the start of a note. On the backline, Vel Sens (knob 16) makes a harder pick louder and brighter, and with Vel Mute (knob 7) up, picks below .45 choke and picks above .75 ring.

**Vary:** Raise Tongue (knob 16) for stabs that speak at once. Turn Brightness (knob 4) slowly over 8 bars, not per note.

**Check:** At least three clearly different velocities per bar on a picked line. Horn notes need length: the attack is slow on purpose, and very short notes barely sound unless Tongue is up.

**Pitfall:** Riding only the fader for dynamics. The tone stays put, and the ear hears a volume knob.

Source: own practice in this studio.

## P4: A clock for each player
**When:** A section sounds like one instrument copied, or like one keyboard with several fingers.

**Play:** Two horns on two tracks with their own notes, velocities and entry. The second plays about a third under and softer.
```strudel
// key: D:minor
// bars: 2
note("<[~@2 a4@3 c5@2 d5@5 ~@4] [c5@3 a4@2 g4@7 ~@4]>")
  .velocity("<[0.95@5 0.75@11] [0.78@3 0.72@13]>")
```
```strudel
// key: D:minor
// bars: 2
note("<[~@2 f4@3 a4@2 bb4@5 ~@4] [a4@3 f4@2 e4@7 ~@4]>")
  .velocity("<[0.78@5 0.66@11] [0.62@3 0.7@13]>")
```
Then give the second track its own offset: `proj_aendern` with `spur_aendern {spur_id, versatz_ms: 8}` (-50 to 50 ms, instrument tracks only). Add drift with `midi_stufe_setzen {spur_id, midi: {groove: {swing: 50, raster: "1/16", humanise: 6, art: "rosa", vel: 4}, saat: 3}}`, another `saat` per player.

**Why it works:** A constant offset is where a player sits; the pink (`rosa`) drift is how they wander around it, each note near the last one. In `synth-brass-section` four voices already have their own drift and vibrato: Lag (knob 23, up to 40 ms) makes each late by its own fixed amount and Human (knob 22) varies attack, scoop and vibrato per note. For solo horns on separate tracks pick a different Player (knob 15). Measured drummers who lay back sit 21 to 27 ms behind; on doubled guitars two real takes differ by about 5 to 15 ms and 1 to 3 dB. Horns that all start on the same instant sound like a single person at a keyboard.

**Vary:** Swap who leads: let a player enter early in one phrase and late in the next with a small `.late()` on that bar.

**Check:** The two tracks differ in velocity on most notes (`proj_noten`) and in `versatz_ms` (`proj_lage`).

**Pitfall:** The same offset or the same seed on everyone, or humanising the kick. The kick is the clock the others lean on.

Source: Câmara, Sioros and Danielsen 2020 (laid back and pushed drumming); rock research on double tracking; own practice.

## P5: Repeats that are never the same
**When:** The riff was liked at first and is tiring the third time round.

**Play:** Eight bars of one idea: state it, change its end, start it late, climb once, close.
```strudel
// key: D:minor
// bars: 8
note("<[d4@3 f4 a4@4 ~@8] [g4@2 f4@2 d4@4 ~@8] [d4@3 f4 a4@4 ~@6 g4@2] [g4@2 f4@2 e4@4 ~@8] [~@2 d4@2 f4 a4@3 ~@8] [c5@4 a4@2 g4@2 ~@8] [d4@3 f4 a4@2 c5@6 ~@4] [a4@2 f4@2 d4@8 ~@4]>")
  .velocity("<0.85 0.7 [0.8@14 0.6@2] 0.72 0.75 [0.97@4 0.75@12] [0.85@6 0.9@10] 0.68>")
```
**Why it works:** Keep what names the riff: the opening cell, the key, the register, the drum grid under it. Change one thing per repeat: the last note, a pickup, the entry, one length, one velocity, one missing hit, a vibrato or a fall that was not there. Pop research describes hooks that repeat a motif three or four times and change only one note in the last ones. A horn figure that comes back with the same articulation and level loses tension; give it a counter phrase of its own.

**Vary:** Over 32 bars hand the answer to another instrument. A line the listener should follow is written through: theme once, developed, contrasted, closed (Rule 3 of the skill).

**Check:** No two neighbouring bars are identical in notes and velocities together.

**Pitfall:** Changing everything, so nothing returns. And leaving the change to chance: the kit's takes vary the sound of a hit, they do not write a fill.

Source: Burns 1987 (hook types) and Byron/O'Regan 2022 (hooks, repetition and change); own practice.

## P6: Phrase and breath
**When:** A wind or lead part never stops, fills every gap and buries the voice or the groove.

**Play:** Enter after the downbeat, say something, leave room, answer.
```strudel
// key: G:minor
// bars: 4
note("<[~@9 d4@2 f4 g4@4] [a4@2 g4@4 ~@10] [~@9 bb4@2 a4 g4@4] [d4@6 ~@10]>")
  .velocity("<0.85 0.75 0.9 0.7>")
```
**Why it works:** A player has to breathe, and the gap is where the listener takes the phrase in. In reggae and ska the horns answer the voice with short figures and leave whole bars free. One peak per phrase reads as intent. Register carries meaning: keep the body of the line in the middle and spend the top note once, late.

**Vary:** Two bars playing and two resting. A call by one instrument, the answer by another an octave away. Raise the peak only in the second half of the section.

**Check:** Every 2 bar phrase ends with at least 1 or 2 sixteenth steps of rest. No phrase is longer than one breath would carry.

**Pitfall:** Filling the rest with a second lead of the same register.

Source: Burkhart 2015, rhythm and microtiming in reggae and dancehall riddims; Jamaica Gleaner 2009 (horn lines and vocals).

## P7: The wrong note that is right
**When:** Every note is in the key and on the grid, and nothing has any friction.

**Play:** A short, soft note a semitone under the target, just before it. Here on a bass.
```strudel
// key: A:minor
// out-of-key: 2
// bars: 2
note("<[a1@6 ~@2 g#1 a1@3 c2@4] [d2@4 ~@4 d#2 e2@3 a1@4]>")
  .velocity("<[0.9@8 0.5 0.95@3 0.75@4] [0.85@8 0.45 0.9@3 0.8@4]>")
```
**Why it works:** The ear hears the aim, not the wrong pitch: the note is brief, quiet and resolves at once. A sixteenth at 125 BPM is 120 ms, the upper end of a bass player's slide approach (60 to 120 ms). Horns do the same with their knobs: Slide (knob 20, up to 400 ms) glides into the following notes, Fall Off (knob 19) drops the pitch at release, Droop (knob 18) sags while held. Ska horns use the fall at the end of a phrase.

**Vary:** Put the fall only on the last note of 4 or 8 bars, with an envelope on `geraet.k19` in that place. A dead stroke on a rhythm guitar (.25 to .35, very short) one sixteenth after the chord does the same job.

**Check:** At most a few such notes per phrase, each softer than its target. Droop starts at once: on Cliff Throw, which has a large Droop, a .4 s hit is about a semitone flat by its end, so play in tune stabs on a preset without it.

**Pitfall:** A wrong note that is long or loud, or on the downbeat of a chord change.

Source: own practice in this studio; jazz practice on horn falls (80 to 200 ms) and bass approaches; ska horn practice.

## P8: The drummer has two hands
**When:** The beat is right and every hit is the same hit.

**Play:** Backbeats hard, ghost strokes far under them, a bar that answers the bar before.
```strudel
// kit
// bars: 2
stack(
  s("bd ~ ~ ~ ~ ~ ~ bd ~ ~ bd ~ ~ ~ ~ ~").velocity("<0.95 0.88>"),
  s("~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~").velocity("<0.92 0.88>"),
  s("<[~ ~ ~ ~ ~ ~ ~ sd ~ sd ~ ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ sd sd]>").velocity("<0.22 0.3>"),
  s("hh*8").velocity("<[0.6 0.3]*4 [0.62 0.26 0.55 0.34]*2>")
)
```
**Why it works:** Ghost strokes at about .2 to .35 of the backbeat make the flow without taking its place. The block is written for a kit track. On the recorded `drums-loft` kit (write the same steps as note numbers: 36 kick, 38 snare, 42 closed hat) velocity picks the recording and the brightness, and repeated hits take different recordings, so a ghost is a soft stroke and not a quiet loud one. Snare Drag (knob 14, 0 to 25 ms) sets the snare hand behind the beat.

**Vary:** Move one ghost per repeat. Skip a hat before a fill. Never play the same fill twice in a row.

**Check:** Two clearly separate levels on the snare. On a real kit a pattern stays playable with two hands and two feet.

**Pitfall:** Trusting the round robin to make it human. It changes the sound of each hit, not level, place or idea.

Source: Payne 2009, Modern Drummer (ghost notes); own practice in this studio.

## How much of it, by genre
Levels are a judgement and a start value; the timing figures are measurements or, where marked, start values from `rhythm.md` R32.

| Genre | Pull and vibrato | Time between players | Ghosts, slides, falls |
|---|---|---|---|
| Reggae, dub, ska | much on horns and lead | mean deviation about 14 ms at 80 BPM | falls at phrase ends |
| Funk, disco | stabs cut dry, some pull | spread about 15 ms in a funk duo; disco snare 4 to 17 ms late | many ghosts |
| Jazz | scoops and falls; cool styles often no vibrato | sax 40 to 63 ms behind the bass at 90 to 210 BPM | many ghosts and approaches |
| Rock, blues | bends and wide vibrato on the lead | laid back snare 21 to 27 ms late | ghosts in the verse |
| Pop | little, on the hook's long note | snare spread 11 to 19 ms | few |
| Hip hop | little | 6 to 12 ms (start value) | snare ghosts, late backbeat |
| House | little, on stabs and keys | 4 to 8 ms (start value) | a few |
| Techno, trance | knob movement more than pull (`motion.md` M20 to M37) | 2 to 4 ms (start value), kick on the grid | rare, one small event per 8 to 16 bars |

Sources of the figures: Berdahl and Wright 2005; Kilchenmann and Senn 2015; own analysis of the Lucerne Groove Research Library; Ellis 1991 in Friberg and Sundström 2002; Câmara and others 2020; Danielsen and others 2015.

## What gives a machine away
| Sign | Remedy |
|---|---|
| every note starts on the same instant | a track for each player, own `versatz_ms` and groove seed (P4) |
| one velocity throughout | three levels: accent, middle, ghost (P3, P8) |
| vibrato from the first moment | late vibrato, none on short notes (P2) |
| every note pulled up the same way | one hard note per phrase (P1) |
| the riff returns unchanged | one change per repeat (P5) |
| no breath, no rest | end each phrase early (P6) |
| all notes the same length | `.clip()` varied inside the bar (`rhythm.md` R19) |
| random jitter, each note on its own | `art: "rosa"` in place of white draws (`rhythm.md` R32) |
| everything late by the same amount | keep the kick on the grid, lateness on the quiet hits (`rhythm.md` R18) |
| no knob moves | one hand gesture per melodic part (`motion.md` M20 to M37) |

After a change like this, say what you wrote and what you measured. Whether it now sounds like a person is for the human's ear.
