# Cypher Modular

A modular synthesizer, written in Rust (`djk/instruments/modular_dsp`) and built as a VST3 plugin with nih-plug
(`djk/instruments/modular`). It plays on the melody channel, and the core can also load a graph itself, so it sits in
other places too: on the bass channel, on five extra pattern streams, on production instrument tracks and as an effect
on DJ channels and send returns (see "Where a graph can sit"). Its patch is not a preset file of knob positions but a graph: building blocks and
the wires between them, in JSON.

![A Cypher Modular instrument on a DJ channel with its knobs](screens/instrument-knobs.png)

## Install and run

```sh
djk/instruments/install.sh baukasten
djk/start/djk-instrumente --melodie baukasten
```

The host reads the patch from `~/.config/cypherdj/baukasten-melodie.json` each time it starts. Without that file it
plays the built-in `saege-ladder` patch; a broken file also falls back to it and logs `graph rejected, playing built-in`.

## A patch

The smallest example, `demos/saege-ladder.json`: a sawtooth through a ladder filter, shaped by an envelope.

```json
{
  "format": "baukasten/2",
  "name": "saege-ladder",
  "stimmen": 8,
  "knoten": [
    {"id": "note", "art": "note"},
    {"id": "osz", "art": "saege"},
    {"id": "filter", "art": "ladder"},
    {"id": "env", "art": "adsr", "a": 0.005, "d": 0.4, "s": 0.6, "r": 0.3},
    {"id": "vca", "art": "mul"},
    {"id": "aus", "art": "ausgang"}
  ],
  "kanten": [
    {"von": "note.hz", "nach": "osz.hz"},
    {"von": "osz.aus", "nach": "filter.x"},
    {"von": "note.gate", "nach": "env.gate"},
    {"von": "filter.aus", "nach": "vca.a"},
    {"von": "env.aus", "nach": "vca.b"},
    {"von": "vca.aus", "nach": "aus.x"}
  ]
}
```

(Shortened; the file in the repository also sets cutoff, resonance and levels.) The field names are German, like the
code: `knoten` are nodes, `kanten` are wires, `art` is the block type, `stimmen` the number of voices, `von` and
`nach` are from and to. The format tag is `baukasten/1`, `/2` or `/3`; older files keep loading. `/2` adds `makros` and the knob names `regler_namen` (see "Knobs"), `/3` adds the `modulation` list (see "Modulation matrix").

## The blocks

