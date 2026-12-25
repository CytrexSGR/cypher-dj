# Genres, the hard side: hard techno, schranz, rave and hoover, hypnotic, one-figure acid

The same kind of card as in `genres.md`, for the styles where pressure is the point. The rule for all of them: move the body,
few elements, each with a job, a break of 32 bars and then the drop comes. Read `motion.md` with any of these, and
`arrangement.md` A26 before you play a long session next to the human.

**Paths used below.** The drums play on drum stream 1, instruments on the Cypher Modular streams 5, 6 and 7. A stream 5, 6 or 7
is silent until a graph is on it: one call puts the preset there, `presets_anwenden {id, ziel: {art: "kanal", kanal: "erz/6"},
graph_laden: true}`, with `id` the `werk:baukasten/...` name in the card's **Sounds** line. Mixer and knob moves are
`regler {pfad, nach, takte?, ab?}`: `erz/<n>/filter` runs from -1 (low-pass) over 0 (open) to 1 (high-pass), `erz/<n>/bk/<k>`
is knob k of the graph on that stream, from 0 to 1. A factory box is loaded with `maschine {aktion: "modul", platz, werk}`, its
patterns start with `maschine {aktion: "start", platz, muster}`, and a knob of one of its tracks turns with
`maschine {aktion: "live", platz, spur, param, wert, takte}`. Swing is written as `.swingBy(x, 8)`: 0 is straight, 0.1 is 55
percent, 0.24 is 62 percent.

**Keys.** The pattern blocks of these five cards all sit on F, so you can move from card to card without a key change. The
factory boxes keep their own keys, named next to each box: a block played over a box in another key needs its `.scale()` (or its
note numbers) moved to that key first, or the low end clashes.

**Levels to start from.** Read `pegel` while the drums play and set each stream's fader so that its peak sits under the drum
stream by the amount in the **Sounds** line. These are starting points, not judged by ear.

## G5: Hard techno and hardgroove

**When:** "hard", "driving", "peak time", "hard tech", "rumble", or a pushing groove with swung 16ths.

- Tempo: hard techno usually 140 to 155 BPM; hardgroove lower, around 135 to 145 BPM.
- Swing: kick always straight. Hard techno straight (0); hardgroove 0.04 to 0.1 on hats, rim and percussion.
- Key: minor, often the flat second; short riffs, very few notes.
- Tonal centre: the kick with its tail tuned to the key, plus a rumble bass.
- Elements: heavy kick, offbeat rumble, claps, ride or open hat, shuffled 16ths, a short stab riff.
- The one thing that carries it: the low end as one machine, kick on the beat and rumble in every gap.

