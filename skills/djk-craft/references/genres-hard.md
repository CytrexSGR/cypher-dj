# Genres, the hard side: hard techno, schranz, rave and hoover, hypnotic, one-figure acid

The same kind of card as in `genres.md`, for the styles where pressure is the point. The rule for all of them: move the body,
few elements, each with a job. Breaks differ by style: today's hard techno and rave take 32 bars and a drop; schranz, hardgroove and
hypnotic have no long break, and the one-figure acid card keeps its break short. Read `motion.md` with any of these, and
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
stream by the amount in the **Sounds** line. These are starting values of our own, not judged by ear.

## G5: Hard techno and hardgroove

**When:** "hard", "driving", "peak time", "hard tech", "rumble". For "groove", "funky", "swung" take the hardgroove part below; do not mix the two.

- Tempo: today's wave 145 to 160 BPM, the measured median of the genre is about 146. Speed is not hardness.
- Swing: straight (0), no shuffle.
- Key: mostly minor, very little harmony; stabs, an acid line or a siren instead of chords.
- Elements: heavy kick with rumble, clap on 2 and 4, offbeat hat with ghosts, ride as switch, two to four percussion loops with their own roles, a short stab.
- The one thing that carries it: the kick is the lead, and it brings its own low end.

**Where the weight comes from:** kick body plus a high-passed click on top; drive in two or three small stages (soft, then hard
clip), compression a few dB and parallel. The rumble is the kick's own reverb (1 to 4 s), low-passed at 150 to 400 Hz,
distorted and ducked by the kick: it is the bass, its fundamental around 80 to 100 Hz. Mono below 120 Hz, loops high-passed at
150 to 300 Hz. Contrast: strip the arrangement bare before a section, and leave one part dry.

