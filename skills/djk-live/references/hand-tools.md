# The hand: every tool in one table, and the habits around them

Read this when you need a tool that `SKILL.md` does not list, or the exact arguments, refusals and side effects of one it does. The pattern fields are in `pattern-fields.md`.

## The hand

| What | Tool |
|---|---|
| Set a pattern (from the next bar) | `strudel {strom: 1 DRUMS · 2 BASS · 3 MELODY, code}`; the streams 5, 6, 7, 9, 10 too, but they sound only through a Baukasten graph (`graph`) and need the extra generator, see `references/modular-stream.md` |
| Read patterns and AUTO | `studio` (or `lage.studio`); `status.taub` lists Strudel fields that do not sound in this studio, with its reason in `status.taub_gruende` (`kein_knopf`, `nur_kit`, `nur_instrument`, `nur_strom_fx` or `kein_weg`; a lower bound, valid once `taub_muster` equals `nr`): do not rely on them |
| Baukasten instrument or effect | `graphen` (read) · `graph {kanal, name}` (`name: ""` takes it off): see `references/modular-stream.md` |
| Drifting voices around the human's drums | `schwarm {aktion: knopf \| start \| setze \| heim \| zurueck \| stopp \| lage, ...}`: see Pattern swarm below |
| Surge sound (BASS, MELODY) | `klang {gruppe: bass\|melodie, aktion: liste\|lade\|setze\|fahre\|zeige\|speichere\|hoere}`, e.g. `fahre parameter:"volume" ziel:-16 sekunden:15 von:-40` |
| Add instruments while running | `instrumente` (`melodie: surge\|fluegel\|plugin`, `bass: surge\|plugin`; `plugin` plays a foreign VST3 or LV2 instrument and takes a `plugin_id` from `plugins {aktion: liste, art: instrument}`; only that host is swapped, the pattern keeps playing from the next bar, say so first; `klang` does not work on a plugin host, its knobs are `plugins param {gruppe, werte}`). `instrumente {produktion: [1\|2]}` starts the Surge hosts a production project needs for freeze, export and loudness; nothing live is touched |
| RB-338 on BASS, Cypher Modular on MELODY | `djk/start/djk-instrumente --bass rb338` / `--melodie baukasten` (swaps only that host). Their knobs go through `klang … param` / `params`; RB-338 names: `Volume`, `Square`, `Cutoff`, `Resonance`, `Env Mod`, `Decay`, `Accent`, `Tune` (0..1). Surge names (`a_filter1_*`) do not apply. A smooth ride: 8 steps per bar |
| Find a track | `bibliothek {text?, camelot?, bpm:"124-130"?, genre?}`, then `laden`, or `vorbereiten` (about a minute) if not yet rendered. `bestand {suche?, max?}` lists the tracks that can be loaded with their key and original BPM: read it before you pick a track for `laden` |
| Sets | `sets` · `set_zeige` · `set_lege` · `set_vorbereiten` · `weiter {set?, energie?, wahl?}` (next set track on a free closed deck) |
| Levels | `pegel {sek 1..10}`: per channel `max_db`, `median_db` |
| Several mixer moves on one bar | `regler {griffe: [{pfad, nach, takte?, ab?, form?}, ...]}` (1 to 8 moves): they land on the same bar line, so a drop of four moves costs one bar and not four. The answer has one entry per move and `gleicher_takt`; a refused move does not stop the others and the call ends as `teilweise` |
| Did anything change lately? | `analyse_live`: its `stillstand` answers `still: true` and one sentence when no pattern, sound (`klang`, scene load) or mixer move was seen for 8 bars at the current tempo; `stroeme` and `mischer` give the bars since each last changed. It reads the DJ streams and the mixer, not the tracks of a jam |
| Sound names of a drum kit | `kits {aktion: "zeige", name}` (or `proj_kits {name}`): the names a pattern may use, with their variants. An unknown name in a pattern is dropped silently, so look before you write |
| Silence the Strudel streams | `stille`, wait ~12 s, then `pegel`. Alone it silences only the Strudel streams (it makes no stream track for a stream that never sounded). For "stop everything" use `stille {alles: true}`: it also ends your automation tracks and ramps (as `abbrechen`), stops running track decks, groove machines, the loop player and the arrangement transport (SEQ decks, jam tracks), and answers `gestoppt`, `nicht_gestoppt` (with the reason) and `master_pegel`. Read `nicht_gestoppt`: a transport the human started stays running, and `transport` can appear under `gestoppt` although nothing was playing. Then check `pegel` |
| Loops, loop player, session grid | `loops` lists the library; `loopdeck`, `session`, `box`, `loop_nach_box` play and arrange them: `references/loop-decks.md` |
| Record into the loop library | `rec {beats 1 · 2 · 4 · 8 · 16 · 32, name, quelle?}` (other lengths at 4/4: `unbekannte_beats`). `quelle` picks the tap: `strom1` (default) DRUMS (`erz/1`) before trim; `strom_summe` DRUMS + BASS + MELODY before trim; `container/1` to `container/4` the strip of place A to D after its fader and FX, before the crossfader (one place alone); `master` the whole mix after the limiter, including running loop player cells. At any fixed tempo, refused while a tempo ramp runs or is queued. The loop appears in `loops` when the take has ended; load it with `loopdeck laden {quelle: {loop: name}}` |
| Groove machines (RB-338, TAKT-16, free box) | `maschine {aktion, platz 1..4, ...}`: read `references/groovebox.md` before the first call (start, change a pattern, mute a track, stop one machine, undo) |
| SEQ deck | `seq {aktion, platz 1..4}`: `stand` and `szenen` read; `anlegen` builds an empty deck, `folge {platz, text}` writes one or more patterns as text (a head line and one line per lane) or, with `name`, reads one back, `modul {platz, slug}` copies a workbench module in, `leeren` removes the deck (no undo), `szene_speichern\|szene_starten\|szene_loeschen {slot 1..8}` keep and recall a mute picture. What you write starts muted and the human brings it in; the deck plays through the strip of its place |
| Tracker | `tracker {aktion}` reads and writes the sections of the open production project as text (`song`, `lesen`, `schreiben`, `abschnitt_*`): the work is production (`djk-production`) |
| Foreign plugins | `plugins {aktion: liste\|zeige\|parameter\|param}`: the index of VST3 and LV2 plugins (`status ok`, `art instrument\|effekt`); an empty list means no scan has run, and the scan is the human's |
| Settings | `einstellungen {aktion: lesen, id?}` reads what the settings page holds: folders, switches, limits, with `quelle`, `gesperrt` and `ausstehend` (which restart a value waits for). `setzen` is refused `nur_mensch` on anything but a plain user entry; read first, do not guess |
| Which input is yours | `geraete_lage` reads the audio and MIDI inputs and their devices. An external input is yours only when its `frei_fuer_cypher` is true; the human releases it, no tool does |
| Voice | `stimme {dateien, stil, name, kanal}` turns WAV phrases into one loop and puts the cut's slice device on stream `erz/5..7` (note n-1 = phrase n); `vox` reads and cuts the words of a vocal file (`transkript` first); `ansage {text}` shows one line over every view |
| Loop becomes a drum sound | `loop_klang {name}` → `s("rec0")` on DRUMS (reloads the kit: do it between phrases; up to 10 s) |
| A chopped break | `graphen {text: "break"}` lists the break chop devices (role drums, text "Break chops: <name>, <n> slices"), e.g. `smp-sr-brk-c-3b2c`: note n-1 = slice n, on a Baukasten stream (`graph`); the DRUMS kit is fixed at studio start, a new `sampler kit` is not heard there. A file break is cut with `sampler neu {quelle: {art: "datei", ref: "<root>/<path>"}, bpm, methode: "anschlag"}` (the `<n> bpm` in a factory file name is read when `bpm` is absent) |
| Fade a pattern layer in or out | `.rein(n)` / `.raus(n)` on the layer: n bars from the bar this pattern starts, applied per note onset (a held pad note does not fade: use a fader ramp for that); send the next pattern without the `.raus` layers |
| Automation over bars | `spur {name, fahrten:[…], ab}` · `spuren` · `spur_stopp`. Machines: `maschine/<place>/muster` (0 = stop) and `maschine/<place>/<unit>/<param>` as targets (`references/groovebox.md`). Prepare and fire: `prepare: true` stores, `spur {name}` plays it on the next phrase. A loop: `schleife_takte` 1..64 plays the moves as one pass again and again until `spur_stopp` (every move inside the pass, a ramp ends at bar n+1 at the latest, no `strom:` target); `aendern: true` changes a running loop of yours from its next pass, never inside the current one (`keine_schleife` on a spur without a loop, the owner-only refusal on his). A hand on a target, AUTO off or Stop Cypher ends your loop |
| Beat FX | `fx_zuweisung {einheit 1\|2\|3, kanal, an}`, then `fx {einheit 1\|2, art, beats, wet, an}`; `beats` 0.25 · 0.5 · 1 · 2 · 3 · 4 · 5 · 6 · 7 · 8 · 9 · 10 · 11 · 12 · 14 · 16, anything else is 400 `beats` (the page offers fewer at 4/4). Unit 3 is no `fx` unit: it is the insert on `fx/3` that carries the remix graph, see `references/studio-gotchas.md`. Never switch wet hard on or off: step it, one `fx` per quarter bar |
| Tempo | `tempo {bpm 60..200}`: a 4-beat ramp from the next bar |
| Tempo for other programs and devices | `tempo {link: true\|false}` switches Ableton Link, `tempo {clock: true\|false}` the MIDI clock output (`bpm` is optional then); `lage` shows `uhr.link {an, teilnehmer}` and `regler.clock`. The studio always leads: a tempo change made in another Link program is overwritten and never reaches the studio. `link_bruecke_fehlt` = the Link program is not running, say so instead of retrying |
| Where a deck is in its track | `lage`, field `abschnitt` of the deck: the section the playhead is in and the bars until the next change (`bis_wechsel_takte`, `danach`); only on a prepared track with sections. `pad {deck, aktion: vorschlaege}` lists the suggested cue places, `pad {deck, aktion: uebernehmen}` puts them into the free pads (set pads stay). Sections are a reading of loudness and bass share per bar, not a listening model: a continuous track can show none, and a band edge can sit a bar or two early |
| Listen behind a closed fader | `hoeren {deck}`: `vergleich.trim_vorschlag_db` is the absolute target for the trim of the strip of that place (`deck/1`, `deck/2`, `pad/1`, `pad/2` for deck 1 to 4), clamped to -9..+9 (`trim_begrenzt` and `trim_hinweis` say when the clamp bit: then the listen was far off, check what you heard before you trust the trim; the trim itself moves -24..+24); `trim_unbekannt` means no suggestion. A pre-listen, not a condition: nothing waits for it |
| Start, stop and jump a deck | `deck_start {deck, ab?, quell_beat?}` starts on the next bar by default, on a closed deck (how you pre-listen) and on an open one · `deck_stopp {deck, ab?}` stops (default: now) · `sprung {deck, ziel \| delta, raster?}` jumps to a source beat or by beats, snapped to the raster, phase kept, on a closed and on an open deck; `raster` is 0 (none), 0.25, 1, 4 (a bar, the default) or 16 (a phrase): where listeners hear it, jump by a bar or a phrase (`raster` 4 or 16) so the cut lands on the grid |
| Stop what you started | `abbrechen` (also stops running `klang fahre` fades) |
| Wait on the clock | `warte {takte 1..64}` (a count from now) or `warte {bis_takt N}` (until bar N begins, counted from 1 as in `lage.uhr`; a bar that has begun answers at once, `schon_da`; at most 128 bars ahead). A stopped clock ends `bis_takt` only at its deadline (`warte_frist`), so look at `lage` when it takes long |

