---
name: djk-production
description: 'Use when a track is to be built or continued in the cypher-dj arrangement: "produce a track", "build me a techno loop", "add a bass line", "make the arrangement", "mix it", "master it", "export the track". Also for the work around it: cutting a sample into a kit or an instrument (tools sampler, kits), importing SFZ, finding a sound together with the human in a sound round (klang_runde), putting a groove machine on a track, and when a project stays a loop or a change was refused with rev_veraltet, spur_unbekannt or transport_laeuft. Reading what is wrong with a mix or its loudness is djk-measure; what to write musically is djk-craft. Not for playing live with a human (djk-live) and not for cutting loops or stems out of a finished recording (track-analysis).'
---

# djk production: building a track in the arrangement

You build a track from the idea to an exported file through the MCP server **`djk-hand`**. The project belongs to the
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
| find a sound | one Baukasten track whose sound should change and you do not know the knob: `klang_runde` renders a few one-knob variants and offers them as places B to D (below) |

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
   transport. A transport the human started is theirs: `transport_laeuft` means wait or ask, never stop it for them.
   In the live container `proj_transport {aktion: "start"}` also mutes every module group that is not muted yet (one history step
   before the start) and starts no module; a module comes in with `gruppenspur_aendern {mute: false}` on its group.
5. **Mix while you write.** Every new element comes with a level, a place in the panorama and its sends. Do not plan a
   later pass that fixes everything. A second round is for a lack you measured (a named track, a named band), not for general polish.
6. **Bass and kick first.** Finish the low end (kick, bass, their balance) before you add melodic or textural parts.
   Decide the key before the first note and keep every pitched part in it.
7. **New parts enter quiet.** Start a new track around -12 dB and bring it up after you measured it.

A song draft that came out of a jam (`jam {nach_produktion: true}`, skill `djk-jam`) is an ordinary project: open it with `proj_oeffnen`
and continue here; a clip that came from a pattern can be regenerated with `clip_aus_muster`.

## A first track, step by step

Preconditions: no deck is playing (`tempo_setzen` is refused with `deck_laeuft` otherwise) and Stop is not pressed.

1. `proj_neu {"name": "First idea"}` creates and opens the project.
2. `proj_kits` lists the drum kits, `graphen {art: "instrument", text: "bass"}` the modular instruments, `klaenge`
   finds one-shots and loops in the library. Kit, RB-338 and Baukasten tracks render offline as they are; a Surge track
   (`geraet: {art: "wirt", name: "surge", slot: 1}`) needs its production host: `instrumente {produktion: [1]}`.
   Clip envelopes on a Surge track: `huellkurve_setzen` with `ziel` `geraet.cc<c>` (a row of the Surge CC table, e.g. `geraet.cc103` = drive; value 0..1 absolute, a 7-bit CC sent one quantum before each note). A CC is sticky and the last writer wins; the end value of the envelope stays in Surge after the clip, nothing is restored. A parameter with such an envelope is not set from the track's parameter map any more, and an envelope on a frozen track drops the freeze.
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

   Chopped breaks: `graphen {text: "break"}` lists the break chop devices (`smp-*`, role drums). `sampler bk_spur {id}` puts one on a new
   track with one clip that plays the slices in order (slice n on note n - 1, note n + 63 reversed); a cut tempo that differs from the
   project is fitted by the SPEED knob. The notes are plain MIDI: rebuild the break afterwards with `proj_noten` and `proj_aendern`
   (move, repeat, drop or double hits). `sampler kit_spur {id}` does the same on a drum kit with one pad per slice.
4. `proj_lage` gives the ids of the three tracks.
5. Write the clips. The short way is a Strudel pattern per clip with `proj_muster {spur_id, start_beat, code, takte}`
   (a clip cycle is four beats at every project meter, one bar only in 4/4, see "Limits and other meters"):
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

## Notes, key and comments

- Read before you edit notes: `proj_noten {clip_id, wahl}` gives note ids and positions (`proj_lage` has only counts); `ton_zaehlung` shows which
  pitches a kit track holds. Change notes in place with `noten_aendern` (by `noten` ids, or by `wahl` with `setze` or `verschiebe`, for example
  `verschiebe {ton: -12}` for one octave down), remove them with `noten_loeschen`, and move chosen notes onto another instrument track with
  `noten_auslagern` (the upper voice of a kit clip, say). You do not need to rewrite a clip for that.
