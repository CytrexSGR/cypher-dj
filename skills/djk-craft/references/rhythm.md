# Rhythm: drums, groove and percussion

Cards for the drum track of a jam or a clip: the four-on-the-floor frame, hats, backbeat, ghost notes, swing, syncopation,
percussion that interlocks, broken kicks, fills and velocity. Every pattern is for one kit track (`kit:<name>`). Steps are
counted in sixteenths: 1, 5, 9, 13 are the beats, 3, 7, 11, 15 the offbeat eighths. Tempo is the project's, so none of these
cards sets it.

## R1: Four on the floor and what sits around it

**When:** A house or techno loop from nothing, or "give me a beat". Also the check when a drum track feels empty.

**Play:**

```strudel
// kit
stack(
  s("bd*4"),
  s("~ cp ~ cp"),
  s("[~ oh]*4"),
  s("hh*16").velocity("[0.6 0.35 0.9 0.35]*4")
)
```

**Why it works:** The kick marks every beat and is the clock. Everything else lives in the gaps it leaves: the clap on steps
5 and 13 is the backbeat, the open hat sits on the offbeat eighths between the kicks, and the closed hat fills the sixteenths
with moving accents. Each part owns its own steps, so together they fill the bar without covering each other.

**Vary:** Less energy: take the clap out first (many techno loops have none), then the closed hat. More: add the closed hat
before the open hat, then a rim or perc layer (R8). Another feel: swing the hats, never the kick (R6).

**Check:** `jam {}` answers `periode_takte: 1`. Count in the text: four kicks, two claps, four open hats, up to sixteen
closed hats. `pegel` on the drum track: the kick should be the loudest hit. Listen for hats that bury the kick.

**Pitfall:** Giving every part the same loudness. A loop where all hits are equal sounds like a metronome.

## R2: Offbeat open hat

**When:** The loop has a kick and nothing that makes it move, or the hat is on the beat and fights the kick.

**Play:**

```strudel
// kit
stack(
  s("bd*4"),
  s("[~ oh]*4").clip(0.5).velocity("0.9 0.6 0.9 0.6")
)
```

**Why it works:** The offbeat eighth is the one place between two kicks where a bright sound can ring without touching either.
The ear hears kick, hat, kick, hat as one forward-leaning pulse. Cutting the tail with `clip` keeps the hat tight; a quieter
alternate hit adds a small dynamic wave for free.

**Vary:** Full length (`clip(1)`) for a loose, open feel. Closed hat on the same steps for a drier, tighter groove. Only every
second offbeat (`[~ oh] ~ [~ oh] ~`) for a sparser deep feel. A short delay return under the hat fills the room without more
notes.

**Check:** `spektrum`: the hat energy sits high and does not add to the band under 100 Hz. Listen at the kick: no hat tail
may run into the next kick.

## R3: 16th hats with accent velocities

**When:** The hats are there but the loop is stiff, or you want the groove to move without adding a part.

**Play:**

```strudel
// kit
s("hh*16").velocity("[0.6 0.35 0.9 0.35]*4")
```

A velocity ladder over four bars, with a second hat layer under it: another sample of the bank (`hh:2`, which needs a kit with at least three hat sounds, see the Pitfall), at about 55 per
cent of the first layer's level, both swung on the odd sixteenths (122 BPM, `late(0.01)` is about 20 ms):

```strudel
// kit
// bars: 4
stack(
  s("hh*16").late("[0 0.01]*8").velocity("<[0.34 0.18 0.5 0.2]*4 [0.3 0.16 0.46 0.18]*4 [0.36 0.2 0.54 0.22]*4 [0.44 0.26 0.66 0.26]*4>"),
  s("hh:2*16").late("[0 0.01]*8").velocity("<[0.18 0.1 0.28 0.1]*4 [0.2 0.12 0.3 0.12]*4 [0.23 0.14 0.33 0.14]*4 [0.3 0.18 0.42 0.18]*4>")
)
```

Played in a live session, not measured. Each bar has its own four values (a ladder, never random), the loud step is the third
sixteenth, and the last bar is the highest, so the four bars lean into the next phrase.

**Why it works:** Sixteen hits at one level are a ruler. A repeating accent figure (here the third sixteenth of each beat is
the loud one, which is the offbeat eighth) gives the hat a shape of its own. Use at least three different levels; two levels
only sounds like a toggle.

**Vary:** Next section: a two-bar version `.velocity("<[0.6 0.35 0.9 0.35]*4 [0.5 0.35 0.9 0.5]*4>")`. Thin it out by writing
rests (`[hh hh ~ hh]*4`). Layer a second hat loop so the hats change inside the bar: another sample of the bank (`hh:2`),
lower in level, with its own ladder and the same swing as the first layer (a different swing on each layer sounds sloppy,
R6; R18 is the one deliberate exception). For tension, raise the quiet steps instead of the loud ones.

**Check:** Read the pattern back from `jam {}`: three or more different values. Listen for a figure that repeats so evenly that
the ear stops hearing it; change one step every four or eight bars.

**Pitfall:** Random velocity in every step. The clip keeps 16 bars of it and then repeats them exactly (see R13), so it sounds like a mistake that comes back.
The second layer has a trap too: the sample index wraps around the bank, so in a kit with only one or two hat sounds `hh:2`
plays `hh:0` again and the layer doubles the first one. Both kits shipped with the studio (`starter` and `starter-808`)
have exactly two hat sounds, so there `hh:2` is `hh:0`; use `hh:1` for the second layer, or load a kit with more hats.
`proj_kits {name}` (or `kits {aktion: "zeige", name}`) gives the variants of each sound, so read the hat count there; a
variant that does not exist is the first one again, so listen to `hh:0`, `hh:1` and `hh:2` one after the other and check that
they differ.

## R4: Clap or snare on 2 and 4, and the variants

**When:** The loop needs a backbeat, or a backbeat is there and feels heavy-handed.

**Play:**

```strudel
// kit
s("~ cp ~ cp").early(0.005)
```

**Why it works:** The clap on steps 5 and 13 pulls the pulse into a half-time frame over the kick. Pulling it a few
milliseconds early (here 0.005 of a bar, about 10 ms at 128 BPM) while the kick stays dead on the grid makes the loop lean
forward. It is a starting value: more than a few tens of milliseconds sounds like a mistake.

**Vary:** The variants, from heavy to light: clap and snare layered (`~ [cp sd] ~ [cp sd]`); clap only on the fourth beat
(`~ ~ ~ cp`); a rim or open hat on an offbeat instead of a clap; no backbeat at all, which is normal in hard and hypnotic
techno. In melodic styles try one syncopated hit at the end of two bars and a double hit at the end of four.

**Check:** Clap steps 5 and 13 in the text; the kick has no offset. Listen to whether the clap is felt as a push or heard as
a flam. If it flams, reduce `early`.

**Pitfall:** A big reverb on a clap that is on every backbeat. The tail fills every gap and the loop loses its air.

## R5: Ghost notes

**When:** A snare or clap backbeat is there and the bar still sounds square, or the human asks for "more groove" in a
breakbeat or house feel.

**Play:**

```strudel
// kit
stack(
  s("~ sd ~ sd").velocity(1),
  s("[~ ~ ~ sd] ~ [~ ~ ~ sd] [~ ~ sd ~]").velocity(0.3)
)
```

**Why it works:** The main hits state the frame; the quiet hits (steps 4, 12 and 15) lean into it. They are felt more than
heard: the human notices the groove, not the extra notes. The gap in loudness between a ghost and a main hit is what keeps
them from becoming a second backbeat.

