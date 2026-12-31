# Genres from the reggae family: rub-a-dub and lovers, dancehall, ska and rocksteady

Three cards in the form of `genres.md`. G13 there is roots and dub reggae with the one drop and G23 in `genres-rolling.md` is the
steppers side of dub; G30 here is the slower rub-a-dub and lovers side, G31 is dancehall, G32 is ska and rocksteady. Every pattern
is written by us as an idiom; none is taken from a record. Horns in all three are played, not held: see "Players" at the end.

## G30: Rub-a-dub and lovers rock

**When:** "rub-a-dub", "lovers", "lovers rock", "deejay riddim", "singjay", "early eighties reggae", or a reggae that should be
quieter and emptier than G13.

- Tempo: rub-a-dub 72 to 86 BPM, counted slowly: kick and rim on beats 2 and 4, the eighth-note hat is the pulse one hears
  (144 to 170 a minute). Lovers rock comes in two counts: ballads at 76 to 82 like this, the pop kind at 118 to 124 with a one
  drop on beat 3. Writing one kick per bar at 76 is the common error: it sounds half as fast.
- Swing: straight to 54 % on the eighths. Lovers rock is played very close to the grid (about 3 ms of spread was measured in one
  data set, against about 14 ms for reggae in the same set).
- Key: minor, A, D or G; one chord or two. Lovers rock also in major with richer chords.
- Tonal centre: the bass. It leads, sits a little behind the beat and leaves holes; the chop only marks time.
- What moves the body: the gap. Drums and bass carry, everything else is short.
- Elements: kick and rim together on steps 5 and 13, eighth hats, a chop on steps 3, 7, 11 and 15, a bass figure that rolls into
  its target note, an organ chop or a held organ, a quiet single-note guitar doubling the bass. Lovers rock adds electric piano and
  strings that answer in the second half of the bar.
- The element that carries the track: the bass figure and the voice over it.
- Where the weight comes from: a round mono bass in the middle register of the instrument, held notes, little top. No horn section
  in rub-a-dub as a rule: where a horn line is wanted, the guitar or the keys play it.

**Play:**

```strudel
// kit
// bars: 4
// kick and rim on beats 2 and 4, eighth hats, a soft open hat before beats 3 and 1; a rim pickup closes bar 4
stack(
  s("~ ~ ~ ~ bd ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~").velocity(0.9),
  s("<[~ ~ ~ ~ rim ~ ~ ~ ~ ~ ~ ~ rim ~ ~ ~]!3 [~ ~ ~ ~ rim ~ ~ ~ ~ ~ ~ ~ rim ~ rim rim]>").velocity(0.75),
  s("hh*8").velocity("[0.45 0.25]*4"),
  s("<~ [~ ~ ~ ~ ~ ~ oh ~ ~ ~ ~ ~ ~ ~ oh ~]>").velocity(0.25)
)
```

```strudel
// key: A:minor
// bars: 2
// the bass: nothing on the one, a rolled pickup, gaps in the middle of the bar
note(cat(
  "~@2 a1@2 ~ a1 c2@2 ~@2 d2@2 c2@2 a1@2",
  "~@2 a1@2 ~ e2 d2@2 ~@2 c2@2 g1@2 a1@2"
)).clip(0.9).velocity(0.85)
```

```strudel
// key: A:minor
// bars: 2
// the chop: short, on every offbeat eighth, two strengths
note(cat(
  "~ ~ [a3,c4,e4] ~ ~ ~ [a3,c4,e4] ~ ~ ~ [a3,c4,e4] ~ ~ ~ [a3,c4,e4] ~",
  "~ ~ [a3,c4,e4] ~ ~ ~ [a3,c4,e4] ~ ~ ~ [a3,c4,e4] ~ ~ ~ [g3,b3,e4] ~"
)).clip(0.2).velocity("[0 0 0.75 0 0 0 0.85 0]*2")
```

```strudel
// key: A:minor
// bars: 4
// the answer of the keys or strings: it waits for the second half of the bar and leaves bar 1 and 3 to the voice
note("<~ [~@8 [a4,c5]@4 [g4,b4]@4] ~ [~@8 [e4,a4]@8]>").clip(0.95).velocity(0.5)
```

