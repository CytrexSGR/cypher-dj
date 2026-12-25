---
name: djk-set
description: 'Use when a set is prepared in the cypher-dj studio away from the live play: adding music folders to the media library and caring for it (doubles, broken or missing files), getting tracks analysed and ready, building a set or a collection, bringing a freshly exported track into the library, putting a set on a USB stick for CDJ players, or broadcasting the studio master to an Icecast server or OBS. Also when one of these was refused (stufe_zu_niedrig, zu_schnell, ki_gestoppt, musik_laeuft, plan_veraltet, format_nicht_unterstuetzt, bestaetigung_fehlt, sendung_agent_gesperrt, obs_agent_gesperrt) or when a stick, a scan or a broadcast does not behave. Not for playing over running decks (djk-live), not for cutting loops or checking a beat grid (track-analysis), not for judging how it sounds (djk-measure), not for mixing or mastering a track (djk-production).'
---

# djk set: preparing a set, a stick and a broadcast

You work through the MCP server **`djk-hand`**. Everything here happens around the live play: the library the tracks come
from, the preparation that makes them playable, the set that orders them, the USB stick for CDJ players, and the stream
that sends the master out. The page server decides; you read its refusal.

**First step of every session: call `ueberblick` once, before anything else.** It changes nothing.

**Your own notes:** read `references/own-notes.md` if it has entries; write what you learn there, not into the other files: an update keeps this file and replaces the others.

## Four rules that hold for every tool here

1. **A key has a level: read, write, destructive.** A call above the level of your key is refused with `stufe_zu_niedrig`
   (403, with `braucht` and `hat`). Do not retry; tell the human which level is missing. Reading calls of a tool
   (`stand`, `quellen`, `bericht`, `fehler`, `ziele`, `verlauf`) need only read.
2. **Stop Cypher** (the brake on the page) refuses every write of yours with `ki_gestoppt` (409). Wait; do not look for
   another route. Reads still work.
3. **Destructive means ask the human first**, in one sentence, with the count and the names the refusal gave you. The
   server asks too (`bestaetigung_fehlt`), but its question is for you, not for the human. Destructive here: `cdj_export`,
   `cdj_leeren`, `kollektion_aendern loeschen`, `kits loeschen`.
4. **Writes are rationed.** Per key: 20 writes in a burst, refilled at 2 per second; only 3 for the destructive and
   exporting calls above, refilled at one per 20 seconds. Over it: 429 `zu_schnell` with `wieder_in_ms`. Sleep that long
   and send again; a series of `set_lege`, `ausblenden` or stick calls is where it bites, so pace it.

## What do you want to do

| You want to | Tool and action | Level | Detail |
|---|---|---|---|
| add a music folder, scan it | `bibliothek_ordner` `dazu`, `einlesen`, `stand` | write | below, "Library" |
| bring cues and playlists from another DJ program | `bibliothek_nml` | read / write, **ask first** | below, "Library" |
| find doubles, broken or missing files | `bibliothek_pflege` `bericht` | read | below, "Library" |
| hide a copy in the library browser | `bibliothek_pflege` `ausblenden` | write, **ask first** | below |
| see what is prepared, run the night preparation | `vorbereitung` | read / write | below, "Preparation" |
| make one track or a whole set loadable on a deck | `vorbereiten`, `set_vorbereiten` | write | below |
| find tracks | `bibliothek`, `stoebern`, `verwandt`, `tags` | read | `references/library-and-preparation.md` |
| find the next track for a running or chosen one | `anschluss` | read | below, "Set" |
| bring a finished export into the library | `import_datei`, `vorbereiten` | write | below, "From a finished file" |
| build or read a set | `sets`, `set_zeige`, `set_lege` | read / write | below, "Set" |
| keep samples, presets, devices in a list | `kollektionen`, `kollektion_aendern` | read / write; `loeschen` destructive, **ask first** | below, "Collections" |
| put a set on a USB stick | `cdj_sticks`, `cdj_zuordnung`, `cdj_plan`, `cdj_export`, `cdj_bericht` | read / write / destructive | below, "CDJ stick" |
| empty a stick | `cdj_leeren` | destructive, **ask first** | below |
| send the master to Icecast | `sendung` | write | below, "Broadcast" |
| control OBS | `obs` | write | below, "Broadcast" |

## Library: folders, scan, care

The media library is the list of music folders the studio knows. Reading it never changes your files.

- `bibliothek_ordner {aktion: "dazu", pfad, name?, art?}` adds a folder. `pfad` is absolute. `name` is up to 40 characters,
  no slash, not starting with `-` or a space; without it the studio derives one (lower case, `a-z 0-9 _ -`; a taken name
  gets " 2"). `art` is `track` (default), `sample`, `loop` or `oneshot`. The scan starts at once; if it cannot start,
  the folder is still added and `stand` says why.
