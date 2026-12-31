# Sound: choosing and shaping it

How to pick a sound for a part, shape it with envelope, filter, drive and space, layer two sounds, find a preset in this studio and
stay inside the voice budget. Sound comes after the notes hold (rule 2 in `SKILL.md`). Which pattern fields reach the sound
(`cutoff`, `resonance`, `room`, `delay`) is stated once, in `SKILL.md`, "Writing a card's pattern".

## K1: Notes first, then the sound

**When:** you are about to open a preset search, or the human says "better sound", but the part has not been heard on a plain patch yet.

**Play:** write the part so that it works on the dullest patch there is (a plain saw or sine), then change only the instrument.

```strudel
// key: F:minor
n("0 ~ ~ 0 ~ 0 ~ ~ 0 ~ ~ 0 ~ 3 ~ 2").scale("F1:minor").clip(0.8)
```

**Why it works:** a line that grooves on a plain patch will groove on a good one. A line that only works on one special patch is
hiding a weak idea, and no preset repairs a rhythm that trips.

**Vary:** the order for the next steps: role (K2), envelope (K6), filter (K10), drive (K13), space (K15). One change, then listen.

**Check:** let it run four bars, then `spektrum`: is the fundamental where the note says (F1 is about 44 Hz)? The human listens for
one thing: does the part carry the track without any colour?

**Pitfall:** auditioning twenty presets before the line is settled. Each preset hides a different fault, so nothing can be compared.

## K2: A sound for each role

**When:** you add a track and must decide what kind of sound it gets.

**Play:** pick by job, then search for it (`graphen {text: "..."}`, K19):
- **kick:** a tuned sine with a fast pitch fall, or a kit sample (K14). Hard, hypnotic or dub house kick with its own rumble: graph
  `rumble-kick` (presets from dull to clipped; `Rumble` and `Rumble tone` are the knobs to ride, `Tone` makes it dull or biting).
- **rumble under a kick that already plays:** effect `fx-rumble` on its channel. **schranz wall from a percussion loop:** effect
  `fx-press` on the drum bus, ride `Press`.
- **sub:** sine or triangle, mono, one voice (K3). **mid bass:** saw or saw plus square through a low-pass (K4).
- **pluck for a sequence:** short, filter envelope does the work (K5). **pad:** slow attack, long release (K7).
- **wood, glass, bleep or tuned percussion sequence:** graph `ping` (FM, folder and low-pass gate). Write one note or two and vary
  the velocity: soft hits are darker. Ride `Tone`, `Index` or `Decay` slowly.
- **stab:** zero attack, short decay, velocity opens the filter (K8). **lead:** mono, one voice (K9).
- **hats and percussion:** kit sounds on a kit track, not synth voices.

**Why it works:** every role has its own place in time and in frequency. A sound chosen for a role can be judged with one question
("does it do that job?"), a sound chosen because it is nice cannot.

**Vary:** a second sound for the same role is a layer (K17), not a replacement.

**Check:** `jam {}` shows the instrument of each track. `pegel` per track: the kick leads, the bass sits just under it, the rest is
back. The human listens for two parts fighting for one job.

**Pitfall:** a chord patch on a melody track: such patches play a whole chord per key and clash with the bass.

## K3: Sub, a sine low and mono

**When:** the track feels thin, or the bass is a mid-range sound with nothing underneath.

**Play:** one slow, held line on a sub graph (sine or triangle, no chorus, no reverb, one voice).

```strudel
// key: F:minor
n("0 ~ ~ ~ 0 ~ ~ ~ 3 ~ ~ ~ 2 ~ ~ ~").scale("F1:minor").clip(1)
```

**Why it works:** a pure low tone carries weight with almost no harmonics to fight the rest. Keep the fundamental where small
systems still show it: start around 40 to 60 Hz. An octave lower can sit so deep that it is nearly inaudible.

**Vary:** a little upper octave or soft drive on the sub graph (its knobs are named) gives phones and laptops something to hear.
Shorter notes for a tight feel, `clip(1)` for a long one.

**Check:** `spektrum`: one clear peak at the note's frequency, little above 150 Hz. `mischung`: `korrelation` close to 1 means the low end is
mono. The human listens for the weight, not the loudness.

**Pitfall:** a sub layer under a main bass that shares its fundamental can cancel it. Give the main bass a steep high-pass, or let
the sub play alone below a split.

## K4: Mid bass, saw through a filter

**When:** the sub is there but the bass has no character, or you need a bass that speaks on small speakers.

**Play:** a rolling sixteenth line with a rest on the first step of each beat, on an RB-338 or a bass graph with a Cutoff knob.

```strudel
// key: F:minor
n("~ 0 0 0 ~ 0 0 3 ~ 0 0 0 ~ 0 2 0").scale("F1:minor").clip(0.6).cutoff(500).resonance(10)
```

**Why it works:** a saw holds every harmonic and the low-pass decides how many get through. The rest on each beat start leaves room
for the kick, and `clip(0.6)` keeps the notes apart so the line rolls instead of smearing.

**Vary:** more cutoff for energy, less for a darker floor. A square wave sounds hollower. More resonance adds a nasal edge.
Next section: ride the cutoff (K10).

**Check:** `spektrum`: energy between about 100 and 800 Hz, the sub (if any) below it. `pegel`: the kick still leads.
The human listens for notes that start together with the kick and blur it.

**Pitfall:** the mid bass sustaining through the kick. Keep the notes short or let the sub alone take the beat.

## K5: Plucks for sequences

**When:** a repeating riff or arpeggio sounds mushy, or it needs to move without getting louder.

**Play:** a sixteenth sequence on a short-decay graph, accents by velocity.

```strudel
// key: A:minor
n("0 2 4 7 4 2 0 -3 0 2 4 7 9 7 4 2").scale("A3:minor").clip(0.35).velocity("1 0.6 0.7 0.6 0.9 0.6 0.7 0.6 1 0.6 0.7 0.6 0.9 0.6 0.7 0.6")
```

**Why it works:** each note is a short burst: the filter opens with the attack and closes quickly, so the note ends before the next
begins. The ear follows the pattern of accents and the pitch, not the sound.

**Vary:** shorter decay for a tighter riff, a bit longer for a flowing one. More filter envelope amount for more snap. Fewer accents
for a calmer bar.

**Check:** `pegel` per track: the median sits well below the maximum (notes are short). The human listens for each note ending
cleanly before the next one.

**Pitfall:** a pad patch on a sequence. Its slow attack swallows every other note.

## K6: Envelope shapes by role

**When:** a part feels too long, too soft or too percussive, and you do not know which knob to touch.

**Play:** set attack and decay by role (start around these):
- **kick and plucks:** attack zero, decay short to medium, no sustain, no release.
- **bass:** attack fast, decay medium, short release, so notes do not run into each other.
- **stabs:** attack zero, decay very short, `clip(0.25)` or less.
- **pads:** attack slow (a quarter bar or more), release long, sustain high.
- **leads:** quick attack, medium release, a little glide.
The note length in the pattern (`clip`) is the second envelope: it ends the note whatever the patch does.

**Why it works:** attack sets how hard a note hits, decay how long it speaks, release how much it overlaps the next. The three
together tell the ear what kind of instrument it is.

**Vary:** lengthen the decay a step for more weight, shorten it for more drive. Lengthen the attack to turn a hit into a swell.

**Check:** `oszilloskop` on the channel shows onsets and their strength; every note should end before the next onset.
The human listens for notes that run together.

**Pitfall:** correcting a muddy part with EQ when the real fault is a release that is too long.

## K7: Pads, slow in and slow out

**When:** the track needs a bed of harmony, a break needs something to hold, or the chords feel stiff.

**Play:** long chords on a pad graph, written without the root so the bass keeps that job.

```strudel
// key: F:minor
note("<[ab3,c4,eb4] [f3,ab3,c4] [g3,bb3,db4] [eb3,g3,bb3]>").clip(1)
```

**Why it works:** a slow attack and a long release let the chords melt into each other, and a low cutoff keeps them dark and out
of the way. A pad is polyphonic, so it counts as four voices (K18).

**Vary:** raise the attack knob for a build, open the cutoff over 16 bars (K10) for a rise. Lower the cutoff in a break for a
heavier feel.

**Check:** `spektrum`: little below 150 Hz, a steady shape without spikes. The human listens for whether the pad and the bass both
sound clean when they play together.

**Pitfall:** a pad with a hard attack and long notes sounds like a buzz. Pad plus sub on the same note turns to mud.

## K8: Stabs with a bite

**When:** a chord hit on the offbeat should punch but not fill the space.

**Play:** two chord hits in a bar on a stab graph, short.

```strudel
// key: C:minor
note("~ ~ ~ [c3,eb3,g3] ~ ~ ~ ~ ~ ~ [bb2,d3,f3] ~ ~ ~ ~ ~").clip(0.25)
```

**Why it works:** attack zero, decay short, and the filter opens a little with each hit: the chord arrives, speaks and is gone.
Velocity can set how bright it is, so a stronger hit sounds harder, not only louder.

**Vary:** shorter decay for a drier feel, more filter envelope for more snap. Add a send for a short tail (K15). A different
velocity per hit for movement.

**Check:** `spektrum`: little below 200 Hz. `pegel` per track: median far below the maximum. The human listens for the gap after the
hit: it is part of the sound.

**Pitfall:** a stab longer than a sixteenth or two turns into a pad and trips the groove.

## K9: Lead, one voice with one job

**When:** a melody needs to be heard above the rest, or a new lead comes in while another one plays.

