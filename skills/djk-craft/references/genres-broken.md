# Genres with a broken beat: jungle, dark rollers and techstep, half time

Three cards in the form of `genres.md`, for the music at 160 to 175 BPM with chopped or two-step drums. Techstep's basic
stream patterns are G14 and liquid is G18 in `genres.md`; the cards here are about the break, the low end and the form.
Two kinds of blocks: `strudel` blocks go to a stream (`strudel {strom, code}`), `djk-muster` blocks are the pattern text of a
free groove box (`maschine {aktion: "text", platz, text}`); the comment line at the top of each names its tracks in order.

**Slices.** A factory break is two bars in 32 slices of a sixteenth: step n of the pattern that plays slice n in order is note
n-1, counted `c-2` (first slice) to `b-2` (12th), `c-1` to `b-1` (13th to 24th), `c0` to `g0` (25th to 32nd). The same note
plus 64 plays that slice backwards. The maps below say which slice holds which hit.

## G20: Jungle

**When:** "jungle", "chopped break", "ragga", "rewind", or a drum and bass wish that should sound cut up and less like a
machine.

- Tempo: 160 to 170 BPM. Records of the 1990s sit at about 150 to 170, mostly 160 to 165; 170 is the later convention. The
  studio's jungle breaks are made at 170 (`Chop Yard`) and 165 (`Rim Talk`).
- Swing: the breaks carry their own lean (ghosts late), so play them in order and add none to them. A programmed layer over
  them on a kit stream may lean its sixteenths with `.swingBy(0.08, 8)` (a starting value of our own); no `shuffle` on a
  break track.
- Key: minor, F or G, one chord (our own studio choice; no source fixes a key). A second chord is already a lot.
- Tonal centre: the sub. It walks at half speed (the feel of 85), long notes, few of them.
- What moves the body: two speeds at once. The snare chatters at 170 and the bass strolls; the backbeat stays findable while
  everything around it moves.
- Elements: one break and a second version of it as the answer, a sub, one stab or pad, one siren or shot, nothing else
  (our own set).
- Where the weight comes from: the low end is split. The sub is its own clean mono layer at about 30 to 60 Hz, in long
  notes, without reverb; the break's kick stays above it (cut its bottom up to about 60 to 80 Hz if the two fight). Both
  numbers come from neuro production and are carried over by us. Movement comes from the break, not from a busy bass.
- The element that carries the track: the break. The bass holds the floor, the break tells the story.

**Play:** set the box up once, then write patterns.

```text
maschine {aktion: "neu", platz: 5, typ: "frei"}
maschine {aktion: "spur", platz: 5, was: "neu", factory: "breaks/chop-170-a.flac", slices: 32}
maschine {aktion: "spur", platz: 5, was: "neu", factory: "breaks/chop-170-b.flac", slices: 32}
maschine {aktion: "spur", platz: 5, was: "neu", geraet: "bk:synth-mono"}
maschine {aktion: "stand", platz: 5}                        # spuren: the spur_id of every track
presets_anwenden {id: "werk:baukasten/synth-mono-dnb-sub", ziel: {art: "spur", spur_id: "<spur_id of track 3>"}}
maschine {aktion: "kanal", platz: 5, ziel: 1, fader_db: 4, komp: 0.35, dist: 0.1}
maschine {aktion: "kanal", platz: 5, ziel: 2, fader_db: 4, komp: 0.35, dist: 0.1}
maschine {aktion: "kanal", platz: 5, ziel: 3, fader_db: 2}
tempo {bpm: 170}
maschine {aktion: "text", platz: 5, text: <block 1, then 2 and 3, one call each>}
maschine {aktion: "start", platz: 5, muster: 1}
```

The levels are those of the factory jungle box: a new track starts at 0 dB, which is quiet next to a running set.

The break map of `breaks/chop-170-a.flac` (steps 1 to 32 over two bars):

| hit | steps | notes |
|---|---|---|
| kick | 1, 8, 11, 19, 23, 27 | `c-2`, `g-2`, `a#-2`, `f#-1`, `a#-1`, `d0` |
| snare | 5, 13, 23, 29 | `e-2`, `c-1`, `a#-1`, `e0` |
| high snare | 12, 26, 30, 32 | `b-2`, `c#0`, `f0`, `g0` |
| ghost snare | 15 | `d-1` |