- `{aktion: "einlesen", name}` scans an already known folder again. `{aktion: "stand"}` reports the scan: `phase`
  (`ruht`, `scan`, `katalog`, `fertig`, `fehler`) with the counts `neu`, `auftrag`, `ausgeschlossen`, `ohne_datei`, and
  `grund` on an error. `{aktion: "quellen"}` lists the folders.
- One scan runs at a time: `ordner_scan_laeuft` (409). Poll `stand`, do not start a second one. `ordner_unerreichbar`
  (409): the folder is not mounted or not readable; ask the human to check the drive. `argument_ungueltig` (400): a
  field is wrong or belongs to another action.
- Two registries, not one: `bibliothek_ordner` feeds the track catalogue (the `material_id`s of your set). `bibliothek_bauen`
  builds the sample catalogue (folders below home, `/media/<user>`, `/mnt`). A track folder goes to `bibliothek_ordner`, a
  sample folder to `bibliothek_bauen`.
- `bibliothek_pflege {aktion: "bericht", max?}` (1 to 200, default 50 per class) reads the whole library (about 2 s,
  cached for 60 s). Classes: `gleiche_datei` (same file), `gleicher_klang` (same sound: one to keep, the copies, and a
  `wirkt` flag), `fassungen` (versions, remixes: **not** doubles, leave them), `kaputt`, `ohne_angaben`, `unerreichbar`,
  `ausgeschlossen`, and the list `ausgeblendet`.
- `ausblenden` / `einblenden {material_ids}` (1 to 2000 ids of 16 hex characters) hides or shows copies in the library browser. It is reversible and touches no file. **Ask the human first, with the list of the copies you would hide and
  the one you keep.** `bibliothek_pflege` never moves, deletes or tags a file; if the human wants a file gone, say so.
  The separate tool `tags` writes tags into the studio's own store, never into the file.
- `bibliothek_nml {pfad}` reads a collection.nml file of another DJ program and says what is in it, without writing. Tell the
  human the `sentence`; only after their yes call it again with `uebernehmen: true`. Playlists and 4 and 5 star tracks become
  collections, keys and short comments fill empty tags, cues and loops appear on the pads when a prepared track is loaded
  (their beat grids are not taken: ours stays). Tracks not in the library yet: add the folder, then read the file again.

## Preparation: two different things

- **Loadable on a deck:** `vorbereiten {material_id}` analyses one track and renders it (about a minute; the call waits
  up to 150 s). `set_vorbereiten {slug}` queues every unprepared track of a set, two at a time, answer `{eingereiht: n}`.
  It also puts the whole set at the front of the night queue. Two runs at once: `ausgelastet` (429), wait. A track is
  loadable when `stoebern` or `set_zeige` shows `status: ready`; `laden {deck, material_id}` then puts it on a deck.
- **Browser layers and waveforms:** the night run, tool `vorbereitung`. It fills tempo, beats, bars, key, mood, loudness,
  chords, section suggestions and the waveforms the library browser shows. It never renders; `eins` (re-checking bar one)
  does not run at night either.
  - `{aktion: "stand"}` reads one line ("412 of 6 418 prepared tonight, 3 errors, paused: music") and the fields
    `auftrag {offen, laeuft, fertig, fehler, ohne_datei, ausgeschlossen, ohne_takt, gesamt}`, `lauf`, `timer`, `pause`. `ohne_takt`
    means no beat was found: counted apart, not an error.
  - `start {jobs?}` (1 to 3) starts a run (`gestartet: true`) or joins the running one (`beigetreten: true`). `stopp` ends it. `pause {an?}` pauses (default
    `true`, also stops a run); `{an: false}` lifts the pause.
  - `auftrag {material_ids, prioritaet?, neu?}` puts up to 2000 tracks into the queue. `prioritaet`: `jetzt` (default),
    `ordner`, `set`, `zuletzt`, `bestand`. `neu: true` queues `fehler` and `ohne_takt` tracks again.
  - `fehler {max?}` (1 to 1000, default 100) lists what failed.
  - The run waits at its own gate until the studio has been silent for 10 minutes, so `start` during music still answers
    200 with `gestartet: true`: it waits, you do not retry. `pause_grund` says what holds it: `musik` (less than 600 s of
    silence), `cdj` (a stick export runs and wins), `kern` (the core runs but its silence flag is missing or stale: counts
    as music), `pause` (the pause is set: nothing starts, `gestartet: false`; lift it with `{an: false}`). A core that
    is off counts as silent. A track shorter than 90 s or longer than 20 min is excluded. That is normal, not a fault.
  - Refusals: `argument_ungueltig`, `mid_ungueltig` (400), `aktion_unbekannt` (400), `vorbereitung_unbekannt` (404),
    `vorbereitung_fehler` (500).