**Play:** a sparse phrase on a mono lead graph (saw or square, moderate cutoff, a little glide).

```strudel
// key: A:minor
note("~ ~ e4@3 ~ ~ ~ c4@2 ~ ~ ~ d4@2 ~").clip(0.9)
```

**Why it works:** one voice means the notes cannot pile up. A few notes with gaps leave room for the bass and let the ear
remember the shape. The lead stays above the bass range.

**Vary:** open the cutoff slowly over 8 bars. Add a second note per phrase for energy. Move it an octave. Bring a new lead in under a
filter dip, and take the old one back first.

**Check:** `pegel`: the lead sits below the drums and above the pad. The human listens for two leads at once ("messy").

**Pitfall:** a fast arpeggio of the chord tones over the bass fights it. Go back to the sparse line at once.

## K10: The filter is the main expressive knob

**When:** a part is fine but static, or a section needs to rise or breathe without changing notes.

**Play:** the same part with the cutoff riding over eight bars.

```strudel
// key: F:minor
n("~ 0 0 0 ~ 0 0 3 ~ 0 0 0 ~ 0 2 0").scale("F1:minor").clip(0.6).cutoff(sine.range(300,1600).slow(8)).resonance(14)
```

**Why it works:** the cutoff changes how bright the part is, which the ear reads as energy and distance. A slow opening reads as a
build, a slow closing as a breath. On an RB-338 the field is in Hz (about 40 to 5000), on a graph it follows the range of its
Cutoff knob. The resonance field runs 0 to 40, which the studio maps onto the knob's 0 to 1.

**Vary:** `slow(4)` for a quicker lift, `slow(16)` for a long one. A step per bar (`<300 500 800 1200>`) for a staircase. By hand
on a graph: `geraet_param_setzen` on the knob, one step per call, at most about two writes a second.

**Check:** `spektrum` in bar 1 and bar 8: energy above 1 kHz rises. The human listens for steps or clicks in the ride.

**Pitfall:** swapping the pattern while the filter is open. Close it over two bars, swap at the bottom, open it again.
`.cutoff()` and `.resonance()` reach the filter in a jam track or clip (an RB-338, or a graph with a knob named Cutoff /
Resonance) and in a live stream whose instrument has a filter target: a graph with a Cutoff / Resonance knob, or Surge on
stream 2 or 3. There the step filter works in the text itself: `note("c2*16").cutoff("300 1200 500 900")` moves the filter at
every event, `.cutoff(sine.range(250,1300).slow(0.75))` is a curve against the bar. The pattern holds the knob while its notes carry the field: the first note without `.cutoff()` (a new pattern without it, for
example), the human moving the knob, or another graph on the stream gives the knob back to the human's value. On Surge this works on MIDI
channel 1 only, and a running `klang fahre` on the Surge cutoff wins over the pattern until it ends. On a kit stream, the grand piano, a
graph without those knobs and a Surge stream on another channel they stay deaf
(`studio` lists them under taub): write the ride as a SEQ lane (`kurve k1 sinus .2 .8 je 8bar`) or move the knob with `regler` /
`klang fahre`. A ride is the long arc; the part also needs a lane that repeats with the groove (`motion.md` M20).

## K11: The acid line on the RB-338

**When:** "acid", or a track needs a bass-and-melody line that speaks with a squelching filter.

**Play:** a sixteenth line on the RB-338: accents by velocity 1, slides where a note runs into the next, cutoff and resonance set.

```strudel
// key: A:minor
n("0 0 7 0 0 5 0 0 3 0 0 7 0 5 3 0").scale("A1:minor").velocity("1 0.65 0.65 0.7 1 0.65 0.7 0.65 0.7 1 0.65 0.7 0.65 1 0.7 0.65").clip("0.5 0.5 1.2 0.5 0.5 0.5 0.5 1.2 0.5 0.5 0.5 1.2 0.5 0.5 1.2 0.5").cutoff(450).resonance(26)
```

**Why it works:** the RB-338 treats a full-velocity note as an accent: not only louder, but the filter opens further and shorter,
and in a row of accents it climbs. Strudel's default velocity is not enough to count. Overlapping notes (`clip` above 1) slide
into each other. A resonance around two thirds up gives the voice.

**Vary:** more accents for more drive, fewer for calm. One octave jump per bar. Ride the cutoff over eight bars (K10). Quick
words: `geraet_richtung` with `bright`, `dark`, `aggressive`, `soft`.

**Check:** accent steps should come out a few dB above the rest in `pegel` or `oszilloskop`. The human listens for squelch that talks, not screams.

**Pitfall:** a line that slides and leaps all the time loses its hook. Keep it plain and repetitive, and let one or two special moves per phrase stand out.

## K12: Acid chain: drive before delay, with caps

**When:** the acid line needs more edge or space, and it starts to hurt or smear.

**Play:** drive first, then echo, then a little room; the line plays as in K11, with a send.

```strudel
// key: A:minor
n("0 0 7 0 0 5 0 0 3 0 0 7 0 5 3 0").scale("A1:minor").velocity("1 0.65 0.65 0.7 1 0.65 0.7 0.65 0.7 1 0.65 0.7 0.65 1 0.7 0.65").clip(0.5).cutoff(700).resonance(26).delay(0.3)
```

Studio steps: a saturation stage on the track (`insert_setzen` with `art: "saett"`), a delay return (`return_neu` with the graph
`fx-delay-sync`, a tempo-locked dotted eighth), a send to it, then `room` only if a hall return has a high-pass or low-cut.

**Why it works:** drive adds harmonics before the echoes copy them, so the echoes carry the edge. A dotted eighth makes the notes
chase each other. Reverb on the low end would blur it.

**Vary:** more drive for dirt, less feedback on the delay for a cleaner line. A closed filter with the delay open for a break.

**Check:** keep resonance at 0.8 or lower on the knob (about 32 in the pattern field), and take highs down with an EQ rather
than turning everything up. `pegel` after each change; the master peak stays under the limiter ceiling (default -1 dBTP). The human listens for "ouch".

**Pitfall:** delay before drive: the echoes get distorted twice and the line turns to noise.

## K13: Saturation in stages, each kept in level

**When:** a kick, bass or acid line needs weight and colour but gets louder and harsher instead.

**Play:** studio steps on the track's strip, in this order:
1. Band-limit first: an `eq` stage with a high-pass (and a low-pass for acid), because drive only makes harmonics of what is there.
2. A first `saett` stage with little `drive`; set its `out` so the level after it equals the level before.
3. A `lim` stage that only catches peaks.
4. A second `saett` stage, little drive again, `out` matched again.
5. A final `lim`.

**Why it works:** two gentle stages build colour layer by layer, and each one keeps its level so the ear judges tone, not
loudness. One hard stage chops the peaks and flattens the sound.

**Vary:** `kurve` 0 (tanh) for warm and round, 1 (soft clip) between the two, 2 (hard clip with `knie`) for biting and aggressive.
More drive on the second stage than the first. All three curves are symmetric, so they add odd harmonics only; the studio has no
asymmetric (tube or tape style) curve that adds even harmonics. "Warm" here means curve 0 with little drive, not another
harmonic series: say so when the human asks for tube warmth.

**Check:** `pegel` before and after each stage: within about 1 dB. `lage` `ins_gr` for a `saett` stage tells how far it goes over
its ceiling. The human listens with the stage on and off at equal level.

**Pitfall:** louder always sounds better for a moment. Match the levels first, then decide.

## K14: A kick as a tuned sine

**When:** the kick and the bass fight, or the low end sounds boomy in one key and thin in another.

**Play:** the kick part is the usual four on the floor; the sound is what you set.

```strudel
// kit
s("bd*4").velocity("1 0.9 0.95 0.9")
```

Studio steps: choose a kick with a sine body, a fast pitch fall and a short click. The `kick-synth` graph (`graphen {text: "kick"}`
lists it) has Tune, Decay, Pitch amount, Pitch decay, Click, Drive, Level and Polarity. Its Tune covers 20 to 130 Hz on a log
scale (read from the graph and its device document), so every scale tone of the sub range from G0 (24.5 Hz) to C2 (65.4 Hz) is
reachable; the default is G1 (49 Hz). A knob takes 0..1: the position for a tone is `ln(Hz / 20) / ln(6.5)`, for G1 0.4787. The
note only triggers: every note number renders the same pitch, so the tuning is the knob, not the pattern. Tune the end note to a
scale tone of the key and let the bass play another note or another time. A kit has its own way: `kits {aktion: "stimmen", name,
tonart}` writes a tuned copy of the kit in which every tonal sound (kick, toms, sub) is shifted by at most three semitones onto the
tonic or the fifth (hats, snare and clap stay); `kits {aktion: "klang_einstellen", name, pad, halbton}` shifts one pad. Measure the
result with `spektrum` as below.

**Why it works:** only one thing should own the deepest range. A kick tuned to a note of the key blends with the bass instead of
beating against it, and a sine tail carries the weight.

**Vary:** a longer decay for more weight, a shorter one for tight. More click for small speakers. Drive for colour (K13).

**Check:** `spektrum` a few hundred ms after a hit: the peak sits at the chosen note. The tail must end before the next kick
(444 ms at 135 BPM). The human listens for boxiness: a bump around 300 to 450 Hz.

