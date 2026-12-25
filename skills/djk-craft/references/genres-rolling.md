# Genres that roll: dub steppers, and tech house around 2000

Two cards in the form of `genres.md`. G13 there is roots dub at 60 to 90 BPM and G3 is dub techno; G23 here is the steppers
side of dub, the one a floor walks to. G19 there is tech house of today; G24 here is the faster, rawer, percussion-led kind of
about 1998 to 2010. Two kinds of blocks: `strudel` blocks go to a stream (`strudel {strom, code}`), `djk-muster` blocks are the
pattern text of a free groove box (`maschine {aktion: "text", platz, text}`); the comment line at the top of each names its
tracks in order.

## G23: Dub steppers

**When:** "steppers", "sound system", "dub with a kick on every beat", "heavier dub", or a dub mood inside a techno or drum and
bass set.

- Tempo: 136 to 145 BPM in the techno world (the roots reading is half of it, 68 to 72). At 170 the same feel is half time
  (G22 in `genres-broken.md`).
- Swing: kick, snare, offbeat hats and skank stay put; only the sixteenths between them lean, as quiet ghost hats on steps 4,
  8, 12 and 16 (`shuffle 54` in the box, `.swingBy(0.08, 8)` on a stream). A swing on offbeats alone moves nothing.
- Key: minor, G or A; one chord, sometimes two.
- Tonal centre: the bass. It carries the tune; the skank only answers.
- What moves the body: a kick on every beat that does not move, and a bass line long enough to sway against it.
- Elements: kick on 1, 5, 9, 13; snare or rim on 9; hats on the offbeats; a deep bass; a short chord on the offbeats; a siren
  as punctuation; echo as an instrument.
- The element that carries the track: the bass figure. Everything else may drop out around it.

**Play:**

```strudel
// kit
// bars: 4
// four kicks, rim on beat 3, offbeat hats with a leaning ghost after each, one quiet rim before the phrase turns
stack(
  s("bd*4").velocity(0.95),
  s("~ ~ ~ ~ ~ ~ ~ ~ rim ~ ~ ~ ~ ~ ~ ~").velocity(0.85),
  s("[~ ~ hh hh]*4").velocity("[0 0 0.45 0.2]*4").swingBy(0.08, 8),
  s("<~!3 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ rim rim]>").velocity(0.25),
  s("<~!3 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ oh ~]>").velocity(0.4)
)
```

```strudel
// key: G:minor
// bars: 4
// the bass: onsets on steps 2, 8, 12 and 14, never on a kick
n("<[~ 0@3 ~@3 4 ~@3 3@2 2@3]!3 [~ 0@3 ~@3 5 ~@3 4@2 3@3]>").scale("G1:minor").clip(0.95)
```

```strudel
// key: G:minor
// bars: 4
// the skank: short chords on the offbeats, Gm for three bars, Cm in the fourth
note("<[~ ~ [g3,bb3,d4] ~]*4 [~ ~ [g3,bb3,d4] ~]*4 [~ ~ [g3,bb3,d4] ~]*4 [~ ~ [c4,eb4,g4] ~]*4>").clip(0.2).velocity(0.6)
```

**The same in a free box.** The receipt of `neu` names the `spur_id` of each track:

```text
maschine {aktion: "neu", platz: 5, typ: "frei", spuren: ["bk:drums-909", "bk:synth-mono", "bk:stab", "bk:dub-siren"]}
presets_anwenden {id: "werk:baukasten/drums-909-berlin-techno", ziel: {art: "spur", spur_id: "<spur_id of track 1>"}}
presets_anwenden {id: "werk:baukasten/synth-mono-dnb-sub", ziel: {art: "spur", spur_id: "<spur_id of track 2>"}}
presets_anwenden {id: "werk:baukasten/stab-dub-chord", ziel: {art: "spur", spur_id: "<spur_id of track 3>"}}
presets_anwenden {id: "werk:baukasten/dub-siren-two-tone", ziel: {art: "spur", spur_id: "<spur_id of track 4>"}}
maschine {aktion: "kanal", platz: 5, ziel: "master", delay: -3, delay_fb: 0.5}
maschine {aktion: "kanal", platz: 5, ziel: 1, fader_db: 4}
maschine {aktion: "kanal", platz: 5, ziel: 2, fader_db: 3}
maschine {aktion: "kanal", platz: 5, ziel: 3, fader_db: 0, delay: -14}
maschine {aktion: "kanal", platz: 5, ziel: 4, fader_db: -2, delay: -18}
tempo {bpm: 140}
maschine {aktion: "text", platz: 5, text: <block 1, then 2, one call each>}
maschine {aktion: "start", platz: 5, muster: 1}
```

