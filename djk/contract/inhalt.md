# Content model contract: envelope, correction overlay, source record, merge, time helpers

Contract version 1 (spec `docs/superpowers/specs/2026-12-02-content-model-ara-design.md`, decisions C3 to C5). Every audio source has one
set of analysed content in ARA 2 terms; every module reads the same set; a correction is kept with a grade and no new analysis removes it.
This text, the schema `inhalt.schema.json` (this folder, not under `schemas/`), the golden files in `cases/inhalt/` and the two modules
`djk/ui/inhalt/envelope.ts` and `djk/inhalt/envelope.py` (with `time.ts` / `time.py`) say the same thing. The tests
`djk/ui/tests/inhalt_envelope.test.mjs` and `djk/inhalt/tests/test_envelope.py` read the same golden files; the Python test also runs every
golden file through the schema, so the TypeScript checks, the Python checks and the schema cannot drift.

## Source identity and files

A source is identified by the **full lower-case sha256 hex (64 characters) of the file's bytes**, the value `AudioClip.quelle.sha256`
carries. A prefix of 16 to 63 characters is accepted only at the doors (routes, hand tool, Python CLI), resolved by the store, and never
reaches a file name. Per source the store holds (layout and locking: task 2):

| File | Content | Written by |
|---|---|---|
| `quelle.json` | source record | the store, once (`erster_pfad` is kept) |
| `<art>.json` | the detected layer, an envelope | a producer, replacing the whole file |
| `<art>.korrektur.json` | the correction overlay | the correction path only |

A producer writes only grade `erkannt` (or `initial` with an empty list when it ran and found nothing). A correction is written only through
the correction path, with grade `justiert` or `bestaetigt`. No code deletes an overlay except the explicit take-back of one piece.

## Content kinds

Twelve kinds (`ARTEN`). ARA's six carry ARA's field meaning and `ara: true`; the cypher-dj extensions carry `ara: false` and are never
handed to an ARA peer. The flag is fixed per kind; a mismatch is invalid (`ara_flag`).

Units: `s` and every field ending in `_s` are **seconds from the source start**; `viertel` is the **quarter position of the source's own
tempo map** (the `tempo` content); pitch numbers are MIDI integers; a root is the ARA **circle-of-fifths index from C** (C 0, G 1, D 2, F -1,
Bb -2; C# 7, E# 11 as ARA allows; accepted range -15 to 15); `intervalle` is ARA's 12-entry interval usage table, integers 0 to 255 (0 unused,
255 used, 1 to 13 diatonic degree for chords), index = chromatic interval to the root.

| Kind | `ara` | Entry fields | Count (grade `erkannt`) |
|---|---|---|---|
| `noten` | true | `frequenz_hz` (>0), `ton` (int 0..127), `lautstaerke` (0..1), `start_s`, `anschlag_s` (attack duration), `noten_dauer_s` (>0), `signal_dauer_s` | 1 or more, by `start_s` |
| `tempo` | true | `s`, `viertel` | 2 or more, `s` strictly increasing |
| `takte` | true | `zaehler` (1..64), `nenner` (1, 2, 4, 8, 16, 32, 64), `s`, `viertel`; the first entry is bar 1 | 1 or more, by `s` |
| `stimmung` | true | `a4_hz` (>0), `cent` (12 numbers), `grundton`, `name` | exactly 1 |
| `tonarten` | true | `grundton`, `intervalle`, `name`, `s`, `viertel`, optional `konf` (number or null); valid until the next entry, the first also before itself | 1 or more, by `s` |
| `akkorde` | true | `grundton`, `bass`, `intervalle`, `name`, `s`, `viertel`, optional `konf` (number or null); all intervals 0 = "undefined chord" (a gap) | 1 or more, by `s` |
| `beats` | false | `s`, `eins` (bool, a downbeat), `konf` (number or null) | 1 or more, by `s` |
| `onsets` | false | `s`, `staerke` | 1 or more, by `s` |
| `lautheit` | false | `lufs_integriert`, `true_peak_db` (numbers or null), `lufs_je_takt` (array of numbers or null) | exactly 1 |
| `kurve` | false | `sr`, `hop` (integers >= 1), `f0_ct`, `konf` (arrays of equal length, 1 to 2^20 frames) | exactly 1 |
| `abschnitte` | false | `name`, `von_s`, `bis_s` (> `von_s`), `von_viertel`, `bis_viertel`; producer `werkstatt.abschnitte` | 1 or more, by `von_s` |
| `groove` | false | `swing`, `versatz_ms` (16 numbers); no producer in slice 1 | exactly 1 |

