---
name: djk-craft
description: 'Use when the question is musical, not technical: what to play in a genre, how a groove, a percussion layer, a bassline, a chord progression, a melody, a hypnotic sequence, an arrangement or a mix is made, and which instrument or effect suits a sound, while jamming (djk-jam), playing live (djk-live) or producing (djk-production) in the cypher-dj studio. Also when the human says something sounds stumbling, stiff, boring, cheesy, thin, too busy or "like a loop", or names a genre or a feeling ("hypnotic", "deep", "tech house", "dub", "acid", "ambient", "drone", "hip hop", "trap", "pop", "liquid", "more groove"), or pairs a groove with a composer or style ("reggae Mozart", "techno Bach"). Not for operating the studio (tools, refusals, saving): that stays in the other djk skills. Not for finding out by measuring what is wrong with a sound (djk-measure): come here with the reading.'
---

# djk craft: how the music is made

The other djk skills tell you how to work the studio. This one tells you what to play. It is a set of **cards**: each card is
one technique with a pattern that plays as it stands, the reason it works, the knobs to vary it, and what to check. Load only
the file you need; do not read them all.

**What is not here:** delivering a finished track (export, file formats, tags, cover, the loudness check against a target) is
`djk-release`. Here is only what the track must be like before that: its ending and loudness posture (`arrangement.md` A23,
`mix.md` X13).

**Your own notes:** read `references/own-notes.md` if it has entries; write what you learn there, not into the other files: an update keeps this file and replaces the others.

**A new piece always takes two files:** the genre card in `references/genres.md` (the hard side: `references/genres-hard.md`), and `references/motion.md` before you
save the first scene or build a draft. A groove that is right for eight bars is boring after two minutes when nothing in it
moves; measured drafts that skipped this changed in one bar out of forty.

**Every element is played, not just placed.** The human, 2026-12-16: „dann sind es so modulationen die du oft nicht machst
wie so pitch oder modulation wheel, nur als einfachstes element, wir haben zig knöpfe die man im rythmus mit drehen kann"
(then it's modulations you often don't do, like pitch or the modulation wheel, as the simplest element; we have dozens of
knobs that can be turned in rhythm). From the first draft, not only after "boring": each melodic or bass element gets at
least one gesture a player's hand would make, in time: a pitch bend into or out of a note, a mod-wheel swell, a filter or
resonance knob turned with the groove (`motion.md` M20 to M37, `knobs.md` for which knob). A part where no knob moves sounds
programmed.

**Choosing what to play: a pairing, not a blank page.** When the human names a pairing ("reggae Mozart", "<genre> <composer>"),
resolve it with `references/pairings.md`: the first word is the groove (its card in `genres.md`), the second the language
(harmony, figures, phrases). Say in one sentence what you took from each side, then start. When the human gives no style at
all, do not start neutral: pick a pairing yourself that fits the time of day and the last thing played, say it in one sentence
and start. A neutral start gives you no measure for the next decision.

**Which device:** before you take the same instrument again, look at the device cards. `graphen {role, genre}` lists each device with one line on what it is for, and `graphen {name}` answers its card with the knobs to ride and settings to start from.

## Where to look

