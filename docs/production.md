# Production, warp and stems

The PRODUCTION view sits next to DJ and STUDIO. It is an arrangement: tracks on a timeline, a library browser on the
left, a detail area for the selected clip below, a transport bar on top. The same real-time core that plays the DJ set
plays the arrangement, on the same sample clock.

![PRODUCTION view: one of our own songs split into four stems under the muted original, the warp editor below in COMPLEX mode](screens/production-warp-stems.png)

## Tracks, groups, returns, master

Up to 128 tracks, 16 group tracks and 8 returns. Every track goes to the production master or into one group, and a group can go into another group: a DRUMS group can hold a KICK, a PERC and a HATS group, each with its own inserts, fader and sends. Audio tracks
take samples and tracks dragged from the library; instrument tracks play the RB-338, a Cypher Modular graph (up to 32 such
tracks) or a hosted instrument plugin (Surge XT or a third-party plugin, two such slots). To add an instrument track, double click an entry in the INSTRUMENTS list of the browser on the left (or drag it onto the arrangement): RB-338, Surge or a Cypher Modular graph. The graphs are listed under their file names, for example `synth-kraken` for Kraken and `synth-mono` for the Mono Synth. In a project without tracks the arrangement says so. Per track: volume, pan, mute, solo, a meter. Every change is one undo step, and the undo
history survives a restart.

![The instrument picker: a search field, the TYPE and ROLE switch and the list of instruments and graphs in groups](screens/instrument-picker.png)

A return takes sends from every track and group (one send per return, taken after the fader and pan) and can carry
Cypher Hall: pre-delay, decay, size, low factor, high cut, tail. A return can also take its sends before the fader of
their source (the PRE and POST switch on the return).

## Warp

An audio clip with warp on follows the project tempo, also through tempo changes. An unwarped clip keeps its speed and may not
cross a tempo change, with one exception: audio that was frozen, resampled, bounced, merged or recorded under the tempo map
carries a stamp of the map over its range and stays valid while the map under it stays (see the section Tempo map).

- **Where the markers come from**: in this order, the workshop's analysis of the track (beat grid snapped to the kick),
  the bar count of a loop, the library BPM. A long track without an analysis is warped from the best
  source at once and refined when the analysis arrives, as long as the clip is not playing.
- **By hand**: the sample editor shows the clip's waveform with its markers and, in grey, the detected transients.
  Double click adds or deletes a marker, dragging moves it (with Shift its beat). Further: double or halve the tempo,
  Set 1.1.1 Here (bar one at this spot), Warp From Here (straight from here, or start here), Set Project Tempo from the
  clip.
  ![The WAVE tab of an audio clip with a selection in the waveform](screens/wave-editor-mini.png)
- **Tempo buttons in the warp controls of the clip inspector**: `×2` doubles the tempo of the whole warp (the same piece
  of the track takes twice as many beats, so the clip gets twice as long), `:2` halves it (the clip gets half as long),
  and `SET PROJECT TEMPO` sets the project tempo to the tempo of this clip, so the clip plays at its own speed.
- **Modes**:
  - RE-PITCH: varispeed, pitch follows the tempo
  - COMPLEX: time-stretched with Bungee (grain 512), pitch kept
  - TONES: the same with a shorter grain (256)
  - BEATS: the clip is cut into slices at the grid (1/4 to 1/32) or at the transients, each slice starts on its beat;
    the gap after a slice can stay silent or be filled forwards or forwards and back, with a fade
- **Transpose and detune**: -12 to +24 semitones and ±50 cents (not in RE-PITCH).
- **Quantize Audio**: moves the transients onto a 1/16 grid, as one undo step.
- **Target**, per clip in the clip inspector: As in the material (default, the markers play as stored, a beat map sits
  a few milliseconds behind the attack) or On the hit (every marker snaps to the attack next to it, so the hit lands on
  the grid). The stored markers stay untouched; the export renders the same way.

## Tempo map

A production project can change its tempo over the arrangement. The tempo lane sits above the ruler and is labelled
Tempo map. An entry is a step or a ramp at a chosen beat: 60 to 200 BPM, at most 31 entries per project. A ramp shows as
`→ 100 / 32` (to 100 BPM over 32 beats). Undo and redo cover every change.

- **Add**: double click the empty lane.
- **Edit**: double click an entry; the editor has two fields, the tempo in BPM and the ramp length in beats (empty means
  a step). Enter confirms, Escape closes.
