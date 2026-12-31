# Genres: what each style needs

One card per genre. A card gives the facts that decide the build (tempo, key habit, which part carries the tonal centre), then
two or three small patterns that play together, and how the genre builds and breaks. Tempo is the project's, so the range is
only a guide to the feel. Where a card says "kit" the pattern goes to a drum track; every drum block here is a `stack` of one
layer per drum, so each layer keeps its own velocities. The drum blocks and the signature part run eight bars, with a small
marker in bar 4 and a fill or phrase-end change in bar 8, so a scene that holds them already moves; **Keep it moving** says what
to add by hand between scenes. Details of each technique live in the other files; the last line of each card says which.

**What the studio has:** graphs, presets, kits, mix target and gaps per genre are in `studio-stock.md` (generated; each card
names its section). With your own presets, installed kits and listening verdicts: `presets_suchen {genre: ["<genre>"], by_role: true}`.

**The hard side is in `genres-hard.md`:** G5 hard techno and hardgroove, G25 schranz, G26 rave and hoover, G27 hypnotic
rolling techno, G28 acid with one figure.

Studio stock (generated): no card yet for "dubstep", "electro", "downtempo", "breaks", "hardstyle", "garage", "IDM": take the groove from the nearest card and the sounds from their sections of `studio-stock.md`.

## G1: Detroit techno

**When:** the request is "Detroit", "soulful techno", "classic techno" or a machine-funk feel with strings and a human groove.

- Tempo: two windows, 120 to 127 BPM (first wave) and 135 to 140 (the harder second wave).
- Key: mostly minor, chords simple. The 7ths below are our own choice.
- Tonal centre: in the melodic line the chord; in the tracky line kick and bass as one. The kick is part of the tone.
- Elements: a 909 kick tuned down and saturated, snare or clap on 2 and 4, a rim against the kick, two closed hats (one sharp,
  one soft), open hat on every offbeat; a stab or lead only in the melodic line.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 [~ cp [~ cp] cp]>").velocity(0.7),
  s("[~ rim]*4").velocity(0.3),
  s("<hh*8!3 [hh hh hh hh hh hh [hh hh] hh] hh*8!4>").velocity(0.35),
  s("[~ hh]*4").velocity(0.25),
  s("[~ oh]*4").velocity(0.3)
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

**Why it works:** the drum machine barely changes its levels; the movement comes from how the lines interlock, and the stab
answers a beat late, so the bar leans. Give the two closed hats different decays. Bar 4 doubles one hat, bar 8 shuffles the
clap and doubles the last stab.

**Vary:** build by adding the stab last and opening a filter on it; break by removing kick and bass and leaving the stab and
hats for four bars; return with the bass first. Swing: 55 to 60 percent on the hats in the
first-wave style (`noten_quantisieren`).

**Keep it moving:**

- Every 4 to 8 bars: the written bar 4 and bar 8 changes; mute one hat for two bars before a change.
- Every 16 to 32 bars: take the stab out with `jam {spur, stumm: true}` for four bars, then bring it back one voicing higher; add the bass note `5` at the end of the second 8 bars.
- Long ride: raise the stab's filter or the hat level in small steps with `geraet_param_setzen` during the take, so the second section starts where the first one ended. See `motion.md`.

**Check:** `mischung` with `ziel` `techno`: `baender` low and mid should be even, `urteil` without a warning. Listen for a
groove that nods, not one that marches.

**Pitfall:** stacking pad, strings and lead at once. A clean, thin factory kick and polished drums also miss it: detune the
kick, drive it, keep the sound rough.

Source: drum tutorials (Attack Magazine), artist interviews and tempo listings, checked 2026-12-29. The bass figure, the step
positions beyond backbeat and offbeat, and the levels are own judgement.

More: `rhythm.md` for hat accents and swing, `harmony.md` for 7th chords and stabs, `bass.md` for the bass line.

Studio stock (generated): section "techno" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G2: Minimal techno

**When:** "minimal", "clicky", "sparse", "less is more", or a track that should run for a long time on very few parts.

- Tempo: 125 to 130 BPM in the Berlin kind; the Detroit origin runs faster, 134 to 142.
- Key: one riff, one chord, no progression; the pentatonic below is our own choice.
- Tonal centre: the kick and a very short bass figure.
- Elements: a kick with a hard click and subby body but no long tail, a tight offbeat hat over quiet ghost hats on the eighths,
  clap or snare on 2 and 4, a ghost hit just before the next bar, a rim, one blip figure, only a little room.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("[~ hh]*4").velocity("0.5 0.8"),
  s("hh*8").velocity(0.2),
  s("[~ cp]*2").velocity(0.45),
  s("~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ sd ~").velocity(0.25),
  s("<rim(5,16,2)!3 rim(5,16,3) rim(5,16,2)!3 rim(7,16,2)>").velocity(0.5)
)
```

```strudel
// key: A:minor pentatonic
// bars: 8
n("<0 0 3 0 0 0 3 4>(5,16,2)").scale("A2:minor pentatonic").clip("<0.4!7 0.8>")
```

**Why it works:** each part has its own job and the two hats differ, so a few short, dry hits fill the bar. The changing note
and the moving rim are enough to keep attention. Swing the sixteenths, 55 to 70 percent; the kick stays straight.

**Vary:** build by adding one percussion layer per eight bars; break by taking out the bass or one percussion
layer for two to four bars; the kick stays. Change one Euclid rotation (the third number) instead of adding a part.

**Keep it moving:**

- Every 4 to 8 bars: the written rim change; once per 8 bars move one Euclid rotation by one step in the live pattern.
- Every 16 to 32 bars: add or remove one small percussion layer with `jam {spur, stumm}`, never two at once.
- Long ride: ride the decay of the hat or a send of the clap with `geraet_param_setzen` over 32 bars, tiny steps, so the same hits slowly change colour. See `motion.md`.

**Check:** `jam {}` shows `periode_takte: 8` for the figure. `spektrum`: nothing below the kick and bass is filled; listen
for space between the hits.

**Pitfall:** adding a pad to "fill" the gap, or a breakdown: the gap is the style.

More: `rhythm.md` for interlocking percussion, `sequences.md` for the figure, `mix.md` for dry, clear levels.

**Book check:** the snappy feel comes from cutting every instrument short. Write the gap into the note length (`clip` below the
step) before you reach for a noise gate.

Source: Attack Magazine (Berlin minimal drums), Snoman 2025 (short sounds), artist interviews and tempo listings. Step
positions and levels are own judgement.

Studio stock (generated): section "minimal" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G3: Dub techno

**When:** "dub", "deep", "spacey", "chords with echo", "warm and slow".

- Tempo: usually 118 to 126 BPM; early Berlin records 128 to 133, calm ones 109 to 119.
- Key: minor; one chord for the whole track, a plain triad or with a 7th.
- Tonal centre: the chord (Basic Channel) or a deep bass loop (Rhythm & Sound). Chord and effects first, the kick as a metronome,
  then the bass.
- Elements: soft kick, offbeat hat, a short chord hit into echo and hall, dry sub, constant noise.
- Weight: a mono dry sub ducked by the kick, a soft saturated kick without a long tail, small compression on single tracks.
- The echo is the second instrument: a dotted eighth, its loop filtered (tutorial values: high-pass about 200 to 280 Hz, low-pass about 5 kHz) with a
  slight wobble. Ride the send over 16 to 32 bars, throw one hit at full send, or mute the chord and let the feedback carry.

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

**Why it works:** the chord is short on purpose, so the echo makes the tail and the track breathes in the gaps. Bar 4 lets the
chord ring longer and opens the last hat; bar 8 inverts the chord and drops the last kick. For the floor, add a clap on 2 and 4.

**Vary:** build by sending more chord to the echo and raising the hat; break by muting the kick and leaving the echo. A chord
change is the exception: after 32 to 64 bars, if at all.

**Keep it moving:**

- Every 4 to 8 bars: the written bar 4 and bar 8.
- Every 16 to 32 bars: move the filter on the return, or `jam {spur, stumm: true}` on the kick for four bars.
- Long ride: the send or filter of the chord with `geraet_param_setzen` over 32 bars (`motion.md`).

**Check:** without a send to the echo return, `room` and `delay` in text are ignored (the answer says so). `mischung` `ziel` `dub`: low energy in `baender`, `korrelation` stays positive.

**Pitfall:** techno with a filter on it: a long chord under a big reverb instead of a short hit into a filtered echo, a delay
nobody plays, everything running with nothing taken away. Keep the sub out of echo and hall.

Source: research of 2026-12-29 (Attack Magazine dub tutorials, Moritz von Oswald at the Red Bull Music Academy 2008, The Wire
2003, store tempi). Documented: what stands above. Own judgement: patterns, bar counts. Listen: Basic Channel, "Quadrant Dub I".

More: `harmony.md` for chord choice, `mix.md` for sends and low end, `bass.md` for a slow sub.

**Book check, form:** in most of this music there is no sectional contrast. The bass line or drum pattern of the first bars is
likely to be there to the end, and new material is added to what plays instead of replacing it, so the shape comes from changing
density. Plan the track as a density curve (`arrangement.md` A16) and read the "break by muting the kick" above as one dip in it,
not as a new section. Source: DeSantis 2015, dub techno form.

Studio stock (generated): section "techno" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G4: Acid

**When:** "acid", "303", "squelch", "a line that bends and talks".

- Tempo: acid house 120 to 130 BPM, acid trance 125 to 135, London acid techno 140 to 155, today's hard acid 140 to 146.
- Key: minor as a rule; few notes, mostly root and octave with a few other steps of the scale.
- Tonal centre: the acid line, over a plain kick. It is the bass; no second bass under it.
- Elements: dry 909 or 808 kick, clap on 2 and 4, offbeat open hat, ride, one 303 line with accents (or two or three answering).
- Weight: a 303 is one thin oscillator. Put the line in front and overdrive it; hard acid drives the whole bus and layers lines.
  The kick stays hard: distortion does not repair a weak one. A low cut on the line near 85 Hz (a starting value) keeps the kick free, no duck needed.
- Filter: resonance high, cutoff low, opened slowly. An accent raises level and cutoff and shortens the filter decay, and accents
  in a row climb. A slide is set on the first of two notes, is lost over a rest, and between equal pitches only ties.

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

**Why it works:** one note repeated with a few jumps, so the ear learns it fast and waits for the change. The loud steps are
the accents; the filter opening on them is the squelch. Bar 4 changes one note; bar 8 changes two and lets the notes touch, over a
clap roll.

**Vary:** open the cutoff over eight or sixteen bars; break by dropping the kick and opening the line; change one or two notes
every 8 to 16 bars at most. Cutoff and resonance need an RB-338 track or a Baukasten graph with that knob. A real slide is not a
pattern field: `.clip(1)` makes notes touch, the closest. In a production project's tracker (`tracker lesen`, then `schreiben`, in
the row format `lesen` shows) `GLD xx` on the target note's row glides from the previous pitch by xx/16 semitone per tick (`SLU`,
`SLD` likewise). The bend reaches only a Baukasten graph track; elsewhere, an RB-338 included, it is dropped and the target note
of a `GLD` row is silent while the note before it is lengthened over it (if still sounding there). Live container and workbench
modules have no tracker (`tracker_live`, `tracker_werkbank`).

**Keep it moving:**

- Every 4 to 8 bars: only the written changes; the accents stay put, they are the hook.
- Every 16 to 32 bars: a second line (two notes moved) for 8 bars and back; drop the kick for two bars with `jam {spur, stumm: true}`.
- Long ride: cutoff over 16 to 32 bars with `geraet_param_setzen`, a little resonance on top for the last 8 (`motion.md`).

**Check:** `spektrum` while the cutoff moves: the energy travels up and down. If every note sounds the same, none is written as
an accent (on an RB-338 a velocity of 1, on a groove machine the accent lane).

**Pitfall:** a different line every bar; the repeat makes it hypnotic. Soft acid: a quiet, clean line under the drums, weak
resonance, a filter left open, a slide or accent on nearly every note, a long-tailed kick, pads over it.

Source: research of 2026-12-29 (TB-303 owner's manual, Kernmayer 2020, Roland 2025, Mixmag 2014, store tempi). Documented: tempo,
accent and slide, filter rides, overdrive and layering. Own judgement: patterns, bar counts, low cut. Listen: Phuture, "Acid Tracks".

More: `sequences.md` for the repeating figure, `sound.md` for cutoff, resonance and distortion, `rhythm.md` for the frame.
Acid with one figure that never changes is G28 in `genres-hard.md`.

Studio stock (generated): section "acid" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G6: Hypnotic and raw techno

**When:** "hypnotic", "trance-like", "raw", "warehouse", "it should go round and round".

- Tempo: hypnotic 120 to 134 BPM, mostly 125 to 131. Raw has no tempo of its own.
- Key: one to three notes, mostly minor. A flat second is not a documented trait of this style.
- Tonal centre: the kick and one repeating figure.
- Elements: kick with a rumble or one short sub, one figure, hats with moving accents, one percussion wheel, a texture or drone;
  mostly no snare and no lead. **Raw** is the sound side of the same music: grit, bit reduction, distorted layers, FM.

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
n("<[0 ~ ~ 0 ~ 0 ~ ~]*2 [0 ~ ~ 0 ~ 0 ~ 1]*2 [0 ~ ~ 0 ~ 0 ~ ~]*2 [0 ~ ~ 0 ~ 0 ~ 1]*2 [0 ~ ~ 0 ~ 0 ~ ~]*2 [0 ~ ~ 0 ~ 0 ~ 1]*2 [0 ~ ~ 0 ~ 0 ~ ~]*2 [0 ~ ~ 0 ~ 0 1 ~]*2>").scale("F3:minor").clip("<0.5!7 0.7>")
```

