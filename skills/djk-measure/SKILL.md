---
name: djk-measure
description: 'Use before you say how something in the cypher-dj studio sounds, or change it because of how it sounds: too loud or too quiet, clipping, masked or muddy low end, a clash with the key, pumping, a click, too wide or not mono in the bass, a resonance, not like the reference, a new instrument or effect you have not measured yet. Also when you do not know which measuring tool answers a question (pegel, spektrum, oszilloskop, mischung, hoeren, proj_analyse, proj_lautheit, analyse_referenz, mix_runde), and when a meter reads silent, old or impossible. It applies to live streams and decks as well as to a project. Not for cutting a finished recording or trusting its beat grid (track-analysis), and not for the musical remedy (djk-craft).'
---

# djk measure: which meter answers which question

Your ears are not at the computer. A sentence about how something sounds is a **reading** from a meter, or a guess. This
skill tells you which meter gives the reading, what it costs, and when the reading is not worth the number it shows.

**Your own notes:** read `references/own-notes.md` if it has entries; write what you learn there, not into the other files: an update keeps this file and replaces the others.

**What a reading means to an ear:** `references/listening-basics.md` holds what the production books say about frequency ranges and their faults, masking, mono bass, phase, pumping, loudness and peak limits, and reference checks, each with a source tag. Read its section before you turn a reading into "muddy", "masked", "not mono", "pumps" or a loudness target.

## Every reading, in this order

