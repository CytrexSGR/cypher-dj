# Rock as a band: from a clean verse to heavy

One family in the form of `genres.md`: G33 is the classic band, G33a the heavy step, G33b the way from techno into rock and back.
Every pattern is written by us as an idiom; none is taken from a record.

## G33: Rock, from classic to heavy

**When:** "rock", "a band", "guitars", "classic rock", "hard rock", "grunge", "make the chorus big".

- Tempo (common idiom spans, not measured): classic 70 to 140 BPM, hard 85 to 170, grunge 95 to 130, heavy 85 to 220. Below: 112.
- Feel: straight eighths, snare on 2 and 4, a little behind the grid; kick, bass and guitars stay on it. `.late(0.008)` is
  about 17 ms here; drummers asked to lay back played 21 to 27 ms late at 96 BPM.
- Key: E minor, or a low string tuned down to D (G33a). Tonal centre: the riff; bass and kick lock to it.
- Steps: clean verse, crunch riff, open chorus, heavy (G33a). One step per section, with a fill or a stop before it.
- Cymbal ladder: closed hat, half open hat (here `oh`, played softly), ride, and a crash on the one of the new section.
- Two guitars, two jobs: **doubling** (the same figure as a second take, hard left and right) or **weaving** (another register,
  other places in the bar, 20 to 30 % quieter). One per section; both at once turns to mud.
- Presets: "Kerbside Crunch" and "Far Side" (riff pair), "Glass Jangle" (clean), "Basement Wall" (chorus), "Round Finger"
  (bass), "Long Plea" (lead). More: `presets_suchen {genre: ["rock"], by_role: true}`.
- Drum blocks use kit names. The recorded kit presets ("Dry Backbeat Kit", "Big Room Kit") take notes instead: `bd` 36, `rim`
  37, `sd` 38, rimshot 40, `lt` 45, `mt` 47, `ht` 48 (floor tom 41), `hh` 42, `oh` 46, `cr` 49, `rd` 51.

**Play: start with intent, the riff from bar one.** Full riff, full level, kick and bass on its accents, crash on the one. A
listener heard the start of one of our pieces as a band still warming up: it opened on one guitar alone, with muted notes
dropping out at random and a ticking hat. No feeling the way in, no notes left to chance.
```strudel
// kit
// bars: 8
// crash on the first one, kick under the riff accents, late backbeat, one ghost; bar 8 runs down the toms
stack(
  s("<cr ~ ~ ~ ~ ~ ~ ~>").velocity(0.95),
  s("<[bd ~ ~ ~ ~ ~ bd ~ bd ~ ~ ~ bd ~ ~ ~] [bd ~ ~ ~ ~ ~ bd ~ bd ~ ~ ~ bd ~ bd ~]>").velocity("[0.95 0.85]*2"),
  s("<[~ sd ~ sd]!7 [~ sd [sd sd ~ ~] ~]>").late(0.008).velocity("0.9 0.9 [0.55 0.7 0.7 0.7] 0.95"),
  s("~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ ~").velocity(0.25),
  s("<[hh*8]!7 [hh*4 ~]>").velocity("[0.8 0.55]*4"),
  s("<~ ~ ~ ~ ~ ~ ~ [~@10 ht ht mt mt lt lt]>").velocity("0.7 0.8 0.9 [0.85 0.95]")
)
```
```strudel
// key: E:minor
// bars: 4
// guitar 1: question, answer, question again, a closing walk. The soft single notes are palm muted
note(cat(
  "[e2,b2,e3]@3 e2 ~ ~ [g2,d3]@2 [a2,e3]@2 e2 e2 [g2,d3]@2 e2 ~", "[e2,b2,e3]@3 e2 ~ ~ [g2,d3]@2 [a2,e3]@3 ~ [d3,a3]@2 [d3,a3]@2",
  "[e2,b2,e3]@3 e2 ~ ~ [g2,d3]@2 [a2,e3]@2 e2 e2 [g2,d3]@2 e2 ~", "[e2,b2,e3]@3 e2 ~ ~ [g2,d3]@2 [a2,e3]@2 [a2,e3]@2 [g2,d3]@4"
)).clip("0.9 0.6 0.85 0.8").velocity(cat(
  "0.95@3 0.4 0.4 0.4 0.88@2 0.92@2 0.42 0.4 0.85@2 0.42 0.4", "0.95@3 0.4 0.4 0.4 0.88@2 0.92@3 0.4 0.9@2 0.92@2",
  "0.95@3 0.4 0.4 0.4 0.88@2 0.9@2 0.4 0.45 0.88@2 0.4 0.4", "0.95@3 0.4 0.4 0.4 0.88@2 0.9@2 0.92@2 0.95@4"
))
```
```strudel
// key: E:minor
// bars: 4
// bass: starts with the kick, out of the way when the snare rings alone
note(cat("e1@3 ~@3 g1@2 a1@3 ~ g1@3 ~", "e1@3 ~@3 g1@2 a1@3 ~ d2@2 d2@2", "e1@3 ~@3 g1@2 a1@3 ~ g1@3 ~", "e1@3 ~@3 g1@2 a1@4 g1@4"))
  .clip(0.9).velocity("0.95 0.8 0.9 0.82")
```
To double, put guitar 1's text on a second track with velocities 0.03 to 0.06 lower and its own timing drift (`rhythm.md` R32).
**The verse takes things away:** side stick, clean guitar, long bass notes. Quiet is fewer things, not the same band turned down.
```strudel
// kit
// bars: 4
// side stick on 2 and 4, soft hats; bar 4 asks for the next bar with a small kick pickup
stack(
  s("<[bd ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~ ~ ~]!3 [bd ~ ~ ~ ~ ~ ~ ~ bd ~ bd ~ ~ ~ bd ~]>").velocity(0.6),
  s("~ rim ~ rim").late(0.008).velocity(0.55),
  s("hh*8").velocity("[0.45 0.25]*4")
)
```
```strudel
// key: E:minor
// bars: 4
// clean guitar, let ring: two bars that ask, two that answer and end open
note(cat("e3 b3 e4 g4 b3 e4 g4 b3", "c3 g3 c4 e4 g3 c4 e4 g3", "a2 e3 a3 c4 e4 c4 a3 e3", "d3 a3 d4 f#4@3 ~@2"))
  .clip(1).velocity("0.65 0.45 0.55 0.5")
```
```strudel
// key: E:minor
// bars: 4
note(cat("e1@6 ~@2 e1@6 ~@2", "c2@6 ~@2 c2@8", "a1@6 ~@2 a1@8", "d2@8 ~@2 b1@4 d2@2")).clip(0.95).velocity(0.6)
```