Read `hinweise` in the answer of every `strudel` write: an empty list is clean, a `Strudel:` line means Strudel skipped
something and the pattern plays unchanged there (the usual one is arithmetic with a plain string, see `references/strudel.md`).

## Finding a sound, and reading what is already wired

**Looking for a sound: search first, then build.** Once at the start of a session that builds sounds, `bestand_karte`.
Then `klaenge` for one-shots, loops and your own recordings (`einsatz`: `sofort` plays now, `werkstatt` needs a kit
build or loading, `nur_live` is never loaded), `bibliothek` and `stoebern` for tracks, `anschluss` for tracks that fit
after the running one.

**Read what is already wired before you build.** `graphen` answers a `geladen` block beside the library: the graph already
sitting on each channel (`erz/5, 6, 7, 9, 10` among them), and `graph_plaetze` gives every place with its knobs. One session
found five voices (organ, lead, shaker, conga, guitar) loaded and ready to play: the survey costs one call and saves building
a part that is already there. Getting everything out of what you have starts with knowing what that is (`references/studio-gotchas.md`,
"Reading what the studio holds").

## What the human sees

The Strudel place has a large view that shows the editor of every stream with a state word (`PLAYING`, `SILENT`, `CHANGED`
for unsent text, `ERROR`). What you send with `strudel` shows there as `pattern <n> by <who> · since bar <m>` (the human's
own text as "you"): they see which stream you touched and when it lands. This is read from the page code, not seen on a screen.

