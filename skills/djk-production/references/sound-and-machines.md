# Sound rounds, modulation, graph places and groove machines

Read this when a Baukasten track needs a different sound and you do not know which knob does it (`klang_runde`), when a kick should be tuned to the
bass (`kick-synth`), when a graph itself should move (`modulation`, `steckfeld`), when you need to know where a graph runs or why a signal does not arrive
(`graph_plaetze`, `graph_studio`), when a drum or bass box (`maschine`) should become part of an arrangement, when a foreign plugin is to be used
(`plugins`), or when the sound of the open project is to be saved or loaded as a snapshot (`proj_bk`). The arguments of a `proj_aendern` command are in `proj_befehl {befehl}`, those of the other tools in their descriptions; this card holds the order of work and the mistakes.

## Find a sound for one track: klang_runde

A round renders the track with a few one-knob changes of its sound, measures them and offers the clearest as places B, C and D next to A, the
sound the track has now. Nothing is written until `waehlen`.

1. `klang_runde {aktion: "start", spur_id}` on a Baukasten track. `schritt` says how clearly the neighbours must differ (fein, normal, grob).
2. Read `plaetze`: each place names its knob, the values before and after, a word for the clearest change and the measured features. The word and the
   features are measurements, not what you hear.
3. `hoeren {platz, runde}` plays a place for a moment without writing. With `vergleich: true` the server alternates A and the place bar by bar;
   that needs a running transport, and it ends after 30 s without a `lage` or `hoeren` call of yours.
4. `waehlen {platz, runde}` writes the pick as one undo step. Then `start` again for new neighbours. `zurueck` walks back in the family tree of
   the track; `ende` drops the round.