| Group | Blocks (`art`) |
|---|---|
| Notes and control | `note` (hz, gate, velocity, trigger), `konst`, `regler` (one of the knobs, mapped to a range, with an optional start value `vorgabe` and centre value `mitte`), `transponiere`, `glatt` (smoothing) |
| Oscillators and noise | `saege`, `puls`, `dreieck`, `sinus`, `rauschen`; the saw, pulse and triangle also take a band-limited hard sync input and output (`hart`), `schwarm` (unison of up to seven band-limited saws with stereo spread, per voice), `subpumpe` (diode-pump sub oscillator, an octave divider) |
| Sound sources | `trommeln` (a drum kit in one block: the note picks the drum), `wavetable` (band-limited tables with up to seven detuned copies in one voice), `fm` (six operators, 48 algorithms: sixteen of our own routings and the 32 classic DX7 routings; one envelope, one feedback amount and optionally a fixed frequency per operator, key scaling, three drawn operator waveforms next to the sine, and an optional 2x oversampling path), `granular` (grains of a generated source, of the block's own input or of a sample file; the file is read from a lower-resolution copy when it is moved up, so there is no aliasing; with `shadow` 1 a second ring records on while the first is frozen), `resonator` (a modal bank of up to 32 modes per voice), `saite` (a digital waveguide string), `metall` (metallic oscillator bank for hi-hats and cymbals), `phoenix` (resynthesis: a held note moves through a file of partials that an analysis made, with a tilt of the overtones, a spread, a morph between two sounds and a noise part per voice), `takt` (the sample voice of the groove machines in one block; it renders bit for bit like the graph it replaces and costs less processor time), `sampler` (plays a sample file), `paula` (a bank of up to 32 sample slots with latched slot, start and direction, in the manner of an Amiga voice), `lfsr` (console-style shift-register noise, long or short register), `notenwahl` (the note picks one of eight pads: the index for a selector, so a kit of Cypher Modular sounds is one graph) |
| Filters and shaping | `ladder`, `svf`, `allpass` (first or second order phase rotator), `schieber` (frequency shifter: every partial moves by the same number of Hz), `kreuz` (Linkwitz-Riley crossover with two or three bands), `saett` (saturation), `roehre` (one triode stage), `krume` (bit and sample rate reduction), `ms20` (low-pass and high-pass with saturating feedback), `sem` (12 dB state-variable filter that morphs from low-pass through notch to high-pass, plus a band-pass output), `diode` (diode-ladder low-pass), `kamm` (tuned feedback comb filter), `formant` (vowel filter of five parallel band-passes), `falter` (wavefolder with antialiasing and 2x oversampling), `labor` (Cypher Labor, see below), `lpg` (low-pass gate: a filter and amplifier opened by a model of a vactrol, fast to open and slow to close), `stromsvf` (current-controlled state-variable filter of the LOWLINE voice, low-pass or band-pass, up to 4x oversampling), `klemme` (input clamp before the gain, crossfaded with the dry input), `dreiband` (three-band drive, one stereo sum point like `komp`) |
| Modulation | `adsr`, `lfo`, `mseg` (multi-stage envelope, up to eight stages with curves, a sustain stage and a loop), `sh` (sample and hold, clocked by a trigger, in beats or in Hz), `folger` (envelope follower), `drift` (per-voice analog drift), `jitter` (1/f pitch and level drift in cents and dB, per voice), `chaos` (a Lorenz or Roessler attractor as a never-repeating LFO with two outputs), `funktion` (a dual-slope function generator: envelope, slew limiter, LFO and audio oscillator in one block), `rchuelle` (RC envelope with legato detection: ASR for the amplifier or decay only for the filter), `akzentkreis` (accent circuit of a bass voice: main envelope, sweep capacitor, accent pulse, timed gate and slide) |
| Arithmetic | `mul`, `add` |
| Effects | `chorus`, `phaser`, `hall` (reverb), `delay`, `faltung` (convolution with an impulse response file, no added latency), `vocoder` (11-band channel vocoder), `tonhoehe` (real-time pitch shifter with windowed read heads; the dry path is delayed by half a window), `eq` (four band equaliser, see below), `fdn` (open feedback delay network reverb with eight modulated lines, decay time, size, damping and freeze, no added latency), `rueckwaerts` (reverse delay: two backward read heads under raised-cosine windows, with feedback), `multitap` (tapped delay with up to 64 taps and a spread and taper control), `feder` (spring reverb tank with up to three dispersive springs), `remix` (beat-synchronous remix station, see Cypher Remix below), `mangler` (beat-locked capture buffer: half time, repeat, reverse, tape stop and start, gate, see Mangler below), `buildup` (one switch that builds to a drop on the bar grid, see Build Up below) |
| Dynamics | `limiter`, `gate`, `komp`, `kennlinie` (signed dynamics curve: compression, flat level, reversal or expansion by one Function control, bit-exact at 0), `dichte` (one-knob three-band compressor, one stereo sum point like `komp`) |
| Effects | `chorus`, `phaser`, `hall` (reverb), `delay`, `faltung` (convolution with an impulse response file, no added latency), `vocoder` (11-band channel vocoder), `tonhoehe` (real-time pitch shifter with windowed read heads; the dry path is delayed by half a window), `eq` (four band equaliser, see below), `fdn` (open feedback delay network reverb with eight modulated lines, decay time, size, damping and freeze, no added latency), `rueckwaerts` (reverse delay: two backward read heads under raised-cosine windows, with feedback), `multitap` (tapped delay with up to 64 taps and a spread and taper control), `feder` (spring reverb tank with up to three dispersive springs), `remix` (beat-synchronous remix station, see Cypher Remix below) |
| Dynamics | `limiter`, `gate`, `komp` (a compressor; with `match` 1 it instead keeps its signal at the level of the key: it turns down, lifts up to `boost` dB and can hold the reference or the gain), `kennlinie` (signed dynamics curve: compression, flat level, reversal or expansion by one Function control, bit-exact at 0), `dichte` (one-knob three-band compressor, one stereo sum point like `komp`) |
| Stereo | `pan` (pan and width per voice, bit-exact at centre and width 1) |
| Wiring | `ausgang` (output), `eingang` (input, for effect graphs), `leitung` (a feedback path that can be wired freely), `wahl` (a selector over up to eight inputs, with a crossfade), `matrix` (a 16 by 16 pin matrix that routes sixteen sources to sixteen destinations, with two weight sets and a morph between them) |

The `sampler` block also has a zone mode, used by the multisample instruments of the STUDIO view: a table of up to 1024
zones over one memory-mapped sample pack of up to 2 GiB. A zone has a key range, a velocity range, a root note, gain
and pan, an optional sustain loop with a cross-faded wrap, and may be a release sample that plays on two outputs of its
own when the key is let go. Several zones for the same key and velocity alternate (round robin).

The `sampler` block plays a sample file of up to 60 seconds. Its slice mode, used by the Sampler of the STUDIO view, takes
a slice table `grenzen` (2 to 65 frame positions, so 1 to 64 slices of any length) and `noten_wahl` 1, in which the note
picks the slice: notes 0 to 63 play slices 0 to 63 forward, notes 64 to 127 play the same slice reversed, exact to the
sample. The read speed is `tempo` times two to the power of `halb` over twelve; both are inputs (`tempo` a factor, default
1; `halb` in semitones, default 0) and are taken at the start of each hit. A third input, `ausklang` (milliseconds,
default 5), is the release when the key goes up before the slice ends. Without these keys the block behaves as before.

A `regler` node can also carry `rastet` 1. That knob does not glide: it takes its value at once, and for an instrument
track a lane or envelope on it is read at the beat of each note, so every hit gets the value of its own step. The slice
device uses it for SPEED and PITCH.

The `eq` block is a four band equaliser for effect graphs. Each band has a type (off, bell, low shelf, high shelf, notch, high-pass, low-pass), a
frequency, a gain and a Q; the frequency, gain and Q of every band are inputs (`f1`..`f4`, `g1`..`g4`, `q1`..`q4`) and can be modulated, the type `t1`..`t4` and
the cut slope `s1`..`s4` (12 to 48 dB per octave, for high-pass and low-pass) are fixed values. It uses the band engine of the channel EQ, runs at the host
rate and adds no latency. Like `komp` and `limiter` it is one stereo sum point: the voices are added and left and right go through the same four bands. The
devices Cypher EQ 4 (four bands, twelve knobs) and Cypher Desk EQ (low boost and cut, high boost, high cut) are built on it.

That makes 83 block types. The graph is checked when it loads and runs in a fixed order. Feedback is only allowed through
a wire marked `"verzoegerung": 1` or through `leitung`. Up to 32 voices run side by side (a graph that asks for 1 to 16
voices keeps the narrow program, one that asks for 17 to 32 runs as a wide one); the audio callback does not allocate.

## Knobs

Each patch can use up to 64 knobs (`Knob 1` to `Knob 64`, values 0 to 1) and name them in `regler_namen`
(format `baukasten/2`). A `regler` node reads one of them and maps it
to a range, linear or logarithmic. On the page they appear in the INSTRUMENTS tab of the bottom panel of the DJ view, as sliders on the instrument's card or, when the graph has a plate, as its front panel (see "Front panels"); the agent turns them through the same route (`/klang`). A `regler` node can carry a start value `vorgabe`
(the knob position a graph starts at, 0 to 1, default 0.5) and a centre value `mitte` (the value at knob position 0.5),
so a new knob can begin at "off" while older projects and presets keep their sound. The VST3 plug-in exposes 64 knob
parameters.

A graph may also carry `anfang`, a map of knob name to position (`"anfang": {"Velocity": 1}`). The page applies it once, when
a person or the agent puts the graph fresh onto a channel, a SEQ, a groove machine or a track. A factory box, a starting
set, anything saved (a scene, a machine, a setup, a project) and a preset never apply it: there a knob without a stored value stays at its `vorgabe`. The engine ignores the field while it
renders (it only notes which knob came late, so that its steps can rest at 0), and the VST3 plug-in ignores it.

**Velocity.** Instruments you load from now on follow the velocity; what you saved sounds as it did; the knob is called
`Velocity`. It is the last knob of the instrument graphs that had no velocity answer of their own. At 100 % velocity 40 is
about 12 dB softer than velocity 100, and percussion, plucks and basses are a little darker when soft. Velocity 127 is up to
2 dB louder than 100, held under the peak bound of the level rule (-3 dBFS at velocity 127): a graph that already sits at the
bound plays 127 as loud as 100. At 0 % (the `vorgabe`) the graph renders what it rendered before the knob existed, sample for
sample, and the engine does not compute the nodes of the law at all. Instruments with a velocity knob or an accent of their own
keep theirs.

## Modulation matrix (format `baukasten/3`)

A graph of format `baukasten/3` may carry an optional `modulation` list. Each slot routes a source to one input of a
block without drawing a wire. Formats 1 to 3 load; a graph without `modulation` renders bit for bit as before.

```json
"modulation": [
  {"quelle": "wobble.aus", "ziel": "filter.cutoff", "tiefe": 0.3, "via": "note.velocity", "via_tiefe": 0.8, "glatt": 8}
]
```

| Field | Meaning |
|---|---|
| `quelle` | `block.port`, `regler:k1` to `regler:k64`, `takt:<beats>` (a bar-locked LFO from the host beat, e.g. `takt:1` or `takt:4:saege`), `note.velocity`, `note.gate` or `note.hz` |
| `ziel` | `block.port` of a modulatable input (list below) |
| `tiefe` | depth, -1 to 1; at depth 1 the source swing covers the target's full modulation range |
| `polaritaet` | `bipolar` (default), `unipolar` or `invertiert` |
| `via` / `via_tiefe` | a second source that scales the depth (0 to 1, default 1) |
| `kurve` | `linear` (default), `exp`, `log` or `s` |
| `glatt` | one-pole smoothing of the slot depth in ms, 0 to 100 |
| `ebene` | `stimme` (per voice, default) or `szene` (one value for all voices, read from voice 0) |
| `rate` | `block` (default: evaluated every 32 samples, linear ramp) or `audio` (every sample; pitch, phase and FM targets only) |
| `bypass` | 1 skips the slot |

The result is base value plus the sum of all slot offsets, clamped to the target's range. Semitone, octave and dB targets
move multiplicatively, linear targets additively. NaN and infinity from a source count as 0. A voice source on a scene
target is a load error. Every error names the slot index, the field and the reason.

Modulatable inputs:

- Filter cutoff (`ladder`, `svf`, `sem`, `ms20`, `diode`): plus or minus 60 semitones, 5 to 22000 Hz. `reso`: 0 to 1.
  `antrieb` (`diode`, `saett`, `ms20`): plus or minus 24 dB.
- Oscillator pitch `hz` (`saege`, `puls`, `dreieck`, `sinus`, `wavetable`): plus or minus 24 semitones, audio rate allowed.
  `sinus.fm`, `wavetable.pm` and `fm.index`: audio rate allowed.
  `fm.rueck` and the operator ports `fm.o1_verh` to `o6_verh` (plus or minus 2 octaves), `_fein` (plus or minus 100 cent), `_pegel` and `_rueck` (0 to 1) are
  targets too; the algorithm choice `algo` is a switch and not.
- `mul.a`, `mul.b`: plus or minus 24 dB. `puls.pwm`: plus or minus 1. `wavetable.pos`, `warp`, `breite`, `granular.pos`: 0 to 1.
- `lfo.rate` and `chaos.rate`: plus or minus 4 octaves. `adsr.a`, `d`, `r`: plus or minus 4 octaves, `adsr.s`: 0 to 1.
- FX `mix` (`kamm`, `formant` per voice; `chorus`, `hall`, `delay`, `phaser`, `vocoder`, `faltung` scene only): 0 to 1.
- `tonhoehe.st` (plus or minus 24 semitones), `tonhoehe.cent` (plus or minus 100 cent), `tonhoehe.mix`: 0 to 1.
- `eq` bands (scene only, one stereo sum point): `f1` to `f4` plus or minus 60 semitones, 10 to 22000 Hz; `g1` to `g4` plus or minus 24 dB; `q1` to `q4` plus or minus 3 octaves, 0.1 to 18.

### Editing the matrix in the device panel

On a Baukasten track the title bar of the device panel has a **MOD** button. It opens a table under the front plate with
one row per slot: source, target, depth (slider and number, -1 to 1), polarity, via and via depth, curve, level, rate,
glide, bypass and delete. **+ SLOT** adds a row, up to 64. Ports that a knob feeds show the knob's name (for example
"Resonance"); every other port shows `block.port`. The choices come from the graph, so only targets the engine accepts
are offered.

