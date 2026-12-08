// Broadcast page, pure part: rows, form conversion, reason texts, the rights hint rule. No DOM here, so the node tests need no browser.
// The reason texts repeat djk/ui/http/reasons.ts (a test compares every code of the feature); the page cannot import that file.

export const RECHTE_HINWEIS = 'Third-party music on a public stream can need licences, '
  + 'and platforms apply their own rules (Twitch has an opt-in DJ programme). This is information only.';

/** About the title the stream shows: a server that has no UTF-8 option for the mount converts it to Latin-1 and writes other characters as references. */
export const TITEL_ZEICHEN_HINWEIS = 'Titles are sent as UTF-8. An Icecast server without the mount option charset UTF-8 converts them to Latin-1, '
  + 'so listeners see characters outside it, such as the en dash, as a character reference like &#8211;. Set that option on the mount to avoid it.';

export const KLARTEXT_WARNUNG = 'Plain text: the password travels unencrypted to this server. Use TLS if the server offers it.';

/** Next to the recording toggle: the recorder holds the core's ring for as long as it runs, and a studio restart is refused while it does. */
export const AUFNAHME_HINWEIS = 'While recording, the studio cannot be restarted.';

const GRUND_TEXT = {
  sendung_ziel_unbekannt: 'no broadcast target with that name',
  ziel_ungueltig: 'the broadcast target is incomplete or has an invalid field (for example TLS on a Shoutcast target)',
  ziel_name_belegt: 'a broadcast target with that name already exists',
  ziel_passwort_fehlt: 'no password is set for this broadcast target',
  ziel_passwort_doppelpunkt: 'a Shoutcast password cannot contain a colon',
  ziel_format_nicht_moeglich: 'this server type does not accept that format',
  sendung_laeuft_schon: 'a broadcast is already running',
  sendung_laeuft_nicht: 'no broadcast is running',
  sendung_kein_ziel: 'no broadcast target is selected',
  sendung_zu_viele_profile: 'the selected targets use more than two different encoder profiles',
  sendung_agent_gesperrt: 'an agent may not start a public broadcast for this target; the owner allows it per target in the Broadcast page',
  sendung_studio_fehlt: 'the studio is not running, so there is no master to send',
  sendung_encoder_fehlt: 'the encoder program (ffmpeg) is not available',
  sendung_encoder_abgebrochen: 'the encoder stopped unexpectedly',
  quelle_anmeldung_abgelehnt: 'the server refused the credentials',
  quelle_mount_belegt: 'the mount or source slot is in use or not allowed',
  quelle_server_fehler: 'the server reported an error or answered in an unknown way',
  quelle_nicht_erreichbar: 'the server could not be reached',
  quelle_zeitueberschreitung: 'the server did not answer in time',
  quelle_titel_nicht_moeglich: 'this target does not accept title updates (for example Opus, or no usable account)',
  abgriff_luecke: 'the tap lost part of the master (counted, not fatal)',
  titel_zu_lang: 'the title is too long',
  obs_nicht_erreichbar: 'OBS could not be reached on the configured address',
  obs_anmeldung_abgelehnt: 'OBS refused the websocket password',
  obs_ausgabe_laeuft: 'the OBS output is already running',
  obs_ausgabe_laeuft_nicht: 'the OBS output is not running',
  obs_szene_unbekannt: 'OBS has no scene with that name',
  obs_version_alt: 'OBS is too old for websocket v5',
  obs_agent_gesperrt: 'an agent may not start the OBS stream; the owner allows it with the OBS switch in the Broadcast page',
  obs_anfrage_abgelehnt: 'OBS refused the request',
  quelle_senke_fehlt: 'the virtual master source could not be created',
  ziel_loeschen_laeuft: 'a broadcast target that is live cannot be changed or deleted; stop the broadcast first',
  mitschnitt_laeuft: 'a recording is already running; stop it first',
  kern_fehlt: 'the audio core is not running, so there is nothing to record; start the studio first',
  mitschnitt_fehler: 'the recorder could not start or write its file',
  nur_andreas: 'this change is only possible from the page',
  argument_ungueltig: 'an argument is missing or has the wrong type',
};

