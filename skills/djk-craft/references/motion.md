# Motion: keeping a track alive over minutes

A groove that sounds good for eight bars can still be boring after two minutes. Repetition is the core of this music, but
the listener needs to feel that something is always on its way: a small change every few bars, a bigger one every 16 or 32,
and long movements under both. A track built only from scenes that switch tracks on and off has almost none of that: in a
measured 40-bar deep house draft, one bar out of forty changed audibly and the longest stretch without any change was 31
bars. This file is about the motion between the scene changes.

The three time scales:

- **Every 4 to 8 bars, a small change** inside a part: a fill, an open hat, one note of the riff, a longer note, an accent.
- **Every 16 to 32 bars, a bigger change**: a layer comes or goes, the riff gets its second version, the bass moves.
- **Under it, a long movement** over 32 to 64 bars: a filter that opens, a send that grows, a density that rises.

## M1: Nothing static for longer than eight bars

**When:** always, and especially when the human says "boring", "gets old", "the same for too long", "nothing happens".

**Play:** walk the track in 8-bar steps and name, for each step, what changes in it. A step where you cannot name a change
gets one: a fill at its end (M2), a variation of the riff (M5), a layer in or out (M9), or a ride (M4).

**Why it works:** the ear predicts in phrases of 4 and 8 bars. When the end of a phrase brings nothing, attention drops; when
every phrase end brings a small event, the same groove can run for minutes.

**Vary:** small events at bar 8, bigger ones at 16 and 32; do not put a big change in every 8 bars, that is restless.

**Check:** in the draft (`proj_lage`), every 8-bar block has at least one clip that differs from the block before, or an
automation lane that moves in it. A render measured bar by bar should show no run of more than 8 bars without a change.

**Pitfall:** taking this as a rule to change everything. One element changes; the rest stays exactly as it was.

## M2: Write the fill into the drum pattern

**When:** the drums loop one bar; you want the phrase end to be heard.

**Play:**

```strudel
// kit
// bars: 8
s("<[bd*4, ~ hh ~ hh, ~ cp ~ cp]!3 [bd*4, ~ hh ~ oh, ~ cp ~ cp] [bd*4, ~ hh ~ hh, ~ cp ~ cp]!3 [[bd bd bd [bd bd]], ~ hh ~ oh, ~ cp ~ [cp cp]]>")
```

**Why it works:** bar 4 opens the hat once (a half-phrase marker), bar 8 doubles the last kick and clap (the phrase end).
The loop is now eight bars long, and a scene that holds this pattern keeps its fills in the draft.

**Vary:** the fill can be a missing kick on the last beat instead of an extra one; a rim roll; a crash on the next downbeat.
Change the fill between the first and the second 8 bars of a 16-bar section (`<...>` with 16 entries).

**Check:** `periode_takte: 8`; the human should hear the end of the phrase without counting.

## M3: Hats that breathe over the phrase

**When:** the hats are the right pattern but stand still.

**Play:**

```strudel
// kit
// bars: 4
s("hh*16").velocity("<[0.35 0.2 0.5 0.2]*4 [0.4 0.22 0.55 0.22]*4 [0.45 0.25 0.62 0.25]*4 [0.55 0.3 0.75 0.3]*4>")
```

**Why it works:** the accents grow over four bars and fall back at the start of the next phrase. The hats push towards the
phrase end without a new note.

**Vary:** grow over 8 bars for a slower lift; reverse it (loud to soft) after a drop.

**Check:** `periode_takte: 4`.

## M4: One long ride per section

**When:** a section of 16 or 32 bars works, but nothing moves under it.

**Play:** pick one knob that changes the colour of a leading part: the cutoff of the sequence, the send of the stab to the
delay, the decay of the hats. While the take runs, ride it in small steps over the whole section: `proj_aendern` with
`geraet_param_setzen {spur_id, param: "k<n>", wert}` for a Baukasten knob, `spur_aendern {spur_id, fader_db}` for a fader.
Your writes are limited to about two per second, so a ride is a staircase; one step per beat or per bar is enough. In
the text, a filter ride can also be written into a pattern with a long cycle: `.cutoff("<0.3 0.35 0.4 0.45 0.5 0.55 0.6 0.65>")`
(needs a track with a cutoff knob).

**Why it works:** a slow change is felt more than heard. Over 32 bars the listener does not notice the filter opening, but
notices that the track has gone somewhere.

