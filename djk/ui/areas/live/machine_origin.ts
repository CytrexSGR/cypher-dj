// Where a machine on a place came from, and whether it is still what was loaded. A machine that was put there from a factory box, a module or a live
// scene and whose patterns, instruments and knobs nobody touched needs no backup box when it goes: its source still holds it. Without this an evening of
// swapping boxes fills the shelf with "(removed)" copies of factory boxes. LIFE, the launch grid, faders and mutes are playing, not work: they do not
// count. What else he dials in on a strip (REV, DUCK, the hall, filter, DIST, COMP, delay, pan) is.
// In memory only: after a restart of the page server every machine counts as changed (a backup too many, never one too few).
import { createHash } from 'node:crypto';
import { platzVonGruppe, type Gruppe, type Projekt, type Spur } from '../../project/model.ts';
import { KANAL_NUR_LESEN, kanalStand, type KanalZiel } from '../../project/machine_channel.ts';
import { geraetWerte } from './machine_values.ts';

const tracksOf = (p: Projekt, g: Gruppe): Spur[] => p.spuren.filter((s) => s.ausgang?.id === g.id && s.mzellen);
const PLAYED: ReadonlySet<string> = new Set([...KANAL_NUR_LESEN, 'fader_db', 'mute']);
/** The sound of the strips of the machine; null while it is parked (no place, no strips to read). */
function strips(p: Projekt, g: Gruppe): unknown {
  const place = platzVonGruppe(p, g.id);
  if (place === null) return null;
  const targets: KanalZiel[] = [...p.spuren.filter((s) => s.ausgang?.id === g.id).map((_, i) => i + 1), 'master'];
  return targets.map((t) => Object.entries(kanalStand(p, place, t)).filter(([k]) => !PLAYED.has(k)));
}
const print = (p: Projekt, g: Gruppe): string => createHash('sha1').update(JSON.stringify(
  [g.maschine?.typ, g.maschine?.swing, g.maschine?.laenge_steps, ...(g.maschine?.groove ? [g.maschine.groove] : []), tracksOf(p, g).map((s) => [s.geraet, s.mzellen]), strips(p, g)])).digest('hex');

export class MachineOrigins {
  /** `gruppe` is only borrowed (the practice room takes it away again): knob values that run live on it are no work to keep. */
  borrowed(gruppe: string): void { const o = this.of.get(gruppe); if (o) o.borrowed = true; }

  private readonly of = new Map<string, { print: string; still: () => boolean; borrowed?: boolean }>();

  /** `gruppe` in `p` was just loaded; `still` says whether its source is still there. */
  loaded(p: Projekt, gruppe: string, still: () => boolean): void {
    const groups = p.gruppen ?? [], g = groups.find((x) => x.id === gruppe);
    for (const id of this.of.keys()) if (!groups.some((x) => x.id === id)) this.of.delete(id);
    if (g?.maschine) this.of.set(gruppe, { print: print(p, g), still });
  }

  /** Is `g` in `p` still what was loaded, with no knob turned live (`live`: the live values of a track), and is its source still there? */
  unchanged(p: Projekt, g: Gruppe, live: (s: Spur) => Record<string, number>): boolean {
    const o = this.of.get(g.id);
    if (!o || print(p, g) !== o.print) return false;
    if (o.borrowed) return o.still();
    const turned = tracksOf(p, g).some((s) => { const w = geraetWerte(s); return Object.entries(live(s)).some(([k, v]) => v !== w[k]); });
    return !turned && o.still();
  }
}
