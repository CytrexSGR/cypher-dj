# Studio tool behaviour that does not do what it looks like

Each entry: what was tried, what came back, what to do instead. Most entries were found by an agent playing a live set
in the studio. When a call surprises you, write it into `own-notes.md` (an update keeps that file and replaces this one).

## Effects

- **A beat FX on one Strudel stream goes on the stream, not on its container.** `fx_zuweisung {einheit: 1, kanal: "erz/3", an: true}`
  switches the beat FX of that stream's own track (units 1, 2 and 3); then `fx` sets unit 1 or 2 (unit 3 needs a graph on
  `fx/3`). A stream assignment is a control row (`erz/<n>/fx/<einheit>`) and is not listed in `lage.fx_zuweisung`, which
  holds the channels of the core only. `fx` answers `ok` also for a unit nothing is routed to, so check the answer of the
  assignment for a refusal. For reverb texture on ONE stream the hall send stays an option, `regler erz/<n>/send/1` (audible on the
  return once `strom_send` created the module returns; `send/2` is the delay).
- **Beat FX unit 3 is not a beat FX.** `fx_zuweisung {einheit: 3, kanal, an: true}` sends a source channel (`deck/1|2`, `pad/1|2`,
  `place/5..8`, `loops/1`, `erz/1..3`, `erz/5..7`, never `master`) into the insert on `fx/3`; what it does is decided by the graph on `fx/3`
  (for example `graph {kanal: "fx/3", name: "fx-remix"}`), steered with `regler fx/3/bk/1..64`. `fx` takes the units 1 and 2 only, so
  no `fx` call exists for unit 3. What unit 3 does while `fx/3` holds no graph was not checked.
- Switch a dead FX unit off again (`fx {..., an: false, wet: 0}`) so it surprises nobody later.
- **Build Up (`fx-build-up`) for a build and drop in one press.** `bk/1` Fire is a switch that must be let go to fire again:
  send it as a tap (`nach: 1, hold_beats: 0.5`). Held until a beat or more into the build, letting go drops on the next
  beat, so a long `hold_beats` cuts the build short, it never lengthens it: the length is `bk/2`. Set `bk/2` to `bk/10`
  before the tap. The drop is the start bar line plus the length: fire in the bar before the phrase you want to start. A tap
  in the last beat of a build arms the next one.
  A slot that is switched off (`on: false`) does not hear Fire: switch it on first. Switching it off ends a running build.
- **Exit (`fx-exit`) to leave a track.** Put it on the strip that is leaving, never on `master`. `bk/1` Go must stay down:
  `regler {pfad: "<strip>/bk/1", nach: 1, hold_beats: <beats>}` in the bar before the line, with more beats than the run
  (bars x 4, plus the beats to the line, plus room to close the fader), because letting go brings the dry sound back on the
  next beat. Set `bk/2` (0, 0.333, 0.667, 1 = 1, 2, 4, 8 bars) and `bk/3` (0, 0.333, 0.667, 1 = Echo, Wash, Sink, Radio)
  before the press. A human needs Go under a finger: tell them to learn it to a pad for that channel (held: on while the
  pad is down).
- **The Mangler (`fx-mangler`) for half time, stutter, reverse and tape stop.** Put it on a deck or pad strip with `graph`. A
  momentary trick is `regler {pfad: "<strip>/bk/<n>", nach: 1, hold_beats: <beats>}` with n 11 half, 12 repeat, 13 reverse,
  14 stop, 15 start, 16 gate; it starts on the next beat (the device lands it on the sixteenth) and is dry again after the beats,
  also when Stop Cypher falls in between. A second hold on a `bk` that is still held is refused (`hold_beats`, `frei_ab` = the
  beat it is free). `bk/1` is the latched Action (thru 0, then 1/6 steps) and stays until you set it
  back to 0. All other knobs are 0..1: `bk/2` Size, `bk/3` Pitch (0.5 none), `bk/5` Chance, `bk/6` Filter (0.5 off), `bk/8`
  Pattern. `hold_beats` needs a strip or return graph: on a stream insert (`erz/<n>/bk`) it is refused.
- **A master Beat FX throw adds level, not just space.** An echo assigned to `master` at `wet 0.55` pushed the master peak
  from -6.5 to -4.9 dBFS with the drums muted. Keep a master throw at or below `wet 0.35`, or pull `master/pegel` down for
  its length; step the wet up and down, then unassign the unit (`fx_zuweisung {einheit, kanal, an: false}`).

## Chord patches (Surge)

- A patch under `Chords/` (`klang liste`, e.g. `Chords/Minor 7`) plays a WHOLE CHORD per key. Write only roots whose
  chord fits the key: in A minor that is A (Am7), D (Dm7), E (Em7); C, F and G bring Eb, Ab or Bb and clash with the bass.
- Such a patch can be about 20 dB quieter than a bass patch (`volume` -14 dB and `a_vca_level` 0 dB against -6 dB and
  +8.2 dB). Read both with `klang zeige` before balancing, then raise `volume` with `klang fahre` and the channel fader.
