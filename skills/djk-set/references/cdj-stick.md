# CDJ stick: reason codes and details

Read from the code. The tools return the whole refusal in `roh`.

## Reading a stick

`cdj_sticks` lists every mounted stick and every known absent one: `id`, `name`, `zustand` (`da`, `unbenannt`, `fremd`,
`abwesend`), `da`, `mount`, `dateisystem`, `kapazitaet`, `frei`, `schreibbar` (false names the reason in `grund`), `fremd`,
`rev`, `zuletzt`, `plan_hash`, `lauf` (the key of the last run: the argument of `cdj_bericht`). A foreign stick (made by
rekordbox or another tool) is read only: no naming, assignment, export or clearing. Supported filesystems: FAT32, FAT16,
HFS+. An unnamed stick's id is replaced by a new one when you name it.

## Codes of the stick tools

| Code | Meaning and what you do |
|---|---|
| `kein_stick` (404) | no stick with that id: list again with `cdj_sticks` |
| `stick_fremd` | a rekordbox or foreign stick, shown read only and never modified: stop, tell the human |
| `stick_unbenannt` (409 on assignment) | name it first (`cdj_benennen`) |
| `stick_name_vergeben` | another known stick has that name: choose another |
| `stick_name_unzulaessig` (400) | empty, longer than 64 characters or with control characters |
| `stick_nur_lesen` | the stick or its filesystem is mounted read only |
| `stick_dateisystem` | not FAT32, FAT16 or HFS+, or not readable |
| `stick_unlesbar` (422) | the database on the stick is damaged; it was left untouched: the human decides |
| `stick_voll` | the plan needs more room than the stick has: take sets out of the assignment |
| `stick_weg` | the stick vanished during a run; finished tracks are kept and the previous database is intact: run again |
| `zuordnung_veraltet` (409) | the assignment changed: read `cdj_zuordnung` again and repeat |
| `zuordnung_ungueltig` (400) | a field of the change is wrong |
| `register_unlesbar` | the registry of known sticks is damaged; left untouched |
| `zu_viele_tracks` | the plan has more than 2500 tracks |
| `plan_fehlt` | export needs a plan id: run `cdj_plan` |
| `plan_veraltet` | assignments or sources changed since the plan: plan again |
| `plan_misslungen` (502) | the plan unit ended without a plan; `detail` names the reason |
| `export_laeuft` (409) | a run is active on this stick or another one: wait for `cdj_bericht` |
| `musik_laeuft` (409) | a deck plays or the arrangement runs; no override for you |
| `ki_gestoppt` (409) | Stop Cypher is set |
| `bestaetigung_fehlt` (409) | tracks would be removed: tell the human `anzahl` and `namen` (up to 50), send `bestaetigt: true` on his yes |
| `bericht_fehlt` (404) | no report stored for that `lauf` |
| `unterbrochen_musik` | end of a run that music stopped; finished tracks stay; repeat later |
| `lauf_misslungen` | the run unit ended without a report; the unit log has the reason |
| `pdb_pruefung` | the written database failed its own re-read check; nothing was moved into place |
| `ziel_belegt` | a folder target holds a non-empty tree that is not ours |
| `anfrage_ungueltig` (400) | a wrong field in your call |
| `intern` (500) | internal error; `detail` names the cause |
| `hand_frist` (504) | the tool stopped waiting (plan: after 32 min); look at `cdj_bericht` or plan again |

## What a stick reads

The reason `format_nicht_unterstuetzt` comes from this table (limits as published by the player maker, not all checked on a device):

| File | Read | Not read |
|---|---|---|
| MP3 | 32, 44.1, 48 kHz, constant or variable rate | other rates |
| AAC in M4A | up to 48 kHz, 16 bit | above |
| WAV | plain PCM header, up to 48 kHz, up to 24 bit | `EXTENSIBLE` header (skipped), float samples |
| AIFF | up to 48 kHz, up to 24 bit | above |
| FLAC | 44.1 or 48 kHz, 16 or 24 bit | other rates or depths |
| ALAC, OGG, WMA, DSD | none | all; also 88.2, 96, 192 kHz and 32 bit |

The default master of `proj_export` is WAV 48 kHz, 32 bit float and fails on a stick. A delivery file for a stick is FLAC
or WAV at 16 or 24 bit and 44.1 kHz (the `abgabe` argument of `proj_export`, see `djk-production`).

`cdj_plan` has class read but is refused with `musik_laeuft` like the export: the plan costs computing power. Do not loop on it.

## Per track (`abgelehnt` in the plan and the report)

`track_ohne_datei` (no file), `format_nicht_unterstuetzt`, `datei_zu_gross` (FAT32: 4 GiB, FAT16: 2 GiB), `kein_raster`
(no beat grid; with `rasterLos: "ohne_raster"` it goes without), `name_unzulaessig`, `pfad_zu_lang`, `material_mehrdeutig`.

Warnings in `hinweise`: `welle_fehlt` (no waveform: the player shows none), `cue_datei_veraltet`, `deck_cues_naeherung`
(cues from the deck are approximate), `tempo_fehlt`, `cover_unlesbar`, `zeitbasis_ungeprueft`, `cue_ohne_musikwurzel`.
`ungeprueft_zeitbasis` and `quelle_cues` in the report say where the cue times come from.

## Report

`{lauf, stick, ende, zaehler, abgelehnt, hinweise, ungeprueft_zeitbasis, quelle_cues, listen, dauer_ms}`. A short copy is
written to the stick as `PIONEER/cdj-bericht.json`. While the run goes: `{laeuft: true}`.

## Running limits

The plan runs in a capped unit (1 GB memory, low priority, idle disk priority; cap 1800 s). The export unit has a cap of
14 400 s (4 h). The stick marker is `PIONEER/cdj-stick.json`. Naming an unnamed stick changes its id (use `stick.id`).
`cdj_leeren` starts a run unit as well (`leeren: true` in the answer, 202) and checks `musik_laeuft` before `export_laeuft`.