- **Move**: drag an entry. **Delete**: select it and press Delete or Backspace.
- **The hand wins**: when you take the tempo control by hand, the map is overridden and the lane says so (`Map off (the hand took the
  tempo)`). The button Map on again in the lane switches it back on.
- **Playback and export** follow the map, and so do MIDI export (the tempo entries inside the exported range are written; a ramp becomes one event per beat, and an entry equal to the previous tempo is skipped) and MIDI import (the
  tempo events of a file become entries; events less than a beat apart are folded, tempi outside 60 to 200 bpm are clamped
  and at most 31 entries are kept; a ramp of the export is read back as one ramp where its values allow it).
- **In a loop** the entries apply on every pass at the same project beats. A loop that ends at another tempo than it
  starts begins every pass after the first with a one-beat ramp back to the tempo of the loop start, unless a tempo change reaches into the first beat of the loop or over its end; then no ramp is added at the wrap.
- **Unwarped audio** cannot cross a tempo change: warp the clip first. A project without a tempo map plays and saves as
  before.
- **Freeze, resample, bounce, merge, the offline export and recording** run under the map. The audio they make across a
  tempo change carries a stamp of the map over its range. It stays valid while the map under it stays; editing the map
  inside it, or moving it to a stretch with another map, is refused with a text that says what to do (warp the clip, or
  render it again). While the map is overridden or switched off, freeze, resample and recording refuse
  (`tempo_karte_nicht_aktiv`) instead of making audio that does not fit.
- **Loop recording** needs the same tempo at both loop ends and says so otherwise.
- **Agent**: `proj_aendern` with `tempo_karte_setzen`, `tempo_punkt` and `tempo_punkt_weg`; `proj_transport` with
  `tempo_karte_an` and `tempo_karte_aus`. A live ramp of an agent is refused while a map plays.

## Stems

Stem separation is labs: it is not part of the proven core, it is fast only with an NVIDIA GPU and it can change. See [features](features.md), "Labs".

Right click an audio clip, Separate Stems. With a GPU, BS-RoFormer (the BS-RoFormer-SW model) splits the clip's source range
into drums, bass, other, vocals, guitar and piano. Drums, bass, other and vocals are always placed. Guitar and piano
are placed only when they are not more than 45 dB below the input; otherwise their signal is added to other, so the sum
still equals the separation. The GPU run needs a CUDA GPU with at least 4.5 GB of free video memory (set
`CYPHERDJ_STEMS_GPU_FREI_MB` to change that threshold). Without a GPU the same menu entry runs on the CPU: it then reads
"Separate Stems on the CPU, slow", its hint gives the duration (about 30 s per minute of audio; measured 32 s on a laptop), and
the model is htdemucs with four stems (drums, bass, other, vocals; no guitar and piano). The CPU run keeps two threads, like the GPU run, because
more threads next to the real-time core were not measured to be safe (`CYPHERDJ_STEMS_CPU_THREADS` asks for more, on your own risk). It needs free main memory:
about 1.6 GB plus 0.2 GB per minute of audio (a 600 s range about 3.6 GB; measured peak 1.6 GB for 30 s and 1.7 GB for 90 s). When that is not free the run
ends with `zu_wenig_speicher` before anything is loaded and the project stays untouched. When a GPU exists but is busy, or the
memory runs out, the run ends with `gpu_belegt` and the project stays untouched; the menu then offers "Separate Stems on the CPU"
as a second entry. The CPU is never taken on its own while a GPU exists. The menu shows the progress (Cancel
Stems, 26 %) and a cancelled run leaves the project untouched. When it is done, four to six audio tracks appear under the
clip in a new group (four on the CPU), each stem warped exactly like the original, and the original is muted. One undo step takes all of it
back. Up to 600 s of source.

On 7 November 2026, back-to-back stem jobs ran next to the real-time core with an arrangement of four Halls playing, at quantum 256 and at 128: no frame gaps and no xruns. That is why the stem run is allowed while a set plays.

How the stems sit against the original was measured on 31 October 2026 on a real track at 124 and 128 BPM, with the
previous separator (Demucs): the warp markers of the stems sit 0.000 samples from the original's, the frame count is
exact, one undo restores the project exactly. It was not repeated with BS-RoFormer.

Limits:
- Without a GPU the stems are four, not six, and slow (see above). Weights: about 700 MB, downloaded from their Hugging Face repository and checked by
  sha256. That
  repository does not state a license for them.
