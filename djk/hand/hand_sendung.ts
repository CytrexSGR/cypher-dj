// The hand tool `sendung` (live streaming, task 10): read the broadcast targets and the state of the sender, start and stop a broadcast.
// A sibling file of the tool tables. It sends only to the routes of the `sendung` area of the page server; targets and passwords are never
// set through it (the page does that), and no answer of it carries a secret: `ziele` hands out a short form that has only the flags "is it set".
// The tool `obs` (task 21) steers an OBS next to the studio through the `/sendung/obs` routes; its address, password and agent switch are the page's.
import { type Json, httpGrund, fehlerAntwort, isObj, type Werkzeug } from './hand_core.ts';
import { langText } from './commands_help.ts';

const AKTIONEN = ['ziele', 'stand', 'start', 'stopp', 'titel', 'verlauf'] as const;
const VERLAUF_MAX = 20;
const OBS_AKTIONEN = ['stand', 'aufnahme', 'szene', 'sendung'] as const;

/** The short form of one target: where it goes, whether it is public, whether an agent may start it, and whether its secrets are set (never the secrets). */
function kurzesZiel(roh: unknown): Json | null {
  if (!isObj(roh) || typeof roh.name !== 'string') return null;
  const geheim = isObj(roh.geheim) ? roh.geheim : {};
  const gesetzt = (art: string): { gesetzt: boolean } => ({ gesetzt: isObj(geheim[art]) && geheim[art].gesetzt === true });
  return {
    name: roh.name, typ: roh.typ, host: roh.host, port: roh.port, ...(typeof roh.mount === 'string' ? { mount: roh.mount } : {}),
    oeffentlich: roh.oeffentlich === true, ausgewaehlt: roh.ausgewaehlt === true, agent_darf_starten: roh.agent_darf_starten === true,
    geheim: { quelle: gesetzt('quelle'), admin: gesetzt('admin') },
  };
}

