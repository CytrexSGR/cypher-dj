# The meters, one row each

Cost: **now** = reads a buffer (under 0.1 s), **bars** = waits real bars of music, **render** = renders offline and runs an
FFT (seconds, and other render runs wait). Read-only unless the row says it writes.

## Live meters (the set as it plays)

### pegel
- **Measures:** sample peak per channel after its fader, over the last `sek` seconds (1..10, default 3).
- **Channels:** `strom/<n>` (a stream's own output, before the fader), `spur/<k>`, `grp/<k>` (after the fader),
  `pad/1..2`, `deck/1..2` (the container strips), `ret/<k>`, `pm` (production master), `master`, `cue`.
- **Answer:** `kanaele{<name>: {n, max_db, median_db}}`; `-200` = silence; `nur_hoerbar: true` drops channels at or
  below -90 dB.
- **Cost:** now.
- **Use for:** clipping, the master under -3 dBFS, the kick leading, whether a channel plays.
- **Limits:** peak, not loudness. Behind a closed fader it reads -200 whatever the source plays.

### spektrum
- **Measures:** the last frame of the analyser, 29 third-octave bands from 24.8 Hz to 16 kHz, in dB (a full-scale sine
  reads about 0 dB).
- **Source:** chosen with `regler spektrum/kanal`: 0 off, 1..4 containers A..D, 5..8 `bus/1..4`, 9 the master sum.
- **Answer:** `{leer, kanal, rahmen, alter_ms, veraltet, baender[{hz, db}]}`.
- **Cost:** now. After switching the source, `leer: true` is normal for about 100 ms; `veraltet` when `alter_ms` > 500.
- **Use for:** where the energy sits, whether the low end is empty or crowded.
- **Limits:** one source, one frame, no average. Read it several times or use `mischung` for an average. The sources are
  containers, buses and the master, no single Baukasten stream (a stream is heard through the container that plays it): for
  `erz/5..7` and `erz/9` use `oszilloskop` (envelope) or `mischung {strom}` (six bands per bar, sharpness).

### oszilloskop
- **Measures:** the 1 ms envelope of one channel over `sek` seconds (1..15, default 5). It gives the peak and when it
  happened, RMS, onsets (rises of more than 6 dB over the quietest of the 5 blocks before), pump depth per beat, click
  suspects (a spike more than 20 dB over both neighbours) and a one-line envelope.
- **Channels:** `deck/1..4`, `erz/1..4` (`erz/4` = the production sum), `erz/5`, `erz/6`, `erz/7`, `erz/9` (the Baukasten
  streams, before their fader; `erz/8` and `erz/10` have no ring slot and the tool refuses them), `pad/1|2`, `master`
  (before the master fader and limiter), `cue`. A deck that is not loaded reads as silence.
- **Answer:** text plus JSON; times are ms before the end of the window.
- **Cost:** now. `kein_ring` (409) = the core writes no envelope ring (core off); `kein_ring_kanal` (409) = this running
  core does not write that channel (a core from before `erz/5` and `erz/9` were added: restart the studio).
- **Use for:** sidechain pumping on a bass or pad channel, whether the hits land, click suspects.
- **Limits:** an envelope, not samples: a click is only a suspect. It taps after EQ and filter, before the fader. Pump
  depth on a drum channel is only the decay of the hits.

### hoeren
- **Measures:** a deck (`deck` 1..4) behind its fader over `takte` bars (1..16, default 4). Six bands: sub 30-90, low 90-250,
  low-mid 250-800, mid 800-2000, presence 2000-6000, high 6000-16000 Hz. It also gives K-weighted loudness and peak,
  overlap with the running master per band, the level difference, an EQ proposal and a bass-swap hint.
- **Answer:** `neu`, `laufend`, `ueberdeckung`, `vergleich{trim_vorschlag_db, ...}`, `sync{..., validiert: false}`,
  `urteil`, `gruende`.
- **Cost:** bars. Wait the `takte` window out, and start the deck with `deck_start` first. Fewer than 90 percent of the
  expected 1 ms records in the window answer `zu_wenig_gehoert` (409, with `saetze` and `erwartet`); `kein_kernstand` (409)
  = no core state.
- **SEQ place:** a place that carries a SEQ deck (`deck` = the place number 1..4) is heard the same way: no `deck_start`,
  the project transport (`proj_transport start`) must run and the pattern must not be muted.
- **Writes:** with `urteil ok` it hands the core a **hearing pass**, which is what lets the fader of `deck/1|2` open
  (without one: `kein_hoerschein`).
- **Use for:** before a blend. Does the new track mask the bass of the running one, is it louder, does the bass swap fit?
- **Limits:** `sync_ms` is not validated and does not enter the verdict. `trim_vorschlag_db` comes only for a closed deck;
  `trim_unbekannt` after a server restart.

### mischung
- **Measures:** the master over `takte` bars (1..16, default 4): a probe every 500 ms, a power-averaged 1/12-octave
  spectrum, silent or stopped probes dropped.
- **Parameters:** `ziel` (techno, house, deep_house, dub, techstep, minimal), `tonart` ("Am", "Camelot 8A"), `je_takt`
  (adds `takte_je`: the one-line verdict for every bar, so the bar where it turned harsh is visible), `strom` (below).
- **Answer:** `baender{sub, bass, mitte, praesenz, luft}` in dB against the genre target (loudness matched, + = more),
  `terz`, `chroma`, `tonart{name, passt 0..1, staerkste}`, `lufs_s`, `lufs_m_mittel`, `peak_db`, `korrelation`,
  `ziel_grob`, `urteil`.
- **Cost:** bars (the whole `takte`); with `strom` now (see below).
- **Use for:** the direction of the master against a genre, and whether the key fits.
- **Limits:** the curves are coarse (`ziel_grob` is always true), never a fader target. Chroma is estimated from the
  spectrum. `peak_db` is neither true peak nor held since a reset.

#### mischung with `strom`: per stream and per bar

- **Measures:** `strom` (up to 8 of the channels of `oszilloskop`) switches to a per-stream, per-bar check. It looks back
  at the last `takte` whole bars (1..8) in the 1 ms envelope ring, so it answers at once. The ring holds about 15 s: at a
  slow tempo fewer bars come back (`takte_geliefert`). `ziel` defaults to techno.
- **Answer:** `stroeme{<name>: {urteil, takte[{takt, urteil, scharf_db, einsaetze, rms_db}]}}`, `tonart?`, `tonklang?`,
  `grenzen`. A bar line says `silent`, `sharp` (2-6 kHz against the 90 Hz-2 kHz body over the genre target by 4 dB or more
  as the bar mean, or 9 dB or more in its loudest 100 ms), `busy` (17 onsets or more per bar on a tonal stream) or `ok`, and
  always the onsets. The onset detector pauses 100 ms, so about 18 per bar at 128 bpm is its ceiling.
- **Roles:** master, deck, pad and cue are judged against the genre target as sums (density only said). A stream whose
  pattern text holds no pitch (hats, claps, one-shots) is named percussion and not judged; a tonal stream is judged on its own.
- **`tonklang`:** the PLANNED notes of the streams (note names in the pattern text of `erz/1..3`, `5..7`, `9`): this is what
  is written, not what sounds. Per stream `noten`, `ausserhalb_anteil` (share outside the key), `urteil`; `paare` for pairs a
  semitone apart while at least one lies outside the key (B/C and E/F inside the key are no clash; octave and timing
  ignored). Degrees that follow the harmony lane cannot clash. The key comes from `tonart`, else the harmony lane, else a
  playing deck.
- **Limits:** the presence band is wide, the targets are rough, and nobody has heard these verdicts yet.

### analyse_live
- **Measures:** the last 0.34 s of the master as it goes out (the DJ master sum after its fader; in the live container
  that is the whole set including the Studio). It gives the spectrum (30 bands, or 120 in 1/12 octave with `fein`),
  stereo (correlation, `korrelation_min` over 400 ms windows, width in dB, four bands below 120 / 120-500 / 500-4000 /
  above 4000 Hz), sample peak, RMS, true peak (4x oversampling) and LUFS-M.
- **Master meter:** `master{lufs_m, lufs_s, lufs_i, tp_max_dbtp, korrelation, dauer_s, luecke_s, steht}`.
- **Answer:** `{leer, grund}` when the engine does not run, else
  `{w, steht, stumm, spektrum, stereo, spitze_db, rms_db, true_peak_dbtp, lufs_m, master}`.
- **Cost:** now.
- **Writes:** only `reset`, which clears the held true peak and the integrated loudness (= RESET in PRODUCTION).
- **Use for:** loudness of the set, true peak, mono bass, phase, width.
- **Limits:** one moment per call. The master meter advances only while the page or this tool reads it: for `lufs_i`
  over a set, read it again and again during the playback and check `luecke_s`. `steht: true` = an old picture.

## Project meters (tracks, groups, returns, master of the open project)

### proj_analyse
- **Measures:** one strip (`quelle {art: spur|gruppe|return|master, id}`) rendered offline alone through its group and
  the production master. It gives:
  - loudness: LUFS-I, S-max, M-max, LRA, true peak, peak, RMS, crest;
  - stereo: correlation and its minimum, width, 4 bands;
  - spectrum: mean and max, 30 or 120 bands; below 400 Hz a long 0.68 s window.
- **Comparison:** `vergleich` with a second strip gives the **overlap** (`anteil` = share of time both are above -60 dB
  and within 9 dB). It also gives `hinweise` (`bass_nicht_mono`, `true_peak`, `resonanz`, `ueberdeckung_tief`).
- **Parameters:** `vergleich` (a strip or a reference `{art: datei|referenz, ...}`), `von_beat`/`bis_beat`, `fein`,
  `alle_paare` (masking over all pairs of up to the 24 loudest tracks, the 5 worst with a proposed EQ move),
  `urteil` (the judgement view, below) with `takte_je_block`.
- **Cost:** render (2.6 s with a comparison, measured on a 4-bar module; longer ranges take longer). Another render, freeze, export or loudness run answers `beschaeftigt` 409; the same request twice
  waits for the one running and gets its answer, except `urteil`, which does not wait: a second call during a run gets `beschaeftigt`. It runs while the transport plays, except when an unfrozen Surge track with notes must be frozen first
  (`transport_laeuft` 409).
- **Writes:** nothing. Proposals carry `befehle`; hand them to `proj_aendern` (one undo step) if you take them.

### `proj_analyse {urteil: true}`: an ear while you produce

- **What it does:** renders every sounding track of the range and the master once, measures them, reads the notes of the
  project and answers a short list of findings, worst first, one line each: `#1 high | bars 5-8 | Kick + Bass |
  bass_maskierung | ...`. Kinds: `bass_maskierung` (kick or drums and bass share 40-127 Hz at the same time),
  `schaerfe` (2-5 kHz holds a large share of the mix), `tonart_clash` (notes outside the project key or harmony lane),
  `pegel_zu_leise` / `pegel_zu_laut` (outside the rough window of the track's role), `mono_tief` (below 150 Hz not mono),
  `groove_lose` / `groove_starr` / `groove_versetzt` (drum hits against their grid, 1/16 or 1/32 or triplets, from the notes as they play), `bogen_flach` (no build or drop).
- **Sections:** the project markers inside the range, else blocks of `takte_je_block` bars (1 to 64, default 4 up to
  32 bars of range, else 8). `abschnitte` carries level, brightness, sounding tracks and a `marke` (`drop`, `aufbau`,
  `abfall`) per section.
- **Answer:** `{rev, von_beat, bis_beat, tempo_bpm, taktart, takte_je_block, anzahl, begrenzt, tonart, rollen, abschnitte,
  befunde[{art, schwere 1-3, takt_von, takt_bis, spuren, wert, text}], weitere, zeilen, ungeprueft, grenze, gehoert: false}`.
  Only the 24 loudest tracks are measured. `quelle`, `vergleich` and `fein` are ignored.
- **The limit:** it is a measurement, not a hearing: `gehoert` is always `false`. The thresholds are rough rules for club
  music, roles are guessed from device and name, key and groove read only the notes. `ungeprueft` names what was not
  looked at (no key set, audio tracks, no kick or bass track). Say "measured, not heard" when you pass a finding on;
  a finding is a reason to listen, not a verdict.
- **Use for:** masking between two tracks, the worst conflict in the project, mono bass, resonance, likeness to a
  reference.
- **Limits:** against a reference there is no overlap and `hinweise` speak only about the source. The comparison is tonal
  and loudness-matched (`versatz_db` = median of the band differences). `vergleich` equal to `quelle` is refused. Over
  6 minutes of material it samples.

### analyse_referenz
- **Measures:** a reference (a file path, a catalogue sha, or a project strip) the same way as a strip: loudness, stereo
  and spectrum, no time picture.
- **Actions:** `liste`, `messen` (read-only), `merken` (stores it under `name` and `rolle`, or `projekt {quelle}` keeps a
  strip of the open project), `loeschen` (moves the file to a bin folder), `groove`, `kicks` (below). `dauer_s` 4..900.
- **Range:** `von_s`/`bis_s` when given; else, for a file longer than 2 x `dauer_s`, the loudest window; else the whole
  file (up to 900 s).
- **Cost:** render (seconds).
- **Errors:** `referenz_unbekannt`, `quelle_unbekannt` 404, `format_falsch` 422.
- **Use for:** naming the target before you compare a strip or the master with `proj_analyse`.
- **`groove {gruppe_id}`:** the groove of the Drums and Bass stems of a stems group (from `proj_stems`) per bar; `bass_takte`
  0..8 (default 2), `fenster_takt`, `neu: true` measures again, else the kept result answers at once. It gives a short
  summary, `takt1_beat` (project beat of bar 1) and `datei` (the full result).
- **`kicks {referenz, ordner | dateien}`:** ranks candidate kick files by fit to the reference (`referenz {gruppe_id,
  fenster_takt?}` = its Drums stem, or `{pfad}`), best first, `anzahl` 1..20 (default 8). `ordner` is searched to depth 6
  (at most 2000 files). The winners go to `kits {aktion: aus_dateien, dateien, name, normieren_db}`. It may take minutes and
  waits up to 15 min.
- **Both need** Drums (groove: and Bass) stems with a warped Drums clip: `stems_fehlen`, `raster_fehlt`; `stems_laeuft` and
  `beschaeftigt` while another run goes.

### proj_lautheit
- **Measures:** loudness of every sounding track alone through its group and the production master, then all together,
  plus groups and returns.
- **Answer:** `spuren[{spur_id, nr, name, lufs_i, lra, true_peak_dbtp, spitze_db, stumm, unter_messgrenze}]`, `summe`,
  `gruppen`, `returns`.
- **Parameters:** `von_beat`, `bis_beat`, `je_takte` (1..256 bars).
- **Curve:** `je_takte` adds `verlauf` from the same renders, so ask for the whole song at once: `{je_takte, takt_beats,
  grenzen_beat, takt, summe{lufs[], true_peak[]}, spuren, gruppen, returns}` with one value per window, rounded to 0.1.
  `lufs` is the gated loudness of that window alone (`null` = silent or below the floor); the `lufs_i` of an entry stays
  the whole range.
- **Cost:** render, longer than `proj_analyse` (all tracks). **The transport must be stopped** (`transport_laeuft`); other
  refusals: `ki_gestoppt`, `beschaeftigt`, `export_bereich`, `host_insert_echtzeit`, `audio_fehlt`.
- **Writes:** it freezes unfrozen Surge tracks in real time first (needs the Surge host: `wirt_fehlt`, `wirt_fehler`). It is
  refused while a plugin stage is active.
- **Use for:** the loudness of each track against the others, the sum's LUFS, LRA and true peak before an export.
- **Limits:** `stumm: true` means not playing, not quiet: `grund ruht` (all clips in the range rest, with `ruht_clips`) or
  `grund clip_stumm` (all clips are muted audio clips, with `stumme_clips`) names the reason when it is the clip. A track
  below -70 LUFS reads `unter_messgrenze: true`, `stumm: false`. A group or return measured alone through a non-linear chain
  (compressor, limiter) is not its share of the mix. A sidechain compressor keeps ducking, so its key track must sound in
  the project.

## Neighbours (state, structure, previews; they do not measure sound)

| Tool | Gives | Note |
|---|---|---|
| `lage` | clock, decks, places, mixer values, `ins_gr` (gain reduction of the project insert stages) | a fader at -200 is closed; an absent value is unknown, never 0 dB |
| `warte` | waits for bars on the master clock, then `lage` | `uhr_steht` when the clock is still for 10 s |
| `proj_lage` | tracks, clips, `noten_zahl`, MIDI stage counters (`verloren` should stay 0) | gives the ids `proj_analyse` needs |
| `proj_noten` | reads the notes of a MIDI clip (`noten`, `ton_zaehlung`, `wahl` to narrow), or reads or detects (`erkennen: true`) the notes of an audio clip | audio: one voice; more than one note at a time is `noten_mehrstimmig` (separate stems first); `qa`/`qe` are source seconds, not beats |
| `proj_warp` | the warp of an audio clip: markers, and the transients and the tempo (`mittel_bpm`, `min_bpm`, `max_bpm`) it found in the source | reads, changes nothing; the grid itself is `track-analysis` work |
| `klang_runde` | renders and measures one-knob variants of a Baukasten track, offers 3 on places B, C, D | writes places; up to 60 s |
| `take_vorhoeren` | plays a take instead of the comp | for the human's ear, measures nothing |
| `verwandt` | `passt_zu` (key neighbour, tempo within 6 %), `aehnlich`, `gemacht_aus`, `steckt_in` | empty = nothing known, not nothing there |
| `bestand_karte` | counts per sound type: ready, needs the workshop, live only | call it before building sounds |
| `harmonie` | **writes** the harmony lane the Strudel streams follow; `probe: true` only checks the symbols | `studio status.harmonie.fremd` counts notes outside it |
| `modul_tonart` | **writes**: moves the module to the key of the master deck | one undo step |

## Offline, outside the hand

- **Workshop** (`djk/workshop/werkstatt/`, run from `djk/workshop` with
  `nice -n 19 ionice -c3 .venv/bin/python -m werkstatt.<module>`):
  - `lauf_raster`: tempo map;
  - `lauf_phase`: grid phase against the kick, writes only with `--schreiben`;
  - `lauf_zeitkarte`: time map per track, read-only;
  - `kick_meter.py`: kick onset per beat;
  - `loudness.py`: BS.1770-4 loudness.

  The procedure is in `track-analysis`.
- **A cargo example, not a tool of the hand** (`djk/instruments/modular_dsp/examples/regler_analyse.rs`): per Baukasten
  knob, whether and how much it changes the sound, measured against the default. It renders 2 bars at 128 BPM per
  position and prints a German table with the classes "wirkt nicht" / "leise" / "deutlich" / "stark". From the hand the
  same question is `klang_runde`.
- **`measure_cost.py`** measures CPU cost of a graph, not sound.