**Check, phase:** kick and bass add or cancel by the sign of their first excursion. The `kick-synth` starts positive at Normal (its device
document, measured on its own render); a kit sample or a bounced kick can start negative. A rule from one earlier production
session, not measured here: read the first samples above 1e-3 of an export of the kick alone, and if the first excursion is
negative, flip the polarity. Two ways: the Polarity knob of `kick-synth` (knob 8, Inverted), or an insert stage on the kick's
strip, `insert_setzen {strang_id, pos, art: "bk", graph: "fx-polaritaet", werte: {k1: 0}}` (`graphen {art: "effekt"}` lists it). Its
one knob is a selector with four stops stored as 0 both sides, 1/3 left, 2/3 off, 1 right (device document); 0.5 means off, so
a stage at its default does nothing. No studio meter shows the sign of a sample (`oszilloskop` reports a 1 ms envelope, not samples), so this check
reads the exported file itself.

**Pitfall:** a long tail that overlaps the next kick, or a kick tuned right next to the bass fundamental.

**A bass line made of that drum:** `glide-sub` follows the note (C1 to C3 is its range). Glide starts at 0: every note drops in pitch
and clicks. With Glide up, a note that starts while another is held, or exactly where it ends, slides there and does neither, so
overlap the steps where the line should slide and leave a gap where it should hit again. Its presets start at the same loudness as other instruments, which is loud for a bass beside drums:
set the channel by ear and check `spektrum`. Measured on renders, not heard yet.

Source: Snoman 2025, techno kick: a kick synth starts from a sine of about 40 to 50 Hz with a positive pitch envelope, a fast
amplitude attack and a slower decay that makes the body. The same book tunes a TR-808 kick to the key by ear against a held synth
tone, then lengthens the decay (the weight rises) and compresses with a slow attack so the tail comes up, and so uses it as the bass.

## K15: The dub chord: echo and room on sends

**When:** "dub", or a chord needs to float and move without more notes.

**Play:** a thin chord stab twice in the bar with a send to a delay return and a little room.

```strudel
// key: Eb:minor
note("~ ~ ~ [eb3,gb3,bb3] ~ ~ ~ ~ ~ ~ [eb3,gb3,bb3] ~ ~ ~ ~ ~").clip(0.2).delay(0.5).room(0.25)
```

**Why it works:** the groove comes from the echoes, not from swing: the stab is short and the delay does the rest. The chord is
thin (high-passed, mids scooped a little) so it floats over the sub. Echo first, room after it, so the echoes get space.

**Vary:** a delay time not locked to the grid drifts and sounds looser than a dotted eighth. More feedback in the return for longer
tails (not near the maximum). Ride the return's filter. Lower the stab level and raise the send for a ghost chord.

**Check:** the answer of `jam` lists `ohne_ziel` empty (the sends exist), otherwise give the track a send and write again. `spektrum`:
energy between 300 Hz and 2 kHz. `pegel`: median far below maximum (tails). The human listens for the echoes going muddy.

**Pitfall:** reverb and delay on a bass or sub, or a delay with no filter: the lows pile up.

**More:** to build this sound on a Baukasten chord track by listening to variants, read K24. The played echo of a dub: a send return
with `fx-tape-dub` (three heads, spring) or `fx-shift-echo` (repeats that climb), and throws of single hits into it
(`djk-live`, "Dub throws").

**The siren:** graph `dub-siren` on a stream, one note per shot (`note("c4")` held a bar, or 16th taps). Presets by moment: `Two Tone` and
`Rising Wail` on turnarounds, `Spin Up` held into a drop and released on the one, `Laser Zap` or `Sound Horn` between snares, `Noise Crash`
on the first beat of a new part. Ride Pitch, Rate and Feedback (knobs 1, 2, 6).

## K16: Detune and width only above the bass

**When:** a lead, pad or stab sounds small, but widening it makes the low end wobble.

**Play:** a detuned, wide lead or stab voice above the bass range.

```strudel
// key: C:minor
note("c4 ~ eb4 ~ g4 ~ eb4 ~ c4 ~ bb3 ~ g3 ~ ~ ~").clip(0.5)
```

Studio steps: on a poly graph raise `Detune`, `Unison voices` and `Width`. On the track put an imager stage (`insert_setzen` with
`art: "bild"`) with `mono_unter` start around 120 Hz and `breite_hoch` above 1.

**Why it works:** slightly offset copies of a saw make a thick wide sound, but below about 150 Hz the beating and the phase
swings become audible as wobble and vanish on mono systems. Width belongs to the high band.

**Vary:** more detune for a bigger lead. Less for a stab that must stay tight.

**Check:** `mischung`: `korrelation` should stay near 1 in the low bands. `spektrum` shows the low bands stay quiet. The human listens
on a mono source.

**Pitfall:** a detuned bass: it drifts out of tune with the kick.

## K17: Layering two sounds with different jobs

**When:** one sound is nearly right but lacks attack, weight or air.

**Play:** a second sound that adds only what the first lacks. Here a plucked top layer over the pad of K7.

```strudel
// key: F:minor
note("~ ab4 ~ c5 ~ eb5 ~ c5 ~ ab4 ~ c5 ~ eb5 ~ c5").clip(0.3)
```

Studio steps: two tracks, one job each (body and attack; sustain and sparkle), or one track with a rack of up to four members with
note or velocity zones, set in `spur_aendern`. Start with the second layer 6 to 12 dB under the first, in a different octave.

**Why it works:** a layer is not a double. Each sound has a job and a range; if you cannot name the job, remove it.

**Vary:** filter the second layer differently. Let it play only on accents (velocity zone).

**Check:** mute the second layer: the first still stands, only duller. `spektrum`: the two layers fill different bands. The human
listens for phase cancellation on the low notes.

**Pitfall:** two pads in the same octave: mud. And a layer that adds voices you cannot afford (K18).

## K18: The voice budget

**When:** the studio crackles or drops out after you add a sound, or you plan a busy arrangement.

**Play:** count before adding. A monophonic Baukasten graph is one voice. A polyphonic graph (a chord pad, a poly synth) counts
as four. Stay around five voices in total (a starting value measured when the catalogue was smaller; unchecked for the newer
instruments, so watch `oszilloskop` for clicks after each one comes in). Each rack member counts as its own graph.
When something must go: take one voice away before adding another, then replace a poly pad with a mono sound, or play fewer layers.
In a project, bounce a finished part to audio (`proj_bounce`) and free its voices.

**Why it works:** each graph costs time in the audio callback. Five mono voices use about half of the available time, a
polyphonic one four times a mono voice, and eight voices ran with no room left.

**Vary:** a part that can be a kit or a sample (a hat, a percussion loop) costs less than a synth voice.

**The eight-voice flagships.** `synth-hydra` (FM), `synth-sylphe` (grains) and `synth-phoenix` (resynthesis) are built with eight
voices. Treat each as at least one polyphonic graph: hold one of them at a time next to the other parts and watch `oszilloskop`
for click suspects after it comes in. Their device docs measure the cost per block: Hydra 17.2 % of the block period with 16
voices playing, Sylphe 6.4 % with its grain budget on (11.8 % with it off).

**Check:** `oszilloskop` reports click suspects; a crackle after a change means you went over. `jam {}` lists the tracks and their
instruments. The human listens for ticks at note starts.

**Pitfall:** adding "one more layer" at the moment the track is already full.

## K19: Find and audition a preset in this studio

**When:** "give me a warmer pad", "something like a dark dub bass", or a sound needs a starting point.

**Play:** the path through the tools, one step at a time.
1. Instruments: `graphen {text: "pad"}`; `graphen {name}` lists the knobs of one, `graph_plaetze` every place that can hold a graph with
   the knobs of what is loaded there. One-shots and loops: `klaenge`. Presets: `presets_suchen` covers every instrument and
   effect of the register (Baukasten graphs, the RB-338, the built-in EQ, reverb, saturation and compressor stages), so use it for an effect too: `familie`,
   `geraet`, `charakter`, `genre`, `energie`, `text`. A word outside the vocabulary returns the allowed ones. `graphen` tells
   you what an instrument is (`text`); for an effect it gives the name and the knobs only.
2. `presets_lesen {id}` shows what it sets.
3. `preset_vorhoeren {id}` plays a short preview on the human's headphones. No audio returns to you, so ask them and report only
   what you measured. More than two candidates: put the ids from `presets_suchen` on the listening bench instead
   (`hoerbank {ids}`, speakers or headphones, the human keys through them and judges each; read `hoerbank_urteile` after).
4. `presets_anwenden {id, ziel}` puts it on a track (one undo step; with `graph_laden` it loads its own instrument). A new effect
   starts at the values of its panel; apply one of its factory presets (each of the newer effects has three) to move from the designed
   start to a character. The details of loading are in `djk-production` and `djk-live`.
5. Fine-tune with words on an RB-338 (`geraet_richtung`: `bright`, `dark`, `aggressive`, `soft`, `tight`, `deep`), or on a Baukasten
   track with `klang_runde`, which offers three variants next to the current one and lets you hear each (live on a stream, and in a
   project on the chosen Cypher Modular track).
6. If it is good, keep it with `presets_speichern`.

**Why it works:** searching by character narrows the field to a few presets, listening decides, and the word steps give small safe
moves instead of random knob turning.

**Vary:** search again with another `charakter`; use `klaenge` for a loop that plays now.

**Check:** after applying, `pegel` and `spektrum`: the new sound is not louder than the old one. Loading a patch can reset its
volume, so do it on a stopped track or at a bar line.

**Pitfall:** loading a sound into a channel that is open and playing: the volume jumps. Set it low first, then bring it up.

## K20: The patch makes the sequence

**When:** a sequence feels wrong and the first reflex is to change its notes.

**Play:** one pattern, three patches.

```strudel
// key: F:minor
n("0 ~ 0 ~ 3 ~ 2 ~ 0 ~ 0 ~ 5 ~ 3 ~").scale("F2:minor").clip(0.9)
```