**Sounds:** drum block on stream 1. Rumble block on `erz/5` with `werk:baukasten/lowline-stimme-accent-bass`, 3 to 6 dB under
the drums. Riff block on `erz/7` with `werk:baukasten/stab-offbeat-hard`, 6 to 9 dB under.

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
// key: F:phrygian
// bars: 8
// the rumble: offbeat eighths only, never on a kick
n("<[~ 0]*4!7 [~ 0 ~ 0 ~ 0 ~ ~]>").scale("F1:phrygian").clip(0.55)
```

```strudel
// key: F:phrygian
// bars: 8
// the riff: two notes a semitone apart, two octaves over the rumble, never on a kick
n("<[~ ~ ~ 0 ~ ~ 1 ~]*2!3 [~ ~ ~ 0 ~ ~ 1 ~ ~ 0 ~ ~ ~ 1 ~ 1] [~ ~ ~ 0 ~ ~ 1 ~]*2!3 [~ ~ ~ 0 ~ ~ 1 ~ ~ 0 ~ 0 ~ 1 1 0]>").scale("F3:phrygian").clip(0.3)
```

```strudel
// kit
// bars: 8
// hardgroove drums: the same floor, hats and rim swung, ride on the offbeat
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 [~ cp [cp cp] cp]>"),
  s("[~ rd]*4").velocity(0.55),
  s("<rim(5,16,2)!3 rim(7,16,2) rim(5,16,2)!4>").velocity(0.6).swingBy(0.06, 8),
  s("hh*16").velocity("[0.5 0.3 0.9 0.4]*4").swingBy(0.06, 8)
)
```

```strudel
// kit
// bars: 8
// the roll: bars 25 to 32 of the break, quarters, eighths, then 16ths; the last beat is empty
s("<cp*4!3 cp*8!3 sd*16 [sd*4 sd*4 sd*4 ~]>").velocity("<0.45 0.5 0.55 0.6 0.65 0.7 0.8 0.9>")
```

**Why it works:** the kick and the rumble alternate, so the low end pushes on every beat and every offbeat without two
sounds sharing a step: the body gets eight pushes a bar instead of four. The riff sits on two notes a semitone apart, which gives
tension without a melody, and it falls beside the kick, so the two never blur. Bar 4 drops the last open hat and moves the rim;
bar 8 thins the rumble and the open hat and speeds the clap roll up, so the next downbeat lands hard.

**Vary:** build by adding the riff and then a second percussion layer; break by cutting the rumble first, then the kick,
then returning on the roll block. Hardgroove: the fourth block instead of the first. Kick and rumble as one voice: put
`werk:baukasten/rumble-kick-hard-tech` on `erz/5` instead of the bass, set `erz/5/bk/23` to 1 (Follow note on), send
`note("f1*4")` to stream 5 and take `s("bd*4")` out of the drum stack. Both kicks at once is the mistake to avoid; the rumble
block then falls away.

**Keep it moving:**

- Every 8 bars: the written rim shift, riff note and roll; add a crash or a rim on the first downbeat after a roll.
- Every 16 bars: a single mute or a single comeback, never both (`strudel` with the layer left out, or the box mute); cut the rumble for one bar before the line.
- Every 32 bars: swap the riff for a second version with one note moved, or swap open hat for ride. Ride the riff's filter or drive upward over the whole block and pull it down for the break, so each drop starts a little harder. See `motion.md`.

**Break and drop (bar plan):**

- Bars 1 to 8: rumble out, kick stays, riff low-passed. The floor drops but keeps walking.
- Bars 9 to 24: kick out. Riff alone with percussion; its filter opens over these 16 bars.
- Bars 25 to 32: the roll block on the drum stream, high-pass rising on the riff.
- Drop, bar 1: kick, rumble, hats together. Nothing new for 8 bars.

**Knob moves:**

- Riff on `stab` at stream 7: chord `erz/7/bk/1` (0.75 is a fifth, 0.875 fourths), cutoff `erz/7/bk/2` from 0.3 up to 0.7 over the break, decay `erz/7/bk/5` shorter for more push.
- With the rumble kick on stream 5: rumble level `erz/5/bk/5` (down to 0.15 in the break, back to the preset value on the drop), rumble tone `erz/5/bk/6`, drive `erz/5/bk/3` in steps of 0.05.
- Box `hard-tech-155` (F# phrygian): rumble cutoff `param: "k9"` on track 2, stab cutoff `param: "k1"` on track 4. Box `hard-techno-143` (G phrygian): loop filter `param: "k8"` on track 2.

**Mix in, mix out:** come in with hats and percussion only, the low end killed (`erz/<n>/kill/tief` 1). On a phrase line swap the
low end in one call: `regler {griffe: [...]}` with the old low end killed and yours opened, `ab: "takt"`. Leave by taking the
riff away first, then the hats; the kick goes last.

**Check:** `mischung` with `ziel` `techno`: `peak_db` below 0 with margin, and `lufs_s` steady between sections. Listen for
the rumble: it must start after the kick hit, not on top.

**Pitfall:** loud everywhere. Without a gap between the sections the drop has nothing to land on. A second bass under a
rumble kick is the washing-machine sub: one owner of the low end.

More: `bass.md` for kick and rumble, `rhythm.md` for swing and fills, `arrangement.md` for the build and the drop.

Studio stock (generated): section "hard techno" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G25: Schranz

**When:** "schranz", "hard loop techno", "grinding", "stomping", "harder, but not a melody".

- Tempo: usually 145 to 155 BPM.
- Swing: kick and hats straight (0); the loop layer may lean by 0.04 and no more.
- Key: phrygian; the root and the flat second are nearly all the pitch there is.
- Tonal centre: the kick. Everything else is rhythm with a colour.
- Elements: clipped short kick, a dense distorted percussion loop, offbeat bass or a kick tail, hats and clap, one struck metal sound.
- The one thing that carries it: the loop. A one or two bar figure of rim and toms, driven hard, that never stops; its filter and drive are the whole story.

**Sounds:** the fastest way is the box `schranz-150` (F phrygian, 150; tracks kick, loop, tops, metal, bass): its loop has its
own drive and filter. Load it and start pattern 1; pattern 2 is the variation, pattern 6 the break (8 bars, let it run four
times for 32) and pattern 5 the drop. Built from streams:
drum block on stream 1; bass block on `erz/5` with `werk:baukasten/lowline-driven-offbeat`, 3 to 6 dB under the drums; loop
block on `erz/6` with `werk:baukasten/drums-909-hard-industrial`, 6 to 9 dB under; metal block on `erz/7` with
`werk:baukasten/percussion-metallic-metallic-percussion`, 10 to 12 dB under. The loop has its own stream so that it can be
driven and filtered without touching the kick.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 [~ cp [~ cp] [cp cp cp cp]]>").velocity(0.8),
  s("[~ oh]*4").velocity(0.6),
  s("hh*16").velocity("[0.35 0.2 0.7 0.25]*4")
)
```