- Key from audio: `harmonie {tonart_von_clip: "<clip id>", probe: true}` only reads the key from the analysed content of an audio clip and writes
  nothing. Without `probe` and `folge` the call is refused (`argument_ungueltig`). `harmonie` is the live harmony lane (session state that the
  Strudel streams follow), not an arrangement tool, so do not set a `folge` with it in the middle of a production. `inhalt {clip_id}` shows what
  was analysed (key segments, chords, beats) with a grade per entry. A correction stays when a new analysis runs.
- `tracker {aktion: "song" | "lesen" | "schreiben"}` shows the same MIDI clips as rows of text (hex velocity, delay, chance, effect columns) and writes them back
  as one undo step. Reach for it when a groove is easier to say as rows than as note lists. The live container and a workbench module have no
  tracker view (`tracker_live`, `tracker_werkbank`).
- A `.mid` file becomes tracks with `proj_midi_import`: call it first with `vorschau: true`, it changes nothing and reports the parts, the tempo
  and which parts lose notes on the one-note-at-a-time RB-338 (`polyphonie`, hint `midi_mono`). Read `references/sampler.md` before you use it.
- `proj_kommentare` lists the notes the human left at a beat while listening (`offen` counts the open ones; `proj_lage` shows the number). Read
  them before you change the arrangement. `kommentar_erledigt` closes one; `kommentar_setzen {beat, text}` leaves your own.

## Find a sound for one track

`klang_runde {aktion: "start", spur_id}` on a Baukasten track offers the three clearest one-knob changes as places B to D next to A, the sound it has
now. `hoeren` plays a place without writing, `waehlen` writes the pick as one undo step. The words and features in the answer are measured, not heard.
A station round and the build path `dub-akkord` (`bauweg`, `kick_id`) change structure instead of one knob.
Read `references/sound-and-machines.md` before the first round, and for a kick tuned to the bass (`kick-synth`), `modulation` (the slot matrix of a graph), `steckfeld`, `graph_plaetze`, `graph_studio`,
foreign plugins (`plugins`) and the groove machine (`maschine`, also how a machine becomes an arrangement).
`proj_bk {aktion: "lage" | "merken" | "laden"}` handles the sound snapshot of the open project, the Baukasten graph on `erz/2`, `erz/3`, `deck/1|2` and `pad/1|2` (`fx/3`, `fx/4` on request) with the knob values: `lage` compares the saved with the live state, `merken` saves what is loaded now (one undo step), `laden` applies the saved sound. Refused: `ki_gestoppt`, `bk_nicht_geladen`, `bk_nichts_geladen`, `kein_projekt`; a channel whose stream has AUTO off is skipped (`auto_aus`).

## Slices, kits and sample instruments

Read `references/sampler.md` when a loop or recording is to be cut (`sampler`), a kit is to be built or tuned to the key (`kits`), or a sample folder, an
SFZ file or a resynthesised sound is to become an instrument. It also holds printing a track to audio (`proj_resample`), the MIDI file import, the
file set for the human (`proj_export_spuren`) and finding or importing material (`bibliothek_bauen`, `import_datei`, `proj_dateien`).

## From a loop to an arrangement

A loop is not a track. Lay the clips out along the time line so that something changes every 8 or 16 bars: an intro with
few elements, a build, a break that removes the kick, a drop that brings it back with one new sound, an outro that
thins out again. Copy and move clips with the clip commands of `proj_aendern`; its tool description lists every command
with its arguments. Movement inside a part comes from automation (`proj_auto`), modulators (`mod_neu` in
`proj_aendern`) and filter rides, not from more tracks. A lane drives its parameter while the transport plays: a value you write on it stays only the rest value, and the
answer says `lane_treibt` with the lane id (for chain parameters, rack macros, Baukasten knobs, the fader of a track, group or return and the pan of a return; not for the pan, mute and solo lane of a track). A track fader written under its lane changes nothing audible: edit the lane or remove it. Move the lane, do not write
the value again: `auto_neu` answers the ids it made as `lanes_neu`, `proj_auto {lane_id}` reads one, `{spur_id}` all of a track, a group, a return or `master` (`strang_id` is the same field), and `proj_auto` with none of them lists every lane of the project without points. A lane the human grabbed by hand (`uebersteuert` in `proj_lage`) keeps his value; `proj_auto_zustand` gives it back when he wants the line again.