1. **Name the question** in one line, as the human would ask it ("does the new bass mask the kick?"). A reading without
   a question is noise you will then misread. Name the decision that hangs on it too ("if the kick is masked, I duck the
   bass"); when no reading would change what you do next, do not measure.
2. **Pick the meter** from the table below: the live set (decks, streams, master as it goes out) or the project
   (tracks, groups, returns, rendered offline). Live meters see one moment or a few bars; project meters see a range.
3. **Check freshness** before you read a single value. A meter answers from a buffer, and a buffer can be old or empty:
   `steht: true` (analyse_live: the engine wrote nothing new), `veraltet: true` (spektrum: a stale frame), `leer: true` (spektrum: no frame; with
   `grund: "aus"` the analyser is off, which is normal after every start: `spektrum {kanal: 14}` switches it to the master
   sum and answers the first fresh frame in the same call, 1..9 a container, 10..13 a bus, 0 off), `luecke_s`
   above 0 (master meter: seconds it did not see), `-200` (silence or a closed fader, never "very quiet"), `kein_ring`
   (the core is off), `unter_messgrenze` (below -70 LUFS). `pegel` on a silent master names a closed container fader
   (read `lage pad/1/fader`): open it as a ramp, do not wait. `still: true` with `kanaele_gesamt` means the studio runs and
   nothing plays; `keine_daten: true` means no channel reported, which is not a silent studio. A stale reading is no
   reading: say so and measure again.
4. **Compare, do not judge alone.** A number means something against a second number: the same meter before and after
   your change, the running track against the new one, the strip against a reference. Absolute targets in this studio
   are coarse (see the traps).
5. **Change one thing, then read the same meter over the same window again.** Report the reading with its meter and its
   limit ("pegel, 3 s: master peak -4.1 dBFS; sample peak, not loudness").

Corrections go one at a time, in this order: tracks, then groups, then the master. One pass through the list, then the human's
ear: more rounds of measuring and correcting do not make it better, and a few targeted changes beat a full check of everything.

The reading is done when you can name the meter, the window, the fresh value and what it was compared with.

## Question to meter

| Question | Meter | Read |
|---|---|---|
| Does it clip? Is the master under the limiter ceiling? Does the kick lead? | `pegel`; the ceiling of this studio: `einstellungen {aktion: lesen, id: "audio.kern_limiter_dbtp"}` | `max_db` per channel, sample peak after the fader; `wert` and `quelle` of the ceiling (`pegel` enforces nothing). Reading only: the human sets it |
| Is a channel playing at all? | `pegel {nur_hoerbar: true}`, `spektrum` | `-200` = silent; the stream itself is `strom/<n>` |
| True peak, integrated loudness of the set going out | `analyse_live` (call `reset` at the start, read again and again while it plays) | `master.lufs_i`, `master.tp_max_dbtp`, `luecke_s` |
| Bass mono? Phase trouble? How wide? | `analyse_live` live, `proj_analyse` in the project | `stereo.baender[0]` (below 120 Hz), `korrelation_min`; `hinweise bass_nicht_mono`. The books keep the bass mono up to about 200 Hz, so read `baender[1]` (120 to 500 Hz) too when the bass is wide |
| Where does the energy sit, is the low end empty or crowded? | `spektrum` (one source, one frame; a container, a bus or the master, never a single Baukasten stream), `analyse_live {fein: true}` (master, 1/12 octave) | bands in dB, a full-scale sine reads 0 dB |
| Does the new track mask or outshine the running one, which trim? | `hoeren {deck, takte}` (a track deck or a SEQ place) | `ueberdeckung` per band, `vergleich.trim_vorschlag_db`, `urteil` |
| Peak and loudness of one file or clip, now, without a render? | `wave {aktion: lies, clip_id or pfad or sha}` | frames, seconds, peak dBFS, LUFS, the edit list. Cutting is `track-analysis` |
| Which key, which loudness curve does a recording have? | `inhalt {clip_id or sha, arten: [tonarten, lautheit, kurve, ...]}` | cheaper than `proj_noten {erkennen}` (one voice); the procedure is in `track-analysis` |
| Do two tracks of the project mask each other? Worst conflict in the whole project? | `proj_analyse {quelle, vergleich}`; `{alle_paare: true}` | `ueberdeckung.anteil`, `maskierung[].vorschlag.befehle` |
| What would an ear notice first in the whole project (bass masking, harsh 2-5 kHz, key clash, a track too quiet or loud for its role, a low end that is not mono, loose or stiff drums, a flat arc)? | `proj_analyse {urteil: true}` | `zeilen` (one per finding, worst first), `befunde`, `ungeprueft`; `gehoert` is always `false` |
| Does a track ring (a resonance)? | `proj_analyse` | `hinweise resonanz`, `vorschlaege.resonanz` |
| Does it sound like the reference track? | `analyse_referenz {aktion: merken}`, then `proj_analyse {vergleich: {art: referenz}}` | tonal difference per band, loudness taken out (`versatz_db`) |
| Which kick of a folder fits the reference, how does its groove sit? | `analyse_referenz {aktion: kicks, referenz: {gruppe_id}, ordner}`; `{aktion: groove, gruppe_id}` | ranking, best first (`kits {aktion: aus_dateien, dateien, name, normieren_db}` takes the winners); groove per bar and `takt1_beat` |
| What did my change do to a strip? | `analyse_referenz {aktion: merken, projekt: {quelle}}` before, then `proj_analyse {quelle, vergleich: {art: referenz, id}}` | `abgleich.abweichungen` (bands moved by 3 dB or more), `versatz_db`; level in `lautheit` |
| Is it louder than the reference, track by track and in sum? | `proj_lautheit` (transport stopped); `proj_analyse` for one strip; `ohne_master: true` on either when the master is already raised into its limiter | `lufs_i`, `lra`, `true_peak_dbtp`; `messpunkt: "vor_master"` |
| Did the export reach its loudness target, how hard did a `lim` stage work? | `proj_export {ziel}` | `ziel_pruefung.lufs_abstand` (`ziel_ok` ignores it), `pm_limiter_db_max`, `pm_limiter_db_p95`; the cases are in `references/meters.md` |
| Where in the song does the loudness move? | `proj_lautheit {je_takte}` | `verlauf`: one `lufs` and `true_peak` value per window of bars, per track, group, return and sum |
| Is the master balanced for the genre, does the key fit? | `mischung {takte, ziel, tonart}` | `baender` to the genre target, `tonart.passt` 0..1 |
| Is one Baukasten stream harsh or busy, and in which bar? | `mischung {strom: ["erz/5", "erz/6"], takte: 4}` | one line per stream and bar (`silent`, `sharp`, `busy`, `ok`) with `scharf_db`, `einsaetze`, `rms_db` |
| Do the written notes of two streams clash, or leave the key? | `mischung {strom: [...]}` | `tonklang`: `ausserhalb_anteil` per stream, `paare` a semitone apart; read from the evaluated pattern, not from the audio |
| Do two low voices hit the same step, is a bar hollow? Before the sound is touched | `schritte` (step map of all voices), `strudel {code, strom, pruefen: true}` (a dry run, writes nothing) | `tief_auf_tief`, `ohne_loch`, `oben_dicht`; the how-to is `djk-live` `references/ears.md` |
| What does one channel sound like before it reaches the master? | `regler {pfad: <kanal>/pfl}`, then `pegel` channel `cue` | the headphones of the human hear it too: say so first. The way is in `djk-live` `references/ears.md` |
| Which notes does a clip hold? Which pitches does a recording hold? | `proj_noten {clip_id}` | MIDI clip: `noten`, `ton_zaehlung`; audio clip: `erkennen: true` detects notes of one voice (`noten_mehrstimmig` otherwise: separate stems first) |
| Notes outside the harmony lane? | `studio` → `status.harmonie.fremd`, together with `mischung.tonart.passt` | a count, not a sound |
| A lead will not stand in front though its own level is right | `mischung {strom: ["erz/3", "erz/7"], takte: 4}` | read `maskierer` first (kit and sample streams within 3 dB of the melody in 2 to 6 kHz), then compare `scharf_db`: the stream far over target is the masker, not the lead |
| Do the hits of a new percussion part sit on the grid? | `mischung {strom: ["erz/<n>"], takte: 4}` before it goes on the mix | `raster`: the best fit of the 16th grid, the swung 16th grid and the 8th-triplet grid (`art`, `anteil_auf_raster`, `median_ms`, `urteil`), and the bar lines say `off the grid`; judged up to 200 BPM in 4/4, above that no verdict. By hand: the onset times of `oszilloskop` must be whole multiples of a 16th (60000 / bpm / 4 ms, 86.2 ms at 174 BPM) |
| Does the sidechain pump? Do the hits land? A click? | `oszilloskop {kanal, sek}` | `pumptiefe_db` (one number for the window, `unknown` without a tempo), `pump_je_schlag` (the dip in dB of each beat and where in the beat its minimum sits), onsets, click suspects, the envelope line |
| Does the bass sit under the kick, which of the two leads below 120 Hz? | `mischung {strom: [kick, bass], vergleich: true}` (exactly two channels) | `vergleich.differenz_db` per band, `fuehrt_unter_120_hz`, `zeile` |
| Is the set fit to start, and still while it runs: kick against bass, width of the whole? | `gewissen {aktion: "sound"}` (also `set.sound`), before the set with the parts behind a closed master or on headphones | `low_end.kick_minus_bass_db`, `width.correlation`, `advice` only over a line; `measured: false` with `why` is not measured, never fine; `basis` says what is left out (EQ and filter, among others) |
| Has anything changed lately, or does the set stand still? | `analyse_live` | `stillstand.still` (true after 8 bars without a pattern, sound or mixer change on the DJ streams and mixer, not on jam tracks), `zeile`, bars per stream |
| Does a Baukasten knob change the sound at all? | `klang_runde {aktion: start, spur_id}` | `plaetze` with `wort`, `staerke`, `pegel_db`; only A and a `hinweis` = no knob makes an audible difference on this pattern |
| Does a change of the mix do anything at all? | `mix_runde {aktion: start, kandidaten: [{text, befehle}]}` (up to three, against A at equal loudness) | per place `hoerbar`, `pegel_db`, `hinweise` (a `true_peak` note); operating it is `djk-production` work |
| Is an input of the interface alive, which controllers are connected? | `geraete_lage` | `pegel_db`, `verbunden`, `frei_fuer_cypher` per input; `controller` per place (`da`, `gesperrt`, `verbunden`). `null` = unknown, `-200` = silence |

Every meter, its fields, cost and traps: `references/meters.md`. Read the row of the meter you are about to use the first
time in a session. The tool texts of `pegel`, `mischung`, `proj_analyse`, `proj_lautheit`, `analyse_live`, `analyse_referenz`,
`proj_export` and `mix_aufnahme` are summaries: `proj_befehl {werkzeug: "<name>"}` gives the full text with every field,
refusal and limit. When it and this skill disagree, the tool text wins.

## Traps that cost a set

- **Peak is not loudness.** `pegel` shows the sample peak after the fader: an 808 kick and a quiet pad can show the same
  peak. Loudness comes from `proj_lautheit`, `proj_analyse` or the master meter of `analyse_live`.
- **A sample peak can hide an over.** The reconstructed signal can exceed the highest sample, so a `pegel` of -0.3 dBFS is no
  proof of headroom (Katz 2002, safe levels). Judge the final level by `tp_max_dbtp` (`analyse_live`) or `true_peak_dbtp`
  (`proj_export`).
- **A stream scope reads before the fader.** `oszilloskop` and `pegel strom/<n>` of a Baukasten stream show what the stream
  puts out, hot, whatever its fader says: a graph sat at -0.2 dBFS there while its channel was set far lower. Neither tells you
  what the master hears. Read `spur/<k>` or `master` as well, and never judge the level of the mix from the stream.
- **Check a percussion part against the grid before it goes on the mix, up to 200 BPM.** Ask `mischung {strom: ["erz/<n>"]}`
  for the grid verdict (`raster`); it says `off the grid` per bar when fewer than 70 % of the onsets lie within 12 ms of the
  best of three grids. The detector has a dead time of 50 ms and dates straight 16ths up to 200 BPM in 4/4 within 2 ms. A 16th
  shorter than 73 ms (about 205 BPM) gives no verdict, and between 200 and 205 BPM it may; you judge such a part by ear and by its pattern. Until the verdict
  reads on the grid, the part waits. A part that is off the beat has three causes, in the order to check: a delay or echo that is not tied to the tempo (a graph on a
  stream gets the studio tempo and beat from a core built after 2026-12-04, so a `takt` delay follows the clock; an older core ran
  it at 128 BPM, and a fixed `zeit` never follows),
  a free pulse (an LFO or pulse in Hz, `djk-live` `references/studio-gotchas.md`), onsets off the grid (the verdict above).
- **When a lead will not stand out, look at what sits in its band before you touch the lead.** `mischung {strom: [...]}`
  gives `scharf_db` per stream (its 2 to 6 kHz presence against the genre curve). A lead reading below target while another
  part reads far over it is not too quiet: the other part stands in its band (a metal hat at +13 dB in one session). Cut
  presence on the masker (`regler <kanal>/eq/hoch`, a few dB as a ramp) rather than brightening or raising the lead, which
  only adds level to the fight. A stream fed with `note(...)` is judged for sharpness, one fed with `s()` is named percussion
  and not judged for it, but `maskierer` still names it when its presence sits at or near the melody's.
- **`pegel` names a stream three ways, none of them `erz/<n>`:** `strom/<n>` is the stream's own output (before the fader,
  and hot), `spur/<k>` its track and `grp/<k>` its group, both after the fader. `regler erz/5/fader` shows up on a `spur/<k>`.
