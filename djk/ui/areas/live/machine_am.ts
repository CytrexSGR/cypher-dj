// Read helpers of the machine area (moved out of machine.ts in groovebox plan 2 task 7): the machine that sits on a place, its pass lengths, the cell
// summary of the stand.
import { MASCHINEN_ZELLEN, type Gruppe, type Maschine, type MaschinenZelle, type Projekt, type Spur } from '../../project/model.ts';
import { masterBeats } from '../../project/machine_ausrollen.ts';
import type { Richtung } from '../../project/model_types.ts';
import type { PlatzNr } from './machine_notes.ts';

export type ZellenSicht = {
  id: string; name: string; farbe: number; laenge_beats: number; tempo_faktor?: number; richtung?: Richtung; schritt?: number;
} | null;

// the machine group that sits on a place, with its tracks in machine order (the order of p.spuren, which the names <letter>.<k> follow); null when the
// place holds no machine
export function maschineAm(p: Projekt | undefined, platz: PlatzNr): { g: Gruppe; m: Maschine; spuren: Spur[] } | null {
  // a workbench module (D2) holds its one machine as place 1, on no place
  if (p?.werkbank && !p.live) {
    const gm = platz === 1 ? (p.gruppen ?? []).find((x) => x.maschine) : undefined;
    return gm?.maschine ? { g: gm, m: gm.maschine, spuren: p.spuren.filter((s) => s.ausgang?.id === gm.id && s.mzellen) } : null;
  }
  const e = p?.live ? p.plaetze?.[platz - 1] : undefined;
  const g = p && e && e.typ === 'maschine' ? (p.gruppen ?? []).find((x) => x.id === e.gruppe) : undefined;
  if (!p || !g?.maschine) return null;
  return { g, m: g.maschine, spuren: p.spuren.filter((s) => s.ausgang?.id === g.id && s.mzellen) };
}
export const zellSicht = (z: NonNullable<Spur['mzellen']>[number]): ZellenSicht => z === null || z === undefined ? null
  : { id: z.id, name: z.name, farbe: z.farbe, laenge_beats: z.laenge_beats, ...(z.tempo_faktor !== undefined ? { tempo_faktor: z.tempo_faktor } : {}),
    ...(z.richtung !== undefined ? { richtung: z.richtung } : {}), ...(z.schritt !== undefined ? { schritt: z.schritt } : {}) };
// the length of one pass of the row `muster` in core beats (masterBeats, D5: a pp or pp2 pass is longer than its cell); null for a row without a cell and
// without laenge_steps (the `ende` target and the pass counter then act as before: no pass length), where masterBeats itself answers 4
export function passLaenge(m: Maschine, spuren: Spur[], muster: number): number | null {
  const zellen = spuren.map((s) => s.mzellen?.[muster - 1] ?? null);
  if (m.laenge_steps === undefined && zellen.every((z) => z === null)) return null;
  return masterBeats(m, zellen);
}

// the pass length of ONE track playing its cell `muster` (laenge_steps does not apply to a single unit); null for an empty slot
export function einheitPass(m: Maschine, s: Spur, muster: number): number | null {
  const z = muster > 0 ? s.mzellen?.[muster - 1] ?? null : null;
  return z ? masterBeats({ ...m, laenge_steps: undefined }, [z]) : null;
}
// The cells that differ between two states of a project, on the machine of `platz`: [{spur: 1-based unit, slot: 1..16, zelle: the cell now | null}].
// This is what a slim write answer carries instead of the project; empty when the machine is gone or nothing changed.
export function zellenAenderung(vor: Projekt, nach: Projekt, platz: PlatzNr): { spur: number; slot: number; zelle: MaschinenZelle | null }[] {
  const a = maschineAm(vor, platz)?.spuren ?? [], b = maschineAm(nach, platz)?.spuren ?? [];
  const aus: { spur: number; slot: number; zelle: MaschinenZelle | null }[] = [];
  b.forEach((s, k) => {
    for (let i = 0; i < MASCHINEN_ZELLEN; i++) {
      const neu = s.mzellen?.[i] ?? null, alt = a[k]?.mzellen?.[i] ?? null;
      if (JSON.stringify(neu) !== JSON.stringify(alt)) aus.push({ spur: k + 1, slot: i + 1, zelle: neu });
    }
  });
  return aus;
}