**Sounds:** drum block on stream 1. Best low end: `werk:baukasten/rumble-kick-hard-tech` on `erz/5`, `erz/5/bk/23` to 1 (Follow
note on), `note("f1*4")` to stream 5, `s("bd*4")` out of the drum stack, no rumble block. Stand-in: the rumble block on `erz/5`
with `werk:baukasten/lowline-stimme-accent-bass`, 3 to 6 dB under. Riff on `erz/7` with `werk:baukasten/stab-offbeat-hard`, 6 to
9 dB under.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 [~ cp [cp cp] [cp*2 cp*4]]>").velocity("<0.9 0.75 0.85 0.75>"),
  s("<[~ oh]*4!7 [~ oh ~ oh ~ oh ~ ~]>").velocity("0.7 0.55"),
  s("<rim(5,16,2)!3 rim(7,16,2) rim(5,16,2)!4>").velocity(0.6),
  s("<~!4 [~ rd]*4!4>").velocity(0.5)
)
```

```strudel
// key: F:phrygian
// bars: 8
// stand-in rumble: offbeat eighths only, never on a kick
n("<[~ 0]*4!7 [~ 0 ~ 0 ~ 0 ~ ~]>").scale("F1:phrygian").clip(0.55)
```

```strudel
// key: F:phrygian
// bars: 8
// the riff, own judgement: two notes a semitone apart, never on a kick
n("<[~ ~ ~ 0 ~ ~ 1 ~]*2!3 [~ ~ ~ 0 ~ ~ 1 ~ ~ 0 ~ ~ ~ 1 ~ 1] [~ ~ ~ 0 ~ ~ 1 ~]*2!3 [~ ~ ~ 0 ~ ~ 1 ~ ~ 0 ~ 0 ~ 1 1 0]>").scale("F3:phrygian").clip(0.3)
```

```strudel
// kit
// bars: 8
// the roll: bars 25 to 32 of the break, quarters, eighths, then 16ths; the last beat is empty
s("<cp*4!3 cp*8!3 sd*16 [sd*4 sd*4 sd*4 ~]>").velocity("<0.45 0.5 0.55 0.6 0.65 0.7 0.8 0.9>")
```

**Why it works:** kick and rumble alternate, so the low end pushes on every beat and between them without two sounds sharing a
step. The riff falls beside the kick and gives tension without a melody.

**Vary:** build by adding the riff, then a second percussion layer; break by cutting the rumble first, then the kick.

**Keep it moving:**

- Every 8 bars: the written rim shift and roll; cells of eight that mutate a little.
- Every 16 bars: a single mute or a single comeback, never both.
- Every 32 bars: a second version of the riff, or ride for open hat; ride the riff's filter upward and pull it down for the break.

**Break and drop (bar plan):** the long break with a roll is today's peak-time form; the old school takes a few short ones.

- Bars 1 to 8: rumble out, kick stays, riff low-passed. Bars 9 to 24: kick out, the riff's filter opens.
- Bars 25 to 32: the roll block, high-pass rising on the riff.
- Drop, bar 1: everything together. Nothing new for 8 bars.

**Knob moves:**

- Riff on `stab` at stream 7: chord `erz/7/bk/1` (0.75 is a fifth, 0.875 fourths), cutoff `erz/7/bk/2` from 0.3 to 0.7 over the break, decay `erz/7/bk/5`.
- Rumble kick: rumble level `erz/5/bk/5` (0.15 in the break), tone `erz/5/bk/6`, drive `erz/5/bk/3` in steps of 0.05.
- Box `hard-tech-155` (F# phrygian): rumble cutoff `param: "k9"` on track 2, stab cutoff `param: "k1"` on track 4. Box `hard-techno-143` (G phrygian): loop filter `param: "k8"` on track 2.

**Mix in, mix out:** short, 8 to 16 bars. Come in with percussion, low end killed (`erz/<n>/kill/tief` 1), then swap the low end
in one call (`regler {griffe: [...]}`, `ab: "takt"`) and cut the old low end early.

**Check:** `mischung` with `ziel` `techno`: `peak_db` below 0, `lufs_s` steady. The rumble starts after the kick hit, not on top.

**Pitfall (the soft imitation):** a bass beside the rumble or two kicks (one owner of the low end); everything distorted
equally; distortion before the filter; loudness or tempo instead of weight; a melody on the kick or a reverse bass (that is
hardstyle); no contrast.

### Hardgroove, a different style

Swung, percussion-led, funky: a dry tight kick and **no rumble**. 135 to 145 BPM (classic 130 to 140); much faster and the swing
smears. Swing 0.06 to 0.16 on hats, rim and percussion, the same on all, the kick never. The percussion is the melody: one
or two loops of 1 or 2 bars with a conga or tom in front, ghost notes audible. The kick (30 to 80 Hz, short) owns the sub; a
mid bass plays short notes between the kicks. Lead percussion near the kick's level, the rest a few dB under; a short
minor seventh stab or vocal chop may sit on top. Kick on `bd`, conga on `erz/6` with `werk:baukasten/percussion-conga-conga`
(knob 5 "Key follow" to 1), bass on `erz/5` with `werk:baukasten/bass-pluck-pluck`.

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 [~ cp [cp cp] cp]>"),
  s("[~ oh]*4").velocity(0.5),
  s("<rim(5,16,2)!7 rim(7,16,2)>").velocity(0.6).swingBy(0.12, 8),
  s("hh*16").velocity("[0.5 0.3 0.9 0.4]*4").swingBy(0.12, 8)
)
```

```strudel
// key: F:minor
// bars: 1
// the lead conga, two pitches, own judgement
n("~ ~ 0 ~ ~ 0 ~ ~ 0 ~ ~ 4 ~ ~ 0 ~").scale("F3:minor").velocity("0.5 0.5 0.7 0.5 0.5 0.8 0.5 0.5 0.6 0.5 0.5 1 0.5 0.5 0.7 0.5").swingBy(0.12, 8)
```