- `klang zeige` cuts the parameter list (`abgeschnitten: true`): pass a `filter` regex, at most 200 characters, not
  starting with `-`.
- A Baukasten graph plays ONE note per key. On a bk graph a chord is written out: `note("~ ~ [a2,c3,e3,g3] ~")`.

## Arcs (`bogen`)

- Layers on the SAME stream stack, they do not replace each other. To swap a pattern mid-arc, end the old layer with
  `bis_takt`.
- A `bruch` silences every arc stream that is not in `behalte`, also one you forgot. List every stream that stays.
  `behalte` may only name streams that have a layer in the arc (`bruch.behalte[n]: stream N has no layer in this arc`); a
  stream the arc has no layer on is never touched and keeps playing.
- To make ONE stream drop out at a bar and return later, give it a layer with `muster: "silence"` at that bar and the real
  pattern at the later one; the server folds both into one section per stream.
- `fahrten` inside an arc take mixer paths and refuse `von` (`fahrten[n].von: number, only for wirt targets`): leave it
  off, a mixer ramp starts from the current value. `{ziel: "erz/5/filter", ab_takt: 9, takte: 8, nach: -1}` closes a
  filter over eight bars, also on a stream that plays a Baukasten graph.
- The anchor is computed when the call arrives, so it moves between `probe: true` and the real call (on a busy session the
  anchor of the probe is already past: `anker_vorbei`). Pass `anker_takt` for a fixed bar, taken from `lage.uhr.naechster_takt`.
- **A fader target of an arc is not checked against the other tracks.** One arc rode a conga to -20 dB, about 17 dB under
  a kick at full level, which is close to inaudible, and the next ride of that path lay far away. Judge a target against the
  kick, not against 0 dB. Where the arc answer has `pegelziele` (`pfad`, `von`, `nach` per fader target), read it before the
  arc runs, and a hint appears for a stream whose last target is -18 dB or lower while the arc writes a pattern to it.
- `spur_stopp` on an arc that already ended answers `keine_spur`: nothing to fix.
- **Stop a running arc before you rebuild by hand.** An arc keeps writing its own values to its paths for its whole length,
  so a hand-made change to one of those paths (fader, send, EQ) is overwritten at the arc's next move: the rebuild and the
  arc fight over the same controls and the ear hears neither cleanly. `spur_stopp` first, then read `lage.regler`, then put
  the paths the arc was moving where you want them.

## Automation tracks (`spur`) and ramps

- **Check the anchor in the reply.** `spur` anchors at the next bar by default; `ab: "phrase"` snaps to the 8-bar phrase
  grid, and the grid is absolute while your picture of the clock is not. In one session a `spur` meant to lift a piece the
  human had just called boring came back anchored 25 bars out: over a minute of the state the human was tired of before the
  first move fired. The reply carries `anker_takt`: compare it with `lage.uhr.naechster_takt` and re-anchor (`ab: "takt"`,
  or `anker_takt` for a fixed bar) when the gap is more than a bar or two. Reach for `ab: "phrase"` when you WANT the first
  move on the phrase grid. The answer of a `spur` or `bogen` call also says how many bars away the anchor is
  (`takte_bis_anker`) and carries a hint when it is far.
  A bar number you read a few seconds ago is already stale: two `bogen` calls in one session came back `anker_vorbei`
  (the second time a slow write lay between the read and the call). What works: `probe: true` with an `anker_takt`, then read
  `lage.uhr.naechste_phrase_takt` fresh and pass that value in the real call, or take the phrase after it when time is short.
  The symbolic anchors `ab: "phrase"` and `ab: "phrase+1"` are resolved by the server when the call
  arrives, and the text of an `anker_vorbei` refusal names them.
- **`abbrechen` and `spur_stopp` stop the moves, not the values.** A ride cut halfway leaves its path where it stood: an
  aborted `erz/1/filter` ride kept the drum channel's DJ filter at +0.9 and thinned the drums long after the arc was gone,
  and a break the arc had opened (drums and bass at -60) was never closed, because the moves that would have brought them
  back are dropped with the track. After aborting OR stopping, read `lage.regler` and set every path the arc was moving to
  the value you want. The answer of the stop lists the paths it left behind (`liegen_geblieben`, with their values).
- **A `regler` ramp is a spur entry.** The reply carries `pfad: "spur/<n>/fader"` with `ab_beat` and `dauer_beats`, so a
  ramp of yours shows up in `spuren` like any arc, and `abbrechen` ends it like any arc: the value stays where the abort
  caught it (in one session an 8-bar fade to -60 read -52.9 dB when it was cut).
- **A `spur` ends and does nothing more.** It loops only with `schleife_takte`; after the last move the piece stands still
  again. Chain the next arc before the current one ends: the reply's `ende_beat` (or `anker_takt` plus the last `ab_takt`
  plus `takte`) gives the bar to anchor the next one at.
