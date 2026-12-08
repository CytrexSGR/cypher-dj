# Stems, cuts, and where a cut part goes

Read this before you separate stems, cut with `sampler` or `vox`, or put a cut part into a loop deck or a kit. Every tool
name, field and refusal below is the one the tool schema or its description gives today.

## 1. Stems: `proj_stems`

- **What it does:** separates ONE audio clip of the open project (`clip_id`, or `spur_id` when exactly one audio clip lies
  in the range) into drums, bass, other and vocals always, guitar and piano only when they are not empty (otherwise their
  signal is in other). `von_beat`/`bis_beat` pick a range inside the clip, at most 600 s of source. The end is one project
  change and one undo step: the original part is muted, four to six new tracks lie under it in a group "Stems: <name>",
  warped like the original. The tool reports about 45 s for an 8-minute track.
- **GPU or CPU.** `geraet auto` (the default) takes the GPU when there is one (BS-RoFormer, up to six stems) and otherwise the CPU
  (htdemucs, four stems: drums, bass, other, vocals; slow, about 30 s per minute of audio, so plan for it and give the call time; a range that does
  not fit the free main memory
  ends with `zu_wenig_speicher`: choose a shorter one).
  `geraet gpu` never falls back: less than 4.5 GB of free GPU memory ends with `gpu_belegt`, no GPU with `keine_gpu`, and the project
  stays unchanged. `geraet cpu` is the explicit switch, also on a machine with a GPU: use it after `gpu_belegt` when waiting is worse
  than the slow run. The state `stems` of a finished run names `geraet` and `modell`. Read the refusal code before you retry.
- **Other refusals:** `stems_laeuft` (one run at a time), `stems_loop` (a looped clip), `mehrere_clips` (more or less than
  one audio clip in the range), `zu_viele_spuren` (six free tracks are missing), `stems_zu_gross` (over 600 s),
  `kein_kernstand`, `ki_gestoppt`, and a track the human owns (`nur_andreas_spur`).
- **A test instance:** when the answer of `proj_stems` says `fluechtig: true`, the stem files lie in a RAM folder and are gone
  when that instance stops: copy them out before you stop it.
- **Waiting:** the call waits for the end or up to 20 minutes, then answers `laeuft` with an `auftrag_id`; the run goes on.
  `proj_stems_abbrechen {auftrag_id}` ends it (`kein_auftrag` for an unknown or ended run, `zu_spaet` while the result is
  saved). If the project changed or closed meanwhile the run is cancelled and the answer is `unbekannt`: check `proj_lage`.
- **A module of the studio:** `modul_stems {slot}` separates the stems of a module that has none (after `gpu_belegt` or
  `stems_fehler`, a busy GPU or a server restart; on a machine without a GPU it separates on the CPU); `modul_stand` follows the run.
- Verify the result: `proj_lage` shows the four to six tracks, `analyse_referenz {aktion: groove, gruppe_id}` measures the
  Drums and Bass stems of that group per bar (it needs a warped Drums clip: `stems_fehlen`, `raster_fehlt`).

## 2. Grid and key: `inhalt`

`inhalt {clip_id, arten: [...]}` answers what was found in the audio: `beats`, `takte`, `tempo`, `tonarten`, `akkorde`,
`onsets`, `lautheit`, `abschnitte`, `groove` and more, each entry with a grade: `erkannt` (detected), `justiert`
(corrected), `bestaetigt` (confirmed). Times are source seconds; the region view of a clip also gives song beats (`beat`).
`analyse: true` starts the analysis, `korrigieren` writes a correction that a new analysis never removes. A grade of
`erkannt` is a measurement, not a grid you can trust: the checks of the main file still apply. `abschnitte` (intro, break, drop, outro) are
written when a track is prepared: a reading of loudness and bass share per bar against the track's own full level, so an edge can
sit a bar or two off and a continuous track has none. A section corrected by hand (`korrigieren`) wins over the producer and survives a new run. `proj_warp {clip_id}` adds
the transients and the tempo (`mittel_bpm`, `min_bpm`, `max_bpm`) of the warp.

### Is bar one known? `warp.eins_unsicher`