*Sections* (`abschnitte`) have a producer since the track structure on the deck: `werkstatt.abschnitte` (version "3", grade `erkannt`) runs at prepare time,
after a re-render and by the batch tool `werkstatt.lauf_abschnitte`. Names are `intro`, `break`, `drop`, `outro`, `voll` (a full stretch that is no drop) and `unbekannt` (`aufbau` is off); they come from the thin runs of the loudness and bass share per bar. A reader treats
adjacent entries of one name as one section; a mix-in cue goes to the first bar of the first `voll` section when that is not bar 1. A hand correction lives in the overlay
`abschnitte.korrektur.json`; a producer run replaces only `abschnitte.json` and never overwrites the overlay.

*`konf`* (optional on `tonarten` and `akkorde`, number or null) is a detector-specific confidence; its meaning belongs to the producer. For `akkorde` by
`inhalt.akkorde` it is the cosine margin of the chosen chord template over the best other one (range -1..1); below `AKKORD_KONF_SCHWELLE` (0.0) a reader
treats the chord as unsure. A gap entry (`N.C.`) carries null. `konf` is not an ARA field: it is dropped when a layer is handed to an ARA peer. An entry
without `konf` stays valid (older layers, corrections by hand).

*Harmony gate* of `inhalt.akkorde` (version `nnls7.2`): when less than `HARMONIE_SCHWELLE` (0.8) of the detected chord time is diatonic to the
source's dominant key (the merged `tonarten`, so a corrected key counts), the producer writes no chords: the detected layer is empty with grade
`initial` and the CLI line is `leer` with grund `keine_harmonie: <share> ...`. Most dance tracks without chord progressions end here (bench M22 part 2).

*Single-value kinds* (`EINZELWERT_ARTEN`): `stimmung`, `lautheit`, `kurve`, `groove`: exactly one entry, no position, corrected as a whole.
(`kurve` and `groove` are in this class by this contract; the plan named only the first two. A curve correction is made on `noten`, and a
groove has no field that could place it.) *Position* of an entry: `s`, except `start_s` for `noten` and `von_s` for `abschnitte`; positions
are **strictly increasing** in every list kind.

**Quarter kinds** (`VIERTEL_ARTEN`): `takte`, `tonarten`, `akkorde`, `abschnitte`. Every timed entry of these kinds carries both `s`, the
**authoritative** source second, and `viertel` (`von_viertel`, `bis_viertel`). Detected layers carry both, written by the producer. A reader
**recomputes `viertel` from `s` through the current merged `tempo`** (`viertelNeuBerechnen` / `viertel_neu_berechnen`; kinds without a quarter
position and a missing tempo list leave the entries as written, and the caller reports `tempo_fehlt`). The stored `viertel` is only a hint. This is why a correction
does not move when a newer producer version changes the source's tempo map: the correction is tied to seconds, the quarters follow the map.

Every entry may carry `grad`; see the grades below.

## Grades

`initial < erkannt < justiert < bestaetigt` (ARA initial, detected, adjusted, approved). The object's grade is the lowest grade of its
entries. A detected layer carries only `initial` or `erkannt`, and `initial` means nothing was found: **`initial` if and only if the entry
list is empty** (`initial_nicht_leer`, `erkannt_leer`). The single-value kinds and `tempo` have their counts only for `erkannt`.

## Envelope (the detected layer, `<art>.json`)

```
{ "format": "cypherdj-inhalt/1", "art": <kind>, "quelle_sha": <64 hex>, "ara": <bool, fixed per kind>,
  "erzeuger": { "name": <string>, "version": <string> }, "grad": "initial" | "erkannt",
  "erzeugt": <ISO 8601 UTC, like 2026-12-02T08:00:00Z, fraction allowed>, "bereich"?: [a_s, b_s], "eintraege": [ ... ] }
```

`bereich` is the range of the source in seconds the analysis covered (absent = the whole source; `0 <= a_s < b_s`). Unknown properties are
refused (`eigenschaft`). An entry's own `grad` in a detected layer is `initial` or `erkannt` (`grad_erkannt`).

## Correction overlay (`<art>.korrektur.json`)

```
{ "format": "cypherdj-inhalt-korrektur/1", "art": <kind>, "quelle_sha": <64 hex>,
  "stuecke": [ { "bereich": [von_s, bis_s] | null, "achse": "s", "grad": "justiert" | "bestaetigt", "von": <1..64 characters>,
                 "zeit": <ISO 8601 UTC>, "eintraege": [ ... ] } ] }
```