- **The genre curves of `mischung` are a direction, never a fader target.** They are `ziel_grob`; the bass band is driven
  by the kick body (60 to 250 Hz). Balance against a reference instead: kick leads, bass just under it. There are six
  curves, set by hand and not measured from tracks (the curve file says so), and only six genres. The key reading of a kick-heavy master can come as `tonart.schwach_belegt`: the pitch profile is nearly flat, so a low `passt` is no clash; read the notes with `proj_noten`.
- **`proj_analyse {urteil: true}` is a rule of thumb for club music.** Roles are guessed from device and name, windows and
  thresholds are rough, and it can flag what you meant or stay silent on what is wrong (a bass far under the kick raises
  no masking finding). It skips "too quiet" in a section that fell by 4 dB or more, but a quiet part elsewhere is still flagged. For another genre, or when it disagrees with what you
  know, keep a real track as the target with `analyse_referenz` and compare against that. The cases are in `references/meters.md`.
- **Long project meters run as a job.** `proj_analyse {urteil}` and `alle_paare` answer after `warte_s` with
  `{zustand: "laeuft", auftrag_id}` and keep going: ask again with `{urteil: true, auftrag_id}`, read the progress with
  `{stand: true}`, stop with `{abbrechen: true}`. `rechenzeit_s` of an answer says what a run took: plan the next round with
  it. Measure the section you changed, one round per correction.
