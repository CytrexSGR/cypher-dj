# Library, search and preparation: details

Read from the code of the MCP tools and the page routes. Codes are the `fehler` field of a refusal.

## The two source registries

They are separate: a track folder goes to `bibliothek_ordner`, a sample folder to `bibliothek_bauen`.

- `bibliothek_ordner` (page route `/quellen/*`) works on the **media library**: music folders that are scanned into the
  track catalogue; the scan produces `material_id`s. Its tool actions: `dazu`, `einlesen`, `stand`, `quellen`.
- `bibliothek_bauen` (page route `/bibliothek/*`) builds the **sample catalogue** (`aktion`: `bauen` (default), `stand`, `quellen`, `dazu {pfad, typ}`
  with `typ` `auto`, `track`, `loop`, `oneshot`). Its folder must lie below the home folder, `/media/<user>` or `/mnt`;
  refusals `quelle_ungueltig` (400), `pfad_ausserhalb` (403), `pfad_fehlt` (404), `pfad_nicht_lesbar` (403).
- A folder added to the wrong one does not show up where you expect it: add it to the other. `bibliothek` (search) shows
  what the track catalogue holds.
- The tablet port of the page refuses `/quellen`. Reading never changes the human's files; the library is written only by
  its own scanner.

## bibliothek_ordner

| Field | Rule |
|---|---|
| `pfad` | absolute path (`dazu`) |
| `name` | up to 40 characters, no `/`, not starting with `-` or a space; omitted: derived, lower case, characters `a-z 0-9 _ -`, a taken name gets " 2"; required for `einlesen` |
| `art` | `track` (default), `sample`, `loop`, `oneshot` |

Refusals: `argument_ungueltig` (400), `unbekannt` (404: no such folder name), `ordner_unerreichbar` (409),
`ordner_scan_laeuft` (409), `quellen_fehler` (503 or 500). A scan that cannot start does not fail the `dazu`.

`stand`: `phase` is `ruht`, `scan`, `katalog`, `fertig` or `fehler`; with `neu` (new tracks), `auftrag` (queued for the night
preparation), `ausgeschlossen`, `ohne_datei`, and `grund` on `fehler`.

## bibliothek_pflege

- `bericht {max}`: `max` 1 to 200, default 50 entries per class. Reads the whole library once (about 2 s) and caches
  the answer for 60 s, so a fresh `ausblenden` shows up in the report after up to a minute. Paths are cut to the name
  of the source folder.
- Classes: `gleiche_datei` (one content at several paths; a mirrored folder pair counts once), `gleicher_klang` (the same
  audio in different files: `behalten` names the one to keep, the others are the copies; `wirkt` is true when hiding a
  copy takes it out of the track list and false when it shares its row with the kept file because both are the same
  work), `fassungen` (one work with different audio: versions, never duplicates), `kaputt` (files that failed the check or
  the analysis), `ohne_angaben` (title, artist, BPM or key missing, with what the analysis could supply), `unerreichbar`
  (the drive is off), `ausgeschlossen` (never prepared: audio books, too short or too long, unknown format). The report
  also has `zeile` (one short line), `tracks`, `zahlen` (count per class) and `ausgeblendet` (the hidden ids).
- `ausblenden`, `einblenden`: `material_ids`, 1 to 2000, each 16 hex characters. They change the hide list of the library browser, no file and
  no library row. A catalogue row disappears from the lists only when all its files are hidden.
- Refusals: `argument_ungueltig`, `mid_ungueltig` (400), `vorbereitung_pflege_fehler` (503 or 500),
  `vorbereitung_ausblenden_fehler` (500).
- `bibliothek_pflege` does not move, delete or tag a file (the separate tool `tags` writes tags on `datei:<sha256>` items in the
  studio's own store, never into the file). A broken file or a missing source is the human's job; report it with the
  count and a few names.

## Search

- `bibliothek {text?, camelot?, bpm?, genre?, max?}`: `bpm` as a range "124-130", `max` 1 to 200 (default 20). Answers
  `material_id`, `pfad_da` (is the file there), `im_bestand` (is it in working stock, so loadable).
- `stoebern {typ, ...}`: `typ` is `track`, `loop`, `oneshot` or `strudel`. Filters that do not fit the type are refused
  (`filter_nicht_anwendbar`, `suchfeld_nicht_anwendbar`), `limit` up to 200, `status` `ready`, `prepare` or `missing`,
  search fields such as `artist:` and `folder:`. `energie` 0, 1 or 2 applies to tracks only; `camelot` takes neighbours.
- `verwandt {item}`: `gemacht_aus`, `steckt_in`, `passt_zu` (tempo within 6 %, neighbouring key), `aehnlich`, `daraus`,
  `enthaelt`. An empty list means unknown, not nonexistent.
- `tags`: `lesen`, `setzen` (up to 500 items with up to 20 tags each, all or nothing), `suchen`, `vokabular`,
  `gespeichert`, `merken`, `vergessen`. A refusal has the form `{ok: false, grund, text}`.
- `laden {deck, material_id}` puts a prepared track on a deck. It is a deck action with its own refusals (`kanal_offen`,
  `nicht_im_index`): see `djk-live`. For a set, only this holds: a track that is not `ready` must be prepared first.

## Preparation, the runner

Stages of the night run: `pruefen` (is the file decodable), `analyse`, `inhalt` (seven layers: tempo, beats, bars, keys,
mood, loudness, chords), `welle_cue` and `welle_seite` (waveform caches), and `abschnitte` (section suggestions; part of the
night run since 2026-12-16). `eins` (re-checking bar one) does not run at night. `render` never runs from the runner.

- Quiet gate: the run works only after 10 minutes without music. `start` answers 200 in every case. With `pause_grund: musik`
  the runner is started (`gestartet: true`) and waits at its own gate; with the pause file set nothing starts
  (`gestartet: false`, `pause_grund: pause`); a run already active is joined (`beigetreten: true`). The reasons the gate itself
  gives (`stand.ruhe.grund`): `pause`, `cdj` (a stick export runs and wins the machine), `kern` (the core runs but its silence
  flag is missing, older than 15 s or dated in the future: counts as music), `musik` (less than 600 s of silence). A core that is
  off counts as silent.
- Night window by default 01:00 to 08:00 with 3 jobs (a timer, shown in `stand.timer`).
- `pause {an: true}` also stops the run.
- Queue states: `offen`, `laeuft`, `fertig`, `fehler`, `ohne_datei`, `ausgeschlossen`, `ohne_takt` (no beat found: no error, counted
  apart). `auftrag {neu: true}` queues `fehler` and `ohne_takt` again.
- Excluded without error: shorter than 90 s, longer than 20 min, an unknown format, a folder on the `ohne` list.
- Refusals: `argument_ungueltig`, `mid_ungueltig`, `aktion_unbekannt` (400), `vorbereitung_unbekannt` (404),
  `vorbereitung_fehler` (500). A field that does not belong to the action is refused.

The workshop route (`vorbereiten`, `set_vorbereiten`) is separate: it renders at 128 BPM so the track can sit on a
deck. Status values in lists: `ready`, `prepare`, `missing`, `wartet`, `laeuft`, `fehler`, `kein_track`, `unbekannt`.
`vorbereiten` answers `neu`, `vorhanden`, `fehler` or `laeuft`; it polls every 2 s up to 150 s.
