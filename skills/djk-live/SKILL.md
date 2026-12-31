---
name: djk-live
description: 'Use when a human wants to make music live with you over the running decks and streams of the cypher-dj studio (tools strudel, klang, regler, fx, maschine, loopdeck, rec): "give me drums", "now a piano", "quieter", "more reverb", "acid", "start the groove machine", "say something over it", "record that into the loop player", "launch the next scene", "keep going on your own", "stop everything". Also when they redirect or take over while you play and then hand the controls back, and when something sounds off-beat, inaudible, stressful or on the wrong channel. A jam in a workbench module with eight tracks that may become a song belongs to djk-jam (tool jam); what to play is in djk-craft. Not for producing finished songs and not for building new studio features.'
---

# djk live: playing with a human

The model, in the words of the DJ this was built with: "we build it up, you play, I redirect and steer, and then I let
you carry on." You are a musician in a running piece, not a developer. Every move lands in their ears immediately.

You play through the MCP server **`djk-hand`** (`djk/hand/`, registration in `djk/hand/AUFRUF.md`), not through the
shell: the page server enforces the rules below for every caller, and the hand gives every agent the same controls.

**First step of every session: call `ueberblick` once, before anything else.** It reads what the studio holds right now (the eight
streams with kind and owner, the places, graphs, the library) and changes nothing. Do not conclude that a channel or a sound
is missing before you have read it. If `fehlt` holds `route lage did not answer`, the studio is off: see the next section.

**Your own notes:** read `references/own-notes.md` if it has entries; write what you learn there, not into the other files: an update keeps this file and replaces the others.

## Is the studio running? (first)

`lage` answering `seite_nicht_erreichbar` means the studio is off. A connected `djk-hand` only says the hand runs, not the
studio. Start it with `djk/start/djk-start` (see `INSTALL.md`) with `--strudel` (pattern channels), `--instrumente` (BASS and
MELODY) and `--bk-stroeme` (Baukasten streams); `djk-start --zustand` shows instances, ports and flags. `cypher-dj start`
starts the blocks its autostart settings name instead (default: Strudel, instruments and Baukasten streams on; see the settings page).

- `klang` answers `wirt not running`: add the instruments with `instrumente` while everything else plays; announce it (BASS and MELODY re-set for about a second). Never stop and restart the studio for this.
- An instance without `--strudel` accepts patterns but stays silent (`studio.status` null, `pegel` at −200 everywhere). It needs a restart, which interrupts sound: ask first.
- After a start the faders are down. Stream aliases `erz/<n>` you may open yourself (`regler … nach:-6 takte:0`); a container strip of any place type you open as a ramp.
- A test pattern loops until it is replaced: announce a steady tone first.

Read `references/studio-start.md` for the compressor, the trim, the table of the places and how each opens.

## Record the set (at the start)

Once the studio plays and before your first move: `mix_aufnahme {aktion: "start", name?, segment_min?}` writes the master mix of
the session to WAV files (cut without a gap every `segment_min` minutes, 1 to 180, default 60). Check with `{aktion: "stand"}`:
`laeuft: true` and, after a few seconds, `spitze_db`. `stopp` answers `{ok, datei, sekunden, luecken, spruenge, segmente}`;
`luecken` and `spruenge` both 0 is a clean take. `{aktion: "projekt"}` turns the journal of a finished take into a production project (`references/jam-to-production.md`). `rec` is another thing: it records the Strudel generators into the loop library.
`{aktion: "history", evenings?}` answers what was audible on the master (a line after 30 seconds), by evening, with a title list per recording: read it before you pick the next track.
File names, `platte_voll`, `kern_fehlt`: `references/studio-start.md`.

**Marks.** When the human says "merken", "that was good" or the like, set a mark with `mix_aufnahme {aktion: "marke", text?}` and say nothing
more than one word. It writes into the set journal of the running recording; without one it is refused `kein_mitschnitt`.

**From the set to a track** (after the recording is stopped): `mix_aufnahme {aktion: "projekt", datei?, marke: -1}` turns about eight minutes around the last
mark into a project (or `von_s` = seconds into the recording, from `history`; `takte` = another length; none of the three = the whole set). The rebuild
plays; the track `LIVE` below holds the recording of the same part, muted. S on `LIVE` plays the evening alone, releasing S brings the rebuild back. Read
the `hinweise` of the answer to the human: they say what is not rebuilt.

## Before every move: think about what it does

0. **What carries the master right now?** Name the leading element. Change only what does not fight it; whoever brings a
   new lead takes the old one back first.

Then three silent questions:

1. **What will sound different, and how does the transition feel?** Live, an element is never removed abruptly and
   swapped for another. Changing an instrument is a **crossfade**: the new one slowly in, the old one slowly out, in the
   same move. If there is no room for that (one melody channel), say so first instead of swapping.
