# Groove machines in the live room

Read this before the first `maschine` call. A groove machine is a pattern box that sits on a DJ place and plays by itself
from a row of stored patterns. It is not a Strudel stream (`strudel` does not reach it) and not the loop player. The tool `box`
is the loop loader (`box laden` puts a library loop into a loop player cell) and has nothing to do with the machines; the
saved boxes of the machines are listed by `maschine boxen`.

## What there is

- **RB-338** (`typ: "rb338"`): two units (tracks 1 and 2), each a bass synth. Knobs: `lautstaerke`, `wellenform`, `cutoff`,
  `resonanz`, `env_mod`, `decay`, `accent`, `tune` (0..1).
- **TAKT-16** (`typ: "takt16"`): 16 tracks, knobs `k1..k64`. Its 16 tracks count against the 32 Cypher Modular tracks a
  live project takes: when others already use them, `neu` answers `zu_viele_bk` and its text names what occupies the pool,
  per machine or track.
- **LOWLINE** (`typ: "lowline"`): one bass track `<letter>.1` with knobs `k1..k31`. Besides `!` and `^` a note carries six step
  lanes written as `werte acc|slide|penv|penvd|mod|tune`, for example `werte penv 1/16 0 . 5 . 0 . . 9` (`.` = neutral); the slide
  time `k31` is derived by the machine and refused in text.
- **RAWLINE** (`typ: "rawline"`): one bass track `<letter>.1`, the acid voice, knobs `k1..k64` except `k31`. Its step lanes
  are `acc` and `slide` only. A note takes a loop roll after its marks (`L2 L3 L4 L8 L16`), a cell its step rate on a line of
  its own: `muster 1 1bar`, `spur 1`, `schritt 1/16`, `noten bass 1/16 c1!L8 . d1^ . e1 . . .`, `werte acc 1/16 1`.
  `zufall {platz, spur, slot, seed, modus: noten|akzente|alles}` draws a pattern (RAWLINE and LOWLINE; the same seed gives the same cell),
  `mutiere {platz, spur, slot, seed, staerke?}` changes a fifth of it by default,
  `midi_hinaus` and `midi_herein` carry a cell to a `.mid` file and back (`maschine-midi` folder of the open project).
- **Free box** (`typ: "frei"`): up to 16 tracks, each an RB-338 voice or a Cypher Modular graph:
  `maschine {aktion: "neu", platz: 2, typ: "frei", spuren: ["rb338", "bk:synth-poly"]}`, or empty (no `spuren`) and then
  `satz {platz, satz: "drums-bass-chord" | "acid" | "break" | "jungle"}` or `spur {platz, was: "neu", geraet: "bk:drums-909"}`.
  `spur {was: "tauschen", spur, geraet}` swaps an instrument and keeps the notes, `was: "weg"` removes a track.
  While the box plays, a new track joins on the next pass of the playing pattern once it has notes there: no second start.
  `spur {was: "neu", factory, slices: 32}` with a factory break makes a **break track** (see below). On a polyphonic
  instrument a note rings for its own length, so a pad holds under a moving line.
- **Factory boxes:** `werkboxen` (no typ) lists them by genre, `modul {platz, werk: "<id>"}` loads one.
- Each track holds 16 cells (patterns 1..16). Launching pattern r starts row r on every track at one grid point; a track
  whose slot r is empty stops. The grid is the machine's `raster` (`1/4`, `1/2`, `1`, `takt`, `4takte`, `ende`); a launch
  or stop takes `raster` for itself too.
- A machine sounds through the strip of its place (place 1..8 = A..H = `deck/1`, `deck/2`, `pad/1`, `pad/2`, `place/5` to `place/8`).

## Start one

1. `maschine stand` shows the places that can hold a machine: tracks (each with its sound `klang`, the Cypher Modular graph of a TAKT-16 track,
   `null` on an RB-338 track), cells, run state. Read it first.
2. `neu {platz, typ}` creates the machine. The place must be empty or hold a track, its strip must be closed and its
   deck must not play (`platz_belegt`, `kanal_offen`, `deck_laeuft`). Without an open live project: `kein_liveprojekt`. The answer
   is a short receipt (place, kind, `spuren` with their position `nr` for the later calls, `gruppe_id`), not the project.