The badge next to the table title says whose list is playing. **factory** means the track plays the list stored in the
graph file; the first change copies it into the track and the badge turns to **track**. **RESET TO FACTORY** removes
the track's own list again, so the graph file's list plays. A slider sends its value when it is released. Each edit is
one change of the track's device, so Undo takes back exactly one step. If the server refuses an edit, the reason
appears under the row.

A knob that is a modulation target carries a small counter badge. Clicking it lists the slots that move this knob, with
an editable depth. A ring around the knob shows how far the modulation can move it (read only, in the device colour).
Dragging a source onto a knob is not possible.

Pitch bend and the mod wheel reach the note block (`note.hz` is bent, `note.mod` carries the wheel 0..1); aftertouch is not a source yet.

## Front panels

Each graph can ship a front panel (a plate) next to it: a JSON file that binds controls to knobs with real units,
selectors with waveform symbols, and envelope, LFO shape and filter curve displays. A graph without one gets an
automatic panel. The plate opens enlarged on a device page, with an oscilloscope and stereo picture of its sound and the measured spectrum behind the filter curve, and a preset picker
(PRESET) and a save button sit in its header. Presets can also be dragged from the PRESETS tab of the browser onto a track.

A switch can be a key: `"big": true` draws it over the whole width of its section, finger size, with the same behaviour as any
switch (`hold` included). With `"run": {"length": "<selector id>"}` the key also shows the run of its device, and while
nothing runs it shows the chosen length in bars under its label (the selector's options are numbers of bars). The studio knows a
run for Build Up on an effect-chain slot; wherever no run is known the control is simply a big key.

![Device page of Mono Synth: oscillators, mixer, filter with its response curve, tuning, envelopes, LFO and voice](screens/device-page-mono-synth.png)

## Instruments built from the blocks

Entries that say "Built and measured" were checked for function and cost on synthetic signals; a listener has not judged them yet.

- **Engine Room** (`engine-room`), eight presets: a dark machine hall on one held key, in time with the studio. A motor hum
  on the note, relay ticks on the sixteenth grid, steam and far metal by chance, one large room and a Distance knob. Low end only
  with its own Sub knob. Built and measured, not yet heard by a person.
- **Dub Siren** (`dub-siren`), twelve presets: the sound system box. One key is one shot: an oscillator whose pitch wails in five
  shapes, a fall on release, modes siren, zap, horn stab and noise crash, drive, a tape echo whose feedback goes to the edge and a
  spring. Built and measured, not yet heard by a person.
- **Glide Sub** (`glide-sub`), ten presets: the long tuned bass drum as a bass. A sine that drops onto the note with a click, Hold
  and Length, with Glide up (it starts at 0) a slide while you hold the new note (no drop, no click), drive mixed in above the note so the sub stays
  clean, a second harmonic. The first eight knobs are Drop, Click, Length, Glide, Drive, Harmonics, Tone, Level. Built and measured,
  not heard yet.
- **Mono Synth** (`synth-mono`): two oscillators with hard sync, a sub, noise, five switchable filters, filter and
  amplifier envelopes, a modulation envelope, two LFOs (the second with tempo sync and a choice of target), glide,
  velocity depth, tuning, drift, a Lorenz chaos LFO (rate, to cutoff, to oscillator 2 pitch), a clean sub that skips filters and
  effects, and chorus, delay and reverb.
- **Poly Synth** (`synth-poly`): eight voices, a unison stack of up to seven saws, a second oscillator, three filters,
  a modulation envelope, two LFOs, glide, velocity depth, tuning, drift, a chorus, wave position, warp, stack, phase modulation and a chaos source.
- **Greif** (`synth-greif`): a hybrid wavetable synth with eight voices. Three wavetable oscillators, each with a table of its
  own that travels through 20 to 24 timbres (analog to digital, vocal, bell and organ), bend each other's phase, can be warped
  (bend, asymmetric, sync) and unison-stacked; a clean sub that skips filters and effects, noise, two filters with a drive between
  them, an envelope, a triangle LFO and a Lorenz chaos source for slow movement, and chorus, frequency shifter and delay. 15
  factory presets.
- **Kraken** (`synth-kraken`): a semi-modular synth with four voices. An East half with two oscillators, ring modulation, noise,
  a sine modulator and four switchable filters (ladder, SEM, MS-20, diode), a West half with a sine, a wavefolder and a low-pass
  gate, two function generators, feedback from the output, two LFOs and a chaos source, delay and reverb. A 16 by 16 patch field
  (`matrix`) routes the sources to the destinations, with default pins and a morph to a second pin set; the cabinet view draws
  it as jacks and cables. 17 factory presets.
- **Stab** (`stab`): one key, pad or step plays a whole chord with the short character of a sampled stab. Nine chord types on one
  knob (min, min7, min9, sus4, sus2, maj7, fifth, stacked fourths, octave), inversion, spread and a parallel shift; saw, pulse and
  organ waves; a resonant low-pass with its own decay, pitch drop, drive, a grit stage with fewer bits and a lower rate, a tempo
  echo and a spring that close completely. Chord, inversion and spread are latched, so each step of a sequencer can set them.
  Six voices, 14 factory presets. Built and measured; no listener has judged it yet.
- **Neuro Bass** (`synth-neuro`): three detuned copies bent by FM, ring modulation and a wavefolder, seven switchable
  filters, a tempo-synced second LFO, sample and hold, a second oscillator, key follow, warp, stack, phase modulation, chaos, drift, delay and reverb.
- **Ping** (`ping`): a struck voice with a low-pass gate. Two sines in FM and a wave folder, a low body sine and a click on the
  strike run into a gate that behaves like a vactrol: brightness and loudness fall together. Open holds the gate while the key is
  down, Drift changes every hit a little, Space sends into a tempo echo and a small room. Four voices, 10 factory presets. Built
  and measured; no listener has judged it yet.
- **Hydra** (`synth-hydra`): a six-operator FM synth with eight voices, built on the `fm` block: 48 algorithms, a global feedback knob, a decay, sustain and release envelope on
  every operator, a fixed frequency on operators 1 to 5 and feedback on operators 1 to 4 (each as a knob), a stereo stage and seven modulation slots. 31
  factory presets. The `fm` block can also draw operator waveforms and scale by key, but those are graph values without a knob and no preset uses them. Built
  and measured; heard by the founder on 2026-12-06.
- **Sylphe** (`synth-sylphe`): a granular instrument with eight voices that can play its grains from a sample file (the starter sample is a
  short orchestral hit), the vowel wavetable or noise. Grain window, jitter per axis, a grain budget, and an output stage that removes DC
  and keeps the bass below 150 Hz mono. Twelve factory presets. The source is a file of the sample folder; there is no live input. Built and
  measured; heard by the founder on 2026-12-06.
- **Phoenix** (`synth-phoenix`): resynthesis. A sound analysed into partials plays on the keys, frozen at one moment or running as recorded,
  with a tilt, a spread of the overtones, a morph from one sound to a second one and a noise part. Sixteen knobs, five presets, four
  factory sounds made from our own instruments. In the cut view of STUDIO the `PHOENIX` button analyses your own cut into a partial file
  and builds a device of the same kind from it. Built and measured; the shipped sounds were heard by the founder on 2026-12-06 (the frozen
  sound was retuned and darkened afterwards).
- **Golem** (`synth-golem`): a physical-modelling instrument with twelve voices: eight objects (guitar string, harp string, bar, marimba, tuned bell, glass, membrane, plate)
  plucked, struck, bowed or blown, plus a coupled body. It uses the `saite` and `resonator` blocks; the bow and the breath are filtered saw and noise,
  not a friction or reed model. 25 factory presets. Built and measured; the first fifteen were played and kept by the owner in the listening bench 2026-12-16.
- **TAKT voice** (`takt-stimme`): the sample voice of the TAKT-16 groove machine, one track per voice, with a one-shot, a grid and a slice
  mode, a bit reducer, overdrive, a sample rate reducer and six filter types.
- **Drums 909 and Drums 808** (`drums-909`, `drums-808`): two drum machines built on the `trommeln` block.
- **Drum Synth** (`drum-synth`): a kit of eight pads (kick, rim, snare, clap, low tom, closed hat, open hat, cymbal); every pad is a
  drum recipe of Cypher Modular with its own knobs, selected by the played note (`notenwahl` into a selector).
- **Filterbox** (`fx-filterbox`): an effect with six filter models and three modulation sources.
- **Cypher EQ 4 and Cypher Desk EQ** (`fx-eq4`, `fx-eq-pult`): the two equalisers built on the `eq` block, four presets each.
- **Cypher MicroPitch, Harmonizer and Shimmer** (`fx-micropitch`, `fx-harmonizer`, `fx-shimmer`): three effects on the `tonhoehe` block
  (a thickener, a harmonizer and a shimmer), three presets each. MicroPitch adds latency and delays its dry path by the same amount; in Harmonizer and Shimmer the dry part of the Mix is not delayed, and the latency sits on the shifted voice (Shimmer: inside the loop only).
- **Six more effects**, two presets each: Cypher FDN (`fx-fdn`, the `fdn` reverb), Cypher MultiTap (`fx-multitap`, up to 64 taps),
  Cypher Spring Tank (`fx-federtank`), Cypher Width (`fx-breite`, the `pan` block), Cypher Waveshaper (`fx-kennlinie`, a
  dynamics curve from compression to expansion) and Cypher Reverse (`fx-rueckwaerts`). Built and measured for cost.
- **Thirty more effects** (2026-12-05), three presets each, built from the blocks above with full control sets (6 to 61 knobs):
  - equalisers and utilities: Four Band EQ (`fx-eq-para`), Notch Set (`fx-eq-kerb`), Time Align (`fx-zeitausgleich`), Dynamics
    Reverser (`fx-dynamik-wende`, compression through to expansion and reversed dynamics), Drive Stage (`fx-zerrstufe`);
  - modulation: Classic Phaser (`fx-phaser-klassik`), Classic Flanger (`fx-flanger-klassik`), Triple Chorus (`fx-chor-drei`),
    Tremolo FM (`fx-tremolo-fm`), Rotor (`fx-rotor`, two rotating systems);
  - channel strips and delays: Channel Strip (`fx-kanalzug`), Channel Strip XL (`fx-kanalzug-gross`), Taps (`fx-taps`),
    Filter Voices (`fx-filterstimmen`);
  - pitch: Raw Shifter and Raw Shifter Dual (`fx-pitch-roh`, `fx-pitch-roh-dual`, no splice search, with its glitch), Smooth
    Shifter and Smooth Shifter Dual (`fx-pitch-glatt`, `fx-pitch-glatt-dual`), Fine Pitch (`fx-feinpitch`), Reverse Shards
    (`fx-rueck-pitch`), Diatonic Eight and Diatonic Four (`fx-diatonik-acht`, `fx-diatonik-vier`: the intervals follow a key and
    scale set by hand, there is no pitch detection), Patch Bench (`fx-werkbank`);
  - reverbs: Vast (`fx-hall-weit`), Stereo Room (`fx-hall-stereoraum`), Nine Rooms (`fx-hall-typen`), Three Mic Room
    (`fx-drei-mikro`), Torn Hall (`fx-hall-zerr`), Shimmer Hall (`fx-hall-schimmer`), Spring Lab (`fx-feder-physik`).
  Their start values live in the panel (an effect graph carries no start values of its own), and the page server reads them: a device
  starts as designed wherever it is loaded, on the page, by a tool or as a new insert stage of a project. A value you give in the same
  request wins, and a stage that is already stored keeps its values. The bare middle position (every knob at 0.5) exists only for a graph
  loaded with `vorgaben: false`.
  Ranges are chosen, not measured against any hardware. Built and measured for function and cost. Heard by the founder on 2026-12-06: Nine
  Rooms, Shimmer Hall, Diatonic Eight, Rotor, Triple Chorus, Torn Hall and Taps; the other 23 were played and kept in the listening bench 2026-12-16 (three presets each). Cost measured per
  device at 48 kHz on an idle machine, one core: from under 1 percent of one core (Four Band EQ, Time Align) to about 18 percent for the largest, Diatonic Eight (17.9 to 18.8 percent; Nine Rooms,
  Smooth Shifter Dual and Channel Strip XL are at about 14 percent).
  As an insert stage of a project a device costs that only while it has something to do: a stage with silence at its input, silence at
  its output and nothing left in its delay memories rests and is not computed. It waits at least two seconds and at least as long as its
  longest delay memory plus one second (Diatonic Eight 3.7 seconds, the longest hall 11.9 seconds), wakes on the first sample that arrives,
  and its LFOs, envelopes and smoothers stand where they would stand had it run. 59 of the 76 effect devices can rest; a device with a
  convolution, a resonator, a free-running source of its own or a loop that sustains itself is computed all the time, as before. Render,
  freeze, resample and export compute every block. `CYPHERDJ_INSERT_RUHE=0` in the environment of the core turns the rest off.
- **Rumble Kick** (`rumble-kick`), eleven presets: a kick that brings its own tail. Two-stage pitch drop, noise click, mid tok, two
  saturators around a mid EQ, a clean sine sub under the driven top, `Tone` from dull to biting. The tail is a short room fed by the kick,
  mono, low-passed and driven, shaped to the beat (flat, three sixteenths, offbeat, gallop) and ducked by the kick. `Follow note` plays
  kick lines: notes above C#2 fold down by octaves, so every note stays a kick. 24 knobs; the first eight are Tune, Decay, Drive, Tone,
  Rumble, Rumble tone, Rhythm, Punch. Built and measured, not heard yet.
- **Rumble** (`fx-rumble`), six presets: the same tail as an insert for a kick that already plays, from a machine, a sample or a record.
  The tail follows the level of the kick. `Rumble` at 0 passes the input bit for bit. Built and measured, not heard yet.
- **Press** (`fx-press`), five presets: `Press` drives, compresses, bites, widens and pumps everything above `Low cut` while the level
  stays about where it was; below `Low cut` nothing happens. Character Tape, Fold or Crush. Built and measured, not heard yet.
- **Shift Echo** (`fx-shift-echo`), eight presets: a tempo echo with a frequency shifter inside the loop, so the repeats climb or
  sink without end or turn metallic, with a ring modulator branch, low and high cut, drive, ducking and a mono low end. Built and
  measured, not yet heard by a person.
- **Tape Dub** (`fx-tape-dub`), six presets: a three head tape echo with wow, saturation, a Send that closes for dub throws, Feedback
  up to the edge and a three spring tank behind it, in one device. Built and measured, not yet heard by a person.
- **Chaos Filter** (`fx-filter-chaos`, 2026-12-08), three presets: the 24 dB low pass of Filter Wobble, but its cutoff is moved by the
  Lorenz attractor of the `chaos` block instead of an LFO, so the sweep never repeats. Knobs: Rate, Depth (semitones), Cutoff, Resonance,
  Mix and Stereo (the two sides can follow different curves of the attractor). At Depth 0 it is the plain static filter. Rate is free, not
  locked to the beat. Built and measured; its three presets were played and kept in the listening bench 2026-12-16.
- **Filter Motion** (`fx-filter-motion`), ten presets: a filter (24 dB ladder, diode ladder, state-variable low pass or band pass) and a
  gate that follow a pattern of up to 16 bars you draw on the panel, locked to the studio clock: steps of 1/8, 1/16 or 1/16 triplet, a
  pattern of 3 to 16 steps (three against four), glide, resonance and drive. A **ride** opens the filter over 4 to 64 bars from the next
  bar line, stays open, and closes at once when switched off; or it repeats, locked to bar one. The sixteen steps are knobs like any
  other (on a Maschine MK2 pages three and four, where the effect sits on place C, place D or the remix bus). Built and measured, not yet
  heard by a person.
- **Pump** (`fx-pump`), six presets: volume that dips on a beat grid and comes back, without a kick to listen to: depth, a rate from 1/16
  to one bar (dotted and triplet too), a curve from soft to hard, hold, offset, and all of the signal or only below or above a crossover.
  Built and measured, not yet heard by a person.
- **Voice Box** (`fx-voice-box`, 2026-12-23), ten presets: a microphone, a voice clip, a stem or a voice pad becomes part of the
  track. The consonants keep their own path (1.3 to 7.5 kHz) so the words stay readable; Robot moves from your own voice to the 11-band
  vocoder on an internal carrier (saws at the Root note and an octave above, noise, a chord if wanted); a pitch shadow 12, 7 or 5
  semitones below; dirt and a band that narrows towards a telephone; a tempo echo whose band narrows with each repeat and that the
  spring lever Throw feeds while you hold it; hall; a pump on every beat. A gate keeps the room of an open microphone out; a leveller
  and a limiter at -8 dBFS keep a voice from getting far too loud whatever comes in. First eight knobs: Robot, Root, Shadow, Dirt, Echo,
  Space, Pump, Level. It goes on any strip (a microphone on an input place), on the loop player or on one of its tracks (voice pads).
  Built and measured with synthetic speech; no person has heard it yet.
- **Grain Cloud** (`fx-grain-cloud`), eight presets: the `granular` block on the input. It records the running signal all the time; Freeze
  holds what you press on (the recording runs on for 0.12 s), at the level the input was running (`komp` with `match`), and Smear plays
  the cloud while the track runs. Grain size, density, position, spray, pitch in octaves and
  fifths, reverse share, stereo, feedback, hall and tone; a released freeze fades out and the input is back bit for bit. No latency. The
  `granular` block got a `reverse` input for it, and freezing or releasing no longer steps. Built and measured; not heard yet.
- **Chord Resonator** (`fx-chord-resonator`), eight presets: five tuned resonators that make percussion, noise or a loop sing a chord.
  Root, chord (eight types, steppable), inversion, spread, decay, brightness, a blend from strings to bells, excitation high-pass,
  movement and ducking by the input. Root and octave are rounded to whole semitones in the graph, so no knob position is out of tune.
  Built from `kamm` and `resonator` blocks with a level keeper (`komp` with `match`) and a peak limit; below 120 Hz the input passes
  unchanged; no latency. Built and measured; not heard yet.
- **Cypher Labor** (`labor`, `fx-labor`): a two-channel feedback processor in one block: a model of a one-bit
  delay chip, a resonant filter whose resonance depends on the level, clipping, channel and cross feedback and one
  modulator, run sample by sample at twice the base rate. As an instrument a note pings both filters (key tracking,
  note gate, width); as an effect the left side runs through channel 1 and the right through channel 2. It is a labs
  feature (experimental, may change) and ships with five factory presets (drone, howl, kick, ping-pong, spring reverb),
  measured by render; played and kept by the owner in the listening bench 2026-12-16 (three instrument and two effect presets).
- **Cypher Remix** (`remix`, `fx-remix`): a beat-synchronous remix station in one block, after the public signal flow
  of a class of DJ remix hardware (no code, samples or presets of any device). Four sections: SCENE (one bipolar
  control: to the right five build-up effects, BPF echo, echo, noise, spiral up, reverb up; to the left five
  break-down effects, HPF echo, crush echo, LPF echo, spiral down, reverb down; a pump that ducks the effect on the
  beat), ISOLATE (three bands with cut/add, trans/roll, isolator and gate), PAD (a touch field in the beat grid that
  rolls the input or plays four synthesized drum voices, with an overdub pattern) and RELEASE (a lever that ends the
  sound with a brake, an echo or a back spin and returns to the original when let go). It loads neutral: with every
  section off it passes its input bit for bit, adds no latency and costs about 38 microseconds per block of 128
  samples. The FX3 unit of the mixer opens a Remix window with a lever and a touch field. Tested on synthetic signals and
  in one demonstration session; the curves are the model's own choices.
- **Punch** (`fx-punch`): the Mangler's counterpart for tone and space, built from existing blocks: eight held buttons (low
  cut, high cut, phone, crush, metal, wash, throw, smash) with the knobs Freq, Amount, Echo time, Feedback, Room and Mix behind
  them. A button acts while it is down with a 6 ms fade either way; echo and room ring on after the release. With nothing held
  the output is the input bit for bit, no latency. Six presets. Measured by render; not yet judged by a listener.
