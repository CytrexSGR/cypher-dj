# Arrangement: from a loop to a track

How a groove becomes a piece of music with a beginning, a middle and an end: the early sketch, section lengths, intros and outros
for DJs, build-up, break, drop, transitions, the energy curve, the way from a jam to scenes to a draft, and how to tell that a
track is done. Pattern blocks show a fill, a roll or a ride; most cards describe studio steps.

## A1: Sketch the whole track early

**When:** A first loop works and you feel like polishing it. Or the human says it is "only a loop".

**Play:**

A kit track where the hats join only after eight bars (period 16 bars). Then lay out a rough 64 bars: kick from bar 1, hats or
snare a phrase later, bass wherever it fits, one filter ride.

```strudel
// kit
// bars: 16
s("bd*4, <~ hh*8>/8")
```

**Why it works:** A loop polished for hours hides what the track lacks: a shape in time. A rough layout over 64 bars forces
the decisions about order and entrances, and it leaves something to fill in and improve. Detail comes after the shape.

**Vary:** 32 bars for a short tool. More layers: add the bass at bar 17 and a second hat at bar 33. Save each state as a scene
(A14) so the sketch can be replayed.

**Check:** The answer of the write shows `periode_takte: 16` and no `naht`. After `warte`, `pegel` before and after bar 9 should show the hat
entrance as a step. Listen: does bar 9 feel like a step forward and not like a repeat?

**Pitfall:** Copying the same eight bars to fill 64. Every section needs its own change (A13).

## A2: Section lengths and the bar grid

**When:** You place sections and are unsure how long each one should be, or a change sounds early or late.

**Play:**

Steps, not a pattern. Start around these lengths and keep every start on bar 1, 5, 9 or 13 of a group of four:

```
intro 16 to 32 | build 8 to 16 (8 after a break) | core 16 to 32 | breakdown 8 to 16 (at least 4) | outro 32
```

**Why it works:** Dance music is felt in phrases of 4, 8 and 16 bars. A change that lands on a phrase start sounds planned;
the same change one bar late sounds like a mistake. A bar takes 240 divided by the BPM in seconds: 1.85 s at 130, so 8 bars
last about 15 s.

**Vary:** Let the bigger changes sit on 16 and 32. For tension, let one part run an odd length against the grid on purpose
(a hat loop of five beats) while kick and bass stay on the grid.

**Check:** Every `takt_ab` of a scene launch and every marker (`marker_setzen`) should be bar 1 plus a multiple of four.
Section lengths add up to a multiple of eight. Listen: do the changes arrive when the body expects them?

**Pitfall:** Sections of 6 or 12 bars without a reason sound like stumbling, not like groove.

## A3: What changes at a phrase end

**When:** A section feels flat or the switch to the next one is abrupt.

**Play:**

Four bars; in the last one the hats thin to eighths and the second half turns into a snare roll of sixteenths.

```strudel
// kit
// bars: 4
s("bd*4, ~ cp ~ cp, <hh*8!3 [hh*4 sd*8]>")
```

**Why it works:** The ear counts. A small event every 4 bars (a fill, a missing hit, a percussion variation) and a larger one
every 8 (crash, element in or out, filter step) tell the listener where they are. New elements come in after such a marker,
never in the middle of a group.

**Vary:** Mark the last bar by leaving something out instead (the kick, the hats, one beat). On every 16th bar combine two
marks, for example a crash and a roll. Fills only every second time keep them special.

**Check:** The write answers `periode_takte` 4. Count: each group of 4 or 8 bars has at least
one event; no new track starts at bar 3 of a group. Listen: does the last bar pull toward the next one?

**Pitfall:** A big fill every 4 bars. It wears out; a small variation every 4 bars is right (the pattern may not repeat longer),
but keep the big gesture for 8 and 16.

## A4: An intro a DJ can use

**When:** The track is meant to be played by a DJ, or the opening feels crowded.

**Play:**

```strudel
// kit
// bars: 1
s("bd*4, [~ hh]*4")
```

Kick and an offbeat hat. Hint the main parts quietly or filtered (the bass behind a closed filter, the pad very low), and hold
the hook back.

**Why it works:** A DJ blends the new track under the old one and needs a steady beat with room. Start around 16 bars of
beat-only intro, 32 when the track is slow to build. The listener still hears what comes: a muted bass line promises more.

**Vary:** Short intro (8 to 16 bars) for a track inside a set. Add percussion at bar 9. Take the high-pass filter on the loop
up to about 90 to 100 Hz, so kick and bass are missing, and open it at the first core (A8).

**Check:** `proj_lautheit` per track: only kick and hats are above the floor in the intro scene. `spektrum` shows the low
bands but little in the mids. Listen: could you mix this under another track without the melodies clashing?

**Pitfall:** A hook or a long melody in the intro. The DJ cannot lay another track over it.

## A5: An outro a DJ can use

**When:** The track has to end, in a set or in a file.

**Play:**

Steps. Save a scene after each removal (`jam {szene: "outro1", sichern: true}`) and play them in order: core, lead out, pads
out, bass out, then hats and kick only for 16 bars.

**Why it works:** The outro mirrors the intro. Taking parts away one by one leaves a clean beat the next track can sit on.
The kick stays to the last bar, so the DJ never loses the grid. Start around 32 bars.

**Vary:** For an ending without a DJ, shorten the last phrase: 8 bars, then 2, then 1, with a few repeats, then stop. A fade
belongs on the master, not in the arrangement.

**Check:** The number of sounding tracks (read `jam {}`) only falls, and the kick track is the last to rest. Listen: does the
beat stay steady to the end?

**Pitfall:** Ending on a hard cut in a track meant for a DJ.

## A6: Building up

**When:** A drop or a new core needs a run-up, or a build feels like "just the same loop, louder".

**Play:**

Four bars of hats that get denser and louder, one step per bar. The level of the rest does not move.

```strudel
// kit
// bars: 4
s("hh*<4 8 8 16>").velocity("<0.3 0.45 0.6 0.85>")
```

The same idea over 16 bars, in two halves (the pattern of a techno drop scene, there written out bar by bar): eight bars of
hats on every second step (steps 2, 4 ... 16, so the hits fall between the beats), then eight bars of sixteenths, the
velocity rising one small step per bar, and a snare roll in the last bar:

```strudel
// kit
// bars: 16
stack(
  s("<[~ hh]*8!8 hh*16!8>").velocity("<0.20 0.21 0.22 0.23 0.25 0.27 0.29 0.31 0.15 0.17 0.19 0.21 0.23 0.26 0.29 0.34>"),
  s("<~!15 [sd*4 sd*8 sd*16 sd*16]>").velocity(0.34)
)
```

Played in a live session, not measured. The level is low all the way (0.15 to 0.34): the density does the climbing, and
the velocity restarts below where the first half ended, so the change to sixteenths is felt as a step before the level
catches up.

**Why it works:** A build raises tension through density, brightness and effects, not through level. Add elements one by one,
and give each entrance its own tool: a filter opening, added hats, a rising snare roll (A7), a riser, a growing send level.
If every entrance uses the same trick it turns into a ritual.

**Vary:** 16 bars for the first build, 8 for the second. Lower the energy just before (take a part out) so the build has
room. Combine: hats at bar 1, snare roll in the last 4 bars, filter open over the whole section.

**Check:** `spektrum` shows the upper bands rise over the section while `pegel` of the sum stays roughly level. Count at
least three different entrance tools. Listen: does it feel like climbing, not like getting louder?

**Pitfall:** Pushing every fader up. The drop then has no headroom left to be bigger.

## A7: The snare roll

**When:** The last bars of a build need a final push.

**Play:**

```strudel
// kit
// bars: 4
s("sd*<4 8 16 32>").velocity("<0.4 0.55 0.75 1>")
```