```djk-muster
; spuren: bk bk bk
; 4 bars: two bars straight, one bar where the high snare doubles, one bar that ends on the fill of the B version
muster 1 4bar
spur 1  kit k6 .5 k8 0 k9 1 k23 .5
noten slice  1/16  c-2 c#-2 d-2 d#-2 e-2 f-2 f#-2 g-2 g#-2 a-2 a#-2 b-2 c-1 c#-1 d-1 d#-1 | e-1 f-1 f#-1 g-1 g#-1 a-1 a#-1 b-1 c0 c#0 d0 d#0 e0 f0 f#0 g0 | c-2 c#-2 d-2 d#-2 e-2 f-2 b-2 b-2 g#-2 a-2 a#-2 b-2 c-1 c#-1 b-2 b-2 | e-1 f-1 f#-1 g-1 e-2 f-2 a#-1 b-1 c0 c#0 g#3 c#0 . . . .
retrig slice  1/16  . . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . r4 . | . . . . . . . . . . . . . . . .
spur 2  kit k6 .5 k8 0 k9 1 k23 .5
noten slice  1/16  . . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . . . | . . . . . . . . . . . . e0 f0 f#0 g0
werte vel  1/16  . . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . . . | . . . . . . . . . . . . 76 90 104 120
spur 3  kit k9 .65 k22 .3
noten sub  1/16  . . f1 ~ ~ ~ . . . . . . ab1 ~ ~ . | . . . . . f1 ~ ~ . . . . c2 ~ ~ . | . . f1 ~ ~ ~ . . . . . . ab1 ~ ~ . | . . eb2 ~ ~ ~ . . . . . . c2 ~ ~ .
```

```djk-muster
; spuren: bk bk bk
; the edited four bars: stutter, a straight bar, a rising roll, then a hole where a kick was and a reversed snare
muster 2 4bar
spur 1  kit k6 .5 k8 0 k9 1 k23 .5
noten slice  1/16  c-2 c#-2 d-2 d#-2 e-2 f-2 f#-2 g-2 c-2 c#-2 d-2 d#-2 e-2 f-2 f#-2 g-2 | e-1 f-1 f#-1 g-1 g#-1 a-1 a#-1 b-1 c0 c#0 d0 d#0 e0 f0 f#0 g0 | c-2 c#-2 d-2 d#-2 e-2 f-2 f#-2 g-2 g#-2 a-2 a#-2 b-2 b-2 b-2 b-2 b-2 | e-1 f-1 f#-1 g-1 g#-1 a-1 a#-1 b-1 c0 c#0 . d#0 e0 f0 g#3 g0
werte vel  1/16  . . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . . . | . . . . . . . . . . . . 70 90 108 127 | . . . . . . . . . . . . . . . .
spur 3  kit k9 .65 k22 .3
noten sub  1/16  . . f1 ~ ~ ~ . . . . . . ab1 ~ ~ . | . . . . . f1 ~ ~ . . . . c2 ~ ~ . | . . f1 ~ ~ ~ . . . . . . ab1 ~ ~ . | . . eb2 ~ ~ ~ . . . . . . c2 ~ ~ .
```

```djk-muster
; spuren: bk bk bk
; half speed for two bars: the first bar of the break at half speed and an octave down (cell speed and Repitch together)
muster 3 2bar
spur 1  1bar speed 1/2  kit k6 .25 k8 0 k9 1 k23 .5
noten slice  1/16  c-2 c#-2 d-2 d#-2 e-2 f-2 f#-2 g-2 g#-2 a-2 a#-2 b-2 c-1 c#-1 d-1 d#-1
spur 3  kit k9 .65 k22 .3
noten sub  1/16  . . f1 ~ ~ ~ ~ ~ ~ ~ ~ ~ . . . . | . . . . . . . . eb1 ~ ~ ~ ~ ~ . .
```

Pattern 3 is a bar-line thing: `maschine {aktion: "start", platz: 5, muster: 3, raster: "takt"}`, and once it runs
`maschine {aktion: "start", platz: 5, muster: 1, raster: "ende"}`, which lets one pass play and returns.

```strudel
// key: F:minor
// bars: 4
// the stab, on a stream of its own: one short chord before the bar turns, a second chord in bar 4
note("<[~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [f3,ab3,c4] ~ ~ ~ ~ ~] ~ [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [f3,ab3,c4] ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [db3,f3,ab3] ~ ~ [db3,f3,ab3] ~ ~]>").clip(0.6).velocity(0.6)
```

