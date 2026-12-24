// Live streaming from the page (spec 7 and 9): management of broadcast targets and their secrets, start, stop and state of a broadcast. The area never
// handles a stream itself: the sender (djk/sendung) runs in its own user unit (cypherdj-sendung plus the instance suffix, like REC MIX it survives a restart
// of the page server), the area writes `start.json` and `steuer.json` into the run-state folder and reads the sender's `stand.json`. Everything that creates
// or changes a target or a secret is page only (`ctx.quelle() !== 'andreas'` answers 403 nur_andreas, as areas/kits does), so an agent never handles a
// password and cannot redirect a stream.
//   GET  /sendung/ziele                  -> { ziele: [Ziel & { oeffentlich, geheim: { quelle, admin }, klartext_warnung }] }          open
//   POST /sendung/ziel {ziel, neu}       -> { ok, ziel }     neu true: the name must be free; neu false: it must exist (replaced in place)   page
//   POST /sendung/ziel/loeschen {name}   -> { ok }           the secrets of the target go with it                                       page
//   POST /sendung/geheimnis {ziel?, art, wert}   -> { ok, art, ziel?, gesetzt, seit }   art quelle | admin (with ziel) | obs (without)   page
//   POST /sendung/geheimnis/loeschen {ziel?, art} -> { ok }                                                                             page
//   POST /sendung/start {ziele?, aufnahme?} -> { ok, ziele, seit, aufnahme?, aufnahme_fehler? }  no list: the targets marked `ausgewaehlt`  page, agent (gated)
//   POST /sendung/stopp {ziel?}          -> { ok, aufnahme?, aufnahme_fehler? }  one target or all, the last one is a full stop; never gated        page, agent
//   GET  /sendung/stand                  -> SendungStand | { laeuft: false, beendet? }                                                    open
//   GET  /sendung/verlauf                -> { eintraege: VerlaufEintrag[] }   newest first; an orphan (sender killed) is closed first     open
//   POST /sendung/ziel/test {name}       -> { ok: true } | the server's reason   one second of silence, gated like start        page, agent (gated)
//   POST /sendung/testserver {aktion}    -> { port, hoeren } | { ok }   loopback Icecast in its own unit, target `test` made for it          page
//   GET  /sendung/titel                  -> { titel, quelle: deck | manuell | name, ms, vorlage, manuell }   renews a 10 s lease of the observer   open
//   POST /sendung/titel {titel}          -> { ok, titel, quelle, ms }   text: manual title; null: back to the deck rule; not gated      page, agent
//   POST /sendung/titel_vorlage {vorlage} -> { ok, vorlage }          template with {titel} and {projekt}                              page
//   GET  /sendung/obs                    -> { verbunden, adresse, passwort_gesetzt, agent_darf_obs_senden, version?, szene?, szenen?, ... }  open
//   POST /sendung/obs/einstellung {adresse?, agent_darf_obs_senden?} -> { ok, adresse, agent_darf_obs_senden }   file obs.json              page
//   POST /sendung/obs/sendung {an}       -> { ok, aktiv }    an agent's start needs the OBS switch (obs_agent_gesperrt)              page, agent (start gated)
//   POST /sendung/obs/aufnahme {an}      -> { ok, aktiv, datei? }   OBS's own recording                                                   page, agent
//   POST /sendung/obs/szene {name}       -> { ok, szene }                                                                                 page, agent
//   POST /sendung/quellen_vorbereiten    -> { monitor, anzeige, obs_erreichbar, neu }   silent master sink for OBS and its unit (sources.ts)    page
//   POST /sendung/quellen_entfernen      -> { ok }           the unit, the sink and the state files go                                          page
//   GET  /sendung/anzeige                -> { titel, quelle, pegel_db, sender }   feed of the display page; renews the title lease           open
// OBS: one ObsClient per area, made on the first OBS route and kept (its timers are unref'ed; the Bereich interface has no shutdown hook). The OBS password is
// the secret `obs` of the store, set through /sendung/geheimnis; a changed address or password drops the client so the next call logs in afresh. An OBS that
// cannot be reached is no error of the page: the read answers 200 `verbunden: false` with the reason; the writing routes answer the reason with its status.
// Start refuses in this order, each before any unit exists: no target, unknown target, an invalid target, no source password, more than two profiles,
// no encoder program, the agent gate, no studio, a broadcast already running. Only then `start.json` is written and the unit started; a unit that ends
// within the start window answers with the reason in its state file and leaves nothing behind.
// The history (`verlauf.json` in the config folder) is written here and nowhere else: the sender can die without a trace. An entry opens with the start,
// its id goes into `start.json`; a stop, a state call or the next start closes it (an end nobody saw is closed with an estimate and marked `geschaetzt`).
// Recording alongside (`aufnahme: true`): the area asks the existing REC MIX recorder, through its routes on the page server's own loopback port (no
// Origin header, so the route takes the call as the page server itself), to record the master once the sender is up. That recorder maps the core's ring for as
// long as it runs, so a studio restart (`djk-start`) is refused while a recording runs; the start answer says so (`aufnahme.ring_belegt`). A refusal of the
// recorder does not stop the broadcast: it is reported as `aufnahme_fehler: <reason>`. A full stop ends the broadcast first and the recording second. A
// recording that a run started is also stopped when its sender is found dead (state call, history call, next start), so a dead sender cannot hold the ring;
// a recording the run did not start (another file) is never touched.
// A secret value goes in, never out: no answer, list or log line carries it (the log gets the route and the reason, not the body).
// A target named in the start file of a running sender unit cannot be edited or deleted (ziel_loeschen_laeuft): the sender never sees a half-changed file.
// The spec's reason `ziel_unbekannt` is built as `sendung_ziel_unbekannt`: `ziel_unbekannt` in reasons.ts means a routing or automation target.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { fehlerKoerper } from '../../http/error_form.ts';
import { grundText } from '../../http/reasons.ts';
import type { EinheitLaeufer } from '../mitschnitt/area.ts';
import { quelleLaeufer, sendungLaeufer, testEinheitName } from './unit.ts';
import { QuellenFehler, macheQuellen } from './sources.ts';
import { ffmpegDa, starteEncoder } from '../../../sendung/encoder.ts';
import { Geheimnisse } from '../../../sendung/geheimnisse.ts';
import type { GeheimSchluessel } from '../../../sendung/geheimnisse.ts';
import { QuellFehler } from '../../../sendung/icecast.ts';
import { ObsClient, ObsFehler } from '../../../sendung/obs/client.ts';
import { obsAufnahme, obsSendung, obsStand, obsSzene } from '../../../sendung/obs/steuerung.ts';
import { macheQuelle } from '../../../sendung/source.ts';
import { einheitName, ffmpegProgramm } from '../../../sendung/paths_sendung.ts';
import { pruefeProfilZahl } from '../../../sendung/profile.ts';
import { schwaerze } from '../../../sendung/schwaerze.ts';
import { Verlauf } from '../../../sendung/history.ts';
import { istAktiv, liesStand } from '../../../sendung/state.ts';
import type { SendungStand } from '../../../sendung/state.ts';
import { ZIEL_NAME, ZielAblage, ZielFehler, istLoopback, pruefeZiel } from '../../../sendung/target.ts';
import type { Ziel } from '../../../sendung/target.ts';
import { TitelFehler, TitelVorlage, bereinigeTitel } from '../../../sendung/titel.ts';
import { TitelBeobachter } from './titel_beobachter.ts';
import type { TitelStand } from './titel_beobachter.ts';

