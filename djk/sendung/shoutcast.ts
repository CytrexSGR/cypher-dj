// Shoutcast v1 source client of the live-streaming feature, plus the admin calls of a Shoutcast server (title, listeners).
// The source connection goes to the listener port plus one on a raw socket (no TLS in v1). The client sends the source password and a line feed, reads
// the answer (`OK2`, `icy-caps:11`, an empty line; extra `icy-` lines are tolerated), sends the header block, and only then audio. A taken source slot
// is announced by the server after the header block, so the client listens for a refusal for a short time before it reports the connection as live.
// The password is only written to the socket and the title URL; no error, detail or message of this module carries it.
import { EventEmitter } from 'node:events';
import net from 'node:net';
import { ANTWORT_MS, VERBINDE_MS, QuellFehler, adminGet, ausstehendAuf, queryWert } from './icecast.ts';
import type { Quelle, QuellKopf, QuellOptionen, QuellZugang, TitelErgebnis } from './icecast.ts';
import { contentType } from './profile.ts';
import type { Ziel } from './target.ts';

/** After the header block the client waits this long for a refusal (the taken-slot text arrives within milliseconds on a local server). */
export const NACH_KOPF_MS = 500;
const STATUS_MAX = 80;
const KOPF_MAX = 8192;

// eslint-disable-next-line no-control-regex
const STEUER_RE = /[\u0000-\u001f\u007f]+/g;
const einzeilig = (s: string): string => s.replace(STEUER_RE, ' ').trim();

export class ShoutcastQuelle extends EventEmitter implements Quelle {
  private readonly ziel: Ziel;
  private readonly zugang: QuellZugang;
  private readonly kopf: QuellKopf;
  private readonly antwortMs: number;
  private readonly verbindeMs: number;
  private readonly nachKopfMs: number;
  private socket: net.Socket | null = null;
  private live = false;
  private fertig = false;
  private endeGemeldet = false;

  constructor(ziel: Ziel, zugang: QuellZugang, kopf: QuellKopf, opt: QuellOptionen = {}) {
    super();
    if (ziel.typ !== 'shoutcast') throw new Error('ShoutcastQuelle needs a shoutcast target');
    this.ziel = ziel;
    this.zugang = zugang;
    this.kopf = kopf;
    this.antwortMs = opt.zeitueberschreitungMs ?? ANTWORT_MS;
    this.verbindeMs = opt.verbindeMs ?? VERBINDE_MS;
    this.nachKopfMs = opt.nachKopfMs ?? NACH_KOPF_MS;
  }

  /** Remove the password (also with the stream id suffix and in its Basic form) from text that came from the network or a socket error. */
  private rein(text: string): string {
    let t = einzeilig(text);
    const basic = Buffer.from(`${this.zugang.benutzer}:${this.zugang.passwort}`, 'utf8').toString('base64');
    for (const geheim of [this.zugang.passwort, basic]) if (geheim) t = t.split(geheim).join('***');
    return t;
  }