## Steering the journey by voice

The human talks about the evening ahead of time. One sentence that asks for the next track ("next one", "a bit more energy",
"take that one next") is one `weiter` call: `energie: heben|senken` for more or less energy, `wahl` for a named track, `set`
once per evening. It needs a prepared set (`set_vorbereiten` before the evening).

- Say the one-sentence field of the answer back (the field named after the owner), in the studio voice if it runs. The track runs on a closed deck; the human
  brings it in with his own hand unless they ask you to; then open the strip as a ramp.
- A refusal is one sentence with the way out. `kein_anschluss`: offer `wahl` or a wider `fenster`. `kein_freies_deck`: wait
  until the human takes a deck out.
- Everything else he says about the journey stays conversation, not a tool call. The stop key stays the stop.

## Pattern swarm

`schwarm` lets a few voices drift around the human's groove. Each voice holds a 16-step bar. Every generation (`takte` bars, default 4)
it makes at most one small move by three rules: do not strike where the others strike, keep the distance to the leader hits that its
home pattern has, stay near home. A hit that arrived in this generation plays softer until the next one. The rhythm wanders; the tones
stay fixed unless the swarm has a `tonart` and a voice a `tonweite` (see Wandering tones below).

**The two knobs.** `schwarm {aktion: knopf, menge: 0.4, weite: 0.4}` is the quickest way and moves the same knobs the human has in the
SWARM row. With no swarm running, `menge` above 0.05 starts four percussion voices on a free stream by itself; they never strike on
the kick and only fill free steps, so it needs no `schritte`, no `heim` and no free stream of your choosing. `menge` 0 is silent (after
32 bars the swarm ends), `weite` below 0.15 brings the voices home. The answer's `hinweis` says why nothing sounds. When the human has
the knob in his hand, leave it there.

