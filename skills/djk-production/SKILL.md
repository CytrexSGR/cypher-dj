---
name: djk-production
description: 'Use when a track is to be built or continued in the cypher-dj arrangement: "produce a track", "build me a techno loop", "add a bass line", "make the arrangement", "mix it", "master it", "export a loop". Also for: cutting a sample into a kit or an instrument (tools sampler, kits), importing SFZ, finding a sound together with the human in a sound round (klang_runde), putting a groove machine on a track, building presets for a genre and letting the human judge many of them on the listening bench (hoerbank), and when a project stays a loop or a change was refused with rev_veraltet, spur_unbekannt or transport_laeuft. Reading what is wrong with a mix or its loudness is djk-measure; what to write musically is djk-craft; a finished track that is to be handed out (delivery files, tags, cover, stems) is djk-release. Not for playing live with a human (djk-live) and not for cutting loops or stems out of a finished recording (track-analysis).'
---

# djk production: building a track in the arrangement

You build a track from the idea to a finished mix through the MCP server **`djk-hand`**. The project belongs to the
studio's page server; you change it only with command lists, never with files. The human sees every change on the page at
once and can undo each one.

**First step of every session: call `ueberblick` once, before anything else.** It reads what the studio holds right now (the
streams, the places, graphs, the library) and changes nothing; then read the project with `proj_lage`.

**Your own notes:** read `references/own-notes.md` if it has entries; write what you learn there, not into the other files: an update keeps this file and replaces the others.

## The loop you work in

| Step | Tool |
|---|---|
| read | `proj_lage` (tracks, clips, ids, rev), `lage` (tempo, what else is playing) |
| build | `proj_aendern {label, befehle: [...]}`: one list is one undo step, all or nothing |
| play | `proj_transport {aktion: "start", beat: 0}`, then `warte {takte: 4}` |
| measure | live: `pegel`, `spektrum`, `mischung`; offline: `proj_lautheit`, `proj_analyse`, `proj_export` |
| correct | only with a named, measured fault; `proj_undo` takes one step back |
| choose | an impression with several plausible causes: `mix_runde {aktion: start \| lage \| hoeren \| waehlen \| ende \| noten_vorschlag}`, up to three candidates (`proj_aendern` commands, also another instrument or kit for a track, or other notes of one track: a word like "monotonous" means the notes, take `noten_vorschlag`) heard as places A to D, nothing written before the pick (skill `djk-craft`, `mix.md` X19) |
| build presets, let the human judge many | build: recipe card, knobs set explicitly, `presets_speichern`, measure; judge: `hoerbank` (queue, the human keys keep / rework / discard), then `hoerbank_urteile` (`references/presets.md`) |
| find a sound | one Baukasten track whose sound should change and you do not know the knob: `klang_runde` renders a few one-knob variants and offers them as places B to D (`references/sound-and-machines.md`); a ready-made sound: `presets_suchen`, `presets_anwenden` (skill `djk-craft`, `sound.md`) |

You do not hear. Measurements find faults (clipping, an empty band, a track 12 dB too loud, a phase problem); they do
not tell you whether the track is good. Say what you measured and leave the verdict to the human.

## Rules

1. **Ids are read, never guessed.** The server gives track ids (`s1`, `s2`, ...) and clip ids. After every `spur_neu` call
   `proj_lage` before you write clips to the new track.
2. **One list, one idea.** Give every `proj_aendern` a `label` that says what it does ("Bass line bars 1-8"). The label
   is what the human reads in the undo history.
3. **A failed command voids the whole list.** Read the reason, fix that command, send the list again. `rev_veraltet`
   means the project moved under you: read `proj_lage` again and rebuild the list on the new state. A field the tool does not
   know is refused with `argument_ungueltig` and the nearest right field (`von_beat` for `beat`), so nothing runs from a wrong
   name; an unknown command is `befehl_unbekannt` with the nearest command names.
4. **Transport and rendering exclude each other.** `proj_export`, `proj_freeze` and `proj_lautheit` need a stopped
   transport. A transport the human started is theirs: `transport_laeuft` means wait or ask, never stop it for them;
   one you started yourself you stop with `proj_transport {aktion: "stopp"}` before you render.
   In the live container `proj_transport {aktion: "start"}` also mutes every module group that is not muted yet (one history step
   before the start) and starts no module; a module comes in with `gruppenspur_aendern {mute: false}` on its group.