## Mix and master

- Groups (`gruppenspur_neu`), returns for reverb and delay (`return_neu`, `send_setzen`) and insert effects are project
  commands like the others. Read `proj_routing` before you change the routing. A group can be a member of a group (`gruppenspur_neu {mitglieder}`
  takes tracks and groups, `ziel_setzen` moves one under another; a cycle is `routing_zyklus`), so a drum bus can hold a kick bus. All groups together are 16 (`routing_grenze`). Saved groups: `references/sampler.md`.
- `proj_lage {kompakt: true}` keeps the mixer picture without insert values, knob values and pattern code, and `proj_lage {spuren: ["s2", "master"]}` reads only those
  strips; read the values of one stage with `proj_routing`.
- `proj_lautheit` measures the loudness per track and of the sum, offline. Use it to find the track that sits far above
  or below the others. `je_takte: 8` adds the curve over the whole range, one value per window of eight bars, from the same renders: ask once for the
  whole song, not once per section.
  A track the project keeps silent is listed with its reason (`ruht` for resting clips, `clip_stumm` for muted ones), not as an empty measurement.
  The per-track numbers pass through the master chain by default, a `lim` stage included. In one session, with the master pushed hard into the limiter, every loud track read near the ceiling and the
  numbers no longer followed the faders. For the balance of the tracks use `ohne_master: true` (also on `proj_analyse`): it renders without the master stages and fader, the group chains, sends and returns stay as the mix has them, and the answer says `messpunkt: "vor_master"`. Measure the balance that way, set the master level afterwards. Every answer carries `rechenzeit_s`.
- `proj_analyse` compares one strip against another or against the master (band energies, overlap).
- `proj_analyse {urteil: true}` is your ear while you produce: one line per finding over the whole range (bass masking,
  harshness, key clash, level against the role, mono bass, groove, flat arc), worst first. Run it after a section is
  built and before you call it finished. It is measured, not heard (`gehoert: false`): name it that way. It no longer says "too quiet" for a section whose level fell by 4 dB or more
  against the one before (a break; `ungeprueft` names the bars it held back), it compares the loudest section with the intro and with the outro for the arc, `mono_tief` does not count a track's low band below -50 dB, and the resonance hint of a track strip skips the fundamental of a note that track plays. A finding for a part you left out on purpose that still comes is yours to dismiss, and say so; where a hot kick and the limiter keep intro and outro as loud as the drop,
  read the curve of `proj_lautheit {je_takte: 8}` too.
  A run costs time (one session, 64 bars, 11 tracks: `proj_lautheit` 4 to 6 minutes, `urteil` about 11, `proj_export` about 1). A call waits as long as its description says, and the run goes on if your
  client gives up first, so set a long client timeout; a second `urteil` during a run is answered `beschaeftigt`.