- Short decay, closed filter with a snappy envelope: a nervous pluck riff.
- Long attack, long release, soft filter: a slow pulsing drone.
- Open filter, high resonance, accents (K11): acid.

**Why it works:** the notes only say when and how high; the envelope says how long and how hard, and the filter says how bright. The
same sixteen steps change character with a different decay, attack or note length.

**Vary:** change `clip` first (cheap), then the decay or attack knob, then the cutoff.

**Check:** render the three versions for four bars each and compare: `pegel` median against maximum, `spektrum` for brightness.
The human picks by ear.

**Pitfall:** rewriting the notes to fix a sound problem.

## K21: The drive lives inside the instrument

**When:** the human wants a distorted or "electric" sound: a guitar, a lead through an amp, anything heavy.

**Play:** read the instrument's own knobs before you promise a chain. A channel holds exactly one graph, an instrument or an
effect, never one behind the other. Effects sit on the place strips (`deck/1|2`, `pad/1|2`, `place/5` to `place/8`, `loops/1`), on the send returns `fx/3` and
`fx/4`, on the master sum, and as an insert on `erz/1..3`. A live strudel stream has one send (`send/2`, the hall).

| Want | Graph | Knobs that matter |
|---|---|---|
| a distorted lead, the closest thing to an amp | `roehre-lead` | Drive 0 to 30 dB, Cutoff |
| a folded, gnarly electric tone | `synth-kraken` | West Fold 0 to 36 dB, filter Drive |
| a glassy digital bell or lead | `fm-glocke`, `fm-lead`, `synth-hydra` | brightness, feedback, chorus |
| a plucked string | `saite-gitarre` | Decay, Damping, Brightness, Pick position, no drive |

`saite-gitarre` is a clean physical string model and cannot be made to distort. When the human asks for a heavy guitar, say
plainly what is and is not possible, then take `roehre-lead` and push Drive, with Cutoff around 3.5 kHz for bite.

Studio steps: load the graph with the channel fader closed (`regler erz/<n>/fader` to -60 over a bar), set the knobs
(`regler erz/<n>/bk/<nr>`, 0 to 1), then open the fader as a ramp over four bars. Load first, knobs second: before the graph
is on the channel there is nothing for a knob to steer. `graphen` lists the knobs of every instrument.

**Why it works:** distortion is a property of the voice here, not of a pedal after it. Once that is clear, "electric" becomes
a question of which graph to load, and it is answered in one step instead of three.

**Vary:** real metal is not a louder lead, it is power chords (K22). Drop the register before you drop the drive: a line at g4
to eb5 through a lot of tube is shrill, the same line at g3 to eb4 is fat.

**Check:** `pegel` on the channel: a driven voice reads high even before the fader. Keep the master under the limiter ceiling (default -1 dBTP) and put the
channel 6 to 10 dB under the kick. The human listens for whether it hurts.

**Pitfall:** searching the effect list for a guitar amp. Look for a drive knob on an instrument first; the search for an amp
costs a round trip.

## K22: Metal is an attack pattern, not a sound

**When:** the human asks for metal, or a distorted line comes back as "that has nothing to do with metal".

**Play:** never write the riff as an even note sequence. Two things carry it, and neither of them is the distortion: the
choked low notes against the ringing accents, and power chords.

```strudel
// key: E:minor
// bars: 2
// power chords (root and fifth, no third); the low notes choked, the accents ringing
note(cat(
  "[e2,b2] ~ [e2,b2] [e2,b2] [e2,b2] ~ [e2,b2] [e2,b2] [e2,b2] ~ [e2,b2] [e2,b2] [g2,d3] ~ [g2,d3] [g2,d3]",
  "[a2,e3] ~ [a2,e3] [a2,e3] [a2,e3] ~ [a2,e3] [a2,e3] [b2,f#3] ~ [b2,f#3] [b2,f#3] [b2,f#3] ~ [b2,f#3] [b2,f#3]"
)).velocity("[0.95 0 0.42 0.42 0.95 0 0.42 0.42 0.95 0 0.42 0.42 1 0 0.6 0.6]").clip("[0.85 0 0.13 0.13 0.85 0 0.13 0.13 0.85 0 0.13 0.13 0.9 0 0.55 0.55]")
```

**Why it works:**

1. **Palm mutes.** The chugs are 0.13 of a step long and quiet; the accents ring at 0.85 and loud. That contrast is the sound
   of a metal guitar: the chug is the string stopped by the hand, and it is most of what you hear.
2. **Two guitars.** A second player on the same figure a third above (here `[g2,d3]` against `[e2,b2]`) is the twin-guitar
   sound of classic heavy metal. It comes from two people playing the same thing, not from the amplifier.
3. **Power chords, no third.** Root plus fifth only. A third decides major or minor and softens the interval; without it the
   chord stays hollow and pushes.

**Vary:** the gallop (an eighth then two sixteenths) is the classic rhythm (S15); a straight 16th chug is thrash; half-time
with long ring is doom. In E minor the bass moves with the riff an octave down, so the two lock instead of adding up.

**Check:** the `chroma` in the master answer of `mischung {takte}` (without `strom`; the stream answer has no `chroma`) should
show the root and the fifth and almost nothing of the third while the riff plays alone or clearly on top (it is a guess from the
spectrum of everything that sounds, so read it as a trend). A strong third means you are writing rock.

**Pitfall:** fixing this with more drive. A uniform riff at full drive is not metal, it is a loud synth. And measure after the
second guitar: two players on one part is a layer, and a layer is what puts the master onto the limiter.

## K23: The newer instruments and effects, one line each

**When:** the sound asked for has no obvious graph, or a plain delay, reverb or EQ is not the colour wanted.

**Play:** pick by the musical line, then look the device and its presets up before you load anything:
`graphen {text: ...}` for instruments, `presets_suchen` for presets and effects (K19). Names, knobs and factory presets come
from those tools, not from this list.

| Device | Reach for it when |
|---|---|
| `synth-phoenix` | a recorded sound should be played on the keys, frozen at one moment, run backwards or morphed into a second sound |
| `synth-hydra` | electric pianos, bells, FM basses, metallic hits, plucks, brass stabs, organs: six-operator FM |
| `synth-sylphe` | pads that scan a recording, clouds and shimmers, frozen vowel choirs, noise textures, rhythmic stutters |
| `synth-greif`, `synth-greif2` | a wavetable lead or bass: three tables, phase modulation, warp and chaos; `synth-greif2` has tables built so that Position alone sweeps from plain to buzz, formant growl and hard sync |
| `synth-kraken` | a semi-modular voice (oscillators and filters, a folder and a gate, cross modulation) for a lead or bass that should change character with one knob |
| `synth-neuro`, `bass-reese` | a reese or neuro bass: detuned saws, FM, fold, formant and filter moves; `synth-neuro` is the full machine, `bass-reese` the plain dark one |
| `synth-mono`, `synth-poly` | `synth-mono` a full mono voice for a bass or lead (two oscillators, sub, five filter types); `synth-poly` a unison poly voice for stabs, supersaws and pads |
| `pad-jitter` | a chorus pad whose pitch and level drift slowly per voice: a chord that stays alive without a lane |
| `vcsl-grand-piano`, `-upright-piano`, `-harpsichord`, `-pipe-organ`, `-vibraphone` | an acoustic keyboard sound from CC0 recordings, no patch to design; the upright is close and woody, the harpsichord short and bright |
| `drum-synth` | eight drum recipes as pads (kick, snare, clap, hats, tom, rim, cymbal) with knobs per pad: a whole synthetic kit from one graph on one stream |
| `lowline-stimme`, `rawline-stimme` | the mono bass voice and the acid voice behind the groove machines LOWLINE and RAWLINE; slide and accent come from the machine's lanes (`machines.md` N1) |
| `synth-golem` | physical models: guitar and harp strings (nylon, steel, palm mute), mallet bars, tuned bells, glass, membranes and plates, struck, bowed or blown, with a coupled body |
| `takt-stimme` | one sample as a voice with a filter machine, bit reduction, overdrive and three synced LFOs (the voice of the groove box) |
| `bass-wobble-mod` | a wobble bass: a velocity-scaled LFO and envelope on the cutoff |
| `dub-siren` | the sound system siren, zap, horn and noise crash, one note per shot, with its own tape echo and spring |
| `ping` | struck wood, glass, bleeps and tuned percussion without samples; one-note figures that live from velocity and a slow knob ride |
| `engine-room` | a dark machine hall on one held low key, in time with the studio: hum, relays, steam, far metal; for intros, breaks and between two tracks, low end only with Sub |
| `fx-tape-dub` | a three head tape echo with spring to ride by hand: Feedback to the edge, Send closes and throws |
| `fx-shift-echo` | repeats that climb or sink in hertz, barber pole combs, metallic and ring tails, with ducking |
| `fx-fdn` | a reverb of eight delay lines that stays stable at every setting; Decay sets the length, Mod breaks up metallic ringing |
| `fx-federtank` | a spring reverb whose echoes fall like a chirp, the "boing" of a real spring |
| `fx-shimmer` | a reverb whose tail climbs: every round trip stacks one more shifted copy (default plus 12 semitones) |
| `fx-rueckwaerts` | a reverse delay with feedback: the last segment plays backwards, and reversed twice it plays forward again as crystal-like clouds |
| `fx-multitap` | a tapped delay of up to 64 taps alternating left and right, bunched or spread, swelling or fading |
| `fx-harmonizer` | a pitch-shifted repeat that climbs or falls by the interval each time |
| `fx-micropitch` | stereo widening by detune: left shifted down, right up by the same cents, with a slow wobble |
| `fx-breite` | the stereo image: Width 0 folds to mono, 1 leaves it, 2 doubles the side; then Pan |
| `fx-kennlinie` | a dynamics curve with a signed slope: compress, flatten, expand, or reverse (louder in, quieter out); no mix knob |
| `fx-eq4` | a flat-starting four-band utility EQ: low shelf, two bells, high shelf |
| `fx-eq-pult` | the console colour of a passive tube program EQ: low boost and cut, a high bell, a high cut |
| `fx-rotor` | a rotary speaker with its own rotor and horn speeds, brake and slow-down (K33) |
| `fx-resonator` | a tuned resonator: Tune, Material, Brightness and Inharmonicity make the input ring like struck metal or wood |
| `fx-chord-resonator` | percussion or noise sings a chord: Root (k1) and Chord (k2) in the key of the track, Decay (k3) short for ringing tops, seconds for a chord bed; on a return with Duck up it swells in the gaps |
| `fx-grain-cloud` | a catcher: Freeze (k1) holds what it is pressed on for a breakdown or a held last word, Smear (k12) lets the cloud run along; freeze on the chord or word itself, release on the one |
| `fx-vocoder-robot` | a robot voice: the input is held to a pitch (Root), with a knob for the hiss (Zisch) |
| `fx-filter-motion` | a repeating filter or gate figure that can be heard: sixteen drawn steps on the clock (acid off-beats, three against four, trance gate, dub sweep), and a ride that opens the filter over 4 to 64 bars (`regler` k4 = 1 starts it on the next bar, 0 closes at once) |
| `synth-backline` | electric guitar or bass with amp and pedals, clean to high gain: Gain (k17), Vel Mute (k7, soft notes chug), Tone (k11), Cabinet (k23) |
| `synth-backline-solo` | the same with one voice, for solo lines: Bend (k37) pulls the hardest notes up, Late Vibrato (k39) |
| `synth-brass-player` | one trumpet, trombone or sax: hold notes, velocity .95+ bends them up; Brightness (k4), Attack (k7), Tongue (k16), Player (k15) |
| `synth-brass-section` | up to four horns that do not move alike: riffs in octaves, stabs with Tongue (k16) up, at most four keys |
| `drums-loft` | a recorded rock kit: ghost notes and backbeats by velocity, side stick 37; Room (k8), Snare Drag (k14) |
| `fx-amp` | a guitar amp with speaker, clean to hard rhythm, also dirt for a synth bass or a stab: Gain (k1), Tight (k2), Cabinet (k7: 0 off, 0.5 small, 1 big), Room (k8) |
| `fx-talker` | a filter that speaks, for acid lines, basses, hats, stabs and dull loops: From and To (k1, k2) pick two vowels, ride Move (k3); Rate (k4) moves them on the beat, Follow (k5) with each note; k10 up = plain envelope filter |
| `fx-pump` | pumping without a kick key: a pad, a stab, a tail or a whole place breathes with the beat, also in a breakdown; Depth, Rate, Curve, Hold, or only the lows |
| `fx-takt-pump` | a pump on one knob (Pump depth), the groove box's way to make a part breathe with the beat |
| `fx-lofi-sp1200` | the lo-fi of an old sampler: Bits and Rate |
| `fx-old-sampler` | a loop, break, stab or voice should sound sampled and worn: Rate (k1) and Bits (k2) for grit, Drive (k3), Filter (k4), Wobble (k5) and Dust (k6) for tape and record; Mix (k8) 0 is the dry signal |

