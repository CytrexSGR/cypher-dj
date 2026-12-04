# Sound rounds, modulation, graph places and groove machines

Read this when a Baukasten track needs a different sound and you do not know which knob does it (`klang_runde`), when a graph itself should move
(`modulation`), when you need to know where a graph runs or why a signal does not arrive (`graph_plaetze`, `graph_studio`), or when a drum or bass
box (`maschine`) should become part of an arrangement. The tool descriptions hold the arguments; this card holds the order of work and the
mistakes.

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

Every call after `start` takes the `runde` of the state you read; a round the human started meanwhile answers `runde_veraltet` instead of being touched.
A round also refuses `spur_still` (a silent track), `geraet_falsch` (not a Baukasten track) and, in a module that holds a machine place,
`maschine_nicht_offline` (the round renders offline and cannot play a machine).

**Structure instead of one knob.** `start` with a `station` offers up to three structural changes you wrote yourself (graph operations, knob values or
project commands). With `bauweg: "dub-akkord"` it runs the next station of that build path on the track; `station` names one by id, and `kick_id`
names the kick track for stations that duck by it. `state.station {bauweg, nr, anzahl}` says where you are. A station whose alternatives were all
refused is skipped (`station_leer`) and the next `start` goes on; the skipped mark survives a restart of the studio, except when one of the refusals was a failed analysis (then the next `start` offers the station again). `bauweg_fertig` means every station is picked or skipped, `bauweg_passt_nicht`
that the graph of the track cannot take the path (the detail says why), `station_braucht` that the track lacks something the station needs, for
example the kick track. No tool lists build paths; `dub-akkord` is the one that ships.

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
- `boxen` lists the saved boxes (every module that holds a machine); `ins_studio` saves the machine of a place as a new module.
- A TAKT-16 and any free box with Baukasten tracks count against the limit of 32 Baukasten tracks (`zu_viele_bk`).