**Vary:** open over a build, close over a break; ride a send up into the last 4 bars of a section and cut it at the downbeat.

**Check:** rides made during a take become automation lanes of the draft (the draft answer's `hinweise` says what was
thinned). A draft built only from scenes has no rides (M7).

## M5: The riff gets a second version

**When:** the main riff has run for 16 bars or more.

**Play:**

```strudel
// key: F:minor
// bars: 8
n("<[0 ~ ~ 0 ~ 0 ~ ~]*2!3 [0 ~ ~ 0 ~ 0 ~ 3]*2 [0 ~ ~ 0 ~ 0 ~ ~]*2!3 [0 ~ 7 0 ~ 0 ~ 3]*2>").scale("F2:minor")
```

**Why it works:** bar 4 changes one note, bar 8 changes two. The figure stays recognisable, but the second half of the
phrase answers the first.

**Vary:** change the length instead of the pitch (`.clip("<0.3!3 0.6>")`); change one rest into a note; for the next
section, keep the variation and drop the original.

**Check:** `periode_takte: 8`; at most two notes differ from the basic figure in any bar.

## M6: Notes that grow longer

**When:** a stab or a sequence should build without new notes.

**Play:**

```strudel
// key: D:minor
// bars: 4
note("[d3,f3,a3,c4]").struct("~ ~ x ~ ~ ~ ~ x ~ ~ x ~ ~ ~ ~ ~").clip("<0.25 0.4 0.6 0.9>")
```

**Why it works:** the same hits, but each bar a little longer. Short is tight and dry, long is warm and full; the change
from one to the other is a build-up in itself.

**Vary:** over 8 bars instead of 4; back to short at the drop for contrast.

**Check:** `periode_takte: 4`.

## M7: Play the take, do not only stitch scenes

**When:** a jam should become a song draft.

**Play:** a draft from a scene order (`nach_produktion` with `szenen`) holds the patterns of each scene and nothing else.
A draft from a take holds everything that happened while it ran: the scene launches at the bar they came, every ride of a
fader, a send or a knob, every pattern change. So play the arc in real time: start the take, launch the scenes, ride one
knob through each section, change one riff note at a phrase end, then `jam {nach_produktion: true}` from that take.

**Why it works:** the motion of a performance is in the take, not in the scenes. Scenes are the skeleton; the take is the
track.

**Check:** `proj_lage` of the draft shows automation lanes, at least one per section; `hinweise` of the draft answer
names what was thinned or not recorded.

**Pitfall:** a take where nothing is touched between scene launches is the same as a scene draft.

## M8: Call and response between two parts

**When:** two parts play at the same time and both always say the same thing.

**Play:**

```strudel
// key: F:minor
// bars: 2
n("<[~ ~ 7 ~ ~ 5 ~ ~] [~ ~ ~ ~ ~ ~ ~ ~]>").scale("F3:minor")
```

**Why it works:** this counter line speaks only in the first bar and is silent in the second, which leaves the second bar to
the main riff or a vocal. A part that rests every other bar is heard more, not less.

**Vary:** let the answer come from another part (the stab answers the bass); turn the roles around after 16 bars.

**Frame for bass and stab:** the answer does not have to wait a whole bar. Split every bar of the pair in halves: in the
first bar the bass takes the first half and the stab the second, in the second bar the two swap. The bass plays the root of
the chord and the stab plays the chord on top; both change the chord every two bars, so the root sequence is the spine and
the two parts only pass the beat to each other. This is the pair one live session played at 134 beats per minute under the
scene names `techno-dialog` (eight bars) and `techno-4takt` (four bars); played, not measured. Four bars here, roots on the
first, fourth, fifth and sixth degree as that session had them, each root for two bars:

```strudel
// key: G:minor
// bars: 4
n(cat("~ ~ 0 ~ ~ ~ 0 ~ ~ ~ ~ ~ ~ ~ ~ ~", "~ ~ ~ ~ ~ ~ ~ ~ ~ ~ 0 ~ ~ ~ 0 ~", "~ ~ 3 ~ ~ ~ 3 ~ ~ ~ ~ ~ ~ ~ ~ ~", "~ ~ ~ ~ ~ ~ ~ ~ ~ ~ 3 ~ ~ ~ 3 ~")).scale("G1:minor").clip(0.7)
```

