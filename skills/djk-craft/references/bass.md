# Bass: sub, low end and the bass line

Cards for the bass track and for the bass and kick as one unit: tuning the kick, offbeat, rolling and octave bass, rumble, acid
lines, a sub and mid layer, bass on chord roots, note length against the kick, and the two common faults, muddy and thin.
Pitched blocks use scale degrees (`n("0 2").scale("F1:minor")`, 0 is the root, 7 the octave above). Low notes in hertz:
E1 41.2, F1 43.7, G1 49.0, A1 55.0, Bb1 58.3, C2 65.4. A small speaker drops the lowest notes first, so a bass you cannot hear
on a laptop may still be right. Measure it, then listen on both.

## B1: Low end first: the kick and the bass as one unit

**When:** A new track in techno or house where the kick and the bass carry it, or a track that feels thin or muddy at the
bottom. Decide this before the first melodic note.

**Play:** Studio steps, then the bass line.

1. Fix the key first. Treat the kick as a tuned instrument, not just a drum.
2. Play the kick alone and read `spektrum`: the strongest peak under 100 Hz is its pitch. Find the nearest tone of the scale
   in the table above. The `kick-synth` graph has a Tune knob from 20 to 130 Hz (K14); a kit can be tuned too:
   `kits {aktion: "stimmen", name, tonart}` writes a copy whose tonal sounds sit on the tonic or the fifth, at most three
   semitones away. If neither reaches the tone, choose another sample.
3. Write the bass on that tone or on another tone of the scale. Only one of the two owns the lowest band at any moment.
4. Finish kick and bass together (levels, duck, mono) before you add anything else.

```strudel
// key: F:minor
n("~ 0 0 ~ ~ 0 0 ~ ~ 0 0 ~ ~ 0 0 ~").scale("F1:minor")
```

**Why it works:** A kick with a long tail has a pitch the ear hears. If it is a scale tone, kick and bass agree and the low end
sounds like one big note. If it is not, the two beat against each other and the bottom smears. A kick fundamental of roughly
41 to 58 Hz works well; the roots F to A (44 to 55 Hz) sit inside that, where a club system carries them and a small monitor
still shows them. If the root of your key is higher (C2 is 65 Hz), take a lower tone of the same scale, such as G1.

**Vary:** Sources differ on how low to go. Going lower than the range above only pays off on a large system; work in the
range above unless the room shows otherwise. They also differ on whether kick and bass may start together. It holds when the
kick is short and the bass is long and slow. When both are long, keep them apart in time (free steps), in pitch (another
tone or an octave), or let the kick be the bass. A short click kick has no usable pitch and needs no tuning.

**Check:** `spektrum` on the kick alone, then on kick and bass together: one peak under 60 Hz at a time. Listen for a low
end that sounds like one voice and for a kick that no longer disappears in the bass.

**Pitfall:** Tuning to "about 50 Hz". That lies between G1 and G#1 and fits only those keys.

## B2: Offbeat bass

**When:** Trance, tech house, and anything where the bass should leave the kick alone and push forward.

**Play:**

```strudel
// key: F:minor
n("[~ 0]*4").scale("F1:minor").clip(0.8)
```

**Why it works:** The kick owns steps 1, 5, 9 and 13. The bass plays on 3, 7, 11 and 15, so the two never start together and
the ear hears kick, bass, kick, bass as one stream. The gap before every kick is where the low end breathes.

**Vary:** Fifth or octave on one offbeat: `[~ 0] [~ 0] [~ 0] [~ 4]` (the fifth is degree 4, the octave degree 7). Longer notes
by a larger `clip`, but not past the next kick (B11). Change the pitch every four bars, not every bar.

**Check:** Bass steps in the text: 3, 7, 11, 15; kick steps 1, 5, 9, 13; no step in both. Listen at the kick: no bass tail may
run into it.

## B3: Rolling sixteenth bass

**When:** Peak-time techno, rave and rolling warehouse feels: a continuous bass that keeps the floor moving.

