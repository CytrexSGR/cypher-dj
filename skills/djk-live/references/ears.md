# What may reach their ears: the full rules and the sessions behind them

Read this before a new low or dense part, before you open a channel, before you load a graph or preset onto a stream, and when you judge a mix by meters.

## What may reach their ears

- **Low hits on the same step are the fault, and the pattern text shows them before any meter does.** A bass or low
  percussion note on the same 16th as the kick does not read as an event, it reads as an unclean kick. One session had a bass
  figure on step 5 and a conga `c2` (65 Hz) on step 13, both on kick steps (1, 5, 9, 13), and the human heard it on the master
  before the agent saw it in the text. The first move before a new low or dense part is the dry run: `strudel {code, strom, pruefen: true}` writes nothing and
  answers the errors, the warnings, the hints and the step map of the candidate against what plays (`schritte {kandidat: {strom,
  muster}}` gives the same map alone, with `takte` up to 8 for a part that changes). Then by hand, before it goes live: (1) write down the kick's steps from the drum
  pattern, (2) write down the steps of every low note of the candidate (below c3, 131 Hz), (3) move each note that shares a step
  with the kick: one step to the side, or an octave up (`c2` to `c3`), (4) only then open it, and read its level on the cue
  (`regler <kanal>/pfl 1`, next bullet). The tool `schritte` lists the onsets of every playing stream on the 16th
  grid and names `tief_auf_tief` where two low voices strike on one step (not a stream at -30 dB or lower unless it is the one
  you write, not a kit hit written that low, not the slot numbers of a sampler device), `ohne_loch` for a voice that strikes all 16 steps and
  `oben_dicht` when the voices that are not low are too dense. A write of a stream carries up to three of these findings as
  hints, and never refuses for them. A bass that plays ON the kick on purpose is a style choice: then say so, and read the
  result on the cue.
- **Text first, EQ last.** In that session an EQ cut on the bass (`erz/2/eq/tief` -11 dB, a two bar ramp) was the first
  reach and the wrong one: the 24.8 Hz band moved by 1.3 dB, 99 Hz by 10 dB and 125 Hz by 15 dB (`spektrum`, n=1). A band that
  does not move under a cut belongs to another voice, here the sub of the kick; the bands that fell were the second and third
  harmonic of the bass sitting on the kick's punch. The cut hit the wrong voice and went back to -4. Move the steps first,
  measure, and reach for the EQ only for what is left, reading which band moves (`djk-measure`).