- **Read:** `proj_warp {clip_id}` answers `warp.eins_unsicher: true` when the bar one of the track is a guess (the page
  shows "downbeat?"); the field is always there, `false` when the clip is not flagged (test for `=== true`, not for presence). Read `warp.quelle` with it:
  - `traktor` (the grid from the DJ library): always flagged. It has two markers, the first beat and the last whole beat
    before the end of the file, so it is a straight line, and the library knows no bar one.
  - `mediathek` on a track: flagged. The tempo comes from the catalogue and beat 0 is second 0 of the file: a straight
    line, with no check of the beat phase either.
  - `werkstatt` (the workshop analysis, one marker per beat): flagged when the first beat marked `eins` has a confidence
    `konf` under 0.5 (or none) and no correction (`justiert`, `bestaetigt`) set it. The workshop picks the bar one among
    four positions by votes of the downbeat detector and three signals from the arrangement (the track becomes audible on
    the one, the kick returns on the one after a pause of four beats or more, the first kick). Its own comment says that
    for loops that repeat every half bar the detector's majority is chance.
  - `takte` (a loop whose length is a whole number of bars): not flagged.
- **What it means:** a wrong bar one is off by whole beats (one to three). The sound is right and the count is wrong, so
  a loop of whole bars would start on the wrong beat of the phrase.
- **Check before you cut:** find a place where the music itself says "bar one": the kick returning after a break, the
  first kick of the track (`inhalt {arten: [abschnitte]}` or `onsets`, or the kick onset reading of the workshop,
  `kick_meter.py`). Turn its source second into a beat with the markers of `proj_warp` (`bei_beat` answers the source
  second at a project beat, as a counter check) and require that its beat, counted from bar one, is a multiple of 4 in 4/4.
  One, two or three off means bar one is wrong. The workshop votes with the same signals, so an agreement is weak proof:
  the independent check is a cut loop played back with the human's ear on the first beat. Until then say "bar one:
  unchecked".
- **Fix:** `proj_aendern` `eins_hier {clip_id, quell_s}` makes the source second `quell_s` beat 0. The sound does not
  change, only the count: the clip starts there and its length drops by the beats the point lay behind the old bar one.
  Read `proj_warp` again: `quelle` is now `hand` and `eins_unsicher` is `false`. That says you set it, not that it is
  right: the check above still decides.

### An octave too high or too low: read, then fix

An octave is a factor of 2 in speed. Read these places in this order and say what you read, not "tested":

1. **The clip in the project:** `proj_warp {clip_id}`. `warp.modus` `repitch` means the speed follows the project tempo and
   the pitch goes with it: a loop whose own tempo is half the project's plays an octave high. `complex` and `tones` keep
   the pitch, but `transpose_st` (12 = an octave) and `detune_ct` move it (factor 2^(transpose_st/12 + detune_ct/1200)).
   `tempo.mittel_bpm` is the tempo the warp holds for the source; one recorded at half or double the real one would do it.
2. **A deck or loop deck in the live set:** `lage`, then `regler.keylock` (1 on, 0 off, null unknown) and `decks[].hoerweg`
   (1 the pitch is held, 0 varispeed, null unknown). With keylock 0, or a deck at `hoerweg` 0, the pitch follows the tempo
   (128 to 132 is +0.5 semitones). With keylock on these are still varispeed, as the `tempo` tool says: a deck in a loop, a
   core started without keylock, and about 0.1 s after each deck event. `regler keylock` is one switch for all sources
   (set only, 1 keeps the pitch).
3. **A pattern sample:** its length in beats against `loopAt(n)` (main file, "The tempo of a pattern is the project's").

## 3. Cutting: `sampler` (`neu`, `spur` with `quelle`, `schneiden`)

