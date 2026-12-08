---
name: track-analysis
description: 'Use when a finished recording should become playable parts in cypher-dj: loops for a set, an acapella, drums without vocals, stems of a clip (proj_stems), slices or spoken words cut with the sampler, cue points for a deck, or a beat grid you can trust. Also when a cut loop does not close cleanly, drifts against another track, stays silent in the player or suddenly sounds an octave too high, and when you need to know whether a grid really sits on the beat. Not for judging the sound of something that plays in the studio (djk-measure), not for building a track from the cut parts (djk-production) and not for generating new music.'
---

# Measuring and cutting a track

Your ears are not at the computer. Every sentence about how something sounds is a measurement, or a guess dressed up as
a sentence.

That decides everything else. With images you see the result. Here you see a number, and the number can come from a
buffer that has not been updated for a long time. In one session that hid for a long stretch that no sound came out
at all; the human heard it at once. Without a working instrument the human becomes the instrument. That is allowed,
but then every attempt has to settle as much as possible instead of using them up as a sensor.

## The chain

Six steps. Each one ends with a measurement.

| # | Step | done when |
|---|---|---|
| 1 | **Separate stems** (BS-RoFormer) | four to six files exist, each exactly as long as the original |
| 2 | **Find the beats** | the residual against the fitted line is known, not guessed |
| 3 | **Measure the structure** (`analyse_referenz {aktion: groove}` for the groove of a stems group, bar by bar) | energy per bar and stem, block boundaries visible |
| 4 | **Cut loops** | each one sample-exact at its target length |
| 5 | **Wire them in** | the target file is provably fetched by the player |
| 6 | **Listen** | level measured against a real zero point, or the human |

In cypher-dj: the agent starts step 1 with `proj_stems` (one audio clip of the open project; on the GPU, or slowly on the CPU with four stems when
there is no GPU; `proj_stems_abbrechen` stops a run), the workshop script `djk/workshop/werkstatt/stems.py` does the separation
(also reachable as Separate Stems in the PRODUCTION view), `kick_meter.py` finds where the kick of each expected beat starts, `phase.py` measures the grid's phase against
the hits. `analyse_referenz {aktion: groove, gruppe_id}` measures the groove of the Drums and Bass stems of a stems group per bar (`takt1_beat` is the project beat of bar 1), and `analyse_referenz {aktion: kicks, referenz, ordner}` ranks kick files by how well they fit that reference. `sampler` cuts
the loops and slices (step 4).

**More detail in `references/stems-and-cuts.md`:** read it before you separate stems with `proj_stems`, cut with `sampler` or
`vox`, or put a cut part into a loop deck or a kit.

## Cutting: four cut kinds, and where the part goes

- `sampler neu {quelle, methode}` cuts at the grid (`raster`), at the hits found in the audio (`anschlag`), at the pauses of
  speech (`pause`, one slice per phrase) or at the words of a transcript (`wort`, made with `vox transkript` first). A cut
  that finds nothing is refused (`kein_raster`, `keine_anschlaege`, `keine_pausen`, `keine_worte`) and writes nothing.
- The cut is not a loop. `sampler` writes into no loop deck cell: a slice becomes a kit (`kit`, `kit_spur`, `kits aus_dateien`),
  a break track (`bk_spur`) or a tone (`ton`). A loop deck cell takes a library loop, a file or a module stem
  (`loopdeck laden {quelle}`); a loop out of a vocal file is built with `vox loop`.
- Read what arrived (`loops` `still`, `loopdeck stand`, `proj_lage`) before you call a part playable.

## Is the grid constant? Measure, then decide

There are two regimes, and the wrong assumption costs the whole job.

- **A mixed or live recording breathes.** On one measured track the residual against a straight line was 10 ms on
  average and 129 ms at most; over eight minutes a fixed grid drifted almost four beats. The human saw it in the
  waveform before any number showed it. Here: track every beat with soft phase and period correction, and cut at the
  beats actually tracked. The global BPM is then a result, not an input.
- **A track produced on a grid does not.** On such a track beat tracking was worse than the fixed grid: a quarter of
  the beats had no kick to lock to, residual 44.5 ms. Here: fit one fixed grid and check its phase.

Three cross-checks that only hold together: a line fitted over all beats · the median of the beat intervals · first
half against second half. If they disagree, the tracking broke, not the track.

**Bar one can be a guess.** `proj_warp {clip_id}` answers `warp.eins_unsicher: true` when the bar one of the track is not
known (the page shows "downbeat?"); `warp.quelle` says why (`traktor` is always flagged, `mediathek` on a track is a straight
line from second 0, a `werkstatt` map is flagged on low confidence). A wrong bar one is off by whole beats, so check it
before you cut: the check, and the fix (`eins_hier`), are in `references/stems-and-cuts.md`, section 2.

## Phase needs a zero point

Counting onsets against the nearest eighth note does not measure a grid. On a track that was provably clean it gave a
median of 57 ms, almost exactly what uniformly random hits give (a quarter of the interval, 61 ms): it measured its own
false hits. What works: the phase of the kick envelope, checked against a synthetic click comb as the zero point. A
method that cannot tell a perfect click comb from random hits measures nothing.

A low band with every hit in it is not a kick detector either: on real tracks it found two events per beat about 25 ms
apart (kick and bass). Ask "where does the kick of this beat start", one event per expected beat.

## Two kinds of loop, and you need both