```strudel
// key: F:phrygian
// bars: 8
// the loop on a drum graph; the numbers are its drums, not a tune: 37 rim, 41 low tom, 48 high tom
stack(
  note("<[~ 37 ~ ~ ~ 37 ~ 37 ~ 37 ~ ~ 37 ~ ~ 37]!3 [~ 37 ~ ~ ~ 37 ~ 37 ~ 37 ~ ~ 37 ~ 37 37] [~ 37 ~ ~ ~ 37 ~ 37 ~ 37 ~ ~ 37 ~ ~ 37]!3 [~ 37 ~ 37 ~ 37 ~ 37 ~ 37 ~ 37 37 37 37 37]>").velocity("0.5 0.6 0.5 0.9"),
  note("<[~ ~ ~ 41 ~ ~ 48 ~ ~ ~ ~ 41 ~ 41 ~ ~]!7 [~ ~ ~ 41 ~ ~ 48 ~ ~ ~ 41 41 48 48 41 41]>").velocity(0.85)
).swingBy(0.04, 8)
```

```strudel
// key: F:phrygian
// bars: 8
// offbeat bass on the root, never on a kick; the flat second only as a turn at the phrase end
n("<[~ 0]*4!3 [~ 0 ~ 0 ~ 0 ~ 1] [~ 0]*4!3 [~ 0 ~ 0 ~ 1 ~ 1]>").scale("F1:phrygian").clip(0.45)
```

```strudel
// key: F:phrygian
// seam-ok
// struck metal: two hits in every twelve sixteenths, so it turns against the four and comes round after 3 bars.
// The preset does not follow the note; its pitch is the Tune knob.
note("[41 ~ ~ ~ ~ ~ ~ 41 ~ ~ ~ ~]*4").slow(3).velocity(0.8)
```

```strudel
// kit
// bars: 8
// the roll: bars 25 to 32 of the break, kick in quarters first, then claps alone
stack(
  s("<bd*4!4 ~!4>"),
  s("<cp*4!4 cp*8!2 cp*16 [cp*4 cp*4 cp*4 ~]>").velocity("<0.6 0.6 0.65 0.65 0.7 0.75 0.85 0.95>")
)
```