**Turning into the chorus:** the hat opens, the snare grows, the toms run down, the guitar leaves its last beat out. Then all
changes on one downbeat: crash, ride, a busier kick, open power chords, bass in eighths.
```strudel
// kit
// bars: 2
// the last two verse bars: open hat lift, then a snare that grows stroke by stroke and four tom hits
stack(
  s("<[bd ~ bd ~ bd ~ bd ~ ~ ~ ~ ~ ~ ~ ~ ~] [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]>").velocity(0.85),
  s("<[~ sd ~ sd] [~ sd [sd sd sd sd] ~]>").velocity("<0.85 [0.85 0.85 [0.5 0.6 0.72 0.9] 0]>"),
  s("<[oh*8] ~>").velocity("[0.45 0.3]*4"),
  s("<~ [~@12 ht mt mt lt]>").velocity("0.75 0.85 0.9 [0.9 1]")
)
```
```strudel
// kit
// bars: 8
stack(
  s("<cr ~ ~ ~ ~ ~ ~ ~>").velocity(1),
  s("bd ~ ~ ~ ~ ~ bd ~ bd ~ bd ~ ~ ~ bd ~").velocity("[0.95 0.82]*2"),
  s("<[~ sd ~ sd]!7 [~ sd ~ [sd ~ sd sd]]>").late(0.008).velocity("<[0.95 1]!7 [0.95 [1 1 1 [0.7 0.9]]]>"),
  s("rd*8").velocity("[0.7 0.5]*4")
)
```
```strudel
// key: E:minor
// bars: 4
note(cat(
  "[e2,b2,e3]@6 [e2,b2,e3]@2 [e2,b2,e3]@4 [e2,b2,e3]@4", "[c3,g3,c4]@6 [c3,g3,c4]@2 [c3,g3,c4]@4 [d3,a3,d4]@4",
  "[g2,d3,g3]@6 [g2,d3,g3]@2 [g2,d3,g3]@4 [g2,d3,g3]@4", "[d3,a3,d4]@8 [a2,e3,a3]@4 [b2,f#3,b3]@4"
)).clip(0.93).velocity("0.95 0.8 0.9 0.85")
```
```strudel
// key: E:minor
// bars: 4
note(cat("e1 e1 e1 e1 e1 e1 e1 d2", "c2 c2 c2 c2 c2 c2 d2 d2", "g1 g1 g1 g1 g1 g1 g1 e1", "d2 d2 d2 d2 a1 a1 b1 b1"))
  .clip(0.85).velocity("[0.92 0.75]*4")
```