**Start it over the human's groove.**

1. `schritte` first: read which stream holds their drums and where the kick strikes. That stream is the `fuehrer`; the swarm never
   writes to it.
2. Take free streams that you own (AUTO on, no pattern the human cares about) and give each voice a `heim` of 16 characters, `x` for a
   hit: `schwarm {aktion: start, fuehrer: 1, takte: 4, stimmen: [{name: "hat", strom: 5, heim: "..x...x...x...x.", note: "c3"}, {name: "rim", strom: 6, heim: "....x.......x...", unruhe: 2}]}`.
   A voice needs `note` (one tone for every hit) or `toene` (one per home hit); for wandering tones they must be note names or MIDI numbers. Voices and instruments of those streams must already
   sound (`graph`, `klang`): read `pegel` after the start.
3. `lage` shows what plays: per voice `raster`, `heim`, `fern` (moved hits from home) and `neu` (the steps that arrived this
   generation), and `naechste_in_takten`.

**Steer it by the human's word.**

- "more" or "less" is `setze {stimme, dichte}` (hits per bar); "calmer" or "busier" is `unruhe` (0 still, up to 3) or `unruhe_alle`;
  "closer to what it was" or "freer" is `ferne`. These apply from the next generation: say so, and do not call again to hurry it.
- "keep that" is `heim`: what plays now becomes the new home, so the flock stays there. "Back" or "that was better a while ago" is
  `zurueck {generation}` with a number from `verlauf` (the last 32 generations are kept).
- When they change their drums, the flock re-forms by itself within a generation or two; `lage.fuehrer` shows the leader it read.
  A silent leader (`fuehrer.still`) is not an error, the voices then only keep clear of each other.
- `stopp` ends the swarm and leaves the streams with their last pattern; `stille` stops the swarm first and then silences. A stream the
  human writes to is let go (`losgelassen`), one with AUTO off pauses (`pausiert`): do not write over either.

**Wandering tones.** Give the swarm a `tonart` (`"F:minor"`, `"C:major"`) and a voice a `tonweite` (scale degrees it may wander from its
home line, 2 to 3 is usual). Then every generation at most one tone of that voice moves by one scale degree: chord tones on strong
steps, no seconds or tritones against the other wandering voice, no unison, no wide leaps. Rhythm and tones are independent. The tones
then play as MIDI numbers and `lage` shows them per voice as `toene`. `tonvorrat` (a closed set of degrees, for a bass) narrows where a
voice may go; `setze {stimme, tonweite}` changes it later (0 freezes the tones again). A refused key says `tonart_ungueltig`.