```strudel
// key: F:minor
// bars: 1
// short bass between the kicks, own judgement
n("~ ~ ~ 0 ~ 0 ~ ~ ~ ~ 0 ~ ~ 0 0 ~").scale("F2:minor").clip(0.5).swingBy(0.12, 8)
```

No long kick-out: at most 4 to 8 bars with stab muted and percussion high-passed while kick and conga go on; changes every 8 or
16 bars by mute and filter. Mistakes: a bongo sample on top of straight techno, a full loop with its own kick, all percussion at
one level, long reverbs, a squashed drum bus. Mix in with the percussion loop, swap the low end in one move.

Source (both parts): tempo data (Mixgraph), an article by Schunk (2026), interviews with Sara Landry (2021), Perc (2021) and Mark Broom,
producer guides (Darkground, Sample Agency, MusicRadar, Sinee). Ben Sims coined "hardgroove" in the mid-90s (hear "The Loops";
Jeff Mills, "Alarms"). Step patterns, dB figures, the bar plan and the low-end swap are own judgement, as are the factory boxes.

More: `bass.md` for kick and rumble, `rhythm.md` for swing and fills, `arrangement.md` for the build and the drop.

Studio stock (generated): section "hard techno" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G25: Schranz

**When:** "schranz", "hard loop techno", "grinding", "stomping", "harder, but not a melody".

- Tempo: not what makes it. First wave (1997 to 2000) 135 to 145 BPM, second wave (2001 to 2007) 140 to 160, today 150 to 165. A
  soft track does not become schranz by going faster.
- Swing: straight (0). Swing and funk in the percussion make it hardgroove (G5).
- Key: next to none. No melody and no pads. The rumble sits on the root (about 80 to 100 Hz: E2, F2, G2); a flat second is a colour at most.
- Tonal centre: the kick. Everything below 200 Hz has to fit it.
- Elements: a clipped kick **whose own distorted tail is the bass** (one system, not a kick plus a bassline), two to four distorted
  percussion loops, a 909 ride as the energy switch, a clap at most.
- The one thing that carries it: the loops, each with a job of its own (one percussive, one noisy and wide, one short and crushed).
  Two loops with the same job: mute one. They never stop; roles coming and going, filter and drive are the whole story.

**Sounds:** the fastest way is the box `schranz-150` (F phrygian, 150; tracks kick, loop, tops, metal, bass): its loop has its
own drive and filter. Load it and start pattern 1; pattern 2 is the variation, pattern 6 the break (8 bars, let it run four
times only for the modern kind with a big break) and pattern 5 the drop. Built from streams: the low end first, kick and rumble in
one voice, `werk:baukasten/rumble-kick-schranz-clip` or `werk:baukasten/rumble-kick-schranz-gallop` on `erz/5`, set up as in G5
(the kick of the drum stack goes, and there is no bass block). Loop block A on `erz/6` with
`werk:baukasten/drums-909-hard-industrial`, loop block B on `erz/7` or as a percussion loop in the loop player. Start the loops
6 to 9 dB under the kick and bring them up until they push; no source gives a figure, so read `pegel` and let the ear decide.
High-pass every loop at 150 to 300 Hz and duck it from the kick. The loops have their own streams so that they can be driven and
filtered without touching the kick.