**The lead: short calls, then rests.**
```strudel
// key: E:minor
// bars: 4
// a call, a bar of nothing, a lower answer, nothing. Only the long top note is hit full, so it is pulled up from below
note(cat("~@2 b4 d5 e5@7 ~@5", "~", "~@2 d5 b4 a4@3 g4 e4@6 ~@2", "~"))
  .clip(1).velocity(cat("0.75@3 0.8 1@12", "0.7", "0.8@3 0.75 0.85@3 0.7 0.8@8", "0.7"))
```

- **Why it works:** kick and backbeat are most of what is heard. With the low parts tied to them, cymbals and guitars can tell the
  sections apart without a tempo change. A lead that stops gives the riff its answer.
- **Vary:** a solo over the verse riff; the hat in sixteenths for the last chorus; a stop on the one instead of a fill; an organ on
  the guitar's rhythm, low; a half time bar (snare on 3) before the solo.
- **Check:** bass against kick, step by step. A crash at a section start, not one a bar; no fill or one in eight bars. Hats and
  ride in two strengths, ghosts at a quarter to a third of the backbeat. If the rhythm guitars cover the lead (`djk-measure`),
  turn them down until the lead is in front.
- **Pitfall:** what gives a machine away: every hit on the grid at one velocity; a snare roll of identical strokes; one cymbal for
  the whole song; a fill every four bars; guitar strokes, lengths and muting that repeat exactly on every pass; lead runs and bends
  that all come the same; a bass that runs between the kicks; the theme coming back unchanged. A fixed snare delay on every stroke
  is a machine too: let it drift (R32).

Source: Câmara, Sioros and Danielsen, 2020, microtiming of the backbeat; Payne, 2009, ghost notes; Geary, 2024, drum patterns at
section changes; Byers, 2008, bass with the kick; a Sound On Sound interview with Butch Vig on doubled guitars. Opening,
patterns, levels and the guitar and lead giveaways: own practice in this studio, with remarks of a listener and a listening model.

Studio stock (generated): section "rock" of `studio-stock.md` (graphs, presets, kits, mix target, gaps).

## G33a: The heavy step, a riff in drop D

**When:** "heavier", "metal", "chug", "drop D", "breakdown", "gallop".

- Tempo 130 to 160 BPM for this chug. Low string at D2, power chords of root and fifth, no third.
- "Steel Chug" (guitar), "Clank Lock" (bass), "Slow Anvil Kit" for slow riffs, "Big Room Kit" for big ones.
- Muted strokes are short (about 0.6 of a sixteenth) and softer, accents long and hard, on the same steps as the kick.
- Get there in four bars: crash and let the chord ring; half time; the low chug; then the double kick.

**Play:**
```strudel
// key: D:minor
// bars: 4
// the chug asks on the low string, open fifths answer; bar 4 stops short
note(cat(
  "[d2,a2] d2 d2 d2 d2 d2 [d2,a2] d2 [d2,a2] d2 d2 d2 d2 d2 [d2,a2] d2", "[d2,a2] d2 d2 d2 d2 d2 [f2,c3]@2 [g2,d3]@4 [f2,c3]@2 [a2,e3]@2",
  "[d2,a2] d2 d2 d2 d2 d2 [d2,a2] d2 [d2,a2] d2 d2 d2 d2 d2 [d2,a2] d2", "[d2,a2] d2 d2 d2 d2 d2 [a2,e3]@2 [g2,d3]@4 ~@4"
)).clip("<[0.9 0.6 0.6 0.6 0.6 0.6 0.9 0.6]*2 [0.9 0.6 0.6 0.6 0.6 0.6 0.9@10]>")
  .velocity("<[0.95 0.55 0.6 0.58 0.6 0.55 0.92 0.58]*2 [0.95 0.55 0.6 0.58 0.6 0.55 0.9@2 0.92@4 0.9@2 0.92@2]>")
```
```strudel
// key: D:minor
// bars: 4
// bass: the low D in eighths; where the guitar moves it moves under it, one octave down, and stops where the guitar stops
note(cat("d2 d2 d2 d2 d2 d2 d2 d2", "d2 d2 d2 f1 g1 g1 f1 a1", "d2 d2 d2 d2 d2 d2 d2 d2", "d2 d2 d2 a1 g1 g1 ~ ~"))
  .clip(0.85).velocity("[0.92 0.75]*4")
```
```strudel
// kit
// bars: 2
stack(
  s("<[bd ~ ~ ~ ~ ~ bd ~ bd ~ ~ ~ ~ ~ bd ~] [bd ~ ~ ~ ~ ~ bd ~ bd ~ ~ ~ bd ~ bd ~]>").velocity("[0.95 0.85]*2"),
  s("~ sd ~ sd").velocity("0.95 0.9"),
  s("hh*8").velocity("[0.8 0.55]*4")
)
```