- Summed after warping, the stems left a residual of about -8 dB against the warped original when measured with the
  previous separator (the warp starts each clip with its own phase). The stems are coherent with each other; together
  with the unmuted original they can comb.

## Inserts, sidechain, macros

Each track, group, return and the production master has an insert chain of up to five stages. A stage is one of our own
devices from a pool that the whole project shares: 160 compressors and 160 EQs (one of each for every track, group, return and the master), 32 saturators, 32 transient shapers, 16 imagers (three bands), 8 limiters, 8 utilities (stereo width and bass mono), 16 noise gates and 8 multiband compressors (three bands: Low, Mid, High), plus up to 16 Cypher Modular effect stages. The EQ has a `LINEAR` switch: the eight bands as a linear-phase filter in the render (export, bounce, stems), at most 16 such stages per project, with a fixed latency of 2048 samples (42.7 ms at 48 kHz) that the render absorbs. While the project plays, a `LINEAR` stage is the normal EQ with no extra latency; its dynamic bands and key are off. The chain of a
return sits after its Hall, the chain of the master before the master fader (so the export carries it). A bypass is a
10 ms blend; every stage shows its gain reduction. Stages that add latency (EQ 69 samples, saturator 80, limiter 86
samples at 48 kHz) are compensated across tracks and groups, up to 1024 samples per place. The limiter looks ahead 1.5 ms
and detects true peaks between the samples (4x oversampled); a test tone at +6 dBFS stays under a ceiling of -1 dBFS. Because the master chain runs before the master fader, the ceiling holds with the fader at 0 dB or below.

A Cypher Modular effect stage that has nothing to do rests: with silence going in, silence coming out and nothing left in its
delay memories it is not computed while the project plays, and it wakes on the first sample that arrives. A project with many heavy
effect stages on tracks that are silent for a while costs only what sounds. Which devices can rest and how long they wait is in
[cypher-modular.md](cypher-modular.md).

A compressor can be keyed by another track (the Key selector on the stage). Through the agent's tools and in the project
file it can also be keyed by a group, a return, a DJ deck (1 to 4) or the drum channel; a key that would depend on the
stage itself or that is computed later than the stage is refused with a reason (`sidechain_zyklus`, `sidechain_spaet`,
`sidechain_quelle`). One command, Duck by Kick, adds a compressor stage with the values of the Kick Sidechain preset
(threshold -30 dB, ratio 8, knee 0, attack 1 ms, release 150 ms) keyed by a kick track.

A strip with a chain can have a rack of four macro knobs; a macro drives continuous parameters of the stages from a start
to an end value, up to 16 mappings per strip, and 12 racks exist per project.

Bounce and merge refuse a track that has insert stages, because their render is dry. A bounce does not bake in the chains of
groups, returns or the master either (measured: such a stage is bypassed in the bounce render).

## Automation

Lanes per track for fader, pan, mute, solo and the four smoothed RB-338 parameters (volume, cutoff, resonance, envelope
amount). A lane has points with a linear, S-shaped or jump segment into each point; up to 12 lanes per track and 8192
points per lane. Mute and solo lanes take jumps only. The A button on a track head opens the lane row. The core evaluates
lanes from the exact project beat, in live playback and in the export, so the two stay equal (the fader value is
recomputed every 16 samples, jumps and starts apply at once).

Grabbing a track's fader, pan, mute or solo by hand overrides its lane; the page shows the override until it is ended.
With a track armed for automation, the hand is recorded into its lanes in one of three modes: Touch (only the span of the
gesture is written), Latch (after the release the last value holds until stop) or Write (everything from start to stop
is overwritten). Clips carry envelopes of their own: gain on audio clips, transpose on MIDI clips, and relative track
volume and pan on any clip. Lanes for the parameters of insert stages, the rack macros and the knobs of a Cypher Modular track exist as well, drawn or recorded from the hand.

The level of a send can be automated too: the lane menu of a track offers `Send <return name>` for every send the track has
and that has no lane yet (tracks only, not groups). The lane is drawn and edited on the dB scale of the fader. It needs an
existing send: a send with a lane cannot be switched off until you delete its lane, and deleting a return removes its send
lanes. The lane is evaluated once per audio block, so a step is smoothed over up to 21 ms. In the routing matrix a send cell
with a lane carries a mark, and the tooltip reads "Automated: the lane sets this send". Nothing grabs a send lane by hand: the
send knob is stored but not heard while the lane exists.

## Modulators

