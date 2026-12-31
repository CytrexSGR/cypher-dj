# Changelog

One entry per public update, newest first. Each entry names what changed for someone who plays, produces or
builds cypher-dj.

## 2026-12-31, sixty-ninth update

Instruments and presets that sound like a band, playing knowledge for reggae, rock, funk, disco, pop and jazz, and a visual stage that an agent
can run. Source update; the package stays 2.1.0.

**What has been heard and tried:** the guitar, the horns and the drum kit were played in long live sessions in the maintainer's studio and a person liked them.
The 140 presets made from them and the examples in the new genre cards are measured and checked in software; most of them have not been judged by
ear yet.

**After an update from a source checkout:** restart the studio and run `djk-starter --nur graphen` once; the audio core did not change since the
sixty-eighth update, so there is nothing to rebuild. With Hermes, run the installer of the Hermes profile again and restart its gateway, otherwise it does not see the new tool `stage`.

### Sound

- New instrument **Backline** (`synth-backline`): an electric guitar or bass with its amplifier and pedals in one graph, from clean to high
  gain, with a palm mute that the velocity can play. Notes can be pulled up from below and take a late vibrato.
- New instrument **Backline Solo** (`synth-backline-solo`): the same with one voice, for solo lines.
- New instruments **Brass Player** (`synth-brass-player`) and **Brass Section** (`synth-brass-section`): trumpet, trombone or sax where
  velocity and note length drive breath, scoop, cry and vibrato; in the section every player has own tuning, timing and place.
- New instrument **Loft Kit** (`drums-loft`): a recorded acoustic rock drum kit with velocity layers and alternating takes. `djk-starter`
  builds its sample pack on your machine from CC0 recordings.
- 140 new factory presets for reggae, ska, rocksteady, dancehall, dub, rock and pop: horns, leads, guitars, basses, keys, pads
  and drum kits that answer to velocity and note length.
- New genre words for searching presets: `reggae`, `dancehall`, `ska`, `rock` (including heavy and metal), `pop`, `jazz` and `nu_jazz`.

### Playing knowledge for agents (`djk-craft`)

- New genre cards: rub-a-dub and lovers rock, dancehall, ska and rocksteady, rock from classic to heavy with the live way from techno into rock and
  back, funk and disco, pop with a band, jazz, nu jazz, tribal house and tribal techno.
- **How a part sounds played by a person** (`references/person.md`): bends from below, late vibrato, breath, a clock of its own for each player and
  repeats that differ.
- The genre cards that were there are checked against sourced research; the schranz card is corrected.

### Stage

- **cypher-vision**, the visual stage, is an optional add-on on the settings page: start and stop it, choose world and set, and see what the open
  windows draw. It is a repository of its own: https://github.com/CytrexSGR/cypher-vision
- **New agent tool `stage` and agent skill `djk-stage`:** an agent starts the stage, chooses set and world to the music, shows a title and announces
  the break and the drop on the bar.

### Fixed

- **Strudel editor:** the next pattern replaces the held text of a stream that was silenced.
- **Strudel folder:** a linked folder is granted by its real path.

## 2026-12-28, sixty-eighth update

From a rough version to a finished track, instruments that follow how hard you play, notes and synth sounds from a recording, and two fixes
to 2.1.0. Source update; the package stays 2.1.0.

**What has been heard and tried:** all of it was measured in software and runs in the maintainer's studio. The way of working in the new skill
comes from a track a person listened to and accepted. The amp, the velocity answer, NOTES and WAVETABLE have not been judged by ear yet.

**After an update from a source checkout:** rebuild the core, restart the studio and run `djk-starter --nur graphen --nur kits` once.

### Producing with an agent

- **A crowded drop shows in numbers:** the new tool `proj_count` lists how many tracks, bass lines and notes play every four bars, against the bars
  that hit. It needs no render and names muted tracks.
- **New agent skill `session-to-track`:** from a rough version to a finished track over several versions. It lists what a listener said
  ("mechanical", "glued on", "a mess"), what the cause was and what helped, from one hard techno track that took thirteen versions. The
  Hermes profile carries it too.
- **Production sheet:** the check no longer says that a track sounds where only an empty clip is left.
- **Sound check before a set:** `gewissen {aktion: "sound"}` measures kick against bass and the stereo width.

### Sound

- **Velocity:** 85 more instruments follow how hard you play. The last knob, `Velocity`, starts at 100 % on an instrument you load now and at 0 in
  everything you saved, so your projects sound as before.
- **Amp** (`fx-amp`), a new effect: a guitar amplifier with cabinet and a little room, nine knobs and eight presets, from a clean steel
  guitar to a hard rhythm sound, also for a synth bass or a stab.
- **WAVETABLE:** a steady note in a recording becomes a synth instrument. Drums and chords are refused with a reason.
- **NOTES:** chords and melody of a deck, a loop or a module are read into a muted SEQ pattern. A sketch, not a transcription: expect about every
  fourth note to be wrong or missing.
- **Golem and Talker** reworked: knobs that cannot be heard rest, and three Talker presets are turned down below -1 dBFS.

### Studio

- **Block size** is a setting (`CYPHERDJ_QUANTUM`: 128, 256, 512 or 1024 samples, 256 as before). 128 held only on a quiet computer.
- **Collection import:** files with stacked ID3 tags and tracks with a length in whole seconds are found.
- **Controllers:** the speed of endless knobs can be set per place.
- **Experiment, data rave** (`djk/net`): the earthquakes of the last day play a piece on the studio, the strongest one is the drop. Two pieces, a
  sketch that is not being worked on at the moment.

### Fixed

- **Listening bench:** the LISTENING BENCH button in PRESETS opens the bench again. In 2.1.0 a click did nothing.
- **Presets applied by the agent:** a knob that came too late for its beat is sent again, so a preset no longer stays half
  applied (seen on 2.0 and 2.1).
- **BEAT** keys are hidden while the drum model they need is not installed.

## 2026-12-25, sixty-seventh update (2.1.0)

Release 2.1.0: new instruments and effects, tools for playing live (throws, GRAB, LIFE, GROOVE, Build Up), a sketch of a whole
track from one box, your collection from another program, and real evenings that turn back into projects.

**What has been heard and tried:** this was built and measured in software (offline renders, a core without a sound card,
tests in a browser and simulated controllers), and on 25 December a full set was played with it. Not every new instrument, effect,
preset, factory box, drum kit or pattern tool has been judged by ear one by one; nobody has played hardware tracks with a real
instrument or pressed the new pages and keys of the controllers.

**After an update from a source checkout:** rebuild the core, restart the studio and run `djk-starter --nur kits --nur loops`
once. Core and page server have to be updated together.

### Playing

- **Throws:** hold a key or pad and a place, a bus or the loop player is in the dub echo or the spring; let go and the tail rings
  on. Several at once work. With the mouse: the small T beside HALL and DELAY of a Strudel stream. Which keys: see Controllers.
- **GRAB** takes the next 1, 2 or 4 bars of a place or the loop player and lays them out as a new break track in a free groove box,
  in time, to rearrange by steps, pads or LIFE. Tested with a simulated recorder; not heard yet.
- **LIFE:** every groove machine has a knob that lets its pattern change by itself. At 0 it plays as written. Up to 60 the drums
  keep the kick, the beat and the offbeat hat and add ghost notes, drops, small shifts and rolls; above 60 they rearrange. Bass and
  acid lines keep root and rhythm and change accent and slide, further up octave and passing notes. **KEEP** writes what you just
  heard into the pattern, **AGAIN** repeats it while held. Your patterns are never changed by LIFE itself.
- **GROOVE:** lay the timing and accents of a loop, of a track or of eight factory grooves over the hats and percussion of a groove
  machine, 0 to 100 %. The kick stays. Checked on note lists, not heard yet.
- **SWARM, two knobs:** turn up the amount and extra percussion comes in by itself on a free stream, only on the steps your kick and
  patterns leave free; the width lets it wander further. Both can be learned on a controller.
- **The run:** write `A 2x, break 1x, B 3x` into the RUN field and press GO: named parts play one after the other over all groove
  machines, streams and knobs, each on its bar.
- **CUE before it goes live:** loop player, SEQ places and machine places play a cell or pattern on the headphones first, at the
  live tempo and key. Cypher can put its next part there too.
- **Snap back:** hold `↺ HOLD` on a channel, turn anything on that place, let go: what you touched glides back on the next beat.
  Tested with a simulated core, not on a controller.
- **Practice room, first slice:** practise swapping the bass between two channels; after each try one sentence says how it was. It
  starts only while nothing plays and puts everything back. Not yet tried on the controller.
- **Four free fields** in the DJ view, each holds any place; the view follows the screen keys of the Kontrol S8 (restart the
  controller bridge once). Every place can have **a window of its own** for another screen, and RESTORE WINDOWS brings them back.
- **On the decks:** IN and OUT loop keys with movable flags; Shift+drag moves the beat grid; a track without stems is separated
  when it is loaded and the stems come in under the playing deck without a gap.
- **STAGE:** six drawn scenes for a third screen or projector that follow the beat. Processor load not measured, not tried with a
  running studio, not yet seen by a person.
- **HISTORY** lists what was audible on the master, evening by evening, and gives every REC MIX recording a title list.
- A scene now brings back every knob in one load, and the first step on an empty track plays at once.

### Sounds

- **New instruments:** Ping (wood, glass and bleeps from one struck voice, 10 sounds), Stab (a whole chord from one key, 14 sounds),
  Glide Sub (a long tuned bass drum as a bass, 10 presets), Rumble Kick (kick and rumble in one voice, 11 presets), Engine Room
  (a machine hall for intros and breaks, 8 presets) and Dub Siren (12 presets). Organ, organ bass, reggae bubble and string sounds,
  and more acid, sub, hoover, stab and blip presets for the devices you have.
- **New effects for the moment:**
  - **Build Up:** one button to the drop, 1 to 32 bars; eight sounds.
  - **Exit:** hold one key and the channel leaves within 1 to 8 bars as echo, wash, sinking filter or small radio; six sounds.
  - **Punch:** eight held buttons (cuts, phone, crush, metal, room, echo throw, smash); six presets.
  - **Mangler:** half time, stutter, reverse and tape stop by hand or from a 16-step pattern; ten presets.
- **New effects for the sound:** Filter Motion (draw sixteen bars of filter, ten presets), Pump, Rumble, Press, Level Keeper,
  Shift Echo, Tape Dub, Voice Box (your voice as part of the track), Grain Cloud (freeze what plays), Chord Resonator, Old Sampler
  and Talker (a filter that speaks).
- **Four effects in a row** on every place, the loop player and the master, reordered while the music runs, and **18 ready rows**
  that load a whole chain for one moment. A row replaces the chain.
- **XY PAD** plays any effect of a channel with one finger. Effect presets now load their effect, effect windows use their width,
  and step patterns can be drawn in one stroke.
- **Factory boxes by genre** and **factory breaks**, to load and play. A free box starts with sets for drums, bass and chord, acid,
  break and jungle; you add, swap and remove tracks.
- **21 factory loops** for the loop player, rendered on your machine at install, plus one loop of every factory break.
- **A card for every device** says in one line what it is for. Menus and controller displays show device names, not file names.

### Producing

- **SKETCH:** one key in PRODUCTION lays a groove box out as the first version of a whole track (club techno, tech house, schranz,
  drum and bass or dub, about 4, 6 or 7 minutes), one undo step. Tested on the notes; not heard yet.
- **Your evening as a project:** the set journal now keeps tempo moves, machine knobs, launches and marks, and recordings that were
  refused before convert (tried on three real ones). `8 MIN TRACK` in HISTORY turns a part of a set into a project, with the
  recording of that stretch muted below as `LIVE`.
- **REV and DUCK** on every track of a groove box: its own hall, and ducking by the kick or another track. Each box with REV uses
  one of the eight returns. Not yet judged by ear.
- **Drum pattern from audio:** the BEAT key turns a deck, a loop cell or a drum stem into a pattern you can play, and writes a muted
  bass pattern too where it can read one. A track without stems is split first, which takes the graphics card for a moment. Open
  hats are often missed: check before you play it.
- **Hardware synths and drum machines** can be the instrument of a track, in time with the studio. Their sound comes back on their
  input. A project with a sounding hardware track is not exported: record it onto an audio track first. Timing was measured at the
  MIDI port; MIDI interface and cable are not.
- Exports and bounces may be 2048 beats long (before 1024). A failed export says why, next to the EXPORT key.
- MACHINE TO ARRANGEMENT keeps the mix of the box, and an empty song takes its tempo.
- A project the core cannot load says why instead of playing the previous one. Knobs in the automation menu have their names.

### Controllers

- **Throw keys without learning:** Kontrol S8 (FILTER keys and the fourth key above each screen), Akai APC20 (CLIP STOP of columns
  1 to 6), Maschine MK2 (SCENE) and Launchkey (the two buttons right of the pads). SHIFT or the lower Launchkey button gives the
  spring. A learned throw lets go when its controller is unplugged. Tested with simulated controllers, not pressed on the devices.
- **APC20:** CLIP STOP of column 8 is a page of dub throws and cuts, column 7 the groove machine. CUE LEVEL is the headphone
  cue/master mix (not checked on the device).
- **Maschine MK2:** note repeat, pads that fit the track (drums, keyboard, slices, 16 levels), mute, solo, erase and record. No pad
  stays sounding after unplugging.
- **Held buttons** can be learned, and two sounds can be **morphed** with one fader or knob.
- **New desk mappings reach your copy** of `controller/pult.json` at the next start; what you learned stays, the old file is kept
  as `pult.json.bak`. A control you once removed can come back one time.
- The SWARM knobs, LIFE, KEEP, AGAIN, GRAB and the loop keys can be learned.
- No level jump when the APC20 faders change between DJ console and PRODUCTION, and its lamps come back after a replug.

### Library

- **Bring your collection:** drop a Traktor `collection.nml` on the browser and take in playlists, cues, loops and ratings for the
  tracks you have. Beat grids are not taken. Tested with made-up files, not yet with a grown collection.
- Tags of WAV and AIFF files are read. Presets are found by genre words (`hard_techno`, `schranz`, `hypnotic`, `rave`, `dub`,
  `jungle`), also from the search field of the BROWSER.
- Stem versions stay below 40 GB; tracks, cues and grids stay. Removing whole computed tracks to make room stays off until you set
  `CYPHERDJ_STORAGE_EVICTION=1`.
- CDJ export: read-only source files export, a stick lock left by a crash no longer blocks, a corrected key and tempo win, and a
  bar one set by hand reaches the stick (an older one with the next correction of that track).

### Agent

- New in the hand: hold a control for a number of beats; groove machine actions from LIFE to drum pattern from audio; a Voice Box
  sound and a spoken announcement in one call; marks in the set journal ("that was good"); a part of a set as a project.
- **Set watch:** one line to the agent when too much sounds at once, a trick comes back too often, or a set goes too long without
  a rest or in one key. Nothing is refused.
- **A visible plan:** the next blocks of a set appear as one sentence per step before they run, with a NOT key you can learn.
- A track is built in seven passes with a critic after each, noted on a production sheet in the project.
- New genre cards in `djk-craft` (jungle, dark rollers, half time, schranz, rave, hypnotic and more).
- Stop Cypher, `abbrechen` and `stille` now also end the agent's running ramps, held controls and waiting loop starts.

### Stability

- **Less dropping out:** a sound server that pauses for up to two seconds no longer restarts the audio core (not tried with real Bluetooth headphones), a resting synth costs no processor time, and heavy
  helpers (track preparation, stem split) keep off the processors of the audio core.
- **Full sets with effects:** the audio core needs about 40 % less time per block in a full set. Effect chains of several channels and heavy
  instruments are shared between processor cores, and silent voices and tracks rest. A set of three groove machines and the loop
  player with six channel effects had several hundred gaps a minute before; now it ran nine minutes without one. Measured on one
  computer with eight cores and a silent output, then played live on 25 December without a gap. A few factory sounds with detuned oscillators may beat
  slightly differently after a rest.
- Streams no longer lose kicks after the audio core has restarted several times.
- **Sound fixes:** EQ low cuts, bells and shelves below about 150 Hz follow their curve again; no more old sound from a silent EQ
  band; no click when Phoenix strikes a sounding voice, no saturator spikes, a soft end of the remix pad roll; note repeat keeps
  its speed when recorded.
- Long recordings stop without freezing the page, a recording left running is stopped at shutdown, and long renders keep their
  playback file while you edit.
- A newer load wins over a slower one (decks, loop cells, scenes), mono loops keep their level, and moving or deleting sections
  keeps the tempo. Pasting a clip keeps the whole clip.
- A project version plays the kit it was saved with, and tuning a kit again keeps the copy that saved projects use.
- Broadcast in Opus is playable again after a reconnect.
- Surround cards: automatic headphones leave the rear speakers alone.
- The studio starts from a home folder with an umlaut or a blank and from a folder behind a symbolic link.
- Fewer connections per window, so many windows no longer block each other. The Remix window shows its controls below 1900 px.
- Factory devices follow an update; devices you changed stay as they are.

## 2026-12-24, sixty-sixth update (2.0.0)
- **Instruments answer to how hard you hit.** Instruments you load from now on follow the velocity; what you saved sounds as it
  did; the knob is called `Velocity`. It is the last knob of the drums, basses, synths and effect instruments that had no answer
  of their own. Put one onto a channel, a SEQ, a groove machine or a track and it starts at 100 %: velocity 40 is about 12 dB
  softer than velocity 100, and drums, plucks and basses are also a little darker when soft. A hard note gets up to 2 dB louder
  only where the instrument has room under the peak limit: drums, percussion and many plucks, pads and leads are already at it,
  there velocity 127 is as loud as 100. At 0 % the instrument plays as before at every velocity,
  and that is what your scenes, projects, presets and boxes keep. Turn the knob up wherever you want it. Measured on rendered
  audio; nobody has listened to it yet.
- **After the update:** the core has to be rebuilt and the studio restarted, because the instrument files carry a new field.

## 2026-12-23, sixty-sixth update (2.0.0)

Release 2.0.0: eight places and one loop player, recording from any strip, pictures of the real sound inside the devices, presets
bred from the ones you keep, and groove machines that are part of your scenes. Projects have a new format.

