// Leftovers of the live container: top groups that no place holds (parked or forgotten) with the tree that hangs on them. Pure: the analysis for the dry run
// (GET /proj/verwaist), the check the command verwaist_raeumen makes inside its draft (so a race is refused, not applied), and the check a place swap makes
// before it removes the machine that leaves the place.
//
// What may go: a machine (its cells are the content, the box backup of the server keeps them), an empty SEQ deck. What never goes by this path: a loop
// deck and the strudel module (reused, at most 1 or 2 of them), a module, a SEQ deck that holds patterns, and anything that a scene, a clip or a send from
// outside still uses.
import { alleInserts, platzVonGruppe, type Gruppe, type Projekt, type Return, type Spur } from './model.ts';

export type VerwaistArt = 'maschine' | 'seq' | 'loops' | 'strudel' | 'stems' | 'sonst';

export interface VerwaisteGruppe {
  gruppe_id: string;
  name: string;
  art: VerwaistArt;
  spuren: { id: string; name: string }[];   // every track that plays into the tree
  gruppen: string[];                         // the top group first, then the groups below it
  returns: string[];                         // the returns the tree owns (they go with it)
  zellen: number;                            // machine cells that hold a pattern
  noten: number;                             // notes in those cells
  clips: number;                             // clips on the tracks (a machine has none)
  muster_spuren: number;                     // tracks that carry machine cells
  urteil: 'entfernbar' | 'behalten';
  grund?: string;                            // why it is kept
}

export interface Baum { gruppen: Gruppe[]; spuren: Spur[]; returns: Return[] }

// The tree of a top group: the group, the groups below it (parents first), the tracks that play into any of them, the returns they own
export function baumVon(p: Projekt, gruppeId: string): Baum {
  const alle = p.gruppen ?? [];
  const top = alle.find((g) => g.id === gruppeId);
  const gruppen: Gruppe[] = top ? [top] : [];
  for (let i = 0; i < gruppen.length; i++) for (const g of alle) if (g.ausgang?.id === gruppen[i].id && !gruppen.includes(g)) gruppen.push(g);
  const ids = new Set(gruppen.map((g) => g.id));
  return {
    gruppen,
    spuren: p.spuren.filter((s) => s.ausgang !== undefined && ids.has(s.ausgang.id)),
    returns: (p.returns ?? []).filter((r) => r.gruppe !== undefined && ids.has(r.gruppe)),
  };
}

export function artVon(g: Gruppe): VerwaistArt {
  return g.maschine ? 'maschine' : g.seq ? 'seq' : g.loopdeck ? 'loops' : g.strudel ? 'strudel' : g.modul ? 'stems' : 'sonst';
}

const clipsVon = (s: Spur): number => s.clips.length + (s.takes ?? []).reduce((n, t) => n + t.clips.length, 0);

// Why the tree of this group must stay; null = nothing in the project uses it from outside and its kind may be removed
export function behaltenGrund(p: Projekt, g: Gruppe, b: Baum = baumVon(p, g.id)): string | null {
  const art = artVon(g);
  if (g.ausgang) return 'it is not a top group';
  if (art === 'loops') return 'a loop deck is reused (at most 2) and keeps its loops';
  if (art === 'strudel') return 'the strudel module is unique and reused';
  if (art === 'stems') return 'a module comes back with platz_setzen stems';
  if (art === 'sonst') return 'a group without a deck marker is not a place leftover';
  const spurIds = new Set(b.spuren.map((s) => s.id));
  if (art === 'seq' && b.spuren.length > 0) {
    return `the SEQ deck holds ${b.spuren.length} pattern${b.spuren.length === 1 ? '' : 's'} and comes back with platz_setzen seq`;
  }
  if (art === 'maschine') {
    const fremd = b.spuren.find((s) => s.mzellen === undefined);
    if (fremd) return `track ${fremd.id} plays into the machine and is no machine unit`;
    if (b.gruppen.length > 1) return `group ${b.gruppen[1].id} plays into the machine`;
  }
  const mitClip = b.spuren.find((s) => clipsVon(s) > 0);
  if (mitClip) return `track ${mitClip.id} holds clips`;
  const szene = (p.szenen ?? []).find((z) => z !== null && z !== undefined && [...z.an, ...z.aus].some((id) => spurIds.has(id)));
  if (szene) return 'a scene names a track of it';
  const returnIds = new Set(b.returns.map((r) => r.id));
  const baumIds = new Set([...b.spuren.map((s) => s.id), ...b.gruppen.map((x) => x.id)]);
  for (const st of [...p.spuren, ...(p.gruppen ?? [])]) {
    if (baumIds.has(st.id)) continue;
    const s = st.sends?.find((x) => returnIds.has(x.id));
    if (s) return `a send from ${st.id} goes into its return ${s.id}`;
  }
  // a stage outside the tree keyed on a track, group or return of it (sc, key) and a follower modulator whose source is a track of it
  const nrs = { spur: new Set(b.spuren.map((s) => s.nr)), grp: new Set(b.gruppen.map((x) => x.nr)), ret: new Set(b.returns.map((r) => r.nr)) };
  for (const { strangId, insert } of alleInserts(p)) {
    if (baumIds.has(strangId) || returnIds.has(strangId)) continue;
    if (insert.sc !== undefined && insert.sc > 0 && nrs.spur.has(insert.sc)) return `a stage on ${strangId} is keyed on a track of it`;
    const k = insert.key;
    const was = k ? ({ spur: 'track', grp: 'group', ret: 'return' } as Record<string, string>)[k.quelle] : undefined;
    if (k && was && nrs[k.quelle as 'spur' | 'grp' | 'ret'].has(k.nr)) return `a stage on ${strangId} is keyed on a ${was} of it`;
  }
  const folger = (p.modulatoren ?? []).find((m) => m.quelle !== undefined && spurIds.has(m.quelle)
    && m.ziele.some((z) => !baumIds.has(z.strang_id) && !returnIds.has(z.strang_id)));
  if (folger) return `modulator ${folger.id} follows a track of it`;
  return null;
}

// The top groups of a live project that no place holds, in project order, each with its tree, content and verdict
export function verwaisteGruppen(p: Projekt): VerwaisteGruppe[] {
  if (p.live !== true || !p.plaetze) return [];
  const aus: VerwaisteGruppe[] = [];
  for (const g of p.gruppen ?? []) {
    if (g.ausgang || platzVonGruppe(p, g.id) !== null) continue;
    const b = baumVon(p, g.id);
    const zellen = b.spuren.flatMap((s) => (s.mzellen ?? []).filter((z) => z !== null && z !== undefined));
    const grund = behaltenGrund(p, g, b);
    aus.push({
      gruppe_id: g.id, name: g.name, art: artVon(g),
      spuren: b.spuren.map((s) => ({ id: s.id, name: s.name })), gruppen: b.gruppen.map((x) => x.id), returns: b.returns.map((r) => r.id),
      zellen: zellen.length, noten: zellen.reduce((n, z) => n + (z?.noten.length ?? 0), 0),
      clips: b.spuren.reduce((n, s) => n + clipsVon(s), 0), muster_spuren: b.spuren.filter((s) => s.mzellen !== undefined).length,
      urteil: grund === null ? 'entfernbar' : 'behalten', ...(grund !== null ? { grund } : {}),
    });
  }
  return aus;
}
