# Broadcast and collections: details

Read from the code.

## sendung

Actions: `ziele`, `stand`, `verlauf`, `start`, `stopp`, `titel`. A tool call that carries a field of another action is
refused (`ziele` only with `start`, `ziel` only with `stopp`, `titel` only with `titel`).

- `ziele`: the targets in short form (`oeffentlich`, `ausgewaehlt`, `agent_darf_starten`, `geheim` with `quelle` and
  `admin` each `gesetzt` or not). Passwords are never shown.
- `stand`: `laeuft`, `ziele` (each with `zustand`, `kbit_s`, `hoerer`), `encoder`, `beendet`. `beendet {grund, detail, um}` says why
  the last broadcast ended: read it instead of starting again.
- `verlauf`: at most 20 entries, newest first, with `gesamt`, `offen`, `geschaetzt` (listener numbers are estimates).
- `titel`: up to 200 bytes (`titel_zu_lang`, 400); `null` removes the manual title. The answer's `quelle` is `deck`,
  `manuell` or `name`. `quelle_titel_nicht_moeglich` (409) exists: a server that does not take a title.
- The agent gate: a target that is not on the same machine needs `agent_darf_starten` on the page. A test server on
  the same machine needs none.

Order of the refusals of `start`: `sendung_kein_ziel` (409), `sendung_ziel_unbekannt` (404), `ziel_ungueltig` (400),
`ziel_format_nicht_moeglich` (400), `ziel_passwort_fehlt` (409: the source password is not set; the human sets it on
the page), `sendung_zu_viele_profile` (409: more than two encoder profiles), `sendung_encoder_fehlt` (503: ffmpeg is
missing), `sendung_agent_gesperrt` (403), `sendung_studio_fehlt` (503: the studio is not up), `sendung_laeuft_schon` (409).
`stopp` without a broadcast: `sendung_laeuft_nicht` (409). `sendung_encoder_abgebrochen` (500): the encoder died.

Server side: `quelle_anmeldung_abgelehnt` (502: wrong source password), `quelle_mount_belegt` (502: another source holds the
mount), `quelle_server_fehler` (502), `quelle_nicht_erreichbar` (502), `quelle_zeitueberschreitung` (504).

A broadcast can record at the same time (a page flag; not an argument of the tool).

## obs

Actions: `stand`, `aufnahme {an}`, `szene {name}`, `sendung {an}`. `an` is only for `aufnahme` and `sendung`, `name` only for
`szene`. `stand` answers 200 with `verbunden: false` and `grund` when OBS cannot be reached.

Refusals: `obs_nicht_erreichbar` (502), `obs_anmeldung_abgelehnt` (502: password), `obs_version_alt` (502: OBS WebSocket
v5 is needed), `obs_ausgabe_laeuft` and `obs_ausgabe_laeuft_nicht` (409: start of a running or stop of a stopped
output), `obs_szene_unbekannt` (404), `obs_anfrage_abgelehnt` (502), `obs_agent_gesperrt` (403: starting the stream needs
`agent_darf_obs_senden` on the page), `argument_ungueltig` (400).

## Collections

`kollektionen` lists; `kollektion_aendern` changes. Item kinds: sample (`sha`, 64 hex), preset (`id`), device (`geraet`:
`rb338`, `surge`, `komp`, `eq`, `saett` or `bk:<graph>`) and box (`slug`; the server takes it, the tool text does not name it).
Limits: 500 items per collection, 200 collections, a name 1 to 64 characters.

Actions: `neu {name}`, `posten {hinzu?, weg?}`, `umbenennen`, `loeschen`. `erwartet` is the `geaendert` stamp you read
(`veraltet`, 409, when it changed).

| Code | HTTP | Meaning |
|---|---|---|
| (403, text names the human as owner) | 403 | removing, renaming or deleting a collection you did not make |
| `feste_kollektion` | 409 | `favourites`, `recently-used` |
| `name_ungueltig`, `slug_ungueltig`, `posten_ungueltig` | 400 | wrong field (`posten` says which item) |
| `name_vergeben` | 409 | taken |
| `zu_viele` | 409 | a limit |
| `unbekannt` | 404 | no such collection |
| `kollektion_busy`, `json_kaputt`, `kollektion_ungueltig`, `zu_gross` | 409 | try again, or the file is damaged |
| `argument_fehlt`, `aktion_unbekannt` | 400 | the tool call |

`loeschen` is destructive (rule 3 of `SKILL.md`). A deleted collection moves to the wastebasket; the human can fetch it back. A collection the human renames becomes his.
