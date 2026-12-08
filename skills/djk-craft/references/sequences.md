# Sequences: rolling figures, three against four, counter lines

Synth sequences for hypnotic, raw, minimal and dub-leaning techno: short figures that repeat and roll forward. The method is
always the same. First fix the rhythm by alternating **on-beat** notes (on a 16th that starts a beat or an eighth),
**offbeat** notes (the eighth between beats) and **syncopations** (16ths between them). Only when the rhythm stands, add
variation through velocity, note length and pitch, one at a time. Peak-time and melodic techno use other figures, built from
chords (see `harmony.md`).

All examples sit in F at a register for a mid synth (F2 to F3). Move them with the scale, not the numbers.

## S1: On-beat plus two syncopations

**When:** you need a first rolling sequence that keeps time and grooves on its own; the most common hypnotic figure.

**Play:**

```strudel
// key: F:minor
n("[0 ~ ~ 0 ~ 0 ~ ~]*2").scale("F2:minor")
```

**Why it works:** one note lands on the beat and anchors it; the next two sit off the grid and pull forward, so the figure
seems to run even though it is only three notes in each half bar.

**Vary:** turn it around (S2); stretch it to two bars (S3); add the flat second (S4); short delay on a send makes it gallop.

**Check:** `jam` answer `periode_takte: 1`; the human should hear a figure that runs, not a stutter. If it feels stiff, the
velocities are all equal (S5).

**Pitfall:** filling the gaps. The rests are the groove.

## S2: Turn it around

**When:** S1 works and you want a second figure with the same feel, or an answer in the next bar.

**Play:**

```strudel
// key: F:minor
n("[~ 0 ~ 0 0 ~ ~ ~]*2").scale("F2:minor")
```

**Why it works:** the two syncopations come first and the on-beat note closes them, so the weight moves to the end of the
group. Same material, different push.

**Vary:** play S1 in one bar and this in the next (S3); keep both and put them on two tracks an octave apart.

**Check:** the downbeat should still be clear from the kick; if the figure fights the kick, move it up an octave.

## S3: Longer sequence by mirroring, not copying

**When:** a one-bar figure gets tiring; you want a two-bar phrase without new material.

**Play:**

```strudel
// key: F:minor
// bars: 2
n("<[0 ~ ~ 0 ~ 0 ~ ~]*2 [~ ~ 0 ~ 0 ~ ~ 0]*2>").scale("F2:minor")
```

**Why it works:** the second bar is the first one played backwards. The ear recognises the material but cannot predict it,
so the phrase feels longer than it is.

**Vary:** mirror only the last half bar; mirror every fourth bar (`<a a a b>`) for a phrase-end turn.

**Check:** `periode_takte: 2`.

## S4: The flat second for tension

**When:** the figure is too neutral or too "nice"; you want darkness and pull.

**Play:**

```strudel
// key: F:phrygian
n("[0 ~ ~ 0 ~ 1 ~ ~]*2").scale("F2:phrygian")
```

**Why it works:** one note a half step above the root rubs against it and wants to fall back. Plain minor has a whole step
there; the phrygian mode has the half step, so switch the scale instead of writing a wrong note.

**Vary:** put the second only in the last half bar of a phrase; use it as the single moving tone over a one-chord track.

**Check:** every note in F phrygian; listen that the rub resolves back to the root within the bar.

**Pitfall:** the second on a long, loud note sounds like a mistake; keep it short.

## S5: Velocity and note length as groove

**When:** the rhythm is right but it sounds mechanical.

**Play:**

```strudel
// key: F:minor
n("[0 ~ ~ 0 ~ 0 ~ ~]*2").scale("F2:minor").velocity("[0.95 ~ ~ 0.6 ~ 0.75 ~ ~]*2").clip("[0.4 ~ ~ 0.9 ~ 0.6 ~ ~]*2")
```

**Why it works:** accents and lengths decide which note leads and which follows. A short loud on-beat and a longer soft
syncopation give the figure a swing without moving any note.

**Vary:** swap which note is long; on an instrument whose filter follows velocity the accents also change the colour.

**Check:** some patches ignore velocity: if the human hears no difference, change the length or the patch, not the velocities.

## S6: Three against four