- **Mangler** (`mangler`, `fx-mangler`): half time, stutter, reverse and tape stop under one hand, on any channel. It keeps
  the last bars of what comes in and plays them back on the beat grid: **Half** (the beat at half speed, a new window every
  1/8 to 2 bars, each keeping its own first hit), **Repeat** (the hit under your finger again and again, 1/64 to 1/4 note,
  with a pitch step per repeat, decay and a speed-up that halves the note again and again for a snare rush), **Reverse**
  (what was just heard, backwards, up to one bar), **Stop** and **Start** (a tape winding down or up over 1/8 to 2 bars)
  and **Gate**. Two ways to play it: **hold** one of the six buttons (learn it to a pad: it runs only while your finger
  stays, and on release the dry beat is back on the grid without a click; press up to half a sixteenth early or late and it
  still lands on it), or let the **Pattern** play: factory lanes or sixteen steps of your own over 1, 2, 4 or 8 bars, drawn
  in a matrix (click a cell, drag to paint, the playing step is lit), with Chance deciding how often a step really happens
  (the same bar of a song always throws the same dice). The first eight
  knobs: Action, Size, Pitch, Decay, Chance, Filter (a DJ filter on the mangled sound only), Mix, Pattern. While nothing
  runs, the output is the input bit for bit; no latency. The agent's hand holds a trick for a number of beats with the
  `regler` tool (`hold_beats`). Ten presets. Measured and rendered; not yet heard by a person.
