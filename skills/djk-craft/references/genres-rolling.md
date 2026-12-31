# Genres that roll: dub steppers, tech house around 2000, and tribal

Three cards in the form of `genres.md`. G13 there is roots dub at 60 to 90 BPM and G3 is dub techno; G23 here is the steppers
side of dub, the one a floor walks to. G19 there is tech house of today; G24 here is the faster, rawer, percussion-led kind of
about 1998 to 2010. G29 is tribal house and tribal techno, where the hand drums lead. Two kinds of blocks: `strudel` blocks go to a stream (`strudel {strom, code}`), `djk-muster` blocks are the
pattern text of a free groove box (`maschine {aktion: "text", platz, text}`); the comment line at the top of each names its
tracks in order.

## G23: Dub steppers

**When:** "steppers", "sound system", "dub with a kick on every beat", "heavier dub", or a dub mood inside a techno or drum and
bass set.

- Tempo: sound system steppers from Britain is its own scene at about 128 to 148 BPM, mostly 135 to 145; these are not
  techno tempos. The roots steppers of 1970s Jamaica are counted at about 62 to 72 (some drummers count nearer 80). At 170
  the same feel is half time (G22 in `genres-broken.md`).
- Swing: kick, snare, offbeat hats and skank stay put; only the sixteenths between them lean, as quiet ghost hats on steps 4,
  8, 12 and 16 (`shuffle 54` in the box, `.swingBy(0.08, 8)` on a stream). A swing on offbeats alone moves nothing. These
  leaning ghosts are our own choice: roots steppers plays straight eighth hats.
- Key: minor, G or A; one chord, sometimes two (our own choice).
- Tonal centre: the bass. It carries the tune; the skank only answers.
- What moves the body: a kick on every beat that does not move, and a bass line long enough to sway against it.
- Elements: kick on 1, 5, 9, 13; snare or rim (cross stick) on 9, though some players put it on 2 and 4; hats on the offbeats; a deep bass; a short chord on the offbeats; a siren
  as punctuation; echo as an instrument.
- The element that carries the track: the bass figure. Everything else may drop out around it.
- Where the weight comes from: a mono bass with long sustain that sits high in the mix, its accents away from the main
  beats; it may be the loudest thing down low, over the kick (our own choice). A kick with a thumping transient and little
  tail (taken from dub techno practice). The skank is a short chord that is always there like a piston (an organ bubble
  twice as fast is the option beside it). Heavy compression on the dub cut.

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

**Vary:** pattern 2 is our own flying and rockers turn (kick out, hats in sixteenths, rim on 5 and 13; the words are used in
reggae drumming, "rockers" also for the steppers beat itself): eight bars of it, then
pattern 1 on the one. A second siren shape (`werk:baukasten/dub-siren-sound-horn`), never both in one phrase.

**Keep it moving:**

- Every 8 bars: one part out (skank first, then hats) for one or two bars, then back on the one.
- Every 16 bars: move one bass note a step; one throw.
- Every 32 bars: the version: everything but drums and bass out, then parts back one per bar.

**Break and drop** (32 bars, then the drop; our own plan):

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
- Echo goes on skank and siren, never on the bass, and the return is filtered (high pass near 200 to 300 Hz, and a low pass).
  Three gestures of the desk: ride the send over 16 to 32 bars; throw one single hit; mute the source, let the feedback carry
  and come back on the one. Dub is what you leave out: the mutes are the arrangement. Knob values here are our own starting values.

**Into it and out of it:** from dub techno (G3) add the snare on 9 and let the bass become a tune; the tempo stays if that
track runs at 128 or more (most dub techno runs 118 to 126, and even 128 to 140 is a step of 9 %). From drum and bass use
half time (G22) first, then the tempo move of A25 in `arrangement.md`. Out: strip to kick and one echoing chord and let the
next bass line arrive under it.

**Check:** `spektrum`: the bass is the strongest thing under 100 Hz between the kicks. `mischung` with the dub target, not
chased. Can you hum the bass after eight bars?

