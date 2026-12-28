# Reference index

This page is a list. It has one row for every core feature of the studio. Each row says what the feature is,
where you find it in the program, and which document describes it. If there is no document yet, the row says "not
documented yet". Features that are marked as labs are not part of that core. They are not in the tables of the
groups below; the last section, [Labs](#labs-not-part-of-the-core), names the ones that have a control in the page
or an agent tool, and the [Labs](features.md#labs) section of the feature list is the full list.

How to read the "Where" column:

- A name in capitals in code format (`PLAY`, `LIBRARY`) is the label on the button, tab or field in the page.
- A name in the top bar means the row of buttons at the top of the page: `DJ`, `STUDIO`, `PRODUCTION`, `GRAPH`. (`TRACKER` is also there.)
- `BROWSER` in the top bar opens a drawer with the sections `THIS PROJECT`, `PROJECTS`, `LIBRARY`,
  `INSTRUMENTS AND EFFECTS`, `PRESETS`, `KITS` and `BOXES`. (`COLLECTIONS` is also there; it is labs.)
- The bottom panel of the DJ view has the tabs `LIBRARY`, `EFFECTS`, `INSTRUMENTS`, `PRESETS` and `CONTROLLERS ↗`.
- A command in code format is typed in a terminal. A name such as `proj_neu` is a tool of the agent (see the last group).

If you are new, read [First steps](first-steps.md) first. The longer chapters are the journeys:
[Journey 0](journeys/j0-own-sounds.md), [Journey 1](journeys/j1-dj.md), [Journey 2](journeys/j2-live-set.md),
[Journey 3](journeys/j3-production.md), [Journey 4](journeys/j4-sound-design.md) and
[Journey 5](journeys/j5-agent.md). The feature list is [features](features.md).

## DJ decks and library

![DJ view with places around one mixer](screens/dj-view.png)

| Item | Where in the app | Document |
|---|---|---|
| Four track decks: load, start on the bar in sync with the master, stop | `DJ` view; set a place to `TRACK` (place N is deck N); `PLAY`, `SYNC`, `CUE` on the deck; `LOAD A` to `LOAD D` in the library | [Journey 1](journeys/j1-dj.md), sections "2. Load, record, play" and "3. Bring in the second deck"; [features](features.md), "What it does", Play |
| Key lock on decks | `KEY` button next to the `BPM` field in the top bar (for all decks and the loop player) | [Journey 1](journeys/j1-dj.md), section "2. Load, record, play"; [features](features.md), "What it does", Play |
| Decks follow the master tempo, master tempo ramps | `BPM` field in the top bar (type a value and press Enter; the `−` and `+` buttons step by 1 BPM); `SYNC` on a deck | [Journey 1](journeys/j1-dj.md), section "3. Bring in the second deck"; [features](features.md), "What it does", Play (live master tempo) |
| Other Link programs follow the studio's tempo and bar one (the studio leads, a tempo change made elsewhere is overwritten) | `LINK` button in the top bar, with the number of other participants; dimmed while the Link program is not running | [features](features.md), "What it does", Play (Ableton Link) |
| A MIDI device follows the studio's tempo and starts on a bar one (24 ticks per beat on the port `cypherdj-kern:clock`) | `CLOCK` button in the top bar; connect the port to the device with the audio server's patchbay, for example `pw-link` | [features](features.md), "What it does", Play (MIDI clock) |
| Beat grid (detected, shown, editable) | Beat grid row of a deck: `◀` and `▶` move the grid, `SET` makes the beat under the playhead bar 1, `FIX` keeps the grid for this track; `PREPARE` in the Status column of the library finds the grid | [Journey 1](journeys/j1-dj.md), section "1. Find the tracks"; [features](features.md), "More in the box", Grid by hand |
| Hotcues 1 to 8 (shot and loop cues), deck loops 1 to 64 beats, jumps | Pads `Cue 1–8` under the waveform; `SHOT` and `LOOP` below the pads choose what the next empty pad stores; the trash button, then a pad, deletes a cue; `LOOP` with the length buttons `1 2 4 8 16 32 64` | [Journey 1](journeys/j1-dj.md), section "6. Cues, loops, jumps and scrub"; [first steps](first-steps.md), section "3. DJ: two tracks, play, sync, mix, a loop, stems" |
| Scrub and waveform with phase kept | Drag the waveform of a deck | [Journey 1](journeys/j1-dj.md), section "6. Cues, loops, jumps and scrub" |
| Pre-listen on headphones | `PFL` on a channel strip; `PHONES` button in the top bar with the knobs `MIX` and `LEVEL`; the headphone outputs: outputs 3 and 4 of a four channel controller by themselves, else `SETTINGS`, Audio, Headphones | [Journey 1](journeys/j1-dj.md), section "7. Listen on the headphones"; [features](features.md), "Measure before it is loud" |
| Spectrum analyser and level meters | Bottom panel tab `EFFECTS`: the card menu entry `Spectrum` (right click a channel card), or `OPEN ↗` on the `MASTER` card, opens the `SPECTRUM` window (a selector picks one channel or the master); meters on the channel strips | [features](features.md), "What it does", Play (spectrum analyser of 29 bands) |
| Eight places A to H, each showing one kind of module | Header of each place: `EMPTY`, `TRACK` (A to D), `STRUDEL` (one place), `SEQ`, `MACHINE` (the type `STEMS` is labs); the key `A - D` / `E - H` shows the other half, a chip names what a hidden place holds | [Journey 2](journeys/j2-live-set.md), section "2. Fill the containers"; [features](features.md), "What it does", Play |
| Places A to H as the console unit | The channel strips of the four places shown, around the master column; a fader belongs to its place; the loop player has a strip of its own | [Journey 2](journeys/j2-live-set.md), sections "1. Open the live set" and "4. Play"; [features](features.md), "What it does", Play |
| Library browser: search, browse tracks, loops, one-shots, patterns | Bottom panel tab `LIBRARY` with the tabs `TRACKS`, `LOOPS` and `BROWSE` (the tabs `SETS` and `MODULES` are labs); the search field `Search title or key`; in the `BROWSER` drawer the tabs `TRACKS`, `LOOPS`, `ONE-SHOTS`, `MIDI` and `PATTERNS` | [Journey 0](journeys/j0-own-sounds.md), sections "2. Wait for the catalogue" and "4. Find the kick"; [Journey 1](journeys/j1-dj.md), section "1. Find the tracks"; screenshot `screens/library-browser.png` |
| Workshop: analyse and render a track so it can be loaded | Once: `cypher-dj workshop` (about 450 MB, 1.3 GB of disk). Then `PREPARE` in the Status column of a track (turns to `READY`; MP3, FLAC, WAV, AIFF, M4A, OGG; a 5 minute track about 90 s and 150 MB); `PREPARE` per track is the core route (`PREPARE ALL` in the `SETS` tab is labs) | [Journey 1](journeys/j1-dj.md), section "1. Find the tracks"; [features](features.md), "What it does", Prepare; [INSTALL](../INSTALL.md), section "7. The workshop (optional, for preparing your own tracks)" |
| Media library over several disks | `BROWSER` drawer, section `LIBRARY`: `ADD FOLDER` opens the dialog `Choose a folder` with Home and every mounted disk | [Journey 0](journeys/j0-own-sounds.md), section "1. Point the app at your folder"; [INSTALL](../INSTALL.md), section "10. Your own folders (optional)" |
| Master clock with bar and beat counter | Top bar: `BAR`, four beat dots, `PHRASE` | [features](features.md), "What it does", Play (one clock) |
| Import into the library: drop files, pick a folder, import by path | `BROWSER` drawer, section `LIBRARY`: `ADD FOLDER`, `IMPORT`, `RESCAN`; drop audio files on the panel (a dropped folder is refused) | [Journey 0](journeys/j0-own-sounds.md), sections "1. Point the app at your folder" and "3. Add one more file". Import by path: not documented yet |
| REC MIX: record the DJ mix and the live set to a WAV file | `REC MIX` in the top bar (it shows a red dot and a clock while it runs; the file name is shown after the stop; the key `TO PROJECT` then turns the set into a new project) | [Journey 1](journeys/j1-dj.md), section "2. Load, record, play"; [Journey 2](journeys/j2-live-set.md), sections "4. Play" and "5. Stop and keep the recording" |
| SNAP: save the live set as a snapshot and load it back; keep tempo, container faders and graphs as a session setup | `SNAP` in the top bar: tab `SNAPSHOTS` (inside the open live project) and tab `SETUPS` (outside any project); `SAVE`, `PREVIEW`, `LOAD`, `REPLACE`, `DELETE`. While something plays, `LOAD` first lists what will change and asks | [Journey 2](journeys/j2-live-set.md), section "4. Play", paragraph on SNAP |
| Stems of the loaded track | On a track deck: `DRUMS`, `BASS`, `VOCALS`, `OTHER` (click mutes), `SOLO` and a level each; a track without stems is separated when it is loaded and the keys come on by themselves, `MAKE STEMS` asks by hand (needs the workshop); agent tool `deck_stems` | [features](features.md), "What it does", Play (stems on a track deck) |

## Mixer and FX

| Item | Where in the app | Document |
|---|---|---|
| Channel strip: fader, trim, 3-band EQ with kills, filter | Each channel strip in the `DJ` view: `GAIN`, `HIGH`, `MID` and `LOW` with a `K` kill button each, `FILTER`, the channel fader, and the switch `A`, `THRU`, `B` for the crossfader | [Journey 1](journeys/j1-dj.md), section "4. Swap the basses"; [features](features.md), "What it does", Play |
| Colour FX per channel | The `FILTER` knob of each channel strip is its colour knob; the buttons under `COLOR` in the middle column pick what it does: `FILTER`, `SPACE`, `DUB ECHO`, `SWEEP`, `NOISE`, `CRUSH`, with the knob `PARAMETER` | [features](features.md), "What it does", Play (sound color FX) |
| Beat FX units 1 and 2 with twelve types | Top bar: `FX1` and `FX2` with the type button (`ECHO` and the others, click for the next), the beat length buttons `◀` and `▶`, and `ON`; the keys `1` and `2` on a channel strip assign the channel | [Journey 1](journeys/j1-dj.md), section "5. Take deck A out, play with FX"; [features](features.md), "What it does", Play |
| Channel compressor | Bottom panel tab `EFFECTS`: the `COMP` stage of each channel | [Journey 1](journeys/j1-dj.md), section "8. Compressor and reverb"; [features](features.md), "What it does", Play |
| Channel and master limiter | Bottom panel tab `EFFECTS`: `LIMITER` in the `MASTER` strip | [features](features.md), "More in the box", Effects section |
| Reverb pool (Hall) shared by the strips | Beat FX type `REVERB`; the `HALL` send in the channel strip of a loop track | [Journey 1](journeys/j1-dj.md), section "8. Compressor and reverb"; [features](features.md), "Own instruments and effects", Cypher Hall |
| Output routing and headphone mixing | `SETTINGS`, Audio, Audio output and Headphones; `PHONES` button in the top bar with `MIX` and `LEVEL`; `PFL` on the strips; `OUT` indicator for the digital output | [Journey 1](journeys/j1-dj.md), section "7. Listen on the headphones"; [features](features.md), "More in the box", Mixer details |
| FX wiring (which channel feeds which FX) | Keys `1` and `2` on each channel strip; `ROUTING` in the Beat FX group switches between `POST FADER` and `INSERT` | [features](features.md), "More in the box", Mixer details. A step-by-step text for the keys: not documented yet |
| Mixer faders and EQ also reachable through the agent's ramps | Agent tool `regler`; no button | [Journey 5](journeys/j5-agent.md), sections "2. What the agent can do" and "6. Ramps and automation tracks" |

## Loop player

![The loop player with its tracks and cells](screens/loop-player.png)

| Item | Where in the app | Document |
|---|---|---|
| Loop player: 8 tracks of 8 cells, launch on the bar, switch, stop | `DJ` view; the panel `LOOP PLAYER`, which has a place of its own; the launch grid buttons `1/4`, `1/2`, `1`, `BAR`, `4` | [Journey 2](journeys/j2-live-set.md), sections "2. Fill the containers" and "4. Play"; [features](features.md), "What it does", Play |
| Loop player pop-up with strips, scenes and the clip editor tabs | The `⤢` button in the head of the loop player; `×` or Esc closes it; bottom area with the tabs `CLIP` and `DEVICES`; `STRIP` opens the channel strip of a track | [Journey 2](journeys/j2-live-set.md), section "7. The loop player pop-up: strips, slices, warp, devices" |
| Scenes: launch a row across all tracks | The row numbers 1 to 8 in the `SCENE` column of the loop player | [Journey 2](journeys/j2-live-set.md), sections "2. Fill the containers" and "4. Play" |
| Loop sets: save, load and clear the whole player | The `SET` button in the head of the loop player | Not in a journey yet |
| Slices and warp inside a loop cell | Pop-up, clip editor tabs `SLICES` (with `SLICE BY`) and `WARP` (with `KEYLOCK`) | [Journey 2](journeys/j2-live-set.md), section "7. The loop player pop-up: strips, slices, warp, devices" |
| Loop library and recording a loop from the generators | Library tab `LOOPS` (drag a loop onto an empty cell); `REC` in the Strudel place records into a new loop | [Journey 2](journeys/j2-live-set.md), section "2. Fill the containers"; [features](features.md), "What it does", Play (loop player) |
| Loops follow the master clock and keep their pitch | `KEY` in the top bar; `KEYLOCK` in the pop-up warp tab | [Journey 2](journeys/j2-live-set.md), section "7. The loop player pop-up: strips, slices, warp, devices" |

## Live modules (Strudel, SEQ deck, tracker)

![A SEQ deck](screens/seq-deck.png)

| Item | Where in the app | Document |
|---|---|---|
| Strudel place: three streams (drums, bass, melody) plus extra streams | Place set to `STRUDEL`; the tabs `DRUMS`, `BASS` and `MELODY`; `PLAY ⏎` runs the pattern text | [Journey 2](journeys/j2-live-set.md), section "2. Fill the containers"; [features](features.md), "What it does", Play; extra streams: "More in the box", Extra pattern streams |
| Strudel pattern as a MIDI clip in the arrangement | `PRODUCTION` view, area `CLIP` below the arrangement: fields `PATTERN` and `BARS`, button `GENERATE` | [First steps](first-steps.md), section "4. Production: a new project, drums, a bass line, a loop range, export"; [features](features.md), "What it does", Produce (pattern to clip) |
| Live container: a persistent project that holds live modules in places A to H and the loop player | `OPEN LIVE SET` in the `DJ` view | [Journey 2](journeys/j2-live-set.md), section "1. Open the live set" |
| SEQ deck on a deck place: patterns, lanes, scenes | Place set to `SEQ`; `+ pattern`; the row `SCENES` with `SAVE` and the numbers; `M` mutes a pattern; `▶ PLAY` | [Journey 2](journeys/j2-live-set.md), section "2. Fill the containers"; [features](features.md), "What it does", Play (SEQ) |
| Tracker view: the open project as rows over instrument tracks, with keyboard entry, sections, text view, FX columns and the instruments shelf | `TRACKER` in the top bar; agent tool `tracker` | [Production](production.md), section "Tracker" |
| Time signature 4/4 | Top bar: the `BAR` counter and the four beat dots count bars of four beats. Other meters (n/4) are labs, see the last section | [features](features.md), "What it does", Produce (tempo, loop range and metronome) |
| Sampler: slicer, sample player, kit, instrument, loop points | `STUDIO` view, shelf tab `SAMPLES` (`TO TRACK`), the shelf tab `CUTS`, the shelf tab `INSTRUMENTS`; the buttons `TO KIT`, `KIT TO TRACK`, `TO TONE`, `CUT AGAIN`; `MAP` on a row of the shelf tab `INSTRUMENTS` opens the `MAP` window of that instrument; `AS INSTRUMENT` on an `.sfz` row of the shelf tab `SAMPLES` builds an instrument from the file | [features](features.md), "More in the box", Sampler (STUDIO), Sample player (STUDIO) and Multisample instruments (STUDIO); [Journey 0](journeys/j0-own-sounds.md), section "5. Put it on a pad" |
| Groove machine on a DJ place (RB-338, TAKT-16, LOWLINE, RAWLINE, free box) and saved grooveboxes | Place set to `MACHINE`; `BROWSER` drawer, section `BOXES` (newest first, its `LOAD` keys copy a box onto a place); agent tool `maschine` | [features](features.md), "Own instruments and effects", Groove machines (the MACHINE place) |
| STUDIO view (loop workbench): raster, shelf, dock, sequencer, mix and export | `STUDIO` view in the top bar; `SHELF`; `EXPORT WAV` and `EXPORT MIDI` | [features](features.md), "More in the box", Loop workbench (STUDIO) and Step sequencer (STUDIO); [Journey 0](journeys/j0-own-sounds.md), section "6. Listen"; screenshot `screens/studio-view.png` |

## Production

![PRODUCTION view with an arrangement](screens/production-view.png)

| Item | Where in the app | Document |
|---|---|---|
| Arrangement: tracks, clips, nested groups, loop range, metronome | `PRODUCTION` view; `NEW` in the transport bar; the buttons `+ AUDIO`, `+ RB-338`, `+ SURGE`, `+ RACK`, `+ KIT` and `+ MACHINE` in the corner of the track list; the card `+ GROUP` in the device dock; double click in a lane makes a clip; `LOOP` with the fields after `BAR` and `TO` | [First steps](first-steps.md), section "4. Production: a new project, drums, a bass line, a loop range, export"; [production](production.md), "Tracks, groups, returns, master" and "Arrangement, piano roll, export" |
| Piano roll and MIDI editing tools | Area `CLIP` below the arrangement; double click adds a note, right click deletes one; the controls `SNAP`, `QUANTIZE`, `HUMANIZE`, `SCALE` | [Journey 4](journeys/j4-sound-design.md), section "10. Notes in the piano roll"; [features](features.md), "What it does", Produce (piano roll tools) |
| Transport: start, stop, quantised start, tempo handover | `▶ PLAY` and `■ STOP` in the transport bar; the position counter | [First steps](first-steps.md), section "2. The demo in five minutes"; [Journey 3](journeys/j3-production.md), section "6. Mix: one volume, one send". Quantised start and tempo handover: not documented yet |
| Undo, redo and history with the source | `↶ UNDO` and `↷ REDO` in the toolbar (titles `Undo (Ctrl+Z)` and `Redo (Ctrl+Shift+Z)`) | [Journey 3](journeys/j3-production.md), section "14. Undo and redo"; [production](production.md), "Tracks, groups, returns, master" |
| Project file and atomic write; data of 1.x is converted once | No control; a project is a folder with a JSON file. `tools/convert-1x/convert` converts what 1.x saved | [INSTALL](../INSTALL.md), sections "Upgrading from 1.x" and "8. Your paths"; [features](features.md), "What it does", Produce (projects are folders with a JSON file) |
| Recording audio and MIDI onto armed tracks | `●` arm button and the input selector in a track head; `● REC` key in the transport bar | [Journey 3](journeys/j3-production.md), section "4. Get audio onto an audio track"; [features](features.md), "What it does", Produce (recording) |
| Warp: repitch and other modes, markers, quantise, transients | Sample editor below the arrangement when an audio clip is selected; modes `RE-PITCH`, `COMPLEX`, `TONES`, `BEATS`; `Quantize Audio` | [production](production.md), section "Warp"; [Journey 3](journeys/j3-production.md), section "5. Give the clip another tempo"; screenshot `screens/production-warp-stems.png` |
| Automation lanes | `A` button on a track head opens the lane row; `Show automation lanes of this track`; `Add a lane for another target to this track` | [production](production.md), section "Automation"; [Journey 3](journeys/j3-production.md), section "9. Draw a volume lane" |
| Routing: groups, sends, returns, production master | `ROUTING MATRIX`; `+ LOAD EFFECT` in the EFFECTS row makes a return (the first one is `R1`; its column in the matrix reads `R1 Echo` when you picked Echo); `Ctrl+G` groups selected tracks | [production](production.md), "Tracks, groups, returns, master"; [Journey 3](journeys/j3-production.md), section "6. Mix: one volume, one send"; screenshot `screens/production-routing.png` |
| Rack with devices on a track, macros, member targets | `+ RACK` in the `PRODUCTION` view adds a rack track, and `MAKE RACK` in the right click menu of an instrument track with a device turns it into one; the `Variations` list of the rack (`Save` with a name, `Load` per entry) keeps the macro values | [Journey 3](journeys/j3-production.md), section "16. A rack with two devices and a macro"; [production](production.md), "Inserts, sidechain, macros" |
| Insert effects on tracks and groups with face windows | Insert chain of a track, group, return and master (up to five stages); `Mod` in the stage popover | [production](production.md), section "Inserts, sidechain, macros"; [Journey 3](journeys/j3-production.md), section "10. Effects on a track" |
| Plugin delay compensation | No control; the engine delays the other tracks | [Journey 3](journeys/j3-production.md), section "11. Plugin delay compensation"; [production](production.md), "Inserts, sidechain, macros" |
| Surge XT instrument tracks with patch choice and freeze | `INSTRUMENTS` list of the browser: double click `Surge`; `Freeze` | [Journey 3](journeys/j3-production.md), section "3. Choose a sound"; [production](production.md), "Tracks, groups, returns, master"; [INSTALL](../INSTALL.md), section "6. Instruments (optional)" |
| Foreign plugins (VST3, LV2) as host stages in their own processes | Plugin browser: add a plugin to a track and wait until the stage reads `Ready`; agent tool `plugins` | [Journey 3](journeys/j3-production.md), section "17. A foreign plugin with a lane"; [production](production.md), "Tracks, groups, returns, master" |
| Merge selected tracks into one new track | Right click a clip: `Merge Tracks (N tracks, beats a to b)` (select clips on two or more tracks) | [Journey 3](journeys/j3-production.md), section "18. Merge"; [production](production.md), "Takes, comping, bounce, merge" |
| Bounce in place and bounce to a new track | Right click a clip: `Bounce to New Track` | [Journey 3](journeys/j3-production.md), section "4. Get audio onto an audio track"; [production](production.md), "Takes, comping, bounce, merge" |
| Takes and comping: every recording pass is a take lane, comp a range of a take into the track, audition a take | Take lanes under an armed audio track; drag a range on a take lane; the speaker button in the head of a take; agent tool `take_vorhoeren` | [Journey 3](journeys/j3-production.md), section "15. Two takes and a comp"; [production](production.md), "Takes, comping, bounce, merge" |
| Resample a strip to a new track | `Resample` | [Journey 3](journeys/j3-production.md), section "19. Resample"; [production](production.md), "Takes, comping, bounce, merge" |
| Export a project as WAV | `EXPORT` in the transport bar; in the dialog the format `Master only` and the row `Export to` | [First steps](first-steps.md), section "4. Production: a new project, drums, a bass line, a loop range, export"; [Journey 3](journeys/j3-production.md), section "8. Export" |
| Export MIDI | `STUDIO` view: `EXPORT MIDI` | [Journey 3](journeys/j3-production.md), section "12. Export the notes as MIDI" |
| Collect a project | `COLLECT ALL` in the section `THIS PROJECT` of the browser | [Journey 3](journeys/j3-production.md), section "13. Collect, move and bring back a project"; [features](features.md), "More in the box", Storage layout and collecting |
| Import of Standard MIDI files | `IMPORT MIDI`, then `IMPORT` in the preview | [Journey 3](journeys/j3-production.md), section "2. Bring in a MIDI part"; [production](production.md), "Arrangement, piano roll, export" |
| Kit tracks | `+ KIT` in the `PRODUCTION` view lists the kits of your kit folder | [First steps](first-steps.md), section "4. Production: a new project, drums, a bass line, a loop range, export"; [Journey 0](journeys/j0-own-sounds.md), section "5. Put it on a pad" |
| Analysis of a strip, comparison to a reference | Agent tools `proj_analyse` and `analyse_referenz`; the `ANALYZE` window in the `STUDIO` and `PRODUCTION` views with `COMPARE WITH` and `SAVE REF` | [Track analysis](analysis.md); [Journey 3](journeys/j3-production.md), section "20. Analysis and reference comparison" |
| ANALYZE window | `STUDIO` view and `PRODUCTION` view (in front of the master meter): the button `ANALYZE` | [features](features.md), "More in the box", ANALYZE window (STUDIO and PRODUCTION); [Track analysis](analysis.md), section "What it measures" |
| Automatic and named project versions with restore | `PROJECTS` section of the browser: `VERSIONS`, the field `Name of this version`, `SAVE VERSION`, `RESTORE` | [Journey 3](journeys/j3-production.md), section "7. Save a version" |
| Rescue and placement of a take recorded when the program was killed | `BROWSER` drawer, section `THIS PROJECT`: a recovered take is listed with a `PLACE` button that puts it on its track at its recorded start | Not documented yet |
| Portable project zip | `EXPORT PROJECT` and `IMPORT PROJECT` | [Journey 3](journeys/j3-production.md), section "13. Collect, move and bring back a project" |
| Missing files: find and relink | `MISSING` list with `FIND` and `PICK FILE` | [Journey 3](journeys/j3-production.md), section "13. Collect, move and bring back a project" |
| Clean up unused files | `BROWSER` drawer, section `THIS PROJECT`: `CLEAN UP` moves files that nothing in the project uses into the bin of the project folder | Not documented yet |
| Project browser: THIS PROJECT and PROJECTS | `BROWSER` drawer: `THIS PROJECT` and `PROJECTS` (`NEW`, `IMPORT PROJECT`, `VERSIONS`, and per project `COPY`, `DELETE`, `CLOSE` and `SAVE AS` for the open project and `RENAME` for the others; `CLOSE` closes the open project and keeps it stored; `DELETE` moves a project to the bin and is off for the open project); the selector `OPEN…` next to `NEW` in the `PRODUCTION` transport bar lists earlier projects | [Journey 3](journeys/j3-production.md), sections "1. Create the project" and "7. Save a version"; [features](features.md), "What it does", Prepare (the BROWSER button). `SAVE AS`, `RENAME`, `COPY`, `CLOSE` and `DELETE`: not documented yet |
| Kits from a folder and as a zip | `BROWSER` drawer: `KITS` | [features](features.md), "What it does", Prepare (the BROWSER button lists `KITS`). Make, rename, duplicate, delete, preview, export and import of kits: not documented yet |
| Groove machine in the arrangement | `+ MACHINE` in the corner of the track list, next to `+ KIT` (off until a project is open) | [production](production.md), "Groove machine to arrangement" |
| Tempo map and tempo lane | `PRODUCTION` view: the tempo lane above the marker strip (drag an entry, double click for the number, double click on the empty lane for a new entry); `PROJECT TEMPO` in the transport bar; `×2`, `:2` and `SET PROJECT TEMPO` in the warp controls of an audio clip | [production](production.md), sections "Warp" and "Tempo map" |
| MIDI FX on an instrument track | Section `MIDI FX` below the device, in the instrument window of a track (`OPEN` on its card) and in the device window | [production](production.md), section "MIDI FX" |
| Markers and chord lane | `+ MARKER` and `CHORDS` in the transport bar; the marker strip and the chord row above the ruler | [production](production.md), "Arrangement, piano roll, export" (Markers, Chord lane) |
| Modulators (LFO and envelope follower) | `+ Mod` in the lane row of a track head (the `A` button opens it); `Mod` in the popover of an insert stage | [production](production.md), section "Modulators"; [features](features.md), "What it does", Modulators |
| Recording options | `REC OPTIONS ▾` in the transport bar: `COUNT-IN`, `PUNCH IN`, `PUNCH OUT` with the fields `BAR` and `TO`, `OVERDUB`, automation recording `TOUCH`, `LATCH` and `WRITE`, `RE-ENABLE AUTOMATION` | [production](production.md), section "Automation"; [features](features.md), "What it does", Produce (recording) |
| Master meter of the production | Transport bar: `M`, `S`, `I`, `TP`, `CORR` (a click opens the vectorscope), `A/B` and `RESET` | [features](features.md), "What it does", Master meter (PRODUCTION) |
| Delivery files, loudness target, release tags and one file per track | `EXPORT` in the transport bar opens the dialog: the presets `Master only`, `Release: WAV 16 bit 44.1 kHz`, `Promo: MP3 320`, `Release and promo` and `Custom`, the row `Loudness target`, the formats WAV, FLAC, MP3, AAC (m4a), OGG Vorbis and Opus with their quality choice, the metadata field `Cover` (a PNG or JPEG path), the switch `Write metadata into the delivery files`, the mode `Mix and every track as its own file` | [production](production.md), "Arrangement, piano roll, export" (Delivery files, Loudness target, Metadata, One file per track) |

## Own instruments and effects

![The INSTRUMENTS tab with the front panels](screens/instruments.png)

The registry of devices lists 138: 59 effects and 79 instruments, the RB-338 and the Surge XT host among them.

| Item | Where in the app | Document |
|---|---|---|
| Cypher Modular: JSON graphs from 83 block types | Instrument front panel in the bottom panel tab `INSTRUMENTS` and on a track in `PRODUCTION`; the `GRAPH` view draws the studio as a graph; `MOD` in the panel title bar opens the modulation matrix. Editing blocks and wires in the page: not documented yet | [Cypher Modular](cypher-modular.md), sections "A patch", "The blocks" and "Modulation matrix (format `baukasten/3`)"; [Journey 4](journeys/j4-sound-design.md), section "6. Change the graph itself" |
| Registered devices: drums | `INSTRUMENTS AND EFFECTS` section of the browser; the `INSTRUMENTS` tab | [Journey 4](journeys/j4-sound-design.md), section "7. Every kind of device sounds" (`drums-909`); [Cypher Modular](cypher-modular.md), "Instruments built from the blocks". Most drum devices have no text of their own: not documented yet |
| Registered devices: mono synths | `INSTRUMENTS AND EFFECTS` section of the browser | [Cypher Modular](cypher-modular.md), "Instruments built from the blocks" (Mono Synth); [Journey 4](journeys/j4-sound-design.md), section "7. Every kind of device sounds" |
| Registered devices: poly synths | `INSTRUMENTS AND EFFECTS` section of the browser | [Cypher Modular](cypher-modular.md), "Instruments built from the blocks" (Poly Synth). Most of the family has no text of its own: not documented yet |
| Registered devices: neuro synths | `INSTRUMENTS AND EFFECTS` section of the browser; the graph `bass-banddrive` | [Cypher Modular](cypher-modular.md), "Instruments built from the blocks" (Neuro Bass); [features](features.md), "Own instruments and effects", Band Drive Bass; [Journey 4](journeys/j4-sound-design.md), section "1. Open an instrument" |
| Registered devices: effects | `INSTRUMENTS AND EFFECTS` section of the browser; `+ LOAD EFFECT` in the EFFECTS row | [features](features.md), "Own instruments and effects" (Filterbox, Cypher Chorus and the others); [Cypher Modular](cypher-modular.md), "Where a graph can sit" |
| Synth panels (analog, FM, wavetable, sampler, drums) | The front panel of a track or channel; `OPEN ↗` shows the device in the page, `WINDOW ↗` opens it in its own browser window | [Journey 4](journeys/j4-sound-design.md), section "2. Change it"; [Cypher Modular](cypher-modular.md), section "Front panels"; screenshot `screens/device-page-mono-synth.png` |
| Drum synth: one recipe and its own knobs per pad | The graph `drum-synth` in the `INSTRUMENTS AND EFFECTS` section | [Journey 4](journeys/j4-sound-design.md), section "9. Drum Synth: one recipe and its own knobs per pad"; [Cypher Modular](cypher-modular.md), "Instruments built from the blocks" |
| Kick synth and the drum devices | The graphs `drums-909` and `drums-808` | [features](features.md), "Own instruments and effects", Drums 909 and Drums 808. The kick synth: not documented yet |
| Kraken: semi-modular instrument | The graph `synth-kraken` | [Cypher Modular](cypher-modular.md), "Instruments built from the blocks" (Kraken); [Journey 4](journeys/j4-sound-design.md), section "8. Kraken and its patch field" |
| Greif: hybrid wavetable synth | The graph `synth-greif` | [features](features.md), "Own instruments and effects", Greif; [Cypher Modular](cypher-modular.md), "Instruments built from the blocks" |
| Greif 2, the three Juno Pad variants and the sync lead example | The graphs `synth-greif2`, `juno-pad` and `lead` | [features](features.md), "Own instruments and effects", Greif 2; [Cypher Modular](cypher-modular.md), section "Example patches" |
| Cypher EQ | Insert stage `EQ` on a strip; the face window of the stage | [features](features.md), "Own instruments and effects", Cypher EQ; [Journey 3](journeys/j3-production.md), section "10. Effects on a track" |
| Cypher Hall (reverb) | Return effect (`+ LOAD EFFECT`), beat FX type `REVERB`, send `HALL` | [features](features.md), "Own instruments and effects", Cypher Hall; [production](production.md), "Tracks, groups, returns, master" |
| Cypher Comp (compressor) | Insert stage `Compressor` in the `+ INSERT` menu; `COMP` on a DJ channel | [features](features.md), "Own instruments and effects", Cypher Comp; [Journey 3](journeys/j3-production.md), section "10. Effects on a track" |
| Cypher Saturation (saturator) | Insert stage `Saturator` in the `+ INSERT` menu | [features](features.md), "Own instruments and effects", Cypher Saturation; [Journey 3](journeys/j3-production.md), section "10. Effects on a track" |
| Cypher Multiband, Transient and Imager (insert stages) | Insert stages `MULTIBAND`, `TRANSIENT SHAPER` and `IMAGER` on a strip; the face of the `EQ` stage has a `LINEAR` switch | [features](features.md), "Own instruments and effects", Cypher Multiband, Cypher Transient and Cypher Imager; [production](production.md), "Inserts, sidechain, macros" |
| Hydra (FM), Sylphe (granular) and Phoenix (resynthesis) | `INSTRUMENTS AND EFFECTS` section of the browser: the graphs `synth-hydra`, `synth-sylphe` and `synth-phoenix`; the `PHOENIX` button on the cut strip of the `STUDIO` workbench builds a Phoenix instrument from a cut | [features](features.md), "Own instruments and effects", Hydra, Sylphe and Phoenix; [production](production.md), section "Slices" |
| Cypher Space, Echo and Drive | `INSTRUMENTS AND EFFECTS` section of the browser: the graphs `fx-space`, `fx-echo` and `fx-drive`; `+ LOAD EFFECT` in the EFFECTS row | [features](features.md), "Own instruments and effects", Cypher Space, Cypher Echo and Cypher Drive |
| RB-338: 303-style bass with its own engine | `+ RB-338` in the `PRODUCTION` view; place type `MACHINE` | [First steps](first-steps.md), section "4. Production: a new project, drums, a bass line, a loop range, export"; [features](features.md), "Own instruments and effects", RB-338 |
| Patch field (16 x 16 pin matrix, used by Kraken) | Panel of a `synth-kraken` track | [Journey 4](journeys/j4-sound-design.md), section "8. Kraken and its patch field"; [Cypher Modular](cypher-modular.md), "Instruments built from the blocks" (Kraken) |
| Device windows and the INSTRUMENTS and EFFECTS tabs | Bottom panel tab `INSTRUMENTS`; `INSTRUMENTS AND EFFECTS` section of the browser; `OPEN ↗` and `WINDOW ↗` | [Journey 4](journeys/j4-sound-design.md), sections "1. Open an instrument" and "2. Change it"; [features](features.md), "More in the box", Front panels and Device window |
| Presets: factory presets and user presets | `PRESETS`; the selectors `Device` and `Origin` (`Mine` lists your own) | [Journey 4](journeys/j4-sound-design.md), sections "4. Save it as a preset" and "5. Use it again"; [features](features.md), "What it does", Produce (presets) |
| PRESETS tab: search, preview, apply to a target, save as user preset | `PRESETS`; `SAVE AS PRESET`, `SAVE CURRENT`; drag a preset onto a track | [Journey 4](journeys/j4-sound-design.md), section "4. Save it as a preset"; [First steps](first-steps.md), section "5. Your own instrument in Cypher Modular" |
| Breed presets from the ones you kept | `PRESETS`: the selector beside `BREED`, then `BREED`; the drafts go to the `LISTENING BENCH`; agent tool `hoerbank` | [features](features.md), "What it does", Breed presets |
| Listening bench and rating | `LISTENING BENCH` in `PRESETS`: keys 1 keep, 2 rework, 3 discard, D dry or through an effect; one to five stars on every preset row, with a filter | [features](features.md), "What it does", Breed presets |
| Pictures of the real sound | On the instrument page and panel, behind `WAVE` on a groove machine, behind the channel and insert EQ, on saturator and clipper; at most two points at once; agent tool `oszilloskop` | [features](features.md), "What it does", See the sound |
| Sound snapshot of a project | No control in the page; agent tool `proj_bk` | Not documented yet |
| Device documentation (one page per device) | Not applicable | Not documented yet |

## Agent over MCP

The agent works through the MCP server `djk-hand`. You register it with `cypher-dj mcp` (see
[First steps](first-steps.md), section "6. The agent in one line"). The full list of tools with every argument is in
`djk/hand/AUFRUF.md`. In the page you control the agent with `Stop Cypher`, `Release` and `AGENTS STOPPED` in the top bar; the log of its calls is
at `GET /hand/log`.

| Item | Where in the app | Document |
|---|---|---|
| MCP server `djk-hand` | `cypher-dj mcp` prints the registration line | [Journey 5](journeys/j5-agent.md), section "1. Connect the agent"; [First steps](first-steps.md), section "6. The agent in one line" |
| Deck and mixer control: `lage`, `bestand`, `laden`, `deck_start`, `deck_stopp`, `sprung`, `loop`, `pad`, `regler`, `fx`, `fx_zuweisung`, `tempo` (also switches Link and the MIDI clock), `abbrechen`, `warte`, `stille` | Agent tools; the same controls as the `DJ` view | [Journey 5](journeys/j5-agent.md), section "2. What the agent can do"; [features](features.md), "Let an agent play along" |
| Ramps and automation tracks on the bar grid: `spur`, `spur_stopp`, `spuren` | Agent tools | [Journey 5](journeys/j5-agent.md), section "6. Ramps and automation tracks" |
| Listening tools: `hoeren`, `pegel`, `spektrum`, `oszilloskop`, `analyse_live`, `analyse_referenz`, `proj_analyse` | Agent tools | [Journey 5](journeys/j5-agent.md), section "2. What the agent can do"; [features](features.md), "Measure before it is loud"; [Track analysis](analysis.md) |
| Library tools: `bibliothek`, `stoebern`, `klaenge`, `bestand_karte`, `vorbereiten` | Agent tools | [features](features.md), "More in the box", The agent's side. A per-tool text: not documented yet |
| Media library and preparation tools: `bibliothek_ordner`, `bibliothek_pflege`, `vorbereitung` | Agent tools (adding a folder, hiding copies, starting the night preparation write; the reports read) | [skills/djk-set](../skills/djk-set/SKILL.md) |
| CDJ stick tools: `cdj_sticks`, `cdj_stick_lesen`, `cdj_benennen`, `cdj_zuordnung`, `cdj_plan`, `cdj_export`, `cdj_bericht`, `cdj_leeren` | Agent tools; `cdj_export` and `cdj_leeren` need the destructive key level and refuse while music plays | [skills/djk-set](../skills/djk-set/SKILL.md), `references/cdj-stick.md` |
| Broadcast tools: `sendung`, `obs` | Agent tools; starting a broadcast on a server needs a switch on the page | [skills/djk-set](../skills/djk-set/SKILL.md), `references/broadcast-and-collections.md` |
| Strudel and stream tools: `strudel`, `studio`, `rec`, `loops`, `box` | Agent tools | [features](features.md), "What it does", Let an agent play along (timed moves and arcs); [skills/djk-live](../skills/djk-live/SKILL.md) |
| Live scene, setup, arc, harmony and voice tools: `szene`, `aufbau`, `bogen`, `harmonie`, `stimme`, `vox` | Agent tools | [features](features.md), "What it does", Let an agent play along; [skills/djk-live](../skills/djk-live/SKILL.md). A per-tool text: not documented yet |
| Loop player, session, SEQ and tracker tools: `loopdeck`, `session`, `seq` | Agent tools | [features](features.md), "What it does", Play (SEQ: the `seq` tool writes a whole pattern as text) |
| Groove machine tool: `maschine` | Agent tool; the same machines as the place type `MACHINE` | [features](features.md), "Own instruments and effects", Groove machines (the MACHINE place); [skills/djk-production](../skills/djk-production/SKILL.md) |
| Live module tools: `live_oeffnen`, `modul_leeren`, `modul_stand` | Agent tools | [skills/djk-live](../skills/djk-live/SKILL.md). A per-tool text: not documented yet |
| Baukasten tools: `graphen`, `graph`, `klang`, `instrumente`, `steckfeld` | Agent tools | [features](features.md), "More in the box", Cypher Modular; [Cypher Modular](cypher-modular.md); [skills/djk-craft](../skills/djk-craft/SKILL.md) |
| Overview, reading and preset tools: `ueberblick`, `schritte`, `gewissen`, `insert_info`, `inhalt`, `mischung`, `graph_plaetze`, `graph_studio`, `presets_lesen`, `presets_speichern`, `proj_kommentare` | Agent tools (reading, except `presets_speichern`, which saves a user preset, `inhalt` with `korrigieren`, `zuruecknehmen` and `analyse`, and `gewissen` with `rolle`, `gelobt` and `lassen`) | [skills/djk-production](../skills/djk-production/SKILL.md), [skills/djk-live](../skills/djk-live/SKILL.md) and [skills/djk-measure](../skills/djk-measure/SKILL.md). A per-tool text: not documented yet |
| Project tools: `proj_liste`, `proj_neu`, `proj_oeffnen`, `proj_lage`, `proj_routing`, `proj_aendern`, `proj_undo`, `proj_redo`, `proj_verlauf`, `proj_transport`, `proj_sheet`, `proj_count` | Agent tools | [Journey 5](journeys/j5-agent.md), section "2. What the agent can do"; [skills/djk-production](../skills/djk-production/SKILL.md) |
| Project production tools: `proj_freeze`, `proj_export`, `proj_export_spuren`, `proj_export_midi`, `proj_zusammenfuehren`, `proj_bounce`, `proj_resample`, `proj_aufnahme`, `proj_strom_aufnehmen`, `proj_warp`, `proj_noten`, `proj_bk`, `proj_auto`, `proj_auto_zustand` | Agent tools | [features](features.md), "What it does", Produce (the agent builds and edits the same projects); [skills/djk-production](../skills/djk-production/SKILL.md); export and delivery files: [skills/djk-release](../skills/djk-release/SKILL.md) |
| Kits, pattern and MIDI tools: `proj_kits`, `proj_muster`, `proj_midi_import` | Agent tools: `proj_kits` lists the kits of the kit folder with their sound counts (a per-tool text for it: not documented yet); `proj_muster` turns a Strudel pattern into a MIDI clip with its envelopes; `proj_midi_import` imports a Standard MIDI file into the open project as one undo step (`vorschau` only reports) | [features](features.md), "What it does", Produce (pattern to clip, MIDI import); [skills/djk-production](../skills/djk-production/SKILL.md) |
| Presets, collections, sampler and plugin tools: `presets_suchen`, `presets_anwenden`, `sampler` | Agent tools | [features](features.md), "More in the box", Sampler (STUDIO). A per-tool text: not documented yet |
| Agent safety rules: refuses on an open deck, the owner's grab beats agent automation, agent changes carry the source `cypher` | `Stop Cypher` and `Release` in the top bar | [Journey 5](journeys/j5-agent.md), sections "3. What the agent cannot do", "4. Take a control over" and "5. Stop Cypher" |
| Browser, import, version and file tools: `import_datei`, `bibliothek_bauen`, `kits`, `preset_vorhoeren`, `mix_aufnahme`, `ohr`, `proj_dateien`, `proj_umbenennen`, `proj_versionen`, `proj_version_sichern`, `proj_version_zurueck` | Agent tools | Not documented yet (only named in `djk/hand/AUFRUF.md`) |

## Operations (install, start, backup, controllers)

| Item | Where in the app | Document |
|---|---|---|
| Install from source | Terminal | [INSTALL](../INSTALL.md), sections "1. System packages (checked)" to "4. Node.js 22.18 or newer (checked)" |
| Start and stop | `cypher-dj start`, `cypher-dj stop`, `cypher-dj status`; from a source checkout `djk-start` and `djk-stop` | [INSTALL](../INSTALL.md), sections "From the package" and "11. Start"; [First steps](first-steps.md), section "1. Install and start" |
| Starter content (demo loops, patterns, render) | `djk-starter`; `cypher-dj demo` opens the starter project `demo` | [INSTALL](../INSTALL.md), section "9. First sounds (optional)"; [First steps](first-steps.md), section "2. The demo in five minutes" |
| Storage layout and move to another disk | `djk-umzug` | [INSTALL](../INSTALL.md), section "8. Your paths"; [features](features.md), "More in the box", Storage layout and collecting |
| Library tools | `djk-bibliothek` with `dazu`, `bauen`, `zeige`, `weg`; `djk-exporte` | [INSTALL](../INSTALL.md), section "10. Your own folders (optional)"; [Journey 1](journeys/j1-dj.md), section "What you need" |
| Core restart without losing the studio | No control | [First steps](first-steps.md), section "7. Help, and what to do when something hangs"; [INSTALL](../INSTALL.md), section "When something goes wrong". The behaviour of the restart itself: not documented yet |
| Controller follow (one dock, controller follows the page) | Bottom panel tab `CONTROLLERS ↗` opens the `CONTROLLERS` window; `FOLLOW`, `SAVE MAPPING` | [features](features.md), "Hardware controllers" |
| Akai APC20: DJ and session functions | Plug it in; the window `CONTROLLERS` lists it | [features](features.md), "Hardware controllers"; [Journey 2](journeys/j2-live-set.md), section "6. A controller on the set" |
| Install from the package and the `cypher-dj` launcher | `cypher-dj start`, `stop`, `status`, `demo`, `workshop`, `mcp`, `help` | [INSTALL](../INSTALL.md), section "From the package"; [First steps](first-steps.md), section "1. Install and start" |
| `cypher-dj doctor` and `cypher-dj report` | Terminal | [First steps](first-steps.md), section "1. Install and start"; [INSTALL](../INSTALL.md), section "From the package" |

## Features without a document

These 1.0 features have no document, or only a name in one, so far:

- Import by path into the library
- Quantised start of the transport and the tempo handover
- Rescue and placement of a take recorded when the program was killed
- Cleaning up unused files of a project (`CLEAN UP`)
- Save as, rename, copy and delete of a project in the project browser
- Make, rename, duplicate, delete, preview, export and import of kits
- Editing blocks and wires of a Cypher Modular graph in the page
- Most drum devices and most poly synths, and the kick synth
- Sound snapshot of a project
- Device documentation (one page per device)
- Agent tools: library tools, live module tools, presets and sampler tools, browser, import, version and file tools, the overview and reading tools, the live scene, setup, arc, harmony and voice tools (one text per tool), and `proj_kits`
- What a core restart does (only the commands to run are documented)
- A step-by-step text for FX wiring with the keys `1` and `2`

## Labs (not part of the core)

These features are built and may be visible in the page or the tools, but no journey checks them, or they are
unfinished, need a GPU or special hardware, or are niche. They can change or go away without notice. The rows are
the ones that earlier groups of this page leave out. The full list is [features](features.md#labs).

| Item | Where in the app | Status |
|---|---|---|
| Prepared sets and `PREPARE ALL` | Library tab `SETS`; agent tools `sets`, `set_*` and `weiter` | Labs |
| Collections | `COLLECTIONS` section of the `BROWSER` drawer; agent tools `kollektionen`, `kollektion_aendern` | Labs; [skills/djk-set](../skills/djk-set/SKILL.md) |
| Tags, RELATED items and saved searches | Browser; agent tools `tags`, `verwandt` | Labs |
| What fits after this track | Agent tool `anschluss` | Labs |
| Strudel pattern library | Strudel place | Labs |
| A loop as a Strudel sound | Agent tool `loop_klang` | Labs |
| Loop cell to module or workshop, deck loop into a loop cell, `REC` from a strip into a loop player track, loop sets | Loop player; agent tool `loop_nach_box` | Labs |
| Live modules: export, stems, blend, key adaptation, library, search | Library tab `MODULES`; agent tools `modul_export`, `modul_stems`, `modul_blend`, `modul_tonart`, `module_suchen`, `modul_einsetzen`, `modul_speichern` | Labs |
| Tracker: import of MOD files | `import` button in the `TRACKER` view; agent tool `tracker` | Labs |
| Plugin parameter learning and panels | Agent tool `plugins` | Labs |
| Stem separation (GPU: BS-RoFormer; without a GPU the CPU: slow, four stems) | Right click an audio clip, `Separate Stems`; the place type `STEMS`; agent tools `proj_stems` and `proj_stems_abbrechen` | Labs |
| Loudness per track | Agent tool `proj_lautheit` | Labs |
| FIND SOUND (variant round, and a walk along a build path with `PATH`) | `STUDIO` view; agent tool `klang_runde` | Labs |
| Agent skills, Hermes profile, command-line player | `docs/veroeffentlichung/public/skills` and others | Labs |
| Time signatures n/4 (2/4 to 12/4) | No control in the page; agent tool `proj_aendern` (command `taktart_setzen`); a Standard MIDI import into an empty project takes the first meter of the file when it is n/4 | Labs |
| Jam in STUDIO | `STUDIO` view; agent tool `jam` | Labs |
| Mix variant round (FIND MIX) | `STUDIO` view; agent tool `mix_runde` | Labs |
| FX unit 3 and the Remix device | `FX3` group in the top bar: the key `3` on a channel strip, the button `3` in the master column, `OPEN ↗` | Labs |
| Tablet pairing | `PAIR TABLET` in the top bar | Labs |
| Hardware controllers other than the Akai APC20 | Rows of the `CONTROLLERS` window: Traktor Kontrol S8, Akai LPD8, Novation Launch Control 3, Maschine MK2, XDJ-XZ and Maschine Jam | Labs |
| Demo overlay on the page | Agent tool `ansage` | Labs |
| Audio and MIDI inputs of the core | Agent tool `geraete_lage` | Labs |
