# Stage interface

What a visual stage (cypher-vision, or a program of your own) reads from the studio, and how the studio controls the add-on.

## Reading the studio

The page server of the studio listens on the loopback address only. Its address is `http://127.0.0.1:<port>`; the port is
47300 by default, and `cypher-vision start` gets the address in `--studio`. The four routes below are GET routes: they need no
key and change nothing. Send the request from a server process with the `Host` header `127.0.0.1:<port>` (any HTTP client
does); another host name is answered with 421, and a web page from another origin cannot read the answers.

| Route | What it gives | Poll |
|---|---|---|
| `/lage` | The state of the studio. A stage needs `uhr.beat`, `uhr.takt`, `uhr.schlag` and `uhr.bpm` (null without a core). | a few times a second |
| `/pegel?sek=1` | Levels of the last 1 to 10 seconds: `{sek, kanaele: {<name>: {n, max_db, median_db}}}`. Names include `master`, the channels and `strom/<n>`. A channel that is not listed is silent. | a few times a second |
| `/strudel?strom=<n>` | The pattern code of a Strudel stream: `text`, `von`, `zeit`, `status`, `ziel`, and `kit_teile` or `instrument` where they apply. `n` is one of 1, 2, 3, 5, 6, 7, 9, 10. | every one or two seconds |
| `/schritte?takte=1` | The step grid of the streams that play, 1 to 8 bars: `{takt, takte, raster, stroeme: [{strom, stimmen: [{name, schritte, raster, tief}], einsaetze}], gesamt, text}`. Answers 503 when the grid cannot be computed. | at most once a second: every call starts a check process |

The field names are German (`strom` stream, `takt` bar, `schlag` beat, `schritte` steps, `pegel` level). These four routes and
the fields named here are what a stage may rely on. Everything else the page server answers belongs to the studio's own page
and can change without notice.

## The command

The settings page of the studio looks for `cypher-vision` on `PATH`, then at `~/.local/bin/cypher-vision`.

| Call | Contract |
|---|---|
| `cypher-vision status` | Prints one JSON object `{"version": "...", "port": 1234, "running": true, "studio_connected": true}` and returns 0, also when the stage is stopped (`running: false`). Only `running` is required. The studio gives it 3 seconds. A stage that takes directions adds `worlds` and `sets` (names), `show` (`{world, set, title, break, drop}`, what was asked for) and `views` (one `{world, set, built, fps, visible}` for each page that is open and reports). |
| `cypher-vision start --studio <address>` | Starts the stage and returns 0 once it is up, within 10 seconds. |
| `cypher-vision stop` | Stops it and returns 0, within 10 seconds. |
| `cypher-vision show [--world=W] [--set=S] [--title=T] [--break=BAR] [--drop=BAR]` | Hands directions to the running stage and returns 0; with one it cannot follow it changes nothing, writes the reason to standard error and returns 1. `--drop=0` takes an announced break and drop back. Bars are those of `uhr.takt`. Called only when `status` names `sets`. |

The page server runs as a systemd user unit, so a process that `start` merely forks is ended when the studio restarts its page
server. A stage that should live on runs in a unit of its own (for example through `systemd-run --user`).

The link "Open the stage" leads to `http://127.0.0.1:<port>/` with the port that `status` reports, and with `?stream=1` when the stage
says that it is connected to the studio.

The page and an agent use the same routes: `GET /stage`, `POST /stage/start`, `POST /stage/stop` and `POST /stage/show` with a JSON object
of the directions. For an agent they are the tool `stage` of the MCP server; the skill `djk-stage` tells how to use it.
