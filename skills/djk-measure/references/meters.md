# The meters, one row each

Cost: **now** = reads a buffer (under 0.1 s), **bars** = waits real bars of music, **render** = renders offline and runs an
FFT (seconds, and other render runs wait). Read-only unless the row says it writes.

The tool texts of the meters are summaries; `proj_befehl {werkzeug: "<name>"}` gives the full text with every field,
refusal and limit, and wins over this file where they differ.

## Live meters (the set as it plays)

### pegel
- **Measures:** sample peak per channel after its fader, over the last `sek` seconds (1..10, default 3).
- **Channels:** `strom/<n>` (a stream's own output, before the fader), `spur/<k>`, `grp/<k>` (after the fader),
  `deck/1..2`, `pad/1..2`, `place/5..8`, `loops/1` (the strips of the places A to H and the loop player L), `ret/<k>`, `pm` (production master), `master`, `cue`.
- **Answer:** `kanaele{<name>: {n, max_db, median_db}}`; `-200` = silence; `nur_hoerbar: true` drops channels at or
  below -90 dB.
  With `nur_hoerbar` and nothing audible the answer is `{"kanaele": {}}`; where it has `still: true` and `kanaele_gesamt`, the
  studio runs and nothing plays, and the `text` says so (a different text when the level route has no data at all).
- **Cost:** now.
- **Use for:** clipping, the master peak against the set limiter ceiling (default -1 dBTP; `einstellungen {aktion: lesen, id: "audio.kern_limiter_dbtp"}` gives this studio's `wert` and `quelle`; nothing here enforces a master level), the kick leading, whether a channel plays. The ceiling is the human's to set (`nur_mensch`, and it needs a restart).
- **Limits:** peak, not loudness. Behind a closed fader it reads -200 whatever the source plays; with a silent master the answer names the container fader that is closed (`lage pad/1/fader`), and as Cypher you may open it as a ramp.
- **PFL:** `regler <kanal>/pfl` on a deck, pad, bus or stream (`erz/<n>/pfl`) puts the channel on `cue` without it reaching the master; the human's headphones hear it too, so say so first (`djk-live` `references/ears.md`).
- **pm against master:** `pm` is read after the production master fader, before the glue compressor, `master/pegel` and the set limiter; `master` is read behind them. pm above `master` is no error: with a loud sum the limiter holds `master` at its ceiling while `pm` keeps rising and can read above 0 dBFS. The gap is what the limiter takes off, and an export taken at `pm` (the default) is over the ceiling by that much. Measured with one test tone through the production master: `pm` and `master` agree to 0.02 dB up to the ceiling, above it `master` stays at -1.1 dBFS while `pm` follows the master fader dB for dB (n=1 tone, one session).

### spektrum
- **Measures:** the last frame of the analyser, 29 third-octave bands from 24.8 Hz to 16 kHz, in dB (a full-scale sine
  reads about 0 dB).
- **Source:** chosen with `regler spektrum/kanal`: 0 off, 1..9 the containers A..L (`deck/1`, `deck/2`, `pad/1`, `pad/2`, `place/5..8`, `loops/1`), 10..13 `bus/1..4`, 14 the master sum.
- **Answer:** `{leer, kanal, rahmen, alter_ms, veraltet, baender[{hz, db}]}`.
- **Cost:** now. After switching the source, `leer: true` is normal for about 100 ms; `veraltet` when `alter_ms` > 500.
- **Use for:** where the energy sits, whether the low end is empty or crowded.
- **Limits:** one source, one frame, no average. Read it several times or use `mischung` for an average. The sources are
  containers, buses and the master, no single Baukasten stream (a stream is heard through the container that plays it): for
  `erz/5..7` and `erz/9` use `oszilloskop` (envelope) or `mischung {strom}` (six bands per bar, sharpness).

### oszilloskop
- **Measures:** the 1 ms envelope of one channel over `sek` seconds (1..15, default 5). It gives the peak and when it
  happened, RMS, onsets (a hit is found when a 10 ms block rises 6 dB over the quietest block after the peak of the hit before; 50 ms dead time, so a flam of 30 ms is one onset), pump depth (`pumptiefe_db`, and `pump_je_schlag` per beat), click
  suspects (a spike more than 20 dB over both neighbours) and a one-line envelope.
- **Channels:** `deck/1..4`, `erz/1..4` (`erz/4` = the production sum), `erz/5`, `erz/6`, `erz/7`, `erz/9`, `erz/10` (the Baukasten
  streams, before their fader; `erz/10` needs a core of 2026-12-05 or later; the studio has no stream 8), `pad/1|2`, `master`
  (before the master fader and limiter), `cue`. A deck that is not loaded reads as silence.
- **Answer:** text plus JSON; times are ms before the end of the window. The pump line reads `Pump depth: <x> dB per beat`:
  one number for the whole window, the mean swing of the low band over the whole beats in it (beats whose low band stays
  under -60 dB do not count). Without a tempo, or with less than one beat of data, it reads `unknown`. A second line,
  `Pump per beat`, and the field `pump_je_schlag` give each beat of the window, oldest first: `tiefe_db` (the dip of that beat) and
  `min_pos` (where in the beat the minimum sits, 0 to 1). A dip that always sits at the same position is a pump that
  follows the kick; a depth that changes from beat to beat is not.
- **Cost:** now. `kein_ring` (409) = the core writes no envelope ring (core off); `kein_ring_kanal` (409) = this running
  core does not write that channel (an older core: restart the studio). Fallback: `pegel spur/<k>` and `pegel strom/10`.
- **Use for:** sidechain pumping on a bass or pad channel, whether the hits land, click suspects.
- **Limits:** an envelope, not samples: a click is only a suspect. It taps after EQ and filter, before the fader. Pump
  depth on a drum channel is only the decay of the hits. `pumptiefe_db` itself is one number for the window; the per-beat
  values are in `pump_je_schlag`. When both are missing (`unknown`), the one-line
  envelope still shows a gap on every kick (one test studio gave the envelope and no pump number; the cause was not
  checked): read the gap, say that no depth in dB was read.

### hoeren
- **Measures:** a track deck or a SEQ place (`deck` 1..4) behind its fader over `takte` bars (1..16, default 4). Six bands: sub 30-90, low 90-250,
  low-mid 250-800, mid 800-2000, presence 2000-6000, high 6000-16000 Hz. It also gives K-weighted loudness and peak,
  overlap with the running master per band, the level difference, an EQ proposal and a bass-swap hint.
- **Answer:** `neu`, `laufend`, `ueberdeckung`, `vergleich{trim_vorschlag_db, ...}`, `sync{..., validiert: false}`,
  `urteil`, `gruende`.
- **Cost:** bars. Wait the `takte` window out, and start the deck with `deck_start` first. Fewer than 90 percent of the
  expected 1 ms records in the window answer `zu_wenig_gehoert` (409, with `saetze` and `erwartet`); `kein_kernstand` (409)
  = the place holds no track and no SEQ deck. A place with a groove machine, stems or the Strudel module, and the loop player, cannot
  be heard with `hoeren`: read `pegel deck/N` (or `pad/N`) and `spektrum {kanal: 1..4}`.
- **SEQ place:** a place that carries a SEQ deck (`deck` = the place number 1..4) is heard the same way: no `deck_start`,
  the project transport (`proj_transport start`) must run and the pattern must not be muted.
- **Writes:** nothing. It is a measurement and no gate: faders, trim, deck start, jumps and hot cues are open to Cypher,
  only the ramp rule (`nur_rampe`) stays.
- **Use for:** before a blend. Does the new track mask the bass of the running one, is it louder, which trim, does the bass swap fit?
- **Limits:** `sync_ms` is not validated (it jumped up to 9.75 ms between windows) and does not enter the verdict; the grid is `track-analysis` work. `trim_vorschlag_db` comes only for a closed deck;
  `trim_unbekannt` after a server restart.

### mischung
- **Measures:** the master over `takte` bars (1..16, default 4): a probe every 500 ms, a power-averaged 1/12-octave
  spectrum, silent or stopped probes dropped.
- **Parameters:** `ziel` (techno, house, deep_house, dub, techstep, minimal), `tonart` ("Am", "Camelot 8A"), `je_takt`
  (adds `takte_je`: the one-line verdict for every bar, so the bar where it turned harsh is visible), `strom` (below).
- **Answer:** `baender{sub, bass, mitte, praesenz, luft}` in dB against the genre target (loudness matched, + = more),
  `terz`, `chroma`, `tonart{name, passt 0..1, staerkste}`, `lufs_s`, `lufs_m_mittel`, `peak_db`, `korrelation`,
  `ziel_grob`, `urteil`. `tonart` also has `staerkste_anteil` and `schwach_belegt`: true when the strongest pitch class
  holds under 10 percent (a nearly flat profile, as on kick-heavy material); the `urteil` then says the key is not judged
  and points to `proj_noten`, instead of "does not show".
- **Cost:** bars (the whole `takte`); with `strom` now (see below).
- **Use for:** the direction of the master against a genre, and whether the key fits.
- **Limits:** the curves are coarse (`ziel_grob` is always true), never a fader target. Chroma is estimated from the
  spectrum. `peak_db` is neither true peak nor held since a reset.
- **The genre curves:** six hand-set curves (techno, house, deep_house, dub, techstep, minimal) of eight anchor
  levels from 30 Hz to 16 kHz, in dB against 1 kHz. The file says so itself: "ROUGH ... not measured from reference
  tracks. Use them as a direction, not as a verdict." Their source is a rough club tilt. For another genre, or when the
  target matters, measure a track you want to sound like (`analyse_referenz`, below) instead of trusting a curve. Ambient
  and drone have no curve: `deep_house` is the nearest, as a direction only (the card G15 in `djk-craft` says why).

#### mischung with `strom`: per stream and per bar

- **Measures:** `strom` (up to 8 of the channels of `oszilloskop`) switches to a per-stream, per-bar check. It looks back
  at the last `takte` whole bars (1..8) in the 1 ms envelope ring, so it answers at once. The ring holds about 15 s: at a
  slow tempo fewer bars come back (`takte_geliefert`). `ziel` defaults to techno.
- **Answer:** `stroeme{<name>: {urteil, takte[{takt, urteil, scharf_db, einsaetze, rms_db}]}}`, `tonart?`, `tonklang?`,
  `grenzen`. A bar line says `silent`, `sharp` (2-6 kHz against the 90 Hz-2 kHz body over the genre target by 4 dB or more
  as the bar mean, or 9 dB or more in its loudest 100 ms), `busy` (17 onsets or more per bar on a tonal stream) or `ok`, and
  always the onsets. The onset detector keeps a 50 ms dead time, so about 37 per bar at 128 bpm is its ceiling (the old 100 ms pause capped it near 18, so `busy` is now reachable at fast tempos).
- **`strom` takes channel names or numbers:** `["erz/1", "erz/2"]`; a number N means `erz/N`, so `[1, 2, 3]` is `erz/1..3`.
  A wrong entry is refused with the valid channels. `erz/10` on a core without its ring slot comes back under
  `ungeprueft: true` with the reason, and the other channels are still judged (asked alone it is a 409).
- **`raster`, the grid verdict.** Per stream `raster {art, anteil_auf_raster, median_ms, einsaetze, swing_ms?, urteil}`: do the
  onsets lie on the bar grid? It tries the 16th grid, the 16th grid with every second 16th late by the swing the stream shows
  and the 8th-triplet grid, and names the best fit; an onset within 12 ms of a grid position is on it, and below 70 % a bar
  reads `off the grid` in its line. A bar needs 6 onsets, master, deck, pad and cue are not judged. The detector dates an
  onset within about 2 ms, so the verdict holds for straight 16ths up to 200 BPM in 4/4 (a 16th of 73 ms or longer); above that
  no verdict is given instead of a false one. The field `grenzen` repeats the limits: a hit within 50 ms of another is one
  onset, and a hit on a tail that has not fallen 6 dB (a long open hat or a pad under the hits) is not found.
- **Roles:** master, deck, pad and cue are judged against the genre target as sums (density only said). A stream whose
  pattern holds no pitch (hats, claps, one-shots) is named percussion and not judged for sharpness; a tonal stream is judged on its own.
- **`maskierer`** `[{strom, klaenge, gegen, praesenz_db, melodie_praesenz_db, differenz_db, urteil}]`, only when there is
  one: a kit or sample stream whose 2 to 6 kHz level before its fader is at most 3 dB under the melody's, or above it, is a
  possible masker. The melody is the tonal stream with the highest mean pitch among `strom`. Read it before `scharf_db`
  when a lead will not stand out.
- **`tonklang`:** the PLANNED notes of the streams (the pitches of the evaluated pattern of `erz/1..3`, `5..7`, `9` over 8
  bars, so `note(cat(...))` and chords count; the pattern text only where the evaluation is missing): this is what is
  written, not what sounds. Per stream `noten`, `ausserhalb_anteil` (share outside the key), `urteil`; `paare` for pairs a
  semitone apart while at least one lies outside the key (B/C and E/F inside the key are no clash; octave and timing
  ignored). Degrees that follow the harmony lane cannot clash. The key comes from `tonart`, else the harmony lane, else a
  playing deck.
- **`vergleich: true` with exactly two channels in `strom`** (the kick and the bass, say) adds `vergleich {a, b, baender_db,
  differenz_db, fuehrt_unter_120_hz, zeile}`: the mean level of each channel per band over the bars where it sounds and the
  difference a minus b. The ring has six bands and none ends at 120 Hz, so the sub band (30-90 Hz) decides who leads
  (`fuehrt_unter_120_hz`: a channel, `gleich` within 1.5 dB, or `keiner` when one is silent); the 90-250 Hz band is only in
  the difference. Another number of channels is refused with `vergleich_ungueltig`. It reads levels, not masking in time.
- **Limits:** the presence band is wide, the targets are rough, and nobody has heard these verdicts yet.

### analyse_live
- **Measures:** the last 0.34 s of the master as it goes out (the DJ master sum after its fader; in the live container
  that is the whole set including the Studio). It gives the spectrum (30 bands, or 120 in 1/12 octave with `fein`),
  stereo (correlation, `korrelation_min` over 400 ms windows, width in dB, four bands below 120 / 120-500 / 500-4000 /
  above 4000 Hz), sample peak, RMS, true peak (4x oversampling) and LUFS-M.
- **Master meter:** `master{lufs_m, lufs_s, lufs_i, tp_max_dbtp, korrelation, dauer_s, luecke_s, steht}`.
- **Standstill:** `stillstand {still, still_seit_takten, zeile}` (`null` when the page server does not answer): `still` is true when
  no pattern, sound (`klang` write, scene load) or mixer move was seen for 8 bars at the current tempo; `zeile` says it in one
  sentence. It is the time of the last write the page server saw, not an audio reading: a move on a hardware controller counts
  only as the core echoes it, a stream never written since the server started counts from the server start (`quelle seit_start`),
  and the tracks of a jam are not read. `stillstand.stroeme [{kanal, seit_takten, quelle}]` and `stillstand.mischer {seit_takten,
  quelle}` give the bars since each sounding stream and the mixer last changed and by which kind of write: one frozen stream
  among moving ones shows there and not in `still`.
- **Answer:** `{leer, grund}` when the engine does not run, else
  `{w, steht, stumm, spektrum, stereo, spitze_db, rms_db, true_peak_dbtp, lufs_m, master}`.
- **Cost:** now.
- **Repetition:** it also carries `gewissen {hoechster, faellige}` when a stream holds the same material for long: a
  reading of repetition, not of sound (`djk-live` `references/counter.md`).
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
- **Resonance:** the hint `resonanz` of a track strip leaves out the fundamentals of the notes that track plays in the range, so
  a sub bass on its root is no resonance. For any other strip (group, return, master, an audio track) every peak is still a candidate.
- **Comparison:** `vergleich` with a second strip gives the **overlap** (`anteil` = share of time both are above -60 dB
  and within 9 dB). It also gives `hinweise` (`bass_nicht_mono`, `true_peak`, `resonanz`, `ueberdeckung_tief`).
- **Parameters:** `vergleich` (a strip or a reference `{art: datei|referenz, ...}`), `von_beat`/`bis_beat`, `fein`,
  `alle_paare` (masking over all pairs of up to the 24 loudest tracks, the 5 worst with a proposed EQ move),
  `urteil` (the judgement view, below) with `takte_je_block`, and `ohne_master` (render without the production master stages
  and fader, so the strip is read before the master chain; the group chains, sends and returns stay as the mix has them; the
  answer says `messpunkt: "vor_master"`; in `urteil` the master entry is then the sum before the master chain).
- **Cost:** render (2.6 s with a comparison, measured on a 4-bar module; longer ranges take longer). Another render, freeze, export or loudness run answers `beschaeftigt` 409; the same request twice
  waits for the one running and gets its answer, except `urteil`, which does not wait: a second call during a run gets `beschaeftigt`. It runs while the transport plays, except when an unfrozen Surge track with notes must be frozen first
  (`transport_laeuft` 409).
- **How long, in real life:** `urteil` and `alle_paare` run as a job (the tracks render in parallel). The call answers after
  `warte_s` (default 300, at most 1500) with `{zustand: "laeuft", auftrag_id, gesamt, fertig, laeuft_s}` and the run goes
  on: ask again with `{urteil: true, auftrag_id}`, read the progress with `{stand: true}`, cancel with `{abbrechen: true}`
  (it frees the output lock). A run nobody asks about for 20 minutes cancels itself, and a second run during one answers
  `beschaeftigt`. Every answer carries `rechenzeit_s`; time it on your own project and plan one round per correction,
  measuring only the section you changed (`von_beat`, `bis_beat`). Tool limits: `proj_analyse` 30 minutes,
  `proj_lautheit` and `proj_export` 80 (then `hand_frist`; the run may still finish).
- **Writes:** nothing. Proposals carry `befehle`; hand them to `proj_aendern` (one undo step) if you take them.

### `proj_analyse {urteil: true}`: an ear while you produce

- **What it does:** renders every sounding track of the range and the master once, measures them, reads the notes of the
  project and answers a short list of findings, worst first, one line each: `#1 high | bars 5-8 | Kick + Bass |
  bass_maskierung | ...`. Kinds: `bass_maskierung` (kick or drums and bass share 40-127 Hz at the same time),
  `schaerfe` (2-5 kHz holds a large share of the mix), `tonart_clash` (notes outside the project key or harmony lane),
  `pegel_zu_leise` / `pegel_zu_laut` (outside the rough window of the track's role), `mono_tief` (below 150 Hz not mono),
  `groove_lose` / `groove_starr` / `groove_versetzt` (drum hits against their grid, 1/16 or 1/32 or triplets, from the notes as they play; a run of at least 5 hits at
  0.18 beat or closer, a roll, is left out of `groove_lose` and named in `ungeprueft`), `bogen_flach` (no build or drop).
- **Sections:** the project markers inside the range, else blocks of `takte_je_block` bars (1 to 64, default 4 up to
  32 bars of range, else 8). `abschnitte` carries level, brightness, sounding tracks and a `marke` (`drop`, `aufbau`,
  `abfall`) per section; `abfall` means the level fell by 4 dB or more against the section before (measured, not a project marker).
- **Answer:** `{rev, von_beat, bis_beat, tempo_bpm, taktart, takte_je_block, anzahl, begrenzt, tonart, rollen, abschnitte,
  befunde[{art, schwere 1-3, takt_von, takt_bis, spuren, wert, text}], weitere, zeilen, ungeprueft, grenze, gehoert: false}`.
  Only the 24 loudest tracks are measured. `quelle`, `vergleich` and `fein` are ignored.
- **The limit:** it is a measurement, not a hearing: `gehoert` is always `false`. The thresholds are rough rules for club
  music, roles are guessed from device and name, key and groove read only the notes. `ungeprueft` names what was not
  looked at (no key set, audio tracks, no kick or bass track). Say "measured, not heard" when you pass a finding on;
  a finding is a reason to listen, not a verdict.
- **Where the verdict misleads** (each point is in the code; the first four were also seen once on a real project, n=1):
  - `pegel_zu_leise` / `pegel_zu_laut` compare a track with a rough window for its guessed role, against the whole mix
    while the track sounds, and only where at least two tracks sound. `rollen` shows the guess (a texture or a
    downlifter is `other`). A "too quiet" finding is no longer made in a section marked `abfall` (a fall of 4 dB or more against
    the section before, as in a break); `ungeprueft` names the bars it held back. A part that is quiet on purpose in a section
    that did not fall that much is still flagged, and "too loud" is not held back anywhere.
  - `bass_maskierung` fires only when the bass lies within 9 dB of the kick. A bass 16 dB under the kick raised no
    finding: no finding is not proof of a clean low end. It showed up after the bass had been raised.
  - `bogen_flach` has two ways to fire: the section levels spread less than 2.5 dB with at most one track more or fewer
    sounding, or the loudest section (taken as the drop) stands out less than 3 dB over the intro and over the outro (only over
    the other end when it is itself the first or last section). The finding says which sections it compared. It reads section levels
    of the mix, so the limiter and a hot kick that keep intro and outro as loud as the drop make it fire; a project with fewer than
    three sections with a level is not judged.
  - `mono_tief` counts a track's low band only where it is above -50 dB (it was -60 before: a tail at -59 gave a `high`
    finding for a track that hardly played there). A track just above the floor can still be flagged: look at its level in the
    section (`proj_lautheit {je_takte}`) before you fix anything.

  - `groove_starr` says the hits sit exactly on the grid. That is a fact, not a fault: for techno it is often meant.
  - The role windows and thresholds are written for four-on-the-floor club music. For a sparse, slow or ambient piece
    they flag normal things.
- **When the verdict does not fit,** keep a measurement of the track you want to sound like and compare with that
  (`analyse_referenz` below): a reference is a real track, a role window is a rule of thumb. `urteil` itself ignores
  `vergleich`, so the comparison is a second call with `quelle` and `vergleich`.
- **Use for:** masking between two tracks, the worst conflict in the project, mono bass, resonance, likeness to a
  reference.
- **Limits:** against a reference there is no overlap and `hinweise` speak only about the source. The comparison is tonal
  and loudness-matched (`versatz_db` = median of the band differences). `vergleich` equal to `quelle` is refused. Over
  6 minutes of material it samples.
- **A strip is rendered alone, the others silent.** A compressor keyed by another strip of the project should still
  duck in that render (the `proj_lautheit` text says so); a key from a deck or a Baukasten stream is live only. One
  probe of a bass with its duck stage on and off read identical numbers (n=1, not explained). So when a single-strip
  reading shows no difference, do not conclude that there is no duck: compare two `proj_export` runs of the whole range
  with the stage on and off (`lufs_i`, `lra`, `limiter_db_max`). No tool shows the gain reduction over time.
- **Before and after:** `analyse_referenz {aktion: merken, name, rolle, projekt: {quelle, von_beat, bis_beat}}` keeps
  the measurement of a strip as it is now. Change one thing, then `proj_analyse {quelle (the same strip), von_beat,
  bis_beat (the same range), vergleich: {art: referenz, id}}`. `abgleich.abweichungen` names the bands that moved by
  3 dB or more (an empty list = within 3 dB), `abgleich.versatz_db` is the level shift taken out; the loudness change is
  in `lautheit` of `quelle` against `vergleich`. The kept reference is the measurement of that moment, not a live
  link. Without a kept reference, read the same meter over the same window before and after and subtract.

### analyse_referenz
- **Measures:** a reference (a file path, a catalogue sha, or a project strip) the same way as a strip: loudness, stereo
  and spectrum, no time picture.
- **Actions:** `liste`, `messen` (read-only), `merken` (stores it under `name` and `rolle`, or `projekt {quelle}` keeps a
  strip of the open project), `loeschen` (moves the file to a bin folder), `groove`, `kicks` (below). `dauer_s` 4..900.
- **Range:** `von_s`/`bis_s` when given; else, for a file longer than 2 x `dauer_s`, the loudest window; else the whole
  file (up to 900 s).
- **Cost:** render (seconds).
- **Errors:** `referenz_unbekannt`, `quelle_unbekannt` 404, `format_falsch` 422.
- **Use for:** naming the target before you compare a strip or the master with `proj_analyse`; measuring a recorded
  take (below, `mix_aufnahme`).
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
- **Parameters:** `von_beat`, `bis_beat`, `je_takte` (1..256 bars), `ohne_master` (see below).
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
  (compressor, limiter) is not its share of the mix. A track's own number runs through the production master by default:
  with a limiter on the master, loud strips read the same true peak (one probe: every loud track sat on the limiter
  ceiling) and the values stop adding up. `ohne_master: true` renders without the production master stages and its fader,
  so the tracks stay additive after the master was raised; the answer says `messpunkt: "vor_master"`. Use it when the master
  is already pushed, and read the loudness of the whole song from `proj_export`, not from this view. A compressor keyed by another track keeps ducking in the render, so that key track
  must not be muted (a key the project mutes gives no key); a key from a deck or a Baukasten stream (`erz`) is live only
  and never ducks here.

### proj_export as a measuring loop

- **Measures:** the written file, not the mixer: `lufs_i`, `lra`, `true_peak_dbtp`, `spitze_db`, and `limiter_db_max`
  (how deep the set limiter would work, 0 = never). The set limiter sits behind the export tap and does NOT see a `lim`
  stage of the production master chain: for that read `pm_limiter_db_max` (largest reduction), `pm_limiter_db_p95` and
  `pm_limiter_stufen` (active `lim` stages, 0 = none). `abgriff` is `produktion` (default, before the DJ glue and the set
  limiter) or `set` (after the set limiter). The sum equals `proj_lautheit` of the same range within 0.1 LU. The
  render is `djk-production` work; this is how to read it. A write of a test instance can land in a RAM folder that is gone
  after a restart: the answer says `fluechtig: true` then, and the file has to be copied out first (the same field is on
  `proj_export_spuren`, `proj_stems` and `mix_aufnahme`).
- **Target check:** with `ziel {lufs_i, true_peak_dbtp}` it answers `ziel_pruefung` (`lufs_abstand`, `tp_abstand`:
  measured minus target, + = louder) and `ziel_ok`, for the master and for every delivery file (`abgaben[].ziel_pruefung`).
  **`ziel_ok` ignores the loudness distance:** it is false only when a true peak is over the ceiling, and `null` when a
  file lacks the measurement its target needs. A master 1.7 dB too quiet still reads `ziel_ok: true` (seen once, n=1): read
  `lufs_abstand`.
- **What `ziel_ok` did:** `ziel_regel {lufs_abstand, lufs_toleranz_db, tp_abstand, tp_toleranz_db, text}` states it in the
  answer: the distances of the master and the tolerance used (loudness none, true peak 0 dB). The mix is never normalised
  or limited to the target; the check only reports.
- **Delivery files** (`abgabe`) are measured again on the delivery file. `tp_ueber` says its true peak is over the
  ceiling; a sample rate conversion can lift a peak that was on the ceiling before (seen once).
- **Cost:** about a minute for two minutes of music on a loaded test studio (n=1); cheaper than `proj_lautheit` with a curve.
  The loop to correct against a loudness target is: export, read the numbers, change one
  thing, export again. A stage keyed by a deck or `erz` does not duck in the file (`dj_schluessel: true`).

## Neighbours (state, structure, previews; they do not measure sound)

| Tool | Gives | Note |
|---|---|---|
| `geraete_lage` | audio inputs (`pegel_db`, `verbunden`, `frei_fuer_cypher`) and the `controller` list (`platz`, `port`, `name`, `da`, `gesperrt`, `verbunden`), `midi.gesperrt` | `null` = unknown, `-200` = silence; an input the human did not release is `frei_fuer_cypher: false` |
| `wave` | `lies {clip_id or pfad or sha}`: frames, seconds, peak dBFS, LUFS and the edit list of a file or clip, no render | the cutting actions are `track-analysis` work |
| `inhalt` | `{clip_id or sha, arten: [tonarten, lautheit, kurve, groove, akkorde, abschnitte]}`: the analysed content of a source | cheaper than `proj_noten {erkennen}` for a key; the procedure is in `track-analysis` |
| `ohr` | `start`, `lesen`, `stopp`: an audio model hears the master (costs money, budget cap) | a starting value, never a verdict; operated in `djk-live` |
| `lage` | clock, decks, places, mixer values, `ins_gr` (gain reduction of the project insert stages) | a fader at -200 is closed; an absent value is unknown, never 0 dB |
| `warte` | waits for bars (`takte`) or for a bar number (`bis_takt`) on the master clock, then `lage` | `uhr_steht` when the clock is still for 10 s; `bis_takt` has no such check and ends at its deadline |
| `proj_lage` | tracks, clips, `noten_zahl`, MIDI stage counters (`verloren` should stay 0) | gives the ids `proj_analyse` needs |
| `proj_noten` | reads the notes of a MIDI clip (`noten`, `ton_zaehlung`, `wahl` to narrow), or reads or detects (`erkennen: true`) the notes of an audio clip | audio: one voice; more than one note at a time is `noten_mehrstimmig` (separate stems first); `qa`/`qe` are source seconds, not beats |
| `proj_warp` | the warp of an audio clip: markers, and the transients and the tempo (`mittel_bpm`, `min_bpm`, `max_bpm`) it found in the source | reads, changes nothing; the grid itself is `track-analysis` work |
| `mix_runde` | renders up to three candidate changes of the mix against A at equal loudness (`start {kandidaten: [{text, befehle}]}`, then `lage`, `hoeren`, `waehlen`, `zurueck`, `ende`; `noten_vorschlag` for note problems) and answers per place `hoerbar`, `pegel_db`, `hinweise` | the answer to "does my change do anything at all"; operating it is `djk-production` work |
| `klang_runde` | renders and measures one-knob variants of a Baukasten track, offers 3 on places B, C, D | writes places; up to 60 s |
| `take_vorhoeren` | plays a take instead of the comp | for the human's ear, measures nothing |
| `mix_aufnahme` | records the master mix to WAV files of `segment_min` minutes (1..180, default 60; `start`, `stopp`, `stand`, `projekt` turns a stopped set into a project); `start` also answers `s0` and `beat_start` (the beat of the first sample of the file, not the arrival time of the answer), `stand` the peak of the last 10 s (`spitze_db`), and the recording ends by itself with `platte_voll` under 2 GiB free; `stopp` answers `datei` (the start name, not a file once cut), `sekunden`, `luecken`, `spruenge`, `segmente` (`luecken` and `spruenge` both 0 = clean take) | a set recording is for measuring afterwards: `analyse_referenz {aktion: messen, quelle: {art: datei, pfad}}` (absolute path; without `dauer_s` the first 900 s are read; with `dauer_s`, a file longer than 2 x `dauer_s` is read at its loudest window; `von_s`/`bis_s` override both). Operating it is `djk-live` work |
| `verwandt` | `passt_zu` (key neighbour, tempo within 6 %), `aehnlich`, `gemacht_aus`, `steckt_in` | empty = nothing known, not nothing there |
| `bestand_karte` | counts per sound type: ready, needs the workshop, live only | call it before building sounds |
| `harmonie` | **writes** the harmony lane the Strudel streams follow; `probe: true` only checks the symbols | `studio status.harmonie.fremd` counts notes outside it |
| `modul_tonart` | **writes**: moves the module to the key of the master deck | one undo step |

## Offline, outside the hand

The grid, phase and time-map procedures belong to `track-analysis`. Which knob of a Baukasten graph changes the sound at
all is `klang_runde` from the hand.

### Which way a kick starts (polarity)

- **No tool returns it.** `oszilloskop` is an envelope (level, no sign). `proj_analyse`, `proj_lautheit` and `proj_export`
  give loudness, spectrum and stereo, never samples. A sentence like "the first excursion is positive" cannot come from
  a meter of the hand.
- **Route:** `proj_export_spuren` writes every unmuted track alone, as the mix has it, one file each. With a shell, open
  the kick's file and take the first sample whose absolute value is above 1e-3: its sign is the first excursion. The same
  for the bass file and for each layer of the kick. What counts is that the layers agree, since opposite signs cancel in
  the low end. That a kick "should" start positive is a rule of thumb (Katz 2002, polarity: major kick attacks are usually positive-going, but sampled kicks are often too mangled to tell, so try both and keep the better), not something these tools measured.
- **If one layer is the other way round:** the kick synth has a Polarity knob (Normal, Inverted: exactly the negated
  signal; at Normal its first excursion is positive). Any other source is flipped with an
  `fx-polaritaet` insert (one selector, Off by default). Read the knob numbers with `graphen {name}`, then export the
  track again and read the sign again.
- **Without a shell** say so: "polarity not read". Do not guess it from the name of the sample.
