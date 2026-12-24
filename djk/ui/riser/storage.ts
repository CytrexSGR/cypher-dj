// Riser-Sampler storage: the layout of the pads on a half of the loop player (four tracks; `deck` 1|2 of the sidecar is that half), and the sidecar `<live project>/riser/riser.json` that remembers what each pad was cut from and
// with which settings. The project format does not change; the cells themselves are ordinary loop deck cells.
//   pad p (1..16): the word is a one-shot cell of track 1 (p 1..8) or 2 (p 9..16), row ((p - 1) mod 8) + 1; its riser is the cell of the same row two tracks to the right
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { RiserFehler, pruefeEinstellung, type RiserEinstellung } from './model.ts';

export type PadNr = number;   // 1..16
export const RISER_PADS = 16;

export interface PadEintrag {
  name: string; quelle_sha: string; von: number; bis: number; wort_sha: string;
  riser_sha?: string; riser_frames?: number; schluessel?: string; bpm?: number;
}
export interface RiserDeck { einstellung: RiserEinstellung; pads: { [pad: string]: PadEintrag } }
export interface RiserDatei { v: 1; decks: { [deck: string]: RiserDeck } }

const pruefePad = (pad: number): void => {
  if (!Number.isInteger(pad) || pad < 1 || pad > RISER_PADS) throw new RiserFehler(400, 'argument_ungueltig', `pad: integer 1..${RISER_PADS} expected`);
};
/** The cell of the word of a pad: track 1 or 2, row 1..8. */
export function padZelle(pad: PadNr): { spur: 1 | 2; zelle: number } {
  pruefePad(pad);
  return { spur: Math.ceil(pad / 8) as 1 | 2, zelle: ((pad - 1) % 8) + 1 };
}
/** The cell of the riser of a pad: two tracks to the right of the word, same row. */
export function riserZelle(pad: PadNr): { spur: 3 | 4; zelle: number } {
  const w = padZelle(pad);
  return { spur: (w.spur + 2) as 3 | 4, zelle: w.zelle };
}

/** The frames of a WAV file (any PCM or float format with one or two channels) from its header, null when it is missing or no WAV. */
export function wavFrames(datei: string): number | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(datei, 'r');
    const kopf = Buffer.alloc(4096), n = fs.readSync(fd, kopf, 0, kopf.length, 0), groesse = fs.fstatSync(fd).size;
    if (n < 44 || kopf.toString('latin1', 0, 4) !== 'RIFF' || kopf.toString('latin1', 8, 12) !== 'WAVE') return null;
    let pos = 12, block = 0;
    while (pos + 8 <= n) {
      const id = kopf.toString('latin1', pos, pos + 4), len = kopf.readUInt32LE(pos + 4), start = pos + 8;
      if (id === 'fmt ' && start + 14 <= n) block = kopf.readUInt16LE(start + 12);
      if (id === 'data') return block > 0 ? Math.floor(Math.min(len, groesse - start) / block) : null;
      pos = start + len + (len % 2);
    }
    return null;
  } catch { return null; } finally { if (fd !== null) fs.closeSync(fd); }
}

export const riserDateiPfad = (projektOrdner: string): string => path.join(projektOrdner, 'riser', 'riser.json');

function pruefeDatei(x: unknown): RiserDatei {
  const bad = (t: string): never => { throw new RiserFehler(409, 'riser_defekt', `riser/riser.json: ${t}`); };
  if (x === null || typeof x !== 'object' || (x as { v?: unknown }).v !== 1) return bad('format 1 expected');
  const decks = (x as { decks?: unknown }).decks;
  if (decks === null || typeof decks !== 'object' || Array.isArray(decks)) return bad('decks: an object expected');
  for (const [k, d] of Object.entries(decks)) {
    const o = d as { einstellung?: unknown; pads?: unknown } | null;
    if (!/^[12]$/.test(k) || o === null || typeof o !== 'object' || o.pads === null || typeof o.pads !== 'object') return bad(`deck ${k}: malformed`);
    try { pruefeEinstellung(o.einstellung); } catch { return bad(`deck ${k}: settings malformed`); }
    for (const [p, e] of Object.entries(o.pads as object)) {
      const n = Number(p), t = e as Partial<PadEintrag> | null;
      if (!Number.isInteger(n) || n < 1 || n > RISER_PADS || t === null || typeof t !== 'object' || typeof t.name !== 'string' || typeof t.wort_sha !== 'string'
        || typeof t.quelle_sha !== 'string' || typeof t.von !== 'number' || typeof t.bis !== 'number') return bad(`deck ${k} pad ${p}: malformed`);
    }
  }
  return x as RiserDatei;
}