3. Write patterns as text, all or nothing: `text {platz, text}`, for example `muster 1 1bar`, then per track
   `spur 1 1bar`, then `noten bass 1/16 c1! ~ . c1^ d#1 . . c2` (`!` accent, `^` slide, `~` tie, `.` rest) or a trigger lane
   `noten kick 36 1/16 x...x...x.o.x...`. The write answers in short (`patterns`, `tracks`, `notes`, `warnings`;
   `voll: true` adds the text). `text {platz, muster: n}` reads pattern n back. A single cell goes in with
   `zelle {platz, spur, slot, zelle}`; `zelle: null` empties the slot.
4. `start {platz, muster: 1}` launches at the next grid point and answers `ab_beat`, `gestartet`, `gestoppt`.
5. Open the strip of the machine place yourself, as a ramp
   (`regler deck/1/fader -8 4`; a raise of more than 6 dB without a ramp is refused `nur_rampe`). After it is open: `pegel`, as for every new layer.

## A pattern from a record or a loop

`maschine {aktion: "from_audio", deck: 1}` (or `loop_track` with `cell`, or `live_module: <place>`) hears the drums and answers them as a pattern:
kick, snare, clap, closed and open hat, ride on 16 steps per bar, with velocity and the shift against the grid, `bars` 1, 2 (default) or 4.
It takes some seconds and nothing sounds. `to: "machine"` with `platz` writes it into the first empty slot of a drum box there (a free place or
a track deck gets one; a playing deck or an open strip is refused), then `start` it on the grid; `to: "seq"` writes a muted SEQ pattern; without
`to` take the `strudel` field of the answer for a stream. A drum box is a free box of six `drums-909` tracks; a TAKT-16 takes no pattern. Compare
`counts` with what you expect before you play it over the source: a dense mix can lose quiet hats, and with foreign drum sounds open hats are often
written as closed ones or missed. Where snare and clap hit together only one of them is written. The same as the BEAT key of a deck.

`maschine {aktion: "notes_from_audio", deck: 1, to: "seq", platz: 3}` reads the chords and melody there into a muted SEQ pattern `notes`. About one
note in four is wrong or missing: say so, pass on a `key_warning`, and let the human judge by ear.

`to: "seq"` also writes the bass line of the source, as the muted pattern `bass` on synth-neuro. `notes.bass` says how many notes, `bass_state`
says `ok`, `none` (no bass there) or `unsure` (there is one, but its notes cannot be told apart for certain, so nothing was written; a line
that slides from note to note or changes in every pass ends up there) or `full` (all synth tracks of the studio are in use: the beat was written,
the bass was not). `bass_unclear` counts single notes left out. Say what was left out,
listen before you open the row, and do not fill the gaps with invented notes.

## Sounds of a TAKT-16

A new TAKT-16 plays a drum kit: track 1 kick, 2 second kick, 3 snare, 4 clap, 5 closed hat, 6 open hat, 7 ride, 8 crash,
9 low tom, 10 high tom, 11 and 12 percussion, 13 rim, 14 bass, 15 stab, 16 effect. Write trigger lanes on note 60: a sample
plays at its own pitch there.

- `maschine {aktion: "kit"}` lists the factory kits; `kit {platz, kit: "hard"}` or `kit {platz, folder: "/path/to/drums"}`
  fills the tracks by role (a folder is read by its file names; `missing` in the answer names the roles that kept their sound).
- `klang {platz, spur, step: 1}` (or `-1`) takes the next sound of the same folder, kit role or cut: the way to try sounds
  while the pattern runs. `klang {platz, spur, path | file | sha | loop | cut | pad | factory | from}` puts a given one on the
  track, `klang {platz, spur, start: 0.1, end: 0.6}` trims it, `klang {platz, spur}` reads what is on it.
- Each of these is one undo step, keeps notes, knobs and strip, and is heard from the next hit of that track. Change the
  sound of one track at a time while people are dancing; a whole `kit` changes everything at once.
- You have not heard any of these sounds. Say what you changed and let the person judge it.

## Break tracks (free box)

A break is a drum loop of two bars made from the studio's own sounds. A break track cuts it into slices of a sixteenth:
step n plays slice n, so reordering, repeating and reversing the notes rearranges the break (note n plays slice n, n+64
backwards).

