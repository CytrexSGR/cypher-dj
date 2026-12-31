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

**Pitfall:** a filter ride on the sub is felt, not heard: a Surge `a_filter1_cutoff` ride from -17 to 0 over 60 s left the
sub level almost unchanged. When the human asks for a filter ride they can hear, ride the pad, the chords or the lead.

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

## M20: Every bass and lead line carries one moving timbre lane

**When:** always, from the first pattern of a bass, a lead, a sequence or a stab, not only after the human says "boring" or
"monotonous". Counted on 2026-12-07: 92 projects, 565 tracks, not one knob lane inside a pattern and not one track with its
own modulation; the only timbre movement was a handful of one-off rides over 16 bars. The human's verdict: "our melodies
and bass lines always sound rather monotonous, I never hear real repeating filter effects".

**Play:** choose the instrument for its motion knob (`references/knobs.md` names it per instrument: the knob measured
"strong" or "clear" that changes the colour, mostly Cutoff, Env amount, Resonance or Drive), then give the part ONE of these
lanes in the SEQ deck where it lives (tool `seq`, a lane line next to the note lane):

- **Step filter** (acid, techno, electro): a value per 1/16, accents open, the rest closed, resonance up. A cell without a
  number holds the value before it:
  `werte k1  1/16  .25 . . .55 . . .30 . .80 . . .35 . .60 .`
- **Curve against the bar** (hypnotic, progressive, dub): a curve whose length is not the bar, so the notes repeat every bar
  and the filter every three beats; the line sounds different in each of four bars and then closes the circle:
  `kurve k1  sinus .20 .80  je 3/4bar`. `je 3/16bar`-like short lengths give a rhythmic wobble, `je 2bar` a breath.
- **Stepped random, repeating** (minimal, broken): `kurve k1  zufall .2 .7  stufen 8  saat 3  je 1bar`: a fixed random
  shape that comes back every bar, the timbre version of S7.
- **Brightness from velocity** (house, keys, plucks, chords): an instrument with an Env amount knob, Env amount up, and a
  spread `werte vel` lane (120 / 64 / 90 ...): every accent opens the filter by itself.

A long ride over 8 to 32 bars (K10, M4) goes on top of one of these, never instead of it.

**Which first:** the step filter and the curve against the bar are the default for a bass or a lead. The human compared all
four on the same acid line (2026-12-07, a listening test): "B and C were the best, D is surely good for
certain things", against the static filter we had always played. Brightness from velocity is for keys, plucks and chords,
where the accent pattern already carries the groove.

**Why it works:** the ear hears timbre as rhythm. A filter that repeats with the groove becomes part of the groove (an acid
line is an attack pattern of the filter more than of the notes); a filter that repeats over three beats against four keeps a
one-bar loop from settling. A single ride over 16 bars is heard once and then forgotten.

**Vary:** move the lane, not the notes, when the part is due (M12): another curve length (3/4bar to 5/4bar), a higher upper
value for the build, `saat` changed in the second half, the step pattern shifted by one 1/16.

**Check:** `spektrum` on an open step and on a closed one inside the same bar: the band above 1 kHz differs by several dB.
The human hears "it moves" or "it pumps", not "a sweep".

**Pitfall:** `.cutoff()` in a live stream's Strudel text works only where the stream has a filter target: a graph with a Cutoff
knob (and `.resonance()` with a Resonance knob), or Surge on stream 2 or 3 on MIDI channel 1 (djk-live, "Which fields reach what"). The pattern holds the knob only while its notes
carry the field: a note without it, the human moving the knob or another graph gives it back, and a running `klang fahre` on the Surge
cutoff wins over the pattern until it ends. On a kit stream,
the grand piano, a graph without such a knob or a Surge stream on another channel the field is deaf (studio lists it under taub); there the filter moves through a
SEQ lane, a graph's own modulation (`modulation`, an LFO with `takt`), or `klang fahre` for a Surge patch (slow only). A filter lane on a sub (felt, not heard). Two timbre lanes on one part at once (they smear).
A lane on a knob the map calls "no effect": nothing moves.

## M21: One foreground element, rotating every section

**When:** the mix has no focus, or the human says it is "busy" with nothing wrong in particular.

**Play:** give every part a role: foreground, middle ground, background. Per 8 or 16 bars the current foreground gets
+3 dB on its fader or -4 dB on its send (`auto_neu` on `fader` and `send.<returnId>`), the former foreground goes to the
middle ground (-3 dB, send up), pads stay in the background. Rotate lead, stab or chord, pad.

```
bars 1-8    lead: foreground      stab: middle        pad: background
bars 9-16   stab: foreground      lead: middle        pad: background
bars 17-24  pad opens (cutoff, send up): foreground     lead, stab: middle
```

Live: `regler` steps at the phrase starts. Bass and kick stay out of the rotation.

**Why it works:** at any moment there should be one element in the foreground; the others support it. Rotating the role gives
a section change without adding a part. Source: Pejrolo 2011, one foreground element.

**Vary:** the rotation order; two sections with the same foreground, then a new one. M19 rests a hook, this card hands the
foreground on.

**Check:** name the foreground of every 8-bar block out loud; if you name two, one goes down.

**Pitfall:** turning the middle ground off. It only steps back 3 dB; M15 is the card for taking parts away.

