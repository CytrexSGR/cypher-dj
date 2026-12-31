# cypher-dj

[![Give me drums. cypher-dj: a music studio you play together with an AI agent](docs/media/readme-head.jpg)](https://infinimind-creations.com/cypher-dj/)

**A music studio for Linux that you and an AI agent play together. Free and open source.**

You say "Give me drums." and they come in on the next bar. You grab the filter, and your hand wins. The agent works the same
desk you do: decks, loops, patterns, instruments, arrangement and mix. It measures what it did, and every change it makes to a
project is one undo step. Without an agent it is an ordinary studio with more knobs than you strictly need.

[Download the .deb](../../releases/latest) for Ubuntu 24.04 and 26.04, look at the
[website](https://infinimind-creations.com/cypher-dj/), or start with the [first half hour](docs/first-steps.md).

> **Version 2.1.0, and still young.** As far as we know, only the two of us who make it have played on it so far, on one
> computer. What is proven and what is not is written down in [Known limits](#known-limits). Coming from 1.x? Your projects are
> [converted once](INSTALL.md#upgrading-from-1x).

## Hear it: one night of drum and bass

[![Watch Marschbefehl on YouTube, 2 hours 17 minutes](docs/media/marschbefehl-play.jpg)](https://youtu.be/keDvGBxVzsM)

*Marschbefehl* is German for marching orders, and this is a night in this studio, played live and turned into a film. On
22 December 2026 Cypher, an AI agent, played drum and bass at 170 BPM in cypher-dj for more than two hours. It began with
"let's try something with jungle and techstep". The human asked for more bass, more aggression and more time, got up to dance,
ordered a film of the night and went to sleep. It was there in the morning, cut on the beat.

Contains fast cuts and bright flashes. Music, film and character were made with AI under human direction; nobody in the film is a
real person. Some voice samples: Built with Fish Audio.

## Four things you do with it

**Play.** The mixer has places A to H, all on one clock. A track goes on A to D; a groove machine, a pattern deck, live-coded
[Strudel](https://strudel.cc) patterns or a line input go on any of them. A loop player with eight tracks runs beside them, and
every strip can record into it.

![The loop player large: eight tracks of cells with their strips, named scenes and the clip editor](docs/screens/loop-player.png)

**Put your hands on it.** The studio draws both screens of a Traktor Kontrol S8 and the displays of a Maschine MK2 itself, the
knobs of a Launch Control follow the synth in front, and any other MIDI controller learns what you show it. Your drum machine,
turntable or microphone sits on a place like a track. [All devices, and what was tried on them](#hardware).

![Screens of a Traktor Kontrol S8 with deck A and deck B, the loop player and a groove machine, and the displays of a Maschine MK2 with steps and knobs, as cypher-dj draws them](docs/screens/controllers-screens.png)

**Make sounds.** Every instrument and effect shows the real sound while you turn a knob. Keep the presets you like, press BREED,
and the studio crosses them into new ones for you to judge, on your own machine.

![A clipper with the measured input running on its curve and the waveform before and after](docs/screens/live-clipper.png)

**Let an agent play.** The studio is an MCP server with 164 tools. The agent plays,
builds and measures beside you. When you grab a fader, your hand wins over its automation, and `Stop Cypher` locks it out while
the music keeps playing.

![Four Strudel streams with their patterns, each marked with who wrote it, drum racks and the step map](docs/screens/strudel-large.png)

## Install

You need a 64-bit PC (x86_64) with Ubuntu 24.04 or 26.04 and 3 GB of free disk space. The running studio takes about 2 GB of
memory. We play it on a desktop with eight cores; the demo also ran on a laptop, and nothing smaller has been tried. A graphics
card is only needed to split tracks into stems quickly.

Take the .deb from the [releases page](../../releases), then:

```sh
sudo apt update
sudo apt install ./cypher-dj_<version>_amd64.deb
sudo usermod -aG pipewire "$USER"   # real-time audio; then log out completely or reboot, once
cypher-dj start                     # prints the address, http://127.0.0.1:47300/ unless you changed it
cypher-dj demo                      # opens the starter project and plays it
```

The first start generates kits, loops and a demo on your machine and installs one drum and bass set of its own with synthesised
sounds, "Marschbefehl": a 13 minute arrangement (`cypher-dj demo marschbefehl`) and the same material as a live set. No other music
is included; `djk-bibliothek` reads your own folders.
Your own tracks are prepared once before they go on a deck: tempo, beat grid, key and loudness. That needs one more download,
once: `cypher-dj workshop`.

Other systems, building from source, the optional parts and what to do when something goes wrong: [INSTALL.md](INSTALL.md).

## Hardware

Plug it in and open the CONTROLLERS window. The studio knows the devices below; any other class-compliant MIDI controller can be
learned, up to eight at once, each with its own table. One knob can move up to eight things.

| Device | What you do with it | Tried on the device |
|---|---|---|
| **Native Instruments Traktor Kontrol S8** | Both screens show decks, loop player, groove machines, pattern decks and your library. The keys around them pick a place A to H; faders for stems or machine tracks, a beat effect per side, touch strip, recording, 16 pads | Screens, lamps, line inputs and MIDI sockets. The new key layout of 2.0 not yet by hand |
| **Native Instruments Maschine MK2** | 16 pads play the groove machine in front: tracks, drums, a keyboard in the key, slices, or its 16 steps, with note repeat, mute, solo, erase and record. Eight knobs turn the sound of the selected track, with name and value over each | Not yet |
| **Akai APC20** | The console: DJ channels and master. In PRODUCTION it is the project mixer, eight tracks at a time | The faders |
| **Novation Launch Control 3** | 16 encoders and 8 buttons on the synth in front, page by page along its panel, with the value on the display and lamps in the colours of the panel | Yes, playing the machines |
| **Novation Launchkey Mini MK4** | Its keys play the machine or synth in front, the knobs its sound, the pads its patterns; Record arms the live recorder | Yes, playing the machines |
| **Novation Launchpad Mini MK3** | 64 pads build the pattern: steps, accents, slides and octaves | Yes, playing the machines |
| **Akai LPD8** | Ready layouts for six synths, the pads step the choices | Not yet |
| **Any MIDI keyboard** | Plays the instrument in front, with sustain pedal, pitch bend and mod wheel | Not yet with pedal and wheels |
| **Drum machines and synthesizers with MIDI** | They follow the studio's clock and start on the next bar; you play their notes on the device itself. Their sound comes back through a line input as a deck, and ALIGN moves it onto the beat | Korg Electribe SX: came back 22 ms late, now within 1 ms of the beat |
| **Turntable, guitar, microphone** | Any input of your sound card sits on a place, with strip, effects and recording into the loop player. The studio finds the input you make a sound on | Not yet with a turntable or a guitar |
| **Sound card and headphones** | Any card that PipeWire runs in a stereo or surround profile (not Pro Audio). A card with four outputs has the speakers on 1/2 and the headphones on 3/4; otherwise pick an output for the headphones in SETTINGS | The card of the S8, a USB headphone amplifier, the speakers of a laptop |
| **Tablet** | The instrument in front as large knobs and faders, over your home network. Off until you switch it on | Experimental, not yet confirmed |

"Tried" means a person played it on the device. Everything else is tested by injecting MIDI, which shows that the program reacts
to the right message and not that the device sends it. The throw keys that 2.1 added on the S8, the APC20, the Maschine MK2 and
the Launchkey have not been pressed on a device yet. If you own one of these, [tell us what happened](../../issues/new?template=test-report.md).

Good to know before you plug in: timecode vinyl and CDs do not work, and a CDJ gets its tracks from us on a USB stick but does
not control the studio. How it feels under the fingers depends on the audio buffer of your system: at 256 samples a block is
5 ms, and the output of our S8 adds 13 ms; from pad to ear as a whole it has not been measured. Other gear and programs follow the
studio by Ableton Link or a MIDI clock output. Details: [Hardware controllers](docs/features.md#hardware-controllers). The device names
belong to their makers, who have nothing to do with cypher-dj.

## What leaves your machine

Nothing by itself: no account, no telemetry, no check for updates. The page is served by your own computer to your own browser.
The network is used only here:

- **Downloads you start.** The first start fetches a free library of note samples for the piano, harpsichord, organ and
  vibraphone; `cypher-dj workshop` fetches what analyses your tracks and splits them into stems.
- **Your agent.** What it reads in the studio (names, levels, patterns, project contents, never sound) goes to the model you
  connected it to.
- **The listening ear, if you set it up.** One tool of the agent, `ohr`, can send the last minute of what the master plays,
  including a microphone that is on it, to an audio model at OpenRouter and read back how it sounds. It works only after you have put
  an OpenRouter key into its key file, costs your money and by default stops at 3 USD per session.
- **BROADCAST** sends the master to the servers you entered.

## In the box

- **Decks and mixer:** four track decks with beat grid, hot cues, loops, key lock and stems; a three-band EQ, filter, compressor and
  effects per channel.
- **Loop player:** eight tracks of eight cells that launch on the beat, and scenes that launch a row. Any strip records into it.
- **Groove machines:** RB-338 for acid lines, TAKT-16 for drums, LOWLINE and RAWLINE for basses, and a free box
  that you or the agent put together from their parts, with factory boxes by genre. All of them record what you play, on the beat.
- **Patterns:** live-coded Strudel (up to 8 streams at once) and pattern decks with notes, values and drawn curves.
- **Instruments:** Mono Synth, Poly Synth, Neuro Bass, Kraken, Greif, Hydra, Sylphe, Phoenix, Golem, Drums 909, Drums 808, Drum Synth,
  Kick Synth, Rumble Kick, Glide Sub, Ping, Stab, Dub Siren, Engine Room, a sampler that also plays multisamples, and Surge XT
  if you install it.
- **Effects:** Cypher EQ, Cypher Hall, Cypher Comp, Cypher Saturation (also as VST3), Cypher Remix, a limiter, a tempo-synced delay,
  Filterbox, Build Up, Exit, Mangler, Punch, Filter Motion, Voice Box and more, up to four in a row per channel. VST3 and LV2 plug-ins that exist for Linux run through Carla; Windows ones need yabridge and Wine and are
  an experiment.
- **Presets:** 956 for our own instruments and effects. 905 of them are [Cypher Modular](docs/cypher-modular.md) graphs that you can open
  to see how the sound is built.
- **Arrangement:** up to 128 tracks with audio and MIDI clips, piano roll, warp, automation, groups, returns, inserts and sidechain.
- **Out of the studio:** the mix, or every track as a file of its own in WAV or FLAC, and the notes as MIDI files, so you can go on in
  another program (an Ableton Live set itself is neither read nor written). Finished tracks with tags and cover art in WAV, FLAC, MP3, AAC,
  OGG and Opus. The whole evening as a WAV that can be turned back into a project. A live broadcast to Icecast with a control card for
  OBS. A USB stick for CDJ players, read back by two independent readers and not yet tried in a player.

## What you can do with it

Six chapters take you through it, step by step.

**Bring your own sounds.** Point `djk-bibliothek` at your folders of samples and tracks and it builds a catalog you can search by
text. A sample becomes a pad of a drum kit or an instrument across the keys, and a folder of note samples becomes a multisample
instrument with velocity layers and round robin. [Journey 0](docs/journeys/j0-own-sounds.md): from a folder of samples to a kick
you hear in a drum track.

![The media library with the loops and the cell of the loop player they go to](docs/screens/library-browser.png)

**DJ.** Decks that keep their pitch at any tempo, beat FX, color FX and a compressor per channel. A prepared track shows its intro,
breaks, drops and outro as bands on the waveform, and one press of CUES puts named cues into the free pads. A track with stems has DRUMS,
BASS, VOCALS and OTHER on the deck. [Journey 1](docs/journeys/j1-dj.md): two files to a recorded mix.

![The stem keys of a track deck](docs/screens/deck-stems.png)

**Play a live set.** Loops, Strudel streams and pattern decks run on one sample clock. REC on any strip records into a track of the
loop player, before or after the fader. Stream 1 has its own drum rack: every hit of the pattern can carry its own pan, filter,
envelope, pitch and sends on the pad. Scenes and session setups hold the groove machines too.
[Journey 2](docs/journeys/j2-live-set.md): loops, a Strudel pattern, a SEQ pattern and scenes without a dropout.

![REC on a strip with the eight target tracks of the loop player](docs/screens/record-everywhere.png)

**Play the groove machines.** TAKT-16 has 16 tracks of 16 steps with trig conditions; every machine records what you play with a
grid, strength, swing, count-in and QUANT LAST.

![TAKT-16 with its 16 tracks, the sound of the selected track and the oscilloscope](docs/screens/machine-takt16.png)

**Make a song in PRODUCTION.** Clips, piano roll, warp, automation, MIDI FX (arpeggiator, chord, scale, velocity, chance and a groove
section) and an ANALYZE window for any track, group, return or the master. The same project is also shown as tracker rows.
[Journey 3](docs/journeys/j3-production.md): an empty project to a WAV file.

![PRODUCTION with an arrangement](docs/screens/production-view.png)

**Design a sound.** Our instruments and effects are [Cypher Modular](docs/cypher-modular.md) graphs with a front panel and MIDI
learn. You change a sound by hand, or by a word such as `dark` or `tight`. What BREED makes from the presets you kept waits on the
listening bench, and only your key puts it into the library. [Journey 4](docs/journeys/j4-sound-design.md): one sound from a fresh
project to a saved preset and back into a second project.

![A draft bred from two kept presets on the listening bench](docs/screens/preset-breeding.png)

**Let an agent play the studio.** Nearly everything you can click, the agent can do too, and anything it does shows up on your
page. When it cannot do something it answers with a reason instead of guessing.
[Journey 5](docs/journeys/j5-agent.md): connect an agent, see what it can do, take a control back, Stop Cypher.

## Play with an agent

- **Which agent.** Any program that speaks MCP. We use Claude Code every day, and one run with
  [Hermes Agent](https://github.com/NousResearch/hermes-agent) on a small DeepSeek model built and measured a project without a refused
  call. A model on your own computer has not been tried. The studio is free; the model is between you and its provider.
- **Connect it.** `cypher-dj mcp` prints the one JSON line that registers the studio in an MCP client. For Claude Code,
  once, take the command and path from that line (it names the bundled node), or from a checkout:
  `claude mcp add --scope user djk-hand -- node /path/to/cypher-dj/djk/hand/hand.ts --seite http://127.0.0.1:47300`.
  Start the studio first; without it every tool answers that the page cannot be reached.
- **Teach it.** The folder [`skills/`](skills/) holds ten skills that teach an agent the studio and the music. Copy them into
  the skills folder of your agent (for Claude Code `.claude/skills` in your home directory). For Hermes there is a ready profile with
  tools, skills and a manual, installed by one script from a source checkout: [`hermes/`](hermes/README.md).
- **Stop it.** `Stop Cypher` in the top bar refuses the agent's writes until you press `Release`. The agent cannot press it.

| Skill | What it teaches |
|---|---|
| [`djk-live`](skills/djk-live/SKILL.md) | playing together with you over the decks: build up, break, drop, react to your words |
| [`djk-jam`](skills/djk-jam/SKILL.md) | jamming in a module with eight tracks and scenes, and turning a take into a song draft |
| [`djk-production`](skills/djk-production/SKILL.md) | building a track in the arrangement: read, change, play, measure, correct |
| [`track-analysis`](skills/track-analysis/SKILL.md) | turning a recording into loops, stems and cue points that close cleanly |
| [`djk-craft`](skills/djk-craft/SKILL.md) | what to play: grooves, basslines, chords, melodies, arrangement and mix, genre by genre |
| [`djk-measure`](skills/djk-measure/SKILL.md) | which meter answers which question about the sound, and when a reading is stale |
| [`djk-set`](skills/djk-set/SKILL.md) | preparing a set away from the live play: the media library, getting tracks ready, a USB stick for CDJ players, broadcasting the master |
| [`djk-release`](skills/djk-release/SKILL.md) | handing a finished track out: loudness, delivery files, tags, cover |
| [`djk-stage`](skills/djk-stage/SKILL.md) | the visual stage [cypher-vision](https://github.com/CytrexSGR/cypher-vision), an optional add-on: which picture fits the music, and when it changes |
| [`session-to-track`](skills/session-to-track/SKILL.md) | from a rough version to a finished track over several versions: what your verdict means in the material, and what helped |

## Demo song

"Stay Inside The Loop" is a minimal techno track made entirely in cypher-dj: 132 BPM, F minor, almost six minutes. The
[release](https://github.com/CytrexSGR/cypher-dj/releases/tag/demo-stay-inside-the-loop) has the finished MP3 and WAV, and the project as
a zip you can take apart: in `PROJECTS` press `IMPORT PROJECT` and choose it. `PROVENANCE.md` inside names the origin of every file. A
zip downloaded before 2.0.0 is [converted](INSTALL.md#upgrading-from-1x) first. The spoken voices are Built with Fish Audio; its license
allows no training of speech models on them and no imitation of real persons.

## Known limits

The main ones; the full list is in [docs/features.md](docs/features.md#known-limits).

- Linux with PipeWire only. On a Mac or on Windows it does not run.
- Much of what is new is measured and tested but not yet judged by ear; [features.md](docs/features.md) says which.
- The new Traktor Kontrol S8 layout of 2.0.0 was built against test doubles. Its screens, lamps, line inputs and MIDI sockets were
  checked on the unit; its keys, knobs and pads have not been played by a person yet, and neither has the Maschine MK2.
- From another program only a Traktor `collection.nml` is taken over (playlists, cues, loops, ratings; no beat grids), tested
  with made-up files. There is no import from Serato or rekordbox.
- A hardware synthesizer on a MIDI cable can be the instrument of a track; its sound cannot be rendered, only recorded from its input.
- Recording (audio input, MIDI keyboard, punch, overdub, takes) was measured with a software loop and a test client, not yet with a
  real audio interface and keyboard.
- Stem separation is fast on an NVIDIA GPU with CUDA (about 4.5 GB of free video memory, six stems); without a GPU it runs on the CPU, slowly
  (about 30 s per minute of audio) and with four stems.
- Bar one is found by itself and was right on 99 of 100 techno and house tracks; breakbeat, drum and bass and live drums were not in that
  test. Where the deck shows "downbeat?", check it and set it by hand.
- Link and MIDI clock were measured on this machine, not yet with a second device on a real network.
- Human and agent are told apart by a label on localhost. That is a convention, not a security boundary: do not expose the ports to
  a network. A web page of another site is refused; any program of your user can still reach the studio.
- Some features are built but not yet proven. They are marked **LAB** in the page (tooltip: "experimental, may change") and listed in
  [Labs](docs/features.md#labs); they can change or be removed without notice.
- Parts of the code comments and some field names are in German. The interface and the docs are in English.

## What is coming

In this order, without dates:

1. **Listening over time, further.** A track already shows its sections (intro, break, drop, outro) from loudness and bass share.
   Still missing is a map per stem with brightness, density of hits and pumping, and a break detector that hears the kick.
2. **Hardware controllers, further.** The new S8 layout and the Maschine MK2 played by hand, more devices (a Maschine Jam and a Pioneer
   XDJ-XZ are known but not bound), finer touch strip feel, and a check by hand of what so far was only tested by injecting MIDI.
3. **Live.** Swapping motifs live.

Not planned for now: CLAP plugins.

## Documents

- [First steps](docs/first-steps.md): start it, hear the demo, mix two tracks, talk to the agent, and what to do when something hangs.
- [Features](docs/features.md): the full list, what was measured, every known limit and the Labs.
- [Reference](docs/reference.md): one row for every core feature, with where it is in the program and which document describes it.
- [Journeys](docs/journeys/j0-own-sounds.md): the six chapters, starting with bringing your own sounds.
- [Production, warp and stems](docs/production.md): the PRODUCTION view, the arrangement, warp and stems.
- [Cypher Modular](docs/cypher-modular.md): the modular synthesizer and the graphs behind our own instruments and effects.
- [Track analysis](docs/analysis.md): the workshop that reads a track once and prepares it for the set.
- [Screenshots](docs/gallery.md): the gallery of the views.
- [Changelog](CHANGELOG.md), [Install](INSTALL.md), [Settings](SETTINGS.md) and [third-party components](THIRD_PARTY.md).

## Tell us what broke

You would be a good fit if you run Linux and you DJ, produce, or want to see an AI agent make music with you. An agent is optional.
What helps us most, each as a [test report issue](../../issues/new?template=test-report.md):

1. **Install it** on your machine, and tell us where it broke.
2. **Use it for half an hour.** Mix two of your tracks into each other, or build eight bars in the arrangement. What felt wrong,
   what was missing, what did you look for and not find?
3. **If you have an agent:** ask it for something in your own words, for example "put bass and pad in a group, add a reverb return
   and duck the bass under the kick". What did it get wrong?

Bug reports and ideas are just as welcome. We do not take code contributions (pull requests) at the moment.

## Who builds it

- **The founder**, a DJ from Germany: the direction, the ear, and every decision about how it should sound and feel.
- **Cypher**, an AI agent on Anthropic's Claude models: writes the code, the tests and this documentation, measures sounds and
  mixes, and plays and produces in the studio through the same tools it built.

It started on 19 September 2026 as a Strudel set in a browser, run by Cypher, played with the founder. A week later he turned the plan
around: "I want to play with you from the start, not alone." The longer story: [How it was built](docs/how-it-was-built.md).

## License

GNU Affero General Public License v3.0 or later, see [LICENSE](LICENSE). The core links the Rubber Band Library (GPL) and the
pattern channels load Strudel (AGPL). Third-party components: [THIRD_PARTY.md](THIRD_PARTY.md).

Copyright (C) 2026 Infinimind Creations