/** The text of a reason code; a code the page does not know shows as itself. */
export const grundText = (grund) => GRUND_TEXT[grund] ?? String(grund);

const ZUSTAND_TEXT = {
  idle: 'idle', connecting: 'connecting', live: 'live', reconnecting: 'reconnecting', failed: 'failed', waiting_for_studio: 'waiting for studio',
};
const FORMAT_TEXT = { mp3: 'MP3', aac: 'AAC', opus: 'Opus' };
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/** A target without what only the list adds (public flag, secret state, warning), as the save route takes it. */
export function zielOhneAnzeige(z) {
  const { oeffentlich: _o, geheim: _g, klartext_warnung: _k, ...rest } = z;
  return rest;
}

/** One row of the target list. `z` is an entry of GET /sendung/ziele. */
export function zielZeile(z) {
  const p = z.profil ?? {};
  const mount = z.typ === 'icecast' && z.mount ? z.mount : '';
  const geheim = z.geheim ?? {};
  const passwort = (art, label) => {
    const g = geheim[art] ?? { gesetzt: false };
    return { art, label, gesetzt: g.gesetzt === true, text: g.gesetzt === true ? 'set' : 'not set', ...(g.seit ? { seit: g.seit } : {}) };
  };
  return {
    name: z.name,
    art: z.typ === 'icecast' ? 'Icecast' : 'Shoutcast',
    adresse: `${z.tls ? 'https' : 'http'}://${z.host}:${z.port}${mount}`,
    profil: `${FORMAT_TEXT[p.format] ?? String(p.format)} ${p.kbit} kbit/s, ${Math.round(p.rate / 100) / 10} kHz, `
      + `gain ${p.gain_db} dB, ceiling ${p.decke_db} dB`,
    oeffentlich: z.oeffentlich === true,
    klartext: z.klartext_warnung === true,
    passwoerter: [passwort('quelle', 'Source password'), passwort('admin', 'Admin password')],
    ausgewaehlt: z.ausgewaehlt === true,
    agentDarf: z.agent_darf_starten === true,
  };
}

/** The live row of one target; `s` is its entry in the state (missing: idle). */
export function standZeile(name, s) {
  const z = s ?? { zustand: 'idle', abbrueche: 0 };
  const fehler = z.fehler ? { grund: z.fehler.grund, text: grundText(z.fehler.grund), ...(z.fehler.detail ? { detail: z.fehler.detail } : {}) } : null;
  return {
    name,
    zustand: z.zustand,
    text: ZUSTAND_TEXT[z.zustand] ?? String(z.zustand),
    klasse: `zustand zustand-${z.zustand}`,
    seit: z.seit ?? null,
    abbrueche: z.abbrueche ?? 0,
    kbit: Number.isFinite(z.kbit_s) ? `${Math.round(z.kbit_s)} kbit/s` : null,
    hoerer: Number.isFinite(z.hoerer) ? z.hoerer : null,
    hoererText: Number.isFinite(z.hoerer) ? `${z.hoerer} listener${z.hoerer === 1 ? '' : 's'}` : z.hoerer === null ? 'listeners n/a' : null,
    titel: z.titel ?? null,
    titelHinweis: z.titel_hinweis?.grund
      ? { grund: z.titel_hinweis.grund, text: grundText(z.titel_hinweis.grund), ...(z.titel_hinweis.detail ? { detail: z.titel_hinweis.detail } : {}) }
      : null,
    fehler,
  };
}

const zwei = (n) => String(n).padStart(2, '0');

/** "2026-12-07 10:00" in local time; '' for a missing or damaged time. */
export function zeitpunktText(iso) {
  const t = new Date(iso ?? NaN);
  if (!Number.isFinite(t.getTime())) return '';
  return `${t.getFullYear()}-${zwei(t.getMonth() + 1)}-${zwei(t.getDate())} ${zwei(t.getHours())}:${zwei(t.getMinutes())}`;
}