/** The sidecar of a project; an empty one when the file does not exist. A damaged file is `riser_defekt` (409), never silently replaced. */
export function leseRiser(projektOrdner: string): RiserDatei {
  let roh: string;
  try { roh = fs.readFileSync(riserDateiPfad(projektOrdner), 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { v: 1, decks: {} };
    throw e;
  }
  let x: unknown;
  try { x = JSON.parse(roh); } catch { throw new RiserFehler(409, 'riser_defekt', 'riser/riser.json: not valid JSON'); }
  return pruefeDatei(x);
}

/** Writes the sidecar through a temp file and a rename, so a reader never sees half of it. */
export function schreibeRiser(projektOrdner: string, d: RiserDatei): void {
  const ziel = riserDateiPfad(projektOrdner), teil = `${ziel}.${process.pid}.teil`;
  fs.mkdirSync(path.dirname(ziel), { recursive: true });
  fs.writeFileSync(teil, `${JSON.stringify(d, null, 1)}\n`);
  fs.renameSync(teil, ziel);
}

// ---- the cache key and the background render queue (spec behaviour 6) ------------------------------------------------------------------------------

const kanonisch = (x: unknown): string => (x !== null && typeof x === 'object'
  ? `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${kanonisch((x as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(x));

/** sha256 hex of the word's audio sha, the canonical JSON of the settings and the tempo, the tempo only when the riser is bound to it (echo or motion). */
export function riserSchluessel(wortSha: string, e: RiserEinstellung, bpm: number): string {
  const anTempo = e.art === 'echo' || e.bewegung;
  return crypto.createHash('sha256').update(`${wortSha}\n${kanonisch(e)}\n${anTempo ? bpm : ''}`).digest('hex');
}

/** The quiet time after the last settings change before a batch starts. */
export const RUHE_MS = 400;

export interface RiserWav { sha256: string; frames: number; hinweis: string }
export interface RiserAuftrag { pad: PadNr; wortSha: string; wort: () => Float32Array | Promise<Float32Array>; einstellung: RiserEinstellung; bpm: number }
export interface RiserErgebnis { pad: PadNr; wortSha: string; schluessel: string; riser: RiserWav | null; bpm: number }
export interface WarteHaken<B> {
  rendere(wort: Float32Array, e: RiserEinstellung, bpm: number): Promise<Float32Array | null>;
  /** The riser WAV of a key that already lies in the project, else null. */
  vorhanden(schluessel: string, bezug: B): RiserWav | null;
  /** Writes the riser WAV of a key into the project. */
  schreibe(schluessel: string, daten: Float32Array, bezug: B): RiserWav;
  /** Commits the finished pads of ONE batch (one command list). Throws when it cannot. */
  uebernehmen(deck: string, ergebnisse: RiserErgebnis[], bezug: B): Promise<void>;
  /** The queue of a deck changed. */
  geaendert?(deck: string, stand: { rendert: number; fehler: { pad: PadNr; grund: string }[] }, bezug: B): void;
}
interface DeckLauf<B> { gen: number; timer: ReturnType<typeof setTimeout> | null; laeuft: number; offen: Set<PadNr>; fehler: Map<PadNr, string>; bezug: B }

const grundVon = (e: unknown): string => (typeof (e as { grund?: unknown } | null)?.grund === 'string' ? (e as { grund: string }).grund : 'render_fehler');
const stumm = (d: Float32Array): boolean => { for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) >= 1e-7) return false; return true; };

/**
 * The riser renders of the pads of a deck: one render at a time over all decks (the program runs at the lowest priority), a `stelle` starts after
 * `ruheMs` of quiet and replaces the batch that was pending or running for that deck (its results are dropped, not committed), the results of a batch
 * land as ONE `uebernehmen`. A render error is the state of its pad, the other pads land.
 */
export class RiserWarteschlange<B = undefined> {
  private readonly haken: WarteHaken<B>;
  private readonly ruheMs: number;
  private readonly decks = new Map<string, DeckLauf<B>>();
  private kette: Promise<unknown> = Promise.resolve();
  private wartende: (() => void)[] = [];
  constructor(haken: WarteHaken<B>, o: { ruheMs?: number } = {}) { this.haken = haken; this.ruheMs = o.ruheMs ?? RUHE_MS; }

  private deckVon(k: string, bezug?: B): DeckLauf<B> {
    let d = this.decks.get(k);
    if (!d) { d = { gen: 0, timer: null, laeuft: 0, offen: new Set(), fehler: new Map(), bezug: bezug as B }; this.decks.set(k, d); }
    return d;
  }
  private exklusiv<T>(f: () => Promise<T>): Promise<T> {
    const r = this.kette.then(f);
    this.kette = r.catch(() => undefined);
    return r;
  }
  private melde(k: string, d: DeckLauf<B>): void { this.haken.geaendert?.(k, this.stand(k), d.bezug); }
  private pruefeLeer(): void {
    for (const d of this.decks.values()) if (d.timer !== null || d.laeuft > 0) return;
    for (const w of this.wartende.splice(0)) w();
  }

  /**
   * The jobs of a deck (the pads of `auftraege` are pending, the errors of those pads are cleared, all errors with `neu`).
   * The batch that was pending or running is dropped.
   */
  stelle(deck: string, auftraege: RiserAuftrag[], o: { sofort?: boolean; neu?: boolean; bezug?: B } = {}): void {
    const d = this.deckVon(deck, o.bezug);
    if (o.bezug !== undefined) d.bezug = o.bezug;
    d.gen++;
    if (d.timer !== null) { clearTimeout(d.timer); d.timer = null; }
    d.offen = new Set(auftraege.map((a) => a.pad));
    if (o.neu) d.fehler.clear();   // a new load: the errors of the old pads are gone
    for (const a of auftraege) d.fehler.delete(a.pad);
    const gen = d.gen;
    const start = (): void => {
      d.timer = null; d.laeuft++;
      this.lauf(deck, d, gen, auftraege).catch(() => undefined).finally(() => { d.laeuft--; this.pruefeLeer(); });
    };
    if (auftraege.length > 0) { if (o.sofort) start(); else d.timer = setTimeout(start, this.ruheMs); }
    this.melde(deck, d);
    this.pruefeLeer();
  }

  private async eins(a: RiserAuftrag, bezug: B): Promise<RiserErgebnis> {
    const schluessel = riserSchluessel(a.wortSha, a.einstellung, a.bpm), basis = { pad: a.pad, wortSha: a.wortSha, schluessel, bpm: a.bpm };
    const da = this.haken.vorhanden(schluessel, bezug);
    if (da) return { ...basis, riser: da };
    const daten = await this.haken.rendere(await a.wort(), a.einstellung, a.bpm);
    return { ...basis, riser: daten === null || stumm(daten) ? null : this.haken.schreibe(schluessel, daten, bezug) };
  }

  private async lauf(k: string, d: DeckLauf<B>, gen: number, auftraege: RiserAuftrag[]): Promise<void> {
    const ergebnisse: RiserErgebnis[] = [];
    await this.exklusiv(async () => {
      for (const a of auftraege) {
        if (d.gen !== gen) return;
        try { ergebnisse.push(await this.eins(a, d.bezug)); } catch (e) { if (d.gen === gen) d.fehler.set(a.pad, grundVon(e)); }
      }
    });
    if (d.gen !== gen) return;   // a newer batch owns the state of the deck: nothing of this one is committed
    if (ergebnisse.length > 0) {
      try { await this.haken.uebernehmen(k, ergebnisse, d.bezug); } catch (e) {
        if (d.gen === gen) for (const r of ergebnisse) d.fehler.set(r.pad, grundVon(e));
      }
    }
    if (d.gen !== gen) return;
    d.offen = new Set();
    this.melde(k, d);
  }

  stand(deck: string): { rendert: number; fehler: { pad: PadNr; grund: string }[] } {
    const d = this.decks.get(deck);
    return { rendert: d ? d.offen.size : 0, fehler: d ? [...d.fehler].map(([pad, grund]) => ({ pad, grund })).sort((a, b) => a.pad - b.pad) : [] };
  }
  /** What the queue says about one pad: it renders, it failed (with the reason) or nothing. */
  padStand(deck: string, pad: PadNr): { lage: 'rendert' | 'fehler'; grund?: string } | null {
    const d = this.decks.get(deck);
    if (!d) return null;
    if (d.offen.has(pad)) return { lage: 'rendert' };
    const f = d.fehler.get(pad);
    return f === undefined ? null : { lage: 'fehler', grund: f };
  }
  /** Resolves when no batch is waiting or running (tests and the hand tool wait on it). */
  leer(): Promise<void> {
    for (const d of this.decks.values()) if (d.timer !== null || d.laeuft > 0) return new Promise((ok) => { this.wartende.push(ok); });
    return Promise.resolve();
  }
}
