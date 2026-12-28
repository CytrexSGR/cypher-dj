# A track in passes

Use this when a whole track is wanted and you work on it over many steps, or take over a half-built one. One pass has one
job and one done line. A worked example with every call: `passes-example-acid.md`.

## The sheet is the memory

The production sheet is part of the project (saved, undone and versioned with it; the human reads it behind the flag
**SHEET** at the right end of the marker strip). A new player, or you after a break, starts from the sheet and not from a
memory of the talk.

- Before every step: `proj_sheet {aktion: "read"}`. After every step that changed something: `proj_sheet {aktion: "write", sheet: {...}}`.
- `sheet`: `genre` (first write), `pass` (1 to 7), `reference`, `parts`, `open` (your open points, the whole list),
  `say` (one sentence of the human in their words; an undo or an earlier version drops it, so say it again after going back).
- `parts`, one per arrangement marker, same name, same order: `{name, lead, support, bed, level_db, bright_db}`.
  `lead` is one track, `support` and `bed` are lists, every other track is off. `level_db` and `bright_db` are wanted values
  relative to the loudest part (0).
- `proj_sheet {aktion: "check"}` says what does not fit, one line each. `render: false` leaves the sound out: with the sound every track is rendered over the
  whole length, which takes many minutes in a big project and blocks exports meanwhile.
- `proj_count {yardstick: "<bars that hit>"}` shows at once where too many tracks or two bass lines play. The human judged a version: skill `session-to-track`.

Four rules, no more:

1. Every part has one lead.
2. Every new part changes at least one role.
3. The lead of the loudest part is heard before it.
4. A lead does not stand still for 16 bars.

Refining means going back on purpose: set `pass` to the earlier number, do that pass, check the later ones again.

## Ask the human twice

- After pass 1: play the 8 bar loop. "Does this carry on its own? What is missing or too much?"
- After pass 4: play from 8 bars before the first drop. "Does the drop land? Where does it drag?"

One question each time, then wait. Write the answer into the sheet with `say`. Between the two, decide yourself. Comments on
the marker strip (`proj_kommentare`) are answers too: read them at the start of every pass.

## The seven passes

Every pass ends the same way, in this order: `proj_version_sichern {name: "pass <n> <name>"}`, then the critic (below). Only
on PASS write `proj_sheet {aktion: "write", sheet: {pass: <next>, open: [...]}}`. On BACK write the findings into `open` and set
`pass` to the named number. Pass n is done when its line holds and the critic says PASS.

### 1 Skeleton: tempo, kick, bass, 8 bars

`proj_neu {name}`, `proj_kits`, `proj_aendern` with `tempo_setzen`, `spur_neu` and `loop_setzen {an: true, von_beat: 0, bis_beat: 32}`,
`proj_muster {spur_id, start_beat: 0, takte: 8, code}` per track, `proj_sheet` write `{genre, pass: 1, reference}`.
A reference track of the human: `analyse_referenz {aktion: "liste"}`, later `proj_analyse {vergleich: {art: "referenz", id}}`.

**Done:** the loop carries alone; `proj_analyse {urteil: true, von_beat: 0, bis_beat: 32}` has no `bass_maskierung` and no
`mono_tief`; `proj_export {von_beat: 0, bis_beat: 32}` has no peak above -1 dBTP. Then ask the human.

### 2 Motif and harmony: the figure people remember

`proj_aendern` with `tonart_setzen {grundton, skala}`, one new track for the hook (or the bass becomes it), `proj_muster` 1 to 4 bars.
Two or three candidates and no clear winner: `mix_runde {aktion: "start"}` with other notes, the human picks.

**Done:** one figure of at most 4 bars, on a track with a name; no `tonart_clash` in the judgement view.

### 3 Arrangement skeleton: parts and the table

First the sheet: `parts` with lead, support, bed, `level_db`, `bright_db`. Then the arrangement: one `marker_setzen {beat, name}`
per part, clips with `proj_muster {spur_id, start_beat, takte, code}` or `clip_duplizieren {clip_id, ziel_beat}`.