Only the skank and the siren feed the box's echo: kick and bass stay dry without a further step.

```djk-muster
; spuren: bk bk bk bk
; 4 bars: kit (kick, rim, hats with leaning ghosts), sub, the skank on every offbeat
muster 1 4bar
spur 1  shuffle 54
noten kick 36  1/16  x... x... x... x... | x... x... x... x... | x... x... x... x... | x... x... x... x...
werte vel@kick  1/16  96 . . . 90 . . . 96 . . . 90 . . . | 96 . . . 90 . . . 96 . . . 90 . . . | 96 . . . 90 . . . 96 . . . 90 . . . | 96 . . . 90 . . . 96 . . . 90 . . .
noten rim 37  1/16  .... .... x... .... | .... .... x... .... | .... .... x... .... | .... .... x... ..oo
werte vel@rim  1/16  . . . . . . . . 92 . . . . . . . | . . . . . . . . 92 . . . . . . . | . . . . . . . . 92 . . . . . . . | . . . . . . . . 92 . . . . . 28 36
noten hat 42  1/16  ..xx ..xx ..xx ..xx | ..xx ..xx ..xx ..xx | ..xx ..xx ..xx ..xx | ..xx ..xx ..xx ..xx
werte vel@hat  1/16  . . 64 28 . . 56 28 . . 64 28 . . 56 30 | . . 64 28 . . 56 28 . . 64 28 . . 56 30 | . . 64 28 . . 56 28 . . 64 28 . . 56 30 | . . 64 28 . . 56 28 . . 64 28 . . 56 30
spur 2  kit k9 .65 k22 .3
noten sub  1/16  . g1 ~ ~ . . . d2 . . . c2 ~ a#1 ~ ~ | . g1 ~ ~ . . . d2 . . . c2 ~ a#1 ~ ~ | . g1 ~ ~ . . . d2 . . . c2 ~ a#1 ~ ~ | . g1 ~ ~ . . . d#2 . . . d2 ~ c2 ~ ~
spur 3
noten stab  1/16  . . g2 . . . g2 . . . g2 . . . g2 . | . . g2 . . . g2 . . . g2 . . . g2 . | . . g2 . . . g2 . . . g2 . . . g2 . | . . c3 . . . c3 . . . c3 . . . c3 .
```

```djk-muster
; spuren: bk bk bk bk
; the version: no kick, rim on beats 2 and 4, hats in sixteenths, the skank only in bars 1 and 3, the siren once
muster 2 4bar
spur 1  shuffle 54
noten rim 37  1/16  .... x... .... x... | .... x... .... x... | .... x... .... x... | .... x... .... x.x.
noten hat 42  1/16  xxxx xxxx xxxx xxxx | xxxx xxxx xxxx xxxx | xxxx xxxx xxxx xxxx | xxxx xxxx xxxx xxxx
werte vel@hat  1/16  40 22 64 28 40 22 56 28 40 22 64 28 40 22 56 30 | 40 22 64 28 40 22 56 28 40 22 64 28 40 22 56 30 | 40 22 64 28 40 22 56 28 40 22 64 28 40 22 56 30 | 40 22 64 28 40 22 56 28 40 22 64 28 40 22 56 30
spur 2  kit k9 .65 k22 .3
noten sub  1/16  . g1 ~ ~ . . . d2 . . . c2 ~ a#1 ~ ~ | . g1 ~ ~ . . . d2 . . . c2 ~ a#1 ~ ~ | . g1 ~ ~ . . . d2 . . . c2 ~ a#1 ~ ~ | . g1 ~ ~ . . . d#2 . . . d2 ~ c2 ~ ~
spur 3
noten stab  1/16  . . g2 . . . g2 . . . g2 . . . g2 . | . . . . . . . . . . . . . . . . | . . g2 . . . g2 . . . g2 . . . g2 . | . . . . . . . . . . . . . . . .
spur 4
noten siren  1/16  . . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . . . | . . . . . . . . g3 ~ ~ ~ . . . .
```