**Vary:** Move one ghost per four bars. Use a brighter sound for the ghosts than for the main hit. In a drum-and-bass frame let
the ghosts dance around the main snare and keep the main loop plain, while the hat and perc layers may be busier.

**Check:** Ghost velocity well below the main hit (here 0.3 against 1). `pegel`: the drum peak must not move when the ghosts
are added.

**Pitfall:** Ghosts at nearly full level: the pattern becomes a fast fill and the backbeat is lost.

## R6: Swing and shuffle written in mini-notation

**When:** The loop is stiff, or the human wants a rolling, shuffled or "jacking" feel.

**Play:**

```strudel
// kit
stack(
  s("bd*4"),
  s("[~ oh]*4"),
  s("hh*16").late("[0 0.01]*8").velocity("[0.6 0.35 0.9 0.35]*4")
)
```

**Why it works:** Swing delays every second sixteenth. `.late("[0 0.01]*8")` pushes each odd sixteenth back by 0.01 of a bar
(a sixteenth is 0.0625 of a bar), which is about 58 percent swing. The kick and the offbeat eighths stay on the grid, so the
pulse holds while the hat leans.

**Vary:** Start around the values in this table, then trust the ear. Every swung part gets the same amount (R18 is the one
deliberate exception, a laid-back backbeat with the kick fixed).

| Feel | Swing | `late` per bar |
|---|---|---|
| straight | 50 | 0 |
| dark, tight techno | 54 | 0.005 |
| house, hard groove | 58 to 62 | 0.01 to 0.015 |
| full shuffle | 66 | 0.02 |
| house percussion, the book's range | 60 to 70 | 0.0125 to 0.025 |
| drum and bass percussion, the book's two values | 61 and 71, not a range | 0.014 and 0.026 |

For an exact triplet shuffle write the pair as two thirds and one third: `s("[hh@2 hh]*8")`. For a heavier feel use `@3`.
Sources differ: some tutorials keep techno almost straight and take the groove from velocity and delay, others swing a lot.
Genre decides, not a rule. The book gives a swing range for house and two common values for drum and bass, applied to every rhythmic part except the
kick, and none for techno: the techno row above is a studio start value. (`late` per bar = 0.125 x swing - 0.0625, swing as a fraction such as 0.6, on a 1/16 grid.)
Source: Snoman 2025, house rhythms; drum and bass rhythm.

**One voice ahead or behind (microtiming).** `late` and `early` count in bars, so their milliseconds depend on the tempo:
one bar is 240000 / BPM ms (1846 ms at 130 BPM), and a shift of x bars is x * 240000 / BPM ms; back the other way,
ms * BPM / 240000 bars. Keep the kick on the grid as the anchor and move one other voice as a whole: snare or clap
`late(0.004)` to `late(0.008)` (about 7 to 15 ms at 130 BPM) leans back and feels relaxed, hats `early(0.003)` (about 5 ms)
push and feel urgent. Name the shift in ms when you report it, so the human can ask for "5 ms more" and you know what that is.
The book describes the same move for house: the kick dead on every beat, the clap or snare a few ticks off the grid, which gives the
beat a push; it names no size, so the 7 to 15 ms above is the studio's start value. Source: Snoman 2025, house drum loop.

**Check:** Timing does not show in `spektrum` or `pegel`, so read the text: the swung steps are 2, 4, 6 and so on, the kick
steps unchanged. Listen to whether hats and any shaker agree with each other, and say what you changed.

**Pitfall:** Swinging the kick, or swinging each part by a different amount without a plan (R18 does it on purpose, with the
kick fixed and the late hits quiet). The loop then feels sloppy, not loose.

## R7: Syncopation and Euclidean percussion

**When:** The grid is right but predictable, or a percussion lane should sound handmade without being random.

**Play:**

```strudel
// kit
s("rim(5,16)").velocity(0.6)
```

**Why it works:** Syncopation means hits on the weak steps (the offbeat, the sixteenth before a beat) and rests where the ear
expects one. `rim(5,16)` spreads five hits as evenly as possible over sixteen steps: gaps of 3, 3, 3, 3 and 4. It is
lopsided in a way the ear reads as groove. `rim(3,8)` gives 3, 3, 2 and is the same idea in half a bar.

**Vary:** The third number rotates the figure: `rim(5,16,3)` starts later. Try `(7,16)` for busier, `(3,16)` for sparser.
Put a Euclidean figure on a hat or tom, never on the kick. Change the lane every eight bars by changing the rotation.

**Check:** Count the hits in the text: five. Under a four-on-the-floor kick two of them land on kick steps; lower their level,
rotate, or move the figure to a higher sound (R8). Listen for the figure's lopsided shape, not its notes.

**Pitfall:** Two Euclidean lanes with the same rotation. They double each other instead of interlocking.

## R8: Rim and perc layers that interlock, not double

**When:** The loop needs a percussion layer and every attempt so far made it busier but not better.

**Play:**

```strudel
// kit
stack(
  s("bd*4"),
  s("~ ~ ~ rim ~ ~ rim ~ ~ ~ rim ~ ~ ~ ~ rim").velocity(0.6),
  s("~ ~ ~ ~ ~ ~ ~ ~ ~ lt ~ ~ ~ lt ~ ~").velocity(0.7)
)
```

**Why it works:** Kick, rim and tom use different steps (kick 1, 5, 9, 13; rim 4, 7, 11, 16; tom 10 and 14), so no two parts
hit together and each hit is heard. A rim that never lands on a kick plays against it like a counter-voice. One rhythmic job
per instrument: the kick the beat, the hat the offbeat, the rim the syncopation, the tom the accent.

**Vary:** Keep every hit short; a layer of long hits turns to wash. Change the pitch of the tom per bar, a little. Give the
rim lane its own two-bar length by writing a second bar that moves one hit.

**Check:** Write down the step set of each lane: the intersection of any two should be empty, or a deliberate accent. Listen
with the kick muted: the layer should still make rhythmic sense on its own.

**Pitfall:** Layers that copy the hat pattern at another pitch. That is volume, not groove.

## R9: Call and response in percussion

**When:** The groove is fine for four bars and then wears out, but a full change would be too much.

**Play:**

```strudel
// kit
s("<[~ ~ ~ rim ~ ~ rim ~ ~ ~ rim ~ ~ ~ ~ ~]!3 [~ ~ ~ rim ~ ~ rim ~ ~ ~ rim ~ ~ ~ rim rim]>").velocity(0.6)
```

**Why it works:** The same figure calls for three bars and the fourth bar answers with a small change at the end (two extra
hits). The ear learns the call and waits for the answer, so a tiny change reads as an event. It is the cheapest way to make
four bars feel like a phrase.

**Vary:** Another lane may call over half a bar or over two bars. Stretch the call to seven bars and answer in the eighth for
a longer phrase. Answer in a different sound for more contrast. In the book's techno, each percussion lane keeps its own call
period: one calls over three bars and is answered in the fourth, another over half a bar, another over six bars, so no two lanes
answer at the same moment. Source: Snoman 2025, techno ancillary instruments.

**Check:** `jam {}` answers `periode_takte: 4`. The answer bar differs from the others in the text. Listen to whether the
change at bar 4 pulls into bar 5.

**Pitfall:** Periods that are not 1, 2, 4, 8 or 16 bars jump where the 32-bar module wraps (`naht: true`; no period up to 16 bars: cut at 16 bars). Write odd-length figures out as a
full four or eight bars.