- **Parallel `regler` calls can come back `ueberlappung`.** In one session four ramps to four different stream faders sent
  in one batch came back three times `ueberlappung`, although `spuren` listed nothing on those paths; sent one by one they
  worked. Send ramps to several channels in sequence, or retry the refused ones. Several moves that belong together go in
  one `regler {griffe}` call.

## Measuring

- **Do not steer a channel fader by the genre curves of `mischung`.** With the target `minimal` it kept saying "bass
  over by 5 dB"; 2 dB less on the bass fader moved that band from 5.6 to 5.4 dB over (the band is driven by the kick
  body, 60 to 250 Hz) and left the bass 7 dB under the kick. Balance by the reference: kick leads, bass just under it.
  The curves are `ziel_grob`. A balance that measured right in one set: kick -9.4, bass -13.7, acid -15.8, chords
  -18.5 dBFS on the tracks, master peak -7.3 dBFS, correlation 0.96.
- **`pegel {nur_hoerbar: true}` with nothing audible says `{"kanaele": {}}`, and that reads like a dead studio.** Where the
  answer has `still: true` and `kanaele_gesamt`, the studio runs and nothing plays. Without them, tell a quiet room from a dead
  one with `lage` (the clock moves, `uhr.takt` advances) before you call anything broken, not with three more calls.
- **A tone setting does not survive a change of layers.** `eq/hoch -4` on the drums cured "luft over by 5.9" in a deep
  house phase and read "präsenz under by 5.4" once 16th hats came in. Check the same value again per phase.
- **`pegel` names one stream three ways, and `erz/<n>` is not one of them:** `strom/<n>` is the stream's own output
  (before the fader, and hot: a Baukasten graph sat at -3.6 dBFS there), `spur/<k>` its track and `grp/<k>` its group,
  both after the fader. A `regler erz/5/fader` shows up on a `spur/<k>`.
- **A silent master with a healthy group is the container strip.** The Strudel place feeds one container strip (`lage.plaetze`
  shows which: `deck/1`, `deck/2`, `pad/1`, `pad/2` are the places A to D, `place/5` to `place/8` the places E to H). With that fader closed the streams measure at
  `spur/<k>` and `grp/<k>` but `pm` and `master` stay at -200, `master/pegel` changes nothing, `mischung` answers
  `nichts_gehoert` ("the engine stands or the master is silent") and `spektrum` reads `{"leer": true}`. All -200 at
  `master` and `pm` while a `grp/<k>` still has level is therefore a closed container strip, not a dead studio. `ueberblick`
  names the closed strip per place with the call that opens it as a ramp (`regler pad/1/fader -8 4`), and the `klingt` of a
  stream write says so too. Raise the container fader as a ramp. Container strip faders end at 0 dB (`ausserhalb_bereich` above).
- **Which strip holds the Strudel module is in `ueberblick`:** `plaetze` gives the type of each place (`strudel`, `track`, `maschine`, ...) and, for a closed strip, the call that opens it as a ramp. Every place type opens, so a refusal tells nothing about the type: read it, do not probe.
- **A container strip can carry a large `trim` of its own, and the master pays for it.** In one session a container sat at
  trim +15.1 dB: with the streams at ordinary faders the strip measured -2.1 dBFS and the master peaked at -1.4, and nothing
  looked wrong on any stream. The tell is `pegel`: the container strip reads far hotter than its own group (`pad/1` -2.1
  against `grp/3` -11.5). Read `pad/<n>/trim` in `lage.regler` before you conclude that the mix is hot, and fix it at the
  container (`regler pad/1/fader` or `trim` down a ramp), not on the streams.
- **The opposite also happens: a patch can be hot, so its stream fader has to sit far down.** A factory sub patch carried
  `volume +12` dB, so `strom/2` measured above 0 dBFS and its fader had to sit 18 dB under the kick to place it. Read
  `volume` with `klang {aktion: "zeige"}` before you blame the fader (on a Surge instance the action is `zeige`;
  `{aktion: "params"}` is refused there as an unknown action, while on a Cypher modular instance `params` and `param` are
  valid actions).
- **`spektrum` can stay `{"leer": true}` although the master sounds.** In one session every `spektrum` call answered
  `leer` for the whole run while `pegel` read the master at -5.7 dBFS. So `leer` alone is no proof of a silent master:
  confirm the level with `pegel` (and `mischung`, which worked once the master sounded). `spektrum` reads the source
  chosen with `regler spektrum/kanal` (0 off, 1..9 the containers, 10..13 the buses, 14 the master sum): check that it is not 0 and that it
  is the strip that carries the sound.
- **A later `bogen` or `spur` ride on the same mixer path silently undoes an earlier channel EQ.** A ride value is an absolute
  dB: in a chained hour, arcs riding `erz/1/eq/hoch` back towards 0 dB removed a -5 dB shelf set by hand, and `mischung`
  read "luft over by 9.5". A tone fix that has to hold over a set belongs in the pattern, or is set again by a `spur`.
- **If the fader no longer lifts a part, the patch is the ceiling.** A Surge bass stayed about 10 dB under the kick with its
  fader at 0 dB: `klang zeige` showed a low cut (`a_lowcut` around -30) and a low `a_filter1_cutoff`. Read the instrument
  before you chase the mix.