- **A single strip may not show a sidechain duck:** compare two `proj_export` runs of the whole range (`references/meters.md`).
- **A track's number runs through the master chain unless you ask otherwise.** With a limiter on the master, loud tracks read the same true peak
  and `proj_lautheit` values stop adding up. Measure the balance with `ohne_master: true` (the group chains stay, the answer says `vor_master`), then set the master.
- **A cut is also a reading: see which bands moved and which did not.** In one session an unclean low end was met with a -11 dB
  cut on the bass band (`spektrum` before and after, n=1): 24.8 Hz moved 1.3 dB, 99 Hz moved 10 dB, 125 Hz moved 15 dB. The band that
  stays put belongs to another voice (the sub of the kick); the bands that fall are the harmonics of the voice you cut. If the
  band you wanted to change did not move, you cut the wrong voice: take the cut back and look for the cause in the pattern
  (`schritte`: two low hits on one step, `djk-live` `references/ears.md`) before you try a second cut. The pattern comes
  first, the EQ last.
- **A tone reading does not survive a change of layers.** Read the same value again in every phase of the arrangement.
- **The master meter only advances while someone reads it.** `lufs_i` over a whole set needs reads during the playback;
  `luecke_s` says how much it missed.
- **`oszilloskop` sees the 1 ms envelope, not samples.** A click is a suspect there; a real jump in the sample values is
  invisible. It taps after EQ and filter, before the fader. `erz/5` to `erz/7`, `erz/9` and `erz/10` have a channel (`erz/10`
  on a core of 2026-12-05 or later); a core without it answers `kein_ring_kanal` and the answer says to restart the studio.
  There is no stream 8. The fallback for a missing channel is `pegel spur/<k>` and `pegel strom/10`.