The sub preset adds a sine an octave under the written note, so `g1` in the box puts its weight where a stream writes `G1`.

**Why it works:** the kick on every beat is the railing, so the bass can be as lazy as it likes. The rim on 9 keeps the roots
weight on beat 3. Bass onsets sit on steps 2, 8, 12 and 14: between the kicks, so each is heard and the low end never doubles.
The skank is on steps 3, 7, 11 and 15 and short; leaving it out for whole bars (pattern 2) is the dub.

**Break editing with slices:** `breaks/dub-170-a.flac` (`Break Dry Echo`: kick on 1, 11, 17; rim on 5, 13, 21, 27, 29) is the
half-time door at 170. At steppers tempo it is a texture only: play the rim slices alone (`e-2`, `c-1`, `g#-1`) with `k6` 0.43
(made for 170, played at 140) and leave the kick slices out.

**Vary:** pattern 2 is the flying and rockers turn (kick out, hats in sixteenths, rim on 5 and 13): eight bars of it, then
pattern 1 on the one. A second siren shape (`werk:baukasten/dub-siren-sound-horn`), never both in one phrase.

**Keep it moving:**

- Every 8 bars: one part out (skank first, then hats) for one or two bars, then back on the one.
- Every 16 bars: move one bass note a step; one throw.
- Every 32 bars: the version: everything but drums and bass out, then parts back one per bar.

**Break and drop** (32 bars, then the drop):

| bars | what plays |
|---|---|
| 1 to 8 | kick out, bass and skank, long echoes |
| 9 to 16 | bass out, skank into the tape, siren |
| 17 to 24 | bass back low-passed, rim and hats |
| 25 to 30 | filter opens, rim in eighths |
| 31 | sixteenth rim roll |
| 32 | silence but the echo |
| drop | kick and bass together on the one, skank from bar 9 of the drop |

**Knobs and throws:**

- Throw in the box: `maschine {aktion: "kanal", platz: 5, ziel: 3, delay: -6}` for one bar of the skank, then back to -14.
  Swell: `{aktion: "kanal", platz: 5, ziel: "master", delay_fb: 0.75}` and back to 0.5 before the one.
- On streams: a tape return, once: `presets_anwenden {id: "werk:baukasten/fx-tape-dub-dotted-dub", ziel: {art: "kanal",
  kanal: "fx/3"}, graph_laden: true}`, `regler {pfad: "fx/3/bk/7", nach: 1}` (Mix fully wet), `fx/3/rueckweg` to taste; throw
  from the strip of the place that holds the skank (`lage.plaetze`, not `erz/<n>`), never from a place that also carries the
  bass.
- Skank: `maschine {aktion: "live", platz: 5, spur: 3, param: "k2", wert: 0.35, takte: 8}` (Cutoff). Bass: leave it alone.

**Into it and out of it:** from dub techno (G3) add the snare on 9 and let the bass become a tune; the tempo stays. From drum
and bass use half time (G22) first, then the tempo move of A25 in `arrangement.md`. Out: strip to kick and one echoing chord
and let the next bass line arrive under it.

**Check:** `spektrum`: the bass is the strongest thing under 100 Hz between the kicks. `mischung` with the dub target, not
chased. Can you hum the bass after eight bars?

**Pitfall:** a busy skank, a bass that lands on the kick, echo on everything. An echo left open over a bass note turns the low
end to mud for bars.

More: G13 in `genres.md`, `bass.md` B14 and B16, `mix.md` for the sends.

Studio stock (generated): section "dub" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G24: Tech house, the rolling kind (about 1998 to 2010)