```strudel
// key: G:minor
// bars: 4
note(cat("~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [g3,bb3,d4] ~ ~ ~ [g3,bb3,d4] ~", "~ ~ [g3,bb3,d4] ~ ~ ~ [g3,bb3,d4] ~ ~ ~ ~ ~ ~ ~ ~ ~", "~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [c4,eb4,g4] ~ ~ ~ [c4,eb4,g4] ~", "~ ~ [c4,eb4,g4] ~ ~ ~ [c4,eb4,g4] ~ ~ ~ ~ ~ ~ ~ ~ ~")).clip(0.4).gain(0.9)
```

The session extended the root sequence to the fifth and sixth degree (`0 3 5 6`, then back to `0`) over eight bars and put a mid
line on a third stream that held long notes, so that the dialogue had a floor under it.

**Check:** `jam {}` answers `periode_takte: 2` for the single counter line, `4` for the pair; the two parts never sound on the same step
(count the steps in the two texts).

**Pitfall:** both parts rest on the same half: then it is a gap, not a dialogue. Count the steps before you write the second
part.

## M9: One layer at a time, and take one away before the next section

**When:** a section should rise in energy.

**Play:** inside a 16- or 32-bar section, add one layer every 8 bars (a shaker, a ride, a second percussion, a pad). Two bars
before the next section starts, take one away again (often the kick or the hats), so the new section begins with a return.
In a jam: `jam {spur: n, stumm: true}` at the right bar, scenes for the bigger steps.

**Why it works:** adding raises the energy step by step; removing just before the change makes the next downbeat land.

**Vary:** remove the bass instead of the kick; remove everything but one element for a single bar.

**Check:** count the playing tracks per 8 bars in the draft: it should rise inside a section and dip before its end.

## M10: Small sounds at phrase ends

**When:** the groove is right and you need detail rather than another loop.

**Play:**

```strudel
// kit
// bars: 8
s("<~!3 [~ ~ ~ rim] ~!3 [~ ~ rim [rim rim]]>")
```

**Why it works:** a single hit that comes only at the end of a phrase is a marker the ear learns to wait for. Because it is
rare, it never wears out.

**Vary:** a crash on the first downbeat of a section; a delay throw on the last note of a phrase (send up for one beat);
a different small sound for the second phrase.

**Check:** `periode_takte: 8`.

## M11: Deep house that keeps moving

**When:** deep house, house: chords and bass are right, but it sounds like one bar repeated.

**Play:**

```strudel
// key: D:minor
// bars: 4
note("<[d3,f3,a3,c4]!3 [f3,a3,c4,e4]>").struct("<[~ ~ x ~ ~ ~ ~ x ~ ~ x ~ ~ ~ ~ ~]!3 [~ ~ x ~ ~ x ~ ~ ~ ~ x ~ ~ ~ x ~]>").clip("<0.3 0.3 0.4 0.5>")
```

**Why it works:** the stab changes its voicing and its rhythm in bar 4 and grows a little longer over the phrase. Add, in
the same spirit: a bass fill (one extra note) in bar 4 or 8, a shaker or conga that enters after 16 bars, an organ or pad
that swells over a whole section, the open hat louder in the last bar before a change.

**Vary:** a second chord pair for the next 16 bars; drop the stab for 4 bars and let the bass carry.

**Check:** `periode_takte: 4`; the human should hear the stab "talk", not repeat.

## M12: Hypnotic: move the sound, not the notes

**When:** hypnotic, minimal, dub: the music is meant to repeat, but it must not stand still.

**Play:** keep the notes and change the timbre: a filter or decay ride over 32 bars (M4), a delay send that grows, the
velocity accents of the sequence shifting (S7 with another seed in the second half), one note of the sequence added or
removed every 16 bars, the three-step cell started on another step (S6). Change one of these per 16 bars.

**Why it works:** hypnosis comes from repetition that slowly changes; the ear follows the slow change and loses the sense of
the bar line. A static loop does not hypnotise, it tires.

**Check:** a render measured bar by bar shows changes spread over the track, not only at the scene boundaries.

## M13: The long arc

**When:** a whole track, from the first bar to the last.

**Play:** plan one movement that runs through the whole track: the main filter opens from the intro to the peak and closes in
the outro; or the reverb grows from dry to wide; or the density rises in three steps. Ride it in every section a little
further, so each section starts where the last one ended.