**Why it works:** the kick gives four fixed pushes and the loop fills the gaps with accents that fall at other places, so the
feet keep the beat while the upper body follows the loop. Nothing asks to be listened to; the pressure comes from density that
stays the same while its colour moves. The metal does not fit the bar, so it lands somewhere else each time and marks three-bar
turns under the eight. Bar 4 closes the rim figure with a double, bar 8 runs the toms and rim into the next downbeat.

**Vary:** harder is more drive on the loop, not more parts. A kick and tail in one voice:
`werk:baukasten/rumble-kick-schranz-gallop` or `werk:baukasten/rumble-kick-schranz-clip` on `erz/5`, set up as in G5 (the bass
and the kick of the drum stack go). A second box: `schranz-147` (G phrygian; kick, press, hats, anvil, bass).

**Keep it moving:**

- Every 8 bars: the written rim run; one mute or unmute of the metal.
- Every 16 bars: the loop's filter from one position to another and hold; or the clap out for 8 and back on a one.
- Every 32 bars: swap the loop figure for a second one (move two rim hits, keep the toms), or take the hats away so the loop stands naked for 8.

**Break and drop (bar plan):**

- Bars 1 to 8: kick stays, bass out, loop high-passed. Tension without losing the step.
- Bars 9 to 24: kick out, loop and metal alone, the filter moving slowly down, then up.
- Bars 25 to 32: the roll block; kick in quarters under a closed low-pass (`erz/1/filter` -0.4) for four bars, then claps alone and the last beat silent.
- Drop, bar 1: everything back at once, filters open, no new part.

**Knob moves:**

- Loop on stream 6: drive `erz/6/bk/7`, its DJ filter `erz/6/bk/8` (0.5 is open, above it is high-pass). Start a little above 0.5 so that the low tom leaves the kick alone; 0.7 in the break, back on the drop.
- Metal on stream 7: decay `erz/7/bk/2` 0.22, room `erz/7/bk/3` 0.08, drive `erz/7/bk/4` 0.85, as the box `schranz-147` sets them. At the preset's own middle values it is a cowbell and sounds like a demo.
- Box `schranz-150`: loop DJ filter `maschine {aktion: "live", platz: 1, spur: 2, param: "k8", wert: 0.7, takte: 32}` and back to 0.5 on the drop; loop drive `param: "k7"`; bass cutoff `param: "k9"` on track 5.
- Box `schranz-147`: kick decay `param: "k2"` on track 1 is the weight, press drive `param: "k7"` on track 2, bass cutoff `param: "k1"` on track 5.

**Mix in, mix out:** bring the loop in first, high-passed, over the track that runs; then take over kick and low end in one move
on a phrase line. Never two kicks and two loops at once for longer than 16 bars. Out: thin the loop to the rim, hand over the kick.

**Check:** `mischung` with `ziel` `techno` (the nearest curve): the peak stays under the ceiling while the loudness rises with
drive; if `peak_db` climbs, lower the fader, not the drive. Count onsets: the loop may be dense, the metal and hats must leave holes.

**Pitfall:** a second melodic idea. Also: distortion on kick, loop and bass at once turns into one grey noise; keep one of the
three clean. A bass note on a kick step smears the clip.

Source: the factory boxes `schranz-147` and `schranz-150` and own judgement; the patterns are not judged by ear yet.

More: `rhythm.md` R16 before you add a layer, `motion.md` M38 for filter figures, `arrangement.md` A9 and A10.

Studio stock (generated): section "schranz" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G26: Rave and hoover

**When:** "rave", "hoover", "old school rave", "sirens", "that big ugly sweep", a hard track that wants one loud signal.

- Tempo: usually 140 to 150 BPM.
- Swing: straight (0). Hats may take 0.05.
- Key: minor or phrygian; one or two notes. No happy chords.
- Tonal centre: the kick and bass; the hoover or stab is a call on top of them.
- Elements: kick, clap, open hat, offbeat bass, one hoover, one chord stab, a riser or siren before the drop.
- The one thing that carries it: the signal that answers. The hoover sounds in two bars of eight, so every entry hits.

