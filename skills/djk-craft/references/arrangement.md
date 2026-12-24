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
