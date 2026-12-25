# The visible plan (tool `fahrplan`)

The human reads your next blocks as one sentence each at the top of the page and presses NOT when one is not wanted. Silence means yes. The studio runs
each block as an automation track of yours, so you do not have to hold your breath between blocks: lay the set, then wait with `warte`.

## Before the set

1. Ask for one sentence: what kind of set, how long, where it should peak.
2. `ueberblick`. Load every instrument, kit and graph now and create the streams with their faders down: a block only moves controls and writes
   patterns. It loads nothing, starts no deck and changes no tempo.
3. Lay the steps: `fahrplan {aktion: "dazu", eintraege: [...]}`, up to 16 per call, several calls for two hours. Read `abgelehnt` and mend each refused
   step: the others are already in.

```json
{"aktion": "dazu", "eintraege": [
  {"akt": "open", "takte": 16, "energie": 2, "text": "closed hats come in under the kick",
   "fahrten": [{"ziel": "strom:6", "ab_takt": 1, "muster": "s(\"~ oh ~ oh\")"}, {"ziel": "erz/6/fader", "ab_takt": 1, "takte": 4, "nach": -12}],
   "statt": {"text": "the filter on deck 1 opens slowly", "fahrten": [{"ziel": "deck/1/filter", "ab_takt": 1, "takte": 16, "nach": 0}]}}]}
```

4. `fahrplan {aktion: "los"}` only when the human says the set should run. It starts at the next phrase at least 3 bars ahead.

## How to write a block

- 16 bars (32 when the music is hypnotic), one plain sentence in words they use: what will be heard, not how you do it.
- One change that carries the block, and something audible every 8 bars.
- A new layer comes in about 12 dB under the rest, a bass another 4 dB under. Never two kicks or two subs.
- `statt` is the spare NOT moves in: gentler or a different idea, not the same move smaller.
- `energie` is material, not level: 1 pad or dub, 2 kick, sub and closed hats, 3 off-beat hats and one line, 4 denser, drier, harder, 5 the full line.
  Put short breaks before the peaks.

## During the set

- `fahrplan {aktion: "warte", seit: <ereignis_nr>, sek: 240}` again and again. It returns with `grund`:
  - `ereignis`: read `ereignisse`. `not` = they did not want that sentence: the spare is already in; do not offer that kind of move next.
    `refused` (with `grund`) = a block could not be laid (a held channel, AUTO off): plan around it. `partly` = some moves of a block were refused.
  - `wenig`: fewer than 2 steps are waiting. Lay the next ones.
  - `gehalten`: Stop Cypher, a cancel, silence, a stopped clock or a restart held the plan. Nothing starts on its own. Say nothing is running and
    wait until they ask for it again; then `los`.
  - `zeit`: nothing happened; call again.
- "Stop" is `stille`, which also holds the plan. Start again only when they ask.
- Steps laid up to 32 bars after the last block still run on their own, from the next phrase. After that the plan is over (`bereit`, the row goes):
  lay the steps and call `los` again, only if the set is still meant to run.
- `stille` also stops the block that is running, so none of its later patterns brings sound back.
- Do not narrate the row: they read it. Say only what it does not show.
- `weg {nr}` takes a step out; what starts in less than 16 bars stays (they have already read it). To change everything: `halt`, `leer`, lay again.
