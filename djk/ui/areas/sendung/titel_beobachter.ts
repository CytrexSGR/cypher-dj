// Now-playing observer of the live stream (spec 4.6): reads the studio state through one function the area gets, decides which deck is on air, looks the
// title up in the catalog only when needed and writes `titel.json` (title, source, time) into the run-state folder, only on a change. The sender reads that
// file. Nothing here talks to the core or to another instance.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pultContainerPfad, pultFaderDefault } from '../../../contract/pult.ts';
import { OFFEN_DB } from '../../hand_operation.ts';
import { TITEL_MAX, TitelFehler, bereinigeTitel, kuerzeAufBytes, wendeVorlage } from '../../../sendung/titel.ts';
import type { Spielstand } from './area.ts';

/** How long the last title stays when no deck counts, before the stream name shows. */
export const TITEL_BEHALTEN_MS = 30_000;
const CACHE_MAX = 256;

/**
 * Gain of a channel strip in dB: trim plus automatic trim plus fader, the sum `kanalOffen` compares with `OFFEN_DB`. A local function: the shared file
 * stays unchanged, and a test pins `kanalOffen(r, k) === (kanalPegelDb(r, k) > OFFEN_DB)`.
 */
export function kanalPegelDb(regler: Record<string, number>, k: string): number {
  return (regler[`${k}/trim`] ?? 0) + (regler[`${k}/trim_auto`] ?? 0) + (regler[`${k}/fader`] ?? pultFaderDefault(k));
}

export type TitelQuelle = 'deck' | 'manuell' | 'name';
export interface TitelStand { titel: string; quelle: TitelQuelle; ms: number }

export interface TitelBeobachterOptionen {
  spielstand: () => Spielstand;
  /** The catalog title of a material id; null when the index is missing, the id unknown or ambiguous, or the catalog fails. */
  katalogTitel: (materialId: string) => string | null;
  /** Signature of the catalog file (`ino:size:mtimeMs`), null when missing; a changed signature means the index was rebuilt. */
  katalogStand: () => string | null;
  projekt: () => string | null;
  datei: string;
  vorlage: () => string;
  streamName: () => string;
  jetzt?: () => number;
}

export class TitelBeobachter {
  private readonly o: TitelBeobachterOptionen;
  private readonly jetzt: () => number;
  private manuell: string | null = null;
  private deckTitel: string | null = null;      // the last catalog title of a winning deck (raw, before the template)
  private treffer = 0;                          // when a winning deck last delivered a title
  private stand: TitelStand | null = null;
  private geschrieben: { titel: string; quelle: TitelQuelle } | null = null;
  private readonly cache = new Map<string, { sig: string | null; titel: string | null }>();

  constructor(o: TitelBeobachterOptionen) { this.o = o; this.jetzt = o.jetzt ?? Date.now; }

  /** The title in force now (computed once if no tick has run yet). */
  aktuell(): TitelStand {
    if (this.stand === null) this.tick();
    return { ...this.stand! };
  }

  /** Set a manual title (used as typed: control characters removed, trimmed) or clear it with null. Over `TITEL_MAX` bytes: `titel_zu_lang`. */
  setzeManuell(t: string | null): void {
    if (t === null) this.manuell = null;
    else {
      const sauber = bereinigeTitel(t);
      if (Buffer.byteLength(sauber) > TITEL_MAX) throw new TitelFehler('titel_zu_lang', `the title is longer than ${TITEL_MAX} bytes`);
      this.manuell = sauber === '' ? null : sauber;
    }
    this.tick();
  }

  get istManuell(): boolean { return this.manuell !== null; }

  tick(): void {
    const jetzt = this.jetzt();
    let titel: string, quelle: TitelQuelle;
    if (this.manuell !== null) { titel = this.manuell; quelle = 'manuell'; }
    else {
      this.beobachteDeck(jetzt);
      if (this.deckTitel !== null && jetzt - this.treffer < TITEL_BEHALTEN_MS) {
        const mitVorlage = wendeVorlage(this.o.vorlage(), { titel: this.deckTitel, projekt: this.o.projekt() });
        titel = mitVorlage !== '' ? mitVorlage : kuerzeAufBytes(this.deckTitel);
        quelle = 'deck';
      } else {
        titel = kuerzeAufBytes(bereinigeTitel(this.o.streamName()));
        quelle = 'name';
      }
    }
    if (this.stand === null || this.stand.titel !== titel || this.stand.quelle !== quelle) this.stand = { titel, quelle, ms: jetzt };
    this.schreibe();
  }

  /** Which deck is on air: the loudest counting deck, the lower number on a tie. Its catalog title becomes the deck title. */
  private beobachteDeck(jetzt: number): void {
    const s = this.o.spielstand();
    let besterPegel = -Infinity;
    let mid: string | null | undefined;
    let gefunden = false;
    for (let n = 1; n <= pultContainerPfad.length; n++) {
      const d = s.decks[String(n)];
      const strip = pultContainerPfad[n - 1];
      if (!d || (d.status !== 2 && d.status !== 3 && d.status !== 4)) continue;
      if (s.containerArt?.[n - 1] !== 1) continue;                 // a player that is not routed into its strip plays into nothing
      const pegel = kanalPegelDb(s.regler, strip);
      if (!(pegel > OFFEN_DB) || !(pegel > besterPegel)) continue;
      besterPegel = pegel;
      mid = typeof d.material_id === 'string' ? d.material_id : null;
      gefunden = true;
    }
    if (!gefunden || !mid) return;
    const t = this.suche(mid);
    if (t === null) return;
    this.deckTitel = t;
    this.treffer = jetzt;
  }

  /** The catalog is asked once per id and index signature; a rebuilt index (new signature) is asked again for the id that is on air. */
  private suche(mid: string): string | null {
    const sig = this.o.katalogStand();
    const c = this.cache.get(mid);
    if (c && c.sig === sig) return c.titel;
    let t: string | null = null;
    try {
      const roh = this.o.katalogTitel(mid);
      if (typeof roh === 'string') { const s = bereinigeTitel(roh); if (s !== '') t = s; }
    } catch { t = null; }
    if (this.cache.size >= CACHE_MAX) this.cache.clear();
    this.cache.set(mid, { sig, titel: t });
    return t;
  }

  /** Write `titel.json` through a tmp file and a rename, only when title or source changed since the last successful write. */
  private schreibe(): void {
    const s = this.stand!;
    if (this.geschrieben && this.geschrieben.titel === s.titel && this.geschrieben.quelle === s.quelle) return;
    const tmp = `${this.o.datei}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.o.datei), { recursive: true, mode: 0o700 });
      fs.writeFileSync(tmp, `${JSON.stringify(s)}\n`, { mode: 0o600 });
      fs.renameSync(tmp, this.o.datei);
      this.geschrieben = { titel: s.titel, quelle: s.quelle };
    } catch {
      try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left to remove */ }   // not written: the next tick tries again
    }
  }
}