## R10: Broken kick patterns

**When:** Breakbeat, garage, two-step, drum and bass or broken techno, or the human finds four-on-the-floor too straight.

**Play:**

```strudel
// kit
stack(
  s("bd ~ ~ ~ ~ ~ bd ~ ~ ~ bd ~ ~ ~ ~ ~"),
  s("~ sd ~ sd"),
  s("hh*8").velocity("[0.8 0.5]*4")
)
```

**Why it works:** The kick (steps 1, 7 and 11) no longer states every beat. It plays around the snare, sometimes on a beat
and sometimes beside it. The snare on steps 5 and 13 keeps the frame, so the loop is broken and still readable. The
irregular kick spacing (6, 4, 6) is what the dancer feels as swagger.

**Vary:** Add one kick an eighth before the snare on the fourth beat (step 11 is exactly that). Move the second kick one
sixteenth later for a looser feel. In fast styles such as drum and bass keep the main loop plain and let hats and percussion
carry the detail.

**Check:** Snare steps 5 and 13 are fixed; only the kick moves. With the kick muted the pattern should still be countable.

**Pitfall:** Moving the kick and the snare at once. Change one, listen, then the other.

**Hard rule from a live set:** the kick figure is never invented. Play the textbook figure of the style (two-step: the kick
on 1 and the "and" of 3, as above or its plain variant) and nothing else under a running piece. A kick that sits off its
figure is the worst thing that can reach the master ("eine versetzte bd ist tödlich"): take it out at once, then fix it
off air. After every change to a kick, confirm where it lands with `oszilloskop {kanal, sek: 5}` (the pump dips per beat
show the positions).

## R11: Fills and the end-of-phrase change

**When:** A loop of eight or sixteen bars repeats without a turn, or a section needs to announce its end.

**Play:**

```strudel
// kit
stack(
  s("bd bd bd <bd bd bd ~>"),
  s("[~ oh]*4"),
  s("~ cp ~ cp"),
  s("hh*16").velocity("[0.6 0.35 0.9 0.35]*4"),
  s("~ ~ ~ [sd*4]").velocity("~ ~ ~ [0.4 0.55 0.75 1]").mask("<0 0 0 1>")
)
```

The same idea as a cycle of eight bars: seven equal bars and one that differs (`!7`), written once per layer, so each layer
has its own fill in bar 8 and nothing is copied seven times:

```strudel
// kit
// bars: 8
stack(
  s("<bd*4!7 [bd bd bd [bd bd]]>"),
  s("<[~ oh]*4!3 [~ oh ~ oh ~ oh ~ [oh oh]] [~ oh]*4!4>").velocity(0.5),
  s("<~!7 [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ rim ~ rim rim]>").velocity("<0.35!7 0.5>")
)
```

Played in a live session, not measured. The fill in bar 8 is small (a split last kick, an extra open hat, three rims) and the
rim gets louder in that bar only.

**Why it works:** Something small happens every four bars and something larger every eight. In the first block bar 4 loses its last kick and
gets a rising snare roll on the fourth beat, and the listener hears the phrase end before it ends. A missing hit is as good a
marker as an extra one.

**Vary:** Other markers for the last bar: a crash on the first step of the next bar, a reversed crash before it, extra
percussion, or removing the hats. Mark bar 8 or 16 with a bigger change than bar 4. New elements enter right after a marker,
never in the middle of a group of bars.

**Check:** `jam {}` answers `periode_takte: 4`. The last bar differs in the text. Listen to whether the first beat of the next
bar lands with weight. If the kick returns timidly, the fill was too long.

**Pitfall:** Every fill identical. By the third time it is a loop inside the loop.

## R12: The groove that stumbles

**When:** The human says it trips, drags or is off, although no single part sounds wrong.

**Play:**

```strudel
// kit
stack(
  s("bd*4"),
  s("[~ oh]*4").clip(0.5),
  s("hh*16").late("[0 0.01]*8").velocity("[0.6 0.35 0.9 0.35]*4")
)
```

**Why it works:** This is the repaired version. The usual causes are: a ringing hat or perc hit that runs into the next one
(shorten with `clip`); a part on steps that belong to another part; swing on the kick, or a different swing on each part; a
figure whose period is not 1, 2, 4, 8 or 16 bars and jumps at the module wrap; a bass that plays on kick steps (see the bass cards).

**Vary:** Take one part out at a time: the groove settles when the offender is gone. If a seam is the cause, rewrite the figure
as a full four bars. If the cause is feel and not timing, change one velocity step, not the structure.

**Check:** `jam {}`: `naht` must be absent. Intersect the step sets of kick and bass. Count: every hit ends before the next
one starts. Say what you found and leave the verdict to the ear.

**Pitfall:** Tidying the grid until nothing leans any more. A little swing and push are not stumbling.

## R13: Velocity work with looped randomness

**When:** Velocity should vary, but nothing should be left to chance that you cannot hear back.

**Play:**

```strudel
// kit
s("hh*16").velocity(rand.segment(16).ribbon(7, 0.5).range(0.35, 0.9))
```

**Why it works:** In this studio a random pattern is rendered into a clip of 16 bars, and that clip then repeats exactly. A
random velocity is therefore a fixed accent figure 16 bars long that you did not choose. `ribbon(7, 0.5)` takes half a bar of
the random line, from seed 7, and repeats it, so the figure comes back every eight steps, the period stays 1 bar and the ear
can follow it. Change the seed to get another figure.

**Vary:** Try seeds until the figure feels right, then keep it. For a figure that changes, write two bars with `<...>`
instead of hoping for random movement. Mix a written accent grid with a small random addition for a human feel.

**Check:** Read `jam {}`: the period stays 1 bar. Listen for a figure with one obvious accent that repeats too evenly; change
the seed.

**Pitfall:** `?`, `degradeBy` and `sometimes` used as endless variation. They differ from bar to bar, but the clip keeps only 16
bars of them and then repeats exactly.

## R14: A minimal groove with few hits

**When:** The mix is crowded, or the human wants it deep and hypnotic, with space.

**Play:**

```strudel
// kit
stack(
  s("bd*4"),
  s("[~ hh]*4").velocity(0.5),
  s("<~ [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ rim ~ ~ ~ ~ ~]>").velocity(0.6)
)
```

**Why it works:** Three parts with three jobs: the kick keeps the pulse, the hat marks the offbeat quietly, and one rim hit
every second bar is the only event. Space is part of the groove; every hit that stays out makes the others weigh more. The
repetition is the point, and one small change keeps it alive.

**Vary:** More: a second rim hit, then a closed hat on sixteenths. Less: the hat only on every second offbeat. Move the rim
hit one sixteenth every eight bars.

**Check:** Count the hits per bar (eight or fewer). `pegel`: the kick stays loud and the rest is well below it. Listen at low
volume: the groove should still be there.

**Pitfall:** Treating it as a starting point and adding parts out of boredom. Add a part only when the human asks for one.

## R15: Ride and swung hats as the groove layer

**When:** A hard-groove or house feel: the loop should roll, not just keep time.

**Play:**

```strudel
// kit
stack(
  s("bd*4"),
  s("rd*8").velocity("[0.9 0.55]*4"),
  s("hh*16").late("[0 0.012]*8").velocity(0.35)
)
```

**Why it works:** The ride on eighths with a loud-quiet pair sets a steady, metallic pulse, and the quiet swung hats add the
roll between them. The kick stays straight while the layers above it lean, so the loop swings against a fixed floor.