## Set and collections

- `sets` lists the sets; `set_zeige {slug}` shows one with a summary (tracks, duration, bpm min/max/median, Camelot keys,
  genres, status counts); each entry carries `status` and, when `ready`, `laden_mid` for `laden`. `set_lege {slug,
  material_id, name?, notiz?}` appends a track and creates the set when `name` is given (otherwise `unbekannt` 404). A
  track already in it is answered `schon_drin`. A slug is `a-z 0-9 -`, up to 48 characters; a name 1 to 80.
- `anschluss {deck | material_id, energie?: halten|heben|senken}` is the track finder: which library tracks fit after
  that one, ranked by tempo, Camelot move and energy. Use it to choose the next entry of a set. What it offers is a
  suggestion; whether it works in the room is the human's ear.
- Refusals: `art_passt_nicht` (400: a loop or sample is not a track), `liste_busy` (409, try again),
  `json_kaputt` (409).
- **Four kinds of collection, do not mix them up.** `sets` are DJ track lists. `kollektionen` bundle samples, presets, devices
  and boxes. `loopdeck sets` hold loop states, and `aufbau` and `szene` hold saved live states: those two belong to
  `djk-live`.
- `kollektionen` holds samples (`sha`, 64 hex), presets (`id`), devices (`geraet`) and boxes
  (`box`, `slug`). `kollektion_aendern` has the actions `neu`, `posten` (`hinzu` and/or `weg`), `umbenennen`, `loeschen`;
  `erwartet` is the `geaendert` stamp you read, and `veraltet` (409) means someone changed it: read again. At most 500
  items per collection and 200 collections, a name up to 64 characters.
- You may add to any collection. You may remove items from, rename or delete **only collections you made yourself**;
  others are refused with 403 (the text names the human as owner). `favourites` and `recently-used` are fixed
  (`feste_kollektion`, 409). `loeschen` is destructive: the collection goes to the wastebasket, but **ask the human
  first** before it, and before any `weg` that removes something he put there.

## From a finished file to the set

A track the human has exported (the file comes from `djk-production`) is not yet in the library. Hand-over: the file lies
in a folder you can name; `import_datei {pfad, ziel?}` takes it (`ziel` `auto`, `bibliothek` or `projekt`; a path outside
the allowed folders is `pfad_ausserhalb`); `vorbereiten {material_id}` makes it loadable; then `set_lege`, or
`cdj_zuordnung hinzu {shas}` for a stick. Done when `set_zeige` shows `status: ready` for it. A recording of a live set
goes the other way (`mix_aufnahme`, see `djk-live` and `track-analysis`).

## CDJ stick: plan, export, report

A stick is written in the classic Device Library format for CDJ players. States: `da` (named by this studio),
`unbenannt` (a blank stick), `fremd` (made by rekordbox: read only, never written), `abwesend`. Filesystems: FAT32,
FAT16, HFS+.

1. **`cdj_sticks`** lists the sticks. **`cdj_stick_lesen {stick}`** reads one: what is on it. A damaged database answers
   `stick_unlesbar` (422).
2. **`cdj_benennen {stick, name}`** names a blank stick (up to 64 characters, unique: `stick_name_vergeben`). **The id
   changes with the name**: use `stick.id` from the answer; `vorher` is the old one.
3. **`cdj_zuordnung {stick}`** reads what goes onto the stick (`zuordnung` with `saetze` = set slugs, `listen` = catalogue
   playlists, `shas`, `optionen`, `rev`, and the tracks by name). With `hinzu` and/or `weg` (each with those three lists) and/or
   `optionen` (`memoryAbleiten`, `rasterLos`: `auslassen` or `ohne_raster`, `spiegeln`) it changes them; `weg` is applied first.
   Pass the `rev` you read: a stale one is `zuordnung_veraltet` (409), read again. An unnamed stick is `stick_unbenannt`
   (409): name it first. With `spiegeln` the stick follows the assignment, so the next plan removes tracks you took out.
4. **`cdj_plan {stick}`** checks what would be written and how much. It can take up to 30 minutes (the tool waits 32;
   after that `hand_frist` 504, call `cdj_bericht` or plan again). It does not touch the stick. Refusals: `stick_voll`,
   `zu_viele_tracks` (more than 2500), `stick_nur_lesen`, `stick_fremd`, `stick_dateisystem`. A track that cannot go is
   listed as `abgelehnt` with a reason (`track_ohne_datei`, `format_nicht_unterstuetzt`, `datei_zu_gross`, `kein_raster`,
   `pfad_zu_lang`, `name_unzulaessig`, `material_mehrdeutig`). `format_nicht_unterstuetzt` is the one you can avoid: the
   players read only part of the formats (table in `references/cdj-stick.md`); a delivery master of 48 kHz in 32 bit
   float does not go on a stick, a 44.1 kHz FLAC or WAV in 16 or 24 bit does.