A modulator is an LFO that moves a target around its base value. In the lane row of a track head, "+ Mod" adds one on the
target the row shows: the fader, the pan or a knob of a Cypher Modular track (return faders work the same way). Choose a
shape (sine, triangle, saw, square, random), a length in bars or beats (or a rate in Hz), a phase, a depth and the
polarity. Depth is in the unit of the target: dB for a fader (up to 24), pan units, a fraction of the range for a knob.
Bipolar swings above and below the base value, unipolar only one way (a negative depth on a square wave is a gate). A
smoothing time (1 ms by default) rounds the steps of square and random so a fader does not click.

The offset is added after everything the target already plays: its value, a lane, your hand. Turn the knob or move the
fader while the modulator runs and the sweep moves with it and keeps running; to stop it, switch the modulator off or delete
it. Modulators run while the transport stands, and a tempo-synced one is a function of the project beat, so the export
equals what you hear. A project holds up to 16 modulators with 8 targets each, and at most 32 different faders and pans in
all. The agent sets the same things with the commands `mod_neu`, `mod_aendern` and `mod_loeschen`.

While a modulator runs you see where it is: a knob of a Cypher Modular track shows a ring from its base position to the modulated one,
a track fader and a track pan a thin second marker at the modulated value, and the modulator row reads "base → value". The
markers vanish when the core stops reporting. The agent reads the same values with `proj_auto` and a `mod_id`.

An envelope follower is the second kind of modulator. In the modulator row, switch the type from LFO to Follower and pick
a source track (any track but the one it moves). The follower listens to that track's signal before its chain and fader and
turns its level into a movement from 0 to 1: attack (0.1 to 500 ms, 5 by default) is how fast it rises, release (1 to 5000
ms, 150 by default) how fast it falls, and sensitivity (-24 to 24 dB) shifts the level at which it starts to react. A
follower is always unipolar, so a negative depth ducks the target while the source plays: a follower from the kick on the
pad fader with a depth of -12 dB makes the pad duck with every kick. It reads the previous audio block, so it lags the
source by up to 21 ms. If the source track is deleted the follower switches itself off.