```strudel
// kit
// bars: 4
// a programmed chop for a kit stream, when no box is free: snare on 5 and 13, the chatter between, one rush in bar 4
stack(
  s("<[bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~]!3 [bd ~ ~ ~ ~ ~ ~ bd ~ ~ bd ~ ~ ~ ~ ~]>").velocity(0.9),
  s("<[~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~]!3 [~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ sd sd]>").velocity(0.95),
  s("<[~ ~ ~ ~ ~ ~ ~ sd ~ sd ~ ~ ~ ~ sd ~] [~ ~ ~ ~ ~ ~ ~ sd ~ sd ~ sd ~ ~ ~ ~]>").velocity("[0.2 0.3 0.24 0.34]*4"),
  s("hh*16").velocity("[0.3 0.14 0.42 0.16]*4"),
  s("[~ oh]*4").velocity(0.25)
)
```

**Why it works:** the snare on steps 5 and 13 of the first bar is the handrail; the displaced high snare and the ghost move
around it, so the ear follows a changing figure without losing the two and the four. The sub starts on steps 3, 6 and 13,
between the break's kicks, and then holds: the kick's click reads first, the weight fills the gap after it. Slow bass under fast
drums is the same move as G13 and the reason the body can walk while the head rattles.

**Break editing with slices.** Four cuts are enough, one per phrase end:

- Repeat: play slices 1 to 8 twice (`c-2` to `g-2`, then again). The kick and first snare stutter.
- Roll: the same slice four to eight times (`b-2 b-2 b-2 b-2`), with `werte vel` rising 70 to 127.
- Reverse: one snare backwards on the step before the downbeat (`g#3` is the fifth slice reversed, `e4` the thirteenth).
- Gate: a `~` or `.` where a kick was. Silence on one step is a stronger edit than any fill.

**Vary:** `Break Rim Talk` (`breaks/ragga-165-a.flac`, `-b`) has congas and rim answering the backbeat; `breaks/tops-172-a.flac`
over either one adds hats without a second kick. The factory box `breaks-jungle-168` (`maschine {aktion: "modul", platz: 5,
werk: "breaks-jungle-168"}`) is this card with sub, chord and siren ready, in F minor at 168; `maschine {aktion: "satz",
platz: 5, satz: "jungle"}` on an empty free box is the short start in A minor at 170.

**Keep it moving:**

- Every 8 bars: change one bar of the break (one of the four cuts above). Never two cuts in the same bar.
- Every 16 bars: a layer in or out: the tops break, the stab, the siren. Or swap track 1 for track 2 (the B version) for
  eight bars.
- Every 32 bars: pattern 2 instead of pattern 1 for four bars, or the break filtered down for eight bars and back.

**Break and drop** (32 bars of break, then the drop on the one):

| bars | what plays |
|---|---|
| 1 to 8 | break filtered low, sub and one stab |
| 9 to 16 | sub out, pad or stab with tape echo, the siren once |
| 17 to 24 | the top of the break back, filter opening |
| 25 to 31 | the break open, no sub, rolls get denser every two bars |
| 32 | one beat of silence, the reversed snare |
| drop | everything, pattern 1, sub on step 3 |

**Knobs and throws:**

- Break filter: `maschine {aktion: "live", platz: 5, spur: 1, param: "k8", wert: 0.2}` (lowpass), then `param: "k9"` as the
  cutoff: `wert: 0.45, takte: 8` to close, `wert: 1, takte: 8` to open. `param: "k8", wert: 0` on the drop.
- Break pitch: `param: "k3"` (Tune), small steps. `param: "k6"` (Repitch) alone does not give half speed: every slice still
  starts on its sixteenth and only plays slower and lower. Half speed is pattern 3 (the cell at `speed 1/2` with `k6 .25`).