**Done:** `proj_sheet {aktion: "check", render: false}` finds nothing about parts, markers, roles, clips or the drop lead
(a standing lead is the next pass).

### 4 Movement: one moving lane per voice

`proj_aendern` with `auto_neu {spur_id, ziel, punkte: [{beat, wert}]}`: `geraet.cutoff` on an RB-338, `geraet.k<n>` on a
Baukasten track, `fader`, `send.<id>` or `insert.<id>.<param>` anywhere; or `mod_neu`, or a clip envelope in the pattern
(`.cutoff(sine.range(300, 2000).slow(8))`). A fill or a gap at the end of every part.

**Done:** check has no "stands still"; no track repeats one clip unchanged and without a lane for 16 bars. Then ask the human.

### 5 Emphasis: the lead is in front

Per part: the lead louder or brighter, the support out of its way (`auto_neu` on their `fader` or filter), transitions into
each new part (roll, crash, filter, a bar of silence). A hook that has run for 32 bars rests.

**Done:** `proj_sheet {aktion: "check"}` with the sound: level and brightness of every part within the tolerance.

### 6 Mix

`proj_lautheit {ohne_master: true}`, `proj_analyse {urteil: true, ohne_master: true}`, then `spur_aendern {spur_id, fader_db, pan}`,
`duck_durch_kick {spur_id, kick_id}`, `insert_setzen`, `return_neu` and `send_setzen`. `references/mix-and-master.md`.

**Done:** the judgement view has no finding, or each one that stays is in `open` with its reason.

### 7 Master

`insert_setzen` on `master` (`utility`, then `lim`, see the skill, "Level before the limiter"), `proj_export {}`.

**Done:** `true_peak_dbtp` at most -1, `lufs_i` near what the human or the reference asks, `pm_limiter_db_p95` about 3 or less.
Files to hand out: skill `djk-release`.

## Which craft cards in which pass

Read them from skill `djk-craft` (`genres.md`, `bass.md`, `rhythm.md`, `harmony.md`, `sequences.md`, `sound.md`, `motion.md`,
`arrangement.md`, `mix.md`). The base cards of a pass, plus the column of the genre:

| Pass | All genres | Acid | Hard techno, schranz | Hypnotic | Tech house | Drum and bass, dub |
|---|---|---|---|---|---|---|
| 1 | B1, R1 | G4, B7 | G5, B4 | G6, B14 | G19, B2 | G14, R10 |
| 2 | H1, H2 | K11, S13 | S15 | S6 | S5 | B15, K15 |
| 3 | A1, A12, A16 | A8 | A10 | A21 | A4 | A9 |
| 4 | M20, M1 | M32 | M3 | M12, M18 | M3 | M8 |
| 5 | M21, A11 | K10 | A7 | M19 | R9 | M9 |
| 6 | X1, X6, X14 | K12 | X11 | X10 | X7 | X9 |
| 7 | X13, X14, X2 | | | | | |

## The critic

After every pass, somebody who did not build it looks. Best a second agent with no other context; without one, stop, read the
sheet as if it were new and answer the same ten lines. It changes nothing. Give it this text:

> You judge pass N of a track. Change nothing; only read. Call `proj_sheet {aktion: "read"}`, `proj_sheet {aktion: "check"}`,
> `proj_lage`, `proj_kommentare {offen_nur: true}` and `proj_analyse {urteil: true, ohne_master: true, takte_je_block: 4}`.
> Ask: (1) Does the done line of pass N hold? (2) In every part, is one voice clearly in front, and do the numbers show it?
> (3) Which voice repeats four bars without any change for longer than 16 bars? (4) Does every part differ from the one before
> in level, brightness or number of tracks playing? (5) From pass 3 on: does the track have an end that lets go?
> Answer in at most ten lines: line 1 `PASS` or `BACK TO PASS n`; lines 2 to 4 the three worst findings, worst first, each with
> its bar, its number and the call that would fix it; line 5 what is good and must not be touched; line 6 what you could not
> tell (you measure, you do not hear).

Two `BACK` for the same finding: do not polish on. Write it into `open` and go to the next pass; the human decides by ear.
