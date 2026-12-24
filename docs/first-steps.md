# First steps

This page takes a new user through cypher-dj in about fifteen minutes: start it, hear the demo, mix two tracks, make a
short loop of drums and bass, open one of our own instruments, talk to the agent, and know what to do when something
hangs. Read it from top to bottom with the studio open next to it.

Every command, button and menu name below is taken from the program. Where the text names a button in capitals (PLAY,
LOOP, EXPORT), that is the label on the page. If a label on your screen differs, the text here is wrong: please
[report it](../../../issues/new?template=test-report.md).

The longer chapters are the [journeys](journeys/j1-dj.md); this page is the short way in. A list of every core feature, where it is in the program and which document describes it is the
[reference index](reference.md).

## 1. Install and start

Install the package as described in [INSTALL.md](../INSTALL.md#from-the-package), including the `pipewire` group and the
fresh login. Coming from 1.x, [convert your projects](../INSTALL.md#upgrading-from-1x) first. Then, as your normal user (not root):

```sh
cypher-dj start
```

This starts the studio with the sound going to your default output and prints the address of the web interface. The
address is `http://127.0.0.1:47300/` unless you changed it; open it in a browser. The first start also generates some
material to play with on your machine (graphs for our instruments, drum kits, three loops and a demo project). No music
is included.

The start also says where your headphones are. On a DJ controller with four output channels they are outputs 3 and 4 by
themselves; on any other sound card choose them under SETTINGS, Audio, Headphones and restart the studio, otherwise you
cannot pre-listen ([INSTALL.md](../INSTALL.md#sound-output-and-headphones)).

![The first-start guide on the SETTINGS page: step 1 of 3, choosing the music folder](screens/first-start-guide.png)

![The SETTINGS page with its sections](screens/settings-page.png)

Two more commands tell you how the machine is doing:

- `cypher-dj status` shows what runs.
- `cypher-dj doctor` checks the machine and prints one line per check. A line starts with `[OK]`, `[NOTE]` or
  `[PROBLEM]`, and many of the `[NOTE]` and `[PROBLEM]` lines carry a fix after `->`; a few `[NOTE]` lines only
  state a fact. It checks the real-time limits, the audio device,
  PipeWire, the ports, the free disk space, Surge XT, Carla, CUDA, the library catalog, the controllers and the version. It exits with 0
  when no line is a `[PROBLEM]`. Run it first when the start fails or nothing is audible.
- `cypher-dj report` writes one `cypher-dj-report-<date>.tar.gz` into the current folder. Home folder, user name and
  host name are replaced in it, and nothing is sent anywhere. Attach it to a bug report if you want to share it. The
  journal in it can name the tracks that were playing; `--ohne-journal` leaves the journal out.

`cypher-dj help` lists all commands. `cypher-dj stop` stops the studio.

## 2. The demo in five minutes

With the studio running, in a second terminal:

```sh
cypher-dj demo
```

It opens the starter project `demo` and plays it. If a live set is playing at that moment, it refuses and tells you so.

![PRODUCTION view with an arrangement](screens/production-view.png)

1. In the browser, click `PRODUCTION` in the top bar. The project name is on the left of the transport bar, and the
   position counter shows bar, beat and sixteenth.
2. The demo has four tracks: `Drums`, `Bass`, `Acid` and `Pad`. It is 32 bars at 128 BPM in A minor, and the loop bracket
   is on, so it plays round and round.
3. Listen to the build. Bars 1 to 4: the kick alone. From bar 5: closed hats and a quiet, dark pad; a clap from bar 7.
   From bar 9 the bass comes in and from bar 13 the acid line. Bars 17 to 20 are a break without kick and bass. From bar
   21 everything plays, with a crash, a snare on the backbeat and a moving bass.
4. Click `M` (mute) or `S` (solo) in a track head to hear one track on its own, and click again to bring it back. Move the
   volume fader of a track to change its level.
5. `■ STOP` stops the transport, `▶ PLAY` starts it again from the start marker.

The demo needs neither Surge XT nor any file of yours.

## 3. DJ: two tracks, play, sync, mix, a loop, stems

The DJ view plays audio files, so you need two of your own. Put them in one folder and add the folder to the library
once (the package keeps the command under `/opt/cypher-dj`; a file of a minute or more counts as a track):

```sh
/opt/cypher-dj/djk/start/djk-bibliothek dazu ~/Music/tracks
/opt/cypher-dj/djk/start/djk-bibliothek bauen
```

The command names are German, like the program's code: `dazu` adds a folder, `bauen` builds the catalog. More about
library folders is in [INSTALL.md](../INSTALL.md#10-your-own-folders-optional).

Preparing your own tracks needs a one-time setup, the workshop: run `cypher-dj workshop` once. It downloads about 450 MB
(PyTorch for the CPU and two models) into your own folders, takes about 1.3 GB, needs no root and no GPU, and the studio
can keep running meanwhile. Until then `PREPARE` answers with that command
([INSTALL.md](../INSTALL.md#7-the-workshop-optional-for-preparing-your-own-tracks)). MP3, FLAC, WAV, AIFF, M4A and OGG are read;
a 5 minute track takes about 90 s on a desktop CPU and about 150 MB of disk once prepared.

![DJ view with places around one mixer](screens/dj-view.png)

1. Click `DJ` in the top bar. If the page says "The live set is not open." (or "The live set is closed because another project is open." after the demo), press `OPEN LIVE SET`. The decks take tracks
   only after that.
2. Open the library at the bottom of the page (the `▾` button or the key `L` shows and hides it): `LIBRARY`, then the tab
   `BROWSE`, then `ALL TRACKS`. A track that was never analysed shows `PREPARE` in the Status column. Click it and wait
   until it reads `READY`: that finds the tempo, the beat grid and the key.
3. A `READY` row has the buttons `LOAD A` to `LOAD D`, one for each place that can hold a track deck; a button is grey unless
   its place is set to `TRACK`. Load one track into each of two decks.
4. Leave `KEY` on, so that a tempo change does not change the pitch. Type the tempo you want into the `BPM` field and press
   Enter; it applies from the next bar.
5. Press `REC MIX` if you want the mix written to a WAV file. Press `PLAY` on deck A and move its channel fader up.
   With headphones connected, `PFL` on deck B lets you hear it there while its fader is still down.
6. After a few bars press `SYNC` on deck B. It starts on the next bar line, from its first downbeat, at the master
   tempo. Bring deck B in with its channel fader.
7. To mix, move the channel faders against each other and swap the basses with the `LOW` knobs of the two decks. `K` next
   to a knob kills that band. The crossfader assignment of a channel is the `A`, `THRU` and `B` switch.
8. A loop: press `LOOP` on a playing deck and choose its length with the buttons `1 2 4 8 16 32 64` (beats). `LOOP` again
   lets go. The pads `Cue 1–8` set and call hot cues; `SHOT` or `LOOP` below them decides what the next empty pad stores.
9. To keep a few bars, press `● REC` on a channel strip: the channel records into the loop player, into the track the `→L`
   key names, and the new cell can be launched from there.
10. Press `REC MIX` again to stop the recording.

A track deck with a separated track has the keys `DRUMS`, `BASS`, `VOCALS` and `OTHER`; on a track without stems the
`MAKE STEMS` key separates it (this needs the workshop with an NVIDIA GPU, [INSTALL.md](../INSTALL.md#with-an-nvidia-gpu-six-stems)).

Splitting an audio clip is part of the labs: splitting a clip into drums, bass, other and vocals is fast with an NVIDIA
GPU with CUDA (BS-RoFormer) and slow without one (htdemucs on the CPU, four stems). In the PRODUCTION view, right click an audio clip and choose `Separate Stems (beats a–b)`, where a and b are the beat range of the clip; the stems appear as new
tracks under the clip. A DJ place set to `STEMS` shows the tracks of a group with a fader and an `M` button each. Without
the GPU the same entry runs on the CPU, slowly: about 30 s per minute of audio.

## 4. Production: a new project, drums, a bass line, a loop range, export

Open `PRODUCTION`.

1. Click `NEW`, type a name into the field (`Project name, then Enter`) and press Enter.
2. Click `+ KIT`. A menu lists the kits of your kit folder, for example `starter`, with the number of sounds in
   brackets. Pick one: a drum track appears.
3. Click `+ RB-338`. This adds an instrument track with the RB-338 groove machine, which plays the bass line.
4. Make a clip on each track: double click in the lane of the track, at the bar where the clip should start. A MIDI clip
   appears; click it to select it. The `CLIP` area below the arrangement opens with a `PATTERN` field.
5. On the drum clip type `s("bd*4, ~ hh ~ hh")` into `PATTERN`, type `4` into `BARS` and press `GENERATE`. That is four
   kicks per bar and a hat on the second and fourth beat, for four bars. On the bass clip type `note("gs1 ~ gs1 b1")`, `4` and `GENERATE`.
   One cycle of the pattern text is one bar. You can also draw notes by hand: double click in the piano roll
   to add a note, right click to delete one.
6. Set the loop range: type `1` into the field after `BAR` and `4` into the field after `TO` (next to the `LOOP` button).
   Typing a range switches `LOOP` on.
7. Press `▶ PLAY`. Move the `Volume` fader of a track in its head to balance the two; `■ STOP` ends it.
8. Click `EXPORT`, leave the format on `Master only` and click `EXPORT` in the dialog. With `LOOP` on, only the loop
   range is exported, and the page says "Export finished: only the loop bracket, because LOOP is on". The row `Export
   to` in the dialog shows the folder; by default it is the export folder of the project. Older exports are never
   overwritten.

`Undo (Ctrl+Z)` takes the last edit back. More, with measured levels and every dialog, in
[Journey 3](journeys/j3-production.md) and [Production, warp and stems](production.md).

## 5. Your own instrument in Cypher Modular

A Cypher Modular instrument is a graph of building blocks, and its front panel shows the knobs of that graph. The
chapter [Cypher Modular](cypher-modular.md) lists the blocks. To open one, turn a knob and keep the result:

![A device page of one of our own instruments, with its knobs](screens/device-page-mono-synth.png)

1. In `PRODUCTION`, start a project with `NEW`. In the browser on the left open `INSTRUMENTS AND EFFECTS` and
   double click the graph `bass-banddrive` (or drag it into the arrangement). A track of that name appears and the device
   panel shows its knobs, among them `CUTOFF` and `RESONANCE`.
2. Draw a short clip on the track as in section 4 and press `▶ PLAY`.
3. Turn `CUTOFF` down and `RESONANCE` up while it plays. The sound changes at once. The values are stored in the track,
   so Undo takes them back.
4. To keep it, open `PRESETS` and press `SAVE AS PRESET`. Set the `Device` selector to `Cypher Modular`, type a name, fill
   in the description (kind, sub-kind, character, use, energy and one sentence; the page names what is missing) and press
   `SAVE CURRENT`. The line next to the button says "Saved" and the name.
5. Set `Origin` to `Mine`: the preset is in the list, next to the factory ones. Drag it onto a track in another project
   to get the same sound there.

[Journey 4](journeys/j4-sound-design.md) runs this path in full and also covers editing the graph itself.

Two more things to try in the DJ view once the first sections work. The header of a place offers `MACHINE`: choose it and a menu
offers RB-338, TAKT-16, LOWLINE and RAWLINE, the machines parked earlier and your saved boxes. A free box, which mixes units and
tracks of the machines, comes from the agent or from a saved box. A TAKT-16 shows 16 tracks with a step face; `REC` arms a
take of the selected track and `UNDO PASS` takes the last pass back. A groove machine can also be written into a production project
with `+ MACHINE` (see [Production](production.md#groove-machine-to-arrangement)). The `⤢` button of a `STRUDEL` place opens a large view
with one column per stream; edit a pattern there and press `PLAY ⏎` in its column, or `PLAY ALL CHANGED` to land every changed pattern on
the same bar (Esc closes the view). Both were seen working in the studio; neither has been listened to by a person yet.

## 6. The agent in one line

The studio ships an MCP server (`djk/hand/hand.ts`) that gives an AI agent the same controls you have. Ask the package
for the registration:

```sh
cypher-dj mcp
```

It prints one JSON line with the program to run and the path of the server, for example the shape
`{"cypher-dj":{"command":"<node>","args":["<path>/djk/hand/hand.ts"]}}`. Add that entry to the `mcpServers` section of
your MCP client. In Claude Code the same thing is one command, with the two values from the line:
`claude mcp add --scope user cypher-dj -- <command> <path>/djk/hand/hand.ts`. Then restart the client session. The server
talks to the page at `http://127.0.0.1:47300` and says so when the studio is not running.

Three first sentences to say:

1. "What is the studio doing right now?" The agent reads the state: tempo, decks, mixer and whether you pressed Stop Cypher.
2. "Make a new project with a kit track and write four kicks and hats on the second and fourth beat into a four bar clip." This is the same
   thing as section 4, done by the agent.
3. "Stop everything." The agent calls `stille` with `alles` set: it silences the Strudel instances from the next bar and
   also stops running decks, groove machines, the loop player and the arrangement transport. It reports what it could not stop
   under `nicht_gestoppt`; a transport you started yourself is not stopped by the agent. Without `alles`, `stille`
   silences only the Strudel streams: `deck_stopp` stops one deck, `proj_transport` with `stopp` stops the project, and
   `abbrechen` ends the agent's own running ramps.

You stay in charge. The button `Stop Cypher` in the top bar refuses the agent's writes until you press `Release`.
The agent cannot press it and cannot touch a control you are holding. A jump of more than 6 dB on the master, a bus fader or a loop
player, stem or machine channel is refused: that raise has to be a ramp of at least one bar. All of this is in
[Journey 5](journeys/j5-agent.md).

## 7. Help, and what to do when something hangs

**First, listen and look.** The sound belongs to the core. The page may hang while the sound keeps playing. Read
`cypher-dj status` before you act. The commands you may need:

- `cypher-dj status` shows what runs and the `output` line.
- `cypher-dj stop` stops everything the start created. From a source checkout, `djk-stop --alles` also ends the cue
  server and the previewer of the instance (`--trocken` only lists what it would end).
- `cypher-dj start` starts again; run it once after the cause is fixed.

- **No sound.** The `output` line of `cypher-dj status` shows `cypher_stumm` when the studio runs on the silent test
  sink: it was never loud. Otherwise check the mix on the page first (channel fader, crossfader side, gain, EQ kill,
  master). Run `cypher-dj doctor`.
- **The sound stutters, or `restarts` of the core keeps counting up.** Run `cypher-dj stop` at once; that ends the loop.
  Then read the cause: `journalctl --user -u cypherdj-kern -n 40 -o cat`. Fix it and run `cypher-dj start` once.
- **The page hangs, the sound runs.** Do not restart the core. Reload the page (F5). If that does not help:
  `systemctl --user restart cypherdj-oberflaeche`, then reload. If the bar or the announcements are missing but the
  controls work: `systemctl --user restart cypherdj-leitstand`.
- **The agent does something you do not want.** Press `Stop Cypher`.

**Where to get help.** Run `cypher-dj doctor` and read its fix lines. If that does not solve it, run `cypher-dj report`
and open a [test report issue](../../../issues/new?template=test-report.md) with the file attached (the [README](../README.md) says what helps most). The step-by-step
install and every setting are in [INSTALL.md](../INSTALL.md), what the software does and what it does not yet do is in
[features](features.md#known-limits).
