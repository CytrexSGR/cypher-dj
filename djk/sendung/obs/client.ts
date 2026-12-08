// obs-websocket v5 client of the live-streaming feature (spec 4.7). No dependency: the Node 22 global `WebSocket` with the subprotocol
// `obswebsocket.json`. One connection per client; `verbinde()` runs Hello, Identify (with the challenge answer when OBS asks for a password) and a
// `GetVersion`; `anfrage()` connects on demand and has a timeout per request; a connection that was up and is lost is re-established by itself with
// the waiting list below (not after a refused login or a too old OBS, retrying would not help), and every pending request is rejected at the loss.
// Every timer is `unref()`ed, `schliesse()` is idempotent and leaves no timer and no pending promise behind.
// The password comes from a function (never stored in the client), is used only for the Identify hash and appears in no error text.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { schwaerze } from '../schwaerze.ts';

export type ObsGrund = 'obs_nicht_erreichbar' | 'obs_anmeldung_abgelehnt' | 'obs_version_alt' | 'obs_anfrage_abgelehnt';

export class ObsFehler extends Error {
  readonly grund: ObsGrund | string;
  readonly detail?: string;
  /** The status code OBS answered (request refusals only). */
  readonly code?: number;
  constructor(grund: ObsGrund | string, detail?: string, code?: number) {
    super(detail === undefined ? grund : `${grund}: ${detail}`);
    this.name = 'ObsFehler';
    this.grund = grund;
    if (detail !== undefined) this.detail = detail;
    if (code !== undefined) this.code = code;
  }
}

export interface ObsInfo { obsVersion: string; rpcVersion: number }

export interface ObsOptionen {
  /** `host:port` or `ws://host:port`. */
  adresse: string;
  /** The websocket password, asked for only while a login needs it; null or empty means none is set. */
  passwort: () => string | null;
  WebSocketImpl?: typeof WebSocket;
  /** Request timeout and the limit of a connection attempt (default 5000). */
  timeoutMs?: number;
  /** Waiting list of the reconnects in ms (default 1, 2, 4, 8, 16, 30 s; the last value repeats); each wait gets +-20 % jitter. */
  wartezeitenMs?: number[];
}

const UNTERPROTOKOLL = 'obswebsocket.json';
/** Events asked for at Identify: Scenes (4) and Outputs (64); nothing else is read. */
const EREIGNISSE = 4 | 64;
const WARTEZEITEN_VORGABE = [1000, 2000, 4000, 8000, 16000, 30000];
/** A connection that held this long counts as stable: the waiting list starts over at its next loss. */
const STABIL_MS = 60000;
const CLOSE_ANMELDUNG = 4009;
const CLOSE_VERSION = 4010;

const sha256Base64 = (text: string): string => crypto.createHash('sha256').update(text, 'utf8').digest('base64');

/** The Identify answer: `base64(sha256(base64(sha256(password + salt)) + challenge))`. */
export function obsAuth(passwort: string, salt: string, challenge: string): string {
  return sha256Base64(sha256Base64(passwort + salt) + challenge);
}

interface Offen { ok: (daten: unknown) => void; nein: (e: ObsFehler) => void; timer: NodeJS.Timeout }

const istObjekt = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const hart = (e: unknown): boolean => e instanceof ObsFehler && (e.grund === 'obs_anmeldung_abgelehnt' || e.grund === 'obs_version_alt');

export class ObsClient extends EventEmitter {
  private readonly url: string;
  private readonly passwort: () => string | null;
  private readonly WS: typeof WebSocket;
  private readonly timeoutMs: number;
  private readonly wartezeiten: number[];
  private ws: WebSocket | null = null;
  private bereit = false;
  private info: ObsInfo | null = null;
  private verbindung: Promise<ObsInfo> | null = null;
  private geschlossen = false;
  /** True from the first successful connection until a refused login or schliesse(): only then a failed attempt starts the waiting list. */
  private haelt = false;
  private wiederTimer: NodeJS.Timeout | null = null;
  private wartezaehler = 0;
  private seit = 0;
  private zaehler = 0;
  private readonly offen = new Map<string, Offen>();

  constructor(o: ObsOptionen) {
    super();
    this.url = /^wss?:\/\//i.test(o.adresse) ? o.adresse : `ws://${o.adresse}`;
    this.passwort = o.passwort;
    this.WS = o.WebSocketImpl ?? WebSocket;
    this.timeoutMs = o.timeoutMs ?? 5000;
    this.wartezeiten = o.wartezeitenMs !== undefined && o.wartezeitenMs.length > 0 ? o.wartezeitenMs : WARTEZEITEN_VORGABE;
  }

  /** True while an identified connection is open. */
  get verbunden(): boolean { return this.bereit; }