**Vary:** Ride on quarters only for a deeper feel. Duck the ride under the kick (`duck_durch_kick`) for a pumping tail. Add
percussion with a different swing amount only if you can hear why.

**Check:** `spektrum`: the ride and hats keep above the kick's band. Listen for whether the swung hats agree with any shaker.

**Pitfall:** A ride that rings through the whole bar. Shorten it or duck it.

## R16: The tick layer that never breathes

**When:** The human says it is exhausting or tiring, or that they cannot listen for long, usually a few minutes into a fast piece.

**Play:** Find the continuous bright layer and take it OUT, not down. A 16th hat that runs from bar 1 to bar 8 with no gap, plus a
ride on top of it, is the usual cause: at 174 BPM the 16ths alone are nearly twelve bright hits a second with no rest between them.

```strudel
// kit
// bars: 1
s("hh*16").velocity(0.4)
```

```strudel
// kit
// bars: 1
s("[~ hh]*8").velocity(0.3)
```

The first block is the wall, the second is the same layer on the offbeats only.

**Why it works:** Fatigue is not a level problem, so no fader cures it and the meter will not show it. What tires the ear is hits
per second with no gap; halving the density and removing the second bright layer keeps the pulse and puts air back in. Measured on
the master in one session: the air band fell about 5 dB with no fader touched, which was the evidence that the layer was the cause.

**Vary:** Take the ride out first and keep the 16ths, then try the other way round, and let the human say which one it was: their
answer tells you what they were actually hearing. Leave the layer out for one bar in eight. Once the density is right, a slow
filter ride on the remaining layer gives back the motion the thinning cost.

**Check:** `mischung {ziel: ...}` before and after: the `luft` band (above 6 kHz) should fall several dB (`baender` is only
answered with a `ziel`). Count the bright hits per bar in the text and name the rate per second when you report: it is the
measurement the human can hold against their ear.

**Two moves in one breath when the human is already annoyed.** A hypnotic frame brings `hh*16`; with a shaker (6 hits), a metal
hat (2), a conga (5) and open hats (4) on top, one session was called annoying after twenty minutes, and the fix took two moves:

```strudel
// kit
// bars: 1
s("[hh hh hh ~]*4").velocity(0.4)
```

(1) A hole per beat in the densest layer: 12 hits instead of 16. (2) The thinnest layer down: the metal hat 5 dB, the shaker
from six hits to four and onto steps 2, 6, 10 and 14, because its old steps (1, 4, 6, 9, 12, 14) fell exactly on the accents of
the returning hats. Then measure once and say one sentence. Counts that flag a layer: a voice that strikes all 16 steps, the
voices that are not low striking more than 28 times per bar together, or four of them on one step (the thresholds of one
session, not a law). Take onsets away before you add a voice.

**Pitfall:** Pulling the hat fader down instead. The wall stays, only quieter, and the tiredness stays with it.

## R17: A percussion layer that is not monotonous

**When:** The human says the percussion has gone monotonous, usually a few minutes after a conga or a shaker has been playing.

**Play:** Two drums, a changing figure and a hole. The example is four bars of a high and a low tone; carry the idea over sixteen
bars in the piece (eight bars is short enough that the ear learns it as a loop, sixteen is long enough not to repeat inside a
phrase).

```strudel
// key: C:minor
// bars: 4
// pitched percussion, two tones: high g4 and low c4
note(cat(
  "~ ~ g4 ~ ~ ~ ~ ~ ~ ~ c4 ~ ~ ~ ~ ~",
  "~ ~ g4 ~ ~ ~ c4 ~ ~ ~ c4 ~ ~ ~ c4 ~",
  "c4 ~ c4 ~ ~ g4 c4 ~ ~ ~ c4 ~ g4 ~ c4 ~",
  "~ ~ g4 ~ ~ ~ c4 ~ ~ ~ ~ ~ ~ ~ ~ ~"
)).gain(0.7)
```

**Why it works:** monotony has **two** sources, and adding hits only answers one of them. A layer playing **one pitch** on a **fixed
grid** is monotonous however many hits arrive: the ear stops hearing a rhythm and starts hearing a pulse. Three things fix it, in
this order:

1. **A second pitch.** A high drum and a low drum turn a pulse into a figure. This is the step that actually cures it.
2. **A changing figure, not a growing one.** A build that adds one hit per bar is still the same figure. Change the *placement*:
   shift a hit, drop a hit, let the accent move to another step.
3. **A hole.** Eight bars of percussion and then a silent bar, or a bar with one hit, makes the return of the full figure an event.
   Without the hole there is nothing to return from.

**Vary:** Move the hole to bar 5 instead of bar 8. Rotate which of the two pitches carries the syncopation every eight bars. Add a
third drum once two work; a conga set has three or four.

**Check:** `pegel` on the percussion track: with two pitches the maximum stays about the same but the **median** rises, because more
of the time is filled. Listen for whether you could hum the figure; if you cannot, it is still a pulse.

**Pitfall:** answering "monotonous" with more notes at the same pitch. That is louder monotony.

## R18: The laid-back backbeat ("hip")

**When:** The human wants it "hip", lazy, behind the beat, with more swagger, or a backbeat on 2 and 4 (R4) sounds upright
and a few milliseconds early or late is not enough.

**Play:** 134 BPM. The kick stays on the grid and leaves beat 3 empty, the backbeat comes late, and the quiet hits carry the
most lateness.

```strudel
// kit
// bars: 4
stack(
  s("bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~").velocity("<0.95 0.9 0.95 0.88>"),
  s("~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~").late(0.02).velocity(0.78),
  s("~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ sd ~").late(0.025).velocity(0.22),
  s("hh*8").late("[0 0.03]*4").velocity("<[0.30 0.14]*4 [0.28 0.13]*4 [0.32 0.15]*4 [0.34 0.16]*4>"),
  s("~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ rd").late(0.01).velocity(0.18)
)
```

Played in a live session, not measured. In milliseconds (bars times 240000 divided by BPM, computed, not measured): the snare
0.02 is about 36 ms, the ghost snare 0.025 about 45 ms, every second hat 0.03 about 54 ms, the ride 0.01 about 18 ms.

**Why it works:** Kick on steps 1 and 11, so there is nothing on beat 3 and the second half of the bar leans on the late
snare on step 13. This is a deliberate exception to the equal swing of R6, and its hat shift (0.03) is above the R6 table (up to 0.02). Each voice is late by a different amount, but never the kick: the grid stays in the kick, and the ear
measures the lateness against it. The lateness sits mostly where the level is low (ghost at 0.22, the late hats at about
half the level of the early ones), so it reads as a lean and not as a flam.

**Vary:** Narrower: snare `late(0.01)`, hats `late("[0 0.015]*4")`. Wider only while the kick stays dead on the grid. Keep the
bass in long notes (the scene wrote 12 steps and 4 steps per bar) and let the stab or chord layer take the offbeats; a busy
bass fights a late snare.

**Check:** Read the text: the kick has no `late`, the snare steps are 5 and 13, the ghost is step 15 and quiet. Say the shifts
in ms when you report them. Listen for whether the late snare still feels like a snare on 2 and 4; if it sounds like a
flam, take 0.005 off.

**Pitfall:** Every voice late by the same amount, kick included. Then the whole loop only moves, nothing leans. R4 says more than
a few tens of milliseconds sounds like a mistake: here the snare and hats go past that on purpose, which only works with the
kick fixed and the late hits quiet. One session, one ear: whether this is "hip" for this human is theirs to say.