**Play:**

```strudel
// key: F:minor
n("[~ 0 0 0] [~ 0 0 0] [~ 0 7 0] [~ 0 0 0]").scale("F1:minor").clip(0.6).velocity("[0.5 0.9 0.6 0.8]*4")
```

**Why it works:** Every beat starts with a sixteenth of silence, which is exactly where the kick sits. After that, three short
notes roll. One tone carries almost all of it; one octave jump per bar is enough variation. The accents give it a shape that
a flat run does not have.

**Vary:** Raise the filter over the bar for tension (`cutoff`, needs an RB-338 track or a graph with a Cutoff knob). Duck the bass
from the kick (`duck_durch_kick` in `proj_aendern`) for pump; the gap you wrote does most of the work and the duck adds a
little. Remove one note per bar for air.

**Check:** The first step of each beat is a rest. `pegel`: the bass sits below the kick's peak. Listen for rhythm that blurs:
shorten the notes.

**Pitfall:** Writing notes on the kick steps "because it sounds fuller". It is fuller, and it is muddy.

## B4: Rumble

**When:** Dark, hard and hypnotic techno where the kick has a tail that fills the space between hits and there is no separate
bass line.

**Play:** The rumble is the kick, treated. Two devices do it in one step:

- **A new kick:** graph `rumble-kick` on the kick's channel or track. It plays the kick and its tail in one voice; ride `Rumble`
  and `Rumble tone`, choose the figure with `Rhythm`, and pick a preset from dull minimal to hard tech.
- **A kick that already plays** (a machine, a sample, a record): effect `fx-rumble` on its channel. `Rumble` sets the floor,
  `Focus` how much of a full loop goes into it.

A tail of your own (another reverb, another duck) is built by hand:

1. Send the kick track to a return with a dark reverb, fully wet (`return_neu`, `send_setzen`).
2. Put a low-pass on the return (an `eq` stage, `insert_setzen`); start around 100 Hz and listen.
3. Put a compressor on the return keyed by the dry kick track (the `key` of an insert), so the tail ducks while the kick plays
   and swells in the gap.

Where neither is at hand, a stand-in note that grows into each gap does a part of the job:

```strudel
// key: F:minor
n("[~ 0@3]*4").scale("F1:minor").clip(0.9)
```

**Why it works:** The tail of a kick through a long reverb is a low rumble. Cut above the sub and duck it under the next kick,
and it comes up between the hits like breathing. The pump is the sound. Because the low end is made by the kick and its tail,
there is nothing else to fight it.

**Vary:** A longer decay for slower, heavier rumble; a shorter one for tighter. Tune the reverb tail to the key by letting the
kick sit on a scale tone (B1).

**Check:** `spektrum`: strong energy under 100 Hz that dips when the kick hits and recovers in the gaps. Listen for a tail that
clouds the kick; shorten the decay or lower the send.

**Pitfall:** Reverb on a bass track instead of on the kick. That is mud, not rumble.

Source: Snoman 2025, techno bass: in some techno the bass is little more than the reverb tail of the kick, a hall with a long tail,
followed by a compressor keyed by the kick; the ducking adds sideband content that enhances the bass.

## B5: Walking and house bass

**When:** Funky, disco and French house, or any groove that needs a bass that dances and a simple lead above it.

**Play:**

```strudel
// key: A:minor
note("~ a1 ~ a1 ~ c2 ~ a1 ~ e2 d2 ~ ~ g2 f2 e2")
```

**Why it works:** The line is built from the minor pentatonic scale (A, C, D, E, G), with the sixth tone (F)
used as a short passing note. Five tones are enough to groove; the passing note (F) makes it walk. None of the notes starts on
a kick step.

**Vary:** More swing by `.late("[0 0.01]*8")` on the whole line (R6). Fewer notes for deep house, more for funky. A repeat of
a half-bar figure with one note changed in the last bar.

**Check:** Count: five pentatonic tones plus at most one passing tone; no note on steps 1, 5, 9 or 13. Listen whether the
bass and the lead tell the same story or fight: keep the lead simple.

