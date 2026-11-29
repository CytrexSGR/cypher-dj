# Studio tool behaviour that does not do what it looks like

Each entry: what was tried, what came back, what to do instead. Most entries were found by an agent playing a live set
in the studio; add a line whenever a call surprises you.

## Effects

- **Beat FX 1 and 2 cannot be put on one Strudel stream of a container.** `fx_zuweisung {einheit: 1, kanal: "erz/3"}`
  came back with status 6, `ausserhalb_bereich`; `kanal: "strom/3"` with `fehler: kanal`. The pattern streams of one
  container share its strip. `fx` still answers `ok` for the unrouted unit, so an `ok` from `fx` is no proof that
  anything is audible: check `lage.quittungen` for the refused assignment. For texture on ONE stream use its reverb
  send, `regler erz/<n>/send/2` (audible on the return).
- Switch a dead FX unit off again (`fx {..., an: false, wet: 0}`) so it surprises nobody later.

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
- `fahrten` inside an arc take mixer paths and refuse `von` (`fahrten[n].von: number, only for wirt targets`): leave it
  off, a mixer ramp starts from the current value. `{ziel: "erz/5/filter", ab_takt: 9, takte: 8, nach: -1}` closes a
  filter over eight bars, also on a stream that plays a Baukasten graph.
- The anchor is computed when the call arrives, so it moves between `probe: true` and the real call. Pass `anker_takt`
  for a fixed bar.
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
- Every measurement costs real time: `mischung {takte: 4}` runs four bars, `pegel {sek: 5}` plus the round trips add up
  to 10 to 30 bars between two decisions. Decide per phrase, not per bar.

## A fourth voice: Baukasten graphs on streams 5 to 10

- `graphen` answers short by default (name, art, kategorie); `graphen {art: "instrument", text: "bass"}` narrows it,
  `graphen {name}` gives one graph with its knobs. A wrong name in `graph` is a refusal, not a sound.
- `graph {kanal: "erz/5", name}` works while everything else plays: the stream stays silent until its fader opens. The
  graph's own output is hot, so open the channel low and ramp: -16 dB put one 13 dB under the kick, -9 dB about 6 dB
  under.
- A graph on `erz/2` or `erz/3` REPLACES that stream's sound. `erz/1` is a drum stream: no instrument there; an effect
  graph goes on `erz/1..3` as an insert (`belegt` where an instrument plays).

## Drum kits

- `bd`, `cp`, `hh`, `oh`, `rim` exist in the live drum kit and in the production kit `techno`; `s(...)` sounds only on a
  drum stream or a kit track.