- **Old Sampler** (`fx-old-sampler`): the grit of early samplers and worn tape on any channel. The first eight
  knobs: **Rate** (3 to 48 kHz), **Bits** (4 to 12), **Drive**, **Filter** (a soft 24 dB low-pass), **Wobble** (wow and
  flutter), **Dust** (hiss and ticks that follow the level, so silence stays silent), **Width** (mono to the width of the
  input, the bass stays in the middle), **Mix**. The effect holds the level of the channel, also with much Drive. At Mix 0
  the output is the input bit for bit; the wet side is late by the converter (under 0.2 ms), plus the moving delay of
  Wobble. Eight presets. Measured and rendered; not yet heard by a person.
- **Level Keeper** (`fx-level-keeper`, 2026-12-24), five presets: a slow automatic gain built from `eq`, `leitung`, `glatt`,
  `funktion`, `kennlinie` and `wahl`. One gain for both sides moves toward **Target** within **Range**, and stands still in a
  break and in silence. Knobs: Target, Range, Speed, Hold, Low weight, Ceiling, Trim, Mix. Zero latency. Measured by render,
  not yet heard by a person.
- **Build Up** (`buildup`, `fx-build-up`): one switch that builds to a drop. **Fire** starts on the next bar line (a press up
  to a sixteenth late counts for the bar just begun) and runs for 1, 2, 4, 8, 16 or 32 bars: a 24 dB high-pass climbs from
  20 Hz to the top **Filter** sets (300 Hz to 4 kHz), a **Riser** of band-passed noise or a climbing saw (**Tone**) grows
  beside the music, set under the loudest the input has been in the last four bars (at the end, where the music is thinned,
  the riser is on top), the running material is rolled 1/4, 1/8, 1/16, 1/32 in the last part (**Roll**, each step takes the
  newest beat that has sound), the room grows (**Space**), then a **Gap** of nothing, 1/4, 1/2, 1 beat or 1 bar with only the
  reverb tail (at most half the build), and on the one the dry signal is back, by itself. **Tap** the pad and it runs to its
  end; **hold** it a beat or longer into the build and letting go drops on the next beat; a second tap drops too, and a tap in
  the last beat arms the next build on that line. Mix, Curve (early or late rise). While nothing runs the output is the input
  bit for bit; no latency; tempo changes and a restarted transport keep the drop on a bar line. On a live channel the Fire
  key, the effect's chip and the head line count down to the drop. The agent fires it with `regler <channel>/bk/1`. Eight presets. Measured; not yet heard by a person.