- `maschine {aktion: "kit"}` answers the list as `breaks`: `factory` (what a track takes), `label`, `bpm`, `genre`, `part`,
  `feel`, `slices`. Part A and part B of one name belong together, B is the variation: A then B is a phrase of four bars.
- `spur {platz, was: "neu", factory: "<factory of the entry>", slices: 32}` adds the track with the slices in order;
  `was: "tauschen"` puts a break on a track that is there and keeps its rhythm; it is cut into slices also without
  `slices`. On a track that already plays a break of the same slicing only the sound changes (notes, chop, knobs stay); on any
  other instrument every note takes the slice of its sixteenth step, the break playing again in a longer pattern.
  `klang {platz, spur, step: 1}` (or `-1`)
  walks the list while the pattern plays: the notes stay, only the break changes.
- **Tempo.** Each step starts its own slice, so the break follows the studio tempo by itself. `bpm` is the tempo it was
  made for; there the slices join. A slice is played once, at its own speed:
  - **Slower than `bpm`, for example 128 for a break of 170:** each slice ends after 88 ms while its step lasts 117 ms, so
    there is a hole of about 29 ms after every sixteenth and the break sounds chopped. A longer note does not fill it.
  - **What helps:** knob `k6` (Repitch), the playback speed of the slices. For studio tempo over break tempo set
    `wert = 0.5 + log2(tempo / bpm) / 4`; 128 for 170 is `live {platz, spur, param: "k6", wert: 0.40}`. The slices then
    fill their steps and the break sounds about 5 semitones lower.
  - **Faster than `bpm`:** each step cuts the end of its slice. A few BPM are not heard as a fault.
- To keep the pitch at any tempo, play the break in the loop player instead of cutting it: every break is also a loop
  named `Break <name>` (`loops` lists them, A and B as one loop of four bars). It is stretched, not cut, so it cannot be
  rearranged step by step.

## Change a pattern while it plays

- A write onto a machine that plays takes effect at the next pass of that track, never in the middle of one; the answer
  says `aendert: true` until then. Edit notes as a diff: `noten {platz, spur, slot, weg: [ids], dazu: [{beat, laenge, ton, vel}]}`
  never overwrites what another writer put there.
- To move on, launch the next pattern (`start {platz, muster: 2}`) instead of rewriting the running one. A chain plays
  patterns in order: `start {platz, kette: [1, 1, 2, 3]}` (until the next `start` or `stopp`).
- A plan over all places is the run: `maschine {aktion: "run_do", run: {do: "set", line: "A 2x, break 1x, B 3x"}}`, then `run: {do: "go"}`. A part
  named by a number is that pattern on every machine that has it (`"2x1 1x2"`); other parts are set as `parts: {A: {bars: 8, machines: {"1": 2,
  "3": 0}, streams: {"2": "<pattern>"}, moves: [{ziel, nach, ab: 7, takte: 2}]}}` or taken from what plays with `run: {do: "keep", part: "A"}`.
  While it runs: `do: "next" | "again" | "out" | "jump"` (always on a bar line), `maschine {aktion: "run"}` says the part, bars left and what comes
  next. `end: "hold" | "stop" | "first"`. The human sees it in the head and may have written it himself: read before you set.
  Once you steer his run, its parts have your rights until his next key: streams he holds are left out, Stop Cypher ends it.
- `muster {platz, was: "kopieren", muster: 1, nach: 2}` copies a pattern to make a variant; `was: "leeren"` keeps the cell
  and its length, so a playing pattern goes on silently.
- A knob turned at once or as a ramp over bars: `live {platz, spur, param, wert, takte?}` (no project write, no undo step).
  `fill {platz, an: 1}` plays the fill variant until `an: 0`.