`schwarm {aktion: start, fuehrer: 1, tonart: "F:minor", stimmen: [{name: "melodie", strom: 10, heim: "x.x.x.x.x.x.x.x.", toene: ["f3", "ab3", "c4", "ab3", "f3", "ab3", "c4", "eb4"], unruhe: 0, tonweite: 3}, {name: "bass", strom: 9, heim: "..x...x..x....x.", note: "f1", meidet_fuehrer: true, tonweite: 2}]}`

**Rules from listening tests (2026-12-19).** The human found wandering drums, conga and bass good. A melody whose rhythm wandered
sounded bad to them; the same melody with the rhythm frozen and the tones wandering fitted. So the melody default is `unruhe: 0` with
`tonweite` 2 to 3: the rhythm stays exactly as written, only the tones move. A bass under a kick gets `meidet_fuehrer: true`, so it
never strikes on a leader step, and a bass (`meidet_fuehrer` or `tonvorrat`) keeps the root on the first hit of the bar: it never drifts
away from degree 0. Refusals name the way out: `schwarm_laeuft` (stopp first, or setze), `auto_aus` (names the stream),
`strom_ist_fuehrer`, `raster_ungueltig`, `taktart_nicht_4_4`, `tonart_ungueltig`.

## Channel behaviour

`verhalten` is a layer over the patterns of the Strudel streams: the pattern of a stream stays the **base** (the human's text or yours) and the layer
writes it back as `(<base>).late(<cycles>)`, a small shift in time. The streams drift against each other and lock in again, and the groove stays the
same groove. It is a layer, not a rewrite: whoever writes to a stream after that makes the new text the new base, and the layer shifts that.

**Roles** (`setze {strom, rolle}` or `{stroeme: [{strom, rolle}]}` to set several at once):

- `anker`: holds the grid, the others are pulled to it. The kick stream is the anchor; read `schritte` to find it.
- `folgt`: follows the anchors and the other followers, as tightly as `kopplung` says. Hats, rims and percussion are followers.
- `frei`: drifts on its own by `eigensinn` (0 to 1, default 0.6) and does not lock in.
- `aus`: the stream is left alone (the default).

**The knob.** `kopplung` 0 to 1 (default 1) is the one knob for all followers: at 1 they lock to the anchors, turned down they fall apart
by their `eigensinn`. With the default 1 setting roles changes nothing you can hear; the groove loosens when `kopplung` goes down. The knob is
scaled to each stream's `eigensinn`, so the zones are the same at any `eigensinn` from 0.3 up: up to 0.5 the voices keep jumping (0.4 to 0.5
is a loose, living loop), from 0.55 to 0.85 they come to rest one by one, from 0.9 a locked groove stays on the grid. Locking from a loose
start takes a few bars after the knob is up, and from a loose start only 1 is sure (at 0.9 a voice can stay a step off in up to 3 loops of 10).
`ritt {ziel, takte}` rides the knob over 1 to 64 bars: lock in over an intro (from 0, `ritt {ziel: 1, takte: 16}` 16 bars before the drop),
fall apart over an outro (`ritt ziel 0`). A ride up to 0.9 or more has the knob at its target after half its bars and holds it while the
voices find the grid; every other ride is linear over all its bars. A `setze` with a `kopplung` cancels a running ride. See `djk-craft`
`arrangement.md` A24.

**On and off, always.** `an` is a switch per stream (`setze {strom, an}`) and one main switch (`setze {an}` without `strom`). Off plays the
original: the base is written back once and every setting stays (role, `eigensinn`, `kopplung`); on again continues from them. The main switch
off does the same for every stream and leaves the per-stream switches as they were. `stopp` is the main switch off with the bases written back.
Say it to the human in one sentence when you switch it off: "the original plays again".

**Unrest on the grid, never free shifts.** The shift is a whole 16th step (at most two either way) plus a tiny micro part of at most 1/8 step.
Listening tests (2026-12-19): free shifts up to half a beat sounded like a mistake; whole 16th steps were liked. So never ask for more drift than
the grid offers, and let the human turn `kopplung` instead of making a stream wander further.

**Rules.** `setze` and `ritt` apply from the next bar: say so and do not call again to hurry them. A stream with AUTO off pauses, one the
human writes to gets that text as its new base, and `stille`, `abbrechen` and Stop Cypher stop the layer. `lage` shows `an`, `kopplung`, the
ride (`ritt` with `takte_rest`), and per stream `rolle`, `stufe`, `mikro`, `zustand` (`aus`, `anker`, `laeuft`, `gekoppelt`, `pausiert`) and the
`basis`. Refusals name the way out: `strom_im_schwarm` (stop the swarm or pick another stream), `ki_gestoppt` (the layer writes as Cypher),
`taktart_nicht_4_4`, `nicht_umhuellbar` (write the pattern as one expression, so that it can be shifted), `aktion` (names the field).
A melody of one bar that drifts through the half beat can jump by a whole beat: keep melodies as `aus`, or keep `kopplung` at 0.9 or above.