- Whole box: `regler {pfad: "place/5/filter", nach: -0.6, takte: 8}` and `nach: 0, ab: "takt"` for the drop.
- Dub throw on the fill: the box's own echo on the B break alone. `maschine {aktion: "kanal", platz: 5, ziel: "master",
  delay: -3, delay_fb: 0.5}` once, then `maschine {aktion: "kanal", platz: 5, ziel: 2, delay: -8}`: in pattern 1 track 2 only
  plays the four fill steps, so exactly those are thrown, on time, every four bars, with break A and sub dry. `delay: -200`
  takes it away. (A send of the whole place, `place/5/send/3`, takes the sub with it.)

**Into it and out of it:** from drum and bass at the same tempo it is a swap of the drums, the bass stays. From techno or
house see A25 in `arrangement.md`; the drumless break is the easiest door. Out: thin the break to hats, keep the sub, and let
the next kick come in under it at the same tempo, or ride the sub alone into a dub passage (G23 in `genres-rolling.md`).

**Check:** `pegel` shows the box's place; `oszilloskop` on it: the break's snare hits stand above the sub. Listen: can you
still clap on 2 and 4 after eight bars of cuts? If not, restore one straight bar in every two.

**Pitfall:** cutting every bar. A break that never plays straight is not heard as cut, only as noise. A sub in sixteenths
under a busy break. A break at a tempo far under its own without Repitch: a hole after every slice (`k6`: 0.5 is as recorded,
the formula is 0.5 + log2(studio tempo / break tempo) / 4). The soft imitation: a programmed drum machine in place of the cut
original break, reverb or width on the low end, a fat kick under everything, loudness bought with level instead of a range for
each part.

Source: research of 2026-12-29 (a dance music production book with a drum and bass chapter, 2025; a producer question and
answer from 2005; music journalism of 1997 to 2021; platform tempo values). To listen to: "Valley of the Shadows" (Origin Unknown, 1993). The step
patterns, levels, key and the 32-bar plan are own judgement.

More: `rhythm.md` R11 and R27, `bass.md` B15, `arrangement.md` A9 and A10. Break tracks: skill `djk-live`, `groovebox.md`.

Studio stock (generated): section "jungle" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G21: Dark rollers and techstep at 170

**When:** "roller", "dark", "techstep", "reese pressure", "darker and minimal" at drum and bass speed. "Roller" names a way
of building a track (an unbroken loop, long bass notes, late changes), not a subgenre; the genre here is techstep and its
descendant neuro. G14 in `genres.md` has stream patterns. In this card the snare is on 2 and 4 (steps 5 and 13).

- Tempo: 170 to 174 BPM (the genre at large runs 165 to 185); the studio's two techstep sources are made at 172.
- Swing: none. Kick, snare and hats on the grid; only the ghosts may lean (`shuffle 52` on the ghost track at most, our own
  value; a production book swings the percussion other than the kick).
- Key: minor. The studio's boxes use the flat second (E phrygian: F against E), our own choice; no source names a scale.
- Tonal centre: the reese over a mono sub, one figure of two or three notes that stays.
- What moves the body: the snare on 2 and 4 that never fails, and a bass whose tone moves while its notes do not.
- Elements: programmed kick and snare, one break on top for the grain, sub, reese, one metallic hit, one dry stab at most.
- Where the weight comes from: one range per part. Sub: a clean mono layer of its own, about 30 to 60 Hz (up to 70), no
  reverb. Kick: 60 to 100 Hz, its own bottom cut up to 60 to 80 Hz. Reese (two or more detuned saws) from about 100 Hz up.
  The snare on 2 and 4 is the loudest element, every 690 ms at 174. Bass in long notes; it moves by filter and pitch, not by
  sixteenths. The 2005 producers more often group kick and sub under a limiter on bass or master than duck the sub from the
  kick.
- The element that carries the track: the reese. Its filter is the story (G4 does the same with acid).

**Play:** the box `breaks-roller-172` or `techstep-172` is a full set (`maschine {aktion: "modul", platz: 6, werk:
"breaks-roller-172"}`). From nothing: the same four tracks as below.

```text
maschine {aktion: "neu", platz: 6, typ: "frei"}
maschine {aktion: "spur", platz: 6, was: "neu", factory: "breaks/techstep-172-a.flac", slices: 32}
maschine {aktion: "spur", platz: 6, was: "neu", geraet: "bk:drums-909"}
maschine {aktion: "spur", platz: 6, was: "neu", geraet: "bk:synth-mono"}
maschine {aktion: "spur", platz: 6, was: "neu", geraet: "bk:wavetable-reese"}
maschine {aktion: "stand", platz: 6}                        # spuren: the spur_id of every track
presets_anwenden {id: "werk:baukasten/drums-909-dnb-tight", ziel: {art: "spur", spur_id: "<spur_id of track 2>"}}
presets_anwenden {id: "werk:baukasten/synth-mono-dnb-sub", ziel: {art: "spur", spur_id: "<spur_id of track 3>"}}
presets_anwenden {id: "werk:baukasten/wavetable-reese-sine-collapse", ziel: {art: "spur", spur_id: "<spur_id of track 4>"}}
maschine {aktion: "kanal", platz: 6, ziel: 1, fader_db: 3, komp: 0.25, dist: 0.1}
maschine {aktion: "kanal", platz: 6, ziel: 2, fader_db: 2, komp: 0.3, dist: 0.1}
maschine {aktion: "kanal", platz: 6, ziel: 3, fader_db: 1.5}
maschine {aktion: "kanal", platz: 6, ziel: 4, fader_db: 3, pcf: {an: true, modus: "hp", freq: 145, reso: 0.2}}
tempo {bpm: 172}
maschine {aktion: "text", platz: 6, text: <block 1, then 2 and 3, one call each>}
maschine {aktion: "start", platz: 6, muster: 1}
```

The high pass on track 4 is not optional: without it the reese and the sub both sit on e1 and beat against each other.

The map of `breaks/techstep-172-a.flac`: kick on steps 1, 11, 17, 24, 27; snare on 5, 13, 21, 29; ghosts on 7, 11, 18, 31,
32; a struck metal hit on 3, 8, 14, 19, 24, 30, 31. So `d-2` (step 3), `c#-1` (14) and `f0` (30) are the metal accents.