- `mischung {ziel}` gives a rough verdict on the playing master against a genre curve. It is a hint, not a grade.
- To print a track, group or return to audio, use `proj_resample`: `proj_bounce` and `proj_zusammenfuehren` refuse a chain with inserts (`merge_inserts`). Files of the mix, every track alone and every return: `proj_export_spuren`. Both are in `references/sampler.md`.
- The MIDI of the parts as a file next to the stems and the master: `proj_export_midi {}` writes `<slug>.mid` with all parts and one file per instrument track for the loop range (or `von_beat` to `bis_beat`). It renders nothing and works with the transport running. Audio, stream and machine tracks and muted tracks are not in it, and `ausgelassen` in the answer names each one with its reason. The deterministic stages of a track's MIDI chain are applied (chord, scale, synced arp, velocity curve and fixed value, groove swing; `stufen: false` writes the clip notes as stored); the random ones (random or free arp, velocity `zufall`, `chance` below 100, groove `humanise`) are not in the file, and `nicht_angewandt` in the answer names them per track.
- `proj_export {}` renders the loop range to a WAV file and reports `lufs_i`, `lra` and `true_peak_dbtp`. A true peak
  above -1 dBTP or a loudness far from what the human asked for is a fault you name. It is also the cheapest measuring loop for loudness corrections. With `ziel {lufs_i, true_peak_dbtp}` read `lufs_abstand`:
  `ziel_ok` ignores the loudness distance and turns false only on the peak; `ziel_regel` says it in the answer (the distances, the tolerance used, loudness none, true peak any excess).
  Nothing enforces a master level: the set limiter ceiling (default -1 dBTP) is what the peak is compared with.
  An answer of `proj_export`, `proj_export_spuren`, `proj_export_midi`, `proj_stems` or `mix_aufnahme` with `fluechtig: true` names a file in a RAM folder of a test instance: it is gone when that instance stops, so copy it out before.

### Duck any track under any other track (sidechain)

Two routes, both in one `proj_aendern` list and one undo step. Read `proj_lage` first: `spur_id` is a track id (`s2`), a
`key` names a track by its **number** `nr` (the `nr` field of the same track in `proj_lage`).

1. Preset compressor. `duck_durch_kick` takes any track as the key, not only a kick (the name is historic):
   `{"befehl": "duck_durch_kick", "spur_id": "<atmo id>", "kick_id": "<voice id>"}`. It appends a `komp` stage to
   `spur_id` keyed by the input of `kick_id` (threshold -30 dB, ratio 8, attack 1 ms, release 150 ms). The two ids must differ.