**When:** "rolling", "old tech house", "percussive", "tribal but not slow", "jacking", or a house wish that should drive hard
without a synth tune. G19 in `genres.md` is the later, slower, sparser kind.

- Tempo: 128 to 135 BPM, most at home at 130 to 133 (the factory boxes of this kind run 126 to 137).
- Swing: kick dead straight; hats, toms and shaker late, `shuffle 54` to `57` (on a stream `.swingBy(0.1, 8)` to
  `.swingBy(0.14, 8)`).
- Key: minor, G or A, and mostly one note.
- Tonal centre: the bass pulse with the kick. A stab is a colour, not a melody.
- What moves the body: a conversation between two tom or conga pitches that never says the same thing twice in a bar, over a
  kick that never changes.
- Elements: short round kick, clap on 5 and 13, open hat on the offbeat, quiet closed hats, two toms or congas, shaker, a
  rolling bass, one dry stab at most.
- The element that carries the track: the percussion figure with the bass. Both together, neither alone.

**Play:** one free box with five tracks holds all three patterns. The receipt of `neu` names the `spur_id` of each track:

```text
maschine {aktion: "neu", platz: 6, typ: "frei", spuren: ["bk:drums-909", "bk:drums-808", "bk:lowline-stimme", "bk:percussion-shaker"]}
maschine {aktion: "spur", platz: 6, was: "neu", factory: "breaks/roll-132-a.flac", slices: 32}
presets_anwenden {id: "werk:baukasten/drums-909-house-classic", ziel: {art: "spur", spur_id: "<spur_id of track 1>"}}
presets_anwenden {id: "werk:baukasten/drums-808-tight-funk", ziel: {art: "spur", spur_id: "<spur_id of track 2>"}}
presets_anwenden {id: "werk:baukasten/lowline-stimme-short-envelope", ziel: {art: "spur", spur_id: "<spur_id of track 3>"}}
presets_anwenden {id: "werk:baukasten/percussion-shaker-shaker", ziel: {art: "spur", spur_id: "<spur_id of track 4>"}}
maschine {aktion: "kanal", platz: 6, ziel: "master", delay: -3, delay_fb: 0.4}
maschine {aktion: "kanal", platz: 6, ziel: 1, fader_db: 4}
maschine {aktion: "kanal", platz: 6, ziel: 2, fader_db: -1.5, delay: -22}
maschine {aktion: "kanal", platz: 6, ziel: 3, fader_db: -5}
maschine {aktion: "kanal", platz: 6, ziel: 4, fader_db: -6, pan: 0.28}
tempo {bpm: 132}
maschine {aktion: "text", platz: 6, text: <block 1, then 2 and 3, one call each>}
maschine {aktion: "start", platz: 6, muster: 1}
```

```djk-muster
; spuren: bk bk bass bk bk
; 2 bars: track 1 kick, clap and hats, track 2 the two toms (tuned to g and d), track 3 the bass, track 4 the shaker
muster 1 2bar
spur 1  shuffle 56  kit k1 .38 k2 .41
noten kick 36  1/16  x... x... x... x... | x... x... x... x...
werte vel@kick  1/16  94 . . . 84 . . . 94 . . . 84 . . . | 94 . . . 84 . . . 94 . . . 84 . . .
noten clap 39  1/16  .... x... .... x... | .... x... .... x.x.
werte vel@clap  1/16  . . . . 84 . . . . . . . 94 . . . | . . . . 84 . . . . . . . 94 . 36 .
noten oh 46  1/16  ..x. ..x. ..x. ..x. | ..x. ..x. ..x. ..x.
werte vel@oh  1/16  . . 72 . . . 62 . . . 72 . . . 62 . | . . 72 . . . 62 . . . 72 . . . 62 .
noten ch 42  1/16  .x.. .x.. .x.. .x.. | .x.. .x.. .x.. .x.x
werte vel@ch  1/16  . 28 . . . 36 . . . 28 . . . 36 . . | . 28 . . . 36 . . . 28 . . . 36 . 52
spur 2  shuffle 56  kit k15 .95 k16 .79
noten lt 41  1/16  ...x .... ..x. .x.. | ...x .... ..x. ...x
werte vel@lt  1/16  . . . 52 . . . . . . 60 . . 44 . . | . . . 52 . . . . . . 60 . . . . 40
noten mt 45  1/16  .... ..x. .x.. .... | .... ..x. .x.. .xx.
werte vel@mt  1/16  . . . . . . 58 . . 34 . . . . . . | . . . . . . 58 . . 34 . . . 50 62 .
spur 3  shuffle 56
noten bass  1/16  . . g0 g0 . . g0 . . . g0 g0 . . a#0 . | . . g0 g0 . . g0 . . . g0 g0 . c1 a#0 f0
werte len@bass  1/16  . . 0.6 0.6 . . 0.6 . . . 0.6 0.6 . . 0.6 . | . . 0.6 0.6 . . 0.6 . . . 0.6 0.6 . 0.6 0.6 0.6
spur 4  shuffle 56  kit k1 .55 k2 .35 k3 .1
noten shk 60  1/16  xxxx xxxx xxxx xxxx | xxxx xxxx xxxx xxxx
werte vel@shk  1/16  47 30 65 38 47 30 74 47 47 30 65 38 47 30 74 56 | 47 30 65 38 47 30 74 47 47 30 65 38 47 30 74 56
```