For the breakdown go to half time: snare on 3 only; the guitar plays D2 with its fifth and the bass D2 alone, both on the
kick's steps and nowhere else.
```strudel
// kit
// bars: 2
stack(
  s("<[bd ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~ bd bd ~ ~] [bd ~ ~ ~ ~ ~ bd ~ ~ ~ bd ~ bd bd ~ bd]>").velocity(0.95),
  s("~ ~ sd ~").velocity(1),
  s("rd*4").velocity("0.75 0.55")
)
```

- **Why it works:** the gaps are part of the riff; half time halves the felt speed while the sixteenth grid stays.
- **Vary:** a gallop, an eighth and two sixteenths on every beat (never a triplet, the first one long and accented); double kick in
  sixteenths with two strengths for the last chorus.
- **Check:** chug and accent differ in velocity and length; in the breakdown no note stands where the kick is silent.
- **Pitfall:** chugs a full sixteenth long, three equal notes for a gallop, a crash every bar, a second guitar that is only a delay.

Source: Guitar World lessons on palm muting and the gallop; Whack Studio, double bass drumming; lastlight.rocks on breakdowns.
Patterns: own practice in this studio.

## G33b: Techno into rock and back, live

**When:** the human wants "guitars over this" or "go rock", or back to the machine afterwards.

- Keep the tempo and add one rock element at a time, each for 8 bars: a snare on 2 and 4 over the running kick, then a muted
  guitar chug on its own track ("Milestone Chug", filter opening slowly), then the ride, then the rock kick.

**Play:** the chug, then the last two steps (ride, rock kick), written short here at 4 bars each.
```strudel
// key: E:minor
// bars: 2
note(cat("e2 e2 [e2,b2] e2 e2 e2 [e2,b2] e2", "e2 e2 [e2,b2] e2 [g2,d3]@2 [a2,e3]@2"))
  .clip("<0.5 0.75>").velocity("<[0.5 0.45 0.9 0.45]*2 [0.5 0.45 0.9 0.45 0.95 0.95 0.95 0.95]>")
```
```strudel
// kit
// bars: 8
// ride joins the four on the floor, then the rock kick; bar 8 rolls up and leaves a hole
stack(
  s("<[bd*4]!4 [bd ~ ~ ~ ~ ~ bd ~ bd ~ ~ ~ bd ~ ~ ~]!3 [bd ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]>").velocity(0.9),
  s("<[~ sd ~ sd]!7 [sd!15 ~]>").velocity("<0.8!7 [0.3 0.32 0.36 0.4 0.42 0.47 0.5 0.55 0.57 0.63 0.67 0.72 0.78 0.83 0.9 0]>"),
  s("<[rd*8]!7 ~>").velocity("[0.6 0.4]*4")
)
```

After the roll comes the G33 chorus: crash, power chords, bass in eighths.
- **Why it works:** the backbeat is the smallest piece of rock: the machine keeps running while the ear changes over.
- **Vary:** back to techno: after the last chorus crash the drums stop, the guitar keeps its eighths, the four on the floor comes
  in under it and the crash goes into an echo; thin the guitar over 8 bars. Over drum and bass the bridge is a half time rock beat
  for 4 bars. More on big moves: `arrangement.md` A20.
- **Check:** at every step one thing is new. Never two kicks: mute the techno kick on the bar this one takes over.
- **Pitfall:** swapping the whole band in at once, or a chug louder than the kick.

Source: a Sound On Sound interview of 2008 and a second-hand account of one of 1996, both with producers who put rock guitars
into dance music; not tested on a dance floor. Order of steps and patterns: own practice in this studio.