- Every measurement costs real time: `mischung {takte: 4}` runs four bars, `pegel {sek: 5}` plus the round trips add up
  to 10 to 30 bars between two decisions. Decide per phrase, not per bar.

## A fourth voice: Baukasten graphs on the streams 5, 6, 7, 9, 10

- `graphen` answers short by default (name, art, kategorie); `graphen {art: "instrument", text: "bass"}` narrows it,
  `graphen {name}` gives one graph with its knobs. A wrong name in `graph` is a refusal, not a sound.
- The streams are 5, 6, 7, 9, 10 (4 and 8 are not used), so there are five free voices, not three. The `graph` tool takes
  `erz/9` and `erz/10` like the others (`graph {kanal: "erz/9", name: "percussion-conga"}` was verified). They need the extra generator (`kein_erzeuger`
  otherwise). Read `studio` for an unused stream before you overwrite one that already carries a voice: moving a new part
  onto a busy stream because it is the one you were last editing reads to the human as "you ran out of channels".
- **A stream carries what was loaded on it, and some channels hold an EFFECT graph.** `graph {kanal: "erz/10", name:
  "bass-rolling"}` answered `belegt`: "erz/10 carries the effect graph fx-federhall: take it off first". A pattern written
  to a channel with an effect graph stays silent too. Read `graphen`: its `geladen` block lists which channel carries which
  graph, and each graph's `art` says `instrument` or `effekt`. Do this before you put an instrument pattern on a channel.
- **Two tools may name different places for one graph, and the refusal tells you which one holds it.** One session got
  `belegt` ("erz/10 carries the effect graph fx-federhall: take it off first") while `graph_plaetze` said `graph: null` for
  that stream and put fx-federhall on `ins/bk/5`, a project return. Before you give a channel a graph, read `graphen` (its
  `geladen` block, with `art` instrument or effekt where the version names effect graphs) and `graph_plaetze` for that channel;
  if they disagree, trust the place the refusal names. If freeing the channel is not a clean move, do not fight for it: put the
  second line on a stream that already plays with `stack`, so the running part keeps its notes and gains a line an octave up.
- **Do not read a Baukasten from the `bk/*` values.** `lage.regler` showed `erz/2/bk/1..56` with no graph on `erz/2` (the Surge
  bass runs there) and `erz/7/bk/5+6` for a graph with four knobs: a value can outlive the graph it was set for. What sits on a
  channel is what `graphen.geladen` and `graph_plaetze` say; a knob that the loaded graph does not have is not a graph.
- **NEVER take a graph off an `erz/*` channel to "free it up": a channel without a graph is SILENT.** `graph {kanal, name:
  ""}` looks like it hands the channel back to the samples, and `strudel` still answers `ok`, but the channel then has no
  instrument at all: its strip vanishes from `pegel` (not quiet, absent) and nothing sounds. Only `erz/2` and `erz/3`
  survive it, because the Surge BASS and MELODY instances are bound to those two streams; no other `erz` channel has a
  fallback. To change a voice, load the new graph over the old one (`graph {kanal, name: "bass-rolling"}`). In one session
  this cost a whole round of promised elements (counter voice, kick, bass run) that were never audible, and the human
  noticed, not the agent. The answer of the removal says so (`ohne_instrument`).
- **A graph channel wants `note()`, not `s()`, and stays silent without complaining.** `s("hh*16")` on `erz/5` to `erz/10`
  triggers nothing: `strudel` answers `ok`, `oszilloskop` reads -200 dB, the strip is missing from `pegel`. `note("...")`
  plays it. Rule of thumb: drum samples go through `s()` on a drum stream, graphs through `note()`. When a freshly written
  channel stays silent, that is the first suspect, before the fader and before the pattern. The write adds a
  hint to `hinweise` in these cases; read the list, and do not take its absence for proof that it sounds.
- **While a graph sits on `erz/2` or `erz/3`, `klang lade` on that instance is inaudible.** The graph owns the channel and
  swallows the note events, while `klang` still answers `ok`, so the swap looks done and sounds unchanged. To put a
  different Surge instrument there, take the graph off first with `graph {kanal: "erz/2", name: ""}` (this one is safe
  on `erz/2` and `erz/3`); the channel then plays the Surge instance and the new patch is heard. **The order is: graph off the
  channel first, then load the sound with `klang lade`.** A `klang lade` sent while the graph still sits there
  changes nothing you can hear, so do not count it as done. Read `graph_plaetze` when
  you cannot tell whether a channel is a graph channel: a patch change that "did nothing" is usually this, not a bad patch.
- `graph {kanal: "erz/5", name}` works while everything else plays: the stream stays silent until its fader opens. The
  graph's own output is hot, so open the channel low and ramp: -16 dB put one 13 dB under the kick, -9 dB about 6 dB
  under.
- A graph on `erz/2` or `erz/3` REPLACES that stream's sound. `erz/1` is a drum stream: no instrument there; an effect
  graph goes on `erz/1..3` as an insert (`belegt` where an instrument plays). A channel holds one graph, an instrument or
  an effect.