- **The cue bus is a measurement path: measure a channel BEFORE it reaches main.** The pre-listen switch `pfl` exists on a
  deck, a pad, a bus and a stream (`erz/<n>/pfl`), plus `master/pfl`, `cue/mix` and `cue/split`; all of them are yours to set,
  only the headphone level `cue/pegel` is the human's. The tap sits before the fader and the sum of everything on PFL is what `pegel`
  reports as the channel `cue` (read in the core mixer), so with `pfl` set on a source `pegel` shows
  its level and median WITHOUT it reaching the master (`hoeren {deck}` adds six bands, peak and overlap where the source is a
  deck). You get no audio back, and the cue also goes to the human's headphones: say so before you set it. The order before
  a channel is opened: (1) it is closed, (2) set its `pfl`, (3) read `cue` in `pegel`, and `master` again, (4) only then open
  the fader as a ramp, (5) read `master` once more. For a Strudel stream `pegel.strom/<n>` is already the level before the
  fader, but it does not tell you what the MASTER will do. So a channel is never opened "to see how it sounds", and a level
  that is wrong on the cue is fixed before main hears it, not after. The master is the one thing the agent is responsible
  for; every channel on the way to it is measured first. A new pattern still goes live from the next bar: bring every
  pattern change in under a filter dip or a fader ramp, and measure `pegel` for 4 bars afterwards. (The stream alias
  `erz/<n>/pfl` resolves to the PFL of the stream's project track; that it lands on `cue` was seen in one session.)
- Before a new sample: onset-to-peak in ms (≤ ~20 ms for drums; a slow kick sounds like "no straight beat"), true peak,
  correlation. Kits differ in level: one drum kit sat about 10 dB below the loops of another at the same fader. Measure
  `pegel` on every kit change instead of keeping the faders.
- **Read a graph or a preset before its channel goes to main:** four things in one file can spoil the beat while every level
  meter reads fine.
  - **A graph can carry its own DELAY, and it may or may not follow the clock.** A delay node with `takt > 0` is a note
    length in beats and stays on the clock; only a node with a fixed `zeit` is tied to seconds, not to the tempo. A graph on
    a stream gets the studio tempo and beat per block since the core of 2026-12-04; before that every tempo bound block of a
    stream graph (delay `takt`, LFO `takt`) ran at 128 BPM, so at 174 BPM a half-beat echo came 234 ms after the note instead
    of 172 ms. On a core that is older, a `takt` echo is off the grid at any tempo but 128, and the delay mix below is the lever. `lead-fm`
    has `takt: 0.5` (an eighth), so its delay sits on the grid. Only its `Delay mix` (knob 4) and `Hall mix` (knob 5) are
    knobs, never the time. An echo that is not tempo-synced repeats every note off the grid: with four hits a bar that is
    dozens of displaced events a minute, and the listener is handed a second, false grid ("it keeps tripping me out of the
    beat"). Read the graph's own Delay and Hall mixes with `graphen {name}` (its answer has the field
    `eingebaut`, which names these built-in effects itself), check whether the delay has `takt` or a fixed `zeit`, and set the
    delay mix to 0 (`regler <kanal>/bk/<nr> 0`) only when it is on a fixed `zeit` (or the tempo changed away from the one it
    was set for) and the smear is not wanted. Only the mix is a knob, so this is the only lever.
  - **A preset's own LFO can fight the tempo, and a level meter never shows it.** `pad-atmosphere` carries a ring-modulator
    LFO at 5.5 Hz; at 174 BPM a beat is 345 ms and 5.5 Hz is 182 ms, so the wash runs against the grid, and in one session it
    was still audible after two wrong removals. Read a graph or preset for a rate given in Hz (a synced one is given in beats
    or a note value): an unsynced LFO is a rhythmic element and is judged like a note, against the tempo and before the
    channel is opened, not by a `pegel` reading afterwards.
  - **A "cutting" stab preset is its own event.** The FM stab (`lead-fm` with the `FM Lead Bite` preset: high index, short
    decay) drove the human to "that was completely stressful". A preset whose own text calls it cutting or aggressive is a
    timbre decision, not a neutral voice: bring it in alone, at a level the human chooses, or not at all.
  - **A stab needs the one.** The same element had no note on any beat (16th steps 2, 6, 8, 12), so the ear could not find
    the bar in it. A stab that is a syncopated figure wants at least the downbeat; only a regular offbeat pulse (the stab of
    `djk-craft`, `references/harmony.md` H10) carries its own anchor.
- A new instrument sound: first `setze volume=-40`, then `fahre` it up. **Measure a bass at the instrument before you
  trust your ears:** a sub patch an octave down put the bass at 27 Hz, almost inaudible ("thin sauce").
- **The master is the measure, not the channel.** Equal peaks are not a good mix: kick on top, bass just below, the rest
  back. A mix the human liked: drums −6.6 · bass −6.6 · acid 0 · kick loop −6.9 · sidechain −8 to −11. For pressure,
  layer the kick (a body, a sub, a click); glue is the human's knob.
- After every change `pegel`: does the kick lead, is the master peak under the limiter ceiling (default −1 dBTP; `pegel` does not enforce it)? **A new layer is the one that escapes the
  eye:** measure the master the moment it is in. Two players on one part (a doubled lead, a sub under a bass) can add 4 to
  6 dB of peak by themselves; one session reached −1.6 dBFS that way, because the level had been checked before the layer
  went in. Start a new layer about 12 dB under the running mix and ramp it up: 8 bars for a part, 2 to 4 for an accent.
  **Never crossfade two kick or sub layers against each other:** their lows add (one session's master went to −1 dB
  that way, one measurement). Trade the low end on a bar line, or hand it over with `erz/<n>/eq/tief`.
- Do they hear anything at all? Ask where the master goes (speakers, which headphones).
