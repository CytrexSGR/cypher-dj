---
name: track-analysis
description: 'Use when a finished recording should become playable parts in cypher-dj: loops for a set, an acapella, drums without vocals, stems of a clip (proj_stems), slices or spoken words cut with the sampler or the wave editor, cue points for a deck, or a beat grid you can trust. Also when a recording has to be brought into the studio first, when a cut loop does not close cleanly, drifts against another track, stays silent in the player or suddenly sounds an octave too high, and when you need to know whether a grid really sits on the beat. Not for judging the sound of something that plays in the studio (djk-measure), not for building a track from the cut parts (djk-production) and not for generating new music.'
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
| 1 | **Bring it in** | the recording is a file the studio holds (library sha or project file) |
| 2 | **Separate stems** (BS-RoFormer) | four to six files exist, each exactly as long as the original |
| 3 | **Find the beats** | the residual against the fitted line is known, not guessed |
| 4 | **Measure the structure** (`analyse_referenz {aktion: groove}` for the groove of a stems group, bar by bar) | energy per bar and stem, block boundaries visible |
| 5 | **Cut loops** | each one sample-exact at its target length |
| 6 | **Play and measure** | the cell sounds on its strip, level measured against a real zero point, or the human |

Tools of the chain: `proj_stems` separates one audio clip of the open project (on the GPU; with four stems on the CPU
when there is none; `proj_stems_abbrechen` stops a run). The workshop script `djk/workshop/werkstatt/stems.py` does the
separation (also Separate Stems in the PRODUCTION view), `kick_meter.py` finds where the kick of each expected beat
starts, `phase.py` measures the grid's phase against the hits. `analyse_referenz {aktion: groove, gruppe_id}` measures
the groove of the Drums and Bass stems of a stems group per bar (`takt1_beat` is the project beat of bar 1), and
`analyse_referenz {aktion: kicks, referenz, ordner}` ranks kick files by how well they fit that reference. A stem of one
voice or one instrument (a bass stem) becomes notes with `proj_noten {clip_id, erkennen: true}`: the bridge from stems to
building a track from the parts (djk-production).

**More detail in `references/stems-and-cuts.md`:** read it before you separate stems with `proj_stems`, cut with
`sampler`, `wave` or `vox`, or put a cut part into the loop player.

## Bringing a recording in

- To cut it, a path is enough: `sampler neu {quelle: {art: pfad, ref: <absolute path>}}` and `wave {pfad}` read a file
  inside the home folder, `/media` or `/mnt` (`pfad_ausserhalb` elsewhere) without importing it.
- To separate stems, warp or place it, it has to be a clip: `import_datei {pfad, ziel: projekt}`, then `proj_dateien`
  shows its `sha256`, then `proj_aendern` `clip_neu {spur_id, art: audio, sha256, warp: auto, start_beat, laenge_beats}`
  puts it on a track. `warp: auto` takes the grid from the best source it has (analysis map, DJ library grid, bars,
  library BPM) and says in `warp.quelle` which one.
- A track that should sit in the library for sets (`ziel: bibliothek`, folders, analysis, `vorbereiten`) is the work
  of djk-set; `klaenge` and `stoebern` find what is already in.

## Cutting: where to cut, and where the part goes

- `sampler neu {quelle, methode}` cuts at the grid (`raster`), at the hits found in the audio (`anschlag`), at the
  pauses of speech (`pause`, one slice per phrase) or at the words of a transcript (`wort`, with `einheit: silbe` per
  syllable). `wort` makes its own transcript when the file has none (one whisper run on the GPU, a few minutes at
  most; `gpu_belegt` or `vox_laeuft` while the GPU or another transcript is busy, never the CPU instead). A cut that
  finds nothing is refused (`kein_raster`, `keine_anschlaege`, `keine_pausen`, `keine_worte`) and writes nothing.
- `wave` is the finer tool on one clip or file: `lies` (frames, peak, LUFS), `anwenden` (non-destructive ops, one undo
  step, the original stays), `bereich_clip` (a range becomes a new clip), `bereich_kit` (a range or the slices a
  `schnitt` finds, by word, syllable, hit, pause or grid, become kit pads in ONE call). It is the cut for "this
  phrase, there".
- `vox` reads speech: `transkript`, `regionen`, `woerter`, and builds a loop from takes of a vocal file (`vox loop`).
- The cut is not a loop. `sampler` writes into no loop player cell: a slice goes on to a kit, a break track or a tone
  (djk-production, `references/sampler.md`). A loop player cell takes what `loopdeck laden {quelle}` takes, listed in the
  reference.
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

**When the grid is not constant, fix it in the clip** (`proj_befehl {befehl}` prints the full help of each):
`warp_marker` (anchor points: `setze`, `loesche`, `verschiebe`), `warp_ab_hier {beat, art}` (`gerade` makes one segment
from there, `start` warps again from there), `warp_auto`, `audio_quantisieren {raster, staerke}` (moves the hits onto the
grid by markers), `warp_tempo {faktor: 2 | 0.5}` (the octave error). `tempo_vom_clip` takes the project tempo from a warped
clip. A track that changes tempo on purpose goes into a tempo map (`tempo_punkt`, `tempo_karte_setzen`).

