# cypher-dj in detail

The full list of what cypher-dj does, the instruments and effects of its own, what was measured and the known
limits. The short version is the [README](../README.md). Features marked LAB in the app are experimental and are
listed in [Labs](#labs) at the end of this page.

## What it does

**Play**
- Up to four track decks (places A to D) with a beat grid, eight hot cues, loops, beat jump and quantized jumps (1/4 beat to 4 bars)
- 3-band EQ with kill, filter, channel faders, crossfader, master and headphone cue
- Beat FX on any channel or the master, timed in beats: echo, flanger, phaser, filter, reverb, delay,
  ping pong, trans, roll, slip roll, vinyl brake and spiral
- Sound color FX on each channel's COLOR knob, as on a Pioneer mixer: filter, space, dub echo, sweep, noise
  and crush
- A compressor on every source channel (threshold, ratio, attack, release, makeup and a parallel mix; the knee is fixed
  at 6 dB) with presets and an external sidechain, for example the kick ducking the bass
- A reverb send into Cypher Hall, our own spectral reverb (see below)
- Mix tools in the channel strip: a noise gate on the place strips (the Strudel streams have none) and a utility (balance,
  width, bass mono, DC block, channel swap, phase switches) on the source channels, a three-band multiband compressor on each of the four group buses (automatic make-up per band, so
  compressing a band does not make the mix quieter), an optional look-ahead limiter per bus (off until
  `kanal_limiter_vorhalt_ms` is set in `kern.toml`) and a spectrum analyser of 29 bands, three per octave, for one
  channel or the master
- A DJ view with eight places, A to H, and the loop player, each named by its letter. The key `A - D` / `E - H` shows one half of
  the places; a chip per hidden place shows what it holds and its level. A place is empty or shows the Strudel channels (one place
  only), a SEQ deck or a groove machine (see below); places A to D can also show a track deck or the stems of a module (a fader
  and a mute per stem). The type is switched only while that channel is silent (fader closed, no headphone cue). A track
  place folds to a mini view (position, overview, loop lengths, transport) and leaves its height to the other place of its column
- A fader belongs to its place, not to what the place shows: whatever stands in a place, a track, a SEQ deck, a groove machine or
  the Strudel sum, sounds through the fader of that place; the loop player has a strip of its own. New content on a place starts at
  GAIN 0 dB
- The run (RUN in the head of the DJ view): an arrangement of named parts over all places, written as a line such as
  "A 2x, break 1x, B 3x" or "2x1 1x2 1x3" or clicked together. A part launches groove machine patterns, sets stream patterns and
  turns knobs on its bar; a part named by a number is that pattern on every machine. It holds, stops or starts again at the end;
  AGAIN, NEXT and OUT act on the next bar line. What a part could not start is said, and marked "left out" beside the key
- The main mixer has the strips of the four places shown around a middle column with the master, the headphones, beat FX 1 and 2
  and COLOR. The Strudel channels have their strips inside the Strudel place, next to a SOUND column that picks the instrument of
  bass and melody (Surge XT or any Cypher Modular instrument) and shows its first four knobs; OPEN shows the full panel of that
  instrument in its own window
- **Stems on a track deck**: a track with stems has DRUMS, BASS, VOCALS and OTHER keys on the deck (click mutes or opens), a SOLO
  and a level slider each. A track without stems is separated by itself when it is loaded (on the GPU, about 30 s, needs the workshop) and the
  keys come on under the running deck without a sound: position, grid offset, cues, hot cues and loop stay. MAKE STEMS asks for it by hand, and
  it is the only way for a recording longer than 15 minutes. When the swap is refused, LOAD NOW loads the
  stopped deck again. Stem versions are capped at 40 GB: the ones used longest ago go first, never a track, a cue or a grid
- The loop player: eight tracks of eight cells, always there, beside the places; the controls address a track by its number 1 to 8,
  or one half of the player (tracks 1 to 4 or 5 to 8). A cell holds an audio loop or a one-shot; a click launches it on the next
  point of the launch grid (1/4 beat to four bars) and the cell that was playing on that track ends on the same point. Scene buttons
  start a whole row, a running loop can be re-entered at one of eight slices, and loop sets store the whole player, with the mixer
  of its tracks. Loops come from the library, from a module or stem, from the running loop of a track deck (its EXPORT button), from
  a SEQ deck or from a recording
- **Record from any strip** (LAB): every place strip, the loop player strip and the master have a REC key with a target track (`→L1`
  to `→L8`, chosen from a menu) and PRE or POST for the tap before or behind the fader. REC starts on the next grid point into the
  first free cell of that track and records 1, 2, 4, 8 or 16 bars, or with OPEN until the second press
- **Audio inputs as decks**: a turntable, a synthesizer, a guitar or a microphone on your sound card sits on any place A to H like a
  track. INPUT on the place head lists the devices you set up, by name; the strip, its effects, the master and the loop recording
  work as with any deck, and the body shows the level or `not connected`. New device asks what it is, listens to every free input of
  the card and picks the one you make a sound on; a microphone brings the gate of its channel with it. On a Traktor Kontrol S8 the
  inputs carry the letter from its back, and a switch in the wrong position (PH or LN) is named. The agent can only put an input on
  a place, cue it or record it after you released that device; it can always turn it down. Tried with a drum machine on a line input,
  not yet with a turntable
- **External instruments in time**: a drum machine or a synthesizer with a MIDI cable runs on the studio's clock while it sits on a
  place. RUN starts it on the next bar one and stops it. ALIGN measures how late its sound comes back (put a hit on step 1 of the
  pattern) and the studio then sends that much early; the value can be nudged by hand in milliseconds. A recording of such an
  instrument is moved by the same delay, once. Tried with a Korg Electribe SX, which came back 22 ms late and now lands on the beat
- A SEQ deck has a row `LOOP →` with a target button (`→L1` to `→L8`) and EXPORT, which renders the patterns that play into a cell
  of that track. One pass is as long as the least common multiple of the pattern lengths and the bar; more than 60 seconds, a deck
  with no pattern that plays and a pattern on a hosted instrument (Surge XT, a plugin) are refused, because the export renders a
  reduced copy of the project offline. The loop player plays into its own strip
- **Beat and bass from audio:** the BEAT key of a track deck (or "Drum pattern" in the menu of a loop cell) writes what it hears.
  Into a SEQ deck it writes the drum pattern and, beside it, the bass line as a muted pattern `bass` on the neuro synth, to change
  and play on any instrument. A bass whose notes cannot be told apart for certain is not written, and the page says so: a line that
  slides from note to note, or one that is different in every pass. Checked on rendered loops with known notes, not yet on records
- A channel strip per loop track, opened with STRIP: three-band EQ with kill, a COLOR knob, a HALL and a DLY (delay) send that
  stay inside the player's channel, the keys 1 2 3 for Beat FX 1, Beat FX 2 and FX 3, and one effect slot (for example Remix or Crunch)
- Cypher Remix as FX3: a beat-synchronous remix station (build-up and break-down effects, a three-band isolator, a
  pad with roll and drum voices, a release lever) in its own window. Key 3 on a channel strip sends that channel
  through it, key 3 on the master sends all of them; the agent drives the same knobs
- SEQ, a pattern sequencer as a kind of place. A deck holds several patterns that play together; a pattern plays one
  instrument (a Cypher Modular instrument, a drum kit or the RB-338) and holds the lanes you add: note lanes (click a
  step, drag for velocity or length, wheel for pitch), value lanes (one knob value per step) and curve lanes (draw
  points or pick a shape such as sine, ramp or seeded random steps) on any knob of the instrument. Each lane has its
  own grid (4, 8, 16 or 32 per bar) and may have a shorter length, so it shifts against the notes. Two quick presses
  remove a value or a point. A pattern is an ordinary MIDI clip with envelopes, so PRODUCTION opens the same data in
  its piano roll. The agent writes a whole pattern in one call as text with the `seq` tool and reads the same text back
- SEQ scenes: the SCENES strip in the header stores up to eight pictures of which patterns play across all SEQ decks (SAVE, then a
  number). A click on a number switches the whole picture on the next bar line; with the transport stopped it switches at once
- A module from the workbench becomes a SEQ deck with one click (TO SEQ DECK in the workbench, or LOAD MODULE in the place): one
  pattern per instrument track with the same instrument, notes and knob values. Effects, sends and the key stay behind and the
  page says what was left out. It is one undo step.
- Up to eight [Strudel](https://strudel.cc) pattern streams: DRUMS, BASS and MELODY are always there, and the + STREAM
  picker adds up to five more (S5, S6, S7, S9, S10; see Extra pattern streams below). Strudel runs as its own
  process; the core plays the resulting events at the sample
- **Large Strudel view**: the `⤢` button of the Strudel place (Esc closes it) opens one column per stream with an editor for
  the pattern, a state word per stream, `PLAY ⏎` per column and a strip of the events of one bar under the action row. The sound
  (a sample kit or Surge XT) sits right of the column. A draft survives closing with Esc. `PLAY ALL CHANGED` sends every changed
  pattern at once and all of them land on the same bar, the next possible one; if one pattern is broken, nothing changes and the
  message names the stream. Each stream keeps its saved patterns, and replacing text that was not played asks first. Seen on a
  test instance at 1920 by 1080: three columns of equal width, the action rows and the event strips (64 pixels high) on one line, the
  line that names the landing bar gone once the pattern has landed, and the kit sound chips for a stream that plays a sample kit. A
  refused pattern answers with an English sentence (`Line 2: ...`)
- **Device dock of the DJ and live places**: cards for MASTER, RB-338, Cypher Modular instruments and Surge XT, up to eight knobs a
  card; a Surge XT card shows eight macro knobs, `M1` to `M8`, read through the parameters of the plugin. Questions in the dock and in
  other page modules (delete, replace, discard) use one dialog that the page draws instead of the browser's own, with CANCEL and a
  confirm button that carries the action (DELETE, REPLACE, OVERWRITE, REMOVE, MOVE, OPEN) or reads OK. Seen
  at a test instance: the MASTER, RB-338, Cypher Modular and Surge XT cards and the delete dialog of a card. The other modules were tested
  only. The live dock has no undo, and the card of the FDN effect shows four of its six knobs (no MIX)
- Real instruments: Surge XT hosted in Carla, played by the patterns
- One clock: decks, the loop player, patterns and effects are scheduled on the same sample counter in the core
- Multi-core audio: the real-time core keeps its one sample clock but no longer does everything on one thread. A DJ
  channel strip whose input is silent and whose effects are idle skips its DSP, with bit-equal output. In an
  arrangement the return Halls 2 to 8 are computed on up to seven worker threads, each pinned to its own physical core
  (`hall_faeden` and `hall_cpus` in `kern.toml`); a Hall that is not ready at its deadline is computed in the callback
  instead, and after repeated late blocks the pool switches itself off with the same sound and tries again after a back-off. `djk-start` gives the core
  four physical cores by default (`CYPHERDJ_KERN_KERNE`) and the remaining ones to stem separation
- Live master tempo from 60 to 200 BPM, ramped over a bar: the decks and the loop player (key-locked,
  pitch kept), the pattern channels and recordings follow it
- Ableton Link (the `LINK` button in the top bar): every Link program on the network plays at the studio's tempo with its
  bar one on the studio's bar one. The studio leads: a tempo change made in another Link program is overwritten and never
  reaches the studio. It runs in a small program of its own, off at every start until switched on, and the button shows the
  number of other participants
- MIDI clock (the `CLOCK` button): 24 ticks per beat on the port `cypherdj-kern:clock`, derived from the studio's tempo map
  (a tempo ramp is followed); switching on starts a connected device on the next bar one, switching off stops it. The port
  is connected to a device with the audio server's patchbay, for example `pw-link`
- Notes to hardware: a synthesizer or drum machine that was set up with New device and has its MIDI cable is in the instrument
  list of a track under `Hardware`. A SEQ pattern, a track of a groove machine's free box, a jam track or a production track then
  plays it: notes with velocity and length, the keys of a MIDI keyboard, eight knobs as controller values (cutoff, resonance,
  EG int, glide, EG time, FX send, pan, level: controller 74, 71, 79, 5, 75, 91, 10, 7, or your own numbers), program and bank
  with the pattern, transpose, channel and an offset in milliseconds. The notes leave as early as ALIGN measured, so the sound
  comes back on the beat. Stop, mute and solo (buttons, scenes and automation lanes), a removed track and ending the studio send
  note off. The sound arrives on the input the device sits on: set level, EQ and effects there, because the fader, pan, inserts
  and sends of the track do not reach the hardware. The panel says on which place it comes back, and warns when the device sits
  on none. An export of a project with such a track says that it cannot render hardware and asks you to record it onto an audio
  track first

**See the sound**
- An oscilloscope with afterglow and a stereo picture on the instrument page, on the instrument panel of a production track and in
  every groove machine (in the large view and behind the WAVE key of the DJ view), with the measured samples of the running sound
- The measured spectrum behind the channel EQ, before and after the insert EQ, and behind the filter curve of a synth panel
- Saturator and clipper show the measured input running on their curve, with the waveform before and after
- Beat FX show the repeats, gates and sweeps they compute, on the beat grid, over the measured level of the channel
- Compressor, limiter and multiband show the peaks and the gain reduction of the last 8 seconds
- Two points can be heard at once; a picture that waits says which two are live and takes over on a click. A kick or another struck
  sound stands on its attack until the next one and carries no note. The agent reads the same numbers with `oszilloskop` (argument `tap`)

![A clipper with the measured input on its curve and the waveform before and after](screens/live-clipper.png)

**Breed presets**
- BREED in the PRESETS section makes new presets from the ones you kept on the listening bench: for a Cypher Modular instrument,
  a drum kit, an effect (Cypher EQ, Comp, Saturation and the effect graphs; Cypher Hall has no preview and is left out) and Surge XT
- With eight or more kept presets two are crossed. An effect with fewer is varied from one of them, and the page, the draft and the
  agent say so. A child that is broken or too close to a sound that exists is left out
- The children go on the listening bench as drafts; only your key 1 puts one into the library. On the bench an effect plays on a
  material that fits it, and **D** switches between dry and through the effect without stopping the loop
- A rating of one to five stars on every preset, with a filter
- BREED of Surge XT presets needs Surge XT as a CLAP plugin (see [INSTALL.md](../INSTALL.md#6-instruments-optional))

![The listening bench with a bred draft](screens/preset-breeding.png)

**Prepare**
- Set up once with `cypher-dj workshop` (about 450 MB to download, 1.3 GB of disk, no root, no GPU). It reads MP3, FLAC, WAV,
  AIFF, M4A and OGG; a 5 minute track takes about 90 s on a desktop CPU and about 150 MB of disk
- A workshop that reads a track once: loudness, key, tempo map and beat grid, then renders it to the set
  tempo so it is ready to play. The grid is snapped to the kick transients where they can be measured
  cleanly. On the two tracks checked against Ableton Live's warp markers (both measured against the same detected
  kick onsets), the median offset is about 1 ms. The spread from beat to beat is larger, and tracks that cannot be
  measured cleanly keep the raw grid
- Hot cues, bar one and a corrected grid are set on the deck and stay with the track
- A library with sets that can be prepared ahead of time
- A collection.nml file of another DJ program comes along: drop it on the browser or choose it with IMPORT, read the one line about what is in it, TAKE IN. Playlists and 4 and 5 star tracks become collections, keys and short comments fill empty tags, cues and loops land on the pads when a track is prepared and loaded. Tracks are found by file name, size and length, so paths from another system do not matter. Nothing set in the studio is overwritten, and reading the file again adds only what is new
- The library sits at the bottom of the DJ view. The arrow button or the key L folds it open or shut; the big browser (the expand button or the key G) shows the table with the LOAD A, B, C and D buttons that put a track on a deck
- The BROWSER button (or the key B) opens a drawer with eight sections: THIS PROJECT, PROJECTS, LIBRARY, INSTRUMENTS AND EFFECTS, PRESETS,
  KITS, BOXES and COLLECTIONS. Files dropped on it are imported; a dropped folder is refused, ADD FOLDER takes a folder
- A media library browser for tracks, loops and one-shot samples: folder tree, full-text search, filters
  for key (with harmonic neighbours), BPM and energy, a waveform per item, headphone preview, and loops
  straight into a loop player cell
- Loop previews start on the next bar line of the running master clock, so you hear a loop in time before you load it
- A swap button on every loop row replaces the audio of the loop that plays in a loop player track, without a gap, and the new loop continues in the same place of the bar; the swap mode keeps it going while you step through the list with the arrow keys
  ![The library panel with the LIBRARY HEALTH report: groups of duplicate files and the counts of versions, broken files, missing details and excluded items](screens/library-health.png)
- Key and energy analysis for the whole library, with BPM filled in where it was missing

**Produce** (since October 2026)
- A PRODUCTION view next to DJ and STUDIO: arrangement with a timeline, library browser, detail area for the selected
  clip, transport bar
- Named markers on the timeline of the PRODUCTION view (up to 64 per project): a click jumps the start marker there, Shift
  click loops from the marker to the next one (and so chooses the export range), double click renames, drag moves on
  the grid. The agent reads and writes them with the project
- A production sheet in the project for a track that is built in passes: genre, parts with their leading voice, open points and your
  sentences. The flag SHEET at the right end of the marker strip lists it, a click on a part jumps there. The agent writes it
- A chord lane row under the ruler of the PRODUCTION view (CHORDS next to + MARKER, up to 512 entries): chord symbols or keys
  from a beat on, edited by double click, drag and Delete. A track whose MIDI FX Scale is Project key follows it, for clip notes
  and played keys. The lane is stored, sent with the playback and read by the engine. The agent writes it with the project
- Up to 128 tracks, 16 group tracks and 8 returns; every track goes to the production master or into a group, and groups
  can sit inside groups (a DRUMS group holding KICK, PERC and HATS groups, each with its own inserts, fader and sends)
- Audio tracks: drag a sample from the library onto a track; clips snap to the grid and can be moved, trimmed, split,
  duplicated, faded and looped inside their length. The C button in the head of an audio track opens the content lane: beats,
  bars, key, chords and tuning of the audio, with corrections; the agent reads and corrects it with the `inhalt` tool
- **Edit tools**: an EDIT toolbar and a context menu split, glue, duplicate, copy, cut, paste and delete audio and MIDI
  clips, with the usual shortcuts (Ctrl+E, Ctrl+J, Ctrl+D, Ctrl+C, Ctrl+X, Ctrl+V, Del); paste also lands on another
  track
- **Warp**: an audio clip follows the project tempo. The warp markers come from the workshop's beat grid or the
  library BPM, and can be set, moved and deleted by hand in a sample editor (double or halve the tempo, set
  bar one here, warp from here, take the project tempo from the clip). Four modes: RE-PITCH (varispeed), COMPLEX and
  TONES (time-stretched with Bungee, pitch kept) and BEATS (slices at the grid or at the transients). Transpose from
  -12 to +24 semitones and detune by ±50 cents work in the COMPLEX and TONES modes only. TARGET decides where the grid beat falls on
  a hit: As in the material plays the markers as stored, On the hit snaps every marker to the attack next to it. Quantize Audio pulls
  the transients onto a 1/16 grid
- **Stems**: Separate Stems in a clip's menu splits it with BS-RoFormer on the GPU (htdemucs on the CPU when there is none, four stems) into drums, bass, other and vocals,
  plus guitar and piano when they carry signal (an empty stem is folded into other). Four to six tracks appear under the
  clip in a group, beat-exact, and the original is muted; one undo step takes it all back. The run shows its progress
  and can be cancelled. Without a CUDA GPU it runs on the CPU with htdemucs (four stems, slow: about 30 s per minute of audio); the menu says so
- **Note editor** for single-voice audio clips (a vocal, a lead, a bass line): Detect Notes finds the notes and shows
  them over the clip. Drag a note up or down to change its pitch (up to 24 semitones), drag it sideways to move it in
  time, or drag an edge to stretch it; time snaps to 1/16 of the clip grid, Alt frees it. A neighbour that touched the
  moved edge follows it, and a stretch beyond 0.25 to 4 times is refused. The context menu quantises the starts to
  1/16 and snaps the pitch to the project key or to semitones, both with a strength from 0 to 100 percent. Vibrato and
  drift of a note can be set from 0 to 400 percent of what was sung (100 leaves it as sung), and "Flatten vibrato" and
  "Flatten drift" set them to 0. Every gesture is one undo step, the clip plays the edit once it is rendered, and
  untouched parts stay bit-identical. The render measures each edited note in the result (a note too short or unvoiced has no entry) and reports how far it lands
  from its target pitch in cents; the agent reads this and the time and pitch offsets of each note with `proj_noten`
  and edits with `audio_noten_aendern` and `audio_noten_raster`
- Instrument tracks with the built-in RB-338, a Cypher Modular graph (up to 32 such tracks), a one-shot kit or Surge XT
  (two hosted slots; the patch is chosen from the Surge library and stored in the project); notes are drawn in a
  piano roll with velocity
- **Piano roll tools**: SNAP grids from 1/32 to a bar, with triplets; QUANTIZE onto the chosen grid with strength and
  swing; HUMANIZE for start and velocity with a new random shift per click; SCALE keeps drawn and moved notes in the
  key of the project. The agent has the same tools as the commands `noten_quantisieren` and `noten_humanisieren`
- **Instrument racks**: several instruments on one track with key and velocity zones and a chain selector, four macro
  knobs that drive parameters across the members, and stored variations of the macro settings
- Recording: arm audio tracks for an external input or one of the studio's own channels, and instrument tracks for
  MIDI in. Count-in, punch in and out, overdub, input monitoring, and takes placed with the latency compensated.
  Every pass is kept as a take
- **Takes and comping**: each take is its own lane under the track; drag a range on a take lane to comp it into the
  track with seam fades, and audition a single take. Instrument tracks have takes too: a MIDI recording with the loop on
  keeps every loop pass as a take lane
- **Routing**: group tracks that fold in the arrangement (Ctrl+G groups the selected tracks), a routing matrix
  for outputs, sends and sidechain keys, and resampling of any track, group, return or the master into a new audio
  track
- **Automation**: lanes per track for fader, pan, mute, solo and four RB-338 parameters, and lanes on the parameters
  of insert stages, on the four rack macros and on the knobs of a Cypher Modular track (up to 64), drawn with points or recorded
  from the hand (touch, latch or write). Grabbing a track's fader, pan, mute or solo by hand overrides its lane, which the
  page shows until the override is ended. Clips carry envelopes of their own (gain, transpose, relative track volume
  and pan). Groups, returns and the master have rows of their own for the parameters of their insert stages, and a
  return also for its fader. A track can automate the level of an existing send into a return as well (dB, tracks only,
  not groups; evaluated once per audio block, so a step is smoothed over up to 21 ms); a send lane is not grabbed by hand
- **Modulators**: an LFO with five shapes (sine, triangle, saw, square, random), tempo synced in bars and beats or free in
  Hz, or an envelope follower that follows the level of another track (attack, release and sensitivity; the pad ducks with
  each kick), that swings a target around its base value: a track fader, a track pan, a return fader, a knob of a Cypher
  Modular track, a send level, a parameter of an insert stage, a rack macro or a parameter of a plugin. Depth is set in the unit of the target (dB, pan units, a fraction of the knob), bipolar or unipolar, with a phase
  and a smoothing time so square and random steps do not click. The offset is added on top of whatever the target plays
  (value, lane, your hand), so turning the knob moves the centre while the sweep keeps running. Modulators run while the
  transport stands and are rendered the same way in the export; the faces of the compressor, saturator and limiter draw a
  ring on a modulated knob. Up to 16 modulators with 8 targets each per project; set them with "+ Mod" in the lane row of a
  track head, with "Mod" in an insert's popover and in the parameter rows of a plugin, or by the agent. The live value shows as a ring around the knob and a second marker on the fader and pan, and the agent reads it with `proj_auto` and a `mod_id`
- **MIDI FX**: a chain on an instrument track between notes and instrument, in a section titled MIDI FX below the device
  of the instrument window (closed by default, a mark on its head shows that a stage is on): arpeggiator (seven patterns, rates 1/2 to 1/32 with triplets on the project grid or free in Hz, 1 to 4 octaves, gate),
  and chord, scale, velocity (curve, fixed, random), chance and groove, in the order chord, scale, arp, velocity, chance, groove,
  with a seed that makes the random parts repeat. Groove is the last stage: Swing from 50 to 75 percent on a grid of 1/8 or 1/16,
  and Humanise from 0 to 20 ms (notes only move late). Tracks of a groove machine carry no MIDI FX. Clip notes, played keys and the agent's notes all go through it, the export renders it
  like the playback, and a recording keeps what you played. The agent reads per track how many notes went in and out
- **Inserts**: up to five stages per strip on a track, a group, a return and the production master, taken from a pool
  of our own devices: compressors (with a Glue mode), EQs, a saturator, a limiter, a utility (stereo width 0 to 4 and bass mono), a
  gate, a multiband compressor, a transient shaper, an imager and a Cypher Modular effect graph as a stage, with a tempo-synced
  delay return shipped as an example; the insert menu also offers Glue, Clipper and De-esser entries. Pre or post fader sends, a gain reduction readout
  per stage, delay compensation across tracks and groups, and a rack of four macro knobs per strip (up to 16 mappings
  per strip)
- **Third-party plugins** (VST3 and LV2, Linux builds; Windows plugins through yabridge and Wine): a plugin is an
  insert stage on any strip or the instrument of a track. Each plugin runs in its own host process, so a crashing or
  hung plugin makes its strip play dry (time-aligned, with a fade) instead of stopping the music. A crash-proof scan
  builds the plugin list (a plugin that crashes or hangs in the scan is listed as blocked, with its reason), the
  plugin's own window opens on the desktop, its state is stored in the project, and its latency is measured and
  compensated like that of our own devices. A project with an active plugin stage is exported in real time through the
  production master. The agent can list, insert, bypass and set the parameters of plugins; the scan and the plugin
  window stay with the human
- **Plugin parameters on lanes, knobs and a sidechain** (third-party effect plugins): any parameter of a plugin stage can
  be drawn as an automation lane in PRODUCTION (up to 16 per plugin stage, played at 50 Hz, so it is accurate to about
  10 ms, not to the sample). Up to 16 parameters of a plugin stage sit on controller knobs: the MIDI button on a
  parameter row picks the parameter, you move a knob or fader on any MIDI controller, and the assignment is stored in
  the project and the controller binding. A plugin with a sidechain input (four audio inputs, for example a
  compressor with an external key) takes a key from any track, group, return or deck, with the delay compensated like
  that of our own compressor. A VST3 bundle with several plugins lists every plugin as its own entry; they load through
  a small shim module that the install builds
- **Master meter (PRODUCTION)**: the transport bar shows the master output while it plays: momentary and short-term
  loudness, integrated loudness since RESET or since PLAY (with the distance to the export's loudness target), the
  highest true peak since RESET with an OVER mark against the target's ceiling (0 dBTP without one), and stereo
  correlation. It is measured from the output as heard, ten times a second, in the page server, not in the audio
  engine. A click on the correlation value opens a vectorscope of the output. The ANALYZE button in front of the meter opens the
  analysis window (see below). A/B switches every stage of the
  production master off and on while the music plays. Both versions are measured once from an offline render of the
  loop range, and the louder one is turned down by the difference, so the comparison is at the same loudness. It is
  matched for that range, bypasses all master stages together, and is refused with a plugin stage or a fader lane on
  the master
- **Sidechain**: a compressor stage, a multiband stage or an EQ stage with dynamic bands can be keyed (KEY button on the stage, or the agent's tools) by another track, a group, a
  return or a DJ deck; keys that would form a cycle or arrive too late are refused with a reason. One command sets up
  Duck by Kick
- **Sends and returns**: eight returns, each with one send per track or group and an optional Cypher Hall
- **MIDI import**: a Standard MIDI file (format 0 or 1) becomes one track with one MIDI clip per MIDI track and
  channel, with tempo and a preview before anything changes. The whole import is one undo step
- **Pattern to clip**: a [Strudel](https://strudel.cc) pattern written under the piano roll becomes an ordinary MIDI
  clip with notes and clip envelopes; nothing of Strudel runs at playback time. Generating again refuses to overwrite
  hand edits unless asked to
- **Merge and bounce**: merge two or more tracks into one new audio track, or bounce a track in place, to a new track
  or as a copy to paste, by an offline render of the same core. Tracks with insert stages are refused
- **Presets**: a browser for presets of our own devices (956 factory presets, your own, collections) with names from
  a closed vocabulary; drag one onto a track, a stage or a strip
- Tempo, loop range and metronome; the time signature of the project (2/4 to 12/4: bar counter, beat dots, ramps over bars and pattern starts count in that meter, and so do the metronome accent, the count-in, the arrangement quantize, loop REC lengths and the conductor's plans); per track volume, pan, mute, solo and a meter
- **Tempo map**: a project can carry a tempo map of steps and ramps at chosen beats (at most 31 entries, 60 to 200 BPM), set on a
  tempo lane above the ruler (drag, double click for the number) or by the agent. Playback and export follow it; freeze, bounce,
  resample, merge and recording run under it, and the MIDI export writes every entry while the MIDI import reads them back. Moving
  the tempo control by hand overrides the map until it is switched on again. More in [production](production.md)
- Projects are folders with a JSON file; every change is one undo step, and the undo history survives a restart
- Variants: tracks can share a group (say bass A, B, C); one click in the transport bar makes one of them audible
  and mutes the others, as a single undo step
- Per-track loudness: an offline render measures integrated LUFS, LRA and true peak of every track as it sits in the
  mix (mute and solo count as in the mix); the tracks add up to the export within 0.1 LU
- Stop Cypher hands the arrangement over instead of stopping it: what plays keeps playing, Cypher stops acting, and a
  start of Cypher's that is still waiting for its bar is dropped
- Export as an offline render by the same core that plays live. Hosted instrument tracks are frozen first, so the
  file matches what was heard (see [Measured](#measured)). Without a loop bracket the export takes the whole song.
  The master is always written: WAV, 48 kHz, 32 bit float
- Delivery files next to the master, made from it with ffmpeg: WAV (16 bit, 24 bit or 32 bit float), FLAC (16 or 24
  bit), MP3 (192, 256 or 320 kbit/s constant bit rate), AAC as `.m4a` (128, 192, 256 or 320 kbit/s), OGG Vorbis (128 to
  320 kbit/s) or Opus (96 to 256 kbit/s, always 48 kHz), at 44.1, 48, 88.2 or 96 kHz (MP3, AAC and OGG at 44.1 or 48 kHz).
  Up to four files per export. Sample rate conversion uses libsoxr, and a 16 bit file gets TPDF dither (or none, your choice)
- A loudness target (streaming: -14 LUFS and -1 dBTP, or a true peak ceiling alone) is a check on the master and on every
  delivery file, each measured on the file itself. Nothing is normalised: a true peak above the ceiling is a warning,
  the distance in LU is information
- An export that fails says why next to the EXPORT key, in one sentence that stays until the next export. When the master is
  written but a delivery file or the cover copy is missing, a message that stays names it with the reason.
- Release metadata of the project (title, artist, album, year, genre, ISRC) goes into the delivery files, never into
  the master: WAV tags plus a BWF `bext` chunk, FLAC also with BPM and key, MP3 as ID3v2.3 with TSRC, TBPM and TKEY. Key
  and tempo are written only where the format has a place for them and the project key is a major or minor scale. A
  switch in the export dialog (`ohne_meta` for the agent) leaves the release tags out; ffmpeg still writes its own
  encoder tag. OGG and Opus carry the same Vorbis comments as FLAC (including ISRC, BPM and key); an `.m4a` carries the
  standard tags only (title, artist, album, genre, year)
- Cover art: the project can carry a cover image (PNG or JPEG, up to 10 MB, a path in the metadata) or a single export
  names one (`cover` for the agent, which wins). It is embedded as the front cover into the FLAC, MP3, AAC, OGG and Opus
  files and copied next to the master as `<master>.cover.png` or `.jpg`; a WAV carries no picture inside. A cover file that
  has gone or is no image refuses the export before anything renders; `ohne_meta` leaves the project cover out
- The EXPORT dialog offers presets (Master only, Release: WAV 16 bit 44.1 kHz, Promo: MP3 320, Release and promo, Custom),
  the loudness target and the metadata. A second mode writes the mix and every track as one file each, in WAV or FLAC at
  the chosen depth and rate, with no tags. Delivery files move to the bin together with their master when old exports
  are tidied, and never count as exports
- The EXPORT dialog has an "Export to" row: any folder below your home folder or on a mounted disk instead of the
  export folder of the project (`ordner` for the agent), remembered between exports; SHOW FOLDER opens it
- The agent builds and edits the same projects through its own tools (create tracks, write clips and notes, warp,
  separate stems, automate, insert and key, comp, bounce, mix, start the transport, export). `proj_export` takes
  `abgabe`, `ziel` and `ohne_meta`, and `proj_export_spuren` writes the per-track set

![PRODUCTION view: a song split into stems, with the warp editor](screens/production-warp-stems.png)

**Out of the studio**
- REC MIX in the top bar writes the master mix to a WAV file, with a journal of the set beside it.
  TO PROJECT turns a finished recording into a production project: stream patterns become MIDI clips, groove machines are rebuilt
  from the boxes that played, faders, sends and knobs become automation. Stream EQ and filter and effect and deck events are not
  carried over, and the project keeps one tempo; the answer names what is missing. A set that is longer than a project holds is
  converted up to the bar that fits. In HISTORY, `8 MIN TRACK` turns a part of a recording into a project of its own, with the
  recording of that stretch muted as a track `LIVE`
- The BROADCAST page sends the master to Icecast and Shoutcast servers as MP3, AAC or Opus, with the title of the running deck, the
  listener count, reconnects and a history. A card controls OBS next to it: stream, recording and scene. The agent may start a
  broadcast only where you switched that on. Tested against a real Icecast server for two hours
- The CDJ page writes a USB stick for CDJ players: playlists, cue and memory points, beat grid, waveforms, cover art and the audio
  files. A plan shows what the next export adds, changes and removes before anything is written, and a stick written by other
  software is never touched. Up to 2500 tracks per stick. Two independent readers agree with what we write; it has not been tried in
  a real player
- Finished tracks leave as delivery files with tags and cover art, see the export under Produce

**Measure before it is loud**
- A native headphone previewer, separate from the browser, which only draws
- The core measures every deck behind its closed fader: band energy, loudness, and overlap in the
  sub-bass with what is already playing
- Listening first is a habit, not a lock: the skill `djk-live` tells the agent to pre-listen and to open a strip as a ramp. The
  studio itself forces a ramp only for a raise of more than 6 dB on the master, a bus fader or a loop player, stem or machine channel

**Let an agent play along**
- "The hand": an [MCP](https://modelcontextprotocol.io) server with tools to load, cue, loop, set EQ and
  effects, write patterns and play instruments
- Some controls stay human-only: the headphone level, the AUTO switch, releasing Stop Cypher,
  proposals, MIDI learn, pairing and the plugin scan. Every other mixer control (crossfader, master, bus faders, effect
  routing) may be turned by the agent; a raise of the master, a bus fader or a loop player, stem or machine channel by
  more than 6 dB has to be a ramp of at least one bar
- Any move by hand overrides the agent, and a stop control halts it
- Pattern swarm (`schwarm`): up to eight voices on one to four streams drift around a leader stream, usually the human's drums. Every
  few bars each voice makes at most one small move by three rules: do not strike where others strike, keep the distance to the leader
  hits that its home pattern has, stay near home (as far as `ferne` allows). The human's word steers it (`dichte`, `ferne`, `unruhe`;
  `heim` keeps what plays, `zurueck` goes back up to 32 generations); it never writes over a stream someone else wrote to, and
  `stille` or a stop control ends it. The rhythm wanders; with `tonart` and a voice `tonweite` the tones wander too, independent of the rhythm (a melody keeps `unruhe: 0` and wanders in tones only, a bass keeps its root on the first hit)
- The swarm on two knobs: the SWARM row of the Strudel deck has MENGE (amount) and WEITE (width). Turning MENGE up starts four
  percussion voices on a free stream by itself; they never strike on the kick, fill only free steps, get thinner when your patterns get
  denser and move into a gap that opens; WEITE lets them wander further from home. Closed, nothing sounds, and after 32 bars it ends. A stop (Stop Cypher, the AI's stop) leaves the last hits looping; closing MENGE silences them.
  Both knobs can be learned on a controller (`modul/schwarm/menge`, `modul/schwarm/weite`); the hand has `schwarm {aktion: knopf}`
- Channel behaviour (`verhalten`): a layer over the Strudel streams. Each stream gets a role (`anker`, `folgt`, `frei`, `aus`), and one knob, `kopplung`, says how tightly the followers lock to the anchors (the kick stream); a ride moves the knob over 1 to 64 bars, to lock in over an intro or fall apart over an outro. The pattern of a stream stays the base and comes back when the stream or the whole layer is switched off (a switch per stream and a main switch, settings kept). The unrest stays on the 16th grid, never free shifts. Page, hand tool and learned controller knobs drive it; `stille` and a stop control end it
- Live scenes (`szene`): a snapshot of the live sound (patterns with their phase, stream labels, controls, graphs, FX,
  Surge states, running loop tracks and the groove machines with their patterns, what runs, their knobs and strips) that comes back
  from the next bar, with the state before saved as `_vor_laden` so a restore can be undone. What already lies and runs as saved
  keeps running, patterns change on the next downbeat, and a sounding place never gets another machine. Stored setups (`aufbau`)
  add the tempo, the container faders and the graphs of the Cypher Modular streams, live outside any project and rebuild the studio
  over 2 bars, also after a core restart
- A live harmony lane (`harmonie`): one repeating chord sequence such as `Am7 Dm7 G7 Cmaj7` that the Strudel streams follow.
  In a pattern, `.harm(octave)` plays scale degrees of the lane key and `.akkordton(octave)` the tones of the lane chord, so
  bass, pad and melody stay in one key. A change is one call and every stream lands on the same downbeat; the studio status
  counts the planned notes that lie outside the lane per stream
- Timed moves and arcs: a `spur` switches patterns of any pattern stream at a bar, launches groove machine patterns and turns
  machine knobs at a named bar, and Strudel patterns fade with `.rein(n)` and `.raus(n)`. A move can be prepared (`prepare: true`),
  checked and stored under a name, and fired later by that name, also after a restart of the page server. A second launch that
  replaces a waiting one says which, and `stille {alles: true}` also ends the agent's running moves. A pattern that does not evaluate
  is refused before anything starts, with the line. `bogen` compiles layers with entry and exit bars, fades and one break and drop into one such
  track, and `warte` can wait until a track is a number of bars before its end
- A visible plan with NOT: the agent lays the next blocks of a set in advance (tool `fahrplan`), and the top of the page shows the
  next step as one sentence with its countdown and the three after it. NOT swaps that step for its spare, without one it drops it;
  silence means yes. NOT can be learned on a controller key. Stop Cypher, silence, a stopped clock or a restart hold the plan, and
  nothing starts again on its own. The line is there only while the agent has a plan; a running plan
  that stays empty ends by itself
- `mischung` listens to the master for a few bars and compares it with a rough curve for a genre (techno, house, deep house,
  dub, techstep, minimal). `stimme` turns phrase WAV files into a sliced voice loop on a channel. Every stream can carry a
  short label, shown on the channel strip row of the Strudel place with a level meter, a blink and the running arc
- In the conductor process, autonomy levels from 0 (observe only) to 3 (everything on its own). The
  default is 1: the agent loads, auditions and generates on its own, turns down its own track, and every other plan becomes a
  proposal you accept or reject. Level 2 behaves like level 1 for now. The start level is `autonomie_start` in `leitstand.toml`; no MCP tool sets it
- A skill for Claude Code in [`skills/djk-live/`](../skills/djk-live/SKILL.md) that teaches an agent how to play
  *with* a human: think about what a move does before making it, crossfade instead of swapping, one change
  every 8 bars and announce it first. A second skill, [`skills/track-analysis/`](../skills/track-analysis/SKILL.md), teaches how
  to measure a track's tempo, grid and phase and cut it into loops and one-shots that close cleanly. A third,
  [`skills/djk-production/`](../skills/djk-production/SKILL.md), is the working loop for building a track in the arrangement: read,
  change with one command list, play, measure, correct. A fourth, [`skills/djk-craft/`](../skills/djk-craft/SKILL.md), is the
  musical craft: cards genre by genre, drums and percussion, bass, chords and melody, hypnotic sequences,
  arrangement, motion over minutes, sound and mix. The Strudel patterns among them play in a jam track as written (all
  of them are checked by `djk/tools/craft/check_cards.mjs` with the same evaluator a jam track uses). A fifth,
  [`skills/djk-jam/`](../skills/djk-jam/SKILL.md), teaches how to make music with a human in a workbench module of up to eight
  tracks, so that the result can become a song. A sixth, [`skills/djk-measure/`](../skills/djk-measure/SKILL.md), tells the agent
  which measuring tool answers which question before it says how something sounds. A seventh,
  [`skills/djk-set/`](../skills/djk-set/SKILL.md), covers the work around a set: the media library and its care, preparing tracks,
  USB sticks for CDJ players and broadcasting the master. An eighth, [`skills/djk-release/`](../skills/djk-release/SKILL.md), hands
  a finished track out: loudness, delivery files, tags and cover. [`skills/djk-stage/`](../skills/djk-stage/SKILL.md) steers the
  visual stage cypher-vision, if it is installed. Copy a folder into the
  skills folder of Claude Code (`.claude/skills` in your home directory) to use it
- A ready profile for [Hermes Agent](../hermes/README.md), `music`: the studio skills, a short operating manual for the model and
  the studio's MCP server in one install command. It has no shell and no file access; the studio is its whole workplace. The
  model is your choice

## Own instruments and effects

Written in Rust as DSP libraries, measured against references before they went in. Cypher EQ, Cypher Hall,
Cypher Comp and Cypher Saturation also ship as VST3 plugins (built with nih-plug), and so do RB-338, Cypher Modular and Cypher Labor:

- **Cypher EQ**: a parametric 8-band EQ (a filter bank of state-variable filters, 2x oversampled) whose
  curves follow the analog target curve up to 20 kHz within 0.27 dB, where a plain bilinear design is
  off by several dB near the top
  In the production core the EQ stage is also EQ Pro: a bell or shelf band can be dynamic (it cuts or boosts only above or
  below a threshold, up to a range, with attack and release per stage; in a key mode it listens to another track, a group,
  a return or a DJ input through the KEY button, so a bass shelf can duck only while the kick plays), the stage reports its deepest change, and a
  De-esser entry in the insert menu puts up the same stage as a dynamic high shelf for vocals. A LINEAR switch on the stage face turns the same eight bands into a linear-phase filter in the render: the export, bounce and stems have no phase shift
  (the render absorbs the filter's 42.7 ms of delay, so the file has no offset). A LINEAR stage is a static EQ in both modes: its dynamic bands and key are off, so playback and export sound alike; while the project plays, the stage is the normal EQ with
  the same bands and no extra latency; an export that has to run in real time keeps the normal EQ. It was measured on probe signals and has not been judged by a listener yet
- **Cypher Hall**: a spectral reverb (energy decay per frequency bin, early reflections, frequency-wise
  ducking, freeze). It is the reverb on the send, the REVERB beat FX and the Hall of the arrangement's returns
- **Cypher Space** (`fx-space`): a convolution reverb with zero added latency and four rooms (hall, room, plate, chamber), your own
  impulse response from a file of a sample folder (up to 2 s, LOAD IR on the panel), pre-delay, low and high cut, width and a blend
  with the algorithmic reverb; eight factory presets. The four rooms are synthetic impulse responses, not recordings of real spaces.
  It was measured on probe signals and has not been judged by a listener yet
- **Cypher Comp**: a feed-forward compressor after Giannoulis, Massberg and Reiss (2012) with soft knee,
  parallel mix, external sidechain and a high-pass in the detector; six presets. Its Glue mode turns it into a bus compressor:
  stepped ratio, attack and release, an auto release that follows the program, and four starting points (Bus, Drums, Master, Smash)
- **Cypher Multiband**: a three-band compressor as an insert stage on any strip (up to eight in a project), with its own face: the
  two crossovers are dragged along a frequency strip, each band has a threshold, ratio, attack, release, knee, makeup and bypass,
  and a bar shows the gain reduction of every band. Each band can also lift quiet material (upward compression: threshold, ratio
  1 to 4, a range up to 24 dB; nothing below about -90 dBFS is raised) and a second bar shows the lift. The stage can listen to a
  key (KEY button): all three bands then detect on the key, so the low band can duck under a kick while the mids stay
- **Cypher Transient**: a transient shaper as an insert stage on any strip: one gain for the onset of a sound and one for the
  tail after it (each from -24 to +24 dB), a detector time of 1 to 100 ms, output level and dry/wet mix; no latency
- **Cypher Imager**: a three-band stereo imager as an insert stage: the width of the low, mid and high band is set apart
  (the low band can only be narrowed), both crossovers move, and everything below a chosen frequency can be made mono; no latency
- **Cypher Echo** (`fx-echo`): a character delay with seven synced divisions and a free time, high and low cut and drive
  inside the feedback, tape wow and flutter, ping-pong and ducking by the input; five factory presets
- **Cypher Saturation**: a tanh saturator with first-order antiderivative antialiasing (Bilbao et al. 2017)
  at 2x oversampling; on a hard-driven sawtooth the aliasing stays below -60 dB, against -50 dB without
  oversampling. Available as a plugin and as an insert stage in the production core.
  In the production core the stage also has soft and hard clip curves with a ceiling (-24 to 0 dBFS), so it works
  as the Cypher Clipper: the Clipper entry in the insert menu, and a CLIP button on the master strip that puts a
  clipper in front of the master limiter. The clip curves run at 8x oversampling, and the hard clip has a Knee knob (0 to 12 dB) that rounds its corner. The stage reports how far it goes over its ceiling
- **Mangler** (`fx-mangler`): half time, repeat with pitch and speed-up, reverse, tape stop and start and gate on the
  beat grid, on any channel. Six held buttons run a trick only as long as a pad stays down; a 16-step pattern with a chance
  knob plays them by itself; ten presets. While nothing runs it passes the sound bit for bit with no latency. Measured by
  render; not yet judged by a listener
- **Build Up** (`fx-build-up`): one switch that builds to a drop, on a channel, the loop player or the master. It starts on
  the next bar line and runs for 1 to 32 bars: the low end climbs out, a noise or tone riser grows beside the music, the beat
  is rolled from quarters to thirty-seconds, the room grows, then a gap, and on the one the untouched signal is back. Tap
  it, or hold it into the build and let go to drop early; a tap in the last beat arms the next build on the drop; eight
  presets. Its Fire key is big and counts down: the beats to the one, the bars to the drop, the last four beats, then DROP;
  the chip of the effect fills along its lower edge with the bars left, and the head says the bar it drops at. While nothing runs it passes the sound bit for bit with no latency. Measured by
  render; not yet judged by a listener
- **Old Sampler** (`fx-old-sampler`): the sound of early samplers and worn tape for drum loops, breaks, stabs and voices:
  sample rate and bits with their gritty edges, saturation, a soft filter, wow and flutter, hiss and ticks that follow the
  level, stereo narrowing and mix, with eight presets. At Mix 0 it passes the sound bit for bit. Measured by render; not yet
  heard by a person
- **Exit** (`fx-exit`): one held key that leaves a track, on a channel. From the next bar line the sound goes within 1, 2, 4
  or 8 bars as an echo, a wash into a room, a sinking low-pass or a narrowing small radio; the bass is gone within the first
  bar, the end is silence, and letting go brings the dry sound back on the next beat. While the key is up it passes the sound
  bit for bit with no latency; six presets. Measured by render; not yet judged by a listener
- **Level Keeper** (`fx-level-keeper`): a slow hand on the fader for the step from one box, loop or track to the next. It
  measures what passes with the lows weighted down, moves one gain toward Target within Range up at 0.4 to 3 dB per second and down faster, and
  holds still in a break and in silence. No latency, Mix 0 passes the sound bit for bit; five presets. Measured by render;
  not yet heard by a person
- **Punch** (`fx-punch`): eight held buttons for tone and space beside the Mangler's buttons for time: low cut, high cut,
  phone, crush, metal ring, a room wash, a throw into an echo on the beat and a smash of compression and drive. A button acts
  while it is down, several at once are allowed, and on release the dry signal is back while echo and room ring out. Knobs for
  Freq, Amount, Echo time, Feedback, Room and Mix; six presets. With nothing held it passes the sound bit for bit with no
  latency. Measured by render; not yet judged by a listener
- **Cypher Drive** (`fx-drive`): an insert device with six curves (tape, tube, soft clip, hard clip, wavefolder,
  bit crush), drive, character, tone, output and mix, and a three-band mode with its own drive per band; six
  factory presets
- **Cypher Modular**: a modular synthesizer. A patch is a JSON graph of building blocks (oscillators, filters,
  envelopes, LFOs, chorus, reverb, delay, dynamics, free feedback paths and, among others, wavetable, FM, granular,
  modal resonator, string, sampler, filter, sample-and-hold, multi-stage envelope, wavefolder, drum kit and remix blocks; 83 block types in all) with up to 64 knobs that the human or the agent
  can turn; a knob can have a start value and a centre value of its own. It plays on the melody and bass channels, on extra pattern streams and on production instrument tracks, and it
  runs as an effect on DJ channels, the DJ master, the loop player channel and send returns. Example patches: a Juno-style pad, a sync lead, a wobble bass, FM bells, a plucked string. See [docs/cypher-modular.md](cypher-modular.md)
- **Device cards**: every factory device has a card with one line on what it is for, the roles and genres it serves,
  two to four knobs worth riding, settings to start from and, for instruments, a pattern. Where a picker shows a
  sentence about a device, it is that line; the agent lists the cards and filters them by role and genre with its tool
  `graphen`. The ranges and settings are written from the patches, not judged by ear yet
- **RB-338**: a 303-style bass voice with cutoff, resonance, envelope, decay, accent and slide, playable
  from the bass pattern channel instead of Surge XT
- **Groove machines (the MACHINE place)**: every DJ place can be a groove machine, of one of five types: RB-338, TAKT-16, LOWLINE,
  RAWLINE and a free box. An RB-338 machine holds one or two RB-338 units. A
  TAKT-16 has 16 tracks with one sample voice each (the TAKT voice: one-shot, grid and slice mode, bit reducer, overdrive, six filter
  types), a step face with 16 step boxes, a bank of 16 patterns per track, a strip per track (MIX, PAN, DELAY send, REV, DUCK, MUTE) and
  a master column. **REV** is a send into the hall of the box (one of the eight returns, made with the first send; level, DECAY, LO CUT
  and HI CUT on the master column). **DUCK** is a compressor keyed by another track of the same box, the kick unless KEY says otherwise;
  its release follows the tempo unless you set it. The key is read before its fader, so a muted kick keeps the pumping. Every kind of
  machine has REV; DUCK needs a second track, so a LOWLINE and a RAWLINE have none. Both travel with a saved box and into the
  arrangement, where a key is hidden with its fader, not with mute (a muted track plays no notes there). A new TAKT-16 starts with a kit of sixteen drum sounds; three factory kits (Techno, Hard techno, Dub and drum and bass) are
  rendered from the studio's own instruments. The SAMPLE bar of the selected track shows the name and the wave of its sound: the arrows
  step to the previous or next sound of the same folder, kit role or cut while the pattern runs, the two edges of the wave trim the
  start and the end (the source file is not changed), LOAD KIT fills all sixteen tracks from a factory kit or from a drum folder sorted
  by file names, and UNDO LOAD takes the last load back. A sample from the browser or a drum rack pad can be dragged onto a track's row
  of the machine on the DJ view (ALL shows all sixteen rows), a sampler cut onto a track of the machine in the STUDIO; the track rows of
  the large view name the sample each track plays. Notes, knobs and mixer strip of a track stay when its sound changes; the other tracks play on. The
  public repository holds no audio files, `djk-starter` renders the kits there. Tested with test files and a silent setup; the sounds
  have not been judged by ear. A free box is your own groovebox of up to sixteen tracks: FREE BOX stands in the machine menu and in the
  workbench, an empty box offers starting sets (drums, bass and chord; acid; a two-step break; jungle with its fill), + TRACK adds any instrument, the
  RB-338, a factory break or a factory sound, SWAP keeps the notes, REMOVE and UNDO take it back. The factory breaks are two bar drum
  loops of the studio's own sounds, listed as a group with name, tempo and feel; one arrives cut into slices, so its steps can be
  reordered, repeated and reversed. It follows the studio tempo step by step: well below the tempo it was made for there are short
  holes between the slices, which the Repitch knob closes by lowering the pitch. The arrows at the track's sound walk through the
  breaks. Swapping one break for another keeps the chop and the knobs. `djk-starter` also writes every break as a loop for the loop player (part A and B as four bars), stretched to keep its
  pitch. The breaks and their loops are tested with synthetic files; they have not been judged by ear. A track added while the box plays joins on the next
  pass of its pattern once it has notes. The step face follows the instrument of the track: a
  drum kit shows one lane per drum with its name, a polyphonic instrument takes chords (from the studio key, by root and type, or played
  on a keyboard while a step is held) and shows chord names, a break track shows slice numbers per step that are picked and clicked,
  backwards or in order. Under the steps stand the track's knobs, selectors and switches (the Rhythm of the Rumble Kick, the Mode of the
  Dub Siren): a turn or a pick is kept with the pattern, on a held step it applies to that step where the instrument can lock it. The
  `PRESET` key of the track lists the factory sounds of its instrument and your own. On a polyphonic instrument a note rings for its own length. Factory boxes stand under BOXES by genre and in the
  machine menu from slow to fast (free boxes and one TAKT-16); a place shows the name of its box. `REC`, `ODUB` (overdub), `REPL` (replace) and `UNDO PASS` record and undo a
  take of the pattern; `CHAIN`, `COPY` and `CLEAR` work on patterns. The keys of a MIDI keyboard can play the selected track and
  record into it; the track they drive carries a `KEYS` badge. `SAVE BOX` keeps a whole box as a module, and saved boxes list in the
  browser section BOXES and load onto a place. In PRODUCTION `+ MACHINE` writes what a machine plays into the
  arrangement. A module that contains a groove machine renders offline when the machine plays an RB-338 or a Cypher Modular graph: the export, the stems, the loudness parts and FIND SOUND carry it
  (the running pattern or chain, otherwise pattern 1). A machine that plays another device is still refused by FIND SOUND (`maschine_nicht_offline`). Seen at a test instance
  and in the running studio: the TAKT-16 housing with its steps, PLAY and the track level, the free box, and the 16 step tiles with
  their mute click. The tracker sound was heard by the owner on 2026-12-07; the housing, recording, SAVE BOX and the keys are tested only, not heard

- **SKETCH (a box becomes a track)**: in PRODUCTION the key `SKETCH` turns a groove box into the first version of a whole
  track. You pick the box (a place of the live studio or a saved module), the form (club techno, tech house, schranz, drum and
  bass, dub; the one that suits the box stands ready) and the length (about 4, 6 or 7 minutes). It writes a new group: a DJ intro and outro without
  bass, first groove, build, drop, a break of 32 bars and a second drop, fills at the ends of phrases, tracks coming in one after the other, a
  marker on every section, and slow automation: a filter and a reverb send. The patterns of the box play their roles: an eight
  pattern box in the order main, variation, intro, build, drop, break, fill, contrast; a smaller one by what its patterns hold. LIFE, REV and DUCK
  come along. A song that holds clips keeps them; the sketch starts behind them. One undo takes it all back. The forms are data in
  `djk/ui/project/sketch_forms.json`. Your AI player does the same with `maschine {aktion: "arrangement", quelle, form, minutes}`. Checked on the
  note level with two factory boxes; export levels of a finished sketch are not measured, and no person has heard one yet

- **GROOVE (the feel of one loop on another)**: at the end of the LIFE row of a groove machine, a knob marked GROOVE from 0 to
  100 % and a list. It moves hats, snare, percussion and ghost notes per sixteenth of the bar and changes their velocity; the
  kick, bass lines, 303 units, synths, stabs, effects and the written pattern stay as they are, and 0 is the original. Only the
  drum and percussion instruments and sample tracks move. On the drum machines the kick is told by its note, so hats and snare
  on the same track move; a sample track named "kick" or "break" and track 1 of a TAKT-16 play as written. Eight factory
  grooves (straight accents, light swing, shuffle, pushed hats, late clap, rolling conga, broken two-step, dub steppers), the
  feel of any track of the same machine (that track itself plays as written), or the feel of a loop: the DRUM PATTERN menu of a track, a loop cell or a module has the row "Groove onto" with the letters
  of the machines. It is one setting per machine, adds to swing, is saved with the project, the box and the scene, goes into
  MACHINE TO ARRANGEMENT, and every change is one undo step. The agent sets it with `maschine` (`befehle`, `maschine_aendern`
  with `groove`). Checked on note lists; not heard by a person yet

- **GRAB (what sounds becomes a break)**: the GRAB key in the head of a place (on a track deck beside BEAT), and on the loop player,
  takes the next 1, 2 or 4 bars of what plays there (1 bar from the next bar line, 2 and 4 from the next block of that length; before the fader), cuts them
  into 8 or 16 slices and puts them as a new break track into a free groove box: the box in front, an earlier Grab box, or a new one on a free place. The track
  starts in time and nothing else changes; it is muted when the channel of its box is open or the box already has a track that is on. From there the slices are rearranged by steps, pads or LIFE. The
  key can be learned onto a controller (one bar, 16 slices) and the agent has it as `maschine grab`. Tested with a simulated
  recorder; no person has heard it yet.

- **LIFE, KEEP and AGAIN (patterns that live)**: every groove machine has a LIFE knob under its head, 0 to 100 %. The stored
  patterns stay as written; what plays is varied pass by pass, a new variation every 1, 2, 4 or 8 passes, the same one again
  for the same seed. The count follows the song position, so a chain or a restart goes on instead of starting over (patterns with
  conditions such as 1:2 or chance still count from their start). Drums keep the kick, the hits on the beat and the offbeat hat
  below 60 % and get ghost notes, drops, small shifts, rolls and velocity; bass and acid lines keep their root and the rhythm on
  the beats and change accent and slide, further up also octave and neighbouring notes of the key; sliced breaks swap slices of
  the same kind; chords change their inversion, never the harmony. A line of steps per track in the head lights the steps that
  differ right now; with more than four tracks it is one line and a key per track. A click on a track's line or key keeps it
  still. KEEP writes what was just heard into the pattern (Shift: into the next free pattern) as one undo step, and that pattern
  plays as written until LIFE is turned again. AGAIN (a held controller pad or the agent) repeats the present variation; a click
  on the step lines releases it. LIFE, KEEP and AGAIN can be learned onto a controller, the agent has them in `maschine` (`life`,
  `keep`, `again`), and MACHINE TO ARRANGEMENT writes what was played. Checked on note lists and in the core's tests; not heard
  by a person yet

  ![RAWLINE groove machine: the voice panel with filter, envelope, tone, echo and modulation knobs, the step face with accent and slide lanes, and the machine strip with master](screens/machine-rawline.png)

  ![LOWLINE bass machine: the 16-cell step grid, the six step lanes and the voice knobs above, with the bass strip and master on the right](screens/machine-lowline.png)

  ![TAKT-16 housing: the play-in bar with REC, ODUB and REPL, the 16 track strips, the pattern overview, the step boxes and the voice panel of the selected track](screens/machine-takt16.png)

  ![RB-338 machine with two units: each unit with its knobs, step row and strip, and the master column](screens/machine-rb338.png)

- **Mono Synth, Poly Synth, Neuro Bass**: three synthesizers built as Cypher Modular graphs. Mono Synth has two
  oscillators with hard sync, a sub, five switchable filters, a filter and an amplifier envelope, a modulation
  envelope, two LFOs (the second with tempo sync and a choice of target), glide, velocity depth, tuning, drift, and
  chorus, delay and reverb. Poly Synth has eight voices, a unison stack, a second oscillator, three filters, the same
  modulation sources, glide, drift and a chorus. Neuro Bass has three detuned oscillator copies bent by FM, ring
  modulation and a wavefolder, seven switchable filters, a tempo-synced second LFO, sample and hold, a second
  oscillator, key follow, delay and reverb. Every knob added in the build-out of 12 November sits at "off" or at the
  old value when a project loads, so the factory presets made before it render byte for byte as before (a null test
  against the old graphs). On 18 November Mono Synth got a chaos LFO (to cutoff, to oscillator 2 pitch) and a clean sub, Poly Synth
  wave position, warp, stack, phase modulation and chaos, Neuro Bass warp, stack, phase modulation, chaos and drift, and the three
  wavetable synths (`wavetable-reese`, `wavetable-supersaw`, `wavetable-chor`) warp, stack, chaos and, in part, phase modulation, a
  clean sub, band drive and a chorus; at the start values every graph renders byte for byte as before
- **Band Drive Bass** (`bass-banddrive`): a bass for electro, neuro and reese. A wavetable and a bite voice run into a
  band split; the mids are folded and driven into a moving vowel filter, the sub stays clean and mono. 24 knobs, six
  factory presets (electro growl, neuro stab, wide reese, acid squelch, overdriven rock, clean sub grit)
- **Kraken** (`synth-kraken`): a semi-modular synth with four voices: two oscillators, ring modulation, four switchable filters, a
  wavefolder and low-pass gate, two function generators, two LFOs and a chaos source, and a 16 by 16 patch field. 17 factory
  presets; the details are in [Cypher Modular](cypher-modular.md)
- **Stab** (`stab`): chords with one finger. One key, pad or step gives a whole chord (min, min7, min9, sus4, sus2, maj7, fifth,
  stacked fourths, octave) with inversion, spread and a parallel shift; saw, pulse and organ waves, filter with decay, pitch drop,
  drive, grit, tempo echo and spring. A sequencer can change the chord from step to step. 14 factory presets (dub, Detroit,
  off-beat, rave, organ bubble, organ bass and more); no listener has judged them yet
- **Ping** (`ping`): a struck voice for wood, glass, bleeps and tuned percussion without samples. Two sines in FM and a wave
  folder run into a low-pass gate, so that brightness and loudness fall together and soft hits are darker. The first eight knobs
  are Tone, Index, Fold, Decay, Open, Body, Drift and Space. Four voices, 10 factory presets from wood block and bongo to glass
  bleep and sub knock; measured in offline renders, no listener has judged them yet
- **Glide Sub** (`glide-sub`): the long tuned bass drum as a bass, one voice, mono. A new key starts above its note, drops onto it
  and clicks; with Glide up (it starts at 0) a second key pressed while the first is held, and kept held, slides to it. Hold and Length, a drive that leaves a clean sine underneath, a
  second harmonic for small speakers, Tone and Level. Ten factory presets; measured on renders, not heard by a person yet
- **Organ and string machine sounds** on the existing instruments: a percussive house organ, an organ bass and a reggae bubble on
  Hydra (with the Rotor effect as the speaker), and two string sounds on Poly Synth with a Triple Chorus ensemble preset for the
  insert
- **Greif** (`synth-greif`): a hybrid wavetable synth. Three wavetable oscillators with their own spectra, phase
  modulation between them, warp, an octave stack, a chaos modulator, a frequency shifter and a clean sub. 63 knobs,
  eight voices, 15 factory presets
- **Greif 2** (`synth-greif2`): Greif with tables built for a strong Position (basic to buzz, formant growl, hard sync),
  phase modulation off at the start, twelve presets of its own for an A/B. Since 18 November it is no longer offered in the
  instrument pickers (it counts as a duplicate of Greif); its sounds stay in the sound list and apply it
- **Hydra** (`synth-hydra`): a six-operator FM synth with eight voices, built on the `fm` block: the 32 classic DX7 routings next to
  our 16, a global feedback knob, a decay, sustain and release envelope on every operator, a fixed frequency on operators 1 to 5 and
  feedback on operators 1 to 4 (each as a knob), a stereo stage and seven modulation slots. 31 factory presets. Operator waveforms and
  key scaling exist in the `fm` block but only as graph values: there is no knob for them and no preset uses them. It is a flagship: the instrument pickers list the
  Flagship group first. Measured and tested; heard by the founder on 2026-12-06
- **Sylphe** (`synth-sylphe`): a granular instrument with eight voices that plays its grains from a sample file (the starter sample is
  a short orchestral hit), the vowel wavetable or noise. A file moved up is read from a lower-resolution copy, so it does not alias.
  Window shape, a jitter per axis, a grain budget, and an output stage that removes DC and keeps the bass below 150 Hz mono. Twelve
  factory presets. It reads a file of the sample folder; there is no live input. Measured and tested; heard by the founder on 2026-12-06
- **Phoenix** (`synth-phoenix`): resynthesis. A sound that was analysed into partials plays on the keys, frozen at one moment or
  running as recorded, with a tilt and a spread of the overtones, a morph from one sound to a second and a noise part per voice.
  Sixteen knobs, five presets and four factory sounds made from our own instruments; the starter installs them. The PHOENIX button on
  the cut strip of the STUDIO workbench builds a device of the same kind from a cut of your own. Levels were measured; the shipped sounds
  were heard by the founder on 2026-12-06 (the frozen sound was retuned and darkened afterwards), a sound you analyse yourself is not judged
- **Golem** (`synth-golem`): a physical-modelling instrument with twelve voices. One selector picks the object (guitar string, harp string, bar, marimba,
  tuned bell, glass, membrane, plate), a second picks how it is excited (struck or plucked, bowed or blown), and a coupled body rings along. Size,
  inharmonicity, hardness, strike position, noise, decay and damping shape the object. A pluck is built like a real one: a pick with a hardness and a
  position, a 1/f force so the fundamental is never thin, and for the strings a guitar or harp body. The bow and the breath are filtered saw and noise
  into a linear resonator, not a friction or reed model. 25 factory presets. It is a flagship.
  Measured and tested; the first fifteen (three guitars, a harp, bars, bells, bowls, a pipe) were played and kept by the owner in the
  listening bench 2026-12-16.
- **Drums 909 and Drums 808**: two complete drum machines in one graph each. One MIDI channel plays the whole kit, the
  note picks the drum, the knobs tune the kit, and one bus (drive and a DJ filter) closes it
- **Filterbox**: an effect graph with six filter models (ladder, diode, comb, vowel and others), three modulation
  sources (LFO, sample and hold, envelope follower) and a dry/wet mix
- **Grain Cloud**: catches the sound that is playing. Freeze holds what you press on as a moving cloud at the level the channel was
  running, Smear plays the cloud while the track runs; grain size, density, position, spray, pitch in octaves and fifths, reverse,
  stereo, feedback, a hall and tone. A released freeze fades out and the input is back unchanged. Eight presets, no added latency.
  Measured offline, not heard yet
- **Chord Resonator**: five tuned resonators that make drums, shakers or noise sing a chord: root, eight chord types that can be stepped,
  inversion, spread, decay, brightness, strings to bells, excitation high-pass, movement and ducking. Kick and bass pass unchanged and
  the resonance is kept at about the level of what goes in. Eight presets, no added latency.
  Measured offline, not heard yet
- **Cypher EQ 4 and Cypher Desk EQ**: two equalisers on the `eq` block. EQ 4 has four bands (bell, shelves, notch, high-pass or
  low-pass with 12 to 48 dB per octave) and twelve knobs; Desk EQ has a low boost and cut, a high boost and a high cut. Frequency,
  gain and Q can be modulated. Four presets each, no added latency
- **Cypher MicroPitch, Harmonizer and Shimmer**: three effects on the real-time pitch shifter block `tonhoehe`, three presets each. The
  shifter adds latency: MicroPitch delays its dry path by the same amount, while in Harmonizer and Shimmer the dry part of the Mix is not delayed and the latency sits on the shifted voice (Shimmer: inside the loop only)
- **Cypher FDN, MultiTap, Federtank, Width, Kennlinie and Reverse**: six effects on new blocks: a feedback delay network reverb, a
  tapped delay with up to 64 taps, a spring tank, pan and width per voice, a dynamics curve from compression to expansion, and a
  reverse. Two presets each. Their cost was measured and a bypassed or fully dry device passes its input bit for bit; all twelve presets were played and kept by the owner in the listening bench 2026-12-16
- **Voice Box**: your voice as part of the track. Robot (vocoder on a root note), a shadow voice below, dirt and radio band,
  a tempo echo you can throw with a held lever, hall, a pump on the beat, a gate against an open microphone's room, and a level that
  cannot get far too loud. Ten presets
  (machine, whisper far behind, radio, deep shadow, clean in the mix, dub shout, sound system MC, robot chord, half human, telephone
  break). One step: pick it on the strip of a microphone, on a loop player track for voice pads, or let the agent speak a clip through
  it. Measured with synthetic speech, not yet heard by a person
- **Cypher Chorus, Flanger, Phaser and Tremolo**: four modulation insert devices with free rate or tempo sync from 1/16 to 4 bars;
  the tremolo doubles as an auto-pan; sixteen factory presets
- **Filter Motion** (`fx-filter-motion`): a filter and a gate that follow sixteen bars drawn on the panel, locked to the beat, with a
  ride that opens over 4 to 64 bars from the next bar line; ten presets. **Pump** (`fx-pump`): tempo-locked volume pumping without a
  kick key, on all of the signal or one band; six presets. Both measured, not yet heard by a person; details in
  [Cypher Modular](cypher-modular.md)
- **Backline** (`synth-backline`): an electric guitar or bass with its amplifier and pedals in one instrument, from clean to high gain, with
  a palm mute that the velocity can play. Factory presets for lead, rhythm and bass.
- **Backline Solo** (`synth-backline-solo`): Backline with one voice, for solo guitar lines.
- **Brass Player** and **Brass Section** (`synth-brass-player`, `synth-brass-section`): one horn or reed player, or up to four, where
  velocity and note length drive breath, scoop and late vibrato. Measured; not yet heard by a person.
- **Loft Kit** (`drums-loft`): a recorded acoustic rock drum kit (CC0 recordings) with velocity layers and takes; `djk-starter` builds
  its sample pack on your machine. Measured; not yet heard by a person.
- **Amp** (`fx-amp`): a guitar amplifier with cabinet and a little room, from clean to a hard rhythm sound, also for a synth bass or a
  stab; eight presets. Built and measured, not heard by a person yet. Details in [Cypher Modular](cypher-modular.md).
- **Talker** (`fx-talker`): a filter that speaks: two vowels to choose, moved by hand, by the beat or by the level of the sound, or a
  plain envelope filter; eight presets for acid, bass, drum loops and neuro. Built and measured, not heard by a person yet. Details in
  [Cypher Modular](cypher-modular.md).
- **Rumble Kick, Rumble and Press** for the hard side: a kick with its own rolling tail on the beat (and a clean sine under the dirt), the
  same tail as an effect for any kick that already plays, and a one-knob press that turns a drum loop into a dense pumping wall without
  getting louder. Eleven, six and five presets; built and measured, not heard by a person yet. Details in [Cypher Modular](cypher-modular.md).
- **Engine Room** (`engine-room`): an atmosphere on one held key, in time with the studio: the hum of a motor, relay ticks on the
  beat grid, steam and far metal by chance in a large room, for intros, breaks and the floor between two tracks. Low end only with
  its own Sub knob. Eight presets; built and measured, not heard by a person yet
- **Thirty more effect devices** for Cypher Modular (equalisers and utilities, modulation, channel strips and delays, pitch
  and reverbs), three presets each, built from the existing blocks; the list is in [Cypher Modular](cypher-modular.md). Built and
  measured; seven of them (Nine Rooms, Shimmer Hall, Diatonic Eight, Rotor, Triple Chorus, Torn Hall, Taps) were heard by the founder on
  2026-12-06, the other 23 played and kept in the listening bench 2026-12-16 (three presets each)

## More in the box

The lists above are the headline. Also in there:

- **Effect chains**: every place (A to H), the loop player and the master take up to four Cypher Modular effects in a row,
  shown as chips in the EFFECTS tab. The picker also holds 18 ready rows, each a whole chain for one named moment with two
  controls to play; loading a row replaces the chain. The agent loads them with the tool `graph`
- **Factory loops**: at install the studio renders 21 loops for the loop player from its own devices (tops, percussion, rides,
  chords, textures, bass, acid and more), next to one loop of every factory break
- **Front panels**: every instrument channel has a plate on the page with knobs that show real units (seconds,
  hertz, semitones, percent), envelope, LFO shape and filter curve displays, MIDI learn on each control, and on Cypher Modular
  plates a preset picker and a save button in the header. Devices without a hand-made panel get an automatic one. Plates also sit on
  instrument tracks and Cypher Modular insert stages in PRODUCTION, and automatically on host plugins. A Surge XT quick
  panel (50 parameters) has a button that opens the real Surge window
- **Device page**: the plate of an instrument enlarged over the page, with an oscilloscope and stereo picture of its sound and the
  measured spectrum behind the filter curve
- **Tablet**: the device page as a touch view with large knobs and faders on a tablet in your home network. It is off
  until switched on in a config file, each tablet is paired with a link that works for two minutes, paired devices expire
  30 days after last use, and a tablet cannot start or stop playback, change projects or evaluate code

- **Loop workbench (STUDIO)**: modules of up to eight instrument tracks that loop together over 1 to 128 bars. The
  tracks sit on the left (level, mute, solo, meter and one send knob per loaded effect), the sequencer takes the rest,
  and a dock below shows one card per instrument track and one per effect with a few knobs of the device; OPEN shows
  the whole device in a floating window. Up to eight effects are loaded into the dock and fed by the sends, each track
  has an insert chain of up to five effects, an instrument can be swapped while its notes stay, and a shelf drawer
  holds the saved modules (SAVE AS keeps a copy, DELETE moves a module to a bin folder). EXPORT WAV and EXPORT MIDI
  write the module as a sum and per track
- **Jam (STUDIO, LAB)**: each track of a module can take its notes from Strudel text instead of the grid. A pattern field
  above the notes holds the text; a change lands on the next bar line, so it never cuts a bar in half. A REST key silences a
  track without touching its text, and switching a track back to STEP keeps the text, greyed out. A jam head shows the take, the
  bar and what is pending. Scenes save what every track plays (text, notes or rest) and launch it on the next bar; a scene is
  renamed from its context menu. Everything that is played is written into a log of the take, with the label of each change and
  who made it (you or Cypher), so a jam is never lost and can become a song: TO PRODUCTION builds a new project from a take or from a scene order, with the
  arrangement running as the take did, a marker per scene and every pattern clip keeping its text. A fader, a send or a device knob that is moved while a take runs comes back in the draft as automation at the same bars and beats (a target that has a lane in the module is not recorded, and the answer says so); a tempo change inside a take is not carried over. In the pattern text, `room` and `delay` play on the track's send into a hall or a delay return and `cutoff` and `resonance` on the Cutoff and Resonance knob of a Baukasten graph, the same in the jam and in the draft; a workbench module has no returns of its own, so without a send to such a return the status line says `no send to a hall return` and names the next step. `jam {zurueck: bar}` brings back what every track played at that bar of a take, at the next bar line (the tracks, not the mixer). The agent plays the same module with the tool `jam` and the skill [`skills/djk-jam/`](../skills/djk-jam/SKILL.md)
- **Step sequencer (STUDIO)**: on a drum track every row has its own length, so rows of different length drift
  against each other, its own swing, a direction (forward, or forward and back) and SHIFT buttons that move its hits
  by a step. Per step: velocity, chance, offset and roll (several hits inside one step), shown in the step and
  changed by dragging. Tools DRAW, ERASE and FILL, Shift draws a line, Ctrl selects a range, the arrow keys move a
  cursor; 4, 8 or 16 steps per bar, pages of 1, 2 or 4 bars, and a loop range dragged above the steps
- **Sampler (STUDIO)**: cut a library loop, or the loop or a stem of a module, into up to 64 slices, by grid or at the
  hits found in the audio, and play them from a new instrument track in their original order. The SLICE grid has one
  row per slice, so reordering, repeating, shortening, reversing and pitching single steps are ordinary note edits. A
  strip shows the waveform with numbered slices, how strong each hit is and how far it sits from the grid; markers can be
  dragged (they snap to a hit or the grid), added and removed, and CUT AGAIN keeps your patterns. Selected slices become
  a drum kit (TO KIT, then KIT TO TRACK) or a tone that plays at the pitch of the keys, with a proposed root note (TO
  TONE). The shelf tab CUTS lists the cuts to reuse or delete. The agent does the same through its `sampler` tool. A kit
  made from hits plays on its own track at once but reaches the live drum stream only after a restart
- **Sample player (STUDIO)**: the shelf tab SAMPLES browses your own sample folders (the roots marked for the shelf in
  `~/cypherdj/quellen.toml`, edited in the SOURCES dialog) with a search over folder and file names; a click plays a file, TO TRACK
  puts it on a new instrument track that plays it across the keys, with the root note from pitch detection and the
  file name. Folders without samples are hidden and every folder shows how many it holds
  ![The Wave Editor page: a recording with eight hand markers, eight named slices and the slice list](screens/wave-editor-extended.png)

- **Media browser in the shelf (STUDIO)**: the SAMPLES tab has a LIBRARY mode next to FOLDERS. It searches the one-shot
  catalog by text and by instrument class, hides protected samples, lists files you can reach first and names a disk
  that is not mounted. A star marks a favourite, and a sample put on a track counts as recently used; both are fixed
  collections that also sort the DJ library and the PRODUCTION library. A row can be dragged onto the track list (a
  new instrument track) or onto a row of a drum kit track, which copies the kit with that sound replaced and leaves
  the old kit untouched
- **One search over the shelf (STUDIO)**: a field above the shelf tabs searches samples, loops, instruments, devices, presets,
  modules and cuts at once and groups the hits by kind, five rows each with "show all". The rows are the ones of the
  tabs, so preview, star, TO TRACK and the rest work from the hits. FITS keeps the catalog samples and loops that match
  the tempo of the open module (also half or double) and a key next to its key. `/` jumps to the field, Escape clears it.
- **Storage layout and collecting (STUDIO)**: everything you make lives in one visible folder, `~/cypherdj/`, and
  every source folder is named once in `~/cypherdj/quellen.toml`, which the SOURCES dialog of the shelf edits. A project
  copies its sources from a removable disk into its own `audio/` folder when it opens, and COLLECT in PRODUCTION does it
  for every outside source (copies only, each checked by sha256, never while music plays). Three exports per project
  stay, older ones move to a bin; the decoded audio cache and the waveform cache have size caps. `djk-umzug` moves an
  existing install over, one kind at a time and reversibly
- **Multisample instruments (STUDIO)**: a folder of note samples becomes one instrument (INSTRUMENT TO TRACK): note,
  velocity layer and take are read from the file names, so every key gets the nearest sample, the velocity picks the
  layer and takes alternate (round robin). Loop points stored in WAV or AIFF files become sustain loops with a
  cross-fade, and a sibling folder of release samples plays when a key is let go, with its own level knob. Built
  instruments are kept on the shelf tab INSTRUMENTS. The sample data of an instrument is one memory-mapped pack of up
  to 2 GiB
- **ANALYZE window (STUDIO and PRODUCTION)**: measures a track, a group, a return or the master, and optionally a second one, from a
  render of the loop range (also while the loop plays; in PRODUCTION the whole arrangement up to 1024 beats while the loop is off): a spectrum in semitone bands with the column under the
  playhead, a time picture, stereo correlation and width in four bands, loudness (LUFS-I, short-term and momentary
  maxima, LRA, true peak, crest), the masking between the two strips and objective hints (a bass that is not mono, a
  true peak over -1 dBTP, a narrow resonance, two strips fighting in the bass). A reference can take the place of the
  second strip: a track or sample dragged from the shelf, or a reference curve stored by role (SAVE REF); the
  reference is level-matched and the largest differences in tonal balance are named. The source LIVE OUTPUT shows the
  master output as it plays (spectrum with held maximum, rolling picture, stereo with a vectorscope, momentary loudness, true peak).
  FIND MASKING renders every sounding track once, compares all pairs and lists the worst conflicts, each with a proposed
  EQ cut on the quieter strip and an APPLY button (one undo step).
  Where a source has narrow resonances, TAME RESONANCES puts up to three dynamic EQ bands on them (they cut only while the peak
  sounds), also in one undo step.
  The agent reads the same numbers with the tools `proj_analyse`, `analyse_referenz` and `analyse_live`
- **FIND SOUND window (STUDIO and PRODUCTION)**: finds a sound together with you instead of handing you a preset. For the Cypher
  Modular instrument of the selected track it measures neighbours of the current sound that differ in exactly one
  knob, keeps three that are audibly different from it and from each other, and names each by what it does (brighter,
  more sub, more movement, shorter ...). The places A to D switch while the loop plays (click or keys 1 to 4) without
  changing the project; PICK writes the chosen one as one undo step and looks for its neighbours, NEW NEIGHBOURS
  offers others, three step sizes (subtle, clear and strong say how far a variant must differ from the current sound; a knob is turned
  further until that is reached, and one that cannot get there is offered at its end stop and marked "max"). COMPARE alternates one bar of
  the current sound and one bar of the variant at the same loudness. Every pick is kept as a path on the track: BACK returns one step, a click on any
  earlier step goes there and a new pick from it starts a branch. `PATH` walks a sound along a build path instead of trying one-knob neighbours: you give it a kick track where asked, and
  each station of the path offers one to three alternatives that you compare and pick. The shipped path builds a dub chord in ten
  stations. `BACK` takes one step back and removes what the station added, a station that cannot be offered is skipped (NEXT STATION goes
  on), the picks stay in the family tree, and `Path complete` marks the end. A path needs a kick track.
  Seen in a real round at a test instance; the repaired BACK is not yet seen in the window; not yet heard by a person. The agent drives the same round with the tool
  `klang_runde`
- **FIND MIX window (STUDIO, LAB)**: Cypher offers up to three candidate changes of the mix for a word you give it, such as
  brighter or tighter low end. The window has no start button: Cypher starts the round and the window opens. Place A is the current
  mix, B to D are the candidates, each with its word, strength and level difference. A click or the keys 1 to 4 listen to a place,
  COMPARE alternates one bar of the current mix and one bar of the selected place, and PICK writes the candidate as one undo step.
  The agent drives the round with the tool `mix_runde`
- **Step lanes for knobs (STUDIO)**: `+ lane` under the grid adds a step lane for any knob of a Cypher Modular
  instrument; clicking a key or a drum row plays it
- **Effects section**: one strip per channel showing what plays and how much the compressor pulls, an
  expanded view with every control, a MASTER tab in signal order (insert effect, glue compressor, limiter with a gain reduction
  meter), and automation per loop for compressor, filter, hall send and EQ
- **Resampling**: a drum rack pad can record the master or a place onto itself (1, 2 or 4 bars). In the Strudel place, REC records the drums, or the sum of the Strudel streams (drums, bass, melody), before the faders and effects into
  the loop library (1 to 32 beats, starting on the beat); REC MIX writes the master mix to a WAV file instead. Cut a
  running deck loop sample-exact into a loop player cell, or turn a recorded loop into a Strudel sound
  (`s("rec0")`) that the drum channel can play right away
- **Sounds**: browse, load and save Surge XT patches for the bass and melody channels
- **Mixer details**: per-channel trim, a glue compressor on the master, effect routing post-fader or
  insert, a headphone cue/master blend, level meters per channel
- **Headphones**: on a sound card set to four output channels (Analog Surround 4.0), `cypher-dj start` puts them on
  outputs 3 and 4 by itself; any other output is chosen under SETTINGS, Audio, Headphones (also in the first-start guide)
- **Grid by hand**: nudge a track's grid, set bar one on the real downbeat, and keep it for that track
- **Cue pads** as jump cues or loop cues, quantized to the grid
- **Track structure on the deck**: a prepared track shows where its intro ends, where the breaks and drops are and where the outro
  begins, as colour bands on both waveforms, with hollow marks for suggested cues. One press of CUES puts cues named after those
  places (`mix in`, `drop`, `outro`, other drops and long breaks) into the free pads and leaves set pads alone; the pad takes the cue's
  colour. The agent reads the same structure in `lage` ("in a break, the drop comes in 8 bars") and through the `pad` actions
  `vorschlaege` and `uebernehmen`. Sections come from the time map per bar: stretches that are thin in loudness or bass share against the track's own full level become
  intro, break and outro, and the full stretch after a long break is a drop (names: intro, break, drop, outro; the full stretches between are
  `voll` and draw no band), with no stems and no vocals; the batch tool `werkstatt.lauf_abschnitte` fills the library. Measured on 30 tracks of the test library: 20 of 30 tracks have a break, 14 a drop, 19 an outro and 11 an intro; a track has a median
  of 3 sections (range 0 to 8) besides the full stretches. At the boundaries the level test passed for 14 of 20 drops (a rise of the
  30 to 250 Hz level by 12 dB) and 17 of 20 on the bar loudness (3 dB), but only for 12 of 37 breaks on the kick band and 22 of 37 on the
  loudness, so most breaks do not take the low band down by 12 dB. The rule reads loudness and bass share, it does not hear a kick. Limits:
  only eight pads, a continuous techno track can show no break at all, and the `aufbau` class is off. On ten overview pictures 37 of 49 band edges sat on a visible change of the low band, 5 within two bars, 7 did not. Not judged by a listener yet.
- **Sets**: collect tracks for a planned set and prepare all of them in one go
- **Extra pattern streams**: five more channels (erz/5 to erz/7, erz/9 and erz/10) can each carry a Cypher
  Modular graph, started with `djk-start --strudel --bk-stroeme` (`cypher-dj start` does it by default, see the autostart settings); they can be recorded onto production tracks. The
  graph knobs can be learned onto a MIDI controller, and a project remembers which graph sits on which channel
- **Under load**: when the device graphs cost more than one audio block allows, only the graphs that do not fit fall silent,
  fading out and back without a click, and the level readout names the stream
- **The agent's side**: 164 tools in the MCP server. Besides playing it can measure a deck behind its
  closed fader, read the levels of the last seconds, wait on the master clock for a number of bars, run
  automation tracks and ramps over bars, and cancel everything it started. `maschine` plays and edits the groove machines, and `weiter` makes one move of a prepared set by voice: it picks the next unplayed set track that fits the running deck, loads it on a free closed deck, starts it on the next bar, listens for four bars and sets the trim. The MCP tools have no proposal call: a plan
  is offered as a proposal through the conductor (`djk-spiel plan`), and the human accepts or rejects it with one key.
  Every agent call carries a key with a level (read, write, full) and is rate limited per key; the person can stop all agent
  writes with one button (the page then shows AGENTS STOPPED), destructive calls are refused while music plays, and every call is
  logged (`GET /hand/log`). See [reference](reference.md#agent-over-mcp).
- **A set watch for the AI player**: over a long set it counts what a player stops hearing: things sounding at once, hits per
  bar, the same roll, one-shot, figure or break coming back, one leading part, minutes without a rest and in one key, parts that
  never stood alone. The agent gets one line with what to take out, only when something is over the line, and the full count on
  request, also for a planned set. It refuses nothing; the page does not change

## Practice room (first slice)

One key, PRACTICE (APC20: the bottom scene key), and two exercises. The studio puts a groove machine on each of a pair of empty places, waits for the one and
says in one sentence how the try went. **Bass on the one:** the bass is out, bring it in on the one with the LOW kill key. **Bass swap:** one key in
each hand, the bass goes from one channel to the other. A press on the key steps to the next exercise, held for a second it leaves, and leaving puts
faders, kills, GAIN, tempo and places back. It starts only while nothing plays, records or broadcasts. The line under the name gives the strip number on
the controller and the letter of the place on the page. A controller map that was copied before this key existed gets the key without its file being
written. Not yet tried on the controller.

## Hardware controllers

Three ways in.

- **Fixed desks.** A small bridge program binds three devices to fixed layouts. The Akai APC20 is the console for the DJ
  channels and the master, and while the main window shows PRODUCTION it is the project mixer (below). The Traktor Kontrol S8 has
  a new layout in 2.0.0, **built against test doubles and not yet tried on the controller**: the eight places on the keys around
  the two screens, four track decks, stem faders and mutes, a beat effect unit per side, recording, groove machines and SEQ decks on
  the pads, a library on the screens, and mixer controls that pick up without a jump. `pult_bridge.py --probe-s8` (bridge stopped)
  records which key and which lamp is which on your unit. The Maschine MK2 plays the focused groove machine: its 16 pads are
  the tracks, or what the selected track plays (the drums of a drum graph, a keyboard with chords in the studio key, the slices of
  a sliced sample, 16 velocities of one sound; PAD MODE changes it), STEP mode toggles the 16 steps of the selected track, and the
  displays show the box type, the place, the mode, the track names and the 16 step boxes with the running step inverted. NOTE REPEAT
  rolls held pads on the studio grid (1/4 to 1/64 with triplets, rate on the big wheel or the display keys, velocity from the
  pressure, a short tap sounds once), MUTE, SOLO and ERASE work per pad,
  REC arms the take, SWING and TEMPO turn on the big wheel (not yet tried on the device). Its eight knobs turn the eight parameters of the selected track,
  with the name and value over each, and the eight keys above the displays pick the knob page (not yet tried on the device). CONTROL switches to the desk for Cypher Modular knobs: group
  buttons choose a channel, the top buttons a page of eight knobs, the encoders turn them, and the displays show the knob names
  and values.
  When an update brings new controls for these desks, the next studio start adds them to your mapping, only on controls it does not use; what you
  changed stays, and the file from before is kept.
- **Controller places.** Any class-compliant MIDI controller can be learned. There are eight places, each with its own learn
  table, so two devices that send the same control do not collide. The CONTROLLERS window lists every device and every
  assignment, shows known devices as tiles in their own layout (Akai LPD8 with its four programs, Novation Launch Control 3),
  and assigns a control to any continuous target, or a button or pad to a switch or a deck action. A Maschine Jam and a
  Pioneer XDJ-XZ are known but not bound.
- **Tablet.** The device page as a touch view (see above).

**Following the synth in front.** With FOLLOW on for a place, the knobs of the selected instrument are put on the controls of
that device and move with you when you select another one. A project track in PRODUCTION or in the workbench, a pattern of a
SEQ deck or a live channel in INSTRUMENTS all count. Factory presets ship for the Launch Control 3, one program set per instrument panel (among them Mono Synth,
Poly Synth, Neuro Bass and the three wavetable synths). The LPD8 has factory layouts for the same six synths: its pads step
the choice fields, with the same programs and pages as the Launch Control 3 buttons. SAVE MAPPING keeps your own layout for a synth and FOLLOW prefers it.
An entry of such a preset can be valid on any MIDI channel. A knob of a project track turned on a controller is written into the
project after a short rest, as one undo step labelled Controller, except where a lane or a clip envelope drives it.

**Following the card in front of the dock.** In the device dock the card in front carries a `CTL` badge, and the controller follows
it: FOLLOW puts the knobs of the card on your device, and SAVE FOR keeps your own layout for that kind of effect. It
held in two tests with a virtual LPD8 (focus, badge, row names, controller values written to the project, one undo step, a removed
card, a saved layout per effect kind). Each pass removes exactly the entries the last pass wrote, also after a restart of the page
server, and a hand-learned assignment stays. The live cards FX3, FX4 and MASTER carry the badge too, and the badge sits on the top
edge of a card without changing its size; these last changes are tested and have not been looked at on screen. Nothing of it was
tried on a real device.

**Tweak and snap back.** Every channel strip of the places has a key `↺ HOLD`. Hold it down (or tap it once, it stays lit),
turn anything on that place (filter, EQ, fader, sends, instrument and effect knobs, the beat FX it is on), then let go (or tap
again): on the next beat everything you touched glides back to where it was, over a quarter beat. What you did not touch is not
written. Two quick taps to let go keep the new sound. The same key can be learned to a pad or button in the CONTROLLERS window
(`Snap back: hold, place A` and so on), and the agent has it too: it holds a place for a number of beats, changes what it likes and
everything comes back by itself. His moves and the agent's moves are kept apart, so neither takes back the other's. A closed page
lets go after two seconds, and Stop Cypher lets go of the agent's holds at once. The XY pad and the morph fader count too. A scene loaded
in between keeps what it set; what it did not set still goes back. With AUTO off nothing the agent turned there is written any more.
Switches and selectors jump back instead of gliding. Tested with a simulated core, not on a controller, and no person has heard it.

**Page targets and macros.** In the CONTROLLERS window a control can be assigned to a page target: hotcue, loop, jump forward or
back, blend, and a send throw: `Throw <place> into send <n> (held)` opens that send of a place, the loop player or a bus while the
button or pad is held and puts it back where it was on release, so one word or one snare goes into the echo (measured with a stand-in
desk, not yet tried on a controller). A pad of the LPD8 or a button of the Launch Control 3 can learn it, and a learned throw lets go
when its controller is unplugged. The S8, the APC20, the Maschine MK2 and the Launchkey cannot learn it; they have throw keys of their
own (see **Throws for every hand**). A loop is 4 beats and a jump is 4 beats by default; a blend takes effect on a running track only after a reload. A block
`Controller macros` lets one knob move up to 8 targets, each reversible (`ADD TARGET`, and `DELETE` asks first; a name has at most 24
characters). A rack macro (`Macro 1` to `Macro 4`) can be learned to a knob, and one sweep is one undo step. An absolute knob picks
up only after it crosses the value: a target outside its range jumps to the nearer end at the first event and follows after the
counter sweep. Seen with injected MIDI at a test instance, not on a device. The `FOLLOW` group of the four rack macros was not tested.

**Launch Control 3.** A preset can hold several programs, each an assignment of the 16 encoders and 8 buttons cut along the
boxes of the front panel of one synth. Page up and Page down step through them, the display shows the program, the buttons step
choice fields such as waveform or filter type, the LEDs carry the colour of the panel box a control belongs to, and the values
go back to the endless encoders so that they carry on from the real value.

**Keys.** The keys and pads of a MIDI keyboard play the instrument in front: the selected project track (armed for MIDI by the
studio while it is in front, nothing written into the project) or a live channel. A note assigned to a button in the learn
table is a button, not a key. One KEYS line in the CONTROLLERS window switches it. A sustain pedal (CC 64) holds released keys for every instrument kind
that keys can play. The pitch wheel bends by plus or minus 2 semitones with a glide of 5 milliseconds, so it does not zip, and
reaches Cypher Modular graphs, kit voices, rack members and hosted plugins; the mod wheel (CC 1) is the output `mod` of the
`note` block and reaches hosted plugins as well. Pedal and wheels were tested, not played by a person. Raw MIDI bend and controllers
may not reach a VST3 built with nih-plug through JACK MIDI; that was not tested again.

**Device window.** `#geraet=<track>` opens the front panel of one instrument track in a window of its own, for a second
monitor. It follows the track in front (or stays on its track), shows the controls of every controller that drives the track in
the layout of the device, and offers LEARN and SAVE MAPPING.

**APC20 as project mixer.** While PRODUCTION is shown, faders 1 to 8 move the tracks of a bank of eight, the master fader the
project master, and Activator, Solo/Cue and Record Arm are mute, solo and arm with their lights. Shift with Play or Stop
starts or stops the arrangement, with Left or Right it steps the bank and with Up or Down the track in front. The bank is framed
in orange, and the track the controllers drive carries a yellow frame with CTL. In every other view the APC20 is the DJ console,
or the page you switched to.

**APC20 dub desk.** CLIP STOP of column 8 turns the clip rows and scene keys into held throws and drops; the same key turns back,
and its light says which page you are on. Hold a pad and a place, a bus or the loop player goes into the dub echo or the spring,
or is cut, or loses its bass; hold a scene key and the drums are gone. Several at once add up. Let go and every send is where it
was, so the tail rings on. Faders and track keys stay the mixer. The echo and the spring are put on FX4 and FX3 when those are
free. Every controller can learn the same keys (`Desk: ...` in the CONTROLLERS window). A held send is also released when the
cable is pulled or a program restarts. When you put a channel on the FX3 insert, the spring the desk loaded there comes off by
itself, so the channel keeps its dry sound.

**Throws for every hand.** Hold a key and that place is in the dub echo; let go and the tail rings on. No mode, no learning, several at
once. On the S8: the FILTER key of channel A to D, and the fourth key above each screen for the place shown there (SHIFT: the spring).
On the APC20 as DJ console: CLIP STOP under a column throws its place, A to F (SHIFT: the spring). On the Maschine MK2: SCENE throws the
groove machine in front (SHIFT: the spring). On the Launchkey, with a groove machine in front: the two buttons right of the pads, the
upper one echo, the lower one spring. The LPD8 learns a throw in the CONTROLLERS window. With the mouse: the small `T` beside the
HALL and DELAY knobs of a Strudel stream, held. The DJ places have no send knobs on the page, so there the mouse cannot throw. A held
key lets go when its controller is unplugged or the page is closed. The AI does the same with one call: `regler` on a send row with
`hold_beats`; while you hold a send it waits, and if you take over a send it holds, your release puts back what was there before.
Tested with simulated controllers and page server, not pressed on the devices, and nobody has heard it yet.

**APC20 and the groove machine.** CLIP STOP of column 7 gives the APC20 to the groove machine in front: faders are the levels of
its units, Activator mutes them, the clip rows are their patterns, row 5 the patterns of the whole machine, and the scene keys
load the first five saved live scenes.

**Morph.** Remember a state A, turn the knobs you want to travel, remember a state B, and ride one control between them: CLIP
STOP of columns 3 and 4 and the CUE LEVEL knob on the APC20 pages, or learned on any controller. Only knobs you moved yourself
take part, and no pattern is changed. A knob that you or the agent move afterwards leaves the ride until you remember a state
again, so nothing jumps.

The APC20 pages, the desk targets and the morph were tested with a simulated device and page server, not on a controller, and
nobody has heard them yet.

Not confirmed on the devices, only by tests that inject MIDI or by unit tests in the core: the Shift functions of the APC20 in
PRODUCTION (taken from a description of the device), mute, solo, arm and the steps of bank and track, the value feedback to the
endless encoders, the display text, the button lights and the step buttons of the Launch Control 3, and keys reaching a live
channel. Faders of the APC20 and the Page buttons of the Launch Control 3 were tried on the units. The MK2 groove mode, the
follow of the card in front, page targets, macros, the LPD8 layouts and the keys into a groove machine were tested only with injected MIDI
or a virtual device. Controllers reach the Cypher Modular tracks of a project (at most 32). A Launch Control 3 in its fixed default mode sends on another channel and does not
match the factory presets. The first press of a step button after a restart or a preset change starts from the value of the
row, not from the project's value.

## Measured

Every number has a date. Measured on the development machine, often under load from other work,
mostly against a silent test sink. Not benchmarks.

| What | Result | Date |
|---|---|---|
| Previewer, command to first sample at the sink | median 8.3 ms over 20 plays (no real audio interface) | 2026-09-26 |
| Previewer, jumps | 8 of 8 targets sample-accurate | 2026-09-26 |
| Waveform of a whole track | 608 ms first time, 32 ms from cache (median of 10 tracks) | 2026-09-26 |
| Key detection | 76.7 % exact and 82.5 % within a neighbouring key, compared with Mixed In Key on 120 held-out tracks | 2026-09-26 |
| Production export against live playback (3 tracks: audio loop, RB-338, frozen Surge XT, 32 beats) | residual peak -200 dBFS, i.e. sample-identical; shifting one track by a single sample turns the test red | 2026-10-17 |
| Audio callback p99.9 with an arrangement playing, quantum 256 | 642 to 789 µs over three runs; 755 to 904 µs with exports rendering in parallel | 2026-10-17 |
| Stems against the warped original (real track, beats 16 to 48, at 124 and 128 BPM), measured with the previous separator, Demucs | warp markers 0.000 samples apart, frame count exact, one undo restores the project exactly | 2026-10-31 |
| Audio callback while GPU stem jobs run next to it (back-to-back BS-RoFormer jobs, arrangement with four Halls playing, quantum 256 and 128) | no frame gaps and no xruns | 2026-11-07 |
| Return Halls on worker threads (arrangement with four Halls, USB audio interface) | callback p99.9 lower at quantum 256 and 128, no xruns | 2026-11-06 |
| Link follower against the studio clock (silent test instance, ten minutes, 128 to 140 to 100 BPM) | beat and bar one within 0.388 ms while the core keeps its cycle (32 ms at worst in the second after a cycle overrun of that instance); tempo within 0.00014 BPM after a ramp; a foreign tempo change gone after 51 ms and never in the studio | 2026-12-05 |
| Link follower against the production studio's core (silent, 90 seconds at 174 BPM, output latency 13.3 ms) | beat within 0.14 ms | 2026-12-05 |
| MIDI clock output (own receiver on the clock port, 128 to 140 to 174 BPM) | 8026 ticks, every one on the exact frame of the tempo map; start on a bar one and stop once per switch; 18 ticks lost in cycles the test instance's core overran; cycle cost with the clock on inside the spread of off | 2026-12-05 |

## Known limits

- **Link is measured on a silent test instance and once on the silent production studio (0.14 ms), MIDI clock on the test instance only;
  neither with a second device on a real network.** While the core
  keeps its cycle a Link follower sits within 0.4 ms of the studio's beat and bar one (see [Measured](#measured)); the test instance's
  core overran its cycle about once a second during the run, and in the second after such an overrun the error reached up to 32 ms
  and a MIDI clock tick can be lost (18 of about 8000). Finding each other was unreliable at first (two of the library's sockets could end up on
  one port on a computer that reserves a port range); the copy of the library the bridge uses was changed in one place, and a
  follower then found the bridge in 20 of 20 tries, within 1.3 s. If a program still does not see the studio, switch LINK off and on.
  The output latency used for Link is read once at the start, a later change of the audio device is not followed, and it was
  only read on a silent sink. The port `cypherdj-kern:clock` has no place in the page's device wiring; it is connected from
  outside. Bar one for Link and for the clock start is every fourth beat of the studio clock, whatever the time signature of a
  project says.
- **Decks keep their pitch at any master tempo, in real time, including during a tempo ramp.** After each
  deck event (start, jump, hotcue) a bridge of about 0.1 s plays in varispeed until the stretcher takes over.
  A deck started by hand does not start while a tempo change is pending or ramping: from the moment the tempo
  changes until the end of its one-bar ramp, which begins on the next downbeat.
- **Traktor Kontrol S8 and Maschine MK2:** the S8 layout of 2.0.0 was built against test doubles. Its screens, lamps, line inputs and MIDI sockets
  were checked on the unit; its keys, knobs and pads have not been played by a person yet, and neither has the MK2.
- **Breeding presets:** the 84 bred factory presets were heard on the bench and kept one by one. The breeding of effects is newer: measured, and what
  its drafts sound like is for the listener to judge.
- **The live pictures** show at most two points at once.
- **Other DJ programs:** a collection.nml file is taken over (see above), without its beat grids: the studio keeps its own, and cues sit on those. There
  is no import from other libraries. The import was tested with made-up files, not yet with a grown collection. The CDJ page writes
  sticks for players and only reads a stick that rekordbox made. Timecode vinyl and CDs do not work, and a CDJ or XDJ does not control the studio.
- **Hardware synthesizers and drum machines** get notes, controllers and program changes over one MIDI cable each (two device
  ports, so two instruments on their own cables, or more on one cable by channel). The studio cannot render their sound: it is
  recorded in real time from their input. Their notes were measured at the studio's MIDI port in a silent test (every note on the
  sample of its clock tick, five minutes each at 60, 145 and 174 BPM), not through a MIDI interface and not on a real instrument.
  A studio program that is killed cannot send note off; the notes end when it has restarted.
- **Data of 1.x** has to be converted once ([INSTALL.md](../INSTALL.md#upgrading-from-1x)); controller assignments learned onto the
  two loop decks of 1.x are not converted.
- Linux with PipeWire (JACK API) only; the package is built for Ubuntu 24.04 and 26.04. A release
  candidate of an earlier package played the demo for 15 minutes through the built-in sound card of a laptop (speakers muted, nobody
  listened): no dropout reported by the studio, two counted by PipeWire at the card, no comparison run without cypher-dj. Pro-Audio device
  profiles cannot be used as outputs or headphones yet (their ports are numbered, the core needs a left and right pair).
- The headphone path has been checked for signal and level on one USB DAC; its latency and unplugging and
  replugging a device have not been measured.
- Bar one (the downbeat) is decided by a vote: where the track becomes audible, where the kick comes back after a break, the first kick, and the beat
  tracker. Against 292 grids and cue points set by hand in Traktor it matched 99 % (289 of 292; 98.6 % on the 215 of them that were not used to tune the
  rule; the earlier rule 92 %); about 1 in 100 tracks shows "downbeat?" and needs a look. The sample is techno, tech house and house of one library, and the
  reference is the owner's habit of setting a cue on the start of a phrase: breakbeat, drum and bass and live drums are not covered. Tracks that start with a
  pickup or never drop the kick have fewer witnesses.
- The instrument round trip (core to Surge XT and back, about 11 ms) is compensated by sending notes early;
  the value was measured against the real instrument at one audio buffer size (256 frames); the offset scales
  with the buffer size and has been checked in software at 128 and 512.
- Human and agent are told apart by a label on localhost. That is a convention, not a security boundary.
  Do not expose the ports to a network. Since 2026-12-07 a web page open in your browser on another site is refused by the hub and the
  cue server (Origin and Host are checked), and the page server refuses its POST requests; programs of your user are not stopped. The optional tablet access
  is the one exception: it listens on your
  home-network address only when switched on, and every request except the one-time pairing link needs a pairing cookie.
- Agent keys separate agents from each other, not from other programs of the same user: any program of that user can
  read the key file or act as the person at the machine.
- The optional measurement rule covers decks only.
- Stem separation is fast only on an NVIDIA GPU with CUDA and about 4.5 GB of free video memory (six stems); without a GPU it runs on the CPU
  with four stems, about 30 s per minute of audio and about 1.6 GB plus 0.2 GB of free main memory per minute of audio, and a busy GPU is never replaced by the CPU on its own (the menu offers it). Up to 600 s of source per run. The weights of the model are downloaded from their
  Hugging Face repository (checked by sha256), which does not state a license for them: see
  [THIRD_PARTY.md](../THIRD_PARTY.md) before any commercial use.
- Stems are not sample-identical to the warped original: summed after warping they left a residual of about -8 dB when
  measured with the previous separator (31 October, not repeated with BS-RoFormer), so do not play them together with
  the unmuted original.
- An energy fingerprint is planned for the workshop, not built. An
  experimental cue-suggestion pipeline is included as a separate research tool.
- Key detection is weak on major keys (the test library is almost all minor).
- Learning from the human's judgement is planned, not built.
- The build-out of the synthesizers (12 and 18 November) was measured on synthetic signals; its new controls have not been judged
  by a listener yet. The Cypher Modular VST3 plug-in exposes all 64 knob parameters.
- Production: two hosted instrument slots (Surge XT or a third-party plugin). Our own insert devices come from a
  pool per project: 160 compressors and 160 EQs (one of each for every track, group, return and the master), 32 saturators, 8 limiters, 8 utilities, 16 gates, 8 three-band compressors, 16 Cypher Modular effect stages, 32 transient shapers and 16 three-band imagers, at most five stages per strip (and at most 16 stages of the EQ may be linear phase). Third-party
  plugins: at most eight effect hosts at a time, at most 16 lanes and 16 controller knobs per plugin stage (lanes
  change in steps of 20 ms, not sample-accurate), a sidechain key only for plugins with four audio inputs, no CLAP, a
  multi-plugin VST3 bundle needs the shim module from the install (without it only its first plugin loads), and a
  project with an active plugin stage takes as long to export as the song lasts. The limiter stage detects true peaks (4x oversampled), and on the master chain it sits before the production master fader. Automation lanes cover fader, pan, mute,
  solo, four RB-338 parameters, insert stage parameters, the rack macros and Cypher Modular knobs. Takes and comping work on audio and instrument tracks (slice 1 of comping was heard on 2026-11-04; a tour step proves the comp in the exported audio); MIDI takes
  come from a recording over a loop (one take per pass); bounce and merge refuse a track that has insert stages. Export
  is refused while the transport is running. The live track meters show sample peaks; loudness per track is measured offline.
  The master meter measures the master output as heard, so a playing deck or the set limiter is included; its
  integrated value counts only what was measured while the page or the agent read it. A/B on the master is matched
  from one offline measurement of the loop range, not continuously.
- Export formats: delivery files are WAV, FLAC, MP3, AAC, OGG and Opus; no DDP image for a CD pressing, and a WAV gets no
  picture inside (its cover is a copy next to it). The cover is a path typed into the dialog, with no picker. No loudness
  normalisation: a target only reports, and the mix is never changed. Dither exists at 16 bit only. The files of a
  per-track set do not add up exactly to the mix, because each one passes the master chain alone. The per-track set is
  not available while a plugin stage is on.
- Time signatures are n/4 only, 2/4 to 12/4. Eighth meters such as 6/8 and 7/8 are not built: the denominator is fixed at 4.
- Tempo map (PRODUCTION): at most 31 entries between 60 and 200 BPM. An unwarped audio clip cannot cross a tempo change unless it
  was rendered or recorded under the map. While you have overridden the map by hand or switched it off, freeze, resample and
  recording refuse, and an agent's live tempo ramp is refused while a map plays. Loop recording needs the same tempo at both ends of
  the loop. Not yet judged by a listener.
- The mix tools are costly at their maximum: with every gate, utility, multiband and limiter switched on at once, with
  true peak, the callback did not hold its cost gate in most runs of 60 s (2026-11-03). With the tools off, with the limiters
  built, or with a typical setting it held the gate in every run.
- The multi-core paths were measured on one 8-core machine. The channel limiters on the DJ buses are off by default.
- Sounds saved from a loop into the pattern channels play at their recorded speed, and parameter rides on the
  hosted instrument keep their duration in seconds; neither follows tempo changes yet.
- Sample instruments: 16 voices per instrument, 32 when the instrument has release zones or its zones span more than 40 keys; no streaming from disk (a pack is memory-mapped, so the first notes
  after a reboot may read from disk), and instruments are not levelled against each other. A sample instrument can cross-fade
  between neighbouring keys and between velocity layers (`taste_blende`, `vel_blende`) and the release level can follow the hold
  time (`frei_halte`); the route `POST /sampler/instrument/blenden` sets them. It can be imported from an SFZ file (headers,
  inheritance, defines, includes, loop modes) and exported as SFZ, with the cross-fade values stored as `cypherdj_*` opcodes that
  other players ignore. SFZ has a route, agent actions (`sfz_import`, `sfz_export`) and a screen: an .sfz file in the SAMPLES tab is a row of its own with
  AS INSTRUMENT, and the report under it says what was ignored, left out or approximated. The MAP button of an instrument row shows
  its zones as a grid. The limits are
  1024 zones, 600 seconds of audio per file and a size limit per pack. Other sampler patch formats are not read, and samples in a
  protected vendor format are not listed. Built and measured; the cross-fades and the SFZ round trip were tested (the round trip on
  a free piano library of 75 zones), not yet judged by a listener. A change of KEY XFADE, VEL XFADE or REL HOLD on the
  instrument shelf reloads a track that plays the instrument (tested, not yet seen in the running studio).
- Many moving parts: Rubber Band, JACK/PipeWire, ffmpeg, Node.js 22.18+, Python, and optionally
  Strudel, Carla and Surge XT. See [INSTALL.md](../INSTALL.md).
- The library search reads a catalog that you build yourself from your own folders with `djk-bibliothek dazu <folder>` and `djk-bibliothek bauen`. See [INSTALL.md](../INSTALL.md#10-your-own-folders-optional).
- Parts of the code comments are in German, and so are field names and code words of the interfaces (`regler`, `warp_setzen`). The docs and the interface are in English.

## Journeys

Six chapters walk through the core of the studio. Each one also has a tour script that walks its steps against a running test instance.

- [Journey 0: bring your own sounds](journeys/j0-own-sounds.md): from a folder of samples to a kick you hear in a drum track
- [Journey 1: DJ](journeys/j1-dj.md): two files to a recorded mix
- [Journey 2: play a live set](journeys/j2-live-set.md): loops, a Strudel pattern, a SEQ pattern and scenes without a dropout
- [Journey 3: make a song in PRODUCTION](journeys/j3-production.md): an empty project to a WAV file
- [Journey 4: design a sound](journeys/j4-sound-design.md): one sound from a fresh project to a saved preset and back into a second project
- [Journey 5: let an agent play the studio](journeys/j5-agent.md): connect an agent, see what it can do, take a control back, Stop Cypher

## Labs

Some features are built but not yet proven, or are not offered as a finished part of the studio. They are marked **LAB** (tooltip: "experimental, may change") wherever the page has a control for them. They can change or be removed without notice. The journeys (see [the six journeys](journeys/j0-own-sounds.md)) walk through the core. What was added after they were written is part of it too and is listed here with how it is covered: LINK and CLOCK, the tempo map, the TAKT-16 and RB-338 groove machines, the large Strudel view, the track structure on the deck with CUES and the thirty effect devices of December, the tracker view with its keyboard entry, FX column and instruments shelf (not the import of MOD files, which stays a lab), and with 2.0.0 the eight places and the loop player, stems on a track deck, the live pictures, breeding presets, scenes with groove machines and prepared moves. No journey drives them. Each is covered by its own tests, and by the measurements in the section [Measured](#measured) where that section names one. They are labs only where the page marks them **LAB**.

Features with a control in the page:

- Prepared sets (free collections of tracks for a planned set)
- Collections (named lists of samples, presets, devices)
- FX unit 3: the remix graph as insert on any channel
- Take a running deck loop into a loop cell
- Record a mixer channel or the master into a loop player track
- Loop sets (saved arrangements of cells)
- Strudel pattern library
- Export a deck loop as a live module, stems follow in the background
- Module library: save a group, insert it into a project
- Send a module into the SEQ deck
- Tracker: import of MOD files
- FIND SOUND: a variant round to improve a Cypher Modular sound, or a walk along a build path
- Mix variant round (FIND MIX): up to three candidate changes of the mix, heard against the current mix
- Jam in STUDIO: Strudel text on a track, rest, scenes, jam log, song draft from a take or a scene order
- Remix device (graph on the FX 3 insert)
- Traktor S8 (HID, displays, LEDs, loop player mode) (its row in the CONTROLLERS list)
- Akai LPD8 (its row in the CONTROLLERS list)
- Novation Launch Control 3 (its row in the CONTROLLERS list)
- Maschine MK2 through the `cypherdj-pult` bridge (its row in the CONTROLLERS list)
- Tablet pairing (control from a tablet)
- XDJ-XZ and Maschine Jam bindings (its row in the CONTROLLERS list)

Labs features without a control in the page (hardware, operations, or only reachable by name or through the agent tools):

- What fits after this track (tempo, genre, Camelot move)
- Never-silent fallback (emergency lane when a source fails)
- Tags, RELATED items and saved searches in the browser (tools `tags` and `verwandt`)
- Beat FX tuned for the XDJ control scheme
- Scene follow actions (field `folge`): stored in the project, not acted on yet
- Export a loop cell as a module or to the workshop
- A loop as a Strudel sound (rec0, rec1, ...)
- Blend a module stem between original and new instrument path
- Adapt a module to the key of the master deck
- Live dock with module cards: the device dock of the DJ and live places, with cards for instruments, effect stages and the master
- Launchpad Mini MK3 as SEQ grid
- Time signatures n/4 (2/4 to 12/4)
- Time signatures 6/8, 7/8 and other eighths (not built, see Known limits)
- Plugin parameter learning and panels: the panel is built automatically from the parameter list of the plugin, own panels are not built
- Windows plugins through yabridge and Wine
- Native Instruments (Kontakt) route
- Stem separation of an audio clip (drums, bass, other, vocals; BS-RoFormer on the GPU, htdemucs on the CPU): guitar and piano are placed as well when they carry signal
- Loudness per track, offline on request
- Structure and cue suggestion pipeline
- Stream bounce: record a Cypher Modular instrument into a project in one call
- Several channel inputs (audio interface profiles)
- Cypher Labor (experimental block)
- Device tool `geraete_lage` (audio and MIDI inputs)
- Demo overlay on the page (`ansage`)
- Agent skills shipped with the public package (`djk-live`, `djk-jam`, `djk-production`, `track-analysis`, `djk-craft`, `djk-measure`, `djk-set`, `djk-release`, `djk-stage`, `session-to-track`)
- Hermes Agent profile `music` (`hermes/`): the studio's agent as a ready profile for any model
- Command-line player for the agent (`player_cli`)
- Emergency guide (`djk/start/EMERGENCY.md`: no sound, a start that fails, stopping)
- Fast test tier (`fast.py`: only the tests a change touches)
- Akai APC20: PRODUCTION functions with Shift
- Dub desk and morph: held throws and drops, and the morph fader, as learnable targets; APC20 DESK and groove machine pages

## STAGE

The STAGE button opens a window of moving pictures for a third screen or a projector. The pictures follow the master: with nothing on it the screen is black, the headphone cue alone moves nothing. Kick and snare come from the pattern of a running groove box; if its kick is stopped or muted, the pictures stop hitting and, with the scenes on automatic, turn to fog. A box without a kick track, a deck or a stream is followed by the beat clock instead. In a sliced break every trig counts as a hit. A Build Up closes the picture from above and below and the drop flashes. Six scenes: light tubes, line press, step tape of the box, tunnel, the place of the running box in torn block letters, fog. Keys 1 to 6 hold a scene, 0 lets the scenes change every 16 bars, F is full screen. Checked with a stand-in for the studio only: processor load not measured, not tried with a running studio, and no person has seen it yet.