**Why it works:** each line says what the device does to the sound, so the choice is made by the musical need and the
search only confirms the name.

**Vary:** put a reverb of the list after an echo (K15) instead of a plain `room`; widen with `fx-micropitch` and keep the bass
mono (K16).

**Check:** most effect devices were played and kept by the owner in the listening bench 2026-12-16 (quick pass); fx-resonator, fx-vocoder-robot, fx-takt-pump and fx-lofi-sp1200 are still not heard. After loading, measure with `pegel` and `spektrum`, ask the
human, and report only what you measured (K19 step 3).

**Pitfall:** loading a flagship on a track that is already full (K18), or widening a bass. A name that is missing here is not missing
in the studio: `graphen {art: "instrument"}` or `{art: "effekt"}` lists the whole catalogue (192 instruments, 79 effects when this was written).

## K24: The dub chord by ear: a build path

**When:** a Baukasten chord track should become a dub chord and you do not know which knob does it.

**Play:** `klang_runde` with `bauweg` runs ten stations in order on the track. Each station offers up to three structural
changes next to the current sound A, and each answers one musical question. The operation (starting, listening, picking, the
refusals) is in `djk-production`; this is the musical side. The round runs live and, in a project, on the chosen Cypher Modular track.

| Station | The question | Offered |
|---|---|---|
| `hohl` | how much low end the chord keeps | a high-pass form, a low cut at 200 Hz, with and without a bell dip |
| `bits` | how grainy it sounds | 10, 8 or 6 bits |
| `bandpass` | which filter output feeds the amp | band-pass, more resonance, a cutoff near 450 Hz |
| `wobble` | an LFO on the cutoff | 0.5, 2 or 6 Hz |
| `chuff` | noise that gives the echoes a body | 30, 80 or 150 ms |
| `echo` | the delay after the chord | a free 373 ms at low feedback, a free 264 ms at high feedback, a dotted eighth |
| `echofilter` | how dark the repeats get | a high cut, a band, a low cut |
| `raum` | a room after the echo | reverb mix 15, 30 or 45 % |
| `band` | wobble and grit on the echo | wow, drive, or both |
| `duck` | the chord steps back for the kick | duck by the kick (needs the kick track) |

Take one station at a time: listen to each place against A (`hoeren`, with compare on a running transport), pick the one that
serves the groove, or skip the station. Judge by ear, not by the level: a quieter place is offered with its dB difference, and
quieter is not worse.

**Why it works:** the order is the order of the sound. Thin the chord first, colour it, and only then give it echoes, because
the echo repeats whatever the chord already is; the room comes after the echo so the repeats get space, and the duck is last
because it depends on everything before it. Echo and reverb sit as inserts on this track here, not on returns as K15 describes
them.

**Vary:** a start with the station's id runs it again with new neighbours; skip `bits` and `wobble` for a clean chord.

**Check:** after the last pick `spektrum` shows energy between 300 Hz and 2 kHz, `pegel` median far below
maximum (tails). The human listens for the echoes going muddy.

**Pitfall:** choosing every station at its strongest: a chord with ten effects stops being a chord. Pick the clearest change
that serves the groove, and skip a station when nothing helps.

## K25: Which graph for which job, as one live session chose them

**When:** the notes and the drums hold and a part still has the default sound, or a part needs another colour while its rhythm
stays. Played in a live session, not measured: the names below are what one six-hour session of an agent with a human used (read
from its saved scenes), not a list of what exists.

**Play:** pick the graph by the job of the part, look up its name and knobs first (`graphen {text: ...}`, then `graphen {name}`;
presets with `presets_suchen`, K19), then load it on the live stream with `graph {kanal: "erz/5", name}` and keep the pattern (in a project the instrument is the
`geraet` of the track, `spur_aendern`).

| Job of the part | Where it was played | Graph the session used |
|---|---|---|
| pad surface | dub techno 120, deep house 122 | `juno-pad-echo` |
| shaker, small mallet detail | dub 120, deep house 122 | `percussion-shaker`, `pluck-mallet` |
| drone and wind under techno or drum and bass | 134 to 174 | `pad-drone`, `fx-noise` |
| a mid layer over the bass (Reese middle, techno middle) | drum and bass 174, techno 134 | `synth-mono` |
| acid line | techno 138 | `bass-acid` |
| percussion that builds over eight bars | techno 134 | `percussion-conga` |
| house chord stab, house bass | house 122 | `sem-house-akkord`, `bass-analog` |
| dub skank, dub bass | dub 74 | `synth-poly`, `synth-mono` |
| organ bubble, horn line | dub 74 | `keys-organ`, a trombone graph (it played `ins-trombone-394b`) |
| the melody | techno 134 to 138 | `lead-mono`, `vcsl-vibraphone`, `fm-glocke`, `saite-gitarre`, `roehre-lead` |

**Why it works:** the instrument is the colour, the notes are the tune. The session put one melody through five graphs in turn
(`lead-mono`, `vcsl-vibraphone`, `fm-glocke`, `saite-gitarre`, `roehre-lead`) without touching its pattern, and the part read as a
new one each time. A genre is mostly decided by the drums, the bass and the tempo; the graph of a side part is cheap to change.

**Vary:** swap the graph of one stream at a bar line, not the pattern and the graph together; the other way round is the case
for a part that is wrong in its notes (X19, note round). For a guitar-like part the drive has to live in the instrument (K21).

**Check:** after the load `pegel` of the stream: a new graph can sit louder than the old one (K19). Ask the human; a graph name
says nothing about how it sounds in this mix.

**Pitfall:** copying the table into a track because it is there. A name that is not in `graphen` is refused; the list is a
set of examples to start a search from.

## K26: Detune is a beat rate: size the cents for the register

**When:** a pad or lead is "thin" or "flat" and a second voice is available, or a detune knob changed nothing you could hear.

**Play:** pick the beat you want in Hz first, then the cents for the note you play: cents = 1200 x log2(1 + beat / f), beat in
Hz = f x (2^(cents/1200) - 1). A slow pad wants about 0.3 to 1 Hz, a lead 2 to 8 Hz. The three-saw recipe of the book is one voice
in tune, one a few cents sharp, one a few cents flat (about +2 and -5 in the example, always under 50 cents).

