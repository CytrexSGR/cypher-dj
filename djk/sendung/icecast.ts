// Icecast source client of the live-streaming feature: HTTP PUT source protocol on a raw socket (net, or tls for https targets).
// It is deliberately not Node's http client: a PUT without Content-Length goes out as Transfer-Encoding: chunked, which Icecast 2.4 does not
// read, so the chunk size lines would be broadcast as audio. Here the audio follows the header block and runs until the connection ends.
// The request carries Expect: 100-continue (Icecast 2.5 answers a PUT only then, 2.4 ignores it), and no audio byte leaves before the server's
// answer has arrived: a 2xx, or 100 Continue as the go-ahead.
// The password lives only in the Authorization header; no error, detail or message of this module carries it.
// Besides the source client the module holds the short admin GETs of the same server (title update, statistics), also with Basic credentials in a header.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { contentType } from './profile.ts';
import type { Ziel } from './target.ts';

export type QuellGrund =
  | 'quelle_anmeldung_abgelehnt' | 'quelle_mount_belegt' | 'quelle_server_fehler' | 'quelle_nicht_erreichbar' | 'quelle_zeitueberschreitung'
  | 'ziel_passwort_doppelpunkt';

export class QuellFehler extends Error {
  readonly grund: QuellGrund;
  readonly detail?: string;
  constructor(grund: QuellGrund, detail?: string) {
    super(detail ? `${grund}: ${detail}` : grund);
    this.name = 'QuellFehler';
    this.grund = grund;
    this.detail = detail;
  }
}

export interface QuellKopf { name: string; beschreibung?: string; genre?: string; url?: string; oeffentlich: boolean }
export interface QuellZugang { benutzer: string; passwort: string }
/**
 * Injectable timings: the wait for the status line (5 s, decision 9 of the plan) and the wait for the TCP connect.
 * `nachKopfMs` is for the Shoutcast client only: how long it listens for a refusal after the header block before it reports the connection as live.
 * `tls` is set by tests only (there is no page field for it): the certificate authority an https target is verified against, in place of the system store.
 * The chain and the host name are always verified; nothing in the sources switches that off.
 */
export interface QuellOptionen { zeitueberschreitungMs?: number; verbindeMs?: number; nachKopfMs?: number; tls?: TlsOptionen }

/** The test CA of an https target: a PEM text or buffer. */
export interface TlsOptionen { ca?: string | Buffer }

/** The surface every source client has (Icecast now, Shoutcast in stage 3). `ende` fires once after a live connection, never after a refused one. */
export interface Quelle {
  verbinde(): Promise<void>;
  schreibe(daten: Buffer): boolean;
  /** Bytes written that the server has not received yet: it grows while the server (or the path to it) takes nothing. */
  ausstehend(): number;
  schliesse(): void;
  on(ereignis: 'ende', f: (fehler: QuellFehler | null) => void): unknown;
}

const TCP_TABELLEN = ['/proc/net/tcp', '/proc/net/tcp6'];
const TCP_ALTER_MS = 250;   // the tables are asked for every encoder chunk of every target, and read at most this often
let tcpGelesen = -Infinity, tcpText = '';

/**
 * What a connection still holds: the node queue plus what the kernel has taken and the server has not acknowledged (tx_queue of the kernel's table).
 * The node queue alone stays empty until the kernel's send buffer is full, which at audio bit rates takes about a minute. Without that table (another
 * system) only the node queue counts.
 */
export function ausstehendAuf(socket: net.Socket | null): number {
  if (socket === null) return 0;
  const { localPort, remotePort, writableLength } = socket;
  if (localPort === undefined || remotePort === undefined) return writableLength;
  if (performance.now() - tcpGelesen >= TCP_ALTER_MS) {
    tcpGelesen = performance.now();
    tcpText = TCP_TABELLEN.map((t) => { try { return fs.readFileSync(t, 'utf8'); } catch { return ''; } }).join('');
  }
  const port = (p: number): string => p.toString(16).toUpperCase().padStart(4, '0');
  // sl local:port remote:port state(01 = established) tx_queue:rx_queue
  const zeile = new RegExp(`^ *\\d+: [0-9A-F]+:${port(localPort)} [0-9A-F]+:${port(remotePort)} 01 ([0-9A-F]+):`, 'm').exec(tcpText);
  return writableLength + (zeile ? parseInt(zeile[1], 16) : 0);
}

