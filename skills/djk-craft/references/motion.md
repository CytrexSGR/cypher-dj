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

**Check:** `periode_takte: 2`.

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

## The rule behind this file

Every 8 bars a small change, every 16 or 32 a bigger one, and one slow movement under all of it. Change one thing at a time,
inside the parts that already play, and keep the rest exactly as it was.