| Note | f | 1 cent | 10 cents | 0.5 Hz needs |
|---|---|---|---|---|
| A2 | 110 Hz | 0.06 Hz | 0.64 Hz | 8 cents |
| A3 | 220 Hz | 0.13 Hz | 1.3 Hz | 4 cents |
| A4 | 440 Hz | 0.25 Hz | 2.5 Hz | 2 cents |

**Why it works:** two copies of one wave inside a critical band are heard as a slow vibrato-like beating at the Hz difference (440
against 441 Hz is 1 Hz), and every harmonic beats at its own rate, which is why a detuned saw sounds fuller than one. A fixed
cent value gives a beat that doubles with every octave, so the same detune is a slow shimmer on a low chord and a fast wobble on a
high lead.

**Vary:** set the cents per register (small on the high notes, larger on the low chord notes, never on the bass: `sound.md` K16).
Where the instrument has no working Detune (`knobs.md`: lead-supersaw k1, bass-reese k2, wavetable-reese k3, bass-wobble-mod k3 and
bass-wobble k3 show no effect), play the same notes on a second track and put a `modulation` slot on its `osc.hz`, or detune
that second track through its own tune knob if it has one.

**Check:** `spektrum` on a held chord shows the peaks widen or split; `oszilloskop` shows an envelope breathing at the beat rate. Count
the breaths in four seconds: about 1 to 4 for a pad.

**Pitfall:** trusting a Detune knob without hearing it; 520 of the 1072 knobs measured nothing at the test phrase. Beyond about 50
cents (12.9 Hz at A4) the beat turns into two pitches.

Source: Pejrolo/Metcalfe 2017, beating and detuned oscillators.

## K27: Layers by arrival time: opposite envelopes, a late top, a static and a scanning layer

**When:** two parts in the same range mask each other, or a pad "just sits there" after the chord has started.

**Play:** the same chord on two tracks, the first fast and short, the second slow in and long out. The pluck is heard at the onset,
the pad takes over after it:

```strudel
// key: F:minor
// bars: 1
n("0 ~ 2 ~ 4 ~ 2 ~").scale("F3:minor").clip(0.3)
```

```strudel
// key: F:minor
// bars: 2
n("<[0,2,4] [1,3,5]>").scale("F3:minor").clip(1)
```

Pad attack: pad-atmosphere k3 Attack (strong, D 9.6), granular-pad k6 Attack (strong, D 4.1), granular-textur k6 (clear). Set it to
300 to 800 ms (half a beat to a beat at 128 BPM), the pluck stays short.

**Why it works:** masking is worst when two sounds are loud in the same band at the same moment; giving them very different volume
envelopes lets each own its own part of the note (the book: timbre A fast attack and medium decay, timbre B much slower attack and a
tail that outlasts A). A late arrival also makes a pad evolve: the book's pad has one very high harmonic with a slow attack and a slow
release so that it peaks long after the body, and a spectrogram shows the highs growing after the key press.

**Vary:** (1) a late top: a third track one or two octaves up on a thin bright graph (keys-bell, fm-glocke), 12 dB under the body,
brought in with a slow `fader` lane or an ADSR on `filter.cutoff` (attack 1 to 3 s). (2) static plus scanning: one layer on a fixed
`Position` (granular-pad k1) for the attack colour, a second layer with a lane on its position or `wt.pos` for the sustain; start
the second 6 to 12 dB under the first (`sound.md` K17). The static layer decides the attack, the moving one the body.

**Check:** `proj_analyse` with `alle_paare` shows the two strips no longer mask each other; `spektrum` 1 to 3 s after a chord
starts shows 4 to 10 kHz grown, not present from the first moment.

**Pitfall:** a slow attack on both layers. The onset then belongs to nobody and the chord arrives late against the kick.

Source: Pejrolo/Metcalfe 2017, masking and layering, evolving pads.

## K28: A synth snare is a falling body plus short noise

**When:** the kit snare is flat or there is no snare for an unusual tempo, and `drums-snare` Tune and Decay change nothing
(`knobs.md`: k1 only below 100 Hz, k3 no effect).

**Play:** two tracks on the same steps. The noise on `drums-snare` (k4 Noise decay short, k2 Snares clear), the body as a pitched
voice that falls: the book uses a triangle at about 220 Hz with a pitch envelope of attack 0 and decay 250 to 300 ms, sustain 0,
the noise through about 2.5 kHz with the filter closing in 1 to 2 ms, and an amp decay of about 150 ms.

```strudel
// kit
// bars: 1
s("~ sd ~ ~ ~ sd ~ sd")
```

```strudel
// key: A:minor
// bars: 1
note("~ a3 ~ ~ ~ a3 ~ a3").clip(0.2)
```

Body: `drums-kick` (k1 Tune strong, D 8.2; k2 Pitch drop strong, D 5.8; k7 Pitch decay strong, D 8.6) tuned up to about A3 (220 Hz;
the knob value for 220 Hz is not in the map, find it with `spektrum`). `percussion-tom` has k1 Tune (strong) and k3 Decay (clear)
but its k2 Pitch drop and k4 Env amount are only "leise" (D 1.1, 1.0).

**Why it works:** the falling pitch is what makes the body read as a drum; the noise gives the rattle and decays faster than the body.

**Vary:** the filter closing in 1 to 2 ms is the click, a longer value is a rim-shot to clap colour; layer a second noise from `drums-clap`.

**Check:** `spektrum` shows a peak near 220 Hz in the first 100 ms and noise above 2 kHz; `pegel` of body and noise track within 6 dB.

**Pitfall:** the body at the pitch of the bass; tune it to a note of the key, one octave above the kick.

Source: Pejrolo/Metcalfe 2017, synthesised snare.

## K29: FM: feedback as a ladder of timbres, ratio as the colour

**When:** an FM sound is "always the same bell" or a build needs a change of character, not only of brightness.

**Play:** put one lane on a measured feedback knob and ramp it over 8 to 16 bars. Rising self-feedback walks the timbre from gritty and
brassy, to a square quality, to metallic, and at the extreme to pitchless noise (about 40 percent on one operator is already close
to a saw):

```text
folge fb bk:rueckkopplung 2bar
noten line 1/8  c1 . c1 . d#1 . c1 .  | c1 . c1 . g0 . a#0 .
kurve k4 dreieck .1 .9 je 8bar
```

`rueckkopplung` k4 Rückkopplung (strong, D 19.5), k3 Biss (strong, D 24.3); `labor` k5 Feedback 1 (strong). The Feedback knob of
fm-bass k2, fm-lead k2, fm-glocke k3 and fm-glocke-hoch k3 does nothing (`knobs.md`): do not put the lane there.

**Why it works:** more feedback adds sidebands, so the spectrum goes from few partials to all of them to a smear. Ratios: a modulator
at 1:1 with a modulation level of about 20 to 25 percent gives a saw-like spectrum, modulator at 2x the carrier with about 30 percent a
square (odd harmonics), a carrier at 4x the modulator with 20 to 28 percent a reed or organ colour. Integer ratios stay harmonic (bell,
electric piano), non-integer ratios add inharmonic metal. The index is the brightness knob (sidebands at C +/- n x M).

**Vary:** the index knobs that do exist (`bass-fm` k1 FM depth, `lead-fm` k1 Index, `keys-bell` k1 Index, `fm-glocke` k1 Brightness) as
the per-bar colour lane. The ratio itself is not an exposed knob and no tool edits an operator ratio, but it is a modulation target:
`modulation {aktion: "hinzu", name: "fm-bass", als: "fm-bass-ratio", slot: {quelle: "regler:k8", ziel: "fm.o2_verh", tiefe: 0.5}}` writes a copy, then a lane `geraet.k8`
on the track moves the ratio (range 2 octaves at depth 1). Measured on that copy: k8 0 is the original, k8 0.5 gives ratio x1.41 (inharmonic lines at 54 and 316 Hz around a 131 Hz note),
k8 1 gives x2 (line at 392 Hz). The graph needs no k8 knob of its own. Without `als` the write replaces the graph file (no undo).

**Check:** `spektrum` while the lane runs: upper partials rise with the knob; stop the ramp before the noise point unless the drop wants it.

**Pitfall:** a lane on a dead knob; the answer of the `seq` write names an unknown knob, a dead one writes without complaint.

Source: Pejrolo/Metcalfe 2017, FM synthesis, feedback and ratios.

## K30: Pick and strike position as a timbre lane for plucks

**When:** a plucked or struck riff has the right notes but one colour, and the cutoff lane (M20) is already in use or the graph has none.

**Play:** a lane on the position knob, a few values per bar:

```text
folge karp bk:saite-karplus 2bar
noten line 1/8  c2 . c2 . d#2 . c2 g2 | c2 . c2 . g1 . a#1 .
werte k4 1/8  .2 .7 .4 .9 .3 .8 .5 .6 | .2 .7 .4 .9 .3 .8 .5 .6
```

Rows: `saite-karplus` k4 Pick position (clear, D 3.4: 3 dB quieter, brighter), `saite-klavier` k4 Hammer position, `resonator-marimba`
k3 Strike position (strong, D 4.1), `resonator-glocke` k3, `resonator-metall` k3. On `saite-gitarre` and `saite-harfe` the position
knob is only "leise" (D 1.5, 1.0): use k3 Brightness there.

**Why it works:** the book: moving the driver away from the pickup gives thinner sounds; the spectrum changes, pitch and decay stay. The
colour then moves per note group without a filter.

