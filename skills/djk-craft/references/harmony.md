# Harmony: key, chords, stabs, pads, and the way from chord to figure

How to choose a key and a mode, build chords that sit in it, move between them, play them as stabs or pads, and turn them into
an arpeggio and a figure. Read the first card before anything else: many tracks need only a root note, and then the rest of this
file is optional. Examples sit in F or A minor; to move one, change the scale, not the numbers. Chords are written as scale
degrees (`[0,2,4]` is a triad on the root) so they stay in key. One block holds a whole progression with `<...>`, one entry per
bar, so the period is 2, 4 or 8 bars.

## H1: Does this track need chords?

**When:** before the first note of a new track, to decide how much harmony it gets.

**Play:**

```strudel
// key: F:minor
n("0 ~ ~ 0 ~ ~ 0 ~ 0 ~ ~ 0 ~ ~ 4 ~").scale("F1:minor")
```

**Why it works:** this is the whole harmony of a kick-and-bass track: a root, and one move to the fifth at the end of the bar.
Hard, hypnotic and raw techno often needs no more. A track that is carried by chords (melodic techno, progressive, deep house)
gets its chords first, with a plain sound, then the bass on their roots, then the drums. Decide this before you start, because
it sets who adapts to whom: if kick and bass lead, the chords follow the bass; if chords lead, the kick is tuned to them.

**Vary:** for a chord track, go on with H5 and H8. For a line-only track, add the flat second (H4) or one moving tone (H16)
and stop.

