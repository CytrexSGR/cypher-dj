// Copy, paste and clear of machine patterns (groovebox housing plan 2, task 9): pure. The commands are ordinary `maschine_zelle_setzen` writes, so the caller
// runs them as one list (one undo step) and the row check of the translator sees the final state. A copied cell has no ids (the model numbers the cell and
// its notes afresh); a clear keeps the cell with everything but its notes, envelopes and row settings, so a playing unit keeps playing.
import { ab } from './commands_helpers.ts';
import { maschineAmPlatz } from './commands_machine.ts';
import { MASCHINEN_ZELLEN, type MaschinenZelle, type Projekt } from './model.ts';
import type { PlaceNumber } from './model_types.ts';

export interface MusterAuftrag { aktion: 'kopieren' | 'leeren'; muster: number; nach?: number; spur?: number; nach_spur?: number }

const ganz = (x: unknown, was: string, bis: number): number => {
  if (typeof x !== 'number' || !Number.isInteger(x) || x < 1 || x > bis) return ab('argument_ungueltig', `${was}: integer 1..${bis} expected`);
  return x;
};

function kopie(z: MaschinenZelle, nach: number): Record<string, unknown> {
  const { id: _id, ...rest } = structuredClone(z) as unknown as Record<string, unknown>;
  if (Array.isArray(rest.noten)) rest.noten = (rest.noten as Record<string, unknown>[]).map(({ id: _n, ...n }) => n);
  return { ...rest, name: `P${nach}`, farbe: nach - 1 };
}

export function musterBefehle(p: Projekt, platz: PlaceNumber, a: MusterAuftrag): Record<string, unknown>[] {
  const g = maschineAmPlatz(p, platz);
  const einheiten = p.spuren.filter((s) => s.ausgang?.id === g.id);
  const muster = ganz(a.muster, 'muster', MASCHINEN_ZELLEN);
  const spur = a.spur === undefined ? undefined : ganz(a.spur, 'spur', einheiten.length);
  const out: Record<string, unknown>[] = [];
  if (a.aktion === 'leeren') {
    for (const [k, s] of einheiten.entries()) {
      const z = s.mzellen?.[muster - 1];
      if (!z || (spur !== undefined && spur !== k + 1)) continue;
      const { huellkurven: _h, zeilen: _z, ...rest } = structuredClone(z) as unknown as Record<string, unknown>;
      out.push({ befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: muster, zelle: { ...rest, noten: [] } });
    }
    return out;
  }
  if (a.aktion !== 'kopieren') return ab('argument_ungueltig', "aktion: 'kopieren' or 'leeren' expected");
  if (a.nach === undefined) return ab('argument_ungueltig', 'nach: the target pattern is missing');
  const nach = ganz(a.nach, 'nach', MASCHINEN_ZELLEN);
  const nachSpur = a.nach_spur === undefined ? spur : ganz(a.nach_spur, 'nach_spur', einheiten.length);
  const paare: [number, number][] = spur === undefined ? einheiten.map((_, k) => [k, k]) : [[spur - 1, (nachSpur ?? spur) - 1]];
  for (const [von, zu] of paare) {
    if (von === zu && muster === nach) continue;
    const z = einheiten[von].mzellen?.[muster - 1] ?? null;
    if (z === null && !einheiten[zu].mzellen?.[nach - 1]) continue;   // empty onto empty: nothing to write
    out.push({ befehl: 'maschine_zelle_setzen', spur_id: einheiten[zu].id, slot: nach, zelle: z === null ? null : kopie(z, nach) });
  }
  return out;
}
