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
- **Avoid stalls while playing:** no patch loading, no loading into the loop player, no recording through PipeWire. To measure a channel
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
loops, the groove machines); `szene laden {name, takte}` brings it back on the next bar (`takte` 0..16 ramps the continuous mixer values) and
saves `_vor_laden` first, so `szene laden _vor_laden` is the undo. Effects and instruments the scene does not have are taken
off their channels and named in `graphen_entfernt`: tell the human. After a restart of the studio one load brings everything
back; `later {rows, takt}` in the answer counts the knobs that follow from that bar.

**Groove machines in a scene** (`aufbau` holds them too): the save says in `machines_text` what it has, per place the box, the
running pattern, the knobs and the strips. A load leaves a machine that lies and runs as saved running without a break,
writes edited patterns back into the same machine, puts a missing machine on its place, and launches only what differs, on
the next downbeat. It never swaps or removes a sounding place (strip open and a pattern running): that place is listed under
`ausgelassen` as `maschine/<place>` with `platz_offen`, machine and strip stay as they are, the effects on the strip too. To get the stored machine
there, close the strip (a ramp) and load again. A closed strip of a restored machine opens with the load (over one bar when
`takte` is 0). A running track that still holds machine targets on those places is named in `hinweise`: it will change what
you just restored, so `spur_stopp` it first if the scene should stay. A scene saved before this has no machines and leaves
them alone.

**After `stille`:** `szene laden _vor_stille` is what sounded last. A second `stille` over silent streams keeps the first
picture only while machines, knobs and faders are as they were; if something else played since, it stores that section (without
the earlier streams), and the earlier picture is `_vor_stille-1`. Save one when an arrangement has carried (a drop, a groove
the human liked) and name it for what it is (`techno-134`, `deep-prog16`). Not after every small fader move: a scene is a
place to come back to, not a log. When the human praised what plays, save the scene and call `gewissen {aktion: "gelobt"}`. A taken name answers `szene_vorhanden`; `ersetzen` overwrites on purpose. Before you
write a long cycle on several streams or load a scene over a running one, read "A long cycle does not start at your
write" in `references/studio-gotchas.md`.