**Pitfall:** A busy bass under a busy lead. Two melodies in the same range read as a jumble.

## B6: Octave bass

**When:** The bass needs movement but only one note, or a track needs a lift without a new part.

**Play:**

```strudel
// key: F:minor
n("[~ 0] [~ 7] [~ 0] [~ 7]").scale("F1:minor").clip(0.7)
```

**Why it works:** The pitch jumps between the root and its octave on the offbeats. The ear hears a bounce that feels like a
melody but never leaves the key. It keeps the kick steps free and costs one note of range.

**Vary:** Swap the order or move the high note to the sixteenth after the low one (`[~ 0 7 ~]`). Keep the low note to the
register where it carries (F1 to A1); the high octave may be filtered or thinned.

**Check:** `spektrum`: the energy of the high octave stays below the lead. Listen for the octave notes sounding like a second
instrument; if so, bring the high note's level down.

## B7: Acid line

**When:** "Acid", a 303-style sound, or a line that is bass and melody in one.

**Play:**

```strudel
// key: A:minor
n("0 0 7 0 ~ 2 0 7 ~ 4 -1 0 ~ 7 0 2").scale("A1:minor").clip("0.5 0.5 0.5 0.5 0.5 0.5 0.5 0.5 0.5 0.5 1 0.5 0.5 1 0.5 0.5").velocity("0.6 0.6 1 0.6 0.6 0.6 1 0.6 0.6 1 0.6 0.6 0.6 1 0.6 0.6")
```

**Why it works:** The line is a plain one-bar sixteenth figure: mostly the root, a few jumps to the octave and one step
below. Four loud steps (velocity 1) are the accents. Two notes are held through to the next step (`clip` 1): that is how a
slide is written. The RB-338 has accent and slide controls; how far a written velocity and a touching note reach them is not
documented here, so judge it by ear. A
simple repeating figure with one or two flourishes works better than a busy one.

**Vary:** Turn the filter over the section (`cutoff` and `resonance`, RB-338); the filter move is the effect, not the notes.
Keep the figure for eight bars and change one accent. Put a delay after the distortion, not before.

**Check:** `spektrum`: the energy moves with the cutoff. Listen for accents that stand out and slides that glide and do not
chop. If an accent is not heard, raise its velocity or open the cutoff on that note.

**Pitfall:** Too many slides and octave jumps: the line turns into a scale exercise. Acid sits in the mids and may share steps
with the kick; a high-pass around 80 to 100 Hz keeps the bottom clean. A twelve-step loop against a sixteen-step kick is a
classic trick, but its period is three bars, so it is not written as a card here.

## B8: Sub plus mid layer

**When:** The bass is thin on a big system or too dull on a small one, or you want weight without losing definition.

**Play:** Two tracks, the same rhythm in two octaves.

```strudel
// key: F:minor
n("[~ 0]*4").scale("F1:minor").clip(0.8)
```

For the sub: a clean sine, mono, no effects. And for the mid on a second track, an octave up with a richer sound:

```strudel
// key: F:minor
n("[~ 0]*4").scale("F2:minor").clip(0.8)
```

**Why it works:** The sub carries the weight a speaker feels. The mid layer carries the pitch that a small speaker can show,
because the upper harmonics tell the ear which note it is. Each owns its own band, so they do not mask each other.

**Vary:** Let the mid layer play a variation (an extra note per bar) while the sub stays plain. Filter the mid more than the sub.
Take the mid away in the break and keep the sub.

**Check:** `spektrum`: a sub peak under 80 Hz and a separate mid band; `proj_analyse` with a comparison strip shows how much
the two overlap. If the two together are weaker than one, the layers are out of phase: high-pass the mid steeply or play it
on another tone.

**Pitfall:** Both layers on the same octave. They cancel at some pitches and the bass gets thinner when you add one.