**Why it works:** two beats per bar carry kick and rim, so the bar rocks instead of marching, and the chop sits between all four
beats. The bass starts after the one and stops before the next drum hit, which gives the voice the room it needs.

**Vary:** drop bass and chop for half a bar and come back together on the one, every 4 or 8 bars: the band plays the mixer's cut
itself. A version cut takes the voice and the keys out and lets the bass vary its figure. For the pop kind of lovers rock take
the tempo to 120, put the one drop on beat 3, the bass in quarters and the chop quietly on steps 5 and 13.

**Keep it moving:**

- Every 4 bars: a rim pickup or a tom fall of two sixteenths, never a long roll.
- Every 8 bars: one part out, one back.
- Every 16 bars: the version, bass and drums with echo on single hits.

**Check:** `mischung` with `ziel` `dub`, the curves only as a rough guide. Count the kicks: two per bar. The chop must be shorter
than an eighth. You should be able to hum the bass alone.

**Pitfall:** full strummed chords, a horn carpet, a busy high bass, one kick per bar at a slow tempo, and lovers rock played with
a hard kick, a loud chop and dub echo, which is roots with a love text.

Source: research of 2026-12-30 (a thesis on reggae microtiming, a book on the rub-a-dub studios and players, drum data sets, our
own tempo measurements). Own judgement: the patterns, levels and the bar plan.

More: `bass.md` for a melodic bass, `harmony.md` for the two-chord vamp, `mix.md` for echo sends, G13 in `genres.md`.

Studio stock (generated): section "reggae" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G31: Dancehall

**When:** "dancehall", "digital reggae", "digi", "ragga", "bashment", "computer riddim".

- Tempo: the early digital riddims 76 to 86 BPM, the sparse kind 78 to 96, the dense kind of the nineties 98 to 120.
- Swing: straight. The life is in small shifts: a snare a few milliseconds after the hat, a bell or quiet snare 10 to 25 ms late
  while kick and hat stay strict.
- Key: minor; one or two chords.
- Tonal centre: a short synthetic bass that repeats one bar.
- What moves the body: the riddim does not grow. One loop of 2 to 4 bars carries the whole song and only the voice and the drops
  change.
- Elements: drum machine kit, kick and snare on the beats, sixteenth hats with every second one quiet, a short bass in sixteenths
  or eighths, a keyboard chord on the offbeats, a bell or rim figure, a brass stab now and then.
- The element that carries the track: the riddim figure as a whole, bass first.
- Where the weight comes from: a short bass with a hard front and a dry kick. No long reverb on the low end.

**Play:**

```strudel
// kit
// bars: 1
// digital riddim: kick on every beat, snare on 2 and 4 with ghosts on 1 and 3, sixteenth hats loud and quiet
stack(
  s("bd*4").velocity("[0.95 0.75]*2"),
  s("sd*4").velocity("[0.2 0.9]*2"),
  s("hh*16").velocity("[0.7 0.3]*8")
)
```

```strudel
// key: A:minor
// bars: 2
// the bass: short notes, a one-bar figure that turns once in bar 2
note(cat(
  "a1 a1 ~ a1 ~ ~ c2 ~ a1 a1 ~ g1 ~ a1 ~ ~",
  "a1 a1 ~ a1 ~ ~ c2 ~ d2 d2 ~ c2 ~ g1 ~ ~"
)).clip(0.6).velocity(0.85)
```

```strudel
// key: A:minor
// bars: 2
// the keyboard chord on the offbeats, very short
note(cat(
  "~ ~ [a3,c4,e4] ~ ~ ~ [a3,c4,e4] ~ ~ ~ [a3,c4,e4] ~ ~ ~ [a3,c4,e4] ~",
  "~ ~ [a3,c4,e4] ~ ~ ~ [a3,c4,e4] ~ ~ ~ [f3,a3,d4] ~ ~ ~ [g3,b3,d4] ~"
)).clip(0.25).velocity(0.6)
```