Judge the places before you offer them: each carries `staerke`, `pegel_db` and `merkmale`, and a place with `anschlag: true` is the strongest its knob can do. A knob that has a lane or an
envelope is never a place, and a finished round with only A and a `hinweis` means no knob makes an audible difference on this pattern. Show the human the places that differ clearly
(`schritt: "grob"` asks for strong ones), say in one sentence which way each goes, and ask whether it pleases, not whether they hear a difference. Measuring every knob of a graph
at once is not a tool of the hand (the repository's `regler_analyse` is a cargo example); `klang_runde` is the hand's way to ask that question.

Every call after `start` takes the `runde` of the state you read; a round the human started meanwhile answers `runde_veraltet` instead of being touched.
A round also refuses `spur_still` (a silent track), `geraet_falsch` (not a Baukasten track) and, in a module that holds a machine place,
`maschine_nicht_offline` (the round renders offline and cannot play a machine).

**Structure instead of one knob.** `start` with a `station` offers up to three structural changes you wrote yourself (graph operations, knob values or
project commands). With `bauweg: "dub-akkord"` it runs the next station of that build path on the track; `station` names one by id, and `kick_id`
names the kick track for stations that duck by it. `state.station {bauweg, nr, anzahl}` says where you are. A station whose alternatives were all
refused is skipped (`station_leer`) and the next `start` goes on; the skipped mark survives a restart of the studio, except when one of the refusals was a failed analysis (then the next `start` offers the station again). `bauweg_fertig` means every station is picked or skipped, `bauweg_passt_nicht`
that the graph of the track cannot take the path (the detail says why), `station_braucht` that the track lacks something the station needs, for
example the kick track. No tool lists build paths; `dub-akkord` is the one that ships.

## A kick tuned to the bass: kick-synth

The Baukasten instrument `kick-synth` (find it with `graphen {art: "instrument", text: "kick"}`) is for building the low end first: its Tune knob sets the pitch the tail settles on, 20 to
130 Hz on a log scale, to a tenth of a hertz. The MIDI note only triggers it: every note number renders the same sound, so a note does not tune it. Set knob 1 with `geraet_param_setzen {spur_id, param: "k1", wert}`
(a position from 0 to 1) to the root of the bass (the device document lists scale notes with their positions: position = ln(Hz / 20) / ln(6.5)) and write the pattern as a plain trigger. Decay
(50 to 3000 ms) is the tail; the release uses the same time. Three factory presets ship (`presets_suchen {text: "kick-synth"}`). The device document marks its values as measured on
renders, not heard: tell the human so.

## Modulation of a graph

`modulation` edits the slot matrix of a Baukasten graph: a source (an LFO, an envelope, a knob, note velocity or key) moves one input of a block by a
depth. Do not mix it up with `mod_neu` of `proj_aendern`, which makes a project modulator that moves a mixer or device value of a track.

- Without `spur_id` the call rewrites the graph FILE: no undo, and a track without a list of its own plays the file's list. Pass `als`
  with a new name to write a copy and leave the original alone. A graph on a console channel must be put there again (`graph`) to play new slots.
- With `spur_id` it edits the list of one project track: one undo step, the file stays untouched. `zeige` says whether the list that plays belongs to
  the track or to the file (`quelle_der_liste`); `zurueck {spur_id}` gives the track's own list up. A write gives the track its own list, also an empty
  one, which silences the file's slots for this track.
- Start with `zeige`; a slot is addressed by its position `mod_id`, and removing one moves the later ids up. A target that cannot be modulated is
  refused with a message that lists the ones that can.
- A core that refused the list at load plays the graph without it; `zeige` then carries the warning `modulation_abgelehnt`.
- The track's own list lives in its device (`geraet.modulation`). A `spur_aendern` that sends the whole `geraet` to change a knob, without
  that field, drops the list (measured 2026-12-07: a velocity slot was gone after a knob change). Change knobs first and add the slots last, or run
  `modulation zeige {spur_id}` after any device change and put the slots back.

- **Patch field.** A graph with a matrix block can be rewired pin by pin: `steckfeld {aktion: "zeige", spur_id}` first (it lists the labels and whether the track has its own pins or the
  graph's defaults), then `setze {spur_id, zeile, spalte, wert}`. Use it when a modulation slot is not enough and one source should reach several destinations. A graph without a matrix
  is refused (`kein_steckfeld`). The two sets A and B morph.

## Foreign plugins: plugins

A VST3 or LV2 plugin enters in two ways, and they use different places. A plugin **instrument** is the device of a track (`spur_neu` with `geraet {art: "wirt", name: "plugin", plugin_id}`) and
takes one of the two Surge host places: a third host track is `slot_belegt`, and a project with Surge on both slots has no place for it. A plugin **effect** is a `host` stage in a chain
(`insert_setzen` with `art: "host"` and `plugin_id`); the number of such stages in a project is `max_stufen` of `insert_info {art: "host"}`, and one over it is `host_grenze`.

1. `plugins {aktion: "liste", art: "effekt" | "instrument", text}` reads the index. An empty list means no scan has run yet; that is the human's to start. Only `status: ok` plugins load
   (`blockiert` carries a `grund`).
2. `plugins {aktion: "parameter", insert_id | spur_id}` lists the knobs with their index; `param {werte: {<index>: 0..1}}` sets them directly in the host (no undo step); a project lane on
   `plugin.<stage id>.<index>` automates one.
3. A plugin stage is captured in real time. `proj_export` and `proj_resample` take it; offline renders that check for it (`proj_bounce`, `proj_export_spuren`, `proj_lautheit`, `proj_analyse`) refuse it with
   `host_insert_echtzeit`. `proj_zusammenfuehren` refuses any track with an insert chain (`merge_inserts`).

## Where a graph sits: graph_plaetze, graph_studio

- `graph_plaetze` lists every place a Baukasten graph can sit (console strips, streams, project inserts `ins/bk/<slot>`, instrument tracks
  `spur/<nr>/bk`), which kinds fit, the loaded graph and the knobs it names. Use it before you load or clear a graph, or to find the id of a place.
- `graph_studio` shows the studio as nodes and edges at three zoom levels: `pult` (the console), `modul` (one module: tracks, groups, returns, sends in
  dB) and `block` (the graph in one place, with the current knob values). It is read only. Use it when a signal does not arrive, to see what feeds what.

## Groove machines: maschine

A machine is a drum or bass box: an RB-338 (two units), a TAKT-16 (sixteen tracks) or a free box of up to sixteen tracks. It sits on a DJ place, or as
the one machine of a workbench module (place 1; a second one is `platz_belegt`). Each track holds sixteen pattern slots; a launch starts one row.

- Write patterns as text (`maschine {aktion: "text"}`, one undo step, all or nothing; the notation is in the tool description) or edit one slot's notes
  with a diff (`noten`), which never overwrites what another writer put there.
- To use a machine in a production project, open that project and call `maschine {aktion: "arrangement", quelle: {art: "modul", slug}}` (or `art: "live"` with
  a `platz`) with a `kette` of pattern numbers, or a `lauf` from `verlauf` for a live source. It makes one instrument track per sounding machine track in
  one undo step; chance, conditions, swing and retrigs are already rendered into notes; silent tracks are listed in the report and not created. It refuses
  the live project (`kein_produktionsprojekt`) and an empty history (`verlauf_leer`).
- Each track of a machine has `rev` (into the hall of the machine) and `duck` (pumped by the kick or the chosen key track), set with
  `maschine {aktion: "kanal"}`. The arrangement gets them as a hall return `REV <group>`, the sends and a keyed compressor per ducked
  track; its release is fixed at the tempo of the song, so set it again after a tempo change. Fader, pan, mute and DELAY of the machine
  strips are not carried over: mix them in the song. A key track that is muted in the machine therefore arrives audible, and the report
  says so. To hide a key in the song, pull its fader down (one value for the whole song), never use mute: a muted instrument track plays no
  notes there and keys nothing, live and in the export. A track that already has a keyed compressor keeps it; if no stage is free the
  report says which one is missing.
- A TAKT-16 starts with a factory drum kit (track 1 kick, 3 snare, 5 and 6 hats, 7 ride; trigger notes on 60). `maschine {aktion: "kit", platz, kit}`
  or `folder` changes all sixteen sounds, `klang {platz, spur, path | cut | step | start/end ...}` one of them, one undo step each; notes, knobs and
  strip stay. The sounds have not been judged by ear.
- `boxen` lists the saved boxes (every module that holds a machine); `ins_studio` saves the machine of a place as a new module. `werkboxen` without
  `typ` lists the factory boxes by genre, `modul {platz, werk}` loads one.
- A free box starts empty (`neu {typ: "frei"}`): `satz` fills it with a starting set, `spur {was: "neu" | "tauschen" | "weg"}` adds, swaps (notes
  stay) and removes tracks; `klang {slices: 16 | 32 | 0}` makes the sample of a track a break track or one hit again.
- A TAKT-16 and any free box with Baukasten tracks count against the limit of 32 Baukasten tracks (`zu_viele_bk`).

## Sound snapshot of the project: proj_bk

`proj_bk {aktion: "lage" | "merken" | "laden"}` handles the sound snapshot of the open project, the Baukasten graph on `erz/2`, `erz/3`, `deck/1|2` and `pad/1|2` (`fx/3`, `fx/4` on request) with the knob values: `lage` compares the saved with the live state, `merken` saves what is loaded now (one undo step), `laden` applies the saved sound. Refused: `ki_gestoppt`, `bk_nicht_geladen`, `bk_nichts_geladen`, `kein_projekt`; a channel whose stream has AUTO off is skipped (`auto_aus`).