```strudel
// key: F:minor
// bars: 1
// the sub (our own pattern): one note, never on a kick. Leave it out when the kick has a rumble
note("[~ ~ f1 ~]*4").clip(0.8)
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

**Pitfall:** adding a lead to make it "more"; a build and drop; a thin, untuned kick with a bassline beside it. The weight is
kick and low end as one system (tune the kick to the sub, then duck), and the movement is in filter and decay.

More: `sequences.md` for the figure and its variations, `rhythm.md` for three against four, `arrangement.md` for slow change.
The rolling kind with one unchanged figure is G27 in `genres-hard.md`.

**Book check:**

- Pitched sounds are few, riff-like, set up in a bar or two and then repeated; a one-note change in the bass reads as a phrase
  boundary. Source: Butler 2006.
- A half-bar figure of two bass notes against the one-bar drum loop, or two low sines that warble against each other (mono,
  X8), are enough. Source: Snoman 2025.
- Modulate the hat filters over odd bar counts, so the changes miss the four-bar downbeat (`motion.md` M37). Source: Snoman 2025.

Source: artist interviews (RBMA, RA, DJ Mag, MusicRadar), Attack Magazine and tempo listings, checked 2026-12-29. Step
patterns are own judgement.

Studio stock (generated): section "techno" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G7: Industrial techno

**When:** "industrial", "dark", "metal", "machine", "factory", a heavy low drone with hard hits.

- Tempo: 116 to 128 BPM in the industrial techno of the 2010s; today's industrial hard techno runs around 140 and above.
- Key: open. Bass runs, acid, minor pads and voices occur; no fixed scale is documented. Phrygian below is our own choice.
- Tonal centre: a low drone and the kick together (own judgement).
- Elements: distorted kick, metallic percussion, toms, a drone, noise, a short harsh riff, often a processed voice.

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

**Pitfall:** every layer distorted: leave one dry part and give each sound its own band. The weight is one kick, saturated in
stages, plus at most a high-passed click; two distorted kicks, or speed instead of pressure, turn it soft. Loops of unequal
length make the machine feel.

Source: producer interviews (Perc, Phase Fatale, Ancient Methods), Attack Magazine and measured tempi, checked 2026-12-29.
Step patterns, the drone and the dry part are own judgement.

More: `sound.md` for distortion and noise, `bass.md` for drone and kick, `mix.md` for levels.

Studio stock (generated): section "techno" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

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

Studio stock (generated): section "progressive" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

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
Rave signals and the hoover without a trance lift are G26 in `genres-hard.md`.

Studio stock (generated): section "trance" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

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

Studio stock (generated): section "deep house" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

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

**Book check (Snoman 2025, house):**

- The drive of house comes from a small timing push: the kick stays dead on every beat and the clap or snare sits a few ticks off the
  grid (R6, the microtiming paragraph). Percussion except the kick swings at 60 to 70 percent on the 1/16 grid.
- The bass is the groove together with the kick. Funky, French and disco house borrow the disco bass: the walking line or the minor
  pentatonic with the sixth and seventh as leading tones (B5). Deeper and tech styles strip it back: longer notes, and a line that
  resolves over 16 bars instead of two, with pitches closer together the more serious the style.
- The bass and the lead trade complexity: where the bass is a funky groove, the instruments over it stay simple; a plain bass leaves
  room for a busier lead. This supports the pitfall above.
- Hats: a short delay (1/16 or 1/8) is common, and to keep it from clouding the rhythm the book ducks the echoes with a compressor
  on the delay bus keyed by the dry hats (2:1), so the echoes sound only in the gaps.
- Percussion beyond the kit (congas, toms, shakers) sits on syncopated grid positions or plays hemiola and polymeter (R30).
- Deep house is the darker side: deep bass lines under atmospheric jazzy chords. Tech house leans to techno: intricate beats and sub
  basses with house stabs.

Studio stock (generated): section "house" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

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

Studio stock (generated): section "house" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G13: Dub reggae and roots reggae

**When:** "reggae", "dub", "dancehall", "roots", "rockers", "one drop", or an artist named instead of a genre. Read a name
as a request for the missing element, not for a new style: a horn section over a very deep sub, or an organ bubble. Say
which element you add. Dub over a techno kick at 120 BPM is G3, not this card.

- Tempo: 60 to 90 BPM, most often 70 to 80. This is a real tempo, not a half-time reading of 140: at 74 BPM one bar is
  3.24 s, and the one drop needs exactly that space. Track databases often list roots steppers at twice this count.
- Key: minor, one chord or a two-chord vamp (i and iv); the harmony hardly moves.
- Tonal centre: the bass. It carries the tune and the chords accompany it, the opposite of techno. Write it like a melody,
  not like a foundation.
- Elements: one-drop drums, a deep round bass, the skank on the offbeats, an organ bubble, a horn line, and the dub itself:
  drops, echo, space.
- Build order (our own habit): bass, drums, skank, bubble, then horns and melody.
- Weight: the bass, mono and dry, held, high in the mix, accents off the main beats; hard compression on drums at the cut.
- Instruments that fit: bass `synth-mono`, skank `synth-poly`, bubble `keys-organ`. Look up horns with `graphen`. In one
  session `graphen {text: "horn"}` found nothing on that instance; `lead-poly` (a "brassy poly lead") is the closest graph
  and reads as a section on a free stream (`erz/5`, 6, 7, 9 or 10). A shaker (`percussion-shaker`) or a conga (`percussion-conga`) on a
  free stream is the drive the one drop lacks.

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
// the bass starts on step 2, not on the one: that is the laziness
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
   the whole line including its relationship to the skank. A bass that starts on the one turns reggae into rock (our rule of thumb, not a documented one).
3. **Skank and bubble own the offbeats** while the kick owns beat 3. The skank sits on the eighth offbeats (steps 3, 7, 11,
   15) and is short; the bubble fills the sixteenth offbeats (steps 2, 4, 6 ... 16) an octave higher and is constant. They never
   share a step, and both follow the same chord change (Gm for two bars, Cm for two). Two layers interlocking is the sound, one
   alone reads as a mistake.
4. **Dub is what you leave out.** The drop at the end of bar 4 is written into the pattern, and the echo fills what it leaves
   behind.

**The echo is played.** Open the send for one hit and close it; delay about 0.7 s or in triplets, the return filtered. Feed the
return into its own delay, mute the source and keep the feedback alive by hand. The bass stays out.

**Vary:** steppers: kick on every beat, snare or rim on beat 3 (some put it on 2 and 4); the faster British line (128 to 148 BPM)
is G23. Rockers moves the one-drop snare early (the name is also used for steppers). Instrumental: drop the melody and let horns
and organ talk. Build bubble first, horns second; break by leaving bass and bubble alone, then return on the one drop.

**If the human calls it boring,** move the frame before the sound: tempo to 78 to 82, kick on every beat with the snare on
beat 3, and a 16th shaker or conga on a free stream, all together. That reads as the same piece pushed (`djk-live`, "Boring").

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

**Pitfall:** techno at half speed: tempo down alone leaves the kick on the one. Change the frame first, then the tempo, and write
the bass into the holes of the drums. Soft dub has everything in reverb, every part running, an unfiltered echo on the bass.

**The way out into techno** is short: keep organ, skank and horns as the bridge, take the tempo up in steps, kick to four on
the floor, the bass to offbeat eighths. A distorted riff over it leads to industrial techno (A20).

Source: research of 2026-12-29 (Sound On Sound 2007, Red Bull Music Academy 2018, Modern Drummer 2018). Documented: tempo, one
drop, bass in front, skank, bubble, mutes and echo by hand. Own judgement: patterns, build order, step 2, balance, the way into techno.
Listen: "King Tubby Meets Rockers Uptown".

More: `bass.md` for a melodic bass, `rhythm.md` R17 for a percussion layer that does not go monotonous, `harmony.md` for the
two-chord vamp, `mix.md` for the echo sends and the low end.

Studio stock (generated): section "reggae" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G14: Drum and bass (techstep)

**When:** "drum and bass", "dnb", "techstep", "174", "reese", or a set that should speed up and darken.

- Tempo: drum and bass runs 165 to 185 BPM, usually 172 to 175; 174 is the habit of DJs and of the live session behind this card.
- Key: minor, G minor there. The bass moves between three or four notes of the scale and never leaves the key.
- Tonal centre: the bass, a reese (a thick, slowly moving bass sound) written in long notes. The stab and the pad only
  colour it. Techstep is one dark branch of drum and bass, not the whole of it.
- Elements: the two-step (kick on 1 and on the "and" of 3, snare on 2 and 4), ghost snares, a hat layer with a velocity ladder, the
  long bass, a sparse chord stab; ride, tom fill and snare roll as our own colour.
- Weight: not a bigger kick. The low end has two owners: a clean mono sub (about 30 to 60 Hz) and the reese above it, high-passed
  around 100 Hz, detuned, distorted and moving. The kick is short, its body at 60 to 100 Hz, cut below 60 to 80 Hz. The snare is the
  loudest hit. Speed comes from the hats on top.
- Build order (from the one played set): drums and reese came in together after silence, the stab in a later scene.
- Instruments that fit: look up a reese or a thick mono bass with `graphen`; the stab can be any short chord sound.

**Play:**

```strudel
// kit
// bars: 8
// the two-step: kick on steps 1 and 11 (and 16 in every second bar), snare on steps 5 and 13, ghost snares on steps 8, 10 and 15
stack(
  s("<[bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~] [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ bd]>").velocity(0.9),
  s("~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~").velocity(0.95),
  s("~ ~ ~ ~ ~ ~ ~ sd ~ sd ~ ~ ~ ~ sd ~").velocity(0.28),
  s("hh*16").velocity("<[0.3 0.14 0.4 0.16]*4 [0.28 0.13 0.38 0.15]*4 [0.32 0.15 0.44 0.17]*4 [0.4 0.2 0.55 0.2]*4>"),
  s("<[~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ht ~ lt] ~ [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ht ~ lt] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ht ~ ht]>").velocity(0.4),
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

Bass and stab are played patterns from live scenes; kick, snare, ghost snares and toms were moved to the two-step afterwards and
have not been played in this form. Play the reese block twice: on a sine as the sub (dry, mono, unfiltered) and on the reese sound,
high-passed around 100 Hz.

**Why it works:** kick on 1 and 11, snare on 5 and 13: an even snare every 690 ms at 174 BPM, and the extra kick pushes into the
second one. The ghosts fill the gaps without taking the snare's place. The hats run four levels per beat, loudest third, and the
last bar of four is highest. The roll in bars 7 and 8 announces the end. The bass holds each note and leaves the sixteenths to the
hats.

**The snare is on 2 and 4.** A single snare on beat 3 (step 9) is half time, another frame (G22 in `genres-broken.md`); use it only
when that is what you mean, and say so.

**Vary:** a second reese one octave up (`scale("G2:minor")`, same figure, `.gain(0.85)`), with its low band cut so it does not
fight the sub (in the scenes: mid layer low band -15 dB, fader -14 to -20). Build by adding the ride and the mid reese last; break by
dropping the kick and the snare roll and leaving the bass and the stab (breaks of 8 to 32 bars, drops of 16 to 64, all on a 16-bar
grid so that a DJ can use it). The way from or to techno is A20; the key stays and the tempo moves last when going toward drum and
bass.

**Keep it moving:**

- Every 4 to 8 bars: the written fills and roll; change one stab bar.
- Every 16 to 32 bars: stab out for eight bars, or the mid reese swapped for the ride alone.
- Long ride: the filter of the mid reese over 16 bars (`motion.md`).

**Check:** `jam {}` shows `periode_takte: 8`. Read the kick and snare steps in the text (kick 1 and 11, snare 5 and 13). Listen for whether the bass is a tune you can hum without the drums, and whether the mid reese adds body without
clouding the sub.

**Pitfall:** an invented kick. Steps 1 and 11 carry the frame; a further kick on step 4, 7 or 14 sits right beside the snare or on nothing
the break plays, and it is heard as a kick off the beat although it is on the grid (said in two played sets). Read the break's own kicks
first. A busy bass over this frame. Techno with a drum and bass loop on top is the soft version: a fat kick that reaches the
sub's range, one bass doing both sub and mid, the snare on 3, hats without a ladder, reverb or width on the low end, a reese
detuned until it wobbles, fills and a stab melody that never let the loop roll.

Source: research of 2026-12-29: Snoman, Dance Music Manual (5th ed.), Simon Reynolds in The Wire (1997), Noisia's producer Q&A on
Dogs On Acid (2005), bass tutorials for the sub and reese split. Documented: two-step, long bass notes, sub and reese apart, kick
trimmed to leave room for the sub, tempo range. Own judgement: ghost snare steps, toms, ride, roll, stab, build order, break and
drop lengths. Listen: Ed Rush & Nico, "Technology".

More: `bass.md` B15 for long notes under fast drums, `rhythm.md` R3 for the hat ladder and R10 and R11 for broken kicks and fills, `arrangement.md` A7 and A20.

**Book check (Snoman 2025, drum and bass):**

- The main snare of the 2-step is on beats two and four (steps 5 and 13), with ghost snares around it and a further kick an eighth
  before the snare on beat four (step 11). At one point the same passage says "first and third", so the text is not fully consistent.
- Keys: any scale, with A minor, G minor, F major and G major common; 4/4 almost always. Kick compression about 6:1 to 9:1, the
  attack set to let the transient through.
- The drum loop's weight trades with its speed: a more complex drum rhythm makes the music feel faster, so keep the loop plain when
  the tempo is high and let it be busier when the tempo is lower. Busy hats or percussion on top of a plain kick and snare frame is
  the usual answer (the card does this).
- The book builds the loop from a sampled break whose low end is rolled off, so only the top of the snare and the upper percussion
  remain, and lays a synthesised or sampled kick and snare on it in the 2-step pattern. A snare from another genre, pitched up or
  down, gives the forced-pitch character; a low-cut or a notch in the mids cleans it.
- Bass: notes of a quarter, half or whole length at the drum tempo, sometimes across the bar line. The movement comes from a filter or
  pitch modulation, not from more notes (B15). A triangle wave is the book's starting point for the deep bass: amplitude attack at zero,
  decay raised until the motif has a rhythm, and a pitch envelope of a couple of cents with slow attack and medium decay for a slight
  bend. A sine sub with instant attack sits under it. Wavetable basses are also common: two wavetables mixed, with an envelope or LFO on
  the table position, the filter and the pitch (K23 for the instrument).

Studio stock (generated): section "drum and bass" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G15: Ambient and drone

**When:** "ambient", "drone", "pad piece", "meditative", "space", "no beat", "something to float on", a break that should stretch
into its own piece, or a request for atmosphere with no groove. Ambient over a steady techno kick is a break in G3 or G8, not
this card.

- Tempo: free, or 60 to 90 BPM as a feel; 66 to 72 is a good start. The tempo only decides how long a chord lasts: at 70 BPM one
  bar is 3.43 s, so a chord of four bars lasts about 14 s. Nothing here is danced to, so no step has to land on a pulse.
- Key: modal and slow. Dorian, aeolian or lydian on one root, three or four chords at most, no leading tone and no cadence back
  to the root. The card is in D dorian.
- Tonal centre: the drone. The root sits in the lowest voice and never leaves, so every chord above it is a colour of that root
  and the harmony can move without going anywhere. This is the opposite of deep house, where the chord part carries the key.
- Elements: a drone (root and fifth, held), a pad with slow chords (a chord per four bars), one sparse high line of long notes, and
  texture (wind, grains, a shimmer reverb tail). A kick is optional: at most one soft hit every fourth bar, or none.
- Build order: drone, then pad, then the high line, then texture, and the pulse last or never. The drone comes first because it
  holds the key; the pad needs it to sound like colour and not like a chord progression.
- Instruments and effects that fit (look up each before you load it): the drone and the pad from `graphen {text: "drone"}` and
  `graphen {text: "pad"}`; presets from `presets_suchen {genre: ["ambient"]}`, narrowed with `art` (`["pad"]`, `["fx"]`, `["bass"]`) or
  `charakter` (`["dark"]`, `["soft"]`, `["airy"]`); all three fields are arrays, a plain string is refused. In the factory register these exist: `Sub Drone Soft` (graph `bass-sub`), `Drone` and
  `Atmosphere` (graphs `pad-drone`, `pad-atmosphere`), `Slow Bloom` (graph `synth-sylphe`, a granular graph that reads a sample file: where the file is missing the kern refuses the graph with `pruefung`, so take another pad graph for the line there), `Noise Wind Dark` (graph `fx-noise`),
  and the reverbs `FDN / schwarz` (`fx-fdn`) and `Shimmer / octave bloom` (`fx-shimmer`). Roles: `Sub Drone Soft` is the dry drone, but its graph is mono (one voice), so treat it as one voice. Played with the chord
  `d2,a2` on a stream, both bands carried energy (the d2 band 9 dB under its level when d2 plays alone, the a2 band 3 dB over its
  level alone), so the chord is not clean. Give it the root alone, or put the root on it and the fifth on a second track. `Atmosphere` (`pad-atmosphere`) is a texture, not a pad for chords: its level
  pulses (measured on a stream, the median 27 dB under the maximum). `Drone` (`pad-drone`, eight
  voices) holds the two-note chord but has a long glide and hall built in, so it is not dry; use it where the pitfall below allows
  some space, never as the only drone under a dry pad. Their notes say they were measured by
  render and not heard yet. A kick, if you use one, comes from `kits`; the block below uses only the standard names.

**Play:**

```strudel
// key: D:dorian
// bars: 16
// the drone: root and fifth for eight bars, then root and fourth; each chord is held for eight bars (.slow(8)); needs a polyphonic graph, on the mono `Sub Drone Soft` write only the root ("d2") and put the fifth or fourth on a second track
note("<[d2,a2] [d2,g2]>").slow(8).clip(1).velocity(0.5)
```

```strudel
// key: D:dorian
// bars: 16
// the pad: one chord per four bars (Dm9, G6/9, Em7, Am7), written above the drone and without its root (a d4 only in the third chord)
note("<[f3,a3,c4,e4] [g3,b3,e4,a4] [e3,g3,b3,d4] [a3,c4,e4,g4]>").slow(4).clip(1).velocity(0.35)
```

```strudel
// key: D:dorian
// bars: 16
// the high line: long notes, one phrase every second bar, never on a downbeat; bar 4 is the marker (two notes where bar 2 has
// one), the second half lies higher, and bars 8 and 16 both end on a4
n("<~ [~@4 4@12] ~ [~@2 5@8 4@6] ~ [~@8 7@8] ~ [~@2 5@6 4@8] ~ [~@4 7@12] ~ [~@2 8@8 7@6] ~ [~@8 8@8] ~ [~@2 7@6 4@8]>").scale("D4:dorian").clip(1).velocity(0.45)
```

```strudel
// kit
// bars: 16
// optional pulse: a soft kick on bar 1 of every four, a quiet ride on beat 2 of every fourth bar, a kick pickup on beat 3 of bar 16
// (the ride sample is much quieter than the kick: at velocity 0.5 its peak sits about 8 dB under the kick at 0.45)
stack(
  s("<bd ~!3 bd ~!3 bd ~!3 bd ~!2 [~@8 bd@8]>").velocity(0.45),
  s("<~!3 [~@4 rd@12]>").velocity(0.5)
)
```

All four blocks run sixteen bars and close together, so a scene that holds them repeats once every 16 bars. The slow change is
written in: in bar 9 the drone turns its fifth into a fourth, the high line moves up, and the pad is on its third chord.

**Why it works:** five things make it ambient and not a loop with the drums taken out.

1. **One low note that does not move.** The drone stays on D for sixteen bars and the pad changes over it. Em7 over a D is a
   D chord coloured with its ninth, fourth and sixth, and Am7 over a D is a D with its fifth, seventh, ninth and fourth; none of
   them asks to resolve. That is why the harmony can change every four bars without feeling like a journey.
2. **A slow harmonic rhythm.** A chord per four bars gives the ear about 14 s at 70 BPM to settle into each. A chord per bar
   turns the same notes into a chord progression (H9).
3. **Common tones.** Dm9 to G6/9 keeps e and a, G6/9 to Em7 keeps e, g and b, Em7 to Am7 keeps e and g, and Am7 back to Dm9
   keeps a, c and e. Two or three notes stay, so the pad shifts like a shade of light instead of changing (H8).
4. **The line is mostly silence.** Its notes start on step 3 or later in a bar and run 1.5 to 3 beats, with a whole bar of rest
   between phrases. A note on a downbeat sets a pulse; this line sets none, and the space between notes is what the reverb fills.
5. **The pulse is a heartbeat, not a beat.** The kick falls once in four bars, soft, and the ride mark in bar 4 falls in the same
   bar as the high line's two notes. Take them out and the piece still holds; leave them in and the 16 bars have a pulse to count by.

**Vary:** lydian for a brighter floor (`F:lydian`, drone on f2 and c3, pad chords on F, G and Em7, all in F lydian); aeolian for a darker
one; drone on the root alone for the barest version; swap the pad for a choir or grain graph from `presets_suchen {genre:
["ambient"]}`. Slower still: two pad chords of eight bars each (`<[...] [...]>` with `.slow(8)`), which keeps the 16-bar period.
For a version with a pulse, see "The way out into a beat" below.

**Keep it moving:** ambient stands or falls on the slow change, so the moves are slow and few. Nothing here is a fill.

- Every 4 to 8 bars: move one note of the high line by one scale degree with `jam {spur, muster}`, or let the pad's filter or
  its send to the reverb rise a little over the next 8 bars with `regler` and `takte`. One thing per move.
- Every 16 to 32 bars: bring a texture layer in or out with `jam {spur, stumm}` (`Noise Wind Dark` for eight bars, a grain pad
  under the third chord); play the next chord loop (swap the third chord for Cmaj7 or Gsus2, still D dorian); turn the drone's
  fifth into a fourth, as the card does in bar 9.
- Take away before you add: a long rest in the high line (eight bars), or the pad out for one chord, is a change as big as a new
  layer (`motion.md` M15).
- Long ride: the reverb send of the pad and the high line, or the pad's filter, over the whole section in small steps with
  `geraet_param_setzen`; never ride the drone's level. Play it as a take so it becomes an automation lane (`motion.md` M4 and M7).

**Build and break:** there is no drop, so the shape is a slow lift and a long fall, in bars.

- Start: the drone alone for one round of 16 bars at a low fader. Write each 16-bar form on bar 1 of a round (`warte
  {bis_takt}`): a form of 16 bars lands on its first entry only there (see `djk-live`, studio gotchas).
- Lift: one layer per round, each written on the first bar of a round with its send already set: the pad at bar 17, the high line
  at bar 33, texture at bar 49, an optional kick at bar 65. At 70 BPM that is about four minutes; ambient is allowed to take it.
- Break: take the pad out for eight bars and leave the drone, the line and the reverb tail; or close the pad's filter over four
  bars. Bring the pad back at a bar where one of its chords starts (bar 1, 5, 9 or 13 of a round), not mid-chord.
- End: take the layers out in the reverse order, one per round, and finish on the drone alone; stop at the end of a round, not
  inside it.

**Check:** `jam {}` shows `periode_takte: 16` for each of the four tracks. `spektrum`: the drone puts its energy between about 70
and 120 Hz and the pad above 150 Hz. `pegel` median close to the maximum on the drone and the pad
(a held sound has no peaks; a median far below it means the notes are too short; the high line has rests, so its median sits far
below its maximum by design). `mischung` with `ziel` `deep_house` is the
nearest of the six curves (a dark tilt with a soft top), and only a direction: with no kick the two lowest anchors will read
low, which is correct here. Listen for two things: whether you can still tell the chord changes with your eyes closed, and
whether you hear any pulse. If you hear one you did not write, a note starts on a downbeat or a reverb tail is gated.

**Pitfall:** filling the silence. A second line, a hat, a busier pad or a third texture each takes away what the genre is made
of. Also: a reverb on the drone (the low end smears, X9; keep it dry and put the space on the pad and the line), a pad with a
hard attack (K7), a pad that plays the drone's root in its own octave (mud), and a chord change every bar (H9).

**The way out into a beat** works by keeping the colour and adding the frame, in stages: drone and pad stay, the soft kick moves
from once in four bars to once a bar, then to every beat; tempo comes last (`arrangement.md` A20). Landing in dub techno (G3) is
the shortest way, because it keeps a held chord, a drone-like bass and a long reverb.

**Status:** played at 70 BPM on a test instance and measured, not heard by a human. Drone, pad and line peak within 1 dB of each other,
the kick at velocity 0.45 about 10 dB under them; the drone puts its energy between 63 and 125 Hz, the pad sits above 160 Hz. `clip` sets
how long drone and pad ring (`clip` times their step). A pattern written mid-round starts at its next note onset, which for the
drone is up to eight bars later.

More: `harmony.md` H8 (common tones), H9 (few chords) and H11 (a pad under the track), `sound.md` K7 (pads) and K23 (the reverbs
and grain instruments), `motion.md` M4, M13 and M15 for rides and taking away, `mix.md` X9 for the reverb on sends,
`arrangement.md` A6 and A20.

Studio stock (generated): section "ambient" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G16: Hip hop (boom bap and trap)

**When:** "hip hop", "boom bap", "90s hip hop", "lo-fi beat", "trap", "808", "hat rolls", or "a beat for a rapper". Two sub-styles share this card
because they share a key habit and a low end; the tempo and the frame decide which one you write. A name instead of a genre is the
missing element, as in G13: say whether you add the dusty chord loop (boom bap) or the sliding 808 (trap).

- Tempo, boom bap: 86 to 94 BPM, a real tempo, written with swung sixteenths and a lazy snare. Tempo, trap: 130 to 150 BPM, written in
  half time: the bar is four beats at the project tempo, but the snare lands on beat 3 (step 9) and the kick leaves beat 2 and 4 to
  the hats. Trap at 70 BPM with sixteenth hats is the same feel; the card writes it at the faster tempo so the hats read as eighths.
- Key: minor, F minor here, a loop of four chords that moves every two bars (i, VI, VII, v) or a single minor chord. Boom bap takes
  seventh chords from a played or sampled source and keeps them quiet; trap keeps one dark note and lets the 808 carry it.
- Tonal centre: boom bap, the chord loop with a bass that follows its roots; trap, the 808 sub, which is both the kick's body and the
  bass line. Write the 808 first.
- Elements, boom bap: kick, a snare that sits late, ghost hits, swung closed hat, a dusty electric piano or string chord, a round bass.
  Elements, trap: a short kick click, snare and clap on the same step, closed hats with rolls and triplets, an open hat, one 808 sub.
- Build order, boom bap: drums, bass, then the chord loop (the loop is the sample that sells it, so it can also lead, with the drums
  entering after one pass). Build order, trap: the 808 and the snare, hats, then the melody.
- Sounds that fit: the kit `starter-808` (`kits {aktion: "zeige", name: "starter-808"}` lists its sounds; the card uses only the standard names `bd sd cp hh oh`).
  Look up the rest with `graphen {text: "sub"}` or `{text: "electric"}` and `presets_suchen`, then check the name before you load it. Names
  that exist in this repo as graphs and can start the search: `bass-sub` for the 808 and the boom bap bass, `keys-electric-piano`
  for the chords, `keys-bell` for a trap melody. `klaenge` finds one-shots such as a vinyl crackle or a rimshot; none is named here.

**Play, boom bap (about 90 BPM):**

```strudel
// kit
// bars: 8
// kick on steps 1 and 11, the snare late by 0.012 of a bar (about 32 ms at 90 BPM), the hats swung about 62 percent
stack(
  s("<[bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~]!3 [bd ~ ~ bd ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~] [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~]!3 [bd ~ ~ ~ ~ ~ ~ bd ~ ~ bd ~ ~ ~ bd ~]>").velocity(0.95),
  s("~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~").late(0.012).velocity(0.85),
  s("<~!3 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~] ~!3 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ sd ~]>").late(0.015).velocity(0.22),
  s("hh*16").late("[0 0.015]*8").velocity("<[0.45 0.2 0.32 0.2]*4!3 [0.45 0.2 0.32 0.2]*4 [0.45 0.2 0.32 0.2]*4!3 [0.5 0.22 0.4 0.25 0.5 0.22 0.4 0.25 0.5 0.25 0.4 0.3 0.55 0.3 0.45 0.35]>"),
  s("<~!7 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ oh ~]>").velocity(0.35)
)
```

```strudel
// key: F:minor
// bars: 8
// the bass follows the roots (F, Db, Eb, C), plays on the kick (steps 1 and 11) and ends bars 2, 4, 6 and 8 with a short passing note
n(cat(
  "0@8 ~@2 0@4 ~@2",
  "0@8 ~@2 0@4 -1@2",
  "-2@8 ~@2 -2@4 ~@2",
  "-2@8 ~@2 -2@2 -1@2 -2@2",
  "-1@8 ~@2 -1@4 ~@2",
  "-1@8 ~@2 -1@4 -3@2",
  "-3@8 ~@2 -3@4 ~@2",
  "-3@8 ~@2 -3@2 -2@2 -1@2"
)).scale("F2:minor").clip(1)
```

```strudel
// key: F:minor
// bars: 8
// the chord loop: Fm7, Dbmaj7, Eb, Cm7, two bars each; a hit on step 1 and a short one on step 11, a small chord on step 8 in bar 4,
// the last hit of bar 8 leans into the next Fm7
note(cat(
  "[f3,ab3,c4,eb4] ~ ~ ~ ~ ~ ~ ~ ~ ~ [f3,ab3,c4,eb4] ~ ~ ~ ~ ~",
  "[f3,ab3,c4,eb4] ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~",
  "[db3,f3,ab3,c4] ~ ~ ~ ~ ~ ~ ~ ~ ~ [db3,f3,ab3,c4] ~ ~ ~ ~ ~",
  "[db3,f3,ab3,c4] ~ ~ ~ ~ ~ ~ [ab3,c4,f4] ~ ~ [db3,f3,ab3,c4] ~ ~ ~ ~ ~",
  "[eb3,g3,bb3,f4] ~ ~ ~ ~ ~ ~ ~ ~ ~ [eb3,g3,bb3,f4] ~ ~ ~ ~ ~",
  "[eb3,g3,bb3,f4] ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~",
  "[c3,eb3,g3,bb3] ~ ~ ~ ~ ~ ~ ~ ~ ~ [c3,eb3,g3,bb3] ~ ~ ~ ~ ~",
  "[c3,eb3,g3,bb3] ~ ~ ~ ~ ~ ~ ~ ~ ~ [c3,eb3,g3,bb3] ~ ~ ~ ~ [f3,ab3,c4,eb4]"
)).clip("<0.55 0.4>").gain(0.8)
```

**Play, trap (about 140 BPM, half time):**

```strudel
// kit
// bars: 8
// half time: snare and clap on step 9 only, hats on the eighths with triplet and sixteenth rolls, a snare roll closes bar 8
stack(
  s("<[bd ~ ~ ~ ~ ~ bd ~ ~ ~ bd ~ ~ ~ ~ ~]!3 [bd ~ ~ bd ~ ~ bd ~ ~ ~ bd ~ ~ ~ ~ ~] [bd ~ ~ ~ ~ ~ bd ~ ~ ~ bd ~ ~ ~ ~ ~]!3 [bd ~ ~ bd ~ ~ bd ~ ~ ~ bd ~ ~ bd ~ ~]>").velocity(0.7),
  s("~ ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~").velocity(0.9),
  s("~ ~ ~ ~ ~ ~ ~ ~ cp ~ ~ ~ ~ ~ ~ ~").velocity(0.6),
  s("<~!7 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ sd sd sd*2 sd*4]>").velocity(0.5),
  s("<hh*8!3 [hh hh hh hh hh hh [hh hh hh] hh] hh*8!3 [hh hh hh hh [hh hh hh] hh [hh hh] hh*4]>").velocity("[0.55 0.3 0.45 0.3]*2"),
  s("<~!6 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ oh ~] ~>").velocity(0.4)
)
```

```strudel
// key: F:minor
// bars: 8
// the 808: long notes that touch (clip 1), one on each main kick (steps 1, 7, 11), the same roots as the chord loop; bar 8 steps up to F
n(cat(
  "0@6 0@4 0@4 ~@2",
  "0@6 0@4 0@2 3@2 ~@2",
  "-2@6 -2@4 -2@4 ~@2",
  "-2@6 -2@4 -2@2 -1@2 ~@2",
  "-1@6 -1@4 -1@4 ~@2",
  "-1@6 -1@4 -1@2 -3@2 ~@2",
  "-3@6 -3@4 -3@4 ~@2",
  "-3@6 -3@4 -3@2 -2@1 -1@1 0@2"
)).scale("F1:minor").clip(1)
```

The chord loop and the bass above also play over the trap kit: the key stays F minor, the 808 replaces the bass, and the loop
sits quieter (`gain` 0.6, or the fader `erz/3`: on the default melody patch `gain` changed the measured level by less than 1 dB) with its clip shortened to 0.4 (`clip` shortens the note on a stream as on a jam track). Both sub-styles follow the conventions of the genre; the tempo was set to 90 and 140 and the blocks measured, not heard.

**Why it works:** boom bap lives in the gap between the grid and the hand. The kick sits on the grid (steps 1 and 11), the snare
comes about 32 ms late (`late(0.012)` is 0.012 * 240000 / 90), the hats swing about 62 percent (`late("[0 0.015]*8")`, 0.015 is
about 40 ms at 90 BPM; R6) and the ghost snare is soft and later still (R18). The chord loop gives it the sampled-record
character: two hits per bar, one on the one and one after the kick, the rest is air. The bass is long and follows the roots,
so it never plays against the kick (B9, B11). Trap is the reverse: the grid is strict, the surprise is the hats. The snare sits
on beat 3 alone, so the bar has one big hit and a lot of room, and the hats fill the room with eighths and break it with rolls
(three in an eighth, then four). The 808 plays on each main kick (steps 1, 7, 11), so kick click and sub land on the same step and read as one drum;
the click is quiet (0.7) because the 808 note is the body. Bar 4 turns one kick or one roll, bar 8 ends the phrase with a
snare roll and a sub that steps back to F.

**Vary:** boom bap: swing more (`late("[0 0.02]*8")`), move the kick on step 11 to step 12, take the open hat out, put the chord
loop alone for two bars at the start. Trap: a second snare on step 15 at 0.3, a hat roll in bar 2 of each phrase, pitch the
808 up one scale degree for the last half of a section, a bell melody (`keys-bell`) from four notes of F minor placed in the holes
of the hats. Crossing from one to the other: keep the key and the chord loop, change the frame (snare on step 9, hats to eighths
with rolls, bass to a sub on the kick) and move the tempo last, as in A20.

**Keep it moving:**

- Every 4 to 8 bars: change the hat role, not the drums: write one hat roll or one ghost snare in a new place in the kit track (`jam` with the changed pattern, at the next phrase start), and leave the kick and snare as they are.
- Every 8 bars: take the open hat out for a phrase and bring it back, by writing the pattern with and without the `oh` line with `jam`.
- Every 16 to 32 bars: boom bap, mute the kick track with `jam {spur, stumm: true}` so the chord loop plays alone for 4 bars, then unmute on the one; trap, mute the kick and the hats the same way and leave the 808 and the melody for 4 bars, then bring the snare back with a roll into it.
- Long ride: move the chord loop's send to a reverb, or its filter, in small steps with `geraet_param_setzen` over 32 bars, never the 808 level (the sub is the tune). See `motion.md`.

**Build and break:** boom bap starts with the chord loop alone for 2 bars, the drums enter on bar 3, the bass on bar 5; a break
takes drums and bass out for 2 bars and leaves the loop, and the return is the kick on the one with the snare late. Trap starts
with the 808 and the kick for 4 bars, the snare and clap enter on bar 5, the hats on bar 9, the melody on bar 17; the break is
the hats and snare gone for 2 bars, the 808 holds one long note, and the drop returns with the snare roll of bar 8. Both end
by dropping elements in the reverse order, drums last.

**Check:** `jam {}` shows `periode_takte: 8` on each pattern. Read the text: the kick has no `late`, the boom bap snare is on steps 5
and 13 with `late`, the trap snare is on step 9 only (apart from the roll closing bar 8), and the 808 note changes on the kick steps. `mischung` with `ziel` `dub` is the
nearest target for the trap sub and `deep_house` for boom bap; both only a direction, since a hip hop curve is not among them and
these curves are rough. The sub should read mono (`korrelation` close to 1), and the 808 tail should end before the next note
(`oszilloskop`, `spektrum` a few hundred ms after a hit). Listen: the boom bap snare should feel late against your tap, not
like a flam; if it does, take 0.004 off `late`. The trap hats should not bury the snare.

**Pitfall:** boom bap with a straight grid and every hit on the beat, which sounds like a pop demo; give the hats the swing and the
snare the lateness first. Trap with a kick on 1 and 3 and hats on sixteenths all bar long, which is house at the wrong speed, and an
808 whose long notes overlap another bass or whose pitch sits at a note that is not in the key. The two sub-styles are different
frames: do not put the late boom bap snare in the trap kit.

**Status:** written from the conventions of the genre and played on a test instance (level on every stream, one key); not heard by a human.

More: `rhythm.md` R6 for swing and R18 for the lazy backbeat, `bass.md` B9 for roots and B11 for note length against the kick,
`harmony.md` H5 for seventh chords and H10 for stabs, `sound.md` K3 for the sub, `arrangement.md` A20 for the move between genres.

## G17: Pop (four chords, verse and chorus)

**When:** "pop", "a song", "verse and chorus", "something with a hook", "radio", "singalong", "four chords", or a request that names
a tune to carry rather than a groove to ride. The form is the point: sections that differ, not one loop that builds.

- Tempo: 95 to 128 BPM, most often 100 to 115. The card below is written to sit at about 108.
- Key: major or minor, four chords that repeat: I V vi IV (G D Em C here), or vi IV I V for the same chords started on the minor
  one. One chord per bar, so the harmony turns once a bar and the ear can sing along.
- Tonal centre: the top line. The chords give it a floor, the bass names the roots, the drums only keep time and mark the
  sections. Build order: chords, bass, drums, then the top line; the top line is what is left when the others sit still.
- Elements: a chord part (piano, electric piano or a plain keyboard), a round bass on the roots, a kick, snare and closed hat that
  keep out of the way, a top line that you can hum, and for the chorus a clap, a crash and an open hat.
- Instruments that fit: chords on `keys-piano` or `keys-electric-piano`, bass `bass-analog`, top line `lead-mono` or a mallet graph,
  a pad under the chorus such as `juno-pad-hall`. Look up more with `graphen` and `presets_suchen`, the kit with `kits` and `klaenge`.

**Play:** the four blocks below are the verse; the fifth is the chorus top line over the same chords and bass.

As streams, the kit stays on stream 1 and the bass takes stream 2. Every other part gets a stream of its own with its own graph
(`graph {kanal: "erz/<n>", name}`): the chords `keys-piano` on `erz/5`, the top line `lead-mono` on `erz/6`; free streams are 5, 6, 7, 9
and 10. Raise their faders, and send the chorus top line to the same stream as the verse one. `clip` sets the length of a note on an instrument stream too: the notes ring for `clip` times their step. A graph stream measures far hotter before its fader than the kit and the Surge streams, so start the top
line fader low and read `pegel` (see the status line).

```strudel
// kit
// bars: 8
// verse drums: kick on 1 and 11, snare on 2 and 4, eighth hats; open hat in bar 4, extra kick before bar 5, a tom fill in bar 8
stack(
  s("<[bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~]!3 [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ bd ~] [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~]!3 [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~]>").velocity(0.9),
  s("<[~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~]!7 [~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ sd sd]>").velocity("<0.75!7 [0.75 0.75 0.6 0.8]>"),
  s("hh*8").velocity("[0.5 0.3]*4"),
  s("<~!3 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ oh ~] ~!4>").velocity(0.45),
  s("<~!7 [~ ~ ~ ~ ~ ~ ~ ~ ht ~ ht ~ mt ~ lt lt]>").velocity(0.5)
)
```

```strudel
// key: G:major
// bars: 8
// the chords, one per bar (G, D over A, Em over G, C over G): all four voicings lie between g3 and f#4, so the hand does not jump
// bar 4 adds a hit on step 15, bar 8 changes the chord on the second half (C, then D) and adds two hits that lean into the repeat
note("<[g3,b3,d4] [a3,d4,f#4] [g3,b3,e4] [g3,c4,e4] [g3,b3,d4] [a3,d4,f#4] [g3,b3,e4] [[g3,c4,e4] [a3,d4,f#4]]>").struct("<[x ~ ~ ~ ~ ~ x ~ ~ ~ x ~ ~ ~ ~ ~]!3 [x ~ ~ ~ ~ ~ x ~ ~ ~ x ~ ~ ~ x ~] [x ~ ~ ~ ~ ~ x ~ ~ ~ x ~ ~ ~ ~ ~]!3 [x ~ ~ ~ ~ ~ x ~ ~ ~ x ~ ~ x x ~]>").clip(0.35)
```

```strudel
// key: G:major
// bars: 8
// the bass: roots G D E C; the figure is the same every bar and leaves steps 2, 3, 5 and 6 empty
// bar 4 jumps an octave on step 15, bar 8 ends on the degree above the root (the D that leads back to G)
n("<[0 ~ ~ 0 ~ ~ 0 ~ 0 ~ ~ ~ 0 ~ ~ ~]!3 [0 ~ ~ 0 ~ ~ 0 ~ 0 ~ ~ ~ 0 ~ 7 ~] [0 ~ ~ 0 ~ ~ 0 ~ 0 ~ ~ ~ 0 ~ ~ ~]!3 [0 ~ ~ 0 ~ ~ 0 ~ 0 ~ ~ ~ 0 ~ 1 ~]>").add(n("<0 4 5 3>")).scale("G1:major").clip(0.9)
```

```strudel
// key: G:major
// bars: 8
// the verse top line: short phrases that start late (step 3) and end in a held note; chord tones on the strong places
// bars 1 to 4 close on G, bars 5 to 8 stay open on D so the loop asks for an answer
n(cat(
  "~@2 2@2 2@2 4@2 2@3 ~@5",
  "~@2 4@2 4@2 6@2 4@3 ~@5",
  "~@2 5@2 4@2 2@2 4@3 ~@5",
  "~@2 3@2 2@2 0@2 0@8",
  "~@2 2@2 2@2 4@2 2@3 ~@5",
  "~@2 4@2 4@2 6@2 4@3 ~@5",
  "~@2 5@2 4@2 2@2 4@3 ~@5",
  "~@2 3@2 2@2 3@2 4@8"
)).scale("G4:major").clip(0.9)
```

```strudel
// key: G:major
// bars: 8
// the chorus top line: the same chords and bass, the notes repeat and climb; bar 8 rises to the D that holds over the last chord
n(cat(
  "4@2 4@2 2@2 4@2 4@4 2@4",
  "6@2 6@2 4@2 6@2 6@4 4@4",
  "5@2 5@2 4@2 2@2 4@4 2@4",
  "3@2 3@2 2@2 3@2 4@4 0@4",
  "4@2 4@2 2@2 4@2 7@4 4@4",
  "6@2 6@2 4@2 6@2 8@4 6@4",
  "7@2 7@2 5@2 4@2 5@4 2@4",
  "3@2 3@2 2@2 3@2 4@8"
)).scale("G4:major").clip(0.9)
```

**Why it works:** a pop song is remembered by its top line, so everything else is written to stay under it. The chords hit on steps
1, 7 and 11 and the bass on steps 1, 4, 7, 9 and 13: they land together on steps 1 and 7 and fill each other's gaps elsewhere, and
neither sits on step 3, where the top line starts. The kick and snare stay plain, so a listener who hums the line hears no drum figure that competes with it. The
top line moves mostly by step and repeats a short rhythm (a pickup of two notes, a note on the beat, a held note), and each bar
uses a chord tone at the strong place, so it never fights the harmony. The eight bars carry small turns: bar 4 adds one chord
hit, one octave bass note and the open hat, bar 8 changes the chord in the second half, ends the bass on the leading degree and
plays a fill. The verse line closes in bar 4 and stays open in bar 8; the open end is the question the next section answers.

**The form** is what a pop track has instead of a build. Count in bars, with one four-chord loop of four bars:

```
intro       4   chords alone, or chords and hat; no top line
verse 1     8   the blocks above: chords, bass, drums, verse top line
pre-chorus  4   chords move to ii and V (Am, D), two bars each; drums drop to the snare only, the hat opens, a roll in the last bar
chorus      8   the chorus top line; the chorus changes below
verse 2     8   as verse 1, one new part in (a second line, a shaker, a pad)
pre-chorus  4   as before
chorus      8   as before
bridge      8   the same four chords started on vi (rotate with `.early(2)`, the loop then starts on Em); no drums for four bars, then in
chorus      8   the last chorus, a key step up is the old trick (A:major) but a lift by instrument is cheaper: add the pad
outro       4   chords alone, the last chord rings
```

**Vary:** the chorus differs from the verse in five places, each one small. Chords: strum every eighth instead of the written
hits, `.struct("x*8")` on the same `note(...)`. Bass: eighths on the root, `n("0*8")` with the same `.add`. Drums: kick on steps 1, 7
and 9, a clap on the snare steps at a low velocity, a crash on step 1 of the first bar, an open hat on step 16 of bar 2, 4 and 6. Top
line: the fifth block. Space: a pad under the chorus and a little reverb on the chords. Drop the hat out of the verse of the second
time round and let the bass and kick carry it to keep a contrast. Moving the whole song: change the scale in every block, never the
degrees. For a ballad go to 76 to 90 BPM and halve the kick; for dance pop go to 118 to 128 and put the kick on every beat.

**Keep it moving:**

- Every 4 to 8 bars: the written marker bars (bar 4 and bar 8) of drums, chords and bass; change one top line note at the end of a phrase.
- Every 16 to 32 bars: change the section, not just a layer. Save each section as a scene (`jam {szene: "verse", sichern: true}`,
  `"chorus"`, `"bridge"`) and play them in the order of the form above; the pre-chorus is a four-bar scene with the chord part moved to Am and D.
- Between sections: one fill, one bar of silence or a reverse crash on the last beat, so the change is announced. The pre-chorus
  and the bridge are where something is taken away (the hat, the kick), because the chorus needs a place to arrive.
- Long ride: a send to the hall on the top line, a little higher in each chorus. See `motion.md`.

**Check:** `jam {}` shows `periode_takte: 8` for each block. `harmonie` should tell that the chords belong to G major. Read the
top line against the chords in the text: chord tones on the strong steps. `mischung` with `ziel` `house` is the nearest of the six
targets for the low end, and only a direction, not a pop curve. Listen: can you hum the top line alone, and does the chorus feel
bigger than the verse without being louder by much?

**Pitfall:** treating pop as a loop to build up. If the same eight bars run for three minutes with layers added, the result is a
house track with a piano, and the human will say "boring". Change the section at 8 bars, give the chorus its own top line, and
let the drums stay small in the verse. A second pitfall: a busy drum part under a sparse top line; pop drums serve the song.

**Status:** played at 108 BPM on a test instance, not heard by a human. At the peak the four parts (kit, bass, chords, top line) sit within
7 dB (about -15, -22, -17 and -16 dB). By the median the top line (`lead-mono`, fader at -8) lay about 16 dB above the kit and 27 dB above
the `keys-piano` chords, because a held lead against decaying piano hits has no gaps: lower its fader before you trust the balance. The
hat velocity is written `"[0.5 0.3]*4"`; `"0.5 0.3"` reads as a loud first half bar and a quiet second.

More: `harmony.md` for chord loops and voicings, `sequences.md` for top lines and counter lines, `rhythm.md` for the backbeat
and fills, `arrangement.md` for sections and transitions, `motion.md` for rides between sections.

Studio stock (generated): section "pop" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G18: Liquid drum and bass

**When:** "liquid", "liquid dnb", "melodic drum and bass", "jazzy dnb", "soulful", "smooth", "rolling", or a drum and bass
piece that should open up and sound warm instead of dark. "Drum and bass" is the umbrella (G14 is its dark techstep branch);
if the human says only "dnb", pick by what was played last and say which of the two you chose.

- Tempo: 172 to 176 BPM, usually 174. Same speed as G14, but it is meant to feel like a roll, not a stomp.
- Key: minor, one chord per bar, seventh and ninth chords (minor 9, major 9, dominant 9). All chords stay inside the scale,
  so the card is written in F minor and the bass moves by scale degrees.
- Tonal centre: the chords and the sub together. The Rhodes-like part and the pad say which chord it is, the sub plays its
  root. This is the opposite of G14, where a reese carries the key and the chords only colour it.
- Elements: a two-step break (kick on 1 and on the second half of 3, snare on 2 and 4), ghost snares, soft hats, a rolling
  sine sub, a Rhodes-like chord part, a pad, a little reverb.
- Weight: the sub owns the bottom, mono and dry; a short kick trimmed low (below about 70 Hz) stays out of its way.
- Build order: chords first (pad, then Rhodes), then the sub on their roots, then hats, kick and snare. A liquid piece starts
  as a chord piece and the drums arrive late.
- Instruments that fit (names from the factory presets, check them with `presets_suchen` before you load them; look up the
  rest with `graphen`): sub `synth-mono` with the preset "Mono DnB Sub" (or `synth-neuro` "Neuro Sub only"), chords
  `keys-electric-piano` with "EP Deep House Min7" or "EP Bright Garage" (or `synth-hydra` "E-Piano"), pad `pad-atmosphere`
  with "Atmosphere Liquid", a round pluck `pluck-synth` "Pluck Liquid", mallets `vcsl-vibraphone` "Vibraphone Short". Drums:
  `kits` lists the kits and their sound names; the pattern below uses only the standard names.

**Play:**

```strudel
// kit
// bars: 8
// the two-step: kick on steps 1 and 11, snare on steps 5 and 13; a kick on step 16 in bars 2 and 6, on step 7 in bar 4; ghost snares only in bars 4 (steps 8 and 15) and 8 (steps 7, 14, 15, 16)
stack(
  s("<[bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~] [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ bd] [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~] [bd ~ ~ ~ ~ ~ bd ~ ~ ~ bd ~ ~ ~ ~ ~] [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~] [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ bd] [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~] [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~]>").velocity(0.85),
  s("~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~").velocity(0.75),
  s("<~!3 [~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ sd ~] ~!3 [~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ sd sd sd]>").velocity("<0.25!3 0.28 0.25!3 0.3>"),
  s("<hh*8!3 [hh*4 hh*8] hh*8!3 [hh*4 hh*8]>").velocity("<[0.42 0.26]*4!3 [0.42 0.26 0.46 0.28 0.5 0.3 0.55 0.32 0.6 0.35 0.65 0.4] [0.42 0.26]*4!3 [0.42 0.26 0.46 0.28 0.5 0.3 0.55 0.32 0.6 0.35 0.65 0.4]>"),
  s("<~!3 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ oh ~] ~!3 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ oh ~]>").velocity(0.4),
  s("<cr ~!7>").velocity(0.45)
)
```

```strudel
// key: F:minor
// bars: 8
// the rolling sub: the root as a long note, a short repeat, a rest, then a step to the octave or a chord tone; bar 4 walks down, bar 8 steps up into the one
n("<[0@6 0@2 ~@2 7@2 0@4] [5@6 5@2 ~@2 4@2 5@4] [2@6 2@2 ~@2 9@2 2@4] [6@6 6@2 ~@2 5@2 4@2 3@2] [0@6 0@2 ~@2 7@2 0@4] [3@6 3@2 ~@2 10@2 3@4] [5@6 5@2 ~@2 4@2 5@4] [3@4 3@2 ~@2 4@4 4@2 6@2]>").scale("F1:minor").clip(1)
```

```strudel
// key: F:minor
// bars: 8
// the Rhodes-like chords: Fm9, Dbmaj9, Abmaj9, Eb9, Fm9, Bbm9, Dbmaj9, then Bbm9 and Cm7 in one bar; hits on steps 1, 7 and 12, a fourth hit on step 14 in bars 4 and 8
note("<[f3,ab3,c4,eb4,g4] [db3,f3,ab3,c4,eb4] [c4,eb4,g4,bb4] [g3,bb3,db4,f4] [f3,ab3,c4,eb4,g4] [ab3,c4,db4,f4] [db3,f3,ab3,c4,eb4] [[ab3,c4,db4,f4] [eb3,g3,bb3,c4]]>").struct("<[x@6 x@4 ~ x@3 ~@2]!3 [x@6 x@4 ~ x@2 x@2 ~] [x@6 x@4 ~ x@3 ~@2]!3 [x@6 x@4 ~ x@2 x@2 ~]>").clip(0.95).gain(0.8)
```

```strudel
// key: F:minor
// bars: 8
// the pad: one upper chord per bar, the ninth and the seventh on top; bar 4 moves in its second half, bar 8 follows the chord change
note("<[g4,c5,eb5] [eb4,ab4,c5] [g4,bb4,eb5] [[f4,bb4,db5] [g4,bb4,db5]] [g4,c5,eb5] [ab4,c5,f5] [eb4,ab4,c5] [[ab4,c5,f5] [g4,bb4,eb5]]>").clip(1).gain(0.6)
```

**Why it works:** four things separate this from G14.

1. **The two-step.** Kick on step 1, snare on step 5, kick on step 11 (the second half of beat 3), snare on step 13, the same
   frame as G14. The bar reads at full time and rolls forward.
   The second kick on step 11 is what keeps it from being a plain backbeat: it pushes into the snare on 13. The ghost snares
   (bars 4 and 8 only, velocity 0.25 to 0.3) and the hats under 0.65 keep the kit soft; nothing in it is hard. The kick on step 16 in bars 2 and 6 is the
   one pickup into the next one.
2. **The chords carry the tune.** One chord per bar, four or five tones deep, with the ninth in it. The Rhodes hits on steps 1,
   7 and 12 and each hit is held, not a stab, so a chord is nearly always sounding. Steps 7 and 12 fill the gaps the kick
   (1, 11) and the snare (5, 13) leave. The pad sits above it with only three tones, so the two do not stack the same voicing.
3. **The sub rolls under them.** Each bar plays its root for six steps, repeats it for two, rests for two, then steps to
   the octave or a chord tone on step 11 (with the kick) and returns on step 13 (with the snare). The sub never plays
   sixteenths; the roll comes from the repeat and the step. Its roots (F, Db, Ab, Eb, F, Bb, Db, Bb then C) follow the
   chord part bar for bar.
4. **A soft end of phrase.** Bars 4 and 8 get a rising hat ladder in the second half and an open hat on step 15. Bar 4 adds
   a kick on step 7, two ghost snares and a bass walking down; bar 8 adds a run of ghost snares and the bass stepping
   up into the next bar one. The other six bars have no ghost snare; add one on step 8 or 15 there if the bar feels bare. There is no snare roll (G14 has one); the only crash is on the first bar of the cycle.

**Against G14:** G14 is dark and carried by a reese in long notes; this card is warm and carried by chords. The snare sits on 2
and 4 in both; the difference is what carries (reese against chords and sub), how hard the hits are and how dense. G14's stab is a
short block chord, here the chords are held and extended. G14 brings drums and reese in together; here the pad and the Rhodes come
first. G14's breaks drop the kick and keep the reese; here a break keeps the chords and the sub. The way into G14 from this
card: keep the tempo and the snare, swap the sub for a reese in long notes and the chords for a sparse stab, and take the
ninths out.

**Played in a second session** (three facts, not measured on a card): the studio clock often sits at half of 174 (86 to 87),
which is two genre bars per bar on screen; set the tempo instead of writing the feel at half speed, because at 86 BPM the
snare lands every 1.4 s and the roll is gone. Writing every pitched part as degrees of the live harmony lane (`.akkordton(n)`
for the chord's tones, `.harm(n)` for the key's; see `djk-live`, `references/strudel.md`) lets one `harmonie` call move the
whole band at once. A 16th shaker or conga roll on a free
stream (`note("c4*16")` with a velocity ladder) adds the roll the break alone does not give; it reads `sharp` almost by
construction, so take the top off with `erz/<n>/eq/hoch` -3 to -4 rather than pulling the layer down.

**Vary:** a pluck instead of the pad (`pluck-synth` "Pluck Liquid") on the same chords, played on steps 3, 6 and 11 of each
bar with `.clip(0.3)`; a vibraphone an octave above the Rhodes on the first hit of each bar only; the kick on step 7 in every
other bar instead of only in bar 4. Move the snare to step 9 if the human wants half time (G22 in `genres-broken.md`),
and say that you did.

**Keep it moving:**

- Every 4 to 8 bars: the written bar 4 and bar 8; move one Rhodes hit by a step; let the sub take the octave in a second
  bar of the four.
- Every 16 to 32 bars: take the Rhodes out for eight bars so the pad and the sub carry; bring in the pluck for eight bars;
  write a second chord loop for the next 16 bars (the sub roots follow the new chords, the drums stay).
- A break: drop the kick and the snare and keep the chords, the sub and the hats on 8ths for 8 bars, then bring the kick back on
  the one.
- Long ride: the pad's filter or its send to the reverb in small steps with `geraet_param_setzen` over the whole section, and
  the Rhodes' send a little at the end of each 8 bars. Never the level of the sub. See `motion.md`.

**Build and break:**

- Intro, 16 bars: the pad alone for 8 bars, then the Rhodes joins for 8. No sub, no drums.
- Build, 8 bars: the sub comes in on the root and the hats on 8ths; from bar 5 the ghost snares (add them: the card writes them only in its bars 4 and 8).
- Drop, 16 or 32 bars: the kick and the snare enter on the one of the next 8-bar block, the crash marks it. In the drop the
  chords never stop.
- Break, 8 bars: kick and snare out, the Rhodes thinned to its first hit of the bar, a riser (`fx-riser` "Riser Snap" is
  a short one) in the last bar.
- Second drop, then out: back to chords and sub for 8 bars, the sub out last, the pad over the last 8 bars with its reverb up.

**Check:** `jam {}` shows `periode_takte: 8`. Read the snare steps in the text: 5 and 13 (or 9 if you moved them). `mischung`
with `ziel` `techstep` is the nearest curve for this tempo and weight; a liquid mix has softer highs, so a reading below the
curve in the top bands is expected. It is a direction only. `pegel` of the sub against the Rhodes: the sub is felt, not louder
than the chords. With the default Surge patches the sub read about 4 dB above the Rhodes (median of `strom/2` -3.5 dB, `strom/3` -7.8 dB, both faders at -6), so lower `erz/2/fader` by about 4 dB first. Listen for whether you can hum the top of the Rhodes line; the sub should move with the chords and not
against them.

**Pitfall:** a hard reese or a slamming snare on this frame: it turns the card back into G14. A big long kick or reverb on the sub takes the weight away. And a Rhodes that plays only on the
kick steps (1 and 11): the bar goes stiff and the roll is gone. Keep the hits on 7 and 12.

**Status:** played at 174 BPM on a test instance, not heard by a human; all blocks sit in F minor. `clip` sets the length of a hit on a live
stream too, so the pad holds the chord. Pad and Rhodes are two parts on two streams, each with its own graph: the Rhodes on stream 3
(`keys-electric-piano`), the pad on a free stream such as 5 (`pad-atmosphere`); when the streams are full, `machines.md` N2. The preset
names come from the factory register; how they sound in this key is not heard.

Source: research of 2026-12-29: Snoman, Dance Music Manual (5th ed.), Noisia's producer Q&A on Dogs On Acid (2005), store listings
for tempi. Documented: tempo, two-step with the snare on 2 and 4, chords and a clean sub as the carriers, a dry mono low end. Own
judgement: the voicings, the sub figure, the ghost snares, the build and break plan. Listen: High Contrast, "Racing Green".

More: `harmony.md` H20 for four- and five-note chords that rotate, `bass.md` B15 for long notes under fast drums and B16 for kick and bass on separate steps, `rhythm.md` R3 for the hat ladder and R10 and R11 for broken kicks and fills, `sound.md` K25 for graph choices, `arrangement.md` A7 and A22.

Studio stock (generated): section "drum and bass" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G19: Tech house

**When:** "tech house", "groovy but driving", "rolling", "latin tech", or a house request that should sit closer to techno: a
bass figure with swagger, a loud open hat on the offbeat, short percussion, little harmony.

- Tempo: usually 122 to 128 BPM, most often 126.
- Key: mostly minor, but major occurs; often just a bass root and no cadence. The card is in G minor, root G1.
- Tonal centre: the bass figure with the kick. The stab colours it and may stay away for long stretches.
- Elements: a tuned kick (a short 909 kind, or a long bass tail with the sub kept apart), clap with snare on 2 and 4, open hat
  on the offbeat, quiet 16th hats, rim or clave, conga or tom, shaker, a syncopated mid bass, a dry stab, often a vocal chop.
- Weight: kick body near 50 to 65 Hz (a starting value of our own) plus a mid layer for the snap, saturation or clipping in small
  stages, glue on the drum bus (about 2 dB), the bass ducked hard by the kick, toms and congas filling the middle. One book also
  compresses the bass itself for growl (5:1, 5 to 7 dB of gain reduction).

**Play:**

```strudel
// kit
// bars: 8
// kick on the beat, clap on 2 and 4, open hat on the offbeat with quiet sixteenths under it, rim on steps 7 and 14
stack(
  s("<bd*4!7 [bd bd bd ~]>"),
  s("<[~ cp ~ cp]!3 [~ cp ~ [cp cp]] [~ cp ~ cp]!3 [~ cp [~ cp] [cp cp cp cp]]>").velocity(0.7),
  s("[~ oh]*4").velocity(0.75),
  s("hh*16").velocity("[0.2 0.16 0.38 0.16]*4").swingBy(0.1, 8),
  s("~ ~ ~ ~ ~ ~ rim ~ ~ ~ ~ ~ ~ rim ~ ~").velocity(0.3).swingBy(0.1, 8)
)
```

```strudel
// key: G:minor
// bars: 8
// the bass: onsets on steps 2, 4, 7, 10, 12 and 15, never on a kick; steps 12 and 15 louder; every note at its full length
n("<[~ 0 ~ 0@2 ~ 0@2 ~ 0@2 2@2 ~ 2 ~]!3 [~ 0 ~ 0@2 ~ 0@2 ~ 0@2 2@2 ~ 4 ~] [~ 0 ~ 0@2 ~ 0@2 ~ 0@2 2@2 ~ 2 ~]!3 [~ 0 ~ 0@2 ~ 0@2 ~ 0@2 3@2 2 4 ~]>").scale("G1:minor").velocity("[0.6@11 1@2 0.6 1 0.6]").clip(0.95).swingBy(0.1, 8)
```

```strudel
// key: G:minor
// bars: 8
// the stab: the offbeats of beats 1 and 3, in bar 8 with two pushes; one chord change in bar 7
note("<[g3,bb3,d4,f4]!6 [c4,eb4,g4,bb4] [g3,bb3,d4,f4]>").struct("<[~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~]!7 [~ ~ x ~ ~ ~ ~ x ~ ~ x ~ ~ x ~ ~]>").clip(0.8).velocity(0.6)
```

```strudel
// key: G:minor
// bars: 8
// conga or bongo on an instrument track with a conga graph, steps 4, 10 and 12, the twelfth as a ghost.
// Turn its knob 5 "Key follow" to 1: every factory preset has 0, and then both notes sound the same.
n("<[~ ~ ~ 0 ~ ~ ~ ~ ~ 4 ~ 0 ~ ~ ~ ~]!3 [~ ~ ~ 0 ~ ~ ~ ~ ~ 4 ~ 0 ~ ~ 4 4] [~ ~ ~ 0 ~ ~ ~ ~ ~ 4 ~ 0 ~ ~ ~ ~]!3 [~ ~ ~ 0 ~ ~ ~ ~ ~ 4 ~ 0 ~ 4 4 4]>").scale("G3:minor").velocity("[0.8@11 0.35@2 0.8@3]").clip(0.6).swingBy(0.1, 8)
```

**Why it works:** the offbeat open hat is the loudest position in the top of the spectrum, and the 16ths under it sit far
lower (in 150 library tracks the in-between 16ths had a median of 14 dB below the offbeat): many parts, each quiet, so the bar
is dense without being busy. The kick stays on the beat and the bass starts only between the kicks, so the onsets take turns.
The notes themselves overlap: they are deliberately longer than in the book figure (sixteenths there), so those from steps 4
and 12 run over the kicks of beats 2 and 4. Duck the bass from the kick (`mix.md` X7: `regler duck/tiefe` on a stream,
`duck_durch_kick` in the arrangement; a jam module has no duck, so shorten those two notes there if the low end blurs). Steps
12 and 15 are louder and pull into the next beat. The stab answers on the offbeat and then leaves room. Every percussion hit
ends before the next one; the bass notes keep their length, which is where the swagger comes from.

**Vary:**

- Rolling: keep the root, add the fifth and the octave, 16ths on the steps between the kicks (`bass.md` B3), more ducking.
- Minimal and deep-tech: take the stab out, shorten the parts, let one filter move over 16 or 32 bars.
- Latin: the conga and rim to the front with a second pitch (needs `Key follow`, see the conga block) and a hole, the bass on
  one note following the conga.
- Peak time with a vocal hook: one short vocal chop played as a rhythm instrument, repeated and pitched, cut below the low
  mids; cut it from a recording with `sampler` (skill `djk-production`), then a riser into the drop.
- Swing: kick straight; hats, rim, conga and bass at 55 to 65 percent (books name 60 to 70 for house). The blocks use the low
  end, 55, as `.swingBy(0.1, 8)` (0 is straight, 0.24 is 62 percent). Swing a clip with
  `noten_quantisieren {clip_id, raster: "1/16", swing: 55, noten_ids: [...]}` only when its pattern has none (`rhythm.md` R20, R21).

**Keep it moving:**

- Every 4 to 8 bars: the written clap fill, the kick gap and the bass turn in bar 8; move one conga hit by a step.
- Every 16 to 32 bars: a layer in or out with `jam {spur, stumm}`, one at a time: a shaker on its own track
  (`note("g4*16").velocity("[0.15 0.45]*8").swingBy(0.1, 8)`), the stab, the conga.
- Long ride: the bass filter or its drive in small steps with `geraet_param_setzen`; a send to a delay on the last stab of
  every eight bars. See `motion.md`.

**Build and break:** the groove never stops; a change every 8 to 16 bars, one layer at a time, not all at bar 17. Start with
kick, offbeat hat and rim; let the bass in high-passed and open it later. If a break is needed, at most 8 bars (a starting value of our own), the kick stays,
percussion and filtered bass carry it; low-cut the mix briefly so the return hits, then a fill of one bar.

**Check:** `jam {}` shows `periode_takte: 8`. Read the bass onsets in the text: none on steps 1, 5, 9, 13. `mischung` with
`ziel` `house` is only the nearest curve: tech house reads clearly under in `sub` and over in `luft` against it (the measured
library curve: about 9 dB and 5 dB), so do not correct toward it. Kick against bass, each on its own stream:
`mischung {strom: [<kick>, <bass>], vergleich: true}`; two reference tracks had the kick band 6.6 and 4.0 dB over the bass
band. Mono below 120 Hz is a library figure that `mischung` does not check (`korrelation` is broadband). Loudness for a
finished track: about -9 to -7 LUFS integrated. Listen: does the body move before the melody is noticed?

**Pitfall:** notes cut too short and a line made by rule: the first tech house bass built in this studio was turned down as
mechanical until real lengths, syncopation and small timing shifts came in. A held sub root under a moving mid bass sounded out
of tune. Soft imitations have a thin kick, an unducked bass, one loop with everything equally loud, a 16-bar drop-out, pads or a
big vocal, or swing on the kick.

Source: The Secrets of House Music Production (2015), Snoman, Dance Music Manual, Attack Magazine, Sound on Sound and Roland on
the history (checked 2026-12-29). The level relations are own measurements of library tracks and two reference tracks
(2026-12-22); the patterns are own judgement and not judged by ear yet.

More: `bass.md` B3 and B16 for rolling bass and kick and bass on separate steps, `rhythm.md` R18 to R22 for the late
backbeat, note length and swing, `arrangement.md` A21 and A22.

Studio stock (generated): section "tech house" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).
