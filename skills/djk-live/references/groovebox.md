# Groove machines in the live room

Read this before the first `maschine` call. A groove machine is a pattern box that sits on a DJ place and plays by itself
from a row of stored patterns. It is not a Strudel stream (`strudel` does not reach it) and not a loop deck. The tool `box`
is the loop loader (`box laden` puts a library loop into a loop deck cell) and has nothing to do with the machines; the
saved boxes of the machines are listed by `maschine boxen`.

## What there is

- **RB-338** (`typ: "rb338"`): two units (tracks 1 and 2), each a bass synth. Knobs: `lautstaerke`, `wellenform`, `cutoff`,
  `resonanz`, `env_mod`, `decay`, `accent` (0..1).
- **TAKT-16** (`typ: "takt16"`): 16 tracks, knobs `k1..k64`. Its 16 tracks count against the 32 Cypher Modular tracks a
  live project takes: when others already use them, `neu` answers `zu_viele_bk` and its text names what occupies the pool,
  per machine or track.
- **LOWLINE** (`typ: "lowline"`): one bass track `M<platz>.1` with knobs `k1..k31`. Besides `!` and `^` a note carries six step
  lanes written as `werte acc|slide|penv|penvd|mod|tune`, for example `werte penv 1/16 0 . 5 . 0 . . 9` (`.` = neutral); the slide
  time `k31` is derived by the machine and refused in text.
- **Free box** (`typ: "frei"`): 1 to 16 tracks, each an RB-338 voice or a Cypher Modular graph, named in order:
  `maschine {aktion: "neu", platz: 2, typ: "frei", spuren: ["rb338", "bk:takt-stimme"]}`. There is no box editor; a free
  box is made from the hand or from text.
- Each track holds 16 cells (patterns 1..16). Launching pattern r starts row r on every track at one grid point; a track
  whose slot r is empty stops. The grid is the machine's `raster` (`1/4`, `1/2`, `1`, `takt`, `4takte`, `ende`); a launch
  or stop takes `raster` for itself too.
- A machine sounds through the strip of its place (place 1..4 = A..D = `deck/1`, `deck/2`, `pad/1`, `pad/2`).

## Start one

1. `maschine stand` shows the four places: tracks (each with its sound `klang`, the Cypher Modular graph of a TAKT-16 track,
   `null` on an RB-338 track), cells, run state. Read it first.
2. `neu {platz, typ}` creates the machine. The place must be empty or hold a track, its strip must be closed and its
   deck must not play (`platz_belegt`, `kanal_offen`, `deck_laeuft`). Without an open live project: `kein_liveprojekt`. The answer
   is a short receipt (place, kind, `spuren` with their position `nr` for the later calls, `gruppe_id`), not the project.
3. Write patterns as text, all or nothing: `text {platz, text}`, for example `muster 1 1bar`, then per track
   `spur 1 1bar`, then `noten bass 1/16 c1! ~ . c1^ d#1 . . c2` (`!` accent, `^` slide, `~` tie, `.` rest) or a trigger lane
   `noten kick 36 1/16 x...x...x.o.x...`. `text {platz, muster: n}` reads pattern n back. A single cell goes in with
   `zelle {platz, spur, slot, zelle}`; `zelle: null` empties the slot.
4. `start {platz, muster: 1}` launches at the next grid point and answers `ab_beat`, `gestartet`, `gestoppt`.
5. A strip of a place that holds a machine needs a hearing check (`containerFrei`,
   `djk/ui/hand_operation.ts` gives only a SEQ deck without a track, a Strudel module, an empty container, loops and stems the free pass), so opening its fader may be refused with `kein_hoerschein`; ask the human to open it.
   This is read from the code. One test instance with no human at the fader agrees: a machine strip the agent had closed and
   emptied answered `kein_hoerschein` on every try to open it again, so do not close a machine's strip unless the human is
   there to open it. The refusal text now says the same: a machine place plays no track to check, only the human's hand opens
   its strip, so keep the strip open while you work and change its level instead of closing it. After it is open: `pegel`, as for every new layer.

## Change a pattern while it plays

- A write onto a machine that plays takes effect at the next pass of that track, never in the middle of one; the answer
  says `aendert: true` until then. Edit notes as a diff: `noten {platz, spur, slot, weg: [ids], dazu: [{beat, laenge, ton, vel}]}`
  never overwrites what another writer put there.
- To move on, launch the next pattern (`start {platz, muster: 2}`) instead of rewriting the running one. A chain plays
  patterns in order: `start {platz, kette: [1, 1, 2, 3]}` (until the next `start` or `stopp`).
- `muster {platz, was: "kopieren", muster: 1, nach: 2}` copies a pattern to make a variant; `was: "leeren"` keeps the cell
  and its length, so a playing pattern goes on silently.
- A knob turned at once or as a ramp over bars: `live {platz, spur, param, wert, takte?}` (no project write, no undo step).
  `fill {platz, an: 1}` plays the fill variant until `an: 0`.

## Mute a track, stop without touching the rest

- Mute one unit: `kanal {platz, ziel: <unit 1..16>, mute: true}`; `mute: false` brings it back. `ziel: "master"` is the master
  column of that machine. The same call carries `fader_db`, `pan`, `dist`, `pcf`, `komp`, `delay`. On a TAKT-16 or an old
  project the first write that needs a missing stage is a playback load: do that between phrases.
- Stop one unit: `stopp {platz, spur}` (the other unit of an RB-338 keeps playing). Stop the machine: `stopp {platz}`. Both
  stop on the grid and touch nothing else in the room: the Strudel streams, the decks and the other machines play on.
  `stille` alone silences Strudel streams only, it does not stop a machine; `stille {alles: true}` also stops running machines
  (and decks, loop decks, the transport) and lists them under `gestoppt`.
- Stop Cypher blocks every write (`ki_gestoppt`).

## Afterwards

`maschine verlauf {platz}` reads the launch history of a place. `ins_studio {platz}` saves a copy of the machine as a
workbench module and the place keeps playing. `arrangement` writes a machine into an open production project, never into
the live one (`kein_produktionsprojekt`); that belongs to the production skill. Tool details: `djk/hand/AUFRUF.md`,
section "Maschinen".