**Play:**

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 [~ cp [~ cp] [cp cp cp cp]]>").velocity(0.8),
  s("[~ rd]*4").velocity(0.6)
)
```

The ride is the switch: in for a section, out for the next. Dense 16th hats on top of the loops only fill their holes.

```strudel
// key: F:phrygian
// bars: 8
// loop A, on a drum graph; the numbers are its drums, not a tune: 37 rim, 41 low tom, 48 high tom
stack(
  note("<[~ 37 ~ ~ ~ 37 ~ 37 ~ 37 ~ ~ 37 ~ ~ 37]!3 [~ 37 ~ ~ ~ 37 ~ 37 ~ 37 ~ ~ 37 ~ 37 37] [~ 37 ~ ~ ~ 37 ~ 37 ~ 37 ~ ~ 37 ~ ~ 37]!3 [~ 37 ~ 37 ~ 37 ~ 37 ~ 37 ~ 37 37 37 37 37]>").velocity("0.5 0.6 0.5 0.9"),
  note("<[~ ~ ~ 41 ~ ~ 48 ~ ~ ~ ~ 41 ~ 41 ~ ~]!7 [~ ~ ~ 41 ~ ~ 48 ~ ~ ~ 41 41 48 48 41 41]>").velocity(0.85)
)
```

```strudel
// key: F:phrygian
// bars: 8
// loop B, the noisy one: denser, quieter, no toms; 42 closed hat, 39 clap. It comes in second and leaves first
note("<[42 ~ 42 42 ~ 42 42 ~ 42 ~ 42 42 ~ 42 42 ~]!7 [42 ~ 42 42 ~ 42 42 ~ 42 39 42 42 39 42 39 39]>").velocity("0.7 0.45 0.6 0.5")
```

```strudel
// key: F:phrygian
// bars: 8
// only when no rumble kick is loaded: an offbeat bass on the root, never on a kick. A running bassline exists in the style, but behind the loops
n("<[~ 0]*4!3 [~ 0 ~ 0 ~ 0 ~ 1] [~ 0]*4!3 [~ 0 ~ 0 ~ 1 ~ 1]>").scale("F1:phrygian").clip(0.45)
```

```strudel
// key: F:phrygian
// seam-ok
// optional, a studio habit and not part of the documented style: struck metal, two hits in every twelve sixteenths, so it turns against the four and comes round after 3 bars.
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

**Vary:** harder is more drive on the loops, not more parts, and drive in several small stages, not one big one. The modern kind
(since about 2021) allows one word, chopped, distorted and repeated, and one real build with a drop; the old kind has neither. A second box: `schranz-147` (G phrygian; kick, press, hats, anvil, bass).

**Keep it moving:**

- Every 8 bars: the written rim run; one mute or unmute of the metal.
- Every 16 bars: the loop's filter from one position to another and hold; or the clap out for 8 and back on a one.
- Every 32 bars: swap the loop figure for a second one (move two rim hits, keep the toms), or take the hats away so the loop stands naked for 8.

**64 bars instead of a break (own plan from the sources):**

- Bars 1 to 8: loops alone, high-passed at 300 to 500 Hz. Bars 9 to 16: kick and rumble in, loop A at full weight.
- Bars 17 to 24: ride in, loop B in. Bars 25 to 32: loop B closes slowly under a low-pass while its drive rises; **the kick stays**.
- Bars 33 to 40: filter open, a third loop. Bars 41 to 48: loop B, the third loop and the ride out; loop A and the kick go on.
- Bars 49 to 56: everything, the clap denser. Bars 57 to 64: kick and loop A only, loop A thinning upward for the mix.
- A stop is 2 to 4 bars, 8 at most: the kick goes, the loops keep pushing, the kick is back on a one. The tension comes from
  monotony, not from effects. (Sources disagree on breaks: one producer guide of the scene wants one in the middle of the track.)

**Knob moves:**

- Loop on stream 6: drive `erz/6/bk/7`, its DJ filter `erz/6/bk/8` (0.5 is open, above it is high-pass). Start a little above 0.5 so that the low tom leaves the kick alone; 0.7 in the break, back on the drop.
- Metal on stream 7: decay `erz/7/bk/2` 0.22, room `erz/7/bk/3` 0.08, drive `erz/7/bk/4` 0.85, as the box `schranz-147` sets them. At the preset's own middle values it is a cowbell and sounds like a demo.
- Box `schranz-150`: loop DJ filter `maschine {aktion: "live", platz: 1, spur: 2, param: "k8", wert: 0.7, takte: 32}` and back to 0.5 on the drop; loop drive `param: "k7"`; bass cutoff `param: "k9"` on track 5.
- Box `schranz-147`: kick decay `param: "k2"` on track 1 is the weight, press drive `param: "k7"` on track 2, bass cutoff `param: "k1"` on track 5.

