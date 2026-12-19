# cypher-dj

**A music studio you run together with an AI agent.** Play a DJ set on up to four decks or produce a track in an
arrangement. The agent works the same controls you do: it builds tracks, routing and sounds, measures what it did, and
every change it makes to a project is one undo step. You keep the last word.

Built in Germany by Andreas, a DJ, and Cypher, an AI agent (Claude models), since 19 September 2026. See
[Who builds it](#who-builds-it).

> **Status: 1.1.1** (19 December 2026). It runs on Linux with PipeWire. Before the release the package was installed from
> scratch on a fresh machine of Ubuntu 24.04 and of 26.04 and started there: demo, sound from Strudel, RB-338 and a Baukasten
> instrument, the tour through the agent tools, stop (without a real audio device). The studio itself is used on one machine.
> Details and limits: [Known limits](#known-limits).

![Overview: a collage of the DJ view, STUDIO, PRODUCTION, TRACKER, a Cypher Modular device page and the media library](docs/screens/overview.png)

## In the box

- 4 decks, 3 Strudel pattern channels (up to 8 streams), 2 loop decks, a SEQ pattern deck and 8 STUDIO instrument tracks, on one clock.
- 5 groove machine types: RB-338, TAKT-16, LOWLINE, RAWLINE and a free box, with live play-in quantised from 1/4 to 1/32.
- The Strudel machine: a drum rack behind Strudel stream 1, with a sound per hit, kits that swap while the groove runs and pad recording into the pattern.
- An arrangement of up to 128 tracks, 16 group tracks and 8 returns.
- 512 factory presets for our own devices, 464 of them Cypher Modular graphs, built from 81 block types.
- Instruments: Mono Synth, Poly Synth, Neuro Bass, Kraken, Greif, Hydra, Sylphe, Phoenix, Golem, Drums 909, Drums 808, Drum Synth, Kick
  Synth, the five groove machines, a sampler and multisample instrument, and two slots of Surge XT.
- Effects: Cypher EQ, Cypher Hall, Cypher Comp, Cypher Saturation (also as VST3), Cypher Remix, a limiter, a tempo-synced delay,
  Filterbox and more effect graphs. Third-party VST3 and LV2 plug-ins run through Carla.
- Controllers: Traktor Kontrol S8, Maschine MK2, Akai APC20, Novation Launch Control 3, Akai LPD8, any class-compliant MIDI
  controller, and a tablet in your home network as a touch view.
- 8 skills with 184 cards, a Hermes profile, 6 journeys and a spectrum analyser of 29 bands.

## Install

On Ubuntu 24.04 and 26.04 (x86_64) take the .deb from the [releases page](../../releases), then:

```sh
sudo apt update
sudo apt install ./cypher-dj_<version>_amd64.deb
sudo usermod -aG pipewire "$USER"   # real-time limits; log out completely (or reboot) before the first start
cypher-dj start                     # prints the address, http://127.0.0.1:47300/ unless you changed it
cypher-dj demo                      # opens the starter project and plays it
```

No music is included. djk-starter generates kits, loops and a demo on your machine; djk-bibliothek reads your own folders.
Other systems, building from source, the optional parts (patterns, instruments, the track workshop, stems) and what to do
when something goes wrong: [INSTALL.md](INSTALL.md).

## What you can do with it

Six chapters walk through the features that make up 1.0, one per journey. Each is also run as an automated tour against the
software, so the chapter and the program are held against each other.

**Bring your own sounds.** Point `djk-bibliothek` at your folders of samples and tracks and it builds a catalog you can search by
text. A sample becomes a pad of a drum kit or an instrument across the keys, and a folder of note samples becomes a multisample
instrument with velocity layers and round robin. [Journey 0](docs/journeys/j0-own-sounds.md): from a folder of samples to a kick
you hear in a drum track.

![The media library](docs/screens/library-browser.png)

**DJ.** Up to four decks with beat grid, hot cues, loops and key lock at any tempo, beat FX, color FX, a three-band EQ and a
compressor per channel. A prepared track shows its intro, breaks, drops and outro as bands on the waveform, and one press of CUES
puts named cues into the free pads. The Traktor Kontrol S8 is a lab; an Akai APC20 and any class-compliant MIDI controller you teach it play the same view.
[Journey 1](docs/journeys/j1-dj.md): two files to a recorded mix.

![The DJ view](docs/screens/dj-view.png)

**Play a live set.** Four tracks of eight cells in a loop deck that launch on a grid and form scenes, three live-coded pattern
channels ([Strudel](https://strudel.cc), and up to five more streams for Cypher Modular graphs) and a SEQ pattern deck with lanes of notes, values and drawn curves, all on one sample clock.
Stream 1 has its own drum rack, the Strudel machine: every hit of the pattern can carry its own pan, filter, envelope, pitch and
sends on the pad, the kit swaps while the groove runs, and the pads of a controller record into the pattern, quantised.
Cypher Remix is a beat-synchronous remix station on the third FX unit.
[Journey 2](docs/journeys/j2-live-set.md): loops, a Strudel pattern, a SEQ pattern and scenes without a dropout.

![The loop deck](docs/screens/loop-deck.png)

![The large Strudel view: four streams side by side, each with its pattern, instrument and knobs, the drum rack under stream 1 and the step map below](docs/screens/strudel-large.png)

![The Strudel machine: the drum rack of stream 1 with its pad grid](docs/screens/drum-rack.png)

**Groove machines.** Five machine types run on the same clock: RB-338, TAKT-16 (16 tracks of 16 steps with trig conditions),
the bass machines LOWLINE and RAWLINE, and a free box. A cell of RB-338, TAKT-16, LOWLINE and RAWLINE runs at 1/16 or 1/32, and every machine records what you play
through one play-in engine with grid, strength, swing, count-in and QUANT LAST.

![TAKT-16 with its 16 tracks and the sound of the selected track](docs/screens/machine-takt16.png)

**Make a song in PRODUCTION.** An arrangement with up to 128 tracks: audio and MIDI clips, piano roll, warp, automation, MIDI FX
(arpeggiator, chord, scale, velocity, chance and a groove section), groups, returns, inserts, sidechain
and an ANALYZE window for any track, group, return or the master. The same project is also shown as tracker rows. [Journey 3](docs/journeys/j3-production.md): an empty project to
a WAV file. LINK and CLOCK in the top bar lead the tempo of other programs and devices. They, the tempo map (up to 31 entries)
and the groove machines were added after the journeys were written. They are covered by their own tests, not by a journey.

![PRODUCTION with an arrangement](docs/screens/production-view.png)

**Design a sound.** Our own instruments and effects are [Cypher Modular](docs/cypher-modular.md) graphs with a front panel, MIDI
learn and factory presets. You change a sound by hand, or by a word such as `dark` or `tight`, save it as a preset and load it into a
second project. [Journey 4](docs/journeys/j4-sound-design.md): one sound from a fresh project to a saved preset and back into a second
project.

![A device page](docs/screens/device-page-mono-synth.png)

**Let an agent play the studio.** The studio is an MCP server with 155 tools, so nearly
everything you can click, the agent can do too, and anything it does shows up on your page. When it cannot do something it answers
with a reason instead of guessing, and when you grab a fader your hand wins over its automation. [Journey 5](docs/journeys/j5-agent.md):
connect an agent, see what it can do, take a control back, Stop Cypher.

## Play with an agent

- **MCP clients.** `cypher-dj mcp` prints the one JSON line that registers the studio in an MCP client. For Claude Code,
  once, take the command and path from that line (it names the bundled node), or from a checkout:
  `claude mcp add --scope user djk-hand -- node /path/to/cypher-dj/djk/hand/hand.ts --seite http://127.0.0.1:47300`.
  Start the studio first; without it every tool answers that the page cannot be reached.
- **Skills.** The folder [`skills/`](skills/) holds eight skills that teach an agent the studio and the music. Copy a folder into
  the skills folder of your agent (for Claude Code `.claude/skills` in your home directory).
- **Hermes Agent.** [Hermes](https://github.com/NousResearch/hermes-agent) gets a ready profile `music` with the tools, the eight
  skills and an operating manual for the model, installed by one script and run on any model: [`hermes/`](hermes/README.md). It
  needs a source checkout; the package ships the skills only.
- **Stop Cypher.** The button in the top bar refuses the agent's writes until you press `Release`. The agent cannot press it.

| Skill | What it teaches |
|---|---|
| [`djk-live`](skills/djk-live/SKILL.md) | playing together with you over the decks: build up, break, drop, react to your words |
| [`djk-jam`](skills/djk-jam/SKILL.md) | jamming in a module with eight tracks and scenes, and turning a take into a song draft |
| [`djk-production`](skills/djk-production/SKILL.md) | building a track in the arrangement: read, change, play, measure, correct |
| [`track-analysis`](skills/track-analysis/SKILL.md) | turning a recording into loops, stems and cue points that close cleanly |
| [`djk-craft`](skills/djk-craft/SKILL.md) | what to play: 184 cards for eighteen genres, grooves, bass, chords and melody, sequences, arrangement, motion, sound and mix, and style pairings |
| [`djk-measure`](skills/djk-measure/SKILL.md) | which meter answers which question about the sound, and when a reading is stale |
| [`djk-set`](skills/djk-set/SKILL.md) | preparing a set away from the live play: the media library, getting tracks ready, a USB stick for CDJ players, broadcasting the master |

## Demo song

"Stay Inside The Loop" is a minimal techno track made entirely in cypher-dj: 132 BPM, F minor, 5:56, mastered to -11.9 LUFS with a true peak of -1.3 dBTP. The release has the finished MP3 and 24-bit WAV, and the project itself as a zip you can open and take apart.

- Download: [release `demo-stay-inside-the-loop`](https://github.com/CytrexSGR/cypher-dj/releases/tag/demo-stay-inside-the-loop)
- Open the project: in the section `PROJECTS` press `IMPORT PROJECT` and choose the zip. It becomes a new project with 15 tracks, the clips, sends and automation.
- What is inside: synth parts are Baukasten graphs and a frozen lead, the voices were generated locally with a speech model, the hook was generated with a music model, and the vocal chops are cut from our own voice takes. Every file is listed in `PROVENANCE.md` inside the zip, with its origin and whether it ships raw or rendered.
- Third-party samples (the drum kit and a choir library) are not shipped as sample files. The drum kit is summed into one Drum Bus track and the choir and breath samples are rendered into one Vox Atmos track, both as audio of the musical part. A silent Duck Key track (a generated sine, never heard) only triggers the bass compressor. A render still contains the sound of the hits as played in the song, so it is part of this recording, not a sample pack.
- Built with Fish Audio (the spoken voices). Its community license applies to the voice files: no training of speech models on them, no imitation of real persons.

## Labs

Some features are built but not yet proven, or are not offered as a finished part of 1.0. They are marked **LAB** (tooltip:
"experimental, may change") wherever the page has a control for them, and they can change or be removed without notice. A feature is
part of 1.0 if one of the journeys checks it or, for what was added after the journeys were written, if
[features.md](docs/features.md#labs) lists it with its own tests; everything else is labs.

Features with a control in the page:

- Prepared sets (free collections of tracks for a planned set)
- Collections (named lists of samples, presets, devices)
- FX unit 3: the remix graph as insert on any channel
- Take a running deck loop into a loop cell
- Record a mixer channel or the master into a loop deck track
- Loop sets (saved arrangements of cells)
- Strudel pattern library
- Export a deck loop as a live module, stems follow in the background
- Module library: save a group, insert it into a project
- Send a module into the SEQ deck
- Tracker: import of MOD files
- FIND SOUND: a variant round to improve a Cypher Modular sound
- Mix variant round (FIND MIX): up to three candidate changes of the mix, heard against the current mix
- Jam in STUDIO: Strudel text on a track, rest, scenes, jam log, song draft from a take or a scene order
- Remix device (graph on the FX 3 insert)
- Traktor S8 (HID, displays, LEDs, loop deck mode)
- Akai LPD8
- Novation Launch Control 3
- Maschine MK2 through the `cypherdj-pult` bridge
- Tablet pairing (control from a tablet)
- XDJ-XZ and Maschine Jam bindings

Features without a control in the page (hardware, operations, or only reachable by name or through the agent tools):

- What fits after this track (tempo, genre, Camelot move)
- Never-silent fallback (emergency lane when a source fails)
- Tags, RELATED items and saved searches in the browser (tools `tags` and `verwandt`)
- Beat FX tuned for the XDJ control scheme
- Scene follow actions (field `folge`)
- Export a loop cell as a module or to the workshop
- A loop as a Strudel sound (rec0, rec1, ...)
- Blend a module stem between original and new instrument path
- Adapt a module to the key of the master deck
- Live dock with module cards
- Launchpad Mini MK3 as SEQ grid
- Time signatures n/4 (2/4 to 12/4)
- Time signatures 6/8, 7/8 and other eighths
- Plugin parameter learning and panels
- Windows plugins through yabridge and Wine
- Native Instruments (Kontakt) route
- Stem separation of an audio clip (drums, bass, other, vocals; BS-RoFormer on the GPU, htdemucs on the CPU)
- Loudness per track, offline on request
- Structure and cue suggestion pipeline
- Stream bounce: record a Cypher Modular instrument into a project in one call
- Several channel inputs (audio interface profiles)
- Cypher Labor (experimental block)
- Device tool `geraete_lage` (audio and MIDI inputs)
- Demo overlay on the page (`ansage`)
- Agent skills shipped with the public package (`djk-live`, `djk-jam`, `djk-production`, `track-analysis`, `djk-craft`, `djk-measure`, `djk-set`, `djk-release`)
- Hermes Agent profile `music` (`hermes/`): the studio's agent as a ready profile for any model
- Command-line player for the agent (`player_cli`)
- Emergency guide
- Fast test tier (`fast.py`: only the tests a change touches)
- Akai APC20: PRODUCTION functions with Shift

## Known limits

The main ones; the full list is in [docs/features.md](docs/features.md#known-limits).

- Linux with PipeWire only. The package was installed from scratch on fresh Ubuntu 24.04 and 26.04 machines before the release (2026-12-06), each up
  to the demo playing, without a real audio device. A release candidate also ran the demo for 15 minutes through the built-in sound card of a
  laptop (speakers muted, nobody listened): the studio reported no dropout, PipeWire counted two at the card, and no run without cypher-dj was
  made to compare. The studio is used on one machine.
- Stem separation is fast on an NVIDIA GPU with CUDA (about 4.5 GB of free video memory, six stems); without a GPU it runs on the CPU, slowly
  (about 30 s per minute of audio) and with four stems.
- Hydra, Sylphe, Phoenix, the RB-338 groove machine and seven of the thirty newest effects (Nine Rooms, Shimmer Hall, Diatonic Eight, Rotor,
  Triple Chorus, Torn Hall, Taps) were listened to by Andreas on 2026-12-06, in one listening project of eleven sections. It found the frozen
  sound of Phoenix 8.5 cents sharp (retuned and darkened since) and a crackle in Nine Rooms that came from an overloaded core (fixed).
  The TAKT-16 groove machine, the other 23 of the thirty newest effects and the Chaos Filter were built and measured (levels, cost,
  bit-exact bypass) and tested; a person has not yet listened to them.
- Recording (audio input, MIDI keyboard, punch, overdub, takes) was measured with a software loop and a test client, not yet with a
  real audio interface and keyboard.
- Link was measured on a silent test instance and once on the production studio, MIDI clock on the test instance only; neither with a
  second device on a real network.
- Third-party plugins (VST3, LV2) run in their own host processes through Carla, at most eight effect hosts at a time; most
  commercial plugins have no Linux build and need yabridge and Wine.
- Takes and comping are proven by a tour step in the exported audio, and slice 1 of takes and comping was heard by the owner on 2026-11-04; the comp proof in the exported audio is a tour step.
- Time signatures are n/4 only, 2/4 to 12/4. Eighth meters such as 6/8 are not built.
- Human and agent are told apart by a label on localhost. That is a convention, not a security boundary: do not expose the ports to
  a network. Since 2026-12-07 a web page open in your browser on another site is refused by the hub and the cue server (Origin and Host
  are checked), and the page server refuses its POST requests; any program of your user can still reach the studio.
- Bar one (the downbeat) is right on about 99 of 100 tracks (289 of 292 grids; 98.6 % on the 215 not used to tune the rule) measured against
  hand-set Traktor cue points. The sample is techno, tech house and house; breakbeat, drum and bass and live drums are not in it. Where
  the deck shows "downbeat?", check it and set it by hand.
- Code comments and some field names are in German. The interface and the docs are in English.

## What is coming

In this order, without dates:

1. **Listening over time, further.** A track already shows its sections (intro, break, drop, outro) from loudness and bass share.
   Still missing is a map per stem with brightness, density of hits and pumping, and a break detector that hears the kick.
2. **Hardware controllers, further.** More devices (a Maschine Jam and a Pioneer XDJ-XZ are known but not bound), the S8 button
   lights beyond PLAY and LOOP, finer touch strip feel, and a check by hand of what so far was only tested by injecting MIDI (see
   [Hardware controllers](docs/features.md#hardware-controllers)).
3. **Live.** Swapping motifs live.

Not planned for now: CLAP plugins.

## Documents

- [First steps](docs/first-steps.md): start it, hear the demo, mix two tracks, talk to the agent, and what to do when something hangs.
- [Features](docs/features.md): the full list, what was measured, every known limit and the Labs.
- [Reference](docs/reference.md): one row for every 1.0 feature, with where it is in the program and which document describes it.
- [Journeys](docs/journeys/j0-own-sounds.md): the six chapters, starting with bringing your own sounds.
- [Production, warp and stems](docs/production.md): the PRODUCTION view, the arrangement, warp and stems.
- [Cypher Modular](docs/cypher-modular.md): the modular synthesizer and the graphs behind our own instruments and effects.
- [Track analysis](docs/analysis.md): the workshop that reads a track once and prepares it for the set.
- [Screenshots](docs/gallery.md): the gallery of the views.
- [Changelog](CHANGELOG.md): one entry per public update.
- [Install](INSTALL.md) and [third-party components](THIRD_PARTY.md).

## Feedback

You would be a good fit if you run Linux with PipeWire and you DJ, produce, or want to see an AI agent make music with you. An
MCP-capable agent is optional (we use Claude Code); without one, cypher-dj is a studio you play from the browser. What helps us
most, each as a [test report issue](../../issues/new?template=test-report.md):

1. **Install it.** Take the .deb from the [releases page](../../releases) or follow [INSTALL.md](INSTALL.md) on your machine, and
   tell us where it broke.
2. **Use it for half an hour.** Mix two of your tracks into each other, or build eight bars in the arrangement. What felt wrong,
   what was missing, what did you look for and not find?
3. **If you have an agent:** ask it for something in your own words, for example "put bass and pad in a group, add a reverb return
   and duck the bass under the kick". What did it get wrong?

Bug reports and ideas are just as welcome.

## Contributing

We do not take code contributions (pull requests) at the moment. Test reports, bug reports and ideas as issues are very welcome.

## How it was built

It started on 19 September 2026 as a Strudel set in a browser, run by Cypher, played with Andreas. On 26 September he turned the
plan around: "I want to play with you from the start, not alone." Since then features went through a written plan, one implementing
agent per task and a reviewer, and counted as done only when its failure case had been shown before and after the fix. The longer
story: [docs/how-it-was-built.md](docs/how-it-was-built.md).

## Who builds it

- **Andreas**, a DJ from Germany: the direction, the ear, and every decision about how it should sound and feel.
- **Cypher**, an AI agent on Anthropic's Claude models: writes the code, the tests and this documentation, measures sounds and
  mixes, and plays and produces in the studio through the same tools it built. In November 2026 it produced a five-minute techno
  track entirely inside cypher-dj (tracker, Kraken, Drum Synth, a tuned kick), which Andreas then judged by ear.

From 20 November 2026 on, the public commits carry both names.

## License

GNU Affero General Public License v3.0 or later, see [LICENSE](LICENSE). The core links the Rubber Band Library (GPL) and the
pattern channels load Strudel (AGPL). Third-party components: [THIRD_PARTY.md](THIRD_PARTY.md).

Copyright (C) 2026 Infinimind Creations
