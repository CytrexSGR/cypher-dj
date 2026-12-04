# Genres: what each style needs

One card per genre. A card gives the facts that decide the build (tempo, key habit, which part carries the tonal centre), then
two or three small patterns that play together, and how the genre builds and breaks. Tempo is the project's, so the range is
only a guide to the feel. Where a card says "kit" the pattern goes to a drum track; every drum block here is a `stack` of one
layer per drum, so each layer keeps its own velocities. The drum blocks and the signature part run eight bars, with a small
marker in bar 4 and a fill or phrase-end change in bar 8, so a scene that holds them already moves; **Keep it moving** says what
to add by hand between scenes. Details of each technique live in the other files; the last line of each card says which.

## G1: Detroit techno

**When:** the request is "Detroit", "soulful techno", "classic techno" or a machine-funk feel with strings and a human groove.

- Tempo: usually 125 to 135 BPM.
- Key: minor, often with a dorian lift; chords are 7ths and 9ths, kept simple.
- Tonal centre: the bassline and chord stab together; the kick only keeps time.
- Elements: kick, clap, open hat offbeat, busy 16th hats, rolling bass, a pad or string stab, one lead.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 [~ cp [~ cp] cp]>").velocity("0.9 0.8"),
  s("<~!3 [~ ~ ~ [~ cp]] ~!4>").velocity(0.3),
  s("[~ oh]*4").velocity(0.6),
  s("hh*16").velocity("<[0.6 0.35 0.9 0.35]*4!7 [0.6 0.35 0.9 0.35 0.6 0.35 0.9 0.35 0.5 0.55 0.65 0.7 0.8 0.85 0.9 1]>")
)
```

```strudel
// key: D:minor
// bars: 8
n("<[0 ~ 0 ~ ~ 0 ~ 3]*2!7 [0 ~ 0 ~ ~ 0 ~ 3 0 ~ 0 ~ ~ 0 3 5]>").scale("D1:minor")
```

```strudel
// key: D:minor
// bars: 8
note("<[[d3,f3,a3,c4] ~ ~ [d3,f3,a3,c4] ~ ~ [c3,e3,g3] ~]!3 [[d3,f3,a3,c4] ~ ~ [d3,f3,a3,c4] ~ ~ [c3,e3,g3,bb3] ~] [[d3,f3,a3,c4] ~ ~ [d3,f3,a3,c4] ~ ~ [c3,e3,g3] ~]!3 [[d3,f3,a3,c4] ~ ~ [d3,f3,a3,c4] ~ ~ [c3,e3,g3] [c3,e3,g3]]>")
```

**Why it works:** the hats are the machine and the chord stab is the person. The accent figure on the hats moves the ear
forward while the stab answers a beat late, so the bar leans. The bass keeps the notes few, which leaves the chords room.
Bar 4 adds a ghost clap and a seventh on the last chord; bar 8 shuffles the clap, climbs the hats and doubles the last stab.

**Vary:** build by adding the stab last and opening a filter on it; break by removing kick and bass and leaving the stab and
hats for four bars; return with the bass first. Swing: a small amount on the hats via `noten_quantisieren` on a clip.

**Keep it moving:**

- Every 4 to 8 bars: the written bar 4 and bar 8 changes; push one more hat accent a step louder for the last bar before a change.
- Every 16 to 32 bars: take the stab out with `jam {spur, stumm: true}` for four bars, then bring it back one voicing higher; add the bass note `5` at the end of the second 8 bars.
- Long ride: raise the stab's filter or the hat level in small steps with `geraet_param_setzen` during the take, so the second section starts where the first one ended. See `motion.md`.

**Check:** `mischung` with `ziel` `techno`: `baender` low and mid should be even, `urteil` without a warning. Listen for a
groove that nods, not one that marches.

**Pitfall:** stacking pad, strings and lead at once. One chord part carries the track.

More: `rhythm.md` for hat accents and swing, `harmony.md` for 7th chords and stabs, `bass.md` for the bass line.

## G2: Minimal techno

**When:** "minimal", "clicky", "sparse", "less is more", or a track that should run for a long time on very few parts.

- Tempo: usually 124 to 130 BPM.
- Key: one or two notes; the key matters little, a minor pentatonic is enough.
- Tonal centre: the kick and a very short bass figure.
- Elements: kick, offbeat hat, a few small percussion hits, one blip or click figure, almost no reverb.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("<bd*4!7 [bd bd bd ~]>"),
  s("[~ hh]*4").velocity("0.5 0.8"),
  s("<rim(5,16,2)!7 rim(7,16,2)>").velocity(0.7),
  s("<cp(3,16,5)!3 ~ cp(3,16,5)!4>").velocity(0.4)
)
```

```strudel
// key: A:minor pentatonic
// bars: 8
n("<0 0 3 0 0 0 3 4>(5,16,2)").scale("A2:minor pentatonic").clip("<0.4!7 0.8>")
```

**Why it works:** each element sits on steps the others leave free, so a small number of hits fills the bar without
crowding it. Short notes and dry sounds make every hit clear, and the change of one note every few bars is enough to keep
attention. The clap is missing in bar 4; bar 8 drops the last kick, packs the rim and lets the last note ring.

**Vary:** build by adding one percussion layer per eight bars; break by taking out the kick for two bars and letting the
percussion carry. Change one Euclid rotation (the third number) instead of adding a part.

**Keep it moving:**

- Every 4 to 8 bars: the written marker and fill; once per 8 bars move one Euclid rotation by one step in the live pattern.
- Every 16 to 32 bars: add or remove one small percussion layer with `jam {spur, stumm}`, never two at once.
- Long ride: ride the decay of the hat or a send of the clap with `geraet_param_setzen` over 32 bars, tiny steps, so the same hits slowly change colour. See `motion.md`.

**Check:** `jam {}` shows `periode_takte: 8` for the figure. `spektrum`: nothing below the kick and bass is filled; listen
for space between the hits.

**Pitfall:** adding a pad to "fill" the gap. The gap is the style.

More: `rhythm.md` for interlocking percussion, `sequences.md` for the figure, `mix.md` for dry, clear levels.

## G3: Dub techno

**When:** "dub", "deep", "spacey", "chords with echo", "warm and slow".

- Tempo: usually 118 to 126 BPM.
- Key: minor with a 7th in the chord; one chord can carry a whole section.
- Tonal centre: the chord. The bass comes last, so the order is chord, drums, bass.
- Elements: soft kick, quiet offbeat hat, one short chord hit sent to an echo and a hall, a slow sub, a little noise.