**Mix in, mix out:** bring the loop in first, high-passed, over the track that runs; then take over kick and low end in one move
on a phrase line. Never two kicks and two loops at once for longer than 16 bars. Out: thin the loop to the rim, hand over the kick.

**Check:** `mischung` with `ziel` `techno` (the nearest curve): the peak stays under the ceiling while the loudness rises with
drive; if `peak_db` climbs, lower the fader, not the drive. Count onsets: the loop may be dense, the metal and hats must leave holes.

**Pitfall:** a melody at all. A pluck, a log drum figure, a walking bass or a 32-bar break makes it hard techno with a schranz loop on
top, and somebody who knows the style hears that at once: do not announce it as schranz. Reverb or stereo on the low end. Also: distortion on kick, loop and bass at once turns into one grey noise; keep one of the
three clean. A bass note on a kick step smears the clip.

Source: research of 2026-12-29 over interviews and producer guides (Elektron 2010 and The Music 2012 with Chris Liebing, who coined
the word; the USB forum's schranz howto; Sinee, Groove 2023 and 2026; Raveyard Sounds, Darkground and Sample Agency on production;
Beatport for tempi). Documented: rumble as bass, loops with roles, no melody, ride as switch, tempo ranges, high-pass and ducking.
Not documented anywhere: step patterns and dB relations; those and the 64-bar plan are own judgement, as are the factory boxes.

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

- Tempo: 125 to 136 BPM; documented examples around 133.
- Swing: kick straight; hats and percussion 0.03 to 0.08 (our own starting value), the figure straight.
- Key: mostly minor; a figure of one to three notes.
- Tonal centre: the kick and the figure.
- Elements: deep kick, short sub between the kicks, one figure, quiet hats with moving accents, one percussion wheel; usually no snare, no lead melody.
- The one thing that carries it: the figure, unchanged in its notes, while filter, decay and delay move so slowly that nobody sees it happen.