- **`mischung strom` is a hint per stream, not a grade.** Sharpness is the 2 to 6 kHz energy against the body (90 Hz to 2 kHz)
  compared with the genre curve, one wide band. The curve describes a whole mix, so a stream whose pattern holds no pitch
  (hats, claps) is named percussion and not judged for sharpness or density. `tonklang` is read from the pitches of the evaluated pattern over 8 bars (the text only where the
  evaluation is missing), not from the audio; degrees that follow the harmony lane cannot clash. History is the ring
  (about 15 s), so at slow tempo fewer bars come back (`takte_geliefert`). Nobody has heard these verdicts yet (`grenzen`).
- **A set you played can be measured afterwards.** `mix_aufnahme` (operated in `djk-live`) writes the master mix to WAV files (a long set is cut into files of `segment_min` minutes: read a file named in `segmente`);
  `analyse_referenz {aktion: messen, quelle: {art: datei, pfad}}` reads loudness, stereo and spectrum of the first 900 s of the file (the whole
  file if it is shorter), or of the range you give; with `dauer_s` and a file longer than twice that, of its loudest window. Check `luecken` and `spruenge` of `stopp` first: both 0 is a clean take. `fluechtig: true` in the answer means the file lies in a RAM folder of a test instance and is gone when it stops.
- **Soloing changes what you measure and what the audience hears.** Measure a strip with `proj_analyse` instead of soloing
  it in the live set.
- **Every live reading costs real time:** `mischung {takte: 4}` runs four bars, and a few round trips are 10 to 30 bars.
  Decide per phrase, not per bar. `mischung {strom}` is the exception: it looks back into the ring and answers at once.

## Before you judge a new instrument or effect

1. **Measure its level against the dry signal.** Same meter, same window, the stage off (or its Mix knob at 0) first, then
   on: `pegel` for a live channel, `proj_lautheit` for a project track. The difference is the reading, not the absolute value.
2. **Read what the device says it does before the meter.** `graphen {name}` gives the knob table, what is built in and the
   depth knobs; the modules are described in `docs/cypher-modular.md` of the package. A spring tank (`fx-federtank`) is `out = dry + Mix * wet`: it lays the wet part on top of the
   dry one and by this formula never takes level away. If the level fell after you inserted one, the cause is somewhere
   else in the chain; verify in the graph before you blame the device.
3. **Level is not sound.** A louder variant wins by being louder (Snoman 2025, limiting). `klang_runde` plays its places at
   the level of A (`ausgleich_db`); do the same in your own comparisons. Equal on the meter is the start: the human may still
   hear one louder, and in an A/B the level is matched by ear (Senior 2026, referencing).
4. **Say "measured, not heard"** and hand the human the one A/B that decides.

## What no meter here does

- Check that a loop closes, or that a beat grid sits on the beat: the workshop procedure in `track-analysis`.
- Show which way a kick starts (its first excursion). `oszilloskop` has no sign and the project meters return no samples.
  The route through a track file, and the Polarity knob that fixes it, are in `references/meters.md`, section "Which way a
  kick starts". Without a shell say "polarity not read".
- Hear a resonance live and tame it in real time: `proj_analyse` finds it in the project and proposes dynamic EQ bands.
- Hear. "Heard" comes from the human, or from `ohr` (an audio model that listens to the master: operated in `djk-live`, "Astra
  listens"; a starting value, never a verdict). A level is never "heard".
- Tell you whether the human likes it. When the readings agree and the human says it sounds wrong, the human is right;
  ask what they hear and look for the meter that shows it.