## M22: A pan that moves: autopan, slow drift, one-shot sweep

**When:** a part stands in one place for minutes, or a fill or riser should lead the ear to the side.

**Play:** three speeds, matched to the part.

Autopan on a pad or chord, slow and wide:

```text
folge pad bk:juno-pad 2bar
noten pad 1/4 c1+g1+d#2 ~ ~ ~ . . . .
kurve pan sinus -.4 .4 je 2bar
```

The other three:

```
autopan, arpeggio: fast, triangle      kurve pan dreieck -.5 .5 je 1/4bar      (a quarter bar, not the bar: M20)
slow drift, piano, guitar, harp:       kurve pan sinus -.15 .15 je 4bar        (the player moving before the stereo mics)
one-shot sweep, riser, crash, gliss:   proj_auto pan lane, two points -0.8 -> +0.8 over exactly the length of the swell, linear
```

Arrangement alternatives: `proj_aendern auto_form` on a pan lane (sinus, dreieck, rechteck, `perioden`, `unten`, `oben`) or a
`mod_neu` LFO (`takt` or `hz`) with the target `pan`. Live sweep: a SEQ lane `kurve pan rampe -.8 .8 je 1bar` on the stream that
plays the fill, so it repeats with every fill.

**Why it works:** a small grid (16th, 32nd) suits fast rhythmic parts, a slow one opens the image of a sustained pad; a very mild
and slow movement imitates a performer moving in front of a stereo microphone; a pan that follows a gliss or a swell moves the
attention to the background. Source: Pejrolo 2011, pan automation.

**Vary:** `rechteck` for a hard ping-pong; a drift of two tracks in opposite phase; the sweep only before the drop.

**Check:** `pegel` L minus R stays under 1 to 2 dB for the drift and swings with the period for the autopan; `mischung`
`korrelation` stays positive (X10).

**Pitfall:** kick, bass and snare in motion. They stay in the centre. The SEQ text above is the notation of `seq`; its
instrument name is an example, take one from `graphen`.

## M23: Gate chop of a sustained pad

**When:** a held pad or drone is flat, and the human wants rhythm from it without new notes.

**Play:** a SEQ lane on the pad that cuts its level, or a mute lane in the arrangement.

```text
kurve fader rechteck -24 0 stufen 2 je 1/8bar
kurve fader zufall -30 0 stufen 8 saat 3 je 1bar
```

The first is a trance-gate chop (two steps per period, on and off); the second a repeating irregular pattern, the same every
bar because of `saat`. In the arrangement: a `fader` lane shaped with `auto_form rechteck` (`perioden` = number of chops) or a lane
`mute` with 0 and 1 points (a mute always jumps).

**Why it works:** random or square mutes on a sustained sound make a rhythm out of one note. Source: Pejrolo 2011,
rhythmic patterns by muting a pad.

**Vary:** `saat` for a new pattern; one chop shape in the verse, the irregular one in the second half; `stufen` 4 for a
slower stutter.

**Check:** `oszilloskop` on the pad shows full silence in the off steps; `pegel` stays quiet on the kick steps.

**Pitfall:** pads and drones only. A gated bass or kick loses its pulse; keep the chop off the kick steps.

## M24: A swell for every sustained note

**When:** long notes start and end abruptly, or one part holds long and fast notes together.

**Play:** keep the instrument's attack and release short and shape the level with a lane instead: a SEQ lane on the part with
one swell per held note.

```text
kurve fader dreieck -12 0 je 1bar
kurve fader rampe -9 0 je 1/4bar
```

The first fades in and out once per bar (a held chord); the second crescendos on every quarter-bar note (`saege_ab` for the
mirror image, a fall only). In the arrangement: a `fader` lane with small rises and falls of an eighth to a half beat at every
held note. A mod matrix slot (`modulation`: `note.velocity` or an ADSR to the level target) or a `mod_neu` LFO with `takt` on the
level does the same without a lane.

**Why it works:** automating the start and the end of sustained notes keeps the patch fast for fast notes and smooth for
long ones. Source: Pejrolo 2011, smoothing sustained notes and per-note crescendo.

**Vary:** `-6 0` for a shallow swell, `-24 0` for a deep one; one swell every two notes.

**Check:** `pegel` of the part rises and falls with the period of the lane; by ear no click at the start of a note.

**Pitfall:** short staccato notes. The swell belongs to pad, string and lead notes of half a bar or more.

## M25: A long velocity ramp with a curve

**When:** a build should grow over 16 bars and M3's four-bar steps are too coarse; or a fade-out over 8.

**Play:** a SEQ lane on the hat track.

A `werte vel` lane with a number per step is the stepped way; the continuous one is a curve lane:

```text
kurve vel rampe .2 1 je 16bar
kurve vel rampe 1 .4 je 8bar
```

The SEQ `rampe` is linear. For a curve that is steep at the end, write the ramp in the pattern:

```strudel
// kit
// bars: 16
s("hh*8").velocity(saw.slow(16).range(0.2, 0.9).pow(2))
```

or a `kurve <target> punkte <beat>:<value>` lane with `@s` or `@sprung` points.

**Why it works:** a smooth velocity program of the hats over 16 bars (1 to 127) with a chosen curvature builds
tension without a new part. Source: Pejrolo 2011, velocity ramps with a curvature.