**Bar one can be a guess.** `proj_warp {clip_id}` answers `warp.eins_unsicher: true` when the bar one of the track is not
known (the page shows "downbeat?"); `warp.quelle` says why (`traktor` is always flagged, `mediathek` on a track is a straight
line from second 0, a `werkstatt` map is flagged on low confidence). A wrong bar one is off by whole beats, so check it
before you cut: the check, and the fix (`eins_hier`), are in `references/stems-and-cuts.md`, section 2. Set bar one once,
on purpose: it is not fully undoable.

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

A played result becomes a loop again with `rec` (into the library at 128 BPM; sources `strom1`, `strom_summe`,
`container/1..4`, `master`); the loop player and `session zum_sampler` lead back to slices (reference, section 4).

## Cue points for a deck

The sections of a track (`inhalt {arten: [abschnitte]}`: intro, break, drop, outro, and `voll` for the full stretches) are a
reading of loudness and bass share per bar. On a deck, `pad {deck, aktion: vorschlaege}` lists the cues those sections
suggest (`takt`, `name`, `quell_beat`, `da` for "a cue already sits there"), `uebernehmen` puts them into the free pads, and
`setzen {deck, nr}`, `spielen` and `loeschen` work on one pad. `schuss_schneiden` and `schuss` cut a piece of a version
into a shot and fire it on pad 1 or 2.

A suggested cue is a measurement, not a cue you can trust. Measured on 30 tracks, the level test passed 14 of 20 drop
edges and 12 of 37 break edges, and a continuous track has no sections at all. Read `pegel` or `hoeren` around the cue
before you rely on it.

## What went wrong when measured

Four traps, each paid for once.

**`atempo` does not hit the length.** It rounds per block; of 16 files, 7 were more than 5 ms off, up to 14 ms. Over ten
loop passes that is 140 ms, audible. Do not fix it by stretching 0.5 % too long on purpose and trimming to the sample
count: that fixes the length and stretches the content, so the beats come 0.5 % too slow (about 2.4 ms per beat, 73 ms
over 32 beats, measured on hand-cut loops). Fix: stretch exactly
to the target length (Rubber Band `-D <seconds>`, or `atempo` with the exact rate and padding), trim only the rounding
remainder (`atrim=end_sample=N`), and measure the beat drift of the result against a rigid grid: it must be zero. `wave`
`dehnen {faktor}` stretches with Rubber Band too, but takes a factor, not a length: read the length back with `wave lies`.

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
a hint). Change the tempo of the project with `proj_aendern` `tempo_setzen {bpm}` (60..200, refused with `deck_laeuft`
while a deck plays). With a tempo map the single tempo is only the start: change the points (`tempo_punkt`), because the
live `tempo` tool answers `tempo_karte` while a map plays. `loopAt(n)` makes the event n cycles long, that is n times the
beats per cycle (4 in a pattern clip at every project meter; live, one bar of the project meter; so in a clip
`loopAt(2)` gives `laenge_beats` 8), and the core plays the sample stretched to that length. So check the loop's own
length in beats against it.
An octave too high or low is a factor of 2 in speed: read `lage` `regler.keylock` and the deck's `hoerweg`, and the clip's
`warp.modus` (`repitch` lets the pitch follow the tempo); the order of the reads is in `references/stems-and-cuts.md`, section 2.
To compare before and after, read `inhalt` `tonarten` and `tempo`, then `warp_tempo` x2 or half.

The level that drops to a wrong value right after a switch belongs to djk-measure: the meters flag it themselves
(`-200` in `pegel`, `leer` and `veraltet` in `spektrum`, `steht` and `luecke_s` in `analyse_live`), so wait for the flags
instead of guessing a wait. For "silent" as a finding you want a second, independent instrument: `mix_aufnahme` writes the
master mix to WAV files (`segment_min` 1..180, default 60: `<name>-01.wav`, `<name>-02.wav` and `<name>.segmente.json`) that
`analyse_referenz {aktion: messen, quelle: {art: datei, pfad}}` reads, one file at a time.

## Listening means measuring, and measuring needs a zero point

A loop cell sounds on the strip of the loop player (place L, `loops/1`), whatever sits on the places A to H. The path
to hear one: `loopdeck start`, open that strip with `regler` as a ramp (djk-live has the ramp rule), then `pegel` on that
strip. A loop only counts as playable once it has been measured against **forced silence**. Silence must give a different
value from signal, or the instrument measures nothing. With an intact path the gap is huge (`-200` against a signal in
the audible range, nothing in between). If zero point and signal carry the same value, the series is frozen.

A second proof that costs nothing: ask the player whether it holds the file at all (`loopdeck stand`, below).

**A silent loop is not a finding until it was silent a second time.** A first read can fall into the empty stretch after a
switch, or into a cell that is still loading. In practice: second try, and on a contradiction the independent instrument.

The listening model `ohr` belongs to djk-live; it costs money, so it is no routine step here.

## When nothing comes

Before guessing at the cause, make the other side's state visible. A call that returns what is really loaded costs one
line and ends every speculation: `loopdeck {aktion: stand}` for the loop player, `loops` for the library, `graphen`
(`geladen`) for the Baukasten, `proj_lage` for the project. When nothing comes, read the answer text; do not guess.

And: an error message that appears at the same place on **every** call is never cosmetic, however plausible the
numbers next to it look.

## Not for this

- Generating music instead of taking it apart
- A single sound or a drum kit without a recording as its source
- A single question without output ("what key is this?"): a script is enough, no procedure needed
- Mix, master and the delivery file of a finished track: djk-production
