# Stems, cuts, and where a cut part goes

Read this before you separate stems, cut with `sampler` or `vox`, or put a cut part into a loop deck or a kit. Every tool
name, field and refusal below is the one the tool schema or its description gives today.

## 1. Stems: `proj_stems`

- **What it does:** separates ONE audio clip of the open project (`clip_id`, or `spur_id` when exactly one audio clip lies
  in the range) into drums, bass, other and vocals always, guitar and piano only when they are not empty (otherwise their
  signal is in other). `von_beat`/`bis_beat` pick a range inside the clip, at most 600 s of source. The end is one project
  change and one undo step: the original part is muted, four to six new tracks lie under it in a group "Stems: <name>",
  warped like the original. The tool reports about 45 s for an 8-minute track.
- **GPU only, no CPU path.** Less than 4.5 GB of free GPU memory ends with `gpu_belegt`, no GPU with `keine_gpu`, and the
  project stays unchanged. The `geraet` field of the schema offers `cpu` and says "falls back to the CPU"; the server
  refuses `cpu` with `stems_nur_gpu`. Trust the refusal, not the schema text, and when a run does not start read the
  refusal code before you retry.
- **Other refusals:** `stems_laeuft` (one run at a time), `stems_loop` (a looped clip), `mehrere_clips` (more or less than
  one audio clip in the range), `zu_viele_spuren` (six free tracks are missing), `stems_zu_gross` (over 600 s),
  `kein_kernstand`, `ki_gestoppt`, and a track the human owns (`nur_andreas_spur`).
- **Waiting:** the call waits for the end or up to 20 minutes, then answers `laeuft` with an `auftrag_id`; the run goes on.
  `proj_stems_abbrechen {auftrag_id}` ends it (`kein_auftrag` for an unknown or ended run, `zu_spaet` while the result is
  saved). If the project changed or closed meanwhile the run is cancelled and the answer is `unbekannt`: check `proj_lage`.
- **A module of the studio:** `modul_stems {slot}` separates the stems of a module that has none (after `gpu_belegt` or
  `stems_fehler`, a busy GPU or a server restart); `modul_stand` follows the run.
- Verify the result: `proj_lage` shows the four to six tracks, `analyse_referenz {aktion: groove, gruppe_id}` measures the
  Drums and Bass stems of that group per bar (it needs a warped Drums clip: `stems_fehlen`, `raster_fehlt`).

## 2. Grid and key: `inhalt`

`inhalt {clip_id, arten: [...]}` answers what was found in the audio: `beats`, `takte`, `tempo`, `tonarten`, `akkorde`,
`onsets`, `lautheit`, `abschnitte`, `groove` and more, each entry with a grade: `erkannt` (detected), `justiert`
(corrected), `bestaetigt` (confirmed). Times are source seconds; the region view of a clip also gives song beats (`beat`).
`analyse: true` starts the analysis, `korrigieren` writes a correction that a new analysis never removes. A grade of
`erkannt` is a measurement, not a grid you can trust: the checks of the main file still apply. `proj_warp {clip_id}` adds
the transients and the tempo (`mittel_bpm`, `min_bpm`, `max_bpm`) of the warp.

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

- The live DRUMS stream does not see a new kit: its base kit is fixed when the studio starts. Play a new kit from a track
  (`proj_muster` with `s("bd sd")`).
- To get a library loop out of a vocal file: `vox {aktion: loop, pfad, name, beats, takes}` builds a loop of 4, 8, 16 or 32
  beats at 128 BPM from takes (`{region}` or `{von_s, bis_s}` placed at a bar `takt`), each faded 10 ms at both ends and set to
  `spitze_db` (default -3). `schneiden: wort|pause|raster` cuts it at once. Find the regions first with `vox regionen`.
  Then `loops` lists it, and `loopdeck laden {loop: name}` takes it.
- After every step read what arrived: `loops` (`still: true` is digital silence), `loopdeck {aktion: stand}`, `proj_lage`.
  A cut part is playable only once it was measured, as the main file says.