- **`klang`'s group `melodie` is the instance on stream 3, not a free voice:** `klang lade` there silently replaces what
  `erz/3` plays, and only `pegel` shows it. For a second voice put a graph on `erz/5`, `erz/6` or `erz/7`. `klang lade`
  needs the full path (`Chords/Minor 7`); `lage` shows the short name and the short name is refused. `klang liste` prints a
  source column in front of the path (`factory<TAB>Plucks/Fantasy Bell`): the source is not part of the name, so copy the
  PATH only. Passing the listed line verbatim was refused with `no sound 'factory\tPlucks/Fantasy Bell'`.
- **Drive has to live inside the instrument graph.** An effect graph behind a stream instrument was refused by an earlier
  session (`fx-crunch` on `fx/3` and `fx/4` answered `pruefung`), and `regler erz/5/send/1` answered `kein_alias_ziel` (the
  Strudel module had no hall return yet; `proj_aendern strom_send` creates it). On a stream alias `send/1` is the hall return and `send/2` the delay return of the module, `send/3|4` are `kein_modul_send`. Look for a drive knob in
  `graphen {name}` before you promise a processed sound.
- **Read a graph's knobs before you steer them.** `graphen {name}` answers `regler_namen` (number to name) and `knoepfe`
  (min, max, log, vorgabe). `regler <kanal>/bk/<nr>` takes 0..1, not the named value. A percussion graph sounds ONE pitch
  until its "Key follow" knob is opened (`percussion-conga`: `vorgabe` 0), so a two-note figure needs `regler
  erz/<n>/bk/<nr> 1` first (`nr` from `regler_namen`); otherwise every hit of the figure is the same tone and the layer
  reads as monotonous.
- **A pad graph can carry its own sub under a written bass.** `graphen {name}` lists such knobs as `tief_regler`
  (`juno-pad-hall`: `Sub`, nr 7, default 0.25). A pad written while another stream holds the bass answers one hint with the
  call that closes the knob (`regler erz/<n>/bk/7 0`); make that call before the pad's channel goes to main, so the kick and
  the bass keep the low end. The tool finds a sub only by a knob whose name holds the word sub: read the knobs of a pad you
  do not know.
- **A drum or percussion graph on a free stream is a drum voice the human's DRUMS stream does not own.** Load it with
  `graph {kanal: "erz/7", name}` (for example `metall-hihat`) and trigger it with `note(...)`: such a graph takes its MIDI
  note, which the project's own clip shows (`proj_lage` listed `ton: 42` for the `metall-hihat` track). When the human
  holds DRUMS (AUTO off) and you still want a hat, rim or shaker, put it on `erz/5..7` instead of touching that channel.
- **Graph outputs differ in level, and a graph that will not come up is a level fact of that graph.** Measured in one
  session over one running mix: `percussion-shaker` -2.9 dBFS and `percussion-conga` -7.6 on `strom/<n>`, while
  `keys-organ` sat at -26 and `lead-mono` at -8, so a pad on `erz/5` had to sit at fader 0 to be heard under parts at -12.
  Read `strom/<n>` before you blame the fader. Check the graph's own knobs first as well: `keys-organ` has an Attack knob
  from 0.15 s to 2.4 s (log, in `graphen {name}`), so a short note barely opens it, and in that session it sounded as clicks
  only (median -92 dB) until `regler erz/5/bk/1` went down to 0.05.
- **A graph can run past 0 dBFS on its own stream while its fader hides it: fix that inside the graph.** In one session a
  metal hi-hat graph (`demos/metall-hihat.json`) read +1.6 dBFS on `strom/7` with its fader at -26 (its track read -33): the
  fader had made an overdriven generator quiet, not clean, and a generator clipping at its own output is distortion no mixer
  move undoes. The graph's own tone knobs are the remedy (there: `Noise` 0.2 to 0.05 and `Color` 0.45 to 0.2 brought
  `strom/7` to -2.2 dBFS with the character kept; these are normalized 0..1 knob positions, not display values, and `Color`'s
  display range starts at 0.5; find the knobs in `graphen {name}`). The `drums-hihat` recipe has no such knobs (Tune, Decay,
  High-pass, Room mix). Treat a `strom/<n>` reading at or above 0 dBFS as a knob problem, never as a reason to pull the
  fader further down.
- **`oszilloskop` on a stream channel reads BEFORE the fader.** The metal-hat graph read `Peak -0.2 dBFS` (and up to
  +1.62) while almost nothing arrived behind a fader at -26 and its track read -36. A high scope reading means a hot
  generator, not a hot mix: cross-check with `pegel`.
- **Do not ride a new voice up over a whole arc just because it starts quiet.** A `fahrten` move on `erz/<n>/fader` keeps
  raising it bar by bar and ends far above what the ear accepted (a pad ridden from -14 to -2 dB: "comes in too hard").
  Give a pad a fixed level and put the long ride on the reverb send or a filter.

## Writing patterns

