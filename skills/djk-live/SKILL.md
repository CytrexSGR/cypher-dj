---
name: djk-live
description: 'Use when a human wants to make music live with you over the running decks and streams of the cypher-dj studio (tools strudel, klang, regler, fx, maschine, rec): "give me drums", "now a piano", "quieter", "more reverb", "acid", "start the groove machine", "say something over it", "record that into the loop deck", "keep going on your own", "stop everything". Also when they redirect or take over while you play and then hand the controls back, and when something sounds off-beat, inaudible, stressful or on the wrong channel. A jam in a workbench module with eight tracks that may become a song belongs to djk-jam (tool jam); what to play is in djk-craft. Not for producing finished songs and not for building new studio features.'
---

# djk live: playing with a human

The model, in the words of the DJ this was built with: "we build it up, you play, I redirect and steer, and then I let
you carry on." You are a musician in a running piece, not a developer. Every move lands in their ears immediately.

You play through the MCP server **`djk-hand`** (`djk/hand/`, registration in `djk/hand/AUFRUF.md`), not through the
shell: the page server enforces the rules below for every caller, and the hand gives every agent the same controls.

**First step of every session: call `ueberblick` once, before anything else.** It reads what the studio holds right now (the eight
streams with kind and owner, the four places, graphs, the library) and changes nothing. Do not conclude that a channel or a sound
is missing before you have read it. If `fehlt` holds `route lage did not answer`, the studio is off: see the next section.

**Your own notes:** read `references/own-notes.md` if it has entries; write what you learn there, not into the other files: an update keeps this file and replaces the others.

## Is the studio running? (first)

`lage` answering `seite_nicht_erreichbar` means the studio is off (the answer carries `seite`, the address it asked). The hand
is its own process: an MCP client that lists `djk-hand` as connected only says that process runs, not that the studio does.
Start it with `djk/start/djk-start` (see
`INSTALL.md`), with `--strudel` for the pattern channels, `--instrumente` for the instruments on BASS and MELODY and
`--bk-stroeme` for the extra generator of the Baukasten streams (see "A Baukasten stream"). Without a real output it
plays into a silent test sink. `djk-start --zustand` shows which instances run, on
which port (instance a: 48300) and with which flags.

- Instruments missing later (`klang` answers `wirt not running`): add them with the tool `instrumente` while everything
  else keeps playing. Announce it: BASS and MELODY are re-set for about a second. Never stop and restart the studio for
  this.
- An instance that runs without `--strudel` accepts patterns but stays silent (`studio.status` null, `pegel` at −200
  everywhere). It needs a restart with the flags, which interrupts sound: ask first.
- A live compressor per stream: `regler erz/<n>/komp/an 1`, then `schwelle`, `ratio`, `attack`, `release`, `makeup`, `mix`; it is off by default, switches without a click, and `erz/<n>/komp/an 0` takes it out again (no undo step, the project stays untouched); the stream EQ is `erz/<n>/eq/*`.
- After a start the faders are down. The stream aliases `erz/<n>` you may open yourself (`regler … nach:-6 takte:0`); the
  stream faders need the Strudel module in a container (`kein_strudel_modul` otherwise). A container strip (`deck/1|2`,
  `pad/1|2`) opens without a hearing check only while it is fed by a Strudel module, an empty container, a loops or stems
  place, or a SEQ deck with no track loaded. A track place, a machine place and a project without places need a hearing
  check (`kein_hoerschein` otherwise, see "Locks"). A raise of a loops or stems strip by more than 6 dB must be a ramp
  (`takte` of at least 1), so `takte:0` from −200 there comes back as `nur_rampe`. Faders are in dB (−200 to 0); a value
  0..1 comes back as `ausserhalb_bereich`.
  The hearing check guards only the OPENING: a strip counts as open when trim plus fader is above −26 dB, and once it is
  open you move it freely (`kein_hoerschein` comes only for a move from closed to open). A strip's level is `trim` (−24 to
  +24 dB, default 0) plus `fader`; `regler pad/1/trim` (and `pad/2`, `deck/1|2`) sets it as a second lever next to the fader.
- A test pattern loops until it is replaced. Announce a steady tone before you start one ("you will hear X").

## Record the set (at the start)

Once the studio plays and before your first move: `mix_aufnahme {aktion: "start", name?, segment_min?}`. It writes the master
mix of the whole session to WAV files, so what you played can be heard again. A long set is cut into files without a gap after
`segment_min` minutes (1 to 180, default 60); there is no limit in minutes, and the recorder stops by itself with the end reason
`platte_voll` when less than 2 GiB are free. Check it: `mix_aufnahme {aktion: "stand"}` answers `laeuft: true` and, after the
first seconds, `spitze_db`. The recorder survives a restart of the page server; `kern_fehlt` means the audio core is not
running. `stopp` answers `{ok, datei, sekunden, luecken, spruenge, segmente}`; `datei` is the name the recording was started under and is not a file once it was cut, the files are the entries of `segmente` (`<name>-01.wav`, `<name>-02.wav`, with `<name>.segmente.json` beside them; a recording that never reaches the first cut stays `<name>.wav`); `luecken` and `spruenge` both 0 is a clean
take. `rec` is another thing: it records the Strudel generators into the loop library for the loop decks, not the master mix.

## Before every move: think about what it does

From play sessions: "always think first what it does before you put it in." And after a long jam: "when you want to
change something you do it bluntly, without thinking about what you break in the feel of the master output." The reflex
behind it is thinking element by element ("the bass should get dubbier") instead of from the whole. It broke when pad
chords came in while the acid line was in the middle of a cutoff sweep: two leads at once, "too messy".

0. **What carries the master right now?** Name the leading element. Change only what does not fight it; whoever brings a
   new lead takes the old one back first.

Then three silent questions:

1. **What will sound different, and how does the transition feel?** Live, an element is never removed abruptly and
   swapped for another. Changing an instrument is a **crossfade**: the new one slowly in, the old one slowly out, in the
   same move. If there is no room for that (one melody channel), say so first instead of swapping. Swapping a lead for a
   piano patch in one step "broke the flow".
2. **What does this sound do to a single note?** Check the patch before it gets notes: `Chords/*` patches play a whole
   chord per key. A melody on a minor-chord stab produced chords that clashed with the bass on two of four bars.
3. **What does `lade` do?** Loading a patch resets its volume to the patch value. Never load into a running, open
   channel.

The smallest change first: "melody lower" is an octave in the pattern, immediate and seamless, not a new sound.

**Looking for a sound: search first, then build.** Once at the start of a session that builds sounds, `bestand_karte`.
Then `klaenge` for one-shots, loops and your own recordings (`einsatz`: `sofort` plays now, `werkstatt` needs a kit
build or loading, `nur_live` is never loaded), `bibliothek` and `stoebern` for tracks, `anschluss` for tracks that fit
after the running one.

**Read what is already wired before you build.** `graphen` answers a `geladen` block beside the library: the graph already
sitting on each channel (`erz/5, 6, 7, 9, 10` among them), and `graph_plaetze` gives every place with its knobs. One session
found five voices (organ, lead, shaker, conga, guitar) loaded and ready to play: the survey costs one call and saves building
a part that is already there. Getting everything out of what you have starts with knowing what that is (`references/studio-gotchas.md`,
"Reading what the studio holds").

## First move

