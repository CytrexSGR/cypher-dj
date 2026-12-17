# ADR 045: The settings registry as the single source

Status: accepted and implemented. Spec: `docs/specs/2026-12-14-settings-design.md`; plan: `docs/superpowers/plans/2026-12-14-settings.md`.
Decided: the owner on 2026-12-14 (a user sets the studio up from a page, without editing a file by hand); the design by Cypher after a survey of the code.
Supersedes: nothing. It builds on ADR 044 only in that the page server routes it adds follow the same pin discipline.
Interface text: `docs/veroeffentlichung/public/SETTINGS.md` (generated).

## Context

The studio reads its settings from three kinds of places: about 180 environment names (`CYPHERDJ_*`, `DJK_*`) in shell, TypeScript, Python and C++, the keys of `kern.toml`, `leitstand.toml` and `werkstatt.toml`, and a few files with their own editors. Nothing listed them. A new setting appeared in code and nowhere else, so the public docs, the example environment file and any page that wanted to show settings were out of date the day after they were written. A page that edits settings needs the list, the default, the type and the moment a change takes effect for every one of them.

## Decision

1. **One registry.** `djk/config/einstellungen.json` holds one entry per setting the shipped code reads: id, group, English title and help, type, default, storage, who reads it, when a change takes effect, visibility. A second small registry, `djk/config/bausteine.json`, lists the building blocks (units) that can be switched.
2. **Everything else derives from it.** The page server's settings service, the settings page, the hand tool, `djk-start` (through the generated environment file) and the generated documents (`SETTINGS.md`, `umgebung.env.beispiel`) read the registry. None of them keeps its own list.
3. **A gate keeps it in step with the code.** `djk/tools/einstellungen_pruefen.py` runs in the Pins stage (`pins_follow_up.sh --pruefen`, CI quick and full). It reads the shipped code and fails when an environment name that code reads has no entry (or matches no `env_muster`; system and toolchain names are listed in `djk/tools/einstellungen_systemnamen.txt`), when an entry omits a component that reads the name, when a registry entry has no reader, when the registry and the schema of `kern.toml`, `leitstand.toml` or `werkstatt.toml` disagree on keys or defaults, when a generated document is stale, and when a unit has no pattern in `bausteine.json`.
4. **Values stay where they are.** The registry says where a value lives (`umgebung.env`, `kern.toml`, `leitstand.toml`, an existing editor); the service edits those files line by line and atomically. No new store for values. Precedence is unchanged: caller environment, then file, then the registry default.

## Consequences

- **Every new environment name the code reads needs a registry entry** in the same change, or the Pins stage fails. Build-time and test switches get `sicht: intern`, `gruppe: entwicklung`.
- **Every new systemd unit needs a `bausteine` pattern**, or the gate fails.
- **A new `kern.toml`, `leitstand.toml` or `werkstatt.toml` key** needs an entry with the same default as the schema; the cross-field rules stay in the core parser (`--konfig-pruefen`), not in the registry.
- **The docs cannot drift.** `SETTINGS.md` and `umgebung.env.beispiel` are generated; a hand edit shows up as drift in the gate.
- **Hand-editing the files still works.** The page reads what was written by hand and shows its source (default, file, environment); a value set in the caller's environment is shown as locked.
- **The cost is a table to keep.** Adding a setting takes one more entry and a regeneration; in return the page, the docs and the check need no further change.