**When:** you want a figure that never seems to repeat in the same place, the most hypnotic trick in this file.

**Play:**

```strudel
// key: F:minor
n("0 -7 7 0 -7 7 0 -7 7 0 -7 7 0 -7 7 0").scale("F2:minor")
```

**Why it works:** a three-step cell (root, an octave down, an octave up) in a sixteen-step bar lands on a different beat
each time it starts. The last step is a single root so the bar closes and the clip loops cleanly.

**Vary:** replace one octave with the flat second (`.scale("F2:phrygian")`, `0 -7 1`) when the octaves sound too cheesy;
add S7 velocities; leave the last step empty if the human wants the gap.

**Check:** `periode_takte: 1`. On a live stream (`strudel`) you may write `n("{0 -7 7}%16")`, which drifts over three bars;
in a jam track that period jumps where the 32-bar module wraps (`naht: true`), so close it in one bar as above.

## S7: Random velocity, but repeating

**When:** you want the human-like unevenness of random accents without the figure turning wild.

**Play:**

```strudel
// key: F:minor
n("0 -7 7 0 -7 7 0 -7 7 0 -7 7 0 -7 7 0").scale("F2:minor").velocity(rand.segment(16).ribbon(7, 0.5).range(0.45, 1))
```

**Why it works:** random values over all sixteen steps sound restless; over eight steps, repeated twice per bar, they become
an accent pattern the ear can learn. `ribbon` repeats the same half bar, so the result is the same every bar (plain random would loop only after 16 bars).

**Vary:** change the seed (the first number of `ribbon`) until the accents fall well, like rolling dice and keeping a good
throw; narrow the range (0.7 to 1) for a calmer line.

**Check:** play two bars and let the human choose the seed; write down the one they like in the label.

## S8: A sparse counter line above

**When:** one sequence keeps time and rolls; you want a second part that adds interest without crowding it.

**Play:**

```strudel
// key: F:minor
n("[~ ~ 7 ~ ~ 0 ~ ~]").scale("F3:minor")
```

**Why it works:** the time keeper is busy and low; the counter is sparse and high, with one note on an offbeat eighth and one
on a syncopation. They interlock instead of doubling, and the space between the counter notes is where the effects live.

**Vary:** give it a lot of delay and reverb (sends to a delay and a hall return, then `delay`/`room` in the text); move one
note an octave or two up, or by a half step; flip it with S9.

**Check:** `spektrum`: the counter should sit clearly above the main sequence; it works alone and together with S1.

## S9: Offbeat and syncopation, then flipped

**When:** the counter line should answer itself over two bars.

**Play:**

```strudel
// key: F:minor
// bars: 2
n("<[~ ~ 0 ~ ~ ~ 7 ~] [~ 7 ~ ~ ~ 0 ~ ~]>").scale("F3:minor")
```

**Why it works:** the first bar places the two notes one way, the second bar mirrors them. Two notes per bar are enough
because the ear connects them across the bar line.

**Vary:** the octave in the second bar, or the flat second (phrygian) instead of the octave.

**Check:** `periode_takte: 2`.

## S10: Leave the root

**When:** the counter line works but everything sits on one tone; you want harmony and tension against the base sequence.

**Play:**

```strudel
// key: F:minor
// bars: 2
n("<[~ ~ 2 ~ ~ 4 ~ ~] [~ ~ 4 ~ ~ 6 ~ ~]>").scale("F3:minor")
```

**Why it works:** the base sequence holds the root; the counter picks other tones of the scale (third, fifth, seventh), so
the two together imply a chord without a chord part.

**Vary:** one tone per bar only; the third gives colour, the seventh gives longing, the second gives rub.

**Check:** all notes in the key; if the track has a chord progression, the counter's tones should be chord tones of the
chord under them (see `harmony.md`).

## S11: Arpeggio as a base

**When:** a figure built from a chord should carry a section; a common base for both hypnotic and melodic tracks.

**Play:**

```strudel
// key: F:minor
n("0 2 4 7 4 2 0 2 4 7 4 2 0 2 4 7").scale("F2:minor").clip(0.6)
```

**Why it works:** the chord tones in turn give harmony and motion at once; a six-step cell over sixteen steps shifts like S6.

**Vary:** drop single steps to make rests; put one tone up an octave as a peak; change the chord every two bars with `<>`.