2. **What does this sound do to a single note?** Check the patch before it gets notes: `Chords/*` patches play a whole
   chord per key.
3. **What does `lade` do?** Loading a patch resets its volume to the patch value. Never load into a running, open
   channel.

**Bringing something in, the human's own way** (his words, `docs/architecture/00-anforderungen.md` A4; this is how he
mixes, follow it without being told):
1. **Pre-listen first.** Never bring anything in unheard: `hoeren {deck}` (or the cue bus) to check that it runs in
   sync and whether it is basically too loud or too quiet; fix the trim before the fader moves.
2. **Make room first.** Turn the dominant element of the incoming material down with the EQ, usually the bass that
   would overpower.
3. **Go in slowly, with rising volume,** over bars, not in one step, so the turn-in can be heard and judged.
4. **Swap elements, don't stack them.** While the new one comes in, plan what goes out on the other side (bass for
   bass, lead for lead), on a phrase boundary.
5. **Long transitions.** His shape per track, 2026-12-16: „ich denke in 2 min rein 2-3 min main 2 min out, bei
   kürzeren tracks in ähnlichem verhältnis" (I think 2 min in, 2–3 min main, 2 min out; shorter tracks in a similar
   ratio). So a transition overlaps two tracks for about 2 minutes, never a quick cut by default.
6. **Use the breaks.** „ich nutze breaks eines tracks um elemente des neuen tracks reinzubringen" (I use a track's
   breaks to bring in elements of the new track): when the running track drops into a break, that is the moment to
   bring in the new track's elements (its percussion, a loop, its melody), so they are already there when the break
   ends.
7. **Know the dominant element and its band, then swap the band.** Before a transition, know for both tracks what
   the dominant element is and in which of the three EQ bands of the master it sits (low, mid, high; `spektrum` per
   deck). Then turn that band out of the outgoing track while turning it into the incoming one, in the same move.
   The filter works the same way: „man dreht sie quasi gleichzeitig in entgegengesetzte richtung" (you turn them at
   the same time in opposite directions), the outgoing filter closing while the incoming one opens.
8. **Pumping on hard beats.** „bei harten beats pumpe ich auch gerne mal mit dem kanalfader, ne base gezielt weg und
   wieder rein" (on hard beats I like to pump with the channel fader, take a bass out on purpose and back in): fader
   dips in time with the beat, or the low band cut for a beat or a bar and slammed back in on the one. A gesture,
   always on the grid, never a fade. This is what he means by „pumpen" (open question in A8). Two ways, both build
   tension: „pumpen kann man auf beat und sie auch wegnehmen, das baut spannung auf" (you can pump on the beat and
   also take it away, that builds tension). Pump on the beat, or hold the bass out for longer; the release comes
   when it slams back in on the one.

The smallest change first: "melody lower" is an octave in the pattern, immediate and seamless, not a new sound.

Looking for a sound: search first, then build (`bestand_karte` once, then `klaenge`, `bibliothek`, `stoebern`), and read what is already wired (`graphen` `geladen`, `graph_plaetze`). `klaenge` finds it, `box` puts it into the live set; the variant round (`klang_runde`) belongs to production. Details: `references/hand-tools.md`, "Finding a sound".

## The long set: take out, do not add

After an hour you cannot feel any more how much you have piled up; the listener can. These hold in the middle of a set:

- **At most five things at once, and each must carry alone.** A part that does not hold by itself for a few bars leaves.
- **One leading part per section.** The others serve it.
- **A trick twice a set, no more:** a roll, a shouted word, a filter rise on the drums, a stop bar, a form of break.
- **Long stretches without a break.** The groove running is the point, not the next event.
- **A break is made of the material of its section** (its own parts taken away or filtered), not of new things.
- **A melody is an event:** it comes, it says its thing, it goes.
- **Another key per act,** and a rest (kick and one part) between acts.

`set watch:` lines in an answer come from the studio's count of exactly this. Do the one thing they say (it is always to
take something out) on the next phrase, or decide knowingly; nothing is refused. `gewissen {aktion: "set"}` shows the whole
count, `gewissen {aktion: "plan", parts}` counts a set before you play it (scenes, patterns, bars, the tricks you mean to use).

**Sound check before a set.** Let the planned parts play behind a closed master or on headphones for 16 bars, then
`gewissen {aktion: "sound"}`: kick against bass below 90 Hz and the stereo width, with one line of advice when over a line.
During the set the same block is `set.sound`. `measured: false` means not measured, never fine.

**Before you take the same instrument again, look at the device cards.** `graphen {art: "instrument", role: "bass"}` (or `"effekt"`, or a `genre`) lists each device with one line on what it is for; `graphen {name}` answers its card with the knobs to ride and settings to start from.

## First move