export const WERKZEUGE_SENDUNG: Werkzeug[] = [
  { name: 'sendung', description: langText('sendung',
      'Live broadcast of the studio master to Icecast servers (the Broadcast page of the studio does the same). '
    + 'aktion ziele: the broadcast targets as {ziele: [{name, typ, host, port, mount?, oeffentlich, ausgewaehlt, agent_darf_starten, geheim: '
    + '{quelle: {gesetzt}, '
    + 'admin: {gesetzt}}}]}; '
    + 'oeffentlich = the host is not this machine, ausgewaehlt = the target goes on air with a start without ziele, '
    + 'geheim = whether the source and admin passwords are set (never the passwords). '
    + 'aktion: ziele | stand | start | stopp | titel | verlauf.',
      'Live broadcast of the studio master to Icecast servers (the Broadcast page of the studio does the same). '
    + 'aktion ziele: the broadcast targets as {ziele: [{name, typ, host, port, mount?, oeffentlich, ausgewaehlt, agent_darf_starten, geheim: {quelle: '
    + '{gesetzt}, admin: {gesetzt}}}]}; '
    + 'oeffentlich = the host is not this machine, ausgewaehlt = the target goes on air with a start without ziele, geheim = whether the source and '
    + 'admin passwords are set (never the passwords). '
    + 'aktion stand: the state of the sender as the page reads it from its state file: {laeuft, ziele: {<name>: {zustand, ...}}, encoder, beendet?}; '
    + 'laeuft false with beendet {grund, detail, um} = the sender ended by itself; while it is live, each target carries kbit_s (the bitrate it really sends) '
    + 'and hoerer (listeners of its mount, null when the admin password is not set or the server does not answer). '
    + 'aktion verlauf: the last broadcasts, newest first: {eintraege: [{id, seit, ende, grund, ziele, abbrueche: {<name>: n}, aufnahme, offen, '
    + 'geschaetzt?}], gesamt}; at most 20 entries, gesamt = how many the page holds; offen = still running; geschaetzt = the end was not seen (the sender was '
    + 'cut down) and ende is an estimate. Open to the agent. '
    + 'aktion start {ziele?}: starts the sender for the named targets (default: every target with ausgewaehlt); answers {ok, ziele, seit}. '
    + 'An agent may start a target that is not on this machine only when its switch agent_darf_starten is set on the page (a public stream is started '
    + 'by the human, by click); '
    + 'a target on this machine, such as the test server, needs no switch. Reading the targets and the state stays open to the agent. '
    + 'aktion stopp {ziel?}: ends the broadcast, or only the named target while the others go on; answers {ok}. '
    + 'aktion titel {titel}: sets the title the stream shows (the manual title wins over the track on air) as text, or titel null gives the title back '
    + 'to the studio (the track on the louder open deck, else the stream name); answers {ok, titel, quelle: deck | manuell | name, ms}; at most 200 bytes. '
    + 'Titles are not gated: an agent may set one. '
    + 'Targets and passwords are set in the page only: this tool has no field for either, and it never answers a password. '
    + 'Refusals carry fehler (the reason) and text: sendung_agent_gesperrt (403, detail = the target; an agent may not start it), sendung_kein_ziel '
    + '(409, no target is selected), '
    + 'sendung_laeuft_schon (409), sendung_laeuft_nicht (409, stopp without a running broadcast), sendung_ziel_unbekannt (404), sendung_studio_fehlt '
    + '(503, the audio core is not running), '
    + 'sendung_encoder_fehlt (503, ffmpeg is missing), sendung_encoder_abgebrochen (500, the sender or an encoder ended; detail = the last line of its log), '
    + 'sendung_zu_viele_profile (409, more than two distinct encoder profiles), ziel_passwort_fehlt (409, detail = the target; the source password is '
    + 'not set in the page), '
    + 'ziel_ungueltig (400), ziel_format_nicht_moeglich (400), argument_ungueltig (400), '
    + 'and from the server of a target: quelle_anmeldung_abgelehnt (502, wrong password), quelle_mount_belegt (502, another source holds the mount), '
    + 'quelle_server_fehler (502), '
    + 'quelle_nicht_erreichbar (502), quelle_zeitueberschreitung (504); titel answers titel_zu_lang (400, over 200 bytes).'),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: [...AKTIONEN], description: 'ziele | stand | start | stopp | titel | verlauf' },
      ziele: { type: 'array', items: { type: 'string', minLength: 1 },
        description: 'start: the target names to go on air with (default: every target with ausgewaehlt)' },
      ziel: { type: 'string', minLength: 1, description: 'stopp: end only this target' },
      titel: { type: ['string', 'null'], description: 'titel: the manual title (text, at most 200 bytes), or null to clear it' } },
      additionalProperties: false },
    lauf: async (p) => {
      const { aktion, ziele, ziel, titel } = p as { aktion?: unknown; ziele?: unknown; ziel?: unknown; titel?: unknown };
      if (typeof aktion !== 'string' || !(AKTIONEN as readonly string[]).includes(aktion)) {
        return fehlerAntwort(400, 'aktion_unbekannt', `aktion must be one of ${AKTIONEN.join(', ')}`);
      }
      if (ziele !== undefined && aktion !== 'start') {
        return fehlerAntwort(400, 'argument_ungueltig', `ziele belongs to start, not to ${aktion} (stopp takes ziel)`);
      }
      if (ziel !== undefined && aktion !== 'stopp') {
        return fehlerAntwort(400, 'argument_ungueltig', `ziel belongs to stopp, not to ${aktion} (start takes ziele)`);
      }
      if (titel !== undefined && aktion !== 'titel') {
        return fehlerAntwort(400, 'argument_ungueltig', `titel belongs to the action titel, not to ${aktion}`);
      }
      if (aktion === 'titel') {
        if (titel !== null && (typeof titel !== 'string' || titel.trim() === '')) {
          return fehlerAntwort(400, 'argument_ungueltig', 'titel must be a text, or null to clear the manual title');
        }
        return httpGrund('POST', '/sendung/titel', { titel });
      }
      if (aktion === 'ziele') {
        const r = await httpGrund('GET', '/sendung/ziele');
        if (r.code >= 400) return r;
        const liste = isObj(r.j) && Array.isArray(r.j.ziele) ? r.j.ziele : [];
        return { code: r.code, j: { ziele: liste.map(kurzesZiel).filter((z): z is Json => z !== null) } };
      }
      if (aktion === 'stand') return httpGrund('GET', '/sendung/stand');
      if (aktion === 'verlauf') {
        const r = await httpGrund('GET', '/sendung/verlauf');
        if (r.code >= 400) return r;
        const liste = isObj(r.j) && Array.isArray(r.j.eintraege) ? r.j.eintraege : [];
        return { code: r.code, j: { eintraege: liste.slice(0, VERLAUF_MAX), gesamt: liste.length } };
      }
      if (aktion === 'start') {
        if (ziele !== undefined && (!Array.isArray(ziele) || !ziele.every((n) => typeof n === 'string' && n !== ''))) {
          return fehlerAntwort(400, 'argument_ungueltig', 'ziele must be a list of target names');
        }
        return httpGrund('POST', '/sendung/start', ziele === undefined ? {} : { ziele });
      }
      if (ziel !== undefined && (typeof ziel !== 'string' || ziel === '')) return fehlerAntwort(400, 'argument_ungueltig', 'ziel must be a target name');
      return httpGrund('POST', '/sendung/stopp', ziel === undefined ? {} : { ziel });
    } },
  { name: 'obs', description: 'OBS Studio next to the studio, through its websocket (the OBS card of the Broadcast page does the same). '
    + 'aktion stand: {verbunden, adresse, passwort_gesetzt, agent_darf_obs_senden, version, szene, szenen: [name], sendung: {aktiv, wiederverbindet}, '
    + 'aufnahme: {aktiv, pausiert}}; when OBS cannot be reached the answer is still 200 with verbunden false and grund and text. Open to the agent. '
    + 'aktion aufnahme {an}: starts (an true) or stops (an false) the OBS recording; a stop answers the base name of the file as datei. '
    + 'aktion szene {name}: switches OBS to the scene of that name; answers {ok, szene}. '
    + 'aktion sendung {an}: starts or stops the OBS stream; answers {ok, aktiv}. '
    + 'An agent may start the OBS stream only when the owner has set the OBS switch agent_darf_obs_senden in the page (obs_agent_gesperrt, 403, otherwise); '
    + 'a stop, the recording and the scene are not gated. '
    + 'The address, the websocket password and the switch are set in the page only: this tool has no field for them, and it never answers a password. '
    + 'Refusals carry fehler (the reason) and text: obs_agent_gesperrt (403), obs_nicht_erreichbar (502, OBS is not running or not on the address), '
    + 'obs_anmeldung_abgelehnt (502, wrong websocket password), obs_version_alt (502, no websocket v5), obs_ausgabe_laeuft (409, the output already runs), '
    + 'obs_ausgabe_laeuft_nicht (409, the output does not run), obs_szene_unbekannt (404), obs_anfrage_abgelehnt (502, OBS refused the request), '
    + 'argument_ungueltig (400).',
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: [...OBS_AKTIONEN], description: 'stand | aufnahme | szene | sendung' },
      an: { type: 'boolean', description: 'aufnahme and sendung: true starts, false stops' },
      name: { type: 'string', minLength: 1, description: 'szene: the scene to switch to' } },
      additionalProperties: false },
    lauf: async (p) => {
      const { aktion, an, name } = p as { aktion?: unknown; an?: unknown; name?: unknown };
      if (typeof aktion !== 'string' || !(OBS_AKTIONEN as readonly string[]).includes(aktion)) {
        return fehlerAntwort(400, 'aktion_unbekannt', `aktion must be one of ${OBS_AKTIONEN.join(', ')}`);
      }
      if (an !== undefined && aktion !== 'aufnahme' && aktion !== 'sendung') {
        return fehlerAntwort(400, 'argument_ungueltig', `an belongs to aufnahme and sendung, not to ${aktion}`);
      }
      if (name !== undefined && aktion !== 'szene') return fehlerAntwort(400, 'argument_ungueltig', `name belongs to szene, not to ${aktion}`);
      if (aktion === 'stand') return httpGrund('GET', '/sendung/obs');
      if (aktion === 'szene') {
        if (typeof name !== 'string' || name === '') return fehlerAntwort(400, 'argument_ungueltig', 'name must be the name of a scene');
        return httpGrund('POST', '/sendung/obs/szene', { name });
      }
      if (typeof an !== 'boolean') return fehlerAntwort(400, 'argument_ungueltig', 'an must be true (start) or false (stop)');
      return httpGrund('POST', aktion === 'aufnahme' ? '/sendung/obs/aufnahme' : '/sendung/obs/sendung', { an });
    } },
];