- **Backline** (`synth-backline`): an electric guitar or bass with its amplifier and pedals in one instrument, from clean to high gain, with
  a palm mute that the velocity can play. Factory presets for lead, rhythm and bass.
- **Backline Solo** (`synth-backline-solo`): Backline with one voice, for solo guitar lines.
- **Brass Player** and **Brass Section** (`synth-brass-player`, `synth-brass-section`): one horn or reed player, or up to four, where
  velocity and note length drive breath, scoop and late vibrato. Measured; not yet heard by a person.
- **Loft Kit** (`drums-loft`): a recorded acoustic rock drum kit (CC0 recordings) with velocity layers and takes; `djk-starter` builds
  its sample pack on your machine. Measured; not yet heard by a person.
- **Amp** (`fx-amp`, a graph of existing blocks), eight presets: a guitar amplifier with speaker cabinet and a little room. Gain,
  Tight, Bass, Middle, Treble, Sag, Cabinet (off, small, big), Room, Output; the loudness stays about equal while Gain turns. From a
  clean steel guitar to a hard palm-muted rhythm, also dirt for a synth bass or a stab. 80 samples of latency. Measured offline; not
  yet heard by a person.
- **Talker** (`fx-talker`), eight presets: a filter that speaks. Choose two vowels, From and To; the mouth moves between them by hand
  (Move), locked to the beat (Rate and Shape) or with the level of the incoming sound (Follow). Sharp, Size of the mouth, Drive, and the
  low end and the top can go round the mouth. A second mode is a plain envelope filter. The first eight knobs: From, To, Move, Rate, Follow,
  Sharp, Size, Mix. Measured offline; not yet heard by a person.
