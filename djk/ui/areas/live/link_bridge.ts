// LINK on the page server: the talk to the Link bridge (cypherdj-link, djk/link) over OSC on loopback, and the player's wish kept per instance.
// The bridge answers /link/frage with /link/stand ,iiiiddi (nr, an, teilnehmer, kern, tempo_fehler_bpm, phasen_fehler_ms, latenz_us) and switches with /link/an ,i.
// The bridge always starts with Link off; the wish lives in link_stand.json ({v: 1, an}) in the hotcue folder, like letztes_tempo.json, and this
// server sends it whenever the bridge says something else (bridge restarted, page server restarted). No file: off.
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import { kodiere, lies } from '../../../conductor/src/osc.ts';

export const FRAGE_MS = 500;
export const LAEUFT_FRIST_MS = 1500;
export const BESTAETIGUNG_MS = 1000;
export const BRUECKE_FEHLT_TEXT = 'the Link bridge is not running (unit cypherdj-link): LINK cannot be switched; start the studio again, or build djk/link';

export interface LinkStand {
  an: boolean; teilnehmer: number; kern: boolean;
  tempo_fehler_bpm: number; phasen_fehler_ms: number; latenz_us: number;
  zuletzt_ms: number;
}
export interface LinkOptionen {
  port: number;                                  // the bridge's UDP port on 127.0.0.1
  datei: () => string;                           // link_stand.json
  verteile: (n: Record<string, unknown>) => void;
  log?: (zeile: Record<string, unknown>) => void;
}
export type LinkAntwort = { code: number; j: Record<string, unknown> };

/** The wish from the file: missing, unreadable or any other shape is off. */
export function leseLinkWunsch(text: string | null): boolean {
  if (text === null) return false;
  try { const j = JSON.parse(text) as { v?: unknown; an?: unknown }; return j.v === 1 && j.an === true; } catch { return false; }
}

export class LinkBruecke {
  private sock: dgram.Socket | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stand: LinkStand | null = null;
  private wunsch = false;
  private frageNr = 0;
  private letzter = 'false|false|0';
  private wartende: { an: boolean; ok: () => void }[] = [];
  private schaltet = 0;                          // a switch is waiting for its confirmation: the wish is not asserted meanwhile
  private readonly o: LinkOptionen;
  constructor(o: LinkOptionen) { this.o = o; }

  async starte(): Promise<void> {
    let text: string | null = null;
    try { text = fs.readFileSync(this.o.datei(), 'utf8'); } catch { /* nothing kept yet */ }
    this.wunsch = leseLinkWunsch(text);
    const s = dgram.createSocket('udp4');
    s.on('error', (e) => this.o.log?.({ typ: 'link_socket', text: e.message }));
    s.on('message', (b) => this.beiPaket(b));
    await new Promise<void>((ok) => { s.once('error', () => ok()); s.bind(0, '127.0.0.1', () => ok()); });
    this.sock = s;
    this.timer = setInterval(() => this.frage(), FRAGE_MS);
    this.timer.unref();
    this.frage();
  }
  stoppe(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    const s = this.sock;
    this.sock = null;
    if (s) { try { s.close(); } catch { /* already closed */ } }
    for (const w of this.wartende.splice(0)) w.ok();
  }