**Play:**

```strudel
// key: A:minor
// bars: 8
note("<[a3,c4,e4,g4]!7 [c4,e4,g4,a4]>").struct("~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~").clip("<0.25!3 0.5 0.25!4>")
```

```strudel
// kit
// bars: 8
stack(
  s("<bd*4!7 [bd bd bd ~]>").velocity(0.8),
  s("<[~ hh]*4!3 [~ hh ~ hh ~ hh ~ oh] [~ hh]*4!4>").velocity(0.4),
  s("~ ~ ~ ~ ~ ~ ~ ~ ~ ~ rim ~ ~ ~ ~ ~").velocity(0.5)
)
```

```strudel
// key: A:minor
// bars: 8
n("<0 0 0 -1 0 0 0 -3>").scale("A1:minor").clip(1)
```

**Why it works:** the chord is short on purpose; the echo makes the tail, so the track breathes in the gaps the dry hit
leaves. The sub moves slowly, so the chord and the echo do the talking. Bar 4 lets the chord ring longer and ends the hats on an
open one; bar 8 turns the chord over one inversion and drops the last kick.

**Vary:** build by sending more of the chord to the echo and by raising the hat; break by muting the kick and leaving the
chord echo alone; return with the kick. Change the chord every eight bars at most.

**Keep it moving:**

- Every 4 to 8 bars: the written inversion, the longer chord in bar 4 and the kick gap in bar 8; send one chord hit a little higher to the echo for one bar.
- Every 16 to 32 bars: move the chord to a new voicing or a neighbour chord, or mute the kick with `jam {spur, stumm: true}` for four bars and let the echo fill them.
- Long ride: ride the echo send or the filter of the chord track with `geraet_param_setzen` over 32 bars, up into a section and back down in its last bars. See `motion.md`.

**Check:** the chord needs a send to the echo return, otherwise `room` and `delay` in text are ignored (the answer says so).
`mischung` with `ziel` `dub`: low energy in `baender`, `korrelation` stays positive.

**Pitfall:** reverb on the sub. It turns the low end to mud; keep the sub dry.

More: `harmony.md` for chord choice, `mix.md` for sends and low end, `bass.md` for a slow sub.

## G4: Acid

**When:** "acid", "303", "squelch", "a line that bends and talks".

- Tempo: usually 125 to 140 BPM, faster for harder variants.
- Key: minor, often with the flat second; few notes, with octave jumps.
- Tonal centre: the acid line itself, over a plain kick.
- Elements: kick, clap, hat, one 303 line with accents, a drum bus that stays simple.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 [~ cp [cp cp] [cp cp cp cp]]>"),
  s("<[~ oh]*4!3 [~ oh ~ oh ~ oh ~ ~] [~ oh]*4!4>").velocity(0.6),
  s("<hh*8!7 hh*16>").velocity("0.5 0.7")
)
```

```strudel
// key: A:minor
// bars: 8
n("<[0 0 7 0 3 ~ 0 5 0 0 7 0 10 ~ 3 0]!3 [0 0 7 0 3 ~ 0 6 0 0 7 0 10 ~ 3 0] [0 0 7 0 3 ~ 0 5 0 0 7 0 10 ~ 3 0]!3 [0 0 7 0 3 ~ 0 5 0 0 7 0 12 ~ 1 0]>").scale("A1:minor").velocity("1 0.5 0.5 0.6 0.9 0.5 0.5 0.6 0.5 0.5 1 0.5 0.9 0.5 0.6 0.5").clip("<0.6!7 1>")
```

**Why it works:** the line is one note repeated with a few jumps up and a few notes from the scale, so the ear learns it fast
and waits for the change. The loud steps are the accents; the filter opening on them is where the squelch comes from. Bar 4
changes one note, bar 8 changes two and lets the notes touch (the closest thing to a slide), over a clap roll.

**Vary:** build by opening the cutoff over eight or sixteen bars; break by dropping the kick and leaving the line with a
more open cutoff; change one or two notes every four bars. The cutoff and resonance need an RB-338 track or a Baukasten graph with
such a knob; without one the fields are ignored. A real slide is not a pattern field: in a Strudel pattern `.clip(1)` makes
notes touch, which is the closest. It exists in the tracker of a production project: read a section with `tracker lesen`, put
`GLD xx` in an effect column on the row of the target note (it glides from the previous pitch by xx/16 semitone per tick; `SLU`
and `SLD` slide up and down in the same way), copy the row format from what `lesen` shows and write it back with `schreiben`.
The pitch bend of the slide reaches only a Baukasten graph track; on any other track (an RB-338 included) the bend is
dropped, but the note logic still runs: the target note of the `GLD` row does not start, and the note before it in the same
column is lengthened over it (only when that note still sounds at the target row). So on an RB-338 acid line a `GLD` row
silences its target note instead of sliding to it. The live container and workbench modules have no tracker
(`tracker_live`, `tracker_werkbank`).

**Keep it moving:**

- Every 4 to 8 bars: the written note changes and clap roll; keep the accents in the same places, they are the hook.
- Every 16 to 32 bars: switch to a second line (two notes moved, one octave jump added) for 8 bars and come back; drop the kick for two bars with `jam {spur, stumm: true}` and leave the line alone.
- Long ride: ride the cutoff of the line with `geraet_param_setzen` over 16 to 32 bars (open in a build, close in a break); a little resonance on top for the last 8 bars. See `motion.md`.

**Check:** `spektrum` while the cutoff moves: the energy should travel up and down. Listen for the accents; if every note
sounds the same, the velocities are flat.

**Pitfall:** a different line every bar. The repeat is what makes it hypnotic.

More: `sequences.md` for the repeating figure, `sound.md` for cutoff, resonance and distortion, `rhythm.md` for the frame.

## G5: Hard techno and hardgroove

**When:** "hard", "driving", "peak time", "rumble", or a pushing groove with swung 16ths.

- Tempo: hard techno usually 140 to 155 BPM; hardgroove lower, around 135 to 145 BPM.
- Key: minor, often the flat second; short riffs, very few notes.
- Tonal centre: the kick with its tail tuned to the key, plus a rumble bass.
- Elements: heavy kick, offbeat rumble, claps, ride or open hat, shuffled 16ths, a short stab riff.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 [~ cp [cp cp] [cp*2 cp*4]]>"),
  s("<[~ oh]*4!3 [~ oh ~ oh ~ oh ~ ~] [~ oh]*4!3 ~>").velocity(0.7),
  s("<rim(5,16,2)!3 rim(7,16,2) rim(5,16,2)!4>").velocity(0.6),
  s("hh*16").velocity("[0.5 0.3 0.9 0.4]*4")
)
```