/** A length of whole seconds as "12 s", "5 min 03 s" or "1 h 03 min". */
export function dauerText(s) {
  return s < 60 ? `${s} s`
    : s < 3600 ? `${Math.floor(s / 60)} min ${zwei(s % 60)} s`
      : `${Math.floor(s / 3600)} h ${zwei(Math.floor(s % 3600 / 60))} min`;
}

/** "since 10:00:00 (5 min 03 s)": the local clock time of the start and how long ago it was; '' for a missing or damaged time. */
export function seitText(seit, jetzt) {
  const t = new Date(seit ?? NaN);
  if (!Number.isFinite(t.getTime())) return '';
  const dauer = dauerText(Math.max(0, Math.floor((jetzt.getTime() - t.getTime()) / 1000)));
  return `since ${zwei(t.getHours())}:${zwei(t.getMinutes())}:${zwei(t.getSeconds())} (${dauer})`;
}

/** One row of the history (an entry of GET /sendung/verlauf); a damaged entry gives a row with fewer parts, never an error. */
export function verlaufZeile(e, jetzt) {
  const x = e !== null && typeof e === 'object' ? e : {};
  const offen = x.offen === true;
  const von = Date.parse(x.seit);
  const bis = offen ? jetzt.getTime() : Date.parse(x.ende);
  const dauer = Number.isFinite(von) && Number.isFinite(bis) ? dauerText(Math.max(0, Math.floor((bis - von) / 1000))) : '';
  const ziele = Array.isArray(x.ziele) ? x.ziele.filter((n) => typeof n === 'string').join(', ') : '';
  const zaehler = x.abbrueche !== null && typeof x.abbrueche === 'object' ? Object.values(x.abbrueche) : [];
  const n = zaehler.filter((v) => Number.isFinite(v)).reduce((a, b) => a + b, 0);
  const abbrueche = n > 0 ? `${n} dropout${n === 1 ? '' : 's'}` : null;
  const grund = typeof x.grund === 'string' ? { grund: x.grund, text: grundText(x.grund) } : null;
  const datei = typeof x.aufnahme?.datei === 'string' ? x.aufnahme.datei.split(/[\\/]/).pop() : '';
  const geschaetzt = x.geschaetzt === true;
  const zeit = zeitpunktText(x.seit);
  const laufText = offen ? `running${dauer ? ` ${dauer}` : ''}` : dauer;
  const zusatz = [ziele, geschaetzt ? 'end estimated' : '', abbrueche ?? '', grund ? `${grund.text} (${grund.grund})` : '', datei ? `recording ${datei}` : '']
    .filter((t) => t !== '');
  return {
    id: typeof x.id === 'string' ? x.id : '', offen, geschaetzt, zeit, dauer, laufText, ziele, abbrueche, grund, aufnahme: datei === '' ? null : datei, zusatz,
    text: [zeit, laufText, ...zusatz].filter((t) => t !== '').join(' · '),
  };
}

/** The rights hint (spec 8.4) belongs to a public target that has not been dismissed. `entlassen` is an array or a Set of target names. */
export function hinweisNoetig(z, entlassen) {
  if (LOOPBACK.has(String(z.host ?? '').replace(/^\[|\]$/g, '').toLowerCase())) return false;
  const e = entlassen instanceof Set ? entlassen : new Set(entlassen ?? []);
  return !e.has(z.name);
}

const leer = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const zahl = (v) => (leer(v) ? undefined : Number(v));
const text = (v) => (leer(v) ? undefined : String(v).trim());