- **Exit** (`fx-exit`, a graph of existing blocks): one held key, **Go**, leaves a track. From the next bar line (1/64 of a
  beat after it) the sound goes within **Bars** (1, 2, 4, 8) by the chosen **Way**: Echo (the last beat repeats and thins),
  Wash (into a room), Sink (low-pass and level together) or Radio (a narrowing mono band); the bass is gone within the first
  bar and the end is silence. Let go and the dry sound is back on the next beat. Low cut, Feedback, Space, Tone, Mix. While
  the key is up the output is the input bit for bit; no latency. Learn Go to a pad, once per channel: it is on while the pad
  is down. The agent holds it with `regler <channel>/bk/1` and
  `hold_beats`. Six presets. Measured; not yet heard by a person.

The new controls of the three synthesizers were added without changing any old sound: with every new knob at its start
value, the graphs render byte for byte as before. Their numbers were measured on synthetic signals; the new controls have not
been judged by a listener yet. The three wavetable synths (`wavetable-reese`, `wavetable-supersaw`, `wavetable-chor`) were built out the same way: warp, stack and chaos, in part phase modulation, a clean sub, band drive and a chorus.

## Where a graph can sit

- the melody channel, as before, and the bass channel (the graph replaces that channel's sound, the pattern keeps
  playing through it);