- `achse` is always `"s"` (decision of the main instance, 2026-12-02): the range is in **source seconds**, half-open `[von_s, bis_s)`. The
  field stays in the format for a later axis; `"viertel"` is invalid now (`achse`).
- List kinds: `bereich` is `[von_s, bis_s]`, `0 <= von_s < bis_s`; the piece's entries lie **inside** the range (`stueck_ausserhalb`), are
  strictly increasing, and may be none (the piece then deletes the detected entries of its range). A piece covering the whole source uses a
  `bis_s` beyond its end.
- Single-value kinds: `bereich` is `null` (`bereich_einzelwert` otherwise), exactly one entry, replacing the whole value.
- An entry's own `grad` in a piece is `justiert` or `bestaetigt` (`stueck_grad`); the piece's grade is what counts in the merge.
- `von` is a free short name (`andreas`, `cypher`, `werkstatt`, a module name). The piece order in the file is the application order.
- Quarter kinds: the entries carry `s` and `viertel` as in a detected layer; `s` wins.

## Source record (`quelle.json`)

`{ "format": "cypherdj-quelle/1", "sha", "frames", "sr", "kanaele", "erster_pfad", "gesehen", "abgeleitet_von": null }`. `abgeleitet_von` is
`null` or `{ "sha": <64 hex>, "art": "stem", "name"?: <string, 1 to 32 characters> }`: the source is a stem of the mix `sha` (C8). `stem` is the only
`art` in slice 2 (freeze, resample and cut loops are rendered audio on another time axis and carry no link); anything else is refused with
`abgeleitet_von`. `quelleMerken(sha, q, abgeleitet_von?)` writes the link into a new record; an existing record keeps `erster_pfad` and gains the
link only if it has none. A link to a source that itself has a link (a chain stem to stem), or to the source itself, is refused: `abgeleitet_kette`
for the chain, `abgeleitet_von` for the rest.

### Inheritance (C8, decision D4)