**Check:** `periode_takte: 1`.

## S12: A phrase-end turn

**When:** the sequence should change at the end of every four bars without the human noticing a new part.

**Play:**

```strudel
// key: F:minor
// bars: 4
n("<[0 ~ ~ 0 ~ 0 ~ ~]*2 [0 ~ ~ 0 ~ 0 ~ ~]*2 [0 ~ ~ 0 ~ 0 ~ ~]*2 [0 ~ ~ 0 ~ 0 ~ 3]*2>").scale("F2:minor")
```

**Why it works:** three bars of repetition build an expectation; one changed note in the fourth bar marks the phrase end and
makes the return to bar one feel like a new start.

**Vary:** the change can be a rest, an octave, the flat second or a single long note.

**Check:** `periode_takte: 4`; the change sits at the end, not in the middle.

## S13: The patch makes the sequence

**When:** the notes are right but the sequence sounds flat, or the human wants "the same, but different".

**Play:** keep the pattern, change the sound. A short decay and a closed filter make S1 a pluck that ticks; a longer decay
with some resonance makes it roll; an open filter with drive makes it aggressive. Use `klang` on the track's instrument, or
ride `cutoff` over bars with `geraet_param_setzen` (see `sound.md`).

**Why it works:** in this music the timbre carries as much of the idea as the notes. The same three notes can be the whole
track if the sound moves.

**Check:** one sound change at a time, a few bars each; the human picks.

## S14: A counter line with real counterpoint

**When:** the human asks for a counter-melody, or a second line sits *beside* the first without becoming one thicker line.

**Play:** four rules, not taste. Against a melody in G minor whose first bar is `bb4 d5 c5 bb4 g4`, the counter under it is:

```strudel
// key: G:minor
// bars: 1
// the bar under bb4 d5 c5 bb4 g4, over Gm9
note("a3@2 f3@2 g3@4 a3@4 c4@4")
```

**Why it works:**

1. **Contrary motion.** Where the melody rises the counter falls, and the other way round. Two lines moving in the same direction
   are not two voices, they are one thick voice.
2. **Complementary rhythm.** Hold where the melody moves, move where the melody holds. If both rest at once the music stops; if
   both move at once it turns to noise.
3. **A different register.** Put the counter an octave or a tenth away. Two lines in the same octave fight over the same masking
   band whatever notes they play.
4. **Do not double the third.** Lean on the 7th and the 9th (f and a over Gm9), tones the melody does not have, and keep
   the third (bb) out. Two lines that share the third only make the third louder.

**Vary:** if the melody has a chromatic turn, answer it in the same bar with the opposite direction in the counter, so both
lines lean against each other without touching. Swap the roles in the second half of the phrase: the counter takes
the strong beats and the melody answers (a development section).

**Check:** each line must be readable alone: stop the melody for four bars, does the counter still make a phrase? Then play both:
no two attacks in the same 16th at the same pitch.

**Pitfall:** writing the counter as a harmony of the melody (thirds and sixths below, note for note). That is a doubled line;
counterpoint needs its own rhythm.

## S15: A riff is an attack pattern, not a note list

**When:** the human asks for a style built on *playing* (heavy metal, funk, a ska skank) and the result is rejected as not being
that style at all, or you are about to write a riff.

**Play:** write the **attack** before the notes. A riff is a rhythm pattern with big differences in how each note is hit, and
every part of that comes from the pattern, not from the sound:

- **The muted note (chug, palm mute).** `clip(0.12)` to `clip(0.15)`, quiet, on the root. This is the metronome of the style and
  most of its groove.
- **The ringing note.** `clip(0.85)`, loud, on the accents and the chord changes: it is what the ear waits for.
- **The gap between them.** A riff where every note is the same length is a machine gun, whatever the notes say.