2. Own values and key point. A `komp` stage with a `key` object `{quelle, nr, punkt}`; `quelle` is `spur`, `grp`
   (group) or `ret` (return), `punkt` is `pre` or `post` (after the source's own inserts and fader), so a ducked voice
   keys the compressor with what is really heard. `deck` (numbers 1 to 4) and `erz` (number 1) key on the DJ mixer
   inputs and are live only; leave `punkt` out for them:
   `{"befehl": "insert_setzen", "strang_id": "<atmo id>", "pos": 0, "art": "komp", "werte": {"schwelle": -30, "ratio": 4, "release": 200}, "key": {"quelle": "spur", "nr": 3, "punkt": "post"}}`
   (`pos` is required: 0 puts the stage first, a later stage moves back; `duck_durch_kick` appends at the end.) A stage has one key: `key` and `sc` exclude each other.
   Change the key later with `insert_param_setzen {insert_id, param: "key", wert: {...}}`; `wert: null` removes it.

`insert_info {art: "komp"}` lists the value names and ranges and, under `schluessel`, the shape of `key`. `duck_durch_kick` keys the input of the source track (`pre`); use route 2 for `post`, a group or a return. A key that
cannot work is refused with a reason: `sidechain_spaet` (the source is computed after the stage), `sidechain_zyklus`
(the source depends on the stage, e.g. a track keyed by its own post), `sidechain_quelle` (the source is not available).
Fix: key a track or a group that comes before the stage, or use `punkt: "pre"`. The gain reduction of the stage is `ins_gr` in `lage` (key
`ins/komp/<n>`, in dB, only while the project plays and the stage computes); `proj_routing` shows the settings of the stage.

The preset suits a short kick. In one project, with a kick that has a long tail, it held the bass about 17 dB down on average; a threshold about 10 dB
below the kick peak, ratio 4 and release 90 ms gave about 4 dB. One project, not a rule: after you duck, measure the bass alone (`proj_lautheit`) and
set the values from that. `proj_lautheit` renders each track through its group and the master with a keyed compressor still ducking, so the bass in that
list already includes the duck.

### Linear-phase EQ

An `eq` stage can filter without phase shift in the export: `insert_param_setzen {insert_id, param: "linear", wert: 1}` (0 goes back to minimum phase). Use it where phase matters, for example on a bus that is mixed with a parallel copy of itself. It is a render property: while the project plays (live, freeze, tap and an export that has to run in real time because of a plugin stage) the stage is the normal EQ with the same bands and no extra latency, so nothing is late; the offline render (export, bounce, stems) filters with 4096 taps, compensates its 2048 samples (42.7 ms) on every path so the file stays aligned. A linear stage is a static EQ in both modes: its dynamic bands and key are off while playing too, so the export sounds like the playback. The accuracy below about 60 Hz is limited in the render, so leave low cuts to a minimum-phase stage. Render limits, checked when you set it: at most 16 linear stages per project (`linear_voll`) and a limit on the delay the compensation holds (`pdc_zu_lang`); a refusal changes nothing. Measured only: how it sounds is not judged by a listener yet.

### Level before the limiter

The `lim` stage has only `decke` (ceiling) and `abklingen` (release) and no input gain. To drive it, put a `utility`
stage in front of it (`gain` in dB, -60 to +24) and measure with `proj_export` (`lufs_i`, `true_peak_dbtp`, `limiter_db_max`):

```json
{"label": "Master gain before limiter", "befehle": [
  {"befehl": "insert_setzen", "strang_id": "master", "pos": 0, "art": "utility", "werte": {"gain": 3}},
  {"befehl": "insert_setzen", "strang_id": "master", "pos": 1, "art": "lim", "werte": {"decke": -1, "abklingen": 120}}
]}
```

`pos` counts from 0 in the chain; a stage already in the chain moves back. Keep the `utility` before `lim`: a gain after the limiter breaks
the ceiling. Raise `gain` in small steps; the limiter should reduce by about 3 dB on average, not more (skill `djk-craft`, `mix.md` X13).

## Limits and other meters

- At most 128 tracks, 16 groups, 8 returns, 32 Baukasten tracks per project (rack members count), 8 kit devices and 8 rack devices; a command that would pass one is refused.
- One meter per project and, unless a tempo map is set, one tempo. A project can carry a tempo map of at most 31 entries (`proj_aendern` `tempo_karte_setzen`, `tempo_punkt`, `tempo_punkt_weg`; `proj_transport` `tempo_karte_an`/`tempo_karte_aus`; 60 to 200 BPM). `proj_midi_import` turns the tempo changes of a file into map entries (`karte_eintraege`), and freeze, resample, bounce, merge and recording run under the map and carry `karten_stempel`. Plugin instruments share the two Surge host places (a third is `slot_belegt`); plugin effects sit on `host` stages, `insert_info` gives their `max_stufen` (`references/sound-and-machines.md`).
- `taktart_setzen {taktart: [n, 4]}` (n 2 to 12) sets another meter; other denominators are refused. The ruler, the bar fields, the metronome accent, the count-in, the start quantise and the recording start follow the meter (a bar is n beats). Pattern clips stay four beats per cycle at every meter, so read a pattern clip back (`proj_noten`: `laenge_beats`, `beat_bis`) before you plan how many cycles fill a bar.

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
While the transport runs, a `proj_aendern` that made the core load the playback again answers the hint `wiedergabe_neu_geladen {wiedergabe_rev, text}`: the human may hear a short crackle, so make such a change between phrases or with the transport stopped.
A `proj_aendern` that leaves two clips of one track overlapping answers the hint `clips_ueberlappen` (track, both clip ids, the beats): both play, which doubles hits on a kit track; move or shorten one if it is not meant.

After a mistake that reached the project, `proj_undo` is the clean way back, `proj_redo` brings an undone step back until the next change, and `proj_verlauf` lists the steps with
who made them. `proj_versionen` and `proj_version_sichern` keep named states; save one before a large change. `proj_versionen {vergleich: [a, b]}` (two ids from the list, `"jetzt"` is the open state) changes nothing and answers what changed from a to b in project terms: `vergleich.zeile` is the three biggest changes in one line, `gleich` is true when nothing differs, and the other fields (tempo, key, length, tracks, clips, notes, markers) are there only when they say something. Read it before `proj_version_zurueck`. `proj_version_zurueck {id}` restores one (it saves the current state as
"before restore" and reopens the project, so it is refused like any project switch). `proj_liste` lists the projects; `proj_umbenennen {slug, name}` renames a stored project (the shown name only, the folder and slug stay; the open project cannot be renamed, `projekt_offen`).