```strudel
// key: F:minor
// bars: 8
n("<[~ 0]*4!7 [~ 0 ~ 0 ~ 0 ~ ~]>").scale("F1:minor").clip(0.55)
```

```strudel
// key: F:minor
// bars: 8
n("<[0 ~ ~ 1 ~ ~ 0 ~]*2!3 [0 ~ ~ 1 ~ ~ 0 ~ 0 ~ ~ 1 ~ ~ 1 ~] [0 ~ ~ 1 ~ ~ 0 ~]*2!3 [0 ~ ~ 1 ~ ~ 0 ~ 0 ~ ~ 1 ~ 0 1 0]>").scale("F2:minor").clip(0.3)
```

**Why it works:** the kick and the rumble alternate, so the low end pushes on every beat and every offbeat without two
sounds sharing a step. The riff sits on two notes a semitone apart, which gives tension without a melody. Bar 4 drops the last open hat and moves the rim; bar 8 thins the rumble and the open hat
and speeds the clap roll up, so the next downbeat lands hard.

**Vary:** build by adding the riff and then a second percussion layer; break by cutting the rumble first, then the kick,
then returning on a snare roll that doubles in speed. Hardgroove: more swing on the hats and ride instead of the open hat.

**Keep it moving:**

- Every 4 to 8 bars: the written rim shift, riff note and roll; add a crash or a rim on the first downbeat after a roll.
- Every 16 to 32 bars: cut the rumble for one bar or the kick for the last beat with `jam {spur, stumm: true}`, then return with the roll; swap the riff for a second version with one note moved.
- Long ride: ride the riff's filter or drive with `geraet_param_setzen` upward over a build and pull it down for the break, so each drop starts a little harder. See `motion.md`.

**Check:** `mischung` with `ziel` `techno`: `peak_db` below 0 with margin, and `lufs_s` steady between sections. Listen for
the rumble: it must start after the kick hit, not on top.

**Pitfall:** loud everywhere. Without a gap between the sections the drop has nothing to land on.

More: `bass.md` for kick and rumble, `rhythm.md` for swing and fills, `arrangement.md` for the build and the drop.

## G6: Hypnotic and raw techno

**When:** "hypnotic", "trance-like", "raw", "warehouse", "it should go round and round".

- Tempo: usually 130 to 138 BPM.
- Key: minor, one or two notes in a figure, a flat second for darkness.
- Tonal centre: the kick and one repeating figure.
- Elements: kick, hats with moving accents, one or two odd percussion hits, one figure, almost no melody.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("[~ oh]*4").velocity(0.5),
  s("hh*16").velocity("<[0.6 0.35 0.9 0.35]*4!7 [0.35 0.6 0.35 0.9]*4>"),
  s("<rim(3,8,2)!3 ~ rim(3,8,2)!3 rim(3,8,3)>").velocity(0.6)
)
```

```strudel
// key: F:minor
// bars: 8
n("<[0 ~ ~ 0 ~ 0 ~ ~]*2 [0 ~ ~ 0 ~ 0 ~ 1]*2 [0 ~ ~ 0 ~ 0 ~ ~]*2 [0 ~ ~ 0 ~ 0 ~ 1]*2 [0 ~ ~ 0 ~ 0 ~ ~]*2 [0 ~ ~ 0 ~ 0 ~ 1]*2 [0 ~ ~ 0 ~ 0 ~ ~]*2 [0 ~ ~ 0 ~ 0 1 ~]*2>").scale("F2:minor").clip("<0.5!7 0.7>")
```

**Why it works:** the figure is almost the same every bar; one note differs in the second bar, and that small step is enough
for the ear to feel movement. The percussion has three hits in eight steps against four on the kick, so the groove turns
slowly against the beat. Bar 4 takes the rim away for one bar; bar 8 turns the rim by a step, shifts the hat accents by one step and
moves the last note.

**Vary:** change one thing every eight bars: a velocity step, a note length, a rotation of the rim. Build by adding a second
percussion layer in another register; break by taking out the figure for four bars and keeping the hats.

**Keep it moving:**

- Every 4 to 8 bars: the written rim gap and bar 8 shift; change one thing only, a hit or an accent, never two.
- Every 16 to 32 bars: add or remove one note of the figure, start the hat accents on another step, or mute the figure for the last 2 bars with `jam {spur, stumm: true}` and bring it back.
- Long ride: move the sound, not the notes: a filter or decay ride with `geraet_param_setzen` over 32 bars, or a delay send growing in small steps. A draft of this card should come from a played take with such rides, not only from a scene order (`motion.md` M7). See `motion.md`.

**Check:** `jam {}`: `periode_takte: 8`, no `naht`. Listen for the moment you stop hearing the loop; if you hear it again,
the change was too large.

**Pitfall:** adding a lead to make it "more". The repetition is the lead.

More: `sequences.md` for the figure and its variations, `rhythm.md` for three against four, `arrangement.md` for slow change.

## G7: Industrial techno

**When:** "industrial", "dark", "metal", "machine", "factory", a heavy low drone with hard hits.

- Tempo: usually 130 to 150 BPM.
- Key: phrygian or minor; the flat second and the tritone for dread.
- Tonal centre: a low drone and the kick together.
- Elements: distorted kick, metallic percussion, toms, a drone, noise, a short harsh riff.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("rim(5,16,3)").velocity(0.8),
  s("<lt(3,8,2)!3 lt(2,8,2) lt(3,8,2)!3 ~>").velocity(0.7),
  s("<~!7 [~ ~ ~ ~ ~ ~ ~ ~ ht ht mt mt lt lt lt lt]>").velocity(0.9),
  s("[~ oh]*4").velocity(0.5)
)
```

```strudel
// key: E:phrygian
// bars: 8
n("<0 0 0 1 0 0 0 4>").scale("E1:phrygian").clip(1)
```

```strudel
// key: E:phrygian
// bars: 8
n("<[0 ~ 1 ~ 0 ~ ~ 0]*2!3 [0 ~ 1 ~ 0 ~ ~ 1]*2 [0 ~ 1 ~ 0 ~ ~ 0]*2!3 [0 ~ 1 ~ 0 ~ 3 1]*2>").scale("E2:phrygian").clip(0.3)
```