```djk-muster
; spuren: bk bk bass bk bk
; the broken variation: Break Warm Roll (track 5) under the straight kick and clap, the bass stays
muster 2 2bar
spur 1  kit k1 .38 k2 .41
noten kick 36  1/16  x... x... x... x... | x... x... x... x...
noten clap 39  1/16  .... x... .... x... | .... x... .... x...
spur 3  shuffle 56
noten bass  1/16  . . g0 g0 . . g0 . . . g0 g0 . . a#0 . | . . g0 g0 . . g0 . . . g0 g0 . c1 a#0 f0
werte len@bass  1/16  . . 0.6 0.6 . . 0.6 . . . 0.6 0.6 . . 0.6 . | . . 0.6 0.6 . . 0.6 . . . 0.6 0.6 . 0.6 0.6 0.6
spur 5  kit k6 .5 k8 .2 k9 .62 k23 .4
noten slice  1/16  c-2 c#-2 d-2 d#-2 e-2 f-2 f#-2 g-2 g#-2 a-2 a#-2 b-2 c-1 c#-1 d-1 d#-1 | e-1 f-1 f#-1 g-1 g#-1 a-1 a#-1 b-1 c0 c#0 d0 d#0 e0 f0 f#0 g0
```

```djk-muster
; spuren: bk bk bass bk bk
; the kick out: clap, toms, shaker and bass
muster 3 2bar
spur 1  shuffle 56
noten clap 39  1/16  .... x... .... x... | .... x... .... x.x.
spur 2  shuffle 56  kit k15 .95 k16 .79
noten lt 41  1/16  ...x .... ..x. .x.. | ...x .... ..x. ...x
noten mt 45  1/16  .... ..x. .x.. .... | .... ..x. .x.. .xx.
spur 3  shuffle 56
noten bass  1/16  . . g0 g0 . . g0 . . . g0 g0 . . a#0 . | . . g0 g0 . . g0 . . . g0 g0 . c1 a#0 f0
werte len@bass  1/16  . . 0.6 0.6 . . 0.6 . . . 0.6 0.6 . . 0.6 . | . . 0.6 0.6 . . 0.6 . . . 0.6 0.6 . 0.6 0.6 0.6
spur 4  shuffle 56  kit k1 .55 k2 .35 k3 .1
noten shk 60  1/16  xxxx xxxx xxxx xxxx | xxxx xxxx xxxx xxxx
werte vel@shk  1/16  47 30 65 38 47 30 74 47 47 30 65 38 47 30 74 56 | 47 30 65 38 47 30 74 47 47 30 65 38 47 30 74 56
```