**Why it works:** Quarters, then eighths, then sixteenths, then thirty-seconds: the hits come faster and louder, which
sounds like the tempo is rising while it stays fixed. The same idea works with any short sound.

**Vary:** Two bars (quarter, then sixteenth) for a shorter build. Open a filter or raise the send level to a hall or delay
over the same bars with `regler` or a send lane; moves that must start on the same bar go in one `regler {griffe: [...]}`
call (up to 8, answer `gleicher_takt`). Play it on a clap for a lighter feel. End with a beat of silence (A10).

**Check:** Count the events per bar in the pattern: 4, 8, 16, 32. `pegel` max grows bar by bar. Listen: does it speed up, and
does the bar after it hit harder?

**Pitfall:** The thirty-seconds are only for the last bar: at 130 BPM they are 58 ms apart and start to buzz.

## A8: A filter ride over a section

**When:** A section needs motion without a new element, or an intro should open into the core.

**Play:**

An RB-338 bass whose cutoff opens a little each bar over eight bars.

```strudel
// key: C:minor
// bars: 8
note("c2*8").cutoff("<0.1 0.2 0.3 0.4 0.5 0.6 0.75 0.9>")
```

**Why it works:** A closing and opening filter is the cheapest energy control: closed is far away and small, open is close
and big. Ride it over 8 to 32 bars, never back and forth every bar.

**Vary:** For a smooth ride, use a lane: `auto_neu {spur_id, ziel: "geraet.cutoff"}` on an RB-338 track, `geraet.k<n>` on a
Baukasten track, or `insert.<id>.<param>` on an EQ stage. Live, `regler` with `takte`. An intro with a high-pass at 90 to
100 Hz on the loop, off at the first core, is the same idea for the low end.

**Check:** `jam {}` answers without `kein_filter` (the track is an RB-338). `spektrum` shows the upper bands grow with the
cutoff. Listen: a ride that moves in one direction for a whole section.

**Pitfall:** In a jam track the cutoff in the text steps with the events, so it is stepped. A kit, Surge or other track
cannot play it.

## A9: The break: what to take away

**When:** The track needs a valley before a drop, or the middle feels dense.

**Play:**

Steps. Mute the kick track with `jam {spur: 1, stumm: true}`, remove most other parts, keep one or two, treat them (filter,
hall send) and show one new element. A held chord alone is enough:

```strudel
// key: C:minor
// bars: 2
n("<[0,2,4] [-1,1,3]>").scale("C3:minor").clip(1)
```

Save it with `jam {szene: "break", sichern: true}`.

**Why it works:** A break is the kick (and with it the pulse) going away. What remains is shown in close-up, and something
new appears for the first time, so the return of the beat has something to answer. At least 4 bars, usually 8 or 16.

**Vary:** Keep only the drums and take the bass out for a different valley. Long forms may hold a break for a minute. Keep
the pad in for a warm break, only the hats for a dry one.

**Check:** `jam {}` shows the kick track as resting. `spektrum` shows the low bands falling away. Listen: is there one thing
you want to hear more of?

**Pitfall:** A break that removes everything, followed by a drop that brings everything back. Nothing is new, so nothing lands.

## A10: The drop and the silence before it

**When:** A build has run its course and the beat should return with weight.

**Play:**

The last bar of the break: six hats on the first three beats, the fourth beat empty.

```strudel
// kit
// bars: 1
s("[hh*2]*3 ~")
```

Then launch the drop scene on the next bar line: kick and bass on the same step, one new sound on top.

**Why it works:** Kick and bass coming back together on beat 1 is the heart of a drop. A gap of one beat to one bar before it
makes the return feel bigger. Fewer parts than the build had can hit harder than more.

**Vary:** A micro gap: the bass slides in only on beat 1 with the kick, and the groove joins at beat 2. Five syncopated snare
hits at the end of the build announce the drop. Keep to one or two drops per track in genres built on drops. Techno often
returns with no gap.

**Check:** The launch answer `takt_ab` is a phrase start. The kick and bass tracks enter on the same step. `pegel` shows the
jump after the gap. Listen: does the gap feel earned?

**Pitfall:** A gap of more than a bar loses the room, and a drop without a lowered energy before it has nothing to rise from.

## A11: Transitions: fills, crashes, reverses, sweeps

**When:** One section has to hand over to the next, and a cut would sound like a join.

**Play:**

A crash on the first bar of every eight (period 8 bars):

```strudel
// kit
// bars: 8
s("<cr ~ ~ ~ ~ ~ ~ ~>")
```

Which tool does what, and how to get it in this studio:

```
fill, crash       patterns (A3, A7, above)
reverse crash     a sample can be played backwards: cut the crash with `sampler` (neu, then spur or bk_spur),
                  slice n plays reversed on note n + 63 (notes 64 to 127), so put that note just before the
                  line, long enough to end on it; in the live session
                  a cell takes `rueckwaerts: true` (`session` zelle); in the tracker the effect REV 01
                  turns one note around, but only on a track whose device has a reverse role
                  (in the register that is `amiga`)
riser             `graphen`: fx-riser (noise through a band-pass that sweeps up over about four seconds,
                  knob 2 is the rise time), played as a note that starts that long before the line
downlifter        fx-downlifter (a band-passed noise wash falling from bright to dark), a note on the
                  line, to open the new section from above
impact            fx-impact (a sine boom falling an octave and a half, plus noise debris), a short note
                  on the line instead of a crash
reverse effect    fx-rueckwaerts is a reverse delay with feedback: it plays the last segment of the
                  signal backwards, so it makes swells and clouds after a sound; it is not a pre-roll
                  that builds up before a hit
filter sweep      lane on `geraet.cutoff` or an EQ stage; live `regler` with `takte`
kick cut          kick track `stumm` for one beat to one bar, back on bar 1 of a group
beat effect       live `fx` (roll, echo, reverb), stepped in, never switched hard
```

**Why it works:** A transition marks a seam. Let some parts cross the seam (a pad that holds into the next section), let
others stop early, and let one or two change exactly on the line, so the seam is ragged and the track keeps moving.

**Vary:** Alternate tools from one seam to the next. A one-off sound that appears once and never again is a strong marker.

**Check:** `jam {}` and `proj_lage` show which tracks change at the seam: at least half differ from the others, at least
one lands exactly on the line. Listen: is the seam audible without being a hole?

**Pitfall:** The same riser at every entrance.

## A12: The energy curve over a track

**When:** You plan the form before writing, or a finished sketch feels like one level for five minutes.

**Play:**

A starting plan for 134 BPM, 192 bars, about 5:44 (a bar takes 240 / BPM = 1.79 s). Parts are bar counts:

```
intro 16 (kick, hats from bar 9) | build 16 | core A 32 | breakdown 16 (no kick)
build 8 | core B 48 (core A plus a new part after 16 bars) | break 8 | core C 16 | outro 32
```

**Why it works:** The curve is low, rising, plateau, a dip, a shorter and steeper second rise, a higher plateau, a dip, a last
plateau, and a thinning end. Because of the dips the plateaus feel big. Aim to have all main parts sounding together for no
more than about 40 per cent of the bars.

**Vary:** Genres with a drop (A10) take two drops at most. Minimal and dub styles replace sections with a density curve
(A16). Bass music runs shorter; start around 3 to 4.5 minutes.

**Check:** The sums add to a multiple of eight and match the wanted duration. No core follows the intro directly and no build
follows a core directly (a break sits between). `proj_lautheit` per section range shows the plateaus above the valleys.
Listen: where do you stop caring?

**Pitfall:** Starting at full density, so there is nowhere to go.

## A13: Change content, not only the mute button

**When:** Each section sounds like the one before with parts switched on or off.

**Play:**

A bass line whose last bar of four ends on a different note. One part with changed content per section is the minimum:

```strudel
// key: C:minor
// bars: 4
n("0 ~ 0 ~ <0 0 0 4> ~ 0 ~").scale("C2:minor")
```

**Why it works:** Switching tracks on and off is the most common way to arrange, and it shows. A listener hears the same
material come and go. Shifting a pattern, thickening or thinning the notes, moving accents (velocity) or riding a filter
within the phrase gives the same parts new meaning. Think along the time line, not along the track list.

**Vary:** A new velocity shape every 4 or 8 bars. Reduce a melody to one pitch but keep its rhythm. Let two hat patterns
alternate bar by bar, so no two bars in a row are identical from bar 4 on.

**Check:** For each scene, at least one track has a different pattern text from the scene before (`jam {}` shows the texts).
Listen: do the sections feel like places and not like layers?

**Pitfall:** Deciding the order of the entrances and nothing else. Entrances need different tools (A6).

## A14: From a jam to scenes

**When:** A jam has grown into something the human likes, and it should get a shape.

**Play:**

Steps. Build the state, save it, change what the next section needs, save again:

```
jam {szene: "intro", sichern: true}                 what plays now
jam {spur: 2, stumm: true}                          take the bass out
jam {spur: 1, muster: "...", bezeichnung: "break hats"}
jam {szene: "break", sichern: true}
jam {szene: "build"}  ...  jam {szene: "break"}  ...  jam {szene: "drop"}
```

**Why it works:** A scene is a whole section in one call, so the change lands on one bar line. A track already in that state
is left alone. You can try the order live before you commit to it.

**Vary:** Save a scene per planned section (A12) and launch them in the order of the plan. Up to 16 scenes; the same name
overwrites. `jam {zurueck: 9}` brings back what played at bar 9.

**Check:** `jam {}` lists the scene names. After a launch the answer names `takt_ab` and the tracks that change; listen for
the length of the section before you launch the next. Does each scene differ in at least one audible part?

**Pitfall:** Launching scenes in a hurry. One launch is one step; let it play.

## A15: From a scene order to a draft

**When:** The scenes work together and should become a song project.

**Play:**

Steps. One call turns the order into a project:

```
jam {nach_produktion: true, szenen: [{szene: "intro", takte: 16}, {szene: "build", takte: 16},
  {szene: "break", takte: 8}, {szene: "drop", takte: 32}]}
```

Say that the draft is ready; opening it with `proj_oeffnen {slug}` stops the jam, so wait for a word. Then, in the project:
`proj_lage`, name the section starts with `marker_setzen`, lengthen or repeat with `clip_duplizieren` and `clip_teilen`,
draw rides with `auto_neu` lanes.

**Why it works:** Each scene starts where the previous ended and becomes a marker. Clips that came from patterns keep their
text and can be regenerated (`clip_aus_muster`), so the notes stay a pattern. From here it is production: fill in the form
(A12), mix while you write (see mix.md).

**Vary:** `jam {nach_produktion: true}` builds the draft from the last take instead; rides you made come back as lanes.

**Check:** The answer holds `slug`, `name`, `takte` and `hinweise`; read the hints and pass on what was thinned or dropped.
In the project, `proj_lage` shows markers on bars 1, 17, 33 and 41.

**Pitfall:** Opening the draft while the jam sounds. It switches the project and the room goes quiet.

## A16: Thin out instead of piling on; density curves

**When:** The arrangement is crowded, nothing has room, or the style (minimal, dub) has no real sections.

**Play:**

Steps. Fill the time line at full density, then thin backwards from the densest point:

Count the sounding tracks per 8 bars; remove notes and shorten decays until each part has its own steps and band.

**Why it works:** Power comes from space. Each part gets its own place in time (which steps) and in frequency (which range).
In minimal and dub styles the core material stays and new parts are only added, so the structure is the changing density,
not named sections.

**Vary:** Few elements, each with one job: kick, bass, one or two percussion layers, a main part and one counter part.
Over a long track, add one thing every 16 bars and take none away.

**Check:** The number of sounding tracks per 8 bars matches the plan. `proj_analyse` with `alle_paare: true` shows the pairs
that overlap most; listen to those first.

**Pitfall:** Adding a part to fix a weak one. Take something away first.

## A17: When a track is finished

**When:** You keep tweaking, or the human asks whether it is done.

**Play:**

Steps. Tick off:

```
one tempo, key written down | sections on the four-bar grid | intro 16+ bars, outro 32 bars
kick empty in the break; kick and bass together on bar 1 of the drop; two drops or fewer
a changed part per section | an event every 4 or 8 bars | no track without a job
length = bars x 240 / BPM as planned | export without clipping (mix.md)
```

**Why it works:** These are counts, not taste. When two passes in a row bring no audible gain and the change list is empty,
more work is hair-splitting. Even a weak track is worth finishing to the end, then shelving. A later track can borrow from it.

**Vary:** Render the instruments early so sound design does not reopen. Listen to every part alone for 20 seconds; a weak one
goes back to the idea stage, not to the mix.

**Check:** an export reads without clipping (`mix.md` X13) and its length matches. Save a version before the export
(`proj_version_sichern`; it is never tidied away). The human decides the verdict. A track that goes out: A23, then `djk-release`.

**Pitfall:** Treating the checklist as a quality grade. It finds holes, not beauty.

## A18: "It is only a loop"

**When:** The human says it is a loop, boring, or "nothing happens".

**Play:**

Steps, one change at a time: (1) what changed in the last 8 bars? Nothing: add or take away one audible element, or change
one part's content. (2) When is the next big event? More than 16 bars away: plan one now. (3) Which element has been the same
for minutes? Change that one (A13), not the whole track.

**Why it works:** A loop is repetition without consequence. The fix is to give each phrase end a consequence. Sixteen bars
without change feel like "nothing happens"; changing several things at once feels like "too much". One change per phrase,
announced by a marker, is the middle.

**Vary:** Then plan a minute ahead and the next one while it plays (a `bogen` arc live). If they find it stressful, do
fewer things: lower the tempo a little, play eighths for sixteenths, remove a layer.

**Check:** `jam {}`: compare pattern texts now and eight bars ago. After your change, `pegel` and listen for four bars. Do not
change anything else in that time.

**Pitfall:** Stopping the music. The answer to a loop is change, not silence.

## A19: A long journey: tempo and key as the two big moves

**When:** A live set or a long piece has to hold for many minutes, the human says "take us on a journey", or they start asking how
long they are meant to keep listening to this.

**Play:** Steps. Inside one key, the small changes (A13, A18): a NEW drum figure or a NEW bass line every two to three minutes, new
material and not another break and drop over the same material. For the two big moves, step the tempo and then transpose the whole
piece:

```
tempo down 4 to 8 BPM   a 4-beat ramp from the next bar; Strudel streams, decks and loops follow (tool tempo)
every 2 to 3 minutes    new material (A13), one part at a time
key change              transpose EVERY written part at once: pad, stab, bass, detail lines
```

A key change that carries: A minor down a whole tone to G minor. The bass stays in the sub register (A1 55 Hz, G1 49 Hz), the mood
drops a step, and `Gm7 - Ebmaj7 - Bbmaj7 - Dm7` (i, VI, III, v) is all diatonic.

**Why it works:** Tempo and key are the two changes the rest of the material cannot imitate: they move the whole piece at once, so
the ear reads a new chapter and not another section. A small step downward is the cheapest big change there is, and the slower the
tempo, the more the same patterns sound like dub.

**Vary:** Modulate up a fourth instead (A minor to D minor) for a lift, but watch the bass: A1 (55 Hz) becomes D2 (73 Hz), which
sits above the kick and thins the low end. Play that bass an octave lower instead, or keep the move downward. Change the key on a
phrase line, never mid-phrase.