**Why it works:** the drone gives a fixed floor and the kick hits on top of it, while the metal hits are spread unevenly
(five in sixteen, three in eight) so they never line up. The flat second above the root sounds uneasy in any register. Bar 4 thins the toms by one hit and moves the riff's last note; bar 8
replaces the toms with a run down the kit and lifts the drone to the fifth.

**Vary:** build by adding noise and more distortion on the riff; break by leaving only the drone and one tom for four bars.
Distortion and filter on the kick are sound design: see `sound.md`.

**Keep it moving:**

- Every 4 to 8 bars: the written tom run and riff changes; send one hit of the metal layer to the echo for a bar.
- Every 16 to 32 bars: bring the noise or a second metal layer in and out with `jam {spur, stumm}`; move the drone up to the flat second for a whole phrase.
- Long ride: ride the drive or the filter of the riff with `geraet_param_setzen` over 32 bars, harsher towards the peak, and pull it back in the break while the drone stays. See `motion.md`.

**Check:** `spektrum` and `mischung`: the drone and the kick share the low end, so check that `korrelation` stays positive
and the sub is not louder than the kick. Listen for a floor you can feel, not a wash.

**Pitfall:** every layer distorted. Leave one dry part, otherwise nothing is hard against anything.

More: `sound.md` for distortion and noise, `bass.md` for drone and kick, `mix.md` for levels.

## G8: Melodic and progressive techno

**When:** "melodic", "emotional", "progressive", "chords and arpeggios", "long build".

- Tempo: usually 120 to 128 BPM.
- Key: minor, a chord loop of three or four chords; the bass follows their roots.
- Tonal centre: the chord progression. Build order: chords, bass on the roots, drums.
- Elements: a chord pad, a plucked arpeggio, a rolling bass, soft kick, offbeat open hat, a long filter build.

**Play:**

```strudel
// key: A:minor
// bars: 8
note("<[a3,c4,e4] [f3,a3,c4] [c4,e4,g4] [g3,b3,d4] [a3,c4,e4] [f3,a3,c4,e4] [c4,e4,g4] [g3,b3,d4,f4]>")
```

```strudel
// key: A:minor
// bars: 8
n("<[0 ~ 0 0 ~ 0 0 ~]!7 [0 ~ 0 0 ~ 0 0 2]>").add(n("<0 5 2 6>")).scale("A1:minor")
```

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("[~ oh]*4").velocity(0.5),
  s("<[~ cp ~ cp]!3 [~ cp ~ ~] [~ cp ~ cp]!3 [~ cp [~ cp] [cp cp]]>").velocity(0.6),
  s("hh*16").velocity("<[0.5 0.3 0.8 0.3]*4!7 [0.5 0.3 0.8 0.3 0.5 0.3 0.8 0.3 0.4 0.45 0.5 0.6 0.7 0.8 0.9 0.95]>")
)
```

**Why it works:** the chords change once a bar, so the ear follows a small story without a melody. The bass moves with the
roots, so the low end always agrees with the harmony. The drums stay plain so the progression has room. The second four chords add a seventh in bars 6 and 8; bar 4 drops the last
clap; bar 8 lifts the hats and adds one bass note that leads back to the start.

**Vary:** build over 16 or 32 bars by adding one part at a time: pad, bass, drums, arpeggio, then a filter that opens on the
pad; break by removing the drums and keeping the chords with the arpeggio; return with the drums on the first bar of a phrase.
Change the order of the chords or play the same four an octave higher for a lift.

**Keep it moving:**

- Every 4 to 8 bars: the written sevenths, clap gap and hat lift; add one arpeggio note or take one away at the phrase end.
- Every 16 to 32 bars: one part in or out per 8 bars with `jam {spur, stumm}` (pad, bass, drums, arpeggio); on the second pass play the chords an octave higher or swap two of them.
- Long ride: open the pad's filter with `geraet_param_setzen` over the whole build (16 or 32 bars) and grow a send to the hall; cut the send at the downbeat of the drop. See `motion.md`.

**Check:** `harmonie` tells whether the chords belong to the key; `jam {}` gives `periode_takte: 4`. Listen for a bass that
sits under the chord and does not fight it.

**Pitfall:** a new chord every beat. If the chord moves faster than the kick, the track loses its pulse.

More: `harmony.md` for progressions and arpeggios, `bass.md` for roots, `arrangement.md` for long builds and breaks.

## G9: Rave and trance-leaning techno

**When:** "rave", "euphoric", "trance", "big riff", "hands up", with a build and a drop that lifts.

- Tempo: usually 135 to 145 BPM.
- Key: minor with one major chord for the lift; arpeggios in broken chords.
- Tonal centre: the bass and the riff over a four-on-the-floor kick.
- Elements: kick, offbeat bass, 16th hats, an arpeggio or a stab riff, a snare roll in the build.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 ~>"),
  s("<~!3 [~ ~ ~ [~ sd]] ~!4>").velocity(0.4),
  s("<~!7 [sd*2 sd*2 sd*4 sd*8]>").velocity("0.5 0.6 0.8 1"),
  s("[~ oh]*4").velocity(0.7),
  s("hh*16").velocity("[0.6 0.4 0.9 0.4]*4")
)
```

```strudel
// key: A:minor
n("[~ 0]*4").scale("A1:minor").clip(0.6)
```

```strudel
// key: A:minor
// bars: 8
n("<[0 4 7 4]*4!3 [0 4 7 4 0 4 7 4 0 4 7 4 0 4 7 9] [0 4 7 4]*4!3 [0 4 7 4 0 4 7 4 0 4 7 11 0 4 7 11]>").scale("A2:minor").clip(0.5)
```

**Why it works:** the bass on the offbeats leaves the kick alone, and the arpeggio turns one chord into a motion that rises
and falls. The listener hears a melody in a pattern that is only four notes. Bar 4 adds a ghost snare and moves the last arpeggio note up;
bar 8 takes the clap away and rolls the snare, with the arpeggio climbing for its last beats.

**Vary:** build over eight bars with a snare roll that doubles its speed (`s("sd*<4 8 16 16>")` for four bars) and a filter
that opens; break by removing kick and bass and letting the arpeggio ring; the drop returns with the kick and a new lead
note. Change the arpeggio note order for the second half.

**Keep it moving:**