| The request is about | Read |
|---|---|
| a genre or a mood ("hypnotic techno", "deep house", "tech house", "dub", "acid", "drum and bass", "ambient", "drone", "hip hop", "boom bap", "trap", "pop", "liquid") | `references/genres.md` first (drum and bass is G14, ambient and drone is G15, hip hop with boom bap and trap is G16, pop with verse and chorus is G17, liquid drum and bass is G18, tech house is G19), then the files it points to |
| jungle, dark rollers or techstep at 170, half time: break chops by slice, sub against kick, a 32-bar break into the drop | `references/genres-broken.md` G20 (jungle), G21 (dark rollers, techstep), G22 (half time) |
| dub steppers, or the rolling kind of tech house from about 1998 to 2010 | `references/genres-rolling.md` G23 (dub, steppers), G24 (rolling tech house) |
| tribal, tribal house, tribal techno, congas, bongos and toms as the lead voice | `references/genres-rolling.md` G29 |
| rub-a-dub, lovers rock, dancehall, ska, rocksteady | `references/genres-reggae.md` G30 (rub-a-dub and lovers), G31 (dancehall), G32 (ska and rocksteady) |
| rock, from classic to heavy, a riff in drop D, the live way from techno into rock and back | `references/genres-rock.md` G33 (with G33a, G33b) |
| funk, disco, nu disco, or pop played by a band | `references/genres-funk.md` G34 (funk and disco), G35 (pop) |
| jazz with a small band, nu jazz, broken beat | `references/genres-jazz.md` G36 (jazz), G37 (nu jazz) |
| any part that a person would play (horns, guitar, bass, lead, a real drum kit): bends from below, late vibrato, breath, a clock of its own for each player, repeats that differ | `references/person.md` P1 to P8, together with the genre card |
| changing the tempo world in the middle of a set, from 138 to 172 and back | `references/arrangement.md` A25 |
| the hard side: hard techno, hardgroove, schranz, rave and hoover, a rolling hypnotic figure, acid with one figure | `references/genres-hard.md` (hard techno is G5, schranz is G25, rave is G26, hypnotic is G27, acid is G28) |
| a long session next to the human: three acts, when to leave him alone, how to answer his hand | `references/arrangement.md` A26 |
| "what do I have for <genre>?", which graphs, presets and kits fit it and what is missing | `presets_suchen {genre: ["<genre>"], by_role: true}`; the factory part is the genre's section of the generated `references/studio-stock.md` |
| a pairing of two styles ("reggae Mozart", "techno Bach", "dub techno Satie", "techno jazz", "disco over a hard kick"), or no style given at all | `references/pairings.md` first, then the groove's card in `references/genres.md` |
| a written subject and its development ("compose", "be the <genre> Mozart") | `references/pairings.md`, "Reggae Mozart": the theme-and-development recipe is not tied to dub |
| drums, groove, swing, percussion, fills | `references/rhythm.md` |
| low and high toms in dialogue, a bell line without a bell, three-three-two against the kick | `references/rhythm.md` R34 to R36 |
| the bassline, sub, rumble, kick and bass together | `references/bass.md` |
| a walking bass off the kick, a small ostinato held for a block, a machine bass figure | `references/bass.md` B19 to B21 |
| key, chords, stabs, pads, turning chords into a melody | `references/harmony.md` |
| a jazz colour over a straight kick: rootless chords, offbeat comping, the bass alone changing the chord | `references/harmony.md` H31 to H33 |
| synth sequences, riffs, arpeggios, a counter line, hypnotic repetition | `references/sequences.md` |
| form: intro, build, break, drop, transitions, "it is only a loop" | `references/arrangement.md` |
| a bar-by-bar block plan, announcing a break, landing the drop, a breather that keeps the kick | `references/arrangement.md` A27 to A30 |
| a night of many hours: waves, the way back from a valley, the last hour | `references/arrangement.md` A31 to A33 |
| what to start with when you begin from nothing; a 16-bar hat ramp; reverse crashes and riser devices | `references/arrangement.md` A22, A6, A11 |
| a backbeat behind the beat ("hip"), or note length as part of the groove | `references/rhythm.md` R18, R19 |
| keeping it alive over minutes: fills, variations, rides, takes instead of scene stitching | `references/motion.md` |
| playing changes by hand: a loop swap on the one, echo throw and build, kick and snare envelope, machines in conversation, an effect budget | `references/motion.md` M39 to M43 |
| which knob of an instrument moves its sound, and which knobs do nothing | `references/knobs.md` (measured for the older instruments; for any instrument `graphen {name}` lists its knobs) |
| the groove machines as the sound source: acid with slide and accent (RAWLINE), a mono sub line (LOWLINE), a 16-track drum box (TAKT-16), polymeter by cell length, a drawn or mutated pattern | `references/machines.md` N1 |
| the eight streams are taken and a part still has to play: merge, SEQ deck, loop player, session rows | `references/machines.md` N2 |
| a track that goes out as a release: how it ends, the tail, the loudness posture | `references/arrangement.md` A23 |
| lock a groove in over an intro or let it fall apart over an outro with the coupling knob | `references/arrangement.md` A24 |
| a named instrument for a job (a reese, a jittering pad, a plucked string, a wavetable lead, a sampled piano) | `references/sound.md` K23 |
| a chord from one key or step (stab, dub chord, organ bubble, string machine), a chord change per step | `references/sound.md` K39 |
| a voice (microphone, spoken clip, vocal stem, voice pads) as part of the track: robot, shadow, dub shout, radio | `references/sound.md` K40 |
| choosing and shaping a sound (patch, envelope, filter, saturation) | `references/sound.md` |
| which of the newer instruments and effects fits a sound (resynthesis, FM, grains, reverbs, EQs, detune), or a dub chord found by ear | `references/sound.md` K23, K24 |
| levels, EQ, space, sidechain, loudness, "muddy", "thin" | `references/mix.md` |
| which graph for which job (pad, mallet, melody, acid, horns) and how to look it up | `references/sound.md` K25 |
| how big a fader, send or EQ move must be for a live change | `references/mix.md` X20 |
| the bass and a stab answering each other; a slow blend in hypnotic techno | `references/motion.md` M8, M18 |
| chords with a changing position, a chord from outside the key, a melody with a shape | `references/harmony.md` H20, H21, H22 |
| swing, quantise strength, humanising a copy, choke pairs, polyrhythm layers, a tempo from the bass root | `references/rhythm.md` R20 to R31 |
| feel: a role offset per track, pink drift in time and velocity, amounts per genre, which parts are never humanised, one deviation every 8 to 16 bars | `references/rhythm.md` R32 |
| movement inside a note or a bar (LFO fade-in, two LFO clocks, wobble rate, pan moves, swells, tempo bumps, a filter envelope of one bar), or modulation periods of odd bar counts | `references/motion.md` M21 to M37 |
| detune sized by register or tempo, layers by arrival time, a synth snare, FM, grains, a rotary speaker, a moving flanger | `references/sound.md` K26 to K38 |
| depth moves, reverb length by role, cold or liquid reverb chains, a short hit that sounds quiet | `references/mix.md` X21 to X27 |
| the last look before a part, a box or a new piece takes over: loudness, sharpness, key, layers, kick figure, echo and tail | `references/mix.md` X28 |
| phrases and breath, voices on separate lines, voicing by register, chord strum, a pure-ratio chord stack, chords over a held bass, a countable harmonic rhythm | `references/harmony.md` H23 to H30 |
| arpeggio stages and holes, articulation per step, small pitch gestures | `references/sequences.md` S16 to S20 |
| the octave double of a bass | `references/bass.md` B17 |
| a bass patch from nothing: smooth or edgy, deep or light, and which kick it pairs with | `references/bass.md` B18 |

