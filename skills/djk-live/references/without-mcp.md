# Without the MCP server

Read this only if `djk-hand` is missing, or for your own scripts.

## Without the MCP server

Only if `djk-hand` is missing, and for your own scripts. The page server takes the same requests over HTTP; always send
`x-djk-quelle: cypher`, `authorization: Bearer <contents of ~/.config/cypherdj/hand.token>` (without it: 401
`schluessel_fehlt`), `x-djk-werkzeug: <tool name>` (without it a call counts as writing in the rate limit) and
`content-type: application/json`, and read the replies (`status` 1 or 2 = ok, 6 = rejected). `<PORT>` is the page
port from `djk-start --zustand`.

| What | Route and body |
|---|---|
| State, mixer, patterns | `GET /lage` |
| Pattern | `POST /strudel {"strom":1,"text":"…"}` |
| Mixer value with a ramp | `POST /regler {"pfad":"erz/1/fader","nach":-7,"takte":4}` |
| Tempo | `POST /tempo {"bpm":110}` |
| Beat FX | `POST /fx/zuweisung {"einheit":2,"kanal":"erz/1","an":true}`, then `POST /fx {"einheit":2,"art":1,"beats":0.5,"wet":0.3,"an":true}` |
| Levels | `GET /pegel?sek=2` (`median_db` is `null` on a silent channel) |