  /** Connect (or join the open connection or the running attempt). Rejects with an `ObsFehler`. */
  verbinde(): Promise<ObsInfo> {
    if (this.geschlossen) return Promise.reject(new ObsFehler('obs_nicht_erreichbar', 'client closed'));
    if (this.bereit && this.info !== null) return Promise.resolve(this.info);
    if (this.verbindung !== null) return this.verbindung;
    this.haltWiederverbinden();
    const p = this.oeffne();
    this.verbindung = p;
    const danach = (fehler: unknown): void => {
      if (this.verbindung === p) this.verbindung = null;
      if (fehler === undefined) return;
      if (hart(fehler)) this.haelt = false;
      else if (this.haelt && !this.geschlossen) this.planeWiederverbinden();
    };
    p.then(() => danach(undefined), (e: unknown) => danach(e));
    return p;
  }

  /** One request; connects on demand. Resolves with `responseData` (undefined when OBS sends none). */
  async anfrage<T = unknown>(typ: string, daten?: object): Promise<T> {
    if (this.geschlossen) throw new ObsFehler('obs_nicht_erreichbar', 'client closed');
    if (!this.bereit) await this.verbinde();
    const ws = this.ws;
    if (ws === null || !this.bereit) throw new ObsFehler('obs_nicht_erreichbar', 'connection lost');
    return (await this.roh(ws, typ, daten)) as T;
  }

  /** Close for good: cancels the reconnect timer, rejects every pending request, closes the socket. Safe to call again. */
  schliesse(): void {
    if (this.geschlossen) return;
    this.geschlossen = true;
    this.haelt = false;
    this.haltWiederverbinden();
    this.bereit = false;
    this.rejectAlle(new ObsFehler('obs_nicht_erreichbar', 'client closed'));
    const ws = this.ws;
    this.ws = null;
    if (ws !== null) { try { ws.close(); } catch { /* already closed */ } }
  }

  // ---- connection ---------------------------------------------------------------------------------------------------------------------------

  private oeffne(): Promise<ObsInfo> {
    return new Promise<ObsInfo>((ok, nein) => {
      let fertig = false;
      let phase: 'hello' | 'identify' | 'version' | 'bereit' = 'hello';
      let ws: WebSocket;
      const timer = setTimeout(() => ende(new ObsFehler('obs_nicht_erreichbar', 'connect timed out')), this.timeoutMs);
      timer.unref();
      const ende = (fehler: ObsFehler | null, info?: ObsInfo): void => {
        if (fertig) return;
        fertig = true;
        clearTimeout(timer);
        if (fehler !== null) {
          if (this.ws === ws) this.ws = null;
          this.bereit = false;
          try { ws?.close(); } catch { /* already closed */ }
          nein(fehler);
        } else ok(info as ObsInfo);
      };
      try { ws = new this.WS(this.url, UNTERPROTOKOLL); } catch (e) {
        ende(new ObsFehler('obs_nicht_erreichbar', this.text(e)));
        return;
      }
      this.ws = ws;
      // The Node WebSocket reports a refused or reset connection as an error event only (readyState stays 0, no close event follows), so the error
      // ends the attempt itself; after the login a close event may follow as well, and `verloren` ignores the second call.
      ws.addEventListener('error', () => {
        if (!fertig) ende(new ObsFehler('obs_nicht_erreichbar', 'connection failed'));
        else this.verloren(ws, 1006);
      });
      ws.addEventListener('close', (ev: CloseEvent) => {
        if (!fertig) {
          const code = ev.code;
          if (code === CLOSE_ANMELDUNG) ende(new ObsFehler('obs_anmeldung_abgelehnt', 'OBS refused the websocket password'));
          else if (code === CLOSE_VERSION) ende(new ObsFehler('obs_version_alt', 'OBS does not support rpc version 1'));
          else ende(new ObsFehler('obs_nicht_erreichbar', code === 1006 ? 'connection failed' : `closed during login (code ${code})`));
          return;
        }
        this.verloren(ws, ev.code);
      });
      ws.addEventListener('message', (ev: MessageEvent) => {
        let m: unknown;
        try { m = JSON.parse(String(ev.data)); } catch { return; }
        if (!istObjekt(m) || typeof m.op !== 'number' || !istObjekt(m.d)) return;
        const d = m.d;
        if (m.op === 0 && phase === 'hello') {
          if (typeof d.rpcVersion !== 'number' || d.rpcVersion < 1) { ende(new ObsFehler('obs_version_alt', 'OBS reports no rpc version 1')); return; }
          const identify: Record<string, unknown> = { rpcVersion: 1, eventSubscriptions: EREIGNISSE };
          if (istObjekt(d.authentication) && typeof d.authentication.salt === 'string' && typeof d.authentication.challenge === 'string') {
            const pw = this.passwort();
            if (pw === null || pw === '') { ende(new ObsFehler('obs_anmeldung_abgelehnt', 'OBS needs a password and none is set')); return; }
            identify.authentication = obsAuth(pw, d.authentication.salt, d.authentication.challenge);
          }
          phase = 'identify';
          ws.send(JSON.stringify({ op: 1, d: identify }));
        } else if (m.op === 2 && phase === 'identify') {
          if (typeof d.negotiatedRpcVersion === 'number' && d.negotiatedRpcVersion < 1) {
            ende(new ObsFehler('obs_version_alt', 'no common rpc version'));
            return;
          }
          phase = 'version';
          this.roh(ws, 'GetVersion').then((v) => {
            const r = istObjekt(v) ? v : {};
            if (typeof r.rpcVersion !== 'number' || r.rpcVersion < 1) { ende(new ObsFehler('obs_version_alt', 'OBS reports no rpc version 1')); return; }
            const info: ObsInfo = { obsVersion: typeof r.obsVersion === 'string' ? r.obsVersion : '', rpcVersion: r.rpcVersion };
            phase = 'bereit';
            if (fertig) return;
            this.ws = ws; this.info = info; this.bereit = true; this.haelt = true; this.seit = Date.now();
            ende(null, info);
            this.emit('verbunden', info);
          }, (e: unknown) => ende(e instanceof ObsFehler ? e : new ObsFehler('obs_nicht_erreichbar', this.text(e))));
        } else if (m.op === 5 && phase === 'bereit') {
          if (typeof d.eventType === 'string') this.emit('ereignis', d.eventType, d.eventData);
        } else if (m.op === 7) {
          this.antwort(d);
        }
      });
    });
  }