**Sounds:** drum block on stream 1. Bass block on `erz/5` with `werk:baukasten/lowline-driven-offbeat`, 3 to 6 dB under the
drums. Hoover block on `erz/6` with `werk:baukasten/synth-mono-hoover-growl`, stab block on `erz/7` with
`werk:baukasten/stab-rave`, both 8 to 10 dB under.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 [cp cp cp*2 cp*4]>").velocity(0.85),
  s("[~ oh]*4").velocity(0.7),
  s("<hh*16!7 ~>").velocity("[0.4 0.25 0.7 0.3]*4")
)
```

```strudel
// key: F:phrygian
// bars: 8
// offbeat bass, never on a kick
n("<[~ 0]*4!7 [~ 0 ~ 0 ~ 1 ~ 1]>").scale("F1:phrygian").clip(0.6)
```

```strudel
// key: F:phrygian
// bars: 8
// the hoover: bars 4 and 8 only, late in the bar; each entry scoops up an octave
n("<~ ~ ~ [~@4 -7 0@3] ~ ~ ~ [~@4 -7 0 1@2]>").scale("F3:phrygian").clip(1.0)
```

```strudel
// key: F:phrygian
// bars: 8
// one key, the stab graph makes the chord; off the kick, and silent where the hoover speaks
n("<[~ ~ 0 ~ ~ ~ ~ ~ ~ ~ 0 ~ ~ ~ ~ ~]!3 ~ [~ ~ 0 ~ ~ 0 ~ ~ ~ ~ 0 ~ ~ 0 ~ 0]!3 ~>").scale("F3:phrygian").clip(0.6).velocity(0.8)
```

```strudel
// kit
// bars: 8
// the roll: bars 25 to 32 of the break, the claps double every two bars; the last beat is empty
s("<cp*2!2 cp*4!2 cp*8!2 cp*16 [cp*4 cp*4 cp*4 ~]>").velocity("<0.45 0.5 0.55 0.6 0.65 0.7 0.8 0.9>")
```

**Why it works:** the floor never changes, so the signal can be as loud and ugly as it likes without losing the dancers. The
hoover scoops into one note and holds it: the ear takes the movement of the sound as the event, no melody needed. The stab
sits on the offbeat and pushes into the next kick, and it steps aside for the hoover.

**Vary:** a siren instead of the hoover with `werk:baukasten/synth-mono-mono-siren-rise` or `werk:baukasten/dub-siren-spin-up`;
the falling stab `werk:baukasten/stab-rave-fall`. The box `voices-hard-142` (G phrygian) holds kick, hats, ride and stab; its
main pattern is stab only, the patterns `variation` and `drop` bring the track named hoover (it loads a siren preset), `build`
and `break` bring the dub siren.

**Keep it moving:**

- Every 8 bars: the written hoover answer and stab push; move one stab hit by a step.
- Every 16 bars: hoover or stab, not both: one of them rests for the whole block.
- Every 32 bars: change the chord of the stab, or the hoover's last note; bring the other signal in.

**Break and drop (bar plan):**

- Bars 1 to 8: kick and bass out, stab alone with the echo open.
- Bars 9 to 16: hoover holds one long note every two bars, filter opening.
- Bars 17 to 24: clap in quarters, siren once.
- Bars 25 to 32: the roll block, riser.
- Drop, bar 1: kick, bass and the hoover on the one. Then the written block again: the hoover rests until bar 4.

**Knob moves:**

- Hoover on stream 6: cutoff `erz/6/bk/1` from 0.35 to 0.75 over 16 bars, never fully open; resonance `erz/6/bk/2`, glide `erz/6/bk/7`, drive `erz/6/bk/6`.
- Stab on stream 7: chord `erz/7/bk/1` (0 minor, 0.75 fifth, 0.875 fourths), echo `erz/7/bk/6` up on the last stab of a phrase, pitch fall `erz/7/bk/16`.
- Box `voices-hard-142`: stab chord `param: "k1"` and cutoff `param: "k2"` on track 4, rumble level `param: "k5"` on track 1.

**Mix in, mix out:** tease the signal over the running track once, one hit in 16 bars, high-passed; two phrases later the kick
and bass change hands. Out: the signal leaves first, so the next track meets a clean floor.

**Check:** `spektrum` while the hoover sounds: it must not cover the clap. `pegel`: the signal's strip below the kick's.

**Pitfall:** a hoover tune. More than two notes turns it into a fanfare and the human hears cheese. A hoover in every bar is
furniture after a minute (`motion.md` M19). A hoover written low sits on the bass and the kick: keep it at F3.

Source: the factory box `voices-hard-142`, the rave stab and hoover presets and own judgement; not judged by ear yet.

More: `arrangement.md` A11 for risers, `sound.md` for the instruments, `motion.md` M19 and M35.

Studio stock (generated): section "rave" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G27: Hypnotic techno, rolling

**When:** "hypnotic", "rolling", "tunnel", "minimal but it must push", "one thing that turns".

- Tempo: usually 128 to 136 BPM.
- Swing: kick straight; hats and percussion 0.03 to 0.08, the figure straight.
- Key: minor or phrygian; a figure of one to three notes.
- Tonal centre: the kick and the figure.
- Elements: soft firm kick, short sub between the kicks, one figure, quiet hats with moving accents, one percussion wheel.
- The one thing that carries it: the figure, unchanged in its notes, while its filter and length move so slowly that nobody sees it happen.

**Sounds:** drum block on stream 1. Sub block on `erz/5` with `werk:baukasten/lowline-still-sine`, 3 to 6 dB under the drums.
Figure block on `erz/6` with `werk:baukasten/synth-mono-hypnotic-drop`, 6 to 9 dB under.

**Play:**

```strudel
// kit
// seam-ok
// the rim is the wheel: every six sixteenths, so it comes round after 3 bars against the 8 of the hats
stack(
  s("bd*4"),
  s("[~ oh]*4").velocity(0.45),
  s("hh*16").velocity("<[0.55 0.3 0.8 0.3]*4!7 [0.3 0.55 0.3 0.8]*4>").swingBy(0.05, 8),
  s("[~ ~ ~ rim ~ ~]*8").slow(3).velocity(0.5)
)
```

```strudel
// key: F:phrygian
// bars: 8
// the sub: one short note after each kick, an extra push into the phrase line
n("<[~ 0 ~ ~]*4!7 [~ 0 ~ ~ ~ 0 ~ ~ ~ 0 ~ ~ ~ 0 ~ 0]>").scale("F1:phrygian").clip(0.8)
```

```strudel
// key: F:phrygian
// bars: 8
// the figure: hits three sixteenths apart against the four, one note differs in bar 8
n("<[0 ~ ~ 0 ~ ~ 3 ~ ~ 0 ~ ~ 0 ~ ~ ~]!7 [0 ~ ~ 0 ~ ~ 3 ~ ~ 0 ~ ~ 1 ~ ~ ~]>").scale("F2:phrygian").clip("<0.5!4 0.65!4>").velocity("[1 0.6 0.75 0.6]*4")
```

```strudel
// kit
// bars: 8
// bars 25 to 32 of the break: the hats come back with rising accents, no roll; the last two bars are empty
s("<hh*16!6 ~!2>").velocity("<0.2 0.3 0.4 0.5 0.6 0.7 0.7 0.7>")
```

**Why it works:** the hips lock on kick and sub, which alternate; the figure falls on other places of the beat in every
group, and the rim wheel passes it at its own length, so the two meet differently for three bars. Because the notes hold still,
the smallest move of the filter is heard.

**Vary:** the box `hypnotic-129` (G minor; kick, hats, percussion, sub, figure) or `hypnotic-132-fm` (F minor; kick, hats, tom,
sub, sequence). The kick with its own tail: `werk:baukasten/rumble-kick-hypnotic-roll` on `erz/5` instead of the sub, set
`erz/5/bk/23` to 1 (Follow note on), send `note("f1*4")` to stream 5 and take `s("bd*4")` out of the drum stack. A stab
instead of the figure: `werk:baukasten/stab-hypnotic-fourths`.

**Keep it moving:**

- Every 8 bars: the written note and length change; one knob step of 0.03 on the figure.
- Every 16 bars: one percussion layer in or out; turn the direction of the filter ride.
- Every 32 bars: take the figure's accent to another step, or give the wheel another drum (`lt` for `rim`). The notes stay.

**Break and drop (bar plan):**

- Bars 1 to 8: sub out. The figure and the hats keep turning.
- Bars 9 to 24: kick out. Only the figure, its echo and cutoff slowly opening.
- Bars 25 to 32: the fourth block on the drum stream; no roll, no riser, bars 31 and 32 the figure alone.
- Drop, bar 1: kick and sub on the one, the figure where its filter arrived; over the next 16 bars it closes again.

**Knob moves:**

- Figure on `synth-mono` at stream 6: cutoff `erz/6/bk/1` from 0.35 to 0.55 over 32 bars, resonance `erz/6/bk/2` just before a change, decay `erz/6/bk/4`.
- Rumble kick on stream 5: rumble level `erz/5/bk/5`, rumble tone `erz/5/bk/6`.
- Box `hypnotic-129`: figure cutoff `param: "k9"` and resonance `param: "k10"` on track 5, open hat decay `param: "k6"` on track 2. Box `hypnotic-132-fm`: sequence cutoff `param: "k1"` and echo mix `param: "k57"` on track 5.

**Mix in, mix out:** the longest blends of all: 32 to 64 bars. The new figure comes in low-passed under the old one, the low end
changes hands once, on a phrase line, and the old figure fades behind (`motion.md` M18). No crash, no roll.

**Check:** play 16 bars without touching anything: if nothing seems to move, one filter lane; if the change is noticed as a
change, it was too big.

**Pitfall:** a second figure. A lead. A fill every 8 bars. Also level rides instead of sound moves.

Source: the factory boxes `hypnotic-129` and `hypnotic-132-fm` and own judgement; the patterns are not judged by ear yet.

More: `sequences.md` for figures against the beat, `motion.md` M12, M18 and M20, `rhythm.md` R32 for drift on the hats.

Studio stock (generated): section "hypnotic" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G28: Acid with one figure

**When:** "acid" in the hard sense: "one line", "let the filter do it", "303 that stays", not a playful tune.

- Tempo: usually 134 to 142 BPM.
- Swing: straight (0).
- Key: phrygian or minor; root, octave and flat second.
- Tonal centre: the line, over a plain kick.
- Elements: round kick tuned to the key, clap and hats as a frame, one acid line, a dry rim.
- The one thing that carries it: one bar of sixteenths, written once and never changed; cutoff, resonance, decay and accent are the arrangement.

**Sounds:** drum block on stream 1. Line blocks on `erz/6` with `werk:baukasten/rawline-stimme-acid-mid`, 3 to 6 dB under the
drums while the filter is closed; lower as it opens.

**Play:**

```strudel
// key: F:phrygian
// bars: 1
// the figure: write it once, then keep your hands off the notes; the long notes slide into the next one
n("0 0 7 0 ~ 0 1 0 0 ~ 7 0 0 8 ~ 1").scale("F2:phrygian").velocity("1 0.45 0.55 0.45 0.45 0.45 0.95 0.45 0.45 0.45 0.55 0.45 1 0.6 0.45 0.9").clip("0.5 0.5 1.1 0.5 0.5 0.5 1.1 0.5 0.5 0.5 1.1 0.5 0.5 0.5 0.5 1.1")
```

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 [~ cp ~ [cp cp]]>").velocity(0.7),
  s("[~ oh]*4").velocity(0.6),
  s("~ ~ ~ rim ~ ~ rim ~ ~ ~ rim ~ ~ ~ rim ~").velocity(0.45)
)
```