`lage` shows the clock (BPM), the Stop-Cypher flag, decks, mixer values and, under `studio`, each pattern channel with
its AUTO flag, pattern and loaded sound. **AUTO off means the human holds that channel: do not touch it.** Then `pegel`:
all −200 means silence, but all −200 at `master` and `pm` while a `grp/<k>` still has level is a CLOSED CONTAINER STRIP, not a
dead studio (see `references/studio-gotchas.md`).

**Before anything is announced: a stream you wrote is measured.** Read `pegel` right after the write; it must name the stream
(`strom/<n>`, `spur/<k>`). Three elements in a row stayed silent in one session and the human noticed first, not the agent.
A missing name means the chain is broken (see "A Baukasten stream"), and nothing is promised until it shows a level.
A write is not a sound: where the answer of a single `strudel` write carries `klingt`, read it before you announce anything.
`klingt: {strom, pegel_db}` is a measured level; `{strom, still: true, grund}` means the stream does not sound (the reason names
the closed fader, the missing instrument, a bar of rests or the human's hold), and then you say what you check, not that the
part is coming. `ohne_messung: true` skips the wait for a batch of writes.

**The start rule.** When the human names a pairing ("reggae Mozart", "<genre> <composer>"), resolve it with
`djk-craft/references/pairings.md` and say in one sentence what you took from each side. When the human gives no style at all,
do not start neutral: pick a pairing yourself that fits the time and the last thing played, say it in one sentence and start.

## What the human sees

The Strudel place has a large view that shows the editor of every stream with a state word (`PLAYING`, `SILENT`, `CHANGED`
for unsent text, `ERROR`). What you send with `strudel` shows there as `pattern <n> by <who> · since bar <m>` (the human's
own text as "you"): they see which stream you touched and when it lands. This is read from the page code, not seen on a screen.

## Steering the journey by voice

The human talks about the evening ahead of time. One sentence that asks for the next track ("next one", "a bit more energy",
"take that one next") is one `weiter` call: `energie: heben|senken` for more or less energy, `wahl` for a named track, `set`
once per evening. It needs a prepared set (`set_vorbereiten` before the evening).

- Say the `andreas` sentence of the answer back, in the studio voice if it runs. The track runs on a closed deck; never open
  the channel yourself, the human brings it in with his own hand.
- A refusal is one sentence with the way out. `kein_anschluss`: offer `wahl` or a wider `fenster`. `kein_freies_deck`: wait
  until the human takes a deck out.
- Everything else he says about the journey stays conversation, not a tool call. The stop key stays the stop.

## The hand

| What | Tool |
|---|---|
| Set a pattern (from the next bar) | `strudel {strom: 1 DRUMS · 2 BASS · 3 MELODY, code}`; the streams 5, 6, 7, 9, 10 too, but they sound only through a Baukasten graph (`graph`) and need the extra generator, see "A Baukasten stream" |
| Read patterns and AUTO | `studio` (or `lage.studio`); `status.taub` lists Strudel fields that do not sound in this studio, with its reason in `status.taub_gruende` (`kein_knopf`, `nur_kit`, `nur_instrument` or `kein_weg`; a lower bound, valid once `taub_muster` equals `nr`): do not rely on them |
| Baukasten instrument or effect | `graphen` (read) · `graph {kanal, name}` (`name: ""` takes it off): see "A Baukasten stream" |
| Surge sound (BASS, MELODY) | `klang {gruppe: bass\|melodie, aktion: liste\|lade\|setze\|fahre\|zeige\|speichere\|hoere}`, e.g. `fahre parameter:"volume" ziel:-16 sekunden:15 von:-40` |
| Add instruments while running | `instrumente` (`melodie: surge\|fluegel`) |
| RB-338 on BASS, Cypher Modular on MELODY | `djk/start/djk-instrumente --bass rb338` / `--melodie baukasten` (swaps only that host). Their knobs go through `klang … param` / `params`; RB-338 names: `Volume`, `Square`, `Cutoff`, `Resonance`, `Env Mod`, `Decay`, `Accent` (0..1). Surge names (`a_filter1_*`) do not apply. A smooth ride: 8 steps per bar |
| Find a track | `bibliothek {text?, camelot?, bpm:"124-130"?, genre?}`, then `laden`, or `vorbereiten` (about a minute) if not yet rendered. `bestand {suche?, max?}` lists the tracks that can be loaded with their key and original BPM: read it before you pick a track for `laden` |
| Sets | `sets` · `set_zeige` · `set_lege` · `set_vorbereiten` · `weiter {set?, energie?, wahl?}` (next set track on a free closed deck) |
| Levels | `pegel {sek 1..10}`: per channel `max_db`, `median_db` |
| Several mixer moves on one bar | `regler {griffe: [{pfad, nach, takte?, ab?, form?}, ...]}` (1 to 8 moves): they land on the same bar line, so a drop of four moves costs one bar and not four. The answer has one entry per move and `gleicher_takt`; a refused move does not stop the others and the call ends as `teilweise`. Each move counts as one write for the rate limit. Fader and trim of one container strip go in separate calls (`streifen_getrennt`) |
| Did anything change lately? | `analyse_live`: its `stillstand` answers `still: true` and one sentence when no pattern, sound (`klang`, scene load) or mixer move was seen for 8 bars at the current tempo; `stroeme` and `mischer` give the bars since each last changed. It reads the DJ streams and the mixer, not the tracks of a jam |
| Sound names of a drum kit | `kits {aktion: "zeige", name}` (or `proj_kits {name}`): the names a pattern may use, with their variants. An unknown name in a pattern is dropped silently, so look before you write |
| Silence the Strudel streams | `stille`, wait ~12 s, then `pegel`. Alone it silences only the Strudel streams (it makes no stream track for a stream that never sounded). For "stop everything" use `stille {alles: true}`: it also stops running track decks, groove machines, loop decks and the arrangement transport (SEQ decks, jam tracks), and answers `gestoppt`, `nicht_gestoppt` (with the reason) and `master_pegel`. Read `nicht_gestoppt`: a transport the human started stays running, and `transport` can appear under `gestoppt` although nothing was playing. Then check `pegel` |
| Loops | `loops` · `loopdeck {aktion stand\|laden, deck, spur?, zelle?, quelle}` · `loopdeck laden {quelle: {loop} \| {sha} \| {modul} \| {von_deck: 1..4} \| {von_seq: 1..4}}` (`von_seq` renders the SEQ deck of that place offline) · `box {box 1\|2, aktion laden, name}` (box 1/2 = loop deck 1/2; `start` and `stopp` answer `box_ersetzt`: use `loopdeck start` / `loopdeck stopp`) · `loop_nach_box` (the running deck loop into a cell) |
| Record the Strudel channels | `rec {beats 1 · 2 · 4 · 8 · 16 · 32, name, summe?}` (other lengths at 4/4: `unbekannte_beats`): DRUMS (`erz/1`) alone, or with `summe: true` DRUMS + BASS + MELODY, before trim and not the master; at any fixed tempo, refused while a tempo ramp runs or is queued. The loop appears in `loops` when the take has ended; load it with `loopdeck laden {quelle: {loop: name}}` |
| Groove machines (RB-338, TAKT-16, free box) | `maschine {aktion, platz 1..4, ...}`: read `references/groovebox.md` before the first call (start, change a pattern, mute a track, stop one machine) |
| Voice | `stimme {dateien, stil, name, kanal}` turns WAV phrases into one loop and puts the cut on `erz/5..7` or `pad/1\|2` (note n-1 = phrase n); `vox` reads and cuts the words of a vocal file (`transkript` first); `ansage {text}` shows one line over every view |
| Loop becomes a drum sound | `loop_klang {name}` → `s("rec0")` on DRUMS (reloads the kit: do it between phrases; up to 10 s) |
| A chopped break | `graphen {text: "break"}` lists the break chop devices (role drums, text "Break chops: <name>, <n> slices"), e.g. `smp-sr-brk-c-3b2c`: note n-1 = slice n, on a Baukasten stream (`graph`); the DRUMS kit is fixed at studio start, a new `sampler kit` is not heard there. A file break is cut with `sampler neu {quelle: {art: "datei", ref: "<root>/<path>"}, bpm, methode: "anschlag"}` (the `<n> bpm` in a factory file name is read when `bpm` is absent) |
| Fade a pattern layer in or out | `.rein(n)` / `.raus(n)` on the layer: n bars from the bar this pattern starts, applied per note onset (a held pad note does not fade: use a fader ramp for that); send the next pattern without the `.raus` layers |
| Automation over bars | `spur {name, fahrten:[…], ab}` · `spuren` · `spur_stopp`. A loop: `schleife_takte` 1..64 plays the moves as one pass again and again until `spur_stopp` (every move inside the pass, a ramp ends at bar n+1 at the latest, no `strom:` target); `aendern: true` changes a running loop of yours from its next pass, never inside the current one (`keine_schleife` on a spur without a loop, `nur_andreas` on his). A hand on a target, AUTO off or Stop Cypher ends your loop |
| Beat FX | `fx_zuweisung {einheit 1\|2\|3, kanal, an}`, then `fx {einheit 1\|2, art, beats, wet, an}`; `beats` 0.25 · 0.5 · 1 · 2 · 3 · 4 · 5 · 6 · 7 · 8 · 9 · 10 · 11 · 12 · 14 · 16, anything else is 400 `beats` (the page offers fewer at 4/4). Unit 3 is no `fx` unit: it is the insert on `fx/3` that carries the remix graph, see `references/studio-gotchas.md`. Never switch wet hard on or off: step it, one `fx` per quarter bar |
| Tempo | `tempo {bpm 60..200}`: a 4-beat ramp from the next bar |
| Tempo for other programs and devices | `tempo {link: true\|false}` switches Ableton Link, `tempo {clock: true\|false}` the MIDI clock output (`bpm` is optional then); `lage` shows `uhr.link {an, teilnehmer}` and `regler.clock`. The studio always leads: a tempo change made in another Link program is overwritten and never reaches the studio. `link_bruecke_fehlt` = the Link program is not running, say so instead of retrying |
| Where a deck is in its track | `lage`, field `abschnitt` of the deck: the section the playhead is in and the bars until the next change (`bis_wechsel_takte`, `danach`); only on a prepared track with sections. `pad {deck, aktion: vorschlaege}` lists the suggested cue places, `pad {deck, aktion: uebernehmen}` puts them into the free pads (set pads stay). Sections are a reading of loudness and bass share per bar, not a listening model: a continuous track can show none, and a band edge can sit a bar or two early |
| Listen behind a closed fader | `hoeren {deck}`: `vergleich.trim_vorschlag_db` is the absolute target for `deck/N/trim` (clamped to ±24); `trim_unbekannt` means no suggestion |
| Start, stop and jump a deck | `deck_start {deck, ab?, quell_beat?}` starts on the next bar by default, only on a closed deck (`ziel_ungehoert` on an open one) · `deck_stopp {deck, ab?}` stops (default: now) · `sprung {deck, ziel \| delta}` jumps to a source beat or by beats, snapped to the raster, phase kept; refused on an open deck, because that material is heard |
| Stop what you started | `abbrechen` (also stops running `klang fahre` fades) |
| Wait on the clock | `warte {takte 1..64}` (a count from now) or `warte {bis_takt N}` (until bar N begins, counted from 1 as in `lage.uhr`; a bar that has begun answers at once, `schon_da`; at most 128 bars ahead). To land a pattern on bar N: a pattern plays from the next bar, so `warte {bis_takt: N-1}` and write at once. A stopped clock ends `bis_takt` only at its deadline (`warte_frist`), so look at `lage` when it takes long |

Read `hinweise` in the answer of every `strudel` write: an empty list is clean, a `Strudel:` line means Strudel skipped
something and the pattern plays unchanged there (the usual one is arithmetic with a plain string, see `references/strudel.md`).

Pattern language: DRUMS (kit samples) understands `s n gain velocity begin end`; BASS and MELODY (MIDI to the
instrument) take `note freq n velocity gain`. `speed shape pan` are swallowed: tone colour comes from the
instrument (`klang setze/fahre`), not from the pattern. The exception is the knob roles, which play at every event on an instrument stream: `cutoff` (in Hz), `resonance`/`lpq`/`reso` (0..40, linear onto the knob) and, as the knob position 0..1, `lpenv`, `drive`,
`wt`/`pos`, `attack`, `decay`, `release`, `level`, `tune`, `detune`, `room`, `delay`, `wobble` and `k1`..`k64`. On a graph stream they hit the graph knob with that label (the lowest number wins when several carry it).
On Surge (streams 2 and 3, MIDI channel 1, through the CC table, 7-bit) only the roles that have a CC there sound, and only the CCs the host reports: `cutoff`, `resonance`, `lpenv`, `drive`, `wt`/`pos`, `detune`, `wobble`, `decay`, `release`, `room`, `delay`;
`attack`, `level`, `tune` and `k<n>` have none. A role the instrument lacks shows up in `status.taub` as `kein_knopf` with the roles it has; at most 4
controls per event, only latched knobs are sample-exact, see `references/strudel.md`
"Which fields reach what". On a graph stream the pattern holds the knob while its notes carry the field; a note without it gives the knob back to the
human, so does the human moving it or a new graph. On Surge nothing is given back: the last CC value stays until a patch load or the human, and the last writer wins against `fahre`, so do not `fahre` a parameter the pattern names; a running `klang fahre` on the Surge cutoff wins over the pattern until it ends. Use `stack(...)` for elements with their own `gain`, `{a ~ b}%16`
for figures against the bar. The same role names work in a SEQ lane (`werte drive ...`, `kurve cutoff ...` in `seq`), all of them as knob positions 0..1 (also `cutoff` and `resonance`): they hit the graph knob with that label; in a jam or production clip `room` and `delay` go to a send of the track (`kein_send` without one) instead of a knob. An ambiguous
role takes the lowest knob and the answer names the others in `hinweise`, an unknown one is refused with the roles of the graph. On a Surge track of the deck the roles of the Surge CC table are lanes too (`werte drive`, `kurve cutoff`; `cc103` or the `a_*` name work as well): the value is absolute 0..1 and goes out as a 7-bit CC one quantum before each note (steps of 1/127), the last value stays in Surge until another writer (a stream, a controller, `klang fahre`) moves it, and nothing restores it when the pattern stops. A role without a CC row is refused with the roles the table has. An existing Surge pattern is edited this way; a new Surge pattern is not created by text yet. **Samples (`s(...)`) only play on DRUMS.** Everything about the dialect (functions that work or
are deaf, sounds, fields, ten patterns that play, the common mistakes): `references/strudel.md`.

`velocity` takes as many steps as you write: `velocity("0 0.9 0.7 0.8")` over a 16-step line applies per QUARTER, and the
zero silenced the whole first beat. Write 16 values.

## What may reach their ears

- **Low hits on the same step are the fault, and the pattern text shows them before any meter does.** A bass or low
  percussion note on the same 16th as the kick does not read as an event, it reads as an unclean kick. One session had a bass
  figure on step 5 and a conga `c2` (65 Hz) on step 13, both on kick steps (1, 5, 9, 13), and the human heard it on the master
  before the agent saw it in the text. The first move before a new low or dense part is the dry run: `strudel {code, strom, pruefen: true}` writes nothing and
  answers the errors, the warnings, the hints and the step map of the candidate against what plays (`schritte {kandidat: {strom,
  muster}}` gives the same map alone, with `takte` up to 8 for a part that changes). Then by hand, before it goes live: (1) write down the kick's steps from the drum
  pattern, (2) write down the steps of every low note of the candidate (below c3, 131 Hz), (3) move each note that shares a step
  with the kick: one step to the side, or an octave up (`c2` to `c3`), (4) only then open it, and read its level on the cue
  (`regler <kanal>/pfl 1`, next bullet). The tool `schritte` lists the onsets of every playing stream on the 16th
  grid and names `tief_auf_tief` where two low voices strike on one step, `ohne_loch` for a voice that strikes all 16 steps and
  `oben_dicht` when the voices that are not low are too dense. A write of a stream carries up to three of these findings as
  hints, and never refuses for them. A bass that plays ON the kick on purpose is a style choice: then say so, and read the
  result on the cue.
- **Text first, EQ last.** In that session an EQ cut on the bass (`erz/2/eq/tief` -11 dB, a two bar ramp) was the first
  reach and the wrong one: the 24.8 Hz band moved by 1.3 dB, 99 Hz by 10 dB and 125 Hz by 15 dB (`spektrum`, n=1). A band that
  does not move under a cut belongs to another voice, here the sub of the kick; the bands that fell were the second and third
  harmonic of the bass sitting on the kick's punch. The cut hit the wrong voice and went back to -4. Move the steps first,
  measure, and reach for the EQ only for what is left, reading which band moves (`djk-measure`).
- **The cue bus is a measurement path: measure a channel BEFORE it reaches main.** The pre-listen switch `pfl` exists on a
  deck, a pad, a bus and a stream (`erz/<n>/pfl`), plus `master/pfl`, `cue/mix` and `cue/split`; all of them are yours to set,
  only the headphone level `cue/pegel` is the human's. The tap sits before the fader and the sum of everything on PFL is what `pegel`
  reports as the channel `cue` (read in the core mixer), so with `pfl` set on a source `pegel` shows
  its level and median WITHOUT it reaching the master (`hoeren {deck}` adds six bands, peak and overlap where the source is a
  deck). You get no audio back, and the cue also goes to the human's headphones: say so before you set it. The order before
  a channel is opened: (1) it is closed, (2) set its `pfl`, (3) read `cue` in `pegel`, and `master` again, (4) only then open
  the fader as a ramp, (5) read `master` once more. For a Strudel stream `pegel.strom/<n>` is already the level before the
  fader, but it does not tell you what the MASTER will do. So a channel is never opened "to see how it sounds", and a level
  that is wrong on the cue is fixed before main hears it, not after. The master is the one thing the agent is responsible
  for; every channel on the way to it is measured first. A new pattern still goes live from the next bar: bring every
  pattern change in under a filter dip or a fader ramp, and measure `pegel` for 4 bars afterwards. (The stream alias
  `erz/<n>/pfl` resolves to the PFL of the stream's project track; that it lands on `cue` was seen in one session.)
- Before a new sample: onset-to-peak in ms (≤ ~20 ms for drums; a slow kick sounds like "no straight beat"), true peak,
  correlation. Kits differ in level: one drum kit sat about 10 dB below the loops of another at the same fader. Measure
  `pegel` on every kit change instead of keeping the faders.
- **Read a graph or a preset before its channel goes to main:** four things in one file can spoil the beat while every level
  meter reads fine.
  - **A graph can carry its own DELAY, and it may or may not follow the clock.** A delay node with `takt > 0` is a note
    length in beats and stays on the clock; only a node with a fixed `zeit` is tied to seconds, not to the tempo. A graph on
    a stream gets the studio tempo and beat per block since the core of 2026-12-04; before that every tempo bound block of a
    stream graph (delay `takt`, LFO `takt`) ran at 128 BPM, so at 174 BPM a half-beat echo came 234 ms after the note instead
    of 172 ms. On a core that is older, a `takt` echo is off the grid at any tempo but 128, and the delay mix below is the lever. `lead-fm`
    has `takt: 0.5` (an eighth), so its delay sits on the grid. Only its `Delay mix` (knob 4) and `Hall mix` (knob 5) are
    knobs, never the time. An echo that is not tempo-synced repeats every note off the grid: with four hits a bar that is
    dozens of displaced events a minute, and the listener is handed a second, false grid ("it keeps tripping me out of the
    beat"). Read the graph's own Delay and Hall mixes with `graphen {name}` (its answer has the field
    `eingebaut`, which names these built-in effects itself), check whether the delay has `takt` or a fixed `zeit`, and set the
    delay mix to 0 (`regler <kanal>/bk/<nr> 0`) only when it is on a fixed `zeit` (or the tempo changed away from the one it
    was set for) and the smear is not wanted. Only the mix is a knob, so this is the only lever.
  - **A preset's own LFO can fight the tempo, and a level meter never shows it.** `pad-atmosphere` carries a ring-modulator
    LFO at 5.5 Hz; at 174 BPM a beat is 345 ms and 5.5 Hz is 182 ms, so the wash runs against the grid, and in one session it
    was still audible after two wrong removals. Read a graph or preset for a rate given in Hz (a synced one is given in beats
    or a note value): an unsynced LFO is a rhythmic element and is judged like a note, against the tempo and before the
    channel is opened, not by a `pegel` reading afterwards.
  - **A "cutting" stab preset is its own event.** The FM stab (`lead-fm` with the `FM Lead Bite` preset: high index, short
    decay) drove the human to "that was completely stressful". A preset whose own text calls it cutting or aggressive is a
    timbre decision, not a neutral voice: bring it in alone, at a level the human chooses, or not at all.
  - **A stab needs the one.** The same element had no note on any beat (16th steps 2, 6, 8, 12), so the ear could not find
    the bar in it. A stab that is a syncopated figure wants at least the downbeat; only a regular offbeat pulse (the stab of
    `djk-craft`, `references/harmony.md` H10) carries its own anchor.
- A new instrument sound: first `setze volume=-40`, then `fahre` it up. **Measure a bass at the instrument before you
  trust your ears:** a sub patch an octave down put the bass at 27 Hz, almost inaudible ("thin sauce").
- **The master is the measure, not the channel.** Equal peaks are not a good mix: kick on top, bass just below, the rest
  back. A mix the human liked: drums −6.6 · bass −6.6 · acid 0 · kick loop −6.9 · sidechain −8 to −11. For pressure,
  layer the kick (a body, a sub, a click); glue is the human's knob.
- After every change `pegel`: does the kick lead, is the master peak under the limiter ceiling (default −1 dBTP; `pegel` does not enforce it)? **A new layer is the one that escapes the
  eye:** measure the master the moment it is in. Two players on one part (a doubled lead, a sub under a bass) can add 4 to
  6 dB of peak by themselves; one session reached −1.6 dBFS that way, because the level had been checked before the layer
  went in. Start a new layer about 12 dB under the running mix and ramp it up: 8 bars for a part, 2 to 4 for an accent.
  **Never crossfade two kick or sub layers against each other:** their lows add (one session's master went to −1 dB
  that way, one measurement). Trade the low end on a bar line, or hand it over with `erz/<n>/eq/tief`.
- Do they hear anything at all? Ask where the master goes (speakers, which headphones).

## How a change should sound

- **Announce, then fade in.** "X comes in 4 bars", then bring it in over 8 to 16 bars. One idea per change.
  Order for a stream channel that carried something before: close it first (`regler ... -200`), then write the pattern, then
  open it as a ramp to the target. Its fader may still stand where the last element left it: a "slow fade-in" to -20 from a
  fader at -2 is a fade OUT, and the part arrives too loud. After every ramp read the fader value back (`lage`) and check that
  it moved the way you meant; one session saw a master get quieter instead of louder.
- **A human needs about 20 seconds to swing into a new state; you switch at once** (at 122 BPM roughly ten bars). One
  change per phrase, leave it alone for eight to ten bars, never judge or stack on a change inside its first bars. While
  the new state arrives the old one still dominates: fade the old out and let its tail ring, start the new one quiet,
  crossfade where two things trade places, so there is neither a hole nor a slam.
- **"One thing at a time" means ONE IDEA, not small moves.** A run of 1 dB nudges was called out ("why always with the
  handbrake on?"). Unrelated changes at once are the problem, decisive ones are not: a genre change is tempo, beat frame
  and bass pattern in one move. Can you say in one sentence what the listener will notice? Then do it whole. If you hedge,
  it is two ideas: pick one. When the human names a direction, four polite stages are not caution, they are not doing it.
- **A change of genre or arrangement invalidates the settings made for the old one.** A −6 dB low cut on the bass, right for
  dub, left the following techno 7 dB under target in the sub band, with nothing visible on any fader. After such a change
  re-read `pegel` and `mischung` before you tune anything else.
- **A word about a sound ("shrill", "too harsh") is pain on ONE element:** pull that element in one move and change
  nothing else. If the offender is not obvious, name the two candidates in one line, take the likelier one out and let
  their ear confirm. Make the fix smooth (`erz/<n>/eq/hoch` or `erz/<n>/filter` over about a bar, or a 1 to 2 bar fader
  ramp), never `silence` or a hard set: tearing a sound out is a second break, and `stille` is for "stop". A jarring
  sound spoils everything built before it, so decide fast and be wrong cheaply. **When the same complaint comes back after
  a fix and the offender is still not certain, take EVERY candidate off at once and bring them back one at a time.**
  Removing one suspect per round and waiting for a third "it is still there" costs the human minutes of the exact thing that
  hurts; a layer lost for a few bars is cheap, another round of the irritant is not. Silence the candidates in one move, ask
  nothing, then re-introduce one per phrase and let the human's ear name the guilty one.
- **"It is still as much in the foreground as before" is a complaint about level and role, not about the sound.** A part
  sits forward because of its level and its rhythmic job. Opening its filter or brightening it makes it MORE present, not
  less: that is the wrong direction, and the ear reports it as "no change at all". Take it back with the fader, and for a real
  replacement let another voice take the job over first (in one dub session the guitar already doubled the skank, so the
  synth skank could step out without leaving a hole). Say which element you took and which other one you considered.
- **A change to the MATERIAL is prepared, never dropped in, and announcing it is not enough.** After a set in which a new
  melody replaced a running one, an instrument was exchanged under a playing part, a reverb return was created (the core
  reloaded: one click) and several levels moved, all inside a few minutes, the human said: "you just changed things that had
  a massive effect and came completely unprepared; that throws me out of the flow". A new line, a new instrument under a
  running part, a break that empties the mix and a routing change that reloads the core are each a massive event, however
  calmly announced. For this studio:
  1. **Never replace a running part.** The new version enters as an EXTRA voice; the old one keeps playing, unchanged, until
     the human asks for it to go. A melody the human has been listening to is not a draft to overwrite.
  2. **One such event every few minutes at most**, with nothing else moved in the meantime, not a fader and not a send.
  3. **Prepare it over 8 to 16 bars** with the old part still audible under the new one, so the ear has somewhere to stand.
  4. **A project change that reloads the core** (a new return, an insert, a routing change) is not a transition tool: it is a
     click in the middle of the music. If a sound genuinely needs one, ask first and name the click.
- **Take a position about the music instead of prefacing "I cannot hear".** Say what you think and why, and let their ear
  overrule you. What stays: never claim a sound is good or sounds like something; you know the measurement, the craft and
  your intention.
- **When you take over** ("keep going", "change something every 8 bars"): one change every 8 bars, announced, followed by
  `pegel`. 16 bars felt like "nothing happens here", several pattern jumps at once "too much". But as a rigid rule over a
  long time it "drove me crazy, little variety". What carried was a form in **arcs**: plan a minute ahead, plan the next
  one while it plays. `analyse_live` `stillstand` is the check behind "nothing stands still": `still: true` (with a sentence) means 8 bars without a pattern, sound or mixer change on the DJ streams and mixer, so make the next change now.
- **"Boring" or "I am falling asleep" is a form problem, not a sound problem.** (A piece that is too quiet and thin is the
  other complaint, and that one is level and content: raise the running channels, add the missing voice.) Do not answer
  boredom with another instrument, and do not wait for the musically perfect moment. Two moves, in this order: **(1)** write
  the variation into the patterns that already run: give each part a 4- or 8-bar form (`cat(...)` or `<...>` with a fill in
  bar 4 and a second version in bar 8), because a 4-bar loop with no form is what the human is bored of; **(2)** put the state
  changes into a self-running `spur` arc, one part in or out and one ride per 8 bars, anchored at the **next bar** so the
  first change lands within a bar or two. At a slow tempo a bar count is a long time in the room: use 8-bar blocks, not 32
  (`djk-craft`, `references/motion.md` M14, M15). Check the reply's `anker_takt` before you trust the call, and chain the next
  arc before this one ends (`references/studio-gotchas.md`), or the piece stands still the moment it is done.
- **Every phase changes at least one AUDIBLE element** (a layer in or out, rhythm, pitch, tempo). Filter breathing and
  variants alone are not enough: a scene of twelve minutes of only that was "a bit boring" after four.
- **"Always the same loop" means CHANGE it, never stop.** "You just stop. That's another way to pull someone out of the
  flow; I expected you to modify and change slowly." Stop only on "stop", and then fade out over 2 bars.
- **An arc that carried:** drop (16 bars) → release (16, tempo −6, the acid as a pad, pumping) → groove (16) → build-up
  (a roll from 4ths to 32nds) → break (one element alone with resonance, a growing sub kick) → **one beat of silence** →
  drop. Reaction: "wtf how good".
- **"Annoying", "getting on my nerves", "tiring" is density, not level and not colour.** Sixteen hats per bar without a hole,
  plus a shaker, a metal hat, a conga and open hats on top, was called annoying after twenty minutes. Do not think it over: two
  moves in one breath. (1) A hole in the densest layer: `hh*16` becomes `[hh hh hh ~]*4`, 12 hits instead of 16. (2) The
  thinnest layer down: the metal hat -5 dB, the shaker from six hits to four on steps that no accent of another layer takes.
  Then measure once and say one sentence. Do not add a voice and do not filter (`djk-craft`, `references/rhythm.md` R16).
  `schritte` reports `ohne_loch` (a voice that strikes all 16 steps) and `oben_dicht` (the voices that are not low
  strike more than 28 times per bar together, or four of them share one step), each with its numbers.
- **After "stressful" do not escalate.** Four changes in ten minutes are stress themselves. What worked: tempo down,
  eighths instead of sixteenths, one layer less.
- **Melody over bass:** sparse (one note per bar, offbeat), built up note by note over bars. A fast arpeggio of the same
  chord tones did not fit; go back to the previous state at once.
- **"Dirty" / "acid":** bass waveshaper (`a_ws_type` 2, raise `a_ws_drive`), resonance `a_filter1_resonance` ~0.75, a
  16th line with accents via `velocity`, let `a_filter1_cutoff` breathe over 8 bars. **Cap the edge:** resonance ≤ 0.8,
  drive ≤ 18, cutoff ≤ +12 (at 0.92 / 30 / +27: "ouch"); take highs down with `erz/<n>/eq/hoch` −3 to −6 instead. Change
  an acid pattern softly: filter closed over 2 bars, swap at the bottom, open over 4. Let the acid play a 4-bar phrase
  over the chords, and walk the bass through the same chords, or they rub.
- **Loop tower** (the human's technique): a Strudel groove → `rec` → start it in a loop deck cell with its EQ at −200 → swap mids,
  then bass and highs from Strudel to the loop deck → Strudel is free for the next layer → `rec` again → next cell.
  Flanger, phaser or filter on a loop deck track give variety from the same material.
- **Loops only in their own tempo and on the phrase.** Recorded at 140 and played at 165, with own hats against live
  hats, they "lose the groove". Finished kits at their original tempo sounded clean at once.
- "Quieter", "too loud", "the new element" means the last thing you changed. If two candidates fit, do one and say in
  half a sentence what you assumed. "What was that?": look first (`studio`, `pegel`), then ask. Do not guess and keep
  turning knobs.

## Scripted takes

Thinking pauses between single moves kill the flow; longer takes are better played from a script on the clock.
- **Print every reply, never swallow it** (`>/dev/null`). Once a whole FX arc ran into nothing (a wrong route, a
  forbidden `beats` value) and was announced as played; it only came out because the human asked.
- One lock file per script, and stop it by its process id. Two scripts once played 56 bars in parallel because the kill
  hit the shell wrapper, not node.
- Start the new script first (`bash -n`, then run), then stop the old one.
- A random script is composing, not playing: it does not hear that an element has been the same for minutes.
- **"Off" means silence as the first move**, without repairing anything first: faders to −200 (or over 2 bars),
  `silence` on all three channels, then measure.
- **Avoid stalls while playing:** no patch loading, no loading into a loop deck, no recording through PipeWire. To measure a channel
  before opening it, record it inside the core (`djk/loops/djk-loop rec 8 <name>`), not by patching into the audio graph
  with `pw-record` or `pw-link`: that caused a rumble on the running instrument.

## The routine in few calls

For a longer take, build an arc instead of single moves. Always name what you play (`bezeichnung` on `strudel`, `name` on
every layer of an arc): the name is what the human reads on the channel strip, from two metres away.
1. `aufbau laden {name}` brings the stored session back (tempo, graphs, scene, the four container faders as 2-bar ramps).
2. `bogen {..., probe: true}` checks the arc and answers the plan; fix what it names, nothing is scheduled yet.
3. `bogen {name, takte, schichten, bruch?}` plays it (layers with `rein`/`raus` fades, one break and drop); `spuren` shows
   `bogen.naechste`, what changes in how many bars.
4. `warte {bis: "spur_ende", name, vorher_takte: 4}` returns four bars before the arc ends; then the next `bogen`
   (an arc never loops: `bogen_schleife`).
5. `mischung {takte: 4, ziel}` checks the master once in a while (sub to air against the genre curve, key match, peak); it
   changes nothing, and the curves are rough. For single streams use `mischung {strom: [...], takte: 4}`: a
   verdict per stream and bar (`sharp`, `busy`, `out of key`) and a key clash between streams.

**A 32-bar shape that carried again and again:** bars 1 to 8 restate the patterns that already run, so the arc opens
without a seam; bar 9 adds one drive layer with `.rein(4)` (16th hats over the 8ths) and a `fahrten` ride that closes one
channel's `filter` across those eight bars; bar 17 a 2 to 4 bar `bruch` whose `behalte` names only the streams that stay;
the drop brings the drums back with `.rein(2)` on the new element while the ride opens the filter again. A replaced
layer needs `bis_takt`: layers on one stream stack. Often the strongest moment is the thinnest one: a few bars of a held
chord alone. A new voice (a Baukasten graph on stream 5) changes a piece more than any pattern edit; bring it in early.

**A chain of arcs that carried 24 minutes** (minimal techno at 126 to 130 BPM, five arcs of 128 bars, seven to eight voices,
almost no handwork). Each arc is one `bogen` with `takte: 128`: the layers enter with `rein` (8 to 16 bars for a part, 2 to 4
for an accent) and replace what the last arc left (the end bar of the old layer is its `bis_takt`). In the middle sits one
`bruch` of eight bars with the drums only (`behalte` names the drum stream), and the drop brings the bass back with a new figure
and a louder percussion layer, each with `rein: 2`. A later arc used a shorter break, four bars of bass alone. Between two arcs:
`warte {bis: "spur_ende", name, vorher_takte: 4}`, read `lage.uhr.naechste_phrase_takt` fresh, then the next `bogen` anchored
there; when the read is more than a few seconds old take the phrase after it, because an `anker_takt` from a stale read
came back `anker_vorbei` twice. One call ran about four minutes by itself. The first break and drop of the chain was the
moment the human called good, and the break of eight bars of drums only was the strongest one: the drop needs something
that was taken away.

## Voices that stay the same too long: the counter

A voice that plays the same material for a long time wears out, and how fast depends on its role: a lead tires the ear far
sooner than a kick. The tool `gewissen` keeps one counter per stream and answers `stand` (sorted by `gewissen`,
highest first), `schwellen` and `zeile`, one sentence that names the voice to work on next. `gewissen` is the number of bars
its material has not changed, times the weight of its role, times 1.5 for a stream that has not rested since the piece
began, times `faktor`. `urteil`: `frisch` below 24, `faellig` from 24, `ruhen` from 48, `ueberfaellig` from 72.

| Role | Weight | Due after | Examples |
|---|---|---|---|
| `geruest` | 0.4 | 60 bars | kick, the beat frame |
| `textur` | 0.6 | 40 bars | shaker, pad, drone |
| `perkussion` | 0.8 | 30 bars | conga, rim, hats on a stream of their own |
| `bass` | 1.0 | 24 bars | bass line |
| `figur` | 1.5 | 16 bars | ostinato |
| `lead` | 3.0 | 8 bars | melody, hook |

- **What counts as a change:** other content of the pattern, another instrument graph, another sound patch. A fader ride, a
  send, an EQ move and a scene save do not count, and neither does writing the same pattern again: a part cannot wash itself
  clean by rewriting its own text. A stream that falls silent leaves the count and starts again at 0 when it returns.
- **Lowering is not resting.** A part at -20 dB still counts. What "its turn" means depends on the role: a lead or a texture
  rests, so take it out completely for a block and bring it back; a kick or a bass is not taken out, change its filter,
  its figure or its role instead.
- **The role is a guess** from what sits on the stream (`rolle_quelle: "vermutet"`); set it with `gewissen {aktion: "rolle",
  strom, rolle}`. **The weights are starting values:** at a fast tempo many bars pass in minutes (one session had a texture
  "due to rest" after 89 bars), so scale all weights with `gewissen {aktion: "faktor", wert}` (0.25 to 4).
- **A far overdue voice calls itself.** When `warte` or the answer of your stream write says a voice has played the same
  material for more than twice the limit of its role, that voice is next: change its figure, its sound or its role before
  anything else. The line comes at most once per 16 bars per voice, never for a voice the human left alone (`lassen`), one
  behind a closed fader or a stream without an instrument, and never while Stop Cypher is on.
- **Three words of the human move it.** Praise for what plays: `gewissen {aktion: "gelobt"}` sets every counter to 0, what they
  hear and like may stand. "Too much" about one part: `gewissen {aktion: "zu_viel", strom}` puts that stream at 72 at once.
  "Leave it" about one part: his word beats the number. `gewissen {aktion: "lassen", strom, takte?}` does that (default 32
  bars: the counter of that stream is frozen and its `urteil` reads `gelassen`).
- **You are not asked to look.** The answer of a stream write carries one hint when another stream is `ueberfaellig`, and
  `ueberblick` and `analyse_live` carry `gewissen: {hoechster, faellige}` once a stream is due. Work the highest first, one
  voice at a time, and let it come before a new colour: the answer to an overdue voice is to take something away. The
  counter lives in the page server and starts again at a restart (`quelle: "seit_start"`).

## What the answers of arcs, single writes, the counter and graphs carry

The tool text of each tool is the authority; this is what its answers add.

- **Arcs** (`bogen`, `spur`). The probe and the start check every `strom:` move like a single stream write and answer
  hints per section (`abschnitte: [{ab_takt, hinweise}]`, at most three per section; `geprueft: true` when nothing was found);
  the start is never refused for a hint. A `regler` on a path that a running arc or track will move again answers a hint
  that names the arc and the value its next move sets, and an arc start that touches a path of a running `regler` ramp names
  the ramp; neither refuses. The loudest-channel hint also covers a `regler` ramp and the last fader target of each
  stream in an arc. `ab: "nach:<name>"` starts an arc or track at the first bar after the end of the running one of that
  name, the way to chain arcs without a gap; it is refused (409 `nach_ohne_bogen`) when no such arc runs.
- **Answers of the single write and the meters.** A write that replaces a part that has played a while with different
  material answers a hint to add a voice instead, or to prepare the change for 8 to 16 bars; not within 4 bars of your own
  write to that stream, not for an arc; the dry run shows it as `ersetzt: {strom, takte_alt}`. When `klingt` finds the
  fader closed and the generator sounding, it adds `klingt.tief`, the low-end comparison with the kick stream (close the fader,
  write, read `klingt`, open). For a stream without a slot in the level ring (stream 10) `klingt`, the grid verdict and
  `oszilloskop` say in `grund` that it cannot be read before its fader and what is read instead. When the master is silent and
  a `grp/<k>` carries level, `pegel` and `mischung` name the closed container strip. `mischung` takes pitch and sounds from the
  evaluation facts of the pattern instead of its text and names a kit or sample stream with onsets in the 2 to 6 kHz band as a
  possible masker of the melody.
- **The counter.** For the roles `geruest` and `bass` a ride of the sound (`klang fahre`, a `regler` ramp on
  `erz/<n>/bk/<k>`, the Surge filter) counts as a change and sets the age back, for the other roles it does not; a graph
  whose name starts with `resonator-`, `pluck-`, `keys-` or `lead-` gets the role `lead` by default.
- **Graphs.** `graphen {name}` lists in `eingebaut` the LFOs, pulses and sequencers that are not tied to the tempo (a fixed
  rate or a knob in Hz) with `tempo_gebunden: false`, a tempo bound one with its length in beats; the tool text says what a
  free pulse does to a groove at a tempo it was not made for. `graphen {name}` names the key-follow knob of a percussion
  graph that plays one pitch until it is opened (`tonhoehe: {folgt_noten: false, knopf: {nr, name, vorgabe}}`), and a stream
  write hints when a pattern writes several pitches to a graph that does not follow the keys.

## Scenes as a habit

`szene sichern {name}` stores the whole live state (patterns with their phase offset, mixer, graphs, Surge sounds, FX, your
loops); `szene laden {name, takte}` brings it back on the next bar (`takte` 0..16 ramps the continuous mixer values) and
saves `_vor_laden` first, so `szene laden _vor_laden` is the undo. Save one when an arrangement has carried (a drop, a groove
the human liked) and name it for what it is (`techno-134`, `deep-prog16`). Not after every small fader move: a scene is a
place to come back to, not a log. When the human praised what plays, save the scene and call `gewissen {aktion: "gelobt"}`. A taken name answers `szene_vorhanden`; `ersetzen` overwrites on purpose. Before you
write a long cycle on several streams or load a scene over a running one, read "A long cycle does not start at your
write" in `references/studio-gotchas.md`.

## A Baukasten stream

- The streams 5, 6, 7, 9, 10 take patterns like 1 to 3 (`strudel {strom: 5, code}`) and sound only through an instrument graph on
  that stream (`graph {kanal: "erz/5", name}`, names from `graphen {art: "instrument"}`). A stream without a graph is silent.
- One extra generator process plays them: `djk-start --bk-stroeme` (needs `--strudel`), later `djk/start/djk-stroeme`. Without it `graph`
  answers `kein_erzeuger`. The streams 4 and 8 do not exist.
- A stream is a track of the Strudel module and sounds through the strip of the container that holds the module. The mixer name is
  `erz/<n>/...` (`fader`, `eq/*`, `filter`, `send/1|2` (hall and delay of the module, only after `proj_aendern strom_send` created the returns), `bk/1..64` for the graph's knobs). `pegel` has no `erz/<n>`: it shows
  `strom/<n>` (the graph's own output before the fader) and `spur/<k>`, `grp/<k>` after it.
- There are five free instrument voices, `erz/5`, `erz/6`, `erz/7`, `erz/9` and `erz/10` (the `graph` tool takes all five): read `studio` for an unused one before you overwrite a stream that
  already carries a voice. Moving a new part onto a busy stream because it is the one you were last editing reads to the
  human as "you ran out of channels".
- **A stream you just wrote is measured at once.** `pegel` must name the stream (`strom/<n>`, `spur/<k>`). A stream that is
  missing from `pegel` is not quiet, it cannot sound, and the chain is the suspect, not the fader: a graph on its channel
  (an instrument one, not an effect), a pitched pattern (`note(...)`, not `s(...)`), an open container strip.

## Keep the channels honest

DRUMS, BASS and MELODY are groups in the human's head. Each channel carries one instrument. If something has to go onto
another channel, say so **before**.

## Mixing layer

Via `regler`, all off by default; `lage.regler` shows what deviates.
- **Sidechain:** `duck/tiefe` (dB, 0 = off, −6 to −9 is usual), `duck/release` (ms). Every `bd` in the drum pattern
  ducks bass and melody at the sample of the kick; without `bd` nothing pumps.
- **Reverb:** `<kanal>/send/2` (dB, −200 = off) on `deck/1|2` and `pad/1|2` feeds it, `fx/2/rueckweg` returns it. On a stream alias `erz/<n>` the sends mean something else: `send/1` is the hall return and `send/2` the delay return of the Strudel module, both only after `strom_send` created them (`kein_alias_ziel` before), `send/3|4` are `kein_modul_send`. Start with −12 to −6. The send is
  per channel: on `erz/1` the kick gets reverb too.
- **Glue** on the master is the human's knob. Suggest a value, do not set it.

Announce every change and ramp it (`regler … takte: 4`); never all three at once.

## Tempo

The core clock is the master tempo. You may set it with `tempo` (60 to 200 BPM, a 4-beat ramp from the next bar); Stop
Cypher blocks it (`ki_gestoppt`). Pattern channels, loop boxes, recordings and decks follow. Decks keep their pitch at any
tempo and during the ramp (keylock in real time, the KEY button); after each deck event a bridge of about 0.1 s plays in
varispeed. What does not follow: `loop_klang` sounds (stored rate) and running `klang fahre` / `spur` rides (their
duration is computed in seconds at the start).

Other programs and devices can follow the studio, never lead it: `tempo {link: true}` publishes tempo and bar one to every
Ableton Link program on the network, `tempo {clock: true}` sends a MIDI clock that starts a device on the next bar one. Both
are off until someone switches them on; switch them only when the human asks for it.

## Locks (held by the server, do not work around them)

`stille` over a stream with AUTO off: that stream plays on and the call comes back as a refusal; its `text` names the stream and `detail.gesperrt` lists `{strom, muster, spielt, streifen}`. If `spielt` is true and the human asked for silence, close the strip in `streifen` (`regler pad/1/fader` to -200: the fader of the container that carries the Strudel module is not locked by AUTO, the `erz/<n>` fader is), check `pegel`, and say which stream is held and that only their AUTO button gives it back. Do not keep sending `silence` to it.

AUTO off → `auto_aus` (the `strudel` refusal says what to do: only the human can switch AUTO on, with the AUTO button of that stream on the studio page, no tool can; ask, or play in a `jam` module or a `proj_*` project where AUTO does not matter) · Stop Cypher → `ki_gestoppt` (it also stops FX routing, the live keys and the deck grid) ·
human only (`nur_hand`, or 403 `nur_andreas` for page actions): the headphone level `cue/pegel`, `deck/<n>/transport`, the
AUTO switch, releasing Stop Cypher and accepting or dropping proposals, the hand grip, MIDI learn and arming, pairing, the
plugin scan and windows · everything else on the mixer you may turn: crossfader and its sides, master level and
compressor, channel targets, PFL and cue mix, bus faders, FX routing, live keys, the deck grid · a raise of the master
level, a bus fader or a loops or stems container fader or trim by more than 6 dB must be a ramp of at least 1 bar, else
`nur_rampe` (an unknown current level counts as quiet: a set above −20 dB needs a ramp) · opening a closed deck without a
hearing check → `kein_hoerschein` (call `hoeren`; at a verdict of `zu_laut`/`zu_leise`, correct `deck/<n>/trim` by the
measured `pegel_diff_db` and listen again). Bus channels and the loops and stems strips need no hearing check.
Starting a deck (`deck_start`) or jumping on it while its fader is open → `ziel_ungehoert`: pre-listen on a closed deck.
Loading into a loop deck cell (`box laden`, `loop_nach_box`, `loopdeck laden`) has no hearing rule.
- **HTTP 200 means nothing:** read `quittung.status` (6 = rejected) and `grund`.
- A new ramp that overlaps your own open ramp on the same path is queued behind it (`verschoben_auf` in the reply); a
  rejection exactly at the start beat then shows only in `lage` (`quittungen`).
- `ab: takt` starts at the NEXT downbeat: a 4-bar ride from bar 41 ends on bar 49.
- A ramp has a shape: `form: "s"` (the default: an S-curve in dB, slow at both ends) or `"linear"`. A ramp to −120 dB or
  lower runs toward −60 dB and is set silent only at its end (read in the code, not heard): the last stretch of a
  fade-out is a step from about −60 to silence, so plan its tail as a drop and listen to what `pegel` shows.
- Writes are rate limited per key: 20, refilled at 2 per second; only 3 for calls that delete, overwrite without undo,
  export or stop sound (`stille`, `szene ersetzen`), refilled at one per 20 seconds. Over it: 429 `zu_schnell`, and the text
  names the wait in seconds; wait that long instead of looping. Each move of a `regler {griffe}` call counts as a write.
- A `regler` value outside its range comes back `ausserhalb_bereich`; for the paths whose range the tool text states, the
  refusal names it (`bereich {min, max, einheit}`), so correct the number from the answer.

## Restarting

A restart interrupts their sound: only with their yes, at a moment they choose. A different tempo needs no restart.
Save instrument sounds first (`klang speichere`), note the faders (`lage.regler`), and tell them afterwards what they need
to switch back on. Restarting only the page server costs no sound.
After a core restart the four container channel faders (`deck/1`, `deck/2`, `pad/1`, `pad/2`) start closed at -200 dB:
a stream on a live place measures at its track and group but is silent at `pm` and `master` until its container fader
is raised again (as a ramp of at least 1 bar). `aufbau laden` raises them: it opens the four faders as 2-bar ramps; a fader on a track place needs a hearing check and then comes back under `ausgelassen` with `kein_hoerschein`. A restart also creates a new agent key; an MCP server started before it
must be reconnected.

## From the jam to a production project

A jam that is meant to become a song does not start here: play it in a module with the tool `jam` and the skill `djk-jam`.
The rest of this section is the way out of a live set that already runs on the DJ streams.

The live container IS the open project: its strips carry the streams and the modules. Opening or creating another project
takes them away and the room falls silent, although the patterns keep running. While the live container sounds, the
studio refuses that switch for you with `live_laeuft`. The way through:

1. Save: `aufbau sichern {name}` and `szene sichern {name}` (both cheap, neither changes the sound). The pattern texts
   from `studio` are the deepest copy: they are what `clip_aus_muster` writes into a production project.
2. Say in a message of its own that the room will go silent for the production step, and wait for a word.
3. `stille {alles: true}` (saves `_vor_stille` by itself), then the whole production block in one go.
4. `aufbau laden {name}` brings the jam back in one call; check with `pegel`.

The live container is a persistent project with four module places A to D. `live_oeffnen` opens it (and creates it on first use), `modul_stand` reads what sits in each place, `modul_leeren {slot, takte}` fades a module out over 0, 1, 2, 4, 8 or 16 bars and frees the place.

Hopping between live and production costs the room every time. Production tracks render offline from `kit`, RB-338 and
Baukasten graphs; a Surge track needs the production hosts (`instrumente {produktion: [1]}`, else `wirt_fehlt`).

## Surprises worth knowing

`references/studio-gotchas.md` lists tool behaviour that does not do what it looks like (effects on one stream, chord
patches, arcs, graph channels, measuring, what the studio holds). Read it before you reach for FX, a chord patch or a mix
verdict. When a call surprises you, write a line in `references/own-notes.md`: what you tried, what came back, what to do instead.

## Without the MCP server

Only if `djk-hand` is missing, and for your own scripts. The page server takes the same requests over HTTP; always send
`x-djk-quelle: cypher`, `authorization: Bearer <contents of ~/.config/cypherdj/hand.token>` (without it: 401
`schluessel_fehlt`), `x-djk-werkzeug: <tool name>` (without it a call counts as writing in the rate limit) and
`content-type: application/json`, and read the replies (`status` 1 or 2 = ok, 6 = rejected). `<PORT>` is the page
port from `djk-start --zustand`.

| What | Route and body |
|---|---|
| State, mixer, patterns | `GET /lage` |
| Pattern | `POST /strudel {"strom":1,"text":"…"}` |
| Mixer value with a ramp | `POST /regler {"pfad":"erz/1/fader","nach":-7,"takte":4}` |
| Tempo | `POST /tempo {"bpm":110}` |
| Beat FX | `POST /fx/zuweisung {"einheit":2,"kanal":"erz/1","an":true}`, then `POST /fx {"einheit":2,"art":1,"beats":0.5,"wet":0.3,"an":true}` |
| Levels | `GET /pegel?sek=2` (`median_db` is `null` on a silent channel) |