```strudel
// key: A:minor
// bars: 4
// the brass stab: only in bar 4, on the last beats, two octaves in unison
note("<~ ~ ~ [~@10 [a3,a4] ~ [c4,c5] [a3,a4]@3]>").clip(0.5).velocity(0.95)
```

For the dense kind at about 105 BPM the snare leaves the beat and claps take the pulse:

```strudel
// kit
// bars: 1
// kick on the beats with a late pickup, snare on and off the beat, claps and a bell figure above
stack(
  s("bd ~ ~ ~ bd ~ ~ ~ bd ~ ~ ~ bd ~ ~ bd").velocity(0.9),
  s("~ ~ ~ ~ sd ~ ~ sd ~ ~ sd ~ sd ~ ~ sd").velocity(0.7),
  s("~ ~ cp ~ ~ ~ cp ~ ~ ~ cp ~ ~ ~ cp ~").velocity(0.45),
  s("rim ~ ~ rim ~ ~ rim ~ rim ~ ~ rim ~ ~ rim ~").velocity(0.5),
  s("hh*16").velocity("[0.6 0.3 0.4 0.3]*4")
)
```

**Why it works:** the drums press on the beat while bass and chord fill the gaps in a fixed grid, so the smallest shift or a
missing part is heard at once. That is what the drops and the voice play with.

**Vary:** mute the voice or the chord for 4 bars, never change the loop itself much. A snare stutter of four sixteenths before
the one. For the sparse kind keep the kick on the beats, put the bass on the first beat only as one long note, and let a bell in
sixteenths with uneven accents make the tension.

**Keep it moving:**

- Every 4 bars: a drop of one beat or a stutter.
- Every 8 to 16 bars: the stab answers once; the chord goes out.
- Every 32 bars: the next voice on the same riddim.

**Check:** `mischung` with `ziel` `dub`. The kick is on every beat you meant; the hats have two strengths. Mute the chord: the
riddim must still be recognisable from bass and drums.

**Pitfall:** a roots one drop played faster, a long legato bass, a pad carpet, a new idea every 8 bars, hats at one velocity.

Source: research of 2026-12-30 (a thesis on the microtiming of reggae and dancehall riddims, interviews with programmers).
Own judgement: the patterns, levels and the bar plan.

More: `rhythm.md` for percussion layers, `bass.md` for short bass figures, `sound.md` for drum machine sounds.

Studio stock (generated): section "dancehall" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G32: Ska and rocksteady

**When:** "ska", "two tone", "rocksteady", "horns", "brass", "walking bass with offbeats".

- Tempo: ska 110 to 140 BPM, the minor horn tunes mostly 118 to 126; the fast punk-era kind 150 to 175 with straight eighths.
  Rocksteady 72 to 96, the minor horn themes 84 to 96.
- Swing: eighths at about 60 % (`.swingBy(0.2, 4)`): at 120 BPM the offbeat sits about 50 ms late. Rocksteady 58 to 62 %.
- Key: minor for the horn themes (D, E, C); major for the vocal tunes.
- Tonal centre: the bass, walking in quarters; in rocksteady it becomes a melody in halves and quarters.
- What moves the body: the chop on every offbeat against a bass that walks. Ska has a kick on every beat with weight on 2 and 4;
  rocksteady drops the one and puts kick and rim on beat 3.
- Elements: ska drums with ride, walking bass, guitar and piano chop, organ bubble, horns in unison (trumpet on top, saxophone,
  trombone below). Rocksteady: the same players, slower, fewer chops, horns only answering.
- The element that carries the track: the horn theme in the instrumentals, the voices in rocksteady.
- Where the weight comes from: an acoustic-sounding bass with a clear front, dry drums, horns that stop together.

**Play:**

```strudel
// kit
// bars: 2
// ska: kick on every beat leaning on 2 and 4, rim on 2 and 4, ride eighths, a snare pickup at the end of bar 2
stack(
  s("bd*4").velocity("[0.6 0.9]*2"),
  s("~ rim ~ rim").velocity(0.8),
  s("rd*8").velocity("[0.45 0.3]*4").swingBy(0.2, 4),
  s("<~ [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ sd sd]>").velocity(0.6)
)
```