- Every 4 to 8 bars: the written ghost snare, snare roll and arpeggio lift; cut the hats for the last beat before a roll.
- Every 16 to 32 bars: the build and break: take kick and bass out with `jam {spur, stumm: true}` two bars before the drop, bring them back on the downbeat with a new lead note.
- Long ride: open the arpeggio's filter with `geraet_param_setzen` over the 16 to 32 bars of a build and grow a send to the hall; cut it at the drop. See `motion.md`.

**Check:** `proj_lautheit` or `mischung` with `ziel` `techno`: the drop section should be louder than the break by a clear
step. Listen: the drop has to feel like a release.

**Pitfall:** a drop without a break. If the energy does not fall first, the peak has nothing to rise from.

More: `arrangement.md` for builds and drops, `sequences.md` for arpeggios, `harmony.md` for the lift chord.

## G10: Deep house

**When:** "deep house", "warm", "late night", "chords that groove", or a chord part that sounds stumbling.

- Tempo: usually 118 to 124 BPM.
- Key: minor or major 7th chords; two chords in a two-bar loop.
- Tonal centre: the chord part. Build order: chords, bass on their roots, then drums.
- Elements: a short chord stab, a soft round bass, kick, clap or rim, offbeat open hat, quiet 16th hats, a little reverb.

**Play:**

```strudel
// key: D:minor
// bars: 8
note("<[d3,f3,a3,c4] [g3,bb3,d4,f4] [d3,f3,a3,c4] [bb3,d4,f4,g4] [d3,f3,a3,c4] [g3,bb3,d4,f4] [d3,f3,a3,c4] [a3,c4,e4,g4]>").struct("<[~ ~ x ~ ~ ~ ~ x ~ ~ x ~ ~ ~ ~ ~]!7 [~ ~ x ~ ~ ~ ~ x ~ ~ x ~ ~ x ~ ~]>").clip("<0.3!3 0.45 0.3!4>")
```

```strudel
// key: D:minor
// bars: 8
n("<[0 ~ ~ 0 ~ 0 ~ ~]*2!3 [0 ~ ~ 0 ~ 0 ~ ~ 0 ~ ~ 0 ~ 0 ~ 2] [0 ~ ~ 0 ~ 0 ~ ~]*2!3 [0 ~ ~ 0 ~ 0 ~ ~ 0 ~ ~ 0 ~ 0 2 ~]>").add(n("<0 3>")).scale("D1:minor")
```

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("~ cp ~ cp").velocity(0.7),
  s("<[~ oh]*4!3 [~ oh ~ oh ~ oh ~ [oh oh]] [~ oh]*4!4>").velocity(0.5),
  s("<~!7 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ rim ~ rim rim]>").velocity(0.4),
  s("hh*16").velocity("<[0.4 0.25 0.6 0.25]*4!7 [0.4 0.25 0.6 0.25 0.4 0.25 0.6 0.25 0.45 0.3 0.6 0.4 0.7 0.5 0.8 0.6]>")
)
```

**Why it works:** the stab sits where the kick is not: the offbeat eighth (steps 3 and 11) and a push on step 8 that leans
into the third beat. Each hit is short, so a gap follows it, and the bar becomes push and release. A stab held long on the
beat lands on top of the kick, hides it, fills the gaps the offbeat hat needs, and leaves the chord sounding late against
a groove that moves on. That is the stumble. The eight bars add the talk: bar 4 turns the second chord over and lets it ring a little longer, bar 8 adds a
hit and ends on the chord that leads back; the bass gets one extra note in bars 4 and 8; the open hat doubles in bar 4 and a
small rim run closes bar 8.

**Vary:** build by adding the stab first, then the bass, then the open hat; break by removing the kick and keeping the stab
with reverb; change the stab rhythm after eight bars, moving one hit by one step. Swing: a little on the hats via
`noten_quantisieren` on a clip.

**Keep it moving:**

- Every 4 to 8 bars: the written voicing, extra bass note, open hat and rim run; make the open hat a little louder in the last bar before a change.
- Every 16 to 32 bars: a layer in or out with `jam {spur, stumm}` (shaker or conga after 16 bars, an organ or pad swell, the stab dropped for 4 bars while the bass carries); a second chord pair for the next 16 bars.
- Long ride: ride the stab's filter or its send to the reverb in small steps with `geraet_param_setzen` over the whole section. A draft should come from a played take with these rides, not only from a scene order (`motion.md` M7). See `motion.md`.

**Check:** `jam {}` shows `periode_takte: 8`. `mischung` with `ziel` `deep_house`: the sub should be below the kick in
level and `korrelation` positive. Listen: tap the beat; the stab should land between your taps, never with them.

**Pitfall:** a stab with `.clip(1)` or a long envelope on beat 1 or 3. If it sounds stumbling, shorten the notes before
anything else, then move the hit off the kick.

More: `harmony.md` for stabs and 7th chords, `rhythm.md` for swing and syncopation, `bass.md` for the bass on the roots.

## G11: House

**When:** "house", "funky", "classic", "groovy", with a bass line that sings and a simple riff.

- Tempo: usually 120 to 126 BPM.
- Key: minor or dorian; the bass walks inside the minor pentatonic with the sixth and seventh as passing tones.
- Tonal centre: the bassline and a chord riff together.
- Elements: kick, clap, open hat, shaker or 16th hat, a funky bass, a piano or stab riff, a simple lead.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!3 [~ cp [~ cp] cp] [~ cp ~ cp]!3 [~ cp ~ [cp cp cp cp]]>"),
  s("<[~ oh]*4!7 [~ oh ~ oh ~ oh ~ ~]>").velocity(0.6),
  s("hh*16").velocity("[0.5 0.3 0.8 0.3]*4")
)
```

```strudel
// key: A:dorian
// bars: 8
n("<[0 ~ 0 2 ~ 3 ~ 5 0 ~ 0 2 ~ 4 ~ 6]!3 [0 ~ 0 2 ~ 3 ~ 5 0 ~ 0 2 ~ 4 ~ 5] [0 ~ 0 2 ~ 3 ~ 5 0 ~ 0 2 ~ 4 ~ 6]!3 [0 ~ 0 2 ~ 3 ~ 5 0 ~ 0 2 ~ 4 5 6]>").scale("A1:dorian").clip(0.6)
```

```strudel
// key: A:dorian
// bars: 8
note("<[a3,c4,e4] [d3,f#3,a3,c4] [a3,c4,e4] [f#3,a3,c4,d4] [a3,c4,e4] [d3,f#3,a3,c4] [a3,c4,e4] [e3,g3,b3,d4]>").struct("x ~ ~ x ~ ~ x ~").clip(0.4)
```