**Why it works:** sections give the track a shape; a movement across them gives it a direction.

**Check:** compare the first and the last 16 bars before the outro: something must sound clearly different.

## M14: The state clock is two minutes

**When:** a live set or a long track where nobody calls a tool between the changes.

**Play:** count the limit for how long one state may stand in minutes, never in bars. One bar is `240 / BPM` seconds, so two
minutes are `BPM / 2` bars: 69 bars at 138 BPM, 37 at 74, 87 at 174. A 64-bar arc written for techno runs 1:51, and the same
64 bars at dub tempo run 3:27, almost twice the attention span it was designed for. More important than the total is the gap
between events: a section that changes something every 8 bars feels alive for three minutes, a four-minute arc with two moves
in it feels dead however it is timed. Two minutes is the ceiling for one state, not the rhythm: a state change (a moved element
joined, dropped or replaced by a different version of itself) comes every 16 to 32 bars and never later than two minutes. Between
two states the material itself still varies every four bars (see "Two clocks" below).

Do not carry the grid in your head across turns. Write it into the arrangement (M16), so the change arrives whether or not
anyone calls a tool.

**Why it works:** two minutes is long enough that a change has settled in the ear and short enough that the state never turns
into wallpaper.

**Check:** read the `ab_takt` values in the `fahrten` that `spuren` lists for your track: the gap between two state changes
should stay under `BPM / 2` bars. Only a track started with `bogen` also answers `bogen.naechste {in_takten, text}`, its next
change.

## M15: Boring means nothing was taken away

**When:** a few minutes in, everything is playing, nothing is wrong, and the human says it is boring.

**Play:** diagnose before you touch a fader. Count the elements that have run continuously since the piece started. If it is
all of them, the fault is not the material and not the sounds: nothing has ever been removed. Six parts entering one after
another and then all staying in is a wall, not an arrangement. The tell is not on the meter; it is that every element has been
present the whole time. Then remove. Two moves carry most of the value:

- **The version.** Take everything but the bass and the drums out for eight bars. It is the loudest thing in the room every
  time it happens.
- **The second break.** The same removal again, later in the piece, is a form. Once is an accident, twice is a statement.

Then bring the parts back one at a time, on different bar lines, each with its own ramp, never together.

**Lowering is not taking away.** A part pushed to -20 dB is still present the whole time, and a counter of how long each
voice has been there (`djk-live`, the tool `gewissen`) still counts it. A lead or a texture rests when it is out completely for
a block; a kick or a bass is not taken out, its filter, figure or role changes.

**Why it works:** space is a positive quality, not the absence of sound. Every part that stays out makes the others bigger,
and a part the listener had stopped noticing becomes audible again because it is no longer buried.

**Check:** count the sounding parts over the next 32 bars; the number should go down at least once, not only up.

**Pitfall:** answering boredom with a new colour, a new layer or a ride. The mix gets richer and the piece stays exactly as
static as it was.

## M16: Write the arc down; do not carry it in your head

**When:** a change is due on the two-minute grid, or the human asks for a stretch of variety over the next minutes.

**Play:** put the whole stretch into an automation track and stop steering by hand. Two tools, and they do different things:

| Tool | Moves | Changes |
|---|---|---|
| `spur {name, fahrten, ab}` | mixer paths, and `strom:<n>` with `muster` | the arrangement: parts in and out, EQ, brightness, one pattern swap |
| `bogen {name, takte, schichten, bruch, fahrten}` | pattern layers on the bar grid | the material: new layers with `rein`/`raus`, a `bruch`, a drop |

A `spur` of thirty fader moves over 104 bars is a three-minute shape with ten sections and costs one call (104 bars are 3:01
at 138 BPM). Probe first: `probe: true` on both tools runs every check and answers the plan without scheduling anything.

Say the limit out loud. A fader-only arc changes the arrangement, not the material: the riffs and notes at the end are the
ones from the start. If the material has to move as well, that needs a `bogen` or a `spur` move with `muster`, and those are
separate calls.

**Check:** `spuren` shows the running track with its `fahrten` and anything refused (`abgelehnt`); a `bogen` also shows its
next change in `bogen.naechste`. Measure the master once after the arc's loudest section: a
drop that brings several parts back at once is where the peak goes over.

## M17: Transposing is not variation