## R19: Length is part of the groove, not only level

**When:** A bass or stab line has the right notes and the right places and still sounds like a keyboard demo, or all notes
are equally long and equally round.

**Play:** Vary the note length (`clip`) inside the bar, the way a hat varies its velocity: one figure over four bars, and a
length ladder that shortens bar by bar.

```strudel
// key: G:minor
// bars: 4
n(cat(
  "~ ~ 0 ~ ~ ~ 0 ~ ~ ~ ~ ~ ~ ~ ~ ~",
  "~ ~ 3 ~ ~ ~ 3 ~ ~ 3 ~ ~ ~ ~ ~ ~",
  "~ ~ 5 ~ ~ 5 ~ ~ 5 ~ ~ 5 ~ ~ ~ ~",
  "~ ~ ~ ~ ~ ~ ~ ~ ~ ~ 6 ~ ~ 6 6 ~"
)).scale("G1:minor").clip("0.7 0.6 0.45 0.5")
```

Played in a live session, not measured. The four values of `clip` are per beat: the first beat rings longest, the third is
the shortest.

**Why it works:** Level is one thing the ear hears, length is another. A short note leaves a gap, and the gaps give the line
its own rhythm on top of the written one. Notes that all ring into each other (`clip(1)`) are right for a long bass (`bass.md`), and wrong for a stab. The stab is the usual place: `clip(0.18)` for a skank, `0.25` to `0.5` for a dub chord,
`0.4` for a drum and bass stab, each with its own hit pattern (G3, G13, G14).

**Vary:** Place the hits with `struct` and the length with `clip` separately, and let the length change on the bar that also
changes the hits: `.struct("<[~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~]!7 [~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~ ~ ~ x ~]>").clip("<0.25!3 0.5 0.25!4>")`
(from the dub techno stab).

**Check:** Read the text back: `clip` values below 1 on the stab and the bass, and at least two different lengths in the
four bars. Listen for gaps: if two notes still run into each other, the clip is too long.

**Pitfall:** Raising or lowering `gain` to make a note feel shorter. The tail is the same, only quieter; shorten the note.

## R20: A groove is a triple: timing, velocity, length per step

**When:** the groove has swing but still sounds like a machine, or a part is "stiff" with the right notes.

**Play:** one voice, one cycle of 16 steps, three patterns of the same period. The late steps are the soft and short ones,
the early steps are the loud and short ones.

```strudel
// kit
// bars: 1
s("hh*16").late("[0 0.006]*8").velocity("[0.95 0.45]*8").clip("[0.8 0.35]*8")
```

`late` counts in bars: milliseconds = x * 240000 / BPM (0.006 bar is 11 ms at 130 BPM). In a SEQ deck: `werte vel` and `werte len`
lanes per step; timing through `noten_aendern setze versatz` on a clip or the track's MIDI stage `groove`.

**Why it works:** a groove can change three things for each rhythmic subdivision: the timing, the velocity and the length of
the event. Writing the three as one figure makes each step lean one way. Source: Pejrolo 2011, groove parameters.

**Vary:** a second, offset figure on the open hat; a 4-step figure repeated over the 16.

**Check:** `proj_noten` or `jam {}` events: the late steps are softer and shorter than the early ones. R6, R13 and R19 treat the
axes one by one; R18 is one case of this triple.

**Pitfall:** the same late value on every voice. One voice leans (R23).

## R21: Quantise with strength, then swing

**When:** a take or an imported MIDI clip is loose in a bad way, but a hard grid kills the feel; or a straight loop needs swing.

**Play:** `proj_aendern noten_quantisieren {clip_id, raster: "1/16", staerke: 0.6}` on a clip from `proj_aufnahme` or
`proj_midi_import`; the iterative way is repeated calls with `staerke` 0.3. With swing:

```
noten_quantisieren {clip_id, raster: "1/16", staerke: 0.7, swing: 58, noten_ids: [kick ids]}
```

On break-chop clips from `sampler bk_spur` (one note per slice) quantise the kick slices only and leave the ghost slices loose.
`swing` (50 to 75) works with the straight grids 1/32, 1/16, 1/8 and 1/4 only; a triplet grid is refused.

**Why it works:** a strength of 50 to 80 percent keeps the smoothness of the part and corrects the big mistakes; swing can be
set before conforming. Source: Pejrolo 2011, quantise strength and swing.

**Vary:** 0.5 for a loose hat, 0.8 for a kick; swing 54 for a verse, 62 for a break.

**Check:** `proj_noten` read-back: new beat = old beat + (nearest grid position - old beat) x strength.

**Pitfall:** Strudel clips are on the grid already; skip them. Call `noten_quantisieren` once per attempt.

## R22: Swing as a dial: about 10 percent between sections

**When:** a groove with the same swing for four minutes goes flat.

**Play:** change the swing per section, by about 10 percent, the same on all parts inside the section (R6, R12).

```
clip swing                      51 to 80
track MIDI stage                midi_stufe_setzen {spur_id, midi: {groove: {swing: 56, raster: "1/16"}}}
groove machine                  maschine {aktion: "befehle", platz, befehle: [{befehl: "maschine_aendern", swing: 56}]}
                                (swing 50 to 80; a single cell swings with `shuffle` in `maschine text`)
live Strudel                    .late("[0 x]*8"), x changed per phrase
verse 56    drop 54    break 60      (judge by ear)
```

**Why it works:** swing is a continuous dial; varying it a little from section to section adds life and keeps parts together
inside one section. Source: Pejrolo 2011, swing variation.

**Vary:** a swing lift only in the last four bars of a phrase.

**Check:** `proj_lage` midi `groove.swing` shows the value per track; the human hears the section change in the feel.

**Pitfall:** a different swing per part inside one section; that clashes with R6.

## R23: Microtiming and intensity of one drum voice, over time

**When:** the drums are right but static for minutes.

**Play:** move one voice at a time, and let its offset change over the phrase:

```strudel
// kit
// bars: 4
stack(s("bd*4"), s("~ cp ~ cp").late("<0.002 0.004 0.006 0.008>"), s("hh*8").velocity("<0.5 0.6 0.7 0.8>"))
```

or hats `.early("<0 0.001 0.002 0.003>")`. In a project: a SEQ `werte vel` lane per voice track, or an `auto_neu` fader or send lane over
16 to 32 bars.

**Why it works:** timing, intensity and dynamics of every piece of the kit can be adjusted separately and then moved over
time. Source: Pejrolo 2011, drum parts and control over time.

**Vary:** the clap leans late for 8 bars, then the hats; never both together.

**Check:** `jam {}` events: the offsets of that voice grow bar by bar, the others stay.

**Pitfall:** several voices leaning at once (R6). R6's microtiming is static; this one travels.

## R24: Never paste: seeded humanise per copy

**When:** a clip is copied for verse 2 or the chorus and sounds like a repeat.

**Play:** `proj_aendern noten_humanisieren {clip_id, saat, zeit: 5..15, vel: 6..12, noten_ids}` with a different `saat` per copy.
Non-destructive: `midi_stufe_setzen groove {swing: 50, raster: "1/16", humanise: 4..10}` (milliseconds, late only). Leave kick and snare
on the grid; humanise hats, percussion and pads.

**Why it works:** small changes in velocity, duration and position of notes add realism to a sequenced part. Source: Pejrolo
2011, avoiding copy and paste.

**Vary:** the length too (`verschiebe laenge`); `saat` 7 for the chorus, 11 for the bridge.

**Check:** `proj_noten`: starts differ from the original by no more than `zeit`.