5. **Mix while you write.** Every new element comes with a level and a place in the panorama; its sends follow once the dry
   balance of that section holds (Owsinski 2022, interview on building a mix: balance, pan, EQ and compression first,
   effects for depth after). Do not plan a later pass that fixes everything. A second round is for
   a lack you measured (a named track, a named band), not for general polish.
6. **Bass and kick first.** Finish the low end (kick, bass, their balance) before you add melodic or textural parts: drums first, the
   kick has to work with the bass, then the rest in order of importance (Snoman 2025, mix order; Owsinski 2022: in dance music
   the kick is the obvious starting point). Decide the key before the first note and keep every pitched part in it.
7. **New parts enter quiet.** Start a new track around -12 dB and bring it up after you measured it.

## A first track, step by step

Preconditions: no deck is playing (`tempo_setzen` is refused with `deck_laeuft` otherwise) and Stop is not pressed.

1. `proj_neu {"name": "First idea"}` creates and opens the project.
2. `proj_kits` lists the drum kits, `graphen {art: "instrument", text: "bass"}` the modular instruments, `klaenge`
   finds one-shots and loops in the library. Kit, RB-338 and Baukasten tracks render offline as they are; a Surge track
   (`geraet: {art: "wirt", name: "surge", slot: 1}`) needs its production host: `instrumente {produktion: [1]}`.
   Clip envelopes on a Surge track (`huellkurve_setzen`): `references/arrangement-detail.md`.
3. `proj_aendern` with the tempo and the tracks:

```json
{"label": "Tempo and tracks", "befehle": [
  {"befehl": "tempo_setzen", "bpm": 128},
  {"befehl": "spur_neu", "art": "instrument", "name": "Drums", "geraet": {"art": "intern", "name": "kit", "kit": "starter"}},
  {"befehl": "spur_neu", "art": "instrument", "name": "Bass", "geraet": {"art": "intern", "name": "rb338"}},
  {"befehl": "spur_neu", "art": "instrument", "name": "Pad", "geraet": {"art": "intern", "name": "bk", "graph": "juno-pad"}}
]}
```

   Use a kit name from `proj_kits` and a graph name from `graphen`; an unknown name is refused. `proj_kits {name}` answers the sound
   names of that one kit with their variants and the length of each, so look there before you write an `s("...")` line.
   A graph whose sample file is gone from the graph folder is refused at the command (`graph_datei_fehlt`, naming graph and file).

   Chopped breaks (`bk_spur`, `kit_spur`): `references/sampler.md`.
