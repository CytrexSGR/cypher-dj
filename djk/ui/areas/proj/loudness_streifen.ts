// C5-1: the reduced project copy of one per-strip loudness entry (POST /proj/lautheit). A track or group entry renders the project with every other
// strip muted; the muted strips still cost the render time. This keeps only the strips that can change the result: the measured path, the key sources
// of its stages (post keys, the pre key row `sc`, group and return keys), the follower sources that drive a kept strip, the target chain, both children
// of a kept blend group. The returns and the master always stay. Nothing here renders or writes a file; nothing from playback.ts is used.
import { gruppenKette, type Pfad, type SchluesselPlan } from '../../project/render.ts';
import { nachkommen } from '../../project/routing_rules.ts';
import { blendPfad } from '../../project/model_check_parts.ts';
import type { InsertTraeger, Projekt, Spur } from '../../project/model.ts';
import { exportSicht, ohneFremdeLanen } from './output_controls.ts';

const SEND_AUS_DB = -120;   // a send at or below this level feeds nothing (as render.ts)

export interface StreifenBedarf { spuren: Set<string>; gruppen: Set<string> }

/** the ids of the tracks and groups a render of the entry `pfad` needs (returns and master are not listed: they always stay) */
export function streifenBedarf(p: Projekt, pfad: Pfad, plan: SchluesselPlan): StreifenBedarf {
  const gruppenAlle = p.gruppen ?? [], returnsAlle = p.returns ?? [];
  const S = new Set([...pfad.spuren, ...plan.spuren].map((s) => s.id));
  const G = new Set([...pfad.gruppen, ...plan.gruppen].map((g) => g.id));
  const R = new Set(plan.returns.map((r) => r.id));
  for (const x of [...pfad.spuren, ...pfad.gruppen]) for (const sd of x.sends ?? []) R.add(sd.id);
  const nachSpur = (nr: number): void => { const t = p.spuren.find((x) => x.nr === nr); if (t) S.add(t.id); };
  const sendetAn = (x: { sends?: { id: string; db: number }[] }, rid: string): boolean => (x.sends ?? []).some((sd) => sd.id === rid && sd.db > SEND_AUS_DB);
  const stufen = (st: InsertTraeger): void => {
    for (const i of st.inserts ?? []) {
      if (i.sc !== undefined && i.sc > 0) nachSpur(i.sc);
      const k = i.key;
      if (!k) continue;
      if (k.quelle === 'spur') nachSpur(k.nr);
      else if (k.quelle === 'grp') {
        const g = gruppenAlle.find((x) => x.nr === k.nr);
        if (!g) continue;
        G.add(g.id);
        const n = nachkommen(p, g.id);
        for (const id of n.spuren) S.add(id);
        for (const id of n.gruppen) G.add(id);
      } else if (k.quelle === 'ret') {
        const r = returnsAlle.find((x) => x.nr === k.nr);
        if (!r) continue;
        R.add(r.id);
        for (const t of p.spuren) if (sendetAn(t, r.id)) S.add(t.id);
        for (const g of gruppenAlle) if (sendetAn(g, r.id)) G.add(g.id);
      }
    }
  };
  for (;;) {
    const gross = S.size + G.size + R.size;
    const strips: InsertTraeger[] = [...p.spuren.filter((x) => S.has(x.id)), ...gruppenAlle.filter((x) => G.has(x.id)),
      ...returnsAlle.filter((x) => R.has(x.id))];
    if (p.master) strips.push(p.master);
    for (const st of strips) stufen(st);
    for (const m of p.modulatoren ?? []) {   // a follower hears the raw signal of its source: it stays when it drives a kept strip
      if (m.art !== 'folger' || m.an === false || !m.quelle) continue;
      if (m.ziele.some((z) => S.has(z.strang_id) || G.has(z.strang_id) || R.has(z.strang_id) || z.strang_id === 'master')) {
        if (p.spuren.some((x) => x.id === m.quelle)) S.add(m.quelle);
      }
    }
    for (const t of p.spuren) if (S.has(t.id) && t.ausgang) for (const g of gruppenKette(p, t.ausgang.id)) G.add(g.id);
    for (const g of gruppenAlle) if (G.has(g.id) && g.ausgang) for (const h of gruppenKette(p, g.ausgang.id)) G.add(h.id);
    for (const g of gruppenAlle) {
      if (!G.has(g.id) || !(g.automation ?? []).some((l) => l.ziel === `blend:${g.id}`)) continue;
      const b = blendPfad(p, g.id);
      if (b) { S.add(b.original.id); S.add(b.neu.id); }
    }
    if (S.size + G.size + R.size === gross) break;
  }
  return { spuren: S, gruppen: G };
}

/** the playback source for one entry: the export view reduced to `streifenBedarf`, without the lanes of the foreign tracks; null = use the old way
 * (a live project, or nothing to remove) */
export function streifenSicht(p: Projekt, pfad: Pfad, plan: SchluesselPlan, s: Spur, behalte: readonly Spur[]): Projekt | null {
  if (p.live === true) return null;
  const q = exportSicht(p);
  const b = streifenBedarf(p, pfad, plan);
  if (q.spuren.every((x) => b.spuren.has(x.id)) && (q.gruppen ?? []).every((g) => b.gruppen.has(g.id))) return null;
  q.spuren = q.spuren.filter((x) => b.spuren.has(x.id));
  if (q.gruppen) q.gruppen = q.gruppen.filter((g) => b.gruppen.has(g.id));
  return ohneFremdeLanen(q, s, behalte) ?? q;
}