5. **`cdj_export {stick, plan}`** writes it (destructive level: it copies music and writes the stick database). Answer
   202 `{lauf, unit, stick, plan}`; the run goes on without you. Order of the checks: `plan_fehlt`, `plan_veraltet` (the
   plan or the assignment changed since: plan again), `bestaetigung_fehlt` (409, with `anzahl` and `namen`: the plan
   removes tracks).
   **Tell the human the count and the names; only when he agrees, send the same call with `bestaetigt: true`.**
6. **`cdj_bericht {lauf}`** answers `{laeuft: true}` while it runs, then the report: `ende` is `fertig`, `abgebrochen`,
   `unterbrochen_musik` or `fehler`, with `zaehler`, `abgelehnt`, `hinweise`, `dauer_ms`. Poll every 10 to 30 s. Read the
   `hinweise` aloud when they matter (`welle_fehlt`, `tempo_fehlt`, `deck_cues_naeherung`, `zeitbasis_ungeprueft`,
   `cue_ohne_musikwurzel`). `bericht_fehlt` (404): no such run.

**Music blocks it.** While the studio plays, plan, export and clearing are refused with `musik_laeuft` (409). You have no
override; only the human has one on the page. A run that music interrupts ends `unterbrochen_musik`; the tracks already
done stay. Do not start it again while he plays. Only one export at a time: `export_laeuft` (409). The night preparation
pauses while an export runs.

**`cdj_leeren {stick, bestaetigt?}`** removes what this studio wrote (it keeps a list), never a rekordbox stick.
**Ask the human first.** Without `bestaetigt: true` the answer is `bestaetigung_fehlt` with `anzahl` and `namen`; show
him those, send `bestaetigt: true` only on his yes. It cannot be undone.

All reason codes of the stick tools, with the fix: `references/cdj-stick.md`.

## Broadcast: the studio master to Icecast, OBS

Targets and passwords live on the page only. You never see or set a password; `ziele` shows a target without it
(`geheim` only says set or not).

- `sendung {aktion: "ziele"}` lists the targets. `stand` says whether it is on air (`laeuft`, per target `zustand`,
  `kbit_s`, `hoerer`); after an end it carries `beendet {grund, detail, um}`: read the reason before you start again. `verlauf` lists the last 20 broadcasts. `start {ziele?}` starts (without `ziele`: the targets
  marked as selected). `stopp {ziel?}` stops. `titel {titel}` sets the title shown to listeners (up to 200 bytes; `null`
  returns to the deck's track; a manual title wins over the deck).
- **A start on a real server needs a switch on the page** (`agent_darf_starten`). Without it: `sendung_agent_gesperrt`
  (403, the target in `detail`). Tell the human to switch it on; do not look for another way. Stop and title are not gated.
- Refusals of a start (no target, no password, too many encoder profiles, no ffmpeg, already running) and the server
  side ones (wrong password, mount in use, unreachable): `references/broadcast-and-collections.md`.
- After a start read `stand` once: `laeuft` true and a `zustand` per target. A start that was accepted is not yet
  a broadcast that listeners hear.
- `obs {aktion}`: `stand` (never fails: `verbunden: false` and a `grund` when OBS is not reachable), `aufnahme {an}`,
  `szene {name}`, `sendung {an}`. Starting the OBS stream needs the page switch `agent_darf_obs_senden`
  (`obs_agent_gesperrt`, 403); stopping, recording and the scene need none. Refusals: `obs_nicht_erreichbar`,
  `obs_anmeldung_abgelehnt`, `obs_version_alt` (OBS WebSocket v5 is needed), all in the reference.

## Before the set starts

A DJ does not look for the sound while the room is waiting. What belongs to the set is settled beforehand:

- **Every track is prepared** (`set_zeige`: all `ready`), not only queued.
- **Every voice or chop the set will use is cut** (`track-analysis`) and sits in a kit before the first deck opens (`djk-production`
  for the kit). A word you did not cut is not available live.
- **The loudness is proved, not assumed:** the master chain and the measured level of the loudest part are `djk-production`
  and `djk-measure`, not this skill.

## What goes wrong

- **A refusal is information.** Read `fehler` and `text`, do the one thing they say; never loop on a refused write.
- **"Connection error" or `hand_frist` on a write:** do not repeat blindly. Read the state (`stand`, `cdj_bericht`,
  `sets`) and see whether it landed.
- **Queued is not done.** `{eingereiht: n}` and `202` mean queued: read the state before you say "done".

Details: `references/library-and-preparation.md`, `references/cdj-stick.md`, `references/broadcast-and-collections.md`.