**Pitfall:** the same call twice moves twice; one call per attempt, or undo. Skip cells that are meant to be exact, as
minimal and phasing music (pairings.md).

## R25: Choke pair: closed and open hat never together

**When:** the hats sound thick or hissy on the offbeat, and the pattern stacks a 16th hat under an open hat.

**Play:** write the steps so no step holds both: closed hats on every step except where the open hat sits.

```strudel
// kit
// bars: 1
stack(s("bd*4"), s("hh hh oh hh hh hh oh hh"))
```

**Why it works:** the closed and the open hat are one player's foot; in a drum editor they sit in one group and never play
together. Source: Pejrolo 2011, grouped drum tracks.

**Vary:** the open hat moves to the "and" of another beat in the second bar; mask a `hh*16` with `.mask("1 1 0 1 ...")`.

**Check:** `jam {}` events: no step has both. No stock kit has a choke group (no kit.json carries a `choke` field), so an open hat rings on through a closed hit unless you set one:
give `hh` and `oh` the same group with `kits {aktion: "klang_einstellen", name: "<kit>", pad: "<pad>", choke: <n>}` (0 to 255); the core then fades the other voices of the same stream
and group out in 5 ms (code). In Strudel `.cut(1)` on both patterns does the same, and writing the steps so they never coincide needs neither.

**Pitfall:** a stacked `hh*16` with `[~ oh]*4` on top (rhythm cards before this one) double-hits those steps; mask them.

## R26: Narrow the velocities, or fix them

**When:** a part is uneven and not in a good way, or the human wants a flat machine feel.

**Play:** offline on a clip, a limit at 100:

```
noten_aendern {clip_id, wahl: {vel_von: 101}, setze: {vel: 100}}
noten_aendern {clip_id, wahl: {alle: true}, verschiebe: {vel: -8}}
```

Live and non-destructive: `midi_stufe_setzen velocity {kurve -1..1, zufall 0..64, fest 1..127}`; `fest` makes every note the same value.
In Strudel, a narrow written range (`rand.range` does not repeat, so it gives the clip no period):

```strudel
// kit
// bars: 1
s("hh*16").velocity("[0.75 0.8 0.7 0.85 0.78 0.72 0.82 0.76]*2")
```

The MIDI stage has no compressor, so compress and expand are done offline with chosen ranges.

**Why it works:** limiting the dynamic range gives a more cohesive MIDI performance; a fixed value is the drum-machine effect.
Source: Pejrolo 2011, velocity limit, compress, expand and set.

**Vary:** `fest 100` for acid or minimal steps; `zufall 8` for a human touch around it.

**Check:** `proj_noten`: the highest velocity of the clip is the limit.

**Pitfall:** velocity can change the colour of a patch; listen after the narrowing, not only to the numbers.

## R27: Break the loop: voices from different grooves

**When:** a groove feels like a loop, and one change per 8 bars is not enough.

**Play:** take the hat from one genre card and kick and snare from another, then replace one voice every 8 or 16 bars with
the others exact (M1, M5):

```strudel
// kit
// bars: 2
stack(s("[hh hh] hh [hh hh] hh*2"), s("<[bd ~ ~ bd ~ ~ bd ~] [bd ~ ~ bd ~ bd ~ ~]>"), s("~ ~ ~ ~ sd ~ ~ ~"))
```

Here the hat is a hip hop figure over a funk-like kick and snare. With the loop player or `proj_stems`, mute the hat stem and play a
pattern hat instead.

**Why it works:** mixing parts from different grooves (the hat of a hip hop groove with the kick and snare of a funk rhythm)
gives a new feel from known parts. Source: Pejrolo 2011, mixing grooves.

**Vary:** swap the kick part in the second 8 bars; keep the hat.

**Check:** the kick and bass steps stay separate (R12, B16).

**Pitfall:** replacing two voices at once; that is a new groove, not a variation.

## R28: Slices on beats: tempo moves them, it does not smear them

**When:** a chopped break must follow a tempo change without turning to mush.

**Play:** `sampler bk_spur {id}`: the break becomes a MIDI clip with one note per slice (a note + 63 plays that slice
reversed). Vary it with `noten_aendern` (repeat, drop, reverse single slices), `noten_quantisieren` with `staerke` and `swing`, and a
per-slice velocity lane. `tempo_punkt` then moves the hits.

**Why it works:** slices anchored to beats follow a tempo change by moving closer together or further apart, not through a
time-stretch algorithm. Source: Pejrolo 2011, beat-sliced loops.

**Vary:** one reversed slice before each downbeat (A6); a dropped slice every fourth bar.

**Check:** listen at two or three tempi. A break cut at another tempo fits the project tempo with the sampler device speed knob k2 (0.25 to 4, log): `bk_spur`
sets it, and the fit is null when the ratio is out of that range (tool text and code).

**Pitfall:** busy breaks over a large tempo range degrade; keep the range small.

## R29: A dotted-quarter echo against a syncopated pluck

**When:** a pluck ostinato is square against the grid and a dotted-eighth echo (K12) is already taken.

**Play:** an ostinato that avoids the quarters, with a delay at a dotted quarter:

```strudel
// key: D:minor
// bars: 1
n("0 ~ ~ 3 ~ 5 ~ ~ 2 ~ 7 ~ ~ ~ 3 ~").scale("D3:minor").clip(0.3)
```

Delay time: a dotted quarter is 1.5 beats = 90000 / BPM ms (750 ms at 120 BPM, 703 ms at 128). `fx-echo` k1 Time at 0.5 is the dotted quarter (measured at 120 BPM: echo peaks at 770, 1530
and 2270 ms), k7 Ping-pong for the stereo spread, as a send; keep the feedback low. The book's quarter-note triplet (2/3 beat = 40000 / BPM ms, 312.5 ms at 128 BPM) is not reachable by tool:
no shipped delay is set to it, the delay `takt` is not a modulation target and no tool edits node values. Write the triplet echoes as quiet notes in the pattern instead.

**Why it works:** the echoes land between the hits of the pattern and cross the grid. Ping-pong widens them in stereo.

**Vary:** a pedal bass note under an arpeggio is the second shape in the book.

**Check:** `oszilloskop`: echo peaks at about 750 ms spacing at 120 BPM (90000 / BPM ms), between the pattern's own hits.

**Pitfall:** feedback above 0.5, the echoes pile into one smear.

Source: Pejrolo/Metcalfe 2017, rhythmic delay and polyrhythm.

## R30: Polyrhythm as whole layers: 3 and 6 over 4, then 5 over 4

**When:** the groove is solid but flat, and a shifted copy of the same hat pattern (R8, R27) is not different enough.

**Play:** the book's trance dance: the women keep 4/4 on shakers and claps, the shaman adds rattles that play 3 or 6 beats against their 4, and later changes to other ratios of the harmonic series such as 5 against 4.
In the studio each ratio is a layer of its own: a different division of the same bar on its own track, in its own pitch, and quiet.

```strudel
// kit
// bars: 1
s("hh*4")
```

```strudel
// kit
// bars: 1
s("rim*3").velocity(0.45)
```

```strudel
// kit
// bars: 1
s("rd*5").velocity(0.35)
```

Play the first with the second, then bring the third in at the build and take the second out. `rim*6` is the same layer doubled.

**Why it works:** polyrhythm is the harmonic series written as rhythm: parts with 1, 2, 3, 4, 5 beats in the same span. Every layer lines up with the bar line again, so the whole stays one bar long; between the lines the hits meet at different places each beat. A whole layer reads as another voice, a shifted copy only as a flam.

