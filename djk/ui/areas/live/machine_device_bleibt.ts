// POST /maschine/befehle may carry `spur_aendern` for a track of the machine (the preset chooser of the housing applies a preset that way, together with the
// cell kits, as one undo step). The device must stay the same kind: same art, name and graph. Only values, pins, modulation and the preset id may change;
// the machine type keeps its voice (a LOWLINE track never becomes another graph through this route).
import type { Spur } from '../../project/model.ts';
import { ungueltig } from './machine_arg.ts';

/** Checks one command of the list: the track belongs to the machine (`spuren`), and for `spur_aendern` the new device is of the same kind. Returns nothing, throws a 400. */
export function pruefeSpurBefehl(spuren: Spur[], c: Record<string, unknown>, i: number): void {
  const s = spuren.find((x) => x.id === c.spur_id);
  if (!s) return ungueltig(`befehle[${i}]: spur_id ${String(c.spur_id)} is no track of this machine`);
  if (c.befehl !== 'spur_aendern' || (c.geraet === undefined && typeof c.mute === 'boolean')) return;   // a mute alone (SOLO of a controller)
  const neu = c.geraet as { art?: unknown; name?: unknown; graph?: unknown } | null | undefined, alt = s.geraet as { art?: unknown; name?: unknown; graph?: unknown } | undefined;
  if (!neu || typeof neu !== 'object' || neu.art !== alt?.art || neu.name !== alt?.name || (neu.graph ?? null) !== (alt?.graph ?? null)) {
    ungueltig(`befehle[${i}]: spur_aendern keeps the device of the track (same kind and graph)`);
  }
}