**Vary:** `resonator-glocke` k1 Material (strong, D 6.7, about 8 dB level change: compensate) for a slower move; strike position only on
the accents.

**Check:** `spektrum` on two bars: the harmonic balance differs between the .2 and .9 steps.

**Pitfall:** random jumps at every step sound like a broken patch; keep a repeating shape (M20).

Source: Pejrolo/Metcalfe 2017, physical modelling of strings and bars.

## K31: Grain size and density as a controlled-to-chaotic dial

**When:** a texture or granular pad stays one cloud for the whole section.

**Play:** `granular-textur` k2 Density (strong, D 5.4) and k1 Grain size (strong, D 4.8; it also lowers the pitch by about 30 ct, retune
with k3 Pitch). Verse: density low, grains larger; build and drop: density up, grains smaller.

```text
kurve k2 zufall .3 .9 stufen 8 saat 4 je 1bar
```

or automation lanes `geraet.k1` and `geraet.k2` over 8 to 16 bars. `granular-pad`: k1 Position (clear, D 3.6) and k3 Density (clear); its
k4 Pitch jitter has no effect.

**Why it works:** very short grains make a pitch from their repetition rate; medium grains keep the source pitch and stay
recognisable but not too recognisable; few grains stay near the original, many grains make a chaotic cloud. The book puts grain
duration on the mod wheel to morph a layer live from controlled to chaotic.

**Vary:** one layer sparse and rhythmic (one grain), a second sustained (many grains); grain sizes in the book run 3 to 5 ms for true
granular and 10 to 100 ms for wavetable grains (the knob scale here is not in ms).

**Check:** `spektrum` over the section: noise floor and density rise with the lane; `pegel` changes by about 6 dB at the extremes (table).

**Pitfall:** moving both knobs at once so that you cannot tell which did it (`motion.md` M33 does it deliberately, bounded).

Source: Pejrolo/Metcalfe 2017, granular synthesis.

## K32: Velocity layers with an overlap, and takes that rotate

**When:** a sampled part sounds "like a loop" because every hit is the same sample at a different level.

**Play:** give a sampler instrument two or three dynamic layers with overlapping velocity ranges (for example p 1 to 80 and f 50 to 127, or
p 1 to 39, mf 40 to 90, f 91 to 127), then let a velocity lane move the timbre:

```strudel
// kit
// bars: 1
s("~ sd ~ sd*2").velocity("[0.35 0.9 0.5 0.7]")
```

```text
werte vel 1/16  40 . . 90 . . 110 . . . 55 . 127 . . .
```

`sampler` `blenden {id, vel_blende: 40}` (0..127, whole number, 0 = off) cross-fades the layers over that many velocity steps.
For rotating takes: `sfz_import` reads `seq_length` and `seq_position` per region (round robin, written back by `sfz_export`);
needs real alternate recordings.

**Why it works:** the velocity changes the sample, not only its level, so ghost notes sound soft and accents sound hard; the book
recommends an overlap so the move from piano to forte has no switch. Repeating the identical sample is the sampler's giveaway; three or
four takes per dynamic fix it, random for stick on snare or cymbal, a fixed order for alternating articulations.

**Vary:** `werte vel` at 40 to 60 (ghost), 80 to 100, 110 to 127 (accent); four takes against 16 steps drift against the bar if the
take order is fixed at a length that does not divide it.

**Check:** `sampler` answer lists the regions; hear the cross-fade by sweeping a `kurve vel dreieck`; without `seq_position` overlapping regions play one
per note (the `hinweise` say so).

**Pitfall:** random selection (`lorand`/`hirand`) is not supported (it is returned in `ignoriert`); do not promise random takes.

Source: Pejrolo/Metcalfe 2017, sampling: velocity layers, cross-fades, round robin.

## K33: Rotary speaker on held chords

**When:** a pad, organ or electric piano is a flat block and a filter sweep is already used elsewhere.

**Play:** the insert graph `fx-rotor` on the chord track, Mix about 0.4, Rotor Speed k3 and Horn Speed k4
slow. Speed up into the drop, `Brake` as the break; automate the speed knob with an `insert.<stage id>.k3` lane.

**Why it works:** a Leslie makes vibrato from the Doppler shift of rotating horns and drum: pitch and level swirl, and the two
microphones pan the sound. The device splits at 800 Hz (rotor below, horn above), each with its own speed 0.1 to 20 Hz, and its second
source (Envelope) speeds the cabinet up on loud input, so a stab track spins on its accents.

**Vary:** Slow divides both speeds by four; Brake stops the cabinet in about a second and it picks up from its phase.

**Check:** `oszilloskop` shows level and pan swirling at the speed you set; `mischung` mono sum should not cancel.

**Pitfall:** on the bass (the rotor pans the lows) or the kick.

Source: Pejrolo/Metcalfe 2017, Doppler and the rotary speaker.

## K34: A moving comb: tempo-synced flanger by section

**When:** a held pad or the top layer of a lead has the right notes but sits still.

**Play:** `fx-flanger-sync` as an insert: Rate mode k1 at 1 bar (5/7) or 2 bars (6/7), Depth k3 near 0.5 (1.5 ms),
Manual k4 near 0.5 (1 ms), Feedback k5 0.6 to 0.7, Mix k6 0.3 to 0.5. Move Manual k4 or Mix k6 per section with an arrangement lane
`insert.<stage id>.k<n>` so the comb opens at the drop.

**Why it works:** two copies of a sound at a short offset cancel and reinforce harmonics at regular spacing; that is colour. The book
says to change the delay over time, repeating (LFO) or once (envelope), which turns a static tone into a moving one. One foot of path is
about 1 ms; 0 degrees is a doubling, 180 degrees a cancellation.

**Vary:** put the modulation after the reverb so the tail is liquefied too: `fx-flanger-sync` as an insert on the hall return (`insert_setzen` with the return's id;
inserts on a return sit after the built-in Hall and before the return fader), light and fast, about 50 percent feedback. A second return fed from the hall return is
not possible: `send_setzen` takes a track or group as source only.

**Check:** `spektrum` shows notches travelling across the sweep period.

**Pitfall:** on kick or sub; the comb thins the low end in mono.

Source: Pejrolo/Metcalfe 2017, comb filtering and flanging.

## K35: Convolve with a sound that is not a room

**When:** a line should take on the sound of a voice or an object instead of a space.

**Play:** `fx-federhall` as a send or insert: its `faltung` node `tank` convolves with a spring impulse response (`feder-ir.f32`), the one shipped impulse that is not a room
(k1 Spring, k2 Dwell, k3 Tone). Mix 15 to 40 percent. The other shipped impulses are rooms (space-halle, raum, kammer, platte).

**Why it works:** the book suggests putting aside the deconvolved room samples and loading any audio, a voice or an instrument
recording, so the dry signal takes on that sound: a speaking or ringing texture.

**Vary:** the book's own idea, a voice, a percussion hit or a vowel as the impulse, is not playable here: the `faltung` node reads a raw stereo float32 48 kHz `.f32` file from the
sample root and no tool sets its `datei`, so an arbitrary WAV cannot be loaded.

**Check:** `pegel` before using it in a take. Measured on `fx-federhall`: a tail at -48 dB in a gap where the dry signal is silent.

**Pitfall:** a long impulse with high feedback elsewhere in the chain; keep the send low and the mix small.

Source: Pejrolo/Metcalfe 2017, convolution beyond reverb.

## K36: Cutoff as a harmonic number: warm up to the 6th, harsh from the 7th

**When:** a bass or pad is "dull" or "harsh" and you only know the cutoff as a number of Hz that is right for one note and wrong for the next.

**Play:** think of the cutoff as a multiple of the note, N x f0. The book: when the fundamental and the harmonics up to the sixth are the loudest the sound is rich and warm,
when the seventh and above are louder it turns harsh and metallic. So N = 4 to 6 is round, N = 8 to 12 is bright. On a bass that holds one root the knob value follows from N:

| Root | N | cutoff | `bass-reese` k1 (250 to 1440 Hz, log) |
|---|---|---|---|
| A1, 55 Hz | 6 | 330 Hz | 0.16 |
| A1, 55 Hz | 8 | 440 Hz | 0.32 |
| A1, 55 Hz | 12 | 660 Hz | 0.55 |

```text
folge bass bk:bass-reese 1bar
noten bass 1/16  a1 ~ . . a1 . . . a1 ~ . . a1 . a1 .
werte k1 1/16  .16 . . . .16 . . . .32 . . . .55 . . .
```

The k1 numbers follow from the range in the graph file (cutoff 250 to 1440 Hz, log, driven by the knob alone, no keytrack in `bass-reese`). Measured on a render with k1 0.32: the harmonics of A1 stay strong up to about the 8th, those of A2 up to the 4th, those of A3 up to the 2nd. Read `spektrum` before you trust the table for another sound.

**Why it works:** the timbre of an acoustic or analogue sound is the volume ladder of its harmonics; a low-pass at N x f0 fixes which rung is the last loud one, whatever the note is. A fixed 440 Hz is N = 8 on A1 but N = 2 on A3, which is why the same patch sounds bright low and muffled high.

