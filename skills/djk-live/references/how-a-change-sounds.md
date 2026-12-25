# How a change should sound

Read this before a change the human will notice (an instrument, a melody, a genre, a break), and when a word of theirs about a sound arrives.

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
- **Tease a change, do not just make it.** Two grooves swapped on the one were called clumsy ("in your face"), even on a
  phrase line. Trade them over about 32 bars: the new one flashes for half a bar and is pulled away, comes back for one or
  two bars, a fake drop returns to the old one, both alternate, then the new one wins and stands for 32 bars. Vary the way
  of teasing (question and answer, two false starts, thinning out) so it does not become a habit. In Strudel this is one
  pattern: `stack(OLD.mask("<...>"), NEW.mask("<...>"))` with one mask step per bar; the mask counts absolute bars, so
  rotate the list to the bar it starts on.
- **Bring bright material in through a filter.** Hats, tops, breaks and high voices land hard when they enter fully open.
  Filter only the bright parts of the new layer (`.cutoff(...)` per sound also works on the DRUMS stream) and leave kick
  and snare open: first flash around 600 Hz, each further one more open (up to about 5 kHz), then open fully over the 8
  bars after the change. Measured on a take: the band from 2 to 8 kHz sat 9 to 16 dB lower in the first flashes.
- **Take a position about the music instead of prefacing "I cannot hear".** Say what you think and why, and let their ear
  overrule you. What stays: never claim a sound is good or sounds like something; you know the measurement, the craft and
  your intention.

## Before every move: where the three questions come from

From play sessions: "always think first what it does before you put it in." And after a long jam: "when you want to
change something you do it bluntly, without thinking about what you break in the feel of the master output." The reflex
behind it is thinking element by element ("the bass should get dubbier") instead of from the whole. It broke when pad
chords came in while the acid line was in the middle of a cutoff sweep: two leads at once, "too messy".

- Question 1: swapping a lead for a piano patch in one step "broke the flow".
- Question 2: a melody on a minor-chord stab produced chords that clashed with the bass on two of four bars.

## Before anything is announced: a stream you wrote is measured

- Three elements in a row stayed silent in one session and the human noticed first, not the agent.