  /** A connection that had been identified ended without our doing. */
  private verloren(ws: WebSocket, code: number): void {
    if (this.ws !== ws) return;
    this.ws = null;
    const warBereit = this.bereit;
    this.bereit = false;
    this.rejectAlle(new ObsFehler('obs_nicht_erreichbar', 'connection lost'));
    if (!warBereit || this.geschlossen) return;
    if (Date.now() - this.seit >= STABIL_MS) this.wartezaehler = 0;
    if (code === CLOSE_ANMELDUNG || code === CLOSE_VERSION) this.haelt = false;
    this.emit('getrennt', code);
    if (this.haelt) this.planeWiederverbinden();
  }

  private planeWiederverbinden(): void {
    if (this.wiederTimer !== null || this.geschlossen) return;
    const basis = this.wartezeiten[Math.min(this.wartezaehler, this.wartezeiten.length - 1)];
    this.wartezaehler += 1;
    const wartezeit = Math.round(basis * (0.8 + Math.random() * 0.4));
    this.wiederTimer = setTimeout(() => {
      this.wiederTimer = null;
      if (this.geschlossen) return;
      this.verbinde().catch(() => { /* verbinde() has planned the next attempt, or stops after a refused login */ });
    }, wartezeit);
    this.wiederTimer.unref();
  }

  private haltWiederverbinden(): void {
    if (this.wiederTimer !== null) { clearTimeout(this.wiederTimer); this.wiederTimer = null; }
  }

  // ---- requests -----------------------------------------------------------------------------------------------------------------------------

  private roh(ws: WebSocket, typ: string, daten?: object): Promise<unknown> {
    return new Promise<unknown>((ok, nein) => {
      if (ws.readyState !== 1) { nein(new ObsFehler('obs_nicht_erreichbar', 'connection not open')); return; }
      const id = `r${++this.zaehler}`;
      const timer = setTimeout(() => {
        this.offen.delete(id);
        nein(new ObsFehler('obs_nicht_erreichbar', `request ${typ} timed out`));
      }, this.timeoutMs);
      timer.unref();
      this.offen.set(id, { ok, nein, timer });
      try {
        ws.send(JSON.stringify({ op: 6, d: { requestType: typ, requestId: id, ...(daten === undefined ? {} : { requestData: daten }) } }));
      } catch (e) {
        clearTimeout(timer);
        this.offen.delete(id);
        nein(new ObsFehler('obs_nicht_erreichbar', this.text(e)));
      }
    });
  }

  private antwort(d: Record<string, unknown>): void {
    const id = typeof d.requestId === 'string' ? d.requestId : '';
    const o = this.offen.get(id);
    if (o === undefined) return;
    this.offen.delete(id);
    clearTimeout(o.timer);
    const st = istObjekt(d.requestStatus) ? d.requestStatus : {};
    if (st.result === true) { o.ok(d.responseData); return; }
    const code = typeof st.code === 'number' ? st.code : 0;
    const kommentar = typeof st.comment === 'string' ? st.comment : '';
    o.nein(new ObsFehler('obs_anfrage_abgelehnt', this.text(`${code}${kommentar === '' ? '' : ` ${kommentar}`}`), code));
  }

  private rejectAlle(e: ObsFehler): void {
    for (const [id, o] of [...this.offen]) { this.offen.delete(id); clearTimeout(o.timer); o.nein(e); }
  }

  /** Text of anything that came from the network or a socket error, without the password. */
  private text(x: unknown): string {
    return schwaerze(x instanceof Error ? x.message : x, [this.passwort()]);
  }
}