**Vary:** let the line move N instead of Hz. For a bass that changes notes, write a copy of the graph with a keytrack slot: `modulation {aktion: "hinzu", name: "bass-reese", als: "<copy>", slot: {quelle: "note.hz", ziel: "lp.cutoff", tiefe: 1}}`. Without `als` the write replaces the graph file (no undo); `lp` is the filter block of `bass-reese`, other graphs name theirs differently (`modulation zeige`). Play the copy on a track instead of the original.
Measured: `note.hz` counts semitones from middle C (261.6 Hz) and `tiefe` 1 moves the cutoff one semitone per semitone of the note, so N stays the same on every note (with k1 0.82 the edge sat at the 4th to 5th harmonic on A1, A2 and A3). The knob then sets the cutoff at middle C, that is N x 261.6 Hz, so the table above no longer applies: k1 0.65 is N 3, 0.82 is N 4, 0.95 is N 5, and the knob tops out at 1440 Hz, N 5.5. A lane on k1 then moves N between 3 and 5 per bar.

**Check:** `spektrum` on a held A1 and a held A2 with the same k1: the last strong harmonic should be the same number on both once the keytrack is set; without it the higher note is duller.

**Pitfall:** treating N as exact. The filter slope and the resonance move the audible edge by a harmonic or two; take the table as a start, not a result. On the sub (K3) there is nothing above the first harmonic to filter.

Source: van Heerden 2016, harmonics and timbre, harmonic series and warmth.

## K37: Detune locked to the tempo: beat = bpm / 60 x note value

**When:** a pad or lead is detuned for width and its shimmer rubs against the groove, or you want the wobble to sit on the beat.

**Play:** the beat of two tones is the difference of their frequencies (100 Hz against 108 Hz beats 8 times a second). Pick the beat as a note value of the tempo, then give the cents for the register
(K26: cents = 1200 x log2(1 + beat / f)). The book's stereo detuner shifts the left channel down and the right up by the same number of Hz, so a dial of N Hz makes a beat of 2N Hz.

| Tempo | Beat per quarter | per eighth | per side, quarter | shift at 220 Hz |
|---|---|---|---|---|
| 124 BPM | 2.067 Hz | 4.133 Hz | 1.033 Hz | +-8.1 cents |
| 120 BPM | 2.000 Hz | 4.000 Hz | 1.000 Hz | +-7.9 cents |

Put the `fx-micropitch` insert on the pad track or on a send (`insert_setzen`, art "bk", graph "fx-micropitch"): k1 Detune is 0 to 50 cent (0.5 = 12 cent, the curve between is not listed: find the
value for 8.1 cents with `oszilloskop`), k4 Wobble to 0 so that the beat stays locked, k5 Mix 0.5.

**Why it works:** a free-running chorus beats at a rate that has nothing to do with the bar, so it smears against the hats. A beat on the quarter is one swell per beat, on the eighth two: the shimmer becomes part of the groove. The book also moves the two sides in opposite directions so the average pitch stays put (a one-sided detune sounds flat or sharp).

**Vary:** a rate per section: the quarter in the break, the eighth in the drop (`insert.<stage id>.k1` lane or two scenes); the beat doubles when the cents double.

**Check:** `oszilloskop` on a held note: the level breathes once per quarter at the set tempo; count four breaths in four beats. `mischung`: mono sum should not cancel.

**Pitfall:** one cents value for a whole chord. The beat in Hz grows with the pitch (K26), so the chord's top note beats faster than its root; size the cents for the root or put only the pad's body through the stage. Never the bass.

Source: van Heerden 2016, beating tones and tempo-derived detune.

## K38: Primal sound: slow a recording down together with its pitch

**When:** a pad or hit sounds like a synth in a drawer and you want something big, familiar and a little uncanny under it.

**Play:** take a small natural sound (a bird, a click, a breath, a heartbeat) and play it far lower with speed and pitch coupled, as a record slows down: the book turns small birds into giant dinosaurs. Cut the recording with `sampler`
(`ton {id, von, bis?, grund?}` makes a playable tone that sounds at the pitch of the note you play relative to its root note, `grund` is the root as a MIDI note, 60 = C3), then play it 12 to 24 semitones below the root:

```text
folge urtier bk:<the graph that ton returned> 2bar
noten urtier 1/4  c1 ~ ~ ~ | . . . .
```

Put it low and quiet under a pad (start at about -12 to -18 dB against it; my starting value, not measured, set it with `pegel` and the ear) with a long hall send (`mix.md` X9 for the tail).

**Why it works:** coupled speed and pitch keeps the harmonic intervals of the source and adds no processing artefacts; the sound stays recognisable but its scale changes. The book insists on this over a duration-preserving pitch shift for exactly that reason (artefacts).

**Vary:** two copies, one at -12 and one at -24, as a pair of octaves; a recorded heartbeat at -12 for a slow pulse under a drone.

**Check:** `spektrum`: the energy sits where the transposed note says, and the length of a one-shot has grown by the same factor (a note an octave down lasts twice as long: the sampler reads at the played frequency divided by the root frequency, limited to 1/16 to 8 times, so 12 to 24 semitones down is inside the limit of 48).

**Pitfall:** `proj_warp` is not the tool for this. `transpose_st` and `detune_ct` act only in the `complex` and `tones` modes, which keep the length and add the artefacts the book avoids; in `repitch` the pitch follows the project tempo, not a per-clip setting.

Source: van Heerden 2016, primal sound.

## K39: A chord from one key: Stab, organ, strings

**When:** a part should be chords but only one note is at hand (a pad, a step, a one-line pattern): the off-beat stab of house and
hard tech, the dub chord, a rave chord, an organ skank, a string bed.

**Play:** the graph `stab` turns one note into a chord; write the root only. Its knob 1 is the chord (min, min7, min9, sus4, sus2,
maj7, 5th, 4ths, oct: counted from 0, position n / 8), 10 the inversion, 11 the spread. Pick a preset by the job first
(`presets_suchen {geraet: ["baukasten"], unterart: ["stab", "organ"], text: "stab"}`): Dub Chord, Deep Dub, Detroit, Deep House, Offbeat Hard, Tech House Pluck, Rave, Rave Fall,
Sampled, Jungle Dub, Hypnotic Fourths, Sus Lift, Organ Bubble, Organ Bass.

The three chord knobs are latched, so a lock lane can change the chord inside a pattern. The presets are levelled on a short
off-beat figure, so a chord held for bars reads about 5 dB under other pads (the two organ presets over them): set the fader by
`pegel`. Off-beat stabs on A, minor in the first half
of the bar and sus4 in the second, as machine text for a Cypher Modular track:

```
muster 1  1bar
spur 1
noten a  57 1/8  .x.x .x.x
werte k1  1/8  0 . . . .375 . . .
```

A chord that still rings keeps what it was struck with.

Organ and strings need no device of their own: `synth-hydra` presets Hydra / House Organ (percussion and key click), Organ Bass and
Organ Bubble, with `fx-rotor` (Rotor / chorale or fast spin) as the speaker; `synth-poly` presets Poly / String Machine (and
Dark), which stand on their own as full keyboard strings; `fx-chor-drei` preset Triple Chorus / String Ensemble on the insert
widens them with a slow and a fast wobble.

**Why it works:** a sampled stab is one sound, chord included: filter, drive and echo act on the whole chord, and playing another
root moves it in parallel, which is the sound of the genres that sampled it.

**Vary:** move the root in fourths under one chord type; alternate min7 and sus4 per bar; close Echo (knob 6) before the drop and
let the tail run.

**Check:** `spektrum` on the stab track: the low end of the chord must leave the kick alone (play the stab above C3, or high-pass
on the strip). The presets were measured, no person has heard them yet.

**Pitfall:** a chord type on top of a written chord (`a3+c4+e4` on `stab` plays twelve tones). Write one note.

## K40: The voice as part of the track

**When:** someone speaks or sings into the set (a microphone on an input place, a voice clip, a vocal stem, voice pads), or you
announce something yourself.

**Play:** put `fx-voice-box` on it in one call, with a sound:
`presets_anwenden {id: "werk:baukasten/fx-voice-box-dub-shout", ziel: {art: "kanal", kanal: "place/5"}, graph_laden: true}`
(the strips, `loops/1` and `fx/3|4` take it). For voice pads on one track of the loop player use
`loopdeck {aktion: "effekt", track, graph: "fx-voice-box"}`. Your own spoken clip goes through it with
`ansage {text, file, voice_box: "machine"}` when the voice player runs; it is queued at -20 LUFS at most and refused while Stop Cypher
is set.

| Sound | Reach for it when |
|---|---|
| `clean-in-the-mix` | the words matter and nothing else should happen |
| `machine` | peak time, hard and clear robot |
| `robot-chord` | a breakdown: the words become a chord |
| `half-human` | a transition between your voice and the machine |
| `deep-shadow` | one dark word before the drop |
| `dub-shout` | one shout that should ring on (dub, drum and bass) |
| `sound-system-mc` | talking over drum and bass or breaks |
| `radio` | an intro or a sample-like line that cuts through |
| `telephone-break` | a break with a call in it |
| `whisper-far-behind` | a presence under a long hypnotic groove |

Every sound sets Root (knob 2) to A: after loading one, set Root to the key of the bass. The lever Throw (knob 9, rest 0.5) is pulled
to 1 on the last word and let go again. The device has a ceiling, but check the strip fader with `pegel` against the kick.

**Why it works:** the consonants have their own path, so the rhythm of the words survives a full robot, and everything else is colour
around the word.

**Vary:** less Robot for a line that must be understood, Echo time 1/2 behind a slow groove, Pump up only where the kick is running.

**Check:** measured offline with synthetic speech; no person has heard it yet. Ask the human before you leave it on their voice.

**Pitfall:** an open microphone near the speakers. The device's gate keeps room noise out, not loud bleed from a monitor: use the strip
gate, the headphones or a close microphone, and watch `pegel` on the strip while nobody speaks.