```strudel
// key: F:phrygian
// bars: 1
// the same figure with holes, for the way in and for the break: the accented notes only
n("0 ~ ~ ~ ~ ~ 1 ~ ~ ~ ~ ~ 0 ~ ~ 1").scale("F2:phrygian").velocity("1 0.45 0.45 0.45 0.45 0.45 0.95 0.45 0.45 0.45 0.45 0.45 1 0.45 0.45 0.9").clip(0.6)
```

```strudel
// kit
// bars: 8
// the roll: bars 25 to 32 of the break, claps first, snare in the last two; the last beat belongs to the line
s("<cp*4!3 cp*8!3 sd*8 [sd*4 sd*4 sd*4 ~]>").velocity("<0.4 0.45 0.5 0.55 0.6 0.65 0.75 0.85>")
```

**Why it works:** after eight bars the body knows the line and stops listening to notes; from then on every turn of the filter
is an event. Accents and the few long notes make the line syncopated against the kick. The kick is plain so the line can be wild.

**Vary:** the sound: `werk:baukasten/rawline-filter-story` (closed, long story), `werk:baukasten/rawline-accent-whip`,
`werk:baukasten/rawline-scream-155` for the peak, `werk:baukasten/rawline-square-stomp`. A real slide is a cell of a groove
machine (`machines.md` N1); on a stream the overlapping notes are only the stand-in. Ready boxes: `acid-138-rawline` (A
phrygian, RAWLINE voice) and `acid-136-rb338` (G phrygian, two 303 units). Bass: the line is the bass; on every kick step it
ducks (`duck/tiefe` -6 to -9) and it gets no sub under it.