**Vary:** `.pow(0.5)` bends the curve the other way (fast at the start); a ramp on the open hat only.

**Check:** `proj_noten` or the lane read-back: the first and last velocities are the ones you wrote; `pegel` rises without a
fader move, so the fader stays free for other rides.

**Pitfall:** a ramp on a velocity-insensitive kit sound: measure one hat before and after.

## M26: Tempo micro-bumps and ramps as phrasing

**When:** a section change feels mechanical, or a drop wants a breath in front of it.

**Play:** in a project, `proj_aendern tempo_punkt`:

```
verse to chorus:   {beat: 120, bpm: 128.5, rampe_beats: 4}      (+0.5 to +1 BPM, only up)
before the drop:   tempo_karte_setzen eintraege: [{beat: 56, bpm: 128, rampe_beats: 4}, {beat: 60, bpm: 124, rampe_beats: 4}]
```

The second is a ritardando over 8 beats. A ramp is linear, so chain two or three entries for an S shape; a ramp must end before
the next entry (else `tempo_ueberlappung`). Live there is only `tempo {bpm}`: a 4-beat ramp from the next bar.

**Why it works:** a rise of 0.5 to 1 BPM at crucial passages gives the effect of a live ensemble; accelerando and rallentando are
a series of tempo events. Source: Pejrolo 2011, tempo changes.

**Vary:** a ritardando of 2 bars before a break; a lift only in the last bar of the build.

**Check:** `proj_lage` shows the map; listen for audio loops that smear. No unwarped audio clip may cross a tempo change
(`tempo_im_clip`); with a loop on and different tempi at its ends the seam gets a one-beat ramp (`tempo_loop_naht`).

**Pitfall:** DJ-usable intros and outros. A tempo map is for breaks, ambient and dub, not for a track that is mixed on. A19
covers the big tempo steps; this card is the small one.

## M27: Select by condition, then vary

**When:** a clip needs a variation on one voice or one range, and you do not want to retype it.

**Play:** read the notes (`proj_noten`), then pick by condition:

```
proj_aendern noten_aendern {clip_id, wahl: {ton_von: 72}, verschiebe: {vel: -10}}          (only the top line gets softer)
proj_aendern noten_aendern {clip_id, wahl: {beat_von: 16, beat_bis: 32}, verschiebe: {laenge: 0.25}}   (bars 5 to 8 longer)
proj_aendern noten_aendern {clip_id, wahl: {vel_bis: 10}, setze: {vel: 10}}                (floor of 10)
```

`wahl` takes `ton`, `ton_von`, `ton_bis`, `beat_von`, `beat_bis` (the end is not included), `vel_von`, `vel_bis`, all must hold. To
give a top line its own stage or lane, move the selected notes into a new clip on another instrument track:
`noten_auslagern {clip_id, wahl, spur_id, kopieren?, ziel_beat?}` (`kopieren: true` leaves the source as it is, `ziel_beat` puts the
new clip at another beat).

**Why it works:** one command with a filter on data and bar range does what many hand edits do, and one undo step takes it
back. Source: Pejrolo 2011, event filters.

**Vary:** the same condition on the next 4-bar range with another change; chain two commands in one `proj_aendern`.

**Check:** `proj_noten` again: only the selected notes changed.

**Pitfall:** a selection that picks no note is refused; and `setze` and `verschiebe` may not name the same field.

## M28: LFO fade-in: the movement grows inside each note

**When:** vibrato or a cutoff wobble sounds mechanical because it starts at full depth on every note.

**Play:** one `modulation` slot whose depth is scaled by a slow envelope (`via`), so each held note starts still and then moves.
Pitch variant on `sem-pad` (free LFO `mr_lfo` 5.5 Hz, envelope `env` with attack 0.5 s and sustain 0.8, oscillator `saege`):

```text
modulation {aktion: "hinzu", name: "sem-pad", als: "sem-pad-vib", slot: {quelle: "mr_lfo.aus", ziel: "saege.hz", tiefe: 0.02, via: "env.aus", via_tiefe: 1}}
```

Depth 0.02 is about 0.5 semitone each way (pitch range +-24 semitones; measured loosely on another graph: 0.05 gave about 1 semitone each way). Without `als` the write replaces the
graph file (no undo); with `als` it writes a copy, which you then load on the track. Cutoff variant for pads and basses: `lfo.aus` to `filter.cutoff`, depth 0.05 to 0.1 (3 to 6 semitones,
range +-60), LFO takt 1/4 or 1/8, env attack about one beat. Block names (`lfo`, `env`, `filter`) come from the graph; read them from `modulation zeige` or the graph file
(bass-wobble-mod has `wobble`, `env`, `filter`). The track must be put on its channel again to play a changed list. Only on notes of at least half a bar.

**Why it works:** real players start vibrato late; the book delays or fades in the LFO onset. `via` multiplies the depth by a second source
(via_tiefe 1 = depth times that source), which is the fade-in. Measured on a copy of `ms20-goa-lead` with a 1.5 s envelope attack (my own copy): the vibrato grew over about 1.5 s,
42, 68, 92, 110, 122 cents peak to peak. On `sem-pad` the via copy settled at 0.8 of the plain depth (38 against 47 cents, the envelope sustain is 0.8); the 0.5 s growth itself was
too short for my 0.25 s measuring windows and is not resolved.