```strudel
// key: D:minor
// bars: 4
// out-of-key: 1
// the walking bass in quarters
note(cat("d2 f2 a2 f2", "c2 e2 g2 e2", "d2 f2 a2 c3", "a#1 c2 c#2 a1")).clip(0.85).velocity(0.8)
```

```strudel
// key: D:minor
// bars: 4
// out-of-key: 2
// the chop on every offbeat, short and light
note(cat(
  "~ [d4,f4,a4] ~ [d4,f4,a4] ~ [d4,f4,a4] ~ [d4,f4,a4]",
  "~ [c4,e4,g4] ~ [c4,e4,g4] ~ [c4,e4,g4] ~ [c4,e4,g4]",
  "~ [d4,f4,a4] ~ [d4,f4,a4] ~ [d4,f4,a4] ~ [d4,f4,a4]",
  "~ [a#3,d4,f4] ~ [a#3,d4,f4] ~ [a3,c#4,e4] ~ [a3,c#4,e4]"
)).clip(0.3).velocity(0.6).swingBy(0.2, 4)
```

```strudel
// key: D:minor
// bars: 4
// out-of-key: 2
// the horns: a minor theme in two bars, then two bars of short answers and rest
note(cat(
  "~ [d3,d4] [f3,f4] [a3,a4]@3 [g3,g4] [f3,f4]",
  "[e3,e4]@3 [c3,c4]@3 ~@2",
  "~ ~ ~ [a3,a4] ~ ~ ~ [a3,a4]",
  "~@4 [f3,f4] [e3,e4] [c#3,c#4] ~"
)).clip(0.8).velocity("<0.85 0.9 1 0.95>").swingBy(0.2, 4)
```

For rocksteady take the tempo to about 86 and change the frame:

```strudel
// kit
// bars: 1
// rocksteady: kick and rim together on beat 3, the one stays empty, shuffled eighth hats
stack(
  s("~ ~ bd ~").velocity(0.9),
  s("~ ~ rim ~").velocity(0.8),
  s("hh*8").velocity("[0.5 0.3]*4").swingBy(0.2, 4)
)
```

**Why it works:** the chop takes every offbeat and nothing else, so a walking bass and a horn theme stay clear above and below.
The horns rest for half of the time; their entries are what is heard.

**Vary:** eight bars of rhythm section alone with a tom run into the theme; a solo over the unchanged chop; from ska to
rocksteady in four bars: the tempo falls by about a third, the kick leaves the quarters, the bass stops walking and sings, the
horns only answer.

**Keep it moving:**

- Every 2 bars: horns play, horns rest.
- Every 16 bars: a new solo voice or the theme again.
- Before a new part: a drum drag into the one, the horn hit on the one.

**Check:** `mischung` with `ziel` `dub`. Count how many bars in a row the horns play: more than two and they are a carpet. The
chop must not touch a beat.

**Pitfall:** horns that never stop, horns on one square velocity with identical starts, a synth pad for brass, straight eighths
where the shuffle is meant, a one drop at ska tempo.

Source: research of 2026-12-30 (drum teaching and ska style guides, interviews of the players of the time, drum data sets).
Own judgement: the patterns, levels and the bar plan.

More: `harmony.md` for the minor turns, `arrangement.md` for the form, G13 in `genres.md`.

Studio stock (generated): section "ska" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## Players

Horns, leads and drums are believed when each player behaves like one. For the three cards above:

- Horns: `synth-brass-player` for a solo line or for three parts on three tracks, `synth-brass-section` for chords and unison
  hits. A hard note (velocity .95 and more) is pulled up from below; only the first note of a phrase should be that hard. A held
  note gets its vibrato late: hold it. Let a phrase end fall away where the preset has a fall.
- Give every player his own timing: one a few milliseconds early, one late, velocities that differ from stroke to stroke. Unison
  on one grid sounds like one synthesiser.
- A horn enters after the voice has started, often in the second half of the bar, and leaves before the next line.
- Drums: ghost strokes at .2 to .4 and accents at .8 and more; a fill that is not the same twice.