/** The form fields (strings, checkboxes as booleans) as the body of POST /sendung/ziel. The server judges the values; a text in a number field stays NaN. */
export function formularZuZiel(f) {
  const z = {
    name: String(f.name ?? '').trim(), typ: f.typ, host: String(f.host ?? '').trim(), port: zahl(f.port) ?? NaN,
    tls: f.tls === true, ausgewaehlt: f.ausgewaehlt === true, agent_darf_starten: f.agent_darf_starten === true,
  };
  const setze = (k, v) => { if (v !== undefined) z[k] = v; };
  if (f.typ === 'icecast') {
    const m = text(f.mount);
    setze('mount', m === undefined ? undefined : m.startsWith('/') ? m : `/${m}`);
    setze('quell_benutzer', text(f.quell_benutzer));
  } else {
    setze('sid', zahl(f.sid));
  }
  setze('admin_benutzer', text(f.admin_benutzer));
  const profil = {};
  for (const k of ['format']) if (!leer(f[k])) profil[k] = String(f[k]);
  for (const k of ['kbit', 'rate', 'gain_db', 'decke_db']) if (!leer(f[k])) profil[k] = Number(f[k]);
  if (Object.keys(profil).length > 0) z.profil = profil;
  for (const k of ['stream_name', 'genre', 'beschreibung', 'url']) setze(k, text(f[k]));
  return z;
}

/** A stored target as form fields (strings), for the edit button. */
export function zielZuFormular(z) {
  const p = z.profil ?? {};
  const s = (v) => (v === undefined || v === null ? '' : String(v));
  return {
    name: s(z.name), typ: s(z.typ), host: s(z.host), port: s(z.port), mount: s(z.mount), sid: s(z.sid), quell_benutzer: s(z.quell_benutzer),
    admin_benutzer: s(z.admin_benutzer), tls: z.tls === true, ausgewaehlt: z.ausgewaehlt === true, agent_darf_starten: z.agent_darf_starten === true,
    format: s(p.format), kbit: s(p.kbit), rate: s(p.rate), gain_db: s(p.gain_db), decke_db: s(p.decke_db),
    stream_name: s(z.stream_name), genre: s(z.genre), beschreibung: s(z.beschreibung), url: s(z.url),
  };
}

const TITEL_QUELLE = { deck: 'track on air', manuell: 'set by hand', name: 'stream name' };

/** The title the stream shows and where it comes from; null (no answer) reads as not available. */
export function titelZeile(t) {
  if (t === null || t === undefined || typeof t.titel !== 'string') return 'Title not available';
  const q = TITEL_QUELLE[t.quelle];
  return q ? `${t.titel} (${q})` : t.titel;
}

/** The text a refusal of the server shows: the reason text, the code, and the detail when there is one. */
export function antwortText(j, code) {
  const g = j?.grund ?? j?.fehler;
  if (code === 0) return 'the page server could not be reached';
  if (!g) return `request failed (${code})`;
  return `${grundText(g)} (${g}${j.detail ? `: ${j.detail}` : ''})`;
}

/** The file name of a recording path, without its folder. */
const dateiName = (pfad) => String(pfad).split(/[\\/]/).pop();

/** The reason of a recording that did not start or did not end, as text: the reason text and the code. */
const aufnahmeGrundText = (g) => `${grundText(g)} (${g})`;

/** What the page says after a start: the broadcast is up; the recording either runs (its file), did not start (why), or was not asked for. */
export function startMeldung(j) {
  if (typeof j?.aufnahme_fehler === 'string') {
    return { text: `Broadcast started, but the recording did not start: ${aufnahmeGrundText(j.aufnahme_fehler)}`, art: 'fehler' };
  }
  if (typeof j?.aufnahme?.datei === 'string') return { text: `Broadcast started, recording to ${dateiName(j.aufnahme.datei)}`, art: 'gut' };
  return { text: 'Broadcast started', art: 'gut' };
}

/** What the page says after a full stop: the file of a recording that ended with it, or why its end failed. */
export function stoppMeldung(j) {
  if (typeof j?.aufnahme_fehler === 'string') {
    return { text: `Broadcast stopped, but the recording did not end cleanly: ${aufnahmeGrundText(j.aufnahme_fehler)}`, art: 'fehler' };
  }
  if (typeof j?.aufnahme?.datei === 'string') return { text: `Broadcast stopped, recording saved to ${dateiName(j.aufnahme.datei)}`, art: 'info' };
  return { text: 'Broadcast stopped', art: 'info' };
}