```djk-muster
; spuren: bk bk bk bk
; 2 bars: kick 1 and 11, snare 5 and 13, ghosts late in the bar, sub between the kicks, reese answering in its own gaps
muster 1 2bar
spur 1  kit k6 .5 k8 0 k9 1 k23 .46
noten slice  1/16  c-2 c#-2 d-2 d#-2 e-2 f-2 f#-2 g-2 g#-2 a-2 a#-2 b-2 c-1 c#-1 d-1 d#-1 | e-1 f-1 f#-1 g-1 g#-1 a-1 a#-1 b-1 c0 c#0 d0 d#0 e0 f0 f#0 g0
spur 2
noten kick 36  1/16  x... .... ..x. .... | x... .... ..x. ....
werte vel@kick  1/16  104 . . . . . . . . . 94 . . . . . | 104 . . . . . . . . . 94 . . . . .
noten snare 38  1/16  .... X... .... X... | .... X... .... X...
werte vel@snare  1/16  . . . . 104 . . . . . . . 100 . . . | . . . . 104 . . . . . . . 100 . . .
noten ghost 38  1/16  .... ...o .... ..o. | .... ...o .o.. ...o
werte vel@ghost  1/16  . . . . . . . 30 . . . . . . 24 . | . . . . . . . 34 . 40 . . . . . 28
spur 3  kit k9 .65 k22 .3
noten sub  1/16  . . e1 ~ ~ ~ ~ ~ . . . . e1 ~ . . | . . e1 ~ ~ ~ . . . . . . f1 ~ e1 .
spur 4  kit k1 .45
noten reese  1/16  . . e1 ~ ~ ~ . e1 ~ . . . e1 ~ f1 ~ | . . e1 ~ ~ . e1 ~ . . . . e1 ~ g1 ~
```

```djk-muster
; spuren: bk bk bk bk
; the answer: the break cut (kick half repeated, metal twice, a reversed snare), the sub drops out for the second half of bar 2
muster 2 2bar
spur 1  kit k6 .5 k8 0 k9 1 k23 .46
noten slice  1/16  c-2 c#-2 d-2 d#-2 e-2 f-2 d-2 d-2 c-2 c#-2 a#-2 b-2 c-1 c#-1 e4 d#-1 | e-1 f-1 c-2 c#-2 g#-1 a-1 f#-1 g-1 c-1 c#-1 c-1 c#-1 e0 f0 g#3 g0
spur 2
noten kick 36  1/16  x... .... ..x. .... | x... .... ..x. .x..
noten snare 38  1/16  .... X... .... X... | .... X... .... X..x
werte vel@snare  1/16  . . . . 104 . . . . . . . 100 . . . | . . . . 104 . . . . . . . 100 . . 60
spur 3  kit k9 .65 k22 .3
noten sub  1/16  . . e1 ~ ~ ~ ~ ~ . . . . e1 ~ . . | . . e1 ~ ~ . . . . . . . . . . .
spur 4  kit k1 .45
noten reese  1/16  . . e1 ~ ~ ~ . e1 ~ . . . e1 ~ f1 ~ | . . e1 ~ . e1 ~ . g1 ~ . f1 ~ e1 ~ .
```

```djk-muster
; spuren: bk bk bk bk
; the four bars before a drop: snare on every beat, eighths, sixteenths rising, the last beat empty; the reese holds one note
muster 3 4bar
spur 2
noten kick 36  1/16  x... .... .... .... | .... .... .... .... | .... .... .... .... | .... .... .... ....
noten snare 38  1/16  X... X... X... X... | X.X. X.X. X.X. X.X. | XXXX XXXX XXXX XXXX | XXXX XXXX XXXX ....
werte vel@snare  1/16  40 . . . 44 . . . 48 . . . 52 . . . | 54 . 56 . 58 . 60 . 62 . 64 . 66 . 68 . | 60 62 64 66 68 70 72 74 76 78 80 82 84 86 88 90 | 82 84 86 88 90 92 94 96 98 100 102 104 . . . .
spur 4  kit k1 .45
noten reese  1/16  e1 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ | ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ | ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ | ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ . . . .
```