**Pitfall:** a busy skank, a bass that lands on the kick, echo on everything, a delay that stays unfiltered and unchanged. An
echo left open over a bass note turns the low end to mud for bars. Also soft: many tracks running for minutes with nothing
taken out, a hard dry kick with no sub under it, a tempo taken for the genre.

Source: research of 2026-12-29 (Sound On Sound on dub mixing, 2007; Red Bull Music Academy on King Tubby and on Sly and
Robbie; Modern Drummer, 2018; platform tempo values). To listen to: "Commandments of Dub" (Jah Shaka), Iration Steppas, "King
Tubby Meets Rockers Uptown". Step patterns, swing, key, levels, the plan and the knob values are own judgement.

More: G13 in `genres.md`, `bass.md` B14 and B16, `mix.md` for the sends.

Studio stock (generated): section "dub" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G24: Tech house, the rolling kind (about 1998 to 2010)

**When:** "rolling", "old tech house", "percussive", "tribal but not slow", "jacking", or a house wish that should drive hard
without a synth tune. G19 in `genres.md` is the later, slower, sparser kind; where hand drums lead, take G29 below.

- Tempo: records of the British school of 1996 to 2005 measure about 127 to 132 BPM; the rolling wave from 2010 lies lower, at
  121 to 126. Here 128 to 133 is home (the factory boxes of this kind run 126 to 137).
- Swing: kick dead straight; hats, toms and shaker late, `shuffle 54` to `57` (on a stream `.swingBy(0.1, 8)` to
  `.swingBy(0.14, 8)`).
- Key: often minor, G or A, and mostly one note; records in major exist.
- Tonal centre: the bass pulse with the kick. A stab is a colour, not a melody.
- What moves the body: a conversation between two tom or conga pitches that never says the same thing twice in a bar, over a
  kick that never changes.
- Elements: short round kick, clap on 5 and 13, open hat on the offbeat, quiet closed hats, two toms or congas, shaker, a
  rolling bass, one dry stab at most.