Only stems inherit, and only the kinds `tempo`, `beats`, `takte`, `tonarten`, `stimmung` (same time axis and same music; `noten`, `onsets`,
`lautheit`, `kurve`, `akkorde`, `abschnitte`, `groove` describe the stem's own audio and are never inherited). The merged read of a stem that has
**no own detected file** of such a kind returns the mix's merged view with `quelle_sha` set to the stem's sha and the top-level field
`geerbt: <mix sha>`; the stem's own overlay is merged on top of the inherited entries, and `korrigiert` counts only the stem's own pieces. An own
detected file of the stem wins outright (no `geerbt`). The link is followed one step only (a chain written by hand is not followed); a mix without
content reads as nothing. Quarter fields are recomputed from the stem's merged `tempo`, inherited like the rest. `fehlt` counts an inherited kind as
present; `zusammenfassung` adds `geerbt` to such a kind. `geerbt` (schema `$defs/verschmolzen`, 64 hex) exists only in a merged answer: a producer
write that carries it is refused with `geerbt_gespeichert`, a malformed one with `geerbt` in a merged check.

## Merge rule (`verschmelze`)

`verschmelze(erkannt, korrektur)` of the detected layer (or none) and the overlay (or none):

1. Start from the detected entries; each gets `grad` = its own or the object's.
2. For each piece in file order: drop the entries whose position lies in `[von, bis)`, insert the piece's entries with **the piece's grade**
   (their own `grad` is overwritten). A piece with `bereich` null replaces the whole list. So a piece wins inside its range, detected entries
   fill the rest, and **the later of two overlapping pieces wins in the overlap**.
3. Sort by position (stable). Single-value kinds have no position and are not sorted.
4. `grad` is the lowest grade present among the entries; with no entry left, the lowest grade of the pieces (else the detected object's).
   `erzeuger`, `erzeugt` and `bereich` are the detected layer's; `korrigiert` is the number of pieces (0 without overlay).
5. No detected layer: the result takes the overlay's entries, `erzeuger` is `{ "name": "korrektur", "version": "1" }`, `erzeugt` is the `zeit` of
   the last piece in the file, and there is no `bereich`. An overlay without pieces and no detected layer gives nothing (`null`).
6. A newer producer run replaces only the detected layer, so it never removes a correction. Layers of another `quelle_sha` or `art` are a
   programming error (an exception).

The merged answer is a normal envelope with the grades `initial` to `bestaetigt`, every entry carrying its `grad`, plus `korrigiert`
(schema `$defs/verschmolzen`, check `pruefeVerschmolzen`). Inputs are never changed.

## Time helpers

`viertelZuSekunde(tempo, q)` and `sekundeZuViertel(tempo, s)` map through a `tempo` list `[{s, viertel}]` (two entries or more, both strictly
increasing): piecewise linear, the first and last segment extended (ARA: the initial and final tempo are those of the first and last
segment; the same rule as `project/warp.ts`). Fewer than two entries throw. Python names: `viertel_zu_sekunde`, `sekunde_zu_viertel`.

## Validation and rule codes

Every check returns `null` or one text `<code>: <text>`. The hand-written checks (TypeScript and Python, line for line) carry the rules a schema
cannot say; the schema is the shape. Codes: `form`, `format`, `art_unbekannt`, `eigenschaft`, `quelle_sha`, `ara_flag`, `erzeuger`, `grad`,
`grad_erkannt`, `erzeugt`, `korrigiert`, `bereich`, `eintraege`, `initial_nicht_leer`, `erkannt_leer`, `tempo_zu_kurz`, `einzelwert_anzahl`,
`eintrag`, `feldlaenge`, `feld_zu_lang`, `kurve_laenge`, `abschnitt_spanne`, `reihenfolge`; overlay: `achse`, `stueck_grad`, `von`, `zeit`,
`bereich_einzelwert`, `stueck_ausserhalb`; merged: `geerbt`, `geerbt_gespeichert` (a stored layer carrying it); source record: `quelle_feld`,
`abgeleitet_von`; store: `abgeleitet_kette`. Checks: `pruefeUmschlag` (detected layer),
`pruefeVerschmolzen`, `pruefeKorrektur`, `pruefeStueck(art, piece)`, `pruefeQuelle`; Python `pruefe_umschlag`, `pruefe_verschmolzen`,
`pruefe_korrektur`, `pruefe_stueck`, `pruefe_quelle`.

## Golden files (`cases/inhalt/`)

| Folder | File | Read as |
|---|---|---|
| `gueltig/` | the object itself (dispatch on `format`) | passes its check and the schema; one envelope per kind |
| `ungueltig/` | the object plus `_grund` (rule code), `_form` (`umschlag`, `korrektur`, `quelle`, `verschmolzen`), optional `_nur_text: true` | fails its check with a text that starts `<_grund>: `; fails the schema too unless `_nur_text` (a rule the schema cannot say) |
| `merge/` | `{ _beschreibung, erkannt, korrektur, erwartet }` | `verschmelze(erkannt, korrektur)` deep-equals `erwartet`, which passes `pruefeVerschmolzen` and the schema |
| `verschmolzen/` | a merged envelope | passes `pruefeVerschmolzen` and the schema `verschmolzen`; a stored-layer check refuses it with `geerbt_gespeichert` (it carries `geerbt`) |
| `zeit/` | `{ tempo, paare: [[viertel, s]] }` | both mappings within 1e-9 |
| `viertel/` | `{ tempo, art, eintraege, erwartet }` | `viertelNeuBerechnen` equals `erwartet` |

## Routes and answers (implemented in task 6, `djk/ui/areas/inhalt/area.ts`)

| Route | Body or query | Answer |
|---|---|---|
| `GET /inhalt/analyse` | none | `{ laeuft, stand }`; `stand` is the progress of the last or running job, `null` before the first |
| `POST /inhalt/analyse` | `{ clip_id }` or `{ sha }` (exactly one), `arten?` (kinds that have a producer) | `{ ok: true, auftrag_id, sha }` |
| `POST /inhalt/analyse/abbrechen` | `{}` | `{ ok: true, abgebrochen: bool }` |
| `GET /inhalt/:sha` | none | `{ quelle_sha, quelle, arten: { <art>: { grad, erzeuger, eintraege, korrigiert } } }` (`quelle` is the source record or `null`) |
| `GET /inhalt/:sha/:art` | `schicht=erkannt` or `korrektur` (optional) | the merged envelope, or the stored layer as written |
| `POST /inhalt/:sha/:art/korrektur` | `{ bereich, eintraege, grad, von? }` or `{ bereich, zuruecknehmen: true }` | the merged envelope after the write, or `{ art, quelle_sha, leer: true }` when nothing is left |
| `GET /proj/clip/:id/inhalt` | `art=a,b` (optional, default: every kind present) | the region view, below |

`:sha` is the full sha256 or a prefix of 16 to 63 hex characters; the door resolves it through the store and a prefix never goes further.
The correction POST builds a piece (`achse: "s"`, `zeit` now, `von` default `andreas` from the page and `cypher` from the hand tool, decided by
the request's source header), checks it with `pruefeStueck` and answers the merged envelope; a piece with an equal `bereich` replaces the old one.
The job route resolves `clip_id` to the clip's sha and file through the session, or `sha` to the `erster_pfad` of `quelle.json`; the area
never runs analysis work, it only asks the job interface (`InhaltAnalyse`, `areas/inhalt/analysis_schnitt.ts`). Job progress goes out as SSE
`{ a: 'proj', f: { inhalt: stand } }`, and `stand` carries the fields the page lane reads: `{ clip_id?, sha, zustand, prozent? }` where `zustand` is
`laeuft` while the job runs and `fertig`, `abgebrochen`, `fehler` or `veraltet` at its end (every value but `laeuft` makes the lane reload;
`veraltet` = the source file is gone or no longer matches its sha, the job's stale check), `prozent` the share of kinds that are done (0 to 100) and
`clip_id` present when the job was started for a clip. `stand` also holds `auftrag_id`, `arten` (`{ <art>: wartet | laeuft | ok | leer | fehler |
uebersprungen | abgebrochen }`), `laeuft` and, at the end, `grund` (`abbruch`, `zeitlimit`, `aufnahme_laeuft`, `schliessen`) or `fehler` (text). Every POST is protected against foreign origins (`fremdePost`: 415 `nur_json`, 403 `fremde_herkunft`).

Refusal codes (every refusal answers `{ fehler, text }`): `sha_ungueltig` (400), `inhalt_unbekannt` (404: no source starts with the prefix, a
malformed prefix, or nothing is stored for the kind or layer), `sha_mehrdeutig` (409), `art_unbekannt` (400, also a kind without a producer in
`arten` of the job route), `argument_ungueltig` (400: body or query), `korrektur_ungueltig` (400, the text starts with the rule code, such as
`stueck_ausserhalb: ...`), `kein_projekt` (409), `clip_unbekannt` (404), `kein_audioclip` (409), `quelle_fehlt` (409: the source file cannot
be found), `analyse_laeuft` (409), `aufnahme_laeuft` (409), `analyse_fehlt` (503: no job in this build), `sperre_belegt` (503),
`inhalt_defekt` (500, a stored file is invalid).

Region view answer: `{ clip_id, quelle_sha, start_beat, arten: { <art>: { grad, erzeuger, korrigiert, grund?, eintraege: [{ ...entry, grad, beat,
kopie, quell_s? }] } } }`. `start_beat` is the song beat where the clip starts. Only kinds with content appear in `arten`. `beat` is the song
beat; `kopie` is the loop copy (0 without a loop); `quell_s` is the source second (for the quarter kinds the entry's `s`; `angeschnitten: true`
marks a segment of `tonarten` or `akkorde` that started before the copy and is carried to its start). Details that readers rely on:

- Single-value kinds (`stimmung`, `lautheit`, `kurve`, `groove`) come once, with `beat = start_beat` of the clip, `kopie: 0` and **no** `quell_s`.
- Entries of `takte`, `tonarten` and `akkorde` also carry `stueck_von_s` and `stueck_bis_s`, the source range a correction piece for this entry
  replaces: from its `s` (0 for the source's first entry) to the `s` of the source's next entry (1e9 for the last). They come from the whole
  source, not from the entries shown; they are view fields and never part of a piece.
- Quarter kinds (`takte`, `tonarten`, `akkorde`, `abschnitte`) without a usable source `tempo` are still placed, by `s`, keep their stored
  `viertel`, and the kind carries `grund: 'tempo_fehlt'`.
- `beats` entries also carry `viertel` (the quarter of the source's tempo map at the entry's `s`) when the source has a tempo map; the lane
  needs it for "bar 1 here". Without a tempo map the field is absent.

## Python CLI (implemented in task 8)

`python -m inhalt.run --sha <hex> --pfad <audio file> [--arten a,b] [--analyse <folder>]`, cwd `djk`. `--sha` is the full sha256 of the file (a prefix of
16 to 63 characters is resolved by the store); it must be the sha256 of `--pfad`, else exit 2. Default `--arten`: every kind with a Python
producer (`tempo`, `beats`, `takte`, `tonarten`, `stimmung`, `lautheit`, `akkorde`); `onsets`, `noten` and `kurve` belong to the TypeScript adapters and are
answered `uebersprungen`; a name that is no kind is a usage error. stdout: JSON lines `{"art", "status": "ok" | "leer" | "fehler" |
"uebersprungen", "grund"?}`, then `{"ende": true, "ok": bool}` (`ok` is false when a kind failed). Exit 0 also when a kind failed (the line says so),
exit 2 on usage. `leer` means the producer ran and found nothing (the layer is written with grade `initial`). The CLI records the source
(`quelle.json`), writes only detected layers (grade `erkannt`) and never touches an overlay. `--analyse` defaults to the storage table's
`analyse` folder; `--wurzel` (content store) and the hooks `--werkstatt-modul` and `--tonart-skript` exist for tests.

Order and producers: (1) chain, `tempo`, `beats`, `takte` from the workshop's `<analyse>/<sha[:16]>/material.json` (when absent the CLI runs
`werkstatt.einzeln --quelle F --bestand <analyse> --nur-analyse` as a child with its own interpreter and cwd `djk/workshop`); producer
`werkstatt.kette`, version = the material's schema number. (2) key and tuning: `tonarten` by `key_energy.tonart` in mode `offen`, `stimmung` by
the own estimator `werkstatt.stimmung.eigen` (decided on bench M22, constants in `djk/inhalt/generator.py`). Both need the Essentia / keyfinder
environment, so the CLI runs them in a child, `python -m inhalt.adapter_key --pfad F`, with the interpreter named by the environment variable
**`CYPHERDJ_MIK_PYTHON`** (default `~/cypher-dj/cues/venv-mik/bin/python`). If that child cannot run, the key and tuning are taken from the
material (`werkstatt.stimmung`) and the line says `fallback werkstatt.stimmung: <reason>` in `grund`; without a material the lines are `fehler`.
A `stimmung` entry has no confidence field: a reading with R below 0.1 (or no R) is still written with grade `erkannt` and its line carries
`grund` `r_klein`. The key entry sits at source second 0 (its `viertel` follows the tempo). (3) `lautheit`: `lufs_integriert` and `true_peak_db` from
the material's `lautheit_quelle`, else measured on the file; `lufs_je_takt` per complete bar between the downbeats of the beats layer just written
(empty without one). The Camelot code maps to ARA's description through one table (`adapter_tonart.CAMELOT`: circle-of-fifths root, 12-entry
interval table, name; minor keys use the natural minor table).
(4) `akkorde`: the chord detector `djk/inhalt/akkorde.py` (bench M22 part 2, winner `nnls_vorlagen7`: 60 templates maj, min, 7, maj7, min7 plus N over beat-wise
NNLS chroma, Viterbi, no key prior) in a child, `python -m inhalt.adapter_akkorde --pfad F --beats-json FILE [--cent C]`, with the same interpreter as (2).
It reads the **merged** `beats` (corrections applied; none or fewer than two: the line is `fehler`, `grund` `no beats`, no fallback) and the tuning of the
merged `stimmung` (`a4_hz` in cents; none when absent). Producer `inhalt.akkorde`, version `nnls7.1`. One entry per segment with `konf`; a no-chord
segment is a gap entry (all intervals 0, name `N.C.`, `konf` null). Roots and basses are circle-of-fifths indices from C in the wheel's spelling; `viertel`
follows the tempo (0.0 without one). Hook for tests: `--akkorde-skript`.

**Batch** `python -m inhalt.run --nachtragen akkorde [--mediathek DB] [--prozesse N] [--max N]`, cwd `djk`: every source of the store that lacks the detected
layer of a requested kind gets the normal steps for those kinds (only `akkorde` is accepted in this slice; anything else is exit 2). The audio path comes from
the media library database (`fundort`: `inhalt_sha256`, `pfad`, `erreichbar = 1`, this host; default the storage table's `mediathek`), else from `quelle.json`
(`erster_pfad`); a file that does not exist or is not the source (sha256) is a line `ohne_datei` or `fehler`. `--prozesse` sources at a time (default 2).
stdout: one JSON line per source `{"sha", "status": "ok" | "leer" | "fehler" | "ohne_datei", "arten"?, "grund"?}`, then `{"ende": true, "ok": bool, "quellen",
"fehlend", "geschrieben", "leer", "fehler", "ohne_datei"}`. Resumable by construction: a layer that exists (also grade `initial`) is not computed again.