- **Cut at the real beats**: sounds right when dropped back into the original.
- **Stretched to a fixed grid**: does not drift against another track on the other deck. This is the kind for a deck
  that works with fixed loop lengths.

On a cleanly tracked track the stretch is tiny (measured below 0.5 %, mostly below 0.02 %) and inaudible. Whoever
delivers only one kind delivers the wrong one for half the uses.

## What went wrong when measured

Five traps, each paid for once.

**`atempo` does not hit the length.** It rounds per block; of 16 files, 7 were more than 5 ms off, up to 14 ms. Over ten
loop passes that is 140 ms, audible. Do not fix it by stretching 0.5 % too long on purpose and trimming to the sample
count: that fixes the length and stretches the content, so the beats come 0.5 % too slow (about 2.4 ms per beat, 73 ms
over 32 beats, measured on hand-cut loops). Fix: stretch exactly
to the target length (Rubber Band `-D <seconds>`, or `atempo` with the exact rate and padding), trim only the rounding
remainder (`atrim=end_sample=N`), and measure the beat drift of the result against a rigid grid: it must be zero.

**The column order of a CSV tool is not the order you asked for.** `ffprobe -show_entries
stream=duration_ts,sample_rate -of csv=p=0` answers `48000,749695`: rate first, then the sample count. Whoever takes
`[0]` reads the rate and gets the same value for every file. Fix: ask for one field at a time, or use `-of json`. And in
general: when a check gives the same result for every item, the checker is broken, not the items.

**A loop can load and play nothing.** The tools say when: `loops` marks a file of digital silence `still: true` (it loads
but plays nothing: do not build on it), `loopdeck laden` refuses a cell over 60 s (`zu_lang`) and more than 512 MiB of
distinct audio (`audio_budget`), and a cell that is still loading answers `zelle_laedt`. Read these before you blame the
player; 4 and 8 bars are the lengths you mix with anyway.

**The tempo of a pattern is the project's.** A pattern text sets no tempo: `setcps(...)` and `setcpm(...)` are refused
("the tempo is the project's: leave out setcps/setcpm"), and a `.cpm()` call is recorded and does nothing (the clip carries
a hint). Change the tempo of the project (`proj_aendern` `tempo_setzen {bpm}`, 60..200, refused with `deck_laeuft` while
a deck plays). `loopAt(n)` makes the event n cycles long, that is n times the beats per cycle (4 in a pattern clip at every project meter; live, one bar of the project meter; so in a clip
`loopAt(2)` gives `laenge_beats` 8), and the core plays the sample stretched to that length. So check the loop's own
length in beats against it. In an older setup a sample squeezed by the wrong ratio put a sub-bass two octaves higher
(an organ); whether that still happens is unmeasured, so a loop that sounds high is a reason to check the ratio.
An octave too high or low is a factor of 2 in speed: read `lage` `regler.keylock` and the deck's `hoerweg`, and the clip's
`warp.modus` (`repitch` lets the pitch follow the tempo); the order of the reads is in `references/stems-and-cuts.md`, section 2.

**After a switch the level tap measures wrong.** In the old two-deck prototype the master tap reported -18 dB right after a
switch where there was silence, and after 20 s it read -180. The tap is not broken, it is **empty
or slow during the transition**. That produces silent results that are not. Today the
meters say so themselves: `-200` (`pegel`), `leer` and `veraltet` (`spektrum`), `steht` and `luecke_s` (`analyse_live`).

- Wait for those flags to clear, instead of guessing a wait per run; the wait depends on the tail of the previous sample.
- Before "silent" becomes a finding: a **second, independent instrument**. A recording of the system output (`parec` on
  the monitor of the default sink, with a moment of lead-in) depends on nothing the engine does. Inside the studio,
  `mix_aufnahme` writes the master mix to WAV files (cut every `segment_min` minutes, default 60: `<name>-01.wav`, `<name>-02.wav` ...) that `analyse_referenz {aktion: messen, quelle: {art: datei, pfad}}` reads, one file at a time:
  independent of the meter buffers, not of the engine.

## Listening means measuring, and measuring needs a zero point

A loop only counts as playable once it has been measured against **forced silence**. Silence must give a different
value from signal, or the instrument measures nothing. With an intact path the gap is huge: -180 dB against -24.1 dB
in the old prototype, nothing in between. If zero point and signal carry the same value, the series is frozen.

A second proof that costs nothing: ask the player whether it fetched the file at all. In the old two-deck prototype that
was the access log of the sample server, and a `GET … 200` was harder evidence than any level, because it has no inertia. Today ask the other side what it holds (below).

**A silent loop is not a finding until it was silent a second time.** A first read can fall into the empty stretch after a
switch, or into a cell that is still loading. In practice: second try, and on a contradiction the independent instrument.

## When nothing comes

Before guessing at the cause, make the other side's state visible. A call that returns what is really loaded costs one
line and ends every speculation: `loopdeck {aktion: stand}` for the loop decks, `loops` for the library, `graphen`
(`geladen`) for the Baukasten, `proj_lage` for the project. In one session the editor held the raw JSON envelope
instead of the code, because the endpoint expected plain text; looking showed it at once.

And: an error message that appears at the same place on **every** call is never cosmetic, however plausible the
numbers next to it look.

## Not for this

- Generating music instead of taking it apart
- A single sound or a drum kit without a recording as its source
- A single question without output ("what key is this?"): a script is enough, no procedure needed