**In the live mixer** the two layers are two strips, and their low bands do the sharing: in one live session the sub strip had
its low band (`erz/<n>/eq/tief`) at +5 dB and the mid strip at -15 dB, so the mid layer cleared the room for the sub (drum and
bass, 174 BPM; played, not measured, one session). Cut the layer that should not carry weight, before you lift the other.

## B9: Bass that follows the chord roots

**When:** A chord progression carries the track (melodic techno, progressive, deep house) and the bass must agree with it.

**Play:**

```strudel
// key: A:minor
n("<[~ 0]*4 [~ -2]*4 [~ 2]*4 [~ -1]*4>").scale("A1:minor")
```

**Why it works:** Each bar the bass plays the root of that bar's chord (here A, F, C, G). The bass defines the harmony and the
chords above stay off the root, so there is one low note at a time. A simple offbeat rhythm is enough: the movement is in the
roots.

**Vary:** Two notes per chord, root and fifth. Hold the root for a bar and move on the fourth bar only. Leave the pads without
the root so the bass owns it; pad voicings that start on the third or fifth work well.

**Check:** `jam {}` answers `periode_takte: 4`; the bass roots match the chord track bar by bar. Listen for the bass moving a
beat before or after the chord: it should change with it.

**Pitfall:** Pad and bass both playing the root. The bass loses its job and the low end gets muddy.

**When the chords modulate, the bass can stay a pedal point.** One held low note (the tonic) under chords that move keeps the
floor steady and lets the harmony travel above it. Written out in notes, it needs no transposition, and a transposed bass
changes the low end by itself: the same line a fourth higher (`G1` to `C2`) moved the sub from a felt 24 Hz to a booming 32 Hz
(`djk-live`, `references/studio-gotchas.md`, "The bass and its sub"). Use the pedal when a live harmony lane modulates (H18) and
the bass must not follow it: write the pedal in plain notes, since a part on `.harm(...)` follows the lane. Played in one
session, not measured as a general rule; a pedal against chords that stay far from its key reads as tension, so end it on the
bar where the chords return.

## B10: Call and response with the kick

**When:** The kick is broken or syncopated, or the human wants the bass to feel like it answers the drums.

**Play:** The kick:

```strudel
// kit
s("bd ~ ~ ~ ~ ~ bd ~ ~ ~ bd ~ ~ ~ ~ ~")
```

and the bass, which answers after each kick:

```strudel
// key: F:minor
n("~ ~ 0 ~ ~ ~ ~ 0 ~ ~ ~ ~ 0 ~ ~ 3").scale("F1:minor").clip(0.7)
```

**Why it works:** The kick plays on steps 1, 7 and 11 and the bass plays on 3, 8, 13 and 16. The two lines share one rhythmic
space and never start together: they behave as a single instrument with a call and an answer. The result is a groove from two
sparse parts.

**Vary:** Let the bass anticipate a kick by a sixteenth, never on it. Change only one of the two lines at a time. A fill on the
kick can be answered by a rest in the bass.

**Check:** Intersect the step sets: empty. Listen with one part muted: each should still make sense alone.

## B11: How long a bass note may be against the kick

**When:** The bass sounds heavy at the kick, or notes seem to hang into the next hit.

**Play:**

```strudel
// key: F:minor
n("[~ 0@3]*4").scale("F1:minor").clip(0.85)
```

**Why it works:** The note starts on step 2 and lasts three steps, ending just before the next kick (`clip 0.85` stops it a
little earlier). The rule is simple: a bass note fills the gap but does not start on a kick step. When the kick has a
long tail of its own, keep the onsets free first, and let a note run into the kick only if its pitch differs from the kick's.

**Vary:** Rolling sixteenths: `clip` 0.5 to 0.7 per note. Offbeat bass: up to 0.8. Half-bar notes: long, but not on kick steps;
fine in styles where the kick is the click only. In drum and bass or other bass music the notes may be a quarter long or more,
and the movement comes from the filter, not from the notes.

**Check:** Every note ends before the next kick onset. `spektrum`: no double peak when the kick comes. Listen for a note that
swallows the kick.