**When:** the human says the music repeats.

**Play:** count the rhythm, not the pitches. Changing the chords under an unchanged rhythmic figure leaves the ear with exactly
the same bar: the ear follows rhythm first and harmony second, so a four-bar progression over a two-bar rhythmic ostinato is
still a two-bar loop. Vary the rhythm itself: the density (two notes, then three, then four), the placement (on the beat, then
behind it), the note length and the accents. Two bars of identical rhythm already read as repetition at 130 BPM, which is
about 3.7 seconds.

## M18: Hypnotic techno: blend slowly, and move the sound, not the level

**When:** hypnotic or minimal techno, and a part comes in or goes out. A blend of the usual length (four to eight bars) is
heard as a change; here it breaks the trance.

**Play:** first put the fader far down (about -50 dB) with a `fahrten` entry of `takte` 0 (a set), because `von` is refused on
mixer paths (`von` is for `wirt:` targets only), so the move starts wherever the fader stands. Then bring the part in with one
`fahrten` move of 16 to 32 bars (`takte`) from the next bar, `form: "s"`, and aim the end a few dB below where you would
normally set it (about 4 dB too quiet), then leave it. The move of the fader is only the entry. To make the part live
afterwards, ride the sound instead of the level: the filter of the same strip (`erz/<n>/filter`), a delay send that grows, the
decay of the part (M4, M12). `form: "s"` is the form a mixer path gets when none is given; name it anyway, so the plan shows it.

**Why it works:** in a track that repeats, the ear hears a change as a change when the level jumps. A part that arrives so
slowly that no single bar is louder than the last one is never "heard coming in"; it has been there for a while. Moving the
timbre keeps the part alive without making it louder, so the room does not get fuller.

**Check:** `spuren` lists the move with its `ab_takt` and `takte`, and nothing under `abgelehnt`. The numbers (16 to 32 bars, -50 dB start, 4 dB under) come from one earlier session with the
human and were not measured here; if he says it is still too quick, lengthen the move before you change anything else.

**Pitfall:** the move is longer than the part is wanted: 32 bars at 138 beats per minute are 56 seconds, so write the
state clock (M14) around it and do not start a second slow move on the same part.

## M19: A foreground hook wears out; rest it, do not repaint it

**When:** the human says one part "gets on your nerves", "goes on about it", or names a melody as wearing thin after a few
minutes, while nothing else about the piece is wrong and the level is fine.

**Play:** name the one voice meant (usually the lead or the tune) and take it out of whole sections, not down a few dB. An
8-bar form with four bars of rest is the mild version; leaving it out for a 16- or 32-bar block and letting the other parts
carry is the strong one. If it is meant for the piece rather than for a section, pull it for good: a correction like this
holds for the rest of the session. Do not answer it with a different melody, a new patch or a "second version" of the same
hook: it is the presence that grates, not the notes.

**Why it works:** the ear stops predicting a hook it has heard twelve times and starts waiting for it; the figure is only
special while it is absent. Two dB less changes nothing, because the shape is still in every bar.

**Vary:** swap the register instead of removing it (an octave down, out of the foreground), or keep the hook and give it only
the last bar of every phrase.

**Check:** count the bars the voice sounds in a 32-bar window. If it is most of them, it is still the irritant.

**Pitfall:** "it repeats too much" answered by writing a longer melody. A longer line is still in every bar; a written subject
that rests and develops (`pairings.md`, "Reggae Mozart") is the other cure.

## The rule behind this file

Every 4 bars the material varies a little (see below), every 8 bars one audible small event, every 16 or 32 a bigger one (a
state change, never later than two minutes, M14), and one slow movement under all of it. Change one thing at a time,
inside the parts that already play, and keep the rest exactly as it was. Leave each change alone for eight to ten bars, about
twenty seconds at 120 BPM: a human swings into a new state in roughly that time; the machine switches at once, the ear does
not.

**Two clocks, not one.** The pattern may not repeat unchanged for more than about four bars; after four the listener is
bored with it. The state (groove, sound, mix) needs roughly twenty seconds to arrive and should change only every sixteen to
thirty-two bars (and, M14, never stand longer than two minutes). So vary the material at least every four bars, with a different ending, a displaced accent or one note moved,
and move the state much more slowly. Four bars of identical material already read as a loop, whatever the state around it is
doing.