More targets: a track's send level (`send.<return>`, in dB, tracks only, not groups), a continuous parameter of an insert
stage on a track, group, return or the master (depth is a fraction of the parameter's own range), a macro of a rack
(`rack.m1` to `rack.m4`) and a parameter of a plugin. In the popover of an insert and in the parameter rows of a plugin,
"Mod" adds a modulator on that parameter; the compressor, saturator and limiter faces draw a ring on a modulated knob. A
parameter that a rack macro drives cannot be modulated directly (the project says `param_gemappt`): modulate the macro. A
plugin parameter is played by the page server about 50 times a second from the core's modulator report, so it works while
the transport stands, but it is not sample exact like the other targets.

## MIDI FX

An instrument track can carry a MIDI FX chain between its notes and its instrument. The strip is a section titled MIDI FX below
the device, in the instrument window of a track (OPEN on its card) and in the device window. It is closed by default; a mark on
its head names the stages that are on. It has the sections Arp, Chord, Scale, Velocity, Chance,
Groove and Seed. A section is on when you set it; On/Off switches the whole chain without losing the settings. The order is fixed:
Chord, Scale, Arp, Velocity, Chance, Groove.

Every note the track plays goes through the chain: clip notes, the keys you play on a keyboard or controller, notes the agent
writes, and the offline render (freeze, bounce, export), which runs the same core, so the export sounds like the playback.
Recording keeps what you played, not what the chain made of it, so an arpeggio is not recorded twice.

**Arpeggiator.** Patterns Up, Down, Up-Down, Down-Up, As Played, Random and Chord; rates 1/2, 1/4, 1/8, 1/16 and 1/32 with
triplets of the middle three (1/4T, 1/8T, 1/16T), locked to the project beat grid and restarting at the loop start in every pass,
or Free in Hz (0.5 to 40) from the first key of a phrase; 1 to 4 octaves; Gate 5 to 100 percent of the step. With the transport
stopped, held keys arpeggiate on the beat of the master clock. A key pressed up to an eighth of a step late starts at once and counts as that
step, a later one waits for the next grid point. The agent reads the chain in real units with `proj_lage` (step and gate in
milliseconds at the project tempo) and sets it with `midi_stufe_setzen`.

**Chord.** Up to six intervals in semitones (-24 to 24, not 0, all different) are added to every key you play, so one key
sounds the chord; the key itself stays. Presets (Major, Minor, Sus2, Sus4, 7, m7, maj7, Power, Octave) or custom intervals. A
tone that would leave the range 0 to 127 is dropped.

**Scale.** Every note, including the chord tones, is moved to the nearest tone of the scale; a tie goes down. The scale is a root
and a scale name, or Project key, which follows the project key (and the chord lane, when the project has one). Without a project key
a Scale set to Project key does nothing.

**Velocity.** Curve (-1 to 1) bends the incoming velocity: above 0 louder, below 0 softer, 0 leaves it. Fixed (1 to 127) plays
every note at that value instead. Random (0 to 64) adds a random amount of up to plus or minus that value. The result stays in 1 to 127.

**Chance.** Each note plays with the given probability in percent (100 means always). Without the arpeggiator the draw is made
per key, and a key that does not sound has no note off to wait for. With the arpeggiator the draw is made per step: a skipped step is silent, and the pattern
still moves on to the next position.

**Groove.** The last stage of the chain. Swing (50 to 75 percent) delays the off-beats of the Grid, 1/8 or 1/16; 50 is straight.
A note between two grid points moves in proportion, and every note keeps its length. Humanise (0 to 20 ms) moves each note late by a
small amount that is the same on every playback and in the export; it never moves a note early, so the track sits a few
milliseconds behind the others. Groove moves clip notes and arpeggiator notes alike. It is not the Humanise of the piano roll, which
changes the notes themselves; this one only shifts when they sound.

**Seed.** Random pattern, Random velocity and Chance draw from the seed, the track and the step number, so a playback, a rerun
and the export play the same. A new seed gives a new draw.

**Counters.** The agent sees per track what the stage did in `proj_lage` under `midi.zaehler`: `gehalten` (input pitches held now),
`ein` (input notes taken in), `aus` (notes the stage sent; a step skipped by chance does not count) and `verloren` (input
notes dropped because the stage was full, should stay 0). The core reports them twice a second, counted since the playback was
loaded; the value is null until the first report. They are not shown on the page.

## Takes, comping, bounce, merge

Recording keeps every pass as a take lane under the track, and what it overwrote goes to a lane named Original. Drag a
range on a take lane to comp it into the track; the edges get seam fades. A take can be auditioned on its own, live
only. Instrument tracks have take lanes too: a MIDI recording in replace mode keeps every loop pass as its own take lane
(a note held across the loop end is cut there), the track gets the last complete pass, and comping and auditioning work as on
audio tracks, without seam fades. Stream tracks have no take lanes.

Takes and comping are part of the core: the tour step `j3.take` records two takes and proves the comp in the exported audio, slice 1 was heard by the owner on 2026-11-04; the comp proof in the exported audio is a tour step. Bounce, merge and resample are part of 1.0 as well.

Merge Tracks renders two or more tracks into one new audio track. Bounce Track in Place replaces a track's clips with its
rendered audio and keeps the old ones in a lane named Before bounce; Bounce to New Track puts the render on a new track;
Paste Bounced Audio (after Copy for Bounced Paste) renders the copied material after the fader and writes it onto an audio
track at a beat, overwriting that track's main lane there. All of them are an offline render by the same core and one undo step.

## Groove machine to arrangement

The `+ MACHINE` button, next to `+ KIT` in the corner of the track list, writes what a groove machine plays into the open production
project as instrument tracks. The dialog takes a machine of a DJ place or of a module as the source and builds either a chain of
pattern numbers (the 16 bank keys or typed numbers, 1 to 64 entries) or the launches the machine recorded as a run. You give a start
position in beats (the playhead snapped to the bar) and choose a new group or one of the groups of an earlier insert. The result is one
undo step. The mix of the machine comes with it: fader, pan, mute, the insert stages that are on and the delay send of every new track,
level and stages of a new group, and the delay return (an equal one that is already there is used again). Writing into an earlier group
leaves the mix of the tracks that are there as it is. What cannot be taken over (no free return, a full stage pool, a plugin effect, a
sidechain whose source is not written) is named in the report. The button is disabled until a project is open. The dialog was tested; it has not been listened to yet.

## Presets

A browser for presets of our own devices (EQ, Hall, compressor, saturator, RB-338, Cypher Modular): 808 factory presets,
your own, and collections of samples, presets and devices. The Hall presets cannot be applied yet: applying one is refused, because the Hall of a return is another device. Presets are described with words from one closed vocabulary,
and the agent can search them by those words. Drag a preset onto a track, a stage or a strip row, or save the current
state of a target as a new preset. Every preset can be rated with one to five stars, and the list filters by rating.

The listening bench plays the presets of a list one after the other and takes a verdict with one key (1 keep, 2 rework, 3 discard).
An effect preset plays on a material that fits it (a groove, a bass line, chords, a kick, a vowel lead or a sub line), and D switches
between the material dry and through the effect while the loop keeps running. Both sides are equally loud, and the card says how much
louder or quieter the preset is by itself. The Hall has no preview.

BREED in the PRESETS section makes new drafts for the bench from the presets you kept, for instruments, drum kits, Surge XT and
effects (marked FX). Surge XT presets need Surge XT as a CLAP plugin ([INSTALL](../INSTALL.md#6-instruments-optional)).
An effect with eight or more kept presets is bred by crossing two of them. With fewer, one kept preset is varied: a few controls
move, the rest stays. A variation is no cross, and the draft says which preset it comes from. Every effect child is measured
against the dry signal on a kick, a sub line, a groove, chords and a quiet take, and dropped when it cannot be heard, jumps in
level, takes the low end away, builds up, rings on for more than eight seconds or clips.

![The listening bench: one preset at a time with its tags and description, KEEP, REWORK and DISCARD, and the list of the other presets of the round](screens/listening-bench.png)

## Slices

The slice devices of the STUDIO view are Cypher Modular instruments, so a PRODUCTION instrument track can play one like any
other Cypher Modular graph, and the same core renders it. A loop is cut in the workbench (SLICE TO TRACK on the LOOPS tab of
the shelf): by grid, or at the hits found in the audio. The track starts with one note per slice in the order of the loop.
Reorder, repeat, shorten and reverse the hits in the SLICE grid, and pitch single steps in its PITCH lane. Moving a marker
changes what a slice sounds like and leaves the notes alone; adding or removing a marker renumbers the notes of the open
module in one undo step. Selected slices can become a drum kit for a drum track (a Strudel text can play it) or a tone for
a note track. The generated track starts at 0 dB and plays at the level of the loop.

The PHOENIX button on the cut strip of the STUDIO workbench analyses the whole cut into partials and builds a Phoenix instrument from it
(a device of Cypher Modular, see [Cypher Modular](cypher-modular.md#instruments-built-from-the-blocks)). The strip shows the root
frequency the analysis found (or that the cut has no clear pitch), the length and the number of partials; PUT ON A TRACK then adds an
instrument track with the new device. A cut of a catalogue file cannot be analysed yet, and the analysis refuses while the store of
Phoenix files is full or another analysis is running. Levels of the shipped sounds were measured and the sounds were heard by the founder on 2026-12-06; a sound
you analyse yourself is not judged.

## Arrangement, piano roll, export

![PRODUCTION view: an arrangement with MIDI clips, a resampled audio track, DRUMS and MUSIC groups and a return; the bass clip open in the piano roll](screens/production-view.png)

**First notes:** double click in the row of an instrument track to add a MIDI clip; the selected clip opens in the
piano roll below, where a double click adds a note. PLAY starts at the start marker, and a click into the empty
arrangement moves that marker, so after a stray click PLAY may start behind the clip. EXPORT writes the master, a WAV
at 48 kHz and 32 bit float, into the `export` folder of the project (`~/cypherdj/werke/projekte/<project>/export/` on a
fresh install); the export dialog adds delivery files next to it (see below). When the export is done, SHOW FOLDER next to the
saved path opens that folder in the file manager.

**Export to.** The export dialog has a row "Export to". By default the files go to the `export` folder of the project. CHOOSE…
opens a folder picker above the dialog; pick any folder below your home folder or on a mounted disk (a folder with a hidden
name in its path is not offered) and the master, the delivery files or the per-track set are written there. Nothing is
replaced, and no copy stays in the project. PROJECT FOLDER goes back to the default. The dialog remembers the folder for all
projects; if it is gone at the next start (an unplugged disk), the row says so and that export goes to the project folder.
The rule that keeps the last three exports tidy applies to the project folder only: in your own folder nothing is ever moved.
SHOW FOLDER opens the chosen folder. On a disk without hard links (FAT, exFAT) the delivery files are copied.

**Piano roll tools:**
- **SNAP** sets the grid for drawing, moving and stretching notes: 1/32, 1/16, 1/8 and 1/4, the triplets 1/16T, 1/8T and
  1/4T, one bar (BAR), or no snapping (OFF). The grid lines follow it, also the fine ones, as long as they are at least
  6 pixels apart.
- **QUANTIZE** (or the Q key) moves the selected notes, or all notes when none is selected, onto the SNAP grid. With
  BAR or OFF it uses 1/16. **STR** is the strength in percent (100 moves a note all the way, 50 half way), **SWING** is
  the swing in percent from 50 (straight) to 75, about 67 gives a triplet feel; it works on the straight grids only.
  Swing changes the stored note positions, it is not the playback swing of the step sequencer rows. A note never
  leaves the clip or its loop. If every note is on the grid already, a message says so and nothing is written.
- **HUMANIZE** shifts the start of the selected notes (or all) by a random amount up to **TIME** percent of a sixteenth
  and their velocity by up to **±VEL** steps. Every click draws a new random shift and acts on the notes as they are now, so clicking twice shifts twice; one undo step takes a click back.
- **SCALE** keeps new notes, vertical moves and the up and down arrow keys in the key of the project (set with KEY or
  FIND): a new note lands on the nearest note of the key, an arrow key moves one step of the key. It is remembered, and
  it does nothing while the project has no key.

A pattern (Strudel) clip that was quantised or humanised counts as hand work afterwards: generating it again from the pattern then asks for `ueberschreiben`.

The agent does the same with the commands `noten_quantisieren` and `noten_humanisieren` of `proj_aendern`.

Notes are drawn in a piano roll with velocity. Tracks can share a variant group (bass A, B, C) where
one click makes one of them audible. Recording takes one of the studio's own channels, including the extra pattern
streams, onto an armed audio track, bit-identical. The WAV export is an offline render by the same core; hosted instruments are frozen first, so the file is
sample-identical to what was heard (residual -200 dBFS, measured 17 October 2026). An offline render measures LUFS, LRA
and true peak per track as it sits in the mix.

The agent has the same projects through its tools: create tracks, write clips and notes, warp, separate stems, automate,
insert and key, comp, bounce, merge, apply presets, mix, start the transport, export. Without a loop bracket the export
takes the whole song.

**Markers.** A strip above the ruler holds named markers: Intro, Drop, Break, whatever the song needs. A click on a
marker puts the start marker there (and jumps there when the transport runs). Shift click makes the stretch from that
marker to the next one the loop and switches it on; for the last marker the stretch ends with the last clip. The export
range follows the loop, so a Shift click on a marker also chooses the export range. A double click on a marker renames
it (Enter keeps the name, Escape leaves it), a drag moves it on the GRID, Delete or the right-click menu removes it.
A double click on the empty strip, or + MARKER in the transport bar (at the start marker), adds one and opens its name.
A project holds up to 64 markers, one per beat. Markers move with inserted and removed time and with the section moves
of the tracker view, and one undo takes the move back. They are labels only: they change nothing in the sound, and the
live container has none. The agent reads them with the project and writes them with `marker_setzen` and `marker_loeschen`.

**Chord lane.** CHORDS in the transport bar, next to + MARKER, shows a row under the ruler with the harmony of the song: the
key or chord that holds from a beat on. A double click on the empty row adds an entry at the snapped beat and opens a text field:
type a chord symbol such as Am7 (the key is derived from the chord) or a key such as A minor; a double click or F2 on a block
rewrites it, a drag moves it on the GRID, Delete removes it (the last one removes the lane). A project holds up to 512
entries, one per beat, in the newer project format only; the live container has none. The lane is part of the project, one
undo step per gesture; the agent writes it with `harmonie_setzen`. A track whose MIDI FX Scale is set to Project key follows the
lane: the scale of that track is the one of the entry in force at the note's beat, and before the first entry the key of the
project (C minor without one). That is stored and sent with the playback now (the head key `harmonie`, only when a track
follows the lane); the engine does not read it yet, so the lane changes nothing you hear until it does.

**Delivery files.** EXPORT opens a dialog. The master (WAV, 48 kHz, 32 bit float) is always written and never changed;
up to four delivery files are made from it with ffmpeg and named like the master with a tag before the extension, for
example `<master>.16bit-44k.wav` or `<master>.320kbps-44k.mp3`. Formats: WAV with 16 bit, 24 bit or 32 bit float, FLAC with
16 or 24 bit, MP3 with 192, 256 or 320 kbit/s constant bit rate, AAC as `.m4a` (128 to 320 kbit/s), OGG Vorbis (128 to
320 kbit/s) and Opus (96 to 256 kbit/s, always 48 kHz). Sample rates are 44.1, 48, 88.2 and 96 kHz (MP3, AAC and OGG: 44.1
or 48 kHz). The conversion uses libsoxr; a 16 bit file gets TPDF dither, which can be switched off, and there is none at 24
bit. The presets are Master only, Release (WAV 16 bit 44.1 kHz), Promo (MP3 320), Release and promo, and Custom. If one
file cannot be written (ffmpeg missing, built without libmp3lame or libsoxr), the master and the other files stay and the
page names the one that failed.

**Loudness target.** The target is either streaming (-14 LUFS and -1 dBTP) or a true peak ceiling of -1 dBTP. It is a
check, not a processor: the master and every delivery file are measured on the file itself, and the page shows the
distance in LU. A true peak above the ceiling is a warning, and a target that could not be measured is marked as not
measured. Nothing is normalised and the mix is never limited to the target.

**Metadata.** The release data of the project (title, artist, album, year, genre, ISRC) is written into the delivery
files and never into the master. The title is the project name unless you set one. WAV carries title, artist, album,
date, genre and ISRC plus a BWF `bext` chunk. FLAC, OGG and Opus add BPM and INITIALKEY, MP3 is ID3v2.3 with TSRC, TBPM and TKEY,
and an `.m4a` carries title, artist, album, genre and year only.
Tempo and key appear only where the format has a place for them, and the key only when the project key is a major or
minor scale. The switch "Write metadata into the delivery files" turns the release tags off; ffmpeg still writes its own
encoder tag.

**Cover art.** A PNG or JPEG image (up to 10 MB, typed in as a path in the dialog) is embedded as the front cover into the
FLAC, MP3, AAC, OGG and Opus files and copied next to the master as `<master>.cover.png` or `.jpg`. A WAV carries no
picture. The cover follows its master into the bin when old exports are tidied.

**One file per track.** The second mode of the dialog writes the mix, every unmuted track alone (a track muted through its group counts as muted) and every fed return
(wet only) as one file each into a new folder of the export folder. With a delivery format (WAV or FLAC, one format, no
MP3) the files of the set are written in that format instead of the float WAV, without tags. It renders offline, so it is
not available while a plugin stage is on. When old exports are tidied, delivery files move to the bin together with their
master and never count as exports.

The agent exports through `proj_export` (with `abgabe`, `ziel` and `ohne_meta`) and `proj_export_spuren`; the release data is
set with `abgabe_meta_setzen` in `proj_aendern`.

Limits:
- Delivery files are WAV, FLAC, MP3, AAC, OGG and Opus. A cover image goes into the FLAC, MP3, AAC, OGG and Opus files and next to the master; a WAV carries no picture inside.
- No loudness normalisation: a target only reports.
- Dither exists at 16 bit only.
- The files of a per-track set do not add up exactly to the mix: each one passes the master chain alone.

## Tracker

The TRACKER view, the fourth one in the header, shows the open production project as tracker rows: one column per
instrument track, one cell per note, the song list as the arrangement. The tracker view is part of the core; only IMPORT MOD is a lab (see [features](features.md), "Labs"). It is not a separate document. What you write
there is in PRODUCTION at once, and the other way round.

- **Keyboard entry.** Click the grid, switch EDIT on (click EDIT or press Escape) and type notes on the two key rows
  (Z S X D C V G B H N J M and Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P). With EDIT off the keys only sound the instrument, and
  the message line says that EDIT is off. Digits type values, Delete clears a cell, Space plays, Ctrl+Z undoes.
- **Linked patterns.** A pattern that repeats in the song is a set of linked clips: an edit in one reaches all of them.
  PRODUCTION marks them with a chain sign. Trimming a clip unlinks it.
- **Effect commands.** Up to four effect columns take commands in the manner of the classic trackers, on a grid of
  ticks per row (6 by default): ARP arpeggio, SLU and SLD slide up and down, GLD glide to note, VIB vibrato, TRM tremolo,
  VSL volume slide, LVL set level, RTG retrigger, PAN pan, OFS sample offset and REV reverse. They are stored as
  commands and unrolled for playback, offline render and MIDI export.
- **Text form.** The agent can read and write a pattern as text through its tools.
- **IMPORT MOD (lab).** Reads a ProTracker module into a new tracker module, samples and patterns included, as one undo step.
  What has no target (later tempo changes, position jumps, pattern loops) is counted in the report, not guessed.
- **TO DJ.** Hands the current section (up to 64 beats) to a SEQ deck, one pattern per instrument track. From there it
  is a SEQ deck like any other and runs in time with the master.