**Keep it moving:**

- Every 8 bars: cutoff one step up or down; the written clap double.
- Every 16 bars: a second knob takes over (resonance, then decay, then accent) while the first holds.
- Every 32 bars: drop the hats for 8, or drop the kick for 2 and leave the line. The notes stay the same for the whole track.

**Break and drop (bar plan):**

- Bars 1 to 8: kick out, the thinned figure, cutoff low.
- Bars 9 to 24: the full figure returns without drums, cutoff and resonance rising.
- Bars 25 to 32: the roll block, decay longer.
- Drop, bar 1: kick on the one, cutoff where it arrived; 8 bars later close it a third of the way.

**Knob moves:**

- Line on `rawline-stimme` at stream 6: cutoff `erz/6/bk/9`, resonance `erz/6/bk/10`, env mod `erz/6/bk/3`, decay `erz/6/bk/4`, accent `erz/6/bk/5`. The long ride: cutoff from 0.1 to 0.5 over 32 bars (`takte: 32`). One `regler {griffe: [...]}` moves two knobs on the same bar line.
- Box `acid-138-rawline`: `param: "k9"` (cutoff), `"k10"` (resonance), `"k5"` (accent) on track 3.
- Box `acid-136-rb338`: `param: "cutoff"`, `"resonanz"`, `"accent"` on track 3.

**Mix in, mix out:** the line comes in closed (cutoff low) under the running drums and is hardly heard; open it over 32 bars and
take the low end over at the end of them. Out: close it slowly until only the accents tick through, then swap kicks.

**Check:** `spektrum` while the cutoff moves: the energy travels. `pegel`: an open filter with resonance is much louder; pull
the fader as you open.

**Pitfall:** changing notes because the knobs feel exhausted. Octave jumps everywhere, long slides, major intervals: that is
playful acid, which the human does not want. A cutoff ridden fully open for minutes is a whistle. A snare roll every eight bars
spends the roll the drop needs.

Source: the factory boxes `acid-138-rawline` and `acid-136-rb338`, the RAWLINE presets and own judgement; not judged by ear yet.

More: `machines.md` N1 for slide and accent lanes, `bass.md` B7, `motion.md` M20 and M30.

Studio stock (generated): section "acid" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).