- The element that carries the track: the percussion figure with the bass. Both together, neither alone.
- Where the weight comes from: a kick tuned to the key, often built in layers (in today's builds a body near 50 to 65 Hz
  plus a mid or click layer), saturated or clipped in stages, short in the early school. The bass ducks under it by
  sidechain and stays mono below about 100 Hz; a compressor on the bass itself makes it growl (a house production book: 5:1,
  5 to 7 dB of reduction). Toms, congas, shaker, rim and a layered clap fill the middle; drum bus glue of about 2 dB.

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
{aktion: "modul", platz: 6, werk: "th-tribal-136"}`) are full sets of this card. `th-tribal-136` runs above the range here and leans to the faster tribal side (G29). The cheapest extra drive is the shaker
track muted and back: `maschine {aktion: "kanal", platz: 6, ziel: 4, mute: true}`.

**Keep it moving:**

- Every 8 bars: move one tom hit by a step, or swap the two tom lanes for one bar.
- Every 16 bars: one track in or out, on the one: shaker, stab, second tom, clap.
- Every 32 bars: pattern 2 for eight bars, or pattern 3 (kick out) for two.

**Break and drop** (in this music the groove does not stop; our own rule: the kick is never out for more than 8 bars):

| bars | what plays |
|---|---|
| 1 to 8 | kick out, toms and shaker, bass filtered |
| 9 to 16 | kick back, bass out, a noise or a stab with echo, toms in sixteenths |
| 17 to 24 | clap back, filter opening |
| 25 to 30 | the break slices rising over it |
| 31 to 32 | tom roll, last beat empty |
| drop | bass and open hat back on the one; toms from bar 9 |

**Knobs and throws:**

- Bass: `maschine {aktion: "live", platz: 6, spur: 3, param: "k9", wert: 0.45, takte: 16}` (Cutoff) and back to 0.3; small
  moves, never a sweep to the top.
- Break: `maschine {aktion: "start", platz: 6, muster: 3, raster: "takt"}` takes the kick out. At bar 9 start `muster: 1`
  the same way with the bass muted (`maschine {aktion: "kanal", platz: 6, ziel: 3, mute: true}`), `mute: false` on the drop.
  A low cut on the whole place would take the bass with it.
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
chord progression. Also soft: a thin short kick without a body, a bass on the kick that does not duck, a pad, a melody or a
diva vocal as the carrier, no saturation anywhere, one bare clap sample, a long break without the kick, everything at once.

Source: research of 2026-12-29 (genre histories by Roland and Beatportal, a house production book of 2015, Attack Magazine's
beat tutorials, Sound On Sound, platform tempo values). Step patterns, box settings, levels and the break plan are own
judgement, as are the factory boxes.

More: `rhythm.md` R9, R17 and R22, `bass.md` B3 and B16, G19 in `genres.md`.

Studio stock (generated): section "tech house" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G29: Tribal house and tribal techno

**When:** "tribal", "tribal house", "tribal techno", "hardgroove", "congas", "bongos", "drums in front", "a drum workout".

Tribal house grew in New York around 1993 to 1995; tribal techno, in Britain also called hardgroove, from the mid 1990s. The two
words overlap and are not used the same way by everyone. "Tribal" is a sales label rather than a line of descent, and it has
been criticised as exoticising: think in real drums, not in a "tribe".

- Tempo: tribal house records measure 123 to 131 BPM; tribal techno and hardgroove about 130 to 140 then, 138 to 145 today.
  The blocks are written for 126.
- Swing: on the percussion only, about 54 to 60 % (`.swingBy(0.08, 8)` to `.swingBy(0.2, 8)`); the kick stays straight.
- Key: minor, G or A (our own choice); next to no harmony.
- Tonal centre: the low drum and a short bass on one or two notes.
- What moves the body: drums that call and answer over a kick that does not move.
- Elements: a thick straight kick, conga, bongo, low and mid tom, shaker, rim or claves, clap on 5 and 13, open hat, a chant or
  vocal hit at most; a bass that stays under the drums, or a low tom tuned to the root in its place.
- The element that carries the track: the percussion conversation; the kick is its floor. Mute the kick: if a rhythm that
  carries itself remains, it is this genre; if a hole remains, it is hard techno or schranz.

**The drums, by their names.** The grids are steps of one bar.

- Conga: the main groove, and it may take the snare's place. The Cuban tumbao: slaps on 3 and 11, open tones on 7, 8, 15 and
  16, soft heel and tip strokes on 2, 4, 6, 10, 12 and 14. The soft strokes make it roll. Never let them vanish.
- Bongos: the answer, higher and drier.
- Toms (909 toms too): the low voice, a stand-in for the bass, and the fills.
- Djembe (Mande tradition, played with dunun drums and an iron bell): bass on 1 and 9, open tone on 4 and 12, slap on 7 and 15.
  The studio has no djembe preset; the conga graph is the nearest (our own judgement).
- Shaker: sixteenths on a ladder of four levels.
- Claves and timbales: accents. The clave is a five-note pattern over two bars at the base of much Cuban music; son clave (3-2
  or 2-3) and rumba clave differ by one stroke.

**Where these come from.** Cuban rumba (Matanzas, late 19th century: three congas, wooden sticks, clave, call and response
singing), Ewe drumming of Ghana and Togo (the iron bell gankogui holds a repeating timeline that the others are timed
against, the widespread one twelve pulses split 7 plus 5; the rattle axatse and the drums kagan and kidi play under the lead
drum atsimevu), the Brazilian samba bateria (surdo, repinique, caixa, tamborim, agogo, ganza), and Afrobeat drumming from
1970s Lagos (not the later "Afrobeats"), with the snare mostly on two and four. What is documented in club records is sound
and samples: Latin percussion and sampled Afrobeat drumming. No source shows their makers building on the clave or a bell
pattern as structure; if you do, say it is your own idea. Batá drums belong to religious ritual, leave them out.

**Play:**

```strudel
// kit
// bars: 2
// kick four, clap on 5 and 13, open hat off the beat, shaker ladder, low and mid tom only between the kicks
stack(
  s("bd*4").velocity(0.95),
  s("~ cp ~ cp").velocity(0.65),
  s("[~ oh]*4").velocity(0.3),
  s("hh*16").velocity("[0.24 0.15 0.33 0.19]*4").swingBy(0.1, 8),
  s("<[~ ~ ~ lt ~ ~ ~ ~ ~ ~ ~ lt ~ ~ ~ ~] [~ ~ ~ lt ~ ~ ~ ~ ~ ~ ~ lt ~ ~ lt lt]>").velocity(0.6).swingBy(0.1, 8),
  s("<[~ ~ ~ ~ ~ ~ mt ~ ~ ~ ~ ~ ~ ~ mt ~] [~ ~ ~ ~ ~ ~ mt ~ ~ ~ mt ~ ~ ~ ~ ~]>").velocity(0.5).swingBy(0.1, 8)
)
```

```strudel
// key: G:minor
// bars: 2
// the call: conga, a tumbao in bar 1, only its first half in bar 2 (instrument track, preset
// werk:baukasten/percussion-conga-conga). Turn knob 5 "Key follow" to 1, or all three strokes sound the same.
n("<[~ 0 4 0 ~ 0 2 2 ~ 0 4 0 ~ 0 2 2] [~ 0 4 0 ~ 0 2 2 ~ ~ ~ ~ ~ ~ ~ ~]>").scale("G3:minor").velocity("[0 0.25 0.9 0.25 0 0.25 0.75 0.8]*2").clip(0.5).swingBy(0.1, 8)
```

```strudel
// key: G:minor
// bars: 2
// the answer: bongo (instrument track, preset werk:baukasten/ping-bongo), one pickup in bar 1, the reply where the conga stops
n("<[~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ 4] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ 4 ~ 7 ~ ~ 4]>").scale("G3:minor").velocity(0.7).clip(0.4).swingBy(0.1, 8)
```

```strudel
// key: G:minor
// bars: 2
// the bass: short, on the offbeats, above the kick's range, one turn at the end of bar 2
n("<[~ ~ 0 ~]*4 [~ ~ 0 ~ ~ ~ 0 ~ ~ ~ 0 ~ ~ ~ -2 ~]>").scale("G2:minor").clip(0.45).velocity(0.8)
```

For the faster tribal techno side, two loops answer each other bar by bar and a third stays:

```strudel
// kit
// bars: 2
// 138 to 145 BPM: loop one on the mid tom in bar 1, loop two on the high tom in bar 2, rim and clap constant, ride on the beat
stack(
  s("bd*4").velocity(0.95),
  s("<[~ ~ mt ~ ~ mt ~ ~ ~ ~ ~ mt ~ mt ~ ~] ~>").velocity(0.8),
  s("<~ [~ ~ ~ ht ~ ~ ht ~ ~ ~ ht ~ ~ ~ ~ ht]>").velocity(0.75),
  s("~ ~ lt ~ ~ ~ lt ~ ~ ~ lt ~ ~ ~ lt ~").velocity(0.45),
  s("~ ~ rim ~ rim ~ ~ ~ ~ ~ rim ~ rim ~ ~ ~").velocity(0.5),
  s("~ cp ~ cp").velocity(0.55),
  s("rd*4").velocity(0.25),
  s("[~ oh]*4").velocity(0.3),
  s("hh*16").velocity("[0.2 0.13 0.28 0.16]*4").swingBy(0.1, 8)
)
```

**Why it works:** the kick is the fixed point, the low toms sit in the holes between kicks, and conga and bongo take turns,
so the two-bar figure is a sentence with an answer. Each drum has its own pitch range; in the blocks for 126 the two toms
never share a step.

**Where the force comes from:**

- Percussion is the lead voice, at full level. Drums tucked far under the kick as decoration make the soft imitation.
- The kick is thick, not too short, with an audible pitch, and owns about 30 to 80 Hz; a bare 909 is not enough. Drive it
  moderately, put saturation on the percussion.
- Low toms never on a kick step; high pass them only near 40 Hz. A low tom tuned to the root can be the bass.
- Bass short and in the middle range, a sub only as a separate layer (low pass near 80 Hz), kept off kick and toms with EQ.
- One kick only: percussion loops that bring their own are high passed near 200 Hz.
- Percussion bus: duck narrowly around 100 Hz rather than the whole band, glue 2 to 4 dB of reduction, slow attack on a conga
  compressor or the slap is eaten. Dry room (0.3 to 0.8 s, little wet); the clap may ring longer.
- Conga tuning is disputed (two semitones down toward the kick, or no exact pitch so it does not vanish): tune by ear.

**Break editing with slices:** `breaks/roll-132-a.flac` carries conga on steps 4, 11, 20, 27 and 30 of its two bars, and
`breaks/ragga-165-a.flac` (`Break Rim Talk`) has congas and rim: slice either into a free box and play only those hits as a
third voice, tuned to tempo with `k6`.

**Vary:** the boxes `th-conga-130`, `th-conga-push-134` and `th-tribal-136`; the conga presets `-soft-room` and `-dry-break`.
A kick repeated at the end of every 8 bars, one extra tom hit every second bar.

**Keep it moving:**

- Every 2 bars: the answer changes by one hit.
- Every 8 bars: one percussion voice out or back.
- Every 16 bars: a new loop or a swap of who calls and who answers. No new melodic lead.

**Break and drop** (our own plan; sources disagree on whether this music takes big breakdowns at all):

| bars | what plays |
|---|---|
| 1 to 8 | conga and shaker, no kick |
| 9 to 16 | kick in |
| 17 to 24 | bongo answer and open hat |
| 25 to 32 | toms and clap |
| 33 to 40 | kick out, conga alone with a chant |
| 41 to 48 | kick back, bongo out, conga filtered half closed |
| drop (49) | everything, low tom with it |
| 57 to 64 | kick, conga, shaker, high pass rising |

**Knobs and throws:** conga knob 3 (Decay) a little up in the break and back on the drop. One conga slap into a tape echo at a
phrase end, never the whole bus. A slow filter on one loop while the others stay open.

**Into it and out of it:** tribal house suits the middle of a set better than the peak. From it to tribal techno: keep the tom
and conga figure, take a thicker, faster kick and a short bass, move the tempo in one step (own judgement). DJs of the
style often work with a third deck, either quick cuts of one or two phrases or ten minutes of woven percussion; hand the low end over
with the EQ on a phrase line.

**Check:** mute the kick: the drums alone still carry. `oszilloskop`: the slaps stand visibly beside the kick. Count the kicks:
one.

**Pitfall:** one bongo loop over a kick is not tribal. One loop without an answer. A low tom on the kick. A rumble in place of
the drum groove. A kick short and bare or driven too hard. Reverb on everything. A long break with no kick. Two drums in one
pitch range. A raw loop left unprocessed. A melody or stab riff as the carrier. Swing on the kick. Tempo taken for the genre.

Source: research of 2026-12-29 (music press of 1995 to 1997 and later interviews: Muzik, Red Bull Music Academy, MusicRadar
2025; drum teaching and ethnomusicology sources, among them the Smithsonian and Sound On Sound 1998). Several grids, the tumbao
among them, rest on a single teaching source. To listen to: "Blow Your Whistle" (DJ Duke, 1993), "Witch Doktor" (Armand Van
Helden, 1994), "Elements" (Danny Tenaglia, 1997), "The Alarms" (Jeff Mills, a hand drum loop as lead), "Snapshot '99" (Ben
Sims). The other step patterns, the levels and the bar plan are own judgement.

More: `rhythm.md` R17 and R30, `bass.md` B16, G24 above, G5 in `genres-hard.md`.

Studio stock (generated): section "tech house" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).
