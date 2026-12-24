# Taking over, boredom, density and other complaints

Read this when the human says "keep going", "boring", "annoying", "stressful", "dirty" or "acid", when a loop does not groove, or when you do not know which element they mean.

- **When you take over** ("keep going", "change something every 8 bars"): one change every 8 bars, announced, followed by
  `pegel`. 16 bars felt like "nothing happens here", several pattern jumps at once "too much". But as a rigid rule over a
  long time it "drove me crazy, little variety". What carried was a form in **arcs**: plan a minute ahead, plan the next
  one while it plays. `analyse_live` `stillstand` is the check behind "nothing stands still" (`references/hand-tools.md`, "Did anything change lately?"): `still: true` means make the next change now.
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
  flow; I expected you to modify and change slowly." Stop only on "stop", and then go silent at once (`stille {alles: true}`, no fade; see "Stop = silence immediately" in SKILL.md). A planned ending you choose yourself fades out over 2 bars.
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
- **Loop tower** (the human's technique): a Strudel groove → `rec` → start it in a loop player cell with its EQ at −200 → swap mids,
  then bass and highs from Strudel to the loop player → Strudel is free for the next layer → `rec` again → next cell.
  Flanger, phaser or filter on a loop player track give variety from the same material.
- **Loops only in their own tempo and on the phrase.** Recorded at 140 and played at 165, with own hats against live
  hats, they "lose the groove". Finished kits at their original tempo sounded clean at once.
- "Quieter", "too loud", "the new element" means the last thing you changed. If two candidates fit, do one and say in
  half a sentence what you assumed. "What was that?": look first (`studio`, `pegel`), then ask. Do not guess and keep
  turning knobs.