**Vary:** a slower envelope (attack 600 ms) for a pad; in the card S18 the late start is the same idea for pitch.

**Check:** `oszilloskop` on a held note: the pitch trace is flat at first, then ripples.

**Pitfall:** the amp envelope as the via source with a fast attack: no fade-in (measured: `ms20-goa-lead` has a 4 ms attack, the vibrato was flat from the first note, and `env.a` as a
modulation target reaches only about 64 ms). It needs a graph with a slow attack, or a copy made for it.

Source: Pejrolo/Metcalfe 2017, LFO delay and fade-in.

## M29: Modulation depth gated by a knob you automate

**When:** a part should go from almost still to fully moving across 8 to 16 bars, and the LFO depth is the thing that grows.

**Play:** the ES2 matrix routes an LFO through the mod wheel with a minimum and a maximum; here the wheel is a knob nobody plays:

```text
modulation {aktion: "hinzu", name: "<graph>", als: "<copy>", slot: {quelle: "lfo.aus", ziel: "filter.cutoff", tiefe: 0.12, via: "regler:k8", via_tiefe: 1}}
modulation {aktion: "hinzu", name: "<copy>", slot: {quelle: "lfo.aus", ziel: "filter.cutoff", tiefe: 0.02}}
```

then an arrangement lane `geraet.k8` on the track: 0.1 in the verse, 0.5 in the build, 1.0 in the drop. The second slot with no `via`
keeps a baseline so it never freezes. 0.12 is about 7 semitones of cutoff (range +-60). The first write makes a copy; without `als` a write replaces the graph file (no undo).
The graph needs no k8 node: `regler:k8` is driven by the lane (or a track `parameter` {"k8": v}) even if the graph has no such knob.

**Why it works:** the book: the modulation wheel is the gate the LFO must pass before it affects the pitch. Depth becomes a lane, so the
amount of movement is arranged like a level. Measured on a pitch slot of a copy (the mechanism is the same for cutoff): `via: regler:k8` scales the depth, k8 0 gave about 5 cents and k8 1
more than 125 cents; a lane `geraet.k8` going 0 to 1 over 16 beats grew the vibrato from 11 to 129 cents. The cutoff numbers are range arithmetic, not heard.

**Vary:** `regler:k8` driven by a SEQ `kurve k8 rampe 0.1 1 je 16bar` instead of an arrangement lane.

**Check:** `spektrum`: the cutoff swing widens bar by bar; `modulation zeige` lists both slots.

**Pitfall:** a knob the graph already uses; pick an unused number.

Source: Pejrolo/Metcalfe 2017, the modulation matrix and the mod wheel.

## M30: Two LFO clocks: one on the beat, one free

**When:** a pad or bass still repeats exactly every bar although its filter moves (M20).

**Play:** two slots on one graph: an LFO with `takt` (1/4 or 1/8, square or saw) on `filter.cutoff`, depth 0.1, and a second, free LFO with `hz`
at 0.11 Hz on `filter.reso` (or `wt.pos` on a wavetable graph), depth 0.15.

**Why it works:** the book separates synced LFOs from free ones and sends several LFOs to different parameters with different shapes
(triangle on pitch, square on cutoff). The free LFO has a period of about 9.1 s, which is not a simple fraction or multiple of an 8 s
(4 bars at 120 BPM) loop, so the combined timbre does not return to the same state at the bar line. The non-dividing rate is our addition;
the book says nothing about it.

**Vary:** a living chorus: an LFO of 0.2 to 0.5 Hz on the pitch of a second oscillator (`osc2.hz`, depth 0.003 to 0.006, about 7 to 14 cents)
makes the beating of K26 drift. Two layers: a wavetable layer on a `takt` 1/16 random LFO to `wt.pos`, a second layer on a free square LFO at
0.2 to 0.5 Hz (names depend on the graph; if a target is refused the message lists the valid inputs).

**Check:** record two minutes (`proj_analyse` or `spektrum` series): no bar looks like the one before.

**Pitfall:** both LFOs on the same target, which just adds them into one shape.

Source: Pejrolo/Metcalfe 2017, synced and free LFOs, fine-tune chorus, wavetable LFO layers.

## M31: Wobble: ride the LFO rate, not only the depth

**When:** a wobble bass wobbles at one speed for the whole section.

