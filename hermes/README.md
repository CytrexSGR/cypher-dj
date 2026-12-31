# Cypher DJ for Hermes Agent: the profile `music`

`music` is a ready [Hermes Agent](https://github.com/NousResearch/hermes-agent) profile that plays and produces in a
running Cypher DJ studio. It works the same controls you have on the studio page, through the studio's MCP server
`djk-hand`. You choose the model.

The profile is a lab feature: it is not part of the proven core (see [Labs](../docs/features.md#labs)), and it can
change or be removed without notice.

What the profile carries:

- **The studio's tools.** The MCP server `djk/hand/hand.ts` of this checkout, with all its tools. Hermes keeps them behind
  its tool search, so the model loads only the ones it needs.
- **Ten skills**, from the folder [`skills/`](../skills/) of this repository (the installer copies them into the
  profile). `djk-live` (playing together with you over the decks), `djk-jam` (jamming in a module with eight tracks and scenes), `djk-production` (building a track in the arrangement),
  `track-analysis` (turning a recording into loops, stems and cue points), `djk-craft` (what to play: genres, grooves, bass,
  chords and melody, sequences, arrangement, sound and mix, as cards with patterns that play), `djk-measure` (which meter
  answers which question about the sound) `djk-set` (the library, a USB stick for CDJ players and the broadcast), `djk-release` (a finished track to delivery files: loudness, format, tags, cover),
  `djk-stage` (the visual stage cypher-vision, an optional add-on: which picture fits the music, when it changes, whether anybody sees it) and
  `session-to-track` (from a rough version to a finished track, one verdict of yours at a time).
- **An operating manual for the model** ([`SOUL.md`](music/SOUL.md)): its role in the room (it plays, you steer), how a
  piece comes about from the brief to the arc, how to work with your ear (what plays and what you like stays, a wish is
  about one element, a remark is a direction for the next phrase), the levels it keeps, the rules of the studio (read
  before you write, a refusal is an answer, your hand comes first, stop is one call) and a glossary of the German tool
  names.
- **No shell, no files, no browser.** Those toolsets are switched off in the profile. The studio is its whole workplace,
  and the studio's own limits hold for it as for every agent: it cannot press Stop Cypher and cannot touch a control
  you hold.

## Install

You need Hermes Agent 0.22 or newer, Node.js 22.18 or newer, and a source checkout of the project with the studio installed
(see [`INSTALL.md`](../INSTALL.md)). The `.deb` package does not contain the `hermes/` folder; it ships the skills only.

    bash hermes/install.sh

The script installs the profile as `music` (another name: `bash hermes/install.sh my-name`) and writes the path of this
checkout into the profile's `.env` as `CYPHER_DJ_HOME`. Running it again updates the manual and the skills and keeps your
`config.yaml` (model and settings), your keys, your sessions and the agent's memories.

After an update of the studio run it again, and if Hermes runs as a service, restart that once (`hermes gateway restart`): a running
Hermes holds the tool list of its start, and a new tool of the studio stays unknown to it.

Then choose a model and talk to it, with the studio running:

    hermes -p music setup
    hermes -p music chat

Try "what is the state of the studio?", then "build me an eight bar techno loop at 130 BPM and play it" or "give me drums".

## The agent's own notes

The skills tell the agent to write down what it learns, and each of `djk-live`, `djk-jam`, `djk-production`, `djk-craft`,
`djk-measure`, `djk-set` and `djk-stage` has a place for it: `references/own-notes.md`, shipped as a short template (what went wrong and the rule that
follows, the human's words, numbers measured here, one dated block per session). `bash hermes/install.sh` never overwrites
or moves an `own-notes.md` that differs from the template: it holds the file back while Hermes replaces the skill folders and
puts it back, and says so (`Kept your own notes`). An untouched template is replaced by the new one. Look into
`~/.hermes/profiles/music/skills/djk-live/references/own-notes.md` after a session: an agent that played a set wrote down
which tools did not do what they looked like, and those notes went back into the shipped skills.

Everything else the agent wrote into its installed skills (an edited file, a new notes file) is handled like this. A profile update replaces every skill folder whole, so before it writes the new files the installer
copies each file you or the agent changed, and each file it did not install, to `~/.hermes/profiles/music/skills-local-<date>/`
(same paths as in the skills), and prints the list and the folder. It knows what it installed from
`skills/.djk-installed.json`, a manifest of file hashes that it writes after every install; without that manifest (an install
from before this change) every file that differs from the new version is copied. Only the ten studio skills are looked at.
The new version is installed as shipped: read the copies and move back what you want to keep, or send it upstream. A profile
update through Hermes itself (`hermes profile update`) does not go through this script and replaces the skill folders without
a copy, and that includes the own notes.

## Which model

Any model Hermes can run and that calls tools reliably. The studio lists more than a hundred tools; the profile relies on
Hermes' tool search, so a model with a small context window works too. Checked on 2026-11-28 with DeepSeek V4.1 Flash
through OpenRouter: it read the studio state, created a project with a drum kit, a bass line and a pad from the
`djk-production` skill, and rendered and measured it offline, without a refused call.

What to expect from a weaker model: it guesses ids instead of reading them, repeats a refused call, or stacks several
changes into one move. The studio refuses what breaks its rules, and every call is logged (`GET /hand/log`), so
you can check what a model did. Press Stop Cypher at any time.

## A second studio or another port

The profile talks to `http://127.0.0.1:47300`. For another address change the `--seite` argument of the `djk-hand` entry in
`~/.hermes/profiles/music/config.yaml`.