**Where the weight comes from:** kick and bass are one system: transient, body and a sub foundation, the kick tuned to the bass
line, no bass note on a kick step, ducking up to about 6 dB without audible pumping. Percussion has roles (two hats with
opposite envelopes, the rim never on a kick, random variation per hit). Drive and compression moderate and parallel: loud, not crushed.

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
// bars: 1
// the dip, own judgement: open hat and wheel gone, the kick stays
stack(s("bd*4"), s("hh*16").velocity("[0.55 0.3 0.8 0.3]*4").swingBy(0.05, 8))
```

**Why it works:** the hips lock on kick and sub, which alternate; the figure falls on other places of the beat in every
group, and the rim wheel passes it at its own length. Because the notes hold still, the smallest move of the filter is heard.

**Vary:** the box `hypnotic-129` (G minor; kick, hats, percussion, sub, figure) or `hypnotic-132-fm` (F minor; kick, hats, tom,
sub, sequence). The kick with its own tail: `werk:baukasten/rumble-kick-hypnotic-roll` on `erz/5` instead of the sub, set
`erz/5/bk/23` to 1 (Follow note on), send `note("f1*4")` to stream 5 and take `s("bd*4")` out of the drum stack. A stab
instead of the figure: `werk:baukasten/stab-hypnotic-fourths`.

**Keep it moving:**

- Every 8 bars: the written note and length change; one knob step of 0.03 on the figure.
- Every 16 bars: one percussion layer in or out; turn the direction of the filter ride.
- Every 32 bars: take the figure's accent to another step, or give the wheel another drum (`lt` for `rim`). The notes stay.

**Break and drop (bar plan):** there is no big break and no drop; the kick never goes.

- A dip of 2 to 4 bars: mute the sub, or play the fourth block, then bring it back on a phrase line. No roll, no riser.
- Or no dip at all: figure cutoff slowly up over 32 bars, then down again over 16.

**Knob moves:**

- Figure on `synth-mono` at stream 6: cutoff `erz/6/bk/1` from 0.35 to 0.5 over 32 bars, resonance `erz/6/bk/2` just before a change, decay `erz/6/bk/4`.
- Rumble kick on stream 5: rumble level `erz/5/bk/5`, rumble tone `erz/5/bk/6`.
- Box `hypnotic-129`: figure cutoff `param: "k9"` and resonance `param: "k10"` on track 5, open hat decay `param: "k6"` on track 2. Box `hypnotic-132-fm`: sequence cutoff `param: "k1"` and echo mix `param: "k57"` on track 5.

**Mix in, mix out:** long blends, 32 to 64 bars (own judgement). The new figure comes in low-passed under the old one, the low
end changes hands once, on a phrase line, and the old figure fades behind (`motion.md` M18). A third layer is never a new melody.

**Check:** play 16 bars without touching anything: if nothing seems to move, one filter lane; if the change is noticed as a
change, it was too big.

**Pitfall:** a kick without sub or out of tune; a gap between the kicks; a bass that becomes a second melody; percussion as
decoration; a second figure, lead or pad (one idea is enough); too clean; a 32-bar break; tempo as hardness.

Source: interviews with Mike Parker (the changes are in the low-pass filter; patterns in threes) and Rødhåd (kick pitched to
the bass line, added last), technique articles of Attack Magazine and Sinee. Hear Donato Dozzy, "Gol". Step patterns, levels
and bar counts are own judgement, as are the factory boxes; not judged by ear yet.

More: `sequences.md` for figures against the beat, `motion.md` M12, M18 and M20, `rhythm.md` R32 for drift on the hats.

Studio stock (generated): section "hypnotic" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G28: Acid with one figure

**When:** "acid" in the hard sense: "one line", "let the filter do it", "303 that stays", not a playful tune.

- Tempo: 140 to 148 BPM. Under 138 it turns into acid trance or acid house.
- Swing: straight (0); that is practice, no source states it as a rule.
- Key: minor; root, octave, one or two more intervals.
- Tonal centre: the line.
- Elements: hard dry 909 kick (no need to tune it to the key), clap on 2 and 4, offbeat hat, ride; one leading line, at most a second that answers.
- The one thing that carries it: one bar of sixteenths, written once; cutoff, resonance, decay and accent are the arrangement.

**Where the weight comes from:** the kick carries the low end, the line the mids, in front like a voice. Drive it, in stages;
overdrive is part of the style but does not replace a hard kick. The line is the bass: no sub under it, a low cut near 85 Hz,
ducking only where the ear wants punch. Resonance high (two thirds or more), cutoff low and opened slowly.

**Sounds:** drum block on stream 1. Line on `erz/6` with `werk:baukasten/rawline-stimme-acid-mid`; second line on `erz/7` with
`werk:baukasten/rawline-stimme-scream-accent`.
No source gives a level: the line stands clearly in front.

**Play:**

```strudel
// key: F:minor
// bars: 1
// the figure, own judgement: accents on steps 1, 5, 9 and 16, two slides
n("0 0 ~ 0 0 ~ 7 ~ 0 0 ~ 6 7 ~ 4 0").scale("F2:minor").velocity("1 0.45 0.45 0.45 1 0.45 0.45 0.45 1 0.45 0.45 0.45 0.45 0.45 0.45 1").clip("0.5 0.5 0.5 0.5 0.5 0.5 0.5 0.5 0.5 0.5 0.5 1.1 0.5 0.5 1.1 0.5")
```

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[~ cp ~ cp]!7 [~ cp ~ [cp cp]]>").velocity(0.7),
  s("[~ oh]*4").velocity(0.6),
  s("<~!4 [~ rd]*4!4>").velocity(0.45)
)
```