```strudel
// key: E:minor
// bars: 2
// a gallop: three hits per beat, muted light, accented loud
note(cat(
  "[e2,b2] ~ [e2,b2] [e2,b2] [e2,b2] ~ [e2,b2] [e2,b2] [e2,b2] ~ [e2,b2] [e2,b2] [g2,d3] ~ [g2,d3] [g2,d3]",
  "[a2,e3] ~ [a2,e3] [a2,e3] [a2,e3] ~ [a2,e3] [a2,e3] [b2,f#3] ~ [b2,f#3] [b2,f#3] [b2,f#3] ~ [b2,f#3] [b2,f#3]"
)).velocity("[0.95 0 0.42 0.42 0.95 0 0.42 0.42 0.95 0 0.42 0.42 1 0 0.6 0.6]")
 .clip("[0.85 0 0.13 0.13 0.85 0 0.13 0.13 0.85 0 0.13 0.13 0.9 0 0.55 0.55]")
```

**Why it works:** the ear identifies an idiom by its *articulation* long before its timbre. `velocity` and `clip` carry the pattern
here: they decide which notes are choked and which ring, and that ratio *is* the genre. It is the same reason the reggae skank is
short notes on the offbeats rather than a chord part on the beat (`genres.md` G13), and why a funky groove swings the sixteenths
(`rhythm.md` R6) instead of changing the notes.

**Vary:**

- **Two players, not one.** Rock and metal guitar is at least two tracks: the same figure again a third or a fifth higher (a
  harmony guitar), or doubled a little behind. One line sounds like a synth playing a riff; two sound like a band. Put the second
  on another track, a little quieter and slightly late.
- **Power chords, no third.** Root plus fifth (`[e2,b2]`), never the third: a third decides major or minor, and the style wants
  the open, undecided sound.
- **The register.** Write it low and keep it low. The same riff an octave up through a distorted patch is shrill; a root and a
  fifth around E2 to D3 is where the weight is.
- **Tune to the open string.** Metal lives in E, A and D at concert pitch because the low string is that note. A riff in E minor
  an octave down lands as a real instrument; an unrelated key reads as a synth.

**Check:** count the distinct `clip` and `velocity` values in the written riff: one value each is the mistake. `pegel` per
channel: the muted notes sit well under the accents. Ask whether the human could name the style from the rhythm alone with the
sound replaced by a click; if not, the notes are doing the work and they cannot.

**Pitfall:** trying to reach the style through the sound. A drive knob only amplifies what the pattern plays: it turns an even
note list into a louder even note list, which is still not the style. Write the attack first, then find the tone (`sound.md` K22).

## S16: A MIDI stage chain you can bypass

**When:** a feel (chords, scale, arp, velocity, chance, groove) should be tried and taken back in one call.

**Play:** `proj_aendern midi_stufe_setzen {spur_id, midi: {akkord, skala, arp, velocity, chance, groove}}` on an instrument track. The
order of the chain is fixed: chord, scale, arp, velocity, chance, groove. `aus: true` bypasses the whole chain and keeps the
settings; `midi: null` removes it.

**Why it works:** real-time MIDI effects sit on the track, can be changed, bypassed or deleted at any time, and the notes stay
untouched. Source: Pejrolo 2011, real-time MIDI effects.

**Vary:** A/B a feel in a listening round: `aus: true` against `aus: false`; the same chain with another `saat`.

**Check:** `proj_lage` midi: `zaehler.verloren` stays 0, `ein` and `aus` count what went in and out.

**Pitfall:** the stage is per track, not per section; for a section with another feel use a second track or clip. Project
instrument tracks only, not live Strudel streams.

## S17: The arpeggiator as a move at section boundaries

**When:** a held chord clip needs rhythm and a change at a boundary without new notes.

**Play:** `midi_stufe_setzen arp {muster, sync, rate, oktaven, gate}` under a held chord clip.

```
muster:   up | down | updown | downup | played | random | chord
rate:     sync true 1/16 (1/16t or 1/8t for triplet feel), or sync false hz 0.5..40
build:    oktaven 2, muster updown, gate 0.5          break: oktaven 1, muster played, gate 0.9
```

`gate` 0.3 is staccato, 0.9 legato. Combine with `velocity kurve` and `chance` on the same stage.

**Why it works:** direction, velocity, range, length of the notes and octave span are the arpeggio's parameters; changing one at
a boundary reads as a new section. Source: Pejrolo 2011, arpeggiator.

**Vary:** `chance` 80 for dropouts; `rate` 1/16t in the second 8 bars.

**Check:** `proj_lage` midi `arp` shows `schritt_ms` and `gate_ms` at the project tempo.