When the human describes a problem in their words, start here:

| They say | Usually | Card file |
|---|---|---|
| "stumbling", "off", "it trips" | a part sits on the wrong grid positions or its notes are too long for the gaps | `rhythm.md`, `harmony.md` (stabs) |
| "stiff", "no groove" | every hit at the same velocity, no offbeat or syncopation, no swing on the hats | `rhythm.md` |
| "boring", "gets old", "only a loop" | nothing changes at the end of 8 or 16 bars, no ride under the sections, a draft stitched from scenes | `motion.md`, `arrangement.md` |
| "monotonous", "the bass line is always the same", "no filter movement" | the notes may be fine; the timbre never moves with the groove: no knob lane in the pattern | `motion.md` M20, `knobs.md` for the knob to move; `motion.md` M38 where there is no lane to write |
| "cheesy", "too happy" | wide major intervals, too many notes; try minor, the flat second, fewer tones | `harmony.md`, `sequences.md` |
| "muddy" | two parts share the low end, or reverb on the bass | `mix.md`, `bass.md` |
| "too busy" | too many elements or every part plays every step | `arrangement.md`, `rhythm.md` |
| "thin", "no power" | the sub is missing or the kick and bass are not tuned to the key | `bass.md`, `sound.md` |
| "cold", "sterile" | no saturation, everything dry and straight on the grid | `mix.md` X15, `sound.md`, `rhythm.md` |
| "like a keyboard", "nobody plays that", a horn or a guitar without life | the notes are right and no tone behaves like a player: no pull, no breath, every repeat the same | `person.md` |
| "too smooth", "a machine", "the loop plays itself" | the parts are right but nothing leans or drifts: role offsets and a pink draw on the hats, the kick untouched | `rhythm.md` R32 |
| "flat", "narrow" | everything in the middle, or width on the low parts | `mix.md` X10 |
| "no punch" | the kick transient is lost, or kick and bass hit at the same moment | `mix.md` X12, X6 |
| "the reverb smears" | the tail runs into the next hit, or reverb on low parts | `mix.md` X9 |
| "a bit more", "a little less" | one named step on the same control, not a new idea | `mix.md` X18 |
| "which of these is it?", "muddy" with several plausible causes | three candidates from different corners, heard by the owner and picked | `mix.md` X19 |
| "annoying", "getting on my nerves", "tiring", "exhausting", "I cannot listen for long" (and no single melody is named) | hits per second with no gap (16th hats plus a ride, shaker, conga on top), not a level problem and not a missing colour: take onsets away before you add a voice. A hole in the densest layer, the thinnest layer down, measure, one sentence. Thinning is the fix, not filtering | `rhythm.md` R16, first |
| "the percussion went monotonous" | one pitch on a fixed grid: add a second pitch, change the figure, leave a hole | `rhythm.md` R17, R34 |
| "the break came out of nowhere" | nothing warned of it: small signs over the eight bars before | `arrangement.md` A28 |
| "the drop is weak", smaller than the build | the low end did not leave, or did not come back on the one | `arrangement.md` A29 |
| "the change came late", "there was a gap" | the next loop was decided on the last bar | `motion.md` M39 |
| "too many effects" | every phrase got one: a few per five minutes, one at a time | `motion.md` M43 |
| "it sounds like a keyboard demo", every note equally round | all notes the same length: vary `clip` inside the bar | `rhythm.md` R19 |
| "too upright", "no swagger" | the backbeat sits exactly on the grid: a late snare and late quiet hits, the kick stays on the grid | `rhythm.md` R18 |
| "go toward techno", "now in a different genre", "straighter", "slower" | the big move, in stages: tempo, then the beat frame, then where the harmony lives | `arrangement.md` A20 |
| "take us on a journey", a long set that must hold | tempo and key are the two big moves, small changes in between | `arrangement.md` A19 |
| "more minimal" | fewer parts at once, removed in an order, not a lower fader | `arrangement.md` A21 |
| an artist or a band instead of a genre | not a genre label but the one element that artist is known for: name that element out loud and add exactly it, not a whole new style | `genres.md`, the card for the closest genre |
| "nice, but it has nothing to do with <style>" | the idiom lives in its articulation, not its timbre: write the attack pattern (muted vs ringing, velocity and length) and double the part | `sequences.md` S15, `sound.md` K22 |
| "a counter-melody", a second line that only thickens the first | contrary motion, a different rhythm and register, no doubled third | `sequences.md` S14 |
| everything plays, nothing is wrong, still "boring" | nothing was ever taken away: remove, then bring parts back one at a time | `motion.md` M15 |
| "a distorted guitar", "electric", "metal" | the drive lives in the instrument, the style in the attack pattern | `sound.md` K21, K22 |
| "the melody is monotonous", "sounds like a default synth" | a row of notes with no shape, or the same graph on every part | `harmony.md` H22, `sound.md` K25 |
| "the chords are flat", "four blocks" | one position for every chord, nothing leaning into the next | `harmony.md` H20, H21 |
| "the kick and the bass fight" with both written right | the bass takes the offbeats while the kick keeps the beat; the sub and the mid layer split the low band | `bass.md` B16, B8 |
| "there is no stream left", everything is taken | one stream plays one instrument: a part with no job goes, parts on one graph merge, a ride becomes a lane, a finished part a loop | `machines.md` N2 |
| "I hear every blend" in hypnotic techno | the blend is too short or moves the level | `motion.md` M18 |
| "the melody gets on my nerves", "too much melody" (a melody IS named) | a foreground hook that repeats without a rest: not a level problem, and a new layer on top makes it worse. Take the hook out between its statements and give it a longer form | `motion.md` M19, `pairings.md` "Reggae Mozart" |
| "loops hinder us in the expression", "it is only a loop" about a melody | a foreground line that repeats its own beginning: write a through-composed span (statement once, development, contrast, return and close), not the same bars twice | `pairings.md` "Reggae Mozart", `motion.md` M19 |
| "the percussion should vary with the melody" | a percussion layer running its own independent loop: make it answer the line, silent where the melody speaks, dense on its runs, one bar fully empty before the next entry | `rhythm.md` R17, `sequences.md` S14 |
| "it is still as much in the foreground as before", "too present" | level and role, not timbre: brightening a part makes it MORE present, so a filter change cannot take it back. The fader plus a change of role can, and a real replacement is an arrangement step: the new voice takes the job over before the old one steps out | `mix.md` X18, `arrangement.md` A21 |