```strudel
// key: E:minor
// out-of-key: 2
// bars: 4
// the same reese figure for stream 2 (an instrument graph or the built-in voice); the F is the flat second
n("<[~ 0@3 0@4 ~@4 0@2 1@2] [~ 0@3 0@4 ~@4 0@2 2@2] [~ 0@3 0@4 ~@4 0@2 1@2] [~ 0@3 0@2 0@2 ~@4 -2@4]>").scale("E2:phrygian").clip(0.9).velocity(0.85)
```

**Why it works:** kick on 1 and 11 is the two-step: the kick before the second snare is pushed to the eighth before it, and
that push is the roll. Break and programmed kit hit the same backbeat, so the break adds grain without moving the weight. Sub
and reese share the notes but not the register: the sub is mono and below about 100 Hz, the reese is high passed at
145 Hz (the `kanal` call on track 4, a value of our own; teaching sources split near 100 Hz; on a stream `regler
erz/2/eq/tief` down), so the kick owns the floor on its steps.
The box writes notes one octave under the names a stream uses: `e1` in a pattern is E2 in Strudel.

**Break editing with slices:** this music edits less than jungle (our own judgement). One cut every eight bars: the metal hit twice (`d-2 d-2`),
slices 1 to 4 repeated before the snare, or one reversed snare (`e4`) into the backbeat. Keep steps 5 and 13 whole.

**Vary:** drop the break for eight bars and the programmed kit stands naked; drop the kit and the break turns thin and fast.
Half-speed hats (`speed 1/2` on track 1) is the door into G22.

**Keep it moving:**

- Every 8 bars: the reese cutoff a little up or down; one ghost added or removed.
- Every 16 bars: one track out (break, or the metal stab), or the answer pattern.
- Every 32 bars: open the reese over 16 and shut it on the one; new last note of the figure (F to G).

**Break and drop** (32 bars, then the drop):

| bars | what plays |
|---|---|
| 1 to 8 | kick out, break and reese closed, the sub long |
| 9 to 16 | drums out, reese alone with a dub echo on one note |
| 17 to 28 | hats and break back, reese cutoff rising |
| 29 to 32 | pattern 3: snare on every beat, eighths, sixteenths, the last beat empty |
| drop | pattern 1 with the reese a quarter turn more open than before the break |

Start pattern 3 with `maschine {aktion: "start", platz: 6, muster: 3, raster: "takt"}` in bar 28 and, once it runs,
`maschine {aktion: "start", platz: 6, muster: 1, raster: "ende"}` for the drop.

**Knobs and throws:**

- Reese: `maschine {aktion: "live", platz: 6, spur: 4, param: "k1", wert: 0.7, takte: 16}` (Cutoff), `param: "k3"`
  (Detune) low and steady, `param: "k11"` (Warp depth) for the growl in the build only, `param: "k18"` (Band drive) sparingly.