**Check:** `proj_lage` shows the key if one is set. The kick's fundamental should be a note of the key; a fixed 50 Hz is not a
note (G1 is about 49 Hz, G#1 about 52 Hz, F1 about 44 Hz, A1 55 Hz). Use `spektrum` on the kick to find where its energy sits.

**Pitfall:** adding chords to a track that already works with a root line. Harmony in a hard track is a spice: a short stab or
a surface, not a progression.

## H2: Root and scale

**When:** you start a track and have to say which key it is in.

**Play:**

```strudel
// key: F:minor
// bars: 1
n("0 1 2 3 4 5 6 7").scale("F2:minor")
```

**Why it works:** the scale lists the allowed notes, so a pattern written in degrees cannot hit a wrong one. Minor is the
normal case of the genre. Roots from F to A (and the notes between) suit electronic music, because kicks and subs live there:
low enough to feel, high enough that small speakers still show the note. Natural minor is also called aeolian.

**Vary:** other roots, same pattern: `"G2:minor"`, `"A2:minor"`. Other colours of minor: H3 (dorian, lifted sixth) and H4
(phrygian, flat second).

**Check:** `jam {}` answer shows no note outside the key. In a project, `tonart_setzen {grundton, skala}` (C = 0, F = 5, A = 9)
marks the key in the note editors; it moves no notes.

## H3: Dorian, minor with a lifted sixth

**When:** minor sounds too dark or too sad, but major is too happy.

**Play:**

```strudel
// key: A:dorian
n("<[0,2,4] [3,5,7]>").scale("A3:dorian")
```

**Why it works:** dorian is minor with a raised sixth (A dorian has F sharp where A minor has F). Playing from the root chord
to the chord on the fourth degree makes that raised note audible at once, and the colour is open and a little hopeful without
turning bright. The cadence is weak, which suits a loop that never needs to arrive.

**Vary:** swap the second chord for the chord on degree 1 (`[1,3,5]`) for the same colour; go back to plain minor
(`"A3:minor"`) for the darker bars of a section, so the track moves between the two.

**Check:** the raised sixth is the only difference to minor, so a clip in dorian should contain it at least once: count it in
the `jam {}` answer or the note list. Listen for a lift on the second chord.

**Pitfall:** staying on the root chord only. Without the fourth or the second degree nobody hears the mode.

## H4: Phrygian, the flat second

**When:** you want dark, tense or menacing without more notes.

**Play:**

```strudel
// key: F:phrygian
n("<[0,2,4] [0,2,4] [1,3,5] [0,2,4]>").scale("F3:phrygian")
```

**Why it works:** phrygian is minor with the second note lowered by a semitone. The chord on that note (a major chord a
half-step above the root) pulls against the root like a weight, and falling back to the root chord feels like relief. One
step of a single semitone is enough.

**Vary:** put the same flat second in the bass or in a single high note of a figure (see `sequences.md`) and keep the chords
plain; hold the half-step chord two bars for a heavier version.

**Check:** the chord on the second degree should be the only change in the clip. Listen: if it sounds like a siren,
it is too high or too loud: lower the octave.

## H5: A triad and a seventh chord

**When:** you need a chord from the scale and have to build it yourself.

**Play:**

```strudel
// key: F:minor
n("<[0,2,4] [0,2,4,6]>").scale("F3:minor")
```

**Why it works:** a triad is a root plus the notes two and four degrees above it, so stacking every other scale tone gives a
chord of that scale: here F, A flat, C (minor). Adding the note six degrees above gives the seventh chord (E flat), which is
softer and more open: it is the usual choice in deep, tech and minimal styles, and gives a darker, more serious mood.
Light triads suit the bright, uplifting end of the genre.

**Vary:** a chord can also be written by note names, `note("[f3,ab3,c4]")`; degrees move with the key, names do not. In a
light track use one seventh chord just before the end of a phrase for tension; in a deep or minimal one, sevenths throughout.

**Check:** `jam {}` answer shows the chord events as 3 or 4 simultaneous notes, all in key.

**Pitfall:** a chord written low, in the bass register, next to a bass on its root: the low end gets muddy. Keep chords above
the bass.

## H6: Moving a chord inside the scale

**When:** you have one chord and need the next ones.

**Play:**

```strudel
// key: F:minor
n("<[0,2,4] [3,5,7] [4,6,8] [0,2,4]>").scale("F3:minor")
```

**Why it works:** the same shape (root, plus two, plus four) placed on another degree gives the chord that belongs to the
scale there, so no note can fall outside, and the quality (minor, major, diminished) arrives by itself: here F minor, B flat
minor, C minor, F minor. If you move chords by note names instead and one tone lands outside the scale, move only that tone
until it fits, not the whole chord. No chord is forbidden; only whether it sits in the scale matters.

**Vary:** the chord on degree 1 (`[1,3,5]`) is diminished: use it sparingly. Keep the chord shape and change the degrees to
get other progressions.

**Check:** read the progression: first and last chord contain the root (0). The `jam {}` answer shows `periode_takte: 4`.

**Pitfall:** stepping the shape by one degree each time: neighbouring chords share no tone and the progression falls apart (H8).

## H7: Inversion as a mood knob

**When:** a chord sounds too cheerful, too bright, or too wide.

**Play:**

```strudel
// key: F:minor
n("<[0,2,4] [-3,0,2]>").scale("F3:minor")
```

**Why it works:** the second chord has the same three tones; only the top one is moved down an octave, so the lowest note is
no longer the root. The harmony is the same but the sound is darker and heavier. This is the cheapest way to change a mood: no
new notes, no new chord.

**Vary:** also try lowering the middle tone (`[-5,0,4]`) or lifting the root up (`[2,4,7]`); the lowest note changes the
colour most. Use one inversion per bar of a progression to let a single tone move.

**Check:** the lowest note of the chord is what the ear follows. Measure with `spektrum` that the chord does not fill the bass
range; the human listens for brighter or darker, not for correct or wrong.

## H8: Common tones, so the chords belong together

**When:** a progression sounds as if every chord opened a new door.

**Play:**

```strudel
// key: F:minor
n("<[0,2,4] [0,3,5] [0,2,5] [0,2,4]>").scale("F3:minor")
```

**Why it works:** from one chord to the next, at least one tone stays, better two. Here the root F is in every chord, and the
chords share A flat or D flat as well: F minor to B flat minor shares F, B flat minor to D flat shares F and D flat, D flat to
F minor shares F and A flat. The held tone ties the progression into one mood. The count by degrees: chords two or five degrees apart
share two tones, three or four apart share one, neighbours share none (see H6).

**Vary:** reorder the same chords (`[0,2,4] [0,2,5] [0,3,5] [0,2,4]`): each pair still shares tones. A change with nothing in
common is a deliberate break, for example into a new section.

**Check:** count the tones in common for each change; zero means a break. First and last chord both contain the root.

**Pitfall:** four chords with no common tone in a row: sounds like a loop of unrelated chords.

## H9: Two to four chords, and not every bar

**When:** the progression is busy, restless or too long to stay under a groove.

**Play:**

```strudel
// key: F:minor
n("<[0,2,4] [0,2,4] [5,7,9] [5,7,9] [3,5,7] [3,5,7] [0,2,4] [0,2,4]>").scale("F3:minor")
```

**Why it works:** three different chords over eight bars, each held for two. Two chords can be enough for a whole track; four is the
usual maximum. The change comes every second bar, which leaves room for the groove and a new element at each change. The
first and last chords are the root chord, so the loop closes and starts again with no jolt. Unequal lengths make it less
predictable: hold one chord for four bars, the next for one, and repeat that pattern so the listener
can still count the change (H30).

**Vary:** common four-chord loops in minor use the chords on the 1st, 6th, 4th and 5th degree (or 1st, 5th, 6th, 4th), one per
bar; stretch one of them. A seventh on the second-last chord adds tension.

**Check:** `jam {}` answer shows `periode_takte: 8`; the root chord sits on bars 1 to 2 and 7 to 8. Listen for the chord change:
it should feel like a breath, not a jump.

**Pitfall:** a new chord on every bar with a new drum fill on every bar. Change one layer at a time.

## H10: Chord stabs

**When:** the track needs a chord hit that rides on the groove, in techno, deep house or tech house.

**Play:**

```strudel
// key: F:minor
n("<[~ ~ [0,2,4] ~ ~ ~ [0,2,4] ~ ~ ~ [0,2,4] ~ ~ ~ [0,2,4] ~] [~ ~ ~ [0,2,4] ~ ~ ~ ~ ~ ~ ~ [0,2,4] ~ ~ ~ [0,2,4]]>").scale("F3:minor").clip(0.9).velocity("0.8")
```

**Why it works:** a stab is a chord (triad or seventh chord on the root) played very short, one sixteenth, at most an eighth.
Bar 1 puts the hits on the offbeat eighths (the gap between the kick hits); bar 2 pushes them one sixteenth before the beat
(steps 4, 12 and 16), which pulls the groove forward. Both leave the kick and the downbeat free.

**Vary:** make the stab longer with `[0,2,4]@2` (an eighth); lower the velocity on the second and fourth hit; raise the stab by
an octave (`F4:minor`); filter it (cutoff, with a filter on the track).

**Check:** `pegel` on the stab's track against the kick's: the stab should sit clearly lower. Listen: the kick must stay clear.

**Pitfall:** a long stab on the beat. It covers the kick and the bass, fills the gaps the groove needs, and the track seems
to stumble. Short, off the beat, or both.

**Pitfall:** a stab that never lands on a beat. The regular offbeat eighths above carry their own anchor: the ear counts the
pulse against the kick. A syncopated figure (hits on 16th steps 2, 6, 8 and 12, say) has no such pulse, and a stab with no
note on any beat gave the human no way to find the bar ("it keeps tripping me out of the beat"). Give a syncopated stab at
least the downbeat, and check that its effect chain has no echo that is not tied to the tempo.

Source: Snoman 2025, techno chords and stabs: a triad or seventh chord on the root, sampled or played as one key, or a four-bar
pad time-compressed to a 1/16 or 1/8 note. For the studio that is the same short chord written by hand.

## H11: A pad under the track

**When:** the track needs a surface or a mood bed, but the groove should stay clear.

**Play:**

```strudel
// key: A:minor
n("<[0,2,4] [5,7,9] [2,4,6] [0,2,4]>").scale("A3:minor").clip(1).velocity(0.35)
```

**Why it works:** a pad is the opposite of a stab: every chord long, one per bar, low velocity so it sits behind the drums, and
few voices (three notes, not seven). Few and quiet voices leave the groove and the bass free.

**Vary:** two voices only (`[0,4]`) for a thinner pad; hold each chord for two bars (`<... >` with every entry written twice);
move the pad up an octave when the bass is busy.

**Check:** `spektrum`: the energy of the pad should lie above the bass, around the low-mid range and higher, and `pegel` should
show it clearly under the kick. If the kick no longer punches, lower the pad or filter its low end.

**Pitfall:** a pad that sets the roots in the same octave as the bass.

## H12: From the chord to an arpeggio

**When:** a chord progression stands and needs movement, or a melody.

**Play:**

```strudel
// key: F:minor
n("<[0 2 4 2]*4 [0 3 5 3]*4 [0 2 5 2]*4 [0 2 4 2]*4>").scale("F3:minor").clip(0.5).velocity("[1 0.5 0.7 0.5]*4")
```

**Why it works:** the arpeggio plays the tones of each chord one after the other on sixteenth notes, the root first. The
order of positions is the same for every chord; only the tones are the chord's. The change of chord is audible as a change of
tones, while the rhythm stays the same, so it still feels like the same part.

**Vary:** go up only (`0 2 4 7`), up and down, or skip the top note. Slow it to eighths (`*2`) for a calmer version. Keep the
chord track as pad behind the arpeggio.

**Check:** `jam {}` answer shows `periode_takte: 4` and no note outside the key; the pattern has 16 notes a bar. Listen: the
first note of each bar should be the root of that chord.

**Pitfall:** a different arpeggio shape for each chord. The sameness is what holds it together.

## H13: From the arpeggio to a figure

**When:** the arpeggio is too even and sounds like an exercise.

**Play:**

```strudel
// key: F:minor
n("<[0 ~ ~ 2 ~ ~ 4 ~ 2 ~ ~ 4 ~ ~ 2 ~] [0 ~ ~ 3 ~ ~ 5 ~ 3 ~ ~ 5 ~ ~ 3 ~] [0 ~ ~ 2 ~ ~ 5 ~ 2 ~ ~ 7 ~ ~ 2 ~] [0 ~ ~ 2 ~ ~ 4 ~ 7 ~ ~ 9 ~ ~ 7 ~]>").scale("F3:minor").clip(0.6)
```

**Why it works:** the rhythm is fixed for every chord (3 + 3 + 2 sixteenths, twice) and each bar uses the tones of its chord.
From bar to bar the shape is carried to the new chord and at most one note changes (bar 3 lifts one note to the octave); the
biggest change waits for the end of the phrase (bar 4 climbs). A figure that repeats with tiny changes sounds like a melody and never like a loop that was copied.

**Vary:** remove one note from the middle of a bar; lift only the highest note of a chord (a peak that comes once per bar);
or make a longer arpeggio that changes chord every second bar and breaks upward now and then.

**Check:** compare the four bars: same positions (same `~`), bar 2 only carries the shape to the new chord, bar 3 changes one
note, bar 4 more. The human listens
for whether the top notes carry the figure. Test with a plain sound before any sound design.

**Pitfall:** changing the rhythm and the tones in the same bar. Change one thing.

## H14: Bass on the chord roots

**When:** a chord progression stands and the bass has to fit it.

**Play:**

```strudel
// key: F:minor
n("<[0 ~ ~ 0 ~ ~ ~ ~ 0 ~ ~ 0 ~ ~ ~ ~] [3 ~ ~ 3 ~ ~ ~ ~ 3 ~ ~ 3 ~ ~ ~ ~] [5 ~ ~ 5 ~ ~ ~ ~ 5 ~ ~ 5 ~ ~ ~ ~] [0 ~ ~ 0 ~ ~ ~ ~ 0 ~ ~ 0 ~ ~ ~ ~]>").scale("F1:minor").clip(0.8)
```

**Why it works:** the bass plays the root of whichever chord is sounding, so the chord part and the bass agree about where
they are. The pattern is the same in every bar; only the note changes. The chords sit in a higher octave, so the root is not
doubled in the same range. Where a chord is built from a bass line, take the bass notes as chord tones.

**Vary:** move to the fifth in the last bar for a lift; play the root on every second beat only; add an octave jump on the last
step. Anything other than the root needs a reason you can name.

**Check:** `spektrum`: the lowest energy belongs to bass and kick only. Check that each bar's bass note is the root of that bar's chord.

**Pitfall:** bass and chord on different roots (a bass in the key of the old chord). It sounds like a mistake.

## H15: One chord only

**When:** dub, minimal and some hypnotic techno: the track does not move through chords at all.

**Play:**

```strudel
// key: F:minor
n("~ ~ ~ ~ ~ ~ [0,2,4,6] ~ ~ ~ ~ ~ ~ ~ [0,2,4,6] ~").scale("F3:minor").clip(0.2).velocity(0.7).delay(0.5)
```

**Why it works:** a single seventh chord, short, on two offbeats a bar. Because the chord never changes, the interest sits in
the timing, the length and the echo. The gap after each hit carries the groove. The echo repeats the chord into the space.

**Vary:** move one hit a sixteenth earlier; lengthen the echo; filter the chord up and down over eight or sixteen bars; add a
second chord a fifth higher only at a phrase end.

**Check:** the `delay` field needs a send of the track to a delay return in the studio; otherwise the answer says it is ignored.
Measure with `pegel` that the echo does not rise above the chord. The human listens for space.

**Pitfall:** filling the bar with more hits. The track is the pause.

## H16: Tension from one moving tone

**When:** a single chord is boring, but the track should not change chords.

**Play:**

```strudel
// key: F:minor
n("<[0,2,4] [0,2,3] [0,2,4] [0,2,5]>").scale("F3:minor").clip(1).velocity(0.5)
```

**Why it works:** two tones stay (root and the note two degrees above) while the top tone steps from the fifth to the fourth,
back, then to the sixth. The ear follows the one note that moves and hears a progression, though nothing else changes.
The root stays in every bar, so the harmony never leaves home.

**Vary:** hold each chord two bars; move the tone only every fourth bar; move it in the pad and keep the stab still; or move the
bass note instead and leave the chord.

**Check:** only one note of the chord differs from bar to bar: count them in the `jam {}` answer. Listen for tension and
release: the bar with the fourth leans, the one with the sixth is the darkest.

**Pitfall:** moving two tones at once: then it sounds like a new chord again.

## H17: Too cheesy

**When:** the human says it sounds cheesy, too happy, like a ringtone or a pop hook.

**Play:**

```strudel
// key: A:major
n("0 2 4 7 9 7 4 2 0 2 4 7 9 7 4 2").scale("A4:major")
```

and the same idea, made darker and sparser:

```strudel
// key: A:phrygian
n("0 ~ ~ 0 ~ ~ 2 ~ 0 ~ ~ 0 ~ ~ 1 ~").scale("A3:phrygian")
```

**Why it works:** the first block is a major key, high, with every step filled and wide jumps; that is the pop sound. The second
drops the register, uses the minor-family scale with the flat second, plays only six of sixteen steps and moves by small
steps. Fewer, lower, darker notes with space between them.

**Vary:** one change at a time. First drop one octave; then switch to minor; then take out half of the notes; then use the
flat second once. Or leave the third out of the chord: a root and a fifth sounds neither happy nor sad.

**Check:** count the notes per bar and the largest jump. The ear decides when it is no longer cheesy; stop at the first step
that does it, and do not use the whole list.

**Pitfall:** treating the chords as the cause when the timbre (a bright, wide, sweet preset) is. Try the plain sound first.

## H18: Live harmony lane

**When:** several live streams (bass, pad, melody) must change chords together, over running decks.

**Play:**

```text
harmonie {folge: "Am F C Am", takte_je_akkord: 2, tonart: "A minor", ab: "phrase"}
```

then, in a stream pattern (`strudel`):

```text
n("0 ~ 0 ~ 7 ~ 0 ~").harm(2)        // bass on degrees of the lane key
n("[0,1,2]").akkordton(4)            // pad: the tones of the chord now sounding
```

**Why it works:** the lane is one repeating chord sequence the streams follow. One call changes all of them at the same
downbeat, so bass, pad and melody never disagree. `probe: true` checks the chord symbols first; `aus: true` switches it off.

**Vary:** `takte_je_akkord` 1, 2, 4 or 8; `ab: "takt"` for the next bar; `anker_takt` for an exact bar.

**Check:** `lage` shows the chord now and the bar of the next change; `studio` status reports per stream how many planned
notes lie outside the lane. Listen for a change that lands on the downbeat.

**Pitfall:** the lane is for live streams. A jam track does not read it: write its chord tones yourself, as in H5 and H8. In a
production project the key is `tonart_setzen`, and `proj_aendern` `harmonie_setzen` writes a chord lane the project follows.

## H19: Bring a module into the key of the deck

**When:** a module or loop is to be played with the track on the master and sounds off against it.

**Play:**

```text
modul_tonart {slot: "A"}
```

**Why it works:** the tool moves the whole module by the shortest distance to the key of the deck on the master (at most six
semitones up or down; a relative major and minor count as equal, so A minor to C minor is three semitones). It moves MIDI
notes and stem clips; drum tracks stay as they are. One undo step; calling it again changes nothing.

**Vary:** if the shift is large, pick another module instead.

**Check:** `modul_stand` shows `tonart_abstand` per slot. Reasons for refusal: `kein_deck`, `tonart_unbekannt`, `slot_leer`.
Listen to bass and pad together, not each alone.

**Pitfall:** a large shift on stem clips: they are pitch-shifted, so the sound changes. Prefer a small distance.

## H20: Four-note chords: the position rotates, few tones move

**When:** the chords are right but each one starts from the same place, so the progression sounds like four separate blocks, or a
pad or stab is the main voice of the track (deep house, 122 BPM).

**Play:** seventh chords, four tones, and a position that changes from chord to chord. The first four chords of a sixteen-bar
progression that one live session played as a stab at 122 BPM (G minor: Gm7, Cm7, Ebmaj7, then an F chord with its root doubled),
in the positions it used:

```strudel
// key: G:minor
// bars: 4
note("<[g3,bb3,d4,f4] [c4,eb4,g4,bb4] [eb3,g3,bb3,d4] [f3,a3,c4,f4]>")
```

**Why it works:** the position moves the chord up and down inside one octave and a half, so the top of the chord is not always
the same tone; that is the rotation. The same chords can also be led by the smallest steps: keep the tones two chords share
and move only the others by one or two semitones. For the first three chords, then F7 in place of the F chord, one close choice is Gm7
`[g3,bb3,d4,f4]`, Cm7 `[g3,bb3,c4,eb4]`, Ebmaj7 `[g3,bb3,d4,eb4]`, F7 `[f3,a3,c4,eb4]`: the moves are 4, 2 and 5 semitones in total, two tones
stay on the first change and three on the second. Counting the moves is arithmetic, not a measure of how it sounds.

**Vary:** play the same chords as an arpeggio, up in one bar and down in the next (`[g3 bb3 d4 f4] [bb4 g4 eb4 c4]`, as the
session's pad did); or take the close choice for a pad and the rotating one for the stab.

**Check:** count in the text the tones two neighbouring chords share; all four chords inside the key; the `jam {}` answer shows
`periode_takte: 4`.

**Pitfall:** the same position for every chord with the root on top: the chords change and the line on top does not move.

## H21: A chord from outside the key: borrowed and secondary dominant

**When:** a progression inside the key is correct and flat, and one bar should lean toward the next chord or colour it.

**Play:** one chord from outside the key leading to one chord of the key. G7 is the dominant of C, so with C minor as the fourth
degree of G minor it is a secondary dominant; the C chord that follows is a C seventh chord with E natural, the major fourth
that the dorian mode lends to minor (H3), a borrowed chord. Both leave the natural minor by one note each, B and E:

```strudel
// key: G:minor
// bars: 4
// out-of-key: 2
note("<[g3,bb3,d4,f4] [g3,b3,d4,f4] [c4,e4,g4,bb4] [g3,bb3,d4,f4]>")
```

**Why it works:** the tritone B to F inside G7 resolves by a semitone each, B up to C and F down to E, into the C chord; that
pull is the whole job of a dominant and holds for any key. One outside chord per four bars is a colour; each bar is a new key.
The live session used the same idea with fifths: in a line of fifth dyads it set `[b3,f#4]` for two steps before `[c4,g4]`,
each tone a semitone from its target (played, not measured).

**Vary:** the dominant of another degree (D7 before the G minor chord, F sharp as the outside note); the borrowed chord alone,
without the dominant before it; a pad that holds the key while the stab plays the outside chord.

**Check:** count the notes outside the key (`// out-of-key` in the block says how many are intended); the chord before the outside
chord shares a tone with it, and the move is by semitones. Ask the human; theory says what leans, not what is wanted.

**Pitfall:** an outside chord in every bar, or one that does not resolve to a chord of the key.

## H22: A melody in four bars: motif, answer, sequence, cadence

**When:** a melody is a row of notes with no shape, or one phrase repeated unchanged (M17).

**Play:** four bars, each with a job. The first four bars of a sixteen-bar melody that one live session played over a 138 BPM
techno track (G minor, lengths in sixteenths):

```strudel
// key: G:minor
// bars: 4
note(cat("bb4@4 d5@2 c5@2 bb4@2 g4@6", "g4@4 a4@2 bb4@2 g4@8", "eb5@4 d5@2 c5@2 bb4@2 a4@6", "a4@6 f4@4 g4@6")).late(0.005).gain(0.85)
```

**Why it works:** bar 1 states the motif: a rise of a third (bb4 to d5), a fall by steps (c5, bb4) and a drop of a third to g4.
Bar 2 answers from the note where bar 1
stopped (g4) and rises instead of falling. Bar 3 brings the fall of bar 1 again (d5 c5 bb4), preceded by a higher start (eb5) and ending on a4 instead of g4. Bar 4 settles on the root (g4) after one dip to f4. Same material, a changed place, a changed length: that is
development, and the ear takes it for one melody.

**Vary:** play the same line a second time as fifth dyads, an octave lower, so each note carries the fifth above it (the
session's `[bb3,f4]@4 [d4,a4]@2 [c4,g4]@2 [bb3,f4]@2 [g3,d4]@6`); a fifth has no third, so it is neither major nor minor and
leaves the chord under it to decide.

**Check:** the four bars differ in their first note and in where they end; the lengths of each bar add up to 16; `periode_takte: 4`.

**Pitfall:** four bars that all begin on the same note and end on the same note: that is repetition with other pitches (M17).

## H23: Phrases sized by breath, with a gap after each

**When:** a lead or a pad line runs on and on, and sounds like a keyboard, not a player.

**Play:** write lines in phrases of two to four beats, with a rest of a sixteenth to a quarter after each, and shape each phrase.

```strudel
// key: C:minor
// bars: 2
note("<[c4 eb4 g4 bb4 g4 eb4 ~ ~] [ab3 c4 eb4 g4 eb4 c4 ~ ~]>").velocity("0.5 0.7 0.9 0.6 0.5 0.4 0.4 0.4")
```

Test: breathe in at the start and out while playing; if you run out of air in the middle, the phrase is too long. A lane on `fader`
or the cutoff with one hump per phrase (`kurve ... dreieck je 1bar`) does the shaping on a pad.

**Why it works:** a keyboard player forgets that wind players breathe, which gives very long unrealistic lines. Source:
Pejrolo 2011, phrasing and breath.

**Vary:** the gap after the second phrase is longer; the contour falls instead of rising.

**Check:** `jam {}` events: every phrase end has a gap, and no run of continuous sound is longer than about two bars.
H22 shapes the line; this card sizes it. M19 rests a hook, this one rests every phrase.

**Pitfall:** a rest in a part whose reverb tail then fills it; check the tail ends.

## H24: Voices as separate lines on separate tracks

**When:** a progression is one block, and its weight cannot shift between voices.

**Play:** in a project (live streams are limited to 8), split a three or four-note progression into one track per voice, with
slightly different graph presets, its own fader and pan (-0.2, 0, +0.2), then an `auto_neu` fader or filter lane on the inner
voice only, or a SEQ `kurve fader` per voice track.

**Why it works:** think horizontally, in lines each section would play, not vertically; separate tracks give separate volume and
pan. Source: Pejrolo 2011, voice lines on separate tracks.

**Vary:** the inner voice swells over a bar (M24) while the outer ones hold; the top voice gets a drift (M22).

**Check:** `pegel` per voice track moves while the sum stays steady; the chord tones stay in key (H8, H16, H20 write the voice
leading itself).

**Pitfall:** four tracks on one graph with identical sound; the voices fuse again.

## H25: Voicing by register: fifths low, no clusters below

**When:** a chord is muddy or beats in the low octaves.

**Play:** write chords as absolute notes: a pad under c3 as an open voicing instead of a close triad on a low root; a bass double stop as a tenth instead of a third:

```strudel
// key: C:minor
// bars: 2
note("<[c2,g2,eb3,bb3] [ab1,eb2,c3,g3]>").clip(0.95)
```

The bass double stop is `[c2,eb3]`; fourths on top (`[f4,bb4,eb5]`) give a bigger sound.

**Why it works:** intervals have register rules; a major or minor third is more realistic as a tenth in the bass. The book
states the low-register rule for brass. Source: Pejrolo 2011, voicing by register.

**Vary:** the open voicing on the verse, the close one on the chorus.

**Check:** `spektrum`: the low band does not beat. H-cards that keep chords above the bass say where; this card says how the
bottom is voiced.

**Pitfall:** applying the brass rule to every instrument without listening.

## H26: One note to a chord, and harmonise keeping the original

**When:** a clip has one note per chord and should play stabs or a pad; or a line needs a second voice in key.

**Play:** `midi_stufe_setzen akkord {intervalle: [3, 7]}` adds those semitones to every key and the original stays; then
`skala {quelle: projekt}` fits the added voices to the key (the chain order is chord, then scale, so this is a diatonic harmony).
[4, 7] and [3, 7] switch the colour between major and minor; [12] or [-12] is an octave layer. Strudel has the same with
stacked `.add(note(n))` lines:

```strudel
// key: C:minor
// bars: 1
stack(note("c3 ~ ~ c3 ~ ~ c3 ~"), note("c3 ~ ~ c3 ~ ~ c3 ~").add(note(3)), note("c3 ~ ~ c3 ~ ~ c3 ~").add(note(7)))
```

**Why it works:** harmonising means transposing the selected notes and keeping the original pitches at the same time; a chord
memoriser plays a whole chord from one key. Source: Pejrolo 2011, chorder and harmonise.

**Vary:** the interval list per section; a third voice at [12].

**Check:** `proj_lage` midi `kette` shows akkord before skala; every sounding note is in the key.

**Pitfall:** H5 to H10 write voicings by hand and can use inversions; the stage only adds fixed intervals.

## H27: Chord strum: stagger the notes by a few milliseconds

**When:** a plucked or keyboard chord sounds like one block.

**Play:** stack the voices with small `late` offsets (in bars; 0.003 bar is about 5.5 ms at 130 BPM):

```strudel
// key: C:minor
// bars: 1
stack(note("c3 ~ ~ ~"), note("eb3 ~ ~ ~").late(0.003), note("g3 ~ ~ ~").late(0.006), note("bb3 ~ ~ ~").late(0.009))
```

In a clip: `noten_aendern wahl` on the chord notes with `verschiebe {beat: 0.01..0.03}` per note. Keep 5 to 20 ms; a down strum on
a downbeat chord, an up strum (reverse order) on a pickup.

**Why it works:** the notes of a played chord lie a few milliseconds apart, which gives the peculiar guitar sound. Source:
Pejrolo 2011, chord timing.

**Vary:** the offsets in reverse order for an up strum.

**Check:** `jam {}` events: the onsets of one chord differ by milliseconds, not beats. H10 writes the chord as one stab; this
card spreads it.

**Pitfall:** offsets above 30 ms turn the strum into an arpeggio.

## H28: Piano: hold chords as a pedal would

**When:** a keys part sounds choppy like a synth stab, not like a piano.

**Play:** set the note length to the chord length instead of a stab clip, and a longer Release knob on the instrument
(`ins-grand-piano-ab80` k5):

```strudel
// key: C:minor
// bars: 2
note("<[c3,eb3,g3] [ab2,eb3,c4]>").clip(0.95)
```

For soft passages lower the velocity and close the cutoff a little (k6).

**Why it works:** a piano part without a sustain pedal is a mistake to avoid. Source: Pejrolo 2011, piano and pedal.

**Vary:** a shorter clip on the last chord before a break. Lifting the pedal on a chord change is our extension, not the
book's rule.

**Check:** `oszilloskop`: no gap between chords; no overlap of the old chord into the new one beyond the release.

**Pitfall:** holding across a chord change on a dense mix; the low notes blur (H25).

## H29: Pure-ratio chord stack by oscillator offsets: 4:5:6 and 4:5:6:7

**When:** a pad or stab on equal temperament sounds "sweet but ordinary" and you want a major chord with no beating between its notes, from a single played root.

**Play:** the major chord sits at harmonics 4, 5 and 6: a major third of 5/4 on the root, a fifth of 3/2. Equal temperament is about 14 cents sharp on the third and 2 cents flat on the fifth. A patch with three oscillators can play the exact ratios as fixed offsets from the root:

| Interval | ratio | cents | semitones to enter | ET value |
|---|---|---|---|---|
| major third | 5/4 | 386.31 | +3.8631 | 400 |
| fifth | 3/2 | 701.96 | +7.0196 | 700 |
| harmonic seventh | 7/4 | 968.83 | +9.6883 | 1000 |
| minor third | 6/5 | 315.64 | +3.1564 | 300 |

On Surge XT: osc 1 at the root, osc 2 `a_osc2_pitch` at +3.8631, osc 3 `a_osc3_pitch` at +7.0196 (add +12 for an octave higher; for the 4:5:6:7 chord of the book put the 7/4 on a fourth voice or an octave
copy). The pitch parameters take semitones (measured on the Surge host: `a_osc1_pitch` 12 sounded at 523.3 Hz against 261.5 Hz at 0, and 3.8631 at 327.1 Hz, a ratio of 1.2508; the -7 to +7 in `surge_bereiche.json` is the raw plugin range, not the unit you enter; osc 2 and 3 are the same parameter type). Check: the peak of osc 2 sits at 1.25 x the root frequency.

For the comparison with the equal-tempered chord, the same stab played as written notes:

```strudel
// key: C:major
// bars: 1
n("<[0,2,4]>").scale("C3:major").clip(0.9)
```

**Why it works:** a pure 5/4 against the root beats at an octave of the root frequency (192 Hz and 240 Hz beat at 48 Hz), so the interval is stable and sweet; the same holds for 3/2. The book recommends the 4:5:6:7 chord as a whole: the 7/4 is odd as an interval by itself but a powerful sound inside the chord.

**Vary:** the 6/5 minor third in place of 5/4 for the minor version; one octave copy of the root in a second oscillator for more weight; hold the chord and let one oscillator drift by 5 to 10 cents (K26) to hear what the exact ratio buys.

**Check:** `hoeren` the stack against the ET chord on the same root: the pure one has a steadier, glassier third. `spektrum`: peaks at 1.00, 1.25 and 1.50 times the root.

**Pitfall:** claiming just intonation for the whole piece. This is a fixed stack on the root of each played note; there is no tuning file or per-note tuning in the studio (no hit in `djk/hand` or `djk/hosts`), so a bass in equal temperament and a pure stab above it differ by a few cents. Use on a pad or stab, not as the tuning of the key. The 7/4 is 31 cents flat of the ET minor seventh, which clashes with any ET instrument holding that note.

Source: van Heerden 2016, the harmonic series and its chords.

## H30: Chords over a held bass note, and a harmonic rhythm you can count

**When:** the progression needs more life but the bass must stay put, as in house; or the chord changes feel random.

**Play:** the bass holds the tonic while the same few chords move above it, some of them inverted so the bass note stays in them:

```strudel
// key: A:minor
// bars: 4
// the bass holds A; the chords are Am, F over A, Am, Dm over A (each has A as its lowest tone)
n("<[0,2,4] [0,2,5] [0,2,4] [0,3,5]>").scale("A3:minor")
```

```strudel
// key: A:minor
// bars: 1
n("0*4").scale("A1:minor").clip(0.9)
```

**Why it works:** an inversion has the same notes as its chord, so it adds variety without wandering far from the last chord, and the
held tonic or dominant ties the changes together. Harmonic rhythm, the pacing of the chord changes, should be symmetrical so the
listener can predict when the next change comes: for example two chords in the first bar, one in the second, two in the third, one in
the fourth, or one chord per bar, or two per bar. The chords may surprise; the moment they change should not.

**Vary:** a suspension: the middle tone of a chord moves up one scale step for a bar (`[0,3,4]` for Am, the third lifted to the
fourth) and must return to the plain chord, or the tension never resolves. A seventh on the fifth degree makes it pull hard
toward the tonic; going to another chord instead of the tonic is the twist.

**Check:** `jam {}` shows `periode_takte: 4` and the lowest note of every chord is the bass note. Count the chord changes per bar:
they repeat every four bars.

**Pitfall:** a suspension that never resolves, or a pedal note that is not in the chord above it for more than a beat (that is a
different, harder sound; write it on purpose).

Source: Snoman 2025, harmonic function: inversions, suspensions, sevenths and harmonic symmetry.

## H31: Rootless four-note chords, one semitone moving, over a straight kick

**When:** a jazz colour over a four-on-the-floor kick: the chord should be rich, stay out of the bass range and change without a jolt.

**Play:**

```strudel
// key: D:dorian
// bars: 2
// Dm9 as 3-5-7-9 (f a c e), G13 as 7-9-3-13 (f a b e): only c moves to b
note("<[f3,a3,c4,e4] [f3,a3,b3,e4]>").struct("~ ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~").clip(0.9).velocity("0.75")
```

**Why it works:** the bass carries the root, so the chord leaves it out and takes 3-5-7-9 (or 7-9-3-5 with the seventh at the
bottom). Between the two chords of a ii-V one tone falls by a semitone and three stay: a clear change that the floor takes as
colour, not as a new part. H16 moves one tone inside one chord; here the moving tone is a change of chord.

**Vary:** hold each chord two or four bars; start from the 7-9-3-5 form (`[c4,e4,f4,a4]` for the Dm9) for a higher stab; move
the key by changing all note names together. Bass under it: B19.

**Check:** count in the text: one note differs between the two chords. No chord tone below c3 (H25), and the bass plays d under
the first and g under the second.

**Pitfall:** adding the root on top of the rootless chord and a bass that also holds it: the voicing turns thick.

Source: Tymoczko 2011, basic jazz voicings (left-hand forms, upper voices by step); web lessons on rootless A and B forms for
the Dm9 to G13 move.

## H32: Jazz comping on the offbeats over a straight kick

**When:** H31 or any short chord is right but sits like an organ stab; it should answer and push like a player comping. H10 has
the basic offbeat stab.

**Play:** one rhythm per 16-bar block. The first pattern answers on the "and" of beats 2 and 4 (steps 7 and 15), the second
leans one sixteenth before beats 2 and 4 (steps 4 and 12):

```strudel
// key: D:dorian
// bars: 1
note("[f3,a3,c4,e4]").struct("~ ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~").clip(0.9).velocity("0.75")
```

```strudel
// key: D:dorian
// bars: 1
note("[f3,a3,c4,e4]").struct("~ ~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~ ~ ~ ~").clip(0.9).velocity("0.75")
```

**Why it works:** none of the hits is on a kick step, so chord and kick read as two voices talking. Both patterns repeat every
half bar, so the pulse stays readable although no hit is on a beat (H10, second pitfall). Jazz teaching names the
"and of 2, and of 4" figure as a comping rhythm of its own. Its other stock figures (a hit on beat 1 plus the "and" of 2, or
the "and" of 1 plus beat 3) put the chord on a kick: keep them for very short hits.

**Vary:** a ghost pair two steps apart (steps 6 and 8, then 14 and 16) at half velocity; let bar 2 hold a single hit so a lead
can speak. Keep the kick straight; swing belongs to the percussion if anywhere.

**Check:** read the steps against 1, 5, 9, 13. Change the comping rhythm at a block line, never together with the chords.

**Pitfall:** two comping rhythms layered on two tracks: the answer disappears into a shuffle of chords.

Source: web lessons on jazz comping rhythms; carrying them onto a straight 16th grid at 136 to 146 BPM is our own derivation
(starting value, not sourced).

## H33: The pivot: the chord stays, only the bass moves

**When:** the track should change harmony without the chord part changing at all.

**Play:** the same four tones d f a c, first over D (Dm7), then over Bb (Bbmaj9 without its root in the chord):

```strudel
// key: D:minor
// bars: 1
note("[d3,f3,a3,c4]").struct("~ ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~").clip(0.9).velocity("0.7")
```

```strudel
// key: D:minor
// bars: 2
note("<[~ d2]*4 [~ bb1]*4>").clip(0.8)
```

**Why it works:** over Bb the tones d f a c are the third, fifth, seventh and ninth, so one new bass note turns i7 into
bVImaj9. The ear hears a chord change that behaves like a bass figure, and the stab keeps its sound and place.

**Vary:** hold each root four or eight bars; make the move the one change of a 16-bar block; let the bass walk into the new
root (B19).

**Check:** the chord block is the same under both roots; only the bass track changes, and its notes are on steps 3, 7, 11, 15.

**Pitfall:** moving the chord as well "to help": then it is an ordinary progression and the surprise is gone.

Source: Tymoczko 2011, bass and upper-voice tritone substitutions, for the idea of the same upper voices over a new root (there
the new root is a tritone away); the Dm7 to Bbmaj9 pivot is our own derivation (starting value, not sourced).