**Pitfall:** Long notes and a long kick tail in the same octave. Shorten one or move one to another pitch.

## B12: Why a bass sounds muddy

**When:** The human says muddy, boomy or undefined, or the low end has no punch.

**Play:** Steps, in this order.

1. Play kick and bass together and look at `spektrum` under 100 Hz: more than one strong peak means two parts share the band.
2. Free the kick steps in the bass (B2, B3). If it stays muddy, move the bass an octave up or to another scale tone.
3. High-pass the bass (an `eq` stage, `insert_setzen`) just above the kick's pitch, or duck it from the kick
   (`duck_durch_kick`).
4. Take reverb and delay off the bass. Put the low end in mono.
5. Shorten the notes until every one ends before the next hit.

**Why it works:** Mud has a few simple causes: kick and bass at the same pitch at the same time; a sub layer out of phase with
the main bass; a reverb or delay on a low sound; notes that ring into each other; a bass that plays too many low notes.

**Vary:** Choose the first fix that costs the least: shorter notes, then free steps, then a high-pass.

**Check:** `mischung` with a `ziel` (rough genre curves): the low bands against the target. `proj_analyse` with the bass as source and the kick as comparison: the overlap, and its hints `bass_nicht_mono` and `ueberdeckung_tief`. Listen on a small
speaker too.

**Pitfall:** Adding a low shelf boost to "fix" mud. That adds more of the cause.

## B13: Why a bass sounds thin

**When:** The human says thin, small or no power, although the level is fine.

**Play:** Steps, in this order.

1. Look at `spektrum`: is there energy under 80 Hz in the bass track? If not, the sub is missing.
2. Add a sub layer one octave below the main bass, a plain sine in mono (B8), or move the line down an octave.
3. Check the key: a bass root above about 65 Hz has no weight; take a lower tone of the scale (B1).
4. Check the kick: a short click kick with no pitch leaves the bass alone at the bottom; use a kick with a tail.
5. Lengthen the notes if they are very short (`clip` towards 0.9) and check the phase of the layers.

```strudel
// key: F:minor
n("[~ 0@3]*4").scale("F1:minor").clip(0.9)
```

**Why it works:** Thin means the low band is empty or cancels. The sub gives weight, the kick tuned to the key gives the foundation
and longer notes give the ear time to feel the low note. The block above is a sub line on F1 for the case that the main bass
plays on F2; give it a plain sine on its own track.

**Vary:** If it was thin only on a laptop, nothing is wrong with the track: add a mid layer an octave up instead (B8).

**Check:** `spektrum`: a peak at the bass tone under 80 Hz. `proj_lautheit`: the bass track not far below the others. Listen
for a bass that disappears when another part enters.

**Pitfall:** Raising the fader. A thin bass is missing low content, and more level only makes the mids louder.

## B14: One-note bass with a drag

**When:** Hypnotic and deep techno, or any loop where the bass should be simple but alive.

**Play:**

```strudel
// key: F:minor
n("[~ 0]*4").scale("F1:minor").clip(0.8).late("[0 0 0 0.012]")
```

**Why it works:** One note, the offbeat, leaves the kick free. The fourth note is pushed a few milliseconds late. It sounds
lazy, and a small shift in time keeps a repeated pattern from sounding like a copy.
The value is a starting point: 0.012 of a bar is about 22 ms at 128 BPM.

**Vary:** Move the late note to another beat every eight bars. Shift in the other direction (`.early`) for a pushing feel. Change the last note of every second bar to the fifth (degree 4), still off the kick steps.

**Check:** `jam {}`: still `periode_takte: 1`. Listen to whether the drag feels intended; if it sounds like a mistake, cut the
shift in half.

## B15: Long notes under fast drums

**When:** Drum and bass, other fast bass music, or any track where the drums are busy and the bass should be deep.

**Play:**

```strudel
// key: F:minor
n("0@6 3@2 0@4 -2@4").scale("F1:minor").clip(1)
```

