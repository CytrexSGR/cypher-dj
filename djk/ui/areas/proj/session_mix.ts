import fs from 'node:fs';
import type { Projekt } from '../../project/model.ts';
import { fuehreListeAus } from '../../project/commands.ts';
import type { ReglerAenderung } from '../../project/commands_helpers.ts';
import { wiedergabeDatei } from '../../project/playback.ts';
import { type Quelle, type Quittung, quittungAbgelehnt } from './core_path.ts';
import type { Soll } from './mapping.ts';
import { ProjFehler } from './session_helpers.ts';
import { aenderOptionen } from './session_change.ts';
import type { ProjSitzung } from './session.ts';

// Session access of the mix round (FIND MIX): the open project is read and the core is told, the project is never written.

// The rows a round may set: stage rows, strip rows (fader, pan, mute, solo, filter, eq, fx, sends), group, return and rack rows, the master fader.
const ZEILE = [
  /^ins\/[A-Za-z0-9_]+(\/[A-Za-z0-9_]+)+$/, /^spur\/\d+\/(fader|pan|mute|solo|filter|eq|fx|send)(\/[A-Za-z0-9_]+)*$/,
  /^grp\/\d+\/(fader|pan|mute|solo|send)(\/[A-Za-z0-9_]+)*$/, /^ret\/\d+\/[A-Za-z0-9_]+(\/[A-Za-z0-9_]+)*$/,
  /^rack\/[A-Za-z0-9_]+(\/[A-Za-z0-9_]+)*$/, /^pm\/fader$/,
];

// Runs a command list on the open project and returns the resulting model. The reducer's BefehlFehler (grund, index) goes out unchanged;
// no rev, no undo step, no file, no core message.
export function probe(this: ProjSitzung, befehle: readonly unknown[]): Projekt {
  const o = this.offen;
  if (!o) throw new ProjFehler(409, 'kein_projekt');
  return fuehreListeAus(o.projekt, [...befehle], aenderOptionen.call(this, o, 'cypher')).projekt;
}

// Loads the union model `u` as a playback preview (written without the host bookkeeping of a real load), or, with null, the stored playback again:
// the wiedergabe_rev file when it exists and no load is owed, else a fresh one (the branch of the audition load for an empty map).
export function ladeUnion(this: ProjSitzung, u: Projekt | null, quelle: Quelle): Promise<void> {
  return this.seriell(async () => {
    const o = this.brauchOffen();
    if (this.sperren > 0) {
      // the stored playback is owed: the wish is kept like every load a lock defers (merk.laden), the release of the lock loads it
      if (!u) o.merk.laden = true;
      throw new ProjFehler(409, 'beschaeftigt', { text: 'a lock (freeze, export) holds the loads; the union cannot be loaded now' });
    }
    let nr: number;
    if (u) {
      const r = this.schreibeVorschau(u);
      if (typeof r !== 'number') throw new ProjFehler(409, (r.fehler as string) ?? 'nicht_geladen', { detail: r.detail });
      nr = r;
    } else {
      const rev = o.projekt.wiedergabe_rev;
      if (o.merk.laden || !(rev > 0) || !fs.existsSync(wiedergabeDatei(this.arbeitsordner, rev))) {
        const w = await this.ladeWiedergabe(quelle);
        if (typeof w.nr !== 'number') throw new ProjFehler(409, (w.fehler as string) ?? 'nicht_geladen', { detail: w.detail, kern: { wiedergabe: w } });
        const wq = w.quittung as Quittung;
        if (quittungAbgelehnt(wq)) throw new ProjFehler(409, wq.grund || 'nicht_geladen', { kern: { wiedergabe: w } });
        return;
      }
      nr = rev;
    }
    const q = await this.kern.laden(nr, quelle);
    if (quittungAbgelehnt(q)) {
      if (!u) o.merk.laden = true;   // the core refused the stored playback: it is still owed
      throw new ProjFehler(409, q.grund || 'nicht_geladen', { kern: { wiedergabe: { nr, quittung: q } } });
    }
    if (!u) o.merk.laden = false;
  });
}

// Sets control rows of the round (a place switch): values are not clamped, a path outside the allowed rows is 400, any refused row is a 409
// regler_abgelehnt. Without a core (no receipt) it resolves without effect.
export async function hoereZeilen(this: ProjSitzung, zeilen: readonly ReglerAenderung[], quelle: Quelle): Promise<void> {
  if (!this.offen) throw new ProjFehler(409, 'kein_projekt');
  const soll: Soll[] = [];
  for (const z of zeilen) {
    if (typeof z.pfad !== 'string' || !ZEILE.some((re) => re.test(z.pfad))) {
      throw new ProjFehler(400, 'argument_ungueltig', { text: `row ${String(z.pfad)}: this row cannot be set by a round` });
    }
    if (typeof z.wert !== 'number' || !Number.isFinite(z.wert)) {
      throw new ProjFehler(400, 'argument_ungueltig', { text: `row ${z.pfad}: the value is not a number` });
    }
    soll.push({ pfad: z.pfad, wert: z.wert });
  }
  if (!soll.length) return;
  const abgelehnt = (await this.kern.setzeRegler(soll, quelle)).filter((r) => quittungAbgelehnt(r.quittung));
  if (abgelehnt.length) throw new ProjFehler(409, 'regler_abgelehnt', { regler: abgelehnt });
}
