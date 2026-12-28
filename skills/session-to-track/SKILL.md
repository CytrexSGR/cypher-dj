---
name: session-to-track
description: 'Use FIRST, before djk-craft, when the human has heard a version of a track and says what is wrong with it: mechanical, boring, flat, lifeless, too long, glued on, pasted, "I cannot describe it". Also when a live session, a jam or a rough version has to become a finished track over several versions, and when voices are to become part of a track (stutter, reverse, chopped, robot). Not for a first loop or single production steps (djk-production), not for playing live (djk-live), not for delivery files (djk-release).'
---

# From a session to a finished track

A track grows in versions, and every version answers one verdict of the human. They rarely name the cause ("I do not know how to describe it").
Your work is to find it in the material. All calls belong to `djk-production`; this skill says what to do with them.

Learned on 2026-12-26 on a hard techno track (138 BPM, thirteen versions, v13 accepted on 2026-12-28). The verdicts are the human's.

**Your own notes:** read `references/own-notes.md` if it has entries; write what you learn there, not into this file: an update keeps the notes and replaces the rest.

## The loop

1. **Keep their words.** Write the verdict as they said it into the sheet of the project (`proj_sheet`, list `open`), before you interpret it. Read
   `proj_kommentare` too: with Alt + click on the marker strip they leave a remark at the exact beat. Offer that when they struggle to name a place.
2. **Find the cause.** Read the clips (`proj_noten`, `proj_lage`) and measure (`proj_analyse`, `proj_lautheit`). It is mostly in the plan: copies,
   everything on the grid, the same file again.
3. **Save, then change.** `proj_version_sichern` before the first change. After praise the music stays; change only what they named.
4. **Check before they listen.** Loudness per section, the two drops against each other, voices against the music.
5. **Tell them** in a few lines what is different, with the time in the track, and what you did not check. Then wait for their ear.

When they say they are listening, start no export, no freeze and no project switch.

## Verdict, cause, answer

| They say | It was | What helped |
|---|---|---|
| "mechanical, little life" | two bar loops unchanged for up to 32 bars, nothing off the grid, no fills | write out the loop and vary each pass; ghost notes, tom answers; `noten_humanisieren` with a small `zeit` (5 to 8) and `vel` (6 to 10) on hats, claps and percussion. The kick stays strict |
| "the acid needs hands on it" | one long filter ramp | a gesture per bar on cutoff, resonance and envelope (`auto_neu`), no two bars alike, now and then one note that breaks out |
| "the intro takes too long, I hear it only later" | 28 s with nearly all energy below 110 Hz: silent on normal speakers | 8 bars, clap and hats from beat one, a flash of the main motif after 5 s |
| "the solo is too flat to run alone" | 56 s of one instrument with no partner | half the length, toms and a filtered pulse under it, a second instrument answers |
| "too boring as a whole" | 7:15 long, second drop 3 dB weaker in the bass, no peak | 5:27, the same heavy kick from the first drop to the end, a few bars of broken kick, a finale where the two main sounds fight |
| "glued on, mechanical" (voices, effects) | about 17 full stops built alike, dry voices that did not pump, stutters made of copies, one effect file seven times | the section below ("considerably better now") |
| "can pressure, hoover and mix get better?" (v6: better when measured, they raised no objection to the kick) | the kick alone had a hole at 60 to 90 Hz; the "hoover" was a chord stab | sound choice before EQ: two EQ rounds changed nothing, a longer pitch time on the kick (.42 to .75) gave 5.5 dB at 60 to 90 Hz. Measure the kick alone per band first, then add a real hoover layer, then clear the mids |
| "a hole", "a bit boring from bar 150", "too little voice, I want it as a real element" (v6) | solo and break 6 to 9 dB quieter with no bass, second half of the drop without a new event, voices only as single calls | measure level every 4 bars; let bass, kick and shaker walk on underneath; a second acid line and a broken kick. Voices on their own tracks, each with its own figure, running through the track: accepted. The sung "round and round" landed, a shouted two word call was soon too much, most of all in the intro |
| "a bit over the top before bar 37, shrill in places", good from 37 on (a voice, v8) | a bright octave layer and tape speeds above the original: 5 to 10 dB over the place they liked | the place they praise is the yardstick: measure the criticised place against it, band by band, and exchange only those clips (their verdict is open) |

| "heard the track, was good, nothing that disturbs" (v13, the whole track) | before that, from bar 149, 18 to 21 tracks at once and a second bass line; the first drop runs 8 | count every section against the drop that hits, clear it to 14 to 16 tracks and one bass line. The finale starts with the line-up of the first drop, the other drums return 8 bars later as the last lift |

## Shape that carried

- Two main characters, first one after the other, then against each other.
- Measure drop 2 against drop 1: at least as much bass. Take something away just before the finale, or it is smaller than the drop before it.
- Three or four full stops in the whole track. At the other transitions only kick and bass leave for half a bar or less and the rest plays on.

## Voices that belong to the track

1. **One word as a story.** First its consonant as percussion, then a syllable, then a stutter that breaks off, then once the whole word, dry, in an
   empty bar. After that a machine says it, and it falls apart. The whole human word comes only once.