- **LIFE: let the pattern live instead of rewriting it.** `life {platz, amount: 25}` (0..100 %) varies what the machine plays, pass by pass, while the stored patterns stay as written; `every: 1|2|4|8` sets how often a new variation comes, `off: [1]` keeps tracks still, `seed` draws other variations. Drums keep kick, backbeat and the offbeat hat below 60, bass and acid lines keep root and rhythm, sliced breaks swap slices of the same kind, chords only turn their inversion. Start at 15 to 30: there it is mostly accent, slide, ghosts and velocity, rarely another pitch. `life {platz}` alone answers which steps differ per variation. Liked what just played? `keep {platz}` writes it into the pattern (one undo step) and that pattern then plays as written until you set `life` again, for example `life {platz, amount: 25}`; `next: true` keeps it into the next free pattern and lets the playing one live on. Pressed within the first beat of a pass it means the pass before. `again {platz, an: 1}` repeats the present variation until `an: 0`. The variations follow the song position, so chains and restarts do not start over (patterns with `1:2`-style conditions or chance do).
- **GROOVE: the feel of one loop on another.** `befehle {platz, befehle: [{befehl: "maschine_aendern", groove: {name: "shuffle", amount: 60}}]}`: timing
  and accents on hats, snare, percussion and ghost notes of the drum, percussion and sample tracks; kick, bass, 303, synths and written patterns stay, amount 0 is the original. Names: straight, light-swing, shuffle,
  pushed-hats, late-clap, rolling-conga, broken-2step, dub-steppers. `{from: track id}` takes the feel of a written track of the machine, `{hits}` the
  voices that `/pattern/from_audio` answers for a loop. Change the amount, not the pattern, and let the human hear it.
- Whole-machine settings in one undo step: `befehle {platz, befehle: [{befehl: "maschine_aendern", raster, swing 50..80, perform, laenge_steps 2..128 | null}, {befehl: "maschine_zelle_setzen", spur_id, slot, zelle}, {befehl: "maschine_noten_setzen", spur_id, slot, weg, dazu}], label?}`.
- Record a take: `aufnahme {platz, spur, an: 1}` arms a unit, `note {platz, spur, ton, vel}` plays one note through it while it runs (quantised into the playing cell, one undo step per pass), `aufnahme_zurueck` takes the newest pass back.

## On a named bar: launches and knobs in `spur`

A launch by hand takes the next grid point, and `live {takte}` starts turning at once. For anything that has to happen on a
bar, put it in an automation track:

```
spur {name: "drop", anker_takt: 101, fahrten: [
  {ziel: "maschine/4/muster",      ab_takt: 1, nach: 2},                   // place 4 launches pattern 2 on the one of bar 101
  {ziel: "maschine/4/2/cutoff",    ab_takt: 1, takte: 8, von: 0.2, nach: 0.8},
  {ziel: "maschine/4/muster",      ab_takt: 9, nach: 0}                    // 0 = stop
]}
```

- `maschine/<place>/<unit>/<param>`: the unit is the `spur` of the `maschine` actions, the parameter names are those of `live`,
  `nach` and `von` are 0..1. Without `von` the move begins where the knob stands at that bar. A hand on that knob (also your own
  `live`) ends the running move.
- A knob value on the bar of a start (a ramp: the value it starts from) is in the first note of that start, over the knobs the
  pattern carries; nothing is heard before the bar. A stopped unit has it fully. A unit that already plays glides to it inside
  that first note (the smoothing of the instrument): if the first note has to be exact there, set the knob a bar before.
- A launch leaves for the core 2 beats before its bar (later only while a launch of that machine still waits for an earlier
  beat, which then runs first). `spur_stopp`, `abbrechen` and Stop Cypher take a launch that still waits back (`taken_back` names
  what keeps running): the pattern plays on without a restart, its knobs and its chain as before. A launch that was waiting and
  that the track's launch had replaced does not come back.
- `probe: true` lists the launches with their bars (`machine_starts`). A pattern without notes is launched with a hint.
- **Prepare templates before the set:** the same call with `prepare: true` and no anchor checks and stores it (the machine
  and its patterns have to be there). Later `spur {name: "drop"}` plays it on the next phrase, `anker_takt` names a bar.
  `spuren {prepared: true}` lists them, `spur {name, discard: true}` removes one.
- **`replaced` in an answer** (`start`, `stopp`, `spur`): one launch waits per machine track, there is no queue. The entry
  says which waiting launch (place, pattern, bar, units; `muster: null` was a stop) will not happen. A launch by hand also
  takes what a running track still holds for bars up to its own; later bars of that track stay. If it was wanted, launch it
  again at a later bar.

## Undo and the length of a pattern