**Vary:** one layer per section: 3 over 4 in the first half, 5 over 4 in the build, back to 4 at the drop. Different timbre per layer (closed rim, ride bell, shaker sample) and a different pan (X22).

**Check:** `periode_takte: 1` on each track; the kick and the bar line stay audible in the sum. `pegel`: the extra layers stay 10 to 14 dB under the kick (my starting value, not from the book and not measured; trust `pegel` and the ear).

**Pitfall:** every layer at full level; then 3, 4 and 5 are one smear. One loud anchor (the kick or the 4), the rest quiet. `sequences.md` S6 is the three-over-four idea inside a single pitched figure; this card is the same ratio as percussion layers.

**Polymeter, the cousin by length.** The book's techno and tech house put a 5/4 cycle on a hat and 6/4 and 7/4 cycles on conga or
perc hits, so each lane realigns with the kick bar only later (a 5/4 hat after five bars). In the studio that is a lane with its own
cell length (`machines.md` N1, `spur 2 3b`) or a figure of five bars (`naht: true`, the SKILL.md rule on odd periods); write one such
lane at a time and keep it quiet.

Source: van Heerden 2016, African polyrhythm and trance dance; Snoman 2025, techno and house percussion (hemiola and polymeter).

## R31: Harmonic bpm: set the tempo from the bass root

**When:** the bass key is already set and the tempo is free (a new piece, or a long set where the next tune may change both), or tempo-synced effects and fast retriggers "never sit in tune" with the bass.

**Play:** Hz x 60 = bpm, halved or doubled until it lies in 60 to 200. The book: then straight note values are octaves of the root frequency and triplets are octaves of its perfect fifth.

| Root | f | bpm (octave inside 60 to 200) |
|---|---|---|
| C2 | 65.41 Hz | 122.636 |
| D2 | 73.42 Hz | 137.655 |
| E1 | 41.20 Hz | 154.511 |
| F1 | 43.65 Hz | 163.703 |
| G1 | 49.00 Hz | 91.873 or 183.746 |
| A1 | 55.00 Hz | 103.125 |

At 122.636 BPM a quarter is 2.044 Hz, a 1/16 is 8.176 Hz and a 1/64 note is 32.70 Hz, which is C1: a drum played at that rate is a tone, and it is C. The book's example is the same: C in 440 Hz equal temperament is 122.636 BPM.

```strudel
// key: C:minor
// bars: 1
n("0 ~ 0 0 ~ 0 ~ 0 0 ~ 0 ~ 3 ~ 2 ~").scale("C2:minor").clip(0.8)
```

Set the tempo with the tool `tempo {bpm: 122.64}`. The input is a number between 60 and 200; the clock keeps two decimals (the tempo is rounded to 0.01 BPM, so 122.636 runs as 122.64, about 0.06 cent off, inaudible), so enter the table value rounded to two decimals. It ramps over 4 beats from the next bar and is refused with `tempo_karte` while a tempo map plays (`proj_transport tempo_karte_aus` first).

**Why it works:** the same 440 Hz tuning that tunes the bass fixes the pulse, so every synced LFO, gate and delay is an exact subdivision of a frequency that belongs to the key. The book says this is audible at quantise values of 1/32 and finer, where the rate becomes a pitch.

**Vary:** the bass first and the tempo after, or the other way: if you like the tempo but not the note, use the fifth of the root; then the triplet values are octaves of the bass. The book names equal temperament's fifth as slightly off the perfect fifth, close enough to work.

**Check:** `inhalt` or `analyse_live` reports the tempo the studio actually runs; `spektrum` shows the bass peak at the Hz of the table (A1 at 55 Hz). The tone effect itself is only audible with a modulation or retrigger rate of 30 Hz or more.

**Pitfall:** treating it as a rule for every track. It fits a piece that stays in one key; a set that changes key and tempo (`arrangement.md` A19, A20) gets a new number per key or none. A synced LFO (`takt`, 0 to 256 beats in the engine; the Ausbau synths offer 1/4 to 8 beats, 8 Hz at the fastest at 120 BPM) is too slow to turn into a tone; for a tone use a free LFO (`rate` up to 200 Hz, also the target `lfo.rate` of `modulation`) set to an octave of the root. No tool writes a `takt` or `rate` value into a graph node; only a `modulation` slot on `lfo.rate` or a graph with that knob does.

Source: van Heerden 2016, harmonic bpm.

## R32: Feel: roles and drift

**When:** The grid is right and the parts are right, but it sounds like a machine: "too smooth", "stiff", "cold", "a loop that plays itself". Also the last step before a take goes to the human.

**Play:** Two tools, both on the track and not in the pattern. Set them with `proj_aendern`:

```
spur_aendern   {spur_id: "<bass>", versatz_ms: 6}
spur_aendern   {spur_id: "<hats>", versatz_ms: -3}
midi_stufe_setzen {spur_id: "<hats>", midi: {groove: {swing: 54, raster: "1/16", humanise: 8, art: "rosa", vel: 6}, saat: 7}}
```

`versatz_ms` is the role offset: the whole track sits that much behind (+) or ahead of (-) the grid, every note the same. `art: "rosa"` is the drift: the lateness and the velocity of each note come from a pink (1/f) line, so neighbouring notes are alike and the player wanders over bars; white (the default) makes every note jump on its own and sounds like a bad drum machine with a random button. `humanise` (ms, 0..20) and `vel` (0..30 steps) are the two amounts, `saat` fixes the line: the same seed sounds the same live and in the export.

**Why it works:** A human is not random, they are correlated: a note is late because the last one was a little late. That is the 1/f shape, and the ear takes it as a person. A constant offset between the roles (the bass behind the kick, the hats ahead) is the other half: the roles lean on each other without ever colliding. Both are small: you should feel them when they stop, not hear them when they run.

**Roles:**

- The kick stays on the grid. It is the clock the rest leans on: no `versatz_ms`, no humanise, no velocity move.
- The bass sits slightly behind the kick (a few ms, `versatz_ms` positive); on a loud sub keep it at 0 and move the other parts instead.
- Hats and shakers sit a little ahead or on the grid, with the pink draw on timing and velocity.
- Snare, clap and backbeat: late and soft (R18), pink on velocity.
- Pads, strings and anything with a slow attack: never humanised in time, the attack already blurs the edge. A little `vel` at most.
- Never humanised: the kick, a sub bass that locks to it, a metronome or click track, a part the human plays against by ear, any part a sidechain keys from.

**Amounts per genre (start values, then one step by ear):**

| Genre | Swing | Humanise | Velocity move | Role offsets |
|---|---|---|---|---|
| Techno | 50 to 52 | 2 to 4 ms | 3 to 5 | bass +2, hats -1 |
| House | 54 to 58 | 4 to 8 ms | 5 to 8 | bass +4, hats -2 |
| Hip hop, boom bap | 58 to 66 | 6 to 12 ms | 6 to 10 | bass +6, snare late (R18), hats -3 |

Measured amounts from the trial run: TODO(measured amounts): the numbers from the trial run replace the start values above; until then they are starting points, not findings.

**Surprisal as a working rule:** a loop that never deviates is boring, one that always deviates is noise. Every 8 to 16 bars let one small deviation happen on one part: a hat a step late, a ghost note, a missing hit, a velocity dip. One part, one event, then back to the pattern. Not on the bar line of a section change (the change is the event already) and never on the kick.