/** Every reason of spec 9 with the HTTP status the area answers it with (`ziel_unbekannt` of the spec spelled `sendung_ziel_unbekannt`). */
export const SENDUNG_STATUS: Readonly<Record<string, number>> = {
  sendung_ziel_unbekannt: 404, ziel_ungueltig: 400, ziel_name_belegt: 409, ziel_passwort_fehlt: 409, ziel_passwort_doppelpunkt: 400,
  ziel_format_nicht_moeglich: 400, sendung_laeuft_schon: 409, sendung_laeuft_nicht: 409, sendung_kein_ziel: 409, sendung_zu_viele_profile: 409,
  sendung_agent_gesperrt: 403, sendung_studio_fehlt: 503, sendung_encoder_fehlt: 503, sendung_encoder_abgebrochen: 500, quelle_anmeldung_abgelehnt: 502,
  quelle_mount_belegt: 502, quelle_server_fehler: 502, quelle_nicht_erreichbar: 502, quelle_zeitueberschreitung: 504, quelle_titel_nicht_moeglich: 409,
  abgriff_luecke: 500, titel_zu_lang: 400, obs_nicht_erreichbar: 502, obs_anmeldung_abgelehnt: 502, obs_ausgabe_laeuft: 409, obs_ausgabe_laeuft_nicht: 409,
  obs_szene_unbekannt: 404, obs_version_alt: 502, quelle_senke_fehlt: 503, ziel_loeschen_laeuft: 409, obs_agent_gesperrt: 403, obs_anfrage_abgelehnt: 502,
};
export const SENDUNG_GRUENDE: readonly string[] = Object.keys(SENDUNG_STATUS);

/** The studio state the title observer reads: references to state the server already holds, no I/O. */
export interface Spielstand {
  decks: Record<string, { status?: number; material_id?: string } & Record<string, unknown>>;
  regler: Record<string, number>;
  containerArt: number[];
}

export interface SendungOptionen {
  konfig: () => string;                 // folder of ziele.json and the secret store
  shm: () => string;                    // run-state folder (start.json, stand.json, ...)
  instanz: string;                      // '' or a..i: unit suffix
  kernDa: () => boolean;                // the page server's own core state
  port: () => number;                   // the page server's port
  laeufer?: EinheitLaeufer;             // the seam to systemd (default: the real one); here only `aktiv` is asked
  spielstand?: () => Spielstand;        // the studio state for the title observer (default: nothing plays)
  katalogTitel?: (materialId: string) => string | null;   // catalog title of a material id; null when unknown or the index is missing
  katalogStand?: () => string | null;   // signature of the catalog file, null when missing
  projekt?: () => string | null;        // name of the open project, for the template
  titelTaktMs?: number;                 // tick of the title observer (default 1000)
  jetzt?: () => Date;
  sender?: () => ProgrammAufruf;        // the sender program (default: node and djk/sendung/sender_main.ts); tests give a fake
  testserver?: (ordner: string) => ProgrammAufruf;   // the loopback test server program (default: djk/sendung/testserver/start.ts)
  anlaufMs?: number;                    // how long a started unit must stay up to count as started (default 1500)
  stoppWarteMs?: number;                // how long the sender gets to end after the control file (default 5000)
  testserverWarteMs?: number;           // how long the test server gets to print its port (default 60000: a first run may fetch the package)
  quelle?: () => ProgrammAufruf;        // the unit of the virtual master source (default: node and djk/sendung/source_main.ts); tests give a fake
  quelleWarteMs?: number;               // how long that unit gets to report (default 8000)
}

/** A program the area starts in a user unit. */
export interface ProgrammAufruf { programm: string; args: string[] }

const SENDUNG_ORDNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'sendung');
const AUFNAHME_MS = 20_000;               // the recorder's start waits about a second, its stop up to five
const STILLE_BYTES = 48000 * 8;          // one second of float32 stereo at 48 kHz
const TEST_ZIEL = 'test';
const TEST_MOUNT = '/test.mp3';
const schlaf = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

class RouteFehler extends Error {
  readonly code: number;
  readonly grund: string;
  readonly detail?: string;
  constructor(grund: string, detail?: string, code: number = SENDUNG_STATUS[grund] ?? 400) {
    super(grund);
    this.code = code;
    this.grund = grund;
    if (detail !== undefined) this.detail = detail;
  }
}

const ARTEN_ZIEL = ['quelle', 'admin'] as const;
const istObjekt = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