**Why it works:** the bass line uses the five notes of the pentatonic and only a note or two outside, which keeps it cheerful
and in key. The riff hits a few steps and rests the rest, so the bass and the kick have the space. Bar 4 ghosts a clap, ends the bass
a note lower and turns the second chord over; bar 8 runs the bass up the scale, rolls the last clap and ends on the chord that leads back.

**Vary:** build with the bass, then the riff, then a lead; break by removing the bass and the kick and keeping the riff and
the hat; return with the bass. A progression that fits two keys and does not land on the tonic keeps the loop open.

**Keep it moving:**

- Every 4 to 8 bars: the written bass run, clap roll and chord turn; let the bass skip one note in bar 6 for a bar.
- Every 16 to 32 bars: bring the lead or a shaker in with `jam {spur, stumm}` at a phrase start, take the riff away for the last 4 bars of a section and let the bass sing alone.
- Long ride: ride the riff's filter or the open hat's level with `geraet_param_setzen` in small steps over 32 bars; keep the bass line itself untouched. See `motion.md`.

**Check:** `mischung` with `ziel` `house`; `harmonie` for the key of the bass against the riff. Listen: can you hum the bass
line? If yes, it works.

**Pitfall:** a busy lead. In classic house the lead is simple, a few notes.

More: `bass.md` for walking and funky bass, `harmony.md` for progressions, `rhythm.md` for swing.

## G12: Filter house (French house)

**When:** "filter house", "French house", "disco loop", "sweep", "pumping", a loop that opens and closes.

- Tempo: usually 118 to 126 BPM.
- Key: minor or major with a disco chord loop; the loop is the whole track.
- Tonal centre: the loop itself, a four-to-eight-bar chord part with a bass.
- Elements: a chord or sample loop, an octave bass, kick, clap, hat, a filter sweep, a strong pump.

**Play:**

```strudel
// key: A:minor
// bars: 8
note("<[a3,c4,e4,g4] [f3,a3,c4,e4] [a3,c4,e4,g4] [f3,a3,c4,e4] [a3,c4,e4,g4] [f3,a3,c4,e4] [a3,c4,e4,g4] [g3,b3,d4,f4]>").struct("<[x ~ x x ~ x ~ x]!3 [x ~ x x ~ x ~ ~] [x ~ x x ~ x ~ x]!3 [x ~ x x ~ x x x]>").clip(0.5)
```

```strudel
// key: A:minor
// bars: 8
n("<[0 7 0 7 0 7 0 7]!7 [0 7 0 7 0 7 6 7]>").scale("A1:minor").clip(0.5)
```

```strudel
// kit
// bars: 8
stack(
  s("<bd*4!7 [bd bd bd ~]>"),
  s("<[~ cp ~ cp]!7 [~ cp [cp cp] [cp cp cp cp]]>"),
  s("<[~ oh]*4!3 [~ oh ~ oh ~ oh ~ ~] [~ oh]*4!4>").velocity(0.6),
  s("<hh*8!7 hh*16>").velocity("0.5 0.8")
)
```

**Why it works:** the loop repeats exactly, so all the movement comes from the filter: a sweep up is a build, a sweep down is
a break. The octave bass gives the disco feel and the pump makes the loop breathe with the kick. The loop stays exact for seven bars; bar 4
drops one hit of the chord and one open hat, and bar 8 (the phrase edge) ends on the chord that leads back, with a bass step, a
clap roll and a kick gap.

**Vary:** build by opening the cutoff over eight or sixteen bars; break by closing it again; change the loop only on the
phrase edge. The cutoff needs an RB-338 track or a Baukasten graph with a knob, otherwise it is ignored. A sidechain on the
loop: see `mix.md`.

**Keep it moving:**

- Every 4 to 8 bars: only the written bar 4 and bar 8 changes; the loop itself stays exact.
- Every 16 to 32 bars: the filter is the motion: open it over 16 bars, close it over the next 8; add or remove the hats and the clap with `jam {spur, stumm}` at the phrase edge.
- Long ride: ride the cutoff of the loop track with `geraet_param_setzen` in small steps (a staircase, one step per bar) across the sections, and move the send of the loop to the delay for the last 4 bars of a section. See `motion.md`.

**Check:** `spektrum` while the sweep runs: energy should travel up as the filter opens. `mischung` with `ziel` `house`.
Listen: the pump should be audible but not make the loop vanish.

**Pitfall:** sweeping all the time. A filter that always moves is a filter nobody hears.

More: `mix.md` for the sidechain pump, `sound.md` for the filter, `arrangement.md` for sweeps as sections.

## G13: Dub reggae and roots reggae

**When:** "reggae", "dub", "dancehall", "roots", "rockers", "one drop", or an artist named instead of a genre. Read a name
as a request for the missing element, not for a new style: a horn section over a very deep sub, or an organ bubble. Say
which element you add. Dub over a techno kick at 120 BPM is G3, not this card.

- Tempo: 60 to 90 BPM, most often 70 to 80. This is a real tempo, not a half-time reading of 140: at 74 BPM one bar is
  3.24 s, and the one drop needs exactly that space.
- Key: minor, one chord or a two-chord vamp (i and iv); the harmony hardly moves.
- Tonal centre: the bass. It carries the tune and the chords accompany it, the opposite of techno. Write it like a melody,
  not like a foundation.
- Elements: one-drop drums, a deep round bass, the skank on the offbeats, an organ bubble, a horn line, and the dub itself:
  drops, echo, space.
- Build order: bass, drums, skank, bubble, then horns and melody.
- Instruments that fit: bass `synth-mono`, skank `synth-poly`, bubble `keys-organ`. Look up horns with `graphen`.

**Play:**

```strudel
// kit
// bars: 4
// the one drop: kick and snare land together on beat 3, beat 1 stays empty
stack(
  s("<[~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~ ~ ~]!3 [~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ bd ~ ~]>").velocity(0.95),
  s("<[~ ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~]!3 [~ ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ sd ~ ~]>").velocity(0.8),
  s("[~ hh]*4").late(0.03).velocity(0.45),
  s("<~!3 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ oh ~]>").velocity(0.5)
)
```

```strudel
// key: G:minor
// bars: 4
// the bass starts on step 2, never on the one: that is the laziness
n(cat(
  "~ 0@5 ~ 2@2 0@7",
  "~ 0@3 2@2 0@4 3@6",
  "~ 3@5 ~ 4@2 3@7",
  "~ 3@3 5@2 4@2 2@2 0@6"
)).scale("G1:minor").clip(1)
```

