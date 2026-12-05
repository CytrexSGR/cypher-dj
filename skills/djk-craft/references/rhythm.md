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

For an exact triplet shuffle write the pair as two thirds and one third: `s("[hh@2 hh]*8")`. For a heavier feel use `@3`.
Sources differ: some tutorials keep techno almost straight and take the groove from velocity and delay, others swing a lot.
Genre decides, not a rule.

**One voice ahead or behind (microtiming).** `late` and `early` count in bars, so their milliseconds depend on the tempo:
one bar is 240000 / BPM ms (1846 ms at 130 BPM), and a shift of x bars is x * 240000 / BPM ms; back the other way,
ms * BPM / 240000 bars. Keep the kick on the grid as the anchor and move one other voice as a whole: snare or clap
`late(0.004)` to `late(0.008)` (about 7 to 15 ms at 130 BPM) leans back and feels relaxed, hats `early(0.003)` (about 5 ms)
push and feel urgent. Name the shift in ms when you report it, so the human can ask for "5 ms more" and you know what that is.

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
a longer phrase. Answer in a different sound for more contrast.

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