/** The dismissal entry of the rights hint beside the OBS stream start. A target name cannot start with "@", so it never clashes with a target. */
export const OBS_HINWEIS_ENTLASSEN = '@obs';

/** The line of the OBS card: version, scene and running outputs, or why OBS is not there. `j` is null when the page server did not answer. */
export function obsStatusText(j) {
  if (j === null || typeof j !== 'object') return 'OBS state not available: the page server does not answer.';
  if (j.verbunden !== true) return j.grund ? `${grundText(j.grund)} (${j.grund})` : 'OBS is not connected';
  const teile = [`Connected to OBS ${j.version ?? ''}`.trim()];
  if (typeof j.szene === 'string' && j.szene !== '') teile.push(`scene ${j.szene}`);
  if (j.sendung?.aktiv === true) teile.push('streaming');
  if (j.aufnahme?.aktiv === true) teile.push(j.aufnahme.pausiert === true ? 'recording (paused)' : 'recording');
  return teile.join(' · ');
}

const ANZEIGE_PEGEL_MIN = -60;
const ANZEIGE_ADRESSE = /^http:\/\/127\.0\.0\.1:\d{1,5}\/sendung\/anzeige\.html$/;
const MONITOR_NAME = /^cypherdj_master(_[a-i])?\.monitor$/;

/**
 * What the display page shows from one answer of GET /sendung/anzeige: the title, its source in words, the level as a share of -60 to 0 dBFS for a
 * meter, and the words for the level. No answer, or one of the wrong shape, is an empty title and no signal. Silence and no signal are both `stumm`.
 */
export function anzeigeZeile(j) {
  const titel = j !== null && typeof j === 'object' && typeof j.titel === 'string' ? j.titel : '';
  const quelleText = titel !== '' ? TITEL_QUELLE[j.quelle] ?? '' : '';
  const db = j !== null && typeof j === 'object' && typeof j.pegel_db === 'number' && Number.isFinite(j.pegel_db) ? j.pegel_db : null;
  if (db === null) return { titel, quelleText, anteil: 0, pegelText: 'no signal', stumm: true };
  if (db <= ANZEIGE_PEGEL_MIN) return { titel, quelleText, anteil: 0, pegelText: 'silence', stumm: true };
  const anteil = Math.min(1, Math.round(((db - ANZEIGE_PEGEL_MIN) / -ANZEIGE_PEGEL_MIN) * 1000) / 1000);
  return { titel, quelleText, anteil, pegelText: `${db.toFixed(1)} dBFS`, stumm: false };
}

/**
 * The answer of "Prepare sources" as lines for the page: the monitor to pick in OBS and the address of the display page. A monitor name or an address of any
 * other shape than the server builds is dropped (`null`), so the page never links to something else. null when neither is usable.
 */
export function quellenAntwort(j) {
  if (j === null || typeof j !== 'object') return null;
  const monitor = typeof j.monitor === 'string' && MONITOR_NAME.test(j.monitor) ? j.monitor : null;
  const anzeige = typeof j.anzeige === 'string' && ANZEIGE_ADRESSE.test(j.anzeige) ? j.anzeige : null;
  if (monitor === null && anzeige === null) return null;
  const zeilen = [j.neu === false ? 'The silent master source is already ready.' : 'The silent master source is ready.'];
  if (monitor !== null) zeilen.push(`In OBS add an "Audio Output Capture" source and pick "Monitor of CypherDJ-Master" (${monitor}).`);
  if (anzeige !== null) zeilen.push('Add a "Browser" source with the address of the display page for the title and the level.');
  return {
    monitor, anzeige, zeilen,
    obsHinweis: j.obs_erreichbar === false ? 'OBS did not answer on the configured address. Add the two sources by hand once OBS runs.' : null,
  };
}