**Why it works:** When the drums are fast, a slow bass is the counterweight. Long notes (a quarter, a half or a whole bar)
keep the low end stable and make the drum figure feel quicker. Movement comes from the filter or from the pitch envelope, not
from adding notes.

**Vary:** Move one note per bar instead of the whole line. Add a quiet octave on top. Turn the cutoff slowly over eight bars
(`regler` on a Baukasten graph with a Cutoff knob, or `cutoff` on RB-338).

**Check:** Notes of at least a quarter; the first kick of each bar has weight. Listen to whether the bass moves slowly enough
that the drums still read as the fast part.

**Pitfall:** Many short notes in a fast tempo. They turn into noise.

## B16: One grid for kick and bass, a different step each

**When:** the kick and the bass are both written, and you want the bass to move through the chords without ever touching a
kick step, or you are not sure which steps the bass may use in this genre.

**Play:** the kick keeps the grid (four on the floor), the bass keeps to the offbeat eighths, and the line moves by changing the
note, not the step. Eight bars, one root for two bars, as one live session played it at 134 BPM (kick `s("bd*4")`):

```strudel
// key: G:minor
// bars: 8
n("<[~ 0]*4 [~ 0]*4 [~ 3]*4 [~ 3]*4 [~ 5]*4 [~ 5]*4 [~ 6]*4 [~ 0]*4>").scale("G1:minor").clip(0.75)
```

The same session at 122 BPM kept the offbeat steps fixed and moved only the root, over sixteen bars with a second pattern added
to the degree:

```strudel
// key: G:minor
// bars: 16
n("~ 0 ~ 0 ~ 0 ~ 0 ~ 0 ~ 0 ~ 0 ~ 0").add(n("<0 3 5 6 0 3 5 4 0 3 5 6 5 4 3 6>")).scale("G1:minor").gain("0.85 0.7 0.9 0.72")
```