**Pitfall:** H12 and S11 write arpeggios by hand in Strudel; use the stage when the clip is a chord and you want to change the
arp without rewriting it.

## S18: Small pitch gestures: slide in, light vibrato, fall-off

**When:** a synthesised lead is stiff, or a phrase ends with nothing marking its end.

**Play:** vibrato only on notes of half a bar or more, through a vibrato knob where the instrument has one (`knobs.md`: chip-dreieck
k3, fm-lead k3, hartsync-lead k6, chip-puls k5):

```text
werte k6 1/16 .1 . . . . . . . .6 . . . . . . .
```

elsewhere a `modulation` slot with an LFO to `osc.hz` at about 5 to 6 Hz and a few cents of depth. The fall-off: on the last
note of a 4 or 8-bar phrase only, a short falling run with a long note length, on an instrument with a glide knob
(`bass-banddrive` k9):

```strudel
// key: C:minor
// bars: 4
note("<[c3 ~ eb3 g3 ~ c4 bb3 g3]!3 [c3 ~ eb3 g3 ~ bb3 g3 eb3]>").clip("<1!3 1.2>")
```

Pair it with a short last note and a delay throw (M10). A SEQ `transpose` lane on its own is a step, not a glide.

**Why it works:** slides and light vibrato cover the stiffness of a synthesised patch; short and long drops, a falling pitch at
the end of a phrase, mark the end. Source: Pejrolo 2011, pitch bend, modulation and drops.

**Vary:** slide in on the first note of a phrase (a one-step transpose offset); fall-off only every second phrase.

**Check:** `oszilloskop` or `spektrum` shows the pitch moving on the long notes only. The late start of the vibrato is our
taste, not the book's.

**Pitfall:** vibrato on every note; it turns to a wobble.

## S19: Articulation as a per-step lane

**When:** a string, pluck or guitar part sounds the same on every note.

**Play:** write the notes first, then a second pass: a SEQ lane on the instrument's strong articulation knob, per step. On
`saite-gitarre`, k2 Damping is strong in `knobs.md`: high damping is a muted note, low a ringing one.

```text
folge git bk:saite-gitarre 1bar
noten git 1/8 c1 c1 g1 c1 eb1 c1 g1 bb0
werte k2 1/8 .9 .9 .1 .9 .1 .9 .1 .9
werte len 1/8 1 1 2 1 2 1 2 1
```

Change the order of the muted and ringing steps per section.

**Why it works:** switching between articulations inside one part is what keeps a string part alive. Source: Pejrolo 2011,
articulation changes.

**Vary:** a ringing note on the downbeat only; add a `clip` change (R19) on the muted steps.

**Check:** `spektrum`: the muted steps are darker; a knob without effect in `knobs.md` is the wrong lane.

**Pitfall:** the knob numbers are per graph; read `knobs.md` and do not copy k2 to another instrument.

## S20: A 16-step arp with holes at steps 5 and 11

**When:** an arpeggio under a sustained pad is regular and sounds like a machine.

**Play:** 16 eighths over two bars (a two-bar cycle), steps 5 and 11 off, so the gaps do not sit on the bar lines:

```strudel
// key: A:minor
// bars: 2
n("0 3 5 7 ~ 3 5 7 0 3 ~ 7 5 3 0 7").scale("A2:minor").slow(2).clip(0.6)
```

Or the MIDI stage (arp, rate 1/8, 16 steps). Put it on a short pluck next to the sustained pad (K17).

**Why it works:** the book: mix things up by skipping a few steps in odd places. Holes at 5 and 11 are asymmetric in the cycle, so the figure
phrases against the pad instead of ticking.

**Vary:** a shorter gate for staccato; low, high or wide transposition of the span.

**Check:** the render shows two silent eighths at distinct positions, not at the start of a bar.

**Pitfall:** holes at steps 1 and 9: they only look like a rest on the bar line (`sequences.md` S17 for section boundaries).

Source: Pejrolo/Metcalfe 2017, arpeggiator with skipped steps.

## The rule behind this file

Fix the rhythm with on-beat, offbeat and syncopation first. Then add variation through velocity, note length and pitch, one
at a time. A sequence that keeps time needs a reduced counter line above it, not a second busy line beside it.