- **Check a pattern without writing it.** `strudel` with `pruefen: true` evaluates the pattern, answers the errors, the
  warnings and the hints, and shows the 16th-step map of the candidate against what plays; it writes nothing. Use it for a new
  low or dense part. The old trick, a free stream without a graph as a test bench, only checks the syntax: nothing sounds there,
  and a foreign pattern left sitting on the channel (write `silence` back) is the cost.
- **`.clip()` and `.legato()` set the note length on an instrument stream.** A note sounds for `clip` times its step, on a stream
  exactly as on a jam track (neither is listed in `studio.status.taub` any more), so the craft cards play on a stream as they
  are written. Older notes that call `clip` deaf on a stream are out of date. A value above 1 lets the notes overlap. A kit
  stream does read `clip` (it holds the hit and scales its length), but it is heard only on a kit sound that holds (`hat_halten`);
  on a one-shot sound it changes nothing you can hear.
- **One stream holds ONE `stack`.** Writing a stream replaces every layer in it: a change meant as "the beat stays, only the
  kick changes" must repeat the other layers character for character.
- **A new stream sounds at the fader value of the bar it arrives on, so set the fade-in up BEFORE the pattern.** The
  `strudel` write and a `regler` ramp both anchor to the next bar. Send the pattern in the same breath as a ramp that starts
  low (closed at -60, ramped to -14 over 4 bars) and the entrance rises with the ramp. A pattern written while the fader is
  already open appears at full level; a layer cannot be faded in after it has arrived.
- **A long cycle does not start at your write.** A Strudel cycle is one bar (4 beats in 4/4, n beats in a project of n/4), and `<a b c d>`, `cat(...)` and
  `.slow(n)` pick by the ABSOLUTE cycle number, not from the moment you write: cycle c is bar c+1 (read in the code, not
  heard). A four-entry `<a b c d>` that lands on bar 11 (cycle 10) starts on its third entry. The phrase grid is
  bar 1 of every 8 (`lage.uhr.naechste_phrase_takt` names the next one), so a form of 1, 2, 4 or 8 bars that lands there
  starts on its first entry; a 16-bar form only on every second phrase bar.
  To land a write on a chosen bar N (a phrase bar, say), `warte {bis_takt: N-1}` and write at once: the pattern plays from the
  next bar, which is N. A `warte {takte}` count drifts with the time of each call, the absolute bar does not.