- **Upgrading from 1.x, once:** this release stores projects as `cypherdj-projekt/4` and reads no older format. Projects, saved
  versions, the live set and loop sets of 1.x are converted with a tool that ships beside the program
  (`tools/convert-1x`, [INSTALL.md](INSTALL.md#upgrading-from-1x)). It has a dry run, keeps every file it changes, and 1.x cannot
  read the result, so that copy is the way back. A 1.x file that is opened is refused with a sentence that names the tool and is
  left as it is.
- **Also changed for someone coming from 1.x:** everything that plays on an arrangement track is 3 dB louder against your DJ
  tracks, because a centred track now passes at 0 dB; recorded loops come back as loud as they were recorded. In a source
  checkout the previewer and the core have to be rebuilt and the studio restarted.
- **Your own tracks with the package:** `cypher-dj workshop` sets up what `PREPARE` needs in your own folders (PyTorch for the
  CPU, the beat model, the stem model; about 450 MB), without root and without a GPU, on Ubuntu 24.04 and 26.04. Until then
  `PREPARE` answers with that command. The key it names can be a major key now; without libKeyFinder every track was given a minor one.
- **The first evening on a fresh Ubuntu:** the first project after a start opens in about 2 seconds; it could take 30 there. The
  studio also starts when the default output has brackets, a colon or an apostrophe in its name, as a monitor on HDMI or a pair of
  earphones often has; 1.x refused that. `ADD FOLDER` with tracks now lists them at once on an installed package, and they can
  be queued for `PREPARE NOW`. On a slow or busy computer `cypher-dj start` waits longer, and tries a second time before it gives up.
- **Eight places and one loop player:** the DJ view has the places A to H, each named by its letter, and a loop player with eight
  tracks of eight cells that is always there. It replaces the two loop decks. Places A to D can play a track deck; every place can
  hold a SEQ deck or a groove machine, and one of them the Strudel channels. Loop sets keep the mixer of their tracks.
- **The TAKT-16 has drum sounds:** a new machine starts with a full kit on its sixteen tracks: kick, second kick, snare, clap,
  closed and open hat, ride, crash, two toms, two percussion sounds, rim, bass, stab and effect. Three kits come with the program
  (Techno, Hard techno, Dub and drum and bass), rendered from the studio's own instruments. The SAMPLE bar of the selected track
  shows the wave: its arrows step through sounds while the pattern plays, its two edges cut start and end without touching the
  file. Drag a sample from the browser or a drum rack pad onto a track's row of the machine on the DJ view, or a sampler cut onto a
  track in the STUDIO; LOAD KIT fills all sixteen tracks from a kit or from a folder of drum samples, sorted by their names, and
  UNDO LOAD takes the last load back. At most 30 seconds of a sample play on a track; files over one minute are cut in the sampler
  first. An exported project zip brings the drum samples its tracks play. A machine from an older project keeps the sound it had.
  The agent has the same through the tool `maschine` (actions `klang` and `kit`).
- **Record from anywhere:** every strip (the places, the loop player, the master) has a REC key that records into a loop player
  track of your choice, before or after the fader, for 1, 2, 4, 8 or 16 bars, or open until you end it (at most 16 bars). A drum rack pad can resample
  the master or a place.
- **Anything on your sound card as a deck:** a turntable, a synthesizer, a guitar or a microphone sits on any place A to H like a
  track, with its strip, its effects and the loop recording. New device asks what it is, finds the input you make a sound on and
  keeps it by name; a wrong switch on the back of a Traktor Kontrol S8 is named. The agent can only use an input you released for it.
- **External instruments in time:** a drum machine or a synthesizer on a MIDI cable runs on the studio's clock while it sits on a
  place. RUN starts it on the next bar one, ALIGN measures how late its sound comes back, and the studio then sends that much
  early, so it lands on the beat. The value can be nudged by hand.
- **Stems on a track deck:** DRUMS, BASS, VOCALS and OTHER have a key, a solo and a level each; MAKE STEMS separates a track
  that has none.
- **See the sound you are working on:** an oscilloscope with stereo picture on instruments and groove machines, the spectrum behind
  the channel and insert EQ, the input running on the saturator and clipper curve, computed echoes over the measured level for
  beat FX, and the last 8 seconds in compressor, limiter and multiband. A hall shows its measured tail in three bands and a delay
  its real repeats on the beat grid, each with the computed ones dashed behind. Two points can be heard at once. The agent reads
  the same numbers.
- **Breed presets:** BREED makes new presets of an instrument, a drum kit or an effect from the ones you kept on the listening
  bench, and for Surge XT presets. The results are drafts; only your key puts one into the library. The bench plays an effect with
  a key that switches between dry and through it. Presets have a rating of one to five stars, and there are 596 factory presets, 84
  of them bred.
- **Groove machines in scenes and on the bar grid:** scenes and session setups hold which machine lies where, its patterns, what
  runs and the knobs, and bring them back without tearing the music. The agent can prepare a change (machine patterns, knobs,
  streams) and fire it on a named bar; a second launch that replaces a waiting one says so, and stop stops.
- **Tech House:** a nineteenth genre in the skill `djk-craft`, with its own cards and a preset tag.
- **A sound that is too expensive no longer drops the mix:** only the device graphs that do not fit into an audio block fall
  silent, fading out and back without a click, and the level readout names the stream.
- **Traktor Kontrol S8, new layout, not yet tried on the controller:** the eight places on the keys around the screens, four decks,
  stems, beat effects per side, recording, groove machines and SEQ decks on the pads, the library on the screens, and controls that
  pick up without a jump. SNAP, QUANTIZE and the crossfader switches no longer solo arrangement tracks. It was built against test
  doubles. `pult_bridge.py --probe-s8` records which key and lamp is which on your unit.
- **Maschine MK2, the knobs play the sound:** in groovebox mode the eight knobs turn the eight parameters of the selected track on
  RAWLINE, LOWLINE, TAKT-16, RB-338 and free boxes, the displays show name and value over each knob, and a finished turn is one
  undo step. PLAY is bright while the place plays; keys that do something are dim, the others dark. Not yet tried on the device.
- **Smaller:** equaliser, filter and drum graphs that have been silent for two seconds are not computed until sound, a note or a
  knob arrives; a waiting machine pattern shows its knob values when it starts, not before; the Launchpad Mini MK3 lights its whole
  grid again; Track left and right on the Launch Control 3 step through the synths that were in front; stopping the last target
  ends a broadcast completely; fewer false warnings about low hits together; a Strudel pattern that does not evaluate is refused before anything
  starts, with the line; an RB-338 pattern whose kit sets `tune` loads; CUE lights on the APC20 and the S8 mixer (not yet tried on the devices); `maschine text`
  answers short; after a restart of the audio core everything that played comes back, also after two restarts in a row, and a STOP
  pressed meanwhile wins; the last German names of effects and factory presets are English (`Cypher EQ Pult` is now `Cypher Desk
  EQ`; the preset ids stay); a track without a steady beat is marked `NO BEAT` instead of `FAILED`.
- **Controllers work with the package:** S8, MK2, APC20 and the Novation feedback now start with the installed package. The studio
  start brings up the controller bridge and installs the desk mapping where there is none, `cypher-dj stop` takes the bridge
  away, and a udev rule gives you access to the Native Instruments devices. It works on Ubuntu 24.04 and 26.04, and the bridge
  can be switched off for good ([INSTALL.md](INSTALL.md#controllers)).
- **A drum and bass set to open and to play:** the package brings "Marschbefehl". The project `marschbefehl` is a 13 minute
  arrangement at 170 BPM in eighteen named sections (drumfunk, the first halftime drop, dub valley, jungle, jump-up, liquid,
  techstep, neurofunk, sunrise): open it and press play, or run `cypher-dj demo marschbefehl`. The same material comes live: eight
  session setups (SNAP, SETUPS) with the Strudel patterns, instruments, drum kit and two groove machines of each style, and the
  loop set `Marschbefehl` for the loop player, one scene row per style and all rows in one key. The loop set is rendered on your
  machine in the background after the first start and takes some minutes. The drums and breaks are synthesised and the voice is a
  synthetic one, so it sounds on a fresh installation without any sound pack; the code that makes them lies in
  `djk/starter/marschbefehl/make/`. Nothing you already have is replaced.
  `djk-starter --nur marschbefehl` installs it on an existing setup.
- **A session setup keeps its drum kits:** a setup (SNAP, SETUPS) stores the kit of every Strudel stream that plays one and brings it
  back before the patterns. Until now a setup loaded while another kit was chosen played silent or wrong drums.
- **Loop player, a scene pressed right after loading:** the press waits up to two seconds for cells that are still being decoded, so
  the row starts whole.
- **Headphones work with the package:** `cypher-dj start` used to start without a headphone output, so PFL and the preview
  reached nobody. It now uses outputs 3 and 4 of a four channel sound card by itself, and a new setting Headphones (also in the
  first-start guide) chooses any other output ([INSTALL.md](INSTALL.md#sound-output-and-headphones)).

## 2026-12-20, sixty-fifth update (1.3.0)

Release 1.3.0: a riser sampler for voice slices, beat effects and a compressor meter on the Strudel streams, controller pages for
plugin instruments, a box description for every effect, and a layer that gives each Strudel stream a role.

- **Riser sampler:** cut a vocal into up to 16 slices and each slice becomes a pad of a loop deck. Every pad gets a riser rendered from
  its own word (reverb, echo, character, movement), and a press plays the riser so that it ends exactly on the word, on the grid of the
  deck. A late press starts the riser part way in, still ending on the word. Settings sit in a RISER bar on the loop deck, on learnable
  controller targets and in the hand tool `riser`; the wave editor renders the same riser for a range in production.
- **Beat effects on the streams:** FX1, FX2 and FX3 can be put on each Strudel stream, not only on the decks.
- **Compressor meter on the streams:** a stream with a running compressor shows its gain reduction like a deck does.
- **Controller pages for plugin instruments:** select an instrument track that holds a plugin, and the Launch Control 3 and the Launchkey
  turn its parameters.
- **A box description for every effect:** the 81 effect graphs and the 10 built-in inserts (compressor, EQ, saturation, limiter, gate,
  multiband and more) have the same box and knob description as the groove machines, with three new box families (dynamics, pitch,
  stereo), so their controller pages and colours follow from it.
- **Host learn on BASS and MELODY:** a controller knob can be learned on a stream that plays an instrument without a graph.
- **Workbench:** NEW MACHINE puts the machine into the open module (and asks before it replaces one); an empty module starts with a START
  panel instead of an empty note grid.
- **Sound finder:** each graph carries a suitability profile, and drafts can be judged on the listening bench.
- **More on the page:** several things only the agent could do so far have a control now, among them the BLEND knob per stem and the
  NEXT TRACK window of a deck.
- **Media library:** the first analysis stage also runs at night, and `python3 -m vorbereitung nachholen` reopens tracks with a missing
  stage.
- **Pattern swarm (`schwarm`):** a few voices drift around a leader stream, usually the human's drums, by three rules (do not strike where others strike, keep the distance to the leader hits that the home pattern has, stay near home), so a groove moves on its own and follows what the human plays. The tool starts, steers (`dichte`, `ferne`, `unruhe`), keeps what is liked (`heim`), goes back (`zurueck`) and stops; `stille` stops it too. The skills `djk-live` and `djk-craft` teach when to start one, why a melody keeps its rhythm frozen and wanders in tones only (`tonart` on the swarm, `tonweite` on the voice, one scale degree per generation, a bass keeps its root) and why a bass under a kick avoids the kick.
- **Channel behaviour (`verhalten`):** a layer over the Strudel streams with a role per stream (anchor, follows, free), one knob `kopplung` for how tightly the followers lock to the anchors, a ride over bars for an intro or an outro, and a switch per stream and a main switch (off plays the original, settings kept). The unrest stays on the 16th grid, never free shifts. The skills `djk-live` and `djk-craft` teach it.
- **Media browser, preview in time and swap:** a loop preview starts on the next bar line of the master clock (the play button blinks until then). A SWAP button on each loop row replaces the loop that plays in a loop deck track without a gap and carries on in the same place of the bar; in swap mode the arrow keys step through the list and swap each row in after a short pause. The hand tool `loopdeck` has the same swap.

## 2026-12-19, sixty-fourth update (1.2.0)

Release 1.2.0: the hardware controllers on every groove machine, sounds to choose in each machine, and one description of every box and
knob that the controller pages, colours and value displays are made from. Played by hand on a Launch Control XL 3, a Launchkey Mini MK4
and a Launchpad Mini MK3.

- **RAWLINE and LOWLINE on the controllers:** the device panels now have the boxes of the full view in the same order. The Launch Control 3
  pages follow the reading order of the screen and never split a box between the two encoder rows; RAWLINE keeps a hand-made PLAY page with
  the classic acid knobs. The Launchkey's eight knobs sit on the main sound knobs, its keys play the machine in front, its pads are the
  pattern slots, Play starts and stops, Record arms the live recorder. The Launchpad builds the pattern: rows for steps, accent, slide and
  octave, the right column for the slots, a top button pages through patterns longer than 16 steps.
- **Every groove machine:** TAKT-16, the RB-338 units and the free box get the same treatment. Play, Stop, the pads and Copy act on the unit
  in front only, so a second unit keeps its pattern. A knob the housing draws as a choice (an echo time in note values, a wave shape) sits
  on a button of the controller, which steps through its values.
- **STEP KEYS:** select a step on the Launchpad and press a key on the Launchkey, and the step takes that note, on every machine with steps
  (on TAKT-16 the key sets the pitch of the trig). A switch on the Launchpad and one next to REC in each machine turn it on and off; off,
  a key only plays.
- **Presets in each machine:** RAWLINE, LOWLINE and the RB-338 units have a PRESET choice in their header. A preset sets the knobs of that
  machine in one undo step, the controllers follow, and RAWLINE and LOWLINE can save the current sound as a new preset.
- **Fixed colours per box:** every kind of box has one colour everywhere, on the controller LEDs and on screen (filter red, envelope green,
  echo blue, and so on); a second and third box of the same kind shine at half and a quarter brightness. The housings colour their boxes
  also without a controller attached.
- **Values as text on the device:** the Launch Control 3 and the Launchkey show the name and the value as text while you turn
  (450 ms, +12 st, 50 %, 1/8.). The text follows the turn after about half a second.
- **One description of every box and knob:** each knob of RAWLINE, LOWLINE and TAKT says what it is (continuous, a number of steps or a
  switch), how it is drawn, its role (played live or set once), a short device label and a one-line note on what it does. Boxes are
  instances of reusable box types that can extend each other. The controller pages, the Launchkey knobs, the colours and the value texts
  are derived from it, and a check fails when the screen and a controller would disagree. Any graph can be described this way from its
  panel file alone (see docs/architecture, ADR 046 to 048).
- **The Launch Control 3 in practice:** endless encoders are moved back to the middle before they reach the end of their travel, so a knob
  never stalls at the right end; the LED colours stand right after the start without a page press.
- **Install check:** the studio start warns when an installed device panel differs from the one shipped with the program.

## 2026-12-19, sixty-third update (1.1.1)

Release 1.1.1: the controller work and the repairs of the Strudel view since 1.1.0, from a day of hands-on play with the Launch Control 3.

- **Endless encoders:** a learned control can be marked endless, with a factor. The core then counts the encoder's steps instead of
  reading an absolute value, so one turn covers about the whole range and both directions move the same distance; a position the
  controller bridge reports resets the counter, so a knob on screen and the encoder do not drift apart. The speed is set per controller
  place (`encoder_faktor` in the devices file, `POST /geraete/controller`). The Launch Control 3 is endless in the catalog. First
  hands-on session at the device: the encoders move the bass knobs; the factor per turn is not yet tuned by ear.
- **The drum rack follows the controller:** with the drum rack of Strudel stream 1 in front (the drums tab), the encoders of the Launch
  Control XL 3 steer the chosen pad: pitch, start, end, filter, envelope, gain, drive, pan and reverb, encoder 16 picks the pad. A
  Launchkey takes the first eight.
- **Strudel view by hand:** the knobs a controller drives show the colour of its LED. A stop keeps the pattern text in the field. A tab
  click or a touch of a stream row puts that stream's instrument in front, so the controller keys play it (MIDI follow). The Strudel
  strips work by mouse, show their level and pick instrument and preset in the large view. Tabs above stream 3 appear only with a
  pattern and close with a ×; streams above 3 get their tab and column again, and the large view shares the width. The kit chips show
  three whole rows and scroll the rest. Knobs and faders keep the mouse while the layout is applied again.
- **The large Strudel view without scroll bars:** on a 2560 x 1440 screen every column fits. The sentence of a write and the Strudel warning
  moved into the free end of the PLAY, STOP, REVERT and SAVE row, and the pattern fields take the room that gives, plus the room of an empty
  chip block. The drum rack column takes a larger share of the width and puts the rack beside the pattern field, its knob groups in two
  columns. On narrower screens the drum column stacks as before.
- **The instrument window shows the controller colours:** a knob the Launch Control drives takes the LED colour of its encoder box on its arc,
  and the section that holds it shows that colour on its title, the same colours as the large Strudel view and the device window of a track.
- **Install notes:** [INSTALL.md](INSTALL.md) now says to run `apt update` before installing the .deb and to log out once before the first
  start (PipeWire is not reachable otherwise), with notes for headless machines and SSH and the install times measured on a fresh
  Ubuntu 24.04.5. The UNDO, REDO and expand glyphs name their fallback font, so the layout no longer depends on fontconfig.

## 2026-12-17, sixty-second update (1.1.0)

Release 1.1.0, the first package since 1.0.0. It carries the fifty-third to the sixty-second update: two new bass machines (LOWLINE
and RAWLINE), the Strudel machine (a drum rack behind Strudel stream 1), live play-in on the machines, the Wave Editor, a settings page
with a guided first start, CDJ export to a USB stick, live streaming, library preparation for the whole stock, the listening bench for
presets, controller focus everywhere, one instrument picker, and two new agent skills (`djk-set`, `djk-release`). The entries below
list this update; the earlier ones follow further down.

- **The Strudel machine, a drum rack behind Strudel stream 1:** the kit of stream 1 becomes an editable rack. Every hit can carry its own
  sound from the Strudel pattern (pan, filter and its envelope, amp envelope, pitch, room and delay sends), mapped 1:1 onto the pad, the way
  a drum machine sets values per step. The kit swaps softly while the groove runs, pads are tuned, cut, filtered and shaped in place with
  undo, and a saved project freezes the kit version it was made with. A name without a variant (`hh` instead of `hh:1`) cycles through
  the variants of its bank (round robin), and kits can define random groups and velocity layers. The rack shows as a pad grid in the large
  Strudel view and the compact deck; one-shots drop onto pads, slices of a cut or 1 to 4 resampled bars go onto a pad, and the pads of a
  controller play the rack once it has the focus. Pad hits record into the stream's pattern as a marked block, quantised to a raster
  from 1/4 to 1/32, with overdub or replace, count-in and undo per pass. The agent reaches it through the new `rack` tool (measure a pad,
  find similar sounds, fit a swapped pad). Tested with core, route and page tests; heard in one listening round (sound per hit, live kit
  swap and pad edits, round robin, pad play-in); velocity layers and curation not yet judged by ear.

- **Listening bench for presets:** the PRESETS section starts a bench for the filtered list. A modal plays one preset after the other
  (Space play/stop, arrows for previous and next, 1 keep, 2 rework, 3 discard, N for a note), the server keeps the queue and renders
  the next three ahead, so switching is instant. Bank previews play a phrase of the preset's genre and role at that genre's tempo,
  levelled to -18 LUFS. Discarded presets are hidden reversibly and marked DISCARDED. Verdicts can be taken back, the queue can jump,
  and the agent reaches the bench through the tools `hoerbank` and `hoerbank_urteile`. 38 factory presets were reworked after the
  first bench session, each with one to eight knobs aimed at a measured cause, the cause written into the preset's note.
- **Live play-in on the machines:** RB-338, TAKT-16, the free box, LOWLINE and RAWLINE record through one play-in engine with a
  per-unit setting for grid, strength, swing, velocity curve, start mode and click. Output latency is taken off every note, replace
  mode clears only the steps a pass played, and QUANT LAST requantises the newest take from its raw times in one undo step. Each
  housing gets one play-in bar; open notes of a take show as ghost steps and the count-in number sits beside the grid. A live click
  in the core runs without a project and with the production transport stopped. Pads play the drums of the machine you touched
  last, and the record actions can be learned onto controller keys.
- **Fine grid:** a machine cell runs at 1/16 or 1/32 (GRID next to STEPS on RB-338, LOWLINE, RAWLINE and per track on TAKT-16);
  gate, overlap and the running light follow the step of the cell.
- **Controller focus everywhere:** touching a machine, a Strudel voice, a graph picker, an instrument window or the INSTRUMENTS tab
  points the controller at that synth channel, and the focus survives a restart and a project change. The Launch Control 3 has
  factory presets for every instrument panel, with a drift check, and the Launchkey Mini MK4 joins the catalogue: its eight knobs
  follow the running program.
- **One instrument picker:** every place that chooses an instrument (SEQ, workbench, live dock, INSTRUMENTS, strip pickers, preset
  save) opens the same popover with search, Recent, Favourites, collapsible groups, a Samples group and keys.
- **Controls without the agent:** a SNAP popover in the live head bar saves, previews and loads snapshots and session setups and
  lists what a load would change before it replaces anything that plays. TO PROJECT turns a finished REC MIX into a project, the
  PROJECTS section can CLOSE one, a stems place has KEY, FADE OUT, SAVE AS MODULE and SEPARATE AGAIN, the loop deck pop-up edits
  scenes (start key, + SCENE, CAPTURE, DUPLICATE, DELETE) and has an effect slot per lane, and the compact machine places edit steps
  in place. A test now fails for a new page server route that has neither a caller in the page nor a stated reason to be agent-only.
- **One look:** keys, chips, knobs, faders, meters and input fields across the page are drawn from shared masters; volume knobs of
  LOWLINE, RAWLINE and TAKT-16 read in percent.
- **Fixes:** the FX3 send return no longer plays on after the channel leaves it (it fades out after 4 s of silent input); the
  stream filter keeps its bass at full resonance (loss 0.6 dB instead of 3.6 dB); automation tracks written by the agent may open a
  closed channel.
- **Skills:** djk-craft, djk-measure, djk-production and djk-release carry book-backed cards and sources (section lengths, mix order,
  headroom, loudness and true peak, with loudness numbers marked as convention). djk-craft asks for a played gesture on every element
  from the first draft; djk-live covers transition shapes, pumping and swapping the dominant band.

## 2026-12-16, sixty-first update

- **An eighth agent skill, `djk-release`:** taking a finished track from the arrangement to delivery files. It walks the steps in order, each
  with the condition that ends it: save the state, read the mix, fix a loudness target, set the master level (a `utility` before the `lim`,
  measured with `proj_export` and `ziel`), set release data and cover, export up to four delivery files in one call (`abgabe`: wav, flac,
  mp3, aac, ogg, opus), and look at the written file (format, header, duration, cover). A reference holds the format table, the file
  names, the tags per format and the cover rules. It names the traps: the master is 48 kHz, 32 bit float and no delivery file, a WAV or FLAC
  comes out at 24 bit unless you set `bits`, `ziel` only reports, and a limiter in the master chain is read with `pm_limiter_db_p95`, not
  `limiter_db_max`. The skill is installed with the Hermes profile and served over MCP like the other seven. Written from the tool
  definitions; the check of a delivery file on a real export is still open.

## 2026-12-14, sixtieth update

- **Settings page and guided first start:** the SETTINGS button in the header opens a page that shows every setting the studio reads,
  with its default, where the value comes from and whether a change waits for a restart, and writes your changes into the existing
  files (`umgebung.env`, `kern.toml`, `leitstand.toml`). Folders and programs are chosen in a picker. [SETTINGS.md](SETTINGS.md) lists
  every setting and is generated from the same registry, which a CI check keeps in step with the code. A fresh install opens a
  three step guide (your music folder, where the studio plays, your home folder).
- **Building blocks:** the page lists the parts of the studio you can switch (Strudel streams, device graph streams, instrument hosts,
  two arrangement hosts, the controller bridge) with the memory and processor time each one uses right now, and switches them on and off.
- **`cypher-dj start` follows the autostart settings (behaviour change):** it no longer passes `--strudel --instrumente --bk-stroeme`
  but `--autostart-vorgaben`. An autostart setting you have not set counts as its default, so a fresh install starts the same blocks as
  before; the two arrangement hosts stay off. Test instances never inherit your autostart or output choice.
- **Folder picker:** choosing a program lists executables only, before the cap of 2000 entries, and says when more entries exist.
  Tested with unit, route and page tests and a browser probe on a stub server; not yet used by a person on a real install.

## 2026-12-14, fifty-ninth update

- **RAWLINE, a new groove machine type:** one acid bass voice with its own sound graph (`rawline-stimme`) and 63 knobs: cutoff, resonance,
  envelope mod, accent sweep and accent memory, slide with a legato rule, a layer and unison stack, a three band stage with drive, a
  density stage, a tempo synced pingpong echo and two modulators. A step has accent, slide, a loop roll (`c1!L4`: 2, 3, 4, 8 or 16 hits
  inside the step) and a cell can run at its own step rate (`schritt`). The machine page, the broadcast scene and the MK2 controller know
  the type; random and mutate patterns, a cell to MIDI file and back, and eight factory presets with pattern sets (`werkboxen`) come with
  it. The agent reaches it through the `maschine` tool (`neu` with `typ: rawline`, `zufall`, `mutiere`, `midi_hinaus`, `midi_herein`).
  Tested with unit, route and page tests and measured offline for level, cost and silence; not yet judged by ear in a real session.
- **MK2 STEP mode on the other bass machines (behaviour change):** pads beyond the track count of a machine now toggle steps instead of
  doing nothing. This applies to LOWLINE and RB-338 as well, whose pad grid has more pads than tracks.
- **Smaller things:** the knob names of the machine page, the broadcast scene and the server come from one table;
  the broadcast scene reloads the knob names when the graph of a machine changes; two selector knobs no longer share the same label.

## 2026-12-12, fifty-eighth update

- **Wave Editor, mini and extended:** the WAVE tab in the detail of an audio clip shows the waveform with a selection and edits it in
  place: fade, normalise, reverse, gain, cut, trim, slip, the selection as a new clip or as a kit pad. The extended editor (page
  `/wave-editor/`) adds a spectrogram, time stretch, pitch shift, pre-verb, batch processing of many files, markers, slices, a tempo
  following stutter, and a kit cut by words or syllables from any audio. The agent reaches it through the new `wave` tool. Tested with page and route tests and in an acceptance run on the whole
  merge; not yet used by a human in a real session.
- **Humanise with a pink groove:** a track can drift by 1/f noise instead of white jitter, move its velocities, and carry a role offset
  (a constant early or late shift, for example a laid back snare). The offset stays a constant shift under swing and keeps the notes at the
  loop seam. A new jitter block gives pads, leads and voices a slow 1/f drift in pitch and amplitude. Tested; the musical effect is not
  yet judged by ear.
- **Color FX type per channel:** the SOUND COLOR FX type (filter, space, dub echo, sweep, noise, crush) can now be set per mixer
  channel and per arrangement track, so a dub echo on one channel no longer turns every other channel's COLOR knob into an echo; `-1`
  follows the global type, and type 0 is the DJ filter as before, bit for bit. Page selector, labels and the agent tools know it.
- **From a live set to a project:** a recording with REC MIX now writes a journal of the set beside the WAV (patterns, instrument and
  graph swaps, faders, sends, knobs, announcements, each on its beat). `mix_aufnahme` with the action `projekt` turns it into a new
  production project: stream patterns as MIDI clips, faders, sends and knobs as automation lanes. Not carried yet: stream EQ and filter,
  fx and deck events, tempo changes; the answer names them. Tested with a scripted set on a test instance that compares the export with
  the recording; not yet tried after a real set.
- **The studio keeps its instruments:** the graphs of the instrument streams and live knob turns survive a studio restart and a
  restart of the stream generator.
- **Library preparation:** tracks without a detectable beat count as "without bar" instead of errors, and the night run outlives its
  window by a short grace period.
- **Smaller things:** the export reports the gain reduction of the production master limiter; `proj_analyse` renders the tracks of a
  verdict in parallel with progress and cancel; compact agent answers name new and vanished clips; a frozen Surge track drops its
  automation lanes; the sampler keeps the first word when a file's leading silence is trimmed; the agent may open the strip of a
  groove machine place itself, with a ramp.
- **Demo song:** the release `demo-stay-inside-the-loop` carries the project zip of a finished track, with the drums as one Drum Bus
  track.

## 2026-12-11, fifty-seventh update

- **A seventh agent skill, `djk-set`:** preparing a DJ set outside live play. It covers the media library (music folders and their scan,
  the care report of doubles, versions, broken and missing files), the preparation run that fills the browser layers (analysis, bar one,
  key, loudness, chords, waveforms), collections (`kollektion_aendern`), exporting to a CDJ USB stick (assignment, plan, export, report,
  naming, clearing) and broadcasting the studio master (`sendung` to Icecast, `obs`). Destructive steps (clearing a stick, deleting a
  collection, hiding library copies) are marked "ask the human first". The skill is installed with the Hermes profile and served over
  MCP like the other six. Written from the tool definitions and the server routes; not yet run against a real stick, Icecast server or OBS.
- **`djk-live` is shorter:** the skill file went from 64 KB to 21 KB. It now holds what a player needs on every turn (the first read, the
  move loop, what may reach the ears, locks, tempo, restarting); situational detail moved into thirteen new reference files, each with a line
  that says when to read it. Nothing was dropped except sentences that stood twice. Two tools that no skill named before are in it now:
  `modul_export` (the running loop of a deck as a live module) and `modul_blend` (a stem between its original and its new instrument).
  One contradiction is resolved: "stop" means silence at once; a two-bar fade is only for an ending the agent plans itself.
- **`djk-production` is shorter:** 28 KB to 17 KB, the same way; mix and master detail moved to `references/mix-and-master.md`, arrangement
  detail to `references/arrangement-detail.md`.
- **Two lessons from live sets in `djk-craft`:** a kick figure is never invented under a running piece (play the textbook figure of the
  style; a misplaced kick comes out at once, its position is checked with the scope), and a filter ride on the sub is felt rather than
  heard, so an audible ride goes on the pad, chords or lead.
- **Type check as a gate:** the type errors in `djk/ui` that had crept in since 2026-12-07 are fixed, and the type check of `djk/ui` and
  `djk/hand` is now part of the test suite.

How a small model plays with the new layout of the skills has not been measured yet.

## 2026-12-09, fifty-sixth update

- **LOWLINE, a bass machine:** a new machine type and deck that plays one monophonic bass voice from a 16-cell step grid. Each step has a
  note, gate and chance, plus six lock lanes (accent, slide, pitch envelope with depth and decay, mod step, fine tune); a cell has a play
  direction (forward, backward, random, two ping-pong forms), swing, a pattern bank, transport and REC, and a note may carry a fraction
  condition such as `3/8` (three fixed hits in eight passes). A slide time is derived from the length of the previous step. The agent writes
  it in a text notation through the `maschine` tool. The voice (`lowline-stimme`) has one oscillator with sub and noise, a resonant filter,
  an input-clamp drive, FM, a detune pair, a modulation LFO and eight factory presets; an idle voice sleeps. It rests on four new building
  blocks (a state-variable filter, a decay-only RC envelope with legato detection, a diode-pump sub, an input clamp) and on extended LFO
  forms and a beat-based glide time in the engine; every older graph renders bit for bit as before (checked on 108 demo and recipe graphs,
  and on 210 renders for the glide change). Measured on a test instance: pitch within 3.2 cent over a 16-step pattern, the slide time
  constant within 1 percent of the rule, and the accent +2.6 dB in the first 20 ms and +1.55 dB over the step in a test that replays the
  host's event order. One voice costs about 5.7 percent of an audio block,
  and the cost limit for this voice was raised from 3 to 6 percent for that reason. The FM alias at audio rate reads -59 dBFS against a
  -60 dBFS target and counts as met only within a 1 dB tolerance we wrote into the spec; two ignored tests keep the exact readings.
  Status: tested and measured; not yet heard.
- **Bass family in the mono and neuro synths:** both synths get a filter family switch (knob 64 on the mono synth, knob 58 on the neuro
  synth) that runs the new filter, clamp and sub blocks; position 0 is the old sound bit for bit (22 null cases byte equal on each
  synth), and the switch is off by default. Eight new presets per synth (for example Deep Saw, Drive Half, Drone) sit within 0.4 dB of the
  loudness target, except the mono Short Env, which a plucked note cannot reach (3.7 dB under, listed as an exception). Status: measured
  by level on a render, not yet heard.
- **Library preparation for the whole stock:** the preparation queue now covers the whole library. A night run (default window 01:00 to
  08:00, up to three jobs) works through the stages, waits while music plays (a silence gate reads the pause file, the running core and a
  flag from the page), and can be started, paused and stopped from the new preparation area, the progress line of the LIBRARY section, and
  the agent tool `vorbereitung`. A stage that checks each file (container, audio stream, declared length, full decode) keeps broken files
  out of the analysis; the decoder error limit grows with the length (6 lines per minute, at least 10), because a fixed limit of 10
  marked ten tracks of one old rip as broken for 11 to 15 harmless header lines in an 8 minute file. A morning summary shows the time
  spent waiting for music and the failures by kind, with a RETRY per failed track, and the library browser filters ALL, PREPARED and
  NEEDS ATTENTION.
- **Library care and LIBRARY HEALTH:** a report (`pflege bericht`, the agent tool `bibliothek_pflege`) sorts the library into seven
  classes: mirrored folders, same audio with a keep suggestion, versions, broken files, missing details, unreachable and excluded. The
  LIBRARY HEALTH panel shows the counts and lists. HIDE COPIES takes the extra copies of a same-audio group out of the track list and
  SHOW COPIES brings them back; it is offered only where hiding really removes a row. Nothing is moved, deleted or tagged: the report
  writes nothing and the hide list is the studio's own file.
- **Guards of the preparation runner:** the first night run over the stock failed. The code of the studio was updated while the runner
  was running, the runner kept the old stage version and the new child processes wrote a new one, so every track ended as failed (9,448
  tracks in under three hours). The runner now fingerprints its own sources and stops when they change: no new
  track starts, a running one finishes, unfinished stages go back to the queue without costing an attempt, and the same command restarts
  once per fingerprint so the night goes on with the new code. A series brake stops the run when 20 tracks in a row fail in the same
  stage for the same reason that says nothing about the file; the rows go behind the queue, and the same series seen twice is booked as
  failed so the night cannot stall. A restart keeps the stop and the morning line. Each of these cases has a test that failed before the
  fix, including a forced race at the brake. Status: tested; the second night run over the stock, in the night to 2026-12-10, is the first
  real test of the guards and its result is not in yet.
- **Roll, slip, pad shots and crate key in the core:** ROLL repeats a quarter, half, one or two beat loop while a key is held (deck page
  keys and learned controller keys) and puts the head back where the music is on release, phase-true, also with keylock and varispeed. SLIP
  keeps a shadow position through a loop, jump or hot cue and returns to it when the loop or the switch ends. Pad shots are short
  stereo pieces (5 ms fades, up to 60 seconds, 16 per version) cut from a version and fired from a pad deck on the next raster beat, with
  the `pad` tool actions `schuss_schneiden` and `schuss`. A crate list (written by the page server, read and checked by the core) can be
  browsed with an encoder and loaded with a load key, also while the control station and the page server are not running. A key can
  toggle the listening switch of a suggestion channel. Status: tested in the core and its mock core, the page and the tool, including
  real-time keylock runs for the roll return (measured 1.12 frames against a 1.2 frame tolerance); not yet heard.
- **Return latency and CC stream:** the instrument host reports the latency a plugin declares and the page server sends it to the core, which
  moves the notes and CC events of that MIDI stream earlier by that amount. Strudel `ccn` and `ccv` on an instrument stream become CC
  events in the stream window (at most 64 per bundle; on kit and graph streams they are counted and dropped, and the field is reported as
  deaf). Status: tested with unit tests and the mock core; no plugin with a large latency was measured by ear.
- **Smaller fixes:**
  - A sampler retrigger starts its hit on its own sample. Before, a voice that still played faded the old pass out first and began the new
    hit 96 samples (2 ms) late; now the old pass fades out under the new hit. The render is bit-identical to the old one up to the first
    retrigger. Measured; not yet heard.
  - The Multitap tap fade got a soft start. The click test now reads with the filter of the hearing report: a 4 second sweep left clicks at
    -73.1 dBFS per sample and -66.5 dBFS per block of 64 against a limit of -70; after the change it reads -95.6 and -95.9 dBFS. Static
    tap counts stay bit-exact. Measured; not yet heard.
  - Neuro "Sub clean": the floor at -43 dB below the sub line was blamed on the soft ceiling and is not; with the dirt layer at rest it
    is -93.9 dB, and a linear ceiling adds only about 3.6 dB. A test pins the cause. Sub clean stays off by default, since on against off
    moves presets by up to 1.3 dB per band. Measured, not yet listened to.
  - TO TRACK in the workshop stays usable while a module is being created and runs once it stands, also from the search view and for
    INSTRUMENT TO TRACK.
  - Takes and comping and foreign plugin hosting (VST3, LV2) moved to 1.0 on the tour steps `j3.take` and `j3.plugin`. The take step ran
    green three times on a test instance, once inside the full J3 tour. The plugin step ran on a tour instance after a plugin scan: dry
    -16.31 dBFS, with an automation lane -43.32 dBFS, lane deleted and knob reset -16.31 dBFS.
  - The Baukasten insert pool of 16 stages has measured costs (2.5 ms p99 of a 5.33 ms block for 16 ordinary effects, 3.9 ms p99 for 16
    of the most expensive graph) and the texts that still said 8 now say 16.
  - `pegel` states where pm and master are read: pm above master is the set limiter at work.
- **CDJ mount tests, stream long run and check limit:** the CDJ export has tests against loop-mounted FAT32 and FAT16 volumes (6 of 7
  passed, one skipped because the HFS+ driver is missing on the test machine): free space and file system detection, a full export and
  read-back, a stick that is too small (`stick_voll`), a read-only remount (`stick_nur_lesen`), and a stick pulled in the middle of a
  run (`stick_weg`, the previous database stays readable). The export is limited to 2500 tracks per stick, the size it is tested at (2500
  synthetic tracks planned, written and read back by our reader and by two independent readers); this is not a device limit. A two hour
  stream long run on a test instance, with a looping tone deck, a local Icecast and one listener, injected two stops, one core crash and
  one forced ring overrun: the sender unit stayed flat in memory (slope -0.7 MB per hour after the warm-up), the counted gaps and jumps
  match what was injected, the listener stayed connected, and the broadcast was still live at the end (7193 of 7200 seconds decoded).
  The read-back is a measured tone, not a listening test. Still no real player for the CDJ export.

## 2026-12-08, fifty-fifth update

- **CDJ export to a USB stick for Pioneer players:** a CDJ button in the studio header opens a page where a stick is named, playlists
  and single tracks are assigned to it, and a plan shows what the next export would add, change and remove before anything is written.
  The export writes the player library (playlists, cue and memory points, beat grid, waveforms, cover art) and the audio files, can be
  repeated so that only changed tracks are written, and recovers after an interrupted run. It never writes to a stick that other
  software wrote, refuses to run while music plays, and removes tracks only after a confirmation. The agent has eight tools for it
  (`cdj_sticks` to `cdj_leeren`). Status: tested on generated sticks and in a full journey over HTTP on a test instance, and independent
  readers agree with the files we write; it has not been tried in a real player, so a device may still refuse a stick.
- **Live streaming (BROADCAST page):** the master output can be sent to Icecast and Shoutcast targets as MP3, AAC or Opus (targets with
  the same profile share one encoder), including HTTPS targets, with the title of the running deck as live title (on Opus through chained
  Ogg streams), listener count, measured bitrate, a history of broadcasts, reconnects that count dropouts, and a wait while the studio
  restarts. A silent master source and a control card for OBS (stream, recording, scene) are included; passwords are write-only in the
  page, and a start of the OBS stream by the agent is allowed only where the owner switched it on. Status: tested against a real Icecast
  and an isolated OBS on a test instance; no long-running broadcast and no listening test yet.
- **Stems on the CPU:** without a CUDA GPU, or on request, stem separation runs on the CPU with htdemucs (four stems: drums, bass, other,
  vocals). Measured 11 to 16 seconds per minute of audio with many threads; the default keeps two threads so the real-time core is not
  disturbed, which costs about 32 seconds per minute. A range that does not fit into free memory is refused (`zu_wenig_speicher`) instead
  of being killed, and a busy GPU is never replaced by the CPU on its own: the menu offers it. The GPU path with six stems is unchanged.
- **Studio on its own CPU cores:** `cypher-dj start` runs the production studio in its own user slice, so a machine that holds browser,
  terminals and test runs on other cores does not take them from the studio. A test instance stays where it was. Checked by a start
  script test; the effect on a loaded machine was not measured separately.
- **Add a folder and a preparation queue in the library:** ADD FOLDER in the media browser asks whether the folder holds tracks or
  samples and loops; tracks are scanned in at once with a progress line, and the agent has a tool for it (`bibliothek_ordner`). New and
  prepared tracks go into a preparation queue (analysis, bar one, content, waveform, sections, render) with priorities for a track, a
  folder, a set and the whole stock. The runner can be stopped and resumed, retries a stage once, and waits while music plays. Accepted on
  two test instances; the whole stock was not run through it.
- **Controls everywhere:** a field table names every control that a Strudel role can reach. Pattern events can set a knob of a Cypher
  Modular graph or a MIDI CC with a hold rule (a pattern owns a knob while its events carry a value, a human move releases it), stream
  cutoff and resonance work on knob and Surge streams, and fields the instrument cannot answer are reported at the write. On Surge XT
  host tracks 24 CCs can be driven from envelope lanes, SEQ roles and live; CC is 7 bit, sticky, and the last writer wins. The ENVELOPES
  tab offers the 24 targets. Tested with unit tests and two tests against a real Surge XT; not yet heard.
- **New sounds:** the Chaos Filter effect (`fx-filter-chaos`: two four-pole low-passes whose cutoff follows the Lorenz attractor, three
  factory presets, depth 0 is the static filter bit for bit) and a SUB CLEAN switch on the neuro synth (off by default, so all presets
  are unchanged). Hall and wavetable instruments rest when idle (81 of 119 demo graphs may now rest, up from 36). Measured and tested;
  the Chaos Filter has not been listened to.
- **Live places:** the MACHINE menu opens on every place and parks what the place holds before it creates the machine, so TAKT-16 can be
  put on a SEQ, loop, Strudel or stems place.
- **Known limits checked against the code:** the README and the feature list now say what was heard and what was only measured (the
  newest effects, TAKT-16 and the Chaos Filter were not heard), that Link was measured on the production studio and MIDI clock only on a
  test instance, that the Origin and Host guard of the 54th update protects against pages on other sites but not against programs of
  your own user, and that bar one is right on 98.6 percent of the 215 grids not used to tune the rule, measured on techno, tech house and
  house only. The tracker caveat is gone: the tracker was heard and plays through the same engine.
- **Tests and tree:** the tests of the real-time lanes no longer fail on a busy machine (a worker that misses its deadline is reported as
  a drop, and a delayed-worker test pins that behaviour), and the mutation programs are removed from the core build. Shared page helpers,
  one writer for files that are replaced atomically, one port source and one table of interface methods replace many copies. Nothing you
  can play or call changed with these.

## 2026-12-07, fifty-fourth update

- **Foreign web pages cannot reach the studio:** the conductor's WebSocket hub and the cue server now check the Origin and Host of every
  request. A page open in your browser on another site can no longer connect to the hub or post to the cue server, and a DNS rebinding
  trick is refused by the Host check. The studio's own pages, local clients without an Origin (the agent hand, the device bridges, the
  command line player) and tests keep working unchanged.
- **RB-338 TUNE:** each unit has a TUNE knob that transposes it in whole semitones (-12 to +12, default 0).
- **Plugin parameter lanes in a real-time export:** automation lanes of plugin parameters now play while a project is exported in real
  time, as they do in playback.
- **Plugin list during a scan:** the list is read again while a RESCAN runs, so it no longer stays empty until the next refresh.
- **Tracker:** on a kit track the pads below C-0 (0 to 23) can be typed and show as P00 to P23.
- **Deck jumps outside the track** without a loop are refused with `ausserhalb_bereich` instead of being acknowledged and ignored.
- **Taking back a recording** after the take ended keeps the levels of a recorded pattern that was edited by hand, and is refused with
  `aufnahme_ueberholt` when the take was changed since.
- **Smaller tree:** one-off acceptance scripts, recorded run results, a loop automation module nothing used, an unfinished device class
  and a prototype page are gone (67 files, about 9,000 lines). Nothing you can play or call changed.

## 2026-12-06, fifty-third update

- **No crackle when a big project plays:** an instrument track without notes now rests while the arrangement plays, as resting effect
  stages already did; it wakes on its next note at the exact sample. This holds for graphs that cannot sound without a held note (Hydra,
  Phoenix, analog bass, the 909 kit, and others the check admits); graphs with their own tail (hall, granular, phaser) keep computing. The
  Nine Rooms hall computes its control chain only when a knob moves (774 to 444 microseconds per block). A track whose worker misses the
  deadline now fades out for that block instead of holding the whole output. Measured live on a 17-track listening project at 256 samples:
  no dropout from start to end, as long as nothing else heavy runs on the core's CPUs.
- **Phoenix in tune:** the four factory partial files played up to 8.5 cents sharp at tune centre; their reference pitch is corrected and a
  test keeps every file within 1 cent. The next `cypher-dj start` replaces the old factory files in your sample folder; a file you changed
  yourself is kept.
- **Test instances** started with `djk-start --instanz` take their CPU cores outside the studio's own, so a second instance no longer
  competes with the one you play.
- **Cover art and three more export formats:** the delivery files of an export can now be AAC (an `.m4a` file), OGG Vorbis and Opus, next to
  WAV, FLAC and MP3, each with a quality setting in the EXPORT dialog and in the agent tool `proj_export` (AAC 128 to 320 kbit/s, OGG 128 to 320,
  Opus 96 to 256 at 48 kHz). A project or a single export can carry a cover image (PNG or JPEG, up to 10 MB): it is embedded as the front cover
  into the FLAC, MP3, AAC, OGG and Opus files and copied next to the master as `<master>.cover.png` or `.jpg`; a WAV carries no picture inside.
  The EXPORT dialog has a `Cover` field in the metadata, the agent sets it with `abgabe_meta_setzen` or per export with `cover`. OGG and Opus
  carry the same tags as FLAC (title, artist, album, year, genre, ISRC, BPM, key); an `.m4a` carries the standard tags only, because
  free-form tags would cost it the picture.
- **A stop is no longer held:** stopping the server while a resample or a real-time export waits for the core's receipt ends that wait at
  once (it used to hold the stop for up to 4 seconds).
- **SEQ to loop deck with uneven patterns:** when the patterns of a SEQ deck (for example 7 and 9 beats) would only meet again after more
  than 60 seconds, LOOP→ now takes the longest pattern rounded up to whole bars instead of refusing; the page says so in the export message.
- **Page:** a standing alarm hides itself after 10 seconds (a click still hides it at once);
  effect and master cards in the dock show all their knobs (the FDN hall its MIX knob); track tiles of a DJ place read
  T1, T2 and so on; user-made sets no longer show up as untracked files in a source checkout.
- **Package texts:** `cypher-dj doctor` and the instrument host point to the manual Surge XT install described in INSTALL.md (the old
  pointer named a script that cannot work in the package); `cypher-dj status` says "page control on" instead of "test mode".
- **Documents:** the first steps were run command by command on a fresh package install of 1.0.0 (Ubuntu 24.04 and 26.04 in a container);
  the Surge XT install is now described step by step. The overview collage shows the current screenshots, and every number in the analysis
  manual names its measurement. The device `bass-wobble-mod` is in the device register.

## 2026-12-06, fifty-second update (1.0.0)

Release 1.0.0, the first full release: the public beta ends here. The package is the state that ran as release candidate 2 the evening
before, installed and started in a fresh machine of each of the two Ubuntu versions (21 of 21 checks on both). Effect stages that have
nothing to do rest, which ends the crackling of a project with many heavy effects; the tracker view is part of 1.0; the documents and
pictures were checked against the program.

- **Effect stages that rest:** a Cypher Modular effect on a production track, group, return or the master is no longer computed while
  silence goes in, silence comes out and nothing is left in its delay memories. It waits at least two seconds and at least as long as its
  longest delay memory plus one second (Diatonic Eight 3.7 seconds, the longest hall 11.9 seconds), and wakes on the first sample that
  arrives. While it rests its LFOs, envelopes and smoothers move on, so it sounds after the wake as if it had run. 59 of the 75 effect
  devices can rest; a device with a convolution, a resonator, a free-running source of its own or a loop that sustains itself is computed
  all the time, as before. Render, freeze, resample and export compute every block. `CYPHERDJ_INSERT_RUHE=0` in the environment of the
  core turns the rest off.
- **The fault it ends:** a project with ten heavy pitch devices as inserts crackled now and then, and worst while the transport stood
  still. Every stage was computed all the time, and with the transport stopped the tracks are computed one after the other.
- **TRACKER is part of 1.0:** the tracker view, its keyboard entry, sections and text view, the FX column and the instrument shelf lose
  their LAB mark. The import of MOD files stays a lab (not every effect command is mapped). The tracker is covered by its tests; it is on
  none of the six journeys and its sound was not yet judged by a listener.
- **Documents checked against the code:** every public document was compared with the program claim by claim and corrected: README (with
  a new order), INSTALL, the feature manual, the reference, the production manual, the six journeys, the six skills and the tool
  reference. Counts are the ones the program has today (135 agent tools, 461 factory presets, 184 craft cards for 18 genres). Two
  corrections matter for a playing agent: before a project is switched the agent calls `stille {alles: true}` (plain `stille` stops only
  the pattern channels), and the tool `proj_bk` is described with its real channels and refusals.
- **Pictures retaken:** the screenshots of the views were taken again on a test instance with demo content, with the header of today.
- **Header:** the page says `djk 1.0`.
- **Package tour:** the tour through the agent tools that runs in the fresh machine sends the agent key the routes require; in
  candidate 1 every step of it was refused.
- **The six tours run on 1.0:** the automated tours of the journeys were run against this state on 5 December 2026. Own sounds, DJ,
  live set (a set of thirty minutes without a dropout or a silence), sound design and the agent's tour are green; the song tour passed
  27 steps and skipped four that need a MIDI keyboard, an audio input, the Surge host or third-party plug-ins on the machine. No step
  showed a fault of the program. Seven steps had been red because the tours had fallen behind it (a louder RB-338, the ramp rule for
  container faders, 135 tools instead of 128) and were brought up to date.

Measured on the production studio, silent, with the project of ten pitch inserts open: the core needed 7.5 to 8.4 ms per block of 5.3 ms
before (transport stopped, more than 1400 dropouts in 20 seconds) and needs 0.6 to 1.2 ms now, stopped, and 1.5 to 2.8 ms while it
plays, with no dropout in either case. Not judged by a listener: whether a wake is inaudible on every device.

## 2026-12-05, fifty-first update (1.0.0~rc1)

Release candidate 1 of 1.0.0 and the first package since 0.4.0~rc3. The program is the fiftieth update unchanged; the package carries
everything from the twenty-second update on.

- One package for Ubuntu 24.04 and 26.04, built from the public export. Before it is released it is installed and started in a fresh
  machine of each of the two Ubuntu versions: install, start, demo, sound, the tour through the agent tools and stop.
- New in the package since 0.4.0~rc3: the Link bridge `cypherdj-link` with its unit, next to everything the updates below describe.

## 2026-12-05, fiftieth update (source only, no new package)

The ANALYZE window is in PRODUCTION too, a message of the page is visible in every view, and two echo devices no longer ring on for ever.

- **ANALYZE in PRODUCTION:** a new ANALYZE button in front of the master meter opens the same window as in STUDIO: spectrum, time picture,
  stereo, loudness, masking and hints for any track, group, return, the master or the live output. It measures the loop range while the
  loop is on and the whole arrangement otherwise (up to 1024 beats), and a line in the window says which bars were measured. A suggestion
  that is applied is one undo step. In both views the window now pauses its measuring while its view is hidden.
- **Messages in every view:** the message line of the page is an overlay at the bottom of the window. A refused switch or a failed action
  shows its text in LIVE, STUDIO, PRODUCTION, TRACKER and the library alike, and fades after six seconds. A standing alarm (for example the
  digital output being off) stays until it is clicked.
- **CLOCK shows its state from the start:** the button reads off instead of `CLOCK ?` after a fresh start.
- **Panels:** the two range labels under a knob hang inward and no longer run into their neighbours; the voice boxes of Diatonic Four,
  Diatonic Eight and Filter Voices keep one width when the window is narrow.
- **Channel Strip XL (Vocal Throw):** the make-up gains of the strip were inside the echo's feedback loop, so with a boost the echo grew
  instead of dying away. They are now taken out of the loop, and the Q of the two shelf bands ends at 0.8 (a narrow shelf has a peak above
  its gain). The three factory presets keep their repeat ratios.
- **Echo with Drive:** the drive of `fx-echo` raised the loop gain as well; an echo with Drive now dies away at the rate its feedback says.
  Presets with Drive sound cleaner in the late repeats than before.
- **A test for every tail:** each factory preset and each effect panel start is rendered with a burst and must fall by 30 dB within
  eight seconds, or be on a short list of devices that ring on by design (a drone, an oscillating lab patch).

Measured: Link on the production studio's own core, silent, 90 seconds at 174 BPM: a follower stayed within 0.14 ms of the studio's beat.
Not judged by a listener: the tails after the two loop fixes.

## 2026-12-05, forty-ninth update (source only, no new package)

The track structure on the deck: a prepared track shows its sections and offers them as cues. And the studio can lead the tempo of
other programs and devices: a LINK switch for Ableton Link and a CLOCK switch for a MIDI clock.

- **Bands on both waveforms:** intro, break, drop and outro are drawn as colour bands, and the suggested cue places as hollow marks.
- **CUES:** one press puts `mix in`, `drop`, `outro` and the other drops and long breaks into the free pads, named and coloured. Set pads
  stay as they are.
- **For the agent:** `lage` names the section of a deck and the bars until the next one; the `pad` actions `vorschlaege` and
  `uebernehmen` read and take over the suggestions.
- **LINK:** a new LINK button in the top bar. Switched on, every Ableton Link program on the network (a phone app, another computer) plays at the
  studio's tempo with its bar one on the studio's bar one, and the button shows how many other participants there are. The studio always
  leads: a tempo change made in another Link program is overwritten within a fraction of a second and never reaches the studio. Link
  runs in a small program of its own (`cypherdj-link`) beside the studio, so a fault in it cannot stop the music. It starts off, and
  the setting is kept across restarts. Where the program is not built or not running, LINK is dimmed and says so.
- **CLOCK:** a new CLOCK button next to it sends a MIDI clock (24 ticks per beat) on the port `cypherdj-kern:clock` from the studio's own
  tempo map, so a ramp is followed too. Switching on starts the device on the next bar one, switching off stops it. The port is connected
  to a device with the audio server's patchbay (for example `pw-link`); the page has no patch place for it. The setting is kept across
  restarts, and after a restart the device is stopped and started again on a bar one.
- **LINK and CLOCK for the agent:** the tool `tempo` takes `link` and `clock` besides `bpm`; `lage` shows `uhr.link` and `regler.clock`.
- **Where sections come from:** the producer runs when a track is prepared, after a bar one correction and by the batch tool
  `werkstatt.lauf_abschnitte`. A correction by hand is kept. Sections are the stretches where loudness or bass share fall below the track's own full level (intro,
  break, outro) and the full stretch after a long break (drop).

Measured, not judged by a listener: on 30 tracks 20 have a break and 14 a drop; the level test passed 14 of 20 drop boundaries and 12 of 37
break boundaries on the kick band.

LINK and CLOCK measured on a silent test instance: a Link follower stays within 0.4 ms of the studio's bar one while the core keeps
its cycle, a foreign tempo change is gone after 51 ms, and every one of 8026 MIDI clock ticks sat on its exact frame. Not yet tried with a
second device on a real network (see features, "Known limits").

- **Link finds its partners reliably:** on a computer that reserves a port range two sockets of the Link library could share a port, and a
  partner then never joined (about one try in three between two programs on one computer). The bridge's copy of the library was changed
  in one place; a follower now found it in 20 of 20 tries.
- **Devices with a small latency load on the live places:** six of the thirty effects of the forty-seventh update report 23 samples
  of latency (Diatonic Eight, Diatonic Four, Filter Voices, Reverse Shards, Patch Bench, Stereo Room) and were refused on every live
  place with "Graph refused: pruefung". FX3, FX4 and the deck and pad strips now take a device with up to 128 samples (the strip then
  sounds that much later, about half a millisecond; nothing is compensated); the master insert still takes none. A refusal says in
  words what does not fit and where the device fits, and the choosers grey out what a place cannot take. On a send set the device's
  own Mix to 100 %: the send already carries the dry signal.
- **Knob labels** of a panel no longer break inside a word ("Threshold" in Channel Strip XL).
- **The Surge XT panel shows the real values:** reading the 50 values of the panel took two to three seconds and timed out for the melody
  host, so the panel showed defaults and an error line. It now takes less than a tenth of a second.

- **The mixer EQ device starts flat:** `fx-eq-pult` started with its four gains raised; they now start at 0 dB.

## 2026-12-05, forty-eighth update (source only, no new package)

A device starts as its panel says, wherever it is loaded; and the leftovers of the two updates before.

- **Start values.** Until now every Cypher Modular device started with the values of its graph, also on the page: the page
  set the start values of the panel and the page server then overwrote them. For the thirty effects of the update before
  that meant every knob in the middle. Now the page server sets the start values of the panel when a device is loaded on
  the page, by a tool, as a new insert stage of a production track or as the instrument of a new track. A value given in
  the same request wins, a stored project loads unchanged, and the window of an insert stage shows the values the stage
  has. The older devices keep the sound they always had: their panels now show the values they really start with.
- **Panels.** A knob with named steps reads the name (a key reads F#, a modulation source reads Ramp). Five layout
  faults of the new panels are gone (cut scale ends, a switch label broken in two, selector rows that cut options).
- **Tempo map.** A freeze, tap or export run ends with its receipt when the map is switched off right at its start,
  instead of rendering at the base tempo. The refusals say what to do in words of the page (Map on again in the tempo
  lane) and name a clip by its name. Measured: an audio take across tempo changes holds every click within one sample
  of the beat of the map.
- **Device costs.** Measured again on an idle machine: from under 1 to about 18 percent of one core (Diatonic Eight);
  the documents of the devices carry the numbers. Every one of the thirty devices has a test that pins its start sound.
- **Core.** A MIDI clock output (port `clock`, 24 per quarter note, start on a bar one) is in the core; its switch on
  the page comes with the next update.

## 2026-12-05, forty-seventh update (source only, no new package)

Thirty new effect devices for Cypher Modular, each with a panel, three presets, a document and measured
properties. They are built from the blocks that were already there; no new block, no change to the core. Built
and measured, not yet judged by a listener.

- **Equalisers and utilities:** Four Band EQ, Notch Set, Time Align, Dynamics Reverser, Drive Stage.
- **Modulation:** Classic Phaser, Classic Flanger, Triple Chorus, Tremolo FM, Rotor.
- **Channel strips and delays:** Channel Strip, Channel Strip XL (61 knobs), Taps, Filter Voices.
- **Pitch:** Raw Shifter and its dual, Smooth Shifter and its dual, Fine Pitch, Reverse Shards, Diatonic Eight and
  Diatonic Four (key and scale are set by hand), Patch Bench.
- **Reverbs:** Vast, Stereo Room, Nine Rooms, Three Mic Room, Torn Hall, Shimmer Hall, Spring Lab.

132 devices and 461 factory presets ship now. The document of each device says what it does not do and what it
costs (from under 1 to about 18 percent of one core).

On the page a device starts as designed, because its panel sets the start values. Loaded by a tool or as an
insert stage, every knob starts in the middle until a factory preset is applied.

## 2026-12-05, forty-sixth update (source only, no new package)

The tempo map of a production project, second part: what refused under a map now works.

- **Freeze, resample, bounce, merge and the offline export run under a tempo map.** The core plays the map
  during a freeze and a tap, and every length of audio in seconds is converted by the map from the clip's start
  beat. In the core, frozen and tapped audio under a map equals the live playback (difference below 1e-8).
- **Recording across a tempo change.** A MIDI take and an audio take lie on the beats the map gives. Loop
  recording needs the same tempo at both loop ends and says so otherwise.
- **Audio made under the map remembers it.** A clip that was rendered or recorded across a tempo change carries
  a stamp of the map over its range (`karten_stempel`). It stays where it is while the map under it stays; an
  edit of the map inside it, or a move to a stretch with another map, is refused with a text that says what to
  do (warp it, or render it again). A project without a map and without such clips loads, plays and saves
  byte for byte as before.
- **A transport start inside unwarped audio** finds its place by the map, not by the tempo at the start.
- **The map must be playing.** While the hand has overridden the map or it is switched off, freeze, resample
  and recording refuse (`tempo_karte_nicht_aktiv`) instead of making audio that does not fit the map.
- The loop seam hint names the unwarped clips that sound during the seam beat and by how many milliseconds
  they run off the grid.

Measured on a test instance with a map of 120 BPM, a step to 140 and a ramp to 100: clicks of frozen,
resampled, bounced and merged audio within 34 samples of the grid from three start places, a MIDI take within
50 samples, the length of an audio take exact to the sample. Not yet judged by a listener; the click inside a
recorded audio take was not measured on the instance.

## 2026-12-05, forty-fifth update (source only, no new package)

What an agent learned in a live session of one hour (liquid drum and bass, 174 BPM), now said by the tools
themselves. The skills carry the same sentences.

- **The step map counts like its own map.** A chord struck once is one hit on one step; before, a four-note
  chord four times a bar was reported as 16 hits. The dense finding names the bar that is over the limit, what
  the other bars carry, and the layer written last as the one to thin first. One bar over is said to be a
  likely fill bar.
- **Composite kits.** A drum stream that plays `techno+rec` can be looked up: `kits zeige` lists the sounds of
  both parts with the part each comes from, and the stream facts name the parts.
- **The analyser in one call.** `spektrum {kanal: 9}` switches the analyser on and answers the first fresh
  frame; the answer of a switched off analyser names that call.
- **A voice that is far overdue calls itself** in the answers an agent gets anyway (`warte`, a stream write),
  at most once per 16 bars, never for a voice the human left alone, behind a closed fader or without an
  instrument.
- **Hints at the moment they matter.** The third rewrite of the same stream within eight bars; a filter ride
  on a sub bass (felt, not heard); a pad whose graph brings its own sub while another stream holds the bass,
  with the call that closes that knob (`graphen` lists such knobs as `tief_regler`); a closed place strip in
  `ueberblick` and in the `klingt` of a stream write, with the call that opens it as a ramp.

## 2026-12-05, forty-fourth update (source only, no new package)

Leftovers of the update before, found by its reviewers. Measured and tested; nothing to hear.

- **A new project in a blink.** Creating or opening a project sent all 4041 mixer controls to the core and took
  2.5 seconds. Now only the controls the core does not already hold at that value are sent: 40 to 100 ms. After
  a restart of the core the whole table goes out again.
- **Tempo map through MIDI.** The import reads a ramp of the export from its values alone, so a ramp that is
  followed at once by a step or by another ramp, and a ramp of a fractional length, come back as one entry
  (pinned for ramps of 2 to 37 beats on an eighth grid; the documents name the ramps that stay steps). The
  report counts the map entries it creates. A very long ramp no longer holds the page server.
- **Tempo map in a loop.** The ramp back to the tempo of the loop start is armed before the wrap or not at all;
  it can no longer start late inside a pass.
- **Jam step map.** `gekuerzt` names only what was cut, the size limit holds for the whole answer, and a voice
  with the name of its track is said once.
- **Tests.** Three tests that passed only on the second attempt on a loaded runner are fixed at the cause; the
  test of the clock gaps compares windows of equal length.

## 2026-12-05, forty-third update (source only, no new package)

A small round after the two before it: the jam gets the step map the live streams already have, and the tempo map
loses its rough edges. Measured and tested; nothing of it has been heard by a human yet.

**Jam**
- A module has a step map: `GET /proj/jam/schritte`, tool `jam {schritte: true}`. It names every voice of every
  track on the sixteen steps of the bar and says where two low voices hit together; a drum graph names its drums.
- A pattern write to a jam track answers the findings its track takes part in, and `jam {spur, muster, pruefen:
  true}` answers them without writing anything.
- The group write of the live streams says when it replaces a part that has been playing, like the single write.

**Tempo map**
- A loop over a tempo change no longer carries the tempo of its end into the next pass: every pass after the first
  begins with a one-beat ramp back to the tempo of the loop start, and the hint of the checker says so.
- The MIDI import reads a ramp of the export (one tempo event per beat) back as one ramp entry, so a round trip
  keeps the map entry for entry.
- `POST /tempo` and the `tempo` tool say what to do when a playing map refuses a ramp. On the lane the text and
  the button of a map that is switched off have their own strip, no entry lies under them.
- The real-time export under a map was measured against the map: every probe within one sample.

**Page**
- The counter marks and the step map panel no longer hang on a server that does not answer, say once when the
  server is away, and stop asking while the tab is hidden. A voice behind a closed fader is dimmed.

**Core and tests**
- A graph track that is swapped out fades with the tempo of its block (tempo bound delays keep time in the tail).
- Three tests that failed under load now measure what they mean to measure.

## 2026-12-05, forty-second update (source only, no new package)

Two things again. A project of the production side can now change its tempo over the arrangement. And the tools
for the agent that plays got a second round from the same three live sessions: this time the answers name what a
move does to the music that is already playing. Measured and tested throughout; nothing of it has been heard by a
human yet.

**Tempo map (production)**
- A project can carry a tempo map: steps and ramps at chosen beats (`tempo_karte`, at most 31 entries, 60 to
  200 BPM). The human sets them on a tempo lane above the ruler (drag, double click for the number), an agent with
  `proj_aendern` (`tempo_karte_setzen`, `tempo_punkt`, `tempo_punkt_weg`); undo and redo cover them.
- Playback follows the map, the page converts beats and seconds through one shared function, and the export
  (offline and real time) plays the map. The MIDI export writes every tempo entry, the MIDI import reads every
  tempo of a file into the map. Measured on a test instance: beat and time of the playback match the computed
  values, and the note onsets of the offline render sit at the computed samples.
- In a loop the entries apply on every pass at the same project beats. The core never jumps the tempo, so a loop
  that ends at another tempo than it starts carries the end tempo into the next pass; the checker says so.
- What does not follow yet says so: freeze, bounce, resample, merge and a recording across a tempo change refuse
  with a text that says what to do; an unwarped audio clip cannot cross a tempo change ("warp the clip first").
- The hand of the human on the tempo control wins: the map is overridden until it is switched on again
  (`proj_transport` `tempo_karte_an` / `tempo_karte_aus`, or the button on the lane); an agent's live ramp is
  refused while a map plays.

**For the agent that plays**
- Arcs and tracks check their patterns like a single write: every section answers the hints a stream write would
  give, before anything plays. `ab: "nach:<name>"` chains an arc onto a running one. A ramp and an arc name the
  highest fader they leave behind, and a move names the other mover that already rides the same control.
- A write that replaces a playing part says how long the old material played and what to do instead (stack a
  voice, or prepare the change); the dry run names it too.
- `klingt` got more honest: a stream behind a closed fader is still, with the fader as the reason, and the answer
  compares its low end with the kick before the fader opens. `pegel` and `mischung` name a closed container fader
  when the master is silent over a loud group, and `mischung` names a sample stream that masks the melody.
- The counter per voice (`gewissen`) can leave a voice alone on purpose (`lassen`), counts a sound ride as the
  turn of a kick or a bass, marks a voice behind a closed fader as inaudible and never names it, and the page
  shows the counter on the stream strips with a menu for the human's words.
- `graphen {name}` names the modulators of a graph that run free of the tempo and whether the graph follows the
  keys; a pattern with several pitches on a graph that plays one pitch gets a hint that names the knob to open.
- The studio tempo survives a restart. The listening trim of places 3 and 4 goes to the real strips.

**Page**
- The step map as a panel in the large Strudel view; the counter marks on the stream strips; cleaner detours in
  the graph view.

**Plugin**
- The modular plugin passes the host's tempo and beat position to the graph, so tempo bound delays and LFOs follow
  the host.

**Skills**
- The lessons of the playing agent's last notes, the tools of the last two updates, ambient in the arrangement
  mapping, and three statements corrected against the code (kit `clip`, the grid verdict example, a `seq` action).

## 2026-12-05, forty-first update (source only, no new package)

Two things at once. An AI agent played three live sessions in the studio and wrote down what went wrong; most of
this update turns that list into answers the tools give by themselves. And the factory instruments now sit at one
loudness. Measured and tested throughout; the instrument levels have not been heard by a human yet.

**For the agent that plays**
- New tool `ueberblick`: one read-only call at the start of a session for what there is to play with (streams
  and what each plays with, the four places, effects, the stock of sounds), and the hand tells a fresh session
  to call it first.
- An ok is not a sound any more. A pattern write says when the stream cannot play the pattern (`s(...)` on an
  instrument graph, a stream without an instrument, an effect graph in place of an instrument, a field the stream
  ignores), and the answer carries `klingt`: the level measured after the pattern started, or why nothing arrives.
- Seeing a clash before it sounds. New tool `schritte` draws who plays on which 16th, per stream and voice, and
  finds low hits that fall together and layers without a hole; `strudel {pruefen: true}` is a dry run that
  evaluates a pattern against what plays and writes nothing; a real write carries the same findings as hints.
- New tool `gewissen`: a counter per voice that grows while its material stays the same, weighted by role (a lead
  is due sooner than a kick), with the three things a human says about a part (praised, too much, the role).
  A write names the one voice that is overdue.
- Rides say where things stand: a ramp answers the value it starts from, a stop lists what was left where, an arc
  lists its fader targets and how many bars until its first move, and `ab: "phrase+1"` anchors without a race.
- `mischung` takes stream numbers and judges whether a stream's onsets sit on the 16th, triplet or swung grid, now
  up to 200 BPM (the onset detector no longer pauses 100 ms). `spektrum` and `pegel` say why an answer is empty.
- `graphen {name}` names what a graph brings with it: built-in delays and reverbs with their mix knob, whether
  they are tied to the tempo, and a default attack too slow for short notes.
- Tools that disagreed now agree: one picture of what sits on a stream channel (`graph`, `graphen`,
  `graph_plaetze`), no stale knob rows in `lage`, a listening trim that is clamped and taken back when its track
  leaves.

**Core**
- Instrument graphs on a Strudel stream now get the studio tempo and beat. Until now their tempo bound delays and
  LFOs ran at 128 BPM whatever the studio played, which put every echo beside the beat at any other tempo.
- `clip` and `legato` shorten the notes of an instrument stream (they were ignored there).

**Instruments**
- The factory instruments are aligned to one loudness, so swapping the instrument of a track keeps its level:
  the recipes, the synths, the drum devices, the sampled packs, the groove machines and their presets. Struck and
  plucked sounds stay quieter where a full chord would otherwise clip.
- The grand piano plays with 32 voices and two velocity layers; the mod wheel gives vibrato on the factory synths.

**Production**
- `proj_export_midi` applies the deterministic MIDI stages of a track and names the ones it does not apply.
- `proj_versionen {vergleich: [a, b]}` says what changed between two versions of a project.
- `proj_aendern` says when a change reloaded the playback while it was running.

**Skills**
- The playing agent's own lessons from the three sessions are in the skills (text first, EQ last; density before
  colour; lowering is not resting; an arc chain that carried 24 minutes), and each skill has `references/own-notes.md`
  for what an agent learns itself. The installer keeps that file and sets aside every other file an agent changed.
- The profile template starts a session with `ueberblick`, announces a part only when it sounds and reports in
  three lines.

## 2026-12-04, late night, fortieth update (source only, no new package)

Mostly for the agent that plays: more music it knows how to make, and tools that say what they do. The new cards
were played on a silent test instance and corrected from the measurements; no human has heard them yet.

**Skills**
- Four new genre cards in djk-craft: ambient and drone (G15), hip hop with boom bap and trap (G16), pop with verse
  and chorus (G17), liquid drum and bass (G18). Each names the nearest mix target of `mischung` as a direction.
- Style pairings (`references/pairings.md`): a groove from one world and a harmonic language from another, with
  eight languages described as idioms (Mozart, Bach, Beethoven, Chopin, Debussy, Satie, Reich and Glass,
  Morricone) and three worked pairings. When the human names a pairing the agent resolves it and says what it
  took from each side; when no style is given it picks a pairing itself instead of starting neutral.
- Sentences that said a Strudel cycle is always four beats are corrected (projects can be n/4).

**MCP tools**
- New tool `proj_export_midi`: the MIDI of a project as files (all parts in one file and one per instrument
  track). The answer names the tracks that are not in the files and why. A resting jam clip is left out, as in
  the playback. The MIDI stage chain of a track is not applied to the file yet.
- Tool texts corrected where they said something wrong: `warte` names `bis_takt`, the AUTO refusal of
  `instrumente` and `fx` says what to do, `stille` with `alles` lists the transport only when it ran, the
  ranges of `regler` paths match the core, and the texts say "the human".

**Page**
- The Strudel hint line is visible as soon as the server answers it, on its own line in every view, and is
  cleared on a refused write, a foreign write, REVERT and take over.
- The MIDI FX head mark shows the stages in chain order and no neutral groove; channel 0 reads "ch any"
  everywhere; parallel back edges in the GRAPH view lie next to each other.

**Tests**
- Four causes of tests that failed and passed on the rerun are fixed (log files read while still empty, a time
  limit that was too short for the pattern check, a fixed wait before an ordering check, a time value compared
  across two answers).

## 2026-12-04, late night, thirty-ninth update (source only, no new package)

Fixes from looking at the last two updates on a running test instance, and a round for the agent that plays.
The page changes below were seen in a browser at 1920 x 1080 and 1280 x 720; the tool changes ran against
test stubs only.

**Correction to the thirty-eighth update**
- The MIDI FX strip with the Groove section existed in the code but could not be reached on the page. It is now
  a folded section "MIDI FX" under the device of every instrument track, in the device window and in the dock;
  its head shows when a stage is on. Tracks that belong to a groove machine do not carry it, because the machine
  starts its own notes.

**Production**
- Strudel warnings such as "Can't do arithmetic on control pattern" show as a quiet line under the editor
  (large view) or in place of the state line (small deck), also after PLAY ALL CHANGED. The same warnings come
  back to the agent as `hinweise` from the live stream and the jam.
- A graph whose sample file is missing is refused at once, and a state the core did not load is said in
  proj_aendern, proj_lage and at the start; the page shows a sentence for both instead of the bare code.
- Overlapping clips on one track are reported. The verdict "the drop does not stand out" is no longer given when
  the loudest part lies at the start or the end of the piece.
- The GRAPH view routes its feedback line around the nodes.

**Sampler**
- A refused .sfz says why (what the file lacks or what is not supported) instead of calling itself "not an
  instrument". The MAP window counts zones in the words of the shelf and fits at 1280 x 720.

**Controllers**
- Switching FOLLOW off removes the rows the following wrote; rows learned by hand, and a preset loaded by hand
  onto a place without FOLLOW, stay.
- The Launch Control 3 tile shows its whole line, and channel 0 reads "ch any".
- The machine text routes find the machine of an open module.

**For the agent that plays (MCP tools and skills)**
- `stille` over a stream whose AUTO switch is off: that stream plays on, and the refusal now names it, says
  whether it still plays a pattern and which container strip can be closed with `regler` to make it inaudible.
  The skill djk-live says the same.
- The live analysis says after eight bars without a change that the set stands still. New per beat pump numbers
  and a low end comparison of two channels; measuring before the master chain; honest computing times; no false
  alarms for breaks, key and clap rolls.
- `regler` takes several moves in one call on one bar, `warte` waits for an absolute bar, `stille` with `alles`
  also stops decks, machines, loop decks and the transport it may stop and reports the master level.
- A refusal by a hand lock reads as that lock, not as "value out of range"; a wrong field, a wrong command or
  writing too fast is answered with the range or the waiting time. Kit sound names come with their lengths, and
  every automation lane of a project is listed.
- Export, stems and the mix recording say when their file lies in memory and is gone after a stop.
- Skills: a third pass over all six skills for the tool changes above.

## 2026-12-04, night, thirty-eighth update (source only, no new package)

A day's work that is built and tested but not yet seen or heard on a running studio; the notes say so where it
matters.

**Production**
- The MIDI FX strip of an instrument track has a Groove section: Swing (50 to 75 %), Grid (1/8 or 1/16) and
  Humanise (0 to 20 ms, notes only move late). It is the last stage of the chain, moves clip notes and arp steps
  alike, and plays the same in the export. A track without it plays exactly as before.
- A module with a groove machine (RB-338, TAKT-16 or a free box) renders offline: the export, stems, the loudness
  parts and FIND SOUND now carry the machine. With the machine running, the export takes the running pattern or
  chain; without, pattern 1.
- A project can hold 16 Cypher Modular effect stages instead of 8.
- FIND SOUND does not offer a candidate that differs only minutely, and starts again at once after a change to a
  fitting graph. Parallel edges in the GRAPH view lie next to each other.
- The per-track export had failed with a server error in the merged state of this work and is fixed.

**Sampler**
- INSTRUMENTS shelf: every instrument row has a MAP button. Its window shows the zones as a grid (keys across,
  velocity upward) with round robin, release marks, a keyboard strip and the wave of the selected zone with its
  loop points.
- SAMPLES tab: an .sfz file is a row of its own with AS INSTRUMENT; the report under it says what was ignored,
  left out or approximated.
- Release samples with a cross-fade set blend at the key borders instead of switching hard; without a
  cross-fade nothing changes.

**Controllers**
- Two controllers that follow the dock both get the card in front, each from its first knob. Moving a place to
  another port keeps FOLLOW, and entries learned by hand on another channel are no longer deleted.

**Agents**
- The six agent skills gained what a long live session and three test productions showed: a drum and bass
  card, a laid-back backbeat, a hat ramp as a build, bass and stab answering each other, scenes as a habit, the
  set recording at the start of a session, where a verdict of the analysis misleads, and when to reach for tools
  no skill had named. Wrong statements are corrected: reversed sounds, slides and tuning a kick low ARE possible.
- One correction matters for anyone who writes patterns: `n("0 2").add("<0 3>")` does not transpose. Strudel
  skips arithmetic with a plain string or number on a control pattern and plays the pattern unchanged; write
  `.add(n("<0 3>"))`. The cards that used the plain form are corrected, and the card checker now fails on such
  a warning.
- DEVICES.md no longer calls PFL, cue mix and the master level "human only"; only the cue level and the deck
  transport are.

**Under the hood**
- The TAKT voice computes its random LFO only at the wrap (bit-identical sound, the saving is not measured yet);
  a loudness table tool for the factory instruments (the levelling itself follows); flaky tests fixed.

Not seen or heard by anyone: the Groove section, the MAP window, the .sfz rows, the machine in an export, 16
effect stages under load, two following controllers on real devices.

## 2026-12-04, evening, thirty-seventh update (source only, no new package)

Fixes for the faults the thirty-sixth update named as open, and for what a run against a running instance found.
Everything here is measured or tested; nothing of it was heard, and no real controller was attached.

**Sound**
- Five effect knobs no longer click when turned while sound runs: Harmonizer Delay and Window, MultiTap Length
  and Taps, Micropitch Window. Delay times and the pitch window now glide; MultiTap tap levels fade over 150 ms
  instead of 10 ms, so an automated MultiTap sounds different from before.
- The spring tank is 8.3 dB louder on its wet path, so its default Mix sits at about -10 dB wet against dry like
  the other reverbs. A project that already uses it gets the louder wet signal.
- Sylphe: the default volume is doubled and each source has its own level trim, so the three sources sit within
  3 dB of each other at the default settings (the switch jumped by up to 20 dB). Factory presets keep their
  level; a sound you saved yourself with the vowel or noise source is quieter now.
- Hydra: the preset Sub FM Techno stays under full scale with eight notes, and fixed-frequency FM operators get
  a start phase per voice, so voices no longer add up in phase.
- The dub chord path of FIND SOUND offers only alternatives that differ by measurement, and its 264 ms echo no
  longer builds up over the others.
- Kennlinie is unchanged: its output never exceeds the input peak plus the Gain limit knob (12 dB at most), and a
  test pins that now.

**Controllers**
- Launch Control 3 with value feedback: after the bridge sent a value to the device, the next detent continues
  from the true value instead of jumping (jumps of up to 0.15 of the range were measured before).
- The device display shows the parameter name alone for graph knobs (the graph name used up 11 of 18 characters),
  with a short owner in front of strip, rack and insert rows; box names in the overlay have a separator.
- The Controllers window names a target of a project track by the track's name and number in the project, not by
  the core slot.

**Live**
- Large Strudel view: the bar the top bar announces is the bar a click lands on at that moment, also in the last
  quarter beat before a bar line.
- A refused Strudel pattern gets one sentence for an unclosed quotation mark, an unbalanced bracket or a
  mini-notation error, with the line.
- Groove machine take: switching from overdub to replace while a take runs now replaces, from the next pass of
  each track on.

**Production**
- FIND SOUND station rounds do not offer a place that equals place A, and the words of the places no longer
  repeat or change between rounds.
- The GRAPH view shows a sentence instead of a code when a module is open, its node kinds are English, and edges
  go around foreign nodes.
- Export in real time (a project with a plugin stage) reports whether the file goes over the ceiling from the
  measured peak, gives no limiter figure it cannot know, and waits up to 20 s for a starting plugin host instead
  of refusing.

## 2026-12-04, thirty-sixth update (source only, no new package)

Two days of work, grouped by what you notice. Several parts are built and measured but nobody has heard them yet;
the closing paragraph says which.

**Live**
- A DJ place can be a groove machine (MACHINE next to EMPTY, TRACK, STRUDEL, SEQ, LOOPS and STEMS). It shows an
  RB-338 with two units, a TAKT-16 with sixteen tracks, or a free box of 1 to 16 tracks, each an RB-338 voice or a
  Cypher Modular instrument. The TAKT-16 face has trig keys, a track bank and its own parameter pages.
- In the machine: REC records what you tap on the trig keys, ODUB or REPL sets overdub or replace, UNDO PASS takes
  the newest pass back, and CHAIN, COPY and CLEAR work per track. SAVE BOX keeps a whole machine with its patterns
  and strips; the browser section BOXES lists saved boxes and loads them onto a place.
- Keys of a MIDI keyboard can play and record into the selected machine track; an RB-338 unit that the keys drive
  carries a KEYS badge.
- Large Strudel view: the button next to the Strudel place (Esc closes) opens one column per stream with an
  editor, a state word, PLAY and an event strip. PLAY ALL CHANGED sends every changed pattern together and all of
  them land on the same bar. If one pattern is broken, nothing changes and the message names the stream. A stream
  that plays a sample kit lists the kit's sound names as chips under the editor (a click inserts the name), and
  every stream lists its saved patterns.
- A SEQ deck has a LOOP row with the keys 1 to 4: it renders one pass of the playing patterns into a loop cell. An
  empty pattern, a pattern on a host instrument (frozen or not) and a cell over 60 s are refused. The Strudel sum
  recording takes the same row and records whole bars.
- The live dock cards show up to eight front knobs for RB-338, Cypher Modular and Surge XT instruments in the host
  (a Surge card has eight macro knobs), and the MASTER card is filled. Questions in the dock and in the page modules
  (delete, replace, discard) use one dialog drawn by the page instead of the browser's own.

**Sound**
- Hydra is a new instrument on a six-operator FM block, with eight voices: the 32 classic DX7 algorithms next to
  the 16 earlier ones, a global feedback knob, an envelope on every operator, a fixed frequency on operators 1 to
  5, feedback on operators 1 to 4 and a stereo stage. Operator waveforms and key scaling exist in the block but
  have no knob yet. 16 factory presets. The 32 DX7 routing tables are generated from the MIT licensed algorithm
  table of the Plaits source; the source file of the table says so.
- Sylphe is a new granular instrument: a grain cloud from a sample file, the vowel wavetable or noise, pitch moves
  read from a band-limited copy, output stage with DC removal and mono bass. It plays the shipped starter sample;
  there is no live input. 10 presets.
- Phoenix plays a sound that was analysed into partials and shaped noise: key pitch, freeze or run, morph between
  two sounds, 16 knobs, 5 presets. Four factory sounds made from our own instruments ship with it.
- The TAKT voice runs as one native block (`takt`). It renders bit for bit like the 321-node graph it was derived from
  (a frozen test reference) and costs about a quarter of the processor time in the render lane.
- New effects: Cypher EQ 4 and EQ Pult (a four-band `eq` block: bell, shelves, notch, high-pass, low-pass with 12 to
  48 dB per octave, no latency), MicroPitch, Harmonizer and Shimmer (a real-time pitch shifter, block `tonhoehe`;
  it adds latency), FDN reverb, MultiTap (up to 64 taps), Federtank (spring tank), Width,
  Kennlinie (a signed dynamics curve, bit-exact at 0) and Reverse. With Hydra, Sylphe, Phoenix and the TAKT voice
  that is 15 new devices and 371 factory presets (311 before).
- Cypher Modular has 72 block types (62 before). `fm` takes its algorithm through a port; a graph may carry a
  modulation matrix (format `baukasten/3`): a source (LFO output, knob, velocity, gate or pitch) moves a block input
  with depth, polarity, curve and smoothing. In PRODUCTION the MOD button opens it for a track.
- Sampler: the instrument shelf has KEY XFADE (0 to 24 keys), VEL XFADE and REL HOLD (0 to 60 s); a change reloads a
  track that plays the instrument. The engine had the cross-fades since the twelfth update, the controls are new.
  SFZ import and export (`POST /sampler/instrument/sfz`, hand actions `sfz_import` and `sfz_export`) read headers,
  inheritance, includes and loop modes; the cross-fades travel as `cypherdj_*` opcodes. No screen for it yet.
- The instrument pickers list the group Flagship first (ten instruments); the other groups follow as Simple groups.

**Production**
- `+ MACHINE` opens a dialog that writes a chain of pattern numbers (up to 64) or a run from the launch history of a
  live place into the arrangement, as one undo step. A machine can also go to the studio as a module.
- A project holds up to 32 Cypher Modular instrument tracks (16 before). The strip of a machine keeps its level when
  DIST is on.
- FIND SOUND can walk a build path: PATH and a KICK track, then PICK leads from station to station through the ten
  stations of the shipped dub chord path; NEXT STATION shows up only after a station was skipped. BACK takes one
  step and removes what the station added; the family tree shows the picks. A station that cannot be rendered is
  skipped; a module with a groove machine is refused.
- In the cut view PHOENIX analyses the whole cut and builds a Phoenix device from it; PUT ON A TRACK adds the track.
  It is refused when 99 sounds already sit under one name or an analysis is running.

**Controllers**
- A sustain pedal (CC 64) holds released keys on every instrument kind. The pitch wheel bends by 2 semitones with a
  5 ms glide (host plugins keep their own range); the mod wheel is the `mod` output of the `note` block.
- The learn window can assign a control to hot cue, loop (4 beats), jump (4 beats) and the blend of a stem. A block
  Controller macros lets one knob move up to 8 targets, each reversible; a rack macro can be learned to a knob.
- A controller can follow the card in front in the dock: an effect stage, a group, a return, the master, and the
  FX3, FX4 and MASTER cards of the live dock. The card carries a CTL badge, FOLLOW puts its front knobs on the
  device, SAVE FOR keeps a layout per effect kind. What FOLLOW put on the knobs is taken away when the next card
  comes in front, also after a restart of the page server; a hand-learned assignment stays. This is early, see
  below.
- The LPD8 has factory layouts for six synths (Mono, Poly, Neuro and three wavetable synths): the pads step the
  choice fields like the Launch Control 3 buttons, eight knobs stay free. The pads work in all four LPD8 programs.
- The Maschine MK2 starts in a groove mode: pads play the tracks of the focused machine, STEP toggles steps, the
  displays show box, tracks and the selected pattern, and CONTROL returns to the Cypher Modular desk.

**Agents**
- 131 tools (126 before). New: `maschine` (22 actions for the groove machines), `weiter` (one move of a set: picks
  the next track that fits, loads it on a free closed deck, starts it on the next bar, listens for four bars, sets
  the trim), `modulation`, `graph_plaetze` and `graph_studio`. `loopdeck` takes `{von_seq: 1..4}`.
- `klang_runde start` takes a build path (`bauweg`), a station and a `kick_id`. About two dozen new refusal reasons.
- The six agent skills that ship with the tool server were revised against the tools as they are today: wrong and
  stale statements are fixed, notes an agent wrote while playing were taken over, and new references cover the
  groove machines, the further streams, sampler work and the sound round. Their descriptions say where one skill
  ends and the next begins.
- Tool texts and schemas that contradicted the code are aligned (`rec`, `box`, `regler`, `fx`, `maschine`,
  `proj_muster`, `proj_stems`).

**Install**
- `djk-start` installs the four Phoenix factory sounds; `djk-doctor` says that stem separation needs a GPU and is
  refused without one, while analysis runs on the CPU.

**Fixes**
- Freeze stop, bounce and export wait up to 4 s for the core's answer (0.4 s before), so a loaded machine no longer
  reports them as not answering. A held Enter key no longer confirms a dock dialog. A deck jump reports `bewegt`.
- A stop of the page server during a freeze ends the freeze at once instead of holding the stop for up to 4 s.
- A refused Strudel pattern answers in English (`Line 2: ...`).
- UNDO PASS of a machine still works after the recording ended. In FIND SOUND a skipped station stays skipped
  after a restart, and a station whose analysis failed once is offered again.
- A generated Phoenix device shows its own name with up to 32 characters (12 before), and the analysis no longer
  raises a nearly silent source without limit (40 dB at most).
- PRODUCTION: a return card has a delete control that asks first, an effect card keeps its Mix knob, and the tiles
  of a machine read T1 to T16.
- A test instance gets the reverb impulse responses, and `djk-start --instanz <i> --geraete-erneuern` refreshes
  the shipped device files in the instance's own folder.

Checked: the full test run is green on this state (19217 tests). Seen in the running studio: the Phoenix files
installed at the restart, the kit target of the drum stream, and a broken pattern refused with its English
sentence while nothing changed. Seen on a test instance only: the machine place with the TAKT-16 face and its
sixteen tiles, a free box with an RB-338 and two Cypher Modular instruments, the SEQ export (an empty pattern
refused, a one-bar Strudel pattern landing in a loop cell), the large Strudel view (three columns of equal width,
kit chips, three PLAYs landing on one bar, ten of ten equal in a probe), the dock cards, the FIND SOUND path (a
real round; BACK and the refusal `bauweg_passt_nicht` were not seen after their fixes), the learn page targets and
macros (injected MIDI, no real device) and the dock follow with a virtual LPD8 (focus, rows, values written to the
project, a removed card, a saved layout per effect kind). The last round of follow fixes (what a restart of the
page server leaves on the knobs, the badge on the live cards, no card changing its size, the pads in LPD8 programs
2 to 4) is built and tested but was not looked at again. Tested only: REC and keys into a machine, `weiter`, the
modulation matrix, SFZ, the pedal and wheels, the LPD8 layouts, the MK2 groove mode (no unit attached) and the new
dock dialog in the page modules. Measured by offline render, not heard: the TAKT block against the graph it
replaces (identical sample for sample in 68 cases; its strict load limit was missed in some runs on a busy
machine), the clipper at 12 to 13 dB drive (aliasing below -62 dB, no click), the new effects (43 of 44 front
knobs act, no tail that never decays), release samples and round robin of the sampler, and the levels of Hydra,
Sylphe and Phoenix (Phoenix peaks stay under -3 dBFS). The same measurement found faults that are NOT fixed in
this update: seven effect knobs click when they are turned (among them Harmonizer Delay and MultiTap Length and
Taps); Kennlinie can push a loud input to +12 dBFS at the lower end of Function; the spring tank is 7 to 15 dB
quieter than the other reverbs at its default; Sylphe is about 6 dB quieter than Hydra and Phoenix and its source
switch jumps by up to 20 dB; one Hydra preset exceeds full scale with eight notes and another adds its voices in
phase; several alternatives of the dub chord path cannot be told apart. Not heard by anyone: Hydra, Sylphe,
Phoenix, the new effects, the loop export and the FIND SOUND path. Nothing was tried on real MK2, LPD8 or keyboard
hardware.

## 2026-12-02, late evening, thirty-fifth update (source only, no new package)

**Live**
- SEQ scenes: the mute rows of a scene now go out one fade ahead of the bar, so the entering pattern plays its first
  beat instead of coming in late.
- Metronome: it is muted only while the check click runs, no longer by check mode alone.
- Isolate band roll glides in and out, takes its cycle length only at cycle boundaries, and carries on when engaged
  again during the release glide.

**Sound**
- Modular LFO: the phase is kept in double precision (audible change). Before, a slow free LFO drifted: a 0.01 Hz
  sweep wrapped after 108 s instead of 100 s, and below about 0.0014 Hz the phase stalled.
- Kits can be tuned to a key (`kits stimmen`, `POST /kits/stimmen`); gliding kicks are tuned in the window the
  render actually plays and land within 1 to 35 cents.

**Production**
- FIND SOUND matches levels on K-weighted loudness (BS.1770) instead of RMS. A place the level match cannot make up
  within 1 dB gets a narrower step or is dropped. A knob at the end of its range (Sub at 0) is tried in the first
  pass, so a coarse first round finds it. A place repeated from an easier level comes last and is marked max.
- Mix round: note proposals (`noten_vorschlag`) join the variants, with a move toward a reference groove. By default
  the reference rhythm applies to bass tracks only; a melody gets it only when named. Drum tracks get only note
  moves that keep the pitch.
- The ANALYZE window and the strip analysis with a reference comparison are part of 1.0 now, checked by a step of
  the production journey (J3).
- Dock: the TRACKS, GROUPS and EFFECTS rows fade out at the MASTER column, so a cut card reads as "more to the
  right" instead of looking covered.

**Measured, not shipped (content model, ARA stage 4)**
- Chords from stems and song sections from stem presence were each measured on a fresh set of tracks; the verdict
  for both was not to ship them.

Checked: the scene and metronome fixes were measured in the running studio. FIND SOUND was measured on a test
instance and not yet heard.

## 2026-12-02, evening, thirty-fourth update (source only, no new package)

**Content model (ARA)**
- One content store per audio source (by its sha256), in the terms of ARA: tempo, beats, bars, key, chords and
  tuning, each with a grade (detected, adjusted, confirmed). Corrections live in their own file beside the detected
  layer, sit on the source-second axis and survive a new analysis.
- A content lane under every audio track (the C button in the track head) and in the clip detail shows the beats,
  bars, key, chords and tuning of the clip's region; the key can be corrected there.
- The readers take the store first: warp map, deck key, sync, transients, library and stems (a stem inherits the
  content of its source). The library's existing analyses were imported into the store.
- Chords: a new detector (NNLS chroma, 60 templates: major, minor, 7, maj7, min7, Viterbi). Measured on rendered
  test clips 0.956 major/minor and on performed guitar comping 0.766 (GuitarSet). A harmony gate writes chords only
  when at least 80 % of the chord time fits the track's key: most dance tracks have no chord progression, and their
  detected chords would be noise. Key changes over time were measured and do not ship.

**Analysis**
- Bar one by vote (track start, kick re-entries, first kick, beat tracker majority): 99 % against hand-set cues,
  up from 92 %.

**Production**
- Correction to the thirty-third entry: LINEAR on the EQ is linear phase in the offline render only. Live the
  stage plays as a static EQ with no extra latency (the 42.7 ms named before no longer apply), so playback and
  export sound the same.

**Agent**
- The hand tool `inhalt` reads and corrects the content of a clip; `harmonie` takes the key from a clip's content.

## 2026-12-02, thirty-third update (source only, no new package)

**Production**
- Time signature, second phase: in a project of 3/4, 5/4 or any n/4 the metronome accent, the count-in, the
  arrangement quantize, loop REC and the deck start count bars of n beats. REC and loop lengths 1 to 12 beats and
  14 to 32 are allowed, FX beat lengths follow.
- Warp target per clip in the clip inspector: As in the material (the default, unchanged) or On the hit, where every
  warp marker snaps to the attack next to it. The export renders the same way.
- The EQ has a LINEAR switch: the eight bands as a linear-phase filter (an FIR of 4096 taps, partitioned
  convolution). The latency is fixed at 2048 samples (42.7 ms at 48 kHz), shown on the face and in the delay
  read-out, and the other tracks are delayed to match. The dynamic bands and the key are off while it is on, the
  accuracy below about 60 Hz is limited by the filter resolution, and a project holds at most 16 linear stages.
  Measured on probe signals; not judged by a listener yet.
- Break chops: a sliced break is found in the instrument search as drums ("Break chops: name, n slices") and its
  slices go onto a Baukasten track as notes. The tempo of a break file is read from its name (`Break_174_BPM`).
- FOLLOW in the PRODUCTION view runs along smoothly with the play head (at a third of the window) instead of turning
  the page; with a loop it scrolls back each round, FOLLOW off keeps the picture still.
- A Strudel field opens from STRUDEL in the STUDIO, PRODUCTION and TRACKER views and sends a pattern to a stream.

**Live**
- Starting the transport in a live project no longer starts the loop module with it: its groups are muted, and
  unmuting is the module's own start. A refused start mutes nothing.

**Agent**
- An ear while producing: `proj_analyse` with mode `urteil` judges the project as it plays (groove of the notes as
  played, key clashes, tracks that do not sound).
- An ear in live play: `mischung` judges per stream and per bar, by role, counting only out-of-key semitone pairs.
- `mix_runde` may swap the instrument or kit of a track as one of its variants, and refuses a variant of a track that
  a follower listens to.

**Builders**
- The page tests run in the CI gate in Chrome; the whole gate stays at about 15 minutes. They found a bug in the
  master lane menu, which is fixed.

## 2026-12-01, evening, thirty-second update (source only, no new package)

**Production**
- Kit sounds, `kit.json` schema 2: per sound a pitch in semitones, start and end, attack and release, hold (the sound
  stops with the note), choke groups and a key-follow range that plays one sample across neighbouring keys. The core
  plays all of it; Strudel patterns on live streams and jam tracks reach pitch and the kit settings, and the new route
  `POST /kits/klang_einstellen` writes them. Schema 1 kits load unchanged.
- The pan of a return channel is a lane of the arrangement like its fader.
- Vocals: a sung or spoken stem is transcribed into words with a local whisper model and cut into pauses, words or
  syllables in the sampler strip; the new tool `vox` turns words into loops on the 128 BPM grid. A 209 s sung stem
  gave 201 words in about 10 s.
- Reference analysis: `analyse_groove` reads structure, drum pattern, swing and bass line from the stems of a
  reference track, and `analyse_kicks` ranks kick samples against the kick of the reference (pitch and decay);
  `kits {aktion: aus_dateien, normieren_db}` builds a kit from the winners at one level. 125 MCP tools.
- The percussion recipes rim, conga, tom and metallic follow the pitch of the note.
- Judgement view: `proj_analyse {urteil: true}` gives the agent an ear while it produces. One line per finding over the
  whole range, worst first, with bar and track: bass masking, harsh 2-5 kHz, notes outside the key, a track too quiet or
  too loud for its role, a low end that is not mono, loose or stiff drums, a flat arc. It is a measurement, not a
  hearing, and says so in every answer.

**Studio**
- Opening a project no longer drops out the sound: swapping instruments runs on the track pool instead of the audio
  callback. The swap block took up to 11.9 ms against a 5.33 ms period (256 frames); now 1.8 to 2.5 ms.
- Knobs on a controller feel tighter: one write is in flight at a time, the newest value waits, and the answer is short.
- A container key follows the container: a deck key stays silent while its container holds a module or is empty.

**Builders**
- The whole test gate on the runner takes about 14 minutes instead of 26; a change runs its own tests in 3 to 6
  minutes. Nine causes of tests that failed only under load are fixed at the cause. `[ci ganz]` in a commit message
  runs the whole gate.

## 2026-12-01, thirty-first update (source only, no new package)

**Agent**
- New reference `references/strudel.md` in the `djk-live` skill: the Strudel dialect of this studio in 390 lines. Where a
  pattern runs (live streams, jam tracks, PRODUCTION clips), which functions work and which are refused or silently
  do nothing, the kit sounds, which fields reach a knob or a send and which are deaf, ten patterns that play as written
  and the five most common mistakes with the refusal an agent sees. `djk-jam` and `djk-craft` link to it, and the
  Hermes profile `music` installs it with the skills. Every example is run by the studio's own evaluator and mapping
  code (`djk/tools/craft/check_strudel_ref.mjs`); its test runs in the fast tier. The "frozen randomness" wording of the
  jam and craft skills now says what happens: 16 bars of random values, then an exact repeat.
- Notes of a MIDI clip can be edited in place: a selection `wahl` (ids, index, pitch, beat, velocity or ranges of them)
  picks notes for `noten_aendern` (absolute values or relative shifts) and `noten_loeschen`; a selection that picks
  nothing is refused (`keine_noten_gewaehlt`), never a silent no-op. The new command `noten_auslagern` moves or copies
  the selected notes into a new clip on another track in one call, keeping note ids; moving one voice to its own track
  took 37 commands before. `proj_noten` reads MIDI clips too, and moving a clip to another track with `clip_aendern`
  (id kept) is documented.
- `proj_lautheit` answers a loudness curve: LUFS and true peak per window of bars for every track, group, return and
  the master from one render per strip. Renders run two at a time (about 1.8 times faster on an 18-track project), and
  a track that is silent because its clip rests is reported with the reason `ruht` instead of a render.
- `proj_lage` takes `spuren` (only these strips) and `kompakt` (no EQ bands, knob values or pattern code): on an
  18-track project the answer shrinks from 53 KB to 14 KB, or 3 KB for two tracks. `graphen` with a name lists every
  knob with range, default and unit, and the new read-only tool `insert_info` describes every insert kind and its
  values. 123 MCP tools.

**Production**
- FOLLOW in the arrangement runs along with the playhead instead of turning the page. The playhead stays at one third of the
  window from the left and the time axis scrolls smoothly under it, every frame; at the start of the song it first runs
  to that place. A jump or the return of the loop bracket puts the window back at once. Scrolling by hand still turns
  FOLLOW off.

**Start page**
- The start page says near the top that any MCP agent can work the studio, with the Hermes profile one script away.

## 2026-11-30, thirtieth update (source, and the CC0 work pack as a release download)

**Sounds**
- New: the work pack, our own one-shot samples, dedicated to the public domain under CC0 1.0. `djk-starter werkpaket`
  renders it on your machine from the shipped graphs and presets, measures every sound and keeps only those that pass:
  808-style and 909-style drums at documented knob positions, basses, leads, keys, plucks, pads, chord stabs and
  effects. Every sound has a JSON sidecar with its settings, note, length and the measured values (peak, level, pitch,
  decay times, the checks it passed). `--zip FILE` packs the folder. The same pack is attached to the release
  `werkpaket-2026-11-30` for anyone who does not want to render it.
- Acoustic instruments (grand piano, upright piano, harpsichord, pipe organ, vibraphone) are sampler graphs on the
  Versilian Community Sample Library (CC0), downloaded at a pinned version the first time they are needed.
- A sound test bench (`djk/testbench/klang/`) measures drum and bass voices against target values: envelopes, decay
  times, pitch over time, spectral peaks and brightness.
- The 808-style kit is retuned against those targets, and every voice now sits at a usable level next to the kick; the
  909-style kit passes all its targets. The RB-338 follows the classic acid bass values for filter, accent and slide, and
  its notes start on the grid.
- Baukasten: the saw oscillator is band-limited (aliasing far below hearing), the diode ladder filter matches its
  reference response, and the ladder filter reaches self-oscillation at full resonance.
- 63 new factory presets, at least three for every genre family and role, so a first track needs no samples.

**Mix**
- New tool `mix_runde` (FIND MIX in LAB): up to four candidate mix moves for one word like "muddy" or "too thin", each
  rendered and measured on the master and on the touched strip, played back as A/B places; the place you pick is written
  back, the others are cleaned up.
- After a project switch, a fader of an instrument stream keeps its saved value instead of taking the value of the
  project before.

## 2026-11-29, night, twenty-ninth update (source only, no new package)

**Agent**
- The start page lists the five agent skills with a link to each, and the Hermes README links the `skills/` folder the
  profile takes them from.
- The `SOUL.md` of the Hermes profile `music` is a working manual now, not only a list of rules: the agent's role (it
  plays, the human steers), how a piece comes about from the brief to the arc, how to work with the human's ear (what
  plays and what they like stays, a wish is about one element, a remark is a direction for the next phrase, save a
  praised state before changing it), and the levels it keeps without being asked.

## 2026-11-29, late, twenty-eighth update (source only, no new package)

**Agent**
- New skill `djk-craft`: what to play, not how to work the studio. 142 cards in nine files: twelve genres, rhythm and
  percussion, bass, harmony (chords into a melody), synth sequences, arrangement, motion over minutes, sound and mix. A
  card names when it fits, gives a pattern that plays in a jam track as written, says why it works, how to vary it, what
  to check and what to avoid. The skill starts with a table that maps words like "stumbling", "boring" or "muddy" to the
  cards that usually fix them.
- The sequence cards cover the classic tricks of hypnotic synth lines: an on-beat figure with syncopation, the second
  half reversed, the flat second of the Phrygian mode, three-step figures against four-four, octave jumps, a frozen
  random velocity repeated over eight steps, a sparse counter line, delay and reverb on a send.
- Every genre card writes its drums over eight bars with small changes at bars 4 and 8 and names what keeps the track
  moving. The motion file explains why a draft stitched only from scenes stands still and how a take with rides does not.
- `djk/tools/craft/check_cards.mjs` checks every pattern of the skill with the evaluator of a jam track: a period of 1,
  2, 4, 8 or 16 bars, notes inside the named key, standard kit names, fields the studio plays. Its test runs in the fast
  tier.
- The Hermes profile `music` installs the skill with the other four, and its SOUL tells the agent to open it before the
  first note of a new piece.

## 2026-11-29, evening, twenty-seventh update (source only, no new package)

**Jam (STUDIO, LAB)**
- Rides come back in the draft: a fader, a send or a device knob of a Baukasten track that is moved while a take runs (by hand or by the agent) is written into the log of the take and becomes a lane of the draft at the same bars and beats. Long rides are thinned; the draft answer lists in `hinweise` what was thinned, dropped or not recorded (a target that has a lane in the module is not recorded).
- In the pattern text, `room` and `delay` now play on the track's send into a hall or a delay return, and `cutoff` and `resonance` on the Cutoff and Resonance knob of a Baukasten graph; the jam, the draft and PRODUCTION evaluate the same text the same way. A send can carry a clip envelope for this. A workbench module has no returns of its own: `room` and `delay` sound only after the track has a send to a hall or delay return. Without one the pattern still plays, the field is ignored, and the status line says `kein_send` with the next step (give the track such a send, then write the pattern again). A track without a filter knob gets `kein_filter` the same way.
- The status line of a track and the answer of a pattern write give the reason for every ignored control (`ohne_ziel_gruende`), and the envelope editor of PRODUCTION offers the send of a track as a target.
- New call `jam {zurueck: bar, take?}`: brings back what every track played at that bar of a take (the running or the last one by default), at the next bar line, like a scene launch. It brings back the tracks, not the mixer: faders, sends and knobs keep their values. A stored text that no longer evaluates is `muster_fehler` and nothing is launched; a bad bar is `takt_ungueltig`.
- Still not carried into the draft: a tempo change inside a take.

**Production**
- The lane head of an automation lane has two rows now, so the target picker is no longer squeezed by the + Mod button.
- The pressed PLAY key is readable again: the label no longer turns green on green while it plays.

**Agent**
- Journey 5 now says what the agent may turn on the mixer: the master level, the bus faders and the effect routing, but no jump of more than 6 dB on the master, a bus fader or a loops or stems container (a raise that large has to be a ramp of at least one bar). The headphone level, the AUTO switch, MIDI learn, pairing and the plugin scan stay with you.
- The saturation pool is 32 stages per project; the documentation still said 4.

## 2026-11-29, twenty-sixth update (source only, no new package)

**Jam (STUDIO, LAB)**
- Jam in STUDIO: a track of a loop workbench module can play Strudel text. A pattern field above the notes takes the text, a change lands on the next bar line, and a REST key silences a track while its text stays. A jam head shows the take, the bar and what is pending. Scenes save what every track plays and launch it on the next bar; they are renamed from the context menu. Every take is written down with the label and the writer of each change. Marked LAB: not yet tried on a running studio by a person.
- A jam can become a song draft: TO PRODUCTION builds a new production project from a take or from a scene order. Every track plays what it played, from the bar it played it; every scene is a marker; every clip that came from a pattern keeps its text and can be regenerated in PRODUCTION. The agent does it with `jam {nach_produktion: true}` (the last take, or `take`, or `szenen` with `takte`, an entry may be `{szene, takte}` for its own length) and reads the takes with `jam {takes: true}`. The jam keeps playing; opening the draft switches the project. A section that enters in the middle of a loop becomes a short head clip plus the loop, so held notes stay whole. Tempo changes inside the take and fader moves are not carried over yet.
- New tool `jam` in the MCP server (121 tools now): read the module, create one, add tracks, write a pattern, rest a track, save and launch scenes, stop. New skill `djk-jam`, shipped with the other skills and the Hermes profile. A track the human has touched by hand is refused with `handarbeit_vorhanden` until they say otherwise.

**Agent**
- A profile for Hermes Agent, `music` (`hermes/`): one script installs an agent that plays and produces in the studio with the model of your choice. It carries the studio's MCP server, the skills and a short operating manual with a glossary of the German tool names, and it has no shell and no file access.
- What the first agent session found, fixed in the studio: an agent can no longer silence a sounding live set by opening another project (refused `live_laeuft`, with the way through in the text); `graphen` answers a short list by default and takes `art`, `text` and `name`, so the catalogue of more than 150 graphs fits one answer; `instrumente {produktion: [1, 2]}` starts the Surge hosts of the production slots, which an agent without a shell could not do before (`wirt_fehlt` now names that tool). The surprises it noted went into the skill `djk-live` (`references/studio-gotchas.md`, a section on moving from the jam to a production project, the 32 bar arc shape).
- New skill `djk-production`: the working loop for building a track in the arrangement (read, change with one command list, play, measure, correct), with a first track step by step and a table of the refusals an agent meets. It ships over MCP like the other two skills.

## 2026-11-28, twenty-fifth update (source only, no new package)

**Mix bus**
- Cypher Glue: a mode of the compressor stage with stepped ratio (1.5, 2, 4, 10), attack and release, and an auto release that follows the program (fast after a transient, slow after sustained reduction). Four starting points for the page and the agent: Bus, Drums, Master and Smash.

**Production**
- Cypher Clipper: the clip curves (soft and hard) now run at 8x oversampling and the Hard clip has a Knee knob (0 to 12 dB) that rounds the corner; a new Clipper starts with a 3 dB knee, existing ones keep the sharp corner. The saturation stage now delays its track by 80 samples instead of 69, which the delay compensation takes into account.
- Cypher Multiband: the three-band compressor stage has its own face with draggable crossovers and a gain reduction bar per band, can listen to a key (KEY button, for example the kick ducking only the low band) and lifts quiet material per band (upward compression with a threshold, a ratio of 1 to 4 and a range up to 24 dB; a second bar shows the lift). Existing multiband stages sound as before

## 2026-11-28, twenty-fourth update (source only, no new package)

**Note editor**
- Note editor, time (slice 2): move a note in time or stretch it by an edge, by drag (1/16 of the clip grid, Alt for free)
  or by the agent (`audio_noten_aendern` with `zeit_um`, `a`, `e`). The note length stays on a move, a neighbour that touched the
  moved edge follows it, and a stretch outside 0.25 to 4 times or an overlap is refused.
- Note editor, quantise and key (slice 2): "Quantise starts to 1/16", "Snap to key" and "Snap to semitones" with a strength
  from 0 to 100 percent, and the agent's `audio_noten_raster`. Vibrato and drift stay, a note at a limit stays unchanged.
- Note editor, vibrato and drift (slice 3): both are set per note from 0 to 400 percent of what was sung, with "Flatten
  vibrato" and "Flatten drift" in the menu and `vib`, `drift`, `vib_um`, `drift_um` for the agent.
- Note editor, measurement (slice 3): the render measures the pitch of each edited note in its output (a note whose middle part is too short or unvoiced has no entry) and reports the
  distance to the target in cents (`messung`, shown by `proj_noten` as `render.messung`); `proj_noten` also gives the
  offsets in milliseconds, the stretch and the vibrato and drift widths of each edited note (`mass`).

**Production**
- Key source for EQ Pro. An EQ stage has a KEY button like the compressor: a dynamic band in a key mode (Above (key), Below (key)) now reacts to another track, a group, a return or a DJ input, so the bass shelf can duck only while the kick plays. Without a key the band acts on its own signal as before, and the agent sets the key with the same commands as for a compressor.
- Cypher Clipper. The saturation stage has soft and hard clip curves and a ceiling, the insert menu has a Clipper entry, the master strip a CLIP button, and the agent reads how far the clipper goes over its ceiling.
- EQ Pro and De-esser. A bell or shelf band of the EQ stage can act only above or below a threshold (a dynamic band), the insert menu has a De-esser entry, and the agent reads the deepest dynamic change of an EQ stage.
- Transient shaper and imager. Two new insert stages for any strip: the transient shaper raises or lowers the onset and the tail of a sound separately, and the three-band imager sets the stereo width of the low, mid and high band and can make the lows mono. Both add no delay, and the agent can place and set them. The saturation pool grows from 4 to 32 stages.
- Modulators. An LFO with five shapes, tempo synced or free in Hz, swings a track fader, a track pan, a return fader or a
  knob of a Cypher Modular track around its base value. "+ Mod" in the lane row of a track head adds one; depth is in the
  unit of the target, bipolar or unipolar. The sweep is added on top of the value, a lane and your hand, so turning the
  knob moves the centre while it runs. Modulators run while the transport stands and the export renders them like the live
  sound. The agent has `mod_neu`, `mod_aendern` and `mod_loeschen`.
- Modulators, live value. A knob of a Cypher Modular track shows a ring from its base position to the modulated one, a track fader
  and pan a second marker, and the modulator row reads "base → value". The agent reads the same with `proj_auto` and a `mod_id`.
- MIDI FX. An instrument track can carry a MIDI FX chain in a strip above the front panel of its device view. The arpeggiator
  (seven patterns, rates 1/2 to 1/32 on the project grid (triplets from 1/4 to 1/16) or free in Hz, octaves, gate) plays now for clip notes,
  played keys and the agent's notes, and in the audio export. Chord, scale, velocity and chance play too, in the order chord, scale, arp,
  velocity, chance. The agent reads per track the notes taken in and sent in `proj_lage`.
- Chord lane. CHORDS in the transport bar shows a row under the ruler of PRODUCTION with chords or keys from a beat on (double click, drag, Delete);
  the agent has `harmonie_setzen`. A track with MIDI FX Scale on Project key follows it, for clip notes and played keys. The lane is stored, sent with the
  playback and read by the engine.
- Envelope follower and more modulator targets. A modulator can now be an envelope follower: it follows the level of another
  track (attack, release, sensitivity) and ducks or opens a target, for example a pad fader that ducks with the kick. It reads
  the previous audio block, so it lags the source by up to 21 ms. Modulators also move a track's send level, a parameter of
  an insert stage, a rack macro and a plugin parameter; "Mod" in an insert's popover and in the parameter rows of a plugin
  adds one, and the compressor, saturator and limiter faces draw a ring on a modulated knob. A parameter a rack macro drives
  is modulated through the macro (`param_gemappt`). A plugin parameter is played about 50 times a second by the page server.

## 2026-11-27, twenty-third update (source only, no new package)

**The agent and the live hand**
- Agent keys and rules for the hand. Every call of the agent's MCP server now carries a key, a level and the tool it
  comes from. Nothing is configured: the page server creates a key file in your user config folder at start and the hand
  reads it. The level is read, write or destructive, and every tool belongs to one class (a table in the code; the
  hand's call reference gives the counts). The key of the local hand may do everything. Further keys with a chosen level (read, write,
  full) are made, listed and revoked under "Agent keys" in the pairing dialog and shown once. The Stop Cypher button
  refuses every agent write (409 `ki_gestoppt`) and shows AGENTS STOPPED until Release. Writes are rate limited per key
  (20 at once, then 2 per second; destructive calls 3 at once, then 1 per 20 seconds; the answer is 429
  `zu_schnell` with the wait). Destructive calls are refused while music plays (409 `musik_laeuft`), except tools whose
  destructive part is stopping the sound. Every call, and every refusal after the caller is identified, goes into a log file, and
  the last 50 show in the new AGENT LOG panel. Your own browser, controllers and tablet are never limited. A request whose Host header is not the
  local address of the page is refused (421). The key separates agents from each other, not from other programs of the
  same user, who can read the key file.
- The agent may now turn nearly every mixer control: crossfader and its sides, master level and compressor, channel
  targets, PFL and cue mix, bus faders, FX routing, the live keys and the deck grid. On the mixer only the headphone level
  and the deck transport stay human only; on the page, among others, AUTO, releasing Stop Cypher, proposals, MIDI
  learn, pairing, the plugin scan and plugin windows stay yours. A raise of the master level, a bus fader or a loops or stems container fader or trim by more than 6 dB must be a
  ramp of at least one bar, else the server answers `nur_rampe`. Stop Cypher also holds FX routing, the live keys and
  the deck grid.
- Timed pattern moves. A `spur` can switch the pattern of any pattern stream (1, 2, 3, 5, 6, 7, 9, 10; a stream without
  a generator is refused with `strom_ohne_erzeuger`) at a bar of the track. A track starts at `ab` (`takt`, `phrase`) or
  at an absolute bar with `anker_takt` (`anker_vorbei` when that bar has passed), and `probe: true` checks everything
  and answers with the plan without scheduling anything. `lage` names the bars that `takt` and `phrase` would pick now.
- Timed Surge changes. `klang setze` takes `ab` (`jetzt`, `schlag`, `takt`, `phrase`) or `ab_beat`, and a `spur` move on
  `wirt:bass/<parameter>` or `wirt:melodie/<parameter>` sets a discrete Surge parameter (a switch, a type, a mode) at its
  beat. The host reloads its state at that beat, so put it on a quiet beat: it cuts sounding notes.
- Pattern fades. Strudel patterns know `.rein(n)` and `.raus(n)`: the level of every hit follows a fade in or out over
  n bars counted from the bar the pattern takes effect. A second argument (`.rein(n, schon)`) says how many bars of
  the fade have already run, so a fade carries across the next pattern change. A held pad note does not fade; use a
  fader ramp for that.
- Live scenes, tool `szene`. `sichern`, `ersetzen`, `laden`, `liste`, `zeige` and `loeschen` store and restore a
  snapshot of the live sound in the open live project: patterns with their phase, stream labels, control values,
  graphs, FX and FX routing, the Surge states and the running loop tracks of the agent. `laden` brings back only what
  differs, from the next bar, continues fades that were running and lists what a rule refused under `ausgelassen`.
  It first saves the live state as the automatic scene `_vor_laden`, so a restore is undone with `laden _vor_laden`;
  `stille` saves `_vor_stille` before it silences everything. These scenes are not the launcher scenes of the loop decks.
- Stored setups, tool `aufbau`. A setup holds a scene, the tempo, the four container faders and the graphs of the
  Cypher Modular streams, outside any project. `laden` opens the live project when none is open and ramps the faders
  over 2 bars, including the container faders that sit closed after a core restart; a fader on a track place without
  a hearing check is left out (`kein_hoerschein`). A fader that is closed when saved is not stored, and the answer
  warns about it. `loeschen` moves the file into a bin folder. Loading stops the agent's own running arcs and scene
  tracks first, so they cannot write over the restore.
- Arcs, tool `bogen`. An arc is layers of Strudel patterns with an entry bar, an optional exit bar and fades, plus one
  break with a drop, over 1 to 128 bars. The server compiles it into one `spur` and starts it through the same rules
  (AUTO, Stop Cypher, anchor, `probe`); the answer carries the compiled body and the plan (`+ layer`, `- layer`,
  `break`, `drop`). Layers on one stream are stacked, a stream the arc has no layer on is never touched. `spuren`
  shows a running arc with its bar and the next change. An arc does not loop; repeat it with `warte` and a new `bogen`.
- `warte {bis: "spur_ende", name}` waits until a track is `vorher_takte` bars before its end (0 to 64, default 4) and
  says whether it was `vorher`, `gestoppt` or `beendet`. The wait has a fixed deadline (`frist`) and ends with
  `uhr_steht` when the master clock stops. `lage` and `warte` take `kurz` (only what changed since the last `lage`
  or `warte` answer) and `felder` (only the fields you name); `pegel` takes `nur_hoerbar`.
- Mix check, tool `mischung`. It listens to the master for 1 to 16 bars (default 4) and compares the spectrum in third
  octaves with a rough curve for a genre (techno, house, deep_house, dub, techstep, minimal; the curves are set by hand
  and marked `ziel_grob`). The answer carries the bands, the chroma and the key (from the argument or a playing deck),
  short-term loudness, the highest peak seen in the window (not a true peak), the stereo correlation and a verdict. It
  reads only.
- Voice material, tool `stimme`. It turns phrase WAV files (one per phrase, no speech synthesis) into one loop with a
  slot per phrase, `stil` roh or fluester, and puts the loop on a channel (`erz/5` to `erz/7`, `pad/1`, `pad/2`). The
  answer says which note plays which phrase. The same step runs on the command line as `stimme_bauen`.
- Stream labels. Every stream can carry a short label (1 to 60 characters) that says what it plays. `strudel`, a `spur`
  move and the layer names of `bogen` set it, every pattern write replaces it, and a write without a label clears it.
  `lage` and the studio read show it. The Strudel place gets a channel strip row above the stream rows: one large cell
  per stream with its number, its label (else the start of the pattern, dimmed), a level meter, a blink when a hit
  rises above the running level, and a line for the running arc with its bar and the next change.
- The hand speaks the MCP revision 2026-07-28 and serves the two skills of the package (`djk-live`, `track-analysis`)
  as MCP skills, so a client can load them from the server. Clients of the earlier revision keep working, and a
  missing skills folder leaves the tools unaffected.

**Production**
- Noise gate and multiband compressor as insert stages in PRODUCTION. The "+" menu of a strip offers Gate (16 per project) and Multiband (8 per project, three bands Low, Mid and High with two crossovers); the limiter pool grows from 2 to 8.
- Larger insert pool in PRODUCTION. A project now holds 160 compressors and 160 EQs (one of each for every track, group, return and the master) for its insert stages (was 12 and 8).
- Send automation. The level of an existing send of a track into a return can be drawn as an automation lane: the lane
  menu of a track offers "Send <return name>" for every send without a lane, and the lane is drawn and edited on the dB
  scale of the fader. It plays live and in the export. Tracks only, not groups. The lane is evaluated once per audio
  block, so a step is smoothed over up to 21 ms. A send with a lane cannot be switched off until its lane is deleted
  (deleting a return removes its send lanes), and nothing grabs a send lane by hand. In the routing matrix a send cell
  with a lane is marked ("Automated: the lane sets this send"). The agent writes it with `proj_aendern` `auto_neu` and the
  target `send.<returnId>`; no new tool.
- Markers in the PRODUCTION view. A strip above the ruler holds named markers (Intro, Drop, Break). A click moves the
  start marker to a marker, Shift click loops from it to the next marker, which also sets the export range, a double
  click renames, a drag moves it on the grid, Delete or the context menu removes it, + MARKER adds one at the start
  marker. Markers move with inserted and removed time and are one undo step with it. Projects without markers are
  unchanged. The agent reads them with the project and writes them with the new commands `marker_setzen` and
  `marker_loeschen`.
- Piano roll tools. SNAP now offers 1/32 and the triplets 1/16T, 1/8T and 1/4T next to 1/16, 1/8, 1/4, BAR and OFF,
  and the grid lines follow it. QUANTIZE follows SNAP and has a strength (STR) and a swing (SWING, 50 to 75 percent).
  HUMANIZE shifts start and velocity by a random amount (TIME, ±VEL) with a new draw on every click. SCALE keeps new
  notes, vertical moves and the arrow keys in the key of the project. The agent's `proj_aendern` takes the commands
  `noten_quantisieren` and `noten_humanisieren`. A snap value saved by an older version is kept (1/4 stays 1/4).
- Export delivery formats. Next to the float master (WAV, 48 kHz, 32 bit float, as before) the export now writes
  delivery files made from it: WAV at 16, 24 or 32 bit float, FLAC at 16 or 24 bit, MP3 at 192, 256 or 320 kbit/s, at
  44.1, 48, 88.2 or 96 kHz (MP3 at 44.1 or 48 kHz). Sample rate conversion is libsoxr, a 16 bit file gets TPDF dither.
  The new export dialog has presets (Master only, Release, Promo, Release and promo, Custom). Without a choice the
  export is exactly what it was.
- A loudness target (-14 LUFS and -1 dBTP, or a true peak ceiling) checks the master and every delivery file, each
  measured on the file itself. It reports, it never normalises the mix: a true peak above the ceiling is a warning.
- Release metadata (title, artist, album, year, genre, ISRC) goes into the delivery files: WAV tags with a BWF chunk,
  FLAC with BPM and key, MP3 as ID3v2.3. The master stays untagged, a switch leaves the tags out, and ffmpeg still
  writes its own encoder tag. No cover art, no OGG, Opus or AAC.
- The per-track export can write its set in WAV or FLAC at the chosen depth and rate. The agent's `proj_export` takes
  `abgabe`, `ziel` and `ohne_meta`, and the new `proj_export_spuren` writes the per-track set. The delivery formats need
  an ffmpeg with libsoxr and libmp3lame; the Ubuntu package has both.
- The export dialog chooses where the files go: "Export to" picks any folder below your home folder or on a mounted disk
  (the agent's `ordner`), and SHOW FOLDER opens the folder of the last export.
- Note editor on audio clips (slice 1): "Detect notes" finds the notes of a single-voice clip (a vocal, a lead, a bass
  line), shows them over the clip, and you can change the pitch of a note by up to 24 semitones and reset it. Each
  step is one undo step, and the clip plays the edit as soon as it is rendered; untouched parts stay bit-identical.
- A project with edited notes carries a new optional clip field `audio_noten`. An older build refuses such a project
  with "unknown field audio_noten" instead of dropping the edits silently. Projects without note edits are written
  exactly as before.
- Note editor: the timbre of a shifted note stays closer to the original (the spectral envelope is read with a smooth
  curve between the partials). Renders made before are computed again by themselves.
- 128 tracks in PRODUCTION (was 32). The agent's paths `spur/1..128/*` and the level readings follow, the APC20 project
  mixer reaches every track in banks of eight, and the controller table gets the rows for tracks 33 to 128 appended.
- Master meter in the PRODUCTION transport bar: momentary and short-term loudness, integrated loudness since RESET or
  PLAY with its distance to the export target, true peak and stereo correlation, measured from the output as heard. A
  click on the correlation value opens a vectorscope, which the ANALYZE window shows for LIVE OUTPUT as well. The A/B
  buttons switch all master stages off and on at matched loudness. The agent's `analyse_live` returns `lufs_i` and
  `luecke_s` and takes `reset` to clear the held values.

**Devices and plugins**
- Cypher Drive (`fx-drive`), an insert device with six curves (Tape, Tube, Soft, Hard, Fold, Crush), drive, character,
  tone, output and mix, and a three-band mode with its own drive per band; six factory presets.
- Cypher Echo (`fx-echo`), a character delay with seven synced divisions and a free time, low and high cut and drive
  inside the feedback, tape wow, ping-pong and ducking by the input; five factory presets.
- Cypher Space (`fx-space`), a convolution reverb with zero reported latency and four synthetic rooms (Hall, Room,
  Plate, Chamber), pre-delay, cuts, width and a blend with the algorithmic reverb; eight factory presets. On the panel
  of a stage a ROOM selector swaps the room and keeps the knob values (one undo step), and LOAD IR makes a copy with
  your own impulse response from a file of a sample folder (cut to 2 s). It was measured on probe signals and has not
  been judged by a listener yet.
- Cypher Chorus, Flanger, Phaser and Tremolo, four modulation insert devices with free rate or tempo sync from 1/16
  note to 4 bars (the tremolo doubles as an auto-pan); sixteen factory presets.
- Plugin parameters on lanes and knobs. Any parameter of a plugin stage can be drawn as an automation lane (target
  `plugin.<stage>.<index>`, up to 16 per stage, sent to the plugin at 50 Hz). Up to 16 parameters sit on controller
  knobs: the MIDI button on a parameter row arms the learn flow, and the agent assigns one with `plugin_regler_setzen`.
- Sidechain key for plugins. A plugin stage whose plugin has four or more audio inputs takes a key (Key selector on the
  stage, `insert_setzen` `key` for the agent); otherwise the answer is `kein_schluessel`. A change of the key restarts
  that plugin's host.
- A VST3 bundle with several plugins lists each plugin as its own entry; the later ones load through a small shim
  module that the install builds (until then they are listed as blocked with the reason `mehrklassen`).
- Eight effect hosts instead of four: a project can run up to eight plugin effect hosts at once.

**Performance**
- Cheaper EQ and saturator oversampling. The halfband filter of the 2x oversampler is folded (35 multiplications per
  sample instead of 70) and uses an AVX2 and FMA path when the CPU has both, else a portable one. EQ bands skip work
  that cannot change the result. An EQ stage with all bands neutral is bypassed with the same latency, and leaving the
  bypass matches the always-on path within -120 dB. Where the oversampler runs, the output differs from before by less than -120 dB against the peak (test bound), so
  such an export is not bit-identical to one from the previous update; at 96 kHz the bands are unchanged.
- Track insert chains in parallel. A track whose chain needs nothing outside its own strip now runs trim and chain on the
  worker that renders the track. Groups, returns and the master stay serial, and so does a track that listens to a sidechain
  key or is a key source; no chain moves into a track unit while a freeze runs. The result is bit-identical to the serial path (a test compares every bus and the
  master over 3000 blocks).
- Meter and gain reduction bars in the page refresh once per frame, and with no arrangement playing the idle reset of
  the insert pool runs once per quiet stretch instead of on every audio block.

## 2026-11-24, twenty-second update (source only, no new package)

- Labs: 57 features are marked experimental. The studio shows a small LAB mark on them (tooltip "experimental, may
  change"), and the README and the features list name them in a Labs section. Everything else is what 1.0 promises.
- The journey chapters (DJ, live set, production, sound design, agent) cover more of the studio: hotcues, deck loops,
  scrub, pre-listen on headphones, channel compressor, hall and the cue output; the loop deck pop-up with slices, warp
  and devices; automation, the insert effects, delay compensation, MIDI export, collect, project zip, relink and undo;
  every device family, the drum synth, Kraken and the piano roll; the agent's ramps on the bar grid. Each step is
  driven and measured by a tour script on a test instance.
- Fix: an insert compressor with attack 0.1 ms, the lower end of its range, made the project export fail.

## 2026-11-24, twenty-first update (0.4.0~rc3 beta)

Release candidate 3 of 0.4.0. It replaces rc2, whose package did not install on Ubuntu 26.04. The program itself is
unchanged; everything listed under rc2 below applies.

- One package for Ubuntu 24.04 and 26.04. The rc2 package depended on `librubberband2`, which 26.04 no longer ships
  (it has `librubberband3`), so `apt install` refused it there. The time-stretch library is now linked into the two
  programs that use it, and the package names no such dependency.
- Before a release the package is installed and started in a fresh VM of each of the two Ubuntu versions: install,
  start, demo, sound on three channels, the tour through the agent tools and stop. Both runs passed for this candidate.

## 2026-11-23, twentieth update (0.4.0~rc2 beta)

Release candidate 2 of 0.4.0, the candidate for 1.0. The update is mostly one browser for everything you bring in, safer
projects, a SYNC that lands on the bar, and a pass over the interface at 1366×768.

**One browser, import and your own material**
- A browser drawer opens on the DJ, STUDIO and TRACKER places (key in the header, key B). Its sections: LIBRARY, KITS,
  COLLECTIONS, PRESETS, INSTRUMENTS AND EFFECTS, and THIS PROJECT inside PRODUCTION.
- Bring your own sounds: drop audio files, folders or zips on the drawer (upload queue that routes by file type), pick a
  folder, or import by path. A desktop audio file can be dropped straight onto an audio track. Imported loops and
  one-shots get a light tempo and root-note analysis, and the catalogue builds as a background job with progress and a
  first-start card. A file whose real checksum differs from the claimed one is refused.
- Kits: make a kit from a folder, rename, duplicate, delete, preview, export and import as a zip. Collect all also copies
  the project's kits.
- One tag system for every item (tracks, loops, kits, presets): one search field with tag chips, RELATED items, batch
  tags and saved searches that act as smart collections. The hand tools `tags` and `verwandt` read the same data.
- User plugin folders are scan roots; the plugin list shows the plugin version.
- The library status line follows the build, and tag search no longer filters by file kind by accident.

**Projects that survive**
- Export a project as a portable zip (it carries its kits) and import it on another machine.
- Automatic and named project versions with restore (browser and hand tools). Missing files can be found, relinked and
  cleaned up from THIS PROJECT.
- A take being recorded leaves a run file at record start. If the program is killed, the take is rescued when the project
  opens and can be placed on a track (`proj_aufnahme`). Kill test on a test instance: four kills, no
  recording lost, the orphaned take rescued.
- Page errors are kept in a rotating file; `cypher-dj report` collects the state for a bug report and `cypher-dj doctor`
  checks the machine (limits, PipeWire, CUDA, versions) before you start.

**DJ**
- SYNC aligns the bar phase to the playing deck, not only the beat. Measured on seven starts: at most 1.44 ms off, zero
  beats. Before, two decks could start one beat apart on the bar. PLAY stays beat-quantised.
- Loudness: the automatic trim of a loaded track now acts on the player in front of the container blend, so a loop that
  left the player no longer leaves +18.5 dB on the channel strip. Your hand trim adds to the automatic one; the automatic
  part is shown read-only as an AUTO label next to GAIN (hidden at 0 dB) and goes back to 0 when the deck is unloaded.
  Old state files migrate.
- REC MIX records the DJ mix and the live set from the page (and the hand tool `mix_aufnahme`).

**Live and loop deck**
- Showing LOOPS or SEQ again brings the parked deck back instead of creating a new one. Before, two park rounds ended in
  "loop deck full" and the loaded loops were unreachable.
- FX 3 of a loop lane is a post-fader send of its group: chain, fader and mute act on it, nested groups and moving group
  faders included (exact group gain, no estimate). The FX 3 default scene is no longer 19 dB too quiet, and one starter
  loop at 0 dB fader peaks at 2.36 dBTP below full scale.
- COLOR of a loop lane lives only in the STRIP row, the duplicate knob in the lane foot is gone.
- Measured: loop strip HI, MID, LOW, COLOR, HALL, DELAY, mute, solo and keys 1 to 3 each act as labelled; 12 of 12 SEQ
  scene starts land on the bar (2.4 to 6.1 ms late).

**Sounds and presets**
- Factory check over all 213 presets (163 instruments, six phrases each): 18 presets reached 0 dBFS or more before, none
  does now. 16 of them got a lower VOLUME, the shaker and lead-acid a lower fixed level (shaker 2.15 dB, lead-acid 1.8 dB
  quieter). The 18 changes are pure level changes: a null test against the old render leaves -144 to -146 dB.
- Cypher Saturation and the effect lab have a 5 Hz DC blocker at the output, so saturation no longer adds a DC offset.
- Preset preview: hear an instrument or effect from the browser on the headphones (offline render with a cache, role
  phrases per instrument, effects through a starter loop, level about -18 dB RMS, cut off after 20 s, last click wins).
  Presets can be exported, imported and marked as favourites; the hand tool `preset_vorhoeren` plays the same preview.
- Public names in every text of the interface: Cypher Modular, Cypher Comp, Cypher Saturation.
- A built-in sanity check (`werkscheck`) renders every factory preset and device: 285 rows, 0 red, 1 skipped (Surge XT
  is not part of the package).

**Interface at 1366×768**
- The DJ place, the loop deck, the pop-up, the tracker, PRODUCTION and STUDIO were checked in Chrome at 1366×768 and
  1920×1080. Fixed: overlaps and cut-off labels on the DJ desk in both library states, a header that was 89 px high
  (now 68 px), a transport bar of five to six lines (now two), loop deck rows that sank below the edge (visible scroll
  cue, scene keys and go key back at base size), the NEW MODULE menu leaving the window, PRESETS and BROWSE in a low dock
  (at least three data rows, the list comes first), an open SHELF covering instrument controls, a SAVE key hidden under
  PFL in the Strudel place, the arrangement getting at least 300 px, loop names that keep their end (middle ellipsis,
  full name as tooltip).
- Library at 1366: type tabs and search on one row, the other filters behind a FILTER key.
- Text contrast of at least 4.5:1 in tracker cells, song list cells and the COLOR PARAMETER label; name keys in the
  preset list at least 20 px high. The tablet pairing dialog and the CONTROLLERS tab say plainly what they do.

**Package, install and update**
- The package is `cypher-dj_0.4.0~rc2_amd64.deb` for Ubuntu 24.04; the agent tools are now 112.
- Update from 0.3.0 keeps your own work: in the check with the first candidate a user preset and a recorded take stayed
  byte-identical and the services came back. Program-owned state may change on update (shipped graphs, the demo project
  with a backup in `.versionen`, the catalogue); your presets belong under `nutzer/`, a hand-edited shipped graph is
  replaced.
- Checked on a fresh Ubuntu 24.04 machine: install, start in 17 s, ten services, demo playing, MCP with all tools, no
  write into the program folder, sound smoke test (Strudel, RB-338, an acid bass, silence after stop).
- Every test instance keeps all its stores in its own folder, so testing never writes into your library, plugin folder
  list or sound-kit folder.

**Reliability and tests**
- The six user journeys (bring your own sounds, DJ, live set, production, sound design, agent) run as scripted tours
  against a real instance and measure the recorded sound, with a handbook chapter for each.
- A soak tool drives a long run and judges it per minute; its ten-minute dry run passed.
- The full test gate runs in about 20 minutes on a dedicated machine, down from about 160 minutes. Affected files only run per
  change.

**For builders**
- A self-hosted CI runner builds and tests every push; a tag starts the package workflow: clean build, smoke test in a
  VM, upgrade check, then the release is created as a draft, verified and published in one step. `release.sh` sets the tag
  only after the export check passed.

## 2026-11-23, nineteenth update (0.3.0 beta)

**Package for Ubuntu 24.04**
- cypher-dj comes as a `.deb` for Ubuntu 24.04 (x86_64), attached to the release. `sudo apt install ./cypher-dj_0.3.0_amd64.deb`
  pulls the system packages it needs; no compiler, Rust or Node.js install is needed. It brings its own Node.js 22, a
  trimmed Strudel tree (2.4 MB), the own VST3 instruments and effects prebuilt, and the two helpers the starter material
  needs.
- One command, `cypher-dj`: `start` (real output on the default sink, Strudel, instruments), `stop`, `status`, `demo`
  (opens the starter project and plays it) and `mcp` (prints the one JSON line that registers the 100 agent tools in an
  MCP client).
- The program lives read-only in `/opt/cypher-dj`; everything the studio writes goes to the user's folders. Removing the
  package leaves them untouched.
- Checked on a fresh Ubuntu 24.04 machine with the compilers made unusable: install in under a minute, demo playing,
  Cypher Modular instrument and RB-338 sounding, fourteen write paths through the agent tools without a write into the
  program folder, 100 tools over MCP. The binaries are built for any x86-64 CPU with SSE4.2 (no AVX-512).
- Surge XT is not in the package. Without it the melody channel plays the Cypher Modular instrument and the bass channel
  the RB-338.

**Places the studio writes to**
- The track library, the collections, the pattern library and the arrangement journal now follow the storage table like
  the other user folders, so they no longer need to live inside the source tree. Existing folders keep their place.
- Node.js, Strudel and the VST3 folder are found from the environment if set, else from the program's own location.

**Loop library**
- Loops that hold only digital silence are marked "silent" in the library and in the hand tool `loops`.

**Docs**
- INSTALL.md has a section "From the package" and the NodeSource setup for building from source as one command.
- README names four views and the loop lane strip.

## 2026-11-22, eighteenth update

**Loop deck pop-up**
- The key ⤢ on a loop deck place opens the deck large: its four columns with eight cells each, a scene key on every row,
  a strip under every column and a bottom area with the tabs CLIP (the clip editor of the selected cell) and DEVICES (the
  device dock). A scene starts a whole row on one point of the launch grid; a scene with a tempo ramps the tempo over one
  beat there. A second press on a playing cell stops it, in the pop-up, on the DJ place and on the APC20.
- While the pop-up is open, the Akai APC20 is its launch grid: clip grid, clip stop, scene launch and stop all, with LEDs
  that follow the launch. The hand tool `session` drives the same grid. A separate SESSION view existed for a day during
  development and is gone again: two places for the same launch grid were one too many.
- Clip editor for audio cells: CLIP (transpose, reverse, fade), SLICES (slice grid by bars or transients, pads, play order
  with shuffle and stutter, slices to a sampler kit, the re-ordered cell rendered into a new cell), WARP (key lock) and
  ENVELOPES (filter, send and gain envelopes per cell that restart with every loop).

**Loop lane strip**
- Every loop track has the same strip in the pop-up and in the STRIP row of the DJ place: HI, MID and LOW knobs (fully
  left takes the band out, so there are no separate kill keys), a COLOR knob, HALL and DELAY sends, mute and solo, and the
  keys 1, 2 and 3.
- COLOR on a loop track is the COLOR of the main mixer: the art chosen there (FILTER, SPACE, DUB ECHO, SWEEP, NOISE, CRUSH)
  works on every loop track too, the centre is dry.
- The keys 1, 2 and 3 work like the keys of a main mixer channel: 1 and 2 send the track through the beat FX units, 3 sends
  it through the Cypher Remix on FX3. A track in FX3 still follows the fader and crossfader of the channel its deck plays
  on. The hand tool `loopdeck` sets the same keys (`fx`).

**Places**
- Strudel place: one tab per stream instead of stacked rows.
- SEQ place: patterns can be collapsed, and unused kit samples hidden, remembered per project.
- DJ view mixer: the channel strips keep their height when the library is collapsed; the places get the room.

## 2026-11-22, seventeenth update

**Installing on a fresh machine**
- INSTALL.md was followed word for word on a fresh Ubuntu 24.04.5 machine, and every place where it broke is fixed: it now
  names the Rust install (rustup; Ubuntu's own cargo is too old for the lock file), lists `pulseaudio-utils` with the system
  packages, installs pnpm 10 for Strudel and gives the NodeSource commands for Node.js. With these, the path from a clean
  system to the demo playing took about four minutes of machine time.
- Real-time limits: after joining the group `pipewire`, the user services keep the old limits until the user manager
  restarts. INSTALL.md says how to restart it and how to check the limits the services really get.
- `djk-start` checks those limits itself and warns when the core would run without real-time priority or with too little
  locked memory; before, it started silently without them. It stops with a clear message when `pactl` is missing, and on
  the first start it prints one line for the installed panels instead of one line each.
- `djk/hand` ships its `package-lock.json`, so `npm ci` installs the tested versions.

## 2026-11-21, sixteenth update

**Containers as the console unit**
- The mixer now has four containers, A to D, each with one channel strip and one input: empty, the deck player of that
  container, or a module. Whatever sits in a container sounds through its fader, EQ, filter and sends, and nothing reaches
  the master past a container.
- Any module can sit in any container, a Strudel module in A or B included. A module no longer has fixed channels of its own.
- The Strudel module holds one track per stream, up to 16 streams, each with its own strip (inserts, filter, EQ with kill,
  fader, sends into a Hall and a Delay return). The streams 9 and 10 are normal streams now. The old `erz/<n>` paths keep
  working, controller maps and scripts need no change.
- The arrangement engine has eight returns instead of four.
- The loop boxes are gone; loops play in the loop deck. Production runs as a service with a hidden strip and renders
  bit for bit as before, and the previewer is a service as well.
- Project files are written as `cypherdj-projekt/3` with the four places; older files are lifted when they are opened.

**Engine load**
- A muted pattern no longer computes behind its closed mute: it gets no new notes, its tail dies away and its instrument
  rests. Whether a note is muted is decided on the note's own sample, so a scene that unmutes on the bar keeps the note on
  that bar. With the track's PFL on, a muted track keeps its notes for the cue.
- When the track workers have to step back and the serial fallback cannot keep up either, the workers come back on the next
  block instead of staying off for minutes. Before, a heavy project could slow the clock to half its tempo.
- Every one of the 16 Baukasten tracks of a project now moves its sound live when a knob is dragged (before: the first 8).

## 2026-11-20, fifteenth update

**Loop decks**
- The LOOPS place now holds two loop decks (LOOP 1 and LOOP 2) of four tracks with eight cells each, in place of the two
  module slots A and B. Each deck sums into one mixer channel, L1 and L2.
- A click on a cell launches it on the next point of the launch grid (a quarter beat, half beat, beat, bar or four
  bars); the cell that was playing on that track ends on the same point. A loop keeps the master tempo, a one-shot plays
  as recorded. Launching works with the transport stopped or running, and the transport does not stop a playing loop.
- Scene buttons start a whole row of cells at once; an empty cell in the row stops its track.
- Every track has a volume, a mute and a filter (left low-pass, right high-pass, centre neutral).
- Cells have a name, one of 16 colours, a kind (loop or one-shot), a gain and a length; they can be moved and swapped,
  also between the two decks. Library loops and the loops and stems of a module can be loaded into a cell, and a track deck
  can export its running loop into a loop deck track with LOOP and 1 2 3 4.
- Loop sets store the content of a deck under a name; loading one replaces the deck in a single undo step.
- A running loop can be re-entered at one of eight slices.
- A Traktor Kontrol S8 side can show its loop deck: the pads launch cells in the cell colours, SHIFT and a pad stops a
  track, the encoders move the row pair and the grid, the faders, dials and buttons set volume, filter and mute, the
  display buttons launch scenes and CAPTURE takes the running loop of the track deck into the deck.
- Every loop track has its own small channel strip inside the deck: a three-band EQ with kill, a HALL and a DELAY send whose
  echo stays inside the deck's mixer channel, and one effect slot (for example Remix or Crunch). The strip row is folded away
  by default and opens with STRIP; on the S8 the FX buttons switch the four dials between filter, the EQ bands and the sends.
- The four faders now belong to the four places: place 1 is strip A, place 2 is B, place 3 is L1 and place 4 is L2 (the S8
  and the APC20 stay fixed). What stands in a place, a track deck, a SEQ deck, the Strudel sum or a loop deck, sounds
  through the fader of that place; a loop deck plays into the channel of the place that shows it.
- The Strudel place can record the sum of its three channels into a loop deck track: a click on a track number in the row at the foot of the
  place takes the running sum and writes it as a new cell.
- Screenshots: a new LOOP 1 view with the channel strip row open, and new DJ view, media library, effects and overview
  images that show the loop decks instead of the old slots.
- Launching, switching, the filter and the slices were measured in the studio; the feel on the page and on the S8 is still to be
  checked by hand.

## 2026-11-20, fourteenth update

**SEQ deck**
- Every SEQ deck has its own PLAY/STOP in its head. On a stopped live container it starts this deck alone; a second
  deck joins a running one just before the next bar and leaves on the bar, so decks come and go in time.
- "hide empty" folds away the lanes that hold nothing at the press and counts them in the pattern head; a lane added
  or emptied afterwards stays in view.
- A place that holds a SEQ deck can switch to TRACK, LOOPS or Strudel at any time: the deck is muted on the next bar
  and kept, and SEQ shows it again. Before, the deck had to be cleared first.
- A Novation Launchpad Mini MK3 can be the step grid of the SEQ deck: four lanes of 16 steps in the colours of the
  page, a white playhead, a pad press sets or clears a step. Built and tested against a simulated device; the look on
  the real device is still to be checked.

**DJ view**
- On screens around 1080 px and lower the library dock now gives way, so the faders of the lower mixer strips stay
  visible while it is open.

**Docs**
- The overview collage shows twelve current views, among them the SEQ deck, the LIVE view, the tracker and Cypher
  Remix; the gallery has new screens of the DJ view, the SEQ deck, the tracker and the Remix window.

## 2026-11-20, thirteenth update

**First track made entirely inside cypher-dj**
- Cypher produced a five-minute techno track in the application alone: the patterns written in TRACKER, Kraken as
  bass, drone and acid line, the Drum Synth, a Kick Synth tuned to the key and resampled to audio, Duck by Kick,
  returns and automation lanes, measured and exported in PRODUCTION. The founder judged it by ear and liked it. Every
  place where the work got stuck became a fix or a note below.

**Studio**
- Every insert stage, return, group and the master can open in a window of its own (WINDOW ↗ on the card or in the
  chip menu), with the full surface of the stage; a knob turned there writes into the project and the window follows
  the project. A window whose target was deleted says so, and undo brings it back.
- Hints for newcomers, from a usability test with a reader who knew only these docs: the empty arrangement and the
  DEVICES list say how to add an instrument track (double click or drag), the deck says how to open the library
  (⤢ or G), TRACKER says when EDIT is off, the export line names a loop-only export, and the preset menu is labelled.

**Tracker**
- The ProTracker import was run against 25 real modules (public domain and Creative Commons) and now matches the
  length libopenmpt plays for all of them. Fixed on the way: 15-sample Soundtracker modules, pattern loops (E6x),
  pattern break and position jump (Bxx, Dxx), tempo and speed changes (the project tempo is the mean over the rows
  played), songs faster or slower than 60 to 200 BPM, and the level of 6 and 8 channel modules. EC, ED, E1, E2, EA,
  EB and 9xx without a note are reported and left out.
- Clearing the last note of a pattern removes the emptied clip and its linked copies, so no empty clip stays behind
  in every section.

**Install**
- A fresh install from this repository in an empty Ubuntu 24.04 container found three faults, all fixed: the start
  script could not read the storage table, `djk/requirements.txt` lacked Pillow (the S8 and Maschine screens), and a
  Python module of the Surge host was shadowed by a package of the same name.

**Sounds**
- An offline check of 78 sounds (Kraken, Drum Synth, the 8-bit devices and the presets of the six upgraded synths)
  found no DSP defect and eight sounds that were too hot: Kraken Fold Drone, the Juno pad of Poly Synth, the choir
  wavetable synth and two Amiga presets now peak below -1 dBFS.

**Limits to know**
- The window of a stage was checked against a stand-in page; size and place on a real second monitor and the native
  plugin window were not.
- Two Kraken presets (Gate Walker, Glass Rain) keep sounding after note off on purpose; in a set that can surprise.

## 2026-11-20, twelfth update

**Tracker**
- A fifth view, TRACKER, shows the open production project as tracker rows: a column per instrument track, a cell per
  note, the song list as the arrangement. There is no separate tracker document: what you write there opens in
  PRODUCTION and the other way round. Keyboard entry, selection, clipboard, interpolation, transpose, undo and
  transport; time insert and remove and section commands with ripple; a text form of the pattern.
- Patterns that repeat in the song are linked clips: an edit in one reaches all of them, and trimming one unlinks it.
  PRODUCTION shows the chain sign and the section borders on the ruler.
- Effect commands in up to four effect columns, in the manner of the classic trackers: arpeggio, slide up and down,
  glide to note, vibrato, tremolo, volume slide, set level, retrigger, pan, sample offset and reverse, on a grid of
  ticks per row (6 by default, the 50 Hz of the old trackers at 125 BPM and 4 lines per beat). They are stored as
  commands and unrolled for playback, offline render and MIDI export; on stepped 8-bit devices every tick is a jump,
  on smooth devices the movement glides.
- 8-bit devices for the Baukasten: amiga (a bank of up to 32 sample slots in the manner of an Amiga voice), chip-puls,
  chip-dreieck and chip-rauschen, built on two new blocks, `paula` and `lfsr`. Templates 8-BIT 4 CHANNELS and CHIP,
  SAVE MODULE and a tracker shelf.
- IMPORT MOD reads a ProTracker module into a new tracker module, samples and patterns included, in one undo step.
- TO DJ hands the current section (up to 64 beats) to a SEQ deck, one pattern per instrument track.

**One dock**
- PRODUCTION and the EFFECTS tab of DJ and LIVE use the same dock as STUDIO: one card per track, group, return, effect
  unit and the master, the effects as chips on the card, the same menus and the same floating windows. In PRODUCTION
  it replaces GROUPS, RETURNS and INSERTS; in the EFFECTS tab it replaces the channel strips, the detail view and the
  MASTER, SENDS and BUS panels. Cards take plugin, effect and preset drops, + INSERT lists what can go there, and a
  chip menu holds bypass, order, key source and the native window.

**Instruments**
- Kraken, a semi-modular synth with four voices and a 16 by 16 patch field, with a cabinet view that draws the jacks
  and cables, and 14 factory presets (six of them use the patch field). New blocks `matrix`, `funktion` (a dual-slope
  function generator) and `lpg` (a low-pass gate).
- Drum Synth: a kit of eight pads (kick, rim, snare, clap, tom, closed hat, open hat, cymbal), each pad a drum recipe
  with its own knobs, picked by the played note through the new block `notenwahl`.
- Front panels for the rest of the instruments and effect graphs (analog role instruments, wavetable, FM, sampler,
  drums), and factory programs of the Launch Control 3 for every instrument panel. A panel greys a control that is not
  heard with the current settings and says in its tooltip what makes it heard.
- The DEVICES list has a star per device, filter chips for favourites and your own collections, and a double click
  adds the instrument as a new track or the effect to the selected strip.
- Sampler: key and velocity cross-fades between zones and a release level that follows the hold time.
- Wavetable tables are cached and shared between voices: a 256-frame table needs about half the memory and half the
  build time, bit-identical to before. Tables can now hold up to 256 frames.
- Fixes that change the sound: the Phase mod knob of Neuro Bass and the Clean sub knob of the Reese wavetable synth had
  no audible effect and now do; the wavetable oscillator restarts only on a rising trigger.

**Engine and studio**
- MIDI export writes one channel per part (drums on channel 10) and widens the bend range to the largest bend.
- A Surge host that systemd restarted gets its parameter map back without waiting for the next command; a deck load
  ends running fader parts of the whole coupling group; a return fader lane can be taken over by hand while its
  automation plays.
- A number of smaller fixes in the tracker, the slot banks, the start scripts and the tests.

**Limits to know**
- The tracker, Kraken, the Drum Synth and the dock were checked in automated tests (the dock of the EFFECTS tab also in a
  headless browser); they have not yet been heard in full by a listener. The MOD import reads four-channel ProTracker
  modules and was tested with generated modules, not with a collection of real ones.
- The dock is not yet in the FX1, FX2 and COLOR units of the DJ view; they keep their old surfaces.
- SFZ import and export for the sampler are not built.

## 2026-11-18, eleventh update

**Controllers**
- A controller place can follow the synth in front. With FOLLOW on for a place in the CONTROLLERS window, the knobs of the
  instrument you select (a project track in PRODUCTION or in the workbench, a pattern of a SEQ deck, a channel in
  INSTRUMENTS) are put on the controls of that device, and they move with you when you select another one. Factory
  presets ship for the Novation Launch Control 3 and the Akai LPD8 for six synths: Mono Synth, Poly Synth, Neuro Bass and
  the three wavetable synths (reese, supersaw, chor). SAVE MAPPING keeps your own layout of a synth, which FOLLOW then
  prefers over the factory one. A knob of a project track that you turn on a controller is written into the project
  after it has rested for a moment, as one undo step labelled Controller, except for a knob that a lane or a clip
  envelope drives.
- Programs on the Launch Control 3. A preset can hold several programs: whole assignments of the 16 encoders and 8
  buttons for one synth, cut along the boxes of its front panel (Mono Synth has four: oscillators, mixer and filter;
  envelopes, LFO and voice; modulation and chaos; effects). Page up and Page down step through them, and the device
  window turns to the page that belongs to the program. The display shows the program number and the names of its boxes
  for a moment.
- The eight buttons of the Launch Control 3 step the choice fields of a synth, such as waveform, filter type and voice
  mode: every press moves the field to its next position and wraps around.
- The LEDs of the Launch Control 3 show the colour of the panel box the control belongs to, the same colour the device
  window gives the box. Every program starts with the strongest colours.
- The values of the knobs go back to the endless encoders, so after a sound preset, a program change or a move with the
  mouse an encoder carries on from the real value instead of jumping.
- A mapping entry can be valid on any MIDI channel, so a device set to another channel or program still drives its
  preset. An entry on an exact channel wins.
- The keys and pads of a MIDI keyboard play the instrument in front. That is the selected project track while it is in
  front (the studio arms it for MIDI for as long as it is in front, without writing anything into the project, and a
  recording takes that arm back), or a live channel: the bass, the melody, the extra pattern streams and the two loop box
  pads. The CONTROLLERS window shows one line, KEYS to the target, with a switch. A note that is assigned to a button in
  the learn table is a button, not a key.
- Akai APC20 as the project mixer: while the main window shows PRODUCTION, faders 1 to 8 move the tracks of a bank of
  eight and the master fader moves the project master (the fader travel follows the taper of the page's faders, so half
  travel is half travel on the screen). Activator, Solo/Cue and Record Arm are mute, solo and arm of the track, with
  their LEDs. Shift with Play or Stop starts and stops the arrangement, Shift with Left or Right steps the bank, Shift with
  Up or Down moves the track in front, and the synth window and the Launch Control follow it. PRODUCTION frames the tracks
  of the bank with an orange bar. In every other view the APC20 is the DJ console as before.

**Studio**
- A window of its own for the instrument of a project track, for a second monitor: OPEN in the PRODUCTION track head and
  in the header of the device panel, WINDOW on the device card of the workbench dock, OPEN in a SEQ pattern head. The
  address is `#geraet=<track>`. It shows the front panel of that track and follows the project: values changed in the
  main page, by undo or by a controller show at once, and a knob dragged there makes the same undo step as in the main
  page. The window follows the track in front (FOLLOW in its title line; off pins it to its track), and one window
  serves every track.
- The device window has a controller strip above the panel. It draws the controls of every controller that drives the
  track in the layout of the device, buttons and pads included, with the number of the control inside the knob it drives.
  HIDE and SHOW fold it (folded at first); the head line with the program, LEARN and SAVE MAPPING and the box titles
  in the LED colours stay. LEARN arms a knob of the panel for MIDI learn.
- PRODUCTION track heads: every track fader has the same length (a long device name is cut instead of widening the head),
  a fader or pan that a controller moves shows in the head at once, and a yellow frame with CTL marks the track the
  controllers drive.
- Five duplicate instruments leave the instrument pickers: Greif 2, the three Juno Pad variants with echo, hall and
  dynamics, and the sync lead example. A loaded one stays listed where it sits, the graphs still load by name, and their
  sounds stay in the sound list (Greif 2 sounds carry the suffix II; each of the other four has one factory sound).

**Instruments and effects**
- Synth upgrades. Mono Synth gets a chaos LFO (rate, to cutoff, to oscillator 2 pitch) and a clean sub that skips filters
  and effects. Poly Synth gets wave position, warp, stack, phase modulation and chaos. Neuro Bass gets warp, stack, phase
  modulation, chaos and drift. The three wavetable synths get warp, stack and chaos, and in part phase modulation, a clean
  sub, band drive and a chorus. Warp has three modes (bend, asym, sync); stack adds a copy an octave up, on some synths
  also an octave and a fifth. With every new knob at its start value, the default sound and the factory presets of
  before render byte for byte as before (a null test against the old graphs). Measured on synthetic signals, not yet
  heard by a listener.
- 191 factory presets of our own devices ship now, 143 of them for Cypher Modular graphs.

**For the assistant**
- Cypher can set a controller place and its FOLLOW flag. Learning, presets and mapping stay with you.

**Limits to know**
- Not confirmed on the device: that the encoders carry on from the value sent back (the bytes go out, the unit sends no
  echo), the text on the Launch Control 3 display, the button LEDs, the step buttons, and the keys of a keyboard reaching
  a live channel (tested in the core's tests only). The encoder LEDs were seen lit on the device; the first, pale palette
  was replaced by saturated colours that have not been looked at since. The Page buttons were measured on the unit.
- Akai APC20 in PRODUCTION: the Shift functions are taken from a description of the device and were not measured on it.
  The rest was checked by injecting MIDI; hand tests so far were the faders (whose taper was corrected after one), not
  mute, solo, arm or the steps of bank and track.
- Controllers reach the knobs of the first eight Cypher Modular tracks of a project (the core has rows for eight). The
  ninth to sixteenth track take a knob by hand but no controller.
- The first press of a step button after a restart or a preset change starts from the value of the row, not from the
  project's value.
- A Launch Control 3 left in its fixed default mode sends on another channel and does not match the factory presets.

## 2026-11-18, tenth update

**Studio**
- Buttons and pads of a learned controller can be assigned to switches and deck actions with a click in the
  CONTROLLERS window: PFL, the three kills, compressor and gate on, the utility switches, Play and Cue. The picker of
  a button or pad offers only switches and actions, the picker of a knob only continuous targets, and after an
  assignment it moves on to the next free control. Hot cues and loops from a learned button are not there yet.
- The Akai LPD8 shows its pads as assignable tiles in each of its four programs (64 controls in all), in the layout
  of the device. The Novation Launch Control 3 names its left-hand buttons under the tiles and says which of them
  send nothing on the plain MIDI port.
- The module row of the window folds tracks and groups into one chip each, and the free graph knobs that no loaded
  graph names stay out of the lists until asked for.

## 2026-11-18, ninth update

**Studio**
- Scenes for the sequencer decks: the SCENES strip in the header stores up to eight pictures of which patterns
  play across all sequencer decks (SAVE, then a number). A click on a number switches the whole picture on the next
  bar line, every pattern at the same sample; the last click before the bar wins, and with the transport stopped it
  switches at once.
- A project can hold up to 16 Cypher Modular instrument tracks (was 8), so a full module fits next to a full
  sequencer deck. Dragging a knob moves the sound live on the first 8; on the others a knob change is applied when
  you let go.
- The studio follows the time signature of the open project (2/4 to 12/4): the bar counter, the beat dots, ramps
  "over n bars", pattern starts and the length menu of the sequencer count in that meter. The metronome accent, the
  count-in and the loop boxes still count in four.
- The page opens the project you had open again after a restart.
- EFFECTS has a MASTER tab in signal order: insert effect, glue compressor, limiter with a gain reduction meter.
- Instrument pickers group the Cypher Modular instruments by synthesis type (Analog, Wavetable, FM, Strings & Bodies, Granular,
  Sampler, Drum Synthesis, Feedback) or by role as before; TYPE and ROLE switch the grouping, and the instrument name shows the
  other one behind it.
- A sound loads its instrument: applying a preset to a channel or track that plays another instrument asks once and then loads
  the instrument with the sound.
- One search field above the shelf tabs (the / key focuses it): it searches every shelf source at once and shows the
  hits grouped by kind; show all opens them in their tab, and FITS keeps only what matches the tempo and key of the
  open module.
- Several MIDI controllers at once, each on its own place (2 to 8) with its own learn table, so two devices that send
  the same control no longer collide. CONTROLLERS opens a window of its own: the devices on the left, one table of
  every assignment on the right with a text filter, and moving a control marks its row. Known devices are drawn in
  their own layout as tiles (the LPD8 with its four programs as banks), a module view lists the free targets of a
  module, and a target can be assigned directly. Feedback for the Novation Launch Control 3 (encoder lights and display
  following what is learned) is implemented but not yet confirmed on the device.

**Production**
- Automation rows for return and master strips at the bottom of the arrangement: "+ Lane" offers the parameters of
  the strip's insert effects, and on a return also Volume. The return fader in the mixer is marked AUTO and follows
  the curve while it plays.
- FIND SOUND makes steps you can hear: subtle, clear and strong say how far a variant must differ from the current
  sound, and a knob is turned further until that is reached. A knob that cannot get there is offered at its end
  stop and marked "max". No two variants of a round carry the same word. COMPARE alternates one bar of the current
  sound and one bar of the variant, at the same loudness.

**Engine**
- The worker threads that compute tracks in parallel switch themselves back on after a late block instead of
  staying off until the next start.
- The operating journal of a set is lean: it keeps what a set needs to resume and to be read afterwards and no longer
  repeats the controller lights and their receipts every 1.5 seconds. A day of studio time wrote about 2 GB before; the
  full journal is still available as a setting for measurements.
- A restart of the page server while the core restores its state after its own restart no longer loses the restore.
- About sixty fixes from a code review of the whole studio. Three of them change the sound: no spike when the drum bus
  drive leaves 0, LFO phases stay exact over long sets, and a mixer target that changes during an open blend waits for
  the blend instead of stepping.

**For the assistant**
- Cypher can open the fader of a sequencer deck it plays itself, as with its Strudel channels. A deck with a
  loaded track keeps the listening check.

## 2026-11-17, eighth update

**Studio**
- One visible folder for your work: a fresh install keeps projects, modules, kits, loops, presets and the rest under
  `~/cypherdj/` (`CYPHERDJ_HEIM` moves it). An existing install keeps working where it is; the command `djk-umzug` shows
  what a move would do and moves one kind at a time, leaves a link at the old place, can undo it and carries on by fixed
  rules after an interrupted run. It also moves projects you choose out of the project list into `pruefen/`, and renames
  module folders to `<title>-<slot>-<4 characters>`. INSTALL.md section 8 has the layout.
- One list of source folders, `~/cypherdj/quellen.toml`. The SOURCES button in the shelf header opens the dialog SOURCE
  FOLDERS: every folder with a dot for "reachable now", ADD and REMOVE. The shelf, the catalog and the kit sources read
  the same list.
- Projects collect their sources: opening a project copies the sources that lie on a removable disk into its `audio/`
  folder in the background, so it plays with the disk unplugged. COLLECT in PRODUCTION copies every outside source, and
  so does a finished export. It copies, never moves or deletes, checks every copy by its sha256, runs at the lowest
  priority and waits while music plays.
- A project keeps its three newest exports; older ones move to a bin folder inside the projects folder, nothing is deleted. The
  decoded audio cache is capped at 5 GiB and the waveform cache at 1 GiB; a decode that any project names is never
  removed.

## 2026-11-17, seventh update

**Studio**
- Media browser in the shelf: the SAMPLES tab has a LIBRARY mode that searches the whole one-shot catalog by text and
  by instrument class (FOLDERS keeps the folder browser). Protected samples are not shown, files you can reach come
  first, and a disk that is not mounted is named with the number of samples it holds. Every row shows its folder;
  a click previews it and TO TRACK puts it on a new track, also for catalog files outside your sample folders.
- Favourites and recently used: a star in the row marks a sample, and a sample you put on a track, drop or load into a
  deck counts as recently used. Both are fixed collections that sort the DJ library, the shelf and the PRODUCTION
  library (reachable first, then favourites, then recent) until you choose a column to sort by.
- Drag from the shelf: drop a sample on the track list for a new track, or on a row of a drum kit track to make it the
  sound of that row. The kit is copied first, so other tracks and saved projects that play the old kit stay unchanged.

## 2026-11-17, seventh update

**Studio**
- ANALYZE window, references: drag a track or a sample from the shelf onto the window and the selected track is compared
  with it. The reference curve is level-matched, so you see where the tonal balance differs, and the three largest
  differences are named ("+6.5 dB 64 Hz to 80 Hz"). SAVE REF keeps a measured range, or one of your own tracks, as a
  reference curve by role (kick, bass, lead, master and so on) for later comparisons.
- ANALYZE window, live: the source LIVE OUTPUT shows what goes out of the master right now: spectrum with a held
  maximum, a rolling picture of the last 30 seconds, stereo correlation per band, momentary loudness and true peak.
- The spectrum resolves low notes: below 400 Hz it uses a longer window, so a bass note or a kick fundamental reads its
  real level in its own semitone band.
- Note editors: a project key (KEY, SCALE, FIND, FIT), long notes by dragging, chords, inversion and arpeggio; drag a
  note to move it, right click deletes, Shift selects a range, Ctrl single steps.

## 2026-11-17, sixth update

**Studio**
- ANALYZE window: spectrum in semitone bands, time picture, stereo correlation per band, loudness with short-term and
  momentary maxima, masking between two tracks, objective hints; measured from a render of the loop, also while the loop
  plays.

**The agent's side**
- New tool `proj_analyse` (93 tools now): the same measurement for a track, group, return or the master, optionally
  against a second strip, so the agent can judge a sound without hearing it.

## 2026-11-16, fifth update

**Studio**
- New layout: the tracks on the left, the sequencer takes the rest, and a dock below with one card per instrument track
  and one per effect. A card shows a few knobs of its device; OPEN shows the whole device in a floating window. The
  separate mix view and the sound column are gone.
- Effects are loaded into the dock (up to four) and each track has a small send knob per effect, labelled with the
  effect it feeds. The shelf is a drawer behind SHELF.
- Step sequencer for drum tracks: every row has its own length (LEN), so rows of different length drift against each
  other, its own SWING, a direction (forward, or forward and back) and SHIFT buttons that move its hits by a step.
  Step values per step: VELOCITY, CHANCE, OFFSET and ROLL (several hits inside one step). Tools DRAW, ERASE and FILL;
  Shift draws a line, Ctrl selects a range, the arrow keys move a cursor.
- LENGTH sets the module length from 1 to 128 bars, STEPS the resolution (4, 8 or 16 per bar), VIEW how many bars a page
  shows. A loop range can be dragged above the steps.
- EXPORT WAV and EXPORT MIDI write the module as a sum and per track.
- Sample player: a SAMPLES tab on the shelf browses your own sample folders (listed in
  `~/.config/cypherdj/sampler/wurzeln.json`), with a search over folder and file names and a preview by click. TO TRACK
  puts one file on a new instrument track that plays it across the keys; the root note comes from pitch detection and
  the file name. Samples in a protected vendor format are not listed.
- Multisample instruments: a folder of note samples (note, velocity layer and take in the file names) becomes one
  instrument with INSTRUMENT TO TRACK: the right sample for the key and the velocity, round robin between takes. Loop
  points stored in WAV or AIFF files become sustain loops with a cross-fade, and a sibling folder of release samples
  plays when a key is let go, with its own level knob. Built instruments are kept on a new INSTRUMENTS tab.

**Cypher Modular**
- The `sampler` block has a zone mode: a table of zones (key range, velocity range, root, gain, pan, sustain loop,
  release sample) over one memory-mapped sample pack of up to 2 GiB, a `vel` input and two outputs for release samples.

## 2026-11-16, fourth update

**Studio**
- Modules on the shelf have SAVE AS (a copy under a new name, with its own history) and DELETE (asks first; the module
  moves to a bin folder next to the projects, so it can be put back by hand). Every change is still saved at once.
- KIT TO TRACK now writes the hits where the slices sat in the loop, so the new drum track plays at once instead of
  starting empty.
- In the slice grid VELOCITY, LENGTH and REVERSE act on the hits of a step on every row, as PITCH does, so a step can be
  reversed without first selecting its slice row.
- Cypher Modular: the Greif preset Pluck Stab is louder (it sat too low in a mix).

## 2026-11-16, third update

**Studio**
- Slice a loop: SLICE TO TRACK on a library loop or on the audio of a module (the loop or one of its stems) cuts it into
  slices and makes an instrument track that plays them in their original order, so it sounds like the loop first. The
  project tempo is fitted on the SPEED knob when it is within a factor of four of the loop's tempo. Cut by grid (4, 8,
  16, 32 or 64 equal slices) or at the hits found in the audio (the sensitivity sets how many).
- The notes grid has a new kind, SLICE: one row per slice, so you reorder, repeat, shorten and reverse hits as steps.
  REVERSE turns a step around, and a PITCH lane sets the pitch of one step only, exact to its own hit.
- A strip above the sound panel shows the waveform with the numbered slices and, per marker, how strong the hit is and
  how far it sits from the grid. Click a slice to hear it, shift-click to select. Drag a marker (it snaps to a hit or
  the grid, Alt turns that off), double-click a slice to add a marker, double-click a handle to remove it. CUT AGAIN cuts
  the same audio by another method or count and the patterns keep their slice numbers; WRITE ORIGINAL ORDER puts the
  slices back in the order of the loop.
- TO KIT turns the selected slices into a drum kit (names like bd, sd, hh are proposed from the sound and can be
  changed). KIT TO TRACK puts it on a drum track, and the kit plays from the drum grid and from a Strudel text on that
  track.
- TO TONE turns one slice, or a run of slices, into an instrument that plays at the pitch of the note you play. The root
  note is proposed by a pitch detection and can be changed with ROOT.
- The shelf has a third tab, CUTS: every cut you made, with TO TRACK and DELETE (a cut that a track still plays is not
  deleted, and the page says where it is used). Silent loops of the library are marked and cannot be sliced.
- A loop longer than the module makes the module longer in the same step, so the whole loop plays.
- Click a key of the piano, a drum row (kick, rim, snare …) or a slice row in the grid to hear it through the track.
- STEP VALUES has `+ lane`: any knob of a Cypher Modular instrument becomes a step lane next to VELOCITY and LENGTH. A
  step holds its own knob value, the other steps play the knob; shift-click removes a value, `×` the lane.

**Instruments and effects**
- Cypher Modular: the `sampler` block takes a slice table (up to 64 slices of any length) and a note mode in which the
  note picks the slice (notes 0 to 63 forward, 64 to 127 the same slice reversed). New inputs `tempo`, `halb` and
  `ausklang` set speed, pitch in semitones and the release of a hit. Files may be 60 seconds long (was 30).
- A knob in a graph can be marked `rastet`: it jumps to its value at each note instead of gliding, and a lane on it is
  read at the beat of each note. The slice device uses this for SPEED and PITCH.

**For the agent**
- A new tool `sampler` (92 tools now): list what can be cut, cut, read a cut as text, put it on a track, cut again, move,
  add and remove markers, make a kit or a tone from slices, delete a cut or a tone.
- A new core command plays one note on a project track while the transport stands; clicking a slice in the strip uses it.

**Limits to know**
- The track made from a loop starts at 0 dB; the pan law of the track makes it about 3 dB quieter than the loop.
- A kit made from hits reaches the live drum stream only after a restart; on its own track it plays at once.
- A knob lane changes its value in steps; there is no glide between two steps.

## 2026-11-16, second update

**Instruments and effects**
- `synth-greif2` (Greif 2): Greif's graph and knobs with tables built for a strong Position, the main tone knob of a
  wavetable synth: A "basic to buzz" (sine to an impulse train), B "formant growl" (a resonant peak sweeping over 24
  harmonics), C "hard sync" (slave ratio 1 to 9). Position moves the spectral centroid of A from 137 to 5546 Hz (Greif:
  177 to 486 Hz). Phase modulation starts at 0, because any phase modulation makes the wavetable block choose a duller
  table level for head room. Twelve factory presets with Greif's knob values, for an A/B.

**Device panels**
- A new display type `wavetable`: the table of an oscillator as stacked frames in pseudo-3D, the frame at Position
  highlighted and drawn through the Warp map, following the knobs live.
- Greif and Greif 2 show it on all three oscillators, plus a response curve for both filters, the shape of all three
  envelopes and the waveform of both LFOs.

## 2026-11-16

**Studio**
- The STUDIO view is now a loop workbench: build a module of up to eight instrument tracks that play together with
  one transport, one tempo and one length (1, 2, 4, 8 or 16 bars), independent of the DJ decks. Start from a template
  or an empty module; every change is saved as you make it, and the shelf at the bottom lists your modules.
- Track list with level, mute, solo, meters, add and delete. A CHANGE button next to the instrument swaps a track's
  instrument and keeps its notes. The instrument menu is grouped by category (bass, drums, keys, lead, pad, textur).
- Notes grid: one row per sound for drum instruments, one row per pitch for synths (two octaves visible, scroll over
  the whole range, an octave bar to jump), steps 1, 5, 9 and 13 marked, velocity and length per step, paging over
  long loops.
- SOUND area: the large front panel of the selected instrument and an insert chain of up to four effects per track,
  with the device faces of the PRODUCTION view.
- The previous Studio layout (three Strudel channels for playing live) stays under the new LIVE button.

**Instruments and effects**
- `synth-greif` (Greif), a hybrid wavetable synth: three wavetable oscillators with their own spectra, phase
  modulation between them, warp, an octave stack, a chaos modulator, a frequency shifter and a clean sub. 63 knobs,
  eight voices, twelve factory presets.
- Two new Cypher Modular blocks: `chaos` (a Lorenz or Roessler attractor as a never-repeating LFO) and `schieber`
  (frequency shifter). The `wavetable` block gains phase modulation, warp, an octave stack and custom spectra.
- Live knob control of Cypher Modular graphs now reaches knobs 1 to 64 (was 32).

**General**
- Long menus scroll inside the window; the mouse wheel over a menu scrolls it instead of closing it.

## 2026-11-15, second update

**Production**
- Edit tools for audio and MIDI clips: an EDIT toolbar above the arrangement (SPLIT, GLUE, DUPLICATE, COPY, CUT,
  PASTE, DELETE) and a context menu with split at the pointer. GLUE joins the selected clips of one track into one
  clip, PASTE also works on another track. Shortcuts: Ctrl+E, Ctrl+J, Ctrl+D, Ctrl+C, Ctrl+X, Ctrl+V, Del. A clip
  edge shows a resize cursor and a grip.
- Device faces: the compressor (insert stage and channel compressor) with its curve, live gain reduction, key and
  bypass; the EQ with its response curve and draggable band handles; the saturator with its transfer curve; the
  limiter with ceiling, static curve and gain reduction; the Hall of a return. Compressor and limiter show their input
  and output peaks.
- A knob of a Cypher Modular instrument changes the sound while it is dragged, with one undo step per drag.
- Projects take the meters 2/4 to 12/4. Ruler, position, bar fields, punch bars and the MIDI import follow it.
- The loop range is set by dragging in the ruler or with the BAR and TO fields next to LOOP.
- Automation lanes on groups (insert parameters and rack macros); a group header opens its own automation row.
- Instrument graphs with latency (for example `synth-neuro`) play on project tracks; their latency joins the delay
  compensation of the strip.
- MIDI import: strings, brass and winds go to pad and keys graphs, melodic RB-338 parts start soft.
- The plug-in panel is a fixed overlay with a close button.

**Instruments and effects**
- `bass-banddrive`, a bass for electro, neuro and reese: wavetable and bite voice, a band split, folded mids into a
  moving vowel filter and a clean mono sub, 24 knobs and six factory presets.
- Two new Cypher Modular blocks: `allpass` (first and second order phase rotator) and `kreuz` (Linkwitz-Riley
  crossover with 2 or 3 bands and a compensated sum).
- `drums-909` and `drums-808` have seven per-group level knobs in dB; 0 dB is the old sound byte for byte. The
  `drums-kick` recipe tunes down to 36 Hz and has a pitch decay knob.
- The recipe graphs join the installed graph set, each with one factory preset. Factory presets of effect graphs
  also apply to Cypher Modular insert stages. The factory preset folders carry English names.

**DJ**
- Stems that arrive in an open module no longer sound together with the loop for about 65 ms (a jump of about +6 dB).
- A kern restart brings back the FX3 assignments and the kind of a switched-off FX unit, also when it comes right
  after another restart.
- A CONTROLLERS tab lists every controller assignment, and any continuous target can be learned from it.
- EFFECTS shows one channel at a time, chosen by tabs with lights. LOAD is offered only for decks on a Track place.
- Traktor Kontrol S8: the PLAY and LOOP LEDs follow the deck; the SEQ screen shows the cells of the pattern.

**Getting started**
- A 32-bar demo project for new users with intro, build, break and drop.

## 2026-11-15

**DJ**
- SEQ, a pattern sequencer place. A pattern plays one instrument and holds the lanes you add: notes, one value per
  step, or a curve drawn or shaped onto any knob of the instrument. Each lane has its own grid, from 1/4 to 1/32, and
  may run shorter than the notes. The data is an ordinary MIDI clip with envelopes, so PRODUCTION shows the same
  pattern in its piano roll. The agent writes and reads a whole pattern as text (`seq`).
- Cypher Remix moved from a place to FX3, a third FX unit in its own window. Every channel strip has a key 3 that
  sends the channel through it; key 3 on the master sends all channels.
- The main mixer has four channel strips: deck A, deck B, L1 and L2. The Strudel channels have their strips inside the
  Strudel place, with a SOUND column that picks the instrument of bass and melody and shows its first four knobs.
- A track place folds to a mini view and gives its height to the other place of its column.
- The project transport starts on the next bar of the master clock, also when nothing else plays, so a SEQ deck and
  synced decks stay on the same beat.

**Controllers**
- Akai APC20 as main console for the four DJ channels and the master, Traktor Kontrol S8 with its two screens
  (scrolling waveform, hot cue marks, whole-track overview, Strudel, loop and SEQ views), hot cue pads, loop and browse
  encoders and touch strips (tempo bend while playing, scratch when stopped, SHIFT seeks in whole beats), Maschine MK2
  as a desk for Cypher Modular knobs with their names on its displays, LPD8 knobs on the remix.

## 2026-11-14

**DJ**
- Cypher Remix, a beat-synchronous remix station, as a fourth kind of DJ place. SCENE has one bipolar control: to the
  right five build-up effects, to the left five break-down effects, and a pump that ducks the effect on the beat.
  ISOLATE cuts or adds three bands (cut/add, trans/roll, isolator, gate). PAD rolls the input or plays four drum voices
  in the beat grid from a touch field. RELEASE is a lever that ends the sound with a brake, an echo or a back spin
  and brings the original back when let go. The place picks where the device sits: the master, deck 1 to 4, the loop
  slots L1 and L2, or the Strudel drums, bass or melody. It loads neutral and passes the signal bit for bit until a
  control moves.
- The DJ master has an insert place for an effect graph, in front of the master beat FX (`master/bk/1..64`).
- The loop slots and the three Strudel channels take an effect graph as an insert before their fader. A channel holds
  one graph: where an instrument graph plays, an effect is refused with `belegt`, and the other way round.
- The loop slots show the waveform of their loop with a beat grid, bar numbers and the playhead of the live
  transport.
- Beside a Remix place the two loop strips line up under the deck strips.

**Instruments**
- Cypher Modular has a `remix` block and the device `fx-remix` (52 block types). Its panel brings two new controls, a
  spring-back lever and a touch field in the beat grid, and switches that read the centre as off.

**Agent**
- The `graph` tool takes `master` and effects on `erz/1..3`, `pad/1`, `pad/2`; `regler` moves their knobs
  (`master/bk/<n>`, `<channel>/bk/<n>`).

## 2026-11-13, evening

**DJ**
- Up to four decks. The DJ view has four places; each shows a track deck, the Strudel channels or the loop slots.
  A place switches only while its channel is silent (fader closed, no headphone cue), and the layout is kept per
  browser.
- Loop slots L1 and L2 play on their own DJ channels (`pad/1`, `pad/2`) with EQ, filter, fader and crossfader side,
  instead of on the master. A loop cut from a deck, or loaded by the agent with `box` or `loop_nach_box`, becomes a
  live module with stems and MIDI in the first free slot whose channel is closed (`POST /modul/loop`).
- A module is never placed into a slot whose channel is open, by the page or by the agent (`kanal_offen`); the
  headphone cue does not count as open. The offline render treats the DJ channels as the master, so a live module
  renders the same as in production.
- The crossfader sits centred under the mixer again; disabled buttons look disabled; the channel faders use the free
  height of the strip.

**Instruments**
- Cypher Labor, a new and experimental Cypher Modular block (`labor`) with an instrument and an effect device: a
  two-channel feedback processor with a one-bit delay model, a level-dependent resonant filter and cross feedback.
  Cypher Modular now has 51 block types.

**Production**
- GROUPS, RETURNS and CLIP fold like the other panels, and the arrangement takes the freed height.

## 2026-11-13 (v0.2.0-beta)

**Production**
- The master limiter now catches true peaks between samples. A test tone at +6 dBFS against a -1 dB ceiling came
  out 3 dB over the ceiling before and stays under it now. The limiter stage has 12 samples more latency; the
  delay compensation takes care of it.
- Export with a tail: `ausklang_beats` (0 to 64) on `POST /proj/export` and the `proj_export` tool renders that many
  beats past the end, so a reverb tail is no longer cut off.
- Insert chains hold five stages instead of four.
- MIDI import: tracks on a Cypher Modular graph start at -6 dB, because these graphs play about 12 dB louder than the
  RB-338. Import to Surge XT checked end to end.
- Strudel patterns are compiled in a child process without network access (bubblewrap); without a usable
  bubblewrap the child runs as before and says so once.

**First start**
- The starter sounds rendered by `djk-starter` are dedicated to the public domain (CC0); see THIRD_PARTY.md.
- The example `umgebung.env` sets no paths any more: every line is commented out, so a copy used unedited keeps the
  defaults (before, the library step tried to build its catalog under `/path/to`).
- `djk-starter` repairs half-finished runs: leftovers of an aborted run are cleaned up, a missing loop WAV is
  rendered again, a damaged loop file is reported as `damaged` (return 4) instead of kept.
- `djk-bibliothek` never replaces a catalog with a partial scan when a subfolder cannot be read (return 6); track BPM is
  also read from a plain number at the end of a file name ("Song 128", "Song (128)").
- Sets prepared on another machine: "prepare all" takes the tracks from your own catalog.
- `djk-start --help` names the starter fallback and the kit options; kit choice works without python3.

**Under the hood**
- The working repository now uses the English folder names of this export, so paths in documents and tools are the
  same on both sides.
- A fresh build of this export in a clean Ubuntu 24.04 container followed INSTALL.md from top to bottom; the three
  findings of that run are fixed (the example environment file above, two tests).

## 2026-11-12

**Instruments**
- Three Cypher Modular devices for a low-end-first way of producing: Kick Synth (a sine kick tuned in Hz from
  20 to 130 Hz, with pitch envelope, click, drive and an exact polarity switch, three factory presets), Crunch (an
  insert effect: band limit, two saturation stages each followed by its own limiter at -1 dBFS and output level, dry
  path delay compensated) and Polarity (flips left, right or both channels exactly).
- New Cypher Modular devices: Mono Synth, Poly Synth and Neuro Bass (three synthesizers), Drums 909 and Drums 808
  (two drum machines, the MIDI note picks the drum) and Filterbox, an effect with six filter models and three
  modulation sources. Saw Ladder, the built-in patch, now has ten knobs and three presets.
- The three synthesizers got a build-out. Mono Synth and Poly Synth: a modulation envelope, a second LFO with tempo
  sync and a choice of target, a velocity depth knob and tuning. Poly Synth also a second oscillator and glide. Mono
  Synth also an effects section (chorus, delay, reverb), Neuro Bass a second oscillator, a second LFO, key follow,
  velocity, delay and reverb. Every new amount starts at off and old values are kept, so the existing factory
  presets render byte for byte as before (checked against the old graphs with a null test).
- Per-voice analog drift: a new Drift knob on Mono Synth and Poly Synth. At zero the sound is exactly the old one.
  The wavetable instruments got a wave envelope.
- Cypher Modular has 12 new block types, 50 in all: sample and hold, a multi-stage envelope, an envelope follower, a
  tuned comb filter, a vowel filter, three more filter models, a selector, a drum kit block, a wavefolder and the
  drift block.
- Knob rows per channel, track and stage widened from 8 to 32 and then to 64. A graph can give each knob a start
  value and a centre value, so a knob can begin at "off".
- 55 new factory presets: 40 for the drum machines and the three synthesizers, six more for the synthesizers from
  today's build-out, six for the wavetable instruments and three for Saw Ladder. The preset browser now lists
  103 factory presets.

**Production**
- Up to 16 group tracks, and groups can sit inside groups: a DRUMS group can hold KICK, PERC and HATS groups, each
  with its own inserts, fader and sends. Mute acts on everything below a group, solo keeps the groups above it
  sounding. A project without nested groups sounds and saves exactly as before.
- Cypher Modular graphs come back after a restart of the kern alone.
- Cypher Modular skips the branches of a switch that are not selected. That saves compute; the sound stays bit for
  bit the same.

**Live modules**
- A running loop on a deck can become a live module in slot A or B: it sounds at once, the stems are separated in
  the background. Per stem you can blend between the original and a new instrument path (drums on Drums 909, bass
  on Neuro Bass), adapt the module to the key of the deck on the master, and fade it out over up to 16 bars.
- Modules can be saved, searched and placed again in a later set or a production project, with one undo step.

**First start**
- New users no longer need their own music to begin: `djk-starter` renders kits, loops and a demo project from the
  project's own graphs on your machine, with three starter patterns in the Strudel browser.
- `djk-bibliothek` builds the catalog from your own folders (add, remove, show, build). A deck can prepare a track
  from that catalog when there is no other media library. A catalog built elsewhere is only read, never replaced.

**Panels**
- Every instrument channel has a front panel (a plate) with real units on the knobs, envelope, LFO shape and filter
  curve displays and MIDI learn; Cypher Modular plates also have a preset picker and a save button in the header. A device without a hand-made panel gets an
  automatic one.
- A device page shows the plate enlarged over the page, with a live spectrum of the channel.
- Plates in PRODUCTION: on instrument tracks, on Cypher Modular insert stages and, automatically, on host plugins.
  Live panels for hosted instruments.
- MIDI learn on plate controls, and for the parameters of hosted instruments on the bass and melody channels.
- A Surge XT quick panel with 50 parameters and envelope drawings, and a button that opens the real Surge window.
- With several MIDI controllers connected, you choose the port; software ports are skipped.

**Tablet**
- A tablet in the home network can show the device page as a touch view with large knobs and faders. It is off
  until you switch it on in a config file, and every device is paired with a link that works for two minutes.
  Paired devices expire 30 days after last use. A tablet cannot start or stop playback, change projects or evaluate code.

**Agent**
- The agent has 90 tools: ten for live modules and `oszilloskop`, which shows the last seconds of a channel as an
  envelope with peak, RMS, onsets, pump depth and click suspects. The new knobs, the 64 knob rows and the new presets
  are reached through the existing tools.

## 2026-11-11

**Production**
- Automation lanes on the parameters of insert stages, on the four rack macros and on the eight knobs of a Cypher
  Modular track.
- A utility insert with stereo width from 0 to 4 and bass mono; larger pools per project (8 EQs, 4 saturators,
  2 limiters, 8 utilities).
- A Cypher Modular effect graph as an insert stage, with a tempo-synced delay return as the first shipped graph.
- MIDI import: Standard MIDI files (format 0 and 1) into tracks and MIDI clips, with a preview and a single undo step.
- A Strudel pattern can be turned into an ordinary MIDI clip with notes and clip envelopes.

**Agent**
- The agent has 79 tools, new ones for the MIDI import and the pattern clip.

## 2026-11-10

**Plugins**
- Third-party VST3 and LV2 plugins as insert stages on tracks, groups, returns and the master, and as instruments on
  tracks. Each plugin runs in its own process: if it crashes or hangs, its strip plays dry and in time, and the rest
  keeps playing.
- A scan that survives crashing and hanging plugins, a plugin browser with search, the plugin's own window, plugin
  state stored in the project, and latency compensation for the plugin.
- Projects with plugin stages are exported in real time; the agent can list, insert, bypass and set parameters.

## 2026-11-09

**Recording**
- Audio and MIDI takes in the arrangement: count-in, punch in and out, overdub, take lanes, input monitoring and
  latency-exact placement.

**Instruments**
- Instrument racks: several instruments on one track with key and velocity zones and a chain selector, four macro
  knobs that drive parameters across the members, and stored variations of the macro settings.
- A second Surge XT slot, so two Surge tracks can play side by side.
- A Surge track stores its patch in the project. The patch is chosen from the Surge library and loaded again when
  the project opens.
- A sound word such as `dark` on a Surge patch whose filter is off is refused with a reason instead of doing nothing.

**Routing**
- Group tracks that can be folded in the arrangement, Ctrl+G groups the selected tracks.
- A routing matrix in the page and for the agent: outputs, sends and sidechain keys in one grid.
- Sidechain keys before or after the fader of the source; group, return and master stages can also listen to
  groups and returns.
- Resample any track, group, return or the master into a new audio track.
- Loudness per group and per return.

**Engine**
- The freeze, export and bounce paths wait for the engine's stop report, so two of them in a row no longer refuse.

## 2026-11-07

**Mixing and effects in production**
- Insert chains on tracks, groups, returns and the production master: compressor, EQ, saturator and a master
  limiter, with rack macros and pre or post sends to the returns.
- Mix tools: gate, utility, multiband, channel limiter and a spectrum view.
- Sidechain for the compressor: it can listen to a track, a group, a return or a DJ input (a deck or the pattern
  generator). "Duck by Kick" sets up a ducking compressor keyed by the kick track in one step.
- Latency compensation in the arrangement mixer: tracks with and without plugins stay sample-aligned.
- The reverb runs on its own worker threads.

**Instruments**
- Kit and rack tracks, Surge XT parameters stored in the project.
- Description to sound: a word such as `bright`, `dark`, `tight` or `soft` moves the instrument's parameters by a
  bounded step, one undo step each. Presets can be searched and applied by the agent.

**Stems**
- Stem separation runs on the GPU with BS-RoFormer: drums, bass, other and vocals, plus guitar and piano when they
  are not empty.

**Recording a set**
- Set recording, a voice channel for spoken commentary that ducks the music while you talk, and a text overlay
  for videos.

**Repository**
- The test suites were run on a fresh Ubuntu 24.04 machine. `INSTALL.md` lists what they need. Tests that still depend
  on the local media library or local measurement folders are left out of the public repository for now.

## 2026-11-01
- Cypher Modular: detune on the Fairlight sampler, spring reverb, graphs on more generator channels and the pads.
- Automation lanes in the project.

## 2026-10-31
- Warp markers by hand, warp modes COMPLEX, TONES and BEATS.
- Stems with Demucs, on the GPU when there is enough free video memory, otherwise on the CPU.
- Cypher Modular, with its graph knobs in the control table, the agent tools and the page.
- Documentation in English: architecture, interfaces, ADRs and the agent tool guide. New README, docs pages and
  screenshots.

## 2026-10-25
- Production with 32 tracks, group tracks and a production master with routing.
- Clip warp in RE-PITCH: automatic from the library's bar count, follows tempo changes and ramps sample-accurately.

## 2026-10-20
- First cut of the production view: arrangement, audio and instrument tracks (RB-338, Surge XT), piano roll,
  track mixer, projects with undo, WAV export by the core with a sample-identical null test.
- Track variants (A/B/C in one click), per-track loudness measured offline.
- Stop Cypher hands the arrangement over instead of stopping it.
- Audible scrub on the decks, beat map anchoring.

## 2026-10-15
- Cypher Saett saturator.
- Grid accuracy in the README stated as measured.

## 2026-10-12
- Effects section, own instruments and effects, media library browser.

## 2026-10-09
- Real-time keylock on the decks, Play by hand at any tempo, beat grid snapped to the kick.
- The instrument round trip is latency-compensated.

## 2026-10-05
- First public beta: decks with keylock and sync, live master tempo, screenshots, and the `djk-live` skill that
  shows how an agent plays together with a human.