- erz/5 to erz/7, erz/9 and erz/10, each as an instrument on its own pattern stream (start the studio with
  `djk/start/djk-start --strudel --bk-stroeme`, or `cypher-dj start` with the autostart setting on, which is the default); these streams can be recorded onto production tracks;
- a production instrument track (the device is the graph and its knob values; up to 32 such tracks), played from the
  project's notes live and in the offline render;
- an effect graph as an insert on a deck channel, on the DJ master sum, on the loop player channel or on one of the three
  Strudel channels, or on one of two send returns (the examples `fx-*`: echo, spring reverb, filter ride, phaser,
  flanger, tube, vocoder, remix and others). A pattern channel holds one graph: an instrument or an effect.

The knobs of a graph on a channel can be learned onto a MIDI controller, and a project remembers which graph sits
on which channel with its knob values.

## Example patches

In `djk/instruments/modular_dsp/demos/`: `juno-pad` (eight voices, chorus; with reverb, echo or dynamics in the
`-hall`, `-echo` and `-dyn` variants), `lead` (sync lead), `bassmusik` (wobble bass with growl), `saite` (a plucked
string), `rueckkopplung` (a feedback patch), `saege-ladder`, `fm-*` (bass, electric piano, bell, lead),
`wavetable-*` (supersaw, reese, choir), `granular-*`, `resonator-*`, `metall-*` (hi-hat, ride, crash), `saite-*`
(guitar, harp, piano, Karplus-Strong), `hartsync-*`, `sampler-fairlight`, `synth-mono`, `synth-poly`, `synth-neuro`, `drums-909`, `drums-808` and the `fx-*` effect graphs (among them `fx-filterbox`). 596 factory presets of our own devices ship with the preset browser, 548 of them for Cypher Modular graphs. Greif 2, the three Juno Pad variants and the sync lead example are no longer offered in the instrument pickers because they duplicate other graphs; they still load by name, and their sounds stay in the sound list. The subfolder
`recipes/` holds 46 more, one per sub-type of the instrument vocabulary (bass 8, drums 5, fx 5, keys 6, lead 7, pad 6,
percussion 5, pluck 4), each built from a written recipe card.
