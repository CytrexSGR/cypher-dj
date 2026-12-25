// The machine block of the project check (spec 3.2), moved out of model_check_project.ts: live container or workbench module (at most one
// machine there); layout per type (rb338: 1..RB_EINHEITEN tracks with the intern rb338, takt16: MASCHINEN_ZELLEN tracks with the TAKT voice,
// lowline: one track with the LOWLINE voice, rawline: one track with the RAWLINE voice, frei: 0..MASCHINE_SPUREN_MAX tracks, each the intern rb338 or the
// intern bk with any graph; a new free box is empty until tracks are added);
// `mzellen` required on, and only on, the member tracks; cell ids unique over the project (the loop deck cells share the id space).
import { werfe } from './model_check_parts.ts';
import { istExtern } from './external.ts';
import {
  LOWLINE_GRAPH, MASCHINE_SPUREN_MAX, MASCHINEN_ZELLEN, RAWLINE_GRAPH, RB_EINHEITEN, TAKT_GRAPH, istBkGeraet, istRbGeraet, istTaktGraph,
  type Gruppe, type Platz, type Spur,
} from './model_types.ts';
import { pultPlaceIds } from '../../contract/pult.ts';

/** The name of track `k` (from 1) of the machine on a place: the letter of the place. */
export const maschinenSpurName = (platz: number, k: number): string => `${pultPlaceIds[platz - 1]}.${k}`;
/** Projects saved before the letters carry `M<platz>.<k>`: those names stay valid and are not rewritten. */
export const istMaschinenSpurName = (name: string, platz: number, k: number): boolean => name === maschinenSpurName(platz, k) || name === `M${platz}.${k}`;

/** Checks the machines of a project object and registers the ids of their cells in `zellenIds`; returns the note count of all machine cells
 *  (the project check adds it to its total). */
export function pruefeMaschinen(o: Record<string, unknown>, zellenIds: Set<string>): number {
  let noten = 0;
  const gr = (o.gruppen ?? []) as Gruppe[], sp = o.spuren as Spur[];
  const maschinen = new Map(gr.filter((g) => g.maschine).map((g) => [g.id, g] as const));
  const imModul = o.werkbank !== undefined && o.live !== true;
  gr.forEach((g, i) => { if (g.maschine && o.live !== true && !imModul)
    werfe(`gruppen[${i}].maschine`, 'a machine exists only in the live container or in a workbench module'); });
  if (imModul && gr.filter((g) => g.maschine).length > 1) werfe('gruppen', 'a module holds at most one machine');
  gr.forEach((g, i) => {
    if (!g.maschine) return;
    const wo = `gruppen[${i}].maschine`;
    const rb = g.maschine.typ === 'rb338', frei = g.maschine.typ === 'frei', roh = g.maschine.typ === 'rawline', bass = g.maschine.typ === 'lowline' || roh;
    const mitglieder = sp.filter((s) => s.ausgang?.id === g.id);
    const n = mitglieder.length;
    const zahlOk = frei ? n <= MASCHINE_SPUREN_MAX : rb ? n >= 1 && n <= RB_EINHEITEN : bass ? n === 1 : n === MASCHINEN_ZELLEN;
    if (!zahlOk || gr.some((m) => m.ausgang?.id === g.id)) werfe(wo, frei
      ? `a free box has at most ${MASCHINE_SPUREN_MAX} member tracks and no nested group`
      : `a ${g.maschine.typ} machine has ${rb ? `1 or ${RB_EINHEITEN} member tracks` : `exactly ${bass ? 1 : MASCHINEN_ZELLEN} member track${bass ? '' : 's'}`}`
        + ' and no nested group');
    const platz = imModul ? 1 : Array.isArray(o.plaetze) ? (o.plaetze as Platz[]).findIndex((e) => e.typ === 'maschine' && e.gruppe === g.id) + 1 : 0;
    mitglieder.forEach((s, k) => {
      if (s.art !== 'instrument') werfe(wo, `track ${s.id} is not an instrument track`);
      const d = s.geraet;
      if (frei) {
        if (!istRbGeraet(d) && !istBkGeraet(d) && !istExtern(d))   // hardware plays cells too: its notes and knob values leave on the cable
          werfe(wo, `track ${s.id}: a free box takes RB-338 and Cypher Modular tracks (a kit track cannot play machine cells yet)`);
      } else if (rb) {
        if (!istRbGeraet(d)) werfe(wo, `track ${s.id}: the device of an rb338 machine is the intern rb338`);
      } else if (bass) {
        const stimme = roh ? RAWLINE_GRAPH : LOWLINE_GRAPH;
        if (!istBkGeraet(d) || (d as { graph?: string }).graph !== stimme)
          werfe(wo, `track ${s.id}: the device of a ${g.maschine.typ} machine is the intern bk with graph ${stimme}`);
      } else if (!istBkGeraet(d) || !istTaktGraph((d as { graph?: string }).graph)) {
        werfe(wo, `track ${s.id}: the device of a takt16 machine is the intern bk with graph ${TAKT_GRAPH} or a sample graph tk-<cut id>`);
      }
      if (s.clips.length > 0) werfe(wo, `track ${s.id} has clips: a machine track holds cells only`);
      if (!s.mzellen) werfe(wo, `track ${s.id} has no mzellen (${MASCHINEN_ZELLEN} slots expected)`);
      if (platz > 0 && !istMaschinenSpurName(s.name, platz, k + 1)) werfe(wo, `track ${s.id}: name ${maschinenSpurName(platz, k + 1)} expected`);
    });
  });
  sp.forEach((s, i) => {
    if (!s.mzellen) return;
    if (!(s.ausgang && maschinen.has(s.ausgang.id))) werfe(`spuren[${i}].mzellen`, 'only on a track of a machine group');
    s.mzellen.forEach((z, k) => {
      if (!z) return;
      if (zellenIds.has(z.id)) werfe(`spuren[${i}].mzellen[${k}].id`, `duplicate (${z.id})`);
      zellenIds.add(z.id);
      noten += z.noten.length;
    });
  });
  return noten;
}