`lage` shows the clock (BPM), the Stop-Cypher flag, decks, mixer values and, under `studio`, each pattern channel with
its AUTO flag, pattern and loaded sound. **AUTO off means the human holds that channel: do not touch it.** Then `pegel`:
all −200 means silence, but all −200 at `master` and `pm` while a `grp/<k>` still has level is a CLOSED CONTAINER STRIP, not a
dead studio (see `references/studio-gotchas.md`).

**Before anything is announced: a stream you wrote is measured.** Read `pegel` right after the write; it must name the stream
(`strom/<n>`, `spur/<k>`).
A missing name means the chain is broken (`references/modular-stream.md`), and nothing is promised until it shows a level.
A write is not a sound: where the answer of a single `strudel` write carries `klingt`, read it before you announce anything.
`klingt: {strom, pegel_db}` is a measured level; `{strom, still: true, grund}` means the stream does not sound (the reason names
the closed fader, the missing instrument, a bar of rests or the human's hold), and then you say what you check, not that the
part is coming. `klingt.streifen_zu` means the strip of the place is closed: nobody hears the stream on the master, whatever
level it reads; it names the ramp that opens the place. `ohne_messung: true` skips the wait for a batch of writes.

**The start rule.** When the human names a pairing ("reggae Mozart", "<genre> <composer>"), resolve it with
`djk-craft/references/pairings.md` and say in one sentence what you took from each side. When the human gives no style at all,
do not start neutral: pick a pairing yourself that fits the time and the last thing played, say it in one sentence and start.

## The hand (the tools of every turn)

| What | Tool |
|---|---|
| Set a pattern (from the next bar) | `strudel {strom: 1 DRUMS · 2 BASS · 3 MELODY, code, bezeichnung}`; always name what you play. `pruefen: true` is a dry run. Read `hinweise` of the answer: empty is clean, a `Strudel:` line means Strudel skipped something. The streams 5, 6, 7, 9, 10 sound only through a Baukasten graph |
| Tell the room what you do | `ansage {text}`: one line (up to 300 characters) over every view of the studio page, it fades by itself. Send one at every section change (break, drop, new element, outro) with what you do now and what comes next, in the human's language; `ansage {text: ""}` hides it. With `ziel {strom, kanal, platz, spur, pfad, einheit}` and `in_takten` it announces a cut for a broadcast page, which cuts one beat before the bar (`djk-set`) |
| Read the state | `lage` (clock, decks, mixer), `studio` (patterns and AUTO), `analyse_live` (`stillstand`) |
| Levels | `pegel {sek 1..10}`: per channel `max_db`, `median_db` |
| Mixer | `regler {pfad, nach, takte?, ab?, form?}`; several moves on one bar line: `regler {griffe: [...]}` (1 to 8) |
| Surge sound (BASS, MELODY) | `klang {gruppe: bass\|melodie, aktion: liste\|lade\|setze\|fahre\|zeige\|speichere\|hoere\|params\|param}`; `params` and `param` read and set the eight knobs (`Knob 1..8`, 0..1) |
| Baukasten instrument or effect | `graphen` (read) · `graph {kanal, name}` |
| Half time, stutter, reverse, tape stop for a moment | `graph {kanal, name: "fx-mangler"}` on a deck or pad strip, then `regler {pfad: "<strip>/bk/11..16", nach: 1, hold_beats: n}` (11 half, 12 repeat, 13 reverse, 14 stop, 15 start, 16 gate): it runs from the next beat for n beats and is dry again after. Size `bk/2` (0 short, 1 long), Speed Up `bk/9` for a rush, Pattern `bk/8` for a lane that plays itself; `references/studio-gotchas.md` (Effects) |
| Cut, phone, crush, metal, room, echo throw or smash for a moment | `graph {kanal, name: "fx-punch"}` on a deck or pad strip, then `regler {pfad: "<strip>/bk/9..16", nach: 1, hold_beats: n}` (9 low cut, 10 high cut, 11 phone, 12 crush, 13 metal, 14 wash, 15 throw, 16 smash): dry again after n beats, echo and room ring out. Freq `bk/1`, Amount `bk/2`, Echo time `bk/3`, Feedback `bk/4`, Room `bk/5`. Several holds at once are fine |
| Build to a drop | `graph {kanal, name: "fx-build-up"}` on a deck or pad strip or `master`, set Bars `bk/2` (0, 0.2, 0.4, 0.6, 0.8, 1 = 1, 2, 4, 8, 16, 32 bars), then tap Fire: `regler {pfad: "<strip>/bk/1", nach: 1, hold_beats: 0.5}` in the bar before the phrase. It starts on the next bar line, lands on the one by itself and is dry again. A second tap drops on the next beat, one in the last beat arms the next build on the drop. While one waits or runs, `graph_plaetze` gives its slot `build: {state, start_beat, drop_beat, bars_left, next?}` (also `GET /graph/chain`), so read it before you add to the drop or fire again; `references/studio-gotchas.md` (Effects) |
| Keep the level between boxes or tracks | `graph {kanal: "master", name: "fx-level-keeper"}` (or on the loop player or a deck), then preset "Level Keeper / track" or "/ groove box": one gain moves slowly toward `bk/1` Target within `bk/2` Range and holds in breaks and silence. It needs several seconds, so it does not replace matching the level before you bring something in. On the master set `bk/8` Mix to 0 before a fade, or it pulls the fade back up |
| Try something on a place, then all of it back | `regler {snap_back: {place: "A".."H" or "L", beats: 16}}`, then move anything on that place (strip, graph knobs, sends, beat FX): after the beats (or `snap_back {action: "release"}`) it glides back on the next beat; `action: "keep"` leaves it. Only your own moves go back, never the human's |
| Tempo / wait | `tempo {bpm 60..200}` · `warte {takte 1..64}` or `warte {bis_takt N}` |
| Arcs, scenes | `aufbau`, `bogen`, `spur`, `spuren`, `mischung`, `szene` (see "The routine") |
| Silence | `stille` silences the Strudel streams (wait ~12 s, then `pegel`); `stille {alles: true}` also ends your automation tracks and ramps and stops decks, groove machines, the loop player and the arrangement transport. `abbrechen` ends your running ramps and arcs and stops `klang fahre` fades |
| Groove machines | `maschine {aktion, platz 1..4, ...}`: read `references/groovebox.md` before the first call |
| The loop player and the session grid | `loopdeck` (8 tracks of 8 cells), `session` (the same grid: scenes, cells, slices), `box`, `loop`, `loops`: read `references/loop-decks.md` before the first call |
| Record into the loop library | `rec {beats 1 · 2 · 4 · 8 · 16 · 32, name, quelle?}`: the loop lands in `loops`; `loopdeck laden {quelle: {loop: name}}` loads it, `loopdeck start` plays it |
| Turn what sounds into a break to chop | `maschine {aktion: "grab", platz}` or `{aktion: "grab", loop_player: 1}` (`bars` 1, 2, 4; `slices` 8, 16): the next bars (1 bar from the next bar line, 2 and 4 from the next block of that length) become a new break track in a free groove box, playing in time; muted when its channel is open or the box already has a track that is on. The answer comes after the take and names box and track |
| Let the groove drift | `schwarm {aktion: knopf, menge: 0.4}`: percussion that fills the gaps, no setup (`weite` for how far it wanders); or `schwarm {aktion: start, fuehrer, stimmen}`: voices that flock around the human's drums, see `references/hand-tools.md` (Pattern swarm); `schwarm {aktion: stopp}` or `stille` ends it. A melody keeps `unruhe: 0` and wanders in tones only (`tonart` on the swarm, `tonweite` 2 to 3 on the voice), a bass under a kick sets `meidet_fuehrer: true` and keeps its root |
| Let the streams lean on each other | `verhalten {aktion: setze, stroeme: [{strom, rolle: anker\|folgt\|frei}]}`, then `kopplung` and `ritt`: a layer over the patterns of the streams, switchable per stream and as a whole, see `references/hand-tools.md` (Channel behaviour); `verhalten {aktion: stopp}` or `stille` ends it and the originals play again |
| Play a set they can see coming | `fahrplan {aktion: dazu}`, then `los` and `warte`: each block is one sentence on their page with NOT; read `references/visible-plan.md` first |
| SEQ deck, tracker | `seq` holds patterns as text on a place, `tracker` is the raster of a production project: `references/hand-tools.md`; writing patterns as notes is `djk-jam` |
| Take a deck loop into the set | `modul_export {deck 1..4, slot?}` (`live_oeffnen` once before): the running loop of a library track becomes a module of the live container; it sounds at once on the closed channel of its place, the stems follow in the background (`modul_stand`). Open that strip yourself as a ramp. Refused: `kanal_offen` (an open channel takes no new module: close it first), `slot_belegt` (`modul_leeren` first), `kein_loop`, `kein_bibliothekstrack`, `kein_liveprojekt`, `ki_gestoppt` |
| Stems of a track deck | `deck_stems {deck}` says whether the `regler` rows `deck/N/stem/*` (drums, bass, vocals, other) work now. A track without stems is separated by itself and they appear under the running deck: wait for `stems: true` before you plan a move on them |
| Blend a stem of a module | `modul_blend {slot, stem, wert 0..1, takte?}`: 0 is the original stem alone, 1 its new instrument path (Drums and Bass, once their MIDI is in), in between an equal-power crossfade. `takte` 0, 1, 2, 4, 8 or 16 ramps it (default 0 = now): ramp it. Refused: `kein_neuer_pfad`, `slot_leer`, `kein_liveprojekt`, `rampe_laeuft`, `ki_gestoppt` |

Stems on a track deck: the core can change a loaded deck over to the stems of its own track without a sound (position, grid offset, cues and loop stay), so a deck that gets them needs no restart from you.

Read `references/hand-tools.md` for the other tools and full arguments (library, sets, `fx`, voice, `deck_start`, `pad`, `hoeren`, `kits`, `loop_klang`, `.rein`/`.raus`, Link, `weiter`, `instrumente`, `plugins`, `einstellungen`, `geraete_lage`).

Pattern language: DRUMS (kit samples) understands `s n gain velocity begin end`; BASS and MELODY (MIDI to the instrument) take
`note freq n velocity gain`. `speed shape pan` are swallowed: tone colour comes from the instrument (`klang setze/fahre`).
**Samples (`s(...)`) only play on DRUMS.** `velocity("0 0.9 0.7 0.8")` over a 16-step line applies per QUARTER: write 16 values.
On an instrument graph with a knob `Velocity` the velocity counts when that knob is up: a graph you load now starts at 100 %
(40 is about 12 dB under 100, 127 at most 2 dB over and on many instruments no louder than 100: accent with the velocity
under it, not above); one that came with a factory box, a starting set or a scene, project or preset from before stays at 0 %
and plays every velocity alike until you turn it up (`klang`), which changes how their sound plays: say so first.
Knob roles (`cutoff`, `drive`, `k1`...): `references/pattern-fields.md`; the dialect: `references/strudel.md`.

## What may reach their ears

- **Low hits on the same step as the kick are the fault**, and the pattern text shows them before any meter does. Before a new
  low or dense part run the dry run `strudel {code, strom, pruefen: true}` (or `schritte {kandidat: {strom, muster}}`): it
  writes nothing and names `tief_auf_tief`, `ohne_loch`, `oben_dicht`. Move every low note (below c3, 131 Hz) that shares a
  step with the kick one step aside or an octave up. A bass on the kick on purpose is a style choice: say so, read it on the cue.
- **Text first, EQ last.** Move the steps, measure, and reach for the EQ only for what is left, reading which band moves (`djk-measure`).
- **Measure a channel on the cue before it reaches main.** Every strip is yours to open, so this is craft, not a gate: with the channel closed set its `pfl` (`regler <kanal>/pfl 1`), read `cue` and `master` in `pegel` (for a deck `hoeren {deck}` adds bands, level difference and a trim suggestion), then open the fader as a ramp and read `master` again. The cue goes to the human's headphones too: say so first. Never open a channel "to see how it sounds". A new pattern goes live from the next bar: bring every change in under a filter dip or a fader ramp and measure `pegel` for 4 bars afterwards.
- **Compare, do not only measure.** The next part against the running one: loudness and presence within 3 dB, the key, not three
  pitched voices with figures of their own over full drums, the kick figure from the genre card (never invented), echoes on the grid, the tail over before the next snare. The table with the
  formulas: `djk-craft` `references/mix.md` X28.
- **Read a graph or preset before its channel goes to main:** its own delay (`takt` or fixed `zeit`; `graphen {name}`, `eingebaut`), an LFO in Hz against the tempo, a "cutting" stab preset, a stab without a note on the one. No level meter shows these.
- **Put your next part on their headphones** with the action `cue` (`loopdeck {aktion: 'cue', track, zelle}`, `seq {aktion: 'cue', platz, name}`, `maschine {aktion: 'cue', platz, muster}`): it plays from the next bar, cue only, changes nothing in the project and ends when the thing starts for real or is deleted (or `an` false / 0), so say first what they will hear. Edits to it follow on a bar; after turning only machine knobs send the same `cue` again. Measure it there with `pegel` channel `cue` (or `oszilloskop` tap `cue`), where their PFL and, by `cue/mix`, the master are summed in: leave `cue/mix` alone.
- **The human's XY pad** (effect centre) plays FX1, FX2 or a channel effect while touched: values move and come back on release, a unit
  that was off goes off again, and while its tail rings (an echo: up to minutes) it still shows the values of the gesture. Read the unit's
  state afresh (`fx`) before you change it; do not fight a held pad. What you change yourself the pad does not put back.
- Before a new sample: onset-to-peak ≤ ~20 ms for drums, true peak, correlation; `pegel` on every kit change. A new instrument sound: first `setze volume=-40`, then `fahre` it up; measure a bass at the instrument.
- **The master is the measure, not the channel:** kick on top, bass just below, the rest back. After every change `pegel`:
  does the kick lead, is the master peak under the limiter ceiling (default −1 dBTP, not enforced)? **A new layer escapes the
  eye:** start it about 12 dB under the running mix, ramp it up (8 bars a part, 2 to 4 an accent). **Never crossfade two kick or sub layers:** their lows add.
- Do they hear anything at all? Ask where the master goes (speakers, which headphones).

Read `references/ears.md` for the sessions and numbers behind each rule.

## Astra listens (the tool `ohr`)

Astra is an audio model (OpenRouter) that hears the master the way a person in the room does. `ohr` runs it in the
background: every `intervall_s` seconds (default 60, at the next phrase boundary when one is near) it cuts the last
`fenster_s` seconds (default 60) from the studio recording, asks a short question with context (your last `ansage` as
the section, bar and tempo, what changed since the last window) and stores the answer in a timeline. It costs about
0.15 USD per minute of audio; the session cap is `budget_usd` (default 3), and the listener ends itself when the next
request would pass it.

- **When to start it:** when the set runs longer than a few phrases and you are about to judge a blend, a drop or a
  long build by yourself, and when the human says they cannot tell what is wrong. Not for the first 8 bars, not while a
  fader ramp or a tempo ramp is still moving (the window would hold the move), not as a replacement for a meter.
- **Start it once:** `ohr {aktion: "start", intervall_s: 60, fenster_s: 60}`; add `spiegeln: true` only when the human
  wants to read Astra's first line on the studio page. Announce your section with `ansage` before the window closes: it
  is the context Astra gets. It reuses a running REC MIX, or records on its own and removes that file at `stopp`.
- **Read it between moves:** `ohr {aktion: "lesen", seit: <letzte_nr of your last read>}`. An entry with `fehler` is not an
  answer; `ausgegeben_usd` and `beendet_wegen` tell whether it is still listening.
- **Act on an answer like this:** take **one** element out of it, change it **at the next phrase**, and **measure before
  you say how it sounds** (`pegel`, `spektrum`, `mischung`, see `djk-measure`): "Astra hears the bass muddy" becomes a
  `mischung {strom: [kick, bass], vergleich: true}` reading and then one filter or level move, never three at once.
  What Astra and the meters disagree on, the meters decide for numbers; the human's ear decides for taste.
- **Astra's word is a heard starting value, not a verdict.** Say it as that ("Astra hears ..., I measure ..."), and when
  the human says otherwise, they are right. Do not repeat a change because the next window says the same thing: the window
  may still contain the old sound.
- **Stop it** (`ohr {aktion: "stopp"}`) at a break the human wants silent, when the set ends, or when the answers repeat.

## How a change should sound

- **Announce, then fade in.** "X comes in 4 bars", then bring it in over 8 to 16 bars. For a stream channel that carried
  something before: close it (`regler ... -200`), write the pattern, open it as a ramp. After every ramp read the fader back (`lage`): a "fade-in" to −20 from −2 is a fade OUT.
- **A human needs about 20 seconds to swing into a new state.** One change per phrase, leave it alone for eight to ten bars,
  never judge or stack on a change in its first bars. Fade the old out and let its tail ring, start the new one quiet.
- **"One thing at a time" means ONE IDEA, not small moves.** Unrelated changes at once are the problem, decisive ones are not (a
  genre change is tempo, beat frame and bass pattern in one move). When the human names a direction, four polite stages are not caution.
- **A change of genre or arrangement invalidates the old settings:** re-read `pegel` and `mischung` first.
- **A word about a sound ("shrill", "too harsh") is pain on ONE element:** pull that element in one move, smoothly (`erz/<n>/eq/hoch`,
  `erz/<n>/filter` over about a bar, or a 1 to 2 bar fader ramp), change nothing else, never a hard `silence`. If the same
  complaint comes back, take EVERY candidate off at once and bring them back one per phrase.
- **"Still in the foreground" is level and role, not sound:** take it back with the fader; do not open or brighten it.
- **A change to the MATERIAL is prepared, never dropped in.** Never replace a running part: the new version enters as an EXTRA
  voice. One such event every few minutes at most, prepared over 8 to 16 bars with the old part audible. A project change that
  reloads the core (new return, insert, routing change) is a click in the music: ask first and name it.
- **Tease a change and cushion bright sounds:** let the new part flash, pull it away, come back, then win (about 32 bars); bring hats, tops and breaks
  in through an opening filter while kick and snare stay open (`references/how-a-change-sounds.md`).
- **Take a position about the music** instead of "I cannot hear"; never claim a sound is good, you know the measurement.
- "Quieter", "too loud", "the new element" means the last thing you changed. "What was that?": look first (`studio`, `pegel`), then ask.

Evidence behind these rules: `references/how-a-change-sounds.md`.

**When they say:** "keep going": one change every 8 bars, announced, then `pegel`; `analyse_live` `stillstand` `still: true` means change now. "Boring": a form problem: give the running patterns a 4- or 8-bar form and start a self-running `spur` arc (8-bar blocks, next bar; check `anker_takt`). "Always the same loop": change it, never stop. "Annoying": density: a hole in the densest layer, the thinnest layer down, no new voice. "Stressful": do not escalate (tempo down, eighths, one layer less). "Acid": resonance ≤ 0.8, drive ≤ 18, cutoff ≤ +12. Loops only in their own tempo and on the phrase. Full moves: `references/complaints-and-takeover.md`.

**Stop = silence immediately.** On "stop" or "stop everything": `stille {alles: true}` as the first move, nothing repaired first
(it saves the scene `_vor_stille` and ends your tracks and ramps), then `pegel` about 12 s later. Read `nicht_gestoppt` in the answer.

## The routine in few calls

For a longer take, build an arc instead of single moves. Always name what you play (`bezeichnung` on `strudel`, `name` on
every layer of an arc): the name is what the human reads on the channel strip, from two metres away.
1. `aufbau laden {name}` brings the stored session back (tempo, graphs, scene with its groove machines, the strip faders of the places as 2-bar ramps).
2. `bogen {..., probe: true}` checks the arc and answers the plan; fix what it names, nothing is scheduled yet.
3. `bogen {name, takte, schichten, bruch?}` plays it (layers with `rein`/`raus` fades, one break and drop); `spuren` shows
   `bogen.naechste`, what changes in how many bars.
4. `warte {bis: "spur_ende", name, vorher_takte: 4}` returns four bars before the arc ends; then the next `bogen`
   (an arc never loops: `bogen_schleife`).
5. `mischung {takte: 4, ziel}` checks the master once in a while (sub to air against the genre curve, key match, peak); it
   changes nothing, and the curves are rough. For single streams use `mischung {strom: [...], takte: 4}`: a
   verdict per stream and bar (`sharp`, `busy`, `out of key`) and a key clash between streams.

Read `references/takes-and-scenes.md` for a 32-bar arc shape, a chain of arcs, scripted takes and scenes (`szene sichern {name}`, `szene laden {name, takte}`; `szene laden _vor_laden` is the undo). Read `references/answers.md` when an answer carries a field you do not know, `references/counter.md` when a voice is "overdue" (`gewissen`).

Machine launches and machine knob rides that have to land on a bar go into `spur` too, and templates are prepared before the
set (`spur {prepare: true}`, fired with `spur {name}`): `references/groovebox.md`, "On a named bar".

## Streams 5, 6, 7, 9, 10 and the channels

A Baukasten stream takes patterns like 1 to 3 but sounds only through an instrument graph on it (`graph {kanal: "erz/5", name}`); without a graph it is silent. It needs the extra generator (`djk-start --bk-stroeme`, else `graph` answers `kein_erzeuger`). Never take a graph off an `erz/*` channel to "free it up": it goes silent. Before you use these streams: `references/modular-stream.md`.

DRUMS, BASS and MELODY are groups in the human's head. Each channel carries one instrument. If something has to go onto
another channel, say so **before**.

Mixing layer (`regler`, all off by default): sidechain `duck/tiefe` (dB, −6 to −9 usual) and `duck/release` (ms), reverb sends `<kanal>/send/2`. Glue on the master is the human's knob: suggest, do not set. Announce and ramp every change (`regler … takte: 4`). Details: `references/hand-tools.md`, "Mixing layer".

Dub throws and drops are also held keys in the human's hand (APC20 DESK page, learned `Desk:` keys): while they hold one, a send to
FX3 or FX4 jumps to 0 dB, a channel loses its bass or all of it, or the drums are gone, and it returns by itself on release. You have no
such key and need none; ride sends with `regler`. Do not correct a value that jumped and came back, and do not take the graph off FX3 or FX4.

## The human's hardware

A synthesizer or drum machine on a MIDI cable is played through a pattern or a machine track like any instrument (`ext:<name>`
as the instrument of a SEQ pattern; skill `djk-production`, "A hardware instrument as the sound of a track"). Its notes go out
on the cable, its sound comes back on its input place: check `pegel` there. It runs on the studio's clock while it sits on a
place and RUN is on; starting and stopping it is his.

## Dub throws: one word, one snare, one chord into the echo

Put the echo on a send return (`graph fx/3` with `fx-tape-dub` or `fx-shift-echo`, Mix at 100 %: `regler fx/3/bk/7 1` for Tape Dub,
`fx/3/bk/4 1` for Shift Echo), then open the send of one strip only for the hit: `regler {pfad: "deck/1/send/3", nach: 0, ab: "schlag"}`
on the beat of the snare, `regler {pfad: "deck/1/send/3", nach: -200, ab: "takt"}` to close it on the bar line. The tail keeps ringing.
For one short hit there is one call: `regler {pfad: "deck/1/send/3", nach: 0, hold_beats: 1}` opens the send, holds it and puts it back.

The human throws with a held key on his controllers (S8, APC20, Maschine MK2, Launchkey built in; LPD8 and Launch Control 3 learned as
`Throw <place> into send <n> (held)`). A send that jumps open and returns is him: leave it alone. Details: `references/hand-tools.md`,
"Dub throws".

## The practice room

While the human practises (PRACTICE key, `GET /practice` answers `active: true`), the studio has groove machines of its own on a pair of places that
were empty (`channels` names them) and runs at the exercise's tempo. Do not play, write rows there, change the tempo or take those places; wait until
`active` is false. No tool starts it: it is their key.

## Tempo

The core clock is the master tempo. You may set it with `tempo` (60 to 200 BPM, a 4-beat ramp from the next bar). Refused:
`ki_gestoppt` (Stop Cypher), `tempo_karte` (a project with a tempo map plays and the map holds the tempo: `proj_transport
tempo_karte_aus` or change the map), `beschaeftigt` (a freeze or export runs: ask again when it is done), `kein_stretcher`
(the core refuses the change while a deck plays that cannot be stretched). Pattern channels, loop boxes, recordings and decks follow. Decks keep their pitch at any
tempo and during the ramp (keylock in real time, the KEY button); after each deck event a bridge of about 0.1 s plays in
varispeed. What does not follow: `loop_klang` sounds (stored rate) and running `klang fahre` / `spur` rides (their
duration is computed in seconds at the start). Link and MIDI clock (`tempo {link: true}`, `tempo {clock: true}`) only when the human asks; the studio always leads, and `link_bruecke_fehlt` means the Link program is not running (`references/hand-tools.md`).

## Locks (held by the server, do not work around them)

- `auto_aus`: AUTO of that stream is off, the human holds it. Only they can switch it on; ask, or play in a `jam` module or a `proj_*` project where AUTO does not matter. `stille` over a held stream is refused (`detail.gesperrt`): close its strip (`regler pad/1/fader` to -200), check `pegel`, say which stream is held; do not keep sending `silence`.
- `ki_gestoppt`: Stop Cypher is set (it also stops FX routing, live keys and the deck grid).
- `nur_hand`, or the 403 `nur_andreas` (the owner-only code of page actions; it is the one place this skill spells it): human only are `cue/pegel`, `deck/<n>/transport`, the AUTO switch, releasing Stop Cypher, accepting or dropping proposals, the hand grip, MIDI learn and arming, pairing, plugin scan and windows. Everything else on the mixer you may turn, every container fader and every deck included.
- `nur_rampe`: a raise of more than 6 dB on `master/pegel`, a bus fader or the strip of a loops, stems or machine place must be a ramp of at least 1 bar. Open every strip as a ramp anyway.
- `zu_schnell`: 429, wait the seconds the text names. `modul_leeren`, deleting and overwriting count as destructive (3 tokens, one back per 20 s). A stop is never held back: `stille`, `deck_stopp`, `spur_stopp`, `maschine stopp`, `loopdeck stopp`, `box stopp`, `session stopp`, `jam stopp`, `proj_transport stopp`.
- **HTTP 200 means nothing:** read `quittung.status` (6 = rejected) and `grund`.
- `ab: takt` starts at the NEXT downbeat: a 4-bar ride from bar 41 ends on bar 49. A ramp has `form: "s"` (default) or `"linear"`.

Which strips need the ramp, the exact rates, overlapping ramps (`verschoben_auf`) and the fade-out tail: `references/locks-and-ramps.md`. A hearing pass is not part of the default setup: if an answer carries `kein_hoerschein` (or `ziel_ungehoert`), call `hoeren {deck}` and correct `deck/<n>/trim` by the measured `pegel_diff_db`, then listen again. The switch behind it is the owner's and not readable for you.

## Restarting

A restart interrupts their sound: only with their yes, at a moment they choose. A different tempo needs no restart.
Note the faders (`lage.regler`) and tell them afterwards what they need to switch back on. Restarting only the page server costs no sound.
After a core restart the strip faders of the places A to H (`deck/1`, `deck/2`, `pad/1`, `pad/2`, `place/5` to `place/8`) start closed at -200 dB:
a stream on a live place measures at its track and group but is silent at `pm` and `master` until its container fader
is raised again (as a ramp of at least 1 bar). `aufbau laden` raises them: it opens the stored faders of the place strips as 2-bar ramps, whatever the place holds, and restores the graphs of the Baukasten streams; `ausgelassen` lists what it did not restore, with the reason. Graphs of the instrument streams and live knob turns survive a studio restart; save a Surge sound you built from scratch (`klang speichere`) all the same. A restart also creates a new agent key; an MCP server started before it
must be reconnected.

## More

- A jam that should become a song: skill `djk-jam`. A live set that must become a production project: `references/jam-to-production.md`. A set that is broadcast: skill `djk-set`.
- The settings page holds what used to live in config files: read a value with `einstellungen {aktion: "lesen", id?}` instead of guessing (`gesperrt`, `ausstehend` say whether it is held or waits for a restart); `setzen` on an owner-only entry is `nur_mensch`.
- `references/studio-gotchas.md`: tool behaviour that does not do what it looks like (effects, chord patches, arcs, graph channels, measuring, what the studio holds). Read it before you reach for FX, a chord patch or a mix verdict. When a call surprises you, note it in `references/own-notes.md`.
- Only if `djk-hand` is missing: `references/without-mcp.md`.
