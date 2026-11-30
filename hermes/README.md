# Cypher DJ for Hermes Agent: the profile `music`

`music` is a ready [Hermes Agent](https://github.com/NousResearch/hermes-agent) profile that plays and produces in a
running Cypher DJ studio. It works the same controls you have on the studio page, through the studio's MCP server
`djk-hand`. You choose the model.

What the profile carries:

- **The studio's tools.** The MCP server `djk/hand/hand.ts` of this checkout, with all its tools. Hermes keeps them behind
  its tool search, so the model loads only the ones it needs.
- **Six skills**, from the folder [`skills/`](../skills/) of this repository (the installer copies them into the
  profile). `djk-live` (playing together with you over the decks), `djk-jam` (jamming in a module with eight tracks and scenes), `djk-production` (building a track in the arrangement),
  `track-analysis` (turning a recording into loops, stems and cue points) and `djk-craft` (what to play: genres, grooves, bass,
  chords and melody, sequences, arrangement, sound and mix, as cards with patterns that play) and `djk-measure` (which meter
  answers which question about the sound).
- **An operating manual for the model** ([`SOUL.md`](music/SOUL.md)): its role in the room (it plays, you steer), how a
  piece comes about from the brief to the arc, how to work with your ear (what plays and what you like stays, a wish is
  about one element, a remark is a direction for the next phrase), the levels it keeps, the rules of the studio (read
  before you write, a refusal is an answer, your hand comes first, stop is one call) and a glossary of the German tool
  names.
- **No shell, no files, no browser.** Those toolsets are switched off in the profile. The studio is its whole workplace,
  and the studio's own limits hold for it as for every agent: it cannot press Stop Cypher, cannot open a closed deck
  channel without a hearing check, and cannot touch a control you hold.

## Install

You need Hermes Agent 0.22 or newer, Node.js, and this checkout with the studio installed (see `INSTALL.md`).

    bash hermes/install.sh

The script installs the profile as `music` (another name: `bash hermes/install.sh my-name`) and writes the path of this
checkout into the profile's `.env` as `CYPHER_DJ_HOME`. Running it again updates the manual and the skills and keeps your
`config.yaml` (model and settings), your keys, your sessions and the agent's memories.

Then choose a model and talk to it, with the studio running:

    hermes -p music setup
    hermes -p music chat

Try "what is the state of the studio?", then "build me an eight bar techno loop at 130 BPM and play it" or "give me drums".

## The agent's own notes

The skills tell the agent to write down what surprised it, and Hermes lets it edit its skills. After a session look into
`~/.hermes/profiles/music/skills/djk-live/references/`: an agent that played a set there wrote down which tools did not
do what they looked like, and those notes went back into the shipped skills. An update of the profile replaces the whole
skill folders, notes the agent added there included, so copy what you want to keep elsewhere first, or send it upstream.

## Which model

Any model Hermes can run and that calls tools reliably. The studio lists more than a hundred tools; the profile relies on
Hermes' tool search, so a model with a small context window works too. Checked on 2026-11-28 with DeepSeek V4.1 Flash
through OpenRouter: it read the studio state, created a project with a drum kit, a bass line and a pad from the
`djk-production` skill, and rendered and measured it offline, without a refused call.

What to expect from a weaker model: it guesses ids instead of reading them, repeats a refused call, or stacks several
changes into one move. The studio refuses what breaks its rules, and every call is in the AGENT LOG panel of the page, so
you can watch what a model does and press Stop Cypher at any time.

## A second studio or another port

The profile talks to `http://127.0.0.1:47300`. For another address change the `--seite` argument of the `djk-hand` entry in
`~/.hermes/profiles/music/config.yaml`.
