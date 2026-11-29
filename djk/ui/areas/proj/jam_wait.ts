// Studio jam: the changes that wait for their bar (PD13: at most one per track; a second writer replaces the first). They are not in the project
// yet: the project is the truth until the kern has swapped the snapshot that holds them, then each one is applied as an ordinary project change.
// Between the swap and the apply an entry is "swapped" (PD10): the kern already plays it, so every load of the project that happens in that window
// adds it again (`fuerWiedergabe`), and a preview of the next snapshot starts from it.
import type { Projekt } from '../../project/model.ts';
import type { Quelle } from './core_path.ts';

export type Ausstehend = {
  spurId: string; art: 'muster' | 'ruhe' | 'szene'; befehle: unknown[]; bezeichnung?: string; quelle: Quelle; taktAb: number; szene?: string;
  sammel?: string;   // the history label of an unsaved launch (zurueck): the entries with the same one are one history entry
};

export class JamWarte {
  private readonly eintraege = new Map<string, Ausstehend>();
  private geschaltet: Ausstehend[] = [];   // swapped by the kern, not yet applied to the project (in the order of the swap)
  // The master beat of the snapshot that may still wait in the kern (null = none: its receipt came, or the transport stopped). Not tied to the
  // entries: when every entry of a snapshot is gone the kern still holds that snapshot, and a newer load must replace it (JamLauf.nachLaden).
  abBeat: number | null = null;
  // true while the preview playback of the pending changes is written: a hook that adds the swapped changes to a playback skips this one
  inVorschau = false;

  // `ausfuehren`: one entry on a project, without touching it (throws when the entry no longer fits, e.g. its track is gone)
  private readonly ausfuehren: (p: Projekt, e: Ausstehend) => Projekt;
  constructor(ausfuehren: (p: Projekt, e: Ausstehend) => Projekt) { this.ausfuehren = ausfuehren; }

  // The change of a track; returns the one it replaces (null = the track had none)
  setze(spurId: string, e: Ausstehend): Ausstehend | null {
    const alt = this.eintraege.get(spurId) ?? null;
    this.eintraege.set(spurId, e);
    return alt;
  }
  // Take a change back (a refusal after setze): the replaced one returns, or the track has none again
  zuruecknehmen(spurId: string, alt: Ausstehend | null): void {
    if (alt) this.eintraege.set(spurId, alt); else this.eintraege.delete(spurId);
  }
  fuer(spurId: string): Ausstehend | null { return this.eintraege.get(spurId) ?? null; }
  alle(): Ausstehend[] { return [...this.eintraege.values()]; }
  leer(): boolean { return this.eintraege.size === 0; }
  // Everything is forgotten (the module closed or was replaced)
  leere(): void { this.eintraege.clear(); this.geschaltet = []; this.abBeat = null; }
  // Take exactly these changes out (those of one sent snapshot that the kern refused); one that a newer write replaced meanwhile stays
  nimm(liste: readonly Ausstehend[]): Ausstehend[] {
    const aus = liste.filter((e) => this.eintraege.get(e.spurId) === e);
    for (const e of aus) this.eintraege.delete(e.spurId);
    return aus;
  }
  // The kern swapped these changes (those of one sent snapshot, or all at a stop): they leave the register and count as swapped until `fertig`
  schalte(liste: readonly Ausstehend[]): Ausstehend[] {
    const aus = this.nimm(liste);
    this.geschaltet.push(...aus);
    return aus;
  }
  // The change is in the project (or was refused): it no longer needs to be added to a load
  fertig(e: Ausstehend): void { this.geschaltet = this.geschaltet.filter((x) => x !== e); }
  // Drop every pending entry that no longer fits `p` (its track or clip is gone, hand work arrived); returns them
  bereinige(p: Projekt): Ausstehend[] {
    const weg: Ausstehend[] = [];
    let q = p;
    for (const e of [...this.eintraege.values()]) {
      try { q = this.ausfuehren(q, e); } catch { this.eintraege.delete(e.spurId); weg.push(e); }
    }
    return weg;
  }
  // `p` as the next snapshot plays it: the swapped changes and then every pending change applied in turn; `p` itself is not changed. Always a copy,
  // also when nothing waits: the writer of the preview file sets the playback number on what it gets, and that number is never the project's
  vorschau(p: Projekt): Projekt {
    let q = this.fuerWiedergabe(p, true);
    if (q === p) q = { ...p };
    for (const e of this.eintraege.values()) q = this.ausfuehren(q, e);
    return q;
  }
  // PD10: `p` for a live playback: the swapped-but-unapplied changes are added again, so a foreign load in that window cannot bring the old notes back.
  // `p` itself when there are none or when the playback written is a preview (it adds them in `vorschau`)
  fuerWiedergabe(p: Projekt, auchVorschau = false): Projekt {
    if ((this.inVorschau && !auchVorschau) || this.geschaltet.length === 0) return p;
    let q = p;
    for (const e of this.geschaltet) {
      try { q = this.ausfuehren(q, e); } catch { /* it no longer fits (its track is gone): the apply of the entry reports that */ }
    }
    return q;
  }
  mitVorschau<T>(f: () => T): T {
    this.inVorschau = true;
    try { return f(); } finally { this.inVorschau = false; }
  }
}