```strudel
// key: G:minor
// bars: 4
// the same bass idea for stream 2: pairs between the kicks, a turn in bar 4
n("<[~ ~ 0 0 ~ ~ 0 ~ ~ ~ 0 0 ~ ~ 2 ~]!3 [~ ~ 0 0 ~ ~ 0 ~ ~ ~ 0 0 ~ 3 2 -1]>").scale("G1:minor").velocity("[0.7 0.9]*8").clip(0.55).swingBy(0.12, 8)
```

**Why it works:** the two tom pitches answer each other on steps that the kick and clap leave free, and bar 2 ends
differently from bar 1, so the loop is two bars long to the ear. Swing on the small parts against a straight kick is the roll.
Short bass notes in pairs push toward the next kick without sitting on it. Nothing here has a tune, so nothing gets old.

**Break editing with slices:** `breaks/roll-132-a.flac` has kick on 1, 4, 11, 17, 20, 25, 27; snare on 5, 13, 21, 29 with
ghosts on 8, 15, 23, 26; conga on 4, 11, 20, 27, 30. Pattern 2 plays it low-passed (`k8` .2, `k9` .62) under the straight
kick: open it over 16 bars with `maschine {aktion: "live", platz: 6, spur: 5, param: "k9", wert: 1, takte: 16}`, and at a
phrase end repeat slices 13 to 16 twice (`c-1 c#-1 d-1 d#-1`).

**Vary:** the factory boxes `th-roll-133`, `th-tribal-136`, `th-conga-130`, `th-offbeat-135` and `th-tool-tops` (`maschine
{aktion: "modul", platz: 6, werk: "th-tribal-136"}`) are full sets of this card. The cheapest extra drive is the shaker
track muted and back: `maschine {aktion: "kanal", platz: 6, ziel: 4, mute: true}`.

**Keep it moving:**

- Every 8 bars: move one tom hit by a step, or swap the two tom lanes for one bar.
- Every 16 bars: one track in or out, on the one: shaker, stab, second tom, clap.
- Every 32 bars: pattern 2 for eight bars, or pattern 3 (kick out) for two.

**Break and drop** (short breaks suit this music; at most 32 bars, then the drop):

| bars | what plays |
|---|---|
| 1 to 8 | kick out, toms and shaker, bass filtered |
| 9 to 16 | bass out, a noise or a stab with echo, toms in sixteenths |
| 17 to 24 | clap back, filter opening |
| 25 to 30 | the break slices rising over it |
| 31 to 32 | tom roll, last beat empty |
| drop | kick, bass and open hat on the one; toms from bar 9 |

**Knobs and throws:**

- Bass: `maschine {aktion: "live", platz: 6, spur: 3, param: "k9", wert: 0.45, takte: 16}` (Cutoff) and back to 0.3; small
  moves, never a sweep to the top.
- Kick out for a break: `maschine {aktion: "start", platz: 6, muster: 3, raster: "takt"}` and `muster: 1` for the drop. A low
  cut on the whole place would take the bass with it.
- Filter for the build: `regler {pfad: "place/6/filter", nach: 0.5, takte: 8}`, back with `nach: 0, ab: "takt"`.
- Throw on the toms: `maschine {aktion: "kanal", platz: 6, ziel: 2, delay: -8}` for one bar, then back to -22. Kick and bass
  stay dry. One throw in 16 bars.

**Into it and out of it:** from house (G11) the tempo comes up a few BPM over 8 bars and the toms replace the chords. From
techno take the ride away and add the swing: the same kick serves. Out to techno: toms thin, hats straight, tempo up in one
step (`tempo {bpm: 136}`). To a broken beat: pattern 2, then A25 in `arrangement.md`.

**Check:** `oszilloskop` on the box: the kick is the tallest hit, toms well under the clap. Listen with the kick muted: the
percussion alone must still make you nod.

**Pitfall:** every percussion lane full. Swing on the kick. Toms that sit a semitone off the bass note: on track 2 `k15` (Tom
Low Tune, note 41) and `k16` (Tom Mid Tune, note 45) set them; the blocks carry the values for g. A stab that turns into a
chord progression.

More: `rhythm.md` R9, R17 and R22, `bass.md` B3 and B16, G19 in `genres.md`.

Studio stock (generated): section "tech house" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).
