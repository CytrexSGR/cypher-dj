# Sound: choosing and shaping it

How to pick a sound for a part, shape it with envelope, filter, drive and space, layer two sounds, find a preset in this studio and
stay inside the voice budget. Sound comes after the notes hold (rule 2 in `SKILL.md`). Fields in a pattern: `cutoff` and `resonance`
play on an RB-338 track or a Baukasten graph with such a knob, `room` and `delay` need a send to a hall or delay return; anything
else is ignored and the answer of `jam` says so.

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
- **kick:** a tuned sine with a fast pitch fall, or a kit sample (K14).
- **sub:** sine or triangle, mono, one voice (K3). **mid bass:** saw or saw plus square through a low-pass (K4).
- **pluck for a sequence:** short, filter envelope does the work (K5). **pad:** slow attack, long release (K7).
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

**More:** to build this sound on a Baukasten chord track by listening to variants, read K24.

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
as four. Stay around five voices in total. Each rack member counts as its own graph.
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
1. Instruments: `graphen {text: "pad"}`. One-shots and loops: `klaenge`. Presets: `presets_suchen` covers every instrument and
   effect of the register (Baukasten graphs, the RB-338, the built-in EQ, reverb, saturation and compressor stages), so use it for an effect too: `familie`,
   `geraet`, `charakter`, `genre`, `energie`, `text`. A word outside the vocabulary returns the allowed ones. `graphen` tells
   you what an instrument is (`text`); for an effect it gives the name and the knobs only.
2. `presets_lesen {id}` shows what it sets.
3. `preset_vorhoeren {id}` plays a short preview on the human's headphones. No audio returns to you, so ask them and report only
   what you measured.
4. `presets_anwenden {id, ziel}` puts it on a track (one undo step; with `graph_laden` it loads its own instrument).
   An effect device that you load by a tool, or that sits as a new insert stage, starts at the values of its panel (Mix, a scale, a delay
   time), exactly as on the page; a value you give in the same request wins, and a stage that is already stored keeps its values. Apply a
   factory preset (each of the newer effects has three) to move from the designed start to a character.
5. Fine-tune with words on an RB-338 (`geraet_richtung`: `bright`, `dark`, `aggressive`, `soft`, `tight`, `deep`), or on a Baukasten
   track with `klang_runde`, which offers three variants next to the current one and lets you hear each.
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
effect, never one behind the other. Effects sit on the container strips (`deck/1|2`, `pad/1|2`), on the send returns `fx/3` and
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
| `takt-stimme` | one sample as a voice with a filter machine, bit reduction, overdrive and three synced LFOs (the voice of the groove box) |
| `bass-wobble-mod` | a wobble bass: a velocity-scaled LFO and envelope on the cutoff |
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

**Why it works:** each line says what the device does to the sound, so the choice is made by the musical need and the
search only confirms the name.

**Vary:** put a reverb of the list after an echo (K15) instead of a plain `room`; widen with `fx-micropitch` and keep the bass
mono (K16).

**Check:** the device docs call these sounds not yet judged by ear. After loading, measure with `pegel` and `spektrum`, ask the
human, and report only what you measured (K19 step 3).

**Pitfall:** loading a flagship on a track that is already full (K18), or widening a bass.

## K24: The dub chord by ear: a build path

**When:** a Baukasten chord track should become a dub chord and you do not know which knob does it.

**Play:** `klang_runde` with `bauweg` runs ten stations in order on the track. Each station offers up to three structural
changes next to the current sound A, and each answers one musical question. The operation (starting, listening, picking, the
refusals) is in `djk-production`; this is the musical side.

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