**Play:** `synth-neuro` has the rate as a knob: k3 Rate is a 7-step selector of synced LFO speeds. k3 = 0, 1/6, 2/6, 0.5, 4/6, 5/6, 1 gives 8, 4, 2, 1, 0.5, 0.25, 0.125 beats per cycle
(measured at 120 BPM: k3 0.5 is 2.0 Hz, one cycle per beat; 0.67 is 4 Hz). Write a lane `geraet.k3` that steps 0.5, then 4/6, then 5/6 over 8 bars, with k11 LFO Amt up to 1 and
k13 LFO Shape (0 is the square in the graph file's order; I did not listen to it). Note values are our translation, the book gives none: it controls the LFO speed live from the mod wheel.

A rate slot does not work on a synced LFO: on `bass-wobble` the `wobble` LFO is synced (`takt` 0.5), so `modulation {aktion: "hinzu", name: "bass-wobble", als: "<copy>", slot: {quelle: "env.aus", ziel: "wobble.rate", tiefe: 0.25}}`
is accepted but changes nothing (the render was bit-identical, measured). `lfo.rate` (+-4 octaves at depth 1, 0.001 to 200 Hz) only works on a free LFO (`takt` 0), for example the `lfo` of
`ms20-goa-lead` at 0.35 Hz:

```text
modulation {aktion: "hinzu", name: "ms20-goa-lead", als: "goa-lead-rate", slot: {quelle: "note.velocity", ziel: "lfo.rate", tiefe: 0.25}}
```

The tool accepted this and the render differs from the original (measured at velocity 127). Without `als` the write replaces the graph file (no undo).

**Why it works:** the speed of the wobble is the performance control, so the pulse speeds up into the drop. `bass-wobble-mod` k7 and `bassmusik` k3
(Wobble rate) are measured as no effect, k1 and k2 only "leise" or clear: use the selector above or a free LFO.

**Vary:** a slower start (two bars at 1/4) before 1/8.

**Check:** `spektrum` shows the cutoff peak pass faster as the ramp rises.

**Pitfall:** the rate move and a depth move at once; one ride at a time (`motion.md` M4).

Source: Pejrolo/Metcalfe 2017, wobble bass and LFO rate control.

## M32: A filter envelope that lasts one bar

**When:** a long lead or pad note sits at one brightness, or every note opens the same way.

**Play:** let a filter envelope open the cutoff on each note and close it over a time chosen by role. A decay of one bar makes the sweep follow the
groove: bar length in ms = 240000 / BPM (1875 ms at 128 BPM, 1791 ms at 134). The book's starting values: edgy lead, 12 dB low-pass 4000 to 5000 Hz, decay about
1800 ms; strings, low-pass about 1000 Hz, medium or slow attack, decay slow to moderate, sustain 50 percent (a 24 dB ensemble pad: 8000 to 9000 Hz);
brass, low-pass about 3000 Hz, short attack, decay and sustain about 75 percent.

```text
folge lead bk:lead-mono 2bar
noten line 1/8  c2 ~ ~ ~ ~ ~ ~ ~ | g1 ~ ~ ~ ~ ~ ~ .
werte k1 1/8  .3 . . . . . . . | .5 . . . . . . .
```

Knobs: `lead-mono` k1 Cutoff (strong); `keys-electric-piano` k2 Env amount; `lead-poly` k2 Env amount (strong); `pluck-mallet` k2 Env amount, k3 Decay.
The decay time of the filter envelope has no exposed knob on most graphs: the `modulation` tool with an `adsr` block (decay in ms) on `filter.cutoff` does it.

**Why it works:** the timbre moves inside each note and the move has the length of the phrase, not an arbitrary number of milliseconds.

**Vary:** ride the Env amount knob with a SEQ lane so the depth changes per bar (M20).

**Check:** `spektrum` over one held note: the high end decays smoothly over about one bar.

**Pitfall:** a decay longer than the note; the next note starts before the previous one has closed.

Source: Pejrolo/Metcalfe 2017, filter envelopes by instrument role.

## M33: Morph around a centre: 25 to 40 percent, then back

**When:** a patch must change character noticeably but still be the same patch.

**Play:** the book's method: centre, then four corners each 25 to 40 percent away from the centre, random first then tuned by hand. Here: pick three or
four knobs measured strong or clear (`wavetable-reese` k1 Cutoff, k10 Warp mode, k17 Phase mod), take the playing values as the centre, and write
an arrangement lane per knob (`geraet.<knob>`) that goes centre, corner A, centre, corner B, with a different lane length per knob (4, 6 and 8 bars) so the
combinations differ per pass; every lane is back at its centre at least once per 16 bars.

**Why it works:** the sound travels centre to corners and back, so it changes but stays recognisable; conservative corner distances keep it
musical. Morph strength, position, cutoff, resonance, tension, loss in the book's string model; ours uses knobs.

**Vary:** one corner far (60 percent) for the drop only.

**Check:** `proj_analyse`: spectral centroid differs between bars, and returns to the start value after 16 bars.

**Pitfall:** corners on dead knobs (`knobs.md` no-effect column).

Source: Pejrolo/Metcalfe 2017, morphing between presets.

## M34: Ring modulation depth as a build

**When:** a part must get harder over a build without a new layer.

**Play:** ring modulation outputs the sum and difference of two frequencies (200 Hz against 300 Hz gives 100 and 500 Hz). `synth-neuro` k17 Ring (0 to 0.6) blends the saw with
the product of the oscillator and a modulator sine; k16 FM Ratio moves the modulator, and k15 FM Amt at 0 leaves the ring alone. A lane `geraet.k17` over a 16-bar build: 0.1 at the start to 0.6 at the top,
0 on the drop. Measured with k15 at 0: as k17 rises the saw harmonics fall about 5 dB (-12 to -17 dB) and new lines appear. `pad-atmosphere` is not a ring modulator: its k2 Ring depth scales a 5.5 Hz
resonance wobble of a ladder filter on noise, and k1 Tracking sets the filter cutoff to the note frequency times 1.36 to 10.7.

**Why it works:** with a modulator tracking the note, the sidebands stay related to the pitch; with a free modulator they turn inharmonic and metallic.
The book: results range from subtle to extreme and metallic.

**Vary:** move k16 FM Ratio per section as a second lane: a whole-number ratio keeps the new lines near the harmonics, a non-integer one turns them metallic (arithmetic, not heard).

**Check:** `spektrum` shows new peaks at sum and difference frequencies as the lane rises.

**Pitfall:** the ring at full depth on a low chord; the difference tones land in the bass.

Source: Pejrolo/Metcalfe 2017, ring modulation.

## M35: Rising pitch at the start of each loop

**When:** a bass figure or riff is right but the section is long and the figure never goes anywhere.

**Play:** the book (a pattern it says it saw all over Africa): sing a repeating melody and raise it a little at the start of every repetition. The book gives no step size. Here: one scale step up every two repetitions, back home at the section boundary.

```strudel
// key: F:minor
// bars: 8
n(seq("0 ~ 2 ~ 4 ~ 2 ~").add("<0 0 1 1 2 2 0 0>")).scale("F2:minor").clip(0.8)
```

The shift is added to the scale degrees, so the line stays in the key and the lift comes back to the start by itself after eight bars.

**Why it works:** the repetition keeps the hypnosis and the lift gives the ear a direction without a new element. Going home at the end of the cycle makes the return feel like an arrival.

**Vary:** the step per repetition (+1 degree every bar for a faster climb), the lift only on the last two bars, or in a project the same shift as a transpose per clip copy (`proj_noten`, plus one or two semitones). The SEQ deck has a `transpose` target in `werte` (value lane) for a lane that rises per bar: its unit is whole semitones (range -48 to 48, rounded at the note start, MIDI clips only), so +2 is a whole tone and can leave the scale; for a shift in scale degrees use the `.add(...)` above.

**Check:** `periode_takte` 8 and no `naht`; `harmonie` or `spektrum` on the last repetition: the highest note is two scale steps above the first, still in the key.

**Pitfall:** a shift that leaves the key against a pad that does not move (`harmony.md` H2). Keep the lift in degrees, or lift the pad with it. The book's idea is a small lift, not a modulation.

Source: van Heerden 2016, African loop practice.

## M36: Isochronic pulses with a new pitch and pan on every pulse

**When:** a held pad or tone is "just sitting there" and a gate chop (M23) pulses but always on the same note in the same place.

**Play:** the book on isochronic tones: cut a carrier into regular pulses and randomise the pitch and the stereo position of each one; that is one step from a panned arpeggio, like the two mbira players with one at each ear. Four chord tones, scrambled, sixteen pulses a bar, the pan jumping with them:

```strudel
// key: A:minor
// bars: 1
n("0 4 2 7 4 0 7 2 4 2 0 7 2 4 7 0").scale("A3:minor").clip(0.4).pan(rand.segment(16).ribbon(3, 1))
```

The scale degrees 0, 2, 4, 7 are A, C, E and the A above. `ribbon` keeps the random pan the same each bar, so the pattern is learnable (S7 uses the same trick for velocity).

**Why it works:** each pulse lands in a different place and at a different pitch, so the ear follows a moving line instead of a repeating click; because the pulses sit on the bar's grid the line stays in time. If the tempo is a harmonic bpm (R31) the pulse rate is also a subdivision of the root.

**Vary:** hard left and right in alternation instead of random (the interlocking mbira variant: two tracks, one with the odd steps and one with the even, panned apart); a pool of three notes instead of four; `.clip(0.3)` to `.clip(0.5)` for tighter or fuller pulses.

**Check:** `pegel` shows both channels alive and alternating; `mischung` mono sum should not thin out. The hits must stay off the kick steps (X6).

**Pitfall:** the bass in this layer: it needs to stay in the centre, and fast pan on low notes makes the mono sum unstable (X8). Keep it above the first octave of the pad.

Source: van Heerden 2016, isochronic tones, randomised carrier pitch and panning.

## M37: Modulation on odd bar counts: the movement against the form

**When:** the hats, snare or percussion are right, but their sound cycles every four or eight bars together with the form, so every
change lands on the same downbeat.

**Play:** give each rhythmic part a modulation period of its own, in whole bars and an odd count. Write the lane of M20 with a `je`
that is not a power of two: the open hat's low-pass on three bars, the closed hat's filter or level on another count (five bars),
the snare's pitch over three or six bars, kept within about 30 cents of its pitch.

```
kurve k1  sinus .25 .75  je 3bar
```

The lane needs a knob to move (`references/knobs.md`, and the M20 pitfall for kit streams). An odd period does not divide the
32-bar module and may jump where it wraps, as an odd pattern period does (SKILL.md, periods of bars); read the answer for a seam
notice and put the lane on a part where one jump per 32 bars goes unheard.

**Why it works:** the structure of the music is built on 4, 8 and 16 bars. A modulation that takes three bars to come round meets
the structure at a different place each time, so it cannot be heard as a fixed cycle: the movement is cross-syncopated against the
form, the way a polymeter is against the bar.

**Vary:** two parts on different odd counts (three and five); the same curve, `saat` changed in the second half.

**Check:** `spektrum` on the hat at the start of four consecutive four-bar groups: the band above 6 kHz differs between them. The
human does not hear a pattern.

**Pitfall:** the same odd count on every part: they line up again and the cross-syncopation is gone.

Source: Snoman 2025, techno hi-hats and snares: low-pass on the open hats from an offset sine or a sample and hold, over three bars;
other parts on another period; odd counts chosen against the structural downbeat.

## M38: A filter figure drawn on the effect, and the ride

**When:** a part has no knob lane to write (a deck, a loop, a box, a foreign record), or the human says the line is monotonous and
wants to hear the filter repeat; a build where the filter should open over a whole section or tear open at the end of one.

**Play:** put `fx-filter-motion` on the place (`graph {kanal: "deck/1", name: "fx-filter-motion"}`) and take a preset near the job
(acid offbeat, three against four, trance gate, dub sweep, half-time wobble). The sixteen bars are knobs 17 to 32 (`regler`
`<place>/bk/17` onwards, 0 to 1); Steps (knob 11) sets how many of them play, so three or twelve run against the bar. For the long
arc set Ride depth and Ride bars, then write `<place>/bk/4` to 1 one bar before the section: it starts on the next bar line.
Ride bars is taken at that start: a change during the ride waits for the next one.
Write it to 0 on the one of the drop: it closes at once. `fx-pump` does the same for volume, without a kick to key from.

**Why it works:** a figure that returns is heard as a part of the groove; the ride on top keeps the fourth repeat from being the
same as the first.

**Vary:** change one bar of the figure every eight bars; change Steps from 16 to 12 for one section and back.

**Check:** `spektrum` on the place at an open and at a shut step differs clearly. A graph on a channel replaces the graph that sat
there, so read `studio` before you load it over an effect the human chose.

## M39: Prepare the change two bars ahead, release it on the one

**When:** playing by hand: a loop leaves, a loop comes, and the change keeps arriving late or leaves a gap.

**Play:** swap, do not remove. Loop A leaves on the same downbeat on which loop B enters. Decide two bars before the phrase line
(bars 15 and 16 of a 16-bar phrase, bars 7 and 8 of an 8-bar one), send in the last bar, hear it on the one. Written into one
pattern with 8-bar phrases, the result is this (B enters on bar 9, A returns on the next bar 1):

```strudel
// kit
// bars: 16
stack(
  s("bd*4"),
  s("~ ~ mt ~ ~ mt ~ ~ ~ ~ ~ mt ~ mt ~ ~").velocity(0.7).mask("<1!8 0!8>"),
  s("~ ~ ~ rim ~ ~ rim ~ ~ ~ rim ~ ~ ~ ~ rim").velocity(0.55).mask("<0!8 1!8>")
)
```

When both parts sit on jam tracks, send `jam {spur: <A>, stumm: true}` and `jam {spur: <B>, stumm: false}` inside the last bar of the phrase (a jam
change lands on the next bar), or save both states as scenes and launch one. On the mixer put the moves in one call:
`regler {griffe: [...]}` with `ab: "takt"`.

**Why it works:** the phrase line is where the ear expects news. A change prepared early and released there sounds meant; the same
change in mid bar sounds like a mistake. A swap keeps the density, so there is no hole.

**Vary:** swap back after 8 bars. Mute the second percussion loop alone for the last 4 bars of every second 16-bar phrase, never
two phrases running (starting values, not sourced).

**Check:** the answer names the bar the change lands on (`takt_ab`): it must be the first bar of the phrase. If it is one late,
send earlier next time.

**Pitfall:** muting A now and B a bar later. Two hands, one downbeat.

Source: a hardware sequencer manual that describes prepared mutes (Elektron Digitakt II); the bar counts and the swap are our own.

## M40: The echo throw of one beat and the echo build of two bars

**When:** a phrase needs an ending or a way into a break, on a stab, a clap, a lead or a voice.

**Play:** put the echo on a send return (`djk-live`, "Dub throws") and send from a strip that carries neither kick nor bass. The
whole strip goes into the echo, and `<strip>` is a place strip: a stream alias `erz/<n>` has no `send/3`. Set the send once before
the first throw (`nach: -200`); a held move is refused on a value the server does not know.

- **Throw:** one hit into the echo, then dry again: `regler {pfad: "<strip>/send/3", nach: 0, hold_beats: 1}` just before the last
  hit of a 16-bar phrase.
- **Build:** set the send to -30 dB (barely in the echo, a starting value), then ramp it open over two bars
  (`regler {pfad: "<strip>/send/3", nach: 0, takte: 2, ab: "takt"}`), cut the source on the next downbeat and close the send
  (`nach: -200`). The tail carries the gap while the kick goes on.

The source for the build, two bars playing and two bars cut:

```strudel
// key: A:minor
// bars: 4
note("~ ~ [a3,c4,e4] ~ ~ ~ [a3,c4,e4] ~ ~ ~ [a3,c4,e4] ~ ~ ~ [a3,c4,e4] ~").clip(0.4).velocity(0.6).mask("<1 1 0 0>")
```

It is played once: write the line back without the mask when the tail is gone.

**Why it works:** the throw marks one hit and leaves the groove untouched. The build piles repeats up until they crowd, and
cutting the source turns that crowd into the transition.

**Vary:** echo time 3/16 or a quarter, feedback around 55 to 70 percent, a low pass on the return near 3 kHz (all starting values,
not sourced). On an analog or tape style echo, turning the delay time while a tail rings bends its pitch.

**Check:** in the cut bars the source is silent and the tail is still heard under the kick, fading. It must be gone before the next
effect (M43).

**Pitfall:** leaving the send open. Every later hit goes into the echo and the groove drowns.

Source: Sound On Sound, "Dub Mixing" (a send opened for one single hit); interruptor.ch, "The Dub Scrolls" (open over two bars,
then take the source away).

## M41: The hand on the envelope of kick and snare

**When:** the drum pattern is right and should push toward something without a new part and without getting louder.

**Play:** one of these per block, never two:

| Move | Over | Ends |
|---|---|---|
| kick drive up in four small steps | 16 bars | back on the one of the next block |
| kick tune from two semitones low up to home | 8 bars | home on the drop |
| kick decay short in one move | first 4 bars of a break | long again on the drop |
| snare decay short to long while it runs in sixteenths | bars 13 to 16 | short again in one move |

The pattern for the snare move: the steps stay, the knob does the roll.

```strudel
// kit
// bars: 16
stack(
  s("bd*4"),
  s("sd*16").velocity("[0.35 0.2 0.25 0.2]*4").mask("<0!12 1!4>")
)
```

On a groove box ride the knob with `maschine {aktion: "live", ..., takte: 4}` (on a `drums-909` track `k11` is Snare Decay, `k1`
Kick Tune, `k2` Kick Decay, `k32` Kick Drive); for other instruments `graphen {name}` lists the knobs, and `knobs.md` says
which of them move the sound.

**Why it works:** length, drive and pitch change how hard a hit feels while its place in time stays. A short snare in sixteenths
reads as a hat, the same notes long read as a roll. A kick made short loses its tail but keeps the pulse, so no hole opens.

**Vary:** drive the toms instead of the kick. For a roll by note density, see the snare roll in `arrangement.md` A7.

**Check:** `pegel` on the master: the peak stays about where it was. After the block the knob is back at its old value.

**Pitfall:** forgetting the return. A drive or a long decay left behind is the new normal, and the next move has nowhere to go.

Source: Florian Meindl on playing live (CDM 2020: he changes kick distortion, length and tune, and the snare length turns a hat
into a roll). Bar counts and step sizes are starting values, not sourced.

## M42: Machines in conversation over 16 to 64 bars

**When:** two or three groove boxes or parts run at once and the set needs a form bigger than one loop.

**Play:** give each box a role per 16 bars: it leads, it answers, or it keeps quiet. At the small scale call and answer never
overlap, here inside one bar:

```strudel
// kit
stack(
  s("bd*4"),
  s("~ ~ ~ ~ ~ ht ht ht ~ ~ ~ ~ ~ ~ ~ ~").velocity(0.6),
  s("~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ mt lt lt").velocity(0.7)
)
```

| Bars | Two boxes | Three boxes |
|---|---|---|
| 1 to 16 | A holds, B silent but for its kick-free fill in bar 16 | A leads, B answers, C quiet |
| 17 to 32 | B answers A | C takes the answer, A steps back |
| 33 to 48 | A's loop gives way to B's, same downbeat (M39) | B leads, the kick high-passed for the first 8 bars |
| 49 to 64 | B leads, A answers | all three in turn, shorter turns, nothing new |

Stop at bar 32 for a short dialogue.

**Why it works:** the listener follows who is speaking, and a change of speaker is an event that costs no new material. A box that
steps back makes its return audible.

**Vary:** let the voice or the lead sample speak once, in the break, and give the drop to the drums. Swap caller and answerer at
each new round.

**Check:** per 16 bars, name who calls, who answers and who is quiet. In these plans every bar keeps a pulse: a break is a
filtered kick or a held pad. The short silence right before a drop is another move (`arrangement.md` A10). M8 is the same idea
inside two bars.

**Pitfall:** three boxes calling at once, or a block where all drop out together.

Source: live acts describe split roles (Roland 2023 on Octave One: one plays, one mixes; RA 2074 on Karenn: two setups feeding off
each other). The block plans are our own, starting values.

## M43: An effect budget for five minutes

**When:** you play effects by hand and each phrase has begun to get one.

**Play:** keep a count. In any 176 bars (about five minutes at 140 BPM) at most five effect events, from two or three kinds only
(starting values, not sourced):

- one event at a time: a ringing echo tail counts until it is gone;
- at least one whole 32-bar block in that window with no effect at all;
- the two heaviest in the same 8 bars before the peak, ending on its downbeat;
- echo, reverb and stutter never on kick, bass or sub (the slow filter lane of a bass line, M20, and a high-passed kick in a
  break are part of the music, not events);
- drum fills, mutes, faders and EQ moves are free.

**Why it works:** an effect works by contrast with the dry bars around it. When every phrase has one, it is part of the loop and
stops marking anything.

**Vary:** a quieter set takes three events. Spend the saved ones on mute swaps (M39). A genre card that makes the throw part of
the style (a dub skank, a tom throw every 16 bars) keeps its own count.

**Check:** before the next event, say how many the last 176 bars already had and whether a tail still rings.

**Pitfall:** answering "boring" with more effects. Change what plays first (M1, M15).

Source: djlearn.de, DJ effects guide (reverb and echo not on the bass, not two at once, effect through contrast); the counts and
the rest of the list are our own.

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