2. **Make it with** `wave`: `bereich_clip` cuts the piece, `umkehren` reverses, `preverb` lets it swell into its own start, `tonhoehe` and `dehnen`
   bend it, `stotter` repeats a range (`anwenden` needs the current `rev`; `preverb` only with `modus: "anhaengen"`). For a stutter that sounds played, do not repeat one slice: place several clips with their own start in the word, length,
   level and pitch. Or cut the words with `bereich_kit` and play the pads as notes, then `noten_humanisieren`.
3. **Put it into the music** with the effect `fx-voice-box` as an insert (`insert_setzen`, `art: "bk"`, `graph: "fx-voice-box"`): `k1` Robot (own voice to
   vocoder), `k7` Pump (ducks on the beat), `k5` Echo, `k9` Throw on the last word, `k14` Band (telephone to full). Ride `k1` with a lane so that the
   word starts as a machine, turns human and sinks back. Set `k2` Root to the key. The card is in `djk-craft`, `references/sound.md` K40.
4. **Same room as the rest:** send the voices to the returns the lead already uses. Let the music run on under the word and let the word ring over the next one.
5. **Level:** quieter than you think, about 2 to 5 dB under the music between 300 Hz and 5 kHz, above it only in an empty bar.
6. **Few.** Take out every voice that starts nothing and answers nothing.

A swell into a new part is best made of that part: `proj_resample` its first beat, `umkehren`, a different length every time.

## Room and master

Asked for: keep a nice sense of room and give the whole one feeling (v9). The human on it: clearly better.

1. **Studio meters first:** `proj_analyse {urteil: true}` per section, then `analyse_referenz` (`messen`, `dauer_s: 60`) on three or more records of the **same
   style** from the library (`bibliothek` by tempo). Compare balance and width per band; a difference inside the spread of the records is no finding.
2. **Room is mixing, not mastering.** One short shared hall as a return (`return_neu`, an EQ on it with a low cut near 320 Hz), fed by drums, stabs, lead and
   voices. Kick and bass stay dry. Highs that are almost mono show in the width above 4 kHz.
3. **Chain on the master of the project,** so they hear it in the studio: EQ (mid and side), glue compressor, clipper, limiter at -1. Small, broad moves. A lane on the
   `out` of the EQ lets the first drop open and keeps the finale from being squashed.
4. **Prove a dynamic EQ band.** With the threshold too low (-30) it cut 3.6 dB everywhere, a fixed cut in disguise; at -18 it caught mostly the peaks.
5. **Same question about before and after, and say the result as it is.** v9 measured closer to the records, the audio model gave no better grades. Then stop turning
   knobs and let the human compare both versions.

## A second pair of ears

`ohr` lets the audio model Astra listen to the running master. It costs money: ask the human once per session before you start it, and set `budget_usd` low.

- Give style, tempo, what is fixed, and the last verdict word for word. Do not tell it your own guess.
- Ask for seconds, not grades: where would you drift off, what is the strongest moment and is it the right one, intended or a mistake.
- Set a word limit, allow "unsure", forbid praise and general advice.
- Compare two versions with the same question. One point of difference is noise.
- It advises, the human decides. It liked the intro and the length that the human found too long, and the human was right.

## Done

The human says the order of things is right. Then loudness and files: `djk-release`. Nothing is published without their yes.

## Lessons from v10 and v11
- **An opening or solo without direction:** the filter wandered up and down. One stubborn line from bar 1 that opens in one direction only, the front cleared out, worked. When the human names a record, measure how it is built (never its notes).
- **"More pressure" means taking away.** The weak second drop ran 17 tracks at once with two bass lines; the strong first drop runs a handful. Adding the acid line on top was judged a gross mess, although the audio model graded it higher. Count what plays per sixteenth, compare with the drop that hits, then clear out: kick, one bass, one lead, hats.
- Check mutes before the human listens: a copied project inherits them, and a muted kick also removes the ducking it drives.

## Count before you turn a knob (v13, accepted)

"Weak", "a mess", "does not hit" is first a question of how many play. `proj_count` answers at once and renders nothing.

1. **Count against the place that hits:** `proj_count {yardstick: "65-72"}` with the bars of the good drop. Look at `more` and at lines with a second track in `bass`.
   `muted` names the tracks nobody hears. Then `proj_count {bars: "137-176", detail: true}`: which track plays in which bar.
2. **Clear out,** never add: one bass line, one lead, what is left of the drums. It counts notes, not loudness, and takes every track with "low" or "bass" in its name
   for a bass: a low octave layer of the lead is none, name the real ones with `bass`. Voices and bars the human accepted stay.
3. **Prove that the rest is untouched:** `proj_version_sichern` before the change, then `proj_versionen {vergleich: [a, b]}`. Every change outside the bars you meant needs a reason.
4. **Render only the changed bars** with `proj_export {von_beat, bis_beat}` and compare loudness and bass with the drop that hits.
5. **One critic** who did not build it (`djk-production`, `references/passes.md`): only reads, at most three findings with bar, number and smallest fix, taking away before
   adding. One round, then the human's ear.

`proj_sheet check` with sound and `proj_analyse {urteil: true}` render every track over the range (40 tracks over a whole song: about 25 minutes) and block every export
meanwhile. Use `render: false` or a short range; `proj_analyse {abbrechen: true}` ends a run.