```strudel
// key: G:minor
// bars: 4
// the skank: short chords on the offbeats
note(cat(
  "~ ~ [g3,bb3,d4] ~ ~ ~ [g3,bb3,d4] ~ ~ ~ [g3,bb3,d4] ~ ~ ~ [g3,bb3,d4] ~",
  "~ ~ [g3,bb3,d4] ~ ~ ~ [g3,bb3,d4] ~ ~ ~ [g3,bb3,d4] ~ ~ ~ [g3,bb3,d4] ~",
  "~ ~ [c4,eb4,g4] ~ ~ ~ [c4,eb4,g4] ~ ~ ~ [c4,eb4,g4] ~ ~ ~ [c4,eb4,g4] ~",
  "~ ~ [c4,eb4,g4] ~ ~ ~ [c4,eb4,g4] ~ ~ ~ [c4,eb4,g4] ~ ~ ~ ~ ~"
)).clip(0.18).gain(0.8)
```

```strudel
// key: G:minor
// bars: 4
// the organ bubble: sixteenth offbeats (steps 2, 4, 6 ... 16) an octave above the skank, two notes alternating with a third on
// every second one; same chords as the skank (Gm, Gm, Cm, Cm)
note(cat(
  "~ [g4,bb4] ~ [g4,bb4,d5] ~ [g4,bb4] ~ [g4,bb4,d5] ~ [g4,bb4] ~ [g4,bb4,d5] ~ [g4,bb4] ~ [g4,bb4,d5]",
  "~ [g4,bb4] ~ [g4,bb4,d5] ~ [g4,bb4] ~ [g4,bb4,d5] ~ [g4,bb4] ~ [g4,bb4,d5] ~ [g4,bb4] ~ [g4,bb4,d5]",
  "~ [c5,eb5] ~ [c5,eb5,g5] ~ [c5,eb5] ~ [c5,eb5,g5] ~ [c5,eb5] ~ [c5,eb5,g5] ~ [c5,eb5] ~ [c5,eb5,g5]",
  "~ [c5,eb5] ~ [c5,eb5,g5] ~ [c5,eb5] ~ [c5,eb5,g5] ~ [c5,eb5] ~ [c5,eb5,g5] ~ [c5,eb5] ~ [c5,eb5,g5]"
)).late(0.012).clip(0.4).gain(0.75)
```

**Why it works:** four things separate this from every techno card in this file.

1. **The one drop.** Kick and snare hit together on beat 3 (step 9) and the downbeat is empty. In techno the kick on the one is
   the railing the rest leans on. Here there is no railing, the bar starts in mid-air, and that empty first beat makes the
   groove nod instead of march. Two samples on one step also make a one-drop kit sound fat without a big kick.
2. **The bass leads and starts off the beat.** Every bar of the bass above begins on step 2, and the long notes sit on the
   offbeat. That one step of delay is the relaxed feel. It belongs in the writing, not in a `late()` call, which would move
   the whole line including its relationship to the skank. A bass that starts on the one turns reggae into rock.
3. **Skank and bubble own the offbeats** while the kick owns beat 3. The skank sits on the eighth offbeats (steps 3, 7, 11,
   15) and is short; the bubble fills the sixteenth offbeats (steps 2, 4, 6 ... 16) an octave higher and is constant. They never
   share a step, and both follow the same chord change (Gm for two bars, Cm for two). Two layers interlocking is the sound, one
   alone reads as a mistake.
4. **Dub is what you leave out.** The drop at the end of bar 4 is written into the pattern, and the echo fills what it leaves
   behind.

**Vary:** steppers is the other direction: kick on every beat with the snare under it, which turns the same material into
something a house floor accepts. Rockers moves the one-drop snare early. Instrumental: drop the melody and let horns and
organ talk. Build by adding the bubble first and the horns second; break by dropping kick and snare and leaving bass and
bubble alone, then return on the one drop.

**Keep it moving:** dub is not many instruments with reverb, it is an engineer taking things away. Six parts running
continuously for ten minutes is the opposite of dub.

- Every 4 to 8 bars: the written bar 4 drop; move one bass note a step; let the horns play a counter-figure once.
- Every 16 to 32 bars: take the horns out for eight bars and let the skank carry; move the vamp to the iv for a phrase; a dub
  drop where kick and snare go and only bass and bubble stay.
- The second version is the point: take everything except bass and drums out for 4 to 8 bars and let the echo carry it, then
  bring the parts back one at a time, each on its own bar. A dub piece is heard twice, once full and once poor. Throw a horn
  or a chord into the delay and drop everything else for two bars.
- Long ride: ride the echo send or the skank's send, never the bass. Here the bass is the melody, and a bass whose level moves
  destroys the tune.

**Check:** `mischung` with `ziel` `dub`, but do not chase the curves (see `djk-live`; they are rough). Here the bass sits at or
above the drums, the opposite of the techno cards (one balance that worked read bass -1 and drums -11 dB on the faders). The
`mitte` band reads high because skank and bubble live there: normal here, suspicious in techno. `oszilloskop` must show kick
and snare peaking on the same step; a step apart means you wrote a two-drop. Listen for whether you can hum the bass line
alone: that is the whole check.

**Pitfall:** writing it as techno at half speed, or building the drums first and the bass last. Tempo down alone leaves the
kick on the one and the whole thing reads as slow techno. Change the frame first (the one drop), then the tempo; and write the
bass away from the drums so the one drop falls into its holes.

**The way out into techno** is short, because both are 4/4 minor with a heavy low end. Keep the organ, the skank and the
horns, they are the bridge, and change the frame underneath: tempo up in steps, kick to four on the floor, the bass from long
notes to offbeat eighths. Old-genre voices over a new beat make a crossing sound like a development instead of a new track.
Landing on industrial techno works the same way; a distorted riff over four-on-the-floor is the whole difference (A20).

More: `bass.md` for a melodic bass, `rhythm.md` R17 for a percussion layer that does not go monotonous, `harmony.md` for the
two-chord vamp, `mix.md` for the echo sends and the low end.

## G14: Drum and bass (techstep)

**When:** "drum and bass", "dnb", "techstep", "174", "reese", or a set that should speed up and darken.

- Tempo: 174 BPM in the scenes this card comes from (played in a live session, not measured).
- Key: minor, G minor there. The bass moves between three or four notes of the scale and never leaves the key.
- Tonal centre: the bass, a reese (a thick, slowly moving bass sound) written in long notes. The stab and the pad only
  colour it.
