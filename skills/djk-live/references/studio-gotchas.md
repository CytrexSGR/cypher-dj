# Studio tool behaviour that does not do what it looks like

Each entry: what was tried, what came back, what to do instead. Most entries were found by an agent playing a live set
in the studio; add a line whenever a call surprises you.

## Effects

- **Beat FX 1 and 2 cannot be put on one Strudel stream of a container.** `fx_zuweisung {einheit: 1, kanal: "erz/3"}`
  came back with status 6, `ausserhalb_bereich`; `kanal: "strom/3"` with `fehler: kanal`. The pattern streams of one
  container share its strip. `fx` still answers `ok` for the unrouted unit, so an `ok` from `fx` is no proof that
  anything is audible: check `lage.quittungen` for the refused assignment. For texture on ONE stream use its hall
  send, `regler erz/<n>/send/1` (audible on the return once `strom_send` created the module returns; `send/2` is the delay).
- **Beat FX unit 3 is not a beat FX.** `fx_zuweisung {einheit: 3, kanal, an: true}` sends a source channel (`deck/1|2`, `pad/1|2`,
  `erz/1..3`, `erz/5..7`, never `master`) into the insert on `fx/3`; what it does is decided by the graph on `fx/3`
  (for example `graph {kanal: "fx/3", name: "fx-remix"}`), steered with `regler fx/3/bk/1..64`. `fx` takes the units 1 and 2 only, so
  no `fx` call exists for unit 3. What unit 3 does while `fx/3` holds no graph was not checked.
- Switch a dead FX unit off again (`fx {..., an: false, wet: 0}`) so it surprises nobody later.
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
- `spur_stopp` on an arc that already ended answers `keine_spur`: nothing to fix.

## Measuring

- **Do not steer a channel fader by the genre curves of `mischung`.** With the target `minimal` it kept saying "bass
  over by 5 dB"; 2 dB less on the bass fader moved that band from 5.6 to 5.4 dB over (the band is driven by the kick
  body, 60 to 250 Hz) and left the bass 7 dB under the kick. Balance by the reference: kick leads, bass just under it.
  The curves are `ziel_grob`. A balance that measured right in one set: kick -9.4, bass -13.7, acid -15.8, chords
  -18.5 dBFS on the tracks, master peak -7.3 dBFS, correlation 0.96.
- **A tone setting does not survive a change of layers.** `eq/hoch -4` on the drums cured "luft over by 5.9" in a deep
  house phase and read "präsenz under by 5.4" once 16th hats came in. Check the same value again per phase.
- **`pegel` names one stream three ways, and `erz/<n>` is not one of them:** `strom/<n>` is the stream's own output
  (before the fader, and hot: a Baukasten graph sat at -3.6 dBFS there), `spur/<k>` its track and `grp/<k>` its group,
  both after the fader. A `regler erz/5/fader` shows up on a `spur/<k>`.
- **A silent master with a healthy group is the container strip.** The Strudel place feeds one container strip (`lage.plaetze`
  shows which: `deck/1`, `deck/2`, `pad/1`, `pad/2` are the places A to D). With that fader closed the streams measure at
  `spur/<k>` and `grp/<k>` but `pm` and `master` stay at -200, and `master/pegel` changes nothing. Raise the container
  fader as a ramp. Container strip faders end at 0 dB (`ausserhalb_bereich` above).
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
- The streams are 5, 6, 7, 9, 10 (4 and 8 are not used). The `graph` tool text accepts `erz/9` and `erz/10`, but its input
  enum lists only `erz/2`, `erz/3`, `erz/5`, `erz/6`, `erz/7` among the streams: a client that checks the enum may refuse
  the two; the page server itself takes them. They need the extra generator (`kein_erzeuger` otherwise).
- `graph {kanal: "erz/5", name}` works while everything else plays: the stream stays silent until its fader opens. The
  graph's own output is hot, so open the channel low and ramp: -16 dB put one 13 dB under the kick, -9 dB about 6 dB
  under.
- A graph on `erz/2` or `erz/3` REPLACES that stream's sound. `erz/1` is a drum stream: no instrument there; an effect
  graph goes on `erz/1..3` as an insert (`belegt` where an instrument plays). A channel holds one graph, an instrument or
  an effect.
- **`klang`'s group `melodie` is the instance on stream 3, not a free voice:** `klang lade` there silently replaces what
  `erz/3` plays, and only `pegel` shows it. For a second voice put a graph on `erz/5`, `erz/6` or `erz/7`. `klang lade`
  needs the full path (`Chords/Minor 7`); `lage` shows the short name and the short name is refused.
- **Drive has to live inside the instrument graph.** An effect graph behind a stream instrument was refused by an earlier
  session (`fx-crunch` on `fx/3` and `fx/4` answered `pruefung`), and `regler erz/5/send/1` answered `kein_alias_ziel` (the
  Strudel module had no hall return yet; `proj_aendern strom_send` creates it). On a stream alias `send/1` is the hall return and `send/2` the delay return of the module, `send/3|4` are `kein_modul_send`. Look for a drive knob in
  `graphen {name}` before you promise a processed sound.
- **Read a graph's knobs before you steer them.** `graphen {name}` answers `regler_namen` (number to name) and `knoepfe`
  (min, max, log, vorgabe). `regler <kanal>/bk/<nr>` takes 0..1, not the named value.
- **Do not ride a new voice up over a whole arc just because it starts quiet.** A `fahrten` move on `erz/<n>/fader` keeps
  raising it bar by bar and ends far above what the ear accepted (a pad ridden from -14 to -2 dB: "comes in too hard").
  Give a pad a fixed level and put the long ride on the reverb send or a filter.

## Writing patterns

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
- **A name is lowercase only** (`^[a-z0-9_-]{1,32}$`) for `szene`, `aufbau`, `spur`, `bogen` and `rec`: `melodie-AB` is refused
  at the argument, use `melodie-ab`.

## Drum kits

- `bd`, `cp`, `hh`, `oh`, `rim` exist in the live drum kit and in the production kit `techno`; `s(...)` sounds only on a
  drum stream or a kit track.