- **The anchor of a stream is not the phase of its cycles.** `anker` (the bar a pattern was switched in) is time zero only
  for `.rein(n)` and `.raus(n)`; it does not move `<>` or `cat`. What does shift a cycle is the phase offset `versatz`
  (whole cycles, applied as `.late`): a scene restore sets it so a form resumes where it was (stored offset + the anchor
  bar − the scene's bar), and a plain `strudel` write on a stream sets that stream's offset back to 0. So after
  `szene laden`, rewriting ONE stream of a long cycle leaves it out of step with its siblings. `szene zeige` shows the
  stored `versatz` per stream; in one project's scenes a restored set carried an offset on all eight streams, and later
  scenes kept it only on the streams nobody had rewritten. Repair: write every long-cycle stream again in one go, on a
  phrase bar, without finished `.rein`/`.raus` layers; each plain write puts its offset at 0, so all line up on the absolute count.
- **`<a b c ...>` picks ONE element per BAR, so a whole 16-step line inside `<>` plays one token per bar, mostly a rest.**
  A melody written as `n("<~ ~ ~ 4 ~ ~ ~ ~ ...>").harm(5)` read `noten: 0` on `studio` and stayed silent: its 128 tokens
  became 128 bars with one token each, and the cycles the counter looked at fell on rests. Wrap each bar in its own
  brackets (`<[~ ~ ~ 4 ~ ~ ~ ~ ~ ~ 2 ~ ~ ~ ~ ~] [0 ~ ...] ...>`), the way the drum and bass blocks of the genre cards do. The
  same trap in `note("<~ ~ c4 ~ ~ g4 ...>")`: a conga played one hit every few bars instead of a light figure. A flat string
  with no `<>` is the 8-bar sequence you wrote.
- **AUTO off blocks the channel fader too, not only the pattern.** `regler erz/1/fader` on a stream the human holds came
  back `auto_aus`, so the stream fader of a held channel is not yours either. Build a break or a drop from your own streams
  (the free instrument voices `erz/5..7` and your own patterns), or let the human move the held channel. The AUTO switch is
  human-only: `lage.studio.stroeme[].autonom` shows whose a stream is (`false` with `von: <name>` means held); ask the human
  to flip it on the page, and afterwards the stream reads `autonom: true, von: cypher` and the fader is yours too.
- **An `oben_dicht` hint names the bar that is over the limit.** Every number of a finding is the number the map shows: a
  chord struck once is one hit on one step. On a window of several bars (`schritte {takte: 4}`) the finding names the bar
  over the limit (`takte_ueber`, `dichtester_takt`) and what the other bars carry (`andere_takte`). One bar over is usually
  the fill bar, where the drum fill, the melody figure and a percussion layer land together (one liquid set: 36 hits against
  28, ordinary bars about 24): it may be dense on purpose, leave it. Every bar over: thin. `zuerst_duennen` names the layer
  written last; thin that one (a 16th shaker to one hole per beat, a chord comp from four hits to three) and leave the drums
  that already play and that the human hears as the groove. A one-bar write check cannot tell a fill bar from a dense
  groove, so ask for the window of four bars before you decide. If a finding and the map ever disagree, say so to the human
  and do not rewrite a part they are hearing to chase the number.
- **Prepare one variation and write it once.** Try a change with `pruefen: true` until it is right, then write it. The
  third write to the same stream within eight bars answers a hint ("3 writes in N bars"): stop rewriting that part and let
  it run; the human hears every version.
- **A name is lowercase only** (`^[a-z0-9_-]{1,32}$`) for `szene`, `aufbau`, `spur`, `bogen` and `rec`: `melodie-AB` is refused
  at the argument, use `melodie-ab`.

## Tracks, ids and sends

- **A stream track has three names, and `proj_aendern` wants the one a mixer call never shows.** `regler` writes to
  `spur/20/fader`, `pegel` shows `spur/20`, the `strudel` reply answers `strom_spur: "s65"`, and `proj_aendern` takes that
  `s`-id (`send_setzen`, `strom_send`, `spur_aendern`). The `s`-id is NOT the `nr`. `proj_routing` is the one read that
  shows both (`{art: "spur", id: "s65", nr: 20, name: "STR 1"}`) together with every group, every return and their sends:
  read it once before the first `proj_aendern` command of a session instead of guessing from the mixer path.
- **Per-voice sends are how a dub throw is made; look for them before you reach for the global Colour FX.** `proj_routing`
  lists the returns and which track already sends to one (`sends: [{return_id: "r5", db: -16}]`). `regler
  erz/<n>/send/1|2` then ramps that send like any mixer path, so an echo throw on ONE voice is a single call. A send that is
  missing goes in with `proj_aendern {befehl: "send_setzen", strang_id, return_id, db}`, or with `strom_send {spur_id,
  ziel: hall|delay, db}`, which creates the module's return on first use. Prefer this to `color/art 2` (DUB ECHO), which
  smears every channel at once. Measured in one session: opening the skank's delay send from -16 to -6 dB raised the delay
  return's median from -31.9 to -21.3 dB and moved the master from about -12 to -11.3 in the same bars, so the throw is real
  and visible in `pegel`.

- **`color/art` is global, but a channel can have its own type.** In a live session, setting `color/art 2` (DUB ECHO) turned
  every channel's filter sweep into an echo, because the COLOR knob (`<k>/filter`) of every channel follows the global type.
  To put one echo on one channel, write `regler <channel>/color/art` (`deck/1`, `pad/2`, `bus/1`, `erz/<n>` or `spur/<n>`) with
  `ab: jetzt`, and leave the global type alone. `-1` (the default) follows the global type again, so undo it when the throw is
  over. Changing the global `color/art` while two or more channels have a turned COLOR knob and no own type of their own
  returns a notice that names them; read it before you go on.

## Things that crackle

- **A project change that adds an insert reloads the playback.** `proj_aendern` with `insert_setzen {art: "bk", graph:
  "fx-..."}` answered `kern: {regler: "ok", wiedergabe: {nr, quittung: {status: 3}}}`: the core reloaded the playback, and
  while the piece plays that is one audible crackle (the ear reports it, `pegel` afterwards shows nothing wrong). Make a
  structure change (an insert, a routing change, a new return) at a phrase boundary and say so beforehand, or while nothing
  sounds. It is not a transition tool.
- **`rec` starts a recording inside the core** and writes it to the loop library: `rec {beats: 8, name}` appeared in
  `loops` a few seconds later with `quelle: "mitschnitt"`. It answers at once (`status 1`), so the take is not in the
  library the moment the call returns.

## The bass and its sub

- **Transposing a bass line is a change of the low end.** The bass patch (`Sub 2`) sounds roughly an octave below the
  written note, so a line at `G1:minor` puts its sub near 24 Hz (felt, hardly heard) while the same line at `C2:minor` puts
  it near 32 Hz, where it booms. The ear reported "something booms in the bass" right after such a transposition; writing
  the line back to `G1:minor` dropped the sub band from +11.5 to +2 dB over the dub target (`mischung {ziel: "dub"}`, one
  session). Check `baender.sub` after a transposition, or cut `erz/2/eq/tief`. When the harmony moves under a bass, a
  pedal point avoids the transposition altogether (`djk-craft`, `references/bass.md`).
- **A filter ride on a sub is felt, not heard.** Opening a Surge bass's `a_filter1_cutoff` from -17.4 to 0 over about 40
  bars (60 s) neither lifted nor thinned the sub: its track median moved from -22 to -18.6 dB and the master peak stayed
  at -9.2 dBFS. The ride does set the stream's `gewissen` age back (a sound ride counts for the `bass` role), but it gives
  the ear no change it can name, and the answer of such a ride says so once per stream. When a bass is due, change its
  figure, or put the audible ride (cutoff, tone, resonance) on a part with harmonics (a pad, a chord part) and leave the
  sub's filter where the patch has it. The hint knows a filter by the name of the control only.

## Stopping

- **`stille` saves a scene by itself.** Its answer carries `szene_vorher: {name: "_vor_stille"}`, so the state before the
  stop comes back with `szene laden {name: "_vor_stille"}`; no separate save is needed before a stop. `stille` together with
  `abbrechen` is the whole stop: the first silences the streams (the tails ring for about 10 s), the second ends every
  running ramp and arc of yours. Verify with `pegel` about 12 s later, not with `studio` alone: `studio` already shows
  `silence` while the tails still sound.

## Reading what the studio holds

The studio is bigger than the one stream you are writing to. Before you conclude that a channel, a voice or a place is
missing, read it: `lage` (clock, places, mixer), `studio` (the Strudel streams), `graphen` (its `geladen` block names the
graph on each channel), `graph_plaetze` (every place a graph can sit and the knobs of whatever is loaded there: the pult
places, the stream places, the returns and the project tracks), `bestand_karte`, `seq stand {platz}`, `loopdeck stand` and
`geraete_lage`.

- **Eight streams hold patterns: 1, 2, 3, 5, 6, 7, 9, 10.** All eight can be full at once; there is no ninth. Each place
  (A to D on `deck/1|2` and `pad/1|2`, E to H on `place/5` to `place/8`) has one strip, and everything the Strudel module plays goes
  through the strip of its place.
- **A SEQ deck is a second sequencer with its own instruments.** `seq stand {platz}` shows its patterns (one session had
  11 in place 2, each an instrument track with note lanes, value lanes and knob curves). They sound on the strip of the
  place. A pattern the agent writes into a SEQ deck (`seq folge {platz, text}`) starts muted (`stumm`) and the human brings it in (the tools are in `hand-tools.md`);
  `seq szene_starten` applies a mute picture that was saved with `szene_speichern` on the next bar, and a scene saved while the
  pattern was muted keeps it muted. This holds for the SEQ deck only: a `strudel` stream write sounds from the next bar, and a
  `jam` write plays unless the track rests (`ruht`). Read the mute state in `seq stand` before you count on a deck pattern.
- **The loop player holds loops** (`loopdeck stand`: name, beats and bpm of every cell); it sounds on its own strip
  `loops/1`.
- **"No channel left" almost never means a new stream.** The ways out, in order: (1) merge two things into one stream (a
  `stack`, or the octave doubling written into the pattern itself); (2) use the SEQ deck or the loop player; (3) read
  `graph_plaetze` before you decide anything.
- **The harmony lane is a live modulator, and it checks for free.** `harmonie {folge: "Gm | Cm"}` sets one chord per bar,
  derives the key and answers `jetzt.akkord` and `naechster_wechsel_takt`. A stream written as degrees follows it:
  `n("~ ~ [0,1,2] ~ ~ ~ [0,1,2] ~").akkordton(4)` is the current chord's three tones, `.harm(n)` takes degrees of the lane
  key. With the skank and the organ bubble written that way, changing the lane from `Gm | Cm` to `Gm | Cm | Eb | F` moved
  both parts within a bar. That is the cheapest way to modulate a piece: one call and the whole band follows, and every
  part that must NOT follow (a bass pedal) is written out in notes. `studio.status.harmonie` reports per stream `{noten,
  fremd, fremd_toene}`, how many written notes lie outside the lane, so it is also a harmonic check (a stream that follows
  the lane reads `fremd: 0`). `clip` stays valid in those patterns.
- **A Surge patch's filter is where a dull sound lives, and `fahre` is the lever for slow change.** `klang {gruppe,
  aktion: "zeige", filter: "cutoff"}` on the melody instance read `a_filter1_cutoff = -37.8` (far closed) with `a_ws_drive
  0`, which is why the skank sounded soft and covered. `klang {aktion: "fahre", parameter: "a_filter1_cutoff", ziel,
  sekunden, von}` moves it steplessly over seconds: for an instrument that has played a long time this is a slow morph of the
  running sound, where a `lade` resets the patch volume and clicks. Read the patch before you conclude that a part is weak.

## Drum kits

- `bd`, `cp`, `hh`, `oh`, `rim` exist in the live drum kit and in the production kit `techno`; `s(...)` sounds only on a
  drum stream or a kit track.
- **A drum stream can play a composite kit.** A stream's `ziel` can be `kit:techno+rec`: the base kit and the recordings
  kit. `ueberblick` names its parts in `kit_teile`, and `kits {aktion: "zeige", name: "techno+rec"}` lists the sounds of both
  parts with the part each comes from. The later part wins on a sound name both hold, and the notes of the second part
  count from 128. A part that is missing from the kit folder is named in `kit_unbekannt`; the stream then plays the base
  kit alone, so the standard names (`bd sd hh oh cp cr`) still sound. `kits {aktion: "liste"}` lists only the folders.