Every write of the hand to a pattern is an undo step with a name (`label` where the call takes one). The human has UNDO, REDO and Ctrl+Z on the machine's page, 50 steps per cell (key: place, track, slot); knobs stay where they are, a refused write leaves no step. So a pattern you write can be taken back by them, and a bad write of yours is not a disaster, but say what you wrote.

The page offers the pattern length as a choice of 4, 8, 16 or 32 steps (RAWLINE at 1/16T: 6, 12, 24, 48). You may write any `laenge_steps`, the human then sees that length as a locked option. Stay with the offered lengths unless the odd length is the idea.

The MK2 controller pads play the focused groovebox (RAWLINE too): the focus is the human's, no tool sets it, and `geraete_lage` only reads the inputs. Before you say "play the pads", ask which machine has the focus.

## Room and pumping: rev and duck

- `kanal {platz, ziel: n, duck: 0.6}` pumps track n with the kick of the same machine (0.3 is a breath, 0.6 the usual techno swell,
  1 nearly closes it on the hit). The key is read before its fader: muting the kick keeps the pumping, so take `duck` down too for a
  break that should open up. A muted track with its own steps is a ghost kick: give it the key with `kanal {platz, ziel: "master",
  duck_from: n}`. `duck_release` stays 0 (the tempo) unless the tail must be tighter or longer. A LOWLINE or RAWLINE has one track
  and no duck. All of this holds in the machine. + MACHINE writes a muted key as an audible track, and a key muted in the song keys
  nothing: hide it there with its fader.
- `kanal {platz, ziel: n, rev: -18}` sends track n into the hall of the machine; `ziel: "master"` with `rev` (level), `rev_decay`,
  `rev_lowcut`, `rev_highcut` shapes it. Keep kick and bass dry; clap, ride and percussion take room. The first send of a machine
  costs one of the eight returns and is a playback load (between phrases); a send ride afterwards is not.
- What was not written is in `abgelehnt` and `text`, at the front of the receipt every write answers; say that sentence to the human.

## Mute a track, stop without touching the rest

- Mute one unit: `kanal {platz, ziel: <unit 1..16>, mute: true}`; `mute: false` brings it back. `ziel: "master"` is the master
  column of that machine. The same call carries `fader_db`, `pan`, `dist`, `pcf`, `komp`, `delay`. On a TAKT-16 or an old
  project the first write that needs a missing stage is a playback load: do that between phrases.
- Stop one unit: `stopp {platz, spur}` (the other unit of an RB-338 keeps playing). Stop the machine: `stopp {platz}`. Both
  stop on the grid and touch nothing else in the room: the Strudel streams, the decks and the other machines play on.
  `stille` alone silences Strudel streams only, it does not stop a machine; `stille {alles: true}` also ends your automation
  tracks (and ramps), stops running machines (and decks, the loop player, the transport) and lists them under `gestoppt`.
- The page's STOP key in a workbench module ends the transport and the machine of the module (place 1) together; the transport
  stop alone (`proj_transport`) does not end a machine run, it is a launcher cell.
- Stop Cypher blocks every write (`ki_gestoppt`).

## The player's hands on the Maschine MK2

The player can play the machine from the MK2 while you write patterns: drums, a keyboard in the studio key, slices, note repeat.
He also mutes and solos tracks from it (the same strip mute as `kanal`), so read the machine before you assume a track sounds, and do
not undo a mute he set. What he records with REC lands in the pattern that plays; ERASE takes hits out of it.

## Scenes hold the machines

`szene sichern` and `aufbau sichern` store every machine of the places with its patterns, running pattern, knobs and strips;
`laden` brings them back on the next downbeat and never swaps a sounding place (rules in `references/takes-and-scenes.md`).
A scene is therefore the way to return to a groove with its box; `ins_studio` is for keeping a box in the library.

## Afterwards

`maschine verlauf {platz}` reads the launch history of a place. `ins_studio {platz}` saves a copy of the machine as a
workbench module and the place keeps playing; `boxen` lists the saved boxes, `modul {slug, platz}` loads one onto an empty or track place, `werkboxen {typ: rawline}` creates the factory boxes (idempotent). `arrangement` writes a machine into an open production project, never into
the live one (`kein_produktionsprojekt`); that belongs to the production skill. Tool details: `djk/hand/AUFRUF.md`,
section "Maschinen".