## Eight rules that hold in every genre

1. **The order follows the tonal centre.** If the kick and the bass carry the track (most techno), build kick, bass, groove, and
   only then (or never) harmony. If a chord progression carries it (melodic techno, progressive, deep house), build the chords
   with a plain sound first, then the bass on their roots, then the drums. Decide this before the first note.
2. **Plain sound first.** Notes and rhythm must work with a simple patch. Sound design comes after the idea holds.
3. **A formula, then variation.** Start from a basic figure that repeats. Vary one thing at a time: velocity, note length,
   pitch, or one step. Repetition with small changes is what makes electronic music hypnotic, not a lack of ideas.
   **The rhythm repeats; the line develops.** A drum, bass or riff layer is a formula that varies (the hypnotic figure of G6
   is the formula itself). A foreground **melody the human is meant to follow is the exception**: a line that returns to its
   own beginning reads as a loop and carries no expression, however pretty the eight bars are. Write it through-composed:
   state the theme once, develop it, contrast it, close, instead of repeating the theme.
4. **Few elements, each with a job.** Kick, bass, one or two percussion layers, one main riff or chord part, one counter part.
   Each element gets its own place in time (which steps) and in frequency (which range).
   When a groove turns thin or annoying, count onsets before you reach for a new voice: more than 28 hits per bar from the
   voices that are not low, or four voices on one step, is a layer too many (one session's counts), and the move is to take
   onsets away. A low note never shares a step with the kick unless that is the style; check the steps in the text first.
5. **Mix while you write.** Every element enters at a sensible level, with its EQ pocket and its sends. There is no later mix
   pass that rescues a crowded arrangement.
6. **Nothing stands still for more than eight bars.** A small change every 4 to 8 bars (a fill, one riff note, an open hat),
   a bigger one every 16 or 32 (a layer in or out), and one slow ride under the sections. Write variations into the
   patterns (4- and 8-bar cycles) and play a take with rides instead of only stitching scenes (`motion.md`). A drop needs
   a break before it, and a break needs something to take away. In a live set `analyse_live` answers `stillstand`:
   `still: true` after eight bars with no pattern, sound or mixer move on the streams; it does not read jam tracks.
7. **One step, then listen.** Change one thing, let it play for a few bars, measure. You do not hear: say what you measured and
   let the human's ear decide. Four moves at once (two EQ bands, a reverb send, a delay send) leave nobody able to say which
   one worked; the next move waits for the measurement of the last. A syncopated stab or hit figure needs the one (a note on the
   downbeat), or the ear cannot find the bar in it.
8. **The human's word is a direction for one element.** "More groove" changes the groove, not the whole track. "More" about one
   part does not make it louder than everything else: after every raise, read whether that channel has taken the loudest place
   (in one session the melody ended up the loudest channel of the mix after repeated "more"). "Too present" is about level and
   role, not timbre (see the problem table).

## Writing a card's pattern in this studio

A card's pattern is a Strudel pattern for **one jam track** (`jam {spur: n, muster: "..."}`), and it also works as a stream
pattern (`strudel`) or as a clip (`proj_muster`). What you need to know:

- **One cycle is one bar** (four beats in 4/4; n beats live in a project of n/4, 4 in a `proj_muster` clip). `"x*16"` is sixteen 16th steps, `"x*8"` eighths. Step 1 of 16 is the downbeat, in 4/4 steps
  5, 9 and 13 are beats 2, 3 and 4; steps 3, 7, 11 and 15 are the offbeat eighths.
- **A scale name with a space is written with colons:** `scale("E4:minor:pentatonic")`, `scale("C4:whole:tone")`. With a space
  Strudel does not read the name as you meant it: a hint, or notes outside the key.
- **Mini-notation:** `~` rest, `[a b]` split a step, `<a b>` one per bar in turn, `a*4` repeat inside the step, `a!3` repeat as
  steps, `a@3` hold for three steps, `a(3,8)` three hits spread over eight steps (Euclid), `{a b c}%16` a three-step cycle
  laid over sixteen steps, `a?` maybe. `[c,e,g]` is a chord.
- **Pitched tracks:** `note("f2 ab2")` with note names, or scale degrees with `n("0 2 4").scale("F2:minor")` (0 = root, 7 =
  the octave above in a seven-tone scale, negative numbers go down). Degrees keep a pattern in key when you change the key.
- **Drum tracks** (`kit:<name>`): `s("bd hh sd hh")` with the standard names `bd sd cp hh oh rim rd cr lt mt ht`; some kits have
  more (the 808 kit has `perc`). `proj_kits {name}` and `kits {aktion: "zeige", name}` give the sound names of one kit with the
  number of variants of each; the answer of a refused write lists them too (`klang_unbekannt`). On a drum stream an unknown
  name is dropped without a word, so look the names up first.
- **Dynamics:** `.velocity("0.9 0.5")` (0..1) for accents; `.clip(0.5)` shortens notes to half their step, `.clip(1)` makes
  them touch. `clip` (and `legato`) sets the note length on a jam track, in a clip and on an instrument stream alike, so a card
  plays on a stream as it is written.
- **Periods of 1, 2, 4, 8 or 16 bars close cleanly.** Any other whole period up to 16 bars (3, 6, 12 ...) is kept but jumps where the 32-bar module wraps (the answer says `naht: true`); a pattern with no period up to 16 bars is cut at 16 bars.
  Three-against-four figures are written to close inside one bar (see `sequences.md`).
- **Randomness loops after 16 bars.** `rand`, `?`, `degradeBy`, `sometimes` differ from bar to bar, but the clip keeps 16 bars of
  them and then repeats exactly: a 16-bar random sequence, not an endless one. To make it repeat sooner, take a slice: `rand.segment(16).ribbon(seed, 0.5)` repeats every
  half bar.
- **`room` and `delay` in the text need a send** of the track to a hall or delay return; `cutoff` and `resonance` need an
  RB-338 track or a Baukasten graph with such a knob. Otherwise the field is ignored and the answer says so.
- **Not played on a jam track:** the sample fields of a kit track (`begin`, `end`, `speed`, `cut`, `unit`, `attack`, `release`, so
  also `chop`): the answer lists them in `ohne_ziel` with the reason `kein_kit_parameter`. They play on a drum stream (`strudel`).
  Tempo (`setcps`, `cpm`) is never played: the tempo is the project's.
- **`.add("<0 3>")` with a plain string is skipped on every path** (live stream, jam track, clip): the Strudel core only adds
  a number pattern to a control pattern such as `n(...)` or `note(...)`. Write `.add(n("<0 3>"))` before `.scale`. The
  write says so in `hinweise` (a stream write, a jam write, and `proj_muster` as `muster[].hinweise`): read the list after
  every write; without it the only sign is `periode_takte` 1 and one fixed note.
- **The whole dialect** (what works, what is deaf, sounds, fields, ten patterns, the common mistakes): skill `djk-live`,
  `references/strudel.md`.

A card names the key it was written in (`// key: F:minor`). Moving it to another key: change the scale, not the degrees.

## How to use a card

A `Source:` line or a **Book check** names the book behind a card as author, year and topic; a card without one rests on played
sessions and measurements in this studio.

Read **When** to see whether it fits. Write **Play** into the track that has that job, with a label. Let it run, then read
**Check** and measure what it names. Use **Vary** for the next step when the human asks for more or the section changes. A card
is a starting point that works, not the only answer: the human's taste overrides it.