- Kit under water: `param: "k8"` on track 2 below 0.5, back to 0.5 on the drop. Snare: `param: "k4"` (Snare Snappy).
- Throw: the box's own echo on the drum track for one bar, sub and reese dry: `maschine {aktion: "kanal", platz: 6, ziel:
  "master", delay: -3, delay_fb: 0.5}` once, then `{aktion: "kanal", platz: 6, ziel: 2, delay: -8}` and `delay: -200` after the
  bar (the write is not tied to a beat). A send of the whole place takes the sub with it, and the echo of a sub is mud.
- Bar 16 of a phrase: `presets_anwenden {id: "werk:baukasten/fx-mangler-jungle-chops", ziel: {art: "kanal", kanal:
  "place/6"}, graph_laden: true}`, then `regler {pfad: "place/6/bk/12", nach: 1, hold_beats: 1}` (Hold Repeat).

**Into it and out of it:** in from half time (G22) by switching the pattern on the bar; from techno see A25 in
`arrangement.md`. Out: take the reese away over 16 bars and leave break and sub, or let the snare fall to beat 3 (G22) and the
tempo stays while the floor slows down. Between two tracks: work in 16 and 32 bar phrases, start the next one 16 bars before
its drop with its lows closed, swap the bass in one move and never run two subs.

**Check:** `spektrum` below 60 Hz: the sub is there between the kicks and does not stack on them. `mischung` with the dnb
target. The reese alone (mute the rest) must not have level under 100 Hz.

**Pitfall:** a washing-machine low end: two basses both playing the sub, or one bass with no split into sub and reese. Reese
detune far up, so the pitch turns sea-sick. A kick fat down to 40 Hz. The snare on beat 3 in a two-step. A sixteenth bass or
static sixteenth hats without a velocity ladder. A raw, unprocessed snare. A fill every four bars, no 8, 16 or 32 bar grid, a
second stab melody: the roller has one figure.

Source: research of 2026-12-29 (a dance music production book with a drum and bass chapter, 2025; a producer question and
answer from 2005; music journalism of 1997 and 2019; teaching articles). To listen to: "Technology" (Ed Rush & Nico, 1996), "Funktion" (Ed Rush &
Optical, 1997), "Messiah" (Konflict, 2000). Ratios between levels and kick length are not documented; step patterns, key,
box settings and the 32-bar plan are own judgement.

More: `bass.md` B8 and B15, `sound.md` for the reese, `motion.md` for the long filter ride.

Studio stock (generated): section "drum and bass" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G22: Half time

**When:** "half time", "slow it down without slowing it down", "weight", "heavy but sparse", a breath between two rollers.

- Tempo: 170 BPM felt as 85. The tempo does not change; only the snare moves.
- Swing: hats may swing (`shuffle 54`), kick and snare stay on the grid.
- Key: minor; one chord. Dark or dub, both work.
- Tonal centre: the sub, long notes with room behind them.
- What moves the body: one huge snare on beat 3 of every bar, and a wait that is long enough to lean into.
- Elements: kick on 1 (and one pickup), snare on 3, fine hats, sub, one echoing sound. Holes are an element.
- The element that carries the track: the snare and its tail.

**Play:** one box with four tracks holds both patterns: the half time break, a 909 under it, the sub, and a techstep break
that pattern 2 plays at half speed.

```text
maschine {aktion: "neu", platz: 7, typ: "frei"}
maschine {aktion: "spur", platz: 7, was: "neu", factory: "breaks/halftime-170-a.flac", slices: 32}
maschine {aktion: "spur", platz: 7, was: "neu", geraet: "bk:drums-909"}
maschine {aktion: "spur", platz: 7, was: "neu", geraet: "bk:synth-mono"}
maschine {aktion: "spur", platz: 7, was: "neu", factory: "breaks/techstep-172-a.flac", slices: 32}
maschine {aktion: "stand", platz: 7}                        # spuren: the spur_id of every track
presets_anwenden {id: "werk:baukasten/drums-909-dnb-tight", ziel: {art: "spur", spur_id: "<spur_id of track 2>"}}
presets_anwenden {id: "werk:baukasten/synth-mono-dnb-sub", ziel: {art: "spur", spur_id: "<spur_id of track 3>"}}
maschine {aktion: "kanal", platz: 7, ziel: 1, fader_db: 4}
maschine {aktion: "kanal", platz: 7, ziel: 2, fader_db: 4, komp: 0.3, dist: 0.15}
maschine {aktion: "kanal", platz: 7, ziel: 3, fader_db: 4}
maschine {aktion: "kanal", platz: 7, ziel: 4, fader_db: 4}
tempo {bpm: 170}
maschine {aktion: "text", platz: 7, text: <block 1, then 2, one call each>}
maschine {aktion: "start", platz: 7, muster: 1}
```

```djk-muster
; spuren: bk bk bk bk
; track 1: the half time break, track 2: kick and snare underneath, track 3: sub
muster 1 2bar
spur 1  kit k6 .5 k8 0 k9 1 k23 .5
noten slice  1/16  c-2 c#-2 d-2 d#-2 e-2 f-2 f#-2 g-2 g#-2 a-2 a#-2 b-2 c-1 c#-1 d-1 d#-1 | e-1 f-1 f#-1 g-1 g#-1 a-1 a#-1 b-1 c0 c#0 d0 d#0 e0 f0 f#0 g0
spur 2  shuffle 54
noten kick 36  1/16  x... .... .... .... | x... .... ..x. ....
werte vel@kick  1/16  96 . . . . . . . . . . . . . . . | 94 . . . . . . . . . 70 . . . . .
noten snare 38  1/16  .... .... X... .... | .... .... X... ....
werte vel@snare  1/16  . . . . . . . . 100 . . . . . . . | . . . . . . . . 100 . . . . . . .
noten ghost 38  1/16  .... .... .... ..o. | .... .o.. .... ..o.
werte vel@ghost  1/16  . . . . . . . . . . . . . . 24 . | . . . . . 30 . . . . . . . . 22 .
spur 3  kit k9 .65 k22 .3
noten sub  1/16  . . . . a1 ~ ~ ~ . . . . . . . . | . . a1 ~ . . . . . . . . g1 ~ ~ ~
```

```djk-muster
; spuren: bk bk bk bk
; any two-step break as half time: track 4 plays one bar of it at half speed, two bars of music, an octave down
muster 2 2bar
spur 3  kit k9 .65 k22 .3
noten sub  1/16  a1 ~ ~ ~ . . . . . . . . . . g1 ~ | a1 ~ ~ . . . . . c2 ~ ~ . . . . .
spur 4  1bar speed 1/2  kit k6 .25 k8 0 k9 1 k23 .5
noten slice  1/16  c-2 c#-2 d-2 d#-2 e-2 f-2 f#-2 g-2 g#-2 a-2 a#-2 b-2 c-1 c#-1 d-1 d#-1
```

The snares of the techstep break are its slices 5 and 13; at half speed they land on beat 3 of both bars.

```strudel
// kit
// bars: 4
// the same feel on a kit stream: kick 1, snare 3, hats quiet, one pickup into bar 4
stack(
  s("<[bd ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~] [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~] [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~] [bd ~ ~ ~ ~ ~ ~ bd ~ ~ bd ~ ~ ~ ~ ~]>").velocity(0.95),
  s("~ ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~").velocity(1),
  s("<[~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ sd ~] [~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ ~ ~ sd]>").velocity(0.2),
  s("hh*16").velocity("[0.35 0.16 0.24 0.16]*4")
)
```

**Why it works:** the ear keeps the fast grid from the hats and hears the snare only once per bar, so the same tempo feels
twice as wide. Room after the snare is where the echo, the sub and the dancer's bend go. The sub starts off the kick and off
the snare, so all three are heard one at a time.

**Break editing with slices:** `breaks/halftime-170-a.flac` has kick on steps 1, 11, 17, 31 and the big snare on 9 and 25
(`g#-2`, `c0`). Cuts that work: the snare slice twice in a row for a double (`c0 c0`), the last four slices replaced by
reversed ones (`e0` reversed is `g#5`), and nothing else.