**Check:** `proj_lage` shows `versatz_ms` on the track and `groove` with `art` and `vel` on the stage. Render a bounce (`proj_bounce`) and listen to it against the straight version: the difference should be felt in the body first. Before the take goes to the human, ask Astra (the listening instance) one question: "too smooth or too chaotic?" Too smooth: raise `humanise` or `vel` by one step, or add the deviation. Too chaotic: take the pink draw down first, then the offsets, never the kick.

**Pitfall:** humanising everything with the same amount. The roles differ: if every part wanders equally, the band wanders as one block and the groove is gone. Also: the export to a MIDI file does not apply `groove.humanise` or `groove.vel` (it names them as not applied); the render does.

## R33: A swarm of voices that drifts around the human's groove

**When:** A groove runs for a long time and should move without turning into another groove: hats, rims, conga or a bass that answers the kick, in a long hypnotic piece. Also when the human plays drums and the layers around them should follow what they play.

**Play:** `schwarm {aktion: start, fuehrer: <the human's drum stream>, stimmen: [...]}` with one voice per layer, each with a 16-step `heim` (see `djk-live`, `references/hand-tools.md`, Pattern swarm). Each voice makes at most one small move per generation: it fills holes in what plays, keeps its distance to the kick hits and stays near its home. `dichte`, `ferne` and `unruhe` are the three dials. A melody gets `unruhe: 0` and wanders in tones only (`tonart` on the swarm, `tonweite` 2 to 3 on the voice): frozen rhythm with wandering tones fitted, a wandering rhythm did not.

**Why it works:** A loop that never changes is boring and a random one is noise. A swarm changes by small steps in reaction to the other parts, so the groove always sounds related to the last bar and to what the human is playing.

**Good for:** percussion, hats, rims, conga, a bass that answers the kick (`meidet_fuehrer: true`), long hypnotic grooves that drift.

**Not for:** the rhythm of a melody (a melody whose rhythm wandered sounded bad; freeze it with `unruhe: 0`), a hook that must stay as it is, a break or a fill that is meant to happen on one bar.

**Check:** `lage` shows `fern` and `neu` per voice; `schritte` shows the whole groove and its findings (`tief_auf_tief`, `ohne_loch`, `oben_dicht`). Say "keep that" with `heim` when the human likes the moment.

## R34: Two drums that talk, low toms out of the kick's way

**When:** A percussion layer runs under the kick and says the same thing every bar, or two drum parts play over each other.

**Play:**

```strudel
// kit
// bars: 2
// low tom asks in bar 1, high tom answers in bar 2 while the low tom only murmurs
stack(
  s("bd*4"),
  s("<[~ ~ lt ~ ~ ~ lt ~ ~ ~ lt ~ ~ ~ lt ~] [~ ~ ~ ~ ~ ~ ~ lt ~ ~ ~ ~ ~ ~ ~ lt]>").velocity("<0.75 0.3>"),
  s("<~ [~ ~ ht ~ ~ ht ht ~ ~ ht ht ~ ~ ~ ht ~]>").velocity(0.7)
)
```

**Why it works:** one voice speaks while the other steps back, so two drums read as one sentence and not as two loops. The
low tom never lands on steps 1, 5, 9 or 13, so the kick keeps its own room in front.

**Vary:** give each voice two bars for a four-bar exchange. After 16 bars swap the roles, or move the answer one sixteenth
later. The same frame carries conga and bongo (G29 in `genres-rolling.md`); R9 is the call and answer inside one lane.

**Check:** `jam {}` answers `periode_takte: 2`. Read the step sets: no low note on a kick step, and never both toms busy in the
same bar. Across all percussion lanes at most two or three hits fall on any one sixteenth.

**Pitfall:** both voices full in both bars. That is a thicker loop, and the answer disappears.

Source: drum programming advice in the music press (MusicRadar 2017: keep low toms off the kick; MusicRadar 2025: two percussion
loops that alternate); the step limit from one tutorial (Attack Magazine); the figures are our own, starting values.

## R35: A bell line without the bell

**When:** You want the pull of a West African or Cuban timeline, but a bell would stick out or the human does not like bells.

**Play:** keep the steps, change the material. The widespread seven-stroke timeline on a rim (wood), accents louder:

```strudel
// kit
s("rim ~ ~ rim ~ ~ rim rim ~ ~ rim ~ rim ~ ~ rim").velocity("0.75 0 0 0.4 0 0 0.75 0.75 0 0 0.4 0 0.75 0 0 0.75")
```

On a tom, leave out the two strokes that fall on the kick (steps 1 and 13):

```strudel
// kit
s("~ ~ ~ mt ~ ~ mt mt ~ ~ mt ~ ~ ~ ~ mt").velocity(0.6)
```

The Cuban mambo bell on a closed hat, as a timbale lesson writes it for practice: every eighth, loud only on the five clave
strokes (two bars). The bell as played in a band is sparser.

```strudel
// kit
// bars: 2
s("hh*8").velocity("<[0.75 0.3 0.3 0.75 0.3 0.3 0.75 0.3] [0.3 0.3 0.75 0.3 0.75 0.3 0.3 0.3]>")
```

**Why it works:** the figure is in the placement and the accents, not in the metal. Its uneven spacing runs against the four
kicks and meets them again, which pulls the bar forward.

**Vary:** play the hat version with the two bars swapped (2-3 instead of 3-2). Keep a soft shaker under the sparse versions so
their gaps stay filled.

**Check:** one timeline at a time. Count the accents: the loud strokes must be clearly louder, or you hear a plain row.

**Pitfall:** layering the timeline on three sounds at once. One voice states it, the others leave room.

Source: the bell pattern articles (Wikipedia "Bell pattern" for the seven-stroke line; timbale.net, "The Mambo Bell Pattern", for
the practice grid). Playing them on wood, tom and hat and the accents of the seven-stroke line are our own choice; velocities are
starting values.

## R36: Three, three, two against the kick

**When:** The percussion only repeats the kick's grid and nothing leans across it.

**Play:** the three-three-two cell twice in a bar, on a rim over the kick, the first and third stroke of each half accented:

```strudel
// kit
stack(
  s("bd*4"),
  s("rim ~ ~ rim ~ ~ rim ~ rim ~ ~ rim ~ ~ rim ~").velocity("0.7 0 0 0.45 0 0 0.7 0 0.7 0 0 0.45 0 0 0.7 0"),
  s("[~ hh]*8").velocity(0.25)
)
```

On a low drum the two strokes that share a kick step (1 and 9) come out:

```strudel
// kit
stack(
  s("bd*4"),
  s("~ ~ ~ lt ~ ~ lt ~ ~ ~ ~ lt ~ ~ lt ~").velocity(0.7),
  s("[~ hh]*8").velocity(0.25)
)
```

**Why it works:** groups of three cross the groups of four of the kick and meet it again every half bar. The ear gets tension
and release twice a bar without a new sound.

**Vary:** high drum with all six strokes for eight bars, then the low drum with four. R7 has the Euclidean shorthand
(`rim(3,8)`).

**Check:** no low drum on steps 1, 5, 9, 13. One three-three-two voice only, and no more than two or three hits on any sixteenth
(R34).

**Pitfall:** the bass playing the same cell on the same steps. Then nothing holds against the figure; give the bass other steps
(the turned cell in `bass.md` B20 starts after the kick).

Source: the tresillo in Cuban music (Wikipedia "Bell pattern" and "Tumbao"); a djembe three-three-two from one teaching source
(LucidSamples). Dropping the kick steps on the low drum is our own rule.
