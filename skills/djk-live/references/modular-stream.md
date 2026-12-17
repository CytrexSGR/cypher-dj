# A Baukasten stream (streams 5, 6, 7, 9, 10)

Read this before you give a stream 5, 6, 7, 9 or 10 a pattern or a graph, and when such a stream stays silent. More on graphs: `studio-gotchas.md`, "A fourth voice".

## A Baukasten stream

- The streams 5, 6, 7, 9, 10 take patterns like 1 to 3 (`strudel {strom: 5, code}`) and sound only through an instrument graph on
  that stream (`graph {kanal: "erz/5", name}`, names from `graphen {art: "instrument"}`). A stream without a graph is silent.
- One extra generator process plays them: `djk-start --bk-stroeme` (needs `--strudel`), later `djk/start/djk-stroeme`. Without it `graph`
  answers `kein_erzeuger`. `cypher-dj start` starts it when the autostart setting `CYPHERDJ_AUTOSTART_BK_STROEME` is on (the default).
- A stream is a track of the Strudel module and sounds through the strip of the container that holds the module. The mixer name is
  `erz/<n>/...` (`fader`, `eq/*`, `filter`, `send/1|2` (hall and delay of the module, only after `proj_aendern strom_send` created the returns), `bk/1..64` for the graph's knobs).
- A stream that is missing from `pegel` is not quiet, it cannot sound, and the chain is the suspect, not the fader: a graph on its channel
  (an instrument one, not an effect), a pitched pattern (`note(...)`, not `s(...)`), an open container strip. (The measuring rule itself: `SKILL.md`, "First move". The five free voices and the `pegel` names: `studio-gotchas.md`, "A fourth voice" and "Measuring".)