**Vary:** `maschine {aktion: "modul", platz: 7, werk: "halftime-dub-170"}` is a half-time box with chord, call and echo. A
dub siren once per 16 bars (`werk:baukasten/dub-siren-two-tone`).

**Keep it moving:**

- Every 8 bars: one extra kick before the snare, or one kick less.
- Every 16 bars: the sub figure changes its second note; a throw on one snare.
- Every 32 bars: back to the two-step, or the drums out and the bass alone for four.

**Break and drop** (the half time is often the break itself):

| bars | what plays |
|---|---|
| 1 to 16 | half time, sub and echo, no hats after bar 8 |
| 17 to 24 | pad and siren, no kick, the snare still on 3 |
| 25 to 30 | hats in sixteenths, snare on 3 and then on 2 and 4 |
| 31 to 32 | roll, one beat of silence |
| drop | back to the full two-step on the one: start the G21 box and stop this one, both with `raster: "takt"` |

**Knobs and throws:** snare tail `maschine {aktion: "live", platz: 7, spur: 2, param: "k11", wert: 0.7}` (Snare Decay) on a
drums-909 track, back to 0.5 before the drop. Half time of a whole running strip for one bar: load
`werk:baukasten/fx-mangler-half-time-drop` on it (`presets_anwenden`, `graph_laden: true`), then `regler {pfad:
"place/7/bk/11", nach: 1, hold_beats: 4}`. Dub throw on the snare: `regler {pfad: "place/7/send/3", nach: 0, ab: "schlag",
hold_beats: 1}` sent during beat 2; in pattern 1 the sub rests on beat 3, so the echo carries no sub.

**Into it and out of it:** switch the pattern on the bar line (`maschine {aktion: "start", platz: 7, muster: 2, raster:
"takt"}`); no tempo change, no crossfade. It is also the bridge for A25 in `arrangement.md`.

**Check:** `pegel` per place; the snare is the loudest hit of the bar. Listen for the wait: if it feels like a mistake, the
tail is too short or the sub fills the gap with too many notes.

**Pitfall:** filling the space. Sixteenth bass, extra percussion, a melody: each one turns half time back into busy drum and
bass. Also a snare without weight: a thin snare once per bar is nothing.

Source: research of 2026-12-29 (music journalism of 1997, a drum and bass teaching source): the snare on beat 3 at 170 to
175, felt as 85 to 87. To listen to: "Marka" (Dub Phizix & Skeptical feat. Strategy, 2011). The holes, the echo, the way in and
out and the patterns are own judgement.

More: `bass.md` B10 and B15, `rhythm.md` R10, `harmony.md` for the one-chord bed.

Studio stock (generated): section "drum and bass" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).