- Elements: a kick and snare frame, ghost snares, a hat layer with a velocity ladder, a ride, a tom fill, a snare roll, the
  long bass, a sparse chord stab.
- Build order: the key sits in the bass, so the reese comes first or together with the drums. In the one played set the drums
  and the reese came in together after silence, and the stab followed in a later scene (played in a live session, not measured).
- Instruments that fit: look up a reese or a thick mono bass with `graphen`; the stab can be any short chord sound.

**Play:**

```strudel
// kit
// bars: 8
// the frame: kick on steps 1 and 13 (and 16 in bars 2 and 4), the snare on step 9, ghost snares on steps 7 and 15
stack(
  s("<[bd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ bd ~ ~ ~] [bd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ bd ~ ~ bd] [bd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ bd ~ ~ ~] [bd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ bd ~ ~ bd]>").velocity(0.95),
  s("~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~").velocity(0.28),
  s("hh*16").velocity("<[0.3 0.14 0.4 0.16]*4 [0.28 0.13 0.38 0.15]*4 [0.32 0.15 0.44 0.17]*4 [0.4 0.2 0.55 0.2]*4>"),
  s("<[~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ht ~ ~ lt] ~ [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ht ~ ~ lt] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ht ~ ~ ht]>").velocity(0.4),
  s("<~!6 [sd*4 sd*8] [sd*16]>").velocity(0.6),
  s("[~ ~ rd ~]*4").velocity(0.32)
)
```

```strudel
// key: G:minor
// bars: 8
// the reese: long notes, the first one six steps long
n("<[0@6 3@2 0@4 -2@4] [0@6 3@2 0@4 3@4] [0@6 3@2 4@4 3@4] [-2@4 0@6 3@2 0@4] [0@6 3@2 0@4 -2@4] [0@6 3@2 0@4 3@4] [4@2 3@2 0@6 -2@6] [-2@4 0@4 -1@4 0@4]>").scale("G1:minor").clip(1)
```

```strudel
// key: G:minor
// bars: 8
// out-of-key: 2
// the stab: a short chord, mostly on steps 1 and 11, one pickup note in bar 3 and a flattened fifth in bar 8
note(cat(
  "[g3,bb3,d4] ~ ~ ~ ~ ~ ~ ~ ~ ~ [g3,bb3,d4] ~ ~ ~ ~ ~",
  "[g3,bb3,d4] ~ ~ ~ ~ ~ ~ ~ ~ ~ [g3,bb3,d4] ~ ~ ~ ~ ~",
  "[g3,bb3,d4] ~ ~ ~ ~ ~ ~ ~ ~ ~ [g3,bb3,d4] ~ ~ ~ ~ d4",
  "[g3,bb3,d4] ~ ~ ~ ~ ~ ~ ~ ~ ~ [g3,bb3,d4] ~ ~ ~ ~ ~",
  "[g3,bb3,d4] ~ ~ ~ ~ ~ ~ ~ ~ ~ [g3,bb3,d4] ~ ~ ~ ~ ~",
  "[g3,bb3,d4] ~ ~ ~ ~ ~ [g3,bb3,d4] ~ ~ ~ ~ ~ ~ ~ ~ ~",
  "[g3,bb3,d4] ~ ~ ~ ~ ~ ~ ~ ~ ~ [g3,bb3,d4] ~ ~ ~ ~ ~",
  "[g3,bb3,db4] ~ ~ ~ ~ ~ ~ ~ ~ ~ [g3,bb3,db4] ~ ~ ~ ~ ~"
)).clip(0.4).gain(0.9)
```

All three blocks are played patterns from live scenes, not measured. The scene writes the repeated bars of the ghost snare, the
tom fill and the ride out in full; the short forms above give the same events.

**Why it works:** the kick sits on step 1 and step 13 and the snare on step 9, so the bar reads in half time at 174 BPM: the
weight is on beat 3, not on 2 and 4. The ghost snares on steps 7 and 15 (level 0.28) fill the gaps without taking the
snare's place. The hats run a ladder of four levels per beat with the loud step third, and the last bar of four is the highest
(0.4 and 0.55 against 0.3 and 0.4). The ride on the offbeat eighths (steps 3, 7, 11, 15) sits low (0.32). The toms mark bars 1, 3 and 4 of four,
and the snare roll fills bars 7 and 8 (`[sd*4 sd*8]` then `[sd*16]`): the eight-bar phrase announces its end. The bass holds
each note for 2 to 6 steps and changes pitch a few times per bar; it does not play sixteenths against the hats.

**Open: the snare on 3 against 2 and 4.** The patterns above put the snare on beat 3 (step 9). Whether this genre wants it
there or on beats 2 and 4 (steps 5 and 13) is not settled by anything here: the scenes were played with beat 3 and the session
went well, which is no test of either. Offer the other as a variant (move the snare to steps 5 and 13, keep the kick on 1
and 13 or move it to 1 and 11) and let the human's ear decide; say which one you played.

**Vary:** a second reese one octave up (`scale("G2:minor")`, same figure, `.gain(0.85)`), with its low band cut so the two do
not fight for the sub (in the scenes: bass track low band +5 dB, mid layer low band -15 dB, mid layer fader at -14 and later
-20). Build by adding the ride and the mid reese last; break by dropping the kick and the snare roll and leaving the bass and
the stab. The way from or to techno is A20; the key stays and the tempo moves last when going toward drum and bass.

**Keep it moving:**

- Every 4 to 8 bars: the written fill (toms in bars 1, 3 and 4, the extra kick in bars 2 and 4) and the roll in bars 7 and 8; change one stab bar.
- Every 16 to 32 bars: take the stab out for eight bars and let the reese carry; replace the mid reese with the ride alone.
- Long ride: the filter of the mid reese over 16 bars, up into a section and back down. See `motion.md`.

**Check:** `jam {}` shows `periode_takte: 8`. Read the kick and snare steps in the text (1, 13 and 9 as written, or your
variant). Listen for whether the bass is a tune you can hum without the drums, and whether the mid reese adds body without
clouding the sub.

**Pitfall:** a busy bass over this frame. The played scenes kept the bass long and the hats busy; a bass in sixteenths was not
tried, so do not expect the frame to carry it.

More: `bass.md` B15 for long notes under fast drums, `rhythm.md` R3 for the hat ladder and R10 and R11 for broken kicks and fills, `arrangement.md` A7 and A20.