The session wrote the degree list as a plain string in `add`. The pattern evaluator of the studio that I ran does not carry that
form: it plays the one fixed note, and the sign is `periode_takte` 1 (the `hinweise` of a write now lists "Can't do arithmetic on
control pattern"; `proj_muster` has it in `muster[].hinweise`). So the list is wrapped in `n(...)` here. Read `hinweise` and
check `periode_takte` after every write with an `add`.

Other genres took another rule for the same aim: in drum and bass the kick sat on steps 1 and 12 and the bass had long
notes (B15) with its low band split in the mixer (B8); in dub the bass never began on the step one. Played, not measured.

**Why it works:** the kick owns the beat, so the bass answers between the beats and the two never start together (B2). With
the steps fixed, the ear follows the root as the only moving thing, and the line reads as a melody under a steady floor.

**Vary:** the gain pattern of four values (`"0.85 0.7 0.9 0.72"`) puts a small accent on every fourth note; a fifth (degree 4)
on one offbeat per bar (B2).

**Check:** read the bass steps against the kick steps in the text (the kick on 1, 5, 9, 13, the bass on 3, 7, 11, 15); the `jam {}`
answer shows the period you wrote (`periode_takte` 8 or 16).

**Pitfall:** moving the steps and the notes together. When both change every bar the ear has nothing steady to hold on to.

## B17: The octave double: 16 to 21 ms late, a little off centre

**When:** the bass is right but narrow or dull, and K16 says the real bass stays mono.

**Play:** the same notes one octave higher on a richer instrument, delayed about 16 to 21 ms (the book says 30 to 40 ticks of its DAW; this studio has no ticks, so set milliseconds), the double and the bass panned slightly in opposite directions:

```strudel
// key: F:minor
// bars: 1
note("f1 ~ f1 ~ ab1 ~ g1 ~").clip(0.8)
```

```strudel
// key: F:minor
// bars: 1
note("f2 ~ f2 ~ ab2 ~ g2 ~").clip(0.8).late(0.01)
```

`.late(0.01)` is 0.01 cycle, and a Strudel cycle is one bar (generator code), so 20 ms when a bar is 2 s (120 BPM): ms / (240000 / BPM) for other tempi.
On a project track a note's `beat` can be fractional: 0.04 beat at 120 BPM moved the onset by 19.6 ms (measured). A per-track offset without touching notes: the insert `fx-zeitausgleich`
(k1 Coarse and k4 Time, each +-10.1 ms around a fixed 10.25 ms). High-pass the double above about 150 Hz, pan only that track about
+-15 percent (`pan` lane); the true bass stays at the centre (X8).

**Why it works:** the short delay and the opposite pan give character and width without a chorus. Chorus on a bass smooths the edge but widens the low end; a medium drive adds bite.

**Vary:** the double only on the offbeats.

**Check:** `spektrum` and a mono sum with `mischung`: no dip around 60 to 120 Hz.

**Pitfall:** delaying the real bass; only the double gets the offset (`.late`, fractional note beats or `fx-zeitausgleich`).

Source: Pejrolo/Metcalfe 2017, doubling the bass.

## B18: Four starting patches by waveform, and mono for legato

**When:** the bass line is right but the sound is not, or you build a bass patch from nothing and want a start that is known to sit
with a kick. The choice is two questions: smooth or edgy, deep or light.

**Play:** one low line, then the patch of the quadrant you want (`graphen` for a mono bass graph with a Cutoff knob; K4 for the
knob):

```strudel
// key: F:minor
n("0 ~ ~ 0 ~ 0 ~ 3").scale("F1:minor").clip(0.8).cutoff(800)
```

| Quadrant | Waveform | Filter | Sounds like |
|---|---|---|---|
| smooth, deep | sine | low-pass 12 dB at about 1000 Hz | round, deep, almost no edge |
| smooth, light | sine plus triangle | low-pass about 2000 Hz, high-pass 12 dB at about 80 Hz | a little more definition, less weight |
| edgy, deep | saw | low-pass about 800 Hz | sharp and punchy, goes well with an electronic kick |
| edgy, light | square, or saw plus square | low-pass about 1000 Hz | hollower and less deep than the saw alone |

Short attack on all four, one voice (mono).

**Why it works:** the waveform sets the edge (sine and triangle smooth and deep, saw and square edgy and punchy); the envelope and
the filter move it inside its quadrant. Mono makes overlapping notes legato: a note played while the last one is still held does
not restart the attack, so the line is smoother and has no double stops. The bass must lock with the kick, so pair opposites: a
deep kick with a lighter, edgier bass, a deep bass with an edgier kick.

**Vary:** velocities all equal or limited to two or three values give the machine feel of a TB-303 line. A short pitch bend into or
out of a long note (S18) covers the short release most bass patches have; use it sparingly. A bass with a tight, punchy kick can
reach lower and fill the space under it; with a deep, low kick it takes the low-mid and adds the punch.

**Check:** `spektrum` with kick and bass soloed together: the two peaks sit apart. The bass is centred and mono (`korrelation` close
to 1).

**Pitfall:** reverb on the bass: it takes away the punch and the definition that this kind of bass is for (B4 puts reverb on the
kick instead).

Source: Pejrolo/Metcalfe 2017, subtractive bass patches, sequencing and mixing the analog bass.

## B19: Walking moved off the kick

**When:** a jazz colour in the bass over a hard kick. A walking line in quarters lands on every kick; this one walks on the
offbeat eighths (B5 is the funky pentatonic bass).

**Play:** four notes a bar on steps 3, 7, 11 and 15, two sixteenths each: root, third, fifth, then an approach note a semitone
from the next root:

```strudel
// key: D:dorian
// bars: 2
// out-of-key: 2
// bar 1 under Dm9, f#2 leads to g; bar 2 under G13, c#2 leads back to d
note("<[~@2 d2@2 ~@2 f2@2 ~@2 a2@2 ~@2 f#2@2] [~@2 g2@2 ~@2 b1@2 ~@2 d2@2 ~@2 c#2@2]>").clip(0.9)
```

**Why it works:** each note fills the gap between two kicks and ends before the next one. Root first and a chromatic approach
last is what makes a line walk; moved to the offbeat it keeps that pull and leaves the kick alone.

**Vary:** end a bar on the seventh instead of the approach; take the octave for the root in bar 2; over a held chord change only
the last note from bar to bar.

**Check:** no onset on steps 1, 5, 9, 13; the last note of each bar is one semitone from the first note of the next.

**Pitfall:** an approach note that does not resolve: after a change of chords check where it leads.

Source: web lessons on walking bass (root on one, approach on the last beat); the offbeat version is our own derivation
(starting value, not sourced).

## B20: The ostinato family: one small figure, held for a block

**When:** the chords or the lead need room and the bass should be a figure the floor learns, not a line.

**Play:** root and fifth over two bars, the second bar with one octave added:

```strudel
// key: F:dorian
// bars: 2
note("<[~@2 f1@2 ~@6 c2@2 ~@4] [~@2 f1@2 ~@2 f2 ~@3 c2@2 ~@4]>").clip(0.9)
```

The 3-3-2 answer, one bar: the cell turned so that it starts after the kick (gaps of 3, 2 and 3 sixteenths, twice a bar):

```strudel
// key: F:dorian
// bars: 1
note("~@2 f1@2 ~ f1@2 ab1 ~@2 c2@2 ~ f1@2 f1").clip(0.9)
```

**Why it works:** a figure that repeats persistently, with the tonic as a pedal, gives the ear a floor under which chords can
move. Root/fifth is the calmest member of the family; the 3-3-2 one leans across the beat. The octave bounce is B6.

**Vary:** a pedal version: root, root, then fifth or approach note on the last two offbeats, and only those last two change over
four bars. Pick one member per 16-bar block; the next block swaps the figure and nothing else.

**Check:** no onset on steps 1, 5, 9, 13 and no note running across one.

**Pitfall:** a new figure every four bars: that is a line again and the floor stops learning it.

Source: Perricone 2000, the bass ostinato and the tonic pedal; the figures are our own (starting values, not sourced).

## B21: Machine bass figures: sixteenth pairs, a flat second, a sixth

**When:** the bass should sound like a machine with teeth: hard techno weight, a little colour, no walking. B3 is the even
roll; these have holes and accents.

**Play:** a pair on the last two sixteenths of every beat, a fifth and an octave as the only other tones, accents on steps 3
and 11:

```strudel
// key: F:minor
// bars: 1
note("[~ ~ f1 f1] [~ ~ f1 c2] [~ ~ f1 f1] [~ ~ f1 f2]").clip(0.9).velocity("0.7 0.7 1 0.7 0.7 0.7 0.7 0.7 0.7 0.7 1 0.7 0.7 0.7 0.7 0.7")
```

The flat second as a stab inside the line:

```strudel
// key: F:phrygian
// bars: 1
note("~ gb1 f1@2 ~@2 gb1 f1 ~@2 f1@2 ~ gb1 c2@2").clip(0.9)
```

The dorian sixth as a pop on steps 7 and 16:

```strudel
// key: F:dorian
// bars: 1
note("~@2 f1@2 ~ f1 d2 ~@3 c2@2 ~@2 f1 d2").clip(0.9)
```

**Why it works:** every note starts after a kick and ends by the next one (a note on the n-th sixteenth after a kick is at most
4 minus n long, B11), so the line can be busy and the kick stays whole. One foreign or bright tone carries the mode.

**Vary:** one figure per 16-bar block; for two bars, keep bar 1 and change only the last note of bar 2.

**Check:** no onset on steps 1, 5, 9, 13; count the notes a bar: eight is already dense, so thin the percussion, not the kick.

**Pitfall:** accents on every note. Two accents a bar are enough to make it speak.

Source: Aisher, "Low-End Theory", Attack Magazine tutorial on common bassline styles (the offbeat bass between the kicks); the
figures and accents are our own (starting values, not sourced).