## Dub throws

A throw is a send that is open only for one hit. The send rows are `<strip>/send/1..4` (dB, 0 = fully open, -200 = off) on the places
(`deck/1|2`, `pad/1|2`, `place/5..8`), the loop player (`loops/1`) and the busses (`bus/1..4`); `send/3` and `send/4` feed `fx/3` and
`fx/4`, the returns that take a Cypher Modular effect graph. For a dub return: `graph` on `fx/3` with `fx-tape-dub` (or
`fx-shift-echo`), its Mix at 100 % (Tape Dub knob 7, Shift Echo knob 4), then `fx/3/rueckweg` to taste.

- **Agent:** open on the beat (`regler {pfad: "deck/1/send/3", nach: 0, ab: "schlag"}`), close on the bar line
  (`regler {pfad: "deck/1/send/3", nach: -200, ab: "takt"}`). A phrase-long throw: `ab: "takt"` to open, `takte` to ramp it shut.
  One call for a short hit: `regler {pfad: "deck/1/send/3", nach: 0, hold_beats: 1}` (opens, holds, returns to the old value; on a
  row whose value the server does not know yet it refuses: set it once, `nach: -200`). While the human holds that row on a key the
  call is refused too (`hold_beats`): wait for his release.
  On a stream alias `erz/<n>` the module's `send/1|2` are hall and delay; `send/3|4` are not there: throw on the strip of its place.
- **Human:** in the CONTROLLERS window pick the LPD8 or the Launch Control 3, click a free pad or button and give it the target
  `Throw <place> into send <n> (held)` (view DJ or LIVE, module `Send throws`): the send is fully open while the key is held and
  returns to where it was on release (also when the controller is pulled). Only this tile way works; the LEARN text field refuses the
  target. S8, APC20, Maschine MK2 and Launchkey cannot learn it, they have built-in throw keys, held = into the echo return, SHIFT =
  spring: S8 FILTER key of channel A to D and the 4th key above a screen (shown place); APC20 DJ console CLIP STOP of column 1 to 6
  (A to F); MK2 SCENE (machine in front); Launchkey in DAW mode the two buttons right of the pads (upper echo, lower spring, machine
  in front). They go through the dub desk (`POST /controller/desk/hold`), which puts the echo on FX4 and the spring on FX3 when free.
  On the S8, FX ON is the other held throw: held longer than 0.35 s the beat FX unit sounds only while held, on every channel
  assigned to it.
- **One knob instead of a send:** `fx-tape-dub` as an insert has Send (knob 3): closed, nothing new goes onto the tape while the
  echoes go on; opening it for a hit throws that hit.

## Mixing layer

Via `regler`, all off by default; `lage.regler` shows what deviates.
- **Sidechain:** `duck/tiefe` (dB, 0 = off, −6 to −9 is usual), `duck/release` (ms). Every `bd` in the drum pattern
  ducks bass and melody at the sample of the kick; without `bd` nothing pumps.
- **Reverb:** `<kanal>/send/2` (dB, −200 = off) on `deck/1|2` and `pad/1|2` feeds it, `fx/2/rueckweg` returns it. On a stream alias `erz/<n>` the sends mean something else: `send/1` is the hall return and `send/2` the delay return of the Strudel module, both only after `strom_send` created them (`kein_alias_ziel` before), `send/3|4` are `kein_modul_send`. Start with −12 to −6. The send is
  per channel: on `erz/1` the kick gets reverb too.
- **Colour FX per channel:** `<kanal>/color/art` picks the COLOR knob's effect of that channel (filter, space, dub echo, sweep, noise, crush; `-1` follows the global type), so a dub echo on one channel leaves the others as they are. `ueberblick` lists the channels that have their own.
- **Glue** on the master is the human's knob. Suggest a value, do not set it.

Announce every change and ramp it (`regler … takte: 4`); never all three at once.

## Tempo for other programs and devices

Other programs and devices can follow the studio, never lead it: `tempo {link: true}` publishes tempo and bar one to every
Ableton Link program on the network, `tempo {clock: true}` sends a MIDI clock that starts a device on the next bar one. Both
are off until someone switches them on; switch them only when the human asks for it.
