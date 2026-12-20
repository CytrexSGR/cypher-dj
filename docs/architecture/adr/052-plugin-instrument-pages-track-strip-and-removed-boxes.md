# ADR 052: Plugin instrument pages for a track, the track channel rows as strip elements, and the boxes of removed machines

Status: accepted; implemented in the page server and the core table. The plugin instrument pages are tested against fake hosts only, not against a real Carla host or a real plugin (see "Not verified").
Decided: the design by Cypher, on the task "controller pages for plugin instruments like ADR 049 for stages, channel rows of a track as strip elements, unique names and a cap for parked machines".
Supersedes: nothing. It extends ADR 049 (plugin pages for a stage) to the plugin instrument of a track, and ADR 050 (strip box schemas) to the channel rows of a track.

## Context

1. ADR 049 gave a plugin stage (`ins:<stage id>`) controller pages: the server builds a program list from the plugin parameters and the controller follows them. A plugin used as an instrument has no stage. It is a track with
   `geraet = {art: 'wirt', name: 'plugin', slot, plugin}` that runs in the production host `arr<slot>` (`WIRT_SLOTS = 2`). Selecting such a track left the controller on the mixer strip.
2. ADR 050 stopped at the tracks: the rows `spur/<n>/filter|trim|eq|kill` had no strip element, so the Launch Control 3 showed them in rank colours.
3. Every swap that removes a machine with patterns leaves a workbench box named `<machine> <type> (removed)`. Two removals of machines with the same name left two boxes with the same name, and the number of such boxes had no limit.

## Decision

### Plugin instrument pages

1. **32 new rows `plugi/<s>/k<m>`** (s = 1 to 2, m = 1 to 16; `REGLER_PLUGI_HOSTS`, `REGLER_PLUG_KNOEPFE`) at the very end of the control table, behind `spur/128/color/art`, s outer and m inner. Role `plug_regler`, linear 0 to 1,
   default 0, no ramp, everybody may write. The table has room below the ceiling, so `MAX_REGLER`, `CDJ_Z_REGLER` (both 26624) and the state file version (7) stay; no existing index moves.
2. **Why not `plug/9` and `plug/10`.** The `strom/komp` rows follow `plug/8`; extending that block would move every row behind it. **Why not reuse `plug/1..8`.** Those rows belong to the stage hosts; a track and a stage would
   fight for the same encoders, and the page server could not tell from the row which of the two is meant.
3. **The page server forwards a write** on `plugi/<s>/k<m>` to `instrumente.param(spurId, {index: v}, abbildung 1)`: the track is the one that holds the plugin in slot `s`. `ReglerWeiterleitung` keeps a volatile page
   assignment per slot (`setzeSeitenbelegungSpur`) and validates, before every forward, that the track still has this plugin in this slot. The pickup uses `position ?? wert`, as for stages.
4. **The controller follows the track.** `POST /controller/fokus {spur_id}` on a plugin instrument track yields the rows `plugi/<slot>/k1..8`, the base `plugi/<slot>/k` and the graph `plugin:<format>:<uid>`. The focus stays a
   track id. Where the pages of the host do not exist yet (host not ready, plugin not scanned), the track keeps the mixer strip and the server retries every 2 s, at most 15 times.
5. **No hand assignment** of parameters to knobs for a track in this ADR: the pages are the plugin's own program list, as in ADR 049.
6. **A lane of an instrument track is not looked at.** The routing `plugi` follows the track, whichever lane or pattern is shown.

### Track channel rows as strip elements

7. `strip.level` gets `trim`. Two new schemas: `strip.filter` (extends `filter`, hides cutoff, resonance and type, adds one element `filter`) and `strip.eq` (extends `eq`, hides all its elements, adds `tief`, `mitte`, `hoch`
   with the knobs `eq/<band>` and the switches `kill_tief`, `kill_mitte`, `kill_hoch` with the knobs `kill/<band>`). Two new boxes of the machine `strip`: **Filter** (box 3) and **EQ** (box 4), behind Sends (0), Hall (1),
   Level (2). The indices of the existing boxes are kept.
8. **Colours.** Filter derives from `filter`; EQ from `eq`, which is white (`[127,127,127]`), the same as the EQ box of the Baukasten. It is documented, not avoided: the EQ of a track and the EQ of a Baukasten stage are the
   same thing to the ear. The family colour `[127,51,127]` is not used (reserved for another branch).

### Boxes of removed machines

9. **Unique names.** The first box of a machine is `<machine> <type> (removed)`; if that name is taken among the workbench modules, the next is `... (removed 2)`, then `(removed 3)`. The base is cut so that the suffix
   always fits into the 64 characters of the name. (The folder slugs were always unique; only the shown names were not.)
10. **A cap of 32.** `MAX_ENTFERNT_BOXEN` counts the workbench modules whose name ends in `(removed)` or `(removed <n>)`. At the cap no box is made and **nothing is deleted** (a box is the user's data, however old). The
    change goes on with the hint `maschine_nicht_gesichert` and `grund: 'box_grenze'`; undo brings the machine back, as for every other failed backup. Boxes made by TO STUDIO or by hand under another name do not count.
    The option `boxGrenze` of `maschinenBereich` lets a test use a smaller cap.
11. **Interpretation.** "Parked machines" is read as the machines that the server parks as boxes (`sichereEntfernte`), not as the leftover groups of old projects (`verwaist_raeumen` makes boxes of those through the same path
    and is covered by the same rules).

## What does not change

- The accepted controller presets stay byte-identical (LC3 and Launchkey): the bridge colours by `farbe` and `box`, and the new rows are new targets, not new preset content.
- The mixer strip of a track that has no plugin instrument, and the stage pages of ADR 049.
- No existing row index, no state file version.

## Consequences

- With a plugin instrument track selected, the eight encoders of the LC3 and the Launchkey drive the parameters of the plugin pages (eight rows per page, 16 rows per host).
- With a track strip in front, the filter and EQ rows have a box colour like the sends and the level.
- The box list can no longer hold two boxes with the same name, and cannot grow without limit through swaps. A user who reaches 32 gets the hint once per removal and tidies up by hand.

## Not verified

- The plugin pages were never run against a real Carla host or a real plugin (for example Vital): the tests use fake hosts. The full core build (`test_mixer`, `test_arr_auto_alloc`, `test_arr_bk_regler`,
  `test_zustand`) was not run; only `stellwerk_test_regler`, the contract check `controls_against_contract.py` and the page-server tests were.
- The LED colours on the LC3 and the Launchkey were not seen on the unit.

## Not decided here

- A hand assignment of parameters for an instrument track (a parameter picker per knob).
- A third host slot for plugin instruments (`WIRT_SLOTS` stays 2).
- A schema for the built-in insert kinds (`ins/komp|eq|...`), still ADR 046.