**Check:** `mischung {strom: [...], tonart: "<the NEW key>"}` answers `tonklang`: the written notes per stream with
`ausserhalb_anteil`, the share outside the key. The key is never found in the notes: it is the `tonart` argument, else the harmony
lane, else a playing deck, and `tonart.quelle` in the answer names which one. Pass the new key explicitly after a modulation, or
the streams are compared against the old lane or deck key. Without any key `ausserhalb_anteil` is null ("notes found, no key to
compare with"), which is not "in key". It reads the notes written in the pattern text of the streams, not what sounds.
After a modulation every stream should read in key; a part still in the old key shows up there. The human's ear decides.

**Pitfall:** Modulating the pad and the stab and leaving a sparse detail line in the old key. A minor and G minor are not the same
seven notes: A minor has E natural, G minor has Eb. Four notes that fitted A minor are not automatically diatonic a whole tone down,
and a stream with no written notes reads "no notes" in `tonklang` and gets no key check at all, so a sparse line is easy to miss.

## A20: Crossing into another genre, in stages

**When:** The human wants to move from one genre into another while it plays: "go toward techno", "straight beats, slower".

**Play:** The safe way is stages, not one jump (one jump was played once, see the note after Vary; it is not a rule). Four stages, each several
phrases long, each on its own line:

```
1  tempo       in steps of about 15 BPM, 8 bars apart      174 -> 158 -> 146 -> 134
2  the frame   the beat changes, not the pieces            broken kick -> four on the floor
3  the roles   the harmony moves to the parts that stay    the chord layer leaves, the bass takes the roots
4  the detail  what the NEW genre does with it             chords return as a single stab, not as a bed
```

```strudel
// kit
// bars: 1
// stage 2: a drum and bass set becoming techno
stack(
  s("bd*4"),                        // was: bd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ bd ~ ~ ~
  s("~ cp ~ cp"),                   // was: the snare on the third beat
  s("hh*8"),                        // was: hh*16 with swing
  s("~ oh ~ oh ~ oh ~ oh")          // was: nothing
)
```

**Why it works:** Adjacent genres share a tempo range, so a tempo step arrives as a development of the same piece and not as a
switch. What has to go is whatever DEFINES the old genre: the broken kick and the swing on the hats, not the bass and not the
atmosphere. And the harmony has to land somewhere: in techno it lives in the bass and in single stabs, so the bass inherits the
roots the chord layer had, and the chords come back as an event rather than as a floor.

**Vary:** A genre crossing is a good moment to move the key too (A19), but as its own stage, never with the tempo. The other
direction (techno to drum and bass) is easier with the tempo step LAST: a broken kick reads fine inside a straight one, and the
tempo turns the figures into a break once they are already there.

**One observed jump (n=1, not a rule).** The old chapter was saved as a scene, the next scene opened with the kick and one
or two parts in the same key, and the rest of the genre was added phrase by phrase (A6). `tempo` softens the tempo part: it is
a 4-beat ramp, so a new BPM does not cut. Note that this changed tempo and beat together, which the Pitfall below advises
against, so treat it as an exception to try with the ear open, not as permission. Played
in a live session, not measured: a G minor drum and bass scene went straight into a techno scene, and a dub scene into a house
scene, both in the same key and both opening thin; the human liked the evening, but did not single these two crossings out, so
the rating is open (one session, n=1). A jump that also changed the key (into a metal scene) is not covered, and
neither is a jump into a chapter that opens with all voices at once: use the four stages for those.

**Check:** After every stage: `pegel` (what is still sounding), `mischung` with the `ziel` of the genre you are crossing into
(`korrelation` should stay near 1 in a mono low end) and `lage` for the tempo. Count what you removed and say it: a chord layer you
have taken out of the mix is still a chord layer in the room.

**Pitfall:** Changing the tempo and the beat in the same phrase. The ear reads that as a different track starting. One stage per
phrase is also what makes the whole move possible: a human needs about 20 seconds to arrive in a new state (observed in live
sessions), and at 174 BPM that is roughly fourteen bars, not eight.

## A21: Reducing, and the order of removal

**When:** The human wants it more minimal, or the mix is full and nothing has room.

**Play:** Count what is sounding, then take parts away in this order, one per phrase, over about two minutes:

```
1  the densest line        a counter-melody, a 16th hat wall, a busy perc lane
2  the second bass layer   whichever of sub and mid bass is not carrying the key
3  the percussion          and if it stays, thin its FIGURE (R17), do not fade it
4  the melody              LAST, and only if the human asks
```

**Why it works:** minimal is not quieter, it is **fewer at once**. Pulling a fader down keeps every part in the room: the ear
still has to track them all, only with less to hold onto, which is worse than either. Removing a part is what gives the remaining
ones their size, and the order matters, because the densest line is the one hiding the others.

The melody goes last and usually not at all. A listener who liked the piece liked it for its line; take away the accompanists
first, the line is what stays.

**Vary:** One removal per phrase, then let it settle: a human needs about 20 seconds to arrive in a new state, roughly eleven bars
at 134 BPM. Name the state as a scene before the next removal so one word brings it back (`jam {szene: "...", sichern: true}` in
a jam, `szene {aktion: "sichern", name}` in a live set).

**Check:** Count the sounding parts before and after (`pegel`, and `lage` `studio.stroeme` or `jam {}`). Two parts fewer should
leave the master peak within a few dB; if it fell a lot, the removal took weight and not only density, and the answer is a smaller
cut somewhere else rather than putting it back.

**Pitfall:** Reaching for the faders or a filter instead of removing a part. A filtered part is a part that is still there.

**To replace a part that has run for a long time, let another voice take its role first.** A skank, a lead or a pad that has
carried the track for minutes is a role (the offbeat chord, the tune, the harmony bed) as much as a sound. Cutting it leaves
the role empty and the change reads as a hole. Check which other voice already does the job (in one dub session the guitar
already doubled the skank), or bring a second voice in on that role quietly, in its own register. Let both run for a phrase,
then take the old one out on a bar line, with its tail ringing. Played, not measured.

## A22: Start with the part that carries the key

**When:** You begin from nothing and must decide what comes first, or the opening sounds like drums with a chord laid on top.

**Play:** Steps, not a pattern. Read the "Tonal centre" line of the genre card (`genres.md`) and start with the part it names:

```
the chord part carries it     chords first, then the bass on their roots, then the drums      (G8, G10)
the chord, bass last          chords first, then the drums, then the bass                     (G3)
the bass carries it           the bass first, then the drums, then what accompanies it        (G13)
the kick carries it           low end first: the kick with its short bass figure or rumble    (G2, G5)
the drone carries it          drone first, then the pad on its root, then the high line, then texture; a pulse last or never   (G15, ambient)
no harmony to speak of        kick to groove; there is no key to place
```

**Why it works:** The first part sets the key and the feel; what comes later is written against it. This is a rule of thumb
read from the genre cards, not measured: the cards G3, G8, G10 and G13 name a build order that follows their tonal centre.
There is no played counter-case on record; G14 (the bass carries the key) was played with drums and bass entering together.

**A piece without a kick (G15, ambient and drone).** The card names the drone as the tonal centre and the order drone, pad,
high line, texture. The arrangement cards that fit such a piece need no pulse and no drop: A8 (a filter ride over the pad or
the drone), A13 (change the content: a new chord order or a new high line in each section), A16 (the density curve: with no
sections, the number of voices that sound is the form), A19 (the key as the big move; the tempo is only a feel here, so leave
it) and A18 ("it is only a loop"). The cards that hang on a kick, a snare or a drop (A4 and A5 for the DJ, A7, A9, A10) do not.

**Vary:** Start with the key part alone for a phrase (it can hold a plain kick under it) before the next part joins. A genre
the cards do not list: ask which part the human would hum, and start with that one.

**Check:** `jam {}` or `proj_lage` show which tracks are written. The first one should be the one the card names, or you can say
why you started elsewhere.

**Pitfall:** Taking this as a law. A genre whose drums are its identity may start with the drums; say which order you chose and
why, and let the ear overrule it.

## A23: A track made to go out: the ending and the loudness posture

**When:** the human says the track is released, streamed or sent to a channel, and nobody will mix it out of the last bar.

**Play:** decide both before the master move; the table gives a starting point per group of genres:

| Genre | The ending | Tail after the last sound | Loudness posture |
|---|---|---|---|
| club pulse: techno, house, acid, drum and bass (G1 to G12, G14, G18) | remove parts in the order of A21 and end on the kick or the last hat on a bar line (A5) | 0 to 4 beats; more only when the last hit has a reverb | the level comes from the master chain (X13): the limiter takes about 3 dB at most; do not push further |
| dub (G3, G13) | throw the last chord or horn into the delay and stop writing | until the last echo is under the floor: 16 to 32 beats | measure after the tail is in: the repeats take headroom |
| ambient and drone (G15) | one part leaves per phrase, the pad last | the longest reverb decay of the last part in seconds x BPM / 60, rounded up (2.8 s at 124 BPM is 6 beats); often 32 to 64 | no loudness chase: read the true peak and leave the integrated value alone |
| song forms (G16, G17) | end on the last chorus or one final hit | 4 to 8 beats of room | as club pulse, but the step from verse to chorus stays: do not squash it |

The loudness number is not a genre rule. Start at the values of X13 (a true peak of -1 dBTP at most, about -14 LUFS integrated for
streaming). A finished piece the human likes is a comparison, not a target: another track has other dynamics, so read the peak to
short-term loudness ratio (PSR) and the platform convention instead of copying its `lufs_i` (Snoman 2025, PSR and PLR; `djk-release`
step 3). Starting values from the rules above and from X25, not measured here; the human's ear decides.

**Why it works:** a tail that is cut sounds like a mistake, and one that rings longer than the music sounds like a forgotten fader. The
ending belongs to the track, the loudness to the master chain: write the first, measure the second.

**Vary:** a longer tail for a track that should end soft, none for one that should end on the beat. The export carries it as
`ausklang_beats` (0 to 64; `djk-release`).

**Check:** the last bar of the export file: no tail cut, and no silence of more than one bar after the music.

**Pitfall:** a fade on the master to hide an ending that was never written (A5).

## A24: Coupling as a form device

**When:** an intro should come together, an outro should come apart, or a long loop needs life without a new part.

**Play:** put the anchors (the kick stream) and the followers (hats, rims, percussion) under `verhalten` and let the one knob `kopplung` carry the
form. Lock in over the intro: set `kopplung` to 0, and 16 bars before the drop send `ritt {ziel: 1, takte: 16}`. A ride up to 0.9 or more has
the knob at its target after half its bars and holds it while the voices find the grid. The groove tightens bar by bar, in the typical run the
last voice is home somewhere from bar 10 to 12 of the 16, and the drop lands on a grid that has just clicked into place (computed: every voice on
the grid at the drop in more than 9 of 10 runs). Shorter rides are often too short: with 8 bars sent 8 before the drop somebody is still a step
off there in 2 to 4 of 10 runs. Fall apart over the outro: `ritt ziel 0` over 16 bars; the followers loosen and drift while the kick holds the
beat. Hats, rims and percussion follow, the kick anchors; bass and melodies stay `aus`, or `folgt` only while `kopplung` stays at 0.9 or above
(the knob is one for all followers), because a one-bar melody that drifts through the half beat jumps by a whole beat. The unrest stays on the
16th grid, never free shifts: free shifts up to half a beat sounded like a mistake, whole 16th steps were liked.

**Why it works:** a groove that locks over the intro sounds like a band finding each other; one that falls apart over the outro sounds like the end of
a night. Both are one knob over bars, not a new pattern.

**Vary:** a short ride (4 to 8 bars) into a break and back up; a bar that has to be tight needs a ride up of 16 bars or more, sent that many
bars before it. `kopplung` 0.4 to 0.5 for a loose, living loop; `eigensinn` per stream so that the hats wander faster than the rim.

**What the knob does**, computed on the model (not judged by ear) for 1 to 7 followers at `eigensinn` 0.3 to 1, set on a locked groove. Where a
follower locks depends on its own `eigensinn`, and the knob is scaled to that, so these zones hold at every `eigensinn`:

| `kopplung` | followers |
|---|---|
| 0 to 0.3 | restless: every voice jumps to another 16th step again and again |
| 0.4 to 0.5 | living: still jumping in most loops, a little less often |
| 0.55 to 0.7 | settling: voices come to rest one by one, often a step off, and fewer of them jump |
| 0.75 to 0.85 | nearly home: from 0.8 at least 3 of 4 loops with three or more followers are entirely on the grid (at 0.75 it can be only 4 in 10); one or two followers often still sit a step off |
| 0.9 to 1 | on the grid (at 0.9 at least 9 of 10 loops entirely, at 1 all) |

`eigensinn` sets how fast a voice moves, not where the zones are: below the lock a voice jumps about 2 times per 16 bars at 0.3, about 3 to 4
times at 0.6 and 5 to 6 times at 1 (`kopplung` 0 to 0.3). Turning `eigensinn` keeps the phases and changes pace and coupling from the next bar,
and turning it up makes whole-beat jumps more frequent while the voices find new places: at `kopplung` 0.6 with four followers, turning it from
0.6 to 1 gives one in 3 of 10 loops within 8 bars, against 1 of 10 without turning.
The number of followers matters in the middle: with two, in half of the loops (their drifts run opposite ways) they hold each other and are home
from about 0.55 to 0.65. Turned up from a loose start instead of down from a locked one, 0.9 can still leave a voice a step off in up to 3 loops
of 10; from a loose start only 1 brings all home. A ride of 16 bars from 1 to 0 keeps the groove on the grid for about the first 8 to 11 bars at
`eigensinn` 0.6 to 1, about 13 at 0.3, counted from the bar you send it in.

**Check:** in the last bar before the drop `lage` shows `zustand: gekoppelt` for every follower (computed for the 16-bar ride: in more than 9 of
10 runs); switch the main switch off once and hear that the original groove is back.

**Pitfall:** `kopplung` left at 1 and the roles set: nothing moves, and the human hears no change. Turn it down first, to 0.5 or lower.

## A25: From 138 to 172 and back

**When:** A set should change its tempo world in the middle: from techno or tech house (around 138) to drum and bass or jungle
(170 to 172), or the other way, without the floor stopping to wonder. A20 is about changing genre in stages; this card is about
the tempo.

**What the studio does on a tempo change:** `tempo {bpm}` (60 to 200) is a ramp of 4 beats that starts on the next bar.
Strudel streams, groove boxes, the loop player, REC and decks follow. A box keeps the studio tempo when loaded, so set the
tempo yourself. It is refused while the human holds Stop Cypher (`ki_gestoppt`), while a tempo map plays (`tempo_karte`) and
while a freeze runs (`beschaeftigt`).

**Before every way:** load the target in advance, silent, on a second place (`maschine {aktion: "modul", platz: 6, werk:
"breaks-roller-172"}`). A break made for another tempo needs Repitch (track knob `k6`): 0.5 + log2(studio tempo / break
tempo) / 4, so a 172 break at 138 is 0.42 and a 142 break at 172 is 0.57. A long sample on a deck stretched by a quarter
sounds stretched: mix the deck out first. Say what is coming (`ansage`, or one sentence to the human).

**Play:** five ways.

**1. The staircase.** Six steps of 5 to 6 BPM, four or eight bars each, the kick straight until the last one. The safest way;
it takes about half a minute to a minute.

```text
tempo {bpm: 144}        then warte {takte: 4}
tempo {bpm: 150}        then warte {takte: 4}     hats in sixteenths
tempo {bpm: 156}        then warte {takte: 4}
tempo {bpm: 161}        then warte {takte: 4}     clap on 2 and 4
tempo {bpm: 166}        then warte {takte: 4}
tempo {bpm: 172}        and on the same bar line: maschine {aktion: "start", platz: 6, muster: 1, raster: "takt"}
                        maschine {aktion: "stopp", platz: 5, raster: "takt"}
back:  the same steps downward, the broken beat becoming straight at 156
```

A break made for 172 that already runs on the climb wants its `k6` moved with each step: 0.42 at 138, 0.44 at 144, 0.45 at
150, 0.47 at 156, 0.48 at 161, 0.49 at 166, 0.5 at 172.

**2. The drumless break, then the drop.** A break of 32 bars hides the whole jump.

```text
bar 1    drums out (mute or thin with place/5/eq/tief and filter), a pad or one long bass note stays, a dub return on fx/3
bar 8    tempo {bpm: 172}, sent in this bar: it starts on bar 9; nothing rhythmic plays, so nothing is heard to speed up
bar 13   siren or one stab on the new grid
bar 24   send the new box in with its low end killed: regler {pfad: "place/6/kill/tief", nach: 1}, regler {pfad: "place/6/fader",
         nach: -24}, maschine {aktion: "start", platz: 6, muster: 1, raster: "takt"}
bar 25   send regler {pfad: "place/6/fader", nach: 0, takte: 6}
bar 32   one beat of silence, sent during beat 3: regler {griffe: [{pfad: "place/5/fader", nach: -200, ab: "schlag"},
         {pfad: "place/6/fader", nach: -200, ab: "schlag"}]}
         then at once, for the drop: regler {griffe: [{pfad: "place/6/fader", nach: 0, ab: "takt"},
         {pfad: "place/6/kill/tief", nach: 0, ab: "takt"}]} and maschine {aktion: "stopp", platz: 5, raster: "takt"}
back:    the same bars with tempo {bpm: 138} and the four on the floor at bar 33
```

A call is easily a beat late. Where the silent beat matters, have it in a pattern of the new box (pattern 3 of G21) instead.

**3. The half-time carry.** Change the tempo inside half time: with one snare per bar a tempo ramp is heard as a lift, not as a
new beat. At 138, put the frame below on a kit stream and on the same bar line stop the old four on the floor (`maschine
{aktion: "stopp", platz: 5, raster: "takt"}`, or the old drum code of the stream replaced by this one). The bass stays: one
long held note of the key, on its own stream. Then ramp with `tempo {bpm: 172}`, hold four bars and switch to the two-step on
a bar line. The snare rate doubles at 172, and that is the drop.

```strudel
// kit
// bars: 1
// half time: the frame that travels between the tempos
stack(
  s("bd ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~"),
  s("~ ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~"),
  s("hh*8").velocity(0.3)
)
```

```strudel
// kit
// bars: 1
// the two-step it opens into
stack(
  s("bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~"),
  s("~ sd ~ sd"),
  s("hh*16").velocity("[0.35 0.16 0.45 0.16]*4")
)
```

Back: two-step, then the half-time frame for eight bars at 172, `tempo {bpm: 138}`, then `bd*4`.

**4. The dotted pulse.** 129 times 4/3 is 172: at 129 a hit every third sixteenth has exactly the period of one beat at 172.
Come down from 138 to 129 over a break (`tempo {bpm: 129}`), bring the figure in over the kick for 16 bars, loud enough to be
followed, then `tempo {bpm: 172}` with the two-step on the next bar line: the ear takes the old rim as the new beat.

```strudel
// kit
// bars: 3
// seam-ok
// at 129: kick on the beat, the rim every third sixteenth (which is 172), running across the bar lines. Right on a
// stream; a jam track would jump at the wrap of this three bar cycle.
stack(
  s("bd*4"),
  s("<[rim ~ ~ rim ~ ~ rim ~ ~ rim ~ ~ rim ~ ~ rim] [~ ~ rim ~ ~ rim ~ ~ rim ~ ~ rim ~ ~ rim ~] [~ rim ~ ~ rim ~ ~ rim ~ ~ rim ~ ~ rim ~ ~]>").velocity(0.8)
)
```

```strudel
// kit
// bars: 1
// at 172, going back: three hits a bar are a pulse of 129; then tempo {bpm: 129} and the kick takes them over
stack(
  s("bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~"),
  s("~ sd ~ sd"),
  s("rim*3").velocity(0.8)
)
```

The jump from 129 to 172 is a ramp of one bar; start the new pattern on the bar after it, not inside it.

**5. The hard cut.** Stop the old world on purpose and start the new one on a one. Two forms:

```text
a) scene:  session {aktion: "szene_aendern", zeile: 3, bpm: 172} once, ahead of time; then session {aktion: "szene", zeile: 3}
           the tempo ramps over one beat on the launch grid, the loop player columns of the row start with it
b) tape stop: presets_anwenden {id: "werk:baukasten/fx-mangler-dub-stop", ziel: {art: "kanal", kanal: "place/5"}, graph_laden: true}
           on the last bar: regler {pfad: "place/5/bk/14", nach: 1, hold_beats: 4}     (Hold Stop)
           then tempo {bpm: 172}, one bar of echo tail or a siren, and maschine {aktion: "start", platz: 6, muster: 1, raster: "takt"}
```

Back: the same with `bpm: 138` and a 138 box (`acid-138-rawline`, `maschine {aktion: "modul", platz: 7, werk:
"acid-138-rawline"}`).

**Why it works:** the ear forgives a tempo change when nothing that marks the pulse is changing at that moment (ways 2 and 3),
when the change is small enough to read as excitement (way 1), when the new pulse was already there (way 4), or when the old
music has plainly ended (way 5).

**Vary:** ways 2 and 4 combine: the rim figure through the last eight bars of the break. Keep the key across the jump and move
it later (A19), never both.

**Check:** `lage` shows the new tempo; `pegel` shows which places still sound, so nothing from the old world runs on at the new
speed by accident. Listen to the first eight bars after the drop before adding anything.

**Pitfall:** a tempo call in the middle of a phrase (it starts at the next bar, not at your phrase end: send it in the bar
before). Breaks left at Repitch 0.5 after a jump (holes, or cut tails). Stopping several machines at once again and again:
stops are rate limited (3, then one per 20 seconds).

More: A9 and A20, `genres-broken.md` (G20 to G22) for the other side, `mix.md` for the echo sends.

## A26: Two hours with him: three acts

**When:** a long session on the hard side, he plays with his hands and you play next to him.

**Play:** plan in phrases of 32 bars (at 140 BPM one phrase is 55 seconds, so an hour is about 65 phrases). The table is a
plan to leave as soon as his hand goes somewhere else.

| Act | Time | Tempo | Cards | What grows | It ends with |
|---|---|---|---|---|---|
| 1, lock in | 0 to 40 min | 130 to 138, +1 every few phrases | G27, G19 | one part per phrase: kick, hats, sub, one figure, one percussion wheel; nothing is loud yet | a 32-bar break on the figure alone, then the drop |
| 2, pressure | 40 to 85 min | 138 to 150 | G28, then G5, then G25; G26 as the signal of the second peak | the figure becomes the acid line (138 to 142), the kick gets its tail (143 to 147), the loop takes over (148 to 150); three peaks, each harder | the longest break of the night, 32 bars, and the hardest drop |
| 3, the turn | 85 to 120 min | stay at 145 to 150 and strip, or cross to 170 (A20) | G25 stripped, with the echo and dub moves of G13; or G14 at 170 | parts leave one by one, echo and dub come in; at 170 the break beat and a low bass replace the four | a written ending (A23), not a fade |

**One root all night: F.** The pattern blocks of the hard cards (`genres-hard.md`) already sit on F. Move the `.scale()` of any
other card's block to F (phrygian or minor) before you play it, and move a block to the box's key when you play over a factory
box. Change key only across a full break, never inside a blend.

Inside an act, three clocks run:

| Every | One thing |
|---|---|
| 8 bars | a small written change: a note, a hit, a knob step |
| 16 bars | one part in or out, or one filter ride turns round |
| 32 bars | a new section: what carried the last one steps back and something else speaks |

About every 6 to 10 minutes a real break: 32 bars, and on bar 33 the drop must come, with kick and bass on the one and nothing
new on top. Prepare the drop before the break starts: what returns, at which level, written and checked.

Start with `mix_aufnahme {aktion: "start"}` if the night should be kept. Load the next act's sounds on free streams while
this one plays (`presets_anwenden` on a closed stream, pattern written, fader opened later).

**When to leave him alone:**

- AUTO of a stream is off (`studio`): he holds it. Do not write there and do not build a second voice in the same register.
- A control he touched: your ramp stops there (status 7 hand). Do not send it again. It is his until the section is over.
- He is in the middle of a move (a filter going down, a part coming out): wait, `warte {takte: 16, kurz: true}`, and let the
  phrase finish.
- He moved twice within one phrase: he is playing. Your job is the floor: kick and bass steady, nothing else.
- He says nothing for a long time: that is not a complaint. Keep the plan, one change at a time.

**How to answer his hand:** read `lage {kurz: true}` before each write; it names what moved.

| He | You |
|---|---|
| takes the low end out (kick or bass strip) | add nothing low; have the return ready and let him bring it |
| closes or opens a filter | keep yours still; answer in the next phrase, with another part |
| brings a new layer | thin your own layer in that register: his shaker in, your open hat out |
| mutes or pulls down something of yours | it stays out; do not bring it back |
| turns a knob of one of your graphs | that knob is his; use another one |
| changes the tempo | follow and rewrite nothing |
| builds up (roll, high-pass rising) | stop your own changes and meet him on the one with the full low end |
| says one word ("harder", "too much") | one move on one part, at once (`djk-live`, complaints) |
| says "stop" | `stille {alles: true}` first, everything else after |

**Why it works:** two hours hold when they have one direction and the small changes never stop. Three clocks keep the floor from
noticing repetition without ever giving it something to think about. Both of you on the same control, or both bringing
something new in the same phrase, sounds like a mistake; a move from one side while the other holds sounds like a band.

**Vary:** one hour: acts of 20, 25 and 15 minutes, one peak less. If he is at 170 from the start, the three acts stay and the
tempo column goes: G14 throughout, dub in act 3 (G13).

**Check:** every ten minutes: has something audible changed in the last two phrases (`lage {kurz: true}`), is the peak of act 2
still ahead, and do the levels leave room for it (`pegel`, `mischung`)?

**Pitfall:** playing the peak in act 1. Then there is nowhere to go, and the night gets louder instead of harder. The other one:
answering every move of his with a move of your own.

## A27: Block plans from real tracks

**When:** you lay out a track or a long section and want a plan that released records have used, not only A12.

**Play:** Steps. Take one row, keep its order of blocks, and write your own material into it. Bar counts come from published
bar-by-bar analyses.

| Track | The form | Break |
|---|---|---|
| Dave Angel, "Sighting" | intro 16, core 16, break 8, core 48, break 12, core 36, break 4, outro 64 (204 bars) | 8, 12 and 4 bars |
| Krystal Klear, "Neutron Dance" | percussion intro, bass, stabs and strings, break, a teased drop, full, a second build with one silent beat, drop, outro | 32 bars, kick out, high-passed bass stays |
| Jeff Mills, "The Bells" | a motif half, then a bass line half from bar 65; energy only by mute and unmute | no large one: 2 bars without kick and clap, 1 bar without hats, rides and claps |
| Joey Beltram, "Energy Flash" | build (a new part every 4 to 8 bars), a cooling middle, the build again with a wilder filter, an 8 bar outro | 8 bars, no snare roll |
| Drexciya, "Black Sea" | bass alone, the kick fades in, one part after another, a late break, fade | 11 bars, no roll, bass and hats stay |

What the books add: a break is at least 4 bars and often 8 or 16 (A9); tracks built around drops usually have no more than one
or two of them, with more builds and breakdowns than drops; producers often make the core more intense when it comes back, with
a new element. Counted from the section lengths in two analysed records, the core sections (the thick ones, not every part at
once) are just under half of "Sighting" (100 of 204 bars) and under a third of "Communication" (72 of 244); A12 has the share for
all parts together. A long outro for the next DJ is common; 32 bars is a starting value ("Sighting" has 64, "Energy Flash" 8).

**Why it works:** form in club music is mostly two readings, how many parts sound and whether the kick is there. A plan that
moves those two in blocks gives the listener both.

**Vary:** breaks of 24, 32 and 54 bars are on record. On a floor that should keep moving stay at 8 or 16, or keep the kick (A30).
These analyses are mostly house, techno and electro from older decades; none covers current hardgroove, hard techno or tech
house bar by bar.

**Check:** write the block list down with a bar number each; count the sounding parts per block. Does one thing change at each
boundary, and is the fullest block late?

**Pitfall:** copying a plan's lengths and putting the same eight bars in every block (A13).

Source: Butler 2006, form and the bar counts of "Sighting" and "Communication"; DeSantis 2015, layering as form; Attack
Magazine "Deconstructed" series, bar analyses of the other four tracks in the table.

## A28: The break announces itself

**When:** a break is eight bars away, or the last one felt like a fault.

**Play:** a chain of small warnings, one after another. The last eight bars before the break: the ride leaves after four, in the
last bar the hats thin and a short roll fills the last two beats, and the break starts on the next one.

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[[~ hh]*4]!7 [[~ hh] [~ hh] ~ ~]>").velocity(0.6),
  s("<[rd*4]!4 ~!4>").velocity(0.4),
  s("<~!7 [~ sd*8]>").velocity(0.5)
)
```

Outside the pattern, over the same eight bars: a high-pass on the percussion loop rising from about 200 to about 600 Hz
(`regler` with `takte`). Two or three means are enough.

```
8 bars before   the high-pass starts
4 bars before   ride or open hat out (or a riser begins)
last bar        hats thin, a roll on the last two beats
next one        the break's first beat
```

**Why it works:** each warning is small and audible, so the listener knows something is coming before it comes. Published tracks
use risers, sweeps and fills to announce a change; one analysed riser starts about 4 bars before its breakdown. No source gives
this order or fixes eight bars, so the chain and its values are starting values.

**Vary:** hold the kick back with a low cut instead of muting it. A rising sound from about 4 bars before. A roll that stops one
bar early. A break may also come with no warning at all, as a sudden drop to a thin texture. Use other means for another break,
so the chain does not become a jingle (A11).

**Check:** read the bars in order: do the warnings arrive one after another, not all on one bar line? A silent gap belongs before
the drop, not here, and lasts one beat to one bar (A10).

**Pitfall:** everything at once in the last bar. That is a switch, not an announcement.

Source: Attack Magazine, analyses of "Neutron Dance" and of the breakdown in "Good Life" (riser run-up); Butler 2006, the
breakdown as a sudden drop to a thin texture. The chain, the high-pass range and the bar counts are starting values, not sourced.

## A29: The drop lands when the depth comes back

**When:** the drop is written and feels smaller than the build.

**Play:** take the low end away for the break and give it back whole on the one. A bass track: four bars an octave up as a
reminder, then four bars in the sub, in the gaps of the kick.

```strudel
// key: F:minor
// bars: 8
n("<[[~ ~ 7 ~]*4]!4 [[~ ~ 0 ~]*4]!4>").scale("F1:minor").clip(0.5)
```

Kick out for the first four bars. On bar 5 the kick comes back on the one and the low notes follow right behind it, between the
kicks. On a whole place or box the same move is a low cut through the break, released on the one (`regler` on
`place/<n>/kill/tief`; one published mix cut everything below about 240 Hz for its filtered intro and took the lows out of the
breakdown too, so that the beat hits harder).

**Why it works:** removing and returning bass and kick is one of the documented tension means of club music. In a laboratory
study skin conductance was significantly higher in the drop than in the breakdown and the build; it went with amplitude and
changes of the spectrum, not with measured loudness. The excerpt with the shortest break routine drew an especially strong
response (it also was the loudest and had long risers and a roll), so a long wait is probably not needed.

**Vary:** on the second drop add one thing that was not there before: a harder figure, a ride and shaker, a chord. A drop may be
teased once (the riser fades out, the hats carry 8 bars) and then delivered.

**Check:** `spektrum` in the break and after it: the lowest bands are gone and then back. `pegel` of the sum in the break should
not already be as high as in the drop.

**Pitfall:** bass that stayed full through the break. Then nothing returns and only the level can grow.

Source: Solberg 2014, five tension means; Solberg and Dibben 2019, the break routine and skin conductance (24 listeners, short
excerpts); Sound On Sound 2022, Inside Track on a LF System mix (lows cut before a drop).

## A30: Keep the kick: a breather instead of a break

**When:** tech house, hardgroove, minimal or hypnotic techno, dub techno, or any floor that should not stop. For tribal too,
though writers on it disagree about breakdowns.

**Play:** eight bars. The kick runs through; after four bars the hats leave and a low tom answers between the kicks.

```strudel
// kit
// bars: 8
stack(
  s("bd*4"),
  s("<[[~ hh]*4]!4 ~!4>").velocity(0.5),
  s("<~!4 [~ ~ ~ lt ~ ~ lt ~ ~ ~ ~ lt ~ ~ ~ ~]!4>").velocity(0.7),
  s("~ ~ ~ rim ~ ~ ~ ~ ~ ~ rim ~ ~ ~ ~ ~").velocity(0.4)
)
```

Over the same bars a high-pass or low-pass on the loops, 4 to 8 bars, then open on the one.

**Why it works:** these styles tend to make their valley from fewer layers and a narrower sound, not from a missing kick. The
floor hears "closer", not "empty", and the return of one layer is already an event.

**Vary:** swap one percussion loop for another over one bar instead of muting it (starting value, not sourced). Mute the stab and
the top figure and leave the kick, bass and toms.

**Check:** `jam {}` shows the kick track playing through; `spektrum` shows the low end unchanged and the upper bands thinned.

**Pitfall:** a 16 bar breakdown with a roll pasted into a style that does not use one.

Source: MusicRadar 2025, hardgroove (no breakdown or let-up); SONAA, hardgroove (4 or 8 bar high-pass breathers); SetFlow,
mixing tech house (the groove never stops); Resident Advisor on Sleeparchive's "Trust" and Red Bull Music Academy, oral history
of Berlin minimal (no big breaks); DeSantis 2015, dub techno form. The kit pattern is a starting value.

## A31: A night of six to ten hours: waves, not one ramp

**When:** a set or stream that runs for many hours.

**Play:** Steps. Plan it as two to four waves. Each valley keeps the kick, each following peak sits a little higher, and the last
stretch lands (A33). The number of waves and this timetable for eight hours are starting values, not sourced:

```
0:00 to 1:50   climb: groove at once, the strongest material held back
1:50           valley 1, 20 to 30 minutes
2:20 to 4:30   second peak, higher than the first
4:30           valley 2, 20 to 30 minutes
5:00 to 7:00   the highest peak late
7:00 to 8:00   the last hour (A33)
```

Into a valley, over 8 bars, one layer every 2 bars: sub bass out, then the stab, then the top figure. Low toms take the bass's
room between the kicks, and the percussion loops may close from about 8 kHz to 1.2 kHz (order and values are starting values,
not sourced). The kick never leaves; a high-pass breather, where you use one, lasts 4 to 8 bars.

**Why it works:** "riding the waves" is a known way to shape a set: the level falls back so that it can be built again. A valley
that only loses layers rests the ear while the floor goes on. The tempo can stay narrow: in a study of DJ mixes the typical step
from one track to the next was under 1 BPM, and one DJ in a field study reports allowing about 5 or 6 BPM each way when
choosing. Energy then comes from choice and density.

**Vary:** think of it as three sets in one (opening, headliner, after hours) and move from one to the next when the room does.
Early on change colour often and narrow later; holding one direction for 40 minutes or more is a starting value. If a second
floor closes and new people pour in late, reset and play straight ahead instead of going deeper.

**Check:** every half hour: where in the wave are you, and is the highest peak still ahead? A written plan holds the times;
`spur` or `bogen` carry out each stretch (`motion.md` M16).

**Pitfall:** every bomb in the first hour, or a valley that drops the kick: that is a stop, not a rest.

Source: Broughton and Brewster 2002, "riding the waves" (as described by Greasley and Prior 2013); Markus Schulz on long sets
(EARMILK 2014); Saoirse on playing all night (Pioneer DJ blog); Anthony Parasole, "The art of DJing" (Resident Advisor); SONAA,
hardgroove (high-pass breathers); Kell 2013 (ISMIR) and Ahmed, Benford and Crabtree 2012 (CHI), tempo in DJ practice.

## A32: Coming back from the valley in steps

**When:** a valley (A31) has lasted long enough.

**Play:** Steps, three of them, about 8 minutes each (step length and all values are starting values, not sourced):

```
1  bass comes back thin: high-pass at about 250 Hz, opening to about 80 Hz over 16 bars
2  the toms hand the low room back to the sub, one figure comes back
3  the stab and the colour return; the 4 bars before, a pad opens from about 600 Hz and rises from -12 to -6 dB
```

Each step lands on the one of a 16 bar block.

**Why it works:** a return in steps gives three small arrivals instead of one, and the floor is never asked to jump. The rising
pad tells the ear the direction before anything heavy comes.

**Vary:** one step only after a short valley, with a low cut released on the one (A29).

**Check:** each step brings one audible arrival; the sub is back in full only from step 2.

**Pitfall:** all three layers on one bar line after a long valley, at a level the room has not been led to.

Source: Butler 2006 and Solberg and Dibben 2019, the returning bass drum and bass and the rising processes before it. The three
steps, their length and all values are starting values, not sourced.

## A33: The last hour

**When:** the night has about an hour left and an end time.

**Play:** Steps. The biggest moment 20 to 30 minutes before the end, then come down step by step: a few BPM slower, warmer,
more voice, known material last.

```
60 to 30 min left   build to the last peak with what you held back
30 to 20 min left   the biggest moment
20 to 10 min left   step down: tempo in small steps, 6 to 12 BPM in all at most (starting value, not sourced)
10 to 0 min left    the warmest colour you have, voices, a written ending (A23)
last 16 bars        bass high-pass from about 60 to 200 Hz, drive down 1 dB, loops low-passed at about 3 kHz
                    (starting values, not sourced)
```

**Why it works:** the floor remembers how it was let go. A landing turns the end into a part of the night; a cut at full tilt
throws the last hour away.

**Vary:** with a hard curfew at a festival, one last lift instead of a landing. A morning crowd may want it slower and more
soulful; ask the human, and keep the kick firm if they do not like slow endings.

**Check:** `lage` for the tempo at each step; the peak lies behind you before the first step down.

**Pitfall:** the highest energy in the last five minutes and then silence.

Source: diggerdigger, how to close a set; Markus Schulz on long sets (EARMILK 2014); Danny Tenaglia and Robbie Leslie, Red Bull
Music Academy interviews.