const OBS_ADRESSE_VORGABE = 'ws://127.0.0.1:4455';
/** `host:port` or `ws://host:port` (also `wss`, IPv6 in brackets) as `ws://host:port`; null for anything else (a path, a query, user info, a bad port). */
export function obsAdresse(roh: string): string | null {
  const t = roh.trim();
  if (!/^(wss?:\/\/)?([A-Za-z0-9._-]+|\[[0-9A-Fa-f:.]+\])(:\d{1,5})?$/i.test(t)) return null;
  try { return new URL(/^wss?:\/\//i.test(t) ? t : `ws://${t}`).origin; } catch { return null; }
}
/** A refusal of OBS as a route refusal: the reasons of the table keep their code; anything else OBS refuses is `obs_anfrage_abgelehnt`. */
function obsRouteFehler(e: ObsFehler): RouteFehler {
  return new RouteFehler(Object.hasOwn(SENDUNG_STATUS, e.grund) ? e.grund : 'obs_anfrage_abgelehnt', e.detail);
}

export function sendungBereich(ctx: Pick<BereichKontext, 'log' | 'quelle'>, opt: SendungOptionen): Bereich {
  const laeufer = opt.laeufer ?? sendungLaeufer;
  const ablage = (): ZielAblage => new ZielAblage(opt.konfig());
  const geheimnisse = (): Geheimnisse => new Geheimnisse(opt.konfig());

  /** A text on its way out: no secret of any target or kind, in any form, and no `pass=` value. */
  const rein = (text: string): string => {
    const geheim: string[] = [];
    const benutzer: string[] = [];
    try {
      for (const z of ablage().liste()) {
        for (const art of ARTEN_ZIEL) { const pw = geheimnisse().hole({ ziel: z.name, art }); if (pw) geheim.push(pw); }
        benutzer.push(z.quell_benutzer ?? 'source', z.admin_benutzer ?? 'admin');
      }
      const obsPw = geheimnisse().hole({ art: 'obs' });
      if (obsPw) geheim.push(obsPw);
    } catch { /* an unreadable store has no secret to leak */ }
    return schwaerze(text, geheim, benutzer);
  };
  const fehler = (a: http.ServerResponse, f: RouteFehler): void => {
    ctx.log({ typ: 'sendung_abgelehnt', grund: f.grund });
    json(a, f.code, { ...fehlerKoerper(f.grund, grundText(f.grund)), ...(f.detail ? { detail: rein(f.detail) } : {}) });
  };
  const unerwartet = (a: http.ServerResponse, e: unknown): void => {
    if (e instanceof RouteFehler) return fehler(a, e);
    if (e instanceof ZielFehler) return fehler(a, new RouteFehler(e.grund, e.detail));
    if (e instanceof TitelFehler) return fehler(a, new RouteFehler(e.grund, e.detail));
    if (e instanceof ObsFehler) return fehler(a, obsRouteFehler(e));
    if (e instanceof QuellenFehler) return fehler(a, new RouteFehler(e.grund, e.detail));
    ctx.log({ typ: 'sendung_fehler', fehler: e instanceof Error ? e.name : 'unknown' });   // no message: it could quote a path or a value
    json(a, 500, fehlerKoerper('intern', grundText('intern')));
  };

  // the writing routes run one after the other: the check "is this target live" and the write that follows cannot be overtaken by another click
  let kette: Promise<unknown> = Promise.resolve();
  const seriell = <T>(f: () => Promise<T>): Promise<T> => { const n = kette.then(f, f); kette = n.catch(() => undefined); return n; };

  /** The writing routes are page only. */
  const nurSeite = (): void => { if (ctx.quelle() !== 'andreas') throw new RouteFehler('nur_andreas', undefined, 403); };
  const lies = async (q: http.IncomingMessage): Promise<Record<string, unknown>> => {
    try { return await koerper(q); } catch { throw new RouteFehler('json', undefined, 400); }
  };

  /** The names in `<shm>/start.json`; empty for a missing or damaged file. */
  const startNamen = (): string[] => {
    try {
      const n = (JSON.parse(fs.readFileSync(path.join(opt.shm(), 'start.json'), 'utf8')) as { ziele?: unknown } | null)?.ziele;
      return Array.isArray(n) ? n.filter((x): x is string => typeof x === 'string') : [];
    } catch { return []; }
  };
  /** Live means: the start file names the target and the sender unit is active (a start file left by a dead unit is stale and blocks nothing). */
  const live = async (name: string): Promise<boolean> => startNamen().includes(name) && await laeufer.aktiv(einheitName(opt.instanz));
  const nichtLive = async (name: string): Promise<void> => { if (await live(name)) throw new RouteFehler('ziel_loeschen_laeuft'); };

  const name = (d: Record<string, unknown>, feld: string): string => {
    const n = d[feld];
    if (typeof n !== 'string') throw new RouteFehler('argument_ungueltig', `${feld} must be text`);
    return n;
  };
  const kennt = (n: string): Ziel => {
    const z = ZIEL_NAME.test(n) ? ablage().hole(n) : null;
    if (!z) throw new RouteFehler('sendung_ziel_unbekannt');
    return z;
  };
  /** `art` and `ziel` of a secret route: quelle and admin belong to a target, obs to no target. An unknown kind is ziel_ungueltig (spec 7.3). */
  const schluesselAus = (d: Record<string, unknown>): { schluessel: GeheimSchluessel; ziel?: Ziel } => {
    const art = d.art;
    if (art === 'obs') {
      if (d.ziel !== undefined && d.ziel !== null) throw new RouteFehler('ziel_ungueltig', 'the OBS secret belongs to no target');
      return { schluessel: { art: 'obs' } };
    }
    if (!ARTEN_ZIEL.includes(art as typeof ARTEN_ZIEL[number])) throw new RouteFehler('ziel_ungueltig', 'art must be quelle, admin or obs');
    if (typeof d.ziel !== 'string') throw new RouteFehler('ziel_ungueltig', 'ziel must name a target');
    const ziel = kennt(d.ziel);
    return { schluessel: { ziel: ziel.name, art: art as typeof ARTEN_ZIEL[number] }, ziel };
  };

  const zeigeZiel = (z: Ziel, stand: ReturnType<Geheimnisse['stand']>): Record<string, unknown> => ({
    ...z,
    oeffentlich: !istLoopback(z.host),
    geheim: { quelle: stand[`${z.name}:quelle`] ?? { gesetzt: false }, admin: stand[`${z.name}:admin`] ?? { gesetzt: false } },
    klartext_warnung: !z.tls && !istLoopback(z.host),
  });

  const ziele: Route['handler'] = (_q, a) => {
    try {
      const stand = geheimnisse().stand();
      json(a, 200, { ziele: ablage().liste().map((z) => zeigeZiel(z, stand)) });
    } catch (e) { unerwartet(a, e); }
  };

  const zielSpeichern: Route['handler'] = async (q, a) => {
    try {
      nurSeite();
      const d = await lies(q);
      if (typeof d.neu !== 'boolean') throw new RouteFehler('argument_ungueltig', 'neu must be true or false');
      const p = pruefeZiel(d.ziel);
      if (p.ok === false) throw new RouteFehler(p.grund, p.detail);
      await seriell(async () => {
        if (!d.neu) { kennt(p.ziel.name); await nichtLive(p.ziel.name); }
        ablage().speichere(p.ziel, d.neu as boolean);
      });
      ctx.log({ typ: 'sendung_ziel', ziel: p.ziel.name, neu: d.neu });
      json(a, 200, { ok: true, ziel: ablage().hole(p.ziel.name) });
    } catch (e) { unerwartet(a, e); }
  };

  const zielLoeschen: Route['handler'] = async (q, a) => {
    try {
      nurSeite();
      const n = name(await lies(q), 'name');
      await seriell(async () => {
        kennt(n);
        await nichtLive(n);
        ablage().loesche(n);
        geheimnisse().loescheZiel(n);
      });
      ctx.log({ typ: 'sendung_ziel_geloescht', ziel: n });
      json(a, 200, { ok: true });
    } catch (e) { unerwartet(a, e); }
  };

  const geheimSetzen: Route['handler'] = async (q, a) => {
    try {
      nurSeite();
      const d = await lies(q);
      const { schluessel, ziel } = schluesselAus(d);
      const wert = d.wert;
      if (typeof wert !== 'string' || wert === '') throw new RouteFehler('argument_ungueltig', 'wert must be a non-empty text');
      if (ziel?.typ === 'shoutcast' && schluessel.art === 'quelle' && wert.includes(':')) throw new RouteFehler('ziel_passwort_doppelpunkt');
      await seriell(async () => { geheimnisse().setze(schluessel, wert); });
      if (schluessel.art === 'obs') obsVerwerfe();
      ctx.log({ typ: 'sendung_geheimnis', art: schluessel.art, ...(ziel ? { ziel: ziel.name } : {}) });
      const gesetzt = geheimnisse().stand(ziel?.name)[ziel ? `${ziel.name}:${schluessel.art}` : 'obs'];
      json(a, 200, { ok: true, art: schluessel.art, ...(ziel ? { ziel: ziel.name } : {}), gesetzt: true, ...(gesetzt?.seit ? { seit: gesetzt.seit } : {}) });
    } catch (e) { unerwartet(a, e); }
  };

  const geheimLoeschen: Route['handler'] = async (q, a) => {
    try {
      nurSeite();
      const { schluessel, ziel } = schluesselAus(await lies(q));
      await seriell(async () => { geheimnisse().loesche(schluessel); });
      if (schluessel.art === 'obs') obsVerwerfe();
      ctx.log({ typ: 'sendung_geheimnis_geloescht', art: schluessel.art, ...(ziel ? { ziel: ziel.name } : {}) });
      json(a, 200, { ok: true });
    } catch (e) { unerwartet(a, e); }
  };

  // ---- start, stop, state (task 9) ----
  const einheit = einheitName(opt.instanz);
  const testEinheit = testEinheitName(opt.instanz);
  const anlaufMs = opt.anlaufMs ?? 1500, stoppWarteMs = opt.stoppWarteMs ?? 5000, testserverWarteMs = opt.testserverWarteMs ?? 60000;
  const jetzt = opt.jetzt ?? ((): Date => new Date());
  const pfad = (n: string): string => path.join(opt.shm(), n);
  const standPfad = (): string => pfad('stand.json');
  const startPfad = (): string => pfad('start.json');
  const steuerPfad = (): string => pfad('steuer.json');
  const logPfad = (): string => pfad('sender.log');
  const entferne = (datei: string): void => { try { fs.rmSync(datei, { force: true }); } catch { /* best effort */ } };

  // ---- history of the broadcasts ----
  const verlauf = (): Verlauf => new Verlauf(path.join(opt.konfig(), 'verlauf.json'));
  /** The history must never stop a broadcast or a state call: a failed write is logged (no message) and the run goes on. */
  const verlaufTun = <T>(f: () => T, sonst: T): T => {
    try { return f(); } catch (e) { ctx.log({ typ: 'sendung_verlauf_fehler', fehler: e instanceof Error ? e.name : 'unknown' }); return sonst; }
  };
  const startVerlaufId = (): string | null => {
    try {
      const id = (JSON.parse(fs.readFileSync(startPfad(), 'utf8')) as { verlauf_id?: unknown } | null)?.verlauf_id;
      return typeof id === 'string' ? id : null;
    } catch { return null; }
  };
  const abbrueche = (st: SendungStand | null): Record<string, number> => {
    const aus: Record<string, number> = {};
    for (const [n, z] of Object.entries(st?.ziele ?? {})) if (typeof z.abbrueche === 'number') aus[n] = z.abbrueche;
    return aus;
  };
  /**
   * The unit is gone: close every open entry. The entry of the run in `start.json` takes what the state file says (the sender's own end exactly, a state that
   * still says "running" as an estimate), an older orphan ends at its start. Call it before the state and start file of the run are removed.
   */
  const schliesseOffene = (stopp: boolean): void => verlaufTun(() => {
    const v = verlauf();
    const id = startVerlaufId();
    const st = liesStand(standPfad());
    const sein = id === null ? undefined : v.liste().find((e) => e.id === id);
    if (sein?.offen) {
      if (stopp) v.beende(sein.id, { ende: jetzt().toISOString(), grund: null, abbrueche: abbrueche(st) });
      else if (st !== null && !st.laeuft) {
        v.beende(sein.id, {
          ende: st.beendet?.um ?? new Date(st.aktualisiert_ms).toISOString(), grund: st.beendet?.grund ?? null, abbrueche: abbrueche(st),
        });
      }
    }
    v.schliesseVerwaiste((e) => (e.id === id && st !== null
      ? { ende: new Date(st.aktualisiert_ms).toISOString(), grund: 'sendung_encoder_abgebrochen', abbrueche: abbrueche(st) }
      : { ende: e.seit, grund: 'sendung_encoder_abgebrochen', abbrueche: {} }));
  }, undefined);
  /** For the state and history calls: nothing to do while an entry is open and the unit runs, or while nothing is open; the queue is taken only to close. */
  const pflegeVerlauf = async (): Promise<void> => {
    if (!verlaufTun(() => verlauf().liste().some((e) => e.offen), false) || await laeufer.aktiv(einheit)) return;
    await seriell(async () => {
      if (await laeufer.aktiv(einheit)) return;
      await stoppeAufnahmen();                           // a dead sender must not keep the ring held through its recording
      schliesseOffene(false);
    });
  };

  // ---- the recorder beside the broadcast (task 19) ----
  /** A call to the REC MIX routes on the page server's own port. A connection error or a time-out answers code 0. */
  const mitschnittRuf = (methode: 'GET' | 'POST', pfadName: string): Promise<{ code: number; j: Record<string, unknown> | null }> => new Promise((ok) => {
    let fertig = false;
    const ende = (code: number, j: Record<string, unknown> | null): void => { if (!fertig) { fertig = true; ok({ code, j }); } };
    const body = methode === 'POST' ? '{}' : null;
    const req = http.request({
      host: '127.0.0.1', port: opt.port(), path: pfadName, method: methode, agent: false,
      headers: body === null ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    }, (res) => {
      const teile: Buffer[] = [];
      res.on('data', (d: Buffer) => teile.push(d));
      res.on('end', () => {
        let j: Record<string, unknown> | null = null;
        try { const x: unknown = JSON.parse(Buffer.concat(teile).toString('utf8')); if (istObjekt(x)) j = x; } catch { /* no JSON answer */ }
        ende(res.statusCode ?? 0, j);
      });
      res.on('error', () => ende(0, null));
    });
    req.setTimeout(AUFNAHME_MS, () => { req.destroy(); ende(0, null); });
    req.on('error', () => ende(0, null));
    req.end(body ?? undefined);
  });
  /** The reason of a refused recorder call: its own code, or `mitschnitt_fehler` when it could not be reached or answered something else. */
  const aufnahmeGrund = (r: { code: number; j: Record<string, unknown> | null }): string => {
    const g = r.j?.grund ?? r.j?.fehler;
    return typeof g === 'string' && g !== '' ? g : 'mitschnitt_fehler';
  };
  /**
   * Stop the recording of every open history entry that has one, when the recorder still runs exactly that file. A recording of another file (somebody's own
   * REC MIX recording) is left alone. Returns what was stopped (the recorder's file name) or why it was not possible; never throws.
   */
  const stoppeAufnahmen = async (): Promise<{ datei?: string; fehler?: string }> => {
    let aus: { datei?: string; fehler?: string } = {};
    const offene = verlaufTun(() => verlauf().liste().filter((e) => e.offen && e.aufnahme !== null), []);
    for (const e of offene) {
      const stand = await mitschnittRuf('GET', '/mitschnitt/stand');
      if (stand.code !== 200 || stand.j?.laeuft !== true || stand.j.datei !== e.aufnahme!.datei) continue;
      const r = await mitschnittRuf('POST', '/mitschnitt/stopp');
      if (r.code === 200 && typeof r.j?.datei === 'string') {
        const datei = r.j.datei;
        verlaufTun(() => verlauf().aktualisiere(e.id, { aufnahme: { datei } }), undefined);
        aus = { datei };
      } else aus = { fehler: aufnahmeGrund(r) };
    }
    return aus;
  };

  const senderAufruf = (): ProgrammAufruf => (opt.sender ?? ((): ProgrammAufruf => ({
    programm: process.execPath, args: [path.join(SENDUNG_ORDNER, 'sender_main.ts'), ...(opt.instanz ? ['--instanz', opt.instanz] : [])],
  })))();
  const testserverAufruf = (ordner: string): ProgrammAufruf => (opt.testserver ?? ((o: string): ProgrammAufruf => ({
    programm: process.execPath, args: [path.join(SENDUNG_ORDNER, 'testserver', 'start.ts'), '--ordner', o],
  })))(ordner);
  /** The environment of a unit: the instance and the program overrides when set. Nothing secret. */
  const umgebung = (): Record<string, string> => {
    const env: Record<string, string> = { CYPHERDJ_INSTANZ: opt.instanz };
    for (const k of ['CYPHERDJ_ABGRIFF', 'CYPHERDJ_FFMPEG', 'CYPHERDJ_PACTL', 'CYPHERDJ_PWCAT']) if (process.env[k]) env[k] = process.env[k]!;
    return env;
  };
  const schreibeAtomar = (datei: string, inhalt: unknown): void => {
    fs.mkdirSync(path.dirname(datei), { recursive: true, mode: 0o700 });
    const tmp = `${datei}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(inhalt), { mode: 0o600 });
    fs.renameSync(tmp, datei);
  };
  /** The last non-empty line of a text file, without any secret of the given targets; '' when it cannot be read. */
  const letzteZeile = (datei: string, ziele: Ziel[]): string => {
    let z = '';
    try { z = fs.readFileSync(datei, 'utf8').split('\n').map((x) => x.trim()).filter(Boolean).pop() ?? ''; } catch { return ''; }
    for (const ziel of ziele) {
      const pw = geheimnisse().hole({ ziel: ziel.name, art: 'quelle' });
      if (pw) z = z.split(pw).join('***');
    }
    return rein(z).slice(0, 200);
  };

  /** Targets of a start or a test: each valid and with a source password set. */
  const pruefeAuswahl = (ziele: Ziel[]): void => {
    for (const z of ziele) {
      const p = pruefeZiel(z);
      if (p.ok === false) throw new RouteFehler(p.grund, `${z.name}: ${p.detail}`);
    }
    for (const z of ziele) {
      if (!geheimnisse().hole({ ziel: z.name, art: 'quelle' })) throw new RouteFehler('ziel_passwort_fehlt', z.name);
    }
  };
  /** The agent gate (spec 7.4): an agent needs the flag `agent_darf_starten` on every non-loopback target; the page is never gated. */
  const agentTor = (ziele: Ziel[], quelle: 'cypher' | 'andreas'): void => {
    if (quelle !== 'cypher') return;
    const zu = ziele.find((z) => !istLoopback(z.host) && !z.agent_darf_starten);
    if (zu) throw new RouteFehler('sendung_agent_gesperrt', zu.name);
  };
  const encoderDa = async (): Promise<void> => { if (!(await ffmpegDa(ffmpegProgramm()))) throw new RouteFehler('sendung_encoder_fehlt'); };

  const waehle = (roh: unknown): Ziel[] => {
    let namen: string[];
    if (roh === undefined) namen = ablage().liste().filter((z) => z.ausgewaehlt).map((z) => z.name);
    else namen = roh as string[];
    namen = [...new Set(namen)];
    if (namen.length === 0) throw new RouteFehler('sendung_kein_ziel');
    return namen.map(kennt);
  };

  const startRoute: Route['handler'] = async (q, a) => {
    try {
      const quelle = ctx.quelle();                       // read before any wait: another request may change what `ctx.quelle()` answers
      const d = await lies(q);
      if (d.ziele !== undefined && (!Array.isArray(d.ziele) || !d.ziele.every((n) => typeof n === 'string'))) {
        throw new RouteFehler('argument_ungueltig', 'ziele must be a list of target names');
      }
      if (d.aufnahme !== undefined && typeof d.aufnahme !== 'boolean') throw new RouteFehler('argument_ungueltig', 'aufnahme must be true or false');
      const antwort = await seriell(async () => {
        const ziele = waehle(d.ziele);
        pruefeAuswahl(ziele);
        const zahl = pruefeProfilZahl(ziele.map((z) => z.profil));
        if (zahl.ok === false) throw new RouteFehler(zahl.grund, zahl.detail);
        await encoderDa();
        agentTor(ziele, quelle);
        if (!opt.kernDa()) throw new RouteFehler('sendung_studio_fehlt');
        if (await laeufer.aktiv(einheit)) throw new RouteFehler('sendung_laeuft_schon');
        // from here on something is started: a failure below takes it all back
        const um = jetzt();
        const namen = ziele.map((z) => z.name);
        fs.mkdirSync(opt.shm(), { recursive: true, mode: 0o700 });
        await stoppeAufnahmen();                         // the recording of an orphan holds the ring: it ends before the new run begins
        schliesseOffene(false);                          // an orphan of an earlier run ends with that run's last state: the state file goes next
        const vid = verlaufTun(() => verlauf().beginne({ seit: um.toISOString(), ziele: namen, ...(d.aufnahme === true ? { aufnahme: true } : {}) }), null);
        entferne(standPfad());                           // the state of an earlier run must not pass for this one
        entferne(steuerPfad());
        schreibeAtomar(startPfad(), {
          ziele: namen, ...(d.aufnahme === undefined ? {} : { aufnahme: d.aufnahme }), ...(vid === null ? {} : { verlauf_id: vid }),
        });
        fs.writeFileSync(logPfad(), '', { mode: 0o600 });
        const abbruch = async (f: RouteFehler): Promise<never> => {
          if (await laeufer.aktiv(einheit)) await laeufer.stopp(einheit);
          if (vid !== null) {
            verlaufTun(() => verlauf().beende(vid, { ende: jetzt().toISOString(), grund: f.grund, abbrueche: abbrueche(liesStand(standPfad())) }), undefined);
          }
          entferne(startPfad());
          throw f;
        };
        try {
          const prog = senderAufruf();
          await laeufer.start(einheit, prog.programm, prog.args, umgebung(), logPfad());
        } catch (e) {
          const grund = e instanceof Error ? e.message.slice(0, 200) : 'unit did not start';
          return abbruch(new RouteFehler('sendung_encoder_abgebrochen', letzteZeile(logPfad(), ziele) || grund));
        }
        const bis = Date.now() + anlaufMs;
        let st: SendungStand | null = null;
        let ende = false;
        for (;;) {
          const aktiv = await laeufer.aktiv(einheit);
          st = liesStand(standPfad());
          if (!aktiv || (st !== null && !st.laeuft)) { ende = true; break; }
          if (Date.now() >= bis) break;
          await schlaf(Math.min(50, Math.max(1, bis - Date.now())));
        }
        if (ende) {
          const b = st?.beendet;
          if (b) return abbruch(new RouteFehler(b.grund, b.detail));
          const code = await laeufer.ende(einheit);
          return abbruch(new RouteFehler('sendung_encoder_abgebrochen', letzteZeile(logPfad(), ziele) || `sender ended with status ${code ?? 'unknown'}`));
        }
        let aufnahme: Record<string, unknown> = {};
        if (d.aufnahme === true) {
          const r = await mitschnittRuf('POST', '/mitschnitt/start');
          if (r.code === 200 && typeof r.j?.datei === 'string') {
            const datei = r.j.datei;
            if (vid !== null) verlaufTun(() => verlauf().aktualisiere(vid, { aufnahme: { datei } }), undefined);
            aufnahme = { aufnahme: { datei, ring_belegt: true } };
          } else aufnahme = { aufnahme_fehler: aufnahmeGrund(r) };
          ctx.log({ typ: 'sendung_aufnahme', ok: 'aufnahme' in aufnahme, ...('aufnahme_fehler' in aufnahme ? { grund: aufnahme.aufnahme_fehler } : {}) });
        }
        ctx.log({ typ: 'sendung_start', ziele: namen });
        return { ok: true, ziele: namen, seit: um.toISOString(), ...aufnahme };
      });
      json(a, 200, antwort);
    } catch (e) { unerwartet(a, e); }
  };

  /** Wait until `bedingung` holds or the time is up; true when it held. */
  const warteBis = async (bedingung: () => Promise<boolean>, ms: number): Promise<boolean> => {
    const bis = Date.now() + ms;
    for (;;) {
      if (await bedingung()) return true;
      if (Date.now() >= bis) return false;
      await schlaf(Math.min(50, Math.max(1, bis - Date.now())));
    }
  };

  const stoppRoute: Route['handler'] = async (q, a) => {
    try {
      const d = await lies(q);
      if (d.ziel !== undefined && typeof d.ziel !== 'string') throw new RouteFehler('argument_ungueltig', 'ziel must be a target name');
      let aufnahme: Record<string, unknown> = {};
      await seriell(async () => {
        if (!(await laeufer.aktiv(einheit))) throw new RouteFehler('sendung_laeuft_nicht');
        if (typeof d.ziel === 'string') {
          const name = kennt(d.ziel).name;
          const namen = startNamen();
          if (!namen.includes(name)) throw new RouteFehler('sendung_laeuft_nicht');
          // the last target that still sends ends the sender, so it takes the full stop below: the answer waits for the unit, and recording and history are closed
          const st = liesStand(standPfad());
          if (namen.some((n) => n !== name && istAktiv(st?.ziele[n]?.zustand ?? 'connecting'))) {
            let frueher: unknown[] = [];
            try {
              const alt = (JSON.parse(fs.readFileSync(steuerPfad(), 'utf8')) as { stopp_ziele?: unknown }).stopp_ziele;
              if (Array.isArray(alt)) frueher = alt;
            } catch { /* none yet */ }
            schreibeAtomar(steuerPfad(), { stopp_ziele: [...new Set([...frueher.filter((n) => typeof n === 'string'), name])] });
            await warteBis(async () => !(await laeufer.aktiv(einheit)) || liesStand(standPfad())?.ziele[name]?.zustand === 'idle', stoppWarteMs);
            // the target is no longer part of the run: it can be edited or deleted while the others go on
            try {
              const start = JSON.parse(fs.readFileSync(startPfad(), 'utf8')) as object;
              schreibeAtomar(startPfad(), { ...start, ziele: namen.filter((n) => n !== name) });
            } catch { /* a run without a start file */ }
            ctx.log({ typ: 'sendung_stopp_ziel', ziel: name });
            return;
          }
        }
        schreibeAtomar(steuerPfad(), { stopp: true });
        if (!(await warteBis(async () => !(await laeufer.aktiv(einheit)), stoppWarteMs))) await laeufer.stopp(einheit);
        const aufgenommen = await stoppeAufnahmen();     // the broadcast is over, now the recording
        if (aufgenommen.datei !== undefined) aufnahme = { aufnahme: { datei: aufgenommen.datei } };
        else if (aufgenommen.fehler !== undefined) aufnahme = { aufnahme_fehler: aufgenommen.fehler };
        schliesseOffene(true);
        entferne(steuerPfad());
        entferne(startPfad());
        if (liesStand(standPfad())?.laeuft) entferne(standPfad());   // a sender that was cut down could not write its last state
        ctx.log({ typ: 'sendung_stopp' });
      });
      json(a, 200, { ok: true, ...aufnahme });
    } catch (e) { unerwartet(a, e); }
  };

  const standRoute: Route['handler'] = async (_q, a) => {
    try {
      await pflegeVerlauf();
      const aktiv = await laeufer.aktiv(einheit);
      const st = liesStand(standPfad());
      if (aktiv) {
        // the sender runs but has not written its first state yet: a minimal state, so the page can show "starting"
        return json(a, 200, st ?? {
          version: 1, laeuft: true, aktualisiert_ms: jetzt().getTime(), abgriff: { zustand: 'warte', luecken: 0, spruenge: 0 }, encoder: [], ziele: {},
        });
      }
      if (st === null) return json(a, 200, { laeuft: false });
      if (!st.laeuft) return json(a, 200, { laeuft: false, ...(st.beendet ? { beendet: st.beendet } : {}) });
      // the state says "running" but the unit is gone: it was killed (out of memory, kill), the sender could not write an end
      const code = await laeufer.ende(einheit);
      const detail = `sender ended unexpectedly (${code === null ? 'status unknown' : `status ${code}`})`;
      json(a, 200, { laeuft: false, beendet: { grund: 'sendung_encoder_abgebrochen', detail, um: new Date(st.aktualisiert_ms).toISOString() } });
    } catch (e) { unerwartet(a, e); }
  };

  const verlaufRoute: Route['handler'] = async (_q, a) => {
    try {
      await pflegeVerlauf();
      json(a, 200, { eintraege: verlaufTun(() => verlauf().liste(), []) });
    } catch (e) { unerwartet(a, e); }
  };

  // ---- test target and test server ----
  /** One second of silence through a short-lived encoder to the target, then close; the server's refusal or failure is thrown as its reason. */
  const sendeStille = async (z: Ziel, passwort: string): Promise<void> => {
    const q = macheQuelle(
      z, { benutzer: z.quell_benutzer ?? 'source', passwort },
      { name: z.stream_name ?? z.name, beschreibung: z.beschreibung, genre: z.genre, url: z.url, oeffentlich: false },
    );
    try { await q.verbinde(); } catch (e) {
      if (e instanceof QuellFehler) throw new RouteFehler(e.grund, e.detail);
      throw e;
    }
    let spaeter: QuellFehler | null = null;
    q.on('ende', (f) => { if (f !== null) spaeter = f; });
    const enc = starteEncoder(z.profil);
    let bytes = 0;
    enc.ausgang.on('data', (b: Buffer) => { bytes += b.length; q.schreibe(b); });
    enc.eingang.end(Buffer.alloc(STILLE_BYTES));
    const r = await Promise.race([enc.ende, schlaf(10000).then(() => null)]);
    if (r === null) { enc.stopp(); q.schliesse(); throw new RouteFehler('sendung_encoder_abgebrochen', 'the encoder did not finish in time'); }
    await schlaf(150);                                   // the last bytes leave the socket before it is closed
    q.schliesse();
    if (r.code !== 0 || bytes === 0) throw new RouteFehler('sendung_encoder_abgebrochen', r.letzteZeile.slice(0, 200) || `encoder status ${String(r.code)}`);
    if (spaeter !== null) throw new RouteFehler((spaeter as QuellFehler).grund, (spaeter as QuellFehler).detail);
  };

  const zielTest: Route['handler'] = async (q, a) => {
    try {
      const quelle = ctx.quelle();
      const n = name(await lies(q), 'name');
      await seriell(async () => {
        const z = kennt(n);
        pruefeAuswahl([z]);
        if (z.typ === 'shoutcast' && z.profil.format === 'opus') {
          throw new RouteFehler('ziel_format_nicht_moeglich', `${z.name}: Shoutcast does not carry Opus`);
        }
        await encoderDa();
        agentTor([z], quelle);                           // gated like start: it opens a source connection on the target
        if (await live(z.name)) throw new RouteFehler('sendung_laeuft_schon');
        await sendeStille(z, geheimnisse().hole({ ziel: z.name, art: 'quelle' })!);
      });
      ctx.log({ typ: 'sendung_ziel_test', ziel: n });
      json(a, 200, { ok: true });
    } catch (e) { unerwartet(a, e); }
  };

  /** The port the test server printed (its first JSON line in the unit's log); null before. The password files are read from the known folder. */
  const testserverPort = (): number | null => {
    let text = '';
    try { text = fs.readFileSync(pfad('testserver.log'), 'utf8'); } catch { return null; }
    for (const zeile of text.split('\n')) {
      if (!zeile.startsWith('{')) continue;
      try {
        const p = (JSON.parse(zeile) as { port?: unknown }).port;
        if (typeof p === 'number' && Number.isInteger(p) && p > 0 && p < 65536) return p;
      } catch { /* not the line we look for */ }
    }
    return null;
  };
  /** Create or update the target `test` for the running server and store its secrets; a live `test` target is left alone. */
  const richteTestZielEin = async (port: number, ordner: string): Promise<void> => {
    const vorhanden = ablage().hole(TEST_ZIEL);
    if (vorhanden && await live(TEST_ZIEL)) return;
    const roh = {
      ...(vorhanden ?? { name: TEST_ZIEL, ausgewaehlt: true }),
      typ: 'icecast', host: '127.0.0.1', port, mount: TEST_MOUNT, tls: false, quell_benutzer: 'source', admin_benutzer: 'admin',
    };
    const p = pruefeZiel(roh);
    if (p.ok === false) throw new RouteFehler(p.grund, p.detail);
    ablage().speichere(p.ziel, vorhanden === null);
    for (const [datei, art] of [['quelle-passwort.txt', 'quelle'], ['admin-passwort.txt', 'admin']] as const) {
      let wert = '';
      try { wert = fs.readFileSync(path.join(ordner, datei), 'utf8').trim(); } catch { /* an unreadable file is a missing secret */ }
      if (wert === '') { if (art === 'quelle') throw new RouteFehler('quelle_server_fehler', 'the test server wrote no source password'); continue; }
      geheimnisse().setze({ ziel: TEST_ZIEL, art }, wert);
    }
  };

  const testserverRoute: Route['handler'] = async (q, a) => {
    try {
      nurSeite();
      const d = await lies(q);
      if (d.aktion !== 'start' && d.aktion !== 'stopp') throw new RouteFehler('argument_ungueltig', 'aktion must be start or stopp');
      const antwort = await seriell(async () => {
        const laeuftSchon = await laeufer.aktiv(testEinheit);
        if (d.aktion === 'stopp') {
          if (laeuftSchon) await laeufer.stopp(testEinheit);
          return { ok: true };
        }
        const ordner = pfad('testserver');
        let port = laeuftSchon ? testserverPort() : null;
        let gestartet = false;
        if (port === null) {
          if (laeuftSchon) await laeufer.stopp(testEinheit);   // a unit without a port in its log: start clean
          if (ablage().hole(TEST_ZIEL) && await live(TEST_ZIEL)) throw new RouteFehler('ziel_loeschen_laeuft');
          fs.mkdirSync(ordner, { recursive: true, mode: 0o700 });
          fs.writeFileSync(pfad('testserver.log'), '', { mode: 0o600 });
          const prog = testserverAufruf(ordner);
          try { await laeufer.start(testEinheit, prog.programm, prog.args, umgebung(), pfad('testserver.log')); } catch (e) {
            throw new RouteFehler('quelle_server_fehler', e instanceof Error ? e.message.slice(0, 200) : 'unit did not start');
          }
          gestartet = true;
          let aktiv = true;
          await warteBis(async () => { port = testserverPort(); aktiv = await laeufer.aktiv(testEinheit); return port !== null || !aktiv; }, testserverWarteMs);
          if (port === null) {
            const zeile = letzteZeile(pfad('testserver.log'), []);
            if (aktiv) await laeufer.stopp(testEinheit);
            if (aktiv) throw new RouteFehler('quelle_zeitueberschreitung', 'the test server did not answer in time');
            throw new RouteFehler('quelle_server_fehler', zeile || 'the test server ended at once');
          }
        }
        try { await richteTestZielEin(port, ordner); } catch (e) {
          if (gestartet) await laeufer.stopp(testEinheit);   // nothing half done is left running
          throw e;
        }
        ctx.log({ typ: 'sendung_testserver', aktion: 'start' });
        return { port, hoeren: `http://127.0.0.1:${port}${TEST_MOUNT}` };
      });
      json(a, 200, antwort);
    } catch (e) { unerwartet(a, e); }
  };

  // ---- now playing and title (task 13) ----
  const LEASE_MS = 10_000, FRISCH_MS = 5000;
  const vorlage = (): TitelVorlage => new TitelVorlage(path.join(opt.konfig(), 'titel_vorlage.json'));
  /** A state file of a running sender, younger than 5 s (a file read, no call to systemd). */
  const frischerStand = (): SendungStand | null => {
    const st = liesStand(standPfad());
    return st !== null && st.laeuft && jetzt().getTime() - st.aktualisiert_ms < FRISCH_MS ? st : null;
  };
  /** The stream name: the first target of the running broadcast, else the first selected target, else `Cypher`. */
  const streamName = (): string => {
    try {
      const alle = ablage().liste();
      const z = (frischerStand() ? startNamen().map((n) => alle.find((x) => x.name === n)).find((x) => x !== undefined) : undefined)
        ?? alle.find((x) => x.ausgewaehlt);
      return z ? z.stream_name ?? z.name : 'Cypher';
    } catch { return 'Cypher'; }
  };
  const keinSpielstand: Spielstand = { decks: {}, regler: {}, containerArt: [] };
  const beobachter = new TitelBeobachter({
    spielstand: opt.spielstand ?? ((): Spielstand => keinSpielstand),
    katalogTitel: opt.katalogTitel ?? ((): null => null), katalogStand: opt.katalogStand ?? ((): null => null),
    projekt: opt.projekt ?? ((): null => null),
    datei: pfad('titel.json'), vorlage: () => vorlage().lies(), streamName, jetzt: () => jetzt().getTime(),
  });
  let leaseBis = 0;
  const tickeSicher = (): void => { try { beobachter.tick(); } catch { /* a failing studio read must not stop the timer */ } };
  // the timer wakes once a second and works only while a broadcast runs (fresh state file) or somebody looks (lease)
  const takt = setInterval(() => { if (jetzt().getTime() < leaseBis || frischerStand() !== null) tickeSicher(); }, opt.titelTaktMs ?? 1000);
  takt.unref();

  /** The current title; asking renews the 10 s lease of the observer (the title and the display feed both ask here). */
  const titelMitLease = (): TitelStand => {
    const jetztMs = jetzt().getTime();
    const hielt = jetztMs < leaseBis;
    leaseBis = jetztMs + LEASE_MS;
    if (!hielt) tickeSicher();
    return beobachter.aktuell();
  };
  const titelLesen: Route['handler'] = (_q, a) => {
    try {
      json(a, 200, { ...titelMitLease(), vorlage: vorlage().lies(), manuell: beobachter.istManuell });
    } catch (e) { unerwartet(a, e); }
  };

  const titelSetzen: Route['handler'] = async (q, a) => {
    try {
      const d = await lies(q);
      const t = d.titel;
      if (t !== null && typeof t !== 'string') throw new RouteFehler('argument_ungueltig', 'titel must be a text or null');
      if (typeof t === 'string' && bereinigeTitel(t) === '') throw new RouteFehler('argument_ungueltig', 'titel must not be empty (null clears it)');
      beobachter.setzeManuell(t as string | null);   // checked above: a text or null
      ctx.log({ typ: 'sendung_titel', manuell: t !== null });
      json(a, 200, { ok: true, ...beobachter.aktuell() });
    } catch (e) { unerwartet(a, e); }
  };

  const vorlageSetzen: Route['handler'] = async (q, a) => {
    try {
      nurSeite();
      const d = await lies(q);
      vorlage().setze(d.vorlage);
      tickeSicher();
      ctx.log({ typ: 'sendung_titel_vorlage' });
      json(a, 200, { ok: true, vorlage: vorlage().lies() });
    } catch (e) { unerwartet(a, e); }
  };

  // ---- OBS (task 21) ----
  const obsDatei = (): string => path.join(opt.konfig(), 'obs.json');
  const obsEinstellung = (): { adresse: string; agent_darf_obs_senden: boolean } => {
    try {
      const j: unknown = JSON.parse(fs.readFileSync(obsDatei(), 'utf8'));
      const adresse = istObjekt(j) && typeof j.adresse === 'string' ? obsAdresse(j.adresse) : null;
      return { adresse: adresse ?? OBS_ADRESSE_VORGABE, agent_darf_obs_senden: istObjekt(j) && j.agent_darf_obs_senden === true };
    } catch { return { adresse: OBS_ADRESSE_VORGABE, agent_darf_obs_senden: false }; }
  };
  const obsSchreibe = (e: { adresse: string; agent_darf_obs_senden: boolean }): void => {
    fs.mkdirSync(opt.konfig(), { recursive: true });
    const tmp = `${obsDatei()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(e)}\n`);
    fs.renameSync(tmp, obsDatei());
  };
  let obsKlient: { adresse: string; client: ObsClient } | null = null;
  const obsVerwerfe = (): void => { obsKlient?.client.schliesse(); obsKlient = null; };
  /** The one client of this area, made on the first OBS route; a changed address replaces it. */
  const obsHole = (): ObsClient => {
    const adresse = obsEinstellung().adresse;
    if (obsKlient === null || obsKlient.adresse !== adresse) {
      obsVerwerfe();
      obsKlient = { adresse, client: new ObsClient({ adresse, passwort: () => geheimnisse().hole({ art: 'obs' }) }) };
    }
    return obsKlient.client;
  };
  const obsAn = (d: Record<string, unknown>): boolean => {
    if (typeof d.an !== 'boolean') throw new RouteFehler('argument_ungueltig', 'an must be true or false');
    return d.an;
  };

  const obsLesen: Route['handler'] = async (_q, a) => {
    try {
      const e = obsEinstellung();
      const basis = {
        adresse: e.adresse, passwort_gesetzt: geheimnisse().stand().obs?.gesetzt === true, agent_darf_obs_senden: e.agent_darf_obs_senden,
      };
      try {
        const st = await obsStand(obsHole());
        json(a, 200, {
          verbunden: true, ...basis, version: st.obsVersion, rpc_version: st.rpcVersion, szene: st.szene, szenen: st.szenen,
          sendung: { aktiv: st.stream.aktiv, wiederverbindet: st.stream.wiederverbindet },
          aufnahme: { aktiv: st.aufnahme.aktiv, pausiert: st.aufnahme.pausiert },
        });
      } catch (f) {
        if (!(f instanceof ObsFehler)) throw f;
        const r = obsRouteFehler(f);
        json(a, 200, { verbunden: false, ...basis, grund: r.grund, text: grundText(r.grund), ...(f.detail ? { detail: rein(f.detail) } : {}) });
      }
    } catch (e) { unerwartet(a, e); }
  };

  const obsEinstellen: Route['handler'] = async (q, a) => {
    try {
      nurSeite();
      const d = await lies(q);
      if (d.adresse === undefined && d.agent_darf_obs_senden === undefined) {
        throw new RouteFehler('argument_ungueltig', 'adresse or agent_darf_obs_senden is needed');
      }
      const adresse = d.adresse === undefined ? undefined : typeof d.adresse === 'string' ? obsAdresse(d.adresse) : null;
      if (adresse === null) throw new RouteFehler('argument_ungueltig', 'adresse must be host:port or ws://host:port');
      if (d.agent_darf_obs_senden !== undefined && typeof d.agent_darf_obs_senden !== 'boolean') {
        throw new RouteFehler('argument_ungueltig', 'agent_darf_obs_senden must be true or false');
      }
      const neu = await seriell(async () => {
        const n = { ...obsEinstellung() };
        if (adresse !== undefined) n.adresse = adresse;
        if (typeof d.agent_darf_obs_senden === 'boolean') n.agent_darf_obs_senden = d.agent_darf_obs_senden;
        obsSchreibe(n);
        return n;
      });
      ctx.log({ typ: 'sendung_obs_einstellung', agent_darf_obs_senden: neu.agent_darf_obs_senden });
      json(a, 200, { ok: true, ...neu });
    } catch (e) { unerwartet(a, e); }
  };

  const obsSendungRoute: Route['handler'] = async (q, a) => {
    try {
      const quelle = ctx.quelle();                       // read before any wait, like start
      const an = obsAn(await lies(q));
      // the OBS gate (spec 7.4): an agent needs the owner's OBS switch for a start; stop is never gated, the page never is; nothing is asked of OBS before
      if (an && quelle === 'cypher' && !obsEinstellung().agent_darf_obs_senden) throw new RouteFehler('obs_agent_gesperrt');
      const r = await obsSendung(obsHole(), an);
      ctx.log({ typ: 'sendung_obs_sendung', an, quelle });
      json(a, 200, { ok: true, ...r });
    } catch (e) { unerwartet(a, e); }
  };

  const obsAufnahmeRoute: Route['handler'] = async (q, a) => {
    try {
      const an = obsAn(await lies(q));
      const r = await obsAufnahme(obsHole(), an);
      ctx.log({ typ: 'sendung_obs_aufnahme', an });
      json(a, 200, { ok: true, ...r });
    } catch (e) { unerwartet(a, e); }
  };

  const obsSzeneRoute: Route['handler'] = async (q, a) => {
    try {
      const n = (await lies(q)).name;
      if (typeof n !== 'string' || n === '') throw new RouteFehler('argument_ungueltig', 'name must be the name of a scene');
      const r = await obsSzene(obsHole(), n);
      ctx.log({ typ: 'sendung_obs_szene' });
      json(a, 200, { ok: true, ...r });
    } catch (e) { unerwartet(a, e); }
  };

  // ---- virtual master source and display page (task 22) ----
  const quellen = macheQuellen({
    instanz: opt.instanz, shm: opt.shm, laeufer: opt.laeufer ?? quelleLaeufer, kernDa: opt.kernDa, port: opt.port, umgebung, frischerStand,
    jetzt: () => jetzt().getTime(),
    aufruf: opt.quelle ?? ((): ProgrammAufruf => ({
      programm: process.execPath, args: [path.join(SENDUNG_ORDNER, 'source_main.ts'), ...(opt.instanz ? ['--instanz', opt.instanz] : [])],
    })),
    titel: titelMitLease, obsErreichbar: async () => { await obsStand(obsHole()); return true; },
    ...(opt.quelleWarteMs === undefined ? {} : { warteMs: opt.quelleWarteMs }),
  });
  const quellenVorbereiten: Route['handler'] = async (_q, a) => {
    try {
      nurSeite();
      const r = await seriell(() => quellen.vorbereite());
      ctx.log({ typ: 'sendung_quellen_vorbereitet', neu: r.neu, obs_erreichbar: r.obs_erreichbar });
      json(a, 200, r);
    } catch (e) { unerwartet(a, e); }
  };
  const quellenEntfernen: Route['handler'] = async (_q, a) => {
    try {
      nurSeite();
      await seriell(() => quellen.entferne());
      ctx.log({ typ: 'sendung_quellen_entfernt' });
      json(a, 200, { ok: true });
    } catch (e) { unerwartet(a, e); }
  };
  const anzeigeRoute: Route['handler'] = (_q, a) => {
    try { json(a, 200, quellen.anzeige()); } catch (e) { unerwartet(a, e); }
  };

  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/sendung/ziele', schutz: 'offen', handler: ziele },
    { methode: 'POST', pfad: '/sendung/ziel', schutz: 'fremdePost', handler: zielSpeichern },
    { methode: 'POST', pfad: '/sendung/ziel/loeschen', schutz: 'fremdePost', handler: zielLoeschen },
    { methode: 'POST', pfad: '/sendung/geheimnis', schutz: 'fremdePost', handler: geheimSetzen },
    { methode: 'POST', pfad: '/sendung/geheimnis/loeschen', schutz: 'fremdePost', handler: geheimLoeschen },
    { methode: 'POST', pfad: '/sendung/start', schutz: 'fremdePost', handler: startRoute },
    { methode: 'POST', pfad: '/sendung/stopp', schutz: 'fremdePost', handler: stoppRoute },
    { methode: 'GET', pfad: '/sendung/stand', schutz: 'offen', handler: standRoute },
    { methode: 'GET', pfad: '/sendung/verlauf', schutz: 'offen', handler: verlaufRoute },
    { methode: 'POST', pfad: '/sendung/ziel/test', schutz: 'fremdePost', handler: zielTest },
    { methode: 'POST', pfad: '/sendung/testserver', schutz: 'fremdePost', handler: testserverRoute },
    { methode: 'GET', pfad: '/sendung/titel', schutz: 'offen', handler: titelLesen },
    { methode: 'POST', pfad: '/sendung/titel', schutz: 'fremdePost', handler: titelSetzen },
    { methode: 'POST', pfad: '/sendung/titel_vorlage', schutz: 'fremdePost', handler: vorlageSetzen },
    { methode: 'GET', pfad: '/sendung/obs', schutz: 'offen', handler: obsLesen },
    { methode: 'POST', pfad: '/sendung/obs/einstellung', schutz: 'fremdePost', handler: obsEinstellen },
    { methode: 'POST', pfad: '/sendung/obs/sendung', schutz: 'fremdePost', handler: obsSendungRoute },
    { methode: 'POST', pfad: '/sendung/obs/aufnahme', schutz: 'fremdePost', handler: obsAufnahmeRoute },
    { methode: 'POST', pfad: '/sendung/obs/szene', schutz: 'fremdePost', handler: obsSzeneRoute },
    { methode: 'POST', pfad: '/sendung/quellen_vorbereiten', schutz: 'fremdePost', handler: quellenVorbereiten },
    { methode: 'POST', pfad: '/sendung/quellen_entfernen', schutz: 'fremdePost', handler: quellenEntfernen },
    { methode: 'GET', pfad: '/sendung/anzeige', schutz: 'offen', handler: anzeigeRoute },
  ];
  return { name: 'sendung', routen };
}