export const ANTWORT_MS = 5000;
export const VERBINDE_MS = 10000;
const STATUS_MAX = 80;
const KOPF_MAX = 8192;

// eslint-disable-next-line no-control-regex
const STEUER_RE = /[\u0000-\u001f\u007f]+/g;

/** A header value on one line: control characters (a line break above all) become one space. */
const einzeilig = (s: string): string => s.replace(STEUER_RE, ' ').trim();

/** Percent-encode a mount for the request line: every UTF-8 byte except the unreserved ones; the slashes stay. */
export function mountPfad(mount: string): string {
  let aus = '';
  for (const b of Buffer.from(mount, 'utf8')) {
    const c = String.fromCharCode(b);
    aus += c === '/' || /[A-Za-z0-9\-._~]/.test(c) ? c : `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return aus;
}

export class IcecastQuelle extends EventEmitter implements Quelle {
  private readonly ziel: Ziel;
  private readonly zugang: QuellZugang;
  private readonly kopf: QuellKopf;
  private readonly antwortMs: number;
  private readonly verbindeMs: number;
  private readonly tlsOpt: TlsOptionen | undefined;
  private socket: net.Socket | null = null;
  private live = false;
  private fertig = false;       // the connection is over (closed by us or by the server)
  private endeGemeldet = false;

  constructor(ziel: Ziel, zugang: QuellZugang, kopf: QuellKopf, opt: QuellOptionen = {}) {
    super();
    if (ziel.typ !== 'icecast') throw new Error('IcecastQuelle needs an icecast target');
    this.ziel = ziel;
    this.zugang = zugang;
    this.kopf = kopf;
    this.antwortMs = opt.zeitueberschreitungMs ?? ANTWORT_MS;
    this.verbindeMs = opt.verbindeMs ?? VERBINDE_MS;
    this.tlsOpt = opt.tls;
  }

  /** Remove the secret (and its Basic form) from any text that came from the network or from a socket error. */
  private rein(text: string): string {
    let t = einzeilig(text);
    const basic = Buffer.from(`${this.zugang.benutzer}:${this.zugang.passwort}`, 'utf8').toString('base64');
    for (const geheim of [this.zugang.passwort, basic]) if (geheim) t = t.split(geheim).join('***');
    return t;
  }

  private anfrage(): Buffer {
    const p = this.ziel.profil;
    const basic = Buffer.from(`${this.zugang.benutzer}:${this.zugang.passwort}`, 'utf8').toString('base64');
    const host = this.ziel.host.includes(':') ? `[${this.ziel.host}]` : this.ziel.host;
    const zeilen = [
      `PUT ${mountPfad(this.ziel.mount ?? '/')} HTTP/1.1`,
      `Host: ${host}:${this.ziel.port}`,
      `Authorization: Basic ${basic}`,
      'User-Agent: cypherdj-sendung',
      `Content-Type: ${contentType(p.format)}`,
      'Expect: 100-continue',
      `ice-name: ${einzeilig(this.kopf.name)}`,
      `ice-public: ${this.kopf.oeffentlich ? 1 : 0}`,
      `ice-bitrate: ${p.kbit}`,
      `ice-audio-info: samplerate=${p.rate};channels=2;bitrate=${p.kbit}`,
    ];
    const frei: [string, string | undefined][] = [
      ['ice-description', this.kopf.beschreibung], ['ice-genre', this.kopf.genre], ['ice-url', this.kopf.url],
    ];
    for (const [name, wert] of frei) if (wert !== undefined && einzeilig(wert) !== '') zeilen.push(`${name}: ${einzeilig(wert)}`);
    return Buffer.from(`${zeilen.join('\r\n')}\r\n\r\n`, 'utf8');
  }

  private meldeEnde(f: QuellFehler | null): void {
    if (this.endeGemeldet) return;
    this.endeGemeldet = true;
    this.emit('ende', f);
  }

  /** Connect, send the header block, wait for the status line (at most antwortMs). Resolves on a 2xx answer and only then may audio follow. */
  verbinde(): Promise<void> {
    if (this.socket) return Promise.reject(new Error('IcecastQuelle connects once'));
    return new Promise<void>((loese, lehne) => {
      let entschieden = false;
      let puffer = Buffer.alloc(0);
      let antwortTimer: NodeJS.Timeout | null = null;
      let verbindeTimer: NodeJS.Timeout | null = null;

      const sock: net.Socket = this.ziel.tls
        ? tls.connect({
          host: this.ziel.host, port: this.ziel.port, servername: net.isIP(this.ziel.host) ? undefined : this.ziel.host,
          ...(this.tlsOpt?.ca === undefined ? {} : { ca: this.tlsOpt.ca }),
        })
        : net.connect({ host: this.ziel.host, port: this.ziel.port });
      this.socket = sock;
      sock.setNoDelay(true);

      const aufraeumen = (): void => {
        if (antwortTimer) clearTimeout(antwortTimer);
        if (verbindeTimer) clearTimeout(verbindeTimer);
      };
      const scheitere = (f: QuellFehler): void => {
        if (entschieden) return;
        entschieden = true;
        aufraeumen();
        this.fertig = true;
        this.endeGemeldet = true;        // a refused connect is reported by the rejection, not by `ende`
        sock.destroy();
        lehne(f);
      };

      verbindeTimer = setTimeout(() => scheitere(new QuellFehler('quelle_nicht_erreichbar', 'connect timed out')), this.verbindeMs);

      sock.once(this.ziel.tls ? 'secureConnect' : 'connect', () => {
        if (verbindeTimer) clearTimeout(verbindeTimer);
        verbindeTimer = null;
        if (entschieden) return;
        antwortTimer = setTimeout(() => scheitere(new QuellFehler('quelle_zeitueberschreitung', 'no status line from the server')), this.antwortMs);
        sock.write(this.anfrage());
      });

      sock.on('data', (d: Buffer) => {
        if (entschieden) return;                 // after the status line the server's bytes are not needed
        puffer = Buffer.concat([puffer, d]);
        for (;;) {
          const i = puffer.indexOf(0x0a);
          if (i < 0) {
            if (puffer.length > KOPF_MAX) scheitere(new QuellFehler('quelle_server_fehler', 'status line too long'));
            return;
          }
          const zeile = puffer.subarray(0, i).toString('latin1').replace(/\r$/, '');
          puffer = puffer.subarray(i + 1);
          const m = /^HTTP\/\d(?:\.\d)?\s+(\d{3})\b/.exec(zeile);
          if (m === null) { scheitere(new QuellFehler('quelle_server_fehler', this.rein(zeile).slice(0, STATUS_MAX) || 'no HTTP answer')); return; }
          const code = Number(m[1]);
          if (code > 100 && code < 200) continue;      // other interim answers, the final one follows
          if (code >= 100 && code < 300) {              // 100 Continue is the go-ahead of Icecast 2.5, a 2xx the answer of 2.4
            entschieden = true;
            aufraeumen();
            this.live = true;
            loese();
          } else if (code === 401) scheitere(new QuellFehler('quelle_anmeldung_abgelehnt'));
          else if (code === 403) scheitere(new QuellFehler('quelle_mount_belegt'));
          else scheitere(new QuellFehler('quelle_server_fehler', this.rein(zeile).slice(0, STATUS_MAX)));
          return;
        }
      });

      sock.on('error', (e: NodeJS.ErrnoException) => {
        const detail = this.rein(e.code ?? 'connection error').slice(0, STATUS_MAX);
        if (!entschieden) { scheitere(new QuellFehler('quelle_nicht_erreichbar', detail)); return; }
        this.live = false;
        if (!this.fertig) { this.fertig = true; this.meldeEnde(new QuellFehler('quelle_nicht_erreichbar', detail)); }
      });

      sock.on('close', () => {
        if (!entschieden) { scheitere(new QuellFehler('quelle_server_fehler', 'connection closed without an answer')); return; }
        const eigenes = this.fertig;
        this.live = false;
        this.fertig = true;
        this.meldeEnde(eigenes ? null : new QuellFehler('quelle_nicht_erreichbar', 'connection closed by the server'));
      });
    });
  }

  /** Send encoded bytes. False when not live (before the answer, after the end) or when the socket buffer is full (the caller may drop). */
  schreibe(daten: Buffer): boolean {
    if (!this.live || this.fertig || !this.socket || this.socket.destroyed) return false;
    return this.socket.write(daten);
  }

  ausstehend(): number { return ausstehendAuf(this.socket); }

  /** Close our end. `ende` then reports null. Safe to call more than once and before the connect finished. */
  schliesse(): void {
    const wareFertig = this.fertig;
    this.fertig = true;
    this.live = false;
    if (this.socket) this.socket.destroy();
    if (!wareFertig && this.socket === null) this.meldeEnde(null);
  }
}

// ---- Admin GETs: title update and statistics on the Icecast admin interface of the same port ----

export interface AdminZugang { benutzer: string; passwort: string }
export const ADMIN_MS = 5000;
/** Options of the admin GETs: the time limit, a replacement User-Agent, and the test CA of an https target (as for the source client). */
export interface AdminOptionen { zeitMs?: number; agent?: string; tls?: TlsOptionen }
const ADMIN_ANTWORT_MAX = 256 * 1024;

/** A failed admin request: the error code and the host, never the URL, a header or a credential. */
export class AdminFehler extends Error {
  readonly code: string;
  readonly host: string;
  constructor(code: string, host: string) {
    super(`admin request to ${host} failed (${code})`);
    this.name = 'AdminFehler';
    this.code = code;
    this.host = host;
  }
}

/**
 * GET `pfad` (with its query) on the target's host and port, over https when the target has TLS, with Basic credentials in a header only
 * (`zugang` null: no credentials, for the Shoutcast calls whose password is part of the query). `opt.agent` replaces the User-Agent,
 * `opt.tls.ca` is the CA an https target is verified against (tests).
 * Resolves with the status code and the text for any answer (a 401 is a value); rejects with an `AdminFehler` on a connection error or after `zeitMs`.
 */
export function adminGet(
  ziel: Ziel, pfad: string, zugang: AdminZugang | null, opt: AdminOptionen = {},
): Promise<{ code: number; text: string }> {
  const zeitMs = opt.zeitMs ?? ADMIN_MS;
  return new Promise((loese, lehne) => {
    let fertig = false;
    const ende = (f: AdminFehler | null, r?: { code: number; text: string }): void => {
      if (fertig) return;
      fertig = true;
      clearTimeout(timer);
      req.destroy();
      if (f !== null) lehne(f); else loese(r!);
    };
    const basicWert = zugang === null ? null : Buffer.from(`${zugang.benutzer}:${zugang.passwort}`, 'utf8').toString('base64');
    const wo = { host: ziel.host, port: ziel.port, path: pfad, method: 'GET', agent: false as const,
      ...(ziel.tls && opt.tls?.ca !== undefined ? { ca: opt.tls.ca } : {}),
      headers: { ...(basicWert === null ? {} : { Authorization: `Basic ${basicWert}` }), 'User-Agent': opt.agent ?? 'cypherdj-sendung', Connection: 'close' } };
    let req: http.ClientRequest;
    try {
      req = (ziel.tls ? https : http).request(wo, (res) => {
        const teile: Buffer[] = [];
        let n = 0;
        res.on('data', (d: Buffer) => { n += d.length; if (n <= ADMIN_ANTWORT_MAX) teile.push(d); });
        res.on('end', () => ende(null, { code: res.statusCode ?? 0, text: Buffer.concat(teile).toString('utf8') }));
        res.on('error', (e: NodeJS.ErrnoException) => ende(new AdminFehler(e.code ?? 'ECONNRESET', ziel.host)));
        res.on('aborted', () => ende(new AdminFehler('ECONNRESET', ziel.host)));
      });
    } catch { lehne(new AdminFehler('EINVAL', ziel.host)); return; }
    const timer = setTimeout(() => ende(new AdminFehler('ETIMEDOUT', ziel.host)), zeitMs);
    req.on('error', (e: NodeJS.ErrnoException) => ende(new AdminFehler(e.code ?? 'ECONNRESET', ziel.host)));
    req.end();
  });
}

/** Percent-encode text for a query value: every UTF-8 byte except the unreserved characters. */
export function queryWert(t: string): string {
  return encodeURIComponent(t).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export type TitelErgebnis = 'ok' | 'nicht_moeglich' | 'fehler';

/**
 * Update the title of an MP3 or AAC mount (`/admin/metadata`, `mode=updinfo`, `charset=UTF-8`), trying the accounts in the given order.
 * `ok`: an account was accepted (`konto` is its index, so the caller can remember it); `nicht_moeglich`: every account was refused with 401 or 403, or
 * the server said 400 or 404 (an Ogg mount does not take URL updates); `fehler`: a timeout, a connection error or any other answer.
 */
export async function versucheTitelIcecast(
  ziel: Ziel, titel: string, zugaenge: AdminZugang[], opt: AdminOptionen = {},
): Promise<{ ergebnis: TitelErgebnis; konto?: number }> {
  const pfad = `/admin/metadata?mode=updinfo&charset=UTF-8&mount=${mountPfad(ziel.mount ?? '/')}&song=${queryWert(titel)}`;
  for (let i = 0; i < zugaenge.length; i++) {
    let r: { code: number; text: string };
    try { r = await adminGet(ziel, pfad, zugaenge[i]!, opt); } catch { return { ergebnis: 'fehler' }; }
    if (r.code >= 200 && r.code < 300) return { ergebnis: 'ok', konto: i };
    if (r.code === 401 || r.code === 403) continue;
    if (r.code === 400 || r.code === 404) return { ergebnis: 'nicht_moeglich' };
    return { ergebnis: 'fehler' };
  }
  return { ergebnis: 'nicht_moeglich' };
}

/** The result alone, for callers that do not need to know which account worked. */
export async function setzeTitelIcecast(ziel: Ziel, titel: string, zugaenge: AdminZugang[], opt: AdminOptionen = {}): Promise<TitelErgebnis> {
  return (await versucheTitelIcecast(ziel, titel, zugaenge, opt)).ergebnis;
}

// ---- Statistics: the listeners of a mount from the admin `stats.xml` ----

const XML_ENTITAET = /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g;

/** The text of an XML attribute value or element: the five named entities and numeric references decoded (one pass, so `&amp;lt;` stays `&lt;`). */
function entschluessele(t: string): string {
  return t.replace(XML_ENTITAET, (_m, e: string) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
}

/**
 * The listener count of one mount in the text of `/admin/stats.xml`: the `<listeners>` inside `<source mount="...">`, not the server total before the
 * sources. Null when the mount is not listed or the number is not a whole number of at least 0. Markup in a title is escaped by the server, so it
 * cannot open a tag of its own.
 */
export function parseStatsHoerer(xml: string, mount: string): number | null {
  const quelle = /<source\s+mount="([^"]*)"\s*>([\s\S]*?)<\/source>/g;
  for (let m = quelle.exec(xml); m !== null; m = quelle.exec(xml)) {
    if (entschluessele(m[1]!) !== mount) continue;
    const n = /<listeners>\s*(\d{1,9})\s*<\/listeners>/.exec(m[2]!);
    return n === null ? null : Number(n[1]);
  }
  return null;
}

/** The listeners of the target's mount from the server's `stats.xml` (admin account); null for anything that does not give a number. Never throws. */
export async function liesHoerer(ziel: Ziel, zugang: AdminZugang, opt: AdminOptionen = {}): Promise<number | null> {
  try {
    const r = await adminGet(ziel, '/admin/stats.xml', zugang, opt);
    return r.code >= 200 && r.code < 300 ? parseStatsHoerer(r.text, ziel.mount ?? '/') : null;
  } catch { return null; }
}