4. `proj_lage` gives the ids of the three tracks.
5. Write the clips. The short way is a Strudel pattern per clip with `proj_muster {spur_id, start_beat, code, takte}`
   (a clip cycle is four beats at every project meter, one bar only in 4/4, see "Limits and other meters" in `references/mix-and-master.md`):
   - drums: `s("bd*4, ~ cp ~ cp, hh*8")` (an unknown sound name is refused with the list of the kit's sounds; on a live drum stream it is dropped silently)
   - bass: `note("a1 ~ a1 [~ a1] c2 ~ a1 ~")`
   - pad: `note("<[a3,c4,e4] [f3,a3,c4]>")`

   One `proj_aendern` list takes at most eight `clip_aus_muster` commands (`argument_ungueltig` above that): lay out a long arrangement in several lists.

   The exact way is `clip_neu` inside `proj_aendern` with a `noten` list
   (`{"beat": 0, "laenge": 0.5, "ton": 33, "vel": 100}`; `beat` counts inside the clip, `ton` is the MIDI number).
6. Set levels and the loop range in one list: `spur_aendern {spur_id, fader_db, pan}` per track and
   `loop_setzen {an: true, von_beat: 0, bis_beat: 16}`.
7. `proj_transport {"aktion": "start", "beat": 0}`, `warte {"takte": 4}`, then `pegel` and `mischung`.
8. Tell the human what plays and what you measured. Wait for their word before you build further.

## A hardware instrument as the sound of a track

The human's own synthesizer or drum machine, set up in the studio under New device with its MIDI cable, is an instrument like
any other. Write `geraet: {art: "external", device: "<its name>"}` in `spur_neu` (or `spur_aendern`), `ext:<name>` in a pattern
head (`folge drums "ext:Drum Box" 2bar`), in `jam {spur, instrument}` and in the track list of a free groove box. Use the exact
name it was set up with; a name that is not set up makes a silent track. Play it like any track:

- Notes carry velocity and length. A drum machine listens to fixed note numbers: ask the human which note is which part, do
  not guess from the piano roll.
- `parameter` `k1` to `k8` (and `werte`/`kurve` lines on them) are MIDI controllers: cutoff (74), resonance (71), EG int (79),
  glide (5), EG time (75), FX send (91, a switch: on above 0.5), pan (10), level (7), unless `cc` names other numbers. A knob
  nobody set sends nothing, so the instrument keeps its own setting.
- The strip of the track does not reach the hardware: `fader`, `pan`, inserts and sends change nothing you would hear. Set level,
  EQ and effects on the strip of the input place its sound comes back on. `mute` and `solo` of the track do work (also as lanes).
- `program` (with `bank`) picks its sound when the pattern starts to be heard; `transpose` and `channel` fit it to the part;
  `offset_ms` nudges it against the beat (negative is earlier) after ALIGN was done on its input.
- You cannot hear it from the track: its sound comes back on the input of the device, so read `pegel` there, and ask the
  human what he hears. Changes of sound on the instrument itself are his.
- `proj_export` and the bounce tools refuse it (`external_not_rendered`): record it onto an audio track from its input, mute
  the hardware track, then export.

## Notes and comments

- Read before you edit notes: `proj_noten {clip_id, wahl}` gives note ids and positions (`proj_lage` has only counts); `ton_zaehlung` shows which
  pitches a kit track holds. Change notes in place with `noten_aendern` (by `noten` ids, or by `wahl` with `setze` or `verschiebe`, for example
  `verschiebe {ton: -12}` for one octave down), remove them with `noten_loeschen`, and move chosen notes onto another instrument track with
  `noten_auslagern` (the upper voice of a kit clip, say). You do not need to rewrite a clip for that.
- `proj_kommentare` lists the notes the human left at a beat while listening (`offen` counts the open ones; `proj_lage` shows the number). Read
  them before you change the arrangement. `kommentar_erledigt` closes one; `kommentar_setzen {beat, text}` leaves your own.

## Where to read more (open the file when the line says so)

- `references/passes.md`: **a whole track** ("make me a track"), or one you take over half built: the production sheet (`proj_sheet`, saved with the
  project), seven passes with a done line and craft cards each, the critic after every pass. Start with `proj_sheet {aktion: "read"}`: when there is a
  sheet, go on from its pass. Worked example with every call: `references/passes-example-acid.md`.
- `references/sound-and-machines.md`: before the first sound round (`klang_runde`); for a kick tuned to the bass, modulation, where a graph runs, foreign plugins, the groove
  machine (`maschine`), the sound snapshot of the project (`proj_bk`).
- `references/sampler.md`: when you cut a loop or recording (`sampler`), edit an audio clip in place (`wave`), build or tune a kit (`kits`), make an instrument from samples or SFZ, print a track to audio
  (`proj_resample`), import a `.mid` file (`proj_midi_import`: call it with `vorschau: true` first), find or import material, or chop a break.
- `references/arrangement-detail.md`: when you plan how many bars each section gets, write on an automation lane (`proj_auto`), put a clip envelope on a Surge track, read a key from audio (`harmonie`), write a groove as rows
  (`tracker`), compare or restore versions, continue a draft from a jam, or `proj_aendern` answers the hint `wiedergabe_neu_geladen` or `clips_ueberlappen`.
- `references/mix-and-master.md`: when you set levels and headroom, plan the buses and sends, route groups, returns and inserts, read a big mixer compactly (`proj_lage {kompakt: true}`), read loudness numbers, run `proj_analyse`, need the rest of the
  sidechain or a linear-phase EQ, prepare stems or a pre-master for someone else, or plan past the limits (tracks, groups, tempo map, meters other than 4/4).
- `references/presets.md`: when you build presets for a genre or role, rework presets the human marked, or let the human listen through many presets (`hoerbank`, `hoerbank_urteile`).
- skill `djk-release`: when the human calls the track finished and files leave the studio (delivery files, a loudness target, tags and cover, stems, MIDI). Load it before the first export for a release.

## From a loop to an arrangement

A groove box gives you the first version in one call: `maschine {aktion: "arrangement", quelle: {art: "live", platz} | {art: "modul", slug},
form: "club" | "tech-house" | "schranz" | "dnb" | "dub", minutes: 4 | 6 | 7}` writes intro, groove, build, drop, a 32 bar break, a second drop and an
outro as a new group, with section markers and slow filter and reverb moves, one undo step (the open project must be a production project). Then
listen and change it: the answer says what each track was taken for.

A loop is not a track. Lay the clips out along the time line so that something changes every 8 or 16 bars: an intro with
few elements, a build, a break that removes the kick, a drop that brings it back with one new sound, an outro that
thins out again. Keep the intro and the outro a DJ can use: 16 bars or more, usually 32, of stripped beat (Secrets of House Music Production 2015,
intros and outros). A short intro of 8 to 16 bars is the variant for a track inside a set (`djk-craft`, `arrangement.md`); 8 is
the lowest value a book gives, from a DJ's account (Butler 2006, interview). New elements and fills come at intervals of 8 bars
at least, more often 16, in progressive house up to 32 (Secrets of House Music Production 2015, structure).
Sketch the whole length early, about 64 bars, and detail it after (Snoman 2025, arrangement). Lengths per genre with their sources:
`references/arrangement-detail.md`, "Section lengths"; the musical shape of each section: `djk-craft`, `arrangement.md`.

Copy and move clips with the clip commands of `proj_aendern`; its tool description is only an index of the
command names: `proj_befehl {befehl: "clip_aendern"}` gives the fields, ranges and refusals of one command, `proj_befehl {liste: "befehle"}` lists them all and
`proj_befehl {liste: "ziele"}` lists every lane target (`send.<id>`, `geraet.*`, `insert.*`, `rack.m1..m4`). Movement inside a part comes from automation (`proj_auto`), modulators (`mod_neu` in
`proj_aendern`) and filter rides, not from more tracks. Read `references/arrangement-detail.md` before you write a value on a lane.

## Mix and master

- Groups (`gruppenspur_neu`), returns for reverb and delay (`return_neu`, `send_setzen`) and insert effects are project
  commands like the others. Read `proj_routing` before you change the routing.
- `proj_lautheit` measures the loudness per track and of the sum, offline. Use it to find the track that sits far above
  or below the others. To judge the balance of the tracks use `ohne_master: true` (also on `proj_analyse`); why: `references/mix-and-master.md`.
- `proj_analyse {urteil: true}` is your ear while you produce: one line per finding over the whole range (bass masking,
  harshness, key clash, level against the role, mono bass, groove, flat arc), worst first. Run it after a section is
  built and before you call it finished. It is measured, not heard (`gehoert: false`): name it that way.
- `mischung {ziel}` gives a rough verdict on the playing master against a genre curve. It is a hint, not a grade.
- `proj_export {}` renders the loop range to the 48 kHz 32 bit float master and reports `lufs_i`, `lra` and `true_peak_dbtp`. A true peak
  above -1 dBTP or a loudness far from what the human asked for is a fault you name. It is also the cheapest measuring loop for loudness corrections.
  The master is not a file to hand out: delivery files, tags, cover, stems and MIDI are in skill `djk-release`.

### Duck any track under any other track (sidechain)

Two routes, both in one `proj_aendern` list and one undo step. Read `proj_lage` first: `spur_id` is a track id (`s2`), a
`key` names a track by its **number** `nr` (the `nr` field of the same track in `proj_lage`).

1. Preset compressor. `duck_durch_kick` takes any track as the key, not only a kick (the name is historic):
   `{"befehl": "duck_durch_kick", "spur_id": "<atmo id>", "kick_id": "<voice id>"}`. It appends a `komp` stage to
   `spur_id` keyed by the input of `kick_id` (threshold -30 dB, ratio 8, attack 1 ms, release 150 ms). The two ids must differ.
2. Own values and key point. A `komp` stage with a `key` object `{quelle, nr, punkt}`; `quelle` is `spur`, `grp`
   (group) or `ret` (return), `punkt` is `pre` or `post` (after the source's own inserts and fader), so a ducked voice
   keys the compressor with what is really heard:
   `{"befehl": "insert_setzen", "strang_id": "<atmo id>", "pos": 0, "art": "komp", "werte": {"schwelle": -30, "ratio": 4, "release": 200}, "key": {"quelle": "spur", "nr": 3, "punkt": "post"}}`

`insert_info {art: "komp"}` lists the value names and ranges and, under `schluessel`, the shape of `key`. `duck_durch_kick` keys the input of the source track (`pre`); use route 2 for `post`, a group or a return. A key that
cannot work is refused with a reason: `sidechain_spaet` (the source is computed after the stage), `sidechain_zyklus`
(the source depends on the stage, e.g. a track keyed by its own post), `sidechain_quelle` (the source is not available).
Fix: key a track or a group that comes before the stage, or use `punkt: "pre"`. After you duck, measure the bass alone (`proj_lautheit`); the preset suits a short kick, so with a long kick tail set the values from that
(the rest of the sidechain: `references/mix-and-master.md`).

### Level before the limiter

The `lim` stage has only `decke` (ceiling) and `abklingen` (release) and no input gain. To drive it, put a `utility`
stage in front of it (`gain` in dB, -60 to +24) and measure with `proj_export` (`lufs_i`, `true_peak_dbtp`, and for the reduction `pm_limiter_db_max` and `pm_limiter_db_p95`; `limiter_db_max` is the set limiter behind the export and does not see this stage):

```json
{"label": "Master gain before limiter", "befehle": [
  {"befehl": "insert_setzen", "strang_id": "master", "pos": 0, "art": "utility", "werte": {"gain": 3}},
  {"befehl": "insert_setzen", "strang_id": "master", "pos": 1, "art": "lim", "werte": {"decke": -1, "abklingen": 120}}
]}
```

`pos` counts from 0 in the chain; a stage already in the chain moves back. Keep the `utility` before `lim`: a gain after the limiter breaks
the ceiling. Raise `gain` in small steps; the limiter should reduce by about 3 dB, not more (`pm_limiter_db_p95`; skill `djk-craft`, `mix.md` X13). The steps up to the delivery files: skill `djk-release`. A file for a mastering engineer carries no limiter: `references/mix-and-master.md`, "Levels and headroom".

## When something goes wrong

| Reason | What it means | What you do |
|---|---|---|
| `ki_gestoppt` | the human pressed Stop | stop working, tell them, wait |
| `rev_veraltet` | the project changed since you read it | `proj_lage`, rebuild the list |
| `spur_unbekannt`, `clip_unbekannt` | a wrong id | `proj_lage`, use the id it shows |
| `transport_laeuft` | the human's transport runs | wait or ask them to stop it |
| `deck_laeuft` | a deck plays, the tempo is locked | leave the tempo, or ask |
| `regler_abgelehnt` | the human holds that control | leave it alone for eight bars |
| `kit_unbekannt`, `klang_unbekannt` | a name that does not exist | read the list in the answer, pick from it |
| `muster_fehler` | the pattern does not parse | fix the line and column it names |
| `wirt_fehlt` | the Surge host of a production slot is down | `instrumente {produktion: [slot]}`, then again |
| `live_laeuft` | the live set sounds; a project switch would silence it | save, announce, `stille {alles: true}` (plain `stille` leaves decks and the transport running), then switch (skill `djk-live`) |
| `wiedergabe_nicht_geladen` | the core refused to load the playback of this revision; a start would play an older one or nothing | read `text` (`ursachen` names a graph and the sample file it lacks), fix that, change something so a new revision loads, `proj_lage` again |

**The core can refuse a whole playback for one bad thing**, with no word from the commands. When it did, `proj_lage` carries `kern.nicht_geladen` (`rev_nicht_geladen`, `kern_grund`, `text`, `ursachen`),
`proj_aendern` answers a hint with the same text, and `proj_transport {aktion: "start"}` is refused. A project that sounds like an old state after your change is the sign. Without `ursachen` the reason is only in the core's journal: `proj_undo` the last change and tell the human.
The two hints of `proj_aendern` `wiedergabe_neu_geladen` and `clips_ueberlappen`: `references/arrangement-detail.md`.

After a mistake that reached the project, `proj_undo` is the clean way back, `proj_redo` brings an undone step back until the next change, and `proj_verlauf` lists the steps with
who made them. `proj_versionen` and `proj_version_sichern` keep named states; save one before a large change. Before you compare or restore a saved version (`proj_versionen {vergleich}`, `proj_version_zurueck`): `references/arrangement-detail.md`.