  private passwortZeile(): Buffer {
    const sid = this.ziel.sid ?? 1;
    return Buffer.from(`${this.zugang.passwort}${sid > 1 ? `:#${sid}` : ''}\n`, 'utf8');
  }

  private kopfBlock(): Buffer {
    const p = this.ziel.profil;
    const zeilen = [`icy-name:${einzeilig(this.kopf.name)}`];
    const frei: [string, string | undefined][] = [['icy-url', this.kopf.url], ['icy-genre', this.kopf.genre]];
    for (const [name, wert] of frei) if (wert !== undefined && einzeilig(wert) !== '') zeilen.push(`${name}:${einzeilig(wert)}`);
    zeilen.push(`icy-pub:${this.kopf.oeffentlich ? 1 : 0}`, `icy-br:${p.kbit}`, `content-type:${contentType(p.format)}`);
    return Buffer.from(`${zeilen.join('\n')}\n\n`, 'utf8');
  }

  private meldeEnde(f: QuellFehler | null): void {
    if (this.endeGemeldet) return;
    this.endeGemeldet = true;
    this.emit('ende', f);
  }

  /** The failure a text line stands for (spec 4.2): a line about the password is a refused login, any other line a server error with the line. */
  private fehlerZeile(zeile: string): QuellFehler {
    if (/pass/i.test(zeile)) return new QuellFehler('quelle_anmeldung_abgelehnt');
    return new QuellFehler('quelle_server_fehler', this.rein(zeile).slice(0, STATUS_MAX) || 'unreadable answer');
  }

  /** The failure after the header block: the 403 of a taken slot, other status lines and text as in `fehlerZeile`. */
  private fehlerNachKopf(zeile: string): QuellFehler {
    const m = /^HTTP\/\d(?:\.\d)?\s+(\d{3})\b/.exec(zeile);
    if (m !== null && m[1] === '403') return new QuellFehler('quelle_mount_belegt');
    if (m !== null && m[1] === '401') return new QuellFehler('quelle_anmeldung_abgelehnt');
    return this.fehlerZeile(zeile);
  }

  /**
   * Connect to the source port, log in, read the answer, send the header block, listen for a refusal for `nachKopfMs`. Resolves when the connection is
   * live; only then may audio follow.
   */
  verbinde(): Promise<void> {
    if (this.socket) return Promise.reject(new Error('ShoutcastQuelle connects once'));
    if (this.zugang.passwort.includes(':')) return Promise.reject(new QuellFehler('ziel_passwort_doppelpunkt'));
    const quellPort = this.ziel.port + 1;
    if (quellPort > 65535) return Promise.reject(new QuellFehler('quelle_nicht_erreichbar', 'source port out of range'));
    return new Promise<void>((loese, lehne) => {
      let entschieden = false;
      let puffer = Buffer.alloc(0);
      let phase: 'antwort' | 'block' | 'nach_kopf' | 'live' = 'antwort';
      let antwortTimer: NodeJS.Timeout | null = null;
      let verbindeTimer: NodeJS.Timeout | null = null;
      let graceTimer: NodeJS.Timeout | null = null;

      const sock = net.connect({ host: this.ziel.host, port: quellPort });
      this.socket = sock;
      sock.setNoDelay(true);

      const aufraeumen = (): void => {
        for (const x of [antwortTimer, verbindeTimer, graceTimer]) if (x) clearTimeout(x);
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

      sock.once('connect', () => {
        if (verbindeTimer) clearTimeout(verbindeTimer);
        verbindeTimer = null;
        if (entschieden) return;
        antwortTimer = setTimeout(() => scheitere(new QuellFehler('quelle_zeitueberschreitung', 'no answer from the server')), this.antwortMs);
        sock.write(this.passwortZeile());
      });

      const zeileFertig = (zeile: string): void => {
        if (phase === 'antwort') {
          if (!/^OK2$/i.test(zeile)) { scheitere(this.fehlerZeile(zeile)); return; }
          phase = 'block';
        } else if (phase === 'block') {
          if (zeile !== '') return;                // `icy-caps:11` and any other `icy-` line of the block
          if (antwortTimer) clearTimeout(antwortTimer);
          antwortTimer = null;
          phase = 'nach_kopf';
          sock.write(this.kopfBlock());
          graceTimer = setTimeout(() => {
            if (entschieden) return;
            entschieden = true;
            phase = 'live';
            this.live = true;
            aufraeumen();
            loese();
          }, this.nachKopfMs);
        } else if (phase === 'nach_kopf') {
          if (zeile !== '') scheitere(this.fehlerNachKopf(zeile));
        }
      };

      sock.on('data', (d: Buffer) => {
        if (entschieden) return;                   // once live, the server's bytes are not needed
        puffer = Buffer.concat([puffer, d]);
        for (;;) {
          const i = puffer.indexOf(0x0a);
          if (i < 0) {
            if (puffer.length > KOPF_MAX) scheitere(new QuellFehler('quelle_server_fehler', 'answer line too long'));
            return;
          }
          const zeile = puffer.subarray(0, i).toString('latin1').replace(/\r$/, '');
          puffer = puffer.subarray(i + 1);
          zeileFertig(zeile);
          if (entschieden) return;
        }
      });

      sock.on('error', (e: NodeJS.ErrnoException) => {
        const detail = this.rein(e.code ?? 'connection error').slice(0, STATUS_MAX);
        if (!entschieden) { scheitere(new QuellFehler('quelle_nicht_erreichbar', detail)); return; }
        this.live = false;
        if (!this.fertig) { this.fertig = true; this.meldeEnde(new QuellFehler('quelle_nicht_erreichbar', detail)); }
      });

      sock.on('close', () => {
        if (!entschieden) {
          // a text without a line break (no answer to a refusal) is the line; otherwise a close before the answer says nothing
          const rest = puffer.toString('latin1').trim();
          if (phase === 'antwort' && rest !== '') { scheitere(this.fehlerZeile(rest)); return; }
          scheitere(new QuellFehler('quelle_server_fehler', phase === 'antwort' ? 'connection closed without an answer' : 'connection closed after the login'));
          return;
        }
        const eigenes = this.fertig;
        this.live = false;
        this.fertig = true;
        this.meldeEnde(eigenes ? null : new QuellFehler('quelle_nicht_erreichbar', 'connection closed by the server'));
      });
    });
  }

  /** Send encoded bytes. False when not live or when the socket buffer is full (the caller may drop). */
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

// ---- Admin calls on the listener port: title and listeners ----

/**
 * Update the title (`/admin.cgi?sid=&mode=updinfo&charset=UTF-8&song=&pass=`, MP3 and AAC). Only the admin password is tried (the source password is
 * not): without one nothing is sent and the answer is `nicht_moeglich`. `ok`: 2xx; `nicht_moeglich`: 401, 403, 400 or 404 (no usable account or no
 * such call); `fehler`: a timeout, a connection error or any other answer. The URL never leaves this function.
 */
export async function setzeTitelShoutcast(ziel: Ziel, titel: string, adminPasswort: string | null, opt: { zeitMs?: number } = {}): Promise<TitelErgebnis> {
  if (adminPasswort === null || adminPasswort === '') return 'nicht_moeglich';
  const pfad = `/admin.cgi?sid=${ziel.sid ?? 1}&mode=updinfo&charset=UTF-8&song=${queryWert(titel)}&pass=${queryWert(adminPasswort)}`;
  let r: { code: number; text: string };
  try { r = await adminGet(ziel, pfad, null, opt); } catch { return 'fehler'; }
  if (r.code >= 200 && r.code < 300) return 'ok';
  if (r.code === 401 || r.code === 403 || r.code === 400 || r.code === 404) return 'nicht_moeglich';
  return 'fehler';
}

/**
 * The listeners in the text of `/7.html`: the first comma separated field of the page body (`CURRENTLISTENERS,STREAMSTATUS,PEAKLISTENERS,...`).
 * Null for anything that is not a whole number of at least 0.
 */
export function parse7Html(text: string): number | null {
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(text);
  if (body === null) return null;
  const feld = body[1]!.split(',')[0]!.trim();
  return /^\d{1,9}$/.test(feld) ? Number(feld) : null;
}

/**
 * The listeners of a Shoutcast target from `/7.html` (served only to a Mozilla-style User-Agent). Null for anything that does not give a number; never
 * throws. The call carries no password.
 */
export async function liesHoererShoutcast(ziel: Ziel, opt: { zeitMs?: number } = {}): Promise<number | null> {
  const sid = ziel.sid ?? 1;
  try {
    const r = await adminGet(ziel, sid > 1 ? `/7.html?sid=${sid}` : '/7.html', null, { ...opt, agent: 'Mozilla/5.0 (compatible; cypherdj-sendung)' });
    return r.code >= 200 && r.code < 300 ? parse7Html(r.text) : null;
  } catch { return null; }
}