`quellen` lists what can be cut: library loops and the audio of modules (a stem, or the module's Loop track). A sample file
is cut with `quelle {art: datei, ref: <root>/<path>}` and `bpm` (absent: the number before "bpm" in the file name, else 120).
The cut kind is `methode`:

| `methode` | Cuts at | Parameters | Refusal |
|---|---|---|---|
| `raster` | equal steps of the beat grid | `scheiben` 4, 8, 16, 32 or 64 | `kein_raster` |
| `anschlag` | the hits found in the audio (one slice per hit) | `empfindlichkeit` 0..1, default 0.5 | `keine_anschlaege` (422), nothing written |
| `pause` | the pauses of speech (one slice per phrase) | `pause_ms` 30..1000 (default 120), `schwelle_db` -60..-6 (default -30) | `keine_pausen` (422) |
| `wort` | the words of the transcript made by `vox` | `einheit`: `wort` or `silbe` | `keine_worte` (422) without a transcript |

- `wort` needs the transcript first: `vox {aktion: transkript, pfad}` (GPU, one at a time, answers from a cache for the same
  file). Words of low confidence at a low level are marked doubtful and ignored by the cuts.
- A cut has at most 64 slices (`zu_viele_scheiben`). Every slice carries a strength 0..1 (the hit at its marker, 0 = no hit)
  and a grid distance in beats; `lies {id}` shows both as text. `marke` moves, adds or removes one marker; the cut is then
  `hand`.
- `schneiden {id, methode}` cuts the same audio again under the same id; the patterns keep their slice numbers.
- Slices are numbered from 1 in every text; slice n plays on note n - 1 (reversed on note n + 63).

## 4. Where a cut part goes

The `sampler` writes into **no loop deck cell**. A cut part reaches a sound in one of these ways:

| You want | Call | Note |
|---|---|---|
| a drum kit from slices | `sampler {aktion: kit, id, nummern, namen?, kit?}` | slices become pads from note 36 in ascending slice order; `kit_vorhanden` if the name exists; a slice over 60 s is `klang_zu_lang`. Then `proj_aendern werkbank_spur_neu {name, geraet: {art: intern, name: kit, kit}}` |
| a kit on a track of the open production project, with the clip | `sampler {aktion: kit_spur, id}` | the slices keep their pitch and length (no stretch); `tempo.text` says so when the tempos differ |
| break chops as a track | `sampler {aktion: bk_spur, id}` | one MIDI note per slice; the SPEED knob fits the cut tempo |
| a kit from finished files (the winners of `kicks`, say) | `kits {aktion: aus_dateien, dateien, name, normieren_db?}` | 1 to 16 files, the first becomes pad 36 |
| a slice that plays at the pitch you play | `sampler {aktion: ton, id, von}` | root note from a pitch detection, else the key of the cut |
| a cell of a loop deck | `loopdeck {aktion: laden, deck, spur?, zelle?, quelle}` | `quelle` is `{loop: name}`, `{sha}`, `{modul, stem?}`, `{von_deck}` or `{von_seq}`: a library loop or a file, not a cut |
| the running deck loop in a loop deck cell | `loop_nach_box {deck, box}` | first empty cell of loop deck 1 or 2 |
| a library loop as a Strudel sound | `loop_klang {name}` | `rec0`, `rec1` ... in the drums kit; it reloads the kit and may cut sounding voices |

- A test instance without a kit folder of its own refuses these kit writes (`sampler kit`, `kits aus_dateien`) with
  `kit_ordner_fehlt` instead of writing into the owner's folder; the sound names of a finished kit are
  `kits {aktion: zeige, name}` and `proj_kits {name}`.
- The live DRUMS stream does not see a new kit: its base kit is fixed when the studio starts. Play a new kit from a track
  (`proj_muster` with `s("bd sd")`).
- To get a library loop out of a vocal file: `vox {aktion: loop, pfad, name, beats, takes}` builds a loop of 4, 8, 16 or 32
  beats at 128 BPM from takes (`{region}` or `{von_s, bis_s}` placed at a bar `takt`), each faded 10 ms at both ends and set to
  `spitze_db` (default -3). `schneiden: wort|pause|raster` cuts it at once. Find the regions first with `vox regionen`.
  Then `loops` lists it, and `loopdeck laden {loop: name}` takes it.
- After every step read what arrived: `loops` (`still: true` is digital silence), `loopdeck {aktion: stand}`, `proj_lage`.
  A cut part is playable only once it was measured, as the main file says.
