# Scripted takes, arc shapes and scenes

Read this before you play a longer take from a script, when you plan a chain of arcs, and when you save or load a scene.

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

## Arc shapes that carried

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
there (a stale read: `references/studio-gotchas.md`, "Check the anchor in the reply"). One call ran about four minutes by itself. The first break and drop of the chain was the
moment the human called good, and the break of eight bars of drums only was the strongest one: the drop needs something
that was taken away.

## Scenes as a habit

`szene sichern {name}` stores the whole live state (patterns with their phase offset, mixer, graphs, Surge sounds, FX, your
loops); `szene laden {name, takte}` brings it back on the next bar (`takte` 0..16 ramps the continuous mixer values) and
saves `_vor_laden` first, so `szene laden _vor_laden` is the undo. Save one when an arrangement has carried (a drop, a groove
the human liked) and name it for what it is (`techno-134`, `deep-prog16`). Not after every small fader move: a scene is a
place to come back to, not a log. When the human praised what plays, save the scene and call `gewissen {aktion: "gelobt"}`. A taken name answers `szene_vorhanden`; `ersetzen` overwrites on purpose. Before you
write a long cycle on several streams or load a scene over a running one, read "A long cycle does not start at your
write" in `references/studio-gotchas.md`.