```strudel
// key: F:minor
// bars: 1
// the accents only: the way in, and an octave up (F3:minor) the answer of the second machine
n("0 ~ ~ ~ 0 ~ ~ ~ 0 ~ ~ ~ ~ ~ ~ 0").scale("F2:minor").velocity(0.9).clip(0.5)
```

**Why it works:** after eight bars the body knows the line and stops listening to notes; from then on every turn of the filter
is an event. The kick is plain so the line can be wild.

**Vary:** `werk:baukasten/rawline-filter-story`, `werk:baukasten/rawline-accent-whip`, `werk:baukasten/rawline-scream-155` for
the peak, `werk:baukasten/rawline-square-stomp`. A real slide is a cell of a groove machine (`machines.md` N1); on a stream
overlapping notes are only the stand-in. Boxes: `acid-138-rawline` (A phrygian) and `acid-136-rb338` (G phrygian, two 303 units; 136 BPM, raise the tempo).

**Keep it moving (played by hand, own plan; one knob leads, never three at once):**

- 16 bars: 1 to 4 cutoff only, nearly closed; 5 to 8 up in four small steps; 9 to 12 half open, resonance a notch up and back before it whistles; 13 to 16 cutoff closes by a third, accent knob up.
- 32 bars: then 17 to 24 touch nothing; 25 to 32 the big ride, cutoff and resonance nearly full with both hands, closed by a quarter in the last bar.
- 64 bars: 1 to 16 open to the middle; 17 to 32 peak, the second line joins; 33 to 48 close by a third, change the notes of steps 12 and 15; 49 to 56 up again, 57 to 64 close slowly. No more than those two notes.

**Two machines answering (own plan):**

- Role answer: B plays only the accents, an octave up, filter half closed; at the peak B opens while A closes by a third.
- Question and answer in 4 bars: A the full figure, then B a shorter variant (one slide less, an extra accent on step 15).
- Never: the same figure in the same register, both filters open, slides on both at the same spot.

**Break and drop (bar plan):** short, by our choice (London acid techno does use
breakdowns); the filter does the work, no roll is needed.

- 2 to 8 bars without kick, the line stays open or rides up.
- Drop: kick on the one, cutoff where it arrived; 8 bars later close it a third.

**Knob moves:**

- Line on `rawline-stimme` at stream 6: cutoff `erz/6/bk/9`, resonance `erz/6/bk/10`, env mod `erz/6/bk/3`, decay `erz/6/bk/4`, accent `erz/6/bk/5`. One `regler {griffe: [...]}` moves two knobs on the same bar line.
- Box `acid-138-rawline`: `param: "k9"` (cutoff), `"k10"` (resonance), `"k5"` (accent) on track 3.
- Box `acid-136-rb338`: `param: "cutoff"`, `"resonanz"`, `"accent"` on track 3.

**Mix in, mix out:** the line comes in closed under the running drums; open it over 16 to 32 bars. Out: close it until only the
accents tick through, then swap kicks.

**Check:** `spektrum` while the cutoff moves: the energy travels. `pegel`: an open filter with resonance is much louder; pull
the fader as you open.

**Pitfall:** changing notes because the knobs feel exhausted. Octave jumps everywhere, many slides, major intervals, more than
four accents a bar: that is playful acid. A cutoff fully open for minutes is a whistle.

Source: DJ Pierre (FADER, 2014), Roland's articles on accent and slide, the TB-303 owner's manual, Mixmag on overdrive,
interviews on London acid techno (Chris Liberator); Hardfloor for layered 303s. Patterns, bar plans and boxes are own
judgement; not judged by ear yet.

More: `machines.md` N1 for slide and accent lanes, `bass.md` B7, `motion.md` M20 and M30.

Studio stock (generated): section "acid" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).