  laeuft(): boolean { return this.stand !== null && Date.now() - this.stand.zuletzt_ms < LAEUFT_FRIST_MS; }
  /** The three words the page shows; a bridge that does not answer reads off with nobody there. */
  anzeige(): { laeuft: boolean; an: boolean; teilnehmer: number } {
    const l = this.laeuft(), s = this.stand;
    return { laeuft: l, an: l && s !== null && s.an, teilnehmer: l && s !== null ? s.teilnehmer : 0 };
  }
  /** For lage().uhr: present only while the bridge answers. */
  lage(): { link?: { an: boolean; teilnehmer: number } } {
    const a = this.anzeige();
    return a.laeuft ? { link: { an: a.an, teilnehmer: a.teilnehmer } } : {};
  }
  /** GET /link */
  lesen(): Record<string, unknown> {
    const s = this.stand;
    if (!this.laeuft() || s === null) return { laeuft: false, text: BRUECKE_FEHLT_TEXT };
    const korrigiert = s.tempo_fehler_bpm > 0 || s.phasen_fehler_ms > 0;
    return { laeuft: true, an: s.an, teilnehmer: s.teilnehmer, kern_verbunden: s.kern, latenz_ms: Math.round(s.latenz_us / 100) / 10,
      ...(korrigiert ? { letzte_korrektur: { tempo_bpm: s.tempo_fehler_bpm, phase_ms: s.phasen_fehler_ms } } : {}) };
  }

  /** POST /link: the answer once the bridge confirms (at most 1000 ms). */
  async schalte(an: unknown, quelle: string, kiGestoppt: boolean): Promise<LinkAntwort> {
    if (typeof an !== 'boolean') return { code: 400, j: { fehler: 'argument_ungueltig', text: 'an must be true or false' } };
    if (quelle === 'cypher' && kiGestoppt) return { code: 409, j: { fehler: 'ki_gestoppt' } };
    const fehlt = (): LinkAntwort => ({ code: 409, j: { fehler: 'link_bruecke_fehlt', text: BRUECKE_FEHLT_TEXT } });
    if (this.sock === null) return fehlt();
    this.schaltet++;
    try {
      const bestaetigt = await new Promise<boolean>((ok) => {
        const w = { an, ok: () => { clearTimeout(t); ok(true); } };
        const t = setTimeout(() => { this.wartende = this.wartende.filter((x) => x !== w); ok(false); }, BESTAETIGUNG_MS);
        this.wartende.push(w);
        this.sende('/link/an', 'i', [an ? 1 : 0]);
      });
      if (!this.sock || !bestaetigt || this.stand === null || this.stand.an !== an) return fehlt();
      this.merke(an);
      return { code: 200, j: { ok: true, an, teilnehmer: this.stand.teilnehmer } };
    } finally { this.schaltet--; }
  }

  private merke(an: boolean): void {
    this.wunsch = an;
    try {
      const datei = this.o.datei();
      fs.mkdirSync(path.dirname(datei), { recursive: true });
      const tmp = `${datei}.${process.pid}.neu`;
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, an }));
      fs.renameSync(tmp, datei);
    } catch (err) { this.o.log?.({ typ: 'link_nicht_gesichert', text: (err as Error).message }); }
  }
  private sende(adresse: string, typen: string, werte: number[]): void {
    try { this.sock?.send(kodiere(adresse, typen, werte), this.o.port, '127.0.0.1', () => { /* a silent bridge is not an error */ }); } catch { /* socket closed */ }
  }
  private frage(): void {
    this.sende('/link/frage', 'i', [++this.frageNr]);
    this.melde();   // a bridge that fell silent changes the state without any packet
  }
  private beiPaket(b: Buffer): void {
    let m;
    try { m = lies(b); } catch { return; }
    if (m.adresse !== '/link/stand' || m.typen !== 'iiiiddi') return;
    const w = m.werte.map(Number);
    this.stand = { an: w[1] === 1, teilnehmer: w[2], kern: w[3] === 1, tempo_fehler_bpm: w[4], phasen_fehler_ms: w[5], latenz_us: w[6], zuletzt_ms: Date.now() };
    for (const x of this.wartende.filter((e) => e.an === this.stand!.an)) x.ok();
    if (this.schaltet === 0 && this.stand.an !== this.wunsch) this.sende('/link/an', 'i', [this.wunsch ? 1 : 0]);
    this.melde();
  }
  private melde(): void {
    const a = this.anzeige(), k = `${a.laeuft}|${a.an}|${a.teilnehmer}`;
    if (k === this.letzter) return;
    this.letzter = k;
    this.o.verteile({ a: 'link', f: a });
  }
}
